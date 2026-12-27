import type { IndustryKey } from './industries.ts';
import type { NavSection, OrderType } from '../types.ts';
import { getTemplateColumns } from './industrySchemas.ts';

export type BusinessTypeKey =
  | 'restaurant'
  | 'ecommerce'
  | 'gift_shop'
  | 'general_retail'
  | 'clothing'
  | 'grocery'
  | 'bakery'
  | 'wholesale'
  | 'custom';

export type BillingMode = 'stock' | 'billing_only';

export type AppModuleKey =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'invoices'
  | 'customers'
  | 'payments'
  | 'reports'
  | 'settings'
  | 'inventory'
  | 'purchases'
  | 'suppliers'
  | 'expenses'
  | 'employees'
  | 'branches'
  | 'devices'
  | 'integrations';

export const ALL_MODULE_KEYS: AppModuleKey[] = [
  'dashboard',
  'pos',
  'products',
  'invoices',
  'customers',
  'payments',
  'reports',
  'settings',
  'inventory',
  'purchases',
  'suppliers',
  'expenses',
  'employees',
  'branches',
  'devices',
  'integrations',
];

export const STOCK_ONLY_MODULES: AppModuleKey[] = ['inventory', 'purchases', 'suppliers'];

export interface BusinessTypeDefinition {
  key: BusinessTypeKey;
  label: string;
  shortLabel: string;
  description: string;
  businessCategory: string;
  industryKey: IndustryKey;
  icon:
    | 'utensils'
    | 'shopping-bag'
    | 'gift'
    | 'store'
    | 'shirt'
    | 'shopping-cart'
    | 'cake'
    | 'boxes'
    | 'sparkles';
  recommendedInventory: boolean;
  itemLabelSingular: string;
  itemLabelPlural: string;
  catalogNavLabel: string;
  posNavLabel: string;
  invoicesNavLabel: string;
  reportsNavLabel: string;
  defaultOrderTypes: OrderType[];
  defaultOrderType: OrderType;
}

