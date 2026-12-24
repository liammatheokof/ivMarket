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

/**
 * DÉCISION PRODUIT : la plateforme encaisse **uniquement en espèces à la
 * livraison** (COD). Aucun Mobile Money, aucune carte, aucun agrégateur.
 * Voir docs/PAIEMENTS.md.
 */
export type PaymentMethod = 'COD';

/**
 * Moyens de paiement historiques (Mobile Money) : conservés uniquement pour
 * **lire** les enregistrements déjà stockés (commandes, paiements, remboursements,
 * rapprochements, règlements). Ils ne sont plus jamais proposés ni acceptés.
 */
export type LegacyPaymentMethod = 'WAVE' | 'ORANGE_MONEY' | 'MTN_MOMO' | 'MOOV_MONEY';

/** Code réellement stocké sur un enregistrement (historique inclus). */
export type PaymentMethodCode = PaymentMethod | LegacyPaymentMethod;

export const LEGACY_PAYMENT_METHODS: readonly LegacyPaymentMethod[] = [
  'WAVE',
  'ORANGE_MONEY',
  'MTN_MOMO',
  'MOOV_MONEY',
] as const;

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
  /**
   * Plafond d'espèces que le livreur peut détenir avant remise obligatoire
   * (FCFA). `0` = pas de plafond. Alimente l'alerte « caisse livreur ».
   */
  cashLimitXof?: number;
  /**
   * Fonds de caisse permanent confié au livreur pour rendre la monnaie (FCFA).
   * Ce n'est pas de la recette : il n'entre pas dans le grand livre et ne
   * s'additionne donc pas au solde à remettre. `0` = pas de fonds de caisse.
   */
  floatXof?: number;
  /** Suspension : plus aucune nouvelle course avec encaissement. */
  suspendedAt?: string | null;
  suspensionReason?: string;
  /** `AUTO_LIMIT` = déclenchée par un dépassement de plafond, `MANUAL` = décision humaine. */
  suspensionMode?: 'AUTO_LIMIT' | 'MANUAL' | null;
}

export type CashMovementType = 'COLLECT' | 'REMIT' | 'ADJUST';

export const CASH_MOVEMENT_LABELS: Record<CashMovementType, string> = {
  COLLECT: 'Encaissement',
  REMIT: 'Remise en caisse',
  ADJUST: 'Ajustement',
};

/**
 * Mouvement de caisse livreur — grand livre du cash physique.
 *
 * `amountXof` est **signé** : positif = espèces entrées dans la caisse du
 * livreur (encaissement client, correction en hausse), négatif = espèces
 * sorties (remise au bureau, retenue/correction en baisse).
 *
 * Le solde d'un livreur est la somme de ses mouvements : c'est la seule source
 * de vérité du cash qu'il détient réellement (docs/CAISSE.md).
 */
export interface CashMovement {
  id: string;
  courierId: string;
  type: CashMovementType;
  /** Montant signé, jamais nul. */
  amountXof: number;
  /** Encaissement d'origine (null pour une remise globale ou un ajustement). */
  paymentId: string | null;
  orderReference: string | null;
  /** Référence du bordereau de remise ou du reçu de caisse. */
  reference: string;
  note: string;
  /** Personne ayant enregistré le mouvement (back-office). */
  actor: string;
  occurredAt: string;
  createdAt: string;
}

/** Position de caisse d'un livreur, calculée à la volée depuis les mouvements. */
export interface CourierCashPosition {
  courierId: string;
  courierName: string;
  phone: string;
  isActive: boolean;
  /** Espèces détenues = somme des mouvements. */
  balanceXof: number;
  collectedXof: number;
  remittedXof: number;
  adjustmentsXof: number;
  cashLimitXof: number;
  /** Fonds de caisse permanent (monnaie), hors recette. */
  floatXof: number;
  /** Espèces physiquement en poche = recette détenue + fonds de caisse. */
  cashInHandsXof: number;
  /** Capacité restante avant plafond (`0` = plafond atteint, `0` limite si plafond 0). */
  capacityXof: number;
  /** Montant au-delà du plafond (0 si dans les limites). */
  overLimitXof: number;
  isOverLimit: boolean;
  /** Livreur suspendu pour la prise de nouvelles courses cash. */
  isSuspended: boolean;
  suspensionReason: string;
  suspensionMode: 'AUTO_LIMIT' | 'MANUAL' | null;
  suspendedAt: string | null;
  /** Date du plus ancien encaissement encore détenu (null si caisse vide). */
  oldestHeldAt: string | null;
  heldHours: number | null;
  /** Espèces détenues depuis plus de `staleAfterHours`. */
  isStale: boolean;
  heldPaymentsCount: number;
  lastMovementAt: string | null;
}

