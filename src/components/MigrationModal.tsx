import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  downloadJsonBackup,
  hasPendingLegacyLocalStorageKey,
  inspectBrowserStorage,
  type BrowserScanResult,
  type ClassifiedRecord,
  type MigrationEntityType,
} from '../utils/browserDataInspector';
import { getDeviceKey } from '../utils/offlineQueue';

const ENTITY_LABELS: Record<MigrationEntityType, string> = {
  settings: 'Settings',
  suppliers: 'Suppliers',
  products: 'Products & Stock',
  customers: 'Customers',
  invoices: 'Invoices',
  invoiceItems: 'Invoice Items',
  payments: 'Payments',
  purchases: 'Purchases',
  expenses: 'Expenses',
};

const ENTITY_ORDER: MigrationEntityType[] = [
  'settings',
  'suppliers',
  'products',
  'customers',
  'invoices',
  'invoiceItems',
  'payments',
  'purchases',
  'expenses',
];

interface PreviewResponse {
  totals: {
    total: number;
    readyToImport: number;
    duplicates: number;
    conflicts: number;
  };
  byEntity: Record<
    MigrationEntityType,
    { total: number; readyToImport: number; duplicates: number; conflicts: number }
  >;
  duplicateKeys: Record<string, string>;
  conflictDetails: Array<{ entityType: MigrationEntityType; sourceKey: string; label: string; reason: string }>;
}

interface EntityStat {
  imported: number;
  linkedExisting: number;
  skippedConflict: number;
  failed: number;
}

interface ExecuteReport {
  runId: number;
  settings: EntityStat;
  suppliers: EntityStat;
  products: EntityStat;
  customers: EntityStat;
  invoices: EntityStat;
  invoiceItems: EntityStat;
  payments: EntityStat;
  purchases: EntityStat;
  expenses: EntityStat;
  errors: string[];
  qrCodesCreated: number;
}

interface VerificationCheck {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  note?: string;
}

interface VerificationResult {
  verifiedAt: string;
  allPassed: boolean;
  checks: VerificationCheck[];
  destinationTotals: {
    products: number;
    customers: number;
    suppliers: number;
    invoices: number;
  };
}

interface MigrationStatusResponse {
  hasVerifiedMigration: boolean;
  latestRun?: {
    id: number;
    status: string;
    createdAt: string;
    verifiedAt?: string | null;
    backupCleanedAt?: string | null;
    verificationJson?: VerificationResult | null;
  } | null;
  totalMappedRecords: number;
}

type WizardStep = 'scanning' | 'preview' | 'importing' | 'verifying' | 'report';

export function hasLegacyLocalStorageData(): boolean {
  return hasPendingLegacyLocalStorageKey();
}

