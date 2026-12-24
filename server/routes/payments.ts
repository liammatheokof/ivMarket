import { Router, raw } from "express";
import {
  getPaymentProvider,
  isKnownPaymentProvider,
  listPaymentProviders,
} from "../lib/payments/index.ts";
import { PaymentProviderError } from "../lib/payments/types.ts";
import { generateId, withTransaction } from "../store.ts";
import { recomputeOrderOverallStatus } from "../engine.ts";
import { pushAudit } from "../lib/audit.ts";
import { requirePermission } from "../middleware/auth.ts";
import type { PaymentWebhookEventRecord } from "../../shared/types.ts";

/**
 * Routeur webhooks paiement — DOIT être monté AVANT `express.json()` global
 * afin que `express.raw()` préserve les octets exacts nécessaires à la
 * vérification de signature HMAC.
 */
export const paymentsWebhookRouter = Router();

const MAX_WEBHOOK_HISTORY = 500;

function appendWebhookEvent(
  state: { webhookEvents?: PaymentWebhookEventRecord[] },
  entry: Omit<PaymentWebhookEventRecord, "id" | "receivedAt">,
  now: string,
) {
  if (!Array.isArray(state.webhookEvents)) state.webhookEvents = [];
  state.webhookEvents.unshift({
    id: generateId("whe"),
    receivedAt: now,
    ...entry,
  });
  if (state.webhookEvents.length > MAX_WEBHOOK_HISTORY) {
    state.webhookEvents.length = MAX_WEBHOOK_HISTORY;
  }
}

