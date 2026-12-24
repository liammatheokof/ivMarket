import { ArrowRight, CheckCircle2 } from 'lucide-react';
import type { CmsRouteTarget, MarketplaceCmsConfig } from '../../../shared/types.ts';

const FALLBACK_HERO_IMAGE = '/src/assets/images/marketplace_hero_abidjan_1797968745449.webp';

function getObjectPositionClass(pos?: string): string {
  switch (pos) {
    case 'top':
      return 'object-top';
    case 'bottom':
      return 'object-bottom';
    case 'left':
      return 'object-left';
    case 'right':
      return 'object-right';
    default:
      return 'object-center';
  }
}

function getTitleSizeClass(size?: string, preview = false): string {
  if (preview) {
    if (size === 'xlarge') return 'text-2xl sm:text-3xl';
    if (size === 'normal') return 'text-lg sm:text-xl';
    return 'text-xl sm:text-2xl';
  }
  if (size === 'xlarge') return 'text-4xl sm:text-5xl lg:text-[52px]';
  if (size === 'normal') return 'text-2xl sm:text-3xl lg:text-[34px]';
  return 'text-3xl sm:text-4xl lg:text-[42px]';
}

function getMinHeightClass(height?: string, preview = false): string {
  if (preview) {
    if (height === 'tall') return 'min-h-[340px]';
    if (height === 'compact') return 'min-h-[220px]';
    return 'min-h-[280px]';
  }
  if (height === 'tall') return 'min-h-[420px] lg:min-h-[560px]';
  if (height === 'compact') return 'min-h-[260px] lg:min-h-[340px]';
  return 'min-h-[320px] lg:min-h-[440px]';
}

function getOverlayClass(theme: string, opacityRaw?: number): string {
  const pct = Math.max(0, Math.min(85, Math.round(opacityRaw ?? 55)));
  const colorBase =
    theme === 'teal'
      ? {
          0: 'bg-teal-950/0',
          15: 'bg-teal-950/15',
          30: 'bg-teal-950/30',
          45: 'bg-teal-950/45',
          55: 'bg-teal-950/55',
          65: 'bg-teal-950/65',
          75: 'bg-teal-950/75',
          85: 'bg-teal-950/85',
        }
      : {
          0: 'bg-slate-950/0',
          15: 'bg-slate-950/15',
          30: 'bg-slate-950/30',
          45: 'bg-slate-950/45',
          55: 'bg-slate-950/55',
          65: 'bg-slate-950/65',
          75: 'bg-slate-950/75',
          85: 'bg-slate-950/85',
        };
  const steps = [0, 15, 30, 45, 55, 65, 75, 85] as const;
  const closest = steps.reduce((best, curr) =>
    Math.abs(curr - pct) < Math.abs(best - pct) ? curr : best
  );
  return colorBase[closest];
}

