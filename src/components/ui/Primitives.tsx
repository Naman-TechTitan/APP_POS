import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Info,
  Package,
  X,
  XCircle,
} from 'lucide-react';
import type { ToastMessage } from '../../types';
import { isValidImageUrl } from '../../utils/productMedia';

/* ─── Compact Standardized Page Header ────────────────────────────────────── */
export function PageHeader({
  title,
  subtitle,
  actions,
  className = '',
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${className}`}
    >
      <div className="min-w-0 space-y-0.5">
        <h1 className="font-headline text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
          {title}
        </h1>
        {subtitle && (
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug truncate">
            {subtitle}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex items-center gap-1.5 flex-nowrap overflow-x-auto no-scrollbar shrink-0 max-w-full">
          {actions}
        </div>
      )}
    </div>
  );
}

/* ─── Status Badge (never hue-only; clean unboxed icon + label) ─────────── */
export function StatusBadge({ status }: { status: string }) {
  const s = status.trim();
  let cls = 'text-slate-600 dark:text-slate-400';
  let Icon: React.ComponentType<{ className?: string }> | null = null;

  if (['Paid', 'Received', 'Active', 'Synced', 'On Duty', 'Verified', 'Recorded', 'Healthy'].includes(s)) {
    cls = 'text-emerald-700 dark:text-emerald-400';
    Icon = CheckCircle2;
  } else if (['Pending', 'Ordered', 'On Leave', 'Pending Verification', 'Low Stock', 'Partial'].includes(s)) {
    cls = 'text-amber-700 dark:text-amber-400';
    Icon = AlertTriangle;
  } else if (['Overdue', 'Offline', 'Cancelled', 'Disabled', 'Failed', 'Out of Stock'].includes(s)) {
    cls = 'text-red-600 dark:text-red-400';
    Icon = XCircle;
  }

  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap ${cls}`}>
      {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
      <span>{s}</span>
    </span>
  );
}

/* ─── Empty State ─────────────────────────────────────────────────────────── */
export function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="py-8 px-4 text-center flex flex-col items-center justify-center gap-2">
      <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 flex items-center justify-center">
        <Icon className="w-4 h-4" />
      </div>
      <div className="max-w-sm space-y-0.5">
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{description}</p>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-1 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors cursor-pointer whitespace-nowrap"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

/* ─── Confirmation Dialog (replaces window.confirm) ───────────────────────── */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade">
      <div
        role="alertdialog"
        aria-modal="true"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-sm p-4 space-y-3 animate-sb-modal"
      >
        <div className="flex items-start gap-2.5">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              destructive
                ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                : 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400'
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{description}</p>
          </div>
        </div>
        <div className="flex justify-end gap-1.5 pt-1">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`h-8 px-3 rounded-lg text-xs font-medium text-white transition-colors cursor-pointer disabled:opacity-50 ${
              destructive
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500'
            }`}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Toast Stack ─────────────────────────────────────────────────────────── */
export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
    >
      {toasts.map((t) => {
        const iconCls =
          t.type === 'success'
            ? 'text-emerald-600 dark:text-emerald-400'
            : t.type === 'error'
            ? 'text-red-600 dark:text-red-400'
            : t.type === 'warning'
            ? 'text-amber-600 dark:text-amber-400'
            : 'text-blue-600 dark:text-blue-400';
        const Icon =
          t.type === 'success'
            ? CheckCircle2
            : t.type === 'error'
            ? XCircle
            : t.type === 'warning'
            ? AlertTriangle
            : Info;
        return (
          <div
            key={t.id}
            className="pointer-events-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg px-3 py-2.5 flex items-start gap-2.5 animate-sb-modal"
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${iconCls}`} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{t.title}</div>
              {t.message && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  {t.message}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Product Thumbnail (Zero broken image policy) ────────────────────────── */
const TINTS = [
  'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
];

export function ProductThumbnail({
  name,
  imageUrl,
  size = 'md',
  className = '',
}: {
  name: string;
  imageUrl?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const valid = isValidImageUrl(imageUrl) && !failed;
  const dims =
    size === 'sm'
      ? 'w-9 h-9 rounded-lg text-[11px]'
      : size === 'lg'
      ? 'w-14 h-14 rounded-xl text-sm'
      : 'w-10 h-10 rounded-lg text-xs';
  const tint = TINTS[(name.charCodeAt(0) || 0) % TINTS.length];
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  if (valid) {
    return (
      <img
        src={imageUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${dims} object-cover border border-slate-200 dark:border-slate-700 shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      className={`${dims} ${tint} font-semibold flex items-center justify-center shrink-0 select-none ${className}`}
      aria-hidden="true"
    >
      {initials || <Package className="w-4 h-4" />}
    </div>
  );
}

/* ─── Real Scannable QR Code Renderer ────────────────────────────────────── */
export function QRCodeImage({
  value,
  size = 128,
  className = '',
}: {
  value: string;
  size?: number;
  className?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value || 'SKU', {
      width: size * 2,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse ${className}`}
      />
    );
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt={`QR code for ${value}`}
      className={`rounded-md bg-white p-1 border border-slate-200 dark:border-slate-700 ${className}`}
    />
  );
}

/* ─── Standardized Pagination Footer ─────────────────────────────────────── */
export function PaginationBar({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (next: number) => void;
}) {
  if (totalItems <= pageSize) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);

  return (
    <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
      <span className="tabular-nums">
        <strong className="text-slate-900 dark:text-slate-100 font-medium">{start}</strong>–
        <strong className="text-slate-900 dark:text-slate-100 font-medium">{end}</strong> of{' '}
        <strong className="text-slate-900 dark:text-slate-100 font-medium">{totalItems}</strong>
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Prev
        </button>
        <span className="px-2 tabular-nums font-mono text-[11px]">
          {page}/{totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

/* ─── Table Loading Skeleton ──────────────────────────────────────────────── */
export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="divide-y divide-slate-200 dark:divide-slate-800">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="px-3 py-2 flex items-center gap-3">
          {Array.from({ length: cols }).map((__, c) => (
            <div
              key={c}
              className="h-3 rounded bg-slate-200/70 dark:bg-slate-800 animate-pulse flex-1"
            />
          ))}
        </div>
      ))}
    </div>
  );
}
