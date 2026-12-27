import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  Cpu,
  History,
  KeyRound,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import {
  ALL_FEATURE_KEYS,
  FEATURE_MODULES,
  FEATURE_PRESETS,
  type FeatureKey,
} from '../config/features';

interface AdminProfile {
  id: number;
  email: string;
  displayName: string;
  role: string;
  mfaEnabled: boolean;
}

interface DashboardStats {
  totalBusinesses: number;
  activeBusinesses: number;
  inactiveBusinesses: number;
  suspendedBusinesses: number;
  totalUsers: number;
  totalDevices: number;
  activeDevices: number;
  pendingApprovals: number;
}

interface FeatureAdoptionItem {
  key: string;
  name: string;
  category: string;
  enabledCount: number;
  totalBusinesses: number;
}

interface BusinessSummary {
  id: number;
  businessCode: string;
  name: string;
  category: string;
  ownerName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pinCode: string;
  gstin: string;
  status: 'Active' | 'Inactive' | 'Suspended';
  suspendedReason: string;
  createdAt: string;
  lastLoginAt?: string | null;
  lastActivityAt?: string | null;
  employeeCount: number;
  deviceCount: number;
  activeDevices?: number;
  offlineDevices?: number;
  pendingApprovals?: number;
  deviceLimit?: number;
  branchCount?: number;
  activeBranchCount?: number;
  inactiveBranchCount?: number;
  branchLimit?: number;
  enabledFeaturesCount: number;
  totalFeaturesCount: number;
}

interface AdminDeviceRow {
  id: number;
  branchId?: number | null;
  name: string;
  type: string;
  os: string;
  browser: string;
  employeeName: string;
  status: string;
  online: boolean;
  isRevoked: boolean;
  lastActiveAt: string;
  firstConnectedAt: string;
}

interface AdminBranchRow {
  id: number;
  branchCode?: string;
  name: string;
  city: string;
  location?: string;
  phone?: string;
  managerName?: string;
  status?: string;
  isPrimary: boolean;
  deviceCount?: number;
  onlineDeviceCount?: number;
  offlineDeviceCount?: number;
  devices?: AdminDeviceRow[];
}

interface BusinessDetailPayload {
  business: BusinessSummary;
  settings: {
    invoicePrefix: string;
    deviceLimit: number;
    branchLimit?: number;
    allowOversell: boolean;
    upiId: string;
  } | null;
  branchSummary?: {
    totalBranches: number;
    activeBranches: number;
    inactiveBranches: number;
    branchLimit: number;
    totalDevices: number;
    onlineDevices: number;
    offlineDevices: number;
    pendingApprovals: number;
    deviceLimit: number;
  };
  overLimitWarnings?: string[];
  branches: AdminBranchRow[];
  employees: Array<{
    id: number;
    employeeCode: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: string;
    inviteStatus: string;
    createdAt: string;
  }>;
  devices: AdminDeviceRow[];
  features: Record<string, boolean>;
  adminAuditLogs: AuditLogRow[];
  userActivityLogs: Array<{
    id: number;
    userEmail: string;
    role: string;
    action: string;
    moduleKey: string;
    createdAt: string;
  }>;
}

interface AuditLogRow {
  id: number;
  adminEmail: string;
  action: string;
  targetBusinessId?: number | null;
  targetBusinessName: string;
  entityType: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  ipAddress: string;
  createdAt: string;
}

type AdminTab = 'dashboard' | 'businesses' | 'features' | 'audit' | 'security';
type BizTab = 'overview' | 'details' | 'branches' | 'users' | 'devices' | 'features' | 'logs' | 'account';

