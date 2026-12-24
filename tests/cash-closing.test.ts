import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { cashRouter } from '../server/routes/cash.ts';
import {
  approveClosing,
  cashClosingCsv,
  cashClosingReport,
  createDeposit,
  prepareClosing,
  submitClosing,
  validateClosing,
} from '../server/lib/cashClosing.ts';
import { applyRemittance, courierBalanceXof } from '../server/lib/cashRegister.ts';
import { loadState, withTransaction } from '../server/store.ts';
import type { CashCollection, DatabaseState } from '../shared/types.ts';

/**
 * Chantier C3 — clôture de caisse journalière (Z).
 *
 * Cycle testé : préparation (attendu figé, comptage) → soumission livreur
 * (motif obligatoire si écart) → validation caissier (remise + écart soldé) →
 * accord superviseur (obligatoire si écart) → dépôt bancaire → export Z.
 */

const STORE_FILE = path.join(process.cwd(), 'data/store.json');
const storedBefore = fs.existsSync(STORE_FILE) ? fs.readFileSync(STORE_FILE, 'utf8') : null;
const NOW = '2026-12-24T18:00:00.000Z';

function paymentFixture(overrides: Partial<CashCollection> = {}): CashCollection {
  return {
    id: 'pay-c3',
    orderId: 'ord-c3',
    orderReference: 'CMD-2026-500',
    method: 'COD',
    expectedAmountXof: 20000,
    collectedAmountXof: 20000,
    paymentFeeXof: 0,
    varianceXof: 0,
    courierId: 'cou-1',
    receivedBy: 'Souleymane Cissé',
    reference: 'CASH-500',
    status: 'COLLECTED',
    collectedAt: '2026-12-24T09:00:00.000Z',
    remittedAt: null,
    verifiedBy: null,
    note: '',
    createdAt: '2026-12-24T09:00:00.000Z',
    ...overrides,
  };
}

function stateFixture(collected = 20000): DatabaseState {
  return {
    categories: [],
    brands: [],
    suppliers: [],
    products: [],
    offers: [],
    inventoryEvents: [],
    deliveryZones: [],
    couriers: [
      {
        id: 'cou-1',
        name: 'Souleymane Cissé',
        phone: '+225 07 11 45 92 01',
        vehicle: 'MOTO',
        communes: ['Cocody'],
        isActive: true,
        notes: '',
        cashLimitXof: 100000,
      },
    ],
    orders: [],
    subOrders: [],
    payments: [paymentFixture({ collectedAmountXof: collected, expectedAmountXof: collected })],
    cashMovements: collected
      ? [
          {
            id: 'cm-pay-c3-collect',
            courierId: 'cou-1',
            type: 'COLLECT',
            amountXof: collected,
            paymentId: 'pay-c3',
            orderReference: 'CMD-2026-500',
            reference: 'CASH-500',
            note: '',
            actor: 'Souleymane Cissé',
            occurredAt: '2026-12-24T09:00:00.000Z',
            createdAt: '2026-12-24T09:00:00.000Z',
          },
        ]
      : [],
    cashClosings: [],
    bankDeposits: [],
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
// 1. Préparation
// ---------------------------------------------------------------------------

test('C3 · préparation : attendu = solde du grand livre, comptage par défaut', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, {
    courierId: 'cou-1',
    actor: 'Fatima B.',
    now: NOW,
  });

  assert.equal(closing.reference, 'ZC-2026-0001');
  assert.equal(closing.businessDate, '2026-12-24');
  assert.equal(closing.expectedXof, 20000);
  assert.equal(closing.countedXof, 20000);
  assert.equal(closing.varianceXof, 0);
  assert.equal(closing.collectedOnDateXof, 20000);
  assert.equal(closing.status, 'OPEN');
  assert.equal(state.cashClosings.length, 1);
});

test('C3 · une journée ne peut pas être clôturée deux fois', () => {
  const state = stateFixture();
  prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW });
  errCode(
    () => prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW }),
    409,
    /déjà clôturée/
  );
});

test('C3 · rien à clôturer sans espèces détenues', () => {
  const state = stateFixture(0);
  errCode(
    () => prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW }),
    400,
    /aucune espèce/
  );
});

