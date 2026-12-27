import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { buildNativeWhatsAppUrl } from '../config/whatsapp';
import type { Invoice, StoreSettings } from '../types';

export function downloadInvoicePDF(invoice: Invoice, settings: StoreSettings) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header band
  doc.setFillColor(31, 16, 142);
  doc.rect(0, 0, pageWidth, 6, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(27, 27, 34);
  doc.text(settings.businessName || 'SmartBill Business', 40, 44);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(70, 69, 83);
  if (settings.address) doc.text(settings.address, 40, 60, { maxWidth: 280 });
  const metaLine = [
    settings.gstin ? `GSTIN: ${settings.gstin}` : null,
    settings.phone ? `Ph: ${settings.phone}` : null,
  ]
    .filter(Boolean)
    .join('  |  ');
  if (metaLine) doc.text(metaLine, 40, 84);

  // Invoice title block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(31, 16, 142);
  doc.text('TAX INVOICE', pageWidth - 40, 44, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(27, 27, 34);
  doc.text(`Invoice #: ${invoice.invoiceNumber}`, pageWidth - 40, 62, { align: 'right' });
  doc.text(`Date: ${invoice.date} ${invoice.time}`, pageWidth - 40, 76, { align: 'right' });
  doc.text(`Mode: ${invoice.mode} (${invoice.status})`, pageWidth - 40, 90, { align: 'right' });

  // Divider
  doc.setDrawColor(200, 196, 213);
  doc.line(40, 108, pageWidth - 40, 108);

  // Bill To
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Billed To:', 40, 128);
  doc.setFont('helvetica', 'normal');
  doc.text(invoice.customerName || 'Walk-in Customer', 96, 128);

  if (settings.upiId) {
    doc.setFontSize(9);
    doc.setTextColor(70, 69, 83);
    doc.text(`Merchant UPI: ${settings.upiId}`, pageWidth - 40, 128, { align: 'right' });
  }

  // Items table
  autoTable(doc, {
    startY: 146,
    head: [['#', 'Item / SKU', 'HSN', 'Qty', 'Rate (INR)', 'GST %', 'Amount (INR)']],
    body: invoice.items.map((it, idx) => {
      const lineTotal = it.lineTotal ?? it.price * it.qty * (1 - it.discountPct / 100);
      return [
        String(idx + 1),
        `${it.name}\n${it.sku}`,
        it.hsnCode || '-',
        String(it.qty),
        it.price.toFixed(2),
        `${it.gstRate}%`,
        lineTotal.toFixed(2),
      ];
    }),
    theme: 'grid',
    headStyles: { fillColor: [31, 16, 142], textColor: 255, fontSize: 9 },
    styles: { fontSize: 8.5, cellPadding: 6, textColor: [27, 27, 34] },
    columnStyles: {
      0: { cellWidth: 26, halign: 'center' },
      3: { halign: 'right', cellWidth: 38 },
      4: { halign: 'right', cellWidth: 68 },
      5: { halign: 'right', cellWidth: 44 },
      6: { halign: 'right', cellWidth: 74 },
    },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 260) + 20;
  const isInter = invoice.taxType === 'INTER';
  const cgst = invoice.cgstAmount && invoice.cgstAmount > 0 ? invoice.cgstAmount : invoice.gstAmount / 2;
  const sgst = invoice.sgstAmount && invoice.sgstAmount > 0 ? invoice.sgstAmount : invoice.gstAmount - cgst;
  const igst = invoice.igstAmount && invoice.igstAmount > 0 ? invoice.igstAmount : invoice.gstAmount;

  const summaryRows: [string, string][] = [['Product Subtotal', `INR ${invoice.subtotal.toFixed(2)}`]];
  if ((invoice.packingCost ?? 0) > 0) {
    summaryRows.push(['Packing Cost', `INR ${(invoice.packingCost ?? 0).toFixed(2)}`]);
  }
  if ((invoice.additionalCost ?? 0) > 0) {
    summaryRows.push(['Additional Cost', `INR ${(invoice.additionalCost ?? 0).toFixed(2)}`]);
  }
  if ((invoice.deliveryCost ?? 0) > 0) {
    summaryRows.push(['Delivery Cost', `INR ${(invoice.deliveryCost ?? 0).toFixed(2)}`]);
  }
  if (invoice.discountAmount > 0) {
    summaryRows.push(['Discount', `-INR ${invoice.discountAmount.toFixed(2)}`]);
  }
  if (isInter) {
    summaryRows.push(['IGST', `INR ${igst.toFixed(2)}`]);
  } else {
    summaryRows.push(['CGST', `INR ${cgst.toFixed(2)}`]);
    summaryRows.push(['SGST', `INR ${sgst.toFixed(2)}`]);
  }
  if (invoice.roundOff && invoice.roundOff !== 0) {
    summaryRows.push(['Round-off', `INR ${invoice.roundOff > 0 ? '+' : ''}${invoice.roundOff.toFixed(2)}`]);
  }

  let y = finalY;
  doc.setFontSize(9.5);
  doc.setTextColor(70, 69, 83);
  for (const [label, val] of summaryRows) {
    doc.text(label, pageWidth - 210, y);
    doc.text(val, pageWidth - 40, y, { align: 'right' });
    y += 16;
  }

  doc.setDrawColor(200, 196, 213);
  doc.line(pageWidth - 210, y - 6, pageWidth - 40, y - 6);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(27, 27, 34);
  doc.text('Grand Total', pageWidth - 210, y + 10);
  doc.text(`INR ${invoice.total.toFixed(2)}`, pageWidth - 40, y + 10, { align: 'right' });

  const paid =
    typeof invoice.amountPaid === 'number'
      ? invoice.amountPaid
      : invoice.status === 'Paid'
      ? invoice.total
      : 0;
  const due =
    typeof invoice.balanceDue === 'number'
      ? invoice.balanceDue
      : Math.max(0, Number((invoice.total - paid).toFixed(2)));
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(70, 69, 83);
  doc.text('Amount Paid', pageWidth - 210, y + 28);
  doc.text(`INR ${paid.toFixed(2)}`, pageWidth - 40, y + 28, { align: 'right' });
  doc.text('Balance Due', pageWidth - 210, y + 42);
  doc.text(`INR ${due.toFixed(2)}`, pageWidth - 40, y + 42, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(119, 117, 132);
  doc.text(
    `Thank you for your business — ${settings.businessName}. This is a computer-generated GST tax invoice.`,
    pageWidth / 2,
    doc.internal.pageSize.getHeight() - 36,
    { align: 'center' }
  );

  doc.save(`${invoice.invoiceNumber}.pdf`);
}

export function buildWhatsAppShareUrl(invoice: Invoice, settings: StoreSettings): string {
  const isFood = settings.businessType === 'restaurant' || settings.businessType === 'bakery';
  const itemLines = (invoice.items ?? []).map((it) => {
    const lineAmt = it.lineTotal ?? it.price * it.qty * (1 - (it.discountPct || 0) / 100);
    return `${it.name} x ${it.qty} — ₹${lineAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  });
  const parts = isFood
    ? [
        invoice.customerName && invoice.customerName.toLowerCase() !== 'walk-in customer'
          ? `Hello ${invoice.customerName},`
          : 'Hello,',
        `Thank you for ${settings.businessType === 'bakery' ? 'ordering from' : 'visiting'} *${settings.businessName}*!`,
        '',
        `Invoice No: ${invoice.invoiceNumber}`,
        invoice.orderType
          ? `Order Type: ${invoice.orderType}${invoice.tableNumber ? ` (Table ${invoice.tableNumber})` : ''}`
          : '',
        itemLines.length > 0 ? '' : '',
        ...(itemLines.length > 0 ? ['Ordered Items:', ...itemLines, ''] : []),
        `Total Amount: ₹${invoice.total.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${invoice.mode} · ${invoice.status})`,
        settings.upiId ? `UPI ID: ${settings.upiId}` : '',
        '',
        'Thank you for your order!',
      ]
    : [
        `*${settings.businessName}* — Tax Invoice`,
        `Invoice #: ${invoice.invoiceNumber}`,
        `Date: ${invoice.date}`,
        `Customer: ${invoice.customerName}`,
        ...(itemLines.length > 0 && itemLines.length <= 12 ? ['', 'Items:', ...itemLines, ''] : []),
        `Total: ₹${invoice.total.toFixed(2)} (${invoice.mode} · ${invoice.status})`,
        settings.upiId ? `UPI ID: ${settings.upiId}` : '',
        '',
        'Thank you for your business!',
      ];
  const msg = parts.filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== '')).join('\n');
  return buildNativeWhatsAppUrl(msg);
}

export function buildEmailShareUrl(invoice: Invoice, settings: StoreSettings): string {
  const subject = `Tax Invoice ${invoice.invoiceNumber} from ${settings.businessName}`;
  const body = [
    `Dear ${invoice.customerName},`,
    '',
    `Please find your invoice summary below:`,
    `Invoice #: ${invoice.invoiceNumber}`,
    `Date: ${invoice.date}`,
    `Subtotal: INR ${invoice.subtotal.toFixed(2)}`,
    `GST: INR ${invoice.gstAmount.toFixed(2)}`,
    `Total: INR ${invoice.total.toFixed(2)}`,
    `Payment Mode: ${invoice.mode} (${invoice.status})`,
    '',
    `Regards,`,
    settings.businessName,
  ].join('\n');
  return `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
