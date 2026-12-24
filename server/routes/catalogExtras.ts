import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { z } from 'zod';
import type { Brand, ProductVariant, PublicationStatus, StockStatus } from '../../shared/types.ts';
import { generateId, loadState, withTransaction } from '../store.ts';
import { pushAudit } from '../lib/audit.ts';
import { sniffImageType } from '../lib/imageValidation.ts';
import { uploadProductMediaToSupabase } from '../supabase.ts';
import { requireAuth, requirePermission } from '../middleware/auth.ts';

export const catalogExtrasRouter = express.Router();

const UPLOAD_DIR = path.resolve(process.cwd(), 'public/uploads/products');
const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}


// ============================================================
// 1. MARQUES (table brands dédiée)
// ============================================================

catalogExtrasRouter.get('/brands', requireAuth, (_req, res) => {
  const state = loadState();
  res.json({ brands: state.brands || [] });
});

catalogExtrasRouter.post('/brands', requirePermission('catalog'), async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2, 'Nom de marque requis.').max(80),
    description: z.string().trim().max(240).optional().default(''),
    country: z.string().trim().max(80).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Marque invalide.' });
    return;
  }
  try {
    const brand = await withTransaction((state) => {
      if (!Array.isArray(state.brands)) state.brands = [];
      const slug = slugify(parsed.data.name);
      if (state.brands.some((b) => b.slug === slug)) {
        throw Object.assign(new Error('Cette marque existe déjà.'), { status: 409 });
      }
      const now = new Date().toISOString();
      const entry: Brand = {
        id: generateId('brd'),
        name: parsed.data.name,
        slug,
        description: parsed.data.description,
        country: parsed.data.country,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      state.brands.push(entry);
      pushAudit(state, 'BRAND_CREATED', 'BRAND', entry.id, `Création marque ${entry.name}.`, null, entry.name, {
        name: req.auth!.displayName,
        role: req.auth!.effectiveRole,
      });
      return entry;
    });
    res.status(201).json(brand);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

catalogExtrasRouter.patch('/brands/:id', requirePermission('catalog'), async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    description: z.string().trim().max(240).optional(),
    country: z.string().trim().max(80).optional(),
    isActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Modification de marque invalide.' });
    return;
  }
  try {
    const updated = await withTransaction((state) => {
      const brand = (state.brands || []).find((b) => b.id === req.params.id);
      if (!brand) throw Object.assign(new Error('Marque introuvable.'), { status: 404 });
      const prevName = brand.name;
      if (parsed.data.name !== undefined) {
        const nextSlug = slugify(parsed.data.name);
        if ((state.brands || []).some((b) => b.id !== brand.id && b.slug === nextSlug)) {
          throw Object.assign(new Error('Une autre marque porte déjà ce nom.'), { status: 409 });
        }
        brand.name = parsed.data.name;
        brand.slug = nextSlug;
        // Synchroniser le libellé de marque sur les produits liés
        for (const p of state.products) {
          if (p.brandId === brand.id) p.brand = brand.name;
        }
      }
      if (parsed.data.description !== undefined) brand.description = parsed.data.description;
      if (parsed.data.country !== undefined) brand.country = parsed.data.country;
      if (parsed.data.isActive !== undefined) brand.isActive = parsed.data.isActive;
      brand.updatedAt = new Date().toISOString();
      pushAudit(
        state,
        'BRAND_UPDATED',
        'BRAND',
        brand.id,
        `Mise à jour marque ${brand.name}.`,
        prevName,
        `${brand.name} · ${brand.isActive ? 'active' : 'inactive'}`,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return brand;
    });
    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

// ============================================================
// 2. VARIANTES PRODUITS NORMALISÉES
// ============================================================

catalogExtrasRouter.post('/products/:id/variants', requirePermission('catalog'), async (req, res) => {
  const schema = z.object({
    label: z.string().trim().min(1).max(80),
    skuSuffix: z.string().trim().min(1).max(24),
    color: z.string().trim().max(40).optional().default(''),
    size: z.string().trim().max(30).optional().default(''),
    barcode: z.string().trim().max(60).optional().default(''),
    priceDeltaXof: z.coerce.number().int().min(-500000).max(500000).optional().default(0),
    isActive: z.boolean().optional().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Variante invalide.' });
    return;
  }
  try {
    const result = await withTransaction((state) => {
      const prod = state.products.find((p) => p.id === req.params.id);
      if (!prod) throw Object.assign(new Error('Produit introuvable.'), { status: 404 });
      const suffix = parsed.data.skuSuffix.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      if (!suffix) throw Object.assign(new Error('Suffixe SKU invalide.'), { status: 400 });
      if (prod.variants.some((v) => v.skuSuffix.toUpperCase() === suffix)) {
        throw Object.assign(new Error(`Le suffixe SKU « ${suffix} » existe déjà sur ce produit.`), { status: 409 });
      }
      const variant: ProductVariant = {
        id: generateId('var'),
        label: parsed.data.label,
        skuSuffix: suffix,
        color: parsed.data.color || undefined,
        size: parsed.data.size || undefined,
        barcode: parsed.data.barcode,
        priceDeltaXof: parsed.data.priceDeltaXof,
        isActive: parsed.data.isActive,
      };
      prod.variants.push(variant);
      prod.updatedAt = new Date().toISOString();
      pushAudit(
        state,
        'VARIANT_CREATED',
        'PRODUCT',
        prod.id,
        `Ajout variante ${variant.label} (${prod.sku}-${variant.skuSuffix}) sur ${prod.name}.`,
        null,
        variant.skuSuffix,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return variant;
    });
    res.status(201).json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

catalogExtrasRouter.patch('/products/:id/variants/:variantId', requirePermission('catalog'), async (req, res) => {
  const schema = z.object({
    label: z.string().trim().min(1).max(80).optional(),
    color: z.string().trim().max(40).optional(),
    size: z.string().trim().max(30).optional(),
    barcode: z.string().trim().max(60).optional(),
    priceDeltaXof: z.coerce.number().int().min(-500000).max(500000).optional(),
    isActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Mise à jour variante invalide.' });
    return;
  }
  try {
    const updated = await withTransaction((state) => {
      const prod = state.products.find((p) => p.id === req.params.id);
      if (!prod) throw Object.assign(new Error('Produit introuvable.'), { status: 404 });
      const variant = prod.variants.find((v) => v.id === req.params.variantId);
      if (!variant) throw Object.assign(new Error('Variante introuvable.'), { status: 404 });
      if (parsed.data.label !== undefined) variant.label = parsed.data.label;
      if (parsed.data.color !== undefined) variant.color = parsed.data.color || undefined;
      if (parsed.data.size !== undefined) variant.size = parsed.data.size || undefined;
      if (parsed.data.barcode !== undefined) variant.barcode = parsed.data.barcode;
      if (parsed.data.priceDeltaXof !== undefined) variant.priceDeltaXof = parsed.data.priceDeltaXof;
      if (parsed.data.isActive !== undefined) variant.isActive = parsed.data.isActive;
      prod.updatedAt = new Date().toISOString();
      return variant;
    });
    res.json(updated);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

catalogExtrasRouter.delete('/products/:id/variants/:variantId', requirePermission('catalog'), async (req, res) => {
  try {
    await withTransaction((state) => {
      const prod = state.products.find((p) => p.id === req.params.id);
      if (!prod) throw Object.assign(new Error('Produit introuvable.'), { status: 404 });
      if (prod.variants.length <= 1) {
        throw Object.assign(new Error('Un produit doit conserver au moins une variante active.'), { status: 400 });
      }
      const idx = prod.variants.findIndex((v) => v.id === req.params.variantId);
      if (idx === -1) throw Object.assign(new Error('Variante introuvable.'), { status: 404 });
      const [removed] = prod.variants.splice(idx, 1);
      prod.updatedAt = new Date().toISOString();
      pushAudit(
        state,
        'VARIANT_REMOVED',
        'PRODUCT',
        prod.id,
        `Suppression variante ${removed.label} (${removed.skuSuffix}) sur ${prod.name}.`,
        removed.skuSuffix,
        null,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
    });
    res.json({ ok: true });
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

// ============================================================
// 3. MÉDIA PRODUIT AUTORISÉ (compression WebP/AVIF + Supabase Storage ou fallback local)
// ============================================================

catalogExtrasRouter.post('/products/:id/image', requirePermission('catalog'), async (req, res) => {
  const schema = z.object({
    dataUrl: z.string().min(32),
    imageAuthorized: z.boolean().default(true),
    imageSource: z.string().trim().max(120).optional().default('Upload back-office compressé'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Payload image invalide.' });
    return;
  }
  const match = parsed.data.dataUrl.match(/^data:(image\/(?:webp|avif|jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Format image non autorisé (WebP, AVIF, JPEG ou PNG requis).' });
    return;
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    res.status(400).json({ error: 'Taille image invalide (maximum 3 Mo).' });
    return;
  }
  const detected = sniffImageType(buffer);
  if (!detected) {
    res.status(400).json({ error: 'Signature binaire de fichier image invalide.' });
    return;
  }

  try {
    const safeProdId = String(req.params.id).replace(/[^a-zA-Z0-9_-]/g, '');
    const filename = `${safeProdId}-${crypto.randomUUID().slice(0, 8)}.${detected.ext}`;

    // 1. Tenter Supabase Storage (bucket product-media) si configuré
    let publicUrl = await uploadProductMediaToSupabase(filename, buffer, detected.mime);
    let storageProvider: 'supabase' | 'local' = 'supabase';

    // 2. Fallback propre vers public/uploads/products si le bucket n'est pas encore déployé
    if (!publicUrl) {
      storageProvider = 'local';
      if (!fs.existsSync(UPLOAD_DIR)) {
        fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      }
      fs.writeFileSync(path.join(UPLOAD_DIR, filename), buffer);
      publicUrl = `/uploads/products/${filename}`;
    }

    const updated = await withTransaction((state) => {
      const prod = state.products.find((p) => p.id === req.params.id);
      if (!prod) throw Object.assign(new Error('Produit introuvable.'), { status: 404 });
      const prevUrl = prod.imageUrl;
      prod.imageUrl = publicUrl;
      prod.imageAuthorized = parsed.data.imageAuthorized;
      prod.imageSource = parsed.data.imageSource;
      prod.updatedAt = new Date().toISOString();

      pushAudit(
        state,
        'PRODUCT_IMAGE_UPDATED',
        'PRODUCT',
        prod.id,
        `Média produit mis à jour (${detected.ext.toUpperCase()}, ${Math.round(buffer.length / 1024)} Ko, ${storageProvider}).`,
        prevUrl || 'aucun',
        `${storageProvider}:${filename}`,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return prod;
    });

    res.json({
      product: updated,
      imageUrl: publicUrl,
      storageProvider,
      mimeType: detected.mime,
      sizeBytes: buffer.length,
    });
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Impossible de téléverser l’image.' });
  }
});

// ============================================================
// 4. ACTIONS GROUPÉES (Produits & Stocks/Offres)
// ============================================================

catalogExtrasRouter.post('/products/bulk', requirePermission('catalog'), async (req, res) => {
  const schema = z.object({
    productIds: z.array(z.string().min(1)).min(1).max(200),
    action: z.enum(['SET_STATUS', 'ADJUST_PRICE_PCT', 'ADJUST_PRICE_DELTA', 'ASSIGN_CATEGORY', 'ASSIGN_BRAND']),
    publicationStatus: z.enum(['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'SUSPENDED']).optional(),
    pct: z.coerce.number().min(-50).max(200).optional(),
    deltaXof: z.coerce.number().int().min(-500000).max(500000).optional(),
    roundTo100: z.boolean().optional().default(true),
    categoryId: z.string().optional(),
    brandId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Action groupée produits invalide.' });
    return;
  }

  try {
    const result = await withTransaction((state) => {
      const d = parsed.data;
      const now = new Date().toISOString();
      let updatedCount = 0;
      const skipped: Array<{ productId: string; reason: string }> = [];

      const targetCategory = d.categoryId ? state.categories.find((c) => c.id === d.categoryId) : null;
      if (d.action === 'ASSIGN_CATEGORY' && !targetCategory) {
        throw Object.assign(new Error('Catégorie cible introuvable.'), { status: 400 });
      }
      const targetBrand = d.brandId ? (state.brands || []).find((b) => b.id === d.brandId) : null;
      if (d.action === 'ASSIGN_BRAND' && !targetBrand) {
        throw Object.assign(new Error('Marque cible introuvable.'), { status: 400 });
      }

      for (const pid of d.productIds) {
        const prod = state.products.find((p) => p.id === pid);
        if (!prod) continue;

        if (d.action === 'SET_STATUS' && d.publicationStatus) {
          if (d.publicationStatus === 'PUBLISHED') {
            const hasActiveOffer = state.offers.some((o) => {
              if (o.productId !== prod.id || !o.isActive) return false;
              const sup = state.suppliers.find((s) => s.id === o.supplierId);
              return sup?.status === 'ACTIVE';
            });
            if (!hasActiveOffer) {
              skipped.push({ productId: prod.sku, reason: 'Aucune offre fournisseur active' });
              continue;
            }
            const cat = state.categories.find((c) => c.id === prod.categoryId);
            if (cat?.requiresComplianceCheck && !prod.cosmeticCompliance?.verifiedByAdmin) {
              skipped.push({ productId: prod.sku, reason: 'Conformité cosmétique non validée' });
              continue;
            }
          }
          prod.publicationStatus = d.publicationStatus as PublicationStatus;
        } else if (d.action === 'ADJUST_PRICE_PCT' && d.pct !== undefined) {
          const raw = prod.publicPriceXof * (1 + d.pct / 100);
          const next = d.roundTo100 ? Math.round(raw / 100) * 100 : Math.round(raw);
          prod.publicPriceXof = Math.max(100, next);
        } else if (d.action === 'ADJUST_PRICE_DELTA' && d.deltaXof !== undefined) {
          const raw = prod.publicPriceXof + d.deltaXof;
          const next = d.roundTo100 ? Math.round(raw / 100) * 100 : Math.round(raw);
          prod.publicPriceXof = Math.max(100, next);
        } else if (d.action === 'ASSIGN_CATEGORY' && targetCategory) {
          prod.categoryId = targetCategory.id;
        } else if (d.action === 'ASSIGN_BRAND' && targetBrand) {
          prod.brandId = targetBrand.id;
          prod.brand = targetBrand.name;
        } else {
          continue;
        }

        prod.updatedAt = now;
        updatedCount++;
      }

      pushAudit(
        state,
        'PRODUCTS_BULK_UPDATE',
        'PRODUCT',
        `bulk:${updatedCount}`,
        `Action groupée ${d.action} sur ${updatedCount} produit(s) (${skipped.length} ignoré(s)).`,
        null,
        d.action,
        { name: req.auth!.displayName, role: req.auth!.effectiveRole }
      );
      return { updatedCount, skipped };
    });
    res.json(result);
  } catch (err: unknown) {
    const e = err as { status?: number; message?: string };
    res.status(e.status || 500).json({ error: e.message || 'Erreur serveur' });
  }
});

catalogExtrasRouter.post('/offers/bulk', requirePermission('inventory'), async (req, res) => {
  const schema = z.object({
    offerIds: z.array(z.string().min(1)).min(1).max(300),
    action: z.enum(['CONFIRM_DECLARED', 'SET_OUT_OF_STOCK', 'PAUSE', 'ACTIVATE', 'SET_PRIORITY']),
    priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    note: z.string().max(200).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Action groupée stocks invalide.' });
    return;
  }

  const result = await withTransaction((state) => {
    const d = parsed.data;
    const now = new Date().toISOString();
    let updatedCount = 0;

    for (const oid of d.offerIds) {
      const offer = state.offers.find((o) => o.id === oid);
      if (!offer) continue;
      const prevDeclared = offer.declaredQty;
      const prevVerified = offer.verifiedQty;

      if (d.action === 'CONFIRM_DECLARED') {
        offer.verifiedQty = Math.max(offer.reservedQty, offer.declaredQty);
        const free = offer.verifiedQty - offer.reservedQty;
        offer.stockStatus = free <= 0 ? 'OUT_OF_STOCK' : free <= 5 ? 'LOW_STOCK' : 'AVAILABLE';
        offer.lastStockCheckAt = now;
        offer.lastStockCheckSource = 'PHONE';
      } else if (d.action === 'SET_OUT_OF_STOCK') {
        offer.declaredQty = 0;
        offer.verifiedQty = offer.reservedQty;
        offer.stockStatus = 'OUT_OF_STOCK';
        offer.lastStockCheckAt = now;
      } else if (d.action === 'PAUSE') {
        offer.isActive = false;
        offer.stockStatus = 'PAUSED';
      } else if (d.action === 'ACTIVATE') {
        const sup = state.suppliers.find((s) => s.id === offer.supplierId);
        if (sup?.status !== 'ACTIVE') continue;
        offer.isActive = true;
        const free = Math.max(0, offer.verifiedQty - offer.reservedQty);
        offer.stockStatus = (free <= 0 ? 'TO_CONFIRM' : free <= 5 ? 'LOW_STOCK' : 'AVAILABLE') as StockStatus;
      } else if (d.action === 'SET_PRIORITY' && d.priority) {
        offer.priority = d.priority;
      }

      offer.lastUpdatedBy = req.auth!.displayName;
      offer.updatedAt = now;

      if (d.action === 'CONFIRM_DECLARED' || d.action === 'SET_OUT_OF_STOCK' || d.action === 'PAUSE') {
        state.inventoryEvents.unshift({
          id: generateId('iev'),
          offerId: offer.id,
          supplierId: offer.supplierId,
          productId: offer.productId,
          type: d.action === 'SET_OUT_OF_STOCK' ? 'OUT_OF_STOCK' : d.action === 'PAUSE' ? 'MANUAL_PAUSE' : 'CHECK_CONFIRMED',
          previousDeclaredQty: prevDeclared,
          newDeclaredQty: offer.declaredQty,
          previousVerifiedQty: prevVerified,
          newVerifiedQty: offer.verifiedQty,
          previousReservedQty: offer.reservedQty,
          newReservedQty: offer.reservedQty,
          source: 'BULK_ACTION',
          actor: req.auth!.displayName,
          note: d.note || `Action groupée : ${d.action}.`,
          createdAt: now,
        });
      }
      updatedCount++;
    }

    pushAudit(
      state,
      'OFFERS_BULK_UPDATE',
      'INVENTORY',
      `bulk:${updatedCount}`,
      `Action groupée stocks (${d.action}) sur ${updatedCount} offre(s).`,
      null,
      d.action,
      { name: req.auth!.displayName, role: req.auth!.effectiveRole }
    );
    return { updatedCount };
  });

  res.json(result);
});

// ============================================================
// 5. IMPORT CSV / EXCEL (produits centralisés + offres fournisseurs)
// ============================================================

catalogExtrasRouter.post('/catalog/import', requirePermission('catalog'), async (req, res) => {
  const rowSchema = z.object({
    sku: z.string().trim().min(2).max(40).optional(),
    name: z.string().trim().min(2).max(160),
    brand: z.string().trim().max(80).optional().default('Générique'),
    category: z.string().trim().min(1).max(100),
    description: z.string().trim().max(1000).optional().default(''),
    publicPriceXof: z.coerce.number().int().min(100),
    publicationStatus: z.enum(['DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'SUSPENDED']).optional().default('DRAFT'),
    supplierCode: z.string().trim().max(40).optional().default(''),
    purchasePriceXof: z.coerce.number().int().min(0).optional(),
    declaredQty: z.coerce.number().int().min(0).optional(),
    verifiedQty: z.coerce.number().int().min(0).optional(),
    priority: z.coerce.number().int().min(1).max(3).optional(),
  });

  const schema = z.object({
    mode: z.enum(['UPSERT_PRODUCTS_AND_OFFERS', 'UPDATE_STOCK_ONLY']).default('UPSERT_PRODUCTS_AND_OFFERS'),
    rows: z.array(rowSchema).min(1).max(500),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Fichier d’import invalide.' });
    return;
  }

  const summary = await withTransaction((state) => {
    if (!Array.isArray(state.brands)) state.brands = [];
    const now = new Date().toISOString();
    let productsCreated = 0;
    let productsUpdated = 0;
    let offersCreated = 0;
    let offersUpdated = 0;
    const errors: string[] = [];

    for (let idx = 0; idx < parsed.data.rows.length; idx++) {
      const r = parsed.data.rows[idx];
      const lineNo = idx + 2;

      const cat = state.categories.find(
        (c) =>
          c.id.toLowerCase() === r.category.toLowerCase() ||
          c.slug.toLowerCase() === slugify(r.category) ||
          c.name.toLowerCase() === r.category.toLowerCase()
      );
      if (!cat) {
        errors.push(`Ligne ${lineNo} : catégorie introuvable (« ${r.category} »).`);
        continue;
      }

      // Auto-résolution de la marque dans la table dédiée
      const brandName = (r.brand || 'Générique').trim();
      const brandSlug = slugify(brandName) || 'generique';
      let brand = state.brands.find((b) => b.slug === brandSlug);
      if (!brand) {
        brand = {
          id: generateId('brd'),
          name: brandName,
          slug: brandSlug,
          description: '',
          country: '',
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };
        state.brands.push(brand);
      }

      let product = r.sku
        ? state.products.find((p) => p.sku.toLowerCase() === r.sku!.toLowerCase())
        : state.products.find((p) => slugify(p.name) === slugify(r.name));

      if (parsed.data.mode === 'UPDATE_STOCK_ONLY' && !product) {
        errors.push(`Ligne ${lineNo} : SKU/produit introuvable (« ${r.sku || r.name} »).`);
        continue;
      }

      if (!product) {
        const autoSku = r.sku?.toUpperCase() || `${cat.slug.slice(0, 3).toUpperCase()}-${String(state.products.length + 1).padStart(3, '0')}`;
        product = {
          id: generateId('prod'),
          sku: autoSku,
          name: r.name,
          slug: slugify(r.name) || autoSku.toLowerCase(),
          description: r.description,
          categoryId: cat.id,
          brandId: brand.id,
          brand: brand.name,
          barcode: '',
          condition: 'NEW',
          specifications: {},
          variants: [{ id: generateId('var'), label: 'Standard', skuSuffix: 'STD', barcode: '', priceDeltaXof: 0, isActive: true }],
          publicPriceXof: Math.round(r.publicPriceXof),
          compareAtPriceXof: null,
          publicationStatus: (cat.requiresComplianceCheck && r.publicationStatus === 'PUBLISHED'
            ? 'PENDING_REVIEW'
            : r.publicationStatus) as PublicationStatus,
          featured: false,
          imageUrl: null,
          imageAuthorized: false,
          imageSource: 'Import CSV/Excel',
          cosmeticCompliance: cat.requiresComplianceCheck
            ? {
                originCountry: 'À vérifier',
                batchNumber: 'EN ATTENTE',
                expiryDate: '2027-12-31',
                ingredientsSummary: '',
                verifiedByAdmin: false,
                verifiedAt: null,
              }
            : null,
          createdAt: now,
          updatedAt: now,
        };
        state.products.unshift(product);
        productsCreated++;
      } else if (parsed.data.mode === 'UPSERT_PRODUCTS_AND_OFFERS') {
        product.name = r.name;
        product.categoryId = cat.id;
        product.brandId = brand.id;
        product.brand = brand.name;
        if (r.description) product.description = r.description;
        product.publicPriceXof = Math.round(r.publicPriceXof);
        product.updatedAt = now;
        productsUpdated++;
      }

      if (r.supplierCode) {
        const supplier = state.suppliers.find(
          (s) =>
            s.code.toLowerCase() === r.supplierCode.toLowerCase() ||
            s.id.toLowerCase() === r.supplierCode.toLowerCase() ||
            s.businessName.toLowerCase() === r.supplierCode.toLowerCase()
        );
        if (!supplier) {
          errors.push(`Ligne ${lineNo} : fournisseur introuvable (« ${r.supplierCode} »).`);
          continue;
        }
        const existingOffer = state.offers.find(
          (o) => o.productId === product!.id && o.supplierId === supplier.id
        );
        const declared = r.declaredQty ?? existingOffer?.declaredQty ?? 0;
        const verified = r.verifiedQty ?? existingOffer?.verifiedQty ?? 0;
        const prio = (r.priority === 1 || r.priority === 2 || r.priority === 3 ? r.priority : existingOffer?.priority ?? 2) as 1 | 2 | 3;

        if (existingOffer) {
          if (r.purchasePriceXof && r.purchasePriceXof >= 100) {
            existingOffer.purchasePriceXof = Math.round(r.purchasePriceXof);
          }
          existingOffer.declaredQty = declared;
          existingOffer.verifiedQty = Math.max(existingOffer.reservedQty, verified);
          existingOffer.priority = prio;
          const free = existingOffer.verifiedQty - existingOffer.reservedQty;
          existingOffer.stockStatus =
            declared === 0 && verified === 0
              ? 'OUT_OF_STOCK'
              : free <= 0
                ? 'TO_CONFIRM'
                : free <= 5
                  ? 'LOW_STOCK'
                  : 'AVAILABLE';
          existingOffer.lastStockCheckAt = now;
          existingOffer.lastUpdatedBy = req.auth!.displayName;
          existingOffer.updatedAt = now;
          offersUpdated++;
        } else if (r.purchasePriceXof && r.purchasePriceXof >= 100) {
          const free = verified;
          state.offers.unshift({
            id: generateId('off'),
            supplierId: supplier.id,
            productId: product.id,
            supplierReference: `${supplier.code}-${product.sku}`,
            purchasePriceXof: Math.round(r.purchasePriceXof),
            suggestedRetailPriceXof: product.publicPriceXof,
            declaredQty: declared,
            verifiedQty: verified,
            reservedQty: 0,
            stockStatus:
              supplier.status !== 'ACTIVE'
                ? 'PAUSED'
                : declared === 0
                  ? 'OUT_OF_STOCK'
                  : free <= 0
                    ? 'TO_CONFIRM'
                    : free <= 5
                      ? 'LOW_STOCK'
                      : 'AVAILABLE',
            preparationDelayHours: supplier.preparationDelayHours,
            deliveryCoverage: [supplier.commune, 'Plateau', 'Cocody'],
            priority: prio,
            isActive: supplier.status === 'ACTIVE',
            lastStockCheckAt: now,
            lastStockCheckSource: 'SYSTEM',
            lastUpdatedBy: req.auth!.displayName,
            variantNotes: 'Import CSV/Excel',
            createdAt: now,
            updatedAt: now,
          });
          offersCreated++;
        }
      }
    }

    pushAudit(
      state,
      'CATALOG_IMPORTED',
      'PRODUCT',
      'import',
      `Import catalogue : +${productsCreated} créés, ${productsUpdated} maj, +${offersCreated} offres créées, ${offersUpdated} maj, ${errors.length} erreur(s).`,
      null,
      parsed.data.mode,
      { name: req.auth!.displayName, role: req.auth!.effectiveRole }
    );

    return { productsCreated, productsUpdated, offersCreated, offersUpdated, errors };
  });

  res.json(summary);
});
