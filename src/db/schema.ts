import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  jsonb,
} from 'drizzle-orm/pg-core';

// 1. Businesses (Multi-tenant root)
export const businesses = pgTable(
  'businesses',
  {
    id: serial('id').primaryKey(),
    businessCode: text('business_code').default('').notNull(),
    name: text('name').notNull(),
    category: text('category').default('Retail').notNull(),
    ownerUid: text('owner_uid').notNull(),
    ownerName: text('owner_name').default('').notNull(),
    gstin: text('gstin').default('').notNull(),
    phone: text('phone').default('').notNull(),
    email: text('email').default('').notNull(),
    address: text('address').default('').notNull(),
    city: text('city').default('').notNull(),
    state: text('state').default('').notNull(),
    pinCode: text('pin_code').default('').notNull(),
    currency: text('currency').default('INR').notNull(),
    status: text('status').default('Active').notNull(), // Active | Inactive | Suspended
    suspendedReason: text('suspended_reason').default('').notNull(),
    suspendedAt: timestamp('suspended_at'),
    lastLoginAt: timestamp('last_login_at'),
    lastActivityAt: timestamp('last_activity_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('businesses_status_idx').on(t.status),
    index('businesses_code_idx').on(t.businessCode),
    uniqueIndex('businesses_owner_uid_unique').on(t.ownerUid),
  ]
);

// 2. Business Settings
export const businessSettings = pgTable('business_settings', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  invoicePrefix: text('invoice_prefix').default('INV-2026-').notNull(),
  nextInvoiceSeq: integer('next_invoice_seq').default(1).notNull(),
  defaultGstRate: doublePrecision('default_gst_rate').default(5).notNull(),
  printerWidth: text('printer_width').default('80mm').notNull(),
  upiId: text('upi_id').default('').notNull(),
  lowStockThreshold: integer('low_stock_threshold').default(10).notNull(),
  deviceLimit: integer('device_limit').default(10).notNull(),
  branchLimit: integer('branch_limit').default(5).notNull(),
  sharedDataConfigJson: jsonb('shared_data_config_json')
    .$type<{
      shareCatalog: boolean;
      shareCustomers: boolean;
      shareSuppliers: boolean;
      sharePricing: boolean;
      shareSettings: boolean;
    }>()
    .default({
      shareCatalog: true,
      shareCustomers: true,
      shareSuppliers: true,
      sharePricing: true,
      shareSettings: true,
    })
    .notNull(),
  nextProductSeq: integer('next_product_seq').default(1).notNull(),
  invoiceTerms: text('invoice_terms')
    .default('Goods once sold will not be taken back without original invoice. Subject to local jurisdiction.')
    .notNull(),
  businessLogoUrl: text('business_logo_url').default('').notNull(),
  allowOversell: boolean('allow_oversell').default(false).notNull(),
  businessType: text('business_type').default('general_retail').notNull(),
  inventoryEnabled: boolean('inventory_enabled').default(true).notNull(),
  billingMode: text('billing_mode').default('stock').notNull(), // 'stock' | 'billing_only'
  // Default true so existing live businesses (e.g. BabyBliss) stay uninterrupted; new registrations explicitly set false.
  onboardingCompleted: boolean('onboarding_completed').default(true).notNull(),
  selectedTemplate: text('selected_template').default('general_retail').notNull(),
  enabledModulesJson: jsonb('enabled_modules_json')
    .$type<string[]>()
    .default([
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
    ])
    .notNull(),
  posShortcutsJson: jsonb('pos_shortcuts_json')
    .$type<Record<string, string>>()
    .default({
      focusSearch: 'F2',
      openScanner: 'F3',
      focusCustomerName: 'F4',
      focusCustomerPhone: 'F5',
      openPayment: 'F8',
      generateBill: 'Ctrl+Enter',
      closeModal: 'Escape',
    })
    .notNull(),
  sharePermissionsJson: jsonb('share_permissions_json')
    .$type<{
      whoCanShare: string[];
      whoCanSendPdf: string[];
      whoCanEditMessage: string[];
      whoCanEditPhone: string[];
      whoCanUseAutomated: string[];
    }>()
    .default({
      whoCanShare: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
      whoCanSendPdf: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
      whoCanEditMessage: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
      whoCanEditPhone: ['Owner', 'Store Manager', 'Cashier', 'Accountant'],
      whoCanUseAutomated: ['Owner', 'Store Manager'],
    })
    .notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 3. Users (Synced with Firebase Auth UID)
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull(),
    displayName: text('display_name').default('').notNull(),
    phone: text('phone').default('').notNull(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    authProvider: text('auth_provider').default('password').notNull(),
    businessId: integer('business_id').references(() => businesses.id, { onDelete: 'set null' }),
    role: text('role').default('Owner').notNull(),
    activeBranchId: integer('active_branch_id'),
    darkMode: boolean('dark_mode').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastLoginAt: timestamp('last_login_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email)]
);

// 4. Roles
export const roles = pgTable(
  'roles',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    description: text('description').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('roles_business_name_idx').on(t.businessId, t.name)]
);

// 5. Permissions
export const permissions = pgTable('permissions', {
  id: serial('id').primaryKey(),
  roleId: integer('role_id')
    .references(() => roles.id, { onDelete: 'cascade' })
    .notNull(),
  moduleKey: text('module_key').notNull(),
  canView: boolean('can_view').default(true).notNull(),
  canCreate: boolean('can_create').default(false).notNull(),
  canEdit: boolean('can_edit').default(false).notNull(),
  canDelete: boolean('can_delete').default(false).notNull(),
});

// 6. Branches
export const branches = pgTable(
  'branches',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchCode: text('branch_code').default('').notNull(),
    name: text('name').notNull(),
    city: text('city').default('').notNull(),
    location: text('location').default('').notNull(),
    address: text('address').default('').notNull(),
    phone: text('phone').default('').notNull(),
    managerName: text('manager_name').default('').notNull(),
    managerEmployeeId: integer('manager_employee_id'),
    gstin: text('gstin').default('').notNull(),
    status: text('status').default('Active').notNull(), // Active | Inactive
    isPrimary: boolean('is_primary').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('branches_biz_status_idx').on(t.businessId, t.status),
    index('branches_code_idx').on(t.branchCode),
  ]
);

// 7. Employees
export const employees = pgTable('employees', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
  employeeCode: text('employee_code').notNull(),
  name: text('name').notNull(),
  email: text('email').default('').notNull(),
  phone: text('phone').default('').notNull(),
  role: text('role').default('Cashier').notNull(),
  shift: text('shift').default('Morning').notNull(),
  status: text('status').default('On Duty').notNull(),
  salary: doublePrecision('salary').default(0).notNull(),
  inviteStatus: text('invite_status').default('Pending').notNull(), // Active | Pending | Disabled
  permissionsJson: jsonb('permissions_json').$type<string[]>().default([]).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 8. Devices
export const devices = pgTable('devices', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
  deviceKey: text('device_key').notNull(),
  name: text('name').notNull(),
  type: text('type').default('POS Terminal').notNull(),
  status: text('status').default('Synced').notNull(),
  syncStatus: text('sync_status').default('Synced').notNull(), // Synced | Syncing | Sync Pending | Session Expired | Revoked
  ipAddress: text('ip_address').default('').notNull(),
  userAgent: text('user_agent').default('').notNull(),
  os: text('os').default('').notNull(),
  browser: text('browser').default('').notNull(),
  employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  employeeName: text('employee_name').default('').notNull(),
  isRevoked: boolean('is_revoked').default(false).notNull(),
  revokedAt: timestamp('revoked_at'),
  firstConnectedAt: timestamp('first_connected_at').defaultNow().notNull(),
  lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
  lastSyncedAt: timestamp('last_synced_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Product Categories (Extended for Multi-Industry Hierarchy)
export const productCategories = pgTable(
  'product_categories',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    industryKey: text('industry_key').default('general_retail').notNull(),
    description: text('description').default('').notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('product_categories_biz_name_idx').on(t.businessId, t.name)]
);

// 10. Products
export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    categoryId: integer('category_id').references(() => productCategories.id, { onDelete: 'set null' }),
    sku: text('sku').default('').notNull(), // Optional merchant SKU
    productCode: text('product_code').default('').notNull(), // Permanent PID e.g. PID-000001 (legacy P-0001 preserved)
    barcode: text('barcode').default('').notNull(),
    imageUrl: text('image_url').default('').notNull(),
    hsnCode: text('hsn_code').default('').notNull(),
    name: text('name').notNull(),
    category: text('category').default('General').notNull(),
    price: doublePrecision('price').notNull(),
    mrp: doublePrecision('mrp').default(0).notNull(),
    cost: doublePrecision('cost').default(0).notNull(),
    gstRate: doublePrecision('gst_rate').default(5).notNull(),
    reorderLevel: integer('reorder_level').default(10).notNull(),
    unit: text('unit').default('Unit').notNull(),
    brand: text('brand').default('').notNull(),
    material: text('material').default('').notNull(),
    color: text('color').default('').notNull(),
    size: text('size').default('').notNull(),
    weightLabel: text('weight_label').default('').notNull(),
    description: text('description').default('').notNull(),
    seoTitle: text('seo_title').default('').notNull(),
    seoDescription: text('seo_description').default('').notNull(),
    tagsJson: jsonb('tags_json').$type<string[]>().default([]).notNull(),
    marketingContentJson: jsonb('marketing_content_json').$type<Record<string, unknown>>(), // Deprecated unused column kept to avoid destructive drop
    industryKey: text('industry_key').default('general_retail').notNull(),
    attributesJson: jsonb('attributes_json').$type<Record<string, unknown>>().default({}).notNull(),
    wholesaleSlabsJson: jsonb('wholesale_slabs_json')
      .$type<Array<{ minQty: number; maxQty?: number | null; price: number }>>()
      .default([])
      .notNull(),
    gender: text('gender').default('').notNull(),
    fabric: text('fabric').default('').notNull(),
    pattern: text('pattern').default('').notNull(),
    collection: text('collection').default('').notNull(),
    season: text('season').default('').notNull(),
    style: text('style').default('').notNull(),
    modelNumber: text('model_number').default('').notNull(),
    serialNumber: text('serial_number').default('').notNull(),
    warrantyPeriod: text('warranty_period').default('').notNull(),
    imei: text('imei').default('').notNull(),
    dimensions: text('dimensions').default('').notNull(),
    grade: text('grade').default('').notNull(),
    manufacturer: text('manufacturer').default('').notNull(),
    purchaseUnit: text('purchase_unit').default('').notNull(),
    sellingUnit: text('selling_unit').default('').notNull(),
    cartonQty: integer('carton_qty').default(0).notNull(),
    boxQty: integer('box_qty').default(0).notNull(),
    moq: integer('moq').default(1).notNull(),
    wholesalePrice: doublePrecision('wholesale_price').default(0).notNull(),
    hasVariants: boolean('has_variants').default(false).notNull(),
    trackBatches: boolean('track_batches').default(false).notNull(),
    isMenuItem: boolean('is_menu_item').default(false).notNull(),
    archived: boolean('archived').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('products_business_sku_nonempty_idx').on(t.businessId, t.sku).where(sql`${t.sku} <> ''`),
    uniqueIndex('products_business_code_idx').on(t.businessId, t.productCode).where(sql`${t.productCode} <> ''`),
    index('products_business_name_idx').on(t.businessId, t.name),
    index('products_business_barcode_idx').on(t.businessId, t.barcode),
  ]
);

// 11. Inventory (Per-branch real stock balance)
export const inventory = pgTable(
  'inventory',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    quantity: integer('quantity').default(0).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('inventory_branch_product_idx').on(t.branchId, t.productId)]
);

