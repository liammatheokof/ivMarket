import { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Plus,
  Phone,
  Download,
  Truck,
  MapPin,
  Clock,
  CheckCircle2,
  Wallet,
  AlertTriangle,
  ArrowDownToLine,
  ShieldAlert,
  Settings2,
  Lock,
  FileDown,
  Banknote,
  ClipboardCheck,
} from 'lucide-react';
import {
  CASH_MOVEMENT_LABELS,
  PAYMENT_METHOD_LABELS,
  formatXOF,
  type CashMovement,
  type CashClosing,
  type CourierCashPosition,
  type PaymentMethodCode,
} from '../../shared/types.ts';
import { api, type BootstrapPayload } from '../lib/api.ts';
import { Modal } from '../components/ModalDrawer.tsx';
import { OrderStatusText } from '../components/StatusText.tsx';
import {
  ELEVATED_SURFACE,
  ELEVATED_TABLE_CARD,
  buttonHover,
  buttonTap,
  cardHover,
  dashboardCard,
  tableRowHover,
} from '../lib/animations.ts';

type LogisticsTab = 'RUNS' | 'COURIERS' | 'ZONES' | 'COSTS' | 'CASH';

/** « 26 h », « 3 j 4 h » — ancienneté du cash détenu par un livreur. */
function formatHeldDuration(hours: number | null): string {
  if (hours === null || Number.isNaN(hours)) return '—';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  const days = Math.floor(hours / 24);
  const rest = Math.round(hours % 24);
  return rest > 0 ? `${days} j ${rest} h` : `${days} j`;
}

