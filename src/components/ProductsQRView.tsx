import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  BarChart3,
  Check,
  Copy,
  Download,
  Edit3,
  FileArchive,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { NavSection, Product } from '../types';
import { formatDateTime, formatINR } from '../utils/format';
import { getAllProductMedia } from '../utils/productMedia';
import {
  copyQrImageToClipboard,
  downloadBulkQrZip,
  downloadCombinedQrPdf,
  downloadSingleQrPdf,
  downloadSingleQrPng,
  downloadSingleQrSvg,
  getCanonicalProductQrUrl,
} from '../utils/qrExport';
import { QRPrintSheetModal } from './QRPrintSheetModal';
import {
  ConfirmDialog,
  EmptyState,
  PageHeader,
  PaginationBar,
  ProductThumbnail,
  QRCodeImage,
  StatusBadge,
} from './ui/Primitives';

interface ProductsQRViewProps {
  products: Product[];
  businessName?: string;
  userRole: string;
  onNavigate: (section: NavSection) => void;
  onArchiveProduct: (id: number) => Promise<void>;
  onRefresh?: () => Promise<void>;
  onToast?: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}

type SortKey = 'pid' | 'name' | 'sku' | 'price-asc' | 'price-desc' | 'stock-asc';

interface ScanAnalytics {
  totalScans: number;
  topProducts: Array<{ productId: number; name: string; productCode: string; sku: string; scans: number; lastScannedAt: string | null }>;
  byDeviceCategory: Array<{ deviceCategory: string; scans: number }>;
}

const PAGE_SIZE = 12;

