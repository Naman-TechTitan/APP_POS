import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { and, desc, eq, gt, ilike, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  adminAuditLogs,
  adminSessions,
  adminUsers,
  branches,
  businesses,
  businessFeaturePermissions,
  businessSettings,
  devicePairingRequests,
  devices,
  deviceSessions,
  employees,
  userActivityLogs,
  users,
} from '../db/schema.ts';
import {
  ALL_FEATURE_KEYS,
  FEATURE_MODULES,
  FEATURE_PRESETS,
  formatBusinessCode,
  type FeatureKey,
} from '../config/features.ts';
import {
  ensureFeatureCatalogSeeded,
  getBusinessFeatures,
  invalidateBusinessFeatureCache,
  seedBusinessFeatures,
} from './featureService.ts';
import { broadcastToBusiness, disconnectDeviceSocket, getOnlineDeviceKeys } from './realtime.ts';

export const adminRouter = express.Router();

const adminAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many admin authentication attempts. Please try again later.' },
});

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

interface AdminRequest extends Request {
  adminUser?: {
    id: number;
    email: string;
    displayName: string;
    role: string;
    mfaEnabled: boolean;
    sessionId: number;
  };
}

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function getClientIp(req: Request): string {
  return String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
}

// Scrypt salted password hashing (no external native dependency)
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

