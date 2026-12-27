import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  ChevronRight,
  CreditCard,
  FileText,
  PackagePlus,
  QrCode,
  ScanBarcode,
  UserPlus,
} from 'lucide-react';
import { isFeatureEnabled, NAV_TO_FEATURE } from '../config/features';
import { getBusinessTypeDefinition } from '../config/businessConfig';
import { Branch, Customer, DateRangeKey, Expense, Invoice, NavSection, Product } from '../types';
import { formatINR } from '../utils/format';
import { EmptyState, StatusBadge } from './ui/Primitives';

export { StatusBadge };

interface DashboardViewProps {
  activeBranch: Branch;
  branches?: Branch[];
  consolidatedMode?: boolean;
  businessName?: string;
  ownerName?: string;
  products: Product[];
  invoices: Invoice[];
  customers: Customer[];
  expenses: Expense[];
  enabledFeatures?: Record<string, boolean>;
  businessType?: string;
  inventoryEnabled?: boolean;
  enabledModules?: string[];
  onNavigate: (section: NavSection) => void;
  onQuickScan?: () => void;
  onSelectInvoice: (inv: Invoice) => void;
}

const DATE_RANGES: Array<{ key: DateRangeKey; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: '7 Days' },
  { key: 'month', label: 'This Month' },
  { key: 'custom', label: 'Custom' },
];

function formatLocalISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return formatLocalISO(d);
}

function getDateBounds(key: DateRangeKey, customFrom: string, customTo: string) {
  const now = new Date();
  const today = formatLocalISO(now);

  if (key === 'today') return { from: today, to: today, label: 'Today' };
  if (key === 'yesterday') {
    const y = addDays(today, -1);
    return { from: y, to: y, label: 'Yesterday' };
  }
  if (key === 'week') {
    return { from: addDays(today, -6), to: today, label: 'Last 7 days' };
  }
  if (key === 'month') {
    return { from: `${today.slice(0, 7)}-01`, to: today, label: 'This month' };
  }
  return {
    from: customFrom,
    to: customTo,
    label: `${customFrom} to ${customTo}`,
  };
}

