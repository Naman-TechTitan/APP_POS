import { CheckCircle2, Download, Mail, Printer, Share2, X } from 'lucide-react';
import { Invoice, StoreSettings } from '../types';
import { formatINR } from '../utils/format';
import { buildEmailShareUrl, buildWhatsAppShareUrl, downloadInvoicePDF } from '../utils/pdf';
import { StatusBadge } from './ui/Primitives';

interface InvoiceModalProps {
  invoice: Invoice;
  settings: StoreSettings;
  onClose: () => void;
  onMarkPaid: (invoiceId: number) => void;
  onShare?: (invoice: Invoice) => void;
}

export function InvoiceModal({ invoice, settings, onClose, onMarkPaid, onShare }: InvoiceModalProps) {
  const isFood = settings.businessType === 'restaurant' || settings.businessType === 'bakery';
  const showHsnCol = !isFood || invoice.items.some((it) => Boolean(it.hsnCode));
  const isInter = invoice.taxType === 'INTER';
  const cgst = invoice.cgstAmount && invoice.cgstAmount > 0 ? invoice.cgstAmount : invoice.gstAmount / 2;
  const sgst = invoice.sgstAmount && invoice.sgstAmount > 0 ? invoice.sgstAmount : invoice.gstAmount - cgst;
  const igst = invoice.igstAmount && invoice.igstAmount > 0 ? invoice.igstAmount : invoice.gstAmount;
  const roundOff = invoice.roundOff ?? 0;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px] animate-sb-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-sb-modal">
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 print:hidden">
          <div>
            <h2 className="font-headline text-base font-semibold text-slate-900 dark:text-white">
              {settings.businessType === 'restaurant'
                ? 'Restaurant Bill Preview'
                : settings.businessType === 'bakery'
                ? 'Bakery Bill Preview'
                : 'Tax Invoice Preview'}
            </h2>
            <p className="text-xs text-slate-500 font-mono">
              {invoice.invoiceNumber} · {invoice.date} {invoice.time}
              {invoice.orderType ? ` · ${invoice.orderType}` : ''}
              {invoice.tableNumber ? ` (Table ${invoice.tableNumber})` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {invoice.status !== 'Paid' && (
              <button
                type="button"
                onClick={() => onMarkPaid(invoice.id)}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Mark Paid
              </button>
            )}
            <button
              type="button"
              onClick={() => downloadInvoicePDF(invoice, settings)}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              PDF
            </button>
            {onShare ? (
              <button
                type="button"
                onClick={() => onShare(invoice)}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-emerald-600/10 border border-emerald-600/30 text-emerald-700 dark:text-emerald-400 text-xs font-semibold hover:bg-emerald-600/20 cursor-pointer whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share
              </button>
            ) : (
              <a
                href={buildWhatsAppShareUrl(invoice, settings)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5" />
                WhatsApp
              </a>
            )}
            <a
              href={buildEmailShareUrl(invoice, settings)}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5" />
              Email
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-medium hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close invoice preview"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div id="printable-invoice" className="p-4 sm:p-5 overflow-y-auto space-y-4 text-sm">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h3 className="font-headline text-xl font-bold text-slate-900 dark:text-white">
                {settings.businessName}
              </h3>
              {settings.address && (
                <p className="text-xs text-slate-500 mt-1 max-w-xs">{settings.address}</p>
              )}
              <p className="text-xs font-mono text-slate-500 mt-1">
                {settings.gstin ? `GSTIN: ${settings.gstin}` : 'GSTIN not set'}
                {settings.phone ? ` · Ph: ${settings.phone}` : ''}
              </p>
            </div>
            <div className="sm:text-right space-y-1">
              <div className="font-mono text-sm font-semibold text-blue-600 dark:text-blue-400">
                {invoice.invoiceNumber}
              </div>
              <div className="text-xs text-slate-500">
                Date: {invoice.date} · {invoice.time}
              </div>
              <div className="text-xs text-slate-500">
                Mode: <span className="font-medium text-slate-900 dark:text-white">{invoice.mode}</span>
                {invoice.mode !== 'Cash' && invoice.mode !== 'Udhaar' && invoice.mode !== 'Credit' && !invoice.paymentVerified && (
                  <span className="ml-1 text-amber-600">(unverified)</span>
                )}
              </div>
              <div>
                <StatusBadge status={invoice.status} />
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div>
              <span className="text-slate-500">Billed To: </span>
              <span className="font-semibold text-slate-900 dark:text-white">{invoice.customerName}</span>
            </div>
            {settings.upiId && (
              <div className="text-slate-500 font-mono">UPI ID: {settings.upiId}</div>
            )}
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="px-3.5 py-2.5 font-medium text-slate-500">Item</th>
                  {showHsnCol && <th className="px-3 py-2.5 font-medium text-slate-500">HSN</th>}
                  <th className="px-3 py-2.5 font-medium text-slate-500 text-right">Qty</th>
                  <th className="px-3 py-2.5 font-medium text-slate-500 text-right">Rate</th>
                  <th className="px-3 py-2.5 font-medium text-slate-500 text-right">GST</th>
                  <th className="px-3.5 py-2.5 font-medium text-slate-500 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {invoice.items.map((item, idx) => {
                  const lineNet = item.lineTotal ?? item.price * item.qty * (1 - item.discountPct / 100);
                  const mods = Array.isArray(item.modifiersJson) ? item.modifiersJson : [];
                  return (
                    <tr key={`${item.productId}-${idx}`}>
                      <td className="px-3.5 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-white">{item.name}</div>
                        {mods.length > 0 && (
                          <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                            + {mods.map((m) => {
                              const label = m.option ?? m.optionLabel ?? m.name;
                              const p = Number(m.price ?? m.priceDelta ?? 0);
                              return p > 0 ? `${label} (₹${p})` : label;
                            }).join(', ')}
                          </div>
                        )}
                        <div className="font-mono text-[11px] text-slate-400">
                          {item.productCode ? `${item.productCode}` : ''}
                          {!isFood && item.sku ? ` · ${item.sku}` : ''}
                          {item.weightQty && item.weightQty !== 1 ? ` · ${item.weightQty} ${item.unit || ''}` : ''}
                        </div>
                      </td>
                      {showHsnCol && (
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">
                          {item.hsnCode || '-'}
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-right tabular-nums">{item.qty}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatINR(item.price, 2)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{item.gstRate}%</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums font-medium">
                        {formatINR(lineNet, 2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <div className="w-full max-w-xs space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-500">
                <span>Product Subtotal</span>
                <span className="font-mono tabular-nums">{formatINR(invoice.subtotal, 2)}</span>
              </div>
              {(invoice.packingCost ?? 0) > 0 && (
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Packing Cost</span>
                  <span className="font-mono tabular-nums">{formatINR(invoice.packingCost ?? 0, 2)}</span>
                </div>
              )}
              {(invoice.additionalCost ?? 0) > 0 && (
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Additional Cost</span>
                  <span className="font-mono tabular-nums">{formatINR(invoice.additionalCost ?? 0, 2)}</span>
                </div>
              )}
              {(invoice.deliveryCost ?? 0) > 0 && (
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Delivery Cost</span>
                  <span className="font-mono tabular-nums">{formatINR(invoice.deliveryCost ?? 0, 2)}</span>
                </div>
              )}
              {invoice.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">-{formatINR(invoice.discountAmount, 2)}</span>
                </div>
              )}
              {isInter ? (
                <div className="flex justify-between text-slate-500">
                  <span>IGST</span>
                  <span className="font-mono tabular-nums">{formatINR(igst, 2)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-slate-500">
                    <span>CGST</span>
                    <span className="font-mono tabular-nums">{formatINR(cgst, 2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>SGST</span>
                    <span className="font-mono tabular-nums">{formatINR(sgst, 2)}</span>
                  </div>
                </>
              )}
              {roundOff !== 0 && (
                <div className="flex justify-between text-slate-400">
                  <span>Round-off</span>
                  <span className="font-mono tabular-nums">
                    {roundOff > 0 ? `+${roundOff.toFixed(2)}` : roundOff.toFixed(2)}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-2.5 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
                <span>Grand Total</span>
                <span className="font-mono tabular-nums">{formatINR(invoice.total, 2)}</span>
              </div>
              {(() => {
                const paid =
                  typeof invoice.amountPaid === 'number'
                    ? invoice.amountPaid
                    : invoice.status === 'Paid'
                    ? invoice.total
                    : 0;
                const due =
                  typeof invoice.balanceDue === 'number'
                    ? invoice.balanceDue
                    : Math.max(0, Number((invoice.total - paid).toFixed(2)));
                return (
                  <div className="pt-1.5 space-y-1 text-[11px]">
                    <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                      <span>Amount Paid</span>
                      <span className="font-mono tabular-nums font-medium">{formatINR(paid, 2)}</span>
                    </div>
                    <div className={`flex justify-between ${due > 0 ? 'text-amber-600 dark:text-amber-400 font-semibold' : 'text-slate-400'}`}>
                      <span>Balance Due</span>
                      <span className="font-mono tabular-nums">{formatINR(due, 2)}</span>
                    </div>
                  </div>
                );
              })()}
              {invoice.mode === 'Split Payment' && invoice.splitPayments && invoice.splitPayments.length > 0 && (
                <div className="pt-2 border-t border-dashed border-slate-200 dark:border-slate-700 space-y-1 text-[11px] text-slate-500">
                  <div className="font-semibold text-slate-700 dark:text-slate-300">Split Payment</div>
                  {invoice.splitPayments.map((sp, idx) => (
                    <div key={idx} className="flex justify-between font-mono tabular-nums">
                      <span>{sp.mode}</span>
                      <span>{formatINR(sp.amount, 2)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-center text-[11px] text-slate-400">
            Thank you for shopping with {settings.businessName}. Computer-generated GST tax invoice.
          </div>
        </div>
      </div>
    </div>
  );
}