paymentsWebhookRouter.post(
  "/:provider",
  raw({ type: "*/*", limit: "256kb" }),
  async (req, res) => {
    const providerKey = String(req.params.provider || "").trim().toUpperCase();
    if (!isKnownPaymentProvider(providerKey)) {
      res.status(404).json({ error: "Fournisseur de paiement inconnu." });
      return;
    }

    const provider = getPaymentProvider(providerKey);
    if (!provider) {
      res.status(501).json({
        error:
          "Fournisseur de paiement indisponible ou non configuré (clés API externes requises).",
      });
      return;
    }

    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({
        error: "Corps brut de webhook indisponible pour la vérification de signature.",
      });
      return;
    }

    try {
      const rawBody = req.body.toString("utf8");
      const headers = req.headers as Record<
        string,
        string | string[] | undefined
      >;
      const result = await provider.processWebhook({
        providerId: provider.id,
        rawBody,
        headers,
      });

      const currency = (result.currency || "XOF").toUpperCase();
      const eventId = result.eventId || `${provider.id}:${result.reference}:${result.paidAmountXof}`;

      // Idempotence durable + vérification devise/montant + écriture grand livre atomiques.
      const outcome = await withTransaction((state) => {
        if (!Array.isArray(state.webhookEvents)) state.webhookEvents = [];
        const now = new Date().toISOString();

        // 1. Déduplication stricte sur eventId
        if (
          state.webhookEvents.some(
            (ev) => ev.providerId === provider.id && ev.eventId === eventId,
          )
        ) {
          return {
            httpStatus: 200,
            error: null as string | null,
            message: "Webhook déjà traité (idempotent).",
          };
        }

        // 2. Contrôle strict de la devise
        if (currency !== "XOF") {
          appendWebhookEvent(
            state,
            {
              providerId: provider.id,
              eventId,
              reference: result.reference,
              amountXof: result.paidAmountXof,
              currency,
              outcome: "REJECTED_CURRENCY",
              note: `Devise rejetée : ${currency} (XOF attendu).`,
            },
            now,
          );
          pushAudit(
            state,
            "PAYMENT_WEBHOOK_REJECTED",
            "PAYMENT",
            result.reference,
            `Webhook ${provider.id} rejeté : devise ${currency} non supportée (réf. ${result.reference}).`,
            null,
            currency,
            { name: `WEBHOOK:${provider.id}`, role: "SUPER_ADMIN" },
          );
          return {
            httpStatus: 400,
            error: "Devise du webhook invalide (XOF requis).",
            message: null as string | null,
          };
        }

        const payment = state.payments.find(
          (p) => p.reference === result.reference,
        );
        if (!payment) {
          appendWebhookEvent(
            state,
            {
              providerId: provider.id,
              eventId,
              reference: result.reference,
              amountXof: result.paidAmountXof,
              currency,
              outcome: "UNKNOWN_REF",
              note: "Référence inconnue — aucun effet.",
            },
            now,
          );
          pushAudit(
            state,
            "PAYMENT_WEBHOOK_UNKNOWN",
            "PAYMENT",
            result.reference,
            `Webhook ${provider.id} reçu pour référence inconnue ${result.reference}.`,
            null,
            null,
            { name: `WEBHOOK:${provider.id}`, role: "SUPER_ADMIN" },
          );
          return {
            httpStatus: 200,
            error: null as string | null,
            message: "Référence inconnue — événement journalisé, aucun effet.",
          };
        }

        // 3. Paiement déjà confirmé / reversé / remboursé : ne jamais re-créditer ni rétrograder
        if (
          payment.status === "COLLECTED" ||
          payment.status === "REMITTED" ||
          payment.status === "REFUNDED"
        ) {
          appendWebhookEvent(
            state,
            {
              providerId: provider.id,
              eventId,
              reference: result.reference,
              amountXof: result.paidAmountXof,
              currency,
              outcome: "DUPLICATE",
              note: `Paiement déjà en statut ${payment.status}.`,
            },
            now,
          );
          return {
            httpStatus: 200,
            error: null as string | null,
            message: "Webhook déjà traité (idempotent).",
          };
        }

        // 4. Seul un statut CONFIRMED déclenche l'encaissement
        if (result.status !== "CONFIRMED") {
          appendWebhookEvent(
            state,
            {
              providerId: provider.id,
              eventId,
              reference: result.reference,
              amountXof: result.paidAmountXof,
              currency,
              outcome: "IGNORED_STATUS",
              note: `Statut webhook ${result.status} journalisé sans encaissement.`,
            },
            now,
          );
          return {
            httpStatus: 200,
            error: null as string | null,
            message: `Événement ${result.status} journalisé sans confirmation.`,
          };
        }

        // 5. Contrôle exact du montant entier attendu
        if (result.paidAmountXof !== payment.expectedAmountXof) {
          const note = `Écart montant attendu ${payment.expectedAmountXof} ≠ reçu ${result.paidAmountXof} — confirmation refusée.`;
          payment.note = note;
          appendWebhookEvent(
            state,
            {
              providerId: provider.id,
              eventId,
              reference: result.reference,
              amountXof: result.paidAmountXof,
              currency,
              outcome: "REJECTED_AMOUNT",
              note,
            },
            now,
          );
          pushAudit(
            state,
            "PAYMENT_WEBHOOK_REJECTED",
            "PAYMENT",
            payment.id,
            `Webhook ${provider.id} rejeté sur ${payment.orderReference} : ${note}`,
            payment.status,
            payment.status,
            { name: `WEBHOOK:${provider.id}`, role: "SUPER_ADMIN" },
          );
          return {
            httpStatus: 409,
            error: "Montant du webhook différent du montant attendu.",
            message: null as string | null,
          };
        }

        // 6. Confirmation atomique : paiement + grand livre + frais + sous-commandes + audit
        const prevStatus = payment.status;
        const delta = Math.max(0, result.paidAmountXof - payment.collectedAmountXof);
        payment.status = "COLLECTED";
        payment.collectedAmountXof = result.paidAmountXof;
        payment.varianceXof = 0;
        payment.collectedAt = payment.collectedAt || now;
        payment.verifiedBy = `WEBHOOK:${provider.id}`;
        payment.note = result.eventLog;

        if (
          delta > 0 &&
          !state.ledger.some(
            (l) =>
              l.entryType === "CUSTOMER_PAYMENT" &&
              l.orderId === payment.orderId &&
              l.reference === payment.reference,
          )
        ) {
          state.ledger.unshift({
            id: generateId("led"),
            direction: "INFLOW",
            entryType: "CUSTOMER_PAYMENT",
            amountXof: delta,
            reference: payment.reference,
            orderId: payment.orderId,
            supplierId: null,
            description: `Encaissement webhook ${provider.id} — ${payment.orderReference}`,
            actor: `WEBHOOK:${provider.id}`,
            createdAt: now,
          });
        }

        const feePct = state.settings.mobileMoneyFeePct[payment.method] || 0;
        const totalFee = Math.round((result.paidAmountXof * feePct) / 100);
        if (
          totalFee > 0 &&
          !state.ledger.some(
            (l) => l.entryType === "PAYMENT_FEE" && l.orderId === payment.orderId,
          )
        ) {
          payment.paymentFeeXof = totalFee;
          state.ledger.unshift({
            id: generateId("led"),
            direction: "OUTFLOW",
            entryType: "PAYMENT_FEE",
            amountXof: totalFee,
            reference: `FEE-${payment.orderReference}`,
            orderId: payment.orderId,
            supplierId: null,
            description: `Commission ${payment.method} (${feePct}%) — ${payment.orderReference}`,
            actor: "Système",
            createdAt: now,
          });
        }

        for (const sub of state.subOrders) {
          if (
            sub.orderId === payment.orderId &&
            (sub.status === "PAYMENT_PENDING" || sub.status === "DELIVERED")
          ) {
            const prevSubStatus = sub.status;
            sub.status = "PAYMENT_CONFIRMED";
            sub.updatedAt = now;
            sub.history.push({
              id: generateId("h"),
              fromStatus: prevSubStatus,
              toStatus: "PAYMENT_CONFIRMED",
              actor: `WEBHOOK:${provider.id}`,
              role: "SUPER_ADMIN",
              note: `Paiement confirmé par webhook ${provider.id} (${result.paidAmountXof} FCFA, réf. ${payment.reference}).`,
              createdAt: now,
            });
          }
        }
        recomputeOrderOverallStatus(payment.orderId, state);

        appendWebhookEvent(
          state,
          {
            providerId: provider.id,
            eventId,
            reference: result.reference,
            amountXof: result.paidAmountXof,
            currency,
            outcome: "CONFIRMED",
            note: result.eventLog,
          },
          now,
        );
        pushAudit(
          state,
          "PAYMENT_WEBHOOK_CONFIRMED",
          "PAYMENT",
          payment.id,
          `Paiement ${payment.orderReference} confirmé par webhook ${provider.id} (${result.paidAmountXof} FCFA, evt=${eventId}).`,
          prevStatus,
          "COLLECTED",
          { name: `WEBHOOK:${provider.id}`, role: "SUPER_ADMIN" },
        );

        return {
          httpStatus: 200,
          error: null as string | null,
          message: "Paiement confirmé.",
        };
      });

      if (outcome.error) {
        res.status(outcome.httpStatus).json({ error: outcome.error });
        return;
      }
      res.status(outcome.httpStatus).json({ success: true, message: outcome.message });
    } catch (err) {
      if (err instanceof PaymentProviderError) {
        const status = err.code === "INVALID_WEBHOOK_SIGNATURE" ? 401 : 400;
        res.status(status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: "Erreur serveur" });
    }
  },
);

/** Routeur paiements authentifiés (monté après `express.json()`). */
export const paymentsRouter = Router();

paymentsRouter.get(
  "/providers",
  requirePermission("finance:read"),
  (_req, res) => {
    res.json({ providers: listPaymentProviders() });
  },
);
