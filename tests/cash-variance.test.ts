import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { cashRouter } from '../server/routes/cash.ts';
import {
  VARIANCE_SUSPENSION_THRESHOLD,
  decideVarianceCase,
  enforceVarianceSanction,
  explainVarianceCase,
  isVarianceOverdue,
  recordVarianceCase,
  settleVarianceDeduction,
  varianceKpis,
} from '../server/lib/cashVariance.ts';
import { prepareClosing, submitClosing, validateClosing } from '../server/lib/cashClosing.ts';
import { upsertCollectMovement } from '../server/lib/cashRegister.ts';
import { withTransaction } from '../server/store.ts';
import type { CashCollection, Courier, DatabaseState } from '../shared/types.ts';

/**
 * Chantier C5 — écarts, pertes et retenues de caisse.
 *
 * Ce qui compte : un écart n'est jamais « corrigé » mais instruit, la décision
 * est bornée par l'écart, l'imputation comptable existe (perte ou récupération),
 * les retards à 7 jours sont mesurés et la sanction est graduée.
 */

const STORE_FILE = path.join(process.cwd(), 'data/store.json');
const storedBefore = fs.existsSync(STORE_FILE) ? fs.readFileSync(STORE_FILE, 'utf8') : null;
const NOW = '2026-12-24T18:00:00.000Z';
const DAY = 86_400_000;

function courierFixture(overrides: Partial<Courier> = {}): Courier {
  return {
    id: 'cou-1',
    name: 'Souleymane Cissé',
    phone: '+225 07 11 45 92 01',
    vehicle: 'MOTO',
    communes: ['Cocody'],
    isActive: true,
    notes: '',
    cashLimitXof: 100000,
    floatXof: 5000,
    ...overrides,
  } as Courier;
}

function paymentFixture(overrides: Partial<CashCollection> = {}): CashCollection {
  return {
    id: 'pay-c5',
    orderId: 'ord-c5',
    orderReference: 'CMD-2026-701',
    method: 'COD',
    expectedAmountXof: 20000,
    collectedAmountXof: 20000,
    paymentFeeXof: 0,
    varianceXof: 0,
    courierId: 'cou-1',
    receivedBy: 'Souleymane Cissé',
    reference: 'CASH-701',
    status: 'COLLECTED',
    collectedAt: '2026-12-24T09:00:00.000Z',
    remittedAt: null,
    verifiedBy: null,
    note: '',
    createdAt: '2026-12-24T09:00:00.000Z',
    ...overrides,
  } as CashCollection;
}

function stateFixture(overrides: Partial<DatabaseState> = {}): DatabaseState {
  const base = {
    categories: [],
    brands: [],
    suppliers: [],
    products: [],
    offers: [],
    inventoryEvents: [],
    deliveryZones: [],
    couriers: [courierFixture()],
    orders: [],
    subOrders: [],
    payments: [paymentFixture()],
    cashMovements: [],
    cashClosings: [],
    bankDeposits: [],
    receipts: [],
    varianceCases: [],
    settlements: [],
    expenses: [],
    refunds: [],
    reconciliations: [],
    webhookEvents: [],
    ledger: [],
    communications: [],
    auditLogs: [],
    settings: {
      platformName: 'Test',
      country: "Côte d'Ivoire",
      currency: 'XOF',
      timezone: 'Africa/Abidjan',
      phonePrefix: '+225',
      defaultAttributionMode: 'AUTO',
      requireHumanValidationBeforeDispatch: true,
      defaultStockValidityHours: 48,
      enabledPaymentMethods: ['COD'],
      multiSupplierShippingRule: 'PER_SUBORDER',
      returnPolicyDays: 7,
      activeDemoRole: 'SUPER_ADMIN',
    },
  } as unknown as DatabaseState;
  return { ...base, ...overrides };
}

