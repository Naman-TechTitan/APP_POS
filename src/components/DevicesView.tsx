import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Edit3,
  Eye,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Tablet,
  Unplug,
  X,
} from 'lucide-react';
import { isManagerOrAboveRole, isOwnerRole } from '../config/roles';
import { authFetch } from '../lib/firebase';
import type { Branch, Device, DeviceActivityLog, DevicePairingRequest } from '../types';
import { formatDateTime } from '../utils/format';
import { getDeviceKey } from '../utils/offlineQueue';
import { ConfirmDialog, EmptyState, PageHeader, QRCodeImage, StatusBadge } from './ui/Primitives';

interface DevicesViewProps {
  devices: Device[];
  branches: Branch[];
  connectedClients: number;
  userRole: string;
  onRefreshHeartbeat: () => Promise<void>;
  onOpenScanPairing?: () => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

interface PairingSession {
  requestId: number;
  method: 'qr';
  pairingQrPayload: string;
  pairingCode?: string;
  expiresAt: string;
  ttlSeconds: number;
  assignedRole: string;
}

interface DeviceDashboardStats {
  activeConnections: number;
  registeredDevices: number;
  offlineDevices: number;
  pendingPairingRequests: number;
}

const ASSIGNABLE_ROLES = ['Cashier', 'Store Manager', 'Inventory Clerk', 'Accountant'] as const;

function DeviceIcon({ type }: { type: string }) {
  const lower = type.toLowerCase();
  if (lower.includes('phone') || lower.includes('mobile') || lower.includes('android')) {
    return <Smartphone className="w-5 h-5" />;
  }
  if (lower.includes('tablet') || lower.includes('ipad')) {
    return <Tablet className="w-5 h-5" />;
  }
  if (lower.includes('laptop') || lower.includes('desktop') || lower.includes('web') || lower.includes('mac') || lower.includes('windows')) {
    return <Laptop className="w-5 h-5" />;
  }
  return <Cpu className="w-5 h-5" />;
}

export function DevicesView({
  devices: fallbackDevices,
  branches,
  connectedClients,
  userRole,
  onRefreshHeartbeat,
  onOpenScanPairing,
  onToast,
}: DevicesViewProps) {
  const [devices, setDevices] = useState<Device[]>(fallbackDevices);
  const [pairingRequests, setPairingRequests] = useState<DevicePairingRequest[]>([]);
  const [deviceLimit, setDeviceLimit] = useState(10);
  const [stats, setStats] = useState<DeviceDashboardStats>({
    activeConnections: Math.max(0, connectedClients),
    registeredDevices: fallbackDevices.filter((d) => !d.isRevoked).length,
    offlineDevices: fallbackDevices.filter((d) => !d.isRevoked && !d.online).length,
    pendingPairingRequests: 0,
  });
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Modals
  const [showConnect, setShowConnect] = useState(false);
  const [connectRole, setConnectRole] = useState<(typeof ASSIGNABLE_ROLES)[number]>('Cashier');
  const [connectBranchId, setConnectBranchId] = useState<number>(branches[0]?.id ?? 0);
  const [creatingPair, setCreatingPair] = useState(false);
  const [pairingSession, setPairingSession] = useState<PairingSession | null>(null);
  const [pairCopied, setPairCopied] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());

