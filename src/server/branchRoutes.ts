import crypto from 'crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  auditLogs,
  branches,
  branchFeaturePermissions,
  branchPairingRequests,
  branchSettings,
  branchStockTransfers,
  branchUsers,
  businesses,
  businessSettings,
  customers,
  devices,
  employees,
  expenses,
  inventory,
  invoices,
  notifications,
  payments,
  products,
  stockMovements,
  users,
} from '../db/schema.ts';
import { canAccessBranch, requireRoles, type AuthRequest } from '../middleware/auth.ts';
import { broadcastToBusiness, getOnlineDeviceKeys } from './realtime.ts';
import { parseUserAgentMeta } from './qrHelpers.ts';
import {
  BRANCH_PAIRING_TTL_MS,
  formatBranchPairingQr,
  parseBranchPairingQr,
} from '../config/pairing.ts';
import { formatBranchCode, formatBusinessCode } from '../config/features.ts';
import { CANONICAL_ROLES } from '../config/roles.ts';

export const branchPairingClaimRouter = express.Router();
export const branchRouter = express.Router();

const pairCodeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many pairing attempts. Please wait a minute and try again.' },
});

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function makeSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

async function allocateNextBranchCode(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], businessId: number): Promise<string> {
  const [biz] = await tx
    .select({ id: businesses.id, businessCode: businesses.businessCode })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .limit(1);
  const bizCode = biz?.businessCode || formatBusinessCode(businessId);
  const existing = await tx
    .select({ branchCode: branches.branchCode })
    .from(branches)
    .where(eq(branches.businessId, businessId));
  let maxSeq = existing.length;
  for (const row of existing) {
    const match = /-BR-(\d+)$/.exec(row.branchCode || '');
    if (match) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n > maxSeq) maxSeq = n;
    }
  }
  return formatBranchCode(bizCode, maxSeq + 1);
}