export function LogisticsView({
  data,
  onRefresh,
  notify,
  initialSubTab,
}: {
  data: BootstrapPayload;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
  /** Onglet ciblé depuis une alerte (ex. « CASH »). */
  initialSubTab?: string;
}) {
  const [subTab, setSubTab] = useState<LogisticsTab>((initialSubTab as LogisticsTab) || 'RUNS');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab as LogisticsTab);
  }, [initialSubTab]);
  const [runFilter, setRunFilter] = useState<'ALL' | 'TO_ASSIGN' | 'PREPARING' | 'IN_TRANSIT'>('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [courierForm, setCourierForm] = useState({
    name: '',
    phone: '+225 ',
    vehicle: 'MOTO' as 'MOTO' | 'VOITURE' | 'TRICYCLE',
    communes: 'Plateau, Cocody, Marcory',
    notes: '',
  });

  const [remitOpen, setRemitOpen] = useState(false);
  const [remitForm, setRemitForm] = useState({ courierId: '', amountXof: '', reference: '', note: '' });
  const [remitSaving, setRemitSaving] = useState(false);
  const [limitOpen, setLimitOpen] = useState(false);
  const [limitForm, setLimitForm] = useState({ courierId: '', cashLimitXof: '', floatXof: '' });
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustForm, setAdjustForm] = useState({ courierId: '', amountXof: '', reason: '' });
  // C3 — clôtures de caisse (Z)
  const today = new Date().toISOString().slice(0, 10);
  const [zDate, setZDate] = useState(today);
  const [zReport, setZReport] = useState<{
    closings: CashClosing[];
    deposits: Array<{ id: string; reference: string; amountXof: number; bankAccount: string }>;
    totals: {
      closingsCount: number;
      expectedXof: number;
      countedXof: number;
      varianceXof: number;
      depositedXof: number;
      pendingValidationCount: number;
      openCount: number;
    };
  } | null>(null);
  const [varianceData, setVarianceData] = useState<{
    kpis: {
      total: number;
      openCount: number;
      explainedCount: number;
      resolvedCount: number;
      overdueCount: number;
      varianceXof: number;
      pendingDeductionsXof: number;
      byCourier: Array<{ courierName: string; cases: number; varianceRatePct: number }>;
    };
    cases: Array<{
      id: string;
      reference: string;
      courierName: string;
      businessDate: string;
      amountXof: number;
      status: 'OPEN' | 'EXPLAINED' | 'RESOLVED';
      explanation: string;
      decision: 'DEDUCTION' | 'REFUND' | 'WRITE_OFF' | null;
      decisionXof: number;
      dueAt: string;
      overdue: boolean;
      daysLeft: number;
      deductionPending: boolean;
    }>;
  } | null>(null);
  const [explainTarget, setExplainTarget] = useState<{ id: string; reference: string } | null>(null);
  const [explainText, setExplainText] = useState('');
  const [decideTarget, setDecideTarget] = useState<{ id: string; reference: string; amountXof: number } | null>(null);
  const [decideForm, setDecideForm] = useState<{ decision: 'DEDUCTION' | 'REFUND' | 'WRITE_OFF'; amountXof: string; note: string }>({
    decision: 'DEDUCTION',
    amountXof: '',
    note: '',
  });
  const [suspendTarget, setSuspendTarget] = useState<{ id: string; name: string } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeForm, setCloseForm] = useState({ courierId: '', countedXof: '', varianceReason: '', note: '' });
  const [validateTarget, setValidateTarget] = useState<CashClosing | null>(null);
  const [validateForm, setValidateForm] = useState({ varianceReason: '', note: '' });
  const [depositOpen, setDepositOpen] = useState(false);
  const [depositForm, setDepositForm] = useState({ bankAccount: '', slipReference: '', note: '' });

  const cashRegister = data.cashRegister;
  const cashPositions = useMemo<CourierCashPosition[]>(
    () => cashRegister?.couriers ?? [],
    [cashRegister]
  );
  const heldCashTotalXof = cashRegister?.totals.balanceXof ?? 0;

  const openRemit = (position: CourierCashPosition) => {
    setRemitForm({
      courierId: position.courierId,
      amountXof: String(position.balanceXof),
      reference: `REMISE-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
      note: '',
    });
    setRemitOpen(true);
  };

  const openLimit = (position: CourierCashPosition) => {
    setLimitForm({
      courierId: position.courierId,
      cashLimitXof: String(position.cashLimitXof),
      floatXof: String(position.floatXof),
    });
    setLimitOpen(true);
  };

  const openAdjust = (position: CourierCashPosition) => {
    setAdjustForm({ courierId: position.courierId, amountXof: '', reason: '' });
    setAdjustOpen(true);
  };

  const handleRemit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remitForm.courierId) return;
    setRemitSaving(true);
    try {
      const amount = Number(remitForm.amountXof);
      await api.createRemittance({
        courierId: remitForm.courierId,
        amountXof: Number.isFinite(amount) && amount > 0 ? amount : undefined,
        reference: remitForm.reference,
        note: remitForm.note,
      });
      notify('success', 'Remise d’espèces enregistrée — caisse livreur mise à jour.');
      setRemitOpen(false);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setRemitSaving(false);
    }
  };

  const handleLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.updateCourierCashLimit(
        limitForm.courierId,
        Number(limitForm.cashLimitXof) || 0,
        Number(limitForm.floatXof) || 0
      );
      notify('success', 'Plafond et fonds de caisse mis à jour.');
      setLimitOpen(false);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createCashAdjustment({
        courierId: adjustForm.courierId,
        amountXof: Number(adjustForm.amountXof),
        reason: adjustForm.reason,
      });
      notify('success', 'Ajustement de caisse enregistré.');
      setAdjustOpen(false);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const loadVariances = async () => {
    try {
      const result = await api.varianceCases();
      setVarianceData({ kpis: result.kpis, cases: result.cases });
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  useEffect(() => {
    void loadVariances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const openExplain = (varianceCase: { id: string; reference: string; explanation: string }) => {
    setExplainTarget({ id: varianceCase.id, reference: varianceCase.reference });
    setExplainText(varianceCase.explanation);
  };

  const openDecide = (varianceCase: { id: string; reference: string; amountXof: number }) => {
    setDecideTarget({
      id: varianceCase.id,
      reference: varianceCase.reference,
      amountXof: varianceCase.amountXof,
    });
    setDecideForm({ decision: 'DEDUCTION', amountXof: String(Math.abs(varianceCase.amountXof)), note: '' });
  };

  const handleExplainVariance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!explainTarget) return;
    try {
      await api.explainVarianceCase(explainTarget.id, explainText);
      notify('success', `Écart ${explainTarget.reference} expliqué — prêt à être arbitré.`);
      setExplainTarget(null);
      setExplainText('');
      await loadVariances();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleDecideVariance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decideTarget) return;
    try {
      const result = await api.decideVarianceCase(decideTarget.id, {
        decision: decideForm.decision,
        amountXof: decideForm.amountXof ? Number(decideForm.amountXof) : undefined,
        note: decideForm.note,
      });
      notify(
        'success',
        `Écart ${result.varianceCase.reference} instruit (${formatXOF(result.varianceCase.decisionXof)}).`
      );
      setDecideTarget(null);
      await loadVariances();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleSettleDeduction = async (id: string, reference: string) => {
    try {
      await api.settleVarianceDeduction(id, 'Prélevée sur le règlement');
      notify('success', `Retenue ${reference} prélevée.`);
      await loadVariances();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const loadZ = async () => {
    try {
      const report = await api.cashZReport(zDate);
      setZReport({
        closings: report.closings,
        deposits: report.deposits.map((d) => ({
          id: d.id,
          reference: d.reference,
          amountXof: d.amountXof,
          bankAccount: d.bankAccount,
        })),
        totals: report.totals,
      });
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  useEffect(() => {
    void loadZ();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zDate, data]);

  const approvedUndeposited = (zReport?.closings ?? []).filter(
    (c) => c.status === 'APPROVED' && !c.bankDepositId
  );
  const depositableXof = approvedUndeposited.reduce((sum, c) => sum + c.countedXof, 0);

  const openPrepare = (courierId?: string) => {
    const first = courierId || cashPositions.find((p) => p.balanceXof > 0)?.courierId || '';
    const balance = cashPositions.find((p) => p.courierId === first)?.balanceXof ?? 0;
    setCloseForm({
      courierId: first,
      countedXof: balance ? String(balance) : '',
      varianceReason: '',
      note: '',
    });
    setCloseOpen(true);
  };

  const openDeposit = () => {
    setDepositForm({
      bankAccount: 'SGCI — compte caisse',
      slipReference: `BORD-${zDate.replace(/-/g, '')}`,
      note: '',
    });
    setDepositOpen(true);
  };

  const openSuspend = (courierId: string) => {
    const courier = data.couriers.find((c) => c.id === courierId);
    setSuspendTarget({ id: courierId, name: courier?.name ?? courierId });
    setSuspendReason('');
  };

  const handleSuspendCourier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    try {
      await api.suspendCourier(suspendTarget.id, suspendReason);
      notify('success', `${suspendTarget.name} suspendu : aucune nouvelle course cash.`);
      setSuspendTarget(null);
      setSuspendReason('');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleResumeCourier = async (courierId: string) => {
    try {
      await api.resumeCourier(courierId);
      notify('success', 'Livreur réactivé.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handlePrepareClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const closing = await api.prepareCashClosing({
        courierId: closeForm.courierId,
        businessDate: zDate,
        countedXof: closeForm.countedXof ? Number(closeForm.countedXof) : undefined,
        note: closeForm.note,
      });
      await api.submitCashClosing(closing.id, {
        varianceReason: closeForm.varianceReason,
        note: closeForm.note,
      });
      notify('success', `Clôture ${closing.reference} préparée et soumise à validation.`);
      setCloseOpen(false);
      await loadZ();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleValidateClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateTarget) return;
    try {
      const result = await api.validateCashClosing(validateTarget.id, {
        varianceReason: validateForm.varianceReason,
        note: validateForm.note,
      });
      notify(
        'success',
        result.needsSupervisor
          ? `Clôture ${result.closing.reference} validée — écart de ${formatXOF(result.closing.varianceXof)} à approuver par un superviseur.`
          : `Clôture ${result.closing.reference} validée, caisse soldée.`
      );
      setValidateTarget(null);
      setValidateForm({ varianceReason: '', note: '' });
      await loadZ();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleApproveClosing = async (closing: CashClosing) => {
    try {
      await api.approveCashClosing(closing.id, {});
      notify('success', `Clôture ${closing.reference} approuvée — journée verrouillée.`);
      await loadZ();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const deposit = await api.createCashDeposit({
        businessDate: zDate,
        bankAccount: depositForm.bankAccount,
        slipReference: depositForm.slipReference,
        note: depositForm.note,
      });
      notify('success', `Dépôt ${deposit.reference} enregistré (${formatXOF(deposit.amountXof)}).`);
      setDepositOpen(false);
      await loadZ();
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleExportZ = async () => {
    try {
      const csv = await api.cashZExportCsv(zDate);
      const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `cloture-caisse-${zDate}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      notify('success', 'Export Z téléchargé.');
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const activeRuns = useMemo(
    () =>
      data.subOrders.filter((s) =>
        ['READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'PREPARING'].includes(s.status)
      ),
    [data.subOrders]
  );

  const filteredRuns = useMemo(() => {
    if (runFilter === 'TO_ASSIGN') return activeRuns.filter((s) => s.status === 'READY_FOR_PICKUP' && !s.courierId);
    if (runFilter === 'PREPARING') return activeRuns.filter((s) => s.status === 'PREPARING');
    if (runFilter === 'IN_TRANSIT') return activeRuns.filter((s) => ['PICKED_UP', 'IN_TRANSIT'].includes(s.status));
    return activeRuns;
  }, [activeRuns, runFilter]);

  const kpis = useMemo(() => {
    const deliveredSubs = data.subOrders.filter((s) =>
      ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(s.status)
    );
    const failedAttempts = data.subOrders.reduce((acc, s) => acc + (s.deliveryAttempts || 0), 0);
    const totalAttempts = deliveredSubs.length + failedAttempts;
    const successRate = totalAttempts > 0 ? Math.round((deliveredSubs.length / totalAttempts) * 100) : 100;

    const totalCharged = data.orders.reduce((acc, o) => acc + (o.deliveryFeeChargedXof || 0), 0);
    const totalBorne = data.orders.reduce((acc, o) => acc + (o.logisticsCostBorneXof || 0), 0);
    const avgCourierCost =
      data.deliveryZones.length > 0
        ? Math.round(data.deliveryZones.reduce((acc, z) => acc + z.courierCostXof, 0) / data.deliveryZones.length)
        : 0;
    const avgDelayH =
      data.deliveryZones.length > 0
        ? Math.round(
            (data.deliveryZones.reduce((acc, z) => acc + z.estimatedDelayHours, 0) / data.deliveryZones.length) * 10
          ) / 10
        : 0;

    const activeCouriers = data.couriers.filter((c) => c.isActive !== false);
    const freeCouriers = activeCouriers.filter(
      (c) =>
        !data.subOrders.some(
          (s) => s.courierId === c.id && ['READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT'].includes(s.status)
        )
    );

    return {
      activeCount: activeRuns.length,
      toAssignCount: activeRuns.filter((s) => s.status === 'READY_FOR_PICKUP' && !s.courierId).length,
      deliveredCount: deliveredSubs.length,
      failedAttempts,
      successRate,
      logisticsMarginXof: totalCharged - totalBorne,
      totalCharged,
      totalBorne,
      avgCourierCost,
      avgDelayH,
      freeCouriersCount: freeCouriers.length,
      activeCouriersCount: activeCouriers.length,
    };
  }, [activeRuns, data.couriers, data.deliveryZones, data.orders, data.subOrders]);

  const zoneAnalytics = useMemo(() => {
    return data.deliveryZones.map((z) => {
      const zoneOrders = data.orders.filter((o) => o.commune.toLowerCase() === z.commune.toLowerCase());
      const zoneSubIds = new Set(zoneOrders.map((o) => o.id));
      const zoneSubs = data.subOrders.filter((s) => zoneSubIds.has(s.orderId));
      const delivered = zoneSubs.filter((s) =>
        ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(s.status)
      ).length;
      const inProgress = zoneSubs.filter((s) =>
        ['PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT'].includes(s.status)
      ).length;
      const coveringCouriers = data.couriers.filter(
        (c) => c.isActive !== false && c.communes.some((cm) => cm.toLowerCase() === z.commune.toLowerCase())
      ).length;
      const localSuppliers = data.suppliers.filter(
        (s) => s.status === 'ACTIVE' && s.commune.toLowerCase() === z.commune.toLowerCase()
      ).length;
      const avgPrepHours =
        localSuppliers > 0
          ? Math.round(
              (data.suppliers
                .filter((s) => s.status === 'ACTIVE' && s.commune.toLowerCase() === z.commune.toLowerCase())
                .reduce((acc, s) => acc + s.preparationDelayHours, 0) /
                localSuppliers) *
                10
            ) / 10
          : null;
      return {
        ...z,
        ordersCount: zoneOrders.length,
        delivered,
        inProgress,
        coveringCouriers,
        localSuppliers,
        avgPrepHours,
        marginXof: z.customerFeeXof - z.courierCostXof,
      };
    });
  }, [data.couriers, data.deliveryZones, data.orders, data.subOrders, data.suppliers]);

  const costsBySupplier = useMemo(() => {
    const map = new Map<
      string,
      { supplierId: string; name: string; commune: string; runs: number; totalCostXof: number; delivered: number }
    >();
    for (const sub of data.subOrders) {
      if (!sub.assignedSupplierId) continue;
      const sup = data.suppliers.find((s) => s.id === sub.assignedSupplierId);
      if (!sup) continue;
      const cur = map.get(sup.id) || {
        supplierId: sup.id,
        name: sup.businessName,
        commune: sup.commune,
        runs: 0,
        totalCostXof: 0,
        delivered: 0,
      };
      cur.runs += 1;
      cur.totalCostXof += sub.pickupFeeAllocatedXof || 0;
      if (['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status)) {
        cur.delivered += 1;
      }
      map.set(sup.id, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.totalCostXof - a.totalCostXof);
  }, [data.subOrders, data.suppliers]);

  const costsByPayment = useMemo(() => {
    const map = new Map<
      PaymentMethodCode,
      { method: PaymentMethodCode; orders: number; chargedXof: number; borneXof: number }
    >();
    for (const o of data.orders) {
      const cur = map.get(o.paymentMethod) || {
        method: o.paymentMethod,
        orders: 0,
        chargedXof: 0,
        borneXof: 0,
      };
      cur.orders += 1;
      cur.chargedXof += o.deliveryFeeChargedXof || 0;
      cur.borneXof += o.logisticsCostBorneXof || 0;
      map.set(o.paymentMethod, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.orders - a.orders);
  }, [data.orders]);

  const handleExportRunsCsv = () => {
    const esc = (v: string | number) => {
      const s = String(v ?? '');
      return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows: Array<Array<string | number>> = [
      ['Réf colis', 'Produit', 'Qté', 'Fournisseur', 'Commune collecte', 'Client', 'Commune livraison', 'Statut', 'Livreur', 'Coût course (FCFA)', 'Code remise'],
      ...filteredRuns.map((sub) => {
        const order = data.orders.find((o) => o.id === sub.orderId);
        const sup = data.suppliers.find((s) => s.id === sub.assignedSupplierId);
        const courier = data.couriers.find((c) => c.id === sub.courierId);
        return [
          sub.reference,
          sub.productNameSnapshot,
          sub.quantity,
          sup?.businessName || '',
          sup?.commune || '',
          order?.customerName || '',
          order?.commune || '',
          sub.status,
          courier?.name || 'Non assigné',
          sub.pickupFeeAllocatedXof || 0,
          sub.deliveryConfirmationCode || '',
        ];
      }),
    ];
    const csv = '\uFEFF' + rows.map((r) => r.map(esc).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `babisource-courses-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify('success', 'Feuille de route CSV exportée.');
  };

  const handleCreateCourier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createCourier({
        name: courierForm.name,
        phone: courierForm.phone,
        vehicle: courierForm.vehicle,
        communes: courierForm.communes.split(',').map((s) => s.trim()).filter(Boolean),
        notes: courierForm.notes,
      });
      notify('success', `Livreur partenaire « ${courierForm.name} » ajouté.`);
      setCreateOpen(false);
      setCourierForm({ name: '', phone: '+225 ', vehicle: 'MOTO', communes: 'Plateau, Cocody, Marcory', notes: '' });
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleAssignCourier = async (subId: string, courierId: string) => {
    const sub = data.subOrders.find((s) => s.id === subId);
    if (!sub) return;
    try {
      const nextStatus = sub.status === 'READY_FOR_PICKUP' ? 'PICKED_UP' : sub.status;
      await api.transitionSubOrder(subId, {
        toStatus: nextStatus === sub.status ? 'PICKED_UP' : nextStatus,
        courierId,
        note: 'Livreur affecté depuis le module logistique.',
      });
      notify('success', 'Course affectée au livreur.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleZoneUpdate = async (zoneId: string, customerFeeXof: number, courierCostXof: number) => {
    try {
      await api.updateZone(zoneId, { customerFeeXof, courierCostXof });
      notify('success', 'Tarif de livraison mis à jour.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5 animate-panel-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Logistique & livraisons Abidjan</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Coordination des collectes fournisseurs, disponibilité livreurs en temps réel, zones et coûts par méthode.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <motion.button
            type="button"
            onClick={handleExportRunsCsv}
            whileHover={buttonHover}
            whileTap={buttonTap}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:border-teal-400 shadow-[0_6px_18px_-8px_rgba(15,23,42,0.2)] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export courses
          </motion.button>
          <motion.button
            type="button"
            onClick={() => setCreateOpen(true)}
            whileHover={buttonHover}
            whileTap={buttonTap}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 shadow-[0_10px_24px_-8px_rgba(15,118,110,0.5)] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Ajouter un livreur
          </motion.button>
        </div>
      </div>

      {/* KPI logistiques */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Courses actives</span>
            <Truck className="w-4 h-4" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono font-tabular text-slate-900">{kpis.activeCount}</p>
          <p className={`mt-1 text-xs ${kpis.toAssignCount > 0 ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>
            {kpis.toAssignCount} prête(s) à assigner
          </p>
        </motion.div>
        <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Taux livraison réussie</span>
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <p
            className={`mt-1.5 text-2xl font-bold font-mono font-tabular ${
              kpis.successRate >= 85 ? 'text-emerald-700' : kpis.successRate >= 65 ? 'text-amber-700' : 'text-red-700'
            }`}
          >
            {kpis.successRate}%
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono">
            {kpis.deliveredCount} livrées · {kpis.failedAttempts} échec(s)
          </p>
        </motion.div>
        <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Marge logistique nette</span>
            <Wallet className="w-4 h-4" />
          </div>
          <p
            className={`mt-1.5 text-2xl font-bold font-mono font-tabular ${
              kpis.logisticsMarginXof >= 0 ? 'text-teal-700' : 'text-red-700'
            }`}
          >
            {formatXOF(kpis.logisticsMarginXof)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono">
            Coût moy. {formatXOF(kpis.avgCourierCost)}/course
          </p>
        </motion.div>
        <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
          <div className="flex items-center justify-between text-slate-500 text-xs">
            <span>Livreurs disponibles</span>
            <Clock className="w-4 h-4" />
          </div>
          <p className="mt-1.5 text-2xl font-bold font-mono font-tabular text-slate-900">
            {kpis.freeCouriersCount}/{kpis.activeCouriersCount}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono">Délai moyen est. {kpis.avgDelayH}h</p>
        </motion.div>
      </div>

      {/* Navigation onglets */}
      <div className="flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg w-fit overflow-x-auto max-w-full">
        {[
          { id: 'RUNS', label: `Courses actives (${activeRuns.length})` },
          { id: 'COURIERS', label: `Livreurs (${data.couriers.length})` },
          { id: 'ZONES', label: `Zones Abidjan (${data.deliveryZones.length})` },
          { id: 'CASH', label: `Caisse (${heldCashTotalXof > 0 ? formatXOF(heldCashTotalXof) : '0'})` },
          { id: 'COSTS', label: 'Coûts & délais' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as LogisticsTab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
              subTab === t.id ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* COURSES ACTIVES */}
      {subTab === 'RUNS' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'ALL', label: `Toutes (${activeRuns.length})` },
              { id: 'TO_ASSIGN', label: `À assigner (${kpis.toAssignCount})` },
              { id: 'PREPARING', label: `En préparation (${activeRuns.filter((s) => s.status === 'PREPARING').length})` },
              {
                id: 'IN_TRANSIT',
                label: `En transit (${activeRuns.filter((s) => ['PICKED_UP', 'IN_TRANSIT'].includes(s.status)).length})`,
              },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setRunFilter(f.id as typeof runFilter)}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                  runFilter === f.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className={ELEVATED_TABLE_CARD}>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-3">Colis</th>
                    <th className="text-left px-4 py-3">Collecte (Fournisseur)</th>
                    <th className="text-left px-4 py-3">Destination (Client)</th>
                    <th className="text-left px-4 py-3">Statut</th>
                    <th className="text-left px-4 py-3">Code remise</th>
                    <th className="text-right px-5 py-3">Livreur</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRuns.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-10 text-center text-sm text-slate-500">
                        Aucune course ne correspond à ce filtre.
                      </td>
                    </tr>
                  ) : (
                    filteredRuns.map((sub) => {
                      const order = data.orders.find((o) => o.id === sub.orderId);
                      const sup = data.suppliers.find((s) => s.id === sub.assignedSupplierId);
                      const courier = data.couriers.find((c) => c.id === sub.courierId);
                      return (
                        <motion.tr key={sub.id} whileHover={tableRowHover} className="transition-colors">
                          <td className="px-5 py-3.5">
                            <p className="font-mono font-semibold text-slate-900">{sub.reference}</p>
                            <p className="text-xs text-slate-500">
                              {sub.quantity}× {sub.productNameSnapshot}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs">
                            <p className="font-medium text-slate-900">{sup?.businessName || '—'}</p>
                            <p className="text-slate-500">
                              {sup?.commune} · {sup?.phonePrimary}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs">
                            <p className="font-medium text-slate-900">
                              {order?.customerName} ({order?.commune})
                            </p>
                            <p className="text-slate-500">{order?.addressLandmark}</p>
                          </td>
                          <td className="px-4 py-3.5">
                            <OrderStatusText status={sub.status} />
                          </td>
                          <td className="px-4 py-3.5 font-mono font-semibold text-slate-900">
                            {sub.deliveryConfirmationCode}
                          </td>
                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            {courier ? (
                              <span className="text-xs font-medium text-slate-800">{courier.name}</span>
                            ) : sub.status === 'READY_FOR_PICKUP' ? (
                              <select
                                defaultValue=""
                                onChange={(e) => {
                                  if (e.target.value) handleAssignCourier(sub.id, e.target.value);
                                }}
                                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              >
                                <option value="">Assigner...</option>
                                {data.couriers.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="text-xs text-slate-400">En prép.</span>
                            )}
                          </td>
                        </motion.tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* LIVREURS & DISPONIBILITÉ */}
      {subTab === 'COURIERS' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th className="text-left px-5 py-3">Livreur partenaire</th>
                  <th className="text-left px-4 py-3">Disponibilité</th>
                  <th className="text-left px-4 py-3">Téléphone</th>
                  <th className="text-left px-4 py-3">Véhicule</th>
                  <th className="text-left px-4 py-3">Communes couvertes</th>
                  <th className="text-left px-4 py-3">Caisse détenue</th>
                  <th className="text-right px-4 py-3">Livrées</th>
                  <th className="text-right px-4 py-3">Charge active</th>
                  <th className="text-right px-5 py-3">Suspension</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.couriers.map((c) => {
                  const activeCount = data.subOrders.filter(
                    (s) => s.courierId === c.id && ['READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT'].includes(s.status)
                  ).length;
                  const deliveredCount = data.subOrders.filter(
                    (s) =>
                      s.courierId === c.id &&
                      ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(s.status)
                  ).length;
                  const statusInfo =
                    c.isActive === false
                      ? { label: 'Inactif', cls: 'bg-slate-100 text-slate-600' }
                      : c.suspendedAt
                        ? { label: 'Suspendu', cls: 'bg-red-50 text-red-700' }
                      : activeCount === 0
                        ? { label: 'Disponible', cls: 'bg-emerald-50 text-emerald-700' }
                        : activeCount >= 3
                          ? { label: 'Chargé', cls: 'bg-red-50 text-red-700' }
                          : { label: 'En course', cls: 'bg-amber-50 text-amber-800' };
                  return (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-slate-900">{c.name}</p>
                        <p className="text-xs text-slate-500">{c.notes || 'Partenaire indépendant'}</p>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${statusInfo.cls}`}>
                          {statusInfo.label}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                        <a
                          href={`tel:${c.phone.replace(/\s+/g, '')}`}
                          className="inline-flex items-center gap-1 hover:text-teal-700"
                        >
                          <Phone className="w-3 h-3" />
                          {c.phone}
                        </a>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700">{c.vehicle}</td>
                      <td className="px-4 py-3.5 text-xs text-slate-600">{c.communes.join(', ')}</td>
                      <td className="px-4 py-3.5">
                        {(() => {
                          const position = cashPositions.find((p) => p.courierId === c.id);
                          if (!position) return <span className="text-xs text-slate-400">—</span>;
                          const ratio =
                            position.cashLimitXof > 0
                              ? Math.min(100, Math.round((position.balanceXof / position.cashLimitXof) * 100))
                              : 0;
                          return (
                            <div className="space-y-1">
                              <p className="font-mono text-xs font-semibold text-slate-900">
                                {formatXOF(position.balanceXof)}
                                <span className="text-slate-400 font-normal">
                                  {' '}/ {position.cashLimitXof > 0 ? formatXOF(position.cashLimitXof) : 'illimité'}
                                </span>
                              </p>
                              <div className="w-24 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    position.isOverLimit ? 'bg-red-500' : ratio > 70 ? 'bg-amber-500' : 'bg-teal-600'
                                  }`}
                                  style={{ width: `${ratio}%` }}
                                />
                              </div>
                              <p className="text-[10px] text-slate-500">
                                dont fonds {formatXOF(position.floatXof)} · capacité{' '}
                                {position.cashLimitXof > 0 ? formatXOF(position.capacityXof) : '∞'}
                              </p>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-tabular text-slate-700">{deliveredCount}</td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <div className="w-12 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                activeCount >= 3 ? 'bg-red-500' : activeCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.min(100, (activeCount / 4) * 100)}%` }}
                            />
                          </div>
                          <span className="font-mono font-tabular font-semibold text-xs">{activeCount}</span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {c.suspendedAt ? (
                          <div className="flex flex-col items-end gap-1">
                            <button
                              type="button"
                              onClick={() => void handleResumeCourier(c.id)}
                              className="px-2.5 py-1 rounded-md bg-teal-700 text-white text-[11px] font-medium hover:bg-teal-800"
                            >
                              Réactiver
                            </button>
                            <span className="text-[10px] text-slate-500 max-w-[12rem] truncate" title={c.suspensionReason}>
                              {c.suspensionMode === 'AUTO_LIMIT' ? 'Auto · ' : ''}
                              {c.suspensionReason || 'Suspendu'}
                            </span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openSuspend(c.id)}
                            className="px-2.5 py-1 rounded-md border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Suspendre
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ZONES ABIDJAN (Cartes de couverture + grille tarifaire éditable) */}
      {subTab === 'ZONES' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {zoneAnalytics.map((z) => (
              <motion.div
                key={z.id}
                whileHover={cardHover}
                className={`rounded-xl p-4 space-y-2.5 cursor-default ${ELEVATED_SURFACE}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-sm text-slate-900 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-teal-700" />
                      {z.commune}
                    </p>
                    <p className="text-[11px] text-slate-500">{z.zoneLabel}</p>
                  </div>
                  <span
                    className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                      z.coveringCouriers > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                    }`}
                  >
                    {z.coveringCouriers} livr.
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] pt-2 border-t border-slate-100">
                  <div>
                    <span className="text-slate-400">Délai livr.</span>
                    <p className="font-mono font-semibold text-slate-900">{z.estimatedDelayHours}h</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Prép. moy.</span>
                    <p className="font-mono font-semibold text-slate-900">
                      {z.avgPrepHours !== null ? `${z.avgPrepHours}h` : '—'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Fourn. locaux</span>
                    <p className="font-mono text-slate-800">{z.localSuppliers}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Colis (enc./livr.)</span>
                    <p className="font-mono text-slate-800">
                      {z.inProgress}/{z.delivered}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                  <span className="text-slate-500 font-mono">
                    {formatXOF(z.customerFeeXof)} − {formatXOF(z.courierCostXof)}
                  </span>
                  <span className={`font-mono font-semibold ${z.marginXof >= 0 ? 'text-teal-700' : 'text-red-700'}`}>
                    {z.marginXof >= 0 ? '+' : ''}
                    {formatXOF(z.marginXof)}
                  </span>
                </div>
              </motion.div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200">
              <p className="text-sm font-semibold text-slate-900">Grille tarifaire éditable par commune</p>
              <p className="text-xs text-slate-500">Modifiez un tarif puis quittez le champ pour enregistrer.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-3">Commune</th>
                    <th className="text-left px-4 py-3">Secteur</th>
                    <th className="text-right px-4 py-3">Tarif client (FCFA)</th>
                    <th className="text-right px-4 py-3">Coût livreur (FCFA)</th>
                    <th className="text-right px-4 py-3">Délai est.</th>
                    <th className="text-right px-5 py-3">Marge course</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.deliveryZones.map((z) => (
                    <tr key={z.id} className="hover:bg-slate-50">
                      <td className="px-5 py-3 font-medium text-slate-900">{z.commune}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{z.zoneLabel}</td>
                      <td className="px-4 py-3 text-right">
                        <input
                          type="number"
                          step={100}
                          defaultValue={z.customerFeeXof}
                          onBlur={(e) => {
                            const v = Number(e.target.value);
                            if (v !== z.customerFeeXof && v >= 0) handleZoneUpdate(z.id, v, z.courierCostXof);
                          }}
                          className="w-24 text-right rounded border border-slate-200 px-2 py-1 text-xs font-mono font-tabular"
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <input
                          type="number"
                          step={100}
                          defaultValue={z.courierCostXof}
                          onBlur={(e) => {
                            const v = Number(e.target.value);
                            if (v !== z.courierCostXof && v >= 0) handleZoneUpdate(z.id, z.customerFeeXof, v);
                          }}
                          className="w-24 text-right rounded border border-slate-200 px-2 py-1 text-xs font-mono font-tabular"
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-xs text-slate-600">
                        {z.estimatedDelayHours}h
                      </td>
                      <td className="px-5 py-3 text-right font-mono font-tabular text-xs font-semibold text-teal-700">
                        {formatXOF(z.customerFeeXof - z.courierCostXof)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CAISSE LIVREUR — cash physique détenu (chantier C1) */}
      {subTab === 'CASH' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Cash en circulation</span>
                <Wallet className="w-4 h-4" />
              </div>
              <p className="mt-1.5 text-2xl font-bold font-mono font-tabular text-slate-900">
                {formatXOF(cashRegister?.totals.balanceXof ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono">
                {cashRegister?.totals.couriersWithCash ?? 0} livreur(s) détiennent des espèces
              </p>
            </motion.div>
            <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Remis au bureau</span>
                <ArrowDownToLine className="w-4 h-4" />
              </div>
              <p className="mt-1.5 text-2xl font-bold font-mono font-tabular text-teal-700">
                {formatXOF(cashRegister?.totals.remittedXof ?? 0)}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono">
                Encaissé cumulé {formatXOF(cashRegister?.totals.collectedXof ?? 0)}
              </p>
            </motion.div>
            <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Plafonds dépassés</span>
                <ShieldAlert className="w-4 h-4" />
              </div>
              <p
                className={`mt-1.5 text-2xl font-bold font-mono font-tabular ${
                  (cashRegister?.totals.overLimitCount ?? 0) > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {cashRegister?.totals.overLimitCount ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono">Remise immédiate requise</p>
            </motion.div>
            <motion.div whileHover={dashboardCard} className={`rounded-xl p-4 ${ELEVATED_SURFACE}`}>
              <div className="flex items-center justify-between text-slate-500 text-xs">
                <span>Cash détenu &gt; {cashRegister?.staleAfterHours ?? 24} h</span>
                <AlertTriangle className="w-4 h-4" />
              </div>
              <p
                className={`mt-1.5 text-2xl font-bold font-mono font-tabular ${
                  (cashRegister?.totals.staleCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {cashRegister?.totals.staleCount ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono">Risque de perte / vol</p>
            </motion.div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-3">Livreur</th>
                    <th className="text-right px-4 py-3">Espèces détenues</th>
                    <th className="text-left px-4 py-3">Plafond</th>
                    <th className="text-left px-4 py-3">Plus ancien encaissement</th>
                    <th className="text-left px-4 py-3">État</th>
                    <th className="text-right px-5 py-3">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cashPositions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-6 text-center text-xs text-slate-500">
                        Aucun livreur enregistré — la caisse se remplit dès le premier encaissement.
                      </td>
                    </tr>
                  ) : (
                    cashPositions.map((position) => {
                      const usagePct =
                        position.cashLimitXof > 0
                          ? Math.min(100, Math.round((position.balanceXof / position.cashLimitXof) * 100))
                          : 0;
                      const usageClass = position.isOverLimit
                        ? 'bg-red-500'
                        : usagePct >= 80
                          ? 'bg-amber-500'
                          : 'bg-emerald-500';
                      return (
                        <tr key={position.courierId} className="hover:bg-slate-50">
                          <td className="px-5 py-3.5">
                            <p className="font-medium text-slate-900">{position.courierName}</p>
                            <p className="text-xs text-slate-500 font-mono">
                              {position.heldPaymentsCount} encaissement(s) non remis
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono font-tabular font-semibold">
                            <span className={position.balanceXof > 0 ? 'text-slate-900' : 'text-slate-400'}>
                              {formatXOF(position.balanceXof)}
                            </span>
                            {position.overLimitXof > 0 && (
                              <p className="text-[11px] font-medium text-red-700">
                                +{formatXOF(position.overLimitXof)} au-delà
                              </p>
                            )}
                            <p className="text-[10px] text-slate-500 font-normal">
                              {formatXOF(position.cashInHandsXof)} en poche (dont fonds{' '}
                              {formatXOF(position.floatXof)})
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            {position.cashLimitXof > 0 ? (
                              <>
                                <div className="w-24 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                  <div className={`h-full rounded-full ${usageClass}`} style={{ width: `${usagePct}%` }} />
                                </div>
                                <span className="text-[11px] text-slate-500 font-mono">
                                  {formatXOF(position.cashLimitXof)}
                                </span>
                                <p className="text-[10px] text-slate-500">
                                  capacité {formatXOF(position.capacityXof)}
                                </p>
                              </>
                            ) : (
                              <span className="text-[11px] text-slate-500">Illimité</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-700">
                            {position.oldestHeldAt ? (
                              <>
                                <p className="font-mono">{formatHeldDuration(position.heldHours)}</p>
                                <p className="text-[11px] text-slate-500">
                                  {new Date(position.oldestHeldAt).toLocaleDateString('fr-FR')}
                                </p>
                              </>
                            ) : (
                              <span className="text-slate-400">Caisse vide</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex flex-wrap gap-1">
                              {position.isOverLimit && (
                                <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700">
                                  Plafond dépassé
                                </span>
                              )}
                              {position.isSuspended && (
                                <span
                                  className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-800"
                                  title={position.suspensionReason}
                                >
                                  Suspendu{position.suspensionMode === 'AUTO_LIMIT' ? ' (auto)' : ''}
                                </span>
                              )}
                              {position.isStale && (
                                <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800">
                                  &gt; {cashRegister?.staleAfterHours ?? 24} h
                                </span>
                              )}
                              {!position.isOverLimit && !position.isStale && position.balanceXof > 0 && (
                                <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700">
                                  Dans les limites
                                </span>
                              )}
                              {position.balanceXof <= 0 && (
                                <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600">
                                  Rien à remettre
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={position.balanceXof <= 0}
                                onClick={() => openRemit(position)}
                                className="px-2.5 py-1 rounded-md bg-teal-700 text-white text-[11px] font-medium hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400"
                              >
                                Remise
                              </button>
                              {position.isSuspended ? (
                                <button
                                  type="button"
                                  onClick={() => void handleResumeCourier(position.courierId)}
                                  className="px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700"
                                >
                                  Réactiver
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openSuspend(position.courierId)}
                                  className="px-2.5 py-1 rounded-md border border-red-300 text-[11px] font-medium text-red-700 hover:bg-red-50"
                                >
                                  Suspendre
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openAdjust(position)}
                                className="px-2.5 py-1 rounded-md border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                Ajuster
                              </button>
                              <button
                                type="button"
                                onClick={() => openLimit(position)}
                                title="Modifier le plafond de caisse"
                                className="p-1 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                              >
                                <Settings2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">Derniers mouvements de caisse</h3>
              <p className="text-xs text-slate-500">
                Encaissements (entrées), remises (sorties) et ajustements — grand livre signé.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-2.5">Date</th>
                    <th className="text-left px-4 py-2.5">Livreur</th>
                    <th className="text-left px-4 py-2.5">Type</th>
                    <th className="text-left px-4 py-2.5">Référence</th>
                    <th className="text-right px-4 py-2.5">Montant</th>
                    <th className="text-left px-5 py-2.5">Enregistré par</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(cashRegister?.movements ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-6 text-center text-xs text-slate-500">
                        Aucun mouvement de caisse enregistré.
                      </td>
                    </tr>
                  ) : (
                    (cashRegister?.movements ?? []).slice(0, 12).map((movement: CashMovement) => {
                      const courierName =
                        data.couriers.find((c) => c.id === movement.courierId)?.name ?? movement.courierId;
                      return (
                        <tr key={movement.id} className="hover:bg-slate-50">
                          <td className="px-5 py-2.5 text-xs text-slate-600 font-mono">
                            {new Date(movement.occurredAt).toLocaleDateString('fr-FR')}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-900">{courierName}</td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                movement.type === 'COLLECT'
                                  ? 'bg-teal-50 text-teal-700'
                                  : movement.type === 'REMIT'
                                    ? 'bg-slate-100 text-slate-700'
                                    : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {CASH_MOVEMENT_LABELS[movement.type]}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-600 font-mono">{movement.reference}</td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-tabular font-semibold ${
                              movement.amountXof >= 0 ? 'text-teal-700' : 'text-red-700'
                            }`}
                          >
                            {movement.amountXof > 0 ? '+' : ''}
                            {formatXOF(movement.amountXof)}
                          </td>
                          <td className="px-5 py-2.5 text-xs text-slate-500">{movement.actor}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Clôtures de caisse (Z)</h3>
                <p className="text-xs text-slate-500">
                  Attendus, comptage, écarts, double validation et dépôt bancaire de la journée.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="date"
                  value={zDate}
                  onChange={(e) => setZDate(e.target.value)}
                  className="rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => openPrepare()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-teal-700 text-white text-[11px] font-medium hover:bg-teal-800"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" /> Nouvelle clôture
                </button>
                <button
                  type="button"
                  disabled={approvedUndeposited.length === 0}
                  onClick={openDeposit}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  <Banknote className="w-3.5 h-3.5" /> Déposer en banque
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportZ()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <FileDown className="w-3.5 h-3.5" /> Export Z (CSV)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-100 border-b border-slate-100">
              <div className="px-4 py-2.5">
                <p className="text-[11px] text-slate-500">Attendu</p>
                <p className="font-mono text-sm font-semibold">{formatXOF(zReport?.totals.expectedXof ?? 0)}</p>
              </div>
              <div className="px-4 py-2.5">
                <p className="text-[11px] text-slate-500">Compté / remis</p>
                <p className="font-mono text-sm font-semibold">{formatXOF(zReport?.totals.countedXof ?? 0)}</p>
              </div>
              <div className="px-4 py-2.5">
                <p className="text-[11px] text-slate-500">Écart</p>
                <p
                  className={`font-mono text-sm font-semibold ${
                    (zReport?.totals.varianceXof ?? 0) === 0 ? 'text-slate-900' : 'text-red-700'
                  }`}
                >
                  {formatXOF(zReport?.totals.varianceXof ?? 0)}
                </p>
              </div>
              <div className="px-4 py-2.5">
                <p className="text-[11px] text-slate-500">Déposé en banque</p>
                <p className="font-mono text-sm font-semibold text-teal-700">
                  {formatXOF(zReport?.totals.depositedXof ?? 0)}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-2.5">Référence</th>
                    <th className="text-left px-4 py-2.5">Livreur</th>
                    <th className="text-right px-4 py-2.5">Attendu</th>
                    <th className="text-right px-4 py-2.5">Compté</th>
                    <th className="text-right px-4 py-2.5">Écart</th>
                    <th className="text-left px-4 py-2.5">Statut</th>
                    <th className="text-right px-5 py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(zReport?.closings ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-6 text-center text-xs text-slate-500">
                        Aucune clôture pour le {zDate}.
                      </td>
                    </tr>
                  ) : (
                    (zReport?.closings ?? []).map((closing) => {
                      const statusClass =
                        closing.status === 'APPROVED'
                          ? 'bg-emerald-50 text-emerald-700'
                          : closing.status === 'VALIDATED'
                            ? 'bg-amber-50 text-amber-800'
                            : closing.status === 'PENDING_VALIDATION'
                              ? 'bg-sky-50 text-sky-700'
                              : 'bg-slate-100 text-slate-600';
                      const statusLabel =
                        closing.status === 'APPROVED'
                          ? 'Clôturée'
                          : closing.status === 'VALIDATED'
                            ? 'Accord superviseur'
                            : closing.status === 'PENDING_VALIDATION'
                              ? 'À valider'
                              : 'Brouillon';
                      return (
                        <tr key={closing.id} className="hover:bg-slate-50">
                          <td className="px-5 py-2.5 font-mono text-xs">
                            {closing.reference}
                            {closing.bankDepositId && (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] text-teal-700">
                                <Lock className="w-2.5 h-2.5" /> déposée
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-xs text-slate-900">{closing.courierName}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs">
                            {formatXOF(closing.expectedXof)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-xs font-semibold">
                            {formatXOF(closing.countedXof)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono text-xs font-semibold ${
                              closing.varianceXof === 0 ? 'text-slate-500' : 'text-red-700'
                            }`}
                          >
                            {formatXOF(closing.varianceXof)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${statusClass}`}>
                              {statusLabel}
                            </span>
                            {closing.varianceReason && (
                              <p className="text-[10px] text-slate-500 mt-0.5 max-w-[16rem] truncate" title={closing.varianceReason}>
                                {closing.varianceReason}
                              </p>
                            )}
                          </td>
                          <td className="px-5 py-2.5">
                            <div className="flex items-center justify-end gap-1.5">
                              {closing.status === 'PENDING_VALIDATION' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setValidateTarget(closing);
                                    setValidateForm({ varianceReason: closing.varianceReason, note: '' });
                                  }}
                                  className="px-2.5 py-1 rounded-md bg-teal-700 text-white text-[11px] font-medium hover:bg-teal-800"
                                >
                                  Valider
                                </button>
                              )}
                              {closing.status === 'VALIDATED' && (
                                <button
                                  type="button"
                                  onClick={() => void handleApproveClosing(closing)}
                                  className="px-2.5 py-1 rounded-md bg-amber-600 text-white text-[11px] font-medium hover:bg-amber-700"
                                >
                                  Approuver l’écart
                                </button>
                              )}
                              {closing.status === 'APPROVED' && (
                                <span className="text-[11px] text-slate-500">
                                  {closing.approvedBy ?? '—'}
                                </span>
                              )}
                              {closing.status === 'OPEN' && (
                                <span className="text-[11px] text-slate-500">soumission livreur</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {(zReport?.deposits ?? []).length > 0 && (
              <div className="px-5 py-2.5 border-t border-slate-100 text-[11px] text-slate-600">
                Dépôts du jour :{' '}
                {(zReport?.deposits ?? [])
                  .map((d) => `${d.reference} — ${formatXOF(d.amountXof)} (${d.bankAccount})`)
                  .join(' · ')}
              </div>
            )}
          </div>

        </div>
      )}

      {/* ÉCARTS DE CAISSE (C5) */}
      {subTab === 'CASH' && varianceData && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Écarts de caisse</h3>
              <p className="text-xs text-slate-500">
                Constat → explication du livreur → décision (retenue, remboursement, abandon). Échéance 7 jours.
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px]">
              <span className="text-slate-500">
                Taux d’écart{' '}
                <strong className="font-mono text-slate-900">
                  {(
                    (varianceData.kpis.varianceXof /
                      Math.max(1, cashRegister?.totals.remittedXof ?? 1)) *
                    100
                  ).toFixed(2)}
                  %
                </strong>
              </span>
              <span className="text-slate-500">
                À instruire <strong className="font-mono text-slate-900">{varianceData.kpis.openCount + varianceData.kpis.explainedCount}</strong>
              </span>
              <span className={varianceData.kpis.overdueCount > 0 ? 'text-red-700 font-semibold' : 'text-slate-500'}>
                En retard <strong className="font-mono">{varianceData.kpis.overdueCount}</strong>
              </span>
              <span className="text-slate-500">
                Retenues en attente{' '}
                <strong className="font-mono text-teal-700">{formatXOF(varianceData.kpis.pendingDeductionsXof)}</strong>
              </span>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th className="text-left px-5 py-2.5">Dossier</th>
                  <th className="text-left px-4 py-2.5">Livreur</th>
                  <th className="text-right px-4 py-2.5">Écart</th>
                  <th className="text-left px-4 py-2.5">État / échéance</th>
                  <th className="text-left px-4 py-2.5">Décision</th>
                  <th className="text-right px-5 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {varianceData.cases.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-6 text-center text-xs text-slate-500">
                      Aucun écart constaté — les clôtures de caisse sont équilibrées.
                    </td>
                  </tr>
                ) : (
                  varianceData.cases.map((varianceCase) => (
                    <tr key={varianceCase.id} className="hover:bg-slate-50">
                      <td className="px-5 py-2.5 font-mono text-xs">
                        {varianceCase.reference}
                        <p className="text-[10px] text-slate-400">{varianceCase.businessDate}</p>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-900">{varianceCase.courierName}</td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono text-xs font-semibold ${
                          varianceCase.amountXof < 0 ? 'text-red-700' : 'text-amber-700'
                        }`}
                      >
                        {formatXOF(varianceCase.amountXof)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            varianceCase.status === 'RESOLVED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : varianceCase.status === 'EXPLAINED'
                                ? 'bg-sky-50 text-sky-700'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {varianceCase.status === 'RESOLVED'
                            ? 'Instruit'
                            : varianceCase.status === 'EXPLAINED'
                              ? 'À arbitrer'
                              : 'À expliquer'}
                        </span>
                        {varianceCase.status !== 'RESOLVED' && (
                          <p className={`text-[10px] ${varianceCase.overdue ? 'text-red-700 font-semibold' : 'text-slate-500'}`}>
                            {varianceCase.overdue
                              ? `en retard (échéance ${new Date(varianceCase.dueAt).toLocaleDateString('fr-FR')})`
                              : `${varianceCase.daysLeft} j restants`}
                          </p>
                        )}
                        {varianceCase.explanation && (
                          <p className="text-[10px] text-slate-500 max-w-[16rem] truncate" title={varianceCase.explanation}>
                            {varianceCase.explanation}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-slate-700">
                        {varianceCase.decision ? (
                          <>
                            <p className="font-medium">
                              {varianceCase.decision === 'DEDUCTION'
                                ? 'Retenue'
                                : varianceCase.decision === 'REFUND'
                                  ? 'Remboursement'
                                  : 'Abandon'}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {formatXOF(varianceCase.decisionXof)}
                              {varianceCase.deductionPending ? ' · à prélever' : ''}
                            </p>
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {varianceCase.status === 'OPEN' && (
                            <button
                              type="button"
                              onClick={() => openExplain(varianceCase)}
                              className="px-2.5 py-1 rounded-md bg-teal-700 text-white text-[11px] font-medium hover:bg-teal-800"
                            >
                              Expliquer
                            </button>
                          )}
                          {varianceCase.status === 'EXPLAINED' && (
                            <button
                              type="button"
                              onClick={() => openDecide(varianceCase)}
                              className="px-2.5 py-1 rounded-md bg-amber-600 text-white text-[11px] font-medium hover:bg-amber-700"
                            >
                              Décider
                            </button>
                          )}
                          {varianceCase.deductionPending && (
                            <button
                              type="button"
                              onClick={() => void handleSettleDeduction(varianceCase.id, varianceCase.reference)}
                              className="px-2.5 py-1 rounded-md border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Retenue prélevée
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* COÛTS PAR FOURNISSEUR & MÉTHODE DE PAIEMENT */}
      {subTab === 'COSTS' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Coûts de collecte par fournisseur</h2>
              <p className="text-xs text-slate-500">Cumul des frais de course alloués aux sous-commandes.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-2.5">Fournisseur</th>
                    <th className="text-right px-3 py-2.5">Colis</th>
                    <th className="text-right px-3 py-2.5">Livrés</th>
                    <th className="text-right px-5 py-2.5">Coût cumulé</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {costsBySupplier.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-5 py-8 text-center text-xs text-slate-500">
                        Aucune sous-commande attribuée pour le moment.
                      </td>
                    </tr>
                  ) : (
                    costsBySupplier.map((row) => (
                      <tr key={row.supplierId} className="hover:bg-slate-50">
                        <td className="px-5 py-2.5">
                          <p className="font-medium text-slate-900 text-xs">{row.name}</p>
                          <p className="text-[11px] text-slate-500">{row.commune}</p>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs">{row.runs}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-xs text-emerald-700">{row.delivered}</td>
                        <td className="px-5 py-2.5 text-right font-mono font-semibold text-xs text-slate-900">
                          {formatXOF(row.totalCostXof)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Coûts & marges livraison par mode de paiement</h2>
              <p className="text-xs text-slate-500">Comparaison frais facturés clients vs coût livreur supporté.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="text-left px-5 py-2.5">Paiement</th>
                    <th className="text-right px-3 py-2.5">Cmd.</th>
                    <th className="text-right px-3 py-2.5">Facturé</th>
                    <th className="text-right px-3 py-2.5">Coût</th>
                    <th className="text-right px-5 py-2.5">Marge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {costsByPayment.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                        Aucune commande enregistrée.
                      </td>
                    </tr>
                  ) : (
                    costsByPayment.map((row) => {
                      const margin = row.chargedXof - row.borneXof;
                      return (
                        <tr key={row.method} className="hover:bg-slate-50">
                          <td className="px-5 py-2.5 text-xs font-medium text-slate-900">
                            {PAYMENT_METHOD_LABELS[row.method]}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-xs">{row.orders}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-xs">{formatXOF(row.chargedXof)}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-xs text-slate-600">
                            {formatXOF(row.borneXof)}
                          </td>
                          <td
                            className={`px-5 py-2.5 text-right font-mono font-semibold text-xs ${
                              margin >= 0 ? 'text-teal-700' : 'text-red-700'
                            }`}
                          >
                            {formatXOF(margin)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}


      <Modal open={remitOpen} onClose={() => setRemitOpen(false)} title="Remise d’espèces au bureau">
        <form onSubmit={handleRemit} className="space-y-4">
          <div className="rounded-md bg-teal-50 border border-teal-200 px-3 py-2 text-xs text-teal-900">
            {cashPositions.find((p) => p.courierId === remitForm.courierId)?.courierName ?? 'Livreur'} détient{' '}
            <strong className="font-mono">
              {formatXOF(cashPositions.find((p) => p.courierId === remitForm.courierId)?.balanceXof ?? 0)}
            </strong>{' '}
            en espèces. La remise solde les encaissements les plus anciens en premier.
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Montant remis (FCFA) *
              <input
                required
                type="number"
                min={1}
                value={remitForm.amountXof}
                onChange={(e) => setRemitForm({ ...remitForm, amountXof: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Référence bordereau *
              <input
                required
                type="text"
                value={remitForm.reference}
                onChange={(e) => setRemitForm({ ...remitForm, reference: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>
          <label className="block text-xs font-medium text-slate-700">
            Note (optionnel)
            <textarea
              rows={2}
              value={remitForm.note}
              onChange={(e) => setRemitForm({ ...remitForm, note: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              placeholder="Ex. remise partielle, appoint de 5 000 FCFA…"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRemitOpen(false)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={remitSaving}
              className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:bg-slate-300"
            >
              {remitSaving ? 'Enregistrement…' : 'Enregistrer la remise'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={limitOpen} onClose={() => setLimitOpen(false)} title="Plafond et fonds de caisse du livreur">
        <form onSubmit={handleLimit} className="space-y-4">
          <p className="text-xs text-slate-600">
            Au-delà du plafond, la remise devient obligatoire, les nouvelles courses cash sont
            refusées et le livreur est suspendu automatiquement jusqu’à la remise.
          </p>
          <label className="block text-xs font-medium text-slate-700">
            Plafond (FCFA) — 0 = illimité
            <input
              required
              type="number"
              min={0}
              step={1000}
              value={limitForm.cashLimitXof}
              onChange={(e) => setLimitForm({ ...limitForm, cashLimitXof: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700">
            Fonds de caisse (monnaie confiée, hors recette)
            <input
              required
              type="number"
              min={0}
              step={500}
              value={limitForm.floatXof}
              onChange={(e) => setLimitForm({ ...limitForm, floatXof: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setLimitOpen(false)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Enregistrer
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={adjustOpen} onClose={() => setAdjustOpen(false)} title="Ajustement de caisse">
        <form onSubmit={handleAdjust} className="space-y-4">
          <p className="text-xs text-slate-600">
            Corrigez un écart constaté sans réécrire l’historique : le motif est obligatoire et
            l’ajustement reste tracé dans le grand livre.
          </p>
          <label className="block text-xs font-medium text-slate-700">
            Montant signé (FCFA) * — négatif pour retirer des espèces
            <input
              required
              type="number"
              step={1}
              value={adjustForm.amountXof}
              onChange={(e) => setAdjustForm({ ...adjustForm, amountXof: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              placeholder="Ex. -2000 ou 5000"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700">
            Motif * (min. 5 caractères)
            <textarea
              required
              minLength={5}
              rows={2}
              value={adjustForm.reason}
              onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              placeholder="Ex. billet de 10 000 FCFA non remis, erreur de saisie sur CMD-2026-103…"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdjustOpen(false)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-amber-600 text-white text-xs font-medium hover:bg-amber-700">
              Enregistrer l’ajustement
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Nouveau livreur partenaire">
        <form onSubmit={handleCreateCourier} className="space-y-4">
          <label className="block text-xs font-medium text-slate-700">
            Nom complet *
            <input
              required
              type="text"
              value={courierForm.name}
              onChange={(e) => setCourierForm({ ...courierForm, name: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Téléphone (+225) *
              <input
                required
                type="text"
                value={courierForm.phone}
                onChange={(e) => setCourierForm({ ...courierForm, phone: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Véhicule
              <select
                value={courierForm.vehicle}
                onChange={(e) => setCourierForm({ ...courierForm, vehicle: e.target.value as typeof courierForm.vehicle })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="MOTO">Moto</option>
                <option value="VOITURE">Voiture</option>
                <option value="TRICYCLE">Tricycle</option>
              </select>
            </label>
          </div>
          <label className="block text-xs font-medium text-slate-700">
            Communes couvertes (séparées par virgule)
            <input
              type="text"
              value={courierForm.communes}
              onChange={(e) => setCourierForm({ ...courierForm, communes: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Enregistrer
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={suspendTarget !== null}
        onClose={() => setSuspendTarget(null)}
        title={`Suspendre ${suspendTarget?.name ?? ''}`}
      >
        <form onSubmit={handleSuspendCourier} className="space-y-4">
          <p className="text-xs text-slate-600">
            La suspension bloque toute nouvelle course à encaisser. Les livraisons déjà en cours
            restent possibles ; la réactivation est manuelle (elle exige une remise si le plafond
            est encore dépassé).
          </p>
          <label className="block text-xs font-medium text-slate-700">
            Motif de la suspension *
            <textarea
              required
              rows={2}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Ex. deux écarts de caisse en une semaine, espèces non remises depuis 48 h…"
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSuspendTarget(null)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-red-600 text-white text-xs font-medium hover:bg-red-700">
              Suspendre
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={closeOpen} onClose={() => setCloseOpen(false)} title="Clôture de caisse du jour (Z)">
        <form onSubmit={handlePrepareClosing} className="space-y-4">
          <p className="text-xs text-slate-600">
            Comptez les espèces remises par le livreur. L’attendu est le solde de sa caisse ; tout
            écart devra être justifié avant la validation.
          </p>
          <label className="block text-xs font-medium text-slate-700">
            Livreur *
            <select
              required
              value={closeForm.courierId}
              onChange={(e) => {
                const balance = cashPositions.find((p) => p.courierId === e.target.value)?.balanceXof ?? 0;
                setCloseForm({ ...closeForm, courierId: e.target.value, countedXof: String(balance) });
              }}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">— Sélectionner —</option>
              {cashPositions.map((p) => (
                <option key={p.courierId} value={p.courierId}>
                  {p.courierName} — {formatXOF(p.balanceXof)} détenus
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Attendu (solde de caisse)
              <input
                readOnly
                value={formatXOF(
                  cashPositions.find((p) => p.courierId === closeForm.courierId)?.balanceXof ?? 0
                )}
                className="mt-1 w-full rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Compté (espèces remises) *
              <input
                required
                type="number"
                min={0}
                value={closeForm.countedXof}
                onChange={(e) => setCloseForm({ ...closeForm, countedXof: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>
          {(() => {
            const expected = cashPositions.find((p) => p.courierId === closeForm.courierId)?.balanceXof ?? 0;
            const counted = Number(closeForm.countedXof || 0);
            const variance = counted - expected;
            return (
              <div
                className={`rounded-md px-3 py-2 text-xs ${
                  variance === 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'
                }`}
              >
                Écart : <span className="font-mono font-semibold">{formatXOF(variance)}</span>
                {variance === 0 ? ' — caisse équilibrée.' : ' — motif obligatoire ci-dessous.'}
              </div>
            );
          })()}
          <label className="block text-xs font-medium text-slate-700">
            Motif de l’écart (obligatoire si écart)
            <textarea
              rows={2}
              value={closeForm.varianceReason}
              onChange={(e) => setCloseForm({ ...closeForm, varianceReason: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              placeholder="Ex. billet égaré, client a payé partiellement…"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCloseOpen(false)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Préparer et soumettre
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={validateTarget !== null}
        onClose={() => setValidateTarget(null)}
        title={`Validation — ${validateTarget?.reference ?? ''}`}
      >
        <form onSubmit={handleValidateClosing} className="space-y-4">
          <div className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs space-y-1">
            <p>
              Livreur : <strong>{validateTarget?.courierName}</strong>
            </p>
            <p>
              Attendu {formatXOF(validateTarget?.expectedXof ?? 0)} · compté{' '}
              {formatXOF(validateTarget?.countedXof ?? 0)} · écart{' '}
              <span className="font-mono font-semibold">{formatXOF(validateTarget?.varianceXof ?? 0)}</span>
            </p>
          </div>
          <p className="text-xs text-slate-600">
            La validation enregistre la remise, solde la caisse du livreur et consigne l’écart en
            ajustement motivé. Un écart non nul reste à approuver par un superviseur.
          </p>
          <label className="block text-xs font-medium text-slate-700">
            Motif de l’écart (si le comptage a évolué)
            <textarea
              rows={2}
              value={validateForm.varianceReason}
              onChange={(e) => setValidateForm({ ...validateForm, varianceReason: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setValidateTarget(null)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Valider la remise
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={depositOpen} onClose={() => setDepositOpen(false)} title="Dépôt bancaire des remises">
        <form onSubmit={handleDeposit} className="space-y-4">
          <div className="rounded-md bg-teal-50 border border-teal-200 px-3 py-2 text-xs text-teal-900">
            {approvedUndeposited.length} clôture(s) approuvée(s) · total à déposer{' '}
            <strong className="font-mono">{formatXOF(depositableXof)}</strong> pour le {zDate}. Le montant
            déposé doit égaler la somme des remises.
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Compte bancaire *
              <input
                required
                type="text"
                value={depositForm.bankAccount}
                onChange={(e) => setDepositForm({ ...depositForm, bankAccount: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Référence bordereau *
              <input
                required
                type="text"
                value={depositForm.slipReference}
                onChange={(e) => setDepositForm({ ...depositForm, slipReference: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDepositOpen(false)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Enregistrer le dépôt
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={explainTarget !== null}
        onClose={() => setExplainTarget(null)}
        title={`Expliquer l’écart ${explainTarget?.reference ?? ''}`}
      >
        <form onSubmit={handleExplainVariance} className="space-y-4">
          <p className="text-xs text-slate-600">
            L’explication est obligatoire avant toute décision : elle documente ce qui s’est
            réellement passé (client, remise de monnaie, perte, erreur de comptage…).
          </p>
          <label className="block text-xs font-medium text-slate-700">
            Explication du livreur *
            <textarea
              required
              rows={3}
              minLength={10}
              value={explainText}
              onChange={(e) => setExplainText(e.target.value)}
              placeholder="Ex. billet de 1 000 FCFA tombé de la sacoche entre Adjamé et le bureau."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setExplainTarget(null)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Enregistrer l’explication
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={decideTarget !== null}
        onClose={() => setDecideTarget(null)}
        title={`Décider de l’écart ${decideTarget?.reference ?? ''}`}
      >
        <form onSubmit={handleDecideVariance} className="space-y-4">
          <div className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
            Écart constaté :{' '}
            <strong className="font-mono">{formatXOF(decideTarget?.amountXof ?? 0)}</strong>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { id: 'DEDUCTION', label: 'Retenue' },
              { id: 'REFUND', label: 'Remboursement' },
              { id: 'WRITE_OFF', label: 'Abandon' },
            ].map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() =>
                  setDecideForm({
                    ...decideForm,
                    decision: option.id as 'DEDUCTION' | 'REFUND' | 'WRITE_OFF',
                  })
                }
                className={`px-2 py-1.5 rounded-md text-[11px] font-medium border ${
                  decideForm.decision === option.id
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {decideForm.decision === 'DEDUCTION' && (decideTarget?.amountXof ?? 0) > 0 && (
            <p className="text-[11px] text-red-700">
              Un excédent ne peut pas être retenu sur le livreur : choisissez « Remboursement » ou « Abandon ».
            </p>
          )}
          <label className="block text-xs font-medium text-slate-700">
            Montant imputé (FCFA)
            <input
              type="number"
              min={1}
              value={decideForm.amountXof}
              onChange={(e) => setDecideForm({ ...decideForm, amountXof: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </label>
          <label className="block text-xs font-medium text-slate-700">
            Motif de la décision *
            <textarea
              required
              rows={2}
              minLength={5}
              value={decideForm.note}
              onChange={(e) => setDecideForm({ ...decideForm, note: e.target.value })}
              placeholder="Ex. retenu sur la paie de fin de semaine, accord du livreur."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDecideTarget(null)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium"
            >
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-amber-600 text-white text-xs font-medium hover:bg-amber-700">
              Enregistrer la décision
            </button>
          </div>
        </form>
      </Modal>

    </div>
  );
}
