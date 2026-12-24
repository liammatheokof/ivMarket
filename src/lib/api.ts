import type {
  AttributionCandidate,
  BankDeposit,
  Brand,
  CashClosing,
  CashVarianceCase,
  Receipt,
  CashRegisterOverview,
  DashboardMetrics,
  DatabaseState,
  DeliveryFailureReason,
  DuplicateMatch,
  PaymentMethod,
  Product,
  ProductVariant,
  ReconciliationProvider,
  ReconciliationRecord,
  RefundRecord,
  RoleCode,
  StaffUserAccount,
  Supplier,
  SupplierOffer,
  SupplierSubOrder,
} from '../../shared/types.ts';

export interface AuthUser {
  userId: string;
  email: string;
  displayName: string;
  role: RoleCode;
  effectiveRole: RoleCode;
  supplierId?: string | null;
  courierId?: string | null;
  authSource: 'supabase' | 'local_admin';
}

export interface SupplierPortalOverview {
  supplier: {
    id: string;
    code: string;
    businessName: string;
    managerName: string;
    commune: string;
    address: string;
    status: string;
    operatingMode: string;
  };
  kpis: {
    activeOffersCount: number;
    pendingConfirmationCount: number;
    toPrepareCount: number;
    dueBalanceXof: number;
    paidTotalXof: number;
  };
  offers: Array<{
    id: string;
    productId: string;
    productName: string;
    productSku: string;
    productBrand: string;
    productImageUrl: string | null;
    supplierReference: string;
    purchasePriceXof: number;
    declaredQty: number;
    verifiedQty: number;
    reservedQty: number;
    availableToSell: number;
    stockStatus: 'AVAILABLE' | 'LOW_STOCK' | 'TO_CONFIRM' | 'OUT_OF_STOCK' | 'RESERVED' | 'PAUSED';
    isStale: boolean;
    preparationDelayHours: number;
    isActive: boolean;
    lastStockCheckAt: string;
    updatedAt: string;
  }>;
  subOrders: Array<{
    id: string;
    reference: string;
    productNameSnapshot: string;
    variantLabel: string;
    quantity: number;
    unitPurchasePriceSnapshotXof: number | null;
    supplierTotalCostXof: number;
    stockReserved: boolean;
    status: string;
    rejectionReason: string | null;
    customerDisplay: string;
    customerPhoneMasked: string;
    destinationCommune: string;
    courierName: string | null;
    courierPhone: string | null;
    settlementId: string | null;
    deliveredAt: string | null;
    returnSummary?: {
      condition: string;
      reason: string;
      restockOffer: boolean;
      receivedAt: string | null;
      rejectedAt: string | null;
    } | null;
    disputeSummary?: {
      category: string;
      reason: string;
      resolution: string | null;
      resolvedAt: string | null;
    } | null;
    createdAt: string;
    updatedAt: string;
  }>;
  settlements: Array<{
    id: string;
    reference: string;
    amountXof: number;
    paymentMethod: PaymentMethod;
    paymentReference: string;
    status: 'PENDING_APPROVAL' | 'PAID';
    subOrderCount: number;
    createdAt: string;
    paidAt: string | null;
  }>;
}