// ─── Branch Pairing Claim Routes (for new location device; requires Firebase Auth) ──
branchPairingClaimRouter.post('/pair/request', pairCodeLimiter, async (req: AuthRequest, res) => {
  const schema = z.object({
    qrPayload: z.string().min(10).max(200),
    deviceKey: z.string().min(4).max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid SmartBill branch pairing QR payload.' });
    return;
  }
  const qr = parseBranchPairingQr(parsed.data.qrPayload);
  if (!qr) {
    res.status(400).json({
      error: 'Only SmartBill branch pairing QR codes (SBBRANCH:v1:) are accepted.',
    });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const rows = await db
      .select()
      .from(branchPairingRequests)
      .where(eq(branchPairingRequests.id, qr.requestId))
      .limit(1);
    const pr = rows[0];
    if (!pr) {
      res.status(404).json({ error: 'Branch pairing request not found.' });
      return;
    }
    if (pr.status === 'approved' || pr.usedAt) {
      res.status(410).json({ error: 'This branch pairing QR code has already been used.' });
      return;
    }
    if (pr.status === 'rejected') {
      res.status(403).json({ error: 'This branch pairing request was rejected.' });
      return;
    }
    if (new Date(pr.expiresAt).getTime() < Date.now() || pr.status === 'expired') {
      await db
        .update(branchPairingRequests)
        .set({ status: 'expired' })
        .where(eq(branchPairingRequests.id, pr.id));
      res.status(410).json({ error: 'This branch pairing QR code has expired (2-minute limit).' });
      return;
    }
    if (!timingSafeHexEqual(sha256Hex(qr.payload), pr.pairingTokenHash)) {
      res.status(401).json({ error: 'Invalid branch pairing token.' });
      return;
    }
    // Strict multi-tenant protection: block unrelated businesses from joining another business
    if (ctx.businessId && ctx.businessId !== pr.businessId) {
      res.status(403).json({
        error: 'This account already belongs to a different business and cannot join another tenant.',
      });
      return;
    }

    const ua = String(req.headers['user-agent'] ?? '').slice(0, 200);
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const meta = parseUserAgentMeta(ua);

    const [updated] = await db
      .update(branchPairingRequests)
      .set({
        status: 'awaiting_approval',
        requestedByUserId: ctx.userId,
        requestedByEmail: ctx.email,
        requestedDeviceKey: (parsed.data.deviceKey ?? '').slice(0, 80),
        requestedOs: meta.os,
        requestedBrowser: meta.browser,
        requestedIp: ip,
      })
      .where(and(eq(branchPairingRequests.id, pr.id), eq(branchPairingRequests.status, 'pending')))
      .returning();

    if (!updated) {
      res.status(409).json({ error: 'This pairing request is already awaiting approval or used.' });
      return;
    }

    await db.insert(notifications).values({
      businessId: pr.businessId,
      title: `Branch Pairing Request: ${pr.branchName}`,
      message: `${ctx.email} scanned the pairing QR (${meta.os} · ${meta.browser}). Approve in Branch Management.`,
      category: 'System',
      target: 'branches',
    });
    broadcastToBusiness(pr.businessId, 'branches', 'update', pr.id);
    broadcastToBusiness(pr.businessId, 'notifications', 'create');

    res.json({
      requestId: pr.id,
      status: 'awaiting_approval',
      branchName: pr.branchName,
      expiresAt: pr.expiresAt,
    });
  } catch (err) {
    console.error('POST /api/branches/pair/request failed:', err);
    res.status(500).json({ error: 'Failed to verify branch pairing QR.' });
  }
});

branchPairingClaimRouter.post('/pair/request-code', pairCodeLimiter, async (req: AuthRequest, res) => {
  const schema = z.object({
    code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit branch pairing code.'),
    deviceKey: z.string().min(4).max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid pairing code.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const codeHash = sha256Hex(`branchcode:${parsed.data.code}`);
    const rows = await db
      .select()
      .from(branchPairingRequests)
      .where(eq(branchPairingRequests.pairingCodeHash, codeHash))
      .orderBy(desc(branchPairingRequests.id))
      .limit(1);
    const pr = rows[0];
    if (!pr) {
      res.status(404).json({ error: 'Invalid or expired 6-digit branch pairing code.' });
      return;
    }
    if (pr.status === 'approved' || pr.usedAt) {
      res.status(410).json({ error: 'This branch pairing code has already been used.' });
      return;
    }
    if (pr.status === 'rejected') {
      res.status(403).json({ error: 'This branch pairing request was rejected.' });
      return;
    }
    if (new Date(pr.expiresAt).getTime() < Date.now() || pr.status === 'expired') {
      await db
        .update(branchPairingRequests)
        .set({ status: 'expired' })
        .where(eq(branchPairingRequests.id, pr.id));
      res.status(410).json({ error: 'This branch pairing code has expired (2-minute limit).' });
      return;
    }
    if (ctx.businessId && ctx.businessId !== pr.businessId) {
      res.status(403).json({
        error: 'This account already belongs to a different business and cannot join another tenant.',
      });
      return;
    }

    const ua = String(req.headers['user-agent'] ?? '').slice(0, 200);
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const meta = parseUserAgentMeta(ua);

    const [updated] = await db
      .update(branchPairingRequests)
      .set({
        status: 'awaiting_approval',
        requestedByUserId: ctx.userId,
        requestedByEmail: ctx.email,
        requestedDeviceKey: (parsed.data.deviceKey ?? '').slice(0, 80),
        requestedOs: meta.os,
        requestedBrowser: meta.browser,
        requestedIp: ip,
      })
      .where(and(eq(branchPairingRequests.id, pr.id), eq(branchPairingRequests.status, 'pending')))
      .returning();

    if (!updated) {
      res.status(409).json({ error: 'This pairing code is already awaiting approval or used.' });
      return;
    }

    await db.insert(notifications).values({
      businessId: pr.businessId,
      title: `Branch Pairing Request: ${pr.branchName}`,
      message: `${ctx.email} entered the 6-digit branch code (${meta.os} · ${meta.browser}). Approve in Branch Management.`,
      category: 'System',
      target: 'branches',
    });
    broadcastToBusiness(pr.businessId, 'branches', 'update', pr.id);
    broadcastToBusiness(pr.businessId, 'notifications', 'create');

    res.json({
      requestId: pr.id,
      status: 'awaiting_approval',
      branchName: pr.branchName,
      expiresAt: pr.expiresAt,
    });
  } catch (err) {
    console.error('POST /api/branches/pair/request-code failed:', err);
    res.status(500).json({ error: 'Failed to verify branch pairing code.' });
  }
});

branchPairingClaimRouter.get('/pair/status/:requestId', async (req: AuthRequest, res) => {
  const id = Number(req.params.requestId);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid pairing request ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const rows = await db
      .select({
        id: branchPairingRequests.id,
        status: branchPairingRequests.status,
        branchName: branchPairingRequests.branchName,
        createdBranchId: branchPairingRequests.createdBranchId,
        requestedByUserId: branchPairingRequests.requestedByUserId,
        expiresAt: branchPairingRequests.expiresAt,
      })
      .from(branchPairingRequests)
      .where(eq(branchPairingRequests.id, id))
      .limit(1);
    const pr = rows[0];
    if (!pr || (pr.requestedByUserId && pr.requestedByUserId !== ctx.userId)) {
      res.status(404).json({ error: 'Pairing request not found.' });
      return;
    }
    res.json({
      requestId: pr.id,
      status: pr.status,
      branchName: pr.branchName,
      createdBranchId: pr.createdBranchId,
      expiresAt: pr.expiresAt,
    });
  } catch (err) {
    console.error('GET /api/branches/pair/status failed:', err);
    res.status(500).json({ error: 'Failed to check pairing status.' });
  }
});

// ─── Authenticated Business-Scoped Branch Management Routes ───────────────────
branchRouter.get('/', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;

    const [allBranches, settRows, devRows, buRows, bSettingsRows, pairingRows] = await Promise.all([
      db.select().from(branches).where(eq(branches.businessId, bizId)).orderBy(branches.isPrimary, branches.id),
      db.select().from(businessSettings).where(eq(businessSettings.businessId, bizId)).limit(1),
      db.select().from(devices).where(eq(devices.businessId, bizId)),
      db.select().from(branchUsers).where(and(eq(branchUsers.businessId, bizId), eq(branchUsers.status, 'Active'))),
      db.select().from(branchSettings).where(eq(branchSettings.businessId, bizId)),
      ctx.isOrgAdmin
        ? db
            .select({
              id: branchPairingRequests.id,
              businessId: branchPairingRequests.businessId,
              branchCode: branchPairingRequests.branchCode,
              branchName: branchPairingRequests.branchName,
              address: branchPairingRequests.address,
              phone: branchPairingRequests.phone,
              location: branchPairingRequests.location,
              gstin: branchPairingRequests.gstin,
              managerName: branchPairingRequests.managerName,
              status: branchPairingRequests.status,
              requestedByEmail: branchPairingRequests.requestedByEmail,
              requestedOs: branchPairingRequests.requestedOs,
              requestedBrowser: branchPairingRequests.requestedBrowser,
              createdBranchId: branchPairingRequests.createdBranchId,
              expiresAt: branchPairingRequests.expiresAt,
              createdAt: branchPairingRequests.createdAt,
            })
            .from(branchPairingRequests)
            .where(
              and(
                eq(branchPairingRequests.businessId, bizId),
                inArray(branchPairingRequests.status, ['pending', 'awaiting_approval'])
              )
            )
            .orderBy(desc(branchPairingRequests.id))
            .limit(20)
        : Promise.resolve([]),
    ]);

    const visibleBranches = ctx.isOrgAdmin
      ? allBranches
      : allBranches.filter((b) => ctx.authorizedBranchIds.includes(b.id));

    const onlineKeys = new Set(getOnlineDeviceKeys(bizId));
    const bSettingMap = new Map(bSettingsRows.map((s) => [s.branchId, s]));
    const activePairing = pairingRows.filter((p) => new Date(p.expiresAt).getTime() > Date.now());

    const enriched = visibleBranches.map((br) => {
      const brDevs = devRows.filter((d) => d.branchId === br.id && !d.isRevoked);
      const onlineCount = brDevs.filter((d) => onlineKeys.has(d.deviceKey)).length;
      const staffCount = buRows.filter((u) => u.branchId === br.id).length;
      const st = bSettingMap.get(br.id);
      return {
        ...br,
        deviceCount: brDevs.length,
        onlineDeviceCount: onlineCount,
        staffCount,
        settings: st
          ? {
              invoicePrefix: st.invoicePrefix,
              receiptFooter: st.receiptFooter,
              upiId: st.upiId,
              lowStockThreshold: st.lowStockThreshold,
              useSharedPricing: st.useSharedPricing,
              printerWidth: st.printerWidth,
            }
          : null,
      };
    });

    const sett = settRows[0];
    res.json({
      branches: enriched,
      totalBranchCount: allBranches.length,
      activeBranchCount: allBranches.filter((b) => b.status === 'Active').length,
      branchLimit: sett?.branchLimit ?? 5,
      sharedDataConfig: sett?.sharedDataConfigJson ?? {
        shareCatalog: true,
        shareCustomers: true,
        shareSuppliers: true,
        sharePricing: true,
        shareSettings: true,
      },
      pairingRequests: activePairing,
      isOrgAdmin: ctx.isOrgAdmin,
    });
  } catch (err) {
    console.error('GET /api/branches failed:', err);
    res.status(500).json({ error: 'Failed to load branches.' });
  }
});

