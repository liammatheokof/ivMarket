import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import type { AddressInfo } from "node:net";
import { SandboxPaymentProvider } from "../server/lib/payments/sandbox.ts";
import {
  getPaymentProvider,
  listPaymentProviders,
} from "../server/lib/payments/index.ts";
import { PaymentProviderError } from "../server/lib/payments/types.ts";
import {
  paymentsRouter,
  paymentsWebhookRouter,
} from "../server/routes/payments.ts";
import { issueLocalSessionToken } from "../server/middleware/auth.ts";
import { loadState, withTransaction } from "../server/store.ts";

const secret = "test-webhook-secret-p01";
const STORE_FILE = path.resolve(process.cwd(), "data/store.json");

async function withEnv<T>(
  vars: Record<string, string | undefined>,
  fn: () => Promise<T> | T,
): Promise<T> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function provider() {
  return new SandboxPaymentProvider({ enabled: true, webhookSecret: secret });
}

test("SANDBOX: initializePayment initie sans jamais confirmer", async () => {
  await withEnv({ NODE_ENV: "test", APP_ENV: "demo" }, async () => {
    const p = provider();
    const init = await p.initializePayment({
      reference: "WAVE-CMD-1",
      expectedAmountXof: 15000,
    });
    assert.equal(init.status, "INITIATED");
    assert.ok(init.providerPaymentId?.startsWith("sbx_"));
    const verify = await p.verifyPayment();
    assert.equal(verify.status, "PENDING");
  });
});

test("SANDBOX: un montant non entier FCFA est refusé", async () => {
  await withEnv({ NODE_ENV: "test", APP_ENV: "demo" }, async () => {
    await assert.rejects(
      provider().initializePayment({
        reference: "X",
        expectedAmountXof: 1500.5,
      }),
      (err: unknown) => err instanceof PaymentProviderError,
    );
  });
});

test("SANDBOX: webhook sans signature ou signature invalide est refusé", async () => {
  await withEnv({ NODE_ENV: "test", APP_ENV: "demo" }, () => {
    const body = JSON.stringify({ reference: "REF-1", amountXof: 5000 });
    assert.equal(
      provider().verifyWebhookSignature({
        providerId: "SANDBOX",
        rawBody: body,
        headers: {},
      }),
      false,
    );
    assert.throws(
      () =>
        provider().processWebhook({
          providerId: "SANDBOX",
          rawBody: body,
          headers: { "x-sandbox-signature": "deadbeef" },
        }),
      (err: unknown) =>
        err instanceof PaymentProviderError &&
        err.code === "INVALID_WEBHOOK_SIGNATURE",
    );
  });
});

test("SANDBOX: webhook signé confirme, rejette montant invalide, devise non-XOF et timestamp expiré", async () => {
  await withEnv({ NODE_ENV: "test", APP_ENV: "demo" }, () => {
    const body = JSON.stringify({
      eventId: "evt-unit-1",
      reference: "REF-2",
      amountXof: 12000,
      currency: "XOF",
    });
    const signature = SandboxPaymentProvider.signPayload(body, secret);
    const result = provider().processWebhook({
      providerId: "SANDBOX",
      rawBody: body,
      headers: {
        "x-sandbox-signature": signature,
        "x-sandbox-timestamp": String(Date.now()),
      },
    });
    assert.equal(result.status, "CONFIRMED");
    assert.equal(result.paidAmountXof, 12000);
    assert.equal(result.currency, "XOF");
    assert.equal(result.eventId, "evt-unit-1");
    assert.ok(result.providerPaymentId?.startsWith("sbx_"));

    const negBody = JSON.stringify({ reference: "REF-3", amountXof: -5 });
    assert.throws(
      () =>
        provider().processWebhook({
          providerId: "SANDBOX",
          rawBody: negBody,
          headers: {
            "x-sandbox-signature": SandboxPaymentProvider.signPayload(
              negBody,
              secret,
            ),
          },
        }),
      PaymentProviderError,
    );

    const eurBody = JSON.stringify({
      reference: "REF-4",
      amountXof: 1000,
      currency: "EUR",
    });
    assert.throws(
      () =>
        provider().processWebhook({
          providerId: "SANDBOX",
          rawBody: eurBody,
          headers: {
            "x-sandbox-signature": SandboxPaymentProvider.signPayload(
              eurBody,
              secret,
            ),
          },
        }),
      (err: unknown) =>
        err instanceof PaymentProviderError && err.code === "INVALID_CURRENCY",
    );

    assert.throws(
      () =>
        provider().processWebhook({
          providerId: "SANDBOX",
          rawBody: body,
          headers: {
            "x-sandbox-signature": signature,
            "x-sandbox-timestamp": String(Date.now() - 10 * 60 * 1000),
          },
        }),
      (err: unknown) =>
        err instanceof PaymentProviderError &&
        err.code === "EXPIRED_WEBHOOK_TIMESTAMP",
    );
  });
});

