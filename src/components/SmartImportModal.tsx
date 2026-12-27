import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertCircle, CheckCircle2, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import { Download } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { Product } from '../types';
import { getIndustryExcelSchema } from '../config/industrySchemas';
import { downloadInventoryTemplate } from '../utils/excel';

interface SuggestedMapping {
  header: string;
  suggestedField: string;
  isCustomField: boolean;
  confidence: number;
  samples: string[];
}

interface AnalyzeResponse {
  detectedIndustry: string;
  detectedIndustryLabel: string;
  confidence: 'high' | 'medium' | 'low';
  suggestedMappings: SuggestedMapping[];
  detectedCategories: string[];
  unknownColumns: string[];
  availableFields: Array<{ field: string; label: string }>;
}

const formatPreviewPid = (seq: number) => `PID-${String(Math.max(1, seq)).padStart(6, '0')}`;

export function SmartImportModal({
  branchId,
  businessType,
  inventoryEnabled = false,
  existingProducts = [],
  nextProductSeq: initialNextSeq = 1,
  onClose,
  onImported,
}: {
  branchId: number;
  businessType?: string;
  inventoryEnabled?: boolean;
  existingProducts?: Product[];
  nextProductSeq?: number;
  onClose: () => void;
  onImported: () => void;
}) {
  const schema = getIndustryExcelSchema(businessType);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [updateExisting, setUpdateExisting] = useState(true);
  const [nextSeq, setNextSeq] = useState<number>(Math.max(1, initialNextSeq));
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    imported: number;
    updated: number;
    skipped: number;
    qrGenerated?: number;
    qrPreserved?: number;
    generatedPids?: string[];
    createdCustomFields: string[];
    errors: string[];
  } | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheetName = wb.SheetNames[0];
      if (!sheetName) {
        setError('No worksheet found in this file.');
        return;
      }
      const parsedRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: '' });
      if (parsedRows.length === 0) {
        setError('The spreadsheet is empty.');
        return;
      }
      const headers = Array.from(
        new Set(parsedRows.slice(0, 20).flatMap((r) => Object.keys(r)))
      ).filter((h) => h && !h.startsWith('__EMPTY'));
      if (headers.length === 0) {
        setError('Could not detect any column headers.');
        return;
      }

      setFileName(file.name);
      setRows(parsedRows.slice(0, 5000));

      const [res, pidRes] = await Promise.all([
        authFetch('/api/industry/import/analyze', {
          method: 'POST',
          body: JSON.stringify({ headers, sampleRows: parsedRows.slice(0, 5) }),
        }),
        authFetch('/api/products/next-pid').catch(() => null),
      ]);
      if (pidRes && pidRes.ok) {
        const pidJson = await pidRes.json().catch(() => null);
        if (pidJson?.nextProductSeq) setNextSeq(Number(pidJson.nextProductSeq));
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || 'Could not analyze spreadsheet headers.');
        return;
      }
      setAnalysis(json);
      const initMap: Record<string, string> = {};
      for (const m of json.suggestedMappings as SuggestedMapping[]) {
        initMap[m.header] = m.suggestedField;
      }
      setMapping(initMap);
    } catch {
      setError('Failed to read Excel/CSV file.');
    } finally {
      setBusy(false);
    }
  };

  const previewRows = useMemo(() => {
    if (!analysis || rows.length === 0) return [];
    const byPid = new Map<string, string>();
    const bySku = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const p of existingProducts) {
      if (p.productCode) byPid.set(p.productCode.toUpperCase(), p.productCode);
      if (p.sku) bySku.set(p.sku.toUpperCase(), p.productCode);
      byName.set(p.name.trim().toLowerCase(), p.productCode);
    }
    const headerByField = new Map<string, string>();
    for (const [h, f] of Object.entries(mapping)) {
      if (f && f !== 'ignore' && !f.startsWith('custom:') && !headerByField.has(f)) {
        headerByField.set(f, h);
      }
    }
    const getVal = (r: Record<string, unknown>, field: string) => {
      const h = headerByField.get(field);
      return h && r[h] !== undefined && r[h] !== null ? String(r[h]).trim() : '';
    };
    let seq = nextSeq;
    return rows.slice(0, 12).map((r) => {
      const name = getVal(r, 'name');
      const reqPid = getVal(r, 'productCode').toUpperCase();
      const sku = getVal(r, 'sku').toUpperCase();
      const category = getVal(r, 'category') || 'General';
      const price = getVal(r, 'price') || getVal(r, 'mrp') || '—';
      const stock = getVal(r, 'stock') || '0';
      const existingPid =
        (reqPid ? byPid.get(reqPid) : undefined) ??
        (sku ? bySku.get(sku) : undefined) ??
        (name ? byName.get(name.toLowerCase()) : undefined);
      const isMatch = Boolean(existingPid);
      const pid = existingPid ?? (name ? formatPreviewPid(seq++) : '—');
      return { pid, name, sku, category, price, stock, isMatch };
    });
  }, [analysis, rows, mapping, existingProducts, nextSeq]);

  const handleCommit = async () => {
    if (!analysis || rows.length === 0) return;
    setError(null);
    setCommitting(true);
    try {
      const res = await authFetch('/api/industry/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          templateName: fileName || 'Smart Import',
          detectedIndustry: analysis.detectedIndustry,
          mapping,
          rows,
          updateExisting,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json?.error || 'Import failed.');
        return;
      }
      setResult(json);
      onImported();
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white leading-tight">
                Smart Excel / CSV Import Analyzer
              </h2>
              <p className="text-[11px] text-slate-500">
                Detects columns, industry template &amp; custom attributes before importing. Missing values are never invented.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {error && (
            <div className="flex items-start gap-2 text-xs px-3 py-2 rounded-lg bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {!analysis && !result && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs">
                <span className="text-slate-600 dark:text-slate-300">
                  Configured template: <strong className="text-slate-900 dark:text-white">{schema.templateLabel}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => downloadInventoryTemplate({ businessType, inventoryEnabled })}
                  className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Template
                </button>
              </div>
              <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl py-10 px-4 text-center cursor-pointer hover:border-blue-400 transition-colors">
                {busy ? (
                  <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                ) : (
                  <Upload className="w-7 h-7 text-slate-400" />
                )}
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {busy ? 'Analyzing columns & sample values...' : 'Select Excel (.xlsx, .xls) or CSV file'}
                </div>
                <div className="text-[11px] text-slate-500">
                  Up to 5,000 rows per import · Unique PIDs are auto-generated · SKU is optional
                </div>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => void handleFile(e.target.files?.[0])}
                />
              </label>
            </div>
          )}

          {analysis && !result && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-blue-50/70 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 text-xs">
                <div>
                  <span className="font-semibold text-blue-800 dark:text-blue-200">
                    Detected Template: {analysis.detectedIndustryLabel}
                  </span>
                  <span className="ml-2 text-blue-600 dark:text-blue-400">
                    ({analysis.confidence} confidence · {rows.length} rows in {fileName})
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={updateExisting}
                    onChange={(e) => setUpdateExisting(e.target.checked)}
                  />
                  Update matching PIDs / SKUs / names
                </label>
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-[#0B1120] text-[11px] text-slate-500 uppercase">
                    <tr>
                      <th className="px-3 py-2">Spreadsheet Column</th>
                      <th className="px-3 py-2">Sample Values</th>
                      <th className="px-3 py-2">Map To SmartBill Field</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {analysis.suggestedMappings.map((m) => (
                      <tr key={m.header}>
                        <td className="px-3 py-2 font-medium text-slate-800 dark:text-slate-200">
                          {m.header}
                          {m.isCustomField && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300">
                              Custom
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-500 max-w-[200px] truncate">
                          {m.samples.join(', ') || '—'}
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={mapping[m.header] ?? 'ignore'}
                            onChange={(e) =>
                              setMapping((prev) => ({ ...prev, [m.header]: e.target.value }))
                            }
                            className="w-full h-7 px-2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
                          >
                            <option value="ignore">Skip column</option>
                            <option value={`custom:${m.header.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`}>
                              Create custom field: {m.header}
                            </option>
                            {analysis.availableFields.map((f) => (
                              <option key={f.field} value={f.field}>
                                {f.label}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {previewRows.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  <div className="px-3 py-1.5 bg-slate-50 dark:bg-[#0B1120] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      Generated PID Preview (first {previewRows.length} of {rows.length} rows)
                    </span>
                    <span>PIDs are assigned permanently on import</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50/60 dark:bg-[#0B1120]/60 text-slate-500">
                        <tr>
                          <th className="px-3 py-1.5">PID</th>
                          <th className="px-3 py-1.5">Product Name</th>
                          <th className="px-3 py-1.5">SKU (Opt.)</th>
                          <th className="px-3 py-1.5">Category</th>
                          <th className="px-3 py-1.5 text-right">Price</th>
                          <th className="px-3 py-1.5 text-right">Stock</th>
                          <th className="px-3 py-1.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {previewRows.map((p, i) => (
                          <tr key={`${p.pid}-${i}`}>
                            <td className="px-3 py-1 font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">{p.pid}</td>
                            <td className="px-3 py-1 truncate max-w-[180px]">{p.name || '—'}</td>
                            <td className="px-3 py-1 font-mono text-slate-500">{p.sku || '—'}</td>
                            <td className="px-3 py-1 text-slate-500">{p.category}</td>
                            <td className="px-3 py-1 text-right font-mono">{p.price}</td>
                            <td className="px-3 py-1 text-right font-mono">{p.stock}</td>
                            <td className="px-3 py-1 whitespace-nowrap">
                              {p.isMatch ? (
                                <span className="text-amber-600 font-medium">{updateExisting ? 'Update' : 'Skip'}</span>
                              ) : (
                                <span className="text-emerald-600 font-medium">New PID</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {result && (
            <div className="space-y-3 py-2">
              <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 text-sm font-semibold">
                <CheckCircle2 className="w-5 h-5" /> Import completed
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-lg font-bold text-slate-900 dark:text-white">{result.imported}</div>
                  <div className="text-[11px] text-slate-500">Created</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-lg font-bold text-blue-600 dark:text-blue-400">{result.updated}</div>
                  <div className="text-[11px] text-slate-500">Updated</div>
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="text-lg font-bold text-amber-600 dark:text-amber-400">{result.skipped}</div>
                  <div className="text-[11px] text-slate-500">Skipped</div>
                </div>
              </div>
              {(typeof result.qrGenerated === 'number' || typeof result.qrPreserved === 'number') && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  QR Codes: <strong>{result.qrGenerated ?? 0}</strong> generated · <strong>{result.qrPreserved ?? 0}</strong> preserved
                  {result.generatedPids && result.generatedPids.length > 0 && (
                    <span className="ml-2 font-mono text-[11px] text-blue-600 dark:text-blue-400">
                      ({result.generatedPids[0]}
                      {result.generatedPids.length > 1 ? ` …` : ''})
                    </span>
                  )}
                </p>
              )}
              {result.createdCustomFields.length > 0 && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Created custom fields: {result.createdCustomFields.join(', ')}
                </p>
              )}
              {result.errors.length > 0 && (
                <div className="max-h-32 overflow-y-auto rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 p-2.5 text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                  {result.errors.map((e, i) => (
                    <div key={i}>{e}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800">
          {analysis && !result && (
            <>
              <button
                type="button"
                onClick={() => {
                  setAnalysis(null);
                  setRows([]);
                  setFileName('');
                }}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Choose another file
              </button>
              <button
                type="button"
                disabled={committing}
                onClick={() => void handleCommit()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {committing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Import {rows.length} Rows
              </button>
            </>
          )}
          {(!analysis || result) && (
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
            >
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
