import express from 'express';
import { z } from 'zod';
import { generateId, loadState, withTransaction } from '../store.ts';
import { pushAudit } from '../lib/audit.ts';
import { requireAnyPermission, requirePermission } from '../middleware/auth.ts';
import {
  DEFAULT_CASH_ALERT_HOURS,
  DEFAULT_CASH_LIMIT_XOF,
  computeCashRegister,
  courierBalanceXof,
  isCashHeld,
} from '../lib/cashRegister.ts';

export const cashRouter = express.Router();

/**
 * Vue caisse livreur temps réel (chantier C1).
 *
 * Le solde de chaque livreur est la somme de ses mouvements de caisse ; il
 * reflète le cash physique réellement détenu, pas une intention comptable.
 */
cashRouter.get(
  '/cash/overview',
  requireAnyPermission(['finance', 'logistics']),
  (req, res) => {
    const state = loadState();
    const staleAfterHours = Number(req.query.staleAfterHours);
    const overview = computeCashRegister(state, {
      movementsLimit: 80,
      staleAfterHours:
        Number.isFinite(staleAfterHours) && staleAfterHours > 0
          ? staleAfterHours
          : undefined,
    });
    res.json(overview);
  }
);

cashRouter.get(
  '/cash/movements',
  requireAnyPermission(['finance', 'logistics']),
  (req, res) => {
    const state = loadState();
    const courierId = typeof req.query.courierId === 'string' ? req.query.courierId : null;
    const type = typeof req.query.type === 'string' ? req.query.type : null;
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(500, Math.round(limitRaw)) : 100;

    const movements = [...(state.cashMovements || [])]
      .filter((m) => (courierId ? m.courierId === courierId : true))
      .filter((m) => (type ? m.type === type : true))
      .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
      .slice(0, limit);

    const courier = courierId ? state.couriers.find((c) => c.id === courierId) : null;
    res.json({
      courierId,
      courierName: courier?.name ?? null,
      balanceXof: courierId ? courierBalanceXof(state, courierId) : null,
      count: movements.length,
      movements,
    });
  }
);

/**
 * Remise d'espèces au bureau. Génère un mouvement `REMIT` (négatif) et solde
 * les encaissements détenus les plus anciens (FIFO) à hauteur du montant remis.
 */
