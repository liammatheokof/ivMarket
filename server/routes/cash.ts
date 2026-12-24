import express from 'express';
import { z } from 'zod';
import { generateId, loadState, withTransaction } from '../store.ts';
import { pushAudit } from '../lib/audit.ts';
import { requireAnyPermission, requirePermission } from '../middleware/auth.ts';
import {
  DEFAULT_CASH_ALERT_HOURS,
  DEFAULT_CASH_LIMIT_XOF,
  applyRemittance,
  computeCashRegister,
  courierBalanceXof,
  assertDayNotLocked,
  syncCourierSuspension,
} from '../lib/cashRegister.ts';
import {
  decideVarianceCase,
  explainVarianceCase,
  isVarianceOverdue,
  settleVarianceDeduction,
  varianceKpis,
} from '../lib/cashVariance.ts';
import {
  approveClosing,
  businessDateOf,
  cashClosingCsv,
  cashClosingReport,
  createDeposit,
  prepareClosing,
  submitClosing,
  validateClosing,
} from '../lib/cashClosing.ts';
import { savePrivateProofPhoto } from '../lib/proofStorage.ts';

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
      assertDayNotLocked(state, courier.id, new Date().toISOString().slice(0, 10));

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

      const allocation = applyRemittance(state, {
        courierId: courier.id,
        amountXof: amount,
        reference: parsed.data.reference,
        note,
        actor: req.auth!.displayName,
        now,
      });
      const movements = allocation.movements;
      const markedPayments = allocation.markedPayments;
      const remaining = allocation.unallocatedXof;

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
        suspensionLifted: allocation.suspensionLifted,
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

      assertDayNotLocked(state, courier.id, new Date().toISOString().slice(0, 10));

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

      const suspension = syncCourierSuspension(state, courier.id, {
        actor: req.auth!.displayName,
        now,
      });

      return {
        movement,
        courierId: courier.id,
        balanceBeforeXof: balance,
        balanceAfterXof: balance + parsed.data.amountXof,
        courierSuspended: suspension.suspended,
        suspensionReason: suspension.suspended ? courier.suspensionReason || '' : '',
      };
    });
    res.status(201).json(output);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Plafond d'espèces transportables par livreur (0 = aucun plafond). */