// Pure Node crypto RFC 6238 TOTP helper for optional Super Admin MFA
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateBase32Secret(bytes = 20): string {
  const buf = crypto.randomBytes(bytes);
  let bits = '';
  for (const byte of buf) bits += byte.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    out += BASE32_ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  }
  return out;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx >= 0) bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function computeTotp(secret: string, stepOffset = 0): string {
  const key = decodeBase32(secret);
  const counter = Math.floor(Date.now() / 30000) + stepOffset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

function verifyTotp(secret: string, code: string): boolean {
  const clean = code.replace(/\D/g, '');
  if (clean.length !== 6) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = computeTotp(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

async function writeAdminAudit(
  admin: { id: number; email: string } | null,
  action: string,
  targetBusiness: { id: number; name: string } | null,
  entityType: string,
  previousValue: Record<string, unknown> | null,
  newValue: Record<string, unknown> | null,
  ipAddress: string
) {
  try {
    await db.insert(adminAuditLogs).values({
      adminUserId: admin?.id ?? null,
      adminEmail: admin?.email ?? 'env-super-admin',
      action,
      targetBusinessId: targetBusiness?.id ?? null,
      targetBusinessName: targetBusiness?.name ?? '',
      entityType,
      previousValue,
      newValue,
      ipAddress,
    });
  } catch (err) {
    console.error('Admin audit log failed:', err);
  }
}

async function issueAdminSession(adminUserId: number, req: Request): Promise<string> {
  const rawToken = `sba_${crypto.randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(adminSessions).values({
    adminUserId,
    tokenHash: sha256(rawToken),
    ipAddress: getClientIp(req),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    expiresAt,
  });
  return rawToken;
}

async function requireSuperAdmin(req: AdminRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Super Admin authentication required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Empty admin session token.' });
    return;
  }
  try {
    const tokenHash = sha256(token);
    const now = new Date();
    const rows = await db
      .select({
        sessionId: adminSessions.id,
        expiresAt: adminSessions.expiresAt,
        revokedAt: adminSessions.revokedAt,
        id: adminUsers.id,
        email: adminUsers.email,
        displayName: adminUsers.displayName,
        role: adminUsers.role,
        mfaEnabled: adminUsers.mfaEnabled,
        isActive: adminUsers.isActive,
      })
      .from(adminSessions)
      .innerJoin(adminUsers, eq(adminSessions.adminUserId, adminUsers.id))
      .where(
        and(
          eq(adminSessions.tokenHash, tokenHash),
          isNull(adminSessions.revokedAt),
          gt(adminSessions.expiresAt, now)
        )
      )
      .limit(1);

    const row = rows[0];
    if (!row || !row.isActive || row.role !== 'super_admin') {
      res.status(401).json({ error: 'Invalid or expired Super Admin session.' });
      return;
    }

    req.adminUser = {
      id: row.id,
      email: row.email,
      displayName: row.displayName,
      role: row.role,
      mfaEnabled: row.mfaEnabled,
      sessionId: row.sessionId,
    };
    next();
  } catch (err) {
    console.error('Super Admin auth check error:', err);
    res.status(401).json({ error: 'Super Admin authentication failed.' });
  }
}

// ─── Public Admin Auth Routes ─────────────────────────────────────────────────
adminRouter.get('/auth/status', async (_req, res) => {
  try {
    const envPasscodeSet = Boolean((process.env.SUPER_ADMIN_PASSCODE || '').trim());
    const [{ cnt }] = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(adminUsers);
    res.json({
      setupRequired: !envPasscodeSet && (cnt ?? 0) === 0,
      envPasscodeActive: envPasscodeSet,
      adminCount: cnt ?? 0,
    });
  } catch (err) {
    console.error('GET /api/admin/auth/status failed:', err);
    res.status(500).json({ error: 'Unable to check admin setup status.' });
  }
});

// One-time first-run setup (locks permanently once claimed OR when SUPER_ADMIN_PASSCODE env is set)
adminRouter.post('/auth/setup', adminAuthLimiter, async (req, res) => {
  const envPasscodeSet = Boolean((process.env.SUPER_ADMIN_PASSCODE || '').trim());
  if (envPasscodeSet) {
    res.status(403).json({ error: 'Super Admin passcode is configured via environment secret. Sign in directly.' });
    return;
  }
  const schema = z.object({
    email: z.string().email().max(160),
    displayName: z.string().min(2).max(100),
    password: z.string().min(10, 'Password must be at least 10 characters.').max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid setup details.' });
    return;
  }

  try {
    const created = await db.transaction(async (tx) => {
      const [{ cnt }] = await tx.select({ cnt: sql<number>`count(*)::int` }).from(adminUsers);
      if ((cnt ?? 0) > 0) return null;
      const [row] = await tx
        .insert(adminUsers)
        .values({
          email: parsed.data.email.trim().toLowerCase(),
          displayName: parsed.data.displayName.trim(),
          passwordHash: hashPassword(parsed.data.password),
          role: 'super_admin',
          isActive: true,
          lastLoginAt: new Date(),
        })
        .returning();
      return row;
    });

    if (!created) {
      res.status(403).json({ error: 'Super Admin account has already been claimed. Please sign in.' });
      return;
    }

    await ensureFeatureCatalogSeeded();
    const token = await issueAdminSession(created.id, req);
    await writeAdminAudit(
      { id: created.id, email: created.email },
      'SUPER_ADMIN_CLAIMED',
      null,
      'admin',
      null,
      { email: created.email },
      getClientIp(req)
    );

    res.status(201).json({
      token,
      admin: {
        id: created.id,
        email: created.email,
        displayName: created.displayName,
        role: created.role,
        mfaEnabled: created.mfaEnabled,
      },
    });
  } catch (err) {
    console.error('POST /api/admin/auth/setup failed:', err);
    res.status(500).json({ error: 'Failed to create Super Admin account.' });
  }
});

adminRouter.post('/auth/login', adminAuthLimiter, async (req, res) => {
  const schema = z.object({
    email: z.string().email().max(160),
    password: z.string().min(1).max(128),
    mfaCode: z.string().max(10).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const envPasscode = (process.env.SUPER_ADMIN_PASSCODE || '').trim();

  try {
    let adminRow = (
      await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1)
    )[0];

    let authenticated = false;
    if (envPasscode) {
      const a = Buffer.from(parsed.data.password);
      const b = Buffer.from(envPasscode);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        authenticated = true;
        if (!adminRow) {
          [adminRow] = await db
            .insert(adminUsers)
            .values({
              email,
              displayName: 'Platform Admin',
              passwordHash: hashPassword(envPasscode),
              role: 'super_admin',
              isActive: true,
              lastLoginAt: new Date(),
            })
            .returning();
        }
      }
    } else if (adminRow && adminRow.isActive) {
      authenticated = verifyPassword(parsed.data.password, adminRow.passwordHash);
    }

    if (!authenticated || !adminRow || !adminRow.isActive) {
      res.status(401).json({ error: 'Invalid Super Admin credentials.' });
      return;
    }

    if (adminRow.mfaEnabled && adminRow.mfaSecret) {
      if (!parsed.data.mfaCode) {
        res.status(200).json({ mfaRequired: true });
        return;
      }
      if (!verifyTotp(adminRow.mfaSecret, parsed.data.mfaCode)) {
        res.status(401).json({ error: 'Invalid 6-digit MFA verification code.' });
        return;
      }
    }

    await db.update(adminUsers).set({ lastLoginAt: new Date() }).where(eq(adminUsers.id, adminRow.id));
    await ensureFeatureCatalogSeeded();
    const token = await issueAdminSession(adminRow.id, req);

    await writeAdminAudit(
      { id: adminRow.id, email: adminRow.email },
      'ADMIN_LOGIN',
      null,
      'admin',
      null,
      { email: adminRow.email },
      getClientIp(req)
    );

    res.json({
      token,
      admin: {
        id: adminRow.id,
        email: adminRow.email,
        displayName: adminRow.displayName,
        role: adminRow.role,
        mfaEnabled: adminRow.mfaEnabled,
      },
    });
  } catch (err) {
    console.error('POST /api/admin/auth/login failed:', err);
    res.status(500).json({ error: 'Admin sign-in failed.' });
  }
});

// ─── All Routes Below Require Verified Super Admin Session ────────────────────
adminRouter.use(requireSuperAdmin);

adminRouter.get('/auth/me', (req: AdminRequest, res) => {
  res.json({ admin: req.adminUser });
});

adminRouter.post('/auth/logout', async (req: AdminRequest, res) => {
  try {
    if (req.adminUser?.sessionId) {
      await db
        .update(adminSessions)
        .set({ revokedAt: new Date() })
        .where(eq(adminSessions.id, req.adminUser.sessionId));
    }
    res.json({ ok: true });
  } catch {
    res.json({ ok: true });
  }
});

adminRouter.post('/auth/mfa/setup', async (req: AdminRequest, res) => {
  const secret = generateBase32Secret();
  const issuer = 'SmartBill Admin';
  const label = encodeURIComponent(`${issuer}:${req.adminUser!.email}`);
  const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`;
  await db
    .update(adminUsers)
    .set({ mfaSecret: secret, mfaEnabled: false, updatedAt: new Date() })
    .where(eq(adminUsers.id, req.adminUser!.id));
  res.json({ secret, otpauthUrl });
});

adminRouter.post('/auth/mfa/enable', async (req: AdminRequest, res) => {
  const code = String(req.body?.code ?? '');
  const row = (await db.select().from(adminUsers).where(eq(adminUsers.id, req.adminUser!.id)).limit(1))[0];
  if (!row?.mfaSecret || !verifyTotp(row.mfaSecret, code)) {
    res.status(400).json({ error: 'Invalid verification code. Please check your authenticator app.' });
    return;
  }
  await db
    .update(adminUsers)
    .set({ mfaEnabled: true, updatedAt: new Date() })
    .where(eq(adminUsers.id, req.adminUser!.id));
  await writeAdminAudit(req.adminUser!, 'MFA_ENABLED', null, 'admin', { mfaEnabled: false }, { mfaEnabled: true }, getClientIp(req));
  res.json({ ok: true, mfaEnabled: true });
});

adminRouter.post('/auth/mfa/disable', async (req: AdminRequest, res) => {
  await db
    .update(adminUsers)
    .set({ mfaEnabled: false, mfaSecret: '', updatedAt: new Date() })
    .where(eq(adminUsers.id, req.adminUser!.id));
  await writeAdminAudit(req.adminUser!, 'MFA_DISABLED', null, 'admin', { mfaEnabled: true }, { mfaEnabled: false }, getClientIp(req));
  res.json({ ok: true, mfaEnabled: false });
});

// ─── Main Super Admin Dashboard (Real PostgreSQL Metrics) ─────────────────────
adminRouter.get('/dashboard', async (_req, res) => {
  try {
    await ensureFeatureCatalogSeeded();
    const now = new Date();
    const [
      bizRows,
      userCountRow,
      devRows,
      pendingPairsRow,
      permRows,
      recentAudits,
    ] = await Promise.all([
      db.select().from(businesses).orderBy(desc(businesses.createdAt)),
      db.select({ cnt: sql<number>`count(*)::int` }).from(users),
      db.select({ id: devices.id, businessId: devices.businessId, deviceKey: devices.deviceKey, isRevoked: devices.isRevoked }).from(devices),
      db
        .select({ cnt: sql<number>`count(*)::int` })
        .from(devicePairingRequests)
        .where(and(eq(devicePairingRequests.status, 'pending_approval'), gt(devicePairingRequests.expiresAt, now))),
      db
        .select({ businessId: businessFeaturePermissions.businessId, featureKey: businessFeaturePermissions.featureKey, enabled: businessFeaturePermissions.enabled })
        .from(businessFeaturePermissions),
      db.select().from(adminAuditLogs).orderBy(desc(adminAuditLogs.createdAt)).limit(20),
    ]);

    const totalBusinesses = bizRows.length;
    const activeBusinesses = bizRows.filter((b) => b.status === 'Active').length;
    const inactiveBusinesses = bizRows.filter((b) => b.status === 'Inactive').length;
    const suspendedBusinesses = bizRows.filter((b) => b.status === 'Suspended').length;

    // Count currently active WebSocket-connected devices across all tenants
    let activeDevices = 0;
    const onlineCache = new Map<number, Set<string>>();
    for (const d of devRows) {
      if (d.isRevoked) continue;
      let set = onlineCache.get(d.businessId);
      if (!set) {
        set = new Set(getOnlineDeviceKeys(d.businessId));
        onlineCache.set(d.businessId, set);
      }
      if (set.has(d.deviceKey)) activeDevices += 1;
    }

    // Count businesses using each feature
    const permMap = new Map<number, Map<string, boolean>>();
    for (const p of permRows) {
      let m = permMap.get(p.businessId);
      if (!m) {
        m = new Map();
        permMap.set(p.businessId, m);
      }
      m.set(p.featureKey, p.enabled);
    }

    const featureAdoption = FEATURE_MODULES.map((mod) => {
      let enabledCount = 0;
      for (const b of bizRows) {
        const m = permMap.get(b.id);
        const isEnabled = m ? (m.get(mod.key) ?? mod.defaultEnabled) : mod.defaultEnabled;
        if (isEnabled) enabledCount += 1;
      }
      return {
        key: mod.key,
        name: mod.name,
        category: mod.category,
        enabledCount,
        totalBusinesses,
      };
    });

    res.json({
      stats: {
        totalBusinesses,
        activeBusinesses,
        inactiveBusinesses,
        suspendedBusinesses,
        totalUsers: userCountRow[0]?.cnt ?? 0,
        totalDevices: devRows.filter((d) => !d.isRevoked).length,
        activeDevices,
        pendingApprovals: pendingPairsRow[0]?.cnt ?? 0,
      },
      featureAdoption,
      newRegistrations: bizRows.slice(0, 8).map((b) => ({
        id: b.id,
        businessCode: b.businessCode || formatBusinessCode(b.id),
        name: b.name,
        ownerName: b.ownerName || b.email.split('@')[0] || 'Owner',
        city: b.city,
        status: b.status,
        createdAt: b.createdAt,
      })),
      recentActivity: recentAudits,
    });
  } catch (err) {
    console.error('GET /api/admin/dashboard failed:', err);
    res.status(500).json({ error: 'Failed to load platform dashboard metrics.' });
  }
});

// ─── Feature Modules Catalog & Presets ────────────────────────────────────────
adminRouter.get('/features/catalog', async (_req, res) => {
  await ensureFeatureCatalogSeeded();
  res.json({ modules: FEATURE_MODULES, presets: FEATURE_PRESETS });
});

// ─── Business Directory ───────────────────────────────────────────────────────
adminRouter.get('/businesses', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const statusFilter = String(req.query.status ?? '').trim();

  try {
    await ensureFeatureCatalogSeeded();
    const conditions = [];
    if (statusFilter && ['Active', 'Inactive', 'Suspended'].includes(statusFilter)) {
      conditions.push(eq(businesses.status, statusFilter));
    }
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(businesses.name, pattern),
          ilike(businesses.businessCode, pattern),
          ilike(businesses.ownerName, pattern),
          ilike(businesses.phone, pattern),
          ilike(businesses.email, pattern)
        )
      );
    }

    const bizRows = conditions.length
      ? await db.select().from(businesses).where(and(...conditions)).orderBy(desc(businesses.createdAt))
      : await db.select().from(businesses).orderBy(desc(businesses.createdAt));

    const now = new Date();
    const [empCounts, devRows, branchRows, settRows, pendingPairs, permRows] = await Promise.all([
      db
        .select({ businessId: employees.businessId, cnt: sql<number>`count(*)::int` })
        .from(employees)
        .groupBy(employees.businessId),
      db
        .select({
          businessId: devices.businessId,
          deviceKey: devices.deviceKey,
          isRevoked: devices.isRevoked,
        })
        .from(devices),
      db
        .select({
          businessId: branches.businessId,
          status: branches.status,
        })
        .from(branches),
      db
        .select({
          businessId: businessSettings.businessId,
          deviceLimit: businessSettings.deviceLimit,
          branchLimit: businessSettings.branchLimit,
        })
        .from(businessSettings),
      db
        .select({ businessId: devicePairingRequests.businessId, cnt: sql<number>`count(*)::int` })
        .from(devicePairingRequests)
        .where(and(eq(devicePairingRequests.status, 'pending_approval'), gt(devicePairingRequests.expiresAt, now)))
        .groupBy(devicePairingRequests.businessId),
      db.select().from(businessFeaturePermissions),
    ]);

    const empMap = new Map(empCounts.map((r) => [r.businessId, r.cnt]));
    const settMap = new Map(settRows.map((r) => [r.businessId, r]));
    const pendingMap = new Map(pendingPairs.map((r) => [r.businessId, r.cnt]));
    const permByBiz = new Map<number, Record<string, boolean>>();
    for (const p of permRows) {
      const map = permByBiz.get(p.businessId) ?? {};
      map[p.featureKey] = p.enabled;
      permByBiz.set(p.businessId, map);
    }

    const items = bizRows.map((b) => {
      const rawPerms = permByBiz.get(b.id);
      const enabledCount = rawPerms
        ? ALL_FEATURE_KEYS.filter((k) => rawPerms[k] !== false).length
        : ALL_FEATURE_KEYS.length;
      const bBranches = branchRows.filter((br) => br.businessId === b.id);
      const activeBranchCount = bBranches.filter((br) => (br.status || 'Active') === 'Active').length;
      const inactiveBranchCount = bBranches.length - activeBranchCount;

      const bDevs = devRows.filter((d) => d.businessId === b.id && !d.isRevoked);
      const onlineSet = new Set(getOnlineDeviceKeys(b.id));
      const activeDevices = bDevs.filter((d) => onlineSet.has(d.deviceKey)).length;
      const offlineDevices = Math.max(0, bDevs.length - activeDevices);
      const sett = settMap.get(b.id);

      return {
        ...b,
        businessCode: b.businessCode || formatBusinessCode(b.id),
        employeeCount: empMap.get(b.id) ?? 0,
        deviceCount: bDevs.length,
        activeDevices,
        offlineDevices,
        pendingApprovals: pendingMap.get(b.id) ?? 0,
        deviceLimit: sett?.deviceLimit ?? 10,
        branchCount: bBranches.length,
        activeBranchCount,
        inactiveBranchCount,
        branchLimit: sett?.branchLimit ?? 5,
        enabledFeaturesCount: enabledCount,
        totalFeaturesCount: ALL_FEATURE_KEYS.length,
      };
    });

    res.json({ businesses: items });
  } catch (err) {
    console.error('GET /api/admin/businesses failed:', err);
    res.status(500).json({ error: 'Failed to load business directory.' });
  }
});

