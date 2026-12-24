import fs from "fs";
import path from "path";
import type { DatabaseState } from "../shared/types.ts";
import { createSeedState } from "./seed.ts";
export { createSeedState } from "./seed.ts";
import {
  checkSupabaseStatus,
  loadStateFromSupabase,
  syncStateToSupabase,
  type SupabaseHealthInfo,
} from "./supabase.ts";
import { isProductionMode } from "./lib/env.ts";
import { migrateCourierSafeguards } from "./lib/cashRegister.ts";

const DATA_DIR = path.resolve(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "store.json");

let cachedState: DatabaseState | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let supabaseActive = false;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function isSupabaseActive(): boolean {
  return supabaseActive;
}

export async function refreshSupabaseBridge(
  seedIfEmpty = false,
): Promise<SupabaseHealthInfo> {
  const health = await checkSupabaseStatus();
  if (health.status !== "connected") {
    supabaseActive = false;
    return health;
  }

  const remoteState = await loadStateFromSupabase();
  if (remoteState) {
    cachedState = remoteState;
    saveStateSync(remoteState);
    supabaseActive = true;
    return health;
  }

  if (seedIfEmpty) {
    const local = loadState();
    await syncStateToSupabase(local);
    supabaseActive = true;
    return await checkSupabaseStatus();
  }

  supabaseActive = false;
  return {
    ...health,
    message:
      "Tables Supabase détectées mais vides. Cliquez sur « Initialiser Supabase » pour charger les données de départ.",
  };
}

