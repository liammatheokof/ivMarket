import type { MarketplaceCmsConfig, PaymentMethod } from '../../shared/types.ts';

export type PublicAvailability = 'IN_STOCK' | 'LOW_STOCK' | 'TO_CONFIRM' | 'OUT_OF_STOCK';

export interface StorefrontProduct {
  id: string;
  sku: string;
  name: string;
  slug: string;
  description: string;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  brand: string;
  condition: string;
  specifications: Record<string, string>;
  variants: Array<{ id: string; label: string; skuSuffix: string }>;
  publicPriceXof: number;
  compareAtPriceXof: number | null;
  featured: boolean;
  imageUrl: string | null;
  availability: PublicAvailability;
  estimatedDelayHours: number | null;
  ratingAverage: number | null;
  reviewCount: number;
  createdAt: string;
}

export interface StorefrontCategory {
  id: string;
  name: string;
  slug: string;
  description: string;
  productCount: number;
}

export interface StorefrontZone {
  id: string;
  commune: string;
  customerFeeXof: number;
  estimatedDelayLabel: string;
}

export interface StorefrontCatalogPayload {
  platform: {
    name: string;
    returnPolicyDays: number;
    multiSupplierShippingRule: 'PER_SUBORDER' | 'GROUPED_FLAT';
  };
  cms?: MarketplaceCmsConfig;
  categories: StorefrontCategory[];
  products: StorefrontProduct[];
  deliveryZones: StorefrontZone[];
  paymentMethods: PaymentMethod[];
}

export interface CartItem {
  productId: string;
  variantLabel: string;
  name: string;
  brand: string;
  unitPriceXof: number;
  imageUrl: string | null;
  quantity: number;
}

export type DeliverySlot = 'ASAP' | 'MORNING' | 'AFTERNOON' | 'EVENING';

export const DELIVERY_SLOT_OPTIONS: Array<{ value: DeliverySlot; label: string; detail: string }> = [
  { value: 'ASAP', label: 'Dès que possible', detail: 'Premier départ livreur après confirmation' },
  { value: 'MORNING', label: 'Matin (8h–12h)', detail: 'Idéal domicile ou bureau le matin' },
  { value: 'AFTERNOON', label: 'Après-midi (12h–17h)', detail: 'Livraison en journée' },
  { value: 'EVENING', label: 'Soir (17h–20h)', detail: 'Après les heures de bureau' },
];

export type QuoteLineStatus = 'OK' | 'PRICE_CHANGED' | 'OUT_OF_STOCK' | 'UNAVAILABLE' | 'INVALID_VARIANT';

export interface StorefrontCartQuoteLine {
  productId: string;
  variantLabel: string;
  name: string;
  brand: string;
  imageUrl: string | null;
  quantity: number;
  unitPriceXof: number;
  previousUnitPriceXof: number | null;
  lineTotalXof: number;
  availability: PublicAvailability;
  estimatedDelayHours: number | null;
  status: QuoteLineStatus;
  message: string | null;
}

export interface StorefrontCartQuote {
  lines: StorefrontCartQuoteLine[];
  subtotalXof: number;
  totalUnits: number;
  parcelCount: number;
  shippingRule: 'PER_SUBORDER' | 'GROUPED_FLAT';
  zone: StorefrontZone | null;
  deliveryFeeXof: number;
  totalXof: number;
  hasBlockingIssues: boolean;
  hasPriceChanges: boolean;
  cashOnDeliveryEnabled: boolean;
}

export interface StorefrontOrderReceipt {
  reference: string;
  customerName: string;
  customerPhoneMasked?: string;
  commune: string;
  addressLandmark?: string;
  deliverySlot?: DeliverySlot;
  deliverySlotLabel?: string;
  estimatedDelayLabel?: string;
  paymentMethod: PaymentMethod;
  cashTenderedXof?: number | null;
  changeDueXof?: number | null;
  subtotalXof: number;
  deliveryFeeChargedXof: number;
  totalCustomerXof: number;
  overallStatus: string;
  overallStatusLabel: string;
  deliveryConfirmationCode: string;
  parcelCount: number;
  items: Array<{
    productName: string;
    variantLabel: string;
    quantity: number;
    unitPriceXof: number;
    lineTotalXof: number;
  }>;
  createdAt: string;
}

export interface StorefrontTrackingResult {
  reference: string;
  customerName: string;
  commune: string;
  addressLandmark: string;
  paymentMethod: PaymentMethod;
  paymentStatus: string;
  subtotalXof: number;
  deliveryFeeChargedXof: number;
  refundedXof?: number;
  totalCustomerXof: number;
  overallStatus: string;
  overallStatusLabel: string;
  returnPolicyDays?: number;
  createdAt: string;
  parcels: Array<{
    parcelNumber: number;
    parcelTotal: number;
    productName: string;
    variantLabel: string;
    quantity: number;
    status: string;
    statusLabel: string;
    deliveredAt: string | null;
    updatedAt: string;
    canRequestReturn?: boolean;
    canOpenDispute?: boolean;
    returnInfo?: {
      reason: string;
      condition: 'SEALED' | 'OPENED' | 'DAMAGED' | 'WRONG_ITEM';
      requestedAt: string;
      receivedAt: string | null;
      refundedAt: string | null;
      rejectedReason?: string | null;
    } | null;
    disputeInfo?: {
      category: string;
      categoryLabel: string;
      reason: string;
      openedAt: string;
      resolution: string | null;
      resolvedAt: string | null;
    } | null;
  }>;
}

