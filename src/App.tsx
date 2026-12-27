import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { AlertTriangle, Ban, Database, Loader2, Lock, X } from 'lucide-react';
import {
  AuthScreen,
  BusinessOnboardingScreen,
  EmailVerificationScreen,
} from './components/AuthScreen';
import { BranchesView } from './components/BranchesView';
import { BusinessOnboardingWizard } from './components/BusinessOnboardingWizard';
import { ConnectExistingDeviceModal } from './components/ConnectExistingDeviceModal';
import { CustomersView } from './components/CustomersView';
import { DashboardView } from './components/DashboardView';
import { DevicesView } from './components/DevicesView';
import { ExpensesView, PaymentsView, ReportsView } from './components/FinanceViews';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { IntegrationsView } from './components/IntegrationsView';
import { InventoryView } from './components/InventoryView';
import { InvoiceCreatedModal } from './components/InvoiceCreatedModal';
import { InvoiceModal } from './components/InvoiceModal';
import { InvoiceShareModal } from './components/InvoiceShareModal';
import { InvoicesView } from './components/InvoicesView';
import { Layout } from './components/Layout';
import { hasLegacyLocalStorageData, MigrationModal } from './components/MigrationModal';
import { POSView } from './components/POSView';
import { ProductsQRView } from './components/ProductsQRView';
import { PublicInvoicePage } from './components/PublicInvoicePage';
import { PublicProductPage } from './components/PublicProductPage';
import { SuperAdminPortal } from './components/SuperAdminPortal';
import { PurchasesView, SuppliersView } from './components/SuppliersPurchasesView';
import { EmployeesView, NotificationsView, SettingsView } from './components/TeamOpsViews';
import { ToastContainer } from './components/ui/Primitives';
import { isFeatureEnabled, NAV_TO_FEATURE } from './config/features';
import { isStockModuleHidden } from './config/businessConfig';
import { isOrgAdminRole, isOwnerRole } from './config/roles';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { auth, authFetch, logOut } from './lib/firebase';
import {
  isValidOrderType,
  type AuthUser,
  type BootstrapPayload,
  type Customer,
  type Expense,
  type Invoice,
  type InvoiceItem,
  type NavSection,
  type OrderType,
  type PaymentMode,
  type Product,
  type StoreSettings,
  type Supplier,
  type ToastMessage,
} from './types';
import type { ParsedProductRow } from './utils/excel';
import {
  enqueueOfflineBill,
  getDeviceKey,
  getOfflineQueue,
  removeOfflineBill,
} from './utils/offlineQueue';

function detectDeviceName(): string {
  if (typeof navigator === 'undefined') return 'Web Terminal';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android POS Terminal';
  if (/iPad|Tablet/i.test(ua)) return 'Tablet Terminal';
  if (/iPhone/i.test(ua)) return 'iPhone Terminal';
  if (/Mac/i.test(ua)) return 'Mac Desktop';
  if (/Windows/i.test(ua)) return 'Windows Desktop';
  return 'Web POS Terminal';
}

function makeRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function parseErrorResponse(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    return data?.error || fallback;
  } catch {
    return fallback;
  }
}

function getBranchCtxKey(businessId: number): string {
  return `smartbill_branch_ctx_${businessId}`;
}

