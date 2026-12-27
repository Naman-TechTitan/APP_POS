import express from 'express';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  branches,
  businesses,
  businessIndustries,
  businessSettings,
  inventory,
  menuModifierOptions,
  menuModifiers,
  productAttributeDefinitions,
  productAttributeValues,
  productBatches,
  productCategories,
  productExpiryRecords,
  productImportMappings,
  productQrCodes,
  products,
  productUnits,
  productVariantAttributes,
  productVariantInventory,
  productVariants,
  restaurantMenuItems,
} from '../db/schema.ts';
import {
  getIndustryTemplate,
  INDUSTRY_TEMPLATES,
  mergeIndustryCapabilities,
  type IndustryKey,
} from '../config/industries.ts';
import { getIndustryExcelSchema, getTemplateFilename } from '../config/industrySchemas.ts';
import { getBusinessTypeDefinition } from '../config/businessConfig.ts';
import { canAccessBranch, requireRoles, type AuthRequest } from '../middleware/auth.ts';
import {
  allocateProductCodeBatch,
  buildProductQrUrl,
  ensureProductQr,
  makeQrToken,
  resolvePublicBaseUrl,
} from './qrHelpers.ts';
import { broadcastToBusiness } from './realtime.ts';

export const industryRouter = express.Router();

const MANAGER_ROLES = ['Owner', 'Store Manager', 'Inventory Clerk', 'Business Owner', 'Business Admin', 'Branch Manager', 'Inventory Manager'];
const ADMIN_ROLES = ['Owner', 'Store Manager', 'Business Owner', 'Business Admin'];

const slugifyKey = (raw: string) =>
  raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'custom_field';

/**
 * Non-destructively seeds business industries, default categories, units,
 * and attribute definitions without modifying or deleting any existing data.
 */
export async function seedIndustryDefaults(
  businessId: number,
  industryKeys: string[],
  customLabel = ''
): Promise<void> {
  const cleanKeys = Array.from(
    new Set(
      industryKeys
        .map((k) => k.trim().toLowerCase())
        .filter((k) => INDUSTRY_TEMPLATES.some((t) => t.key === k))
    )
  ) as IndustryKey[];

  const activeKeys: IndustryKey[] = cleanKeys.length > 0 ? cleanKeys : ['general_retail'];

  // Upsert business_industries rows
  for (let i = 0; i < activeKeys.length; i++) {
    const key = activeKeys[i];
    await db
      .insert(businessIndustries)
      .values({
        businessId,
        industryKey: key,
        customLabel: key === 'custom' ? customLabel.trim() : '',
        isPrimary: i === 0,
        configJson: {},
      })
      .onConflictDoUpdate({
        target: [businessIndustries.businessId, businessIndustries.industryKey],
        set: {
          customLabel: key === 'custom' ? customLabel.trim() : '',
          isPrimary: i === 0,
          updatedAt: new Date(),
        },
      });
  }

  // Update primary category label on businesses row for display consistency
  const primaryTemplate = getIndustryTemplate(activeKeys[0]);
  await db
    .update(businesses)
    .set({
      category:
        activeKeys[0] === 'custom' && customLabel.trim()
          ? customLabel.trim()
          : primaryTemplate.label,
      updatedAt: new Date(),
    })
    .where(eq(businesses.id, businessId));

  // Non-destructively seed default categories, units, and attribute definitions
  for (const key of activeKeys) {
    const tpl = getIndustryTemplate(key);

    for (let i = 0; i < tpl.defaultCategories.length; i++) {
      await db
        .insert(productCategories)
        .values({
          businessId,
          name: tpl.defaultCategories[i],
          industryKey: key,
          sortOrder: i,
        })
        .onConflictDoNothing();
    }

    for (const u of tpl.defaultUnits) {
      await db
        .insert(productUnits)
        .values({
          businessId,
          code: u.code,
          label: u.label,
          category: u.category,
          allowsDecimal: Boolean(u.allowsDecimal),
          conversionFactor: 1,
        })
        .onConflictDoNothing();
    }

    for (let i = 0; i < tpl.defaultAttributes.length; i++) {
      const a = tpl.defaultAttributes[i];
      await db
        .insert(productAttributeDefinitions)
        .values({
          businessId,
          industryKey: key,
          key: a.key,
          label: a.label,
          dataType: a.dataType,
          optionsJson: a.options ?? [],
          unit: a.unit ?? '',
          isRequired: false,
          isFilterable: Boolean(a.filterable),
          isVariantAxis: Boolean(a.variantAxis),
          isSystem: true,
          sortOrder: i,
        })
        .onConflictDoNothing();
    }
  }
}

async function ensureBusinessIndustryLoaded(businessId: number) {
  let rows = await db
    .select()
    .from(businessIndustries)
    .where(eq(businessIndustries.businessId, businessId))
    .orderBy(desc(businessIndustries.isPrimary), asc(businessIndustries.id));

  if (rows.length === 0) {
    // Infer sensible default from existing business category label without losing data
    const [biz] = await db
      .select({ category: businesses.category })
      .from(businesses)
      .where(eq(businesses.id, businessId))
      .limit(1);
    const cat = (biz?.category ?? '').toLowerCase();
    let inferred: IndustryKey = 'general_retail';
    if (cat.includes('cloth') || cat.includes('fashion') || cat.includes('apparel') || cat.includes('baby')) {
      inferred = 'clothing';
    } else if (cat.includes('grocery') || cat.includes('supermarket') || cat.includes('kirana')) {
      inferred = 'grocery';
    } else if (cat.includes('wholesale') || cat.includes('distribut')) {
      inferred = 'wholesale';
    } else if (cat.includes('restaurant') || cat.includes('cafe') || cat.includes('food')) {
      inferred = 'restaurant';
    } else if (cat.includes('bakery')) {
      inferred = 'bakery';
    } else if (cat.includes('pharma') || cat.includes('medical')) {
      inferred = 'pharmacy';
    } else if (cat.includes('electron')) {
      inferred = 'electronics';
    } else if (cat.includes('hardware') || cat.includes('building')) {
      inferred = 'hardware';
    } else if (cat.includes('cosmetic')) {
      inferred = 'cosmetics';
    } else if (cat.includes('footwear') || cat.includes('shoe')) {
      inferred = 'footwear';
    } else if (cat.includes('mobile')) {
      inferred = 'mobile';
    }
    await seedIndustryDefaults(businessId, [inferred]);
    rows = await db
      .select()
      .from(businessIndustries)
      .where(eq(businessIndustries.businessId, businessId))
      .orderBy(desc(businessIndustries.isPrimary), asc(businessIndustries.id));
  }
  return rows;
}

// ─── Industry Profile & Defaults ───────────────────────────────────────────────
industryRouter.get('/profile', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const indRows = await ensureBusinessIndustryLoaded(bizId);
    const keys = indRows.map((r) => r.industryKey);
    const capabilities = mergeIndustryCapabilities(keys);

    const [categories, units, attributes, recentImports] = await Promise.all([
      db
        .select()
        .from(productCategories)
        .where(eq(productCategories.businessId, bizId))
        .orderBy(asc(productCategories.sortOrder), asc(productCategories.name)),
      db
        .select()
        .from(productUnits)
        .where(eq(productUnits.businessId, bizId))
        .orderBy(asc(productUnits.category), asc(productUnits.label)),
      db
        .select()
        .from(productAttributeDefinitions)
        .where(eq(productAttributeDefinitions.businessId, bizId))
        .orderBy(asc(productAttributeDefinitions.sortOrder), asc(productAttributeDefinitions.label)),
      db
        .select()
        .from(productImportMappings)
        .where(eq(productImportMappings.businessId, bizId))
        .orderBy(desc(productImportMappings.createdAt))
        .limit(10),
    ]);

    res.json({
      industries: indRows,
      industryKeys: keys,
      primaryIndustry: keys[0] ?? 'general_retail',
      customLabel: indRows.find((r) => r.industryKey === 'custom')?.customLabel ?? '',
      capabilities,
      categories,
      units,
      attributes,
      recentImports,
      templates: INDUSTRY_TEMPLATES.map((t) => ({
        key: t.key,
        label: t.label,
        shortLabel: t.shortLabel,
        description: t.description,
        posMode: t.posMode,
        supportsVariants: t.supportsVariants,
        supportsBatches: t.supportsBatches,
        supportsWholesaleSlabs: t.supportsWholesaleSlabs,
        supportsMenuModifiers: t.supportsMenuModifiers,
      })),
    });
  } catch (err) {
    console.error('GET /api/industry/profile failed:', err);
    res.status(500).json({ error: 'Failed to load business industry profile.' });
  }
});

