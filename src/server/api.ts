import crypto from 'crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  auditLogs,
  branches,
  businesses,
  businessIndustries,
  businessSettings,
  customers,
  devices,
  employees,
  expenses,
  inventory,
  invoiceItems,
  invoices,
  notifications,
  payments,
  paymentTransactions,
  productCategories,
  productBatches,
  productQrCodes,
  productVariantInventory,
  productVariants,
  products,
  menuModifierOptions,
  purchaseItems,
  purchases,
  roles,
  stockMovements,
  suppliers,
  users,
} from '../db/schema.ts';
import { canAccessBranch, requireAuth, requireBusiness, requireRoles, type AuthRequest } from '../middleware/auth.ts';
import { broadcastToBusiness, getConnectedClientCount, getOnlineDeviceKeys } from './realtime.ts';
import { devicePairingClaimRouter, deviceRouter } from './deviceRoutes.ts';
import { branchPairingClaimRouter, branchRouter } from './branchRoutes.ts';
import { publicRouter } from './publicRoutes.ts';
import {
  allocateProductCode,
  allocateProductCodeBatch,
  buildProductQrUrl,
  ensureProductQr,
  formatProductCode,
  makeQrToken,
  parseUserAgentMeta,
  resolvePublicBaseUrl,
} from './qrHelpers.ts';
import { qrRouter } from './qrRoutes.ts';
import { sharingRouter } from './sharingRoutes.ts';
import { migrationRouter } from './migrationRoutes.ts';
import { adminRouter } from './adminRoutes.ts';
import { searchRouter } from './searchRoutes.ts';
import { handleCatalogSearch, industryRouter, seedIndustryDefaults } from './industryRoutes.ts';
import { getBusinessFeatures, requireFeature, seedBusinessFeatures } from './featureService.ts';
import { formatBranchCode, formatBusinessCode, normalizePhoneForUnique } from '../config/features.ts';
import {
  acquireDeleteLock,
  executeSafeProductDeletion,
  releaseDeleteLock,
} from './productDeletion.ts';
import {
  BUSINESS_TYPE_KEYS,
  getBusinessTypeDefinition,
  getDefaultModules,
  normalizeEnabledModules,
  type BusinessTypeKey,
} from '../config/businessConfig.ts';
import {
  getIndustryExcelSchema,
  isFoodServiceType,
  parseAddOnsString,
} from '../config/industrySchemas.ts';

async function getBusinessConfigFlags(bizId: number): Promise<{
  businessType: BusinessTypeKey;
  inventoryEnabled: boolean;
  billingMode: 'stock' | 'billing_only';
  onboardingCompleted: boolean;
  enabledModules: string[];
}> {
  const rows = await db
    .select({
      businessType: businessSettings.businessType,
      inventoryEnabled: businessSettings.inventoryEnabled,
      billingMode: businessSettings.billingMode,
      onboardingCompleted: businessSettings.onboardingCompleted,
      enabledModulesJson: businessSettings.enabledModulesJson,
    })
    .from(businessSettings)
    .where(eq(businessSettings.businessId, bizId))
    .limit(1);
  const s = rows[0];
  const bt = (s?.businessType || 'general_retail') as BusinessTypeKey;
  const inv = s ? Boolean(s.inventoryEnabled) : true;
  return {
    businessType: bt,
    inventoryEnabled: inv,
    billingMode: inv ? 'stock' : 'billing_only',
    onboardingCompleted: s ? Boolean(s.onboardingCompleted) : true,
    enabledModules: normalizeEnabledModules(s?.enabledModulesJson, bt, inv),
  };
}

export const apiRouter = express.Router();

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please slow down.' },
});

apiRouter.use(apiLimiter);

const todayISO = () => new Date().toISOString().slice(0, 10);
const currentTimeLabel = () =>
  new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

async function writeAudit(
  businessId: number,
  userUid: string,
  action: string,
  entityType: string,
  entityId: string | number,
  details?: Record<string, unknown>
) {
  try {
    await db.insert(auditLogs).values({
      businessId,
      userUid,
      action,
      entityType,
      entityId: String(entityId),
      details: details ?? null,
    });
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}

async function getEmployeeForUser(businessId: number, userId: number) {
  const rows = await db
    .select()
    .from(employees)
    .where(and(eq(employees.businessId, businessId), eq(employees.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

// Health check (public, no DB probe on boot)
apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Optional Razorpay server-side webhook verification (disabled gracefully when unconfigured)
apiRouter.post('/webhooks/razorpay', async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    res.status(200).json({
      ok: false,
      disabled: true,
      status: 'not_configured',
      message: 'Optional payment gateway is not configured. Manual payment recording is active.',
    });
    return;
  }
  const signature = req.headers['x-razorpay-signature'];
  if (typeof signature !== 'string') {
    res.status(400).json({ error: 'Missing webhook signature.' });
    return;
  }
  const bodyStr = JSON.stringify(req.body ?? {});
  const expected = crypto.createHmac('sha256', secret).update(bodyStr).digest('hex');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    res.status(401).json({ error: 'Invalid webhook signature.' });
    return;
  }
  try {
    const paymentEntity = req.body?.payload?.payment?.entity;
    const orderId = String(paymentEntity?.order_id ?? '');
    const paymentId = String(paymentEntity?.id ?? '');
    if (orderId) {
      const txRows = await db
        .select()
        .from(paymentTransactions)
        .where(eq(paymentTransactions.gatewayOrderId, orderId))
        .limit(1);
      const tx = txRows[0];
      if (tx) {
        await db
          .update(paymentTransactions)
          .set({ verified: true, gatewayPaymentId: paymentId, webhookPayload: req.body })
          .where(eq(paymentTransactions.id, tx.id));
        await db
          .update(payments)
          .set({ status: 'Verified', reference: paymentId || orderId })
          .where(eq(payments.id, tx.paymentId));
        const payRow = await db.select().from(payments).where(eq(payments.id, tx.paymentId)).limit(1);
        if (payRow[0]?.invoiceId) {
          await db
            .update(invoices)
            .set({ status: 'Paid', paymentVerified: true })
            .where(eq(invoices.id, payRow[0].invoiceId));
        }
        broadcastToBusiness(tx.businessId, 'payments', 'update', tx.paymentId);
        broadcastToBusiness(tx.businessId, 'invoices', 'update');
      }
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Webhook handling failed:', err);
    res.status(500).json({ error: 'Webhook processing error.' });
  }
});

// Public QR product lookup & tokenized invoice PDF routes (no auth required)
apiRouter.use('/public', publicRouter);

// Separate Platform Super Admin Panel API (uses its own scrypt + opaque session auth, NOT business Firebase auth)
apiRouter.use('/admin', adminRouter);

// All routes below require verified Firebase Auth token
apiRouter.use(requireAuth);

// Device & Branch pairing claim & poll (allowed BEFORE business onboarding)
apiRouter.use('/devices', devicePairingClaimRouter);
apiRouter.use('/branches', branchPairingClaimRouter);

// ─── Profile & Onboarding ──────────────────────────────────────────────────────
apiRouter.get('/me', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;

    // Auto-link pending employee invitation or pre-created Super Admin business ONLY when email is verified
    if (!ctx.businessId && ctx.email && ctx.emailVerified) {
      const pendingBizRows = await db
        .select()
        .from(businesses)
        .where(
          and(
            sql`lower(${businesses.email}) = ${ctx.email.toLowerCase()}`,
            sql`${businesses.ownerUid} LIKE 'pending:%'`
          )
        )
        .limit(1);
      const pendingBiz = pendingBizRows[0];

      if (pendingBiz) {
        await db.transaction(async (tx) => {
          const [primaryBranch] = await tx
            .select()
            .from(branches)
            .where(eq(branches.businessId, pendingBiz.id))
            .orderBy(branches.id)
            .limit(1);
          await tx
            .update(businesses)
            .set({
              ownerUid: ctx.uid,
              ownerName: ctx.displayName || pendingBiz.ownerName,
              lastLoginAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(businesses.id, pendingBiz.id));
          await tx
            .update(users)
            .set({
              businessId: pendingBiz.id,
              role: 'Owner',
              activeBranchId: primaryBranch?.id ?? null,
            })
            .where(eq(users.id, ctx.userId));
          await tx
            .update(employees)
            .set({ userId: ctx.userId, inviteStatus: 'Active', status: 'On Duty' })
            .where(
              and(
                eq(employees.businessId, pendingBiz.id),
                sql`lower(${employees.email}) = ${ctx.email.toLowerCase()}`
              )
            );
        });
        ctx.businessId = pendingBiz.id;
        ctx.role = 'Owner';
      } else {
        const inviteRows = await db
          .select()
          .from(employees)
          .where(
            and(
              sql`lower(${employees.email}) = ${ctx.email.toLowerCase()}`,
              eq(employees.inviteStatus, 'Pending')
            )
          )
          .limit(1);
        const invite = inviteRows[0];
        if (invite) {
          await db.transaction(async (tx) => {
            await tx
              .update(employees)
              .set({ userId: ctx.userId, inviteStatus: 'Active', status: 'On Duty' })
              .where(eq(employees.id, invite.id));
            await tx
              .update(users)
              .set({
                businessId: invite.businessId,
                role: invite.role,
                activeBranchId: invite.branchId,
              })
              .where(eq(users.id, ctx.userId));
            await tx.insert(notifications).values({
              businessId: invite.businessId,
              title: `Employee Joined: ${invite.name}`,
              message: `${invite.email} signed in and activated their ${invite.role} account.`,
              category: 'System',
              target: 'employees',
            });
          });
          ctx.businessId = invite.businessId;
          ctx.role = invite.role;
          broadcastToBusiness(invite.businessId, 'employees', 'update', invite.id);
          broadcastToBusiness(invite.businessId, 'notifications', 'create');
        }
      }
    }

    const userRow = (await db.select().from(users).where(eq(users.id, ctx.userId)).limit(1))[0];
    if (!userRow?.businessId) {
      res.json({
        user: {
          uid: ctx.uid,
          email: ctx.email,
          displayName: userRow?.displayName || ctx.displayName,
          phone: userRow?.phone || '',
          emailVerified: ctx.emailVerified,
          authProvider: ctx.authProvider,
          darkMode: userRow?.darkMode ?? false,
          role: 'Owner',
        },
        needsOnboarding: true,
      });
      return;
    }

    const [bizRows, brs, enabledFeatures] = await Promise.all([
      db.select().from(businesses).where(eq(businesses.id, userRow.businessId)).limit(1),
      db
        .select()
        .from(branches)
        .where(eq(branches.businessId, userRow.businessId))
        .orderBy(branches.id),
      getBusinessFeatures(userRow.businessId),
    ]);
    const biz = bizRows[0];

    res.json({
      user: {
        uid: ctx.uid,
        email: userRow.email,
        displayName: userRow.displayName || ctx.displayName,
        phone: userRow.phone || '',
        emailVerified: ctx.emailVerified,
        authProvider: ctx.authProvider,
        businessId: userRow.businessId,
        businessCode: biz?.businessCode || (biz ? formatBusinessCode(biz.id) : ''),
        role: userRow.role,
        activeBranchId: userRow.activeBranchId ?? brs[0]?.id ?? null,
        darkMode: userRow.darkMode,
      },
      business: biz,
      businessStatus: biz?.status ?? 'Active',
      branches: brs,
      enabledFeatures,
      needsOnboarding: false,
    });
  } catch (err) {
    console.error('GET /api/me failed:', err);
    res.status(500).json({ error: 'Failed to load account profile.' });
  }
});

// Sync validated profile fields (fullName, phone) after signup — NEVER accepts role, businessId, or admin flags
const syncProfileSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
    phone: z
      .string()
      .trim()
      .max(30)
      .refine((v) => v === '' || v.replace(/\D/g, '').length >= 10, {
        message: 'Enter a valid phone number with at least 10 digits.',
      })
      .optional()
      .default(''),
  })
  .strict();

apiRouter.post('/auth/sync-profile', async (req: AuthRequest, res) => {
  const parsed = syncProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile details.' });
    return;
  }
  const ctx = req.authCtx!;
  try {
    const [updated] = await db
      .update(users)
      .set({
        displayName: parsed.data.fullName,
        phone: parsed.data.phone,
        emailVerified: ctx.emailVerified,
        authProvider: ctx.authProvider,
        lastLoginAt: new Date(),
      })
      .where(eq(users.id, ctx.userId))
      .returning();

    res.json({
      user: {
        uid: ctx.uid,
        email: updated.email,
        displayName: updated.displayName,
        phone: updated.phone,
        emailVerified: ctx.emailVerified,
        authProvider: ctx.authProvider,
        role: updated.role,
        activeBranchId: updated.activeBranchId,
        darkMode: updated.darkMode,
      },
    });
  } catch (err) {
    console.error('POST /api/auth/sync-profile failed:', err);
    res.status(500).json({ error: 'Failed to save user profile.' });
  }
});

const registerBusinessSchema = z.object({
  businessName: z.string().trim().min(2, 'Business name must be at least 2 characters.').max(120),
  ownerName: z.string().trim().min(2, 'Owner name must be at least 2 characters.').max(100),
  branchName: z.string().trim().min(2).max(100).optional(),
  city: z.string().trim().max(80).optional(),
  gstin: z.string().trim().max(20).optional(),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(300).optional(),
  upiId: z.string().trim().max(80).optional(),
  industryKeys: z.array(z.string().min(1).max(40)).max(6).optional(),
  customIndustry: z.string().trim().max(80).optional(),
});

