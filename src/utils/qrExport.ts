import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { Product } from '../types';
import { formatINR } from './format';

export interface QRExportOptions {
  size?: number;
  qrColor?: string;
  bgColor?: string;
  errorLevel?: 'L' | 'M' | 'Q' | 'H';
  includeName?: boolean;
  includePid?: boolean;
  includePrice?: boolean;
  includeSku?: boolean;
  businessName?: string;
}

export function getCanonicalProductQrUrl(product: Product): string {
  if (product.qr?.qrCodeValue) return product.qr.qrCodeValue;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://smartbill.app';
  const code = product.productCode || product.sku;
  return `${origin}/p/${encodeURIComponent(code)}`;
}

export function sanitizeFilenameSegment(val: string): string {
  return val
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'Item';
}

export function buildQrFilename(product: Product, ext: 'png' | 'svg' | 'pdf'): string {
  const pid = sanitizeFilenameSegment(product.productCode || product.sku);
  const name = sanitizeFilenameSegment(product.name);
  return `${pid}_${name}.${ext}`;
}

export async function generateQrPngDataUrl(product: Product, opts: QRExportOptions = {}): Promise<string> {
  const payload = getCanonicalProductQrUrl(product);
  const color = opts.qrColor ?? product.qr?.qrColor ?? '#0f172a';
  const bg = opts.bgColor ?? product.qr?.bgColor ?? '#ffffff';
  const level = opts.errorLevel ?? product.qr?.errorLevel ?? 'M';
  const size = opts.size ?? 512;

  const rawQr = await QRCode.toDataURL(payload, {
    width: size,
    margin: 2,
    errorCorrectionLevel: level,
    color: { dark: color, light: bg },
  });

  if (!opts.includeName && !opts.includePid && !opts.includePrice) {
    return rawQr;
  }

  // Render labelled card onto canvas
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('QR image render failed'));
    img.src = rawQr;
  });

  const pad = 28;
  const footerHeight = (opts.includeName ? 34 : 0) + (opts.includePid ? 24 : 0) + (opts.includePrice ? 28 : 0) + 18;
  const canvas = document.createElement('canvas');
  canvas.width = size + pad * 2;
  canvas.height = size + pad * 2 + footerHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, pad, pad, size, size);

  let y = size + pad + 26;
  ctx.textAlign = 'center';
  ctx.fillStyle = color;

  if (opts.includeName) {
    ctx.font = `700 ${Math.round(size * 0.05)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(product.name.slice(0, 34), canvas.width / 2, y);
    y += 30;
  }
  if (opts.includePid) {
    ctx.fillStyle = '#64748b';
    ctx.font = `600 ${Math.round(size * 0.036)}px ui-monospace, monospace`;
    ctx.fillText(product.productCode || product.sku, canvas.width / 2, y);
    y += 24;
  }
  if (opts.includePrice) {
    ctx.fillStyle = color;
    ctx.font = `700 ${Math.round(size * 0.048)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(formatINR(product.price), canvas.width / 2, y);
  }
  return canvas.toDataURL('image/png');
}