/** Caisse avec 20 000 FCFA détenus (mouvement COLLECT réel). */
function withHeldCash(state: DatabaseState, amountXof = 20000): DatabaseState {
  const payment = paymentFixture({ collectedAmountXof: amountXof, expectedAmountXof: amountXof });
  state.payments = [payment];
  upsertCollectMovement(state, payment, 'Souleymane Cissé', '2026-12-24T09:00:00.000Z');
  return state;
}

/** Clôture motivée avec écart, puis validation : ouvre le dossier C5. */
function closeWithVariance(state: DatabaseState, countedXof: number, reason = 'Billet égaré au retour') {
  const closing = prepareClosing(state, { courierId: 'cou-1', countedXof, actor: 'Fatima B.', now: NOW });
  submitClosing(state, closing.id, { actor: 'Souleymane Cissé', now: NOW, varianceReason: reason });
  return validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });
}

function errCode(fn: () => unknown, status: number, pattern?: RegExp): void {
  assert.throws(fn, (err: Error & { status?: number }) => {
    assert.equal(err.status, status, err.message);
    if (pattern) assert.match(err.message, pattern);
    return true;
  });
}

test.after(() => {
  if (storedBefore === null) {
    if (fs.existsSync(STORE_FILE)) fs.unlinkSync(STORE_FILE);
    return;
  }
  fs.writeFileSync(STORE_FILE, storedBefore, 'utf8');
});

// ---------------------------------------------------------------------------
// 1. Ouverture d'un dossier à la clôture
// ---------------------------------------------------------------------------

test('C5 · un écart de clôture ouvre un dossier, un écart nul non', () => {
  const state = withHeldCash(state_fixture_alias());
  const zero = closeWithVariance(state, 20000);
  assert.equal(zero.varianceCaseId, null, 'caisse équilibrée : rien à instruire');
  assert.equal(state.varianceCases.length, 0);

  const other = withHeldCash(stateFixture(), 20000);
  const result = closeWithVariance(other, 18500);
  assert.ok(result.varianceCaseId);
  const varianceCase = other.varianceCases[0];
  assert.equal(varianceCase.reference, 'EC-2026-0001');
  assert.equal(varianceCase.amountXof, -1500);
  assert.equal(varianceCase.status, 'EXPLAINED', 'le motif de clôture sert d’explication');
  assert.equal(varianceCase.explanation, 'Billet égaré au retour');
  assert.equal(varianceCase.closingReference, result.closing.reference);
  assert.equal(varianceCase.dueAt, new Date(Date.parse(NOW) + 7 * DAY).toISOString());
  assert.equal(varianceCase.ledgerReference, null, 'aucune imputation avant décision');
});

// petit alias pour lisibilité du test ci-dessus
function state_fixture_alias(): DatabaseState {
  return stateFixture();
}

test('C5 · un motif de clôture laconique laisse le dossier « à expliquer »', () => {
  const state = withHeldCash(stateFixture());
  const closing = prepareClosing(state, { courierId: 'cou-1', countedXof: 19000, actor: 'Fatima B.', now: NOW });
  submitClosing(state, closing.id, {
    actor: 'Souleymane Cissé',
    now: NOW,
    varianceReason: 'Vérif', // 5 caractères : accepté à la clôture…
  });
  validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });

  const varianceCase = state.varianceCases[0];
  assert.equal(varianceCase.amountXof, -1000);
  // … mais trop court pour tenir lieu d'explication du livreur (≥ 10).
  assert.equal(varianceCase.status, 'OPEN');
  assert.equal(varianceCase.explainedBy, null);
  errCode(
    () =>
      decideVarianceCase(state, varianceCase.id, {
        decision: 'WRITE_OFF',
        note: 'Perte assumée par la direction',
        actor: 'Awa Traoré',
        now: NOW,
      }),
    409,
    /non expliqué/
  );

  const explained = explainVarianceCase(state, varianceCase.id, {
    explanation: 'Manquant de 1 000 FCFA, à instruire avec le livreur',
    actor: 'Souleymane Cissé',
    now: NOW,
  });
  assert.equal(explained.status, 'EXPLAINED');
});