industryRouter.put('/profile', requireRoles(ADMIN_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    industryKeys: z.array(z.string().min(1).max(40)).min(1).max(6),
    customLabel: z.string().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select at least one valid business type.' });
    return;
  }

  try {
    const bizId = req.authCtx!.businessId!;
    const validKeys = parsed.data.industryKeys.filter((k) =>
      INDUSTRY_TEMPLATES.some((t) => t.key === k)
    );
    if (validKeys.length === 0) {
      res.status(400).json({ error: 'No recognized industry template selected.' });
      return;
    }

    // Remove unselected industry links (never deletes products, categories, or custom attributes!)
    const existing = await db
      .select()
      .from(businessIndustries)
      .where(eq(businessIndustries.businessId, bizId));
    for (const row of existing) {
      if (!validKeys.includes(row.industryKey)) {
        await db.delete(businessIndustries).where(eq(businessIndustries.id, row.id));
      }
    }

    await seedIndustryDefaults(bizId, validKeys, parsed.data.customLabel ?? '');
    broadcastToBusiness(bizId, 'settings', 'update');

    const updated = await ensureBusinessIndustryLoaded(bizId);
    const keys = updated.map((r) => r.industryKey);
    res.json({
      industries: updated,
      industryKeys: keys,
      primaryIndustry: keys[0] ?? 'general_retail',
      capabilities: mergeIndustryCapabilities(keys),
    });
  } catch (err) {
    console.error('PUT /api/industry/profile failed:', err);
    res.status(500).json({ error: 'Failed to update business industry settings.' });
  }
});

// ─── Categories CRUD ───────────────────────────────────────────────────────────
industryRouter.post('/categories', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().min(1).max(80),
    industryKey: z.string().max(40).optional(),
    description: z.string().max(200).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Category name is required.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    const [row] = await db
      .insert(productCategories)
      .values({
        businessId: bizId,
        name: parsed.data.name.trim(),
        industryKey: parsed.data.industryKey ?? 'general_retail',
        description: parsed.data.description ?? '',
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      const [existing] = await db
        .select()
        .from(productCategories)
        .where(and(eq(productCategories.businessId, bizId), eq(productCategories.name, parsed.data.name.trim())))
        .limit(1);
      res.status(200).json({ category: existing, duplicate: true });
      return;
    }
    res.status(201).json({ category: row });
  } catch (err) {
    console.error('POST /api/industry/categories failed:', err);
    res.status(500).json({ error: 'Failed to create category.' });
  }
});

// ─── Custom Product Attribute Definitions CRUD ─────────────────────────────────
industryRouter.post('/attributes', requireRoles(ADMIN_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    label: z.string().min(1).max(60),
    key: z.string().max(48).optional(),
    dataType: z.enum(['text', 'number', 'dropdown', 'multi_select', 'date', 'checkbox', 'measurement', 'image']).default('text'),
    options: z.array(z.string().min(1).max(60)).optional(),
    unit: z.string().max(20).optional(),
    isRequired: z.boolean().optional(),
    isFilterable: z.boolean().optional(),
    isVariantAxis: z.boolean().optional(),
    industryKey: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid custom field definition.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    const key = slugifyKey(parsed.data.key || parsed.data.label);
    const [existing] = await db
      .select()
      .from(productAttributeDefinitions)
      .where(and(eq(productAttributeDefinitions.businessId, bizId), eq(productAttributeDefinitions.key, key)))
      .limit(1);
    if (existing) {
      res.status(409).json({ error: `A field with key "${key}" already exists.` });
      return;
    }
    const [created] = await db
      .insert(productAttributeDefinitions)
      .values({
        businessId: bizId,
        industryKey: parsed.data.industryKey ?? 'custom',
        key,
        label: parsed.data.label.trim(),
        dataType: parsed.data.dataType,
        optionsJson: (parsed.data.options ?? []).map((s) => s.trim()).filter(Boolean),
        unit: (parsed.data.unit ?? '').trim(),
        isRequired: Boolean(parsed.data.isRequired),
        isFilterable: Boolean(parsed.data.isFilterable),
        isVariantAxis: Boolean(parsed.data.isVariantAxis),
        isSystem: false,
      })
      .returning();
    broadcastToBusiness(bizId, 'settings', 'create', String(created.id));
    res.status(201).json({ attribute: created });
  } catch (err) {
    console.error('POST /api/industry/attributes failed:', err);
    res.status(500).json({ error: 'Failed to create custom field.' });
  }
});

industryRouter.delete('/attributes/:id', requireRoles(ADMIN_ROLES), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid attribute ID.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    const [deleted] = await db
      .delete(productAttributeDefinitions)
      .where(and(eq(productAttributeDefinitions.id, id), eq(productAttributeDefinitions.businessId, bizId)))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: 'Field not found.' });
      return;
    }
    res.json({ deleted: true });
  } catch (err) {
    console.error('DELETE /api/industry/attributes/:id failed:', err);
    res.status(500).json({ error: 'Failed to delete custom field.' });
  }
});

// ─── Units CRUD ────────────────────────────────────────────────────────────────
industryRouter.post('/units', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    code: z.string().min(1).max(20),
    label: z.string().min(1).max(50),
    category: z.enum(['count', 'weight', 'volume', 'length', 'pack']).default('count'),
    allowsDecimal: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid unit payload.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    const code = parsed.data.code.trim().toLowerCase();
    const [unit] = await db
      .insert(productUnits)
      .values({
        businessId: bizId,
        code,
        label: parsed.data.label.trim(),
        category: parsed.data.category,
        allowsDecimal: Boolean(parsed.data.allowsDecimal),
      })
      .onConflictDoNothing()
      .returning();
    if (!unit) {
      res.status(409).json({ error: 'Unit code already exists.' });
      return;
    }
    res.status(201).json({ unit });
  } catch (err) {
    console.error('POST /api/industry/units failed:', err);
    res.status(500).json({ error: 'Failed to add unit.' });
  }
});

// ─── Product Variants CRUD (Shared Catalog, Branch-Specific Stock) ────────────
industryRouter.get('/variants', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const productId = req.query.productId ? Number(req.query.productId) : null;
    const branchId = req.query.branchId ? Number(req.query.branchId) : req.authCtx!.activeBranchId;

    const varRows = await db
      .select()
      .from(productVariants)
      .where(
        productId && Number.isInteger(productId)
          ? and(eq(productVariants.businessId, bizId), eq(productVariants.productId, productId))
          : eq(productVariants.businessId, bizId)
      )
      .orderBy(asc(productVariants.productId), asc(productVariants.label));

    const varIds = varRows.map((v) => v.id);
    const invRows =
      varIds.length > 0
        ? await db
            .select()
            .from(productVariantInventory)
            .where(and(eq(productVariantInventory.businessId, bizId), inArray(productVariantInventory.variantId, varIds)))
        : [];

    const branchStockMap = new Map<number, number>();
    const totalStockMap = new Map<number, number>();
    for (const iv of invRows) {
      totalStockMap.set(iv.variantId, (totalStockMap.get(iv.variantId) ?? 0) + iv.quantity);
      if (branchId && iv.branchId === branchId) {
        branchStockMap.set(iv.variantId, iv.quantity);
      }
    }

    res.json({
      variants: varRows.map((v) => ({
        ...v,
        branchStock: branchId ? branchStockMap.get(v.id) ?? 0 : totalStockMap.get(v.id) ?? 0,
        combinedStock: totalStockMap.get(v.id) ?? 0,
      })),
    });
  } catch (err) {
    console.error('GET /api/industry/variants failed:', err);
    res.status(500).json({ error: 'Failed to load variants.' });
  }
});