// Create a new isolated business tenant (without touching other tenants)
adminRouter.post('/businesses', async (req: AdminRequest, res) => {
  const schema = z.object({
    name: z.string().min(2).max(160),
    category: z.string().max(80).optional().default('Retail'),
    ownerName: z.string().min(2).max(120),
    email: z.string().email().max(160),
    phone: z.string().max(30).optional().default(''),
    address: z.string().max(250).optional().default(''),
    city: z.string().max(80).optional().default(''),
    state: z.string().max(80).optional().default(''),
    pinCode: z.string().max(20).optional().default(''),
    gstin: z.string().max(25).optional().default(''),
    presetId: z.enum(['billing_only', 'inventory_only', 'billing_inventory', 'billing_crm', 'complete_suite']).optional().default('complete_suite'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid business details.' });
    return;
  }

  try {
    const preset = FEATURE_PRESETS.find((p) => p.id === parsed.data.presetId);
    const enabledSet = new Set<string>(preset ? preset.enabledKeys : ALL_FEATURE_KEYS);

    const created = await db.transaction(async (tx) => {
      const [biz] = await tx
        .insert(businesses)
        .values({
          name: parsed.data.name.trim(),
          category: parsed.data.category.trim(),
          ownerUid: `pending:${crypto.randomUUID()}`,
          ownerName: parsed.data.ownerName.trim(),
          email: parsed.data.email.trim().toLowerCase(),
          phone: parsed.data.phone.trim(),
          address: parsed.data.address.trim(),
          city: parsed.data.city.trim(),
          state: parsed.data.state.trim(),
          pinCode: parsed.data.pinCode.trim(),
          gstin: parsed.data.gstin.trim().toUpperCase(),
          status: 'Active',
        })
        .returning();

      const code = formatBusinessCode(biz.id);
      const [updatedBiz] = await tx
        .update(businesses)
        .set({ businessCode: code })
        .where(eq(businesses.id, biz.id))
        .returning();

      await tx.insert(businessSettings).values({ businessId: biz.id });
      const [branch] = await tx
        .insert(branches)
        .values({
          businessId: biz.id,
          branchCode: `${code}-BR-001`,
          name: 'Main Store',
          city: parsed.data.city.trim(),
          location: parsed.data.city.trim(),
          address: parsed.data.address.trim(),
          phone: parsed.data.phone.trim(),
          managerName: parsed.data.ownerName.trim(),
          gstin: parsed.data.gstin.trim().toUpperCase(),
          status: 'Active',
          isPrimary: true,
        })
        .returning();

      await tx.insert(employees).values({
        businessId: biz.id,
        branchId: branch.id,
        employeeCode: 'EMP-001',
        name: parsed.data.ownerName.trim(),
        email: parsed.data.email.trim().toLowerCase(),
        phone: parsed.data.phone.trim(),
        role: 'Owner',
        shift: 'Full Day',
        status: 'On Duty',
        inviteStatus: 'Pending',
      });

      return updatedBiz;
    });

    await seedBusinessFeatures(created.id, enabledSet);
    await writeAdminAudit(
      req.adminUser!,
      'BUSINESS_CREATED',
      { id: created.id, name: created.name },
      'business',
      null,
      { businessCode: created.businessCode, name: created.name, presetId: parsed.data.presetId },
      getClientIp(req)
    );

    res.status(201).json({ business: created });
  } catch (err) {
    console.error('POST /api/admin/businesses failed:', err);
    res.status(500).json({ error: 'Failed to create business tenant.' });
  }
});

// ─── Individual Business Profile (Metadata & Controls — no business data dump) ─
adminRouter.get('/businesses/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid business ID.' });
    return;
  }
  try {
    const [biz] = await db.select().from(businesses).where(eq(businesses.id, id)).limit(1);
    if (!biz) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    const onlineKeys = new Set(getOnlineDeviceKeys(id));
    const now = new Date();
    const [settRows, branchRows, empRows, devRows, pendingPairCount, features, auditRows, activityRows] = await Promise.all([
      db.select().from(businessSettings).where(eq(businessSettings.businessId, id)).limit(1),
      db
        .select({
          id: branches.id,
          branchCode: branches.branchCode,
          name: branches.name,
          city: branches.city,
          location: branches.location,
          phone: branches.phone,
          managerName: branches.managerName,
          status: branches.status,
          isPrimary: branches.isPrimary,
          createdAt: branches.createdAt,
        })
        .from(branches)
        .where(eq(branches.businessId, id))
        .orderBy(branches.isPrimary, branches.id),
      db
        .select({
          id: employees.id,
          employeeCode: employees.employeeCode,
          name: employees.name,
          email: employees.email,
          phone: employees.phone,
          role: employees.role,
          status: employees.status,
          inviteStatus: employees.inviteStatus,
          createdAt: employees.createdAt,
        })
        .from(employees)
        .where(eq(employees.businessId, id))
        .orderBy(employees.id),
      db
        .select({
          id: devices.id,
          branchId: devices.branchId,
          name: devices.name,
          type: devices.type,
          os: devices.os,
          browser: devices.browser,
          employeeName: devices.employeeName,
          deviceKey: devices.deviceKey,
          status: devices.status,
          syncStatus: devices.syncStatus,
          isRevoked: devices.isRevoked,
          lastActiveAt: devices.lastActiveAt,
          firstConnectedAt: devices.firstConnectedAt,
        })
        .from(devices)
        .where(eq(devices.businessId, id))
        .orderBy(desc(devices.lastActiveAt)),
      db
        .select({ cnt: sql<number>`count(*)::int` })
        .from(devicePairingRequests)
        .where(and(eq(devicePairingRequests.businessId, id), eq(devicePairingRequests.status, 'pending_approval'), gt(devicePairingRequests.expiresAt, now))),
      getBusinessFeatures(id),
      db
        .select()
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.targetBusinessId, id))
        .orderBy(desc(adminAuditLogs.createdAt))
        .limit(50),
      db
        .select()
        .from(userActivityLogs)
        .where(eq(userActivityLogs.businessId, id))
        .orderBy(desc(userActivityLogs.createdAt))
        .limit(50),
    ]);

    const enrichedDevices = devRows.map((d) => ({
      ...d,
      online: !d.isRevoked && onlineKeys.has(d.deviceKey),
      status: d.isRevoked ? 'Revoked' : onlineKeys.has(d.deviceKey) ? 'Online' : 'Offline',
    }));

    const bizCode = biz.businessCode || formatBusinessCode(biz.id);
    const enrichedBranches = branchRows.map((br) => {
      const brDevs = enrichedDevices.filter((d) => d.branchId === br.id && !d.isRevoked);
      const onlineCount = brDevs.filter((d) => d.online).length;
      return {
        ...br,
        branchCode: br.branchCode || `${bizCode}-BR-${String(br.id).padStart(3, '0')}`,
        status: br.status || 'Active',
        deviceCount: brDevs.length,
        onlineDeviceCount: onlineCount,
        offlineDeviceCount: Math.max(0, brDevs.length - onlineCount),
        devices: brDevs,
      };
    });

    const activeBranchCount = enrichedBranches.filter((b) => b.status === 'Active').length;
    const activeRegisteredDevices = enrichedDevices.filter((d) => !d.isRevoked).length;
    const deviceLimit = settRows[0]?.deviceLimit ?? 10;
    const branchLimit = settRows[0]?.branchLimit ?? 5;
    const overLimitWarnings: string[] = [];
    if (activeBranchCount > branchLimit) {
      overLimitWarnings.push(`Active branches (${activeBranchCount}) exceed the branch limit (${branchLimit}). Existing branches stay active until you adjust them.`);
    }
    if (activeRegisteredDevices > deviceLimit) {
      overLimitWarnings.push(`Registered devices (${activeRegisteredDevices}) exceed the device limit (${deviceLimit}). Existing devices are NOT auto-disconnected.`);
    }

    res.json({
      business: { ...biz, businessCode: bizCode },
      settings: settRows[0]
        ? {
            invoicePrefix: settRows[0].invoicePrefix,
            deviceLimit,
            branchLimit,
            allowOversell: settRows[0].allowOversell,
            upiId: settRows[0].upiId,
          }
        : null,
      branchSummary: {
        totalBranches: enrichedBranches.length,
        activeBranches: activeBranchCount,
        inactiveBranches: enrichedBranches.length - activeBranchCount,
        branchLimit,
        totalDevices: activeRegisteredDevices,
        onlineDevices: enrichedDevices.filter((d) => d.online).length,
        offlineDevices: enrichedDevices.filter((d) => !d.isRevoked && !d.online).length,
        pendingApprovals: pendingPairCount[0]?.cnt ?? 0,
        deviceLimit,
      },
      overLimitWarnings,
      branches: enrichedBranches,
      employees: empRows,
      devices: enrichedDevices,
      features,
      featureCatalog: FEATURE_MODULES,
      presets: FEATURE_PRESETS,
      adminAuditLogs: auditRows,
      userActivityLogs: activityRows,
    });
  } catch (err) {
    console.error('GET /api/admin/businesses/:id failed:', err);
    res.status(500).json({ error: 'Failed to load business profile.' });
  }
});

