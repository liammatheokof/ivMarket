// Modèle de domaine partagé pour BabiSource (Côte d'Ivoire — XOF / FCFA entiers)

export type RoleCode =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'CATALOG_MANAGER'
  | 'ORDER_OPERATOR'
  | 'FINANCE_MANAGER'
  | 'LOGISTICS_MANAGER'
  | 'CUSTOMER_SUPPORT'
  | 'SUPPLIER'
  | 'COURIER'
  | 'USER'
  | 'MP';

export type SupplierOperatingMode = 'MANUAL' | 'WHATSAPP_ASSISTED' | 'DIGITAL_PORTAL';

export type SupplierStatus =
  | 'PROSPECT'
  | 'PENDING_VALIDATION'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'INACTIVE'
  | 'TERMINATED';

export type PaymentMethod =
  | 'COD'
  | 'WAVE'
  | 'ORANGE_MONEY'
  | 'MTN_MOMO'
  | 'MOOV_MONEY';

export type PublicationStatus = 'DRAFT' | 'PENDING_REVIEW' | 'PUBLISHED' | 'SUSPENDED' | 'ARCHIVED';

export type StockStatus =
  | 'AVAILABLE'
  | 'LOW_STOCK'
  | 'TO_CONFIRM'
  | 'OUT_OF_STOCK'
  | 'RESERVED'
  | 'PAUSED';

export type AttributionMode = 'MANUAL' | 'PRIORITY' | 'AUTO_SCORE';

export type OrderStatus =
  | 'PENDING'
  | 'AWAITING_CUSTOMER_CONFIRMATION'
  | 'AWAITING_SUPPLIER_CONFIRMATION'
  | 'SUPPLIER_CONFIRMED'
  | 'SUPPLIER_REJECTED'
  | 'PREPARING'
  | 'READY_FOR_PICKUP'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'DELIVERED'
  | 'PAYMENT_PENDING'
  | 'PAYMENT_CONFIRMED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'RETURN_REQUESTED'
  | 'RETURNED'
  | 'REFUNDED'
  | 'DISPUTED';

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  defaultMarginPct: number;
  stockValidityHours: number;
  requiresComplianceCheck: boolean;
  isActive: boolean;
  parentId: string | null;
  createdAt: string;
}

