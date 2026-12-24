import { ArrowRight } from 'lucide-react';
import type { StorefrontProduct } from '../../lib/storefrontApi.ts';
import { ProductCard } from './ProductCard.tsx';

export function HomeArrivalsSection({
  products,
  onViewAllNewest,
  onSelectProduct,
  onQuickAdd,
  eyebrow = 'Mis en ligne récemment',
  title = 'Nouveaux arrivages',
  ctaLabel = 'Voir les nouveautés',
  maxItems = 3,
}: {
  products: StorefrontProduct[];
  onViewAllNewest: () => void;
  onSelectProduct: (product: StorefrontProduct) => void;
  onQuickAdd: (product: StorefrontProduct) => void;
  eyebrow?: string;
  title?: string;
  ctaLabel?: string;
  maxItems?: number;
}) {
  const newest = [...products]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, Math.max(1, Math.min(12, maxItems)));

  if (newest.length === 0) return null;

  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-neutral-800 pb-4">
        <div>
          {eyebrow && (
            <p className="text-xs font-medium text-teal-800 dark:text-teal-400">{eyebrow}</p>
          )}
          <h2 className="text-2xl font-semibold text-slate-900 dark:text-neutral-100 tracking-tight mt-0.5">
            {title}
          </h2>
        </div>
        {ctaLabel && (
          <button
            type="button"
            onClick={onViewAllNewest}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-neutral-100 hover:text-teal-800 dark:hover:text-teal-400 whitespace-nowrap"
          >
            {ctaLabel}
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8">
        {newest.map((p) => (
          <ProductCard
            key={p.id}
            product={p}
            onSelect={onSelectProduct}
            onQuickAdd={onQuickAdd}
          />
        ))}
      </div>
    </section>
  );
}