export interface CourierPortalOverview {
  courier: {
    id: string;
    name: string;
    phone: string;
    vehicle: string;
    communes: string[];
  };
  kpis: {
    toPickupCount: number;
    inTransitCount: number;
    deliveredTodayCount: number;
    codToCollectCount: number;
  };
  /** Caisse du livreur connecté (C1/C2) — espèces qu'il détient. */
  cash: {
    balanceXof: number;
    cashLimitXof: number;
    floatXof: number;
    cashInHandsXof: number;
    capacityXof: number;
    isSuspended: boolean;
    suspensionReason: string;
    overLimitXof: number;
    isOverLimit: boolean;
    heldHours: number | null;
    heldPaymentsCount: number;
    remittances: Array<{
      id: string;
      type: 'COLLECT' | 'REMIT' | 'ADJUST';
      amountXof: number;
      reference: string;
      occurredAt: string;
    }>;
  } | null;
  /** Reçus émis par ce livreur (C4). */
  receipts: Array<{
    number: string;
    orderReference: string;
    customerName: string;
    amountPaidXof: number;
    changeGivenXof: number;
    issuedAt: string;
    status: 'ISSUED' | 'VOID';
    verificationCode: string;
    printUrl: string;
  }>;
  deliveries: Array<{
    id: string;
    reference: string;
    orderReference: string;
    productNameSnapshot: string;
    variantLabel: string;
    quantity: number;
    status: string;
    pickup: {
      businessName: string;
      phone: string;
      commune: string;
      address: string;
    } | null;
    delivery: {
      customerName: string;
      customerPhone: string;
      commune: string;
      addressLandmark: string;
      paymentMethod: PaymentMethod;
      /** Espèces à encaisser lors de CETTE livraison. */
      codAmountToCollectXof: number;
      /** Reste dû sur la commande complète. */
      orderCashRemainingXof: number;
      cashDueOnThisDelivery: boolean;
    } | null;
    deliveryAttempts: number;
    returnPickupNeeded?: boolean;
    lastFailure: {
      id: string;
      reason: DeliveryFailureReason;
      note: string;
      rescheduledFor: string | null;
      createdAt: string;
    } | null;
    disputeSummary?: {
      category: string;
      reason: string;
      resolvedAt: string | null;
    } | null;
    proofOfDelivery: {
      recipientName: string;
      photoUrl: string | null;
      capturedAt: string;
    } | null;
    deliveredAt: string | null;
    updatedAt: string;
  }>;
}

export interface AuthStatus {
  supabaseConfigured: boolean;
  supabaseAuthReady: boolean;
  localAdminConfigured: boolean;
  envPasscodeActive: boolean;
  localAdminEmailHint: string | null;
  needsInitialSetup: boolean;
}

export interface EnrichedSupplier extends Supplier {
  reliability: {
    rate: number;
    total: number;
    confirmed: number;
    rejected: number;
    delivered: number;
  };
  offerCount: number;
  dueBalanceXof: number;
  paidTotalXof: number;
}

export interface EnrichedOffer extends SupplierOffer {
  availableToSell: number;
  isStale: boolean;
}

export interface BootstrapPayload extends Omit<DatabaseState, 'suppliers' | 'offers'> {
  brands: Brand[];
  refunds: RefundRecord[];
  reconciliations: ReconciliationRecord[];
  environment?: 'production' | 'demo';
  suppliers: EnrichedSupplier[];
  offers: EnrichedOffer[];
  metrics: DashboardMetrics;
  /** Caisse livreur temps réel (calculée côté serveur, chantier C1). */
  cashRegister?: CashRegisterOverview;
  currentUser?: AuthUser;
}

// Token maintenu uniquement en mémoire JS (jamais stocké en localStorage/sessionStorage)
let activeBearerToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setApiToken(token: string | null) {
  activeBearerToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorizedHandler = handler;
}

