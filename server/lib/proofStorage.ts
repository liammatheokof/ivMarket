import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { hasPermission, type DatabaseState } from '../../shared/types.ts';
import type { AuthContext } from '../middleware/auth.ts';
import { sniffImageType } from './imageValidation.ts';
import { downloadProofMediaFromSupabase, uploadProofMediaToSupabase } from '../supabase.ts';

export const PRIVATE_PROOF_DIR = path.resolve(process.cwd(), 'data/private_uploads/proofs');
export const MAX_PROOF_BYTES = 3 * 1024 * 1024; // 3 Mo
export const PROOF_API_PREFIX = '/api/v1/proofs/';

const SAFE_PROOF_FILENAME_RE = /^[a-zA-Z0-9_-]+\.(webp|avif|png|jpg)$/;
const PROOF_DATA_URL_RE = /^data:(image\/(?:webp|avif|png|jpeg));base64,([A-Za-z0-9+/=]+)$/;

export function isValidProofFilename(filename: string): boolean {
  return SAFE_PROOF_FILENAME_RE.test(filename);
}

export function resolveSafeProofPath(filename: string): string | null {
  if (!isValidProofFilename(filename)) return null;
  const baseDir = path.resolve(PRIVATE_PROOF_DIR);
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

export function extractProofFilenameFromUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const cleaned = url.split('?')[0].split('#')[0];
  let rawName: string | null = null;
  if (cleaned.startsWith(PROOF_API_PREFIX)) {
    rawName = cleaned.slice(PROOF_API_PREFIX.length);
  } else if (cleaned.startsWith('/uploads/proofs/')) {
    rawName = cleaned.slice('/uploads/proofs/'.length);
  }
  if (!rawName || !isValidProofFilename(rawName)) return null;
  return rawName;
}

export function normalizeProofUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const filename = extractProofFilenameFromUrl(url);
  return filename ? `${PROOF_API_PREFIX}${filename}` : url;
}

export async function savePrivateProofPhoto(
  photoDataUrl: string,
  prefix: string,
  entityId: string
): Promise<{ url: string; filename: string; provider: 'supabase' | 'local' }> {
  const match = PROOF_DATA_URL_RE.exec(photoDataUrl);
  if (!match) {
    throw Object.assign(
      new Error('Format justificatif non autorisé (WebP, AVIF, PNG ou JPEG).'),
      { status: 400 }
    );
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_PROOF_BYTES) {
    throw Object.assign(
      new Error('Photo trop volumineuse (3 Mo maximum).'),
      { status: 400 }
    );
  }
  const sniffed = sniffImageType(buffer);
  if (!sniffed || sniffed.mime !== match[1]) {
    throw Object.assign(
      new Error('Signature binaire de la photo invalide.'),
      { status: 400 }
    );
  }

  const safePrefix = String(prefix).replace(/[^a-zA-Z0-9_-]/g, '') || 'proof';
  const safeId = String(entityId).replace(/[^a-zA-Z0-9_-]/g, '') || 'item';
  const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12);
  const filename = `${safePrefix}-${safeId}-${hash}.${sniffed.ext}`;

  const uploadedToSupabase = await uploadProofMediaToSupabase(filename, buffer, sniffed.mime);
  if (uploadedToSupabase) {
    return {
      url: `${PROOF_API_PREFIX}${filename}`,
      filename,
      provider: 'supabase',
    };
  }

  const targetPath = resolveSafeProofPath(filename);
  if (!targetPath) {
    throw Object.assign(new Error('Nom de justificatif invalide.'), { status: 400 });
  }
  fs.mkdirSync(PRIVATE_PROOF_DIR, { recursive: true });
  fs.writeFileSync(targetPath, buffer);
  return {
    url: `${PROOF_API_PREFIX}${filename}`,
    filename,
    provider: 'local',
  };
}

export async function readPrivateProofFile(
  filename: string
): Promise<{ buffer: Buffer; mime: string } | null> {
  const safePath = resolveSafeProofPath(filename);
  if (!safePath) return null;

  let buffer: Buffer | null = null;
  if (fs.existsSync(safePath)) {
    buffer = fs.readFileSync(safePath);
  } else {
    buffer = await downloadProofMediaFromSupabase(filename);
  }

  if (!buffer || buffer.length === 0) return null;
  const sniffed = sniffImageType(buffer);
  if (!sniffed) return null;
  return { buffer, mime: sniffed.mime };
}

/**
 * Contrôle d'autorisation strict pour la consultation d'un justificatif privé :
 * - Staff back-office autorisé (orders, orders:read, aftersales, logistics, finance)
 * - Livreur : uniquement les justificatifs liés à ses propres courses (courierId)
 * - Fournisseur : uniquement les justificatifs de retour/litige de ses propres sous-commandes (supplierId)
 */
export function authorizeProofAccess(
  auth: AuthContext,
  state: DatabaseState,
  filename: string
): boolean {
  if (!isValidProofFilename(filename)) return false;

  const role = auth.effectiveRole;

  if (
    auth.role !== 'SUPPLIER' &&
    auth.role !== 'COURIER' &&
    role !== 'SUPPLIER' &&
    role !== 'COURIER' &&
    role !== 'USER' &&
    role !== 'MP' &&
    (hasPermission(role, 'orders') ||
      hasPermission(role, 'orders:read') ||
      hasPermission(role, 'aftersales') ||
      hasPermission(role, 'logistics') ||
      hasPermission(role, 'finance'))
  ) {
    return true;
  }

  if (auth.role === 'COURIER') {
    if (!auth.courierId) return false;
    return state.subOrders.some((sub) => {
      if (sub.courierId !== auth.courierId) return false;
      const files = [
        extractProofFilenameFromUrl(sub.proofOfDelivery?.photoUrl),
        extractProofFilenameFromUrl(sub.returnInfo?.photoUrl),
        extractProofFilenameFromUrl(sub.disputeInfo?.evidencePhotoUrl),
      ];
      return files.includes(filename);
    });
  }

  if (auth.role === 'SUPPLIER') {
    if (!auth.supplierId) return false;
    return state.subOrders.some((sub) => {
      if (sub.assignedSupplierId !== auth.supplierId) return false;
      // N'expose pas la photo de remise client finale aux fournisseurs ; uniquement retours & litiges.
      const files = [
        extractProofFilenameFromUrl(sub.returnInfo?.photoUrl),
        extractProofFilenameFromUrl(sub.disputeInfo?.evidencePhotoUrl),
      ];
      return files.includes(filename);
    });
  }

  return false;
}
