import crypto from 'crypto';
import express from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  auditLogs,
  branches,
  businesses,
  businessSettings,
  customers,
  expenses,
  inventory,
  invoiceItems,
  invoices,
  migrationRecordMap,
  migrationRuns,
  payments,
  products,
  purchaseItems,
  purchases,
  stockMovements,
  suppliers,
} from '../db/schema.ts';
import { requireRoles, type AuthRequest } from '../middleware/auth.ts';
import { ensureProductQr, resolvePublicBaseUrl } from './qrHelpers.ts';
import { broadcastToBusiness } from './realtime.ts';

export const migrationRouter = express.Router();

// Enforce Owner-only access on every migration route (multi-device & tenant isolated)
migrationRouter.use(requireRoles(['Owner']));

const recordSchema = z.object({
  sourceKey: z.string().min(1).max(220),
  sourceStorage: z.string().max(180).optional().default('localStorage'),
  sourceId: z.string().max(120).optional().default(''),
  classification: z.enum(['eligible', 'demo_excluded', 'needs_review']).optional().default('needs_review'),
  data: z.record(z.string(), z.unknown()),
  linkedMediaUrl: z.string().max(500_000).optional(),
  relatedIds: z
    .object({
      customerId: z.string().optional(),
      supplierId: z.string().optional(),
      invoiceId: z.string().optional(),
      productId: z.string().optional(),
    })
    .optional(),
});

const payloadSchema = z.object({
  branchId: z.number().int().positive(),
  deviceKey: z.string().max(120).optional().default(''),
  sources: z.array(z.any()).optional().default([]),
  demoExcludedCount: z.number().int().min(0).optional().default(0),
  needsReviewCount: z.number().int().min(0).optional().default(0),
  settings: z.array(recordSchema).optional().default([]),
  suppliers: z.array(recordSchema).optional().default([]),
  products: z.array(recordSchema).optional().default([]),
  customers: z.array(recordSchema).optional().default([]),
  invoices: z.array(recordSchema).optional().default([]),
  invoiceItems: z.array(recordSchema).optional().default([]),
  payments: z.array(recordSchema).optional().default([]),
  purchases: z.array(recordSchema).optional().default([]),
  expenses: z.array(recordSchema).optional().default([]),
});

type RecordInput = z.infer<typeof recordSchema>;
type EntityBucket =
  | 'settings'
  | 'suppliers'
  | 'products'
  | 'customers'
  | 'invoices'
  | 'invoiceItems'
  | 'payments'
  | 'purchases'
  | 'expenses';

const ALL_BUCKETS: EntityBucket[] = [
  'settings',
  'suppliers',
  'products',
  'customers',
  'invoices',
  'invoiceItems',
  'payments',
  'purchases',
  'expenses',
];

function str(v: unknown, fallback = ''): string {
  if (v === null || v === undefined) return fallback;
  return String(v).trim();
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function normalizePhone(v: unknown): string {
  return str(v).replace(/\D/g, '').slice(-10);
}

function safeDate(v: unknown): Date | undefined {
  const s = str(v);
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function safeDateISO(v: unknown): string {
  const s = str(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = safeDate(v);
  if (d) return d.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function safeImageUrl(url: unknown): string {
  const s = str(url);
  if (!s) return '';
  if (/^https?:\/\//i.test(s) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(s)) {
    return s.slice(0, 500_000);
  }
  return '';
}

function migClientReqId(sourceKey: string): string {
  return `mig:${crypto.createHash('sha256').update(sourceKey).digest('hex').slice(0, 24)}`;
}

async function validateBranch(businessId: number, branchId: number): Promise<boolean> {
  const rows = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.businessId, businessId), eq(branches.id, branchId)))
    .limit(1);
  return Boolean(rows[0]);
}

async function loadExistingLookups(businessId: number) {
  const [
    mapRows,
    prodRows,
    custRows,
    suppRows,
    invRows,
    payRows,
    poRows,
    expRows,
    bizRows,
    settingsRows,
  ] = await Promise.all([
    db.select().from(migrationRecordMap).where(eq(migrationRecordMap.businessId, businessId)),
    db
      .select({ id: products.id, sku: products.sku, productCode: products.productCode, imageUrl: products.imageUrl })
      .from(products)
      .where(eq(products.businessId, businessId)),
    db
      .select({ id: customers.id, name: customers.name, phone: customers.phone, email: customers.email })
      .from(customers)
      .where(eq(customers.businessId, businessId)),
    db
      .select({ id: suppliers.id, name: suppliers.name, gstin: suppliers.gstin })
      .from(suppliers)
      .where(eq(suppliers.businessId, businessId)),
    db
      .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, clientRequestId: invoices.clientRequestId })
      .from(invoices)
      .where(eq(invoices.businessId, businessId)),
    db
      .select({
        id: payments.id,
        paymentCode: payments.paymentCode,
        date: payments.date,
        amount: payments.amount,
        mode: payments.mode,
        type: payments.type,
        partyName: payments.partyName,
      })
      .from(payments)
      .where(eq(payments.businessId, businessId)),
    db
      .select({ id: purchases.id, poNumber: purchases.poNumber })
      .from(purchases)
      .where(eq(purchases.businessId, businessId)),
    db
      .select({
        id: expenses.id,
        date: expenses.date,
        amount: expenses.amount,
        category: expenses.category,
        description: expenses.description,
      })
      .from(expenses)
      .where(eq(expenses.businessId, businessId)),
    db.select().from(businesses).where(eq(businesses.id, businessId)).limit(1),
    db.select().from(businessSettings).where(eq(businessSettings.businessId, businessId)).limit(1),
  ]);

  const mapByEntityKey = new Map<string, typeof mapRows[0]>();
  for (const m of mapRows) {
    mapByEntityKey.set(`${m.entityType}:${m.sourceKey}`, m);
  }

  const prodBySku = new Map<string, typeof prodRows[0]>();
  const usedProductCodes = new Set<string>();
  for (const p of prodRows) {
    prodBySku.set(p.sku.toUpperCase(), p);
    if (p.productCode) usedProductCodes.add(p.productCode.toUpperCase());
  }

  const custByPhone = new Map<string, number>();
  const custByEmail = new Map<string, number>();
  const custByName = new Map<string, number>();
  for (const c of custRows) {
    const ph = normalizePhone(c.phone);
    if (ph.length >= 7) custByPhone.set(ph, c.id);
    if (c.email) custByEmail.set(c.email.trim().toLowerCase(), c.id);
    custByName.set(c.name.trim().toLowerCase(), c.id);
  }

  const suppByGstin = new Map<string, number>();
  const suppByName = new Map<string, number>();
  for (const s of suppRows) {
    if (s.gstin) suppByGstin.set(s.gstin.trim().toUpperCase(), s.id);
    suppByName.set(s.name.trim().toLowerCase(), s.id);
  }

  const invByNumber = new Map<string, number>();
  const invByClientReq = new Map<string, number>();
  for (const inv of invRows) {
    invByNumber.set(inv.invoiceNumber.trim().toUpperCase(), inv.id);
    if (inv.clientRequestId) invByClientReq.set(inv.clientRequestId, inv.id);
  }

  const payByCode = new Map<string, number>();
  const payByFp = new Map<string, number>();
  for (const pay of payRows) {
    if (pay.paymentCode) payByCode.set(pay.paymentCode.trim().toUpperCase(), pay.id);
    payByFp.set(
      `${pay.date}|${Number(pay.amount).toFixed(2)}|${pay.mode.toLowerCase()}|${pay.type.toLowerCase()}|${pay.partyName.toLowerCase()}`,
      pay.id
    );
  }

  const poByNumber = new Map<string, number>();
  for (const po of poRows) {
    if (po.poNumber) poByNumber.set(po.poNumber.trim().toUpperCase(), po.id);
  }

  const expByFp = new Map<string, number>();
  for (const ex of expRows) {
    expByFp.set(
      `${ex.date}|${Number(ex.amount).toFixed(2)}|${ex.category.toLowerCase()}|${ex.description.toLowerCase()}`,
      ex.id
    );
  }

  return {
    mapByEntityKey,
    prodBySku,
    usedProductCodes,
    custByPhone,
    custByEmail,
    custByName,
    suppByGstin,
    suppByName,
    invByNumber,
    invByClientReq,
    payByCode,
    payByFp,
    poByNumber,
    expByFp,
    business: bizRows[0] ?? null,
    settings: settingsRows[0] ?? null,
  };
}

