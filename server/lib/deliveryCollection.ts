import type {
  CashCollection,
  CashMovement,
  DatabaseState,
  Order,
  SupplierSubOrder,
} from '../../shared/types.ts';
import {
  courierCashLimitXof,
  syncCourierSuspension,
  upsertCollectMovement,
} from './cashRegister.ts';
import { issueReceipt } from './receipts.ts';

/** Statuts de sous-commande considérés comme « livrée » (le colis est parti). */
export const DELIVERED_SUB_STATUSES: SupplierSubOrder['status'][] = [
  'DELIVERED',
  'PAYMENT_PENDING',
  'PAYMENT_CONFIRMED',
  'COMPLETED',
];

/** Statuts qui ne bloquent plus l'encaissement de la commande. */
const NON_BLOCKING_SUB_STATUSES: SupplierSubOrder['status'][] = [
  ...DELIVERED_SUB_STATUSES,
  'CANCELLED',
  'SUPPLIER_REJECTED',
  'REFUNDED',
];

/** Espèces restant à encaisser sur la commande (0 si réglée ou non-COD). */
export function orderCashRemainingXof(state: DatabaseState, order: Order): number {
  if (order.paymentMethod !== 'COD') return 0;
  const payment = state.payments.find((p) => p.orderId === order.id);
  if (!payment || payment.status === 'REFUNDED') return 0;
  return Math.max(0, payment.expectedAmountXof - payment.collectedAmountXof);
}

/**
 * Espèces à encaisser **lors de cette livraison**.
 *
 * Une commande peut être livrée en plusieurs colis : le client règle la totalité
 * à la dernière livraison, sinon il paierait plusieurs fois la même commande.
 * D'où la règle : le cash est dû à la livraison qui solde la commande.
 */
export function cashDueOnDelivery(state: DatabaseState, sub: SupplierSubOrder): number {
  const order = state.orders.find((o) => o.id === sub.orderId);
  if (!order) return 0;
  const remaining = orderCashRemainingXof(state, order);
  if (remaining <= 0) return 0;

  const otherUndelivered = state.subOrders.some(
    (s) =>
      s.orderId === order.id &&
      s.id !== sub.id &&
      !NON_BLOCKING_SUB_STATUSES.includes(s.status)
  );
  return otherUndelivered ? 0 : remaining;
}

export interface DeliveryCollectionInput {
  sub: SupplierSubOrder;
  courierId: string;
  courierName: string;
  /** Espèces remises par le client au livreur. */
  cashReceivedXof: number;
  /** Monnaie rendue au client (le livreur garde le net). */
  changeGivenXof: number;
  /** Le client a refusé de payer (livraison acceptée quand même, motif requis). */
  cashRefused: boolean;
  refusalReason: string;
  actor: string;
  now: string;
}

export interface DeliveryCollectionResult {
  dueXof: number;
  receivedXof: number;
  changeGivenXof: number;
  netXof: number;
  shortfallXof: number;
  refused: boolean;
  paymentId: string | null;
  paymentStatus: CashCollection['status'] | null;
  movement: CashMovement | null;
  receipt: {
    /** Numéro légal du reçu (`REC-AAAA-NNNNNN`) — chantier C4. */
    number: string;
    receiptId: string;
    orderReference: string;
    amountXof: number;
    changeGivenXof: number;
    receivedBy: string;
    receivedAt: string;
    verificationCode: string;
    hash: string;
    verifyUrl: string;
    printUrl: string;
    /** Référence de l'encaissement (grand livre) — `CASH-xxx`. */
    paymentReference: string;
  } | null;
  /** Solde de caisse du livreur après encaissement (null si rien encaissé). */
  courierBalanceAfterXof: number | null;
  overLimit: boolean;
  /** Vrai si l'encaissement a déclenché (ou maintenu) la suspension du livreur. */
  courierSuspended: boolean;
  suspensionReason: string;
}

