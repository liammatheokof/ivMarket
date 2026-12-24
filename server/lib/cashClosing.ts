import type {
  BankDeposit,
  CashClosing,
  CashMovement,
  DatabaseState,
} from '../../shared/types.ts';
import { applyRemittance, courierBalanceXof } from './cashRegister.ts';
import { enforceVarianceSanction, recordVarianceCase } from './cashVariance.ts';

/** Écart en valeur absolue au-delà duquel l'accord du superviseur est requis. */
export const SUPERVISOR_THRESHOLD_XOF = 0;

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}

/** Journée métier (Africa/Abidjan = UTC, sans heure d'été). */
export function businessDateOf(iso: string): string {
  return iso.slice(0, 10);
}

/** Encaissements (mouvements COLLECT) d'une journée pour un livreur. */
export function collectedOnDateXof(
  state: DatabaseState,
  courierId: string,
  businessDate: string
): number {
  return (state.cashMovements || [])
    .filter(
      (m) =>
        m.courierId === courierId &&
        m.type === 'COLLECT' &&
        businessDateOf(m.occurredAt) === businessDate
    )
    .reduce((sum, m) => sum + Math.abs(m.amountXof), 0);
}

/** La clôture du couple (livreur, journée) existe-t-elle déjà ? */
export function findClosing(
  state: DatabaseState,
  courierId: string,
  businessDate: string
): CashClosing | undefined {
  return (state.cashClosings || []).find(
    (c) => c.courierId === courierId && c.businessDate === businessDate
  );
}

/** Une journée est verrouillée dès qu'une de ses clôtures est approuvée. */
export function isDayLocked(state: DatabaseState, courierId: string, businessDate: string): boolean {
  const closing = findClosing(state, courierId, businessDate);
  return Boolean(closing?.lockedAt);
}

function nextReference(state: DatabaseState, year: number): string {
  const count = (state.cashClosings || []).filter((c) => c.reference.includes(`ZC-${year}-`)).length;
  return `ZC-${year}-${String(count + 1).padStart(4, '0')}`;
}

export interface PrepareClosingInput {
  courierId: string;
  businessDate?: string;
  /** Montant compté physiquement ; omis = attendu (écart nul). */
  countedXof?: number;
  note?: string;
  actor: string;
  now: string;
}