// ─── GET /api/migrate/status ──────────────────────────────────────────────────
migrationRouter.get('/status', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const runs = await db
      .select()
      .from(migrationRuns)
      .where(eq(migrationRuns.businessId, bizId))
      .orderBy(desc(migrationRuns.createdAt))
      .limit(10);

    const verifiedRun = runs.find((r) => r.status === 'verified') ?? null;
    const latestRun = runs[0] ?? null;

    const [{ totalMapped }] = await db
      .select({ totalMapped: sql<number>`count(*)::int` })
      .from(migrationRecordMap)
      .where(eq(migrationRecordMap.businessId, bizId));

    res.json({
      hasVerifiedMigration: Boolean(verifiedRun),
      latestRun,
      verifiedRun,
      runs,
      totalMappedRecords: totalMapped ?? 0,
    });
  } catch (err) {
    console.error('GET /api/migrate/status failed:', err);
    res.status(500).json({ error: 'Failed to load migration status.' });
  }
});

// ─── POST /api/migrate/preview (Read-only conflict & duplicate detection) ─────
migrationRouter.post('/preview', async (req: AuthRequest, res) => {
  const parsed = payloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid migration preview payload.' });
    return;
  }
  const bizId = req.authCtx!.businessId!;
  const data = parsed.data;

  try {
    const okBranch = await validateBranch(bizId, data.branchId);
    if (!okBranch) {
      res.status(404).json({ error: 'Selected branch does not belong to this business.' });
      return;
    }

    const lookups = await loadExistingLookups(bizId);
    const duplicateKeys: Record<string, string> = {};
    const conflictDetails: Array<{ entityType: EntityBucket; sourceKey: string; label: string; reason: string }> = [];
    const byEntity: Record<
      EntityBucket,
      { total: number; readyToImport: number; duplicates: number; conflicts: number }
    > = {
      settings: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      suppliers: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      products: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      customers: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      invoices: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      invoiceItems: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      payments: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      purchases: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
      expenses: { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 },
    };

    const markDup = (entityType: EntityBucket, rec: RecordInput, label: string, reason: string, isConflict = false) => {
      duplicateKeys[`${entityType}:${rec.sourceKey}`] = reason;
      if (isConflict) byEntity[entityType].conflicts += 1;
      else byEntity[entityType].duplicates += 1;
      if (conflictDetails.length < 150) {
        conflictDetails.push({ entityType, sourceKey: rec.sourceKey, label, reason });
      }
    };

    for (const bucket of ALL_BUCKETS) {
      for (const rec of data[bucket]) {
        byEntity[bucket].total += 1;
        const d = rec.data;
        const mapped = lookups.mapByEntityKey.get(`${bucket}:${rec.sourceKey}`);
        if (mapped) {
          markDup(bucket, rec, str(d.name ?? d.invoiceNumber ?? d.poNumber ?? d.description, bucket), 'Already migrated previously.');
          continue;
        }

        if (bucket === 'settings') {
          const hasEmptyTarget =
            (str(d.gstin) && !lookups.business?.gstin) ||
            (str(d.phone) && !lookups.business?.phone) ||
            (str(d.address) && !lookups.business?.address) ||
            (str(d.upiId) && !lookups.settings?.upiId);
          if (hasEmptyTarget) byEntity.settings.readyToImport += 1;
          else markDup('settings', rec, 'Business Settings', 'PostgreSQL settings already populated (protected from overwrite).', true);
        } else if (bucket === 'products') {
          const sku = str(d.sku ?? d.SKU ?? d.code).toUpperCase();
          if (sku && lookups.prodBySku.has(sku)) {
            markDup('products', rec, str(d.name, sku), `SKU "${sku}" already exists in PostgreSQL (kept existing record).`, true);
          } else {
            byEntity.products.readyToImport += 1;
          }
        } else if (bucket === 'customers') {
          const ph = normalizePhone(d.phone ?? d.mobile);
          const em = str(d.email).toLowerCase();
          const nm = str(d.name ?? d.customerName).toLowerCase();
          if ((ph.length >= 7 && lookups.custByPhone.has(ph)) || (em && lookups.custByEmail.has(em)) || (nm && lookups.custByName.has(nm))) {
            markDup('customers', rec, str(d.name, 'Customer'), 'Matching customer already exists in PostgreSQL (kept existing record).', true);
          } else {
            byEntity.customers.readyToImport += 1;
          }
        } else if (bucket === 'suppliers') {
          const gstin = str(d.gstin).toUpperCase();
          const nm = str(d.name ?? d.supplierName).toLowerCase();
          if ((gstin && lookups.suppByGstin.has(gstin)) || (nm && lookups.suppByName.has(nm))) {
            markDup('suppliers', rec, str(d.name, 'Supplier'), 'Matching supplier already exists in PostgreSQL.', true);
          } else {
            byEntity.suppliers.readyToImport += 1;
          }
        } else if (bucket === 'invoices') {
          const invNo = str(d.invoiceNumber ?? d.number ?? d.billNo).toUpperCase();
          const reqId = migClientReqId(rec.sourceKey);
          if ((invNo && lookups.invByNumber.has(invNo)) || lookups.invByClientReq.has(reqId)) {
            markDup('invoices', rec, invNo || 'Invoice', `Invoice "${invNo}" already exists in PostgreSQL (protected from overwrite).`, true);
          } else {
            byEntity.invoices.readyToImport += 1;
          }
        } else if (bucket === 'invoiceItems') {
          byEntity.invoiceItems.readyToImport += 1;
        } else if (bucket === 'payments') {
          const code = str(d.paymentCode).toUpperCase();
          const fp = `${safeDateISO(d.date)}|${num(d.amount).toFixed(2)}|${str(d.mode, 'Cash').toLowerCase()}|${str(d.type, 'Inflow').toLowerCase()}|${str(d.partyName).toLowerCase()}`;
          if ((code && lookups.payByCode.has(code)) || lookups.payByFp.has(fp)) {
            markDup('payments', rec, code || str(d.partyName, 'Payment'), 'Matching payment already exists in PostgreSQL.', true);
          } else {
            byEntity.payments.readyToImport += 1;
          }
        } else if (bucket === 'purchases') {
          const po = str(d.poNumber ?? d.number).toUpperCase();
          if (po && lookups.poByNumber.has(po)) {
            markDup('purchases', rec, po, `Purchase Order "${po}" already exists in PostgreSQL.`, true);
          } else {
            byEntity.purchases.readyToImport += 1;
          }
        } else if (bucket === 'expenses') {
          const fp = `${safeDateISO(d.date)}|${num(d.amount).toFixed(2)}|${str(d.category, 'General').toLowerCase()}|${str(d.description ?? d.title ?? d.note).toLowerCase()}`;
          if (lookups.expByFp.has(fp)) {
            markDup('expenses', rec, str(d.description, 'Expense'), 'Matching expense already exists in PostgreSQL.', true);
          } else {
            byEntity.expenses.readyToImport += 1;
          }
        }
      }
    }

    const totals = ALL_BUCKETS.reduce(
      (acc, k) => {
        acc.total += byEntity[k].total;
        acc.readyToImport += byEntity[k].readyToImport;
        acc.duplicates += byEntity[k].duplicates;
        acc.conflicts += byEntity[k].conflicts;
        return acc;
      },
      { total: 0, readyToImport: 0, duplicates: 0, conflicts: 0 }
    );

    res.json({
      totals,
      byEntity,
      duplicateKeys,
      conflictDetails,
    });
  } catch (err) {
    console.error('POST /api/migrate/preview failed:', err);
    res.status(500).json({ error: 'Failed to preview migration against PostgreSQL.' });
  }
});