const createBranchSchema = z.object({
  name: z.string().trim().min(2, 'Branch name must be at least 2 characters.').max(120),
  city: z.string().trim().max(80).optional().default(''),
  location: z.string().trim().max(120).optional().default(''),
  address: z.string().trim().max(300).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  managerName: z.string().trim().max(100).optional().default(''),
  managerEmployeeId: z.number().int().positive().nullable().optional(),
  gstin: z.string().trim().max(20).optional().default(''),
  status: z.enum(['Active', 'Inactive']).optional().default('Active'),
});

branchRouter.post('/', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const parsed = createBranchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid branch details.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  const d = parsed.data;

  try {
    const created = await db.transaction(async (tx) => {
      const [sett] = await tx
        .select({ branchLimit: businessSettings.branchLimit, upiId: businessSettings.upiId, lowStockThreshold: businessSettings.lowStockThreshold, printerWidth: businessSettings.printerWidth })
        .from(businessSettings)
        .where(eq(businessSettings.businessId, bizId))
        .limit(1);
      const branchLimit = sett?.branchLimit ?? 5;

      const existingCountRes = await tx
        .select({ cnt: sql<number>`count(*)::int` })
        .from(branches)
        .where(and(eq(branches.businessId, bizId), eq(branches.status, 'Active')));
      const activeCount = existingCountRes[0]?.cnt ?? 0;

      if (d.status === 'Active' && activeCount >= branchLimit) {
        throw new Error(`BRANCH_LIMIT_REACHED:${branchLimit}`);
      }

      const branchCode = await allocateNextBranchCode(tx, bizId);
      const [br] = await tx
        .insert(branches)
        .values({
          businessId: bizId,
          branchCode,
          name: d.name,
          city: d.city,
          location: d.location || d.city,
          address: d.address,
          phone: d.phone,
          managerName: d.managerName,
          managerEmployeeId: d.managerEmployeeId ?? null,
          gstin: d.gstin.toUpperCase(),
          status: d.status,
          isPrimary: false,
        })
        .returning();

      await tx.insert(branchSettings).values({
        businessId: bizId,
        branchId: br.id,
        invoicePrefix: '',
        upiId: sett?.upiId ?? '',
        lowStockThreshold: sett?.lowStockThreshold ?? 10,
        useSharedPricing: true,
        printerWidth: sett?.printerWidth ?? '80mm',
      });

      await tx
        .insert(branchUsers)
        .values({
          businessId: bizId,
          branchId: br.id,
          userId: ctx.userId,
          role: 'Business Owner',
          isDefault: false,
          status: 'Active',
        })
        .onConflictDoNothing();

      await tx.insert(auditLogs).values({
        businessId: bizId,
        userUid: ctx.uid,
        action: 'CREATE',
        entityType: 'branch',
        entityId: String(br.id),
        details: { branchCode, name: br.name, city: br.city },
      });

      return br;
    });

    broadcastToBusiness(bizId, 'branches', 'create', created.id);
    res.status(201).json({ branch: created });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('BRANCH_LIMIT_REACHED:')) {
      const limit = msg.split(':')[1];
      res.status(403).json({
        code: 'BRANCH_LIMIT_REACHED',
        error: `Branch limit reached (${limit} active branches). Contact the platform administrator to increase your branch limit.`,
      });
      return;
    }
    console.error('POST /api/branches failed:', err);
    res.status(500).json({ error: 'Failed to create branch.' });
  }
});

branchRouter.patch('/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid branch ID.' });
    return;
  }
  const schema = z.object({
    name: z.string().trim().min(2).max(120).optional(),
    city: z.string().trim().max(80).optional(),
    location: z.string().trim().max(120).optional(),
    address: z.string().trim().max(300).optional(),
    phone: z.string().trim().max(30).optional(),
    managerName: z.string().trim().max(100).optional(),
    gstin: z.string().trim().max(20).optional(),
    status: z.enum(['Active', 'Inactive']).optional(),
    settings: z
      .object({
        invoicePrefix: z.string().trim().max(30).optional(),
        receiptFooter: z.string().trim().max(300).optional(),
        upiId: z.string().trim().max(80).optional(),
        lowStockThreshold: z.number().int().min(0).max(10000).optional(),
        useSharedPricing: z.boolean().optional(),
        printerWidth: z.enum(['58mm', '80mm', 'A4']).optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid branch update.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;

  if (!ctx.isOrgAdmin && !canAccessBranch(ctx, id)) {
    res.status(403).json({ error: 'Access denied to this branch.' });
    return;
  }
  if (!ctx.isOrgAdmin && parsed.data.status !== undefined) {
    res.status(403).json({ error: 'Only Business Owner or Business Admin can change branch status.' });
    return;
  }

  try {
    const existingRows = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, id), eq(branches.businessId, bizId)))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    if (existing.isPrimary && parsed.data.status === 'Inactive') {
      res.status(400).json({ error: 'Primary branch cannot be deactivated.' });
      return;
    }

    const { settings: bSettings, ...branchPatch } = parsed.data;
    const [updated] = await db
      .update(branches)
      .set({
        ...branchPatch,
        ...(branchPatch.gstin !== undefined ? { gstin: branchPatch.gstin.toUpperCase() } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(branches.id, id), eq(branches.businessId, bizId)))
      .returning();

    if (bSettings) {
      const existingSett = await db
        .select()
        .from(branchSettings)
        .where(and(eq(branchSettings.branchId, id), eq(branchSettings.businessId, bizId)))
        .limit(1);
      if (existingSett[0]) {
        await db
          .update(branchSettings)
          .set({ ...bSettings, updatedAt: new Date() })
          .where(eq(branchSettings.id, existingSett[0].id));
      } else {
        await db.insert(branchSettings).values({
          businessId: bizId,
          branchId: id,
          invoicePrefix: bSettings.invoicePrefix ?? '',
          receiptFooter: bSettings.receiptFooter ?? '',
          upiId: bSettings.upiId ?? '',
          lowStockThreshold: bSettings.lowStockThreshold ?? 10,
          useSharedPricing: bSettings.useSharedPricing ?? true,
          printerWidth: bSettings.printerWidth ?? '80mm',
        });
      }
    }

    broadcastToBusiness(bizId, 'branches', 'update', id);
    res.json({ branch: updated });
  } catch (err) {
    console.error('PATCH /api/branches/:id failed:', err);
    res.status(500).json({ error: 'Failed to update branch.' });
  }
});

