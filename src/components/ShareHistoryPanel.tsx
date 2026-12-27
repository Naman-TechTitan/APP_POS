import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, RotateCcw, Share2 } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { InvoiceShareLog } from '../types';
import { formatDateTime } from '../utils/format';
import { EmptyState } from './ui/Primitives';

interface ShareHistoryPanelProps {
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

const STATUS_STYLES: Record<string, { label: string; cls: string }> = {
  sent_api_confirmed: {
    label: 'API Confirmed',
    cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  share_sheet_opened: {
    label: 'Share Sheet Opened',
    cls: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400',
  },
  prepared: {
    label: 'Prepared',
    cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  },
  failed: {
    label: 'Failed',
    cls: 'bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-400',
  },
};

export function ShareHistoryPanel({ onToast }: ShareHistoryPanelProps) {
  const [logs, setLogs] = useState<InvoiceShareLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState<number | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/sharing/logs');
      if (res.ok) {
        const json = await res.json();
        setLogs(json.logs ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleRetry = async (logId: number) => {
    setRetryingId(logId);
    try {
      const res = await authFetch(`/api/sharing/logs/${logId}/retry`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Retry failed', json?.error || 'Could not retry automated send.');
      } else {
        onToast('success', 'Retry succeeded', 'Invoice delivered via configured API.');
      }
      await loadLogs();
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
          Invoice Sharing History ({logs.length})
        </div>
        <button
          type="button"
          onClick={() => void loadLogs()}
          disabled={loading}
          className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading share logs...
        </div>
      ) : logs.length === 0 ? (
        <EmptyState
          icon={Share2}
          title="No shared invoices yet"
          description="Every WhatsApp, Telegram, or SMS invoice share is recorded here with honest delivery status."
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="px-4 py-2.5 font-medium text-slate-500">Time</th>
                <th className="px-4 py-2.5 font-medium text-slate-500">Invoice #</th>
                <th className="px-4 py-2.5 font-medium text-slate-500">Customer</th>
                <th className="px-4 py-2.5 font-medium text-slate-500">Channel</th>
                <th className="px-4 py-2.5 font-medium text-slate-500">Format</th>
                <th className="px-4 py-2.5 font-medium text-slate-500">Recipient</th>
                <th className="px-4 py-2.5 font-medium text-slate-500">Status</th>
                <th className="px-4 py-2.5 font-medium text-slate-500 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {logs.map((log) => {
                const st = STATUS_STYLES[log.status] ?? {
                  label: log.status,
                  cls: 'bg-slate-100 text-slate-600',
                };
                return (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                      {formatDateTime(log.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-blue-600 dark:text-blue-400 whitespace-nowrap">
                      {log.invoiceNumber}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div>{log.customerName}</div>
                      <div className="text-[10px] text-slate-400">by {log.employeeName}</div>
                    </td>
                    <td className="px-4 py-2.5 uppercase font-medium whitespace-nowrap">{log.channel}</td>
                    <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                      {log.format.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap">
                      {log.recipient || '—'}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${st.cls}`}>
                        {st.label}
                      </span>
                      {log.errorDetails && (
                        <div className="text-[10px] text-red-500 max-w-[200px] truncate mt-0.5" title={log.errorDetails}>
                          {log.errorDetails}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {log.status === 'failed' && (
                        <button
                          type="button"
                          disabled={retryingId === log.id}
                          onClick={() => void handleRetry(log.id)}
                          className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer disabled:opacity-50"
                        >
                          {retryingId === log.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3 h-3" />
                          )}
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