industryRouter.post('/products/:id/variants', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const productId = Number(req.params.id);
  const schema = z.object({
    branchId: z.number().int().positive(),
    sku: z.string().min(1).max(60),
    barcode: z.string().max(60).optional(),
    label: z.string().min(1).max(100),
    price: z.number().min(0),
    mrp: z.number().min(0).optional(),
    cost: z.number().min(0).optional(),
    stock: z.number().int().min(0).default(0),
    attributes: z.record(z.string(), z.string()).default({}),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(productId) || productId <= 0) {
    res.status(400).json({ error: parsed.success ? 'Invalid product ID.' : parsed.error.issues[0]?.message ?? 'Invalid variant payload.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!canAccessBranch(ctx, parsed.data.branchId)) {
    res.status(403).json({ error: 'Not authorized for this branch.' });
    return;
  }

  try {
    const [prod] = await db
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.businessId, bizId)))
      .limit(1);
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [variant] = await tx
        .insert(productVariants)
        .values({
          businessId: bizId,
          productId,
          sku: parsed.data.sku.trim().toUpperCase(),
          barcode: (parsed.data.barcode ?? '').trim(),
          label: parsed.data.label.trim(),
          price: parsed.data.price,
          mrp: parsed.data.mrp ?? parsed.data.price,
          cost: parsed.data.cost ?? prod.cost,
          attributesJson: parsed.data.attributes,
        })
        .returning();

      const entries = Object.entries(parsed.data.attributes).filter(([, val]) => val && val.trim());
      if (entries.length > 0) {
        await tx.insert(productVariantAttributes).values(
          entries.map(([k, v]) => ({
            businessId: bizId,
            variantId: variant.id,
            attributeKey: k.trim().toLowerCase(),
            attributeValue: v.trim(),
          }))
        );
      }

      await tx.insert(productVariantInventory).values({
        businessId: bizId,
        branchId: parsed.data.branchId,
        variantId: variant.id,
        quantity: parsed.data.stock,
      });

      await tx
        .update(products)
        .set({ hasVariants: true, updatedAt: new Date() })
        .where(eq(products.id, productId));

      return variant;
    });

    broadcastToBusiness(bizId, 'products', 'create', String(productId), parsed.data.branchId);
    res.status(201).json({ variant: { ...created, branchStock: parsed.data.stock, combinedStock: parsed.data.stock } });
  } catch (err: unknown) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '23505') {
      res.status(409).json({ error: 'A variant with that SKU already exists in your business.' });
      return;
    }
    console.error('POST /api/industry/products/:id/variants failed:', err);
    res.status(500).json({ error: 'Failed to create variant.' });
  }
});

industryRouter.patch('/variants/:id', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    branchId: z.number().int().positive().optional(),
    price: z.number().min(0).optional(),
    mrp: z.number().min(0).optional(),
    cost: z.number().min(0).optional(),
    stock: z.number().int().min(0).optional(),
    isActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid variant update payload.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const [existing] = await db
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.id, id), eq(productVariants.businessId, bizId)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Variant not found.' });
      return;
    }

    const patch: Partial<typeof productVariants.$inferInsert> = { updatedAt: new Date() };
    if (parsed.data.price !== undefined) patch.price = parsed.data.price;
    if (parsed.data.mrp !== undefined) patch.mrp = parsed.data.mrp;
    if (parsed.data.cost !== undefined) patch.cost = parsed.data.cost;
    if (parsed.data.isActive !== undefined) patch.isActive = parsed.data.isActive;
    const [updated] = await db.update(productVariants).set(patch).where(eq(productVariants.id, id)).returning();

    if (parsed.data.stock !== undefined && parsed.data.branchId) {
      if (!canAccessBranch(ctx, parsed.data.branchId)) {
        res.status(403).json({ error: 'Not authorized for this branch.' });
        return;
      }
      await db
        .insert(productVariantInventory)
        .values({
          businessId: bizId,
          branchId: parsed.data.branchId,
          variantId: id,
          quantity: parsed.data.stock,
        })
        .onConflictDoUpdate({
          target: [productVariantInventory.branchId, productVariantInventory.variantId],
          set: { quantity: parsed.data.stock, updatedAt: new Date() },
        });
    }

    broadcastToBusiness(bizId, 'inventory', 'update', String(existing.productId), parsed.data.branchId);
    res.json({ variant: updated });
  } catch (err) {
    console.error('PATCH /api/industry/variants/:id failed:', err);
    res.status(500).json({ error: 'Failed to update variant.' });
  }
});

industryRouter.delete('/variants/:id', requireRoles(ADMIN_ROLES), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid variant ID.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    const [deleted] = await db
      .delete(productVariants)
      .where(and(eq(productVariants.id, id), eq(productVariants.businessId, bizId)))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: 'Variant not found.' });
      return;
    }
    broadcastToBusiness(bizId, 'products', 'delete', String(deleted.productId));
    res.json({ deleted: true });
  } catch (err) {
    console.error('DELETE /api/industry/variants/:id failed:', err);
    res.status(500).json({ error: 'Failed to delete variant.' });
  }
});

// ─── Batches & Expiry Tracking (Grocery / Pharmacy / Bakery / Wholesale) ───────
function computeBatchStatus(expiryDate: string, qty: number): string {
  if (qty <= 0) return 'Exhausted';
  if (!expiryDate) return 'Active';
  const today = new Date().toISOString().slice(0, 10);
  if (expiryDate < today) return 'Expired';
  const soon = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  if (expiryDate <= soon) return 'Expiring Soon';
  return 'Active';
}

industryRouter.get('/batches', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const reqBranch = req.query.branchId === 'all' ? 'all' : req.query.branchId ? Number(req.query.branchId) : ctx.activeBranchId;
    if (typeof reqBranch === 'number' && !canAccessBranch(ctx, reqBranch)) {
      res.status(403).json({ error: 'Not authorized for this branch.' });
      return;
    }

    const conds = [eq(productBatches.businessId, bizId)];
    if (typeof reqBranch === 'number') conds.push(eq(productBatches.branchId, reqBranch));
    if (req.query.productId) conds.push(eq(productBatches.productId, Number(req.query.productId)));

    const rows = await db
      .select({
        id: productBatches.id,
        branchId: productBatches.branchId,
        productId: productBatches.productId,
        productName: products.name,
        sku: products.sku,
        unit: products.unit,
        batchNumber: productBatches.batchNumber,
        mfgDate: productBatches.mfgDate,
        expiryDate: productBatches.expiryDate,
        quantity: productBatches.quantity,
        purchasePrice: productBatches.purchasePrice,
        sellingPrice: productBatches.sellingPrice,
        mrp: productBatches.mrp,
        supplierId: productBatches.supplierId,
      })
      .from(productBatches)
      .innerJoin(products, eq(products.id, productBatches.productId))
      .where(and(...conds))
      .orderBy(asc(productBatches.expiryDate), desc(productBatches.id));

    const enriched = rows.map((r) => ({
      ...r,
      status: computeBatchStatus(r.expiryDate, r.quantity),
    }));

    const filter = String(req.query.filter ?? '');
    const filtered =
      filter === 'expired'
        ? enriched.filter((b) => b.status === 'Expired')
        : filter === 'expiring_soon'
        ? enriched.filter((b) => b.status === 'Expiring Soon')
        : enriched;

    res.json({
      batches: filtered,
      summary: {
        total: enriched.length,
        expiredCount: enriched.filter((b) => b.status === 'Expired').length,
        expiringSoonCount: enriched.filter((b) => b.status === 'Expiring Soon').length,
      },
    });
  } catch (err) {
    console.error('GET /api/industry/batches failed:', err);
    res.status(500).json({ error: 'Failed to load batches.' });
  }
});

