import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  FileText,
  Package,
  Search,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Customer,
  Employee,
  Invoice,
  NavSection,
  PaymentRecord,
  Product,
  Supplier,
} from '../types';
import { formatINR } from '../utils/format';

interface SearchResultItem {
  id: string;
  group: 'Products' | 'Invoices' | 'Customers' | 'Suppliers' | 'Employees' | 'Transactions';
  title: string;
  subtitle: string;
  meta?: string;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  userRole: string;
  products: Product[];
  invoices: Invoice[];
  customers: Customer[];
  suppliers: Supplier[];
  employees: Employee[];
  payments: PaymentRecord[];
  onNavigate: (section: NavSection) => void;
  onSelectInvoice: (inv: Invoice) => void;
}

export function GlobalSearchModal({
  open,
  onClose,
  userRole,
  products,
  invoices,
  customers,
  suppliers,
  employees,
  payments,
  onNavigate,
  onSelectInvoice,
}: GlobalSearchModalProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const canViewFinance = ['Owner', 'Store Manager', 'Accountant'].includes(userRole);
  const canViewTeam = ['Owner', 'Store Manager'].includes(userRole);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: SearchResultItem[] = [];

    const match = (val?: string | null) => !q || String(val ?? '').toLowerCase().includes(q);

    products
      .filter((p) => match(p.name) || match(p.sku) || match(p.hsnCode) || match(p.category))
      .slice(0, q ? 5 : 3)
      .forEach((p) =>
        list.push({
          id: `prod-${p.id}`,
          group: 'Products',
          title: p.name,
          subtitle: `${p.sku} · ${p.stock} ${p.unit} in stock`,
          meta: formatINR(p.price),
          icon: Package,
          onSelect: () => {
            onNavigate('products-qr');
            onClose();
          },
        })
      );

    invoices
      .filter((i) => match(i.invoiceNumber) || match(i.customerName) || match(i.mode))
      .slice(0, q ? 5 : 3)
      .forEach((i) =>
        list.push({
          id: `inv-${i.id}`,
          group: 'Invoices',
          title: i.invoiceNumber,
          subtitle: `${i.customerName} · ${i.date} · ${i.status}`,
          meta: formatINR(i.total),
          icon: FileText,
          onSelect: () => {
            onSelectInvoice(i);
            onClose();
          },
        })
      );

    customers
      .filter((c) => match(c.name) || match(c.phone) || match(c.city) || match(c.gstin))
      .slice(0, q ? 5 : 2)
      .forEach((c) =>
        list.push({
          id: `cust-${c.id}`,
          group: 'Customers',
          title: c.name,
          subtitle: `${c.phone || c.city || 'Customer'}`,
          meta: c.udhaarBalance > 0 ? `Due ${formatINR(c.udhaarBalance)}` : 'Clear',
          icon: Users,
          onSelect: () => {
            onNavigate('customers');
            onClose();
          },
        })
      );

    if (canViewFinance) {
      suppliers
        .filter((s) => match(s.name) || match(s.contactPerson) || match(s.gstin))
        .slice(0, q ? 4 : 2)
        .forEach((s) =>
          list.push({
            id: `sup-${s.id}`,
            group: 'Suppliers',
            title: s.name,
            subtitle: `${s.category || 'Supplier'}${s.city ? ` · ${s.city}` : ''}`,
            meta: s.balancePayable > 0 ? formatINR(s.balancePayable) : undefined,
            icon: Truck,
            onSelect: () => {
              onNavigate('suppliers');
              onClose();
            },
          })
        );

      payments
        .filter((p) => match(p.paymentCode) || match(p.partyName) || match(p.reference) || match(p.mode))
        .slice(0, q ? 4 : 2)
        .forEach((p) =>
          list.push({
            id: `pay-${p.id}`,
            group: 'Transactions',
            title: `${p.paymentCode} · ${p.partyName}`,
            subtitle: `${p.mode} · ${p.date} · ${p.status}`,
            meta: `${p.type === 'Inflow' ? '+' : '-'}${formatINR(p.amount)}`,
            icon: Wallet,
            onSelect: () => {
              onNavigate('payments');
              onClose();
            },
          })
        );
    }

    if (canViewTeam) {
      employees
        .filter((e) => match(e.name) || match(e.role) || match(e.email) || match(e.employeeCode))
        .slice(0, q ? 4 : 2)
        .forEach((e) =>
          list.push({
            id: `emp-${e.id}`,
            group: 'Employees',
            title: e.name,
            subtitle: `${e.role} · ${e.employeeCode}`,
            meta: e.status,
            icon: BadgeCheck,
            onSelect: () => {
              onNavigate('employees');
              onClose();
            },
          })
        );
    }

    return list;
  }, [query, products, invoices, customers, suppliers, employees, payments, canViewFinance, canViewTeam, onNavigate, onSelectInvoice, onClose]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length === 0 ? 0 : (prev + 1) % results.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (results.length === 0 ? 0 : (prev - 1 + results.length) % results.length));
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        results[activeIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, results, activeIndex, onClose]);

  if (!open) return null;

  const grouped = results.reduce<Record<string, SearchResultItem[]>>((acc, item) => {
    acc[item.group] = acc[item.group] ?? [];
    acc[item.group].push(item);
    return acc;
  }, {});

  let flatIdx = -1;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-start justify-center bg-slate-950/45 backdrop-blur-[2px] pt-[12vh] px-4 animate-sb-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global search"
        className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden animate-sb-modal"
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products, invoices, customers, suppliers, transactions..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[420px] overflow-y-auto py-2">
          {results.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              No records match &ldquo;{query}&rdquo;.
            </div>
          ) : (
            Object.entries(grouped).map(([group, items]) => (
              <div key={group} className="mb-2 last:mb-0">
                <div className="px-4 py-1.5 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  {group}
                </div>
                {items.map((item) => {
                  flatIdx += 1;
                  const idx = flatIdx;
                  const active = idx === activeIndex;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={item.onSelect}
                      className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-500/15 text-slate-900 dark:text-slate-100'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                            active
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{item.title}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {item.subtitle}
                          </div>
                        </div>
                      </div>
                      {item.meta && (
                        <span className="font-mono text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                          {item.meta}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span>Use ↑ ↓ to navigate · Enter to open</span>
          <span className="font-mono">Esc to close</span>
        </div>
      </div>
    </div>
  );
}
