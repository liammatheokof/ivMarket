import { Banknote, Mail, MapPin, MessageCircle, Phone, ShieldCheck } from 'lucide-react';
import type { MarketplaceCmsConfig } from '../../../shared/types.ts';
import type { StorefrontCategory } from '../../lib/storefrontApi.ts';
import type { StorefrontRoute } from './MarketplaceHeader.tsx';

export function StorefrontFooter({
  platformName,
  categories,
  returnPolicyDays,
  customerName,
  cmsFooter,
  onSelectCategory,
  onViewNewest,
  onNavigate,
}: {
  platformName: string;
  categories: StorefrontCategory[];
  returnPolicyDays: number;
  customerName: string | null;
  cmsFooter?: MarketplaceCmsConfig['footer'];
  onSelectCategory: (categoryId: string) => void;
  onViewNewest: () => void;
  onNavigate: (route: StorefrontRoute) => void;
}) {
  const name = platformName || 'BabiSource';
  const tagline =
    cmsFooter?.tagline ||
    `Marketplace multi-partenaires à Abidjan. Chaque commande est confirmée auprès de nos commerçants partenaires avant départ du livreur, avec retour possible sous ${returnPolicyDays} jours.`;
  const address = cmsFooter?.address || 'Abidjan, Côte d’Ivoire · Africa/Abidjan';
  const phone = cmsFooter?.phone || '+225 · Support commandes & suivi';
  const whatsapp = cmsFooter?.whatsapp?.trim() || '';
  const email = cmsFooter?.email?.trim() || '';
  const paymentTitle = cmsFooter?.paymentNoticeTitle || 'Paiements & confiance';
  const paymentLine1 =
    cmsFooter?.paymentLine1 || 'Espèces à la livraison (COD) avec monnaie préparée sur demande.';
  const paymentLine2 =
    cmsFooter?.paymentLine2 ||
    'Wave · Orange Money · MTN MoMo · Moov Money après confirmation de stock.';
  const currencyNote = cmsFooter?.currencyNote || 'Devise unique : FCFA (XOF)';
  const copyright = cmsFooter?.copyright || `© 2026 ${name}. Tous droits réservés.`;
  const bottomNotice =
    cmsFooter?.bottomNotice || 'Livraison à domicile sur Abidjan · Paiement sécurisé & espèces';
  const showAdminLink = cmsFooter?.showAdminLink ?? true;

  return (
    <footer className="bg-black text-neutral-300 mt-20 border-t border-neutral-800">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10">
        {/* Colonne Marque */}
        <div className="lg:col-span-4 space-y-4">
          <p className="font-display text-xl font-bold tracking-tight text-white">{name}</p>
          <p className="text-sm text-neutral-400 leading-relaxed max-w-sm">{tagline}</p>
          <div className="space-y-2 pt-1 text-xs text-neutral-400 flex flex-col items-start">
            {address && (
              <p className="inline-flex items-center gap-2">
                <MapPin className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span>{address}</span>
              </p>
            )}
            {phone && (
              <p className="inline-flex items-center gap-2">
                <Phone className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span className="font-mono">{phone}</span>
              </p>
            )}
            {whatsapp && (
              <p className="inline-flex items-center gap-2">
                <MessageCircle className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span className="font-mono">WhatsApp : {whatsapp}</span>
              </p>
            )}
            {email && (
              <p className="inline-flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span>{email}</span>
              </p>
            )}
          </div>
        </div>

        {/* Colonne Catégories */}
        <div className="lg:col-span-3 space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
            Catégories
          </h3>
          <ul className="space-y-2.5 text-sm text-neutral-400">
            {categories.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onSelectCategory(c.id)}
                  className="hover:text-teal-300 transition-colors text-left"
                >
                  {c.name}
                </button>
              </li>
            ))}
          </ul>
        </div>

        {/* Colonne Service client */}
        <div className="lg:col-span-2 space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
            Boutique
          </h3>
          <ul className="space-y-2.5 text-sm text-neutral-400">
            <li>
              <button
                type="button"
                onClick={() => onNavigate('home')}
                className="hover:text-teal-300 transition-colors"
              >
                Accueil
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => onNavigate('catalog')}
                className="hover:text-teal-300 transition-colors"
              >
                Tout le catalogue
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={onViewNewest}
                className="hover:text-teal-300 transition-colors"
              >
                Nouveaux arrivages
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => onNavigate('track')}
                className="hover:text-teal-300 transition-colors"
              >
                Suivre ma commande
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => onNavigate(customerName ? 'account' : 'login')}
                className="hover:text-teal-300 transition-colors"
              >
                {customerName ? 'Mon compte' : 'Connexion / Inscription'}
              </button>
            </li>
          </ul>
        </div>

        {/* Colonne Paiements & garanties */}
        <div className="lg:col-span-3 space-y-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
            {paymentTitle}
          </h3>
          <div className="space-y-2.5 text-xs text-neutral-400">
            {paymentLine1 && (
              <p className="inline-flex items-start gap-2 leading-relaxed">
                <Banknote className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <span>{paymentLine1}</span>
              </p>
            )}
            {paymentLine2 && (
              <p className="inline-flex items-start gap-2 leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <span>{paymentLine2}</span>
              </p>
            )}
          </div>
          {currencyNote && (
            <p className="pt-2 text-[11px] font-mono text-neutral-500">{currencyNote}</p>
          )}
        </div>
      </div>

      <div className="border-t border-neutral-800/90">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-neutral-500">
          <span>{copyright}</span>
          {bottomNotice && <span className="text-neutral-400">{bottomNotice}</span>}
          {showAdminLink && (
            <a
              href="/webmaster"
              className="text-neutral-600 hover:text-neutral-400 transition-colors"
              aria-label="Accès back-office (personnel autorisé uniquement)"
            >
              Espace équipe
            </a>
          )}
        </div>
      </div>
    </footer>
  );
}
