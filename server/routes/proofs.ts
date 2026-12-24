import express from 'express';
import { loadState } from '../store.ts';
import { requireAuth } from '../middleware/auth.ts';
import {
  authorizeProofAccess,
  isValidProofFilename,
  readPrivateProofFile,
} from '../lib/proofStorage.ts';

export const proofsRouter = express.Router();

/**
 * Distribution authentifiée et isolée par rôle/ressource des justificatifs privés
 * (preuves de livraison, photos de retour, pièces jointes de litiges).
 */
proofsRouter.get('/:filename', requireAuth, async (req, res) => {
  const filename = String(req.params.filename || '');
  if (!isValidProofFilename(filename)) {
    res.status(400).json({ error: 'Identifiant de justificatif invalide.' });
    return;
  }

  const state = loadState();
  if (!authorizeProofAccess(req.auth!, state, filename)) {
    res.status(403).json({ error: 'Accès non autorisé à ce justificatif.' });
    return;
  }

  const file = await readPrivateProofFile(filename);
  if (!file) {
    res.status(404).json({ error: 'Justificatif introuvable.' });
    return;
  }

  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', String(file.buffer.length));
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  res.send(file.buffer);
});
