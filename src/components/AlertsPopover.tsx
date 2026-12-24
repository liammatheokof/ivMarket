import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, AlertTriangle, Clock, Store, PackageCheck, Wallet, ArrowRight, ShieldAlert } from 'lucide-react';
import { formatXOF } from '../../shared/types.ts';
import type { BootstrapPayload } from '../lib/api.ts';
import type { NavKey } from './AppShell.tsx';

interface OperationalAlert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  icon: typeof AlertTriangle;
  onClick: () => void;
}

export function AlertsPopover({
  data,
  onNavigate,
}: {
  data: BootstrapPayload | null;
  onNavigate: (tab: NavKey, filterHint?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const alerts = useMemo<OperationalAlert[]>(() => {
    if (!data) return [];
    const list: OperationalAlert[] = [];

    const rejected = data.metrics.subOrdersRejectedNeedingFailover;
    if (rejected > 0) {
      list.push({
        id: 'failover',
        severity: 'critical',
        title: `${rejected} rupture(s) à basculer`,
        detail: 'Sous-commande(s) refusée(s) — réaffecter vers un fournisseur secondaire.',
        icon: AlertTriangle,
        onClick: () => {
          onNavigate('orders', 'SUPPLIER_REJECTED');
          setOpen(false);
        },
      });
    }

    const unassigned = data.metrics.subOrdersAwaitingAttribution;
    if (unassigned > 0) {
      list.push({
        id: 'unassigned',
        severity: 'warning',
        title: `${unassigned} commande(s) sans fournisseur`,
        detail: 'Attribution manuelle requise avant confirmation.',
        icon: Clock,
        onClick: () => {
          onNavigate('orders', 'PENDING');
          setOpen(false);
        },
      });
    }

    const awaitingSup = data.metrics.subOrdersAwaitingSupplier;
    if (awaitingSup > 0) {
      list.push({
        id: 'awaiting-sup',
        severity: 'warning',
        title: `${awaitingSup} confirmation(s) fournisseur en attente`,
        detail: 'Relancer par téléphone ou WhatsApp assisté.',
        icon: Clock,
        onClick: () => {
          onNavigate('orders', 'AWAITING_SUPPLIER_CONFIRMATION');
          setOpen(false);
        },
      });
    }

    const stale = data.metrics.staleOffersCount;
    if (stale > 0) {
      list.push({
        id: 'stale-stock',
        severity: 'warning',
        title: `${stale} stock(s) obsolète(s) ou à confirmer`,
        detail: 'Durée de validité dépassée — revérifier les quantités.',
        icon: PackageCheck,
        onClick: () => {
          onNavigate('catalog', 'STOCKS');
          setOpen(false);
        },
      });
    }

    const pendingSuppliers = data.suppliers.filter((s) => s.status === 'PENDING_VALIDATION').length;
    if (pendingSuppliers > 0) {
      list.push({
        id: 'pending-sup',
        severity: 'info',
        title: `${pendingSuppliers} fournisseur(s) en attente de validation`,
        detail: 'Valider provenance/contrat avant publication des offres.',
        icon: Store,
        onClick: () => {
          onNavigate('suppliers');
          setOpen(false);
        },
      });
    }

    const pendingProducts = data.metrics.pendingProductsCount;
    if (pendingProducts > 0) {
      list.push({
        id: 'pending-prod',
        severity: 'info',
        title: `${pendingProducts} fiche(s) produit à valider`,
        detail: 'Contrôle conformité / autorisation photos avant mise en ligne.',
        icon: PackageCheck,
        onClick: () => {
          onNavigate('catalog');
          setOpen(false);
        },
      });
    }

    const cash = data.cashRegister;
    if (cash && cash.totals.overLimitCount > 0) {
      const over = cash.couriers.filter((c) => c.isOverLimit);
      list.push({
        id: 'cash-over-limit',
        severity: 'critical',
        title: `${cash.totals.overLimitCount} livreur(s) au-dessus du plafond de caisse`,
        detail: over
          .map((c) => `${c.courierName} : ${formatXOF(c.balanceXof)} détenus`)
          .join(' · '),
        icon: ShieldAlert,
        onClick: () => {
          onNavigate('logistics', 'CASH');
          setOpen(false);
        },
      });
    }

    if (cash && cash.totals.staleCount > 0) {
      const stale = cash.couriers.filter((c) => c.isStale);
      list.push({
        id: 'cash-stale',
        severity: 'warning',
        title: `${cash.totals.staleCount} caisse(s) livreur > ${cash.staleAfterHours} h`,
        detail: stale
          .map((c) => `${c.courierName} : ${formatXOF(c.balanceXof)} depuis ${Math.round(c.heldHours ?? 0)} h`)
          .join(' · '),
        icon: Clock,
        onClick: () => {
          onNavigate('logistics', 'CASH');
          setOpen(false);
        },
      });
    }

    if (data.metrics.pendingCodXof > 0) {
      list.push({
        id: 'pending-cod',
        severity: 'info',
        title: `COD à encaisser : ${formatXOF(data.metrics.pendingCodXof)}`,
        detail: 'Suivre les encaissements et reversements livreurs.',
        icon: Wallet,
        onClick: () => {
          onNavigate('finance');
          setOpen(false);
        },
      });
    }

    return list;
  }, [data, onNavigate]);

  const hasCritical = alerts.some((a) => a.severity === 'critical');

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative p-2 rounded-md border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50"
        aria-label="Alertes opérationnelles"
        title="Alertes opérationnelles"
      >
        <Bell className="w-4 h-4" />
        {alerts.length > 0 && (
          <span
            className={`absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-mono font-semibold text-white flex items-center justify-center ${
              hasCritical ? 'bg-red-600' : 'bg-amber-600'
            }`}
          >
            {alerts.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-lg shadow-xl z-40 overflow-hidden animate-panel-in">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
              Alertes opérationnelles ({alerts.length})
            </h3>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Fermer
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {alerts.length === 0 ? (
              <p className="px-4 py-6 text-xs text-center text-slate-500">
                Aucune alerte active. Toutes les opérations sont à jour.
              </p>
            ) : (
              alerts.map((alert) => {
                const Icon = alert.icon;
                const tone =
                  alert.severity === 'critical'
                    ? 'text-red-700'
                    : alert.severity === 'warning'
                      ? 'text-amber-700'
                      : 'text-teal-700';
                return (
                  <button
                    key={alert.id}
                    type="button"
                    onClick={alert.onClick}
                    className="w-full px-4 py-3 flex items-start gap-3 text-left hover:bg-slate-50 transition-colors"
                  >
                    <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${tone}`} />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-slate-900">{alert.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5 leading-snug">{alert.detail}</p>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 mt-0.5 shrink-0" />
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