export const BUSINESS_TYPE_DEFINITIONS: BusinessTypeDefinition[] = [
  {
    key: 'restaurant',
    label: 'Restaurant / Cafe',
    shortLabel: 'Restaurant',
    description: 'Simple menu billing, dine-in, takeaway, delivery orders & quick WhatsApp bills.',
    businessCategory: 'Restaurant / Cafe',
    industryKey: 'restaurant',
    icon: 'utensils',
    recommendedInventory: false,
    itemLabelSingular: 'Menu Item',
    itemLabelPlural: 'Menu / Items',
    catalogNavLabel: 'Menu / Items',
    posNavLabel: 'New Bill',
    invoicesNavLabel: 'All Bills',
    reportsNavLabel: 'Daily Sales',
    defaultOrderTypes: ['Dine-in', 'Takeaway', 'Delivery'],
    defaultOrderType: 'Dine-in',
  },
  {
    key: 'ecommerce',
    label: 'E-Commerce Shop',
    shortLabel: 'E-Commerce',
    description: 'Product catalog with design numbers, descriptions, sizes, colours & fast order billing.',
    businessCategory: 'E-Commerce',
    industryKey: 'general_retail',
    icon: 'shopping-bag',
    recommendedInventory: false,
    itemLabelSingular: 'Product',
    itemLabelPlural: 'Products',
    catalogNavLabel: 'Products',
    posNavLabel: 'New Bill',
    invoicesNavLabel: 'Orders & Bills',
    reportsNavLabel: 'Sales Reports',
    defaultOrderTypes: ['Retail', 'Delivery', 'Wholesale'],
    defaultOrderType: 'Delivery',
  },
  {
    key: 'gift_shop',
    label: 'Gift Shop',
    shortLabel: 'Gift Shop',
    description: 'Gift items, combos, custom packing charges, messages & quick festive billing.',
    businessCategory: 'Gift Shop',
    industryKey: 'general_retail',
    icon: 'gift',
    recommendedInventory: false,
    itemLabelSingular: 'Gift Item',
    itemLabelPlural: 'Gift Items',
    catalogNavLabel: 'Products',
    posNavLabel: 'New Bill',
    invoicesNavLabel: 'All Bills',
    reportsNavLabel: 'Sales Reports',
    defaultOrderTypes: ['Retail', 'Delivery'],
    defaultOrderType: 'Retail',
  },
  {
    key: 'general_retail',
    label: 'Retail / General Store',
    shortLabel: 'Retail Store',
    description: 'Everyday counter billing, barcode/QR scanning, customers & payment tracking.',
    businessCategory: 'Retail',
    industryKey: 'general_retail',
    icon: 'store',
    recommendedInventory: true,
    itemLabelSingular: 'Product',
    itemLabelPlural: 'Products',
    catalogNavLabel: 'Products',
    posNavLabel: 'Create Bill',
    invoicesNavLabel: 'Invoices',
    reportsNavLabel: 'Reports',
    defaultOrderTypes: ['Retail', 'Delivery', 'Wholesale'],
    defaultOrderType: 'Retail',
  },
  {
    key: 'clothing',
    label: 'Clothing / Fashion Store',
    shortLabel: 'Clothing',
    description: 'Apparel billing with size, colour, design number, discount price & collections.',
    businessCategory: 'Clothing & Apparel',
    industryKey: 'clothing',
    icon: 'shirt',
    recommendedInventory: true,
    itemLabelSingular: 'Item',
    itemLabelPlural: 'Products',
    catalogNavLabel: 'Products',
    posNavLabel: 'Create Bill',
    invoicesNavLabel: 'Invoices',
    reportsNavLabel: 'Reports',
    defaultOrderTypes: ['Retail', 'Delivery', 'Wholesale'],
    defaultOrderType: 'Retail',
  },
  {
    key: 'grocery',
    label: 'Grocery Store',
    shortLabel: 'Grocery',
    description: 'Quick checkout, weight/pack units, MRP discounts & daily sales summary.',
    businessCategory: 'Grocery',
    industryKey: 'grocery',
    icon: 'shopping-cart',
    recommendedInventory: true,
    itemLabelSingular: 'Product',
    itemLabelPlural: 'Products',
    catalogNavLabel: 'Products',
    posNavLabel: 'Create Bill',
    invoicesNavLabel: 'Invoices',
    reportsNavLabel: 'Reports',
    defaultOrderTypes: ['Retail', 'Delivery'],
    defaultOrderType: 'Retail',
  },
  {
    key: 'bakery',
    label: 'Bakery',
    shortLabel: 'Bakery',
    description: 'Cakes, pastries, custom orders, packing charges & instant counter billing.',
    businessCategory: 'Bakery',
    industryKey: 'bakery',
    icon: 'cake',
    recommendedInventory: false,
    itemLabelSingular: 'Item',
    itemLabelPlural: 'Bakery Items',
    catalogNavLabel: 'Menu / Items',
    posNavLabel: 'New Bill',
    invoicesNavLabel: 'All Bills',
    reportsNavLabel: 'Daily Sales',
    defaultOrderTypes: ['Takeaway', 'Dine-in', 'Delivery'],
    defaultOrderType: 'Takeaway',
  },
  {
    key: 'wholesale',
    label: 'Wholesale Business',
    shortLabel: 'Wholesale',
    description: 'Bulk orders, carton/box units, GST invoices, party balances & wholesale pricing.',
    businessCategory: 'Wholesale',
    industryKey: 'wholesale',
    icon: 'boxes',
    recommendedInventory: true,
    itemLabelSingular: 'Product',
    itemLabelPlural: 'Products',
    catalogNavLabel: 'Products',
    posNavLabel: 'Create Bill',
    invoicesNavLabel: 'Invoices',
    reportsNavLabel: 'Reports',
    defaultOrderTypes: ['Wholesale', 'Retail', 'Delivery'],
    defaultOrderType: 'Wholesale',
  },
  {
    key: 'custom',
    label: 'Other Business',
    shortLabel: 'Other',
    description: 'Flexible setup tailored for services, studios, boutiques, or any shop.',
    businessCategory: 'General Business',
    industryKey: 'custom',
    icon: 'sparkles',
    recommendedInventory: false,
    itemLabelSingular: 'Product / Service',
    itemLabelPlural: 'Products / Services',
    catalogNavLabel: 'Products / Services',
    posNavLabel: 'New Bill',
    invoicesNavLabel: 'Invoices',
    reportsNavLabel: 'Reports',
    defaultOrderTypes: ['Retail', 'Delivery', 'Wholesale'],
    defaultOrderType: 'Retail',
  },
];