export const PUBLIC_AVAILABILITY_META: Record<
  PublicAvailability,
  { label: string; className: string; badgeClassName: string; dotClassName: string }
> = {
  IN_STOCK: {
    label: 'En stock',
    className: 'text-emerald-700 dark:text-emerald-400',
    badgeClassName:
      'bg-emerald-50/95 text-emerald-800 border-emerald-200 dark:bg-emerald-950/85 dark:text-emerald-300 dark:border-emerald-800/80',
    dotClassName: 'bg-emerald-600 dark:bg-emerald-400',
  },
  LOW_STOCK: {
    label: 'Stock limité',
    className: 'text-amber-700 dark:text-amber-400',
    badgeClassName:
      'bg-amber-50/95 text-amber-800 border-amber-200 dark:bg-amber-950/85 dark:text-amber-300 dark:border-amber-800/80',
    dotClassName: 'bg-amber-500 dark:bg-amber-400',
  },
  TO_CONFIRM: {
    label: 'À confirmer',
    className: 'text-slate-600 dark:text-neutral-300',
    badgeClassName:
      'bg-white/95 text-slate-700 border-slate-200 dark:bg-neutral-900/90 dark:text-neutral-200 dark:border-neutral-700',
    dotClassName: 'bg-slate-400 dark:bg-neutral-400',
  },
  OUT_OF_STOCK: {
    label: 'Rupture',
    className: 'text-red-700 dark:text-red-400',
    badgeClassName:
      'bg-red-50/95 text-red-800 border-red-200 dark:bg-red-950/85 dark:text-red-300 dark:border-red-800/80',
    dotClassName: 'bg-red-600 dark:bg-red-400',
  },
};

export function validateIvoryCoastPhone(raw: string): { valid: boolean; normalized: string | null } {
  let digits = raw.replace(/[^\d]/g, '');
  if (digits.startsWith('00225')) digits = digits.slice(5);
  else if (digits.startsWith('225') && digits.length >= 11) digits = digits.slice(3);
  if (/^(\d)\1{7,}$/.test(digits)) return { valid: false, normalized: null };
  if (digits.length === 10 && /^(01|05|07|21|25|27)/.test(digits)) {
    return {
      valid: true,
      normalized: `+225 ${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`,
    };
  }
  return { valid: false, normalized: null };
}

export interface NotificationPrefs {
  orderUpdates: boolean;
  arrivals: boolean;
  whatsappAlerts: boolean;
}

export interface CustomerNotification {
  id: string;
  type: 'ORDER' | 'ACCOUNT' | 'DELIVERY';
  title: string;
  message: string;
  orderReference: string | null;
  createdAt: string;
  read: boolean;
}

export interface StorefrontCustomer {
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

export interface CustomerOrderSummary {
  reference: string;
  commune: string;
  addressLandmark: string;
  paymentMethod: PaymentMethod;
  totalCustomerXof: number;
  overallStatus: string;
  overallStatusLabel: string;
  parcelCount: number;
  createdAt: string;
  items: Array<{
    productName: string;
    variantLabel: string;
    quantity: number;
    lineTotalXof: number;
  }>;
}

export interface ProductReview {
  id: string;
  authorDisplayName: string;
  rating: number;
  title: string;
  comment: string;
  verifiedPurchase: boolean;
  createdAt: string;
  updatedAt: string;
  isMine: boolean;
}

export interface ProductReviewsPayload {
  productId: string;
  averageRating: number | null;
  reviewCount: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  reviews: ProductReview[];
  myReview: ProductReview | null;
  updated?: boolean;
}

let customerBearerToken: string | null = null;
let customerUnauthorizedHandler: (() => void) | null = null;

export function setCustomerToken(token: string | null) {
  customerBearerToken = token;
}

export function setCustomerUnauthorizedHandler(handler: (() => void) | null) {
  customerUnauthorizedHandler = handler;
}

export class StorefrontApiError extends Error {
  fieldErrors: Record<string, string>;
  status: number;
  code?: string;
  constructor(
    message: string,
    status: number,
    fieldErrors: Record<string, string> = {},
    code?: string
  ) {
    super(message);
    this.name = 'StorefrontApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.code = code;
  }
}

async function publicRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };
  if (customerBearerToken) {
    headers.Authorization = `Bearer ${customerBearerToken}`;
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const obj = data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    const msg = obj && typeof obj.error === 'string' ? obj.error : `Erreur réseau (${res.status})`;
    const code = obj && typeof obj.code === 'string' ? obj.code : undefined;
    const fieldErrors =
      obj && obj.fieldErrors && typeof obj.fieldErrors === 'object'
        ? (obj.fieldErrors as Record<string, string>)
        : {};
    if (res.status === 401 && code === 'AUTH_REQUIRED' && customerUnauthorizedHandler) {
      customerUnauthorizedHandler();
    }
    throw new StorefrontApiError(msg, res.status, fieldErrors, code);
  }
  return data as T;
}