// ---------------------------------------------------------------------------
// 2. Soumission (livreur)
// ---------------------------------------------------------------------------

test('C3 · écart sans motif : soumission refusée', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, {
    courierId: 'cou-1',
    countedXof: 18500,
    actor: 'Fatima B.',
    now: NOW,
  });
  assert.equal(closing.varianceXof, -1500);

  errCode(
    () => submitClosing(state, closing.id, { actor: 'Souleymane Cissé', now: NOW }),
    400,
    /motif explicite/
  );

  const submitted = submitClosing(state, closing.id, {
    actor: 'Souleymane Cissé',
    now: NOW,
    varianceReason: 'Billet de 1 500 FCFA égaré au retour',
  });
  assert.equal(submitted.status, 'PENDING_VALIDATION');
  assert.equal(submitted.submittedBy, 'Souleymane Cissé');
});

test('C3 · validation impossible avant soumission du livreur', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW });
  errCode(
    () => validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW }),
    409,
    /non soumise/
  );
});

// ---------------------------------------------------------------------------
// 3. Validation (caissier)
// ---------------------------------------------------------------------------

test('C3 · validation sans écart : remise, grand livre soldé, journée verrouillée', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW });
  submitClosing(state, closing.id, { actor: 'Souleymane Cissé', now: NOW });

  const result = validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });
  assert.equal(result.needsSupervisor, false);
  assert.equal(result.closing.status, 'APPROVED');
  assert.ok(result.closing.lockedAt, 'la journée est verrouillée');
  assert.equal(result.balanceAfterXof, 0, 'le livreur ne détient plus rien');

  const payment = state.payments[0];
  assert.equal(payment.status, 'REMITTED');
  assert.equal(payment.remittedAt, NOW);
  assert.equal(
    state.cashMovements.filter((m) => m.type === 'REMIT').length,
    1,
    'un mouvement REMIT rattaché à l’encaissement'
  );

  errCode(
    () => prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW }),
    409
  );
});

test('C3 · journée verrouillée : remise et ajustement refusés', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW });
  submitClosing(state, closing.id, { actor: 'Souleymane Cissé', now: NOW });
  validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });

  errCode(
    () =>
      applyRemittance(state, {
        courierId: 'cou-1',
        amountXof: 100,
        reference: 'REMISE-TARDIVE',
        note: '',
        actor: 'Fatima B.',
        now: NOW,
      }),
    409,
    /verrouillée par la clôture/
  );

  // Le lendemain, la caisse se rouvre : la remise redevient possible.
  const nextDay = () =>
    applyRemittance(state, {
      courierId: 'cou-1',
      amountXof: 0,
      reference: 'REMISE-VIDE',
      note: '',
      actor: 'Fatima B.',
      now: '2026-12-25T08:00:00.000Z',
    });
  assert.doesNotThrow(nextDay);
});

test('C3 · validation avec écart : mouvement ADJUST, accord superviseur requis', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, {
    courierId: 'cou-1',
    countedXof: 19000,
    actor: 'Fatima B.',
    now: NOW,
  });
  submitClosing(state, closing.id, {
    actor: 'Souleymane Cissé',
    now: NOW,
    varianceReason: 'Client a payé 1 000 FCFA de moins (geste commercial)',
  });

  const result = validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });
  assert.equal(result.needsSupervisor, true);
  assert.equal(result.closing.status, 'VALIDATED');
  assert.equal(result.closing.lockedAt, null, 'pas verrouillée tant que le superviseur n’a pas tranché');
  assert.equal(result.adjustmentMovement?.amountXof, -1000, 'le manquant est consigné en ajustement');
  assert.equal(result.balanceAfterXof, 0, 'caisse soldée malgré l’écart');
  assert.equal(state.payments[0].status, 'REMITTED');

  const approved = approveClosing(state, closing.id, {
    actor: 'Awa Traoré',
    now: NOW,
    note: 'Écart accepté, retenue sur la prochaine commission',
  });
  assert.equal(approved.status, 'APPROVED');
  assert.ok(approved.lockedAt);
  assert.match(approved.note, /Superviseur/);

  errCode(() => approveClosing(state, closing.id, { actor: 'Awa Traoré', now: NOW }), 409, /déjà approuvée/);
});

