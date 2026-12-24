import type {
  CashMovement,
  CashRegisterOverview,
  CashCollection,
  CourierCashPosition,
  DatabaseState,
} from '../../shared/types.ts';

/** Plafond par défaut d'espèces transportées par un livreur (FCFA). */
export const DEFAULT_CASH_LIMIT_XOF = 100_000;

/** Seuil par défaut d'alerte « espèces détenues » (heures). */
export const DEFAULT_CASH_ALERT_HOURS = 24;

/** Un encaissement est « détenu » tant qu'il n'a pas été remis au bureau. */
export function isCashHeld(payment: CashCollection): boolean {
  return (
    payment.receivedBy != null &&
    payment.remittedAt == null &&
    payment.collectedAmountXof > 0 &&
    (payment.status === 'COLLECTED' || payment.status === 'PARTIAL')
  );
}

/** Somme des mouvements d'un livreur = espèces qu'il détient réellement. */
export function courierBalanceXof(state: DatabaseState, courierId: string): number {
  return (state.cashMovements || [])
    .filter((m) => m.courierId === courierId)
    .reduce((sum, m) => sum + m.amountXof, 0);
}

/** Solde de caisse de tous les livreurs réunis (cash en circulation). */
export function cashInTransitXof(state: DatabaseState): number {
  const courierIds = new Set((state.couriers || []).map((c) => c.id));
  return (state.cashMovements || [])
    .filter((m) => courierIds.has(m.courierId))
    .reduce((sum, m) => sum + m.amountXof, 0);
}

/**
 * Construit la vue « caisse livreur » : solde par livreur, ancienneté du cash
 * détenu, dépassement de plafond et derniers mouvements.
 *
 * Le solde provient **exclusivement** du grand livre `cashMovements` : un
 * encaissement non enregistré en mouvement n'existe pas en caisse.
 */
export function computeCashRegister(
  state: DatabaseState,
  options: { now?: Date; movementsLimit?: number; staleAfterHours?: number } = {}
): CashRegisterOverview {
  const now = options.now ?? new Date();
  const movementsLimit = options.movementsLimit ?? 60;
  const staleAfterHours =
    options.staleAfterHours ??
    state.settings?.cashHeldAlertHours ??
    DEFAULT_CASH_ALERT_HOURS;

  const movements = [...(state.cashMovements || [])].sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  );

  const couriers: CourierCashPosition[] = (state.couriers || []).map((courier) => {
    const own = movements.filter((m) => m.courierId === courier.id);
    const balanceXof = own.reduce((sum, m) => sum + m.amountXof, 0);
    const collectedXof = own
      .filter((m) => m.type === 'COLLECT')
      .reduce((sum, m) => sum + Math.abs(m.amountXof), 0);
    const remittedXof = own
      .filter((m) => m.type === 'REMIT')
      .reduce((sum, m) => sum + Math.abs(m.amountXof), 0);
    const adjustmentsXof = own
      .filter((m) => m.type === 'ADJUST')
      .reduce((sum, m) => sum + m.amountXof, 0);

    const cashLimitXof =
      typeof courier.cashLimitXof === 'number' ? courier.cashLimitXof : DEFAULT_CASH_LIMIT_XOF;
    const overLimitXof =
      cashLimitXof > 0 && balanceXof > cashLimitXof ? balanceXof - cashLimitXof : 0;

    const held = (state.payments || []).filter(
      (p) => p.courierId === courier.id && isCashHeld(p)
    );
    const oldestHeldAt = held.reduce<string | null>((oldest, p) => {
      const at = p.collectedAt || p.createdAt;
      if (!oldest) return at;
      return new Date(at).getTime() < new Date(oldest).getTime() ? at : oldest;
    }, null);
    const heldHours = oldestHeldAt
      ? Math.max(0, Math.round(((now.getTime() - new Date(oldestHeldAt).getTime()) / 3_600_000) * 10) / 10)
      : null;

    return {
      courierId: courier.id,
      courierName: courier.name,
      phone: courier.phone,
      isActive: courier.isActive !== false,
      balanceXof,
      collectedXof,
      remittedXof,
      adjustmentsXof,
      cashLimitXof,
      overLimitXof,
      isOverLimit: overLimitXof > 0,
      oldestHeldAt,
      heldHours,
      isStale: balanceXof > 0 && heldHours !== null && heldHours >= staleAfterHours,
      heldPaymentsCount: held.length,
      lastMovementAt: own.length > 0 ? own[0].occurredAt : null,
    };
  });

  couriers.sort((a, b) => {
    if (b.balanceXof !== a.balanceXof) return b.balanceXof - a.balanceXof;
    return a.courierName.localeCompare(b.courierName, 'fr');
  });

  const totals = couriers.reduce(
    (acc, c) => ({
      balanceXof: acc.balanceXof + c.balanceXof,
      collectedXof: acc.collectedXof + c.collectedXof,
      remittedXof: acc.remittedXof + c.remittedXof,
      adjustmentsXof: acc.adjustmentsXof + c.adjustmentsXof,
      overLimitCount: acc.overLimitCount + (c.isOverLimit ? 1 : 0),
      staleCount: acc.staleCount + (c.isStale ? 1 : 0),
      couriersWithCash: acc.couriersWithCash + (c.balanceXof > 0 ? 1 : 0),
    }),
    {
      balanceXof: 0,
      collectedXof: 0,
      remittedXof: 0,
      adjustmentsXof: 0,
      overLimitCount: 0,
      staleCount: 0,
      couriersWithCash: 0,
    }
  );

  return {
    generatedAt: now.toISOString(),
    staleAfterHours,
    totals,
    couriers,
    movements: movements.slice(0, movementsLimit),
  };
}

