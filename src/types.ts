export type NavSection =
  | 'dashboard'
  | 'pos'
  | 'invoices'
  | 'products-qr'
  | 'inventory'
  | 'customers'
  | 'suppliers'
  | 'purchases'
  | 'payments'
  | 'expenses'
  | 'reports'
  | 'employees'
  | 'branches'
  | 'devices'
  | 'notifications'
  | 'settings'
  | 'integrations';

export type DateRangeKey = 'today' | 'yesterday' | 'week' | 'month' | 'lastMonth' | 'custom';
export type PaymentMode = 'UPI' | 'Cash' | 'Card' | 'Online' | 'Split Payment' | 'Credit' | 'Udhaar' | 'Bank';
export type TaxType = 'INTRA' | 'INTER';
export interface SplitPaymentPart {
  mode: 'Cash' | 'UPI' | 'Card' | 'Online' | 'Credit';
  amount: number;
  reference?: string;
}
export interface PosShortcutConfig {
  focusSearch: string;
  openScanner: string;
  focusCustomerName: string;
  focusCustomerPhone: string;
  openPayment: string;
  generateBill: string;
  closeModal: string;
}
export type InvoiceStatus = 'Paid' | 'Pending' | 'Overdue';
export type SyncState = 'online' | 'offline' | 'sync-pending';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message?: string;
}

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  phone?: string;
  emailVerified?: boolean;
  authProvider?: string;
  businessId?: number | null;
  businessCode?: string;
  role: string;
  activeBranchId?: number | null;
  darkMode: boolean;
}

export interface SharedDataConfig {
  shareCatalog: boolean;
  shareCustomers: boolean;
  shareSuppliers: boolean;
  sharePricing: boolean;
  shareSettings: boolean;
}

export interface BranchSettings {
  invoicePrefix?: string;
  receiptFooter?: string;
  upiId?: string;
  lowStockThreshold?: number;
  useSharedPricing?: boolean;
  printerWidth?: string;
}

export interface Branch {
  id: number;
  branchCode?: string;
  name: string;
  city: string;
  location?: string;
  address: string;
  phone?: string;
  managerName?: string;
  managerEmployeeId?: number | null;
  gstin: string;
  status?: 'Active' | 'Inactive' | string;
  isPrimary: boolean;
  deviceCount?: number;
  onlineDeviceCount?: number;
  staffCount?: number;
  settings?: BranchSettings | null;
  createdAt?: string;
}

export interface BranchUser {
  id: number;
  branchId: number;
  userId: number;
  userName: string;
  userEmail: string;
  role: string;
  isDefault: boolean;
  status: string;
  createdAt: string;
}

export interface BranchPairingRequest {
  id: number;
  businessId: number;
  branchCode: string;
  branchName: string;
  address: string;
  phone: string;
  location: string;
  gstin: string;
  managerName: string;
  status: 'pending' | 'awaiting_approval' | 'approved' | 'rejected' | 'expired' | string;
  requestedByEmail: string;
  requestedOs: string;
  requestedBrowser: string;
  createdBranchId: number | null;
  expiresAt: string;
  createdAt: string;
}

export interface BranchStockTransfer {
  id: number;
  transferNumber: string;
  fromBranchId: number;
  fromBranchName?: string;
  toBranchId: number;
  toBranchName?: string;
  productId: number;
  productName?: string;
  productSku?: string;
  qty: number;
  notes: string;
  status: 'Pending' | 'Completed' | 'Cancelled' | string;
  createdByUserName?: string;
  createdAt: string;
  completedAt?: string | null;
}

export interface ConsolidatedBranchRow {
  branchId: number;
  branchCode: string;
  branchName: string;
  city: string;
  status: string;
  invoicesCount: number;
  totalSales: number;
  cashCollected: number;
  upiCollected: number;
  expensesTotal: number;
  lowStockCount: number;
  stockUnits: number;
  stockValue: number;
  deviceCount: number;
  onlineDeviceCount: number;
}

