import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileText,
  Loader2,
  MessageCircle,
  MinusCircle,
  Plug,
  PowerOff,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  STORE_WHATSAPP_DISPLAY,
  STORE_WHATSAPP_NUMBER,
  buildNativeWhatsAppUrl,
} from '../config/whatsapp';
import { authFetch } from '../lib/firebase';
import type {
  IntegrationConnectionStatus,
  IntegrationOverviewItem,
  MessagingIntegrationStatus,
  SharePermissions,
} from '../types';
import { PageHeader } from './ui/Primitives';

interface IntegrationsViewProps {
  userRole: string;
}

const STATUS_META: Record<
  IntegrationConnectionStatus,
  { label: string; cls: string; Icon: typeof CheckCircle2 }
> = {
  connected: {
    label: 'Connected',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    Icon: CheckCircle2,
  },
  not_configured: {
    label: 'Not Configured',
    cls: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    Icon: MinusCircle,
  },
  disabled: {
    label: 'Disabled',
    cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    Icon: PowerOff,
  },
};

const CATEGORIES: Array<IntegrationOverviewItem['category']> = [
  'Core (Free / Local)',
  'Optional Messaging API',
  'Optional Payment Gateway',
];

function getItemIcon(id: string) {
  if (id.includes('whatsapp')) return MessageCircle;
  if (id === 'local-pdf') return FileText;
  if (id === 'manual-payments') return Wallet;
  if (id === 'razorpay') return CreditCard;
  return Plug;
}

