import { Router, raw } from "express";
import {
  getPaymentProvider,
  listPaymentProviders,
} from "../lib/payments/index.ts";
import { PaymentProviderError } from "../lib/payments/types.ts";
import { withTransaction } from "../store.ts";
import { requirePermission } from "../middleware/auth.ts";

/**
 * Routes paiement (PROMPT_MASTER §14 & §16) :
 * - GET  /payments/providers            — adaptateurs disponibles (diagnostic).
 * - POST /payments/webhooks/:provider   — réception signée (corps brut conservé
 *                                         pour la vérification HMAC) ; idempotent.
 */
export const paymentsRouter = Router();

// Le corps brut est nécessaire à la vérification de signature des webhooks.
paymentsRouter.post(
  "/webhooks/:provider",
  raw({ type: "*/*", limit: "256kb" }),
  async (req, res) => {
    const provider = getPaymentProvider(
      req.params.provider.toUpperCase() as never,
    );
    if (!provider) {
      res.status(501).json({
        error:
          "Fournisseur de paiement non configuré (clés API externes requises).",
      });
      return;
    }
    try {
      const rawBody = Buffer.isBuffer(req.body)
        ? req.body.toString("utf8")
        : String(req.body ?? "");
      const headers = req.headers as Record<
        string,
        string | string[] | undefined
      >;
      const result = await provider.processWebhook({
        providerId: provider.id,
        rawBody,
        headers,
      });
      // Idempotence + vérification du montant, dans une transaction atomique.
      const outcome = await withTransaction((state) => {
        const payment = state.payments.find(
          (p) => p.reference === result.reference,
        );
        if (!payment) {
          return {
            conflict: false,
            message: "Référence inconnue — événement journalisé, aucun effet.",
          };
        }
        if (payment.status === "COLLECTED" || payment.status === "REMITTED") {
          return {
            conflict: false,
            message: "Webhook déjà traité (idempotent).",
          };
        }
        if (result.paidAmountXof !== payment.expectedAmountXof) {
          payment.note = `Écart montant attendu ${payment.expectedAmountXof} ≠ reçu ${result.paidAmountXof} — confirmation refusée.`;
          return {
            conflict: true,
            message: "Montant du webhook différent du montant attendu.",
          };
        }
        payment.status = "COLLECTED";
        payment.collectedAmountXof = result.paidAmountXof;
        payment.varianceXof = 0;
        payment.collectedAt = new Date().toISOString();
        payment.note = result.eventLog;
        return { conflict: false, message: "Paiement confirmé." };
      });
      if (outcome.conflict) {
        res.status(409).json({ error: outcome.message });
        return;
      }
      res.json({ success: true, message: outcome.message });
    } catch (err) {
      if (err instanceof PaymentProviderError) {
        res.status(400).json({ error: err.message, code: err.code });
        return;
      }
      res.status(500).json({ error: "Erreur serveur" });
    }
  },
);

paymentsRouter.get(
  "/providers",
  requirePermission("finance:view"),
  (_req, res) => {
    res.json({ providers: listPaymentProviders() });
  },
);