/** Suspension manuelle : plus aucune nouvelle course cash pour ce livreur. */
cashRouter.post('/couriers/:id/suspend', requirePermission('logistics'), async (req, res) => {
  const schema = z.object({ reason: z.string().trim().min(5).max(240) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Motif de suspension requis (min. 5 caractères).' });
    return;
  }
  try {
    const courier = await withTransaction((state) => {
      const target = state.couriers.find((c) => c.id === req.params.id);
      if (!target) throw Object.assign(new Error('Livreur introuvable.'), { status: 404 });
      if (target.suspendedAt != null && target.suspensionMode === 'MANUAL') {
        throw Object.assign(new Error('Livreur déjà suspendu.'), { status: 409 });
      }
      const now = new Date().toISOString();
      target.suspendedAt = now;
      target.suspensionMode = 'MANUAL';
      target.suspensionReason = parsed.data.reason;
      pushAudit(
        state,
        'COURIER_SUSPENDED',
        'COURIER',
        target.id,
        `Livreur ${target.name} suspendu : ${parsed.data.reason}`,
        null,
        null,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return target;
    });
    res.status(201).json(courier);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Réactivation : la mesure est levée, les nouvelles courses redeviennent possibles. */
cashRouter.post('/couriers/:id/resume', requirePermission('logistics'), async (req, res) => {
  const schema = z.object({ note: z.string().trim().max(240).optional().default('') });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Réactivation invalide.' });
    return;
  }
  try {
    const result = await withTransaction((state) => {
      const target = state.couriers.find((c) => c.id === req.params.id);
      if (!target) throw Object.assign(new Error('Livreur introuvable.'), { status: 404 });
      const balance = courierBalanceXof(state, target.id);
      const limit = typeof target.cashLimitXof === 'number' ? target.cashLimitXof : DEFAULT_CASH_LIMIT_XOF;
      if (limit > 0 && balance > limit) {
        throw Object.assign(
          new Error(
            `Réactivation impossible : ${target.name} détient ${balance} FCFA pour un plafond de ${limit} FCFA. Une remise de caisse est requise.`
          ),
          { status: 400 }
        );
      }
      const previous = target.suspensionReason;
      target.suspendedAt = null;
      target.suspensionMode = null;
      target.suspensionReason = '';
      pushAudit(
        state,
        'COURIER_RESUMED',
        'COURIER',
        target.id,
        `Livreur ${target.name} réactivé${previous ? ` (suspension levée : ${previous})` : ''}${parsed.data.note ? ` — ${parsed.data.note}` : ''}.`,
        null,
        null,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return target;
    });
    res.json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

cashRouter.patch('/couriers/:id/cash-limit', requirePermission('logistics'), async (req, res) => {
  const schema = z.object({
    cashLimitXof: z.coerce.number().int().min(0).max(10_000_000),
    /** Fonds de caisse (monnaie) — optionnel, conserve la valeur existante si omis. */
    floatXof: z.coerce.number().int().min(0).max(1_000_000).optional(),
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
      if (parsed.data.floatXof !== undefined) target.floatXof = parsed.data.floatXof;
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

// ---------------------------------------------------------------------------
// Clôtures de caisse journalières (Z) — chantier C3
// ---------------------------------------------------------------------------

/** Prépare la clôture d'une journée : attendu figé, comptage saisi. */
cashRouter.post('/cash/closings', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    courierId: z.string().min(1),
    businessDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.')
      .optional(),
    countedXof: z.coerce.number().int().min(0).optional(),
    note: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Clôture invalide.' });
    return;
  }
  try {
    const closing = await withTransaction((state) => {
      const created = prepareClosing(state, {
        courierId: parsed.data.courierId,
        businessDate: parsed.data.businessDate,
        countedXof: parsed.data.countedXof,
        note: parsed.data.note,
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
      });
      pushAudit(
        state,
        'CASH_CLOSING_PREPARED',
        'CASH_CLOSING',
        created.id,
        `Clôture ${created.reference} préparée pour ${created.courierName} (${created.businessDate}) : attendu ${created.expectedXof} FCFA, compté ${created.countedXof} FCFA.`,
        null,
        'OPEN',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return created;
    });
    res.status(201).json(closing);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Liste des clôtures (date optionnelle, sinon toutes). */
cashRouter.get(
  '/cash/closings',
  requireAnyPermission(['finance', 'logistics']),
  (req, res) => {
    const state = loadState();
    const date = typeof req.query.date === 'string' ? req.query.date : null;
    const courierId = typeof req.query.courierId === 'string' ? req.query.courierId : null;
    const closings = [...(state.cashClosings || [])]
      .filter((c) => (date ? c.businessDate === date : true))
      .filter((c) => (courierId ? c.courierId === courierId : true))
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    res.json({
      date,
      count: closings.length,
      closings,
      totals: {
        expectedXof: closings.reduce((s, c) => s + c.expectedXof, 0),
        countedXof: closings.reduce((s, c) => s + c.countedXof, 0),
        varianceXof: closings.reduce((s, c) => s + c.varianceXof, 0),
      },
    });
  }
);

/** Le livreur atteste le comptage (motif obligatoire en cas d'écart). */
cashRouter.post('/cash/closings/:id/submit', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    varianceReason: z.string().trim().max(240).optional(),
    note: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Soumission de clôture invalide.' });
    return;
  }
  try {
    const closing = await withTransaction((state) => {
      const updated = submitClosing(state, req.params.id, {
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
        varianceReason: parsed.data.varianceReason,
        note: parsed.data.note,
      });
      pushAudit(
        state,
        'CASH_CLOSING_SUBMITTED',
        'CASH_CLOSING',
        updated.id,
        `Clôture ${updated.reference} soumise par le livreur (compté ${updated.countedXof} FCFA, écart ${updated.varianceXof} FCFA).`,
        'OPEN',
        'PENDING_VALIDATION',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return updated;
    });
    res.json(closing);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Le caissier valide : remise effective, grand livre soldé, journée verrouillée. */
cashRouter.post('/cash/closings/:id/validate', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    slipDataUrl: z.string().max(5_000_000).nullable().optional().default(null),
    note: z.string().trim().max(240).optional(),
    /** Motif de l'écart, si celui du livreur ne correspond plus au comptage. */
    varianceReason: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation de clôture invalide.' });
    return;
  }

  let signedSlipUrl: string | null = null;
  if (parsed.data.slipDataUrl) {
    try {
      const saved = await savePrivateProofPhoto(parsed.data.slipDataUrl, 'slip', String(req.params.id));
      signedSlipUrl = saved.url;
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Bordereau signé invalide.' });
      return;
    }
  }

  try {
    const result = await withTransaction((state) => {
      const output = validateClosing(state, req.params.id, {
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
        signedSlipUrl,
        varianceReason: parsed.data.varianceReason,
      });
      pushAudit(
        state,
        'CASH_CLOSING_VALIDATED',
        'CASH_CLOSING',
        output.closing.id,
        `Clôture ${output.closing.reference} validée : ${output.closing.countedXof} FCFA remis, écart ${output.closing.varianceXof} FCFA${output.needsSupervisor ? ' (accord superviseur requis)' : ''}.`,
        'PENDING_VALIDATION',
        output.closing.status,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return output;
    });
    res.json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Accord du superviseur : obligatoire dès qu'un écart a été constaté. */
cashRouter.post('/cash/closings/:id/approve', requirePermission('finance'), async (req, res) => {
  const schema = z.object({ note: z.string().trim().max(240).optional() });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Approbation invalide.' });
    return;
  }
  try {
    const closing = await withTransaction((state) => {
      const updated = approveClosing(state, req.params.id, {
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
        note: parsed.data.note,
      });
      pushAudit(
        state,
        'CASH_CLOSING_APPROVED',
        'CASH_CLOSING',
        updated.id,
        `Clôture ${updated.reference} approuvée par le superviseur (écart ${updated.varianceXof} FCFA assumé).`,
        'VALIDATED',
        'APPROVED',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return updated;
    });
    res.json(closing);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Dépôt bancaire des remises du jour (montant = somme des clôtures approuvées). */
cashRouter.post('/cash/deposits', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ.'),
    bankAccount: z.string().trim().min(2).max(120),
    slipReference: z.string().trim().min(2).max(80),
    amountXof: z.coerce.number().int().min(1).optional(),
    note: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dépôt invalide.' });
    return;
  }
  try {
    const deposit = await withTransaction((state) => {
      const created = createDeposit(state, {
        businessDate: parsed.data.businessDate,
        bankAccount: parsed.data.bankAccount,
        slipReference: parsed.data.slipReference,
        amountXof: parsed.data.amountXof,
        note: parsed.data.note,
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
      });
      pushAudit(
        state,
        'BANK_DEPOSIT_CREATED',
        'BANK_DEPOSIT',
        created.id,
        `Dépôt bancaire ${created.reference} : ${created.amountXof} FCFA (${created.bankAccount}, bordereau ${created.slipReference}) pour ${created.closingIds.length} clôture(s).`,
        null,
        created.reference,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return created;
    });
    res.status(201).json(deposit);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Rapport Z d'une journée (clôtures, écarts, dépôts). */
cashRouter.get(
  '/cash/z-report',
  requireAnyPermission(['finance', 'logistics']),
  (req, res) => {
    const state = loadState();
    const date =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : businessDateOf(new Date().toISOString());
    res.json(cashClosingReport(state, date));
  }
);

/** Export CSV du Z (séparateur `;`, compatible Excel FR). */
cashRouter.get(
  '/cash/closings/export',
  requireAnyPermission(['finance', 'logistics']),
  (req, res) => {
    const state = loadState();
    const date =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : businessDateOf(new Date().toISOString());
    const csv = cashClosingCsv(state, date);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="cloture-caisse-${date}.csv"`
    );
    res.send(csv);
  }
);

// ---------------------------------------------------------------------------
// Écarts de caisse : constat, explication, décision (chantier C5)
// ---------------------------------------------------------------------------

/** Liste des dossiers d'écart + KPI (retards, retenues en attente, taux). */
cashRouter.get(
  '/cash/variance-cases',
  requireAnyPermission(['finance', 'logistics']),
  (req, res) => {
    const state = loadState();
    const now = new Date().toISOString();
    const status = typeof req.query.status === 'string' ? req.query.status : null;
    const courierId = typeof req.query.courierId === 'string' ? req.query.courierId : null;

    const cases = [...(state.varianceCases || [])]
      .filter((c) => (status ? c.status === status : true))
      .filter((c) => (courierId ? c.courierId === courierId : true))
      .sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime())
      .map((c) => ({
        ...c,
        overdue: isVarianceOverdue(c, now),
        daysLeft: Math.ceil((Date.parse(c.dueAt) - Date.parse(now)) / 86_400_000),
      }));

    res.json({ count: cases.length, kpis: varianceKpis(state, now), cases });
  }
);

/** Explication de l'écart par le livreur (ou saisie par la caisse). */
cashRouter.post('/cash/variance-cases/:id/explain', requirePermission('finance'), async (req, res) => {
  const schema = z.object({ explanation: z.string().trim().min(10).max(400) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Explication requise (min. 10 caractères).' });
    return;
  }
  try {
    const updated = await withTransaction((state) => {
      const varianceCase = explainVarianceCase(state, req.params.id, {
        explanation: parsed.data.explanation,
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
      });
      pushAudit(
        state,
        'VARIANCE_EXPLAINED',
        'VARIANCE_CASE',
        varianceCase.id,
        `Écart ${varianceCase.reference} expliqué : ${varianceCase.explanation}`,
        'OPEN',
        'EXPLAINED',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return varianceCase;
    });
    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Décision : retenue, remboursement ou abandon (imputation comptable incluse). */
cashRouter.post('/cash/variance-cases/:id/decide', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    decision: z.enum(['DEDUCTION', 'REFUND', 'WRITE_OFF']),
    amountXof: z.coerce.number().int().positive().optional(),
    note: z.string().trim().min(5).max(240),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: 'Décision invalide : type, motif (min. 5 caractères) et montant éventuel requis.' });
    return;
  }
  try {
    const result = await withTransaction((state) => {
      const varianceCase = decideVarianceCase(state, req.params.id, {
        decision: parsed.data.decision,
        amountXof: parsed.data.amountXof,
        note: parsed.data.note,
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
      });
      pushAudit(
        state,
        'VARIANCE_DECIDED',
        'VARIANCE_CASE',
        varianceCase.id,
        `Écart ${varianceCase.reference} instruit — ${parsed.data.decision} de ${varianceCase.decisionXof} FCFA (${parsed.data.note}).`,
        'EXPLAINED',
        'RESOLVED',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return { varianceCase, kpis: varianceKpis(state) };
    });
    res.json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Retenue prélevée : la créance sur le livreur est soldée au règlement. */
cashRouter.post('/cash/variance-cases/:id/settle', requirePermission('finance'), async (req, res) => {
  const schema = z.object({ note: z.string().trim().max(240).optional().default('') });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Prélèvement invalide.' });
    return;
  }
  try {
    const varianceCase = await withTransaction((state) => {
      const updated = settleVarianceDeduction(state, req.params.id, {
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
        note: parsed.data.note,
      });
      pushAudit(
        state,
        'VARIANCE_DEDUCTION_SETTLED',
        'VARIANCE_CASE',
        updated.id,
        `Retenue ${updated.reference} prélevée sur le règlement de ${updated.courierName} (${updated.decisionXof} FCFA).`,
        null,
        null,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return updated;
    });
    res.json(varianceCase);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});
