import { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Building2,
  Calendar,
  CreditCard,
  Download,
  Loader2,
  Plus,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { Branch, Customer, Expense, Invoice, PaymentMode, PaymentRecord, Product, StockMovement } from '../types';
import { exportCompleteReportExcel, exportExpensesExcel, exportPaymentsExcel } from '../utils/excel';
import { downloadCSV, formatINR, todayISO } from '../utils/format';
import { ConfirmDialog, EmptyState, PageHeader, PaginationBar, StatusBadge } from './ui/Primitives';

const PAGE_SIZE = 15;

export function PaymentsView({
  payments,
  branches = [],
  consolidatedMode = false,
}: {
  payments: PaymentRecord[];
  branches?: Branch[];
  consolidatedMode?: boolean;
}) {
  const [filter, setFilter] = useState<'All' | 'Inflow' | 'Outflow'>('All');
  const [modeFilter, setModeFilter] = useState<'All' | 'Cash' | 'UPI' | 'Card'>('All');
  const [page, setPage] = useState(1);

  const branchNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const b of branches) m.set(b.id, b.name);
    return m;
  }, [branches]);

  const filtered = payments.filter((p) => {
    if (filter !== 'All' && p.type !== filter) return false;
    if (modeFilter !== 'All' && p.mode !== modeFilter) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const inflow = filtered.filter((p) => p.type === 'Inflow').reduce((a, b) => a + b.amount, 0);
  const outflow = filtered.filter((p) => p.type === 'Outflow').reduce((a, b) => a + b.amount, 0);

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Payments"
        subtitle={
          consolidatedMode
            ? 'Consolidated Business View · Payment ledger across all authorized branches.'
            : 'Branch-specific ledger for Cash, UPI, Card, Online, Bank & Udhaar entries.'
        }
        actions={
          <button
            type="button"
            onClick={() => exportPaymentsExcel(filtered)}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
        }
      />

      <div className="grid grid-cols-3 gap-2.5">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Total Inflows</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5 leading-snug truncate">
            {formatINR(inflow)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Total Outflows</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-red-600 dark:text-red-400 tabular-nums mt-0.5 leading-snug truncate">
            {formatINR(outflow)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Net Cash Flow</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5 leading-snug truncate">
            {formatINR(inflow - outflow)}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
          {(['All', 'Inflow', 'Outflow'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setFilter(t);
                setPage(1);
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                filter === t
                  ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
          {(['All', 'Cash', 'UPI', 'Card'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setModeFilter(m);
                setPage(1);
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                modeFilter === m
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {m === 'All' ? 'All Modes' : m}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No payment entries yet"
            description="Collections from POS invoices and udhaar settlements will appear here automatically."
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Payment ID</th>
                    {consolidatedMode && (
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Branch</th>
                    )}
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Party</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Date</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Mode</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Status</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Reference</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {paginated.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2 font-mono font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                        {p.paymentCode}
                      </td>
                      {consolidatedMode && (
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                          {p.branchName || (p.branchId ? branchNameById.get(p.branchId) : '') || '—'}
                        </td>
                      )}
                      <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {p.partyName}
                      </td>
                      <td className="px-3 py-2 text-slate-500 whitespace-nowrap tabular-nums">{p.date}</td>
                      <td className="px-3 py-2">{p.mode}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <StatusBadge status={p.status} />
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-400 whitespace-nowrap">{p.reference}</td>
                      <td
                        className={`px-3 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                          p.type === 'Inflow'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1 justify-end">
                          {p.type === 'Inflow' ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                          {formatINR(p.amount)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={safePage}
              totalPages={totalPages}
              totalItems={filtered.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
}

interface ExpensesViewProps {
  expenses: Expense[];
  branches?: Branch[];
  consolidatedMode?: boolean;
  onAddExpense: (e: Omit<Expense, 'id' | 'branchId'>) => Promise<void>;
  onDeleteExpense: (id: number) => Promise<void>;
}

export function ExpensesView({
  expenses,
  branches = [],
  consolidatedMode = false,
  onAddExpense,
  onDeleteExpense,
}: ExpensesViewProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{
    date: string;
    category: Expense['category'];
    description: string;
    mode: Exclude<PaymentMode, 'Udhaar'>;
    amount: number;
  }>({
    date: todayISO(),
    category: 'Supplies',
    description: '',
    mode: 'Cash',
    amount: 0,
  });

  const branchNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const b of branches) m.set(b.id, b.name);
    return m;
  }, [branches]);

  const total = expenses.reduce((a, b) => a + b.amount, 0);
  const byCategory = useMemo(() => {
    const map: Record<string, number> = {};
    expenses.forEach((e) => {
      map[e.category] = (map[e.category] || 0) + e.amount;
    });
    return Object.entries(map).sort((a, b) => b[1] - a[1]);
  }, [expenses]);

  const byBranch = useMemo(() => {
    if (!consolidatedMode || branches.length < 2) return [];
    return branches.map((br) => ({
      id: br.id,
      name: br.name,
      amount: expenses.filter((e) => e.branchId === br.id).reduce((a, b) => a + b.amount, 0),
    }));
  }, [branches, consolidatedMode, expenses]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.description.trim() || form.amount <= 0) return;
    setError(null);
    setSaving(true);
    try {
      await onAddExpense({ ...form, description: form.description.trim(), amount: Number(form.amount) });
      setForm({ date: todayISO(), category: 'Supplies', description: '', mode: 'Cash', amount: 0 });
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log expense.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteExpense(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Expenses"
        subtitle={
          consolidatedMode
            ? 'All Branches · Consolidated operating expenses across authorized branches.'
            : 'Track operating costs and reconcile net revenue automatically.'
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => exportExpensesExcel(expenses)}
              disabled={expenses.length === 0}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setShowAdd(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Log Expense
            </button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
        <div className="lg:col-span-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {expenses.length === 0 ? (
            <EmptyState
              icon={CreditCard}
              title="No expenses logged yet"
              description="Record rent, utilities, salaries, or store supplies to keep net profit accurate."
              actionLabel="Log Expense"
              onAction={() => {
                setError(null);
                setShowAdd(true);
              }}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Date</th>
                    {consolidatedMode && (
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Branch</th>
                    )}
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Category</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Description</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Mode</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Amount</th>
                    <th className="px-3 py-2 w-9"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {expenses.map((ex) => (
                    <tr key={ex.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap tabular-nums">{ex.date}</td>
                      {consolidatedMode && (
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                          {ex.branchName || (ex.branchId ? branchNameById.get(ex.branchId) : '') || '—'}
                        </td>
                      )}
                      <td className="px-3 py-2 font-semibold whitespace-nowrap">{ex.category}</td>
                      <td className="px-3 py-2 text-slate-800 dark:text-slate-200">{ex.description}</td>
                      <td className="px-3 py-2 text-slate-500">{ex.mode}</td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                        {formatINR(ex.amount)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(ex)}
                          aria-label="Delete expense"
                          className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <aside className="lg:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Logged Expenses</div>
            <div className="font-headline text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
              {formatINR(total)}
            </div>
          </div>
          {byCategory.length > 0 && (
            <div className="space-y-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
              {byCategory.map(([cat, amt]) => {
                const pct = total > 0 ? Math.round((amt / total) * 100) : 0;
                return (
                  <div key={cat} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">{cat}</span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {formatINR(amt)} ({pct}%)
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div className="h-1.5 rounded-full bg-[#2563EB]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {byBranch.length > 0 && (
            <div className="space-y-2 pt-2.5 border-t border-slate-100 dark:border-slate-800">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                By Branch
              </div>
              {byBranch.map((br) => (
                <div key={br.id} className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300 truncate">{br.name}</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatINR(br.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {showAdd && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAdd(false);
          }}
        >
          <form
            onSubmit={(e) => void handleAdd(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-3.5 text-xs animate-sb-modal"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-base font-semibold">Log Expense</h2>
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
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Description *</label>
              <input
                required
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                placeholder="e.g. Electricity bill / Store supplies"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Category</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value as Expense['category'] })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(['Utilities', 'Rent', 'Salaries', 'Logistics', 'Supplies', 'Maintenance', 'Marketing'] as const).map(
                    (c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Mode</label>
                <select
                  value={form.mode}
                  onChange={(e) => setForm({ ...form, mode: e.target.value as Exclude<PaymentMode, 'Udhaar'> })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(['Cash', 'UPI', 'Card', 'Bank'] as const).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Date</label>
                <input
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Amount (₹)</label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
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
                Save Expense
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete expense?"
        description={`Remove "${deleteTarget?.description ?? ''}" (${formatINR(deleteTarget?.amount ?? 0)}) from your expense ledger?`}
        confirmLabel="Delete"
        destructive
        loading={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}

export function ReportsView({
  invoices,
  expenses,
  products,
  customers,
  payments,
  stockMovements,
  branches = [],
  activeBranch,
  consolidatedMode = false,
}: {
  invoices: Invoice[];
  expenses: Expense[];
  products: Product[];
  customers: Customer[];
  payments: PaymentRecord[];
  stockMovements: StockMovement[];
  branches?: Branch[];
  activeBranch?: Branch;
  consolidatedMode?: boolean;
}) {
  type ReportDatePreset = 'all' | 'today' | 'yesterday' | 'last7' | 'month' | 'custom';
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [selectedProductKey, setSelectedProductKey] = useState<string | null>(null);

  const branchNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const b of branches) m.set(b.id, b.name);
    if (activeBranch && !m.has(activeBranch.id)) m.set(activeBranch.id, activeBranch.name);
    return m;
  }, [activeBranch, branches]);

  const dateBounds = useMemo(() => {
    const now = new Date();
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = iso(now);
    const yest = new Date(now);
    yest.setDate(yest.getDate() - 1);
    const last7 = new Date(now);
    last7.setDate(last7.getDate() - 6);
    const monthStart = `${today.slice(0, 7)}-01`;
    if (datePreset === 'today') return { from: today, to: today, label: 'Today' };
    if (datePreset === 'yesterday') return { from: iso(yest), to: iso(yest), label: 'Yesterday' };
    if (datePreset === 'last7') return { from: iso(last7), to: today, label: 'Last 7 Days' };
    if (datePreset === 'month') return { from: monthStart, to: today, label: 'This Month' };
    if (datePreset === 'custom') return { from: customFrom, to: customTo, label: 'Custom Range' };
    return { from: '', to: '', label: 'All Dates' };
  }, [customFrom, customTo, datePreset]);

  const scopedInvoices = useMemo(() => {
    const seen = new Set<number>();
    return invoices.filter((inv) => {
      if (seen.has(inv.id)) return false;
      seen.add(inv.id);
      if (!consolidatedMode && activeBranch && inv.branchId !== activeBranch.id) return false;
      if (dateBounds.from && inv.date < dateBounds.from) return false;
      if (dateBounds.to && inv.date > dateBounds.to) return false;
      return true;
    });
  }, [activeBranch, consolidatedMode, dateBounds.from, dateBounds.to, invoices]);

  const scopedExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (!consolidatedMode && activeBranch && e.branchId && e.branchId !== activeBranch.id) return false;
      if (dateBounds.from && e.date < dateBounds.from) return false;
      if (dateBounds.to && e.date > dateBounds.to) return false;
      return true;
    });
  }, [activeBranch, consolidatedMode, dateBounds.from, dateBounds.to, expenses]);

  const scopedPayments = useMemo(() => {
    return payments.filter((p) => {
      if (!consolidatedMode && activeBranch && p.branchId && p.branchId !== activeBranch.id) return false;
      if (dateBounds.from && p.date < dateBounds.from) return false;
      if (dateBounds.to && p.date > dateBounds.to) return false;
      return true;
    });
  }, [activeBranch, consolidatedMode, dateBounds.from, dateBounds.to, payments]);

  const totalSales = scopedInvoices.reduce((a, b) => a + b.total, 0);
  const totalGst = scopedInvoices.reduce((a, b) => a + b.gstAmount, 0);
  const totalTaxable = scopedInvoices.reduce((a, b) => a + b.subtotal, 0);
  const totalExpenses = scopedExpenses.reduce((a, b) => a + b.amount, 0);
  const totalUnitsSold = scopedInvoices.reduce(
    (sum, inv) => sum + inv.items.reduce((s, it) => s + Number(it.qty || 0), 0),
    0
  );

  const actualCogs = useMemo(() => {
    return scopedInvoices.reduce(
      (sum, inv) => sum + inv.items.reduce((s, it) => s + (it.costPrice ?? 0) * it.qty, 0),
      0
    );
  }, [scopedInvoices]);

  const netProfit = totalTaxable - actualCogs - totalExpenses;

  const paymentSummary = useMemo(() => {
    const out = { cash: 0, upi: 0, card: 0, other: 0 };
    for (const inv of scopedInvoices) {
      if (inv.paymentTransactions && inv.paymentTransactions.length > 0) {
        for (const tx of inv.paymentTransactions) {
          const amt = Number(tx.amount || 0);
          if (tx.mode === 'Cash') out.cash += amt;
          else if (tx.mode === 'UPI') out.upi += amt;
          else if (tx.mode === 'Card') out.card += amt;
          else out.other += amt;
        }
      } else if (inv.splitPayments && inv.splitPayments.length > 0) {
        for (const sp of inv.splitPayments) {
          const amt = Number(sp.amount || 0);
          if (sp.mode === 'Cash') out.cash += amt;
          else if (sp.mode === 'UPI') out.upi += amt;
          else if (sp.mode === 'Card') out.card += amt;
          else out.other += amt;
        }
      } else {
        const amt = inv.status === 'Paid' ? inv.total : Number(inv.amountPaid || 0);
        if (inv.mode === 'Cash') out.cash += amt;
        else if (inv.mode === 'UPI') out.upi += amt;
        else if (inv.mode === 'Card') out.card += amt;
        else out.other += amt;
      }
    }
    return out;
  }, [scopedInvoices]);

  const branchComparison = useMemo(() => {
    const list = consolidatedMode && branches.length > 0 ? branches : activeBranch ? [activeBranch] : [];
    return list.map((b) => {
      const bInvs = scopedInvoices.filter((i) => i.branchId === b.id);
      const sales = bInvs.reduce((s, i) => s + i.total, 0);
      const units = bInvs.reduce((s, i) => s + i.items.reduce((u, it) => u + Number(it.qty || 0), 0), 0);
      const exps = scopedExpenses.filter((e) => e.branchId === b.id).reduce((s, e) => s + e.amount, 0);
      let cash = 0;
      let upi = 0;
      let card = 0;
      for (const inv of bInvs) {
        if (inv.paymentTransactions && inv.paymentTransactions.length > 0) {
          for (const tx of inv.paymentTransactions) {
            if (tx.mode === 'Cash') cash += Number(tx.amount || 0);
            else if (tx.mode === 'UPI') upi += Number(tx.amount || 0);
            else if (tx.mode === 'Card') card += Number(tx.amount || 0);
          }
        } else if (inv.splitPayments && inv.splitPayments.length > 0) {
          for (const sp of inv.splitPayments) {
            if (sp.mode === 'Cash') cash += Number(sp.amount || 0);
            else if (sp.mode === 'UPI') upi += Number(sp.amount || 0);
            else if (sp.mode === 'Card') card += Number(sp.amount || 0);
          }
        } else {
          const amt = inv.status === 'Paid' ? inv.total : Number(inv.amountPaid || 0);
          if (inv.mode === 'Cash') cash += amt;
          else if (inv.mode === 'UPI') upi += amt;
          else if (inv.mode === 'Card') card += amt;
        }
      }
      return { id: b.id, name: b.name, branchCode: b.branchCode || '', bills: bInvs.length, units, sales, cash, upi, card, expenses: exps };
    });
  }, [activeBranch, branches, consolidatedMode, scopedExpenses, scopedInvoices]);
  const maxBranchSales = Math.max(1, ...branchComparison.map((b) => b.sales));

  // Consolidated product sales across all scoped branches with per-branch breakdown
  const productSalesRows = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        productCode: string;
        name: string;
        totalQty: number;
        totalRevenue: number;
        byBranch: Map<number, { qty: number; revenue: number }>;
      }
    >();
    for (const inv of scopedInvoices) {
      for (const it of inv.items || []) {
        const key = it.productCode || (it.productId ? `ID-${it.productId}` : `NAME-${it.name.toLowerCase()}`);
        let entry = map.get(key);
        if (!entry) {
          entry = {
            key,
            productCode: it.productCode || '',
            name: it.name,
            totalQty: 0,
            totalRevenue: 0,
            byBranch: new Map(),
          };
          map.set(key, entry);
        }
        const qty = Number(it.qty || 0);
        const rev = Number(it.lineTotal ?? it.price * qty);
        entry.totalQty += qty;
        entry.totalRevenue += rev;
        const brPrev = entry.byBranch.get(inv.branchId) ?? { qty: 0, revenue: 0 };
        brPrev.qty += qty;
        brPrev.revenue += rev;
        entry.byBranch.set(inv.branchId, brPrev);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.totalQty - a.totalQty);
  }, [scopedInvoices]);

  const selectedProductDetail = selectedProductKey
    ? productSalesRows.find((p) => p.key === selectedProductKey) ?? null
    : null;

  const gstBreakdown = useMemo(() => {
    const slabs: Record<number, { taxable: number; gst: number }> = {
      0: { taxable: 0, gst: 0 },
      5: { taxable: 0, gst: 0 },
      12: { taxable: 0, gst: 0 },
      18: { taxable: 0, gst: 0 },
      28: { taxable: 0, gst: 0 },
    };
    scopedInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        const taxable = it.taxableValue ?? (it.price * it.qty) / (1 + it.gstRate / 100);
        const gst = it.gstAmount ?? it.price * it.qty - taxable;
        if (!slabs[it.gstRate]) slabs[it.gstRate] = { taxable: 0, gst: 0 };
        slabs[it.gstRate].taxable += taxable;
        slabs[it.gstRate].gst += gst;
      });
    });
    return Object.entries(slabs);
  }, [scopedInvoices]);

  const maxTaxable = Math.max(1, ...gstBreakdown.map(([, v]) => v.taxable));

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Reports & Analytics"
        subtitle={
          consolidatedMode
            ? `Consolidated Business View · ${dateBounds.label} · ${scopedInvoices.length} bills across all branches.`
            : `${activeBranch?.name ?? 'Current Branch'} · ${dateBounds.label} · ${scopedInvoices.length} bills.`
        }
        actions={
          <>
            <button
              type="button"
              onClick={() =>
                exportCompleteReportExcel({
                  invoices: scopedInvoices,
                  products,
                  customers,
                  payments: scopedPayments,
                  expenses: scopedExpenses,
                  stockMovements,
                })
              }
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Full Excel
            </button>
            <button
              type="button"
              onClick={() =>
                downloadCSV(
                  'smartbill-gstr1-summary.csv',
                  ['GST Slab', 'Taxable Value', 'CGST', 'SGST', 'Total GST'],
                  gstBreakdown.map(([rate, v]) => [
                    `${rate}%`,
                    v.taxable.toFixed(2),
                    (v.gst / 2).toFixed(2),
                    (v.gst / 2).toFixed(2),
                    v.gst.toFixed(2),
                  ])
                )
              }
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              GSTR-1 CSV
            </button>
          </>
        }
      />

      {/* Consistent Date Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto max-w-full no-scrollbar">
          {([
            { key: 'all', label: 'All Dates' },
            { key: 'today', label: 'Today' },
            { key: 'yesterday', label: 'Yesterday' },
            { key: 'last7', label: 'Last 7 Days' },
            { key: 'month', label: 'This Month' },
            { key: 'custom', label: 'Custom' },
          ] as const).map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => setDatePreset(r.key)}
              className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                datePreset === r.key
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {r.key === 'custom' && <Calendar className="w-3 h-3" />}
              {r.label}
            </button>
          ))}
        </div>

        {datePreset === 'custom' && (
          <div className="flex items-center gap-1.5 text-xs">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] font-mono text-xs"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] font-mono text-xs"
            />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {consolidatedMode ? 'Business Sales' : 'Branch Sales'}
          </div>
          <div className="font-headline text-lg sm:text-xl font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white leading-snug">
            {formatINR(totalSales)}
          </div>
          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
            {scopedInvoices.length} bills · {totalUnitsSold} units sold
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Payment Collections</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5 leading-snug">
            {formatINR(paymentSummary.cash + paymentSummary.upi + paymentSummary.card + paymentSummary.other)}
          </div>
          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
            Cash {formatINR(paymentSummary.cash)} · UPI {formatINR(paymentSummary.upi)} · Card {formatINR(paymentSummary.card)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Output GST Collected</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5 leading-snug">
            {formatINR(totalGst, 2)}
          </div>
          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
            COGS + Exp: {formatINR(actualCogs + totalExpenses)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Net Ledger Profit</div>
          <div
            className={`font-headline text-lg sm:text-xl font-bold tabular-nums mt-0.5 leading-snug ${
              netProfit >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatINR(netProfit)}
          </div>
          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
            Expenses: {formatINR(totalExpenses)}
          </div>
        </div>
      </div>

      {/* Branch-Wise Comparison (Consolidated Mode) */}
      {consolidatedMode && branchComparison.length > 1 && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
            <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <h2 className="font-headline text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Branch-Wise Sales Comparison
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3.5 py-2 text-[11px] font-medium text-slate-500">Branch</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 w-36">Share</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Bills</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Units Sold</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Cash</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">UPI</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Card</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Expenses</th>
                  <th className="px-3.5 py-2 text-[11px] font-medium text-slate-500 text-right">Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {branchComparison.map((b) => {
                  const pct = b.sales > 0 ? Math.max(4, Math.round((b.sales / maxBranchSales) * 100)) : 0;
                  return (
                    <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3.5 py-2">
                        <div className="font-semibold text-slate-900 dark:text-white">{b.name}</div>
                        {b.branchCode && <div className="font-mono text-[10px] text-slate-400">{b.branchCode}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div className="h-1.5 rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.bills}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.units}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(b.cash)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(b.upi)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(b.card)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">{formatINR(b.expenses)}</td>
                      <td className="px-3.5 py-2 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">{formatINR(b.sales)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Consolidated Product Sales with click-to-inspect branch breakdown */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <h2 className="font-headline text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              {consolidatedMode ? 'Consolidated Product Sales' : 'Product Sales'}
            </h2>
          </div>
          <span className="text-[11px] text-slate-400">
            Click a product for branch-wise breakdown
          </span>
        </div>
        {productSalesRows.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">
            No product sales recorded in {dateBounds.label.toLowerCase()}.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3.5 py-2 text-[11px] font-medium text-slate-500">Product</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500">PID</th>
                  {consolidatedMode && branches.length > 1 &&
                    branches.map((b) => (
                      <th key={b.id} className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right whitespace-nowrap">
                        {b.name} Sold
                      </th>
                    ))}
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Total Sold</th>
                  <th className="px-3.5 py-2 text-[11px] font-medium text-slate-500 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {productSalesRows.slice(0, 25).map((row) => (
                  <tr
                    key={row.key}
                    onClick={() => setSelectedProductKey(row.key)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                  >
                    <td className="px-3.5 py-2 font-medium text-slate-900 dark:text-white">{row.name}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-blue-600 dark:text-blue-400">{row.productCode || '—'}</td>
                    {consolidatedMode && branches.length > 1 &&
                      branches.map((b) => (
                        <td key={b.id} className="px-3 py-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {row.byBranch.get(b.id)?.qty ?? 0}
                        </td>
                      ))}
                    <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {row.totalQty}
                    </td>
                    <td className="px-3.5 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {formatINR(row.totalRevenue, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Product Branch-Wise Sales Breakdown Modal */}
      {selectedProductDetail && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedProductKey(null)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {selectedProductDetail.name}
                </h3>
                <p className="text-[11px] font-mono text-slate-400">
                  {selectedProductDetail.productCode || 'No PID'} · {dateBounds.label}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProductKey(null)}
                aria-label="Close"
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60">
                  <tr>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500">Branch</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Qty Sold</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(branches.length > 0 ? branches : activeBranch ? [activeBranch] : []).map((b) => {
                    const stats = selectedProductDetail.byBranch.get(b.id) ?? { qty: 0, revenue: 0 };
                    return (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-100">
                          {branchNameById.get(b.id) || b.name}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{stats.qty}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatINR(stats.revenue, 2)}</td>
                      </tr>
                    );
                  })}
                  <tr className="bg-slate-50 dark:bg-slate-800/40 font-semibold">
                    <td className="px-3 py-2 text-slate-900 dark:text-white">Total Sold</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                      {selectedProductDetail.totalQty}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatINR(selectedProductDetail.totalRevenue, 2)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
          <BarChart3 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          <h2 className="font-headline text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            GST Slab-Wise Tax Liability (GSTR-1 Ready)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-3.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Tax Rate</th>
                <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 w-40">Share</th>
                <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Taxable Value</th>
                <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">CGST</th>
                <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">SGST</th>
                <th className="px-3.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Total GST</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {gstBreakdown.map(([rate, val]) => {
                const pct = val.taxable > 0 ? Math.max(4, Math.round((val.taxable / maxTaxable) * 100)) : 0;
                return (
                  <tr key={rate} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3.5 py-2 font-mono font-semibold text-slate-900 dark:text-white">
                      {rate}% GST
                    </td>
                    <td className="px-3 py-2">
                      <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div className="h-1.5 rounded-full bg-[#2563EB]" style={{ width: `${pct}%` }} />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatINR(val.taxable, 2)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatINR(val.gst / 2, 2)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                      {formatINR(val.gst / 2, 2)}
                    </td>
                    <td className="px-3.5 py-2 text-right font-mono font-semibold tabular-nums">
                      {formatINR(val.gst, 2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