/** Dernier mouvement d'un type donné pour un encaissement (idempotence). */
export function findMovementForPayment(
  state: DatabaseState,
  paymentId: string,
  type: CashMovement['type']
): CashMovement | undefined {
  return (state.cashMovements || []).find((m) => m.paymentId === paymentId && m.type === type);
}

/**
 * Enregistre (ou corrige) le mouvement `COLLECT` d'un encaissement.
 * Un encaissement corrigé avant remise met à jour son mouvement d'origine
 * plutôt que d'en empiler un second : le grand livre reste lisible.
 */
export function upsertCollectMovement(
  state: DatabaseState,
  payment: CashCollection,
  actor: string,
  now: string
): CashMovement | null {
  if (!payment.courierId || payment.collectedAmountXof <= 0) return null;
  if (!Array.isArray(state.cashMovements)) state.cashMovements = [];
  const existing = findMovementForPayment(state, payment.id, 'COLLECT');
  if (existing) {
    existing.amountXof = payment.collectedAmountXof;
    return existing;
  }
  const movement: CashMovement = {
    id: `cm-${payment.id}-collect`,
    courierId: payment.courierId,
    type: 'COLLECT',
    amountXof: payment.collectedAmountXof,
    paymentId: payment.id,
    orderReference: payment.orderReference,
    reference: payment.reference,
    note: `Encaissement espèces ${payment.orderReference} (reçu par ${payment.receivedBy || 'non renseigné'}).`,
    actor,
    occurredAt: payment.collectedAt || now,
    createdAt: now,
  };
  state.cashMovements.unshift(movement);
  return movement;
}

/** Enregistre le mouvement `REMIT` d'un encaissement remis directement. */
export function upsertRemitMovement(
  state: DatabaseState,
  payment: CashCollection,
  actor: string,
  now: string
): CashMovement | null {
  if (!payment.courierId || payment.collectedAmountXof <= 0) return null;
  if (!Array.isArray(state.cashMovements)) state.cashMovements = [];
  const existing = findMovementForPayment(state, payment.id, 'REMIT');
  if (existing) return existing;
  const movement: CashMovement = {
    id: `cm-${payment.id}-remit`,
    courierId: payment.courierId,
    type: 'REMIT',
    amountXof: -payment.collectedAmountXof,
    paymentId: payment.id,
    orderReference: payment.orderReference,
    reference: `REMISE-${payment.reference}`,
    note: `Remise au bureau de ${payment.orderReference}.`,
    actor,
    occurredAt: payment.remittedAt || now,
    createdAt: now,
  };
  state.cashMovements.unshift(movement);
  return movement;
}

