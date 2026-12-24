import type {
  CashClosing,
  CashVarianceCase,
  DatabaseState,
  VarianceDecision,
} from '../../shared/types.ts';

/**
 * Chantier C5 — écarts, pertes et litiges de caisse.
 *
 * Un écart constaté à la clôture n'est jamais « corrigé » : il devient un
 * dossier à instruire, avec trois issues possibles et une échéance :
 *
 *   constat ──explain──▶ À arbitrer ──decide──▶ Instruit
 *      │                     │                    │
 *      └── 7 jours ──────────┴── retard signalé   ├─ DEDUCTION (retenue)
 *                                                 ├─ REFUND    (le livreur rapporte)
 *                                                 └─ WRITE_OFF (perte assumée)
 *
 * Règles :
 *  - aucun écart ne reste ouvert plus de 7 jours sans être signalé ;
 *  - une décision n'excède jamais |écart| ;
 *  - l'imputation comptable existe dans tous les cas (perte ou récupération) ;
 *  - deux écarts en 30 jours suspendent le livreur (sanction graduée).
 */

/** Délai d'instruction d'un écart (jours). */
export const VARIANCE_OVERDUE_DAYS = 7;

/** Nombre d'écarts tolérés sur la fenêtre glissante avant suspension. */
export const VARIANCE_SUSPENSION_THRESHOLD = 2;

/** Fenêtre d'observation de la sanction graduée (jours). */
export const VARIANCE_SUSPENSION_WINDOW_DAYS = 30;

/** Longueur minimale de l'explication du livreur. */
export const VARIANCE_EXPLANATION_MIN_LENGTH = 10;

const DAY_MS = 86_400_000;

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

function nextReference(state: DatabaseState, year: number): string {
  const count = (state.varianceCases || []).filter((c) => c.reference.startsWith(`EC-${year}-`)).length;
  return `EC-${year}-${String(count + 1).padStart(4, '0')}`;
}

export function findVarianceCase(state: DatabaseState, idOrReference: string): CashVarianceCase | null {
  const needle = idOrReference.trim().toUpperCase();
  return (
    (state.varianceCases || []).find(
      (c) => c.id === idOrReference || c.reference.toUpperCase() === needle
    ) ?? null
  );
}

export interface RecordVarianceInput {
  courierId: string;
  courierName: string;
  closing?: Pick<CashClosing, 'id' | 'reference' | 'varianceXof' | 'businessDate' | 'varianceReason'> | null;
  movementId: string | null;
  amountXof: number;
  businessDate: string;
  actor: string;
  now: string;
  /** Motif déjà donné à la clôture (C3) : pré-remplit l'explication. */
  initialExplanation?: string;
}

/**
 * Ouvre le dossier d'écart d'une clôture (appelé par la validation C3).
 *
 * Idempotent : une clôture ne produit qu'un dossier. Les écarts d'un même
 * livreur sur la même journée sont cumulés s'ils proviennent du même mouvement.
 */
export function recordVarianceCase(
  state: DatabaseState,
  input: RecordVarianceInput
): CashVarianceCase | null {
  if (!Array.isArray(state.varianceCases)) state.varianceCases = [];
  if (input.amountXof === 0) return null;

  const existing = input.closing
    ? state.varianceCases.find((c) => c.closingId === input.closing?.id)
    : null;
  if (existing) return existing;

  const year = Number(input.now.slice(0, 4));
  const detectedAt = input.now;
  const explanation = (input.initialExplanation || '').trim();

  const varianceCase: CashVarianceCase = {
    id: `vc-${Date.parse(input.now)}-${state.varianceCases.length + 1}`,
    reference: nextReference(state, year),
    courierId: input.courierId,
    courierName: input.courierName,
    closingId: input.closing?.id ?? null,
    closingReference: input.closing?.reference ?? null,
    movementId: input.movementId,
    businessDate: input.businessDate,
    amountXof: input.amountXof,
    status: explanation.length >= VARIANCE_EXPLANATION_MIN_LENGTH ? 'EXPLAINED' : 'OPEN',
    detectedBy: input.actor,
    detectedAt,
    dueAt: new Date(Date.parse(detectedAt) + VARIANCE_OVERDUE_DAYS * DAY_MS).toISOString(),
    explanation,
    explainedBy: explanation.length >= VARIANCE_EXPLANATION_MIN_LENGTH ? input.actor : null,
    explainedAt: explanation.length >= VARIANCE_EXPLANATION_MIN_LENGTH ? detectedAt : null,
    decision: null,
    decisionXof: 0,
    decidedBy: null,
    decidedAt: null,
    decisionNote: '',
    ledgerReference: null,
    deductionPending: false,
    deductionSettledAt: null,
  };

  state.varianceCases.push(varianceCase);
  return varianceCase;
}