industryRouter.post('/products/:id/batches', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const productId = Number(req.params.id);
  const schema = z.object({
    branchId: z.number().int().positive(),
    batchNumber: z.string().min(1).max(60),
    mfgDate: z.string().max(10).optional(),
    expiryDate: z.string().max(10).optional(),
    quantity: z.number().min(0),
    purchasePrice: z.number().min(0).optional(),
    sellingPrice: z.number().min(0).optional(),
    mrp: z.number().min(0).optional(),
    supplierId: z.number().int().positive().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(productId) || productId <= 0) {
    res.status(400).json({ error: 'Invalid batch payload.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!canAccessBranch(ctx, parsed.data.branchId)) {
    res.status(403).json({ error: 'Not authorized for this branch.' });
    return;
  }

  try {
    const [prod] = await db
      .select()
      .from(products)
      .where(and(eq(products.id, productId), eq(products.businessId, bizId)))
      .limit(1);
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const exp = (parsed.data.expiryDate ?? '').trim();
    const status = computeBatchStatus(exp, parsed.data.quantity);

    const [batch] = await db
      .insert(productBatches)
      .values({
        businessId: bizId,
        branchId: parsed.data.branchId,
        productId,
        batchNumber: parsed.data.batchNumber.trim().toUpperCase(),
        mfgDate: (parsed.data.mfgDate ?? '').trim(),
        expiryDate: exp,
        quantity: parsed.data.quantity,
        purchasePrice: parsed.data.purchasePrice ?? prod.cost,
        sellingPrice: parsed.data.sellingPrice ?? prod.price,
        mrp: parsed.data.mrp ?? prod.mrp,
        supplierId: parsed.data.supplierId ?? null,
        status,
      })
      .onConflictDoUpdate({
        target: [productBatches.branchId, productBatches.productId, productBatches.batchNumber],
        set: {
          mfgDate: (parsed.data.mfgDate ?? '').trim(),
          expiryDate: exp,
          quantity: parsed.data.quantity,
          purchasePrice: parsed.data.purchasePrice ?? prod.cost,
          sellingPrice: parsed.data.sellingPrice ?? prod.price,
          mrp: parsed.data.mrp ?? prod.mrp,
          status,
          updatedAt: new Date(),
        },
      })
      .returning();

    await db.update(products).set({ trackBatches: true, updatedAt: new Date() }).where(eq(products.id, productId));

    if (exp && (status === 'Expired' || status === 'Expiring Soon')) {
      await db.insert(productExpiryRecords).values({
        businessId: bizId,
        branchId: parsed.data.branchId,
        productId,
        batchId: batch.id,
        expiryDate: exp,
        alertStatus: status === 'Expired' ? 'Expired' : 'Critical',
        notes: `Batch ${batch.batchNumber} flagged during entry`,
      });
    }

    broadcastToBusiness(bizId, 'inventory', 'update', String(productId), parsed.data.branchId);
    res.status(201).json({ batch });
  } catch (err) {
    console.error('POST /api/industry/products/:id/batches failed:', err);
    res.status(500).json({ error: 'Failed to save product batch.' });
  }
});

// ─── Restaurant Menu Items & Modifiers ─────────────────────────────────────────
industryRouter.get('/menu-items', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const rows = await db
      .select({
        id: restaurantMenuItems.id,
        productId: restaurantMenuItems.productId,
        name: products.name,
        sku: products.sku,
        price: products.price,
        gstRate: products.gstRate,
        menuCategory: restaurantMenuItems.menuCategory,
        portionSize: restaurantMenuItems.portionSize,
        dietType: restaurantMenuItems.dietType,
        prepNotes: restaurantMenuItems.prepNotes,
        prepTimeMins: restaurantMenuItems.prepTimeMins,
        isAvailable: restaurantMenuItems.isAvailable,
        imageUrl: restaurantMenuItems.imageUrl,
      })
      .from(restaurantMenuItems)
      .innerJoin(products, eq(products.id, restaurantMenuItems.productId))
      .where(and(eq(restaurantMenuItems.businessId, bizId), eq(products.archived, false)))
      .orderBy(asc(restaurantMenuItems.menuCategory), asc(products.name));

    const modRows = await db
      .select()
      .from(menuModifiers)
      .where(eq(menuModifiers.businessId, bizId))
      .orderBy(asc(menuModifiers.sortOrder), asc(menuModifiers.name));
    const optRows = await db
      .select()
      .from(menuModifierOptions)
      .where(eq(menuModifierOptions.businessId, bizId))
      .orderBy(asc(menuModifierOptions.sortOrder), asc(menuModifierOptions.label));

    const optsByMod = new Map<number, typeof optRows>();
    for (const o of optRows) {
      const list = optsByMod.get(o.modifierId) ?? [];
      list.push(o);
      optsByMod.set(o.modifierId, list);
    }

    const modifiers = modRows.map((m) => ({
      ...m,
      options: optsByMod.get(m.id) ?? [],
    }));

    res.json({ menuItems: rows, modifiers });
  } catch (err) {
    console.error('GET /api/industry/menu-items failed:', err);
    res.status(500).json({ error: 'Failed to load menu items.' });
  }
});

industryRouter.post('/menu-items', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    productId: z.number().int().positive(),
    menuCategory: z.string().min(1).max(60),
    portionSize: z.string().max(40).default('Regular'),
    dietType: z.enum(['Veg', 'Non-Veg', 'Vegan', 'Egg', 'Eggless', 'Jain']).default('Veg'),
    prepNotes: z.string().max(240).default(''),
    prepTimeMins: z.number().int().min(0).max(240).default(15),
    isAvailable: z.boolean().default(true),
    imageUrl: z.string().max(500).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid menu item payload.' });
    return;
  }

  try {
    const bizId = req.authCtx!.businessId!;
    const [prod] = await db
      .select()
      .from(products)
      .where(and(eq(products.id, parsed.data.productId), eq(products.businessId, bizId)))
      .limit(1);
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const [item] = await db
      .insert(restaurantMenuItems)
      .values({
        businessId: bizId,
        productId: parsed.data.productId,
        menuCategory: parsed.data.menuCategory.trim(),
        portionSize: parsed.data.portionSize.trim(),
        dietType: parsed.data.dietType,
        prepNotes: parsed.data.prepNotes.trim(),
        prepTimeMins: parsed.data.prepTimeMins,
        isAvailable: parsed.data.isAvailable,
        imageUrl: parsed.data.imageUrl.trim(),
      })
      .onConflictDoUpdate({
        target: [restaurantMenuItems.productId],
        set: {
          menuCategory: parsed.data.menuCategory.trim(),
          portionSize: parsed.data.portionSize.trim(),
          dietType: parsed.data.dietType,
          prepNotes: parsed.data.prepNotes.trim(),
          prepTimeMins: parsed.data.prepTimeMins,
          isAvailable: parsed.data.isAvailable,
          imageUrl: parsed.data.imageUrl.trim(),
          updatedAt: new Date(),
        },
      })
      .returning();

    await db.update(products).set({ isMenuItem: true, updatedAt: new Date() }).where(eq(products.id, prod.id));
    broadcastToBusiness(bizId, 'products', 'update', String(prod.id));
    res.status(201).json({ menuItem: item });
  } catch (err) {
    console.error('POST /api/industry/menu-items failed:', err);
    res.status(500).json({ error: 'Failed to save menu item.' });
  }
});

industryRouter.post('/modifiers', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    menuItemId: z.number().int().positive().nullable().optional(),
    name: z.string().min(1).max(60),
    selectionType: z.enum(['single', 'multi']).default('multi'),
    isRequired: z.boolean().default(false),
    options: z
      .array(z.object({ label: z.string().min(1).max(60), priceDelta: z.number().min(0).default(0) }))
      .min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Modifier group name and at least one option are required.' });
    return;
  }

  try {
    const bizId = req.authCtx!.businessId!;
    const created = await db.transaction(async (tx) => {
      const [mod] = await tx
        .insert(menuModifiers)
        .values({
          businessId: bizId,
          menuItemId: parsed.data.menuItemId ?? null,
          name: parsed.data.name.trim(),
          selectionType: parsed.data.selectionType,
          isRequired: parsed.data.isRequired,
        })
        .returning();

      const opts = await tx
        .insert(menuModifierOptions)
        .values(
          parsed.data.options.map((o, idx) => ({
            businessId: bizId,
            modifierId: mod.id,
            label: o.label.trim(),
            priceDelta: o.priceDelta,
            sortOrder: idx,
          }))
        )
        .returning();
      return { ...mod, options: opts };
    });

    broadcastToBusiness(bizId, 'products', 'create', String(created.id));
    res.status(201).json({ modifier: created });
  } catch (err) {
    console.error('POST /api/industry/modifiers failed:', err);
    res.status(500).json({ error: 'Failed to create menu modifier.' });
  }
});

