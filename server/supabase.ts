import "dotenv/config";
import fs from "fs";
import path from "path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { DatabaseState } from "../shared/types.ts";

const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "";
const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  "";

function isPlaceholderValue(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (!v) return true;
  return (
    v.includes("votre_projet") ||
    v.includes("votre-projet") ||
    v.includes("votre_") ||
    v.includes("your_project") ||
    v.includes("your-project") ||
    v.includes("placeholder") ||
    v.includes("example.supabase.co") ||
    v.includes("<") ||
    v.includes(">")
  );
}

export function isSupabaseConfigured(): boolean {
  if (isPlaceholderValue(SUPABASE_URL) || isPlaceholderValue(SUPABASE_KEY))
    return false;
  try {
    const parsed = new URL(SUPABASE_URL);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export type SupabaseStatusCode =
  | "connected"
  | "schema_missing"
  | "not_configured"
  | "error";

export interface SupabaseHealthInfo {
  status: SupabaseStatusCode;
  url: string | null;
  usingServiceRole: boolean;
  message: string;
  tablesFound: number;
  tablesExpected: number;
  rowCounts: Record<string, number>;
}

const EXPECTED_TABLES = [
  "categories",
  "suppliers",
  "products",
  "supplier_products",
  "inventory_events",
  "delivery_zones",
  "couriers",
  "orders",
  "supplier_orders",
  "payments",
  "cash_movements",
  "cash_closings",
  "bank_deposits",
  "receipts",
  "cash_variance_cases",
  "supplier_settlements",
  "expenses",
  "financial_ledger",
  "communication_logs",
  "audit_logs",
  "app_settings",
] as const;

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

export function getMigrationSql(
  file:
    | "001" | "002" | "003" | "004" | "005" | "006" | "007" | "008" | "009" | "010" | "011" | "012" = "001",
): string {
  const filename =
    file === "012"
      ? "012_cash_variance_cases.sql"
      : file === "011"
      ? "011_receipts.sql"
      : file === "010"
      ? "010_courier_cash_safeguards.sql"
      : file === "009"
      ? "009_cash_closings_deposits.sql"
      : file === "008"
      ? "008_courier_cash_register.sql"
      : file === "007"
      ? "007_cash_collections_domain.sql"
      : file === "006"
      ? "006_security_rls_hardening_and_missing_tables.sql"
      : file === "005"
        ? "005_portals_rls_isolation.sql"
        : file === "004"
          ? "004_aftersales_refunds_reconciliation.sql"
          : file === "003"
            ? "003_catalog_brands_variants_atomic_rpc.sql"
            : file === "002"
              ? "002_auth_rbac_rls.sql"
              : "001_babisource_schema.sql";
  const sqlPath = path.resolve(process.cwd(), "supabase/migrations", filename);
  if (fs.existsSync(sqlPath)) {
    return fs.readFileSync(sqlPath, "utf-8");
  }
  return "";
}

export async function uploadProductMediaToSupabase(
  filename: string,
  buffer: Buffer,
  contentType: string,
): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  try {
    const objectPath = `products/${filename}`;
    const { error } = await sb.storage
      .from("product-media")
      .upload(objectPath, buffer, {
        contentType,
        upsert: true,
        cacheControl: "31536000",
      });
    if (error) {
      return null;
    }
    const { data } = sb.storage.from("product-media").getPublicUrl(objectPath);
    return data?.publicUrl || null;
  } catch {
    return null;
  }
}

const PRIVATE_PROOFS_BUCKET = "private-proofs";

export async function uploadProofMediaToSupabase(
  filename: string,
  buffer: Buffer,
  contentType: string,
): Promise<boolean> {
  const sb = getSupabaseClient();
  if (!sb) return false;
  try {
    const objectPath = `proofs/${filename}`;
    const { error } = await sb.storage
      .from(PRIVATE_PROOFS_BUCKET)
      .upload(objectPath, buffer, {
        contentType,
        upsert: true,
        cacheControl: "3600",
      });
    return !error;
  } catch {
    return false;
  }
}

export async function downloadProofMediaFromSupabase(
  filename: string,
): Promise<Buffer | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  try {
    const objectPath = `proofs/${filename}`;
    const { data, error } = await sb.storage
      .from(PRIVATE_PROOFS_BUCKET)
      .download(objectPath);
    if (error || !data) return null;
    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } catch {
    return null;
  }
}

export async function createProofSignedUrl(
  filename: string,
  expiresInSeconds = 120,
): Promise<string | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  try {
    const objectPath = `proofs/${filename}`;
    const { data, error } = await sb.storage
      .from(PRIVATE_PROOFS_BUCKET)
      .createSignedUrl(objectPath, expiresInSeconds);
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  } catch {
    return null;
  }
}

export type AtomicRpcName =
  | "assign_suborder_atomic"
  | "confirm_suborder_atomic"
  | "reject_suborder_atomic"
  | "cancel_suborder_atomic"
  | "deliver_suborder_atomic";

