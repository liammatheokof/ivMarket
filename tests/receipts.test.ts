import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  RECEIPT_CHAIN_GENESIS,
  computeReceiptHash,
  issueReceipt,
  maskPhone,
  nextReceiptNumber,
  publicReceiptView,
  renderReceiptHtml,
  verifyReceipt,
  voidReceipt,
} from '../server/lib/receipts.ts';
import { qrSvg } from '../server/lib/qr.ts';
import { collectCashAtDelivery } from '../server/lib/deliveryCollection.ts';
import { receiptsPublicRouter, receiptsRouter } from '../server/routes/receipts.ts';
import { loadState, withTransaction } from '../server/store.ts';
import type { DatabaseState, Order, SupplierSubOrder } from '../shared/types.ts';

/**
 * Chantier C4 — reçu client numéroté, vérifiable et immuable.
 *
 * Ce qui est vérifié ici : la numérotation légale, l'unicité par encaissement,
 * la chaîne d'empreintes (toute réécriture casse la suite), l'annulation sans
 * suppression, la vue publique masquée et le rendu imprimable.
 */

const STORE_FILE = path.join(process.cwd(), 'data/store.json');
const storedBefore = fs.existsSync(STORE_FILE) ? fs.readFileSync(STORE_FILE, 'utf8') : null;
const NOW = '2026-12-24T12:00:00.000Z';

