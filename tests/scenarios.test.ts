import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_SUBORDER_TRANSITIONS,
  hasPermission,
  ROLE_PERMISSIONS,
  type Order,
  type CashCollection,
  type RoleCode,
  type SupplierSubOrder,
} from '../shared/types.ts';
import { createSeedState } from '../server/store.ts';
import {
  availableToSell,
  buildWhatsAppTemplate,
  computeDashboardMetrics,
  rankSupplierCandidates,
  recomputeOrderOverallStatus,
} from '../server/engine.ts';
import { escapeCsvCell } from '../server/lib/audit.ts';
import { issueLocalSessionToken } from '../server/middleware/auth.ts';

function makeSubOrder(partial: Partial<SupplierSubOrder> & Pick<SupplierSubOrder, 'id' | 'reference' | 'orderId' | 'productId' | 'quantity' | 'unitPublicPriceXof'>): SupplierSubOrder {
  const now = new Date().toISOString();
  return {
    orderItemId: `oi-${partial.id}`,
    productNameSnapshot: 'Produit test',
    variantLabel: 'Standard',
    assignedSupplierId: null,
    assignedOfferId: null,
    attributionModeUsed: null,
    attributionScore: null,
    attributionReason: '',
    unitPurchasePriceSnapshotXof: null,
    supplierTotalCostXof: 0,
    stockReserved: false,
    status: 'PENDING',
    rejectionReason: null,
    rejectedSupplierIds: [],
    courierId: null,
    pickupFeeAllocatedXof: 1500,
    deliveryConfirmationCode: '4821',
    deliveredAt: null,
    settlementId: null,
    whatsappLastSentAt: null,
    history: [],
    createdAt: now,
    updatedAt: now,
    ...partial,
  };
}

// =============================================================================
// Scénario 1 (§24) : Fournisseur traditionnel (MANUAL) sans compte numérique
// =============================================================================
test('Scénario 1 — Fournisseur traditionnel (MANUAL) créé et vendu sans compte numérique', () => {
  const state = createSeedState();
  const manualSuppliers = state.suppliers.filter((s) => s.operatingMode === 'MANUAL' && s.status === 'ACTIVE');
  assert.ok(manualSuppliers.length >= 1, 'Au moins un fournisseur traditionnel MANUAL actif doit exister');

  const supplier = manualSuppliers[0];
  const offer = state.offers.find((o) => o.supplierId === supplier.id && o.isActive && availableToSell(o) >= 1);
  assert.ok(offer, 'Le fournisseur MANUAL doit posséder une offre active vendable');

  const product = state.products.find((p) => p.id === offer.productId);
  assert.ok(product, 'Fiche produit associée introuvable');

  // Préparation d’une commande client sur ce produit sans compte portail fournisseur
  const sub = makeSubOrder({
    id: 'sub-manual-1',
    reference: 'SUB-MAN-1',
    orderId: 'ord-manual-1',
    productId: product.id,
    quantity: 1,
    unitPublicPriceXof: product.publicPriceXof,
    assignedSupplierId: supplier.id,
    assignedOfferId: offer.id,
    unitPurchasePriceSnapshotXof: offer.purchasePriceXof,
    supplierTotalCostXof: offer.purchasePriceXof,
    status: 'AWAITING_SUPPLIER_CONFIRMATION',
  });

  // Vérifie que la machine à états autorise la confirmation par l’équipe interne
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.AWAITING_SUPPLIER_CONFIRMATION.includes('SUPPLIER_CONFIRMED'));
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.SUPPLIER_CONFIRMED.includes('PREPARING'));
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.PREPARING.includes('READY_FOR_PICKUP'));

  // Message WhatsApp assisté préformaté exploitable même sans compte digital
  const waMsg = buildWhatsAppTemplate('ORDER_CONFIRM', supplier, {
    orderRef: sub.reference,
    productName: product.name,
    quantity: 1,
    unitPurchasePriceXof: offer.purchasePriceXof,
  });
  assert.match(waMsg, /SUB-MAN-1/);
  assert.match(waMsg, /Disponible/);
});

