import { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Download, RefreshCw, Eye } from 'lucide-react';
import { motion } from 'motion/react';
import { formatDateTime, formatXOF, type DashboardMetrics } from '../../shared/types.ts';
import { api, type BootstrapPayload } from '../lib/api.ts';
import {
  ELEVATED_SURFACE,
  ELEVATED_TABLE_CARD,
  borderPulse,
  buttonHover,
  buttonTap,
  cardHover,
  dashboardCard,
  fadeInDelay,
  tableRowHover,
} from '../lib/animations.ts';

type NavKey = 'dashboard' | 'suppliers' | 'catalog' | 'orders' | 'logistics' | 'finance' | 'settings';

type PeriodKey = 'today' | 'yesterday' | '7d' | '30d' | 'this_month' | 'last_month' | 'year' | 'all' | 'custom';

export function DashboardView({
  data,
  onNavigate,
  onRefresh,
  notify,
}: {
  data: BootstrapPayload;
  onNavigate: (tab: NavKey, filterHint?: string) => void;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [period, setPeriod] = useState<PeriodKey>('30d');
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date(Date.now() - 14 * 24 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [metrics, setMetrics] = useState<DashboardMetrics>(data.metrics);
  const [loadingPeriod, setLoadingPeriod] = useState(false);

  useEffect(() => {
    setMetrics(data.metrics);
  }, [data.metrics]);

  const changePeriod = async (next: PeriodKey, start?: string, end?: string) => {
    setPeriod(next);
    if (next === 'custom' && (!start || !end)) return;
    setLoadingPeriod(true);
    try {
      const m = await api.dashboard(next, start, end);
      setMetrics(m);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoadingPeriod(false);
    }
  };

  const handleExportCsv = () => {
    const escapeCell = (v: string | number) => {
      const s = String(v ?? '');
      return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows: Array<Array<string | number>> = [
      ['BabiSource — Rapport opérationnel & financier', ''],
      ['Période', period === 'custom' ? `${customStart} -> ${customEnd}` : period],
      ['Date export', new Date().toISOString()],
      [''],
      ['Indicateur KPI', 'Valeur'],
      ['Commandes actives', metrics.totalOrders],
      ['CA commandé (GMV FCFA)', metrics.orderedGmvXof],
      ['Trésorerie encaissée (FCFA)', metrics.cashCollectedXof],
      ['Cash détenu par les livreurs (FCFA)', metrics.cashInTransitXof],
      ['COD en attente (FCFA)', metrics.pendingCodXof],
      ['Marge commerciale brute (FCFA)', metrics.grossCommercialMarginXof],
      ['Coût fournisseur engagé (FCFA)', metrics.supplierCostCommittedXof],
      ['Solde dû fournisseurs (FCFA)', metrics.supplierDuePayableXof],
      ['Déjà réglé fournisseurs (FCFA)', metrics.supplierPaidXof],
      ['Frais logistiques supportés (FCFA)', metrics.logisticsBorneXof],
      ['Frais logistiques facturés (FCFA)', metrics.logisticsChargedXof],
      ['Commissions paiement (FCFA)', metrics.paymentFeesXof],
      ['Dépenses (FCFA)', metrics.expensesXof],
      ['Résultat opérationnel estimé (FCFA)', metrics.netOperatingResultXof],
      ['Panier moyen (FCFA)', metrics.averageBasketXof],
      ['Taux annulation (%)', Math.round(metrics.cancellationRate * 1000) / 10],
      ['Taux livraison (%)', Math.round(metrics.deliveryRate * 1000) / 10],
      ['Taux remboursement (%)', Math.round(metrics.refundRate * 1000) / 10],
      ['Clients actifs', metrics.activeCustomersCount],
      ['Retours & litiges', metrics.afterSalesCount],
      ['Offres en rupture', metrics.outOfStockOffersCount],
      ['Offres en stock faible', metrics.lowStockOffersCount],
      ['Offres obsolètes / à confirmer', metrics.staleOffersCount],
      [''],
      ['Commandes par statut', 'Volume'],
      ...Object.entries(metrics.ordersByStatus).map(([k, v]) => [k, v]),
      [''],
      ['Catégorie', 'Unités', 'Ventes (FCFA)', 'Marge brute (FCFA)'],
      ...metrics.revenueByCategory.map((c) => [c.name, c.count, c.salesXof, c.marginXof]),
    ];
    if (metrics.topProducts.length > 0) {
      rows.push(['']);
      rows.push(['Top Produits', 'Unités vendues', 'Revenu (FCFA)']);
      for (const p of metrics.topProducts) {
        rows.push([p.name, p.qtySold, p.revenueXof]);
      }
    }
    const csv = '\uFEFF' + rows.map((r) => r.map(escapeCell).join(';')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `babisource-rapport-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    notify('success', 'Rapport CSV exporté (compatible Excel).');
  };

  const priorityActions = [
    {
      label: 'Commandes à attribuer',
      count: metrics.subOrdersAwaitingAttribution,
      tone: metrics.subOrdersAwaitingAttribution > 0 ? 'text-amber-700' : 'text-slate-500',
      accent: metrics.subOrdersAwaitingAttribution > 0 ? 'border-amber-200 bg-amber-50/60' : 'border-slate-200 bg-white',
      badge: metrics.subOrdersAwaitingAttribution > 0 ? { text: 'ATTENTION', cls: 'bg-amber-100 text-amber-800' } : { text: 'OK', cls: 'bg-slate-100 text-slate-500' },
      urgent: false,
      action: () => onNavigate('orders', 'PENDING'),
    },
    {
      label: 'Confirmations fournisseur attendues',
      count: metrics.subOrdersAwaitingSupplier,
      tone: metrics.subOrdersAwaitingSupplier > 0 ? 'text-amber-700' : 'text-slate-500',
      accent: metrics.subOrdersAwaitingSupplier > 0 ? 'border-amber-200 bg-amber-50/60' : 'border-slate-200 bg-white',
      badge: metrics.subOrdersAwaitingSupplier > 0 ? { text: 'EN ATTENTE', cls: 'bg-amber-100 text-amber-800' } : { text: 'OK', cls: 'bg-slate-100 text-slate-500' },
      urgent: false,
      action: () => onNavigate('orders', 'AWAITING_SUPPLIER_CONFIRMATION'),
    },
    {
      label: 'Ruptures à basculer',
      count: metrics.subOrdersRejectedNeedingFailover,
      tone: metrics.subOrdersRejectedNeedingFailover > 0 ? 'text-red-700' : 'text-slate-500',
      accent: metrics.subOrdersRejectedNeedingFailover > 0 ? 'border-red-200 bg-red-50/60' : 'border-slate-200 bg-white',
      badge: metrics.subOrdersRejectedNeedingFailover > 0 ? { text: 'URGENT', cls: 'bg-red-100 text-red-800' } : { text: 'OK', cls: 'bg-slate-100 text-slate-500' },
      urgent: true,
      action: () => onNavigate('orders', 'SUPPLIER_REJECTED'),
    },
    {
      label: 'Stocks obsolètes ou à confirmer',
      count: metrics.staleOffersCount,
      tone: metrics.staleOffersCount > 0 ? 'text-amber-700' : 'text-slate-500',
      accent: metrics.staleOffersCount > 0 ? 'border-amber-200 bg-amber-50/60' : 'border-slate-200 bg-white',
      badge: metrics.staleOffersCount > 0 ? { text: 'À VÉRIFIER', cls: 'bg-amber-100 text-amber-800' } : { text: 'OK', cls: 'bg-slate-100 text-slate-500' },
      urgent: false,
      action: () => onNavigate('catalog', 'STOCKS'),
    },
  ];

  return (
    <div className="space-y-6 animate-panel-in">
      {/* En-tête de section + filtre de période */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Tableau de bord opérationnel</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Abidjan, Côte d’Ivoire · Valeurs financières calculées en entiers FCFA (XOF)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg">
            {[
              { id: 'today', label: "Aujourd'hui" },
              { id: 'yesterday', label: 'Hier' },
              { id: '7d', label: '7j' },
              { id: '30d', label: '30j' },
              { id: 'this_month', label: 'Ce mois' },
              { id: 'last_month', label: 'Mois préc.' },
              { id: 'year', label: 'Année' },
              { id: 'all', label: 'Tout' },
              { id: 'custom', label: 'Perso' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  changePeriod(
                    p.id as PeriodKey,
                    p.id === 'custom' ? customStart : undefined,
                    p.id === 'custom' ? customEnd : undefined
                  )
                }
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  period === p.id ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {period === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
              />
              <span className="text-xs text-slate-400">→</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => changePeriod('custom', customStart, customEnd)}
                className="px-2.5 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
              >
                Filtrer
              </button>
            </div>
          )}
          <motion.button
            type="button"
            onClick={handleExportCsv}
            whileHover={buttonHover}
            whileTap={buttonTap}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:border-teal-400 shadow-[0_6px_18px_-8px_rgba(15,23,42,0.2)] shrink-0 whitespace-nowrap"
            title="Exporter le rapport de la période en CSV"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </motion.button>
          <motion.button
            type="button"
            onClick={onRefresh}
            whileHover={buttonHover}
            whileTap={buttonTap}
            className="p-2 rounded-lg border border-slate-300 bg-white text-slate-600 hover:text-slate-900 hover:border-teal-400 shadow-[0_6px_18px_-8px_rgba(15,23,42,0.2)] shrink-0"
            title="Actualiser"
            aria-label="Actualiser les indicateurs"
          >
            <RefreshCw className={`w-4 h-4 ${loadingPeriod ? 'animate-spin' : ''}`} />
          </motion.button>
        </div>
      </div>

      {/* Répartition du volume de commandes par statut */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
        {[
          { key: 'PENDING', label: 'En attente' },
          { key: 'SUPPLIER_CONFIRMED', label: 'Confirmées' },
          { key: 'PREPARING', label: 'Préparation' },
          { key: 'IN_TRANSIT', label: 'En livraison' },
          { key: 'COMPLETED', label: 'Clôturées' },
          { key: 'CANCELLED', label: 'Annulées' },
        ].map((st, idx) => (
          <motion.button
            key={st.key}
            type="button"
            onClick={() => onNavigate('orders', st.key)}
            {...fadeInDelay(idx * 0.035)}
            whileHover={dashboardCard}
            whileTap={buttonTap}
            className="bg-white border border-slate-300/80 rounded-xl px-3.5 py-2.5 text-left shadow-[0_8px_22px_-10px_rgba(15,23,42,0.16)] cursor-pointer"
          >
            <p className="text-[11px] text-slate-500 truncate">{st.label}</p>
            <p className="text-base font-semibold font-mono font-tabular text-slate-900 mt-0.5">
              {metrics.ordersByStatus[st.key] || 0}
            </p>
          </motion.button>
        ))}
      </div>

      {/* Bandeau d'actions prioritaires */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {priorityActions.map((item, i) => (
          <motion.div
            key={item.label}
            initial={{ opacity: 0, y: 14 }}
            animate={item.urgent && item.count > 0 ? { opacity: 1, y: 0, ...borderPulse } : { opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: i * 0.06, ease: 'easeOut' }}
            whileHover={cardHover}
            onClick={item.action}
            className={`rounded-xl border-2 p-4 flex flex-col justify-between cursor-pointer shadow-[0_14px_34px_-12px_rgba(15,23,42,0.2)] ${item.accent}`}
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs text-slate-600 font-medium">{item.label}</span>
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold tracking-wide shrink-0 ${item.badge.cls}`}
              >
                {item.urgent && item.count > 0 && (
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                )}
                {item.badge.text}
              </span>
            </div>
            <div className="mt-3 flex items-end justify-between">
              <motion.span
                key={item.count}
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ type: 'spring', stiffness: 300, damping: 18 }}
                className={`font-mono font-tabular text-3xl font-bold ${item.tone}`}
              >
                {item.count}
              </motion.span>
              <button
                type="button"
                onClick={item.action}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:text-teal-800"
              >
                <Eye className="w-3.5 h-3.5" /> Voir détails
              </button>
            </div>
          </motion.div>
        ))}
      </div>

      {/* Indicateurs financiers strictement séparés */}
      <div>
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Synthèse financière (distinction stricte)</h2>
          <button
            type="button"
            onClick={() => onNavigate('finance')}
            className="text-xs font-medium text-teal-700 hover:text-teal-800 whitespace-nowrap"
          >
            Ouvrir la comptabilité
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiBlock
            label="Chiffre d’affaires commandé"
            value={formatXOF(metrics.orderedGmvXof)}
            meta={`${metrics.totalOrders} commandes actives`}
          />
          <KpiBlock
            label="Trésorerie réellement encaissée"
            value={formatXOF(metrics.cashCollectedXof)}
            meta={`Cash en circulation : ${formatXOF(metrics.cashInTransitXof)} · COD à encaisser : ${formatXOF(metrics.pendingCodXof)}`}
            accent={metrics.cashCollectedXof > 0 ? 'text-emerald-700' : 'text-slate-900'}
          />
          <KpiBlock
            label="Marge commerciale brute"
            value={formatXOF(metrics.grossCommercialMarginXof)}
            meta={`Coût fournisseur engagé : ${formatXOF(metrics.supplierCostCommittedXof)}`}
          />
          <KpiBlock
            label="Solde dû aux fournisseurs"
            value={formatXOF(metrics.supplierDuePayableXof)}
            meta={`Déjà réglé : ${formatXOF(metrics.supplierPaidXof)}`}
            accent={metrics.supplierDuePayableXof > 0 ? 'text-amber-700' : 'text-slate-900'}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
          <KpiBlock
            label="Frais logistiques supportés"
            value={formatXOF(metrics.logisticsBorneXof)}
            meta={`Facturés clients : ${formatXOF(metrics.logisticsChargedXof)}`}
          />
          <KpiBlock
            label="Frais paiement & dépenses"
            value={formatXOF(metrics.paymentFeesXof + metrics.expensesXof)}
            meta={`Commissions : ${formatXOF(metrics.paymentFeesXof)} · Dép. : ${formatXOF(metrics.expensesXof)}`}
          />
          <KpiBlock
            label="Résultat opérationnel estimé"
            value={formatXOF(metrics.netOperatingResultXof)}
            meta="Basé uniquement sur les fonds encaissés"
            accent={metrics.netOperatingResultXof >= 0 ? 'text-slate-900' : 'text-red-700'}
          />
        </div>
      </div>

      {/* Graphique d'activité & Répartition réseau */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <motion.div
          {...fadeInDelay(0.1)}
          whileHover={{ boxShadow: '0 26px 56px -14px rgba(15,23,42,0.25)', borderColor: 'rgba(13,148,136,0.5)' }}
          className={`lg:col-span-2 rounded-xl p-5 ${ELEVATED_SURFACE}`}
        >
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Évolution 7 derniers jours</h2>
              <p className="text-xs text-slate-500">Comparaison montant commandé vs encaissé vs marge brute (FCFA)</p>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.dailySeries} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `${Math.round(v / 1000)}k`}
                />
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [formatXOF(Number(value)), String(name)]}
                  contentStyle={{
                    borderRadius: 6,
                    border: '1px solid #E2E8F0',
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="gmvXof" name="Commandé" fill="#0F172A" radius={[3, 3, 0, 0]} />
                <Bar dataKey="collectedXof" name="Encaissé" fill="#0F766E" radius={[3, 3, 0, 0]} />
                <Bar dataKey="marginXof" name="Marge brute" fill="#94A3B8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </motion.div>

        <motion.div
          {...fadeInDelay(0.16)}
          whileHover={{ boxShadow: '0 26px 56px -14px rgba(15,23,42,0.25)', borderColor: 'rgba(13,148,136,0.5)' }}
          className={`rounded-xl p-5 flex flex-col justify-between ${ELEVATED_SURFACE}`}
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Santé du réseau dropshipping</h2>
            <p className="text-xs text-slate-500 mb-4">Couverture opérationnelle sans stock propre</p>

            <dl className="divide-y divide-slate-100 text-sm">
              <StatRow label="Fournisseurs actifs" value={String(metrics.activeSuppliersCount)} />
              <StatRow
                label="Sans compte numérique (Manuel / WhatsApp)"
                value={String(metrics.suppliersWithoutAccountCount)}
              />
              <StatRow label="Produits publiés" value={String(metrics.publishedProductsCount)} />
              <StatRow label="Produits en attente de validation" value={String(metrics.pendingProductsCount)} />
              <StatRow label="Offres en stock faible" value={String(metrics.lowStockOffersCount)} />
              <StatRow label="Offres en rupture" value={String(metrics.outOfStockOffersCount)} />
            </dl>
          </div>

          <motion.button
            type="button"
            onClick={() => onNavigate('suppliers')}
            whileHover={buttonHover}
            whileTap={buttonTap}
            className="mt-4 w-full py-2.5 px-3 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:border-teal-500 shadow-[0_6px_16px_-8px_rgba(15,23,42,0.2)]"
          >
            Gérer les fournisseurs
          </motion.button>
        </motion.div>
      </div>

      {/* Analytics clients & taux (§20 PROMPT_MASTER) */}
      <div>
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Performance commerciale & clients</h2>
          <span className="text-[11px] text-slate-400">Formules documentées dans docs/ANALYSE_COMPLETE §20</span>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          <KpiBlock label="Panier moyen" value={formatXOF(metrics.averageBasketXof)} meta="GMV commandé / commandes" />
          <KpiBlock
            label="Taux d'annulation"
            value={`${Math.round(metrics.cancellationRate * 1000) / 10} %`}
            meta="Annulées / total commandes"
            accent={metrics.cancellationRate > 0.2 ? 'text-red-700' : 'text-slate-900'}
          />
          <KpiBlock
            label="Taux de livraison"
            value={`${Math.round(metrics.deliveryRate * 1000) / 10} %`}
            meta="Livrées / attribuées non annulées"
            accent={metrics.deliveryRate >= 0.8 ? 'text-emerald-700' : 'text-slate-900'}
          />
          <KpiBlock
            label="Taux de remboursement"
            value={`${Math.round(metrics.refundRate * 1000) / 10} %`}
            meta="Remboursé / GMV commandé"
            accent={metrics.refundRate > 0.1 ? 'text-red-700' : 'text-slate-900'}
          />
          <KpiBlock label="Clients actifs" value={String(metrics.activeCustomersCount)} meta="Téléphones distincts" />
          <KpiBlock
            label="Retours & litiges"
            value={String(metrics.afterSalesCount)}
            meta="Sous-commandes SAV en cours"
            accent={metrics.afterSalesCount > 0 ? 'text-amber-700' : 'text-slate-900'}
          />
        </div>
        {metrics.topProducts.length > 0 && (
          <div className={`${ELEVATED_TABLE_CARD} mt-4`}>
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50/70">
              <h3 className="text-sm font-semibold text-slate-900">Produits populaires (par unités vendues)</h3>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th scope="col" className="text-left px-5 py-2">Produit</th>
                  <th scope="col" className="text-right px-4 py-2">Unités</th>
                  <th scope="col" className="text-right px-5 py-2">Revenu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {metrics.topProducts.map((p) => (
                  <motion.tr key={p.productId} whileHover={tableRowHover} className="transition-colors">
                    <td className="px-5 py-2.5 text-slate-900 font-medium">{p.name}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-tabular">{p.qtySold}</td>
                    <td className="px-5 py-2.5 text-right font-mono font-tabular font-semibold">{formatXOF(p.revenueXof)}</td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {/* Catégories & Journal récent */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className={ELEVATED_TABLE_CARD}>
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70">
            <h2 className="text-sm font-semibold text-slate-900">Performance par catégorie</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th scope="col" className="text-left px-5 py-2.5">Catégorie</th>
                  <th scope="col" className="text-right px-4 py-2.5">Unités</th>
                  <th scope="col" className="text-right px-4 py-2.5">Ventes</th>
                  <th scope="col" className="text-right px-5 py-2.5">Marge brute</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {metrics.revenueByCategory.map((cat) => (
                  <motion.tr key={cat.name} whileHover={tableRowHover} className="transition-colors">
                    <td className="px-5 py-3 text-slate-900 font-medium">{cat.name}</td>
                    <td className="px-4 py-3 text-right font-mono font-tabular text-slate-600">{cat.count}</td>
                    <td className="px-4 py-3 text-right font-mono font-tabular text-slate-900">
                      {formatXOF(cat.salesXof)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono font-tabular font-semibold text-teal-700">
                      {formatXOF(cat.marginXof)}
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className={ELEVATED_TABLE_CARD}>
          <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Activité opérationnelle récente</h2>
            <motion.button
              type="button"
              onClick={() => onNavigate('settings')}
              whileHover={{ scale: 1.04, x: 2 }}
              whileTap={buttonTap}
              className="text-xs font-medium text-teal-700 hover:text-teal-800"
            >
              Journal complet
            </motion.button>
          </div>
          <div className="divide-y divide-slate-100">
            {data.auditLogs.slice(0, 5).map((log, idx) => (
              <motion.div
                key={log.id}
                {...fadeInDelay(idx * 0.05)}
                whileHover={tableRowHover}
                className="px-5 py-3 transition-colors"
              >
                <p className="text-sm text-slate-900 leading-snug">{log.summary}</p>
                <p className="text-xs text-slate-500 mt-0.5 font-mono font-tabular">
                  {log.actor} · {formatDateTime(log.createdAt)}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiBlock({
  label,
  value,
  meta,
  accent = 'text-slate-900',
}: {
  label: string;
  value: string;
  meta: string;
  accent?: string;
}) {
  return (
    <motion.div
      whileHover={dashboardCard}
      className={`rounded-xl p-4 cursor-default ${ELEVATED_SURFACE}`}
    >
      <p className="text-xs text-slate-500 font-medium">{label}</p>
      <p className={`mt-1.5 text-xl font-semibold font-mono font-tabular ${accent}`}>{value}</p>
      <p className="mt-1 text-xs text-slate-500 font-tabular truncate">{meta}</p>
    </motion.div>
  );
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="py-2.5 flex items-center justify-between gap-4">
      <dt className="text-slate-600">{label}</dt>
      <dd className="font-mono font-tabular font-semibold text-slate-900">{value}</dd>
    </div>
  );
}
