import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  BarChart3,
  Bell,
  Building2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Cpu,
  CreditCard,
  FileText,
  Home,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Plus,
  QrCode,
  Receipt,
  ScanBarcode,
  Search,
  Settings,
  ShoppingBag,
  Sun,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { isFeatureEnabled, NAV_TO_FEATURE } from '../config/features';
import { getNavLabelOverrides, isStockModuleHidden } from '../config/businessConfig';
import { isOrgAdminRole } from '../config/roles';
import { Branch, Customer, Invoice, NavSection, Product, SyncState } from '../types';
import { getInitials } from '../utils/format';

interface LayoutProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  branches: Branch[];
  activeBranchId: number;
  consolidatedMode?: boolean;
  isOrgAdmin?: boolean;
  onChangeBranch: (branchId: number) => void;
  onSelectConsolidated?: () => void;
  onAddBranch: () => void;
  businessName?: string;
  ownerName: string;
  userRole: string;
  enabledFeatures?: Record<string, boolean>;
  businessType?: string;
  inventoryEnabled?: boolean;
  enabledModules?: string[];
  onSignOut: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  unreadNotifications: number;
  connectedDevicesCount: number;
  syncState: SyncState;
  pendingOfflineCount: number;
  invoices: Invoice[];
  products: Product[];
  customers: Customer[];
  onSelectInvoice: (inv: Invoice) => void;
  onOpenSearch?: () => void;
  children: React.ReactNode;
}

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'main',
    label: 'Main',
    items: [
      { id: 'dashboard', label: 'Home', icon: Home },
      { id: 'pos', label: 'New Sale', icon: ScanBarcode },
      { id: 'invoices', label: 'Sales', icon: FileText },
      { id: 'products-qr', label: 'Products', icon: QrCode },
      { id: 'customers', label: 'Customers', icon: Users },
    ],
  },
  {
    id: 'catalog',
    label: 'Inventory & Supply',
    items: [
      { id: 'inventory', label: 'Inventory', icon: Package },
      { id: 'purchases', label: 'Purchases', icon: ShoppingBag },
      { id: 'suppliers', label: 'Suppliers', icon: Truck },
    ],
  },
  {
    id: 'finance',
    label: 'Finance & Team',
    items: [
      { id: 'payments', label: 'Payments', icon: Wallet },
      { id: 'expenses', label: 'Expenses', icon: CreditCard },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
      { id: 'employees', label: 'Employees', icon: BadgeCheck },
      { id: 'branches', label: 'Branches', icon: Building2 },
    ],
  },
  {
    id: 'system',
    label: 'Tools & System',
    items: [
      { id: 'devices', label: 'Device Management', icon: Cpu },
      { id: 'notifications', label: 'Notifications', icon: Bell },
      { id: 'integrations', label: 'Integrations', icon: Plug },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const MORE_MENU_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Stock & Supply',
    items: [
      { id: 'products-qr', label: 'QR Management', icon: QrCode },
      { id: 'inventory', label: 'Inventory', icon: Package },
      { id: 'purchases', label: 'Purchases', icon: ShoppingBag },
      { id: 'suppliers', label: 'Suppliers', icon: Truck },
    ],
  },
  {
    title: 'Finance & Insights',
    items: [
      { id: 'expenses', label: 'Expenses', icon: CreditCard },
      { id: 'payments', label: 'Payments', icon: Wallet },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    title: 'Team & Settings',
    items: [
      { id: 'employees', label: 'Employees', icon: BadgeCheck },
      { id: 'branches', label: 'Branches', icon: Building2 },
      { id: 'devices', label: 'Device Management', icon: Cpu },
      { id: 'integrations', label: 'Integrations', icon: Plug },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const SECTION_LABELS: Record<NavSection, { group: string; title: string }> = {
  dashboard: { group: 'Main', title: 'Home' },
  pos: { group: 'Main', title: 'New Sale' },
  invoices: { group: 'Main', title: 'Sales' },
  'products-qr': { group: 'Main', title: 'Products & QR' },
  customers: { group: 'Main', title: 'Customers' },
  inventory: { group: 'Inventory & Supply', title: 'Inventory' },
  purchases: { group: 'Inventory & Supply', title: 'Purchases' },
  suppliers: { group: 'Inventory & Supply', title: 'Suppliers' },
  payments: { group: 'Finance & Team', title: 'Payments' },
  expenses: { group: 'Finance & Team', title: 'Expenses' },
  reports: { group: 'Finance & Team', title: 'Reports' },
  employees: { group: 'Finance & Team', title: 'Employees' },
  branches: { group: 'Finance & Team', title: 'Branches' },
  devices: { group: 'Tools & System', title: 'Device Management' },
  notifications: { group: 'Tools & System', title: 'Notifications' },
  integrations: { group: 'Tools & System', title: 'Integrations' },
  settings: { group: 'Tools & System', title: 'Settings' },
};

function findGroupForSection(section: NavSection): string {
  for (const g of NAV_GROUPS) {
    if (g.items.some((i) => i.id === section)) return g.id;
  }
  return 'main';
}

export function Layout({
  activeSection,
  onNavigate,
  branches,
  activeBranchId,
  consolidatedMode = false,
  isOrgAdmin = false,
  onChangeBranch,
  onSelectConsolidated,
  onAddBranch,
  businessName,
  ownerName,
  userRole,
  enabledFeatures,
  businessType,
  inventoryEnabled = true,
  enabledModules,
  onSignOut,
  darkMode,
  onToggleTheme,
  unreadNotifications,
  connectedDevicesCount,
  syncState,
  pendingOfflineCount,
  onOpenSearch,
  children,
}: LayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('smartbill_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const activeGroup = findGroupForSection(activeSection);
    return {
      main: true,
      catalog: activeGroup === 'catalog',
      finance: activeGroup === 'finance',
      system: activeGroup === 'system',
    };
  });
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const branchRef = useRef<HTMLDivElement>(null);

  const activeBranch = branches.find((b) => b.id === activeBranchId) ?? branches[0];
  const labelOverrides = getNavLabelOverrides(businessType, inventoryEnabled);
  const currentMeta = {
    ...(SECTION_LABELS[activeSection] ?? SECTION_LABELS.dashboard),
    title: labelOverrides[activeSection] ?? (SECTION_LABELS[activeSection] ?? SECTION_LABELS.dashboard).title,
  };

  // Ensure the group containing the active route opens cleanly
  useEffect(() => {
    const activeGroup = findGroupForSection(activeSection);
    setExpandedGroups((prev) => (prev[activeGroup] ? prev : { ...prev, [activeGroup]: true }));
  }, [activeSection]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (branchRef.current && !branchRef.current.contains(e.target as Node)) {
        setBranchMenuOpen(false);
      }
    };
    if (branchMenuOpen) {
      document.addEventListener('mousedown', handleOutside);
      return () => document.removeEventListener('mousedown', handleOutside);
    }
  }, [branchMenuOpen]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('smartbill_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const toggleGroup = (id: string) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleNav = (id: NavSection) => {
    onNavigate(id);
    setSidebarOpen(false);
    setMoreOpen(false);
  };

  const syncLabel =
    syncState === 'offline'
      ? pendingOfflineCount > 0
        ? `Offline · ${pendingOfflineCount} queued`
        : 'Offline mode'
      : pendingOfflineCount > 0
      ? `Syncing ${pendingOfflineCount}...`
      : syncState === 'online'
      ? `${connectedDevicesCount} device${connectedDevicesCount === 1 ? '' : 's'} synced`
      : 'Connecting...';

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

  const isNavAllowed = (section: NavSection) => {
    if (isStockModuleHidden(section, inventoryEnabled)) return false;
    if (Array.isArray(enabledModules) && enabledModules.length > 0) {
      const modKey = navToModule[section];
      if (modKey && !enabledModules.includes(modKey)) return false;
    }
    const key = NAV_TO_FEATURE[section];
    return !key || isFeatureEnabled(enabledFeatures, key);
  };

  const relabelItem = (item: NavItem): NavItem => ({
    ...item,
    label: labelOverrides[item.id] ?? item.label,
  });

  const visibleNavGroups = NAV_GROUPS.map((g) => ({
    ...g,
    label: g.id === 'catalog' && !inventoryEnabled ? 'Catalog' : g.label,
    items: g.items.filter((i) => isNavAllowed(i.id)).map(relabelItem),
  })).filter((g) => g.items.length > 0);

  const visibleMoreGroups = MORE_MENU_GROUPS.map((g) => ({
    ...g,
    title: g.title === 'Stock & Supply' && !inventoryEnabled ? 'Catalog' : g.title,
    items: g.items.filter((i) => isNavAllowed(i.id)).map(relabelItem),
  })).filter((g) => g.items.length > 0);

  const visibleMobileTabs = (
    [
      { id: 'dashboard', label: 'Home', icon: Home },
      { id: 'invoices', label: labelOverrides.invoices ?? 'Sales', icon: FileText },
      { id: inventoryEnabled ? 'products-qr' : 'inventory', label: inventoryEnabled ? 'Products' : (labelOverrides.inventory ?? 'Items'), icon: Package },
      { id: 'customers', label: 'Customers', icon: Users },
    ] as Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }>
  ).filter((item) => isNavAllowed(item.id));

  const posEnabled = isNavAllowed('pos');
  const multiBranchEnabled = isFeatureEnabled(enabledFeatures, 'multi_branch_management');

  const isMoreActive = !visibleMobileTabs.some((t) => t.id === activeSection) && activeSection !== 'pos';

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F6F8FB] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[2px] lg:hidden animate-sb-fade"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar (Desktop collapsible + Mobile drawer via hamburger) */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 lg:z-30 h-screen bg-white dark:bg-[#111827] border-r border-slate-200/90 dark:border-slate-800 flex flex-col justify-between transition-[width,transform] duration-200 ease-out shrink-0 ${
          collapsed ? 'lg:w-[64px] w-60' : 'w-56'
        } ${sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="flex flex-col min-h-0 flex-1">
          {/* Brand */}
          <div
            className={`h-12 lg:h-14 flex items-center justify-between px-3 border-b border-slate-200/80 dark:border-slate-800 shrink-0 ${
              collapsed ? 'lg:justify-center lg:px-2' : ''
            }`}
          >
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              title={collapsed ? businessName || 'SmartBill' : undefined}
              className="flex items-center gap-2 text-left min-w-0 cursor-pointer"
            >
              <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                <Receipt className="w-3.5 h-3.5" />
              </div>
              <span
                className={`font-headline text-[15px] font-bold tracking-tight text-slate-900 dark:text-white truncate ${
                  collapsed ? 'lg:hidden' : ''
                }`}
              >
                {businessName || 'SmartBill'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation"
              className="lg:hidden min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Branch Switcher */}
          <div className={`px-2.5 pt-2.5 pb-1 shrink-0 ${collapsed ? 'lg:px-2' : ''}`} ref={branchRef}>
            <div className="relative">
              <button
                type="button"
                onClick={() => setBranchMenuOpen((o) => !o)}
                title={
                  collapsed
                    ? consolidatedMode
                      ? 'All Branches · Consolidated Business View'
                      : `Branch: ${activeBranch?.name ?? 'Main Store'}`
                    : undefined
                }
                className={`w-full rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200/90 dark:border-slate-700/80 flex items-center gap-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer ${
                  collapsed ? 'lg:justify-center lg:p-1.5 px-2.5 py-1.5 justify-between' : 'px-2.5 py-1.5 justify-between'
                }`}
              >
                <div className={`min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
                  <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 block leading-tight">
                    {consolidatedMode ? 'Consolidated' : 'Branch'}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 block truncate leading-tight">
                    {consolidatedMode ? 'All Branches' : activeBranch?.name ?? 'Main Store'}
                  </span>
                </div>
                <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>

              {branchMenuOpen && (
                <div
                  className={`absolute z-50 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-lg py-1.5 animate-sb-modal ${
                    collapsed ? 'lg:left-full lg:top-0 lg:ml-2 lg:w-56 left-0 right-0' : 'left-0 right-0'
                  }`}
                >
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400">
                    Switch branch
                  </div>
                  {(isOrgAdmin || isOrgAdminRole(userRole)) && branches.length > 1 && onSelectConsolidated && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConsolidated();
                        setBranchMenuOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer border-b border-slate-100 dark:border-slate-800 mb-1 ${
                        consolidatedMode
                          ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400 font-semibold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="truncate">All Branches</div>
                      <div className="text-[10px] font-normal text-slate-400 truncate">Consolidated Business View</div>
                    </button>
                  )}
                  {branches.map((br) => (
                    <button
                      key={br.id}
                      type="button"
                      onClick={() => {
                        onChangeBranch(br.id);
                        setBranchMenuOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer ${
                        !consolidatedMode && br.id === activeBranchId
                          ? 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400 font-semibold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="truncate">{br.name}</div>
                      <div className="text-[10px] font-normal font-mono text-slate-400 truncate">
                        {['Branch-specific View', br.branchCode].filter(Boolean).join(' · ')}
                      </div>
                    </button>
                  ))}
                  {(isOrgAdmin || isOrgAdminRole(userRole) || userRole === 'Store Manager') && multiBranchEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setBranchMenuOpen(false);
                        setSidebarOpen(false);
                        onAddBranch();
                      }}
                      className="w-full text-left px-3 py-2 mt-1 text-xs font-medium text-blue-600 dark:text-blue-400 border-t border-slate-100 dark:border-slate-800 flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add / Manage Branches
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Grouped Collapsible Navigation */}
          <nav
            aria-label="Main navigation"
            className={`flex-1 overflow-y-auto px-2.5 py-2 space-y-2 ${collapsed ? 'lg:px-2 lg:space-y-1.5' : ''}`}
          >
            {visibleNavGroups.map((group) => {
              const isExpanded = expandedGroups[group.id] === true;
              return (
                <div key={group.id} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className={`w-full flex items-center justify-between px-2 py-1 text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer rounded-md ${
                      collapsed ? 'lg:hidden' : ''
                    }`}
                  >
                    <span>{group.label}</span>
                    {isExpanded ? (
                      <ChevronDown className="w-3 h-3 text-slate-400" />
                    ) : (
                      <ChevronRight className="w-3 h-3 text-slate-400" />
                    )}
                  </button>

                  {collapsed && (
                    <div className="hidden lg:block h-px bg-slate-100 dark:bg-slate-800 my-1 mx-2 first:hidden" />
                  )}

                  {(isExpanded || collapsed) &&
                    group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeSection === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNav(item.id)}
                          title={collapsed ? item.label : undefined}
                          aria-label={item.label}
                          className={`group relative w-full flex items-center gap-2 rounded-lg text-[13px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap min-h-[34px] ${
                            collapsed
                              ? 'lg:justify-center lg:px-0 px-2.5 py-1.5 justify-between'
                              : 'px-2.5 py-1.5 justify-between'
                          } ${
                            isActive
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                isActive
                                  ? 'text-white'
                                  : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-700 dark:group-hover:text-slate-200'
                              }`}
                            />
                            <span className={`truncate ${collapsed ? 'lg:hidden' : ''}`}>{item.label}</span>
                          </span>

                          {item.id === 'notifications' && unreadNotifications > 0 && (
                            <span
                              className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                                isActive ? 'text-white/90' : 'text-red-600 dark:text-red-400'
                              } ${collapsed ? 'lg:hidden' : ''}`}
                            >
                              {unreadNotifications > 9 ? '9+' : unreadNotifications}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer */}
        <div className={`border-t border-slate-200/80 dark:border-slate-800 p-2.5 space-y-1.5 shrink-0 ${collapsed ? 'lg:p-2' : ''}`}>
          <button
            type="button"
            onClick={() => handleNav('devices')}
            className={`w-full text-left px-2 py-0.5 rounded-md text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer truncate ${
              syncState === 'offline'
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-500 dark:text-slate-400'
            } ${collapsed ? 'lg:hidden' : ''}`}
          >
            {syncLabel}
          </button>

          <div className={`flex items-center gap-2 ${collapsed ? 'lg:flex-col' : 'justify-between'}`}>
            <div className="flex items-center gap-2 min-w-0" title={collapsed ? `${ownerName} (${userRole})` : undefined}>
              <div className="w-7 h-7 rounded-full bg-slate-900 dark:bg-slate-700 text-white flex items-center justify-center text-[10px] font-semibold shrink-0">
                {getInitials(ownerName || 'U')}
              </div>
              <div className={`min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 block truncate">
                  {ownerName}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block truncate">
                  {userRole}
                </span>
              </div>
            </div>

            <div className={`flex items-center gap-0.5 shrink-0 ${collapsed ? 'lg:flex-col' : ''}`}>
              <button
                type="button"
                onClick={toggleCollapsed}
                title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Header */}
        <header className="sticky top-0 z-20 h-12 lg:h-14 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-b border-slate-200/90 dark:border-slate-800 px-3 sm:px-4 lg:px-5 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left: Hamburger + Section context */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open menu"
              className="lg:hidden inline-flex items-center justify-center min-w-[36px] min-h-[36px] rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
            >
              <Menu className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={() => handleNav('dashboard')}
              className="lg:hidden flex flex-col items-start min-w-0 text-left cursor-pointer"
            >
              <span className="font-headline text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate max-w-full leading-tight">
                {activeSection === 'dashboard'
                  ? consolidatedMode
                    ? 'All Branches'
                    : activeBranch?.name || businessName || 'SmartBill'
                  : currentMeta.title}
              </span>
              {branches.length > 1 && (
                <span
                  className={`text-[10px] font-medium truncate max-w-full leading-tight ${
                    consolidatedMode
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {consolidatedMode
                    ? 'All Branches · Consolidated'
                    : activeBranch?.name ?? 'Main Store'}
                </span>
              )}
            </button>
            <span className="hidden lg:inline-flex items-center gap-2 text-[13px] font-semibold text-slate-900 dark:text-white whitespace-nowrap truncate">
              <span>{currentMeta.title}</span>
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                  consolidatedMode
                    ? 'bg-blue-50 dark:bg-blue-500/15 border-blue-200/80 dark:border-blue-500/30 text-blue-700 dark:text-blue-300'
                    : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {consolidatedMode
                  ? 'All Branches · Consolidated View'
                  : `${activeBranch?.name ?? 'Main Store'} · Branch View`}
              </span>
            </span>
          </div>

          {/* Right: Search, Notifications, Theme, Primary New Sale CTA */}
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenSearch && (
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Global search"
                className="inline-flex items-center justify-center sm:justify-between gap-2 h-8 sm:w-48 lg:w-60 min-w-[34px] px-2 sm:px-2.5 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Search className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline truncate">Search products, bills...</span>
                </span>
                <kbd className="hidden lg:inline-flex items-center px-1 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px] text-slate-400 shrink-0 leading-none">
                  ⌘K
                </kbd>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleNav('notifications')}
              aria-label="Notifications"
              className="relative inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications > 0 && (
                <span className="absolute top-0 right-0 min-w-[15px] h-3.5 px-1 rounded-full bg-red-600 text-white text-[9px] font-semibold flex items-center justify-center tabular-nums">
                  {unreadNotifications > 9 ? '9+' : unreadNotifications}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {posEnabled && (
              <button
                type="button"
                onClick={() => handleNav('pos')}
                className="inline-flex items-center justify-center gap-1 h-8 px-2.5 sm:px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>New Sale</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-3 py-3 sm:px-4 lg:px-5 lg:py-4 max-w-[1400px] w-full mx-auto flex flex-col gap-3.5 pb-20 lg:pb-6">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation (Home, Sales, Products, Customers, More) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-safe"
      >
        <div
          className={`grid h-[56px] items-center ${
            visibleMobileTabs.length === 4
              ? 'grid-cols-5'
              : visibleMobileTabs.length === 3
                ? 'grid-cols-4'
                : visibleMobileTabs.length === 2
                  ? 'grid-cols-3'
                  : visibleMobileTabs.length === 1
                    ? 'grid-cols-2'
                    : 'grid-cols-1'
          }`}
        >
          {visibleMobileTabs.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  isActive
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
                <span className="text-[10px] font-medium leading-tight">{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
              isMoreActive || moreOpen
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <LayoutGrid className="w-[18px] h-[18px]" />
            <span className="text-[10px] font-medium leading-tight">More</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Bottom Sheet Drawer */}
      {moreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/50 backdrop-blur-[2px] animate-sb-fade"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-slate-800 rounded-t-2xl max-h-[82vh] flex flex-col overflow-hidden pb-safe animate-sb-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pt-2.5 pb-1 flex justify-center shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
            </div>

            <div className="px-4 pb-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div className="min-w-0">
                <div className="font-headline text-sm font-bold text-slate-900 dark:text-white truncate">
                  {businessName || 'SmartBill'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {consolidatedMode ? 'All Branches · Consolidated' : activeBranch?.name ?? 'Main Store'} · {ownerName} ({userRole})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-3.5 py-3 space-y-3.5">
              {/* Mobile Branch Switcher */}
              {branches.length > 1 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-0.5">
                    Branch Scope
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(isOrgAdmin || isOrgAdminRole(userRole)) && onSelectConsolidated && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConsolidated();
                          setMoreOpen(false);
                        }}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                          consolidatedMode
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        All Branches
                      </button>
                    )}
                    {branches.map((br) => (
                      <button
                        key={br.id}
                        type="button"
                        onClick={() => {
                          onChangeBranch(br.id);
                          setMoreOpen(false);
                        }}
                        className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                          !consolidatedMode && br.id === activeBranchId
                            ? 'border-blue-600 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {br.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Thumb-friendly New Sale button inside sheet */}
              {posEnabled && (
                <button
                  type="button"
                  onClick={() => handleNav('pos')}
                  className="w-full h-10 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ScanBarcode className="w-4 h-4" />
                  Start New Sale / POS
                </button>
              )}

              {visibleMoreGroups.map((group) => (
                <div key={group.title} className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-0.5">
                    {group.title}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeSection === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleNav(item.id)}
                          className={`min-h-[42px] px-2.5 py-2 rounded-lg border flex items-center gap-2 text-left text-xs font-medium cursor-pointer transition-colors ${
                            isActive
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-400'
                              : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <span
                  className={`text-xs ${
                    syncState === 'offline' ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {syncLabel}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onSignOut();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
