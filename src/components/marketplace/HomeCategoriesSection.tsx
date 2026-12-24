import { ArrowRight, Package } from 'lucide-react';
import type { CmsCategoryOverride } from '../../../shared/types.ts';
import type { StorefrontCategory, StorefrontProduct } from '../../lib/storefrontApi.ts';

export function HomeCategoriesSection({
  categories,
  products,
  onSelectCategory,
  title = 'Catégories',
  subtitle,
  ctaLabel = 'Tout parcourir',
  cardCtaLabel = 'Explorer',
  overrides = [],
}: {
  categories: StorefrontCategory[];
  products: StorefrontProduct[];
  onSelectCategory: (categoryId: string) => void;
  title?: string;
  subtitle?: string;
  ctaLabel?: string;
  cardCtaLabel?: string;
  overrides?: CmsCategoryOverride[];
}) {
  const mapped = categories
    .map((cat, idx) => {
      const ov = overrides.find((o) => o.categoryId === cat.id);
      return {
        cat,
        displayTitle: ov?.title?.trim() || cat.name,
        displayDesc: ov?.description?.trim() || cat.description,
        coverOverride: ov?.imageUrl?.trim() || '',
        visible: ov ? ov.visible : true,
        order: ov ? ov.order : idx,
        idx,
      };
    })
    .filter((entry) => entry.visible)
    .sort((a, b) => a.order - b.order || a.idx - b.idx);

  if (mapped.length === 0) return null;

  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-neutral-800 pb-4">
        <div>
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-neutral-100 tracking-tight">
            {title || 'Catégories'}
          </h2>
          <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
            {subtitle || `Explorez nos ${mapped.length} univers sélectionnés et livrés à Abidjan.`}
          </p>
        </div>
        {ctaLabel && (
          <button
            type="button"
            onClick={() => onSelectCategory('ALL')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-neutral-100 hover:text-teal-800 dark:hover:text-teal-400 whitespace-nowrap"
          >
            {ctaLabel}
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {mapped.map(({ cat, displayTitle, displayDesc, coverOverride }) => {
          const fallback =
            products.find((p) => p.categoryId === cat.id && p.imageUrl)?.imageUrl || null;
          const cover = coverOverride || fallback;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => onSelectCategory(cat.id)}
              className="group relative aspect-[4/3] rounded-xl overflow-hidden bg-neutral-900 text-left border border-slate-200/80 dark:border-neutral-800"
            >
              {cover ? (
                <img
                  src={cover}
                  alt={displayTitle}
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                  loading="lazy"
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center bg-slate-200 dark:bg-neutral-800 text-slate-400 dark:text-neutral-500">
                  <Package className="w-10 h-10" />
                </div>
              )}

              {/* Gradient sombre pour une lisibilité parfaite du texte */}
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />

              <div className="relative h-full p-6 flex flex-col justify-end text-white space-y-1.5">
                <p className="text-xs font-mono font-tabular text-neutral-300">
                  {cat.productCount} article{cat.productCount > 1 ? 's' : ''}
                </p>
                <h3 className="text-lg font-semibold leading-snug">{displayTitle}</h3>
                {displayDesc && (
                  <p className="text-xs text-neutral-200 line-clamp-2 leading-relaxed">
                    {displayDesc}
                  </p>
                )}
                <span className="inline-flex items-center gap-1 pt-2 text-xs font-medium text-teal-300 group-hover:text-teal-200 transition-colors">
                  {cardCtaLabel || 'Explorer'}
                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
