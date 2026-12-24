import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Download, Plus, CheckCircle2 } from 'lucide-react';
import {
  ELEVATED_SURFACE,
  ELEVATED_TABLE_CARD,
  buttonHover,
  buttonTap,
} from '../lib/animations.ts';
import {
  ACTIVE_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  formatDateTime,
  formatXOF,
  type PaymentMethod,
  type CashCollection,
} from '../../shared/types.ts';
import { api, type BootstrapPayload } from '../lib/api.ts';
import { Modal } from '../components/ModalDrawer.tsx';
import { ReconciliationPanel } from '../components/finance/ReconciliationPanel.tsx';

export function FinanceView({
  data,
  onRefresh,
  notify,
}: {
  data: BootstrapPayload;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [subTab, setSubTab] = useState<'PAYMENTS' | 'RECONCILIATION' | 'SETTLEMENTS' | 'REFUNDS' | 'LEDGER' | 'EXPENSES'>('PAYMENTS');
  const [collectPay, setCollectPay] = useState<CashCollection | null>(null);
  // C4 — annulation de reçu
  const [voidTarget, setVoidTarget] = useState<{ number: string; reason: string } | null>(null);
  const [collectForm, setCollectForm] = useState({
    collectedAmountXof: 0,
    /** Personne ayant physiquement reçu les espèces. */
    receivedBy: '',
    /** Livreur en charge de l'encaissement (base de la caisse livreur, chantier C1). */
    courierId: '',
    reference: '',
    // Par défaut le cash reste dans la caisse du livreur : la remise est un
    // acte distinct (onglet Logistique > Caisse), tracé dans le grand livre.
    markRemitted: false,
    note: '',
  });

  const [settModalSupplierId, setSettModalSupplierId] = useState<string | null>(null);
  const [settForm, setSettForm] = useState({
    paymentMethod: 'COD' as PaymentMethod,
    paymentReference: '',
    note: '',
  });

  const [expOpen, setExpOpen] = useState(false);
  const [expForm, setExpForm] = useState({
    category: 'PACKAGING' as 'LOGISTICS_EXTRA' | 'PACKAGING' | 'COMMUNICATION' | 'FAILED_DELIVERY' | 'MARKETING' | 'OTHER',
    label: '',
    amountXof: 2000,
  });

  const [refundOpen, setRefundOpen] = useState(false);
  const [refundForm, setRefundForm] = useState({
    orderId: '',
    subOrderId: '',
    amountXof: 0,
    method: 'COD' as PaymentMethod,
    paymentReference: '',
    reason: '',
    markSubOrderRefunded: true,
  });

  const metrics = data.metrics;
  const refunds = data.refunds || [];
  const reconciliations = data.reconciliations || [];
  const refundableOrders = useMemo(
    () =>
      data.orders
        .map((ord) => {
          const pay = data.payments.find((p) => p.orderId === ord.id);
          const maxRefundable = Math.max(0, (pay?.collectedAmountXof || 0) - (ord.refundedXof || 0));
          return { ord, maxRefundable };
        })
        .filter((x) => x.maxRefundable > 0),
    [data.orders, data.payments]
  );

  // Sous-commandes livrées, non encore réglées, groupées par fournisseur
  const payableGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        supplierId: string;
        supplierName: string;
        accountRef: string;
        eligibleSubs: typeof data.subOrders;
        blockedSubs: typeof data.subOrders;
        eligibleAmountXof: number;
        blockedAmountXof: number;
      }
    >();

    for (const sub of data.subOrders) {
      if (!sub.assignedSupplierId || sub.settlementId) continue;
      if (!['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status)) continue;
      const sup = data.suppliers.find((s) => s.id === sub.assignedSupplierId);
      if (!sup) continue;

      const pay = data.payments.find((p) => p.orderId === sub.orderId);
      const isCollected = !!pay && (pay.status === 'COLLECTED' || pay.status === 'REMITTED');

      if (!map.has(sup.id)) {
        map.set(sup.id, {
          supplierId: sup.id,
          supplierName: sup.businessName,
          accountRef: sup.paymentAccountRef || sup.phonePrimary,
          eligibleSubs: [],
          blockedSubs: [],
          eligibleAmountXof: 0,
          blockedAmountXof: 0,
        });
      }
      const grp = map.get(sup.id)!;
      if (isCollected) {
        grp.eligibleSubs.push(sub);
        grp.eligibleAmountXof += sub.supplierTotalCostXof;
      } else {
        grp.blockedSubs.push(sub);
        grp.blockedAmountXof += sub.supplierTotalCostXof;
      }
    }
    return Array.from(map.values());
  }, [data.subOrders, data.suppliers, data.payments]);

  const handleOpenCollect = (pay: CashCollection) => {
    setCollectPay(pay);
    const courier = data.couriers.find((c) => c.id === pay.courierId);
    setCollectForm({
      collectedAmountXof: pay.expectedAmountXof,
      receivedBy: pay.receivedBy || courier?.name || '',
      courierId: pay.courierId || '',
      reference: pay.reference.startsWith('COD-') ? `CASH-${pay.orderReference.slice(-3)}` : pay.reference,
      markRemitted: false,
      note: '',
    });
  };

  const handleSubmitCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectPay) return;
    try {
      await api.collectPayment(collectPay.id, {
        ...collectForm,
        courierId: collectForm.courierId || null,
      });
      notify('success', `Encaissement enregistré pour ${collectPay.orderReference}.`);
      setCollectPay(null);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const activeSettGroup = payableGroups.find((g) => g.supplierId === settModalSupplierId) || null;

  const handleSubmitSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSettGroup) return;
    try {
      await api.createSettlement({
        supplierId: activeSettGroup.supplierId,
        subOrderIds: activeSettGroup.eligibleSubs.map((s) => s.id),
        paymentMethod: settForm.paymentMethod,
        paymentReference: settForm.paymentReference,
        note: settForm.note,
      });
      notify('success', `Règlement fournisseur validé (${formatXOF(activeSettGroup.eligibleAmountXof)}).`);
      setSettModalSupplierId(null);
      setSettForm({ paymentMethod: 'COD', paymentReference: '', note: '' });
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createExpense(expForm);
      notify('success', `Dépense « ${expForm.label} » comptabilisée.`);
      setExpOpen(false);
      setExpForm({ category: 'PACKAGING', label: '', amountXof: 2000 });
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleSubmitRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.createRefund({
        orderId: refundForm.orderId,
        subOrderId: refundForm.subOrderId || null,
        amountXof: Math.round(refundForm.amountXof),
        method: refundForm.method,
        paymentReference: refundForm.paymentReference.trim(),
        reason: refundForm.reason.trim(),
        markSubOrderRefunded: refundForm.markSubOrderRefunded,
      });
      if (res.supplierAdjustmentRequired) {
        notify(
          'success',
          `Remboursement enregistré (${formatXOF(refundForm.amountXof)}). Attention : le fournisseur avait déjà été réglé — régularisation requise.`
        );
      } else {
        notify('success', `Remboursement enregistré (${formatXOF(refundForm.amountXof)}).`);
      }
      setRefundOpen(false);
      setRefundForm({
        orderId: '',
        subOrderId: '',
        amountXof: 0,
        method: 'COD',
        paymentReference: '',
        reason: '',
        markSubOrderRefunded: true,
      });
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleVoidReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    try {
      await api.voidReceipt(voidTarget.number, voidTarget.reason);
      notify('success', `Reçu ${voidTarget.number} annulé — il reste dans le journal.`);
      setVoidTarget(null);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleExportMonthlyCsv = () => {
    const months = new Map<
      string,
      {
        month: string;
        orders: number;
        gmvXof: number;
        collectedXof: number;
        supplierCostXof: number;
        deliveryChargedXof: number;
        deliveryBorneXof: number;
        refundsXof: number;
        expensesXof: number;
      }
    >();
    const ensure = (ym: string) => {
      let cur = months.get(ym);
      if (!cur) {
        cur = {
          month: ym,
          orders: 0,
          gmvXof: 0,
          collectedXof: 0,
          supplierCostXof: 0,
          deliveryChargedXof: 0,
          deliveryBorneXof: 0,
          refundsXof: 0,
          expensesXof: 0,
        };
        months.set(ym, cur);
      }
      return cur;
    };
    for (const o of data.orders) {
      if (o.overallStatus === 'CANCELLED') continue;
      const m = ensure((o.createdAt || '').slice(0, 7) || 'inconnu');
      m.orders += 1;
      m.gmvXof += o.totalCustomerXof || 0;
      m.deliveryChargedXof += o.deliveryFeeChargedXof || 0;
      m.deliveryBorneXof += o.logisticsCostBorneXof || 0;
      m.refundsXof += o.refundedXof || 0;
      const pay = data.payments.find((p) => p.orderId === o.id);
      if (pay) m.collectedXof += pay.collectedAmountXof || 0;
    }
    for (const s of data.subOrders) {
      if (s.status === 'CANCELLED' || s.status === 'SUPPLIER_REJECTED') continue;
      const m = ensure((s.createdAt || '').slice(0, 7) || 'inconnu');
      m.supplierCostXof += s.supplierTotalCostXof || 0;
    }
    for (const exp of data.expenses) {
      const m = ensure((exp.createdAt || '').slice(0, 7) || 'inconnu');
      m.expensesXof += exp.amountXof || 0;
    }
    const sorted = Array.from(months.values()).sort((a, b) => a.month.localeCompare(b.month));
    const header = [
      'Mois',
      'Commandes',
      'GMV commandé (FCFA)',
      'Encaissé réel (FCFA)',
      'Coût fournisseur (FCFA)',
      'Livraison facturée (FCFA)',
      'Coût livreur (FCFA)',
      'Remboursements (FCFA)',
      'Dépenses (FCFA)',
      'Résultat net est. (FCFA)',
    ].join(';');
    const lines = sorted.map((r) => {
      const net = r.collectedXof - r.supplierCostXof - r.deliveryBorneXof - r.refundsXof - r.expensesXof;
      return [
        r.month,
        r.orders,
        r.gmvXof,
        r.collectedXof,
        r.supplierCostXof,
        r.deliveryChargedXof,
        r.deliveryBorneXof,
        r.refundsXof,
        r.expensesXof,
        net,
      ].join(';');
    });
    const csv = `\uFEFF${header}\r\n${lines.join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `babisource-rapport-mensuel-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notify('success', 'Rapport mensuel CSV téléchargé.');
  };

  return (
    <div className="space-y-5 animate-panel-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Comptabilité FCFA & trésorerie</h1>
            <span
              className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                data.environment === 'production'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {data.environment === 'production' ? 'Production' : 'Environnement démo'}
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Chaque FCFA encaissé, remboursé, dépensé ou dû est tracé en entiers XOF dans un grand livre immuable.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            disabled={refundableOrders.length === 0}
            onClick={() => {
              const first = refundableOrders[0];
              if (first) {
                const orderSubs = data.subOrders.filter((s) => s.orderId === first.ord.id);
                const defaultSub =
                  orderSubs.find((s) => ['RETURNED', 'DISPUTED'].includes(s.status)) || orderSubs[0];
                const defaultAmt = defaultSub
                  ? Math.min(first.maxRefundable, defaultSub.unitPublicPriceXof * defaultSub.quantity)
                  : first.maxRefundable;
                setRefundForm({
                  orderId: first.ord.id,
                  subOrderId: defaultSub?.id || '',
                  amountXof: defaultAmt > 0 ? defaultAmt : first.maxRefundable,
                  method: 'COD',
                  paymentReference: '',
                  reason: '',
                  markSubOrderRefunded: !!defaultSub && ['RETURNED', 'DISPUTED'].includes(defaultSub.status),
                });
              }
              setRefundOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Remboursement
          </button>
          <button
            type="button"
            onClick={() => setExpOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Dépense
          </button>
          <motion.button
            type="button"
            onClick={handleExportMonthlyCsv}
            whileHover={buttonHover}
            whileTap={buttonTap}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:border-teal-400 shadow-[0_6px_18px_-8px_rgba(15,23,42,0.2)] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Rapport mensuel
          </motion.button>
          <motion.button
            type="button"
            onClick={async () => {
              try {
                await api.downloadFinanceCsv();
                notify('success', 'Export CSV du grand livre téléchargé.');
              } catch (err) {
                notify('error', (err as Error).message);
              }
            }}
            whileHover={buttonHover}
            whileTap={buttonTap}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 shadow-[0_10px_24px_-8px_rgba(15,23,42,0.45)] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter CSV
          </motion.button>
        </div>
      </div>

      {/* Synthèse financière stricte */}
      <div className={`grid grid-cols-2 lg:grid-cols-5 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 ${ELEVATED_SURFACE}`}>
        {[
          { label: 'Commandé (GMV)', value: metrics.orderedGmvXof, color: 'text-slate-900' },
          { label: 'Encaissé réel', value: metrics.cashCollectedXof, color: 'text-emerald-700' },
          { label: 'COD en attente', value: metrics.pendingCodXof, color: 'text-amber-700' },
          { label: 'Dû fournisseurs', value: metrics.supplierDuePayableXof, color: 'text-amber-700' },
          { label: 'Résultat net est.', value: metrics.netOperatingResultXof, color: metrics.netOperatingResultXof >= 0 ? 'text-teal-700' : 'text-red-700' },
        ].map((item) => (
          <div key={item.label} className="p-4">
            <p className="text-xs text-slate-500">{item.label}</p>
            <p className={`mt-1 text-lg font-mono font-tabular font-semibold ${item.color}`}>
              {formatXOF(item.value)}
            </p>
          </div>
        ))}
      </div>

      {/* Sous-onglets */}
      <div className="flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg overflow-x-auto w-fit">
        {[
          { id: 'PAYMENTS', label: `Encaissements & COD (${data.payments.length})` },
          { id: 'RECONCILIATION', label: `Rapprochement (${reconciliations.length})` },
          { id: 'SETTLEMENTS', label: `Règlements fournisseurs (${data.settlements.length})` },
          { id: 'REFUNDS', label: `Remboursements (${refunds.length})` },
          { id: 'LEDGER', label: `Grand livre (${data.ledger.length})` },
          { id: 'EXPENSES', label: `Dépenses (${data.expenses.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              subTab === t.id ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ENCAISSEMENTS & COD */}
      {subTab === 'PAYMENTS' && (
        <div className={ELEVATED_TABLE_CARD}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th className="text-left px-5 py-3">Commande / Réf.</th>
                  <th className="text-left px-4 py-3">Méthode</th>
                  <th className="text-left px-4 py-3">Reçu par</th>
                  <th className="text-right px-4 py-3">Attendu</th>
                  <th className="text-right px-4 py-3">Encaissé</th>
                  <th className="text-right px-4 py-3">Écart</th>
                  <th className="text-left px-4 py-3">Statut</th>
                  <th className="text-right px-5 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.payments.map((pay) => (
                  <tr key={pay.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3.5">
                      <p className="font-mono font-semibold text-slate-900">{pay.orderReference}</p>
                      <p className="text-xs font-mono text-slate-500">{pay.reference}</p>
                      {(() => {
                        const receipt = (data.receipts ?? []).find((r) => r.paymentId === pay.id);
                        if (!receipt) return null;
                        return (
                          <p className="mt-0.5 text-[11px] flex items-center gap-1.5">
                            <a
                              href={`/api/v1/receipts/${encodeURIComponent(receipt.number)}/print`}
                              target="_blank"
                              rel="noreferrer"
                              className="font-mono font-semibold text-teal-700 hover:underline"
                            >
                              {receipt.number}
                            </a>
                            {receipt.status === 'VOID' ? (
                              <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 font-semibold">
                                annulé
                              </span>
                            ) : (
                              <span className="text-slate-400">reçu client</span>
                            )}
                          </p>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-700 whitespace-nowrap">
                      {PAYMENT_METHOD_LABELS[pay.method]}
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600">
                      {pay.receivedBy || <span className="text-slate-400">Non encaissé</span>}
                      {(() => {
                        const courier = data.couriers.find((c) => c.id === pay.courierId);
                        return courier ? (
                          <span className="block text-[11px] text-slate-400">Livreur : {courier.name}</span>
                        ) : null;
                      })()}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-tabular text-slate-900">
                      {formatXOF(pay.expectedAmountXof)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-tabular text-emerald-700 font-medium">
                      {formatXOF(pay.collectedAmountXof)}
                    </td>
                    <td
                      className={`px-4 py-3.5 text-right font-mono font-tabular text-xs ${
                        pay.varianceXof === 0 ? 'text-slate-500' : 'text-red-700 font-semibold'
                      }`}
                    >
                      {formatXOF(pay.varianceXof)}
                    </td>
                    <td className="px-4 py-3.5 text-xs font-semibold">
                      <span
                        className={
                          pay.status === 'REMITTED' || pay.status === 'COLLECTED'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }
                      >
                        {pay.status === 'REMITTED'
                          ? 'Reversé'
                          : pay.status === 'COLLECTED'
                            ? 'Encaissé'
                            : pay.status === 'PARTIAL'
                              ? 'Partiel'
                              : pay.status === 'REFUNDED'
                                ? 'Remboursé'
                                : 'En attente'}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      {pay.status !== 'REMITTED' && pay.status !== 'REFUNDED' ? (
                        <button
                          type="button"
                          onClick={() => handleOpenCollect(pay)}
                          className="px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                        >
                          Encaisser
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">
                          {pay.status === 'REFUNDED' ? 'Remboursé' : 'Verrouillé'}
                        </span>
                      )}
                      {(() => {
                        const receipt = (data.receipts ?? []).find(
                          (r) => r.paymentId === pay.id && r.status === 'ISSUED'
                        );
                        if (!receipt) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidTarget({ number: receipt.number, reason: '' });
                            }}
                            className="ml-2 px-2 py-1 rounded-md border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Annuler le reçu
                          </button>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* RAPPROCHEMENT RÉEL MOBILE MONEY / BANQUE */}
      {subTab === 'RECONCILIATION' && (
        <ReconciliationPanel
          reconciliations={reconciliations}
          onConfirmed={onRefresh}
          notify={notify}
        />
      )}

      {/* RÈGLEMENTS FOURNISSEURS */}
      {subTab === 'SETTLEMENTS' && (
        <div className="space-y-6">
          <div className={ELEVATED_TABLE_CARD}>
            <div className="px-5 py-3.5 border-b border-slate-200">
              <p className="text-sm font-semibold text-slate-900">Soldes à reverser aux fournisseurs</p>
              <p className="text-xs text-slate-500">
                Règle de sécurité : un fournisseur ne peut être réglé que sur des commandes livrées ET effectivement encaissées.
              </p>
            </div>
            {payableGroups.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-slate-500">
                Aucun solde fournisseur en attente de reversement.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {payableGroups.map((g) => (
                  <div key={g.supplierId} className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1 text-xs">
                      <p className="text-sm font-semibold text-slate-900">{g.supplierName}</p>
                      <p className="text-slate-500">Compte : {g.accountRef}</p>
                      <p className="font-mono font-tabular text-emerald-700">
                        Éligible maintenant (encaissé) : <strong>{formatXOF(g.eligibleAmountXof)}</strong> ({g.eligibleSubs.length} sous-commande(s))
                      </p>
                      {g.blockedAmountXof > 0 && (
                        <p className="font-mono font-tabular text-amber-700">
                          Bloqué (COD non reversé) : {formatXOF(g.blockedAmountXof)} ({g.blockedSubs.length} sous-commande(s))
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={g.eligibleAmountXof === 0}
                      onClick={() => {
                        setSettModalSupplierId(g.supplierId);
                        setSettForm({ paymentMethod: 'COD', paymentReference: '', note: '' });
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Valider le règlement
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={ELEVATED_TABLE_CARD}>
            <div className="px-5 py-3.5 border-b border-slate-200">
              <p className="text-sm font-semibold text-slate-900">Historique des règlements validés (verrouillés)</p>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th className="text-left px-5 py-2.5">Référence</th>
                  <th className="text-left px-4 py-2.5">Fournisseur</th>
                  <th className="text-left px-4 py-2.5">Canal / Justificatif</th>
                  <th className="text-right px-4 py-2.5">Montant</th>
                  <th className="text-right px-5 py-2.5">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.settlements.map((st) => {
                  const sup = data.suppliers.find((s) => s.id === st.supplierId);
                  return (
                    <tr key={st.id}>
                      <td className="px-5 py-3 font-mono font-semibold text-slate-900">{st.reference}</td>
                      <td className="px-4 py-3 text-slate-800">{sup?.businessName || st.supplierId}</td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-600">
                        {PAYMENT_METHOD_LABELS[st.paymentMethod]} · {st.paymentReference}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular font-semibold text-slate-900">
                        {formatXOF(st.amountXof)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs text-slate-500">
                        {formatDateTime(st.paidAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* REMBOURSEMENTS CLIENTS */}
      {subTab === 'REFUNDS' && (
        <div className={ELEVATED_TABLE_CARD}>
          {refunds.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-slate-500">
              Aucun remboursement enregistré.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-3">Réf. / Commande</th>
                    <th className="text-left px-4 py-3">Canal / Justificatif</th>
                    <th className="text-left px-4 py-3">Motif</th>
                    <th className="text-right px-4 py-3">Montant</th>
                    <th className="text-right px-5 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {refunds.map((rf) => {
                    const sub = rf.subOrderId ? data.subOrders.find((s) => s.id === rf.subOrderId) : null;
                    return (
                      <tr key={rf.id}>
                        <td className="px-5 py-3">
                          <p className="font-mono font-semibold text-slate-900">{rf.reference}</p>
                          <p className="text-xs font-mono text-slate-500">
                            {rf.orderReference}
                            {sub ? ` · ${sub.reference}` : rf.subOrderId ? ` · ${rf.subOrderId}` : ''}
                          </p>
                        </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-700">
                        {PAYMENT_METHOD_LABELS[rf.method]} · {rf.paymentReference}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{rf.reason}</td>
                      <td className="px-4 py-3 text-right font-mono font-tabular font-semibold text-red-700">
                        − {formatXOF(rf.amountXof)}
                      </td>
                        <td className="px-5 py-3 text-right font-mono text-xs text-slate-500">
                          {formatDateTime(rf.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* GRAND LIVRE IMMUABLE */}
      {subTab === 'LEDGER' && (
        <div className={ELEVATED_TABLE_CARD}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th className="text-left px-5 py-3">Date</th>
                  <th className="text-left px-4 py-3">Type</th>
                  <th className="text-left px-4 py-3">Référence</th>
                  <th className="text-left px-4 py-3">Description</th>
                  <th className="text-right px-5 py-3">Montant (FCFA)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.ledger.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-mono text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(l.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{l.entryType}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800 whitespace-nowrap">{l.reference}</td>
                    <td className="px-4 py-3 text-xs text-slate-800">{l.description}</td>
                    <td
                      className={`px-5 py-3 text-right font-mono font-tabular font-semibold whitespace-nowrap ${
                        l.direction === 'INFLOW' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {l.direction === 'INFLOW' ? '+' : '−'} {formatXOF(l.amountXof)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DÉPENSES */}
      {subTab === 'EXPENSES' && (
        <div className={ELEVATED_TABLE_CARD}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                <th className="text-left px-5 py-3">Référence</th>
                <th className="text-left px-4 py-3">Catégorie</th>
                <th className="text-left px-4 py-3">Libellé</th>
                <th className="text-right px-4 py-3">Montant</th>
                <th className="text-right px-5 py-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.expenses.map((ex) => (
                <tr key={ex.id}>
                  <td className="px-5 py-3 font-mono font-medium text-slate-900">{ex.reference}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{ex.category}</td>
                  <td className="px-4 py-3 text-slate-800">{ex.label}</td>
                  <td className="px-4 py-3 text-right font-mono font-tabular font-semibold text-red-700">
                    {formatXOF(ex.amountXof)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-xs text-slate-500">
                    {formatDateTime(ex.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* MODALE ENCAISSEMENT / RAPPROCHEMENT COD */}
      <Modal
        open={!!collectPay}
        onClose={() => setCollectPay(null)}
        title={`Enregistrer un encaissement — ${collectPay?.orderReference || ''}`}
        subtitle="Une commande livrée en COD ne devient payée qu’après validation réelle de la collecte et du reversement."
      >
        {collectPay && (
          <form onSubmit={handleSubmitCollect} className="space-y-4">
            <p className="text-xs text-slate-600">
              Montant attendu : <strong className="font-mono text-slate-900">{formatXOF(collectPay.expectedAmountXof)}</strong>
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-slate-700">
                Montant réellement encaissé (FCFA) *
                <input
                  required
                  type="number"
                  min={0}
                  value={collectForm.collectedAmountXof}
                  onChange={(e) => setCollectForm({ ...collectForm, collectedAmountXof: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Reçu par (personne ayant encaissé) *
                <input
                  required
                  type="text"
                  value={collectForm.receivedBy}
                  onChange={(e) => setCollectForm({ ...collectForm, receivedBy: e.target.value })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Livreur en charge de l'encaissement (optionnel)
              <select
                value={collectForm.courierId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  const courier = data.couriers.find((c) => c.id === nextId);
                  setCollectForm({
                    ...collectForm,
                    courierId: nextId,
                    receivedBy: collectForm.receivedBy || courier?.name || '',
                  });
                }}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">— Aucun (remise directe au bureau) —</option>
                {data.couriers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <span className="block text-[11px] text-slate-500 mt-1">
                Rattacher l'encaissement à un livreur prépare la caisse livreur (solde, plafond, remise).
              </span>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Référence du reçu de caisse *
              <input
                required
                type="text"
                value={collectForm.reference}
                onChange={(e) => setCollectForm({ ...collectForm, reference: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={collectForm.markRemitted}
                onChange={(e) => setCollectForm({ ...collectForm, markRemitted: e.target.checked })}
              />
              Le livreur a remis les espèces au bureau dans la foulée
            </label>
            <p className="text-[11px] text-slate-500 -mt-2">
              Décoché (recommandé) : le cash reste dans la caisse du livreur jusqu’à la remise,
              visible dans Logistique › Caisse.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCollectPay(null)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
                Annuler
              </button>
              <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
                Valider l’encaissement
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODALE RÈGLEMENT FOURNISSEUR */}
      <Modal
        open={!!activeSettGroup}
        onClose={() => setSettModalSupplierId(null)}
        title={`Valider règlement — ${activeSettGroup?.supplierName || ''}`}
        subtitle="Protection anti-double règlement : les sous-commandes sélectionnées seront verrouillées définitivement."
      >
        {activeSettGroup && (
          <form onSubmit={handleSubmitSettlement} className="space-y-4">
            <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs space-y-1">
              <p className="font-mono font-semibold text-slate-900">
                Montant à reverser : {formatXOF(activeSettGroup.eligibleAmountXof)}
              </p>
              <p className="text-slate-600">
                Lignes : {activeSettGroup.eligibleSubs.map((s) => s.reference).join(', ')}
              </p>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Canal de versement
              <select
                value={settForm.paymentMethod}
                onChange={(e) => setSettForm({ ...settForm, paymentMethod: e.target.value as PaymentMethod })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {ACTIVE_PAYMENT_METHODS.map((k) => (
                  <option key={k} value={k}>{PAYMENT_METHOD_LABELS[k]}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Référence du bordereau / reçu espèces *
              <input
                required
                type="text"
                value={settForm.paymentReference}
                onChange={(e) => setSettForm({ ...settForm, paymentReference: e.target.value })}
                placeholder="Ex: WV-OUT-78412"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setSettModalSupplierId(null)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
                Annuler
              </button>
              <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
                Exécuter & verrouiller
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODALE DÉPENSE */}
      <Modal open={expOpen} onClose={() => setExpOpen(false)} title="Enregistrer une dépense opérationnelle">
        <form onSubmit={handleSubmitExpense} className="space-y-4">
          <label className="block text-xs font-medium text-slate-700">
            Catégorie
            <select
              value={expForm.category}
              onChange={(e) => setExpForm({ ...expForm, category: e.target.value as typeof expForm.category })}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="PACKAGING">Emballages & sachets</option>
              <option value="COMMUNICATION">Crédit appel / WhatsApp</option>
              <option value="LOGISTICS_EXTRA">Supplément logistique</option>
              <option value="FAILED_DELIVERY">Course échouée</option>
              <option value="MARKETING">Marketing / visuels</option>
              <option value="OTHER">Autre dépense</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-700">
            Libellé *
            <input
              required
              type="text"
              value={expForm.label}
              onChange={(e) => setExpForm({ ...expForm, label: e.target.value })}
              placeholder="Ex: Course retour colis non récupéré"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700">
            Montant (FCFA entier) *
            <input
              required
              type="number"
              min={50}
              value={expForm.amountXof}
              onChange={(e) => setExpForm({ ...expForm, amountXof: Number(e.target.value) })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setExpOpen(false)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800">
              Comptabiliser
            </button>
          </div>
        </form>
      </Modal>
      {/* MODALE REMBOURSEMENT CLIENT */}
      <Modal
        open={refundOpen}
        onClose={() => setRefundOpen(false)}
        title="Enregistrer un remboursement client"
        subtitle="Le remboursement est strictement plafonné au montant réellement encaissé et inscrit au grand livre."
      >
        <form onSubmit={handleSubmitRefund} className="space-y-4">
          <label className="block text-xs font-medium text-slate-700">
            Commande concernée *
            <select
              required
              value={refundForm.orderId}
              onChange={(e) => {
                const picked = refundableOrders.find((x) => x.ord.id === e.target.value);
                const orderSubs = data.subOrders.filter((s) => s.orderId === e.target.value);
                const defaultSub =
                  orderSubs.find((s) => ['RETURNED', 'DISPUTED'].includes(s.status)) || orderSubs[0];
                const defaultAmt = defaultSub && picked
                  ? Math.min(picked.maxRefundable, defaultSub.unitPublicPriceXof * defaultSub.quantity)
                  : picked?.maxRefundable || 0;
                setRefundForm({
                  ...refundForm,
                  orderId: e.target.value,
                  subOrderId: defaultSub?.id || '',
                  amountXof: defaultAmt > 0 ? defaultAmt : picked?.maxRefundable || 0,
                  method: 'COD',
                  markSubOrderRefunded: !!defaultSub && ['RETURNED', 'DISPUTED'].includes(defaultSub.status),
                });
              }}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {refundableOrders.map(({ ord, maxRefundable }) => (
                <option key={ord.id} value={ord.id}>
                  {ord.reference} — {ord.customerName} (max {formatXOF(maxRefundable)})
                </option>
              ))}
            </select>
          </label>
          {(() => {
            const picked = refundableOrders.find((x) => x.ord.id === refundForm.orderId);
            const orderSubs = data.subOrders.filter((s) => s.orderId === refundForm.orderId);
            const selectedSub = orderSubs.find((s) => s.id === refundForm.subOrderId) || null;
            return (
              <>
                <label className="block text-xs font-medium text-slate-700">
                  Sous-commande / colis concerné
                  <select
                    value={refundForm.subOrderId}
                    onChange={(e) => {
                      const nextSub = orderSubs.find((s) => s.id === e.target.value) || null;
                      const maxRef = picked?.maxRefundable || 0;
                      const lineAmt = nextSub
                        ? Math.min(maxRef, nextSub.unitPublicPriceXof * nextSub.quantity)
                        : maxRef;
                      setRefundForm({
                        ...refundForm,
                        subOrderId: e.target.value,
                        amountXof: lineAmt > 0 ? lineAmt : maxRef,
                        markSubOrderRefunded: !!nextSub && ['RETURNED', 'DISPUTED'].includes(nextSub.status),
                      });
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Toute la commande (remboursement global)</option>
                    {orderSubs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.reference} — {s.quantity}× {s.productNameSnapshot} ({formatXOF(s.unitPublicPriceXof * s.quantity)}) [{s.status}]
                      </option>
                    ))}
                  </select>
                </label>
                {selectedSub?.settlementId && (
                  <div className="p-2.5 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    Attention : le fournisseur de cette sous-commande a déjà été réglé (<strong>{selectedSub.settlementId}</strong>). Pensez à régulariser ce montant.
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-xs font-medium text-slate-700">
                    Montant (FCFA) *
                    <input
                      required
                      type="number"
                      min={1}
                      max={picked?.maxRefundable || undefined}
                      value={refundForm.amountXof}
                      onChange={(e) => setRefundForm({ ...refundForm, amountXof: Number(e.target.value) })}
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-700">
                    Canal de remboursement *
                    <select
                      value={refundForm.method}
                      onChange={(e) => setRefundForm({ ...refundForm, method: e.target.value as PaymentMethod })}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {ACTIVE_PAYMENT_METHODS.map((k) => (
                        <option key={k} value={k}>{PAYMENT_METHOD_LABELS[k]}</option>
                      ))}
                    </select>
                  </label>
                </div>
              </>
            );
          })()}
          <label className="block text-xs font-medium text-slate-700">
            Référence du reçu espèces *
            <input
              required
              type="text"
              value={refundForm.paymentReference}
              onChange={(e) => setRefundForm({ ...refundForm, paymentReference: e.target.value })}
              placeholder="Ex : WV-RFD-90421"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700">
            Motif du remboursement *
            <input
              required
              type="text"
              value={refundForm.reason}
              onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })}
              placeholder="Ex : Article retourné intact sous délai"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={refundForm.markSubOrderRefunded}
              onChange={(e) => setRefundForm({ ...refundForm, markSubOrderRefunded: e.target.checked })}
              disabled={!refundForm.subOrderId}
            />
            Marquer la sous-commande associée comme « Remboursée »
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setRefundOpen(false)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800">
              Valider le remboursement
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={voidTarget !== null}
        onClose={() => setVoidTarget(null)}
        title={`Annuler le reçu ${voidTarget?.number ?? ''}`}
      >
        <form onSubmit={handleVoidReceipt} className="space-y-4">
          <p className="text-xs text-slate-600">
            Un reçu ne se supprime jamais : il passe en « annulé », garde son empreinte et reste
            dans le journal. Émettez un nouveau reçu si un encaissement correctif a lieu.
          </p>
          <label className="block text-xs font-medium text-slate-700">
            Motif de l’annulation *
            <textarea
              required
              rows={2}
              value={voidTarget?.reason ?? ''}
              onChange={(e) =>
                setVoidTarget((current) => (current ? { ...current, reason: e.target.value } : current))
              }
              placeholder="Ex. erreur de montant, remboursement intégral au client…"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setVoidTarget(null)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Retour
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-red-600 text-white text-xs font-medium hover:bg-red-700">
              Annuler le reçu
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
