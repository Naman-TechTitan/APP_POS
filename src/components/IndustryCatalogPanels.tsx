import { useEffect, useState } from 'react';
import { AlertTriangle, Calendar, Loader2, Plus, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { Product, ProductBatchRecord, ProductVariantRecord } from '../types';
import { formatINR } from '../utils/format';

export function VariantsQuickPanel({
  products,
  branchId,
  canEdit,
  onChanged,
}: {
  products: Product[];
  branchId: number;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [variants, setVariants] = useState<ProductVariantRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    productId: products[0]?.id ? String(products[0].id) : '',
    sku: '',
    size: '',
    color: '',
    price: '',
    stock: '0',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/industry/variants?branchId=${branchId}`);
      if (res.ok) {
        const json = await res.json();
        setVariants(Array.isArray(json.variants) ? json.variants : []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [branchId]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.productId || !form.sku.trim()) return;
    setErr(null);
    setBusy(true);
    try {
      const label = [form.color.trim(), form.size.trim()].filter(Boolean).join(' / ') || form.sku.trim();
      const res = await authFetch(`/api/industry/products/${form.productId}/variants`, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          sku: form.sku.trim().toUpperCase(),
          label,
          price: Number(form.price || 0),
          stock: Math.max(0, Math.round(Number(form.stock || 0))),
          attributes: {
            ...(form.size.trim() ? { size: form.size.trim() } : {}),
            ...(form.color.trim() ? { color: form.color.trim() } : {}),
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(json?.error || 'Could not add variant.');
        return;
      }
      setForm((prev) => ({ ...prev, sku: '', size: '', color: '', price: '', stock: '0' }));
      await load();
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: number) => {
    const res = await authFetch(`/api/industry/variants/${id}`, { method: 'DELETE' });
    if (res.ok) {
      await load();
      onChanged();
    }
  };

  const prodMap = new Map(products.map((p) => [p.id, p]));

  return (
    <div className="space-y-3">
      {err && (
        <div className="text-xs px-3 py-2 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400">
          {err}
        </div>
      )}
      {canEdit && products.length > 0 && (
        <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3">
          <div className="col-span-2 sm:col-span-1">
            <label className="text-[10px] text-slate-500">Product</label>
            <select
              value={form.productId}
              onChange={(e) => {
                const p = prodMap.get(Number(e.target.value));
                setForm((prev) => ({ ...prev, productId: e.target.value, price: p ? String(p.price) : prev.price }));
              }}
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            >
              <option value="">Select...</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] text-slate-500">Variant SKU</label>
            <input
              required
              value={form.sku}
              onChange={(e) => setForm((p) => ({ ...p, sku: e.target.value }))}
              placeholder="SHIRT-BLK-M"
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500">Colour / Shade</label>
            <input
              value={form.color}
              onChange={(e) => setForm((p) => ({ ...p, color: e.target.value }))}
              placeholder="Black"
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500">Size</label>
            <input
              value={form.size}
              onChange={(e) => setForm((p) => ({ ...p, size: e.target.value }))}
              placeholder="M / UK 8"
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="text-[10px] text-slate-500">Price</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={form.price}
                onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
                className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-500">Stock</label>
              <input
                type="number"
                min="0"
                value={form.stock}
                onChange={(e) => setForm((p) => ({ ...p, stock: e.target.value }))}
                className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Add Variant
          </button>
        </form>
      )}

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-4 text-xs text-slate-500">Loading variants...</div>
        ) : variants.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No variants created yet. Add size/colour/SKU variants above.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-[#0B1120] text-[11px] text-slate-500 uppercase">
              <tr>
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2">Variant</th>
                <th className="px-3 py-2">SKU</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2 text-right">Branch Stock</th>
                <th className="px-3 py-2 text-right">All Branches</th>
                <th className="px-3 py-2 w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {variants.map((v) => (
                <tr key={v.id}>
                  <td className="px-3 py-2 font-medium">{prodMap.get(v.productId)?.name ?? `#${v.productId}`}</td>
                  <td className="px-3 py-2">{v.label}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-500">{v.sku}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatINR(v.price)}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">{v.branchStock ?? 0}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-500">{v.combinedStock ?? 0}</td>
                  <td className="px-3 py-2 text-right">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(v.id)}
                        className="text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function BatchesExpiryPanel({
  products,
  branchId,
  canEdit,
  onChanged,
}: {
  products: Product[];
  branchId: number;
  canEdit: boolean;
  onChanged?: () => void;
}) {
  const [batches, setBatches] = useState<ProductBatchRecord[]>([]);
  const [filter, setFilter] = useState<'all' | 'expiring_soon' | 'expired'>('all');
  const [summary, setSummary] = useState({ total: 0, expiredCount: 0, expiringSoonCount: 0 });
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    productId: products[0]?.id ? String(products[0].id) : '',
    batchNumber: '',
    mfgDate: '',
    expiryDate: '',
    quantity: '10',
  });
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ branchId: String(branchId) });
      if (filter !== 'all') qs.set('filter', filter);
      const res = await authFetch(`/api/industry/batches?${qs.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setBatches(Array.isArray(json.batches) ? json.batches : []);
        if (json.summary) setSummary(json.summary);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [branchId, filter]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.productId || !form.batchNumber.trim()) return;
    setBusy(true);
    try {
      const res = await authFetch(`/api/industry/products/${form.productId}/batches`, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          batchNumber: form.batchNumber.trim().toUpperCase(),
          mfgDate: form.mfgDate,
          expiryDate: form.expiryDate,
          quantity: Number(form.quantity || 0),
        }),
      });
      if (res.ok) {
        setForm((p) => ({ ...p, batchNumber: '', mfgDate: '', expiryDate: '', quantity: '10' }));
        await load();
        onChanged?.();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs">
          {([
            ['all', `All Batches (${summary.total})`],
            ['expiring_soon', `Expiring Soon (${summary.expiringSoonCount})`],
            ['expired', `Expired (${summary.expiredCount})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`h-7 px-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                filter === key
                  ? 'bg-[#0F172A] dark:bg-blue-600 text-white border-transparent'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {(summary.expiredCount > 0 || summary.expiringSoonCount > 0) && (
          <div className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-3.5 h-3.5" />
            {summary.expiredCount} expired · {summary.expiringSoonCount} expiring within 30 days
          </div>
        )}
      </div>

      {canEdit && products.length > 0 && (
        <form onSubmit={(e) => void handleAdd(e)} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3">
          <div>
            <label className="text-[10px] text-slate-500">Product</label>
            <select
              value={form.productId}
              onChange={(e) => setForm((p) => ({ ...p, productId: e.target.value }))}
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            >
              <option value="">Select...</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[10px] text-slate-500">Batch #</label>
            <input
              required
              value={form.batchNumber}
              onChange={(e) => setForm((p) => ({ ...p, batchNumber: e.target.value }))}
              placeholder="BCH-2026-A"
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500">Mfg Date</label>
            <input
              type="date"
              value={form.mfgDate}
              onChange={(e) => setForm((p) => ({ ...p, mfgDate: e.target.value }))}
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500">Expiry Date</label>
            <input
              type="date"
              value={form.expiryDate}
              onChange={(e) => setForm((p) => ({ ...p, expiryDate: e.target.value }))}
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-500">Quantity</label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.quantity}
              onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))}
              className="mt-0.5 w-full h-8 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Calendar className="w-3.5 h-3.5" /> Save Batch
          </button>
        </form>
      )}

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-4 text-xs text-slate-500">Loading batches...</div>
        ) : batches.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No batches logged for this filter.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-[#0B1120] text-[11px] text-slate-500 uppercase">
              <tr>
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2">Batch #</th>
                <th className="px-3 py-2">Mfg</th>
                <th className="px-3 py-2">Expiry</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {batches.map((b) => (
                <tr key={b.id}>
                  <td className="px-3 py-2 font-medium">{b.productName}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{b.batchNumber}</td>
                  <td className="px-3 py-2 text-slate-500">{b.mfgDate || '—'}</td>
                  <td className="px-3 py-2">{b.expiryDate || '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">{b.quantity} {b.unit}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                        b.status === 'Expired'
                          ? 'bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-300'
                          : b.status === 'Expiring Soon'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                          : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                      }`}
                    >
                      {b.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
