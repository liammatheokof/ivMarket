import express from 'express';
import { z } from 'zod';
import type { Request } from 'express';
import { loadState, withTransaction } from '../store.ts';
import { pushAudit } from '../lib/audit.ts';
import { requireAnyPermission, requirePermission } from '../middleware/auth.ts';
import {
  findReceipt,
  issueReceipt,
  publicReceiptView,
  renderReceiptHtml,
  verifyReceipt,
  voidReceipt,
} from '../lib/receipts.ts';
import { qrSvg } from '../lib/qr.ts';

/**
 * Chantier C4 — reçus d'encaissement.
 *
 * Deux surfaces :
 *  - `receiptsRouter` (back-office) : liste, détail, vérification de la chaîne,
 *    annulation motivée, impression complète ;
 *  - `receiptsPublicRouter` : vérification publique par numéro ou par code court
 *    et page imprimable — c'est ce que le client voit en scannant le QR.
 */

export const receiptsRouter = express.Router();
export const receiptsPublicRouter = express.Router();

function baseUrl(req: Request): string {
  return `${req.protocol}://${req.get('host') || 'localhost'}`;
}

function verificationUrlFor(req: Request, number: string): string {
  return `${baseUrl(req)}/api/v1/public/receipts/${encodeURIComponent(number)}`;
}

function printUrlFor(req: Request, number: string): string {
  return `${baseUrl(req)}/api/v1/public/receipts/${encodeURIComponent(number)}/print`;
}

/** Liste des reçus (jour, livreur, recherche plein texte). */
receiptsRouter.get('/', requireAnyPermission(['finance', 'orders', 'logistics']), (req, res) => {
  const state = loadState();
  const date = typeof req.query.date === 'string' ? req.query.date : null;
  const courierId = typeof req.query.courierId === 'string' ? req.query.courierId : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  const receipts = [...(state.receipts || [])]
    .filter((r) => (date ? r.issuedAt.slice(0, 10) === date : true))
    .filter((r) => (courierId ? r.courierId === courierId : true))
    .filter((r) =>
      search
        ? [r.number, r.orderReference, r.customerName, r.receivedBy, r.verificationCode]
            .join(' ')
            .toLowerCase()
            .includes(search)
        : true
    )
    .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());

  res.json({
    date,
    count: receipts.length,
    totals: {
      issued: receipts.filter((r) => r.status === 'ISSUED').length,
      voided: receipts.filter((r) => r.status === 'VOID').length,
      amountXof: receipts.filter((r) => r.status === 'ISSUED').reduce((s, r) => s + r.amountPaidXof, 0),
    },
    receipts: receipts.map((r) => ({
      ...r,
      verifyUrl: verificationUrlFor(req, r.number),
      printUrl: printUrlFor(req, r.number),
    })),
  });
});

/** Détail d'un reçu + état de la chaîne. */
receiptsRouter.get('/:number', requireAnyPermission(['finance', 'orders', 'logistics']), (req, res) => {
  const state = loadState();
  const verification = verifyReceipt(state, req.params.number);
  if (!verification.receipt) {
    res.status(404).json({ error: 'Reçu introuvable.' });
    return;
  }
  res.json({
    ...verification,
    verifyUrl: verificationUrlFor(req, verification.receipt.number),
    printUrl: printUrlFor(req, verification.receipt.number),
  });
});

/** Vérification explicite de la chaîne d'empreintes. */
receiptsRouter.get(
  '/:number/verify',
  requireAnyPermission(['finance', 'orders', 'logistics']),
  (req, res) => {
    const state = loadState();
    const verification = verifyReceipt(state, req.params.number);
    res.status(verification.receipt ? 200 : 404).json(verification);
  }
);

