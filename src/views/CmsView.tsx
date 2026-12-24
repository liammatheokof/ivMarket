import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlignCenter,
  AlignLeft,
  ArrowDown,
  ArrowUp,
  ExternalLink,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  LayoutTemplate,
  Mail,
  Monitor,
  Navigation,
  Plus,
  RotateCcw,
  Save,
  Check,
  Copy,
  Package,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  BUILTIN_STOREFRONT_IMAGES,
  CMS_SECTION_LABELS,
  DEFAULT_MARKETPLACE_CMS,
  formatXOF,
  isSafeCmsUrl,
  mergeMarketplaceCms,
  type CmsCategoryOverride,
  type CmsCollectionItem,
  type CmsFeatureIconKey,
  type CmsFeatureItem,
  type CmsRouteTarget,
  type CmsSectionKey,
  type MarketplaceCmsConfig,
} from '../../shared/types.ts';
import { api, type BootstrapPayload } from '../lib/api.ts';
import {
  ELEVATED_SURFACE,
  ELEVATED_TABLE_CARD,
  buttonHover,
  buttonTap,
  cardHover,
  fadeInDelay,
} from '../lib/animations.ts';
import { MarketplaceHero } from '../components/marketplace/MarketplaceHero.tsx';
import { HomeCategoriesSection } from '../components/marketplace/HomeCategoriesSection.tsx';
import { HomeCollectionsSection } from '../components/marketplace/HomeCollectionsSection.tsx';
import type { StorefrontCategory, StorefrontProduct } from '../lib/storefrontApi.ts';

type CmsTabKey =
  | 'navigation'
  | 'hero'
  | 'categories'
  | 'collections'
  | 'sections_copy'
  | 'newsletter_footer'
  | 'layout';

const CMS_TABS: Array<{ key: CmsTabKey; label: string; icon: typeof LayoutTemplate }> = [
  { key: 'navigation', label: 'Navigation & bandeau', icon: Navigation },
  { key: 'hero', label: 'Hero & bannière', icon: LayoutTemplate },
  { key: 'categories', label: 'Catégories & images', icon: Tag },
  { key: 'collections', label: 'Collections de produits', icon: Sparkles },
  { key: 'sections_copy', label: 'Réassurance & produits', icon: ShieldCheck },
  { key: 'newsletter_footer', label: 'Newsletter & pied de page', icon: Mail },
  { key: 'layout', label: 'Ordre & visibilité', icon: Layers },
];

const ROUTE_TARGET_OPTIONS: Array<{ value: CmsRouteTarget; label: string }> = [
  { value: 'home', label: 'Accueil boutique' },
  { value: 'catalog', label: 'Catalogue complet' },
  { value: 'track', label: 'Suivi de commande' },
  { value: 'account', label: 'Compte client / Connexion' },
];

const FEATURE_ICON_OPTIONS: Array<{ value: CmsFeatureIconKey; label: string }> = [
  { value: 'check', label: 'Validation / Stock' },
  { value: 'truck', label: 'Livraison / Camion' },
  { value: 'banknote', label: 'Paiement / Espèces' },
  { value: 'rotate', label: 'Retours / Échange' },
  { value: 'shield', label: 'Sécurité / Garantie' },
  { value: 'sparkles', label: 'Qualité / Sélection' },
  { value: 'clock', label: 'Rapidité / Délai' },
  { value: 'headphones', label: 'Support client' },
];

interface ImagePickerState {
  open: boolean;
  currentUrl: string;
  label: string;
  onSelect: (url: string) => void;
}

