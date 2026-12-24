import express from 'express';
import { z } from 'zod';
import {
  ALLOWED_SUBORDER_TRANSITIONS,
  type PaymentMethod,
  type ReconciliationProvider,
  type ReconciliationRecord,
  type RefundRecord,
} from '../../shared/types.ts';
import { generateId, loadState, withTransaction } from '../store.ts';
import { recomputeOrderOverallStatus } from '../engine.ts';
import { pushAudit } from '../lib/audit.ts';
import { upsertCollectMovement, upsertRemitMovement } from '../lib/cashRegister.ts';
import { requirePermission } from '../middleware/auth.ts';

export const financeExtrasRouter = express.Router();

/**
 * Espèces uniquement : les remboursements se font en cash et les rapprochements
 * concernent la caisse (COD) ou le dépôt bancaire (BANK). Les anciens moyens
 * Mobile Money ne sont plus acceptés en écriture (lecture historique conservée).
 */
const PAYMENT_METHODS = ['COD'] as const;
const RECON_PROVIDERS = ['COD', 'BANK'] as const;

// 1. Remboursements clients (strictement plafonnés au montant réellement encaissé)
financeExtrasRouter.post('/refunds', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    orderId: z.string().min(1),
    subOrderId: z.string().nullable().optional().default(null),
    amountXof: z.coerce.number().int().min(1, 'Montant de remboursement positif requis.'),
    method: z.enum(PAYMENT_METHODS),
    paymentReference: z.string().trim().min(3, 'Référence de justificatif requise (min 3 caractères).').max(80),
    reason: z.string().trim().min(3, 'Motif de remboursement requis.').max(240),
    markSubOrderRefunded: z.boolean().optional().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Remboursement invalide.' });
    return;
  }

  try {
    const refund = await withTransaction((state) => {
      if (!Array.isArray(state.refunds)) state.refunds = [];
      const d = parsed.data;
      const order = state.orders.find((o) => o.id === d.orderId);
      if (!order) throw Object.assign(new Error('Commande introuvable.'), { status: 404 });

      const payment = state.payments.find((p) => p.orderId === order.id);
      if (!payment || payment.collectedAmountXof <= 0) {
        throw Object.assign(
          new Error('Aucun encaissement réel enregistré sur cette commande — remboursement impossible.'),
          { status: 400 }
        );
      }

      if (state.refunds.some((r) => r.paymentReference.toLowerCase() === d.paymentReference.toLowerCase())) {
        throw Object.assign(
          new Error('Protection anti-doublon : cette référence de remboursement existe déjà.'),
          { status: 409 }
        );
      }

      const maxRefundable = Math.max(0, payment.collectedAmountXof - (order.refundedXof || 0));
      if (d.amountXof > maxRefundable) {
        throw Object.assign(
          new Error(`Montant excessif : solde remboursable maximum = ${maxRefundable} FCFA.`),
          { status: 400 }
        );
      }

      const now = new Date().toISOString();
      const refNum = `RFD-2026-${String(state.refunds.length + 1).padStart(3, '0')}`;
      const record: RefundRecord = {
        id: generateId('rfd'),
        reference: refNum,
        orderId: order.id,
        orderReference: order.reference,
        subOrderId: d.subOrderId || null,
        amountXof: Math.round(d.amountXof),
        method: d.method as PaymentMethod,
        paymentReference: d.paymentReference,
        reason: d.reason,
        status: 'COMPLETED',
        processedBy: req.auth!.displayName,
        createdAt: now,
        completedAt: now,
      };

      state.refunds.unshift(record);
      order.refundedXof = (order.refundedXof || 0) + record.amountXof;
      order.updatedAt = now;

      if (order.refundedXof >= payment.collectedAmountXof) {
        payment.status = 'REFUNDED';
      }

      let supplierAdjustmentRequired = false;
      if (d.subOrderId) {
        const sub = state.subOrders.find((s) => s.id === d.subOrderId && s.orderId === order.id);
        if (!sub) {
          throw Object.assign(new Error('Sous-commande introuvable sur cette commande.'), { status: 404 });
        }
        if (d.markSubOrderRefunded && sub.status !== 'REFUNDED') {
          if (!ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('REFUNDED')) {
            throw Object.assign(
              new Error(
                `Remboursement impossible depuis le statut ${sub.status}. Confirmez d’abord la réception du retour (RETURNED) ou ouvrez/résolvez le litige (DISPUTED).`
              ),
              { status: 400 }
            );
          }
          if (sub.stockReserved && sub.assignedOfferId) {
            const offer = state.offers.find((o) => o.id === sub.assignedOfferId);
            if (offer) {
              offer.reservedQty = Math.max(0, offer.reservedQty - sub.quantity);
              offer.updatedAt = now;
            }
            sub.stockReserved = false;
          }
          if (sub.settlementId) {
            supplierAdjustmentRequired = true;
          }
          const prevStatus = sub.status;
          sub.status = 'REFUNDED';
          sub.updatedAt = now;
          if (sub.returnInfo) {
            sub.returnInfo.refundedAt = now;
          }
          sub.history.push({
            id: generateId('h'),
            fromStatus: prevStatus,
            toStatus: 'REFUNDED',
            actor: req.auth!.displayName,
            role: req.auth!.effectiveRole,
            note: `Remboursement client ${refNum} (${record.amountXof} FCFA, réf. ${record.paymentReference})${supplierAdjustmentRequired ? ` — ATTENTION : fournisseur déjà réglé (${sub.settlementId}), régularisation à prévoir.` : ''}.`,
            createdAt: now,
          });
        }
      }

      recomputeOrderOverallStatus(order.id, state);

      state.ledger.unshift({
        id: generateId('led'),
        direction: 'OUTFLOW',
        entryType: 'REFUND',
        amountXof: record.amountXof,
        reference: record.paymentReference,
        orderId: order.id,
        supplierId: null,
        description: `Remboursement ${order.reference} (${refNum}) — ${record.reason}`,
        actor: req.auth!.displayName,
        createdAt: now,
      });

      pushAudit(
        state,
        'REFUND_COMPLETED',
        'REFUND',
        record.id,
        `Remboursement ${refNum} (${record.amountXof} FCFA) sur ${order.reference} via ${record.method} (réf. ${record.paymentReference})${supplierAdjustmentRequired ? ' [régularisation fournisseur requise]' : ''}.`,
        null,
        `${order.refundedXof} FCFA remboursés`,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return { ...record, supplierAdjustmentRequired };
    });
    res.status(201).json(refund);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

// 2. Rapprochement réel Mobile Money / Banque (sans aucune simulation)
const statementRowSchema = z.object({
  statementRef: z.string().trim().min(2).max(100),
  statementDate: z.string().trim().min(2).max(40).optional().default(''),
  amountXof: z.coerce.number().int().min(1),
  orderReference: z.string().trim().max(60).optional().default(''),
  note: z.string().trim().max(240).optional().default(''),
});

function matchStatementRow(
  row: z.infer<typeof statementRowSchema>,
  provider: ReconciliationProvider,
  state: ReturnType<typeof loadState>
) {
  const existingRecons = state.reconciliations || [];
  const alreadyReconciled = existingRecons.some(
    (r) =>
      r.provider === provider &&
      r.statementRef.toLowerCase() === row.statementRef.toLowerCase()
  );

  const normalizedRef = row.statementRef.toLowerCase();
  const normalizedOrd = row.orderReference.toLowerCase();

  let payment = state.payments.find((p) => p.reference.toLowerCase() === normalizedRef);
  if (!payment && normalizedOrd) {
    payment = state.payments.find((p) => p.orderReference.toLowerCase() === normalizedOrd);
  }
  if (!payment) {
    payment = state.payments.find(
      (p) =>
        normalizedRef.includes(p.orderReference.toLowerCase()) ||
        (row.note && row.note.toLowerCase().includes(p.orderReference.toLowerCase()))
    );
  }

  if (!payment) {
    return {
      ...row,
      alreadyReconciled,
      matchedPaymentId: null,
      matchedOrderReference: null,
      expectedAmountXof: null,
      varianceXof: row.amountXof,
      status: 'UNMATCHED' as const,
      currentPaymentStatus: null,
    };
  }

  const varianceXof = row.amountXof - payment.expectedAmountXof;
  return {
    ...row,
    alreadyReconciled,
    matchedPaymentId: payment.id,
    matchedOrderReference: payment.orderReference,
    expectedAmountXof: payment.expectedAmountXof,
    varianceXof,
    status: varianceXof === 0 ? ('MATCHED' as const) : ('DISCREPANCY' as const),
    currentPaymentStatus: payment.status,
  };
}

financeExtrasRouter.post('/reconciliations/preview', requirePermission('finance'), (req, res) => {
  const schema = z.object({
    provider: z.enum(RECON_PROVIDERS),
    rows: z.array(statementRowSchema).min(1).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Format de relevé invalide.' });
    return;
  }

  const state = loadState();
  const results = parsed.data.rows.map((r) => matchStatementRow(r, parsed.data.provider, state));
  res.json({
    provider: parsed.data.provider,
    summary: {
      total: results.length,
      matched: results.filter((r) => r.status === 'MATCHED' && !r.alreadyReconciled).length,
      discrepancy: results.filter((r) => r.status === 'DISCREPANCY' && !r.alreadyReconciled).length,
      unmatched: results.filter((r) => r.status === 'UNMATCHED').length,
      duplicates: results.filter((r) => r.alreadyReconciled).length,
    },
    rows: results,
  });
});

financeExtrasRouter.post('/reconciliations/confirm', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    provider: z.enum(RECON_PROVIDERS),
    rows: z.array(statementRowSchema).min(1).max(200),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Données de rapprochement invalides.' });
    return;
  }

  try {
    const output = await withTransaction((state) => {
      if (!Array.isArray(state.reconciliations)) state.reconciliations = [];
      const now = new Date().toISOString();
      let reconciledCount = 0;
      let skippedDuplicates = 0;
      const created: ReconciliationRecord[] = [];

      for (const row of parsed.data.rows) {
        const match = matchStatementRow(row, parsed.data.provider, state);
        if (match.alreadyReconciled) {
          skippedDuplicates += 1;
          continue;
        }

        const record: ReconciliationRecord = {
          id: generateId('rec'),
          provider: parsed.data.provider,
          statementRef: row.statementRef,
          statementDate: row.statementDate || now.slice(0, 10),
          amountXof: Math.round(row.amountXof),
          matchedPaymentId: match.matchedPaymentId,
          orderReference: match.matchedOrderReference || row.orderReference || null,
          varianceXof: match.varianceXof,
          status: match.status,
          reconciledBy: req.auth!.displayName,
          reconciledAt: now,
          note: row.note || '',
        };

        state.reconciliations.unshift(record);
        created.push(record);
        reconciledCount += 1;

        if (match.matchedPaymentId) {
          const pay = state.payments.find((p) => p.id === match.matchedPaymentId);
          if (pay && pay.status !== 'REFUNDED') {
            const delta = Math.max(0, record.amountXof - pay.collectedAmountXof);
            pay.collectedAmountXof = Math.max(pay.collectedAmountXof, record.amountXof);
            pay.varianceXof = pay.collectedAmountXof - pay.expectedAmountXof;
            pay.reconciledAt = now;
            pay.reconciliationRef = record.statementRef;
            pay.verifiedBy = req.auth!.displayName;
            pay.collectedAt = pay.collectedAt || now;
            pay.remittedAt = now;
            pay.reference = record.statementRef;
            if (pay.collectedAmountXof >= pay.expectedAmountXof) {
              pay.status = 'REMITTED';
            } else if (pay.collectedAmountXof > 0) {
              pay.status = 'PARTIAL';
            }

            // Caisse livreur : un rapprochement vaut remise constatée.
            if (pay.courierId && pay.collectedAmountXof > 0) {
              upsertCollectMovement(state, pay, req.auth!.displayName, now);
              if (pay.status === 'REMITTED') {
                upsertRemitMovement(state, pay, req.auth!.displayName, now);
              }
            }

            if (delta > 0) {
              state.ledger.unshift({
                id: generateId('led'),
                direction: 'INFLOW',
                entryType: 'CUSTOMER_PAYMENT',
                amountXof: delta,
                reference: record.statementRef,
                orderId: pay.orderId,
                supplierId: null,
                description: `Rapprochement réel ${record.provider} — ${pay.orderReference}`,
                actor: req.auth!.displayName,
                createdAt: now,
              });
              // Espèces uniquement : aucun frais de passerelle.
              pay.paymentFeeXof = 0;
            }

            if (pay.status === 'REMITTED') {
              for (const sub of state.subOrders) {
                if (sub.orderId === pay.orderId && (sub.status === 'PAYMENT_PENDING' || sub.status === 'DELIVERED')) {
                  sub.status = 'PAYMENT_CONFIRMED';
                  sub.updatedAt = now;
                  sub.history.push({
                    id: generateId('h'),
                    fromStatus: 'PAYMENT_PENDING',
                    toStatus: 'PAYMENT_CONFIRMED',
                    actor: req.auth!.displayName,
                    role: req.auth!.effectiveRole,
                    note: `Paiement rapproché sur relevé ${record.provider} (réf. ${record.statementRef}).`,
                    createdAt: now,
                  });
                }
              }
              recomputeOrderOverallStatus(pay.orderId, state);
            }
          }
        }
      }

      pushAudit(
        state,
        'RECONCILIATION_CONFIRMED',
        'RECONCILIATION',
        parsed.data.provider,
        `Rapprochement ${parsed.data.provider} : ${reconciledCount} ligne(s) enregistrée(s), ${skippedDuplicates} doublon(s) ignoré(s).`,
        null,
        `${reconciledCount} rapprochées`,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );

      return { reconciledCount, skippedDuplicates, records: created };
    });
    res.json(output);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});