apiRouter.post('/business/register', async (req: AuthRequest, res) => {
  const parsed = registerBusinessSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid business details.' });
    return;
  }
  const ctx = req.authCtx!;

  // Require email verification for password-based registrations before provisioning a tenant
  if (ctx.authProvider === 'password' && !ctx.emailVerified) {
    res.status(403).json({
      code: 'EMAIL_NOT_VERIFIED',
      error: 'Please verify your email address before creating your business workspace.',
    });
    return;
  }

  try {
    const data = parsed.data;
    const ownerPhone = (data.phone ?? ctx.phone ?? '').trim();

    const result = await db.transaction(async (tx) => {
      // Idempotency guard 1: user is already linked to a business
      const [currentUser] = await tx
        .select()
        .from(users)
        .where(eq(users.id, ctx.userId))
        .limit(1);
      if (currentUser?.businessId) {
        const [existingBiz] = await tx
          .select()
          .from(businesses)
          .where(eq(businesses.id, currentUser.businessId))
          .limit(1);
        if (existingBiz) {
          const [existingBranch] = await tx
            .select()
            .from(branches)
            .where(eq(branches.businessId, existingBiz.id))
            .orderBy(branches.id)
            .limit(1);
          return { biz: existingBiz, branch: existingBranch, alreadyExisted: true };
        }
      }

      // Idempotency guard 2: a business already exists for this Firebase owner UID
      const [bizByOwner] = await tx
        .select()
        .from(businesses)
        .where(eq(businesses.ownerUid, ctx.uid))
        .limit(1);
      if (bizByOwner) {
        const [existingBranch] = await tx
          .select()
          .from(branches)
          .where(eq(branches.businessId, bizByOwner.id))
          .orderBy(branches.id)
          .limit(1);
        await tx
          .update(users)
          .set({
            businessId: bizByOwner.id,
            role: 'Owner',
            displayName: data.ownerName,
            phone: ownerPhone || currentUser?.phone || '',
            activeBranchId: existingBranch?.id ?? null,
          })
          .where(eq(users.id, ctx.userId));
        return { biz: bizByOwner, branch: existingBranch, alreadyExisted: true };
      }

      const [biz] = await tx
        .insert(businesses)
        .values({
          name: data.businessName,
          ownerUid: ctx.uid,
          ownerName: data.ownerName,
          gstin: (data.gstin ?? '').toUpperCase(),
          phone: ownerPhone,
          email: ctx.email.toLowerCase(),
          address: data.address ?? '',
          city: data.city ?? '',
          status: 'Active',
        })
        .returning();

      const bizCode = formatBusinessCode(biz.id);
      const [updatedBiz] = await tx
        .update(businesses)
        .set({ businessCode: bizCode })
        .where(eq(businesses.id, biz.id))
        .returning();

      const [branch] = await tx
        .insert(branches)
        .values({
          businessId: biz.id,
          branchCode: formatBranchCode(bizCode, 1),
          name: data.branchName ?? data.businessName,
          city: data.city ?? '',
          location: data.city ?? '',
          address: data.address ?? '',
          phone: ownerPhone,
          managerName: data.ownerName,
          gstin: (data.gstin ?? '').toUpperCase(),
          status: 'Active',
          isPrimary: true,
        })
        .returning();

      await tx.insert(businessSettings).values({
        businessId: biz.id,
        invoicePrefix: `INV-${new Date().getFullYear()}-`,
        nextInvoiceSeq: 1,
        defaultGstRate: 5,
        printerWidth: '80mm',
        upiId: data.upiId ?? '',
        // New self-registered businesses must complete the onboarding wizard on first login.
        onboardingCompleted: false,
        businessType: 'general_retail',
        inventoryEnabled: true,
        billingMode: 'stock',
        selectedTemplate: 'general_retail',
      });

      const defaultRoles = [
        { name: 'Owner', description: 'Full business control and financial visibility' },
        { name: 'Store Manager', description: 'Inventory, billing, customers, staff operations' },
        { name: 'Cashier', description: 'POS billing and customer lookup only' },
        { name: 'Inventory Clerk', description: 'Products, stock movements, and purchase orders' },
        { name: 'Accountant', description: 'Invoices, payments, expenses, GST reports' },
      ];
      await tx.insert(roles).values(defaultRoles.map((r) => ({ ...r, businessId: biz.id })));

      await tx.insert(employees).values({
        businessId: biz.id,
        userId: ctx.userId,
        branchId: branch.id,
        employeeCode: 'EMP-001',
        name: data.ownerName,
        email: ctx.email.toLowerCase(),
        phone: ownerPhone,
        role: 'Owner',
        shift: 'Full Day',
        status: 'On Duty',
        salary: 0,
        inviteStatus: 'Active',
        permissionsJson: ['*'],
      });

      // Security: Always assign Business Owner role server-side — never trust frontend input
      await tx
        .update(users)
        .set({
          businessId: biz.id,
          role: 'Owner',
          displayName: data.ownerName,
          phone: ownerPhone || currentUser?.phone || '',
          activeBranchId: branch.id,
        })
        .where(eq(users.id, ctx.userId));

      await tx.insert(notifications).values({
        businessId: biz.id,
        title: 'Business workspace ready',
        message: `${biz.name} (${bizCode}) is created with an isolated production database. Add your first product or import Excel inventory to start billing.`,
        category: 'System',
        target: 'inventory',
      });

      return { biz: updatedBiz, branch, alreadyExisted: false };
    });

    if (!result.alreadyExisted) {
      await seedBusinessFeatures(result.biz.id);
      await seedIndustryDefaults(
        result.biz.id,
        data.industryKeys && data.industryKeys.length > 0 ? data.industryKeys : ['general_retail'],
        data.customIndustry ?? ''
      );
      await writeAudit(result.biz.id, ctx.uid, 'CREATE', 'business', result.biz.id, {
        name: result.biz.name,
        businessCode: result.biz.businessCode,
      });
    }

    res.status(result.alreadyExisted ? 200 : 201).json({
      business: result.biz,
      branch: result.branch,
      alreadyExisted: result.alreadyExisted,
    });
  } catch (err: unknown) {
    // Extra concurrency safety for unique owner_uid violation (PG code 23505)
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === '23505') {
      const [existingBiz] = await db
        .select()
        .from(businesses)
        .where(eq(businesses.ownerUid, ctx.uid))
        .limit(1);
      if (existingBiz) {
        const [existingBranch] = await db
          .select()
          .from(branches)
          .where(eq(branches.businessId, existingBiz.id))
          .orderBy(branches.id)
          .limit(1);
        res.status(200).json({ business: existingBiz, branch: existingBranch, alreadyExisted: true });
        return;
      }
    }
    console.error('Business registration failed:', err);
    res.status(500).json({ error: 'Failed to create business workspace.' });
  }
});

// All routes below require an active business & non-revoked device
apiRouter.use(requireBusiness);

// Mount modular feature routers (server-side feature enforcement!)
apiRouter.use('/search', searchRouter);
apiRouter.use('/industry', industryRouter);
apiRouter.get('/catalog/search', handleCatalogSearch);
apiRouter.use('/qr', requireFeature('product_qr_management'), qrRouter);
apiRouter.use('/devices', requireFeature('device_management'), deviceRouter);
apiRouter.use('/branches', branchRouter);
apiRouter.use('/sharing', requireFeature('whatsapp_sharing', 'telegram_integration', 'sms_notifications'), sharingRouter);
apiRouter.use('/migrate', migrationRouter);

// Preferences (branch & theme)
apiRouter.patch('/preferences', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const schema = z.object({
      darkMode: z.boolean().optional(),
      activeBranchId: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid preferences payload.' });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (typeof parsed.data.darkMode === 'boolean') updates.darkMode = parsed.data.darkMode;
    if (typeof parsed.data.activeBranchId === 'number') {
      const br = await db
        .select()
        .from(branches)
        .where(
          and(eq(branches.id, parsed.data.activeBranchId), eq(branches.businessId, ctx.businessId!))
        )
        .limit(1);
      if (!br[0]) {
        res.status(404).json({ error: 'Branch not found.' });
        return;
      }
      if (!canAccessBranch(ctx, br[0].id)) {
        res.status(403).json({ error: 'You do not have access to this branch.' });
        return;
      }
      updates.activeBranchId = br[0].id;
    }

    if (Object.keys(updates).length > 0) {
      await db.update(users).set(updates).where(eq(users.id, ctx.userId));
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('PATCH /api/preferences failed:', err);
    res.status(500).json({ error: 'Failed to save preferences.' });
  }
});

// Bootstrap entire authenticated business workspace (NO dummy data!)
apiRouter.get('/bootstrap', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;

    const [
      bizRows,
      settingsRows,
      branchRows,
      prodRows,
      invRows,
      custRows,
      supRows,
      invoiceRows,
      poRows,
      payRows,
      expRows,
      empRows,
      devRows,
      notifRows,
      movementRows,
      auditRows,
      qrRows,
    ] = await Promise.all([
      db.select().from(businesses).where(eq(businesses.id, bizId)).limit(1),
      db.select().from(businessSettings).where(eq(businessSettings.businessId, bizId)).limit(1),
      db.select().from(branches).where(eq(branches.businessId, bizId)).orderBy(branches.id),
      db
        .select()
        .from(products)
        .where(and(eq(products.businessId, bizId), eq(products.archived, false)))
        .orderBy(desc(products.id)),
      db.select().from(inventory).where(eq(inventory.businessId, bizId)),
      db.select().from(customers).where(eq(customers.businessId, bizId)).orderBy(desc(customers.id)),
      db.select().from(suppliers).where(eq(suppliers.businessId, bizId)).orderBy(desc(suppliers.id)),
      db.select().from(invoices).where(eq(invoices.businessId, bizId)).orderBy(desc(invoices.id)).limit(300),
      db.select().from(purchases).where(eq(purchases.businessId, bizId)).orderBy(desc(purchases.id)).limit(200),
      db.select().from(payments).where(eq(payments.businessId, bizId)).orderBy(desc(payments.id)).limit(300),
      db.select().from(expenses).where(eq(expenses.businessId, bizId)).orderBy(desc(expenses.id)).limit(300),
      db.select().from(employees).where(eq(employees.businessId, bizId)).orderBy(employees.id),
      db.select().from(devices).where(eq(devices.businessId, bizId)).orderBy(desc(devices.lastSyncedAt)),
      db.select().from(notifications).where(eq(notifications.businessId, bizId)).orderBy(desc(notifications.id)).limit(100),
      db.select().from(stockMovements).where(eq(stockMovements.businessId, bizId)).orderBy(desc(stockMovements.id)).limit(200),
      db.select().from(auditLogs).where(eq(auditLogs.businessId, bizId)).orderBy(desc(auditLogs.id)).limit(100),
      db.select().from(productQrCodes).where(eq(productQrCodes.businessId, bizId)),
    ]);

    const rawBranchParam = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
    const wantsConsolidated = rawBranchParam.toLowerCase() === 'all';
    const consolidatedMode = wantsConsolidated && ctx.isOrgAdmin;
    const requestedBranchId =
      rawBranchParam && !wantsConsolidated && Number.isInteger(Number(rawBranchParam)) && Number(rawBranchParam) > 0
        ? Number(rawBranchParam)
        : null;

    if (requestedBranchId && !canAccessBranch(ctx, requestedBranchId)) {
      res.status(403).json({ error: 'You do not have permission to access this branch.' });
      return;
    }

    const visibleBranchRows = ctx.isOrgAdmin
      ? branchRows
      : branchRows.filter((b) => ctx.authorizedBranchIds.includes(b.id));

    const userSavedBranchId =
      ctx.activeBranchId && visibleBranchRows.some((b) => b.id === ctx.activeBranchId)
        ? ctx.activeBranchId
        : null;

    const activeBranchId =
      requestedBranchId && visibleBranchRows.some((b) => b.id === requestedBranchId)
        ? requestedBranchId
        : userSavedBranchId ?? visibleBranchRows[0]?.id ?? branchRows[0]?.id ?? 0;

    // Scope operational records strictly: active branch only unless authorized consolidated mode
    const allowedSet = new Set(ctx.isOrgAdmin ? branchRows.map((b) => b.id) : ctx.authorizedBranchIds);
    const branchNameById = new Map(branchRows.map((b) => [b.id, b.name]));
    const scopedInvoiceRows = consolidatedMode
      ? invoiceRows.filter((i) => allowedSet.has(i.branchId))
      : invoiceRows.filter((i) => allowedSet.has(i.branchId) && i.branchId === activeBranchId);
    const scopedPoRows = consolidatedMode
      ? poRows.filter((p) => allowedSet.has(p.branchId))
      : poRows.filter((p) => allowedSet.has(p.branchId) && p.branchId === activeBranchId);
    const scopedPayRows = consolidatedMode
      ? payRows.filter((p) => (!p.branchId && ctx.isOrgAdmin) || (p.branchId !== null && allowedSet.has(p.branchId)))
      : payRows.filter((p) => (!p.branchId && ctx.isOrgAdmin) || (p.branchId !== null && allowedSet.has(p.branchId) && p.branchId === activeBranchId));
    const scopedExpRows = consolidatedMode
      ? expRows.filter((e) => (!e.branchId && ctx.isOrgAdmin) || (e.branchId !== null && allowedSet.has(e.branchId)))
      : expRows.filter((e) => (!e.branchId && ctx.isOrgAdmin) || (e.branchId !== null && allowedSet.has(e.branchId) && e.branchId === activeBranchId));
    const scopedDevRows = ctx.isOrgAdmin
      ? devRows
      : devRows.filter((d) => !d.branchId || allowedSet.has(d.branchId));
    const scopedMovementRows = consolidatedMode
      ? movementRows.filter((m) => allowedSet.has(m.branchId))
      : movementRows.filter((m) => allowedSet.has(m.branchId) && m.branchId === activeBranchId);

    // Fetch invoice items for the loaded invoices
    const invoiceIds = scopedInvoiceRows.map((i) => i.id);
    const itemsRows =
      invoiceIds.length > 0
        ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invoiceIds))
        : [];
    const itemsByInv = new Map<number, typeof itemsRows>();
    for (const it of itemsRows) {
      const list = itemsByInv.get(it.invoiceId) ?? [];
      list.push(it);
      itemsByInv.set(it.invoiceId, list);
    }

    // Fetch purchase items for POs
    const poIds = scopedPoRows.map((p) => p.id);
    const poItemsRows =
      poIds.length > 0
        ? await db.select().from(purchaseItems).where(inArray(purchaseItems.purchaseId, poIds))
        : [];
    const poItemsById = new Map<number, typeof poItemsRows>();
    for (const it of poItemsRows) {
      const list = poItemsById.get(it.purchaseId) ?? [];
      list.push(it);
      poItemsById.set(it.purchaseId, list);
    }

    // Compute per-product stock (summed in consolidated mode, branch-specific otherwise) + authorized branch breakdown
    const stockMap = new Map<number, number>();
    const branchQtyByProd = new Map<number, Map<number, number>>();
    for (const iv of invRows) {
      if (!allowedSet.has(iv.branchId)) continue;
      let bm = branchQtyByProd.get(iv.productId);
      if (!bm) {
        bm = new Map<number, number>();
        branchQtyByProd.set(iv.productId, bm);
      }
      bm.set(iv.branchId, iv.quantity);
      if (consolidatedMode) {
        stockMap.set(iv.productId, (stockMap.get(iv.productId) ?? 0) + iv.quantity);
      } else if (iv.branchId === activeBranchId) {
        stockMap.set(iv.productId, iv.quantity);
      }
    }

    const todayStr = todayISO();
    const todayInvIds = new Set(scopedInvoiceRows.filter((i) => i.date === todayStr).map((i) => i.id));
    const soldMap = new Map<number, { qty: number; rev: number }>();
    for (const it of itemsRows) {
      if (it.productId && todayInvIds.has(it.invoiceId)) {
        const prev = soldMap.get(it.productId) ?? { qty: 0, rev: 0 };
        prev.qty += it.qty;
        prev.rev += it.lineTotal;
        soldMap.set(it.productId, prev);
      }
    }

    const biz = bizRows[0];
    const sett = settingsRows[0];
    const qrByProductId = new Map(qrRows.map((q) => [q.productId, q]));
    const onlineKeys = new Set(getOnlineDeviceKeys(bizId));

    res.json({
      activeBranchId,
      consolidatedMode,
      isOrgAdmin: ctx.isOrgAdmin,
      authorizedBranchIds: ctx.authorizedBranchIds,
      branchLimit: sett?.branchLimit ?? 5,
      sharedDataConfig: sett?.sharedDataConfigJson ?? {
        shareCatalog: true,
        shareCustomers: true,
        shareSuppliers: true,
        sharePricing: true,
        shareSettings: true,
      },
      connectedClients: getConnectedClientCount(bizId),
      branches: visibleBranchRows.map((b) => ({
        id: b.id,
        branchCode: b.branchCode || formatBranchCode(biz?.businessCode || formatBusinessCode(bizId), b.id),
        name: b.name,
        city: b.city,
        location: b.location || b.city,
        address: b.address,
        phone: b.phone || '',
        managerName: b.managerName || '',
        gstin: b.gstin,
        status: b.status || 'Active',
        isPrimary: b.isPrimary,
        deviceCount: devRows.filter((d) => d.branchId === b.id && !d.isRevoked).length,
        onlineDeviceCount: devRows.filter((d) => d.branchId === b.id && !d.isRevoked && onlineKeys.has(d.deviceKey)).length,
      })),
      products: prodRows.map((p) => {
        const s = soldMap.get(p.id) ?? { qty: 0, rev: 0 };
        const qr = qrByProductId.get(p.id) ?? null;
        return {
          id: p.id,
          sku: p.sku,
          productCode: p.productCode || qr?.productCode || '',
          barcode: p.barcode || '',
          imageUrl: p.imageUrl || '',
          hsnCode: p.hsnCode,
          name: p.name,
          category: p.category,
          price: p.price,
          mrp: p.mrp || 0,
          cost: p.cost,
          gstRate: p.gstRate,
          stock: stockMap.get(p.id) ?? 0,
          branchStocks: visibleBranchRows.map((br) => ({
            branchId: br.id,
            branchName: br.name,
            quantity: branchQtyByProd.get(p.id)?.get(br.id) ?? 0,
          })),
          reorderLevel: p.reorderLevel,
          unit: p.unit,
          brand: p.brand || '',
          material: p.material || '',
          color: p.color || '',
          size: p.size || '',
          weightLabel: p.weightLabel || '',
          description: p.description || '',
          seoTitle: p.seoTitle || '',
          seoDescription: p.seoDescription || '',
          tagsJson: p.tagsJson || [],
          industryKey: p.industryKey || 'general_retail',
          attributesJson: p.attributesJson || {},
          wholesaleSlabsJson: p.wholesaleSlabsJson || [],
          gender: p.gender || '',
          fabric: p.fabric || '',
          pattern: p.pattern || '',
          collection: p.collection || '',
          season: p.season || '',
          style: p.style || '',
          modelNumber: p.modelNumber || '',
          serialNumber: p.serialNumber || '',
          warrantyPeriod: p.warrantyPeriod || '',
          imei: p.imei || '',
          dimensions: p.dimensions || '',
          grade: p.grade || '',
          manufacturer: p.manufacturer || '',
          purchaseUnit: p.purchaseUnit || '',
          sellingUnit: p.sellingUnit || '',
          cartonQty: p.cartonQty || 0,
          boxQty: p.boxQty || 0,
          moq: p.moq || 1,
          wholesalePrice: p.wholesalePrice || 0,
          hasVariants: Boolean(p.hasVariants),
          trackBatches: Boolean(p.trackBatches),
          isMenuItem: Boolean(p.isMenuItem),
          soldToday: s.qty,
          revenueToday: s.rev,
          qr,
        };
      }),
      customers: custRows,
      suppliers: supRows,
      invoices: scopedInvoiceRows.map((inv) => {
        const linkedPays = scopedPayRows.filter((p) => p.invoiceId === inv.id && p.type === 'Inflow');
        const paidFromTx = Number(linkedPays.reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
        const amountPaid =
          inv.status === 'Paid'
            ? Math.max(paidFromTx, inv.total)
            : paidFromTx;
        const balanceDue = Math.max(0, Number((inv.total - amountPaid).toFixed(2)));
        const custPhone = inv.customerId
          ? custRows.find((c) => c.id === inv.customerId)?.phone ?? ''
          : '';
        return {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          branchId: inv.branchId,
          branchName: branchNameById.get(inv.branchId) || 'Main Store',
          customerId: inv.customerId,
          customerName: inv.customerName,
          customerPhone: custPhone,
          date: inv.date,
          time: inv.time,
          mode: inv.mode,
          status: inv.status,
          paymentVerified: inv.paymentVerified,
          subtotal: inv.subtotal,
          gstAmount: inv.gstAmount,
          taxType: inv.taxType || 'INTRA',
          cgstAmount: inv.cgstAmount || 0,
          sgstAmount: inv.sgstAmount || 0,
          igstAmount: inv.igstAmount || 0,
          roundOff: inv.roundOff || 0,
          discountAmount: inv.discountAmount,
          packingCost: inv.packingCost || 0,
          additionalCost: inv.additionalCost || 0,
          deliveryCost: inv.deliveryCost || 0,
          totalAdditionalCharges: inv.totalAdditionalCharges || 0,
          amountPaid,
          balanceDue,
          paymentTransactions: linkedPays.map((p) => ({
            id: p.id,
            mode: p.mode,
            amount: p.amount,
            date: p.date,
            status: p.status,
          })),
          splitPayments: inv.splitPaymentsJson || [],
          total: inv.total,
          orderType: inv.orderType || 'Retail',
          tableNumber: inv.tableNumber || '',
          notes: inv.notes,
          items: (itemsByInv.get(inv.id) ?? []).map((it) => ({
            productId: it.productId ?? 0,
            productCode: it.productCode || '',
            name: it.name,
            sku: it.sku,
            hsnCode: it.hsnCode,
            unit: it.unit || '',
            weightQty: it.weightQty ?? 1,
            qty: it.qty,
            mrp: it.mrp || 0,
            price: it.price,
            costPrice: it.costPrice,
            gstRate: it.gstRate,
            discountPct: it.discountPct,
            taxableValue: it.taxableValue,
            gstAmount: it.gstAmount,
            lineTotal: it.lineTotal,
            variantId: it.variantId ?? null,
            variantLabel: it.variantLabel || '',
            batchNumber: it.batchNumber || '',
            modifiersJson: it.modifiersJson || [],
          })),
        };
      }),
      purchases: scopedPoRows.map((po) => ({
        ...po,
        items: poItemsById.get(po.id) ?? [],
      })),
      payments: scopedPayRows.map((p) => ({
        ...p,
        branchName: p.branchId ? branchNameById.get(p.branchId) || '' : '',
      })),
      expenses: scopedExpRows.map((e) => ({
        ...e,
        branchName: e.branchId ? branchNameById.get(e.branchId) || '' : '',
      })),
      employees: empRows,
      devices: scopedDevRows.map((d) => ({
        ...d,
        online: !d.isRevoked && onlineKeys.has(d.deviceKey),
        status: d.isRevoked ? 'Revoked' : onlineKeys.has(d.deviceKey) ? 'Online' : 'Offline',
      })),
      notifications: notifRows,
      stockMovements: scopedMovementRows.map((m) => ({
        ...m,
        branchName: branchNameById.get(m.branchId) || '',
      })),
      auditLogs: ctx.role === 'Owner' || ctx.role === 'Store Manager' ? auditRows : [],
      settings: {
        businessName: biz?.name ?? '',
        ownerName: empRows.find((e) => e.role === 'Owner')?.name ?? ctx.displayName,
        gstin: biz?.gstin ?? '',
        phone: biz?.phone ?? '',
        email: biz?.email ?? ctx.email,
        address: biz?.address ?? '',
        invoicePrefix: sett?.invoicePrefix ?? 'INV-2026-',
        nextInvoiceSeq: sett?.nextInvoiceSeq ?? 1,
        nextProductSeq: sett?.nextProductSeq ?? 1,
        defaultGstRate: sett?.defaultGstRate ?? 5,
        printerWidth: sett?.printerWidth ?? '80mm',
        upiId: sett?.upiId ?? '',
        lowStockThreshold: sett?.lowStockThreshold ?? 10,
        deviceLimit: sett?.deviceLimit ?? 10,
        invoiceTerms: sett?.invoiceTerms ?? '',
        businessLogoUrl: sett?.businessLogoUrl ?? '',
        allowOversell: Boolean(sett?.allowOversell),
        businessType: sett?.businessType ?? 'general_retail',
        inventoryEnabled: sett ? Boolean(sett.inventoryEnabled) : true,
        billingMode: sett && !sett.inventoryEnabled ? 'billing_only' : 'stock',
        onboardingCompleted: sett ? Boolean(sett.onboardingCompleted) : true,
        selectedTemplate: sett?.selectedTemplate ?? sett?.businessType ?? 'general_retail',
        enabledModules: normalizeEnabledModules(
          sett?.enabledModulesJson,
          (sett?.businessType ?? 'general_retail') as BusinessTypeKey,
          sett ? Boolean(sett.inventoryEnabled) : true
        ),
        posShortcuts: sett?.posShortcutsJson ?? {
          focusSearch: 'F2',
          openScanner: 'F3',
          focusCustomerName: 'F4',
          focusCustomerPhone: 'F5',
          openPayment: 'F8',
          generateBill: 'Ctrl+Enter',
          closeModal: 'Escape',
        },
        sharePermissions: sett?.sharePermissionsJson,
      },
      businessStatus: bizRows[0]?.status ?? 'Active',
      businessCode: bizRows[0]?.businessCode || formatBusinessCode(bizId),
      enabledFeatures: await getBusinessFeatures(bizId),
    });
  } catch (err) {
    console.error('GET /api/bootstrap failed:', err);
    res.status(500).json({ error: 'Failed to load business data.' });
  }
});

