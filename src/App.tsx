import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { MotionConfig, motion, AnimatePresence } from 'motion/react';
import {
  api,
  setApiToken,
  setUnauthorizedHandler,
  type AuthStatus,
  type AuthUser,
  type BootstrapPayload,
} from './lib/api.ts';
import { AppShell, type NavKey } from './components/AppShell.tsx';
import { ToastStack, type ToastMessage } from './components/Toast.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
// Code-splitting : chaque surface/vue est chargée à la demande, pour que
// la boutique publique ne télécharge pas le back-office (et inversement),
// et que recharts (Dashboard) ou les vues portails ne pèsent pas sur l'entrée.
const MarketplaceView = lazy(() =>
  import('./views/MarketplaceView.tsx').then((m) => ({ default: m.MarketplaceView }))
);
const DashboardView = lazy(() =>
  import('./views/DashboardView.tsx').then((m) => ({ default: m.DashboardView }))
);
const SuppliersView = lazy(() =>
  import('./views/SuppliersView.tsx').then((m) => ({ default: m.SuppliersView }))
);
const CatalogView = lazy(() =>
  import('./views/CatalogView.tsx').then((m) => ({ default: m.CatalogView }))
);
const OrdersView = lazy(() => import('./views/OrdersView.tsx').then((m) => ({ default: m.OrdersView })));
const LogisticsView = lazy(() =>
  import('./views/LogisticsView.tsx').then((m) => ({ default: m.LogisticsView }))
);
const FinanceView = lazy(() =>
  import('./views/FinanceView.tsx').then((m) => ({ default: m.FinanceView }))
);
const SettingsView = lazy(() =>
  import('./views/SettingsView.tsx').then((m) => ({ default: m.SettingsView }))
);
const CmsView = lazy(() =>
  import('./views/CmsView.tsx').then((m) => ({ default: m.CmsView }))
);
const SupplierPortalView = lazy(() =>
  import('./views/SupplierPortalView.tsx').then((m) => ({ default: m.SupplierPortalView }))
);
const CourierPortalView = lazy(() =>
  import('./views/CourierPortalView.tsx').then((m) => ({ default: m.CourierPortalView }))
);
// AuthGate (+ client Supabase) seulement sur l'espace admin : les visiteurs
// de la boutique ne téléchargent pas @supabase/supabase-js.
const AuthGate = lazy(() =>
  import('./components/AuthGate.tsx').then((m) => ({ default: m.AuthGate }))
);

function LoadingFallback({ label = 'Chargement…' }: { label?: string }) {
  return (
    <div role="status" className="min-h-[40vh] flex items-center justify-center p-4">
      <p className="text-sm text-slate-500">{label}</p>
    </div>
  );
}

type AppSurface = 'storefront' | 'admin';

function readInitialSurface(): AppSurface {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return path === '/webmaster' ||
    path.startsWith('/webmaster/') ||
    path === '/fournisseur' ||
    path.startsWith('/fournisseur/') ||
    path === '/livreur' ||
    path.startsWith('/livreur/')
    ? 'admin'
    : 'storefront';
}

