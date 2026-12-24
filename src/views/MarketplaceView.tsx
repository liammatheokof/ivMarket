import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { mergeMarketplaceCms, type CmsRouteTarget, type CmsSectionKey } from '../../shared/types.ts';
import {
  setCustomerToken,
  setCustomerUnauthorizedHandler,
  storefrontApi,
  type CartItem,
  type StorefrontCartQuote,
  type StorefrontCatalogPayload,
  type StorefrontCustomer,
  type StorefrontProduct,
} from '../lib/storefrontApi.ts';
import { MarketplaceHeader, type StorefrontRoute } from '../components/marketplace/MarketplaceHeader.tsx';
import { NotFoundView } from '../components/ErrorBoundary.tsx';
import { ProductCard } from '../components/marketplace/ProductCard.tsx';
import { StorefrontFooter } from '../components/marketplace/StorefrontFooter.tsx';
import type { CatalogSort } from '../components/marketplace/StorefrontCatalogView.tsx';
import { HomeCategoriesSection } from '../components/marketplace/HomeCategoriesSection.tsx';
import { HomeCollectionsSection } from '../components/marketplace/HomeCollectionsSection.tsx';
import { HomeFeaturesSection } from '../components/marketplace/HomeFeaturesSection.tsx';
import { HomeArrivalsSection } from '../components/marketplace/HomeArrivalsSection.tsx';
import { MarketplaceHero } from '../components/marketplace/MarketplaceHero.tsx';
import { NewsletterSection } from '../components/marketplace/NewsletterSection.tsx';
import type { AccountTab } from '../components/marketplace/CustomerAccountView.tsx';
import { ToastStack, type ToastMessage } from '../components/Toast.tsx';

// Sous-vues boutique chargées à la demande : l'accueil (première impression)
// ne télécharge ni le tunnel de commande, ni l'espace compte, ni le panier.
const StorefrontCatalogView = lazy(() =>
  import('../components/marketplace/StorefrontCatalogView.tsx').then((m) => ({ default: m.StorefrontCatalogView }))
);
const ProductDetailView = lazy(() =>
  import('../components/marketplace/ProductDetailView.tsx').then((m) => ({ default: m.ProductDetailView }))
);
const CartDrawer = lazy(() =>
  import('../components/marketplace/CartDrawer.tsx').then((m) => ({ default: m.CartDrawer }))
);
const CheckoutView = lazy(() =>
  import('../components/marketplace/CheckoutView.tsx').then((m) => ({ default: m.CheckoutView }))
);
const OrderTrackingView = lazy(() =>
  import('../components/marketplace/OrderTrackingView.tsx').then((m) => ({ default: m.OrderTrackingView }))
);
const CustomerAuthView = lazy(() =>
  import('../components/marketplace/CustomerAuthView.tsx').then((m) => ({ default: m.CustomerAuthView }))
);
const CustomerAccountView = lazy(() =>
  import('../components/marketplace/CustomerAccountView.tsx').then((m) => ({ default: m.CustomerAccountView }))
);

function RouteFallback({ label = 'Chargement…' }: { label?: string }) {
  return (
    <div role="status" className="py-16 flex items-center justify-center">
      <p className="text-sm text-slate-500">{label}</p>
    </div>
  );
}

const CART_STORAGE_KEY = 'babisource_cart_v1';
const COMMUNE_STORAGE_KEY = 'babisource_commune_v1';
const THEME_STORAGE_KEY = 'babisource_theme_v1';
const HERO_IMAGE = '/src/assets/images/marketplace_hero_abidjan_1797968745449.webp';

function loadSavedDarkMode(): boolean {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
  } catch {
    return false;
  }
}

