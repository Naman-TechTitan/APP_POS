import { useState } from 'react';
import { Download, Loader2, Printer, X } from 'lucide-react';
import type { Product } from '../types';
import { formatINR } from '../utils/format';
import { downloadCombinedQrPdf, getCanonicalProductQrUrl } from '../utils/qrExport';
import { QRCodeImage } from './ui/Primitives';

interface QRPrintSheetModalProps {
  open: boolean;
  products: Product[];
  businessName?: string;
  onClose: () => void;
  onToast?: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

const PER_PAGE_OPTIONS = [1, 2, 4, 6, 8, 12, 24] as const;

export function QRPrintSheetModal({
  open,
  products,
  businessName,
  onClose,
  onToast,
}: QRPrintSheetModalProps) {
  const [perPage, setPerPage] = useState<(typeof PER_PAGE_OPTIONS)[number]>(6);
  const [paper, setPaper] = useState<'a4' | 'a5'>('a4');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [marginMm, setMarginMm] = useState(10);
  const [showBorders, setShowBorders] = useState(true);
  const [showName, setShowName] = useState(true);
  const [showPid, setShowPid] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showSku, setShowSku] = useState(false);
  const [qrSizePx, setQrSizePx] = useState(96);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  if (!open) return null;

  const cols =
    perPage === 1
      ? 1
      : perPage === 2
      ? orientation === 'landscape' ? 2 : 1
      : perPage === 4
      ? 2
      : perPage === 6
      ? orientation === 'landscape' ? 3 : 2
      : perPage === 8
      ? orientation === 'landscape' ? 4 : 2
      : perPage === 12
      ? orientation === 'landscape' ? 4 : 3
      : orientation === 'landscape' ? 6 : 4;

  const handleDownloadPdf = async () => {
    setExporting(true);
    setProgress({ done: 0, total: products.length });
    try {
      await downloadCombinedQrPdf(
        products,
        {
          perPage,
          paper,
          orientation,
          marginMm,
          showBorders,
          showName,
          showPid,
          showPrice,
          showSku,
          businessName,
        },
        (done, total) => setProgress({ done, total })
      );
      onToast?.('success', 'Combined PDF ready', `Generated ${products.length} QR labels.`);
    } catch {
      onToast?.('error', 'PDF export failed', 'Could not generate combined QR PDF.');
    } finally {
      setExporting(false);
      setProgress(null);
    }
  };

  const handleBrowserPrint = () => {
    window.print();
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4 animate-sb-fade print:p-0 print:bg-white"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden animate-sb-modal print:border-0 print:shadow-none print:max-w-none print:max-h-none">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between print:hidden">
          <div>
            <h2 className="font-headline text-base font-semibold text-slate-900 dark:text-white">
              QR Label Print &amp; PDF Studio
            </h2>
            <p className="text-xs text-slate-500">
              {products.length} product label(s) · Live template preview
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting || products.length === 0}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {progress ? `${progress.done}/${progress.total}` : 'Download PDF'}
            </button>
            <button
              type="button"
              disabled={products.length === 0}
              onClick={handleBrowserPrint}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Labels
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Controls */}
          <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-4 space-y-4 text-xs overflow-y-auto print:hidden">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1.5">Labels per Page</label>
              <div className="grid grid-cols-4 gap-1.5">
                {PER_PAGE_OPTIONS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPerPage(n)}
                    className={`py-1.5 rounded-lg border font-mono font-medium cursor-pointer ${
                      perPage === n
                        ? 'bg-[#0F172A] dark:bg-blue-600 text-white border-transparent'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Paper Size</label>
                <select
                  value={paper}
                  onChange={(e) => setPaper(e.target.value as 'a4' | 'a5')}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="a4">A4 (210×297 mm)</option>
                  <option value="a5">A5 (148×210 mm)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Orientation</label>
                <select
                  value={orientation}
                  onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape')}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Page Margin ({marginMm} mm)
                </label>
                <input
                  type="range"
                  min={4}
                  max={24}
                  value={marginMm}
                  onChange={(e) => setMarginMm(Number(e.target.value))}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Preview QR ({qrSizePx} px)
                </label>
                <input
                  type="range"
                  min={48}
                  max={160}
                  value={qrSizePx}
                  onChange={(e) => setQrSizePx(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800">
              <div className="text-[11px] font-medium text-slate-500">Show on Label</div>
              {[
                { label: 'Product Name', checked: showName, set: setShowName },
                { label: 'Product ID (P-0001)', checked: showPid, set: setShowPid },
                { label: 'Selling Price', checked: showPrice, set: setShowPrice },
                { label: 'SKU Code', checked: showSku, set: setShowSku },
                { label: 'Cut Borders', checked: showBorders, set: setShowBorders },
              ].map((opt) => (
                <label key={opt.label} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={opt.checked}
                    onChange={(e) => opt.set(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Live Sheet Preview */}
          <div className="lg:col-span-8 bg-slate-100 dark:bg-slate-950/60 p-5 overflow-y-auto print:bg-white print:p-0">
            <div
              id="printable-qr-sheet"
              className="mx-auto bg-white text-slate-900 shadow-md print:shadow-none"
              style={{
                padding: `${marginMm}px`,
                maxWidth: orientation === 'landscape' ? '920px' : '680px',
              }}
            >
              <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {products.slice(0, 48).map((p) => (
                  <div
                    key={p.id}
                    className={`p-2.5 flex flex-col items-center justify-center text-center gap-1 break-inside-avoid ${
                      showBorders ? 'border border-slate-300 rounded-md' : ''
                    }`}
                  >
                    <QRCodeImage value={getCanonicalProductQrUrl(p)} size={perPage >= 12 ? Math.min(qrSizePx, 72) : qrSizePx} />
                    {showName && (
                      <div className="text-[11px] font-bold leading-tight line-clamp-1">{p.name}</div>
                    )}
                    {(showPid || showSku) && (
                      <div className="font-mono text-[10px] text-slate-500">
                        {[showPid ? p.productCode : '', showSku ? p.sku : ''].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {showPrice && (
                      <div className="font-mono text-xs font-bold text-blue-700">{formatINR(p.price)}</div>
                    )}
                  </div>
                ))}
              </div>
              {products.length > 48 && (
                <p className="mt-4 text-center text-[11px] text-slate-400 print:hidden">
                  Preview shows first 48 labels. Download PDF includes all {products.length} labels.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
