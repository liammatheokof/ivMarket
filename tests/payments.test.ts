import { test } from "node:test";
import assert from "node:assert/strict";
import { SandboxPaymentProvider } from "../server/lib/payments/sandbox.ts";
import { PaymentProviderError } from "../server/lib/payments/types.ts";

const secret = "test-secret";

function provider() {
  return new SandboxPaymentProvider({ enabled: true, webhookSecret: secret });
}

test("SANDBOX: initializePayment initie sans jamais confirmer", async () => {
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

test("SANDBOX: un montant non entier FCFA est refusé", async () => {
  await assert.rejects(
    provider().initializePayment({
      reference: "X",
      expectedAmountXof: 1500.5,
    }),
    (err: unknown) => err instanceof PaymentProviderError,
  );
});

test("SANDBOX: webhook sans signature invalide est refusé", () => {
  const body = JSON.stringify({ reference: "REF-1", amountXof: 5000 });
  const bad = new PaymentProviderError("x", "x");
  assert.ok(bad instanceof Error);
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
    PaymentProviderError,
  );
});

test("SANDBOX: webhook signé confirme le paiement, rejet des montants invalides", () => {
  const body = JSON.stringify({ reference: "REF-2", amountXof: 12000 });
  const signature = SandboxPaymentProvider.signPayload(body, secret);
  const result = provider().processWebhook({
    providerId: "SANDBOX",
    rawBody: body,
    headers: { "x-sandbox-signature": signature },
  });
  assert.equal(result.status, "CONFIRMED");
  assert.equal(result.paidAmountXof, 12000);
  assert.ok(result.providerPaymentId?.startsWith("sbx_"));

  assert.throws(
    () =>
      provider().processWebhook({
        providerId: "SANDBOX",
        rawBody: JSON.stringify({ reference: "REF-3", amountXof: -5 }),
        headers: {
          "x-sandbox-signature": SandboxPaymentProvider.signPayload(
            JSON.stringify({ reference: "REF-3", amountXof: -5 }),
            secret,
          ),
        },
      }),
    PaymentProviderError,
  );
});