export const BUSINESS_TYPE_KEYS = BUSINESS_TYPE_DEFINITIONS.map((b) => b.key) as BusinessTypeKey[];

export function getBusinessTypeDefinition(key?: string | null): BusinessTypeDefinition {
  const found = BUSINESS_TYPE_DEFINITIONS.find((b) => b.key === key);
  return found ?? BUSINESS_TYPE_DEFINITIONS.find((b) => b.key === 'general_retail')!;
}

export function getDefaultModules(
  businessType: BusinessTypeKey,
  inventoryEnabled: boolean
): AppModuleKey[] {
  const core: AppModuleKey[] = [
    'dashboard',
    'pos',
    'products',
    'invoices',
    'customers',
    'payments',
    'reports',
    'settings',
  ];

  const ops: AppModuleKey[] = ['expenses', 'employees', 'branches', 'devices', 'integrations'];

  if (businessType === 'restaurant' && !inventoryEnabled) {
    return [...core, 'employees', 'branches', 'devices', 'integrations'];
  }

  if (!inventoryEnabled) {
    return [...core, ...ops];
  }

  return [...core, ...STOCK_ONLY_MODULES, ...ops];
}

export function normalizeEnabledModules(
  raw: string[] | null | undefined,
  businessType: BusinessTypeKey,
  inventoryEnabled: boolean
): AppModuleKey[] {
  const base = Array.isArray(raw) && raw.length > 0
    ? raw.filter((m): m is AppModuleKey => (ALL_MODULE_KEYS as string[]).includes(m))
    : getDefaultModules(businessType, inventoryEnabled);

  const set = new Set<AppModuleKey>(base);
  // Always keep essential navigation accessible
  set.add('dashboard');
  set.add('pos');
  set.add('products');
  set.add('invoices');
  set.add('settings');

  if (!inventoryEnabled) {
    STOCK_ONLY_MODULES.forEach((m) => set.delete(m));
  } else {
    set.add('inventory');
  }

  return Array.from(set);
}

export function getNavLabelOverrides(
  businessType?: string | null,
  inventoryEnabled?: boolean
): Partial<Record<NavSection, string>> {
  const def = getBusinessTypeDefinition(businessType);
  const overrides: Partial<Record<NavSection, string>> = {
    pos: def.posNavLabel,
    invoices: def.invoicesNavLabel,
    reports: def.reportsNavLabel,
  };

  if (inventoryEnabled === false) {
    overrides.inventory = def.catalogNavLabel;
    overrides.payments = 'Payment Summary';
  } else if (businessType === 'restaurant' || businessType === 'bakery') {
    overrides.inventory = def.catalogNavLabel;
  }

  return overrides;
}

export function isStockModuleHidden(section: NavSection, inventoryEnabled: boolean): boolean {
  if (inventoryEnabled) return false;
  return section === 'purchases' || section === 'suppliers';
}

export const MODULE_CATALOG: Array<{
  key: AppModuleKey;
  label: string;
  description: string;
  requiresStock?: boolean;
  locked?: boolean;
}> = [
  { key: 'dashboard', label: 'Dashboard', description: 'Overview of today’s bills and activity', locked: true },
  { key: 'pos', label: 'New Bill / POS', description: 'Fast bill creation and payment recording', locked: true },
  { key: 'products', label: 'Products / Services', description: 'Catalog, prices, PIDs, and QR codes', locked: true },
  { key: 'invoices', label: 'Invoices / Bills', description: 'View, print, download, and share bills', locked: true },
  { key: 'customers', label: 'Customers', description: 'Optional customer directory and dues' },
  { key: 'payments', label: 'Payments', description: 'Cash, UPI, card, and payment-wise summary' },
  { key: 'reports', label: 'Sales Reports', description: 'Daily sales, GST, and profit summaries' },
  { key: 'inventory', label: 'Stock & Inventory', description: 'Opening stock, adjustments, low-stock alerts', requiresStock: true },
  { key: 'purchases', label: 'Purchases / Stock In', description: 'Supplier purchase orders & inward stock', requiresStock: true },
  { key: 'suppliers', label: 'Suppliers', description: 'Vendor directory and purchase balances', requiresStock: true },
  { key: 'expenses', label: 'Expenses', description: 'Track daily shop and utility expenses' },
  { key: 'employees', label: 'Staff & Roles', description: 'Add cashiers and manage permissions' },
  { key: 'branches', label: 'Branches', description: 'Multi-branch management & consolidated sales' },
  { key: 'devices', label: 'Devices', description: 'Paired terminals and camera scanners' },
  { key: 'integrations', label: 'Integrations', description: 'WhatsApp sharing, email & connected services' },
  { key: 'settings', label: 'Settings', description: 'Store profile, invoice prefix & business mode', locked: true },
];