// ─── POST /api/migrate/execute (Transactional, Idempotent, FK-Safe Import) ───
migrationRouter.post('/execute', async (req: AuthRequest, res) => {
  const parsed = payloadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid migration payload.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  const data = parsed.data;
  const baseUrl = resolvePublicBaseUrl(req);

  const okBranch = await validateBranch(bizId, data.branchId);
  if (!okBranch) {
    res.status(404).json({ error: 'Selected branch does not belong to this business.' });
    return;
  }

  // Compute expected source summary before import for post-import verification
  const expectedSourceCounts: Record<EntityBucket, number> = {
    settings: data.settings.length,
    suppliers: data.suppliers.length,
    products: data.products.length,
    customers: data.customers.length,
    invoices: data.invoices.length,
    invoiceItems: data.invoiceItems.length,
    payments: data.payments.length,
    purchases: data.purchases.length,
    expenses: data.expenses.length,
  };
  const expectedInvoiceTotal = Number(
    data.invoices.reduce((sum, r) => sum + Math.max(0, num(r.data.total ?? r.data.grandTotal ?? r.data.amount)), 0).toFixed(2)
  );
  const expectedPaymentTotal = Number(
    data.payments.reduce((sum, r) => sum + Math.max(0, num(r.data.amount)), 0).toFixed(2)
  );
  const expectedInventoryQty = data.products.reduce(
    (sum, r) => sum + Math.max(0, Math.floor(num(r.data.stock ?? r.data.quantity ?? r.data.qty))),
    0
  );

  // Create persistent migration run row first
  const [run] = await db
    .insert(migrationRuns)
    .values({
      businessId: bizId,
      startedByUserId: ctx.userId ?? null,
      startedByUid: ctx.uid,
      deviceKey: data.deviceKey,
      branchId: data.branchId,
      status: 'running',
      sourceSummaryJson: {
        sources: data.sources,
        demoExcludedCount: data.demoExcludedCount,
        needsReviewCount: data.needsReviewCount,
        expectedCounts: expectedSourceCounts,
        expectedInvoiceTotal,
        expectedPaymentTotal,
        expectedInventoryQty,
      },
      reportJson: {},
    })
    .returning();

  const entityStats = () => ({ imported: 0, linkedExisting: 0, skippedConflict: 0, failed: 0 });
  const report = {
    runId: run.id,
    settings: entityStats(),
    suppliers: entityStats(),
    products: entityStats(),
    customers: entityStats(),
    invoices: entityStats(),
    invoiceItems: entityStats(),
    payments: entityStats(),
    purchases: entityStats(),
    expenses: entityStats(),
    errors: [] as string[],
    qrCodesCreated: 0,
  };

  try {
    const lookups = await loadExistingLookups(bizId);

    // Maps from original browser IDs / source keys -> PostgreSQL IDs
    const customerIdMap = new Map<string, number>();
    const supplierIdMap = new Map<string, number>();
    const productIdMap = new Map<string, number>();
    const invoiceIdMap = new Map<string, number>();
    const productSkuMap = new Map<string, number>();

    // Seed lookup maps from previously migrated records
    for (const m of lookups.mapByEntityKey.values()) {
      if (m.entityType === 'customers' && m.sourceId) customerIdMap.set(m.sourceId, m.targetId);
      if (m.entityType === 'suppliers' && m.sourceId) supplierIdMap.set(m.sourceId, m.targetId);
      if (m.entityType === 'products' && m.sourceId) productIdMap.set(m.sourceId, m.targetId);
      if (m.entityType === 'invoices' && m.sourceId) invoiceIdMap.set(m.sourceId, m.targetId);
    }
    for (const [sku, p] of lookups.prodBySku.entries()) {
      productSkuMap.set(sku, p.id);
    }

    await db.transaction(async (tx) => {
      const recordMap = async (
        entityType: EntityBucket,
        sourceKey: string,
        sourceId: string,
        targetTable: string,
        targetId: number,
        status: 'imported' | 'linked_existing' | 'skipped_conflict'
      ) => {
        await tx
          .insert(migrationRecordMap)
          .values({
            businessId: bizId,
            migrationRunId: run.id,
            entityType,
            sourceKey,
            sourceId,
            targetTable,
            targetId,
            status,
          })
          .onConflictDoNothing();
      };

      // 1. Settings (fill empty fields only — never overwrite populated PG settings)
      for (const rec of data.settings) {
        const d = rec.data;
        const already = lookups.mapByEntityKey.get(`settings:${rec.sourceKey}`);
        if (already) {
          report.settings.linkedExisting += 1;
          continue;
        }
        const bizPatch: Record<string, unknown> = {};
        if (str(d.gstin) && !lookups.business?.gstin) bizPatch.gstin = str(d.gstin).slice(0, 30);
        if (str(d.phone) && !lookups.business?.phone) bizPatch.phone = str(d.phone).slice(0, 30);
        if (str(d.address) && !lookups.business?.address) bizPatch.address = str(d.address).slice(0, 300);
        if (str(d.email) && !lookups.business?.email) bizPatch.email = str(d.email).slice(0, 120);

        const setPatch: Record<string, unknown> = {};
        if (str(d.upiId) && !lookups.settings?.upiId) setPatch.upiId = str(d.upiId).slice(0, 120);
        if (str(d.invoiceTerms) && !lookups.settings?.invoiceTerms) {
          setPatch.invoiceTerms = str(d.invoiceTerms).slice(0, 500);
        }
        const safeLogo = safeImageUrl(d.businessLogoUrl ?? d.logoUrl);
        if (safeLogo && !lookups.settings?.businessLogoUrl) setPatch.businessLogoUrl = safeLogo;

        if (Object.keys(bizPatch).length > 0) {
          await tx
            .update(businesses)
            .set({ ...bizPatch, updatedAt: new Date() })
            .where(eq(businesses.id, bizId));
        }
        if (Object.keys(setPatch).length > 0) {
          await tx
            .update(businessSettings)
            .set({ ...setPatch, updatedAt: new Date() })
            .where(eq(businessSettings.businessId, bizId));
        }

        if (Object.keys(bizPatch).length > 0 || Object.keys(setPatch).length > 0) {
          report.settings.imported += 1;
          await recordMap('settings', rec.sourceKey, rec.sourceId, 'business_settings', lookups.settings?.id ?? bizId, 'imported');
        } else {
          report.settings.skippedConflict += 1;
          await recordMap('settings', rec.sourceKey, rec.sourceId, 'business_settings', lookups.settings?.id ?? bizId, 'skipped_conflict');
        }
      }

      // 2. Suppliers
      for (const rec of data.suppliers) {
        const d = rec.data;
        const name = str(d.name ?? d.supplierName);
        if (!name) {
          report.suppliers.failed += 1;
          report.errors.push(`Supplier skipped (missing name): ${rec.sourceId || rec.sourceKey}`);
          continue;
        }
        const already = lookups.mapByEntityKey.get(`suppliers:${rec.sourceKey}`);
        if (already) {
          if (rec.sourceId) supplierIdMap.set(rec.sourceId, already.targetId);
          supplierIdMap.set(name.toLowerCase(), already.targetId);
          report.suppliers.linkedExisting += 1;
          continue;
        }
        const gstin = str(d.gstin).toUpperCase();
        const existingId = (gstin && lookups.suppByGstin.get(gstin)) || lookups.suppByName.get(name.toLowerCase());
        if (existingId) {
          if (rec.sourceId) supplierIdMap.set(rec.sourceId, existingId);
          supplierIdMap.set(name.toLowerCase(), existingId);
          report.suppliers.skippedConflict += 1;
          await recordMap('suppliers', rec.sourceKey, rec.sourceId, 'suppliers', existingId, 'skipped_conflict');
          continue;
        }
        const [inserted] = await tx
          .insert(suppliers)
          .values({
            businessId: bizId,
            name: name.slice(0, 180),
            contactPerson: str(d.contactPerson).slice(0, 120),
            phone: str(d.phone).slice(0, 40),
            gstin: gstin.slice(0, 30),
            category: str(d.category).slice(0, 80),
            city: str(d.city).slice(0, 80),
            balancePayable: Math.max(0, num(d.balancePayable)),
            createdAt: safeDate(d.createdAt) ?? new Date(),
          })
          .returning();
        if (gstin) lookups.suppByGstin.set(gstin, inserted.id);
        lookups.suppByName.set(name.toLowerCase(), inserted.id);
        if (rec.sourceId) supplierIdMap.set(rec.sourceId, inserted.id);
        supplierIdMap.set(name.toLowerCase(), inserted.id);
        report.suppliers.imported += 1;
        await recordMap('suppliers', rec.sourceKey, rec.sourceId, 'suppliers', inserted.id, 'imported');
      }

      // 3. Products (+ Inventory + Opening Stock Movement + Permanent QR Code)
      for (const rec of data.products) {
        const d = rec.data;
        const name = str(d.name ?? d.productName ?? d.title);
        let sku = str(d.sku ?? d.SKU ?? d.code).toUpperCase();
        if (!name && !sku) {
          report.products.failed += 1;
          report.errors.push(`Product skipped (missing name and SKU): ${rec.sourceId || rec.sourceKey}`);
          continue;
        }
        if (!sku) {
          sku = `MIG-${crypto.createHash('sha256').update(rec.sourceKey).digest('hex').slice(0, 8).toUpperCase()}`;
        }
        const already = lookups.mapByEntityKey.get(`products:${rec.sourceKey}`);
        if (already) {
          if (rec.sourceId) productIdMap.set(rec.sourceId, already.targetId);
          productSkuMap.set(sku, already.targetId);
          report.products.linkedExisting += 1;
          continue;
        }
        const existingProd = lookups.prodBySku.get(sku);
        if (existingProd) {
          if (rec.sourceId) productIdMap.set(rec.sourceId, existingProd.id);
          productSkuMap.set(sku, existingProd.id);
          // Safe enrichment: only fill empty imageUrl from migrated media
          const mediaUrl = safeImageUrl(d.imageUrl ?? rec.linkedMediaUrl);
          if (mediaUrl && !existingProd.imageUrl) {
            await tx.update(products).set({ imageUrl: mediaUrl }).where(eq(products.id, existingProd.id));
          }
          report.products.skippedConflict += 1;
          await recordMap('products', rec.sourceKey, rec.sourceId, 'products', existingProd.id, 'skipped_conflict');
          continue;
        }

        const requestedCode = str(d.productCode ?? d.pid).toUpperCase();
        const productCode = requestedCode && !lookups.usedProductCodes.has(requestedCode) ? requestedCode : '';
        if (productCode) lookups.usedProductCodes.add(productCode);

        const imageUrl = safeImageUrl(d.imageUrl ?? rec.linkedMediaUrl);
        const qty = Math.max(0, Math.floor(num(d.stock ?? d.quantity ?? d.qty)));

        const [inserted] = await tx
          .insert(products)
          .values({
            businessId: bizId,
            sku: sku.slice(0, 80),
            productCode: productCode.slice(0, 40),
            barcode: str(d.barcode).slice(0, 80),
            imageUrl,
            hsnCode: str(d.hsnCode ?? d.hsn).slice(0, 30),
            name: (name || sku).slice(0, 200),
            category: str(d.category, 'General').slice(0, 80),
            price: Math.max(0, num(d.price ?? d.sellingPrice)),
            mrp: Math.max(0, num(d.mrp)),
            cost: Math.max(0, num(d.cost ?? d.costPrice)),
            gstRate: Math.max(0, Math.min(100, num(d.gstRate ?? d.gst, 5))),
            reorderLevel: Math.max(0, Math.floor(num(d.reorderLevel, 10))),
            unit: str(d.unit, 'Unit').slice(0, 30),
            brand: str(d.brand).slice(0, 80),
            material: str(d.material).slice(0, 80),
            color: str(d.color).slice(0, 50),
            size: str(d.size).slice(0, 50),
            weightLabel: str(d.weightLabel ?? d.weight).slice(0, 50),
            description: str(d.description).slice(0, 1000),
            archived: Boolean(d.archived),
            createdAt: safeDate(d.createdAt) ?? new Date(),
            updatedAt: safeDate(d.updatedAt) ?? new Date(),
          })
          .returning();

        await tx
          .insert(inventory)
          .values({
            businessId: bizId,
            branchId: data.branchId,
            productId: inserted.id,
            quantity: qty,
          })
          .onConflictDoNothing();

        await tx.insert(stockMovements).values({
          businessId: bizId,
          branchId: data.branchId,
          productId: inserted.id,
          previousQty: 0,
          newQty: qty,
          changeQty: qty,
          operationType: 'OPENING',
          referenceType: 'MIGRATION',
          referenceId: `RUN-${run.id}:${sku}`,
          notes: `Migrated from ${rec.sourceStorage}`,
        });

        const qrRes = await ensureProductQr(tx, bizId, inserted, baseUrl);
        if (qrRes.created) report.qrCodesCreated += 1;

        lookups.prodBySku.set(sku, {
          id: inserted.id,
          sku: inserted.sku,
          productCode: inserted.productCode,
          imageUrl: inserted.imageUrl,
        });
        productSkuMap.set(sku, inserted.id);
        if (rec.sourceId) productIdMap.set(rec.sourceId, inserted.id);
        report.products.imported += 1;
        await recordMap('products', rec.sourceKey, rec.sourceId, 'products', inserted.id, 'imported');
      }

      // 4. Customers
      for (const rec of data.customers) {
        const d = rec.data;
        const name = str(d.name ?? d.customerName);
        if (!name) {
          report.customers.failed += 1;
          report.errors.push(`Customer skipped (missing name): ${rec.sourceId || rec.sourceKey}`);
          continue;
        }
        const already = lookups.mapByEntityKey.get(`customers:${rec.sourceKey}`);
        if (already) {
          if (rec.sourceId) customerIdMap.set(rec.sourceId, already.targetId);
          customerIdMap.set(name.toLowerCase(), already.targetId);
          report.customers.linkedExisting += 1;
          continue;
        }
        const ph = normalizePhone(d.phone ?? d.mobile);
        const em = str(d.email).toLowerCase();
        const existingId =
          (ph.length >= 7 && lookups.custByPhone.get(ph)) ||
          (em && lookups.custByEmail.get(em)) ||
          lookups.custByName.get(name.toLowerCase());
        if (existingId) {
          if (rec.sourceId) customerIdMap.set(rec.sourceId, existingId);
          customerIdMap.set(name.toLowerCase(), existingId);
          report.customers.skippedConflict += 1;
          await recordMap('customers', rec.sourceKey, rec.sourceId, 'customers', existingId, 'skipped_conflict');
          continue;
        }
        const [inserted] = await tx
          .insert(customers)
          .values({
            businessId: bizId,
            name: name.slice(0, 160),
            phone: str(d.phone ?? d.mobile).slice(0, 40),
            email: em.slice(0, 120),
            gstin: str(d.gstin).toUpperCase().slice(0, 30),
            city: str(d.city).slice(0, 80),
            udhaarBalance: Math.max(0, num(d.udhaarBalance)),
            totalSpent: Math.max(0, num(d.totalSpent)),
            lastVisit: str(d.lastVisit, safeDateISO(d.createdAt)),
            status: ['Active', 'Overdue', 'Inactive'].includes(str(d.status)) ? str(d.status) : 'Active',
            createdAt: safeDate(d.createdAt) ?? new Date(),
          })
          .returning();
        if (ph.length >= 7) lookups.custByPhone.set(ph, inserted.id);
        if (em) lookups.custByEmail.set(em, inserted.id);
        lookups.custByName.set(name.toLowerCase(), inserted.id);
        if (rec.sourceId) customerIdMap.set(rec.sourceId, inserted.id);
        customerIdMap.set(name.toLowerCase(), inserted.id);
        report.customers.imported += 1;
        await recordMap('customers', rec.sourceKey, rec.sourceId, 'customers', inserted.id, 'imported');
      }

      // 5. Invoices + embedded line items
      for (const rec of data.invoices) {
        const d = rec.data;
        const invoiceNumber =
          str(d.invoiceNumber ?? d.number ?? d.billNo) ||
          `MIG-INV-${crypto.createHash('sha256').update(rec.sourceKey).digest('hex').slice(0, 8).toUpperCase()}`;
        const clientReqId = migClientReqId(rec.sourceKey);
        const already = lookups.mapByEntityKey.get(`invoices:${rec.sourceKey}`);
        if (already) {
          if (rec.sourceId) invoiceIdMap.set(rec.sourceId, already.targetId);
          invoiceIdMap.set(invoiceNumber.toUpperCase(), already.targetId);
          report.invoices.linkedExisting += 1;
          continue;
        }
        const existingInvId =
          lookups.invByNumber.get(invoiceNumber.toUpperCase()) ?? lookups.invByClientReq.get(clientReqId);
        if (existingInvId) {
          if (rec.sourceId) invoiceIdMap.set(rec.sourceId, existingInvId);
          invoiceIdMap.set(invoiceNumber.toUpperCase(), existingInvId);
          report.invoices.skippedConflict += 1;
          await recordMap('invoices', rec.sourceKey, rec.sourceId, 'invoices', existingInvId, 'skipped_conflict');
          continue;
        }

        const origCustomerId = str(rec.relatedIds?.customerId ?? d.customerId);
        const customerName = str(d.customerName, 'Walk-in Customer');
        const resolvedCustomerId =
          (origCustomerId && customerIdMap.get(origCustomerId)) ||
          customerIdMap.get(customerName.toLowerCase()) ||
          null;

        const subtotal = Math.max(0, num(d.subtotal));
        const gstAmount = Math.max(0, num(d.gstAmount ?? d.taxAmount));
        const total = Math.max(0, num(d.total ?? d.grandTotal ?? d.amount, subtotal + gstAmount));
        const taxType = str(d.taxType).toUpperCase() === 'INTER' ? 'INTER' : 'INTRA';
        const cgstAmount = taxType === 'INTRA' ? num(d.cgstAmount, gstAmount / 2) : 0;
        const sgstAmount = taxType === 'INTRA' ? num(d.sgstAmount, gstAmount / 2) : 0;
        const igstAmount = taxType === 'INTER' ? num(d.igstAmount, gstAmount) : 0;
        const splitPayments = Array.isArray(d.splitPaymentsJson)
          ? (d.splitPaymentsJson as Array<{ mode: string; amount: number; reference?: string }>)
          : Array.isArray(d.splitPayments)
            ? (d.splitPayments as Array<{ mode: string; amount: number; reference?: string }>)
            : [];

        const [inserted] = await tx
          .insert(invoices)
          .values({
            businessId: bizId,
            branchId: data.branchId,
            customerId: resolvedCustomerId,
            invoiceNumber: invoiceNumber.slice(0, 80),
            clientRequestId: clientReqId,
            customerName: customerName.slice(0, 160),
            date: safeDateISO(d.date ?? d.createdAt),
            time: str(d.time, '12:00 PM').slice(0, 30),
            mode: str(d.mode, 'Cash').slice(0, 30),
            status: ['Paid', 'Pending', 'Overdue'].includes(str(d.status)) ? str(d.status) : 'Paid',
            paymentVerified: Boolean(d.paymentVerified),
            subtotal,
            gstAmount,
            taxType,
            cgstAmount,
            sgstAmount,
            igstAmount,
            roundOff: num(d.roundOff),
            discountAmount: Math.max(0, num(d.discountAmount ?? d.discount)),
            splitPaymentsJson: splitPayments,
            total,
            notes: str(d.notes).slice(0, 500),
            createdAt: safeDate(d.createdAt ?? d.date) ?? new Date(),
          })
          .returning();

        lookups.invByNumber.set(invoiceNumber.toUpperCase(), inserted.id);
        lookups.invByClientReq.set(clientReqId, inserted.id);
        if (rec.sourceId) invoiceIdMap.set(rec.sourceId, inserted.id);
        invoiceIdMap.set(invoiceNumber.toUpperCase(), inserted.id);

        // Insert embedded line items
        const embeddedItems = Array.isArray(d.items)
          ? d.items
          : Array.isArray(d.lineItems)
            ? d.lineItems
            : [];
        for (const rawItem of embeddedItems) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const it = rawItem as Record<string, unknown>;
          const sku = str(it.sku ?? it.SKU).toUpperCase();
          const origProdId = str(it.productId);
          const resolvedProdId =
            (origProdId && productIdMap.get(origProdId)) || (sku && productSkuMap.get(sku)) || null;
          const qty = Math.max(1, Math.floor(num(it.qty ?? it.quantity, 1)));
          const price = Math.max(0, num(it.price ?? it.unitPrice));
          const gstRate = Math.max(0, num(it.gstRate ?? it.gst));
          const discountPct = Math.max(0, Math.min(100, num(it.discountPct)));
          const taxable = num(it.taxableValue, qty * price * (1 - discountPct / 100));
          const itemGst = num(it.gstAmount, (taxable * gstRate) / 100);
          const lineTotal = num(it.lineTotal ?? it.total, taxable + itemGst);

          await tx.insert(invoiceItems).values({
            invoiceId: inserted.id,
            productId: resolvedProdId,
            productCode: str(it.productCode).slice(0, 40),
            name: str(it.name ?? it.productName, sku || 'Item').slice(0, 200),
            sku: (sku || 'N/A').slice(0, 80),
            hsnCode: str(it.hsnCode ?? it.hsn).slice(0, 30),
            qty,
            weightQty: Math.max(0.01, num(it.weightQty, 1)),
            unit: str(it.unit).slice(0, 30),
            mrp: Math.max(0, num(it.mrp)),
            price,
            costPrice: Math.max(0, num(it.costPrice ?? it.cost)),
            gstRate,
            discountPct,
            taxableValue: taxable,
            gstAmount: itemGst,
            lineTotal,
          });
          report.invoiceItems.imported += 1;
        }

        report.invoices.imported += 1;
        await recordMap('invoices', rec.sourceKey, rec.sourceId, 'invoices', inserted.id, 'imported');
      }

      // 6. Standalone invoice items (if legacy snapshot stored them separately)
      for (const rec of data.invoiceItems) {
        const already = lookups.mapByEntityKey.get(`invoiceItems:${rec.sourceKey}`);
        if (already) {
          report.invoiceItems.linkedExisting += 1;
          continue;
        }
        const d = rec.data;
        const origInvId = str(rec.relatedIds?.invoiceId ?? d.invoiceId);
        const resolvedInvId = origInvId ? invoiceIdMap.get(origInvId) ?? invoiceIdMap.get(origInvId.toUpperCase()) : undefined;
        if (!resolvedInvId) {
          report.invoiceItems.failed += 1;
          report.errors.push(`Invoice item skipped (parent invoice not found): ${origInvId || rec.sourceKey}`);
          continue;
        }
        const sku = str(d.sku).toUpperCase();
        const origProdId = str(rec.relatedIds?.productId ?? d.productId);
        const resolvedProdId =
          (origProdId && productIdMap.get(origProdId)) || (sku && productSkuMap.get(sku)) || null;
        const qty = Math.max(1, Math.floor(num(d.qty ?? d.quantity, 1)));
        const price = Math.max(0, num(d.price));
        const gstRate = Math.max(0, num(d.gstRate));
        const discountPct = Math.max(0, Math.min(100, num(d.discountPct)));
        const taxable = num(d.taxableValue, qty * price * (1 - discountPct / 100));
        const itemGst = num(d.gstAmount, (taxable * gstRate) / 100);
        const lineTotal = num(d.lineTotal, taxable + itemGst);

        const [inserted] = await tx
          .insert(invoiceItems)
          .values({
            invoiceId: resolvedInvId,
            productId: resolvedProdId,
            productCode: str(d.productCode).slice(0, 40),
            name: str(d.name, sku || 'Item').slice(0, 200),
            sku: (sku || 'N/A').slice(0, 80),
            hsnCode: str(d.hsnCode).slice(0, 30),
            qty,
            weightQty: Math.max(0.01, num(d.weightQty, 1)),
            unit: str(d.unit).slice(0, 30),
            mrp: Math.max(0, num(d.mrp)),
            price,
            costPrice: Math.max(0, num(d.costPrice)),
            gstRate,
            discountPct,
            taxableValue: taxable,
            gstAmount: itemGst,
            lineTotal,
          })
          .returning();
        report.invoiceItems.imported += 1;
        await recordMap('invoiceItems', rec.sourceKey, rec.sourceId, 'invoice_items', inserted.id, 'imported');
      }

      // 7. Payments
      for (const rec of data.payments) {
        const d = rec.data;
        const amount = num(d.amount);
        if (amount <= 0) {
          report.payments.failed += 1;
          continue;
        }
        const already = lookups.mapByEntityKey.get(`payments:${rec.sourceKey}`);
        if (already) {
          report.payments.linkedExisting += 1;
          continue;
        }
        const paymentCode =
          str(d.paymentCode) ||
          `MIG-PAY-${crypto.createHash('sha256').update(rec.sourceKey).digest('hex').slice(0, 8).toUpperCase()}`;
        const date = safeDateISO(d.date ?? d.createdAt);
        const mode = str(d.mode, 'Cash');
        const type = str(d.type, 'Inflow') === 'Outflow' ? 'Outflow' : 'Inflow';
        const partyName = str(d.partyName, 'Unknown Party');
        const fp = `${date}|${amount.toFixed(2)}|${mode.toLowerCase()}|${type.toLowerCase()}|${partyName.toLowerCase()}`;

        const existingPayId = lookups.payByCode.get(paymentCode.toUpperCase()) ?? lookups.payByFp.get(fp);
        if (existingPayId) {
          report.payments.skippedConflict += 1;
          await recordMap('payments', rec.sourceKey, rec.sourceId, 'payments', existingPayId, 'skipped_conflict');
          continue;
        }

        const origInvId = str(rec.relatedIds?.invoiceId ?? d.invoiceId);
        const origCustId = str(rec.relatedIds?.customerId ?? d.customerId);
        const origSuppId = str(rec.relatedIds?.supplierId ?? d.supplierId);

        const [inserted] = await tx
          .insert(payments)
          .values({
            businessId: bizId,
            branchId: data.branchId,
            invoiceId: (origInvId && (invoiceIdMap.get(origInvId) ?? invoiceIdMap.get(origInvId.toUpperCase()))) || null,
            customerId: (origCustId && customerIdMap.get(origCustId)) || customerIdMap.get(partyName.toLowerCase()) || null,
            supplierId: (origSuppId && supplierIdMap.get(origSuppId)) || supplierIdMap.get(partyName.toLowerCase()) || null,
            paymentCode: paymentCode.slice(0, 80),
            date,
            partyName: partyName.slice(0, 160),
            type,
            mode: mode.slice(0, 30),
            reference: str(d.reference).slice(0, 120),
            status: ['Recorded', 'Pending Verification', 'Verified', 'Failed'].includes(str(d.status))
              ? str(d.status)
              : 'Recorded',
            amount,
            createdAt: safeDate(d.createdAt ?? d.date) ?? new Date(),
          })
          .returning();

        lookups.payByCode.set(paymentCode.toUpperCase(), inserted.id);
        lookups.payByFp.set(fp, inserted.id);
        report.payments.imported += 1;
        await recordMap('payments', rec.sourceKey, rec.sourceId, 'payments', inserted.id, 'imported');
      }

      // 8. Purchases (+ embedded purchase items)
      for (const rec of data.purchases) {
        const d = rec.data;
        const poNumber =
          str(d.poNumber ?? d.number) ||
          `MIG-PO-${crypto.createHash('sha256').update(rec.sourceKey).digest('hex').slice(0, 8).toUpperCase()}`;
        const already = lookups.mapByEntityKey.get(`purchases:${rec.sourceKey}`);
        if (already) {
          report.purchases.linkedExisting += 1;
          continue;
        }
        const existingPoId = lookups.poByNumber.get(poNumber.toUpperCase());
        if (existingPoId) {
          report.purchases.skippedConflict += 1;
          await recordMap('purchases', rec.sourceKey, rec.sourceId, 'purchases', existingPoId, 'skipped_conflict');
          continue;
        }
        const supplierName = str(d.supplierName, 'Supplier');
        const origSuppId = str(rec.relatedIds?.supplierId ?? d.supplierId);
        const resolvedSuppId =
          (origSuppId && supplierIdMap.get(origSuppId)) || supplierIdMap.get(supplierName.toLowerCase()) || null;
        const items = Array.isArray(d.items) ? d.items : [];

        const [inserted] = await tx
          .insert(purchases)
          .values({
            businessId: bizId,
            branchId: data.branchId,
            supplierId: resolvedSuppId,
            poNumber: poNumber.slice(0, 80),
            supplierName: supplierName.slice(0, 160),
            date: safeDateISO(d.date ?? d.createdAt),
            itemsCount: Math.max(0, Math.floor(num(d.itemsCount, items.length))),
            amount: Math.max(0, num(d.amount ?? d.total)),
            status: ['Ordered', 'Received', 'Cancelled'].includes(str(d.status)) ? str(d.status) : 'Ordered',
            createdAt: safeDate(d.createdAt ?? d.date) ?? new Date(),
          })
          .returning();

        for (const rawItem of items) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const it = rawItem as Record<string, unknown>;
          const sku = str(it.sku).toUpperCase();
          const origProdId = str(it.productId);
          const resolvedProdId =
            (origProdId && productIdMap.get(origProdId)) || (sku && productSkuMap.get(sku)) || null;
          const qty = Math.max(1, Math.floor(num(it.qty ?? it.quantity, 1)));
          const unitCost = Math.max(0, num(it.unitCost ?? it.cost));
          await tx.insert(purchaseItems).values({
            purchaseId: inserted.id,
            productId: resolvedProdId,
            sku: (sku || 'N/A').slice(0, 80),
            name: str(it.name, sku || 'Item').slice(0, 200),
            qty,
            unitCost,
            totalCost: num(it.totalCost, qty * unitCost),
          });
        }

        lookups.poByNumber.set(poNumber.toUpperCase(), inserted.id);
        report.purchases.imported += 1;
        await recordMap('purchases', rec.sourceKey, rec.sourceId, 'purchases', inserted.id, 'imported');
      }

      // 9. Expenses
      for (const rec of data.expenses) {
        const d = rec.data;
        const desc = str(d.description ?? d.title ?? d.note);
        const amount = num(d.amount);
        if (!desc || amount <= 0) {
          report.expenses.failed += 1;
          continue;
        }
        const already = lookups.mapByEntityKey.get(`expenses:${rec.sourceKey}`);
        if (already) {
          report.expenses.linkedExisting += 1;
          continue;
        }
        const date = safeDateISO(d.date ?? d.createdAt);
        const category = str(d.category, 'General');
        const fp = `${date}|${amount.toFixed(2)}|${category.toLowerCase()}|${desc.toLowerCase()}`;
        const existingExpId = lookups.expByFp.get(fp);
        if (existingExpId) {
          report.expenses.skippedConflict += 1;
          await recordMap('expenses', rec.sourceKey, rec.sourceId, 'expenses', existingExpId, 'skipped_conflict');
          continue;
        }

        const [inserted] = await tx
          .insert(expenses)
          .values({
            businessId: bizId,
            branchId: data.branchId,
            date,
            category: category.slice(0, 80),
            description: desc.slice(0, 400),
            mode: str(d.mode, 'Cash').slice(0, 30),
            amount,
            createdAt: safeDate(d.createdAt ?? d.date) ?? new Date(),
          })
          .returning();

        lookups.expByFp.set(fp, inserted.id);
        report.expenses.imported += 1;
        await recordMap('expenses', rec.sourceKey, rec.sourceId, 'expenses', inserted.id, 'imported');
      }
    });

    await db
      .update(migrationRuns)
      .set({
        status: 'completed_pending_verification',
        reportJson: report,
        updatedAt: new Date(),
      })
      .where(eq(migrationRuns.id, run.id));

    await db.insert(auditLogs).values({
      businessId: bizId,
      userUid: ctx.uid,
      action: 'MIGRATION_EXECUTE',
      entityType: 'migration_runs',
      entityId: String(run.id),
      details: report,
    });

    broadcastToBusiness(bizId, 'all', 'bulk');

    res.json({ runId: run.id, status: 'completed_pending_verification', report });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Migration transaction failed.';
    console.error('POST /api/migrate/execute failed:', err);
    await db
      .update(migrationRuns)
      .set({
        status: 'failed',
        errorMessage: msg.slice(0, 500),
        reportJson: report,
        updatedAt: new Date(),
      })
      .where(eq(migrationRuns.id, run.id))
      .catch(() => {});
    res.status(500).json({
      error: 'Migration failed and was rolled back safely. Original browser data was untouched.',
      runId: run.id,
      report,
    });
  }
});