// 12. Stock Movements (Immutable Ledger)
export const stockMovements = pgTable('stock_movements', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id')
    .references(() => products.id, { onDelete: 'cascade' })
    .notNull(),
  employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  previousQty: integer('previous_qty').notNull(),
  newQty: integer('new_qty').notNull(),
  changeQty: integer('change_qty').notNull(),
  operationType: text('operation_type').notNull(), // SALE | PURCHASE | ADJUSTMENT | RETURN | OPENING | IMPORT
  referenceType: text('reference_type').default('').notNull(), // INVOICE | PURCHASE | MANUAL | MIGRATION
  referenceId: text('reference_id').default('').notNull(),
  notes: text('notes').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 13. Customers (Normalized phone unique per business, shared phone allowed across different businesses)
export const customers = pgTable(
  'customers',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    name: text('name').notNull(),
    phone: text('phone').default('').notNull(),
    normalizedPhone: text('normalized_phone'), // NULL allowed for phone-less walk-ins
    email: text('email').default('').notNull(),
    gstin: text('gstin').default('').notNull(),
    address: text('address').default('').notNull(),
    city: text('city').default('').notNull(),
    udhaarBalance: doublePrecision('udhaar_balance').default(0).notNull(),
    totalSpent: doublePrecision('total_spent').default(0).notNull(),
    lastVisit: text('last_visit').default('').notNull(),
    status: text('status').default('Active').notNull(), // Active | Overdue | Inactive
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('customers_biz_norm_phone_idx').on(t.businessId, t.normalizedPhone),
    index('customers_biz_name_idx').on(t.businessId, t.name),
  ]
);