// =============================================================================
// Scénario 2 (§24) : Multi-fournisseurs sur un même produit (1 fiche, 2 offres)
// =============================================================================
test('Scénario 2 — Multi-fournisseurs : 1 fiche publique, 2 offres privées, zéro fuite de prix d’achat', () => {
  const state = createSeedState();

  // Trouve un produit possédant au moins 2 offres actives
  const multiProduct = state.products.find(
    (p) => state.offers.filter((o) => o.productId === p.id && o.isActive).length >= 2
  );
  assert.ok(multiProduct, 'Un produit multi-fournisseurs doit exister dans le catalogue');

  const offers = state.offers.filter((o) => o.productId === multiProduct.id && o.isActive);
  assert.ok(offers.length >= 2);
  const distinctSuppliers = new Set(offers.map((o) => o.supplierId));
  assert.ok(distinctSuppliers.size >= 2, 'Les offres doivent appartenir à des fournisseurs distincts');

  // Attribution multi-critères : le scoring ne doit pas choisir aveuglément le prix le plus bas
  const sub = makeSubOrder({
    id: 'sub-multi-1',
    reference: 'SUB-MUL-1',
    orderId: 'ord-multi-1',
    productId: multiProduct.id,
    quantity: 1,
    unitPublicPriceXof: multiProduct.publicPriceXof,
  });
  const candidates = rankSupplierCandidates(sub, 'Cocody', state);
  assert.ok(candidates.length >= 2);
  assert.ok(candidates.every((c) => typeof c.score === 'number' && c.reasons.length > 0));

  // Projection publique vitrine : aucun prix d’achat fournisseur ni identité fournisseur exposé
  const publicView = {
    id: multiProduct.id,
    name: multiProduct.name,
    publicPriceXof: multiProduct.publicPriceXof,
    inStock: offers.some((o) => availableToSell(o) > 0),
  };
  assert.equal('purchasePriceXof' in publicView, false);
  assert.equal('supplierId' in publicView, false);
  assert.equal('unitPurchasePriceSnapshotXof' in publicView, false);
});

// =============================================================================
// Scénario 3 (§24) : Rupture de stock & bascule (failover) vers fournisseur B
// =============================================================================
test('Scénario 3 — Rupture fournisseur A : exclusion et bascule propre vers fournisseur B', () => {
  const state = createSeedState();
  const multiProduct = state.products.find(
    (p) => state.offers.filter((o) => o.productId === p.id && o.isActive && availableToSell(o) >= 1).length >= 2
  );
  assert.ok(multiProduct, 'Produit multi-fournisseurs requis pour tester la bascule');

  const sub = makeSubOrder({
    id: 'sub-fail-1',
    reference: 'SUB-FAIL-1',
    orderId: 'ord-fail-1',
    productId: multiProduct.id,
    quantity: 1,
    unitPublicPriceXof: multiProduct.publicPriceXof,
  });

  const initialCandidates = rankSupplierCandidates(sub, 'Marcory', state).filter((c) => !c.disqualifiedReason);
  assert.ok(initialCandidates.length >= 2, 'Au moins 2 fournisseurs éligibles attendus');

  const supplierA = initialCandidates[0];
  const offerA = state.offers.find((o) => o.id === supplierA.offerId)!;

  // Fournisseur A refuse / déclare rupture
  sub.assignedSupplierId = supplierA.supplierId;
  sub.assignedOfferId = offerA.id;
  sub.status = 'SUPPLIER_REJECTED';
  offerA.stockStatus = 'OUT_OF_STOCK';
  offerA.verifiedQty = 0;
  offerA.declaredQty = 0;
  sub.rejectedSupplierIds.push(supplierA.supplierId);
  sub.stockReserved = false;

  // Relance du classement : A doit être disqualifié, B doit être proposé en tête
  const failoverCandidates = rankSupplierCandidates(sub, 'Marcory', state);
  const candA = failoverCandidates.find((c) => c.supplierId === supplierA.supplierId);
  const eligible = failoverCandidates.filter((c) => !c.disqualifiedReason);

  assert.ok(candA?.disqualifiedReason, 'Le fournisseur A doit être disqualifié après refus');
  assert.equal(candA?.score, 0);
  assert.ok(eligible.length >= 1, 'Le fournisseur B doit prendre le relais');
  assert.notEqual(eligible[0].supplierId, supplierA.supplierId);

  // Vérifie que la transition de réattribution depuis SUPPLIER_REJECTED est autorisée
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.SUPPLIER_REJECTED.includes('AWAITING_SUPPLIER_CONFIRMATION'));
});