export async function generateQrSvgString(product: Product, opts: QRExportOptions = {}): Promise<string> {
  const payload = getCanonicalProductQrUrl(product);
  const color = opts.qrColor ?? product.qr?.qrColor ?? '#0f172a';
  const bg = opts.bgColor ?? product.qr?.bgColor ?? '#ffffff';
  const level = opts.errorLevel ?? product.qr?.errorLevel ?? 'M';
  return QRCode.toString(payload, {
    type: 'svg',
    margin: 2,
    width: opts.size ?? 512,
    errorCorrectionLevel: level,
    color: { dark: color, light: bg },
  });
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function downloadSingleQrPng(product: Product, opts: QRExportOptions = {}) {
  const dataUrl = await generateQrPngDataUrl(product, opts);
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  triggerBlobDownload(blob, buildQrFilename(product, 'png'));
}

export async function downloadSingleQrSvg(product: Product, opts: QRExportOptions = {}) {
  const svg = await generateQrSvgString(product, opts);
  triggerBlobDownload(new Blob([svg], { type: 'image/svg+xml' }), buildQrFilename(product, 'svg'));
}

export async function downloadSingleQrPdf(product: Product, opts: QRExportOptions = {}) {
  const dataUrl = await generateQrPngDataUrl(product, { ...opts, size: 512, includeName: false, includePid: false, includePrice: false });
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a6' });
  const pw = doc.internal.pageSize.getWidth();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  if (opts.businessName) doc.text(opts.businessName, pw / 2, 14, { align: 'center' });
  doc.addImage(dataUrl, 'PNG', (pw - 64) / 2, 22, 64, 64);
  doc.setFontSize(12);
  doc.text(product.name, pw / 2, 96, { align: 'center', maxWidth: pw - 16 });
  doc.setFont('courier', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(`PID: ${product.productCode || '-'}  |  SKU: ${product.sku}`, pw / 2, 108, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(37, 99, 235);
  doc.text(`INR ${product.price.toFixed(2)}`, pw / 2, 120, { align: 'center' });
  doc.save(buildQrFilename(product, 'pdf'));
}

export async function downloadBulkQrZip(
  products: Product[],
  format: 'png' | 'svg',
  opts: QRExportOptions = {},
  onProgress?: (done: number, total: number) => void
) {
  const zip = new JSZip();
  const total = products.length;
  for (let i = 0; i < total; i++) {
    const p = products[i];
    const filename = buildQrFilename(p, format);
    if (format === 'png') {
      const dataUrl = await generateQrPngDataUrl(p, {
        ...opts,
        size: opts.size ?? 512,
        includeName: opts.includeName ?? true,
        includePid: opts.includePid ?? true,
        includePrice: opts.includePrice ?? true,
      });
      const base64 = dataUrl.split(',')[1];
      zip.file(filename, base64, { base64: true });
    } else {
      const svg = await generateQrSvgString(p, opts);
      zip.file(filename, svg);
    }
    onProgress?.(i + 1, total);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const dateStr = new Date().toISOString().slice(0, 10);
  triggerBlobDownload(blob, `smartbill-qr-${format}-${total}-items-${dateStr}.zip`);
}

export interface CombinedPdfConfig {
  perPage: 1 | 2 | 4 | 6 | 8 | 12 | 24;
  paper: 'a4' | 'a5';
  orientation: 'portrait' | 'landscape';
  marginMm: number;
  showBorders: boolean;
  showName: boolean;
  showPid: boolean;
  showPrice: boolean;
  showSku: boolean;
  businessName?: string;
}

function getGridDims(perPage: CombinedPdfConfig['perPage'], landscape: boolean): { cols: number; rows: number } {
  switch (perPage) {
    case 1: return { cols: 1, rows: 1 };
    case 2: return landscape ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
    case 4: return { cols: 2, rows: 2 };
    case 6: return landscape ? { cols: 3, rows: 2 } : { cols: 2, rows: 3 };
    case 8: return landscape ? { cols: 4, rows: 2 } : { cols: 2, rows: 4 };
    case 12: return landscape ? { cols: 4, rows: 3 } : { cols: 3, rows: 4 };
    case 24: return landscape ? { cols: 6, rows: 4 } : { cols: 4, rows: 6 };
  }
}

export async function downloadCombinedQrPdf(
  products: Product[],
  cfg: CombinedPdfConfig,
  onProgress?: (done: number, total: number) => void
) {
  const doc = new jsPDF({ orientation: cfg.orientation, unit: 'mm', format: cfg.paper });
  const pw = doc.internal.pageSize.getWidth();
  const ph = doc.internal.pageSize.getHeight();
  const { cols, rows } = getGridDims(cfg.perPage, cfg.orientation === 'landscape');
  const usableW = pw - cfg.marginMm * 2;
  const usableH = ph - cfg.marginMm * 2;
  const gap = 3;
  const cellW = (usableW - gap * (cols - 1)) / cols;
  const cellH = (usableH - gap * (rows - 1)) / rows;

  for (let i = 0; i < products.length; i++) {
    const idxOnPage = i % cfg.perPage;
    if (i > 0 && idxOnPage === 0) doc.addPage();
    const r = Math.floor(idxOnPage / cols);
    const c = idxOnPage % cols;
    const x = cfg.marginMm + c * (cellW + gap);
    const y = cfg.marginMm + r * (cellH + gap);

    if (cfg.showBorders) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.3);
      doc.roundedRect(x, y, cellW, cellH, 1.5, 1.5, 'S');
    }

    const p = products[i];
    const qrDataUrl = await generateQrPngDataUrl(p, { size: 320, includeName: false, includePid: false, includePrice: false });
    const textLines = (cfg.showName ? 1 : 0) + (cfg.showPid || cfg.showSku ? 1 : 0) + (cfg.showPrice ? 1 : 0);
    const reservedTextH = textLines * Math.max(4, Math.min(8, cellH * 0.14)) + 4;
    const qrSize = Math.max(12, Math.min(cellW - 6, cellH - reservedTextH - 4));
    const qrX = x + (cellW - qrSize) / 2;
    const qrY = y + 2.5;
    doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

    let ty = qrY + qrSize + 4;
    doc.setTextColor(15, 23, 42);
    if (cfg.showName) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(Math.max(5.5, Math.min(11, cellW * 0.14)));
      doc.text(p.name.slice(0, cfg.perPage >= 12 ? 18 : 30), x + cellW / 2, ty, { align: 'center', maxWidth: cellW - 3 });
      ty += Math.max(3.5, Math.min(6, cellH * 0.1));
    }
    if (cfg.showPid || cfg.showSku) {
      doc.setFont('courier', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.setFontSize(Math.max(5, Math.min(8.5, cellW * 0.1)));
      const label = [cfg.showPid ? p.productCode : '', cfg.showSku ? p.sku : ''].filter(Boolean).join(' · ');
      doc.text(label, x + cellW / 2, ty, { align: 'center', maxWidth: cellW - 3 });
      ty += Math.max(3.2, Math.min(5.5, cellH * 0.09));
    }
    if (cfg.showPrice) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(37, 99, 235);
      doc.setFontSize(Math.max(6, Math.min(11, cellW * 0.15)));
      doc.text(`INR ${p.price.toFixed(0)}`, x + cellW / 2, ty, { align: 'center' });
    }
    onProgress?.(i + 1, products.length);
  }

  doc.save(`smartbill-qr-sheet-${products.length}-labels-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export async function copyQrImageToClipboard(product: Product, opts: QRExportOptions = {}): Promise<void> {
  const dataUrl = await generateQrPngDataUrl(product, { ...opts, size: 512, includeName: true, includePid: true, includePrice: true });
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const ClipboardItemCtor = (window as unknown as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
  if (ClipboardItemCtor && navigator.clipboard?.write) {
    await navigator.clipboard.write([new ClipboardItemCtor({ 'image/png': blob })]);
  } else {
    throw new Error('Clipboard image copy is not supported on this browser.');
  }
}
