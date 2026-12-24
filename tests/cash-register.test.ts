import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { cashRouter } from '../server/routes/cash.ts';
import {
  cashInTransitXof,
  computeCashRegister,
  courierBalanceXof,
  isCashHeld,
  upsertCollectMovement,
  upsertRemitMovement,
} from '../server/lib/cashRegister.ts';
import { loadState, migrateCashMovements, withTransaction } from '../server/store.ts';
import type { CashCollection, DatabaseState } from '../shared/types.ts';

/**
 * Chantier C1 — caisse livreur temps réel.
 *
 * Trois angles :
 *  1. reprise historique (migrateCashMovements) idempotente ;
 *  2. calcul du solde / plafond / ancienneté du cash détenu ;
 *  3. routes HTTP de remise, d'ajustement et de plafond.
 */

const ROOT = path.resolve(process.cwd());
const STORE_FILE = path.join(ROOT, 'data/store.json');

function snapshotStore(): string | null {
  return fs.existsSync(STORE_FILE) ? fs.readFileSync(STORE_FILE, 'utf8') : null;
}

function restoreStore(content: string | null): void {
  if (content === null) {
    if (fs.existsSync(STORE_FILE)) fs.unlinkSync(STORE_FILE);
    return;
  }
  fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
  fs.writeFileSync(STORE_FILE, content, 'utf8');
}

function couponPayment(overrides: Partial<CashCollection> = {}): CashCollection {
  return {
    id: 'pay-test-1',
    orderId: 'ord-test-1',
    orderReference: 'CMD-TEST-1',
    method: 'COD',
    expectedAmountXof: 10000,
    collectedAmountXof: 10000,
    paymentFeeXof: 0,
    varianceXof: 0,
    courierId: 'cou-1',
    receivedBy: 'Souleymane Cissé',
    reference: 'CAISSE-TEST-1',
    status: 'COLLECTED',
    collectedAt: '2026-12-23T10:00:00.000Z',
    remittedAt: null,
    verifiedBy: 'Fatima B.',
    note: '',
    createdAt: '2026-12-23T10:00:00.000Z',
    ...overrides,
  };
}

