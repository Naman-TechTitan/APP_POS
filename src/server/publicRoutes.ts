import express from 'express';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { and, eq, gt, or } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  businesses,
  businessSettings,
  inventory,
  invoiceItems,
  invoicePublicLinks,
  invoices,
  productQrCodes,
  products,
  qrScanEvents,
  users,
} from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { detectDeviceCategory } from './qrHelpers.ts';

export const publicRouter = express.Router();

// Helper to optionally authenticate caller (never fails public endpoint)
async function getOptionalAuthUser(req: express.Request): Promise<{ userId: number; businessId: number | null; role: string } | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const rows = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
    if (!rows[0]) return null;
    return { userId: rows[0].id, businessId: rows[0].businessId, role: rows[0].role };
  } catch {
    return null;
  }
}

// Public product QR lookup — never exposes cost, margin, supplier, or stock unless authorized for same business
publicRouter.get('/product/:identifier', async (req, res) => {
  const raw = String(req.params.identifier || '').trim();
  if (!raw || raw.length > 100) {
    res.status(400).json({ error: 'Invalid product identifier.' });
    return;
  }

  try {
    const qrRows = await db
      .select()
      .from(productQrCodes)
      .where(or(eq(productQrCodes.qrToken, raw), eq(productQrCodes.productCode, raw.toUpperCase())))
      .limit(1);

    let prod: typeof products.$inferSelect | undefined;
    let qr = qrRows[0] ?? null;

    if (qr) {
      const pRows = await db
        .select()
        .from(products)
        .where(and(eq(products.id, qr.productId), eq(products.businessId, qr.businessId), eq(products.archived, false)))
        .limit(1);
      prod = pRows[0];
    } else {
      const pRows = await db
        .select()
        .from(products)
        .where(and(eq(products.productCode, raw.toUpperCase()), eq(products.archived, false)))
        .limit(1);
      prod = pRows[0];
    }

    if (!prod) {
      res.status(404).json({ error: 'Product not found or archived.' });
      return;
    }

    const biz = (await db.select({ name: businesses.name, currency: businesses.currency }).from(businesses).where(eq(businesses.id, prod.businessId)).limit(1))[0];
    const authUser = await getOptionalAuthUser(req);
    const isAuthorizedMember = Boolean(authUser && authUser.businessId === prod.businessId);

    // Log real scan event
    const ua = String(req.headers['user-agent'] || '').slice(0, 200);
    void db
      .insert(qrScanEvents)
      .values({
        businessId: prod.businessId,
        productId: prod.id,
        productQrId: qr?.id ?? null,
        scannedByUserId: authUser?.userId ?? null,
        source: 'public_link',
        deviceCategory: detectDeviceCategory(ua),
        userAgent: ua,
      })
      .catch(() => {});

    let stockAvailability: number | null = null;
    if (isAuthorizedMember) {
      const invRows = await db
        .select({ quantity: inventory.quantity })
        .from(inventory)
        .where(and(eq(inventory.businessId, prod.businessId), eq(inventory.productId, prod.id)));
      stockAvailability = invRows.reduce((s, r) => s + r.quantity, 0);
    }

    res.json({
      product: {
        id: isAuthorizedMember ? prod.id : undefined,
        productCode: prod.productCode || qr?.productCode || raw,
        name: prod.name,
        imageUrl: prod.imageUrl || '',
        price: prod.price,
        sku: prod.sku,
        barcode: prod.barcode || '',
        category: prod.category,
        unit: prod.unit,
        gstRate: prod.gstRate,
        qrVersion: qr?.qrVersion ?? 1,
        storeName: biz?.name ?? 'SmartBill Store',
        currency: biz?.currency ?? 'INR',
        authorized: isAuthorizedMember,
        stock: stockAvailability,
      },
    });
  } catch (err) {
    console.error('GET /api/public/product failed:', err);
    res.status(500).json({ error: 'Failed to retrieve product information.' });
  }
});

