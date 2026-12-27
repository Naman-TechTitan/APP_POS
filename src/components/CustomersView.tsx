import { useMemo, useState } from 'react';
import {
  Download,
  FileText,
  IndianRupee,
  Loader2,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import { Customer, Invoice, PaymentMode, PaymentRecord } from '../types';
import { exportCustomersExcel } from '../utils/excel';
import { formatINR, getInitials } from '../utils/format';
import { EmptyState, PageHeader, PaginationBar, StatusBadge } from './ui/Primitives';

interface CustomersViewProps {
  customers: Customer[];
  invoices?: Invoice[];
  payments?: PaymentRecord[];
  onSelectInvoice?: (inv: Invoice) => void;
  onAddCustomer: (c: Omit<Customer, 'id' | 'totalSpent' | 'lastVisit' | 'status'>) => Promise<void>;
  onRecordPayment: (
    customerId: number,
    amount: number,
    mode: Exclude<PaymentMode, 'Udhaar'>,
    reference?: string
  ) => Promise<void>;
}

const PAGE_SIZE = 15;

export function CustomersView({
  customers,
  invoices = [],
  payments = [],
  onSelectInvoice,
  onAddCustomer,
  onRecordPayment,
}: CustomersViewProps) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [showAdd, setShowAdd] = useState(false);
  const [profileTarget, setProfileTarget] = useState<Customer | null>(null);
  const [profileTab, setProfileTab] = useState<'overview' | 'invoices' | 'payments' | 'activity'>('overview');
  const [payTarget, setPayTarget] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMode, setPayMode] = useState<Exclude<PaymentMode, 'Udhaar'>>('UPI');
  const [payRef, setPayRef] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', email: '', gstin: '', city: '', udhaarBalance: 0 });

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return customers.filter(
      (c) =>
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.gstin.toLowerCase().includes(q)
    );
  }, [customers, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const totalUdhaar = customers.reduce((a, b) => a + b.udhaarBalance, 0);
  const overdueCount = customers.filter((c) => c.status === 'Overdue' && c.udhaarBalance > 0).length;

  const activeProfile = profileTarget
    ? customers.find((c) => c.id === profileTarget.id) ?? profileTarget
    : null;

  const profileInvoices = useMemo(() => {
    if (!activeProfile) return [];
    return invoices.filter(
      (i) => i.customerId === activeProfile.id || i.customerName === activeProfile.name
    );
  }, [activeProfile, invoices]);

  const profilePayments = useMemo(() => {
    if (!activeProfile) return [];
    return payments.filter(
      (p) => p.partyName.toLowerCase() === activeProfile.name.toLowerCase()
    );
  }, [activeProfile, payments]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setError(null);
    setSaving(true);
    try {
      await onAddCustomer({
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        gstin: form.gstin.trim().toUpperCase(),
        city: form.city.trim(),
        udhaarBalance: Math.max(0, Number(form.udhaarBalance) || 0),
      });
      setForm({ name: '', phone: '', email: '', gstin: '', city: '', udhaarBalance: 0 });
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add customer.');
    } finally {
      setSaving(false);
    }
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || payAmount <= 0) return;
    setError(null);
    setSaving(true);
    try {
      await onRecordPayment(
        payTarget.id,
        Math.min(payAmount, payTarget.udhaarBalance),
        payMode,
        payRef.trim() || undefined
      );
      setPayTarget(null);
      setPayAmount(0);
      setPayRef('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Customers"
        subtitle="Manage B2B/B2C accounts, purchase history & udhaar dues."
        actions={
          <>
            <button
              type="button"
              onClick={() => exportCustomersExcel(customers)}
              disabled={customers.length === 0}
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
              Add Customer
            </button>
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Total Customers</div>
          <div className="font-headline text-lg sm:text-xl font-bold tabular-nums mt-0.5 text-slate-900 dark:text-white leading-snug">
            {customers.length}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Outstanding Udhaar</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5 leading-snug truncate">
            {formatINR(totalUdhaar)}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Overdue</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-red-600 dark:text-red-400 tabular-nums mt-0.5 leading-snug">
            {overdueCount}
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          placeholder="Search customer, phone, GSTIN, or city..."
          className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs focus:outline-none focus:border-blue-500"
        />
      </div>

      {/* Customer Table */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            icon={Users}
            title={customers.length === 0 ? 'No customers yet' : 'No matching customers'}
            description={
              customers.length === 0
                ? 'Add a customer to track B2B GSTIN details, purchase history, and udhaar credit.'
                : 'Try adjusting your search query.'
            }
            actionLabel={customers.length === 0 ? 'Add Customer' : undefined}
            onAction={
              customers.length === 0
                ? () => {
                    setError(null);
                    setShowAdd(true);
                  }
                : undefined
            }
          />
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800/80">
              {paginated.map((c) => (
                <div
                  key={c.id}
                  onClick={() => {
                    setProfileTarget(c);
                    setProfileTab('overview');
                  }}
                  className="p-3 flex items-center justify-between gap-3 active:bg-slate-50 dark:active:bg-slate-800/40 cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-xs flex items-center justify-center shrink-0">
                      {getInitials(c.name)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {c.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {c.phone || c.city || 'No phone'}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0" onClick={(e) => e.stopPropagation()}>
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        c.udhaarBalance > 0
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {c.udhaarBalance > 0 ? `Due ${formatINR(c.udhaarBalance)}` : formatINR(c.totalSpent)}
                    </div>
                    {c.udhaarBalance > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setPayTarget(c);
                          setPayAmount(c.udhaarBalance);
                          setPayRef('');
                        }}
                        className="text-xs font-semibold text-blue-600 dark:text-blue-400 mt-0.5 cursor-pointer"
                      >
                        Collect Due
                      </button>
                    ) : (
                      <div className="mt-0.5 flex justify-end">
                        <StatusBadge status="Active" />
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Customer</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Contact</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Status</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">
                      Total Spent
                    </th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">
                      Udhaar Due
                    </th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {paginated.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => {
                        setProfileTarget(c);
                        setProfileTab('overview');
                      }}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-[10px] flex items-center justify-center shrink-0">
                            {getInitials(c.name)}
                          </div>
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                              {c.name}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              {c.gstin ? `GSTIN: ${c.gstin}` : c.city || '—'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <div className="leading-tight">{c.phone || '—'}</div>
                        <div className="text-[10px]">Last: {c.lastVisit || '—'}</div>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <StatusBadge status={c.udhaarBalance === 0 ? 'Active' : c.status} />
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-medium tabular-nums whitespace-nowrap">
                        {formatINR(c.totalSpent)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                          c.udhaarBalance > 0
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatINR(c.udhaarBalance)}
                      </td>
                      <td
                        className="px-3 py-2 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {c.udhaarBalance > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setError(null);
                              setPayTarget(c);
                              setPayAmount(c.udhaarBalance);
                              setPayRef('');
                            }}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer"
                          >
                            <IndianRupee className="w-3 h-3" />
                            Collect
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setProfileTarget(c);
                              setProfileTab('overview');
                            }}
                            className="text-xs font-medium text-slate-500 hover:text-blue-600 cursor-pointer"
                          >
                            Profile
                          </button>
                        )}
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

      {/* Customer Profile Slide-Over Drawer */}
      {activeProfile && (
        <div
          className="fixed inset-0 z-[70] flex justify-end bg-slate-950/45 backdrop-blur-[2px] animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setProfileTarget(null);
          }}
        >
          <div className="w-full max-w-xl h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col animate-sb-drawer">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[#0F172A] dark:bg-blue-600 text-white font-semibold text-xs flex items-center justify-center shrink-0">
                  {getInitials(activeProfile.name)}
                </div>
                <div className="min-w-0">
                  <h2 className="font-headline text-sm font-bold text-slate-900 dark:text-white truncate">
                    {activeProfile.name}
                  </h2>
                  <div className="flex items-center gap-2 mt-0.5">
                    <StatusBadge status={activeProfile.udhaarBalance === 0 ? 'Active' : activeProfile.status} />
                    {activeProfile.gstin && (
                      <span className="font-mono text-[10px] text-slate-400">{activeProfile.gstin}</span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProfileTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Profile KPIs */}
            <div className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="p-2.5 text-center">
                <div className="text-[10px] text-slate-400">Total Spent</div>
                <div className="font-headline text-sm font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {formatINR(activeProfile.totalSpent)}
                </div>
              </div>
              <div className="p-2.5 text-center">
                <div className="text-[10px] text-slate-400">Udhaar Due</div>
                <div
                  className={`font-headline text-sm font-bold tabular-nums mt-0.5 ${
                    activeProfile.udhaarBalance > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {formatINR(activeProfile.udhaarBalance)}
                </div>
              </div>
              <div className="p-2.5 text-center">
                <div className="text-[10px] text-slate-400">Invoices</div>
                <div className="font-headline text-sm font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {profileInvoices.length}
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div className="px-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-4 shrink-0">
              {(['overview', 'invoices', 'payments', 'activity'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setProfileTab(t)}
                  className={`py-2 text-xs font-semibold capitalize border-b-2 transition-colors cursor-pointer ${
                    profileTab === t
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-4 text-xs">
              {profileTab === 'overview' && (
                <div className="space-y-4">
                  <div className="space-y-2.5 bg-slate-50 dark:bg-slate-800/40 rounded-xl p-4">
                    <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>{activeProfile.phone || 'No phone recorded'}</span>
                    </div>
                    <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                      <Mail className="w-3.5 h-3.5 text-slate-400" />
                      <span>{activeProfile.email || 'No email recorded'}</span>
                    </div>
                    <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-300">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span>{activeProfile.city || 'No city recorded'}</span>
                    </div>
                  </div>
                  {activeProfile.udhaarBalance > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setPayTarget(activeProfile);
                        setPayAmount(activeProfile.udhaarBalance);
                        setPayRef('');
                      }}
                      className="w-full h-10 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
                    >
                      <IndianRupee className="w-3.5 h-3.5" />
                      Settle Udhaar ({formatINR(activeProfile.udhaarBalance)})
                    </button>
                  )}
                </div>
              )}

              {profileTab === 'invoices' && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {profileInvoices.length === 0 ? (
                    <div className="py-10 text-center text-slate-400">No invoices for this customer yet.</div>
                  ) : (
                    profileInvoices.map((inv) => (
                      <button
                        key={inv.id}
                        type="button"
                        onClick={() => onSelectInvoice?.(inv)}
                        className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-lg px-2 cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5">
                          <FileText className="w-4 h-4 text-slate-400" />
                          <div>
                            <div className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                              {inv.invoiceNumber}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {inv.date} · {inv.mode}
                            </div>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono font-semibold tabular-nums">{formatINR(inv.total, 2)}</div>
                          <StatusBadge status={inv.status} />
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}

              {profileTab === 'payments' && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {profilePayments.length === 0 ? (
                    <div className="py-10 text-center text-slate-400">No payment receipts logged yet.</div>
                  ) : (
                    profilePayments.map((p) => (
                      <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {p.paymentCode}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {p.date} · {p.mode}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                            +{formatINR(p.amount)}
                          </div>
                          <StatusBadge status={p.status} />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {profileTab === 'activity' && (
                <div className="space-y-3">
                  {profileInvoices.length === 0 && profilePayments.length === 0 ? (
                    <div className="py-10 text-center text-slate-400">No recent activity yet.</div>
                  ) : (
                    [
                      ...profileInvoices.map((i) => ({
                        key: `i-${i.id}`,
                        date: i.date,
                        title: `Invoice ${i.invoiceNumber} (${i.status})`,
                        amount: formatINR(i.total),
                      })),
                      ...profilePayments.map((p) => ({
                        key: `p-${p.id}`,
                        date: p.date,
                        title: `Payment ${p.paymentCode} via ${p.mode}`,
                        amount: `+${formatINR(p.amount)}`,
                      })),
                    ]
                      .sort((a, b) => b.date.localeCompare(a.date))
                      .slice(0, 15)
                      .map((ev) => (
                        <div
                          key={ev.key}
                          className="flex items-center justify-between p-3 rounded-lg bg-slate-50 dark:bg-slate-800/40"
                        >
                          <div>
                            <div className="font-medium text-slate-900 dark:text-slate-100">{ev.title}</div>
                            <div className="text-[11px] text-slate-400 font-mono">{ev.date}</div>
                          </div>
                          <span className="font-mono font-semibold tabular-nums">{ev.amount}</span>
                        </div>
                      ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add Customer Modal */}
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
              <h2 className="font-headline text-base font-semibold">Add Customer</h2>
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
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                Customer / Business Name *
              </label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Phone</label>
                <input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  placeholder="+91 98..."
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
            </div>
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                Email (optional)
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                  GSTIN (optional)
                </label>
                <input
                  value={form.gstin}
                  onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                  Opening Udhaar (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.udhaarBalance}
                  onChange={(e) => setForm({ ...form, udhaarBalance: Number(e.target.value) })}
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
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Collect Due Modal */}
      {payTarget && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPayTarget(null);
          }}
        >
          <form
            onSubmit={(e) => void handlePaySubmit(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-sm p-5 space-y-4 text-xs animate-sb-modal"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-base font-semibold">Collect Udhaar Payment</h2>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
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
              <div className="text-sm font-semibold text-slate-900 dark:text-white">{payTarget.name}</div>
              <div className="text-xs text-slate-500">
                Outstanding:{' '}
                <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                  {formatINR(payTarget.udhaarBalance)}
                </span>
              </div>
            </div>
            <div>
              <label className="block mb-1 font-medium">Amount Received (₹)</label>
              <input
                type="number"
                required
                min={1}
                step="0.01"
                max={payTarget.udhaarBalance}
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Payment Mode</label>
              <select
                value={payMode}
                onChange={(e) => setPayMode(e.target.value as Exclude<PaymentMode, 'Udhaar'>)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
                <option value="Bank">Bank Transfer</option>
                <option value="Card">Card</option>
              </select>
            </div>
            {payMode !== 'Cash' && (
              <div>
                <label className="block mb-1 font-medium">Reference / UTR (optional)</label>
                <input
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Recorded as Pending Verification"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-xs"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Record Receipt
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