test('C5 · dossier idempotent par clôture', () => {
  const state = withHeldCash(stateFixture());
  const result = closeWithVariance(state, 18000);
  const again = recordVarianceCase(state, {
    courierId: 'cou-1',
    courierName: 'Souleymane Cissé',
    closing: result.closing,
    movementId: null,
    amountXof: -2000,
    businessDate: result.closing.businessDate,
    actor: 'Fatima B.',
    now: NOW,
  });
  assert.equal(state.varianceCases.length, 1, 'un seul dossier par clôture');
  assert.equal(again?.id, state.varianceCases[0].id);
});

// ---------------------------------------------------------------------------
// 2. Explication
// ---------------------------------------------------------------------------

test('C5 · explication trop courte refusée, décision impossible avant explication', () => {
  const state = stateFixture({
    varianceCases: [
      {
        id: 'vc-1',
        reference: 'EC-2026-0001',
        courierId: 'cou-1',
        courierName: 'Souleymane Cissé',
        closingId: 'zc-1',
        closingReference: 'ZC-2026-0001',
        movementId: null,
        businessDate: '2026-12-24',
        amountXof: -1500,
        status: 'OPEN',
        detectedBy: 'Fatima B.',
        detectedAt: NOW,
        dueAt: new Date(Date.parse(NOW) + 7 * DAY).toISOString(),
        explanation: '',
        explainedBy: null,
        explainedAt: null,
        decision: null,
        decisionXof: 0,
        decidedBy: null,
        decidedAt: null,
        decisionNote: '',
        ledgerReference: null,
        deductionPending: false,
        deductionSettledAt: null,
      },
    ],
  });

  errCode(
    () => explainVarianceCase(state, 'EC-2026-0001', { explanation: 'perdu', actor: 'Souleymane Cissé', now: NOW }),
    400,
    /10 caractères minimum/
  );
  errCode(
    () =>
      decideVarianceCase(state, 'EC-2026-0001', {
        decision: 'WRITE_OFF',
        note: 'Abandon décidé par la direction',
        actor: 'Awa Traoré',
        now: NOW,
      }),
    409,
    /non expliqué/
  );

  const explained = explainVarianceCase(state, 'EC-2026-0001', {
    explanation: 'Billet de 1 500 FCFA tombé de la sacoche entre Adjamé et le bureau.',
    actor: 'Souleymane Cissé',
    now: NOW,
  });
  assert.equal(explained.status, 'EXPLAINED');
  assert.equal(explained.explainedBy, 'Souleymane Cissé');
});

// ---------------------------------------------------------------------------
// 3. Décisions et imputation comptable
// ---------------------------------------------------------------------------

test('C5 · abandon : perte comptable SHORTAGE, dossier instruit', () => {
  const state = withHeldCash(stateFixture());
  const result = closeWithVariance(state, 19000);
  const varianceCase = state.varianceCases[0];

  const decided = decideVarianceCase(state, varianceCase.id, {
    decision: 'WRITE_OFF',
    note: 'Perte assumée, montant trop faible pour une retenue',
    actor: 'Awa Traoré',
    now: NOW,
  });

  assert.equal(decided.status, 'RESOLVED');
  assert.equal(decided.decisionXof, 1000);
  assert.equal(decided.deductionPending, false);
  const entry = state.ledger[0];
  assert.equal(entry.entryType, 'SHORTAGE');
  assert.equal(entry.direction, 'OUTFLOW');
  assert.equal(entry.amountXof, 1000);
  assert.equal(entry.reference, `PERTE-${varianceCase.reference}`);
  assert.equal(result.closing.status, 'VALIDATED');
});

