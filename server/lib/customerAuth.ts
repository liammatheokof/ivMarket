import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import { sniffImageType } from './imageValidation.ts';
import { isTokenIdRevoked, revokeTokenId } from './sessionRevocation.ts';

export interface NotificationPrefs {
  orderUpdates: boolean;
  arrivals: boolean;
  whatsappAlerts: boolean;
}

export interface CustomerRecord {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  commune: string;
  defaultAddressLandmark?: string;
  avatarDataUrl?: string | null;
  notificationPrefs?: NotificationPrefs;
  notificationsReadIds?: string[];
  tokenVersion?: number;
  salt: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublicCustomer {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  commune: string;
  defaultAddressLandmark: string;
  avatarDataUrl: string | null;
  notificationPrefs: NotificationPrefs;
  createdAt: string;
}

const DEFAULT_PREFS: NotificationPrefs = {
  orderUpdates: true,
  arrivals: true,
  whatsappAlerts: true,
};

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CUSTOMERS_FILE = path.join(DATA_DIR, 'customers.json');
const TOKEN_PREFIX = 'cust1';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_AVATAR_BYTES = 350 * 1024;
const ALLOWED_AVATAR_RE = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/;

// Clé de signature strictement séparée de l'auth administrateur
const CUSTOMER_SECRET =
  process.env.CUSTOMER_SESSION_SECRET ||
  crypto
    .createHash('sha256')
    .update(`customer:${process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex')}`)
    .digest('hex');

function readCustomers(): CustomerRecord[] {
  if (!fs.existsSync(CUSTOMERS_FILE)) return [];
  try {
    const raw = fs.readFileSync(CUSTOMERS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomerRecord[]) : [];
  } catch {
    return [];
  }
}

function writeCustomers(records: CustomerRecord[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${CUSTOMERS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(records, null, 2), 'utf-8');
  fs.renameSync(tmpFile, CUSTOMERS_FILE);
}

function hashPassword(password: string, salt: string): Buffer {
  return crypto.scryptSync(password, salt, 64);
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function validateAvatarDataUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const match = raw.match(ALLOWED_AVATAR_RE);
  if (!match) {
    throw Object.assign(
      new Error('Format d’avatar non autorisé. Utilisez une image JPEG, PNG ou WebP.'),
      { status: 400, fieldErrors: { avatarDataUrl: 'Image JPEG, PNG ou WebP uniquement.' } }
    );
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > MAX_AVATAR_BYTES) {
    throw Object.assign(new Error('Image trop volumineuse (350 Ko maximum).'), {
      status: 400,
      fieldErrors: { avatarDataUrl: 'Choisissez une image plus légère (max 350 Ko).' },
    });
  }
  const declaredMime = `image/${match[1] === 'jpg' ? 'jpeg' : match[1]}`;
  const sniffed = sniffImageType(buffer);
  if (!sniffed || sniffed.mime !== declaredMime) {
    throw Object.assign(
      new Error('Signature binaire de l’image invalide (JPEG, PNG ou WebP requis).'),
      { status: 400, fieldErrors: { avatarDataUrl: 'Le fichier fourni n’est pas une image valide.' } }
    );
  }
  return raw;
}

export function toPublicCustomer(record: CustomerRecord): PublicCustomer {
  return {
    id: record.id,
    fullName: record.fullName,
    email: record.email,
    phone: record.phone,
    commune: record.commune,
    defaultAddressLandmark: record.defaultAddressLandmark || '',
    avatarDataUrl: record.avatarDataUrl || null,
    notificationPrefs: {
      orderUpdates: record.notificationPrefs?.orderUpdates ?? DEFAULT_PREFS.orderUpdates,
      arrivals: record.notificationPrefs?.arrivals ?? DEFAULT_PREFS.arrivals,
      whatsappAlerts: record.notificationPrefs?.whatsappAlerts ?? DEFAULT_PREFS.whatsappAlerts,
    },
    createdAt: record.createdAt,
  };
}

export function registerCustomer(input: {
  fullName: string;
  email: string;
  phone: string;
  commune: string;
  password: string;
}): PublicCustomer {
  const customers = readCustomers();
  const normalizedEmail = input.email.trim().toLowerCase();

  if (customers.some((c) => c.email === normalizedEmail)) {
    throw Object.assign(new Error('Un compte client existe déjà avec cette adresse e-mail.'), {
      status: 409,
      fieldErrors: { email: 'Cette adresse e-mail est déjà utilisée. Connectez-vous.' },
    });
  }

  const now = new Date().toISOString();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(input.password, salt).toString('hex');
  const record: CustomerRecord = {
    id: `cust-${crypto.randomBytes(8).toString('hex')}`,
    fullName: input.fullName.trim(),
    email: normalizedEmail,
    phone: input.phone.trim(),
    commune: input.commune.trim() || 'Cocody',
    defaultAddressLandmark: '',
    avatarDataUrl: null,
    notificationPrefs: { ...DEFAULT_PREFS },
    notificationsReadIds: [],
    tokenVersion: 0,
    salt,
    passwordHash,
    createdAt: now,
    updatedAt: now,
  };

  customers.unshift(record);
  writeCustomers(customers);
  return toPublicCustomer(record);
}

export function updateCustomerProfile(
  customerId: string,
  patch: {
    fullName?: string;
    phone?: string;
    commune?: string;
    defaultAddressLandmark?: string;
    avatarDataUrl?: string | null;
    notificationPrefs?: Partial<NotificationPrefs>;
  }
): PublicCustomer {
  const customers = readCustomers();
  const idx = customers.findIndex((c) => c.id === customerId);
  if (idx < 0) {
    throw Object.assign(new Error('Compte client introuvable.'), { status: 404 });
  }

  const current = customers[idx];
  const nextAvatar =
    patch.avatarDataUrl !== undefined
      ? validateAvatarDataUrl(patch.avatarDataUrl)
      : current.avatarDataUrl || null;

  const updated: CustomerRecord = {
    ...current,
    fullName: patch.fullName !== undefined ? patch.fullName.trim() : current.fullName,
    phone: patch.phone !== undefined ? patch.phone.trim() : current.phone,
    commune: patch.commune !== undefined ? patch.commune.trim() : current.commune,
    defaultAddressLandmark:
      patch.defaultAddressLandmark !== undefined
        ? patch.defaultAddressLandmark.trim()
        : current.defaultAddressLandmark || '',
    avatarDataUrl: nextAvatar,
    notificationPrefs: {
      orderUpdates:
        patch.notificationPrefs?.orderUpdates ??
        current.notificationPrefs?.orderUpdates ??
        DEFAULT_PREFS.orderUpdates,
      arrivals:
        patch.notificationPrefs?.arrivals ??
        current.notificationPrefs?.arrivals ??
        DEFAULT_PREFS.arrivals,
      whatsappAlerts:
        patch.notificationPrefs?.whatsappAlerts ??
        current.notificationPrefs?.whatsappAlerts ??
        DEFAULT_PREFS.whatsappAlerts,
    },
    updatedAt: new Date().toISOString(),
  };

  customers[idx] = updated;
  writeCustomers(customers);
  return toPublicCustomer(updated);
}

export function changeCustomerPassword(
  customerId: string,
  currentPassword: string,
  newPassword: string
): void {
  const customers = readCustomers();
  const idx = customers.findIndex((c) => c.id === customerId);
  if (idx < 0) {
    throw Object.assign(new Error('Compte client introuvable.'), { status: 404 });
  }

  const current = customers[idx];
  const candidateHash = hashPassword(currentPassword, current.salt);
  const expectedHash = Buffer.from(current.passwordHash, 'hex');
  if (candidateHash.length !== expectedHash.length || !crypto.timingSafeEqual(candidateHash, expectedHash)) {
    throw Object.assign(new Error('Le mot de passe actuel est incorrect.'), {
      status: 401,
      fieldErrors: { currentPassword: 'Mot de passe actuel incorrect.' },
    });
  }

  const newSalt = crypto.randomBytes(16).toString('hex');
  const newHash = hashPassword(newPassword, newSalt).toString('hex');
  customers[idx] = {
    ...current,
    tokenVersion: (current.tokenVersion ?? 0) + 1,
    salt: newSalt,
    passwordHash: newHash,
    updatedAt: new Date().toISOString(),
  };
  writeCustomers(customers);
}

export function getCustomerReadNotificationIds(customerId: string): Set<string> {
  const record = readCustomers().find((c) => c.id === customerId);
  return new Set(record?.notificationsReadIds || []);
}

export function markCustomerNotificationsRead(customerId: string, ids: string[]): Set<string> {
  const customers = readCustomers();
  const idx = customers.findIndex((c) => c.id === customerId);
  if (idx < 0) return new Set();
  const merged = Array.from(new Set([...(customers[idx].notificationsReadIds || []), ...ids])).slice(
    -200
  );
  customers[idx] = {
    ...customers[idx],
    notificationsReadIds: merged,
    updatedAt: new Date().toISOString(),
  };
  writeCustomers(customers);
  return new Set(merged);
}

export function verifyCustomerCredentials(email: string, password: string): PublicCustomer | null {
  const normalizedEmail = email.trim().toLowerCase();
  const customers = readCustomers();
  const record = customers.find((c) => c.email === normalizedEmail);
  if (!record) return null;

  const candidateHash = hashPassword(password, record.salt);
  const expectedHash = Buffer.from(record.passwordHash, 'hex');
  if (candidateHash.length !== expectedHash.length) return null;
  if (!crypto.timingSafeEqual(candidateHash, expectedHash)) return null;
  return toPublicCustomer(record);
}

export function getCustomerById(customerId: string): PublicCustomer | null {
  const record = readCustomers().find((c) => c.id === customerId);
  return record ? toPublicCustomer(record) : null;
}

export function issueCustomerSessionToken(customer: PublicCustomer): string {
  const record = readCustomers().find((c) => c.id === customer.id);
  const payload = {
    sub: customer.id,
    email: customer.email,
    scope: 'CUSTOMER',
    jti: crypto.randomBytes(12).toString('hex'),
    tv: record?.tokenVersion ?? 0,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', CUSTOMER_SECRET)
    .update(`${TOKEN_PREFIX}.${encoded}`)
    .digest('base64url');
  return `${TOKEN_PREFIX}.${encoded}.${sig}`;
}

function decodeVerifiedCustomerPayload(token: string | undefined): {
  sub: string;
  jti?: string;
  tv?: number;
  exp: number;
} | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
  const [, encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', CUSTOMER_SECRET)
    .update(`${TOKEN_PREFIX}.${encoded}`)
    .digest('base64url');
  if (!safeEqualHex(providedSig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as {
      sub?: string;
      scope?: string;
      jti?: string;
      tv?: number;
      exp?: number;
    };
    if (payload.scope !== 'CUSTOMER' || !payload.sub || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return { sub: payload.sub, jti: payload.jti, tv: payload.tv, exp: payload.exp };
  } catch {
    return null;
  }
}

export function verifyCustomerSessionToken(token: string | undefined): PublicCustomer | null {
  const payload = decodeVerifiedCustomerPayload(token);
  if (!payload) return null;
  if (isTokenIdRevoked(payload.jti)) return null;
  const record = readCustomers().find((c) => c.id === payload.sub);
  if (!record) return null;
  if ((payload.tv ?? 0) !== (record.tokenVersion ?? 0)) return null;
  return toPublicCustomer(record);
}

export function revokeCustomerSessionFromRequest(req: express.Request): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return;
  const token = header.slice('Bearer '.length).trim();
  const payload = decodeVerifiedCustomerPayload(token);
  if (payload?.jti) {
    revokeTokenId(payload.jti, payload.exp);
  }
}

export function extractBearerCustomer(req: express.Request): PublicCustomer | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return verifyCustomerSessionToken(token);
}
