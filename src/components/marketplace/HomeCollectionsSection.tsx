import { ArrowRight, Package, Sparkles } from 'lucide-react';
import { formatXOF, type CmsCollectionItem } from '../../../shared/types.ts';
import type { StorefrontProduct } from '../../lib/storefrontApi.ts';

export function HomeCollectionsSection({
  title,
  subtitle,
  ctaLabel,
  items,
  products = [],
  columns = 'auto',
  onSelectTargetCategory,
  onSelectProduct,
  onViewAll,
  previewMode = false,
}: {
  title: string;
  subtitle: string;
  ctaLabel: string;
  items: CmsCollectionItem[];
  products?: StorefrontProduct[];
  columns?: 'auto' | '2' | '3';
  onSelectTargetCategory: (categoryId: string) => void;
  onSelectProduct?: (product: StorefrontProduct) => void;
  onViewAll: () => void;
  previewMode?: boolean;
}) {
  const visible = items.filter((item) => item.visible);
  if (visible.length === 0) return null;

  const gridClass =
    columns === '2'
      ? 'md:grid-cols-2'
      : columns === '3'
        ? 'md:grid-cols-2 lg:grid-cols-3'
        : visible.length === 1
          ? 'lg:grid-cols-1'
          : visible.length === 2
            ? 'md:grid-cols-2'
            : 'md:grid-cols-2 lg:grid-cols-3';

  return (
    <section
      className={
        previewMode
          ? 'space-y-5'
          : 'max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8'
      }
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-neutral-800 pb-4">
        <div>
          <h2
            className={`${
              previewMode ? 'text-lg' : 'text-2xl'
            } font-semibold text-slate-900 dark:text-neutral-100 tracking-tight`}
          >
            {title || 'Collections du moment'}
          </h2>
          {subtitle && (
            <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">{subtitle}</p>
          )}
        </div>
        {ctaLabel && (
          <button
            type="button"
            onClick={onViewAll}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-neutral-100 hover:text-teal-800 dark:hover:text-teal-400 whitespace-nowrap"
          >
            {ctaLabel}
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className={`grid grid-cols-1 gap-6 ${gridClass}`}>
        {visible.map((col) => {
          const linkedProducts = (col.productIds || [])
            .map((pid) => products.find((p) => p.id === pid))
            .filter((p): p is StorefrontProduct => Boolean(p));

          return (
            <div
              key={col.id}
              className="group flex flex-col rounded-xl overflow-hidden bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-neutral-800 hover:border-teal-500/60 dark:hover:border-teal-500/60 shadow-sm hover:shadow-xl transition-all duration-300"
            >
              <button
                type="button"
                onClick={() => onSelectTargetCategory(col.targetCategoryId || 'ALL')}
                className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100 dark:bg-neutral-800 text-left"
              >
                {col.imageUrl ? (
                  <img
                    src={col.imageUrl}
                    alt={col.title}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400 dark:text-neutral-500">
                    <Sparkles className="w-8 h-8" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/15 to-transparent" />
                {col.badge && (
                  <span className="absolute top-3 left-3 inline-flex items-center px-2.5 py-1 rounded-md bg-white/95 dark:bg-neutral-950/90 text-slate-900 dark:text-teal-300 text-[11px] font-semibold tracking-wide border border-slate-200/60 dark:border-neutral-700">
                    {col.badge}
                  </span>
                )}
                {linkedProducts.length > 0 && (
                  <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/70 text-white text-[11px] font-mono">
                    <Package className="w-3 h-3" />
                    {linkedProducts.length} article{linkedProducts.length > 1 ? 's' : ''}
                  </span>
                )}
              </button>

              <div className="flex-1 p-5 sm:p-6 flex flex-col justify-between gap-4">
                <div className="space-y-1.5">
                  {col.subtitle && (
                    <p className="text-xs font-medium text-teal-800 dark:text-teal-400">
                      {col.subtitle}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectTargetCategory(col.targetCategoryId || 'ALL')}
                    className="text-left"
                  >
                    <h3 className="text-lg font-semibold text-slate-900 dark:text-neutral-100 leading-snug group-hover:text-teal-800 dark:group-hover:text-teal-300 transition-colors">
                      {col.title}
                    </h3>
                  </button>
                  {col.description && (
                    <p className="text-sm text-slate-600 dark:text-neutral-400 leading-relaxed line-clamp-3">
                      {col.description}
                    </p>
                  )}
                </div>

                {/* Aperçu des produits associés à la collection */}
                {linkedProducts.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
                    <div className="space-y-1.5">
                      {linkedProducts.slice(0, 3).map((prod) => (
                        <button
                          key={prod.id}
                          type="button"
                          onClick={() => onSelectProduct?.(prod)}
                          className="w-full flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-neutral-800/70 transition-colors text-left"
                        >
                          <div className="w-9 h-9 rounded-md overflow-hidden bg-slate-100 dark:bg-neutral-800 shrink-0">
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
                            <p className="text-xs font-medium text-slate-900 dark:text-neutral-100 truncate">
                              {prod.name}
                            </p>
                            <p className="text-[11px] font-mono text-teal-800 dark:text-teal-400">
                              {formatXOF(prod.publicPriceXof)}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => onSelectTargetCategory(col.targetCategoryId || 'ALL')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-neutral-100 hover:text-teal-700 dark:hover:text-teal-300 transition-colors self-start"
                >
                  {col.ctaLabel || 'Découvrir'}
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
