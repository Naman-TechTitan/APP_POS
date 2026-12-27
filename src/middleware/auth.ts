import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { and, eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { branches, branchUsers, businesses, devices, employees, users } from '../db/schema.ts';
import { isOrgAdminRole, isRoleAllowed } from '../config/roles.ts';

export interface AuthContext {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  emailVerified: boolean;
  authProvider: string;
  userId: number;
  businessId: number | null;
  businessStatus?: string;
  role: string;
  activeBranchId?: number | null;
  isOrgAdmin: boolean;
  authorizedBranchIds: number[];
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  authCtx?: AuthContext;
}

export function canAccessBranch(ctx: AuthContext | undefined, branchId: number | null | undefined): boolean {
  if (!ctx || !ctx.businessId) return false;
  if (ctx.isOrgAdmin) return true;
  if (!branchId || !Number.isInteger(branchId)) return false;
  return ctx.authorizedBranchIds.includes(branchId);
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    const email = (decoded.email ?? '').trim().toLowerCase();
    const displayName = (decoded.name ?? email.split('@')[0] ?? 'User').trim();
    const emailVerified = Boolean(decoded.email_verified);
    const authProvider = String(decoded.firebase?.sign_in_provider ?? 'password');

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, decoded.uid))
      .limit(1);

    let dbUser = existing[0];

    if (dbUser) {
      const updates: {
        email?: string;
        emailVerified: boolean;
        authProvider: string;
        lastLoginAt: Date;
        displayName?: string;
      } = {
        emailVerified,
        authProvider,
        lastLoginAt: new Date(),
      };
      if (email && emailVerified && dbUser.email.toLowerCase() !== email) {
        updates.email = email;
      }
      if (!dbUser.displayName && displayName) {
        updates.displayName = displayName;
      }
      const [updated] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, dbUser.id))
        .returning();
      if (updated) dbUser = updated;
    } else if (email) {
      // Check if a user profile already exists with this email (e.g. Google <-> Email/Password)
      const byEmail = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

      if (byEmail[0]) {
        // Security: NEVER link accounts on an unverified email to prevent account takeover.
        if (!emailVerified) {
          res.status(409).json({
            code: 'EMAIL_VERIFICATION_REQUIRED',
            error:
              'An account with this email already exists. Verify your email address or sign in with your original method (such as Google) to link accounts safely.',
          });
          return;
        }
        const [linked] = await db
          .update(users)
          .set({
            uid: decoded.uid,
            emailVerified: true,
            authProvider,
            lastLoginAt: new Date(),
            displayName: byEmail[0].displayName || displayName,
          })
          .where(eq(users.id, byEmail[0].id))
          .returning();
        dbUser = linked;
      } else {
        const inserted = await db
          .insert(users)
          .values({
            uid: decoded.uid,
            email,
            displayName,
            emailVerified,
            authProvider,
            role: 'Owner',
            businessId: null,
          })
          .onConflictDoUpdate({
            target: users.uid,
            set: { emailVerified, authProvider, lastLoginAt: new Date() },
          })
          .returning();
        dbUser = inserted[0];
      }
    } else {
      res.status(400).json({ error: 'Authentication token is missing a valid email address.' });
      return;
    }

    req.authCtx = {
      uid: decoded.uid,
      email: dbUser.email,
      displayName: dbUser.displayName || displayName,
      phone: dbUser.phone ?? '',
      emailVerified,
      authProvider,
      userId: dbUser.id,
      businessId: dbUser.businessId,
      role: dbUser.role,
      activeBranchId: dbUser.activeBranchId ?? null,
      isOrgAdmin: isOrgAdminRole(dbUser.role),
      authorizedBranchIds: [],
    };
    next();
  } catch (error) {
    console.error('Auth verification failed:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token' });
  }
}

