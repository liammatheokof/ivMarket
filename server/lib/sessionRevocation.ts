import fs from 'fs';
import path from 'path';

/**
 * Registre persistant de révocation des jetons HMAC locaux (staff + client).
 * Chaque entrée associe un identifiant de jeton (`jti`) à son horodatage d'expiration
 * afin de purger automatiquement les jetons expirés et éviter toute croissance infinie.
 */
const DATA_DIR = path.resolve(process.cwd(), 'data');
const REVOCATION_FILE = path.join(DATA_DIR, 'revoked_sessions.json');
const MAX_ENTRIES = 10_000;

let cache: Map<string, number> | null = null;

function ensureLoaded(): Map<string, number> {
  if (cache) return cache;
  const map = new Map<string, number>();
  if (fs.existsSync(REVOCATION_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(REVOCATION_FILE, 'utf-8')) as Record<string, number>;
      const now = Date.now();
      for (const [jti, exp] of Object.entries(raw || {})) {
        if (typeof exp === 'number' && exp > now) {
          map.set(jti, exp);
        }
      }
    } catch {
      // Ignore fichier corrompu : repart d'une table propre
    }
  }
  cache = map;
  return map;
}

function persist(map: Map<string, number>): void {
  const now = Date.now();
  for (const [jti, exp] of map.entries()) {
    if (exp <= now) map.delete(jti);
  }
  if (map.size > MAX_ENTRIES) {
    const sorted = [...map.entries()].sort((a, b) => a[1] - b[1]);
    for (let i = 0; i < sorted.length - MAX_ENTRIES; i += 1) {
      map.delete(sorted[i][0]);
    }
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${REVOCATION_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map), null, 2), 'utf-8');
    fs.renameSync(tmp, REVOCATION_FILE);
  } catch {
    // La révocation reste active en mémoire même si le disque est momentanément en lecture seule
  }
}

export function revokeTokenId(jti: string | undefined, expiresAtMs: number): void {
  if (!jti || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) return;
  const map = ensureLoaded();
  map.set(jti, expiresAtMs);
  persist(map);
}

export function isTokenIdRevoked(jti: string | undefined): boolean {
  if (!jti) return false;
  const map = ensureLoaded();
  const exp = map.get(jti);
  if (exp === undefined) return false;
  if (exp <= Date.now()) {
    map.delete(jti);
    return false;
  }
  return true;
}

export function clearRevokedSessionsCacheForTests(): void {
  cache = null;
}