// ─── Products & Inventory ──────────────────────────────────────────────────────
apiRouter.get('/products/next-pid', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const [sett] = await db
      .select({ nextProductSeq: businessSettings.nextProductSeq })
      .from(businessSettings)
      .where(eq(businessSettings.businessId, bizId))
      .limit(1);
    const maxRes = await db.execute(
      sql`SELECT COALESCE(MAX(NULLIF(regexp_replace(product_code, '[^0-9]', '', 'g'), '')::bigint), 0) AS max_seq
          FROM products
          WHERE business_id = ${bizId}
            AND (product_code LIKE 'PID-%' OR product_code LIKE 'P-%')`
    );
    const maxExisting = Number((maxRes.rows[0] as { max_seq?: string | number } | undefined)?.max_seq ?? 0);
    const rawSeq = Math.max(1, Number(sett?.nextProductSeq ?? 1));
    const nextProductSeq = Number.isFinite(maxExisting) && maxExisting >= rawSeq ? maxExisting + 1 : rawSeq;
    res.json({ nextProductSeq, nextPid: formatProductCode(nextProductSeq) });
  } catch (err) {
    console.error('GET /api/products/next-pid failed:', err);
    res.status(500).json({ error: 'Failed to read next PID.' });
  }
});

const productSchema = z.object({
  sku: z.string().max(60).optional().default(''),
  barcode: z.string().max(80).optional(),
  imageUrl: z.string().max(100000).optional(),
  hsnCode: z.string().max(20).optional(),
  name: z.string().min(1).max(160),
  category: z.string().min(1).max(80).default('General'),
  price: z.number().min(0),
  mrp: z.number().min(0).optional(),
  cost: z.number().min(0).default(0),
  gstRate: z.number().min(0).max(28).default(5),
  stock: z.number().int().min(0).default(0),
  reorderLevel: z.number().int().min(0).default(10),
  unit: z.string().min(1).max(30).default('Unit'),
  brand: z.string().max(80).optional(),
  material: z.string().max(80).optional(),
  color: z.string().max(50).optional(),
  size: z.string().max(50).optional(),
  weightLabel: z.string().max(50).optional(),
  description: z.string().max(4000).optional(),
  branchId: z.number().int().positive(),
});

apiRouter.post('/products', requireFeature('product_management'), requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid product data.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  const d = parsed.data;
  if (!canAccessBranch(ctx, d.branchId)) {
    res.status(403).json({ error: 'You are not authorized to add stock to this branch.' });
    return;
  }
  const skuUpper = (d.sku ?? '').trim().toUpperCase();
  const baseUrl = resolvePublicBaseUrl(req);

  try {
    const emp = await getEmployeeForUser(bizId, ctx.userId);
    const bizCfg = await getBusinessConfigFlags(bizId);
    const created = await db.transaction(async (tx) => {
      await tx
        .insert(productCategories)
        .values({ businessId: bizId, name: d.category.trim() })
        .onConflictDoNothing();

      const productCode = await allocateProductCode(tx, bizId);
      const isMenuDefault = isFoodServiceType(bizCfg.businessType);

      const [prod] = await tx
        .insert(products)
        .values({
          businessId: bizId,
          sku: skuUpper,
          productCode,
          barcode: (d.barcode ?? '').trim(),
          imageUrl: (d.imageUrl ?? '').trim(),
          hsnCode: (d.hsnCode ?? '').trim(),
          name: d.name.trim(),
          category: d.category.trim(),
          price: d.price,
          mrp: d.mrp ?? d.price,
          cost: d.cost,
          gstRate: d.gstRate,
          reorderLevel: d.reorderLevel,
          unit: d.unit.trim(),
          brand: (d.brand ?? '').trim(),
          material: (d.material ?? '').trim(),
          color: (d.color ?? '').trim(),
          size: (d.size ?? '').trim(),
          weightLabel: (d.weightLabel ?? '').trim(),
          description: (d.description ?? '').trim(),
          industryKey:
            typeof req.body?.industryKey === 'string' && req.body.industryKey.trim()
              ? req.body.industryKey.trim()
              : bizCfg.businessType,
          isMenuItem:
            typeof req.body?.isMenuItem === 'boolean' ? req.body.isMenuItem : isMenuDefault,
          attributesJson:
            req.body?.attributesJson && typeof req.body.attributesJson === 'object' ? req.body.attributesJson : {},
          wholesaleSlabsJson: Array.isArray(req.body?.wholesaleSlabsJson) ? req.body.wholesaleSlabsJson : [],
          gender: typeof req.body?.gender === 'string' ? req.body.gender.trim() : '',
          fabric: typeof req.body?.fabric === 'string' ? req.body.fabric.trim() : '',
          pattern: typeof req.body?.pattern === 'string' ? req.body.pattern.trim() : '',
          collection: typeof req.body?.collection === 'string' ? req.body.collection.trim() : '',
          season: typeof req.body?.season === 'string' ? req.body.season.trim() : '',
          style: typeof req.body?.style === 'string' ? req.body.style.trim() : '',
          modelNumber: typeof req.body?.modelNumber === 'string' ? req.body.modelNumber.trim() : '',
          serialNumber: typeof req.body?.serialNumber === 'string' ? req.body.serialNumber.trim() : '',
          warrantyPeriod: typeof req.body?.warrantyPeriod === 'string' ? req.body.warrantyPeriod.trim() : '',
          imei: typeof req.body?.imei === 'string' ? req.body.imei.trim() : '',
          dimensions: typeof req.body?.dimensions === 'string' ? req.body.dimensions.trim() : '',
          grade: typeof req.body?.grade === 'string' ? req.body.grade.trim() : '',
          manufacturer: typeof req.body?.manufacturer === 'string' ? req.body.manufacturer.trim() : '',
          purchaseUnit: typeof req.body?.purchaseUnit === 'string' ? req.body.purchaseUnit.trim() : '',
          sellingUnit: typeof req.body?.sellingUnit === 'string' ? req.body.sellingUnit.trim() : '',
          cartonQty: Number.isFinite(Number(req.body?.cartonQty)) ? Math.max(0, Math.round(Number(req.body.cartonQty))) : 0,
          boxQty: Number.isFinite(Number(req.body?.boxQty)) ? Math.max(0, Math.round(Number(req.body.boxQty))) : 0,
          moq: Number.isFinite(Number(req.body?.moq)) ? Math.max(1, Math.round(Number(req.body.moq))) : 1,
          wholesalePrice: Number.isFinite(Number(req.body?.wholesalePrice)) ? Math.max(0, Number(req.body.wholesalePrice)) : 0,
        })
        .returning();

      const { qr } = await ensureProductQr(tx, bizId, prod, baseUrl);

      // Create explicit branch-specific inventory rows (active branch gets opening stock; other branches start at 0)
      const allBizBranches = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.businessId, bizId));
      const invSeedValues = (allBizBranches.length > 0 ? allBizBranches : [{ id: d.branchId }]).map((b) => ({
        businessId: bizId,
        branchId: b.id,
        productId: prod.id,
        quantity: b.id === d.branchId ? (bizCfg.inventoryEnabled ? d.stock : 0) : 0,
      }));
      await tx.insert(inventory).values(invSeedValues).onConflictDoNothing();

      if (bizCfg.inventoryEnabled && d.stock > 0) {
        await tx.insert(stockMovements).values({
          businessId: bizId,
          branchId: d.branchId,
          productId: prod.id,
          employeeId: emp?.id ?? null,
          previousQty: 0,
          newQty: d.stock,
          changeQty: d.stock,
          operationType: 'OPENING',
          referenceType: 'MANUAL',
          referenceId: prod.productCode || prod.sku,
          notes: 'Initial opening stock',
        });
      }

      return { prod, qr };
    });

    await writeAudit(bizId, ctx.uid, 'CREATE', 'product', created.prod.id, {
      sku: created.prod.sku,
      productCode: created.prod.productCode,
      name: created.prod.name,
    });
    broadcastToBusiness(bizId, 'products', 'create', created.prod.id, d.branchId);
    res.status(201).json({
      product: { ...created.prod, stock: d.stock, soldToday: 0, revenueToday: 0, qr: created.qr },
    });
  } catch (err: unknown) {
    const code = (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505') {
      res.status(409).json({
        error: skuUpper
          ? `A product with SKU "${skuUpper}" already exists.`
          : 'A duplicate product identifier conflict occurred. Please retry.',
      });
      return;
    }
    console.error('POST /api/products failed:', err);
    res.status(500).json({ error: 'Failed to create product.' });
  }
});

apiRouter.patch('/products/:id', requireFeature('product_management'), requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    sku: z.string().max(60).optional(),
    name: z.string().min(1).max(160).optional(),
    barcode: z.string().max(80).optional(),
    imageUrl: z.string().max(100000).optional(),
    hsnCode: z.string().max(20).optional(),
    category: z.string().max(80).optional(),
    price: z.number().min(0).optional(),
    mrp: z.number().min(0).optional(),
    cost: z.number().min(0).optional(),
    gstRate: z.number().min(0).max(28).optional(),
    reorderLevel: z.number().int().min(0).optional(),
    unit: z.string().max(30).optional(),
    brand: z.string().max(80).optional(),
    material: z.string().max(80).optional(),
    color: z.string().max(50).optional(),
    size: z.string().max(50).optional(),
    weightLabel: z.string().max(50).optional(),
    description: z.string().max(4000).optional(),
    industryKey: z.string().max(40).optional(),
    attributesJson: z.record(z.string(), z.unknown()).optional(),
    wholesaleSlabsJson: z.array(z.object({ minQty: z.number().min(1), maxQty: z.number().nullable().optional(), price: z.number().min(0) })).optional(),
    gender: z.string().max(40).optional(),
    fabric: z.string().max(60).optional(),
    pattern: z.string().max(60).optional(),
    collection: z.string().max(80).optional(),
    season: z.string().max(40).optional(),
    style: z.string().max(60).optional(),
    modelNumber: z.string().max(80).optional(),
    serialNumber: z.string().max(80).optional(),
    warrantyPeriod: z.string().max(60).optional(),
    imei: z.string().max(80).optional(),
    dimensions: z.string().max(100).optional(),
    grade: z.string().max(60).optional(),
    manufacturer: z.string().max(100).optional(),
    purchaseUnit: z.string().max(30).optional(),
    sellingUnit: z.string().max(30).optional(),
    cartonQty: z.number().int().min(0).optional(),
    boxQty: z.number().int().min(0).optional(),
    moq: z.number().int().min(1).optional(),
    wholesalePrice: z.number().min(0).optional(),
    hasVariants: z.boolean().optional(),
    trackBatches: z.boolean().optional(),
    isMenuItem: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid product update.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const patchData = {
      ...parsed.data,
      ...(parsed.data.sku !== undefined ? { sku: parsed.data.sku.trim().toUpperCase() } : {}),
      updatedAt: new Date(),
    };
    const [updated] = await db
      .update(products)
      .set(patchData)
      .where(and(eq(products.id, id), eq(products.businessId, ctx.businessId!)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    broadcastToBusiness(ctx.businessId!, 'products', 'update', id);
    await writeAudit(ctx.businessId!, ctx.uid, 'UPDATE', 'product', id, parsed.data as Record<string, unknown>);
    res.json({ product: updated });
  } catch (err: unknown) {
    const code = (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505') {
      res.status(409).json({ error: `A product with SKU "${(parsed.data.sku ?? '').trim().toUpperCase()}" already exists.` });
      return;
    }
    console.error('PATCH /api/products/:id failed:', err);
    res.status(500).json({ error: 'Failed to update product.' });
  }
});