export async function callAtomicSuborderRpc(
  fnName: AtomicRpcName,
  params: Record<string, unknown>,
): Promise<{
  invoked: boolean;
  missingRpc?: boolean;
  data?: Record<string, unknown>;
  error?: string;
}> {
  const sb = getSupabaseClient();
  if (!sb) return { invoked: false, missingRpc: true };
  try {
    const { data, error } = await sb.rpc(fnName, params);
    if (error) {
      if (
        error.code === "PGRST202" ||
        error.message?.includes("Could not find the function") ||
        error.message?.includes("does not exist")
      ) {
        return { invoked: false, missingRpc: true };
      }
      return {
        invoked: true,
        error: error.message || "Erreur transactionnelle PostgreSQL.",
      };
    }
    return { invoked: true, data: (data || {}) as Record<string, unknown> };
  } catch (err) {
    return { invoked: false, missingRpc: true, error: (err as Error).message };
  }
}

export async function checkSupabaseStatus(): Promise<SupabaseHealthInfo> {
  const sb = getSupabaseClient();
  if (!sb) {
    const hasPlaceholder =
      Boolean(SUPABASE_URL) && isPlaceholderValue(SUPABASE_URL);
    return {
      status: "not_configured",
      url: null,
      usingServiceRole: false,
      message: hasPlaceholder
        ? "Identifiants Supabase factices détectés (ex : votre_projet.supabase.co). Mode local actif — renseignez un vrai projet Supabase pour activer la synchronisation."
        : "Variables VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY non définies. Mode local actif.",
      tablesFound: 0,
      tablesExpected: EXPECTED_TABLES.length,
      rowCounts: {},
    };
  }

  let tablesFound = 0;
  const rowCounts: Record<string, number> = {};
  let firstError: string | null = null;

  const results = await Promise.all(
    EXPECTED_TABLES.map(async (table) => {
      try {
        const res = await sb
          .from(table)
          .select("*", { count: "exact" })
          .limit(0)
          .abortSignal(AbortSignal.timeout(4000));
        return { table, ...res, caughtError: null as string | null };
      } catch (err) {
        return {
          table,
          count: null,
          error: null,
          status: 0,
          caughtError: (err as Error).message || "timeout",
        };
      }
    }),
  );

  for (const { table, count, error, status, caughtError } of results) {
    if (caughtError) {
      firstError = firstError || caughtError;
      continue;
    }
    if (error || status >= 400) {
      if (
        status === 404 ||
        error?.code === "PGRST205" ||
        error?.message?.includes("schema cache")
      ) {
        continue;
      }
      firstError = firstError || error?.message || `HTTP ${status}`;
      continue;
    }
    tablesFound++;
    rowCounts[table] = count ?? 0;
  }

  if (tablesFound === 0 && !firstError) {
    return {
      status: "schema_missing",
      url: SUPABASE_URL,
      usingServiceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      message:
        "Projet Supabase joignable, mais les tables BabiSource ne sont pas encore créées.",
      tablesFound: 0,
      tablesExpected: EXPECTED_TABLES.length,
      rowCounts,
    };
  }

  if (tablesFound < EXPECTED_TABLES.length) {
    return {
      status: firstError ? "error" : "schema_missing",
      url: SUPABASE_URL,
      usingServiceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      message: firstError
        ? `Erreur d’accès Supabase : ${firstError}`
        : `Schéma incomplet (${tablesFound}/${EXPECTED_TABLES.length} tables détectées). Exécutez la migration SQL.`,
      tablesFound,
      tablesExpected: EXPECTED_TABLES.length,
      rowCounts,
    };
  }

  return {
    status: "connected",
    url: SUPABASE_URL,
    usingServiceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    message: "Connecté à Supabase PostgreSQL (schéma BabiSource complet).",
    tablesFound,
    tablesExpected: EXPECTED_TABLES.length,
    rowCounts,
  };
}

// ============================================================
// Mappers camelCase <-> snake_case PostgreSQL
// ============================================================

type SyncStep = {
  key: keyof DatabaseState | "settings";
  table: string;
  rows: Record<string, unknown>[];
};

