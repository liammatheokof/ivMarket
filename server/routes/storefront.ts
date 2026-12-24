import express from 'express';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import {
  ALLOWED_SUBORDER_TRANSITIONS,
  DISPUTE_CATEGORY_LABELS,
  ORDER_STATUS_LABELS,
  mergeMarketplaceCms,
  type DisputeCategory,
  type OrderStatus,
  type PaymentMethod,
} from '../../shared/types.ts';
import { generateId, loadState, withTransaction } from '../store.ts';
import { availableToSell, isOfferStale, recomputeOrderOverallStatus } from '../engine.ts';
import { pushAudit } from '../lib/audit.ts';
import { checkRateLimit } from '../middleware/auth.ts';
import {
  changeCustomerPassword,
  extractBearerCustomer,
  getCustomerReadNotificationIds,
  issueCustomerSessionToken,
  markCustomerNotificationsRead,
  registerCustomer,
  revokeCustomerSessionFromRequest,
  updateCustomerProfile,
  verifyCustomerCredentials,
} from '../lib/customerAuth.ts';
import {
  deleteCustomerReview,
  getAllProductReviewSummaries,
  getProductReviewsPayload,
  upsertCustomerReview,
} from '../lib/reviews.ts';

export const storefrontRouter = express.Router();

type PublicAvailability = 'IN_STOCK' | 'LOW_STOCK' | 'TO_CONFIRM' | 'OUT_OF_STOCK';

function normalizePhoneDigits(phone: string): string {
  return phone.replace(/[^\d]/g, '');
}

function phonesMatch(stored: string, provided: string): boolean {
  const a = normalizePhoneDigits(stored);
  const b = normalizePhoneDigits(provided);
  if (a.length < 8 || b.length < 8) return false;
  return a === b || a.slice(-8) === b.slice(-8);
}

function computePublicAvailability(productId: string, state: ReturnType<typeof loadState>): {
  availability: PublicAvailability;
  estimatedDelayHours: number | null;
} {
  const activeOffers = state.offers.filter((o) => {
    if (o.productId !== productId || !o.isActive) return false;
    const sup = state.suppliers.find((s) => s.id === o.supplierId);
    return sup?.status === 'ACTIVE';
  });

  if (activeOffers.length === 0) {
    return { availability: 'OUT_OF_STOCK', estimatedDelayHours: null };
  }

  let bestDelay: number | null = null;
  let hasVerifiedInStock = false;
  let hasLowStock = false;
  let hasToConfirm = false;

  for (const offer of activeOffers) {
    if (bestDelay === null || offer.preparationDelayHours < bestDelay) {
      bestDelay = offer.preparationDelayHours;
    }
    const stale = isOfferStale(offer, state);
    const free = availableToSell(offer);
    if (!stale && offer.stockStatus === 'AVAILABLE' && free > 5) {
      hasVerifiedInStock = true;
    } else if (!stale && (offer.stockStatus === 'LOW_STOCK' || (free > 0 && free <= 5))) {
      hasLowStock = true;
    } else if (offer.stockStatus === 'TO_CONFIRM' || stale || offer.declaredQty > 0) {
      hasToConfirm = true;
    }
  }

  const availability: PublicAvailability = hasVerifiedInStock
    ? 'IN_STOCK'
    : hasLowStock
      ? 'LOW_STOCK'
      : hasToConfirm
        ? 'TO_CONFIRM'
        : 'OUT_OF_STOCK';

  return { availability, estimatedDelayHours: bestDelay };
}

storefrontRouter.get('/catalog', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const state = loadState();
  const reviewSummaries = getAllProductReviewSummaries();
  const publishedProducts = state.products
    .filter((p) => p.publicationStatus === 'PUBLISHED')
    .map((p) => {
      const cat = state.categories.find((c) => c.id === p.categoryId);
      const { availability, estimatedDelayHours } = computePublicAvailability(p.id, state);
      const revSummary = reviewSummaries.get(p.id);
      // Projection publique stricte : JAMAIS de prix d'achat, fournisseur ou marge
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        slug: p.slug,
        description: p.description,
        categoryId: p.categoryId,
        categoryName: cat?.name || 'Catalogue',
        categorySlug: cat?.slug || 'catalogue',
        brand: p.brand,
        condition: p.condition,
        specifications: p.specifications,
        variants: p.variants,
        publicPriceXof: p.publicPriceXof,
        compareAtPriceXof: p.compareAtPriceXof,
        featured: p.featured,
        imageUrl: p.imageAuthorized ? p.imageUrl : null,
        availability,
        estimatedDelayHours,
        ratingAverage: revSummary?.averageRating ?? null,
        reviewCount: revSummary?.reviewCount ?? 0,
        createdAt: p.createdAt,
      };
    });

  const categories = state.categories
    .filter((c) => c.isActive)
    .map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description,
      productCount: publishedProducts.filter((p) => p.categoryId === c.id).length,
    }));

  const deliveryZones = state.deliveryZones
    .filter((z) => z.isActive)
    .map((z) => ({
      id: z.id,
      commune: z.commune,
      customerFeeXof: z.customerFeeXof,
      estimatedDelayLabel: `env. ${z.estimatedDelayHours} h`,
    }));

  res.json({
    platform: {
      name: state.settings.platformName,
      returnPolicyDays: state.settings.returnPolicyDays,
      multiSupplierShippingRule: state.settings.multiSupplierShippingRule,
    },
    cms: mergeMarketplaceCms(state.settings.marketplaceCms),
    categories,
    products: publishedProducts,
    deliveryZones,
    paymentMethods: state.settings.enabledPaymentMethods,
  });
});

const DELIVERY_SLOT_LABELS = {
  ASAP: 'Dès que possible',
  MORNING: 'Matin (8h–12h)',
  AFTERNOON: 'Après-midi (12h–17h)',
  EVENING: 'Soir (17h–20h)',
} as const;

type DeliverySlot = keyof typeof DELIVERY_SLOT_LABELS;

const orderIdempotencyCache = new Map<string, { receipt: Record<string, unknown>; expiresAt: number }>();

function pruneIdempotencyCache() {
  const now = Date.now();
  for (const [key, val] of orderIdempotencyCache.entries()) {
    if (val.expiresAt <= now) orderIdempotencyCache.delete(key);
  }
}

