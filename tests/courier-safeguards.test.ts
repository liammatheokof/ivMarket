import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { cashRouter } from '../server/routes/cash.ts';
import { ordersRouter } from '../server/routes/orders.ts';
import {
  applyRemittance,
  assertCourierCanTakeCash,
  computeCashRegister,
  courierCashCapacity,
  courierBalanceXof,
  courierFloatXof,
  migrateCourierSafeguards,
  syncCourierSuspension,
  upsertCollectMovement,
} from '../server/lib/cashRegister.ts';
import { collectCashAtDelivery } from '../server/lib/deliveryCollection.ts';
import { loadState, withTransaction } from '../server/store.ts';
import type {
  CashCollection,
  Courier,
  DatabaseState,
  Order,
  SupplierSubOrder,
} from '../shared/types.ts';

/**
 * Chantier C1-bis — garde-fous de caisse livreur.
 *
 * Trois verrous :
 *  1. fonds de caisse (`floatXof`) : monnaie confiée, hors recette et hors solde ;
 *  2. capacité restante = plafond − recette détenue ; une course qui ferait
 *     dépasser le plafond ne peut pas être affectée ;
 *  3. suspension : automatique au dépassement (levée par la remise), ou manuelle
 *     (levée explicitement, et seulement si la caisse est revenue sous le plafond).
 */

const STORE_FILE = path.join(process.cwd(), 'data/store.json');
const storedBefore = fs.existsSync(STORE_FILE) ? fs.readFileSync(STORE_FILE, 'utf8') : null;

function courierFixture(overrides: Partial<Courier> = {}): Courier {
  return {
    id: 'cou-1',
    name: 'Souleymane Cissé',
    phone: '+225 07 11 45 92 01',
    vehicle: 'MOTO',
    communes: ['Cocody'],
    isActive: true,
    notes: '',
    cashLimitXof: 15000,
    floatXof: 5000,
    ...overrides,
  } as Courier;
}

