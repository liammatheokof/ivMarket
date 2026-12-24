import express from 'express';
import { z } from 'zod';
import type { PaymentMethod } from '../../shared/types.ts';
import { generateId, loadState, withTransaction } from '../store.ts';
import { recomputeOrderOverallStatus } from '../engine.ts';
import { escapeCsvCell, pushAudit } from '../lib/audit.ts';
import { requirePermission } from '../middleware/auth.ts';
import { financeExtrasRouter } from './financeExtras.ts';
import { upsertCollectMovement, upsertRemitMovement } from '../lib/cashRegister.ts';

export const financeRouter = express.Router();
financeRouter.use(financeExtrasRouter);

financeRouter.post('/payments/:id/collect', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    collectedAmountXof: z.coerce.number().int().min(0),
    /** Personne ayant physiquement reçu les espèces. */
    receivedBy: z.string().trim().max(120).optional().default(''),
    /** Livreur en charge de l'encaissement (optionnel : remise au bureau). */
    courierId: z.string().trim().max(60).nullable().optional().default(null),
    reference: z.string().min(2).max(80),
    /**
     * Les fonds sont-ils déjà remis au bureau ? Par défaut NON : un encaissement
     * laisse du cash dans la caisse du livreur jusqu'à la remise (chantier C1).
     */
    markRemitted: z.boolean().optional().default(false),
    note: z.string().max(240).optional().default(''),
    /** @deprecated Ancien nom du champ — accepté temporairement pour les clients existants. */
    collectorName: z.string().trim().max(120).optional(),
  }).transform((value) => ({
    ...value,
    receivedBy: value.receivedBy || (value.collectorName || '').trim(),
  })).refine((value) => value.receivedBy.length >= 2, {
    message: 'Nom de la personne ayant reçu les espèces requis.',
    path: ['receivedBy'],
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Saisie encaissement invalide.' });
    return;
  }
  try {
    const payment = await withTransaction((state) => {
      const pay = state.payments.find((p) => p.id === req.params.id);
      if (!pay) throw Object.assign(new Error('Paiement introuvable.'), { status: 404 });
      if (pay.status === 'REMITTED' || pay.status === 'REFUNDED') {
        throw Object.assign(
          new Error(
            pay.status === 'REFUNDED'
              ? 'Paiement déjà remboursé et clôturé — encaissement bloqué.'
              : 'Protection anti-doublon : cet encaissement est déjà reversé et verrouillé.'
          ),
          { status: 409 }
        );
      }
      const now = new Date().toISOString();
      const prevStatus = pay.status;
      const newAmount = Math.round(parsed.data.collectedAmountXof);
      const delta = newAmount - pay.collectedAmountXof;

      if (parsed.data.courierId) {
        const courier = state.couriers.find((c) => c.id === parsed.data.courierId);
        if (!courier) {
          throw Object.assign(new Error('Livreur inconnu pour cet encaissement.'), { status: 400 });
        }
        pay.courierId = courier.id;
      }
      pay.collectedAmountXof = newAmount;
      pay.varianceXof = newAmount - pay.expectedAmountXof;
      pay.receivedBy = parsed.data.receivedBy;
      pay.reference = parsed.data.reference.trim();
      pay.collectedAt = pay.collectedAt || now;
      pay.verifiedBy = req.auth!.displayName;
      pay.note = parsed.data.note.trim() || pay.note;
      pay.status =
        newAmount === 0
          ? 'PENDING'
          : newAmount < pay.expectedAmountXof
            ? 'PARTIAL'
            : parsed.data.markRemitted
              ? 'REMITTED'
              : 'COLLECTED';
      if (pay.status === 'REMITTED') pay.remittedAt = now;

      // Grand livre de caisse livreur : le cash encaissé entre dans sa caisse,
      // et n'en sort que par une remise explicite (docs/CAISSE.md).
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
          reference: pay.reference,
          orderId: pay.orderId,
          supplierId: null,
          description: `Encaissement ${pay.method} — ${pay.orderReference} (reçu par ${pay.receivedBy || 'non renseigné'})`,
          actor: req.auth!.displayName,
          createdAt: now,
        });
        // Espèces uniquement : aucun frais de passerelle à imputer au client.
        pay.paymentFeeXof = 0;
      }

      if (pay.status === 'COLLECTED' || pay.status === 'REMITTED') {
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
              note: `Fonds encaissés (${newAmount} FCFA, réf. ${pay.reference}).`,
              createdAt: now,
            });
          }
        }
        recomputeOrderOverallStatus(pay.orderId, state);
      }

      pushAudit(
        state,
        'PAYMENT_COLLECTED',
        'PAYMENT',
        pay.id,
        `Encaissement ${pay.orderReference} : ${newAmount} FCFA (écart : ${pay.varianceXof} FCFA).`,
        prevStatus,
        pay.status,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return pay;
    });
    res.json(payment);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

