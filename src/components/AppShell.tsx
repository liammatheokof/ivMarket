import { useEffect, useState, type ReactNode } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  LayoutDashboard,
  Store,
  Package,
  ShoppingCart,
  Truck,
  Wallet,
  Settings,
  Menu,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  ExternalLink,
  Search,
  LayoutTemplate,
} from 'lucide-react';
import { ROLE_LABELS } from '../../shared/types.ts';
import type { AuthUser, BootstrapPayload } from '../lib/api.ts';
import { CommandPalette } from './CommandPalette.tsx';
import { AlertsPopover } from './AlertsPopover.tsx';
import { buttonHover, buttonTap, navItemHover } from '../lib/animations.ts';

export type NavKey =
  | 'dashboard'
  | 'suppliers'
  | 'catalog'
  | 'orders'
  | 'logistics'
  | 'finance'
  | 'cms'
  | 'settings';

const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
  { key: 'suppliers', label: 'Fournisseurs', icon: Store },
  { key: 'catalog', label: 'Catalogue & stocks', icon: Package },
  { key: 'orders', label: 'Commandes', icon: ShoppingCart },
  { key: 'logistics', label: 'Logistique', icon: Truck },
  { key: 'finance', label: 'Comptabilité FCFA', icon: Wallet },
  { key: 'cms', label: 'CMS Boutique', icon: LayoutTemplate },
  { key: 'settings', label: 'Paramètres & audit', icon: Settings },
];