// 14. Suppliers
export const suppliers = pgTable('suppliers', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  contactPerson: text('contact_person').default('').notNull(),
  phone: text('phone').default('').notNull(),
  gstin: text('gstin').default('').notNull(),
  category: text('category').default('').notNull(),
  city: text('city').default('').notNull(),
  balancePayable: doublePrecision('balance_payable').default(0).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 15. Invoices
export const invoices = pgTable(
  'invoices',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'restrict' })
      .notNull(),
    customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
    invoiceNumber: text('invoice_number').notNull(),
    clientRequestId: text('client_request_id'), // Idempotency key for offline / retry safety
    customerName: text('customer_name').default('Walk-in Customer').notNull(),
    date: text('date').notNull(), // YYYY-MM-DD
    time: text('time').notNull(),
    mode: text('mode').notNull(), // UPI | Cash | Card | Udhaar | Bank
    status: text('status').notNull(), // Paid | Pending | Overdue
    paymentVerified: boolean('payment_verified').default(false).notNull(),
    subtotal: doublePrecision('subtotal').notNull(),
    gstAmount: doublePrecision('gst_amount').notNull(),
    taxType: text('tax_type').default('INTRA').notNull(), // INTRA (CGST+SGST) | INTER (IGST)
    cgstAmount: doublePrecision('cgst_amount').default(0).notNull(),
    sgstAmount: doublePrecision('sgst_amount').default(0).notNull(),
    igstAmount: doublePrecision('igst_amount').default(0).notNull(),
    roundOff: doublePrecision('round_off').default(0).notNull(),
    discountAmount: doublePrecision('discount_amount').default(0).notNull(),
    packingCost: doublePrecision('packing_cost').default(0).notNull(),
    additionalCost: doublePrecision('additional_cost').default(0).notNull(),
    deliveryCost: doublePrecision('delivery_cost').default(0).notNull(),
    totalAdditionalCharges: doublePrecision('total_additional_charges').default(0).notNull(),
    splitPaymentsJson: jsonb('split_payments_json')
      .$type<Array<{ mode: string; amount: number; reference?: string }>>()
      .default([])
      .notNull(),
    total: doublePrecision('total').notNull(),
    orderType: text('order_type').default('Retail').notNull(), // Retail | Dine-in | Takeaway | Delivery | Wholesale
    tableNumber: text('table_number').default('').notNull(),
    notes: text('notes').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('invoices_business_number_idx').on(t.businessId, t.invoiceNumber),
    uniqueIndex('invoices_business_client_req_idx').on(t.businessId, t.clientRequestId),
  ]
);