apiRouter.post('/products/bulk-delete', requireFeature('product_management'), requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const schema = z.object({
    productIds: z.array(z.number().int().positive()).min(1).max(5000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Provide valid product IDs to delete.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!acquireDeleteLock(bizId)) {
    res.status(409).json({ error: 'Another product deletion is already in progress. Please wait.' });
    return;
  }

  try {
    const summary = await executeSafeProductDeletion({
      businessId: bizId,
      userUid: ctx.uid,
      userRole: ctx.role,
      productIds: parsed.data.productIds,
      deletionType: 'BULK_DELETE',
    });
    broadcastToBusiness(bizId, 'products', 'bulk');
    res.json(summary);
  } catch (err) {
    console.error('POST /api/products/bulk-delete failed:', err);
    res.status(500).json({ error: 'Bulk product deletion failed.' });
  } finally {
    releaseDeleteLock(bizId);
  }
});

apiRouter.post('/products/delete-all', requireFeature('product_management'), requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const schema = z.object({
    confirmation: z.literal('DELETE ALL PRODUCTS', {
      error: 'Please type DELETE ALL PRODUCTS exactly to confirm.',
    }),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Confirmation text does not match.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!acquireDeleteLock(bizId)) {
    res.status(409).json({ error: 'Another product deletion is already in progress. Please wait.' });
    return;
  }

  try {
    const allActiveRows = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.businessId, bizId), eq(products.archived, false)));

    const summary = await executeSafeProductDeletion({
      businessId: bizId,
      userUid: ctx.uid,
      userRole: ctx.role,
      productIds: allActiveRows.map((r) => r.id),
      deletionType: 'DELETE_ALL',
    });
    broadcastToBusiness(bizId, 'products', 'bulk');
    res.json(summary);
  } catch (err) {
    console.error('POST /api/products/delete-all failed:', err);
    res.status(500).json({ error: 'Failed to delete all products.' });
  } finally {
    releaseDeleteLock(bizId);
  }
});

apiRouter.delete('/products/:id', requireFeature('product_management'), requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!acquireDeleteLock(bizId)) {
    res.status(409).json({ error: 'Another product deletion is already in progress. Please wait.' });
    return;
  }
  try {
    const summary = await executeSafeProductDeletion({
      businessId: bizId,
      userUid: ctx.uid,
      userRole: ctx.role,
      productIds: [id],
      deletionType: 'SINGLE',
    });
    if (summary.permanentlyDeleted === 0 && summary.archived === 0 && summary.alreadyArchived === 0) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    broadcastToBusiness(bizId, 'products', 'delete', id);
    res.json(summary);
  } catch (err) {
    console.error('DELETE /api/products/:id failed:', err);
    res.status(500).json({ error: 'Failed to delete product.' });
  } finally {
    releaseDeleteLock(bizId);
  }
});

apiRouter.post('/products/:id/stock', requireFeature('inventory_management'), requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const productId = Number(req.params.id);
  const schema = z.object({
    branchId: z.number().int().positive(),
    delta: z.number().int().refine((v) => v !== 0, 'Quantity change must be non-zero'),
    reason: z.string().max(160).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(productId)) {
    res.status(400).json({ error: 'Invalid stock adjustment request.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!canAccessBranch(ctx, parsed.data.branchId)) {
    res.status(403).json({ error: 'You are not authorized to adjust stock for this branch.' });
    return;
  }

  try {
    const cfg = await getBusinessConfigFlags(bizId);
    if (!cfg.inventoryEnabled) {
      res.status(403).json({
        error: 'Inventory tracking is disabled (Billing Only mode). Enable stock tracking in Settings → Business Configuration to adjust stock.',
      });
      return;
    }
    const emp = await getEmployeeForUser(bizId, ctx.userId);
    const out = await db.transaction(async (tx) => {
      const prodRows = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, productId), eq(products.businessId, bizId)))
        .limit(1);
      const prod = prodRows[0];
      if (!prod) {
        throw new Error('NOT_FOUND');
      }

      const invRows = await tx.execute(
        sql`SELECT id, quantity FROM inventory WHERE branch_id = ${parsed.data.branchId} AND product_id = ${productId} FOR UPDATE`
      );
      const row = invRows.rows[0] as { id: number; quantity: number } | undefined;
      const prevQty = row ? Number(row.quantity) : 0;
      const nextQty = prevQty + parsed.data.delta;
      if (nextQty < 0) {
        throw new Error('INSUFFICIENT_STOCK');
      }

      if (row) {
        await tx
          .update(inventory)
          .set({ quantity: nextQty, updatedAt: new Date() })
          .where(eq(inventory.id, row.id));
      } else {
        await tx.insert(inventory).values({
          businessId: bizId,
          branchId: parsed.data.branchId,
          productId,
          quantity: nextQty,
        });
      }

      await tx.insert(stockMovements).values({
        businessId: bizId,
        branchId: parsed.data.branchId,
        productId,
        employeeId: emp?.id ?? null,
        previousQty: prevQty,
        newQty: nextQty,
        changeQty: parsed.data.delta,
        operationType: 'ADJUSTMENT',
        referenceType: 'MANUAL',
        referenceId: prod.productCode || prod.sku,
        notes: parsed.data.reason?.trim() || 'Manual stock adjustment',
      });

      if (nextQty === 0) {
        await tx.insert(notifications).values({
          businessId: bizId,
          title: `Out of Stock: ${prod.name}`,
          message: `${prod.productCode || prod.sku} reached 0 units after stock adjustment.`,
          category: 'Stock',
          target: 'inventory',
        });
      } else if (nextQty <= prod.reorderLevel && prevQty > prod.reorderLevel) {
        await tx.insert(notifications).values({
          businessId: bizId,
          title: `Low Stock: ${prod.name}`,
          message: `${nextQty} ${prod.unit}(s) remaining (reorder level ${prod.reorderLevel}).`,
          category: 'Stock',
          target: 'inventory',
        });
      }

      return { prevQty, nextQty };
    });

    broadcastToBusiness(bizId, 'inventory', 'update', productId, parsed.data.branchId);
    broadcastToBusiness(bizId, 'notifications', 'create');
    await writeAudit(bizId, ctx.uid, 'STOCK_ADJUST', 'product', productId, {
      delta: parsed.data.delta,
      newQty: out.nextQty,
    });
    res.json({ quantity: out.nextQty, previousQuantity: out.prevQty });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    if (msg === 'INSUFFICIENT_STOCK') {
      res.status(409).json({ error: 'Stock cannot go below zero.' });
      return;
    }
    console.error('POST /api/products/:id/stock failed:', err);
    res.status(500).json({ error: 'Failed to update stock.' });
  }
});

