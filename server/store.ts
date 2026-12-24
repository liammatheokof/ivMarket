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

function ensureCatalogDefaults(state: DatabaseState): DatabaseState {
  enforceCashOnlyPolicy(state);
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