function minimalState(overrides: Partial<DatabaseState> = {}): DatabaseState {
  const state = {
    categories: [],
    brands: [],
    suppliers: [],
    products: [],
    offers: [],
    inventoryEvents: [],
    deliveryZones: [],
    couriers: [
      { id: 'cou-1', name: 'Souleymane Cissé', phone: '+225 07', vehicle: 'MOTO', communes: [], isActive: true, notes: '', cashLimitXof: 15000 },
      { id: 'cou-2', name: 'Kévin Assi', phone: '+225 05', vehicle: 'MOTO', communes: [], isActive: true, notes: '', cashLimitXof: 100000 },
    ],
    orders: [],
    subOrders: [],
    payments: [couponPayment()],
    cashMovements: [],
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
  return { ...state, ...overrides };
}

// ---------------------------------------------------------------------------
// 1. Reprise historique
// ---------------------------------------------------------------------------

test('C1 · migrateCashMovements reprend encaissements et remises existants', () => {
  const state = minimalState({
    payments: [
      couponPayment({ id: 'pay-a', status: 'COLLECTED' }),
      couponPayment({
        id: 'pay-b',
        status: 'REMITTED',
        collectedAt: '2026-12-20T09:00:00.000Z',
        remittedAt: '2026-12-21T09:00:00.000Z',
      }),
      couponPayment({ id: 'pay-c', receivedBy: null, collectedAmountXof: 0, status: 'PENDING' }),
      couponPayment({ id: 'pay-d', courierId: null }),
    ],
  });

  const created = migrateCashMovements(state);
  assert.equal(created, 3, 'pay-a (COLLECT) + pay-b (COLLECT + REMIT)');
  assert.equal(state.cashMovements.length, 3);
  assert.equal(courierBalanceXof(state, 'cou-1'), 10000, 'seul pay-a reste détenu');

  const remit = state.cashMovements.find((m) => m.type === 'REMIT');
  assert.ok(remit, 'la remise historique est reprise');
  assert.equal(remit?.amountXof, -10000, 'une remise est un montant négatif');
});

test('C1 · migrateCashMovements est idempotent', () => {
  const state = minimalState({
    payments: [couponPayment({ id: 'pay-a', status: 'REMITTED', remittedAt: '2026-12-21T09:00:00.000Z' })],
  });
  assert.equal(migrateCashMovements(state), 2);
  assert.equal(migrateCashMovements(state), 0, 'aucun doublon au second passage');
  assert.equal(state.cashMovements.length, 2);
});

// ---------------------------------------------------------------------------
// 2. Calcul du solde, du plafond et de l'ancienneté
// ---------------------------------------------------------------------------

test('C1 · computeCashRegister calcule solde, plafond dépassé et ancienneté', () => {
  const state = minimalState();
  const now = new Date('2026-12-24T12:00:00.000Z');
  upsertCollectMovement(state, state.payments[0], 'Fatima B.', now.toISOString());

  const overview = computeCashRegister(state, { now });
  const cou1 = overview.couriers.find((c) => c.courierId === 'cou-1');
  assert.ok(cou1);
  assert.equal(cou1?.balanceXof, 10000);
  assert.equal(cou1?.cashLimitXof, 15000);
  assert.equal(cou1?.isOverLimit, false);
  assert.equal(cou1?.heldHours, 26, 'encaissé la veille à 10 h, contrôlé à 12 h');
  assert.equal(cou1?.isStale, true, 'au-delà de 24 h de détention');
  assert.equal(cou1?.heldPaymentsCount, 1);

  const cou2 = overview.couriers.find((c) => c.courierId === 'cou-2');
  assert.equal(cou2?.balanceXof, 0);
  assert.equal(cou2?.isStale, false);

  assert.equal(overview.totals.balanceXof, 10000);
  assert.equal(overview.totals.couriersWithCash, 1);
  assert.equal(overview.totals.staleCount, 1);
  assert.equal(cashInTransitXof(state), 10000);
});

test('C1 · computeCashRegister alerte au-delà du plafond transporté', () => {
  const state = minimalState();
  const now = new Date('2026-12-24T12:00:00.000Z');
  state.payments[0].collectedAmountXof = 25000;
  upsertCollectMovement(state, state.payments[0], 'Fatima B.', now.toISOString());

  const cou1 = computeCashRegister(state, { now }).couriers.find((c) => c.courierId === 'cou-1');
  assert.ok(cou1);
  assert.equal(cou1?.isOverLimit, true);
  assert.equal(cou1?.overLimitXof, 10000, '25 000 détenus pour un plafond de 15 000');
});

test('C1 · upsertCollectMovement corrige sans dupliquer, upsertRemitMovement solde', () => {
  const state = minimalState();
  const now = new Date().toISOString();
  upsertCollectMovement(state, state.payments[0], 'Fatima B.', now);
  assert.equal(state.cashMovements.length, 1);

  state.payments[0].collectedAmountXof = 8000;
  upsertCollectMovement(state, state.payments[0], 'Fatima B.', now);
  assert.equal(state.cashMovements.length, 1, 'pas de second COLLECT pour le même encaissement');
  assert.equal(state.cashMovements[0].amountXof, 8000, 'montant corrigé');

  state.payments[0].status = 'REMITTED';
  state.payments[0].remittedAt = now;
  upsertRemitMovement(state, state.payments[0], 'Fatima B.', now);
  upsertRemitMovement(state, state.payments[0], 'Fatima B.', now);
  assert.equal(state.cashMovements.filter((m) => m.type === 'REMIT').length, 1);
  assert.equal(courierBalanceXof(state, 'cou-1'), 0);
});

test('C1 · isCashHeld ignore les encaissements non reçus ou déjà remis', () => {
  const base = couponPayment();
  assert.equal(isCashHeld(base), true);
  assert.equal(isCashHeld({ ...base, receivedBy: null }), false);
  assert.equal(isCashHeld({ ...base, remittedAt: '2026-12-24T10:00:00.000Z', status: 'REMITTED' }), false);
  assert.equal(isCashHeld({ ...base, collectedAmountXof: 0 }), false);
});

// ---------------------------------------------------------------------------
// 3. Routes de caisse (app Express en mémoire, état réel seedé)
// ---------------------------------------------------------------------------

function buildApp() {
  const app = express();
  app.use(express.json());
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
  const app = buildApp();
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    return await fn(`http://127.0.0.1:${port}/api/v1`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const storedBefore = snapshotStore();

test.after(() => {
  restoreStore(storedBefore);
});

test('C1 · POST /cash/remittances solde la caisse du livreur', async () => {
  const courier = await withTransaction((state) => {
    // Repart d'une caisse propre : un seul encaissement détenu par cou-1.
    state.cashMovements = [];
    state.cashClosings = [];
    state.bankDeposits = [];
    state.payments = [
      couponPayment({ id: 'pay-route-1', status: 'COLLECTED', collectedAmountXof: 12000, expectedAmountXof: 12000 }),
    ];
    const collect = upsertCollectMovement(state, state.payments[0], 'Fatima B.', new Date().toISOString());
    assert.ok(collect);
    return state.couriers.find((c) => c.id === 'cou-1')!;
  });

  await withServer(async (base) => {
    const res = await fetch(`${base}/cash/remittances`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: courier.id, reference: 'BORD-001' }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      balanceBeforeXof: number;
      balanceAfterXof: number;
      markedPayments: number;
      movement: { amountXof: number; type: string };
    };
    assert.equal(body.balanceBeforeXof, 12000);
    assert.equal(body.balanceAfterXof, 0);
    assert.equal(body.movement.amountXof, -12000);
    assert.equal(body.movement.type, 'REMIT');
    assert.equal(body.markedPayments, 1, 'l’encaissement est marqué remis');

    const state = loadState();
    assert.equal(
      state.payments.find((p) => p.id === 'pay-route-1')?.status,
      'REMITTED',
      'encaissement soldé par la remise'
    );
    assert.equal(courierBalanceXof(state, courier.id), 0);

    const second = await fetch(`${base}/cash/remittances`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: courier.id, reference: 'BORD-002' }),
    });
    assert.equal(second.status, 400, 'rien à remettre une fois la caisse vide');
  });
});