// Bulk Excel / CSV Product Import (PID-primary, SKU optional, supports up to 5,000 rows)
apiRouter.post('/products/import', requireFeature('product_management'), requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const schema = z.object({
    branchId: z.number().int().positive(),
    updateExisting: z.boolean().default(false),
    rows: z
      .array(
        z.object({
          productCode: z.string().max(40).optional(),
          sku: z.string().max(60).optional().default(''),
          barcode: z.string().max(80).optional(),
          hsnCode: z.string().max(20).optional(),
          name: z.string().min(1).max(160),
          category: z.string().max(80).optional(),
          price: z.number().min(0),
          mrp: z.number().min(0).optional(),
          cost: z.number().min(0).optional(),
          gstRate: z.number().min(0).max(28).optional(),
          stock: z.number().int().min(0).optional(),
          reorderLevel: z.number().int().min(0).optional(),
          unit: z.string().max(30).optional(),
          description: z.string().max(4000).optional(),
          color: z.string().max(80).optional(),
          size: z.string().max(80).optional(),
          brand: z.string().max(80).optional(),
          fabric: z.string().max(80).optional(),
          extraAttributes: z.record(z.string(), z.unknown()).optional(),
        })
      )
      .min(1)
      .max(5000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid import rows.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  const { branchId, updateExisting, rows } = parsed.data;
  if (!canAccessBranch(ctx, branchId)) {
    res.status(403).json({ error: 'You are not authorized to import stock into this branch.' });
    return;
  }
  const emp = await getEmployeeForUser(bizId, ctx.userId);
  const bizCfg = await getBusinessConfigFlags(bizId);
  const industrySchema = getIndustryExcelSchema(bizCfg.businessType);
  const disallowedFields = new Set(industrySchema.disallowedAutoFields ?? []);
  const isFoodBiz = isFoodServiceType(bizCfg.businessType);

  let imported = 0;
  let updated = 0;
  let skipped = 0;
  let conflicts = 0;
  let qrGenerated = 0;
  let qrPreserved = 0;
  const generatedPids: string[] = [];
  const errors: string[] = [];
  const baseUrl = resolvePublicBaseUrl(req);

  try {
    await db.transaction(async (tx) => {
      // Load existing business products once for fast, isolated matching
      const existingRows = await tx
        .select()
        .from(products)
        .where(eq(products.businessId, bizId));
      const existingQrRows = await tx
        .select({ productId: productQrCodes.productId })
        .from(productQrCodes)
        .where(eq(productQrCodes.businessId, bizId));
      const existingInvRows = await tx
        .select()
        .from(inventory)
        .where(and(eq(inventory.businessId, bizId), eq(inventory.branchId, branchId)));

      const byPid = new Map<string, typeof existingRows[number]>();
      const bySku = new Map<string, typeof existingRows[number]>();
      for (const p of existingRows) {
        if (p.productCode) byPid.set(p.productCode.toUpperCase(), p);
        if (p.sku) bySku.set(p.sku.toUpperCase(), p);
      }
      const hasQrSet = new Set(existingQrRows.map((q) => q.productId));
      const invByProdId = new Map(existingInvRows.map((iv) => [iv.productId, iv]));

      const categoriesToAdd = new Set<string>();
      const toCreate: Array<{ row: typeof rows[number]; sku: string; cat: string }> = [];
      const toUpdate: Array<{ row: typeof rows[number]; existing: typeof existingRows[number]; sku: string }> = [];

      const seenPidInBatch = new Set<string>();
      const seenSkuInBatch = new Set<string>();

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const reqPid = (r.productCode ?? '').trim().toUpperCase();
        const sku = (r.sku ?? '').trim().toUpperCase();
        const nameKey = r.name.trim().toLowerCase();
        if (!nameKey) {
          errors.push(`Row ${i + 2}: Missing product name`);
          skipped++;
          continue;
        }

        // Strict PID conflict guard inside the same import file
        if (reqPid && seenPidInBatch.has(reqPid)) {
          errors.push(`Row ${i + 2} (${r.name}): PID conflict — duplicate PID "${reqPid}" inside file`);
          conflicts++;
          skipped++;
          continue;
        }
        if (reqPid) seenPidInBatch.add(reqPid);

        // Match strictly by PID or non-empty SKU — NEVER by product name alone
        const matchedByPid = reqPid ? byPid.get(reqPid) : undefined;
        const matchedBySku = sku ? bySku.get(sku) : undefined;

        if (matchedByPid) {
          const existingSku = (matchedByPid.sku ?? '').trim().toUpperCase();
          const existingAttrs = (matchedByPid.attributesJson ?? {}) as Record<string, unknown>;
          const existingDesign = String(existingAttrs.designNo ?? '').trim().toLowerCase();
          const incomingDesign = String(r.extraAttributes?.designNo ?? '').trim().toLowerCase();

          let conflictReason: string | null = null;
          if (matchedBySku && matchedBySku.id !== matchedByPid.id) {
            conflictReason = `SKU "${sku}" already belongs to "${matchedBySku.name}" (${matchedBySku.productCode})`;
          } else if (sku && existingSku && existingSku !== sku) {
            conflictReason = `PID "${reqPid}" belongs to "${matchedByPid.name}" with SKU "${existingSku}", not "${sku}"`;
          } else if (!sku && matchedByPid.name.trim().toLowerCase() !== nameKey) {
            conflictReason = `PID "${reqPid}" already belongs to existing product "${matchedByPid.name}"`;
          } else if (!sku && incomingDesign && existingDesign && incomingDesign !== existingDesign) {
            conflictReason = `PID "${reqPid}" already belongs to "${matchedByPid.name}" (Design "${existingDesign}")`;
          }

          if (conflictReason) {
            errors.push(`Row ${i + 2} (${r.name}): PID conflict — ${conflictReason}`);
            conflicts++;
            skipped++;
            continue;
          }

          if (!updateExisting) {
            skipped++;
            continue;
          }
          toUpdate.push({ row: r, existing: matchedByPid, sku });
        } else if (matchedBySku) {
          if (reqPid && matchedBySku.productCode && matchedBySku.productCode.toUpperCase() !== reqPid) {
            errors.push(
              `Row ${i + 2} (${r.name}): PID conflict — SKU "${sku}" belongs to "${matchedBySku.name}" (${matchedBySku.productCode}), cannot assign PID "${reqPid}"`
            );
            conflicts++;
            skipped++;
            continue;
          }
          if (!updateExisting) {
            skipped++;
            continue;
          }
          toUpdate.push({ row: r, existing: matchedBySku, sku });
        } else {
          // Always allow repeated product names — only guard duplicate non-empty SKU within batch
          if (sku && seenSkuInBatch.has(sku)) {
            errors.push(`Row ${i + 2} (${r.name}): Duplicate SKU "${sku}" in file — skipped`);
            skipped++;
            continue;
          }
          if (sku) seenSkuInBatch.add(sku);
          const cat = (r.category ?? 'General').trim() || 'General';
          categoriesToAdd.add(cat);
          toCreate.push({ row: r, sku, cat });
        }
      }

      // 1. Insert any new categories
      if (categoriesToAdd.size > 0) {
        await tx
          .insert(productCategories)
          .values(Array.from(categoriesToAdd).map((name) => ({ businessId: bizId, name })))
          .onConflictDoNothing();
      }

      // 2. Apply updates (NEVER changing an existing product's PID!)
      for (const { row: r, existing, sku } of toUpdate) {
        const mergedAttrs =
          r.extraAttributes && Object.keys(r.extraAttributes).length > 0
            ? { ...(existing.attributesJson ?? {}), ...r.extraAttributes }
            : existing.attributesJson;
        await tx
          .update(products)
          .set({
            name: r.name.trim(),
            ...(sku && !bySku.has(sku) ? { sku } : {}),
            barcode: r.barcode !== undefined ? r.barcode.trim() : existing.barcode,
            hsnCode: (r.hsnCode ?? existing.hsnCode).trim(),
            category: (r.category ?? existing.category).trim(),
            price: r.price,
            mrp: r.mrp ?? existing.mrp,
            cost: r.cost ?? existing.cost,
            gstRate: r.gstRate ?? existing.gstRate,
            reorderLevel: r.reorderLevel ?? existing.reorderLevel,
            unit: (r.unit ?? existing.unit).trim(),
            description: r.description !== undefined ? r.description.trim() : existing.description,
            color: !disallowedFields.has('color') && r.color !== undefined ? r.color.trim() : existing.color,
            size: !disallowedFields.has('size') && r.size !== undefined ? r.size.trim() : existing.size,
            brand: !disallowedFields.has('brand') && r.brand !== undefined ? r.brand.trim() : existing.brand,
            fabric: !disallowedFields.has('fabric') && r.fabric !== undefined ? r.fabric.trim() : existing.fabric,
            industryKey: bizCfg.businessType,
            isMenuItem: isFoodBiz ? true : existing.isMenuItem,
            attributesJson: mergedAttrs,
            archived: false,
            updatedAt: new Date(),
          })
          .where(eq(products.id, existing.id));

        if (bizCfg.inventoryEnabled && typeof r.stock === 'number') {
          const cur = invByProdId.get(existing.id);
          const prevQty = cur?.quantity ?? 0;
          if (cur) {
            await tx
              .update(inventory)
              .set({ quantity: r.stock, updatedAt: new Date() })
              .where(eq(inventory.id, cur.id));
          } else {
            await tx.insert(inventory).values({
              businessId: bizId,
              branchId,
              productId: existing.id,
              quantity: r.stock,
            });
          }
          if (r.stock !== prevQty) {
            await tx.insert(stockMovements).values({
              businessId: bizId,
              branchId,
              productId: existing.id,
              employeeId: emp?.id ?? null,
              previousQty: prevQty,
              newQty: r.stock,
              changeQty: r.stock - prevQty,
              operationType: 'IMPORT',
              referenceType: 'IMPORT',
              referenceId: existing.productCode || existing.sku,
              notes: 'Excel/CSV inventory update',
            });
          }
        }
        if (hasQrSet.has(existing.id)) {
          qrPreserved++;
        } else {
          const ens = await ensureProductQr(tx, bizId, existing, baseUrl);
          if (ens.created) qrGenerated++;
          else qrPreserved++;
        }
        updated++;
      }

      // 3. Allocate unique PIDs atomically in ONE row lock and bulk-insert new products + QR + stock + ledger
      if (toCreate.length > 0) {
        const allocatedPids = await allocateProductCodeBatch(tx, bizId, toCreate.length);
        const CHUNK = 200;
        for (let start = 0; start < toCreate.length; start += CHUNK) {
          const slice = toCreate.slice(start, start + CHUNK);
          const prodValues = slice.map((entry, idx) => {
            const pid = allocatedPids[start + idx];
            if (generatedPids.length < 20) generatedPids.push(pid);
            return {
              businessId: bizId,
              sku: entry.sku,
              productCode: pid,
              barcode: (entry.row.barcode ?? '').trim(),
              hsnCode: (entry.row.hsnCode ?? '').trim(),
              name: entry.row.name.trim(),
              category: entry.cat,
              price: entry.row.price,
              mrp: entry.row.mrp ?? entry.row.price,
              cost: entry.row.cost ?? 0,
              gstRate: entry.row.gstRate ?? 5,
              reorderLevel: entry.row.reorderLevel ?? 10,
              unit: (entry.row.unit ?? (isFoodBiz ? 'Plate' : 'pcs')).trim() || 'pcs',
              description: (entry.row.description ?? '').trim(),
              color: disallowedFields.has('color') ? '' : (entry.row.color ?? '').trim(),
              size: disallowedFields.has('size') ? '' : (entry.row.size ?? '').trim(),
              brand: disallowedFields.has('brand') ? '' : (entry.row.brand ?? '').trim(),
              fabric: disallowedFields.has('fabric') ? '' : (entry.row.fabric ?? '').trim(),
              industryKey: bizCfg.businessType,
              isMenuItem: isFoodBiz,
              attributesJson: entry.row.extraAttributes ?? {},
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

          if (bizCfg.inventoryEnabled) {
            const allBizBranches = await tx
              .select({ id: branches.id })
              .from(branches)
              .where(eq(branches.businessId, bizId));
            const targetBranches = allBizBranches.length > 0 ? allBizBranches : [{ id: branchId }];
            const invValues: Array<{ businessId: number; branchId: number; productId: number; quantity: number }> = [];
            for (let idx = 0; idx < insertedProds.length; idx++) {
              const p = insertedProds[idx];
              const openingQty = slice[idx].row.stock ?? 0;
              for (const b of targetBranches) {
                invValues.push({
                  businessId: bizId,
                  branchId: b.id,
                  productId: p.id,
                  quantity: b.id === branchId ? openingQty : 0,
                });
              }
            }
            await tx.insert(inventory).values(invValues).onConflictDoNothing();

            const moveValues = insertedProds
              .map((p, idx) => ({ p, qty: slice[idx].row.stock ?? 0 }))
              .filter(({ qty }) => qty > 0)
              .map(({ p, qty }) => ({
                businessId: bizId,
                branchId,
                productId: p.id,
                employeeId: emp?.id ?? null,
                previousQty: 0,
                newQty: qty,
                changeQty: qty,
                operationType: 'IMPORT',
                referenceType: 'IMPORT',
                referenceId: p.productCode,
                notes: 'Excel/CSV inventory import',
              }));
            if (moveValues.length > 0) {
              await tx.insert(stockMovements).values(moveValues);
            }
          }
          imported += insertedProds.length;
        }
      }
    });

    await writeAudit(bizId, ctx.uid, 'IMPORT', 'product', 'bulk', { imported, updated, skipped, conflicts, qrGenerated, qrPreserved });
    broadcastToBusiness(bizId, 'products', 'bulk', undefined, branchId);
    res.json({ imported, updated, skipped, conflicts, qrGenerated, qrPreserved, generatedPids, errors: errors.slice(0, 50) });
  } catch (err) {
    console.error('POST /api/products/import failed:', err);
    res.status(500).json({ error: 'Bulk import failed.' });
  }
});

// ─── Transactional Billing / POS ──────────────────────────────────────────────
const normalizePhoneDigits = (raw: string) => raw.replace(/\D/g, '');

const splitPartSchema = z.object({
  mode: z.enum(['Cash', 'UPI', 'Card', 'Online', 'Credit']),
  amount: z.number().positive(),
  reference: z.string().max(120).optional(),
});

const createInvoiceSchema = z.object({
  branchId: z.number().int().positive(),
  customerId: z.number().int().positive().nullable().optional(),
  customerName: z.string().max(120).optional(),
  customerPhone: z.string().max(30).optional(),
  mode: z.enum(['UPI', 'Cash', 'Card', 'Online', 'Split Payment', 'Credit', 'Udhaar', 'Bank']),
  taxType: z.enum(['INTRA', 'INTER']).default('INTRA'),
  discountAmount: z.number().min(0).default(0),
  packingCost: z.number().min(0).max(1000000).default(0),
  additionalCost: z.number().min(0).max(1000000).default(0),
  deliveryCost: z.number().min(0).max(1000000).default(0),
  reference: z.string().max(120).optional(),
  notes: z.string().max(300).optional(),
  orderType: z.enum(['Retail', 'Dine-in', 'Takeaway', 'Delivery', 'Wholesale']).optional(),
  tableNumber: z.string().max(30).optional(),
  clientRequestId: z.string().min(4).max(120),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  splitPayments: z.array(splitPartSchema).optional(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        variantId: z.number().int().positive().nullable().optional(),
        batchNumber: z.string().max(60).optional(),
        modifierOptionIds: z.array(z.number().int().positive()).optional(),
        customAddOns: z
          .array(
            z.object({
              name: z.string().min(1).max(80),
              price: z.number().min(0).optional(),
            })
          )
          .max(30)
          .optional(),
        qty: z.number().int().positive(),
        weightQty: z.number().positive().optional(),
        discountPct: z.number().min(0).max(100).default(0),
      })
    )
    .min(1),
});

apiRouter.post('/invoices', requireFeature('pos_billing'), async (req: AuthRequest, res) => {
  const parsed = createInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid invoice payload.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  const data = parsed.data;
  if (!canAccessBranch(ctx, data.branchId)) {
    res.status(403).json({ error: 'You are not authorized to create invoices for this branch.' });
    return;
  }
  const phoneDigits = normalizePhoneDigits(data.customerPhone ?? '');
  const hasCustomerRef = Boolean(data.customerId || phoneDigits.length >= 6);
  const isFullCredit = data.mode === 'Udhaar' || data.mode === 'Credit';
  const splitParts = data.mode === 'Split Payment' ? data.splitPayments ?? [] : [];
  const hasSplitCredit = splitParts.some((p) => p.mode === 'Credit');

  if (isFullCredit && !hasCustomerRef) {
    res.status(400).json({ error: 'Select a customer or enter a phone number for Credit (Udhaar) bills.' });
    return;
  }
  if (data.mode === 'Split Payment' && splitParts.length === 0) {
    res.status(400).json({ error: 'Add at least one payment leg for Split Payment.' });
    return;
  }
  if (hasSplitCredit && !hasCustomerRef) {
    res.status(400).json({ error: 'Enter a customer phone number or select a customer for the Credit portion.' });
    return;
  }

  try {
    // Idempotency check (protects offline sync replay & accidental double clicks)
    const existingInv = await db
      .select()
      .from(invoices)
      .where(and(eq(invoices.businessId, bizId), eq(invoices.clientRequestId, data.clientRequestId)))
      .limit(1);
    if (existingInv[0]) {
      const existingItems = await db
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.invoiceId, existingInv[0].id));
      res.status(200).json({ invoice: { ...existingInv[0], items: existingItems }, duplicate: true });
      return;
    }

    const emp = await getEmployeeForUser(bizId, ctx.userId);
    const invDate = data.date ?? todayISO();
    const invTime = currentTimeLabel();

    const created = await db.transaction(async (tx) => {
      // Lock settings row for sequential invoice numbering, business type & inventory mode
      const settRes = await tx.execute(
        sql`SELECT id, invoice_prefix, next_invoice_seq, allow_oversell, inventory_enabled, business_type FROM business_settings WHERE business_id = ${bizId} FOR UPDATE`
      );
      const settRow = settRes.rows[0] as
        | {
            id: number;
            invoice_prefix: string;
            next_invoice_seq: number;
            allow_oversell: boolean;
            inventory_enabled: boolean;
            business_type: string;
          }
        | undefined;
      if (!settRow) throw new Error('SETTINGS_MISSING');

      const allowOversell = Boolean(settRow.allow_oversell);
      const inventoryEnabled = settRow.inventory_enabled !== false;
      const businessType = (settRow.business_type || 'general_retail') as BusinessTypeKey;

      // Branch-specific invoice numbering when business operates multiple branches (preserves historical invoices)
      const bizBranchesRes = await tx.execute(
        sql`SELECT id FROM branches WHERE business_id = ${bizId} ORDER BY id ASC`
      );
      const bizBranchIds = bizBranchesRes.rows.map((r) => Number((r as { id: number }).id));
      let invoiceNumber: string;
      if (bizBranchIds.length > 1) {
        await tx.execute(sql`SELECT id FROM branches WHERE id = ${data.branchId} AND business_id = ${bizId} FOR UPDATE`);
        const branchOrdinal = Math.max(1, bizBranchIds.indexOf(data.branchId) + 1);
        const branchPrefix = `INV-BR${String(branchOrdinal).padStart(3, '0')}-`;
        const maxRes = await tx.execute(
          sql`SELECT COALESCE(MAX(CAST(SUBSTRING(invoice_number FROM ${branchPrefix.length + 1}) AS INTEGER)), 0) AS max_seq FROM invoices WHERE business_id = ${bizId} AND invoice_number LIKE ${branchPrefix + '%'} AND SUBSTRING(invoice_number FROM ${branchPrefix.length + 1}) ~ '^[0-9]+$'`
        );
        const nextBranchSeq = Number((maxRes.rows[0] as { max_seq?: number } | undefined)?.max_seq ?? 0) + 1;
        invoiceNumber = `${branchPrefix}${String(nextBranchSeq).padStart(4, '0')}`;
      } else {
        const seq = Number(settRow.next_invoice_seq);
        invoiceNumber = `${settRow.invoice_prefix}${String(seq).padStart(4, '0')}`;
        await tx
          .update(businessSettings)
          .set({ nextInvoiceSeq: seq + 1, updatedAt: new Date() })
          .where(eq(businessSettings.id, settRow.id));
      }

      // Resolve or auto-create customer (deduplicated by normalized phone per business)
      let customerName = (data.customerName ?? '').trim() || 'Walk-in Customer';
      let customerRow: typeof customers.$inferSelect | null = null;
      if (data.customerId) {
        const custRows = await tx
          .select()
          .from(customers)
          .where(and(eq(customers.id, data.customerId), eq(customers.businessId, bizId)))
          .limit(1);
        if (!custRows[0]) throw new Error('CUSTOMER_NOT_FOUND');
        customerRow = custRows[0];
        customerName = custRows[0].name;
      } else if (phoneDigits.length >= 6) {
        const normPhone = normalizePhoneForUnique(data.customerPhone ?? '');
        const suffix = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;
        const matched = await tx
          .select()
          .from(customers)
          .where(
            normPhone
              ? and(eq(customers.businessId, bizId), eq(customers.normalizedPhone, normPhone))
              : and(
                  eq(customers.businessId, bizId),
                  sql`regexp_replace(${customers.phone}, '\\D', '', 'g') LIKE ${'%' + suffix}`
                )
          )
          .limit(1);
        if (matched[0]) {
          customerRow = matched[0];
          const suppliedName = (data.customerName ?? '').trim();
          if (suppliedName && suppliedName !== 'Walk-in Customer' && (!matched[0].name || matched[0].name === 'Walk-in Customer')) {
            const [renamed] = await tx
              .update(customers)
              .set({ name: suppliedName, normalizedPhone: matched[0].normalizedPhone || normPhone })
              .where(eq(customers.id, matched[0].id))
              .returning();
            customerRow = renamed;
          }
          customerName = customerRow.name;
        } else {
          const newName = (data.customerName ?? '').trim() || 'Customer';
          const [autoCust] = await tx
            .insert(customers)
            .values({
              businessId: bizId,
              name: newName,
              phone: (data.customerPhone ?? '').trim(),
              normalizedPhone: normPhone,
              lastVisit: invDate,
              status: 'Active',
            })
            .returning();
          customerRow = autoCust;
          customerName = autoCust.name;
        }
      }

      // Lock & validate every product stock row + calculate GST server-side
      let serverTaxable = 0;
      let serverGst = 0;
      const computedItems: Array<{
        productId: number;
        productCode: string;
        name: string;
        sku: string;
        hsnCode: string;
        qty: number;
        weightQty: number;
        unit: string;
        mrp: number;
        price: number;
        costPrice: number;
        gstRate: number;
        discountPct: number;
        taxableValue: number;
        gstAmount: number;
        lineTotal: number;
        prevQty: number;
        newQty: number;
        reorderLevel: number;
        invRowId: number | null;
        variantId: number | null;
        variantLabel: string;
        variantInvRowId: number | null;
        variantPrevQty: number;
        batchNumber: string;
        modifiersJson: Array<{ name: string; option: string; price: number }>;
      }> = [];

      for (const reqItem of data.items) {
        const pRows = await tx
          .select()
          .from(products)
          .where(and(eq(products.id, reqItem.productId), eq(products.businessId, bizId), eq(products.archived, false)))
          .limit(1);
        const prod = pRows[0];
        if (!prod) throw new Error(`PRODUCT_NOT_FOUND:${reqItem.productId}`);

        // Resolve variant server-side if provided
        let unitPrice = prod.price;
        let itemSku = prod.sku;
        let itemMrp = prod.mrp > 0 ? prod.mrp : prod.price;
        let itemCost = prod.cost;
        let variantId: number | null = null;
        let variantLabel = '';
        let variantInvRowId: number | null = null;
        let variantPrevQty = 0;

        if (reqItem.variantId) {
          const [vRow] = await tx
            .select()
            .from(productVariants)
            .where(and(eq(productVariants.id, reqItem.variantId), eq(productVariants.businessId, bizId), eq(productVariants.productId, prod.id)))
            .limit(1);
          if (!vRow) throw new Error(`PRODUCT_NOT_FOUND:${reqItem.productId}`);
          unitPrice = vRow.price;
          itemSku = vRow.sku;
          itemMrp = vRow.mrp > 0 ? vRow.mrp : vRow.price;
          itemCost = vRow.cost;
          variantId = vRow.id;
          variantLabel = vRow.label;

          if (inventoryEnabled) {
            const vInvRes = await tx.execute(
              sql`SELECT id, quantity FROM product_variant_inventory WHERE branch_id = ${data.branchId} AND variant_id = ${vRow.id} FOR UPDATE`
            );
            const vInvRow = vInvRes.rows[0] as { id: number; quantity: number } | undefined;
            variantPrevQty = vInvRow ? Number(vInvRow.quantity) : 0;
            variantInvRowId = vInvRow ? Number(vInvRow.id) : null;
            if (variantPrevQty < reqItem.qty && !allowOversell) {
              throw new Error(`INSUFFICIENT_STOCK:${prod.name} (${vRow.label}):${variantPrevQty}`);
            }
          }
        } else if (Array.isArray(prod.wholesaleSlabsJson) && prod.wholesaleSlabsJson.length > 0) {
          // Server-authoritative wholesale slab pricing
          const matchedSlab = [...prod.wholesaleSlabsJson]
            .filter((s) => reqItem.qty >= s.minQty && (s.maxQty == null || reqItem.qty <= s.maxQty))
            .sort((a, b) => b.minQty - a.minQty)[0];
          if (matchedSlab && Number.isFinite(matchedSlab.price) && matchedSlab.price >= 0) {
            unitPrice = matchedSlab.price;
          }
        }

        // Server-authoritative restaurant modifier add-on pricing
        const appliedModifiers: Array<{ name: string; option: string; price: number }> = [];
        if (Array.isArray(reqItem.modifierOptionIds) && reqItem.modifierOptionIds.length > 0) {
          const optRows = await tx
            .select()
            .from(menuModifierOptions)
            .where(and(eq(menuModifierOptions.businessId, bizId), inArray(menuModifierOptions.id, reqItem.modifierOptionIds)));
          for (const opt of optRows) {
            unitPrice += Number(opt.priceDelta || 0);
            appliedModifiers.push({ name: 'Add-on', option: opt.label, price: Number(opt.priceDelta || 0) });
          }
        }
        // Server-authoritative inline menu add-ons stored in product.attributesJson.addOns
        if (Array.isArray(reqItem.customAddOns) && reqItem.customAddOns.length > 0) {
          const allowedAddOns = parseAddOnsString(
            (prod.attributesJson as Record<string, unknown> | null)?.addOns
          );
          const allowedMap = new Map(allowedAddOns.map((a) => [a.name.trim().toLowerCase(), a]));
          const seenAddOn = new Set<string>();
          for (const reqAdd of reqItem.customAddOns) {
            const key = reqAdd.name.trim().toLowerCase();
            if (!key || seenAddOn.has(key)) continue;
            const matched = allowedMap.get(key);
            if (matched) {
              seenAddOn.add(key);
              const addPrice = Number.isFinite(matched.price) && matched.price >= 0 ? matched.price : 0;
              unitPrice += addPrice;
              appliedModifiers.push({ name: 'Add-on', option: matched.name, price: addPrice });
            }
          }
        }

        let invRow: { id: number; quantity: number } | undefined;
        let prevQty = 0;
        if (inventoryEnabled) {
          const invRes = await tx.execute(
            sql`SELECT id, quantity FROM inventory WHERE branch_id = ${data.branchId} AND product_id = ${prod.id} FOR UPDATE`
          );
          invRow = invRes.rows[0] as { id: number; quantity: number } | undefined;
          prevQty = invRow ? Number(invRow.quantity) : 0;
          if (!variantId && prevQty < reqItem.qty && !allowOversell) {
            throw new Error(`INSUFFICIENT_STOCK:${prod.name}:${prevQty}`);
          }
        }

        const grossLine = unitPrice * reqItem.qty * (1 - reqItem.discountPct / 100);
        const taxableLine = grossLine / (1 + prod.gstRate / 100);
        const gstLine = grossLine - taxableLine;

        serverTaxable += taxableLine;
        serverGst += gstLine;

        computedItems.push({
          productId: prod.id,
          productCode: prod.productCode || '',
          name: variantLabel ? `${prod.name} - ${variantLabel}` : prod.name,
          sku: itemSku,
          hsnCode: prod.hsnCode,
          qty: reqItem.qty,
          weightQty: reqItem.weightQty ?? 1,
          unit: prod.unit,
          mrp: itemMrp,
          price: Number(unitPrice.toFixed(2)),
          costPrice: itemCost,
          gstRate: prod.gstRate,
          discountPct: reqItem.discountPct,
          taxableValue: Number(taxableLine.toFixed(2)),
          gstAmount: Number(gstLine.toFixed(2)),
          lineTotal: Number(grossLine.toFixed(2)),
          prevQty,
          newQty: prevQty - reqItem.qty,
          reorderLevel: prod.reorderLevel,
          invRowId: invRow ? Number(invRow.id) : null,
          variantId,
          variantLabel,
          variantInvRowId,
          variantPrevQty,
          batchNumber: (reqItem.batchNumber ?? '').trim().toUpperCase(),
          modifiersJson: appliedModifiers,
        });
      }

      const grossTotal = serverTaxable + serverGst;
      const safeDiscount = Math.min(Math.max(0, data.discountAmount), grossTotal);
      const discFactor = grossTotal > 0 ? (grossTotal - safeDiscount) / grossTotal : 1;
      const finalTaxable = Number((serverTaxable * discFactor).toFixed(2));
      const finalGst = Number((serverGst * discFactor).toFixed(2));

      const safePacking = Math.max(0, Number((data.packingCost ?? 0).toFixed(2)));
      const safeAdditional = Math.max(0, Number((data.additionalCost ?? 0).toFixed(2)));
      const safeDelivery = Math.max(0, Number((data.deliveryCost ?? 0).toFixed(2)));
      const totalAdditionalCharges = Number((safePacking + safeAdditional + safeDelivery).toFixed(2));

      // Final Total = Product Subtotal (incl. GST) + Additional Charges - Discount
      const netBeforeRound = grossTotal + totalAdditionalCharges - safeDiscount;
      const roundedTotal = Math.round(netBeforeRound);
      const roundOff = Number((roundedTotal - netBeforeRound).toFixed(2));
      const grandTotal = Number(roundedTotal.toFixed(2));

      const isInterState = data.taxType === 'INTER';
      const cgstAmount = isInterState ? 0 : Number((finalGst / 2).toFixed(2));
      const sgstAmount = isInterState ? 0 : Number((finalGst - cgstAmount).toFixed(2));
      const igstAmount = isInterState ? finalGst : 0;

      // Validate split payments sum matches rounded grand total
      if (data.mode === 'Split Payment') {
        const splitSum = splitParts.reduce((s, p) => s + p.amount, 0);
        if (Math.abs(splitSum - grandTotal) > 0.05) {
          throw new Error(`SPLIT_MISMATCH:${splitSum.toFixed(2)}:${grandTotal.toFixed(2)}`);
        }
      }

      const creditAmount = isFullCredit
        ? grandTotal
        : data.mode === 'Split Payment'
        ? Number(splitParts.filter((p) => p.mode === 'Credit').reduce((s, p) => s + p.amount, 0).toFixed(2))
        : 0;

      const invoiceStatus = creditAmount > 0 ? 'Pending' : 'Paid';
      const paymentVerified = false; // Only gateway webhook sets paymentVerified = true

      let resolvedOrderType: 'Retail' | 'Dine-in' | 'Takeaway' | 'Delivery' | 'Wholesale' = data.orderType ?? 'Retail';
      if (!data.orderType) {
        const def = getBusinessTypeDefinition(businessType);
        resolvedOrderType = def.defaultOrderType;
        if (businessType === 'general_retail') {
          const [primaryInd] = await tx
            .select({ industryKey: businessIndustries.industryKey })
            .from(businessIndustries)
            .where(and(eq(businessIndustries.businessId, bizId), eq(businessIndustries.isPrimary, true)))
            .limit(1);
          if (primaryInd?.industryKey === 'restaurant') resolvedOrderType = 'Dine-in';
          else if (primaryInd?.industryKey === 'wholesale') resolvedOrderType = 'Wholesale';
        }
      }

      const [inv] = await tx
        .insert(invoices)
        .values({
          businessId: bizId,
          branchId: data.branchId,
          customerId: customerRow?.id ?? null,
          employeeId: emp?.id ?? null,
          invoiceNumber,
          clientRequestId: data.clientRequestId,
          customerName,
          date: invDate,
          time: invTime,
          mode: data.mode,
          status: invoiceStatus,
          paymentVerified,
          subtotal: finalTaxable,
          gstAmount: finalGst,
          taxType: data.taxType,
          cgstAmount,
          sgstAmount,
          igstAmount,
          roundOff,
          discountAmount: Number(safeDiscount.toFixed(2)),
          packingCost: safePacking,
          additionalCost: safeAdditional,
          deliveryCost: safeDelivery,
          totalAdditionalCharges,
          splitPaymentsJson: splitParts,
          total: grandTotal,
          orderType: resolvedOrderType,
          tableNumber: resolvedOrderType === 'Dine-in' ? (data.tableNumber ?? '').trim() : '',
          notes: (data.notes ?? '').trim(),
        })
        .returning();

      const insertedItems = await tx
        .insert(invoiceItems)
        .values(
          computedItems.map((it) => ({
            invoiceId: inv.id,
            productId: it.productId,
            productCode: it.productCode,
            name: it.name,
            sku: it.sku,
            hsnCode: it.hsnCode,
            qty: it.qty,
            weightQty: it.weightQty,
            unit: it.unit,
            mrp: it.mrp,
            price: it.price,
            costPrice: it.costPrice,
            gstRate: it.gstRate,
            discountPct: it.discountPct,
            taxableValue: it.taxableValue,
            gstAmount: it.gstAmount,
            lineTotal: it.lineTotal,
            variantId: it.variantId,
            variantLabel: it.variantLabel,
            batchNumber: it.batchNumber,
            modifiersJson: it.modifiersJson,
          }))
        )
        .returning();

      // Deduct inventory (plus variant & batch stock atomically) & write stock_movements ONLY when inventory tracking is enabled
      if (inventoryEnabled) {
        for (const it of computedItems) {
          if (it.variantId) {
            const vNext = it.variantPrevQty - it.qty;
            if (it.variantInvRowId !== null) {
              await tx
                .update(productVariantInventory)
                .set({ quantity: vNext, updatedAt: new Date() })
                .where(eq(productVariantInventory.id, it.variantInvRowId));
            } else {
              await tx.insert(productVariantInventory).values({
                businessId: bizId,
                branchId: data.branchId,
                variantId: it.variantId,
                quantity: vNext,
              });
            }
          }
          if (it.batchNumber) {
            await tx
              .update(productBatches)
              .set({ quantity: sql`GREATEST(0, ${productBatches.quantity} - ${it.qty})`, updatedAt: new Date() })
              .where(
                and(
                  eq(productBatches.businessId, bizId),
                  eq(productBatches.branchId, data.branchId),
                  eq(productBatches.productId, it.productId),
                  eq(productBatches.batchNumber, it.batchNumber)
                )
              );
          }
          if (it.invRowId !== null) {
            await tx
              .update(inventory)
              .set({ quantity: it.newQty, updatedAt: new Date() })
              .where(eq(inventory.id, it.invRowId));
          } else {
            await tx.insert(inventory).values({
              businessId: bizId,
              branchId: data.branchId,
              productId: it.productId,
              quantity: it.newQty,
            });
          }

          await tx.insert(stockMovements).values({
            businessId: bizId,
            branchId: data.branchId,
            productId: it.productId,
            employeeId: emp?.id ?? null,
            previousQty: it.prevQty,
            newQty: it.newQty,
            changeQty: -it.qty,
            operationType: 'SALE',
            referenceType: 'INVOICE',
            referenceId: invoiceNumber,
            notes: `Sold via ${data.mode} bill`,
          });

          if (it.newQty <= 0 && it.prevQty > 0) {
            await tx.insert(notifications).values({
              businessId: bizId,
              title: `Out of Stock: ${it.name}`,
              message: `${it.sku || it.productCode} sold out on ${invoiceNumber}. Please reorder.`,
              category: 'Stock',
              target: 'inventory',
            });
          } else if (it.newQty <= it.reorderLevel && it.prevQty > it.reorderLevel) {
            await tx.insert(notifications).values({
              businessId: bizId,
              title: `Low Stock: ${it.name}`,
              message: `${it.newQty} ${it.unit}(s) remaining after ${invoiceNumber}.`,
              category: 'Stock',
              target: 'inventory',
            });
          }
        }
      }

      // Update customer spend / udhaar
      if (customerRow) {
        await tx
          .update(customers)
          .set({
            totalSpent: Number((customerRow.totalSpent + grandTotal).toFixed(2)),
            udhaarBalance:
              creditAmount > 0
                ? Number((customerRow.udhaarBalance + creditAmount).toFixed(2))
                : customerRow.udhaarBalance,
            lastVisit: invDate,
            status: creditAmount > 0 ? 'Active' : customerRow.status,
          })
          .where(eq(customers.id, customerRow.id));
      }

      // Record payment rows
      const stamp = Date.now().toString().slice(-6);
      if (data.mode === 'Split Payment') {
        let idx = 1;
        for (const part of splitParts) {
          if (part.mode === 'Credit') continue;
          const isPartCash = part.mode === 'Cash';
          const [payRow] = await tx
            .insert(payments)
            .values({
              businessId: bizId,
              branchId: data.branchId,
              invoiceId: inv.id,
              customerId: customerRow?.id ?? null,
              paymentCode: `PAY-${stamp}-${idx++}`,
              date: invDate,
              partyName: customerName,
              type: 'Inflow',
              mode: part.mode,
              reference: part.reference?.trim() || invoiceNumber,
              status: isPartCash ? 'Recorded' : 'Pending Verification',
              amount: Number(part.amount.toFixed(2)),
            })
            .returning();
          if (!isPartCash) {
            await tx.insert(paymentTransactions).values({
              businessId: bizId,
              paymentId: payRow.id,
              provider: 'manual',
              gatewayOrderId: '',
              gatewayPaymentId: part.reference?.trim() || '',
              verified: false,
            });
          }
        }
      } else if (!isFullCredit) {
        const isCash = data.mode === 'Cash';
        const payStatus = isCash ? 'Recorded' : 'Pending Verification';
        const [payRow] = await tx
          .insert(payments)
          .values({
            businessId: bizId,
            branchId: data.branchId,
            invoiceId: inv.id,
            customerId: customerRow?.id ?? null,
            paymentCode: `PAY-${stamp}`,
            date: invDate,
            partyName: customerName,
            type: 'Inflow',
            mode: data.mode,
            reference: data.reference?.trim() || invoiceNumber,
            status: payStatus,
            amount: grandTotal,
          })
          .returning();

        if (!isCash) {
          await tx.insert(paymentTransactions).values({
            businessId: bizId,
            paymentId: payRow.id,
            provider: 'manual',
            gatewayOrderId: '',
            gatewayPaymentId: data.reference?.trim() || '',
            verified: false,
          });
        }
      }

      await tx.insert(notifications).values({
        businessId: bizId,
        title: `Invoice Generated: ${invoiceNumber}`,
        message: `₹${grandTotal.toLocaleString('en-IN')} billed to ${customerName} (${data.mode}).`,
        category: 'Invoice',
        target: 'invoices',
      });

      const amountPaid = Math.max(0, Number((grandTotal - creditAmount).toFixed(2)));
      const balanceDue = Math.max(0, Number(creditAmount.toFixed(2)));

      return {
        ...inv,
        customerPhone: customerRow?.phone ?? (data.customerPhone ?? '').trim(),
        amountPaid,
        balanceDue,
        taxType: inv.taxType || data.taxType,
        splitPayments: splitParts,
        items: insertedItems,
      };
    });

    await writeAudit(bizId, ctx.uid, 'CREATE', 'invoice', created.invoiceNumber, {
      total: created.total,
      mode: created.mode,
      taxType: created.taxType,
      totalAdditionalCharges: created.totalAdditionalCharges,
      itemsCount: created.items.length,
    });
    broadcastToBusiness(bizId, 'invoices', 'create', created.id, data.branchId);
    broadcastToBusiness(bizId, 'inventory', 'bulk', undefined, data.branchId);
    broadcastToBusiness(bizId, 'payments', 'create');
    broadcastToBusiness(bizId, 'customers', 'update');
    broadcastToBusiness(bizId, 'notifications', 'create');

    res.status(201).json({ invoice: created });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.startsWith('INSUFFICIENT_STOCK:')) {
      const [, name, avail] = msg.split(':');
      res.status(409).json({ error: `Insufficient stock for ${name}. Only ${avail} available.` });
      return;
    }
    if (msg.startsWith('SPLIT_MISMATCH:')) {
      const [, sumStr, totStr] = msg.split(':');
      res.status(400).json({ error: `Split payment sum (₹${sumStr}) must equal Grand Total (₹${totStr}).` });
      return;
    }
    if (msg.startsWith('PRODUCT_NOT_FOUND:')) {
      res.status(404).json({ error: 'One or more selected products no longer exist.' });
      return;
    }
    if (msg === 'CUSTOMER_NOT_FOUND') {
      res.status(404).json({ error: 'Selected customer not found.' });
      return;
    }
    console.error('POST /api/invoices failed:', err);
    res.status(500).json({ error: 'Failed to process bill transaction.' });
  }
});

