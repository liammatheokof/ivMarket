import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "path";
import { fileURLToPath } from "url";

/**
 * Lancement du serveur de test : `node --import tsx server.ts` plutôt que
 * `npx tsx …`. `npx` insère un processus intermédiaire : le SIGTERM ne touchait
 * que lui, le vrai serveur restait orphelin sur le port et le runner de tests
 * ne se terminait jamais (CI bloquée jusqu'au timeout). Ici le serveur tourne
 * dans le processus enfant direct, donc il est réellement arrêté.
 */
function startTestServer(port: number) {
  return spawn(process.execPath, ["--import", "tsx", "server.ts", "--port", String(port)], {
    cwd: ROOT,
    env: { ...process.env, LOG_REQUESTS: "0" },
    stdio: "ignore",
  });
}

async function stopTestServer(child: ReturnType<typeof spawn> | null): Promise<void> {
  if (!child || child.exitCode !== null || child.killed) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 5000)),
  ]);
  if (timedOut) child.kill("SIGKILL");
}

/**
 * E2E boutique — commande invité bout-en-bout via l'API réelle :
 * catalogue public → checkout COD → reçu 201 → suivi de commande.
 * Vérifie aussi l'absence de fuite de données fournisseurs/coûts.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3996;
const BASE = `http://127.0.0.1:${PORT}`;

let server: ReturnType<typeof spawn> | null = null;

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
  throw new Error("Serveur de test non démarré dans le délai imparti.");
}

test.before(async () => {
  server = startTestServer(PORT);
  await waitForServer();
});

test.after(async () => {
  await stopTestServer(server);
  server = null;
});

test("Parcours complet — catalogue → commande invité COD → suivi", async () => {
  // 1. Catalogue public
  const catRes = await fetch(`${BASE}/api/v1/storefront/catalog`);
  assert.equal(catRes.status, 200);
  const catalog = (await catRes.json()) as {
    products: Array<{
      id: string;
      publicPriceXof?: number;
      name?: string;
      variants?: Array<{ label: string }>;
    }>;
    deliveryZones?: Array<{ commune: string }>;
  };
  assert.ok(
    catalog.products.length > 0,
    "le catalogue doit contenir au moins un produit",
  );
  const product =
    catalog.products.find((p) => !p.variants || p.variants.length === 0) ||
    catalog.products[0];
  const variantLabel = product.variants?.[0]?.label || "Standard";

  // 2. Checkout invité (sans compte), paiement à la livraison
  const orderRes = await fetch(`${BASE}/api/v1/storefront/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idempotencyKey: `e2e-${Date.now()}-smoke`,
      customerName: "Client Test E2E",
      customerPhone: "0701020304",
      commune: catalog.deliveryZones?.[0]?.commune || "Cocody",
      addressLandmark: "Quartier Test, près du carrefour E2E",
      paymentMethod: "COD",
      acceptDeliveryTerms: true,
      items: [{ productId: product.id, variantLabel, quantity: 1 }],
    }),
  });
  const orderText = await orderRes.text();
  assert.equal(orderRes.status, 201, `checkout attendu 201 : ${orderText}`);
  const receipt = JSON.parse(orderText) as {
    order?: { reference: string; totalCustomerXof: number };
    reference?: string;
  };
  const reference = receipt.order?.reference || receipt.reference;
  assert.ok(reference, "le reçu doit contenir une référence commande");

  // 3. Suivi de commande (référence + téléphone)
  const trackRes = await fetch(`${BASE}/api/v1/storefront/orders/track`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reference, phone: "0701020304" }),
  });
  const trackText = await trackRes.text();
  assert.equal(trackRes.status, 200, `suivi attendu 200 : ${trackText}`);
  const tracking = JSON.parse(trackText) as {
    reference: string;
    totalCustomerXof: number;
    parcels: Array<{ status: string }>;
    purchasePrice?: unknown;
    assignedSupplierId?: unknown;
  };
  assert.equal(tracking.reference, reference);
  assert.ok(tracking.totalCustomerXof > 0, "le total client doit être positif");
  assert.ok(
    Array.isArray(tracking.parcels) && tracking.parcels.length >= 1,
    "au moins un colis suivi",
  );

  // 4. Aucune donnée fournisseur / coût d'achat exposée au client
  assert.equal(
    tracking.purchasePrice,
    undefined,
    "purchasePrice ne doit jamais être exposé",
  );
  assert.equal(
    tracking.assignedSupplierId,
    undefined,
    "assignedSupplierId ne doit jamais être exposé",
  );
});

test("Checkout invalide — produit inexistant rejeté proprement (400)", async () => {
  const res = await fetch(`${BASE}/api/v1/storefront/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customerName: "Client Test",
      customerPhone: "0701020304",
      commune: "Cocody",
      addressLandmark: "Un repère suffisamment long pour la validation",
      paymentMethod: "COD",
      acceptDeliveryTerms: true,
      items: [{ productId: "produit-inexistant-e2e", quantity: 1 }],
    }),
  });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error: string };
  assert.ok(
    body.error.length > 0,
    "un message d\u2019erreur explicite est attendu",
  );
});

test("Suivi avec mauvais numéro — 404 (pas de divulgation de commande)", async () => {
  const res = await fetch(`${BASE}/api/v1/storefront/orders/track`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reference: "CMD-2026-999", phone: "0799999999" }),
  });
  assert.equal(res.status, 404);
});