// Per-branch feature permission overrides
branchRouter.get('/:id/features', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid branch ID.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    const rows = await db
      .select()
      .from(branchFeaturePermissions)
      .where(and(eq(branchFeaturePermissions.businessId, bizId), eq(branchFeaturePermissions.branchId, id)));
    const map: Record<string, boolean> = {};
    for (const r of rows) map[r.featureKey] = r.enabled;
    res.json({ features: map });
  } catch (err) {
    console.error('GET /api/branches/:id/features failed:', err);
    res.status(500).json({ error: 'Failed to load branch feature settings.' });
  }
});

branchRouter.put('/:id/features', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({ features: z.record(z.string(), z.boolean()) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid feature settings payload.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    const brRows = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, id), eq(branches.businessId, bizId)))
      .limit(1);
    if (!brRows[0]) {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    for (const [featureKey, enabled] of Object.entries(parsed.data.features)) {
      await db
        .insert(branchFeaturePermissions)
        .values({ businessId: bizId, branchId: id, featureKey, enabled, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: [branchFeaturePermissions.branchId, branchFeaturePermissions.featureKey],
          set: { enabled, updatedAt: new Date() },
        });
    }
    broadcastToBusiness(bizId, 'branches', 'update', id);
    res.json({ ok: true });
  } catch (err) {
    console.error('PUT /api/branches/:id/features failed:', err);
    res.status(500).json({ error: 'Failed to save branch feature settings.' });
  }
});

// Branch Users (RBAC Assignment)
branchRouter.get('/:id/users', requireRoles(['Business Owner', 'Business Admin', 'Branch Manager']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid branch ID.' });
    return;
  }
  const ctx = req.authCtx!;
  if (!canAccessBranch(ctx, id)) {
    res.status(403).json({ error: 'Access denied to this branch.' });
    return;
  }
  try {
    const bizId = ctx.businessId!;
    const [assignedRows, bizUsers] = await Promise.all([
      db
        .select()
        .from(branchUsers)
        .where(and(eq(branchUsers.businessId, bizId), eq(branchUsers.branchId, id)))
        .orderBy(branchUsers.id),
      db
        .select({
          id: users.id,
          displayName: users.displayName,
          email: users.email,
          role: users.role,
        })
        .from(users)
        .where(eq(users.businessId, bizId))
        .orderBy(users.id),
    ]);
    const userMap = new Map(bizUsers.map((u) => [u.id, u]));
    res.json({
      assignments: assignedRows.map((a) => ({
        id: a.id,
        branchId: a.branchId,
        userId: a.userId,
        userName: userMap.get(a.userId)?.displayName || 'Staff Member',
        userEmail: userMap.get(a.userId)?.email || '',
        role: a.role,
        isDefault: a.isDefault,
        status: a.status,
        createdAt: a.createdAt,
      })),
      availableUsers: bizUsers,
    });
  } catch (err) {
    console.error('GET /api/branches/:id/users failed:', err);
    res.status(500).json({ error: 'Failed to load branch users.' });
  }
});

branchRouter.post('/:id/users', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    userId: z.number().int().positive(),
    role: z.enum(CANONICAL_ROLES),
    isDefault: z.boolean().optional().default(false),
    status: z.enum(['Active', 'Inactive']).optional().default('Active'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: parsed.error?.issues[0]?.message ?? 'Invalid branch user assignment.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  try {
    const [br, usr] = await Promise.all([
      db.select({ id: branches.id }).from(branches).where(and(eq(branches.id, id), eq(branches.businessId, bizId))).limit(1),
      db.select({ id: users.id }).from(users).where(and(eq(users.id, parsed.data.userId), eq(users.businessId, bizId))).limit(1),
    ]);
    if (!br[0] || !usr[0]) {
      res.status(404).json({ error: 'Branch or user not found in this business.' });
      return;
    }

    const [saved] = await db
      .insert(branchUsers)
      .values({
        businessId: bizId,
        branchId: id,
        userId: parsed.data.userId,
        role: parsed.data.role,
        isDefault: parsed.data.isDefault,
        status: parsed.data.status,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [branchUsers.branchId, branchUsers.userId],
        set: {
          role: parsed.data.role,
          isDefault: parsed.data.isDefault,
          status: parsed.data.status,
          updatedAt: new Date(),
        },
      })
      .returning();

    broadcastToBusiness(bizId, 'branches', 'update', id);
    res.status(201).json({ assignment: saved });
  } catch (err) {
    console.error('POST /api/branches/:id/users failed:', err);
    res.status(500).json({ error: 'Failed to assign user to branch.' });
  }
});

