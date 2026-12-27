import { CheckCircle2, Download, Eye, Plus, Printer, Share2, X } from 'lucide-react';
import type { Invoice, StoreSettings } from '../types';
import { formatINR } from '../utils/format';
import { downloadInvoicePDF } from '../utils/pdf';

interface InvoiceCreatedModalProps {
  invoice: Invoice;
  settings: StoreSettings;
  onClose: () => void;
  onShare: () => void;
  onView: () => void;
  onNewBill: () => void;
}

export function InvoiceCreatedModal({
  invoice,
  settings,
  onClose,
  onShare,
  onView,
  onNewBill,
}: InvoiceCreatedModalProps) {
  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4 animate-sb-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md p-4 sm:p-5 space-y-3.5 animate-sb-modal">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h2 className="font-headline text-lg font-bold text-slate-900 dark:text-white">
                Invoice Created
              </h2>
              <p className="text-xs font-mono text-slate-500">
                {invoice.invoiceNumber} · {invoice.date} {invoice.time}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-[11px] text-slate-500">Customer</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">{invoice.customerName}</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {invoice.orderType ? `${invoice.orderType}${invoice.tableNumber ? ` (Table ${invoice.tableNumber})` : ''} · ` : ''}
                {invoice.mode} ·{' '}
                <span className={invoice.status === 'Paid' ? 'font-medium text-emerald-600 dark:text-emerald-400' : 'font-medium text-amber-600 dark:text-amber-400'}>
                  {invoice.status}
                </span>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-500">Grand Total</div>
              <div className="font-headline text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                {formatINR(invoice.total, 2)}
              </div>
            </div>
          </div>
          {((invoice.totalAdditionalCharges ?? 0) > 0 || (invoice.balanceDue ?? 0) > 0) && (
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
              {(invoice.packingCost ?? 0) > 0 && (
                <>
                  <span className="text-slate-500">Packing Cost</span>
                  <span className="text-right font-mono tabular-nums">{formatINR(invoice.packingCost ?? 0, 2)}</span>
                </>
              )}
              {(invoice.additionalCost ?? 0) > 0 && (
                <>
                  <span className="text-slate-500">Additional Cost</span>
                  <span className="text-right font-mono tabular-nums">{formatINR(invoice.additionalCost ?? 0, 2)}</span>
                </>
              )}
              {(invoice.deliveryCost ?? 0) > 0 && (
                <>
                  <span className="text-slate-500">Delivery Cost</span>
                  <span className="text-right font-mono tabular-nums">{formatINR(invoice.deliveryCost ?? 0, 2)}</span>
                </>
              )}
              <span className="text-slate-500">Amount Paid</span>
              <span className="text-right font-mono font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                {formatINR(invoice.amountPaid ?? (invoice.status === 'Paid' ? invoice.total : 0), 2)}
              </span>
              <span className="text-slate-500">Balance Due</span>
              <span className={`text-right font-mono font-medium tabular-nums ${(invoice.balanceDue ?? 0) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500'}`}>
                {formatINR(invoice.balanceDue ?? (invoice.status === 'Paid' ? 0 : invoice.total), 2)}
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <button
            type="button"
            onClick={onShare}
            className="col-span-2 h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
          >
            <Share2 className="w-4 h-4" />
            {invoice.customerPhone
              ? `Share on WhatsApp (${invoice.customerPhone})`
              : 'Share on WhatsApp'}
          </button>
          <button
            type="button"
            onClick={() => downloadInvoicePDF(invoice, settings)}
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download PDF
          </button>
          <button
            type="button"
            onClick={() => {
              onView();
              setTimeout(() => window.print(), 250);
            }}
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <button
            type="button"
            onClick={onView}
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            View Invoice
          </button>
          <button
            type="button"
            onClick={onNewBill}
            className="h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold hover:bg-slate-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Bill
          </button>
        </div>
      </div>
    </div>
  );
}