/** Le livreur (ou la caisse) explique l'écart : le dossier passe à arbitrer. */
export function explainVarianceCase(
  state: DatabaseState,
  idOrReference: string,
  input: { explanation: string; actor: string; now: string }
): CashVarianceCase {
  const varianceCase = findVarianceCase(state, idOrReference);
  if (!varianceCase) fail(404, 'Dossier d’écart introuvable.');
  if (varianceCase.status === 'RESOLVED') {
    fail(409, `Écart ${varianceCase.reference} déjà instruit : aucune explication supplémentaire.`);
  }
  const explanation = input.explanation.trim();
  if (explanation.length < VARIANCE_EXPLANATION_MIN_LENGTH) {
    fail(
      400,
      `Explication trop courte : ${VARIANCE_EXPLANATION_MIN_LENGTH} caractères minimum pour instruire l’écart.`
    );
  }
  varianceCase.explanation = explanation;
  varianceCase.explainedBy = input.actor;
  varianceCase.explainedAt = input.now;
  varianceCase.status = 'EXPLAINED';
  return varianceCase;
}

export interface DecideVarianceInput {
  decision: VarianceDecision;
  /** Montant imputé ; omis = |écart|. */
  amountXof?: number;
  note: string;
  actor: string;
  now: string;
}

/**
 * Tranche l'écart.
 *
 * - `WRITE_OFF` : perte assumée → écriture `SHORTAGE` (sortie) au grand livre ;
 * - `DEDUCTION` : récupération sur le prochain règlement → `COURIER_PENALTY`
 *   (entrée) et retenue en attente de prélèvement ;
 * - `REFUND`    : le livreur rapporte les espèces → `COURIER_PENALTY` (entrée)
 *   et rentrée de caisse `ADJUST` positif.
 *
 * Un excédent ne peut pas être « retenu » : il se rembourse au client ou
 * s'abandonne — la décision `DEDUCTION` est donc refusée sur un excédent.
 */
export function decideVarianceCase(
  state: DatabaseState,
  idOrReference: string,
  input: DecideVarianceInput
): CashVarianceCase {
  const varianceCase = findVarianceCase(state, idOrReference);
  if (!varianceCase) fail(404, 'Dossier d’écart introuvable.');
  if (varianceCase.status === 'RESOLVED') {
    fail(409, `Écart ${varianceCase.reference} déjà instruit.`);
  }
  if (varianceCase.status === 'OPEN') {
    fail(
      409,
      `Écart ${varianceCase.reference} non expliqué : l’explication du livreur est requise avant la décision.`
    );
  }

  const magnitude = Math.abs(varianceCase.amountXof);
  const amount = input.amountXof === undefined ? magnitude : Math.round(input.amountXof);
  if (amount <= 0) fail(400, 'Montant de décision invalide (doit être positif).');
  if (amount > magnitude) {
    fail(
      400,
      `Montant supérieur à l’écart constaté (${magnitude} FCFA) : impossible d’imputer ${amount} FCFA.`
    );
  }
  if (varianceCase.amountXof > 0 && input.decision === 'DEDUCTION') {
    fail(400, 'Un excédent ne peut pas faire l’objet d’une retenue sur le livreur.');
  }
  const note = input.note.trim();
  if (note.length < 5) fail(400, 'Motif de la décision requis (min. 5 caractères).');

  const year = Number(input.now.slice(0, 4));
  varianceCase.decision = input.decision;
  varianceCase.decisionXof = amount;
  varianceCase.decidedBy = input.actor;
  varianceCase.decidedAt = input.now;
  varianceCase.decisionNote = note;
  varianceCase.status = 'RESOLVED';

  const ledgerReference = `${input.decision === 'WRITE_OFF' ? 'PERTE' : 'PENALITE'}-${varianceCase.reference}`;
  const isLoss = input.decision === 'WRITE_OFF';
  if (!Array.isArray(state.ledger)) state.ledger = [];
  state.ledger.unshift({
    id: `led-${input.decision.toLowerCase()}-${varianceCase.id}`,
    direction: isLoss ? 'OUTFLOW' : 'INFLOW',
    entryType: isLoss ? 'SHORTAGE' : 'COURIER_PENALTY',
    amountXof: amount,
    reference: ledgerReference,
    orderId: null,
    supplierId: null,
    description: isLoss
      ? `Écart de caisse ${varianceCase.reference} abandonné (${varianceCase.courierName}, ${year}) — ${note}`
      : `Récupération de l'écart ${varianceCase.reference} sur le règlement de ${varianceCase.courierName} — ${note}`,
    actor: input.actor,
    createdAt: input.now,
  });
  varianceCase.ledgerReference = ledgerReference;

  if (input.decision === 'DEDUCTION') {
    varianceCase.deductionPending = true;
  }

  if (input.decision === 'REFUND') {
    // Le livreur rapporte les espèces : elles rentrent dans sa caisse (à remettre).
    if (!Array.isArray(state.cashMovements)) state.cashMovements = [];
    state.cashMovements.unshift({
      id: `cm-refund-${varianceCase.id}`,
      courierId: varianceCase.courierId,
      type: 'ADJUST',
      amountXof: amount,
      paymentId: null,
      orderReference: null,
      reference: `REMBOURS-${varianceCase.reference}`,
      note: `Espèces rapportées par le livreur pour l'écart ${varianceCase.reference} — ${note}`,
      actor: input.actor,
      occurredAt: input.now,
      createdAt: input.now,
    });
  }

  return varianceCase;
}

