import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  InitializedPayment,
  PaymentProvider,
  PaymentProviderError,
  PaymentVerification,
  ProcessedWebhook,
  WebhookEvent,
} from "./types";

/**
 * Adaptateur SANDBOX — PROMPT_MASTER §14 : « En l'absence de clés API réelles,
 * créer un adaptateur Sandbox clairement identifié. Ne jamais afficher un faux
 * succès de paiement. Ne jamais simuler une intégration opérateur en production. »
 *
 * Comportement :
 * - `initializePayment` crée une intention de paiement INITIATED (jamais confirmée).
 * - `verifyPayment` reste PENDING tant qu'aucun webhook sandbox signé n'est reçu.
 * - `processWebhook` exige une signature HMAC valide (`SANDBOX_WEBHOOK_SECRET`),
 *   vérifie la référence et le montant avant de confirmer.
 * - `verifyWebhookSignature` refuse toute signature absente ou invalide.
 * - En production, une `sandbox:false` explicite est refusée (fail-fast).
 */

interface SandboxConfig {
  enabled: boolean;
  /** Secret HMAC partagé avec l'émetteur des webhooks sandbox (démo/tests). */
  webhookSecret: string;
}

export class SandboxPaymentProvider implements PaymentProvider {
  readonly id = "SANDBOX" as const;
  readonly mode = "SANDBOX" as const;

  constructor(private readonly config: SandboxConfig) {
    if (!config.enabled) {
      throw new PaymentProviderError(
        "L'adaptateur de paiement Sandbox est désactivé (paiements réels requis). Configurer un opérateur réel.",
        "PAYMENT_PROVIDER_DISABLED",
      );
    }
    if (process.env.APP_ENV === "production" && !config.webhookSecret) {
      throw new PaymentProviderError(
        "SANDBOX_WEBHOOK_SECRET est obligatoire en production.",
        "SANDBOX_SECRET_REQUIRED",
      );
    }
  }

  /** Clé idempotente dérivée de la référence : stable, journalisable, sans donnée sensible. */
  static providerPaymentId(reference: string): string {
    return `sbx_${createHash("sha256").update(reference).digest("hex").slice(0, 24)}`;
  }

  static signPayload(rawBody: string, secret: string): string {
    return createHmac("sha256", secret).update(rawBody).digest("hex");
  }

  async initializePayment(input: {
    reference: string;
    expectedAmountXof: number;
  }): Promise<InitializedPayment> {
    if (
      !Number.isInteger(input.expectedAmountXof) ||
      input.expectedAmountXof <= 0
    ) {
      throw new PaymentProviderError(
        "Montant invalide (FCFA entiers attendus).",
        "INVALID_AMOUNT",
      );
    }
    return {
      status: "INITIATED",
      providerId: this.id,
      reference: input.reference,
      checkoutUrl: `/sandbox/checkout/${encodeURIComponent(input.reference)}`,
      providerPaymentId: SandboxPaymentProvider.providerPaymentId(
        input.reference,
      ),
      message: `Paiement SANDBOX initié pour ${input.reference} — en attente de confirmation via webhook signé.`,
    };
  }

  async verifyPayment(): Promise<PaymentVerification> {
    // Sans opérateur réel, aucun état de paiement ne peut être inventé ici :
    // la seule voie de confirmation est le webhook signé (processWebhook).
    return {
      status: "PENDING",
      reference: "",
      paidAmountXof: 0,
      providerPaymentId: null,
      reason:
        "Adaptateur Sandbox : la confirmation passe exclusivement par le webhook signé.",
    };
  }

  verifyWebhookSignature(event: WebhookEvent): boolean {
    const provided = event.headers["x-sandbox-signature"];
    const signature = Array.isArray(provided) ? provided[0] : provided;
    if (!signature || !this.config.webhookSecret) return false;
    const expected = SandboxPaymentProvider.signPayload(
      event.rawBody,
      this.config.webhookSecret,
    );
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  processWebhook(event: WebhookEvent): ProcessedWebhook {
    if (!this.verifyWebhookSignature(event)) {
      throw new PaymentProviderError(
        "Signature de webhook sandbox invalide.",
        "INVALID_WEBHOOK_SIGNATURE",
      );
    }
    let payload: {
      reference?: string;
      amountXof?: number;
      providerPaymentId?: string;
    };
    try {
      payload = JSON.parse(event.rawBody) as typeof payload;
    } catch {
      throw new PaymentProviderError(
        "Corps de webhook sandbox illisible.",
        "INVALID_WEBHOOK_BODY",
      );
    }
    const { reference, amountXof, providerPaymentId } = payload;
    if (
      !reference ||
      amountXof === undefined ||
      !Number.isInteger(amountXof) ||
      amountXof <= 0
    ) {
      throw new PaymentProviderError(
        "Webhook sandbox incomplet (référence et montant requis).",
        "INVALID_WEBHOOK_PAYLOAD",
      );
    }
    return {
      reference,
      status: "CONFIRMED",
      paidAmountXof: amountXof,
      providerPaymentId:
        providerPaymentId ??
        SandboxPaymentProvider.providerPaymentId(reference),
      eventLog: `[sandbox] webhook vérifié (${event.providerId}) le ${new Date().toISOString()} — référence ${reference}`,
    };
  }
}
