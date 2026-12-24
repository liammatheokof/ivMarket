import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import {
  PRIVATE_PROOF_DIR,
  authorizeProofAccess,
  extractProofFilenameFromUrl,
  isValidProofFilename,
  resolveSafeProofPath,
  savePrivateProofPhoto,
} from '../server/lib/proofStorage.ts';
import { proofsRouter } from '../server/routes/proofs.ts';
import { issueLocalSessionToken } from '../server/middleware/auth.ts';
import { loadState, withTransaction } from '../server/store.ts';
import type { AuthContext } from '../server/middleware/auth.ts';

// 1x1 valid PNG binary header + IHDR + minimal payload
const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63f8cfc0f01f00050001ff89993d1d0000000049454e44ae426082',
  'hex'
);
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;

const DATA_FILES = [
  'data/store.json',
  'data/staff_users.json',
  'data/revoked_sessions.json',
];

function snapshotFiles() {
  const snap = new Map<string, Buffer | null>();
  for (const rel of DATA_FILES) {
    const abs = path.resolve(process.cwd(), rel);
    snap.set(abs, fs.existsSync(abs) ? fs.readFileSync(abs) : null);
  }
  return snap;
}

function restoreFiles(snap: Map<string, Buffer | null>) {
  for (const [abs, buf] of snap.entries()) {
    if (buf === null) {
      if (fs.existsSync(abs)) fs.rmSync(abs, { force: true });
    } else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
    }
  }
}

function makeAuth(overrides: Partial<AuthContext>): AuthContext {
  return {
    userId: 'u-test',
    email: 'test@babisource.ci',
    displayName: 'Test User',
    role: 'ADMIN',
    effectiveRole: 'ADMIN',
    supplierId: null,
    courierId: null,
    authSource: 'local_admin',
    ...overrides,
  };
}

test('filename validation and path confinement block traversal and unsafe extensions', () => {
  assert.equal(isValidProofFilename('pod-sub1-abcdef123456.png'), true);
  assert.equal(isValidProofFilename('ret-sub1-0123456789ab.webp'), true);
  assert.equal(isValidProofFilename('../store.json'), false);
  assert.equal(isValidProofFilename('pod/../evil.png'), false);
  assert.equal(isValidProofFilename('pod\\evil.png'), false);
  assert.equal(isValidProofFilename('proof.svg'), false);
  assert.equal(isValidProofFilename('proof.png.html'), false);
  assert.equal(resolveSafeProofPath('../store.json'), null);

  const safePath = resolveSafeProofPath('pod-sub1-abcdef123456.png');
  assert.ok(safePath);
  assert.ok(safePath.startsWith(PRIVATE_PROOF_DIR + path.sep));
  assert.equal(extractProofFilenameFromUrl('/api/v1/proofs/pod-sub1-abcdef123456.png?v=1'), 'pod-sub1-abcdef123456.png');
  assert.equal(extractProofFilenameFromUrl('/uploads/proofs/ret-sub1-0123456789ab.jpg'), 'ret-sub1-0123456789ab.jpg');
  assert.equal(extractProofFilenameFromUrl('/api/v1/proofs/../../etc/passwd'), null);
});

test('savePrivateProofPhoto stores proofs privately outside public/ and checks binary magic bytes', async () => {
  let createdPath: string | null = null;
  try {
    const fakePng = `data:image/png;base64,${Buffer.from('<html>not a png</html>').toString('base64')}`;
    await assert.rejects(() => savePrivateProofPhoto(fakePng, 'pod', 'test-fake'));

    const saved = await savePrivateProofPhoto(VALID_PNG_DATA_URL, 'pod', 'test-unit');
    assert.equal(saved.provider, 'local');
    assert.match(saved.url, /^\/api\/v1\/proofs\/pod-test-unit-[0-9a-f]{12}\.png$/);

    createdPath = resolveSafeProofPath(saved.filename);
    assert.ok(createdPath && fs.existsSync(createdPath));
    assert.equal(
      fs.existsSync(path.resolve(process.cwd(), 'public/uploads/proofs', saved.filename)),
      false
    );
  } finally {
    if (createdPath && fs.existsSync(createdPath)) {
      fs.rmSync(createdPath, { force: true });
    }
  }
});