branchRouter.delete('/:id/users/:userId', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const userId = Number(req.params.userId);
  if (!Number.isInteger(id) || !Number.isInteger(userId)) {
    res.status(400).json({ error: 'Invalid branch or user ID.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    await db
      .delete(branchUsers)
      .where(and(eq(branchUsers.businessId, bizId), eq(branchUsers.branchId, id), eq(branchUsers.userId, userId)));
    broadcastToBusiness(bizId, 'branches', 'update', id);
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/branches/:id/users/:userId failed:', err);
    res.status(500).json({ error: 'Failed to remove user from branch.' });
  }
});

// Branch QR / 6-Digit Pairing Creation & Approval
branchRouter.post('/pair/create', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const parsed = createBranchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid branch details.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  const d = parsed.data;

  try {
    const [sett] = await db
      .select({ branchLimit: businessSettings.branchLimit })
      .from(businessSettings)
      .where(eq(businessSettings.businessId, bizId))
      .limit(1);
    const branchLimit = sett?.branchLimit ?? 5;
    const countRes = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(branches)
      .where(and(eq(branches.businessId, bizId), eq(branches.status, 'Active')));
    if ((countRes[0]?.cnt ?? 0) >= branchLimit) {
      res.status(403).json({
        code: 'BRANCH_LIMIT_REACHED',
        error: `Branch limit reached (${branchLimit} active branches). Increase the limit in Super Admin first.`,
      });
      return;
    }

    const nonce = crypto.randomBytes(24).toString('base64url');
    const code = makeSixDigitCode();
    const expiresAt = new Date(Date.now() + BRANCH_PAIRING_TTL_MS);

    const [created] = await db
      .insert(branchPairingRequests)
      .values({
        businessId: bizId,
        branchName: d.name,
        address: d.address,
        phone: d.phone,
        location: d.location || d.city,
        gstin: d.gstin.toUpperCase(),
        managerName: d.managerName,
        pairingTokenHash: 'placeholder',
        pairingCodeHash: sha256Hex(`branchcode:${code}`),
        status: 'pending',
        createdByUserId: ctx.userId,
        expiresAt,
      })
      .returning();

    const qrPayload = formatBranchPairingQr(created.id, nonce);
    await db
      .update(branchPairingRequests)
      .set({ pairingTokenHash: sha256Hex(qrPayload) })
      .where(eq(branchPairingRequests.id, created.id));

    res.status(201).json({
      requestId: created.id,
      branchName: created.branchName,
      pairingQrPayload: qrPayload,
      pairingCode: code,
      expiresAt: expiresAt.toISOString(),
      ttlSeconds: Math.round(BRANCH_PAIRING_TTL_MS / 1000),
    });
  } catch (err) {
    console.error('POST /api/branches/pair/create failed:', err);
    res.status(500).json({ error: 'Failed to create branch pairing QR.' });
  }
});

branchRouter.post('/pair/:id/approve', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid pairing request ID.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;

  try {
    const out = await db.transaction(async (tx) => {
      const prRows = await tx
        .select()
        .from(branchPairingRequests)
        .where(and(eq(branchPairingRequests.id, id), eq(branchPairingRequests.businessId, bizId)))
        .limit(1);
      const pr = prRows[0];
      if (!pr) throw new Error('NOT_FOUND');
      if (pr.status === 'approved' || pr.usedAt) throw new Error('ALREADY_USED');
      if (new Date(pr.expiresAt).getTime() < Date.now()) throw new Error('EXPIRED');
      if (pr.status !== 'awaiting_approval') throw new Error('NOT_SCANNED');

      const [sett] = await tx
        .select({ branchLimit: businessSettings.branchLimit, upiId: businessSettings.upiId, lowStockThreshold: businessSettings.lowStockThreshold, printerWidth: businessSettings.printerWidth })
        .from(businessSettings)
        .where(eq(businessSettings.businessId, bizId))
        .limit(1);
      const branchLimit = sett?.branchLimit ?? 5;
      const countRes = await tx
        .select({ cnt: sql<number>`count(*)::int` })
        .from(branches)
        .where(and(eq(branches.businessId, bizId), eq(branches.status, 'Active')));
      if ((countRes[0]?.cnt ?? 0) >= branchLimit) {
        throw new Error(`BRANCH_LIMIT_REACHED:${branchLimit}`);
      }

      const branchCode = await allocateNextBranchCode(tx, bizId);
      const [br] = await tx
        .insert(branches)
        .values({
          businessId: bizId,
          branchCode,
          name: pr.branchName,
          city: pr.location,
          location: pr.location,
          address: pr.address,
          phone: pr.phone,
          managerName: pr.managerName,
          gstin: pr.gstin,
          status: 'Active',
          isPrimary: false,
        })
        .returning();

      await tx.insert(branchSettings).values({
        businessId: bizId,
        branchId: br.id,
        invoicePrefix: '',
        upiId: sett?.upiId ?? '',
        lowStockThreshold: sett?.lowStockThreshold ?? 10,
        useSharedPricing: true,
        printerWidth: sett?.printerWidth ?? '80mm',
      });

      await tx
        .insert(branchUsers)
        .values({
          businessId: bizId,
          branchId: br.id,
          userId: ctx.userId,
          role: 'Business Owner',
          isDefault: false,
          status: 'Active',
        })
        .onConflictDoNothing();

      if (pr.requestedByUserId) {
        const [reqUser] = await tx
          .select({ id: users.id, businessId: users.businessId, displayName: users.displayName, email: users.email })
          .from(users)
          .where(eq(users.id, pr.requestedByUserId))
          .limit(1);
        if (reqUser && (!reqUser.businessId || reqUser.businessId === bizId)) {
          await tx
            .update(users)
            .set({ businessId: bizId, activeBranchId: br.id, role: reqUser.businessId === bizId ? undefined : 'Branch Manager' })
            .where(eq(users.id, reqUser.id));
          await tx
            .insert(branchUsers)
            .values({
              businessId: bizId,
              branchId: br.id,
              userId: reqUser.id,
              role: 'Branch Manager',
              isDefault: true,
              status: 'Active',
            })
            .onConflictDoNothing();
        }
      }

      if (pr.requestedDeviceKey) {
        const existingDev = await tx
          .select({ id: devices.id })
          .from(devices)
          .where(and(eq(devices.businessId, bizId), eq(devices.deviceKey, pr.requestedDeviceKey)))
          .limit(1);
        if (!existingDev[0]) {
          await tx.insert(devices).values({
            businessId: bizId,
            branchId: br.id,
            deviceKey: pr.requestedDeviceKey,
            name: `${br.name} Terminal`,
            type: 'POS Terminal',
            status: 'Synced',
            syncStatus: 'Synced',
            os: pr.requestedOs,
            browser: pr.requestedBrowser,
            ipAddress: pr.requestedIp,
          });
        } else {
          await tx
            .update(devices)
            .set({ branchId: br.id, isRevoked: false, syncStatus: 'Synced', lastActiveAt: new Date() })
            .where(eq(devices.id, existingDev[0].id));
        }
      }

      await tx
        .update(branchPairingRequests)
        .set({
          status: 'approved',
          branchCode,
          approvedByUserId: ctx.userId,
          createdBranchId: br.id,
          usedAt: new Date(),
        })
        .where(eq(branchPairingRequests.id, pr.id));

      return br;
    });

    broadcastToBusiness(bizId, 'branches', 'create', out.id);
    broadcastToBusiness(bizId, 'devices', 'create');
    res.json({ branch: out });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Pairing request not found.' });
      return;
    }
    if (msg === 'ALREADY_USED') {
      res.status(410).json({ error: 'This pairing request has already been approved and invalidated.' });
      return;
    }
    if (msg === 'EXPIRED') {
      res.status(410).json({ error: 'This pairing request has expired.' });
      return;
    }
    if (msg === 'NOT_SCANNED') {
      res.status(400).json({ error: 'Wait for the branch device to scan the QR or enter the code first.' });
      return;
    }
    if (msg.startsWith('BRANCH_LIMIT_REACHED:')) {
      res.status(403).json({ error: `Branch limit reached (${msg.split(':')[1]}).` });
      return;
    }
    console.error('POST /api/branches/pair/:id/approve failed:', err);
    res.status(500).json({ error: 'Failed to approve branch pairing.' });
  }
});