/** Réémission d'un reçu depuis la commande (rattrapage d'un encaissement ancien). */
receiptsRouter.post('/', requirePermission('finance'), async (req, res) => {
  const schema = z.object({
    orderId: z.string().min(1),
    paymentId: z.string().nullable().optional().default(null),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Émission de reçu invalide.' });
    return;
  }
  try {
    const result = await withTransaction((state) => {
      const order = state.orders.find((o) => o.id === parsed.data.orderId);
      if (!order) throw Object.assign(new Error('Commande introuvable.'), { status: 404 });
      const payment = parsed.data.paymentId
        ? state.payments.find((p) => p.id === parsed.data.paymentId) ?? null
        : state.payments.find((p) => p.orderId === order.id) ?? null;
      if (!payment || payment.collectedAmountXof <= 0) {
        throw Object.assign(
          new Error('Aucun encaissement à attester sur cette commande.'),
          { status: 400 }
        );
      }
      const issued = issueReceipt(state, {
        orderId: order.id,
        paymentId: payment.id,
        courierId: payment.courierId,
        receivedBy: payment.receivedBy || req.auth!.displayName,
        amountPaidXof: payment.collectedAmountXof - payment.paymentFeeXof,
        changeGivenXof: 0,
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
      });
      if (issued.created) {
        pushAudit(
          state,
          'RECEIPT_ISSUED',
          'RECEIPT',
          issued.receipt.id,
          `Reçu ${issued.receipt.number} émis pour ${order.reference} (${issued.receipt.amountPaidXof} FCFA).`,
          null,
          issued.receipt.number,
          { name: req.auth!.displayName, role: req.auth!.effectiveRole }
        );
      }
      return issued;
    });
    res.status(result.created ? 201 : 200).json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Annulation motivée (remboursement, erreur) : le reçu reste dans le journal. */
receiptsRouter.post('/:number/void', requirePermission('finance'), async (req, res) => {
  const schema = z.object({ reason: z.string().trim().min(5).max(240) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Motif d’annulation requis (min. 5 caractères).' });
    return;
  }
  try {
    const receipt = await withTransaction((state) => {
      const updated = voidReceipt(state, req.params.number, {
        reason: parsed.data.reason,
        actor: req.auth!.displayName,
        now: new Date().toISOString(),
      });
      pushAudit(
        state,
        'RECEIPT_VOIDED',
        'RECEIPT',
        updated.id,
        `Reçu ${updated.number} annulé : ${updated.voidReason}`,
        'ISSUED',
        'VOID',
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return updated;
    });
    res.json(receipt);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

/** Impression complète (coordonnées client non masquées) — back-office. */
receiptsRouter.get('/:number/print', requireAnyPermission(['finance', 'orders', 'logistics']), (req, res) => {
  const state = loadState();
  const receipt = findReceipt(state, req.params.number);
  if (!receipt) {
    res.status(404).send('Reçu introuvable.');
    return;
  }
  const publicView = publicReceiptView(state, receipt.number);
  if (!publicView) {
    res.status(404).send('Reçu introuvable.');
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(
    renderReceiptHtml({
      receipt,
      publicView,
      qrSvg: qrSvg(verificationUrlFor(req, receipt.number), { unit: 4 }),
      verificationUrl: verificationUrlFor(req, receipt.number),
      printUrl: printUrlFor(req, receipt.number),
      showCustomerContact: true,
    })
  );
});

// ---------------------------------------------------------------------------
// Surface publique : ce que voit le client qui scanne le QR du reçu
// ---------------------------------------------------------------------------

receiptsPublicRouter.get('/:number', (req, res) => {
  const state = loadState();
  const view = publicReceiptView(state, req.params.number);
  if (!view) {
    res.status(404).json({ error: 'Reçu introuvable.' });
    return;
  }
  res.json(view);
});

/** Page HTML imprimable en 58 mm (téléphone du client ou thermique du livreur). */
receiptsPublicRouter.get('/:number/print', (req, res) => {
  const state = loadState();
  const receipt = findReceipt(state, req.params.number);
  const publicView = receipt ? publicReceiptView(state, receipt.number) : null;
  if (!receipt || !publicView) {
    res.status(404).send('Reçu introuvable.');
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(
    renderReceiptHtml({
      receipt,
      publicView,
      qrSvg: qrSvg(verificationUrlFor(req, receipt.number), { unit: 4 }),
      verificationUrl: verificationUrlFor(req, receipt.number),
      printUrl: printUrlFor(req, receipt.number),
    })
  );
});