test('C1 · POST /cash/remittances refuse un montant supérieur au solde', async () => {
  await withTransaction((state) => {
    state.cashMovements = [];
    state.cashClosings = [];
    state.bankDeposits = [];
    state.payments = [couponPayment({ id: 'pay-route-2', collectedAmountXof: 5000, expectedAmountXof: 5000 })];
    upsertCollectMovement(state, state.payments[0], 'Fatima B.', new Date().toISOString());
  });

  await withServer(async (base) => {
    const res = await fetch(`${base}/cash/remittances`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: 'cou-1', amountXof: 9000, reference: 'BORD-003' }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: string };
    assert.match(body.error, /solde/i);
  });
});

test('C1 · POST /cash/adjustments exige un motif et bloque une caisse négative', async () => {
  await withTransaction((state) => {
    state.cashMovements = [];
    state.cashClosings = [];
    state.bankDeposits = [];
    state.payments = [couponPayment({ id: 'pay-route-3', collectedAmountXof: 3000, expectedAmountXof: 3000 })];
    upsertCollectMovement(state, state.payments[0], 'Fatima B.', new Date().toISOString());
  });

  await withServer(async (base) => {
    const noReason = await fetch(`${base}/cash/adjustments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: 'cou-1', amountXof: -1000 }),
    });
    assert.equal(noReason.status, 400);

    const tooMuch = await fetch(`${base}/cash/adjustments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: 'cou-1', amountXof: -5000, reason: 'Écart constaté en caisse' }),
    });
    assert.equal(tooMuch.status, 400);
    assert.match(((await tooMuch.json()) as { error: string }).error, /négative/i);

    const ok = await fetch(`${base}/cash/adjustments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: 'cou-1', amountXof: 2000, reason: 'Billet oublié dans le sac' }),
    });
    assert.equal(ok.status, 201);
    const body = (await ok.json()) as { balanceAfterXof: number };
    assert.equal(body.balanceAfterXof, 5000);
  });
});

test('C1 · PATCH /couriers/:id/cash-limit met à jour le plafond', async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/couriers/cou-2/cash-limit`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cashLimitXof: 42000 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { cashLimitXof: number };
    assert.equal(body.cashLimitXof, 42000);
    assert.equal(loadState().couriers.find((c) => c.id === 'cou-2')?.cashLimitXof, 42000);

    const invalid = await fetch(`${base}/couriers/cou-2/cash-limit`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cashLimitXof: -5 }),
    });
    assert.equal(invalid.status, 400);
  });
});