// Edit business details
adminRouter.patch('/businesses/:id', async (req: AdminRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    name: z.string().min(2).max(160).optional(),
    category: z.string().max(80).optional(),
    ownerName: z.string().max(120).optional(),
    phone: z.string().max(30).optional(),
    email: z.string().max(160).optional(),
    address: z.string().max(250).optional(),
    city: z.string().max(80).optional(),
    state: z.string().max(80).optional(),
    pinCode: z.string().max(20).optional(),
    gstin: z.string().max(25).optional(),
    deviceLimit: z.number().int().min(1).max(200).optional(),
    branchLimit: z.number().int().min(1).max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid business update.' });
    return;
  }

  try {
    const [existing] = await db.select().from(businesses).where(eq(businesses.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) patch.name = parsed.data.name.trim();
    if (parsed.data.category !== undefined) patch.category = parsed.data.category.trim();
    if (parsed.data.ownerName !== undefined) patch.ownerName = parsed.data.ownerName.trim();
    if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone.trim();
    if (parsed.data.email !== undefined) patch.email = parsed.data.email.trim().toLowerCase();
    if (parsed.data.address !== undefined) patch.address = parsed.data.address.trim();
    if (parsed.data.city !== undefined) patch.city = parsed.data.city.trim();
    if (parsed.data.state !== undefined) patch.state = parsed.data.state.trim();
    if (parsed.data.pinCode !== undefined) patch.pinCode = parsed.data.pinCode.trim();
    if (parsed.data.gstin !== undefined) patch.gstin = parsed.data.gstin.trim().toUpperCase();

    const [updated] = await db.update(businesses).set(patch).where(eq(businesses.id, id)).returning();

    const settingsPatch: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.deviceLimit !== undefined) settingsPatch.deviceLimit = parsed.data.deviceLimit;
    if (parsed.data.branchLimit !== undefined) settingsPatch.branchLimit = parsed.data.branchLimit;
    if (Object.keys(settingsPatch).length > 1) {
      await db
        .update(businessSettings)
        .set(settingsPatch)
        .where(eq(businessSettings.businessId, id));
    }

    // Non-destructive over-limit warnings (never auto-disconnect existing devices/branches)
    const [activeBrRes, activeDevRes, currentSettRows] = await Promise.all([
      db.select({ cnt: sql<number>`count(*)::int` }).from(branches).where(and(eq(branches.businessId, id), eq(branches.status, 'Active'))),
      db.select({ cnt: sql<number>`count(*)::int` }).from(devices).where(and(eq(devices.businessId, id), eq(devices.isRevoked, false))),
      db.select({ deviceLimit: businessSettings.deviceLimit, branchLimit: businessSettings.branchLimit }).from(businessSettings).where(eq(businessSettings.businessId, id)).limit(1),
    ]);
    const effBranchLimit = currentSettRows[0]?.branchLimit ?? 5;
    const effDeviceLimit = currentSettRows[0]?.deviceLimit ?? 10;
    const activeBrCount = activeBrRes[0]?.cnt ?? 0;
    const activeDevCount = activeDevRes[0]?.cnt ?? 0;
    const overLimitWarnings: string[] = [];
    if (activeBrCount > effBranchLimit) {
      overLimitWarnings.push(`Active branches (${activeBrCount}) exceed new branch limit (${effBranchLimit}). Existing branches remain active.`);
    }
    if (activeDevCount > effDeviceLimit) {
      overLimitWarnings.push(`Registered devices (${activeDevCount}) exceed new device limit (${effDeviceLimit}). Existing devices were NOT disconnected.`);
    }

    await writeAdminAudit(
      req.adminUser!,
      'BUSINESS_UPDATED',
      { id: updated.id, name: updated.name },
      'business',
      { name: existing.name, phone: existing.phone, city: existing.city, gstin: existing.gstin },
      { ...parsed.data },
      getClientIp(req)
    );

    broadcastToBusiness(id, 'settings', 'update');
    res.json({ business: updated, overLimitWarnings, branchLimit: effBranchLimit, deviceLimit: effDeviceLimit });
  } catch (err) {
    console.error('PATCH /api/admin/businesses/:id failed:', err);
    res.status(500).json({ error: 'Failed to update business.' });
  }
});

