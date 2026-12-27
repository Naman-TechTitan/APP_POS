import type { NavSection } from '../types';

export type FeatureKey =
  | 'home_dashboard'
  | 'pos_billing'
  | 'invoice_management'
  | 'product_management'
  | 'inventory_management'
  | 'product_qr_management'
  | 'crm_customers'
  | 'supplier_management'
  | 'purchase_management'
  | 'expense_management'
  | 'sales_reports'
  | 'financial_reports'
  | 'employee_management'
  | 'device_management'
  | 'whatsapp_sharing'
  | 'telegram_integration'
  | 'sms_notifications'
  | 'advanced_analytics'
  | 'multi_branch_management';

export interface FeatureDefinition {
  key: FeatureKey;
  name: string;
  description: string;
  category: 'Core' | 'Catalog' | 'Operations' | 'Finance' | 'Team' | 'Integrations' | 'Intelligence';
  defaultEnabled: boolean;
  sortOrder: number;
}

export const FEATURE_MODULES: FeatureDefinition[] = [
  { key: 'home_dashboard', name: 'Home Dashboard', description: 'Business overview, quick actions, and live KPIs', category: 'Core', defaultEnabled: true, sortOrder: 1 },
  { key: 'pos_billing', name: 'POS / Billing', description: 'Fast checkout counter, cart, discounts, GST calculation, and split payments', category: 'Core', defaultEnabled: true, sortOrder: 2 },
  { key: 'invoice_management', name: 'Invoice Management', description: 'Sales history, PDF downloads, thermal printing, and payment status tracking', category: 'Core', defaultEnabled: true, sortOrder: 3 },
  { key: 'product_management', name: 'Product Management', description: 'Product catalog, SKU, MRP, selling price, HSN, and GST rate management', category: 'Catalog', defaultEnabled: true, sortOrder: 4 },
  { key: 'inventory_management', name: 'Inventory Management', description: 'Real-time branch stock tracking, adjustments, low-stock alerts, and ledger', category: 'Catalog', defaultEnabled: true, sortOrder: 5 },
  { key: 'product_qr_management', name: 'Product QR Management', description: 'Permanent QR code generation, printable label sheets, and scan analytics', category: 'Catalog', defaultEnabled: true, sortOrder: 6 },
  { key: 'crm_customers', name: 'Customer Management / CRM', description: 'Customer profiles, unique phone matching, credit/udhaar ledger, and history', category: 'Operations', defaultEnabled: true, sortOrder: 7 },
  { key: 'supplier_management', name: 'Supplier Management', description: 'Vendor directory, GSTIN records, and payable balance tracking', category: 'Operations', defaultEnabled: true, sortOrder: 8 },
  { key: 'purchase_management', name: 'Purchase Management', description: 'Purchase orders, stock receiving, and supplier cost updates', category: 'Operations', defaultEnabled: true, sortOrder: 9 },
  { key: 'expense_management', name: 'Expense Management', description: 'Daily business expense logging, categories, and payment modes', category: 'Finance', defaultEnabled: true, sortOrder: 10 },
  { key: 'sales_reports', name: 'Sales Reports', description: 'Daily, weekly, monthly sales summaries and GST breakdowns', category: 'Finance', defaultEnabled: true, sortOrder: 11 },
  { key: 'financial_reports', name: 'Financial Reports', description: 'Payments ledger, profit estimates, cashflow, and receivables reporting', category: 'Finance', defaultEnabled: true, sortOrder: 12 },
  { key: 'employee_management', name: 'Employee Management', description: 'Staff accounts, role-based access, shifts, and invite management', category: 'Team', defaultEnabled: true, sortOrder: 13 },
  { key: 'device_management', name: 'Device Management', description: 'Multi-device QR pairing, active session tracking, and remote revocation', category: 'Team', defaultEnabled: true, sortOrder: 14 },
  { key: 'whatsapp_sharing', name: 'WhatsApp Invoice Sharing', description: 'Share invoice messages and PDFs directly via WhatsApp', category: 'Integrations', defaultEnabled: true, sortOrder: 15 },
  { key: 'telegram_integration', name: 'Telegram Integration', description: 'Optional automated invoice & alert delivery via Telegram Bot API', category: 'Integrations', defaultEnabled: true, sortOrder: 16 },
  { key: 'sms_notifications', name: 'SMS Notifications', description: 'Optional SMS billing notifications and payment reminders', category: 'Integrations', defaultEnabled: true, sortOrder: 17 },
  { key: 'advanced_analytics', name: 'Advanced Analytics', description: 'Deep trends, category velocity, peak hours, and margin insights', category: 'Intelligence', defaultEnabled: true, sortOrder: 18 },
  { key: 'multi_branch_management', name: 'Multi-Branch Management', description: 'Create and switch between multiple independent store locations', category: 'Team', defaultEnabled: true, sortOrder: 19 },
];

