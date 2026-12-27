import { useEffect, useState } from 'react';
import { ArrowLeft, Download, FileText, Loader2, Printer, Receipt } from 'lucide-react';
import { formatINR } from '../utils/format';

interface PublicInvoiceBundle {
  invoice: {
    invoiceNumber: string;
    date: string;
    time: string;
    customerName: string;
    mode: string;
    status: string;
    subtotal: number;
    discountAmount: number;
    packingCost?: number;
    additionalCost?: number;
    deliveryCost?: number;
    gstAmount: number;
    total: number;
    amountPaid?: number;
    remainingBalance?: number;
  };
  business: {
    name: string;
    gstin: string;
    phone: string;
    email: string;
    address: string;
    upiId: string;
    invoiceTerms: string;
  };
  items: Array<{
    name: string;
    sku: string;
    hsnCode: string;
    qty: number;
    price: number;
    discountPct: number;
    gstRate: number;
    lineTotal: number;
  }>;
  pdfUrl: string;
}

export function PublicInvoicePage({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<PublicInvoiceBundle | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/public/invoice/${encodeURIComponent(token)}`);
        const json = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          setError(json?.error || 'Invoice link is invalid or expired.');
          return;
        }
        setBundle(json as PublicInvoiceBundle);
      } catch {
        if (active) setError('Unable to load invoice.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  const pdfDownloadUrl = bundle?.pdfUrl || `/api/public/invoice/${encodeURIComponent(token)}/pdf`;

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9] p-4 sm:p-8 flex justify-center">
      <div className="w-full max-w-2xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex items-center gap-2 text-sm font-headline font-bold">
            <Receipt className="w-4 h-4 text-blue-600" />
            SmartBill Invoice
          </div>
          {bundle && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print
              </button>
              <a
                href={pdfDownloadUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Download PDF
              </a>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden">
          {loading ? (
            <div className="py-20 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" /> Loading invoice...
            </div>
          ) : error || !bundle ? (
            <div className="p-10 text-center space-y-3">
              <FileText className="w-10 h-10 text-slate-300 mx-auto" />
              <h1 className="font-headline text-base font-semibold">Invoice Unavailable</h1>
              <p className="text-xs text-slate-500">{error || 'This link may have expired.'}</p>
              <a href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:underline pt-2">
                <ArrowLeft className="w-3.5 h-3.5" /> Open SmartBill
              </a>
            </div>
          ) : (
            <div className="p-6 sm:p-8 space-y-6 text-sm">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <h1 className="font-headline text-xl font-bold">{bundle.business.name}</h1>
                  {bundle.business.address && (
                    <p className="text-xs text-slate-500 mt-1 max-w-xs">{bundle.business.address}</p>
                  )}
                  <p className="text-xs font-mono text-slate-500 mt-1">
                    {bundle.business.gstin ? `GSTIN: ${bundle.business.gstin}` : ''}
                    {bundle.business.phone ? ` · Ph: ${bundle.business.phone}` : ''}
                  </p>
                </div>
                <div className="sm:text-right space-y-1 text-xs">
                  <div className="font-mono text-sm font-bold text-blue-600 dark:text-blue-400">
                    {bundle.invoice.invoiceNumber}
                  </div>
                  <div className="text-slate-500">
                    {bundle.invoice.date} · {bundle.invoice.time}
                  </div>
                  <div className="font-medium">
                    {bundle.invoice.mode} ·{' '}
                    <span className={bundle.invoice.status === 'Paid' ? 'text-emerald-600' : 'text-amber-600'}>
                      {bundle.invoice.status}
                    </span>
                  </div>
                </div>
              </div>

              <div className="text-xs">
                <span className="text-slate-500">Billed To: </span>
                <span className="font-semibold text-slate-900 dark:text-white">{bundle.invoice.customerName}</span>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3.5 py-2.5 font-medium text-slate-500">Item</th>
                      <th className="px-3 py-2.5 font-medium text-slate-500 text-right">Qty</th>
                      <th className="px-3 py-2.5 font-medium text-slate-500 text-right">Rate</th>
                      <th className="px-3 py-2.5 font-medium text-slate-500 text-right">GST</th>
                      <th className="px-3.5 py-2.5 font-medium text-slate-500 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {bundle.items.map((it, idx) => (
                      <tr key={idx}>
                        <td className="px-3.5 py-2.5">
                          <div className="font-medium">{it.name}</div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {it.sku}
                            {it.hsnCode ? ` · HSN ${it.hsnCode}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{it.qty}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{formatINR(it.price, 2)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{it.gstRate}%</td>
                        <td className="px-3.5 py-2.5 text-right font-mono font-medium tabular-nums">
                          {formatINR(it.lineTotal, 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <div className="w-full max-w-xs space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-500">
                    <span>Product Subtotal</span>
                    <span className="font-mono tabular-nums">{formatINR(bundle.invoice.subtotal, 2)}</span>
                  </div>
                  {(bundle.invoice.packingCost ?? 0) > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Packing Cost</span>
                      <span className="font-mono tabular-nums">{formatINR(bundle.invoice.packingCost ?? 0, 2)}</span>
                    </div>
                  )}
                  {(bundle.invoice.additionalCost ?? 0) > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Additional Cost</span>
                      <span className="font-mono tabular-nums">{formatINR(bundle.invoice.additionalCost ?? 0, 2)}</span>
                    </div>
                  )}
                  {(bundle.invoice.deliveryCost ?? 0) > 0 && (
                    <div className="flex justify-between text-slate-600 dark:text-slate-300">
                      <span>Delivery Cost</span>
                      <span className="font-mono tabular-nums">{formatINR(bundle.invoice.deliveryCost ?? 0, 2)}</span>
                    </div>
                  )}
                  {bundle.invoice.discountAmount > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>Discount</span>
                      <span className="font-mono tabular-nums">-{formatINR(bundle.invoice.discountAmount, 2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-500">
                    <span>CGST</span>
                    <span className="font-mono tabular-nums">{formatINR(bundle.invoice.gstAmount / 2, 2)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>SGST</span>
                    <span className="font-mono tabular-nums">{formatINR(bundle.invoice.gstAmount / 2, 2)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold">
                    <span>Grand Total</span>
                    <span className="font-mono tabular-nums">{formatINR(bundle.invoice.total, 2)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-600 text-[11px] pt-1">
                    <span>Amount Paid</span>
                    <span className="font-mono tabular-nums">
                      {formatINR(bundle.invoice.amountPaid ?? (bundle.invoice.status === 'Paid' ? bundle.invoice.total : 0), 2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-500 text-[11px]">
                    <span>Balance Due</span>
                    <span className="font-mono tabular-nums">
                      {formatINR(bundle.invoice.remainingBalance ?? (bundle.invoice.status === 'Paid' ? 0 : bundle.invoice.total), 2)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-center text-[11px] text-slate-400 space-y-1">
                {bundle.business.invoiceTerms && <p>{bundle.business.invoiceTerms}</p>}
                <p>Thank you for shopping with {bundle.business.name}.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
