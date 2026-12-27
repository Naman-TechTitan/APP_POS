import crypto from 'crypto';
import express from 'express';
import { and, desc, eq, gt, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  branches,
  businesses,
  businessSettings,
  deviceActivityLogs,
  devicePairingRequests,
  devices,
  deviceSessions,
  employees,
  notifications,
  users,
} from '../db/schema.ts';
import {
  DEVICE_PAIRING_TTL_MS,
  formatDevicePairingQr,
  parseDevicePairingQr,
} from '../config/pairing.ts';
import { requireRoles, type AuthRequest } from '../middleware/auth.ts';
import { parseUserAgentMeta } from './qrHelpers.ts';
import { broadcastToBusiness, disconnectDeviceSocket, getOnlineDeviceKeys } from './realtime.ts';

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function getClientIp(req: express.Request): string {
  return String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
}

function hashPairingCode(code: string): string {
  return sha256(`paircode:${code}`);
}

// Lightweight rate limiter for 6-digit pairing code verification (prevents brute force)
const codeAttempts = new Map<string, { count: number; resetAt: number }>();
function checkCodeAttemptAllowed(key: string): boolean {
  const now = Date.now();
  const entry = codeAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    codeAttempts.set(key, { count: 1, resetAt: now + 2 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 10) return false;
  entry.count += 1;
  return true;
}

async function logDeviceActivity(
  businessId: number,
  deviceId: number | null,
  userUid: string,
  action: string,
  details?: Record<string, unknown>
) {
  try {
    await db.insert(deviceActivityLogs).values({
      businessId,
      deviceId,
      userUid,
      action,
      details: details ?? null,
    });
  } catch {
    // non-fatal
  }
}

/**
 * Router mounted BEFORE requireBusiness so a newly signed-in device/user
 * can submit a QR pairing token or 6-digit code to request joining an existing business!
 */
export const devicePairingClaimRouter = express.Router();

devicePairingClaimRouter.post('/pair/request', async (req: AuthRequest, res) => {
  const schema = z.object({
    qrPayload: z.string().min(12).max(200),
    scanSource: z.literal('smartbill_scanner'),
    deviceKey: z.string().min(4).max(80),
    deviceName: z.string().min(1).max(100).optional(),
    deviceType: z.string().max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error:
        'Only the built-in SmartBill camera QR scanner can process device-pairing QR codes. Ordinary QR scanners and URLs are rejected.',
    });
    return;
  }

  const parsedQr = parseDevicePairingQr(parsed.data.qrPayload);
  if (!parsedQr) {
    res.status(400).json({
      error:
        'Invalid device-pairing QR format. Scan the SmartBill pairing QR displayed under Devices on the authenticated device.',
    });
    return;
  }

  const ctx = req.authCtx!;
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  const meta = parseUserAgentMeta(ua);
  const ip = getClientIp(req);

  try {
    const now = new Date();
    const tokenHash = sha256(parsedQr.payload);

    // Look up by both request ID and token hash (explicit error differentiation)
    const rows = await db
      .select()
      .from(devicePairingRequests)
      .where(
        and(
          eq(devicePairingRequests.id, parsedQr.requestId),
          eq(devicePairingRequests.pairingTokenHash, tokenHash)
        )
      )
      .limit(1);
    const reqRow = rows[0];

    if (!reqRow) {
      res.status(404).json({
        error: 'Pairing QR code is invalid or has already been invalidated. Generate a new QR code.',
      });
      return;
    }

    if (reqRow.status !== 'pending_scan') {
      const reason =
        reqRow.status === 'expired'
          ? 'This pairing QR code expired after 2 minutes. Generate a new QR code.'
          : 'This pairing QR code has already been used or invalidated. Single-use tokens cannot be reused.';
      res.status(reqRow.status === 'expired' ? 410 : 409).json({ error: reason });
      return;
    }

    if (new Date(reqRow.expiresAt) <= now) {
      await db
        .update(devicePairingRequests)
        .set({
          status: 'expired',
          pairingTokenHash: sha256(`expired:${reqRow.id}:${crypto.randomUUID()}`),
          pairingCode: '',
          updatedAt: now,
        })
        .where(and(eq(devicePairingRequests.id, reqRow.id), eq(devicePairingRequests.status, 'pending_scan')));
      res.status(410).json({
        error: 'This pairing QR code expired after 2 minutes. Generate a new QR code on the authenticated device.',
      });
      return;
    }

    // Prevent cross-business account hijack
    const [requestingUser] = await db
      .select({ businessId: users.businessId })
      .from(users)
      .where(eq(users.id, ctx.userId))
      .limit(1);
    if (requestingUser?.businessId && requestingUser.businessId !== reqRow.businessId) {
      res.status(403).json({
        error: 'This account is already linked to a different business and cannot be paired here.',
      });
      return;
    }

    const deviceName = parsed.data.deviceName?.trim() || `${meta.os} ${meta.deviceType}`;
    const deviceType = parsed.data.deviceType?.trim() || meta.deviceType;

    // Atomically transition pending_scan -> pending_approval (single-use guard against races)
    const [updated] = await db
      .update(devicePairingRequests)
      .set({
        status: 'pending_approval',
        pairingCode: '',
        requestedDeviceKey: parsed.data.deviceKey,
        requestedDeviceName: deviceName,
        requestedDeviceType: deviceType,
        requestedOs: meta.os,
        requestedBrowser: meta.browser,
        requestedIp: ip,
        requestedByUserId: ctx.userId,
        requestedByEmail: ctx.email,
        requestedByName: ctx.displayName || ctx.email.split('@')[0] || 'Employee',
        updatedAt: now,
      })
      .where(
        and(
          eq(devicePairingRequests.id, reqRow.id),
          eq(devicePairingRequests.status, 'pending_scan'),
          gt(devicePairingRequests.expiresAt, now)
        )
      )
      .returning();

    if (!updated) {
      res.status(409).json({
        error: 'This pairing QR code has already been used or expired.',
      });
      return;
    }

    const biz = (
      await db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, reqRow.businessId)).limit(1)
    )[0];

    await logDeviceActivity(reqRow.businessId, null, ctx.uid, 'PAIRING_SCANNED_AWAITING_OWNER', {
      requestId: updated.id,
      deviceName,
      os: meta.os,
      browser: meta.browser,
      ip,
    });

    await db.insert(notifications).values({
      businessId: reqRow.businessId,
      title: `Owner Approval Required: ${deviceName}`,
      message: `${updated.requestedByName} (${updated.requestedByEmail}) scanned the pairing QR from ${meta.os} · ${meta.browser}. Approve or reject in Devices.`,
      category: 'System',
      target: 'devices',
    });

    broadcastToBusiness(reqRow.businessId, 'devices', 'update', updated.id);
    broadcastToBusiness(reqRow.businessId, 'notifications', 'create');

    res.json({
      requestId: updated.id,
      status: updated.status,
      businessName: biz?.name ?? 'Business',
      expiresAt: updated.expiresAt,
      message: 'QR verified. Waiting for account owner approval before access is granted.',
    });
  } catch (err) {
    console.error('POST /api/devices/pair/request failed:', err);
    res.status(500).json({ error: 'Failed to verify device pairing QR.' });
  }
});