export function MarketplaceHero({
  hero,
  onAction,
  previewMode = false,
}: {
  hero: MarketplaceCmsConfig['hero'];
  onAction?: (target: CmsRouteTarget, categoryId?: string) => void;
  previewMode?: boolean;
}) {
  const layout = hero.layout || 'split';
  const align = hero.contentAlign || 'left';
  const theme = hero.themeVariant || 'light';
  const imgUrl = hero.imageUrl?.trim() || FALLBACK_HERO_IMAGE;
  const imgPosClass = getObjectPositionClass(hero.imagePosition);
  const titleSizeClass = getTitleSizeClass(hero.titleSize, previewMode);
  const minHeightClass = getMinHeightClass(hero.minHeight, previewMode);
  const isBgLayout = layout === 'background';
  const isDarkSurface = isBgLayout || theme === 'dark' || theme === 'teal';
  const showPrimaryIcon = hero.primaryCtaShowIcon ?? true;
  const highlights = (hero.highlights || []).map((h) => h.trim()).filter(Boolean);

  const surfaceBgClass =
    theme === 'teal'
      ? 'bg-gradient-to-br from-teal-950 via-teal-900 to-slate-900 border-teal-800/70 text-white'
      : theme === 'dark'
        ? 'bg-slate-950 border-slate-800 text-white'
        : 'bg-white dark:bg-neutral-900 border-slate-200/80 dark:border-neutral-800 text-slate-900 dark:text-neutral-100';

  const badgeClass = isDarkSurface
    ? 'text-teal-300'
    : 'text-teal-800 dark:text-teal-400';

  const subtitleClass = isDarkSurface
    ? 'text-slate-200/95'
    : 'text-slate-600 dark:text-neutral-400';

  const primaryStyle = hero.primaryCtaStyle || (isDarkSurface ? 'white' : 'solid');
  const primaryBtnClass =
    primaryStyle === 'teal'
      ? 'bg-teal-600 text-white hover:bg-teal-500 border border-teal-500/40'
      : primaryStyle === 'white'
        ? 'bg-white text-slate-900 hover:bg-slate-100 border border-white'
        : primaryStyle === 'outline'
          ? isDarkSurface
            ? 'bg-transparent text-white border border-white/80 hover:bg-white/10'
            : 'bg-transparent text-slate-900 dark:text-white border border-slate-900 dark:border-neutral-200 hover:bg-slate-900/5 dark:hover:bg-white/10'
          : 'bg-slate-900 dark:bg-teal-600 text-white hover:bg-slate-800 dark:hover:bg-teal-500 border border-transparent';

  const secondaryStyle = hero.secondaryCtaStyle || 'link';
  const secondaryBtnClass =
    secondaryStyle === 'outline'
      ? isDarkSurface
        ? 'px-4 py-2.5 rounded-md border border-white/50 text-white hover:bg-white/10'
        : 'px-4 py-2.5 rounded-md border border-slate-300 dark:border-neutral-700 text-slate-800 dark:text-neutral-200 hover:border-slate-900 dark:hover:border-neutral-400'
      : secondaryStyle === 'soft'
        ? isDarkSurface
          ? 'px-4 py-2.5 rounded-md bg-white/15 text-white hover:bg-white/25 backdrop-blur-xs'
          : 'px-4 py-2.5 rounded-md bg-slate-100 dark:bg-neutral-800 text-slate-800 dark:text-neutral-200 hover:bg-slate-200 dark:hover:bg-neutral-700'
        : isDarkSurface
          ? 'text-white/90 hover:text-white underline underline-offset-4'
          : 'text-slate-700 dark:text-neutral-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-4';

  const textBlock = (
    <div
      className={`flex flex-col justify-center ${
        align === 'center' ? 'items-center text-center mx-auto' : 'items-start text-left'
      } ${previewMode ? 'space-y-3 p-5' : 'space-y-6 p-8 sm:p-10 lg:p-12'}`}
    >
      {hero.badge && (
        <p className={`text-xs font-semibold tracking-wide ${badgeClass}`}>{hero.badge}</p>
      )}
      <h1
        className={`${titleSizeClass} font-bold tracking-tight leading-[1.1] ${
          isDarkSurface ? 'text-white' : 'text-slate-900 dark:text-neutral-100'
        } ${align === 'center' ? 'max-w-3xl' : 'max-w-xl'}`}
      >
        {hero.title || 'Votre titre principal'}
      </h1>
      {hero.subtitle && (
        <p
          className={`${previewMode ? 'text-xs' : 'text-sm sm:text-base'} leading-relaxed ${
            align === 'center' ? 'max-w-2xl' : 'max-w-md'
          } ${subtitleClass}`}
        >
          {hero.subtitle}
        </p>
      )}

      <div
        className={`flex flex-wrap items-center gap-3.5 pt-1 ${
          align === 'center' ? 'justify-center' : 'justify-start'
        }`}
      >
        <button
          type="button"
          onClick={() => onAction?.(hero.primaryCtaTarget, hero.primaryCtaCategoryId)}
          className={`inline-flex items-center gap-2 ${
            previewMode ? 'px-4 py-2 text-xs' : 'px-5 py-3 text-sm'
          } rounded-md font-medium transition-colors whitespace-nowrap ${primaryBtnClass}`}
        >
          <span>{hero.primaryCtaLabel || 'Explorer le catalogue'}</span>
          {showPrimaryIcon && <ArrowRight className={previewMode ? 'w-3.5 h-3.5' : 'w-4 h-4'} />}
        </button>

        {hero.secondaryCtaLabel && (
          <button
            type="button"
            onClick={() => onAction?.(hero.secondaryCtaTarget, hero.secondaryCtaCategoryId)}
            className={`${previewMode ? 'text-xs' : 'text-sm'} font-medium transition-colors whitespace-nowrap ${secondaryBtnClass}`}
          >
            {hero.secondaryCtaLabel}
          </button>
        )}
      </div>

      {highlights.length > 0 && (
        <div
          className={`flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 ${
            align === 'center' ? 'justify-center' : 'justify-start'
          }`}
        >
          {highlights.map((item, idx) => (
            <span
              key={`${item}-${idx}`}
              className={`inline-flex items-center gap-1.5 ${
                previewMode ? 'text-[10px]' : 'text-xs'
              } font-medium ${
                isDarkSurface ? 'text-slate-200' : 'text-slate-600 dark:text-neutral-400'
              }`}
            >
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${
                  isDarkSurface ? 'text-teal-300' : 'text-teal-700 dark:text-teal-400'
                }`}
              />
              {item}
            </span>
          ))}
        </div>
      )}
    </div>
  );

  // Mode Image de fond plein cadre
  if (isBgLayout) {
    const overlayCls = getOverlayClass(theme, hero.overlayOpacity);
    return (
      <section className={previewMode ? '' : 'max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10'}>
        <div
          className={`relative rounded-xl overflow-hidden border border-slate-200/80 dark:border-neutral-800 ${minHeightClass} flex items-center`}
        >
          <img
            src={imgUrl}
            alt={hero.imageAlt || hero.title}
            referrerPolicy="no-referrer"
            className={`absolute inset-0 w-full h-full object-cover ${imgPosClass}`}
          />
          <div className={`absolute inset-0 ${overlayCls}`} />
          <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/20" />
          <div className="relative z-10 w-full">{textBlock}</div>
        </div>
      </section>
    );
  }

  // Mode Split (texte/image ou inversé)
  const reversed = layout === 'split_reversed';
  return (
    <section className={previewMode ? '' : 'max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-10'}>
      <div
        className={`grid grid-cols-1 lg:grid-cols-12 items-stretch border rounded-xl overflow-hidden ${surfaceBgClass}`}
      >
        <div className={`lg:col-span-5 flex flex-col justify-center ${reversed ? 'lg:order-2' : 'lg:order-1'}`}>
          {textBlock}
        </div>

        <div
          className={`lg:col-span-7 relative bg-[#E8E6E1] dark:bg-neutral-800 ${minHeightClass} ${
            reversed ? 'lg:order-1' : 'lg:order-2'
          }`}
        >
          <img
            src={imgUrl}
            alt={hero.imageAlt || hero.title}
            referrerPolicy="no-referrer"
            className={`w-full h-full object-cover lg:absolute lg:inset-0 ${imgPosClass}`}
          />
        </div>
      </div>
    </section>
  );
}