function readSavedBranchContext(businessId?: number | null): 'ALL' | number | null {
  if (!businessId || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getBranchCtxKey(businessId));
    if (!raw) return null;
    if (raw.trim().toUpperCase() === 'ALL') return 'ALL';
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function saveBranchContext(businessId: number | null | undefined, value: 'ALL' | number): void {
  if (!businessId || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getBranchCtxKey(businessId), value === 'ALL' ? 'ALL' : String(value));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function clearSavedBranchContext(businessId?: number | null): void {
  if (!businessId || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getBranchCtxKey(businessId));
  } catch {
    // Ignore storage errors
  }
}

export default function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [verifiedTick, setVerifiedTick] = useState(0);

  const [profile, setProfile] = useState<AuthUser | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [bootLoading, setBootLoading] = useState(false);
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [activeBranchId, setActiveBranchId] = useState<number | null>(null);
  const [darkMode, setDarkMode] = useState(false);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [posAutoScan, setPosAutoScan] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [createdInvoice, setCreatedInvoice] = useState<Invoice | null>(null);
  const [shareInvoice, setShareInvoice] = useState<Invoice | null>(null);
  const [currentPath, setCurrentPath] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const [banner, setBanner] = useState<{ type: 'error' | 'info'; message: string } | null>(null);
  const [revokedReason, setRevokedReason] = useState<string | null>(null);
  const [accountLock, setAccountLock] = useState<{ status: 'Suspended' | 'Inactive'; message: string } | null>(null);

  const [showConnectDevice, setShowConnectDevice] = useState(false);
  const [connectAutoScan, setConnectAutoScan] = useState(false);

  const [showMigration, setShowMigration] = useState(false);
  const [legacyDetected, setLegacyDetected] = useState(() => hasLegacyLocalStorageData());
  const [legacyDismissed, setLegacyDismissed] = useState(false);

  const [showAddBranch, setShowAddBranch] = useState(false);
  const [branchForm, setBranchForm] = useState({ name: '', city: '', phone: '', managerName: '', gstin: '', address: '' });
  const [branchSaving, setBranchSaving] = useState(false);
  const [consolidatedMode, setConsolidatedMode] = useState(false);

  const [searchOpen, setSearchOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [offlineCount, setOfflineCount] = useState(() => getOfflineQueue().length);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushingRef = useRef(false);
  const activeBranchRef = useRef<number | null>(null);
  activeBranchRef.current = activeBranchId;
  const branchContextRef = useRef<'ALL' | number | null>(null);
  const bootstrapReqIdRef = useRef(0);
  const businessIdRef = useRef<number | null>(null);
  businessIdRef.current = profile?.businessId ?? null;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    const onPopState = () => setCurrentPath(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((type: ToastMessage['type'], title: string, message?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  const showError = useCallback(
    (message: string) => {
      setBanner({ type: 'error', message });
      pushToast('error', 'Action failed', message);
    },
    [pushToast]
  );

  const showInfo = useCallback(
    (message: string) => {
      pushToast('success', message);
    },
    [pushToast]
  );

  const fetchBootstrap = useCallback(
    async (branchIdOverride?: number | 'all' | 'ALL' | null) => {
      const reqId = ++bootstrapReqIdRef.current;
      let targetBranch: 'ALL' | number | null;
      if (branchIdOverride !== undefined) {
        if (typeof branchIdOverride === 'string' && branchIdOverride.toLowerCase() === 'all') {
          targetBranch = 'ALL';
        } else if (typeof branchIdOverride === 'number' && branchIdOverride > 0) {
          targetBranch = branchIdOverride;
        } else {
          targetBranch = null;
        }
      } else {
        targetBranch = branchContextRef.current ?? activeBranchRef.current;
      }

      const qs =
        targetBranch === 'ALL'
          ? '?branchId=all'
          : targetBranch
            ? `?branchId=${targetBranch}`
            : '';
      const res = await authFetch(`/api/bootstrap${qs}`);
      if (!res.ok) {
        if (res.status === 403) {
          const clone = res.clone();
          const body = await clone.json().catch(() => ({}));
          if (body?.code === 'DEVICE_REVOKED') {
            setRevokedReason(body.error || 'This device access has been revoked by the business owner.');
            throw new Error(body.error || 'Device revoked');
          }
          if (body?.code === 'BUSINESS_SUSPENDED' || body?.code === 'BUSINESS_INACTIVE') {
            setAccountLock({
              status: body.code === 'BUSINESS_SUSPENDED' ? 'Suspended' : 'Inactive',
              message:
                body.error ||
                (body.code === 'BUSINESS_SUSPENDED'
                  ? 'This business account is currently suspended. All business data is safely preserved.'
                  : 'This business account is currently inactive. Contact the platform administrator to reactivate.'),
            });
            throw new Error(body.error || 'Business account unavailable');
          }
        }
        const msg = await parseErrorResponse(res, 'Failed to load business workspace.');
        throw new Error(msg);
      }
      const payload = (await res.json()) as BootstrapPayload;
      // Ignore superseded responses so a slower branch request can never overwrite a newer switch (e.g. All Branches)
      if (reqId !== bootstrapReqIdRef.current) {
        return payload;
      }
      setRevokedReason(null);
      setAccountLock(null);
      setData(payload);
      const isConsolidated = Boolean(payload.consolidatedMode);
      setConsolidatedMode(isConsolidated);
      setActiveBranchId(payload.activeBranchId);
      activeBranchRef.current = payload.activeBranchId;
      branchContextRef.current = isConsolidated ? 'ALL' : payload.activeBranchId;
      const hasLocal = hasLegacyLocalStorageData();
      if (hasLocal) {
        setLegacyDetected(true);
      } else {
        setLegacyDetected(false);
      }
      return payload;
    },
    []
  );

  const sendDeviceHeartbeat = useCallback(async (branchId: number) => {
    try {
      await authFetch('/api/devices/heartbeat', {
        method: 'POST',
        body: JSON.stringify({
          deviceKey: getDeviceKey(),
          name: detectDeviceName(),
          type: 'POS Terminal',
          branchId,
        }),
      });
    } catch {
      // Non-blocking heartbeat
    }
  }, []);

  const scheduleRefetch = useCallback(() => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      void fetchBootstrap().catch(() => {});
    }, 250);
  }, [fetchBootstrap]);

  const flushOfflineQueue = useCallback(async () => {
    if (flushingRef.current || !navigator.onLine) return;
    const queue = getOfflineQueue();
    if (queue.length === 0) {
      setOfflineCount(0);
      return;
    }
    flushingRef.current = true;
    let synced = 0;
    try {
      for (const bill of queue) {
        try {
          const res = await authFetch('/api/invoices', {
            method: 'POST',
            body: JSON.stringify({
              branchId: bill.branchId,
              customerId: bill.customerId,
              customerName: bill.customerName,
              customerPhone: bill.customerPhone,
              mode: bill.mode,
              taxType: bill.taxType ?? 'INTRA',
              discountAmount: bill.discountAmount,
              packingCost: bill.packingCost ?? 0,
              additionalCost: bill.additionalCost ?? 0,
              deliveryCost: bill.deliveryCost ?? 0,
              reference: bill.reference,
              splitPayments: bill.splitPayments,
              orderType: isValidOrderType(bill.orderType) ? bill.orderType : undefined,
              tableNumber: bill.orderType === 'Dine-in' ? bill.tableNumber : undefined,
              clientRequestId: bill.clientRequestId,
              date: bill.createdAt.slice(0, 10),
              items: bill.items.map((it) => ({
                productId: it.productId,
                qty: it.qty,
                weightQty: it.weightQty ?? 1,
                discountPct: it.discountPct,
                variantId: it.variantId ?? undefined,
                batchNumber: it.batchNumber || undefined,
                modifierOptionIds: it.modifierOptionIds ?? undefined,
                customAddOns: it.customAddOns ?? undefined,
              })),
            }),
          });
          if (res.ok || res.status === 409) {
            removeOfflineBill(bill.clientRequestId);
            if (res.ok) synced += 1;
            else {
              const msg = await parseErrorResponse(res, 'Queued bill skipped due to stock conflict.');
              showError(msg);
            }
          } else if (res.status >= 400 && res.status < 500) {
            removeOfflineBill(bill.clientRequestId);
            const msg = await parseErrorResponse(res, 'Queued bill could not be synced.');
            showError(msg);
          } else {
            break; // Retry on next reconnect for 5xx errors
          }
        } catch {
          break;
        }
      }
      setOfflineCount(getOfflineQueue().length);
      if (synced > 0) {
        showInfo(`Synced ${synced} offline bill(s) to PostgreSQL.`);
        await fetchBootstrap();
      }
    } finally {
      flushingRef.current = false;
    }
  }, [fetchBootstrap, showError, showInfo]);

  const loadAccountAndData = useCallback(async (forceTokenRefresh = false) => {
    setBootLoading(true);
    setBanner(null);
    try {
      const meRes = await authFetch('/api/me', { forceTokenRefresh });
      if (!meRes.ok) {
        throw new Error(await parseErrorResponse(meRes, 'Failed to load account profile.'));
      }
      const meData = await meRes.json();
      setProfile(meData.user);
      setDarkMode(Boolean(meData.user?.darkMode));
      setNeedsOnboarding(Boolean(meData.needsOnboarding));
      if (!meData.needsOnboarding) {
        const bizId: number | null = meData.user?.businessId ?? meData.business?.id ?? null;
        businessIdRef.current = bizId;
        const savedCtx = readSavedBranchContext(bizId);
        const canUseAll = isOrgAdminRole(meData.user?.role);
        const initialBranchCtx: 'ALL' | number | null =
          savedCtx === 'ALL' && canUseAll
            ? 'ALL'
            : typeof savedCtx === 'number'
              ? savedCtx
              : meData.user?.activeBranchId ?? null;
        branchContextRef.current = initialBranchCtx;
        if (initialBranchCtx === 'ALL') {
          setConsolidatedMode(true);
        }
        let boot: BootstrapPayload;
        try {
          boot = await fetchBootstrap(initialBranchCtx === 'ALL' ? 'all' : initialBranchCtx);
        } catch {
          // Fallback safely to server default branch if a previously saved branch is no longer accessible
          if (typeof savedCtx === 'number') {
            clearSavedBranchContext(bizId);
            const fallback = meData.user?.activeBranchId ?? null;
            branchContextRef.current = fallback;
            boot = await fetchBootstrap(fallback);
          } else {
            throw new Error('Failed to load business workspace.');
          }
        }
        if (boot.activeBranchId) {
          void sendDeviceHeartbeat(boot.activeBranchId);
        }
        if (meData.user?.role === 'Owner' && hasLegacyLocalStorageData()) {
          authFetch('/api/migrate/status')
            .then((r) => (r.ok ? r.json() : null))
            .then((s) => {
              if (s?.hasVerifiedMigration) setLegacyDetected(false);
            })
            .catch(() => {});
        }
        void flushOfflineQueue();
      } else {
        setData(null);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to connect to SmartBill server.');
    } finally {
      setBootLoading(false);
    }
  }, [fetchBootstrap, flushOfflineQueue, sendDeviceHeartbeat, showError]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setAuthReady(true);
      if (user) {
        void loadAccountAndData();
      } else {
        setVerifiedTick(0);
        setProfile(null);
        setData(null);
        setConsolidatedMode(false);
        setActiveBranchId(null);
        branchContextRef.current = null;
        activeBranchRef.current = null;
        businessIdRef.current = null;
        setNeedsOnboarding(false);
        setSelectedInvoice(null);
      }
    });
    return () => unsub();
  }, [loadAccountAndData]);

  // Real-time WebSocket sync
  const { browserOnline, connectedDevices, getSyncState } = useRealtimeSync({
    enabled: Boolean(fbUser && !needsOnboarding && data && !revokedReason),
    onSyncEvent: () => scheduleRefetch(),
    onReconnect: () => {
      void flushOfflineQueue();
      scheduleRefetch();
    },
    onRevoked: (reason) => {
      setRevokedReason(reason);
    },
  });

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, []);

  // Handlers
  const handleSignOut = async () => {
    clearSavedBranchContext(businessIdRef.current);
    branchContextRef.current = null;
    await logOut();
  };

  const handleBusinessRegister = async (payload: {
    businessName: string;
    ownerName: string;
    branchName: string;
    city: string;
    gstin: string;
    phone: string;
    address: string;
    upiId: string;
    industryKeys?: string[];
    customIndustry?: string;
  }) => {
    const res = await authFetch('/api/business/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await parseErrorResponse(res, 'Failed to register business workspace.'));
    }
    await loadAccountAndData();
  };

  const handleToggleTheme = async () => {
    const next = !darkMode;
    setDarkMode(next);
    if (fbUser && !needsOnboarding) {
      try {
        await authFetch('/api/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ darkMode: next }),
        });
      } catch {
        // Non-blocking theme pref
      }
    }
  };

  const handleChangeBranch = async (branchId: number) => {
    branchContextRef.current = branchId;
    activeBranchRef.current = branchId;
    saveBranchContext(businessIdRef.current, branchId);
    setConsolidatedMode(false);
    setActiveBranchId(branchId);
    try {
      await authFetch('/api/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ activeBranchId: branchId }),
      });
      await fetchBootstrap(branchId);
      void sendDeviceHeartbeat(branchId);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to switch branch.');
    }
  };

  const handleSelectConsolidated = async () => {
    branchContextRef.current = 'ALL';
    saveBranchContext(businessIdRef.current, 'ALL');
    setConsolidatedMode(true);
    try {
      await fetchBootstrap('all');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to load consolidated view.');
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchForm.name.trim()) return;
    setBranchSaving(true);
    try {
      const res = await authFetch('/api/branches', {
        method: 'POST',
        body: JSON.stringify({
          ...branchForm,
          location: branchForm.city,
        }),
      });
      if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to create branch.'));
      const json = await res.json();
      setBranchForm({ name: '', city: '', phone: '', managerName: '', gstin: '', address: '' });
      setShowAddBranch(false);
      const nextBranchId = json.branch?.id ?? activeBranchId;
      if (nextBranchId) {
        branchContextRef.current = nextBranchId;
        saveBranchContext(businessIdRef.current, nextBranchId);
      }
      setConsolidatedMode(false);
      await fetchBootstrap(nextBranchId);
      showInfo(`Branch "${json.branch?.name}" created.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to create branch.');
    } finally {
      setBranchSaving(false);
    }
  };

  const handleCreateBill = async (payload: {
    customerId: number | null;
    customerName: string;
    customerPhone?: string;
    mode: PaymentMode;
    taxType?: 'INTRA' | 'INTER';
    discountAmount: number;
    packingCost?: number;
    additionalCost?: number;
    deliveryCost?: number;
    reference?: string;
    splitPayments?: Array<{ mode: 'Cash' | 'UPI' | 'Card' | 'Online' | 'Credit'; amount: number; reference?: string }>;
    orderType?: OrderType;
    tableNumber?: string;
    items: InvoiceItem[];
    estimatedTotal: number;
  }) => {
    if (!data) return;
    const clientRequestId = makeRequestId();
    const branchId = data.activeBranchId;

    if (!navigator.onLine) {
      const next = enqueueOfflineBill({
        clientRequestId,
        createdAt: new Date().toISOString(),
        branchId,
        customerId: payload.customerId,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        mode: payload.mode,
        taxType: payload.taxType,
        discountAmount: payload.discountAmount,
        packingCost: payload.packingCost ?? 0,
        additionalCost: payload.additionalCost ?? 0,
        deliveryCost: payload.deliveryCost ?? 0,
        reference: payload.reference,
        splitPayments: payload.splitPayments,
        orderType: isValidOrderType(payload.orderType) ? payload.orderType : undefined,
        tableNumber: payload.orderType === 'Dine-in' ? payload.tableNumber : undefined,
        items: payload.items.map((it) => ({
          productId: it.productId,
          variantId: it.variantId ?? undefined,
          batchNumber: it.batchNumber || undefined,
          modifierOptionIds: it.modifierOptionIds ?? undefined,
          customAddOns: it.customAddOns ?? undefined,
          name: it.name,
          qty: it.qty,
          weightQty: it.weightQty ?? 1,
          price: it.price,
          discountPct: it.discountPct,
        })),
        estimatedTotal: payload.estimatedTotal,
      });
      setOfflineCount(next.length);
      showInfo('Offline: bill queued locally and will sync automatically when reconnected.');
      return;
    }

    const res = await authFetch('/api/invoices', {
      method: 'POST',
      body: JSON.stringify({
        branchId,
        customerId: payload.customerId,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        mode: payload.mode,
        taxType: payload.taxType ?? 'INTRA',
        discountAmount: payload.discountAmount,
        packingCost: payload.packingCost ?? 0,
        additionalCost: payload.additionalCost ?? 0,
        deliveryCost: payload.deliveryCost ?? 0,
        reference: payload.reference,
        splitPayments: payload.splitPayments,
        orderType: isValidOrderType(payload.orderType) ? payload.orderType : undefined,
        tableNumber: payload.orderType === 'Dine-in' ? payload.tableNumber : undefined,
        clientRequestId,
        items: payload.items.map((it) => ({
          productId: it.productId,
          qty: it.qty,
          weightQty: it.weightQty ?? 1,
          discountPct: it.discountPct,
          variantId: it.variantId ?? undefined,
          batchNumber: it.batchNumber || undefined,
          modifierOptionIds: it.modifierOptionIds ?? undefined,
          customAddOns: it.customAddOns ?? undefined,
        })),
      }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorResponse(res, 'Failed to generate invoice.'));
    }
    const json = await res.json();
    const created = json.invoice as Invoice;
    await fetchBootstrap(branchId);
    setCreatedInvoice(created);
  };

  const handleMarkInvoicePaid = async (invoiceId: number) => {
    try {
      const res = await authFetch(`/api/invoices/${invoiceId}/mark-paid`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'UPI' }),
      });
      if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to mark invoice paid.'));
      await fetchBootstrap();
      setSelectedInvoice((curr) => (curr && curr.id === invoiceId ? { ...curr, status: 'Paid' } : curr));
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update invoice.');
    }
  };

  const handleAdjustStock = async (productId: number, delta: number, reason?: string) => {
    if (!data) return;
    try {
      const res = await authFetch(`/api/products/${productId}/stock`, {
        method: 'POST',
        body: JSON.stringify({ branchId: data.activeBranchId, delta, reason }),
      });
      if (!res.ok) throw new Error(await parseErrorResponse(res, 'Stock update failed.'));
      await fetchBootstrap();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Stock update failed.');
    }
  };

  const handleAddProduct = async (prod: Omit<Product, 'id' | 'productCode' | 'soldToday' | 'revenueToday'>) => {
    if (!data) return;
    const res = await authFetch('/api/products', {
      method: 'POST',
      body: JSON.stringify({ ...prod, branchId: data.activeBranchId }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to add product.'));
    await fetchBootstrap();
  };

  const handleUpdateProduct = async (id: number, patch: Partial<Product>) => {
    const res = await authFetch(`/api/products/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to update product.'));
    await fetchBootstrap();
  };

  const handleArchiveProduct = async (id: number) => {
    try {
      const res = await authFetch(`/api/products/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to delete product.'));
      const json = await res.json().catch(() => null);
      await fetchBootstrap();
      if (json?.permanentlyDeleted > 0) {
        showInfo('Product permanently deleted.');
      } else {
        showInfo('Product archived to preserve invoice/stock history.');
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete product.');
    }
  };

  const handleBulkDeleteProducts = async (productIds: number[]) => {
    const res = await authFetch('/api/products/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ productIds }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Bulk delete failed.'));
    const report = await res.json();
    await fetchBootstrap();
    return report;
  };

  const handleDeleteAllProducts = async (confirmation: string) => {
    const res = await authFetch('/api/products/delete-all', {
      method: 'POST',
      body: JSON.stringify({ confirmation }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to delete all products.'));
    const report = await res.json();
    await fetchBootstrap();
    return report;
  };

  const handleImportProducts = async (rows: ParsedProductRow[], updateExisting: boolean) => {
    if (!data) return { imported: 0, updated: 0, skipped: 0, errors: [] };
    const res = await authFetch('/api/products/import', {
      method: 'POST',
      body: JSON.stringify({
        branchId: data.activeBranchId,
        updateExisting,
        rows: rows.map((r) => ({
          productCode: r.productCode,
          sku: r.sku,
          barcode: r.barcode,
          hsnCode: r.hsnCode,
          name: r.name,
          category: r.category,
          price: r.price,
          mrp: r.mrp,
          cost: r.cost,
          gstRate: r.gstRate,
          stock: r.stock,
          reorderLevel: r.reorderLevel,
          unit: r.unit,
          description: r.description,
          color: r.color,
          size: r.size,
          brand: r.brand,
          fabric: r.fabric,
          extraAttributes: r.extraAttributes,
        })),
      }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Import failed.'));
    const report = await res.json();
    await fetchBootstrap();
    return report;
  };

  const handleAddCustomer = async (c: Omit<Customer, 'id' | 'totalSpent' | 'lastVisit' | 'status'>) => {
    const res = await authFetch('/api/customers', {
      method: 'POST',
      body: JSON.stringify(c),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to add customer.'));
    await fetchBootstrap();
  };

  const handleRecordCustomerPayment = async (
    customerId: number,
    amount: number,
    mode: Exclude<PaymentMode, 'Udhaar'>,
    reference?: string
  ) => {
    if (!data) return;
    const res = await authFetch(`/api/customers/${customerId}/payment`, {
      method: 'POST',
      body: JSON.stringify({ amount, mode, reference, branchId: data.activeBranchId }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to record payment.'));
    await fetchBootstrap();
  };

  const handleAddSupplier = async (s: Omit<Supplier, 'id'>) => {
    const res = await authFetch('/api/suppliers', {
      method: 'POST',
      body: JSON.stringify(s),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to add supplier.'));
    await fetchBootstrap();
  };

  const handleCreatePO = async (po: { supplierId: number; productId: number; qty: number }) => {
    if (!data) return;
    const res = await authFetch('/api/purchases', {
      method: 'POST',
      body: JSON.stringify({ ...po, branchId: data.activeBranchId }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to raise purchase order.'));
    await fetchBootstrap();
  };

  const handleReceivePO = async (poId: number) => {
    try {
      const res = await authFetch(`/api/purchases/${poId}/receive`, { method: 'POST' });
      if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to mark PO received.'));
      await fetchBootstrap();
      showInfo('Purchase order received and stock ledger updated.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to receive purchase order.');
    }
  };

  const handleAddExpense = async (ex: Omit<Expense, 'id' | 'branchId'>) => {
    if (!data) return;
    const res = await authFetch('/api/expenses', {
      method: 'POST',
      body: JSON.stringify({ ...ex, branchId: data.activeBranchId }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to log expense.'));
    await fetchBootstrap();
  };

  const handleDeleteExpense = async (id: number) => {
    try {
      const res = await authFetch(`/api/expenses/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to delete expense.'));
      await fetchBootstrap();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to delete expense.');
    }
  };

  const handleAddEmployee = async (emp: {
    name: string;
    email?: string;
    phone?: string;
    role: string;
    shift: string;
    salary: number;
  }) => {
    if (!data) return;
    const res = await authFetch('/api/employees', {
      method: 'POST',
      body: JSON.stringify({ ...emp, branchId: data.activeBranchId }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to invite staff.'));
    await fetchBootstrap();
  };

  const handleUpdateEmployee = async (id: number, patch: { status?: string; inviteStatus?: string }) => {
    try {
      const res = await authFetch(`/api/employees/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to update employee.'));
      await fetchBootstrap();
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Failed to update employee.');
    }
  };

  const handleMarkNotificationRead = async (id: number) => {
    try {
      await authFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      await fetchBootstrap();
    } catch {
      // Non-critical
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await authFetch('/api/notifications/read-all', { method: 'POST' });
      await fetchBootstrap();
    } catch {
      // Non-critical
    }
  };

  const handleSaveSettings = async (next: StoreSettings) => {
    const res = await authFetch('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        businessName: next.businessName,
        gstin: next.gstin,
        phone: next.phone,
        email: next.email,
        address: next.address,
        invoicePrefix: next.invoicePrefix,
        defaultGstRate: next.defaultGstRate,
        printerWidth: next.printerWidth,
        upiId: next.upiId,
        invoiceTerms: next.invoiceTerms,
        deviceLimit: next.deviceLimit,
        businessLogoUrl: next.businessLogoUrl,
        allowOversell: next.allowOversell,
        posShortcuts: next.posShortcuts,
      }),
    });
    if (!res.ok) throw new Error(await parseErrorResponse(res, 'Failed to save settings.'));
    await fetchBootstrap();
  };

  // Super Admin Portal route (strictly separate from normal tenant app UI)
  if (currentPath === '/admin' || currentPath.startsWith('/admin/')) {
    return (
      <SuperAdminPortal
        onExitToApp={() => {
          window.history.pushState({}, '', '/');
          setCurrentPath('/');
        }}
      />
    );
  }

  // Public QR Product & Shared Invoice routes (accessible without auth)
  if (currentPath.startsWith('/p/')) {
    const code = decodeURIComponent(currentPath.slice(3).split('/')[0] || '');
    return <PublicProductPage code={code} />;
  }
  if (currentPath.startsWith('/i/')) {
    const token = decodeURIComponent(currentPath.slice(3).split('/')[0] || '');
    return <PublicInvoicePage token={token} />;
  }

  // Suspended / Inactive business lockout overlay (non-destructive; data preserved)
  if (accountLock) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9]">
        <div className="max-w-md w-full bg-white dark:bg-[#111827] border border-amber-200 dark:border-amber-500/30 rounded-2xl p-8 text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-headline text-xl font-bold">
            Business Account {accountLock.status}
          </h1>
          <p className="text-xs text-slate-500 leading-relaxed">{accountLock.message}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setAccountLock(null);
                void loadAccountAndData();
              }}
              className="flex-1 h-10 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
            >
              Check Status
            </button>
            <button
              type="button"
              onClick={() => {
                setAccountLock(null);
                void handleSignOut();
              }}
              className="flex-1 h-10 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Revoked device lockout overlay
  if (revokedReason) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9]">
        <div className="max-w-md w-full bg-white dark:bg-[#111827] border border-red-200 dark:border-red-500/30 rounded-2xl p-8 text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-red-50 dark:bg-red-500/15 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
            <Ban className="w-6 h-6" />
          </div>
          <h1 className="font-headline text-xl font-bold">Device Access Revoked</h1>
          <p className="text-xs text-slate-500 leading-relaxed">{revokedReason}</p>
          <button
            type="button"
            onClick={() => {
              setRevokedReason(null);
              void handleSignOut();
            }}
            className="w-full h-10 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // Auth / Loading / Onboarding gates
  if (!authReady || (fbUser && bootLoading && !data && !needsOnboarding)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9]">
        <div className="flex items-center gap-2.5 text-sm text-slate-500 dark:text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400" />
          Loading SmartBill workspace...
        </div>
      </div>
    );
  }

  if (!fbUser) {
    return <AuthScreen />;
  }

  // Gate password-based registrations behind email verification before workspace provisioning
  const effectiveUser = auth.currentUser ?? fbUser;
  const isEmailVerified = Boolean(effectiveUser.emailVerified || verifiedTick > 0);
  const usesPasswordOnly =
    effectiveUser.providerData.some((p) => p.providerId === 'password') &&
    !effectiveUser.providerData.some((p) => p.providerId === 'google.com');
  if (usesPasswordOnly && !isEmailVerified) {
    return (
      <EmailVerificationScreen
        email={effectiveUser.email ?? ''}
        onVerified={() => {
          setVerifiedTick((n) => n + 1);
          void loadAccountAndData(true);
        }}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (needsOnboarding) {
    return (
      <>
        <BusinessOnboardingScreen
          defaultEmail={profile?.email ?? fbUser.email ?? ''}
          defaultName={profile?.displayName ?? fbUser.displayName ?? ''}
          defaultPhone={profile?.phone ?? ''}
          onComplete={handleBusinessRegister}
          onSignOut={() => void handleSignOut()}
          onConnectExisting={() => setShowConnectDevice(true)}
        />
        <ConnectExistingDeviceModal
          open={showConnectDevice}
          autoOpenScanner={connectAutoScan}
          onClose={() => {
            setShowConnectDevice(false);
            setConnectAutoScan(false);
          }}
          onApproved={() => {
            setShowConnectDevice(false);
            setConnectAutoScan(false);
            void loadAccountAndData();
          }}
        />
      </>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 bg-[#F8FAFC] dark:bg-[#0B1120] text-[#111827] dark:text-[#F1F5F9]">
        {banner && (
          <div className="max-w-md w-full p-3 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 text-xs">
            {banner.message}
          </div>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => void loadAccountAndData()}
            className="px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const activeBranch = data.branches.find((b) => b.id === data.activeBranchId) ?? data.branches[0];
  const unreadCount = data.notifications.filter((n) => !n.read).length;
  const userRole = profile?.role ?? 'Owner';
  const syncState = getSyncState(offlineCount);

  const enabledFeatures = data.enabledFeatures;
  const businessType = data.settings.businessType ?? 'general_retail';
  const inventoryEnabled = data.settings.inventoryEnabled !== false;
  const enabledModules = data.settings.enabledModules;

  // First-login business configuration wizard — shown before the dashboard for newly created businesses.
  if (data.settings.onboardingCompleted === false && isOwnerRole(userRole)) {
    return (
      <BusinessOnboardingWizard
        businessName={data.settings.businessName}
        onSignOut={() => void handleSignOut()}
        onComplete={async (payload) => {
          const res = await authFetch('/api/onboarding/complete', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            throw new Error(await parseErrorResponse(res, 'Failed to save business configuration.'));
          }
          await fetchBootstrap();
          setActiveSection('dashboard');
          showInfo('Workspace configured and ready!');
        }}
      />
    );
  }

  const navToModule: Partial<Record<NavSection, string>> = {
    dashboard: 'dashboard',
    pos: 'pos',
    invoices: 'invoices',
    'products-qr': 'products',
    inventory: 'products',
    customers: 'customers',
    purchases: 'purchases',
    suppliers: 'suppliers',
    payments: 'payments',
    expenses: 'expenses',
    reports: 'reports',
    employees: 'employees',
    branches: 'branches',
    devices: 'devices',
    integrations: 'integrations',
    settings: 'settings',
  };

  const activeFeatureKey = NAV_TO_FEATURE[activeSection];
  const activeModKey = navToModule[activeSection];
  const activeSectionAllowed =
    !isStockModuleHidden(activeSection, inventoryEnabled) &&
    (!Array.isArray(enabledModules) || !activeModKey || enabledModules.includes(activeModKey)) &&
    (!activeFeatureKey || isFeatureEnabled(enabledFeatures, activeFeatureKey));
  const firstEnabledSection: NavSection =
    (['dashboard', 'pos', 'invoices', 'products-qr', 'inventory', 'customers', 'settings'] as NavSection[]).find(
      (s) => {
        if (isStockModuleHidden(s, inventoryEnabled)) return false;
        const mk = navToModule[s];
        if (Array.isArray(enabledModules) && mk && !enabledModules.includes(mk)) return false;
        const fk = NAV_TO_FEATURE[s];
        return !fk || isFeatureEnabled(enabledFeatures, fk);
      }
    ) ?? 'settings';

  return (
    <Layout
      activeSection={activeSection}
      onNavigate={setActiveSection}
      branches={data.branches}
      activeBranchId={data.activeBranchId}
      consolidatedMode={consolidatedMode}
      isOrgAdmin={Boolean(data.isOrgAdmin || isOrgAdminRole(userRole))}
      onChangeBranch={(branchId) => void handleChangeBranch(branchId)}
      onSelectConsolidated={() => void handleSelectConsolidated()}
      onAddBranch={() => setShowAddBranch(true)}
      businessName={data.settings.businessName}
      ownerName={profile?.displayName ?? data.settings.ownerName}
      userRole={userRole}
      enabledFeatures={enabledFeatures}
      businessType={businessType}
      inventoryEnabled={inventoryEnabled}
      enabledModules={enabledModules}
      onSignOut={() => void handleSignOut()}
      darkMode={darkMode}
      onToggleTheme={() => void handleToggleTheme()}
      unreadNotifications={unreadCount}
      connectedDevicesCount={Math.max(connectedDevices, data.connectedClients)}
      syncState={syncState}
      pendingOfflineCount={offlineCount}
      invoices={data.invoices}
      products={data.products}
      customers={data.customers}
      onSelectInvoice={setSelectedInvoice}
      onOpenSearch={() => setSearchOpen(true)}
    >
      {banner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl text-xs font-medium ${
            banner.type === 'error'
              ? 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-500/30'
              : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {banner.type === 'error' && <AlertTriangle className="w-4 h-4 shrink-0" />}
            {banner.message}
          </span>
          <button type="button" onClick={() => setBanner(null)} className="cursor-pointer shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {legacyDetected && !legacyDismissed && isOwnerRole(userRole) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs">
          <span className="inline-flex items-center gap-2 font-medium">
            <Database className="w-4 h-4 shrink-0" />
            Previous browser-saved SmartBill data was detected on this device. Preview and safely migrate genuine records to PostgreSQL.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMigration(true)}
              className="px-3 py-1.5 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-medium cursor-pointer"
            >
              Open Migration Tool
            </button>
            <button type="button" onClick={() => setLegacyDismissed(true)} className="cursor-pointer p-0.5">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div key={activeSection} className="animate-sb-page">
      {!activeSectionAllowed && (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center max-w-lg mx-auto my-8 space-y-3">
          <div className="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5" />
          </div>
          <h2 className="font-headline text-lg font-bold text-slate-900 dark:text-white">
            This feature is not enabled for your account
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Your existing records are safely preserved. Contact your platform administrator if you need access to this module.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection(firstEnabledSection)}
            className="inline-flex items-center justify-center px-4 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            Back to Workspace
          </button>
        </div>
      )}

      {activeSectionAllowed && activeSection === 'dashboard' && (
        <DashboardView
          activeBranch={activeBranch}
          branches={data.branches}
          consolidatedMode={consolidatedMode}
          businessName={data.settings.businessName}
          ownerName={profile?.displayName ?? data.settings.ownerName}
          products={data.products}
          invoices={data.invoices}
          customers={data.customers}
          expenses={data.expenses}
          enabledFeatures={enabledFeatures}
          businessType={businessType}
          inventoryEnabled={inventoryEnabled}
          enabledModules={enabledModules}
          onNavigate={setActiveSection}
          onQuickScan={() => {
            setPosAutoScan(true);
            setActiveSection('pos');
          }}
          onSelectInvoice={setSelectedInvoice}
        />
      )}

      {activeSectionAllowed && activeSection === 'pos' && (
        <POSView
          products={data.products}
          customers={data.customers}
          activeBranchId={data.activeBranchId}
          isOnline={browserOnline}
          allowOversell={Boolean(data.settings.allowOversell)}
          inventoryEnabled={inventoryEnabled}
          businessType={businessType}
          posShortcuts={data.settings.posShortcuts}
          userRole={userRole}
          autoOpenScanner={posAutoScan}
          onAutoScannerHandled={() => setPosAutoScan(false)}
          onCustomerCreated={() => void fetchBootstrap()}
          onShortcutsSaved={(nextShortcuts) => {
            setData((prev) =>
              prev ? { ...prev, settings: { ...prev.settings, posShortcuts: nextShortcuts } } : prev
            );
          }}
          onCreateBill={handleCreateBill}
        />
      )}

      {activeSectionAllowed && activeSection === 'invoices' && (
        <InvoicesView
          invoices={data.invoices}
          settings={data.settings}
          branches={data.branches}
          activeBranchId={data.activeBranchId}
          consolidatedMode={consolidatedMode}
          isOrgAdmin={Boolean(data.isOrgAdmin || isOrgAdminRole(userRole))}
          onSwitchScope={(scope) => {
            if (scope === 'all') void handleSelectConsolidated();
            else void handleChangeBranch(data.activeBranchId || activeBranch.id);
          }}
          onSelectInvoice={setSelectedInvoice}
          onShareInvoice={setShareInvoice}
          onMarkPaid={(id) => void handleMarkInvoicePaid(id)}
          onNewBill={() => setActiveSection('pos')}
          onToast={(type, title, message) => pushToast(type, title, message)}
        />
      )}

      {activeSectionAllowed && activeSection === 'products-qr' && (
        <ProductsQRView
          products={data.products}
          businessName={data.settings.businessName}
          userRole={userRole}
          onNavigate={setActiveSection}
          onArchiveProduct={handleArchiveProduct}
          onRefresh={async () => {
            await fetchBootstrap();
          }}
          onToast={(type, title, message) => pushToast(type, title, message)}
        />
      )}

      {activeSectionAllowed && activeSection === 'inventory' && (
        <InventoryView
          products={data.products}
          stockMovements={data.stockMovements}
          activeBranchId={data.activeBranchId}
          branches={data.branches}
          consolidatedMode={consolidatedMode}
          businessName={data.settings.businessName}
          nextProductSeq={data.settings.nextProductSeq}
          userRole={userRole}
          businessType={businessType}
          inventoryEnabled={inventoryEnabled}
          onAdjustStock={handleAdjustStock}
          onAddProduct={handleAddProduct}
          onUpdateProduct={handleUpdateProduct}
          onArchiveProduct={handleArchiveProduct}
          onBulkDeleteProducts={handleBulkDeleteProducts}
          onDeleteAllProducts={handleDeleteAllProducts}
          onImportProducts={handleImportProducts}
          onRefresh={() => void fetchBootstrap()}
        />
      )}

      {activeSectionAllowed && activeSection === 'customers' && (
        <CustomersView
          customers={data.customers}
          invoices={data.invoices}
          payments={data.payments}
          onSelectInvoice={setSelectedInvoice}
          onAddCustomer={handleAddCustomer}
          onRecordPayment={handleRecordCustomerPayment}
        />
      )}

      {activeSectionAllowed && activeSection === 'suppliers' && (
        <SuppliersView suppliers={data.suppliers} onAddSupplier={handleAddSupplier} />
      )}

      {activeSectionAllowed && activeSection === 'purchases' && (
        <PurchasesView
          purchases={data.purchases}
          suppliers={data.suppliers}
          products={data.products}
          onCreatePO={handleCreatePO}
          onMarkReceived={handleReceivePO}
        />
      )}

      {activeSectionAllowed && activeSection === 'payments' && (
        <PaymentsView
          payments={data.payments}
          branches={data.branches}
          consolidatedMode={consolidatedMode}
        />
      )}

      {activeSectionAllowed && activeSection === 'expenses' && (
        <ExpensesView
          expenses={data.expenses}
          branches={data.branches}
          consolidatedMode={consolidatedMode}
          onAddExpense={handleAddExpense}
          onDeleteExpense={handleDeleteExpense}
        />
      )}

      {activeSectionAllowed && activeSection === 'reports' && (
        <ReportsView
          invoices={data.invoices}
          expenses={data.expenses}
          products={data.products}
          customers={data.customers}
          payments={data.payments}
          stockMovements={data.stockMovements}
          branches={data.branches}
          activeBranch={activeBranch}
          consolidatedMode={consolidatedMode}
        />
      )}

      {activeSectionAllowed && activeSection === 'employees' && (
        <EmployeesView
          employees={data.employees}
          userRole={userRole}
          onUpdateEmployee={handleUpdateEmployee}
          onAddEmployee={handleAddEmployee}
        />
      )}

      {activeSectionAllowed && activeSection === 'branches' && (
        <BranchesView
          branches={data.branches}
          activeBranchId={data.activeBranchId}
          products={data.products}
          businessCode={data.businessCode || profile?.businessCode}
          userRole={userRole}
          onSwitchBranch={(branchId) => void handleChangeBranch(branchId)}
          onRefreshWorkspace={async () => {
            await fetchBootstrap();
          }}
          onToast={(type, title, message) => pushToast(type, title, message)}
        />
      )}

      {activeSectionAllowed && activeSection === 'devices' && (
        <DevicesView
          devices={data.devices}
          branches={data.branches}
          connectedClients={Math.max(connectedDevices, data.connectedClients)}
          userRole={userRole}
          onRefreshHeartbeat={async () => {
            await sendDeviceHeartbeat(data.activeBranchId);
            await fetchBootstrap();
          }}
          onOpenScanPairing={() => {
            setConnectAutoScan(true);
            setShowConnectDevice(true);
          }}
          onToast={(type, title, message) => pushToast(type, title, message)}
        />
      )}

      {activeSectionAllowed && activeSection === 'notifications' && (
        <NotificationsView
          notifications={data.notifications}
          onMarkRead={handleMarkNotificationRead}
          onMarkAllRead={handleMarkAllNotificationsRead}
          onNavigate={setActiveSection}
        />
      )}

      {activeSectionAllowed && activeSection === 'integrations' && <IntegrationsView userRole={userRole} />}

      {activeSection === 'settings' && (
        <SettingsView
          settings={data.settings}
          auditLogs={data.auditLogs}
          userRole={userRole}
          userEmail={profile?.email ?? effectiveUser.email ?? ''}
          emailVerified={isEmailVerified}
          businessCode={profile?.businessCode ?? ''}
          hasLegacyData={legacyDetected}
          onSave={handleSaveSettings}
          onOpenMigration={() => setShowMigration(true)}
          onNavigateIntegrations={() => setActiveSection('integrations')}
        />
      )}
      </div>

      <GlobalSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        userRole={userRole}
        products={data.products}
        invoices={data.invoices}
        customers={data.customers}
        suppliers={data.suppliers}
        employees={data.employees}
        payments={data.payments}
        onNavigate={setActiveSection}
        onSelectInvoice={setSelectedInvoice}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {createdInvoice && (
        <InvoiceCreatedModal
          invoice={createdInvoice}
          settings={data.settings}
          onClose={() => setCreatedInvoice(null)}
          onShare={() => {
            const inv = createdInvoice;
            setCreatedInvoice(null);
            setShareInvoice(inv);
          }}
          onView={() => {
            const inv = createdInvoice;
            setCreatedInvoice(null);
            setSelectedInvoice(inv);
          }}
          onNewBill={() => {
            setCreatedInvoice(null);
            setActiveSection('pos');
          }}
        />
      )}

      {selectedInvoice && (
        <InvoiceModal
          invoice={selectedInvoice}
          settings={data.settings}
          onClose={() => setSelectedInvoice(null)}
          onMarkPaid={(id) => void handleMarkInvoicePaid(id)}
          onShare={(inv) => setShareInvoice(inv)}
        />
      )}

      {shareInvoice && (
        <InvoiceShareModal
          invoice={shareInvoice}
          settings={data.settings}
          userRole={userRole}
          onClose={() => setShareInvoice(null)}
          onToast={(type, title, message) => pushToast(type, title, message)}
        />
      )}

      <ConnectExistingDeviceModal
        open={showConnectDevice}
        autoOpenScanner={connectAutoScan}
        onClose={() => {
          setShowConnectDevice(false);
          setConnectAutoScan(false);
        }}
        onApproved={() => {
          setShowConnectDevice(false);
          setConnectAutoScan(false);
          void loadAccountAndData();
        }}
      />

      {showMigration && (
        <MigrationModal
          branchId={data.activeBranchId}
          onClose={() => {
            setShowMigration(false);
            if (hasLegacyLocalStorageData() && userRole === 'Owner') {
              authFetch('/api/migrate/status')
                .then((r) => (r.ok ? r.json() : null))
                .then((s) => setLegacyDetected(s?.hasVerifiedMigration ? false : true))
                .catch(() => setLegacyDetected(true));
            } else {
              setLegacyDetected(false);
            }
          }}
          onMigrated={() => {
            void fetchBootstrap();
          }}
        />
      )}

      {showAddBranch && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowAddBranch(false);
          }}
        >
          <form
            onSubmit={(e) => void handleCreateBranch(e)}
            className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-3.5 text-xs animate-sb-modal"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-headline text-base font-semibold">Add New Branch</h2>
              <button
                type="button"
                onClick={() => setShowAddBranch(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Branch Name *</label>
              <input
                required
                value={branchForm.name}
                onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })}
                placeholder="e.g. Koramangala Express"
                className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">City</label>
                <input
                  value={branchForm.city}
                  onChange={(e) => setBranchForm({ ...branchForm, city: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Phone</label>
                <input
                  value={branchForm.phone}
                  onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Branch Manager</label>
                <input
                  value={branchForm.managerName}
                  onChange={(e) => setBranchForm({ ...branchForm, managerName: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">GSTIN (optional)</label>
                <input
                  value={branchForm.gstin}
                  onChange={(e) => setBranchForm({ ...branchForm, gstin: e.target.value.toUpperCase() })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Address</label>
              <textarea
                rows={2}
                value={branchForm.address}
                onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAddBranch(false);
                setActiveSection('branches');
              }}
              className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Need QR pairing, 6-digit code, or branch settings? Open Branches →
            </button>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddBranch(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={branchSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {branchSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Create Branch
              </button>
            </div>
          </form>
        </div>
      )}
    </Layout>
  );
}
