import { PaymentProvider, PaymentProviderId } from './types';
import { SandboxPaymentProvider } from './sandbox';

/**
 * Registre des fournisseurs de paiement (PROMPT_MASTER §14).
 * Chaque opérateur réel (Wave, Orange Money, MTN MoMo, Moov Money, carte)
 * recevra son propre adaptateur dans ce dossier, branché sur ses clés API.
 * Tant qu'aucune clé n'est configurée, seul le SANDBOX est actif.
 */

let sandboxProvider: SandboxPaymentProvider | null = null;

function getSandbox(): SandboxPaymentProvider | null {
  if (sandboxProvider) return sandboxProvider;
  const enabled = process.env.PAYMENTS_SANDBOX !== 'false';
  const secret = process.env.SANDBOX_WEBHOOK_SECRET || 'sandbox-dev-secret-change-me';
  try {
    sandboxProvider = new SandboxPaymentProvider({ enabled, webhookSecret: secret });
  } catch {
    sandboxProvider = null;
  }
  return sandboxProvider;
}

export function getPaymentProvider(id: PaymentProviderId): PaymentProvider | null {
  // Les opérateurs réels ne sont pas encore configurés : retourner null
  // (les routes répondent 501 « configuration externe requise »).
  if (id !== 'SANDBOX') return null;
  return getSandbox();
}

export function listPaymentProviders(): { id: PaymentProviderId; mode: string; available: boolean }[] {
  return (['SANDBOX', 'WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'MOOV_MONEY', 'CARD'] as PaymentProviderId[]).map((id) => {
    const p = id === 'SANDBOX' ? getSandbox() : null;
    return { id, mode: p ? p.mode : 'UNAVAILABLE', available: p !== null };
  });
}

export { SandboxPaymentProvider };
