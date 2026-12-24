import express from 'express';
import { z } from 'zod';
import {
  isSafeCmsUrl,
  mergeMarketplaceCms,
  type PaymentMethod,
  type RoleCode,
} from '../../shared/types.ts';
import { withTransaction } from '../store.ts';
import { pushAudit } from '../lib/audit.ts';
import { requirePermission } from '../middleware/auth.ts';
import { isProductionMode } from '../lib/env.ts';

export const settingsRouter = express.Router();

const PAYMENT_METHODS = ['COD', 'WAVE', 'ORANGE_MONEY', 'MTN_MOMO', 'MOOV_MONEY'] as const;

const safeUrlSchema = z
  .string()
  .trim()
  .max(600)
  .refine((v) => isSafeCmsUrl(v), 'URL invalide (utilisez https://, http:// ou un chemin relatif /...)');

const cmsRouteTargetSchema = z.enum(['home', 'catalog', 'track', 'account']);
const cmsSectionKeySchema = z.enum([
  'hero',
  'categories',
  'features',
  'collections',
  'featured',
  'arrivals',
  'newsletter',
]);
const cmsFeatureIconSchema = z.enum([
  'check',
  'truck',
  'banknote',
  'rotate',
  'shield',
  'sparkles',
  'clock',
  'headphones',
]);

const marketplaceCmsSchema = z.object({
  announcementBar: z.object({
    enabled: z.boolean(),
    text: z.string().trim().max(240),
    ctaLabel: z.string().trim().max(60),
    ctaTarget: cmsRouteTargetSchema,
  }),
  navigation: z.object({
    brandTagline: z.string().trim().max(60),
    showDarkModeToggle: z.boolean(),
    tabs: z
      .array(
        z.object({
          id: cmsRouteTargetSchema,
          label: z.string().trim().min(1).max(40),
          visible: z.boolean(),
        })
      )
      .min(1)
      .max(8),
  }),
  sectionsOrder: z.array(cmsSectionKeySchema).min(1).max(12),
  sectionsEnabled: z.object({
    hero: z.boolean(),
    categories: z.boolean(),
    features: z.boolean(),
    collections: z.boolean(),
    featured: z.boolean(),
    arrivals: z.boolean(),
    newsletter: z.boolean(),
  }),
  hero: z.object({
    badge: z.string().trim().max(100),
    title: z.string().trim().min(2).max(140),
    subtitle: z.string().trim().max(500),
    imageUrl: safeUrlSchema,
    imageAlt: z.string().trim().max(180),
    primaryCtaLabel: z.string().trim().min(1).max(50),
    primaryCtaTarget: cmsRouteTargetSchema,
    primaryCtaStyle: z.enum(['solid', 'teal', 'white', 'outline']).optional(),
    primaryCtaShowIcon: z.boolean().optional(),
    primaryCtaCategoryId: z.string().trim().max(120).optional(),
    secondaryCtaLabel: z.string().trim().max(50),
    secondaryCtaTarget: cmsRouteTargetSchema,
    secondaryCtaStyle: z.enum(['link', 'outline', 'soft']).optional(),
    secondaryCtaCategoryId: z.string().trim().max(120).optional(),
    layout: z.enum(['split', 'split_reversed', 'background']).optional(),
    contentAlign: z.enum(['left', 'center']).optional(),
    titleSize: z.enum(['normal', 'large', 'xlarge']).optional(),
    themeVariant: z.enum(['light', 'dark', 'teal']).optional(),
    imagePosition: z.enum(['center', 'top', 'bottom', 'left', 'right']).optional(),
    overlayOpacity: z.coerce.number().int().min(0).max(85).optional(),
    minHeight: z.enum(['compact', 'standard', 'tall']).optional(),
    highlights: z.array(z.string().trim().max(60)).max(4).optional(),
  }),
  categoriesSection: z.object({
    title: z.string().trim().min(1).max(100),
    subtitle: z.string().trim().max(260),
    ctaLabel: z.string().trim().max(50),
    cardCtaLabel: z.string().trim().max(40).optional(),
    overrides: z
      .array(
        z.object({
          categoryId: z.string().trim().min(1).max(120),
          title: z.string().trim().max(80).optional(),
          description: z.string().trim().max(260).optional(),
          imageUrl: safeUrlSchema.optional(),
          visible: z.boolean(),
          order: z.coerce.number().int().min(0).max(999),
        })
      )
      .max(100),
  }),
  collectionsSection: z.object({
    title: z.string().trim().min(1).max(100),
    subtitle: z.string().trim().max(260),
    ctaLabel: z.string().trim().max(50),
    columns: z.enum(['auto', '2', '3']).optional(),
    items: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(80),
          badge: z.string().trim().max(50),
          title: z.string().trim().min(1).max(100),
          subtitle: z.string().trim().max(120),
          description: z.string().trim().max(400),
          imageUrl: safeUrlSchema,
          ctaLabel: z.string().trim().max(50),
          targetCategoryId: z.string().trim().min(1).max(120),
          productIds: z.array(z.string().trim().min(1).max(120)).max(24).optional(),
          visible: z.boolean(),
        })
      )
      .max(24),
  }),
  featuresSection: z.object({
    title: z.string().trim().min(1).max(120),
    subtitle: z.string().trim().max(260),
    items: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(80),
          icon: cmsFeatureIconSchema,
          title: z.string().trim().min(1).max(80),
          description: z.string().trim().max(300),
        })
      )
      .max(12),
  }),
  featuredSection: z.object({
    title: z.string().trim().min(1).max(100),
    subtitle: z.string().trim().max(260),
    ctaLabel: z.string().trim().max(50),
    maxItems: z.coerce.number().int().min(1).max(18),
  }),
  arrivalsSection: z.object({
    eyebrow: z.string().trim().max(80),
    title: z.string().trim().min(1).max(100),
    ctaLabel: z.string().trim().max(50),
    maxItems: z.coerce.number().int().min(1).max(12),
  }),
  newsletterSection: z.object({
    eyebrow: z.string().trim().max(80),
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(350),
    placeholder: z.string().trim().max(80),
    buttonLabel: z.string().trim().min(1).max(40),
    interestLabel: z.string().trim().max(60),
  }),
  footer: z.object({
    tagline: z.string().trim().max(350),
    address: z.string().trim().max(160),
    phone: z.string().trim().max(120),
    whatsapp: z.string().trim().max(40),
    email: z.string().trim().max(120),
    paymentNoticeTitle: z.string().trim().max(80),
    paymentLine1: z.string().trim().max(220),
    paymentLine2: z.string().trim().max(220),
    currencyNote: z.string().trim().max(80),
    copyright: z.string().trim().max(120),
    bottomNotice: z.string().trim().max(160),
    showAdminLink: z.boolean(),
  }),
});