  const [renameTarget, setRenameTarget] = useState<Device | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renameType, setRenameType] = useState('');
  const [renaming, setRenaming] = useState(false);

  const [detailTarget, setDetailTarget] = useState<Device | null>(null);

  const [activityTarget, setActivityTarget] = useState<Device | null>(null);
  const [activityLogs, setActivityLogs] = useState<DeviceActivityLog[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  const [disconnectTarget, setDisconnectTarget] = useState<Device | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<Device | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [reconnectingId, setReconnectingId] = useState<number | null>(null);
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [approvalBusyId, setApprovalBusyId] = useState<number | null>(null);
  const [approvalRoles, setApprovalRoles] = useState<Record<number, string>>({});

  const currentDeviceKey = getDeviceKey();
  const canManage = isManagerOrAboveRole(userRole);
  const isOwner = isOwnerRole(userRole);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/devices');
      if (!res.ok) return;
      const json = await res.json();
      setDevices(json.devices ?? []);
      setPairingRequests(json.pairingRequests ?? []);
      setDeviceLimit(json.deviceLimit ?? 10);
      if (json.stats) {
        setStats(json.stats);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard, connectedClients, fallbackDevices.length]);

  useEffect(() => {
    if (!pairingSession) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pairingSession]);

  // Live poll while Connect New Device modal has an active pairing session
  useEffect(() => {
    if (!showConnect || !pairingSession) return;
    const poll = setInterval(async () => {
      try {
        const res = await authFetch('/api/devices');
        if (!res.ok) return;
        const json = await res.json();
        setDevices(json.devices ?? []);
        setPairingRequests(json.pairingRequests ?? []);
        if (json.stats) setStats(json.stats);
      } catch {
        // silent retry
      }
    }, 2000);
    return () => clearInterval(poll);
  }, [showConnect, pairingSession]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onRefreshHeartbeat();
      await loadDashboard();
      onToast('success', 'Device synced', 'Real-time status refreshed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleCreatePairing = async () => {
    setCreatingPair(true);
    setPairingSession(null);
    try {
      const res = await authFetch('/api/devices/pair/create', {
        method: 'POST',
        body: JSON.stringify({
          method: 'qr',
          assignedRole: connectRole,
          assignedBranchId: connectBranchId || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', 'Pairing failed', json?.error || 'Could not create pairing QR.');
        return;
      }
      setPairingSession(json as PairingSession);
      setNowTick(Date.now());
      void loadDashboard();
    } catch {
      onToast('error', 'Pairing failed', 'Network error while creating pairing QR.');
    } finally {
      setCreatingPair(false);
    }
  };

  const handleApprove = async (req: DevicePairingRequest) => {
    setApprovalBusyId(req.id);
    try {
      const res = await authFetch(`/api/devices/pair/${req.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({
          assignedRole: approvalRoles[req.id] || req.assignedRole || 'Cashier',
          assignedBranchId: req.assignedBranchId || branches[0]?.id,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        onToast('error', 'Approval failed', json?.error || 'Could not approve device.');
        return;
      }
      onToast('success', 'Device approved', `${req.requestedDeviceName || 'Device'} can now access your workspace.`);
      await loadDashboard();
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleReject = async (req: DevicePairingRequest) => {
    setApprovalBusyId(req.id);
    try {
      const res = await authFetch(`/api/devices/pair/${req.id}/reject`, { method: 'POST' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        onToast('error', 'Rejection failed', json?.error || 'Could not reject request.');
        return;
      }
      onToast('info', 'Request rejected', 'Pairing request has been declined.');
      await loadDashboard();
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameName.trim()) return;
    setRenaming(true);
    try {
      const res = await authFetch(`/api/devices/${renameTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: renameName.trim(), type: renameType.trim() || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Rename failed', json?.error || 'Could not update device.');
        return;
      }
      setRenameTarget(null);
      onToast('success', 'Device updated', `Renamed to "${renameName.trim()}".`);
      await loadDashboard();
    } finally {
      setRenaming(false);
    }
  };

  const openActivity = async (dev: Device) => {
    setActivityTarget(dev);
    setActivityLoading(true);
    setActivityLogs([]);
    try {
      const res = await authFetch(`/api/devices/${dev.id}/activity`);
      if (res.ok) {
        const json = await res.json();
        setActivityLogs(json.logs ?? []);
      }
    } finally {
      setActivityLoading(false);
    }
  };

  const handleDisconnect = async () => {
    if (!disconnectTarget) return;
    setActionBusy(true);
    try {
      const res = await authFetch(`/api/devices/${disconnectTarget.id}/disconnect`, { method: 'POST' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        onToast('error', 'Disconnect failed', json?.error || 'Could not disconnect device.');
        return;
      }
      onToast('success', 'Device disconnected', `${disconnectTarget.name} session closed.`);
      setDisconnectTarget(null);
      await loadDashboard();
    } finally {
      setActionBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setActionBusy(true);
    try {
      const res = await authFetch(`/api/devices/${revokeTarget.id}/revoke`, { method: 'POST' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        onToast('error', 'Revoke failed', json?.error || 'Could not revoke device.');
        return;
      }
      onToast('success', 'Device revoked', `${revokeTarget.name} can no longer access this business.`);
      setRevokeTarget(null);
      await loadDashboard();
    } finally {
      setActionBusy(false);
    }
  };

  const handleReconnect = async (dev: Device) => {
    setReconnectingId(dev.id);
    try {
      const res = await authFetch(`/api/devices/${dev.id}/reconnect`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Reconnect failed', json?.error || 'Could not reconnect device.');
        return;
      }
      onToast('success', 'Device re-enabled', `${dev.name} can now reconnect and sync with your workspace.`);
      await loadDashboard();
    } finally {
      setReconnectingId(null);
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setPairCopied(true);
      setTimeout(() => setPairCopied(false), 1800);
    } catch {
      onToast('error', 'Copy failed', 'Clipboard permission unavailable.');
    }
  };

  const pendingApprovals = pairingRequests.filter((p) => p.status === 'pending_approval');
  const activePairingCodes = pairingRequests.filter((p) => p.status === 'pending_scan');

  const activeSessionRequest = pairingSession
    ? pairingRequests.find((p) => p.id === pairingSession.requestId) ?? null
    : null;
  const remainingSeconds = pairingSession
    ? Math.max(0, Math.floor((new Date(pairingSession.expiresAt).getTime() - nowTick) / 1000))
    : 0;
  const remainingFormatted = `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`;

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header */}
      <PageHeader
        title="Devices & Multi-Device Sync"
        subtitle="SmartBill-to-SmartBill pairing for Android, iOS, tablets, Windows, and macOS with 2-minute QR approval."
        actions={
          <>
            <button
              type="button"
              disabled={syncing || loading}
              onClick={() => void handleSync()}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing || loading ? 'animate-spin' : ''}`} />
              Sync
            </button>
            {onOpenScanPairing && (
              <button
                type="button"
                onClick={onOpenScanPairing}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-100 dark:hover:bg-blue-500/20 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Camera className="w-3.5 h-3.5" />
                Scan QR
              </button>
            )}
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setPairingSession(null);
                  setConnectBranchId(branches[0]?.id ?? 0);
                  setShowConnect(true);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Connect Device
              </button>
            )}
          </>
        }
      />

      {/* Distinct KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Connections</div>
          <div className="flex items-baseline gap-1.5 mt-0.5 leading-snug">
            <span className="font-headline text-lg sm:text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {stats.activeConnections}
            </span>
            <span className="text-[10px] text-slate-400">live WS</span>
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Registered Devices</div>
          <div className="flex items-baseline gap-1.5 mt-0.5 leading-snug">
            <span className="font-headline text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums">
              {stats.registeredDevices}
            </span>
            <span className="text-[11px] text-slate-400 font-mono">/ {deviceLimit}</span>
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Offline Devices</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-slate-600 dark:text-slate-300 tabular-nums mt-0.5 leading-snug">
            {stats.offlineDevices}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Pending Approvals</div>
          <div
            className={`font-headline text-lg sm:text-xl font-bold tabular-nums mt-0.5 leading-snug ${
              pendingApprovals.length > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-white'
            }`}
          >
            {pendingApprovals.length}
          </div>
        </div>
      </div>

      {/* Pending Pairing Approvals */}
      {canManage && pendingApprovals.length > 0 && (
        <section className="bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg p-3.5 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <h2 className="font-headline text-xs font-semibold">
              Pending Device Pairing Requests ({pendingApprovals.length})
            </h2>
          </div>
          <div className="space-y-2">
            {pendingApprovals.map((req) => (
              <div
                key={req.id}
                className="bg-white dark:bg-[#111827] border border-amber-200/80 dark:border-slate-700 rounded-lg p-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5"
              >
                <div className="space-y-0.5 text-xs">
                  <div className="font-semibold text-xs text-slate-900 dark:text-white">
                    {req.requestedDeviceName || 'New Device'}{' '}
                    <span className="text-[11px] font-normal text-slate-500">({req.requestedDeviceType})</span>
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">
                    Requested by <strong>{req.requestedByName}</strong> ({req.requestedByEmail})
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    {[req.requestedOs, req.requestedBrowser, req.requestedIp].filter(Boolean).join(' · ')} ·{' '}
                    Expires {formatDateTime(req.expiresAt)}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isOwner ? (
                    <>
                      <select
                        value={approvalRoles[req.id] || req.assignedRole || 'Cashier'}
                        onChange={(e) => setApprovalRoles((prev) => ({ ...prev, [req.id]: e.target.value }))}
                        aria-label="Assign role"
                        className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      >
                        {ASSIGNABLE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={approvalBusyId === req.id}
                        onClick={() => void handleReject(req)}
                        className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer disabled:opacity-50"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={approvalBusyId === req.id}
                        onClick={() => void handleApprove(req)}
                        className="inline-flex items-center gap-1 h-8 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {approvalBusyId === req.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        Approve
                      </button>
                    </>
                  ) : (
                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 px-2.5 py-1 rounded-md bg-amber-100/70 dark:bg-amber-500/20">
                      Awaiting Owner Approval
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Active unused pairing codes */}
      {canManage && activePairingCodes.length > 0 && (
        <div className="bg-blue-50/60 dark:bg-blue-500/10 border border-blue-200/80 dark:border-blue-500/30 rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-blue-800 dark:text-blue-300">
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>
              <strong>{activePairingCodes.length}</strong> active single-use pairing QR invite(s) waiting to be scanned.
            </span>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px] font-mono text-blue-700 dark:text-blue-300">
            {activePairingCodes.slice(0, 3).map((pc) => (
              <span key={pc.id}>QR · {pc.assignedRole}</span>
            ))}
          </div>
        </div>
      )}

      {/* Branch Filter Toolbar */}
      {branches.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label htmlFor="device-branch-filter" className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Filter by Branch
            </label>
            <select
              id="device-branch-filter"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="all">All Branches ({devices.length})</option>
              {branches.map((br) => {
                const count = devices.filter((d) => d.branchId === br.id).length;
                return (
                  <option key={br.id} value={String(br.id)}>
                    {br.branchCode ? `${br.branchCode} · ` : ''}{br.name} ({count})
                  </option>
                );
              })}
            </select>
          </div>
          <span className="text-[11px] text-slate-400 tabular-nums">
            Showing {branchFilter === 'all' ? devices.length : devices.filter((d) => String(d.branchId) === branchFilter).length} of {devices.length} devices
          </span>
        </div>
      )}

      {/* Registered Devices List */}
      {(() => {
        const visibleDevices =
          branchFilter === 'all'
            ? devices
            : devices.filter((d) => String(d.branchId) === branchFilter);
        if (visibleDevices.length === 0) {
          return (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg">
              <EmptyState
                icon={Cpu}
                title={devices.length === 0 ? 'No devices registered yet' : 'No devices in this branch'}
                description={
                  devices.length === 0
                    ? 'Sync this terminal or generate a QR pairing code to connect another POS counter.'
                    : 'Choose another branch or pair a terminal to this branch.'
                }
                actionLabel={devices.length === 0 ? 'Sync This Device' : 'Show All Branches'}
                onAction={() => (devices.length === 0 ? void handleSync() : setBranchFilter('all'))}
              />
            </div>
          );
        }
        return (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {visibleDevices.map((dev) => {
            const isThisDevice = dev.deviceKey === currentDeviceKey;
            const branchObj = branches.find((b) => b.id === dev.branchId);
            const branchName = branchObj
              ? `${branchObj.name}${branchObj.branchCode ? ` (${branchObj.branchCode})` : ''}`
              : undefined;
            const isDisconnectedOrRevoked =
              dev.isRevoked ||
              String(dev.status || '').toLowerCase() === 'disconnected' ||
              String(dev.syncStatus || '').toLowerCase() === 'disconnected';
            return (
              <article
                key={dev.id}
                className={`bg-white dark:bg-[#111827] border rounded-lg p-3.5 flex flex-col gap-2.5 transition-colors ${
                  dev.isRevoked
                    ? 'border-red-200/70 dark:border-red-500/30 opacity-75'
                    : isThisDevice
                    ? 'border-blue-200 dark:border-blue-500/40'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        dev.isRevoked
                          ? 'bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400'
                          : dev.online
                          ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <DeviceIcon type={dev.type} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h2 className="font-semibold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                          {dev.name}
                        </h2>
                        {isThisDevice && (
                          <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                            · This device
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {[dev.type, dev.os, dev.browser].filter(Boolean).join(' · ')}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400 mt-0.5">
                        {dev.employeeName && <span>{dev.employeeName}</span>}
                        {branchName && <span>· {branchName}</span>}
                        {dev.ipAddress && <span className="font-mono">· {dev.ipAddress}</span>}
                        <span>· {formatDateTime(dev.lastSyncedAt)}</span>
                      </div>
                    </div>
                  </div>
                  <StatusBadge status={dev.status} />
                </div>

                {/* Actions */}
                <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setDetailTarget(dev)}
                    className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Eye className="w-3 h-3" /> Details
                  </button>
                  <button
                    type="button"
                    onClick={() => void openActivity(dev)}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Activity className="w-3 h-3" /> Activity
                  </button>
                  {canManage && !dev.isRevoked && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget(dev);
                          setRenameName(dev.name);
                          setRenameType(dev.type);
                        }}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" /> Rename
                      </button>
                      {!isThisDevice && (
                        <button
                          type="button"
                          onClick={() => setDisconnectTarget(dev)}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                        >
                          <Unplug className="w-3 h-3" /> Disconnect
                        </button>
                      )}
                    </>
                  )}
                  {canManage && isDisconnectedOrRevoked && (
                    <button
                      type="button"
                      disabled={reconnectingId === dev.id}
                      onClick={() => void handleReconnect(dev)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {reconnectingId === dev.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3 h-3" />
                      )}
                      Reconnect
                    </button>
                  )}
                  {isOwner && !dev.isRevoked && !isThisDevice && (
                    <button
                      type="button"
                      onClick={() => setRevokeTarget(dev)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-red-200 dark:border-red-500/30 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer ml-auto"
                    >
                      <Ban className="w-3 h-3" /> Revoke
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        );
      })()}

      {/* Connect New Device Modal */}
      {showConnect && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowConnect(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md p-4 space-y-3 animate-sb-modal">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-headline text-base font-bold text-slate-900 dark:text-white">
                  Pair New Device (SmartBill App Only)
                </h2>
                <p className="text-xs text-slate-500">
                  Single-use SmartBill QR expires automatically after 2 minutes.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowConnect(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!pairingSession ? (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      Default Role
                    </label>
                    <select
                      value={connectRole}
                      onChange={(e) => setConnectRole(e.target.value as (typeof ASSIGNABLE_ROLES)[number])}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      Branch
                    </label>
                    <select
                      value={connectBranchId}
                      onChange={(e) => setConnectBranchId(Number(e.target.value))}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Only SmartBill&apos;s built-in camera scanner can read this QR code (ordinary camera apps and web links are rejected). After scanning, the <strong>account owner</strong> must click <strong>Approve</strong> before the device gains access.
                </p>

                <button
                  type="button"
                  disabled={creatingPair}
                  onClick={() => void handleCreatePairing()}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {creatingPair ? <Loader2 className="w-4 h-4 animate-spin" /> : <QrCode className="w-4 h-4" />}
                  Generate 2-Minute Pairing QR
                </button>
              </div>
            ) : activeSessionRequest?.status === 'approved' ? (
              <div className="py-5 text-center space-y-3">
                <CheckCircle2 className="w-11 h-11 text-emerald-600 dark:text-emerald-400 mx-auto" />
                <div className="space-y-1">
                  <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
                    Device Connected &amp; Approved
                  </h3>
                  <p className="text-xs text-slate-500">
                    <strong>{activeSessionRequest.requestedDeviceName || 'New Device'}</strong> ({activeSessionRequest.requestedDeviceType}) is now paired with this business account.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConnect(false)}
                  className="w-full h-9 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Done
                </button>
              </div>
            ) : activeSessionRequest?.status === 'pending_approval' ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 p-4 space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-semibold">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    Pairing request detected
                  </div>
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {activeSessionRequest.requestedDeviceName || 'New Device'}{' '}
                    <span className="font-normal text-xs text-slate-500">
                      ({activeSessionRequest.requestedDeviceType})
                    </span>
                  </div>
                  <div className="text-slate-600 dark:text-slate-300">
                    {[activeSessionRequest.requestedOs, activeSessionRequest.requestedBrowser, activeSessionRequest.requestedByEmail]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                {isOwner ? (
                  <div className="space-y-2.5">
                    <select
                      value={approvalRoles[activeSessionRequest.id] || activeSessionRequest.assignedRole || 'Cashier'}
                      onChange={(e) =>
                        setApprovalRoles((prev) => ({ ...prev, [activeSessionRequest.id]: e.target.value }))
                      }
                      aria-label="Assign role"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      {ASSIGNABLE_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={approvalBusyId === activeSessionRequest.id}
                        onClick={() => void handleReject(activeSessionRequest)}
                        className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer disabled:opacity-50"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={approvalBusyId === activeSessionRequest.id}
                        onClick={() => void handleApprove(activeSessionRequest)}
                        className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {approvalBusyId === activeSessionRequest.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        Approve Device
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-center text-amber-700 dark:text-amber-300">
                    Ask the Account Owner to approve this device from Devices.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-4 text-center">
                {/* Both QR Code and 6-Digit Manual Code displayed together */}
                <div className="flex flex-col items-center gap-2.5">
                  <div
                    className={`p-3 bg-white rounded-xl border border-slate-200 inline-block ${
                      remainingSeconds === 0 ? 'opacity-25 grayscale' : ''
                    }`}
                  >
                    <QRCodeImage value={pairingSession.pairingQrPayload} size={208} />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    {remainingSeconds > 0 ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                        <span>Waiting for device to scan...</span>
                      </>
                    ) : (
                      <span className="text-red-600 dark:text-red-400 font-medium">
                        QR expired — tap Refresh QR to generate a new one
                      </span>
                    )}
                  </div>
                </div>

                {pairingSession.pairingCode && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div className="text-left">
                      <div className="text-[10px] uppercase tracking-wider font-medium text-slate-400">
                        Manual 6-Digit Code
                      </div>
                      <div
                        className={`font-mono text-xl font-bold tracking-[0.25em] text-slate-900 dark:text-white ${
                          remainingSeconds === 0 ? 'opacity-30 line-through' : ''
                        }`}
                      >
                        {pairingSession.pairingCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={remainingSeconds === 0}
                      onClick={() => void copyText(pairingSession.pairingCode || '')}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium cursor-pointer disabled:opacity-40"
                    >
                      {pairCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {pairCopied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}

                <div className="bg-slate-50 dark:bg-slate-800/70 rounded-xl px-3 py-2 flex items-center justify-between text-[11px]">
                  <span className="text-slate-500">
                    Role: <strong className="text-slate-700 dark:text-slate-200">{pairingSession.assignedRole}</strong> · Single-use
                  </span>
                  <span className="font-mono font-bold">
                    {remainingSeconds > 0 ? (
                      <span className={remainingSeconds <= 30 ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400'}>
                        {remainingFormatted}
                      </span>
                    ) : (
                      <span className="text-red-600 dark:text-red-400">Expired</span>
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowConnect(false)}
                    className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreatePairing()}
                    disabled={creatingPair}
                    className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${creatingPair ? 'animate-spin' : ''}`} />
                    Refresh QR
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
        >
          <form
            onSubmit={(e) => void handleRenameSubmit(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-sm p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-sm font-semibold">Rename Device</h3>
              <button type="button" onClick={() => setRenameTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Device Name</label>
              <input
                required
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
                placeholder="e.g. Billing Counter 1"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Device Type</label>
              <select
                value={renameType}
                onChange={(e) => setRenameType(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {['POS Terminal', 'Desktop', 'Laptop', 'Tablet', 'Phone', 'Secondary Counter'].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={renaming}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {renaming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Details Modal */}
      {detailTarget && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDetailTarget(null);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-sm font-semibold">{detailTarget.name}</h3>
              <button type="button" onClick={() => setDetailTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <dl className="grid grid-cols-2 gap-y-2.5 gap-x-4">
              <dt className="text-slate-400">Status</dt>
              <dd><StatusBadge status={detailTarget.status} /></dd>
              <dt className="text-slate-400">Type</dt>
              <dd className="font-medium text-slate-900 dark:text-white">{detailTarget.type}</dd>
              <dt className="text-slate-400">Operating System</dt>
              <dd className="font-medium">{detailTarget.os || '—'}</dd>
              <dt className="text-slate-400">Browser</dt>
              <dd className="font-medium">{detailTarget.browser || '—'}</dd>
              <dt className="text-slate-400">Employee</dt>
              <dd className="font-medium">{detailTarget.employeeName || '—'}</dd>
              <dt className="text-slate-400">IP Address</dt>
              <dd className="font-mono">{detailTarget.ipAddress || '—'}</dd>
              <dt className="text-slate-400">First Connected</dt>
              <dd className="font-mono">{detailTarget.firstConnectedAt ? formatDateTime(detailTarget.firstConnectedAt) : '—'}</dd>
              <dt className="text-slate-400">Last Active</dt>
              <dd className="font-mono">{detailTarget.lastActiveAt ? formatDateTime(detailTarget.lastActiveAt) : '—'}</dd>
              <dt className="text-slate-400">Last Synced</dt>
              <dd className="font-mono">{formatDateTime(detailTarget.lastSyncedAt)}</dd>
              <dt className="text-slate-400">Device Key</dt>
              <dd className="font-mono text-[11px] truncate">{detailTarget.deviceKey}</dd>
            </dl>
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Activity Logs Modal */}
      {activityTarget && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setActivityTarget(null);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-lg max-h-[80vh] flex flex-col overflow-hidden text-xs">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-headline text-sm font-semibold">Activity Log — {activityTarget.name}</h3>
                <p className="text-[11px] text-slate-400">Pairing, sync, rename, disconnect &amp; revocation events</p>
              </div>
              <button type="button" onClick={() => setActivityTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 overflow-y-auto flex-1">
              {activityLoading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading activity...
                </div>
              ) : activityLogs.length === 0 ? (
                <div className="py-10 text-center text-slate-400">No activity recorded for this device yet.</div>
              ) : (
                <div className="space-y-2.5">
                  {activityLogs.map((log) => (
                    <div
                      key={log.id}
                      className="border border-slate-100 dark:border-slate-800 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{log.action}</div>
                        {log.details && (
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-xs">
                            {Object.entries(log.details)
                              .map(([k, v]) => `${k}: ${String(v)}`)
                              .join(' · ')}
                          </div>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(disconnectTarget)}
        title="Disconnect this device?"
        description={`${disconnectTarget?.name ?? ''} will be disconnected from live sync immediately and asked to reconnect.`}
        confirmLabel="Disconnect"
        loading={actionBusy}
        onCancel={() => setDisconnectTarget(null)}
        onConfirm={() => void handleDisconnect()}
      />

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title="Permanently revoke device access?"
        description={`${revokeTarget?.name ?? ''} will immediately be blocked from both REST APIs and real-time sync.`}
        confirmLabel="Revoke Access"
        destructive
        loading={actionBusy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => void handleRevoke()}
      />
    </div>
  );
}