// ─── Smart Excel / CSV Import Analyzer & Commit ────────────────────────────────
const STANDARD_FIELD_ALIASES: Array<{ field: string; label: string; aliases: string[] }> = [
  { field: 'name', label: 'Product Name', aliases: ['name', 'product name', 'item name', 'title', 'item', 'dish', 'product'] },
  { field: 'productCode', label: 'PID (Product ID)', aliases: ['pid', 'product id', 'product code', 'item id', 'pid code'] },
  { field: 'sku', label: 'SKU (Optional)', aliases: ['sku', 'item code', 'code', 'part no', 'barcode sku'] },
  { field: 'barcode', label: 'Barcode', aliases: ['barcode', 'ean', 'upc', 'gtin'] },
  { field: 'category', label: 'Category', aliases: ['category', 'group', 'department', 'menu category', 'type'] },
  { field: 'price', label: 'Selling Price', aliases: ['price', 'selling price', 'sale price', 'rate', 'sp', 'unit price'] },
  { field: 'mrp', label: 'MRP', aliases: ['mrp', 'max retail price', 'retail price', 'list price'] },
  { field: 'cost', label: 'Purchase / Cost Price', aliases: ['cost', 'purchase price', 'cost price', 'cp', 'landing price', 'buy price'] },
  { field: 'gstRate', label: 'GST %', aliases: ['gst', 'gst rate', 'tax', 'tax %', 'gst%', 'vat'] },
  { field: 'hsnCode', label: 'HSN / SAC Code', aliases: ['hsn', 'hsn code', 'sac', 'hsn/sac'] },
  { field: 'stock', label: 'Stock Quantity', aliases: ['stock', 'qty', 'quantity', 'opening stock', 'available qty', 'balance'] },
  { field: 'unit', label: 'Unit', aliases: ['unit', 'uom', 'measure', 'pack unit', 'selling unit'] },
  { field: 'brand', label: 'Brand', aliases: ['brand', 'company', 'make'] },
  { field: 'size', label: 'Size', aliases: ['size', 'shoe size', 'pack size'] },
  { field: 'color', label: 'Colour', aliases: ['color', 'colour', 'shade'] },
  { field: 'fabric', label: 'Fabric', aliases: ['fabric', 'cloth', 'textile'] },
  { field: 'gender', label: 'Gender', aliases: ['gender', 'target', 'for'] },
  { field: 'collection', label: 'Collection', aliases: ['collection', 'range', 'line'] },
  { field: 'season', label: 'Season', aliases: ['season'] },
  { field: 'material', label: 'Material', aliases: ['material', 'material type'] },
  { field: 'weightLabel', label: 'Weight / Volume', aliases: ['weight', 'volume', 'net weight', 'gm', 'ml', 'kg'] },
  { field: 'batchNumber', label: 'Batch Number', aliases: ['batch', 'batch no', 'batch number', 'lot', 'lot no'] },
  { field: 'mfgDate', label: 'Mfg Date', aliases: ['mfg', 'mfg date', 'manufacturing date'] },
  { field: 'expiryDate', label: 'Expiry Date', aliases: ['expiry', 'exp', 'exp date', 'expiry date', 'best before'] },
  { field: 'moq', label: 'MOQ', aliases: ['moq', 'min order qty', 'minimum qty'] },
  { field: 'cartonQty', label: 'Carton Qty', aliases: ['carton qty', 'carton', 'case qty', 'box qty'] },
  { field: 'wholesalePrice', label: 'Wholesale Price', aliases: ['wholesale price', 'trade price', 'dealer price', 'bulk price'] },
  { field: 'manufacturer', label: 'Manufacturer', aliases: ['manufacturer', 'maker', 'mfr'] },
  { field: 'modelNumber', label: 'Model Number', aliases: ['model', 'model no', 'model number'] },
  { field: 'warrantyPeriod', label: 'Warranty', aliases: ['warranty', 'warranty period'] },
  { field: 'imei', label: 'IMEI / Serial', aliases: ['imei', 'serial', 'serial no', 'serial number'] },
  { field: 'dimensions', label: 'Dimensions', aliases: ['dimensions', 'length', 'width', 'thickness'] },
  { field: 'grade', label: 'Grade', aliases: ['grade', 'quality grade'] },
  { field: 'description', label: 'Description', aliases: ['description', 'desc', 'details', 'notes'] },
];

function matchHeaderToField(header: string): { field: string; confidence: number } | null {
  const clean = header.toLowerCase().replace(/[_-]+/g, ' ').trim();
  for (const entry of STANDARD_FIELD_ALIASES) {
    if (entry.aliases.includes(clean)) return { field: entry.field, confidence: 1.0 };
  }
  for (const entry of STANDARD_FIELD_ALIASES) {
    if (entry.aliases.some((a) => clean.includes(a) || a.includes(clean))) {
      return { field: entry.field, confidence: 0.72 };
    }
  }
  return null;
}

industryRouter.post('/import/analyze', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    headers: z.array(z.string()).min(1).max(80),
    sampleRows: z.array(z.record(z.string(), z.unknown())).max(10).default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide spreadsheet headers to analyze.' });
    return;
  }

  const { headers, sampleRows } = parsed.data;
  const headerText = headers.join(' ').toLowerCase();
  const bizId = req.authCtx!.businessId!;

  // Read saved business_type & inventory_enabled from PostgreSQL as the primary source of truth
  const [sett] = await db
    .select({ businessType: businessSettings.businessType, inventoryEnabled: businessSettings.inventoryEnabled })
    .from(businessSettings)
    .where(eq(businessSettings.businessId, bizId))
    .limit(1);

  const savedBizType = sett?.businessType || 'general_retail';
  const savedInvEnabled = sett?.inventoryEnabled === true;
  const savedBizDef = getBusinessTypeDefinition(savedBizType);
  const excelSchema = getIndustryExcelSchema(savedBizType);
  const disallowed = new Set(excelSchema.disallowedAutoFields ?? []);

  // Score industry templates based on real header hints, defaulting to the business's saved industryKey
  let bestIndustry: IndustryKey = savedBizDef.industryKey;
  let bestScore = savedBizType !== 'general_retail' ? 10 : 0;
  if (savedBizType === 'general_retail') {
    for (const tpl of INDUSTRY_TEMPLATES) {
      if (tpl.key === 'custom') continue;
      let score = 0;
      for (const hint of tpl.headerHints) {
        if (headerText.includes(hint)) score += hint.length > 4 ? 2 : 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIndustry = tpl.key;
      }
    }
  }

  const suggestedMappings = headers.map((header) => {
    const match = matchHeaderToField(header);
    const blockedField = match && disallowed.has(match.field as 'size' | 'color' | 'brand' | 'fabric' | 'designNo');
    const finalMatch = blockedField ? null : match;
    const samples = sampleRows
      .map((r) => (r[header] !== undefined && r[header] !== null ? String(r[header]).trim() : ''))
      .filter(Boolean)
      .slice(0, 3);
    return {
      header,
      suggestedField: finalMatch ? finalMatch.field : `custom:${slugifyKey(header)}`,
      isCustomField: !finalMatch,
      confidence: finalMatch ? finalMatch.confidence : 0,
      samples,
    };
  });

  // Extract distinct categories found in sample rows
  const catCol = suggestedMappings.find((m) => m.suggestedField === 'category')?.header;
  const detectedCategories = catCol
    ? Array.from(new Set(sampleRows.map((r) => String(r[catCol] ?? '').trim()).filter(Boolean)))
    : [];

  res.json({
    detectedIndustry: bestIndustry,
    detectedIndustryLabel: excelSchema.templateLabel,
    businessType: savedBizType,
    inventoryEnabled: savedInvEnabled,
    templateLabel: excelSchema.templateLabel,
    templateFilename: getTemplateFilename(savedBizType, savedInvEnabled),
    confidence: bestScore >= 4 ? 'high' : bestScore >= 2 ? 'medium' : 'low',
    suggestedMappings,
    detectedCategories,
    unknownColumns: suggestedMappings.filter((m) => m.isCustomField).map((m) => m.header),
    availableFields: STANDARD_FIELD_ALIASES.filter(
      (a) => !disallowed.has(a.field as 'size' | 'color' | 'brand' | 'fabric' | 'designNo')
    ).map((a) => ({ field: a.field, label: a.label })),
  });
});