// Fallback for devices where camera permission is denied: single-use 6-digit code (still requires Owner approval)
devicePairingClaimRouter.post('/pair/request-code', async (req: AuthRequest, res) => {
  const schema = z.object({
    pairingCode: z.string().regex(/^\d{6}$/, 'Enter a valid 6-digit pairing code.'),
    deviceKey: z.string().min(4).max(80),
    deviceName: z.string().min(1).max(100).optional(),
    deviceType: z.string().max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit pairing code.' });
    return;
  }

  const ctx = req.authCtx!;
  const ua = String(req.headers['user-agent'] || '').slice(0, 200);
  const meta = parseUserAgentMeta(ua);
  const ip = getClientIp(req);

  if (!checkCodeAttemptAllowed(`ip:${ip}`) || !checkCodeAttemptAllowed(`u:${ctx.userId}`)) {
    res.status(429).json({ error: 'Too many pairing attempts. Please wait 2 minutes and try again.' });
    return;
  }

  try {
    const now = new Date();
    const codeHash = hashPairingCode(parsed.data.pairingCode);
    const [reqRow] = await db
      .select()
      .from(devicePairingRequests)
      .where(
        and(
          eq(devicePairingRequests.pairingCode, codeHash),
          eq(devicePairingRequests.status, 'pending_scan')
        )
      )
      .limit(1);

    if (!reqRow) {
      res.status(404).json({
        error: 'Invalid or already used pairing code. Generate a new code under Devices.',
      });
      return;
    }

    if (new Date(reqRow.expiresAt) <= now) {
      await db
        .update(devicePairingRequests)
        .set({
          status: 'expired',
          pairingTokenHash: sha256(`expired:${reqRow.id}:${crypto.randomUUID()}`),
          pairingCode: '',
          updatedAt: now,
        })
        .where(and(eq(devicePairingRequests.id, reqRow.id), eq(devicePairingRequests.status, 'pending_scan')));
      res.status(410).json({
        error: 'This pairing code expired after 2 minutes. Generate a fresh code on the authenticated device.',
      });
      return;
    }

    const [requestingUser] = await db
      .select({ businessId: users.businessId })
      .from(users)
      .where(eq(users.id, ctx.userId))
      .limit(1);
    if (requestingUser?.businessId && requestingUser.businessId !== reqRow.businessId) {
      res.status(403).json({
        error: 'This account is already linked to a different business and cannot be paired here.',
      });
      return;
    }

    const deviceName = parsed.data.deviceName?.trim() || `${meta.os} ${meta.deviceType}`;
    const deviceType = parsed.data.deviceType?.trim() || meta.deviceType;

    const [updated] = await db
      .update(devicePairingRequests)
      .set({
        status: 'pending_approval',
        pairingCode: '',
        requestedDeviceKey: parsed.data.deviceKey,
        requestedDeviceName: deviceName,
        requestedDeviceType: deviceType,
        requestedOs: meta.os,
        requestedBrowser: meta.browser,
        requestedIp: ip,
        requestedByUserId: ctx.userId,
        requestedByEmail: ctx.email,
        requestedByName: ctx.displayName || ctx.email.split('@')[0] || 'Employee',
        updatedAt: now,
      })
      .where(
        and(
          eq(devicePairingRequests.id, reqRow.id),
          eq(devicePairingRequests.status, 'pending_scan'),
          gt(devicePairingRequests.expiresAt, now)
        )
      )
      .returning();

    if (!updated) {
      res.status(409).json({ error: 'This pairing code has already been used or expired.' });
      return;
    }

    const [biz] = await db
      .select({ name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, reqRow.businessId))
      .limit(1);

    await logDeviceActivity(reqRow.businessId, null, ctx.uid, 'PAIRING_CODE_ENTERED_AWAITING_OWNER', {
      requestId: updated.id,
      deviceName,
      os: meta.os,
      browser: meta.browser,
      ip,
    });

    await db.insert(notifications).values({
      businessId: reqRow.businessId,
      title: `Owner Approval Required: ${deviceName}`,
      message: `${updated.requestedByName} (${updated.requestedByEmail}) entered the manual pairing code from ${meta.os} · ${meta.browser}. Approve or reject in Devices.`,
      category: 'System',
      target: 'devices',
    });

    broadcastToBusiness(reqRow.businessId, 'devices', 'update', updated.id);
    broadcastToBusiness(reqRow.businessId, 'notifications', 'create');

    res.json({
      requestId: updated.id,
      status: updated.status,
      businessName: biz?.name ?? 'Business',
      expiresAt: updated.expiresAt,
      message: 'Code verified. Waiting for account owner approval before access is granted.',
    });
  } catch (err) {
    console.error('POST /api/devices/pair/request-code failed:', err);
    res.status(500).json({ error: 'Failed to verify pairing code.' });
  }
});

devicePairingClaimRouter.get('/pair/status/:requestId', async (req: AuthRequest, res) => {
  const requestId = Number(req.params.requestId);
  if (!Number.isInteger(requestId)) {
    res.status(400).json({ error: 'Invalid pairing request ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const rows = await db
      .select()
      .from(devicePairingRequests)
      .where(
        and(
          eq(devicePairingRequests.id, requestId),
          eq(devicePairingRequests.requestedByUserId, ctx.userId)
        )
      )
      .limit(1);
    const pr = rows[0];
    if (!pr) {
      res.status(404).json({ error: 'Pairing request not found.' });
      return;
    }
    const isExpired = pr.status !== 'approved' && pr.status !== 'rejected' && new Date(pr.expiresAt) < new Date();
    res.json({
      status: isExpired ? 'expired' : pr.status,
      assignedRole: pr.assignedRole,
      businessId: pr.status === 'approved' ? pr.businessId : null,
    });
  } catch (err) {
    console.error('GET /api/devices/pair/status failed:', err);
    res.status(500).json({ error: 'Failed to check pairing status.' });
  }
});

/**
 * Authenticated business-scoped Devices & Multi-Device Sync router.
 */
export const deviceRouter = express.Router();

// Rich device dashboard listing with REAL online presence from WebSocket rooms
deviceRouter.get('/', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const onlineKeys = new Set(getOnlineDeviceKeys(bizId));
    const now = new Date();

    const [devRows, settRows, pairingRows] = await Promise.all([
      db.select().from(devices).where(eq(devices.businessId, bizId)).orderBy(desc(devices.lastActiveAt)),
      db.select({ deviceLimit: businessSettings.deviceLimit }).from(businessSettings).where(eq(businessSettings.businessId, bizId)).limit(1),
      db
        .select()
        .from(devicePairingRequests)
        .where(
          and(
            eq(devicePairingRequests.businessId, bizId),
            or(
              eq(devicePairingRequests.status, 'pending_approval'),
              eq(devicePairingRequests.status, 'pending_scan')
            ),
            gt(devicePairingRequests.expiresAt, now)
          )
        )
        .orderBy(desc(devicePairingRequests.createdAt)),
    ]);

    const enriched = devRows.map((d) => {
      const online = !d.isRevoked && onlineKeys.has(d.deviceKey);
      let computedStatus = d.isRevoked ? 'Revoked' : online ? 'Online' : 'Offline';
      if (!d.isRevoked && d.syncStatus === 'Sync Pending' && !online) {
        computedStatus = 'Sync Pending';
      }
      if (!d.isRevoked && d.syncStatus === 'Session Expired') {
        computedStatus = 'Session Expired';
      }
      return {
        ...d,
        online,
        status: computedStatus,
      };
    });

    const activeConnections = enriched.filter((d) => d.online).length;
    const registeredDevices = enriched.filter((d) => !d.isRevoked).length;
    const offlineDevices = enriched.filter((d) => !d.isRevoked && !d.online).length;
    const pendingRequests = pairingRows.filter((p) => p.status === 'pending_approval');

    res.json({
      devices: enriched,
      deviceLimit: settRows[0]?.deviceLimit ?? 10,
      stats: {
        activeConnections,
        registeredDevices,
        offlineDevices,
        pendingPairingRequests: pendingRequests.length,
      },
      pairingRequests: pairingRows.map((p) => ({
        id: p.id,
        method: p.method,
        pairingCode: '',
        status: p.status,
        requestedDeviceKey: p.requestedDeviceKey,
        requestedDeviceName: p.requestedDeviceName,
        requestedDeviceType: p.requestedDeviceType,
        requestedOs: p.requestedOs,
        requestedBrowser: p.requestedBrowser,
        requestedIp: p.requestedIp,
        requestedByEmail: p.requestedByEmail,
        requestedByName: p.requestedByName,
        assignedRole: p.assignedRole,
        assignedBranchId: p.assignedBranchId,
        expiresAt: p.expiresAt,
        createdAt: p.createdAt,
      })),
    });
  } catch (err) {
    console.error('GET /api/devices failed:', err);
    res.status(500).json({ error: 'Failed to load connected devices.' });
  }
});

// Create temporary single-use SmartBill-only pairing QR (strictly 2-minute TTL)
deviceRouter.post('/pair/create', requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const schema = z.object({
    method: z.literal('qr').default('qr'),
    assignedRole: z.enum(['Store Manager', 'Cashier', 'Inventory Clerk', 'Accountant']).default('Cashier'),
    assignedBranchId: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pairing configuration.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;

    // Enforce configurable device limit
    const [sett, activeDevs] = await Promise.all([
      db.select({ deviceLimit: businessSettings.deviceLimit }).from(businessSettings).where(eq(businessSettings.businessId, bizId)).limit(1),
      db.select({ id: devices.id }).from(devices).where(and(eq(devices.businessId, bizId), eq(devices.isRevoked, false))),
    ]);
    const limit = sett[0]?.deviceLimit ?? 10;
    if (activeDevs.length >= limit) {
      res.status(409).json({
        error: `Device limit reached (${activeDevs.length}/${limit}). Disconnect or revoke an old device first.`,
      });
      return;
    }

    const nonce = crypto.randomBytes(32).toString('base64url');
    const plainPairingCode = String(crypto.randomInt(100000, 1000000));
    // Strict server-enforced 2-minute expiry (cannot be extended by client)
    const expiresAt = new Date(Date.now() + DEVICE_PAIRING_TTL_MS);

    const { created, qrPayload } = await db.transaction(async (tx) => {
      const tempHash = sha256(`pending:${crypto.randomUUID()}`);
      const [row] = await tx
        .insert(devicePairingRequests)
        .values({
          businessId: bizId,
          method: 'qr',
          pairingTokenHash: tempHash,
          pairingCode: hashPairingCode(plainPairingCode),
          status: 'pending_scan',
          assignedRole: parsed.data.assignedRole,
          assignedBranchId: parsed.data.assignedBranchId ?? null,
          expiresAt,
        })
        .returning();

      const payload = formatDevicePairingQr(row.id, nonce);
      const [finalRow] = await tx
        .update(devicePairingRequests)
        .set({ pairingTokenHash: sha256(payload) })
        .where(eq(devicePairingRequests.id, row.id))
        .returning();

      return { created: finalRow, qrPayload: payload };
    });

    await logDeviceActivity(bizId, null, ctx.uid, 'PAIRING_QR_CREATED', {
      method: 'qr',
      assignedRole: parsed.data.assignedRole,
      requestId: created.id,
      ttlSeconds: 120,
    });

    res.status(201).json({
      requestId: created.id,
      method: 'qr',
      pairingQrPayload: qrPayload,
      pairingCode: plainPairingCode,
      expiresAt: created.expiresAt,
      ttlSeconds: 120,
      assignedRole: created.assignedRole,
    });
  } catch (err) {
    console.error('POST /api/devices/pair/create failed:', err);
    res.status(500).json({ error: 'Failed to generate pairing QR code.' });
  }
});

// ONLY the Account Owner can approve a pending pairing request
deviceRouter.post('/pair/:id/approve', requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const reqId = Number(req.params.id);
  const schema = z.object({
    assignedRole: z.enum(['Store Manager', 'Cashier', 'Inventory Clerk', 'Accountant']).optional(),
    assignedBranchId: z.number().int().positive().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!Number.isInteger(reqId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid approval request.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;

    const result = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(devicePairingRequests)
        .where(
          and(
            eq(devicePairingRequests.id, reqId),
            eq(devicePairingRequests.businessId, bizId),
            eq(devicePairingRequests.status, 'pending_approval')
          )
        )
        .limit(1);
      const pr = rows[0];
      if (!pr) throw new Error('NOT_FOUND');
      if (new Date(pr.expiresAt) < new Date()) {
        await tx
          .update(devicePairingRequests)
          .set({
            status: 'expired',
            pairingTokenHash: sha256(`expired:${pr.id}:${crypto.randomUUID()}`),
            pairingCode: '',
            updatedAt: new Date(),
          })
          .where(eq(devicePairingRequests.id, pr.id));
        throw new Error('EXPIRED');
      }

      const roleToAssign = parsed.data.assignedRole ?? pr.assignedRole ?? 'Cashier';
      let branchId = parsed.data.assignedBranchId ?? pr.assignedBranchId ?? null;
      if (!branchId) {
        const primaryBr = await tx.select({ id: branches.id }).from(branches).where(eq(branches.businessId, bizId)).limit(1);
        branchId = primaryBr[0]?.id ?? null;
      }

      // Link requesting user to business & role if not already linked to another business
      if (pr.requestedByUserId) {
        const uRows = await tx.select().from(users).where(eq(users.id, pr.requestedByUserId)).limit(1);
        const u = uRows[0];
        if (u && (!u.businessId || u.businessId === bizId)) {
          await tx
            .update(users)
            .set({
              businessId: bizId,
              role: u.businessId === bizId ? u.role : roleToAssign,
              activeBranchId: branchId,
            })
            .where(eq(users.id, u.id));

          // Ensure an employee row exists for this user
          const empRows = await tx
            .select({ id: employees.id })
            .from(employees)
            .where(and(eq(employees.businessId, bizId), eq(employees.userId, u.id)))
            .limit(1);
          if (!empRows[0]) {
            await tx.insert(employees).values({
              businessId: bizId,
              userId: u.id,
              branchId,
              employeeCode: `EMP-${Date.now().toString().slice(-4)}`,
              name: pr.requestedByName || u.displayName || u.email.split('@')[0],
              email: u.email,
              role: roleToAssign,
              shift: 'Full Day',
              status: 'On Duty',
              salary: 0,
              inviteStatus: 'Active',
            });
          }
        }
      }

      // Register or reactivate device
      const existingDev = await tx
        .select()
        .from(devices)
        .where(and(eq(devices.businessId, bizId), eq(devices.deviceKey, pr.requestedDeviceKey)))
        .limit(1);

      let dev: typeof devices.$inferSelect;
      if (existingDev[0]) {
        [dev] = await tx
          .update(devices)
          .set({
            name: pr.requestedDeviceName,
            type: pr.requestedDeviceType,
            os: pr.requestedOs,
            browser: pr.requestedBrowser,
            ipAddress: pr.requestedIp,
            branchId,
            employeeName: pr.requestedByName,
            isRevoked: false,
            revokedAt: null,
            syncStatus: 'Synced',
            status: 'Synced',
            lastActiveAt: new Date(),
            lastSyncedAt: new Date(),
          })
          .where(eq(devices.id, existingDev[0].id))
          .returning();
      } else {
        [dev] = await tx
          .insert(devices)
          .values({
            businessId: bizId,
            branchId,
            deviceKey: pr.requestedDeviceKey,
            name: pr.requestedDeviceName,
            type: pr.requestedDeviceType,
            os: pr.requestedOs,
            browser: pr.requestedBrowser,
            ipAddress: pr.requestedIp,
            employeeName: pr.requestedByName,
            status: 'Synced',
            syncStatus: 'Synced',
            isRevoked: false,
            firstConnectedAt: new Date(),
            lastActiveAt: new Date(),
            lastSyncedAt: new Date(),
          })
          .returning();
      }

      // Create device session (30 days)
      await tx.insert(deviceSessions).values({
        businessId: bizId,
        deviceId: dev.id,
        userId: pr.requestedByUserId,
        status: 'active',
        ipAddress: pr.requestedIp,
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      });

      // Immediately invalidate single-use pairing token after approval
      await tx
        .update(devicePairingRequests)
        .set({
          status: 'approved',
          pairingTokenHash: sha256(`used:${pr.id}:${crypto.randomUUID()}`),
          pairingCode: '',
          approvedByUserId: ctx.userId,
          assignedRole: roleToAssign,
          assignedBranchId: branchId,
          updatedAt: new Date(),
        })
        .where(eq(devicePairingRequests.id, pr.id));

      return { dev, pr };
    });

    await logDeviceActivity(bizId, result.dev.id, ctx.uid, 'PAIRING_APPROVED', {
      deviceName: result.dev.name,
      userEmail: result.pr.requestedByEmail,
    });
    broadcastToBusiness(bizId, 'devices', 'update', result.dev.id);
    broadcastToBusiness(bizId, 'employees', 'create');
    res.json({ ok: true, device: result.dev });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Pairing request not found or already processed.' });
      return;
    }
    if (msg === 'EXPIRED') {
      res.status(410).json({ error: 'Pairing request has expired.' });
      return;
    }
    console.error('Approve pairing failed:', err);
    res.status(500).json({ error: 'Failed to approve device pairing.' });
  }
});