/** Marque une retenue comme prélevée (règlement du livreur exécuté). */
export function settleVarianceDeduction(
  state: DatabaseState,
  idOrReference: string,
  input: { actor: string; now: string; note?: string }
): CashVarianceCase {
  const varianceCase = findVarianceCase(state, idOrReference);
  if (!varianceCase) fail(404, 'Dossier d’écart introuvable.');
  if (varianceCase.decision !== 'DEDUCTION' || !varianceCase.deductionPending) {
    fail(409, `Dossier ${varianceCase.reference} sans retenue en attente.`);
  }
  varianceCase.deductionPending = false;
  varianceCase.deductionSettledAt = input.now;
  if (input.note && input.note.trim()) {
    varianceCase.decisionNote = `${varianceCase.decisionNote} · Prélevé : ${input.note.trim()}`;
  }
  return varianceCase;
}

/** Écart en retard : au-delà de `VARIANCE_OVERDUE_DAYS` sans décision. */
export function isVarianceOverdue(varianceCase: CashVarianceCase, now: string): boolean {
  if (varianceCase.status === 'RESOLVED') return false;
  return Date.parse(now) > Date.parse(varianceCase.dueAt);
}

export interface VarianceKpis {
  total: number;
  openCount: number;
  explainedCount: number;
  resolvedCount: number;
  overdueCount: number;
  /** Somme des |écarts| constatés (tous statuts). */
  varianceXof: number;
  shortageXof: number;
  overageXof: number;
  writtenOffXof: number;
  recoveredXof: number;
  pendingDeductionsXof: number;
  byCourier: Array<{
    courierId: string;
    courierName: string;
    cases: number;
    varianceXof: number;
    /** Taux d'écart sur les espèces remises par ce livreur (%). */
    varianceRatePct: number;
    pendingDeductionsXof: number;
  }>;
  /** Liste des écarts dont l'échéance est passée (KPI « aucun écart > 7 j »). */
  overdue: Array<{ reference: string; courierName: string; amountXof: number; dueAt: string }>;
}

/**
 * KPI d'écarts : par livreur, avec le taux rapporté aux espèces remises (C3) —
 * c'est le chiffre qui pilote la sanction graduée.
 */