export interface RemittanceAllocation {
  movements: CashMovement[];
  markedPayments: number;
  /** Montant remis qui n'a pas pu être rattaché à un encaissement précis. */
  unallocatedXof: number;
  balanceBeforeXof: number;
  balanceAfterXof: number;
}

/**
 * Applique une remise d'espèces : répartit le montant sur les encaissements
 * détenus (du plus ancien au plus récent) et crée les mouvements `REMIT`
 * correspondants. Fonction unique utilisée par la remise manuelle (C1) et par la
 * validation d'une clôture de caisse (C3).
 */
/**
 * Une journée clôturée (clôture approuvée) ne se réécrit pas : toute remise ou
 * ajustement postérieur est refusé, sinon le Z publié mentirait.
 */
export function assertDayNotLocked(
  state: DatabaseState,
  courierId: string,
  businessDate: string
): void {
  const closing = (state.cashClosings || []).find(
    (c) =>
      c.courierId === courierId &&
      c.businessDate === businessDate &&
      c.status === 'APPROVED' &&
      c.lockedAt != null
  );
  if (closing) {
    throw Object.assign(
      new Error(
        `Journée ${businessDate} verrouillée par la clôture ${closing.reference} : aucune écriture de caisse n’est plus autorisée sur cette date.`
      ),
      { status: 409 }
    );
  }
}

export function applyRemittance(
  state: DatabaseState,
  input: {
    courierId: string;
    amountXof: number;
    reference: string;
    note: string;
    actor: string;
    now: string;
  }
): RemittanceAllocation {
  if (!Array.isArray(state.cashMovements)) state.cashMovements = [];
  assertDayNotLocked(state, input.courierId, input.now.slice(0, 10));
  const balanceBeforeXof = courierBalanceXof(state, input.courierId);

  const held = (state.payments || [])
    .filter((p) => p.courierId === input.courierId && isCashHeld(p))
    .sort(
      (a, b) =>
        new Date(a.collectedAt || a.createdAt).getTime() -
        new Date(b.collectedAt || b.createdAt).getTime()
    );

  const movements: CashMovement[] = [];
  let remaining = input.amountXof;
  let markedPayments = 0;

  for (const pay of held) {
    if (remaining <= 0) break;
    if (pay.collectedAmountXof > remaining) continue;
    const allocated: CashMovement = {
      id: `cm-remit-${pay.id}-${Date.parse(input.now)}`,
      courierId: input.courierId,
      type: 'REMIT',
      amountXof: -pay.collectedAmountXof,
      paymentId: pay.id,
      orderReference: pay.orderReference,
      reference: input.reference,
      note: input.note,
      actor: input.actor,
      occurredAt: input.now,
      createdAt: input.now,
    };
    state.cashMovements.unshift(allocated);
    movements.push(allocated);

    pay.status = 'REMITTED';
    pay.remittedAt = input.now;
    remaining -= pay.collectedAmountXof;
    markedPayments += 1;
  }

  if (remaining > 0) {
    const unallocated: CashMovement = {
      id: `cm-remit-global-${Date.parse(input.now)}-${Math.random().toString(36).slice(2, 6)}`,
      courierId: input.courierId,
      type: 'REMIT',
      amountXof: -remaining,
      paymentId: null,
      orderReference: null,
      reference: input.reference,
      note: input.note,
      actor: input.actor,
      occurredAt: input.now,
      createdAt: input.now,
    };
    state.cashMovements.unshift(unallocated);
    movements.push(unallocated);
  }

  return {
    movements,
    markedPayments,
    unallocatedXof: Math.max(0, remaining),
    balanceBeforeXof,
    balanceAfterXof: courierBalanceXof(state, input.courierId),
  };
}
