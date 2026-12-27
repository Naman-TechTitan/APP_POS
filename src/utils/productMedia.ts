// Client-side presentation metadata for optional product thumbnails & QR label settings
// (Does not replace PostgreSQL business records; enriches visual cards and QR payload format)

export interface ProductMediaMeta {
  imageUrl?: string;
  qrPayloadType?: 'sku' | 'url' | 'json';
  qrCustomNote?: string;
}

const STORAGE_KEY = 'smartbill_product_media_v1';

export function getAllProductMedia(): Record<string, ProductMediaMeta> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getProductMedia(productId: number): ProductMediaMeta {
  return getAllProductMedia()[String(productId)] ?? {};
}

export function saveProductMedia(productId: number, meta: ProductMediaMeta): void {
  try {
    const all = getAllProductMedia();
    all[String(productId)] = { ...all[String(productId)], ...meta };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota errors
  }
}

export function buildQRPayload(
  product: { id: number; productCode?: string; sku?: string; name: string; price: number; hsnCode?: string; gstRate: number },
  meta?: ProductMediaMeta,
  businessName?: string
): string {
  const code = (product.productCode || product.sku || '').trim();
  const type = meta?.qrPayloadType ?? 'sku';
  if (type === 'json') {
    return JSON.stringify({
      id: product.id,
      pid: product.productCode || undefined,
      sku: product.sku || undefined,
      name: product.name,
      price: product.price,
      gst: product.gstRate,
      hsn: product.hsnCode || undefined,
      store: businessName || undefined,
      note: meta?.qrCustomNote || undefined,
    });
  }
  if (type === 'url') {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://smartbill.app';
    if (product.productCode) return `${base}/p/${encodeURIComponent(product.productCode)}`;
    return `${base}/?sku=${encodeURIComponent(code)}&id=${product.id}`;
  }
  return meta?.qrCustomNote ? `${code} | ${meta.qrCustomNote}` : code;
}

export function isValidImageUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(url);
}