/**
 * Reçu d'encaissement (chantier C4) — preuve numérotée remise au client.
 *
 * Chaque encaissement à la livraison produit **un** reçu, chaîné aux précédents
 * par empreinte SHA-256 : réécrire un reçu casse la chaîne et devient détectable.
 */
/**
 * Dossier d'écart de caisse (chantier C5).
 *
 * Un écart de clôture (C3) ne se « corrige » pas : il devient un dossier à
 * instruire — constat → explication du livreur → décision (retenue,
 * remboursement, abandon) — avec une échéance à 7 jours.
 */
export type VarianceCaseStatus = 'OPEN' | 'EXPLAINED' | 'RESOLVED';
export type VarianceDecision = 'DEDUCTION' | 'REFUND' | 'WRITE_OFF';

export const VARIANCE_STATUS_LABELS: Record<VarianceCaseStatus, string> = {
  OPEN: 'À expliquer',
  EXPLAINED: 'À arbitrer',
  RESOLVED: 'Instruit',
};

export const VARIANCE_DECISION_LABELS: Record<VarianceDecision, string> = {
  DEDUCTION: 'Retenue sur règlement',
  REFUND: 'Remboursement par le livreur',
  WRITE_OFF: 'Abandon (perte)',
};

export interface CashVarianceCase {
  id: string;
  /** Référence du dossier : `EC-AAAA-NNNN`. */
  reference: string;
  courierId: string;
  courierName: string;
  closingId: string | null;
  closingReference: string | null;
  /** Mouvement `ADJUST` à l'origine du dossier. */
  movementId: string | null;
  businessDate: string;
  /** Signé : négatif = manquant, positif = excédent constaté. */
  amountXof: number;
  status: VarianceCaseStatus;
  detectedBy: string;
  detectedAt: string;
  /** Échéance d'instruction : 7 jours après le constat. */
  dueAt: string;
  explanation: string;
  explainedBy: string | null;
  explainedAt: string | null;
  decision: VarianceDecision | null;
  /** Montant effectivement imputé (≤ |écart|). */
  decisionXof: number;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  /** Référence de l'écriture au grand livre financier (abandon / retenue). */
  ledgerReference: string | null;
  /** Vrai tant que la retenue n'a pas été prélevée sur le règlement du livreur. */
  deductionPending: boolean;
  deductionSettledAt: string | null;
}

export type ReceiptStatus = 'ISSUED' | 'VOID';

export interface ReceiptLine {
  label: string;
  variantLabel: string;
  quantity: number;
  unitPriceXof: number;
  totalXof: number;
}

export interface Receipt {
  id: string;
  /** Numéro légal du reçu : `REC-AAAA-NNNNNN`, unique et séquentiel. */
  number: string;
  /** Rang dans la chaîne d'empreintes (1 = premier reçu). */
  sequence: number;
  orderId: string;
  orderReference: string;
  paymentId: string | null;
  courierId: string | null;
  /** « Reçu par » : le livreur qui a physiquement encaissé. */
  receivedBy: string;
  customerName: string;
  /** Téléphone masqué côté public (`+225 07 ** ** 01`). */
  customerPhone: string;
  commune: string;
  lines: ReceiptLine[];
  subtotalXof: number;
  deliveryFeeXof: number;
  discountXof: number;
  totalXof: number;
  amountPaidXof: number;
  changeGivenXof: number;
  paymentMethod: PaymentMethod;
  issuedAt: string;
  issuedBy: string;
  status: ReceiptStatus;
  voidedAt: string | null;
  voidReason: string;
  /** Code court à dicter au client pour vérifier le reçu par téléphone. */
  verificationCode: string;
  /** SHA-256 du contenu canonique du reçu. */
  hash: string;
  /** Empreinte du reçu précédent (chaîne). */
  previousHash: string;
}

export const RECEIPT_STATUS_LABELS: Record<ReceiptStatus, string> = {
  ISSUED: 'Émis',
  VOID: 'Annulé',
};

export type CashClosingStatus = 'OPEN' | 'PENDING_VALIDATION' | 'VALIDATED' | 'APPROVED';

export const CASH_CLOSING_LABELS: Record<CashClosingStatus, string> = {
  OPEN: 'Brouillon',
  PENDING_VALIDATION: 'À valider (caissier)',
  VALIDATED: 'Validée — accord superviseur requis',
  APPROVED: 'Clôturée',
};

