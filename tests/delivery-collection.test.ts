import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { portalsRouter } from '../server/routes/portals.ts';
import {
  cashDueOnDelivery,
  collectCashAtDelivery,
  orderCashRemainingXof,
} from '../server/lib/deliveryCollection.ts';
import { courierBalanceXof } from '../server/lib/cashRegister.ts';
import { loadState, withTransaction } from '../server/store.ts';
import type { DatabaseState, Order, SupplierSubOrder } from '../shared/types.ts';

/**
 * Chantier C2 — encaissement des espèces au moment de la livraison.
 *
 * Le livreur déclare le cash reçu pendant qu'il confirme la livraison : la
 * plateforme met à jour l'encaissement, le grand livre de caisse et le journal
 * financier dans la même transaction.
 */

const STORE_FILE = path.join(process.cwd(), 'data/store.json');
const storedBefore = fs.existsSync(STORE_FILE) ? fs.readFileSync(STORE_FILE, 'utf8') : null;

function orderFixture(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-c2',
    reference: 'CMD-2026-777',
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
    ...overrides,
  } as unknown as Order;
}

function subFixture(overrides: Partial<SupplierSubOrder> = {}): SupplierSubOrder {
  return {
    id: 'sub-c2',
    reference: 'SUB-C2-1',
    orderId: 'ord-c2',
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
    ...overrides,
  } as unknown as SupplierSubOrder;
}

function stateFixture(): DatabaseState {
  return {
    categories: [],
    brands: [],
    suppliers: [{ id: 'sup-1', businessName: 'Éts Kouamé' }],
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
        cashLimitXof: 5000,
      },
    ],
    orders: [orderFixture()],
    subOrders: [subFixture()],
    payments: [
      {
        id: 'pay-c2',
        orderId: 'ord-c2',
        orderReference: 'CMD-2026-777',
        method: 'COD',
        expectedAmountXof: 22000,
        collectedAmountXof: 0,
        paymentFeeXof: 0,
        varianceXof: -22000,
        courierId: 'cou-1',
        receivedBy: null,
        reference: 'COD-777',
        status: 'PENDING',
        collectedAt: null,
        remittedAt: null,
        verifiedBy: null,
        note: 'Paiement espèces attendu à la livraison.',
        createdAt: '2026-12-24T08:00:00.000Z',
      },
    ],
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
      activeDemoRole: 'COURIER',
    },
  } as unknown as DatabaseState;
}