test('C3 · l’attendu est recalculé à la validation (encaissement entre-temps)', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW });
  submitClosing(state, closing.id, { actor: 'Souleymane Cissé', now: NOW });

  // Le livreur encaisse une seconde course après la préparation.
  state.payments.push(paymentFixture({ id: 'pay-c3-bis', orderId: 'ord-c3-bis', collectedAmountXof: 5000, expectedAmountXof: 5000 }));
  state.cashMovements.push({
    id: 'cm-pay-c3-bis-collect',
    courierId: 'cou-1',
    type: 'COLLECT',
    amountXof: 5000,
    paymentId: 'pay-c3-bis',
    orderReference: 'CMD-2026-501',
    reference: 'CASH-501',
    note: '',
    actor: 'Souleymane Cissé',
    occurredAt: '2026-12-24T17:00:00.000Z',
    createdAt: '2026-12-24T17:00:00.000Z',
  });

  errCode(
    () => validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW }),
    400,
    /Écart de -5000 FCFA entre le comptage/
  );

  const result = validateClosing(state, closing.id, {
    actor: 'Fatima B.',
    now: NOW,
    varianceReason: 'Seconde course encaissée après le comptage du soir',
  });
  assert.equal(result.closing.expectedXof, 25000, 'attendu recalculé sur le solde réel');
  assert.equal(result.closing.varianceXof, -5000);
  assert.equal(result.balanceAfterXof, 0);
});

test('C3 · double validation refusée', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, { courierId: 'cou-1', actor: 'Fatima B.', now: NOW });
  submitClosing(state, closing.id, { actor: 'Souleymane Cissé', now: NOW });
  validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });
  errCode(
    () => validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW }),
    409,
    /déjà validée/
  );
});

// ---------------------------------------------------------------------------
// 4. Dépôt bancaire et rapport Z
// ---------------------------------------------------------------------------

function closedState(variance = 0): DatabaseState {
  const state = stateFixture();
  const closing = prepareClosing(state, {
    courierId: 'cou-1',
    countedXof: 20000 + variance,
    actor: 'Fatima B.',
    now: NOW,
  });
  submitClosing(state, closing.id, {
    actor: 'Souleymane Cissé',
    now: NOW,
    varianceReason: variance !== 0 ? 'Écart constaté au comptage du soir' : '',
  });
  validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });
  if (variance !== 0) approveClosing(state, closing.id, { actor: 'Awa Traoré', now: NOW });
  return state;
}

test('C3 · le dépôt bancaire doit égaler la somme des remises', () => {
  const state = closedState();
  errCode(
    () =>
      createDeposit(state, {
        businessDate: '2026-12-24',
        bankAccount: 'SGCI 001234',
        slipReference: 'BORD-99',
        amountXof: 15000,
        actor: 'Awa Traoré',
        now: NOW,
      }),
    400,
    /différent de la somme des remises/
  );

  const deposit = createDeposit(state, {
    businessDate: '2026-12-24',
    bankAccount: 'SGCI 001234',
    slipReference: 'BORD-99',
    actor: 'Awa Traoré',
    now: NOW,
  });
  assert.equal(deposit.amountXof, 20000);
  assert.equal(deposit.closingIds.length, 1);
  assert.equal(state.cashClosings[0].bankDepositId, deposit.id);

  errCode(
    () =>
      createDeposit(state, {
        businessDate: '2026-12-24',
        bankAccount: 'SGCI 001234',
        slipReference: 'BORD-100',
        actor: 'Awa Traoré',
        now: NOW,
      }),
    400,
    /Aucune clôture approuvée/
  );
});

