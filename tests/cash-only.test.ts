import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "path";
import { fileURLToPath } from "url";
import {
  ACTIVE_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  isActivePaymentMethod,
  type DatabaseState,
} from "../shared/types.ts";
import {
  getPaymentProvider,
  listPaymentProviders,
  isPaymentsLegacyEnabled,
} from "../server/lib/payments/index.ts";
import { createSeedState } from "../server/seed.ts";
import { loadState, migrateCashCollections } from "../server/store.ts";

/**
 * Chantier C0 — la plateforme encaisse **uniquement en espèces à la livraison**.
 *
 * Ces tests verrouillent la décision produit pour éviter toute réintroduction
 * silencieuse de Mobile Money (Wave, Orange Money, MTN MoMo, Moov Money) :
 * - le modèle n'expose qu'un seul moyen actif ;
 * - les passerelles de paiement sont archivées derrière PAYMENTS_LEGACY ;
 * - le checkout refuse tout autre mode ;
 * - les enregistrements historiques restent lisibles (labels dédiés).
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3998;
const BASE = `http://127.0.0.1:${PORT}`;

let server: ReturnType<typeof spawn> | null = null;

function startTestServer() {
  return spawn(process.execPath, ["--import", "tsx", "server.ts", "--port", String(PORT)], {
    cwd: ROOT,
    // Aucun PAYMENTS_LEGACY : on vérifie l'état par défaut du produit.
    env: { ...process.env, LOG_REQUESTS: "0", PAYMENTS_LEGACY: "" },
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

// ---------------------------------------------------------------------------
// 1. Modèle : un seul moyen de paiement actif
// ---------------------------------------------------------------------------

test("C0 — un seul moyen de paiement actif : espèces à la livraison", () => {
  assert.deepEqual([...ACTIVE_PAYMENT_METHODS], ["COD"]);
  assert.equal(isActivePaymentMethod("COD"), true);
  for (const legacy of ["WAVE", "ORANGE_MONEY", "MTN_MOMO", "MOOV_MONEY", "CARD", ""]) {
    assert.equal(isActivePaymentMethod(legacy), false, `${legacy} ne doit plus être actif`);
  }
  assert.equal(PAYMENT_METHOD_LABELS.COD, "Espèces à la livraison");
  // Les libellés historiques existent uniquement pour l'affichage en lecture.
  assert.match(PAYMENT_METHOD_LABELS.WAVE, /historique/);
});

// ---------------------------------------------------------------------------
// 2. Passerelles archivées : jamais disponibles par défaut
// ---------------------------------------------------------------------------

test("C0 — aucune passerelle de paiement n'est disponible sans PAYMENTS_LEGACY=1", () => {
  const previousLegacy = process.env.PAYMENTS_LEGACY;
  const previousSandbox = process.env.PAYMENTS_SANDBOX;
  const previousSecret = process.env.SANDBOX_WEBHOOK_SECRET;
  try {
    delete process.env.PAYMENTS_LEGACY;
    process.env.PAYMENTS_SANDBOX = "true";
    process.env.SANDBOX_WEBHOOK_SECRET = "secret-test-cash-only";

    assert.equal(isPaymentsLegacyEnabled(), false);
    assert.equal(getPaymentProvider("SANDBOX"), null);
    assert.equal(getPaymentProvider("WAVE"), null);
    for (const provider of listPaymentProviders()) {
      assert.equal(provider.available, false, `${provider.id} doit être indisponible`);
      assert.equal(provider.mode, "UNAVAILABLE");
    }
  } finally {
    if (previousLegacy === undefined) delete process.env.PAYMENTS_LEGACY;
    else process.env.PAYMENTS_LEGACY = previousLegacy;
    if (previousSandbox === undefined) delete process.env.PAYMENTS_SANDBOX;
    else process.env.PAYMENTS_SANDBOX = previousSandbox;
    if (previousSecret === undefined) delete process.env.SANDBOX_WEBHOOK_SECRET;
    else process.env.SANDBOX_WEBHOOK_SECRET = previousSecret;
  }
});

// ---------------------------------------------------------------------------
// 3. Données : seed et état chargé sont normalisés en cash only
// ---------------------------------------------------------------------------

test("C0 — le jeu de démonstration ne contient aucun moyen Mobile Money", () => {
  const seed = createSeedState() as DatabaseState;
  assert.deepEqual(seed.settings.enabledPaymentMethods, ["COD"]);
  assert.equal(seed.settings.mobileMoneyFeePct, undefined);
  for (const supplier of seed.suppliers) {
    assert.deepEqual(supplier.paymentMethods, ["COD"]);
  }
  for (const order of seed.orders) {
    assert.equal(order.paymentMethod, "COD");
  }
  for (const payment of seed.payments) {
    assert.equal(payment.method, "COD");
    assert.equal(payment.paymentFeeXof, 0);
  }
});

test("C0 — un état existant avec Mobile Money est normalisé au chargement", () => {
  const state = loadState() as DatabaseState & {
    settings: { mobileMoneyFeePct?: Record<string, number> };
  };
  // Le fichier local peut contenir d'anciens réglages : ils sont purgés.
  assert.deepEqual(state.settings.enabledPaymentMethods, ["COD"]);
  assert.equal(state.settings.mobileMoneyFeePct, undefined);
  for (const supplier of state.suppliers) {
    assert.deepEqual(supplier.paymentMethods, ["COD"]);
  }
});

// ---------------------------------------------------------------------------
// 3-bis. C0-bis : migration du domaine PaymentRecord → CashCollection
// ---------------------------------------------------------------------------

test("C0-bis — collectorName migre vers receivedBy + courierId (livreur reconnu)", () => {
  const state = createSeedState() as unknown as DatabaseState;
  const courier = state.couriers[0];
  const legacy = {
    ...state.payments[0],
    collectorName: courier.name,
  } as Record<string, unknown>;
  delete legacy.receivedBy;
  delete legacy.courierId;
  state.payments = [legacy as unknown as DatabaseState["payments"][number]];

  const migrated = migrateCashCollections(state);
  assert.ok(migrated > 0, "la migration doit signaler au moins un enregistrement traité");
  assert.equal(state.payments[0].receivedBy, courier.name);
  assert.equal(state.payments[0].courierId, courier.id);
  assert.equal("collectorName" in (state.payments[0] as object), false);
});

test("C0-bis — les libellés génériques deviennent null (rien encaissé)", () => {
  const state = createSeedState() as unknown as DatabaseState;
  for (const placeholder of ["À assigner", "Non assigné", "", "  "]) {
    const legacy = {
      ...state.payments[0],
      collectorName: placeholder,
      courierId: null,
    } as Record<string, unknown>;
    delete legacy.receivedBy;
    state.payments = [legacy as unknown as DatabaseState["payments"][number]];
    migrateCashCollections(state);
    assert.equal(state.payments[0].receivedBy, null, `« ${placeholder} » ne doit pas être un encaisseur`);
  }
});

test("C0-bis — un enregistrement déjà migré est laissé intact (idempotence)", () => {
  const state = createSeedState() as unknown as DatabaseState;
  const payment = state.payments[0];
  const before = { receivedBy: payment.receivedBy, courierId: payment.courierId };
  migrateCashCollections(state);
  assert.equal(state.payments[0].receivedBy, before.receivedBy);
  assert.equal(state.payments[0].courierId, before.courierId);
});

// ---------------------------------------------------------------------------
// 4. HTTP : routes archivées et checkout verrouillé
// ---------------------------------------------------------------------------

test.before(async () => {
  server = startTestServer();
  await waitForServer();
});

test.after(async () => {
  await stopTestServer(server);
  server = null;
});

test("C0 — les routes de paiement ne sont pas montées par défaut (404)", async () => {
  const providers = await fetch(`${BASE}/api/v1/payments/providers`);
  assert.equal(providers.status, 404);

  const webhook = await fetch(`${BASE}/api/v1/payments/webhooks/SANDBOX`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-sandbox-signature": "deadbeef" },
    body: JSON.stringify({ reference: "X", amountXof: 1000 }),
  });
  assert.equal(webhook.status, 404);
});

test("C0 — le catalogue public n'expose qu'un moyen de paiement", async () => {
  const res = await fetch(`${BASE}/api/v1/storefront/catalog`);
  assert.equal(res.status, 200);
  const catalog = (await res.json()) as {
    paymentMethods: string[];
    products: Array<{ id: string; variants?: Array<{ label: string }> }>;
    deliveryZones?: Array<{ commune: string }>;
  };
  assert.deepEqual(catalog.paymentMethods, ["COD"]);
  assert.ok(catalog.products.length > 0, "catalogue de démonstration attendu");
});

test("C0 — une commande en Mobile Money est refusée (400)", async () => {
  const catalog = (await (await fetch(`${BASE}/api/v1/storefront/catalog`)).json()) as {
    products: Array<{ id: string; variants?: Array<{ label: string }> }>;
    deliveryZones?: Array<{ commune: string }>;
  };
  const product = catalog.products[0];
  const res = await fetch(`${BASE}/api/v1/storefront/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      idempotencyKey: `cash-only-${Date.now()}`,
      customerName: "Client Test Cash Only",
      customerPhone: "0701020304",
      commune: catalog.deliveryZones?.[0]?.commune || "Cocody",
      addressLandmark: "Quartier Test, carrefour cash only",
      paymentMethod: "WAVE",
      acceptDeliveryTerms: true,
      items: [
        {
          productId: product.id,
          variantLabel: product.variants?.[0]?.label || "Standard",
          quantity: 1,
        },
      ],
    }),
  });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { error?: string; fieldErrors?: Record<string, string> };
  assert.match(
    `${body.error || ""} ${JSON.stringify(body.fieldErrors || {})}`,
    /espèces/i,
    "le message doit rappeler que seul le paiement en espèces est accepté",
  );
});