function buildSyncSteps(state: DatabaseState): SyncStep[] {
  return [
    {
      key: "categories",
      table: "categories",
      rows: state.categories.map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        description: c.description,
        default_margin_pct: c.defaultMarginPct,
        stock_validity_hours: c.stockValidityHours,
        requires_compliance_check: c.requiresComplianceCheck,
        is_active: c.isActive,
        parent_id: c.parentId,
        created_at: c.createdAt,
      })),
    },
    {
      key: "suppliers",
      table: "suppliers",
      rows: state.suppliers.map((s) => ({
        id: s.id,
        code: s.code,
        business_name: s.businessName,
        manager_name: s.managerName,
        phone_primary: s.phonePrimary,
        phone_secondary: s.phoneSecondary,
        whatsapp_number: s.whatsappNumber,
        address: s.address,
        commune: s.commune,
        zone: s.zone,
        operating_mode: s.operatingMode,
        status: s.status,
        category_ids: s.categoryIds,
        business_hours: s.businessHours,
        preparation_delay_hours: s.preparationDelayHours,
        payment_methods: s.paymentMethods,
        payment_account_ref: s.paymentAccountRef,
        commercial_terms: s.commercialTerms,
        has_contract: s.hasContract,
        notes: s.notes,
        stock_validity_hours: s.stockValidityHours,
        created_at: s.createdAt,
        updated_at: s.updatedAt,
      })),
    },
    {
      key: "products",
      table: "products",
      rows: state.products.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        slug: p.slug,
        description: p.description,
        category_id: p.categoryId,
        brand: p.brand,
        barcode: p.barcode,
        condition: p.condition,
        specifications: p.specifications,
        variants: p.variants,
        public_price_xof: p.publicPriceXof,
        compare_at_price_xof: p.compareAtPriceXof,
        publication_status: p.publicationStatus,
        featured: p.featured,
        image_url: p.imageUrl,
        image_authorized: p.imageAuthorized,
        image_source: p.imageSource,
        cosmetic_compliance: p.cosmeticCompliance,
        created_at: p.createdAt,
        updated_at: p.updatedAt,
      })),
    },
    {
      key: "offers",
      table: "supplier_products",
      rows: state.offers.map((o) => ({
        id: o.id,
        supplier_id: o.supplierId,
        product_id: o.productId,
        supplier_reference: o.supplierReference,
        purchase_price_xof: o.purchasePriceXof,
        suggested_retail_price_xof: o.suggestedRetailPriceXof,
        declared_qty: o.declaredQty,
        verified_qty: o.verifiedQty,
        reserved_qty: o.reservedQty,
        stock_status: o.stockStatus,
        preparation_delay_hours: o.preparationDelayHours,
        delivery_coverage: o.deliveryCoverage,
        priority: o.priority,
        is_active: o.isActive,
        last_stock_check_at: o.lastStockCheckAt,
        last_stock_check_source: o.lastStockCheckSource,
        last_updated_by: o.lastUpdatedBy,
        variant_notes: o.variantNotes,
        created_at: o.createdAt,
        updated_at: o.updatedAt,
      })),
    },
    {
      key: "inventoryEvents",
      table: "inventory_events",
      rows: state.inventoryEvents.map((e) => ({
        id: e.id,
        offer_id: e.offerId,
        supplier_id: e.supplierId,
        product_id: e.productId,
        type: e.type,
        previous_declared_qty: e.previousDeclaredQty,
        new_declared_qty: e.newDeclaredQty,
        previous_verified_qty: e.previousVerifiedQty,
        new_verified_qty: e.newVerifiedQty,
        previous_reserved_qty: e.previousReservedQty,
        new_reserved_qty: e.newReservedQty,
        source: e.source,
        actor: e.actor,
        note: e.note,
        created_at: e.createdAt,
      })),
    },
    {
      key: "deliveryZones",
      table: "delivery_zones",
      rows: state.deliveryZones.map((z) => ({
        id: z.id,
        commune: z.commune,
        zone_label: z.zoneLabel,
        customer_fee_xof: z.customerFeeXof,
        courier_cost_xof: z.courierCostXof,
        estimated_delay_hours: z.estimatedDelayHours,
        is_active: z.isActive,
      })),
    },
    {
      key: "couriers",
      table: "couriers",
      rows: state.couriers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        vehicle: c.vehicle,
        communes: c.communes,
        is_active: c.isActive,
        notes: c.notes,
        cash_limit_xof: c.cashLimitXof ?? null,
        float_xof: c.floatXof ?? null,
        suspended_at: c.suspendedAt ?? null,
        suspension_reason: c.suspensionReason ?? "",
        suspension_mode: c.suspensionMode ?? null,
      })),
    },
    {
      key: "orders",
      table: "orders",
      rows: state.orders.map((o) => ({
        id: o.id,
        reference: o.reference,
        customer_name: o.customerName,
        customer_phone: o.customerPhone,
        commune: o.commune,
        address_landmark: o.addressLandmark,
        payment_method: o.paymentMethod,
        items: o.items,
        subtotal_xof: o.subtotalXof,
        delivery_fee_charged_xof: o.deliveryFeeChargedXof,
        discount_xof: o.discountXof,
        refunded_xof: o.refundedXof,
        total_customer_xof: o.totalCustomerXof,
        logistics_cost_borne_xof: o.logisticsCostBorneXof,
        overall_status: o.overallStatus,
        notes: o.notes,
        created_at: o.createdAt,
        updated_at: o.updatedAt,
      })),
    },
    {
      key: "subOrders",
      table: "supplier_orders",
      rows: state.subOrders.map((s) => ({
        id: s.id,
        reference: s.reference,
        order_id: s.orderId,
        order_item_id: s.orderItemId,
        product_id: s.productId,
        product_name_snapshot: s.productNameSnapshot,
        variant_label: s.variantLabel,
        quantity: s.quantity,
        unit_public_price_xof: s.unitPublicPriceXof,
        assigned_supplier_id: s.assignedSupplierId,
        assigned_offer_id: s.assignedOfferId,
        attribution_mode_used: s.attributionModeUsed,
        attribution_score: s.attributionScore,
        attribution_reason: s.attributionReason,
        unit_purchase_price_snapshot_xof: s.unitPurchasePriceSnapshotXof,
        supplier_total_cost_xof: s.supplierTotalCostXof,
        stock_reserved: s.stockReserved,
        status: s.status,
        rejection_reason: s.rejectionReason,
        rejected_supplier_ids: s.rejectedSupplierIds,
        courier_id: s.courierId,
        pickup_fee_allocated_xof: s.pickupFeeAllocatedXof,
        delivery_confirmation_code: s.deliveryConfirmationCode,
        delivered_at: s.deliveredAt,
        settlement_id: s.settlementId,
        whatsapp_last_sent_at: s.whatsappLastSentAt,
        history: s.history,
        created_at: s.createdAt,
        updated_at: s.updatedAt,
      })),
    },
    {
      key: "payments",
      table: "payments",
      rows: state.payments.map((p) => ({
        id: p.id,
        order_id: p.orderId,
        order_reference: p.orderReference,
        method: p.method,
        expected_amount_xof: p.expectedAmountXof,
        collected_amount_xof: p.collectedAmountXof,
        payment_fee_xof: p.paymentFeeXof,
        variance_xof: p.varianceXof,
        received_by: p.receivedBy,
        courier_id: p.courierId,
        reference: p.reference,
        status: p.status,
        collected_at: p.collectedAt,
        remitted_at: p.remittedAt,
        verified_by: p.verifiedBy,
        note: p.note,
        created_at: p.createdAt,
      })),
    },
    {
      key: "cashMovements",
      table: "cash_movements",
      rows: (state.cashMovements || []).map((m) => ({
        id: m.id,
        courier_id: m.courierId,
        type: m.type,
        amount_xof: m.amountXof,
        payment_id: m.paymentId,
        order_reference: m.orderReference,
        reference: m.reference,
        note: m.note,
        actor: m.actor,
        occurred_at: m.occurredAt,
        created_at: m.createdAt,
      })),
    },
    {
      key: "cashClosings",
      table: "cash_closings",
      rows: (state.cashClosings || []).map((c) => ({
        id: c.id,
        reference: c.reference,
        courier_id: c.courierId,
        courier_name: c.courierName,
        business_date: c.businessDate,
        status: c.status,
        expected_xof: c.expectedXof,
        counted_xof: c.countedXof,
        variance_xof: c.varianceXof,
        variance_reason: c.varianceReason,
        collected_on_date_xof: c.collectedOnDateXof,
        movement_ids: c.movementIds,
        prepared_by: c.preparedBy,
        prepared_at: c.preparedAt,
        submitted_by: c.submittedBy,
        submitted_at: c.submittedAt,
        validated_by: c.validatedBy,
        validated_at: c.validatedAt,
        approved_by: c.approvedBy,
        approved_at: c.approvedAt,
        signed_slip_url: c.signedSlipUrl,
        bank_deposit_id: c.bankDepositId,
        note: c.note,
        locked_at: c.lockedAt,
        created_at: c.createdAt,
      })),
    },
    {
      key: "varianceCases",
      table: "cash_variance_cases",
      rows: (state.varianceCases || []).map((v) => ({
        id: v.id,
        reference: v.reference,
        courier_id: v.courierId,
        courier_name: v.courierName,
        closing_id: v.closingId,
        closing_reference: v.closingReference,
        movement_id: v.movementId,
        business_date: v.businessDate,
        amount_xof: v.amountXof,
        status: v.status,
        detected_by: v.detectedBy,
        detected_at: v.detectedAt,
        due_at: v.dueAt,
        explanation: v.explanation,
        explained_by: v.explainedBy,
        explained_at: v.explainedAt,
        decision: v.decision,
        decision_xof: v.decisionXof,
        decided_by: v.decidedBy,
        decided_at: v.decidedAt,
        decision_note: v.decisionNote,
        ledger_reference: v.ledgerReference,
        deduction_pending: v.deductionPending,
        deduction_settled_at: v.deductionSettledAt,
      })),
    },
    {
      key: "receipts",
      table: "receipts",
      rows: (state.receipts || []).map((r) => ({
        id: r.id,
        number: r.number,
        sequence: r.sequence,
        order_id: r.orderId,
        order_reference: r.orderReference,
        payment_id: r.paymentId,
        courier_id: r.courierId,
        received_by: r.receivedBy,
        customer_name: r.customerName,
        customer_phone: r.customerPhone,
        commune: r.commune,
        lines: r.lines,
        subtotal_xof: r.subtotalXof,
        delivery_fee_xof: r.deliveryFeeXof,
        discount_xof: r.discountXof,
        total_xof: r.totalXof,
        amount_paid_xof: r.amountPaidXof,
        change_given_xof: r.changeGivenXof,
        payment_method: r.paymentMethod,
        issued_at: r.issuedAt,
        issued_by: r.issuedBy,
        status: r.status,
        voided_at: r.voidedAt,
        void_reason: r.voidReason,
        verification_code: r.verificationCode,
        hash: r.hash,
        previous_hash: r.previousHash,
      })),
    },
    {
      key: "bankDeposits",
      table: "bank_deposits",
      rows: (state.bankDeposits || []).map((d) => ({
        id: d.id,
        reference: d.reference,
        business_date: d.businessDate,
        amount_xof: d.amountXof,
        bank_account: d.bankAccount,
        slip_reference: d.slipReference,
        closing_ids: d.closingIds,
        deposited_by: d.depositedBy,
        deposited_at: d.depositedAt,
        note: d.note,
        created_at: d.createdAt,
      })),
    },
    {
      key: "settlements",
      table: "supplier_settlements",
      rows: state.settlements.map((st) => ({
        id: st.id,
        reference: st.reference,
        supplier_id: st.supplierId,
        sub_order_ids: st.subOrderIds,
        amount_xof: st.amountXof,
        payment_method: st.paymentMethod,
        payment_reference: st.paymentReference,
        status: st.status,
        prepared_by: st.preparedBy,
        approved_by: st.approvedBy,
        note: st.note,
        created_at: st.createdAt,
        paid_at: st.paidAt,
      })),
    },
    {
      key: "expenses",
      table: "expenses",
      rows: state.expenses.map((ex) => ({
        id: ex.id,
        category: ex.category,
        label: ex.label,
        amount_xof: ex.amountXof,
        order_id: ex.orderId,
        reference: ex.reference,
        recorded_by: ex.recordedBy,
        created_at: ex.createdAt,
      })),
    },
    {
      key: "ledger",
      table: "financial_ledger",
      rows: state.ledger.map((l) => ({
        id: l.id,
        direction: l.direction,
        entry_type: l.entryType,
        amount_xof: l.amountXof,
        reference: l.reference,
        order_id: l.orderId,
        supplier_id: l.supplierId,
        description: l.description,
        actor: l.actor,
        created_at: l.createdAt,
      })),
    },
    {
      key: "communications",
      table: "communication_logs",
      rows: state.communications.map((cm) => ({
        id: cm.id,
        supplier_id: cm.supplierId,
        sub_order_id: cm.subOrderId,
        channel: cm.channel,
        template_type: cm.templateType,
        message: cm.message,
        supplier_reply: cm.supplierReply,
        reply_code: cm.replyCode,
        actor: cm.actor,
        created_at: cm.createdAt,
      })),
    },
    {
      key: "auditLogs",
      table: "audit_logs",
      rows: state.auditLogs.map((a) => ({
        id: a.id,
        actor: a.actor,
        role: a.role,
        action: a.action,
        entity_type: a.entityType,
        entity_id: a.entityId,
        summary: a.summary,
        before_value: a.beforeValue,
        after_value: a.afterValue,
        created_at: a.createdAt,
      })),
    },
    {
      key: "settings",
      table: "app_settings",
      rows: [
        {
          id: "global",
          config: state.settings,
          updated_at: new Date().toISOString(),
        },
      ],
    },
  ];
}

