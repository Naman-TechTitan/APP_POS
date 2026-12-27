import type { NextFunction, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { businessFeaturePermissions, businesses, featureModules, userActivityLogs } from '../db/schema.ts';
import {
  buildDefaultFeatureMap,
  FEATURE_MODULES,
  formatBusinessCode,
  type FeatureKey,
} from '../config/features.ts';
import type { AuthRequest } from '../middleware/auth.ts';

// Per-business in-memory cache (strictly keyed by numeric businessId — never shared across tenants)
const featureCache = new Map<number, { map: Record<FeatureKey, boolean>; expiresAt: number }>();
const CACHE_TTL_MS = 15_000;

let catalogSeeded = false;

export function invalidateBusinessFeatureCache(businessId: number): void {
  featureCache.delete(businessId);
}

/**
 * Ensures the platform feature_modules catalog table contains all 19 modules,
 * and backfills business_code for any legacy business rows.
 */
export async function ensureFeatureCatalogSeeded(): Promise<void> {
  if (catalogSeeded) return;
  try {
    for (const f of FEATURE_MODULES) {
      await db
        .insert(featureModules)
        .values({
          key: f.key,
          name: f.name,
          description: f.description,
          category: f.category,
          defaultEnabled: f.defaultEnabled,
          sortOrder: f.sortOrder,
        })
        .onConflictDoUpdate({
          target: featureModules.key,
          set: {
            name: f.name,
            description: f.description,
            category: f.category,
            defaultEnabled: f.defaultEnabled,
            sortOrder: f.sortOrder,
          },
        });
    }

    // Backfill business codes if missing
    const bizRows = await db
      .select({ id: businesses.id, businessCode: businesses.businessCode })
      .from(businesses);
    for (const b of bizRows) {
      if (!b.businessCode) {
        await db
          .update(businesses)
          .set({ businessCode: formatBusinessCode(b.id) })
          .where(eq(businesses.id, b.id));
      }
    }
    catalogSeeded = true;
  } catch (err) {
    console.error('Feature catalog seed error:', err);
  }
}

/**
 * Initializes default feature permissions for a newly created business.
 */
export async function seedBusinessFeatures(
  businessId: number,
  enabledSet?: Set<string>
): Promise<void> {
  await ensureFeatureCatalogSeeded();
  for (const f of FEATURE_MODULES) {
    const enabled = enabledSet ? enabledSet.has(f.key) : f.defaultEnabled;
    await db
      .insert(businessFeaturePermissions)
      .values({
        businessId,
        featureKey: f.key,
        enabled,
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
  }
  invalidateBusinessFeatureCache(businessId);
}

/**
 * Fetches the authoritative per-business feature map from PostgreSQL (cached briefly).
 */
export async function getBusinessFeatures(businessId: number): Promise<Record<FeatureKey, boolean>> {
  const cached = featureCache.get(businessId);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.map };
  }
  await ensureFeatureCatalogSeeded();
  const rows = await db
    .select({ featureKey: businessFeaturePermissions.featureKey, enabled: businessFeaturePermissions.enabled })
    .from(businessFeaturePermissions)
    .where(eq(businessFeaturePermissions.businessId, businessId));

  const map = buildDefaultFeatureMap();
  if (rows.length === 0) {
    // Existing business without explicit rows yet -> seed defaults asynchronously
    void seedBusinessFeatures(businessId).catch(() => {});
  } else {
    for (const r of rows) {
      if (r.featureKey in map) {
        map[r.featureKey as FeatureKey] = Boolean(r.enabled);
      }
    }
  }
  featureCache.set(businessId, { map, expiresAt: Date.now() + CACHE_TTL_MS });
  return { ...map };
}

/**
 * Express middleware that blocks API calls when a business's feature is disabled.
 * Accepts one or more feature keys (passes if ANY listed feature is enabled).
 */
export function requireFeature(...keys: FeatureKey[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    const bizId = req.authCtx?.businessId;
    if (!bizId) {
      res.status(403).json({ error: 'Business account required.' });
      return;
    }
    try {
      const features = await getBusinessFeatures(bizId);
      const allowed = keys.some((k) => features[k] !== false);
      if (!allowed) {
        res.status(403).json({
          code: 'FEATURE_DISABLED',
          featureKey: keys[0],
          error: 'This feature is not enabled for your account.',
        });
        return;
      }
      next();
    } catch (err) {
      console.error('Feature permission check failed:', err);
      res.status(500).json({ error: 'Unable to verify feature permissions.' });
    }
  };
}

/**
 * Records a tenant-scoped user activity log entry (non-blocking).
 */
export async function logUserActivity(
  businessId: number,
  userId: number | null,
  userEmail: string,
  role: string,
  action: string,
  moduleKey: string,
  details?: Record<string, unknown> | null
): Promise<void> {
  try {
    await db.insert(userActivityLogs).values({
      businessId,
      userId,
      userEmail,
      role,
      action,
      moduleKey,
      details: details ?? null,
    });
    await db
      .update(businesses)
      .set({ lastActivityAt: new Date() })
      .where(eq(businesses.id, businessId));
  } catch {
    // Non-fatal logging
  }
}
