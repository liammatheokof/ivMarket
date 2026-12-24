import { useEffect, useRef, useState } from 'react';
import { Bell, Moon, ShoppingBag, Sun, User } from 'lucide-react';
import type { MarketplaceCmsConfig } from '../../../shared/types.ts';
import { CustomerAvatar } from './CustomerAvatar.tsx';

export type StorefrontRoute =
  | 'home'
  | 'catalog'
  | 'product'
  | 'checkout'
  | 'track'
  | 'login'
  | 'register'
  | 'account';

export function MarketplaceHeader({
  platformName,
  activeRoute,
  cartCount,
  cartPulseKey = 0,
  customerName,
  customerAvatarUrl = null,
  unreadNotifications = 0,
  darkMode = false,
  cmsAnnouncementBar,
  cmsNavigation,
  onToggleDarkMode,
  onNavigate,
  onOpenNotifications,
  onOpenCart,
}: {
  platformName: string;
  activeRoute: StorefrontRoute;
  cartCount: number;
  cartPulseKey?: number;
  customerName: string | null;
  customerAvatarUrl?: string | null;
  unreadNotifications?: number;
  darkMode?: boolean;
  cmsAnnouncementBar?: MarketplaceCmsConfig['announcementBar'];
  cmsNavigation?: MarketplaceCmsConfig['navigation'];
  onToggleDarkMode?: () => void;
  onNavigate: (route: StorefrontRoute) => void;
  onOpenNotifications?: () => void;
  onOpenCart: () => void;
}) {
  const isAuthActive =
    activeRoute === 'login' || activeRoute === 'register' || activeRoute === 'account';

  const [cartAnimId, setCartAnimId] = useState(0);
  const [cartPulsing, setCartPulsing] = useState(false);
  const prevCartCountRef = useRef(cartCount);
  const prevPulseKeyRef = useRef(cartPulseKey);
  const pulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const pulseKeyChanged = cartPulseKey > prevPulseKeyRef.current;
    const countIncreased = cartCount > prevCartCountRef.current;

    prevPulseKeyRef.current = cartPulseKey;
    prevCartCountRef.current = cartCount;

    if (!pulseKeyChanged && !countIncreased) return;

    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
      pulseTimerRef.current = null;
    }

    setCartPulsing(false);
    const rafId = window.requestAnimationFrame(() => {
      setCartAnimId((n) => n + 1);
      setCartPulsing(true);
      pulseTimerRef.current = window.setTimeout(() => {
        setCartPulsing(false);
        pulseTimerRef.current = null;
      }, 560);
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [cartCount, cartPulseKey]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  const navTabs = (cmsNavigation?.tabs || [
    { id: 'home' as const, label: 'Accueil', visible: true },
    { id: 'catalog' as const, label: 'Catalogue', visible: true },
    { id: 'track' as const, label: 'Suivi', visible: true },
    { id: 'account' as const, label: 'Mon compte', visible: true },
  ]).filter((t) => t.visible);

  const showDarkToggle = Boolean(onToggleDarkMode && (cmsNavigation?.showDarkModeToggle ?? true));

  const renderTabButton = (tab: (typeof navTabs)[number], mobile = false) => {
    const isActive =
      tab.id === 'home'
        ? activeRoute === 'home'
        : tab.id === 'catalog'
          ? activeRoute === 'catalog' || activeRoute === 'product'
          : tab.id === 'track'
            ? activeRoute === 'track'
            : isAuthActive;

    const handleClick = () => {
      if (tab.id === 'account') onNavigate(customerName ? 'account' : 'login');
      else onNavigate(tab.id);
    };

    const label = tab.id === 'account' ? (customerName ? tab.label : 'Connexion') : tab.label;

    if (mobile) {
      return (
        <button
          key={tab.id}
          type="button"
          onClick={handleClick}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            isActive ? 'text-slate-900 dark:text-neutral-100 font-semibold' : ''
          }`}
        >
          {tab.id === 'account' && customerName && (
            <CustomerAvatar fullName={customerName} avatarDataUrl={customerAvatarUrl} size="xs" />
          )}
          <span>{label}</span>
        </button>
      );
    }

    return (
      <button
        key={tab.id}
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
          isActive
            ? 'text-slate-900 dark:text-neutral-100 underline underline-offset-8 decoration-slate-900 dark:decoration-teal-400'
            : 'hover:text-slate-900 dark:hover:text-neutral-100'
        }`}
      >
        {tab.id === 'account' &&
          (customerName ? (
            <CustomerAvatar fullName={customerName} avatarDataUrl={customerAvatarUrl} size="xs" />
          ) : (
            <User className="w-3.5 h-3.5 shrink-0" />
          ))}
        <span>{label}</span>
      </button>
    );
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-sm border-b border-slate-200/80 dark:border-neutral-800 transition-colors">
      {cmsAnnouncementBar?.enabled && cmsAnnouncementBar.text && (
        <div className="bg-slate-900 dark:bg-teal-950 text-white text-[11px] sm:text-xs px-4 py-1.5 flex flex-wrap items-center justify-center gap-2 text-center">
          <span>{cmsAnnouncementBar.text}</span>
          {cmsAnnouncementBar.ctaLabel && (
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  cmsAnnouncementBar.ctaTarget === 'account'
                    ? customerName
                      ? 'account'
                      : 'login'
                    : cmsAnnouncementBar.ctaTarget
                )
              }
              className="underline underline-offset-2 text-teal-300 hover:text-teal-200 font-semibold whitespace-nowrap"
            >
              {cmsAnnouncementBar.ctaLabel}
            </button>
          )}
        </div>
      )}

      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
        {/* Zone 1 : Marque (+ sous-titre optionnel CMS) */}
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex flex-col items-start text-left whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
        >
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-neutral-100 leading-none">
            {platformName || 'BabiSource'}
          </span>
          {cmsNavigation?.brandTagline && (
            <span className="text-[10px] font-medium text-slate-500 dark:text-neutral-400 tracking-wide mt-0.5 leading-none">
              {cmsNavigation.brandTagline}
            </span>
          )}
        </button>

        {/* Zone 2 : Onglets dynamiques depuis le CMS */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-neutral-400">
          {navTabs.map((tab) => renderTabButton(tab, false))}
        </nav>

        {/* Zone 3 : Thème + Notifications client (si connecté) + Panier */}
        <div className="flex items-center gap-2 shrink-0">
          {showDarkToggle && (
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex items-center justify-center w-9 h-9 rounded-md border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
              aria-label={darkMode ? 'Activer le mode clair' : 'Activer le mode sombre'}
              title={darkMode ? 'Mode clair' : 'Mode sombre'}
            >
              {darkMode ? (
                <Sun className="w-4 h-4 text-amber-400 shrink-0" />
              ) : (
                <Moon className="w-4 h-4 shrink-0" />
              )}
            </button>
          )}
          {customerName && onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              className="relative inline-flex items-center justify-center w-9 h-9 rounded-md border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800 hover:text-slate-900 dark:hover:text-white transition-colors shrink-0"
              aria-label={
                unreadNotifications > 0
                  ? `Notifications (${unreadNotifications} non lue${unreadNotifications > 1 ? 's' : ''})`
                  : 'Notifications'
              }
            >
              <Bell className="w-4 h-4 shrink-0" />
              {unreadNotifications > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-teal-700 text-white text-[10px] font-mono font-tabular font-semibold inline-flex items-center justify-center border border-white dark:border-neutral-950">
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenCart}
            className={`relative inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-500 transition-colors whitespace-nowrap shrink-0 will-change-transform ${
              cartPulsing ? 'animate-cart-bounce' : ''
            }`}
            aria-label={`Ouvrir le panier (${cartCount} article${cartCount > 1 ? 's' : ''})`}
          >
            <ShoppingBag
              key={`bag-${cartAnimId}`}
              className={`w-3.5 h-3.5 shrink-0 ${cartPulsing ? 'animate-cart-icon' : ''}`}
            />
            <span>Panier</span>
            <span
              key={`badge-${cartAnimId}`}
              aria-live="polite"
              className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full font-mono font-tabular text-[11px] font-semibold leading-none transition-colors ${
                cartCount > 0
                  ? 'bg-teal-400 text-slate-950 dark:bg-white dark:text-slate-900'
                  : 'bg-white/15 text-white/85 dark:bg-slate-950/25 dark:text-white/90'
              } ${cartPulsing ? 'animate-cart-badge-pop' : ''}`}
            >
              {cartCount}
            </span>
          </button>
        </div>
      </div>

      {/* Navigation mobile compacte */}
      <nav className="md:hidden border-t border-slate-100 dark:border-neutral-800 px-4 h-10 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-neutral-400 overflow-x-auto gap-4">
        {navTabs.map((tab) => renderTabButton(tab, true))}
      </nav>
    </header>
  );
}