function orderFixture(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord-c4',
    reference: 'CMD-2026-901',
    customerName: 'Aya Koffi',
    customerPhone: '+225 07 11 22 33 44',
    commune: 'Cocody',
    addressLandmark: 'Riviera 2',
    items: [
      {
        id: 'it-1',
        productId: 'prd-1',
        variantLabel: '30 ml',
        productNameSnapshot: 'Sérum Vitamine C',
        skuSnapshot: 'SKU-1',
        unitPublicPriceXof: 20000,
        quantity: 1,
        lineTotalXof: 20000,
      },
    ],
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
    id: 'sub-c4',
    reference: 'SUB-C4-1',
    orderId: 'ord-c4',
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

function stateFixture(overrides: Partial<DatabaseState> = {}): DatabaseState {
  const base = {
    categories: [],
    brands: [],
    suppliers: [{ id: 'sup-1', businessName: 'Éts Kouamé', status: 'ACTIVE' }],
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
        cashLimitXof: 500000,
        floatXof: 5000,
      },
    ],
    orders: [orderFixture()],
    subOrders: [subFixture()],
    payments: [
      {
        id: 'pay-c4',
        orderId: 'ord-c4',
        orderReference: 'CMD-2026-901',
        method: 'COD',
        expectedAmountXof: 22000,
        collectedAmountXof: 0,
        paymentFeeXof: 0,
        varianceXof: -22000,
        courierId: 'cou-1',
        receivedBy: null,
        reference: 'COD-901',
        status: 'PENDING',
        collectedAt: null,
        remittedAt: null,
        verifiedBy: null,
        note: '',
        createdAt: '2026-12-24T08:00:00.000Z',
      },
    ],
    cashMovements: [],
    cashClosings: [],
    bankDeposits: [],
    receipts: [],
    settlements: [],
    expenses: [],
    refunds: [],
    reconciliations: [],
    webhookEvents: [],
    ledger: [],
    communications: [],
    auditLogs: [],
    settings: {
      platformName: 'BabiSource',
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

function issue(state: DatabaseState, overrides: Partial<Parameters<typeof issueReceipt>[1]> = {}) {
  return issueReceipt(state, {
    orderId: 'ord-c4',
    paymentId: 'pay-c4',
    courierId: 'cou-1',
    receivedBy: 'Souleymane Cissé',
    amountPaidXof: 22000,
    changeGivenXof: 0,
    actor: 'Souleymane Cissé',
    now: NOW,
    ...overrides,
  });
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
// 1. Numérotation
// ---------------------------------------------------------------------------

test('C4 · numérotation séquentielle par exercice', () => {
  const state = stateFixture();
  assert.deepEqual(nextReceiptNumber(state, NOW), { number: 'REC-2026-000001', sequence: 1 });

  issue(state);
  assert.equal(state.receipts[0].number, 'REC-2026-000001');

  state.payments.push({
    ...state.payments[0],
    id: 'pay-c4-b',
    reference: 'COD-902',
    orderId: 'ord-c4-b',
  });
  state.orders.push(orderFixture({ id: 'ord-c4-b', reference: 'CMD-2026-902' }));

  const second = issue(state, { orderId: 'ord-c4-b', paymentId: 'pay-c4-b' });
  assert.equal(second.receipt.number, 'REC-2026-000002');
  assert.equal(second.receipt.sequence, 2);

  // Nouvel exercice : la numérotation repart à 1.
  const nextYear = nextReceiptNumber(state, '2027-01-02T09:00:00.000Z');
  assert.equal(nextYear.number, 'REC-2027-000001');
});

test('C4 · un encaissement ne produit jamais deux reçus', () => {
  const state = stateFixture();
  const first = issue(state);
  assert.equal(first.created, true);

  const again = issue(state, { amountPaidXof: 99999 });
  assert.equal(again.created, false, 'le reçu existant est renvoyé tel quel');
  assert.equal(again.receipt.amountPaidXof, 22000);
  assert.equal(state.receipts.length, 1);
});

// ---------------------------------------------------------------------------
// 2. Chaîne d'empreintes
// ---------------------------------------------------------------------------

test('C4 · chaîne d’empreintes : chaque reçu scelle le précédent', () => {
  const state = stateFixture();
  state.orders.push(orderFixture({ id: 'ord-c4-b', reference: 'CMD-2026-902' }));

  const first = issue(state).receipt;
  assert.equal(first.previousHash, RECEIPT_CHAIN_GENESIS);
  assert.equal(first.hash, computeReceiptHash(first));
  assert.equal(first.verificationCode, `${first.hash.slice(0, 4)}${first.hash.slice(-4)}`.toUpperCase());

  const second = issue(state, { orderId: 'ord-c4-b', paymentId: 'pay-c4-b', now: '2026-12-24T13:00:00.000Z' }).receipt;
  assert.equal(second.previousHash, first.hash);

  assert.equal(verifyReceipt(state, first.number).valid, true);
  assert.equal(verifyReceipt(state, second.number).chainValid, true);
  // Le code court suffit à retrouver le reçu (vérification par téléphone).
  assert.equal(verifyReceipt(state, second.verificationCode).receipt?.number, second.number);
});

test('C4 · toute réécriture d’un reçu casse la chaîne', () => {
  const state = stateFixture();
  state.orders.push(orderFixture({ id: 'ord-c4-b', reference: 'CMD-2026-902' }));
  const first = issue(state).receipt;
  issue(state, { orderId: 'ord-c4-b', paymentId: 'pay-c4-b' });

  first.amountPaidXof = 5000; // falsification
  const verification = verifyReceipt(state, first.number);
  assert.equal(verification.hashIntact, false);
  assert.equal(verification.chainValid, false);
  assert.equal(verification.valid, false);
  assert.match(verification.reason, /Chaîne rompue au reçu REC-2026-000001/);
});

test('C4 · reçu inconnu : vérification négative explicite', () => {
  const state = stateFixture();
  const verification = verifyReceipt(state, 'REC-2026-999999');
  assert.equal(verification.receipt, null);
  assert.equal(verification.valid, false);
  assert.match(verification.reason, /introuvable/i);
});

// ---------------------------------------------------------------------------
// 3. Annulation et vue publique
// ---------------------------------------------------------------------------

test('C4 · annulation motivée sans suppression', () => {
  const state = stateFixture();
  const receipt = issue(state).receipt;

  errCode(
    () => voidReceipt(state, receipt.number, { reason: 'non', actor: 'Fatima B.', now: NOW }),
    400,
    /Motif/
  );

  const voided = voidReceipt(state, receipt.number, {
    reason: 'Erreur de montant, remboursement intégral',
    actor: 'Fatima B.',
    now: NOW,
  });
  assert.equal(voided.status, 'VOID');
  assert.equal(voided.voidReason, 'Erreur de montant, remboursement intégral');
  assert.equal(state.receipts.length, 1, 'le reçu reste dans le journal');

  const verification = verifyReceipt(state, receipt.number);
  assert.equal(verification.valid, false);
  assert.equal(verification.hashIntact, true, 'l’empreinte est intacte : seule l’annulation change');
  assert.match(verification.reason, /annulé/);

  errCode(
    () => voidReceipt(state, receipt.number, { reason: 'Encore annulé', actor: 'Fatima B.', now: NOW }),
    409,
    /déjà annulé/
  );
});

test('C4 · la vue publique masque le téléphone du client', () => {
  const state = stateFixture();
  const receipt = issue(state).receipt;
  const view = publicReceiptView(state, receipt.number);
  assert.ok(view);
  assert.equal(view?.valid, true);
  assert.equal(view?.amountPaidXof, 22000);
  assert.match(String(view?.customerPhone), /^\+225 07 \*\* \*\* 44$/);
  assert.equal(view?.customerPhone, maskPhone('+225 07 11 22 33 44'));
  assert.equal(view?.merchantName, 'BabiSource');
  assert.equal(publicReceiptView(state, 'REC-2026-000404'), null);

  assert.equal(maskPhone('+225 07 11 22 33 44'), '+225 07 ** ** 44');
  assert.equal(maskPhone('+2250711223344'), '+225 07 ** ** 44', 'sans espaces');
});

// ---------------------------------------------------------------------------
// 4. Rendu imprimable
// ---------------------------------------------------------------------------

test('C4 · rendu HTML 58 mm avec QR, mentions et échappement', () => {
  const state = stateFixture({
    orders: [orderFixture({ customerName: 'Aya <Koffi> & "Cie"' })],
  });
  const receipt = issue(state).receipt;
  const view = publicReceiptView(state, receipt.number)!;
  const html = renderReceiptHtml({
    receipt,
    publicView: view,
    qrSvg: qrSvg('http://localhost:3000/api/v1/public/receipts/REC-2026-000001'),
    verificationUrl: 'http://localhost:3000/api/v1/public/receipts/REC-2026-000001',
    printUrl: 'http://localhost:3000/api/v1/public/receipts/REC-2026-000001/print',
  });

  assert.match(html, /width: 58mm/, 'largeur ticket thermique');
  assert.match(html, /@page \{ size: 58mm auto/);
  assert.match(html, /REC-2026-000001/);
  assert.match(html, /22[\s\u202f\u00a0]000 FCFA/, 'montant total et encaissé');
  assert.match(html, /Sérum Vitamine C/);
  assert.match(html, /<svg[^>]+aria-label="QR de vérification du reçu"/);
  assert.match(html, /Aya &lt;Koffi&gt; &amp; &quot;Cie&quot;/, 'contenu échappé');
  assert.doesNotMatch(html, /<Koffi>/, 'aucune injection HTML');
  assert.match(html, new RegExp(receipt.verificationCode));
});

test('C4 · QR : SVG autonome, sans dépendance réseau', () => {
  const svg = qrSvg('https://exemple.ci/r/REC-2026-000001');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /<rect/);
  assert.match(svg, /fill="#111827"/);
  assert.doesNotMatch(svg, /<image|https?:\/\/exemple\.ci\/.*\.png/);
});

// ---------------------------------------------------------------------------
// 5. Parcours HTTP complet
// ---------------------------------------------------------------------------

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use((req, _res, next) => {
    // Le routeur public ignore l'authentification ; le routeur staff l'exige.
    if (req.path.startsWith('/public/')) {
      next();
      return;
    }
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
  app.use('/api/v1/public/receipts', receiptsPublicRouter);
  app.use('/api/v1/receipts', receiptsRouter);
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

test('C4 · parcours HTTP : livraison → reçu → vérification publique → annulation', async () => {
  await withTransaction((state) => {
    const fixture = stateFixture();
    state.couriers = fixture.couriers;
    state.orders = fixture.orders;
    state.subOrders = fixture.subOrders;
    state.payments = fixture.payments;
    state.receipts = [];
    state.cashMovements = [];
    state.cashClosings = [];

    // Encaissement à la livraison : c'est lui qui émet le reçu.
    const collection = collectCashAtDelivery(state, {
      sub: state.subOrders[0],
      courierId: 'cou-1',
      courierName: 'Souleymane Cissé',
      cashReceivedXof: 25000,
      changeGivenXof: 3000,
      cashRefused: false,
      refusalReason: '',
      actor: 'Souleymane Cissé',
      now: NOW,
    });
    assert.match(String(collection.receipt?.number), /^REC-2026-000001$/);
  });

  const receiptNumber = loadState().receipts[0].number;

  await withServer(async (base) => {
    const publicView = await fetch(`${base}/public/receipts/${receiptNumber}`);
    assert.equal(publicView.status, 200);
    const body = (await publicView.json()) as { amountPaidXof: number; valid: boolean; customerPhone: string };
    assert.equal(body.amountPaidXof, 22000);
    assert.equal(body.valid, true);
    assert.match(body.customerPhone, /\*\*/);

    const print = await fetch(`${base}/public/receipts/${receiptNumber}/print`);
    assert.equal(print.status, 200);
    assert.match(String(print.headers.get('content-type')), /text\/html/);
    assert.match(await print.text(), /width: 58mm/);

    const unknown = await fetch(`${base}/public/receipts/REC-2026-000999`);
    assert.equal(unknown.status, 404);

    const list = await fetch(`${base}/receipts?date=2026-12-24`);
    assert.equal(list.status, 200);
    const listBody = (await list.json()) as {
      count: number;
      totals: { issued: number; amountXof: number };
      receipts: Array<{ number: string; printUrl: string }>;
    };
    assert.equal(listBody.count, 1);
    assert.equal(listBody.totals.issued, 1);
    assert.equal(listBody.totals.amountXof, 22000);
    assert.match(listBody.receipts[0].printUrl, /\/print$/);

    const verify = await fetch(`${base}/receipts/${receiptNumber}/verify`);
    assert.equal(verify.status, 200);
    assert.equal(((await verify.json()) as { valid: boolean }).valid, true);

    const voided = await fetch(`${base}/receipts/${receiptNumber}/void`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Client remboursé après litige' }),
    });
    assert.equal(voided.status, 200);
    assert.equal(((await voided.json()) as { status: string }).status, 'VOID');

    const afterVoid = await fetch(`${base}/public/receipts/${receiptNumber}`);
    const afterBody = (await afterVoid.json()) as { valid: boolean; status: string; reason: string };
    assert.equal(afterBody.valid, false);
    assert.equal(afterBody.status, 'VOID');
    assert.match(afterBody.reason, /annulé/);
  });
});

test('C4 · émission de rattrapage idempotente via HTTP', async () => {
  await withTransaction((state) => {
    const fixture = stateFixture();
    state.orders = fixture.orders;
    state.subOrders = fixture.subOrders;
    state.payments = [
      { ...fixture.payments[0], collectedAmountXof: 22000, status: 'COLLECTED', receivedBy: 'Souleymane Cissé' },
    ];
    state.receipts = [];
  });

  await withServer(async (base) => {
    const first = await fetch(`${base}/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: 'ord-c4' }),
    });
    assert.equal(first.status, 201);
    const firstBody = (await first.json()) as { receipt: { number: string }; created: boolean };
    assert.equal(firstBody.created, true);
    assert.match(firstBody.receipt.number, /^REC-\d{4}-\d{6}$/);

    const again = await fetch(`${base}/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: 'ord-c4' }),
    });
    assert.equal(again.status, 200);
    assert.equal(((await again.json()) as { created: boolean }).created, false);
  });

});

test('C4 · aucun reçu sans encaissement', async () => {
  await withTransaction((state) => {
    const fixture = stateFixture();
    state.orders = fixture.orders;
    state.payments = fixture.payments; // collectedAmountXof = 0
    state.receipts = [];
  });

  await withServer(async (base) => {
    const res = await fetch(`${base}/receipts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId: 'ord-c4' }),
    });
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /Aucun encaissement/);
  });
});