export interface ProductQRRecord {
  id: number;
  productId: number;
  productCode: string;
  qrToken: string;
  qrCodeValue: string;
  qrVersion: number;
  status: string;
  qrColor: string;
  bgColor: string;
  errorLevel: 'L' | 'M' | 'Q' | 'H';
  showLogo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  id: number;
  sku: string;
  productCode: string;
  barcode?: string;
  imageUrl?: string;
  hsnCode: string;
  name: string;
  category: string;
  price: number;
  mrp?: number;
  cost: number;
  gstRate: number;
  stock: number;
  branchStocks?: Array<{ branchId: number; branchName: string; quantity: number }>;
  reorderLevel: number;
  unit: string;
  brand?: string;
  material?: string;
  color?: string;
  size?: string;
  weightLabel?: string;
  description?: string;
  seoTitle?: string;
  seoDescription?: string;
  tagsJson?: string[];
  industryKey?: string;
  attributesJson?: Record<string, unknown>;
  wholesaleSlabsJson?: Array<{ minQty: number; maxQty?: number | null; price: number }>;
  gender?: string;
  fabric?: string;
  pattern?: string;
  collection?: string;
  season?: string;
  style?: string;
  modelNumber?: string;
  serialNumber?: string;
  warrantyPeriod?: string;
  imei?: string;
  dimensions?: string;
  grade?: string;
  manufacturer?: string;
  purchaseUnit?: string;
  sellingUnit?: string;
  cartonQty?: number;
  boxQty?: number;
  moq?: number;
  wholesalePrice?: number;
  hasVariants?: boolean;
  trackBatches?: boolean;
  isMenuItem?: boolean;
  soldToday: number;
  revenueToday: number;
  qr?: ProductQRRecord | null;
}

export interface InvoiceItem {
  lineKey?: string; // Unique key to support separate-line scans of same product
  productId: number;
  productCode?: string;
  name: string;
  sku: string;
  hsnCode?: string;
  imageUrl?: string;
  unit?: string;
  weightQty?: number;
  availableStock?: number;
  qty: number;
  mrp?: number;
  price: number;
  costPrice?: number;
  gstRate: number;
  discountPct: number;
  taxableValue?: number;
  gstAmount?: number;
  lineTotal?: number;
  variantId?: number | null;
  variantLabel?: string;
  batchNumber?: string;
  modifiersJson?: Array<{ name: string; optionLabel?: string; option?: string; priceDelta?: number; price?: number }>;
  customAddOns?: Array<{ name: string; price: number }>;
  modifierOptionIds?: number[];
}

export interface InvoicePaymentTx {
  id: number;
  mode: string;
  amount: number;
  date: string;
  status: string;
}

export const ORDER_TYPES = ['Retail', 'Dine-in', 'Takeaway', 'Delivery', 'Wholesale'] as const;
export type OrderType = (typeof ORDER_TYPES)[number];

export function isValidOrderType(value: unknown): value is OrderType {
  return typeof value === 'string' && (ORDER_TYPES as readonly string[]).includes(value);
}

export interface Invoice {
  id: number;
  invoiceNumber: string;
  branchId: number;
  branchName?: string;
  customerId: number | null;
  customerName: string;
  customerPhone?: string;
  date: string;
  time: string;
  mode: PaymentMode;
  status: InvoiceStatus;
  paymentVerified: boolean;
  subtotal: number;
  gstAmount: number;
  taxType?: TaxType;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  roundOff?: number;
  discountAmount: number;
  packingCost?: number;
  additionalCost?: number;
  deliveryCost?: number;
  totalAdditionalCharges?: number;
  amountPaid?: number;
  balanceDue?: number;
  paymentTransactions?: InvoicePaymentTx[];
  splitPayments?: SplitPaymentPart[];
  total: number;
  items: InvoiceItem[];
  notes?: string;
  orderType?: OrderType;
  tableNumber?: string;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  email: string;
  gstin: string;
  city: string;
  udhaarBalance: number;
  totalSpent: number;
  lastVisit: string;
  status: string;
}

export interface Supplier {
  id: number;
  name: string;
  contactPerson: string;
  phone: string;
  gstin: string;
  category: string;
  balancePayable: number;
  city: string;
}

