import { PaymentProvider, PaymentProviderId } from './types.ts';
import { SandboxPaymentProvider } from './sandbox.ts';
import { isProductionMode } from '../env.ts';

/**
 * Registre des fournisseurs de paiement.
 * - En production (`NODE_ENV=production` ou `APP_ENV=production`), SANDBOX est
 *   strictement désactivé et aucun secret fallback n'est accepté.
 * - Hors production, SANDBOX exige `PAYMENTS_SANDBOX !== 'false'` ET un
 *   `SANDBOX_WEBHOOK_SECRET` explicite dans l'environnement.
 * - Les opérateurs réels (Wave, Orange Money, MTN MoMo, Moov Money, carte)
 *   restent UNAVAILABLE tant que leurs credentials officiels ne sont pas fournis.
 */

export const KNOWN_PAYMENT_PROVIDERS: readonly PaymentProviderId[] = [
  'SANDBOX',
  'WAVE',
  'ORANGE_MONEY',
  'MTN_MOMO',
  'MOOV_MONEY',
  'CARD',
] as const;

export function isKnownPaymentProvider(value: string): value is PaymentProviderId {
  return (KNOWN_PAYMENT_PROVIDERS as readonly string[]).includes(value);
}

function getSandbox(): SandboxPaymentProvider | null {
  if (isProductionMode()) return null;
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
  if (id !== 'SANDBOX') return null;
  return getSandbox();
}

export function listPaymentProviders(): { id: PaymentProviderId; mode: string; available: boolean }[] {
  return KNOWN_PAYMENT_PROVIDERS.map((id) => {
    const p = id === 'SANDBOX' ? getSandbox() : null;
    return { id, mode: p ? p.mode : 'UNAVAILABLE', available: p !== null };
  });
}

export { SandboxPaymentProvider };