test('authorizeProofAccess isolates proofs by role, courier ownership, and supplier return/dispute scope', () => {
  const state = loadState();
  const sub = state.subOrders[0];
  assert.ok(sub, 'Expected at least one subOrder in store');

  const synthetic = {
    ...state,
    subOrders: [
      {
        ...sub,
        courierId: 'cour-A',
        assignedSupplierId: 'sup-A',
        proofOfDelivery: {
          recipientName: 'Client Test',
          confirmationCode: '1234',
          photoUrl: '/api/v1/proofs/pod-sub-1234567890ab.png',
          note: '',
          capturedBy: 'Livreur A',
          capturedAt: new Date().toISOString(),
        },
        returnInfo: {
          reason: 'Produit abîmé',
          condition: 'DAMAGED' as const,
          requestedAt: new Date().toISOString(),
          receivedAt: null,
          refundedAt: null,
          restockOffer: false,
          photoUrl: '/api/v1/proofs/ret-sub-1234567890ab.png',
        },
      },
    ],
  };

  assert.equal(authorizeProofAccess(makeAuth({ role: 'SUPER_ADMIN', effectiveRole: 'SUPER_ADMIN' }), synthetic, 'pod-sub-1234567890ab.png'), true);
  assert.equal(authorizeProofAccess(makeAuth({ role: 'ORDER_OPERATOR', effectiveRole: 'ORDER_OPERATOR' }), synthetic, 'pod-sub-1234567890ab.png'), true);
  assert.equal(authorizeProofAccess(makeAuth({ role: 'CATALOG_MANAGER', effectiveRole: 'CATALOG_MANAGER' }), synthetic, 'pod-sub-1234567890ab.png'), false);

  assert.equal(authorizeProofAccess(makeAuth({ role: 'COURIER', effectiveRole: 'COURIER', courierId: 'cour-A' }), synthetic, 'pod-sub-1234567890ab.png'), true);
  assert.equal(authorizeProofAccess(makeAuth({ role: 'COURIER', effectiveRole: 'COURIER', courierId: 'cour-B' }), synthetic, 'pod-sub-1234567890ab.png'), false);

  // Supplier may view return/dispute evidence on their own subOrder, not delivery recipient photo
  assert.equal(authorizeProofAccess(makeAuth({ role: 'SUPPLIER', effectiveRole: 'SUPPLIER', supplierId: 'sup-A' }), synthetic, 'ret-sub-1234567890ab.png'), true);
  assert.equal(authorizeProofAccess(makeAuth({ role: 'SUPPLIER', effectiveRole: 'SUPPLIER', supplierId: 'sup-A' }), synthetic, 'pod-sub-1234567890ab.png'), false);
  assert.equal(authorizeProofAccess(makeAuth({ role: 'SUPPLIER', effectiveRole: 'SUPPLIER', supplierId: 'sup-B' }), synthetic, 'ret-sub-1234567890ab.png'), false);
});

test('HTTP /api/v1/proofs/:filename enforces auth, headers, ownership, and blocks /uploads/proofs', async () => {
  const snap = snapshotFiles();
  let createdPath: string | null = null;
  let server: http.Server | null = null;
  try {
    const saved = await savePrivateProofPhoto(VALID_PNG_DATA_URL, 'pod', 'http-check');
    createdPath = resolveSafeProofPath(saved.filename);

    await withTransaction((state) => {
      const targetSub = state.subOrders[0];
      assert.ok(targetSub, 'Expected at least one subOrder');
      targetSub.courierId = 'cour-owner-http';
      targetSub.assignedSupplierId = 'sup-owner-http';
      targetSub.proofOfDelivery = {
        recipientName: 'Client HTTP',
        confirmationCode: '9999',
        photoUrl: saved.url,
        note: '',
        capturedBy: 'Test',
        capturedAt: new Date().toISOString(),
      };
    });

    const app = express();
    app.use('/api/v1/proofs', proofsRouter);
    app.use('/uploads/proofs', (_req, res) => {
      res.status(403).json({ error: 'Accès direct aux justificatifs interdit.' });
    });

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Legacy direct path blocked
    const legacyRes = await fetch(`${baseUrl}/uploads/proofs/${saved.filename}`);
    assert.equal(legacyRes.status, 403);

    // Unauthenticated blocked
    const unauthRes = await fetch(`${baseUrl}${saved.url}`);
    assert.equal(unauthRes.status, 401);

    // Traversal blocked (encoded %2e%2e)
    const staffToken = issueLocalSessionToken({
      userId: 'local-admin',
      email: 'admin@babisource.ci',
      displayName: 'Admin Test',
      role: 'SUPER_ADMIN',
      supplierId: null,
      courierId: null,
    });
    const badNameRes = await fetch(`${baseUrl}/api/v1/proofs/..%2Fstore.json`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    assert.ok(badNameRes.status === 400 || badNameRes.status === 404);

    // Authorized staff gets image with strict headers
    const okRes = await fetch(`${baseUrl}${saved.url}`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'image/png');
    assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(okRes.headers.get('cache-control') || '', /private.*no-store/);
    const body = Buffer.from(await okRes.arrayBuffer());
    assert.deepEqual(body, VALID_PNG_BYTES);

    // Wrong courier denied
    const wrongCourierToken = issueLocalSessionToken({
      userId: 'local-admin',
      email: 'other@babisource.ci',
      displayName: 'Autre Livreur',
      role: 'COURIER',
      supplierId: null,
      courierId: 'cour-other-http',
    });
    const denyCourierRes = await fetch(`${baseUrl}${saved.url}`, {
      headers: { Authorization: `Bearer ${wrongCourierToken}` },
    });
    assert.equal(denyCourierRes.status, 403);

    // Owner courier allowed
    const ownerCourierToken = issueLocalSessionToken({
      userId: 'local-admin',
      email: 'owner@babisource.ci',
      displayName: 'Livreur Titulaire',
      role: 'COURIER',
      supplierId: null,
      courierId: 'cour-owner-http',
    });
    const allowCourierRes = await fetch(`${baseUrl}${saved.url}`, {
      headers: { Authorization: `Bearer ${ownerCourierToken}` },
    });
    assert.equal(allowCourierRes.status, 200);
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (createdPath && fs.existsSync(createdPath)) {
      fs.rmSync(createdPath, { force: true });
    }
    restoreFiles(snap);
  }
});