export function AppShell({
  activeNav,
  onNavigate,
  user,
  onLogout,
  onOpenStorefront,
  data,
  children,
}: {
  activeNav: NavKey;
  onNavigate: (tab: NavKey, filterHint?: string) => void;
  user: AuthUser;
  onLogout: () => void;
  onOpenStorefront: () => void;
  data: BootstrapPayload | null;
  children: ReactNode;
}) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const activeNavLabel = NAV_ITEMS.find((i) => i.key === activeNav)?.label || '';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleNav = (key: NavKey, hint?: string) => {
    onNavigate(key, hint);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex bg-[#F6F7F8] text-[#0F172A]">
      <aside
        className={`hidden md:flex flex-col bg-[#0F172A] text-slate-200 border-r border-slate-800 shadow-[6px_0_32px_-8px_rgba(15,23,42,0.45)] z-20 shrink-0 transition-[width] duration-200 ${sidebarCollapsed ? 'w-16' : 'w-60'
          }`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800">
          {!sidebarCollapsed && (
            <span className="font-display font-bold text-base tracking-tight text-white whitespace-nowrap">
              BabiSource
            </span>
          )}
          <motion.button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            className="p-1.5 rounded text-slate-400 hover:text-white"
            aria-label={sidebarCollapsed ? 'Déplier le menu' : 'Réduire le menu'}
            whileHover={{ scale: 1.1, backgroundColor: 'rgba(30, 41, 59, 1)' }}
            whileTap={{ scale: 0.95 }}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </motion.button>
        </div>

        <nav className="flex-1 py-4 px-2 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            const badgeCount =
              item.key === 'orders' && data
                ? data.metrics.subOrdersAwaitingAttribution + data.metrics.subOrdersRejectedNeedingFailover
                : item.key === 'catalog' && data
                  ? data.metrics.staleOffersCount
                  : 0;
            return (
              <motion.button
                key={item.key}
                type="button"
                onClick={() => handleNav(item.key)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap transition-shadow ${active
                    ? 'bg-teal-700/30 text-white border border-teal-500/40 shadow-[0_8px_22px_-8px_rgba(20,184,166,0.55)]'
                    : 'text-slate-400 hover:text-white border border-transparent'
                  }`}
                title={sidebarCollapsed ? item.label : undefined}
                whileHover={!active ? navItemHover : { scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="flex-1 text-left truncate">{item.label}</span>}
                {!sidebarCollapsed && badgeCount > 0 && (
                  <span className="font-mono text-xs text-amber-300 font-semibold">{badgeCount}</span>
                )}
              </motion.button>
            );
          })}
        </nav>

        <div className="px-3 py-3 border-t border-slate-800 space-y-2">
          {!sidebarCollapsed && (
            <div className="px-1 text-xs text-slate-400">
              <p className="text-slate-200 font-medium truncate">{user.displayName}</p>
              <p className="mt-0.5 truncate">{ROLE_LABELS[user.effectiveRole]}</p>
            </div>
          )}
          <motion.button
            type="button"
            onClick={onOpenStorefront}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs text-slate-300 hover:text-white"
            title="Voir la boutique publique"
            whileHover={{ backgroundColor: 'rgba(30, 41, 59, 1)', x: 2 }}
            whileTap={{ scale: 0.98 }}
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Boutique publique</span>}
          </motion.button>
          <motion.button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-xs text-slate-300 hover:text-white"
            title="Se déconnecter"
            whileHover={{ backgroundColor: 'rgba(30, 41, 59, 1)', x: 2 }}
            whileTap={{ scale: 0.98 }}
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>Déconnexion</span>}
          </motion.button>
        </div>
      </aside>

      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            className="fixed inset-0 z-50 md:hidden flex bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <motion.aside
              className="w-64 bg-[#0F172A] text-slate-200 h-full flex flex-col"
              onClick={(e) => e.stopPropagation()}
              initial={{ x: -280 }}
              animate={{ x: 0 }}
              exit={{ x: -280 }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            >
              <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800">
                <span className="font-display font-bold text-base text-white">BabiSource</span>
                <motion.button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-white"
                  aria-label="Fermer le menu"
                  whileHover={{ scale: 1.1 }}
                  whileTap={{ scale: 0.9 }}
                >
                  <X className="w-4 h-4" />
                </motion.button>
              </div>
              <nav className="flex-1 py-4 px-2 space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.key;
                  return (
                    <motion.button
                      key={item.key}
                      type="button"
                      onClick={() => handleNav(item.key)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium ${active ? 'bg-teal-700/20 text-white' : 'text-slate-400 hover:text-white'
                        }`}
                      whileHover={!active ? navItemHover : undefined}
                      whileTap={{ scale: 0.98 }}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </motion.button>
                  );
                })}
              </nav>
              <div className="p-3 border-t border-slate-800">
                <motion.button
                  type="button"
                  onClick={onLogout}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs text-slate-300 hover:text-white"
                  whileHover={{ backgroundColor: 'rgba(30, 41, 59, 1)' }}
                  whileTap={{ scale: 0.98 }}
                >
                  <LogOut className="w-4 h-4" />
                  <span>Déconnexion</span>
                </motion.button>
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white/95 backdrop-blur-sm border-b border-slate-300/80 shadow-[0_6px_24px_-10px_rgba(15,23,42,0.16)] sticky top-0 z-10 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <motion.button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 rounded text-slate-600 hover:bg-slate-100"
              aria-label="Ouvrir le menu"
              whileHover={{ scale: 1.1, backgroundColor: 'rgba(248, 250, 252, 1)' }}
              whileTap={{ scale: 0.9 }}
            >
              <Menu className="w-5 h-5" />
            </motion.button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 whitespace-nowrap hidden sm:inline">Back-office</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-medium text-slate-900 truncate whitespace-nowrap">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <motion.button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-300/90 bg-slate-50 hover:bg-white hover:border-teal-400/70 text-xs text-slate-600 shadow-[0_4px_12px_-6px_rgba(15,23,42,0.18)] transition-colors"
              aria-label="Recherche globale (Cmd+K)"
              title="Recherche globale (Cmd/Ctrl + K)"
              whileHover={{ scale: 1.04, y: -1, boxShadow: '0 12px 26px -8px rgba(15, 23, 42, 0.24)' }}
              whileTap={buttonTap}
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Rechercher...</span>
              <kbd className="hidden md:inline-block px-1 py-0.5 text-[10px] font-mono text-slate-500 bg-white border border-slate-200 rounded">
                ⌘K
              </kbd>
            </motion.button>
            <AlertsPopover data={data} onNavigate={handleNav} />
            <span className="hidden xl:inline text-xs text-slate-500 whitespace-nowrap">
              {user.email} · <strong className="text-slate-800">{ROLE_LABELS[user.effectiveRole]}</strong>
            </span>
            <motion.button
              type="button"
              onClick={() => handleNav('orders', 'PENDING')}
              className="hidden sm:inline-flex px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium whitespace-nowrap shrink-0 border border-slate-800 shadow-[0_8px_20px_-6px_rgba(15,23,42,0.45)]"
              whileHover={buttonHover}
              whileTap={buttonTap}
            >
              File de commandes
            </motion.button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        data={data}
        onNavigate={handleNav}
      />
    </div>
  );
}