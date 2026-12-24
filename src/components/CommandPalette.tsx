import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Store,
  Package,
  ShoppingCart,
  Wallet,
  Truck,
  LayoutDashboard,
  Settings,
  CornerDownLeft,
} from 'lucide-react';
import { formatXOF, ORDER_STATUS_LABELS } from '../../shared/types.ts';
import type { BootstrapPayload } from '../lib/api.ts';
import type { NavKey } from './AppShell.tsx';

interface PaletteItem {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  icon: typeof Search;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  data,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  data: BootstrapPayload | null;
  onNavigate: (tab: NavKey, filterHint?: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const results: PaletteItem[] = [];

    const navShortcuts: Array<{ key: NavKey; hint?: string; title: string; subtitle: string; icon: typeof Search }> = [
      { key: 'dashboard', title: 'Tableau de bord', subtitle: 'KPI financiers et alertes', icon: LayoutDashboard },
      { key: 'suppliers', title: 'Fournisseurs', subtitle: 'CRM Manuel / WhatsApp / Portail', icon: Store },
      { key: 'catalog', title: 'Catalogue & produits', subtitle: 'Fiches centralisées et offres', icon: Package },
      { key: 'catalog', hint: 'STOCKS', title: 'Stocks à confirmer', subtitle: 'Vérifier les disponibilités obsolètes', icon: Package },
      { key: 'orders', title: 'Commandes', subtitle: 'File opérationnelle et attributions', icon: ShoppingCart },
      { key: 'logistics', title: 'Logistique Abidjan', subtitle: 'Livreurs et zones de livraison', icon: Truck },
      { key: 'finance', title: 'Comptabilité FCFA', subtitle: 'Encaissements COD, règlements, grand livre', icon: Wallet },
      { key: 'settings', title: 'Paramètres, utilisateurs & audit', subtitle: 'Rôles RBAC et journaux', icon: Settings },
    ];

    for (const n of navShortcuts) {
      if (!q || `${n.title} ${n.subtitle}`.toLowerCase().includes(q)) {
        results.push({
          id: `nav-${n.key}-${n.hint || 'main'}`,
          group: 'Navigation',
          title: n.title,
          subtitle: n.subtitle,
          icon: n.icon,
          onSelect: () => {
            onNavigate(n.key, n.hint);
            onClose();
          },
        });
      }
    }

    if (data && q.length >= 1) {
      for (const s of data.suppliers) {
        const hay = `${s.businessName} ${s.code} ${s.managerName} ${s.phonePrimary} ${s.commune}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            id: `sup-${s.id}`,
            group: 'Fournisseurs',
            title: `${s.businessName} (${s.code})`,
            subtitle: `${s.commune} · ${s.phonePrimary} · ${s.operatingMode}`,
            icon: Store,
            onSelect: () => {
              onNavigate('suppliers');
              onClose();
            },
          });
        }
      }

      for (const p of data.products) {
        const hay = `${p.name} ${p.sku} ${p.brand}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            id: `prod-${p.id}`,
            group: 'Produits',
            title: `${p.name} (${p.sku})`,
            subtitle: `${p.brand} · ${formatXOF(p.publicPriceXof)} · ${p.publicationStatus}`,
            icon: Package,
            onSelect: () => {
              onNavigate('catalog');
              onClose();
            },
          });
        }
      }

      for (const o of data.orders) {
        const hay = `${o.reference} ${o.customerName} ${o.customerPhone} ${o.commune}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            id: `ord-${o.id}`,
            group: 'Commandes',
            title: `${o.reference} — ${o.customerName}`,
            subtitle: `${o.commune} · ${o.customerPhone} · ${formatXOF(o.totalCustomerXof)} · ${ORDER_STATUS_LABELS[o.overallStatus]}`,
            icon: ShoppingCart,
            onSelect: () => {
              onNavigate('orders', o.overallStatus);
              onClose();
            },
          });
        }
      }

      for (const pay of data.payments) {
        const hay = `${pay.reference} ${pay.orderReference} ${pay.receivedBy ?? ''} ${pay.method}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            id: `pay-${pay.id}`,
            group: 'Paiements',
            title: `${pay.reference} (${pay.orderReference})`,
            subtitle: `${pay.method} · Attendu ${formatXOF(pay.expectedAmountXof)} · ${pay.status}`,
            icon: Wallet,
            onSelect: () => {
              onNavigate('finance');
              onClose();
            },
          });
        }
      }

      for (const c of data.couriers) {
        const hay = `${c.name} ${c.phone} ${c.communes.join(' ')}`.toLowerCase();
        if (hay.includes(q)) {
          results.push({
            id: `cou-${c.id}`,
            group: 'Livreurs',
            title: c.name,
            subtitle: `${c.phone} · ${c.vehicle} · ${c.communes.slice(0, 3).join(', ')}`,
            icon: Truck,
            onSelect: () => {
              onNavigate('logistics');
              onClose();
            },
          });
        }
      }
    }

    return results.slice(0, 20);
  }, [query, data, onNavigate, onClose]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [items.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[selectedIndex]) {
        e.preventDefault();
        items[selectedIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, items, selectedIndex, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden animate-panel-in"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Recherche globale back-office"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher fournisseur, produit, SKU, commande, téléphone, paiement..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 outline-none bg-transparent"
          />
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-slate-500 border border-slate-200 rounded bg-slate-50">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto divide-y divide-slate-100">
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500">
              Aucun résultat pour « {query} ».
            </p>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={item.onSelect}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors ${
                    active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-700' : 'text-slate-400'}`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">{item.title}</p>
                    <p className="text-xs text-slate-500 truncate">{item.subtitle}</p>
                  </div>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap hidden sm:inline">
                    {item.group}
                  </span>
                  {active && <CornerDownLeft className="w-3.5 h-3.5 text-teal-700 shrink-0" />}
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
          <span>↑↓ pour naviguer · Entrée pour ouvrir</span>
          <span className="font-mono">Cmd/Ctrl + K</span>
        </div>
      </div>
    </div>
  );
}