// Activate / Deactivate an individual branch (non-destructive; never deletes branch data)
adminRouter.patch('/businesses/:id/branches/:branchId/status', async (req: AdminRequest, res) => {
  const id = Number(req.params.id);
  const branchId = Number(req.params.branchId);
  const schema = z.object({ status: z.enum(['Active', 'Inactive']) });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !Number.isInteger(branchId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid branch status request.' });
    return;
  }
  try {
    const [existing] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, branchId), eq(branches.businessId, id)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Branch not found for this business.' });
      return;
    }
    if (existing.isPrimary && parsed.data.status === 'Inactive') {
      res.status(400).json({ error: 'Primary branch cannot be deactivated.' });
      return;
    }
    const [updated] = await db
      .update(branches)
      .set({ status: parsed.data.status, updatedAt: new Date() })
      .where(and(eq(branches.id, branchId), eq(branches.businessId, id)))
      .returning();

    await writeAdminAudit(
      req.adminUser!,
      'BRANCH_STATUS_UPDATED',
      { id, name: existing.name },
      'branch',
      { branchId, status: existing.status },
      { branchId, status: parsed.data.status },
      getClientIp(req)
    );
    broadcastToBusiness(id, 'branches', 'update', branchId);
    res.json({ branch: updated });
  } catch (err) {
    console.error('PATCH /api/admin/businesses/:id/branches/:branchId/status failed:', err);
    res.status(500).json({ error: 'Failed to update branch status.' });
  }
});

