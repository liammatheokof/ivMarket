import express from 'express';
import { z } from 'zod';
import { generateId, withTransaction } from '../store.ts';
import { pushAudit } from '../lib/audit.ts';
import { requirePermission } from '../middleware/auth.ts';

export const logisticsRouter = express.Router();

logisticsRouter.post('/couriers', requirePermission('logistics'), async (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(100),
    phone: z.string().min(8).max(30),
    vehicle: z.enum(['MOTO', 'VOITURE', 'TRICYCLE']),
    communes: z.array(z.string()).default(['Plateau', 'Cocody']),
    notes: z.string().max(240).optional().default(''),
    cashLimitXof: z.coerce.number().int().min(0).max(10_000_000).optional(),
    floatXof: z.coerce.number().int().min(0).max(1_000_000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fiche livreur invalide.' });
    return;
  }
  const courier = await withTransaction((state) => {
    const c = {
      id: generateId('cou'),
      ...parsed.data,
      isActive: true,
      cashLimitXof: parsed.data.cashLimitXof ?? 100_000,
      floatXof: parsed.data.floatXof ?? 5_000,
    };
    state.couriers.push(c);
    pushAudit(state, 'COURIER_CREATED', 'SETTINGS', c.id, `Ajout livreur ${c.name} (${c.vehicle}).`, null, null, {
      name: req.auth!.displayName,
      role: req.auth!.effectiveRole,
    });
    return c;
  });
  res.status(201).json(courier);
});

logisticsRouter.patch('/zones/:id', requirePermission('logistics'), async (req, res) => {
  try {
    const zone = await withTransaction((state) => {
      const zObj = state.deliveryZones.find((z) => z.id === req.params.id);
      if (!zObj) throw Object.assign(new Error('Zone introuvable.'), { status: 404 });
      if (typeof req.body.customerFeeXof === 'number') zObj.customerFeeXof = Math.round(req.body.customerFeeXof);
      if (typeof req.body.courierCostXof === 'number') zObj.courierCostXof = Math.round(req.body.courierCostXof);
      if (typeof req.body.isActive === 'boolean') zObj.isActive = req.body.isActive;
      pushAudit(
        state,
        'ZONE_UPDATED',
        'SETTINGS',
        zObj.id,
        `Tarif livraison ${zObj.commune} : ${zObj.customerFeeXof} FCFA.`,
        null,
        null,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return zObj;
    });
    res.json(zone);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});