export const ALL_FEATURE_KEYS: FeatureKey[] = FEATURE_MODULES.map((f) => f.key);

export interface FeaturePreset {
  id: 'billing_only' | 'inventory_only' | 'billing_inventory' | 'billing_crm' | 'complete_suite' | 'custom';
  name: string;
  description: string;
  enabledKeys: FeatureKey[];
}

export const FEATURE_PRESETS: FeaturePreset[] = [
  {
    id: 'billing_only',
    name: 'Billing Only',
    description: 'POS checkout, invoices, products, and device access',
    enabledKeys: ['home_dashboard', 'pos_billing', 'invoice_management', 'product_management', 'device_management'],
  },
  {
    id: 'inventory_only',
    name: 'Inventory Only',
    description: 'Products, stock tracking, QR labels, and device access',
    enabledKeys: ['home_dashboard', 'product_management', 'inventory_management', 'product_qr_management', 'device_management'],
  },
  {
    id: 'billing_inventory',
    name: 'Billing + Inventory',
    description: 'POS billing, invoices, products, inventory, QR, and suppliers',
    enabledKeys: [
      'home_dashboard',
      'pos_billing',
      'invoice_management',
      'product_management',
      'inventory_management',
      'product_qr_management',
      'supplier_management',
      'purchase_management',
      'device_management',
    ],
  },
  {
    id: 'billing_crm',
    name: 'Billing + CRM',
    description: 'POS billing, invoices, customer ledger, WhatsApp sharing, and sales reports',
    enabledKeys: [
      'home_dashboard',
      'pos_billing',
      'invoice_management',
      'product_management',
      'crm_customers',
      'sales_reports',
      'whatsapp_sharing',
      'device_management',
    ],
  },
  {
    id: 'complete_suite',
    name: 'Complete Business Suite',
    description: 'All 19 SmartBill SaaS modules activated',
    enabledKeys: [...ALL_FEATURE_KEYS],
  },
  {
    id: 'custom',
    name: 'Custom Configuration',
    description: 'Manually tailored per-module toggles',
    enabledKeys: [],
  },
];

export function buildDefaultFeatureMap(): Record<FeatureKey, boolean> {
  const map = {} as Record<FeatureKey, boolean>;
  for (const f of FEATURE_MODULES) {
    map[f.key] = f.defaultEnabled;
  }
  return map;
}

export function isFeatureEnabled(
  features: Record<string, boolean> | undefined | null,
  key: FeatureKey
): boolean {
  if (!features) return true;
  if (typeof features[key] === 'boolean') return features[key];
  return true;
}

// Maps every NavSection to its required FeatureKey (null = always accessible when business is active)
export const NAV_TO_FEATURE: Record<NavSection, FeatureKey | null> = {
  dashboard: 'home_dashboard',
  pos: 'pos_billing',
  invoices: 'invoice_management',
  'products-qr': 'product_management',
  inventory: 'inventory_management',
  customers: 'crm_customers',
  suppliers: 'supplier_management',
  purchases: 'purchase_management',
  payments: 'financial_reports',
  expenses: 'expense_management',
  reports: 'sales_reports',
  employees: 'employee_management',
  branches: 'multi_branch_management',
  devices: 'device_management',
  notifications: null,
  integrations: null,
  settings: null,
};

/**
 * Normalizes a phone number for consistent per-business duplicate prevention.
 * Handles spaces, dashes, parentheses, leading zeros, and country codes (+91 / 91).
 * Returns null if fewer than 6 digits are present so phone-less walk-ins never collide.
 */
export function normalizePhoneForUnique(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length < 6) return null;
  // Standard Indian 10-digit normalization (+91XXXXXXXXXX, 91XXXXXXXXXX, 0XXXXXXXXXX -> XXXXXXXXXX)
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length > 10 && digits.startsWith('0091')) {
    return digits.slice(4);
  }
  return digits;
}

export function formatBusinessCode(id: number): string {
  return `BIZ-${String(Math.max(1, id)).padStart(4, '0')}`;
}

export function formatBranchCode(businessCode: string, seq: number): string {
  const cleanBiz = (businessCode || 'BIZ-0001').trim().toUpperCase();
  return `${cleanBiz}-BR-${String(Math.max(1, seq)).padStart(3, '0')}`;
}