// Public invoice view (via secure random non-sequential token)
async function loadPublicInvoice(token: string) {
  const linkRows = await db
    .select()
    .from(invoicePublicLinks)
    .where(and(eq(invoicePublicLinks.token, token), gt(invoicePublicLinks.expiresAt, new Date())))
    .limit(1);
  const link = linkRows[0];
  if (!link) return null;

  const [invRows, bizRows, settRows, items] = await Promise.all([
    db.select().from(invoices).where(and(eq(invoices.id, link.invoiceId), eq(invoices.businessId, link.businessId))).limit(1),
    db.select().from(businesses).where(eq(businesses.id, link.businessId)).limit(1),
    db.select().from(businessSettings).where(eq(businessSettings.businessId, link.businessId)).limit(1),
    db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, link.invoiceId)),
  ]);

  const inv = invRows[0];
  if (!inv) return null;
  const biz = bizRows[0];
  const sett = settRows[0];

  return { link, inv, biz, sett, items };
}

publicRouter.get('/invoice/:token', async (req, res) => {
  const token = String(req.params.token || '').trim();
  if (!token || token.length < 16 || token.length > 128) {
    res.status(400).json({ error: 'Invalid invoice link.' });
    return;
  }
  try {
    const bundle = await loadPublicInvoice(token);
    if (!bundle) {
      res.status(404).json({ error: 'This invoice link is invalid or has expired.' });
      return;
    }
    const { inv, biz, sett, items } = bundle;
    res.json({
      invoice: {
        invoiceNumber: inv.invoiceNumber,
        date: inv.date,
        time: inv.time,
        customerName: inv.customerName,
        mode: inv.mode,
        status: inv.status,
        subtotal: inv.subtotal,
        gstAmount: inv.gstAmount,
        discountAmount: inv.discountAmount,
        packingCost: inv.packingCost || 0,
        additionalCost: inv.additionalCost || 0,
        deliveryCost: inv.deliveryCost || 0,
        totalAdditionalCharges: inv.totalAdditionalCharges || 0,
        total: inv.total,
        amountPaid: inv.status === 'Paid' ? inv.total : 0,
        remainingBalance: inv.status === 'Paid' ? 0 : inv.total,
        items: items.map((it) => ({
          name: it.name,
          sku: it.sku,
          hsnCode: it.hsnCode,
          qty: it.qty,
          price: it.price,
          gstRate: it.gstRate,
          discountPct: it.discountPct,
          lineTotal: it.lineTotal,
        })),
      },
      business: {
        name: biz?.name ?? 'SmartBill Business',
        address: biz?.address ?? '',
        gstin: biz?.gstin ?? '',
        phone: biz?.phone ?? '',
        upiId: sett?.upiId ?? '',
        terms: sett?.invoiceTerms ?? '',
        logoUrl: sett?.businessLogoUrl ?? '',
      },
    });
  } catch (err) {
    console.error('GET /api/public/invoice failed:', err);
    res.status(500).json({ error: 'Failed to load shared invoice.' });
  }
});