// Activate / Deactivate / Suspend / Restore Business Account (never deletes data!)
adminRouter.post('/businesses/:id/status', async (req: AdminRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    status: z.enum(['Active', 'Inactive', 'Suspended']),
    reason: z.string().max(300).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid status update.' });
    return;
  }

  try {
    const [existing] = await db.select().from(businesses).where(eq(businesses.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    const [updated] = await db
      .update(businesses)
      .set({
        status: parsed.data.status,
        suspendedReason: parsed.data.status === 'Suspended' ? parsed.data.reason.trim() : '',
        suspendedAt: parsed.data.status === 'Suspended' ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(businesses.id, id))
      .returning();

    // Immediately disconnect active devices when suspended/deactivated
    if (parsed.data.status !== 'Active') {
      const activeDevs = await db
        .select({ deviceKey: devices.deviceKey })
        .from(devices)
        .where(eq(devices.businessId, id));
      for (const d of activeDevs) {
        disconnectDeviceSocket(id, d.deviceKey, `Business account ${parsed.data.status.toLowerCase()}`);
      }
    }

    await writeAdminAudit(
      req.adminUser!,
      `BUSINESS_${parsed.data.status.toUpperCase()}`,
      { id: updated.id, name: updated.name },
      'account_status',
      { status: existing.status, reason: existing.suspendedReason },
      { status: updated.status, reason: updated.suspendedReason },
      getClientIp(req)
    );

    res.json({ business: updated });
  } catch (err) {
    console.error('POST /api/admin/businesses/:id/status failed:', err);
    res.status(500).json({ error: 'Failed to update business status.' });
  }
});

// Reset Login Access (expires all active sessions without deleting business records)
adminRouter.post('/businesses/:id/reset-access', async (req: AdminRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid business ID.' });
    return;
  }
  try {
    const [biz] = await db.select().from(businesses).where(eq(businesses.id, id)).limit(1);
    if (!biz) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    await db
      .update(deviceSessions)
      .set({ status: 'expired' })
      .where(eq(deviceSessions.businessId, id));

    const activeDevs = await db
      .select({ deviceKey: devices.deviceKey })
      .from(devices)
      .where(eq(devices.businessId, id));
    for (const d of activeDevs) {
      disconnectDeviceSocket(id, d.deviceKey, 'Access reset by platform administrator');
    }

    await writeAdminAudit(
      req.adminUser!,
      'ACCESS_RESET',
      { id: biz.id, name: biz.name },
      'security',
      { activeSessions: activeDevs.length },
      { expired: true },
      getClientIp(req)
    );

    res.json({ ok: true, disconnectedDevices: activeDevs.length });
  } catch (err) {
    console.error('POST /api/admin/businesses/:id/reset-access failed:', err);
    res.status(500).json({ error: 'Failed to reset access.' });
  }
});

// Feature Management (Update individual toggles / presets — never deletes data!)
adminRouter.put('/businesses/:id/features', async (req: AdminRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    features: z.record(z.string(), z.boolean()),
    presetName: z.string().max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid feature configuration.' });
    return;
  }

  try {
    const [biz] = await db.select().from(businesses).where(eq(businesses.id, id)).limit(1);
    if (!biz) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }

    await ensureFeatureCatalogSeeded();
    const prevFeatures = await getBusinessFeatures(id);
    const validKeySet = new Set<string>(ALL_FEATURE_KEYS);
    const nextFeatures: Record<string, boolean> = { ...prevFeatures };

    await db.transaction(async (tx) => {
      for (const [key, enabled] of Object.entries(parsed.data.features)) {
        if (!validKeySet.has(key)) continue;
        nextFeatures[key] = Boolean(enabled);
        await tx
          .insert(businessFeaturePermissions)
          .values({
            businessId: id,
            featureKey: key,
            enabled: Boolean(enabled),
            updatedByAdminId: req.adminUser!.id,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [businessFeaturePermissions.businessId, businessFeaturePermissions.featureKey],
            set: {
              enabled: Boolean(enabled),
              updatedByAdminId: req.adminUser!.id,
              updatedAt: new Date(),
            },
          });
      }
    });

    invalidateBusinessFeatureCache(id);

    const changedKeys: Record<string, { from: boolean; to: boolean }> = {};
    for (const k of ALL_FEATURE_KEYS) {
      if (prevFeatures[k as FeatureKey] !== nextFeatures[k]) {
        changedKeys[k] = { from: prevFeatures[k as FeatureKey], to: nextFeatures[k] };
      }
    }

    await writeAdminAudit(
      req.adminUser!,
      'FEATURES_UPDATED',
      { id: biz.id, name: biz.name },
      'features',
      prevFeatures,
      {
        presetName: parsed.data.presetName || 'Custom Configuration',
        changes: changedKeys,
      },
      getClientIp(req)
    );

    // Immediately notify connected devices of that business to reload features
    broadcastToBusiness(id, 'settings', 'update');

    res.json({ ok: true, features: nextFeatures, changedCount: Object.keys(changedKeys).length });
  } catch (err) {
    console.error('PUT /api/admin/businesses/:id/features failed:', err);
    res.status(500).json({ error: 'Failed to update feature permissions.' });
  }
});