test('C5 · retenue : récupération COURIER_PENALTY et créance à prélever', () => {
  const state = withHeldCash(stateFixture());
  closeWithVariance(state, 18000);
  const varianceCase = state.varianceCases[0];

  const decided = decideVarianceCase(state, varianceCase.reference, {
    decision: 'DEDUCTION',
    note: 'Retenue sur le règlement de fin de semaine',
    actor: 'Awa Traoré',
    now: NOW,
  });
  assert.equal(decided.deductionPending, true);
  assert.equal(state.ledger[0].entryType, 'COURIER_PENALTY');
  assert.equal(state.ledger[0].direction, 'INFLOW');
  assert.equal(varianceKpis(state, NOW).pendingDeductionsXof, 2000);

  const settled = settleVarianceDeduction(state, varianceCase.id, {
    actor: 'Awa Traoré',
    now: NOW,
    note: 'Règlement du 24/12',
  });
  assert.equal(settled.deductionPending, false);
  assert.equal(varianceKpis(state, NOW).pendingDeductionsXof, 0);
  errCode(
    () => settleVarianceDeduction(state, varianceCase.id, { actor: 'Awa Traoré', now: NOW }),
    409,
    /sans retenue en attente/
  );
});

test('C5 · remboursement : les espèces rapportées rentrent en caisse', () => {
  const state = withHeldCash(stateFixture());
  closeWithVariance(state, 18500);
  const varianceCase = state.varianceCases[0];
  const balanceBefore = state.cashMovements
    .filter((m) => m.courierId === 'cou-1')
    .reduce((sum, m) => sum + m.amountXof, 0);
  assert.equal(balanceBefore, 0, 'caisse soldée par la clôture');

  decideVarianceCase(state, varianceCase.id, {
    decision: 'REFUND',
    note: 'Le livreur rapporte les espèces le lendemain',
    actor: 'Awa Traoré',
    now: '2026-12-25T08:00:00.000Z',
  });

  const movement = state.cashMovements.find((m) => m.reference === `REMBOURS-${varianceCase.reference}`);
  assert.ok(movement, 'un mouvement de rentrée de caisse est créé');
  assert.equal(movement?.amountXof, 1500);
  assert.equal(state.ledger[0].direction, 'INFLOW');
});

test('C5 · une décision ne peut pas dépasser l’écart ni porter sur un excédent', () => {
  const state = withHeldCash(stateFixture());
  closeWithVariance(state, 18500);
  const varianceCase = state.varianceCases[0];

  errCode(
    () =>
      decideVarianceCase(state, varianceCase.id, {
        decision: 'DEDUCTION',
        amountXof: 5000,
        note: 'Retenue excessive',
        actor: 'Awa Traoré',
        now: NOW,
      }),
    400,
    /Montant supérieur à l’écart constaté/
  );

  const overdrawn = stateFixture();
  withHeldCash(overdrawn, 20000);
  const over = closeWithVariance(overdrawn, 20500, 'Excédent de 500 FCFA au comptage du soir');
  const overCase = overdrawn.varianceCases[0];
  assert.equal(overCase.amountXof, 500);
  assert.ok(over.varianceCaseId);
  errCode(
    () =>
      decideVarianceCase(overdrawn, overCase.id, {
        decision: 'DEDUCTION',
        note: 'Retenue sur un excédent',
        actor: 'Awa Traoré',
        now: NOW,
      }),
    400,
    /Un excédent ne peut pas faire l’objet d’une retenue/
  );
});

test('C5 · une décision déjà prise ne se rejoue pas', () => {
  const state = withHeldCash(stateFixture());
  closeWithVariance(state, 19000);
  const varianceCase = state.varianceCases[0];
  decideVarianceCase(state, varianceCase.id, {
    decision: 'WRITE_OFF',
    note: 'Perte assumée',
    actor: 'Awa Traoré',
    now: NOW,
  });
  errCode(
    () =>
      decideVarianceCase(state, varianceCase.id, {
        decision: 'REFUND',
        note: 'Deuxième décision',
        actor: 'Awa Traoré',
        now: NOW,
      }),
    409,
    /déjà instruit/
  );
});