branchRouter.post('/pair/:id/reject', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid pairing request ID.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    await db
      .update(branchPairingRequests)
      .set({ status: 'rejected', usedAt: new Date() })
      .where(and(eq(branchPairingRequests.id, id), eq(branchPairingRequests.businessId, bizId)));
    broadcastToBusiness(bizId, 'branches', 'update', id);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/branches/pair/:id/reject failed:', err);
    res.status(500).json({ error: 'Failed to reject branch pairing.' });
  }
});

// Shared Data Synchronization Config
branchRouter.put('/shared-config', requireRoles(['Business Owner', 'Business Admin']), async (req: AuthRequest, res) => {
  const schema = z.object({
    shareCatalog: z.boolean(),
    shareCustomers: z.boolean(),
    shareSuppliers: z.boolean(),
    sharePricing: z.boolean(),
    shareSettings: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid shared data configuration.' });
    return;
  }
  try {
    const bizId = req.authCtx!.businessId!;
    await db
      .update(businessSettings)
      .set({ sharedDataConfigJson: parsed.data, updatedAt: new Date() })
      .where(eq(businessSettings.businessId, bizId));
    broadcastToBusiness(bizId, 'settings', 'update');
    res.json({ ok: true, sharedDataConfig: parsed.data });
  } catch (err) {
    console.error('PUT /api/branches/shared-config failed:', err);
    res.status(500).json({ error: 'Failed to save shared data settings.' });
  }
});

// Inter-Branch Stock Transfers
branchRouter.get('/transfers', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const [rows, allBranches, allProds, allUsers] = await Promise.all([
      db
        .select()
        .from(branchStockTransfers)
        .where(eq(branchStockTransfers.businessId, bizId))
        .orderBy(desc(branchStockTransfers.id))
        .limit(100),
      db.select({ id: branches.id, name: branches.name }).from(branches).where(eq(branches.businessId, bizId)),
      db.select({ id: products.id, name: products.name, sku: products.sku }).from(products).where(eq(products.businessId, bizId)),
      db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.businessId, bizId)),
    ]);

    const brMap = new Map(allBranches.map((b) => [b.id, b.name]));
    const prMap = new Map(allProds.map((p) => [p.id, p]));
    const usMap = new Map(allUsers.map((u) => [u.id, u.displayName]));

    const visible = ctx.isOrgAdmin
      ? rows
      : rows.filter(
          (r) => ctx.authorizedBranchIds.includes(r.fromBranchId) || ctx.authorizedBranchIds.includes(r.toBranchId)
        );

    res.json({
      transfers: visible.map((t) => ({
        ...t,
        fromBranchName: brMap.get(t.fromBranchId) ?? 'Unknown',
        toBranchName: brMap.get(t.toBranchId) ?? 'Unknown',
        productName: prMap.get(t.productId)?.name ?? 'Product',
        productSku: prMap.get(t.productId)?.sku ?? '',
        createdByUserName: t.createdByUserId ? usMap.get(t.createdByUserId) ?? '' : '',
      })),
    });
  } catch (err) {
    console.error('GET /api/branches/transfers failed:', err);
    res.status(500).json({ error: 'Failed to load stock transfers.' });
  }
});