// 16. Invoice Items
export const invoiceItems = pgTable('invoice_items', {
  id: serial('id').primaryKey(),
  invoiceId: integer('invoice_id')
    .references(() => invoices.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
  productCode: text('product_code').default('').notNull(),
  name: text('name').notNull(),
  sku: text('sku').default('').notNull(),
  hsnCode: text('hsn_code').default('').notNull(),
  qty: integer('qty').notNull(),
  weightQty: doublePrecision('weight_qty').default(1).notNull(),
  unit: text('unit').default('').notNull(),
  mrp: doublePrecision('mrp').default(0).notNull(),
  price: doublePrecision('price').notNull(),
  costPrice: doublePrecision('cost_price').default(0).notNull(),
  gstRate: doublePrecision('gst_rate').default(0).notNull(),
  discountPct: doublePrecision('discount_pct').default(0).notNull(),
  taxableValue: doublePrecision('taxable_value').notNull(),
  gstAmount: doublePrecision('gst_amount').notNull(),
  lineTotal: doublePrecision('line_total').notNull(),
  variantId: integer('variant_id'),
  variantLabel: text('variant_label').default('').notNull(),
  batchNumber: text('batch_number').default('').notNull(),
  modifiersJson: jsonb('modifiers_json')
    .$type<Array<{ name: string; option: string; price: number }>>()
    .default([])
    .notNull(),
});

// 17. Payments
export const payments = pgTable('payments', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
  invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
  paymentCode: text('payment_code').notNull(),
  date: text('date').notNull(),
  partyName: text('party_name').notNull(),
  type: text('type').notNull(), // Inflow | Outflow
  mode: text('mode').notNull(), // UPI | Cash | Card | Bank
  reference: text('reference').default('').notNull(),
  status: text('status').default('Recorded').notNull(), // Recorded | Pending Verification | Verified | Failed
  amount: doublePrecision('amount').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 18. Payment Transactions (Gateway & Webhook verification records)
export const paymentTransactions = pgTable('payment_transactions', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  paymentId: integer('payment_id')
    .references(() => payments.id, { onDelete: 'cascade' })
    .notNull(),
  provider: text('provider').notNull(), // razorpay | stripe | manual
  gatewayOrderId: text('gateway_order_id').default('').notNull(),
  gatewayPaymentId: text('gateway_payment_id').default('').notNull(),
  verified: boolean('verified').default(false).notNull(),
  webhookPayload: jsonb('webhook_payload'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 19. Purchases
export const purchases = pgTable('purchases', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id, { onDelete: 'restrict' })
    .notNull(),
  supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
  poNumber: text('po_number').notNull(),
  supplierName: text('supplier_name').notNull(),
  date: text('date').notNull(),
  itemsCount: integer('items_count').default(0).notNull(),
  amount: doublePrecision('amount').notNull(),
  status: text('status').default('Ordered').notNull(), // Ordered | Received | Cancelled
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 20. Purchase Items
export const purchaseItems = pgTable('purchase_items', {
  id: serial('id').primaryKey(),
  purchaseId: integer('purchase_id')
    .references(() => purchases.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  qty: integer('qty').notNull(),
  unitCost: doublePrecision('unit_cost').notNull(),
  totalCost: doublePrecision('total_cost').notNull(),
});

// 21. Expenses
export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
  employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  date: text('date').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  mode: text('mode').notNull(),
  amount: doublePrecision('amount').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 22. Returns
export const returns = pgTable('returns', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
  qty: integer('qty').notNull(),
  refundAmount: doublePrecision('refund_amount').notNull(),
  reason: text('reason').default('').notNull(),
  date: text('date').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 23. Credit Notes
export const creditNotes = pgTable('credit_notes', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  invoiceId: integer('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  noteNumber: text('note_number').notNull(),
  amount: doublePrecision('amount').notNull(),
  reason: text('reason').default('').notNull(),
  date: text('date').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 24. Notifications
export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  category: text('category').default('System').notNull(), // Stock | Payment | Invoice | System
  target: text('target').default('dashboard').notNull(),
  read: boolean('read').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 25. Audit Logs
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').default('').notNull(),
  details: jsonb('details'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 26. Product QR Codes (Permanent identity & customization per product)
export const productQrCodes = pgTable(
  'product_qr_codes',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    productCode: text('product_code').notNull(),
    qrToken: text('qr_token').notNull(),
    qrCodeValue: text('qr_code_value').notNull(),
    qrVersion: integer('qr_version').default(1).notNull(),
    status: text('status').default('active').notNull(), // active | rotated | disabled
    qrColor: text('qr_color').default('#0f172a').notNull(),
    bgColor: text('bg_color').default('#ffffff').notNull(),
    errorLevel: text('error_level').default('M').notNull(), // L | M | Q | H
    showLogo: boolean('show_logo').default(false).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('product_qr_biz_product_idx').on(t.businessId, t.productId),
    uniqueIndex('product_qr_token_idx').on(t.qrToken),
  ]
);

// 27. QR Scan Events (Analytics)
export const qrScanEvents = pgTable('qr_scan_events', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id')
    .references(() => products.id, { onDelete: 'cascade' })
    .notNull(),
  productQrId: integer('product_qr_id').references(() => productQrCodes.id, { onDelete: 'set null' }),
  scannedByUserId: integer('scanned_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  source: text('source').default('public_link').notNull(), // public_link | pos_billing | inventory
  deviceCategory: text('device_category').default('Unknown').notNull(), // Mobile | Tablet | Desktop | Scanner
  userAgent: text('user_agent').default('').notNull(),
  scannedAt: timestamp('scanned_at').defaultNow().notNull(),
});

// 28. Device Sessions
export const deviceSessions = pgTable('device_sessions', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  deviceId: integer('device_id')
    .references(() => devices.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  status: text('status').default('active').notNull(), // active | expired | revoked
  ipAddress: text('ip_address').default('').notNull(),
  lastActiveAt: timestamp('last_active_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 29. Device Pairing Requests (Single-use QR & 6-digit code)
export const devicePairingRequests = pgTable('device_pairing_requests', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  method: text('method').default('qr').notNull(), // qr | code
  pairingTokenHash: text('pairing_token_hash').default('').notNull(),
  pairingCode: text('pairing_code').default('').notNull(),
  status: text('status').default('pending_scan').notNull(), // pending_scan | pending_approval | approved | rejected | expired | used
  requestedDeviceKey: text('requested_device_key').default('').notNull(),
  requestedDeviceName: text('requested_device_name').default('').notNull(),
  requestedDeviceType: text('requested_device_type').default('POS Terminal').notNull(),
  requestedOs: text('requested_os').default('').notNull(),
  requestedBrowser: text('requested_browser').default('').notNull(),
  requestedIp: text('requested_ip').default('').notNull(),
  requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  requestedByEmail: text('requested_by_email').default('').notNull(),
  requestedByName: text('requested_by_name').default('').notNull(),
  approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  assignedRole: text('assigned_role').default('Cashier').notNull(),
  assignedBranchId: integer('assigned_branch_id').references(() => branches.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 30. Device Activity Logs
export const deviceActivityLogs = pgTable('device_activity_logs', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  deviceId: integer('device_id').references(() => devices.id, { onDelete: 'cascade' }),
  userUid: text('user_uid').default('').notNull(),
  action: text('action').notNull(),
  details: jsonb('details'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 31. Persistent Sync Events Log
export const syncEvents = pgTable('sync_events', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  entity: text('entity').notNull(),
  action: text('action').notNull(),
  recordId: text('record_id').default('').notNull(),
  branchId: integer('branch_id'),
  originDeviceKey: text('origin_device_key').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 32. Secure Public Invoice Links (for SMS / PDF sharing)
export const invoicePublicLinks = pgTable(
  'invoice_public_links',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    invoiceId: integer('invoice_id')
      .references(() => invoices.id, { onDelete: 'cascade' })
      .notNull(),
    token: text('token').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('invoice_public_links_token_idx').on(t.token)]
);

// 33. Invoice Share Logs (Honest Delivery Tracking)
export const invoiceShareLogs = pgTable('invoice_share_logs', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
    invoiceId: integer('invoice_id')
      .references(() => invoices.id, { onDelete: 'cascade' })
      .notNull(),
    invoiceNumber: text('invoice_number').notNull(),
    customerName: text('customer_name').default('Walk-in Customer').notNull(),
    channel: text('channel').notNull(), // whatsapp | telegram | sms
    format: text('format').notNull(), // pdf_attachment | text_only | pdf_link
    recipient: text('recipient').default('').notNull(),
    messagePreview: text('message_preview').default('').notNull(),
    status: text('status').default('prepared').notNull(), // prepared | share_sheet_opened | sent_api_confirmed | delivered | failed
    providerResponse: jsonb('provider_response'),
    errorDetails: text('error_details').default('').notNull(),
    employeeName: text('employee_name').default('').notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    shareToken: text('share_token').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 34. Per-User Invoice Share Preferences
export const invoiceSharePreferences = pgTable(
  'invoice_share_preferences',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    preferredChannel: text('preferred_channel').default('whatsapp').notNull(),
    preferredFormat: text('preferred_format').default('pdf_attachment').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('inv_share_pref_biz_user_idx').on(t.businessId, t.userId)]
);

// 35. Messaging Integrations Metadata (Secrets stay strictly in server process.env!)
export const messagingIntegrations = pgTable(
  'messaging_integrations',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    channel: text('channel').notNull(), // whatsapp | telegram | sms
    enabled: boolean('enabled').default(false).notNull(),
    provider: text('provider').default('link').notNull(), // link | meta_cloud | telegram_bot | twilio | msg91
    configJson: jsonb('config_json').$type<Record<string, string>>().default({}).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('messaging_integ_biz_channel_idx').on(t.businessId, t.channel)]
);

// 36. AI Conversations (Scoped per business & employee for private context)
export const aiConversations = pgTable('ai_conversations', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  userUid: text('user_uid').notNull(),
  title: text('title').default('New Chat').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 37. AI Messages
export const aiMessages = pgTable('ai_messages', {
  id: serial('id').primaryKey(),
  conversationId: integer('conversation_id')
    .references(() => aiConversations.id, { onDelete: 'cascade' })
    .notNull(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(), // user | assistant | error
  text: text('text').default('').notNull(),
  isVoice: boolean('is_voice').default(false).notNull(),
  attachmentName: text('attachment_name').default('').notNull(),
  actionIdsJson: jsonb('action_ids_json').$type<number[]>().default([]).notNull(),
  metaJson: jsonb('meta_json').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 38. AI Action Execution Log & Approval Proposals
export const aiActionLogs = pgTable('ai_action_logs', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  conversationId: integer('conversation_id').references(() => aiConversations.id, { onDelete: 'set null' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userName: text('user_name').default('').notNull(),
  userRole: text('user_role').default('').notNull(),
  actionType: text('action_type').notNull(), // create_invoice | share_invoice | update_inventory | save_product_content | generate_qr_codes | create_purchase_order | send_payment_reminder | create_notification_rule | analytics_report
  category: text('category').default('B').notNull(), // A | B | C
  taskName: text('task_name').notNull(),
  targetType: text('target_type').default('').notNull(), // invoice | product | customer | supplier | rule | report
  targetId: text('target_id').default('').notNull(),
  targetLabel: text('target_label').default('').notNull(),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().default({}).notNull(),
  resultJson: jsonb('result_json').$type<Record<string, unknown>>(),
  status: text('status').default('pending_approval').notNull(), // pending_approval | completed | failed | cancelled | awaiting_integration
  errorMessage: text('error_message').default('').notNull(),
  confirmedAt: timestamp('confirmed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 39. Persistent AI Notification Rules
export const aiNotificationRules = pgTable('ai_notification_rules', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  ruleType: text('rule_type').notNull(), // low_stock | out_of_stock | daily_summary | overdue_payment | large_transaction | high_demand
  name: text('name').notNull(),
  thresholdValue: doublePrecision('threshold_value').default(10).notNull(),
  scheduleTime: text('schedule_time').default('').notNull(),
  channelsJson: jsonb('channels_json').$type<string[]>().default(['in_app']).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  lastTriggeredAt: timestamp('last_triggered_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 40. Browser-to-PostgreSQL Migration Runs
export const migrationRuns = pgTable('migration_runs', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  startedByUserId: integer('started_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  startedByUid: text('started_by_uid').default('').notNull(),
  deviceKey: text('device_key').default('').notNull(),
  branchId: integer('branch_id').references(() => branches.id, { onDelete: 'set null' }),
  status: text('status').default('running').notNull(), // running | completed_pending_verification | verified | failed
  sourceSummaryJson: jsonb('source_summary_json').$type<Record<string, unknown>>().default({}).notNull(),
  reportJson: jsonb('report_json').$type<Record<string, unknown>>().default({}).notNull(),
  verificationJson: jsonb('verification_json').$type<Record<string, unknown>>(),
  errorMessage: text('error_message').default('').notNull(),
  verifiedAt: timestamp('verified_at'),
  backupCleanedAt: timestamp('backup_cleaned_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 41. Migration Record ID Map (Idempotency & Original ID Preservation)
export const migrationRecordMap = pgTable(
  'migration_record_map',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    migrationRunId: integer('migration_run_id').references(() => migrationRuns.id, { onDelete: 'set null' }),
    entityType: text('entity_type').notNull(), // settings | supplier | product | customer | invoice | invoice_item | payment | purchase | purchase_item | expense
    sourceKey: text('source_key').notNull(),
    sourceId: text('source_id').default('').notNull(),
    targetTable: text('target_table').notNull(),
    targetId: integer('target_id').notNull(),
    status: text('status').default('imported').notNull(), // imported | linked_existing | skipped_conflict
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('migration_map_biz_entity_source_idx').on(t.businessId, t.entityType, t.sourceKey)]
);

// 42. Feature Modules Catalog (Platform-level)
export const featureModules = pgTable('feature_modules', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').default('').notNull(),
  category: text('category').default('Core').notNull(),
  defaultEnabled: boolean('default_enabled').default(true).notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
});

// 43. Per-Business Feature Permissions
export const businessFeaturePermissions = pgTable(
  'business_feature_permissions',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    featureKey: text('feature_key').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    updatedByAdminId: integer('updated_by_admin_id'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('biz_feature_perm_biz_key_idx').on(t.businessId, t.featureKey),
    index('biz_feature_perm_key_enabled_idx').on(t.featureKey, t.enabled),
  ]
);

// 44. Super Admin Users (Separate from business users)
export const adminUsers = pgTable('admin_users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').default('Platform Admin').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').default('super_admin').notNull(),
  mfaEnabled: boolean('mfa_enabled').default(false).notNull(),
  mfaSecret: text('mfa_secret').default('').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  lastLoginAt: timestamp('last_login_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 45. Super Admin Sessions (Hashed opaque bearer tokens)
export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: serial('id').primaryKey(),
    adminUserId: integer('admin_user_id')
      .references(() => adminUsers.id, { onDelete: 'cascade' })
      .notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    ipAddress: text('ip_address').default('').notNull(),
    userAgent: text('user_agent').default('').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('admin_sessions_admin_idx').on(t.adminUserId)]
);

// 46. Super Admin Audit Logs
export const adminAuditLogs = pgTable(
  'admin_audit_logs',
  {
    id: serial('id').primaryKey(),
    adminUserId: integer('admin_user_id').references(() => adminUsers.id, { onDelete: 'set null' }),
    adminEmail: text('admin_email').default('').notNull(),
    action: text('action').notNull(),
    targetBusinessId: integer('target_business_id').references(() => businesses.id, { onDelete: 'set null' }),
    targetBusinessName: text('target_business_name').default('').notNull(),
    entityType: text('entity_type').default('business').notNull(),
    previousValue: jsonb('previous_value').$type<Record<string, unknown> | null>(),
    newValue: jsonb('new_value').$type<Record<string, unknown> | null>(),
    ipAddress: text('ip_address').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('admin_audit_biz_idx').on(t.targetBusinessId),
    index('admin_audit_created_idx').on(t.createdAt),
  ]
);

// 47. User Activity Logs (Per-business activity timeline)
export const userActivityLogs = pgTable(
  'user_activity_logs',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    userEmail: text('user_email').default('').notNull(),
    role: text('role').default('').notNull(),
    action: text('action').notNull(),
    moduleKey: text('module_key').default('').notNull(),
    details: jsonb('details').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('user_activity_biz_idx').on(t.businessId, t.createdAt)]
);

// 48. Branch-to-User Assignments (Branch-Level RBAC)
export const branchUsers = pgTable(
  'branch_users',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').default('Cashier').notNull(), // Business Owner | Business Admin | Branch Manager | Cashier | Inventory Manager | Accountant | Custom Role
    permissionsJson: jsonb('permissions_json').$type<string[]>().default([]).notNull(),
    isDefault: boolean('is_default').default(false).notNull(),
    status: text('status').default('Active').notNull(), // Active | Inactive
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('branch_users_branch_user_idx').on(t.branchId, t.userId),
    index('branch_users_biz_user_idx').on(t.businessId, t.userId),
  ]
);

// 49. Per-Branch Settings Overrides
export const branchSettings = pgTable('branch_settings', {
  id: serial('id').primaryKey(),
  businessId: integer('business_id')
    .references(() => businesses.id, { onDelete: 'cascade' })
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  invoicePrefix: text('invoice_prefix').default('').notNull(),
  receiptFooter: text('receipt_footer').default('').notNull(),
  upiId: text('upi_id').default('').notNull(),
  lowStockThreshold: integer('low_stock_threshold').default(10).notNull(),
  useSharedPricing: boolean('use_shared_pricing').default(true).notNull(),
  printerWidth: text('printer_width').default('80mm').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 50. Per-Branch Feature Permission Overrides
export const branchFeaturePermissions = pgTable(
  'branch_feature_permissions',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    featureKey: text('feature_key').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('branch_feature_perm_branch_key_idx').on(t.branchId, t.featureKey),
    index('branch_feature_perm_biz_idx').on(t.businessId),
  ]
);

// 51. Branch Pairing Requests (Single-use 2-min QR / 6-digit code)
export const branchPairingRequests = pgTable(
  'branch_pairing_requests',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchCode: text('branch_code').default('').notNull(),
    branchName: text('branch_name').notNull(),
    address: text('address').default('').notNull(),
    phone: text('phone').default('').notNull(),
    location: text('location').default('').notNull(),
    gstin: text('gstin').default('').notNull(),
    managerName: text('manager_name').default('').notNull(),
    pairingTokenHash: text('pairing_token_hash').notNull(),
    pairingCodeHash: text('pairing_code_hash').notNull(),
    status: text('status').default('pending').notNull(), // pending | awaiting_approval | approved | rejected | expired
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    requestedByUserId: integer('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    requestedByEmail: text('requested_by_email').default('').notNull(),
    requestedDeviceKey: text('requested_device_key').default('').notNull(),
    requestedOs: text('requested_os').default('').notNull(),
    requestedBrowser: text('requested_browser').default('').notNull(),
    requestedIp: text('requested_ip').default('').notNull(),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdBranchId: integer('created_branch_id').references(() => branches.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at').notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('branch_pairing_biz_status_idx').on(t.businessId, t.status),
    index('branch_pairing_token_idx').on(t.pairingTokenHash),
    index('branch_pairing_code_idx').on(t.pairingCodeHash),
  ]
);

// 52. Inter-Branch Stock Transfers
export const branchStockTransfers = pgTable(
  'branch_stock_transfers',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    transferNumber: text('transfer_number').notNull(),
    fromBranchId: integer('from_branch_id')
      .references(() => branches.id, { onDelete: 'restrict' })
      .notNull(),
    toBranchId: integer('to_branch_id')
      .references(() => branches.id, { onDelete: 'restrict' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'restrict' })
      .notNull(),
    qty: integer('qty').notNull(),
    notes: text('notes').default('').notNull(),
    status: text('status').default('Completed').notNull(), // Pending | Completed | Cancelled
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at'),
  },
  (t) => [
    index('branch_stock_transfers_biz_idx').on(t.businessId, t.createdAt),
    uniqueIndex('branch_stock_transfers_biz_num_idx').on(t.businessId, t.transferNumber),
  ]
);

// 53. Business Industries (Multiple industries / custom business type per tenant)
export const businessIndustries = pgTable(
  'business_industries',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    industryKey: text('industry_key').notNull(),
    customLabel: text('custom_label').default('').notNull(),
    isPrimary: boolean('is_primary').default(false).notNull(),
    configJson: jsonb('config_json').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('business_industries_biz_key_idx').on(t.businessId, t.industryKey),
    index('business_industries_biz_idx').on(t.businessId),
  ]
);

// 54. Product Attribute Definitions (Industry defaults + owner-defined custom fields)
export const productAttributeDefinitions = pgTable(
  'product_attribute_definitions',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    industryKey: text('industry_key').default('general_retail').notNull(),
    key: text('key').notNull(),
    label: text('label').notNull(),
    dataType: text('data_type').default('text').notNull(), // text | number | dropdown | multi_select | date | checkbox | measurement | image
    optionsJson: jsonb('options_json').$type<string[]>().default([]).notNull(),
    unit: text('unit').default('').notNull(),
    isRequired: boolean('is_required').default(false).notNull(),
    isFilterable: boolean('is_filterable').default(false).notNull(),
    isVariantAxis: boolean('is_variant_axis').default(false).notNull(),
    isSystem: boolean('is_system').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('prod_attr_def_biz_key_idx').on(t.businessId, t.key),
    index('prod_attr_def_biz_idx').on(t.businessId),
  ]
);

// 55. Product Attribute Values (Indexed per-product custom field values)
export const productAttributeValues = pgTable(
  'product_attribute_values',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    attributeId: integer('attribute_id')
      .references(() => productAttributeDefinitions.id, { onDelete: 'cascade' })
      .notNull(),
    valueText: text('value_text').default('').notNull(),
    valueNumber: doublePrecision('value_number'),
    valueJson: jsonb('value_json').$type<unknown>(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('prod_attr_val_prod_attr_idx').on(t.productId, t.attributeId),
    index('prod_attr_val_biz_text_idx').on(t.businessId, t.valueText),
  ]
);

// 56. Product Variants (e.g. Shirt -> Black -> S / M / L)
export const productVariants = pgTable(
  'product_variants',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    sku: text('sku').notNull(),
    barcode: text('barcode').default('').notNull(),
    label: text('label').notNull(),
    price: doublePrecision('price').notNull(),
    mrp: doublePrecision('mrp').default(0).notNull(),
    cost: doublePrecision('cost').default(0).notNull(),
    imageUrl: text('image_url').default('').notNull(),
    attributesJson: jsonb('attributes_json').$type<Record<string, string>>().default({}).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('prod_variants_biz_sku_idx').on(t.businessId, t.sku),
    index('prod_variants_biz_prod_idx').on(t.businessId, t.productId),
    index('prod_variants_biz_barcode_idx').on(t.businessId, t.barcode),
  ]
);

// 57. Product Variant Attributes (Normalized axis values for indexed filtering)
export const productVariantAttributes = pgTable(
  'product_variant_attributes',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    variantId: integer('variant_id')
      .references(() => productVariants.id, { onDelete: 'cascade' })
      .notNull(),
    attributeKey: text('attribute_key').notNull(),
    attributeValue: text('attribute_value').notNull(),
  },
  (t) => [
    uniqueIndex('prod_var_attr_var_key_idx').on(t.variantId, t.attributeKey),
    index('prod_var_attr_biz_kv_idx').on(t.businessId, t.attributeKey, t.attributeValue),
  ]
);

// 58. Product Variant Branch Inventory (Per-branch real stock per variant)
export const productVariantInventory = pgTable(
  'product_variant_inventory',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    variantId: integer('variant_id')
      .references(() => productVariants.id, { onDelete: 'cascade' })
      .notNull(),
    quantity: integer('quantity').default(0).notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('prod_var_inv_branch_var_idx').on(t.branchId, t.variantId),
    index('prod_var_inv_biz_idx').on(t.businessId),
  ]
);

// 59. Product Units (Per-business units of measure)
export const productUnits = pgTable(
  'product_units',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    code: text('code').notNull(),
    label: text('label').notNull(),
    category: text('category').default('count').notNull(),
    allowsDecimal: boolean('allows_decimal').default(false).notNull(),
    conversionFactor: doublePrecision('conversion_factor').default(1).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('product_units_biz_code_idx').on(t.businessId, t.code)]
);

// 60. Product Batches (Per-branch batch tracking for Grocery, Pharmacy, Wholesale, Bakery)
export const productBatches = pgTable(
  'product_batches',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    batchNumber: text('batch_number').notNull(),
    mfgDate: text('mfg_date').default('').notNull(),
    expiryDate: text('expiry_date').default('').notNull(),
    quantity: doublePrecision('quantity').default(0).notNull(),
    purchasePrice: doublePrecision('purchase_price').default(0).notNull(),
    sellingPrice: doublePrecision('selling_price').default(0).notNull(),
    mrp: doublePrecision('mrp').default(0).notNull(),
    supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    status: text('status').default('Active').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('product_batches_branch_prod_num_idx').on(t.branchId, t.productId, t.batchNumber),
    index('product_batches_biz_expiry_idx').on(t.businessId, t.expiryDate),
  ]
);

// 61. Product Expiry Records (Alert log / clearance history)
export const productExpiryRecords = pgTable(
  'product_expiry_records',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    branchId: integer('branch_id')
      .references(() => branches.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull(),
    batchId: integer('batch_id').references(() => productBatches.id, { onDelete: 'cascade' }),
    expiryDate: text('expiry_date').notNull(),
    alertStatus: text('alert_status').default('Upcoming').notNull(),
    acknowledgedAt: timestamp('acknowledged_at'),
    notes: text('notes').default('').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('product_expiry_biz_status_idx').on(t.businessId, t.alertStatus, t.expiryDate)]
);

// 62. Restaurant Menu Items (Extends products for Cafe / Restaurant / Bakery)
export const restaurantMenuItems = pgTable(
  'restaurant_menu_items',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    menuCategory: text('menu_category').default('Main Course').notNull(),
    portionSize: text('portion_size').default('Regular').notNull(),
    dietType: text('diet_type').default('Veg').notNull(),
    prepNotes: text('prep_notes').default('').notNull(),
    prepTimeMins: integer('prep_time_mins').default(15).notNull(),
    isAvailable: boolean('is_available').default(true).notNull(),
    imageUrl: text('image_url').default('').notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (t) => [index('rest_menu_biz_cat_idx').on(t.businessId, t.menuCategory, t.isAvailable)]
);

// 63. Menu Modifiers (e.g. Add-ons, Crust Size, Spice Level)
export const menuModifiers = pgTable(
  'menu_modifiers',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    menuItemId: integer('menu_item_id').references(() => restaurantMenuItems.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    selectionType: text('selection_type').default('multi').notNull(),
    isRequired: boolean('is_required').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('menu_modifiers_biz_item_idx').on(t.businessId, t.menuItemId)]
);

// 64. Menu Modifier Options (e.g. Extra Cheese +₹40)
export const menuModifierOptions = pgTable(
  'menu_modifier_options',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    modifierId: integer('modifier_id')
      .references(() => menuModifiers.id, { onDelete: 'cascade' })
      .notNull(),
    label: text('label').notNull(),
    priceDelta: doublePrecision('price_delta').default(0).notNull(),
    isAvailable: boolean('is_available').default(true).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
  },
  (t) => [index('menu_mod_opts_mod_idx').on(t.modifierId)]
);

// 65. Product Import Mappings (Saved Excel/CSV Smart Import Templates)
export const productImportMappings = pgTable(
  'product_import_mappings',
  {
    id: serial('id').primaryKey(),
    businessId: integer('business_id')
      .references(() => businesses.id, { onDelete: 'cascade' })
      .notNull(),
    templateName: text('template_name').notNull(),
    detectedIndustry: text('detected_industry').default('general_retail').notNull(),
    sourceHeadersJson: jsonb('source_headers_json').$type<string[]>().default([]).notNull(),
    mappingJson: jsonb('mapping_json').$type<Record<string, string>>().default({}).notNull(),
    createdCustomFieldsJson: jsonb('created_custom_fields_json').$type<string[]>().default([]).notNull(),
    importedCount: integer('imported_count').default(0).notNull(),
    updatedCount: integer('updated_count').default(0).notNull(),
    skippedCount: integer('skipped_count').default(0).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [index('prod_import_map_biz_idx').on(t.businessId, t.createdAt)]
);