cashRouter.post('/cash/remittances', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    courierId: z.string().min(1),
    /** Montant remis ; omis = solde intégral du livreur. */
    amountXof: z.coerce.number().int().positive().optional(),
    reference: z.string().trim().min(2).max(80),
    note: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Remise invalide : livreur, montant et référence du bordereau sont requis.',
    });
    return;
  }

  try {
    const output = await withTransaction((state) => {
      const courier = state.couriers.find((c) => c.id === parsed.data.courierId);
      if (!courier) throw Object.assign(new Error('Livreur introuvable.'), { status: 404 });

      const balance = courierBalanceXof(state, courier.id);
      if (balance <= 0) {
        throw Object.assign(
          new Error(`${courier.name} ne détient aucune espèce à remettre.`),
          { status: 400 }
        );
      }
      const amount = parsed.data.amountXof ?? balance;
      if (amount > balance) {
        throw Object.assign(
          new Error(
            `Remise supérieure au solde détenu (${balance} FCFA). Corrigez le montant ou passez un ajustement de caisse.`
          ),
          { status: 400 }
        );
      }

      const now = new Date().toISOString();
      const note =
        parsed.data.note ||
        `Remise d'espèces de ${amount} FCFA au bureau (bordereau ${parsed.data.reference}).`;

      // La remise est répartie sur les encaissements détenus, du plus ancien au
      // plus récent : chaque part obtient son mouvement `REMIT` rattaché à
      // l'encaissement, ce qui rend l'historique réconciliable et la reprise
      // historique (migrateCashMovements) idempotente.
      const held = state.payments
        .filter((p) => p.courierId === courier.id && isCashHeld(p))
        .sort(
          (a, b) =>
            new Date(a.collectedAt || a.createdAt).getTime() -
            new Date(b.collectedAt || b.createdAt).getTime()
        );

      const movements = [];
      let remaining = amount;
      let markedPayments = 0;
      for (const pay of held) {
        if (remaining <= 0) break;
        if (pay.collectedAmountXof > remaining) continue;
        const allocated = {
          id: generateId('cm'),
          courierId: courier.id,
          type: 'REMIT' as const,
          amountXof: -pay.collectedAmountXof,
          paymentId: pay.id,
          orderReference: pay.orderReference,
          reference: parsed.data.reference,
          note,
          actor: req.auth!.displayName,
          occurredAt: now,
          createdAt: now,
        };
        state.cashMovements.unshift(allocated);
        movements.push(allocated);

        pay.status = 'REMITTED';
        pay.remittedAt = now;
        remaining -= pay.collectedAmountXof;
        markedPayments += 1;
      }

      // Reste non rattachable à un encaissement précis (appoint, remise
      // partielle d'un encaissement en cours) : mouvement global.
      if (remaining > 0) {
        const unallocated = {
          id: generateId('cm'),
          courierId: courier.id,
          type: 'REMIT' as const,
          amountXof: -remaining,
          paymentId: null,
          orderReference: null,
          reference: parsed.data.reference,
          note,
          actor: req.auth!.displayName,
          occurredAt: now,
          createdAt: now,
        };
        state.cashMovements.unshift(unallocated);
        movements.push(unallocated);
      }

      const movement = movements[0];

      pushAudit(
        state,
        'CASH_REMITTED',
        'CASH',
        courier.id,
        `Remise d'espèces ${courier.name} : ${amount} FCFA (bordereau ${parsed.data.reference}).`,
        String(balance),
        String(balance - amount),
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );

      return {
        movement,
        movements,
        courierId: courier.id,
        courierName: courier.name,
        amountXof: amount,
        balanceBeforeXof: balance,
        balanceAfterXof: balance - amount,
        markedPayments,
        unallocatedXof: Math.max(0, remaining),
      };
    });
    res.status(201).json(output);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/**
 * Ajustement de caisse (erreur de saisie, écart constaté, avance).
 * Le motif est obligatoire : un écart de caisse doit toujours être expliqué.
 */
cashRouter.post('/cash/adjustments', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    courierId: z.string().min(1),
    /** Signé : positif = entrée, négatif = sortie. */
    amountXof: z.coerce.number().int().refine((v) => v !== 0, {
      message: 'Le montant de l’ajustement ne peut pas être nul.',
    }),
    reason: z.string().trim().min(5).max(240),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Ajustement invalide : montant non nul et motif explicite (min. 5 caractères) requis.',
    });
    return;
  }

  try {
    const output = await withTransaction((state) => {
      const courier = state.couriers.find((c) => c.id === parsed.data.courierId);
      if (!courier) throw Object.assign(new Error('Livreur introuvable.'), { status: 404 });

      const balance = courierBalanceXof(state, courier.id);
      if (balance + parsed.data.amountXof < 0) {
        throw Object.assign(
          new Error(
            `Ajustement impossible : la caisse de ${courier.name} deviendrait négative (solde ${balance} FCFA).`
          ),
          { status: 400 }
        );
      }

      const now = new Date().toISOString();
      const movement = {
        id: generateId('cm'),
        courierId: courier.id,
        type: 'ADJUST' as const,
        amountXof: parsed.data.amountXof,
        paymentId: null,
        orderReference: null,
        reference: `AJUST-${now.slice(0, 10)}`,
        note: parsed.data.reason,
        actor: req.auth!.displayName,
        occurredAt: now,
        createdAt: now,
      };
      state.cashMovements.unshift(movement);

      pushAudit(
        state,
        'CASH_ADJUSTED',
        'CASH',
        courier.id,
        `Ajustement de caisse ${courier.name} : ${parsed.data.amountXof > 0 ? '+' : ''}${parsed.data.amountXof} FCFA (${parsed.data.reason}).`,
        String(balance),
        String(balance + parsed.data.amountXof),
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );

      return {
        movement,
        courierId: courier.id,
        balanceBeforeXof: balance,
        balanceAfterXof: balance + parsed.data.amountXof,
      };
    });
    res.status(201).json(output);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Plafond d'espèces transportables par livreur (0 = aucun plafond). */
cashRouter.patch('/couriers/:id/cash-limit', requirePermission('logistics'), async (req, res) => {
  const schema = z.object({
    cashLimitXof: z.coerce.number().int().min(0).max(10_000_000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Plafond de caisse invalide (FCFA, 0 = illimité).' });
    return;
  }
  try {
    const courier = await withTransaction((state) => {
      const target = state.couriers.find((c) => c.id === req.params.id);
      if (!target) throw Object.assign(new Error('Livreur introuvable.'), { status: 404 });
      const before = typeof target.cashLimitXof === 'number' ? target.cashLimitXof : DEFAULT_CASH_LIMIT_XOF;
      target.cashLimitXof = parsed.data.cashLimitXof;
      pushAudit(
        state,
        'COURIER_CASH_LIMIT_UPDATED',
        'CASH',
        target.id,
        `Plafond de caisse ${target.name} : ${before} → ${parsed.data.cashLimitXof} FCFA.`,
        String(before),
        String(parsed.data.cashLimitXof),
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return target;
    });
    res.json(courier);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Seuil global d'alerte « espèces détenues depuis trop longtemps ». */
cashRouter.patch('/cash/settings', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    staleAfterHours: z.coerce.number().int().min(1).max(720),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Seuil d’alerte invalide (1 à 720 heures).' });
    return;
  }
  const settings = await withTransaction((state) => {
    const before = state.settings.cashHeldAlertHours ?? DEFAULT_CASH_ALERT_HOURS;
    state.settings.cashHeldAlertHours = parsed.data.staleAfterHours;
    pushAudit(
      state,
      'CASH_SETTINGS_UPDATED',
      'SETTINGS',
      'cash-register',
      `Seuil d'alerte caisse : ${before} h → ${parsed.data.staleAfterHours} h.`,
      String(before),
      String(parsed.data.staleAfterHours),
      { name: req.auth!.displayName, role: req.auth!.effectiveRole }
    );
    return state.settings;
  });
  res.json({ staleAfterHours: settings.cashHeldAlertHours });
});