branchRouter.post('/transfers', requireRoles(['Business Owner', 'Business Admin', 'Branch Manager', 'Inventory Manager']), async (req: AuthRequest, res) => {
  const schema = z.object({
    fromBranchId: z.number().int().positive(),
    toBranchId: z.number().int().positive(),
    productId: z.number().int().positive(),
    qty: z.number().int().positive().max(100000),
    notes: z.string().trim().max(240).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid stock transfer details.' });
    return;
  }
  const d = parsed.data;
  if (d.fromBranchId === d.toBranchId) {
    res.status(400).json({ error: 'Source and destination branches must be different.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!canAccessBranch(ctx, d.fromBranchId)) {
    res.status(403).json({ error: 'You are not authorized to transfer stock out of the source branch.' });
    return;
  }

  try {
    const empRows = await db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.businessId, bizId), eq(employees.userId, ctx.userId)))
      .limit(1);
    const empId = empRows[0]?.id ?? null;

    const transfer = await db.transaction(async (tx) => {
      const [fromBr, toBr, prod] = await Promise.all([
        tx.select().from(branches).where(and(eq(branches.id, d.fromBranchId), eq(branches.businessId, bizId))).limit(1),
        tx.select().from(branches).where(and(eq(branches.id, d.toBranchId), eq(branches.businessId, bizId))).limit(1),
        tx.select().from(products).where(and(eq(products.id, d.productId), eq(products.businessId, bizId))).limit(1),
      ]);
      if (!fromBr[0] || !toBr[0]) throw new Error('BRANCH_NOT_FOUND');
      if (!prod[0]) throw new Error('PRODUCT_NOT_FOUND');

      // Lock source & destination rows in deterministic ascending branch_id order to prevent deadlocks
      const orderedBranchIds = [d.fromBranchId, d.toBranchId].sort((a, b) => a - b);
      const lockedInvByBranch = new Map<number, { id: number; quantity: number } | undefined>();
      for (const bid of orderedBranchIds) {
        const lockRes = await tx.execute(
          sql`SELECT id, quantity FROM inventory WHERE business_id = ${bizId} AND branch_id = ${bid} AND product_id = ${d.productId} FOR UPDATE`
        );
        lockedInvByBranch.set(bid, lockRes.rows[0] as { id: number; quantity: number } | undefined);
      }

      const srcRow = lockedInvByBranch.get(d.fromBranchId);
      const srcPrev = srcRow ? Number(srcRow.quantity) : 0;
      if (srcPrev < d.qty) {
        throw new Error(`INSUFFICIENT_STOCK:${prod[0].name}:${srcPrev}`);
      }
      const srcNext = srcPrev - d.qty;

      const dstRow = lockedInvByBranch.get(d.toBranchId);
      const dstPrev = dstRow ? Number(dstRow.quantity) : 0;
      const dstNext = dstPrev + d.qty;

      await tx.update(inventory).set({ quantity: srcNext, updatedAt: new Date() }).where(eq(inventory.id, srcRow!.id));
      if (dstRow) {
        await tx.update(inventory).set({ quantity: dstNext, updatedAt: new Date() }).where(eq(inventory.id, dstRow.id));
      } else {
        await tx.insert(inventory).values({
          businessId: bizId,
          branchId: d.toBranchId,
          productId: d.productId,
          quantity: dstNext,
        });
      }

      const transferNumber = `TRF-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
      const [tr] = await tx
        .insert(branchStockTransfers)
        .values({
          businessId: bizId,
          transferNumber,
          fromBranchId: d.fromBranchId,
          toBranchId: d.toBranchId,
          productId: d.productId,
          qty: d.qty,
          notes: d.notes,
          status: 'Completed',
          createdByUserId: ctx.userId,
          approvedByUserId: ctx.userId,
          completedAt: new Date(),
        })
        .returning();

      await tx.insert(stockMovements).values([
        {
          businessId: bizId,
          branchId: d.fromBranchId,
          productId: d.productId,
          employeeId: empId,
          previousQty: srcPrev,
          newQty: srcNext,
          changeQty: -d.qty,
          operationType: 'TRANSFER_OUT',
          referenceType: 'TRANSFER',
          referenceId: transferNumber,
          notes: `Transferred to ${toBr[0].name}${d.notes ? ` · ${d.notes}` : ''}`,
        },
        {
          businessId: bizId,
          branchId: d.toBranchId,
          productId: d.productId,
          employeeId: empId,
          previousQty: dstPrev,
          newQty: dstNext,
          changeQty: d.qty,
          operationType: 'TRANSFER_IN',
          referenceType: 'TRANSFER',
          referenceId: transferNumber,
          notes: `Received from ${fromBr[0].name}${d.notes ? ` · ${d.notes}` : ''}`,
        },
      ]);

      return { ...tr, fromBranchName: fromBr[0].name, toBranchName: toBr[0].name, productName: prod[0].name };
    });

    broadcastToBusiness(bizId, 'inventory', 'update', d.productId, d.fromBranchId);
    broadcastToBusiness(bizId, 'inventory', 'update', d.productId, d.toBranchId);
    broadcastToBusiness(bizId, 'branches', 'update');
    res.status(201).json({ transfer });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'BRANCH_NOT_FOUND') {
      res.status(404).json({ error: 'Source or destination branch not found in this business.' });
      return;
    }
    if (msg === 'PRODUCT_NOT_FOUND') {
      res.status(404).json({ error: 'Product not found in this business.' });
      return;
    }
    if (msg.startsWith('INSUFFICIENT_STOCK:')) {
      const [, name, avail] = msg.split(':');
      res.status(409).json({ error: `Insufficient stock for ${name} in source branch (${avail} available).` });
      return;
    }
    console.error('POST /api/branches/transfers failed:', err);
    res.status(500).json({ error: 'Failed to transfer stock between branches.' });
  }
});

// Consolidated Multi-Branch Report (Org Admins see all; managers see only authorized)
branchRouter.get('/consolidated-report', requireRoles(['Business Owner', 'Business Admin', 'Branch Manager', 'Accountant']), async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const rawBranchQuery = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const branchParam =
      rawBranchQuery && rawBranchQuery.toLowerCase() !== 'all' && Number.isInteger(Number(rawBranchQuery)) && Number(rawBranchQuery) > 0
        ? Number(rawBranchQuery)
        : null;
    const fromDate = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : '';
    const toDate = typeof req.query.to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : '';

    if (branchParam !== null && (!Number.isInteger(branchParam) || !canAccessBranch(ctx, branchParam))) {
      res.status(403).json({ error: 'Not authorized to view this branch report.' });
      return;
    }

    const [allBranches, invRows, payRows, expRows, stockRows, prodRows, devRows, custRows] = await Promise.all([
      db.select().from(branches).where(eq(branches.businessId, bizId)).orderBy(branches.isPrimary, branches.id),
      db.select().from(invoices).where(eq(invoices.businessId, bizId)),
      db.select().from(payments).where(eq(payments.businessId, bizId)),
      db.select().from(expenses).where(eq(expenses.businessId, bizId)),
      db.select().from(inventory).where(eq(inventory.businessId, bizId)),
      db
        .select({
          id: products.id,
          name: products.name,
          sku: products.sku,
          cost: products.cost,
          price: products.price,
          reorderLevel: products.reorderLevel,
        })
        .from(products)
        .where(and(eq(products.businessId, bizId), eq(products.archived, false))),
      db.select().from(devices).where(eq(devices.businessId, bizId)),
      db.select().from(customers).where(eq(customers.businessId, bizId)),
    ]);

    let visibleBranches = ctx.isOrgAdmin
      ? allBranches
      : allBranches.filter((b) => ctx.authorizedBranchIds.includes(b.id));
    if (branchParam !== null) {
      visibleBranches = visibleBranches.filter((b) => b.id === branchParam);
    }

    const inRange = (d: string) => {
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    };

    const onlineKeys = new Set(getOnlineDeviceKeys(bizId));
    const prodMap = new Map(prodRows.map((p) => [p.id, p]));
    const visibleBranchIds = new Set(visibleBranches.map((b) => b.id));

    const rows = visibleBranches.map((br) => {
      const brInvs = invRows.filter((i) => i.branchId === br.id && inRange(i.date));
      const brPays = payRows.filter((p) => p.branchId === br.id && p.type === 'Inflow' && inRange(p.date));
      const brExps = expRows.filter((e) => e.branchId === br.id && inRange(e.date));
      const brStock = stockRows.filter((s) => s.branchId === br.id);
      const brDevs = devRows.filter((d) => d.branchId === br.id && !d.isRevoked);

      const totalSales = Number(brInvs.reduce((s, i) => s + Number(i.total || 0), 0).toFixed(2));
      const cashCollected = Number(brPays.filter((p) => p.mode === 'Cash').reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
      const upiCollected = Number(brPays.filter((p) => p.mode === 'UPI').reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
      const cardCollected = Number(brPays.filter((p) => p.mode === 'Card').reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
      const paidByInv = new Map<number, number>();
      for (const p of brPays) {
        if (p.invoiceId) paidByInv.set(p.invoiceId, (paidByInv.get(p.invoiceId) ?? 0) + Number(p.amount || 0));
      }
      const outstandingAmount = Number(
        brInvs
          .filter((i) => i.status !== 'Paid')
          .reduce((s, i) => s + Math.max(0, Number(i.total || 0) - (paidByInv.get(i.id) ?? 0)), 0)
          .toFixed(2)
      );
      const expensesTotal = Number(brExps.reduce((s, e) => s + Number(e.amount || 0), 0).toFixed(2));
      let stockUnits = 0;
      let stockValue = 0;
      let lowStockCount = 0;
      for (const s of brStock) {
        const p = prodMap.get(s.productId);
        if (!p) continue;
        stockUnits += s.quantity;
        stockValue += s.quantity * Number(p.cost || p.price || 0);
        if (s.quantity <= p.reorderLevel) lowStockCount += 1;
      }

      return {
        branchId: br.id,
        branchCode: br.branchCode || formatBranchCode(formatBusinessCode(bizId), br.id),
        branchName: br.name,
        city: br.city,
        status: br.status,
        invoicesCount: brInvs.length,
        totalSales,
        cashCollected,
        upiCollected,
        cardCollected,
        outstandingAmount,
        expensesTotal,
        lowStockCount,
        stockUnits,
        stockValue: Number(stockValue.toFixed(2)),
        deviceCount: brDevs.length,
        onlineDeviceCount: brDevs.filter((d) => onlineKeys.has(d.deviceKey)).length,
      };
    });

    const totals = rows.reduce(
      (acc, r) => ({
        invoicesCount: acc.invoicesCount + r.invoicesCount,
        totalSales: Number((acc.totalSales + r.totalSales).toFixed(2)),
        cashCollected: Number((acc.cashCollected + r.cashCollected).toFixed(2)),
        upiCollected: Number((acc.upiCollected + r.upiCollected).toFixed(2)),
        cardCollected: Number((acc.cardCollected + r.cardCollected).toFixed(2)),
        outstandingAmount: Number((acc.outstandingAmount + r.outstandingAmount).toFixed(2)),
        expensesTotal: Number((acc.expensesTotal + r.expensesTotal).toFixed(2)),
        stockUnits: acc.stockUnits + r.stockUnits,
        stockValue: Number((acc.stockValue + r.stockValue).toFixed(2)),
        deviceCount: acc.deviceCount + r.deviceCount,
        onlineDeviceCount: acc.onlineDeviceCount + r.onlineDeviceCount,
      }),
      {
        invoicesCount: 0,
        totalSales: 0,
        cashCollected: 0,
        upiCollected: 0,
        cardCollected: 0,
        outstandingAmount: 0,
        expensesTotal: 0,
        stockUnits: 0,
        stockValue: 0,
        deviceCount: 0,
        onlineDeviceCount: 0,
      }
    );

    // Branch-wise Inventory Breakdown
    const branchInventory = prodRows.slice(0, 100).map((p) => {
      const byBranch: Record<number, number> = {};
      let combinedQty = 0;
      for (const s of stockRows) {
        if (s.productId === p.id && visibleBranchIds.has(s.branchId)) {
          byBranch[s.branchId] = s.quantity;
          combinedQty += s.quantity;
        }
      }
      return {
        productId: p.id,
        name: p.name,
        sku: p.sku,
        combinedQty,
        stockValue: Number((combinedQty * Number(p.cost || p.price || 0)).toFixed(2)),
        byBranch,
      };
    });

    // Consolidated Customer Purchase History
    const custMap = new Map(custRows.map((c) => [c.id, c]));
    const custStats = new Map<number, { invoicesCount: number; totalSpent: number; branchIds: Set<number>; lastDate: string }>();
    for (const inv of invRows) {
      if (!inv.customerId || !visibleBranchIds.has(inv.branchId) || !inRange(inv.date)) continue;
      const cur = custStats.get(inv.customerId) ?? { invoicesCount: 0, totalSpent: 0, branchIds: new Set<number>(), lastDate: '' };
      cur.invoicesCount += 1;
      cur.totalSpent = Number((cur.totalSpent + Number(inv.total || 0)).toFixed(2));
      cur.branchIds.add(inv.branchId);
      if (inv.date > cur.lastDate) cur.lastDate = inv.date;
      custStats.set(inv.customerId, cur);
    }
    const branchNameMap = new Map(allBranches.map((b) => [b.id, b.name]));
    const customerHistory = Array.from(custStats.entries())
      .map(([cid, st]) => {
        const c = custMap.get(cid);
        return {
          customerId: cid,
          name: c?.name ?? 'Customer',
          phone: c?.phone ?? '',
          invoicesCount: st.invoicesCount,
          totalSpent: st.totalSpent,
          udhaarBalance: Number(c?.udhaarBalance ?? 0),
          branchesVisited: Array.from(st.branchIds).map((bid) => branchNameMap.get(bid) ?? `Branch ${bid}`),
          lastDate: st.lastDate,
        };
      })
      .sort((a, b) => b.totalSpent - a.totalSpent)
      .slice(0, 50);

    res.json({
      branches: rows,
      totals,
      branchInventory,
      customerHistory,
      filters: { branchId: branchParam ?? 'all', from: fromDate, to: toDate },
      isOrgAdmin: ctx.isOrgAdmin,
    });
  } catch (err) {
    console.error('GET /api/branches/consolidated-report failed:', err);
    res.status(500).json({ error: 'Failed to generate consolidated branch report.' });
  }
});