industryRouter.post('/import/commit', requireRoles(MANAGER_ROLES), async (req: AuthRequest, res) => {
  const schema = z.object({
    branchId: z.number().int().positive(),
    templateName: z.string().min(1).max(80).default('Smart Import'),
    detectedIndustry: z.string().max(40).default('general_retail'),
    mapping: z.record(z.string(), z.string()),
    rows: z.array(z.record(z.string(), z.unknown())).min(1).max(5000),
    updateExisting: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid import payload.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!canAccessBranch(ctx, parsed.data.branchId)) {
    res.status(403).json({ error: 'Not authorized for this branch.' });
    return;
  }

  const { branchId, templateName, detectedIndustry, mapping, rows, updateExisting } = parsed.data;
  const baseUrl = resolvePublicBaseUrl(req);

  try {
    // 1. Ensure custom fields exist for any column mapped to `custom:<key>`
    const createdCustomFields: string[] = [];
    for (const [header, target] of Object.entries(mapping)) {
      if (target.startsWith('custom:')) {
        const key = slugifyKey(target.slice('custom:'.length) || header);
        const [ins] = await db
          .insert(productAttributeDefinitions)
          .values({
            businessId: bizId,
            industryKey: detectedIndustry,
            key,
            label: header.trim(),
            dataType: 'text',
            isFilterable: true,
            isSystem: false,
          })
          .onConflictDoNothing()
          .returning();
        if (ins) createdCustomFields.push(header.trim());
      }
    }

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    let qrGenerated = 0;
    let qrPreserved = 0;
    const generatedPids: string[] = [];
    const errors: string[] = [];

    type PreparedRow = {
      idx: number;
      mapped: Record<string, string>;
      customAttrs: Record<string, string>;
      name: string;
      reqPid: string;
      sku: string;
      rawPrice: number;
      rawMrp?: number;
      rawCost?: number;
      rawGst?: number;
      rawStock?: number;
    };

    const parseNum = (val?: string) => {
      if (!val) return NaN;
      const cleaned = String(val).replace(/[^0-9.-]/g, '');
      if (!cleaned) return NaN;
      return Number(cleaned);
    };

    let conflicts = 0;
    await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(products)
        .where(eq(products.businessId, bizId));
      const existingQrRows = await tx
        .select({ productId: productQrCodes.productId })
        .from(productQrCodes)
        .where(eq(productQrCodes.businessId, bizId));

      const byPid = new Map<string, typeof existingRows[number]>();
      const bySku = new Map<string, typeof existingRows[number]>();
      for (const p of existingRows) {
        if (p.productCode) byPid.set(p.productCode.toUpperCase(), p);
        if (p.sku) bySku.set(p.sku.toUpperCase(), p);
      }
      const hasQrSet = new Set(existingQrRows.map((q) => q.productId));

      const toCreate: PreparedRow[] = [];
      const toUpdate: Array<{ row: PreparedRow; existing: typeof existingRows[number] }> = [];
      const seenPidInFile = new Set<string>();
      const seenSkuInFile = new Set<string>();
      const categoriesToAdd = new Set<string>();

      for (let idx = 0; idx < rows.length; idx++) {
        const raw = rows[idx];
        const mapped: Record<string, string> = {};
        const customAttrs: Record<string, string> = {};

        for (const [header, target] of Object.entries(mapping)) {
          if (!target || target === 'ignore') continue;
          const val = raw[header] !== undefined && raw[header] !== null ? String(raw[header]).trim() : '';
          if (!val) continue;
          if (target.startsWith('custom:')) {
            customAttrs[slugifyKey(target.slice('custom:'.length) || header)] = val;
          } else {
            mapped[target] = val;
          }
        }

        const name = (mapped.name || '').trim();
        if (!name) {
          skipped++;
          continue;
        }

        const reqPid = (mapped.productCode || '').trim().toUpperCase();
        const sku = (mapped.sku || '').trim().toUpperCase();
        const nameKey = name.toLowerCase();

        const rawPriceVal = parseNum(mapped.price);
        const rawMrpVal = parseNum(mapped.mrp);
        const rawPrice = Number.isFinite(rawPriceVal) ? rawPriceVal : rawMrpVal;
        const rawMrp = Number.isFinite(rawMrpVal) ? rawMrpVal : undefined;
        const rawCostVal = parseNum(mapped.cost);
        const rawCost = Number.isFinite(rawCostVal) ? rawCostVal : undefined;
        const rawGstVal = parseNum(mapped.gstRate);
        const rawGst = Number.isFinite(rawGstVal) ? rawGstVal : undefined;
        const rawStockVal = parseNum(mapped.stock);
        const rawStock = Number.isFinite(rawStockVal) ? rawStockVal : undefined;

        const prepared: PreparedRow = {
          idx,
          mapped,
          customAttrs,
          name,
          reqPid,
          sku,
          rawPrice,
          rawMrp,
          rawCost,
          rawGst,
          rawStock,
        };

        if (reqPid && seenPidInFile.has(reqPid)) {
          errors.push(`Row ${idx + 2} (${name}): PID conflict — duplicate PID "${reqPid}" inside file.`);
          conflicts++;
          skipped++;
          continue;
        }
        if (reqPid) seenPidInFile.add(reqPid);

        // Match strictly by PID or non-empty SKU — NEVER by product name alone
        const matchedByPid = reqPid ? byPid.get(reqPid) : undefined;
        const matchedBySku = sku ? bySku.get(sku) : undefined;

        if (matchedByPid) {
          const existingSku = (matchedByPid.sku ?? '').trim().toUpperCase();
          const existingAttrs = (matchedByPid.attributesJson ?? {}) as Record<string, unknown>;
          const existingDesign = String(existingAttrs.designNo ?? '').trim().toLowerCase();
          const incomingDesign = String(customAttrs.design_no ?? customAttrs.designno ?? '').trim().toLowerCase();

          let conflictReason: string | null = null;
          if (matchedBySku && matchedBySku.id !== matchedByPid.id) {
            conflictReason = `SKU "${sku}" belongs to "${matchedBySku.name}" (${matchedBySku.productCode})`;
          } else if (sku && existingSku && existingSku !== sku) {
            conflictReason = `PID "${reqPid}" belongs to "${matchedByPid.name}" with SKU "${existingSku}", not "${sku}"`;
          } else if (!sku && matchedByPid.name.trim().toLowerCase() !== nameKey) {
            conflictReason = `PID "${reqPid}" already belongs to existing product "${matchedByPid.name}"`;
          } else if (!sku && incomingDesign && existingDesign && incomingDesign !== existingDesign) {
            conflictReason = `PID "${reqPid}" already belongs to "${matchedByPid.name}" (Design "${existingDesign}")`;
          }

          if (conflictReason) {
            errors.push(`Row ${idx + 2} (${name}): PID conflict — ${conflictReason}.`);
            conflicts++;
            skipped++;
            continue;
          }
          if (!updateExisting) {
            skipped++;
            continue;
          }
          toUpdate.push({ row: prepared, existing: matchedByPid });
        } else if (matchedBySku) {
          if (reqPid && matchedBySku.productCode && matchedBySku.productCode.toUpperCase() !== reqPid) {
            errors.push(
              `Row ${idx + 2} (${name}): PID conflict — SKU "${sku}" belongs to "${matchedBySku.name}" (${matchedBySku.productCode}), cannot assign PID "${reqPid}".`
            );
            conflicts++;
            skipped++;
            continue;
          }
          if (!updateExisting) {
            skipped++;
            continue;
          }
          toUpdate.push({ row: prepared, existing: matchedBySku });
        } else {
          if (!Number.isFinite(rawPrice) || rawPrice < 0) {
            errors.push(`Row ${idx + 2} (${name}): Missing valid selling price / MRP — skipped.`);
            skipped++;
            continue;
          }
          // Duplicate product names are allowed; only guard duplicate non-empty SKU within file
          if (sku && seenSkuInFile.has(sku)) {
            errors.push(`Row ${idx + 2} (${name}): Duplicate SKU "${sku}" in file — skipped.`);
            skipped++;
            continue;
          }
          if (sku) seenSkuInFile.add(sku);
          categoriesToAdd.add((mapped.category || 'General').trim() || 'General');
          toCreate.push(prepared);
        }
      }

      if (categoriesToAdd.size > 0) {
        await tx
          .insert(productCategories)
          .values(Array.from(categoriesToAdd).map((name) => ({ businessId: bizId, name })))
          .onConflictDoNothing();
      }

      // Apply updates without ever altering an existing product's PID
      for (const { row, existing } of toUpdate) {
        const { mapped, customAttrs, sku, rawPrice, rawMrp, rawCost, rawGst, rawStock } = row;
        const mergedAttrs = { ...(existing.attributesJson ?? {}), ...customAttrs };
        const patch: Partial<typeof products.$inferInsert> = {
          attributesJson: mergedAttrs,
          updatedAt: new Date(),
        };
        if (sku && !bySku.has(sku)) patch.sku = sku;
        if (Number.isFinite(rawPrice) && rawPrice >= 0) patch.price = rawPrice;
        if (rawMrp !== undefined && Number.isFinite(rawMrp) && rawMrp >= 0) patch.mrp = rawMrp;
        if (rawCost !== undefined && Number.isFinite(rawCost) && rawCost >= 0) patch.cost = rawCost;
        if (rawGst !== undefined && Number.isFinite(rawGst) && rawGst >= 0) patch.gstRate = rawGst;
        if (mapped.category) patch.category = mapped.category;
        if (mapped.barcode) patch.barcode = mapped.barcode;
        if (mapped.hsnCode) patch.hsnCode = mapped.hsnCode;
        if (mapped.unit) patch.unit = mapped.unit;
        if (mapped.brand) patch.brand = mapped.brand;
        if (mapped.size) patch.size = mapped.size;
        if (mapped.color) patch.color = mapped.color;
        if (mapped.fabric) patch.fabric = mapped.fabric;
        if (mapped.gender) patch.gender = mapped.gender;
        if (mapped.collection) patch.collection = mapped.collection;
        if (mapped.season) patch.season = mapped.season;
        if (mapped.material) patch.material = mapped.material;
        if (mapped.weightLabel) patch.weightLabel = mapped.weightLabel;
        if (mapped.manufacturer) patch.manufacturer = mapped.manufacturer;
        if (mapped.modelNumber) patch.modelNumber = mapped.modelNumber;
        if (mapped.warrantyPeriod) patch.warrantyPeriod = mapped.warrantyPeriod;
        if (mapped.imei) patch.imei = mapped.imei;
        if (mapped.dimensions) patch.dimensions = mapped.dimensions;
        if (mapped.grade) patch.grade = mapped.grade;
        if (mapped.wholesalePrice && Number.isFinite(Number(mapped.wholesalePrice))) {
          patch.wholesalePrice = Number(mapped.wholesalePrice);
        }
        await tx.update(products).set(patch).where(eq(products.id, existing.id));

        if (hasQrSet.has(existing.id)) {
          qrPreserved++;
        } else {
          const ens = await ensureProductQr(tx, bizId, existing, baseUrl);
          if (ens.created) qrGenerated++;
          else qrPreserved++;
        }

        if (rawStock !== undefined && Number.isFinite(rawStock) && rawStock >= 0) {
          const intQty = Math.round(rawStock);
          await tx
            .insert(inventory)
            .values({
              businessId: bizId,
              branchId,
              productId: existing.id,
              quantity: intQty,
            })
            .onConflictDoUpdate({
              target: [inventory.branchId, inventory.productId],
              set: { quantity: intQty, updatedAt: new Date() },
            });
        }

        if (mapped.batchNumber) {
          const batchQty = rawStock !== undefined && Number.isFinite(rawStock) ? rawStock : 0;
          await tx
            .insert(productBatches)
            .values({
              businessId: bizId,
              branchId,
              productId: existing.id,
              batchNumber: mapped.batchNumber.toUpperCase(),
              mfgDate: mapped.mfgDate || '',
              expiryDate: mapped.expiryDate || '',
              quantity: batchQty,
              purchasePrice: rawCost !== undefined && Number.isFinite(rawCost) ? rawCost : 0,
              sellingPrice: Number.isFinite(rawPrice) ? rawPrice : 0,
              mrp: rawMrp !== undefined && Number.isFinite(rawMrp) ? rawMrp : 0,
              status: computeBatchStatus(mapped.expiryDate || '', batchQty),
            })
            .onConflictDoNothing();
        }
        updated++;
      }

      // Bulk-create new products with atomically allocated sequential PIDs
      if (toCreate.length > 0) {
        const allocatedPids = await allocateProductCodeBatch(tx, bizId, toCreate.length);
        const CHUNK = 200;
        for (let start = 0; start < toCreate.length; start += CHUNK) {
          const slice = toCreate.slice(start, start + CHUNK);
          const prodValues = slice.map((entry, idx) => {
            const pid = allocatedPids[start + idx];
            if (generatedPids.length < 20) generatedPids.push(pid);
            const { mapped, customAttrs, name, sku, rawPrice, rawMrp, rawCost, rawGst } = entry;
            return {
              businessId: bizId,
              productCode: pid,
              sku,
              barcode: mapped.barcode || '',
              hsnCode: mapped.hsnCode || '',
              name,
              category: mapped.category || 'General',
              price: rawPrice,
              mrp: rawMrp !== undefined && Number.isFinite(rawMrp) ? rawMrp : rawPrice,
              cost: rawCost !== undefined && Number.isFinite(rawCost) ? rawCost : 0,
              gstRate: rawGst !== undefined && Number.isFinite(rawGst) ? rawGst : 0,
              unit: mapped.unit || 'pcs',
              brand: mapped.brand || '',
              size: mapped.size || '',
              color: mapped.color || '',
              fabric: mapped.fabric || '',
              gender: mapped.gender || '',
              collection: mapped.collection || '',
              season: mapped.season || '',
              material: mapped.material || '',
              weightLabel: mapped.weightLabel || '',
              manufacturer: mapped.manufacturer || '',
              modelNumber: mapped.modelNumber || '',
              warrantyPeriod: mapped.warrantyPeriod || '',
              imei: mapped.imei || '',
              dimensions: mapped.dimensions || '',
              grade: mapped.grade || '',
              description: mapped.description || '',
              moq: mapped.moq ? Math.max(1, Math.round(Number(mapped.moq) || 1)) : 1,
              cartonQty: mapped.cartonQty ? Math.max(0, Math.round(Number(mapped.cartonQty) || 0)) : 0,
              wholesalePrice: mapped.wholesalePrice ? Math.max(0, Number(mapped.wholesalePrice) || 0) : 0,
              industryKey: detectedIndustry,
              attributesJson: customAttrs,
            };
          });

          const insertedProds = await tx.insert(products).values(prodValues).returning();
          const qrValues = insertedProds.map((p) => ({
            businessId: bizId,
            productId: p.id,
            productCode: p.productCode,
            qrToken: makeQrToken(),
            qrCodeValue: buildProductQrUrl(baseUrl, p.productCode),
            qrVersion: 1,
            status: 'active',
            qrColor: '#0f172a',
            bgColor: '#ffffff',
            errorLevel: 'M',
            showLogo: false,
          }));
          await tx.insert(productQrCodes).values(qrValues).onConflictDoNothing();
          qrGenerated += insertedProds.length;

          const invValues = insertedProds.map((p, idx) => {
            const rawStock = slice[idx].rawStock;
            return {
              businessId: bizId,
              branchId,
              productId: p.id,
              quantity: rawStock !== undefined && Number.isFinite(rawStock) && rawStock >= 0 ? Math.round(rawStock) : 0,
            };
          });
          await tx.insert(inventory).values(invValues);

          const batchValues = insertedProds
            .map((p, idx) => ({ p, entry: slice[idx] }))
            .filter(({ entry }) => Boolean(entry.mapped.batchNumber))
            .map(({ p, entry }) => {
              const batchQty =
                entry.rawStock !== undefined && Number.isFinite(entry.rawStock) ? entry.rawStock : 0;
              return {
                businessId: bizId,
                branchId,
                productId: p.id,
                batchNumber: entry.mapped.batchNumber.toUpperCase(),
                mfgDate: entry.mapped.mfgDate || '',
                expiryDate: entry.mapped.expiryDate || '',
                quantity: batchQty,
                purchasePrice: entry.rawCost !== undefined && Number.isFinite(entry.rawCost) ? entry.rawCost : 0,
                sellingPrice: Number.isFinite(entry.rawPrice) ? entry.rawPrice : 0,
                mrp: entry.rawMrp !== undefined && Number.isFinite(entry.rawMrp) ? entry.rawMrp : 0,
                status: computeBatchStatus(entry.mapped.expiryDate || '', batchQty),
              };
            });
          if (batchValues.length > 0) {
            await tx.insert(productBatches).values(batchValues).onConflictDoNothing();
          }
          imported += insertedProds.length;
        }
      }
    });

    await db.insert(productImportMappings).values({
      businessId: bizId,
      templateName,
      detectedIndustry,
      sourceHeadersJson: Object.keys(mapping),
      mappingJson: mapping,
      createdCustomFieldsJson: createdCustomFields,
      importedCount: imported,
      updatedCount: updated,
      skippedCount: skipped,
    });

    broadcastToBusiness(bizId, 'products', 'bulk', undefined, branchId);
    res.json({
      imported,
      updated,
      skipped,
      conflicts,
      qrGenerated,
      qrPreserved,
      generatedPids,
      createdCustomFields,
      errors: errors.slice(0, 50),
    });
  } catch (err) {
    console.error('POST /api/industry/import/commit failed:', err);
    res.status(500).json({ error: 'Smart import failed.' });
  }
});

