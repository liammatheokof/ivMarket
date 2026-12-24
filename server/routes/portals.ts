import express from 'express';
import { z } from 'zod';
import {
  ALLOWED_SUBORDER_TRANSITIONS,
  DELIVERY_FAILURE_REASON_LABELS,
  type DeliveryFailureEntry,
  type DeliveryFailureReason,
  type OrderStatus,
} from '../../shared/types.ts';
import { generateId, loadState, withTransaction } from '../store.ts';
import { availableToSell, isOfferStale, recomputeOrderOverallStatus } from '../engine.ts';
import { pushAudit } from '../lib/audit.ts';
import { collectCashAtDelivery, cashDueOnDelivery, orderCashRemainingXof } from '../lib/deliveryCollection.ts';
import { computeCashRegister } from '../lib/cashRegister.ts';
import { savePrivateProofPhoto } from '../lib/proofStorage.ts';
import { requirePermission } from '../middleware/auth.ts';

export const portalsRouter = express.Router();

function maskCustomerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'Client';
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase() + '.';
  return `${parts[0]} ${parts[1].slice(0, 1).toUpperCase()}.`;
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `•••• ${digits.slice(-4)}`;
}

// =============================================================================
// PORTAIL FOURNISSEUR (DIGITAL_PORTAL) — Isolation stricte sur req.auth.supplierId
// Ne jamais exposer : offres concurrentes, prix publics, marges, adresse client
// complète ou totaux globaux d'une commande multi-fournisseurs.
// =============================================================================