export function ProductsQRView({
  products,
  businessName,
  userRole,
  onNavigate,
  onArchiveProduct,
  onRefresh,
  onToast,
}: ProductsQRViewProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [stockFilter, setStockFilter] = useState<'all' | 'in' | 'low' | 'out'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('pid');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [previewProduct, setPreviewProduct] = useState<Product | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Product | null>(null);
  const [printTargets, setPrintTargets] = useState<Product[] | null>(null);
  const [showDownloadMenu, setShowDownloadMenu] = useState(false);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [analytics, setAnalytics] = useState<ScanAnalytics | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [repairing, setRepairing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pidInput, setPidInput] = useState('');

  const canManage = ['Owner', 'Store Manager', 'Inventory Clerk'].includes(userRole);
  const canRegenerate = ['Owner', 'Store Manager'].includes(userRole);
  const mediaMap = useMemo(() => getAllProductMedia(), [products.length]);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(products.map((p) => p.category)))],
    [products]
  );

  const missingQrCount = useMemo(
    () => products.filter((p) => !p.qr || !p.productCode).length,
    [products]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter((p) => {
      const catOk = category === 'All' || p.category === category;
      const qOk =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.productCode || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.hsnCode || '').toLowerCase().includes(q);
      const stockOk =
        stockFilter === 'all'
          ? true
          : stockFilter === 'out'
          ? p.stock === 0
          : stockFilter === 'low'
          ? p.stock > 0 && p.stock <= p.reorderLevel
          : p.stock > p.reorderLevel;
      return catOk && qOk && stockOk;
    });

    list.sort((a, b) => {
      if (sortBy === 'pid') return (a.productCode || '').localeCompare(b.productCode || '');
      if (sortBy === 'sku') return a.sku.localeCompare(b.sku);
      if (sortBy === 'price-asc') return a.price - b.price;
      if (sortBy === 'price-desc') return b.price - a.price;
      if (sortBy === 'stock-asc') return a.stock - b.stock;
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [products, query, category, stockFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [query, category, stockFilter, sortBy]);

  const fetchAnalytics = async () => {
    setLoadingAnalytics(true);
    try {
      const res = await authFetch('/api/qr/analytics');
      if (res.ok) {
        setAnalytics((await res.json()) as ScanAnalytics);
      }
    } finally {
      setLoadingAnalytics(false);
    }
  };

  useEffect(() => {
    if (showAnalytics && !analytics) {
      void fetchAnalytics();
    }
  }, [showAnalytics, analytics]);

  const activeTargets = selectedIds.size > 0
    ? products.filter((p) => selectedIds.has(p.id))
    : filtered;

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectByCategory = (cat: string) => {
    if (cat === 'All') setSelectedIds(new Set(products.map((p) => p.id)));
    else setSelectedIds(new Set(products.filter((p) => p.category === cat).map((p) => p.id)));
  };

  const selectByPidList = () => {
    const tokens = pidInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (tokens.length === 0) return;
    const matched = products.filter(
      (p) =>
        (p.productCode && tokens.includes(p.productCode.toUpperCase())) ||
        (p.sku && tokens.includes(p.sku.toUpperCase()))
    );
    setSelectedIds(new Set(matched.map((p) => p.id)));
    onToast?.('info', `Selected ${matched.length} product(s)`, `Matched from ${tokens.length} entered ID(s).`);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh?.();
      if (showAnalytics) await fetchAnalytics();
    } finally {
      setRefreshing(false);
    }
  };

  const handleRepairMissing = async () => {
    setRepairing(true);
    try {
      const res = await authFetch('/api/qr/repair-missing', { method: 'POST' });
      if (!res.ok) throw new Error('Repair failed');
      const json = (await res.json()) as { totalProducts: number; repaired: number };
      await onRefresh?.();
      onToast?.(
        'success',
        json.repaired > 0 ? `Generated ${json.repaired} missing QR code(s)` : 'All products already have QR codes',
        `Verified ${json.totalProducts} products in database.`
      );
    } catch {
      onToast?.('error', 'Repair failed', 'Could not repair missing QR codes.');
    } finally {
      setRepairing(false);
    }
  };

  const runBulkZip = async (format: 'png' | 'svg', allProducts: boolean) => {
    setShowDownloadMenu(false);
    const list = allProducts ? products : activeTargets;
    if (list.length === 0) return;
    setBulkProgress({ label: `Packing ${format.toUpperCase()} ZIP`, done: 0, total: list.length });
    try {
      await downloadBulkQrZip(list, format, { businessName }, (done, total) => {
        setBulkProgress({ label: `Packing ${format.toUpperCase()} ZIP`, done, total });
      });
      onToast?.('success', `${format.toUpperCase()} ZIP ready`, `Exported ${list.length} product QR code(s).`);
    } catch {
      onToast?.('error', 'Bulk download failed', 'Could not generate ZIP archive.');
    } finally {
      setBulkProgress(null);
    }
  };

  const runBulkPdf = async (allProducts: boolean) => {
    setShowDownloadMenu(false);
    const list = allProducts ? products : activeTargets;
    if (list.length === 0) return;
    setBulkProgress({ label: 'Building Combined PDF', done: 0, total: list.length });
    try {
      await downloadCombinedQrPdf(
        list,
        {
          perPage: 6,
          paper: 'a4',
          orientation: 'portrait',
          marginMm: 10,
          showBorders: true,
          showName: true,
          showPid: true,
          showPrice: true,
          showSku: true,
          businessName,
        },
        (done, total) => setBulkProgress({ label: 'Building Combined PDF', done, total })
      );
      onToast?.('success', 'Combined PDF downloaded', `Exported ${list.length} QR labels.`);
    } catch {
      onToast?.('error', 'PDF export failed');
    } finally {
      setBulkProgress(null);
    }
  };

  const getStockStatus = (p: Product) =>
    p.stock === 0 ? 'Out of Stock' : p.stock <= p.reorderLevel ? 'Low Stock' : 'Active';

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-3 h-3" />
            Billing
          </button>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <span className="font-mono text-slate-500 tabular-nums">{products.length} products</span>
          {missingQrCount > 0 && (
            <span className="text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
              · {missingQrCount} missing QR
            </span>
          )}
        </div>

        <PageHeader
          title="Products & QR Codes"
          subtitle="Permanent PID & database-synced QR labels for every SKU."
          actions={
            <>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>

              <button
                type="button"
                onClick={() => setShowAnalytics((v) => !v)}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                  showAnalytics
                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Analytics
              </button>

              {canManage && missingQrCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleRepairMissing()}
                  disabled={repairing}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {repairing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                  Fix QRs
                </button>
              )}

              <button
                type="button"
                disabled={products.length === 0}
                onClick={() => setPrintTargets(activeTargets)}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5" />
                {selectedIds.size > 0 ? `Print (${selectedIds.size})` : 'Print'}
              </button>

              <div className="relative shrink-0">
                <button
                  type="button"
                  disabled={products.length === 0 || Boolean(bulkProgress)}
                  onClick={() => setShowDownloadMenu((v) => !v)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  {selectedIds.size > 0 ? `Export (${selectedIds.size})` : 'Export'}
                </button>
                {showDownloadMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setShowDownloadMenu(false)}
                    />
                    <div
                      className="fixed right-4 top-28 sm:right-6 sm:top-24 w-56 z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl py-1.5 text-xs animate-sb-modal"
                      onMouseLeave={() => setShowDownloadMenu(false)}
                    >
                      <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        {selectedIds.size > 0 ? `Selected (${selectedIds.size})` : `Filtered (${filtered.length})`}
                      </div>
                      <button type="button" onClick={() => void runBulkZip('png', false)} className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <FileArchive className="w-3.5 h-3.5 text-blue-600" /> PNG ZIP Archive
                      </button>
                      <button type="button" onClick={() => void runBulkZip('svg', false)} className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <FileArchive className="w-3.5 h-3.5 text-violet-600" /> SVG ZIP Archive
                      </button>
                      <button type="button" onClick={() => void runBulkPdf(false)} className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <FileText className="w-3.5 h-3.5 text-emerald-600" /> Combined PDF Sheet
                      </button>
                      <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                      <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Entire Catalog ({products.length})
                      </div>
                      <button type="button" onClick={() => void runBulkZip('png', true)} className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <Download className="w-3.5 h-3.5" /> Complete PNG ZIP
                      </button>
                      <button type="button" onClick={() => void runBulkZip('svg', true)} className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <Download className="w-3.5 h-3.5" /> Complete SVG ZIP
                      </button>
                      <button type="button" onClick={() => void runBulkPdf(true)} className="w-full px-3 py-1.5 flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <Download className="w-3.5 h-3.5" /> Complete Combined PDF
                      </button>
                    </div>
                  </>
                )}
              </div>

              {canManage && (
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Product
                </button>
              )}
            </>
          }
        />
      </div>

      {/* Bulk progress bar */}
      {bulkProgress && (
        <div className="bg-blue-50 dark:bg-blue-500/15 border border-blue-200 dark:border-blue-500/30 rounded-xl p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-blue-800 dark:text-blue-300">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {bulkProgress.label}...
            </span>
            <span className="font-mono tabular-nums">
              {bulkProgress.done} / {bulkProgress.total}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-blue-200/70 dark:bg-blue-900 overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{ width: `${Math.round((bulkProgress.done / Math.max(1, bulkProgress.total)) * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Optional Analytics Panel */}
      {showAnalytics && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
              QR Scan Analytics (Live Database)
            </h2>
            <button
              type="button"
              onClick={() => void fetchAnalytics()}
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Refresh stats
            </button>
          </div>
          {loadingAnalytics ? (
            <div className="py-6 text-center text-xs text-slate-400">Loading scan events...</div>
          ) : !analytics || analytics.totalScans === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              No QR scans recorded yet. Scan a product label in POS or open a product link to see analytics.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                <div className="text-slate-500">Total QR Scans</div>
                <div className="font-headline text-3xl font-bold tabular-nums mt-1 text-slate-900 dark:text-white">
                  {analytics.totalScans}
                </div>
                <div className="mt-3 space-y-1">
                  {analytics.byDeviceCategory.map((d) => (
                    <div key={d.deviceCategory} className="flex justify-between text-slate-500">
                      <span>{d.deviceCategory}</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">{d.scans}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="md:col-span-2 overflow-x-auto border border-slate-100 dark:border-slate-800 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/40">
                    <tr>
                      <th className="px-3 py-2 font-medium text-slate-500">Top Scanned Product</th>
                      <th className="px-3 py-2 font-medium text-slate-500">PID</th>
                      <th className="px-3 py-2 font-medium text-slate-500">Last Scan</th>
                      <th className="px-3 py-2 font-medium text-slate-500 text-right">Scans</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {analytics.topProducts.slice(0, 6).map((tp) => (
                      <tr key={tp.productId}>
                        <td className="px-3 py-2 font-medium">{tp.name}</td>
                        <td className="px-3 py-2 font-mono text-slate-400">{tp.productCode || tp.sku}</td>
                        <td className="px-3 py-2 text-slate-400">{tp.lastScannedAt ? formatDateTime(tp.lastScannedAt) : '-'}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-blue-600 dark:text-blue-400">{tp.scans}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search & Bulk Selection Toolbar */}
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 flex flex-col gap-2">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search PID (P-0001), name, SKU, barcode..."
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs focus:outline-none focus:border-blue-500"
              />
            </div>

            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              {categories.map((c) => (
                <option key={c} value={c}>{c === 'All' ? 'All Categories' : c}</option>
              ))}
            </select>

            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value as 'all' | 'in' | 'low' | 'out')}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="all">All Stock</option>
              <option value="in">In Stock</option>
              <option value="low">Low Stock</option>
              <option value="out">Out of Stock</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            >
              <option value="pid">Sort: Product ID</option>
              <option value="name">Sort: Name</option>
              <option value="sku">Sort: SKU</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="stock-asc">Stock: Lowest First</option>
            </select>
          </div>

          <div className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 self-start lg:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`p-1 rounded-md cursor-pointer ${viewMode === 'grid' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-400'}`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="List view"
              className={`p-1 rounded-md cursor-pointer ${viewMode === 'list' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs' : 'text-slate-400'}`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Advanced selection bar */}
        {products.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => setSelectedIds(new Set(products.map((p) => p.id)))} className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                Select All ({products.length})
              </button>
              <button type="button" onClick={() => setSelectedIds(new Set(filtered.map((p) => p.id)))} className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                Select Search Results ({filtered.length})
              </button>
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) selectByCategory(e.target.value);
                }}
                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="">Select by Category...</option>
                {categories.filter((c) => c !== 'All').map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <div className="inline-flex items-center gap-1">
                <input
                  value={pidInput}
                  onChange={(e) => setPidInput(e.target.value)}
                  placeholder="P-0001, P-0002"
                  className="h-6 w-32 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-[10px]"
                />
                <button type="button" onClick={selectByPidList} className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  Pick IDs
                </button>
              </div>
              {selectedIds.size > 0 && (
                <button type="button" onClick={() => setSelectedIds(new Set())} className="text-red-600 dark:text-red-400 font-medium hover:underline cursor-pointer">
                  Select None ({selectedIds.size} selected)
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Content */}
      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl">
          <EmptyState
            icon={QrCode}
            title={products.length === 0 ? 'No products yet' : 'No matching products'}
            description={
              products.length === 0
                ? 'Add products manually or import Excel/CSV in Inventory — permanent QR codes are generated automatically.'
                : 'Try adjusting your search or filter criteria.'
            }
            actionLabel={products.length === 0 && canManage ? 'Go to Inventory' : undefined}
            onAction={products.length === 0 && canManage ? () => onNavigate('inventory') : undefined}
          />
        </div>
      ) : viewMode === 'grid' ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {paginated.map((p) => {
              const selected = selectedIds.has(p.id);
              const payload = getCanonicalProductQrUrl(p);
              const thumb = p.imageUrl || mediaMap[String(p.id)]?.imageUrl;
              return (
                <div
                  key={p.id}
                  className={`relative bg-white dark:bg-[#111827] border rounded-xl p-3 flex flex-col gap-2.5 transition-colors ${
                    selected
                      ? 'border-blue-500 ring-1 ring-blue-500/25'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleSelect(p.id)}
                        className="rounded border-slate-300 text-blue-600 shrink-0"
                      />
                      <ProductThumbnail name={p.name} imageUrl={thumb} size="sm" />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">{p.name}</div>
                        <div className="font-mono text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                          {p.productCode || 'NO PID'}
                          {p.sku ? <> · <span className="text-slate-400 font-normal">{p.sku}</span></> : null}
                        </div>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPreviewProduct(p)}
                    className="w-full py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 flex flex-col items-center justify-center gap-1 hover:border-blue-400 transition-colors cursor-pointer"
                  >
                    <QRCodeImage value={payload} size={96} />
                    <span className="font-mono text-[10px] text-slate-400">
                      v{p.qr?.qrVersion ?? 1} · {p.unit}
                    </span>
                  </button>

                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-headline text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatINR(p.price)}
                      </div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {p.stock} {p.unit}
                      </div>
                    </div>
                    <StatusBadge status={getStockStatus(p)} />
                  </div>

                  <div className="grid grid-cols-4 gap-1 pt-2 border-t border-slate-100 dark:border-slate-800 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setPreviewProduct(p)}
                      className="py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1 cursor-pointer"
                      title="View & customize QR"
                    >
                      <QrCode className="w-3 h-3" /> View
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadSingleQrPng(p, { includeName: true, includePid: true, includePrice: true })}
                      className="py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1 cursor-pointer"
                      title="Download PNG"
                    >
                      <Download className="w-3 h-3" /> PNG
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('inventory')}
                      className="py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1 cursor-pointer"
                      title="Edit Product"
                    >
                      <Edit3 className="w-3 h-3" /> Edit
                    </button>
                    {canRegenerate ? (
                      <button
                        type="button"
                        onClick={() => setArchiveTarget(p)}
                        className="py-1.5 rounded-md border border-red-200 dark:border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 flex items-center justify-center cursor-pointer"
                        title="Delete / Archive"
                      >
                        <Archive className="w-3 h-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setPrintTargets([p])}
                        className="py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                        title="Print Label"
                      >
                        <Printer className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <PaginationBar page={safePage} totalPages={totalPages} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
          </div>
        </>
      ) : (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                <tr>
                  <th className="w-9 px-3 py-2">
                    <input
                      type="checkbox"
                      checked={paginated.length > 0 && paginated.every((p) => selectedIds.has(p.id))}
                      onChange={() => {
                        const allIn = paginated.every((p) => selectedIds.has(p.id));
                        const next = new Set(selectedIds);
                        paginated.forEach((p) => (allIn ? next.delete(p.id) : next.add(p.id)));
                        setSelectedIds(next);
                      }}
                      className="rounded border-slate-300 text-blue-600"
                    />
                  </th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500">QR</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500">PID / SKU</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500">Product</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Price</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500">Stock</th>
                  <th className="px-3 py-2 text-[11px] font-medium text-slate-500 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {paginated.map((p) => {
                  const thumb = p.imageUrl || mediaMap[String(p.id)]?.imageUrl;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2">
                        <input type="checkbox" checked={selectedIds.has(p.id)} onChange={() => toggleSelect(p.id)} className="rounded border-slate-300 text-blue-600" />
                      </td>
                      <td className="px-3 py-1.5">
                        <button type="button" onClick={() => setPreviewProduct(p)} className="cursor-pointer block">
                          <QRCodeImage value={getCanonicalProductQrUrl(p)} size={36} />
                        </button>
                      </td>
                      <td className="px-3 py-2 font-mono whitespace-nowrap">
                        <div className="font-semibold text-blue-600 dark:text-blue-400 leading-tight">{p.productCode || '-'}</div>
                        <div className="text-[10px] text-slate-400">{p.sku}</div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <ProductThumbnail name={p.name} imageUrl={thumb} size="sm" />
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-white leading-tight">{p.name}</div>
                            <div className="text-[10px] text-slate-400">{p.category} · {p.unit}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">{formatINR(p.price)}</td>
                      <td className="px-3 py-2"><StatusBadge status={getStockStatus(p)} /></td>
                      <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                        <button type="button" onClick={() => setPreviewProduct(p)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="View QR"><QrCode className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => void downloadSingleQrPng(p, { includeName: true, includePid: true, includePrice: true })} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="Download PNG"><Download className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={() => void downloadSingleQrSvg(p)} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer font-mono text-[10px]" title="Download SVG">SVG</button>
                        <button type="button" onClick={() => setPrintTargets([p])} className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" title="Print"><Printer className="w-3.5 h-3.5" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar page={safePage} totalPages={totalPages} totalItems={filtered.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
        </div>
      )}

      {/* QR Customization & Individual Actions Modal */}
      {previewProduct && (
        <QRDetailModal
          product={previewProduct}
          businessName={businessName}
          canManage={canManage}
          canRegenerate={canRegenerate}
          onClose={() => setPreviewProduct(null)}
          onPrint={() => setPrintTargets([previewProduct])}
          onSaved={async () => {
            await onRefresh?.();
          }}
          onToast={onToast}
        />
      )}

      {/* Professional Print & Combined PDF Studio */}
      <QRPrintSheetModal
        open={Boolean(printTargets)}
        products={printTargets ?? []}
        businessName={businessName}
        onClose={() => setPrintTargets(null)}
        onToast={onToast}
      />

      {/* Archive Confirm */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Archive product?"
        description={`"${archiveTarget?.name ?? ''}" (${archiveTarget?.productCode ?? ''}) will be hidden from POS and catalog. Historical invoices remain intact.`}
        confirmLabel="Archive"
        destructive
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => {
          if (archiveTarget) void onArchiveProduct(archiveTarget.id);
          setArchiveTarget(null);
        }}
      />
    </div>
  );
}

function QRDetailModal({
  product,
  businessName,
  canManage,
  canRegenerate,
  onClose,
  onPrint,
  onSaved,
  onToast,
}: {
  product: Product;
  businessName?: string;
  canManage: boolean;
  canRegenerate: boolean;
  onClose: () => void;
  onPrint: () => void;
  onSaved: () => Promise<void>;
  onToast?: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}) {
  const [qrColor, setQrColor] = useState(product.qr?.qrColor || '#0f172a');
  const [bgColor, setBgColor] = useState(product.qr?.bgColor || '#ffffff');
  const [errorLevel, setErrorLevel] = useState<'L' | 'M' | 'Q' | 'H'>(product.qr?.errorLevel || 'M');
  const [size, setSize] = useState(512);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(getCanonicalProductQrUrl(product));
  const [version, setVersion] = useState(product.qr?.qrVersion ?? 1);

  const exportOpts = { size, qrColor, bgColor, errorLevel, includeName: true, includePid: true, includePrice: true, businessName };

  const handleSaveStyle = async () => {
    setSaving(true);
    try {
      const res = await authFetch(`/api/qr/products/${product.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ qrColor, bgColor, errorLevel }),
      });
      if (!res.ok) throw new Error('Save failed');
      await onSaved();
      onToast?.('success', 'QR customization saved');
    } catch {
      onToast?.('error', 'Failed to save QR style');
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerate = async () => {
    setConfirmRegen(false);
    setSaving(true);
    try {
      const res = await authFetch(`/api/qr/products/${product.id}/regenerate`, { method: 'POST' });
      if (!res.ok) throw new Error('Regenerate failed');
      const json = (await res.json()) as { qr: { qrCodeValue: string; qrVersion: number } };
      setCurrentUrl(json.qr.qrCodeValue);
      setVersion(json.qr.qrVersion);
      await onSaved();
      onToast?.('success', 'QR code rotated', `Now on version v${json.qr.qrVersion}. Previous printed labels are replaced.`);
    } catch {
      onToast?.('error', 'Failed to regenerate QR');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1500);
      onToast?.('info', 'Copied QR lookup URL');
    } catch {
      onToast?.('error', 'Copy denied');
    }
  };

  const handleCopyImage = async () => {
    try {
      await copyQrImageToClipboard(product, exportOpts);
      onToast?.('success', 'QR image copied to clipboard');
    } catch (err) {
      onToast?.('warning', 'Copy image unavailable', err instanceof Error ? err.message : 'Download PNG instead.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4 animate-sb-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto animate-sb-modal">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="min-w-0">
            <h3 className="font-headline text-base font-semibold text-slate-900 dark:text-white truncate">
              {product.name}
            </h3>
            <p className="font-mono text-xs text-slate-400">
              PID: {product.productCode || '-'}
              {product.sku ? ` · SKU: ${product.sku}` : ''} · {formatINR(product.price)} · v{version}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Preview Column */}
          <div className="flex flex-col items-center justify-center gap-3 p-5 rounded-xl border border-slate-200 dark:border-slate-800" style={{ backgroundColor: bgColor }}>
            <QRCodeImage value={currentUrl} size={196} />
            <div className="text-center">
              <div className="text-xs font-bold text-slate-900">{product.name}</div>
              <div className="font-mono text-[11px] text-slate-500">{product.productCode || product.sku} · {formatINR(product.price)}</div>
            </div>
            <div className="w-full px-2.5 py-1.5 rounded-md bg-slate-100 text-[10px] font-mono text-slate-600 break-all text-center">
              {currentUrl}
            </div>
          </div>

          {/* Actions & Customization */}
          <div className="space-y-4 text-xs">
            <div>
              <div className="text-[11px] font-medium text-slate-500 mb-2">Export &amp; Share</div>
              <div className="grid grid-cols-3 gap-1.5">
                <button type="button" onClick={() => void downloadSingleQrPng(product, exportOpts)} className="h-9 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold flex items-center justify-center gap-1 cursor-pointer">
                  <Download className="w-3.5 h-3.5" /> PNG
                </button>
                <button type="button" onClick={() => void downloadSingleQrSvg(product, exportOpts)} className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer">
                  SVG
                </button>
                <button type="button" onClick={() => void downloadSingleQrPdf(product, exportOpts)} className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer">
                  PDF
                </button>
                <button type="button" onClick={onPrint} className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1 cursor-pointer">
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
                <button type="button" onClick={() => void handleCopyImage()} className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1 cursor-pointer">
                  <ImageIcon className="w-3.5 h-3.5" /> Image
                </button>
                <button type="button" onClick={() => void handleCopyUrl()} className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1 cursor-pointer">
                  {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />} URL
                </button>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="text-[11px] font-medium text-slate-500">Customisation</div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">QR Color</span>
                  <input type="color" value={qrColor} onChange={(e) => setQrColor(e.target.value)} className="w-full h-8 rounded cursor-pointer border border-slate-200 dark:border-slate-700" />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Background</span>
                  <input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} className="w-full h-8 rounded cursor-pointer border border-slate-200 dark:border-slate-700" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Error Correction</span>
                  <select value={errorLevel} onChange={(e) => setErrorLevel(e.target.value as 'L' | 'M' | 'Q' | 'H')} className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                    <option value="L">L (7%)</option>
                    <option value="M">M (15%)</option>
                    <option value="Q">Q (25%)</option>
                    <option value="H">H (30% · Logo safe)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] text-slate-400">Export Size</span>
                  <select value={size} onChange={(e) => setSize(Number(e.target.value))} className="w-full h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono">
                    <option value={256}>256 px</option>
                    <option value={512}>512 px</option>
                    <option value={1024}>1024 px</option>
                  </select>
                </label>
              </div>
              {canManage && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveStyle()}
                  className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  Save QR Style to Database
                </button>
              )}
            </div>

            {canRegenerate && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmRegen(true)}
                  className="w-full h-9 rounded-lg border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-400 font-medium hover:bg-amber-50 dark:hover:bg-amber-500/10 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Regenerate QR Code
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmRegen}
        title="Regenerate QR code?"
        description="This rotates the QR token and increments the QR version. Previously printed QR stickers using the old token will need to be replaced (the permanent Product ID stays unchanged)."
        confirmLabel="Regenerate"
        destructive
        onCancel={() => setConfirmRegen(false)}
        onConfirm={() => void handleRegenerate()}
      />
    </div>
  );
}