test('C3 · dépôt impossible tant qu’un écart n’est pas approuvé', () => {
  const state = stateFixture();
  const closing = prepareClosing(state, {
    courierId: 'cou-1',
    countedXof: 19500,
    actor: 'Fatima B.',
    now: NOW,
  });
  submitClosing(state, closing.id, {
    actor: 'Souleymane Cissé',
    now: NOW,
    varianceReason: 'Manquant de 500 FCFA au comptage',
  });
  validateClosing(state, closing.id, { actor: 'Fatima B.', now: NOW });

  errCode(
    () =>
      createDeposit(state, {
        businessDate: '2026-12-24',
        bankAccount: 'SGCI 001234',
        slipReference: 'BORD-101',
        actor: 'Awa Traoré',
        now: NOW,
      }),
    400,
    /Aucune clôture approuvée/
  );
});

test('C3 · rapport Z et export CSV', () => {
  const state = closedState(-500);
  const report = cashClosingReport(state, '2026-12-24');
  assert.equal(report.closings.length, 1);
  assert.equal(report.totals.expectedXof, 20000);
  assert.equal(report.totals.countedXof, 19500);
  assert.equal(report.totals.varianceXof, -500);
  assert.equal(report.totals.depositedXof, 0);

  createDeposit(state, {
    businessDate: '2026-12-24',
    bankAccount: 'SGCI 001234',
    slipReference: 'BORD-102',
    actor: 'Awa Traoré',
    now: NOW,
  });
  assert.equal(cashClosingReport(state, '2026-12-24').totals.depositedXof, 19500);

  const csv = cashClosingCsv(state, '2026-12-24');
  assert.match(csv, /Cloture de caisse;2026-12-24/);
  assert.match(csv, /ZC-2026-0001/);
  assert.match(csv, /-500/);
  assert.match(csv, /TOTAL;;20000;19500;-500/);
});

// ---------------------------------------------------------------------------
// 5. Parcours HTTP complet
// ---------------------------------------------------------------------------

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use((req, _res, next) => {
    (req as unknown as { auth: unknown }).auth = {
      userId: 'test-admin',
      email: 'admin@babisource.ci',
      displayName: 'Fatima B.',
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

test('C3 · parcours HTTP : clôture, validation, dépôt, export', async () => {
  await withTransaction((state) => {
    const fixture = stateFixture();
    state.payments = fixture.payments;
    state.cashMovements = fixture.cashMovements;
    state.cashClosings = [];
    state.bankDeposits = [];
  });

  await withServer(async (base) => {
    const prepare = await fetch(`${base}/cash/closings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: 'cou-1', businessDate: '2026-12-24' }),
    });
    assert.equal(prepare.status, 201);
    const closing = (await prepare.json()) as { id: string; reference: string; expectedXof: number };
    assert.equal(closing.expectedXof, 20000);

    const duplicate = await fetch(`${base}/cash/closings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: 'cou-1', businessDate: '2026-12-24' }),
    });
    assert.equal(duplicate.status, 409);

    const submit = await fetch(`${base}/cash/closings/${closing.id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(submit.status, 200);

    const validate = await fetch(`${base}/cash/closings/${closing.id}/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(validate.status, 200);
    const validated = (await validate.json()) as { closing: { status: string }; balanceAfterXof: number };
    assert.equal(validated.closing.status, 'APPROVED');
    assert.equal(validated.balanceAfterXof, 0);
    assert.equal(courierBalanceXof(loadState(), 'cou-1'), 0);

    const deposit = await fetch(`${base}/cash/deposits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessDate: '2026-12-24',
        bankAccount: 'SGCI 001234',
        slipReference: 'BORD-HTTP-1',
      }),
    });
    assert.equal(deposit.status, 201);
    const depositBody = (await deposit.json()) as { amountXof: number };
    assert.equal(depositBody.amountXof, 20000);

    const z = await fetch(`${base}/cash/z-report?date=2026-12-24`);
    assert.equal(z.status, 200);
    const report = (await z.json()) as { totals: { depositedXof: number } };
    assert.equal(report.totals.depositedXof, 20000);

    const csv = await fetch(`${base}/cash/closings/export?date=2026-12-24`);
    assert.equal(csv.status, 200);
    assert.match(String(csv.headers.get('content-type')), /text\/csv/);
    const text = await csv.text();
    assert.match(text, /ZC-2026-0001/);
  });
});
