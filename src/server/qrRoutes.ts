import express from 'express';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { inventory, productQrCodes, products, qrScanEvents } from '../db/schema.ts';
import { requireRoles, type AuthRequest } from '../middleware/auth.ts';
import { broadcastToBusiness } from './realtime.ts';
import {
  buildProductQrUrl,
  detectDeviceCategory,
  ensureProductQr,
  makeQrToken,
  repairMissingQrsForBusiness,
  resolvePublicBaseUrl,
} from './qrHelpers.ts';

export const qrRouter = express.Router();

// Lookup product by QR URL, token, productCode (P-0001), SKU, or barcode (for POS scanning!)
qrRouter.post('/resolve', async (req: AuthRequest, res) => {
  const rawInput = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const branchId = Number(req.body?.branchId) || 0;
  const source = req.body?.source === 'inventory' ? 'inventory' : 'pos_billing';
  if (!rawInput) {
    res.status(400).json({ error: 'QR or barcode value is required.' });
    return;
  }

  const ctx = req.authCtx!;
  const bizId = ctx.businessId!;

  // Extract token/code from URL (/p/P-0001 or ?sku=...), JSON, or "SKU | note"
  let candidate = rawInput;
  try {
    if (/^https?:\/\//i.test(rawInput)) {
      const u = new URL(rawInput);
      const pMatch = u.pathname.match(/\/p\/([^/?#]+)/i);
      if (pMatch?.[1]) candidate = decodeURIComponent(pMatch[1]);
      else if (u.searchParams.get('sku')) candidate = u.searchParams.get('sku')!;
      else if (u.searchParams.get('pid')) candidate = u.searchParams.get('pid')!;
    } else if (rawInput.startsWith('{')) {
      const parsed = JSON.parse(rawInput) as { productCode?: string; sku?: string; qrToken?: string };
      candidate = parsed.qrToken || parsed.productCode || parsed.sku || rawInput;
    } else if (rawInput.includes('|')) {
      candidate = rawInput.split('|')[0].trim();
    }
  } catch {
    // Keep raw candidate
  }

  try {
    const upper = candidate.toUpperCase();
    const qrHit = await db
      .select()
      .from(productQrCodes)
      .where(
        and(
          eq(productQrCodes.businessId, bizId),
          or(eq(productQrCodes.qrToken, candidate), eq(productQrCodes.productCode, upper))
        )
      )
      .limit(1);

    let prod: typeof products.$inferSelect | undefined;
    let qr = qrHit[0] ?? null;

    if (qr) {
      const pRows = await db
        .select()
        .from(products)
        .where(and(eq(products.id, qr.productId), eq(products.businessId, bizId), eq(products.archived, false)))
        .limit(1);
      prod = pRows[0];
    }

    if (!prod) {
      const lookupConds = [];
      if (upper) {
        lookupConds.push(eq(products.productCode, upper));
        lookupConds.push(eq(products.sku, upper));
      }
      if (candidate) {
        lookupConds.push(eq(products.barcode, candidate));
      }
      const pRows =
        lookupConds.length > 0
          ? await db
              .select()
              .from(products)
              .where(
                and(
                  eq(products.businessId, bizId),
                  eq(products.archived, false),
                  or(...lookupConds)!
                )
              )
              .limit(1)
          : [];
      prod = pRows[0];
      if (prod) {
        const ens = await ensureProductQr(db, bizId, prod, resolvePublicBaseUrl(req));
        qr = ens.qr;
      }
    }

    if (!prod) {
      res.status(404).json({ error: `No product found matching "${candidate}".` });
      return;
    }

    let stock = 0;
    if (branchId > 0) {
      const invRows = await db
        .select({ quantity: inventory.quantity })
        .from(inventory)
        .where(and(eq(inventory.branchId, branchId), eq(inventory.productId, prod.id)))
        .limit(1);
      stock = invRows[0]?.quantity ?? 0;
    } else {
      const invRows = await db
        .select({ quantity: inventory.quantity })
        .from(inventory)
        .where(and(eq(inventory.businessId, bizId), eq(inventory.productId, prod.id)));
      stock = invRows.reduce((s, r) => s + r.quantity, 0);
    }

    const ua = String(req.headers['user-agent'] || '').slice(0, 200);
    void db
      .insert(qrScanEvents)
      .values({
        businessId: bizId,
        productId: prod.id,
        productQrId: qr?.id ?? null,
        scannedByUserId: ctx.userId,
        source,
        deviceCategory: detectDeviceCategory(ua),
        userAgent: ua,
      })
      .catch(() => {});

    res.json({
      product: {
        ...prod,
        stock,
        qr,
      },
    });
  } catch (err) {
    console.error('POST /api/qr/resolve failed:', err);
    res.status(500).json({ error: 'Failed to resolve scanned QR code.' });
  }
});

// Update QR styling/customization without changing permanent identity
qrRouter.patch('/products/:productId', requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  const productId = Number(req.params.productId);
  const schema = z.object({
    qrColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    bgColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    errorLevel: z.enum(['L', 'M', 'Q', 'H']).optional(),
    showLogo: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!Number.isInteger(productId) || !parsed.success) {
    res.status(400).json({ error: 'Invalid QR customization settings.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const prod = (await db.select().from(products).where(and(eq(products.id, productId), eq(products.businessId, bizId))).limit(1))[0];
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const { qr } = await ensureProductQr(db, bizId, prod, resolvePublicBaseUrl(req));
    const [updated] = await db
      .update(productQrCodes)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(and(eq(productQrCodes.id, qr.id), eq(productQrCodes.businessId, bizId)))
      .returning();

    broadcastToBusiness(bizId, 'products', 'update', productId, undefined, String(req.headers['x-device-key'] || ''));
    res.json({ qr: updated });
  } catch (err) {
    console.error('PATCH /api/qr/products/:productId failed:', err);
    res.status(500).json({ error: 'Failed to update QR customization.' });
  }
});

// Regenerate QR token (rotates token & bumps version — requires explicit confirmation in UI)
qrRouter.post('/products/:productId/regenerate', requireRoles(['Owner', 'Store Manager']), async (req: AuthRequest, res) => {
  const productId = Number(req.params.productId);
  if (!Number.isInteger(productId)) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }

  try {
    const ctx = req.authCtx!;
    const bizId = ctx.businessId!;
    const prod = (await db.select().from(products).where(and(eq(products.id, productId), eq(products.businessId, bizId))).limit(1))[0];
    if (!prod) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const baseUrl = resolvePublicBaseUrl(req);
    const { qr } = await ensureProductQr(db, bizId, prod, baseUrl);
    const newToken = makeQrToken();
    const newUrl = buildProductQrUrl(baseUrl, newToken);

    const [updated] = await db
      .update(productQrCodes)
      .set({
        qrToken: newToken,
        qrCodeValue: newUrl,
        qrVersion: qr.qrVersion + 1,
        status: 'active',
        updatedAt: new Date(),
      })
      .where(and(eq(productQrCodes.id, qr.id), eq(productQrCodes.businessId, bizId)))
      .returning();

    broadcastToBusiness(bizId, 'products', 'update', productId, undefined, String(req.headers['x-device-key'] || ''));
    res.json({ qr: updated });
  } catch (err) {
    console.error('POST /api/qr/products/:productId/regenerate failed:', err);
    res.status(500).json({ error: 'Failed to regenerate QR code.' });
  }
});

// Generate missing QR codes for existing products
qrRouter.post('/repair-missing', requireRoles(['Owner', 'Store Manager', 'Inventory Clerk']), async (req: AuthRequest, res) => {
  try {
    const ctx = req.authCtx!;
    const result = await repairMissingQrsForBusiness(ctx.businessId!, resolvePublicBaseUrl(req));
    if (result.repaired > 0) {
      broadcastToBusiness(ctx.businessId!, 'products', 'bulk', undefined, undefined, String(req.headers['x-device-key'] || ''));
    }
    res.json(result);
  } catch (err) {
    console.error('POST /api/qr/repair-missing failed:', err);
    res.status(500).json({ error: 'Failed to repair missing QR codes.' });
  }
});

// QR Scan Analytics
qrRouter.get('/analytics', async (req: AuthRequest, res) => {
  try {
    const bizId = req.authCtx!.businessId!;
    const [totalRes, byProductRes, byDeviceRes, recentRes] = await Promise.all([
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(qrScanEvents)
        .where(eq(qrScanEvents.businessId, bizId)),
      db.execute(
        sql`SELECT p.id AS product_id, p.name, p.product_code, p.sku, COUNT(e.id)::int AS scans, MAX(e.scanned_at) AS last_scanned_at
            FROM qr_scan_events e
            JOIN products p ON p.id = e.product_id
            WHERE e.business_id = ${bizId}
            GROUP BY p.id, p.name, p.product_code, p.sku
            ORDER BY scans DESC
            LIMIT 20`
      ),
      db.execute(
        sql`SELECT device_category, COUNT(*)::int AS scans
            FROM qr_scan_events
            WHERE business_id = ${bizId}
            GROUP BY device_category
            ORDER BY scans DESC`
      ),
      db
        .select({
          id: qrScanEvents.id,
          productId: qrScanEvents.productId,
          source: qrScanEvents.source,
          deviceCategory: qrScanEvents.deviceCategory,
          scannedAt: qrScanEvents.scannedAt,
        })
        .from(qrScanEvents)
        .where(eq(qrScanEvents.businessId, bizId))
        .orderBy(desc(qrScanEvents.scannedAt))
        .limit(30),
    ]);

    res.json({
      totalScans: totalRes[0]?.total ?? 0,
      topProducts: byProductRes.rows.map((r) => ({
        productId: Number(r.product_id),
        name: String(r.name),
        productCode: String(r.product_code || ''),
        sku: String(r.sku),
        scans: Number(r.scans),
        lastScannedAt: r.last_scanned_at ? new Date(String(r.last_scanned_at)).toISOString() : null,
      })),
      byDeviceCategory: byDeviceRes.rows.map((r) => ({
        deviceCategory: String(r.device_category || 'Unknown'),
        scans: Number(r.scans),
      })),
      recentScans: recentRes,
    });
  } catch (err) {
    console.error('GET /api/qr/analytics failed:', err);
    res.status(500).json({ error: 'Failed to load QR scan analytics.' });
  }
});