function loadSavedCommune(): string {
  try {
    return window.localStorage.getItem(COMMUNE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function loadSavedCart(): CartItem[] {
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CartItem[]) : [];
  } catch {
    return [];
  }
}

function readInitialStorefrontRoute(): StorefrontRoute {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/connexion') return 'login';
  if (path === '/inscription') return 'register';
  if (path === '/mon-compte') return 'account';
  return 'home';
}

export function MarketplaceView() {
  const [catalog, setCatalog] = useState<StorefrontCatalogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [route, setRoute] = useState<StorefrontRoute>(readInitialStorefrontRoute);
  const [darkMode, setDarkMode] = useState<boolean>(loadSavedDarkMode);
  const [customer, setCustomer] = useState<StorefrontCustomer | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [accountTab, setAccountTab] = useState<AccountTab>('orders');
  const [authRedirectToCheckout, setAuthRedirectToCheckout] = useState(false);
  const [authReturnToProductId, setAuthReturnToProductId] = useState<string | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<StorefrontProduct | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<CatalogSort>('FEATURED');

  const [cart, setCart] = useState<CartItem[]>(loadSavedCart);
  const [cartPulseKey, setCartPulseKey] = useState(0);
  const [selectedCommune, setSelectedCommune] = useState<string>(loadSavedCommune);
  const [cartOpen, setCartOpen] = useState(false);
  const cartAutoOpenTimerRef = useRef<number | null>(null);
  const [trackPrefill, setTrackPrefill] = useState({ ref: '', phone: '' });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    return () => {
      if (cartAutoOpenTimerRef.current !== null) {
        window.clearTimeout(cartAutoOpenTimerRef.current);
      }
    };
  }, []);

  const notify = useCallback((type: 'success' | 'error', text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const fetchCatalog = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const payload = await storefrontApi.getCatalog();
      setCatalog(payload);
      setSelectedProduct((curr) =>
        curr ? payload.products.find((p) => p.id === curr.id) || curr : null
      );
      setSelectedCommune((prev) => {
        if (prev && payload.deliveryZones.some((z) => z.commune === prev)) return prev;
        return payload.deliveryZones[0]?.commune || 'Cocody';
      });
    } catch (err) {
      if (!silent) {
        setError((err as Error).message || 'Impossible de charger la boutique.');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCatalog(false);
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchCatalog(true);
      }
    };
    window.addEventListener('focus', refreshIfVisible);
    document.addEventListener('visibilitychange', refreshIfVisible);
    const interval = window.setInterval(refreshIfVisible, 60000);
    return () => {
      window.removeEventListener('focus', refreshIfVisible);
      document.removeEventListener('visibilitychange', refreshIfVisible);
      window.clearInterval(interval);
    };
  }, [fetchCatalog]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {
      // ignore storage quota failures
    }
  }, [cart]);

  useEffect(() => {
    if (!selectedCommune) return;
    try {
      window.localStorage.setItem(COMMUNE_STORAGE_KEY, selectedCommune);
    } catch {
      // ignore storage quota failures
    }
  }, [selectedCommune]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage quota failures
    }
  }, [darkMode]);

  const navigate = useCallback((nextRoute: StorefrontRoute) => {
    setRoute(nextRoute);
    const targetPath =
      nextRoute === 'login'
        ? '/connexion'
        : nextRoute === 'register'
          ? '/inscription'
          : nextRoute === 'account'
            ? '/mon-compte'
            : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const refreshUnreadNotifications = useCallback(async () => {
    try {
      const res = await storefrontApi.getNotifications();
      setUnreadNotifications(res.unreadCount);
    } catch {
      // ignore background notification badge errors
    }
  }, []);

  useEffect(() => {
    setCustomerUnauthorizedHandler(() => {
      setCustomerToken(null);
      setCustomer(null);
      setUnreadNotifications(0);
      setAuthRedirectToCheckout(true);
      navigate('login');
    });
    return () => setCustomerUnauthorizedHandler(null);
  }, [navigate]);

  const handleRequireAuthForCheckout = (mode: 'login' | 'register' = 'register') => {
    setAuthReturnToProductId(null);
    setAuthRedirectToCheckout(true);
    navigate(mode);
  };

  const handleRequireAuthForReview = (mode: 'login' | 'register' = 'login') => {
    setAuthRedirectToCheckout(false);
    setAuthReturnToProductId(selectedProduct?.id || null);
    navigate(mode);
  };

  const handleCustomerAuthenticated = (authCustomer: StorefrontCustomer) => {
    setCustomer(authCustomer);
    if (authCustomer.commune) {
      setSelectedCommune(authCustomer.commune);
    }
    void refreshUnreadNotifications();
    notify('success', `Bienvenue ${authCustomer.fullName} !`);
    if (authRedirectToCheckout && cart.length > 0) {
      setAuthRedirectToCheckout(false);
      setAuthReturnToProductId(null);
      navigate('checkout');
    } else if (authReturnToProductId) {
      const target = catalog?.products.find((p) => p.id === authReturnToProductId) || selectedProduct;
      setAuthReturnToProductId(null);
      if (target) {
        setSelectedProduct(target);
        navigate('product');
      } else {
        navigate('catalog');
      }
    } else {
      setAuthRedirectToCheckout(false);
      setAuthReturnToProductId(null);
      setAccountTab('orders');
      navigate('account');
    }
  };

  const handleReviewSummaryChange = useCallback(
    (productId: string, averageRating: number | null, reviewCount: number) => {
      setCatalog((prev) =>
        prev
          ? {
              ...prev,
              products: prev.products.map((p) =>
                p.id === productId ? { ...p, ratingAverage: averageRating, reviewCount } : p
              ),
            }
          : prev
      );
      setSelectedProduct((curr) =>
        curr && curr.id === productId
          ? { ...curr, ratingAverage: averageRating, reviewCount }
          : curr
      );
    },
    []
  );

  const handleCustomerLogout = async () => {
    try {
      await storefrontApi.logoutCustomer();
    } catch {
      // session already cleared
    }
    setCustomerToken(null);
    setCustomer(null);
    setUnreadNotifications(0);
    setAccountTab('orders');
    setAuthRedirectToCheckout(false);
    setAuthReturnToProductId(null);
    notify('success', 'Vous êtes déconnecté.');
    navigate('home');
  };

  const handleOpenCategory = (catId: string) => {
    setSelectedCategory(catId);
    setSortBy('FEATURED');
    navigate('catalog');
  };

  const handleViewNewest = () => {
    setSelectedCategory('ALL');
    setSortBy('NEWEST');
    navigate('catalog');
  };

  const handleSelectProduct = (product: StorefrontProduct) => {
    setSelectedProduct(product);
    navigate('product');
  };

  const handleAddToCart = (product: StorefrontProduct, variantLabel: string, qty: number) => {
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === product.id && i.variantLabel === variantLabel);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: Math.min(20, next[idx].quantity + qty) };
        return next;
      }
      return [
        ...prev,
        {
          productId: product.id,
          variantLabel,
          name: product.name,
          brand: product.brand,
          unitPriceXof: product.publicPriceXof,
          imageUrl: product.imageUrl,
          quantity: qty,
        },
      ];
    });
    setCartPulseKey((k) => k + 1);
    notify('success', `${product.name} ajouté au panier.`);
    if (!cartOpen) {
      if (cartAutoOpenTimerRef.current !== null) {
        window.clearTimeout(cartAutoOpenTimerRef.current);
      }
      cartAutoOpenTimerRef.current = window.setTimeout(() => {
        setCartOpen(true);
        cartAutoOpenTimerRef.current = null;
      }, 480);
    }
  };

  const handleUpdateQty = (productId: string, variantLabel: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((i) => !(i.productId === productId && i.variantLabel === variantLabel)));
      return;
    }
    setCart((prev) =>
      prev.map((i) =>
        i.productId === productId && i.variantLabel === variantLabel
          ? { ...i, quantity: Math.min(20, qty) }
          : i
      )
    );
  };

  const handleRemoveItem = (productId: string, variantLabel: string) => {
    setCart((prev) => prev.filter((i) => !(i.productId === productId && i.variantLabel === variantLabel)));
  };

  const handleClearCart = () => {
    setCart([]);
    notify('success', 'Panier vidé.');
  };

  const handleSyncPrices = useCallback((quote: StorefrontCartQuote) => {
    setCart((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        const line = quote.lines.find(
          (l) => l.productId === item.productId && l.variantLabel === item.variantLabel
        );
        if (line && (line.status === 'OK' || line.status === 'PRICE_CHANGED') && line.unitPriceXof !== item.unitPriceXof) {
          changed = true;
          return { ...item, unitPriceXof: line.unitPriceXof, name: line.name, imageUrl: line.imageUrl };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, []);

  const cartCount = useMemo(() => cart.reduce((sum, i) => sum + i.quantity, 0), [cart]);

  const cms = useMemo(() => mergeMarketplaceCms(catalog?.cms), [catalog?.cms]);

  const handleCmsRoute = (target: CmsRouteTarget, categoryId?: string) => {
    if (target === 'catalog') {
      handleOpenCategory(categoryId && categoryId.trim() ? categoryId : 'ALL');
    } else if (target === 'account') {
      navigate(customer ? 'account' : 'login');
    } else {
      navigate(target);
    }
  };

  const featuredProducts = useMemo(() => {
    if (!catalog) return [];
    const list = catalog.products.filter((p) => p.featured);
    const maxItems = Math.max(1, Math.min(18, cms.featuredSection.maxItems || 6));
    return (list.length > 0 ? list : catalog.products).slice(0, maxItems);
  }, [catalog, cms.featuredSection.maxItems]);

  const relatedProducts = useMemo(() => {
    if (!catalog || !selectedProduct) return [];
    return catalog.products.filter((p) => p.id !== selectedProduct.id);
  }, [catalog, selectedProduct]);

  return (
    <div className={darkMode ? 'dark' : ''}>
      <div className="min-h-screen flex flex-col bg-[#F6F7F8] dark:bg-neutral-950 text-slate-900 dark:text-neutral-100 transition-colors">
        {/* Accessibilité (§22) : lien d'évitement vers le contenu principal */}
        <a
          href="#contenu-principal"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-md focus:bg-slate-900 focus:text-white focus:text-xs focus:font-medium"
        >
          Aller au contenu principal
        </a>
        <MarketplaceHeader
          platformName={catalog?.platform.name || 'BabiSource'}
          activeRoute={route}
          cartCount={cartCount}
          cartPulseKey={cartPulseKey}
          customerName={customer?.fullName || null}
          customerAvatarUrl={customer?.avatarDataUrl || null}
          unreadNotifications={unreadNotifications}
          darkMode={darkMode}
          cmsAnnouncementBar={cms.announcementBar}
          cmsNavigation={cms.navigation}
          onToggleDarkMode={() => setDarkMode((v) => !v)}
          onNavigate={(next) => {
            if (next === 'login' || next === 'register') {
              setAuthRedirectToCheckout(false);
              setAuthReturnToProductId(null);
            }
            if (next === 'account') setAccountTab('orders');
            navigate(next);
          }}
          onOpenNotifications={() => {
            setAccountTab('notifications');
            navigate('account');
          }}
          onOpenCart={() => {
            if (cartAutoOpenTimerRef.current !== null) {
              window.clearTimeout(cartAutoOpenTimerRef.current);
              cartAutoOpenTimerRef.current = null;
            }
            setCartOpen(true);
          }}
        />

        <main id="contenu-principal" className="flex-1">
          {loading && !catalog && (
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
              <div className="h-[360px] bg-slate-200 dark:bg-neutral-800 rounded-xl animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-80 bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg animate-pulse" />
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="max-w-xl mx-auto px-4 py-16">
              <div className="bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-900/70 rounded-lg p-6 space-y-3 text-center">
                <p className="text-sm font-semibold text-red-700 dark:text-red-400">Boutique momentanément indisponible</p>
                <p className="text-xs text-slate-600 dark:text-neutral-400">{error}</p>
                <button
                  type="button"
                  onClick={() => fetchCatalog(false)}
                  className="px-4 py-2 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-teal-500"
                >
                  Réessayer
                </button>
              </div>
            </div>
          )}

          {catalog && !error && (
            <AnimatePresence mode="wait">
              <motion.div
                key={`${route}-${selectedProduct?.id || ''}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
              >
                {/* ACCUEIL — Sections pilotées dynamiquement par le CMS Webmaster */}
                {route === 'home' && (
                  <div className="space-y-16 sm:space-y-24">
                    {cms.sectionsOrder.map((sectionKey: CmsSectionKey) => {
                      if (!cms.sectionsEnabled[sectionKey]) return null;
                      if (sectionKey === 'hero') {
                        return (
                          <MarketplaceHero
                            key="hero"
                            hero={{ ...cms.hero, imageUrl: cms.hero.imageUrl || HERO_IMAGE }}
                            onAction={handleCmsRoute}
                          />
                        );
                      }

                      if (sectionKey === 'categories') {
                        return (
                          <HomeCategoriesSection
                            key="categories"
                            categories={catalog.categories}
                            products={catalog.products}
                            title={cms.categoriesSection.title}
                            subtitle={cms.categoriesSection.subtitle}
                            ctaLabel={cms.categoriesSection.ctaLabel}
                            cardCtaLabel={cms.categoriesSection.cardCtaLabel}
                            overrides={cms.categoriesSection.overrides}
                            onSelectCategory={handleOpenCategory}
                          />
                        );
                      }

                      if (sectionKey === 'collections') {
                        return (
                          <HomeCollectionsSection
                            key="collections"
                            title={cms.collectionsSection.title}
                            subtitle={cms.collectionsSection.subtitle}
                            ctaLabel={cms.collectionsSection.ctaLabel}
                            columns={cms.collectionsSection.columns}
                            items={cms.collectionsSection.items}
                            products={catalog.products}
                            onSelectTargetCategory={(catId) => handleOpenCategory(catId || 'ALL')}
                            onSelectProduct={handleSelectProduct}
                            onViewAll={() => handleOpenCategory('ALL')}
                          />
                        );
                      }

                      if (sectionKey === 'features') {
                        return (
                          <HomeFeaturesSection
                            key="features"
                            returnPolicyDays={catalog.platform.returnPolicyDays}
                            title={cms.featuresSection.title}
                            subtitle={cms.featuresSection.subtitle}
                            items={cms.featuresSection.items}
                          />
                        );
                      }

                      if (sectionKey === 'featured') {
                        return (
                          <section
                            key="featured"
                            className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-neutral-800 pb-4">
                              <div>
                                <h2 className="text-2xl font-semibold text-slate-900 dark:text-neutral-100 tracking-tight">
                                  {cms.featuredSection.title}
                                </h2>
                                {cms.featuredSection.subtitle && (
                                  <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
                                    {cms.featuredSection.subtitle}
                                  </p>
                                )}
                              </div>
                              {cms.featuredSection.ctaLabel && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenCategory('ALL')}
                                  className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-neutral-100 hover:text-teal-800 dark:hover:text-teal-400 whitespace-nowrap"
                                >
                                  {cms.featuredSection.ctaLabel}
                                  <ArrowRight className="w-4 h-4" />
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8">
                              {featuredProducts.map((p) => (
                                <ProductCard
                                  key={p.id}
                                  product={p}
                                  onSelect={handleSelectProduct}
                                  onQuickAdd={(item) =>
                                    handleAddToCart(item, item.variants[0]?.label || 'Standard', 1)
                                  }
                                />
                              ))}
                            </div>
                          </section>
                        );
                      }

                      if (sectionKey === 'arrivals') {
                        return (
                          <HomeArrivalsSection
                            key="arrivals"
                            products={catalog.products}
                            eyebrow={cms.arrivalsSection.eyebrow}
                            title={cms.arrivalsSection.title}
                            ctaLabel={cms.arrivalsSection.ctaLabel}
                            maxItems={cms.arrivalsSection.maxItems}
                            onViewAllNewest={handleViewNewest}
                            onSelectProduct={handleSelectProduct}
                            onQuickAdd={(item) =>
                              handleAddToCart(item, item.variants[0]?.label || 'Standard', 1)
                            }
                          />
                        );
                      }

                      if (sectionKey === 'newsletter') {
                        return (
                          <NewsletterSection
                            key="newsletter"
                            categories={catalog.categories}
                            cms={cms.newsletterSection}
                          />
                        );
                      }

                      return null;
                    })}
                  </div>
                )}

                {/* CATALOGUE COMPLET & FILTRES AVANCÉS (Prix FCFA + Disponibilité fournisseurs) */}
                {route === 'catalog' && (
                  <Suspense fallback={<RouteFallback label="Chargement du catalogue…" />}>
                    <StorefrontCatalogView
                      products={catalog.products}
                      categories={catalog.categories}
                      selectedCategory={selectedCategory}
                      sortBy={sortBy}
                      onSelectCategory={setSelectedCategory}
                      onChangeSort={setSortBy}
                      onSelectProduct={handleSelectProduct}
                      onQuickAdd={(item) => handleAddToCart(item, item.variants[0]?.label || 'Standard', 1)}
                    />
                  </Suspense>
                )}

                {/* FICHE PRODUIT (PDP) + AVIS CLIENTS — 404 si produit inconnu/supprimé */}
                {route === 'product' && !selectedProduct && (
                  <NotFoundView onNavigateHome={() => navigate('home')} />
                )}
                {route === 'product' && selectedProduct && (
                  <Suspense fallback={<RouteFallback label="Chargement de la fiche produit…" />}>
                    <ProductDetailView
                      product={selectedProduct}
                      relatedProducts={relatedProducts}
                      returnPolicyDays={catalog.platform.returnPolicyDays}
                      isAuthenticated={Boolean(customer)}
                      onBack={() => navigate('catalog')}
                      onSelectProduct={handleSelectProduct}
                      onAddToCart={handleAddToCart}
                      onRequireAuthForReview={handleRequireAuthForReview}
                      onReviewSummaryChange={handleReviewSummaryChange}
                      onNotify={notify}
                    />
                  </Suspense>
                )}

              {/* TUNNEL DE COMMANDE (PROTÉGÉ PAR COMPTE CLIENT) */}
              {route === 'checkout' && (
                <Suspense fallback={<RouteFallback label="Chargement de la commande…" />}>
                <CheckoutView
                  items={cart}
                  zones={catalog.deliveryZones}
                  paymentMethods={catalog.paymentMethods}
                  customer={customer}
                  selectedCommune={selectedCommune}
                  shippingRule={catalog.platform.multiSupplierShippingRule}
                  onSelectCommune={setSelectedCommune}
                  onUpdateQty={handleUpdateQty}
                  onRemoveItem={handleRemoveItem}
                  onSyncPrices={handleSyncPrices}
                  onRequireAuth={handleRequireAuthForCheckout}
                  onBack={() => navigate('catalog')}
                  onOrderSuccess={() => {
                    setCart([]);
                    void refreshUnreadNotifications();
                    notify('success', 'Votre commande a bien été enregistrée.');
                  }}
                  onTrackOrder={(ref, phone) => {
                    setTrackPrefill({ ref, phone });
                    navigate('track');
                  }}
                />
                </Suspense>
              )}

              {/* CONNEXION / INSCRIPTION CLIENT */}
              {(route === 'login' || route === 'register') && (
                <Suspense fallback={<RouteFallback label="Chargement de la connexion…" />}>
                  <CustomerAuthView
                    mode={route}
                    zones={catalog.deliveryZones}
                    pendingCartCount={cartCount}
                    pendingCartTotalXof={cart.reduce((sum, i) => sum + i.unitPriceXof * i.quantity, 0)}
                    fromCheckoutGuard={authRedirectToCheckout}
                    onSwitchMode={(nextMode) => navigate(nextMode)}
                    onAuthenticated={handleCustomerAuthenticated}
                    onBack={() => navigate(authRedirectToCheckout ? 'catalog' : 'home')}
                  />
                </Suspense>
              )}

              {/* ESPACE COMPTE CLIENT */}
              {route === 'account' && (
                <Suspense fallback={<RouteFallback label="Chargement de votre compte…" />}>
                (customer ? (
                  <CustomerAccountView
                    customer={customer!}
                    zones={catalog.deliveryZones}
                    initialTab={accountTab}
                    onCustomerUpdated={(updated) => {
                      setCustomer(updated);
                      if (updated.commune) setSelectedCommune(updated.commune);
                      void refreshUnreadNotifications();
                    }}
                    onUnreadCountChange={setUnreadNotifications}
                    onTrackOrder={(ref, phone) => {
                      setTrackPrefill({ ref, phone });
                      navigate('track');
                    }}
                    onContinueShopping={() => navigate('catalog')}
                    onNotify={notify}
                    onLogout={handleCustomerLogout}
                  />
                ) : (
                  <CustomerAuthView
                    mode="login"
                    zones={catalog.deliveryZones}
                    pendingCartCount={cartCount}
                    pendingCartTotalXof={cart.reduce((sum, i) => sum + i.unitPriceXof * i.quantity, 0)}
                    fromCheckoutGuard={false}
                    onSwitchMode={(nextMode) => navigate(nextMode)}
                    onAuthenticated={handleCustomerAuthenticated}
                    onBack={() => navigate('home')}
                  />
                ))
                </Suspense>
              )}

              {/* SUIVI DE COMMANDE */}
              {route === 'track' && (
                <Suspense fallback={<RouteFallback label="Chargement du suivi…" />}>
                  <OrderTrackingView initialRef={trackPrefill.ref} initialPhone={trackPrefill.phone} />
                </Suspense>
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <StorefrontFooter
        platformName={catalog?.platform.name || 'BabiSource'}
        categories={catalog?.categories || []}
        returnPolicyDays={catalog?.platform.returnPolicyDays || 3}
        customerName={customer?.fullName || null}
        cmsFooter={cms.footer}
        onSelectCategory={handleOpenCategory}
        onViewNewest={handleViewNewest}
        onNavigate={(next) => {
          if (next === 'login' || next === 'register') setAuthRedirectToCheckout(false);
          navigate(next);
        }}
      />

      {cartOpen && (
        <Suspense fallback={null}>
          <CartDrawer
            open={cartOpen}
        items={cart}
        zones={catalog?.deliveryZones || []}
        selectedCommune={selectedCommune}
        shippingRule={catalog?.platform.multiSupplierShippingRule || 'PER_SUBORDER'}
        isAuthenticated={Boolean(customer)}
        onSelectCommune={setSelectedCommune}
        onClose={() => {
          if (cartAutoOpenTimerRef.current !== null) {
            window.clearTimeout(cartAutoOpenTimerRef.current);
            cartAutoOpenTimerRef.current = null;
          }
          setCartOpen(false);
        }}
        onUpdateQty={handleUpdateQty}
        onRemove={handleRemoveItem}
        onClearCart={handleClearCart}
        onSyncPrices={handleSyncPrices}
        onCheckout={() => {
          setCartOpen(false);
          if (!customer) {
            handleRequireAuthForCheckout('register');
            return;
          }
          navigate('checkout');
        }}
          />
        </Suspense>
      )}

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
      </div>
    </div>
  );
}