portalsRouter.get('/supplier/overview', requirePermission('supplier_portal'), (req, res) => {
  const supplierId = req.auth!.supplierId;
  if (!supplierId) {
    res.status(403).json({
      error: 'Aucun fournisseur n’est rattaché à ce compte portail. Contactez l’administrateur.',
    });
    return;
  }

  const state = loadState();
  const supplier = state.suppliers.find((s) => s.id === supplierId);
  if (!supplier) {
    res.status(404).json({ error: 'Fiche fournisseur introuvable.' });
    return;
  }

  const ownOffers = state.offers
    .filter((o) => o.supplierId === supplierId)
    .map((o) => {
      const product = state.products.find((p) => p.id === o.productId);
      return {
        id: o.id,
        productId: o.productId,
        productName: product?.name || 'Produit',
        productSku: product?.sku || '',
        productBrand: product?.brand || '',
        productImageUrl: product?.imageUrl || null,
        supplierReference: o.supplierReference,
        purchasePriceXof: o.purchasePriceXof,
        declaredQty: o.declaredQty,
        verifiedQty: o.verifiedQty,
        reservedQty: o.reservedQty,
        availableToSell: availableToSell(o),
        stockStatus: o.stockStatus,
        isStale: isOfferStale(o, state),
        preparationDelayHours: o.preparationDelayHours,
        isActive: o.isActive,
        lastStockCheckAt: o.lastStockCheckAt,
        updatedAt: o.updatedAt,
      };
    });

  const ownSubOrders = state.subOrders
    .filter((s) => s.assignedSupplierId === supplierId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((s) => {
      const order = state.orders.find((o) => o.id === s.orderId);
      const courier = s.courierId ? state.couriers.find((c) => c.id === s.courierId) : null;
      return {
        id: s.id,
        reference: s.reference,
        productNameSnapshot: s.productNameSnapshot,
        variantLabel: s.variantLabel,
        quantity: s.quantity,
        unitPurchasePriceSnapshotXof: s.unitPurchasePriceSnapshotXof,
        supplierTotalCostXof: s.supplierTotalCostXof,
        stockReserved: s.stockReserved,
        status: s.status,
        rejectionReason: s.rejectionReason,
        customerDisplay: order ? maskCustomerName(order.customerName) : 'Client',
        customerPhoneMasked: order ? maskPhone(order.customerPhone) : '••••',
        destinationCommune: order?.commune || 'Abidjan',
        courierName: courier?.name || null,
        courierPhone: courier?.phone || null,
        settlementId: s.settlementId,
        deliveredAt: s.deliveredAt,
        returnSummary: s.returnInfo
          ? {
              condition: s.returnInfo.condition,
              reason: s.returnInfo.reason,
              restockOffer: s.returnInfo.restockOffer,
              receivedAt: s.returnInfo.receivedAt,
              rejectedAt: s.returnInfo.rejectedAt ?? null,
            }
          : null,
        disputeSummary: s.disputeInfo
          ? {
              category: s.disputeInfo.category ?? 'OTHER',
              reason: s.disputeInfo.reason,
              resolution: s.disputeInfo.resolution,
              resolvedAt: s.disputeInfo.resolvedAt,
            }
          : null,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    });

  const ownSettlements = state.settlements
    .filter((st) => st.supplierId === supplierId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((st) => ({
      id: st.id,
      reference: st.reference,
      amountXof: st.amountXof,
      paymentMethod: st.paymentMethod,
      paymentReference: st.paymentReference,
      status: st.status,
      subOrderCount: st.subOrderIds.length,
      createdAt: st.createdAt,
      paidAt: st.paidAt,
    }));

  const dueBalanceXof = ownSubOrders
    .filter(
      (sub) =>
        ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status) &&
        !sub.settlementId
    )
    .reduce((sum, sub) => sum + sub.supplierTotalCostXof, 0);

  const paidTotalXof = ownSettlements
    .filter((st) => st.status === 'PAID')
    .reduce((sum, st) => sum + st.amountXof, 0);

  res.json({
    supplier: {
      id: supplier.id,
      code: supplier.code,
      businessName: supplier.businessName,
      managerName: supplier.managerName,
      commune: supplier.commune,
      address: supplier.address,
      status: supplier.status,
      operatingMode: supplier.operatingMode,
    },
    kpis: {
      activeOffersCount: ownOffers.filter((o) => o.isActive).length,
      pendingConfirmationCount: ownSubOrders.filter((s) => s.status === 'AWAITING_SUPPLIER_CONFIRMATION').length,
      toPrepareCount: ownSubOrders.filter((s) => ['SUPPLIER_CONFIRMED', 'PREPARING'].includes(s.status)).length,
      dueBalanceXof,
      paidTotalXof,
    },
    offers: ownOffers,
    subOrders: ownSubOrders,
    settlements: ownSettlements,
  });
});

portalsRouter.patch('/supplier/offers/:id/stock', requirePermission('supplier_portal'), async (req, res) => {
  const supplierId = req.auth!.supplierId;
  if (!supplierId) {
    res.status(403).json({ error: 'Compte portail non rattaché à un fournisseur.' });
    return;
  }

  const schema = z.object({
    declaredQty: z.coerce.number().int().min(0).max(100000),
    stockStatus: z.enum(['AVAILABLE', 'LOW_STOCK', 'OUT_OF_STOCK', 'PAUSED']).optional(),
    note: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Mise à jour de stock invalide.' });
    return;
  }

  try {
    const updated = await withTransaction((state) => {
      const offer = state.offers.find((o) => o.id === req.params.id);
      if (!offer || offer.supplierId !== supplierId) {
        throw Object.assign(new Error('Offre introuvable ou accès non autorisé.'), { status: 404 });
      }
      const now = new Date().toISOString();
      const prevDeclared = offer.declaredQty;
      const prevVerified = offer.verifiedQty;
      offer.declaredQty = parsed.data.declaredQty;
      if (parsed.data.stockStatus) {
        offer.stockStatus = parsed.data.stockStatus;
      } else {
        offer.stockStatus =
          offer.declaredQty <= 0 ? 'OUT_OF_STOCK' : offer.declaredQty <= 5 ? 'LOW_STOCK' : 'AVAILABLE';
      }
      if (offer.stockStatus === 'OUT_OF_STOCK') {
        offer.verifiedQty = 0;
      }
      offer.lastStockCheckAt = now;
      offer.lastStockCheckSource = 'PORTAL';
      offer.lastUpdatedBy = req.auth!.displayName;
      offer.updatedAt = now;

      state.inventoryEvents.unshift({
        id: generateId('iev'),
        offerId: offer.id,
        supplierId: offer.supplierId,
        productId: offer.productId,
        type: offer.stockStatus === 'OUT_OF_STOCK' ? 'OUT_OF_STOCK' : 'DECLARED_UPDATE',
        previousDeclaredQty: prevDeclared,
        newDeclaredQty: offer.declaredQty,
        previousVerifiedQty: prevVerified,
        newVerifiedQty: offer.verifiedQty,
        previousReservedQty: offer.reservedQty,
        newReservedQty: offer.reservedQty,
        source: 'PORTAL',
        actor: req.auth!.displayName,
        note: parsed.data.note || 'Stock mis à jour depuis le portail fournisseur.',
        createdAt: now,
      });

      pushAudit(
        state,
        'SUPPLIER_PORTAL_STOCK_UPDATE',
        'INVENTORY',
        offer.id,
        `Portail fournisseur : stock déclaré ${prevDeclared} → ${offer.declaredQty} (${offer.stockStatus}).`,
        `${prevDeclared}`,
        `${offer.declaredQty}`,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );

      return {
        id: offer.id,
        declaredQty: offer.declaredQty,
        verifiedQty: offer.verifiedQty,
        reservedQty: offer.reservedQty,
        stockStatus: offer.stockStatus,
        updatedAt: offer.updatedAt,
      };
    });
    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

portalsRouter.post('/supplier/suborders/:id/respond', requirePermission('supplier_portal'), async (req, res) => {
  const supplierId = req.auth!.supplierId;
  if (!supplierId) {
    res.status(403).json({ error: 'Compte portail non rattaché à un fournisseur.' });
    return;
  }

  const schema = z.object({
    action: z.enum(['CONFIRM', 'REJECT', 'PREPARING', 'READY_FOR_PICKUP']),
    note: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Action fournisseur invalide.' });
    return;
  }

  const targetMap: Record<'CONFIRM' | 'REJECT' | 'PREPARING' | 'READY_FOR_PICKUP', OrderStatus> = {
    CONFIRM: 'SUPPLIER_CONFIRMED',
    REJECT: 'SUPPLIER_REJECTED',
    PREPARING: 'PREPARING',
    READY_FOR_PICKUP: 'READY_FOR_PICKUP',
  };

  try {
    const updated = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub || sub.assignedSupplierId !== supplierId) {
        throw Object.assign(new Error('Sous-commande introuvable ou accès non autorisé.'), { status: 404 });
      }
      const target = targetMap[parsed.data.action];
      const allowed = ALLOWED_SUBORDER_TRANSITIONS[sub.status] || [];
      if (!allowed.includes(target)) {
        throw Object.assign(new Error(`Transition impossible depuis ${sub.status} vers ${target}.`), { status: 400 });
      }

      const now = new Date().toISOString();
      const prevStatus = sub.status;

      if (target === 'SUPPLIER_CONFIRMED') {
        const offer = state.offers.find((o) => o.id === sub.assignedOfferId && o.supplierId === supplierId);
        if (!offer) {
          throw Object.assign(new Error('Offre fournisseur introuvable.'), { status: 404 });
        }
        const free = Math.max(0, (offer.verifiedQty > 0 ? offer.verifiedQty : offer.declaredQty) - offer.reservedQty);
        if (free < sub.quantity) {
          throw Object.assign(
            new Error(`Stock insuffisant (${free} disponible(s) pour ${sub.quantity} demandée(s)).`),
            { status: 409 }
          );
        }
        const prevReserved = offer.reservedQty;
        const prevVerified = offer.verifiedQty;
        offer.verifiedQty = Math.max(offer.verifiedQty, offer.declaredQty);
        offer.reservedQty += sub.quantity;
        offer.lastStockCheckAt = now;
        offer.lastStockCheckSource = 'PORTAL';
        const remaining = offer.verifiedQty - offer.reservedQty;
        offer.stockStatus = remaining <= 0 ? 'RESERVED' : remaining <= 5 ? 'LOW_STOCK' : 'AVAILABLE';
        offer.updatedAt = now;
        sub.stockReserved = true;

        state.inventoryEvents.unshift({
          id: generateId('iev'),
          offerId: offer.id,
          supplierId: offer.supplierId,
          productId: offer.productId,
          type: 'RESERVE',
          previousDeclaredQty: offer.declaredQty,
          newDeclaredQty: offer.declaredQty,
          previousVerifiedQty: prevVerified,
          newVerifiedQty: offer.verifiedQty,
          previousReservedQty: prevReserved,
          newReservedQty: offer.reservedQty,
          source: 'PORTAL',
          actor: req.auth!.displayName,
          note: `Confirmation fournisseur via portail pour ${sub.reference}.`,
          createdAt: now,
        });
      }

      if (target === 'SUPPLIER_REJECTED') {
        const offer = sub.assignedOfferId
          ? state.offers.find((o) => o.id === sub.assignedOfferId && o.supplierId === supplierId)
          : null;
        if (offer) {
          if (sub.stockReserved) offer.reservedQty = Math.max(0, offer.reservedQty - sub.quantity);
          offer.stockStatus = 'OUT_OF_STOCK';
          offer.verifiedQty = 0;
          offer.declaredQty = 0;
          offer.lastStockCheckAt = now;
          offer.lastStockCheckSource = 'PORTAL';
          offer.updatedAt = now;
        }
        sub.stockReserved = false;
        if (!sub.rejectedSupplierIds.includes(supplierId)) {
          sub.rejectedSupplierIds.push(supplierId);
        }
        sub.rejectionReason = parsed.data.note || 'Indisponibilité signalée depuis le portail fournisseur.';
      }

      sub.status = target;
      sub.updatedAt = now;
      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: target,
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note: parsed.data.note || `Action portail fournisseur : ${parsed.data.action}.`,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'SUPPLIER_PORTAL_ORDER_ACTION',
        'SUB_ORDER',
        sub.id,
        `Portail fournisseur : ${sub.reference} ${prevStatus} → ${target}.`,
        prevStatus,
        target,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );

      return { id: sub.id, reference: sub.reference, status: sub.status, stockReserved: sub.stockReserved };
    });

    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

// =============================================================================
// PORTAIL LIVREUR (COURIER) — Isolation stricte sur req.auth.courierId
// Ne jamais exposer : prix d'achat fournisseur, marges ou règlements.
// =============================================================================

portalsRouter.get('/courier/overview', requirePermission('courier_portal'), (req, res) => {
  const courierId = req.auth!.courierId;
  if (!courierId) {
    res.status(403).json({
      error: 'Aucun profil livreur n’est rattaché à ce compte portail. Contactez l’administrateur.',
    });
    return;
  }

  const state = loadState();
  const courier = state.couriers.find((c) => c.id === courierId);
  if (!courier) {
    res.status(404).json({ error: 'Fiche livreur introuvable.' });
    return;
  }

  const assigned = state.subOrders
    .filter((s) => s.courierId === courierId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((s) => {
      const order = state.orders.find((o) => o.id === s.orderId);
      const supplier = s.assignedSupplierId
        ? state.suppliers.find((sup) => sup.id === s.assignedSupplierId)
        : null;
      const dueOnThisDeliveryXof = cashDueOnDelivery(state, s);
      const orderRemainingXof = order ? orderCashRemainingXof(state, order) : 0;

      return {
        id: s.id,
        reference: s.reference,
        orderReference: order?.reference || '',
        productNameSnapshot: s.productNameSnapshot,
        variantLabel: s.variantLabel,
        quantity: s.quantity,
        status: s.status,
        pickup: supplier
          ? {
              businessName: supplier.businessName,
              phone: supplier.phonePrimary,
              commune: supplier.commune,
              address: supplier.address,
            }
          : null,
        delivery: order
          ? {
              customerName: order.customerName,
              customerPhone: order.customerPhone,
              commune: order.commune,
              addressLandmark: order.addressLandmark,
              paymentMethod: order.paymentMethod,
              /** Espèces à encaisser lors de cette livraison (0 si dû à une autre). */
              codAmountToCollectXof: dueOnThisDeliveryXof,
              /** Reste dû sur la commande complète, pour information. */
              orderCashRemainingXof: orderRemainingXof,
              cashDueOnThisDelivery: dueOnThisDeliveryXof > 0,
            }
          : null,
        deliveryAttempts: s.deliveryAttempts || 0,
        returnPickupNeeded: s.status === 'RETURN_REQUESTED',
        lastFailure: s.deliveryFailureHistory?.[0] || null,
        disputeSummary: s.disputeInfo
          ? {
              category: s.disputeInfo.category ?? 'OTHER',
              reason: s.disputeInfo.reason,
              resolvedAt: s.disputeInfo.resolvedAt,
            }
          : null,
        proofOfDelivery: s.proofOfDelivery
          ? {
              recipientName: s.proofOfDelivery.recipientName,
              photoUrl: s.proofOfDelivery.photoUrl,
              capturedAt: s.proofOfDelivery.capturedAt,
            }
          : null,
        deliveredAt: s.deliveredAt,
        updatedAt: s.updatedAt,
      };
    });

  const activeDeliveries = assigned.filter((s) =>
    ['READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(s.status)
  );
  const completedToday = assigned.filter((s) => {
    if (!s.deliveredAt) return false;
    return s.deliveredAt.slice(0, 10) === new Date().toISOString().slice(0, 10);
  });

  const cashPosition = computeCashRegister(state, { movementsLimit: 20 }).couriers.find(
    (c) => c.courierId === courier.id
  );

  res.json({
    courier: {
      id: courier.id,
      name: courier.name,
      phone: courier.phone,
      vehicle: courier.vehicle,
      communes: courier.communes,
    },
    cash: cashPosition
      ? {
          balanceXof: cashPosition.balanceXof,
          cashLimitXof: cashPosition.cashLimitXof,
          floatXof: cashPosition.floatXof,
          cashInHandsXof: cashPosition.cashInHandsXof,
          capacityXof: cashPosition.capacityXof,
          isSuspended: cashPosition.isSuspended,
          suspensionReason: cashPosition.suspensionReason,
          overLimitXof: cashPosition.overLimitXof,
          isOverLimit: cashPosition.isOverLimit,
          heldHours: cashPosition.heldHours,
          heldPaymentsCount: cashPosition.heldPaymentsCount,
          remittances: (state.cashMovements || [])
            .filter((m) => m.courierId === courier.id)
            .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
            .slice(0, 8)
            .map((m) => ({
              id: m.id,
              type: m.type,
              amountXof: m.amountXof,
              reference: m.reference,
              occurredAt: m.occurredAt,
            })),
        }
      : null,
    receipts: (state.receipts || [])
      .filter((r) => r.courierId === courier.id)
      .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime())
      .slice(0, 10)
      .map((r) => ({
        number: r.number,
        orderReference: r.orderReference,
        customerName: r.customerName,
        amountPaidXof: r.amountPaidXof,
        changeGivenXof: r.changeGivenXof,
        issuedAt: r.issuedAt,
        status: r.status,
        verificationCode: r.verificationCode,
        printUrl: `/api/v1/public/receipts/${r.number}/print`,
      })),
    kpis: {
      toPickupCount: assigned.filter((s) => s.status === 'READY_FOR_PICKUP').length,
      inTransitCount: assigned.filter((s) => ['PICKED_UP', 'IN_TRANSIT'].includes(s.status)).length,
      deliveredTodayCount: completedToday.length,
      codToCollectCount: activeDeliveries.filter((s) => (s.delivery?.codAmountToCollectXof || 0) > 0).length,
    },
    deliveries: assigned,
  });
});

portalsRouter.post('/courier/suborders/:id/status', requirePermission('courier_portal'), async (req, res) => {
  const courierId = req.auth!.courierId;
  if (!courierId) {
    res.status(403).json({ error: 'Compte portail non rattaché à un livreur.' });
    return;
  }

  const schema = z.object({
    toStatus: z.enum(['PICKED_UP', 'IN_TRANSIT']),
    note: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Statut livreur invalide.' });
    return;
  }

  try {
    const updated = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub || sub.courierId !== courierId) {
        throw Object.assign(new Error('Course introuvable ou non attribuée à ce livreur.'), { status: 404 });
      }
      const allowed = ALLOWED_SUBORDER_TRANSITIONS[sub.status] || [];
      if (!allowed.includes(parsed.data.toStatus)) {
        throw Object.assign(
          new Error(`Transition impossible depuis ${sub.status} vers ${parsed.data.toStatus}.`),
          { status: 400 }
        );
      }

      const now = new Date().toISOString();
      const prevStatus = sub.status;
      sub.status = parsed.data.toStatus;
      sub.updatedAt = now;
      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: parsed.data.toStatus,
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note: parsed.data.note || `Mise à jour livreur : ${parsed.data.toStatus}.`,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'COURIER_PORTAL_STATUS',
        'SUB_ORDER',
        sub.id,
        `Portail livreur : ${sub.reference} ${prevStatus} → ${parsed.data.toStatus}.`,
        prevStatus,
        parsed.data.toStatus,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return { id: sub.id, reference: sub.reference, status: sub.status };
    });

    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

portalsRouter.post('/courier/suborders/:id/deliver', requirePermission('courier_portal'), async (req, res) => {
  const courierId = req.auth!.courierId;
  if (!courierId) {
    res.status(403).json({ error: 'Compte portail non rattaché à un livreur.' });
    return;
  }

  const schema = z.object({
    recipientName: z.string().trim().min(2, 'Nom du réceptionnaire requis.').max(120),
    confirmationCode: z.string().trim().min(4, 'Code client à 4 chiffres requis.').max(12),
    note: z.string().trim().max(300).optional().default(''),
    photoDataUrl: z.string().max(5_000_000).nullable().optional().default(null),
    /** Espèces remises par le client (C2 : l'encaissement se fait à la livraison). */
    cashReceivedXof: z.coerce.number().int().min(0).max(50_000_000).optional().default(0),
    /** Monnaie rendue au client ; le livreur conserve le net. */
    changeGivenXof: z.coerce.number().int().min(0).max(50_000_000).optional().default(0),
    /** Le client a refusé de payer : livraison acceptée, encaissement non soldé. */
    cashRefused: z.boolean().optional().default(false),
    refusalReason: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Preuve de livraison invalide.' });
    return;
  }

  let savedPhotoUrl: string | null = null;
  if (parsed.data.photoDataUrl) {
    try {
      const saved = await savePrivateProofPhoto(parsed.data.photoDataUrl, 'pod', String(req.params.id));
      savedPhotoUrl = saved.url;
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Photo justificative invalide.' });
      return;
    }
  }

  try {
    const updated = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub || sub.courierId !== courierId) {
        throw Object.assign(new Error('Course introuvable ou non attribuée à ce livreur.'), { status: 404 });
      }
      if (!['PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(sub.status)) {
        throw Object.assign(new Error(`Livraison impossible depuis le statut ${sub.status}.`), { status: 400 });
      }
      if (parsed.data.confirmationCode.trim() !== sub.deliveryConfirmationCode) {
        throw Object.assign(new Error('Code de confirmation client incorrect.'), { status: 400 });
      }

      const now = new Date().toISOString();
      const prevStatus = sub.status;
      sub.proofOfDelivery = {
        recipientName: parsed.data.recipientName,
        confirmationCode: parsed.data.confirmationCode.trim(),
        photoUrl: savedPhotoUrl ?? sub.proofOfDelivery?.photoUrl ?? null,
        note: parsed.data.note,
        capturedBy: req.auth!.displayName,
        capturedAt: now,
      };
      // C2 — l'encaissement est saisi par celui qui prend l'argent.
      const collection = collectCashAtDelivery(state, {
        sub,
        courierId,
        courierName: state.couriers.find((c) => c.id === courierId)?.name || req.auth!.displayName,
        cashReceivedXof: parsed.data.cashReceivedXof,
        changeGivenXof: parsed.data.changeGivenXof,
        cashRefused: parsed.data.cashRefused,
        refusalReason: parsed.data.refusalReason,
        actor: req.auth!.displayName,
        now,
      });

      sub.deliveredAt = sub.deliveredAt || now;
      if (sub.stockReserved && sub.assignedOfferId) {
        const offer = state.offers.find((o) => o.id === sub.assignedOfferId);
        if (offer) {
          offer.reservedQty = Math.max(0, offer.reservedQty - sub.quantity);
          offer.declaredQty = Math.max(0, offer.declaredQty - sub.quantity);
          offer.verifiedQty = Math.max(0, offer.verifiedQty - sub.quantity);
          offer.updatedAt = now;
        }
        sub.stockReserved = false;
      }
      sub.status = 'DELIVERED';
      sub.updatedAt = now;

      const order = state.orders.find((o) => o.id === sub.orderId);
      if (
        order &&
        !state.ledger.some((l) => l.entryType === 'LOGISTICS_COST' && l.reference === `LOG-${sub.reference}`)
      ) {
        state.ledger.unshift({
          id: generateId('led'),
          direction: 'OUTFLOW',
          entryType: 'LOGISTICS_COST',
          amountXof: sub.pickupFeeAllocatedXof,
          reference: `LOG-${sub.reference}`,
          orderId: sub.orderId,
          supplierId: null,
          description: `Coût course livreur (${sub.reference}) — ${order.commune}`,
          actor: req.auth!.displayName,
          createdAt: now,
        });
      }

      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: 'DELIVERED',
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note: [
          `Livré par portail livreur (reçu par ${parsed.data.recipientName}${savedPhotoUrl ? ', photo jointe' : ''}).`,
          collection.refused
            ? `Encaissement refusé par le client : ${parsed.data.refusalReason.trim()}.`
            : collection.netXof > 0
              ? `Espèces encaissées : ${collection.netXof} FCFA${collection.changeGivenXof > 0 ? ` (monnaie rendue : ${collection.changeGivenXof} FCFA)` : ''}.`
              : null,
        ]
          .filter(Boolean)
          .join(' '),
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'COURIER_PORTAL_DELIVERED',
        'SUB_ORDER',
        sub.id,
        [
          `Course livrée via portail : ${sub.reference} (reçu par ${parsed.data.recipientName}).`,
          collection.netXof > 0 ? `Encaissement ${collection.netXof} FCFA.` : null,
          collection.refused ? 'Refus de paiement.' : null,
        ]
          .filter(Boolean)
          .join(' '),
        prevStatus,
        'DELIVERED',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return {
        id: sub.id,
        reference: sub.reference,
        status: sub.status,
        photoUrl: savedPhotoUrl,
        cash: {
          dueXof: collection.dueXof,
          receivedXof: collection.receivedXof,
          changeGivenXof: collection.changeGivenXof,
          netXof: collection.netXof,
          refused: collection.refused,
          paymentStatus: collection.paymentStatus,
          courierBalanceAfterXof: collection.courierBalanceAfterXof,
          overLimit: collection.overLimit,
        },
        receipt: collection.receipt,
      };
    });

    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

portalsRouter.post('/courier/suborders/:id/failure', requirePermission('courier_portal'), async (req, res) => {
  const courierId = req.auth!.courierId;
  if (!courierId) {
    res.status(403).json({ error: 'Compte portail non rattaché à un livreur.' });
    return;
  }

  const schema = z.object({
    reason: z.enum([
      'NO_ANSWER',
      'CUSTOMER_UNAVAILABLE',
      'WRONG_ADDRESS',
      'REFUSED_CASH',
      'REFUSED_PRODUCT',
      'RESCHEDULED',
      'OTHER',
    ]),
    note: z.string().trim().max(300).optional().default(''),
    rescheduledFor: z.string().trim().max(40).nullable().optional().default(null),
    markDisputed: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Signalement d’échec invalide.' });
    return;
  }

  try {
    const updated = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub || sub.courierId !== courierId) {
        throw Object.assign(new Error('Course introuvable ou non attribuée à ce livreur.'), { status: 404 });
      }
      if (!['READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(sub.status)) {
        throw Object.assign(new Error(`Signalement non applicable au statut ${sub.status}.`), { status: 400 });
      }

      const now = new Date().toISOString();
      const prevStatus = sub.status;
      const entry: DeliveryFailureEntry = {
        id: generateId('df'),
        reason: parsed.data.reason as DeliveryFailureReason,
        note: parsed.data.note || DELIVERY_FAILURE_REASON_LABELS[parsed.data.reason as DeliveryFailureReason],
        rescheduledFor: parsed.data.rescheduledFor || null,
        feeXof: 0,
        actor: req.auth!.displayName,
        createdAt: now,
      };
      if (!Array.isArray(sub.deliveryFailureHistory)) sub.deliveryFailureHistory = [];
      sub.deliveryFailureHistory.unshift(entry);
      sub.deliveryAttempts = (sub.deliveryAttempts || 0) + 1;
      sub.updatedAt = now;

      if (parsed.data.markDisputed && ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('DISPUTED')) {
        sub.status = 'DISPUTED';
        sub.disputeInfo = {
          reason: entry.note,
          category: 'DELIVERY_FAILURE',
          openedBy: 'COURIER',
          openedAt: now,
          resolution: null,
          resolutionStatus: null,
          resolvedAt: null,
          evidencePhotoUrl: null,
        };
      }

      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: sub.status,
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note: `Tentative #${sub.deliveryAttempts} échouée (portail livreur) : ${DELIVERY_FAILURE_REASON_LABELS[entry.reason]}${parsed.data.markDisputed ? ' — escaladée en litige.' : '.'}`,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'COURIER_PORTAL_FAILURE',
        'SUB_ORDER',
        sub.id,
        `Portail livreur : échec #${sub.deliveryAttempts} sur ${sub.reference} (${DELIVERY_FAILURE_REASON_LABELS[entry.reason]}${sub.status === 'DISPUTED' ? ', litige ouvert' : ''}).`,
        prevStatus,
        sub.status,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return { id: sub.id, reference: sub.reference, status: sub.status, deliveryAttempts: sub.deliveryAttempts };
    });

    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});