function paymentFixture(overrides: Partial<CashCollection> = {}): CashCollection {
  return {
    id: 'pay-c1b',
    orderId: 'ord-c1b',
    orderReference: 'CMD-2026-601',
    method: 'COD',
    expectedAmountXof: 12000,
    collectedAmountXof: 12000,
    paymentFeeXof: 0,
    varianceXof: 0,
    courierId: 'cou-1',
    receivedBy: 'Souleymane Cissé',
    reference: 'CASH-601',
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
    suppliers: [{ id: 'sup-1', businessName: 'Éts Kouamé', status: 'ACTIVE' }],
    products: [],
    offers: [],
    inventoryEvents: [],
    deliveryZones: [
      {
        id: 'zone-cocody',
        commune: 'Cocody',
        customerFeeXof: 2000,
        courierCostXof: 1000,
        estimatedDelayHours: 24,
        isActive: true,
        zoneLabel: 'Cocody',
      },
    ],
    couriers: [
      courierFixture(),
      courierFixture({ id: 'cou-2', name: 'Kévin Assi', cashLimitXof: 100000 }),
    ],
    orders: [],
    subOrders: [],
    payments: [],
    cashMovements: [],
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
  return { ...base, ...overrides };
}

/** Pose une recette détenue en passant par le vrai chemin (mouvement COLLECT). */
function holdCash(state: DatabaseState, amountXof: number, paymentId = 'pay-held'): void {
  const payment = paymentFixture({ id: paymentId, collectedAmountXof: amountXof, expectedAmountXof: amountXof });
  state.payments.push(payment);
  upsertCollectMovement(state, payment, 'Souleymane Cissé', '2026-12-24T09:00:00.000Z');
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
// 1. Fonds de caisse et capacité
// ---------------------------------------------------------------------------

test('C1-bis · le fonds de caisse ne compte pas comme recette à remettre', () => {
  const state = stateFixture();
  holdCash(state, 12000);

  const capacity = courierCashCapacity(state, 'cou-1');
  assert.equal(capacity.balanceXof, 12000, 'seule la recette est à remettre');
  assert.equal(capacity.floatXof, 5000);
  assert.equal(capacity.cashInHandsXof, 17000, 'en poche : recette + monnaie');
  assert.equal(capacity.cashLimitXof, 15000);
  assert.equal(capacity.capacityXof, 3000, 'capacité restante = plafond − recette');

  const position = computeCashRegister(state).couriers.find((c) => c.courierId === 'cou-1');
  assert.equal(position?.floatXof, 5000);
  assert.equal(position?.cashInHandsXof, 17000);
  assert.equal(position?.capacityXof, 3000);
  assert.equal(position?.isSuspended, false);
});

test('C1-bis · fonds de caisse par défaut et plafond illimité', () => {
  assert.equal(courierFloatXof({ id: 'x' } as Courier), 5000, 'défaut quand le champ est absent');
  assert.equal(courierFloatXof({ id: 'x', floatXof: 0 } as Courier), 0, 'zéro explicite respecté');

  const state = stateFixture({
    couriers: [courierFixture({ cashLimitXof: 0, floatXof: 0 })],
  });
  holdCash(state, 500_000);
  const capacity = courierCashCapacity(state, 'cou-1');
  assert.equal(capacity.cashLimitXof, 0);
  assert.equal(capacity.capacityXof, Number.POSITIVE_INFINITY, 'plafond 0 = illimité');
  assert.doesNotThrow(() => assertCourierCanTakeCash(state, 'cou-1', 1_000_000));
});

// ---------------------------------------------------------------------------
// 2. Affectation d'une course
// ---------------------------------------------------------------------------

test('C1-bis · une course qui ferait dépasser le plafond est refusée', () => {
  const state = stateFixture();
  holdCash(state, 12000);

  assert.doesNotThrow(() => assertCourierCanTakeCash(state, 'cou-1', 3000), '3 000 = capacité exacte');
  errCode(
    () => assertCourierCanTakeCash(state, 'cou-1', 5000),
    409,
    /détient déjà 12000 FCFA pour un plafond de 15000 FCFA \(capacité restante 3000 FCFA\)/
  );
});

test('C1-bis · un livreur inactif ou inconnu ne prend aucune course', () => {
  const state = stateFixture({ couriers: [courierFixture({ isActive: false })] });
  errCode(() => assertCourierCanTakeCash(state, 'cou-1', 5000), 400, /inactif/);
  errCode(() => assertCourierCanTakeCash(state, 'cou-999', 5000), 404, /introuvable/);
});

// ---------------------------------------------------------------------------
// 3. Suspension automatique au dépassement
// ---------------------------------------------------------------------------

function deliveryState(): DatabaseState {
  const order = {
    id: 'ord-c1b',
    reference: 'CMD-2026-601',
    customerName: 'Aya Koffi',
    customerPhone: '+225 07 00 00 01',
    commune: 'Cocody',
    addressLandmark: 'Riviera 2',
    items: [],
    subtotalXof: 20000,
    deliveryFeeChargedXof: 2000,
    discountXof: 0,
    totalCustomerXof: 22000,
    paymentMethod: 'COD',
    overallStatus: 'IN_TRANSIT',
    createdAt: '2026-12-24T08:00:00.000Z',
  } as unknown as Order;

  const sub = {
    id: 'sub-c1b',
    reference: 'SUB-C1B-1',
    orderId: 'ord-c1b',
    orderItemId: 'it-1',
    productId: 'prd-1',
    productNameSnapshot: 'Sérum Vitamine C',
    variantLabel: '30 ml',
    quantity: 1,
    unitPublicPriceXof: 20000,
    unitPurchasePriceSnapshotXof: 12000,
    supplierTotalCostXof: 12000,
    assignedSupplierId: 'sup-1',
    assignedOfferId: 'off-1',
    stockReserved: false,
    status: 'PICKED_UP',
    rejectionReason: null,
    rejectedSupplierIds: [],
    courierId: 'cou-1',
    pickupFeeAllocatedXof: 1000,
    deliveryConfirmationCode: '4821',
    deliveredAt: null,
    settlementId: null,
    history: [],
    createdAt: '2026-12-24T08:00:00.000Z',
    updatedAt: '2026-12-24T08:00:00.000Z',
  } as unknown as SupplierSubOrder;

  return stateFixture({
    couriers: [courierFixture({ cashLimitXof: 5000 })],
    orders: [order],
    subOrders: [sub],
    payments: [
      paymentFixture({
        id: 'pay-c1b',
        expectedAmountXof: 22000,
        collectedAmountXof: 0,
        status: 'PENDING',
        receivedBy: null,
        collectedAt: null,
        varianceXof: -22000,
      }),
    ],
  });
}

test('C1-bis · dépasser le plafond suspend le livreur automatiquement', () => {
  const state = deliveryState();

  const result = collectCashAtDelivery(state, {
    sub: state.subOrders[0],
    courierId: 'cou-1',
    courierName: 'Souleymane Cissé',
    cashReceivedXof: 22000,
    changeGivenXof: 0,
    cashRefused: false,
    refusalReason: '',
    actor: 'Souleymane Cissé',
    now: '2026-12-24T12:00:00.000Z',
  });

  assert.equal(result.overLimit, true);
  assert.equal(result.courierSuspended, true);
  const courier = state.couriers[0];
  assert.ok(courier.suspendedAt, 'suspension posée');
  assert.equal(courier.suspensionMode, 'AUTO_LIMIT');
  assert.match(String(courier.suspensionReason), /Plafond de caisse dépassé : 22000 FCFA.*5000 FCFA/);

  errCode(
    () => assertCourierCanTakeCash(state, 'cou-1', 5000),
    409,
    /suspendu/
  );
  // Une livraison déjà payée reste possible : la suspension est une mesure de caisse.
  assert.doesNotThrow(() => assertCourierCanTakeCash(state, 'cou-1', 0));
});

test('C1-bis · une remise qui repasse sous le plafond lève la suspension automatique', () => {
  const state = deliveryState();
  collectCashAtDelivery(state, {
    sub: state.subOrders[0],
    courierId: 'cou-1',
    courierName: 'Souleymane Cissé',
    cashReceivedXof: 22000,
    changeGivenXof: 0,
    cashRefused: false,
    refusalReason: '',
    actor: 'Souleymane Cissé',
    now: '2026-12-24T12:00:00.000Z',
  });

  const allocation = applyRemittance(state, {
    courierId: 'cou-1',
    amountXof: 22000,
    reference: 'BORD-C1B-1',
    note: 'Remise du soir',
    actor: 'Fatima B.',
    now: '2026-12-24T18:00:00.000Z',
  });
  assert.equal(allocation.balanceAfterXof, 0);
  assert.equal(allocation.suspensionLifted, true);
  assert.equal(state.couriers[0].suspendedAt, null);
  assert.equal(state.couriers[0].suspensionMode, null);
  assert.doesNotThrow(() => assertCourierCanTakeCash(state, 'cou-1', 5000), 'capacité restaurée');
});

test('C1-bis · une suspension manuelle n’est pas levée par une remise', () => {
  const state = stateFixture();
  holdCash(state, 8000);
  const courier = state.couriers[0];
  courier.suspendedAt = '2026-12-24T10:00:00.000Z';
  courier.suspensionMode = 'MANUAL';
  courier.suspensionReason = 'Deux écarts de caisse en une semaine';

  const allocation = applyRemittance(state, {
    courierId: 'cou-1',
    amountXof: 8000,
    reference: 'BORD-C1B-2',
    note: '',
    actor: 'Fatima B.',
    now: '2026-12-24T18:00:00.000Z',
  });
  assert.equal(allocation.suspensionLifted, false);
  assert.ok(courier.suspendedAt, 'la sanction humaine tient');
  assert.equal(courier.suspensionMode, 'MANUAL');

  errCode(() => assertCourierCanTakeCash(state, 'cou-1', 5000), 409, /Deux écarts/);
});

test('C1-bis · syncCourierSuspension est idempotent et ne touche pas un livreur sain', () => {
  const state = stateFixture();
  holdCash(state, 1000);
  const result = syncCourierSuspension(state, 'cou-1', {
    actor: 'Fatima B.',
    now: '2026-12-24T18:00:00.000Z',
  });
  assert.equal(result.suspended, false);
  assert.equal(result.lifted, false);
  assert.equal(state.couriers[0].suspendedAt, undefined);
  assert.equal(courierBalanceXof(state, 'cou-1'), 1000);
});

// ---------------------------------------------------------------------------
// 4. Routes HTTP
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

async function withOrdersServer<T>(fn: (base: string) => Promise<T>): Promise<T> {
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
  app.use('/api/v1', ordersRouter);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  try {
    return await fn(`http://127.0.0.1:${port}/api/v1`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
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

test('C1-bis · routes suspension / réactivation / plafond + fonds de caisse', async () => {
  await withTransaction((state) => {
    const fixture = stateFixture();
    state.couriers = fixture.couriers;
    state.payments = [];
    state.cashMovements = [];
    state.cashClosings = [];
    state.bankDeposits = [];
    holdCash(state, 16000, 'pay-c1b-route');
  });

  await withServer(async (base) => {
    // Le plafond est déjà dépassé → suspension automatique via ajustement refusé ?
    // Non : on pose un ajustement négatif qui ramène le solde sous le plafond.
    const suspended = await fetch(`${base}/couriers/cou-1/suspend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Espèces non remises depuis 48 h' }),
    });
    assert.equal(suspended.status, 201);
    const suspendedBody = (await suspended.json()) as { suspensionMode: string; suspensionReason: string };
    assert.equal(suspendedBody.suspensionMode, 'MANUAL');
    assert.match(suspendedBody.suspensionReason, /48 h/);

    const twice = await fetch(`${base}/couriers/cou-1/suspend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Encore suspendu' }),
    });
    assert.equal(twice.status, 409);

    // Solde 16 000 > plafond 15 000 : la réactivation est refusée.
    const blockedResume = await fetch(`${base}/couriers/cou-1/resume`, { method: 'POST' });
    assert.equal(blockedResume.status, 400);
    assert.match(
      ((await blockedResume.json()) as { error: string }).error,
      /remise de caisse est requise/
    );

    // Remise partielle ramenant sous le plafond, puis réactivation.
    const remit = await fetch(`${base}/cash/remittances`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courierId: 'cou-1', amountXof: 16000, reference: 'BORD-C1B-HTTP' }),
    });
    assert.equal(remit.status, 201);

    const resumed = await fetch(`${base}/couriers/cou-1/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: 'Remise effectuée' }),
    });
    assert.equal(resumed.status, 200);
    assert.equal(((await resumed.json()) as { suspendedAt: null }).suspendedAt, null);

    // Plafond + fonds de caisse modifiables ensemble.
    const limit = await fetch(`${base}/couriers/cou-1/cash-limit`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cashLimitXof: 25000, floatXof: 7500 }),
    });
    assert.equal(limit.status, 200);
    const position = computeCashRegister(loadState()).couriers.find((c) => c.courierId === 'cou-1');
    assert.equal(position?.cashLimitXof, 25000);
    assert.equal(position?.floatXof, 7500);
    assert.equal(position?.cashInHandsXof, 7500, 'caisse vide : il ne reste que le fonds');
  });
});

test('C1-bis · la transition refuse un livreur sans capacité pour la course', async () => {
  await withTransaction((state) => {
    const fixture = deliveryState();
    state.couriers = [
      ...fixture.couriers,
      courierFixture({ id: 'cou-2', name: 'Kévin Assi', cashLimitXof: 100000, isActive: false }),
    ];
    state.orders = fixture.orders;
    state.subOrders = fixture.subOrders;
    state.payments = [paymentFixture({ expectedAmountXof: 20000, collectedAmountXof: 0, status: 'PENDING', receivedBy: null, collectedAt: null })];
    state.cashMovements = [];
    state.cashClosings = [];
    state.bankDeposits = [];
    // Le livreur détient déjà 4 000 FCFA pour un plafond de 5 000 : la course
    // de 20 000 FCFA ne rentre pas.
    holdCash(state, 4000, 'pay-held-c1b');
    state.subOrders[0].status = 'READY_FOR_PICKUP';
    state.subOrders[0].courierId = null;
  });

  await withOrdersServer(async (base) => {
    const res = await fetch(`${base}/suborders/${loadState().subOrders[0].id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toStatus: 'PICKED_UP', courierId: 'cou-1' }),
    });
    assert.equal(res.status, 409);
    assert.match(
      ((await res.json()) as { error: string }).error,
      /ne peut pas encaisser 20000 FCFA/
    );

    // Un livreur inactif est refusé aussi.
    await withTransaction((state) => {
      state.couriers.find((c) => c.id === 'cou-2')!.isActive = false;
    });
    const inactive = await fetch(`${base}/suborders/${loadState().subOrders[0].id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toStatus: 'PICKED_UP', courierId: 'cou-2' }),
    });
    assert.equal(inactive.status, 400);

    // Après remise et relèvement du plafond, l'affectation passe.
    await withTransaction((state) => {
      applyRemittance(state, {
        courierId: 'cou-1',
        amountXof: 4000,
        reference: 'BORD-C1B-3',
        note: '',
        actor: 'Fatima B.',
        now: new Date().toISOString(),
      });
      state.couriers.find((c) => c.id === 'cou-1')!.cashLimitXof = 25000;
    });
    const ok = await fetch(`${base}/suborders/${loadState().subOrders[0].id}/transition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toStatus: 'PICKED_UP', courierId: 'cou-1' }),
    });
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { courierId: string }).courierId, 'cou-1');
  });
});

test('C1-bis · migrateCourierSafeguards remet l’état de suspension en phase au chargement', () => {
  const state = stateFixture();
  holdCash(state, 20000); // plafond 15 000 → dépassement hérité d'avant la règle
  assert.equal(state.couriers[0].suspendedAt, undefined);

  const first = migrateCourierSafeguards(state, '2026-12-24T20:00:00.000Z');
  assert.equal(first.suspended, 1);
  assert.equal(state.couriers[0].suspensionMode, 'AUTO_LIMIT');

  const second = migrateCourierSafeguards(state, '2026-12-24T20:05:00.000Z');
  assert.equal(second.suspended, 0, 'idempotent : pas de nouvelle suspension');
  assert.equal(
    state.couriers[0].suspendedAt,
    '2026-12-24T20:00:00.000Z',
    'la date de suspension ne bouge pas'
  );

  // Sous le plafond : la reprise de données ne touche à rien.
  const clean = stateFixture();
  holdCash(clean, 1000);
  const result = migrateCourierSafeguards(clean);
  assert.deepEqual(result, { suspended: 0, lifted: 0 });
  assert.equal(clean.couriers[0].suspendedAt, undefined);
});