apiRouter.post('/invoices/:id/mark-paid', requireFeature('invoice_management', 'pos_billing'), requireRoles(['Owner', 'Store Manager', 'Accountant', 'Cashier']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const mode = (['Cash', 'UPI', 'Card', 'Online', 'Bank'].includes(req.body?.mode) ? req.body.mode : 'UPI') as string;
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;

  try {
    await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.id, id), eq(invoices.businessId, bizId)))
        .limit(1);
      const inv = rows[0];
      if (!inv) throw new Error('NOT_FOUND');
      if (!canAccessBranch(ctx, inv.branchId)) throw new Error('BRANCH_FORBIDDEN');
      if (inv.status === 'Paid') return;

      const splitList = Array.isArray(inv.splitPaymentsJson) ? inv.splitPaymentsJson : [];
      const creditDue =
        inv.mode === 'Split Payment' && splitList.length > 0
          ? Number(
              splitList
                .filter((p) => p.mode === 'Credit')
                .reduce((s, p) => s + Number(p.amount || 0), 0)
                .toFixed(2)
            )
          : inv.total;
      const settleAmount = creditDue > 0 ? creditDue : inv.total;

      await tx.update(invoices).set({ status: 'Paid' }).where(eq(invoices.id, inv.id));

      if (inv.customerId) {
        const custRows = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, inv.customerId))
          .limit(1);
        if (custRows[0]) {
          const nextBal = Math.max(0, Number((custRows[0].udhaarBalance - settleAmount).toFixed(2)));
          await tx
            .update(customers)
            .set({ udhaarBalance: nextBal, status: nextBal === 0 ? 'Active' : custRows[0].status })
            .where(eq(customers.id, custRows[0].id));
        }
      }

      await tx.insert(payments).values({
        businessId: bizId,
        branchId: inv.branchId,
        invoiceId: inv.id,
        customerId: inv.customerId,
        paymentCode: `PAY-${Date.now().toString().slice(-6)}`,
        date: todayISO(),
        partyName: inv.customerName,
        type: 'Inflow',
        mode,
        reference: inv.invoiceNumber,
        status: mode === 'Cash' ? 'Recorded' : 'Pending Verification',
        amount: settleAmount,
      });

      await tx.insert(notifications).values({
        businessId: bizId,
        title: `Payment Recorded: ${inv.invoiceNumber}`,
        message: `₹${settleAmount.toLocaleString('en-IN')} received from ${inv.customerName} (${mode}).`,
        category: 'Payment',
        target: 'payments',
      });
    });

    broadcastToBusiness(bizId, 'invoices', 'update', id);
    broadcastToBusiness(bizId, 'customers', 'update');
    broadcastToBusiness(bizId, 'payments', 'create');
    broadcastToBusiness(bizId, 'notifications', 'create');
    await writeAudit(bizId, ctx.uid, 'MARK_PAID', 'invoice', id, { mode });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    if (err instanceof Error && err.message === 'BRANCH_FORBIDDEN') {
      res.status(403).json({ error: 'You are not authorized to modify invoices from this branch.' });
      return;
    }
    console.error('Mark paid failed:', err);
    res.status(500).json({ error: 'Failed to update invoice payment status.' });
  }
});