export const BILLING_ONLY_EXCEL_HEADERS = [
  'Product Name',
  'PID',
  'SKU (Optional)',
  'Design No.',
  'Categories',
  'Sub Categories',
  'Price',
  'Discount Price',
  'Description',
  'Item Included In The Package',
  'More Information',
  'Size',
  'Color',
  'Hashtags',
] as const;

export const STOCK_MAINTENANCE_EXCEL_HEADERS = [
  ...BILLING_ONLY_EXCEL_HEADERS,
  'Opening Stock',
  'Unit',
  'Purchase Price',
  'Minimum Stock Level',
  'GST Rate %',
  'Branch',
] as const;

export function getExcelTemplateHeaders(
  inventoryEnabled: boolean,
  businessType?: string | null
): string[] {
  return getTemplateColumns(businessType, inventoryEnabled).map((c) => c.header);
}

export interface FriendlyShareItemLine {
  name: string;
  qty: number;
  price: number;
  lineTotal?: number;
}

export function buildFriendlyShareMessage(params: {
  businessType?: string | null;
  businessName: string;
  customerName?: string | null;
  invoiceNumber: string;
  totalFormatted: string;
  orderType?: string | null;
  tableNumber?: string | null;
  items?: FriendlyShareItemLine[];
  invoiceUrl?: string | null;
}): string {
  const name = (params.customerName || '').trim();
  const isWalkIn = !name || name.toLowerCase() === 'walk-in customer' || name.toLowerCase() === 'walk-in';
  const greeting = isWalkIn ? 'Hello,' : `Hello ${name},`;
  const biz = params.businessName || 'our store';
  const isFood = params.businessType === 'restaurant' || params.businessType === 'bakery';

  const formatLineAmt = (amt: number) => `₹${amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const itemLines = Array.isArray(params.items)
    ? params.items
        .filter((it) => it && it.name && Number(it.qty) > 0)
        .map((it) => {
          const lineAmt = Number.isFinite(it.lineTotal) ? Number(it.lineTotal) : Number(it.price) * Number(it.qty);
          return `${it.name} x ${it.qty} — ${formatLineAmt(lineAmt)}`;
        })
    : [];

  if (isFood) {
    const intro =
      params.businessType === 'bakery'
        ? `${greeting} thank you for ordering from ${biz}!`
        : `${greeting} thank you for visiting ${biz}!`;
    const parts = [intro, '', `Invoice No: ${params.invoiceNumber}`];
    if (params.orderType) {
      parts.push(`Order Type: ${params.orderType}${params.tableNumber ? ` (Table ${params.tableNumber})` : ''}`);
    }
    if (itemLines.length > 0) {
      parts.push('', 'Ordered Items:', ...itemLines);
    }
    parts.push('', `Total Amount: ${params.totalFormatted}`);
    if (params.invoiceUrl) {
      parts.push(`View Bill: ${params.invoiceUrl}`);
    }
    parts.push('', params.businessType === 'bakery' ? 'We hope you enjoy your treats!' : 'Thank you for your order!');
    return parts.join('\n');
  }

  const lines: string[] = [];
  if (params.businessType === 'gift_shop') {
    lines.push(`${greeting} thank you for shopping at ${biz}!`);
  } else if (params.businessType === 'ecommerce') {
    lines.push(`${greeting} thank you for your order with ${biz}!`);
  } else {
    lines.push(`${greeting} thank you for shopping with ${biz}!`);
  }
  lines.push(`Invoice No: ${params.invoiceNumber}`);
  if (itemLines.length > 0 && itemLines.length <= 12) {
    lines.push('', 'Items:', ...itemLines);
  }
  lines.push(`Bill Amount: ${params.totalFormatted}`);
  if (params.invoiceUrl) {
    lines.push(`View Invoice: ${params.invoiceUrl}`);
  }
  return lines.join('\n');
}
