import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  KeyRound,
  Loader2,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { CANONICAL_ROLES, canViewBranchReports, isOrgAdminRole } from '../config/roles';
import { authFetch } from '../lib/firebase';
import type {
  Branch,
  BranchPairingRequest,
  BranchStockTransfer,
  BranchUser,
  ConsolidatedBranchRow,
  Product,
  SharedDataConfig,
} from '../types';
import { formatDateTime, formatINR } from '../utils/format';
import { getDeviceKey } from '../utils/offlineQueue';
import { QRScannerModal } from './QRScannerModal';
import { ConfirmDialog, EmptyState, PageHeader, QRCodeImage, StatusBadge } from './ui/Primitives';

interface BranchesViewProps {
  branches: Branch[];
  activeBranchId: number;
  products: Product[];
  businessCode?: string;
  userRole: string;
  onSwitchBranch: (branchId: number) => void;
  onRefreshWorkspace: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

type BranchTab = 'branches' | 'approvals' | 'transfers' | 'access' | 'sharing' | 'report';

interface BranchPairSession {
  requestId: number;
  branchName: string;
  pairingQrPayload: string;
  pairingCode: string;
  expiresAt: string;
  ttlSeconds: number;
}

interface ConsolidatedTotals {
  invoicesCount: number;
  totalSales: number;
  cashCollected: number;
  upiCollected: number;
  cardCollected?: number;
  outstandingAmount?: number;
  expensesTotal: number;
  stockUnits: number;
  stockValue: number;
  deviceCount: number;
  onlineDeviceCount: number;
}

interface BranchInventoryRow {
  productId: number;
  name: string;
  sku: string;
  combinedQty: number;
  stockValue: number;
  byBranch: Record<number, number>;
}

interface CustomerHistoryRow {
  customerId: number;
  name: string;
  phone: string;
  invoicesCount: number;
  totalSpent: number;
  udhaarBalance: number;
  branchesVisited: string[];
  lastDate: string;
}

interface AvailableBizUser {
  id: number;
  displayName: string;
  email: string;
  role: string;
}

const DEFAULT_SHARED_CONFIG: SharedDataConfig = {
  shareCatalog: true,
  shareCustomers: true,
  shareSuppliers: true,
  sharePricing: true,
  shareSettings: true,
};

export function BranchesView({
  branches: initialBranches,
  activeBranchId,
  products,
  businessCode,
  userRole,
  onSwitchBranch,
  onRefreshWorkspace,
  onToast,
}: BranchesViewProps) {
  const isOrgAdmin = isOrgAdminRole(userRole);
  const canSeeReports = canViewBranchReports(userRole);

  const [tab, setTab] = useState<BranchTab>('branches');
  const [branches, setBranches] = useState<Branch[]>(initialBranches);
  const [branchLimit, setBranchLimit] = useState(5);
  const [totalBranchCount, setTotalBranchCount] = useState(initialBranches.length);
  const [activeBranchCount, setActiveBranchCount] = useState(
    initialBranches.filter((b) => (b.status || 'Active') === 'Active').length
  );
  const [sharedConfig, setSharedConfig] = useState<SharedDataConfig>(DEFAULT_SHARED_CONFIG);
  const [pairingRequests, setPairingRequests] = useState<BranchPairingRequest[]>([]);
  const [loading, setLoading] = useState(false);

  // Add Branch modal (Manual | QR/Code)
  const [showAdd, setShowAdd] = useState(false);
  const [addMode, setAddMode] = useState<'manual' | 'qr'>('manual');
  const [addForm, setAddForm] = useState({
    name: '',
    city: '',
    location: '',
    address: '',
    phone: '',
    managerName: '',
    gstin: '',
    status: 'Active' as 'Active' | 'Inactive',
  });
  const [addSaving, setAddSaving] = useState(false);
  const [pairSession, setPairSession] = useState<BranchPairSession | null>(null);
  const [pairCopied, setPairCopied] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());