function normalizeIvoryCoastPhone(raw: string): string | null {
  let digits = normalizePhoneDigits(raw);
  if (digits.startsWith('00225')) digits = digits.slice(5);
  else if (digits.startsWith('225') && digits.length >= 11) digits = digits.slice(3);

  // Rejette les numéros factices à chiffres identiques (ex: 0000000000)
  if (/^(\d)\1{7,}$/.test(digits)) return null;

  // Format Côte d'Ivoire (10 chiffres depuis la numérotation PNN : 01, 05, 07, 21, 25, 27)
  if (digits.length === 10 && /^(01|05|07|21|25|27)/.test(digits)) {
    return `+225 ${digits.slice(0, 2)} ${digits.slice(2, 4)} ${digits.slice(4, 6)} ${digits.slice(6, 8)} ${digits.slice(8, 10)}`;
  }

  return null;
}

function formatMaskedPhone(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 4) return '••••';
  return `•••• ${digits.slice(-4)}`;
}

interface RawCartLine {
  productId: string;
  variantLabel?: string;
  quantity: number;
  clientUnitPriceXof?: number;
}

function mergeCartLines(lines: RawCartLine[]): RawCartLine[] {
  const map = new Map<string, RawCartLine>();
  for (const line of lines) {
    const label = (line.variantLabel || 'Standard').trim() || 'Standard';
    const key = `${line.productId}::${label}`;
    const existing = map.get(key);
    if (existing) {
      existing.quantity = Math.min(20, existing.quantity + line.quantity);
    } else {
      map.set(key, {
        productId: line.productId,
        variantLabel: label,
        quantity: Math.min(20, Math.max(1, line.quantity)),
        clientUnitPriceXof: line.clientUnitPriceXof,
      });
    }
  }
  return Array.from(map.values());
}

function buildCartQuote(
  rawItems: RawCartLine[],
  commune: string | undefined,
  state: ReturnType<typeof loadState>
) {
  const merged = mergeCartLines(rawItems);
  const lines = merged.map((line) => {
    const prod = state.products.find(
      (p) => p.id === line.productId && p.publicationStatus === 'PUBLISHED'
    );
    if (!prod) {
      return {
        productId: line.productId,
        variantLabel: line.variantLabel || 'Standard',
        name: 'Article retiré du catalogue',
        brand: '',
        imageUrl: null as string | null,
        quantity: line.quantity,
        unitPriceXof: line.clientUnitPriceXof || 0,
        previousUnitPriceXof: line.clientUnitPriceXof ?? null,
        lineTotalXof: 0,
        availability: 'OUT_OF_STOCK' as PublicAvailability,
        estimatedDelayHours: null as number | null,
        status: 'UNAVAILABLE' as const,
        message: 'Cet article n’est plus publié dans la boutique. Retirez-le pour continuer.',
      };
    }

    const { availability, estimatedDelayHours } = computePublicAvailability(prod.id, state);
    const matchedVariant =
      prod.variants.length === 0
        ? line.variantLabel || 'Standard'
        : prod.variants.find((v) => v.label.toLowerCase() === (line.variantLabel || '').toLowerCase())?.label ||
          null;

    if (!matchedVariant) {
      return {
        productId: prod.id,
        variantLabel: line.variantLabel || 'Standard',
        name: prod.name,
        brand: prod.brand,
        imageUrl: prod.imageAuthorized ? prod.imageUrl : null,
        quantity: line.quantity,
        unitPriceXof: prod.publicPriceXof,
        previousUnitPriceXof: line.clientUnitPriceXof ?? null,
        lineTotalXof: 0,
        availability,
        estimatedDelayHours,
        status: 'INVALID_VARIANT' as const,
        message: 'La variante sélectionnée n’existe plus. Choisissez une autre variante.',
      };
    }

    const priceChanged =
      typeof line.clientUnitPriceXof === 'number' &&
      line.clientUnitPriceXof > 0 &&
      line.clientUnitPriceXof !== prod.publicPriceXof;

    if (availability === 'OUT_OF_STOCK') {
      return {
        productId: prod.id,
        variantLabel: matchedVariant,
        name: prod.name,
        brand: prod.brand,
        imageUrl: prod.imageAuthorized ? prod.imageUrl : null,
        quantity: line.quantity,
        unitPriceXof: prod.publicPriceXof,
        previousUnitPriceXof: line.clientUnitPriceXof ?? null,
        lineTotalXof: 0,
        availability,
        estimatedDelayHours,
        status: 'OUT_OF_STOCK' as const,
        message: 'Temporairement indisponible. Retirez cet article pour valider votre commande.',
      };
    }

    return {
      productId: prod.id,
      variantLabel: matchedVariant,
      name: prod.name,
      brand: prod.brand,
      imageUrl: prod.imageAuthorized ? prod.imageUrl : null,
      quantity: line.quantity,
      unitPriceXof: prod.publicPriceXof,
      previousUnitPriceXof: priceChanged ? line.clientUnitPriceXof! : null,
      lineTotalXof: prod.publicPriceXof * line.quantity,
      availability,
      estimatedDelayHours,
      status: priceChanged ? ('PRICE_CHANGED' as const) : ('OK' as const),
      message: priceChanged
        ? `Tarif mis à jour : ${prod.publicPriceXof} FCFA l’unité.`
        : availability === 'TO_CONFIRM'
          ? 'Disponibilité confirmée par notre équipe avant départ du livreur.'
          : null,
    };
  });

  const validLines = lines.filter((l) => l.status === 'OK' || l.status === 'PRICE_CHANGED');
  const subtotalXof = validLines.reduce((sum, l) => sum + l.lineTotalXof, 0);
  const totalUnits = validLines.reduce((sum, l) => sum + l.quantity, 0);
  const parcelCount = validLines.length;

  const zone = commune
    ? state.deliveryZones.find((z) => z.isActive && z.commune.toLowerCase() === commune.trim().toLowerCase()) || null
    : null;

  const feeRule = state.settings.multiSupplierShippingRule;
  const deliveryFeeXof =
    zone && parcelCount > 0
      ? feeRule === 'PER_SUBORDER'
        ? zone.customerFeeXof * parcelCount
        : zone.customerFeeXof
      : 0;

  return {
    lines,
    subtotalXof,
    totalUnits,
    parcelCount,
    shippingRule: feeRule,
    zone: zone
      ? {
          id: zone.id,
          commune: zone.commune,
          customerFeeXof: zone.customerFeeXof,
          estimatedDelayLabel: `env. ${zone.estimatedDelayHours} h`,
        }
      : null,
    deliveryFeeXof,
    totalXof: subtotalXof + deliveryFeeXof,
    hasBlockingIssues: lines.some(
      (l) => l.status === 'UNAVAILABLE' || l.status === 'OUT_OF_STOCK' || l.status === 'INVALID_VARIANT'
    ),
    hasPriceChanges: lines.some((l) => l.status === 'PRICE_CHANGED'),
    cashOnDeliveryEnabled: state.settings.enabledPaymentMethods.includes('COD'),
  };
}

