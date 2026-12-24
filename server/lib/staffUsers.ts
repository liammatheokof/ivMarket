import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { RoleCode, StaffUserAccount } from '../../shared/types.ts';

interface StoredStaffUser {
  id: string;
  email: string;
  displayName: string;
  role: RoleCode;
  supplierId?: string | null;
  courierId?: string | null;
  isActive: boolean;
  tokenVersion?: number;
  salt: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STAFF_FILE = path.join(DATA_DIR, 'staff_users.json');

function readStaffUsers(): StoredStaffUser[] {
  if (!fs.existsSync(STAFF_FILE)) return [];
  try {
    const raw = fs.readFileSync(STAFF_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredStaffUser[]) : [];
  } catch {
    return [];
  }
}

function writeStaffUsers(records: StoredStaffUser[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${STAFF_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(records, null, 2), 'utf-8');
  fs.renameSync(tmpFile, STAFF_FILE);
}

function hashPassword(password: string, salt: string): Buffer {
  return crypto.scryptSync(password, salt, 64);
}

function toPublic(u: StoredStaffUser): StaffUserAccount {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    supplierId: u.supplierId ?? null,
    courierId: u.courierId ?? null,
    isActive: u.isActive,
    authSource: 'local_admin',
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export function listStaffUsers(): StaffUserAccount[] {
  return readStaffUsers().map(toPublic);
}

export function createStaffUser(input: {
  email: string;
  displayName: string;
  role: RoleCode;
  supplierId?: string | null;
  courierId?: string | null;
  password: string;
}): StaffUserAccount {
  const normalizedEmail = input.email.trim().toLowerCase();
  const users = readStaffUsers();
  if (users.some((u) => u.email === normalizedEmail)) {
    throw Object.assign(new Error('Un compte existe déjà avec cette adresse e-mail.'), { status: 409 });
  }
  const now = new Date().toISOString();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(input.password, salt).toString('hex');
  const record: StoredStaffUser = {
    id: `usr-${crypto.randomBytes(6).toString('hex')}`,
    email: normalizedEmail,
    displayName: input.displayName.trim(),
    role: input.role,
    supplierId: input.role === 'SUPPLIER' ? input.supplierId ?? null : null,
    courierId: input.role === 'COURIER' ? input.courierId ?? null : null,
    isActive: true,
    tokenVersion: 0,
    salt,
    passwordHash,
    createdAt: now,
    updatedAt: now,
  };
  users.unshift(record);
  writeStaffUsers(users);
  return toPublic(record);
}

export function updateStaffUser(
  id: string,
  patch: {
    displayName?: string;
    role?: RoleCode;
    supplierId?: string | null;
    courierId?: string | null;
    isActive?: boolean;
    password?: string;
  }
): { previous: StaffUserAccount; updated: StaffUserAccount } {
  const users = readStaffUsers();
  const idx = users.findIndex((u) => u.id === id);
  if (idx < 0) {
    throw Object.assign(new Error('Compte introuvable.'), { status: 404 });
  }
  const current = users[idx];
  const previous = toPublic(current);

  let salt = current.salt;
  let passwordHash = current.passwordHash;
  let tokenVersion = current.tokenVersion ?? 0;
  let shouldBumpVersion = false;
  if (patch.password && patch.password.length >= 8) {
    salt = crypto.randomBytes(16).toString('hex');
    passwordHash = hashPassword(patch.password, salt).toString('hex');
    shouldBumpVersion = true;
  }
  const nextIsActive = patch.isActive !== undefined ? patch.isActive : current.isActive;
  if (patch.isActive === false && current.isActive) {
    shouldBumpVersion = true;
  }
  if (patch.role !== undefined && patch.role !== current.role) {
    shouldBumpVersion = true;
  }
  if (shouldBumpVersion) {
    tokenVersion += 1;
  }

  const nextRole = patch.role ?? current.role;
  const next: StoredStaffUser = {
    ...current,
    displayName: patch.displayName !== undefined ? patch.displayName.trim() : current.displayName,
    role: nextRole,
    supplierId:
      nextRole === 'SUPPLIER'
        ? patch.supplierId !== undefined
          ? patch.supplierId
          : current.supplierId ?? null
        : null,
    courierId:
      nextRole === 'COURIER'
        ? patch.courierId !== undefined
          ? patch.courierId
          : current.courierId ?? null
        : null,
    isActive: nextIsActive,
    tokenVersion,
    salt,
    passwordHash,
    updatedAt: new Date().toISOString(),
  };
  users[idx] = next;
  writeStaffUsers(users);
  return { previous, updated: toPublic(next) };
}

export function getStaffSessionState(
  userId: string
): { isActive: boolean; tokenVersion: number } | null {
  const record = readStaffUsers().find((u) => u.id === userId);
  if (!record) return null;
  return {
    isActive: record.isActive,
    tokenVersion: record.tokenVersion ?? 0,
  };
}

export function verifyStaffCredentials(
  email: string,
  password: string
): {
  userId: string;
  email: string;
  displayName: string;
  role: RoleCode;
  supplierId: string | null;
  courierId: string | null;
  tokenVersion: number;
} | null {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return null;
  const record = readStaffUsers().find((u) => u.email === normalizedEmail && u.isActive);
  if (!record) return null;
  const candidateHash = hashPassword(password, record.salt);
  const expectedHash = Buffer.from(record.passwordHash, 'hex');
  if (candidateHash.length !== expectedHash.length) return null;
  if (!crypto.timingSafeEqual(candidateHash, expectedHash)) return null;
  return {
    userId: record.id,
    email: record.email,
    displayName: record.displayName,
    role: record.role,
    supplierId: record.supplierId ?? null,
    courierId: record.courierId ?? null,
    tokenVersion: record.tokenVersion ?? 0,
  };
}