export function varianceKpis(state: DatabaseState, now = new Date().toISOString()): VarianceKpis {
  const cases = state.varianceCases || [];
  const remittedByCourier = new Map<string, number>();
  for (const closing of state.cashClosings || []) {
    if (closing.status !== 'APPROVED' && closing.status !== 'VALIDATED') continue;
    remittedByCourier.set(
      closing.courierId,
      (remittedByCourier.get(closing.courierId) || 0) + closing.countedXof
    );
  }

  const byCourierMap = new Map<string, { courierName: string; cases: number; varianceXof: number; pending: number }>();
  for (const varianceCase of cases) {
    const entry = byCourierMap.get(varianceCase.courierId) || {
      courierName: varianceCase.courierName,
      cases: 0,
      varianceXof: 0,
      pending: 0,
    };
    entry.cases += 1;
    entry.varianceXof += Math.abs(varianceCase.amountXof);
    if (varianceCase.deductionPending) entry.pending += varianceCase.decisionXof;
    byCourierMap.set(varianceCase.courierId, entry);
  }

  const overdue = cases
    .filter((c) => isVarianceOverdue(c, now))
    .map((c) => ({
      reference: c.reference,
      courierName: c.courierName,
      amountXof: c.amountXof,
      dueAt: c.dueAt,
    }));

  return {
    total: cases.length,
    openCount: cases.filter((c) => c.status === 'OPEN').length,
    explainedCount: cases.filter((c) => c.status === 'EXPLAINED').length,
    resolvedCount: cases.filter((c) => c.status === 'RESOLVED').length,
    overdueCount: overdue.length,
    varianceXof: cases.reduce((sum, c) => sum + Math.abs(c.amountXof), 0),
    shortageXof: cases
      .filter((c) => c.amountXof < 0)
      .reduce((sum, c) => sum + Math.abs(c.amountXof), 0),
    overageXof: cases.filter((c) => c.amountXof > 0).reduce((sum, c) => sum + c.amountXof, 0),
    writtenOffXof: cases
      .filter((c) => c.decision === 'WRITE_OFF')
      .reduce((sum, c) => sum + c.decisionXof, 0),
    recoveredXof: cases
      .filter((c) => c.decision === 'DEDUCTION' || c.decision === 'REFUND')
      .reduce((sum, c) => sum + c.decisionXof, 0),
    pendingDeductionsXof: cases
      .filter((c) => c.deductionPending)
      .reduce((sum, c) => sum + c.decisionXof, 0),
    byCourier: [...byCourierMap.entries()]
      .map(([courierId, entry]) => {
        const remitted = remittedByCourier.get(courierId) || 0;
        return {
          courierId,
          courierName: entry.courierName,
          cases: entry.cases,
          varianceXof: entry.varianceXof,
          varianceRatePct: remitted > 0 ? Math.round((entry.varianceXof / remitted) * 10_000) / 100 : 0,
          pendingDeductionsXof: entry.pending,
        };
      })
      .sort((a, b) => b.varianceXof - a.varianceXof),
    overdue,
  };
}

/**
 * Sanction graduée : à partir de `VARIANCE_SUSPENSION_THRESHOLD` écarts sur la
 * fenêtre glissante, le livreur est suspendu (mode `AUTO_LIMIT` réutilisé, pour
 * que la levée reste une décision humaine explicite via `/couriers/:id/resume`).
 */
export function enforceVarianceSanction(
  state: DatabaseState,
  courierId: string,
  input: { actor: string; now: string }
): { suspended: boolean; caseCount: number; threshold: number } {
  const since = Date.parse(input.now) - VARIANCE_SUSPENSION_WINDOW_DAYS * DAY_MS;
  const recent = (state.varianceCases || []).filter(
    (c) => c.courierId === courierId && Date.parse(c.detectedAt) >= since
  );
  const courier = (state.couriers || []).find((c) => c.id === courierId);
  if (!courier) return { suspended: false, caseCount: recent.length, threshold: VARIANCE_SUSPENSION_THRESHOLD };
  if (recent.length < VARIANCE_SUSPENSION_THRESHOLD) {
    return { suspended: courier.suspendedAt != null, caseCount: recent.length, threshold: VARIANCE_SUSPENSION_THRESHOLD };
  }
  if (courier.suspendedAt == null || courier.suspensionMode === 'AUTO_LIMIT') {
    courier.suspendedAt = courier.suspendedAt || input.now;
    courier.suspensionMode = 'MANUAL';
    courier.suspensionReason = `${recent.length} écarts de caisse en ${VARIANCE_SUSPENSION_WINDOW_DAYS} jours (seuil ${VARIANCE_SUSPENSION_THRESHOLD}) — réactivation après instruction.`;
  }
  return { suspended: true, caseCount: recent.length, threshold: VARIANCE_SUSPENSION_THRESHOLD };
}