// ─── POST /api/migrate/verify (Independent PostgreSQL Integrity Check) ────────
migrationRouter.post('/verify', async (req: AuthRequest, res) => {
  const schema = z.object({
    runId: z.number().int().positive(),
    expectedCounts: z.record(z.string(), z.number().int().min(0)).optional(),
    expectedInvoiceTotal: z.number().min(0).optional(),
    expectedPaymentTotal: z.number().min(0).optional(),
    expectedInventoryQty: z.number().int().min(0).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification request.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;

  try {
    const [run] = await db
      .select()
      .from(migrationRuns)
      .where(and(eq(migrationRuns.id, parsed.data.runId), eq(migrationRuns.businessId, bizId)))
      .limit(1);

    if (!run) {
      res.status(404).json({ error: 'Migration run not found.' });
      return;
    }

    const mappedRows = await db
      .select()
      .from(migrationRecordMap)
      .where(and(eq(migrationRecordMap.businessId, bizId), eq(migrationRecordMap.migrationRunId, run.id)));

    const mappedIdsByEntity = new Map<string, number[]>();
    const countsByEntity: Record<string, number> = {};
    for (const row of mappedRows) {
      countsByEntity[row.entityType] = (countsByEntity[row.entityType] ?? 0) + 1;
      const list = mappedIdsByEntity.get(row.entityType) ?? [];
      list.push(row.targetId);
      mappedIdsByEntity.set(row.entityType, list);
    }

    // Also include previously mapped records from earlier idempotent runs if matching source summary
    const sourceSummary = (run.sourceSummaryJson ?? {}) as {
      expectedCounts?: Record<string, number>;
      expectedInvoiceTotal?: number;
      expectedPaymentTotal?: number;
      expectedInventoryQty?: number;
    };
    const reportJson = (run.reportJson ?? {}) as Record<string, { imported?: number; linkedExisting?: number; skippedConflict?: number; failed?: number }>;

    const expCounts = parsed.data.expectedCounts ?? sourceSummary.expectedCounts ?? {};
    const expInvTotal = parsed.data.expectedInvoiceTotal ?? sourceSummary.expectedInvoiceTotal ?? 0;
    const expPayTotal = parsed.data.expectedPaymentTotal ?? sourceSummary.expectedPaymentTotal ?? 0;
    const expQty = parsed.data.expectedInventoryQty ?? sourceSummary.expectedInventoryQty ?? 0;

    // Verify invoice totals sum in PostgreSQL for rows imported/mapped in this run
    const invIds = mappedIdsByEntity.get('invoices') ?? [];
    let pgInvoiceTotal = 0;
    let pgInvoiceCount = 0;
    if (invIds.length > 0) {
      const invCheck = await db
        .select({
          cnt: sql<number>`count(*)::int`,
          sumTotal: sql<number>`coalesce(sum(${invoices.total}), 0)::float8`,
        })
        .from(invoices)
        .where(and(eq(invoices.businessId, bizId), inArray(invoices.id, invIds)));
      pgInvoiceCount = invCheck[0]?.cnt ?? 0;
      pgInvoiceTotal = Number((invCheck[0]?.sumTotal ?? 0).toFixed(2));
    }

    // Verify payments sum in PostgreSQL
    const payIds = mappedIdsByEntity.get('payments') ?? [];
    let pgPaymentTotal = 0;
    let pgPaymentCount = 0;
    if (payIds.length > 0) {
      const payCheck = await db
        .select({
          cnt: sql<number>`count(*)::int`,
          sumAmt: sql<number>`coalesce(sum(${payments.amount}), 0)::float8`,
        })
        .from(payments)
        .where(and(eq(payments.businessId, bizId), inArray(payments.id, payIds)));
      pgPaymentCount = payCheck[0]?.cnt ?? 0;
      pgPaymentTotal = Number((payCheck[0]?.sumAmt ?? 0).toFixed(2));
    }

    // Verify product inventory quantities in PostgreSQL
    const prodIds = mappedIdsByEntity.get('products') ?? [];
    let pgProductCount = 0;
    let pgInventoryQty = 0;
    if (prodIds.length > 0) {
      const prodCheck = await db
        .select({ cnt: sql<number>`count(*)::int` })
        .from(products)
        .where(and(eq(products.businessId, bizId), inArray(products.id, prodIds)));
      pgProductCount = prodCheck[0]?.cnt ?? 0;

      const invBalCheck = await db
        .select({ qty: sql<number>`coalesce(sum(${inventory.quantity}), 0)::int` })
        .from(inventory)
        .where(and(eq(inventory.businessId, bizId), inArray(inventory.productId, prodIds)));
      pgInventoryQty = invBalCheck[0]?.qty ?? 0;
    }

    // Check total DB business snapshot counts for report visibility
    const [custCountRow] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(customers)
      .where(eq(customers.businessId, bizId));
    const [suppCountRow] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(suppliers)
      .where(eq(suppliers.businessId, bizId));
    const [allProdCountRow] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(products)
      .where(eq(products.businessId, bizId));
    const [allInvCountRow] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(invoices)
      .where(eq(invoices.businessId, bizId));

    const checks: Array<{ name: string; passed: boolean; expected: string; actual: string; note?: string }> = [];

    for (const bucket of ['suppliers', 'products', 'customers', 'invoices', 'payments', 'purchases', 'expenses'] as const) {
      const exp = expCounts[bucket] ?? 0;
      const st = reportJson[bucket] ?? {};
      const accounted = (st.imported ?? 0) + (st.linkedExisting ?? 0) + (st.skippedConflict ?? 0);
      const failed = st.failed ?? 0;
      if (exp > 0 || accounted > 0) {
        checks.push({
          name: `${bucket[0].toUpperCase()}${bucket.slice(1)} count`,
          passed: accounted === exp && failed === 0,
          expected: `${exp} records`,
          actual: `${accounted} accounted (${st.imported ?? 0} imported, ${st.linkedExisting ?? 0} previously migrated, ${st.skippedConflict ?? 0} existing kept${failed > 0 ? `, ${failed} failed` : ''})`,
        });
      }
    }

    if ((expCounts.invoices ?? 0) > 0) {
      const hasConflict = (reportJson.invoices?.skippedConflict ?? 0) > 0 || (reportJson.invoices?.linkedExisting ?? 0) > 0;
      checks.push({
        name: 'Invoice totals integrity',
        passed: hasConflict ? pgInvoiceCount > 0 : Math.abs(pgInvoiceTotal - expInvTotal) < 0.05,
        expected: `₹${expInvTotal.toLocaleString('en-IN')}`,
        actual: `₹${pgInvoiceTotal.toLocaleString('en-IN')} (${pgInvoiceCount} verified in PG)`,
        note: hasConflict
          ? 'Includes existing/previously migrated invoices whose PostgreSQL totals were preserved.'
          : undefined,
      });
    }

    if ((expCounts.payments ?? 0) > 0) {
      const hasConflict = (reportJson.payments?.skippedConflict ?? 0) > 0 || (reportJson.payments?.linkedExisting ?? 0) > 0;
      checks.push({
        name: 'Payments total integrity',
        passed: hasConflict ? pgPaymentCount > 0 : Math.abs(pgPaymentTotal - expPayTotal) < 0.05,
        expected: `₹${expPayTotal.toLocaleString('en-IN')}`,
        actual: `₹${pgPaymentTotal.toLocaleString('en-IN')} (${pgPaymentCount} verified in PG)`,
        note: hasConflict ? 'Existing PostgreSQL payments were preserved without overwriting.' : undefined,
      });
    }

    if ((expCounts.products ?? 0) > 0) {
      const hasConflict = (reportJson.products?.skippedConflict ?? 0) > 0 || (reportJson.products?.linkedExisting ?? 0) > 0;
      checks.push({
        name: 'Inventory balance integrity',
        passed: hasConflict ? pgProductCount > 0 : pgInventoryQty >= expQty,
        expected: `${expQty} units`,
        actual: `${pgInventoryQty} units across ${pgProductCount} verified products`,
        note: hasConflict ? 'Existing PostgreSQL stock balances were preserved.' : undefined,
      });
    }

    const allPassed = checks.every((c) => c.passed);
    const verification = {
      verifiedAt: new Date().toISOString(),
      allPassed,
      checks,
      destinationTotals: {
        products: allProdCountRow?.cnt ?? 0,
        customers: custCountRow?.cnt ?? 0,
        suppliers: suppCountRow?.cnt ?? 0,
        invoices: allInvCountRow?.cnt ?? 0,
      },
      mappedInRun: countsByEntity,
    };

    const nextStatus = allPassed ? 'verified' : 'completed_pending_verification';
    await db
      .update(migrationRuns)
      .set({
        status: nextStatus,
        verificationJson: verification,
        verifiedAt: allPassed ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(migrationRuns.id, run.id));

    await db.insert(auditLogs).values({
      businessId: bizId,
      userUid: ctx.uid,
      action: allPassed ? 'MIGRATION_VERIFIED' : 'MIGRATION_VERIFY_WARNING',
      entityType: 'migration_runs',
      entityId: String(run.id),
      details: verification,
    });

    res.json({ runId: run.id, status: nextStatus, verification });
  } catch (err) {
    console.error('POST /api/migrate/verify failed:', err);
    res.status(500).json({ error: 'Failed to verify migrated records in PostgreSQL.' });
  }
});

// ─── POST /api/migrate/mark-cleanup ───────────────────────────────────────────
migrationRouter.post('/mark-cleanup', async (req: AuthRequest, res) => {
  const schema = z.object({ runId: z.number().int().positive() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cleanup request.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  try {
    const [run] = await db
      .select()
      .from(migrationRuns)
      .where(and(eq(migrationRuns.id, parsed.data.runId), eq(migrationRuns.businessId, bizId)))
      .limit(1);
    if (!run) {
      res.status(404).json({ error: 'Migration run not found.' });
      return;
    }
    if (run.status !== 'verified') {
      res.status(409).json({ error: 'Cannot clean up local backup before migration is verified.' });
      return;
    }
    await db
      .update(migrationRuns)
      .set({ backupCleanedAt: new Date(), updatedAt: new Date() })
      .where(eq(migrationRuns.id, run.id));
    await db.insert(auditLogs).values({
      businessId: bizId,
      userUid: ctx.uid,
      action: 'MIGRATION_BACKUP_CLEANED',
      entityType: 'migration_runs',
      entityId: String(run.id),
      details: { cleanedAt: new Date().toISOString() },
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/migrate/mark-cleanup failed:', err);
    res.status(500).json({ error: 'Failed to record backup cleanup.' });
  }
});