export interface PurchaseOrder {
  id: number;
  poNumber: string;
  branchId: number;
  supplierId: number | null;
  supplierName: string;
  date: string;
  itemsCount: number;
  amount: number;
  status: string;
  items: Array<{ id: number; sku: string; name: string; qty: number; unitCost: number; totalCost: number }>;
}

export interface PaymentRecord {
  id: number;
  branchId?: number | null;
  branchName?: string;
  invoiceId?: number | null;
  paymentCode: string;
  date: string;
  partyName: string;
  type: 'Inflow' | 'Outflow';
  mode: PaymentMode;
  reference: string;
  status: string;
  amount: number;
}

export interface Expense {
  id: number;
  date: string;
  category: 'Rent' | 'Utilities' | 'Salaries' | 'Logistics' | 'Supplies' | 'Maintenance' | 'Marketing';
  description: string;
  mode: PaymentMode;
  amount: number;
  branchId: number | null;
  branchName?: string;
}

export interface Employee {
  id: number;
  employeeCode: string;
  name: string;
  email: string;
  role: string;
  phone: string;
  shift: string;
  status: string;
  inviteStatus: string;
  salary: number;
  branchId: number | null;
}

export interface Device {
  id: number;
  deviceKey: string;
  name: string;
  type: string;
  branchId: number | null;
  status: string;
  syncStatus: string;
  online?: boolean;
  os: string;
  browser: string;
  employeeName: string;
  isRevoked: boolean;
  firstConnectedAt: string;
  lastActiveAt: string;
  lastSyncedAt: string;
  ipAddress: string;
}

export interface DevicePairingRequest {
  id: number;
  method: 'qr' | 'code';
  pairingCode: string;
  status: 'pending_scan' | 'pending_approval' | 'approved' | 'rejected' | 'expired' | 'used';
  requestedDeviceKey: string;
  requestedDeviceName: string;
  requestedDeviceType: string;
  requestedOs: string;
  requestedBrowser: string;
  requestedIp: string;
  requestedByEmail: string;
  requestedByName: string;
  assignedRole: string;
  assignedBranchId: number | null;
  expiresAt: string;
  createdAt: string;
}

