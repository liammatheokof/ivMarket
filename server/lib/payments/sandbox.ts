import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  InitializedPayment,
  PaymentProvider,
  PaymentProviderError,
  PaymentVerification,
  ProcessedWebhook,
  WebhookEvent,
} from "./types.ts";
import { isProductionMode } from "../env.ts";

/**
 * Adaptateur SANDBOX — strictement réservé hors production.
 *
 * Sécurité :
 * - Refusé dès que NODE_ENV=production ou APP_ENV=production.
 * - Secret HMAC explicite obligatoire (aucun secret codé en dur).
 * - Signature vérifiée en temps constant sur le corps HTTP brut.
 * - Protection anti-rejeu temporelle si `x-sandbox-timestamp` est transmis (±5 min).
 * - Validation stricte du montant entier > 0, de la référence et de la devise XOF.
 */

const MAX_WEBHOOK_SKEW_MS = 5 * 60 * 1000;

interface SandboxConfig {
  enabled: boolean;
  /** Secret HMAC partagé avec l'émetteur des webhooks sandbox (démo/tests). */
  webhookSecret: string;
}

function parseTimestampMs(raw: string): number | null {
  const numeric = Number(raw.trim());
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  // Accepte les timestamps Unix en secondes (10 chiffres) ou en millisecondes (13 chiffres)
  return numeric < 1e12 ? numeric * 1000 : numeric;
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
    if (isProductionMode()) {
      throw new PaymentProviderError(
        "L'adaptateur de paiement Sandbox est interdit en production.",
        "SANDBOX_FORBIDDEN_IN_PRODUCTION",
      );
    }
    if (!config.webhookSecret || !config.webhookSecret.trim()) {
      throw new PaymentProviderError(
        "SANDBOX_WEBHOOK_SECRET est requis pour activer le mode Sandbox.",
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
    // Aucun état de paiement inventé : la seule voie de confirmation est le webhook signé.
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
    const signature = (Array.isArray(provided) ? provided[0] : provided)?.trim();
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

    const tsHeader = event.headers["x-sandbox-timestamp"];
    const tsRaw = Array.isArray(tsHeader) ? tsHeader[0] : tsHeader;
    if (tsRaw !== undefined && String(tsRaw).trim() !== "") {
      const tsMs = parseTimestampMs(String(tsRaw));
      if (tsMs === null || Math.abs(Date.now() - tsMs) > MAX_WEBHOOK_SKEW_MS) {
        throw new PaymentProviderError(
          "Horodatage de webhook sandbox invalide ou expiré.",
          "EXPIRED_WEBHOOK_TIMESTAMP",
        );
      }
    }

    let payload: {
      eventId?: string;
      reference?: string;
      amountXof?: number;
      currency?: string;
      status?: string;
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

    const reference =
      typeof payload.reference === "string" ? payload.reference.trim() : "";
    const { amountXof, providerPaymentId } = payload;
    if (
      !reference ||
      reference.length > 120 ||
      amountXof === undefined ||
      !Number.isInteger(amountXof) ||
      amountXof <= 0
    ) {
      throw new PaymentProviderError(
        "Webhook sandbox incomplet (référence et montant entier positif requis).",
        "INVALID_WEBHOOK_PAYLOAD",
      );
    }

    const currency =
      typeof payload.currency === "string" && payload.currency.trim()
        ? payload.currency.trim().toUpperCase()
        : "XOF";
    if (currency !== "XOF") {
      throw new PaymentProviderError(
        `Devise non supportée (${currency}). Seule la devise XOF est acceptée.`,
        "INVALID_CURRENCY",
      );
    }

    const rawStatus =
      typeof payload.status === "string" && payload.status.trim()
        ? payload.status.trim().toUpperCase()
        : "CONFIRMED";
    const allowedStatuses = new Set([
      "CONFIRMED",
      "PENDING",
      "FAILED",
      "EXPIRED",
      "CANCELLED",
    ]);
    const status = (
      allowedStatuses.has(rawStatus) ? rawStatus : "PENDING"
    ) as PaymentVerification["status"];

    const eventId =
      typeof payload.eventId === "string" && payload.eventId.trim()
        ? payload.eventId.trim().slice(0, 120)
        : `ev_${createHash("sha256").update(event.rawBody).digest("hex").slice(0, 24)}`;

    return {
      reference,
      status,
      paidAmountXof: amountXof,
      currency,
      eventId,
      providerPaymentId:
        providerPaymentId ??
        SandboxPaymentProvider.providerPaymentId(reference),
      eventLog: `[sandbox] webhook vérifié (${event.providerId}, evt=${eventId}) le ${new Date().toISOString()} — référence ${reference}`,
    };
  }
}
