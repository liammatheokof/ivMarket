import crypto from 'node:crypto';
import type {
  DatabaseState,
  Order,
  Receipt,
  ReceiptLine,
} from '../../shared/types.ts';

/**
 * Chantier C4 — reçu client numéroté, vérifiable et immuable.
 *
 * Principes :
 *  - **un reçu par encaissement** : le reçu atteste ce qui a réellement été
 *    encaissé, pas ce qui était prévu ;
 *  - **numérotation séquentielle** `REC-AAAA-NNNNNN` par exercice ;
 *  - **chaîne d'empreintes** : chaque reçu contient le hash du précédent, donc
 *    modifier ou supprimer un reçu casse la chaîne et devient détectable ;
 *  - **vérification publique** : un code court + une page HTML imprimable
 *    (58 mm) suffisent au client, sans exposer ses coordonnées complètes.
 */

/** Empreinte du premier reçu de la chaîne (64 zéros). */
export const RECEIPT_CHAIN_GENESIS = '0'.repeat(64);

/** Longueur du code de vérification dicté au client. */
export const RECEIPT_VERIFICATION_CODE_LENGTH = 8;

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Contenu canonique d'un reçu : tout ce qui ne doit jamais changer. */
export function receiptCanonicalPayload(receipt: Receipt): string {
  return [
    receipt.number,
    receipt.sequence,
    receipt.orderId,
    receipt.orderReference,
    receipt.paymentId ?? '',
    receipt.courierId ?? '',
    receipt.receivedBy,
    receipt.customerName,
    receipt.commune,
    receipt.subtotalXof,
    receipt.deliveryFeeXof,
    receipt.discountXof,
    receipt.totalXof,
    receipt.amountPaidXof,
    receipt.changeGivenXof,
    receipt.paymentMethod,
    receipt.issuedAt,
    receipt.issuedBy,
    receipt.lines
      .map((l) => `${l.label}|${l.variantLabel}|${l.quantity}|${l.unitPriceXof}|${l.totalXof}`)
      .join(';'),
    receipt.previousHash,
  ].join('#');
}

export function computeReceiptHash(receipt: Receipt): string {
  return sha256(receiptCanonicalPayload(receipt));
}

/** Code court : premiers et derniers caractères de l'empreinte. */
export function receiptVerificationCode(hash: string): string {
  return `${hash.slice(0, 4)}${hash.slice(-4)}`.toUpperCase();
}

/** Reçus triés dans l'ordre de la chaîne (sequence croissante). */
function orderedReceipts(state: DatabaseState): Receipt[] {
  return [...(state.receipts || [])].sort((a, b) => a.sequence - b.sequence);
}

/** Prochain numéro disponible pour l'exercice de `now`. */
export function nextReceiptNumber(state: DatabaseState, now: string): { number: string; sequence: number } {
  const year = now.slice(0, 4);
  const sameYear = (state.receipts || []).filter((r) => r.number.startsWith(`REC-${year}-`));
  const next = sameYear.length + 1;
  return {
    number: `REC-${year}-${String(next).padStart(6, '0')}`,
    sequence: (state.receipts || []).length + 1,
  };
}

/** Masque un téléphone : `+225 07 11 45 92 01` → `+225 07 ** ** 01`. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/[\s.-]+/g, '');
  const tail = digits.slice(-2);
  // « +225 » + l'indicatif opérateur (2 chiffres) restent lisibles.
  const head = digits.slice(0, 6);
  const prefix = head.length === 6 ? `${head.slice(0, 4)} ${head.slice(4)}` : head;
  return `${prefix} ** ** ${tail}`.trim();
}

function orderLines(order: Order): ReceiptLine[] {
  return (order.items || []).map((item) => ({
    label: item.productNameSnapshot,
    variantLabel: item.variantLabel ?? '',
    quantity: item.quantity,
    unitPriceXof: item.unitPublicPriceXof,
    totalXof: item.lineTotalXof ?? item.unitPublicPriceXof * item.quantity,
  }));
}

export interface IssueReceiptInput {
  orderId: string;
  paymentId: string | null;
  courierId: string | null;
  receivedBy: string;
  amountPaidXof: number;
  changeGivenXof: number;
  actor: string;
  now: string;
}

export interface IssueReceiptResult {
  receipt: Receipt;
  /** Faux si un reçu existait déjà pour cet encaissement (idempotence). */
  created: boolean;
}

/**
 * Émet le reçu d'un encaissement, ou renvoie celui déjà émis pour le même
 * paiement : un encaissement ne produit jamais deux reçus.
 */
