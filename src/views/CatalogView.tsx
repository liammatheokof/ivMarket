import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Eye,
  RefreshCw,
  Link2,
  ShieldCheck,
  AlertTriangle,
  MessageSquare,
  FileSpreadsheet,
} from 'lucide-react';
import {
  formatDateTime,
  formatXOF,
  type DuplicateMatch,
  type PublicationStatus,
} from '../../shared/types.ts';
import { api, type BootstrapPayload, type EnrichedOffer } from '../lib/api.ts';
import { Drawer, Modal } from '../components/ModalDrawer.tsx';
import {
  ProductThumb,
  PublicationStatusText,
  StockStatusText,
} from '../components/StatusText.tsx';
import { WhatsAppModal } from '../components/WhatsAppModal.tsx';
// Chargé seulement à la première ouverture (chunk séparé du catalogue).
const ImportExportModal = lazy(() =>
  import('../components/catalog/ImportExportModal.tsx').then((m) => ({ default: m.ImportExportModal }))
);
import { BrandsPanel } from '../components/catalog/BrandsPanel.tsx';
import { ProductMediaAndVariants } from '../components/catalog/ProductMediaAndVariants.tsx';

export function CatalogView({
  data,
  onRefresh,
  notify,
  initialSubTab = 'PRODUCTS',
}: {
  data: BootstrapPayload;
  onRefresh: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
  initialSubTab?: 'PRODUCTS' | 'STOCKS' | 'CATEGORIES' | 'BRANDS';
}) {
  const [subTab, setSubTab] = useState<'PRODUCTS' | 'STOCKS' | 'CATEGORIES' | 'BRANDS'>(initialSubTab);
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [selectedProdId, setSelectedProdId] = useState<string | null>(null);
  const [previewClientProdId, setPreviewClientProdId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [attachOfferOpen, setAttachOfferOpen] = useState(false);
  const [checkOffer, setCheckOffer] = useState<EnrichedOffer | null>(null);
  const [waContext, setWaContext] = useState<{ supplierId: string; supplierName: string } | null>(null);
  const [sweeping, setSweeping] = useState(false);
  // Sélections actions groupées
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [selectedOfferIds, setSelectedOfferIds] = useState<string[]>([]);
  const [bulkPct, setBulkPct] = useState<number>(5);
  const [bulkTargetCat, setBulkTargetCat] = useState<string>('');
  const [bulkTargetBrand, setBulkTargetBrand] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [stockFilter, setStockFilter] = useState<'ALL' | 'OUT_OF_STOCK' | 'LOW_STOCK' | 'STALE'>('ALL');

  // Détection de doublons temps réel
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [prodForm, setProdForm] = useState({
    name: '',
    sku: '',
    brand: '',
    barcode: '',
    categoryId: data.categories[0]?.id || 'cat-acc',
    description: '',
    variantLabel: 'Standard',
    publicPriceXof: 12000,
    publicationStatus: 'DRAFT' as PublicationStatus,
    imageAuthorized: false,
    supplierId: data.suppliers.find((s) => s.status === 'ACTIVE')?.id || '',
    purchasePriceXof: 6500,
    declaredQty: 10,
    verifiedNow: false,
    priority: 1 as 1 | 2 | 3,
    preparationDelayHours: 3,
    originCountry: '',
    batchNumber: '',
    expiryDate: '',
  });

  const [offerForm, setOfferForm] = useState({
    supplierId: '',
    supplierReference: '',
    purchasePriceXof: 6000,
    declaredQty: 10,
    verifiedNow: false,
    priority: 2 as 1 | 2 | 3,
    preparationDelayHours: 3,
    variantNotes: '',
  });

  const [stockCheckForm, setStockCheckForm] = useState({
    declaredQty: 0,
    verifiedQty: 0,
    purchasePriceXof: 0,
    source: 'PHONE' as 'PHONE' | 'WHATSAPP' | 'PORTAL' | 'IN_PERSON',
    note: '',
  });

  const [catForm, setCatForm] = useState({
    name: '',
    description: '',
    defaultMarginPct: 38,
    stockValidityHours: 24,
    requiresComplianceCheck: false,
  });

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (!createOpen || prodForm.name.trim().length < 3) {
      setDuplicates([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .checkDuplicates({
          name: prodForm.name,
          brand: prodForm.brand,
          sku: prodForm.sku,
          categoryId: prodForm.categoryId,
          barcode: prodForm.barcode,
        })
        .then((res) => setDuplicates(res.matches))
        .catch(() => setDuplicates([]));
    }, 220);
    return () => clearTimeout(timer);
  }, [createOpen, prodForm.name, prodForm.brand, prodForm.sku, prodForm.categoryId, prodForm.barcode]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.products.filter((p) => {
      if (catFilter !== 'ALL' && p.categoryId !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q)
      );
    });
  }, [data.products, search, catFilter]);

  const selectedProduct = data.products.find((p) => p.id === selectedProdId) || null;
  const selectedOffers = selectedProduct ? data.offers.filter((o) => o.productId === selectedProduct.id) : [];
  const previewProduct = data.products.find((p) => p.id === previewClientProdId) || null;
  const selectedCategory = prodForm.categoryId
    ? data.categories.find((c) => c.id === prodForm.categoryId)
    : null;

  const liveMargin = prodForm.publicPriceXof - prodForm.purchasePriceXof;
  const liveMarginPct =
    prodForm.publicPriceXof > 0 ? Math.round((liveMargin / prodForm.publicPriceXof) * 100) : 0;

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createProduct({
        name: prodForm.name,
        sku: prodForm.sku || undefined,
        brand: prodForm.brand || 'Générique',
        barcode: prodForm.barcode,
        categoryId: prodForm.categoryId,
        description: prodForm.description,
        variantLabel: prodForm.variantLabel,
        publicPriceXof: prodForm.publicPriceXof,
        publicationStatus: prodForm.publicationStatus,
        imageAuthorized: prodForm.imageAuthorized,
        initialOffer: prodForm.supplierId
          ? {
              supplierId: prodForm.supplierId,
              purchasePriceXof: prodForm.purchasePriceXof,
              declaredQty: prodForm.declaredQty,
              verifiedNow: prodForm.verifiedNow,
              priority: prodForm.priority,
              preparationDelayHours: prodForm.preparationDelayHours,
            }
          : undefined,
        cosmeticCompliance: selectedCategory?.requiresComplianceCheck
          ? {
              originCountry: prodForm.originCountry || 'À vérifier',
              batchNumber: prodForm.batchNumber || 'EN ATTENTE',
              expiryDate: prodForm.expiryDate || '2027-12-31',
              ingredientsSummary: 'Composition à renseigner après réception étiquette.',
              verifiedByAdmin: false,
            }
          : null,
      });
      notify('success', `Produit centralisé « ${prodForm.name} » créé.`);
      setCreateOpen(false);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleAttachToExisting = (productId: string) => {
    setCreateOpen(false);
    setSelectedProdId(productId);
    setOfferForm({
      supplierId: prodForm.supplierId,
      supplierReference: '',
      purchasePriceXof: prodForm.purchasePriceXof,
      declaredQty: prodForm.declaredQty,
      verifiedNow: prodForm.verifiedNow,
      priority: 2,
      preparationDelayHours: prodForm.preparationDelayHours,
      variantNotes: prodForm.variantLabel,
    });
    setAttachOfferOpen(true);
  };

  const handleAttachOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;
    try {
      await api.attachOffer({
        productId: selectedProduct.id,
        supplierId: offerForm.supplierId,
        supplierReference: offerForm.supplierReference,
        purchasePriceXof: offerForm.purchasePriceXof,
        declaredQty: offerForm.declaredQty,
        verifiedNow: offerForm.verifiedNow,
        priority: offerForm.priority,
        preparationDelayHours: offerForm.preparationDelayHours,
        variantNotes: offerForm.variantNotes,
      });
      notify('success', 'Nouvelle offre fournisseur rattachée à la fiche centralisée.');
      setAttachOfferOpen(false);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const openStockCheck = (offer: EnrichedOffer) => {
    setCheckOffer(offer);
    setStockCheckForm({
      declaredQty: offer.declaredQty,
      verifiedQty: offer.verifiedQty > 0 ? offer.verifiedQty : offer.declaredQty,
      purchasePriceXof: offer.purchasePriceXof,
      source: 'PHONE',
      note: '',
    });
  };

  const handleSubmitStockCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkOffer) return;
    try {
      await api.checkStock(checkOffer.id, stockCheckForm);
      notify('success', 'Disponibilité et stock vérifié mis à jour.');
      setCheckOffer(null);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleSweepStale = async () => {
    setSweeping(true);
    try {
      const res = await api.sweepStaleStock();
      notify(
        'success',
        res.expiredCount > 0
          ? `${res.expiredCount} offre(s) passée(s) en À confirmer.`
          : 'Tous les stocks actifs sont à jour.'
      );
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setSweeping(false);
    }
  };

  const handleProductStatus = async (productId: string, publicationStatus: PublicationStatus) => {
    try {
      await api.updateProduct(productId, { publicationStatus });
      notify('success', 'Statut de publication mis à jour.');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleVerifyCompliance = async (productId: string) => {
    try {
      await api.updateProduct(productId, { verifyCompliance: true });
      notify('success', 'Conformité cosmétique validée (lot & date de péremption).');
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createCategory(catForm);
      notify('success', `Catégorie « ${catForm.name} » créée.`);
      setCatForm({ name: '', description: '', defaultMarginPct: 38, stockValidityHours: 24, requiresComplianceCheck: false });
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    }
  };

  const toggleProductSelection = (id: string) => {
    setSelectedProductIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAllProducts = () => {
    const visibleIds = filteredProducts.map((p) => p.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedProductIds.includes(id));
    setSelectedProductIds(allSelected ? [] : visibleIds);
  };

  const toggleOfferSelection = (id: string) => {
    setSelectedOfferIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const stockCounts = useMemo(() => {
    const out = data.offers.filter((o) => o.stockStatus === 'OUT_OF_STOCK').length;
    const low = data.offers.filter((o) => o.stockStatus === 'LOW_STOCK').length;
    const stale = data.offers.filter((o) => o.isStale || o.stockStatus === 'TO_CONFIRM').length;
    return { all: data.offers.length, out, low, stale };
  }, [data.offers]);

  const filteredOffers = useMemo(() => {
    return data.offers.filter((o) => {
      if (stockFilter === 'ALL') return true;
      if (stockFilter === 'OUT_OF_STOCK') return o.stockStatus === 'OUT_OF_STOCK';
      if (stockFilter === 'LOW_STOCK') return o.stockStatus === 'LOW_STOCK';
      if (stockFilter === 'STALE') return o.isStale || o.stockStatus === 'TO_CONFIRM';
      return true;
    });
  }, [data.offers, stockFilter]);

  const toggleAllOffers = () => {
    const allIds = filteredOffers.map((o) => o.id);
    const allSelected = allIds.length > 0 && allIds.every((id) => selectedOfferIds.includes(id));
    setSelectedOfferIds(allSelected ? [] : allIds);
  };

  const runBulkProducts = async (payload: Record<string, unknown>, label: string) => {
    if (selectedProductIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await api.bulkUpdateProducts({ productIds: selectedProductIds, ...payload });
      const skipNote = res.skipped.length > 0 ? ` (${res.skipped.length} ignoré(s))` : '';
      notify('success', `${label} : ${res.updatedCount} produit(s) mis à jour${skipNote}.`);
      setSelectedProductIds([]);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkOffers = async (payload: Record<string, unknown>, label: string) => {
    if (selectedOfferIds.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await api.bulkUpdateOffers({ offerIds: selectedOfferIds, ...payload });
      notify('success', `${label} : ${res.updatedCount} offre(s) mise(s) à jour.`);
      setSelectedOfferIds([]);
      onRefresh();
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-5 animate-panel-in">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">Catalogue centralisé & stocks</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Une fiche commerciale unique côté client, plusieurs offres fournisseurs privées côté back-office.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
            Import / Export CSV & Excel
          </button>
          <button
            type="button"
            onClick={handleSweepStale}
            disabled={sweeping}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${sweeping ? 'animate-spin' : ''}`} />
            Contrôler fraîcheur stocks
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Saisie rapide produit
          </button>
        </div>
      </div>

      {/* Sous-onglets */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-0.5 p-1 bg-slate-200/70 rounded-lg w-fit overflow-x-auto max-w-full">
          {[
            { id: 'PRODUCTS', label: `Produits centralisés (${data.products.length})` },
            { id: 'STOCKS', label: `Stocks & vérifications (${data.offers.length})` },
            { id: 'CATEGORIES', label: `Catégories (${data.categories.length})` },
            { id: 'BRANDS', label: `Marques (${(data.brands || []).length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                subTab === t.id ? 'bg-white text-slate-900' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {subTab === 'PRODUCTS' && (
          <div className="flex items-center gap-2">
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700"
            >
              <option value="ALL">Toutes catégories</option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Produit, SKU, marque..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              />
            </div>
          </div>
        )}
      </div>

      {/* VUE PRODUITS CENTRALISÉS */}
      {subTab === 'PRODUCTS' && (
        <div className="space-y-3">
          {selectedProductIds.length > 0 && (
            <div className="px-4 py-3 rounded-lg bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="font-semibold">
                {selectedProductIds.length} produit(s) sélectionné(s)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkProducts({ action: 'SET_STATUS', publicationStatus: 'PUBLISHED' }, 'Publication groupée')}
                  className="px-2.5 py-1.5 rounded bg-teal-600 hover:bg-teal-500 font-medium disabled:opacity-50"
                >
                  Publier
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkProducts({ action: 'SET_STATUS', publicationStatus: 'SUSPENDED' }, 'Suspension groupée')}
                  className="px-2.5 py-1.5 rounded bg-slate-700 hover:bg-slate-600 font-medium disabled:opacity-50"
                >
                  Suspendre
                </button>
                <div className="inline-flex items-center gap-1 bg-slate-800 rounded px-2 py-1">
                  <input
                    type="number"
                    value={bulkPct}
                    onChange={(e) => setBulkPct(Number(e.target.value))}
                    className="w-12 bg-white text-slate-900 rounded px-1.5 py-0.5 text-xs font-mono"
                  />
                  <span>%</span>
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => runBulkProducts({ action: 'ADJUST_PRICE_PCT', pct: bulkPct, roundTo100: true }, 'Ajustement prix')}
                    className="ml-1 px-2 py-0.5 rounded bg-teal-700 hover:bg-teal-600 text-[11px] font-medium"
                  >
                    Appliquer
                  </button>
                </div>
                <select
                  value={bulkTargetCat}
                  onChange={(e) => {
                    const v = e.target.value;
                    setBulkTargetCat(v);
                    if (v) runBulkProducts({ action: 'ASSIGN_CATEGORY', categoryId: v }, 'Affectation catégorie');
                    setBulkTargetCat('');
                  }}
                  className="rounded bg-white text-slate-900 px-2 py-1 text-xs"
                >
                  <option value="">Catégorie...</option>
                  {data.categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <select
                  value={bulkTargetBrand}
                  onChange={(e) => {
                    const v = e.target.value;
                    setBulkTargetBrand(v);
                    if (v) runBulkProducts({ action: 'ASSIGN_BRAND', brandId: v }, 'Affectation marque');
                    setBulkTargetBrand('');
                  }}
                  className="rounded bg-white text-slate-900 px-2 py-1 text-xs"
                >
                  <option value="">Marque...</option>
                  {(data.brands || []).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setSelectedProductIds([])}
                  className="text-slate-300 hover:text-white underline text-[11px]"
                >
                  Tout désélectionner
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-300/80 rounded-xl overflow-hidden shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] transition-shadow duration-200 hover:shadow-[0_22px_52px_-16px_rgba(15,23,42,0.26)]">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="w-10 px-4 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={filteredProducts.length > 0 && filteredProducts.every((p) => selectedProductIds.includes(p.id))}
                        onChange={toggleAllProducts}
                        aria-label="Tout sélectionner"
                      />
                    </th>
                    <th className="text-left px-3 py-3">Produit commercial</th>
                    <th className="text-left px-4 py-3">Catégorie</th>
                    <th className="text-right px-4 py-3">Prix public</th>
                    <th className="text-right px-4 py-3">Offres fourn.</th>
                    <th className="text-right px-4 py-3">Meilleur PA (privé)</th>
                    <th className="text-right px-4 py-3">Marge max</th>
                    <th className="text-left px-4 py-3">Publication</th>
                    <th className="text-right px-5 py-3">Aperçu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredProducts.map((prod) => {
                    const cat = data.categories.find((c) => c.id === prod.categoryId);
                    const prodOffers = data.offers.filter((o) => o.productId === prod.id);
                    const bestOffer = [...prodOffers].sort((a, b) => a.purchasePriceXof - b.purchasePriceXof)[0];
                    const bestMargin = bestOffer ? prod.publicPriceXof - bestOffer.purchasePriceXof : 0;
                    const bestMarginPct =
                      bestOffer && prod.publicPriceXof > 0 ? Math.round((bestMargin / prod.publicPriceXof) * 100) : 0;
                    const hasStale = prodOffers.some((o) => o.isActive && (o.isStale || o.stockStatus === 'TO_CONFIRM'));
                    const isChecked = selectedProductIds.includes(prod.id);

                    return (
                      <tr
                        key={prod.id}
                        onClick={() => setSelectedProdId(prod.id)}
                        className={`hover:bg-slate-50 cursor-pointer transition-colors ${isChecked ? 'bg-teal-50/40' : ''}`}
                      >
                        <td className="px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleProductSelection(prod.id)}
                            aria-label={`Sélectionner ${prod.name}`}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            <ProductThumb src={prod.imageUrl} alt={prod.name} size="sm" />
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 truncate max-w-xs">{prod.name}</p>
                              <p className="text-xs text-slate-500 font-mono">
                                {prod.sku} · {prod.brand}
                                {hasStale ? ' · stock à confirmer' : ''}
                              </p>
                            </div>
                          </div>
                        </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{cat?.name || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono font-tabular font-semibold text-slate-900 whitespace-nowrap">
                        {formatXOF(prod.publicPriceXof)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-slate-700">
                        {prodOffers.length}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-slate-600 whitespace-nowrap">
                        {bestOffer ? formatXOF(bestOffer.purchasePriceXof) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-tabular text-teal-700 whitespace-nowrap">
                        {bestOffer ? `${formatXOF(bestMargin)} (${bestMarginPct}%)` : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <PublicationStatusText status={prod.publicationStatus} />
                      </td>
                      <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setPreviewClientProdId(prod.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          title="Prévisualiser la fiche client publique (sans prix d'achat ni fournisseur)"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Client
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        </div>
      )}

      {/* VUE STOCKS & VÉRIFICATIONS */}
      {subTab === 'STOCKS' && (
        <div className="space-y-4">
          {selectedOfferIds.length > 0 && (
            <div className="px-4 py-3 rounded-lg bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="font-semibold">
                {selectedOfferIds.length} offre(s) sélectionnée(s)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkOffers({ action: 'CONFIRM_DECLARED' }, 'Confirmation stock')}
                  className="px-2.5 py-1.5 rounded bg-teal-600 hover:bg-teal-500 font-medium disabled:opacity-50"
                >
                  Confirmer stock déclaré
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkOffers({ action: 'SET_OUT_OF_STOCK' }, 'Passage en rupture')}
                  className="px-2.5 py-1.5 rounded bg-rose-700 hover:bg-rose-600 font-medium disabled:opacity-50"
                >
                  Marquer rupture
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkOffers({ action: 'PAUSE' }, 'Mise en pause')}
                  className="px-2.5 py-1.5 rounded bg-slate-700 hover:bg-slate-600 font-medium disabled:opacity-50"
                >
                  Mettre en pause
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => runBulkOffers({ action: 'ACTIVATE' }, 'Réactivation')}
                  className="px-2.5 py-1.5 rounded bg-slate-700 hover:bg-slate-600 font-medium disabled:opacity-50"
                >
                  Réactiver
                </button>
                {([1, 2, 3] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => runBulkOffers({ action: 'SET_PRIORITY', priority: p }, `Priorité P${p}`)}
                    className="px-2 py-1.5 rounded border border-slate-600 hover:bg-slate-700 font-mono text-[11px]"
                  >
                    P{p}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setSelectedOfferIds([])}
                  className="text-slate-300 hover:text-white underline text-[11px]"
                >
                  Effacer
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-300/80 rounded-xl overflow-hidden shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] transition-shadow duration-200 hover:shadow-[0_22px_52px_-16px_rgba(15,23,42,0.26)]">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <p className="text-sm font-semibold text-slate-900">Stocks détenus chez les fournisseurs partenaires</p>
              <p className="text-xs text-slate-500">
                Distinction stricte entre quantité déclarée, quantité vérifiée et quantité réservée par commande confirmée.
              </p>
            </div>
            <div className="px-5 py-2.5 border-b border-slate-200 flex flex-wrap gap-1.5">
              {[
                { id: 'ALL', label: 'Tous', count: stockCounts.all, tone: 'neutral' },
                { id: 'OUT_OF_STOCK', label: 'Ruptures', count: stockCounts.out, tone: 'red' },
                { id: 'LOW_STOCK', label: 'Stock faible', count: stockCounts.low, tone: 'amber' },
                { id: 'STALE', label: 'Expirés / à confirmer', count: stockCounts.stale, tone: 'amber' },
              ].map((f) => {
                const active = stockFilter === f.id;
                const badgeCls = active
                  ? 'bg-white/20 text-white'
                  : f.count > 0 && f.tone === 'red'
                    ? 'bg-red-100 text-red-700'
                    : f.count > 0 && f.tone === 'amber'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-500';
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStockFilter(f.id as typeof stockFilter)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {f.label}
                    <span className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] font-semibold ${badgeCls}`}>
                      {f.count}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                    <th className="w-10 px-4 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={filteredOffers.length > 0 && filteredOffers.every((o) => selectedOfferIds.includes(o.id))}
                        onChange={toggleAllOffers}
                        aria-label="Tout sélectionner"
                      />
                    </th>
                    <th className="text-left px-3 py-2.5">Produit / Fournisseur</th>
                    <th className="text-left px-4 py-2.5">Statut</th>
                    <th className="text-right px-3 py-2.5">Déclaré</th>
                    <th className="text-right px-3 py-2.5">Vérifié</th>
                    <th className="text-right px-3 py-2.5">Réservé</th>
                    <th className="text-right px-3 py-2.5">Vendable</th>
                    <th className="text-left px-4 py-2.5">Dernière vérif.</th>
                    <th className="text-right px-5 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOffers.map((offer) => {
                    const prod = data.products.find((p) => p.id === offer.productId);
                    const sup = data.suppliers.find((s) => s.id === offer.supplierId);
                    const isChecked = selectedOfferIds.includes(offer.id);
                    return (
                      <tr key={offer.id} className={`hover:bg-slate-50 ${isChecked ? 'bg-teal-50/40' : ''}`}>
                        <td className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleOfferSelection(offer.id)}
                            aria-label={`Sélectionner offre ${offer.id}`}
                          />
                        </td>
                        <td className="px-3 py-3">
                          <p className="font-medium text-slate-900">{prod?.name || offer.productId}</p>
                          <p className="text-xs text-slate-500">
                            {sup?.businessName || offer.supplierId} · P{offer.priority} · PA {formatXOF(offer.purchasePriceXof)}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <StockStatusText status={offer.stockStatus} isStale={offer.isStale} />
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-tabular text-slate-600">{offer.declaredQty}</td>
                        <td className="px-3 py-3 text-right font-mono font-tabular text-slate-900">{offer.verifiedQty}</td>
                        <td className="px-3 py-3 text-right font-mono font-tabular text-amber-700">{offer.reservedQty}</td>
                        <td className="px-3 py-3 text-right font-mono font-tabular font-semibold text-slate-900">
                          {offer.availableToSell}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500 font-mono whitespace-nowrap">
                          {formatDateTime(offer.lastStockCheckAt)} · {offer.lastStockCheckSource}
                        </td>
                        <td className="px-5 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {sup && (
                              <button
                                type="button"
                                onClick={() => setWaContext({ supplierId: sup.id, supplierName: sup.businessName })}
                                className="p-1.5 rounded border border-slate-200 text-teal-700 hover:bg-teal-50"
                                title="Demander vérification par WhatsApp"
                              >
                                <MessageSquare className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openStockCheck(offer)}
                              className="px-2.5 py-1.5 rounded border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
                            >
                              Vérifier
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-slate-300/80 rounded-xl overflow-hidden shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] transition-shadow duration-200 hover:shadow-[0_22px_52px_-16px_rgba(15,23,42,0.26)]">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <p className="text-sm font-semibold text-slate-900">Historique des mouvements & vérifications de stock</p>
            </div>
            <div className="divide-y divide-slate-100">
              {data.inventoryEvents.slice(0, 8).map((ev) => {
                const sup = data.suppliers.find((s) => s.id === ev.supplierId);
                return (
                  <div key={ev.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-medium text-slate-900">
                        {ev.type} · {sup?.businessName || ev.supplierId}
                      </p>
                      <p className="text-slate-600">{ev.note}</p>
                    </div>
                    <p className="font-mono font-tabular text-slate-500 whitespace-nowrap">
                      Vérifié {ev.previousVerifiedQty}→{ev.newVerifiedQty} · Rés. {ev.previousReservedQty}→{ev.newReservedQty} · {formatDateTime(ev.createdAt)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* VUE CATÉGORIES DYNAMIQUES */}
      {subTab === 'CATEGORIES' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-300/80 rounded-xl overflow-hidden shadow-[0_12px_34px_-12px_rgba(15,23,42,0.18),0_3px_10px_-3px_rgba(15,23,42,0.08)] transition-shadow duration-200 hover:shadow-[0_22px_52px_-16px_rgba(15,23,42,0.26)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500 font-medium">
                  <th className="text-left px-5 py-3">Catégorie</th>
                  <th className="text-right px-4 py-3">Marge cible</th>
                  <th className="text-right px-4 py-3">Validité stock</th>
                  <th className="text-left px-4 py-3">Conformité</th>
                  <th className="text-right px-5 py-3">Produits</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.categories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3">
                      <p className="font-medium text-slate-900">{cat.name}</p>
                      <p className="text-xs text-slate-500">{cat.description}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-tabular">{cat.defaultMarginPct}%</td>
                    <td className="px-4 py-3 text-right font-mono font-tabular">{cat.stockValidityHours}h</td>
                    <td className="px-4 py-3 text-xs text-slate-700">
                      {cat.requiresComplianceCheck ? 'Contrôle lot/expiration' : 'Standard'}
                    </td>
                    <td className="px-5 py-3 text-right font-mono font-tabular">
                      {data.products.filter((p) => p.categoryId === cat.id).length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={handleCreateCategory} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 h-fit">
            <h2 className="text-sm font-semibold text-slate-900">Nouvelle catégorie dynamique</h2>
            <label className="block text-xs font-medium text-slate-700">
              Nom *
              <input
                required
                type="text"
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                placeholder="Ex: Maison & électroménager"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Description
              <textarea
                rows={2}
                value={catForm.description}
                onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-slate-700">
                Marge (%)
                <input
                  type="number"
                  min={5}
                  max={80}
                  value={catForm.defaultMarginPct}
                  onChange={(e) => setCatForm({ ...catForm, defaultMarginPct: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Validité stock (h)
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={catForm.stockValidityHours}
                  onChange={(e) => setCatForm({ ...catForm, stockValidityHours: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={catForm.requiresComplianceCheck}
                onChange={(e) => setCatForm({ ...catForm, requiresComplianceCheck: e.target.checked })}
              />
              Exiger vérification provenance / expiration
            </label>
            <button
              type="submit"
              className="w-full py-2 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              Créer la catégorie
            </button>
          </form>
        </div>
      )}

      {/* VUE MARQUES DÉDIÉE */}
      {subTab === 'BRANDS' && (
        <BrandsPanel data={data} onRefresh={onRefresh} notify={notify} />
      )}

      {/* TIROIR DÉTAIL PRODUIT + OFFRES MULTI-FOURNISSEURS */}
      <Drawer
        open={!!selectedProduct}
        onClose={() => setSelectedProdId(null)}
        title={selectedProduct?.name || ''}
        subtitle={selectedProduct ? `${selectedProduct.sku} · ${selectedProduct.brand} · Prix public ${formatXOF(selectedProduct.publicPriceXof)}` : ''}
      >
        {selectedProduct && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row gap-4 pb-5 border-b border-slate-200">
              <div className="w-28 shrink-0">
                <ProductThumb src={selectedProduct.imageUrl} alt={selectedProduct.name} size="lg" />
              </div>
              <div className="flex-1 space-y-2 text-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <PublicationStatusText status={selectedProduct.publicationStatus} />
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-xs text-slate-600">
                    Droits image : {selectedProduct.imageAuthorized ? 'Autorisés' : 'À vérifier'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{selectedProduct.description}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {selectedProduct.publicationStatus !== 'PUBLISHED' && (
                    <button
                      type="button"
                      onClick={() => handleProductStatus(selectedProduct.id, 'PUBLISHED')}
                      className="px-3 py-1.5 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                    >
                      Publier la fiche
                    </button>
                  )}
                  {selectedProduct.publicationStatus === 'PUBLISHED' && (
                    <button
                      type="button"
                      onClick={() => handleProductStatus(selectedProduct.id, 'SUSPENDED')}
                      className="px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Suspendre
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewClientProdId(selectedProduct.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Aperçu client
                  </button>
                </div>
              </div>
            </div>

            {selectedProduct.cosmeticCompliance && (
              <div className="p-4 rounded-md bg-slate-50 border border-slate-200 flex items-start justify-between gap-4">
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-slate-900">Conformité cosmétique (Beauté & soins)</p>
                  <p className="text-slate-600">
                    Origine : {selectedProduct.cosmeticCompliance.originCountry} · Lot : {selectedProduct.cosmeticCompliance.batchNumber} · Exp. : {selectedProduct.cosmeticCompliance.expiryDate}
                  </p>
                  <p className="text-slate-600">
                    Statut :{' '}
                    <strong className={selectedProduct.cosmeticCompliance.verifiedByAdmin ? 'text-emerald-700' : 'text-amber-700'}>
                      {selectedProduct.cosmeticCompliance.verifiedByAdmin ? 'Vérifiée' : 'En attente de contrôle'}
                    </strong>
                  </p>
                </div>
                {!selectedProduct.cosmeticCompliance.verifiedByAdmin && (
                  <button
                    type="button"
                    onClick={() => handleVerifyCompliance(selectedProduct.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Valider lot
                  </button>
                )}
              </div>
            )}

            {/* Médias autorisés WebP/AVIF & Variantes normalisées */}
            <ProductMediaAndVariants
              product={selectedProduct}
              onRefresh={onRefresh}
              notify={notify}
            />

            {/* Offres fournisseurs privées rattachées */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Offres fournisseurs privées ({selectedOffers.length})
                  </h3>
                  <p className="text-xs text-slate-500">Jamais visibles sur la boutique publique ni par les concurrents.</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOfferForm({
                      supplierId: data.suppliers.find((s) => !selectedOffers.some((o) => o.supplierId === s.id))?.id || '',
                      supplierReference: '',
                      purchasePriceXof: Math.round(selectedProduct.publicPriceXof * 0.6),
                      declaredQty: 10,
                      verifiedNow: false,
                      priority: 2,
                      preparationDelayHours: 3,
                      variantNotes: '',
                    });
                    setAttachOfferOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Rattacher un fournisseur
                </button>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                {selectedOffers.map((o) => {
                  const sup = data.suppliers.find((s) => s.id === o.supplierId);
                  const margin = selectedProduct.publicPriceXof - o.purchasePriceXof;
                  const marginPct = Math.round((margin / selectedProduct.publicPriceXof) * 100);
                  return (
                    <div key={o.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 text-xs">
                        <p className="text-sm font-medium text-slate-900">
                          {sup?.businessName || o.supplierId}{' '}
                          <span className="text-xs text-slate-500 font-normal">· Priorité P{o.priority} ({o.priority === 1 ? 'Principal' : 'Secondaire'})</span>
                        </p>
                        <p className="font-mono font-tabular text-slate-700">
                          PA privé : <strong>{formatXOF(o.purchasePriceXof)}</strong> · Marge :{' '}
                          <span className="text-teal-700 font-semibold">{formatXOF(margin)} ({marginPct}%)</span>
                        </p>
                        <p className="text-slate-500 font-mono">
                          Déclaré : {o.declaredQty} · Vérifié : {o.verifiedQty} · Réservé : {o.reservedQty} · Prép. : {o.preparationDelayHours}h
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StockStatusText status={o.stockStatus} isStale={o.isStale} />
                        <button
                          type="button"
                          onClick={() => openStockCheck(o)}
                          className="px-2.5 py-1.5 rounded border border-slate-300 text-xs font-medium text-slate-800 hover:bg-slate-50"
                        >
                          Vérifier stock
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Drawer>

      {/* APERÇU FICHE CLIENT (strictement sans données privées) */}
      <Modal
        open={!!previewProduct}
        onClose={() => setPreviewClientProdId(null)}
        title="Aperçu fiche commerciale client (Phase 7)"
        subtitle="Vérification de confidentialité : aucun nom fournisseur, aucun prix d’achat, aucune marge exposée."
        maxWidth="max-w-lg"
      >
        {previewProduct && (
          <div className="space-y-4">
            <ProductThumb src={previewProduct.imageUrl} alt={previewProduct.name} size="lg" />
            <div>
              <p className="text-xs text-slate-500">
                {data.categories.find((c) => c.id === previewProduct.categoryId)?.name} · {previewProduct.brand}
              </p>
              <h3 className="text-lg font-semibold text-slate-900 mt-1">{previewProduct.name}</h3>
              <p className="mt-2 font-mono font-tabular text-2xl font-semibold text-slate-900">
                {formatXOF(previewProduct.publicPriceXof)}
              </p>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{previewProduct.description}</p>
            <div className="pt-3 border-t border-slate-200 text-xs text-slate-500 flex items-center justify-between">
              <span>Disponibilité vérifiée avant expédition · Livraison Abidjan</span>
              <span>Réf. {previewProduct.sku}</span>
            </div>
          </div>
        )}
      </Modal>

      {/* MODALE CRÉATION PRODUIT + DÉTECTION DE DOUBLONS */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Saisie rapide d’un produit centralisé"
        subtitle="Saisissez un article reçu par téléphone ou WhatsApp avec détection automatique de doublons."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleCreateProduct} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
              Nom du produit commercial *
              <input
                required
                type="text"
                value={prodForm.name}
                onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                placeholder="Ex: Chargeur rapide USB-C 30W"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>

            {duplicates.length > 0 && (
              <div className="sm:col-span-2 p-3.5 rounded-md bg-amber-50 border border-amber-200 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Produit(s) similaire(s) détecté(s) — évitez de créer un doublon
                </div>
                {duplicates.map((m) => (
                  <div key={m.productId} className="flex items-center justify-between gap-3 text-xs pt-1 border-t border-amber-200/70">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{m.name} ({m.sku})</p>
                      <p className="text-slate-600">
                        {m.matchedFields.join(' · ')} · {m.offerCount} offre(s) existante(s)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAttachToExisting(m.productId)}
                      className="px-2.5 py-1.5 rounded bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      Rattacher l’offre ici
                    </button>
                  </div>
                ))}
              </div>
            )}

            <label className="block text-xs font-medium text-slate-700">
              Catégorie *
              <select
                value={prodForm.categoryId}
                onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {data.categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Marque
              <input
                type="text"
                value={prodForm.brand}
                onChange={(e) => setProdForm({ ...prodForm, brand: e.target.value })}
                placeholder="Ex: VoltEdge"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
              Description commerciale
              <textarea
                rows={2}
                value={prodForm.description}
                onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>

          <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Fournisseur initial
              <select
                value={prodForm.supplierId}
                onChange={(e) => setProdForm({ ...prodForm, supplierId: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Sans offre pour l’instant</option>
                {data.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.businessName} ({s.commune}{s.status !== 'ACTIVE' ? ` · ${s.status}` : ''})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Variante / taille / couleur
              <input
                type="text"
                value={prodForm.variantLabel}
                onChange={(e) => setProdForm({ ...prodForm, variantLabel: e.target.value })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Prix d’achat fournisseur PRIVÉ (FCFA)
              <input
                type="number"
                min={100}
                step={100}
                value={prodForm.purchasePriceXof}
                onChange={(e) => setProdForm({ ...prodForm, purchasePriceXof: Number(e.target.value) })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Prix public marketplace (FCFA) *
              <input
                required
                type="number"
                min={100}
                step={100}
                value={prodForm.publicPriceXof}
                onChange={(e) => setProdForm({ ...prodForm, publicPriceXof: Number(e.target.value) })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <div className="sm:col-span-2 px-3 py-2 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-600">Marge commerciale brute estimée :</span>
              <span className={`font-mono font-semibold ${liveMargin >= 0 ? 'text-teal-700' : 'text-red-700'}`}>
                {formatXOF(liveMargin)} ({liveMarginPct}%)
              </span>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Quantité déclarée
              <input
                type="number"
                min={0}
                value={prodForm.declaredQty}
                onChange={(e) => setProdForm({ ...prodForm, declaredQty: Number(e.target.value) })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Statut de publication
              <select
                value={prodForm.publicationStatus}
                onChange={(e) => setProdForm({ ...prodForm, publicationStatus: e.target.value as PublicationStatus })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="DRAFT">Brouillon</option>
                <option value="PENDING_REVIEW">En attente de validation</option>
                <option value="PUBLISHED">Publier (si fournisseur actif)</option>
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={prodForm.verifiedNow}
              onChange={(e) => setProdForm({ ...prodForm, verifiedNow: e.target.checked })}
            />
            Stock vérifié directement par téléphone/visite aujourd’hui
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
            >
              Enregistrer le produit
            </button>
          </div>
        </form>
      </Modal>

      {/* MODALE RATTACHEMENT OFFRE FOURNISSEUR */}
      <Modal
        open={attachOfferOpen}
        onClose={() => setAttachOfferOpen(false)}
        title={`Rattacher une offre fournisseur`}
        subtitle={selectedProduct ? `Produit centralisé : ${selectedProduct.name} (prix public ${formatXOF(selectedProduct.publicPriceXof)})` : ''}
      >
        <form onSubmit={handleAttachOffer} className="space-y-4">
          <label className="block text-xs font-medium text-slate-700">
            Fournisseur *
            <select
              required
              value={offerForm.supplierId}
              onChange={(e) => setOfferForm({ ...offerForm, supplierId: e.target.value })}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Sélectionner un fournisseur</option>
              {data.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.businessName} — {s.commune} ({s.status})
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-slate-700">
              Prix d’achat privé (FCFA) *
              <input
                required
                type="number"
                min={100}
                value={offerForm.purchasePriceXof}
                onChange={(e) => setOfferForm({ ...offerForm, purchasePriceXof: Number(e.target.value) })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Quantité déclarée
              <input
                required
                type="number"
                min={0}
                value={offerForm.declaredQty}
                onChange={(e) => setOfferForm({ ...offerForm, declaredQty: Number(e.target.value) })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Priorité commerciale
              <select
                value={offerForm.priority}
                onChange={(e) => setOfferForm({ ...offerForm, priority: Number(e.target.value) as 1 | 2 | 3 })}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value={1}>P1 — Fournisseur principal</option>
                <option value={2}>P2 — Fournisseur secondaire</option>
                <option value={3}>P3 — Fournisseur de secours</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Délai préparation (h)
              <input
                type="number"
                min={1}
                max={168}
                value={offerForm.preparationDelayHours}
                onChange={(e) => setOfferForm({ ...offerForm, preparationDelayHours: Number(e.target.value) })}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={offerForm.verifiedNow}
              onChange={(e) => setOfferForm({ ...offerForm, verifiedNow: e.target.checked })}
            />
            Quantité vérifiée immédiatement auprès du fournisseur
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAttachOfferOpen(false)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
              Annuler
            </button>
            <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
              Rattacher l’offre
            </button>
          </div>
        </form>
      </Modal>

      {/* MODALE VÉRIFICATION DE STOCK */}
      <Modal
        open={!!checkOffer}
        onClose={() => setCheckOffer(null)}
        title="Vérifier la disponibilité fournisseur"
        subtitle="Une quantité déclarée ne garantit pas le stock — confirmez le volume réellement disponible."
      >
        {checkOffer && (
          <form onSubmit={handleSubmitStockCheck} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-slate-700">
                Quantité déclarée
                <input
                  type="number"
                  min={0}
                  value={stockCheckForm.declaredQty}
                  onChange={(e) => setStockCheckForm({ ...stockCheckForm, declaredQty: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Quantité VÉRIFIÉE (dispo)
                <input
                  type="number"
                  min={0}
                  value={stockCheckForm.verifiedQty}
                  onChange={(e) => setStockCheckForm({ ...stockCheckForm, verifiedQty: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Source de vérification
                <select
                  value={stockCheckForm.source}
                  onChange={(e) => setStockCheckForm({ ...stockCheckForm, source: e.target.value as typeof stockCheckForm.source })}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="PHONE">Appel téléphonique</option>
                  <option value="WHATSAPP">Message WhatsApp</option>
                  <option value="IN_PERSON">Passage en boutique</option>
                  <option value="PORTAL">Portail fournisseur</option>
                </select>
              </label>
              <label className="block text-xs font-medium text-slate-700">
                Prix d’achat actualisé (FCFA)
                <input
                  type="number"
                  min={100}
                  value={stockCheckForm.purchasePriceXof}
                  onChange={(e) => setStockCheckForm({ ...stockCheckForm, purchasePriceXof: Number(e.target.value) })}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-slate-700">
              Note de vérification
              <input
                type="text"
                value={stockCheckForm.note}
                onChange={(e) => setStockCheckForm({ ...stockCheckForm, note: e.target.value })}
                placeholder="Ex: Confirmé avec le gérant à 10h30"
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCheckOffer(null)} className="px-4 py-2 rounded-md border border-slate-300 text-xs font-medium">
                Annuler
              </button>
              <button type="submit" className="px-4 py-2 rounded-md bg-teal-700 text-white text-xs font-medium hover:bg-teal-800">
                Enregistrer la vérification
              </button>
            </div>
          </form>
        )}
      </Modal>

      {importOpen && (
        <Suspense fallback={null}>
          <ImportExportModal
            open={importOpen}
            onClose={() => setImportOpen(false)}
            data={data}
            onImported={onRefresh}
            notify={notify}
          />
        </Suspense>
      )}

      <WhatsAppModal
        open={!!waContext}
        onClose={() => setWaContext(null)}
        supplierId={waContext?.supplierId || null}
        supplierName={waContext?.supplierName || ''}
        initialTemplate="STOCK_CHECK"
        onLogged={onRefresh}
        notify={notify}
      />
    </div>
  );
}