// ─── Real-Time Indexed PostgreSQL Catalog Search & Autocomplete ────────────────
export async function handleCatalogSearch(req: AuthRequest, res: express.Response) {
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const q = String(req.query.q ?? '').trim();
    const limit = Math.min(40, Math.max(1, Number(req.query.limit ?? 20) || 20));
    const branchParam = req.query.branchId === 'all' ? 'all' : req.query.branchId ? Number(req.query.branchId) : ctx.activeBranchId;
    if (typeof branchParam === 'number' && !canAccessBranch(ctx, branchParam)) {
      res.status(403).json({ error: 'Not authorized for this branch.' });
      return;
    }

    const conds = [eq(products.businessId, bizId), eq(products.archived, false)];
    if (q) {
      const pattern = `%${q}%`;
      conds.push(
        or(
          ilike(products.name, pattern),
          ilike(products.sku, pattern),
          ilike(products.barcode, pattern),
          ilike(products.productCode, pattern),
          ilike(products.brand, pattern),
          ilike(products.category, pattern),
          ilike(products.color, pattern),
          ilike(products.size, pattern)
        )!
      );
    }

    if (req.query.category) conds.push(eq(products.category, String(req.query.category)));
    if (req.query.brand) conds.push(ilike(products.brand, `%${String(req.query.brand)}%`));
    if (req.query.color) conds.push(ilike(products.color, `%${String(req.query.color)}%`));
    if (req.query.size) conds.push(eq(products.size, String(req.query.size)));
    if (req.query.collection) conds.push(ilike(products.collection, `%${String(req.query.collection)}%`));

    const prodRows = await db
      .select()
      .from(products)
      .where(and(...conds))
      .orderBy(asc(products.name))
      .limit(limit);

    const prodIds = prodRows.map((p) => p.id);
    if (prodIds.length === 0) {
      res.json({ results: [] });
      return;
    }

    const [invRows, varRows, menuRows, batchRows] = await Promise.all([
      db.select().from(inventory).where(and(eq(inventory.businessId, bizId), inArray(inventory.productId, prodIds))),
      db.select().from(productVariants).where(and(eq(productVariants.businessId, bizId), inArray(productVariants.productId, prodIds), eq(productVariants.isActive, true))),
      db.select().from(restaurantMenuItems).where(and(eq(restaurantMenuItems.businessId, bizId), inArray(restaurantMenuItems.productId, prodIds))),
      db.select().from(productBatches).where(and(eq(productBatches.businessId, bizId), inArray(productBatches.productId, prodIds))),
    ]);

    const varIds = varRows.map((v) => v.id);
    const varInvRows =
      varIds.length > 0
        ? await db.select().from(productVariantInventory).where(and(eq(productVariantInventory.businessId, bizId), inArray(productVariantInventory.variantId, varIds)))
        : [];

    const branchStock = new Map<number, number>();
    const combinedStock = new Map<number, number>();
    for (const iv of invRows) {
      combinedStock.set(iv.productId, (combinedStock.get(iv.productId) ?? 0) + iv.quantity);
      if (typeof branchParam === 'number' && iv.branchId === branchParam) {
        branchStock.set(iv.productId, iv.quantity);
      }
    }

    const varStockByBranch = new Map<number, number>();
    const varCombined = new Map<number, number>();
    for (const iv of varInvRows) {
      varCombined.set(iv.variantId, (varCombined.get(iv.variantId) ?? 0) + iv.quantity);
      if (typeof branchParam === 'number' && iv.branchId === branchParam) {
        varStockByBranch.set(iv.variantId, iv.quantity);
      }
    }

    const varsByProd = new Map<number, Array<typeof varRows[number] & { stock: number; combinedStock: number }>>();
    for (const v of varRows) {
      const list = varsByProd.get(v.productId) ?? [];
      list.push({
        ...v,
        stock: typeof branchParam === 'number' ? varStockByBranch.get(v.id) ?? 0 : varCombined.get(v.id) ?? 0,
        combinedStock: varCombined.get(v.id) ?? 0,
      });
      varsByProd.set(v.productId, list);
    }

    const menuByProd = new Map<number, typeof menuRows[number]>();
    for (const m of menuRows) menuByProd.set(m.productId, m);

    const batchesByProd = new Map<number, typeof batchRows>();
    for (const b of batchRows) {
      if (typeof branchParam === 'number' && b.branchId !== branchParam) continue;
      const list = batchesByProd.get(b.productId) ?? [];
      list.push(b);
      batchesByProd.set(b.productId, list);
    }

    const results = prodRows.map((p) => ({
      id: p.id,
      productCode: p.productCode,
      sku: p.sku,
      barcode: p.barcode,
      name: p.name,
      category: p.category,
      brand: p.brand,
      unit: p.unit,
      price: p.price,
      mrp: p.mrp,
      gstRate: p.gstRate,
      size: p.size,
      color: p.color,
      weightLabel: p.weightLabel,
      moq: p.moq,
      wholesalePrice: p.wholesalePrice,
      wholesaleSlabs: p.wholesaleSlabsJson ?? [],
      stock: typeof branchParam === 'number' ? branchStock.get(p.id) ?? 0 : combinedStock.get(p.id) ?? 0,
      combinedStock: combinedStock.get(p.id) ?? 0,
      hasVariants: p.hasVariants,
      variants: varsByProd.get(p.id) ?? [],
      menuItem: menuByProd.get(p.id) ?? null,
      batches: (batchesByProd.get(p.id) ?? []).map((b) => ({
        id: b.id,
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate,
        quantity: b.quantity,
        sellingPrice: b.sellingPrice,
        status: computeBatchStatus(b.expiryDate, b.quantity),
      })),
    }));

    res.json({ results });
  } catch (err) {
    console.error('GET /api/catalog/search failed:', err);
    res.status(500).json({ error: 'Catalog search failed.' });
  }
}

industryRouter.get('/search', handleCatalogSearch);