function authHeaders(extra?: HeadersInit): HeadersInit {
  const base: Record<string, string> = { 'Content-Type': 'application/json' };
  if (activeBearerToken) {
    base.Authorization = `Bearer ${activeBearerToken}`;
  }
  return { ...base, ...(extra as Record<string, string> | undefined) };
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: authHeaders(options?.headers),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (res.status === 401 && onUnauthorizedHandler && !url.startsWith('/api/v1/auth/')) {
    onUnauthorizedHandler();
  }
  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Erreur réseau (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

async function requestText(url: string, options?: RequestInit): Promise<string> {
  const res = await fetch(url, { ...options, headers: authHeaders(options?.headers) });
  const text = await res.text();
  if (res.status === 401 && onUnauthorizedHandler) onUnauthorizedHandler();
  if (!res.ok) {
    let message = `Erreur réseau (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      /* réponse non JSON */
    }
    throw new Error(message);
  }
  return text;
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/v1/auth/status'),
  authMe: () => request<{ authenticated: boolean; user: AuthUser }>('/api/v1/auth/me'),
  authSetupAdmin: (payload: { email: string; displayName: string; password: string }) =>
    request<{ token: string; user: AuthUser }>('/api/v1/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  authLogin: (payload: { email: string; password: string }) =>
    request<{ token: string; user: AuthUser }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  authLogout: () => request<{ ok: boolean }>('/api/v1/auth/logout', { method: 'POST' }),

  bootstrap: () => request<BootstrapPayload>('/api/v1/bootstrap'),
  dashboard: (period: string, start?: string, end?: string) => {
    const qs = new URLSearchParams({ period });
    if (start) qs.set('start', start);
    if (end) qs.set('end', end);
    return request<DashboardMetrics>(`/api/v1/dashboard?${qs.toString()}`);
  },
  sweepStaleStock: () => request<{ expiredCount: number }>('/api/v1/inventory/sweep-stale', { method: 'POST' }),
  resetDemo: () => request<{ ok: boolean }>('/api/v1/demo/reset', { method: 'POST' }),

  createSupplier: (payload: Record<string, unknown>) =>
    request<Supplier>('/api/v1/suppliers', { method: 'POST', body: JSON.stringify(payload) }),
  updateSupplier: (id: string, payload: Record<string, unknown>) =>
    request<Supplier>(`/api/v1/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  addSupplierNote: (id: string, payload: { content: string; channel: string }) =>
    request(`/api/v1/suppliers/${id}/notes`, { method: 'POST', body: JSON.stringify(payload) }),

  createCategory: (payload: Record<string, unknown>) =>
    request('/api/v1/categories', { method: 'POST', body: JSON.stringify(payload) }),
  updateCategory: (id: string, payload: Record<string, unknown>) =>
    request(`/api/v1/categories/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  createBrand: (payload: { name: string; description?: string; country?: string }) =>
    request<Brand>('/api/v1/brands', { method: 'POST', body: JSON.stringify(payload) }),
  updateBrand: (id: string, payload: { name?: string; description?: string; country?: string; isActive?: boolean }) =>
    request<Brand>(`/api/v1/brands/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  checkDuplicates: (payload: Record<string, unknown>) =>
    request<{ matches: DuplicateMatch[] }>('/api/v1/catalog/check-duplicates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createProduct: (payload: Record<string, unknown>) =>
    request('/api/v1/products', { method: 'POST', body: JSON.stringify(payload) }),
  updateProduct: (id: string, payload: Record<string, unknown>) =>
    request(`/api/v1/products/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  uploadProductImage: (id: string, payload: { dataUrl: string; imageAuthorized: boolean; imageSource: string }) =>
    request<{
      product: Product;
      imageUrl: string;
      storageProvider: 'supabase' | 'local';
      mimeType: string;
      sizeBytes: number;
    }>(`/api/v1/products/${encodeURIComponent(id)}/image`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addVariant: (productId: string, payload: Omit<ProductVariant, 'id'>) =>
    request<ProductVariant>(`/api/v1/products/${encodeURIComponent(productId)}/variants`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateVariant: (productId: string, variantId: string, payload: Partial<Omit<ProductVariant, 'id' | 'skuSuffix'>>) =>
    request<ProductVariant>(`/api/v1/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteVariant: (productId: string, variantId: string) =>
    request<{ ok: boolean }>(`/api/v1/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`, {
      method: 'DELETE',
    }),
  bulkUpdateProducts: (payload: Record<string, unknown>) =>
    request<{ updatedCount: number; skipped: Array<{ productId: string; reason: string }> }>('/api/v1/products/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  bulkUpdateOffers: (payload: Record<string, unknown>) =>
    request<{ updatedCount: number }>('/api/v1/offers/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importCatalog: (payload: { mode: 'UPSERT_PRODUCTS_AND_OFFERS' | 'UPDATE_STOCK_ONLY'; rows: Array<Record<string, unknown>> }) =>
    request<{
      productsCreated: number;
      productsUpdated: number;
      offersCreated: number;
      offersUpdated: number;
      errors: string[];
    }>('/api/v1/catalog/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  attachOffer: (payload: Record<string, unknown>) =>
    request('/api/v1/offers', { method: 'POST', body: JSON.stringify(payload) }),
  checkStock: (offerId: string, payload: Record<string, unknown>) =>
    request(`/api/v1/offers/${offerId}/check-stock`, { method: 'POST', body: JSON.stringify(payload) }),

  createOrder: (payload: Record<string, unknown>) =>
    request('/api/v1/orders', { method: 'POST', body: JSON.stringify(payload) }),
  getCandidates: (subOrderId: string) =>
    request<{ candidates: AttributionCandidate[] }>(`/api/v1/suborders/${subOrderId}/candidates`),
  assignSubOrder: (subOrderId: string, payload: { offerId: string; mode: string; reason?: string }) =>
    request(`/api/v1/suborders/${subOrderId}/assign`, { method: 'POST', body: JSON.stringify(payload) }),
  transitionSubOrder: (subOrderId: string, payload: Record<string, unknown>) =>
    request(`/api/v1/suborders/${subOrderId}/transition`, { method: 'POST', body: JSON.stringify(payload) }),
  logDeliveryFailure: (
    subOrderId: string,
    payload: {
      reason: DeliveryFailureReason;
      note?: string;
      rescheduledFor?: string | null;
      feeXof?: number;
      markDisputed?: boolean;
    }
  ) =>
    request<SupplierSubOrder>(`/api/v1/suborders/${encodeURIComponent(subOrderId)}/delivery-failure`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitProofOfDelivery: (
    subOrderId: string,
    payload: {
      recipientName: string;
      confirmationCode: string;
      courierId?: string | null;
      note?: string;
      photoDataUrl?: string | null;
      markDelivered?: boolean;
    }
  ) =>
    request<{ subOrder: SupplierSubOrder; storageProvider: 'supabase' | 'local' | null }>(
      `/api/v1/suborders/${encodeURIComponent(subOrderId)}/proof-of-delivery`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  submitSubOrderReturn: (
    subOrderId: string,
    payload: {
      action: 'REQUEST_RETURN' | 'CONFIRM_RETURNED' | 'REJECT_RETURN' | 'OPEN_DISPUTE' | 'RESOLVE_DISPUTE';
      reason: string;
      condition?: 'SEALED' | 'OPENED' | 'DAMAGED' | 'WRONG_ITEM';
      disputeCategory?: 'DELIVERY_FAILURE' | 'DAMAGED_PRODUCT' | 'WRONG_ITEM' | 'MISSING_ITEM' | 'COD_ISSUE' | 'OTHER';
      restockOffer?: boolean;
      returnFeeXof?: number;
      photoDataUrl?: string | null;
      resolutionStatus?: 'DELIVERED' | 'RETURNED' | 'CANCELLED' | 'COMPLETED';
    }
  ) =>
    request<SupplierSubOrder>(`/api/v1/suborders/${encodeURIComponent(subOrderId)}/return`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  previewWhatsApp: (payload: { supplierId: string; subOrderId?: string | null; templateType: string }) =>
    request<{ message: string; waUrl: string; phone: string }>('/api/v1/communications/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logCommunication: (payload: Record<string, unknown>) =>
    request('/api/v1/communications/log', { method: 'POST', body: JSON.stringify(payload) }),

  createCourier: (payload: Record<string, unknown>) =>
    request('/api/v1/couriers', { method: 'POST', body: JSON.stringify(payload) }),
  updateZone: (id: string, payload: Record<string, unknown>) =>
    request(`/api/v1/zones/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),

  collectPayment: (id: string, payload: Record<string, unknown>) =>
    request(`/api/v1/payments/${id}/collect`, { method: 'POST', body: JSON.stringify(payload) }),
  cashOverview: (staleAfterHours?: number) =>
    request(
      `/api/v1/cash/overview${staleAfterHours ? `?staleAfterHours=${staleAfterHours}` : ''}`
    ),
  cashMovements: (courierId?: string, limit = 100) =>
    request(
      `/api/v1/cash/movements?limit=${limit}${courierId ? `&courierId=${encodeURIComponent(courierId)}` : ''}`
    ),
  createRemittance: (payload: Record<string, unknown>) =>
    request('/api/v1/cash/remittances', { method: 'POST', body: JSON.stringify(payload) }),
  createCashAdjustment: (payload: Record<string, unknown>) =>
    request('/api/v1/cash/adjustments', { method: 'POST', body: JSON.stringify(payload) }),
  suspendCourier: (id: string, reason: string) =>
    request<{ id: string; suspendedAt: string; suspensionReason: string }>(
      `/api/v1/couriers/${id}/suspend`,
      { method: 'POST', body: JSON.stringify({ reason }) }
    ),
  resumeCourier: (id: string, note = '') =>
    request<{ id: string; suspendedAt: null }>(`/api/v1/couriers/${id}/resume`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),
  updateCourierCashLimit: (id: string, cashLimitXof: number, floatXof?: number) =>
    request(`/api/v1/couriers/${id}/cash-limit`, {
      method: 'PATCH',
      body: JSON.stringify({ cashLimitXof, ...(floatXof !== undefined ? { floatXof } : {}) }),
    }),
  receipts: (params: { date?: string; courierId?: string; search?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.date) qs.set('date', params.date);
    if (params.courierId) qs.set('courierId', params.courierId);
    if (params.search) qs.set('search', params.search);
    const query = qs.toString();
    return request<{
      count: number;
      totals: { issued: number; voided: number; amountXof: number };
      receipts: Array<Receipt & { verifyUrl: string; printUrl: string }>;
    }>(`/api/v1/receipts${query ? `?${query}` : ''}`);
  },
  receipt: (number: string) =>
    request<{
      receipt: Receipt | null;
      valid: boolean;
      hashIntact: boolean;
      chainLinked: boolean;
      chainValid: boolean;
      reason: string;
    }>(`/api/v1/receipts/${encodeURIComponent(number)}`),
  voidReceipt: (number: string, reason: string) =>
    request<Receipt>(`/api/v1/receipts/${encodeURIComponent(number)}/void`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  varianceCases: (params: { status?: string; courierId?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.courierId) qs.set('courierId', params.courierId);
    const query = qs.toString();
    return request<{
      count: number;
      kpis: {
        total: number;
        openCount: number;
        explainedCount: number;
        resolvedCount: number;
        overdueCount: number;
        varianceXof: number;
        shortageXof: number;
        overageXof: number;
        writtenOffXof: number;
        recoveredXof: number;
        pendingDeductionsXof: number;
        byCourier: Array<{
          courierId: string;
          courierName: string;
          cases: number;
          varianceXof: number;
          varianceRatePct: number;
          pendingDeductionsXof: number;
        }>;
        overdue: Array<{ reference: string; courierName: string; amountXof: number; dueAt: string }>;
      };
      cases: Array<CashVarianceCase & { overdue: boolean; daysLeft: number }>;
    }>(`/api/v1/cash/variance-cases${query ? `?${query}` : ''}`);
  },
  explainVarianceCase: (id: string, explanation: string) =>
    request<CashVarianceCase>(`/api/v1/cash/variance-cases/${id}/explain`, {
      method: 'POST',
      body: JSON.stringify({ explanation }),
    }),
  decideVarianceCase: (
    id: string,
    payload: { decision: 'DEDUCTION' | 'REFUND' | 'WRITE_OFF'; amountXof?: number; note: string }
  ) =>
    request<{ varianceCase: CashVarianceCase }>(`/api/v1/cash/variance-cases/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  settleVarianceDeduction: (id: string, note = '') =>
    request<CashVarianceCase>(`/api/v1/cash/variance-cases/${id}/settle`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),
  cashClosings: (date?: string, courierId?: string) => {
    const qs = new URLSearchParams();
    if (date) qs.set('date', date);
    if (courierId) qs.set('courierId', courierId);
    const query = qs.toString();
    return request<{
      date: string | null;
      count: number;
      closings: CashClosing[];
      totals: { expectedXof: number; countedXof: number; varianceXof: number };
    }>(`/api/v1/cash/closings${query ? `?${query}` : ''}`);
  },
  prepareCashClosing: (payload: Record<string, unknown>) =>
    request<CashClosing>('/api/v1/cash/closings', { method: 'POST', body: JSON.stringify(payload) }),
  submitCashClosing: (id: string, payload: Record<string, unknown> = {}) =>
    request<CashClosing>(`/api/v1/cash/closings/${id}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  validateCashClosing: (id: string, payload: Record<string, unknown> = {}) =>
    request<{
      closing: CashClosing;
      adjustmentMovement: { amountXof: number } | null;
      balanceAfterXof: number;
      needsSupervisor: boolean;
    }>(`/api/v1/cash/closings/${id}/validate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  approveCashClosing: (id: string, payload: Record<string, unknown> = {}) =>
    request<CashClosing>(`/api/v1/cash/closings/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createCashDeposit: (payload: Record<string, unknown>) =>
    request<BankDeposit>('/api/v1/cash/deposits', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  cashZReport: (date?: string) =>
    request<{
      businessDate: string;
      closings: CashClosing[];
      deposits: BankDeposit[];
      totals: {
        closingsCount: number;
        expectedXof: number;
        countedXof: number;
        varianceXof: number;
        depositedXof: number;
        pendingValidationCount: number;
        openCount: number;
      };
    }>(`/api/v1/cash/z-report${date ? `?date=${date}` : ''}`),
  cashZExportCsv: (date?: string) =>
    requestText(`/api/v1/cash/closings/export${date ? `?date=${date}` : ''}`),
  updateCashSettings: (staleAfterHours: number) =>
    request('/api/v1/cash/settings', {
      method: 'PATCH',
      body: JSON.stringify({ staleAfterHours }),
    }),
  createSettlement: (payload: Record<string, unknown>) =>
    request('/api/v1/settlements', { method: 'POST', body: JSON.stringify(payload) }),
  createExpense: (payload: Record<string, unknown>) =>
    request('/api/v1/expenses', { method: 'POST', body: JSON.stringify(payload) }),
  createRefund: (payload: {
    orderId: string;
    subOrderId?: string | null;
    amountXof: number;
    method: PaymentMethod;
    paymentReference: string;
    reason: string;
    markSubOrderRefunded?: boolean;
  }) =>
    request<RefundRecord & { supplierAdjustmentRequired?: boolean }>('/api/v1/refunds', { method: 'POST', body: JSON.stringify(payload) }),
  previewReconciliation: (payload: {
    provider: ReconciliationProvider;
    rows: Array<{
      statementRef: string;
      statementDate?: string;
      amountXof: number;
      orderReference?: string;
      note?: string;
    }>;
  }) =>
    request<{
      provider: ReconciliationProvider;
      summary: { total: number; matched: number; discrepancy: number; unmatched: number; duplicates: number };
      rows: Array<{
        statementRef: string;
        statementDate: string;
        amountXof: number;
        orderReference: string;
        note: string;
        alreadyReconciled: boolean;
        matchedPaymentId: string | null;
        matchedOrderReference: string | null;
        expectedAmountXof: number | null;
        varianceXof: number;
        status: 'MATCHED' | 'DISCREPANCY' | 'UNMATCHED';
        currentPaymentStatus: string | null;
      }>;
    }>('/api/v1/reconciliations/preview', { method: 'POST', body: JSON.stringify(payload) }),
  confirmReconciliation: (payload: {
    provider: ReconciliationProvider;
    rows: Array<{
      statementRef: string;
      statementDate?: string;
      amountXof: number;
      orderReference?: string;
      note?: string;
    }>;
  }) =>
    request<{ reconciledCount: number; skippedDuplicates: number; records: ReconciliationRecord[] }>(
      '/api/v1/reconciliations/confirm',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  downloadFinanceCsv: async () => {
    const res = await fetch('/api/v1/finance/export-csv', {
      headers: activeBearerToken ? { Authorization: `Bearer ${activeBearerToken}` } : undefined,
    });
    if (!res.ok) throw new Error(`Export refusé (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'babisource-grand-livre-fcfa.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  updateSettings: (payload: Record<string, unknown>) =>
    request('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(payload) }),

  listUsers: () =>
    request<{ users: StaffUserAccount[]; supabaseUsersLoaded: boolean }>('/api/v1/users'),
  createUser: (payload: {
    email: string;
    displayName: string;
    role: RoleCode;
    password: string;
    supplierId?: string | null;
    courierId?: string | null;
  }) =>
    request<StaffUserAccount>('/api/v1/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (
    id: string,
    payload: {
      displayName?: string;
      role?: RoleCode;
      supplierId?: string | null;
      courierId?: string | null;
      isActive?: boolean;
      password?: string;
    }
  ) =>
    request<StaffUserAccount>(`/api/v1/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  supplierPortalOverview: () => request<SupplierPortalOverview>('/api/v1/portals/supplier/overview'),
  supplierUpdateStock: (
    offerId: string,
    payload: { declaredQty: number; stockStatus?: 'AVAILABLE' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'PAUSED'; note?: string }
  ) =>
    request(`/api/v1/portals/supplier/offers/${encodeURIComponent(offerId)}/stock`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  supplierRespondSubOrder: (
    subOrderId: string,
    payload: { action: 'CONFIRM' | 'REJECT' | 'PREPARING' | 'READY_FOR_PICKUP'; note?: string }
  ) =>
    request(`/api/v1/portals/supplier/suborders/${encodeURIComponent(subOrderId)}/respond`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  courierPortalOverview: () => request<CourierPortalOverview>('/api/v1/portals/courier/overview'),
  courierUpdateStatus: (subOrderId: string, payload: { toStatus: 'PICKED_UP' | 'IN_TRANSIT'; note?: string }) =>
    request(`/api/v1/portals/courier/suborders/${encodeURIComponent(subOrderId)}/status`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  courierDeliverSubOrder: (
    subOrderId: string,
    payload: {
      recipientName: string;
      confirmationCode: string;
      note?: string;
      photoDataUrl?: string | null;
      cashReceivedXof?: number;
      changeGivenXof?: number;
      cashRefused?: boolean;
      refusalReason?: string;
    }
  ) =>
    request(`/api/v1/portals/courier/suborders/${encodeURIComponent(subOrderId)}/deliver`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  courierReportFailure: (
    subOrderId: string,
    payload: { reason: DeliveryFailureReason; note?: string; rescheduledFor?: string | null; markDisputed?: boolean }
  ) =>
    request(`/api/v1/portals/courier/suborders/${encodeURIComponent(subOrderId)}/failure`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  supabaseStatus: () =>
    request<{
      status: 'connected' | 'schema_missing' | 'not_configured' | 'error';
      url: string | null;
      usingServiceRole: boolean;
      bridgeActive: boolean;
      message: string;
      tablesFound: number;
      tablesExpected: number;
      rowCounts: Record<string, number>;
    }>('/api/v1/supabase/status'),
  supabaseSql: (file: '001' | '002' | '003' | '004' | '005' | '006' = '001') =>
    request<{ file: '001' | '002' | '003' | '004' | '005' | '006'; sql: string }>(`/api/v1/supabase/sql?file=${file}`),
  supabaseSync: (seedIfEmpty = false) =>
    request<{
      status: 'connected' | 'schema_missing' | 'not_configured' | 'error';
      bridgeActive: boolean;
      message: string;
      tablesFound: number;
      tablesExpected: number;
    }>('/api/v1/supabase/sync', { method: 'POST', body: JSON.stringify({ seedIfEmpty }) }),

  fetchProofBlob: async (photoUrl: string): Promise<Blob> => {
    const normalized = photoUrl.startsWith('/uploads/proofs/')
      ? `/api/v1/proofs/${photoUrl.slice('/uploads/proofs/'.length)}`
      : photoUrl;
    if (!normalized.startsWith('/api/v1/proofs/')) {
      throw new Error('URL de justificatif invalide.');
    }
    const headers: Record<string, string> = {};
    if (activeBearerToken) {
      headers.Authorization = `Bearer ${activeBearerToken}`;
    }
    const res = await fetch(normalized, { headers });
    if (res.status === 401 && onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
    if (!res.ok) {
      throw new Error(`Impossible de charger le justificatif (${res.status}).`);
    }
    return res.blob();
  },
};
