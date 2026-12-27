import { useEffect, useState } from 'react';
import { ArrowLeft, Loader2, Package, Receipt, ShoppingBag } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { formatINR } from '../utils/format';

interface PublicProductData {
  productCode: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  unit: string;
  price: number;
  imageUrl: string;
  businessName: string;
  stock?: number | null;
  authorized?: boolean;
}

export function PublicProductPage({ code }: { code: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [product, setProduct] = useState<PublicProductData | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        // Use authFetch if user is signed in so stock visibility works for authorized staff,
        // fallback cleanly to unauthenticated fetch for public QR scans.
        let res: Response;
        try {
          res = await authFetch(`/api/public/product/${encodeURIComponent(code)}?source=public_page`);
        } catch {
          res = await fetch(`/api/public/product/${encodeURIComponent(code)}?source=public_page`);
        }
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setError(json?.error || 'Product not found.');
          return;
        }
        setProduct(json.product ?? json);
      } catch {
        if (active) setError('Unable to load product information.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [code]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 bg-[#0F172A] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-blue-400" />
            <span className="font-headline font-bold text-sm">SmartBill Product Card</span>
          </div>
          <span className="font-mono text-[11px] text-slate-300">{code}</span>
        </div>

        {loading ? (
          <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" /> Loading latest product info...
          </div>
        ) : error || !product ? (
          <div className="p-8 text-center space-y-3">
            <Package className="w-10 h-10 text-slate-300 mx-auto" />
            <div className="font-semibold text-sm text-slate-900 dark:text-white">
              Product Unavailable
            </div>
            <p className="text-xs text-slate-500">{error || 'This product QR link is no longer active.'}</p>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:underline pt-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Open SmartBill
            </a>
          </div>
        ) : (
          <div className="p-6 space-y-5">
            <div className="flex items-start gap-4">
              {product.imageUrl ? (
                <img
                  src={product.imageUrl}
                  alt={product.name}
                  className="w-20 h-20 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-20 h-20 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                  <ShoppingBag className="w-8 h-8 text-slate-400" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                  {product.businessName}
                </div>
                <h1 className="font-headline text-lg font-bold text-slate-900 dark:text-white leading-snug">
                  {product.name}
                </h1>
                <div className="text-xs text-slate-500 mt-0.5">{product.category}</div>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex items-center justify-between">
              <div>
                <div className="text-[11px] text-slate-500">Selling Price / MRP</div>
                <div className="font-headline text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatINR(product.price, 2)}
                </div>
              </div>
              <div className="text-right text-xs text-slate-500">
                <div>per {product.unit || 'Unit'}</div>
                {product.authorized && typeof product.stock === 'number' && (
                  <div
                    className={`mt-1 font-semibold ${
                      product.stock > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {product.stock > 0 ? `${product.stock} in stock` : 'Out of stock'}
                  </div>
                )}
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs">
              <dt className="text-slate-400">Product ID</dt>
              <dd className="font-mono font-semibold text-slate-900 dark:text-white">{product.productCode}</dd>
              <dt className="text-slate-400">SKU</dt>
              <dd className="font-mono text-slate-700 dark:text-slate-300">{product.sku}</dd>
              {product.barcode && (
                <>
                  <dt className="text-slate-400">Barcode</dt>
                  <dd className="font-mono text-slate-700 dark:text-slate-300">{product.barcode}</dd>
                </>
              )}
            </dl>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
              <span>Verified public product catalog</span>
              <a href="/" className="text-blue-600 dark:text-blue-400 font-medium hover:underline">
                Staff Sign In
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
