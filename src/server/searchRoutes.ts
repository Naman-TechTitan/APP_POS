import express from 'express';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { customers, inventory, invoices, productQrCodes, products } from '../db/schema.ts';
import { normalizePhoneForUnique } from '../config/features.ts';
import type { AuthRequest } from '../middleware/auth.ts';
import { requireFeature } from './featureService.ts';

export const searchRouter = express.Router();

// ─── Smart Debounced Server-Side Product Autocomplete ─────────────────────────
searchRouter.get(
  '/products',
  requireFeature('product_management', 'pos_billing', 'inventory_management'),
  async (req: AuthRequest, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const branchId = Number(req.query.branchId) || 0;
    const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 12));
    if (!q) {
      res.json({ items: [] });
      return;
    }

    try {
      const bizId = req.authCtx!.businessId!;
      const pattern = `%${q}%`;

      // Also match QR token / code in product_qr_codes
      const qrMatches = await db
        .select({ productId: productQrCodes.productId })
        .from(productQrCodes)
        .where(
          and(
            eq(productQrCodes.businessId, bizId),
            or(ilike(productQrCodes.qrToken, pattern), ilike(productQrCodes.productCode, pattern))
          )
        )
        .limit(15);
      const qrProdIds = qrMatches.map((m) => m.productId);

      const matchExpr = qrProdIds.length
        ? or(
            ilike(products.name, pattern),
            ilike(products.productCode, pattern),
            ilike(products.sku, pattern),
            ilike(products.barcode, pattern),
            ilike(products.category, pattern),
            inArray(products.id, qrProdIds)
          )
        : or(
            ilike(products.name, pattern),
            ilike(products.productCode, pattern),
            ilike(products.sku, pattern),
            ilike(products.barcode, pattern),
            ilike(products.category, pattern)
          );

      const matched = await db
        .select({
          id: products.id,
          productCode: products.productCode,
          sku: products.sku,
          barcode: products.barcode,
          name: products.name,
          category: products.category,
          price: products.price,
          mrp: products.mrp,
          cost: products.cost,
          gstRate: products.gstRate,
          hsnCode: products.hsnCode,
          unit: products.unit,
          weightLabel: products.weightLabel,
          imageUrl: products.imageUrl,
          reorderLevel: products.reorderLevel,
        })
        .from(products)
        .where(and(eq(products.businessId, bizId), eq(products.archived, false), matchExpr))
        .orderBy(products.name)
        .limit(limit);

      if (matched.length === 0) {
        res.json({ items: [] });
        return;
      }

      const prodIds = matched.map((p) => p.id);
      const stockRows = branchId
        ? await db
            .select({ productId: inventory.productId, quantity: inventory.quantity })
            .from(inventory)
            .where(
              and(
                eq(inventory.businessId, bizId),
                eq(inventory.branchId, branchId),
                inArray(inventory.productId, prodIds)
              )
            )
        : await db
            .select({
              productId: inventory.productId,
              quantity: sql<number>`coalesce(sum(${inventory.quantity}), 0)::int`,
            })
            .from(inventory)
            .where(and(eq(inventory.businessId, bizId), inArray(inventory.productId, prodIds)))
            .groupBy(inventory.productId);

      const stockMap = new Map(stockRows.map((s) => [s.productId, s.quantity]));

      res.json({
        items: matched.map((p) => ({
          ...p,
          stock: stockMap.get(p.id) ?? 0,
        })),
      });
    } catch (err) {
      console.error('GET /api/search/products failed:', err);
      res.status(500).json({ error: 'Product search failed.' });
    }
  }
);

// ─── Smart Debounced Server-Side Customer Autocomplete ────────────────────────
searchRouter.get(
  '/customers',
  requireFeature('crm_customers', 'pos_billing', 'invoice_management'),
  async (req: AuthRequest, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const limit = Math.min(25, Math.max(1, Number(req.query.limit) || 10));
    if (!q) {
      res.json({ items: [] });
      return;
    }

    try {
      const bizId = req.authCtx!.businessId!;
      const pattern = `%${q}%`;
      const qDigits = normalizePhoneForUnique(q) ?? q.replace(/\D/g, '');
      const numericId = /^\d+$/.test(q) ? Number(q) : null;

      const conditions = [
        ilike(customers.name, pattern),
        ilike(customers.phone, pattern),
      ];
      if (qDigits.length >= 3) {
        conditions.push(ilike(customers.normalizedPhone, `%${qDigits}%`));
      }
      if (numericId && Number.isSafeInteger(numericId)) {
        conditions.push(eq(customers.id, numericId));
      }

      const matched = await db
        .select({
          id: customers.id,
          name: customers.name,
          phone: customers.phone,
          normalizedPhone: customers.normalizedPhone,
          email: customers.email,
          address: customers.address,
          city: customers.city,
          gstin: customers.gstin,
          udhaarBalance: customers.udhaarBalance,
          totalSpent: customers.totalSpent,
          lastVisit: customers.lastVisit,
          status: customers.status,
        })
        .from(customers)
        .where(and(eq(customers.businessId, bizId), or(...conditions)))
        .orderBy(desc(customers.totalSpent), customers.name)
        .limit(limit);

      if (matched.length === 0) {
        res.json({ items: [] });
        return;
      }

      // Attach recent transaction summary per matched customer
      const custIds = matched.map((c) => c.id);
      const recentRows = await db
        .select({
          customerId: invoices.customerId,
          invoiceNumber: invoices.invoiceNumber,
          date: invoices.date,
          total: invoices.total,
          status: invoices.status,
        })
        .from(invoices)
        .where(and(eq(invoices.businessId, bizId), inArray(invoices.customerId, custIds)))
        .orderBy(desc(invoices.id))
        .limit(40);

      const latestInvMap = new Map<number, { invoiceNumber: string; date: string; total: number; status: string }>();
      for (const inv of recentRows) {
        if (inv.customerId && !latestInvMap.has(inv.customerId)) {
          latestInvMap.set(inv.customerId, {
            invoiceNumber: inv.invoiceNumber,
            date: inv.date,
            total: inv.total,
            status: inv.status,
          });
        }
      }

      res.json({
        items: matched.map((c) => ({
          ...c,
          lastInvoice: latestInvMap.get(c.id) ?? null,
        })),
      });
    } catch (err) {
      console.error('GET /api/search/customers failed:', err);
      res.status(500).json({ error: 'Customer search failed.' });
    }
  }
);