// ---------------------------------------------------------------------------
// 4. KPI, retards et sanction graduée
// ---------------------------------------------------------------------------

test('C5 · KPI : taux d’écart rapporté aux remises et retards à 7 jours', () => {
  const state = withHeldCash(stateFixture());
  closeWithVariance(state, 19000); // remis 19 000, écart 1 000 → 5,26 %

  const kpis = varianceKpis(state, NOW);
  assert.equal(kpis.total, 1);
  assert.equal(kpis.shortageXof, 1000);
  assert.equal(kpis.overdueCount, 0);
  assert.equal(kpis.byCourier[0].varianceRatePct, 5.26);

  const late = varianceKpis(state, new Date(Date.parse(NOW) + 8 * DAY).toISOString());
  assert.equal(late.overdueCount, 1, 'au-delà de 7 jours, l’écart est en retard');
  assert.equal(late.overdue[0].reference, 'EC-2026-0001');
  assert.equal(isVarianceOverdue(state.varianceCases[0], new Date(Date.parse(NOW) + 8 * DAY).toISOString()), true);

  // Une fois instruit, l'écart n'est plus « en retard ».
  decideVarianceCase(state, state.varianceCases[0].id, {
    decision: 'WRITE_OFF',
    note: 'Perte assumée',
    actor: 'Awa Traoré',
    now: NOW,
  });
  const after = varianceKpis(state, new Date(Date.parse(NOW) + 8 * DAY).toISOString());
  assert.equal(after.overdueCount, 0);
  assert.equal(after.writtenOffXof, 1000);
});

test('C5 · sanction graduée : deux écarts en 30 jours suspendent le livreur', () => {
  const state = withHeldCash(stateFixture());
  const first = enforceVarianceSanction(state, 'cou-1', { actor: 'Système', now: NOW });
  assert.equal(first.suspended, false);

  state.varianceCases.push(
    {
      ...structuredClone(stateFixture().varianceCases[0] ?? {}),
      id: 'vc-a',
      reference: 'EC-2026-0001',
      courierId: 'cou-1',
      courierName: 'Souleymane Cissé',
      closingId: null,
      closingReference: null,
      movementId: null,
      businessDate: '2026-12-10',
      amountXof: -500,
      status: 'RESOLVED',
      detectedBy: 'Fatima B.',
      detectedAt: '2026-12-10T18:00:00.000Z',
      dueAt: '2026-12-17T18:00:00.000Z',
      explanation: 'Billet égaré',
      explainedBy: 'Souleymane Cissé',
      explainedAt: '2026-12-10T18:00:00.000Z',
      decision: 'WRITE_OFF',
      decisionXof: 500,
      decidedBy: 'Awa Traoré',
      decidedAt: '2026-12-11T09:00:00.000Z',
      decisionNote: 'Perte assumée',
      ledgerReference: 'PERTE-EC-2026-0001',
      deductionPending: false,
      deductionSettledAt: null,
    },
    {
      ...structuredClone(stateFixture().varianceCases[0] ?? {}),
      id: 'vc-b',
      reference: 'EC-2026-0002',
      courierId: 'cou-1',
      courierName: 'Souleymane Cissé',
      closingId: null,
      closingReference: null,
      movementId: null,
      businessDate: '2026-12-20',
      amountXof: -800,
      status: 'EXPLAINED',
      detectedBy: 'Fatima B.',
      detectedAt: '2026-12-20T18:00:00.000Z',
      dueAt: '2026-12-27T18:00:00.000Z',
      explanation: 'Deuxième écart de la semaine',
      explainedBy: 'Souleymane Cissé',
      explainedAt: '2026-12-20T18:00:00.000Z',
      decision: null,
      decisionXof: 0,
      decidedBy: null,
      decidedAt: null,
      decisionNote: '',
      ledgerReference: null,
      deductionPending: false,
      deductionSettledAt: null,
    }
  );

  const sanction = enforceVarianceSanction(state, 'cou-1', { actor: 'Système', now: NOW });
  assert.equal(sanction.suspended, true);
  assert.equal(sanction.caseCount, 2);
  assert.equal(sanction.threshold, VARIANCE_SUSPENSION_THRESHOLD);
  const courier = state.couriers[0];
  assert.ok(courier.suspendedAt);
  assert.equal(courier.suspensionMode, 'MANUAL', 'la levée reste une décision humaine');
  assert.match(String(courier.suspensionReason), /2 écarts de caisse en 30 jours/);
});