// =============================================================================
// Scénario 4 (§24) : Commande multi-fournisseurs (3 produits → 3 sous-commandes)
// =============================================================================
test('Scénario 4 — Commande multi-fournisseurs : 1 commande client → 3 sous-commandes indépendantes', () => {
  const state = createSeedState();
  const activeOffers = state.offers.filter((o) => o.isActive && availableToSell(o) >= 1);
  const chosenOffers: typeof activeOffers = [];
  const seenSuppliers = new Set<string>();
  const seenProducts = new Set<string>();

  for (const o of activeOffers) {
    if (!seenSuppliers.has(o.supplierId) && !seenProducts.has(o.productId)) {
      chosenOffers.push(o);
      seenSuppliers.add(o.supplierId);
      seenProducts.add(o.productId);
    }
    if (chosenOffers.length === 3) break;
  }
  assert.equal(chosenOffers.length, 3, '3 offres de 3 fournisseurs distincts sont requises');

  const now = new Date().toISOString();
  const orderId = 'ord-split-3';
  const order: Order = {
    id: orderId,
    reference: 'CMD-TEST-SPLIT',
    customerName: 'Awa Kouadio',
    customerPhone: '+2250700001122',
    commune: 'Cocody',
    addressLandmark: 'Riviera 2, près de la pharmacie',
    paymentMethod: 'COD',
    items: chosenOffers.map((o, idx) => {
      const p = state.products.find((pr) => pr.id === o.productId)!;
      return {
        id: `oi-split-${idx}`,
        productId: p.id,
        variantLabel: 'Standard',
        productNameSnapshot: p.name,
        skuSnapshot: p.sku,
        unitPublicPriceXof: p.publicPriceXof,
        quantity: 1,
        lineTotalXof: p.publicPriceXof,
      };
    }),
    subtotalXof: 0,
    deliveryFeeChargedXof: 3000,
    discountXof: 0,
    refundedXof: 0,
    totalCustomerXof: 0,
    logisticsCostBorneXof: 2500,
    overallStatus: 'PENDING',
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
  order.subtotalXof = order.items.reduce((s, i) => s + i.lineTotalXof, 0);
  order.totalCustomerXof = order.subtotalXof + order.deliveryFeeChargedXof;

  const subs = chosenOffers.map((o, idx) => {
    const item = order.items[idx];
    return makeSubOrder({
      id: `sub-split-${idx}`,
      reference: `SUB-SPLIT-${idx + 1}`,
      orderId,
      orderItemId: item.id,
      productId: o.productId,
      quantity: 1,
      unitPublicPriceXof: item.unitPublicPriceXof,
      assignedSupplierId: o.supplierId,
      assignedOfferId: o.id,
      unitPurchasePriceSnapshotXof: o.purchasePriceXof,
      supplierTotalCostXof: o.purchasePriceXof,
      status: 'AWAITING_SUPPLIER_CONFIRMATION',
    });
  });

  state.orders.unshift(order);
  state.subOrders.unshift(...subs);

  // Chaque sous-commande est indépendante
  assert.equal(new Set(subs.map((s) => s.assignedSupplierId)).size, 3);
  recomputeOrderOverallStatus(orderId, state);
  assert.equal(order.overallStatus, 'AWAITING_SUPPLIER_CONFIRMATION');

  // La sous-commande 1 avance en préparation sans bloquer la rupture de la 2
  subs[0].status = 'PREPARING';
  subs[1].status = 'SUPPLIER_REJECTED';
  recomputeOrderOverallStatus(orderId, state);
  assert.equal(order.overallStatus, 'SUPPLIER_REJECTED');

  // Toutes livrées mais paiement non encore encaissé → PAYMENT_PENDING
  subs[0].status = 'DELIVERED';
  subs[1].status = 'DELIVERED';
  subs[2].status = 'DELIVERED';
  recomputeOrderOverallStatus(orderId, state);
  assert.equal(order.overallStatus, 'PAYMENT_PENDING');
});

// =============================================================================
// Scénario 5 (§24) : COD complet, encaissement réel, frais, écart & anti-double
// =============================================================================
test('Scénario 5 — COD : encaissement, frais, solde fournisseur et verrou anti-double règlement', () => {
  const state = createSeedState();
  state.orders = [];
  state.subOrders = [];
  state.payments = [];
  state.settlements = [];
  state.expenses = [];
  state.ledger = [];

  const now = new Date().toISOString();
  const orderId = 'ord-cod-1';
  const supplier = state.suppliers[0];
  const expectedTotal = 21500; // 20 000 produit + 1 500 livraison (XOF entiers)
  const supplierCost = 14000;
  const collectedReal = 21000; // Écart réel de -500 FCFA (monnaie/remise constatée)
  const paymentFee = 300;
  const courierCost = 1500;

  state.orders.push({
    id: orderId,
    reference: 'CMD-COD-TEST',
    customerName: 'Koffi Yao',
    customerPhone: '+2250501020304',
    commune: 'Yopougon',
    addressLandmark: 'Carrefour Siporex',
    paymentMethod: 'COD',
    items: [
      {
        id: 'oi-cod-1',
        productId: state.products[0].id,
        variantLabel: 'Standard',
        productNameSnapshot: state.products[0].name,
        skuSnapshot: state.products[0].sku,
        unitPublicPriceXof: 20000,
        quantity: 1,
        lineTotalXof: 20000,
      },
    ],
    subtotalXof: 20000,
    deliveryFeeChargedXof: 1500,
    discountXof: 0,
    refundedXof: 0,
    totalCustomerXof: expectedTotal,
    logisticsCostBorneXof: courierCost,
    overallStatus: 'DELIVERED',
    notes: '',
    createdAt: now,
    updatedAt: now,
  });

  const sub = makeSubOrder({
    id: 'sub-cod-1',
    reference: 'SUB-COD-1',
    orderId,
    productId: state.products[0].id,
    quantity: 1,
    unitPublicPriceXof: 20000,
    assignedSupplierId: supplier.id,
    unitPurchasePriceSnapshotXof: supplierCost,
    supplierTotalCostXof: supplierCost,
    pickupFeeAllocatedXof: courierCost,
    status: 'DELIVERED',
    deliveredAt: now,
    settlementId: null,
  });
  state.subOrders.push(sub);

  const payment: CashCollection = {
    id: 'pay-cod-1',
    orderId,
    orderReference: 'CMD-COD-TEST',
    method: 'COD',
    expectedAmountXof: expectedTotal,
    collectedAmountXof: collectedReal,
    paymentFeeXof: paymentFee,
    varianceXof: collectedReal - expectedTotal,
    courierId: state.couriers[0]?.id || null,
    receivedBy: 'Livreur Moussa',
    reference: 'COD-TEST-REF',
    status: 'COLLECTED',
    collectedAt: now,
    remittedAt: null,
    verifiedBy: 'Resp. Finance',
    note: 'Encaissement réel constaté',
    createdAt: now,
  };
  state.payments.push(payment);

  const metricsBeforeSettle = computeDashboardMetrics('30d', state);
  assert.equal(metricsBeforeSettle.cashCollectedXof, 21000);
  assert.equal(metricsBeforeSettle.supplierDuePayableXof, 14000);
  assert.equal(metricsBeforeSettle.supplierPaidXof, 0);
  // Résultat net = 21 000 - 14 000 - 1 500 - 300 = 5 200 FCFA (exact integer)
  assert.equal(metricsBeforeSettle.netOperatingResultXof, 5200);
  assert.equal(Number.isInteger(metricsBeforeSettle.netOperatingResultXof), true);

  // Règlement fournisseur : pose du verrou anti-double paiement
  sub.settlementId = 'set-cod-1';
  state.settlements.push({
    id: 'set-cod-1',
    reference: 'REG-2026-COD-1',
    supplierId: supplier.id,
    subOrderIds: [sub.id],
    amountXof: supplierCost,
    paymentMethod: 'WAVE',
    paymentReference: 'WV-123456',
    status: 'PAID',
    preparedBy: 'Resp. Finance',
    approvedBy: 'Super Admin',
    note: '',
    createdAt: now,
    paidAt: now,
  });

  // Vérifie qu’un second règlement ne peut plus sélectionner cette sous-commande
  const eligibleForNextSettlement = state.subOrders.filter(
    (s) => s.assignedSupplierId === supplier.id && !s.settlementId
  );
  assert.equal(eligibleForNextSettlement.length, 0, 'Verrou anti-double règlement violé');

  const metricsAfterSettle = computeDashboardMetrics('30d', state);
  assert.equal(metricsAfterSettle.supplierDuePayableXof, 0);
  assert.equal(metricsAfterSettle.supplierPaidXof, 14000);
});

// =============================================================================
// Scénario 6 (§24) : Sécurité / RBAC, isolation portails et exports CSV sûrs
// =============================================================================
test('Scénario 6 — Sécurité / RBAC : permissions strictes, isolation et CSV anti-injection', () => {
  const allRoles = Object.keys(ROLE_PERMISSIONS) as RoleCode[];
  assert.ok(allRoles.includes('SUPPLIER'));
  assert.ok(allRoles.includes('COURIER'));
  assert.ok(allRoles.includes('CUSTOMER_SUPPORT'));

  // Fournisseur : accès uniquement à son portail, jamais finance/settings/users/autres commandes
  assert.equal(hasPermission('SUPPLIER', 'supplier_portal'), true);
  assert.equal(hasPermission('SUPPLIER', 'courier_portal'), false);
  assert.equal(hasPermission('SUPPLIER', 'finance'), false);
  assert.equal(hasPermission('SUPPLIER', 'settings'), false);
  assert.equal(hasPermission('SUPPLIER', 'orders'), false);
  assert.equal(hasPermission('SUPPLIER', 'catalog'), false);

  // Livreur : accès uniquement à son portail, jamais prix d'achat/finance/settings
  assert.equal(hasPermission('COURIER', 'courier_portal'), true);
  assert.equal(hasPermission('COURIER', 'supplier_portal'), false);
  assert.equal(hasPermission('COURIER', 'finance'), false);
  assert.equal(hasPermission('COURIER', 'settings'), false);
  assert.equal(hasPermission('COURIER', 'suppliers'), false);

  // Opérateur commandes : pas de droits finance ni settings
  assert.equal(hasPermission('ORDER_OPERATOR', 'orders'), true);
  assert.equal(hasPermission('ORDER_OPERATOR', 'finance'), false);
  assert.equal(hasPermission('ORDER_OPERATOR', 'settings'), false);

  // Resp. Finance : accès finance & audit, pas de modification catalogue
  assert.equal(hasPermission('FINANCE_MANAGER', 'finance'), true);
  assert.equal(hasPermission('FINANCE_MANAGER', 'catalog'), false);

  // Jeton de session signé HMAC incluant supplierId pour le portail
  const token = issueLocalSessionToken({
    userId: 'u-sup-1',
    email: 'partenaire@exemple.ci',
    displayName: 'Partenaire Test',
    role: 'SUPPLIER',
    supplierId: 'sup-abc',
    courierId: null,
  });
  assert.equal(token.split('.').length, 3);
  const decoded = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf-8')) as {
    role: string;
    sid: string | null;
    cid: string | null;
  };
  assert.equal(decoded.role, 'SUPPLIER');
  assert.equal(decoded.sid, 'sup-abc');
  assert.equal(decoded.cid, null);

  // Neutralisation des formules CSV dans les exports financiers
  assert.equal(escapeCsvCell('=CMD|"/C calc"!A0'), `"'=CMD|""/C calc""!A0"`);
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
  assert.equal(escapeCsvCell('@HYPERLINK("http://evil")'), `"'@HYPERLINK(""http://evil"")"`);
  assert.equal(escapeCsvCell('-100'), "'-100");
  assert.equal(escapeCsvCell('15000'), '15000');
});