function StatusPill({ status }: { status: string }) {
  const cls =
    status === 'Active' || status === 'Online'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : status === 'Suspended' || status === 'Revoked'
        ? 'bg-red-500/15 text-red-300 border-red-500/30'
        : 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${cls}`}>
      {status}
    </span>
  );
}

export function SuperAdminPortal({ onExitToApp }: { onExitToApp: () => void }) {
  // Keep admin session token strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [admin, setAdmin] = useState<AdminProfile | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);

  // Auth forms
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('Platform Admin');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaStep, setMfaStep] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Portal state
  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [adoption, setAdoption] = useState<FeatureAdoptionItem[]>([]);
  const [newRegs, setNewRegs] = useState<Array<{ id: number; businessCode: string; name: string; ownerName: string; city: string; status: string; createdAt: string }>>([]);
  const [recentAudits, setRecentAudits] = useState<AuditLogRow[]>([]);
  const [bizList, setBizList] = useState<BusinessSummary[]>([]);
  const [bizSearch, setBizSearch] = useState('');
  const [bizStatusFilter, setBizStatusFilter] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create business modal
  const [showCreateBiz, setShowCreateBiz] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    category: 'Retail',
    ownerName: '',
    email: '',
    phone: '',
    city: '',
    state: '',
    gstin: '',
    presetId: 'complete_suite',
  });
  const [createBusy, setCreateBusy] = useState(false);

  // Individual business detail drawer/page
  const [selectedBizId, setSelectedBizId] = useState<number | null>(null);
  const [bizDetail, setBizDetail] = useState<BusinessDetailPayload | null>(null);
  const [bizTab, setBizTab] = useState<BizTab>('overview');
  const [editForm, setEditForm] = useState<Record<string, string | number>>({});
  const [featureDraft, setFeatureDraft] = useState<Record<string, boolean>>({});
  const [selectedPresetName, setSelectedPresetName] = useState<string>('Custom Configuration');
  const [suspendReason, setSuspendReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // MFA setup state
  const [mfaSetupSecret, setMfaSetupSecret] = useState('');
  const [mfaSetupUri, setMfaSetupUri] = useState('');
  const [mfaConfirmCode, setMfaConfirmCode] = useState('');

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3500);
  }, []);

  const adminFetch = useCallback(
    async (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(path, { ...init, headers });
      if (res.status === 401 && path !== '/api/admin/auth/login' && path !== '/api/admin/auth/setup') {
        setToken(null);
        setAdmin(null);
      }
      return res;
    },
    [token]
  );

  // Initial auth setup check
  useEffect(() => {
    let active = true;
    fetch('/api/admin/auth/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setSetupRequired(Boolean(data.setupRequired));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/dashboard');
      if (!res.ok) return;
      const d = await res.json();
      setStats(d.stats);
      setAdoption(d.featureAdoption ?? []);
      setNewRegs(d.newRegistrations ?? []);
      setRecentAudits(d.recentActivity ?? []);
    } finally {
      setLoading(false);
    }
  }, [token, adminFetch]);

  const loadBusinesses = useCallback(async () => {
    if (!token) return;
    const qs = new URLSearchParams();
    if (bizSearch.trim()) qs.set('q', bizSearch.trim());
    if (bizStatusFilter) qs.set('status', bizStatusFilter);
    const res = await adminFetch(`/api/admin/businesses?${qs.toString()}`);
    if (!res.ok) return;
    const d = await res.json();
    setBizList(d.businesses ?? []);
  }, [token, adminFetch, bizSearch, bizStatusFilter]);

  const loadAuditLogs = useCallback(async () => {
    if (!token) return;
    const res = await adminFetch('/api/admin/audit-logs?limit=150');
    if (!res.ok) return;
    const d = await res.json();
    setAuditLogs(d.logs ?? []);
  }, [token, adminFetch]);

  const openBusinessDetail = useCallback(
    async (id: number, targetTab: BizTab = 'overview') => {
      setSelectedBizId(id);
      setBizTab(targetTab);
      const res = await adminFetch(`/api/admin/businesses/${id}`);
      if (!res.ok) {
        notify('err', 'Failed to load business profile.');
        return;
      }
      const d = (await res.json()) as BusinessDetailPayload;
      setBizDetail(d);
      setFeatureDraft({ ...d.features });
      setSuspendReason(d.business.suspendedReason || '');
      setEditForm({
        name: d.business.name,
        category: d.business.category,
        ownerName: d.business.ownerName,
        phone: d.business.phone,
        email: d.business.email,
        address: d.business.address,
        city: d.business.city,
        state: d.business.state,
        pinCode: d.business.pinCode,
        gstin: d.business.gstin,
        deviceLimit: d.settings?.deviceLimit ?? 10,
        branchLimit: d.settings?.branchLimit ?? 5,
      });
    },
    [adminFetch, notify]
  );

  useEffect(() => {
    if (!token) return;
    if (tab === 'dashboard' || tab === 'features') void loadDashboard();
    if (tab === 'businesses') void loadBusinesses();
    if (tab === 'audit') void loadAuditLogs();
  }, [token, tab, loadDashboard, loadBusinesses, loadAuditLogs]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const endpoint = setupRequired ? '/api/admin/auth/setup' : '/api/admin/auth/login';
      const body = setupRequired
        ? { email, displayName, password }
        : { email, password, ...(mfaStep ? { mfaCode } : {}) };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAuthError(json.error || 'Authentication failed.');
        return;
      }
      if (json.mfaRequired) {
        setMfaStep(true);
        return;
      }
      setToken(json.token);
      setAdmin(json.admin);
      setSetupRequired(false);
      setPassword('');
      setMfaCode('');
      setMfaStep(false);
    } catch {
      setAuthError('Network error while contacting admin server.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await adminFetch('/api/admin/auth/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setAdmin(null);
    setSelectedBizId(null);
    setBizDetail(null);
  };

  const handleCreateBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateBusy(true);
    try {
      const res = await adminFetch('/api/admin/businesses', {
        method: 'POST',
        body: JSON.stringify(createForm),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('err', json.error || 'Could not create business.');
        return;
      }
      notify('ok', `Business "${json.business.name}" (${json.business.businessCode}) created.`);
      setShowCreateBiz(false);
      setCreateForm({
        name: '',
        category: 'Retail',
        ownerName: '',
        email: '',
        phone: '',
        city: '',
        state: '',
        gstin: '',
        presetId: 'complete_suite',
      });
      await loadBusinesses();
      await loadDashboard();
    } finally {
      setCreateBusy(false);
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBizId) return;
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/businesses/${selectedBizId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...editForm,
          deviceLimit: Number(editForm.deviceLimit) || 10,
          branchLimit: Number(editForm.branchLimit) || 5,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('err', json.error || 'Failed to update business details.');
        return;
      }
      if (Array.isArray(json.overLimitWarnings) && json.overLimitWarnings.length > 0) {
        notify('err', json.overLimitWarnings[0]);
      } else {
        notify('ok', 'Business details & limits updated.');
      }
      await openBusinessDetail(selectedBizId, bizTab);
      void loadBusinesses();
    } finally {
      setActionBusy(false);
    }
  };

  const handleQuickLimitSave = async (patch: { branchLimit?: number; deviceLimit?: number }) => {
    if (!selectedBizId) return;
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/businesses/${selectedBizId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('err', json.error || 'Failed to update limit.');
        return;
      }
      if (Array.isArray(json.overLimitWarnings) && json.overLimitWarnings.length > 0) {
        notify('err', json.overLimitWarnings[0]);
      } else {
        notify('ok', 'Limit updated cleanly.');
      }
      await openBusinessDetail(selectedBizId, bizTab);
      void loadBusinesses();
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleBranchStatus = async (branchId: number, nextStatus: 'Active' | 'Inactive') => {
    if (!selectedBizId) return;
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/businesses/${selectedBizId}/branches/${branchId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('err', json.error || 'Failed to update branch status.');
        return;
      }
      notify('ok', `Branch marked ${nextStatus}.`);
      await openBusinessDetail(selectedBizId, 'branches');
      void loadBusinesses();
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateStatus = async (bizId: number, status: 'Active' | 'Inactive' | 'Suspended', reason = '') => {
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/businesses/${bizId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status, reason }),
      });
      if (!res.ok) {
        notify('err', 'Could not update account status.');
        return;
      }
      notify('ok', `Account status changed to ${status}. All data preserved.`);
      if (selectedBizId === bizId) await openBusinessDetail(bizId, bizTab);
      await loadBusinesses();
      void loadDashboard();
    } finally {
      setActionBusy(false);
    }
  };

  const handleResetAccess = async (bizId: number) => {
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/businesses/${bizId}/reset-access`, { method: 'POST' });
      if (!res.ok) {
        notify('err', 'Could not reset access.');
        return;
      }
      notify('ok', 'Active sessions expired. Users must sign in again.');
      await openBusinessDetail(bizId, bizTab);
    } finally {
      setActionBusy(false);
    }
  };

  const applyPreset = (presetId: string) => {
    const preset = FEATURE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    if (preset.id === 'custom') {
      setSelectedPresetName('Custom Configuration');
      return;
    }
    const next: Record<string, boolean> = {};
    const set = new Set(preset.enabledKeys);
    for (const k of ALL_FEATURE_KEYS) next[k] = set.has(k);
    setFeatureDraft(next);
    setSelectedPresetName(preset.name);
  };

  const handleSaveFeatures = async () => {
    if (!selectedBizId) return;
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/businesses/${selectedBizId}/features`, {
        method: 'PUT',
        body: JSON.stringify({ features: featureDraft, presetName: selectedPresetName }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('err', json.error || 'Failed to save features.');
        return;
      }
      notify('ok', `Features saved (${json.changedCount} change${json.changedCount === 1 ? '' : 's'}). Active immediately.`);
      await openBusinessDetail(selectedBizId, 'features');
      void loadBusinesses();
      void loadDashboard();
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevokeDevice = async (deviceId: number) => {
    if (!selectedBizId) return;
    setActionBusy(true);
    try {
      const res = await adminFetch(`/api/admin/businesses/${selectedBizId}/devices/${deviceId}/revoke`, {
        method: 'POST',
      });
      if (!res.ok) {
        notify('err', 'Could not revoke device.');
        return;
      }
      notify('ok', 'Device revoked and disconnected immediately.');
      await openBusinessDetail(selectedBizId, 'devices');
    } finally {
      setActionBusy(false);
    }
  };

  const enabledDraftCount = useMemo(
    () => ALL_FEATURE_KEYS.filter((k) => featureDraft[k] !== false).length,
    [featureDraft]
  );

  // ── Login / First-Run Setup Gate ──
  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#070B14] flex items-center justify-center text-slate-300">
        <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
      </div>
    );
  }

  if (!token || !admin) {
    return (
      <div className="min-h-screen bg-[#070B14] text-slate-100 flex items-center justify-center p-4">
        <form
          onSubmit={(e) => void handleAuthSubmit(e)}
          className="w-full max-w-md bg-[#0F172A] border border-slate-800 rounded-2xl p-6 sm:p-7 space-y-5 shadow-2xl"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center">
              <Shield className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <h1 className="font-headline text-lg font-bold text-white">
                {setupRequired ? 'Claim Super Admin Account' : 'SmartBill Super Admin'}
              </h1>
              <p className="text-xs text-slate-400">
                {setupRequired
                  ? 'One-time setup — locks permanently once claimed.'
                  : 'Authorized platform administrator access only.'}
              </p>
            </div>
          </div>

          {authError && (
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-300">
              {authError}
            </div>
          )}

          <div className="space-y-3 text-xs">
            {setupRequired && (
              <div>
                <label className="block mb-1 text-slate-300 font-medium">Admin Display Name</label>
                <input
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
            <div>
              <label className="block mb-1 text-slate-300 font-medium">Administrator Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@yourdomain.com"
                className="w-full h-10 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            {!mfaStep && (
              <div>
                <label className="block mb-1 text-slate-300 font-medium">
                  {setupRequired ? 'Create Strong Password (min 10 chars)' : 'Password'}
                </label>
                <input
                  type="password"
                  required
                  minLength={setupRequired ? 10 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
            {mfaStep && (
              <div>
                <label className="block mb-1 text-slate-300 font-medium">6-Digit MFA Code</label>
                <input
                  autoFocus
                  required
                  inputMode="numeric"
                  maxLength={6}
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="123456"
                  className="w-full h-10 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white font-mono tracking-widest focus:outline-none focus:border-blue-500"
                />
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={authBusy}
            className="w-full h-10 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {authBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
            {setupRequired ? 'Create & Enter Admin Panel' : mfaStep ? 'Verify MFA & Sign In' : 'Sign In to Admin Panel'}
          </button>

          <button
            type="button"
            onClick={onExitToApp}
            className="w-full text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            ← Back to SmartBill Business App
          </button>
        </form>
      </div>
    );
  }

  // ── Authenticated Super Admin Console ──
  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="h-12 border-b border-slate-800 bg-[#0B1120] px-3 sm:px-5 flex items-center justify-between gap-2.5 sticky top-0 z-30">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center shrink-0">
            <Shield className="w-3.5 h-3.5 text-blue-400" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-white truncate leading-tight">SmartBill Super Admin</div>
            <div className="text-[10px] text-slate-400 truncate">Multi-Tenant Platform Console</div>
          </div>
        </div>

        <nav className="hidden md:flex items-center gap-1">
          {[
            { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
            { id: 'businesses', label: 'Businesses', icon: Building2 },
            { id: 'features', label: 'Features', icon: SlidersHorizontal },
            { id: 'audit', label: 'Audit Logs', icon: History },
            { id: 'security', label: 'Security', icon: KeyRound },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id && !selectedBizId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedBizId(null);
                  setTab(item.id as AdminTab);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition ${
                  active ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-[11px] text-slate-400 truncate max-w-[160px]">{admin.email}</span>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Mobile Tabs */}
      <div className="md:hidden flex items-center gap-1 overflow-x-auto no-scrollbar px-3 py-1.5 border-b border-slate-800 bg-[#0B1120]">
        {(['dashboard', 'businesses', 'features', 'audit', 'security'] as AdminTab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => {
              setSelectedBizId(null);
              setTab(t);
            }}
            className={`h-7 px-2.5 rounded-md text-xs capitalize whitespace-nowrap shrink-0 cursor-pointer ${
              tab === t && !selectedBizId ? 'bg-blue-600 text-white' : 'text-slate-400 bg-slate-900'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-lg border text-xs font-medium shadow-xl ${
            toast.type === 'ok'
              ? 'bg-emerald-950 border-emerald-500/40 text-emerald-200'
              : 'bg-red-950 border-red-500/40 text-red-200'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-3 sm:p-4 lg:p-5 space-y-4">
        {/* Individual Business Profile View */}
        {selectedBizId && bizDetail ? (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBizId(null);
                    setBizDetail(null);
                  }}
                  className="text-xs text-blue-400 hover:underline cursor-pointer"
                >
                  ← Back to Business Directory
                </button>
                <div className="flex items-center gap-2.5">
                  <h2 className="font-headline text-xl font-bold text-white">{bizDetail.business.name}</h2>
                  <span className="font-mono text-xs text-slate-400">{bizDetail.business.businessCode}</span>
                  <StatusPill status={bizDetail.business.status} />
                </div>
              </div>
              <div className="flex items-center gap-2">
                {bizDetail.business.status === 'Active' ? (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleUpdateStatus(bizDetail.business.id, 'Suspended', 'Suspended by platform admin')}
                    className="px-3 py-1.5 rounded-lg bg-red-600/20 border border-red-500/40 text-red-300 text-xs font-medium cursor-pointer"
                  >
                    Suspend
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleUpdateStatus(bizDetail.business.id, 'Active')}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 text-xs font-medium cursor-pointer"
                  >
                    Activate
                  </button>
                )}
              </div>
            </div>

            {/* Over-limit warnings (non-destructive) */}
            {bizDetail.overLimitWarnings && bizDetail.overLimitWarnings.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs space-y-1">
                {bizDetail.overLimitWarnings.map((w, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Business Profile Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-800 pb-2">
              {[
                { id: 'overview', label: 'Overview' },
                { id: 'branches', label: `Branches (${bizDetail.branches.length})` },
                { id: 'details', label: 'Business Details' },
                { id: 'users', label: `Owner & Users (${bizDetail.employees.length})` },
                { id: 'devices', label: `Devices (${bizDetail.devices.length})` },
                { id: 'features', label: 'Feature Permissions' },
                { id: 'logs', label: 'Activity Logs' },
                { id: 'account', label: 'Account Settings' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBizTab(t.id as BizTab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                    bizTab === t.id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {bizTab === 'overview' && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="p-4 rounded-xl bg-[#0F172A] border border-slate-800">
                    <div className="text-slate-400">Owner</div>
                    <div className="text-sm font-semibold text-white mt-1">{bizDetail.business.ownerName || '—'}</div>
                    <div className="text-slate-500 truncate">{bizDetail.business.email}</div>
                  </div>
                  <div className="p-4 rounded-xl bg-[#0F172A] border border-slate-800">
                    <div className="text-slate-400">Branches</div>
                    <div className="text-xl font-bold text-white mt-1 tabular-nums">
                      {bizDetail.branchSummary?.activeBranches ?? bizDetail.branches.length} / {bizDetail.settings?.branchLimit ?? 5}
                    </div>
                    <button
                      type="button"
                      onClick={() => setBizTab('branches')}
                      className="text-blue-400 hover:underline mt-0.5 cursor-pointer"
                    >
                      {bizDetail.branchSummary?.inactiveBranches ?? 0} inactive · Manage →
                    </button>
                  </div>
                  <div className="p-4 rounded-xl bg-[#0F172A] border border-slate-800">
                    <div className="text-slate-400">Connected Devices</div>
                    <div className="text-xl font-bold text-white mt-1 tabular-nums">
                      {bizDetail.devices.filter((d) => !d.isRevoked).length} / {bizDetail.settings?.deviceLimit ?? 10}
                    </div>
                    <div className="text-emerald-400">
                      {bizDetail.devices.filter((d) => d.online).length} online · {bizDetail.branchSummary?.offlineDevices ?? 0} offline
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-[#0F172A] border border-slate-800">
                    <div className="text-slate-400">Enabled Features</div>
                    <div className="text-xl font-bold text-white mt-1 tabular-nums">
                      {ALL_FEATURE_KEYS.filter((k) => bizDetail.features[k] !== false).length} / {ALL_FEATURE_KEYS.length}
                    </div>
                    <button
                      type="button"
                      onClick={() => setBizTab('features')}
                      className="text-blue-400 hover:underline mt-0.5 cursor-pointer"
                    >
                      Manage features →
                    </button>
                  </div>
                </div>

                {/* Independent Branch & Multi-Device Limit Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-4 rounded-xl bg-[#0F172A] border border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-slate-400 text-[11px]">Allowed Branch Limit</div>
                      <div className="text-white font-semibold mt-0.5 tabular-nums">
                        {bizDetail.branchSummary?.activeBranches ?? bizDetail.branches.length} active of {bizDetail.settings?.branchLimit ?? 5}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={actionBusy || (bizDetail.settings?.branchLimit ?? 5) <= 1}
                        onClick={() => void handleQuickLimitSave({ branchLimit: Math.max(1, (bizDetail.settings?.branchLimit ?? 5) - 1) })}
                        className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer disabled:opacity-40"
                      >
                        −
                      </button>
                      <span className="w-8 text-center font-mono font-bold text-white tabular-nums">
                        {bizDetail.settings?.branchLimit ?? 5}
                      </span>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleQuickLimitSave({ branchLimit: (bizDetail.settings?.branchLimit ?? 5) + 1 })}
                        className="w-8 h-8 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold cursor-pointer disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-[#0F172A] border border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-slate-400 text-[11px]">Multi-Device Limit</div>
                      <div className="text-white font-semibold mt-0.5 tabular-nums">
                        {bizDetail.devices.filter((d) => !d.isRevoked).length} registered of {bizDetail.settings?.deviceLimit ?? 10}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={actionBusy || (bizDetail.settings?.deviceLimit ?? 10) <= 1}
                        onClick={() => void handleQuickLimitSave({ deviceLimit: Math.max(1, (bizDetail.settings?.deviceLimit ?? 10) - 1) })}
                        className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold cursor-pointer disabled:opacity-40"
                      >
                        −
                      </button>
                      <span className="w-8 text-center font-mono font-bold text-white tabular-nums">
                        {bizDetail.settings?.deviceLimit ?? 10}
                      </span>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleQuickLimitSave({ deviceLimit: (bizDetail.settings?.deviceLimit ?? 10) + 1 })}
                        className="w-8 h-8 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold cursor-pointer disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {bizTab === 'branches' && (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-[#0F172A] border border-slate-800 overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-4 py-2.5">Branch</th>
                        <th className="px-4 py-2.5">Devices</th>
                        <th className="px-4 py-2.5">Active</th>
                        <th className="px-4 py-2.5">Offline</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {bizDetail.branches.map((br) => {
                        const isActive = (br.status || 'Active') === 'Active';
                        return (
                          <tr key={br.id} className="align-top">
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-white">
                                {br.name} {br.isPrimary && <span className="text-[10px] text-blue-400 ml-1">(Primary)</span>}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                {br.branchCode || `BR-${br.id}`} {br.city ? `· ${br.city}` : ''} {br.managerName ? `· Mgr: ${br.managerName}` : ''}
                              </div>
                              {br.devices && br.devices.length > 0 && (
                                <div className="mt-2 space-y-1 pl-2 border-l border-slate-700">
                                  {br.devices.map((dev) => (
                                    <div key={dev.id} className="flex items-center justify-between gap-2 text-[11px]">
                                      <span className="text-slate-300 truncate">
                                        {dev.name} <span className="text-slate-500">({dev.os} · {dev.status})</span>
                                      </span>
                                      {!dev.isRevoked && (
                                        <button
                                          type="button"
                                          disabled={actionBusy}
                                          onClick={() => void handleRevokeDevice(dev.id)}
                                          className="text-red-400 hover:underline text-[10px] shrink-0 cursor-pointer"
                                        >
                                          Revoke
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-slate-200 tabular-nums">{br.deviceCount ?? 0}</td>
                            <td className="px-4 py-2.5 text-emerald-400 tabular-nums">{br.onlineDeviceCount ?? 0}</td>
                            <td className="px-4 py-2.5 text-slate-400 tabular-nums">{br.offlineDeviceCount ?? 0}</td>
                            <td className="px-4 py-2.5"><StatusPill status={br.status || 'Active'} /></td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              {!br.isPrimary && (
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleToggleBranchStatus(br.id, isActive ? 'Inactive' : 'Active')}
                                  className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                                    isActive
                                      ? 'bg-amber-600/20 border border-amber-500/40 text-amber-300'
                                      : 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-300'
                                  }`}
                                >
                                  {isActive ? 'Deactivate' : 'Activate'}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {bizTab === 'details' && (
              <form
                onSubmit={(e) => void handleSaveDetails(e)}
                className="p-5 rounded-xl bg-[#0F172A] border border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs"
              >
                {[
                  { k: 'name', label: 'Business Name' },
                  { k: 'category', label: 'Category' },
                  { k: 'ownerName', label: 'Owner Name' },
                  { k: 'phone', label: 'Phone' },
                  { k: 'email', label: 'Email' },
                  { k: 'gstin', label: 'GSTIN' },
                  { k: 'address', label: 'Address' },
                  { k: 'city', label: 'City' },
                  { k: 'state', label: 'State' },
                  { k: 'pinCode', label: 'PIN Code' },
                  { k: 'branchLimit', label: 'Allowed Branch Limit' },
                  { k: 'deviceLimit', label: 'Multi-Device Limit' },
                ].map((f) => (
                  <div key={f.k}>
                    <label className="block mb-1 text-slate-400">{f.label}</label>
                    <input
                      value={String(editForm[f.k] ?? '')}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, [f.k]: e.target.value }))}
                      className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white"
                    />
                  </div>
                ))}
                <div className="sm:col-span-2 flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={actionBusy}
                    className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Save Business Details
                  </button>
                </div>
              </form>
            )}

            {bizTab === 'users' && (
              <div className="rounded-xl bg-[#0F172A] border border-slate-800 overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5">Employee</th>
                      <th className="px-4 py-2.5">Email</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {bizDetail.employees.map((emp) => (
                      <tr key={emp.id}>
                        <td className="px-4 py-2.5 font-medium text-white">
                          {emp.name} <span className="font-mono text-[10px] text-slate-500 ml-1">{emp.employeeCode}</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-300">{emp.email}</td>
                        <td className="px-4 py-2.5 text-slate-300">{emp.role}</td>
                        <td className="px-4 py-2.5"><StatusPill status={emp.inviteStatus} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {bizTab === 'devices' && (
              <div className="rounded-xl bg-[#0F172A] border border-slate-800 overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5">Device</th>
                      <th className="px-4 py-2.5">OS / Browser</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Last Active</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {bizDetail.devices.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No registered devices yet.</td></tr>
                    ) : (
                      bizDetail.devices.map((d) => (
                        <tr key={d.id}>
                          <td className="px-4 py-2.5 font-medium text-white">{d.name}</td>
                          <td className="px-4 py-2.5 text-slate-400">{d.os} · {d.browser}</td>
                          <td className="px-4 py-2.5"><StatusPill status={d.status} /></td>
                          <td className="px-4 py-2.5 text-slate-400">{new Date(d.lastActiveAt).toLocaleString()}</td>
                          <td className="px-4 py-2.5 text-right">
                            {!d.isRevoked && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => void handleRevokeDevice(d.id)}
                                className="px-2.5 py-1 rounded bg-red-600/20 border border-red-500/40 text-red-300 text-[11px] cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {bizTab === 'features' && (
              <div className="space-y-4">
                {/* Presets & Bulk Controls */}
                <div className="p-4 rounded-xl bg-[#0F172A] border border-slate-800 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-white">
                      Quick Feature Presets ({enabledDraftCount}/{ALL_FEATURE_KEYS.length} ON)
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          const all: Record<string, boolean> = {};
                          for (const k of ALL_FEATURE_KEYS) all[k] = true;
                          setFeatureDraft(all);
                          setSelectedPresetName('Activate All');
                        }}
                        className="px-2.5 py-1 rounded bg-emerald-600/20 border border-emerald-500/30 text-emerald-300 cursor-pointer"
                      >
                        Activate All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const none: Record<string, boolean> = {};
                          for (const k of ALL_FEATURE_KEYS) none[k] = false;
                          setFeatureDraft(none);
                          setSelectedPresetName('Deactivate All');
                        }}
                        className="px-2.5 py-1 rounded bg-red-600/20 border border-red-500/30 text-red-300 cursor-pointer"
                      >
                        Deactivate All
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset('complete_suite')}
                        className="px-2.5 py-1 rounded bg-slate-800 border border-slate-700 text-slate-300 cursor-pointer"
                      >
                        Reset to Default
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {FEATURE_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p.id)}
                        className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                          selectedPresetName === p.name
                            ? 'bg-blue-600/20 border-blue-500 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-[11px] font-semibold">{p.name}</div>
                        <div className="text-[10px] text-slate-500 line-clamp-2 mt-0.5">{p.description}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* All 20 Individual Toggles */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {FEATURE_MODULES.map((mod) => {
                    const enabled = featureDraft[mod.key] !== false;
                    return (
                      <button
                        key={mod.key}
                        type="button"
                        onClick={() => {
                          setSelectedPresetName('Custom Configuration');
                          setFeatureDraft((prev) => ({ ...prev, [mod.key]: !enabled }));
                        }}
                        className={`p-3 rounded-xl border text-left flex items-start justify-between gap-3 transition cursor-pointer ${
                          enabled
                            ? 'bg-[#0F172A] border-emerald-500/40'
                            : 'bg-slate-950/60 border-slate-800 opacity-75'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-white">{mod.name}</span>
                            <span className="text-[9px] uppercase tracking-wider text-slate-500">{mod.category}</span>
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{mod.description}</p>
                        </div>
                        <span
                          className={`w-10 h-5 rounded-full relative shrink-0 transition-colors mt-0.5 ${
                            enabled ? 'bg-emerald-500' : 'bg-slate-700'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded-full bg-white absolute top-0.5 transition-transform ${
                              enabled ? 'translate-x-[22px]' : 'translate-x-[2px]'
                            }`}
                          />
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-slate-400">
                    Disabling a feature immediately hides UI and blocks API access without deleting any data.
                  </span>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleSaveFeatures()}
                    className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {actionBusy ? 'Saving…' : 'Save Feature Changes'}
                  </button>
                </div>
              </div>
            )}

            {bizTab === 'logs' && (
              <div className="space-y-3 text-xs">
                <div className="rounded-xl bg-[#0F172A] border border-slate-800 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 font-semibold text-white">
                    Admin Audit Trail
                  </div>
                  <div className="divide-y divide-slate-800 max-h-80 overflow-y-auto">
                    {bizDetail.adminAuditLogs.length === 0 ? (
                      <div className="p-4 text-slate-500">No admin changes recorded yet.</div>
                    ) : (
                      bizDetail.adminAuditLogs.map((l) => (
                        <div key={l.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <span className="font-mono text-blue-400">{l.action}</span>
                            <span className="text-slate-400 ml-2">by {l.adminEmail}</span>
                          </div>
                          <span className="text-[11px] text-slate-500">{new Date(l.createdAt).toLocaleString()}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {bizTab === 'account' && (
              <div className="p-5 rounded-xl bg-[#0F172A] border border-slate-800 space-y-4 text-xs">
                <div className="space-y-2">
                  <label className="block font-semibold text-white">Account Status Control</label>
                  <p className="text-slate-400">
                    Suspending or deactivating an account immediately blocks new operations while preserving all business records.
                  </p>
                  <input
                    value={suspendReason}
                    onChange={(e) => setSuspendReason(e.target.value)}
                    placeholder="Optional suspension reason shown to business owner..."
                    className="w-full max-w-lg h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white"
                  />
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleUpdateStatus(bizDetail.business.id, 'Active')}
                      className="px-3.5 py-2 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-emerald-300 font-medium cursor-pointer"
                    >
                      Activate / Restore
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleUpdateStatus(bizDetail.business.id, 'Inactive')}
                      className="px-3.5 py-2 rounded-lg bg-amber-600/20 border border-amber-500/40 text-amber-300 font-medium cursor-pointer"
                    >
                      Deactivate
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleUpdateStatus(bizDetail.business.id, 'Suspended', suspendReason)}
                      className="px-3.5 py-2 rounded-lg bg-red-600/20 border border-red-500/40 text-red-300 font-medium cursor-pointer"
                    >
                      Suspend Account
                    </button>
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-800 space-y-2">
                  <div className="font-semibold text-white">Reset Login Access</div>
                  <p className="text-slate-400">
                    Force-expires all active device sessions and disconnects live sockets for this business.
                  </p>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleResetAccess(bizDetail.business.id)}
                    className="px-3.5 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 font-medium cursor-pointer"
                  >
                    Reset Active Sessions
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Dashboard Tab */}
            {tab === 'dashboard' && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-headline text-lg sm:text-xl font-bold text-white">Platform Overview</h2>
                  <button
                    type="button"
                    onClick={() => void loadDashboard()}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-slate-800 text-xs text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                {stats && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { label: 'Total Businesses', value: stats.totalBusinesses, icon: Building2, tone: 'text-white' },
                      { label: 'Active Businesses', value: stats.activeBusinesses, icon: CheckCircle2, tone: 'text-emerald-400' },
                      { label: 'Inactive', value: stats.inactiveBusinesses, icon: Activity, tone: 'text-amber-400' },
                      { label: 'Suspended', value: stats.suspendedBusinesses, icon: ShieldAlert, tone: 'text-red-400' },
                      { label: 'Total Users', value: stats.totalUsers, icon: Users, tone: 'text-blue-400' },
                      { label: 'Registered Devices', value: stats.totalDevices, icon: Cpu, tone: 'text-white' },
                      { label: 'Active Devices Now', value: stats.activeDevices, icon: ShieldCheck, tone: 'text-emerald-400' },
                      { label: 'Pending Approvals', value: stats.pendingApprovals, icon: Activity, tone: 'text-amber-400' },
                    ].map((c) => {
                      const Icon = c.icon;
                      return (
                        <div key={c.label} className="px-3.5 py-2.5 rounded-lg bg-[#0F172A] border border-slate-800">
                          <div className="flex items-center justify-between text-[11px] text-slate-400">
                            <span>{c.label}</span>
                            <Icon className="w-3.5 h-3.5 text-slate-500" />
                          </div>
                          <div className={`font-headline text-lg sm:text-xl font-bold mt-0.5 leading-snug tabular-nums ${c.tone}`}>{c.value}</div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="p-3.5 rounded-lg bg-[#0F172A] border border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-white">New Registrations</div>
                    <div className="divide-y divide-slate-800 text-xs">
                      {newRegs.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => void openBusinessDetail(b.id, 'overview')}
                          className="w-full py-2 flex items-center justify-between text-left hover:bg-slate-800/40 px-2 rounded cursor-pointer"
                        >
                          <div>
                            <div className="font-medium text-white">
                              {b.name} <span className="font-mono text-[10px] text-slate-500 ml-1">{b.businessCode}</span>
                            </div>
                            <div className="text-[11px] text-slate-400">{b.ownerName} {b.city ? `· ${b.city}` : ''}</div>
                          </div>
                          <StatusPill status={b.status} />
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="p-3.5 rounded-lg bg-[#0F172A] border border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-white">Recent Admin Activity</div>
                    <div className="divide-y divide-slate-800 text-xs max-h-64 overflow-y-auto">
                      {recentAudits.length === 0 ? (
                        <div className="text-slate-500 py-3">No administrative actions yet.</div>
                      ) : (
                        recentAudits.map((a) => (
                          <div key={a.id} className="py-1.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="font-mono text-blue-400 text-[11px]">{a.action}</span>
                              {a.targetBusinessName && (
                                <span className="text-slate-300 ml-1.5">{a.targetBusinessName}</span>
                              )}
                            </div>
                            <span className="text-[10px] text-slate-500 shrink-0">
                              {new Date(a.createdAt).toLocaleString()}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Businesses Directory Tab */}
            {tab === 'businesses' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-headline text-lg sm:text-xl font-bold text-white">Business Directory</h2>
                  <button
                    type="button"
                    onClick={() => setShowCreateBiz(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Business
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      value={bizSearch}
                      onChange={(e) => setBizSearch(e.target.value)}
                      placeholder="Search business name, BIZ ID, owner, or phone..."
                      className="w-full h-8 pl-8 pr-3 rounded-lg bg-[#0F172A] border border-slate-800 text-xs text-white"
                    />
                  </div>
                  <select
                    value={bizStatusFilter}
                    onChange={(e) => setBizStatusFilter(e.target.value)}
                    className="h-8 px-2.5 rounded-lg bg-[#0F172A] border border-slate-800 text-xs text-white"
                  >
                    <option value="">All Statuses</option>
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                    <option value="Suspended">Suspended</option>
                  </select>
                </div>

                <div className="rounded-lg bg-[#0F172A] border border-slate-800 overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800 text-[11px]">
                      <tr>
                        <th className="px-3 py-2 font-medium">Business</th>
                        <th className="px-3 py-2 font-medium">Owner</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Branches</th>
                        <th className="px-3 py-2 font-medium">Devices (On/Off/Lim)</th>
                        <th className="px-3 py-2 font-medium">Features</th>
                        <th className="px-3 py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {bizList.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-800/30">
                          <td className="px-3 py-2">
                            <div className="font-semibold text-white">{b.name}</div>
                            <div className="font-mono text-[10px] text-slate-500">{b.businessCode} · {b.category}</div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="text-slate-200">{b.ownerName || '—'}</div>
                            <div className="text-[11px] text-slate-500">{b.phone || b.email}</div>
                          </td>
                          <td className="px-3 py-2"><StatusPill status={b.status} /></td>
                          <td className="px-3 py-2 text-slate-300 tabular-nums">
                            <div>{b.activeBranchCount ?? 1} / {b.branchLimit ?? 5} active</div>
                            {(b.inactiveBranchCount ?? 0) > 0 && (
                              <div className="text-[10px] text-amber-400">{b.inactiveBranchCount} inactive</div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-slate-300 tabular-nums">
                            <div>{b.deviceCount} / {b.deviceLimit ?? 10} reg</div>
                            <div className="text-[10px] text-slate-400">
                              <span className="text-emerald-400">{b.activeDevices ?? 0} on</span> · {b.offlineDevices ?? 0} off
                              {(b.pendingApprovals ?? 0) > 0 && <span className="text-amber-400"> · {b.pendingApprovals} pend</span>}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-slate-300 tabular-nums">
                            {b.enabledFeaturesCount} / {b.totalFeaturesCount}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => void openBusinessDetail(b.id, 'branches')}
                              className="px-2 py-1 rounded bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                            >
                              Branches
                            </button>
                            <button
                              type="button"
                              onClick={() => void openBusinessDetail(b.id, 'overview')}
                              className="px-2 py-1 rounded bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
                            >
                              Manage
                            </button>
                            <button
                              type="button"
                              onClick={() => void openBusinessDetail(b.id, 'features')}
                              className="px-2 py-1 rounded bg-blue-600/20 border border-blue-500/30 text-blue-300 cursor-pointer"
                            >
                              Features
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Features Matrix Tab */}
            {tab === 'features' && (
              <div className="space-y-3">
                <div>
                  <h2 className="font-headline text-lg sm:text-xl font-bold text-white">Platform Feature Adoption</h2>
                  <p className="text-xs text-slate-400">Select any business in the Businesses tab to toggle its 20 individual features or apply presets.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {adoption.map((f) => {
                    const pct = f.totalBusinesses > 0 ? Math.round((f.enabledCount / f.totalBusinesses) * 100) : 0;
                    return (
                      <div key={f.key} className="p-3 rounded-lg bg-[#0F172A] border border-slate-800 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold text-white">{f.name}</div>
                          <span className="text-[10px] text-slate-500">{f.category}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {f.enabledCount} / {f.totalBusinesses} businesses ({pct}%)
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div className="h-full bg-blue-500 rounded-full" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Global Audit Logs Tab */}
            {tab === 'audit' && (
              <div className="rounded-lg bg-[#0F172A] border border-slate-800 overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800 text-[11px]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Action</th>
                      <th className="px-3 py-2 font-medium">Admin</th>
                      <th className="px-3 py-2 font-medium">Target Business</th>
                      <th className="px-3 py-2 font-medium">IP</th>
                      <th className="px-3 py-2 font-medium">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {auditLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2 font-mono text-blue-400">{l.action}</td>
                        <td className="px-3 py-2 text-slate-300">{l.adminEmail}</td>
                        <td className="px-3 py-2 text-white">{l.targetBusinessName || '—'}</td>
                        <td className="px-3 py-2 text-slate-500 font-mono text-[11px]">{l.ipAddress || '—'}</td>
                        <td className="px-3 py-2 text-slate-400">{new Date(l.createdAt).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Security / MFA Tab */}
            {tab === 'security' && (
              <div className="max-w-lg p-5 rounded-xl bg-[#0F172A] border border-slate-800 space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold text-white">Two-Factor Authentication (TOTP MFA)</div>
                    <p className="text-slate-400 mt-0.5">Protect your Super Admin account with any authenticator app.</p>
                  </div>
                  <StatusPill status={admin.mfaEnabled ? 'Active' : 'Inactive'} />
                </div>

                {admin.mfaEnabled ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminFetch('/api/admin/auth/mfa/disable', { method: 'POST' });
                      if (res.ok) {
                        setAdmin({ ...admin, mfaEnabled: false });
                        notify('ok', 'MFA disabled.');
                      }
                    }}
                    className="px-3.5 py-2 rounded-lg bg-red-600/20 border border-red-500/40 text-red-300 cursor-pointer"
                  >
                    Disable MFA
                  </button>
                ) : !mfaSetupSecret ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await adminFetch('/api/admin/auth/mfa/setup', { method: 'POST' });
                      if (res.ok) {
                        const j = await res.json();
                        setMfaSetupSecret(j.secret);
                        setMfaSetupUri(j.otpauthUrl);
                      }
                    }}
                    className="px-3.5 py-2 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer"
                  >
                    Enable TOTP MFA
                  </button>
                ) : (
                  <div className="space-y-3 p-3 rounded-lg bg-slate-900 border border-slate-700">
                    <div>
                      <div className="text-slate-400">Secret Key (enter in Google Authenticator / Authy):</div>
                      <div className="font-mono text-white text-sm select-all mt-1">{mfaSetupSecret}</div>
                    </div>
                    <div className="text-[10px] text-slate-500 break-all">{mfaSetupUri}</div>
                    <div className="flex gap-2">
                      <input
                        value={mfaConfirmCode}
                        onChange={(e) => setMfaConfirmCode(e.target.value)}
                        placeholder="Enter 6-digit code"
                        className="flex-1 h-9 px-3 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await adminFetch('/api/admin/auth/mfa/enable', {
                            method: 'POST',
                            body: JSON.stringify({ code: mfaConfirmCode }),
                          });
                          if (res.ok) {
                            setAdmin({ ...admin, mfaEnabled: true });
                            setMfaSetupSecret('');
                            setMfaSetupUri('');
                            setMfaConfirmCode('');
                            notify('ok', 'MFA enabled and verified.');
                          } else {
                            notify('err', 'Invalid 6-digit code.');
                          }
                        }}
                        className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                      >
                        Verify
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* New Business Tenant Modal */}
      {showCreateBiz && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          onMouseDown={(e) => e.target === e.currentTarget && setShowCreateBiz(false)}
        >
          <form
            onSubmit={(e) => void handleCreateBusiness(e)}
            className="w-full max-w-lg bg-[#0F172A] border border-slate-800 rounded-xl p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Create New Business Tenant</h3>
              <button type="button" onClick={() => setShowCreateBiz(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-slate-400">Business Name *</label>
                <input required value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
              </div>
              <div>
                <label className="block mb-1 text-slate-400">Category</label>
                <input value={createForm.category} onChange={(e) => setCreateForm({ ...createForm, category: e.target.value })} className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
              </div>
              <div>
                <label className="block mb-1 text-slate-400">Owner Name *</label>
                <input required value={createForm.ownerName} onChange={(e) => setCreateForm({ ...createForm, ownerName: e.target.value })} className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
              </div>
              <div>
                <label className="block mb-1 text-slate-400">Owner Email *</label>
                <input type="email" required value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
              </div>
              <div>
                <label className="block mb-1 text-slate-400">Phone</label>
                <input value={createForm.phone} onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })} className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
              </div>
              <div>
                <label className="block mb-1 text-slate-400">City</label>
                <input value={createForm.city} onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })} className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white" />
              </div>
              <div className="sm:col-span-2">
                <label className="block mb-1 text-slate-400">Initial Feature Preset</label>
                <select
                  value={createForm.presetId}
                  onChange={(e) => setCreateForm({ ...createForm, presetId: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg bg-slate-900 border border-slate-700 text-white"
                >
                  {FEATURE_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {p.description}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCreateBiz(false)} className="px-3 py-2 rounded-lg text-slate-300 cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={createBusy} className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50">
                {createBusy ? 'Creating…' : 'Create Business'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
