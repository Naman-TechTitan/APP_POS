import { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Search,
  Share2,
} from 'lucide-react';
import { Branch, Invoice, InvoiceStatus, StoreSettings } from '../types';
import { exportInvoicesExcel } from '../utils/excel';
import { formatINR } from '../utils/format';
import { downloadInvoicePDF } from '../utils/pdf';
import { ShareHistoryPanel } from './ShareHistoryPanel';
import { EmptyState, PageHeader, PaginationBar, StatusBadge } from './ui/Primitives';

interface InvoicesViewProps {
  invoices: Invoice[];
  settings: StoreSettings;
  branches?: Branch[];
  activeBranchId?: number;
  consolidatedMode?: boolean;
  isOrgAdmin?: boolean;
  onSwitchScope?: (scope: 'branch' | 'all') => void;
  onSelectInvoice: (inv: Invoice) => void;
  onShareInvoice?: (inv: Invoice) => void;
  onMarkPaid: (invoiceId: number) => void;
  onNewBill: () => void;
  onToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type PaymentTab = 'All' | 'Cash' | 'UPI' | 'Card';
type DateRangePreset = 'all' | 'today' | 'yesterday' | 'last7' | 'month' | 'custom';

interface InvoiceFinancials {
  invoice: Invoice;
  methodTotals: Record<'Cash' | 'UPI' | 'Card', number>;
  methodLabels: string[];
  isSplit: boolean;
  amountPaid: number;
  balanceDue: number;
  matchesMethod: (tab: PaymentTab) => boolean;
}

const PAGE_SIZE = 15;

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeMethodKey(rawMode: string): 'Cash' | 'UPI' | 'Card' | null {
  const m = rawMode.trim().toLowerCase();
  if (m === 'cash') return 'Cash';
  if (m === 'upi') return 'UPI';
  if (m === 'card') return 'Card';
  return null;
}

function computeInvoiceFinancials(inv: Invoice): InvoiceFinancials {
  const methodTotals: Record<'Cash' | 'UPI' | 'Card', number> = {
    Cash: 0,
    UPI: 0,
    Card: 0,
  };
  const labelSet = new Set<string>();
  const txs = Array.isArray(inv.paymentTransactions) ? inv.paymentTransactions : [];
  const splits = Array.isArray(inv.splitPayments) ? inv.splitPayments : [];

  let txPaidSum = 0;

  if (txs.length > 0) {
    for (const tx of txs) {
      const amt = Number(tx.amount) || 0;
      if (amt <= 0) continue;
      txPaidSum += amt;
      const key = normalizeMethodKey(tx.mode);
      if (key) {
        methodTotals[key] = Number((methodTotals[key] + amt).toFixed(2));
        labelSet.add(key);
      } else if (tx.mode) {
        labelSet.add(tx.mode);
      }
    }
  } else if (splits.length > 0) {
    for (const part of splits) {
      const amt = Number(part.amount) || 0;
      if (amt <= 0) continue;
      const key = normalizeMethodKey(part.mode);
      if (part.mode !== 'Credit') {
        txPaidSum += amt;
        if (key) methodTotals[key] = Number((methodTotals[key] + amt).toFixed(2));
      }
      labelSet.add(part.mode);
    }
  } else {
    const key = normalizeMethodKey(inv.mode);
    if (inv.status === 'Paid') {
      txPaidSum = inv.total;
      if (key) methodTotals[key] = Number(inv.total.toFixed(2));
    }
    if (inv.mode && inv.mode !== 'Split Payment') {
      labelSet.add(key ?? inv.mode);
    }
  }

  const amountPaid =
    typeof inv.amountPaid === 'number' && Number.isFinite(inv.amountPaid)
      ? Math.max(0, Number(inv.amountPaid.toFixed(2)))
      : Number(Math.min(inv.total, Math.max(0, txPaidSum)).toFixed(2));

  const balanceDue =
    typeof inv.balanceDue === 'number' && Number.isFinite(inv.balanceDue)
      ? Math.max(0, Number(inv.balanceDue.toFixed(2)))
      : Math.max(0, Number((inv.total - amountPaid).toFixed(2)));

  const methodLabels = Array.from(labelSet);
  const isSplit =
    inv.mode === 'Split Payment' ||
    methodLabels.length > 1 ||
    splits.filter((p) => (Number(p.amount) || 0) > 0).length > 1;

  const matchesMethod = (tab: PaymentTab): boolean => {
    if (tab === 'All') return true;
    if (methodTotals[tab] > 0) return true;
    if (txs.length === 0 && splits.length > 0) {
      return splits.some((p) => normalizeMethodKey(p.mode) === tab && (Number(p.amount) || 0) > 0);
    }
    if (txs.length === 0 && splits.length === 0) {
      return normalizeMethodKey(inv.mode) === tab;
    }
    return false;
  };

  return {
    invoice: inv,
    methodTotals,
    methodLabels,
    isSplit,
    amountPaid,
    balanceDue,
    matchesMethod,
  };
}

export function InvoicesView({
  invoices,
  settings,
  branches = [],
  activeBranchId,
  consolidatedMode = false,
  isOrgAdmin = false,
  onSwitchScope,
  onSelectInvoice,
  onShareInvoice,
  onMarkPaid,
  onNewBill,
  onToast,
}: InvoicesViewProps) {
  const [activeTab, setActiveTab] = useState<'list' | 'sharing'>('list');
  const [paymentTab, setPaymentTab] = useState<PaymentTab>('All');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | InvoiceStatus>('All');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [page, setPage] = useState(1);

  const branchNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of branches) map.set(b.id, b.name);
    return map;
  }, [branches]);

  const enrichedInvoices = useMemo(() => {
    const seen = new Set<number>();
    const unique: Invoice[] = [];
    for (const inv of invoices) {
      if (seen.has(inv.id)) continue;
      seen.add(inv.id);
      unique.push(inv);
    }
    return unique.map(computeInvoiceFinancials);
  }, [invoices]);

  // Filter by date, status, and search FIRST so payment-tab counts stay consistent with active filters
  const baseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const qDigits = query.replace(/\D/g, '');
    const now = new Date();
    const todayStr = toLocalDateStr(now);
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterdayStr = toLocalDateStr(yesterdayDate);
    const last7Date = new Date(now);
    last7Date.setDate(last7Date.getDate() - 6);
    const last7Str = toLocalDateStr(last7Date);
    const monthStartStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

    return enrichedInvoices.filter((entry) => {
      const inv = entry.invoice;
      if (consolidatedMode && branchFilter !== 'all' && String(inv.branchId) !== branchFilter) return false;
      if (!consolidatedMode && activeBranchId && inv.branchId !== activeBranchId) return false;
      if (statusFilter !== 'All' && inv.status !== statusFilter) return false;

      if (datePreset === 'today' && inv.date !== todayStr) return false;
      if (datePreset === 'yesterday' && inv.date !== yesterdayStr) return false;
      if (datePreset === 'last7' && (inv.date < last7Str || inv.date > todayStr)) return false;
      if (datePreset === 'month' && (inv.date < monthStartStr || inv.date > todayStr)) return false;
      if (datePreset === 'custom') {
        if (customFrom && inv.date < customFrom) return false;
        if (customTo && inv.date > customTo) return false;
      }

      if (q) {
        const phone = (inv.customerPhone || '').toLowerCase();
        const phoneDigits = phone.replace(/\D/g, '');
        const bName = (inv.branchName || branchNameById.get(inv.branchId) || '').toLowerCase();
        const hit =
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.customerName.toLowerCase().includes(q) ||
          bName.includes(q) ||
          phone.includes(q) ||
          (qDigits.length >= 3 && phoneDigits.includes(qDigits)) ||
          inv.mode.toLowerCase().includes(q) ||
          entry.methodLabels.some((lbl) => lbl.toLowerCase().includes(q));
        if (!hit) return false;
      }

      return true;
    });
  }, [enrichedInvoices, consolidatedMode, branchFilter, activeBranchId, branchNameById, query, statusFilter, datePreset, customFrom, customTo]);

  const paymentTabCounts = useMemo(() => {
    const counts: Record<PaymentTab, number> = { All: baseFiltered.length, Cash: 0, UPI: 0, Card: 0 };
    for (const entry of baseFiltered) {
      if (entry.matchesMethod('Cash')) counts.Cash += 1;
      if (entry.matchesMethod('UPI')) counts.UPI += 1;
      if (entry.matchesMethod('Card')) counts.Card += 1;
    }
    return counts;
  }, [baseFiltered]);

  const filteredEntries = useMemo(() => {
    if (paymentTab === 'All') return baseFiltered;
    // Deduplicated strictly by invoice id (baseFiltered has unique invoices)
    return baseFiltered.filter((entry) => entry.matchesMethod(paymentTab));
  }, [baseFiltered, paymentTab]);

  const filteredInvoices = useMemo(
    () => filteredEntries.map((entry) => entry.invoice),
    [filteredEntries]
  );

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filteredEntries.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // Dynamic summary totals: for Cash/UPI/Card tabs, Total Collected strictly sums the matching method share only!
  const summary = useMemo(() => {
    let billed = 0;
    let collected = 0;
    let outstanding = 0;
    for (const entry of filteredEntries) {
      billed += entry.invoice.total;
      outstanding += entry.balanceDue;
      if (paymentTab === 'All') {
        collected += entry.amountPaid;
      } else {
        collected += entry.methodTotals[paymentTab];
      }
    }
    return {
      count: filteredEntries.length,
      billed: Number(billed.toFixed(2)),
      collected: Number(collected.toFixed(2)),
      outstanding: Number(outstanding.toFixed(2)),
    };
  }, [filteredEntries, paymentTab]);

  const renderMethodLabel = (entry: InvoiceFinancials) => {
    if (entry.methodLabels.length > 0) {
      return entry.methodLabels.join(' + ');
    }
    return entry.invoice.mode;
  };

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Invoice History"
        subtitle={
          consolidatedMode
            ? 'All Branches · Consolidated view of all authorized branch invoices.'
            : `${(activeBranchId && branchNameById.get(activeBranchId)) || 'Current Branch'} · Branch-specific GST invoice ledger.`
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => exportInvoicesExcel(filteredInvoices)}
              disabled={filteredInvoices.length === 0}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export
            </button>
            <button
              type="button"
              onClick={onNewBill}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Invoice
            </button>
          </>
        }
      />

      {/* Dynamic Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {paymentTab === 'All' ? 'Total Invoices' : `${paymentTab} Invoices`}
          </div>
          <div className="font-headline text-lg sm:text-xl font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white leading-snug">
            {summary.count}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Billed</div>
          <div className="font-headline text-lg sm:text-xl font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white leading-snug">
            {formatINR(summary.billed, 2)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {paymentTab === 'All' ? 'Total Collected' : `${paymentTab} Collected`}
          </div>
          <div className="font-headline text-lg sm:text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5 leading-snug">
            {formatINR(summary.collected, 2)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Outstanding</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5 leading-snug">
            {formatINR(summary.outstanding, 2)}
          </div>
        </div>
      </div>

      {/* Primary View Switch + Payment Category Tabs */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 self-start">
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  activeTab === 'list'
                    ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Invoices ({enrichedInvoices.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('sharing')}
                className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  activeTab === 'sharing'
                    ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Share2 className="w-3 h-3" />
                Sharing History
              </button>
            </div>

            {activeTab === 'list' && isOrgAdmin && branches.length > 1 && onSwitchScope && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 self-start">
                <button
                  type="button"
                  onClick={() => {
                    setBranchFilter('all');
                    setPage(1);
                    onSwitchScope('branch');
                  }}
                  className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    !consolidatedMode
                      ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Current Branch Bills
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBranchFilter('all');
                    setPage(1);
                    onSwitchScope('all');
                  }}
                  className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    consolidatedMode
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  All Branches Bills
                </button>
              </div>
            )}
          </div>

          {activeTab === 'list' && (
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 self-start overflow-x-auto max-w-full no-scrollbar">
              {([
                { key: 'All', label: 'All Bills' },
                { key: 'Cash', label: 'Cash' },
                { key: 'UPI', label: 'UPI' },
                { key: 'Card', label: 'Card' },
              ] as const).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setPaymentTab(tab.key);
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    paymentTab === tab.key
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] font-mono tabular-nums ${
                      paymentTab === tab.key ? 'text-white/85' : 'text-slate-400'
                    }`}
                  >
                    {paymentTabCounts[tab.key]}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Search + Date Filter + Status Filter */}
        {activeTab === 'list' && (
          <div className="flex flex-col lg:flex-row lg:items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search invoice #, customer name, or phone..."
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {consolidatedMode && branches.length > 1 && (
                <select
                  aria-label="Branch filter"
                  value={branchFilter}
                  onChange={(e) => {
                    setBranchFilter(e.target.value);
                    setPage(1);
                  }}
                  className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                >
                  <option value="all">All Branches</option>
                  {branches.map((b) => (
                    <option key={b.id} value={String(b.id)}>
                      {b.name}
                    </option>
                  ))}
                </select>
              )}

              <div className="inline-flex items-center gap-1.5 h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827]">
                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <select
                  aria-label="Date range filter"
                  value={datePreset}
                  onChange={(e) => {
                    setDatePreset(e.target.value as DateRangePreset);
                    setPage(1);
                  }}
                  className="bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none cursor-pointer"
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="yesterday">Yesterday</option>
                  <option value="last7">Last 7 Days</option>
                  <option value="month">This Month</option>
                  <option value="custom">Custom Range</option>
                </select>
              </div>

              {datePreset === 'custom' && (
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    aria-label="From date"
                    value={customFrom}
                    onChange={(e) => {
                      setCustomFrom(e.target.value);
                      setPage(1);
                    }}
                    className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs"
                  />
                  <span className="text-xs text-slate-400">to</span>
                  <input
                    type="date"
                    aria-label="To date"
                    value={customTo}
                    onChange={(e) => {
                      setCustomTo(e.target.value);
                      setPage(1);
                    }}
                    className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs"
                  />
                </div>
              )}

              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                {(['All', 'Paid', 'Pending', 'Overdue'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setStatusFilter(st);
                      setPage(1);
                    }}
                    className={`h-7 px-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      statusFilter === st
                        ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {activeTab === 'sharing' ? (
        <ShareHistoryPanel onToast={onToast ?? (() => {})} />
      ) : (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {filteredEntries.length === 0 ? (
            <EmptyState
              icon={FileText}
              title={invoices.length === 0 ? 'No invoices yet' : 'No matching invoices'}
              description={
                invoices.length === 0
                  ? 'Generate your first GST tax invoice from the Billing / POS terminal.'
                  : 'Try adjusting your payment tab, date range, search, or status filter.'
              }
              actionLabel={invoices.length === 0 ? 'Open Billing / POS' : undefined}
              onAction={invoices.length === 0 ? onNewBill : undefined}
            />
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/80">
                {paginated.map((entry) => {
                  const inv = entry.invoice;
                  const methodShare = paymentTab !== 'All' ? entry.methodTotals[paymentTab] : entry.amountPaid;
                  return (
                    <div
                      key={inv.id}
                      onClick={() => onSelectInvoice(inv)}
                      className="p-3 space-y-2 active:bg-slate-50 dark:active:bg-slate-800/40 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {inv.customerName}
                          </div>
                          {inv.customerPhone && (
                            <div className="font-mono text-[11px] text-slate-500 truncate">
                              {inv.customerPhone}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            <span className="font-mono text-[11px] text-blue-600 dark:text-blue-400">
                              {inv.invoiceNumber}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-slate-600 dark:text-slate-300">
                              {inv.branchName || branchNameById.get(inv.branchId) || 'Main Store'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {inv.date} {inv.time}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 mt-1">
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {renderMethodLabel(entry)}
                            </span>
                            {entry.isSplit && paymentTab !== 'All' && (
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300">
                                {paymentTab}: {formatINR(methodShare, 2)}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatINR(inv.total, 2)}
                          </div>
                          <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                            Paid: {formatINR(entry.amountPaid, 2)}
                          </div>
                          {entry.balanceDue > 0 && (
                            <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400 tabular-nums">
                              Due: {formatINR(entry.balanceDue, 2)}
                            </div>
                          )}
                          <div className="flex justify-end mt-1">
                            <StatusBadge status={inv.status} />
                          </div>
                        </div>
                      </div>
                      <div
                        className="flex items-center justify-end gap-3 pt-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {inv.status !== 'Paid' && (
                          <button
                            type="button"
                            onClick={() => onMarkPaid(inv.id)}
                            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Mark Paid
                          </button>
                        )}
                        {onShareInvoice && (
                          <button
                            type="button"
                            onClick={() => onShareInvoice(inv)}
                            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            Share
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => downloadInvoicePDF(inv, settings)}
                          className="inline-flex items-center gap-1 min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          PDF
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Invoice #</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Branch</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Customer</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Date &amp; Time</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Method</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Status</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Total</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Paid</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Balance Due</th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {paginated.map((entry) => {
                      const inv = entry.invoice;
                      const methodShare = paymentTab !== 'All' ? entry.methodTotals[paymentTab] : entry.amountPaid;
                      return (
                        <tr
                          key={inv.id}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="px-3 py-2 font-mono font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onSelectInvoice(inv)}
                              className="hover:underline cursor-pointer"
                            >
                              {inv.invoiceNumber}
                            </button>
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                            {inv.branchName || branchNameById.get(inv.branchId) || 'Main Store'}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="font-medium text-slate-900 dark:text-slate-100 leading-tight">
                              {inv.customerName}
                            </div>
                            {inv.customerPhone && (
                              <div className="font-mono text-[10px] text-slate-400">
                                {inv.customerPhone}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-500 whitespace-nowrap tabular-nums">
                            {inv.date} · {inv.time}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="text-slate-700 dark:text-slate-200 font-medium leading-tight">
                              {renderMethodLabel(entry)}
                            </div>
                            {entry.isSplit && paymentTab !== 'All' && (
                              <div className="font-mono text-[10px] text-blue-600 dark:text-blue-400 tabular-nums">
                                {paymentTab} share: {formatINR(methodShare, 2)}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <StatusBadge status={inv.status} />
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                            {formatINR(inv.total, 2)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                            <div>{formatINR(entry.amountPaid, 2)}</div>
                            {entry.isSplit && paymentTab !== 'All' && methodShare !== entry.amountPaid && (
                              <div className="text-[10px] text-slate-400">
                                ({paymentTab}: {formatINR(methodShare, 2)})
                              </div>
                            )}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${
                              entry.balanceDue > 0
                                ? 'font-semibold text-amber-600 dark:text-amber-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {formatINR(entry.balanceDue, 2)}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {inv.status !== 'Paid' && (
                                <button
                                  type="button"
                                  onClick={() => onMarkPaid(inv.id)}
                                  className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Paid
                                </button>
                              )}
                              {onShareInvoice && (
                                <button
                                  type="button"
                                  onClick={() => onShareInvoice(inv)}
                                  className="p-1 rounded-md text-slate-400 hover:text-emerald-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  title="Share Invoice"
                                >
                                  <Share2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => downloadInvoicePDF(inv, settings)}
                                className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Download PDF"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onSelectInvoice(inv)}
                                className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                              >
                                View
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={safePage}
                totalPages={totalPages}
                totalItems={filteredEntries.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