export interface DeviceActivityLog {
  id: number;
  deviceId: number | null;
  userUid: string;
  action: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export type ShareChannel = 'whatsapp' | 'telegram' | 'sms';
export type ShareFormat = 'pdf_attachment' | 'text_only' | 'pdf_link';
export type ShareStatus =
  | 'prepared'
  | 'share_sheet_opened'
  | 'sent_api_confirmed'
  | 'delivered'
  | 'failed';

export interface InvoiceShareLog {
  id: number;
  invoiceId: number;
  invoiceNumber: string;
  customerName: string;
  channel: ShareChannel;
  format: ShareFormat;
  recipient: string;
  messagePreview: string;
  status: ShareStatus;
  errorDetails: string;
  employeeName: string;
  shareToken: string;
  createdAt: string;
  updatedAt: string;
}

export interface SharePermissions {
  whoCanShare: string[];
  whoCanSendPdf: string[];
  whoCanEditMessage: string[];
  whoCanEditPhone: string[];
  whoCanUseAutomated: string[];
}

export type IntegrationConnectionStatus = 'connected' | 'not_configured' | 'disabled';

export interface MessagingIntegrationStatus {
  channel: ShareChannel;
  enabled: boolean;
  provider: string;
  configuredInServer: boolean;
  status?: IntegrationConnectionStatus;
  configJson: Record<string, string>;
}

export interface IntegrationOverviewItem {
  id: string;
  name: string;
  category: 'Core (Free / Local)' | 'Optional Messaging API' | 'Optional Payment Gateway';
  description: string;
  status: IntegrationConnectionStatus;
  optional: boolean;
  provider: string;
  channel?: ShareChannel;
  canToggle?: boolean;
  whatsappNumber?: string;
}

export interface AppNotification {
  id: number;
  title: string;
  message: string;
  category: string;
  target: NavSection;
  read: boolean;
  createdAt: string;
}

export interface StockMovement {
  id: number;
  branchId: number;
  branchName?: string;
  productId: number;
  previousQty: number;
  newQty: number;
  changeQty: number;
  operationType: string;
  referenceType: string;
  referenceId: string;
  notes: string;
  createdAt: string;
}

export interface AuditLog {
  id: number;
  userUid: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface StoreSettings {
  businessName: string;
  ownerName: string;
  gstin: string;
  phone: string;
  email: string;
  address: string;
  invoicePrefix: string;
  nextInvoiceSeq: number;
  nextProductSeq?: number;
  defaultGstRate: number;
  printerWidth: '58mm' | '80mm' | 'A4';
  upiId: string;
  lowStockThreshold: number;
  deviceLimit?: number;
  invoiceTerms?: string;
  businessLogoUrl?: string;
  allowOversell?: boolean;
  businessType?: string;
  inventoryEnabled?: boolean;
  billingMode?: 'stock' | 'billing_only';
  onboardingCompleted?: boolean;
  selectedTemplate?: string;
  enabledModules?: string[];
  posShortcuts?: PosShortcutConfig;
  sharePermissions?: SharePermissions;
}

export interface BootstrapPayload {
  activeBranchId: number;
  connectedClients: number;
  branches: Branch[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices: Invoice[];
  purchases: PurchaseOrder[];
  payments: PaymentRecord[];
  expenses: Expense[];
  employees: Employee[];
  devices: Device[];
  notifications: AppNotification[];
  stockMovements: StockMovement[];
  auditLogs: AuditLog[];
  settings: StoreSettings;
  businessStatus?: string;
  businessCode?: string;
  branchLimit?: number;
  sharedDataConfig?: SharedDataConfig;
  isOrgAdmin?: boolean;
  authorizedBranchIds?: number[];
  consolidatedMode?: boolean;
  enabledFeatures?: Record<string, boolean>;
}

export interface OfflineBillItem {
  clientRequestId: string;
  createdAt: string;
  branchId: number;
  customerId: number | null;
  customerName: string;
  customerPhone?: string;
  mode: PaymentMode;
  taxType?: TaxType;
  discountAmount: number;
  packingCost?: number;
  additionalCost?: number;
  deliveryCost?: number;
  reference?: string;
  splitPayments?: SplitPaymentPart[];
  orderType?: OrderType;
  tableNumber?: string;
  items: Array<{
    productId: number;
    variantId?: number | null;
    batchNumber?: string;
    modifierOptionIds?: number[];
    customAddOns?: Array<{ name: string; price: number }>;
    name: string;
    qty: number;
    weightQty?: number;
    price: number;
    discountPct: number;
  }>;
  estimatedTotal: number;
}

export interface ProductVariantRecord {
  id: number;
  productId: number;
  sku: string;
  barcode: string;
  label: string;
  price: number;
  mrp: number;
  cost: number;
  attributesJson: Record<string, string>;
  branchStock?: number;
  stock?: number;
  combinedStock?: number;
  isActive: boolean;
}

export interface ProductBatchRecord {
  id: number;
  branchId?: number;
  productId: number;
  productName?: string;
  sku?: string;
  unit?: string;
  batchNumber: string;
  mfgDate?: string;
  expiryDate: string;
  quantity: number;
  purchasePrice?: number;
  sellingPrice?: number;
  mrp?: number;
  status: string;
}

export interface CatalogSearchResult {
  id: number;
  productCode: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  brand: string;
  unit: string;
  price: number;
  mrp: number;
  gstRate: number;
  size: string;
  color: string;
  weightLabel: string;
  moq: number;
  wholesalePrice: number;
  wholesaleSlabs: Array<{ minQty: number; maxQty?: number | null; price: number }>;
  stock: number;
  combinedStock: number;
  hasVariants: boolean;
  variants: ProductVariantRecord[];
  menuItem: {
    id: number;
    menuCategory: string;
    portionSize: string;
    dietType: string;
    prepNotes: string;
    isAvailable: boolean;
  } | null;
  batches: ProductBatchRecord[];
}

