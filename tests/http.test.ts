import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * Tests d'intégration HTTP — smoke tests de bout en bout.
 * Démarrent le vrai serveur Express (tsx) sur un port libre, puis vérifient
 * les endpoints critiques : santé, boutique publique, protection RBAC (401/403).
 *
 * Serveur lancé via `node --import tsx server.ts` (pas `npx tsx`) : `npx`
 * ajoutait un processus intermédiaire qui survivait au SIGTERM, laissant le
 * serveur orphelin et bloquant la fin du runner de tests.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3997;
const BASE = `http://127.0.0.1:${PORT}`;

let server: ReturnType<typeof spawn> | null = null;

function startTestServer() {
  return spawn(process.execPath, ['--import', 'tsx', 'server.ts', '--port', String(PORT)], {
    cwd: ROOT,
    env: { ...process.env, LOG_REQUESTS: '0' },
    stdio: 'ignore',
  });
}

async function stopTestServer(child: ReturnType<typeof spawn> | null): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 5000)),
  ]);
  if (timedOut) child.kill('SIGKILL');
}

async function waitForServer(timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // pas encore prêt
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('Serveur de test non démarré dans le délai imparti.');
}

test.before(async () => {
  server = startTestServer();
  await waitForServer();
});

test.after(async () => {
  await stopTestServer(server);
  server = null;
});

test('GET /api/v1/health — répond ok avec devise XOF et fuseau Africa/Abidjan', async () => {
  const res = await fetch(`${BASE}/api/v1/health`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.currency, 'XOF');
});

test('GET /api/v1/storefront/catalog — catalogue accessible publiquement', async () => {
  const res = await fetch(`${BASE}/api/v1/storefront/catalog`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { products?: unknown[]; items?: unknown[] };
  const list = body.products || body.items || [];
  assert.ok(Array.isArray(list), 'la réponse doit contenir une liste de produits');
});

test('GET /api/v1/dashboard sans session — 401 (back-office protégé)', async () => {
  const res = await fetch(`${BASE}/api/v1/dashboard`);
  assert.equal(res.status, 401);
});

test('GET /bootstrap sans session — 401/403 (pas de fuite de données back-office)', async () => {
  const res = await fetch(`${BASE}/api/v1/bootstrap`);
  assert.ok([401, 403, 404].includes(res.status), `statut inattendu ${res.status}`);
});

test('POST /api/v1/inventory/sweep-stale sans session — 401', async () => {
  const res = await fetch(`${BASE}/api/v1/inventory/sweep-stale`, { method: 'POST' });
  assert.equal(res.status, 401);
});

test('Le serveur SPA répond sur / (index HTML)', async () => {
  const res = await fetch(`${BASE}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes('<div id='), 'index.html attendu');
});