const settingsPatchSchema = z.object({
  platformName: z.string().trim().min(2).max(80).optional(),
  defaultAttributionMode: z.enum(['MANUAL', 'PRIORITY', 'AUTO_SCORE']).optional(),
  requireHumanValidationBeforeDispatch: z.boolean().optional(),
  defaultStockValidityHours: z.coerce.number().int().min(1).max(720).optional(),
  multiSupplierShippingRule: z.enum(['PER_SUBORDER', 'GROUPED_FLAT']).optional(),
  returnPolicyDays: z.coerce.number().int().min(0).max(90).optional(),
  enabledPaymentMethods: z.array(z.enum(PAYMENT_METHODS)).min(1).optional(),
  mobileMoneyFeePct: z
    .object({
      COD: z.coerce.number().min(0).max(20).optional(),
      WAVE: z.coerce.number().min(0).max(20).optional(),
      ORANGE_MONEY: z.coerce.number().min(0).max(20).optional(),
      MTN_MOMO: z.coerce.number().min(0).max(20).optional(),
      MOOV_MONEY: z.coerce.number().min(0).max(20).optional(),
    })
    .optional(),
  activeDemoRole: z
    .enum([
      'SUPER_ADMIN',
      'ADMIN',
      'CATALOG_MANAGER',
      'ORDER_OPERATOR',
      'FINANCE_MANAGER',
      'LOGISTICS_MANAGER',
    ])
    .optional(),
  attributionRules: z
    .object({
      weights: z.object({
        stock: z.coerce.number().int().min(0).max(100),
        reliability: z.coerce.number().int().min(0).max(100),
        priority: z.coerce.number().int().min(0).max(100),
        delay: z.coerce.number().int().min(0).max(100),
        zone: z.coerce.number().int().min(0).max(100),
        margin: z.coerce.number().int().min(0).max(100),
      }),
      minReliabilityPct: z.coerce.number().int().min(0).max(100),
      autoFailoverOnReject: z.boolean(),
      preferSameCommune: z.boolean(),
      excludedSupplierIds: z.array(z.string().trim().min(1).max(120)).max(200),
    })
    .optional(),
  marketplaceCms: marketplaceCmsSchema.optional(),
});