function badRequest(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

/**
 * Enregistre l'encaissement au moment de la livraison (chantier C2).
 *
 * Une seule action côté livreur : il déclare le cash reçu, la plateforme met à
 * jour l'encaissement (`CashCollection`), le grand livre de caisse
 * (`CashMovement COLLECT`) et le journal financier. Le cash reste dans la caisse
 * du livreur : seule une remise le fait sortir (chantier C1).
 */
export function collectCashAtDelivery(
  state: DatabaseState,
  input: DeliveryCollectionInput
): DeliveryCollectionResult {
  const { sub, courierId, courierName, now } = input;
  const received = Math.round(input.cashReceivedXof);
  const change = Math.round(input.changeGivenXof);

  if (!Number.isFinite(received) || received < 0) badRequest('Montant reçu invalide.');
  if (!Number.isFinite(change) || change < 0) badRequest('Montant rendu invalide.');

  const due = cashDueOnDelivery(state, sub);

  if (input.cashRefused) {
    if (due <= 0) {
      badRequest('Aucune espèce n’est attendue sur cette livraison : le refus de paiement est sans objet.');
    }
    if (received > 0) {
      badRequest('Un refus de paiement ne peut pas être accompagné d’espèces reçues.');
    }
    if (input.refusalReason.trim().length < 5) {
      badRequest('Motif du refus de paiement requis (min. 5 caractères).');
    }
    const payment = state.payments.find((p) => p.orderId === sub.orderId) ?? null;
    if (payment) {
      payment.note = [
        payment.note,
        `Livraison ${sub.reference} : refus de paiement (${input.refusalReason.trim()}).`,
      ]
        .filter(Boolean)
        .join('\n');
    }
    return {
      dueXof: due,
      receivedXof: 0,
      changeGivenXof: 0,
      netXof: 0,
      shortfallXof: due,
      refused: true,
      paymentId: payment?.id ?? null,
      paymentStatus: payment?.status ?? null,
      movement: null,
      receipt: null,
      courierBalanceAfterXof: null,
      overLimit: false,
      courierSuspended: false,
      suspensionReason: '',
    };
  }

  if (due <= 0) {
    if (received > 0) {
      badRequest(
        'Aucune espèce n’est à encaisser sur cette livraison (commande réglée, ou paiement dû à la dernière livraison de la commande).'
      );
    }
    return {
      dueXof: 0,
      receivedXof: 0,
      changeGivenXof: 0,
      netXof: 0,
      shortfallXof: 0,
      refused: false,
      paymentId: null,
      paymentStatus: null,
      movement: null,
      receipt: null,
      courierBalanceAfterXof: null,
      overLimit: false,
      courierSuspended: false,
      suspensionReason: '',
    };
  }

  if (received < due) {
    badRequest(
      `Montant reçu insuffisant : ${due} FCFA attendus, ${received} FCFA déclarés. Déclarez un refus de paiement avec motif si le client n’a pas payé.`
    );
  }
  const maxChange = received - due;
  if (change > maxChange) {
    badRequest(
      `Rendu de monnaie supérieur au trop-perçu (${maxChange} FCFA). Vérifiez le montant reçu et la monnaie rendue.`
    );
  }

  const order = state.orders.find((o) => o.id === sub.orderId);
  if (!order) badRequest('Commande introuvable pour cet encaissement.');
  const payment = state.payments.find((p) => p.orderId === sub.orderId);
  if (!payment) badRequest('Aucun encaissement à mettre à jour pour cette commande.');
  if (payment.status === 'REFUNDED') {
    badRequest('Cette commande a été remboursée : encaissement impossible.');
  }

  const net = received - change;
  const before = payment.collectedAmountXof;
  payment.collectedAmountXof = before + net;
  payment.varianceXof = payment.collectedAmountXof - payment.expectedAmountXof;
  payment.receivedBy = courierName;
  payment.courierId = courierId;
  payment.collectedAt = payment.collectedAt || now;
  payment.paymentFeeXof = 0; // espèces uniquement : aucun frais de passerelle
  if (payment.reference.startsWith('COD-')) {
    payment.reference = `CASH-${order.reference.slice(-3)}`;
  }
  payment.status =
    payment.collectedAmountXof >= payment.expectedAmountXof
      ? 'COLLECTED'
      : payment.collectedAmountXof > 0
        ? 'PARTIAL'
        : 'PENDING';
  if (payment.status === 'COLLECTED') payment.verifiedBy = payment.verifiedBy || input.actor;

  const movement = upsertCollectMovement(state, payment, courierName, now);

  state.ledger.unshift({
    id: `led-collect-${payment.id}-${Date.parse(now)}`,
    direction: 'INFLOW',
    entryType: 'CUSTOMER_PAYMENT',
    amountXof: net,
    reference: payment.reference,
    orderId: order.id,
    supplierId: null,
    description: `Encaissement espèces ${order.reference} par ${courierName} (reçu par le livreur, remise en attente).`,
    actor: input.actor,
    createdAt: now,
  });

  const balanceAfter =
    movement === null
      ? null
      : (state.cashMovements || [])
          .filter((m) => m.courierId === courierId)
          .reduce((sum, m) => sum + m.amountXof, 0);
  const courier = state.couriers.find((c) => c.id === courierId);
  const limit = courierCashLimitXof(courier);
  // Plafond dépassé → le livreur est suspendu pour les nouvelles courses cash.
  const suspension = syncCourierSuspension(state, courierId, { actor: input.actor, now });

  // C4 : le reçu numéroté est émis dans la même transaction que l'encaissement,
  // donc il n'existe jamais d'espèces encaissées sans preuve client.
  const issued = issueReceipt(state, {
    orderId: order.id,
    paymentId: payment.id,
    courierId,
    receivedBy: courierName,
    amountPaidXof: net,
    changeGivenXof: change,
    actor: input.actor,
    now,
  });

  return {
    dueXof: due,
    receivedXof: received,
    changeGivenXof: change,
    netXof: net,
    shortfallXof: Math.max(0, due - received),
    refused: false,
    paymentId: payment.id,
    paymentStatus: payment.status,
    movement,
    receipt: {
      number: issued.receipt.number,
      receiptId: issued.receipt.id,
      orderReference: order.reference,
      amountXof: issued.receipt.amountPaidXof,
      changeGivenXof: change,
      receivedBy: courierName,
      receivedAt: issued.receipt.issuedAt,
      verificationCode: issued.receipt.verificationCode,
      hash: issued.receipt.hash,
      verifyUrl: `/api/v1/public/receipts/${issued.receipt.number}`,
      printUrl: `/api/v1/public/receipts/${issued.receipt.number}/print`,
      paymentReference: payment.reference,
    },
    courierBalanceAfterXof: balanceAfter,
    overLimit: limit > 0 && balanceAfter !== null && balanceAfter > limit,
    courierSuspended: suspension.suspended,
    suspensionReason: suspension.suspended ? courier?.suspensionReason || '' : '',
  };
}