  // Edit Branch modal
  const [editTarget, setEditTarget] = useState<Branch | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    city: '',
    location: '',
    address: '',
    phone: '',
    managerName: '',
    gstin: '',
    invoicePrefix: '',
    upiId: '',
    lowStockThreshold: 10,
    printerWidth: '80mm' as '58mm' | '80mm' | 'A4',
    useSharedPricing: true,
  });
  const [editSaving, setEditSaving] = useState(false);

  // Join / Connect Branch modal
  const [showJoin, setShowJoin] = useState(false);
  const [joinScannerOpen, setJoinScannerOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinPendingReq, setJoinPendingReq] = useState<{
    requestId: number;
    branchName: string;
    status: string;
    expiresAt: string;
  } | null>(null);

  // Status toggle confirmation
  const [toggleTarget, setToggleTarget] = useState<Branch | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [approvalBusyId, setApprovalBusyId] = useState<number | null>(null);

  // Transfers
  const [transfers, setTransfers] = useState<BranchStockTransfer[]>([]);
  const [transferForm, setTransferForm] = useState({
    fromBranchId: activeBranchId || initialBranches[0]?.id || 0,
    toBranchId: initialBranches.find((b) => b.id !== activeBranchId)?.id || 0,
    productId: products[0]?.id || 0,
    qty: 1,
    notes: '',
  });
  const [transferBusy, setTransferBusy] = useState(false);

  // Access & Roles
  const [accessBranchId, setAccessBranchId] = useState<number>(activeBranchId || initialBranches[0]?.id || 0);
  const [branchUsers, setBranchUsers] = useState<BranchUser[]>([]);
  const [availableUsers, setAvailableUsers] = useState<AvailableBizUser[]>([]);
  const [assignUserId, setAssignUserId] = useState<number>(0);
  const [assignRole, setAssignRole] = useState<string>('Branch Manager');
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessBusy, setAccessBusy] = useState(false);

  // Shared Config
  const [savingShared, setSavingShared] = useState(false);

  // Consolidated Report
  const [reportRows, setReportRows] = useState<ConsolidatedBranchRow[]>([]);
  const [reportTotals, setReportTotals] = useState<ConsolidatedTotals | null>(null);
  const [reportInventory, setReportInventory] = useState<BranchInventoryRow[]>([]);
  const [reportCustomers, setReportCustomers] = useState<CustomerHistoryRow[]>([]);
  const [reportBranchFilter, setReportBranchFilter] = useState<string>('all');
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');
  const [reportLoading, setReportLoading] = useState(false);

  const loadBranches = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/branches');
      if (!res.ok) return;
      const json = await res.json();
      setBranches(json.branches ?? []);
      setBranchLimit(json.branchLimit ?? 5);
      setTotalBranchCount(json.totalBranchCount ?? (json.branches?.length ?? 0));
      setActiveBranchCount(json.activeBranchCount ?? 0);
      if (json.sharedDataConfig) setSharedConfig(json.sharedDataConfig);
      setPairingRequests(json.pairingRequests ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTransfers = useCallback(async () => {
    const res = await authFetch('/api/branches/transfers');
    if (res.ok) {
      const json = await res.json();
      setTransfers(json.transfers ?? []);
    }
  }, []);

  const loadBranchUsers = useCallback(async (branchId: number) => {
    if (!branchId) return;
    setAccessLoading(true);
    try {
      const res = await authFetch(`/api/branches/${branchId}/users`);
      if (res.ok) {
        const json = await res.json();
        setBranchUsers(json.assignments ?? []);
        const avail = (json.availableUsers ?? []) as AvailableBizUser[];
        setAvailableUsers(avail);
        if (avail.length > 0) {
          setAssignUserId((prev) => (avail.some((u) => u.id === prev) ? prev : avail[0].id));
        }
      }
    } finally {
      setAccessLoading(false);
    }
  }, []);

  const loadConsolidatedReport = useCallback(async () => {
    if (!canSeeReports) return;
    setReportLoading(true);
    try {
      const qs = new URLSearchParams();
      if (reportBranchFilter && reportBranchFilter !== 'all') qs.set('branchId', reportBranchFilter);
      if (reportFrom) qs.set('from', reportFrom);
      if (reportTo) qs.set('to', reportTo);
      const res = await authFetch(`/api/branches/consolidated-report${qs.toString() ? `?${qs.toString()}` : ''}`);
      if (res.ok) {
        const json = await res.json();
        setReportRows(json.branches ?? []);
        setReportTotals(json.totals ?? null);
        setReportInventory(json.branchInventory ?? []);
        setReportCustomers(json.customerHistory ?? []);
      }
    } finally {
      setReportLoading(false);
    }
  }, [canSeeReports, reportBranchFilter, reportFrom, reportTo]);

  useEffect(() => {
    void loadBranches();
  }, [loadBranches]);

  useEffect(() => {
    if (tab === 'transfers') void loadTransfers();
    if (tab === 'access' && accessBranchId) void loadBranchUsers(accessBranchId);
    if (tab === 'report') void loadConsolidatedReport();
  }, [tab, accessBranchId, loadTransfers, loadBranchUsers, loadConsolidatedReport]);

  // Countdown tick for active branch QR pairing session
  useEffect(() => {
    if (!pairSession) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pairSession]);

  // Poll pending approvals while pairing QR modal is open
  useEffect(() => {
    if (!showAdd || !pairSession) return;
    const poll = setInterval(() => {
      void loadBranches();
    }, 2200);
    return () => clearInterval(poll);
  }, [showAdd, pairSession, loadBranches]);

  // Poll claim status after scanning or entering 6-digit code
  useEffect(() => {
    if (!joinPendingReq || joinPendingReq.status === 'approved' || joinPendingReq.status === 'rejected') return;
    const poll = setInterval(async () => {
      try {
        const res = await authFetch(`/api/branches/pair/status/${joinPendingReq.requestId}`);
        if (!res.ok) return;
        const json = await res.json();
        setJoinPendingReq((prev) => (prev ? { ...prev, status: json.status } : null));
        if (json.status === 'approved') {
          onToast('success', 'Branch connected', `${json.branchName} has been approved and added.`);
          await loadBranches();
          await onRefreshWorkspace();
        }
      } catch {
        // silent retry
      }
    }, 2200);
    return () => clearInterval(poll);
  }, [joinPendingReq, loadBranches, onRefreshWorkspace, onToast]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addForm.name.trim()) return;
    setAddSaving(true);
    try {
      const endpoint = addMode === 'qr' ? '/api/branches/pair/create' : '/api/branches';
      const res = await authFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          ...addForm,
          location: addForm.location || addForm.city,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Branch action failed', json?.error || 'Could not create branch.');
        return;
      }
      if (addMode === 'qr') {
        setPairSession(json as BranchPairSession);
        setNowTick(Date.now());
        void loadBranches();
      } else {
        setShowAdd(false);
        setAddForm({
          name: '',
          city: '',
          location: '',
          address: '',
          phone: '',
          managerName: '',
          gstin: '',
          status: 'Active',
        });
        onToast('success', 'Branch created', `${json.branch?.branchCode ?? ''} ${json.branch?.name ?? ''} is ready.`);
        await loadBranches();
        await onRefreshWorkspace();
      }
    } finally {
      setAddSaving(false);
    }
  };

  const openEditModal = (br: Branch) => {
    setEditTarget(br);
    setEditForm({
      name: br.name,
      city: br.city || '',
      location: br.location || br.city || '',
      address: br.address || '',
      phone: br.phone || '',
      managerName: br.managerName || '',
      gstin: br.gstin || '',
      invoicePrefix: br.settings?.invoicePrefix || '',
      upiId: br.settings?.upiId || '',
      lowStockThreshold: br.settings?.lowStockThreshold ?? 10,
      printerWidth: (br.settings?.printerWidth as '58mm' | '80mm' | 'A4') || '80mm',
      useSharedPricing: br.settings?.useSharedPricing ?? true,
    });
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !editForm.name.trim()) return;
    setEditSaving(true);
    try {
      const res = await authFetch(`/api/branches/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name.trim(),
          city: editForm.city.trim(),
          location: editForm.location.trim(),
          address: editForm.address.trim(),
          phone: editForm.phone.trim(),
          managerName: editForm.managerName.trim(),
          gstin: editForm.gstin.trim().toUpperCase(),
          settings: {
            invoicePrefix: editForm.invoicePrefix.trim(),
            upiId: editForm.upiId.trim(),
            lowStockThreshold: Number(editForm.lowStockThreshold) || 0,
            printerWidth: editForm.printerWidth,
            useSharedPricing: editForm.useSharedPricing,
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Update failed', json?.error || 'Could not update branch.');
        return;
      }
      setEditTarget(null);
      onToast('success', 'Branch updated', `${editForm.name.trim()} details saved.`);
      await loadBranches();
      await onRefreshWorkspace();
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleBranchStatus = async () => {
    if (!toggleTarget) return;
    const nextStatus = (toggleTarget.status || 'Active') === 'Active' ? 'Inactive' : 'Active';
    setToggleBusy(true);
    try {
      const res = await authFetch(`/api/branches/${toggleTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Status update failed', json?.error || 'Could not change branch status.');
        return;
      }
      onToast('success', `Branch ${nextStatus.toLowerCase()}`, `${toggleTarget.name} is now ${nextStatus}.`);
      setToggleTarget(null);
      await loadBranches();
      await onRefreshWorkspace();
    } finally {
      setToggleBusy(false);
    }
  };

  const handleApprovePair = async (req: BranchPairingRequest) => {
    setApprovalBusyId(req.id);
    try {
      const res = await authFetch(`/api/branches/pair/${req.id}/approve`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Approval failed', json?.error || 'Could not approve branch pairing.');
        return;
      }
      onToast('success', 'Branch approved', `${json.branch?.branchCode ?? ''} ${json.branch?.name ?? ''} is connected.`);
      await loadBranches();
      await onRefreshWorkspace();
    } finally {
      setApprovalBusyId(null);
    }
  };

  const handleRejectPair = async (req: BranchPairingRequest) => {
    setApprovalBusyId(req.id);
    try {
      const res = await authFetch(`/api/branches/pair/${req.id}/reject`, { method: 'POST' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        onToast('error', 'Reject failed', json?.error || 'Could not reject request.');
        return;
      }
      onToast('info', 'Request declined', 'Branch pairing request rejected.');
      await loadBranches();
    } finally {
      setApprovalBusyId(null);
    }
  };

  const submitBranchQrScan = async (qrPayload: string) => {
    setJoinScannerOpen(false);
    setShowJoin(true);
    setJoinBusy(true);
    setJoinError(null);
    try {
      const res = await authFetch('/api/branches/pair/request', {
        method: 'POST',
        body: JSON.stringify({ qrPayload, deviceKey: getDeviceKey() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJoinError(json?.error || 'Invalid or expired branch pairing QR code.');
        return;
      }
      setJoinPendingReq(json);
    } catch {
      setJoinError('Network error while verifying branch QR.');
    } finally {
      setJoinBusy(false);
    }
  };

  const submitBranchJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.replace(/\D/g, '');
    if (cleaned.length !== 6) {
      setJoinError('Enter the 6-digit branch pairing code.');
      return;
    }
    setJoinBusy(true);
    setJoinError(null);
    try {
      const res = await authFetch('/api/branches/pair/request-code', {
        method: 'POST',
        body: JSON.stringify({ code: cleaned, deviceKey: getDeviceKey() }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJoinError(json?.error || 'Invalid or expired 6-digit branch code.');
        return;
      }
      setJoinPendingReq(json);
    } catch {
      setJoinError('Network error while verifying branch code.');
    } finally {
      setJoinBusy(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferForm.fromBranchId || !transferForm.toBranchId || !transferForm.productId) return;
    setTransferBusy(true);
    try {
      const res = await authFetch('/api/branches/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromBranchId: Number(transferForm.fromBranchId),
          toBranchId: Number(transferForm.toBranchId),
          productId: Number(transferForm.productId),
          qty: Number(transferForm.qty),
          notes: transferForm.notes.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Transfer failed', json?.error || 'Could not transfer stock.');
        return;
      }
      setTransferForm((prev) => ({ ...prev, qty: 1, notes: '' }));
      onToast(
        'success',
        'Stock transferred',
        `${json.transfer?.qty} units moved from ${json.transfer?.fromBranchName} to ${json.transfer?.toBranchName}.`
      );
      await loadTransfers();
      await onRefreshWorkspace();
    } finally {
      setTransferBusy(false);
    }
  };

  const handleAssignUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessBranchId || !assignUserId) return;
    setAccessBusy(true);
    try {
      const res = await authFetch(`/api/branches/${accessBranchId}/users`, {
        method: 'POST',
        body: JSON.stringify({
          userId: Number(assignUserId),
          role: assignRole,
          status: 'Active',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Assignment failed', json?.error || 'Could not assign staff role.');
        return;
      }
      onToast('success', 'Access updated', `Assigned as ${assignRole}.`);
      await loadBranchUsers(accessBranchId);
      await loadBranches();
    } finally {
      setAccessBusy(false);
    }
  };

  const handleRemoveUser = async (userId: number) => {
    setAccessBusy(true);
    try {
      const res = await authFetch(`/api/branches/${accessBranchId}/users/${userId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        onToast('error', 'Remove failed', json?.error || 'Could not remove branch user.');
        return;
      }
      onToast('info', 'User removed', 'Branch assignment revoked.');
      await loadBranchUsers(accessBranchId);
      await loadBranches();
    } finally {
      setAccessBusy(false);
    }
  };

  const handleSaveSharedConfig = async () => {
    setSavingShared(true);
    try {
      const res = await authFetch('/api/branches/shared-config', {
        method: 'PUT',
        body: JSON.stringify(sharedConfig),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast('error', 'Save failed', json?.error || 'Could not update data sharing settings.');
        return;
      }
      onToast('success', 'Sharing settings saved', 'Branch synchronization preferences updated.');
      await onRefreshWorkspace();
    } finally {
      setSavingShared(false);
    }
  };

  const copyPairCode = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setPairCopied(true);
      setTimeout(() => setPairCopied(false), 1800);
    } catch {
      onToast('error', 'Copy failed', 'Clipboard unavailable.');
    }
  };

  const totalDevices = branches.reduce((acc, b) => acc + (b.deviceCount ?? 0), 0);
  const totalOnline = branches.reduce((acc, b) => acc + (b.onlineDeviceCount ?? 0), 0);
  const awaitingApprovals = pairingRequests.filter((p) => p.status === 'awaiting_approval');
  const overBranchLimit = activeBranchCount > branchLimit;

  const remainingSeconds = pairSession
    ? Math.max(0, Math.floor((new Date(pairSession.expiresAt).getTime() - nowTick) / 1000))
    : 0;
  const remainingFormatted = `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`;

  const tabs: Array<{ id: BranchTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'branches', label: 'Branches', icon: Building2 },
    ...(isOrgAdmin ? [{ id: 'approvals' as const, label: 'Approvals', icon: QrCode, badge: awaitingApprovals.length }] : []),
    { id: 'transfers', label: 'Stock Transfers', icon: ArrowLeftRight },
    ...(isOrgAdmin ? [{ id: 'access' as const, label: 'Access & Roles', icon: Users }] : []),
    ...(isOrgAdmin ? [{ id: 'sharing' as const, label: 'Data Sharing', icon: Share2 }] : []),
    ...(canSeeReports ? [{ id: 'report' as const, label: 'Consolidated Report', icon: BarChart3 }] : []),
  ];

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title="Branches & Multi-Store Sync"
        subtitle={`${businessCode ? `${businessCode} · ` : ''}Manage store branches, QR pairing, inter-branch transfers, access roles, and consolidated reporting.`}
        actions={
          <>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadBranches()}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setJoinError(null);
                setJoinPendingReq(null);
                setJoinCode('');
                setShowJoin(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 text-xs font-semibold hover:bg-blue-100 dark:hover:bg-blue-500/20 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Camera className="w-3.5 h-3.5" />
              Join Branch
            </button>
            {isOrgAdmin && (
              <button
                type="button"
                onClick={() => {
                  setPairSession(null);
                  setAddMode('manual');
                  setShowAdd(true);
                }}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Branch
              </button>
            )}
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Branches</div>
          <div className="flex items-baseline gap-1.5 mt-0.5 leading-snug">
            <span className={`font-headline text-lg sm:text-xl font-bold tabular-nums ${overBranchLimit ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-white'}`}>
              {activeBranchCount}
            </span>
            <span className="text-[11px] font-mono text-slate-400">/ {branchLimit} ({totalBranchCount} total)</span>
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Devices</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5 leading-snug">
            {totalDevices}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Online Now</div>
          <div className="font-headline text-lg sm:text-xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5 leading-snug">
            {totalOnline}
          </div>
        </div>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">Pending Approvals</div>
          <div className={`font-headline text-lg sm:text-xl font-bold tabular-nums mt-0.5 leading-snug ${awaitingApprovals.length > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-white'}`}>
            {awaitingApprovals.length}
          </div>
        </div>
      </div>

      {overBranchLimit && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300">
          Your business currently has <strong>{activeBranchCount}</strong> active branches, above your configured limit of <strong>{branchLimit}</strong>. Existing branches continue working safely; new branch creation is paused until the limit is raised.
        </div>
      )}

      {/* Compact Horizontal Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400 font-semibold'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
              {t.badge && t.badge > 0 ? (
                <span className="ml-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                  ({t.badge})
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* TAB 1: BRANCHES */}
      {tab === 'branches' && (
        <div className="space-y-2.5">
          {branches.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg">
              <EmptyState
                icon={Building2}
                title="No branches found"
                description="Create your first store branch manually or pair a branch terminal with a 2-minute SmartBill QR."
                actionLabel={isOrgAdmin ? 'Add Branch' : undefined}
                onAction={isOrgAdmin ? () => setShowAdd(true) : undefined}
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {branches.map((br) => {
                const isActive = br.id === activeBranchId;
                const status = br.status || 'Active';
                return (
                  <article
                    key={br.id}
                    className={`bg-white dark:bg-[#111827] border rounded-lg p-3.5 flex flex-col gap-2.5 ${
                      isActive
                        ? 'border-blue-300 dark:border-blue-500/40'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                            {br.name}
                          </h3>
                          {br.isPrimary && (
                            <span className="text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                              · Primary
                            </span>
                          )}
                          {isActive && (
                            <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                              · Viewing
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                          {br.branchCode || `BR-${String(br.id).padStart(3, '0')}`}
                          {br.location || br.city ? ` · ${br.location || br.city}` : ''}
                        </div>
                      </div>
                      <StatusBadge status={status} />
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                      <div className="truncate">
                        <span className="text-slate-400">Manager: </span>
                        {br.managerName || '—'}
                      </div>
                      <div className="truncate font-mono">
                        <span className="text-slate-400 font-sans">Phone: </span>
                        {br.phone || '—'}
                      </div>
                      <div className="truncate col-span-2">
                        <span className="text-slate-400">Address: </span>
                        {br.address || '—'}
                      </div>
                      {br.gstin && (
                        <div className="truncate col-span-2 font-mono">
                          <span className="text-slate-400 font-sans">GSTIN: </span>
                          {br.gstin}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                      <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>
                          <strong className="text-slate-800 dark:text-slate-100">{br.deviceCount ?? 0}</strong> devices
                          {(br.onlineDeviceCount ?? 0) > 0 && (
                            <span className="text-emerald-600 dark:text-emerald-400"> ({br.onlineDeviceCount} on)</span>
                          )}
                        </span>
                        <span>
                          <strong className="text-slate-800 dark:text-slate-100">{br.staffCount ?? 0}</strong> staff
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {!isActive && status === 'Active' && (
                          <button
                            type="button"
                            onClick={() => onSwitchBranch(br.id)}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-blue-200 dark:border-blue-500/30 text-blue-600 dark:text-blue-400 font-medium hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer whitespace-nowrap"
                          >
                            Switch
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditModal(br)}
                          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        {isOrgAdmin && !br.isPrimary && (
                          <button
                            type="button"
                            onClick={() => setToggleTarget(br)}
                            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border cursor-pointer whitespace-nowrap ${
                              status === 'Active'
                                ? 'border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10'
                                : 'border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                            }`}
                          >
                            <Power className="w-3 h-3" />
                            {status === 'Active' ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PENDING APPROVALS */}
      {tab === 'approvals' && isOrgAdmin && (
        <div className="space-y-2.5">
          {pairingRequests.length === 0 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg">
              <EmptyState
                icon={QrCode}
                title="No pending branch pairing requests"
                description="Generate a Branch Pairing QR or 6-digit code in Add Branch to connect a new store location."
                actionLabel="Generate Branch QR"
                onAction={() => {
                  setPairSession(null);
                  setAddMode('qr');
                  setShowAdd(true);
                }}
              />
            </div>
          ) : (
            pairingRequests.map((req) => (
              <div
                key={req.id}
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                    <span>{req.branchName}</span>
                    <StatusBadge status={req.status === 'awaiting_approval' ? 'Pending' : 'Active'} />
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {[req.location, req.managerName, req.phone].filter(Boolean).join(' · ') || 'No location details'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {req.status === 'awaiting_approval'
                      ? `Scanned by ${req.requestedByEmail || 'device'} (${[req.requestedOs, req.requestedBrowser].filter(Boolean).join(' · ')})`
                      : 'Waiting for new branch device to scan QR or enter 6-digit code'}
                    {' · '}Expires {formatDateTime(req.expiresAt)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={approvalBusyId === req.id}
                    onClick={() => void handleRejectPair(req)}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer disabled:opacity-50"
                  >
                    Reject
                  </button>
                  {req.status === 'awaiting_approval' && (
                    <button
                      type="button"
                      disabled={approvalBusyId === req.id}
                      onClick={() => void handleApprovePair(req)}
                      className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {approvalBusyId === req.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      Approve Branch
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: INTER-BRANCH STOCK TRANSFERS */}
      {tab === 'transfers' && (
        <div className="space-y-3.5">
          {branches.length < 2 ? (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-center text-xs text-slate-500">
              Add at least two branches to transfer stock between locations.
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleTransferSubmit(e)}
              className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-3 text-xs"
            >
              <div className="font-headline text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <ArrowLeftRight className="w-3.5 h-3.5 text-blue-600" />
                Transfer Stock Between Branches
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                <div>
                  <label className="block mb-1 text-[11px] font-medium text-slate-500">From Branch</label>
                  <select
                    value={transferForm.fromBranchId}
                    onChange={(e) => setTransferForm({ ...transferForm, fromBranchId: Number(e.target.value) })}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1 text-[11px] font-medium text-slate-500">To Branch</label>
                  <select
                    value={transferForm.toBranchId}
                    onChange={(e) => setTransferForm({ ...transferForm, toBranchId: Number(e.target.value) })}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1 text-[11px] font-medium text-slate-500">Product</label>
                  <select
                    value={transferForm.productId}
                    onChange={(e) => setTransferForm({ ...transferForm, productId: Number(e.target.value) })}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1 text-[11px] font-medium text-slate-500">Quantity</label>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    required
                    value={transferForm.qty}
                    onChange={(e) => setTransferForm({ ...transferForm, qty: Math.max(1, Number(e.target.value) || 1) })}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent tabular-nums"
                  />
                </div>
                <div>
                  <label className="block mb-1 text-[11px] font-medium text-slate-500">Notes (optional)</label>
                  <input
                    value={transferForm.notes}
                    onChange={(e) => setTransferForm({ ...transferForm, notes: e.target.value })}
                    placeholder="Restock request"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={transferBusy || transferForm.fromBranchId === transferForm.toBranchId}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {transferBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowLeftRight className="w-3.5 h-3.5" />}
                  Execute Atomic Transfer
                </button>
              </div>
            </form>
          )}

          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-2 font-medium">Transfer #</th>
                    <th className="px-3 py-2 font-medium">Product</th>
                    <th className="px-3 py-2 font-medium">From → To</th>
                    <th className="px-3 py-2 font-medium text-right">Qty</th>
                    <th className="px-3 py-2 font-medium">Notes</th>
                    <th className="px-3 py-2 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {transfers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                        No inter-branch transfers recorded yet.
                      </td>
                    </tr>
                  ) : (
                    transfers.map((tr) => (
                      <tr key={tr.id}>
                        <td className="px-3 py-2 font-mono font-medium whitespace-nowrap">{tr.transferNumber}</td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{tr.productName}</div>
                          {tr.productSku && <div className="text-[10px] font-mono text-slate-400">{tr.productSku}</div>}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {tr.fromBranchName} <span className="text-slate-400">→</span> {tr.toBranchName}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{tr.qty}</td>
                        <td className="px-3 py-2 text-slate-500 max-w-[180px] truncate">{tr.notes || '—'}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {formatDateTime(tr.createdAt)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ACCESS & ROLES */}
      {tab === 'access' && isOrgAdmin && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-headline text-xs font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              Branch-Level Access Control
            </div>
            <select
              value={accessBranchId}
              onChange={(e) => setAccessBranchId(Number(e.target.value))}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.branchCode ? `${b.branchCode} · ` : ''}{b.name}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={(e) => void handleAssignUser(e)} className="flex flex-wrap items-end gap-2 pt-1">
            <div className="flex-1 min-w-[180px]">
              <label className="block mb-1 text-[11px] font-medium text-slate-500">User</label>
              <select
                value={assignUserId}
                onChange={(e) => setAssignUserId(Number(e.target.value))}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {availableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({u.email})
                  </option>
                ))}
              </select>
            </div>
            <div className="w-44">
              <label className="block mb-1 text-[11px] font-medium text-slate-500">Branch Role</label>
              <select
                value={assignRole}
                onChange={(e) => setAssignRole(e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {CANONICAL_ROLES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={accessBusy || !assignUserId}
              className="h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              Assign Role
            </button>
          </form>

          <div className="border-t border-slate-100 dark:border-slate-800 pt-2">
            {accessLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading assignments...
              </div>
            ) : branchUsers.length === 0 ? (
              <div className="py-6 text-center text-slate-400">No explicit branch users assigned yet.</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchUsers.map((bu) => (
                  <div key={bu.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {bu.userName} <span className="text-slate-400 font-normal">({bu.userEmail})</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Role: <strong className="text-slate-700 dark:text-slate-300">{bu.role}</strong>
                        {bu.isDefault ? ' · Default branch' : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={accessBusy}
                      onClick={() => void handleRemoveUser(bu.userId)}
                      className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer disabled:opacity-50"
                      title="Remove access"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: DATA SHARING */}
      {tab === 'sharing' && isOrgAdmin && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-3 text-xs">
          <div>
            <h3 className="font-headline text-xs font-semibold text-slate-900 dark:text-white">
              Business-Wide Data Synchronization
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Choose which master records are shared across branches. Invoices, payments, inventory stock, expenses, purchases, and stock movements always remain branch-isolated.
            </p>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(
              [
                ['shareCatalog', 'Shared Product Catalog', 'Keep SKUs, barcodes, HSN codes, and product descriptions synced across all branches.'],
                ['shareCustomers', 'Shared Customer Directory', 'Allow any branch to look up existing customers and credit balances.'],
                ['shareSuppliers', 'Shared Suppliers', 'Use one vendor directory across all store locations.'],
                ['sharePricing', 'Centralized Pricing', 'Sync base selling price, MRP, and GST rate across branches (per-branch override supported).'],
                ['shareSettings', 'Shared Business Settings', 'Share logo, tax details, terms, and default invoice settings across branches.'],
              ] as Array<[keyof SharedDataConfig, string, string]>
            ).map(([key, title, desc]) => (
              <label key={key} className="py-2.5 flex items-center justify-between gap-4 cursor-pointer">
                <div>
                  <div className="font-medium text-slate-900 dark:text-slate-100">{title}</div>
                  <div className="text-[11px] text-slate-500">{desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(sharedConfig[key])}
                  onChange={(e) => setSharedConfig((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="w-4 h-4 accent-blue-600 rounded cursor-pointer shrink-0"
                />
              </label>
            ))}
          </div>
          <div className="flex justify-end pt-1">
            <button
              type="button"
              disabled={savingShared}
              onClick={() => void handleSaveSharedConfig()}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {savingShared && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Sharing Preferences
            </button>
          </div>
        </div>
      )}

      {/* TAB 6: CONSOLIDATED REPORT */}
      {tab === 'report' && canSeeReports && (
        <div className="space-y-3">
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-xs">
            <select
              value={reportBranchFilter}
              onChange={(e) => setReportBranchFilter(e.target.value)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
            >
              <option value="all">All Branches</option>
              {branches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={reportFrom}
              onChange={(e) => setReportFrom(e.target.value)}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
              aria-label="From date"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={reportTo}
              onChange={(e) => setReportTo(e.target.value)}
              className="h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1120] text-xs"
              aria-label="To date"
            />
            {(reportBranchFilter !== 'all' || reportFrom || reportTo) && (
              <button
                type="button"
                onClick={() => {
                  setReportBranchFilter('all');
                  setReportFrom('');
                  setReportTo('');
                }}
                className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>

          {reportTotals && (
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-2">
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-500">Total Sales</div>
                <div className="font-headline text-base font-bold tabular-nums mt-0.5">{formatINR(reportTotals.totalSales)}</div>
              </div>
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-500">Cash</div>
                <div className="font-headline text-base font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">{formatINR(reportTotals.cashCollected)}</div>
              </div>
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-500">UPI</div>
                <div className="font-headline text-base font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">{formatINR(reportTotals.upiCollected)}</div>
              </div>
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-500">Card</div>
                <div className="font-headline text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">{formatINR(reportTotals.cardCollected ?? 0)}</div>
              </div>
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-500">Outstanding</div>
                <div className="font-headline text-base font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">{formatINR(reportTotals.outstandingAmount ?? 0)}</div>
              </div>
              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-500">Stock Value</div>
                <div className="font-headline text-base font-bold tabular-nums mt-0.5">{formatINR(reportTotals.stockValue)}</div>
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
              Branch-wise Sales Comparison
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-2 font-medium">Branch</th>
                    <th className="px-3 py-2 font-medium text-right">Invoices</th>
                    <th className="px-3 py-2 font-medium text-right">Sales</th>
                    <th className="px-3 py-2 font-medium text-right">Cash</th>
                    <th className="px-3 py-2 font-medium text-right">UPI</th>
                    <th className="px-3 py-2 font-medium text-right">Expenses</th>
                    <th className="px-3 py-2 font-medium text-right">Low Stock</th>
                    <th className="px-3 py-2 font-medium text-right">Stock Value</th>
                    <th className="px-3 py-2 font-medium text-right">Devices</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                  {reportLoading ? (
                    <tr>
                      <td colSpan={9} className="px-3 py-8 text-center text-slate-400">
                        <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" /> Loading report...
                      </td>
                    </tr>
                  ) : reportRows.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-3 py-8 text-center text-slate-400">
                        No branch metrics available.
                      </td>
                    </tr>
                  ) : (
                    reportRows.map((r) => (
                      <tr key={r.branchId}>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="font-medium text-slate-900 dark:text-white">{r.branchName}</div>
                          <div className="text-[10px] font-mono text-slate-400">{r.branchCode}</div>
                        </td>
                        <td className="px-3 py-2 text-right">{r.invoicesCount}</td>
                        <td className="px-3 py-2 text-right font-semibold">{formatINR(r.totalSales)}</td>
                        <td className="px-3 py-2 text-right">{formatINR(r.cashCollected)}</td>
                        <td className="px-3 py-2 text-right">{formatINR(r.upiCollected)}</td>
                        <td className="px-3 py-2 text-right">{formatINR(r.expensesTotal)}</td>
                        <td className={`px-3 py-2 text-right ${r.lowStockCount > 0 ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}`}>
                          {r.lowStockCount}
                        </td>
                        <td className="px-3 py-2 text-right">{formatINR(r.stockValue)}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          {r.deviceCount}{' '}
                          <span className="text-emerald-600 dark:text-emerald-400 text-[10px]">({r.onlineDeviceCount} on)</span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {reportInventory.length > 0 && (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Branch-wise Inventory ({reportInventory.length} items)
              </div>
              <div className="overflow-x-auto max-h-60">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Product</th>
                      {reportRows.map((br) => (
                        <th key={br.branchId} className="px-3 py-2 text-right whitespace-nowrap">{br.branchName}</th>
                      ))}
                      <th className="px-3 py-2 text-right">Combined</th>
                      <th className="px-3 py-2 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                    {reportInventory.map((item) => (
                      <tr key={item.productId}>
                        <td className="px-3 py-1.5">
                          <span className="font-medium text-slate-900 dark:text-white">{item.name}</span>
                          <span className="ml-1.5 text-[10px] font-mono text-slate-400">{item.sku}</span>
                        </td>
                        {reportRows.map((br) => (
                          <td key={br.branchId} className="px-3 py-1.5 text-right">{item.byBranch[br.branchId] ?? 0}</td>
                        ))}
                        <td className="px-3 py-1.5 text-right font-semibold">{item.combinedQty}</td>
                        <td className="px-3 py-1.5 text-right">{formatINR(item.stockValue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {reportCustomers.length > 0 && (
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                Customer Purchase History Across Branches
              </div>
              <div className="overflow-x-auto max-h-60">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Branches Visited</th>
                      <th className="px-3 py-2 text-right">Bills</th>
                      <th className="px-3 py-2 text-right">Total Spent</th>
                      <th className="px-3 py-2 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                    {reportCustomers.map((c) => (
                      <tr key={c.customerId}>
                        <td className="px-3 py-1.5">
                          <div className="font-medium text-slate-900 dark:text-white">{c.name}</div>
                          <div className="text-[10px] text-slate-400">{c.phone || '—'}</div>
                        </td>
                        <td className="px-3 py-1.5 text-[11px] text-slate-500">{c.branchesVisited.join(', ')}</td>
                        <td className="px-3 py-1.5 text-right">{c.invoicesCount}</td>
                        <td className="px-3 py-1.5 text-right font-semibold">{formatINR(c.totalSpent)}</td>
                        <td className="px-3 py-1.5 text-right text-amber-600 dark:text-amber-400">{formatINR(c.udhaarBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ADD BRANCH MODAL */}
      {showAdd && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAdd(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md p-4 space-y-3 text-xs animate-sb-modal">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-headline text-base font-bold text-slate-900 dark:text-white">Add Branch</h2>
                <p className="text-[11px] text-slate-500">Create manually or generate a 2-minute SmartBill QR / 6-digit code.</p>
              </div>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {!pairSession ? (
              <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3">
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setAddMode('manual')}
                    className={`h-7 rounded-md font-medium cursor-pointer ${addMode === 'manual' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-500'}`}
                  >
                    Create Manually
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddMode('qr')}
                    className={`h-7 rounded-md font-medium cursor-pointer ${addMode === 'qr' ? 'bg-white dark:bg-slate-900 shadow-xs text-slate-900 dark:text-white' : 'text-slate-500'}`}
                  >
                    QR / Pairing Code
                  </button>
                </div>

                <div>
                  <label className="block mb-1 font-medium">Branch Name *</label>
                  <input
                    required
                    value={addForm.name}
                    onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                    placeholder="e.g. City Branch"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block mb-1 font-medium">City / Location</label>
                    <input
                      value={addForm.city}
                      onChange={(e) => setAddForm({ ...addForm, city: e.target.value })}
                      placeholder="Bengaluru"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Phone</label>
                    <input
                      value={addForm.phone}
                      onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                      placeholder="+91 98..."
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block mb-1 font-medium">Branch Manager</label>
                    <input
                      value={addForm.managerName}
                      onChange={(e) => setAddForm({ ...addForm, managerName: e.target.value })}
                      placeholder="Manager name"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">GSTIN (optional)</label>
                    <input
                      value={addForm.gstin}
                      onChange={(e) => setAddForm({ ...addForm, gstin: e.target.value.toUpperCase() })}
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block mb-1 font-medium">Address</label>
                  <textarea
                    rows={2}
                    value={addForm.address}
                    onChange={(e) => setAddForm({ ...addForm, address: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAdd(false)}
                    className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addSaving}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {addSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {addMode === 'qr' ? 'Generate 2-Min QR & Code' : 'Create Branch'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3 text-center">
                <div className={`p-3 bg-white rounded-xl border border-slate-200 inline-block ${remainingSeconds === 0 ? 'opacity-25 grayscale' : ''}`}>
                  <QRCodeImage value={pairSession.pairingQrPayload} size={196} />
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 px-3 py-2 flex items-center justify-between">
                  <div className="text-left">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">6-Digit Branch Code</div>
                    <div className={`font-mono text-lg font-bold tracking-[0.22em] ${remainingSeconds === 0 ? 'line-through opacity-40' : ''}`}>
                      {pairSession.pairingCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={remainingSeconds === 0}
                    onClick={() => void copyPairCode(pairSession.pairingCode)}
                    className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer disabled:opacity-40"
                  >
                    {pairCopied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {pairCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{pairSession.branchName} · Single-use</span>
                  <span className={`font-mono font-bold ${remainingSeconds <= 30 ? 'text-red-600 dark:text-red-400' : 'text-blue-600 dark:text-blue-400'}`}>
                    {remainingSeconds > 0 ? remainingFormatted : 'Expired'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Scan this QR in SmartBill → Branches → Join Branch. Then approve the request in the Approvals tab.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdd(false);
                    setTab('approvals');
                  }}
                  className="w-full h-8 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer"
                >
                  Open Approvals
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* EDIT BRANCH MODAL */}
      {editTarget && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setEditTarget(null);
          }}
        >
          <form
            onSubmit={(e) => void handleEditSubmit(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md p-4 space-y-3 text-xs max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-sm font-bold">Edit Branch — {editTarget.branchCode || editTarget.name}</h3>
              <button type="button" onClick={() => setEditTarget(null)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block mb-1 font-medium">Branch Name *</label>
              <input
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block mb-1 font-medium">City</label>
                <input value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent" />
              </div>
              <div>
                <label className="block mb-1 font-medium">Phone</label>
                <input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent" />
              </div>
              <div>
                <label className="block mb-1 font-medium">Manager</label>
                <input value={editForm.managerName} onChange={(e) => setEditForm({ ...editForm, managerName: e.target.value })} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent" />
              </div>
              <div>
                <label className="block mb-1 font-medium">GSTIN</label>
                <input value={editForm.gstin} onChange={(e) => setEditForm({ ...editForm, gstin: e.target.value.toUpperCase() })} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono" />
              </div>
            </div>
            <div>
              <label className="block mb-1 font-medium">Address</label>
              <textarea rows={2} value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent" />
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Branch Billing Settings</div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block mb-1 font-medium">Invoice Prefix</label>
                  <input value={editForm.invoicePrefix} onChange={(e) => setEditForm({ ...editForm, invoicePrefix: e.target.value })} placeholder="BR2-" className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono" />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Printer Width</label>
                  <select value={editForm.printerWidth} onChange={(e) => setEditForm({ ...editForm, printerWidth: e.target.value as '58mm' | '80mm' | 'A4' })} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                    <option value="58mm">58mm</option>
                    <option value="80mm">80mm</option>
                    <option value="A4">A4</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 font-medium">Branch UPI ID</label>
                  <input value={editForm.upiId} onChange={(e) => setEditForm({ ...editForm, upiId: e.target.value })} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent" />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Low Stock Level</label>
                  <input type="number" min={0} value={editForm.lowStockThreshold} onChange={(e) => setEditForm({ ...editForm, lowStockThreshold: Number(e.target.value) || 0 })} className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent tabular-nums" />
                </div>
              </div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input type="checkbox" checked={editForm.useSharedPricing} onChange={(e) => setEditForm({ ...editForm, useSharedPricing: e.target.checked })} className="w-3.5 h-3.5 accent-blue-600" />
                <span>Use shared business pricing</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditTarget(null)} className="h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer">Cancel</button>
              <button type="submit" disabled={editSaving} className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50">
                {editSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Branch
              </button>
            </div>
          </form>
        </div>
      )}

      {/* JOIN / CONNECT BRANCH MODAL */}
      {showJoin && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowJoin(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-sm p-4 space-y-3 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-headline text-sm font-bold">Connect Branch</h3>
                <p className="text-[11px] text-slate-500">Scan a SmartBill branch QR or enter the 6-digit code.</p>
              </div>
              <button type="button" onClick={() => setShowJoin(false)} className="p-1 text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {joinPendingReq ? (
              <div className="py-4 text-center space-y-2.5">
                {joinPendingReq.status === 'approved' ? (
                  <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
                ) : (
                  <Loader2 className="w-8 h-8 animate-spin text-blue-600 mx-auto" />
                )}
                <div className="font-semibold text-sm">
                  {joinPendingReq.status === 'approved' ? 'Branch Approved!' : 'Waiting for Owner Approval'}
                </div>
                <p className="text-[11px] text-slate-500">
                  {joinPendingReq.status === 'approved'
                    ? `${joinPendingReq.branchName} is now connected.`
                    : `Request for "${joinPendingReq.branchName}" sent. Ask the Business Owner to approve it under Branches → Approvals.`}
                </p>
                <button
                  type="button"
                  onClick={() => setShowJoin(false)}
                  className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 font-medium cursor-pointer"
                >
                  Close
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowJoin(false);
                    setJoinScannerOpen(true);
                  }}
                  className="w-full h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  Scan SmartBill Branch QR
                </button>
                <div className="relative py-1 text-center text-[10px] text-slate-400 uppercase tracking-wider">
                  <span className="bg-white dark:bg-[#111827] px-2 relative z-10">or enter 6-digit code</span>
                  <div className="border-t border-slate-200 dark:border-slate-800 absolute inset-x-0 top-1/2" />
                </div>
                <form onSubmit={(e) => void submitBranchJoinCode(e)} className="flex gap-2">
                  <input
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    inputMode="numeric"
                    className="flex-1 h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-sm tracking-[0.25em] text-center"
                  />
                  <button
                    type="submit"
                    disabled={joinBusy}
                    className="h-9 px-3.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    {joinBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                    Verify
                  </button>
                </form>
                {joinError && (
                  <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 text-[11px]">
                    {joinError}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <QRScannerModal
        open={joinScannerOpen}
        mode="branch_pair"
        title="Scan Branch Pairing QR"
        subtitle="Only SmartBill branch pairing QR codes (SBBRANCH:v1:) are accepted."
        onClose={() => setJoinScannerOpen(false)}
        onScan={(text) => void submitBranchQrScan(text)}
        onUseManualPairingCode={() => {
          setJoinScannerOpen(false);
          setShowJoin(true);
        }}
      />

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={(toggleTarget?.status || 'Active') === 'Active' ? 'Deactivate this branch?' : 'Activate this branch?'}
        description={
          (toggleTarget?.status || 'Active') === 'Active'
            ? `"${toggleTarget?.name ?? ''}" will be marked Inactive. Historical invoices, stock, and device records remain preserved.`
            : `"${toggleTarget?.name ?? ''}" will be re-enabled for billing and sync.`
        }
        confirmLabel={(toggleTarget?.status || 'Active') === 'Active' ? 'Deactivate' : 'Activate'}
        loading={toggleBusy}
        onCancel={() => setToggleTarget(null)}
        onConfirm={() => void handleToggleBranchStatus()}
      />
    </div>
  );
}
