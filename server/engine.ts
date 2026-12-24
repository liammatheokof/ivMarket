import {
  formatXOF,
  type AttributionCandidate,
  type DashboardMetrics,
  type DatabaseState,
  type DuplicateMatch,
  type Supplier,
  type SupplierOffer,
  type SupplierSubOrder,
} from '../shared/types.ts';

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(value: string): Set<string> {
  return new Set(normalizeText(value).split(' ').filter((t) => t.length >= 2));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function getOfferValidityHours(
  offer: SupplierOffer,
  state: DatabaseState
): number {
  const supplier = state.suppliers.find((s) => s.id === offer.supplierId);
  if (supplier?.stockValidityHours) return supplier.stockValidityHours;
  const product = state.products.find((p) => p.id === offer.productId);
  const category = state.categories.find((c) => c.id === product?.categoryId);
  if (category?.stockValidityHours) return category.stockValidityHours;
  return state.settings.defaultStockValidityHours || 24;
}

export function isOfferStale(offer: SupplierOffer, state: DatabaseState): boolean {
  const validityHours = getOfferValidityHours(offer, state);
  const lastCheck = new Date(offer.lastStockCheckAt).getTime();
  if (Number.isNaN(lastCheck)) return true;
  const ageHours = (Date.now() - lastCheck) / (3600 * 1000);
  return ageHours > validityHours;
}

export function availableToSell(offer: SupplierOffer): number {
  const base = offer.verifiedQty > 0 ? offer.verifiedQty : offer.declaredQty;
  return Math.max(0, base - offer.reservedQty);
}

export function refreshStaleOffers(state: DatabaseState): number {
  let expiredCount = 0;
  const now = new Date().toISOString();
  for (const offer of state.offers) {
    if (!offer.isActive) continue;
    if (offer.stockStatus === 'OUT_OF_STOCK' || offer.stockStatus === 'PAUSED') continue;
    if (isOfferStale(offer, state) && offer.stockStatus !== 'TO_CONFIRM') {
      const prevVerified = offer.verifiedQty;
      offer.stockStatus = 'TO_CONFIRM';
      offer.verifiedQty = 0;
      offer.updatedAt = now;
      expiredCount++;
      state.inventoryEvents.unshift({
        id: `iev-exp-${Date.now().toString(36)}-${expiredCount}`,
        offerId: offer.id,
        supplierId: offer.supplierId,
        productId: offer.productId,
        type: 'AUTO_EXPIRED',
        previousDeclaredQty: offer.declaredQty,
        newDeclaredQty: offer.declaredQty,
        previousVerifiedQty: prevVerified,
        newVerifiedQty: 0,
        previousReservedQty: offer.reservedQty,
        newReservedQty: offer.reservedQty,
        source: 'SYSTEM',
        actor: 'Moteur de validité',
        note: `Validité dépassée (> ${getOfferValidityHours(offer, state)}h) — repassé en À confirmer.`,
        createdAt: now,
      });
    }
  }
  return expiredCount;
}

export function computeSupplierReliability(supplierId: string, state: DatabaseState): {
  rate: number;
  total: number;
  confirmed: number;
  rejected: number;
  delivered: number;
} {
  const relevant = state.subOrders.filter(
    (s) => s.assignedSupplierId === supplierId || s.rejectedSupplierIds.includes(supplierId)
  );
  if (relevant.length === 0) {
    return { rate: 85, total: 0, confirmed: 0, rejected: 0, delivered: 0 };
  }
  let rejected = 0;
  let delivered = 0;
  let confirmed = 0;
  for (const sub of relevant) {
    if (sub.rejectedSupplierIds.includes(supplierId) || (sub.assignedSupplierId === supplierId && sub.status === 'SUPPLIER_REJECTED')) {
      rejected++;
    } else if (sub.assignedSupplierId === supplierId) {
      if (['SUPPLIER_CONFIRMED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status)) {
        confirmed++;
      }
      if (['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status)) {
        delivered++;
      }
    }
  }
  const attempts = confirmed + rejected;
  const rate = attempts === 0 ? 85 : Math.round((confirmed / attempts) * 100);
  return { rate, total: relevant.length, confirmed, rejected, delivered };
}

export function detectDuplicates(
  input: { name: string; brand?: string; sku?: string; categoryId?: string; barcode?: string; excludeProductId?: string },
  state: DatabaseState
): DuplicateMatch[] {
  const inputNameTokens = tokenSet(input.name || '');
  const normBrand = normalizeText(input.brand || '');
  const normSku = normalizeText(input.sku || '');
  const normBarcode = (input.barcode || '').trim();

  const matches: DuplicateMatch[] = [];

  for (const prod of state.products) {
    if (input.excludeProductId && prod.id === input.excludeProductId) continue;
    let score = 0;
    const matchedFields: string[] = [];

    if (normBarcode && prod.barcode && normBarcode === prod.barcode.trim()) {
      score += 60;
      matchedFields.push('Code-barres identique');
    }

    if (normSku && normalizeText(prod.sku) === normSku) {
      score += 45;
      matchedFields.push('Référence SKU identique');
    }

    const nameSim = jaccardSimilarity(inputNameTokens, tokenSet(prod.name));
    if (nameSim >= 0.35) {
      score += Math.round(nameSim * 65);
      matchedFields.push(`Nom similaire (${Math.round(nameSim * 100)}%)`);
    }

    if (normBrand && normalizeText(prod.brand) === normBrand) {
      score += 18;
      matchedFields.push('Même marque');
    }

    if (input.categoryId && prod.categoryId === input.categoryId && nameSim >= 0.25) {
      score += 12;
      matchedFields.push('Même catégorie');
    }

    if (score >= 35) {
      matches.push({
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        brand: prod.brand,
        categoryId: prod.categoryId,
        publicPriceXof: prod.publicPriceXof,
        similarityScore: Math.min(100, score),
        matchedFields,
        offerCount: state.offers.filter((o) => o.productId === prod.id).length,
      });
    }
  }

  return matches.sort((a, b) => b.similarityScore - a.similarityScore).slice(0, 5);
}

/**
 * Scoring multi-critères pour le moteur d'attribution des commandes.
 * Ne sélectionne JAMAIS uniquement selon le prix le plus bas.
 */
export function rankSupplierCandidates(
  subOrder: SupplierSubOrder,
  commune: string,
  state: DatabaseState
): AttributionCandidate[] {
  const product = state.products.find((p) => p.id === subOrder.productId);
  if (!product) return [];

  const offers = state.offers.filter((o) => o.productId === subOrder.productId);
  const candidates: AttributionCandidate[] = [];

  for (const offer of offers) {
    const supplier = state.suppliers.find((s) => s.id === offer.supplierId);
    if (!supplier) continue;

    const stale = isOfferStale(offer, state);
    const avail = availableToSell(offer);
    const reliability = computeSupplierReliability(supplier.id, state);
    const coversZone = offer.deliveryCoverage.some(
      (c) => normalizeText(c) === normalizeText(commune)
    );
    const unitMarginXof = product.publicPriceXof - offer.purchasePriceXof;
    const marginPct = product.publicPriceXof > 0 ? Math.round((unitMarginXof / product.publicPriceXof) * 100) : 0;

    const rules = state.settings.attributionRules;
    const w = rules?.weights ?? { stock: 35, reliability: 25, priority: 15, delay: 10, zone: 5, margin: 10 };
    const minRel = rules?.minReliabilityPct ?? 0;
    const excludedIds = rules?.excludedSupplierIds ?? [];

    let disqualifiedReason: string | null = null;
    if (supplier.status !== 'ACTIVE') {
      disqualifiedReason = `Fournisseur non actif (${supplier.status})`;
    } else if (excludedIds.includes(supplier.id)) {
      disqualifiedReason = 'Exclu temporairement par les règles d’attribution';
    } else if (!offer.isActive) {
      disqualifiedReason = 'Offre désactivée';
    } else if (subOrder.rejectedSupplierIds.includes(supplier.id)) {
      disqualifiedReason = 'A déjà refusé / rupture sur cette commande';
    } else if (offer.stockStatus === 'OUT_OF_STOCK') {
      disqualifiedReason = 'Déclaré en rupture de stock';
    } else if (offer.stockStatus === 'PAUSED') {
      disqualifiedReason = 'Offre mise en pause';
    } else if (avail < subOrder.quantity) {
      disqualifiedReason = `Quantité insuffisante (${avail} dispo pour ${subOrder.quantity} demandé)`;
    } else if (minRel > 0 && reliability.total > 0 && reliability.rate < minRel) {
      disqualifiedReason = `Fiabilité insuffisante (${reliability.rate}% < seuil ${minRel}%)`;
    }

    const totalWeight = w.stock + w.reliability + w.priority + w.delay + w.zone + w.margin;
    const norm = totalWeight > 0 ? 100 / totalWeight : 1;

    const reasons: string[] = [];
    let rawScore = 0;

    // 1. Disponibilité vérifiée et fraîcheur
    if (!stale && offer.verifiedQty >= subOrder.quantity && offer.stockStatus === 'AVAILABLE') {
      const pts = Math.round(w.stock * norm);
      rawScore += w.stock * norm;
      reasons.push(`Stock vérifié & frais (+${pts})`);
    } else if (!stale && offer.stockStatus === 'LOW_STOCK') {
      const ratio = 22 / 35;
      const pts = Math.round(w.stock * ratio * norm);
      rawScore += w.stock * ratio * norm;
      reasons.push(`Stock faible mais vérifié (+${pts})`);
    } else if (offer.stockStatus === 'TO_CONFIRM' || stale) {
      const ratio = 10 / 35;
      const pts = Math.round(w.stock * ratio * norm);
      rawScore += w.stock * ratio * norm;
      reasons.push(`Stock à reconfirmer (+${pts})`);
    }

    // 2. Fiabilité historique
    const reliabilityPts = Math.round((reliability.rate / 100) * w.reliability * norm);
    rawScore += (reliability.rate / 100) * w.reliability * norm;
    reasons.push(`Fiabilité ${reliability.rate}% (+${reliabilityPts})`);

    // 3. Priorité commerciale
    const prioRatio = offer.priority === 1 ? 1 : offer.priority === 2 ? 9 / 15 : 4 / 15;
    const prioPts = Math.round(w.priority * prioRatio * norm);
    rawScore += w.priority * prioRatio * norm;
    reasons.push(`Priorité P${offer.priority} (+${prioPts})`);

    // 4. Délai de préparation
    const delayRatio = offer.preparationDelayHours <= 2 ? 1 : offer.preparationDelayHours <= 4 ? 7 / 10 : 3 / 10;
    const delayPts = Math.round(w.delay * delayRatio * norm);
    rawScore += w.delay * delayRatio * norm;
    reasons.push(`Préparation ${offer.preparationDelayHours}h (+${delayPts})`);

    // 5. Couverture géographique (+ bonus proximité si activé)
    if (coversZone) {
      const pts = Math.round(w.zone * norm);
      rawScore += w.zone * norm;
      reasons.push(`Couvre ${commune} (+${pts})`);
    }
    if (rules?.preferSameCommune && normalizeText(supplier.commune) === normalizeText(commune)) {
      rawScore += 5;
      reasons.push(`Même commune ${commune} (+5)`);
    }

    // 6. Marge unitaire raisonnable (plafonnée pour éviter le biais prix bas seul)
    const marginRatio = Math.min(1, Math.max(0, marginPct / 50));
    const marginPts = Math.round(w.margin * marginRatio * norm);
    rawScore += w.margin * marginRatio * norm;
    reasons.push(`Marge ${marginPct}% (+${marginPts})`);

    let score = disqualifiedReason ? 0 : Math.min(100, Math.round(rawScore));

    candidates.push({
      offerId: offer.id,
      supplierId: supplier.id,
      supplierName: supplier.businessName,
      commune: supplier.commune,
      operatingMode: supplier.operatingMode,
      priority: offer.priority,
      purchasePriceXof: offer.purchasePriceXof,
      unitMarginXof,
      marginPct,
      availableToSell: avail,
      stockStatus: stale && offer.stockStatus !== 'OUT_OF_STOCK' ? 'TO_CONFIRM' : offer.stockStatus,
      isStale: stale,
      preparationDelayHours: offer.preparationDelayHours,
      reliabilityRate: reliability.rate,
      coversZone,
      score,
      reasons,
      disqualifiedReason,
    });
  }

  return candidates.sort((a, b) => {
    if (a.disqualifiedReason && !b.disqualifiedReason) return 1;
    if (!a.disqualifiedReason && b.disqualifiedReason) return -1;
    return b.score - a.score;
  });
}

export function buildWhatsAppTemplate(
  type: 'ORDER_CONFIRM' | 'STOCK_CHECK' | 'PICKUP_READY' | 'SETTLEMENT_NOTICE',
  supplier: Supplier,
  opts: {
    orderRef?: string;
    productName?: string;
    variantLabel?: string;
    quantity?: number;
    unitPurchasePriceXof?: number;
    courierName?: string;
    courierPhone?: string;
    settlementRef?: string;
    settlementAmountXof?: number;
  }
): string {
  const name = supplier.managerName || supplier.businessName;
  if (type === 'ORDER_CONFIRM') {
    return [
      `Bonjour ${name},`,
      `Nouvelle commande BabiSource à confirmer :`,
      `• Référence : ${opts.orderRef || '—'}`,
      `• Produit : ${opts.productName || '—'}${opts.variantLabel ? ` (${opts.variantLabel})` : ''}`,
      `• Quantité : ${opts.quantity ?? 1}`,
      `• Prix fournisseur convenu : ${formatXOF(opts.unitPurchasePriceXof || 0)} / unité`,
      ``,
      `Merci de confirmer la disponibilité et le délai de préparation en répondant :`,
      `1 - Disponible (réserver maintenant)`,
      `2 - Stock insuffisant`,
      `3 - Indisponible / Rupture`,
    ].join('\n');
  }
  if (type === 'STOCK_CHECK') {
    return [
      `Bonjour ${name},`,
      `Vérification rapide de stock BabiSource :`,
      `• Article : ${opts.productName || 'vos références actives'}`,
      `Pouvez-vous nous confirmer la quantité réellement disponible en boutique aujourd'hui ? Merci.`,
    ].join('\n');
  }
  if (type === 'PICKUP_READY') {
    return [
      `Bonjour ${name},`,
      `Notre livreur passe récupérer la commande ${opts.orderRef || ''} (${opts.quantity ?? 1}x ${opts.productName || ''}).`,
      `Livreur : ${opts.courierName || 'À confirmer'} (${opts.courierPhone || '—'}).`,
      `Merci de préparer le colis.`,
    ].join('\n');
  }
  return [
    `Bonjour ${name},`,
    `Votre règlement BabiSource ${opts.settlementRef || ''} d'un montant de ${formatXOF(opts.settlementAmountXof || 0)} a été validé.`,
    `Merci pour votre confiance.`,
  ].join('\n');
}

export function recomputeOrderOverallStatus(orderId: string, state: DatabaseState): void {
  const order = state.orders.find((o) => o.id === orderId);
  if (!order) return;
  const subs = state.subOrders.filter((s) => s.orderId === orderId);
  if (subs.length === 0) return;

  const statuses = subs.map((s) => s.status);
  if (statuses.every((s) => s === 'CANCELLED')) {
    order.overallStatus = 'CANCELLED';
  } else if (statuses.every((s) => s === 'REFUNDED')) {
    order.overallStatus = 'REFUNDED';
  } else if (statuses.every((s) => s === 'COMPLETED')) {
    order.overallStatus = 'COMPLETED';
  } else if (statuses.some((s) => s === 'DISPUTED')) {
    order.overallStatus = 'DISPUTED';
  } else if (statuses.some((s) => s === 'SUPPLIER_REJECTED')) {
    order.overallStatus = 'SUPPLIER_REJECTED';
  } else if (statuses.some((s) => s === 'RETURN_REQUESTED')) {
    order.overallStatus = 'RETURN_REQUESTED';
  } else if (statuses.every((s) => s === 'RETURNED' || s === 'REFUNDED' || s === 'CANCELLED')) {
    order.overallStatus = statuses.some((s) => s === 'RETURNED') ? 'RETURNED' : 'REFUNDED';
  } else if (statuses.some((s) => s === 'RETURNED' || s === 'REFUNDED')) {
    order.overallStatus = 'RETURNED';
  } else if (statuses.every((s) => ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(s))) {
    const pay = state.payments.find((p) => p.orderId === orderId);
    if (pay && (pay.status === 'COLLECTED' || pay.status === 'REMITTED')) {
      order.overallStatus = 'PAYMENT_CONFIRMED';
    } else {
      order.overallStatus = 'PAYMENT_PENDING';
    }
  } else if (statuses.some((s) => s === 'IN_TRANSIT' || s === 'PICKED_UP')) {
    order.overallStatus = 'IN_TRANSIT';
  } else if (statuses.some((s) => s === 'PREPARING' || s === 'READY_FOR_PICKUP' || s === 'SUPPLIER_CONFIRMED')) {
    order.overallStatus = 'PREPARING';
  } else if (statuses.some((s) => s === 'AWAITING_SUPPLIER_CONFIRMATION')) {
    order.overallStatus = 'AWAITING_SUPPLIER_CONFIRMATION';
  } else {
    order.overallStatus = 'PENDING';
  }
  order.updatedAt = new Date().toISOString();
}

export function computeDashboardMetrics(
  period: string,
  state: DatabaseState,
  range?: { start?: string; end?: string }
): DashboardMetrics {
  const nowDate = new Date();
  const now = nowDate.getTime();
  const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const dayMs = 24 * 3600 * 1000;

  let minTime = 0;
  let maxTime = Number.POSITIVE_INFINITY;

  if (period === 'today') {
    minTime = startOfToday;
  } else if (period === 'yesterday') {
    minTime = startOfToday - dayMs;
    maxTime = startOfToday - 1;
  } else if (period === '7d') {
    minTime = now - 7 * dayMs;
  } else if (period === '30d') {
    minTime = now - 30 * dayMs;
  } else if (period === 'this_month') {
    minTime = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
  } else if (period === 'last_month') {
    minTime = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1).getTime();
    maxTime = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime() - 1;
  } else if (period === 'year') {
    minTime = new Date(nowDate.getFullYear(), 0, 1).getTime();
  } else if (period === 'custom') {
    if (range?.start) {
      const parsedStart = new Date(`${range.start}T00:00:00Z`).getTime();
      if (!Number.isNaN(parsedStart)) minTime = parsedStart;
    }
    if (range?.end) {
      const parsedEnd = new Date(`${range.end}T23:59:59.999Z`).getTime();
      if (!Number.isNaN(parsedEnd)) maxTime = parsedEnd;
    }
  }

  const inRange = (iso: string) => {
    const t = new Date(iso).getTime();
    return t >= minTime && t <= maxTime;
  };

  const orders = state.orders.filter((o) => inRange(o.createdAt));
  const orderIds = new Set(orders.map((o) => o.id));
  const subOrders = state.subOrders.filter((s) => orderIds.has(s.orderId));
  const payments = state.payments.filter((p) => orderIds.has(p.orderId));
  const expenses = state.expenses.filter((e) => inRange(e.createdAt));

  const nonCancelledOrders = orders.filter((o) => o.overallStatus !== 'CANCELLED' && o.overallStatus !== 'REFUNDED');
  const orderedGmvXof = nonCancelledOrders.reduce((sum, o) => sum + o.totalCustomerXof, 0);
  const productSalesXof = nonCancelledOrders.reduce((sum, o) => sum + o.subtotalXof - o.discountXof, 0);
  const logisticsChargedXof = nonCancelledOrders.reduce((sum, o) => sum + o.deliveryFeeChargedXof, 0);
  const logisticsBorneXof = nonCancelledOrders.reduce((sum, o) => sum + o.logisticsCostBorneXof, 0);
  const refundsXof = orders.reduce((sum, o) => sum + o.refundedXof, 0);

  const cashCollectedXof = payments.reduce((sum, p) => sum + p.collectedAmountXof, 0);
  // Espèces encore détenues par les livreurs (grand livre de caisse, chantier C1)
  const cashInTransit = (st: typeof state) =>
    (st.cashMovements || [])
      .filter((m) => st.couriers.some((c) => c.id === m.courierId))
      .reduce((sum, m) => sum + m.amountXof, 0);
  const cashRemittedXof = payments
    .filter((p) => p.status === 'REMITTED')
    .reduce((sum, p) => sum + p.collectedAmountXof, 0);
  const pendingCodXof = payments
    .filter(
      (p) =>
        p.method === 'COD' &&
        p.status !== 'COLLECTED' &&
        p.status !== 'REMITTED' &&
        p.status !== 'REFUNDED'
    )
    .reduce((sum, p) => sum + Math.max(0, p.expectedAmountXof - p.collectedAmountXof), 0);
  const paymentFeesXof = payments.reduce((sum, p) => sum + p.paymentFeeXof, 0);

  // Coût fournisseur engagé sur les sous-commandes actives ou livrées (hors annulées / refusées)
  const activeSubs = subOrders.filter((s) => !['CANCELLED', 'SUPPLIER_REJECTED', 'REFUNDED'].includes(s.status));
  const supplierCostCommittedXof = activeSubs.reduce((sum, s) => sum + (s.supplierTotalCostXof || 0), 0);

  // Solde fournisseur DÛ (livré mais pas encore réglé)
  const supplierDuePayableXof = state.subOrders
    .filter(
      (s) =>
        ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(s.status) &&
        !s.settlementId &&
        s.supplierTotalCostXof > 0
    )
    .reduce((sum, s) => sum + s.supplierTotalCostXof, 0);

  const supplierPaidXof = state.settlements
    .filter((st) => st.status === 'PAID' && inRange(st.createdAt))
    .reduce((sum, st) => sum + st.amountXof, 0);

  const expensesXof = expenses.reduce((sum, e) => sum + e.amountXof, 0);

  // Marge commerciale brute (uniquement sur lignes dont le coût fournisseur est figé)
  const pricedSubs = activeSubs.filter((s) => s.unitPurchasePriceSnapshotXof !== null);
  const grossCommercialMarginXof = pricedSubs.reduce(
    (sum, s) => sum + (s.unitPublicPriceXof - (s.unitPurchasePriceSnapshotXof || 0)) * s.quantity,
    0
  );

  // Résultat opérationnel estimé = Ventes encaissées - Coût fournisseur engagé encaissé/livré - Logistique supportée - Frais paiement - Dépenses - Remboursements
  const netOperatingResultXof =
    cashCollectedXof -
    activeSubs
      .filter((s) => {
        const pay = state.payments.find((p) => p.orderId === s.orderId);
        return pay && (pay.status === 'COLLECTED' || pay.status === 'REMITTED');
      })
      .reduce((sum, s) => sum + s.supplierTotalCostXof, 0) -
    logisticsBorneXof -
    paymentFeesXof -
    expensesXof -
    refundsXof;

  const ordersByStatus: Record<string, number> = {};
  for (const o of orders) {
    ordersByStatus[o.overallStatus] = (ordersByStatus[o.overallStatus] || 0) + 1;
  }

  // Catégories
  const catMap = new Map<string, { name: string; salesXof: number; marginXof: number; count: number }>();
  for (const cat of state.categories) {
    catMap.set(cat.id, { name: cat.name, salesXof: 0, marginXof: 0, count: 0 });
  }
  for (const sub of activeSubs) {
    const prod = state.products.find((p) => p.id === sub.productId);
    if (!prod) continue;
    const entry = catMap.get(prod.categoryId);
    if (!entry) continue;
    entry.salesXof += sub.unitPublicPriceXof * sub.quantity;
    if (sub.unitPurchasePriceSnapshotXof !== null) {
      entry.marginXof += (sub.unitPublicPriceXof - sub.unitPurchasePriceSnapshotXof) * sub.quantity;
    }
    entry.count += sub.quantity;
  }

  // Série journalière sur 7 jours
  const dayBuckets = new Map<string, { date: string; gmvXof: number; collectedXof: number; marginXof: number }>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 3600 * 1000);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', timeZone: 'Africa/Abidjan' });
    dayBuckets.set(key, { date: label, gmvXof: 0, collectedXof: 0, marginXof: 0 });
  }
  for (const o of nonCancelledOrders) {
    const key = o.createdAt.slice(0, 10);
    const bucket = dayBuckets.get(key);
    if (bucket) bucket.gmvXof += o.totalCustomerXof;
  }
  for (const p of payments) {
    if (!p.collectedAt || p.collectedAmountXof <= 0) continue;
    const key = p.collectedAt.slice(0, 10);
    const bucket = dayBuckets.get(key);
    if (bucket) bucket.collectedXof += p.collectedAmountXof;
  }
  for (const s of pricedSubs) {
    const key = s.createdAt.slice(0, 10);
    const bucket = dayBuckets.get(key);
    if (bucket) {
      bucket.marginXof += (s.unitPublicPriceXof - (s.unitPurchasePriceSnapshotXof || 0)) * s.quantity;
    }
  }

  return {
    period,
    orderedGmvXof,
    productSalesXof,
    cashCollectedXof,
    cashRemittedXof,
    cashInTransitXof: cashInTransit(state),
    pendingCodXof,
    supplierCostCommittedXof,
    supplierDuePayableXof,
    supplierPaidXof,
    logisticsChargedXof,
    logisticsBorneXof,
    paymentFeesXof,
    expensesXof,
    refundsXof,
    grossCommercialMarginXof,
    netOperatingResultXof,
    totalOrders: orders.length,
    ordersByStatus,
    subOrdersAwaitingAttribution: state.subOrders.filter((s) => !s.assignedSupplierId && s.status === 'PENDING').length,
    subOrdersAwaitingSupplier: state.subOrders.filter((s) => s.status === 'AWAITING_SUPPLIER_CONFIRMATION').length,
    subOrdersRejectedNeedingFailover: state.subOrders.filter((s) => s.status === 'SUPPLIER_REJECTED').length,
    activeSuppliersCount: state.suppliers.filter((s) => s.status === 'ACTIVE').length,
    suppliersWithoutAccountCount: state.suppliers.filter((s) => s.operatingMode !== 'DIGITAL_PORTAL').length,
    publishedProductsCount: state.products.filter((p) => p.publicationStatus === 'PUBLISHED').length,
    pendingProductsCount: state.products.filter((p) => p.publicationStatus === 'PENDING_REVIEW').length,
    outOfStockOffersCount: state.offers.filter((o) => o.stockStatus === 'OUT_OF_STOCK').length,
    staleOffersCount: state.offers.filter((o) => o.isActive && (o.stockStatus === 'TO_CONFIRM' || isOfferStale(o, state))).length,
    lowStockOffersCount: state.offers.filter((o) => o.isActive && o.stockStatus === 'LOW_STOCK').length,
    revenueByCategory: Array.from(catMap.values()),
    dailySeries: Array.from(dayBuckets.values()),
    // --- Analytics §20 ---
    averageBasketXof: nonCancelledOrders.length > 0 ? Math.round(orderedGmvXof / nonCancelledOrders.length) : 0,
    cancellationRate: orders.length > 0 ? (orders.length - nonCancelledOrders.length) / orders.length : 0,
    deliveryRate: (() => {
      const attributed = subOrders.filter((s) => s.assignedSupplierId && s.status !== 'CANCELLED');
      if (attributed.length === 0) return 0;
      const delivered = attributed.filter((s) =>
        ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(s.status)
      );
      return delivered.length / attributed.length;
    })(),
    refundRate: orderedGmvXof > 0 ? refundsXof / orderedGmvXof : 0,
    activeCustomersCount: new Set(orders.map((o) => o.customerPhone)).size,
    afterSalesCount: subOrders.filter((s) =>
      s.status.startsWith('RETURN_') || s.status.startsWith('DISPUTE_')
    ).length,
    topProducts: (() => {
      const map = new Map<string, { name: string; qtySold: number; revenueXof: number }>();
      for (const s of activeSubs) {
        const entry = map.get(s.productId) || { name: s.productNameSnapshot, qtySold: 0, revenueXof: 0 };
        entry.qtySold += s.quantity;
        entry.revenueXof += s.unitPublicPriceXof * s.quantity;
        map.set(s.productId, entry);
      }
      return Array.from(map.entries())
        .map(([productId, v]) => ({ productId, ...v }))
        .sort((a, b) => b.qtySold - a.qtySold)
        .slice(0, 5);
    })(),
    categoryShares: (() => {
      const totalSales = Array.from(catMap.values()).reduce((sum, c) => sum + c.salesXof, 0);
      return Array.from(catMap.values())
        .filter((c) => c.salesXof > 0)
        .map((c) => ({
          name: c.name,
          sharePct: totalSales > 0 ? Math.round((c.salesXof / totalSales) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.sharePct - a.sharePct);
    })(),
  };
}
