import { useEffect, useState } from 'react';
import {
  Bell,
  CheckCheck,
  Cpu,
  Database,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Share2,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  authFetch,
  getCurrentProviderIds,
  getFriendlyAuthError,
  linkEmailPasswordToCurrentUser,
  sendVerificationEmail,
} from '../lib/firebase';
import {
  AppNotification,
  AuditLog,
  Device,
  Employee,
  MessagingIntegrationStatus,
  NavSection,
  SharePermissions,
  StoreSettings,
} from '../types';
import { formatDateTime, formatINR, getInitials } from '../utils/format';
import { ConfirmDialog, EmptyState, PageHeader, StatusBadge } from './ui/Primitives';
import { IndustrySettingsPanel } from './IndustrySettingsPanel';
import { BusinessConfigSettingsCard } from './BusinessConfigSettingsCard';

export function EmployeesView({
  employees,
  userRole,
  onUpdateEmployee,
  onAddEmployee,
}: {
  employees: Employee[];
  userRole: string;
  onUpdateEmployee: (id: number, patch: { status?: string; inviteStatus?: string }) => Promise<void>;
  onAddEmployee: (emp: {
    name: string;
    email?: string;
    phone?: string;
    role: string;
    shift: string;
    salary: number;
  }) => Promise<void>;
}) {
  const [showAdd, setShowAdd] = useState(false);
  const [disableTarget, setDisableTarget] = useState<Employee | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    email: '',
    role: 'Cashier',
    phone: '',
    shift: 'Morning',
    salary: 0,
  });

  const canManage = ['Owner', 'Store Manager'].includes(userRole);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setError(null);
    setSaving(true);
    try {
      await onAddEmployee({
        name: form.name.trim(),
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        role: form.role,
        shift: form.shift,
        salary: Math.max(0, Number(form.salary) || 0),
      });
      setForm({ name: '', email: '', role: 'Cashier', phone: '', shift: 'Morning', salary: 0 });
      setShowAdd(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite staff.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Employees"
        subtitle="Invite staff by email — role permissions activate automatically upon sign-in."
        actions={
          canManage ? (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setShowAdd(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Invite Staff
            </button>
          ) : undefined
        }
      />

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
              <tr className="text-[11px]">
                <th className="px-3 py-2 font-medium text-slate-500 dark:text-slate-400">Employee</th>
                <th className="px-3 py-2 font-medium text-slate-500 dark:text-slate-400">Role &amp; Shift</th>
                <th className="px-3 py-2 font-medium text-slate-500 dark:text-slate-400">Access</th>
                <th className="px-3 py-2 font-medium text-slate-500 dark:text-slate-400">Duty</th>
                <th className="px-3 py-2 font-medium text-slate-500 dark:text-slate-400 text-right">Salary</th>
                {canManage && (
                  <th className="px-3 py-2 font-medium text-slate-500 dark:text-slate-400 text-right">Action</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {employees.map((emp) => {
                const nextStatus =
                  emp.status === 'On Duty' ? 'Off Duty' : emp.status === 'Off Duty' ? 'On Leave' : 'On Duty';
                return (
                  <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-[10px] flex items-center justify-center shrink-0">
                          {getInitials(emp.name)}
                        </div>
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {emp.name}{' '}
                            <span className="font-mono text-[10px] font-normal text-slate-400">
                              {emp.employeeCode}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">{emp.email || emp.phone || '—'}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {emp.role} · {emp.shift}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <StatusBadge status={emp.inviteStatus} />
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <StatusBadge status={emp.status} />
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                      {emp.role === 'Owner' ? 'Owner' : formatINR(emp.salary)}
                    </td>
                    {canManage && (
                      <td className="px-3 py-2 text-right whitespace-nowrap space-x-2.5">
                        <button
                          type="button"
                          onClick={() => void onUpdateEmployee(emp.id, { status: nextStatus })}
                          className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          Set {nextStatus}
                        </button>
                        {emp.role !== 'Owner' && emp.inviteStatus !== 'Disabled' && (
                          <button
                            type="button"
                            onClick={() => setDisableTarget(emp)}
                            className="font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                          >
                            Disable
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {showAdd && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAdd(false);
          }}
        >
          <form
            onSubmit={(e) => void handleAdd(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md p-4 space-y-3 text-xs animate-sb-modal"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-base font-semibold">Add / Invite Employee</h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {error && (
              <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400">
                {error}
              </div>
            )}
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Full Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                Login Email (optional)
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="cashier@yourstore.in"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Role</label>
                <select
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(['Store Manager', 'Cashier', 'Inventory Clerk', 'Accountant'] as const).map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Shift</label>
                <select
                  value={form.shift}
                  onChange={(e) => setForm({ ...form, shift: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(['Morning', 'Evening', 'Full Day'] as const).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Phone</label>
                <input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Salary (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={form.salary}
                  onChange={(e) => setForm({ ...form, salary: Number(e.target.value) })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Staff
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(disableTarget)}
        title="Disable employee access?"
        description={`${disableTarget?.name ?? ''} will no longer be able to sign into this business workspace.`}
        confirmLabel="Disable"
        destructive
        onCancel={() => setDisableTarget(null)}
        onConfirm={() => {
          if (disableTarget) {
            void onUpdateEmployee(disableTarget.id, { inviteStatus: 'Disabled' });
          }
          setDisableTarget(null);
        }}
      />
    </div>
  );
}

export function DevicesView({
  devices,
  connectedClients,
  onRefreshHeartbeat,
}: {
  devices: Device[];
  connectedClients: number;
  onRefreshHeartbeat: () => Promise<void>;
}) {
  const [refreshing, setRefreshing] = useState(false);

  const handleSync = async () => {
    setRefreshing(true);
    try {
      await onRefreshHeartbeat();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Devices
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {connectedClients} active real-time connection(s) synced across your business workspace.
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleSync()}
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium cursor-pointer self-start disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Sync This Device
        </button>
      </div>

      {devices.length === 0 ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl">
          <EmptyState
            icon={Cpu}
            title="No devices registered yet"
            description="Sync this terminal to register it under your multi-device workspace."
            actionLabel="Sync This Device"
            onAction={() => void handleSync()}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {devices.map((dev) => (
            <article
              key={dev.id}
              className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex items-start justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Cpu className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-semibold text-sm text-slate-900 dark:text-white">{dev.name}</h2>
                  <p className="text-xs text-slate-500">
                    {dev.type} {dev.ipAddress ? `· ` : ''}
                    {dev.ipAddress && <span className="font-mono">{dev.ipAddress}</span>}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Last synced: {formatDateTime(dev.lastSyncedAt)}
                  </p>
                </div>
              </div>
              <StatusBadge status={dev.status} />
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function NotificationsView({
  notifications,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
}: {
  notifications: AppNotification[];
  onMarkRead: (id: number) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onNavigate: (s: NavSection) => void;
}) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const visible = notifications.filter((n) => filter === 'all' || !n.read);

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Notifications"
        subtitle="Real-time alerts from low stock, invoices, purchases, and team sign-ins."
        actions={
          <>
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                  filter === 'all' ? 'bg-[#0F172A] dark:bg-blue-600 text-white' : 'text-slate-500'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setFilter('unread')}
                className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                  filter === 'unread' ? 'bg-[#0F172A] dark:bg-blue-600 text-white' : 'text-slate-500'
                }`}
              >
                Unread
              </button>
            </div>
            <button
              type="button"
              onClick={() => void onMarkAllRead()}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
          </>
        }
      />

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
        {visible.length === 0 ? (
          <EmptyState
            icon={Bell}
            title="All caught up"
            description="No unread alerts or system notifications right now."
          />
        ) : (
          visible.map((n) => (
            <div
              key={n.id}
              className={`px-3.5 py-2.5 flex items-start justify-between gap-3 ${n.read ? 'opacity-65' : ''}`}
            >
              <div className="flex items-start gap-2.5">
                <div
                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                    n.category === 'Stock'
                      ? 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400'
                      : n.category === 'Payment'
                      ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                      : 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white">{n.title}</h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{n.message}</p>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-1">
                    <span>{n.category}</span>
                    <span>·</span>
                    <span>{formatDateTime(n.createdAt)}</span>
                    {n.target && (
                      <>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => {
                            void onMarkRead(n.id);
                            onNavigate(n.target);
                          }}
                          className="text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer"
                        >
                          Open {n.target}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
              {!n.read && (
                <button
                  type="button"
                  onClick={() => void onMarkRead(n.id)}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                >
                  Mark read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SettingsView({
  settings,
  auditLogs,
  userRole,
  userEmail,
  emailVerified,
  businessCode,
  hasLegacyData,
  onSave,
  onOpenMigration,
  onNavigateIntegrations,
}: {
  settings: StoreSettings;
  auditLogs: AuditLog[];
  userRole: string;
  userEmail?: string;
  emailVerified?: boolean;
  businessCode?: string;
  hasLegacyData: boolean;
  onSave: (next: StoreSettings) => Promise<void>;
  onOpenMigration: () => void;
  onNavigateIntegrations?: () => void;
}) {
  const [draft, setDraft] = useState<StoreSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [providers, setProviders] = useState<string[]>(() => getCurrentProviderIds());
  const [linkPw, setLinkPw] = useState('');
  const [linkPwConfirm, setLinkPwConfirm] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkMsg, setLinkMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [integrations, setIntegrations] = useState<MessagingIntegrationStatus[]>([]);
  const [sharePerms, setSharePerms] = useState<SharePermissions>({
    whoCanShare: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanSendPdf: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanEditMessage: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanEditPhone: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
    whoCanUseAutomated: ['Owner', 'Store Manager'],
  });
  const [permsSaving, setPermsSaving] = useState(false);
  const [permsSaved, setPermsSaved] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    let active = true;
    const loadSharing = async () => {
      try {
        const res = await authFetch('/api/sharing/config');
        if (!res.ok || !active) return;
        const json = await res.json();
        if (json.integrations) setIntegrations(json.integrations);
        if (json.permissions) setSharePerms(json.permissions);
      } catch {
        // non-blocking
      }
    };
    void loadSharing();
    return () => {
      active = false;
    };
  }, []);

  const canEdit = ['Owner', 'Store Manager'].includes(userRole);
  const isOwner = userRole === 'Owner';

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

  const handleToggleIntegration = async (integ: MessagingIntegrationStatus) => {
    const nextEnabled = !integ.enabled;
    setIntegrations((prev) =>
      prev.map((i) => (i.channel === integ.channel ? { ...i, enabled: nextEnabled } : i))
    );
    await authFetch(`/api/sharing/integrations/${integ.channel}`, {
      method: 'PUT',
      body: JSON.stringify({
        enabled: nextEnabled,
        provider: integ.provider,
        configJson: integ.configJson ?? {},
      }),
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setError(null);
    setSaving(true);
    try {
      await onSave(draft);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3.5 max-w-4xl">
      <PageHeader
        title="Settings"
        subtitle="Business details printed on GST invoices, tax slabs, receipt sizing, security, and audit logs."
      />

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3.5 text-xs"
      >
        {error && (
          <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400">
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Business Name</label>
            <input
              disabled={!canEdit}
              value={draft.businessName}
              onChange={(e) => setDraft({ ...draft, businessName: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Email</label>
            <input
              disabled={!canEdit}
              value={draft.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">GSTIN</label>
            <input
              disabled={!canEdit}
              value={draft.gstin}
              onChange={(e) => setDraft({ ...draft, gstin: e.target.value.toUpperCase() })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Merchant UPI ID</label>
            <input
              disabled={!canEdit}
              value={draft.upiId}
              onChange={(e) => setDraft({ ...draft, upiId: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Phone</label>
            <input
              disabled={!canEdit}
              value={draft.phone}
              onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Invoice Prefix</label>
            <input
              disabled={!canEdit}
              value={draft.invoicePrefix}
              onChange={(e) => setDraft({ ...draft, invoicePrefix: e.target.value })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
              Default GST Slab (%)
            </label>
            <select
              disabled={!canEdit}
              value={draft.defaultGstRate}
              onChange={(e) => setDraft({ ...draft, defaultGstRate: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm disabled:opacity-60"
            >
              <option value={0}>0%</option>
              <option value={5}>5%</option>
              <option value={12}>12%</option>
              <option value={18}>18%</option>
              <option value={28}>28%</option>
            </select>
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
              Receipt Paper Size
            </label>
            <select
              disabled={!canEdit}
              value={draft.printerWidth}
              onChange={(e) =>
                setDraft({ ...draft, printerWidth: e.target.value as StoreSettings['printerWidth'] })
              }
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm disabled:opacity-60"
            >
              <option value="58mm">58mm Thermal</option>
              <option value="80mm">80mm Thermal</option>
              <option value="A4">A4 Tax Invoice</option>
            </select>
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
              Device Limit
            </label>
            <input
              type="number"
              min={1}
              max={100}
              disabled={!canEdit}
              value={draft.deviceLimit ?? 10}
              onChange={(e) => setDraft({ ...draft, deviceLimit: Math.max(1, Number(e.target.value) || 1) })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
              Business Logo URL (optional)
            </label>
            <input
              disabled={!canEdit}
              value={draft.businessLogoUrl ?? ''}
              onChange={(e) => setDraft({ ...draft, businessLogoUrl: e.target.value })}
              placeholder="https://..."
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm disabled:opacity-60"
            />
          </div>
        </div>
        <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Allow Overselling (POS)
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Let cashiers bill items even when stock is zero or below zero. Owner-only setting.
            </p>
          </div>
          <button
            type="button"
            disabled={!isOwner}
            onClick={() => setDraft({ ...draft, allowOversell: !draft.allowOversell })}
            aria-pressed={Boolean(draft.allowOversell)}
            className={`w-10 h-5 rounded-full transition-colors relative inline-flex items-center shrink-0 ${
              draft.allowOversell ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
            } ${!isOwner ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
          >
            <span
              className={`w-4 h-4 rounded-full bg-white shadow transform transition-transform ${
                draft.allowOversell ? 'translate-x-[22px]' : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>
        <div>
          <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Store Address</label>
          <textarea
            disabled={!canEdit}
            rows={2}
            value={draft.address}
            onChange={(e) => setDraft({ ...draft, address: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm disabled:opacity-60"
          />
        </div>
        <div>
          <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
            Invoice Terms &amp; Footer Notes
          </label>
          <textarea
            disabled={!canEdit}
            rows={2}
            value={draft.invoiceTerms ?? ''}
            onChange={(e) => setDraft({ ...draft, invoiceTerms: e.target.value })}
            placeholder="Goods once sold will not be taken back..."
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm disabled:opacity-60"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          {userRole === 'Owner' ? (
            <button
              type="button"
              onClick={onOpenMigration}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Database className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              {hasLegacyData ? 'Migrate Legacy Data' : 'Legacy Data Migration'}
            </button>
          ) : (
            <div />
          )}

          {canEdit && (
            <div className="flex items-center gap-2.5">
              {savedToast && (
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  Settings saved
                </span>
              )}
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save Settings
              </button>
            </div>
          )}
        </div>
      </form>

      <BusinessConfigSettingsCard
        settings={settings}
        isOwner={isOwner}
        onUpdated={async () => {
          await onSave(draft);
        }}
      />

      {/* Messaging Integrations & Share Permissions (No secret keys exposed) */}
      {(isOwner || userRole === 'Store Manager') && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Share2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <h2 className="font-headline font-semibold text-sm text-slate-900 dark:text-white">
                  Integrations &amp; Messaging Channels
                </h2>
                <p className="text-[11px] text-slate-500">
                  SmartBill supports native WhatsApp sharing, local PDF downloads, and manual payments. All paid APIs are optional.
                </p>
              </div>
            </div>
            {onNavigateIntegrations && (
              <button
                type="button"
                onClick={onNavigateIntegrations}
                className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                Open Integrations Page
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {integrations.map((integ) => {
              const statusLabel =
                integ.status === 'connected'
                  ? 'Connected'
                  : integ.status === 'disabled'
                  ? 'Disabled'
                  : 'Not Configured';
              const statusCls =
                integ.status === 'connected'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : integ.status === 'disabled'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-500';
              return (
                <div
                  key={integ.channel}
                  className="border border-slate-200 dark:border-slate-700 rounded-xl p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold uppercase text-slate-900 dark:text-white">{integ.channel}</span>
                    {isOwner && integ.configuredInServer && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={integ.enabled}
                          onChange={() => void handleToggleIntegration(integ)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span className="text-[11px] text-slate-500">On</span>
                      </label>
                    )}
                  </div>
                  <div className={`text-[11px] font-medium ${statusCls}`}>
                    {integ.channel === 'whatsapp' && !integ.configuredInServer
                      ? 'Native WhatsApp Share'
                      : statusLabel}
                  </div>
                </div>
              );
            })}
          </div>

          {isOwner && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                Role-Based Invoice Share Permissions
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Permission</th>
                      {['Owner', 'Store Manager', 'Cashier', 'Accountant', 'Inventory Clerk'].map((r) => (
                        <th key={r} className="py-2 px-2 text-center font-medium">
                          {r}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(
                      [
                        ['whoCanShare', 'Share Invoices'],
                        ['whoCanSendPdf', 'Send PDF / Link'],
                        ['whoCanEditMessage', 'Edit Message Text'],
                        ['whoCanEditPhone', 'Edit Customer Phone'],
                        ['whoCanUseAutomated', 'Send via Server API'],
                      ] as Array<[keyof SharePermissions, string]>
                    ).map(([key, label]) => (
                      <tr key={key}>
                        <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-300">{label}</td>
                        {['Owner', 'Store Manager', 'Cashier', 'Accountant', 'Inventory Clerk'].map((r) => (
                          <td key={r} className="py-2 px-2 text-center">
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
      )}

      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-headline font-semibold text-sm">Account Security &amp; Sign-in Methods</h2>
          </div>
          {businessCode && (
            <span className="font-mono text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              {businessCode}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-600 dark:text-slate-300">
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 space-y-1">
            <div className="text-[11px] text-slate-400">Account Email</div>
            <div className="font-medium text-slate-900 dark:text-white break-all">{userEmail || '—'}</div>
            <div className="flex items-center gap-2 pt-0.5">
              <span
                className={`text-[11px] font-semibold ${
                  emailVerified ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {emailVerified ? 'Verified' : 'Not verified'}
              </span>
              {!emailVerified && (
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={async () => {
                    setVerifyBusy(true);
                    setLinkMsg(null);
                    try {
                      await sendVerificationEmail();
                      setLinkMsg({ type: 'ok', text: 'Verification link sent to your email.' });
                    } catch (err) {
                      setLinkMsg({ type: 'err', text: getFriendlyAuthError(err).message });
                    } finally {
                      setVerifyBusy(false);
                    }
                  }}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer disabled:opacity-50"
                >
                  {verifyBusy ? 'Sending…' : 'Resend link'}
                </button>
              )}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 space-y-1">
            <div className="text-[11px] text-slate-400">Linked Sign-in Methods</div>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {providers.includes('google.com') && (
                <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 font-medium">
                  Google
                </span>
              )}
              {providers.includes('password') && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium">
                  Email &amp; Password
                </span>
              )}
              {providers.length === 0 && <span className="text-slate-400">Standard</span>}
            </div>
            <div className="text-[11px] text-slate-400 pt-0.5">Assigned Role: {userRole}</div>
          </div>
        </div>

        {linkMsg && (
          <div
            className={`p-2.5 rounded-lg text-xs ${
              linkMsg.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                : 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400'
            }`}
          >
            {linkMsg.text}
          </div>
        )}

        {providers.includes('google.com') && !providers.includes('password') && (
          <form
            className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
            onSubmit={async (e) => {
              e.preventDefault();
              setLinkMsg(null);
              if (linkPw.length < 8) {
                setLinkMsg({ type: 'err', text: 'Password must be at least 8 characters.' });
                return;
              }
              if (linkPw !== linkPwConfirm) {
                setLinkMsg({ type: 'err', text: 'Passwords do not match.' });
                return;
              }
              setLinkBusy(true);
              try {
                await linkEmailPasswordToCurrentUser(linkPw);
                setProviders(getCurrentProviderIds());
                setLinkPw('');
                setLinkPwConfirm('');
                setLinkMsg({
                  type: 'ok',
                  text: 'Email & Password sign-in linked safely to your Google account. You can now use either method.',
                });
              } catch (err) {
                setLinkMsg({ type: 'err', text: getFriendlyAuthError(err).message });
              } finally {
                setLinkBusy(false);
              }
            }}
          >
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Add Email &amp; Password Login
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Safely link a password to <span className="font-medium">{userEmail}</span> so you can sign in with either Google or Email/Password without creating a duplicate account.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="password"
                value={linkPw}
                onChange={(e) => setLinkPw(e.target.value)}
                placeholder="New password (min 8 chars)"
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
              <input
                type="password"
                value={linkPwConfirm}
                onChange={(e) => setLinkPwConfirm(e.target.value)}
                placeholder="Confirm password"
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <button
              type="submit"
              disabled={linkBusy}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {linkBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Link Password Login
            </button>
          </form>
        )}
      </div>

      <IndustrySettingsPanel canEdit={canEdit} />

      {(userRole === 'Owner' || userRole === 'Store Manager') && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-headline font-semibold text-sm">Recent Audit Logs</h2>
          </div>
          {auditLogs.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">No audit events recorded yet.</div>
          ) : (
            <div className="overflow-x-auto max-h-64">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 sticky top-0">
                  <tr className="text-[11px]">
                    <th className="px-3 py-2 font-medium text-slate-500">Time</th>
                    <th className="px-3 py-2 font-medium text-slate-500">Action</th>
                    <th className="px-3 py-2 font-medium text-slate-500">Entity</th>
                    <th className="px-3 py-2 font-medium text-slate-500">Reference</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {auditLogs.slice(0, 40).map((log) => (
                    <tr key={log.id}>
                      <td className="px-3 py-1.5 font-mono text-slate-400 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="px-3 py-1.5 font-mono font-medium text-slate-900 dark:text-slate-100">
                        {log.action}
                      </td>
                      <td className="px-3 py-1.5">{log.entityType}</td>
                      <td className="px-3 py-1.5 font-mono text-slate-400">{log.entityId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