export interface Brand {
  id: string;
  name: string;
  slug: string;
  description: string;
  country: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierNote {
  id: string;
  author: string;
  role: RoleCode;
  content: string;
  channel: 'INTERNAL' | 'PHONE' | 'WHATSAPP' | 'VISIT';
  createdAt: string;
}

export interface Supplier {
  id: string;
  code: string;
  businessName: string;
  managerName: string;
  phonePrimary: string;
  phoneSecondary: string;
  whatsappNumber: string;
  address: string;
  commune: string;
  zone: string;
  operatingMode: SupplierOperatingMode;
  status: SupplierStatus;
  categoryIds: string[];
  businessHours: string;
  preparationDelayHours: number;
  paymentMethods: PaymentMethod[];
  paymentAccountRef: string;
  commercialTerms: string;
  hasContract: boolean;
  notes: SupplierNote[];
  stockValidityHours: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CosmeticCompliance {
  originCountry: string;
  batchNumber: string;
  expiryDate: string;
  ingredientsSummary: string;
  verifiedByAdmin: boolean;
  verifiedAt: string | null;
}

export interface ProductVariant {
  id: string;
  label: string;
  color?: string;
  size?: string;
  skuSuffix: string;
  barcode?: string;
  priceDeltaXof?: number;
  isActive?: boolean;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  slug: string;
  description: string;
  categoryId: string;
  brandId?: string | null;
  brand: string;
  barcode: string;
  condition: 'NEW' | 'REFURBISHED';
  specifications: Record<string, string>;
  variants: ProductVariant[];
  publicPriceXof: number;
  compareAtPriceXof: number | null;
  publicationStatus: PublicationStatus;
  featured: boolean;
  imageUrl: string | null;
  imageAuthorized: boolean;
  imageSource: string;
  cosmeticCompliance: CosmeticCompliance | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierOffer {
  id: string;
  supplierId: string;
  productId: string;
  supplierReference: string;
  purchasePriceXof: number; // STRICTEMENT PRIVÉ — jamais exposé sur la fiche client
  suggestedRetailPriceXof: number | null;
  declaredQty: number;
  verifiedQty: number;
  reservedQty: number;
  stockStatus: StockStatus;
  preparationDelayHours: number;
  deliveryCoverage: string[];
  priority: 1 | 2 | 3; // 1 = Principal, 2 = Secondaire, 3 = Secours
  isActive: boolean;
  lastStockCheckAt: string;
  lastStockCheckSource: 'PHONE' | 'WHATSAPP' | 'PORTAL' | 'IN_PERSON' | 'SYSTEM';
  lastUpdatedBy: string;
  variantNotes: string;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryEvent {
  id: string;
  offerId: string;
  supplierId: string;
  productId: string;
  type: 'CHECK_CONFIRMED' | 'DECLARED_UPDATE' | 'RESERVE' | 'RELEASE' | 'OUT_OF_STOCK' | 'AUTO_EXPIRED' | 'MANUAL_PAUSE';
  previousDeclaredQty: number;
  newDeclaredQty: number;
  previousVerifiedQty: number;
  newVerifiedQty: number;
  previousReservedQty: number;
  newReservedQty: number;
  source: string;
  actor: string;
  note: string;
  createdAt: string;
}

export interface DeliveryZone {
  id: string;
  commune: string;
  zoneLabel: string;
  customerFeeXof: number;
  courierCostXof: number;
  estimatedDelayHours: number;
  isActive: boolean;
}

export interface Courier {
  id: string;
  name: string;
  phone: string;
  vehicle: 'MOTO' | 'VOITURE' | 'TRICYCLE';
  communes: string[];
  isActive: boolean;
  notes: string;
}

export interface OrderItem {
  id: string;
  productId: string;
  variantLabel: string;
  productNameSnapshot: string;
  skuSnapshot: string;
  unitPublicPriceXof: number;
  quantity: number;
  lineTotalXof: number;
}

export interface StatusHistoryEntry {
  id: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actor: string;
  role: RoleCode;
  note: string;
  createdAt: string;
}

export interface SupplierSubOrder {
  id: string;
  reference: string;
  orderId: string;
  orderItemId: string;
  productId: string;
  productNameSnapshot: string;
  variantLabel: string;
  quantity: number;
  unitPublicPriceXof: number;
  // Offre actuellement attribuée (nullable si en attente d'attribution manuelle)
  assignedSupplierId: string | null;
  assignedOfferId: string | null;
  attributionModeUsed: AttributionMode | null;
  attributionScore: number | null;
  attributionReason: string;
  // Prix d'achat figé au moment de la vente/confirmation (snapshot immuable)
  unitPurchasePriceSnapshotXof: number | null;
  supplierTotalCostXof: number;
  // Suivi disponibilité
  stockReserved: boolean;
  status: OrderStatus;
  rejectionReason: string | null;
  rejectedSupplierIds: string[];
  // Logistique
  courierId: string | null;
  pickupFeeAllocatedXof: number;
  deliveryConfirmationCode: string;
  deliveredAt: string | null;
  deliveryAttempts?: number;
  deliveryFailureHistory?: DeliveryFailureEntry[];
  proofOfDelivery?: ProofOfDelivery | null;
  returnInfo?: ReturnInfo | null;
  disputeInfo?: DisputeInfo | null;
  // Règlement fournisseur (verrou anti-double règlement)
  settlementId: string | null;
  whatsappLastSentAt: string | null;
  history: StatusHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export type DeliveryFailureReason =
  | 'NO_ANSWER'
  | 'CUSTOMER_UNAVAILABLE'
  | 'WRONG_ADDRESS'
  | 'REFUSED_CASH'
  | 'REFUSED_PRODUCT'
  | 'RESCHEDULED'
  | 'OTHER';

export interface DeliveryFailureEntry {
  id: string;
  reason: DeliveryFailureReason;
  note: string;
  rescheduledFor: string | null;
  feeXof: number;
  actor: string;
  createdAt: string;
}

export interface ProofOfDelivery {
  recipientName: string;
  confirmationCode: string;
  photoUrl: string | null;
  note: string;
  capturedBy: string;
  capturedAt: string;
}

export type DisputeCategory =
  | 'DELIVERY_FAILURE'
  | 'DAMAGED_PRODUCT'
  | 'WRONG_ITEM'
  | 'MISSING_ITEM'
  | 'COD_ISSUE'
  | 'OTHER';

export const DISPUTE_CATEGORY_LABELS: Record<DisputeCategory, string> = {
  DELIVERY_FAILURE: 'Échec / souci de livraison',
  DAMAGED_PRODUCT: 'Article endommagé / défectueux',
  WRONG_ITEM: 'Mauvaise référence / variante',
  MISSING_ITEM: 'Article manquant',
  COD_ISSUE: 'Écart ou litige paiement COD',
  OTHER: 'Autre litige',
};

export interface ReturnInfo {
  reason: string;
  condition: 'SEALED' | 'OPENED' | 'DAMAGED' | 'WRONG_ITEM';
  requestedAt: string;
  receivedAt: string | null;
  refundedAt: string | null;
  restockOffer: boolean;
  returnFeeXof?: number;
  photoUrl?: string | null;
  rejectedReason?: string | null;
  rejectedAt?: string | null;
  requestedBy?: 'CUSTOMER' | 'STAFF' | 'COURIER';
}

export interface DisputeInfo {
  reason: string;
  category?: DisputeCategory;
  openedBy?: 'CUSTOMER' | 'STAFF' | 'COURIER';
  openedAt: string;
  resolution: string | null;
  resolutionStatus?: OrderStatus | null;
  resolvedAt: string | null;
  evidencePhotoUrl?: string | null;
}

export const DELIVERY_FAILURE_REASON_LABELS: Record<DeliveryFailureReason, string> = {
  NO_ANSWER: 'Client injoignable (sans réponse)',
  CUSTOMER_UNAVAILABLE: 'Client absent / indisponible',
  WRONG_ADDRESS: 'Adresse / repère introuvable',
  REFUSED_CASH: 'Refus de paiement à la livraison',
  REFUSED_PRODUCT: 'Article refusé après inspection',
  RESCHEDULED: 'Livraison reportée par le client',
  OTHER: 'Autre motif',
};

export interface PaymentRecord {
  id: string;
  orderId: string;
  orderReference: string;
  method: PaymentMethod;
  expectedAmountXof: number;
  collectedAmountXof: number;
  paymentFeeXof: number;
  varianceXof: number;
  collectorName: string;
  courierId: string | null;
  reference: string;
  status: 'PENDING' | 'PARTIAL' | 'COLLECTED' | 'REMITTED' | 'REFUNDED';
  collectedAt: string | null;
  remittedAt: string | null;
  reconciledAt?: string | null;
  reconciliationRef?: string | null;
  verifiedBy: string | null;
  note: string;
  createdAt: string;
}

export interface RefundRecord {
  id: string;
  reference: string;
  orderId: string;
  orderReference: string;
  subOrderId: string | null;
  amountXof: number;
  method: PaymentMethod;
  paymentReference: string;
  reason: string;
  status: 'PENDING' | 'COMPLETED';
  processedBy: string;
  createdAt: string;
  completedAt: string | null;
}

export type ReconciliationProvider = PaymentMethod | 'BANK';

export interface ReconciliationRecord {
  id: string;
  provider: ReconciliationProvider;
  statementRef: string;
  statementDate: string;
  amountXof: number;
  matchedPaymentId: string | null;
  orderReference: string | null;
  varianceXof: number;
  status: 'MATCHED' | 'DISCREPANCY' | 'UNMATCHED';
  reconciledBy: string;
  reconciledAt: string;
  note: string;
}

export interface Order {
  id: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  commune: string;
  addressLandmark: string;
  paymentMethod: PaymentMethod;
  items: OrderItem[];
  subtotalXof: number;
  deliveryFeeChargedXof: number;
  discountXof: number;
  refundedXof: number;
  totalCustomerXof: number;
  logisticsCostBorneXof: number;
  overallStatus: OrderStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierSettlement {
  id: string;
  reference: string;
  supplierId: string;
  subOrderIds: string[];
  amountXof: number;
  paymentMethod: PaymentMethod;
  paymentReference: string;
  status: 'PENDING_APPROVAL' | 'PAID';
  preparedBy: string;
  approvedBy: string | null;
  note: string;
  createdAt: string;
  paidAt: string | null;
}

export interface ExpenseRecord {
  id: string;
  category: 'LOGISTICS_EXTRA' | 'PACKAGING' | 'COMMUNICATION' | 'FAILED_DELIVERY' | 'MARKETING' | 'OTHER';
  label: string;
  amountXof: number;
  orderId: string | null;
  reference: string;
  recordedBy: string;
  createdAt: string;
}

export interface FinancialLedgerEntry {
  id: string;
  direction: 'INFLOW' | 'OUTFLOW' | 'COMMITMENT';
  entryType:
    | 'CUSTOMER_PAYMENT'
    | 'SUPPLIER_SETTLEMENT'
    | 'PAYMENT_FEE'
    | 'LOGISTICS_COST'
    | 'EXPENSE'
    | 'REFUND';
  amountXof: number; // Toujours entier positif en FCFA
  reference: string;
  orderId: string | null;
  supplierId: string | null;
  description: string;
  actor: string;
  createdAt: string;
}

export interface CommunicationLog {
  id: string;
  supplierId: string;
  subOrderId: string | null;
  channel: 'WHATSAPP' | 'PHONE' | 'SMS';
  templateType: 'ORDER_CONFIRM' | 'STOCK_CHECK' | 'PICKUP_READY' | 'SETTLEMENT_NOTICE' | 'CUSTOM';
  message: string;
  supplierReply: string | null;
  replyCode: 'AVAILABLE' | 'LOW_STOCK' | 'UNAVAILABLE' | 'NO_ANSWER' | null;
  actor: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actor: string;
  role: RoleCode;
  action: string;
  entityType: 'SUPPLIER' | 'PRODUCT' | 'OFFER' | 'INVENTORY' | 'ORDER' | 'SUB_ORDER' | 'PAYMENT' | 'SETTLEMENT' | 'EXPENSE' | 'REFUND' | 'RECONCILIATION' | 'SETTINGS' | 'CATEGORY' | 'BRAND' | 'USER';
  entityId: string;
  summary: string;
  beforeValue: string | null;
  afterValue: string | null;
  createdAt: string;
}

export interface StaffUserAccount {
  id: string;
  email: string;
  displayName: string;
  role: RoleCode;
  supplierId?: string | null;
  courierId?: string | null;
  isActive: boolean;
  isPrimaryAdmin?: boolean;
  authSource: 'local_admin' | 'supabase';
  createdAt: string;
  updatedAt: string;
}

export interface AttributionWeights {
  stock: number;
  reliability: number;
  priority: number;
  delay: number;
  zone: number;
  margin: number;
}

export interface AttributionRules {
  weights: AttributionWeights;
  minReliabilityPct: number;
  autoFailoverOnReject: boolean;
  preferSameCommune: boolean;
  excludedSupplierIds: string[];
}

export const DEFAULT_ATTRIBUTION_RULES: AttributionRules = {
  weights: {
    stock: 35,
    reliability: 25,
    priority: 15,
    delay: 10,
    zone: 5,
    margin: 10,
  },
  minReliabilityPct: 0,
  autoFailoverOnReject: false,
  preferSameCommune: false,
  excludedSupplierIds: [],
};

export interface AppSettings {
  platformName: string;
  country: string;
  currency: 'XOF';
  timezone: 'Africa/Abidjan';
  phonePrefix: '+225';
  defaultAttributionMode: AttributionMode;
  requireHumanValidationBeforeDispatch: boolean;
  defaultStockValidityHours: number;
  mobileMoneyFeePct: Record<PaymentMethod, number>;
  enabledPaymentMethods: PaymentMethod[];
  multiSupplierShippingRule: 'PER_SUBORDER' | 'GROUPED_FLAT';
  returnPolicyDays: number;
  activeDemoRole: RoleCode;
  attributionRules?: AttributionRules;
}

export interface DatabaseState {
  categories: Category[];
  brands: Brand[];
  suppliers: Supplier[];
  products: Product[];
  offers: SupplierOffer[];
  inventoryEvents: InventoryEvent[];
  deliveryZones: DeliveryZone[];
  couriers: Courier[];
  orders: Order[];
  subOrders: SupplierSubOrder[];
  payments: PaymentRecord[];
  settlements: SupplierSettlement[];
  expenses: ExpenseRecord[];
  refunds?: RefundRecord[];
  reconciliations?: ReconciliationRecord[];
  ledger: FinancialLedgerEntry[];
  communications: CommunicationLog[];
  auditLogs: AuditLog[];
  settings: AppSettings;
}

export interface AttributionCandidate {
  offerId: string;
  supplierId: string;
  supplierName: string;
  commune: string;
  operatingMode: SupplierOperatingMode;
  priority: 1 | 2 | 3;
  purchasePriceXof: number;
  unitMarginXof: number;
  marginPct: number;
  availableToSell: number;
  stockStatus: StockStatus;
  isStale: boolean;
  preparationDelayHours: number;
  reliabilityRate: number;
  coversZone: boolean;
  score: number;
  reasons: string[];
  disqualifiedReason: string | null;
}

export interface DuplicateMatch {
  productId: string;
  sku: string;
  name: string;
  brand: string;
  categoryId: string;
  publicPriceXof: number;
  similarityScore: number;
  matchedFields: string[];
  offerCount: number;
}

export interface DashboardMetrics {
  period: string;
  orderedGmvXof: number;
  productSalesXof: number;
  cashCollectedXof: number;
  cashRemittedXof: number;
  pendingCodXof: number;
  supplierCostCommittedXof: number;
  supplierDuePayableXof: number;
  supplierPaidXof: number;
  logisticsChargedXof: number;
  logisticsBorneXof: number;
  paymentFeesXof: number;
  expensesXof: number;
  refundsXof: number;
  grossCommercialMarginXof: number;
  netOperatingResultXof: number;
  totalOrders: number;
  ordersByStatus: Record<string, number>;
  subOrdersAwaitingAttribution: number;
  subOrdersAwaitingSupplier: number;
  subOrdersRejectedNeedingFailover: number;
  activeSuppliersCount: number;
  suppliersWithoutAccountCount: number;
  publishedProductsCount: number;
  pendingProductsCount: number;
  outOfStockOffersCount: number;
  staleOffersCount: number;
  lowStockOffersCount: number;
  revenueByCategory: Array<{ name: string; salesXof: number; marginXof: number; count: number }>;
  dailySeries: Array<{ date: string; gmvXof: number; collectedXof: number; marginXof: number }>;
  // --- Analytics §20 (formules documentées dans docs/ANALYSE_COMPLETE) ---
  /** Panier moyen = GMV commandé / nombre de commandes non annulées (0 si aucune). */
  averageBasketXof: number;
  /** Taux d'annulation = commandes annulées / total commandes de la période (0–1). */
  cancellationRate: number;
  /** Taux de livraison = sous-commandes DELIVERED+ / sous-commandes attribuées non annulées (0–1). */
  deliveryRate: number;
  /** Taux de remboursement = montant remboursé / GMV commandé (0–1). */
  refundRate: number;
  /** Clients actifs = clients distinct (par téléphone normalisé) ayant commandé sur la période. */
  activeCustomersCount: number;
  /** Retours / litiges en cours sur la période (sous-commandes RETURN_*, DISPUTE_*). */
  afterSalesCount: number;
  /** Top produits par quantité vendue (décroissant, max 5). */
  topProducts: Array<{ productId: string; name: string; qtySold: number; revenueXof: number }>;
  /** Performance par catégorie avec part du GMV (décroissant). */
  categoryShares: Array<{ name: string; sharePct: number }>;
}

// ---------- Helpers de formatage et labels métier (Français) ----------

export function formatXOF(amount: number | null | undefined): string {
  const safe = Math.round(Number(amount ?? 0));
  return `${safe.toLocaleString('fr-FR')} FCFA`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Abidjan',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fr-FR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Abidjan',
  });
}

export const ROLE_LABELS: Record<RoleCode, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Administrateur',
  CATALOG_MANAGER: 'Resp. Catalogue',
  ORDER_OPERATOR: 'Opérateur Commandes',
  FINANCE_MANAGER: 'Resp. Finance',
  LOGISTICS_MANAGER: 'Resp. Logistique',
  CUSTOMER_SUPPORT: 'Service Client',
  SUPPLIER: 'Portail Fournisseur',
  COURIER: 'Portail Livreur',
  USER: "Utilisateur",
  MP: "Partenaire Marché",
};

export const ROLE_PERMISSIONS: Record<RoleCode, string[]> = {
  SUPER_ADMIN: ['*'],
  ADMIN: ['suppliers', 'catalog', 'inventory', 'orders', 'logistics', 'finance:read', 'settings:read', 'audit'],
  CATALOG_MANAGER: ['suppliers:read', 'catalog', 'inventory'],
  ORDER_OPERATOR: ['suppliers:read', 'catalog:read', 'inventory', 'orders', 'logistics:read'],
  FINANCE_MANAGER: ['suppliers:read', 'orders:read', 'finance', 'audit'],
  LOGISTICS_MANAGER: ['suppliers:read', 'orders:read', 'logistics'],
  CUSTOMER_SUPPORT: ['catalog:read', 'orders:read', 'logistics:read', 'aftersales'],
  SUPPLIER: ['supplier_portal'],
  COURIER: ['courier_portal'],
  USER: ['catalog:read', 'orders:read', 'profile:read'],
  MP: ['suppliers:read', 'catalog:read', 'orders:read', 'inventory'],
};

export function hasPermission(role: RoleCode, needed: string): boolean {
  const perms = ROLE_PERMISSIONS[role] || [];
  if (perms.includes('*') || perms.includes(needed)) return true;
  const base = needed.split(':')[0];
  return perms.includes(base);
}

export const OPERATING_MODE_LABELS: Record<SupplierOperatingMode, string> = {
  MANUAL: 'Manuel (sans compte)',
  WHATSAPP_ASSISTED: 'WhatsApp assisté',
  DIGITAL_PORTAL: 'Portail digital',
};

export const SUPPLIER_STATUS_LABELS: Record<SupplierStatus, string> = {
  PROSPECT: 'Prospect',
  PENDING_VALIDATION: 'En validation',
  ACTIVE: 'Actif',
  SUSPENDED: 'Suspendu',
  INACTIVE: 'Inactif',
  TERMINATED: 'Résilié',
};

export const STOCK_STATUS_LABELS: Record<StockStatus, string> = {
  AVAILABLE: 'Disponible',
  LOW_STOCK: 'Stock faible',
  TO_CONFIRM: 'À confirmer',
  OUT_OF_STOCK: 'Rupture',
  RESERVED: 'Réservé',
  PAUSED: 'En pause',
};

export const PUBLICATION_STATUS_LABELS: Record<PublicationStatus, string> = {
  DRAFT: 'Brouillon',
  PENDING_REVIEW: 'En attente',
  PUBLISHED: 'Publié',
  SUSPENDED: 'Suspendu',
  ARCHIVED: 'Archivé',
};

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Nouvelle',
  AWAITING_CUSTOMER_CONFIRMATION: 'Confirmation client',
  AWAITING_SUPPLIER_CONFIRMATION: 'Vérification fournisseur',
  SUPPLIER_CONFIRMED: 'Confirmée fournisseur',
  SUPPLIER_REJECTED: 'Refusée / Rupture',
  PREPARING: 'En préparation',
  READY_FOR_PICKUP: 'Prête collecte',
  PICKED_UP: 'Collectée',
  IN_TRANSIT: 'En livraison',
  DELIVERED: 'Livrée',
  PAYMENT_PENDING: 'Paiement attendu',
  PAYMENT_CONFIRMED: 'Paiement confirmé',
  COMPLETED: 'Clôturée',
  CANCELLED: 'Annulée',
  RETURN_REQUESTED: 'Retour demandé',
  RETURNED: 'Retournée',
  REFUNDED: 'Remboursée',
  DISPUTED: 'Litige',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  COD: 'Paiement à la livraison',
  WAVE: 'Wave',
  ORANGE_MONEY: 'Orange Money',
  MTN_MOMO: 'MTN MoMo',
  MOOV_MONEY: 'Moov Money',
};

export const ATTRIBUTION_MODE_LABELS: Record<AttributionMode, string> = {
  MANUAL: 'Manuel (recommandé)',
  PRIORITY: 'Par priorité',
  AUTO_SCORE: 'Score multi-critères',
};

export const ALLOWED_SUBORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['AWAITING_SUPPLIER_CONFIRMATION', 'CANCELLED'],
  AWAITING_CUSTOMER_CONFIRMATION: ['AWAITING_SUPPLIER_CONFIRMATION', 'CANCELLED'],
  AWAITING_SUPPLIER_CONFIRMATION: ['SUPPLIER_CONFIRMED', 'SUPPLIER_REJECTED', 'CANCELLED'],
  SUPPLIER_CONFIRMED: ['PREPARING', 'CANCELLED'],
  SUPPLIER_REJECTED: ['AWAITING_SUPPLIER_CONFIRMATION', 'CANCELLED'],
  PREPARING: ['READY_FOR_PICKUP', 'SUPPLIER_REJECTED', 'CANCELLED'],
  READY_FOR_PICKUP: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['IN_TRANSIT', 'DISPUTED'],
  IN_TRANSIT: ['DELIVERED', 'RETURN_REQUESTED', 'DISPUTED'],
  DELIVERED: ['PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED', 'RETURN_REQUESTED', 'DISPUTED'],
  PAYMENT_PENDING: ['PAYMENT_CONFIRMED', 'DISPUTED'],
  PAYMENT_CONFIRMED: ['COMPLETED', 'RETURN_REQUESTED', 'DISPUTED', 'REFUNDED'],
  COMPLETED: ['RETURN_REQUESTED', 'DISPUTED'],
  CANCELLED: [],
  RETURN_REQUESTED: ['RETURNED', 'COMPLETED', 'DISPUTED'],
  RETURNED: ['REFUNDED'],
  REFUNDED: [],
  DISPUTED: ['DELIVERED', 'RETURNED', 'CANCELLED', 'REFUNDED', 'COMPLETED'],
};