storefrontRouter.post('/cart/quote', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-quote:${ip}`)) {
    res.status(429).json({ error: 'Trop de vérifications du panier. Patientez quelques instants.' });
    return;
  }

  const schema = z.object({
    commune: z.string().trim().max(60).optional(),
    items: z
      .array(
        z.object({
          productId: z.string().min(1).max(80),
          variantLabel: z.string().trim().max(80).optional().default('Standard'),
          quantity: z.coerce.number().int().min(1).max(20),
          clientUnitPriceXof: z.coerce.number().int().min(0).max(50_000_000).optional(),
        })
      )
      .max(20),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Contenu du panier invalide.' });
    return;
  }

  const state = loadState();
  res.json(buildCartQuote(parsed.data.items, parsed.data.commune, state));
});

storefrontRouter.post('/auth/register', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-reg:${ip}`)) {
    res.status(429).json({ error: 'Trop de tentatives d’inscription. Réessayez dans quelques minutes.' });
    return;
  }

  const schema = z
    .object({
      fullName: z.string().trim().min(2, 'Veuillez saisir votre nom complet (2 caractères minimum).').max(120),
      email: z.string().trim().toLowerCase().email('Veuillez saisir une adresse e-mail valide.').max(160),
      phone: z.string().trim().min(8, 'Numéro de téléphone invalide.').max(30),
      commune: z.string().trim().max(60).optional().default('Cocody'),
      password: z
        .string()
        .min(8, 'Le mot de passe doit contenir au moins 8 caractères.')
        .max(128),
      passwordConfirm: z.string().min(1, 'Veuillez confirmer votre mot de passe.'),
    })
    .refine((d) => d.password === d.passwordConfirm, {
      message: 'Les mots de passe ne correspondent pas.',
      path: ['passwordConfirm'],
    });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Vérifiez vos informations d’inscription.',
      fieldErrors,
    });
    return;
  }

  const normalizedPhone = normalizeIvoryCoastPhone(parsed.data.phone);
  if (!normalizedPhone) {
    res.status(400).json({
      error: 'Saisissez un numéro ivoirien valide à 10 chiffres (ex : 07 01 02 03 04).',
      fieldErrors: { phone: 'Numéro ivoirien à 10 chiffres attendu (01, 05, 07, 21, 25 ou 27).' },
    });
    return;
  }

  try {
    const customer = registerCustomer({
      fullName: parsed.data.fullName,
      email: parsed.data.email,
      phone: normalizedPhone,
      commune: parsed.data.commune || 'Cocody',
      password: parsed.data.password,
    });
    const token = issueCustomerSessionToken(customer);
    res.status(201).json({ token, customer });
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string; fieldErrors?: Record<string, string> };
    res.status(e.status || 500).json({
      error: e.message || 'Impossible de créer le compte.',
      ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}),
    });
  }
});

storefrontRouter.post('/auth/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-login:${ip}`)) {
    res.status(429).json({ error: 'Trop de tentatives de connexion. Réessayez dans quelques minutes.' });
    return;
  }

  const schema = z.object({
    email: z.string().trim().toLowerCase().email('Adresse e-mail invalide.').max(160),
    password: z.string().min(1, 'Veuillez saisir votre mot de passe.').max(128),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Identifiants invalides.',
    });
    return;
  }

  const customer = verifyCustomerCredentials(parsed.data.email, parsed.data.password);
  if (!customer) {
    res.status(401).json({ error: 'Adresse e-mail ou mot de passe incorrect.' });
    return;
  }

  const token = issueCustomerSessionToken(customer);
  res.json({ token, customer });
});

storefrontRouter.post('/auth/logout', (req, res) => {
  revokeCustomerSessionFromRequest(req);
  res.json({ ok: true });
});

storefrontRouter.get('/auth/me', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Session client requise.' });
    return;
  }
  res.json({ customer });
});

storefrontRouter.get('/account/orders', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Connectez-vous pour consulter vos commandes.' });
    return;
  }

  const state = loadState();
  const marker = `Compte : ${customer.email}`;
  const orders = state.orders
    .filter((o) => (o.notes || '').includes(marker))
    .map((o) => {
      const subs = state.subOrders.filter((s) => s.orderId === o.id);
      return {
        reference: o.reference,
        commune: o.commune,
        addressLandmark: o.addressLandmark,
        paymentMethod: o.paymentMethod,
        totalCustomerXof: o.totalCustomerXof,
        overallStatus: o.overallStatus,
        overallStatusLabel: ORDER_STATUS_LABELS[o.overallStatus],
        parcelCount: subs.length,
        createdAt: o.createdAt,
        items: o.items.map((i) => ({
          productName: i.productNameSnapshot,
          variantLabel: i.variantLabel,
          quantity: i.quantity,
          lineTotalXof: i.lineTotalXof,
        })),
      };
    });

  res.json({ orders });
});

storefrontRouter.patch('/account/profile', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Connectez-vous pour modifier votre profil.' });
    return;
  }

  const schema = z.object({
    fullName: z.string().trim().min(2, 'Saisissez votre nom complet (2 caractères minimum).').max(120).optional(),
    phone: z.string().trim().min(8).max(30).optional(),
    commune: z.string().trim().min(2).max(60).optional(),
    defaultAddressLandmark: z.string().trim().max(240).optional(),
    avatarDataUrl: z.string().max(600_000).nullable().optional(),
    notificationPrefs: z
      .object({
        orderUpdates: z.boolean().optional(),
        arrivals: z.boolean().optional(),
        whatsappAlerts: z.boolean().optional(),
      })
      .optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Informations de profil invalides.',
      fieldErrors,
    });
    return;
  }

  let normalizedPhone: string | undefined;
  if (parsed.data.phone !== undefined) {
    const p = normalizeIvoryCoastPhone(parsed.data.phone);
    if (!p) {
      res.status(400).json({
        error: 'Saisissez un numéro ivoirien valide à 10 chiffres (ex : 07 01 02 03 04).',
        fieldErrors: { phone: 'Numéro ivoirien à 10 chiffres attendu.' },
      });
      return;
    }
    normalizedPhone = p;
  }

  try {
    const updated = updateCustomerProfile(customer.id, {
      fullName: parsed.data.fullName,
      phone: normalizedPhone,
      commune: parsed.data.commune,
      defaultAddressLandmark: parsed.data.defaultAddressLandmark,
      avatarDataUrl: parsed.data.avatarDataUrl,
      notificationPrefs: parsed.data.notificationPrefs,
    });
    res.json({ customer: updated });
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string; fieldErrors?: Record<string, string> };
    res.status(e.status || 500).json({
      error: e.message || 'Impossible de mettre à jour le profil.',
      ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}),
    });
  }
});

