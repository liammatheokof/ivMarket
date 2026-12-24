import { useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Mail } from 'lucide-react';
import type { MarketplaceCmsConfig } from '../../../shared/types.ts';
import { storefrontApi, type StorefrontCategory } from '../../lib/storefrontApi.ts';

export function NewsletterSection({
  categories,
  cms,
}: {
  categories: StorefrontCategory[];
  cms?: MarketplaceCmsConfig['newsletterSection'];
}) {
  const [email, setEmail] = useState('');
  const [interest, setInterest] = useState('ALL');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const eyebrow = cms?.eyebrow ?? 'Alertes arrivages · Abidjan';
  const title = cms?.title ?? 'Ne manquez aucun nouvel arrivage';
  const description =
    cms?.description ??
    'Recevez nos sélections vérifiées, baisses de prix en FCFA et réassorts disponibles chez nos partenaires. Désinscription en un clic, zéro spam.';
  const placeholder = cms?.placeholder ?? 'votre@email.com';
  const buttonLabel = cms?.buttonLabel ?? 'S’inscrire';
  const interestLabel = cms?.interestLabel ?? 'Centre d’intérêt :';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setError('Veuillez saisir une adresse e-mail valide.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await storefrontApi.subscribeNewsletter({ email: trimmed, interest });
      setSuccessMessage(res.message);
      setEmail('');
    } catch (err) {
      setError((err as Error).message || 'Impossible de valider votre inscription.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8">
      <div className="bg-slate-900 dark:bg-neutral-900 dark:border dark:border-neutral-800 text-white rounded-2xl p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
        <div className="lg:col-span-6 space-y-3">
          {eyebrow && (
            <div className="inline-flex items-center gap-2 text-xs font-medium text-teal-400">
              <Mail className="w-4 h-4" />
              <span>{eyebrow}</span>
            </div>
          )}
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            {title}
          </h2>
          {description && (
            <p className="text-sm text-neutral-300 leading-relaxed max-w-lg">{description}</p>
          )}
        </div>

        <div className="lg:col-span-6">
          {successMessage ? (
            <div className="bg-white/10 border border-teal-500/40 rounded-lg p-5 flex items-start gap-3 text-sm text-white">
              <CheckCircle2 className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-medium">{successMessage}</p>
                <button
                  type="button"
                  onClick={() => setSuccessMessage(null)}
                  className="text-xs text-teal-300 hover:underline"
                >
                  Inscrire une autre adresse
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3" noValidate>
              <div className="flex flex-col sm:flex-row gap-3">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(null);
                  }}
                  placeholder={placeholder}
                  aria-label="Adresse e-mail pour la newsletter"
                  className="flex-1 rounded-md bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 border border-transparent focus:border-teal-500"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-md bg-teal-600 text-white text-sm font-medium hover:bg-teal-500 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {submitting ? 'Envoi...' : buttonLabel}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-neutral-300">
                <span className="text-neutral-400">{interestLabel}</span>
                <select
                  value={interest}
                  onChange={(e) => setInterest(e.target.value)}
                  aria-label="Centre d'intérêt newsletter"
                  className="rounded bg-white/10 border border-white/20 px-2.5 py-1 text-xs text-white"
                >
                  <option value="ALL" className="text-slate-900">
                    Toutes les catégories
                  </option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.slug} className="text-slate-900">
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              {error && <p className="text-xs text-red-300">{error}</p>}
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