settingsRouter.patch('/', requirePermission('settings', { useRealRoleOnly: true }), async (req, res) => {
  const parsed = settingsPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paramètres invalides.', details: parsed.error.flatten() });
    return;
  }
  try {
    const updated = await withTransaction((state) => {
      const actor = { name: req.auth!.displayName, role: req.auth!.role };
      const d = parsed.data;
      const changes: Array<{ label: string; before: string; after: string }> = [];

    if (d.platformName !== undefined && d.platformName !== state.settings.platformName) {
      changes.push({ label: 'Nom plateforme', before: state.settings.platformName, after: d.platformName });
      state.settings.platformName = d.platformName;
    }
    if (d.defaultAttributionMode !== undefined && d.defaultAttributionMode !== state.settings.defaultAttributionMode) {
      changes.push({ label: "Mode d'attribution", before: state.settings.defaultAttributionMode, after: d.defaultAttributionMode });
      state.settings.defaultAttributionMode = d.defaultAttributionMode;
    }
    if (
      d.requireHumanValidationBeforeDispatch !== undefined &&
      d.requireHumanValidationBeforeDispatch !== state.settings.requireHumanValidationBeforeDispatch
    ) {
      changes.push({
        label: 'Validation humaine',
        before: String(state.settings.requireHumanValidationBeforeDispatch),
        after: String(d.requireHumanValidationBeforeDispatch),
      });
      state.settings.requireHumanValidationBeforeDispatch = d.requireHumanValidationBeforeDispatch;
    }
    if (d.defaultStockValidityHours !== undefined && d.defaultStockValidityHours !== state.settings.defaultStockValidityHours) {
      changes.push({
        label: 'Validité stock (h)',
        before: String(state.settings.defaultStockValidityHours),
        after: String(d.defaultStockValidityHours),
      });
      state.settings.defaultStockValidityHours = d.defaultStockValidityHours;
    }
    if (d.multiSupplierShippingRule !== undefined && d.multiSupplierShippingRule !== state.settings.multiSupplierShippingRule) {
      changes.push({
        label: 'Règle livraison multi-fournisseurs',
        before: state.settings.multiSupplierShippingRule,
        after: d.multiSupplierShippingRule,
      });
      state.settings.multiSupplierShippingRule = d.multiSupplierShippingRule;
    }
    if (d.returnPolicyDays !== undefined && d.returnPolicyDays !== state.settings.returnPolicyDays) {
      changes.push({
        label: 'Délai retour (jours)',
        before: String(state.settings.returnPolicyDays),
        after: String(d.returnPolicyDays),
      });
      state.settings.returnPolicyDays = d.returnPolicyDays;
    }
    if (d.enabledPaymentMethods !== undefined) {
      const nextMethods = Array.from(new Set(d.enabledPaymentMethods)) as PaymentMethod[];
      const prevJoined = state.settings.enabledPaymentMethods.join(',');
      const nextJoined = nextMethods.join(',');
      if (prevJoined !== nextJoined) {
        changes.push({ label: 'Moyens de paiement', before: prevJoined, after: nextJoined });
        state.settings.enabledPaymentMethods = nextMethods;
      }
    }
    if (d.mobileMoneyFeePct !== undefined) {
      const prevFees = JSON.stringify(state.settings.mobileMoneyFeePct);
      for (const m of PAYMENT_METHODS) {
        const val = d.mobileMoneyFeePct[m];
        if (val !== undefined) {
          state.settings.mobileMoneyFeePct[m] = Math.round(val * 100) / 100;
        }
      }
      const nextFees = JSON.stringify(state.settings.mobileMoneyFeePct);
      if (prevFees !== nextFees) {
        changes.push({ label: 'Frais paiement (%)', before: prevFees, after: nextFees });
      }
    }
    if (d.activeDemoRole !== undefined && d.activeDemoRole !== state.settings.activeDemoRole) {
      if (isProductionMode()) {
        throw Object.assign(new Error('Changement de rôle simulé désactivé en production.'), { status: 403 });
      }
      changes.push({ label: 'Rôle simulé RBAC', before: state.settings.activeDemoRole, after: d.activeDemoRole });
      state.settings.activeDemoRole = d.activeDemoRole as RoleCode;
    }
    if (d.attributionRules !== undefined) {
      const weightSum =
        d.attributionRules.weights.stock +
        d.attributionRules.weights.reliability +
        d.attributionRules.weights.priority +
        d.attributionRules.weights.delay +
        d.attributionRules.weights.zone +
        d.attributionRules.weights.margin;
      if (weightSum <= 0) {
        throw Object.assign(new Error('Au moins un critère d’attribution doit avoir un poids supérieur à 0.'), { status: 400 });
      }
      const prevRules = JSON.stringify(state.settings.attributionRules || null);
      const nextNormalized = {
        ...d.attributionRules,
        excludedSupplierIds: Array.from(new Set(d.attributionRules.excludedSupplierIds)),
      };
      const nextRules = JSON.stringify(nextNormalized);
      if (prevRules !== nextRules) {
        changes.push({ label: 'Règles d’attribution', before: prevRules, after: nextRules });
        state.settings.attributionRules = nextNormalized;
      }
    }
    if (d.marketplaceCms !== undefined) {
      const normalizedCms = mergeMarketplaceCms({
        ...d.marketplaceCms,
        updatedAt: new Date().toISOString(),
      });
      const prevSections = (state.settings.marketplaceCms?.sectionsOrder || []).join(',');
      const nextSections = normalizedCms.sectionsOrder.join(',');
      changes.push({
        label: 'CMS Boutique publique',
        before: prevSections || 'défaut',
        after: `${nextSections} (${normalizedCms.collectionsSection.items.length} collections)`,
      });
      state.settings.marketplaceCms = normalizedCms;
    }

    for (const c of changes) {
      pushAudit(state, 'SETTINGS_UPDATED', 'SETTINGS', 'global', `Paramètre modifié : ${c.label}.`, c.before, c.after, actor);
    }
      return state.settings;
    });
    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});