export function CmsView({
  data,
  onRefresh,
  onOpenStorefront,
  notify,
}: {
  data: BootstrapPayload;
  onRefresh: () => void;
  onOpenStorefront: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<CmsTabKey>('hero');
  const [draft, setDraft] = useState<MarketplaceCmsConfig>(() =>
    mergeMarketplaceCms(data.settings.marketplaceCms)
  );
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<ImagePickerState>({
    open: false,
    currentUrl: '',
    label: '',
    onSelect: () => {},
  });
  const [pickerUrlInput, setPickerUrlInput] = useState('');
  const [heroPreviewDevice, setHeroPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [newHighlight, setNewHighlight] = useState('');
  const [collectionProductPickerId, setCollectionProductPickerId] = useState<string | null>(null);
  const [collectionProductQuery, setCollectionProductQuery] = useState('');

  // Synchronise seulement si le serveur renvoie une version mise à jour
  useEffect(() => {
    setDraft(mergeMarketplaceCms(data.settings.marketplaceCms));
  }, [data.settings.marketplaceCms]);

  const dirty = useMemo(() => {
    const saved = mergeMarketplaceCms(data.settings.marketplaceCms);
    const a = { ...draft, updatedAt: undefined };
    const b = { ...saved, updatedAt: undefined };
    return JSON.stringify(a) !== JSON.stringify(b);
  }, [draft, data.settings.marketplaceCms]);

  const canEdit =
    data.currentUser?.effectiveRole === 'SUPER_ADMIN' ||
    data.currentUser?.role === 'SUPER_ADMIN';

  const openImagePicker = (label: string, currentUrl: string, onSelect: (url: string) => void) => {
    setPickerUrlInput(currentUrl || '');
    setPicker({ open: true, currentUrl, label, onSelect });
  };

  const applyPickerUrl = (url: string) => {
    const clean = url.trim();
    if (!isSafeCmsUrl(clean)) {
      notify('error', 'URL invalide : utilisez https://, http:// ou un chemin relatif /src/...');
      return;
    }
    picker.onSelect(clean);
    setPicker((p) => ({ ...p, open: false }));
  };

  const handleSave = async () => {
    if (!canEdit) {
      notify('error', 'Seul le Super Admin peut publier des modifications CMS.');
      return;
    }
    // Vérifie toutes les URLs avant l'envoi
    const urlsToCheck = [
      draft.hero.imageUrl,
      ...draft.categoriesSection.overrides.map((o) => o.imageUrl || ''),
      ...draft.collectionsSection.items.map((c) => c.imageUrl),
    ];
    if (urlsToCheck.some((u) => !isSafeCmsUrl(u))) {
      notify('error', 'Une ou plusieurs URLs d’image sont invalides.');
      return;
    }
    setSaving(true);
    try {
      await api.updateSettings({ marketplaceCms: draft });
      notify('success', 'Contenu de la boutique publié en direct.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message || 'Impossible d’enregistrer le CMS.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setDraft(mergeMarketplaceCms(DEFAULT_MARKETPLACE_CMS));
    notify('success', 'Valeurs par défaut chargées. Pensez à enregistrer pour publier.');
  };

  // Helpers Catégories
  const getCategoryOverride = (categoryId: string, fallbackIndex: number): CmsCategoryOverride => {
    const found = draft.categoriesSection.overrides.find((o) => o.categoryId === categoryId);
    if (found) return found;
    return {
      categoryId,
      title: '',
      description: '',
      imageUrl: '',
      visible: true,
      order: fallbackIndex,
    };
  };

  const updateCategoryOverride = (
    categoryId: string,
    fallbackIndex: number,
    patch: Partial<CmsCategoryOverride>
  ) => {
    setDraft((prev) => {
      const existing = prev.categoriesSection.overrides;
      const idx = existing.findIndex((o) => o.categoryId === categoryId);
      const next = [...existing];
      if (idx >= 0) {
        next[idx] = { ...next[idx], ...patch };
      } else {
        next.push({
          categoryId,
          title: '',
          description: '',
          imageUrl: '',
          visible: true,
          order: fallbackIndex,
          ...patch,
        });
      }
      return {
        ...prev,
        categoriesSection: { ...prev.categoriesSection, overrides: next },
      };
    });
  };

  const orderedCategories = useMemo(() => {
    return [...data.categories]
      .filter((c) => c.isActive)
      .map((cat, idx) => ({ cat, override: getCategoryOverride(cat.id, idx), idx }))
      .sort((a, b) => a.override.order - b.override.order || a.idx - b.idx);
  }, [data.categories, draft.categoriesSection.overrides]);

  const moveCategory = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= orderedCategories.length) return;
    const reordered = [...orderedCategories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setDraft((prev) => {
      const nextOverrides = reordered.map((entry, idx) => ({
        ...entry.override,
        categoryId: entry.cat.id,
        order: idx,
      }));
      return {
        ...prev,
        categoriesSection: { ...prev.categoriesSection, overrides: nextOverrides },
      };
    });
  };

  // Helpers Collections
  const addCollection = () => {
    const newItem: CmsCollectionItem = {
      id: `col-${Date.now().toString(36)}`,
      badge: 'Nouvelle sélection',
      title: 'Nouvelle collection',
      subtitle: 'Sous-titre éditorial',
      description: 'Décrivez l’univers, les usages ou les avantages de cette sélection.',
      imageUrl: BUILTIN_STOREFRONT_IMAGES[1].url,
      ctaLabel: 'Découvrir',
      targetCategoryId: 'ALL',
      visible: true,
    };
    setDraft((prev) => ({
      ...prev,
      collectionsSection: {
        ...prev.collectionsSection,
        items: [...prev.collectionsSection.items, newItem],
      },
    }));
  };

  const updateCollection = (id: string, patch: Partial<CmsCollectionItem>) => {
    setDraft((prev) => ({
      ...prev,
      collectionsSection: {
        ...prev.collectionsSection,
        items: prev.collectionsSection.items.map((c) => (c.id === id ? { ...c, ...patch } : c)),
      },
    }));
  };

  const removeCollection = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      collectionsSection: {
        ...prev.collectionsSection,
        items: prev.collectionsSection.items.filter((c) => c.id !== id),
      },
    }));
  };

  const moveCollection = (index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      const target = index + direction;
      const list = [...prev.collectionsSection.items];
      if (target < 0 || target >= list.length) return prev;
      const [item] = list.splice(index, 1);
      list.splice(target, 0, item);
      return {
        ...prev,
        collectionsSection: { ...prev.collectionsSection, items: list },
      };
    });
  };

  const duplicateCollection = (col: CmsCollectionItem) => {
    const copy: CmsCollectionItem = {
      ...col,
      id: `col-${Date.now().toString(36)}`,
      title: `${col.title} (copie)`,
      productIds: [...(col.productIds || [])],
    };
    setDraft((prev) => ({
      ...prev,
      collectionsSection: {
        ...prev.collectionsSection,
        items: [...prev.collectionsSection.items, copy],
      },
    }));
    notify('success', `Collection « ${col.title} » dupliquée.`);
  };

  const toggleCollectionProduct = (collectionId: string, productId: string) => {
    setDraft((prev) => ({
      ...prev,
      collectionsSection: {
        ...prev.collectionsSection,
        items: prev.collectionsSection.items.map((c) => {
          if (c.id !== collectionId) return c;
          const current = c.productIds || [];
          const exists = current.includes(productId);
          return {
            ...c,
            productIds: exists ? current.filter((id) => id !== productId) : [...current, productId],
          };
        }),
      },
    }));
  };

  const resetCategoryOverride = (categoryId: string, fallbackIndex: number) => {
    updateCategoryOverride(categoryId, fallbackIndex, {
      title: '',
      description: '',
      imageUrl: '',
      visible: true,
    });
    notify('success', 'Catégorie réinitialisée aux valeurs du catalogue.');
  };

  const publishedProductsPreview: StorefrontProduct[] = useMemo(() => {
    return data.products
      .filter((p) => p.publicationStatus === 'PUBLISHED')
      .map((p) => {
        const cat = data.categories.find((c) => c.id === p.categoryId);
        return {
          id: p.id,
          sku: p.sku,
          name: p.name,
          slug: p.slug,
          description: p.description,
          categoryId: p.categoryId,
          categoryName: cat?.name || 'Catalogue',
          categorySlug: cat?.slug || 'catalogue',
          brand: p.brand,
          condition: p.condition,
          specifications: p.specifications,
          variants: p.variants,
          publicPriceXof: p.publicPriceXof,
          compareAtPriceXof: p.compareAtPriceXof,
          featured: p.featured,
          imageUrl: p.imageAuthorized ? p.imageUrl : null,
          availability: 'IN_STOCK' as const,
          estimatedDelayHours: 24,
          ratingAverage: null,
          reviewCount: 0,
          createdAt: p.createdAt,
        };
      });
  }, [data.products, data.categories]);

  const storefrontCategoriesPreview: StorefrontCategory[] = useMemo(() => {
    return data.categories
      .filter((c) => c.isActive)
      .map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        description: c.description,
        productCount: publishedProductsPreview.filter((p) => p.categoryId === c.id).length,
      }));
  }, [data.categories, publishedProductsPreview]);

  // Helpers Features
  const addFeature = () => {
    const item: CmsFeatureItem = {
      id: `feat-${Date.now().toString(36)}`,
      icon: 'sparkles',
      title: 'Nouvel engagement',
      description: 'Expliquez clairement ce bénéfice client.',
    };
    setDraft((prev) => ({
      ...prev,
      featuresSection: { ...prev.featuresSection, items: [...prev.featuresSection.items, item] },
    }));
  };

  const updateFeature = (id: string, patch: Partial<CmsFeatureItem>) => {
    setDraft((prev) => ({
      ...prev,
      featuresSection: {
        ...prev.featuresSection,
        items: prev.featuresSection.items.map((f) => (f.id === id ? { ...f, ...patch } : f)),
      },
    }));
  };

  const removeFeature = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      featuresSection: {
        ...prev.featuresSection,
        items: prev.featuresSection.items.filter((f) => f.id !== id),
      },
    }));
  };

  // Helpers Navigation Tabs
  const moveNavTab = (index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      const target = index + direction;
      const list = [...prev.navigation.tabs];
      if (target < 0 || target >= list.length) return prev;
      const [moved] = list.splice(index, 1);
      list.splice(target, 0, moved);
      return { ...prev, navigation: { ...prev.navigation, tabs: list } };
    });
  };

  // Helpers Sections Order
  const moveSection = (index: number, direction: -1 | 1) => {
    setDraft((prev) => {
      const target = index + direction;
      const list = [...prev.sectionsOrder];
      if (target < 0 || target >= list.length) return prev;
      const [moved] = list.splice(index, 1);
      list.splice(target, 0, moved);
      return { ...prev, sectionsOrder: list };
    });
  };

  const toggleSectionEnabled = (key: CmsSectionKey) => {
    setDraft((prev) => ({
      ...prev,
      sectionsEnabled: { ...prev.sectionsEnabled, [key]: !prev.sectionsEnabled[key] },
    }));
  };

  const inputCls =
    'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500 transition-shadow';
  const labelCls = 'block text-xs font-semibold text-slate-700 mb-1';

  return (
    <div className="space-y-6">
      {/* En-tête CMS */}
      <motion.div
        {...fadeInDelay(0)}
        className={`${ELEVATED_SURFACE} rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4`}
      >
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              CMS Boutique publique
            </h1>
            {dirty && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-semibold">
                Modifications non publiées
              </span>
            )}
            {!canEdit && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-300 text-slate-600 text-[11px] font-semibold">
                Lecture seule (Super Admin requis)
              </span>
            )}
          </div>
          <p className="text-sm text-slate-600">
            Administrez le hero, les images, les catégories, les collections, les onglets de navigation, la réassurance et le pied de page de la marketplace.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <motion.button
            type="button"
            onClick={onOpenStorefront}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:border-teal-500 hover:text-teal-800 shadow-sm"
            whileHover={buttonHover}
            whileTap={buttonTap}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Voir la boutique
          </motion.button>
          <motion.button
            type="button"
            onClick={handleReset}
            disabled={!canEdit}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50"
            whileHover={canEdit ? buttonHover : undefined}
            whileTap={canEdit ? buttonTap : undefined}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Défauts
          </motion.button>
          <motion.button
            type="button"
            onClick={handleSave}
            disabled={saving || !canEdit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-50 shadow-[0_8px_20px_-6px_rgba(15,23,42,0.45)]"
            whileHover={canEdit ? buttonHover : undefined}
            whileTap={canEdit ? buttonTap : undefined}
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Publication...' : 'Enregistrer & publier'}
          </motion.button>
        </div>
      </motion.div>

      {/* Navigation par onglets CMS */}
      <div className="flex flex-wrap gap-2">
        {CMS_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <motion.button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-all ${
                active
                  ? 'bg-slate-900 text-white border-slate-900 shadow-[0_10px_24px_-8px_rgba(15,23,42,0.45)]'
                  : 'bg-white text-slate-700 border-slate-300 hover:border-teal-500/70 hover:text-slate-900 shadow-sm'
              }`}
              whileHover={{ scale: 1.03, y: -1 }}
              whileTap={buttonTap}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </motion.button>
          );
        })}
      </div>

      {/* Contenu de l'onglet actif */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18 }}
          className="space-y-6"
        >
          {/* 1. NAVIGATION & BANDEAU */}
          {activeTab === 'navigation' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Bandeau d’annonce</h2>
                    <p className="text-xs text-slate-500">Affiché tout en haut de la boutique publique.</p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.announcementBar.enabled}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          announcementBar: { ...p.announcementBar, enabled: e.target.checked },
                        }))
                      }
                      className="rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                    />
                    Actif
                  </label>
                </div>

                <div>
                  <label className={labelCls}>Texte du bandeau</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.announcementBar.text}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        announcementBar: { ...p.announcementBar, text: e.target.value },
                      }))
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Libellé du lien (optionnel)</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.announcementBar.ctaLabel}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          announcementBar: { ...p.announcementBar, ctaLabel: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Destination du lien</label>
                    <select
                      className={inputCls}
                      value={draft.announcementBar.ctaTarget}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          announcementBar: {
                            ...p.announcementBar,
                            ctaTarget: e.target.value as CmsRouteTarget,
                          },
                        }))
                      }
                    >
                      {ROUTE_TARGET_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {draft.announcementBar.enabled && (
                  <div className="rounded-lg bg-slate-900 text-white px-4 py-2.5 text-xs flex flex-wrap items-center justify-center gap-2">
                    <span>{draft.announcementBar.text || 'Votre message d’annonce'}</span>
                    {draft.announcementBar.ctaLabel && (
                      <span className="underline text-teal-300 font-semibold">
                        {draft.announcementBar.ctaLabel}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                <div className="border-b border-slate-200 pb-3">
                  <h2 className="text-base font-bold text-slate-900">En-tête & onglets de navigation</h2>
                  <p className="text-xs text-slate-500">Renommez, masquez ou réordonnez les onglets du menu boutique.</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Signature sous le logo (optionnelle)</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.navigation.brandTagline}
                      placeholder="Ex: Abidjan"
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          navigation: { ...p.navigation, brandTagline: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.navigation.showDarkModeToggle}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            navigation: { ...p.navigation, showDarkModeToggle: e.target.checked },
                          }))
                        }
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                      />
                      Afficher le bouton mode sombre
                    </label>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {draft.navigation.tabs.map((tab, idx) => (
                    <div
                      key={tab.id}
                      className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
                    >
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          onClick={() => moveNavTab(idx, -1)}
                          disabled={idx === 0}
                          className="p-0.5 rounded hover:bg-slate-200 disabled:opacity-30"
                          title="Monter"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveNavTab(idx, 1)}
                          disabled={idx === draft.navigation.tabs.length - 1}
                          className="p-0.5 rounded hover:bg-slate-200 disabled:opacity-30"
                          title="Descendre"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 w-16 shrink-0 uppercase">
                        {tab.id}
                      </span>
                      <input
                        type="text"
                        className={`${inputCls} py-1.5`}
                        value={tab.label}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            navigation: {
                              ...p.navigation,
                              tabs: p.navigation.tabs.map((t) =>
                                t.id === tab.id ? { ...t, label: e.target.value } : t
                              ),
                            },
                          }))
                        }
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraft((p) => ({
                            ...p,
                            navigation: {
                              ...p.navigation,
                              tabs: p.navigation.tabs.map((t) =>
                                t.id === tab.id ? { ...t, visible: !t.visible } : t
                              ),
                            },
                          }))
                        }
                        className={`p-2 rounded-lg border text-xs ${
                          tab.visible
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-slate-100 border-slate-300 text-slate-500'
                        }`}
                        title={tab.visible ? 'Onglet visible' : 'Onglet masqué'}
                      >
                        {tab.visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 2. HERO & BANNIÈRE — STUDIO DE PERSONNALISATION COMPLET */}
          {activeTab === 'hero' && (
            <div className="space-y-6">
              {/* Barre de préréglages rapides + toggle aperçu */}
              <div className={`${ELEVATED_SURFACE} rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-500 mr-1">
                    Préréglages rapides :
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        hero: {
                          ...p.hero,
                          layout: 'split',
                          themeVariant: 'light',
                          contentAlign: 'left',
                          primaryCtaStyle: 'solid',
                          secondaryCtaStyle: 'link',
                          minHeight: 'standard',
                        },
                      }))
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-teal-500 text-xs font-semibold text-slate-700"
                  >
                    Éditorial clair
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        hero: {
                          ...p.hero,
                          layout: 'background',
                          themeVariant: 'dark',
                          contentAlign: 'center',
                          overlayOpacity: 55,
                          primaryCtaStyle: 'white',
                          secondaryCtaStyle: 'outline',
                          titleSize: 'xlarge',
                          minHeight: 'tall',
                        },
                      }))
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white"
                  >
                    Image de fond immersive
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        hero: {
                          ...p.hero,
                          layout: 'background',
                          themeVariant: 'teal',
                          contentAlign: 'left',
                          overlayOpacity: 65,
                          primaryCtaStyle: 'teal',
                          secondaryCtaStyle: 'soft',
                          minHeight: 'standard',
                        },
                      }))
                    }
                    className="px-3 py-1.5 rounded-lg border border-teal-700 bg-teal-900 hover:bg-teal-800 text-xs font-semibold text-white"
                  >
                    Campagne émeraude
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        hero: {
                          ...p.hero,
                          layout: 'split_reversed',
                          themeVariant: 'dark',
                          contentAlign: 'left',
                          primaryCtaStyle: 'teal',
                          secondaryCtaStyle: 'link',
                          minHeight: 'standard',
                        },
                      }))
                    }
                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-teal-500 text-xs font-semibold text-slate-700"
                  >
                    Split inversé sombre
                  </button>
                </div>

                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 self-start lg:self-auto">
                  <button
                    type="button"
                    onClick={() => setHeroPreviewDevice('desktop')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                      heroPreviewDevice === 'desktop'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    Ordinateur
                  </button>
                  <button
                    type="button"
                    onClick={() => setHeroPreviewDevice('mobile')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                      heroPreviewDevice === 'mobile'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    Mobile
                  </button>
                </div>
              </div>

              {/* Aperçu fidèle 1:1 en temps réel */}
              <div className={`${ELEVATED_TABLE_CARD} p-4 sm:p-5 bg-slate-100/70 space-y-2.5`}>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Aperçu en direct ({heroPreviewDevice === 'mobile' ? 'format mobile' : 'format large'})
                  </p>
                  <span className="text-[11px] font-mono text-slate-500">
                    {draft.hero.layout === 'background'
                      ? 'Image de fond'
                      : draft.hero.layout === 'split_reversed'
                        ? 'Split inversé'
                        : 'Split classique'}{' '}
                    · {draft.hero.themeVariant || 'light'}
                  </span>
                </div>
                <div
                  className={`mx-auto transition-all duration-300 ${
                    heroPreviewDevice === 'mobile' ? 'max-w-[390px]' : 'w-full'
                  }`}
                >
                  <MarketplaceHero hero={draft.hero} previewMode />
                </div>
              </div>

              {/* Panneaux de configuration détaillés */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                {/* Colonne 1 : Textes & Typographie */}
                <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                  <div className="border-b border-slate-200 pb-3">
                    <h2 className="text-base font-bold text-slate-900">Textes & hiérarchie</h2>
                    <p className="text-xs text-slate-500">Badge, titre principal, sous-titre et points forts.</p>
                  </div>

                  <div>
                    <label className={labelCls}>Sur-titre / Badge</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.hero.badge}
                      placeholder="Ex: Abidjan · Livraison express"
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, hero: { ...p.hero, badge: e.target.value } }))
                      }
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Titre principal (H1)</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.hero.title}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, hero: { ...p.hero, title: e.target.value } }))
                      }
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Sous-titre / Description</label>
                    <textarea
                      rows={3}
                      className={inputCls}
                      value={draft.hero.subtitle}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, hero: { ...p.hero, subtitle: e.target.value } }))
                      }
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Alignement du texte</label>
                      <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-300 bg-slate-50 p-1">
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((p) => ({ ...p, hero: { ...p.hero, contentAlign: 'left' } }))
                          }
                          className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-md text-xs font-semibold ${
                            (draft.hero.contentAlign || 'left') === 'left'
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600'
                          }`}
                        >
                          <AlignLeft className="w-3.5 h-3.5" />
                          Gauche
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((p) => ({ ...p, hero: { ...p.hero, contentAlign: 'center' } }))
                          }
                          className={`inline-flex items-center justify-center gap-1 py-1.5 rounded-md text-xs font-semibold ${
                            draft.hero.contentAlign === 'center'
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600'
                          }`}
                        >
                          <AlignCenter className="w-3.5 h-3.5" />
                          Centré
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className={labelCls}>Taille du titre</label>
                      <select
                        className={inputCls}
                        value={draft.hero.titleSize || 'large'}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            hero: {
                              ...p.hero,
                              titleSize: e.target.value as 'normal' | 'large' | 'xlarge',
                            },
                          }))
                        }
                      >
                        <option value="normal">Standard</option>
                        <option value="large">Grand (recommandé)</option>
                        <option value="xlarge">Très grand</option>
                      </select>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className={`${labelCls} mb-0`}>Points forts sous les boutons (max 4)</label>
                      <span className="text-[11px] font-mono text-slate-400">
                        {(draft.hero.highlights || []).length}/4
                      </span>
                    </div>
                    <div className="space-y-2">
                      {(draft.hero.highlights || []).map((item, idx) => (
                        <div key={`${idx}`} className="flex items-center gap-2">
                          <input
                            type="text"
                            className={`${inputCls} py-1.5 text-xs`}
                            value={item}
                            onChange={(e) =>
                              setDraft((p) => ({
                                ...p,
                                hero: {
                                  ...p.hero,
                                  highlights: (p.hero.highlights || []).map((h, i) =>
                                    i === idx ? e.target.value : h
                                  ),
                                },
                              }))
                            }
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setDraft((p) => ({
                                ...p,
                                hero: {
                                  ...p.hero,
                                  highlights: (p.hero.highlights || []).filter((_, i) => i !== idx),
                                },
                              }))
                            }
                            className="p-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                            title="Retirer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                    {(draft.hero.highlights || []).length < 4 && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          className={`${inputCls} py-1.5 text-xs`}
                          value={newHighlight}
                          placeholder="Ex: Livraison 24h Abidjan"
                          onChange={(e) => setNewHighlight(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && newHighlight.trim()) {
                              e.preventDefault();
                              setDraft((p) => ({
                                ...p,
                                hero: {
                                  ...p.hero,
                                  highlights: [...(p.hero.highlights || []), newHighlight.trim()],
                                },
                              }));
                              setNewHighlight('');
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!newHighlight.trim()) return;
                            setDraft((p) => ({
                              ...p,
                              hero: {
                                ...p.hero,
                                highlights: [...(p.hero.highlights || []), newHighlight.trim()],
                              },
                            }));
                            setNewHighlight('');
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-teal-800 text-white text-xs font-semibold shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Ajouter
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Colonne 2 : Boutons d'appel à l'action (CTA) */}
                <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-5`}>
                  <div className="border-b border-slate-200 pb-3">
                    <h2 className="text-base font-bold text-slate-900">Boutons d’appel à l’action</h2>
                    <p className="text-xs text-slate-500">Libellés, styles visuels et destinations de chaque bouton.</p>
                  </div>

                  {/* Bouton Principal */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Bouton principal
                    </p>
                    <div>
                      <label className={labelCls}>Texte du bouton</label>
                      <input
                        type="text"
                        className={inputCls}
                        value={draft.hero.primaryCtaLabel}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            hero: { ...p.hero, primaryCtaLabel: e.target.value },
                          }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Destination</label>
                        <select
                          className={inputCls}
                          value={draft.hero.primaryCtaTarget}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              hero: {
                                ...p.hero,
                                primaryCtaTarget: e.target.value as CmsRouteTarget,
                              },
                            }))
                          }
                        >
                          {ROUTE_TARGET_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>Style visuel</label>
                        <select
                          className={inputCls}
                          value={draft.hero.primaryCtaStyle || 'solid'}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              hero: {
                                ...p.hero,
                                primaryCtaStyle: e.target.value as
                                  | 'solid'
                                  | 'teal'
                                  | 'white'
                                  | 'outline',
                              },
                            }))
                          }
                        >
                          <option value="solid">Noir classique</option>
                          <option value="teal">Émeraude (accent)</option>
                          <option value="white">Blanc contrasté</option>
                          <option value="outline">Contour</option>
                        </select>
                      </div>
                    </div>
                    {draft.hero.primaryCtaTarget === 'catalog' && (
                      <div>
                        <label className={labelCls}>Ouvrir directement la catégorie</label>
                        <select
                          className={inputCls}
                          value={draft.hero.primaryCtaCategoryId || 'ALL'}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              hero: { ...p.hero, primaryCtaCategoryId: e.target.value },
                            }))
                          }
                        >
                          <option value="ALL">Tout le catalogue</option>
                          {data.categories
                            .filter((c) => c.isActive)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.hero.primaryCtaShowIcon ?? true}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            hero: { ...p.hero, primaryCtaShowIcon: e.target.checked },
                          }))
                        }
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                      />
                      Afficher l’icône flèche →
                    </label>
                  </div>

                  {/* Bouton Secondaire */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Bouton secondaire (optionnel)
                    </p>
                    <div>
                      <label className={labelCls}>Texte (laisser vide pour masquer)</label>
                      <input
                        type="text"
                        className={inputCls}
                        value={draft.hero.secondaryCtaLabel}
                        placeholder="Ex: Suivre un colis"
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            hero: { ...p.hero, secondaryCtaLabel: e.target.value },
                          }))
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Destination</label>
                        <select
                          className={inputCls}
                          value={draft.hero.secondaryCtaTarget}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              hero: {
                                ...p.hero,
                                secondaryCtaTarget: e.target.value as CmsRouteTarget,
                              },
                            }))
                          }
                        >
                          {ROUTE_TARGET_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>Style visuel</label>
                        <select
                          className={inputCls}
                          value={draft.hero.secondaryCtaStyle || 'link'}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              hero: {
                                ...p.hero,
                                secondaryCtaStyle: e.target.value as 'link' | 'outline' | 'soft',
                              },
                            }))
                          }
                        >
                          <option value="link">Lien souligné</option>
                          <option value="outline">Bouton contour</option>
                          <option value="soft">Bouton discret</option>
                        </select>
                      </div>
                    </div>
                    {draft.hero.secondaryCtaTarget === 'catalog' && (
                      <div>
                        <label className={labelCls}>Ouvrir directement la catégorie</label>
                        <select
                          className={inputCls}
                          value={draft.hero.secondaryCtaCategoryId || 'ALL'}
                          onChange={(e) =>
                            setDraft((p) => ({
                              ...p,
                              hero: { ...p.hero, secondaryCtaCategoryId: e.target.value },
                            }))
                          }
                        >
                          <option value="ALL">Tout le catalogue</option>
                          {data.categories
                            .filter((c) => c.isActive)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                {/* Colonne 3 : Image de fond & Mise en page */}
                <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                  <div className="border-b border-slate-200 pb-3">
                    <h2 className="text-base font-bold text-slate-900">Image de fond & mise en page</h2>
                    <p className="text-xs text-slate-500">Disposition, cadrage, thème et voile de contraste.</p>
                  </div>

                  <div>
                    <label className={labelCls}>Disposition du Hero</label>
                    <select
                      className={inputCls}
                      value={draft.hero.layout || 'split'}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          hero: {
                            ...p.hero,
                            layout: e.target.value as 'split' | 'split_reversed' | 'background',
                          },
                        }))
                      }
                    >
                      <option value="split">Split (texte gauche / image droite)</option>
                      <option value="split_reversed">Split inversé (image gauche / texte droite)</option>
                      <option value="background">Image de fond plein cadre (immersif)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Thème / Ambiance</label>
                      <select
                        className={inputCls}
                        value={draft.hero.themeVariant || 'light'}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            hero: {
                              ...p.hero,
                              themeVariant: e.target.value as 'light' | 'dark' | 'teal',
                            },
                          }))
                        }
                      >
                        <option value="light">Clair (blanc)</option>
                        <option value="dark">Sombre (noir)</option>
                        <option value="teal">Émeraude (BabiSource)</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Hauteur du bandeau</label>
                      <select
                        className={inputCls}
                        value={draft.hero.minHeight || 'standard'}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            hero: {
                              ...p.hero,
                              minHeight: e.target.value as 'compact' | 'standard' | 'tall',
                            },
                          }))
                        }
                      >
                        <option value="compact">Compact</option>
                        <option value="standard">Standard</option>
                        <option value="tall">Grand (immersif)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className={labelCls}>Image de fond / visuelle</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        className={inputCls}
                        value={draft.hero.imageUrl}
                        onChange={(e) =>
                          setDraft((p) => ({ ...p, hero: { ...p.hero, imageUrl: e.target.value } }))
                        }
                        placeholder="/src/assets/images/... ou https://..."
                      />
                      <motion.button
                        type="button"
                        onClick={() =>
                          openImagePicker(
                            'Choisir l’image de fond du Hero',
                            draft.hero.imageUrl,
                            (url) => setDraft((p) => ({ ...p, hero: { ...p.hero, imageUrl: url } }))
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-white hover:border-teal-500 text-xs font-semibold text-slate-800 shrink-0"
                        whileHover={buttonHover}
                        whileTap={buttonTap}
                      >
                        <ImageIcon className="w-4 h-4" />
                        Choisir
                      </motion.button>
                    </div>
                    <div className="grid grid-cols-4 gap-2 mt-2.5">
                      {BUILTIN_STOREFRONT_IMAGES.slice(0, 4).map((img) => {
                        const selected = draft.hero.imageUrl === img.url;
                        return (
                          <button
                            key={img.url}
                            type="button"
                            onClick={() =>
                              setDraft((p) => ({ ...p, hero: { ...p.hero, imageUrl: img.url } }))
                            }
                            className={`relative aspect-[4/3] rounded-lg overflow-hidden border transition-all ${
                              selected
                                ? 'border-teal-600 ring-2 ring-teal-500/40'
                                : 'border-slate-200 hover:border-teal-500'
                            }`}
                            title={img.label}
                          >
                            <img src={img.url} alt={img.label} className="w-full h-full object-cover" />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className={labelCls}>Cadrage de l’image (point focal)</label>
                    <select
                      className={inputCls}
                      value={draft.hero.imagePosition || 'center'}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          hero: {
                            ...p.hero,
                            imagePosition: e.target.value as
                              | 'center'
                              | 'top'
                              | 'bottom'
                              | 'left'
                              | 'right',
                          },
                        }))
                      }
                    >
                      <option value="center">Centre</option>
                      <option value="top">Haut</option>
                      <option value="bottom">Bas</option>
                      <option value="left">Gauche</option>
                      <option value="right">Droite</option>
                    </select>
                  </div>

                  {draft.hero.layout === 'background' && (
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className={`${labelCls} mb-0`}>
                          Opacité du voile de lisibilité
                        </label>
                        <span className="text-xs font-mono font-semibold text-teal-800">
                          {draft.hero.overlayOpacity ?? 55}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={85}
                        step={5}
                        value={draft.hero.overlayOpacity ?? 55}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            hero: { ...p.hero, overlayOpacity: Number(e.target.value) },
                          }))
                        }
                        className="w-full accent-teal-700"
                      />
                    </div>
                  )}

                  <div>
                    <label className={labelCls}>Texte alternatif (accessibilité / SEO)</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.hero.imageAlt}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, hero: { ...p.hero, imageAlt: e.target.value } }))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. CATÉGORIES & IMAGES */}
          {activeTab === 'categories' && (
            <div className="space-y-6">
              <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4`}>
                <div>
                  <label className={labelCls}>Titre de la section</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.categoriesSection.title}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        categoriesSection: { ...p.categoriesSection, title: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Sous-titre</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.categoriesSection.subtitle}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        categoriesSection: { ...p.categoriesSection, subtitle: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Lien global en-tête</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.categoriesSection.ctaLabel}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        categoriesSection: { ...p.categoriesSection, ctaLabel: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Bouton sur chaque carte</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.categoriesSection.cardCtaLabel ?? 'Explorer'}
                    placeholder="Explorer"
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        categoriesSection: { ...p.categoriesSection, cardCtaLabel: e.target.value },
                      }))
                    }
                  />
                </div>
              </div>

              {/* Aperçu en direct de la grille catégories */}
              <div className={`${ELEVATED_TABLE_CARD} p-5 bg-slate-50/70 space-y-3`}>
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Aperçu en direct sur la marketplace ({orderedCategories.filter((x) => x.override.visible).length} visibles)
                  </p>
                </div>
                <HomeCategoriesSection
                  categories={storefrontCategoriesPreview}
                  products={publishedProductsPreview}
                  title={draft.categoriesSection.title}
                  subtitle={draft.categoriesSection.subtitle}
                  ctaLabel={draft.categoriesSection.ctaLabel}
                  cardCtaLabel={draft.categoriesSection.cardCtaLabel}
                  overrides={draft.categoriesSection.overrides}
                  onSelectCategory={() => {}}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {orderedCategories.map(({ cat, override, idx }, listPos) => {
                  const fallbackProductImg =
                    data.products.find((p) => p.categoryId === cat.id && p.imageUrl)?.imageUrl || '';
                  const previewImg = override.imageUrl || fallbackProductImg;
                  const productCount = publishedProductsPreview.filter(
                    (p) => p.categoryId === cat.id
                  ).length;
                  const hasCustom = Boolean(
                    override.title?.trim() || override.description?.trim() || override.imageUrl?.trim()
                  );
                  return (
                    <motion.div
                      key={cat.id}
                      whileHover={cardHover}
                      className={`${ELEVATED_SURFACE} rounded-2xl overflow-hidden flex flex-col`}
                    >
                      <div className="relative h-40 bg-slate-100">
                        {previewImg ? (
                          <img
                            src={previewImg}
                            alt={override.title || cat.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-400 text-xs">
                            Image auto depuis le 1er produit
                          </div>
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                        <div className="absolute top-3 left-3 flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-mono">
                            {productCount} produit{productCount > 1 ? 's' : ''}
                          </span>
                          {hasCustom && (
                            <span className="px-2 py-0.5 rounded-md bg-teal-600/90 text-white text-[10px] font-semibold">
                              Personnalisée
                            </span>
                          )}
                        </div>
                        <div className="absolute top-3 right-3 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => moveCategory(listPos, -1)}
                            disabled={listPos === 0}
                            className="p-1.5 rounded-md bg-white/95 text-slate-800 hover:bg-white disabled:opacity-40 shadow"
                            title="Déplacer avant"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveCategory(listPos, 1)}
                            disabled={listPos === orderedCategories.length - 1}
                            className="p-1.5 rounded-md bg-white/95 text-slate-800 hover:bg-white disabled:opacity-40 shadow"
                            title="Déplacer après"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateCategoryOverride(cat.id, idx, { visible: !override.visible })
                            }
                            className={`px-2 py-1 rounded-md text-[11px] font-semibold shadow ${
                              override.visible
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-700 text-white'
                            }`}
                          >
                            {override.visible ? 'Visible' : 'Masquée'}
                          </button>
                        </div>
                        <div className="absolute bottom-3 left-4 text-white">
                          <p className="text-[11px] font-mono opacity-80">{cat.slug}</p>
                          <p className="font-bold text-base leading-tight">
                            {override.title || cat.name}
                          </p>
                        </div>
                      </div>

                      <div className="p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                          <span className="text-[11px] text-slate-500">
                            Origine catalogue : <strong className="text-slate-700">{cat.name}</strong>
                          </span>
                          {hasCustom && (
                            <button
                              type="button"
                              onClick={() => resetCategoryOverride(cat.id, idx)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-teal-800"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Réinitialiser
                            </button>
                          )}
                        </div>

                        <div>
                          <label className={labelCls}>Titre affiché (optionnel)</label>
                          <input
                            type="text"
                            className={inputCls}
                            value={override.title || ''}
                            placeholder={cat.name}
                            onChange={(e) =>
                              updateCategoryOverride(cat.id, idx, { title: e.target.value })
                            }
                          />
                        </div>

                        <div>
                          <label className={labelCls}>Description affichée (optionnelle)</label>
                          <textarea
                            rows={2}
                            className={inputCls}
                            value={override.description || ''}
                            placeholder={cat.description || 'Description de la catégorie'}
                            onChange={(e) =>
                              updateCategoryOverride(cat.id, idx, { description: e.target.value })
                            }
                          />
                        </div>

                        <div>
                          <label className={labelCls}>Image de couverture</label>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              className={inputCls}
                              value={override.imageUrl || ''}
                              placeholder="Auto (1er produit) ou URL..."
                              onChange={(e) =>
                                updateCategoryOverride(cat.id, idx, { imageUrl: e.target.value })
                              }
                            />
                            <button
                              type="button"
                              onClick={() =>
                                openImagePicker(
                                  `Image pour « ${cat.name} »`,
                                  override.imageUrl || fallbackProductImg,
                                  (url) => updateCategoryOverride(cat.id, idx, { imageUrl: url })
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:border-teal-500 text-xs font-semibold text-slate-700 shrink-0"
                              title="Choisir dans la bibliothèque"
                            >
                              <ImageIcon className="w-4 h-4" />
                              Choisir
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5 mt-2 overflow-x-auto pb-1">
                            {BUILTIN_STOREFRONT_IMAGES.slice(0, 6).map((img) => {
                              const active = override.imageUrl === img.url;
                              return (
                                <button
                                  key={img.url}
                                  type="button"
                                  onClick={() =>
                                    updateCategoryOverride(cat.id, idx, { imageUrl: img.url })
                                  }
                                  className={`w-11 h-8 rounded-md overflow-hidden border shrink-0 transition-all ${
                                    active
                                      ? 'border-teal-600 ring-2 ring-teal-500/40'
                                      : 'border-slate-200 hover:border-teal-500'
                                  }`}
                                  title={img.label}
                                >
                                  <img src={img.url} alt={img.label} className="w-full h-full object-cover" />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. COLLECTIONS DE PRODUITS */}
          {activeTab === 'collections' && (
            <div className="space-y-6">
              <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Gestion des collections de produits
                    </h2>
                    <p className="text-xs text-slate-500">
                      Créez des sélections thématiques avec image, textes, redirection catégorie et association directe de produits publiés.
                    </p>
                  </div>
                  <motion.button
                    type="button"
                    onClick={addCollection}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold shadow-sm shrink-0"
                    whileHover={buttonHover}
                    whileTap={buttonTap}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter une collection
                  </motion.button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div>
                    <label className={labelCls}>Titre de section</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.collectionsSection.title}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          collectionsSection: { ...p.collectionsSection, title: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Sous-titre</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.collectionsSection.subtitle}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          collectionsSection: { ...p.collectionsSection, subtitle: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Libellé lien droit</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.collectionsSection.ctaLabel}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          collectionsSection: { ...p.collectionsSection, ctaLabel: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Disposition en colonnes</label>
                    <select
                      className={inputCls}
                      value={draft.collectionsSection.columns || 'auto'}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          collectionsSection: {
                            ...p.collectionsSection,
                            columns: e.target.value as 'auto' | '2' | '3',
                          },
                        }))
                      }
                    >
                      <option value="auto">Automatique</option>
                      <option value="2">2 colonnes larges</option>
                      <option value="3">3 colonnes</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Aperçu en direct des collections */}
              <div className={`${ELEVATED_TABLE_CARD} p-5 bg-slate-50/70 space-y-3`}>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Aperçu en direct sur la marketplace ({draft.collectionsSection.items.filter((c) => c.visible).length} visibles)
                </p>
                <HomeCollectionsSection
                  title={draft.collectionsSection.title}
                  subtitle={draft.collectionsSection.subtitle}
                  ctaLabel={draft.collectionsSection.ctaLabel}
                  columns={draft.collectionsSection.columns}
                  items={draft.collectionsSection.items}
                  products={publishedProductsPreview}
                  onSelectTargetCategory={() => {}}
                  onViewAll={() => {}}
                  previewMode
                />
              </div>

              <div className="space-y-4">
                {draft.collectionsSection.items.map((col, idx) => {
                  const selectedIds = col.productIds || [];
                  const isPickerOpen = collectionProductPickerId === col.id;
                  const filteredCatalogProducts = publishedProductsPreview.filter((prod) => {
                    const q = collectionProductQuery.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      prod.name.toLowerCase().includes(q) ||
                      prod.categoryName.toLowerCase().includes(q) ||
                      prod.brand.toLowerCase().includes(q)
                    );
                  });

                  return (
                    <div
                      key={col.id}
                      className={`${ELEVATED_SURFACE} rounded-2xl p-5 space-y-5`}
                    >
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                        <div className="lg:col-span-4 space-y-2.5">
                          <div className="relative aspect-[16/10] rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                            {col.imageUrl && isSafeCmsUrl(col.imageUrl) ? (
                              <img
                                src={col.imageUrl}
                                alt={col.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-400 text-xs">
                                Pas d’image
                              </div>
                            )}
                            {col.badge && (
                              <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-white/95 text-slate-900 text-[10px] font-semibold shadow">
                                {col.badge}
                              </span>
                            )}
                            {selectedIds.length > 0 && (
                              <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/75 text-white text-[10px] font-mono">
                                <Package className="w-3 h-3" />
                                {selectedIds.length} produit{selectedIds.length > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              className={`${inputCls} text-xs`}
                              value={col.imageUrl}
                              onChange={(e) => updateCollection(col.id, { imageUrl: e.target.value })}
                              placeholder="URL image..."
                            />
                            <button
                              type="button"
                              onClick={() =>
                                openImagePicker(`Image : ${col.title}`, col.imageUrl, (url) =>
                                  updateCollection(col.id, { imageUrl: url })
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 rounded-lg border border-slate-300 bg-slate-50 hover:border-teal-500 text-xs font-semibold text-slate-700 shrink-0"
                              title="Bibliothèque d’images"
                            >
                              <ImageIcon className="w-4 h-4" />
                            </button>
                          </div>
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                            {BUILTIN_STOREFRONT_IMAGES.slice(0, 6).map((img) => {
                              const active = col.imageUrl === img.url;
                              return (
                                <button
                                  key={img.url}
                                  type="button"
                                  onClick={() => updateCollection(col.id, { imageUrl: img.url })}
                                  className={`w-11 h-8 rounded-md overflow-hidden border shrink-0 transition-all ${
                                    active
                                      ? 'border-teal-600 ring-2 ring-teal-500/40'
                                      : 'border-slate-200 hover:border-teal-500'
                                  }`}
                                  title={img.label}
                                >
                                  <img src={img.url} alt={img.label} className="w-full h-full object-cover" />
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="lg:col-span-8 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-mono text-slate-400">#{idx + 1}</span>
                              <button
                                type="button"
                                onClick={() => moveCollection(idx, -1)}
                                disabled={idx === 0}
                                className="p-1 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-30"
                                title="Monter"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveCollection(idx, 1)}
                                disabled={idx === draft.collectionsSection.items.length - 1}
                                className="p-1 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-30"
                                title="Descendre"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => duplicateCollection(col)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:border-teal-500"
                              >
                                <Copy className="w-3.5 h-3.5" />
                                Dupliquer
                              </button>
                              <button
                                type="button"
                                onClick={() => updateCollection(col.id, { visible: !col.visible })}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                                  col.visible
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    : 'bg-slate-100 border-slate-300 text-slate-600'
                                }`}
                              >
                                {col.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                                {col.visible ? 'Visible' : 'Masquée'}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeCollection(col.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Supprimer
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className={labelCls}>Titre de la collection</label>
                              <input
                                type="text"
                                className={inputCls}
                                value={col.title}
                                onChange={(e) => updateCollection(col.id, { title: e.target.value })}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Badge</label>
                              <input
                                type="text"
                                className={inputCls}
                                value={col.badge}
                                onChange={(e) => updateCollection(col.id, { badge: e.target.value })}
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-2">
                              <label className={labelCls}>Sous-titre</label>
                              <input
                                type="text"
                                className={inputCls}
                                value={col.subtitle}
                                onChange={(e) => updateCollection(col.id, { subtitle: e.target.value })}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Catégorie cible</label>
                              <select
                                className={inputCls}
                                value={col.targetCategoryId}
                                onChange={(e) =>
                                  updateCollection(col.id, { targetCategoryId: e.target.value })
                                }
                              >
                                <option value="ALL">Tout le catalogue</option>
                                {data.categories
                                  .filter((c) => c.isActive)
                                  .map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                              </select>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-2">
                              <label className={labelCls}>Description</label>
                              <textarea
                                rows={2}
                                className={inputCls}
                                value={col.description}
                                onChange={(e) => updateCollection(col.id, { description: e.target.value })}
                              />
                            </div>
                            <div>
                              <label className={labelCls}>Bouton d’action</label>
                              <input
                                type="text"
                                className={inputCls}
                                value={col.ctaLabel}
                                onChange={(e) => updateCollection(col.id, { ctaLabel: e.target.value })}
                              />
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Sélection des produits de la collection */}
                      <div className="pt-4 border-t border-slate-200 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Package className="w-4 h-4 text-teal-700" />
                            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                              Produits associés ({selectedIds.length})
                            </h3>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (isPickerOpen) {
                                setCollectionProductPickerId(null);
                              } else {
                                setCollectionProductPickerId(col.id);
                                setCollectionProductQuery('');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:border-teal-500 text-xs font-semibold text-slate-800"
                          >
                            {isPickerOpen ? 'Fermer la sélection' : 'Gérer les produits'}
                          </button>
                        </div>

                        {selectedIds.length > 0 && !isPickerOpen && (
                          <div className="flex flex-wrap gap-2">
                            {selectedIds.map((pid) => {
                              const prod = publishedProductsPreview.find((p) => p.id === pid);
                              if (!prod) return null;
                              return (
                                <span
                                  key={pid}
                                  className="inline-flex items-center gap-2 pl-1 pr-2 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-800"
                                >
                                  {prod.imageUrl ? (
                                    <img
                                      src={prod.imageUrl}
                                      alt={prod.name}
                                      className="w-6 h-6 rounded object-cover"
                                    />
                                  ) : (
                                    <Package className="w-4 h-4 text-slate-400" />
                                  )}
                                  <span className="truncate max-w-[160px]">{prod.name}</span>
                                  <span className="font-mono text-[10px] text-teal-800">
                                    {formatXOF(prod.publicPriceXof)}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleCollectionProduct(col.id, pid)}
                                    className="text-slate-400 hover:text-red-600"
                                    title="Retirer de la collection"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        {isPickerOpen && (
                          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
                            <div className="relative">
                              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                className={`${inputCls} pl-9 py-1.5 text-xs`}
                                value={collectionProductQuery}
                                onChange={(e) => setCollectionProductQuery(e.target.value)}
                                placeholder="Rechercher un produit publié par nom, marque ou catégorie..."
                              />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                              {filteredCatalogProducts.map((prod) => {
                                const checked = selectedIds.includes(prod.id);
                                return (
                                  <button
                                    key={prod.id}
                                    type="button"
                                    onClick={() => toggleCollectionProduct(col.id, prod.id)}
                                    className={`flex items-center gap-2.5 p-2 rounded-lg border text-left transition-all ${
                                      checked
                                        ? 'bg-teal-50 border-teal-500 shadow-xs'
                                        : 'bg-white border-slate-200 hover:border-teal-400'
                                    }`}
                                  >
                                    <div className="w-10 h-10 rounded-md overflow-hidden bg-slate-100 shrink-0">
                                      {prod.imageUrl ? (
                                        <img
                                          src={prod.imageUrl}
                                          alt={prod.name}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <div className="w-full h-full flex items-center justify-center text-slate-400">
                                          <Package className="w-4 h-4" />
                                        </div>
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-semibold text-slate-900 truncate">
                                        {prod.name}
                                      </p>
                                      <p className="text-[11px] font-mono text-teal-800">
                                        {formatXOF(prod.publicPriceXof)}
                                      </p>
                                    </div>
                                    <span
                                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                                        checked
                                          ? 'bg-teal-700 border-teal-700 text-white'
                                          : 'border-slate-300 bg-white'
                                      }`}
                                    >
                                      {checked && <Check className="w-3.5 h-3.5" />}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 5. RÉASSURANCE, VEDETTES & ARRIVAGES */}
          {activeTab === 'sections_copy' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                  <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-2.5">
                    Sélection vedette
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Titre</label>
                      <input
                        type="text"
                        className={inputCls}
                        value={draft.featuredSection.title}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            featuredSection: { ...p.featuredSection, title: e.target.value },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Nombre max d’articles</label>
                      <input
                        type="number"
                        min={1}
                        max={18}
                        className={inputCls}
                        value={draft.featuredSection.maxItems}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            featuredSection: {
                              ...p.featuredSection,
                              maxItems: Math.max(1, Math.min(18, Number(e.target.value) || 6)),
                            },
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>Sous-titre</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.featuredSection.subtitle}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          featuredSection: { ...p.featuredSection, subtitle: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Libellé bouton</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.featuredSection.ctaLabel}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          featuredSection: { ...p.featuredSection, ctaLabel: e.target.value },
                        }))
                      }
                    />
                  </div>
                </div>

                <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                  <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-2.5">
                    Nouveaux arrivages
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Sur-titre</label>
                      <input
                        type="text"
                        className={inputCls}
                        value={draft.arrivalsSection.eyebrow}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            arrivalsSection: { ...p.arrivalsSection, eyebrow: e.target.value },
                          }))
                        }
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Nombre max d’articles</label>
                      <input
                        type="number"
                        min={1}
                        max={12}
                        className={inputCls}
                        value={draft.arrivalsSection.maxItems}
                        onChange={(e) =>
                          setDraft((p) => ({
                            ...p,
                            arrivalsSection: {
                              ...p.arrivalsSection,
                              maxItems: Math.max(1, Math.min(12, Number(e.target.value) || 3)),
                            },
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>Titre</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.arrivalsSection.title}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          arrivalsSection: { ...p.arrivalsSection, title: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Libellé lien</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.arrivalsSection.ctaLabel}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          arrivalsSection: { ...p.arrivalsSection, ctaLabel: e.target.value },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>

              <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">Bloc engagements & réassurance</h2>
                    <p className="text-xs text-slate-500">Arguments clés affichés sous forme de cartes avec icônes.</p>
                  </div>
                  <motion.button
                    type="button"
                    onClick={addFeature}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
                    whileHover={buttonHover}
                    whileTap={buttonTap}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter un argument
                  </motion.button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>Titre du bloc</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.featuresSection.title}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          featuresSection: { ...p.featuresSection, title: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Sous-titre du bloc</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.featuresSection.subtitle}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          featuresSection: { ...p.featuresSection, subtitle: e.target.value },
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {draft.featuresSection.items.map((feat) => (
                    <div
                      key={feat.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <select
                          className={`${inputCls} w-48 py-1.5 text-xs`}
                          value={feat.icon}
                          onChange={(e) =>
                            updateFeature(feat.id, { icon: e.target.value as CmsFeatureIconKey })
                          }
                        >
                          {FEATURE_ICON_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => removeFeature(feat.id)}
                          className="p-1.5 rounded-md border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                          title="Supprimer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        className={inputCls}
                        value={feat.title}
                        placeholder="Titre de l’engagement"
                        onChange={(e) => updateFeature(feat.id, { title: e.target.value })}
                      />
                      <textarea
                        rows={2}
                        className={inputCls}
                        value={feat.description}
                        placeholder="Description"
                        onChange={(e) => updateFeature(feat.id, { description: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 6. NEWSLETTER & PIED DE PAGE */}
          {activeTab === 'newsletter_footer' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-2.5">
                  Section Newsletter
                </h2>
                <div>
                  <label className={labelCls}>Sur-titre</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.newsletterSection.eyebrow}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        newsletterSection: { ...p.newsletterSection, eyebrow: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Titre principal</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.newsletterSection.title}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        newsletterSection: { ...p.newsletterSection, title: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Description</label>
                  <textarea
                    rows={3}
                    className={inputCls}
                    value={draft.newsletterSection.description}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        newsletterSection: { ...p.newsletterSection, description: e.target.value },
                      }))
                    }
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Placeholder e-mail</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.newsletterSection.placeholder}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          newsletterSection: { ...p.newsletterSection, placeholder: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Texte du bouton</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.newsletterSection.buttonLabel}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          newsletterSection: { ...p.newsletterSection, buttonLabel: e.target.value },
                        }))
                      }
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Libellé centre d’intérêt</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.newsletterSection.interestLabel}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        newsletterSection: { ...p.newsletterSection, interestLabel: e.target.value },
                      }))
                    }
                  />
                </div>
              </div>

              <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4`}>
                <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-2.5">
                  Pied de page (Footer)
                </h2>
                <div>
                  <label className={labelCls}>Présentation de la marque</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={draft.footer.tagline}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, footer: { ...p.footer, tagline: e.target.value } }))
                    }
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Adresse / Zone</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.footer.address}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, footer: { ...p.footer, address: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Téléphone affiché</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.footer.phone}
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, footer: { ...p.footer, phone: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>WhatsApp (optionnel)</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.footer.whatsapp}
                      placeholder="+225 07..."
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, footer: { ...p.footer, whatsapp: e.target.value } }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>E-mail support (optionnel)</label>
                    <input
                      type="email"
                      className={inputCls}
                      value={draft.footer.email}
                      placeholder="contact@babisource.ci"
                      onChange={(e) =>
                        setDraft((p) => ({ ...p, footer: { ...p.footer, email: e.target.value } }))
                      }
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Titre bloc paiements</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.footer.paymentNoticeTitle}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          footer: { ...p.footer, paymentNoticeTitle: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Mention devise</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.footer.currencyNote}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          footer: { ...p.footer, currencyNote: e.target.value },
                        }))
                      }
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Ligne paiement 1</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.footer.paymentLine1}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        footer: { ...p.footer, paymentLine1: e.target.value },
                      }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>Ligne paiement 2</label>
                  <input
                    type="text"
                    className={inputCls}
                    value={draft.footer.paymentLine2}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        footer: { ...p.footer, paymentLine2: e.target.value },
                      }))
                    }
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Copyright</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.footer.copyright}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          footer: { ...p.footer, copyright: e.target.value },
                        }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Mention inférieure</label>
                    <input
                      type="text"
                      className={inputCls}
                      value={draft.footer.bottomNotice}
                      onChange={(e) =>
                        setDraft((p) => ({
                          ...p,
                          footer: { ...p.footer, bottomNotice: e.target.value },
                        }))
                      }
                    />
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.footer.showAdminLink}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        footer: { ...p.footer, showAdminLink: e.target.checked },
                      }))
                    }
                    className="rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                  />
                  Afficher le lien discret « Espace équipe »
                </label>
              </div>
            </div>
          )}

          {/* 7. ORDRE & VISIBILITÉ DES SECTIONS */}
          {activeTab === 'layout' && (
            <div className={`${ELEVATED_SURFACE} rounded-2xl p-6 space-y-4 max-w-3xl`}>
              <div className="border-b border-slate-200 pb-3">
                <h2 className="text-base font-bold text-slate-900">Structure de la page d’accueil</h2>
                <p className="text-xs text-slate-500">
                  Réorganisez l’ordre d’affichage ou masquez temporairement une section sans perdre son contenu.
                </p>
              </div>

              <div className="space-y-2.5">
                {draft.sectionsOrder.map((key, idx) => {
                  const enabled = draft.sectionsEnabled[key];
                  return (
                    <div
                      key={key}
                      className={`flex items-center justify-between gap-4 rounded-xl border p-3.5 transition-all ${
                        enabled
                          ? 'bg-white border-slate-300 shadow-sm'
                          : 'bg-slate-50 border-slate-200 opacity-70'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-slate-900 text-white text-xs font-mono font-bold inline-flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {CMS_SECTION_LABELS[key]}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">{key}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveSection(idx, -1)}
                          disabled={idx === 0}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-30"
                          title="Monter"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveSection(idx, 1)}
                          disabled={idx === draft.sectionsOrder.length - 1}
                          className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-30"
                          title="Descendre"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleSectionEnabled(key)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                            enabled
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : 'bg-slate-200 border-slate-300 text-slate-600'
                          }`}
                        >
                          {enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          {enabled ? 'Visible' : 'Masquée'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      {/* Modale Bibliothèque d'images & URL */}
      <AnimatePresence>
        {picker.open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPicker((p) => ({ ...p, open: false }))}
            className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900">{picker.label}</h3>
                  <p className="text-xs text-slate-500">
                    Sélectionnez un visuel optimisé intégré ou collez une URL d’image (https:// ou /...).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPicker((p) => ({ ...p, open: false }))}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-5 max-h-[70vh] overflow-y-auto">
                <div className="flex gap-2">
                  <input
                    type="text"
                    className={inputCls}
                    value={pickerUrlInput}
                    onChange={(e) => setPickerUrlInput(e.target.value)}
                    placeholder="https://exemple.com/image.webp ou /src/assets/images/..."
                  />
                  <button
                    type="button"
                    onClick={() => applyPickerUrl(pickerUrlInput)}
                    className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-teal-800 text-white text-xs font-semibold shrink-0"
                  >
                    Appliquer URL
                  </button>
                </div>

                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
                    Visuels intégrés BabiSource ({BUILTIN_STOREFRONT_IMAGES.length})
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {BUILTIN_STOREFRONT_IMAGES.map((img) => {
                      const selected = picker.currentUrl === img.url;
                      return (
                        <button
                          key={img.url}
                          type="button"
                          onClick={() => applyPickerUrl(img.url)}
                          className={`group rounded-xl overflow-hidden border text-left transition-all ${
                            selected
                              ? 'border-teal-600 ring-2 ring-teal-500/40 shadow-md'
                              : 'border-slate-200 hover:border-teal-500 hover:shadow-md'
                          }`}
                        >
                          <div className="aspect-[4/3] bg-slate-100 overflow-hidden">
                            <img
                              src={img.url}
                              alt={img.label}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            />
                          </div>
                          <div className="p-2 bg-white">
                            <p className="text-[11px] font-semibold text-slate-900 truncate">
                              {img.label}
                            </p>
                            <p className="text-[10px] text-slate-500">{img.category}</p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