storefrontRouter.post('/account/password', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-pwd:${ip}`)) {
    res.status(429).json({ error: 'Trop de tentatives. Patientez quelques minutes.' });
    return;
  }

  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Session client requise.' });
    return;
  }

  const schema = z
    .object({
      currentPassword: z.string().min(1, 'Saisissez votre mot de passe actuel.').max(128),
      newPassword: z.string().min(8, 'Le nouveau mot de passe doit contenir au moins 8 caractères.').max(128),
      confirmPassword: z.string().min(1, 'Confirmez le nouveau mot de passe.'),
    })
    .refine((d) => d.newPassword === d.confirmPassword, {
      message: 'Les nouveaux mots de passe ne correspondent pas.',
      path: ['confirmPassword'],
    });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Vérifiez vos mots de passe.',
      fieldErrors,
    });
    return;
  }

  try {
    changeCustomerPassword(customer.id, parsed.data.currentPassword, parsed.data.newPassword);
    res.json({ ok: true, message: 'Votre mot de passe a bien été modifié.' });
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string; fieldErrors?: Record<string, string> };
    res.status(e.status || 500).json({
      error: e.message || 'Impossible de modifier le mot de passe.',
      ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}),
    });
  }
});

function buildCustomerNotifications(
  customer: NonNullable<ReturnType<typeof extractBearerCustomer>>,
  state: ReturnType<typeof loadState>
) {
  const readIds = getCustomerReadNotificationIds(customer.id);
  const items: Array<{
    id: string;
    type: 'ORDER' | 'ACCOUNT' | 'DELIVERY';
    title: string;
    message: string;
    orderReference: string | null;
    createdAt: string;
    read: boolean;
  }> = [];

  const marker = `Compte : ${customer.email}`;
  const orders = state.orders.filter((o) => (o.notes || '').includes(marker));

  for (const order of orders) {
    const id = `ord-${order.reference}-${order.overallStatus}`;
    const isDelivery =
      order.overallStatus === 'IN_TRANSIT' || order.overallStatus === 'DELIVERED';
    items.push({
      id,
      type: isDelivery ? 'DELIVERY' : 'ORDER',
      title: `Commande ${order.reference} — ${ORDER_STATUS_LABELS[order.overallStatus]}`,
      message:
        order.overallStatus === 'PENDING'
          ? 'Votre commande a bien été reçue. Nous vérifions la disponibilité avec nos partenaires avant départ du livreur.'
          : order.overallStatus === 'IN_TRANSIT'
            ? `Votre colis est en route vers ${order.commune}. Préparez votre code de confirmation à 4 chiffres.`
            : order.overallStatus === 'DELIVERED'
              ? `Livraison confirmée à ${order.commune}. Merci pour votre confiance !`
              : `Statut mis à jour : ${ORDER_STATUS_LABELS[order.overallStatus]} (${order.totalCustomerXof} FCFA).`,
      orderReference: order.reference,
      createdAt: order.updatedAt || order.createdAt,
      read: readIds.has(id),
    });
  }

  if (!customer.defaultAddressLandmark) {
    const tipId = `acct-address-tip`;
    items.push({
      id: tipId,
      type: 'ACCOUNT',
      title: 'Complétez votre adresse par défaut',
      message: `Ajoutez votre quartier ou repère habituel à ${customer.commune} dans vos Paramètres pour gagner du temps à chaque commande.`,
      orderReference: null,
      createdAt: customer.createdAt,
      read: readIds.has(tipId),
    });
  }

  const welcomeId = `acct-welcome`;
  items.push({
    id: welcomeId,
    type: 'ACCOUNT',
    title: 'Bienvenue sur BabiSource',
    message:
      'Votre compte client est actif. Retrouvez ici le suivi de vos colis, vos alertes de disponibilité et vos paramètres de livraison.',
    orderReference: null,
    createdAt: customer.createdAt,
    read: readIds.has(welcomeId),
  });

  items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return {
    notifications: items,
    unreadCount: items.filter((n) => !n.read).length,
  };
}

storefrontRouter.get('/account/notifications', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Connectez-vous pour consulter vos notifications.' });
    return;
  }
  const state = loadState();
  res.json(buildCustomerNotifications(customer, state));
});

storefrontRouter.post('/account/notifications/read', (req, res) => {
  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({ error: 'Session client requise.' });
    return;
  }

  const schema = z.object({
    ids: z.array(z.string().min(1).max(120)).max(200).optional(),
    markAll: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Requête invalide.' });
    return;
  }

  const state = loadState();
  const idsToMark = parsed.data.markAll
    ? buildCustomerNotifications(customer, state).notifications.map((n) => n.id)
    : parsed.data.ids || [];

  markCustomerNotificationsRead(customer.id, idsToMark);
  res.json(buildCustomerNotifications(customer, state));
});

storefrontRouter.post('/orders', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-ord:${ip}`)) {
    res.status(429).json({ error: 'Trop de commandes envoyées. Réessayez dans quelques minutes.' });
    return;
  }

  // Commande invité autorisée (PROMPT_MASTER §16.4) : compte client facultatif
  const customer = extractBearerCustomer(req);

  pruneIdempotencyCache();

  const schema = z.object({
    idempotencyKey: z.string().trim().min(8).max(80).optional(),
    customerName: z.string().trim().min(2, 'Veuillez saisir votre nom complet (2 caractères minimum).').max(120),
    customerPhone: z.string().trim().min(8, 'Numéro de téléphone invalide.').max(30),
    guestEmail: z.string().trim().email('Adresse e-mail invalide.').max(120).optional().or(z.literal('')),
    commune: z.string().trim().min(2, 'Choisissez votre commune de livraison.').max(60),
    addressLandmark: z
      .string()
      .trim()
      .min(8, 'Précisez votre quartier et un repère connu (8 caractères minimum).')
      .max(240),
    deliverySlot: z.enum(['ASAP', 'MORNING', 'AFTERNOON', 'EVENING']).optional().default('ASAP'),
    paymentMethod: z.enum(['COD'], {
      message: 'Seul le paiement en espèces à la livraison est accepté.',
    }),
    cashTenderedXof: z.coerce.number().int().min(0).max(2_000_000).nullable().optional(),
    notes: z.string().trim().max(300).optional().default(''),
    acceptDeliveryTerms: z.boolean().refine((v) => v === true, {
      message: 'Veuillez confirmer vos coordonnées et votre disponibilité pour la livraison.',
    }),
    items: z
      .array(
        z.object({
          productId: z.string().min(1),
          variantLabel: z.string().trim().max(80).optional().default('Standard'),
          quantity: z.coerce.number().int().min(1).max(20),
        })
      )
      .min(1, 'Votre panier est vide.')
      .max(15),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Veuillez vérifier vos informations de livraison et votre panier.',
      fieldErrors,
    });
    return;
  }

  const normalizedPhone = normalizeIvoryCoastPhone(parsed.data.customerPhone);
  if (!normalizedPhone) {
    res.status(400).json({
      error: 'Saisissez un numéro ivoirien valide à 10 chiffres (ex : 07 01 02 03 04).',
      fieldErrors: {
        customerPhone: 'Numéro ivoirien à 10 chiffres attendu (01, 05, 07, 21, 25 ou 27).',
      },
    });
    return;
  }

  if (parsed.data.idempotencyKey) {
    const cached = orderIdempotencyCache.get(parsed.data.idempotencyKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.status(200).json(cached.receipt);
      return;
    }
  }

  try {
    const receipt = await withTransaction((state) => {
      const d = parsed.data;
      if (!state.settings.enabledPaymentMethods.includes(d.paymentMethod)) {
        throw Object.assign(new Error('Ce mode de paiement n’est pas activé actuellement.'), {
          status: 400,
          fieldErrors: { paymentMethod: 'Seul le paiement en espèces à la livraison est accepté.' },
        });
      }

      const zone = state.deliveryZones.find(
        (z) => z.isActive && z.commune.toLowerCase() === d.commune.toLowerCase()
      );
      if (!zone) {
        throw Object.assign(new Error('Commune de livraison non desservie.'), {
          status: 400,
          fieldErrors: { commune: 'Sélectionnez une commune desservie à Abidjan.' },
        });
      }

      const merged = mergeCartLines(d.items);
      const now = new Date().toISOString();
      let orderNum = 101 + state.orders.length + Math.floor(Math.random() * 50);
      while (state.orders.some((o) => o.reference === `CMD-2026-${orderNum}`)) {
        orderNum += 1;
      }
      const ref = `CMD-2026-${orderNum}`;

      const items = merged.map((item) => {
        const prod = state.products.find(
          (p) => p.id === item.productId && p.publicationStatus === 'PUBLISHED'
        );
        if (!prod) {
          throw Object.assign(
            new Error('Un produit de votre panier n’est plus publié. Mettez à jour votre panier.'),
            { status: 400, fieldErrors: { items: 'Retirez les articles indisponibles du panier.' } }
          );
        }

        const { availability } = computePublicAvailability(prod.id, state);
        if (availability === 'OUT_OF_STOCK') {
          throw Object.assign(
            new Error(`« ${prod.name} » est temporairement indisponible. Retirez-le pour commander.`),
            { status: 400, fieldErrors: { items: `${prod.name} est temporairement indisponible.` } }
          );
        }

        const matchedVariant =
          prod.variants.length === 0
            ? item.variantLabel || 'Standard'
            : prod.variants.find((v) => v.label.toLowerCase() === (item.variantLabel || '').toLowerCase())?.label;

        if (!matchedVariant) {
          throw Object.assign(
            new Error(`La variante choisie pour « ${prod.name} » n’est plus disponible.`),
            { status: 400, fieldErrors: { items: `Variante invalide pour ${prod.name}.` } }
          );
        }

        return {
          id: generateId('oi'),
          productId: prod.id,
          variantLabel: matchedVariant,
          productNameSnapshot: prod.name,
          skuSnapshot: prod.sku,
          unitPublicPriceXof: prod.publicPriceXof,
          quantity: item.quantity,
          lineTotalXof: prod.publicPriceXof * item.quantity,
        };
      });

      const subtotalXof = items.reduce((sum, i) => sum + i.lineTotalXof, 0);
      const feeRule = state.settings.multiSupplierShippingRule;
      const deliveryFeeChargedXof =
        feeRule === 'PER_SUBORDER' ? zone.customerFeeXof * items.length : zone.customerFeeXof;
      const logisticsCostBorneXof =
        feeRule === 'PER_SUBORDER'
          ? Math.round(zone.courierCostXof * items.length * 0.85)
          : zone.courierCostXof;
      const totalCustomerXof = subtotalXof + deliveryFeeChargedXof;

      let cashTenderedXof: number | null = null;
      let changeDueXof: number | null = null;
      if (d.paymentMethod === 'COD' && typeof d.cashTenderedXof === 'number' && d.cashTenderedXof > 0) {
        if (d.cashTenderedXof < totalCustomerXof) {
          throw Object.assign(
            new Error(`Le montant en espèces indiqué doit couvrir le total (${totalCustomerXof} FCFA).`),
            {
              status: 400,
              fieldErrors: {
                cashTenderedXof: `Indiquez au moins ${totalCustomerXof} FCFA ou laissez vide (montant exact).`,
              },
            }
          );
        }
        cashTenderedXof = d.cashTenderedXof;
        changeDueXof = cashTenderedXof - totalCustomerXof;
      }

      const slotLabel = DELIVERY_SLOT_LABELS[d.deliverySlot as DeliverySlot];
      const normalizedGuestEmail = d.guestEmail ? d.guestEmail.trim().toLowerCase() : '';
      const composedNotes = [
        customer
          ? `Compte : ${customer.email}`
          : normalizedGuestEmail
            ? `Commande invité (${normalizedGuestEmail})`
            : 'Commande invité',
        `Créneau : ${slotLabel}`,
        d.paymentMethod === 'COD' && cashTenderedXof !== null
          ? `Espèces prévues : ${cashTenderedXof} FCFA (monnaie : ${changeDueXof} FCFA)`
          : d.paymentMethod === 'COD'
            ? 'Paiement espèces à la livraison (montant exact)'
            : null,
        d.notes ? `Client : ${d.notes}` : null,
      ]
        .filter(Boolean)
        .join(' | ');

      const orderId = generateId('ord');
      const confirmationCode = String(1000 + Math.floor(Math.random() * 8999));

      // Règle d'or : aucune réservation ni transmission automatique avant confirmation fournisseur
      const subOrders = items.map((item, idx) => ({
        id: generateId('sub'),
        reference: `SUB-${orderNum}-${idx + 1}`,
        orderId,
        orderItemId: item.id,
        productId: item.productId,
        productNameSnapshot: item.productNameSnapshot,
        variantLabel: item.variantLabel,
        quantity: item.quantity,
        unitPublicPriceXof: item.unitPublicPriceXof,
        assignedSupplierId: null,
        assignedOfferId: null,
        attributionModeUsed: null,
        attributionScore: null,
        attributionReason: 'Commande boutique reçue — en attente de vérification fournisseur.',
        unitPurchasePriceSnapshotXof: null,
        supplierTotalCostXof: 0,
        stockReserved: false,
        status: 'PENDING' as OrderStatus,
        rejectionReason: null,
        rejectedSupplierIds: [],
        courierId: null,
        pickupFeeAllocatedXof: Math.round(logisticsCostBorneXof / items.length),
        deliveryConfirmationCode: confirmationCode,
        deliveredAt: null,
        settlementId: null,
        whatsappLastSentAt: null,
        history: [
          {
            id: generateId('h'),
            fromStatus: null,
            toStatus: 'PENDING' as OrderStatus,
            actor: 'Boutique en ligne',
            role: 'ORDER_OPERATOR' as const,
            note: `Commande client créée (${slotLabel}) — aucune réservation sans confirmation de disponibilité.`,
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      }));

      const order = {
        id: orderId,
        reference: ref,
        customerName: d.customerName,
        customerPhone: normalizedPhone,
        commune: zone.commune,
        addressLandmark: d.addressLandmark,
        paymentMethod: d.paymentMethod as PaymentMethod,
        items,
        subtotalXof,
        deliveryFeeChargedXof,
        discountXof: 0,
        refundedXof: 0,
        totalCustomerXof,
        logisticsCostBorneXof,
        overallStatus: 'PENDING' as OrderStatus,
        notes: composedNotes,
        createdAt: now,
        updatedAt: now,
      };

      // Espèces uniquement : aucun frais de passerelle. Les éventuels frais de
      // caisse/logistique sont traités séparément (chantier C3).
      const paymentFeePct = 0;
      const payment = {
        id: generateId('pay'),
        orderId,
        orderReference: ref,
        method: order.paymentMethod,
        expectedAmountXof: totalCustomerXof,
        collectedAmountXof: 0,
        paymentFeeXof: Math.round((totalCustomerXof * paymentFeePct) / 100),
        varianceXof: -totalCustomerXof,
        collectorName: order.paymentMethod === 'COD' ? 'À assigner' : `Mobile Money (${order.paymentMethod})`,
        courierId: null,
        reference: `${order.paymentMethod}-${orderNum}`,
        status: 'PENDING' as const,
        collectedAt: null,
        remittedAt: null,
        verifiedBy: null,
        note:
          order.paymentMethod === 'COD'
            ? cashTenderedXof !== null
              ? `Paiement espèces attendu à la livraison (${cashTenderedXof} FCFA, monnaie ${changeDueXof} FCFA).`
              : 'Paiement espèces attendu à la livraison.'
            : 'Instruction de paiement transmise après vérification de disponibilité.',
        createdAt: now,
      };

      state.orders.unshift(order);
      state.subOrders.unshift(...subOrders);
      state.payments.unshift(payment);
      recomputeOrderOverallStatus(orderId, state);

      pushAudit(
        state,
        'STOREFRONT_ORDER_CREATED',
        'ORDER',
        orderId,
        `Commande boutique ${ref} (${items.length} article(s), ${totalCustomerXof} FCFA, ${zone.commune}, ${order.paymentMethod}, ${slotLabel}).`,
        null,
        'PENDING',
        { name: d.customerName, role: 'ORDER_OPERATOR' }
      );

      // Reçu public strictement nettoyé
      return {
        reference: ref,
        customerName: order.customerName,
        customerPhoneMasked: formatMaskedPhone(normalizedPhone),
        commune: order.commune,
        addressLandmark: order.addressLandmark,
        deliverySlot: d.deliverySlot as DeliverySlot,
        deliverySlotLabel: slotLabel,
        estimatedDelayLabel: `env. ${zone.estimatedDelayHours} h`,
        paymentMethod: order.paymentMethod,
        cashTenderedXof,
        changeDueXof,
        subtotalXof,
        deliveryFeeChargedXof,
        totalCustomerXof,
        overallStatus: order.overallStatus,
        overallStatusLabel: ORDER_STATUS_LABELS[order.overallStatus],
        deliveryConfirmationCode: confirmationCode,
        parcelCount: subOrders.length,
        items: items.map((i) => ({
          productName: i.productNameSnapshot,
          variantLabel: i.variantLabel,
          quantity: i.quantity,
          unitPriceXof: i.unitPublicPriceXof,
          lineTotalXof: i.lineTotalXof,
        })),
        createdAt: now,
      };
    });

    if (parsed.data.idempotencyKey) {
      orderIdempotencyCache.set(parsed.data.idempotencyKey, {
        receipt,
        expiresAt: Date.now() + 15 * 60 * 1000,
      });
    }

    res.status(201).json(receipt);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string; fieldErrors?: Record<string, string> };
    res.status(e.status || 500).json({
      error: e.message || 'Impossible de valider la commande.',
      ...(e.fieldErrors ? { fieldErrors: e.fieldErrors } : {}),
    });
  }
});