export const storefrontApi = {
  getCatalog: () => publicRequest<StorefrontCatalogPayload>('/api/v1/storefront/catalog'),
  getCartQuote: (payload: {
    commune?: string;
    items: Array<{ productId: string; variantLabel: string; quantity: number; clientUnitPriceXof?: number }>;
  }) =>
    publicRequest<StorefrontCartQuote>('/api/v1/storefront/cart/quote', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  registerCustomer: (payload: {
    fullName: string;
    email: string;
    phone: string;
    commune: string;
    password: string;
    passwordConfirm: string;
  }) =>
    publicRequest<{ token: string; customer: StorefrontCustomer }>('/api/v1/storefront/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  loginCustomer: (payload: { email: string; password: string }) =>
    publicRequest<{ token: string; customer: StorefrontCustomer }>('/api/v1/storefront/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logoutCustomer: () =>
    publicRequest<{ ok: boolean }>('/api/v1/storefront/auth/logout', { method: 'POST' }),
  getMe: () => publicRequest<{ customer: StorefrontCustomer }>('/api/v1/storefront/auth/me'),
  getMyOrders: () =>
    publicRequest<{ orders: CustomerOrderSummary[] }>('/api/v1/storefront/account/orders'),
  updateProfile: (payload: {
    fullName?: string;
    phone?: string;
    commune?: string;
    defaultAddressLandmark?: string;
    avatarDataUrl?: string | null;
    notificationPrefs?: Partial<NotificationPrefs>;
  }) =>
    publicRequest<{ customer: StorefrontCustomer }>('/api/v1/storefront/account/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  changePassword: (payload: {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
  }) =>
    publicRequest<{ ok: boolean; message: string }>('/api/v1/storefront/account/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getNotifications: () =>
    publicRequest<{ notifications: CustomerNotification[]; unreadCount: number }>(
      '/api/v1/storefront/account/notifications'
    ),
  markNotificationsRead: (payload: { ids?: string[]; markAll?: boolean }) =>
    publicRequest<{ notifications: CustomerNotification[]; unreadCount: number }>(
      '/api/v1/storefront/account/notifications/read',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  placeOrder: (payload: {
    idempotencyKey?: string;
    customerName: string;
    customerPhone: string;
    guestEmail?: string;
    commune: string;
    addressLandmark: string;
    deliverySlot: DeliverySlot;
    paymentMethod: PaymentMethod;
    cashTenderedXof?: number | null;
    notes: string;
    acceptDeliveryTerms: boolean;
    items: Array<{ productId: string; variantLabel: string; quantity: number }>;
  }) =>
    publicRequest<StorefrontOrderReceipt>('/api/v1/storefront/orders', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  trackOrder: (payload: { reference: string; phone: string }) =>
    publicRequest<StorefrontTrackingResult>('/api/v1/storefront/orders/track', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitAfterSalesRequest: (payload: {
    reference: string;
    phone: string;
    parcelNumber: number;
    action: 'REQUEST_RETURN' | 'OPEN_DISPUTE';
    condition?: 'SEALED' | 'OPENED' | 'DAMAGED' | 'WRONG_ITEM';
    disputeCategory?: 'DELIVERY_FAILURE' | 'DAMAGED_PRODUCT' | 'WRONG_ITEM' | 'MISSING_ITEM' | 'COD_ISSUE' | 'OTHER';
    reason: string;
  }) =>
    publicRequest<{ reference: string; parcelNumber: number; status: string; statusLabel: string }>(
      '/api/v1/storefront/orders/after-sales',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  subscribeNewsletter: (payload: { email: string; interest?: string }) =>
    publicRequest<{ subscribed: boolean; alreadySubscribed: boolean; message: string }>(
      '/api/v1/storefront/newsletter',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  getProductReviews: (productId: string) =>
    publicRequest<ProductReviewsPayload>(
      `/api/v1/storefront/products/${encodeURIComponent(productId)}/reviews`
    ),
  submitProductReview: (
    productId: string,
    payload: { rating: number; title?: string; comment: string }
  ) =>
    publicRequest<ProductReviewsPayload>(
      `/api/v1/storefront/products/${encodeURIComponent(productId)}/reviews`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  deleteMyProductReview: (productId: string) =>
    publicRequest<ProductReviewsPayload>(
      `/api/v1/storefront/products/${encodeURIComponent(productId)}/reviews/mine`,
      { method: 'DELETE' }
    ),
};