// ONLY the Account Owner can reject a pairing request (also invalidates token immediately)
deviceRouter.post('/pair/:id/reject', requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const reqId = Number(req.params.id);
  if (!Number.isInteger(reqId)) {
    res.status(400).json({ error: 'Invalid pairing request ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const [updated] = await db
      .update(devicePairingRequests)
      .set({
        status: 'rejected',
        pairingTokenHash: sha256(`rejected:${reqId}:${crypto.randomUUID()}`),
        pairingCode: '',
        approvedByUserId: ctx.userId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(devicePairingRequests.id, reqId),
          eq(devicePairingRequests.businessId, bizId),
          ne(devicePairingRequests.status, 'approved')
        )
      )
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Pairing request not found.' });
      return;
    }
    await logDeviceActivity(bizId, null, ctx.uid, 'PAIRING_REJECTED', { requestId: reqId });
    broadcastToBusiness(bizId, 'devices', 'update', reqId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Reject pairing failed:', err);
    res.status(500).json({ error: 'Failed to reject pairing request.' });
  }
});

// Rename device
deviceRouter.patch('/:id', requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({
    name: z.string().min(1).max(100),
    type: z.string().min(1).max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(id) || !parsed.success) {
    res.status(400).json({ error: 'Invalid device update.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const [updated] = await db
      .update(devices)
      .set({
        name: parsed.data.name.trim(),
        ...(parsed.data.type ? { type: parsed.data.type.trim() } : {}),
      })
      .where(and(eq(devices.id, id), eq(devices.businessId, ctx.businessId!)))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    await logDeviceActivity(ctx.businessId!, id, ctx.uid, 'RENAMED', { name: updated.name });
    broadcastToBusiness(ctx.businessId!, 'devices', 'update', id);
    res.json({ device: updated });
  } catch (err) {
    console.error('PATCH /api/devices/:id failed:', err);
    res.status(500).json({ error: 'Failed to rename device.' });
  }
});

// Device Activity Logs
deviceRouter.get('/:id/activity', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  try {
    const logs = await db
      .select()
      .from(deviceActivityLogs)
      .where(and(eq(deviceActivityLogs.businessId, req.authCtx!.businessId!), eq(deviceActivityLogs.deviceId, id)))
      .orderBy(desc(deviceActivityLogs.createdAt))
      .limit(50);
    res.json({ logs });
  } catch (err) {
    console.error('GET /api/devices/:id/activity failed:', err);
    res.status(500).json({ error: 'Failed to load device activity.' });
  }
});

// Remote disconnect (force reconnect) or permanent Revoke Access
deviceRouter.post('/:id/disconnect', requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const rows = await db.select().from(devices).where(and(eq(devices.id, id), eq(devices.businessId, bizId))).limit(1);
    if (!rows[0]) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    await db
      .update(deviceSessions)
      .set({ status: 'expired' })
      .where(and(eq(deviceSessions.deviceId, id), eq(deviceSessions.businessId, bizId)));
    await db
      .update(devices)
      .set({ syncStatus: 'Session Expired' })
      .where(eq(devices.id, id));
    disconnectDeviceSocket(bizId, rows[0].deviceKey, 'Disconnected by administrator');
    await logDeviceActivity(bizId, id, ctx.uid, 'DISCONNECTED');
    broadcastToBusiness(bizId, 'devices', 'update', id);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/devices/:id/disconnect failed:', err);
    res.status(500).json({ error: 'Failed to disconnect device.' });
  }
});