/** Prépare la clôture d'une journée : fige l'attendu et le comptage. */
export function prepareClosing(state: DatabaseState, input: PrepareClosingInput): CashClosing {
  if (!Array.isArray(state.cashClosings)) state.cashClosings = [];
  const courier = state.couriers.find((c) => c.id === input.courierId);
  if (!courier) fail(404, 'Livreur introuvable.');

  const businessDate = input.businessDate || businessDateOf(input.now);
  const existing = findClosing(state, courier.id, businessDate);
  if (existing) {
    fail(
      409,
      `La journée ${businessDate} est déjà clôturée pour ${courier.name} (${existing.reference}).`
    );
  }
  if (isDayLocked(state, courier.id, businessDate)) {
    fail(409, `La journée ${businessDate} est verrouillée pour ${courier.name}.`);
  }

  const expected = courierBalanceXof(state, courier.id);
  if (expected <= 0) {
    fail(400, `${courier.name} ne détient aucune espèce : rien à clôturer pour cette journée.`);
  }

  const counted = Math.round(input.countedXof ?? expected);
  if (counted < 0) fail(400, 'Montant compté invalide.');

  const closing: CashClosing = {
    id: `zc-${Date.parse(input.now).toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    reference: nextReference(state, Number(businessDate.slice(0, 4))),
    courierId: courier.id,
    courierName: courier.name,
    businessDate,
    status: 'OPEN',
    expectedXof: expected,
    countedXof: counted,
    varianceXof: counted - expected,
    varianceReason: '',
    collectedOnDateXof: collectedOnDateXof(state, courier.id, businessDate),
    movementIds: [],
    preparedBy: input.actor,
    preparedAt: input.now,
    submittedBy: null,
    submittedAt: null,
    validatedBy: null,
    validatedAt: null,
    approvedBy: null,
    approvedAt: null,
    signedSlipUrl: null,
    bankDepositId: null,
    note: (input.note || '').trim(),
    lockedAt: null,
    createdAt: input.now,
  };
  state.cashClosings.unshift(closing);
  return closing;
}

function requireClosing(state: DatabaseState, id: string): CashClosing {
  const closing = (state.cashClosings || []).find((c) => c.id === id);
  if (!closing) fail(404, 'Clôture de caisse introuvable.');
  return closing;
}

/**
 * Le livreur atteste le comptage. Un écart non nul exige un motif explicite :
 * c'est la seule trace de ce qui s'est passé avant la remise.
 */
export function submitClosing(
  state: DatabaseState,
  id: string,
  input: { actor: string; now: string; varianceReason?: string; note?: string }
): CashClosing {
  const closing = requireClosing(state, id);
  if (closing.status !== 'OPEN') {
    fail(409, `Clôture ${closing.reference} déjà soumise (statut ${closing.status}).`);
  }
  if (closing.lockedAt) fail(409, `La journée ${closing.businessDate} est verrouillée.`);

  if (typeof input.varianceReason === 'string') closing.varianceReason = input.varianceReason.trim();
  if (typeof input.note === 'string' && input.note.trim()) closing.note = input.note.trim();

  if (closing.varianceXof !== 0 && closing.varianceReason.length < 5) {
    fail(
      400,
      `Écart de ${closing.varianceXof} FCFA constaté : un motif explicite (min. 5 caractères) est obligatoire avant de soumettre la clôture.`
    );
  }

  closing.status = 'PENDING_VALIDATION';
  closing.submittedBy = input.actor;
  closing.submittedAt = input.now;
  return closing;
}

export interface ValidateClosingResult {
  closing: CashClosing;
  remittanceMovements: CashMovement[];
  adjustmentMovement: CashMovement | null;
  /** Dossier d'écart ouvert par la validation (C5), null si écart nul. */
  varianceCaseId: string | null;
  balanceAfterXof: number;
  needsSupervisor: boolean;
}

/**
 * Le caissier valide : les espèces remises entrent en caisse et le grand livre
 * est soldé. L'écart éventuel devient un `ADJUST` motivé, jamais une réécriture.
 */
export function validateClosing(
  state: DatabaseState,
  id: string,
  input: { actor: string; now: string; signedSlipUrl?: string | null; varianceReason?: string }
): ValidateClosingResult {
  const closing = requireClosing(state, id);
  if (closing.status === 'VALIDATED' || closing.status === 'APPROVED') {
    fail(409, `Clôture ${closing.reference} déjà validée.`);
  }
  if (closing.status !== 'PENDING_VALIDATION') {
    fail(409, `Clôture ${closing.reference} non soumise : la soumission du livreur est requise avant validation.`);
  }
  if (closing.lockedAt) fail(409, `La journée ${closing.businessDate} est verrouillée.`);

  if (typeof input.varianceReason === 'string' && input.varianceReason.trim().length > 0) {
    closing.varianceReason = input.varianceReason.trim();
  }

  // L'attendu est recalculé : le livreur a pu encaisser entre la préparation et
  // la validation, et c'est le solde réel qui doit être soldé.
  const expected = courierBalanceXof(state, closing.courierId);
  const variance = closing.countedXof - expected;
  if (variance !== 0 && closing.varianceReason.length < 5) {
    fail(
      400,
      `Écart de ${variance} FCFA entre le comptage et le solde de caisse : motif obligatoire (min. 5 caractères) avant validation.`
    );
  }
  closing.expectedXof = expected;
  closing.varianceXof = variance;

  const remittance =
    closing.countedXof > 0
      ? applyRemittance(state, {
          courierId: closing.courierId,
          amountXof: closing.countedXof,
          reference: `REMISE-${closing.reference}`,
          note: `Remise constatée à la clôture ${closing.reference} (${closing.businessDate}).`,
          actor: input.actor,
          now: input.now,
        })
      : { movements: [], markedPayments: 0, unallocatedXof: 0, balanceBeforeXof: expected, balanceAfterXof: expected };

  let adjustmentMovement: CashMovement | null = null;
  if (variance !== 0) {
    adjustmentMovement = {
      id: `cm-adj-${closing.id}`,
      courierId: closing.courierId,
      type: 'ADJUST',
      amountXof: variance,
      paymentId: null,
      orderReference: null,
      reference: `ECART-${closing.reference}`,
      note: `Écart de clôture ${closing.reference} : ${variance > 0 ? 'excédent' : 'manquant'} de ${Math.abs(variance)} FCFA — ${closing.varianceReason}.`,
      actor: input.actor,
      occurredAt: input.now,
      createdAt: input.now,
    };
    state.cashMovements.unshift(adjustmentMovement);
  }

  closing.movementIds = [
    ...remittance.movements.map((m) => m.id),
    ...(adjustmentMovement ? [adjustmentMovement.id] : []),
  ];
  if (input.signedSlipUrl) closing.signedSlipUrl = input.signedSlipUrl;

  closing.status = 'VALIDATED';
  closing.validatedBy = input.actor;
  closing.validatedAt = input.now;

  // Caisse soldée (écart compris) : plus aucun encaissement n'est « détenu ».
  // Le manquant éventuel est déjà tracé par le mouvement ADJUST ci-dessus.
  if (courierBalanceXof(state, closing.courierId) === 0) {
    for (const pay of state.payments || []) {
      if (pay.courierId !== closing.courierId) continue;
      if (pay.remittedAt != null || pay.collectedAmountXof <= 0) continue;
      if (pay.status === 'COLLECTED' || pay.status === 'PARTIAL') {
        pay.status = 'REMITTED';
        pay.remittedAt = input.now;
      }
    }
  }

  // C5 : tout écart devient un dossier à instruire (constat → explication →
  // décision), avec une échéance et une sanction graduée par livreur.
  let varianceCaseId: string | null = null;
  if (variance !== 0) {
    const varianceCase = recordVarianceCase(state, {
      courierId: closing.courierId,
      courierName: closing.courierName,
      closing,
      movementId: adjustmentMovement?.id ?? null,
      amountXof: variance,
      businessDate: closing.businessDate,
      actor: input.actor,
      now: input.now,
      initialExplanation: closing.varianceReason,
    });
    varianceCaseId = varianceCase?.id ?? null;
    if (varianceCaseId) enforceVarianceSanction(state, closing.courierId, { actor: input.actor, now: input.now });
  }

  // Écart nul : rien à arbitrer, le superviseur n'a pas à trancher.
  if (Math.abs(variance) <= SUPERVISOR_THRESHOLD_XOF) {
    closing.status = 'APPROVED';
    closing.approvedBy = input.actor;
    closing.approvedAt = input.now;
    closing.lockedAt = input.now;
  }

  return {
    closing,
    remittanceMovements: remittance.movements,
    adjustmentMovement,
    balanceAfterXof: courierBalanceXof(state, closing.courierId),
    needsSupervisor: closing.status === 'VALIDATED',
    varianceCaseId,
  };
}

/** Accord du superviseur : obligatoire dès qu'un écart existe. */
export function approveClosing(
  state: DatabaseState,
  id: string,
  input: { actor: string; now: string; note?: string }
): CashClosing {
  const closing = requireClosing(state, id);
  if (closing.status === 'APPROVED') fail(409, `Clôture ${closing.reference} déjà approuvée.`);
  if (closing.status !== 'VALIDATED') {
    fail(409, `Clôture ${closing.reference} non validée : la validation du caissier est requise avant approbation.`);
  }
  if (input.note && input.note.trim().length >= 5) {
    closing.note = `${closing.note ? `${closing.note} ` : ''}Superviseur : ${input.note.trim()}`;
  }
  closing.status = 'APPROVED';
  closing.approvedBy = input.actor;
  closing.approvedAt = input.now;
  closing.lockedAt = input.now;
  return closing;
}

export interface CreateDepositInput {
  businessDate: string;
  bankAccount: string;
  slipReference: string;
  amountXof?: number;
  note?: string;
  actor: string;
  now: string;
}

/**
 * Dépôt bancaire des remises d'une journée.
 * Seules les clôtures **approuvées** (donc soldées) sont déposables, et le
 * montant déposé doit égaler la somme des remises : c'est le contrôle qui
 * empêche l'argent de « disparaître » entre la caisse et la banque.
 */
export function createDeposit(state: DatabaseState, input: CreateDepositInput): BankDeposit {
  if (!Array.isArray(state.bankDeposits)) state.bankDeposits = [];
  const eligible = (state.cashClosings || []).filter(
    (c) =>
      c.businessDate === input.businessDate &&
      c.status === 'APPROVED' &&
      !c.bankDepositId
  );
  if (eligible.length === 0) {
    fail(
      400,
      `Aucune clôture approuvée à déposer pour le ${input.businessDate} (validez et approuvez les clôtures, y compris les écarts).`
    );
  }
  const total = eligible.reduce((sum, c) => sum + c.countedXof, 0);
  const amount = Math.round(input.amountXof ?? total);
  if (amount !== total) {
    fail(
      400,
      `Montant du dépôt (${amount} FCFA) différent de la somme des remises clôturées (${total} FCFA).`
    );
  }

  const deposit: BankDeposit = {
    id: `dep-${Date.parse(input.now).toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    reference: `DEP-${input.businessDate.replace(/-/g, '')}-${String(state.bankDeposits.length + 1).padStart(2, '0')}`,
    businessDate: input.businessDate,
    amountXof: amount,
    bankAccount: input.bankAccount.trim(),
    slipReference: input.slipReference.trim(),
    closingIds: eligible.map((c) => c.id),
    depositedBy: input.actor,
    depositedAt: input.now,
    note: (input.note || '').trim(),
    createdAt: input.now,
  };
  for (const closing of eligible) closing.bankDepositId = deposit.id;
  state.bankDeposits.unshift(deposit);
  return deposit;
}

export interface CashClosingReport {
  businessDate: string;
  closings: CashClosing[];
  deposits: BankDeposit[];
  totals: {
    closingsCount: number;
    expectedXof: number;
    countedXof: number;
    varianceXof: number;
    depositedXof: number;
    pendingValidationCount: number;
    openCount: number;
  };
}

/** Rapport Z d'une journée : clôtures, écarts, dépôts. */
export function cashClosingReport(state: DatabaseState, businessDate: string): CashClosingReport {
  const closings = (state.cashClosings || [])
    .filter((c) => c.businessDate === businessDate)
    .sort((a, b) => a.courierName.localeCompare(b.courierName, 'fr'));
  const deposits = (state.bankDeposits || []).filter((d) => d.businessDate === businessDate);

  const totals = closings.reduce(
    (acc, c) => ({
      closingsCount: acc.closingsCount + 1,
      expectedXof: acc.expectedXof + c.expectedXof,
      countedXof: acc.countedXof + c.countedXof,
      varianceXof: acc.varianceXof + c.varianceXof,
      depositedXof: acc.depositedXof + (c.bankDepositId ? c.countedXof : 0),
      pendingValidationCount: acc.pendingValidationCount + (c.status === 'PENDING_VALIDATION' ? 1 : 0),
      openCount: acc.openCount + (c.status === 'OPEN' ? 1 : 0),
    }),
    {
      closingsCount: 0,
      expectedXof: 0,
      countedXof: 0,
      varianceXof: 0,
      depositedXof: 0,
      pendingValidationCount: 0,
      openCount: 0,
    }
  );

  return { businessDate, closings, deposits, totals };
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Export CSV du Z (séparateur `;`, compatible Excel FR). */
export function cashClosingCsv(state: DatabaseState, businessDate: string): string {
  const report = cashClosingReport(state, businessDate);
  const lines: string[] = [
    `Cloture de caisse;${businessDate}`,
    `Reference;Livreur;Attendu (FCFA);Compte (FCFA);Ecart (FCFA);Motif;Statut;Encaisse du jour;Valide par;Approuve par;Depot`,
  ];
  for (const c of report.closings) {
    lines.push(
      [
        c.reference,
        c.courierName,
        c.expectedXof,
        c.countedXof,
        c.varianceXof,
        c.varianceReason,
        c.status,
        c.collectedOnDateXof,
        c.validatedBy ?? '',
        c.approvedBy ?? '',
        state.bankDeposits?.find((d) => d.id === c.bankDepositId)?.reference ?? 'NON DEPOSE',
      ]
        .map(csvCell)
        .join(';')
    );
  }
  lines.push(
    [
      'TOTAL',
      '',
      report.totals.expectedXof,
      report.totals.countedXof,
      report.totals.varianceXof,
      '',
      '',
      '',
      '',
      '',
      String(report.totals.depositedXof),
    ]
      .map(csvCell)
      .join(';')
  );
  return lines.join('\n');
}