/**
 * Clôture de caisse journalière (Z) d'un livreur — chantier C3.
 *
 * Cycle : `OPEN` (le caissier prépare, saisit le comptage) →
 * `PENDING_VALIDATION` (le livreur atteste) → `VALIDATED` (le caissier remet le
 * cash en caisse et solde le grand livre) → `APPROVED` (superviseur, obligatoire
 * dès qu'il y a un écart ; immédiat et automatique si l'écart est nul).
 *
 * Une clôture `APPROVED` est **verrouillée** : plus aucune écriture sur la
 * journée concernée.
 */
export interface CashClosing {
  id: string;
  /** Référence du Z, ex. `ZC-2026-0007`. */
  reference: string;
  courierId: string;
  courierName: string;
  /** Journée métier (YYYY-MM-DD, Africa/Abidjan). */
  businessDate: string;
  status: CashClosingStatus;
  /** Espèces attendues = solde du grand livre au moment de la préparation. */
  expectedXof: number;
  /** Espèces physiquement comptées et remises par le livreur. */
  countedXof: number;
  /** `countedXof - expectedXof` : négatif = manquant, positif = excédent. */
  varianceXof: number;
  varianceReason: string;
  /** Encaissements de la journée inclus dans la clôture. */
  collectedOnDateXof: number;
  movementIds: string[];
  preparedBy: string;
  preparedAt: string;
  submittedBy: string | null;
  submittedAt: string | null;
  validatedBy: string | null;
  validatedAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  /** Photo du bordereau signé (stockage privé). */
  signedSlipUrl: string | null;
  /** Dépôt bancaire auquel la clôture est rattachée (null tant que non déposée). */
  bankDepositId: string | null;
  note: string;
  /** Verrouillage définitif de la journée (posé à l'approbation). */
  lockedAt: string | null;
  createdAt: string;
}

/** Dépôt bancaire des espèces remises sur une journée (chantier C3). */
export interface BankDeposit {
  id: string;
  reference: string;
  /** Journée métier des clôtures déposées. */
  businessDate: string;
  amountXof: number;
  bankAccount: string;
  slipReference: string;
  closingIds: string[];
  depositedBy: string;
  depositedAt: string;
  note: string;
  createdAt: string;
}