export async function syncStateToSupabase(
  state: DatabaseState,
  previousState?: DatabaseState | null,
): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error("Supabase non configuré.");

  const allSteps = buildSyncSteps(state);
  const steps = allSteps.filter((step) => {
    if (!previousState) return true;
    const prevKey = step.key as keyof DatabaseState;
    // Sync incrémentale : n'upsert que les collections réellement modifiées
    return (
      JSON.stringify(previousState[prevKey]) !== JSON.stringify(state[prevKey])
    );
  });
  for (const step of steps) {
    if (step.rows.length === 0) continue;
    const { error } = await sb
      .from(step.table)
      .upsert(step.rows, { onConflict: "id" });
    if (error) {
      const hint =
        step.table === "cash_movements"
          ? " Appliquez la migration 008 (supabase/migrations/008_courier_cash_register.sql)."
          : step.table === "cash_variance_cases"
            ? " Appliquez la migration 012 (supabase/migrations/012_cash_variance_cases.sql)."
          : step.table === "receipts"
            ? " Appliquez la migration 011 (supabase/migrations/011_receipts.sql)."
          : step.table === "cash_closings" || step.table === "bank_deposits"
            ? " Appliquez la migration 009 (supabase/migrations/009_cash_closings_deposits.sql)."
            : "";
      throw new Error(
        `Erreur synchronisation table ${step.table} : ${error.message}.${hint}`,
      );
    }
  }
  // Synchronisation optionnelle des tables normalisées (migration 003)
  const brandsChanged =
    !previousState ||
    JSON.stringify(previousState.brands) !== JSON.stringify(state.brands);
  if (Array.isArray(state.brands) && state.brands.length > 0 && brandsChanged) {
    const brandRows = state.brands.map((b) => ({
      id: b.id,
      name: b.name,
      slug: b.slug,
      description: b.description,
      country: b.country,
      is_active: b.isActive,
      created_at: b.createdAt,
      updated_at: b.updatedAt,
    }));
    const { error: brandErr } = await sb
      .from("brands")
      .upsert(brandRows, { onConflict: "id" });
    if (!brandErr) {
      const variantRows = state.products.flatMap((p) =>
        (p.variants || []).map((v) => ({
          id: v.id,
          product_id: p.id,
          label: v.label,
          sku_suffix: v.skuSuffix || "STD",
          color: v.color || null,
          size: v.size || null,
          barcode: v.barcode || "",
          price_delta_xof: Math.round(v.priceDeltaXof || 0),
          is_active: v.isActive ?? true,
        })),
      );
      if (variantRows.length > 0) {
        await sb
          .from("product_variants")
          .upsert(variantRows, { onConflict: "id" });
      }
    }
  }
}