storefrontRouter.post('/orders/track', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-track:${ip}`)) {
    res.status(429).json({ error: 'Trop de vérifications. Patientez quelques minutes.' });
    return;
  }

  const schema = z.object({
    reference: z.string().trim().min(4).max(40),
    phone: z.string().trim().min(8).max(30),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Veuillez renseigner la référence commande et le numéro de téléphone.' });
    return;
  }

  const state = loadState();
  const order = state.orders.find(
    (o) => o.reference.toLowerCase() === parsed.data.reference.toLowerCase()
  );
  if (!order || !phonesMatch(order.customerPhone, parsed.data.phone)) {
    res.status(404).json({ error: 'Aucune commande ne correspond à cette référence et ce numéro.' });
    return;
  }

  const subs = state.subOrders.filter((s) => s.orderId === order.id);
  const payment = state.payments.find((p) => p.orderId === order.id);
  const policyDays = state.settings.returnPolicyDays ?? 7;

  // Aucune donnée fournisseur, coût d'achat ou marge exposée
  res.json({
    reference: order.reference,
    customerName: order.customerName,
    commune: order.commune,
    addressLandmark: order.addressLandmark,
    paymentMethod: order.paymentMethod,
    paymentStatus: payment?.status || 'PENDING',
    subtotalXof: order.subtotalXof,
    deliveryFeeChargedXof: order.deliveryFeeChargedXof,
    refundedXof: order.refundedXof || 0,
    totalCustomerXof: order.totalCustomerXof,
    overallStatus: order.overallStatus,
    overallStatusLabel: ORDER_STATUS_LABELS[order.overallStatus],
    returnPolicyDays: policyDays,
    createdAt: order.createdAt,
    parcels: subs.map((s, idx) => {
      const refDate = s.deliveredAt || s.updatedAt || order.createdAt;
      const ageDays = (Date.now() - new Date(refDate).getTime()) / (24 * 3600 * 1000);
      const returnWindowOpen = policyDays > 0 && ageDays <= policyDays;
      return {
        parcelNumber: idx + 1,
        parcelTotal: subs.length,
        productName: s.productNameSnapshot,
        variantLabel: s.variantLabel,
        quantity: s.quantity,
        status: s.status,
        statusLabel: ORDER_STATUS_LABELS[s.status],
        deliveredAt: s.deliveredAt,
        updatedAt: s.updatedAt,
        canRequestReturn:
          returnWindowOpen &&
          ['DELIVERED', 'PAYMENT_CONFIRMED', 'COMPLETED'].includes(s.status) &&
          ALLOWED_SUBORDER_TRANSITIONS[s.status]?.includes('RETURN_REQUESTED'),
        canOpenDispute:
          ['PICKED_UP', 'IN_TRANSIT', 'DELIVERED', 'PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'COMPLETED', 'RETURN_REQUESTED'].includes(
            s.status
          ) && ALLOWED_SUBORDER_TRANSITIONS[s.status]?.includes('DISPUTED'),
        returnInfo: s.returnInfo
          ? {
              reason: s.returnInfo.reason,
              condition: s.returnInfo.condition,
              requestedAt: s.returnInfo.requestedAt,
              receivedAt: s.returnInfo.receivedAt,
              refundedAt: s.returnInfo.refundedAt,
              rejectedReason: s.returnInfo.rejectedReason ?? null,
            }
          : null,
        disputeInfo: s.disputeInfo
          ? {
              category: s.disputeInfo.category ?? 'OTHER',
              categoryLabel: DISPUTE_CATEGORY_LABELS[s.disputeInfo.category ?? 'OTHER'],
              reason: s.disputeInfo.reason,
              openedAt: s.disputeInfo.openedAt,
              resolution: s.disputeInfo.resolution,
              resolvedAt: s.disputeInfo.resolvedAt,
            }
          : null,
      };
    }),
  });
});

// Demande client de retour ou ouverture de litige vérifiée par référence + téléphone (compatible invité)
storefrontRouter.post('/orders/after-sales', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-sav:${ip}`)) {
    res.status(429).json({ error: 'Trop de demandes envoyées. Patientez quelques minutes.' });
    return;
  }

  const schema = z.object({
    reference: z.string().trim().min(4).max(40),
    phone: z.string().trim().min(8).max(30),
    parcelNumber: z.coerce.number().int().min(1).max(50),
    action: z.enum(['REQUEST_RETURN', 'OPEN_DISPUTE']),
    condition: z.enum(['SEALED', 'OPENED', 'DAMAGED', 'WRONG_ITEM']).optional().default('SEALED'),
    disputeCategory: z
      .enum(['DELIVERY_FAILURE', 'DAMAGED_PRODUCT', 'WRONG_ITEM', 'MISSING_ITEM', 'COD_ISSUE', 'OTHER'])
      .optional()
      .default('OTHER'),
    reason: z.string().trim().min(8, 'Précisez votre motif (8 caractères minimum).').max(300),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Demande invalide.' });
    return;
  }

  try {
    const result = await withTransaction((state) => {
      const d = parsed.data;
      const order = state.orders.find((o) => o.reference.toLowerCase() === d.reference.toLowerCase());
      if (!order || !phonesMatch(order.customerPhone, d.phone)) {
        throw Object.assign(new Error('Commande introuvable pour cette référence et ce numéro.'), { status: 404 });
      }
      const subs = state.subOrders.filter((s) => s.orderId === order.id);
      const sub = subs[d.parcelNumber - 1];
      if (!sub) {
        throw Object.assign(new Error('Colis introuvable sur cette commande.'), { status: 404 });
      }

      const now = new Date().toISOString();
      const prevStatus = sub.status;
      const policyDays = state.settings.returnPolicyDays ?? 7;

      if (d.action === 'REQUEST_RETURN') {
        const refDate = sub.deliveredAt || sub.updatedAt || order.createdAt;
        const ageDays = (Date.now() - new Date(refDate).getTime()) / (24 * 3600 * 1000);
        if (policyDays <= 0 || ageDays > policyDays) {
          throw Object.assign(
            new Error(`Le délai de retour (${policyDays} jour(s)) est dépassé pour ce colis.`),
            { status: 400 }
          );
        }
        if (!ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('RETURN_REQUESTED')) {
          throw Object.assign(
            new Error('Une demande de retour n’est pas possible au statut actuel de ce colis.'),
            { status: 400 }
          );
        }
        sub.status = 'RETURN_REQUESTED';
        sub.returnInfo = {
          reason: d.reason,
          condition: d.condition,
          requestedAt: now,
          receivedAt: null,
          refundedAt: null,
          restockOffer: false,
          photoUrl: null,
          requestedBy: 'CUSTOMER',
        };
        sub.history.push({
          id: generateId('h'),
          fromStatus: prevStatus,
          toStatus: 'RETURN_REQUESTED',
          actor: order.customerName,
          role: 'CUSTOMER_SUPPORT',
          note: `Demande de retour client (${d.condition}) : ${d.reason}`,
          createdAt: now,
        });
      } else {
        if (!ALLOWED_SUBORDER_TRANSITIONS[sub.status]?.includes('DISPUTED')) {
          throw Object.assign(
            new Error('Un litige ne peut pas être ouvert au statut actuel de ce colis.'),
            { status: 400 }
          );
        }
        const cat = d.disputeCategory as DisputeCategory;
        sub.status = 'DISPUTED';
        sub.disputeInfo = {
          reason: d.reason,
          category: cat,
          openedBy: 'CUSTOMER',
          openedAt: now,
          resolution: null,
          resolutionStatus: null,
          resolvedAt: null,
          evidencePhotoUrl: null,
        };
        sub.history.push({
          id: generateId('h'),
          fromStatus: prevStatus,
          toStatus: 'DISPUTED',
          actor: order.customerName,
          role: 'CUSTOMER_SUPPORT',
          note: `Litige ouvert par le client (${DISPUTE_CATEGORY_LABELS[cat]}) : ${d.reason}`,
          createdAt: now,
        });
      }

      sub.updatedAt = now;
      recomputeOrderOverallStatus(order.id, state);
      pushAudit(
        state,
        `CUSTOMER_${d.action}`,
        'SUB_ORDER',
        sub.id,
        `Client ${order.customerName} (${order.reference}, colis #${d.parcelNumber}) : ${d.action} — ${d.reason}`,
        prevStatus,
        sub.status,
        { name: order.customerName, role: 'CUSTOMER_SUPPORT' }
      );

      return {
        reference: order.reference,
        parcelNumber: d.parcelNumber,
        status: sub.status,
        statusLabel: ORDER_STATUS_LABELS[sub.status],
      };
    });

    res.status(201).json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Impossible d’enregistrer votre demande.' });
  }
});

