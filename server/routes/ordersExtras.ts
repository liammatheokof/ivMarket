import express from 'express';
import { z } from 'zod';
import {
  ALLOWED_SUBORDER_TRANSITIONS,
  DELIVERY_FAILURE_REASON_LABELS,
  DISPUTE_CATEGORY_LABELS,
  type DeliveryFailureEntry,
  type DeliveryFailureReason,
  type DisputeCategory,
  type OrderStatus,
} from '../../shared/types.ts';
import { generateId, withTransaction } from '../store.ts';
import { recomputeOrderOverallStatus } from '../engine.ts';
import { pushAudit } from '../lib/audit.ts';
import { savePrivateProofPhoto } from '../lib/proofStorage.ts';
import { requireAnyPermission, requirePermission } from '../middleware/auth.ts';

export const ordersExtrasRouter = express.Router();

// 1. Signalement d'échec de livraison (tentative + motif + replanification + coût éventuel)
ordersExtrasRouter.post('/suborders/:id/delivery-failure', requireAnyPermission(['orders', 'aftersales']), async (req, res) => {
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
    feeXof: z.coerce.number().int().min(0).max(50000).optional().default(0),
    markDisputed: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Données d’échec de livraison invalides.' });
    return;
  }

  try {
    const result = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub) throw Object.assign(new Error('Sous-commande introuvable.'), { status: 404 });
      if (!['READY_FOR_PICKUP', 'PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(sub.status)) {
        throw Object.assign(
          new Error(`Échec livraison non applicable au statut actuel (${sub.status}).`),
          { status: 400 }
        );
      }

      const now = new Date().toISOString();
      const d = parsed.data;
      const entry: DeliveryFailureEntry = {
        id: generateId('df'),
        reason: d.reason as DeliveryFailureReason,
        note: d.note || DELIVERY_FAILURE_REASON_LABELS[d.reason as DeliveryFailureReason],
        rescheduledFor: d.rescheduledFor || null,
        feeXof: Math.round(d.feeXof || 0),
        actor: req.auth!.displayName,
        createdAt: now,
      };

      if (!Array.isArray(sub.deliveryFailureHistory)) sub.deliveryFailureHistory = [];
      sub.deliveryFailureHistory.unshift(entry);
      sub.deliveryAttempts = (sub.deliveryAttempts || 0) + 1;
      sub.updatedAt = now;

      if (entry.feeXof > 0) {
        const expRef = `EXP-FAIL-${sub.reference}-${sub.deliveryAttempts}`;
        state.expenses.unshift({
          id: generateId('exp'),
          category: 'FAILED_DELIVERY',
          label: `Tentative #${sub.deliveryAttempts} échouée (${sub.reference}) — ${DELIVERY_FAILURE_REASON_LABELS[entry.reason]}`,
          amountXof: entry.feeXof,
          orderId: sub.orderId,
          reference: expRef,
          recordedBy: req.auth!.displayName,
          createdAt: now,
        });
        state.ledger.unshift({
          id: generateId('led'),
          direction: 'OUTFLOW',
          entryType: 'EXPENSE',
          amountXof: entry.feeXof,
          reference: expRef,
          orderId: sub.orderId,
          supplierId: null,
          description: `Coût course échouée ${sub.reference} (#${sub.deliveryAttempts})`,
          actor: req.auth!.displayName,
          createdAt: now,
        });
      }

      const prevStatus = sub.status;
      if (d.markDisputed && ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('DISPUTED')) {
        sub.status = 'DISPUTED';
        sub.disputeInfo = {
          reason: entry.note,
          category: 'DELIVERY_FAILURE',
          openedBy: 'STAFF',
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
        note: `Échec livraison #${sub.deliveryAttempts} : ${DELIVERY_FAILURE_REASON_LABELS[entry.reason]}${entry.rescheduledFor ? ` (report : ${entry.rescheduledFor})` : ''}${entry.note ? ` — ${entry.note}` : ''}`,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'DELIVERY_FAILURE_LOGGED',
        'SUB_ORDER',
        sub.id,
        `Échec livraison #${sub.deliveryAttempts} sur ${sub.reference} (${DELIVERY_FAILURE_REASON_LABELS[entry.reason]}${entry.feeXof > 0 ? `, frais ${entry.feeXof} FCFA` : ''}).`,
        prevStatus,
        sub.status,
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

// 2. Preuve de livraison (nom réceptionnaire, code 4 chiffres, photo justificative optionnelle)
ordersExtrasRouter.post('/suborders/:id/proof-of-delivery', requirePermission('orders'), async (req, res) => {
  const schema = z.object({
    recipientName: z.string().trim().min(2, 'Nom du réceptionnaire requis.').max(120),
    confirmationCode: z.string().trim().min(4, 'Code à 4 chiffres requis.').max(12),
    courierId: z.string().nullable().optional(),
    note: z.string().trim().max(300).optional().default(''),
    photoDataUrl: z.string().max(5_000_000).nullable().optional().default(null),
    markDelivered: z.boolean().optional().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Preuve de livraison invalide.' });
    return;
  }

  let savedPhotoUrl: string | null = null;
  let storageProvider: 'supabase' | 'local' | null = null;

  if (parsed.data.photoDataUrl) {
    try {
      const saved = await savePrivateProofPhoto(parsed.data.photoDataUrl, 'pod', String(req.params.id));
      savedPhotoUrl = saved.url;
      storageProvider = saved.provider;
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Photo justificative invalide.' });
      return;
    }
  }

  try {
    const result = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub) throw Object.assign(new Error('Sous-commande introuvable.'), { status: 404 });

      if (parsed.data.confirmationCode.trim() !== sub.deliveryConfirmationCode) {
        throw Object.assign(
          new Error('Code de confirmation incorrect.'),
          { status: 400 }
        );
      }

      const now = new Date().toISOString();
      const prevStatus = sub.status;
      if (parsed.data.courierId !== undefined) sub.courierId = parsed.data.courierId;

      sub.proofOfDelivery = {
        recipientName: parsed.data.recipientName,
        confirmationCode: parsed.data.confirmationCode.trim(),
        photoUrl: savedPhotoUrl ?? sub.proofOfDelivery?.photoUrl ?? null,
        note: parsed.data.note,
        capturedBy: req.auth!.displayName,
        capturedAt: now,
      };

      if (parsed.data.markDelivered && ['PICKED_UP', 'IN_TRANSIT', 'DISPUTED'].includes(sub.status)) {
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

      sub.updatedAt = now;
      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: sub.status,
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note: `Preuve de livraison enregistrée (reçu par ${parsed.data.recipientName}${savedPhotoUrl ? ', photo jointe' : ''}).`,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        'PROOF_OF_DELIVERY_SAVED',
        'SUB_ORDER',
        sub.id,
        `Preuve de livraison ${sub.reference} (réceptionnaire : ${parsed.data.recipientName}${savedPhotoUrl ? ', photo' : ''}).`,
        prevStatus,
        sub.status,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return { subOrder: sub, storageProvider };
    });
    res.json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

// 3. Workflow structuré Retours (RETURN_REQUESTED / RETURNED / REJECT_RETURN) & Litiges (DISPUTED / résolution)
ordersExtrasRouter.post('/suborders/:id/return', requireAnyPermission(['orders', 'aftersales']), async (req, res) => {
  const schema = z.object({
    action: z.enum(['REQUEST_RETURN', 'CONFIRM_RETURNED', 'REJECT_RETURN', 'OPEN_DISPUTE', 'RESOLVE_DISPUTE']),
    reason: z.string().trim().min(3, 'Motif requis (3 caractères min).').max(300),
    condition: z.enum(['SEALED', 'OPENED', 'DAMAGED', 'WRONG_ITEM']).optional().default('SEALED'),
    disputeCategory: z
      .enum(['DELIVERY_FAILURE', 'DAMAGED_PRODUCT', 'WRONG_ITEM', 'MISSING_ITEM', 'COD_ISSUE', 'OTHER'])
      .optional(),
    restockOffer: z.boolean().optional().default(false),
    returnFeeXof: z.coerce.number().int().min(0).max(100000).optional().default(0),
    photoDataUrl: z.string().max(5_000_000).nullable().optional().default(null),
    resolutionStatus: z.enum(['DELIVERED', 'RETURNED', 'CANCELLED', 'COMPLETED']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Action SAV invalide.' });
    return;
  }

  let savedEvidenceUrl: string | null = null;
  if (parsed.data.photoDataUrl) {
    try {
      const saved = await savePrivateProofPhoto(
        parsed.data.photoDataUrl,
        parsed.data.action === 'OPEN_DISPUTE' ? 'dsp' : 'ret',
        String(req.params.id)
      );
      savedEvidenceUrl = saved.url;
    } catch (err: unknown) {
      const e = err as { status?: number; message?: string };
      res.status(e.status || 400).json({ error: e.message || 'Photo justificative invalide.' });
      return;
    }
  }

  try {
    const updated = await withTransaction((state) => {
      const sub = state.subOrders.find((s) => s.id === req.params.id);
      if (!sub) throw Object.assign(new Error('Sous-commande introuvable.'), { status: 404 });

      const now = new Date().toISOString();
      const prevStatus = sub.status;
      const d = parsed.data;
      let targetStatus: OrderStatus = sub.status;
      let note = '';

      const recordReverseLogisticsFee = (amountXof: number, labelPrefix: string) => {
        if (amountXof <= 0) return;
        const expRef = `EXP-RET-${sub.reference}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
        state.expenses.unshift({
          id: generateId('exp'),
          category: 'FAILED_DELIVERY',
          label: `${labelPrefix} (${sub.reference})`,
          amountXof,
          orderId: sub.orderId,
          reference: expRef,
          recordedBy: req.auth!.displayName,
          createdAt: now,
        });
        state.ledger.unshift({
          id: generateId('led'),
          direction: 'OUTFLOW',
          entryType: 'EXPENSE',
          amountXof,
          reference: expRef,
          orderId: sub.orderId,
          supplierId: null,
          description: `${labelPrefix} — ${sub.reference}`,
          actor: req.auth!.displayName,
          createdAt: now,
        });
      };

      const releaseReservedStock = () => {
        if (sub.stockReserved && sub.assignedOfferId) {
          const offer = state.offers.find((o) => o.id === sub.assignedOfferId);
          if (offer) {
            const prevReserved = offer.reservedQty;
            offer.reservedQty = Math.max(0, offer.reservedQty - sub.quantity);
            const remaining = (offer.verifiedQty > 0 ? offer.verifiedQty : offer.declaredQty) - offer.reservedQty;
            offer.stockStatus = remaining <= 0 ? 'OUT_OF_STOCK' : remaining <= 5 ? 'LOW_STOCK' : 'AVAILABLE';
            offer.updatedAt = now;
            state.inventoryEvents.unshift({
              id: generateId('iev'),
              offerId: offer.id,
              supplierId: offer.supplierId,
              productId: offer.productId,
              type: 'RELEASE',
              previousDeclaredQty: offer.declaredQty,
              newDeclaredQty: offer.declaredQty,
              previousVerifiedQty: offer.verifiedQty,
              newVerifiedQty: offer.verifiedQty,
              previousReservedQty: prevReserved,
              newReservedQty: offer.reservedQty,
              source: 'RETURN',
              actor: req.auth!.displayName,
              note: `Libération de réservation suite à clôture SAV ${sub.reference}.`,
              createdAt: now,
            });
          }
          sub.stockReserved = false;
        }
      };

      const restockReturnedItem = () => {
        if (!d.restockOffer || !sub.assignedOfferId) return;
        const offer = state.offers.find((o) => o.id === sub.assignedOfferId);
        if (!offer) return;
        const prevDeclared = offer.declaredQty;
        const prevVerified = offer.verifiedQty;
        offer.declaredQty += sub.quantity;
        offer.verifiedQty += sub.quantity;
        offer.stockStatus = offer.verifiedQty - offer.reservedQty <= 5 ? 'LOW_STOCK' : 'AVAILABLE';
        offer.updatedAt = now;
        state.inventoryEvents.unshift({
          id: generateId('iev'),
          offerId: offer.id,
          supplierId: offer.supplierId,
          productId: offer.productId,
          type: 'RELEASE',
          previousDeclaredQty: prevDeclared,
          newDeclaredQty: offer.declaredQty,
          previousVerifiedQty: prevVerified,
          newVerifiedQty: offer.verifiedQty,
          previousReservedQty: offer.reservedQty,
          newReservedQty: offer.reservedQty,
          source: 'RETURN',
          actor: req.auth!.displayName,
          note: `Remise en stock suite au retour ${sub.reference} (${d.condition}).`,
          createdAt: now,
        });
      };

      if (d.action === 'REQUEST_RETURN') {
        if (!ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('RETURN_REQUESTED')) {
          throw Object.assign(new Error(`Retour non autorisé depuis le statut ${sub.status}.`), { status: 400 });
        }
        targetStatus = 'RETURN_REQUESTED';
        sub.returnInfo = {
          reason: d.reason,
          condition: d.condition,
          requestedAt: now,
          receivedAt: null,
          refundedAt: null,
          restockOffer: false,
          photoUrl: savedEvidenceUrl,
          requestedBy: 'STAFF',
        };
        note = `Retour demandé (${d.condition}) : ${d.reason}`;
      } else if (d.action === 'CONFIRM_RETURNED') {
        if (!ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('RETURNED')) {
          throw Object.assign(new Error(`Réception retour non autorisée depuis le statut ${sub.status}.`), {
            status: 400,
          });
        }
        targetStatus = 'RETURNED';
        const feeXof = Math.round(d.returnFeeXof || 0);
        sub.returnInfo = {
          reason: sub.returnInfo?.reason || d.reason,
          condition: d.condition,
          requestedAt: sub.returnInfo?.requestedAt || now,
          receivedAt: now,
          refundedAt: sub.returnInfo?.refundedAt || null,
          restockOffer: d.restockOffer,
          returnFeeXof: feeXof,
          photoUrl: savedEvidenceUrl ?? sub.returnInfo?.photoUrl ?? null,
          requestedBy: sub.returnInfo?.requestedBy || 'STAFF',
        };
        releaseReservedStock();
        restockReturnedItem();
        recordReverseLogisticsFee(feeXof, 'Frais de retour colis');
        note = `Colis retourné réceptionné (${d.condition})${d.restockOffer ? ' — stock remis à jour' : ''}${feeXof > 0 ? ` — frais retour ${feeXof} FCFA` : ''}. ${d.reason}`;
      } else if (d.action === 'REJECT_RETURN') {
        if (sub.status !== 'RETURN_REQUESTED') {
          throw Object.assign(new Error('Aucune demande de retour en attente sur cette sous-commande.'), {
            status: 400,
          });
        }
        targetStatus = 'COMPLETED';
        sub.returnInfo = {
          reason: sub.returnInfo?.reason || d.reason,
          condition: sub.returnInfo?.condition || d.condition,
          requestedAt: sub.returnInfo?.requestedAt || now,
          receivedAt: null,
          refundedAt: null,
          restockOffer: false,
          photoUrl: savedEvidenceUrl ?? sub.returnInfo?.photoUrl ?? null,
          rejectedReason: d.reason,
          rejectedAt: now,
          requestedBy: sub.returnInfo?.requestedBy || 'STAFF',
        };
        note = `Demande de retour refusée : ${d.reason}`;
      } else if (d.action === 'OPEN_DISPUTE') {
        if (!ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('DISPUTED')) {
          throw Object.assign(new Error(`Litige non autorisé depuis le statut ${sub.status}.`), { status: 400 });
        }
        targetStatus = 'DISPUTED';
        const cat = (d.disputeCategory || 'OTHER') as DisputeCategory;
        sub.disputeInfo = {
          reason: d.reason,
          category: cat,
          openedBy: 'STAFF',
          openedAt: now,
          resolution: null,
          resolutionStatus: null,
          resolvedAt: null,
          evidencePhotoUrl: savedEvidenceUrl,
        };
        note = `Litige ouvert (${DISPUTE_CATEGORY_LABELS[cat]}) : ${d.reason}`;
      } else {
        if (sub.status !== 'DISPUTED') {
          throw Object.assign(new Error('Aucun litige actif sur cette sous-commande.'), { status: 400 });
        }
        const next = (d.resolutionStatus || 'COMPLETED') as OrderStatus;
        if (!ALLOWED_SUBORDER_TRANSITIONS.DISPUTED.includes(next)) {
          throw Object.assign(new Error(`Résolution invalide : ${next}.`), { status: 400 });
        }
        targetStatus = next;
        const feeXof = Math.round(d.returnFeeXof || 0);
        sub.disputeInfo = {
          reason: sub.disputeInfo?.reason || 'Litige client',
          category: sub.disputeInfo?.category || 'OTHER',
          openedBy: sub.disputeInfo?.openedBy || 'STAFF',
          openedAt: sub.disputeInfo?.openedAt || now,
          resolution: d.reason,
          resolutionStatus: next,
          resolvedAt: now,
          evidencePhotoUrl: savedEvidenceUrl ?? sub.disputeInfo?.evidencePhotoUrl ?? null,
        };
        if (next === 'CANCELLED' || next === 'RETURNED') {
          releaseReservedStock();
        }
        if (next === 'RETURNED') {
          sub.returnInfo = {
            reason: sub.returnInfo?.reason || sub.disputeInfo.reason,
            condition: d.condition,
            requestedAt: sub.returnInfo?.requestedAt || sub.disputeInfo.openedAt,
            receivedAt: now,
            refundedAt: sub.returnInfo?.refundedAt || null,
            restockOffer: d.restockOffer,
            returnFeeXof: feeXof,
            photoUrl: savedEvidenceUrl ?? sub.returnInfo?.photoUrl ?? null,
            requestedBy: sub.disputeInfo.openedBy || 'STAFF',
          };
          restockReturnedItem();
          recordReverseLogisticsFee(feeXof, 'Frais retour (résolution litige)');
        }
        note = `Litige résolu → ${next}${feeXof > 0 ? ` (frais ${feeXof} FCFA)` : ''} : ${d.reason}`;
      }

      sub.status = targetStatus;
      sub.updatedAt = now;
      sub.history.push({
        id: generateId('h'),
        fromStatus: prevStatus,
        toStatus: targetStatus,
        actor: req.auth!.displayName,
        role: req.auth!.effectiveRole,
        note,
        createdAt: now,
      });

      recomputeOrderOverallStatus(sub.orderId, state);
      pushAudit(
        state,
        `SUBORDER_${d.action}`,
        'SUB_ORDER',
        sub.id,
        `${sub.reference} (${d.action}) : ${prevStatus} → ${targetStatus}.`,
        prevStatus,
        targetStatus,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return sub;
    });
    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});