export async function requireBusiness(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const ctx = req.authCtx;
  const bizId = ctx?.businessId;
  if (!ctx || !bizId) {
    res.status(403).json({ error: 'Business onboarding required before accessing this resource.' });
    return;
  }
  try {
    // Never trust client-supplied businessId — always load status for the authenticated user's business
    const [bizRows, bizBranches] = await Promise.all([
      db
        .select({ id: businesses.id, status: businesses.status, suspendedReason: businesses.suspendedReason })
        .from(businesses)
        .where(eq(businesses.id, bizId))
        .limit(1),
      db
        .select({ id: branches.id, status: branches.status })
        .from(branches)
        .where(eq(branches.businessId, bizId)),
    ]);
    const biz = bizRows[0];
    if (!biz) {
      res.status(403).json({ error: 'Business account not found.' });
      return;
    }
    ctx.businessStatus = biz.status;
    if (biz.status === 'Suspended') {
      res.status(403).json({
        code: 'BUSINESS_SUSPENDED',
        error: biz.suspendedReason
          ? `This business account is suspended: ${biz.suspendedReason}`
          : 'This business account has been suspended by the platform administrator. All records are preserved.',
      });
      return;
    }
    if (biz.status === 'Inactive') {
      res.status(403).json({
        code: 'BUSINESS_INACTIVE',
        error: 'This business account is currently inactive. Contact the platform administrator to reactivate access.',
      });
      return;
    }

    // Resolve authorized branches server-side
    const validBranchIds = new Set(bizBranches.map((b) => b.id));
    if (ctx.isOrgAdmin) {
      ctx.authorizedBranchIds = bizBranches.map((b) => b.id);
    } else {
      const [assignedRows, empRows] = await Promise.all([
        db
          .select({ branchId: branchUsers.branchId, role: branchUsers.role, status: branchUsers.status })
          .from(branchUsers)
          .where(and(eq(branchUsers.businessId, bizId), eq(branchUsers.userId, ctx.userId))),
        db
          .select({ branchId: employees.branchId })
          .from(employees)
          .where(and(eq(employees.businessId, bizId), eq(employees.userId, ctx.userId))),
      ]);

      const activeBranchSet = new Set<number>();
      for (const row of assignedRows) {
        if (row.status === 'Active' && validBranchIds.has(row.branchId)) {
          activeBranchSet.add(row.branchId);
        }
      }
      if (activeBranchSet.size === 0) {
        for (const emp of empRows) {
          if (emp.branchId && validBranchIds.has(emp.branchId)) {
            activeBranchSet.add(emp.branchId);
          }
        }
      }
      if (activeBranchSet.size === 0 && ctx.activeBranchId && validBranchIds.has(ctx.activeBranchId)) {
        activeBranchSet.add(ctx.activeBranchId);
      }
      if (activeBranchSet.size === 0 && bizBranches.length > 0 && assignedRows.length === 0) {
        // Legacy fallback only when user has zero explicit branch_users restrictions
        activeBranchSet.add(bizBranches[0].id);
      }
      ctx.authorizedBranchIds = Array.from(activeBranchSet);
    }
  } catch (err) {
    console.error('Business status verification error:', err);
    res.status(500).json({ error: 'Unable to verify business account status.' });
    return;
  }

  const deviceKey = String(req.headers['x-device-key'] ?? '').trim().slice(0, 80);
  if (deviceKey) {
    try {
      const devRows = await db
        .select({ id: devices.id, isRevoked: devices.isRevoked })
        .from(devices)
        .where(and(eq(devices.businessId, bizId), eq(devices.deviceKey, deviceKey)))
        .limit(1);
      if (devRows[0]?.isRevoked) {
        res.status(403).json({
          code: 'DEVICE_REVOKED',
          error: 'This device has been revoked by the business owner. Contact your administrator.',
        });
        return;
      }
    } catch (err) {
      console.error('Device revocation check error:', err);
    }
  }
  next();
}

export function requireRoles(allowed: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const role = req.authCtx?.role ?? '';
    if (!isRoleAllowed(role, allowed)) {
      res.status(403).json({ error: `Permission denied. Required role: ${allowed.join(' or ')}.` });
      return;
    }
    next();
  };
}

