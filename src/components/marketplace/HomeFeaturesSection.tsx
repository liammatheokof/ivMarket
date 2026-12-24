import {
  Banknote,
  CheckCircle2,
  Clock,
  Headphones,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Truck,
} from 'lucide-react';
import type { CmsFeatureIconKey, CmsFeatureItem } from '../../../shared/types.ts';

const ICON_MAP: Record<CmsFeatureIconKey, typeof CheckCircle2> = {
  check: CheckCircle2,
  truck: Truck,
  banknote: Banknote,
  rotate: RotateCcw,
  shield: ShieldCheck,
  sparkles: Sparkles,
  clock: Clock,
  headphones: Headphones,
};

export function HomeFeaturesSection({
  returnPolicyDays,
  title = 'Pourquoi commander sur BabiSource',
  subtitle = 'Un fonctionnement clair conçu pour les achats du quotidien à Abidjan.',
  items,
}: {
  returnPolicyDays: number;
  title?: string;
  subtitle?: string;
  items?: CmsFeatureItem[];
}) {
  const features: CmsFeatureItem[] =
    items && items.length > 0
      ? items
      : [
          {
            id: 'feat-stock',
            icon: 'check',
            title: 'Disponibilité vérifiée',
            description:
              'Aucune expédition à l’aveugle : nous confirmons le stock réel avec nos partenaires avant le départ du livreur.',
          },
          {
            id: 'feat-delivery',
            icon: 'truck',
            title: 'Livraison Abidjan transparente',
            description:
              'Tarif affiché selon votre commune, créneau au choix et code de confirmation à 4 chiffres à la remise du colis.',
          },
          {
            id: 'feat-payment',
            icon: 'banknote',
            title: '100 % espèces à la livraison',
            description:
              'Aucun prépaiement, aucun Mobile Money : vous réglez en espèces au livreur, avec la monnaie préparée sur demande.',
          },
          {
            id: 'feat-returns',
            icon: 'rotate',
            title: `Retours sous ${returnPolicyDays} jours`,
            description:
              'Un article ne correspond pas ? Notre service client encadre l’échange ou le retour en toute transparence.',
          },
        ];

  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
      <div className="border-b border-slate-200 dark:border-neutral-800 pb-4">
        <h2 className="text-2xl font-semibold text-slate-900 dark:text-neutral-100 tracking-tight">
          {title}
        </h2>
        {subtitle && (
          <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">{subtitle}</p>
        )}
      </div>

      <div
        className={`bg-white dark:bg-neutral-900 border border-slate-200/80 dark:border-neutral-800 rounded-xl p-8 sm:p-10 grid grid-cols-1 sm:grid-cols-2 ${
          features.length >= 4 ? 'lg:grid-cols-4' : features.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
        } gap-8`}
      >
        {features.map((feat) => {
          const Icon = ICON_MAP[feat.icon] || CheckCircle2;
          return (
            <div key={feat.id} className="space-y-3">
              <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-neutral-800 flex items-center justify-center text-teal-700 dark:text-teal-400">
                <Icon className="w-5 h-5" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-neutral-100 leading-snug">
                {feat.title}
              </h3>
              <p className="text-sm text-slate-600 dark:text-neutral-400 leading-relaxed">
                {feat.description}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
