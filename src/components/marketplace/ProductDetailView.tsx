import { useEffect, useState } from 'react';
import { ArrowLeft, Minus, Package, Plus, RotateCcw, ShieldCheck, Star, Truck } from 'lucide-react';
import { formatXOF } from '../../../shared/types.ts';
import { PUBLIC_AVAILABILITY_META, type StorefrontProduct } from '../../lib/storefrontApi.ts';
import { ProductCard } from './ProductCard.tsx';
import { ProductReviewsSection } from './ProductReviewsSection.tsx';

export function ProductDetailView({
  product,
  relatedProducts,
  returnPolicyDays,
  isAuthenticated,
  onBack,
  onSelectProduct,
  onAddToCart,
  onRequireAuthForReview,
  onReviewSummaryChange,
  onNotify,
}: {
  product: StorefrontProduct;
  relatedProducts: StorefrontProduct[];
  returnPolicyDays: number;
  isAuthenticated: boolean;
  onBack: () => void;
  onSelectProduct: (p: StorefrontProduct) => void;
  onAddToCart: (p: StorefrontProduct, variantLabel: string, qty: number) => void;
  onRequireAuthForReview: (mode: 'login' | 'register') => void;
  onReviewSummaryChange: (productId: string, averageRating: number | null, reviewCount: number) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}) {
  const [selectedVariant, setSelectedVariant] = useState(product.variants[0]?.label || 'Standard');
  const [qty, setQty] = useState(1);
  const [imgError, setImgError] = useState(false);
  const [ratingAvg, setRatingAvg] = useState<number | null>(product.ratingAverage);
  const [reviewCount, setReviewCount] = useState<number>(product.reviewCount);

  useEffect(() => {
    setSelectedVariant(product.variants[0]?.label || 'Standard');
    setQty(1);
    setImgError(false);
    setRatingAvg(product.ratingAverage);
    setReviewCount(product.reviewCount);
  }, [product.id, product.variants, product.ratingAverage, product.reviewCount]);

  const avail = PUBLIC_AVAILABILITY_META[product.availability];
  const disabled = product.availability === 'OUT_OF_STOCK';
  const specsEntries = Object.entries(product.specifications || {});

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-14">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100 transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        Retour au catalogue
      </button>

      {/* Module PDP contigu : galerie sticky gauche + achat sticky droite */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
        <div className="lg:col-span-7 space-y-6">
          <div className="aspect-[4/3] w-full bg-[#F2F2F0] dark:bg-neutral-800 rounded-lg overflow-hidden border border-slate-200/80 dark:border-neutral-800">
            {product.imageUrl && !imgError ? (
              <img
                src={product.imageUrl}
                alt={product.name}
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-neutral-500">
                <Package className="w-12 h-12 stroke-[1.5]" />
                <span className="text-sm text-slate-500 dark:text-neutral-400">{product.name}</span>
              </div>
            )}
          </div>

          {specsEntries.length > 0 && (
            <div className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-neutral-100">
                Caractéristiques techniques
              </h2>
              <dl className="divide-y divide-slate-100 dark:divide-neutral-800 text-sm">
                {specsEntries.map(([label, value]) => (
                  <div key={label} className="py-2.5 flex items-center justify-between gap-4">
                    <dt className="text-slate-500 dark:text-neutral-400">{label}</dt>
                    <dd className="text-slate-900 dark:text-neutral-100 font-medium text-right">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 lg:sticky lg:top-24 bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <p className="text-xs text-slate-500 dark:text-neutral-400">
              {product.categoryName} · {product.brand} · Réf. {product.sku}
            </p>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-neutral-100 tracking-tight leading-tight">
              {product.name}
            </h1>
            <a
              href="#avis-clients"
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-neutral-400 hover:text-teal-800 dark:hover:text-teal-400 transition-colors pt-0.5"
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  reviewCount > 0
                    ? 'fill-amber-400 text-amber-400'
                    : 'text-slate-300 dark:text-neutral-600'
                }`}
                aria-hidden="true"
              />
              {reviewCount > 0 && ratingAvg != null ? (
                <span className="font-tabular">
                  <strong className="font-mono text-slate-900 dark:text-neutral-100">
                    {ratingAvg.toFixed(1).replace('.', ',')}/5
                  </strong>{' '}
                  · {reviewCount} avis client{reviewCount > 1 ? 's' : ''}
                </span>
              ) : (
                <span>Aucun avis — donner mon avis</span>
              )}
            </a>
          </div>

          <div className="flex items-baseline gap-3 pt-1">
            <span className="font-mono font-tabular text-2xl font-bold text-slate-900 dark:text-neutral-100">
              {formatXOF(product.publicPriceXof)}
            </span>
            {product.compareAtPriceXof && product.compareAtPriceXof > product.publicPriceXof && (
              <span className="font-mono font-tabular text-sm text-slate-400 dark:text-neutral-500 line-through">
                {formatXOF(product.compareAtPriceXof)}
              </span>
            )}
          </div>

          <div className="space-y-2 border-y border-slate-100 dark:border-neutral-800 py-4">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold ${avail.badgeClassName}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${avail.dotClassName}`} aria-hidden="true" />
              {avail.label}
            </span>
            <p className="text-xs text-slate-600 dark:text-neutral-400 leading-relaxed">
              La disponibilité exacte est confirmée avec notre commerçant partenaire dès réception de votre commande, avant toute expédition.
            </p>
          </div>

          {product.variants.length > 0 && (
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-900 dark:text-neutral-100">Variante</p>
              <div className="flex flex-wrap gap-2">
                {product.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVariant(v.label)}
                    className={`px-3.5 py-2 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                      selectedVariant === v.label
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-teal-600 dark:bg-teal-600'
                        : 'border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 text-slate-700 dark:text-neutral-200 hover:border-slate-900 dark:hover:border-neutral-400'
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <div className="inline-flex items-center border border-slate-300 dark:border-neutral-700 rounded-md bg-white dark:bg-neutral-950 h-11">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                className="px-3 h-full text-slate-600 dark:text-neutral-300 hover:text-slate-900 dark:hover:text-white"
                aria-label="Réduire la quantité"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono font-tabular text-sm font-medium w-8 text-center text-slate-900 dark:text-neutral-100">
                {qty}
              </span>
              <button
                type="button"
                onClick={() => setQty((q) => Math.min(20, q + 1))}
                className="px-3 h-full text-slate-600 dark:text-neutral-300 hover:text-slate-900 dark:hover:text-white"
                aria-label="Augmenter la quantité"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              disabled={disabled}
              onClick={() => onAddToCart(product, selectedVariant, qty)}
              className="flex-1 h-11 rounded-md bg-slate-900 dark:bg-teal-600 text-white text-sm font-medium hover:bg-slate-800 dark:hover:bg-teal-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {disabled ? 'Indisponible' : 'Ajouter au panier'}
            </button>
          </div>

          <p className="text-sm text-slate-600 dark:text-neutral-300 leading-relaxed">
            {product.description}
          </p>

          <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-neutral-800 text-xs text-slate-600 dark:text-neutral-400">
            <div className="flex items-start gap-2.5">
              <Truck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
              <span>
                Préparation estimée :{' '}
                <strong className="text-slate-900 dark:text-neutral-100">
                  {product.estimatedDelayHours ? `${product.estimatedDelayHours} h` : 'à confirmer'}
                </strong>{' '}
                puis livraison sur Abidjan (tarif affiché selon votre commune).
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
              <span>Paiement en espèces à la livraison uniquement — aucun prépaiement demandé.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <RotateCcw className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
              <span>Retour ou échange possible sous {returnPolicyDays} jours après réception.</span>
            </div>
          </div>
        </div>
      </div>

      {/* Avis et notations clients */}
      <ProductReviewsSection
        productId={product.id}
        productName={product.name}
        isAuthenticated={isAuthenticated}
        onRequireAuth={onRequireAuthForReview}
        onSummaryChange={(avg, count) => {
          setRatingAvg(avg);
          setReviewCount(count);
          onReviewSummaryChange(product.id, avg, count);
        }}
        onNotify={onNotify}
      />

      {relatedProducts.length > 0 && (
        <section className="space-y-6 pt-8 border-t border-slate-200 dark:border-neutral-800">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-neutral-100 tracking-tight">
            Produits similaires
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8">
            {relatedProducts.slice(0, 3).map((p) => (
              <ProductCard
                key={p.id}
                product={p}
                onSelect={onSelectProduct}
                onQuickAdd={(item) => onAddToCart(item, item.variants[0]?.label || 'Standard', 1)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
