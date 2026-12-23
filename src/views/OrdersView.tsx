import { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  MessageSquare,
  GitBranch,
  CheckCircle2,
  XCircle,
  Truck,
  ArrowRightLeft,
  AlertTriangle,
  RotateCcw,
  ShieldAlert,
  Banknote,
  Camera,
} from 'lucide-react';
import {
  DELIVERY_FAILURE_REASON_LABELS,
  DISPUTE_CATEGORY_LABELS,
  PAYMENT_METHOD_LABELS,
  formatDateTime,
  formatXOF,
  hasPermission,
  type AttributionCandidate,
  type AttributionMode,
  type Order,
  type PaymentMethod,
  type SupplierSubOrder,
} from '../../shared/types.ts';
import { api, type BootstrapPayload } from '../lib/api.ts';
import { Drawer, Modal } from '../components/ModalDrawer.tsx';
import { OrderStatusText, StockStatusText } from '../components/StatusText.tsx';
import { WhatsAppModal } from '../components/WhatsAppModal.tsx';
import {
  DeliveryFailureModal,
  ProofOfDeliveryModal,
  QuickRefundModal,
  ReturnDisputeModal,
  type ReturnDisputeAction,
} from '../components/orders/AfterSalesModals.tsx';

export function OrdersView({
  data,
  onRefresh,
  notify,
  initialFilter = 'ALL',
}: {
  data: BootstrapPayload;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
  initialFilter?: string;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const [search, setSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  // Modale d'attribution / basculement fournisseur
  const [assignSub, setAssignSub] = useState<SupplierSubOrder | null>(null);
  const [candidates, setCandidates] = useState<AttributionCandidate[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [assignMode, setAssignMode] = useState<AttributionMode>(data.settings.defaultAttributionMode);
  const [inlineCandidates, setInlineCandidates] = useState<Record<string, AttributionCandidate[]>>({});
  const [inlineLoadingIds, setInlineLoadingIds] = useState<Record<string, boolean>>({});
  const [quickAssigningKey, setQuickAssigningKey] = useState<string | null>(null);
  const [batchConfirming, setBatchConfirming] = useState(false);

  // Modales SAV, échec livraison & preuve de livraison
  const [proofSub, setProofSub] = useState<SupplierSubOrder | null>(null);
  const [failureSub, setFailureSub] = useState<SupplierSubOrder | null>(null);
  const [returnCtx, setReturnCtx] = useState<{ sub: SupplierSubOrder; action: ReturnDisputeAction } | null>(null);
  const [refundCtx, setRefundCtx] = useState<{ order: Order; sub: SupplierSubOrder; maxRefundable: number } | null>(null);

  const canRefund = hasPermission(data.currentUser?.effectiveRole || 'ORDER_OPERATOR', 'finance');

  // WhatsApp assisté
  const [waCtx, setWaCtx] = useState<{
    supplierId: string;
    supplierName: string;
    subOrderId: string;
    templateType: 'ORDER_CONFIRM' | 'PICKUP_READY';
  } | null>(null);

  // Formulaire nouvelle commande (multi-produits)
  const [orderForm, setOrderForm] = useState({
    customerName: '',
    customerPhone: '+225 ',
    commune: 'Marcory',
    addressLandmark: '',
    paymentMethod: 'COD' as PaymentMethod,
    autoAssignMode: data.settings.defaultAttributionMode,
    notes: '',
    items: [{ productId: data.products[0]?.id || '', quantity: 1 }],
  });

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.orders.filter((ord) => {
      const subs = data.subOrders.filter((s) => s.orderId === ord.id);
      if (filter === 'PENDING' && !subs.some((s) => s.status === 'PENDING')) return false;
      if (
        filter === 'AWAITING_SUPPLIER_CONFIRMATION' &&
        !subs.some((s) => s.status === 'AWAITING_SUPPLIER_CONFIRMATION')
      )
        return false;
      if (filter === 'SUPPLIER_REJECTED' && !subs.some((s) => s.status === 'SUPPLIER_REJECTED')) return false;
      if (
        filter === 'PREPARING' &&
        !subs.some((s) => ['SUPPLIER_CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT'].includes(s.status))
      )
        return false;
      if (
        filter === 'DELIVERED' &&
        !['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED'].includes(ord.overallStatus)
      )
        return false;
      if (filter === 'COMPLETED' && ord.overallStatus !== 'COMPLETED') return false;
      if (
        filter === 'SAV' &&
        (ord.refundedXof || 0) <= 0 &&
        !subs.some(
          (s) =>
            ['RETURN_REQUESTED', 'RETURNED', 'REFUNDED', 'DISPUTED'].includes(s.status) ||
            (s.deliveryAttempts || 0) > 0
        )
      )
        return false;

      if (!q) return true;
      return (
        ord.reference.toLowerCase().includes(q) ||
        ord.customerName.toLowerCase().includes(q) ||
        ord.customerPhone.toLowerCase().includes(q) ||
        ord.commune.toLowerCase().includes(q)
      );
    });
  }, [data.orders, data.subOrders, filter, search]);

  const savKpis = useMemo(() => {
    const returnRequestedCount = data.subOrders.filter((s) => s.status === 'RETURN_REQUESTED').length;
    const returnedPendingRefundCount = data.subOrders.filter((s) => s.status === 'RETURNED').length;
    const disputedCount = data.subOrders.filter((s) => s.status === 'DISPUTED').length;
    const totalRefundedXof = data.orders.reduce((acc, o) => acc + (o.refundedXof || 0), 0);
    return { returnRequestedCount, returnedPendingRefundCount, disputedCount, totalRefundedXof };
  }, [data.subOrders, data.orders]);

  const selectedOrder = data.orders.find((o) => o.id === selectedOrderId) || null;
  const selectedSubs = useMemo(
    () => (selectedOrder ? data.subOrders.filter((s) => s.orderId === selectedOrder.id) : []),
    [selectedOrder, data.subOrders]
  );
  const selectedPayment = selectedOrder ? data.payments.find((p) => p.orderId === selectedOrder.id) : null;

  // Charge automatiquement les fournisseurs de substitution pour les sous-commandes
  // en attente d'attribution ou en rupture (failover rapide sans ouvrir la modale).
  const failoverTargetKey = selectedSubs
    .filter((s) => s.status === 'PENDING' || s.status === 'SUPPLIER_REJECTED')
    .map((s) => `${s.id}:${s.status}:${s.assignedSupplierId || ''}`)
    .join('|');

  useEffect(() => {
    if (!selectedOrder) return;
    const targets = selectedSubs.filter((s) => s.status === 'PENDING' || s.status === 'SUPPLIER_REJECTED');
    if (targets.length === 0) return;
    let active = true;
    const loadingFlags: Record<string, boolean> = {};
    for (const t of targets) loadingFlags[t.id] = true;
    setInlineLoadingIds((prev) => ({ ...prev, ...loadingFlags }));
    Promise.all(
      targets.map((t) =>
        api
          .getCandidates(t.id)
          .then((res) => ({ id: t.id, candidates: res.candidates }))
          .catch(() => ({ id: t.id, candidates: [] as AttributionCandidate[] }))
      )
    ).then((results) => {
      if (!active) return;
      setInlineCandidates((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.id] = r.candidates;
        return next;
      });
      setInlineLoadingIds((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.id] = false;
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [selectedOrder?.id, failoverTargetKey]);

  const handleQuickFailover = async (sub: SupplierSubOrder, cand: AttributionCandidate) => {
    const key = `${sub.id}:${cand.offerId}`;
    setQuickAssigningKey(key);
    try {
      const mode: AttributionMode = sub.status === 'SUPPLIER_REJECTED' ? 'AUTO_SCORE' : assignMode;
      const reason =
        sub.status === 'SUPPLIER_REJECTED'
          ? `Failover rapide vers ${cand.supplierName} (score ${cand.score}/100, fiabilité ${cand.reliabilityRate}%).`
          : `Attribution rapide à ${cand.supplierName} (score ${cand.score}/100).`;
      await api.assignSubOrder(sub.id, { offerId: cand.offerId, mode, reason });
      notify('success', `${sub.reference} basculée vers ${cand.supplierName} — confirmation requise.`);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setQuickAssigningKey(null);
    }
  };

  const handleBatchConfirmAwaiting = async () => {
    const awaiting = selectedSubs.filter((s) => s.status === 'AWAITING_SUPPLIER_CONFIRMATION');
    if (awaiting.length === 0) return;
    setBatchConfirming(true);
    let okCount = 0;
    let errCount = 0;
    for (const sub of awaiting) {
      try {
        await api.transitionSubOrder(sub.id, {
          toStatus: 'SUPPLIER_CONFIRMED',
          note: 'Confirmation groupée de disponibilité par le webmaster. Stock réservé.',
        });
        okCount += 1;
      } catch {
        errCount += 1;
      }
    }
    setBatchConfirming(false);
    if (okCount > 0) {
      notify(
        'success',
        `${okCount} sous-commande(s) confirmée(s) et stock réservé${errCount > 0 ? ` (${errCount} échec(s))` : ''}.`
      );
      onRefresh();
    } else {
      notify('error', `Impossible de confirmer les sous-commandes (${errCount} échec(s)).`);
    }
  };

  const reliabilityTone = (rate: number) =>
    rate >= 85
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : rate >= 65
        ? 'bg-amber-50 text-amber-800 border-amber-200'
        : 'bg-red-50 text-red-800 border-red-200';

  const openAttribution = async (sub: SupplierSubOrder) => {
    setAssignSub(sub);
    setLoadingCandidates(true);
    try {
      const res = await api.getCandidates(sub.id);
      setCandidates(res.candidates);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoadingCandidates(false);
    }
  };

  const handleAssign = async (offerId: string, reason: string) => {
    if (!assignSub) return;
    try {
      await api.assignSubOrder(assignSub.id, { offerId, mode: assignMode, reason });
      notify('success', 'Sous-commande attribuée — confirmation de disponibilité fournisseur requise avant préparation.');
      setAssignSub(null);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleTransition = async (
    sub: SupplierSubOrder,
    toStatus: string,
    extra: Record<string, unknown> = {}
  ) => {
    try {
      await api.transitionSubOrder(sub.id, { toStatus, ...extra });
      notify('success', `${sub.reference} mis à jour.`);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = (await api.createOrder(orderForm)) as { order: { id: string; reference: string } };
      notify('success', `Commande ${created.order.reference} créée et fractionnée par ligne produit.`);
      setCreateOpen(false);
      setSelectedOrderId(created.order.id);
      setOrderForm({
        customerName: '',
        customerPhone: '+225 ',
        commune: 'Marcory',
        addressLandmark: '',
        paymentMethod: 'COD',
        autoAssignMode: data.settings.defaultAttributionMode,
        notes: '',
        items: [{ productId: data.products[0]?.id || '', quantity: 1 }],
      });
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const addItemLine = () => {
    const nextProd = data.products.find((p) => !orderForm.items.some((i) => i.productId === p.id)) || data.products[0];
    setOrderForm({
      ...orderForm,
      items: [...orderForm.items, { productId: nextProd?.id || '', quantity: 1 }],
    });
  };

  return (
    <div className="space-y-5 animate-panel-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Commandes & moteur d’attribution</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Aucune commande ne part en préparation sans confirmation explicite de disponibilité fournisseur.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Nouvelle commande
        </button>
      </div>

      {/* Filtres */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {[
            { id: 'ALL', label: `Toutes (${data.orders.length})` },
            { id: 'PENDING', label: 'À attribuer' },
            { id: 'AWAITING_SUPPLIER_CONFIRMATION', label: 'Attente fourn.' },
            { id: 'SUPPLIER_REJECTED', label: 'Rupture / Bascule' },
            { id: 'PREPARING', label: 'En cours' },
            { id: 'DELIVERED', label: 'Livrées / COD' },
            { id: 'SAV', label: 'SAV / Litiges' },
            { id: 'COMPLETED', label: 'Clôturées' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilter(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                filter === t.id ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Réf. CMD, client, commune, +225..."
            className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
          />
        </div>
      </div>

      {filter === 'SAV' && (
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="p-4">
            <p className="text-xs text-slate-500">Retours demandés</p>
            <p className="mt-1 text-lg font-mono font-semibold text-amber-700">{savKpis.returnRequestedCount}</p>
          </div>
          <div className="p-4">
            <p className="text-xs text-slate-500">Retours reçus à rembourser</p>
            <p className="mt-1 text-lg font-mono font-semibold text-slate-900">{savKpis.returnedPendingRefundCount}</p>
          </div>
          <div className="p-4">
            <p className="text-xs text-slate-500">Litiges ouverts</p>
            <p className="mt-1 text-lg font-mono font-semibold text-red-700">{savKpis.disputedCount}</p>
          </div>
          <div className="p-4">
            <p className="text-xs text-slate-500">Total remboursé</p>
            <p className="mt-1 text-lg font-mono font-semibold text-teal-700">{formatXOF(savKpis.totalRefundedXof)}</p>
          </div>
        </div>
      )}

      {/* Tableau des commandes */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                <th className="text-left px-5 py-3">Référence</th>
                <th className="text-left px-4 py-3">Client / Commune</th>
                <th className="text-left px-4 py-3">Sous-commandes</th>
                <th className="text-left px-4 py-3">Paiement</th>
                <th className="text-right px-4 py-3">Total client</th>
                <th className="text-right px-4 py-3">Encaissé</th>
                <th className="text-left px-5 py-3">Statut global</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-10 text-center text-sm text-slate-500">
                    Aucune commande pour ce filtre.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((ord) => {
                  const subs = data.subOrders.filter((s) => s.orderId === ord.id);
                  const pay = data.payments.find((p) => p.orderId === ord.id);
                  const uniqueSuppliers = new Set(subs.map((s) => s.assignedSupplierId).filter(Boolean)).size;
                  return (
                    <tr
                      key={ord.id}
                      onClick={() => setSelectedOrderId(ord.id)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="px-5 py-3.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {ord.reference}
                        <p className="text-xs font-normal text-slate-500">{formatDateTime(ord.createdAt)}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-medium text-slate-900">{ord.customerName}</p>
                        <p className="text-xs text-slate-500">
                          {ord.commune} · <span className="font-mono">{ord.customerPhone}</span>
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700 whitespace-nowrap">
                        <span className="font-mono font-semibold">{subs.length}</span> colis
                        {uniqueSuppliers > 1 ? ` · ${uniqueSuppliers} fournisseurs` : ''}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700 whitespace-nowrap">
                        {PAYMENT_METHOD_LABELS[ord.paymentMethod]}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-tabular font-semibold text-slate-900 whitespace-nowrap">
                        {formatXOF(ord.totalCustomerXof)}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-tabular whitespace-nowrap">
                        <span className={pay && pay.collectedAmountXof > 0 ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                          {formatXOF(pay?.collectedAmountXof || 0)}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <OrderStatusText status={ord.overallStatus} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* TIROIR DÉTAIL COMMANDE & SOUS-COMMANDES MULTI-FOURNISSEURS */}
      <Drawer
        open={!!selectedOrder}
        onClose={() => setSelectedOrderId(null)}
        title={selectedOrder ? `Commande ${selectedOrder.reference}` : ''}
        subtitle={selectedOrder ? `${selectedOrder.customerName} · ${selectedOrder.commune} · ${PAYMENT_METHOD_LABELS[selectedOrder.paymentMethod]}` : ''}
        widthClass="max-w-3xl"
      >
        {selectedOrder && (
          <div className="space-y-6">
            {/* Résumé client & financier */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pb-4 border-b border-slate-200 text-xs">
              <div className="space-y-1">
                <p className="font-semibold text-slate-500">Livraison client</p>
                <p className="text-sm font-medium text-slate-900">{selectedOrder.customerName}</p>
                <p className="font-mono text-slate-700">{selectedOrder.customerPhone}</p>
                <p className="text-slate-600">{selectedOrder.commune} — {selectedOrder.addressLandmark}</p>
              </div>
              <div className="space-y-1 sm:text-right">
                <p className="font-semibold text-slate-500">Décompte FCFA (strict)</p>
                <p className="font-mono font-tabular text-slate-700">
                  Produits : {formatXOF(selectedOrder.subtotalXof)} · Livraison : {formatXOF(selectedOrder.deliveryFeeChargedXof)}
                </p>
                <p className="font-mono font-tabular text-sm font-semibold text-slate-900">
                  Total dû client : {formatXOF(selectedOrder.totalCustomerXof)}
                </p>
                <p className="font-mono font-tabular text-slate-700">
                  Encaissé :{' '}
                  <strong className={selectedPayment && selectedPayment.collectedAmountXof > 0 ? 'text-emerald-700' : 'text-amber-700'}>
                    {formatXOF(selectedPayment?.collectedAmountXof || 0)}
                  </strong>{' '}
                  ({selectedPayment?.status || 'PENDING'})
                </p>
                {(selectedOrder.refundedXof || 0) > 0 && (
                  <p className="font-mono font-tabular text-red-700 font-medium">
                    Remboursé : {formatXOF(selectedOrder.refundedXof || 0)}
                  </p>
                )}
              </div>
            </div>

            {/* Sous-commandes fournisseurs */}
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <GitBranch className="w-4 h-4 text-slate-500" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Sous-commandes fournisseurs ({selectedSubs.length})
                  </h3>
                </div>
                {(() => {
                  const awaitingCount = selectedSubs.filter(
                    (s) => s.status === 'AWAITING_SUPPLIER_CONFIRMATION'
                  ).length;
                  if (awaitingCount < 2) return null;
                  return (
                    <button
                      type="button"
                      disabled={batchConfirming}
                      onClick={handleBatchConfirmAwaiting}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {batchConfirming ? 'Validation…' : `Tout confirmer (${awaitingCount})`}
                    </button>
                  );
                })()}
              </div>

              {selectedSubs.map((sub) => {
                const supplier = data.suppliers.find((s) => s.id === sub.assignedSupplierId);
                const courier = data.couriers.find((c) => c.id === sub.courierId);
                const grossMargin =
                  sub.unitPurchasePriceSnapshotXof !== null
                    ? (sub.unitPublicPriceXof - sub.unitPurchasePriceSnapshotXof) * sub.quantity
                    : null;

                return (
                  <div key={sub.id} className="border border-slate-200 rounded-lg bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {sub.reference} · {sub.quantity}× {sub.productNameSnapshot}
                        </p>
                        <p className="text-xs text-slate-500">
                          Variante : {sub.variantLabel} · Prix public unitaire :{' '}
                          <span className="font-mono">{formatXOF(sub.unitPublicPriceXof)}</span>
                        </p>
                      </div>
                      <OrderStatusText status={sub.status} />
                    </div>

                    {/* Bloc fournisseur attribué */}
                    <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="font-medium text-slate-900">
                          Fournisseur :{' '}
                          {supplier ? `${supplier.businessName} (${supplier.commune})` : 'Non attribué'}
                        </p>
                        <p className="text-slate-600 font-mono font-tabular">
                          {sub.unitPurchasePriceSnapshotXof !== null
                            ? `PA snapshot : ${formatXOF(sub.unitPurchasePriceSnapshotXof)} · Coût : ${formatXOF(sub.supplierTotalCostXof)} · Marge : ${formatXOF(grossMargin)}`
                            : sub.attributionReason}
                        </p>
                        {sub.stockReserved && (
                          <p className="text-emerald-700 font-medium">Stock réservé physiquement chez le fournisseur</p>
                        )}
                        {sub.rejectionReason && (
                          <p className="text-red-700 font-medium">Motif refus : {sub.rejectionReason}</p>
                        )}
                        {courier && (
                          <p className="text-slate-600">
                            Livreur assigné : {courier.name} ({courier.phone}) · Code remise :{' '}
                            <strong className="font-mono">{sub.deliveryConfirmationCode}</strong>
                          </p>
                        )}
                      </div>

                      {!sub.settlementId && !['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(sub.status) && (
                        <button
                          type="button"
                          onClick={() => openAttribution(sub)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                          {sub.status === 'SUPPLIER_REJECTED' ? 'Basculer vers secondaire' : supplier ? 'Réattribuer' : 'Choisir fournisseur'}
                        </button>
                      )}
                    </div>

                    {/* Panneau de failover rapide : top 3 fournisseurs de substitution */}
                    {(sub.status === 'PENDING' || sub.status === 'SUPPLIER_REJECTED') && (() => {
                      const isLoadingInline = inlineLoadingIds[sub.id];
                      const allCands = inlineCandidates[sub.id] || [];
                      const eligible = allCands.filter((c) => !c.disqualifiedReason).slice(0, 3);
                      const isFailover = sub.status === 'SUPPLIER_REJECTED';
                      return (
                        <div
                          className={`p-3 rounded-md border text-xs space-y-2 ${
                            isFailover ? 'bg-red-50/50 border-red-200' : 'bg-amber-50/40 border-amber-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className={`font-semibold ${isFailover ? 'text-red-800' : 'text-amber-800'}`}>
                              {isFailover
                                ? 'Failover recommandé — fournisseurs de substitution éligibles'
                                : 'Attribution rapide — meilleures offres disponibles'}
                            </p>
                            {allCands.length > 3 && (
                              <button
                                type="button"
                                onClick={() => openAttribution(sub)}
                                className="text-[11px] font-medium text-teal-700 hover:underline whitespace-nowrap"
                              >
                                Voir les {allCands.length} offres
                              </button>
                            )}
                          </div>
                          {isLoadingInline ? (
                            <p className="text-slate-500">Recherche des fournisseurs de substitution…</p>
                          ) : eligible.length === 0 ? (
                            <p className="text-slate-600">
                              Aucun autre fournisseur éligible automatiquement. Ouvrez la fiche catalogue pour ajouter une offre de secours.
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {eligible.map((cand) => {
                                const busy = quickAssigningKey === `${sub.id}:${cand.offerId}`;
                                return (
                                  <div
                                    key={cand.offerId}
                                    className="bg-white border border-slate-200 rounded-md px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                                  >
                                    <div className="space-y-0.5 min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-semibold text-slate-900 truncate">
                                          {cand.supplierName}
                                        </span>
                                        <span className="text-[11px] text-slate-500">
                                          P{cand.priority} · {cand.commune}
                                        </span>
                                        <span
                                          className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${reliabilityTone(cand.reliabilityRate)}`}
                                        >
                                          Fiabilité {cand.reliabilityRate}%
                                        </span>
                                      </div>
                                      <p className="font-mono font-tabular text-[11px] text-slate-600">
                                        Dispo {cand.availableToSell} · PA {formatXOF(cand.purchasePriceXof)} · Marge{' '}
                                        <span className="text-teal-700 font-medium">
                                          {formatXOF(cand.unitMarginXof)} ({cand.marginPct}%)
                                        </span>{' '}
                                        · Prép. {cand.preparationDelayHours}h · Score {cand.score}/100
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleQuickFailover(sub, cand)}
                                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 text-white disabled:opacity-50 ${
                                        isFailover
                                          ? 'bg-red-700 hover:bg-red-800'
                                          : 'bg-teal-700 hover:bg-teal-800'
                                      }`}
                                    >
                                      {busy ? 'Bascule…' : isFailover ? 'Basculer ici' : 'Attribuer'}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {/* Actions du workflow machine à états */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {supplier && !['COMPLETED', 'CANCELLED'].includes(sub.status) && (
                        <button
                          type="button"
                          onClick={() =>
                            setWaCtx({
                              supplierId: supplier.id,
                              supplierName: supplier.businessName,
                              subOrderId: sub.id,
                              templateType: sub.status === 'READY_FOR_PICKUP' ? 'PICKUP_READY' : 'ORDER_CONFIRM',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-teal-700 hover:bg-teal-50"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          WhatsApp fournisseur
                        </button>
                      )}

                      {sub.status === 'AWAITING_SUPPLIER_CONFIRMATION' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleTransition(sub, 'SUPPLIER_CONFIRMED', {
                                note: 'Disponibilité confirmée par le fournisseur. Stock réservé.',
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Confirmer dispo & réserver stock
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleTransition(sub, 'SUPPLIER_REJECTED', {
                                rejectionReason: 'Rupture signalée lors de la vérification.',
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Signaler rupture
                          </button>
                        </>
                      )}

                      {sub.status === 'SUPPLIER_CONFIRMED' && (
                        <button
                          type="button"
                          onClick={() => handleTransition(sub, 'PREPARING', { note: 'Fournisseur prépare le colis.' })}
                          className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                        >
                          Lancer préparation
                        </button>
                      )}

                      {sub.status === 'PREPARING' && (
                        <button
                          type="button"
                          onClick={() => handleTransition(sub, 'READY_FOR_PICKUP', { note: 'Colis emballé prêt à collecter.' })}
                          className="px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                        >
                          Marquer prête collecte
                        </button>
                      )}

                      {sub.status === 'READY_FOR_PICKUP' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleTransition(sub, 'PICKED_UP', {
                              courierId: sub.courierId || data.couriers[0]?.id || null,
                              note: 'Récupérée chez le fournisseur.',
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          Confirmer collecte livreur
                        </button>
                      )}

                      {(sub.status === 'PICKED_UP' || sub.status === 'IN_TRANSIT') && (
                        <>
                          <button
                            type="button"
                            onClick={() => setProofSub(sub)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            Confirmer livraison & preuve
                          </button>
                          <button
                            type="button"
                            onClick={() => setFailureSub(sub)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-300 text-amber-800 bg-amber-50 text-xs font-medium hover:bg-amber-100"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Échec livraison
                          </button>
                        </>
                      )}

                      {['IN_TRANSIT', 'DELIVERED', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status) && (
                        <button
                          type="button"
                          onClick={() => setReturnCtx({ sub, action: 'REQUEST_RETURN' })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Demander retour
                        </button>
                      )}

                      {sub.status === 'RETURN_REQUESTED' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setReturnCtx({ sub, action: 'CONFIRM_RETURNED' })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Confirmer retour reçu
                          </button>
                          <button
                            type="button"
                            onClick={() => setReturnCtx({ sub, action: 'REJECT_RETURN' })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 text-xs font-medium hover:bg-amber-100"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Refuser retour
                          </button>
                        </>
                      )}

                      {['PICKED_UP', 'IN_TRANSIT', 'DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED', 'RETURN_REQUESTED'].includes(sub.status) && (
                        <button
                          type="button"
                          onClick={() => setReturnCtx({ sub, action: 'OPEN_DISPUTE' })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50"
                        >
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Ouvrir litige
                        </button>
                      )}

                      {sub.status === 'DISPUTED' && (
                        <button
                          type="button"
                          onClick={() => setReturnCtx({ sub, action: 'RESOLVE_DISPUTE' })}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Résoudre litige
                        </button>
                      )}

                      {['RETURNED', 'DISPUTED'].includes(sub.status) && (() => {
                        const maxRefundable = Math.max(
                          0,
                          (selectedPayment?.collectedAmountXof || 0) - (selectedOrder.refundedXof || 0)
                        );
                        if (maxRefundable <= 0) return null;
                        if (!canRefund) {
                          return (
                            <span className="text-[11px] font-medium text-amber-700">
                              À rembourser (validation Finance requise)
                            </span>
                          );
                        }
                        return (
                          <button
                            type="button"
                            onClick={() => setRefundCtx({ order: selectedOrder, sub, maxRefundable })}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            Rembourser
                          </button>
                        );
                      })()}

                      {sub.settlementId && (
                        <span className="text-xs font-mono text-emerald-700 font-medium">
                          Réglée ({sub.settlementId})
                        </span>
                      )}
                    </div>

                    {/* Informations SAV : tentatives échouées, preuve de livraison, retour, litige */}
                    {(sub.proofOfDelivery ||
                      (sub.deliveryFailureHistory && sub.deliveryFailureHistory.length > 0) ||
                      sub.returnInfo ||
                      sub.disputeInfo) && (
                      <div className="p-3 rounded-md bg-slate-50 border border-slate-200 space-y-2 text-xs">
                        {sub.proofOfDelivery && (
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-semibold text-emerald-800">
                                Preuve de livraison enregistrée (code {sub.proofOfDelivery.confirmationCode})
                              </p>
                              <p className="text-slate-600">
                                Reçu par <strong>{sub.proofOfDelivery.recipientName}</strong> · {formatDateTime(sub.proofOfDelivery.capturedAt)}
                                {sub.proofOfDelivery.note ? ` — ${sub.proofOfDelivery.note}` : ''}
                              </p>
                            </div>
                            {sub.proofOfDelivery.photoUrl && (
                              <a
                                href={sub.proofOfDelivery.photoUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0"
                              >
                                <img
                                  src={sub.proofOfDelivery.photoUrl}
                                  alt="Justificatif livraison"
                                  className="w-12 h-12 rounded object-cover border border-slate-300"
                                />
                              </a>
                            )}
                          </div>
                        )}
                        {sub.deliveryFailureHistory && sub.deliveryFailureHistory.length > 0 && (
                          <div className="space-y-1">
                            <p className="font-semibold text-amber-800">
                              Tentatives échouées ({sub.deliveryAttempts || sub.deliveryFailureHistory.length})
                            </p>
                            {sub.deliveryFailureHistory.slice(0, 3).map((df) => (
                              <p key={df.id} className="text-slate-600">
                                <span className="font-mono">{formatDateTime(df.createdAt)}</span> · {DELIVERY_FAILURE_REASON_LABELS[df.reason]}
                                {df.rescheduledFor ? ` (report : ${df.rescheduledFor})` : ''}
                                {df.feeXof > 0 ? ` · Frais : ${formatXOF(df.feeXof)}` : ''}
                              </p>
                            ))}
                          </div>
                        )}
                        {sub.returnInfo && (
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-slate-700">
                              <strong className="text-slate-900">
                                Retour ({sub.returnInfo.condition}
                                {sub.returnInfo.requestedBy ? ` · par ${sub.returnInfo.requestedBy}` : ''}) :
                              </strong>{' '}
                              {sub.returnInfo.reason}
                              {sub.returnInfo.returnFeeXof ? ` · Frais retour : ${formatXOF(sub.returnInfo.returnFeeXof)}` : ''}
                              {sub.returnInfo.restockOffer ? ' · Remis en stock' : ''}
                              {sub.returnInfo.refundedAt ? ' · Remboursé' : ''}
                              {sub.returnInfo.rejectedReason ? ` · Refusé : ${sub.returnInfo.rejectedReason}` : ''}
                            </p>
                            {sub.returnInfo.photoUrl && (
                              <a href={sub.returnInfo.photoUrl} target="_blank" rel="noreferrer" className="shrink-0">
                                <img
                                  src={sub.returnInfo.photoUrl}
                                  alt="Justificatif retour"
                                  className="w-12 h-12 rounded object-cover border border-slate-300"
                                />
                              </a>
                            )}
                          </div>
                        )}
                        {sub.disputeInfo && (
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-red-800">
                              <strong>
                                Litige
                                {sub.disputeInfo.category ? ` (${DISPUTE_CATEGORY_LABELS[sub.disputeInfo.category]})` : ''}
                                {sub.disputeInfo.openedBy ? ` · par ${sub.disputeInfo.openedBy}` : ''} :
                              </strong>{' '}
                              {sub.disputeInfo.reason}
                              {sub.disputeInfo.resolution ? ` — Résolu : ${sub.disputeInfo.resolution}` : ''}
                            </p>
                            {sub.disputeInfo.evidencePhotoUrl && (
                              <a href={sub.disputeInfo.evidencePhotoUrl} target="_blank" rel="noreferrer" className="shrink-0">
                                <img
                                  src={sub.disputeInfo.evidencePhotoUrl}
                                  alt="Preuve litige"
                                  className="w-12 h-12 rounded object-cover border border-red-200"
                                />
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Historique compact */}
                    <div className="pt-2 border-t border-slate-100 space-y-1">
                      {sub.history.slice(-3).map((h) => (
                        <p key={h.id} className="text-xs text-slate-500">
                          <span className="font-mono">{formatDateTime(h.createdAt)}</span> · {h.actor} — {h.note}
                        </p>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Drawer>

      {/* MODALE MOTEUR D'ATTRIBUTION MULTI-CRITÈRES */}
      <Modal
        open={!!assignSub}
        onClose={() => setAssignSub(null)}
        title={`Attribution fournisseur — ${assignSub?.reference || ''}`}
        subtitle="Score pondéré : stock vérifié (35), fiabilité (25), priorité (15), délai (10), zone (5), marge (10). Jamais le prix seul."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              {assignSub?.quantity}× {assignSub?.productNameSnapshot}
            </p>
            <select
              value={assignMode}
              onChange={(e) => setAssignMode(e.target.value as AttributionMode)}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
            >
              <option value="MANUAL">Mode : Attribution manuelle</option>
              <option value="PRIORITY">Mode : Priorité P1/P2</option>
              <option value="AUTO_SCORE">Mode : Score multi-critères</option>
            </select>
          </div>

          {loadingCandidates ? (
            <p className="text-xs text-slate-500 py-6 text-center">Calcul des scores fournisseurs...</p>
          ) : candidates.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">Aucune offre fournisseur liée à ce produit.</p>
          ) : (
            <div className="space-y-2.5">
              {candidates.map((cand) => (
                <div
                  key={cand.offerId}
                  className={`p-4 rounded-md border text-xs ${
                    cand.disqualifiedReason
                      ? 'border-slate-200 bg-slate-50 opacity-75'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{cand.supplierName}</span>
                        <span className="text-slate-500">· {cand.commune} · P{cand.priority}</span>
                        <StockStatusText status={cand.stockStatus} isStale={cand.isStale} />
                        <span
                          className={`inline-flex px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${reliabilityTone(cand.reliabilityRate)}`}
                        >
                          Fiabilité {cand.reliabilityRate}%
                        </span>
                      </div>
                      <p className="font-mono font-tabular text-slate-700">
                        PA : <strong>{formatXOF(cand.purchasePriceXof)}</strong> · Marge :{' '}
                        <span className="text-teal-700">{formatXOF(cand.unitMarginXof)} ({cand.marginPct}%)</span> ·{' '}
                        Dispo : {cand.availableToSell} · Prép. : {cand.preparationDelayHours}h
                      </p>
                      {cand.disqualifiedReason ? (
                        <p className="text-red-700 font-medium">Exclu : {cand.disqualifiedReason}</p>
                      ) : (
                        <p className="text-slate-500">{cand.reasons.join(' · ')}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {!cand.disqualifiedReason && (
                        <div className="text-right">
                          <p className="font-mono text-base font-semibold text-slate-900">{cand.score}/100</p>
                          <p className="text-[11px] text-slate-500">Score</p>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={!!cand.disqualifiedReason}
                        onClick={() =>
                          handleAssign(
                            cand.offerId,
                            `Attribué en mode ${assignMode} (score ${cand.score}/100). Demande de confirmation requise.`
                          )
                        }
                        className="px-3 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:bg-slate-300 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        Attribuer
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <ProofOfDeliveryModal
        sub={proofSub}
        couriers={data.couriers}
        onClose={() => setProofSub(null)}
        onSaved={onRefresh}
        notify={notify}
      />

      <DeliveryFailureModal
        sub={failureSub}
        onClose={() => setFailureSub(null)}
        onSaved={onRefresh}
        notify={notify}
      />

      <ReturnDisputeModal
        ctx={returnCtx}
        onClose={() => setReturnCtx(null)}
        onSaved={onRefresh}
        notify={notify}
      />

      <QuickRefundModal
        ctx={refundCtx}
        onClose={() => setRefundCtx(null)}
        onSaved={onRefresh}
        notify={notify}
      />

      {/* MODALE CRÉATION COMMANDE MULTI-PRODUITS */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Enregistrer une commande client"
        subtitle="Le système fractionne automatiquement la commande en sous-commandes fournisseurs indépendantes."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateOrder} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Nom complet client *
              <input
                required
                type="text"
                value={orderForm.customerName}
                onChange={(e) => setOrderForm({ ...orderForm, customerName: e.target.value })}
                placeholder="Ex: Kouassi Serge"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Téléphone (+225) *
              <input
                required
                type="text"
                value={orderForm.customerPhone}
                onChange={(e) => setOrderForm({ ...orderForm, customerPhone: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Commune Abidjan *
              <select
                value={orderForm.commune}
                onChange={(e) => setOrderForm({ ...orderForm, commune: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {data.deliveryZones.map((z) => (
                  <option key={z.id} value={z.commune}>
                    {z.commune} ({formatXOF(z.customerFeeXof)})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Mode de paiement
              <select
                value={orderForm.paymentMethod}
                onChange={(e) => setOrderForm({ ...orderForm, paymentMethod: e.target.value as PaymentMethod })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {Object.entries(PAYMENT_METHOD_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
              Repère / Adresse précise *
              <input
                required
                type="text"
                value={orderForm.addressLandmark}
                onChange={(e) => setOrderForm({ ...orderForm, addressLandmark: e.target.value })}
                placeholder="Ex: Près de la pharmacie du Carrefour, immeuble B"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>

          <div className="pt-2 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-800">Articles commandés</p>
              <button
                type="button"
                onClick={addItemLine}
                className="text-xs font-medium text-teal-700 hover:text-teal-800"
              >
                + Ajouter une ligne
              </button>
            </div>
            {orderForm.items.map((item, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <select
                  value={item.productId}
                  onChange={(e) => {
                    const next = [...orderForm.items];
                    next[idx] = { ...next[idx], productId: e.target.value };
                    setOrderForm({ ...orderForm, items: next });
                  }}
                  className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {data.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatXOF(p.publicPriceXof)})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={item.quantity}
                  onChange={(e) => {
                    const next = [...orderForm.items];
                    next[idx] = { ...next[idx], quantity: Number(e.target.value) };
                    setOrderForm({ ...orderForm, items: next });
                  }}
                  className="w-16 rounded-md border border-slate-300 px-2 py-2 text-xs font-mono text-center"
                />
                {orderForm.items.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setOrderForm({ ...orderForm, items: orderForm.items.filter((_, i) => i !== idx) })
                    }
                    className="text-xs text-red-600 hover:text-red-800 px-2"
                  >
                    Retirer
                  </button>
                )}
              </div>
            ))}
          </div>

          <label className="block text-xs font-medium text-slate-700">
            Stratégie d’attribution initiale
            <select
              value={orderForm.autoAssignMode}
              onChange={(e) => setOrderForm({ ...orderForm, autoAssignMode: e.target.value as AttributionMode })}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="MANUAL">Manuelle (l’opérateur sélectionne chaque fournisseur)</option>
              <option value="PRIORITY">Par priorité P1 puis P2 (vérification requise)</option>
              <option value="AUTO_SCORE">Score multi-critères (vérification requise)</option>
            </select>
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Créer & fractionner
            </button>
          </div>
        </form>
      </Modal>

      <WhatsAppModal
        open={!!waCtx}
        onClose={() => setWaCtx(null)}
        supplierId={waCtx?.supplierId || null}
        supplierName={waCtx?.supplierName || ''}
        subOrderId={waCtx?.subOrderId || null}
        initialTemplate={waCtx?.templateType || 'ORDER_CONFIRM'}
        onLogged={onRefresh}
        notify={notify}
      />
    </div>
  );
}