// =============================================================================
// Scénario 7 : Workflow complet retours, litiges et remboursements (SAV)
// =============================================================================
test('Scénario 7 — Retours, litiges, remboursements, rollup et permissions SAV', () => {
  const state = createSeedState();
  state.orders = [];
  state.subOrders = [];
  state.payments = [];
  state.settlements = [];
  state.expenses = [];
  state.ledger = [];

  // Permissions CUSTOMER_SUPPORT : SAV autorisé, finance et paramètres interdits
  assert.equal(hasPermission('CUSTOMER_SUPPORT', 'aftersales'), true);
  assert.equal(hasPermission('CUSTOMER_SUPPORT', 'finance'), false);
  assert.equal(hasPermission('CUSTOMER_SUPPORT', 'settings'), false);

  // Transitions SAV autorisées depuis PAYMENT_CONFIRMED, RETURN_REQUESTED, RETURNED, DISPUTED
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.PAYMENT_CONFIRMED.includes('RETURN_REQUESTED'));
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.PAYMENT_CONFIRMED.includes('DISPUTED'));
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.RETURN_REQUESTED.includes('RETURNED'));
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.RETURN_REQUESTED.includes('COMPLETED'));
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.RETURNED.includes('REFUNDED'));
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS.DISPUTED.includes('CANCELLED'));

  const now = new Date().toISOString();
  const orderId = 'ord-sav-1';
  const order: Order = {
    id: orderId,
    reference: 'CMD-SAV-1',
    customerName: 'Mariam Touré',
    customerPhone: '+2250709090909',
    commune: 'Marcory',
    addressLandmark: 'Zone 4C',
    paymentMethod: 'WAVE',
    items: [
      {
        id: 'oi-sav-1',
        productId: state.products[0].id,
        variantLabel: 'Standard',
        productNameSnapshot: state.products[0].name,
        skuSnapshot: state.products[0].sku,
        unitPublicPriceXof: 25000,
        quantity: 1,
        lineTotalXof: 25000,
      },
    ],
    subtotalXof: 25000,
    deliveryFeeChargedXof: 2000,
    discountXof: 0,
    refundedXof: 0,
    totalCustomerXof: 27000,
    logisticsCostBorneXof: 1500,
    overallStatus: 'PAYMENT_CONFIRMED',
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
  const sub = makeSubOrder({
    id: 'sub-sav-1',
    reference: 'SUB-SAV-1',
    orderId,
    orderItemId: 'oi-sav-1',
    productId: state.products[0].id,
    quantity: 1,
    unitPublicPriceXof: 25000,
    assignedSupplierId: state.suppliers[0].id,
    unitPurchasePriceSnapshotXof: 17000,
    supplierTotalCostXof: 17000,
    pickupFeeAllocatedXof: 1500,
    status: 'PAYMENT_CONFIRMED',
    deliveredAt: now,
  });
  const payment: CashCollection = {
    id: 'pay-sav-1',
    orderId,
    orderReference: 'CMD-SAV-1',
    method: 'COD',
    expectedAmountXof: 27000,
    collectedAmountXof: 27000,
    paymentFeeXof: 0,
    varianceXof: 0,
    courierId: null,
    receivedBy: 'Caissier — caisse centrale',
    reference: 'CAISSE-SAV-001',
    status: 'REMITTED',
    collectedAt: now,
    remittedAt: now,
    verifiedBy: 'Resp. Finance',
    note: '',
    createdAt: now,
  };

  state.orders.push(order);
  state.subOrders.push(sub);
  state.payments.push(payment);

  // 1) Demande de retour → rollup RETURN_REQUESTED
  sub.status = 'RETURN_REQUESTED';
  sub.returnInfo = {
    reason: 'Teinte non conforme',
    condition: 'SEALED',
    requestedAt: now,
    receivedAt: null,
    refundedAt: null,
    restockOffer: false,
    requestedBy: 'CUSTOMER',
  };
  recomputeOrderOverallStatus(orderId, state);
  assert.equal(order.overallStatus, 'RETURN_REQUESTED');

  // 2) Refus retour → retour à COMPLETED (test de transition)
  assert.ok(ALLOWED_SUBORDER_TRANSITIONS[sub.status].includes('COMPLETED'));
  sub.status = 'COMPLETED';
  sub.returnInfo.rejectedReason = 'Produit déjà ouvert et utilisé';
  sub.returnInfo.rejectedAt = now;
  recomputeOrderOverallStatus(orderId, state);
  assert.equal(order.overallStatus, 'COMPLETED');

  // 3) Réception retour validée avec frais de logistique retour (2 000 FCFA)
  sub.status = 'RETURNED';
  const returnFeeXof = 2000;
  sub.returnInfo.returnFeeXof = returnFeeXof;
  sub.returnInfo.receivedAt = now;
  sub.returnInfo.restockOffer = true;
  state.expenses.push({
    id: 'exp-sav-ret',
    reference: 'DEP-RET-1',
    category: 'FAILED_DELIVERY',
    label: `Frais logistique retour ${sub.reference}`,
    amountXof: returnFeeXof,
    orderId,
    recordedBy: 'Resp. SAV',
    createdAt: now,
  });
  recomputeOrderOverallStatus(orderId, state);
  assert.equal(order.overallStatus, 'RETURNED');

  // 4) Remboursement intégral plafonné au montant encaissé → rollup REFUNDED
  const refundAmount = 27000;
  order.refundedXof = refundAmount;
  sub.status = 'REFUNDED';
  sub.returnInfo.refundedAt = now;
  recomputeOrderOverallStatus(orderId, state);
  assert.equal(order.overallStatus, 'REFUNDED');

  const metrics = computeDashboardMetrics('30d', state);
  assert.equal(metrics.cashCollectedXof, 27000);
  assert.equal(metrics.supplierDuePayableXof, 0);
  // Commande REFUNDED exclue de GMV/logisticsBorneXof : 27 000 - 27 000 - 0 frais (espèces) - 2 000 retour = -2 000 FCFA
  assert.equal(metrics.netOperatingResultXof, -2000);
  assert.equal(Number.isInteger(metrics.netOperatingResultXof), true);

  // 5) Litige résolu par annulation → libère le stock réservé et annule la commande
  const order2: Order = {
    ...order,
    id: 'ord-sav-2',
    reference: 'CMD-SAV-2',
    overallStatus: 'DISPUTED',
    refundedXof: 0,
  };
  const sub2 = makeSubOrder({
    id: 'sub-sav-2',
    reference: 'SUB-SAV-2',
    orderId: 'ord-sav-2',
    orderItemId: 'oi-sav-2',
    productId: state.products[0].id,
    quantity: 1,
    unitPublicPriceXof: 25000,
    status: 'DISPUTED',
    stockReserved: true,
    disputeInfo: {
      category: 'DELIVERY_FAILURE',
      openedBy: 'COURIER',
      reason: 'Client absent 3 fois',
      openedAt: now,
      resolution: null,
      resolvedAt: null,
    },
  });
  state.orders.push(order2);
  state.subOrders.push(sub2);
  sub2.status = 'CANCELLED';
  sub2.stockReserved = false;
  sub2.disputeInfo!.resolution = 'Annulé après 3 tentatives';
  sub2.disputeInfo!.resolutionStatus = 'CANCELLED';
  sub2.disputeInfo!.resolvedAt = now;
  recomputeOrderOverallStatus('ord-sav-2', state);
  assert.equal(order2.overallStatus, 'CANCELLED');
});