// ---------------------------------------------------------------------------
// 5. Routes HTTP
// ---------------------------------------------------------------------------

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use((req, _res, next) => {
    (req as unknown as { auth: unknown }).auth = {
      userId: 'test-admin',
      email: 'admin@babisource.ci',
      displayName: 'Awa Traoré',
      role: 'SUPER_ADMIN',
      effectiveRole: 'SUPER_ADMIN',
      authSource: 'local_admin',
    };
    next();
  });
  app.use('/api/v1', cashRouter);
  return app;
}

async function withServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
  const server = buildApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    return await fn(`http://127.0.0.1:${port}/api/v1`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('C5 · parcours HTTP : clôture avec écart → explication → décision → prélèvement', async () => {
  await withTransaction((state) => {
    const fixture = withHeldCash(stateFixture());
    state.couriers = fixture.couriers;
    state.payments = fixture.payments;
    state.cashMovements = fixture.cashMovements;
    state.cashClosings = [];
    state.bankDeposits = [];
    state.varianceCases = [];
    state.ledger = [];
  });

  const closingId = await withTransaction((state) => {
    const closing = prepareClosing(state, {
      courierId: 'cou-1',
      countedXof: 19000,
      actor: 'Fatima B.',
      now: NOW,
    });
    submitClosing(state, closing.id, {
      actor: 'Souleymane Cissé',
      now: NOW,
      varianceReason: 'Billet égaré au retour',
    });
    return closing.id;
  });

  await withServer(async (base) => {
    const validate = await fetch(`${base}/cash/closings/${closingId}/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(validate.status, 200);

    const list = await fetch(`${base}/cash/variance-cases`);
    assert.equal(list.status, 200);
    const listBody = (await list.json()) as {
      count: number;
      cases: Array<{ id: string; reference: string; status: string }>;
      kpis: { shortageXof: number; openCount: number };
    };
    assert.equal(listBody.count, 1);
    assert.equal(listBody.cases[0].status, 'EXPLAINED');
    assert.equal(listBody.kpis.shortageXof, 1000);

    const caseId = listBody.cases[0].id;
    const decided = await fetch(`${base}/cash/variance-cases/${caseId}/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'DEDUCTION', note: 'Retenue sur la paie de vendredi' }),
    });
    assert.equal(decided.status, 200);
    const decidedBody = (await decided.json()) as {
      varianceCase: { status: string; deductionPending: boolean; decisionXof: number };
      kpis: { pendingDeductionsXof: number };
    };
    assert.equal(decidedBody.varianceCase.deductionPending, true);
    assert.equal(decidedBody.kpis.pendingDeductionsXof, 1000);

    const settled = await fetch(`${base}/cash/variance-cases/${caseId}/settle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Paie du 26/12' }),
    });
    assert.equal(settled.status, 200);
    assert.equal(((await settled.json()) as { deductionPending: boolean }).deductionPending, false);

    // Les espèces remises apparaissent dans la caisse du livreur à la remise.
    const overview = await fetch(`${base}/cash/overview`);
    const overviewBody = (await overview.json()) as {
      totals: { varianceRatePct: number; openVarianceCount: number; pendingDeductionsXof: number };
    };
    assert.equal(overviewBody.totals.openVarianceCount, 0);
    assert.equal(overviewBody.totals.pendingDeductionsXof, 0);
    assert.ok(overviewBody.totals.varianceRatePct > 0, 'taux d’écart calculé sur les remises');
  });
});
