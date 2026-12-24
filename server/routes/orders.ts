import express from 'express';
import { z } from 'zod';
import type { OrderStatus, PaymentMethod } from '../../shared/types.ts';
import { ALLOWED_SUBORDER_TRANSITIONS } from '../../shared/types.ts';
import { generateId, isSupabaseActive, loadState, refreshSupabaseBridge, withTransaction } from '../store.ts';
import { callAtomicSuborderRpc } from '../supabase.ts';
import { buildWhatsAppTemplate, rankSupplierCandidates, recomputeOrderOverallStatus } from '../engine.ts';
import { pushAudit } from '../lib/audit.ts';
import { assertCourierCanTakeCash } from '../lib/cashRegister.ts';
import { requireBackOfficeAuth, requirePermission } from '../middleware/auth.ts';
import { ordersExtrasRouter } from './ordersExtras.ts';

export const ordersRouter = express.Router();
ordersRouter.use(ordersExtrasRouter);

ordersRouter.post('/orders', requirePermission('orders'), async (req, res) => {
  const schema = z.object({
    customerName: z.string().min(2).max(120),
    customerPhone: z.string().min(8).max(30),
    commune: z.string().min(2).max(60),
    addressLandmark: z.string().min(4).max(240),
    paymentMethod: z.enum(['COD'], {
      message: 'Seul le paiement en espèces à la livraison est accepté.',
    }),
    items: z
      .array(
        z.object({
          productId: z.string().min(1),
          variantLabel: z.string().max(80).optional().default('Standard'),
          quantity: z.coerce.number().int().min(1).max(50),
        })
      )
      .min(1),
    notes: z.string().max(300).optional().default(''),
    autoAssignMode: z.enum(['MANUAL', 'PRIORITY', 'AUTO_SCORE']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Commande invalide.', details: parsed.error.flatten() });
    return;
  }
  try {
    const created = await withTransaction((state) => {
      const d = parsed.data;
      const now = new Date().toISOString();
      const orderNum = 101 + state.orders.length + Math.floor(Math.random() * 5);
      const ref = `CMD-2026-${orderNum}`;
      const zone = state.deliveryZones.find((z) => z.commune.toLowerCase() === d.commune.toLowerCase());
      const baseCustomerFee = zone ? zone.customerFeeXof : 2000;
      const baseCourierCost = zone ? zone.courierCostXof : 1500;

      const items = d.items.map((item) => {
        const prod = state.products.find((p) => p.id === item.productId);
        if (!prod) throw Object.assign(new Error(`Produit introuvable : ${item.productId}`), { status: 400 });
        return {
          id: generateId('oi'),
          productId: prod.id,
          variantLabel: item.variantLabel || prod.variants[0]?.label || 'Standard',
          productNameSnapshot: prod.name,
          skuSnapshot: prod.sku,
          unitPublicPriceXof: prod.publicPriceXof,
          quantity: item.quantity,
          lineTotalXof: prod.publicPriceXof * item.quantity,
        };
      });

      const subtotalXof = items.reduce((s, i) => s + i.lineTotalXof, 0);
      const feeRule = state.settings.multiSupplierShippingRule;
      const deliveryFeeChargedXof = feeRule === 'PER_SUBORDER' ? baseCustomerFee * items.length : baseCustomerFee;
      const logisticsCostBorneXof =
        feeRule === 'PER_SUBORDER' ? Math.round(baseCourierCost * items.length * 0.85) : baseCourierCost;
      const totalCustomerXof = subtotalXof + deliveryFeeChargedXof;
      const orderId = generateId('ord');

      const mode = d.autoAssignMode || state.settings.defaultAttributionMode;
      const subOrders = items.map((item, idx) => {
        const sub: ReturnType<typeof loadState>['subOrders'][number] = {
          id: generateId('sub'),
          reference: `SUB-${orderNum}-${idx + 1}`,
          orderId,
          orderItemId: item.id,
          productId: item.productId,
          productNameSnapshot: item.productNameSnapshot,
          variantLabel: item.variantLabel,
          quantity: item.quantity,
          unitPublicPriceXof: item.unitPublicPriceXof,
          assignedSupplierId: null,
          assignedOfferId: null,
          attributionModeUsed: null,
          attributionScore: null,
          attributionReason: 'En attente de sélection fournisseur.',
          unitPurchasePriceSnapshotXof: null,
          supplierTotalCostXof: 0,
          stockReserved: false,
          status: 'PENDING',
          rejectionReason: null,
          rejectedSupplierIds: [],
          courierId: null,
          pickupFeeAllocatedXof: Math.round(logisticsCostBorneXof / items.length),
          deliveryConfirmationCode: String(1000 + Math.floor(Math.random() * 8999)),
          deliveredAt: null,
          settlementId: null,
          whatsappLastSentAt: null,
          history: [
            {
              id: generateId('h'),
              fromStatus: null,
              toStatus: 'PENDING',
              actor: req.auth!.displayName,
              role: req.auth!.effectiveRole,
              note: 'Sous-commande créée (aucune réservation sans confirmation fournisseur).',
              createdAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        };

        if (mode !== 'MANUAL') {
          const candidates = rankSupplierCandidates(sub, d.commune, state).filter((c) => !c.disqualifiedReason);
          const pick =
            mode === 'PRIORITY' ? [...candidates].sort((a, b) => a.priority - b.priority)[0] : candidates[0];
          if (pick) {
            sub.assignedSupplierId = pick.supplierId;
            sub.assignedOfferId = pick.offerId;
            sub.attributionModeUsed = mode;
            sub.attributionScore = pick.score;
            sub.attributionReason =
              mode === 'PRIORITY'
                ? `Pré-affecté au fournisseur prioritaire P${pick.priority} (vérification disponibilité requise).`
                : `Pré-affecté par score multi-critères (${pick.score}/100) — vérification disponibilité requise.`;
            sub.unitPurchasePriceSnapshotXof = pick.purchasePriceXof;
            sub.supplierTotalCostXof = pick.purchasePriceXof * sub.quantity;
            sub.status = 'AWAITING_SUPPLIER_CONFIRMATION';
            sub.history.push({
              id: generateId('h'),
              fromStatus: 'PENDING',
              toStatus: 'AWAITING_SUPPLIER_CONFIRMATION',
              actor: 'Moteur d’attribution',
              role: req.auth!.effectiveRole,
              note: sub.attributionReason,
              createdAt: now,
            });
          }
        }
        return sub;
      });

      const order = {
        id: orderId,
        reference: ref,
        customerName: d.customerName.trim(),
        customerPhone: d.customerPhone.trim(),
        commune: d.commune.trim(),
        addressLandmark: d.addressLandmark.trim(),
        paymentMethod: d.paymentMethod as PaymentMethod,
        items,
        subtotalXof,
        deliveryFeeChargedXof,
        discountXof: 0,
        refundedXof: 0,
        totalCustomerXof,
        logisticsCostBorneXof,
        overallStatus: 'PENDING' as OrderStatus,
        notes: d.notes.trim(),
        createdAt: now,
        updatedAt: now,
      };

      // Espèces uniquement : aucun frais de passerelle.
      const paymentFeePct = 0;
      const payment = {
        id: generateId('pay'),
        orderId,
        orderReference: ref,
        method: order.paymentMethod,
        expectedAmountXof: totalCustomerXof,
        collectedAmountXof: 0,
        paymentFeeXof: Math.round((totalCustomerXof * paymentFeePct) / 100),
        varianceXof: -totalCustomerXof,
        courierId: null,
        receivedBy: null,
        reference: `${order.paymentMethod}-${orderNum}`,
        status: 'PENDING' as const,
        collectedAt: null,
        remittedAt: null,
        verifiedBy: null,
        note: 'Paiement en espèces attendu à la livraison.',
        createdAt: now,
      };

      state.orders.unshift(order);
      state.subOrders.unshift(...subOrders);
      state.payments.unshift(payment);
      recomputeOrderOverallStatus(orderId, state);

      pushAudit(
        state,
        'ORDER_CREATED',
        'ORDER',
        orderId,
        `Nouvelle commande ${ref} (${items.length} sous-commande(s), ${totalCustomerXof} FCFA).`,
        null,
        order.overallStatus,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return { order, subOrders, payment };
    });
    res.status(201).json(created);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

ordersRouter.get('/suborders/:id/candidates', requireBackOfficeAuth, (req, res) => {
  const state = loadState();
  const sub = state.subOrders.find((s) => s.id === req.params.id);
  if (!sub) {
    res.status(404).json({ error: 'Sous-commande introuvable.' });
    return;
  }
  const order = state.orders.find((o) => o.id === sub.orderId);
  const candidates = rankSupplierCandidates(sub, order?.commune || 'Plateau', state);
  res.json({ candidates });
});

ordersRouter.post('/suborders/:id/assign', requirePermission('orders'), async (req, res) => {
  const schema = z.object({
    offerId: z.string().min(1),
    mode: z.enum(['MANUAL', 'PRIORITY', 'AUTO_SCORE']).default('MANUAL'),
    reason: z.string().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Attribution invalide.' });
    return;
  }
  try {
    if (isSupabaseActive()) {
      const statePreview = loadState();
      const subPreview = statePreview.subOrders.find((s) => s.id === req.params.id);
      const orderPreview = subPreview ? statePreview.orders.find((o) => o.id === subPreview.orderId) : null;
      const candidateScore = subPreview
        ? rankSupplierCandidates(subPreview, orderPreview?.commune || 'Plateau', statePreview).find(
            (c) => c.offerId === parsed.data.offerId
          )?.score ?? null
        : null;

      const rpc = await callAtomicSuborderRpc('assign_suborder_atomic', {
        p_sub_order_id: req.params.id,
        p_offer_id: parsed.data.offerId,
        p_mode: parsed.data.mode,
        p_score: candidateScore,
        p_reason: parsed.data.reason || '',
        p_actor: req.auth!.displayName,
        p_role: req.auth!.effectiveRole,
      });
      if (rpc.invoked) {
        if (rpc.error) {
          throw Object.assign(new Error(rpc.error), { status: 400 });
        }
        await refreshSupabaseBridge(false);
        const refreshedSub = loadState().subOrders.find((s) => s.id === req.params.id);
        res.json(refreshedSub || rpc.data);
        return;
      }
    }

    const result = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub) throw Object.assign(new Error('Sous-commande introuvable.'), { status: 404 });
      if (sub.settlementId) {
        throw Object.assign(new Error('Sous-commande déjà réglée — réattribution interdite.'), { status: 400 });
      }
      const offer = state.offers.find((o) => o.id === parsed.data.offerId);
      if (!offer) throw Object.assign(new Error('Offre fournisseur introuvable.'), { status: 404 });
      const supplier = state.suppliers.find((s) => s.id === offer.supplierId);
      if (!supplier || supplier.status !== 'ACTIVE') {
        throw Object.assign(new Error("Impossible d'attribuer à un fournisseur non actif."), { status: 400 });
      }

      if (sub.stockReserved && sub.assignedOfferId) {
        const oldOffer = state.offers.find((o) => o.id === sub.assignedOfferId);
        if (oldOffer) oldOffer.reservedQty = Math.max(0, oldOffer.reservedQty - sub.quantity);
        sub.stockReserved = false;
      }

      const order = state.orders.find((o) => o.id === sub.orderId);
      const ranked = rankSupplierCandidates(sub, order?.commune || 'Plateau', state);
      const candidate = ranked.find((c) => c.offerId === offer.id);
      const prevStatus = sub.status;
      const now = new Date().toISOString();

      sub.assignedSupplierId = supplier.id;
      sub.assignedOfferId = offer.id;
      sub.attributionModeUsed = parsed.data.mode;
      sub.attributionScore = candidate?.score ?? null;
      sub.attributionReason =
        parsed.data.reason ||
        `Attribué à ${supplier.businessName} (${parsed.data.mode}). Vérification disponibilité obligatoire avant préparation.`;
      sub.unitPurchasePriceSnapshotXof = offer.purchasePriceXof;
      sub.supplierTotalCostXof = offer.purchasePriceXof * sub.quantity;
      sub.rejectionReason = null;
      sub.status = 'AWAITING_SUPPLIER_CONFIRMATION';
      sub.updatedAt = now;
      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: 'AWAITING_SUPPLIER_CONFIRMATION',
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note: sub.attributionReason,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'SUBORDER_ASSIGNED',
        'SUB_ORDER',
        sub.id,
        `Attribution ${sub.reference} → ${supplier.businessName} (PA snapshot: ${offer.purchasePriceXof} FCFA).`,
        prevStatus,
        'AWAITING_SUPPLIER_CONFIRMATION',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return sub;
    });
    res.json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

ordersRouter.post('/suborders/:id/transition', requirePermission('orders'), async (req, res) => {
  const schema = z.object({
    toStatus: z.string().min(1),
    note: z.string().max(300).optional().default(''),
    courierId: z.string().nullable().optional(),
    deliveryConfirmationCode: z.string().max(12).optional(),
    rejectionReason: z.string().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Transition invalide.' });
    return;
  }
  try {
    const targetStatus = parsed.data.toStatus as OrderStatus;
    if (
      isSupabaseActive() &&
      ['SUPPLIER_CONFIRMED', 'SUPPLIER_REJECTED', 'CANCELLED', 'DELIVERED'].includes(targetStatus)
    ) {
      let rpc: Awaited<ReturnType<typeof callAtomicSuborderRpc>> | null = null;
      if (targetStatus === 'SUPPLIER_CONFIRMED') {
        rpc = await callAtomicSuborderRpc('confirm_suborder_atomic', {
          p_sub_order_id: req.params.id,
          p_actor: req.auth!.displayName,
          p_role: req.auth!.effectiveRole,
          p_note: parsed.data.note || '',
        });
      } else if (targetStatus === 'SUPPLIER_REJECTED') {
        rpc = await callAtomicSuborderRpc('reject_suborder_atomic', {
          p_sub_order_id: req.params.id,
          p_reason: parsed.data.rejectionReason || parsed.data.note || '',
          p_actor: req.auth!.displayName,
          p_role: req.auth!.effectiveRole,
        });
      } else if (targetStatus === 'CANCELLED') {
        rpc = await callAtomicSuborderRpc('cancel_suborder_atomic', {
          p_sub_order_id: req.params.id,
          p_actor: req.auth!.displayName,
          p_role: req.auth!.effectiveRole,
          p_note: parsed.data.note || '',
        });
      } else if (targetStatus === 'DELIVERED') {
        rpc = await callAtomicSuborderRpc('deliver_suborder_atomic', {
          p_sub_order_id: req.params.id,
          p_confirmation_code: parsed.data.deliveryConfirmationCode || '',
          p_actor: req.auth!.displayName,
          p_role: req.auth!.effectiveRole,
          p_note: parsed.data.note || '',
        });
      }

      if (rpc?.invoked) {
        if (rpc.error) {
          const statusCode = rpc.error.toLowerCase().includes('stock insuffisant') ? 409 : 400;
          throw Object.assign(new Error(rpc.error), { status: statusCode });
        }
        await refreshSupabaseBridge(false);
        const refreshedSub = loadState().subOrders.find((s) => s.id === req.params.id);
        res.json(refreshedSub || rpc.data);
        return;
      }
    }

    const updated = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub) throw Object.assign(new Error('Sous-commande introuvable.'), { status: 404 });
      const target = parsed.data.toStatus as OrderStatus;
      const allowed = ALLOWED_SUBORDER_TRANSITIONS[sub.status] || [];
      if (!allowed.includes(target)) {
        throw Object.assign(new Error(`Transition interdite : ${sub.status} → ${target}.`), { status: 400 });
      }

      const now = new Date().toISOString();
      const prevStatus = sub.status;

      if (target === 'SUPPLIER_CONFIRMED') {
        if (!sub.assignedOfferId || !sub.assignedSupplierId) {
          throw Object.assign(new Error('Aucun fournisseur attribué pour confirmer.'), { status: 400 });
        }
        const offer = state.offers.find((o) => o.id === sub.assignedOfferId);
        if (!offer) throw Object.assign(new Error('Offre introuvable.'), { status: 404 });
        const free = Math.max(0, (offer.verifiedQty > 0 ? offer.verifiedQty : offer.declaredQty) - offer.reservedQty);
        if (free < sub.quantity) {
          throw Object.assign(
            new Error(`Stock insuffisant pour réserver (${free} dispo pour ${sub.quantity} demandé).`),
            { status: 409 }
          );
        }
        const prevReserved = offer.reservedQty;
        const prevVerified = offer.verifiedQty;
        offer.verifiedQty = Math.max(offer.verifiedQty, offer.declaredQty);
        offer.reservedQty += sub.quantity;
        offer.lastStockCheckAt = now;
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
          source: 'ORDER_CONFIRM',
          actor: req.auth!.displayName,
          note: `Réservation atomique de ${sub.quantity} unité(s) pour ${sub.reference}.`,
          createdAt: now,
        });
      }

      if (target === 'SUPPLIER_REJECTED') {
        if (sub.assignedOfferId) {
          const offer = state.offers.find((o) => o.id === sub.assignedOfferId);
          if (offer) {
            if (sub.stockReserved) offer.reservedQty = Math.max(0, offer.reservedQty - sub.quantity);
            offer.stockStatus = 'OUT_OF_STOCK';
            offer.verifiedQty = 0;
            offer.declaredQty = 0;
            offer.lastStockCheckAt = now;
            offer.updatedAt = now;
          }
        }
        sub.stockReserved = false;
        if (sub.assignedSupplierId && !sub.rejectedSupplierIds.includes(sub.assignedSupplierId)) {
          sub.rejectedSupplierIds.push(sub.assignedSupplierId);
        }
        sub.rejectionReason =
          parsed.data.rejectionReason || parsed.data.note || 'Indisponibilité signalée par le fournisseur.';
      }

      if (target === 'CANCELLED' && sub.stockReserved && sub.assignedOfferId) {
        const offer = state.offers.find((o) => o.id === sub.assignedOfferId);
        if (offer) {
          offer.reservedQty = Math.max(0, offer.reservedQty - sub.quantity);
          offer.stockStatus = offer.verifiedQty - offer.reservedQty <= 5 ? 'LOW_STOCK' : 'AVAILABLE';
          offer.updatedAt = now;
        }
        sub.stockReserved = false;
      }

      if (parsed.data.courierId !== undefined) {
        const nextCourierId = parsed.data.courierId;
        // Garde-fou C1-bis : un livreur ne prend pas une course qu'il ne peut
        // pas porter en espèces (plafond, suspension, inactivité).
        if (nextCourierId && nextCourierId !== sub.courierId && target !== 'DELIVERED') {
          const previewPayment = state.payments.find(
            (p) => p.orderId === sub.orderId && p.method === 'COD'
          );
          const remainingCodXof = previewPayment
            ? Math.max(
                0,
                previewPayment.expectedAmountXof - previewPayment.collectedAmountXof
              )
            : 0;
          assertCourierCanTakeCash(state, nextCourierId, remainingCodXof);
        }
        sub.courierId = nextCourierId;
      }

      if (target === 'DELIVERED') {
        if (
          parsed.data.deliveryConfirmationCode &&
          parsed.data.deliveryConfirmationCode.trim() !== sub.deliveryConfirmationCode
        ) {
          throw Object.assign(
            new Error('Code de confirmation incorrect.'),
            { status: 400 }
          );
        }
        sub.deliveredAt = now;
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
      }

      sub.status = target;
      sub.updatedAt = now;
      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: target,
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note: parsed.data.note || `Statut mis à jour : ${target}`,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'SUBORDER_TRANSITION',
        'SUB_ORDER',
        sub.id,
        `${sub.reference} : ${prevStatus} → ${target}.`,
        prevStatus,
        target,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );

      if (target === 'SUPPLIER_REJECTED' && state.settings.attributionRules?.autoFailoverOnReject) {
        const orderForFailover = state.orders.find((o) => o.id === sub.orderId);
        const candidates = rankSupplierCandidates(sub, orderForFailover?.commune || '', state);
        const best = candidates.find((c) => !c.disqualifiedReason);
        if (best) {
          const prevSup = sub.assignedSupplierId;
          sub.assignedOfferId = best.offerId;
          sub.assignedSupplierId = best.supplierId;
          sub.unitPurchasePriceSnapshotXof = best.purchasePriceXof;
          sub.supplierTotalCostXof = best.purchasePriceXof * sub.quantity;
          sub.attributionModeUsed = 'AUTO_SCORE';
          sub.attributionReason = `Failover automatique vers ${best.supplierName} (score ${best.score}/100, fiabilité ${best.reliabilityRate}%).`;
          sub.status = 'AWAITING_SUPPLIER_CONFIRMATION';
          sub.rejectionReason = null;
          sub.updatedAt = now;
          sub.history.push({
            id: generateId('h'),
            fromStatus: 'SUPPLIER_REJECTED',
            toStatus: 'AWAITING_SUPPLIER_CONFIRMATION',
            actor: 'Moteur BabiSource',
            role: req.auth!.effectiveRole,
            note: `Failover automatique vers ${best.supplierName} (score ${best.score}/100) — confirmation requise.`,
            createdAt: now,
          });
          recomputeOrderOverallStatus(sub.orderId, state);
          pushAudit(
            state,
            'SUBORDER_AUTO_FAILOVER',
            'SUB_ORDER',
            sub.id,
            `Failover automatique ${sub.reference} vers ${best.supplierName}.`,
            prevSup,
            best.supplierId,
            { name: req.auth!.displayName, role: req.auth!.effectiveRole }
          );
        }
      }
      return sub;
    });
    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

ordersRouter.post('/communications/preview', requireBackOfficeAuth, (req, res) => {
  const state = loadState();
  const { supplierId, subOrderId, templateType } = req.body;
  const supplier = state.suppliers.find((s) => s.id === supplierId);
  if (!supplier) {
    res.status(404).json({ error: 'Fournisseur introuvable.' });
    return;
  }
  const sub = subOrderId ? state.subOrders.find((s) => s.id === subOrderId) : null;
  const order = sub ? state.orders.find((o) => o.id === sub.orderId) : null;
  const courier = sub?.courierId ? state.couriers.find((c) => c.id === sub.courierId) : null;
  const message = buildWhatsAppTemplate(templateType || 'ORDER_CONFIRM', supplier, {
    orderRef: order?.reference || sub?.reference,
    productName: sub?.productNameSnapshot,
    variantLabel: sub?.variantLabel,
    quantity: sub?.quantity,
    unitPurchasePriceXof: sub?.unitPurchasePriceSnapshotXof ?? undefined,
    courierName: courier?.name,
    courierPhone: courier?.phone,
  });
  const waUrl = `https://wa.me/${supplier.whatsappNumber}?text=${encodeURIComponent(message)}`;
  res.json({ message, waUrl, phone: supplier.phonePrimary });
});

ordersRouter.post('/communications/log', requirePermission('orders'), async (req, res) => {
  const schema = z.object({
    supplierId: z.string().min(1),
    subOrderId: z.string().nullable().optional().default(null),
    channel: z.enum(['WHATSAPP', 'PHONE', 'SMS']),
    templateType: z.enum(['ORDER_CONFIRM', 'STOCK_CHECK', 'PICKUP_READY', 'SETTLEMENT_NOTICE', 'CUSTOM']),
    message: z.string().min(2).max(1200),
    supplierReply: z.string().max(500).nullable().optional().default(null),
    replyCode: z.enum(['AVAILABLE', 'LOW_STOCK', 'UNAVAILABLE', 'NO_ANSWER']).nullable().optional().default(null),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Journalisation communication invalide.' });
    return;
  }
  const entry = await withTransaction((state) => {
    const now = new Date().toISOString();
    const log = {
      id: generateId('com'),
      ...parsed.data,
      actor: req.auth!.displayName,
      createdAt: now,
    };
    state.communications.unshift(log);
    if (parsed.data.subOrderId) {
      const sub = state.subOrders.find((s) => s.id === parsed.data.subOrderId);
      if (sub) {
        sub.whatsappLastSentAt = now;
        sub.updatedAt = now;
      }
    }
    return log;
  });
  res.status(201).json(entry);
});
