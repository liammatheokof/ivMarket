import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import type { AddressInfo } from "node:net";
import { authRouter } from "../server/routes/auth.ts";
import { ordersExtrasRouter } from "../server/routes/ordersExtras.ts";
import {
  issueLocalSessionToken,
  verifyLocalAdminCredentials,
} from "../server/middleware/auth.ts";
import {
  createStaffUser,
  updateStaffUser,
} from "../server/lib/staffUsers.ts";
import {
  changeCustomerPassword,
  issueCustomerSessionToken,
  registerCustomer,
  revokeCustomerSessionFromRequest,
  validateAvatarDataUrl,
  verifyCustomerSessionToken,
} from "../server/lib/customerAuth.ts";
import { clearRevokedSessionsCacheForTests } from "../server/lib/sessionRevocation.ts";
import { loadState, withTransaction } from "../server/store.ts";

const DATA_DIR = path.resolve(process.cwd(), "data");
const FILES = [
  "store.json",
  "staff_users.json",
  "customers.json",
  "revoked_sessions.json",
] as const;

function snapshotDataFiles(): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const name of FILES) {
    const full = path.join(DATA_DIR, name);
    map.set(name, fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null);
  }
  return map;
}

function restoreDataFiles(snap: Map<string, string | null>): void {
  for (const [name, content] of snap.entries()) {
    const full = path.join(DATA_DIR, name);
    if (content === null) {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } else {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(full, content, "utf8");
    }
  }
  clearRevokedSessionsCacheForTests();
}