financeRouter.post('/settlements', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    supplierId: z.string().min(1),
    subOrderIds: z.array(z.string()).min(1),
    paymentMethod: z.enum(['COD', 'WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'MOOV_MONEY']),
    paymentReference: z.string().min(3).max(80),
    note: z.string().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paramètres de règlement invalides.' });
    return;
  }
  try {
    const settlement = await withTransaction((state) => {
      const d = parsed.data;
      const supplier = state.suppliers.find((s) => s.id === d.supplierId);
      if (!supplier) throw Object.assign(new Error('Fournisseur introuvable.'), { status: 404 });

      const eligibleSubs = [];
      for (const id of d.subOrderIds) {
        const sub = state.subOrders.find((s) => s.id === id);
        if (!sub) throw Object.assign(new Error(`Sous-commande introuvable : ${id}`), { status: 404 });
        if (sub.assignedSupplierId !== supplier.id) {
          throw Object.assign(new Error(`La sous-commande ${sub.reference} n'appartient pas à ce fournisseur.`), {
            status: 400,
          });
        }
        if (sub.settlementId) {
          throw Object.assign(new Error(`Protection anti-double règlement : ${sub.reference} est déjà réglée.`), {
            status: 409,
          });
        }
        if (!['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status)) {
          throw Object.assign(new Error(`La sous-commande ${sub.reference} n'est pas encore livrée.`), {
            status: 400,
          });
        }
        const pay = state.payments.find((p) => p.orderId === sub.orderId);
        if (!pay || (pay.status !== 'COLLECTED' && pay.status !== 'REMITTED')) {
          throw Object.assign(
            new Error(
              `Fonds client non encaissés pour ${sub.reference} — impossible de régler le fournisseur avant encaissement.`
            ),
            { status: 400 }
          );
        }
        eligibleSubs.push(sub);
      }

      const amountXof = eligibleSubs.reduce((sum, s) => sum + s.supplierTotalCostXof, 0);
      const now = new Date().toISOString();
      const settId = generateId('sett');
      const settRef = `SETT-2026-${String(state.settlements.length + 1).padStart(2, '0')}`;

      const entry = {
        id: settId,
        reference: settRef,
        supplierId: supplier.id,
        subOrderIds: eligibleSubs.map((s) => s.id),
        amountXof,
        paymentMethod: d.paymentMethod as PaymentMethod,
        paymentReference: d.paymentReference.trim(),
        status: 'PAID' as const,
        preparedBy: req.auth!.displayName,
        approvedBy: req.auth!.displayName,
        note: d.note.trim() || `Reversement pour ${eligibleSubs.map((s) => s.reference).join(', ')}.`,
        createdAt: now,
        paidAt: now,
      };
      state.settlements.unshift(entry);

      for (const sub of eligibleSubs) {
        sub.settlementId = settId;
        sub.status = 'COMPLETED';
        sub.updatedAt = now;
        sub.history.push({
          id: generateId('h'),
          fromStatus: 'PAYMENT_CONFIRMED',
          toStatus: 'COMPLETED',
          actor: req.auth!.displayName,
          role: req.auth!.effectiveRole,
          note: `Règlement fournisseur validé (${settRef} · ${d.paymentReference}).`,
          createdAt: now,
        });
        recomputeOrderOverallStatus(sub.orderId, state);
      }

      state.ledger.unshift({
        id: generateId('led'),
        direction: 'OUTFLOW',
        entryType: 'SUPPLIER_SETTLEMENT',
        amountXof,
        reference: d.paymentReference.trim(),
        orderId: eligibleSubs[0]?.orderId || null,
        supplierId: supplier.id,
        description: `Règlement ${supplier.businessName} — ${settRef}`,
        actor: req.auth!.displayName,
        createdAt: now,
      });

      pushAudit(
        state,
        'SETTLEMENT_PAID',
        'SETTLEMENT',
        settId,
        `Reversement ${settRef} (${amountXof} FCFA) vers ${supplier.businessName} — réf. ${d.paymentReference}.`,
        'DUE',
        'PAID',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return entry;
    });
    res.status(201).json(settlement);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

financeRouter.post('/expenses', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    category: z.enum(['LOGISTICS_EXTRA', 'PACKAGING', 'COMMUNICATION', 'FAILED_DELIVERY', 'MARKETING', 'OTHER']),
    label: z.string().min(3).max(160),
    amountXof: z.coerce.number().int().min(50),
    orderId: z.string().nullable().optional().default(null),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Dépense invalide.' });
    return;
  }
  const expense = await withTransaction((state) => {
    const now = new Date().toISOString();
    const ref = `EXP-2026-${String(state.expenses.length + 1).padStart(2, '0')}`;
    const entry = {
      id: generateId('exp'),
      category: parsed.data.category,
      label: parsed.data.label.trim(),
      amountXof: Math.round(parsed.data.amountXof),
      orderId: parsed.data.orderId,
      reference: ref,
      recordedBy: req.auth!.displayName,
      createdAt: now,
    };
    state.expenses.unshift(entry);
    state.ledger.unshift({
      id: generateId('led'),
      direction: 'OUTFLOW',
      entryType: 'EXPENSE',
      amountXof: entry.amountXof,
      reference: ref,
      orderId: entry.orderId,
      supplierId: null,
      description: entry.label,
      actor: req.auth!.displayName,
      createdAt: now,
    });
    pushAudit(
      state,
      'EXPENSE_RECORDED',
      'EXPENSE',
      entry.id,
      `Dépense ${ref} : ${entry.label} (${entry.amountXof} FCFA).`,
      null,
      null,
      { name: req.auth!.displayName, role: req.auth!.effectiveRole }
    );
    return entry;
  });
  res.status(201).json(expense);
});

financeRouter.get('/finance/export-csv', requirePermission('finance'), (_req, res) => {
  const state = loadState();
  const headers = ['Date', 'Direction', 'Type', 'Reference', 'Description', 'Montant_XOF', 'Acteur'];
  const rows = state.ledger.map((l) =>
    [l.createdAt, l.direction, l.entryType, l.reference, l.description, l.amountXof, l.actor]
      .map(escapeCsvCell)
      .join(';')
  );
  const csv = [headers.join(';'), ...rows].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="babisource-grand-livre-fcfa.csv"');
  res.send('\uFEFF' + csv);
});
