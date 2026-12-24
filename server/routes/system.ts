import express from 'express';
import {
  isSupabaseActive,
  loadState,
  refreshSupabaseBridge,
  resetToSeed,
  withTransaction,
} from '../store.ts';
import { checkSupabaseStatus, getMigrationSql } from '../supabase.ts';
import {
  availableToSell,
  computeDashboardMetrics,
  computeSupplierReliability,
  isOfferStale,
  refreshStaleOffers,
} from '../engine.ts';
import { pushAudit } from '../lib/audit.ts';
import { computeCashRegister } from '../lib/cashRegister.ts';
import { requireBackOfficeAuth, requirePermission } from '../middleware/auth.ts';
import { getAppEnvironment, isProductionMode } from '../lib/env.ts';

export const systemRouter = express.Router();

systemRouter.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    environment: getAppEnvironment(),
    currency: 'XOF',
    timezone: 'Africa/Abidjan',
    supabaseActive: isSupabaseActive(),
  });
});

systemRouter.get('/supabase/status', requirePermission('settings', { useRealRoleOnly: true }), async (_req, res) => {
  try {
    const info = await checkSupabaseStatus();
    res.json({ ...info, bridgeActive: isSupabaseActive() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

systemRouter.get('/supabase/sql', requirePermission('settings', { useRealRoleOnly: true }), (req, res) => {
  const file:
    | '001' | '002' | '003' | '004' | '005' | '006' | '007' | '008' | '009' | '010' | '011' | '012' =
    req.query.file === '012'
      ? '012'
      : req.query.file === '011'
      ? '011'
      : req.query.file === '010'
      ? '010'
      : req.query.file === '009'
      ? '009'
      : req.query.file === '008'
      ? '008'
      : req.query.file === '007'
      ? '007'
      : req.query.file === '006'
      ? '006'
      : req.query.file === '005'
        ? '005'
        : req.query.file === '004'
          ? '004'
          : req.query.file === '003'
            ? '003'
            : req.query.file === '002'
              ? '002'
              : '001';
  const sql = getMigrationSql(file);
  res.json({ file, sql });
});

systemRouter.post('/supabase/sync', requirePermission('settings', { useRealRoleOnly: true }), async (req, res) => {
  try {
    const seedIfEmpty = Boolean(req.body?.seedIfEmpty);
    const info = await refreshSupabaseBridge(seedIfEmpty);
    res.json({ ...info, bridgeActive: isSupabaseActive() });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

systemRouter.get('/bootstrap', requireBackOfficeAuth, (req, res) => {
  const state = loadState();
  const period = '30d';
  const enrichedSuppliers = state.suppliers.map((s) => ({
    ...s,
    reliability: computeSupplierReliability(s.id, state),
    offerCount: state.offers.filter((o) => o.supplierId === s.id).length,
    dueBalanceXof: state.subOrders
      .filter(
        (sub) =>
          sub.assignedSupplierId === s.id &&
          ['DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(sub.status) &&
          !sub.settlementId
      )
      .reduce((sum, sub) => sum + sub.supplierTotalCostXof, 0),
    paidTotalXof: state.settlements
      .filter((st) => st.supplierId === s.id && st.status === 'PAID')
      .reduce((sum, st) => sum + st.amountXof, 0),
  }));

  const enrichedOffers = state.offers.map((o) => ({
    ...o,
    availableToSell: availableToSell(o),
    isStale: isOfferStale(o, state),
  }));

  res.json({
    ...state,
    refunds: state.refunds || [],
    reconciliations: state.reconciliations || [],
    environment: getAppEnvironment(),
    suppliers: enrichedSuppliers,
    offers: enrichedOffers,
    metrics: computeDashboardMetrics(period, state),
    cashRegister: computeCashRegister(state),
    currentUser: req.auth,
  });
});

systemRouter.get('/dashboard', requireBackOfficeAuth, (req, res) => {
  const period = String(req.query.period || '30d');
  const start = req.query.start ? String(req.query.start) : undefined;
  const end = req.query.end ? String(req.query.end) : undefined;
  const state = loadState();
  res.json(computeDashboardMetrics(period, state, { start, end }));
});

systemRouter.post('/inventory/sweep-stale', requirePermission('inventory'), async (req, res) => {
  const expiredCount = await withTransaction((state) => {
    const count = refreshStaleOffers(state);
    if (count > 0) {
      pushAudit(
        state,
        'STALE_STOCK_SWEEP',
        'INVENTORY',
        'ALL',
        `${count} offre(s) passée(s) automatiquement en À confirmer (validité dépassée).`,
        null,
        `${count} expirées`,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
    }
    return count;
  });
  res.json({ expiredCount });
});

systemRouter.post('/demo/reset', requirePermission('settings', { useRealRoleOnly: true }), async (_req, res) => {
  if (isProductionMode()) {
    res.status(403).json({ error: 'Réinitialisation de démonstration désactivée en production.' });
    return;
  }
  const state = resetToSeed();
  res.json({ ok: true, ordersCount: state.orders.length });
});