// Server-generated real Invoice PDF for public share links & automated attachments
export function buildServerInvoicePdfBuffer(bundle: NonNullable<Awaited<ReturnType<typeof loadPublicInvoice>>>): Buffer {
  const { inv, biz, sett, items } = bundle;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 6, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(biz?.name || 'SmartBill Business', 40, 44);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  if (biz?.address) doc.text(biz.address, 40, 60, { maxWidth: 280 });
  const metaLine = [biz?.gstin ? `GSTIN: ${biz.gstin}` : null, biz?.phone ? `Ph: ${biz.phone}` : null].filter(Boolean).join('  |  ');
  if (metaLine) doc.text(metaLine, 40, 84);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(37, 99, 235);
  doc.text('TAX INVOICE', pageWidth - 40, 44, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Invoice #: ${inv.invoiceNumber}`, pageWidth - 40, 62, { align: 'right' });
  doc.text(`Date: ${inv.date} ${inv.time}`, pageWidth - 40, 76, { align: 'right' });
  doc.text(`Mode: ${inv.mode} (${inv.status})`, pageWidth - 40, 90, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.line(40, 108, pageWidth - 40, 108);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Billed To:', 40, 128);
  doc.setFont('helvetica', 'normal');
  doc.text(inv.customerName || 'Walk-in Customer', 96, 128);
  if (sett?.upiId) {
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(`UPI: ${sett.upiId}`, pageWidth - 40, 128, { align: 'right' });
  }

  autoTable(doc, {
    startY: 146,
    head: [['#', 'Item / SKU', 'HSN', 'Qty', 'Rate (INR)', 'GST %', 'Amount (INR)']],
    body: items.map((it, idx) => [
      String(idx + 1),
      `${it.name}\n${it.sku}`,
      it.hsnCode || '-',
      String(it.qty),
      it.price.toFixed(2),
      `${it.gstRate}%`,
      it.lineTotal.toFixed(2),
    ]),
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 9 },
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [15, 23, 42] },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 260) + 20;
  const cgst = inv.gstAmount / 2;
  const sgst = inv.gstAmount / 2;
  const paid = inv.status === 'Paid' ? inv.total : 0;
  const balance = inv.total - paid;

  const summary: [string, string][] = [
    ['Product Subtotal', `INR ${inv.subtotal.toFixed(2)}`],
  ];
  if ((inv.packingCost || 0) > 0) summary.push(['Packing Cost', `INR ${inv.packingCost.toFixed(2)}`]);
  if ((inv.additionalCost || 0) > 0) summary.push(['Additional Cost', `INR ${inv.additionalCost.toFixed(2)}`]);
  if ((inv.deliveryCost || 0) > 0) summary.push(['Delivery Cost', `INR ${inv.deliveryCost.toFixed(2)}`]);
  if (inv.discountAmount > 0) summary.push(['Discount', `-INR ${inv.discountAmount.toFixed(2)}`]);
  summary.push(['CGST', `INR ${cgst.toFixed(2)}`]);
  summary.push(['SGST', `INR ${sgst.toFixed(2)}`]);
  summary.push(['Grand Total', `INR ${inv.total.toFixed(2)}`]);
  summary.push(['Amount Paid', `INR ${paid.toFixed(2)}`]);
  summary.push(['Balance Due', `INR ${balance.toFixed(2)}`]);

  let y = finalY;
  doc.setFontSize(9.5);
  for (const [label, val] of summary) {
    const isTotal = label === 'Grand Total';
    doc.setFont('helvetica', isTotal ? 'bold' : 'normal');
    doc.setTextColor(isTotal ? 15 : 71, isTotal ? 23 : 85, isTotal ? 42 : 105);
    doc.text(label, pageWidth - 210, y);
    doc.text(val, pageWidth - 40, y, { align: 'right' });
    y += 16;
  }

  if (sett?.invoiceTerms) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Terms: ${sett.invoiceTerms}`, 40, doc.internal.pageSize.getHeight() - 52, {
      maxWidth: pageWidth - 80,
    });
  }

  doc.setFontSize(8);
  doc.text(`Thank you for shopping with ${biz?.name || 'us'}.`, pageWidth / 2, doc.internal.pageSize.getHeight() - 32, {
    align: 'center',
  });

  const arrBuf = doc.output('arraybuffer');
  return Buffer.from(arrBuf);
}

publicRouter.get('/invoice/:token/pdf', async (req, res) => {
  const token = String(req.params.token || '').trim();
  if (!token || token.length < 16 || token.length > 128) {
    res.status(400).json({ error: 'Invalid invoice link.' });
    return;
  }
  try {
    const bundle = await loadPublicInvoice(token);
    if (!bundle) {
      res.status(404).json({ error: 'This invoice link is invalid or has expired.' });
      return;
    }
    const pdfBuf = buildServerInvoicePdfBuffer(bundle);
    const safeName = bundle.inv.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    console.error('GET /api/public/invoice/:token/pdf failed:', err);
    res.status(500).json({ error: 'Failed to generate invoice PDF.' });
  }
});

export { loadPublicInvoice };