test("SANDBOX: strictement désactivé en production et sans secret explicite", async () => {
  await withEnv(
    {
      NODE_ENV: "production",
      APP_ENV: "production",
      PAYMENTS_SANDBOX: "true",
      SANDBOX_WEBHOOK_SECRET: secret,
    },
    () => {
      assert.equal(getPaymentProvider("SANDBOX"), null);
      assert.throws(
        () => new SandboxPaymentProvider({ enabled: true, webhookSecret: secret }),
        (err: unknown) =>
          err instanceof PaymentProviderError &&
          err.code === "SANDBOX_FORBIDDEN_IN_PRODUCTION",
      );
      const list = listPaymentProviders();
      assert.equal(list.every((p) => !p.available), true);
    },
  );

  await withEnv(
    {
      NODE_ENV: "test",
      APP_ENV: "demo",
      PAYMENTS_SANDBOX: "true",
      SANDBOX_WEBHOOK_SECRET: undefined,
    },
    () => {
      assert.equal(getPaymentProvider("SANDBOX"), null);
      assert.throws(
        () => new SandboxPaymentProvider({ enabled: true, webhookSecret: "" }),
        (err: unknown) =>
          err instanceof PaymentProviderError &&
          err.code === "SANDBOX_SECRET_REQUIRED",
      );
    },
  );
});

