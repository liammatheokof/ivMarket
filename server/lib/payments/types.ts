/**
 * Abstraction commune des fournisseurs de paiement (PROMPT_MASTER §14).
 *
 * Chaque opérateur (Wave, Orange Money, MTN MoMo, Moov Money, carte) possède son
 * propre adaptateur. Tant qu'aucune clé API réelle n'est configurée, seul
 * l'adaptateur SANDBOX est actif : il ne renvoie JAMAIS un faux succès de
 * paiement et n'est utilisable que hors production.
 *
 * Règles de sécurité implémentées côté appelant (routes) :
 * - un paiement "initié" n'est jamais un paiement "confirmé" ;
 * - la confirmation passe uniquement par verifyPayment / processWebhook ;
 * - les montants et références sont toujours vérifiés ;
 * - les webhooks vérifient leur signature avant tout traitement.
 */

export type PaymentProviderId = 'SANDBOX' | 'WAVE' | 'ORANGE_MONEY' | 'MTN_MOMO' | 'MOOV_MONEY' | 'CARD';

export interface InitializePaymentInput {
  /** Référence de paiement unique et idempotente (ex. `WAVE-CMD-2026-001`). */
  reference: string;
  /** Montant attendu en FCFA entiers — jamais recalculé depuis le client. */
  expectedAmountXof: number;
  method: PaymentProviderId;
  customerPhone?: string;
  /** URL de retour navigateur (informatique uniquement, jamais source de vérité). */
  returnUrl?: string;
}

export type PaymentInitiationStatus = 'INITIATED' | 'REJECTED';

export interface InitializedPayment {
  status: PaymentInitiationStatus;
  providerId: PaymentProviderId;
  reference: string;
  /** URL de paiement à présenter au client, si l'opérateur en fournit une. */
  checkoutUrl: string | null;
  /** Idempotency key transmise à l'opérateur. */
  providerPaymentId: string | null;
  message: string;
}

export interface VerifyPaymentInput {
  reference: string;
  expectedAmountXof: number;
  providerPaymentId?: string | null;
}

export type PaymentVerification =
  | { status: 'CONFIRMED'; reference: string; paidAmountXof: number; providerPaymentId: string | null }
  | { status: 'PENDING' | 'FAILED' | 'EXPIRED' | 'CANCELLED'; reference: string; paidAmountXof: number; providerPaymentId: string | null; reason: string };

export interface WebhookEvent {
  providerId: PaymentProviderId;
  /** Corps brut du webhook, tel que reçu (vérification de signature dessus). */
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
}

export interface ProcessedWebhook {
  reference: string;
  status: PaymentVerification['status'];
  paidAmountXof: number;
  currency?: string;
  eventId?: string;
  providerPaymentId: string | null;
  /** Trace horodatée, stockée sans donnée sensible. */
  eventLog: string;
}

export interface PaymentProvider {
  readonly id: PaymentProviderId;
  /** Mode réel (clés configurées) ou bac à sable clairement identifié. */
  readonly mode: 'LIVE' | 'SANDBOX' | 'UNAVAILABLE';
  initializePayment(input: InitializePaymentInput): Promise<InitializedPayment>;
  verifyPayment(input: VerifyPaymentInput): Promise<PaymentVerification>;
  processWebhook(event: WebhookEvent): Promise<ProcessedWebhook> | ProcessedWebhook;
  verifyWebhookSignature(event: WebhookEvent): boolean;
}

export class PaymentProviderError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'PaymentProviderError';
  }
}