export async function loadStateFromSupabase(): Promise<DatabaseState | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;

  const [
    catRes,
    supRes,
    prodRes,
    offRes,
    ievRes,
    zoneRes,
    couRes,
    ordRes,
    subRes,
    payRes,
    cashRes,
    closingRes,
    depositRes,
    receiptRes,
    varianceRes,
    settRes,
    expRes,
    ledRes,
    comRes,
    audRes,
    setRes,
  ] = await Promise.all([
    sb.from("categories").select("*"),
    sb.from("suppliers").select("*"),
    sb.from("products").select("*"),
    sb.from("supplier_products").select("*"),
    sb
      .from("inventory_events")
      .select("*")
      .order("created_at", { ascending: false }),
    sb.from("delivery_zones").select("*"),
    sb.from("couriers").select("*"),
    sb.from("orders").select("*").order("created_at", { ascending: false }),
    sb
      .from("supplier_orders")
      .select("*")
      .order("created_at", { ascending: false }),
    sb.from("payments").select("*").order("created_at", { ascending: false }),
    // Table ajoutée par la migration 008 : son absence (schéma antérieur) ne
    // doit pas empêcher le chargement du reste de la base.
    sb
      .from("cash_movements")
      .select("*")
      .order("occurred_at", { ascending: false })
      .then((r) => (r.error ? { data: [], error: r.error } : r)),
    // Tables ajoutées par la migration 009 (tolérées absentes).
    sb
      .from("cash_closings")
      .select("*")
      .order("business_date", { ascending: false })
      .then((r) => (r.error ? { data: [], error: r.error } : r)),
    sb
      .from("bank_deposits")
      .select("*")
      .order("business_date", { ascending: false })
      .then((r) => (r.error ? { data: [], error: r.error } : r)),
    sb
      .from("receipts")
      .select("*")
      .order("sequence", { ascending: true })
      .then((r) => (r.error ? { data: [], error: r.error } : r)),
    sb
      .from("cash_variance_cases")
      .select("*")
      .order("detected_at", { ascending: false })
      .then((r) => (r.error ? { data: [], error: r.error } : r)),
    sb
      .from("supplier_settlements")
      .select("*")
      .order("created_at", { ascending: false }),
    sb.from("expenses").select("*").order("created_at", { ascending: false }),
    sb
      .from("financial_ledger")
      .select("*")
      .order("created_at", { ascending: false }),
    sb
      .from("communication_logs")
      .select("*")
      .order("created_at", { ascending: false }),
    sb.from("audit_logs").select("*").order("created_at", { ascending: false }),
    sb.from("app_settings").select("*").eq("id", "global").maybeSingle(),
  ]);

  if (
    catRes.error ||
    supRes.error ||
    prodRes.error ||
    offRes.error ||
    ordRes.error ||
    !setRes.data
  ) {
    return null;
  }
  if ((catRes.data || []).length === 0 && (supRes.data || []).length === 0) {
    return null;
  }

  return {
    categories: (catRes.data || []).map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description,
      defaultMarginPct: c.default_margin_pct,
      stockValidityHours: c.stock_validity_hours,
      requiresComplianceCheck: c.requires_compliance_check,
      isActive: c.is_active,
      parentId: c.parent_id,
      createdAt: c.created_at,
    })),
    suppliers: (supRes.data || []).map((s) => ({
      id: s.id,
      code: s.code,
      businessName: s.business_name,
      managerName: s.manager_name,
      phonePrimary: s.phone_primary,
      phoneSecondary: s.phone_secondary,
      whatsappNumber: s.whatsapp_number,
      address: s.address,
      commune: s.commune,
      zone: s.zone,
      operatingMode: s.operating_mode,
      status: s.status,
      categoryIds: s.category_ids || [],
      businessHours: s.business_hours,
      preparationDelayHours: s.preparation_delay_hours,
      paymentMethods: s.payment_methods || [],
      paymentAccountRef: s.payment_account_ref,
      commercialTerms: s.commercial_terms,
      hasContract: s.has_contract,
      notes: s.notes || [],
      stockValidityHours: s.stock_validity_hours,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
    })),
    products: (prodRes.data || []).map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      slug: p.slug,
      description: p.description,
      categoryId: p.category_id,
      brand: p.brand,
      barcode: p.barcode,
      condition: p.condition,
      specifications: p.specifications || {},
      variants: p.variants || [],
      publicPriceXof: p.public_price_xof,
      compareAtPriceXof: p.compare_at_price_xof,
      publicationStatus: p.publication_status,
      featured: p.featured,
      imageUrl: p.image_url,
      imageAuthorized: p.image_authorized,
      imageSource: p.image_source,
      cosmeticCompliance: p.cosmetic_compliance,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    })),
    offers: (offRes.data || []).map((o) => ({
      id: o.id,
      supplierId: o.supplier_id,
      productId: o.product_id,
      supplierReference: o.supplier_reference,
      purchasePriceXof: o.purchase_price_xof,
      suggestedRetailPriceXof: o.suggested_retail_price_xof,
      declaredQty: o.declared_qty,
      verifiedQty: o.verified_qty,
      reservedQty: o.reserved_qty,
      stockStatus: o.stock_status,
      preparationDelayHours: o.preparation_delay_hours,
      deliveryCoverage: o.delivery_coverage || [],
      priority: o.priority,
      isActive: o.is_active,
      lastStockCheckAt: o.last_stock_check_at,
      lastStockCheckSource: o.last_stock_check_source,
      lastUpdatedBy: o.last_updated_by,
      variantNotes: o.variant_notes,
      createdAt: o.created_at,
      updatedAt: o.updated_at,
    })),
    inventoryEvents: (ievRes.data || []).map((e) => ({
      id: e.id,
      offerId: e.offer_id,
      supplierId: e.supplier_id,
      productId: e.product_id,
      type: e.type,
      previousDeclaredQty: e.previous_declared_qty,
      newDeclaredQty: e.new_declared_qty,
      previousVerifiedQty: e.previous_verified_qty,
      newVerifiedQty: e.new_verified_qty,
      previousReservedQty: e.previous_reserved_qty,
      newReservedQty: e.new_reserved_qty,
      source: e.source,
      actor: e.actor,
      note: e.note,
      createdAt: e.created_at,
    })),
    deliveryZones: (zoneRes.data || []).map((z) => ({
      id: z.id,
      commune: z.commune,
      zoneLabel: z.zone_label,
      customerFeeXof: z.customer_fee_xof,
      courierCostXof: z.courier_cost_xof,
      estimatedDelayHours: z.estimated_delay_hours,
      isActive: z.is_active,
    })),
    couriers: (couRes.data || []).map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      vehicle: c.vehicle,
      communes: c.communes || [],
      isActive: c.is_active,
      notes: c.notes,
      cashLimitXof:
        typeof c.cash_limit_xof === "number" ? c.cash_limit_xof : undefined,
      floatXof: typeof c.float_xof === "number" ? c.float_xof : undefined,
      suspendedAt: c.suspended_at ?? null,
      suspensionReason: c.suspension_reason ?? "",
      suspensionMode: c.suspension_mode ?? null,
    })),
    orders: (ordRes.data || []).map((o) => ({
      id: o.id,
      reference: o.reference,
      customerName: o.customer_name,
      customerPhone: o.customer_phone,
      commune: o.commune,
      addressLandmark: o.address_landmark,
      paymentMethod: o.payment_method,
      items: o.items || [],
      subtotalXof: o.subtotal_xof,
      deliveryFeeChargedXof: o.delivery_fee_charged_xof,
      discountXof: o.discount_xof,
      refundedXof: o.refunded_xof,
      totalCustomerXof: o.total_customer_xof,
      logisticsCostBorneXof: o.logistics_cost_borne_xof,
      overallStatus: o.overall_status,
      notes: o.notes,
      createdAt: o.created_at,
      updatedAt: o.updated_at,
    })),
    subOrders: (subRes.data || []).map((s) => ({
      id: s.id,
      reference: s.reference,
      orderId: s.order_id,
      orderItemId: s.order_item_id,
      productId: s.product_id,
      productNameSnapshot: s.product_name_snapshot,
      variantLabel: s.variant_label,
      quantity: s.quantity,
      unitPublicPriceXof: s.unit_public_price_xof,
      assignedSupplierId: s.assigned_supplier_id,
      assignedOfferId: s.assigned_offer_id,
      attributionModeUsed: s.attribution_mode_used,
      attributionScore: s.attribution_score,
      attributionReason: s.attribution_reason,
      unitPurchasePriceSnapshotXof: s.unit_purchase_price_snapshot_xof,
      supplierTotalCostXof: s.supplier_total_cost_xof,
      stockReserved: s.stock_reserved,
      status: s.status,
      rejectionReason: s.rejection_reason,
      rejectedSupplierIds: s.rejected_supplier_ids || [],
      courierId: s.courier_id,
      pickupFeeAllocatedXof: s.pickup_fee_allocated_xof,
      deliveryConfirmationCode: s.delivery_confirmation_code,
      deliveredAt: s.delivered_at,
      settlementId: s.settlement_id,
      whatsappLastSentAt: s.whatsapp_last_sent_at,
      history: s.history || [],
      createdAt: s.created_at,
      updatedAt: s.updated_at,
    })),
    cashClosings: (closingRes.data || []).map((c) => ({
      id: c.id,
      reference: c.reference,
      courierId: c.courier_id,
      courierName: c.courier_name,
      businessDate: String(c.business_date).slice(0, 10),
      status: c.status,
      expectedXof: c.expected_xof,
      countedXof: c.counted_xof,
      varianceXof: c.variance_xof,
      varianceReason: c.variance_reason || "",
      collectedOnDateXof: c.collected_on_date_xof || 0,
      movementIds: c.movement_ids || [],
      preparedBy: c.prepared_by,
      preparedAt: c.prepared_at,
      submittedBy: c.submitted_by ?? null,
      submittedAt: c.submitted_at ?? null,
      validatedBy: c.validated_by ?? null,
      validatedAt: c.validated_at ?? null,
      approvedBy: c.approved_by ?? null,
      approvedAt: c.approved_at ?? null,
      signedSlipUrl: c.signed_slip_url ?? null,
      bankDepositId: c.bank_deposit_id ?? null,
      note: c.note || "",
      lockedAt: c.locked_at ?? null,
      createdAt: c.created_at,
    })),
    varianceCases: (varianceRes.data || []).map((v) => ({
      id: v.id,
      reference: v.reference,
      courierId: v.courier_id,
      courierName: v.courier_name,
      closingId: v.closing_id ?? null,
      closingReference: v.closing_reference ?? null,
      movementId: v.movement_id ?? null,
      businessDate: String(v.business_date).slice(0, 10),
      amountXof: v.amount_xof,
      status: v.status,
      detectedBy: v.detected_by,
      detectedAt: v.detected_at,
      dueAt: v.due_at,
      explanation: v.explanation || "",
      explainedBy: v.explained_by ?? null,
      explainedAt: v.explained_at ?? null,
      decision: v.decision ?? null,
      decisionXof: v.decision_xof ?? 0,
      decidedBy: v.decided_by ?? null,
      decidedAt: v.decided_at ?? null,
      decisionNote: v.decision_note || "",
      ledgerReference: v.ledger_reference ?? null,
      deductionPending: Boolean(v.deduction_pending),
      deductionSettledAt: v.deduction_settled_at ?? null,
    })),
    receipts: (receiptRes.data || []).map((r) => ({
      id: r.id,
      number: r.number,
      sequence: r.sequence,
      orderId: r.order_id,
      orderReference: r.order_reference,
      paymentId: r.payment_id ?? null,
      courierId: r.courier_id ?? null,
      receivedBy: r.received_by,
      customerName: r.customer_name,
      customerPhone: r.customer_phone || "",
      commune: r.commune || "",
      lines: r.lines || [],
      subtotalXof: r.subtotal_xof,
      deliveryFeeXof: r.delivery_fee_xof,
      discountXof: r.discount_xof,
      totalXof: r.total_xof,
      amountPaidXof: r.amount_paid_xof,
      changeGivenXof: r.change_given_xof,
      paymentMethod: r.payment_method,
      issuedAt: r.issued_at,
      issuedBy: r.issued_by,
      status: r.status,
      voidedAt: r.voided_at ?? null,
      voidReason: r.void_reason || "",
      verificationCode: r.verification_code,
      hash: r.hash,
      previousHash: r.previous_hash,
    })),
    bankDeposits: (depositRes.data || []).map((d) => ({
      id: d.id,
      reference: d.reference,
      businessDate: String(d.business_date).slice(0, 10),
      amountXof: d.amount_xof,
      bankAccount: d.bank_account,
      slipReference: d.slip_reference,
      closingIds: d.closing_ids || [],
      depositedBy: d.deposited_by,
      depositedAt: d.deposited_at,
      note: d.note || "",
      createdAt: d.created_at,
    })),
    cashMovements: (cashRes.data || []).map((m) => ({
      id: m.id,
      courierId: m.courier_id,
      type: m.type,
      amountXof: m.amount_xof,
      paymentId: m.payment_id ?? null,
      orderReference: m.order_reference ?? null,
      reference: m.reference,
      note: m.note || "",
      actor: m.actor,
      occurredAt: m.occurred_at,
      createdAt: m.created_at ?? m.occurred_at,
    })),
    payments: (payRes.data || []).map((p) => ({
      id: p.id,
      orderId: p.order_id,
      orderReference: p.order_reference,
      method: p.method,
      expectedAmountXof: p.expected_amount_xof,
      collectedAmountXof: p.collected_amount_xof,
      paymentFeeXof: p.payment_fee_xof,
      varianceXof: p.variance_xof,
      receivedBy: p.received_by ?? null,
      courierId: p.courier_id ?? null,
      reference: p.reference,
      status: p.status,
      collectedAt: p.collected_at,
      remittedAt: p.remitted_at,
      verifiedBy: p.verified_by,
      note: p.note,
      createdAt: p.created_at,
    })),
    settlements: (settRes.data || []).map((st) => ({
      id: st.id,
      reference: st.reference,
      supplierId: st.supplier_id,
      subOrderIds: st.sub_order_ids || [],
      amountXof: st.amount_xof,
      paymentMethod: st.payment_method,
      paymentReference: st.payment_reference,
      status: st.status,
      preparedBy: st.prepared_by,
      approvedBy: st.approved_by,
      note: st.note,
      createdAt: st.created_at,
      paidAt: st.paid_at,
    })),
    expenses: (expRes.data || []).map((ex) => ({
      id: ex.id,
      category: ex.category,
      label: ex.label,
      amountXof: ex.amount_xof,
      orderId: ex.order_id,
      reference: ex.reference,
      recordedBy: ex.recorded_by,
      createdAt: ex.created_at,
    })),
    ledger: (ledRes.data || []).map((l) => ({
      id: l.id,
      direction: l.direction,
      entryType: l.entry_type,
      amountXof: l.amount_xof,
      reference: l.reference,
      orderId: l.order_id,
      supplierId: l.supplier_id,
      description: l.description,
      actor: l.actor,
      createdAt: l.created_at,
    })),
    communications: (comRes.data || []).map((cm) => ({
      id: cm.id,
      supplierId: cm.supplier_id,
      subOrderId: cm.sub_order_id,
      channel: cm.channel,
      templateType: cm.template_type,
      message: cm.message,
      supplierReply: cm.supplier_reply,
      replyCode: cm.reply_code,
      actor: cm.actor,
      createdAt: cm.created_at,
    })),
    auditLogs: (audRes.data || []).map((a) => ({
      id: a.id,
      actor: a.actor,
      role: a.role,
      action: a.action,
      entityType: a.entity_type,
      entityId: a.entity_id,
      summary: a.summary,
      beforeValue: a.before_value,
      afterValue: a.after_value,
      createdAt: a.created_at,
    })),
    brands: [],
    settings: setRes.data.config,
  };
}