deviceRouter.post('/:id/revoke', requireRoles(['Owner']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const [revoked] = await db
      .update(devices)
      .set({ isRevoked: true, revokedAt: new Date(), status: 'Revoked', syncStatus: 'Revoked' })
      .where(and(eq(devices.id, id), eq(devices.businessId, bizId)))
      .returning();
    if (!revoked) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    await db
      .update(deviceSessions)
      .set({ status: 'revoked' })
      .where(and(eq(deviceSessions.deviceId, id), eq(deviceSessions.businessId, bizId)));

    disconnectDeviceSocket(bizId, revoked.deviceKey, 'Access revoked by business owner');
    await logDeviceActivity(bizId, id, ctx.uid, 'REVOKED', { deviceName: revoked.name });
    broadcastToBusiness(bizId, 'devices', 'update', id);
    res.json({ ok: true, device: revoked });
  } catch (err) {
    console.error('POST /api/devices/:id/revoke failed:', err);
    res.status(500).json({ error: 'Failed to revoke device access.' });
  }
});

// Reconnect / Re-enable a disconnected (or revoked, owner-only) device
deviceRouter.post('/:id/reconnect', requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const [existing] = await db
      .select()
      .from(devices)
      .where(and(eq(devices.id, id), eq(devices.businessId, bizId)))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    if (existing.isRevoked && !ctx.isOrgAdmin) {
      res.status(403).json({ error: 'Only Business Owner or Admin can re-enable a revoked device.' });
      return;
    }
    const [updated] = await db
      .update(devices)
      .set({
        isRevoked: false,
        revokedAt: null,
        status: 'Synced',
        syncStatus: 'Sync Pending',
        lastActiveAt: new Date(),
      })
      .where(and(eq(devices.id, id), eq(devices.businessId, bizId)))
      .returning();

    await logDeviceActivity(bizId, id, ctx.uid, 'RECONNECTED', { deviceName: updated.name });
    broadcastToBusiness(bizId, 'devices', 'update', id, updated.branchId ?? undefined);
    res.json({ ok: true, device: updated });
  } catch (err) {
    console.error('POST /api/devices/:id/reconnect failed:', err);
    res.status(500).json({ error: 'Failed to reconnect device.' });
  }
});