const NEWSLETTER_FILE = path.resolve(process.cwd(), 'data', 'newsletter.json');

interface NewsletterEntry {
  email: string;
  interest: string;
  subscribedAt: string;
}

function readNewsletterList(): NewsletterEntry[] {
  try {
    if (!fs.existsSync(NEWSLETTER_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(NEWSLETTER_FILE, 'utf8'));
    return Array.isArray(parsed) ? (parsed as NewsletterEntry[]) : [];
  } catch {
    return [];
  }
}

function writeNewsletterList(entries: NewsletterEntry[]): void {
  fs.mkdirSync(path.dirname(NEWSLETTER_FILE), { recursive: true });
  fs.writeFileSync(NEWSLETTER_FILE, JSON.stringify(entries, null, 2), 'utf8');
}

storefrontRouter.post('/newsletter', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-news:${ip}`)) {
    res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    return;
  }

  const schema = z.object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Veuillez saisir une adresse e-mail valide.')
      .max(160),
    interest: z.string().trim().max(60).optional().default('ALL'),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Adresse e-mail invalide.',
    });
    return;
  }

  try {
    const entries = readNewsletterList();
    const exists = entries.some((e) => e.email === parsed.data.email);
    if (!exists) {
      entries.unshift({
        email: parsed.data.email,
        interest: parsed.data.interest || 'ALL',
        subscribedAt: new Date().toISOString(),
      });
      writeNewsletterList(entries);
    }

    res.status(exists ? 200 : 201).json({
      subscribed: true,
      alreadySubscribed: exists,
      message: exists
        ? 'Cette adresse est déjà inscrite aux alertes nouveaux arrivages.'
        : 'Merci ! Vous recevrez nos prochains arrivages et sélections vérifiées.',
    });
  } catch {
    res.status(500).json({ error: 'Inscription momentanément indisponible. Réessayez.' });
  }
});

// =============================================================================
// AVIS & NOTATIONS CLIENTS SUR LES PRODUITS PUBLIÉS
// =============================================================================

storefrontRouter.get('/products/:productId/reviews', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const productId = String(req.params.productId || '').trim();
  const state = loadState();
  const product = state.products.find(
    (p) => p.id === productId && p.publicationStatus === 'PUBLISHED'
  );
  if (!product) {
    res.status(404).json({ error: 'Produit introuvable.' });
    return;
  }

  const viewer = extractBearerCustomer(req);
  res.json(getProductReviewsPayload(productId, viewer?.id || null));
});

storefrontRouter.post('/products/:productId/reviews', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`sf-review:${ip}`)) {
    res.status(429).json({ error: 'Trop de publications en peu de temps. Patientez quelques minutes.' });
    return;
  }

  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({
      error: 'Connectez-vous ou créez un compte client pour publier un avis.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  const productId = String(req.params.productId || '').trim();
  const state = loadState();
  const product = state.products.find(
    (p) => p.id === productId && p.publicationStatus === 'PUBLISHED'
  );
  if (!product) {
    res.status(404).json({ error: 'Produit introuvable.' });
    return;
  }

  const schema = z.object({
    rating: z
      .number()
      .int('La note doit être un nombre entier entre 1 et 5.')
      .min(1, 'Veuillez choisir entre 1 et 5 étoiles.')
      .max(5, 'Veuillez choisir entre 1 et 5 étoiles.'),
    title: z.string().trim().max(80, 'Le titre ne doit pas dépasser 80 caractères.').optional().default(''),
    comment: z
      .string()
      .trim()
      .min(10, 'Votre avis doit contenir au moins 10 caractères.')
      .max(800, 'Votre avis ne doit pas dépasser 800 caractères.'),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Veuillez vérifier votre avis.',
      fieldErrors,
    });
    return;
  }

  try {
    const result = upsertCustomerReview({
      productId,
      customerId: customer.id,
      customerFullName: customer.fullName,
      customerEmail: customer.email,
      rating: parsed.data.rating,
      title: parsed.data.title,
      comment: parsed.data.comment,
    });
    res.status(result.updated ? 200 : 201).json({
      ...result.payload,
      updated: result.updated,
    });
  } catch {
    res.status(500).json({ error: 'Impossible d’enregistrer votre avis pour le moment.' });
  }
});

storefrontRouter.delete('/products/:productId/reviews/mine', (req, res) => {
  const customer = extractBearerCustomer(req);
  if (!customer) {
    res.status(401).json({
      error: 'Connectez-vous pour gérer vos avis.',
      code: 'AUTH_REQUIRED',
    });
    return;
  }

  const productId = String(req.params.productId || '').trim();
  const state = loadState();
  const product = state.products.find(
    (p) => p.id === productId && p.publicationStatus === 'PUBLISHED'
  );
  if (!product) {
    res.status(404).json({ error: 'Produit introuvable.' });
    return;
  }

  try {
    const result = deleteCustomerReview(productId, customer.id);
    if (!result.deleted) {
      res.status(404).json({ error: 'Aucun avis à supprimer pour ce produit.' });
      return;
    }
    res.json(result.payload);
  } catch {
    res.status(500).json({ error: 'Suppression momentanément indisponible.' });
  }
});