export function IntegrationsView({ userRole }: IntegrationsViewProps) {
  const isOwner = userRole === 'Owner';
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<IntegrationOverviewItem[]>([]);
  const [integrations, setIntegrations] = useState<MessagingIntegrationStatus[]>([]);
  const [freeLocalMode, setFreeLocalMode] = useState(true);
  const [togglingChannel, setTogglingChannel] = useState<string | null>(null);
  const [sharePerms, setSharePerms] = useState<SharePermissions>({
    whoCanShare: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanSendPdf: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanEditMessage: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanEditPhone: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanUseAutomated: ['Owner', 'Store Manager'],
  });
  const [permsSaving, setPermsSaving] = useState(false);
  const [permsSaved, setPermsSaved] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/sharing/config');
      if (!res.ok) return;
      const json = await res.json();
      setFreeLocalMode(json.freeLocalMode !== false);
      if (Array.isArray(json.overview)) setOverview(json.overview);
      if (Array.isArray(json.integrations)) setIntegrations(json.integrations);
      if (json.permissions) setSharePerms(json.permissions);
    } catch {
      // Fail quietly — free/local mode always functions
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleToggleChannel = async (item: IntegrationOverviewItem) => {
    if (!isOwner || !item.channel) return;
    const integ = integrations.find((i) => i.channel === item.channel);
    if (!integ || !integ.configuredInServer) return;
    const nextEnabled = !integ.enabled;
    setTogglingChannel(item.id);
    try {
      const res = await authFetch(`/api/sharing/integrations/${item.channel}`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: nextEnabled,
          provider: integ.provider,
          configJson: integ.configJson ?? {},
        }),
      });
      if (res.ok) {
        await loadConfig();
      }
    } finally {
      setTogglingChannel(null);
    }
  };

  const togglePermRole = (key: keyof SharePermissions, role: string) => {
    setSharePerms((prev) => {
      const curr = prev[key] ?? [];
      const next = curr.includes(role) ? curr.filter((r) => r !== role) : [...curr, role];
      return { ...prev, [key]: next };
    });
  };

  const handleSavePermissions = async () => {
    setPermsSaving(true);
    try {
      const res = await authFetch('/api/sharing/permissions', {
        method: 'PUT',
        body: JSON.stringify(sharePerms),
      });
      if (res.ok) {
        setPermsSaved(true);
        setTimeout(() => setPermsSaved(false), 2500);
      }
    } finally {
      setPermsSaving(false);
    }
  };

  const counts = {
    connected: overview.filter((i) => i.status === 'connected').length,
    not_configured: overview.filter((i) => i.status === 'not_configured').length,
    disabled: overview.filter((i) => i.status === 'disabled').length,
  };

  return (
    <div className="flex flex-col gap-3.5 max-w-5xl">
      {/* Header */}
      <PageHeader
        title="Integrations"
        subtitle="Built-in free/local capabilities and optional third-party messaging or payment services."
        actions={
          <button
            type="button"
            onClick={() => void loadConfig()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      {/* Free / Local Mode Banner */}
      <div className="bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/30 rounded-lg px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              {freeLocalMode ? 'Free / Local Mode Active' : 'Hybrid Mode Active'}
            </div>
            <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 leading-snug">
              Local PDF invoices, manual payments (Cash, UPI, Card, Online, Bank, Udhaar), and native WhatsApp share via{' '}
              <span className="font-mono font-semibold">{STORE_WHATSAPP_DISPLAY}</span>.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0 text-[11px] font-semibold tabular-nums whitespace-nowrap">
          <span className="text-emerald-700 dark:text-emerald-300">{counts.connected} Connected</span>
          <span className="text-slate-300 dark:text-slate-700">·</span>
          <span className="text-slate-600 dark:text-slate-300">{counts.not_configured} Not Configured</span>
          {counts.disabled > 0 && (
            <>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <span className="text-amber-700 dark:text-amber-300">{counts.disabled} Disabled</span>
            </>
          )}
        </div>
      </div>

      {loading && overview.length === 0 ? (
        <div className="p-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          Checking integration statuses...
        </div>
      ) : (
        <div className="space-y-4">
          {CATEGORIES.map((category) => {
            const items = overview.filter((i) => i.category === category);
            if (items.length === 0) return null;
            return (
              <section key={category} className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-headline text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    {category}
                  </h2>
                  {category !== 'Core (Free / Local)' && (
                    <span className="text-[11px] text-slate-400">
                      Optional — disabled gracefully when unconfigured
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {items.map((item) => {
                    const Icon = getItemIcon(item.id);
                    const st = STATUS_META[item.status] ?? STATUS_META.not_configured;
                    const StatusIcon = st.Icon;
                    const matchingInteg = item.channel
                      ? integrations.find((i) => i.channel === item.channel)
                      : undefined;
                    const canToggle =
                      isOwner && Boolean(item.canToggle && matchingInteg?.configuredInServer);

                    return (
                      <div
                        key={item.id}
                        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                item.status === 'connected'
                                  ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400'
                                  : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {item.name}
                              </h3>
                              <p className="text-[11px] font-mono text-slate-400">
                                {item.provider}
                                {item.whatsappNumber ? ` · ${item.whatsappNumber}` : ''}
                              </p>
                            </div>
                          </div>

                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold shrink-0 whitespace-nowrap ${st.cls}`}
                          >
                            <StatusIcon className="w-3 h-3" />
                            {st.label}
                          </span>
                        </div>

                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed flex-1">
                          {item.description}
                        </p>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                          {item.id === 'whatsapp-native' ? (
                            <a
                              href={buildNativeWhatsAppUrl(
                                `SmartBill WhatsApp check (${STORE_WHATSAPP_NUMBER}) — native share link active.`
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Open WhatsApp ({STORE_WHATSAPP_DISPLAY})
                            </a>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {item.optional
                                ? item.status === 'not_configured'
                                  ? 'No action required — optional'
                                  : item.status === 'disabled'
                                  ? 'Turned off by owner'
                                  : 'Active on server'
                                : 'Built-in & always ready'}
                            </span>
                          )}

                          {canToggle && (
                            <button
                              type="button"
                              disabled={togglingChannel === item.id}
                              onClick={() => void handleToggleChannel(item)}
                              className="h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                            >
                              {matchingInteg?.enabled ? 'Disable' : 'Enable'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Owner Role-Based Invoice Share Permissions */}
      {isOwner && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 text-xs">
          <div>
            <h2 className="font-headline font-semibold text-sm text-slate-900 dark:text-white">
              Role-Based Invoice Share Permissions
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Control which staff roles can share invoices, download/send PDFs, or edit message text.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500">
                  <th className="py-1.5 pr-3 font-medium">Permission</th>
                  {['Owner', 'Store Manager', 'Cashier', 'Accountant', 'Inventory Clerk'].map((r) => (
                    <th key={r} className="py-1.5 px-2 text-center font-medium whitespace-nowrap">
                      {r}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(
                  [
                    ['whoCanShare', 'Share Invoices'],
                    ['whoCanSendPdf', 'Download / Share PDF'],
                    ['whoCanEditMessage', 'Edit Message Text'],
                    ['whoCanEditPhone', 'Edit Non-WhatsApp Recipient'],
                    ['whoCanUseAutomated', 'Use Optional Server API'],
                  ] as Array<[keyof SharePermissions, string]>
                ).map(([key, label]) => (
                  <tr key={key}>
                    <td className="py-1.5 pr-3 font-medium text-slate-700 dark:text-slate-300">{label}</td>
                    {['Owner', 'Store Manager', 'Cashier', 'Accountant', 'Inventory Clerk'].map((r) => (
                      <td key={r} className="py-1.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={sharePerms[key]?.includes(r) ?? false}
                          onChange={() => togglePermRole(key, r)}
                          disabled={r === 'Owner' && key === 'whoCanShare'}
                          className="rounded border-slate-300 text-blue-600"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-end gap-3">
            {permsSaved && (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">Permissions saved</span>
            )}
            <button
              type="button"
              disabled={permsSaving}
              onClick={() => void handleSavePermissions()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {permsSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Permissions
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