export function issueReceipt(state: DatabaseState, input: IssueReceiptInput): IssueReceiptResult {
  if (!Array.isArray(state.receipts)) state.receipts = [];

  if (input.paymentId) {
    const existing = state.receipts.find((r) => r.paymentId === input.paymentId);
    if (existing) return { receipt: existing, created: false };
  }

  const order = state.orders.find((o) => o.id === input.orderId);
  if (!order) throw Object.assign(new Error('Commande introuvable pour le reçu.'), { status: 404 });

  const { number, sequence } = nextReceiptNumber(state, input.now);
  const last = orderedReceipts(state).at(-1) ?? null;

  const receipt: Receipt = {
    id: `rcp-${Date.parse(input.now)}-${sequence}`,
    number,
    sequence,
    orderId: order.id,
    orderReference: order.reference,
    paymentId: input.paymentId,
    courierId: input.courierId,
    receivedBy: input.receivedBy,
    customerName: order.customerName,
    customerPhone: maskPhone(order.customerPhone),
    commune: order.commune,
    lines: orderLines(order),
    subtotalXof: order.subtotalXof,
    deliveryFeeXof: order.deliveryFeeChargedXof,
    discountXof: order.discountXof ?? 0,
    totalXof: order.totalCustomerXof,
    amountPaidXof: Math.max(0, Math.round(input.amountPaidXof)),
    changeGivenXof: Math.max(0, Math.round(input.changeGivenXof)),
    // Les commandes historiques peuvent porter un moyen archivé : le reçu
    // n'atteste que des espèces, donc tout encaissement est un reçu COD.
    paymentMethod: 'COD',
    issuedAt: input.now,
    issuedBy: input.actor,
    status: 'ISSUED',
    voidedAt: null,
    voidReason: '',
    verificationCode: '',
    hash: '',
    previousHash: last?.hash ?? RECEIPT_CHAIN_GENESIS,
  };

  receipt.hash = computeReceiptHash(receipt);
  receipt.verificationCode = receiptVerificationCode(receipt.hash);
  state.receipts.push(receipt);
  return { receipt, created: true };
}

export function findReceipt(state: DatabaseState, numberOrId: string): Receipt | null {
  const needle = numberOrId.trim().toUpperCase();
  return (
    (state.receipts || []).find(
      (r) => r.number.toUpperCase() === needle || r.id === numberOrId || r.verificationCode === needle
    ) ?? null
  );
}

export interface ReceiptVerification {
  receipt: Receipt | null;
  /** Le reçu existe, n'est pas annulé et son empreinte est intacte. */
  valid: boolean;
  /** L'empreinte recalculée correspond à celle stockée. */
  hashIntact: boolean;
  /** Le reçu pointe bien sur l'empreinte de son prédécesseur. */
  chainLinked: boolean;
  /** Toute la chaîne est vérifiée jusqu'au premier reçu. */
  chainValid: boolean;
  reason: string;
}

/** Vérifie un reçu et l'intégrité de la chaîne complète. */
export function verifyReceipt(state: DatabaseState, numberOrId: string): ReceiptVerification {
  const receipt = findReceipt(state, numberOrId);
  if (!receipt) {
    return {
      receipt: null,
      valid: false,
      hashIntact: false,
      chainLinked: false,
      chainValid: false,
      reason: 'Reçu introuvable.',
    };
  }

  const hashIntact = computeReceiptHash(receipt) === receipt.hash;
  const ordered = orderedReceipts(state);
  const index = ordered.findIndex((r) => r.id === receipt.id);
  const predecessor = index > 0 ? ordered[index - 1] : null;
  const chainLinked = receipt.previousHash === (predecessor?.hash ?? RECEIPT_CHAIN_GENESIS);

  let chainValid = true;
  let reason = '';
  let previousHash = RECEIPT_CHAIN_GENESIS;
  for (const current of ordered) {
    if (computeReceiptHash(current) !== current.hash || current.previousHash !== previousHash) {
      chainValid = false;
      reason = `Chaîne rompue au reçu ${current.number}.`;
      break;
    }
    previousHash = current.hash;
  }

  const valid = hashIntact && chainLinked && chainValid && receipt.status === 'ISSUED';
  if (!valid && !reason) {
    reason =
      receipt.status === 'VOID'
        ? `Reçu annulé${receipt.voidReason ? ` (${receipt.voidReason})` : ''}.`
        : 'Empreinte du reçu invalide : le document a été modifié.';
  }
  return { receipt, valid, hashIntact, chainLinked, chainValid, reason };
}

