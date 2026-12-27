import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Plus, ShoppingBag, Truck, X } from 'lucide-react';
import { Product, PurchaseOrder, Supplier } from '../types';
import { formatINR } from '../utils/format';
import { EmptyState, PageHeader, StatusBadge } from './ui/Primitives';

interface SuppliersViewProps {
  suppliers: Supplier[];
  onAddSupplier: (s: Omit<Supplier, 'id'>) => Promise<void>;
}

export function SuppliersView({ suppliers, onAddSupplier }: SuppliersViewProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    contactPerson: '',
    phone: '',
    gstin: '',
    category: 'General',
    balancePayable: 0,
    city: '',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setError(null);
    setSaving(true);
    try {
      await onAddSupplier({
        ...form,
        name: form.name.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        balancePayable: Math.max(0, Number(form.balancePayable) || 0),
      });
      setForm({ name: '', contactPerson: '', phone: '', gstin: '', category: 'General', balancePayable: 0, city: '' });
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add supplier.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Suppliers"
        subtitle="Manage vendor GSTIN details, contacts & payable balances."
        actions={
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowAdd(true);
            }}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Supplier
          </button>
        }
      />

      {suppliers.length === 0 ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl">
          <EmptyState
            icon={Truck}
            title="No suppliers yet"
            description="Add vendors to raise purchase orders and automatically restock inventory upon delivery."
            actionLabel="Add Supplier"
            onAction={() => {
              setError(null);
              setShowAdd(true);
            }}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {suppliers.map((s) => (
            <article
              key={s.id}
              className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-col justify-between gap-2.5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-headline font-semibold text-sm text-slate-900 dark:text-white truncate leading-tight">
                    {s.name}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {s.category || 'General'}
                    {s.city ? ` · ${s.city}` : ''}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] text-slate-400">Payable</div>
                  <div
                    className={`font-mono text-sm font-semibold tabular-nums leading-tight ${
                      s.balancePayable > 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {formatINR(s.balancePayable)}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="truncate">
                  {s.contactPerson || '—'} {s.phone ? `· ${s.phone}` : ''}
                </span>
                <span className="font-mono text-[10px] shrink-0">{s.gstin || 'No GSTIN'}</span>
              </div>
            </article>
          ))}
        </div>
      )}

      {showAdd && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAdd(false);
          }}
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-3.5 text-xs animate-sb-modal"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-base font-semibold">Add Supplier</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400">
                {error}
              </div>
            )}
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Company Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Contact Person</label>
                <input
                  value={form.contactPerson}
                  onChange={(e) => setForm({ ...form, contactPerson: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Phone</label>
                <input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">GSTIN</label>
                <input
                  value={form.gstin}
                  onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Category</label>
                <input
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">City</label>
                <input
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Opening Payable (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.balancePayable}
                  onChange={(e) => setForm({ ...form, balancePayable: Number(e.target.value) })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Supplier
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

interface PurchasesViewProps {
  purchases: PurchaseOrder[];
  suppliers: Supplier[];
  products: Product[];
  onCreatePO: (po: { supplierId: number; productId: number; qty: number }) => Promise<void>;
  onMarkReceived: (poId: number) => Promise<void>;
}

export function PurchasesView({
  purchases,
  suppliers,
  products,
  onCreatePO,
  onMarkReceived,
}: PurchasesViewProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [supplierId, setSupplierId] = useState<number>(suppliers[0]?.id ?? 0);
  const [productId, setProductId] = useState<number>(products[0]?.id ?? 0);
  const [qty, setQty] = useState(10);
  const [saving, setSaving] = useState(false);
  const [receivingId, setReceivingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supplierId && suppliers[0]) setSupplierId(suppliers[0].id);
  }, [suppliers, supplierId]);

  useEffect(() => {
    if (!productId && products[0]) setProductId(products[0].id);
  }, [products, productId]);

  const selectedProduct = products.find((p) => p.id === productId);
  const computedAmount = (selectedProduct?.cost ?? 0) * qty;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supplierId || !productId || qty <= 0) return;
    setError(null);
    setSaving(true);
    try {
      await onCreatePO({ supplierId, productId, qty });
      setShowAdd(false);
      setQty(10);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to raise PO.');
    } finally {
      setSaving(false);
    }
  };

  const handleReceive = async (poId: number) => {
    setReceivingId(poId);
    try {
      await onMarkReceived(poId);
    } finally {
      setReceivingId(null);
    }
  };

  const canRaisePO = suppliers.length > 0 && products.length > 0;

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Purchases"
        subtitle="Raise replenishment orders & auto-update stock on receipt."
        actions={
          <button
            type="button"
            disabled={!canRaisePO}
            title={!canRaisePO ? 'Add at least one supplier and product first' : undefined}
            onClick={() => {
              setError(null);
              setShowAdd(true);
            }}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New PO
          </button>
        }
      />

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {purchases.length === 0 ? (
          <EmptyState
            icon={ShoppingBag}
            title="No purchase orders yet"
            description={
              canRaisePO
                ? 'Raise your first purchase order to replenish inventory.'
                : 'Add at least one supplier and one product to raise a purchase order.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">PO #</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Supplier</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Date</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Units</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Status</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Amount</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {purchases.map((po) => (
                  <tr
                    key={po.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-3 py-2 font-mono font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                      {po.poNumber}
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 leading-tight">{po.supplierName}</div>
                      {po.items[0] && (
                        <div className="font-mono text-[10px] text-slate-400">
                          {po.items[0].name} ({po.items[0].sku})
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-500 whitespace-nowrap tabular-nums">{po.date}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{po.itemsCount}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <StatusBadge status={po.status} />
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                      {formatINR(po.amount)}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {po.status === 'Ordered' ? (
                        <button
                          type="button"
                          disabled={receivingId === po.id}
                          onClick={() => void handleReceive(po.id)}
                          className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {receivingId === po.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          Mark Received
                        </button>
                      ) : (
                        <span className="text-slate-400">Stocked</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showAdd && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAdd(false);
          }}
        >
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4 text-xs animate-sb-modal"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-base font-semibold">New Purchase Order</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400">
                {error}
              </div>
            )}
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Supplier</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                Product to Restock
              </label>
              <select
                value={productId}
                onChange={(e) => setProductId(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.stock} left · Cost {formatINR(p.cost)})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Quantity</label>
                <input
                  type="number"
                  min={1}
                  value={qty}
                  onChange={(e) => setQty(Number(e.target.value))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                  Estimated Cost
                </label>
                <div className="h-9 px-3 flex items-center rounded-lg bg-slate-50 dark:bg-slate-800 font-mono text-sm font-semibold tabular-nums">
                  {formatINR(computedAmount)}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Raise PO
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
