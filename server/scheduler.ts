import { withTransaction } from './store.ts';
import { refreshStaleOffers } from './engine.ts';
import { pushAudit } from './lib/audit.ts';

/**
 * Jobs planifiés internes — remplace le cron externe documenté dans
 * PRODUCTION_DEPLOYMENT.md. Planificateur minimaliste intégré au processus
 * Node : un seul setInterval par job, adapté au fonctionnement mono-instance
 * documenté de l'application (voir ANALYSE_COMPLETE §10).
 *
 * Pour l'export vers un cron externe (systemd timer, Kubernetes CronJob…),
 * l'endpoint POST /api/v1/inventory/sweep-stale reste disponible.
 */

const DAILY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SWEEP_INTERVAL_MS = Number(process.env.SWEEP_STALE_INTERVAL_MS || DAILY_MS);

let sweepTimer: ReturnType<typeof setInterval> | null = null;

/** Exécute le sweep des stocks obsolètes en tant que tâche système. */
export async function runStaleSweepJob(): Promise<number> {
  const expiredCount = await withTransaction((state) => {
    const count = refreshStaleOffers(state);
    if (count > 0) {
      pushAudit(
        state,
        'STALE_STOCK_SWEEP',
        'INVENTORY',
        'ALL',
        `Sweep planifié : ${count} offre(s) passée(s) automatiquement en À confirmer (validité dépassée).`,
        null,
        `${count} expirées`,
        { name: 'Scheduler', role: 'SUPER_ADMIN' }
      );
    }
    return count;
  });
  if (expiredCount > 0) {
    console.log(`[scheduler] sweep-stale : ${expiredCount} offre(s) expirée(s) → TO_CONFIRM`);
  }
  return expiredCount;
}

/** Démarre les jobs planifiés (idempotent — safe si appelé deux fois). */
export function startScheduler(): void {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => {
    runStaleSweepJob().catch((err) => {
      console.error('[scheduler] sweep-stale failed:', (err as Error).message);
    });
  }, DEFAULT_SWEEP_INTERVAL_MS);
  sweepTimer.unref?.();
  console.log(`[scheduler] sweep-stale planifié toutes les ${DEFAULT_SWEEP_INTERVAL_MS / 3600000} h.`);
}

export function stopScheduler(): void {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}