function collect(state: DatabaseState, patch: Partial<Parameters<typeof collectCashAtDelivery>[1]> = {}) {
  return collectCashAtDelivery(state, {
    sub: state.subOrders[0],
    courierId: 'cou-1',
    courierName: 'Souleymane Cissé',
    cashReceivedXof: 22000,
    changeGivenXof: 0,
    cashRefused: false,
    refusalReason: '',
    actor: 'Souleymane Cissé',
    now: '2026-12-24T12:00:00.000Z',
    ...patch,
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
// 1. Détermination du montant dû
// ---------------------------------------------------------------------------

test('C2 · le cash est dû à la livraison qui solde la commande', () => {
  const state = stateFixture();
  assert.equal(orderCashRemainingXof(state, state.orders[0]), 22000);
  assert.equal(cashDueOnDelivery(state, state.subOrders[0]), 22000, 'commande mono-colis');

  // Commande en deux colis : tant qu'un colis reste à livrer, personne n'encaisse.
  state.subOrders = [
    subFixture({ id: 'sub-c2-a', reference: 'SUB-C2-A' }),
    subFixture({ id: 'sub-c2-b', reference: 'SUB-C2-B', status: 'IN_TRANSIT' }),
  ];
  assert.equal(cashDueOnDelivery(state, state.subOrders[0]), 0, 'colis 1/2 : rien à encaisser');
  assert.equal(cashDueOnDelivery(state, state.subOrders[1]), 0, 'colis 2/2 : l’autre colis est encore en cours');

  // Le colis 1 est livré : le colis 2 devient la livraison qui solde la commande.
  state.subOrders[0].status = 'DELIVERED';
  assert.equal(cashDueOnDelivery(state, state.subOrders[1]), 22000);
  assert.equal(cashDueOnDelivery(state, state.subOrders[0]), 0, 'colis déjà livré : plus rien à encaisser');

  // Second colis annulé : l'encaissement revient au colis restant.
  state.subOrders[1].status = 'CANCELLED';
  state.subOrders[0].status = 'PICKED_UP';
  state.subOrders = [state.subOrders[0]];
  assert.equal(cashDueOnDelivery(state, state.subOrders[0]), 22000);
});

test('C2 · une commande déjà réglée ne réclame plus d’espèces', () => {
  const state = stateFixture();
  state.payments[0].collectedAmountXof = 22000;
  state.payments[0].status = 'COLLECTED';
  assert.equal(orderCashRemainingXof(state, state.orders[0]), 0);
  assert.equal(cashDueOnDelivery(state, state.subOrders[0]), 0);
});

// ---------------------------------------------------------------------------
// 2. Encaissement à la livraison
// ---------------------------------------------------------------------------

test('C2 · encaissement complet : CashCollection + mouvement + grand livre', () => {
  const state = stateFixture();
  const result = collect(state, { cashReceivedXof: 25000, changeGivenXof: 3000 });

  assert.equal(result.dueXof, 22000);
  assert.equal(result.netXof, 22000, 'le livreur ne garde que le net de la monnaie rendue');
  assert.equal(result.receipt?.amountXof, 22000);
  // C4 : le reçu porte son propre numéro légal ; `CASH-777` reste la référence
  // de l'encaissement au grand livre.
  assert.match(String(result.receipt?.number), /^REC-\d{4}-\d{6}$/);
  assert.equal(result.receipt?.paymentReference, 'CASH-777');
  assert.match(String(result.receipt?.verificationCode), /^[0-9A-F]{8}$/);
  assert.equal(state.receipts.length, 1, 'un reçu est archivé dans le journal');

  const payment = state.payments[0];
  assert.equal(payment.status, 'COLLECTED');
  assert.equal(payment.collectedAmountXof, 22000);
  assert.equal(payment.varianceXof, 0);
  assert.equal(payment.receivedBy, 'Souleymane Cissé', 'les espèces ont été reçues par le livreur');
  assert.equal(payment.courierId, 'cou-1');
  assert.equal(payment.remittedAt, null, 'encaisser n’est pas remettre');

  assert.equal(courierBalanceXof(state, 'cou-1'), 22000, 'le cash entre dans la caisse du livreur');
  assert.equal(
    state.ledger.filter((l) => l.entryType === 'CUSTOMER_PAYMENT').length,
    1,
    'un seul mouvement de trésorerie'
  );
  assert.equal(result.overLimit, true, '22 000 détenus pour un plafond de 5 000');
});

test('C2 · encaissement partiel refusé sans motif explicite', () => {
  const state = stateFixture();
  assert.throws(
    () => collect(state, { cashReceivedXof: 12000 }),
    (err: Error & { status?: number }) => {
      assert.equal(err.status, 400);
      assert.match(err.message, /Montant reçu insuffisant/);
      assert.match(err.message, /refus de paiement avec motif/i);
      return true;
    }
  );
  assert.equal(state.payments[0].status, 'PENDING', 'aucune écriture si l’encaissement est refusé');
  assert.equal(state.cashMovements.length, 0);
});

test('C2 · refus de paiement : livraison possible, encaissement non soldé', () => {
  const state = stateFixture();
  const result = collect(state, {
    cashReceivedXof: 0,
    changeGivenXof: 0,
    cashRefused: true,
    refusalReason: 'Client absent, remis à demain',
  });

  assert.equal(result.refused, true);
  assert.equal(result.shortfallXof, 22000);
  assert.equal(result.receipt, null);
  assert.equal(state.payments[0].status, 'PENDING');
  assert.equal(state.payments[0].collectedAmountXof, 0);
  assert.equal(state.cashMovements.length, 0, 'aucun mouvement de caisse sans espèces');
  assert.match(state.payments[0].note, /refus de paiement/i);
});

test('C2 · refus sans motif ou avec espèces est rejeté', () => {
  const state = stateFixture();
  assert.throws(
    () => collect(state, { cashReceivedXof: 0, cashRefused: true, refusalReason: '' }),
    /Motif du refus de paiement requis/
  );
  assert.throws(
    () => collect(state, { cashReceivedXof: 5000, cashRefused: true, refusalReason: 'Client injoignable' }),
    /ne peut pas être accompagné d’espèces reçues/
  );
});

test('C2 · monnaie rendue plafonnée au trop-perçu', () => {
  const state = stateFixture();
  assert.throws(
    () => collect(state, { cashReceivedXof: 22000, changeGivenXof: 2000 }),
    /Rendu de monnaie supérieur au trop-perçu/
  );
  const ok = collect(state, { cashReceivedXof: 22000, changeGivenXof: 0 });
  assert.equal(ok.netXof, 22000);
});

test('C2 · encaissement partiel autorisé par un ajustement de montant dû', () => {
  const state = stateFixture();
  state.orders[0].paymentMethod = 'COD';
  state.payments[0].expectedAmountXof = 10000; // commande réduite (SAV partiel)
  const result = collect(state, { cashReceivedXof: 10000 });
  assert.equal(result.netXof, 10000);
  assert.equal(state.payments[0].status, 'COLLECTED');
});

test('C2 · aucune espèce attendue sur une commande réglée', () => {
  const state = stateFixture();
  state.payments[0].collectedAmountXof = 22000;
  state.payments[0].status = 'COLLECTED';
  assert.throws(
    () => collect(state, { cashReceivedXof: 5000 }),
    /Aucune espèce n’est à encaisser sur cette livraison/
  );
  const zero = collect(state, { cashReceivedXof: 0 });
  assert.equal(zero.dueXof, 0);
  assert.equal(zero.receipt, null);
});

// ---------------------------------------------------------------------------
// 3. Route portail livreur : une seule action
// ---------------------------------------------------------------------------

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use((req, _res, next) => {
    (req as unknown as { auth: unknown }).auth = {
      userId: 'courier-1',
      email: 'cou-1@babisource.ci',
      displayName: 'Souleymane Cissé',
      role: 'COURIER',
      effectiveRole: 'COURIER',
      courierId: 'cou-1',
      authSource: 'local_admin',
    };
    next();
  });
  app.use('/api/v1/portals', portalsRouter);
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

async function seedDeliveryState(): Promise<void> {
  await withTransaction((state) => {
    const fixture = stateFixture();
    state.orders = fixture.orders;
    state.subOrders = fixture.subOrders;
    state.payments = fixture.payments;
    state.cashMovements = [];
    state.ledger = [];
    state.auditLogs = [];
    const courier = state.couriers.find((c) => c.id === 'cou-1');
    if (courier) courier.cashLimitXof = 5000;
  });
}

test('C2 · POST /courier/suborders/:id/deliver encaisse et renvoie le reçu', async () => {
  await seedDeliveryState();

  await withServer(async (base) => {
    const res = await fetch(`${base}/portals/courier/suborders/sub-c2/deliver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipientName: 'Aya Koffi',
        confirmationCode: '4821',
        cashReceivedXof: 25000,
        changeGivenXof: 3000,
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      status: string;
      cash: { netXof: number; paymentStatus: string; overLimit: boolean };
      receipt: { number: string; amountXof: number } | null;
    };
    assert.equal(body.status, 'DELIVERED');
    assert.equal(body.cash.netXof, 22000);
    assert.equal(body.cash.paymentStatus, 'COLLECTED');
    assert.equal(body.receipt?.amountXof, 22000);

    const state = loadState();
    const payment = state.payments.find((p) => p.id === 'pay-c2');
    assert.equal(payment?.status, 'COLLECTED');
    assert.equal(payment?.receivedBy, 'Souleymane Cissé');
    assert.equal(courierBalanceXof(state, 'cou-1'), 22000);
  });
});

test('C2 · POST deliver refuse une livraison COD sans déclaration d’espèces', async () => {
  await seedDeliveryState();
  await withServer(async (base) => {
    const res = await fetch(`${base}/portals/courier/suborders/sub-c2/deliver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipientName: 'Aya Koffi', confirmationCode: '4821' }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: string };
    assert.match(body.error, /Montant reçu insuffisant/);

    const state = loadState();
    assert.equal(state.subOrders[0].status, 'PICKED_UP', 'la course reste ouverte');
    assert.equal(state.payments[0].status, 'PENDING', 'rien n’est encaissé');
  });
});
