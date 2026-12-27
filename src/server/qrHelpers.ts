import crypto from 'crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { db } from '../db/index.ts';
import { businessSettings, productQrCodes, products } from '../db/schema.ts';

type DbLike = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

export function resolvePublicBaseUrl(req?: Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl;
  if (req) {
    const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (hostHeader) return `${protoHeader}://${hostHeader}`;
  }
  return 'https://smartbill.app';
}

export function buildProductQrUrl(baseUrl: string, tokenOrCode: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return `${cleanBase}/p/${encodeURIComponent(tokenOrCode)}`;
}

export function formatProductCode(seq: number): string {
  return `PID-${String(Math.max(1, seq)).padStart(6, '0')}`;
}

export async function allocateProductCodeBatch(
  tx: DbLike,
  businessId: number,
  count: number
): Promise<string[]> {
  const safeCount = Math.max(1, Math.floor(count));
  const res = await tx.execute(
    sql`SELECT id, next_product_seq FROM business_settings WHERE business_id = ${businessId} FOR UPDATE`
  );
  const row = res.rows[0] as { id: number; next_product_seq: number } | undefined;
  let seq = row ? Number(row.next_product_seq) : 1;
  if (!Number.isFinite(seq) || seq < 1) seq = 1;

  // Safeguard against any manual/legacy inserts that bypassed next_product_seq
  const maxRes = await tx.execute(
    sql`SELECT COALESCE(MAX(NULLIF(regexp_replace(product_code, '[^0-9]', '', 'g'), '')::bigint), 0) AS max_seq
        FROM products
        WHERE business_id = ${businessId}
          AND (product_code LIKE 'PID-%' OR product_code LIKE 'P-%')`
  );
  const maxExisting = Number((maxRes.rows[0] as { max_seq?: string | number } | undefined)?.max_seq ?? 0);
  if (Number.isFinite(maxExisting) && maxExisting >= seq) {
    seq = maxExisting + 1;
  }

  const codes: string[] = [];
  for (let i = 0; i < safeCount; i++) {
    codes.push(formatProductCode(seq + i));
  }
  const nextSeq = seq + safeCount;

  if (row) {
    await tx
      .update(businessSettings)
      .set({ nextProductSeq: nextSeq, updatedAt: new Date() })
      .where(eq(businessSettings.id, row.id));
  } else {
    await tx
      .insert(businessSettings)
      .values({ businessId, nextProductSeq: nextSeq })
      .onConflictDoNothing();
  }
  return codes;
}

export async function allocateProductCode(tx: DbLike, businessId: number): Promise<string> {
  const [code] = await allocateProductCodeBatch(tx, businessId, 1);
  return code;
}

export function makeQrToken(): string {
  return `qr_${crypto.randomBytes(9).toString('base64url')}`;
}

export function detectDeviceCategory(userAgent: string): 'Mobile' | 'Tablet' | 'Desktop' | 'Scanner' | 'Unknown' {
  const ua = userAgent || '';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return 'Tablet';
  if (/Android|iPhone|iPod|Mobile/i.test(ua)) return 'Mobile';
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'Desktop';
  return 'Unknown';
}

export function parseUserAgentMeta(userAgent: string): { os: string; browser: string; deviceType: string } {
  const ua = userAgent || '';
  let os = 'Unknown OS';
  if (/Windows NT 10/i.test(ua)) os = 'Windows';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/iPad/i.test(ua)) os = 'iPadOS';
  else if (/iPhone|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/CrOS/i.test(ua)) os = 'ChromeOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  let deviceType = 'Desktop';
  if (/iPad|Tablet/i.test(ua)) deviceType = 'Tablet';
  else if (/Android.*Mobile|iPhone|iPod/i.test(ua)) deviceType = 'Mobile Phone';
  else if (/Android/i.test(ua)) deviceType = 'Android Tablet';
  else if (/Macintosh/i.test(ua)) deviceType = 'MacBook / Mac';
  else if (/Windows/i.test(ua)) deviceType = 'Windows PC';

  return { os, browser, deviceType };
}

/**
 * Ensures a permanent product_code and product_qr_codes row exists for a product.
 * Idempotent: never alters an existing QR record's token/value/code!
 */
export async function ensureProductQr(
  tx: DbLike,
  businessId: number,
  product: { id: number; productCode?: string | null; sku: string },
  baseUrl: string
) {
  const existing = await tx
    .select()
    .from(productQrCodes)
    .where(and(eq(productQrCodes.businessId, businessId), eq(productQrCodes.productId, product.id)))
    .limit(1);

  if (existing[0]) {
    if (!product.productCode) {
      await tx
        .update(products)
        .set({ productCode: existing[0].productCode })
        .where(eq(products.id, product.id));
    }
    return { qr: existing[0], created: false };
  }

  let productCode = (product.productCode || '').trim();
  if (!productCode) {
    productCode = await allocateProductCode(tx, businessId);
    await tx
      .update(products)
      .set({ productCode })
      .where(eq(products.id, product.id));
  }

  const qrToken = makeQrToken();
  const qrCodeValue = buildProductQrUrl(baseUrl, productCode);

  const [created] = await tx
    .insert(productQrCodes)
    .values({
      businessId,
      productId: product.id,
      productCode,
      qrToken,
      qrCodeValue,
      qrVersion: 1,
      status: 'active',
      qrColor: '#0f172a',
      bgColor: '#ffffff',
      errorLevel: 'M',
      showLogo: false,
    })
    .onConflictDoNothing()
    .returning();

  if (created) return { qr: created, created: true };

  // Handle race condition gracefully
  const refetched = await tx
    .select()
    .from(productQrCodes)
    .where(and(eq(productQrCodes.businessId, businessId), eq(productQrCodes.productId, product.id)))
    .limit(1);
  return { qr: refetched[0]!, created: false };
}

/**
 * Generates permanent QR codes for any products in a business missing a QR row.
 */
export async function repairMissingQrsForBusiness(businessId: number, baseUrl: string) {
  return db.transaction(async (tx) => {
    const allProds = await tx
      .select({ id: products.id, productCode: products.productCode, sku: products.sku })
      .from(products)
      .where(eq(products.businessId, businessId));

    const existingQrs = await tx
      .select({ productId: productQrCodes.productId })
      .from(productQrCodes)
      .where(eq(productQrCodes.businessId, businessId));

    const hasQr = new Set(existingQrs.map((q) => q.productId));
    let repaired = 0;

    for (const p of allProds) {
      if (!hasQr.has(p.id)) {
        const res = await ensureProductQr(tx, businessId, p, baseUrl);
        if (res.created) repaired += 1;
      }
    }
    return { totalProducts: allProds.length, repaired };
  });
}