/** Annule un reçu (remboursement, erreur de caisse) sans le supprimer. */
export function voidReceipt(
  state: DatabaseState,
  numberOrId: string,
  input: { reason: string; actor: string; now: string }
): Receipt {
  const receipt = findReceipt(state, numberOrId);
  if (!receipt) throw Object.assign(new Error('Reçu introuvable.'), { status: 404 });
  if (receipt.status === 'VOID') {
    throw Object.assign(new Error('Reçu déjà annulé.'), { status: 409 });
  }
  const reason = input.reason.trim();
  if (reason.length < 5) {
    throw Object.assign(new Error('Motif d’annulation requis (min. 5 caractères).'), { status: 400 });
  }
  receipt.status = 'VOID';
  receipt.voidedAt = input.now;
  receipt.voidReason = reason;
  return receipt;
}

/** Vue publique : ni téléphone complet, ni adresse, ni coordonnées internes. */
export function publicReceiptView(state: DatabaseState, number: string): {
  number: string;
  issuedAt: string;
  orderReference: string;
  merchantName: string;
  customerName: string;
  /** Téléphone déjà masqué à l'émission (`+225 07 ** ** 01`). */
  customerPhone: string;
  commune: string;
  amountPaidXof: number;
  changeGivenXof: number;
  totalXof: number;
  paymentMethod: string;
  receivedBy: string;
  status: Receipt['status'];
  verificationCode: string;
  hash: string;
  valid: boolean;
  reason: string;
} | null {
  const verification = verifyReceipt(state, number);
  if (!verification.receipt) return null;
  const receipt = verification.receipt;
  return {
    number: receipt.number,
    issuedAt: receipt.issuedAt,
    orderReference: receipt.orderReference,
    merchantName: state.settings?.platformName || 'BabiSource',
    customerName: receipt.customerName,
    customerPhone: receipt.customerPhone,
    commune: receipt.commune,
    amountPaidXof: receipt.amountPaidXof,
    changeGivenXof: receipt.changeGivenXof,
    totalXof: receipt.totalXof,
    paymentMethod: receipt.paymentMethod,
    receivedBy: receipt.receivedBy,
    status: receipt.status,
    verificationCode: receipt.verificationCode,
    hash: receipt.hash,
    valid: verification.valid,
    reason: verification.reason,
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatXof(value: number): string {
  return `${value.toLocaleString('fr-FR')} FCFA`;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Rendu HTML autonome du reçu : lisible sur écran, imprimable en 58 mm
 * (imprimante thermique du livreur) comme en A5.
 */
export function renderReceiptHtml(options: {
  receipt: Receipt;
  publicView: NonNullable<ReturnType<typeof publicReceiptView>>;
  qrSvg: string;
  verificationUrl: string;
  printUrl: string;
  showCustomerContact?: boolean;
}): string {
  const { receipt, publicView, qrSvg, verificationUrl, printUrl } = options;
  const lines = receipt.lines
    .map(
      (line) => `<tr>
      <td class="lib">${escapeHtml(line.label)}${
        line.variantLabel ? `<span class="var">${escapeHtml(line.variantLabel)}</span>` : ''
      }</td>
      <td class="qty">${line.quantity}</td>
      <td class="amt">${formatXof(line.totalXof)}</td>
    </tr>`
    )
    .join('');

  const statusBanner =
    receipt.status === 'VOID'
      ? `<p class="void">REÇU ANNULÉ — ${escapeHtml(receipt.voidReason)}</p>`
      : '';

  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8" />
<title>Reçu ${escapeHtml(receipt.number)} — ${escapeHtml(publicView.merchantName)}</title>
<style>
  :root { --ink: #111827; --muted: #6b7280; --line: #d1d5db; }
  * { box-sizing: border-box; }
  body { font-family: "Helvetica Neue", Arial, sans-serif; color: var(--ink); background: #f8fafc; margin: 0; padding: 16px; }
  .receipt { width: 58mm; min-height: 90mm; margin: 0 auto; background: #fff; padding: 3mm; font-size: 9px; line-height: 1.35; }
  h1 { font-size: 12px; margin: 0; text-align: center; text-transform: uppercase; letter-spacing: .5px; }
  .sub { text-align: center; color: var(--muted); font-size: 8px; margin: 2px 0 6px; }
  .num { text-align: center; font-weight: 700; font-family: ui-monospace, Menlo, monospace; font-size: 10px; margin-bottom: 2px; }
  table { width: 100%; border-collapse: collapse; }
  .items { margin: 4px 0; }
  .items th { text-align: left; font-size: 7.5px; color: var(--muted); font-weight: 600; border-bottom: 1px solid var(--line); padding-bottom: 2px; }
  .items td { padding: 1.5px 0; vertical-align: top; }
  .items .qty { width: 7mm; text-align: center; }
  .items .amt { width: 17mm; text-align: right; font-family: ui-monospace, Menlo, monospace; }
  .var { display: block; color: var(--muted); font-size: 7.5px; }
  .totals td { padding: 1px 0; }
  .totals .lbl { color: var(--muted); }
  .totals .val { text-align: right; font-family: ui-monospace, Menlo, monospace; }
  .grand { border-top: 1px dashed var(--line); margin-top: 3px; padding-top: 3px; font-weight: 700; font-size: 10.5px; }
  .meta { color: var(--muted); font-size: 7.5px; margin-top: 5px; }
  .qr { text-align: center; margin-top: 6px; }
  .qr svg { width: 26mm; height: 26mm; }
  .code { text-align: center; font-family: ui-monospace, Menlo, monospace; font-size: 9px; letter-spacing: 1px; }
  .url { text-align: center; font-size: 6.5px; color: var(--muted); word-break: break-all; }
  .void { border: 1px solid #dc2626; color: #b91c1c; text-align: center; font-weight: 700; padding: 2px; margin: 4px 0; font-size: 8.5px; }
  .foot { text-align: center; font-size: 6.5px; color: var(--muted); margin-top: 6px; }
  .toolbar { max-width: 58mm; margin: 0 auto 10px; display: flex; gap: 6px; justify-content: center; }
  .toolbar button { font: inherit; font-size: 11px; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--line); background: #fff; cursor: pointer; }
  @media print {
    body { background: #fff; padding: 0; }
    .toolbar { display: none; }
    .receipt { margin: 0; box-shadow: none; }
  }
  @page { size: 58mm auto; margin: 0; }
</style>
</head>
<body>
  <div class="toolbar">
    <button onclick="window.print()">Imprimer</button>
    <a href="${escapeHtml(verificationUrl)}"><button type="button">Vérifier</button></a>
  </div>
  <div class="receipt">
    <h1>${escapeHtml(publicView.merchantName)}</h1>
    <p class="sub">Reçu d'encaissement en espèces</p>
    <p class="num">${escapeHtml(receipt.number)}</p>
    ${statusBanner}
    <div class="meta">
      <table>
        <tr><td>Date</td><td class="val">${formatDate(receipt.issuedAt)}</td></tr>
        <tr><td>Commande</td><td class="val">${escapeHtml(receipt.orderReference)}</td></tr>
        <tr><td>Client</td><td class="val">${escapeHtml(receipt.customerName)}</td></tr>
        <tr><td>Commune</td><td class="val">${escapeHtml(receipt.commune)}</td></tr>
        <tr><td>Encaissé par</td><td class="val">${escapeHtml(receipt.receivedBy)}</td></tr>
      </table>
    </div>
    <table class="items">
      <thead><tr><th>Article</th><th class="qty">Qté</th><th class="amt">Montant</th></tr></thead>
      <tbody>${lines}</tbody>
    </table>
    <table class="totals">
      <tr><td class="lbl">Sous-total</td><td class="val">${formatXof(receipt.subtotalXof)}</td></tr>
      <tr><td class="lbl">Livraison</td><td class="val">${formatXof(receipt.deliveryFeeXof)}</td></tr>
      ${receipt.discountXof > 0 ? `<tr><td class="lbl">Remise</td><td class="val">−${formatXof(receipt.discountXof)}</td></tr>` : ''}
      <tr><td class="lbl">Total commande</td><td class="val">${formatXof(receipt.totalXof)}</td></tr>
      <tr class="grand"><td>Espèces reçues</td><td class="val">${formatXof(receipt.amountPaidXof)}</td></tr>
      ${receipt.changeGivenXof > 0 ? `<tr><td class="lbl">Monnaie rendue</td><td class="val">${formatXof(receipt.changeGivenXof)}</td></tr>` : ''}
    </table>
    <div class="qr">${qrSvg}</div>
    <p class="code">${escapeHtml(receipt.verificationCode)}</p>
    <p class="url">${escapeHtml(verificationUrl)}</p>
    <p class="foot">
      Paiement en espèces à la livraison — aucun frais.<br />
      Ce reçu atteste le montant encaissé ; conservez-le jusqu'à la fin de la garantie.<br />
      Empreinte ${escapeHtml(receipt.hash.slice(0, 16))}… · reçu n° ${receipt.sequence}
    </p>
    <p class="foot" style="display:none">${escapeHtml(printUrl)}</p>
  </div>
</body>
</html>`;
}