export interface CashRegisterOverview {
  generatedAt: string;
  /** Seuil d'alerte « cash détenu trop longtemps » (heures). */
  staleAfterHours: number;
  totals: {
    balanceXof: number;
    collectedXof: number;
    remittedXof: number;
    adjustmentsXof: number;
    overLimitCount: number;
    suspendedCount: number;
    /** Taux d'écart global = |écarts| constatés / espèces remises × 100. */
    varianceRatePct: number;
    openVarianceCount: number;
    overdueVarianceCount: number;
    /** Retenues décidées et pas encore prélevées (C5). */
    pendingDeductionsXof: number;
    staleCount: number;
    couriersWithCash: number;
  };
  couriers: CourierCashPosition[];
  movements: CashMovement[];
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

/**
 * Encaissement en espèces d'une commande (anciennement `PaymentRecord`).
 *
 * Vocabulaire « caisse » et non « passerelle » : la plateforme n'encaisse qu'en
 * espèces, le livreur détient la trésorerie jusqu'à la remise. Voir docs/PAIEMENTS.md.
 */
export interface CashCollection {
  id: string;
  orderId: string;
  orderReference: string;
  method: PaymentMethodCode;
  expectedAmountXof: number;
  collectedAmountXof: number;
  paymentFeeXof: number;
  varianceXof: number;
  /**
   * Livreur en charge de l'encaissement (null si remise directe au bureau).
   * Base de la future caisse livreur (chantier C1).
   */
  courierId: string | null;
  /**
   * Personne ayant physiquement reçu les espèces (livreur ou caissier).
   * `null` tant que rien n'a été encaissé.
   */
  receivedBy: string | null;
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
  method: PaymentMethodCode;
  paymentReference: string;
  reason: string;
  status: 'PENDING' | 'COMPLETED';
  processedBy: string;
  createdAt: string;
  completedAt: string | null;
}

export type ReconciliationProvider = PaymentMethodCode | 'BANK';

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
  paymentMethod: PaymentMethodCode;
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
  paymentMethod: PaymentMethodCode;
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
    | 'REFUND'
    /** Perte pour espèces manquantes constatées et abandonnées (C5). */
    | 'SHORTAGE'
    /** Récupération d'un écart sur le règlement du livreur (C5). */
    | 'COURIER_PENALTY';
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
  entityType: 'COURIER' | 'RECEIPT' | 'VARIANCE_CASE' | 'SUPPLIER' | 'PRODUCT' | 'OFFER' | 'INVENTORY' | 'ORDER' | 'SUB_ORDER' | 'PAYMENT' | 'CASH' | 'CASH_CLOSING' | 'BANK_DEPOSIT' | 'SETTLEMENT' | 'EXPENSE' | 'REFUND' | 'RECONCILIATION' | 'SETTINGS' | 'CATEGORY' | 'BRAND' | 'USER';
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

export type CmsRouteTarget = 'home' | 'catalog' | 'track' | 'account';
export type CmsSectionKey =
  | 'hero'
  | 'categories'
  | 'features'
  | 'collections'
  | 'featured'
  | 'arrivals'
  | 'newsletter';
export type CmsFeatureIconKey =
  | 'check'
  | 'truck'
  | 'banknote'
  | 'rotate'
  | 'shield'
  | 'sparkles'
  | 'clock'
  | 'headphones';

export interface CmsNavTabConfig {
  id: CmsRouteTarget;
  label: string;
  visible: boolean;
}

export interface CmsCategoryOverride {
  categoryId: string;
  title?: string;
  description?: string;
  imageUrl?: string;
  visible: boolean;
  order: number;
}

export interface CmsCollectionItem {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  description: string;
  imageUrl: string;
  ctaLabel: string;
  targetCategoryId: string; // 'ALL' ou id de catégorie
  productIds?: string[]; // Produits sélectionnés dans la collection
  visible: boolean;
}

export interface CmsFeatureItem {
  id: string;
  icon: CmsFeatureIconKey;
  title: string;
  description: string;
}

export interface MarketplaceCmsConfig {
  announcementBar: {
    enabled: boolean;
    text: string;
    ctaLabel: string;
    ctaTarget: CmsRouteTarget;
  };
  navigation: {
    brandTagline: string;
    showDarkModeToggle: boolean;
    tabs: CmsNavTabConfig[];
  };
  sectionsOrder: CmsSectionKey[];
  sectionsEnabled: Record<CmsSectionKey, boolean>;
  hero: {
    badge: string;
    title: string;
    subtitle: string;
    imageUrl: string;
    imageAlt: string;
    primaryCtaLabel: string;
    primaryCtaTarget: CmsRouteTarget;
    primaryCtaStyle?: 'solid' | 'teal' | 'white' | 'outline';
    primaryCtaShowIcon?: boolean;
    primaryCtaCategoryId?: string;
    secondaryCtaLabel: string;
    secondaryCtaTarget: CmsRouteTarget;
    secondaryCtaStyle?: 'link' | 'outline' | 'soft';
    secondaryCtaCategoryId?: string;
    layout?: 'split' | 'split_reversed' | 'background';
    contentAlign?: 'left' | 'center';
    titleSize?: 'normal' | 'large' | 'xlarge';
    themeVariant?: 'light' | 'dark' | 'teal';
    imagePosition?: 'center' | 'top' | 'bottom' | 'left' | 'right';
    overlayOpacity?: number;
    minHeight?: 'compact' | 'standard' | 'tall';
    highlights?: string[];
  };
  categoriesSection: {
    title: string;
    subtitle: string;
    ctaLabel: string;
    cardCtaLabel?: string;
    overrides: CmsCategoryOverride[];
  };
  collectionsSection: {
    title: string;
    subtitle: string;
    ctaLabel: string;
    columns?: 'auto' | '2' | '3';
    items: CmsCollectionItem[];
  };
  featuresSection: {
    title: string;
    subtitle: string;
    items: CmsFeatureItem[];
  };
  featuredSection: {
    title: string;
    subtitle: string;
    ctaLabel: string;
    maxItems: number;
  };
  arrivalsSection: {
    eyebrow: string;
    title: string;
    ctaLabel: string;
    maxItems: number;
  };
  newsletterSection: {
    eyebrow: string;
    title: string;
    description: string;
    placeholder: string;
    buttonLabel: string;
    interestLabel: string;
  };
  footer: {
    tagline: string;
    address: string;
    phone: string;
    whatsapp: string;
    email: string;
    paymentNoticeTitle: string;
    paymentLine1: string;
    paymentLine2: string;
    currencyNote: string;
    copyright: string;
    bottomNotice: string;
    showAdminLink: boolean;
  };
  updatedAt?: string;
}

export const BUILTIN_STOREFRONT_IMAGES: Array<{ url: string; label: string; category: string }> = [
  {
    url: '/src/assets/images/marketplace_hero_abidjan_1797968745449.webp',
    label: 'Bannière principale Abidjan',
    category: 'Hero',
  },
  {
    url: '/src/assets/images/product_earbuds_tws_1797967149924.webp',
    label: 'Écouteurs TWS sans fil',
    category: 'Tech',
  },
  {
    url: '/src/assets/images/product_powerbank_20k_1797968746513.webp',
    label: 'Batterie externe 20 000 mAh',
    category: 'Tech',
  },
  {
    url: '/src/assets/images/product_charger_usbc_1797967149262.webp',
    label: 'Chargeur rapide USB-C',
    category: 'Tech',
  },
  {
    url: '/src/assets/images/product_sac_mode_1797967152469.webp',
    label: 'Sac mode éditorial',
    category: 'Mode',
  },
  {
    url: '/src/assets/images/product_sneakers_mode_1797967149281.webp',
    label: 'Sneakers urbaines',
    category: 'Mode',
  },
  {
    url: '/src/assets/images/product_serum_beaute_1797967149829.webp',
    label: 'Sérum beauté éclat',
    category: 'Beauté',
  },
  {
    url: '/src/assets/images/product_shea_cream_1797968746769.webp',
    label: 'Crème karité naturelle',
    category: 'Beauté',
  },
];

export const CMS_SECTION_LABELS: Record<CmsSectionKey, string> = {
  hero: 'Hero & bannière principale',
  categories: 'Catégories avec images',
  features: 'Engagements & réassurance',
  collections: 'Collections éditoriales',
  featured: 'Sélection vedette',
  arrivals: 'Nouveaux arrivages',
  newsletter: 'Newsletter & alertes',
};

export const DEFAULT_CMS_SECTIONS_ORDER: CmsSectionKey[] = [
  'hero',
  'categories',
  'features',
  'collections',
  'featured',
  'arrivals',
  'newsletter',
];

export function isSafeCmsUrl(raw: string | undefined | null): boolean {
  const val = (raw ?? '').trim();
  if (!val) return true;
  if (val.startsWith('/') && !val.startsWith('//')) return true;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const DEFAULT_MARKETPLACE_CMS: MarketplaceCmsConfig = {
  announcementBar: {
    enabled: false,
    text: 'Livraison express à Abidjan · Paiement en espèces à la livraison, à confirmation de stock.',
    ctaLabel: 'Voir le catalogue',
    ctaTarget: 'catalog',
  },
  navigation: {
    brandTagline: 'Abidjan',
    showDarkModeToggle: true,
    tabs: [
      { id: 'home', label: 'Accueil', visible: true },
      { id: 'catalog', label: 'Catalogue', visible: true },
      { id: 'track', label: 'Suivi', visible: true },
      { id: 'account', label: 'Mon compte', visible: true },
    ],
  },
  sectionsOrder: [...DEFAULT_CMS_SECTIONS_ORDER],
  sectionsEnabled: {
    hero: true,
    categories: true,
    features: true,
    collections: true,
    featured: true,
    arrivals: true,
    newsletter: true,
  },
  hero: {
    badge: 'Abidjan · Sélection vérifiée · FCFA',
    title: 'L’essentiel tech, mode et soins livré chez vous',
    subtitle:
      'Parcourez librement, réservez votre panier, puis connectez-vous pour valider votre livraison. Chaque article est confirmé auprès de nos commerçants partenaires avant départ.',
    imageUrl: '/src/assets/images/marketplace_hero_abidjan_1797968745449.webp',
    imageAlt: 'Sélection accessoires téléphones, mode et soins BabiSource à Abidjan',
    primaryCtaLabel: 'Explorer le catalogue',
    primaryCtaTarget: 'catalog',
    primaryCtaStyle: 'solid',
    primaryCtaShowIcon: true,
    primaryCtaCategoryId: 'ALL',
    secondaryCtaLabel: 'Suivre un colis',
    secondaryCtaTarget: 'track',
    secondaryCtaStyle: 'link',
    secondaryCtaCategoryId: 'ALL',
    layout: 'split',
    contentAlign: 'left',
    titleSize: 'large',
    themeVariant: 'light',
    imagePosition: 'center',
    overlayOpacity: 55,
    minHeight: 'standard',
    highlights: [],
  },
  categoriesSection: {
    title: 'Catégories',
    subtitle: 'Explorez nos univers sélectionnés et livrés à Abidjan.',
    ctaLabel: 'Tout parcourir',
    cardCtaLabel: 'Explorer',
    overrides: [],
  },
  collectionsSection: {
    title: 'Collections du moment',
    subtitle: 'Des sélections thématiques pensées pour votre quotidien à Abidjan.',
    ctaLabel: 'Explorer la boutique',
    columns: 'auto',
    items: [
      {
        id: 'col-tech-nomade',
        badge: 'Sélection Tech',
        title: 'Essentiels nomades',
        subtitle: 'Autonomie & audio sans fil',
        description:
          'Batteries longue durée, charge rapide USB-C et écouteurs fiables pour rester connecté entre Cocody, Plateau et Marcory.',
        imageUrl: '/src/assets/images/product_earbuds_tws_1797967149924.webp',
        ctaLabel: 'Voir la collection',
        targetCategoryId: 'ALL',
        productIds: [],
        visible: true,
      },
      {
        id: 'col-style-urbain',
        badge: 'Capsule Mode',
        title: 'Allure urbaine Abidjan',
        subtitle: 'Sacs & silhouettes du quotidien',
        description:
          'Des pièces polyvalentes choisies auprès de boutiques partenaires vérifiées, prêtes à être livrées sur créneau.',
        imageUrl: '/src/assets/images/product_sac_mode_1797967152469.webp',
        ctaLabel: 'Découvrir',
        targetCategoryId: 'ALL',
        productIds: [],
        visible: true,
      },
      {
        id: 'col-rituel-soin',
        badge: 'Beauté & Soin',
        title: 'Rituels karité & éclat',
        subtitle: 'Formules douces & traçables',
        description:
          'Soins vérifiés avant mise en ligne (lot, origine et date) pour hydrater et sublimer votre peau au quotidien.',
        imageUrl: '/src/assets/images/product_shea_cream_1797968746769.webp',
        ctaLabel: 'Explorer les soins',
        targetCategoryId: 'ALL',
        productIds: [],
        visible: true,
      },
    ],
  },
  featuresSection: {
    title: 'Pourquoi commander sur BabiSource',
    subtitle: 'Un fonctionnement clair conçu pour les achats du quotidien à Abidjan.',
    items: [
      {
        id: 'feat-stock',
        icon: 'check',
        title: 'Disponibilité vérifiée',
        description:
          'Aucune expédition à l’aveugle : nous confirmons le stock réel avec nos partenaires avant le départ du livreur.',
      },
      {
        id: 'feat-delivery',
        icon: 'truck',
        title: 'Livraison Abidjan transparente',
        description:
          'Tarif affiché selon votre commune, créneau au choix et code de confirmation à 4 chiffres à la remise du colis.',
      },
      {
        id: 'feat-payment',
        icon: 'banknote',
        title: 'Paiement en espèces',
        description:
          'Réglez en espèces à la livraison (avec monnaie préparée) ou par Wave, Orange Money, MTN MoMo et Moov Money.',
      },
      {
        id: 'feat-returns',
        icon: 'rotate',
        title: 'Retours sous 3 jours',
        description:
          'Un article ne correspond pas ? Notre service client encadre l’échange ou le retour en toute transparence.',
      },
    ],
  },
  featuredSection: {
    title: 'Collection sélectionnée',
    subtitle: 'Nos articles mis en avant, disponibles à la commande sur Abidjan.',
    ctaLabel: 'Voir tout le catalogue',
    maxItems: 6,
  },
  arrivalsSection: {
    eyebrow: 'Mis en ligne récemment',
    title: 'Nouveaux arrivages',
    ctaLabel: 'Voir les nouveautés',
    maxItems: 3,
  },
  newsletterSection: {
    eyebrow: 'Alertes arrivages · Abidjan',
    title: 'Ne manquez aucun nouvel arrivage',
    description:
      'Recevez nos sélections vérifiées, baisses de prix en FCFA et réassorts disponibles chez nos partenaires. Désinscription en un clic, zéro spam.',
    placeholder: 'votre@email.com',
    buttonLabel: 'S’inscrire',
    interestLabel: 'Centre d’intérêt :',
  },
  footer: {
    tagline:
      'Marketplace multi-partenaires à Abidjan. Chaque commande est confirmée auprès de nos commerçants partenaires avant départ du livreur.',
    address: 'Abidjan, Côte d’Ivoire · Africa/Abidjan',
    phone: '+225 · Support commandes & suivi',
    whatsapp: '',
    email: '',
    paymentNoticeTitle: 'Paiements & confiance',
    paymentLine1: 'Espèces à la livraison (COD) avec monnaie préparée sur demande.',
    paymentLine2: 'Wave · Orange Money · MTN MoMo · Moov Money après confirmation de stock.',
    currencyNote: 'Devise unique : FCFA (XOF)',
    copyright: '© 2026 BabiSource. Tous droits réservés.',
    bottomNotice: 'Livraison à domicile sur Abidjan · Paiement sécurisé & espèces',
    showAdminLink: true,
  },
};

export function mergeMarketplaceCms(raw?: Partial<MarketplaceCmsConfig> | null): MarketplaceCmsConfig {
  const base = DEFAULT_MARKETPLACE_CMS;
  if (!raw || typeof raw !== 'object') {
    return {
      ...base,
      sectionsOrder: [...base.sectionsOrder],
      sectionsEnabled: { ...base.sectionsEnabled },
      navigation: { ...base.navigation, tabs: base.navigation.tabs.map((t) => ({ ...t })) },
      categoriesSection: { ...base.categoriesSection, overrides: [] },
      collectionsSection: {
        ...base.collectionsSection,
        items: base.collectionsSection.items.map((c) => ({
          ...c,
          productIds: Array.isArray(c.productIds) ? [...c.productIds] : [],
        })),
      },
      featuresSection: { ...base.featuresSection, items: base.featuresSection.items.map((f) => ({ ...f })) },
    };
  }

  const incomingOrder = Array.isArray(raw.sectionsOrder)
    ? raw.sectionsOrder.filter((k): k is CmsSectionKey => DEFAULT_CMS_SECTIONS_ORDER.includes(k))
    : [];
  const sectionsOrder: CmsSectionKey[] = Array.from(new Set([...incomingOrder, ...DEFAULT_CMS_SECTIONS_ORDER]));

  const tabsById = new Map<CmsRouteTarget, CmsNavTabConfig>();
  for (const def of base.navigation.tabs) tabsById.set(def.id, { ...def });
  if (Array.isArray(raw.navigation?.tabs)) {
    for (const t of raw.navigation.tabs) {
      if (t && tabsById.has(t.id)) {
        tabsById.set(t.id, {
          id: t.id,
          label: typeof t.label === 'string' && t.label.trim() ? t.label.trim() : tabsById.get(t.id)!.label,
          visible: typeof t.visible === 'boolean' ? t.visible : true,
        });
      }
    }
  }
  const orderedTabs: CmsNavTabConfig[] = [];
  if (Array.isArray(raw.navigation?.tabs)) {
    for (const t of raw.navigation.tabs) {
      if (t && tabsById.has(t.id) && !orderedTabs.some((o) => o.id === t.id)) {
        orderedTabs.push(tabsById.get(t.id)!);
      }
    }
  }
  for (const def of base.navigation.tabs) {
    if (!orderedTabs.some((o) => o.id === def.id)) orderedTabs.push(tabsById.get(def.id)!);
  }

  return {
    announcementBar: { ...base.announcementBar, ...(raw.announcementBar || {}) },
    navigation: {
      brandTagline: raw.navigation?.brandTagline ?? base.navigation.brandTagline,
      showDarkModeToggle: raw.navigation?.showDarkModeToggle ?? base.navigation.showDarkModeToggle,
      tabs: orderedTabs,
    },
    sectionsOrder,
    sectionsEnabled: { ...base.sectionsEnabled, ...(raw.sectionsEnabled || {}) },
    hero: {
      ...base.hero,
      ...(raw.hero || {}),
      highlights: Array.isArray(raw.hero?.highlights)
        ? raw.hero!.highlights.filter((h): h is string => typeof h === 'string')
        : [...(base.hero.highlights || [])],
    },
    categoriesSection: {
      title: raw.categoriesSection?.title ?? base.categoriesSection.title,
      subtitle: raw.categoriesSection?.subtitle ?? base.categoriesSection.subtitle,
      ctaLabel: raw.categoriesSection?.ctaLabel ?? base.categoriesSection.ctaLabel,
      cardCtaLabel: raw.categoriesSection?.cardCtaLabel ?? 'Explorer',
      overrides: Array.isArray(raw.categoriesSection?.overrides)
        ? raw.categoriesSection.overrides.map((o) => ({ ...o }))
        : [],
    },
    collectionsSection: {
      title: raw.collectionsSection?.title ?? base.collectionsSection.title,
      subtitle: raw.collectionsSection?.subtitle ?? base.collectionsSection.subtitle,
      ctaLabel: raw.collectionsSection?.ctaLabel ?? base.collectionsSection.ctaLabel,
      columns: raw.collectionsSection?.columns ?? 'auto',
      items: Array.isArray(raw.collectionsSection?.items)
        ? raw.collectionsSection.items.map((c) => ({
            ...c,
            productIds: Array.isArray(c.productIds)
              ? c.productIds.filter((pid): pid is string => typeof pid === 'string')
              : [],
          }))
        : base.collectionsSection.items.map((c) => ({ ...c, productIds: [] })),
    },
    featuresSection: {
      title: raw.featuresSection?.title ?? base.featuresSection.title,
      subtitle: raw.featuresSection?.subtitle ?? base.featuresSection.subtitle,
      items: Array.isArray(raw.featuresSection?.items)
        ? raw.featuresSection.items.map((f) => ({ ...f }))
        : base.featuresSection.items.map((f) => ({ ...f })),
    },
    featuredSection: { ...base.featuredSection, ...(raw.featuredSection || {}) },
    arrivalsSection: { ...base.arrivalsSection, ...(raw.arrivalsSection || {}) },
    newsletterSection: { ...base.newsletterSection, ...(raw.newsletterSection || {}) },
    footer: { ...base.footer, ...(raw.footer || {}) },
    updatedAt: raw.updatedAt,
  };
}

export interface AppSettings {
  platformName: string;
  country: string;
  currency: 'XOF';
  timezone: 'Africa/Abidjan';
  phonePrefix: '+225';
  defaultAttributionMode: AttributionMode;
  requireHumanValidationBeforeDispatch: boolean;
  defaultStockValidityHours: number;
  /**
   * Ancien réglage des frais Mobile Money — supprimé du modèle.
   * Toléré en lecture dans les états JSON existants, nettoyé au chargement
   * (voir `ensureCatalogDefaults` dans server/store.ts).
   */
  mobileMoneyFeePct?: Record<string, number>;
  /** Seul `['COD']` est valide : les espèces à la livraison. */
  enabledPaymentMethods: PaymentMethod[];
  multiSupplierShippingRule: 'PER_SUBORDER' | 'GROUPED_FLAT';
  returnPolicyDays: number;
  /** Seuil d'alerte « espèces détenues par un livreur » (heures, défaut 24). */
  cashHeldAlertHours?: number;
  activeDemoRole: RoleCode;
  attributionRules?: AttributionRules;
  marketplaceCms?: MarketplaceCmsConfig;
}

export interface PaymentWebhookEventRecord {
  id: string;
  providerId: string;
  eventId: string;
  reference: string;
  amountXof: number;
  currency: string;
  outcome:
    | 'CONFIRMED'
    | 'DUPLICATE'
    | 'REJECTED_AMOUNT'
    | 'REJECTED_CURRENCY'
    | 'UNKNOWN_REF'
    | 'IGNORED_STATUS';
  note: string;
  receivedAt: string;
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
  payments: CashCollection[];
  /** Grand livre du cash physique détenu par les livreurs (chantier C1). */
  cashMovements: CashMovement[];
  /** Clôtures de caisse journalières (Z) — chantier C3. */
  cashClosings: CashClosing[];
  /** Dépôts bancaires des remises — chantier C3. */
  bankDeposits: BankDeposit[];
  /** Reçus d'encaissement numérotés et chaînés — chantier C4. */
  receipts: Receipt[];
  /** Dossiers d'écart de caisse (manquants/excédents) — chantier C5. */
  varianceCases: CashVarianceCase[];
  settlements: SupplierSettlement[];
  expenses: ExpenseRecord[];
  refunds?: RefundRecord[];
  reconciliations?: ReconciliationRecord[];
  webhookEvents?: PaymentWebhookEventRecord[];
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
  /** Espèces encaissées mais pas encore remises au bureau (caisse livreurs). */
  cashInTransitXof: number;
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

export const PAYMENT_METHOD_LABELS: Record<PaymentMethodCode, string> = {
  COD: 'Espèces à la livraison',
  WAVE: 'Wave (historique)',
  ORANGE_MONEY: 'Orange Money (historique)',
  MTN_MOMO: 'MTN MoMo (historique)',
  MOOV_MONEY: 'Moov Money (historique)',
};

/** Le seul moyen de paiement proposé à la vente. */
export const ACTIVE_PAYMENT_METHODS: readonly PaymentMethod[] = ['COD'] as const;

export function isActivePaymentMethod(value: unknown): value is PaymentMethod {
  return value === 'COD';
}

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