export function DashboardView({
  activeBranch,
  branches = [],
  consolidatedMode = false,
  businessName,
  ownerName,
  products,
  invoices,
  customers,
  expenses,
  enabledFeatures,
  businessType,
  inventoryEnabled = true,
  enabledModules,
  onNavigate,
  onQuickScan,
  onSelectInvoice,
}: DashboardViewProps) {
  const bizDef = getBusinessTypeDefinition(businessType);
  const isBillingOnly = !inventoryEnabled;
  const todayStr = formatLocalISO(new Date());
  const [dateRange, setDateRange] = useState<DateRangeKey>('today');
  const [customFrom, setCustomFrom] = useState(`${todayStr.slice(0, 7)}-01`);
  const [customTo, setCustomTo] = useState(todayStr);

  const bounds = useMemo(
    () => getDateBounds(dateRange, customFrom, customTo),
    [dateRange, customFrom, customTo]
  );

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    if (h < 12) return 'Good morning';
    if (h < 17) return 'Good afternoon';
    return 'Good evening';
  }, []);

  const currentDateLabel = useMemo(
    () =>
      new Date().toLocaleDateString('en-IN', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    []
  );

  const branchNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const b of branches) m.set(b.id, b.name);
    if (!m.has(activeBranch.id)) m.set(activeBranch.id, activeBranch.name);
    return m;
  }, [activeBranch.id, activeBranch.name, branches]);

  const summary = useMemo(() => {
    const seenInvIds = new Set<number>();
    const scopedInvs = invoices.filter((i) => {
      if (seenInvIds.has(i.id)) return false;
      seenInvIds.add(i.id);
      return consolidatedMode ? true : i.branchId === activeBranch.id;
    });
    const inPeriod = scopedInvs.filter((i) => i.date >= bounds.from && i.date <= bounds.to);

    const accumulateMode = (inv: Invoice, buckets: { cash: number; upi: number; card: number; other: number }) => {
      if (inv.paymentTransactions && inv.paymentTransactions.length > 0) {
        for (const tx of inv.paymentTransactions) {
          const amt = Number(tx.amount || 0);
          if (tx.mode === 'Cash') buckets.cash += amt;
          else if (tx.mode === 'UPI') buckets.upi += amt;
          else if (tx.mode === 'Card') buckets.card += amt;
          else buckets.other += amt;
        }
        return;
      }
      if (inv.splitPayments && inv.splitPayments.length > 0) {
        for (const sp of inv.splitPayments) {
          const amt = Number(sp.amount || 0);
          if (sp.mode === 'Cash') buckets.cash += amt;
          else if (sp.mode === 'UPI') buckets.upi += amt;
          else if (sp.mode === 'Card') buckets.card += amt;
          else buckets.other += amt;
        }
        return;
      }
      const amt = inv.status === 'Paid' ? inv.total : Number(inv.amountPaid || 0);
      if (inv.mode === 'Cash') buckets.cash += amt;
      else if (inv.mode === 'UPI') buckets.upi += amt;
      else if (inv.mode === 'Card') buckets.card += amt;
      else buckets.other += amt;
    };

    const payBuckets = { cash: 0, upi: 0, card: 0, other: 0 };
    let totalSales = 0;
    let totalUnitsSold = 0;
    for (const inv of inPeriod) {
      totalSales += inv.total;
      accumulateMode(inv, payBuckets);
      for (const it of inv.items || []) totalUnitsSold += Number(it.qty || 0);
    }

    const invoiceOutstanding = inPeriod.reduce((sum, inv) => {
      const bal =
        typeof inv.balanceDue === 'number'
          ? inv.balanceDue
          : inv.status === 'Paid'
          ? 0
          : Math.max(0, inv.total - Number(inv.amountPaid || 0));
      return sum + bal;
    }, 0);
    const outstanding = consolidatedMode
      ? Math.max(invoiceOutstanding, customers.reduce((a, c) => a + c.udhaarBalance, 0))
      : invoiceOutstanding;
    const unpaidCount = scopedInvs.filter((i) => i.status !== 'Paid').length;

    const scopedExpenses = expenses.filter((e) => {
      const inBranch = consolidatedMode ? true : !e.branchId || e.branchId === activeBranch.id;
      return inBranch && e.date >= bounds.from && e.date <= bounds.to;
    });
    const branchExpenses = scopedExpenses.reduce((a, b) => a + b.amount, 0);

    const lowStockCount = products.filter((p) => p.stock <= p.reorderLevel).length;

    // Branch-wise performance breakdown (shown in Consolidated Business View)
    const branchRows = (consolidatedMode && branches.length > 0 ? branches : [activeBranch]).map((br) => {
      const brInvs = inPeriod.filter((i) => i.branchId === br.id);
      const brBuckets = { cash: 0, upi: 0, card: 0, other: 0 };
      let brSales = 0;
      let brUnits = 0;
      for (const inv of brInvs) {
        brSales += inv.total;
        accumulateMode(inv, brBuckets);
        for (const it of inv.items || []) brUnits += Number(it.qty || 0);
      }
      const brExp = scopedExpenses
        .filter((e) => e.branchId === br.id)
        .reduce((a, b) => a + b.amount, 0);
      return {
        id: br.id,
        name: br.name,
        branchCode: br.branchCode || '',
        sales: brSales,
        invoices: brInvs.length,
        unitsSold: brUnits,
        cash: brBuckets.cash,
        upi: brBuckets.upi,
        card: brBuckets.card,
        expenses: brExp,
      };
    });

    return {
      totalSales,
      invoiceCount: inPeriod.length,
      totalUnitsSold,
      cashReceived: payBuckets.cash,
      upiReceived: payBuckets.upi,
      cardReceived: payBuckets.card,
      outstanding,
      unpaidCount,
      branchExpenses,
      lowStockCount,
      branchRows,
      recentInvoices: scopedInvs.slice(0, 6),
    };
  }, [activeBranch, bounds.from, bounds.to, branches, consolidatedMode, customers, expenses, invoices, products]);

  const firstName = ownerName?.trim().split(/\s+/)[0];

  const allowSection = (section: NavSection) => {
    if (isBillingOnly && (section === 'purchases' || section === 'suppliers')) return false;
    if (Array.isArray(enabledModules) && enabledModules.length > 0) {
      const modMap: Partial<Record<NavSection, string>> = {
        pos: 'pos',
        invoices: 'invoices',
        inventory: 'products',
        customers: 'customers',
        payments: 'payments',
        reports: 'reports',
        expenses: 'expenses',
      };
      const mk = modMap[section];
      if (mk && !enabledModules.includes(mk)) return false;
    }
    const key = NAV_TO_FEATURE[section];
    return !key || isFeatureEnabled(enabledFeatures, key);
  };

  const overviewCards: Array<{
    key: string;
    label: string;
    value: string;
    meta: string;
    tone?: 'default' | 'success' | 'warning' | 'danger';
    enabled: boolean;
    onClick: () => void;
  }> = [
    {
      key: 'sales',
      label: consolidatedMode
        ? 'Business Sales'
        : dateRange === 'today'
        ? "Today's Sales"
        : 'Total Sales',
      value: formatINR(summary.totalSales),
      meta: `${summary.invoiceCount} bill${summary.invoiceCount === 1 ? '' : 's'} · ${bounds.label}`,
      tone: 'default' as const,
      enabled: allowSection('reports') || allowSection('invoices') || allowSection('pos'),
      onClick: () => onNavigate(allowSection('reports') ? 'reports' : allowSection('invoices') ? 'invoices' : 'dashboard'),
    },
    {
      key: 'units',
      label: 'Products Sold',
      value: String(summary.totalUnitsSold),
      meta: `${summary.invoiceCount} invoice${summary.invoiceCount === 1 ? '' : 's'}`,
      tone: 'default' as const,
      enabled: allowSection('reports') || allowSection('invoices'),
      onClick: () => onNavigate(allowSection('reports') ? 'reports' : 'invoices'),
    },
    {
      key: 'cash',
      label: 'Cash Received',
      value: formatINR(summary.cashReceived),
      meta: 'Includes split payments',
      tone: 'success' as const,
      enabled: allowSection('payments') || allowSection('pos'),
      onClick: () => onNavigate(allowSection('payments') ? 'payments' : 'dashboard'),
    },
    {
      key: 'upi',
      label: 'UPI / Card',
      value: formatINR(summary.upiReceived + summary.cardReceived),
      meta: `UPI ${formatINR(summary.upiReceived)} · Card ${formatINR(summary.cardReceived)}`,
      tone: 'success' as const,
      enabled: allowSection('payments') || allowSection('pos'),
      onClick: () => onNavigate(allowSection('payments') ? 'payments' : 'dashboard'),
    },
    {
      key: 'outstanding',
      label: 'Outstanding',
      value: formatINR(summary.outstanding),
      meta: summary.unpaidCount > 0 ? `${summary.unpaidCount} unpaid bill${summary.unpaidCount === 1 ? '' : 's'}` : 'All clear',
      tone: (summary.outstanding > 0 ? 'warning' : 'default') as 'warning' | 'default',
      enabled: allowSection('customers'),
      onClick: () => onNavigate('customers'),
    },
  ].filter((c) => c.enabled);

  const quickActions = [
    {
      id: 'new-sale',
      label: bizDef.posNavLabel,
      icon: ScanBarcode,
      primary: true,
      enabled: allowSection('pos'),
      onClick: () => onNavigate('pos'),
    },
    {
      id: 'add-product',
      label: isBillingOnly ? bizDef.catalogNavLabel : 'Add Product',
      icon: PackagePlus,
      enabled: allowSection('inventory'),
      onClick: () => onNavigate('inventory'),
    },
    {
      id: 'scan-qr',
      label: 'Scan QR',
      icon: QrCode,
      enabled: allowSection('pos') && businessType !== 'restaurant',
      onClick: () => (onQuickScan ? onQuickScan() : onNavigate('pos')),
    },
    {
      id: 'add-customer',
      label: 'Customers',
      icon: UserPlus,
      enabled: allowSection('customers'),
      onClick: () => onNavigate('customers'),
    },
    {
      id: 'sales-report',
      label: bizDef.reportsNavLabel,
      icon: BarChart3,
      enabled: allowSection('reports'),
      onClick: () => onNavigate('reports'),
    },
    {
      id: 'add-expense',
      label: 'Add Expense',
      icon: CreditCard,
      enabled: allowSection('expenses'),
      onClick: () => onNavigate('expenses'),
    },
  ].filter((a) => a.enabled);

  const showInventoryStrip = allowSection('inventory') && inventoryEnabled;
  const showRecentTx = allowSection('invoices');

  return (
    <div className="flex flex-col gap-3.5">
      {/* Welcome & Date Filter */}
      <section className="flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <h1 className="font-headline text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
            {greeting}
            {firstName ? `, ${firstName}` : ''}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {consolidatedMode ? 'All Branches · Consolidated Business View' : `${activeBranch.name} · Branch View`}
            {businessName ? ` · ${businessName}` : ''} · {currentDateLabel}
          </p>
        </div>

        <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0">
          <div
            role="group"
            aria-label="Date range"
            className="flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 overflow-x-auto max-w-full no-scrollbar"
          >
            {DATE_RANGES.map((r) => {
              const active = dateRange === r.key;
              return (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => setDateRange(r.key)}
                  className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {r.key === 'custom' && <Calendar className="w-3 h-3" />}
                  {r.label}
                </button>
              );
            })}
          </div>

          {dateRange === 'custom' && (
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
      </section>

      {/* Compact Business Overview (horizontal swipeable on mobile, 5-up on desktop) */}
      <section aria-label="Business overview" className="-mx-3 px-3 sm:mx-0 sm:px-0">
        <div className="flex lg:grid lg:grid-cols-5 gap-2.5 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-0.5 lg:overflow-visible">
          {overviewCards.map((card) => (
            <button
              key={card.key}
              type="button"
              onClick={card.onClick}
              className="snap-start shrink-0 w-[148px] sm:w-[170px] lg:w-auto text-left bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 rounded-lg px-3.5 py-2.5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer flex flex-col justify-between gap-0.5"
            >
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {card.label}
              </span>
              <span
                className={`font-headline text-lg sm:text-xl font-bold tracking-tight tabular-nums truncate leading-snug ${
                  card.tone === 'warning'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {card.value}
              </span>
              <span
                className={`text-[10px] truncate ${
                  card.tone === 'warning'
                    ? 'text-amber-600/90 dark:text-amber-400/90'
                    : card.tone === 'success'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {card.meta}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Quick Actions — Single Compact Horizontal Strip on Desktop, 3x2 Grid on Mobile */}
      {quickActions.length > 0 && (
        <section aria-label="Quick actions" className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {quickActions.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.id}
                type="button"
                onClick={action.onClick}
                className={`h-10 sm:h-9 px-2.5 rounded-lg border inline-flex items-center justify-center gap-1.5 text-center transition-colors cursor-pointer whitespace-nowrap ${
                  action.primary
                    ? 'bg-blue-600 hover:bg-blue-700 border-blue-600 text-white'
                    : 'bg-white dark:bg-[#111827] border-slate-200/90 dark:border-slate-800 text-slate-800 dark:text-slate-100 hover:border-blue-300 dark:hover:border-blue-500/50 hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    action.primary ? 'text-white' : 'text-blue-600 dark:text-blue-400'
                  }`}
                />
                <span className="text-xs font-medium leading-tight truncate">
                  {action.label}
                </span>
              </button>
            );
          })}
        </section>
      )}

      {/* Branch-Wise Performance (Consolidated Business View) */}
      {consolidatedMode && summary.branchRows.length > 1 && (
        <section
          aria-label="Branch-wise performance"
          className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden"
        >
          <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <h2 className="font-headline text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Branch-Wise Performance
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {bounds.label} · {summary.branchRows.length} branches
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2 px-3.5 font-medium">Branch</th>
                  <th className="py-2 px-3 font-medium text-right">Bills</th>
                  <th className="py-2 px-3 font-medium text-right">Units Sold</th>
                  <th className="py-2 px-3 font-medium text-right">Cash</th>
                  <th className="py-2 px-3 font-medium text-right">UPI / Card</th>
                  <th className="py-2 px-3 font-medium text-right">Expenses</th>
                  <th className="py-2 px-3.5 font-medium text-right">Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {summary.branchRows.map((br) => (
                  <tr key={br.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3.5">
                      <div className="font-semibold text-slate-900 dark:text-white">{br.name}</div>
                      {br.branchCode && (
                        <div className="text-[10px] font-mono text-slate-400">{br.branchCode}</div>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">{br.invoices}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">{br.unitsSold}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{formatINR(br.cash)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{formatINR(br.upi + br.card)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">{formatINR(br.expenses)}</td>
                    <td className="py-2 px-3.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">{formatINR(br.sales)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Recent Transactions — Clean Compact Rows */}
      {showRecentTx && (
      <section
        aria-label="Recent transactions"
        className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <h2 className="font-headline text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            {consolidatedMode ? 'Recent Transactions · All Branches' : 'Recent Transactions'}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            View All
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {summary.recentInvoices.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No sales yet"
            description="Tap New Sale to create your first GST bill. All invoices and payments will show up here."
            actionLabel="Start New Sale"
            onAction={() => onNavigate('pos')}
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {summary.recentInvoices.map((inv) => (
              <button
                key={inv.id}
                type="button"
                onClick={() => onSelectInvoice(inv)}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate leading-tight">
                    {inv.customerName}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    <span className="font-mono">{inv.invoiceNumber}</span>
                    {consolidatedMode && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-blue-600 dark:text-blue-400">
                          {inv.branchName || branchNameById.get(inv.branchId) || 'Main Store'}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{inv.date}</span>
                    <span aria-hidden="true">·</span>
                    <span>{inv.mode}</span>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="font-mono text-[13px] font-bold text-slate-900 dark:text-white tabular-nums leading-tight">
                    {formatINR(inv.total, 2)}
                  </div>
                  <div className="flex justify-end mt-0.5">
                    <StatusBadge status={inv.status} />
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
      )}

      {/* Quiet Secondary Operational Strip */}
      {showInventoryStrip && (
        <section className="grid grid-cols-1 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="text-left bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 ${
                  summary.lowStockCount > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-400'
                }`}
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white leading-tight">
                  {summary.lowStockCount > 0
                    ? `${summary.lowStockCount} item${summary.lowStockCount === 1 ? '' : 's'} low on stock`
                    : 'Inventory levels healthy'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {products.length} tracked product{products.length === 1 ? '' : 's'}
                  {summary.branchExpenses > 0 ? ` · Expenses ${formatINR(summary.branchExpenses)}` : ''}
                </div>
              </div>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        </section>
      )}
    </div>
  );
}