// ─── Customers ────────────────────────────────────────────────────────────────
apiRouter.get('/customers/lookup', requireFeature('crm_customers', 'pos_billing'), async (req: AuthRequest, res) => {
  const rawPhone = String(req.query.phone ?? '');
  const digits = normalizePhoneDigits(rawPhone);
  if (digits.length < 6) {
    res.json({ customer: null, recentInvoices: [] });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const suffix = digits.length >= 10 ? digits.slice(-10) : digits;
    const rows = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.businessId, bizId),
          sql`regexp_replace(${customers.phone}, '\\D', '', 'g') LIKE ${'%' + suffix}`
        )
      )
      .limit(1);
    const cust = rows[0] ?? null;
    if (!cust) {
      res.json({ customer: null, recentInvoices: [] });
      return;
    }
    const recentInvoices = await db
      .select({
        id: invoices.id,
        invoiceNumber: invoices.invoiceNumber,
        date: invoices.date,
        time: invoices.time,
        mode: invoices.mode,
        status: invoices.status,
        total: invoices.total,
      })
      .from(invoices)
      .where(and(eq(invoices.businessId, bizId), eq(invoices.customerId, cust.id)))
      .orderBy(desc(invoices.id))
      .limit(10);
    res.json({ customer: cust, recentInvoices });
  } catch (err) {
    console.error('GET /api/customers/lookup failed:', err);
    res.status(500).json({ error: 'Failed to lookup customer.' });
  }
});

apiRouter.post('/customers', requireFeature('crm_customers', 'pos_billing'), async (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().min(1).max(120),
    phone: z.string().max(30).optional(),
    email: z.string().max(120).optional(),
    gstin: z.string().max(20).optional(),
    address: z.string().max(250).optional(),
    city: z.string().max(80).optional(),
    udhaarBalance: z.number().min(0).default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid customer data.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const phoneTrim = (parsed.data.phone ?? '').trim();
    const normPhone = normalizePhoneForUnique(phoneTrim);

    if (normPhone) {
      const existing = await db
        .select()
        .from(customers)
        .where(and(eq(customers.businessId, bizId), eq(customers.normalizedPhone, normPhone)))
        .limit(1);
      if (existing[0]) {
        res.status(200).json({ customer: existing[0], duplicate: true });
        return;
      }
    }

    const [cust] = await db
      .insert(customers)
      .values({
        businessId: bizId,
        name: parsed.data.name.trim(),
        phone: phoneTrim,
        normalizedPhone: normPhone,
        email: (parsed.data.email ?? '').trim(),
        gstin: (parsed.data.gstin ?? '').trim().toUpperCase(),
        address: (parsed.data.address ?? '').trim(),
        city: (parsed.data.city ?? '').trim(),
        udhaarBalance: parsed.data.udhaarBalance,
        lastVisit: todayISO(),
        status: 'Active',
      })
      .returning();
    broadcastToBusiness(bizId, 'customers', 'create', cust.id);
    res.status(201).json({ customer: cust, duplicate: false });
  } catch (err: unknown) {
    // Handle concurrent duplicate insert caught by UNIQUE (business_id, normalized_phone)
    const pgErr = err as { code?: string; cause?: { code?: string } };
    const code = pgErr?.code ?? pgErr?.cause?.code;
    if (code === '23505') {
      const normPhone = normalizePhoneForUnique((parsed.data.phone ?? '').trim());
      if (normPhone) {
        const existing = await db
          .select()
          .from(customers)
          .where(and(eq(customers.businessId, req.authCtx!.businessId!), eq(customers.normalizedPhone, normPhone)))
          .limit(1);
        if (existing[0]) {
          res.status(200).json({ customer: existing[0], duplicate: true });
          return;
        }
      }
    }
    console.error('POST /api/customers failed:', err);
    res.status(500).json({ error: 'Failed to create customer.' });
  }
});

apiRouter.post('/customers/:id/payment', requireFeature('crm_customers', 'financial_reports'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    amount: z.number().positive(),
    mode: z.enum(['UPI', 'Cash', 'Card', 'Bank']),
    reference: z.string().max(100).optional(),
    branchId: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid payment payload.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  if (!canAccessBranch(ctx, parsed.data.branchId)) {
    res.status(403).json({ error: 'You are not authorized to create purchase orders for this branch.' });
    return;
  }
  try {
    await db.transaction(async (tx) => {
      const custRows = await tx
        .select()
        .from(customers)
        .where(and(eq(customers.id, id), eq(customers.businessId, bizId)))
        .limit(1);
      const cust = custRows[0];
      if (!cust) throw new Error('NOT_FOUND');

      const applied = Math.min(parsed.data.amount, cust.udhaarBalance);
      const nextBal = Math.max(0, Number((cust.udhaarBalance - applied).toFixed(2)));
      await tx
        .update(customers)
        .set({ udhaarBalance: nextBal, status: nextBal === 0 ? 'Active' : cust.status })
        .where(eq(customers.id, cust.id));

      await tx.insert(payments).values({
        businessId: bizId,
        branchId: parsed.data.branchId ?? null,
        customerId: cust.id,
        paymentCode: `PAY-${Date.now().toString().slice(-6)}`,
        date: todayISO(),
        partyName: cust.name,
        type: 'Inflow',
        mode: parsed.data.mode,
        reference: parsed.data.reference?.trim() || 'UDHAAR-SETTLE',
        status: parsed.data.mode === 'Cash' ? 'Recorded' : 'Pending Verification',
        amount: applied,
      });
    });

    broadcastToBusiness(bizId, 'customers', 'update', id);
    broadcastToBusiness(bizId, 'payments', 'create');
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    console.error('Customer payment failed:', err);
    res.status(500).json({ error: 'Failed to record customer payment.' });
  }
});

// ─── Suppliers & Purchases ────────────────────────────────────────────────────
apiRouter.post('/suppliers', requireFeature('supplier_management'), requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().min(1).max(120),
    contactPerson: z.string().max(100).optional(),
    phone: z.string().max(30).optional(),
    gstin: z.string().max(20).optional(),
    category: z.string().max(80).optional(),
    city: z.string().max(80).optional(),
    balancePayable: z.number().min(0).default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid supplier details.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const [sup] = await db
      .insert(suppliers)
      .values({
        businessId: ctx.businessId!,
        name: parsed.data.name.trim(),
        contactPerson: (parsed.data.contactPerson ?? '').trim(),
        phone: (parsed.data.phone ?? '').trim(),
        gstin: (parsed.data.gstin ?? '').trim().toUpperCase(),
        category: (parsed.data.category ?? '').trim(),
        city: (parsed.data.city ?? '').trim(),
        balancePayable: parsed.data.balancePayable,
      })
      .returning();
    broadcastToBusiness(ctx.businessId!, 'suppliers', 'create', sup.id);
    res.status(201).json({ supplier: sup });
  } catch (err) {
    console.error('POST /api/suppliers failed:', err);
    res.status(500).json({ error: 'Failed to create supplier.' });
  }
});

