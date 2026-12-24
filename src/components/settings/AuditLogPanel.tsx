import { useMemo, useState } from 'react';
import { Download, Search, AlertTriangle, ShieldCheck, CheckCircle2 } from 'lucide-react';
import {
  ROLE_LABELS,
  formatDateTime,
  formatXOF,
  type AuditLog,
  type RoleCode,
} from '../../../shared/types.ts';
import type { BootstrapPayload } from '../../lib/api.ts';

const ENTITY_TYPES: AuditLog['entityType'][] = [
  'SUPPLIER',
  'PRODUCT',
  'OFFER',
  'INVENTORY',
  'ORDER',
  'SUB_ORDER',
  'PAYMENT',
  'CASH',
  'SETTLEMENT',
  'EXPENSE',
  'REFUND',
  'RECONCILIATION',
  'SETTINGS',
  'CATEGORY',
  'BRAND',
  'USER',
];

interface AnomalyAlert {
  id: string;
  severity: 'CRITICAL' | 'WARNING';
  category: string;
  title: string;
  detail: string;
  reference: string;
}

function escapeCsvCell(value: string | null | undefined): string {
  const s = String(value ?? '');
  if (s.includes('"') || s.includes(';') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function AuditLogPanel({
  auditLogs,
  data,
}: {
  auditLogs: AuditLog[];
  data?: BootstrapPayload;
}) {
  const [query, setQuery] = useState('');
  const [entityFilter, setEntityFilter] = useState<'ALL' | AuditLog['entityType']>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | RoleCode>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [visibleCount, setVisibleCount] = useState(50);
  const [showAllAnomalies, setShowAllAnomalies] = useState(false);

  const anomalies = useMemo<AnomalyAlert[]>(() => {
    if (!data) return [];
    const alerts: AnomalyAlert[] = [];

    // 1. Doublons de règlements fournisseurs (même sous-commande ou même référence paiement)
    const subOrderSettlementCount = new Map<string, string[]>();
    const settRefCount = new Map<string, string[]>();
    for (const s of data.settlements) {
      const refKey = s.paymentReference.trim().toUpperCase();
      if (refKey) {
        settRefCount.set(refKey, [...(settRefCount.get(refKey) || []), s.reference]);
      }
      for (const subId of s.subOrderIds) {
        subOrderSettlementCount.set(subId, [...(subOrderSettlementCount.get(subId) || []), s.reference]);
      }
    }
    for (const [subId, refs] of subOrderSettlementCount.entries()) {
      if (refs.length > 1) {
        alerts.push({
          id: `dup-sub-${subId}`,
          severity: 'CRITICAL',
          category: 'Doublon règlement',
          title: 'Sous-commande réglée plusieurs fois',
          detail: `Présente dans ${refs.length} règlements : ${refs.join(', ')}`,
          reference: subId,
        });
      }
    }
    for (const [payRef, refs] of settRefCount.entries()) {
      if (refs.length > 1) {
        alerts.push({
          id: `dup-ref-${payRef}`,
          severity: 'CRITICAL',
          category: 'Doublon référence',
          title: 'Référence de paiement réutilisée',
          detail: `La référence ${payRef} apparaît sur : ${refs.join(', ')}`,
          reference: payRef,
        });
      }
    }

    // 2. Écarts d'encaissement sur paiements collectés / remis
    for (const p of data.payments) {
      if ((p.status === 'COLLECTED' || p.status === 'REMITTED' || p.status === 'PARTIAL') && p.varianceXof !== 0) {
        alerts.push({
          id: `var-pay-${p.id}`,
          severity: Math.abs(p.varianceXof) >= 2000 ? 'CRITICAL' : 'WARNING',
          category: 'Écart encaissement',
          title: `Différence de ${formatXOF(p.varianceXof)} sur ${p.orderReference}`,
          detail: `Attendu ${formatXOF(p.expectedAmountXof)} · Encaissé ${formatXOF(p.collectedAmountXof)} (${p.receivedBy ?? 'non encaissé'})`,
          reference: p.orderReference,
        });
      }
    }

    // 3. Écarts de rapprochement caisse / banque
    for (const r of data.reconciliations || []) {
      if (r.status === 'DISCREPANCY' || r.status === 'UNMATCHED') {
        alerts.push({
          id: `rec-${r.id}`,
          severity: r.status === 'DISCREPANCY' ? 'CRITICAL' : 'WARNING',
          category: 'Rapprochement',
          title: r.status === 'DISCREPANCY' ? `Écart relevé ${r.provider}` : `Transaction non rapprochée ${r.provider}`,
          detail: `${r.statementRef} · ${formatXOF(r.amountXof)} (écart ${formatXOF(r.varianceXof)})`,
          reference: r.statementRef,
        });
      }
    }

    // 4. Offres actives à marge négative ou nulle
    for (const offer of data.offers) {
      if (!offer.isActive || offer.stockStatus === 'PAUSED') continue;
      const prod = data.products.find((pr) => pr.id === offer.productId);
      if (prod && offer.purchasePriceXof >= prod.publicPriceXof) {
        const sup = data.suppliers.find((s) => s.id === offer.supplierId);
        alerts.push({
          id: `neg-margin-${offer.id}`,
          severity: 'CRITICAL',
          category: 'Marge négative',
          title: `${prod.name} vendu à perte ou marge nulle`,
          detail: `PA ${formatXOF(offer.purchasePriceXof)} ≥ Prix public ${formatXOF(prod.publicPriceXof)} (${sup?.businessName || offer.supplierId})`,
          reference: prod.sku,
        });
      }
    }

    // 5. Remboursements multiples sur une même commande
    const refundByOrder = new Map<string, number>();
    for (const rf of data.refunds || []) {
      refundByOrder.set(rf.orderReference, (refundByOrder.get(rf.orderReference) || 0) + 1);
    }
    for (const [ordRef, count] of refundByOrder.entries()) {
      if (count >= 2) {
        alerts.push({
          id: `multi-ref-${ordRef}`,
          severity: 'WARNING',
          category: 'Remboursements multiples',
          title: `${count} remboursements sur ${ordRef}`,
          detail: 'Vérifiez l’absence de double remboursement client.',
          reference: ordRef,
        });
      }
    }

    // 6. Volumes suspects par téléphone client (>= 3 commandes sur 24h)
    const ordersByPhone = new Map<string, number[]>();
    for (const ord of data.orders) {
      const phone = ord.customerPhone.replace(/\s+/g, '');
      const ts = new Date(ord.createdAt).getTime();
      if (!Number.isFinite(ts)) continue;
      ordersByPhone.set(phone, [...(ordersByPhone.get(phone) || []), ts]);
    }
    for (const [phone, timestamps] of ordersByPhone.entries()) {
      if (timestamps.length < 3) continue;
      timestamps.sort((a, b) => a - b);
      for (let i = 0; i <= timestamps.length - 3; i++) {
        if (timestamps[i + 2] - timestamps[i] <= 24 * 3600 * 1000) {
          alerts.push({
            id: `vol-phone-${phone}`,
            severity: 'WARNING',
            category: 'Volume suspect',
            title: `Rafale de commandes (${timestamps.length})`,
            detail: `Le numéro ${phone} a passé 3+ commandes en moins de 24h.`,
            reference: phone,
          });
          break;
        }
      }
    }

    // 7. Ruptures non basculées
    const rejectedCount = data.subOrders.filter((s) => s.status === 'SUPPLIER_REJECTED').length;
    if (rejectedCount > 0) {
      alerts.push({
        id: 'pending-failover',
        severity: 'WARNING',
        category: 'Failover en attente',
        title: `${rejectedCount} sous-commande(s) en rupture non basculée(s)`,
        detail: 'Ouvrez Commandes > Rupture / Bascule pour réattribuer vers un fournisseur secondaire.',
        reference: 'ORDERS',
      });
    }

    return alerts.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'CRITICAL' ? -1 : 1));
  }, [data]);

  const criticalCount = anomalies.filter((a) => a.severity === 'CRITICAL').length;
  const warningCount = anomalies.filter((a) => a.severity === 'WARNING').length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
    return auditLogs.filter((log) => {
      if (entityFilter !== 'ALL' && log.entityType !== entityFilter) return false;
      if (roleFilter !== 'ALL' && log.role !== roleFilter) return false;
      const logTs = new Date(log.createdAt).getTime();
      if (fromTs !== null && Number.isFinite(logTs) && logTs < fromTs) return false;
      if (toTs !== null && Number.isFinite(logTs) && logTs > toTs) return false;
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.summary.toLowerCase().includes(q) ||
        log.actor.toLowerCase().includes(q) ||
        log.entityType.toLowerCase().includes(q) ||
        log.entityId.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, query, entityFilter, roleFilter, dateFrom, dateTo]);

  const displayed = filtered.slice(0, visibleCount);
  const displayedAnomalies = showAllAnomalies ? anomalies : anomalies.slice(0, 6);

  const handleExportCsv = () => {
    const header = [
      'Date',
      'Action',
      'Entité',
      'ID Entité',
      'Détail',
      'Acteur',
      'Rôle',
      'Avant',
      'Après',
    ].join(';');
    const rows = filtered.map((log) =>
      [
        escapeCsvCell(log.createdAt),
        escapeCsvCell(log.action),
        escapeCsvCell(log.entityType),
        escapeCsvCell(log.entityId),
        escapeCsvCell(log.summary),
        escapeCsvCell(log.actor),
        escapeCsvCell(log.role),
        escapeCsvCell(log.beforeValue),
        escapeCsvCell(log.afterValue),
      ].join(';')
    );
    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `babisource-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportAnomaliesCsv = () => {
    const header = ['Sévérité', 'Catégorie', 'Référence', 'Titre', 'Détail'].join(';');
    const rows = anomalies.map((al) =>
      [
        escapeCsvCell(al.severity),
        escapeCsvCell(al.category),
        escapeCsvCell(al.reference),
        escapeCsvCell(al.title),
        escapeCsvCell(al.detail),
      ].join(';')
    );
    const csv = `\uFEFF${header}\n${rows.join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `babisource-anomalies-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Détection automatique d'anomalies */}
      {data && (
        <div
          className={`border rounded-lg overflow-hidden ${
            criticalCount > 0
              ? 'border-red-200 bg-red-50/40'
              : warningCount > 0
                ? 'border-amber-200 bg-amber-50/40'
                : 'border-emerald-200 bg-emerald-50/40'
          }`}
        >
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              {anomalies.length === 0 ? (
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${criticalCount > 0 ? 'text-red-700' : 'text-amber-700'}`}
                />
              )}
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Détection d’anomalies opérationnelles & financières
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {anomalies.length === 0 ? (
                    <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Aucun doublon de règlement, écart ou volume suspect détecté.
                    </span>
                  ) : (
                    <>
                      <strong className={criticalCount > 0 ? 'text-red-700' : 'text-slate-700'}>
                        {criticalCount} critique(s)
                      </strong>{' '}
                      ·{' '}
                      <strong className={warningCount > 0 ? 'text-amber-800' : 'text-slate-700'}>
                        {warningCount} attention(s)
                      </strong>{' '}
                      détectées automatiquement sur les règlements, encaissements, marges et commandes.
                    </>
                  )}
                </p>
              </div>
            </div>
            {anomalies.length > 0 && (
              <button
                type="button"
                onClick={handleExportAnomaliesCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 shrink-0 self-start sm:self-auto"
              >
                <Download className="w-3.5 h-3.5" />
                Export anomalies
              </button>
            )}
          </div>

          {anomalies.length > 0 && (
            <div className="bg-white border-t border-slate-200 divide-y divide-slate-100">
              {displayedAnomalies.map((al) => (
                <div key={al.id} className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide ${
                          al.severity === 'CRITICAL'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {al.severity === 'CRITICAL' ? 'Critique' : 'Attention'}
                      </span>
                      <span className="font-semibold text-slate-900">{al.title}</span>
                      <span className="text-slate-400">· {al.category}</span>
                    </div>
                    <p className="text-slate-600">{al.detail}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 shrink-0">{al.reference}</span>
                </div>
              ))}
              {anomalies.length > 6 && (
                <div className="px-5 py-2 text-center bg-slate-50">
                  <button
                    type="button"
                    onClick={() => setShowAllAnomalies((v) => !v)}
                    className="text-xs font-medium text-teal-700 hover:text-teal-800"
                  >
                    {showAllAnomalies ? 'Réduire' : `Afficher les ${anomalies.length - 6} autres alertes`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Journal d'audit immuable */}
      <div className="bg-white border border-slate-300/80 rounded-xl overflow-hidden shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] transition-shadow duration-200 hover:shadow-[0_22px_52px_-16px_rgba(15,23,42,0.26)]">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Journal d’audit immuable ({filtered.length}
              {filtered.length !== auditLogs.length ? ` / ${auditLogs.length}` : ''})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Traçabilité complète des actions critiques : commandes, prix, stocks, règlements, paramètres et utilisateurs.
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 shrink-0 self-start lg:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter CSV
          </button>
        </div>

        {/* Filtres avec période */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(50);
              }}
              placeholder="Rechercher action, acteur, détail..."
              className="w-full rounded-md border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
          <select
            value={entityFilter}
            onChange={(e) => {
              setEntityFilter(e.target.value as 'ALL' | AuditLog['entityType']);
              setVisibleCount(50);
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            <option value="ALL">Toutes les entités</option>
            {ENTITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value as 'ALL' | RoleCode);
              setVisibleCount(50);
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            <option value="ALL">Tous les rôles</option>
            {(Object.keys(ROLE_LABELS) as RoleCode[]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setVisibleCount(50);
              }}
              aria-label="Date de début"
              className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-mono"
            />
            <span className="text-slate-400 text-xs">→</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setVisibleCount(50);
              }}
              aria-label="Date de fin"
              className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-mono"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                <th className="text-left px-5 py-2.5">Date</th>
                <th className="text-left px-4 py-2.5">Action</th>
                <th className="text-left px-4 py-2.5">Entité</th>
                <th className="text-left px-4 py-2.5">Détail</th>
                <th className="text-left px-4 py-2.5">Acteur / Rôle</th>
                <th className="text-left px-5 py-2.5">Transition</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayed.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">
                    Aucune entrée ne correspond aux filtres sélectionnés.
                  </td>
                </tr>
              ) : (
                displayed.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="px-5 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-900 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                      {log.entityType}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-700">{log.summary}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">
                      {log.actor} · {ROLE_LABELS[log.role] || log.role}
                    </td>
                    <td className="px-5 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap max-w-[260px] truncate">
                      {log.beforeValue || '—'} → {log.afterValue || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > visibleCount && (
          <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 text-center">
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + 50)}
              className="text-xs font-medium text-teal-700 hover:text-teal-800"
            >
              Afficher plus ({filtered.length - visibleCount} restantes)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