export default function App() {
  const [surface, setSurface] = useState<AppSurface>(readInitialSurface);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [bootingAuth, setBootingAuth] = useState(false);

  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard');
  const [orderFilterHint, setOrderFilterHint] = useState<string>('ALL');
  const [catalogSubHint, setCatalogSubHint] = useState<'PRODUCTS' | 'STOCKS' | 'CATEGORIES'>('PRODUCTS');
  const [logisticsSubHint, setLogisticsSubHint] = useState<string>('RUNS');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const switchSurface = useCallback((next: AppSurface) => {
    setSurface(next);
    const targetPath = next === 'admin' ? '/webmaster' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = () => setSurface(readInitialSurface());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api.authLogout();
    } catch {
      // session already expired
    }
    const { supabaseBrowser } = await import('./lib/supabase.ts');
    if (supabaseBrowser) {
      await supabaseBrowser.auth.signOut().catch(() => {});
    }
    setApiToken(null);
    setUser(null);
    setData(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setApiToken(null);
      setUser(null);
      setData(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Vérifie le statut d'authentification uniquement quand l'utilisateur accède à l'espace Admin
  useEffect(() => {
    if (surface !== 'admin' || authStatus) return;
    let active = true;
    setBootingAuth(true);
    (async () => {
      try {
        const status = await api.authStatus();
        if (!active) return;
        setAuthStatus(status);
        const { supabaseBrowser } = status.supabaseAuthReady
          ? await import('./lib/supabase.ts')
          : { supabaseBrowser: null };
        if (status.supabaseAuthReady && supabaseBrowser) {
          const { data: sessionData } = await supabaseBrowser.auth.getSession();
          const token = sessionData.session?.access_token;
          if (token) {
            setApiToken(token);
            try {
              const me = await api.authMe();
              if (active && me.authenticated) setUser(me.user);
            } catch {
              setApiToken(null);
            }
          }
        }
      } catch (err) {
        if (active) setError((err as Error).message || 'Impossible de vérifier le service d’authentification.');
      } finally {
        if (active) setBootingAuth(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [surface, authStatus]);

  const isPortalRole = user?.effectiveRole === 'SUPPLIER' || user?.effectiveRole === 'COURIER';

  const loadData = useCallback(async () => {
    if (!user || surface !== 'admin' || isPortalRole) return;
    setLoading(true);
    try {
      setError(null);
      const payload = await api.bootstrap();
      setData(payload);
      if (payload.currentUser) setUser(payload.currentUser);
    } catch (err) {
      setError((err as Error).message || 'Impossible de charger les données opérationnelles.');
    } finally {
      setLoading(false);
    }
  }, [user, surface, isPortalRole]);

  useEffect(() => {
    if (surface === 'admin' && user && !isPortalRole) {
      loadData();
    }
  }, [surface, user, isPortalRole, loadData]);

  const handleNavigate = (tab: NavKey, filterHint?: string) => {
    if (tab === 'orders') setOrderFilterHint(filterHint || 'ALL');
    if (tab === 'catalog') setCatalogSubHint(filterHint === 'STOCKS' ? 'STOCKS' : 'PRODUCTS');
    if (tab === 'logistics' && filterHint) setLogisticsSubHint(filterHint);
    setActiveNav(tab);
  };

  if (surface === 'storefront') {
    return (
      <MotionConfig reducedMotion="user">
        <ErrorBoundary label="Boutique publique">
          <Suspense fallback={<LoadingFallback label="Ouverture de la boutique…" />}>
            <MarketplaceView />
          </Suspense>
        </ErrorBoundary>
      </MotionConfig>
    );
  }

  if (bootingAuth) {
    // On the admin surface (/webmaster) without auth: show AuthGate instead of loading message
    if (surface === 'admin' && !user) {
      return (
        <MotionConfig reducedMotion="user">
          <div className="relative">
            <AuthGate status={{ supabaseAuthReady: false, localAdminConfigured: false, needsInitialSetup: true, envPasscodeActive: false, localAdminEmailHint: '' } as any} onAuthenticated={(authUser) => setUser(authUser)} />
          </div>
        </MotionConfig>
      );
    }
    return (
      <div className="min-h-screen bg-[#F6F7F8] flex items-center justify-center p-4">
        <p className="text-sm text-slate-500">Vérification de la session sécurisée...</p>
      </div>
    );
  }

  // Show AuthGate as fallback when on admin surface without user and without authStatus check
  if (surface === 'admin' && !user && !authStatus) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="relative">
          <AuthGate status={{ supabaseAuthReady: false, localAdminConfigured: false, needsInitialSetup: true, envPasscodeActive: false, localAdminEmailHint: '' } as any} onAuthenticated={(authUser) => setUser(authUser)} />
        </div>
      </MotionConfig>
    );
  }

  if (!user && authStatus) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="relative">
          <button
            type="button"
            onClick={() => switchSurface('storefront')}
            className="fixed top-4 left-4 z-50 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ← Boutique publique
          </button>
          <Suspense fallback={<LoadingFallback label="Chargement de la connexion…" />}>
            <AuthGate status={authStatus} onAuthenticated={(authUser) => setUser(authUser)} />
          </Suspense>
        </div>
      </MotionConfig>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F6F7F8] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-lg p-6 space-y-3">
          <p className="text-sm font-semibold text-red-700">Service d’authentification indisponible</p>
          <p className="text-xs text-slate-600">{error || 'Veuillez recharger la page.'}</p>
        </div>
      </div>
    );
  }

  if (user.effectiveRole === 'SUPPLIER') {
    return (
      <MotionConfig reducedMotion="user">
        <ErrorBoundary label="Portail fournisseur">
          <Suspense fallback={<LoadingFallback label="Ouverture de votre espace fournisseur…" />}>
            <SupplierPortalView user={user} onLogout={handleLogout} notify={notify} />
          </Suspense>
        </ErrorBoundary>
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </MotionConfig>
    );
  }

  if (user.effectiveRole === 'COURIER') {
    return (
      <MotionConfig reducedMotion="user">
        <ErrorBoundary label="Portail livreur">
          <Suspense fallback={<LoadingFallback label="Ouverture de votre espace livreur…" />}>
            <CourierPortalView user={user} onLogout={handleLogout} notify={notify} />
          </Suspense>
        </ErrorBoundary>
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <AppShell
        activeNav={activeNav}
        onNavigate={handleNavigate}
        user={user}
        onLogout={handleLogout}
        onOpenStorefront={() => switchSurface('storefront')}
        data={data}
      >
        {loading && !data && (
          <div className="space-y-4">
            <div className="h-8 w-64 bg-slate-200 rounded animate-pulse" />
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
              ))}
            </div>
            <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
          </div>
        )}

        {error && (
          <div className="p-6 bg-white border border-red-200 rounded-lg space-y-3">
            <p className="text-sm font-semibold text-red-700">Erreur de chargement des données</p>
            <p className="text-xs text-slate-600">{error}</p>
            <button
              type="button"
              onClick={loadData}
              className="px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              Réessayer
            </button>
          </div>
        )}

        {data && !error && (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeNav}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
            >
              <ErrorBoundary label="Vue back-office">
                <Suspense fallback={<LoadingFallback />}>
                  {activeNav === 'dashboard' && (
                  <DashboardView data={data} onNavigate={handleNavigate} onRefresh={loadData} notify={notify} />
                )}
                {activeNav === 'suppliers' && <SuppliersView data={data} onRefresh={loadData} notify={notify} />}
                {activeNav === 'catalog' && (
                  <CatalogView data={data} onRefresh={loadData} notify={notify} initialSubTab={catalogSubHint} />
                )}
                {activeNav === 'orders' && (
                  <OrdersView data={data} onRefresh={loadData} notify={notify} initialFilter={orderFilterHint} />
                )}
                {activeNav === 'logistics' && (
                  <LogisticsView data={data} onRefresh={loadData} notify={notify} initialSubTab={logisticsSubHint} />
                )}
                {activeNav === 'finance' && <FinanceView data={data} onRefresh={loadData} notify={notify} />}
                {activeNav === 'cms' && (
                  <CmsView
                    data={data}
                    onRefresh={loadData}
                    onOpenStorefront={() => switchSurface('storefront')}
                    notify={notify}
                  />
                )}
                {activeNav === 'settings' && <SettingsView data={data} onRefresh={loadData} notify={notify} />}
              </Suspense>
              </ErrorBoundary>
            </motion.div>
          </AnimatePresence>
        )}
      </AppShell>

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </MotionConfig>
  );
}