function slugifyBrand(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * Politique produit « espèces uniquement » (docs/PAIEMENTS.md).
 * Normalise les états existants, qu'ils viennent de data/store.json ou de
 * Supabase : un seul moyen de paiement actif, aucun frais Mobile Money.
 * Les enregistrements historiques (paiements, commandes, remboursements)
 * restent lisibles — seul le paramétrage est verrouillé.
 */
function enforceCashOnlyPolicy(state: DatabaseState): void {
  if (!state.settings) return;
  delete state.settings.mobileMoneyFeePct;
  state.settings.enabledPaymentMethods = ['COD'];
  for (const supplier of state.suppliers || []) {
    supplier.paymentMethods = ['COD'];
  }
}

/**
 * Migration de domaine C0-bis : `PaymentRecord.collectorName` (texte libre)
 * devient `CashCollection.receivedBy` (qui a physiquement reçu les espèces)
 * + `courierId` (livreur en charge, base de la caisse livreur).
 *
 * Idempotent : s'applique aux états JSON locaux comme aux lignes Supabase
 * chargées avant l'application de la migration SQL 007.
 */
export function migrateCashCollections(state: DatabaseState): number {
  if (!Array.isArray(state.payments)) return 0;
  let migrated = 0;
  for (const payment of state.payments) {
    const legacy = payment as typeof payment & { collectorName?: string | null };
    const couriers = Array.isArray(state.couriers) ? state.couriers : [];

    if (payment.receivedBy === undefined) {
      const rawName = (legacy.collectorName || '').trim();
      const isPlaceholder = ['', 'à assigner', 'non assigné', 'non assigne'].includes(
        rawName.toLowerCase()
      );
      payment.receivedBy = isPlaceholder ? null : rawName;
      migrated += 1;
    }

    if (payment.courierId === undefined || payment.courierId === null) {
      const match = payment.receivedBy
        ? couriers.find((c) => c.name.trim().toLowerCase() === payment.receivedBy?.trim().toLowerCase())
        : undefined;
      if (match) payment.courierId = match.id;
      else if (payment.courierId === undefined) payment.courierId = null;
    }

    if (legacy.collectorName !== undefined) {
      delete legacy.collectorName;
      migrated += 1;
    }
  }
  return migrated;
}

/**
 * Reprise historique du grand livre de caisse livreur (C1).
 *
 * Les encaissements antérieurs au chantier C1 n'ont pas de mouvement : on en
 * génère un `COLLECT` (et un `REMIT` si l'encaissement était déjà remis) pour
 * que le solde d'un livreur = somme de ses mouvements, sans traitement spécial.
 * Idempotent : la clé (encaissement, type) n'est créée qu'une fois.
 */
export function migrateCashMovements(state: DatabaseState): number {
  if (!Array.isArray(state.cashMovements)) state.cashMovements = [];
  if (!Array.isArray(state.payments)) return 0;
  const courierIds = new Set((state.couriers || []).map((c) => c.id));
  const seen = new Set(
    state.cashMovements
      .filter((m) => m.paymentId)
      .map((m) => `${m.paymentId}:${m.type}`)
  );
  let created = 0;

  for (const pay of state.payments) {
    if (!pay.courierId || !courierIds.has(pay.courierId)) continue;
    if (!pay.receivedBy || pay.collectedAmountXof <= 0) continue;
    const occurredAt = pay.collectedAt || pay.createdAt;

    if (!seen.has(`${pay.id}:COLLECT`)) {
      state.cashMovements.push({
        id: `cm-${pay.id}-collect`,
        courierId: pay.courierId,
        type: 'COLLECT',
        amountXof: pay.collectedAmountXof,
        paymentId: pay.id,
        orderReference: pay.orderReference,
        reference: pay.reference,
        note: 'Reprise historique de l’encaissement (chantier C1).',
        actor: pay.verifiedBy || 'Système',
        occurredAt,
        createdAt: occurredAt,
      });
      seen.add(`${pay.id}:COLLECT`);
      created += 1;
    }

    if (pay.status === 'REMITTED' && pay.remittedAt && !seen.has(`${pay.id}:REMIT`)) {
      state.cashMovements.push({
        id: `cm-${pay.id}-remit`,
        courierId: pay.courierId,
        type: 'REMIT',
        amountXof: -pay.collectedAmountXof,
        paymentId: pay.id,
        orderReference: pay.orderReference,
        reference: `REMISE-${pay.reference}`,
        note: 'Reprise historique de la remise au bureau (chantier C1).',
        actor: pay.verifiedBy || 'Système',
        occurredAt: pay.remittedAt,
        createdAt: pay.remittedAt,
      });
      seen.add(`${pay.id}:REMIT`);
      created += 1;
    }
  }

  if (created > 0) {
    state.cashMovements.sort(
      (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
    );
  }
  return created;
}

function ensureCatalogDefaults(state: DatabaseState): DatabaseState {
  enforceCashOnlyPolicy(state);
  migrateCashCollections(state);
  migrateCashMovements(state);
  // C1-bis : un livreur au-dessus de son plafond est suspendu, même si l'état
  // a été produit avant l'introduction de la règle.
  migrateCourierSafeguards(state);
  if (!Array.isArray(state.cashClosings)) state.cashClosings = [];
  if (!Array.isArray(state.bankDeposits)) state.bankDeposits = [];
  if (!Array.isArray(state.brands)) {
    state.brands = [];
  }
  if (!Array.isArray(state.refunds)) {
    state.refunds = [];
  }
  if (!Array.isArray(state.reconciliations)) {
    state.reconciliations = [];
  }
  if (!Array.isArray(state.webhookEvents)) {
    state.webhookEvents = [];
  }
  const now = new Date().toISOString();
  for (const prod of state.products) {
    const brandName = (prod.brand || "Générique").trim();
    const slug = slugifyBrand(brandName) || "generique";
    let brand = state.brands.find(
      (b) => b.id === prod.brandId || b.slug === slug,
    );
    if (!brand) {
      brand = {
        id: `brd-${slug}`,
        name: brandName,
        slug,
        description: "",
        country: "",
        isActive: true,
        createdAt: prod.createdAt || now,
        updatedAt: now,
      };
      state.brands.push(brand);
    }
    prod.brandId = brand.id;
    prod.brand = brand.name;
    if (Array.isArray(prod.variants)) {
      prod.variants = prod.variants.map((v) => ({
        ...v,
        barcode: v.barcode ?? "",
        priceDeltaXof:
          typeof v.priceDeltaXof === "number" ? v.priceDeltaXof : 0,
        isActive: v.isActive ?? true,
      }));
    }
  }
  return state;
}

function createEmptyProductionState(): DatabaseState {
  const seed = createSeedState();
  return {
    categories: seed.categories,
    brands: [],
    suppliers: [],
    products: [],
    offers: [],
    inventoryEvents: [],
    deliveryZones: seed.deliveryZones,
    couriers: [],
    orders: [],
    subOrders: [],
    payments: [],
    cashMovements: [],
    cashClosings: [],
    bankDeposits: [],
  receipts: [],
  varianceCases: [],
    settlements: [],
    expenses: [],
    refunds: [],
    reconciliations: [],
    webhookEvents: [],
    ledger: [],
    communications: [],
    auditLogs: [],
    settings: {
      ...seed.settings,
      activeDemoRole: "SUPER_ADMIN",
    },
  };
}

export function loadState(): DatabaseState {
  if (cachedState) return ensureCatalogDefaults(cachedState);
  ensureDir();
  if (fs.existsSync(DATA_FILE)) {
    try {
      const raw = fs.readFileSync(DATA_FILE, "utf-8");
      cachedState = ensureCatalogDefaults(JSON.parse(raw) as DatabaseState);
      return cachedState;
    } catch {
      // Fallback sécurisé vers un état initial sain si le fichier est corrompu
    }
  }
  const initial = isProductionMode()
    ? createEmptyProductionState()
    : createSeedState();
  cachedState = ensureCatalogDefaults(initial);
  saveStateSync(cachedState);
  return cachedState;
}

function saveStateSync(state: DatabaseState) {
  ensureDir();
  const tmpFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), "utf-8");
  fs.renameSync(tmpFile, DATA_FILE);
}

/**
 * Exécute une opération métier de manière atomique et sérialisée
 * afin d'éviter les doubles réservations de stock ou les doubles règlements.
 * Si Supabase est connecté et le schéma déployé, synchronise chaque transaction vers PostgreSQL.
 */
export async function withTransaction<T>(
  fn: (state: DatabaseState) => T | Promise<T>,
): Promise<T> {
  let result!: T;
  let error: unknown = null;

  const next = writeQueue.then(async () => {
    const state = loadState();
    const snapshot = structuredClone(state);
    try {
      result = await fn(state);
      if (supabaseActive) {
        // Sync incrémentale : seul l'état avant transaction sert de référence de diff
        const changed = JSON.stringify(snapshot) !== JSON.stringify(state);
        if (changed) {
          await syncStateToSupabase(state, snapshot);
        }
      }
      saveStateSync(state);
      cachedState = state;
    } catch (err) {
      cachedState = snapshot;
      error = err;
    }
  });

  writeQueue = next.catch(() => {});
  await next;
  if (error) throw error;
  return result;
}

export function resetToSeed(): DatabaseState {
  const seed = createSeedState();
  saveStateSync(seed);
  cachedState = seed;
  if (supabaseActive) {
    syncStateToSupabase(seed).catch((err) => {
      console.error("Supabase reset sync error:", err);
    });
  }
  return seed;
}

export function generateId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