// Remote Device Revocation by Super Admin
adminRouter.post('/businesses/:id/devices/:deviceId/revoke', async (req: AdminRequest, res) => {
  const bizId = Number(req.params.id);
  const deviceId = Number(req.params.deviceId);
  if (!Number.isInteger(bizId) || !Number.isInteger(deviceId)) {
    res.status(400).json({ error: 'Invalid IDs.' });
    return;
  }
  try {
    const [biz] = await db.select().from(businesses).where(eq(businesses.id, bizId)).limit(1);
    if (!biz) {
      res.status(404).json({ error: 'Business not found.' });
      return;
    }
    const [revoked] = await db
      .update(devices)
      .set({ isRevoked: true, revokedAt: new Date(), status: 'Revoked', syncStatus: 'Revoked' })
      .where(and(eq(devices.id, deviceId), eq(devices.businessId, bizId)))
      .returning();
    if (!revoked) {
      res.status(404).json({ error: 'Device not found for this business.' });
      return;
    }
    await db
      .update(deviceSessions)
      .set({ status: 'revoked' })
      .where(and(eq(deviceSessions.deviceId, deviceId), eq(deviceSessions.businessId, bizId)));
    disconnectDeviceSocket(bizId, revoked.deviceKey, 'Device revoked by platform administrator');
    broadcastToBusiness(bizId, 'devices', 'update', deviceId);

    await writeAdminAudit(
      req.adminUser!,
      'DEVICE_REVOKED_BY_ADMIN',
      { id: biz.id, name: biz.name },
      'device',
      { deviceId, name: revoked.name, isRevoked: false },
      { deviceId, name: revoked.name, isRevoked: true },
      getClientIp(req)
    );

    res.json({ ok: true, device: revoked });
  } catch (err) {
    console.error('POST /api/admin/businesses/:id/devices/:deviceId/revoke failed:', err);
    res.status(500).json({ error: 'Failed to revoke device.' });
  }
});

// ─── Global Admin Audit Logs ──────────────────────────────────────────────────
adminRouter.get('/audit-logs', async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
  try {
    const rows = q
      ? await db
          .select()
          .from(adminAuditLogs)
          .where(
            or(
              ilike(adminAuditLogs.action, `%${q}%`),
              ilike(adminAuditLogs.adminEmail, `%${q}%`),
              ilike(adminAuditLogs.targetBusinessName, `%${q}%`)
            )
          )
          .orderBy(desc(adminAuditLogs.createdAt))
          .limit(limit)
      : await db.select().from(adminAuditLogs).orderBy(desc(adminAuditLogs.createdAt)).limit(limit);
    res.json({ logs: rows });
  } catch (err) {
    console.error('GET /api/admin/audit-logs failed:', err);
    res.status(500).json({ error: 'Failed to load audit logs.' });
  }
});