test("HTTP: webhook JSON brut signé, idempotence, rejet montant/devise/signature et RBAC /providers", async () => {
  const prevStoreExists = fs.existsSync(STORE_FILE);
  const prevStoreContent = prevStoreExists
    ? fs.readFileSync(STORE_FILE, "utf8")
    : null;
  const prevStateSnapshot = structuredClone(loadState());

  const testOrderId = "ord-test-webhook-p01";
  const testOrderRef = "CMD-TEST-P01";
  const testSubId = "sub-test-webhook-p01";
  const testPayId = "pay-test-webhook-p01";
  const testPayRef = "SBX-REF-P01";

  const app = express();
  app.use("/api/v1/payments/webhooks", paymentsWebhookRouter);
  app.use(express.json({ limit: "5mb" }));
  app.use("/api/v1/payments", paymentsRouter);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await withEnv(
      {
        NODE_ENV: "test",
        APP_ENV: "demo",
        // Mode historique explicitement activé : la plateforme encaisse en
        // espèces, ces routes ne sont montées que pour l'archéologie des flux.
        PAYMENTS_LEGACY: "1",
        PAYMENTS_SANDBOX: "true",
        SANDBOX_WEBHOOK_SECRET: secret,
      },
      async () => {
        // Injecte une commande/sous-commande/paiement de test
        await withTransaction((state) => {
          const now = new Date().toISOString();
          state.orders.unshift({
            id: testOrderId,
            reference: testOrderRef,
            customerName: "Client Test P01",
            customerPhone: "+2250700000001",
            commune: "Cocody",
            addressLandmark: "Riviera",
            paymentMethod: "WAVE",
            items: [],
            subtotalXof: 20000,
            deliveryFeeChargedXof: 1500,
            discountXof: 0,
            refundedXof: 0,
            totalCustomerXof: 21500,
            logisticsCostBorneXof: 1000,
            overallStatus: "PAYMENT_PENDING",
            notes: "",
            createdAt: now,
            updatedAt: now,
          });
          state.subOrders.unshift({
            id: testSubId,
            reference: "SO-TEST-P01",
            orderId: testOrderId,
            orderItemId: "oi-test-p01",
            productId: state.products[0]?.id || "prd-test",
            productNameSnapshot: "Produit Test",
            variantLabel: "STD",
            quantity: 1,
            unitPublicPriceXof: 20000,
            assignedSupplierId: null,
            assignedOfferId: null,
            attributionModeUsed: "MANUAL",
            attributionScore: null,
            attributionReason: "",
            unitPurchasePriceSnapshotXof: 15000,
            supplierTotalCostXof: 15000,
            stockReserved: false,
            status: "PAYMENT_PENDING",
            rejectionReason: null,
            rejectedSupplierIds: [],
            courierId: null,
            pickupFeeAllocatedXof: 1000,
            deliveryConfirmationCode: "1234",
            deliveredAt: null,
            settlementId: null,
            whatsappLastSentAt: null,
            history: [],
            createdAt: now,
            updatedAt: now,
          });
          state.payments.unshift({
            id: testPayId,
            orderId: testOrderId,
            orderReference: testOrderRef,
            method: "WAVE",
            expectedAmountXof: 21500,
            collectedAmountXof: 0,
            paymentFeeXof: 0,
            varianceXof: -21500,
            collectorName: "",
            courierId: null,
            reference: testPayRef,
            status: "PENDING",
            collectedAt: null,
            remittedAt: null,
            verifiedBy: null,
            note: "",
            createdAt: now,
          });
        });

        // 1. RBAC sur GET /api/v1/payments/providers
        const unauthRes = await fetch(`${baseUrl}/api/v1/payments/providers`);
        assert.equal(unauthRes.status, 401);

        const adminToken = issueLocalSessionToken({
          userId: "u-admin",
          email: "admin@test.ci",
          displayName: "Admin",
          role: "ADMIN",
        });
        const adminRes = await fetch(`${baseUrl}/api/v1/payments/providers`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(adminRes.status, 200);

        const finToken = issueLocalSessionToken({
          userId: "u-fin",
          email: "fin@test.ci",
          displayName: "Finance",
          role: "FINANCE_MANAGER",
        });
        const finRes = await fetch(`${baseUrl}/api/v1/payments/providers`, {
          headers: { Authorization: `Bearer ${finToken}` },
        });
        assert.equal(finRes.status, 200);

        const opToken = issueLocalSessionToken({
          userId: "u-op",
          email: "op@test.ci",
          displayName: "Opérateur",
          role: "ORDER_OPERATOR",
        });
        const opRes = await fetch(`${baseUrl}/api/v1/payments/providers`, {
          headers: { Authorization: `Bearer ${opToken}` },
        });
        assert.equal(opRes.status, 403);

        // 2. Fournisseur inconnu -> 404 ; réel non configuré -> 501
        const unknownRes = await fetch(
          `${baseUrl}/api/v1/payments/webhooks/unknown`,
          { method: "POST", body: "{}" },
        );
        assert.equal(unknownRes.status, 404);

        const waveRes = await fetch(`${baseUrl}/api/v1/payments/webhooks/wave`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        assert.equal(waveRes.status, 501);

        // 3. Signature invalide -> 401
        const badBody = JSON.stringify({
          eventId: "evt-bad",
          reference: testPayRef,
          amountXof: 21500,
        });
        const badSigRes = await fetch(
          `${baseUrl}/api/v1/payments/webhooks/sandbox`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sandbox-signature": "invalid",
            },
            body: badBody,
          },
        );
        assert.equal(badSigRes.status, 401);

        // 4. Montant différent -> 409, paiement reste PENDING
        const mismatchBody = JSON.stringify({
          eventId: "evt-mismatch",
          reference: testPayRef,
          amountXof: 10000,
          currency: "XOF",
        });
        const mismatchRes = await fetch(
          `${baseUrl}/api/v1/payments/webhooks/sandbox`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sandbox-signature": SandboxPaymentProvider.signPayload(
                mismatchBody,
                secret,
              ),
              "x-sandbox-timestamp": String(Date.now()),
            },
            body: mismatchBody,
          },
        );
        assert.equal(mismatchRes.status, 409);
        assert.equal(
          loadState().payments.find((p) => p.id === testPayId)?.status,
          "PENDING",
        );

        // 5. Devise non-XOF -> 400
        const badCurBody = JSON.stringify({
          eventId: "evt-eur",
          reference: testPayRef,
          amountXof: 21500,
          currency: "EUR",
        });
        const badCurRes = await fetch(
          `${baseUrl}/api/v1/payments/webhooks/sandbox`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sandbox-signature": SandboxPaymentProvider.signPayload(
                badCurBody,
                secret,
              ),
            },
            body: badCurBody,
          },
        );
        assert.equal(badCurRes.status, 400);

        // 6. Webhook JSON brut signé valide (avec espaces volontaires pour prouver la capture brute) -> 200
        const okBody = `{\n  "eventId": "evt-ok-1",\n  "reference": "${testPayRef}",\n  "amountXof": 21500,\n  "currency": "XOF"\n}`;
        const okSig = SandboxPaymentProvider.signPayload(okBody, secret);
        const okRes = await fetch(
          `${baseUrl}/api/v1/payments/webhooks/sandbox`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sandbox-signature": okSig,
              "x-sandbox-timestamp": String(Date.now()),
            },
            body: okBody,
          },
        );
        assert.equal(okRes.status, 200);

        const afterOk = loadState();
        const updatedPay = afterOk.payments.find((p) => p.id === testPayId);
        assert.equal(updatedPay?.status, "COLLECTED");
        assert.equal(updatedPay?.collectedAmountXof, 21500);
        assert.equal(updatedPay?.varianceXof, 0);
        const ledgerEntries = afterOk.ledger.filter(
          (l) => l.orderId === testOrderId && l.entryType === "CUSTOMER_PAYMENT",
        );
        assert.equal(ledgerEntries.length, 1);
        assert.equal(ledgerEntries[0].amountXof, 21500);
        assert.equal(
          afterOk.subOrders.find((s) => s.id === testSubId)?.status,
          "PAYMENT_CONFIRMED",
        );
        assert.ok(
          afterOk.webhookEvents?.some(
            (e) => e.eventId === "evt-ok-1" && e.outcome === "CONFIRMED",
          ),
        );

        // 7. Rejeu du même webhook -> 200 idempotent, aucune double écriture grand livre
        const replayRes = await fetch(
          `${baseUrl}/api/v1/payments/webhooks/sandbox`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-sandbox-signature": okSig,
              "x-sandbox-timestamp": String(Date.now()),
            },
            body: okBody,
          },
        );
        assert.equal(replayRes.status, 200);
        assert.equal(
          loadState().ledger.filter(
            (l) =>
              l.orderId === testOrderId && l.entryType === "CUSTOMER_PAYMENT",
          ).length,
          1,
        );
      },
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // Restaure l'état en mémoire et le fichier local pour ne laisser aucun artefact de test
    await withTransaction((state) => {
      Object.assign(state, prevStateSnapshot);
    });
    if (prevStoreExists && prevStoreContent !== null) {
      fs.writeFileSync(STORE_FILE, prevStoreContent, "utf8");
    }
  }
});