export function MigrationModal({
  branchId,
  onClose,
  onMigrated,
}: {
  branchId: number;
  onClose: () => void;
  onMigrated: () => void;
}) {
  const [step, setStep] = useState<WizardStep>('scanning');
  const [scan, setScan] = useState<BrowserScanResult | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [statusInfo, setStatusInfo] = useState<MigrationStatusResponse | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [expandedBucket, setExpandedBucket] = useState<MigrationEntityType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backupDownloaded, setBackupDownloaded] = useState(false);

  const [runId, setRunId] = useState<number | null>(null);
  const [report, setReport] = useState<ExecuteReport | null>(null);
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [confirmCleanupOpen, setConfirmCleanupOpen] = useState(false);
  const [cleanupDone, setCleanupDone] = useState(false);
  const [cleanupBusy, setCleanupBusy] = useState(false);

  const buildPayload = useCallback(
    (currentScan: BrowserScanResult, keys: Set<string>) => {
      const pick = (bucket: MigrationEntityType) =>
        currentScan.records[bucket]
          .filter((r) => keys.has(`${bucket}:${r.sourceKey}`))
          .map((r) => ({
            sourceKey: r.sourceKey,
            sourceStorage: r.sourceStorage,
            sourceId: r.sourceId,
            classification: r.classification,
            data: r.data,
            linkedMediaUrl: r.linkedMediaUrl,
            relatedIds: r.relatedIds,
          }));

      return {
        branchId,
        deviceKey: getDeviceKey(),
        sources: currentScan.sources,
        demoExcludedCount: currentScan.totals.demoExcluded,
        needsReviewCount: currentScan.totals.needsReview,
        settings: pick('settings'),
        suppliers: pick('suppliers'),
        products: pick('products'),
        customers: pick('customers'),
        invoices: pick('invoices'),
        invoiceItems: pick('invoiceItems'),
        payments: pick('payments'),
        purchases: pick('purchases'),
        expenses: pick('expenses'),
      };
    },
    [branchId]
  );

  const runScanAndPreview = useCallback(async () => {
    setStep('scanning');
    setError(null);
    setReport(null);
    setVerification(null);
    try {
      const [scanResult, statusRes] = await Promise.all([
        inspectBrowserStorage(),
        authFetch('/api/migrate/status').catch(() => null),
      ]);
      setScan(scanResult);

      if (statusRes && statusRes.ok) {
        const sJson = (await statusRes.json()) as MigrationStatusResponse;
        setStatusInfo(sJson);
      }

      // Default selection: all 'eligible' records ONLY.
      // 'needs_review' records stay preserved & visible for explicit user opt-in.
      // 'demo_excluded' records (strictly metadata-flagged) stay excluded by default.
      const defaultSelected = new Set<string>();
      for (const bucket of ENTITY_ORDER) {
        for (const r of scanResult.records[bucket]) {
          if (r.classification === 'eligible') {
            defaultSelected.add(`${bucket}:${r.sourceKey}`);
          }
        }
      }
      setSelectedKeys(defaultSelected);

      // Run read-only preview against ALL non-demo records so conflicts/duplicates are visible immediately
      const previewKeys = new Set<string>();
      for (const bucket of ENTITY_ORDER) {
        for (const r of scanResult.records[bucket]) {
          if (r.classification !== 'demo_excluded') {
            previewKeys.add(`${bucket}:${r.sourceKey}`);
          }
        }
      }

      if (previewKeys.size > 0) {
        const prevRes = await authFetch('/api/migrate/preview', {
          method: 'POST',
          body: JSON.stringify(buildPayload(scanResult, previewKeys)),
        });
        if (prevRes.ok) {
          setPreview((await prevRes.json()) as PreviewResponse);
        }
      } else {
        setPreview(null);
      }

      setStep('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect browser storage.');
      setStep('preview');
    }
  }, [buildPayload]);

  useEffect(() => {
    void runScanAndPreview();
  }, [runScanAndPreview]);

  const selectedSummary = useMemo(() => {
    if (!scan) return { count: 0, invoiceSum: 0, paymentSum: 0, qtySum: 0, byBucket: {} as Record<MigrationEntityType, number> };
    let count = 0;
    let invoiceSum = 0;
    let paymentSum = 0;
    let qtySum = 0;
    const byBucket = {} as Record<MigrationEntityType, number>;
    for (const b of ENTITY_ORDER) {
      let c = 0;
      for (const r of scan.records[b]) {
        if (selectedKeys.has(`${b}:${r.sourceKey}`)) {
          c += 1;
          count += 1;
          if (b === 'invoices') invoiceSum += Number(r.data.total ?? r.data.grandTotal ?? r.data.amount) || 0;
          if (b === 'payments') paymentSum += Number(r.data.amount) || 0;
          if (b === 'products') qtySum += Math.max(0, Math.floor(Number(r.data.stock ?? r.data.quantity ?? r.data.qty) || 0));
        }
      }
      byBucket[b] = c;
    }
    return {
      count,
      invoiceSum: Number(invoiceSum.toFixed(2)),
      paymentSum: Number(paymentSum.toFixed(2)),
      qtySum,
      byBucket,
    };
  }, [scan, selectedKeys]);

  const toggleRecord = (bucket: MigrationEntityType, sourceKey: string) => {
    const id = `${bucket}:${sourceKey}`;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllNeedsReview = (checked: boolean) => {
    if (!scan) return;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const b of ENTITY_ORDER) {
        for (const r of scan.records[b]) {
          if (r.classification === 'needs_review') {
            const id = `${b}:${r.sourceKey}`;
            if (checked) next.add(id);
            else next.delete(id);
          }
        }
      }
      return next;
    });
  };

  const handleDownloadBackup = () => {
    if (!scan) return;
    downloadJsonBackup(scan);
    setBackupDownloaded(true);
  };

  const executeAndVerify = async () => {
    if (!scan || selectedSummary.count === 0) return;
    setError(null);
    setStep('importing');
    try {
      const execRes = await authFetch('/api/migrate/execute', {
        method: 'POST',
        body: JSON.stringify(buildPayload(scan, selectedKeys)),
      });
      const execData = await execRes.json();
      if (!execRes.ok) {
        throw new Error(execData.error || 'Migration failed and was rolled back safely.');
      }
      const nextRunId = Number(execData.runId);
      setRunId(nextRunId);
      setReport(execData.report as ExecuteReport);

      setStep('verifying');
      const verifyRes = await authFetch('/api/migrate/verify', {
        method: 'POST',
        body: JSON.stringify({
          runId: nextRunId,
          expectedCounts: selectedSummary.byBucket,
          expectedInvoiceTotal: selectedSummary.invoiceSum,
          expectedPaymentTotal: selectedSummary.paymentSum,
          expectedInventoryQty: selectedSummary.qtySum,
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        throw new Error(verifyData.error || 'Migration ran, but verification could not complete.');
      }
      setVerification(verifyData.verification as VerificationResult);
      setStep('report');
      if (verifyData.verification?.allPassed) {
        onMigrated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Migration failed. Original browser data was untouched.');
      setStep(report ? 'report' : 'preview');
    }
  };

  const handleRetryVerify = async () => {
    if (!runId) return;
    setError(null);
    setStep('verifying');
    try {
      const verifyRes = await authFetch('/api/migrate/verify', {
        method: 'POST',
        body: JSON.stringify({
          runId,
          expectedCounts: selectedSummary.byBucket,
          expectedInvoiceTotal: selectedSummary.invoiceSum,
          expectedPaymentTotal: selectedSummary.paymentSum,
          expectedInventoryQty: selectedSummary.qtySum,
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) throw new Error(verifyData.error || 'Verification failed.');
      setVerification(verifyData.verification as VerificationResult);
      setStep('report');
      if (verifyData.verification?.allPassed) onMigrated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
      setStep('report');
    }
  };

  const handleConfirmCleanup = async () => {
    if (!scan || !runId || !verification?.allPassed) return;
    setCleanupBusy(true);
    setError(null);
    try {
      const res = await authFetch('/api/migrate/mark-cleanup', {
        method: 'POST',
        body: JSON.stringify({ runId }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Could not confirm cleanup with server.');
      }
      // Remove ONLY legacy migrated keys — NEVER touch offline queue, device key, theme, or auth
      for (const key of scan.legacyKeys) {
        localStorage.removeItem(key);
      }
      setCleanupDone(true);
      setConfirmCleanupOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cleanup failed. Local backup kept intact.');
    } finally {
      setCleanupBusy(false);
    }
  };

  const allNeedsReviewSelected = useMemo(() => {
    if (!scan || scan.totals.needsReview === 0) return false;
    for (const b of ENTITY_ORDER) {
      for (const r of scan.records[b]) {
        if (r.classification === 'needs_review' && !selectedKeys.has(`${b}:${r.sourceKey}`)) {
          return false;
        }
      }
    }
    return true;
  }, [scan, selectedKeys]);

  const badgeClass = (cls: ClassifiedRecord['classification']) => {
    if (cls === 'eligible') return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
    if (cls === 'demo_excluded') return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';
    return 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300';
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-3 sm:p-4 animate-sb-fade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && step !== 'importing' && step !== 'verifying') onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden animate-sb-modal">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-500/15 flex items-center justify-center">
              <Database className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <h2 className="font-headline text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                Safe Browser Data Migration to PostgreSQL
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Read-only preview · Original browser data preserved until verified
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={step === 'importing' || step === 'verifying'}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 flex items-start gap-2">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">{error}</div>
            </div>
          )}

          {step === 'scanning' && (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-blue-400" />
              <p className="font-medium text-slate-700 dark:text-slate-300">
                Inspecting localStorage &amp; IndexedDB safely…
              </p>
              <p className="text-[11px] text-slate-400">
                Checking PostgreSQL for existing records to prevent duplicates or overwrites.
              </p>
            </div>
          )}

          {step === 'importing' && (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-blue-400" />
              <p className="font-medium text-slate-700 dark:text-slate-300">
                Migrating {selectedSummary.count} record(s) in a PostgreSQL transaction…
              </p>
              <p className="text-[11px] text-slate-400">
                Preserving IDs, GST details, relationships, and generating permanent QR codes.
              </p>
            </div>
          )}

          {step === 'verifying' && (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500">
              <ShieldCheck className="w-6 h-6 text-emerald-600 dark:text-emerald-400 animate-pulse" />
              <p className="font-medium text-slate-700 dark:text-slate-300">
                Verifying PostgreSQL counts, invoice totals, payments &amp; inventory…
              </p>
              <p className="text-[11px] text-slate-400">
                Migration will only be marked complete after verification succeeds.
              </p>
            </div>
          )}

          {step === 'preview' && scan && (
            <>
              {/* Previous verified status */}
              {statusInfo?.hasVerifiedMigration && statusInfo.latestRun && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Previous migration verified on{' '}
                    {new Date(statusInfo.latestRun.verifiedAt || statusInfo.latestRun.createdAt).toLocaleString()} (
                    {statusInfo.totalMappedRecords} tracked record links in PostgreSQL). Re-running is safe and skips already migrated records.
                  </span>
                </div>
              )}

              {/* Storage sources inspected */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                    <HardDrive className="w-3.5 h-3.5" />
                    Browser Storage Inspected (Read-Only)
                  </div>
                  <button
                    type="button"
                    onClick={() => void runScanAndPreview()}
                    className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" /> Re-scan
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {scan.sources.map((src, i) => (
                    <div
                      key={`${src.storageType}-${src.name}-${i}`}
                      title={src.note}
                      className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300"
                    >
                      <span className="font-mono text-[10px] text-slate-400 mr-1">{src.storageType}:</span>
                      <span className="font-medium">{src.name}</span>
                      <span className="ml-1.5 text-slate-400">
                        {src.status === 'unsupported'
                          ? 'unavailable'
                          : src.status === 'ignored_runtime'
                            ? `${src.recordCount} live (kept)`
                            : `${src.recordCount} found`}
                      </span>
                    </div>
                  ))}
                  {scan.sources.length === 0 && (
                    <span className="text-[11px] text-slate-500">No SmartBill legacy storage keys detected.</span>
                  )}
                </div>
              </div>

              {/* No records case */}
              {scan.totals.detected === 0 ? (
                <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 text-center space-y-2">
                  <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
                  <p className="font-medium text-slate-800 dark:text-slate-200">
                    No legacy browser records need migration on this device.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    SmartBill is reading and saving directly to PostgreSQL across all authorized devices.
                  </p>
                </div>
              ) : (
                <>
                  {/* Summary metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500">Detected</div>
                      <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                        {scan.totals.detected}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-500/10">
                      <div className="text-[11px] text-emerald-700 dark:text-emerald-300">Eligible</div>
                      <div className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                        {scan.totals.eligible}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60">
                      <div className="text-[11px] text-slate-500">Demo Excluded</div>
                      <div className="text-lg font-bold tabular-nums text-slate-700 dark:text-slate-300">
                        {scan.totals.demoExcluded}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/50 dark:bg-blue-500/10">
                      <div className="text-[11px] text-blue-700 dark:text-blue-300">In PG Already</div>
                      <div className="text-lg font-bold tabular-nums text-blue-700 dark:text-blue-300">
                        {preview ? preview.totals.duplicates + preview.totals.conflicts : '—'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/50 dark:bg-amber-500/10 col-span-2 sm:col-span-1">
                      <div className="text-[11px] text-amber-800 dark:text-amber-300">Needs Review</div>
                      <div className="text-lg font-bold tabular-nums text-amber-800 dark:text-amber-300">
                        {scan.totals.needsReview}
                      </div>
                    </div>
                  </div>

                  {/* Safety note about metadata-only classification */}
                  {scan.totals.needsReview > 0 && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-start gap-2 flex-1 min-w-[220px]">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          <strong>{scan.totals.needsReview} record(s)</strong> lack explicit demo/user provenance metadata.
                          Nothing is dropped automatically by name or amount—review each category below and choose what to import.
                        </span>
                      </div>
                      <label className="inline-flex items-center gap-1.5 font-semibold cursor-pointer whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={allNeedsReviewSelected}
                          onChange={(e) => selectAllNeedsReview(e.target.checked)}
                          className="rounded border-amber-400 text-blue-600"
                        />
                        Include all needs-review
                      </label>
                    </div>
                  )}

                  {/* Per-entity expandable review list */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                    {ENTITY_ORDER.filter((b) => scan.records[b].length > 0).map((bucket) => {
                      const rows = scan.records[bucket];
                      const isExpanded = expandedBucket === bucket;
                      const selCount = selectedSummary.byBucket[bucket] ?? 0;
                      const pv = preview?.byEntity[bucket];
                      return (
                        <div key={bucket}>
                          <button
                            type="button"
                            onClick={() => setExpandedBucket(isExpanded ? null : bucket)}
                            className="w-full px-3.5 py-2.5 flex items-center justify-between bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition cursor-pointer text-left"
                          >
                            <div className="flex items-center gap-2">
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                              )}
                              <span className="font-semibold text-slate-800 dark:text-slate-100">
                                {ENTITY_LABELS[bucket]}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                {rows.length} detected
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-[11px] tabular-nums">
                              {pv && pv.duplicates + pv.conflicts > 0 && (
                                <span className="text-blue-600 dark:text-blue-400">
                                  {pv.duplicates + pv.conflicts} existing kept
                                </span>
                              )}
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {selCount} selected
                              </span>
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="bg-slate-50/70 dark:bg-slate-950/50 border-t border-slate-100 dark:border-slate-800 max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                              {rows.map((rec) => {
                                const keyId = `${bucket}:${rec.sourceKey}`;
                                const checked = selectedKeys.has(keyId);
                                const dupReason = preview?.duplicateKeys[keyId];
                                return (
                                  <label
                                    key={keyId}
                                    className="flex items-start gap-2.5 px-4 py-2 hover:bg-white dark:hover:bg-slate-900/60 cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleRecord(bucket, rec.sourceKey)}
                                      className="mt-1 rounded border-slate-300 text-blue-600"
                                    />
                                    <div className="flex-1 min-w-0">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                                          {rec.label}
                                        </span>
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${badgeClass(
                                            rec.classification
                                          )}`}
                                        >
                                          {rec.classification === 'eligible'
                                            ? 'Eligible'
                                            : rec.classification === 'demo_excluded'
                                              ? 'Demo Flag'
                                              : 'Needs Review'}
                                        </span>
                                        {dupReason && (
                                          <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300 text-[10px] font-medium">
                                            Exists in PG
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-slate-500 truncate">{rec.subtitle}</div>
                                      <div className="text-[10px] text-slate-400">
                                        {dupReason || rec.reason}
                                      </div>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}

          {step === 'report' && report && (
            <div className="space-y-4">
              {verification?.allPassed ? (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200 flex items-start gap-2.5">
                  <ShieldCheck className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">Migration Verified &amp; Completed</div>
                    <p className="text-[11px] opacity-90">
                      PostgreSQL is now the primary source of truth across all authorized devices. Original browser
                      data is kept intact as a temporary recovery backup.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <div className="font-semibold">Verification Needs Attention</div>
                    <p className="text-[11px] opacity-90">
                      Migration is not yet marked complete. Original browser data has been preserved untouched. Review checks below or retry verification.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRetryVerify()}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-600 text-white font-medium text-[11px] cursor-pointer"
                  >
                    Retry Verify
                  </button>
                </div>
              )}

              {/* Verification Checklist */}
              {verification && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-900 font-semibold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-800">
                    Verification Checklist (Source vs. PostgreSQL)
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {verification.checks.map((chk, idx) => (
                      <div key={idx} className="px-3.5 py-2.5 flex items-start gap-2.5">
                        {chk.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-slate-800 dark:text-slate-100">{chk.name}</div>
                          <div className="text-[11px] text-slate-500">
                            Expected: <strong>{chk.expected}</strong> · Actual: <strong>{chk.actual}</strong>
                          </div>
                          {chk.note && <div className="text-[10px] text-slate-400">{chk.note}</div>}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Import report grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                {ENTITY_ORDER.map((b) => {
                  const st = report[b];
                  if (!st || st.imported + st.linkedExisting + st.skippedConflict + st.failed === 0) return null;
                  return (
                    <div
                      key={b}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-0.5"
                    >
                      <div className="font-semibold text-slate-700 dark:text-slate-200">{ENTITY_LABELS[b]}</div>
                      <div className="text-emerald-600 dark:text-emerald-400">{st.imported} imported</div>
                      {st.linkedExisting > 0 && (
                        <div className="text-slate-500">{st.linkedExisting} already migrated</div>
                      )}
                      {st.skippedConflict > 0 && (
                        <div className="text-blue-600 dark:text-blue-400">{st.skippedConflict} existing kept</div>
                      )}
                      {st.failed > 0 && <div className="text-red-600 dark:text-red-400">{st.failed} failed</div>}
                    </div>
                  );
                })}
              </div>

              {report.qrCodesCreated > 0 && (
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Generated <strong>{report.qrCodesCreated}</strong> permanent product QR code(s) for newly migrated products.
                </div>
              )}

              {report.errors.length > 0 && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 text-red-700 dark:text-red-300 space-y-1">
                  <div className="font-semibold">Warnings / Skipped Rows ({report.errors.length})</div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                    {report.errors.slice(0, 10).map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                </div>
              )}

              {cleanupDone && (
                <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px]">
                  Legacy browser backup keys were removed after your confirmation. Active offline queue and device identity were preserved.
                </div>
              )}

              {confirmCleanupOpen && !cleanupDone && (
                <div className="p-3.5 rounded-xl border border-red-300 dark:border-red-500/40 bg-red-50/70 dark:bg-red-500/10 space-y-2.5">
                  <p className="text-[11px] text-red-800 dark:text-red-200 font-medium">
                    Confirm permanent removal of legacy browser backup keys from this device? Only migrated legacy
                    keys will be removed—your PostgreSQL records remain safe across all devices.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmCleanupOpen(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs cursor-pointer"
                    >
                      Keep Backup
                    </button>
                    <button
                      type="button"
                      disabled={cleanupBusy}
                      onClick={() => void handleConfirmCleanup()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {cleanupBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                      Yes, Remove Legacy Backup
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {step === 'preview' && scan && (
            <>
              <button
                type="button"
                disabled={scan.totals.detected === 0}
                onClick={handleDownloadBackup}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 disabled:opacity-45 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {backupDownloaded ? 'Backup Downloaded' : 'Download Backup JSON'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedSummary.count === 0}
                  onClick={() => void executeAndVerify()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:opacity-95 disabled:opacity-45 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  Migrate &amp; Verify ({selectedSummary.count})
                </button>
              </div>
            </>
          )}

          {step === 'report' && (
            <>
              <div>
                {verification?.allPassed && !cleanupDone && scan && scan.legacyKeys.length > 0 && !confirmCleanupOpen && (
                  <button
                    type="button"
                    onClick={() => setConfirmCleanupOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 dark:border-red-500/40 text-red-600 dark:text-red-400 text-xs font-medium hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove Local Backup…
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {!verification?.allPassed && (
                  <button
                    type="button"
                    onClick={() => void runScanAndPreview()}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Back to Preview
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                >
                  {verification?.allPassed ? 'Done (Keep Backup)' : 'Close'}
                </button>
              </div>
            </>
          )}

          {(step === 'scanning' || step === 'importing' || step === 'verifying') && (
            <div className="text-[11px] text-slate-400 ml-auto">Please keep this window open…</div>
          )}
        </div>
      </div>
    </div>
  );
}