apiRouter.post('/purchases', requireFeature('purchase_management'), requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const schema = z.object({
    branchId: z.number().int().positive(),
    supplierId: z.number().int().positive(),
    productId: z.number().int().positive(),
    qty: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid purchase order.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  try {
    const cfg = await getBusinessConfigFlags(bizId);
    if (!cfg.inventoryEnabled) {
      res.status(403).json({
        error: 'Purchase stock orders are disabled in Billing Only mode. Enable stock tracking in Settings → Business Configuration.',
      });
      return;
    }
    const created = await db.transaction(async (tx) => {
      const sup = (await tx.select().from(suppliers).where(and(eq(suppliers.id, parsed.data.supplierId), eq(suppliers.businessId, bizId))).limit(1))[0];
      const prod = (await tx.select().from(products).where(and(eq(products.id, parsed.data.productId), eq(products.businessId, bizId))).limit(1))[0];
      if (!sup || !prod) throw new Error('NOT_FOUND');

      const amount = Number((prod.cost * parsed.data.qty).toFixed(2));
      const poNumber = `PO-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
      const [po] = await tx
        .insert(purchases)
        .values({
          businessId: bizId,
          branchId: parsed.data.branchId,
          supplierId: sup.id,
          poNumber,
          supplierName: sup.name,
          date: todayISO(),
          itemsCount: parsed.data.qty,
          amount,
          status: 'Ordered',
        })
        .returning();

      await tx.insert(purchaseItems).values({
        purchaseId: po.id,
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        qty: parsed.data.qty,
        unitCost: prod.cost,
        totalCost: amount,
      });

      await tx.insert(notifications).values({
        businessId: bizId,
        title: `Purchase Order Raised: ${poNumber}`,
        message: `${parsed.data.qty} × ${prod.name} ordered from ${sup.name}.`,
        category: 'Stock',
        target: 'purchases',
      });
      return po;
    });

    broadcastToBusiness(bizId, 'purchases', 'create', created.id);
    broadcastToBusiness(bizId, 'notifications', 'create');
    res.status(201).json({ purchase: created });
  } catch (err) {
    console.error('POST /api/purchases failed:', err);
    res.status(500).json({ error: 'Failed to create purchase order.' });
  }
});

apiRouter.post('/purchases/:id/receive', requireFeature('purchase_management'), requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const poId = Number(req.params.id);
  if (!Number.isInteger(poId)) {
    res.status(400).json({ error: 'Invalid purchase ID.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  try {
    const cfg = await getBusinessConfigFlags(bizId);
    if (!cfg.inventoryEnabled) {
      res.status(403).json({
        error: 'Receiving purchase stock is disabled in Billing Only mode. Enable stock tracking in Settings → Business Configuration.',
      });
      return;
    }
    const emp = await getEmployeeForUser(bizId, ctx.userId);
    await db.transaction(async (tx) => {
      const po = (await tx.select().from(purchases).where(and(eq(purchases.id, poId), eq(purchases.businessId, bizId))).limit(1))[0];
      if (!po) throw new Error('NOT_FOUND');
      if (!canAccessBranch(ctx, po.branchId)) throw new Error('BRANCH_FORBIDDEN');
      if (po.status === 'Received') return;

      const items = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, po.id));
      for (const it of items) {
        if (!it.productId) continue;
        const invRes = await tx.execute(
          sql`SELECT id, quantity FROM inventory WHERE branch_id = ${po.branchId} AND product_id = ${it.productId} FOR UPDATE`
        );
        const invRow = invRes.rows[0] as { id: number; quantity: number } | undefined;
        const prevQty = invRow ? Number(invRow.quantity) : 0;
        const nextQty = prevQty + it.qty;
        if (invRow) {
          await tx.update(inventory).set({ quantity: nextQty, updatedAt: new Date() }).where(eq(inventory.id, invRow.id));
        } else {
          await tx.insert(inventory).values({ businessId: bizId, branchId: po.branchId, productId: it.productId, quantity: nextQty });
        }
        await tx.insert(stockMovements).values({
          businessId: bizId,
          branchId: po.branchId,
          productId: it.productId,
          employeeId: emp?.id ?? null,
          previousQty: prevQty,
          newQty: nextQty,
          changeQty: it.qty,
          operationType: 'PURCHASE',
          referenceType: 'PURCHASE',
          referenceId: po.poNumber,
          notes: `Received from ${po.supplierName}`,
        });
      }

      await tx.update(purchases).set({ status: 'Received' }).where(eq(purchases.id, po.id));
      if (po.supplierId) {
        await tx
          .update(suppliers)
          .set({ balancePayable: sql`${suppliers.balancePayable} + ${po.amount}` })
          .where(eq(suppliers.id, po.supplierId));
      }
    });

    broadcastToBusiness(bizId, 'purchases', 'update', poId);
    broadcastToBusiness(bizId, 'inventory', 'bulk');
    broadcastToBusiness(bizId, 'suppliers', 'update');
    res.json({ ok: true });
  } catch (err) {
    console.error('Receive PO failed:', err);
    res.status(500).json({ error: 'Failed to mark purchase order received.' });
  }
});

// ─── Expenses ─────────────────────────────────────────────────────────────────
apiRouter.post('/expenses', requireFeature('expense_management'), requireRoles(['Owner', 'Store Manager', 'Accountant']), async (req: AuthRequest, res) => {
  const schema = z.object({
    branchId: z.number().int().positive(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    category: z.enum(['Rent', 'Utilities', 'Salaries', 'Logistics', 'Supplies', 'Maintenance', 'Marketing']),
    description: z.string().min(1).max(200),
    mode: z.enum(['UPI', 'Cash', 'Card', 'Bank']),
    amount: z.number().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid expense data.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    if (!canAccessBranch(ctx, parsed.data.branchId)) {
      res.status(403).json({ error: 'You are not authorized to log expenses for this branch.' });
      return;
    }
    const emp = await getEmployeeForUser(ctx.businessId!, ctx.userId);
    const [ex] = await db
      .insert(expenses)
      .values({
        businessId: ctx.businessId!,
        branchId: parsed.data.branchId,
        employeeId: emp?.id ?? null,
        date: parsed.data.date,
        category: parsed.data.category,
        description: parsed.data.description.trim(),
        mode: parsed.data.mode,
        amount: parsed.data.amount,
      })
      .returning();

    await db.insert(payments).values({
      businessId: ctx.businessId!,
      branchId: parsed.data.branchId,
      paymentCode: `PAY-${Date.now().toString().slice(-6)}`,
      date: parsed.data.date,
      partyName: parsed.data.category,
      type: 'Outflow',
      mode: parsed.data.mode,
      reference: `EXP-${ex.id}`,
      status: 'Recorded',
      amount: parsed.data.amount,
    });

    broadcastToBusiness(ctx.businessId!, 'expenses', 'create', ex.id);
    broadcastToBusiness(ctx.businessId!, 'payments', 'create');
    await writeAudit(ctx.businessId!, ctx.uid, 'CREATE', 'expense', ex.id, { amount: ex.amount });
    res.status(201).json({ expense: ex });
  } catch (err) {
    console.error('POST /api/expenses failed:', err);
    res.status(500).json({ error: 'Failed to log expense.' });
  }
});

apiRouter.delete('/expenses/:id', requireFeature('expense_management'), requireRoles(['Owner', 'Store Manager', 'Accountant']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid expense ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const [existingExp] = await db
      .select({ id: expenses.id, branchId: expenses.branchId })
      .from(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.businessId, ctx.businessId!)))
      .limit(1);
    if (!existingExp) {
      res.status(404).json({ error: 'Expense not found.' });
      return;
    }
    if (existingExp.branchId && !canAccessBranch(ctx, existingExp.branchId)) {
      res.status(403).json({ error: 'You are not authorized to delete expenses from this branch.' });
      return;
    }
    await db.delete(expenses).where(and(eq(expenses.id, id), eq(expenses.businessId, ctx.businessId!)));
    broadcastToBusiness(ctx.businessId!, 'expenses', 'delete', id, existingExp.branchId ?? undefined);
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /api/expenses/:id failed:', err);
    res.status(500).json({ error: 'Failed to delete expense.' });
  }
});

// ─── Employees & Invitations ──────────────────────────────────────────────────
apiRouter.post('/employees', requireFeature('employee_management'), requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const schema = z.object({
    branchId: z.number().int().positive(),
    name: z.string().min(1).max(120),
    email: z.string().email().max(120).optional().or(z.literal('')),
    phone: z.string().max(30).optional(),
    role: z.enum(['Store Manager', 'Cashier', 'Inventory Clerk', 'Accountant']),
    shift: z.enum(['Morning', 'Evening', 'Full Day']),
    salary: z.number().min(0).default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid employee details.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const countRes = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(employees)
      .where(eq(employees.businessId, ctx.businessId!));
    const code = `EMP-${String((countRes[0]?.cnt ?? 0) + 1).padStart(3, '0')}`;
    const [emp] = await db
      .insert(employees)
      .values({
        businessId: ctx.businessId!,
        branchId: parsed.data.branchId,
        employeeCode: code,
        name: parsed.data.name.trim(),
        email: (parsed.data.email ?? '').trim().toLowerCase(),
        phone: (parsed.data.phone ?? '').trim(),
        role: parsed.data.role,
        shift: parsed.data.shift,
        status: 'On Duty',
        salary: parsed.data.salary,
        inviteStatus: parsed.data.email ? 'Pending' : 'Active',
      })
      .returning();

    broadcastToBusiness(ctx.businessId!, 'employees', 'create', emp.id);
    await writeAudit(ctx.businessId!, ctx.uid, 'INVITE', 'employee', emp.id, { email: emp.email, role: emp.role });
    res.status(201).json({ employee: emp });
  } catch (err) {
    console.error('POST /api/employees failed:', err);
    res.status(500).json({ error: 'Failed to add employee.' });
  }
});

apiRouter.patch('/employees/:id', requireFeature('employee_management'), requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    status: z.enum(['On Duty', 'Off Duty', 'On Leave']).optional(),
    role: z.enum(['Store Manager', 'Cashier', 'Inventory Clerk', 'Accountant']).optional(),
    inviteStatus: z.enum(['Active', 'Pending', 'Disabled']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid employee update.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const [updated] = await db
      .update(employees)
      .set(parsed.data)
      .where(and(eq(employees.id, id), eq(employees.businessId, ctx.businessId!)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }
    if (parsed.data.inviteStatus === 'Disabled' && updated.userId) {
      await db.update(users).set({ businessId: null }).where(eq(users.id, updated.userId));
    }
    broadcastToBusiness(ctx.businessId!, 'employees', 'update', id);
    await writeAudit(ctx.businessId!, ctx.uid, 'UPDATE', 'employee', id, parsed.data as Record<string, unknown>);
    res.json({ employee: updated });
  } catch (err) {
    console.error('PATCH /api/employees/:id failed:', err);
    res.status(500).json({ error: 'Failed to update employee.' });
  }
});

// ─── Devices ──────────────────────────────────────────────────────────────────
apiRouter.post('/devices/heartbeat', async (req: AuthRequest, res) => {
  const schema = z.object({
    deviceKey: z.string().min(4).max(80),
    name: z.string().min(1).max(100),
    type: z.string().min(1).max(60).default('POS Terminal'),
    branchId: z.number().int().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid device payload.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    if (!canAccessBranch(ctx, parsed.data.branchId)) {
      res.status(403).json({ error: 'You are not authorized to register devices for this branch.' });
      return;
    }
    const existing = await db
      .select()
      .from(devices)
      .where(and(eq(devices.businessId, bizId), eq(devices.deviceKey, parsed.data.deviceKey)))
      .limit(1);
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 200);
    const uaMeta = parseUserAgentMeta(ua);
    const emp = await getEmployeeForUser(bizId, ctx.userId);

    let dev;
    if (existing[0]) {
      if (existing[0].isRevoked) {
        res.status(403).json({ code: 'DEVICE_REVOKED', error: 'This device has been revoked by the owner.' });
        return;
      }
      [dev] = await db
        .update(devices)
        .set({
          status: 'Synced',
          syncStatus: 'Synced',
          lastSyncedAt: new Date(),
          lastActiveAt: new Date(),
          ipAddress: ip,
          userAgent: ua,
          os: uaMeta.os,
          browser: uaMeta.browser,
          employeeId: emp?.id ?? existing[0].employeeId,
          employeeName: emp?.name ?? ctx.displayName ?? existing[0].employeeName,
        })
        .where(eq(devices.id, existing[0].id))
        .returning();
    } else {
      [dev] = await db
        .insert(devices)
        .values({
          businessId: bizId,
          branchId: parsed.data.branchId,
          deviceKey: parsed.data.deviceKey,
          name: parsed.data.name,
          type: uaMeta.deviceType || parsed.data.type,
          status: 'Synced',
          syncStatus: 'Synced',
          ipAddress: ip,
          userAgent: ua,
          os: uaMeta.os,
          browser: uaMeta.browser,
          employeeId: emp?.id ?? null,
          employeeName: emp?.name ?? ctx.displayName ?? '',
          firstConnectedAt: new Date(),
          lastActiveAt: new Date(),
          lastSyncedAt: new Date(),
        })
        .returning();
      await db.insert(notifications).values({
        businessId: bizId,
        title: `New Device Connected`,
        message: `${parsed.data.name} (${uaMeta.os} · ${uaMeta.browser}) synced with your workspace.`,
        category: 'System',
        target: 'devices',
      });
      broadcastToBusiness(bizId, 'devices', 'create', dev.id);
      broadcastToBusiness(bizId, 'notifications', 'create');
    }
    res.json({ device: dev });
  } catch (err) {
    console.error('Device heartbeat failed:', err);
    res.status(500).json({ error: 'Failed to register device.' });
  }
});

// ─── Notifications ────────────────────────────────────────────────────────────
apiRouter.patch('/notifications/:id/read', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    await db
      .update(notifications)
      .set({ read: true })
      .where(and(eq(notifications.id, id), eq(notifications.businessId, ctx.businessId!)));
    broadcastToBusiness(ctx.businessId!, 'notifications', 'update', id);
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark notification read failed:', err);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

apiRouter.post('/notifications/read-all', async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    await db
      .update(notifications)
      .set({ read: true })
      .where(eq(notifications.businessId, ctx.businessId!));
    broadcastToBusiness(ctx.businessId!, 'notifications', 'bulk');
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark all notifications read failed:', err);
    res.status(500).json({ error: 'Failed to update notifications.' });
  }
});

// ─── Settings ─────────────────────────────────────────────────────────────────
apiRouter.patch('/settings', requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const schema = z.object({
    businessName: z.string().min(2).max(120),
    gstin: z.string().max(20).optional(),
    phone: z.string().max(30).optional(),
    email: z.string().max(120).optional(),
    address: z.string().max(300).optional(),
    invoicePrefix: z.string().min(1).max(30),
    defaultGstRate: z.number().min(0).max(28),
    printerWidth: z.enum(['58mm', '80mm', 'A4']),
    upiId: z.string().max(80).optional(),
    invoiceTerms: z.string().max(500).optional(),
    deviceLimit: z.number().int().min(1).max(100).optional(),
    businessLogoUrl: z.string().max(100000).optional(),
    allowOversell: z.boolean().optional(),
    posShortcuts: z.record(z.string(), z.string().max(40)).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid settings.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    await db.transaction(async (tx) => {
      await tx
        .update(businesses)
        .set({
          name: parsed.data.businessName.trim(),
          gstin: (parsed.data.gstin ?? '').trim().toUpperCase(),
          phone: (parsed.data.phone ?? '').trim(),
          email: (parsed.data.email ?? '').trim(),
          address: (parsed.data.address ?? '').trim(),
          updatedAt: new Date(),
        })
        .where(eq(businesses.id, bizId));
      await tx
        .update(businessSettings)
        .set({
          invoicePrefix: parsed.data.invoicePrefix.trim(),
          defaultGstRate: parsed.data.defaultGstRate,
          printerWidth: parsed.data.printerWidth,
          upiId: (parsed.data.upiId ?? '').trim(),
          ...(parsed.data.invoiceTerms !== undefined ? { invoiceTerms: parsed.data.invoiceTerms.trim() } : {}),
          ...(parsed.data.deviceLimit !== undefined && ctx.role === 'Owner' ? { deviceLimit: parsed.data.deviceLimit } : {}),
          ...(parsed.data.businessLogoUrl !== undefined ? { businessLogoUrl: parsed.data.businessLogoUrl.trim() } : {}),
          ...(parsed.data.allowOversell !== undefined && ctx.role === 'Owner' ? { allowOversell: parsed.data.allowOversell } : {}),
          ...(parsed.data.posShortcuts !== undefined ? { posShortcutsJson: parsed.data.posShortcuts } : {}),
          updatedAt: new Date(),
        })
        .where(eq(businessSettings.businessId, bizId));
    });
    broadcastToBusiness(bizId, 'settings', 'update');
    await writeAudit(bizId, ctx.uid, 'UPDATE', 'settings', bizId);
    res.json({ ok: true });
  } catch (err) {
    console.error('PATCH /api/settings failed:', err);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

apiRouter.patch('/settings/pos-shortcuts', requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const schema = z.object({
    focusSearch: z.string().min(1).max(30),
    openScanner: z.string().min(1).max(30),
    focusCustomerName: z.string().min(1).max(30),
    focusCustomerPhone: z.string().min(1).max(30),
    openPayment: z.string().min(1).max(30),
    generateBill: z.string().min(1).max(30),
    closeModal: z.string().min(1).max(30),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid keyboard shortcut configuration.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    await db
      .update(businessSettings)
      .set({ posShortcutsJson: parsed.data, updatedAt: new Date() })
      .where(eq(businessSettings.businessId, bizId));
    broadcastToBusiness(bizId, 'settings', 'update');
    res.json({ ok: true, posShortcuts: parsed.data });
  } catch (err) {
    console.error('PATCH /api/settings/pos-shortcuts failed:', err);
    res.status(500).json({ error: 'Failed to save keyboard shortcuts.' });
  }
});

apiRouter.post('/onboarding/complete', requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const schema = z.object({
    businessType: z.enum(BUSINESS_TYPE_KEYS as [BusinessTypeKey, ...BusinessTypeKey[]]),
    inventoryEnabled: z.boolean(),
    enabledModules: z.array(z.string().max(40)).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a valid business type and inventory option.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;
  const { businessType, inventoryEnabled } = parsed.data;
  const def = getBusinessTypeDefinition(businessType);
  const billingMode = inventoryEnabled ? 'stock' : 'billing_only';
  const enabledModules = normalizeEnabledModules(
    parsed.data.enabledModules ?? getDefaultModules(businessType, inventoryEnabled),
    businessType,
    inventoryEnabled
  );

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(businesses)
        .set({ category: def.businessCategory, updatedAt: new Date() })
        .where(eq(businesses.id, bizId));
      await tx
        .update(businessSettings)
        .set({
          businessType,
          inventoryEnabled,
          billingMode,
          onboardingCompleted: true,
          selectedTemplate: businessType,
          enabledModulesJson: enabledModules,
          updatedAt: new Date(),
        })
        .where(eq(businessSettings.businessId, bizId));
    });

    try {
      await seedIndustryDefaults(bizId, [def.industryKey]);
    } catch (seedErr) {
      console.warn('Industry defaults seeding skipped:', seedErr);
    }

    await writeAudit(bizId, ctx.uid, 'ONBOARDING_COMPLETE', 'business_settings', bizId, {
      businessType,
      inventoryEnabled,
      billingMode,
      enabledModules,
    });
    broadcastToBusiness(bizId, 'settings', 'update');
    res.json({
      ok: true,
      businessType,
      inventoryEnabled,
      billingMode,
      onboardingCompleted: true,
      selectedTemplate: businessType,
      enabledModules,
    });
  } catch (err) {
    console.error('POST /api/onboarding/complete failed:', err);
    res.status(500).json({ error: 'Failed to save business configuration.' });
  }
});

apiRouter.patch('/settings/business-config', requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const schema = z.object({
    businessType: z.enum(BUSINESS_TYPE_KEYS as [BusinessTypeKey, ...BusinessTypeKey[]]).optional(),
    inventoryEnabled: z.boolean().optional(),
    enabledModules: z.array(z.string().max(40)).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid business configuration.' });
    return;
  }
  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;

  try {
    const current = await getBusinessConfigFlags(bizId);
    const nextType = parsed.data.businessType ?? current.businessType;
    const nextInventory = parsed.data.inventoryEnabled ?? current.inventoryEnabled;
    const nextMode = nextInventory ? 'stock' : 'billing_only';
    const def = getBusinessTypeDefinition(nextType);
    const modeChanged = nextInventory !== current.inventoryEnabled || nextType !== current.businessType;

    // Never delete existing inventory or stock_movements rows when switching modes — preserve all history safely.
    const nextModules = normalizeEnabledModules(
      parsed.data.enabledModules ?? (modeChanged ? getDefaultModules(nextType, nextInventory) : current.enabledModules),
      nextType,
      nextInventory
    );

    await db.transaction(async (tx) => {
      if (nextType !== current.businessType) {
        await tx
          .update(businesses)
          .set({ category: def.businessCategory, updatedAt: new Date() })
          .where(eq(businesses.id, bizId));
      }
      await tx
        .update(businessSettings)
        .set({
          businessType: nextType,
          inventoryEnabled: nextInventory,
          billingMode: nextMode,
          selectedTemplate: nextType,
          enabledModulesJson: nextModules,
          onboardingCompleted: true,
          updatedAt: new Date(),
        })
        .where(eq(businessSettings.businessId, bizId));
    });

    if (nextType !== current.businessType) {
      try {
        await seedIndustryDefaults(bizId, [def.industryKey]);
      } catch (seedErr) {
        console.warn('Industry defaults refresh skipped:', seedErr);
      }
    }

    await writeAudit(bizId, ctx.uid, 'UPDATE_BUSINESS_CONFIG', 'business_settings', bizId, {
      previousType: current.businessType,
      nextType,
      previousInventoryEnabled: current.inventoryEnabled,
      nextInventoryEnabled: nextInventory,
      enabledModules: nextModules,
    });
    broadcastToBusiness(bizId, 'settings', 'update');
    res.json({
      ok: true,
      businessType: nextType,
      inventoryEnabled: nextInventory,
      billingMode: nextMode,
      selectedTemplate: nextType,
      enabledModules: nextModules,
    });
  } catch (err) {
    console.error('PATCH /api/settings/business-config failed:', err);
    res.status(500).json({ error: 'Failed to update business configuration.' });
  }
});

// Legacy /api/migrate moved to modular src/server/migrationRoutes.ts
