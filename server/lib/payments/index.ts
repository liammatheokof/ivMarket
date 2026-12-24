import { PaymentProvider, PaymentProviderId } from './types.ts';
import { SandboxPaymentProvider } from './sandbox.ts';
import { isProductionMode } from '../env.ts';

/**
 * MODE HISTORIQUE — ARCHIVÉ (chantier C0, voir docs/PAIEMENTS.md).
 *
 * La plateforme encaisse **exclusivement en espèces à la livraison**. Ce registre
 * de passerelles n'est plus monté par défaut : il ne sert qu'à rejouer/relire
 * d'éventuels flux historiques lorsque `PAYMENTS_LEGACY=1` est explicitement
 * positionné (diagnostic, migration). Sinon :
 * - `getPaymentProvider()` renvoie `null` pour tous les opérateurs ;
 * - `listPaymentProviders()` renvoie tout en `UNAVAILABLE` ;
 * - toutes les opérations de paiement en ligne sont refusées.
 *
 * Aucune passerelle réelle (Wave, Orange Money, MTN MoMo, Moov Money, carte)
 * n'a jamais été activée : le produit ne les propose pas.
 */

export const KNOWN_PAYMENT_PROVIDERS: readonly PaymentProviderId[] = [
  'SANDBOX',
  'WAVE',
  'ORANGE_MONEY',
  'MTN_MOMO',
  'MOOV_MONEY',
  'CARD',
] as const;

/** Le mode passerelles n'existe que pour l'archéologie des données, jamais par défaut. */
export function isPaymentsLegacyEnabled(): boolean {
  return (process.env.PAYMENTS_LEGACY || '').trim() === '1';
}

export function isKnownPaymentProvider(value: string): value is PaymentProviderId {
  return (KNOWN_PAYMENT_PROVIDERS as readonly string[]).includes(value);
}

function getSandbox(): SandboxPaymentProvider | null {
  if (isProductionMode()) return null;
  if (!isPaymentsLegacyEnabled()) return null;
  if (process.env.PAYMENTS_SANDBOX === 'false') return null;
  const secret = (process.env.SANDBOX_WEBHOOK_SECRET || '').trim();
  if (!secret) return null;
  try {
    return new SandboxPaymentProvider({ enabled: true, webhookSecret: secret });
  } catch {
    return null;
  }
}

export function getPaymentProvider(id: PaymentProviderId): PaymentProvider | null {
  if (!isPaymentsLegacyEnabled()) return null;
  if (id !== 'SANDBOX') return null;
  return getSandbox();
}

export function listPaymentProviders(): { id: PaymentProviderId; mode: string; available: boolean }[] {
  if (!isPaymentsLegacyEnabled()) {
    return KNOWN_PAYMENT_PROVIDERS.map((id) => ({ id, mode: 'UNAVAILABLE', available: false }));
  }
  return KNOWN_PAYMENT_PROVIDERS.map((id) => {
    const p = id === 'SANDBOX' ? getSandbox() : null;
    return { id, mode: p ? p.mode : 'UNAVAILABLE', available: p !== null };
  });
}

export { SandboxPaymentProvider };