test("AUTH: ADMIN_PASSCODE refuse les emails non autorisés", () => {
  const prevPass = process.env.ADMIN_PASSCODE;
  const prevEmail = process.env.ADMIN_EMAIL;
  process.env.ADMIN_PASSCODE = "super-secret-env-pass";
  process.env.ADMIN_EMAIL = "owner@babisource.ci";
  try {
    assert.equal(
      verifyLocalAdminCredentials("attacker@evil.com", "super-secret-env-pass"),
      null,
    );
    const ok = verifyLocalAdminCredentials(
      "owner@babisource.ci",
      "super-secret-env-pass",
    );
    assert.equal(ok?.role, "SUPER_ADMIN");
    assert.equal(ok?.email, "owner@babisource.ci");

    const okEmpty = verifyLocalAdminCredentials("", "super-secret-env-pass");
    assert.equal(okEmpty?.role, "SUPER_ADMIN");
  } finally {
    if (prevPass === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPass;
    if (prevEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = prevEmail;
  }
});

test("AVATAR: validateAvatarDataUrl vérifie la signature binaire réelle", () => {
  // Faux PNG (texte brut encodé en base64)
  const fakePng = `data:image/png;base64,${Buffer.from("<html><script>alert(1)</script></html>").toString("base64")}`;
  assert.throws(() => validateAvatarDataUrl(fakePng));

  // Vrai en-tête PNG valide (12+ octets)
  const realPngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);
  const validPng = `data:image/png;base64,${realPngBytes.toString("base64")}`;
  assert.equal(validateAvatarDataUrl(validPng), validPng);

  // Déclaration MIME mensongère (octets PNG déclarés en JPEG)
  const mismatch = `data:image/jpeg;base64,${realPngBytes.toString("base64")}`;
  assert.throws(() => validateAvatarDataUrl(mismatch));
});

test("AUTH & OTP: révocation logout, désactivation staff, changement mdp client et masquage code livraison", async () => {
  const snap = snapshotDataFiles();
  const prevState = structuredClone(loadState());

  const app = express();
  app.use(express.json());
  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1", ordersExtrasRouter);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Logout révoque immédiatement le token staff
    const staff = createStaffUser({
      email: "op-p02@test.ci",
      displayName: "Opérateur P02",
      role: "ORDER_OPERATOR",
      password: "Password!2026",
    });
    const staffTok1 = issueLocalSessionToken({
      userId: staff.id,
      email: staff.email,
      displayName: staff.displayName,
      role: staff.role,
      tokenVersion: 0,
    });
    const meOk = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${staffTok1}` },
    });
    assert.equal(meOk.status, 200);

    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${staffTok1}` },
    });
    assert.equal(logoutRes.status, 200);

    const meAfterLogout = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${staffTok1}` },
    });
    assert.equal(meAfterLogout.status, 401);

    // 2. Désactivation d'un compte staff invalide un token encore non expiré
    const staffTok2 = issueLocalSessionToken({
      userId: staff.id,
      email: staff.email,
      displayName: staff.displayName,
      role: staff.role,
      tokenVersion: 0,
    });
    updateStaffUser(staff.id, { isActive: false });
    const meAfterDisable = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${staffTok2}` },
    });
    assert.equal(meAfterDisable.status, 401);

    // 3. Changement de mot de passe client + logout révoquent les tokens clients
    const customer = registerCustomer({
      fullName: "Client P02",
      email: "client-p02@test.ci",
      phone: "+2250700000099",
      commune: "Cocody",
      password: "OldPassword!2026",
    });
    const custTok1 = issueCustomerSessionToken(customer);
    assert.equal(verifyCustomerSessionToken(custTok1)?.id, customer.id);

    revokeCustomerSessionFromRequest({
      headers: { authorization: `Bearer ${custTok1}` },
    } as express.Request);
    assert.equal(verifyCustomerSessionToken(custTok1), null);

    const custTok2 = issueCustomerSessionToken(customer);
    assert.equal(verifyCustomerSessionToken(custTok2)?.id, customer.id);
    changeCustomerPassword(customer.id, "OldPassword!2026", "NewPassword!2026");
    assert.equal(verifyCustomerSessionToken(custTok2), null);

    // 4. Erreur de code de livraison ne révèle JAMAIS le code attendu
    const secretCode = "7492";
    const subId = "sub-test-otp-p02";
    await withTransaction((state) => {
      const now = new Date().toISOString();
      state.subOrders.unshift({
        id: subId,
        reference: "SO-OTP-P02",
        orderId: state.orders[0]?.id || "ord-otp-p02",
        orderItemId: "oi-otp-p02",
        productId: state.products[0]?.id || "prd-otp-p02",
        productNameSnapshot: "Produit OTP",
        variantLabel: "STD",
        quantity: 1,
        unitPublicPriceXof: 5000,
        assignedSupplierId: null,
        assignedOfferId: null,
        attributionModeUsed: "MANUAL",
        attributionScore: null,
        attributionReason: "",
        unitPurchasePriceSnapshotXof: 3000,
        supplierTotalCostXof: 3000,
        stockReserved: false,
        status: "IN_TRANSIT",
        rejectionReason: null,
        rejectedSupplierIds: [],
        courierId: null,
        pickupFeeAllocatedXof: 1000,
        deliveryConfirmationCode: secretCode,
        deliveredAt: null,
        settlementId: null,
        whatsappLastSentAt: null,
        history: [],
        createdAt: now,
        updatedAt: now,
      });
    });

    const adminTok = issueLocalSessionToken({
      userId: "local-env-admin",
      email: "admin@babisource.ci",
      displayName: "Admin",
      role: "SUPER_ADMIN",
    });
    const wrongOtpRes = await fetch(
      `${baseUrl}/api/v1/suborders/${subId}/proof-of-delivery`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminTok}`,
        },
        body: JSON.stringify({
          recipientName: "Testeur",
          confirmationCode: "0000",
        }),
      },
    );
    assert.equal(wrongOtpRes.status, 400);
    const wrongOtpBody = (await wrongOtpRes.json()) as { error?: string };
    assert.equal(wrongOtpBody.error?.includes(secretCode), false);
    assert.equal(wrongOtpBody.error, "Code de confirmation incorrect.");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await withTransaction((state) => {
      Object.assign(state, prevState);
    });
    restoreDataFiles(snap);
  }
});
