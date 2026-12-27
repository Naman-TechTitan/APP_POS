import * as XLSX from 'xlsx';
import type {
  Customer,
  Expense,
  Invoice,
  PaymentRecord,
  Product,
  StockMovement,
} from '../types';

export interface ParsedProductRow {
  productCode?: string;
  previewPid?: string;
  sku: string;
  barcode?: string;
  name: string;
  hsnCode: string;
  category: string;
  price: number;
  mrp?: number;
  cost: number;
  gstRate: number;
  stock: number;
  reorderLevel: number;
  unit: string;
  description?: string;
  color?: string;
  size?: string;
  brand?: string;
  extraAttributes?: Record<string, unknown>;
  error?: string;
  duplicate?: boolean;
  matchBy?: 'PID' | 'SKU';
  pidConflict?: boolean;
}

export interface ExistingPidMeta {
  productCode: string;
  name: string;
  sku: string;
  designNo?: string;
}

export interface ParseInventoryOptions {
  existingPids?: Map<string, string>; // PID uppercase -> existing productCode
  existingPidMeta?: Map<string, ExistingPidMeta>; // PID uppercase -> existing metadata for conflict check
  existingSkus?: Set<string> | Map<string, string>; // SKU uppercase -> existing productCode (if Map)
  nextProductSeq?: number;
}

const KNOWN_COLUMN_KEYS = new Set([
  'pid',
  'product id',
  'product_id',
  'product code',
  'product_code',
  'item id',
  'sku',
  'code',
  'item code',
  'part no',
  'barcode',
  'ean',
  'upc',
  'gtin',
  'name',
  'product',
  'product name',
  'item name',
  'title',
  'hsn',
  'hsn code',
  'hsncode',
  'hsn/sac',
  'category',
  'categories',
  'sub category',
  'sub categories',
  'subcategory',
  'group',
  'department',
  'design no',
  'design no.',
  'design number',
  'price',
  'selling price',
  'sale price',
  'discount price',
  'rate',
  'sp',
  'unit price',
  'mrp',
  'max retail price',
  'retail price',
  'cost',
  'purchase price',
  'cost price',
  'buy price',
  'gst',
  'gst rate',
  'gst rate %',
  'tax',
  'gst %',
  'gst_rate',
  'stock',
  'qty',
  'quantity',
  'opening stock',
  'reorder',
  'reorder level',
  'min stock',
  'minimum stock level',
  'unit',
  'uom',
  'description',
  'item included in the package',
  'items included',
  'more information',
  'size',
  'color',
  'colour',
  'hashtags',
  'brand',
  'branch',
]);

function formatPreviewPid(seq: number): string {
  return `PID-${String(Math.max(1, seq)).padStart(6, '0')}`;
}

function getField(row: Record<string, unknown>, keys: string[]): string {
  const lowerEntries = Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v] as const);
  for (const key of keys) {
    const match = lowerEntries.find(([k]) => k === key.toLowerCase());
    if (match && match[1] !== undefined && match[1] !== null) {
      return String(match[1]).trim();
    }
  }
  return '';
}

function parseNumericField(raw: string): number {
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  if (!cleaned) return NaN;
  return Number(cleaned);
}

export async function parseInventoryFile(
  file: File,
  existingSkusOrOptions: Set<string> | ParseInventoryOptions
): Promise<{ rows: ParsedProductRow[]; errors: string[] }> {
  const opts: ParseInventoryOptions =
    existingSkusOrOptions instanceof Set
      ? { existingSkus: existingSkusOrOptions }
      : existingSkusOrOptions;

  const existingPids = opts.existingPids ?? new Map<string, string>();
  const existingPidMeta = opts.existingPidMeta ?? new Map<string, ExistingPidMeta>();
  const existingSkusSet =
    opts.existingSkus instanceof Map
      ? new Set(opts.existingSkus.keys())
      : opts.existingSkus ?? new Set<string>();
  const existingSkuToPid = opts.existingSkus instanceof Map ? opts.existingSkus : new Map<string, string>();
  let nextSeq = Math.max(1, Math.floor(opts.nextProductSeq ?? 1));

  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return { rows: [], errors: ['Uploaded file contains no sheets.'] };
  }
  const sheet = wb.Sheets[sheetName];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  if (raw.length === 0) {
    return { rows: [], errors: ['No product rows found in the uploaded file.'] };
  }

  const seenPidsInFile = new Set<string>();
  const seenSkusInFile = new Set<string>();
  const rows: ParsedProductRow[] = [];
  const errors: string[] = [];

  raw.forEach((r, idx) => {
    const productCode = getField(r, ['pid', 'product id', 'product_id', 'product code', 'product_code', 'item id']).toUpperCase();
    const sku = getField(r, ['sku', 'code', 'item code', 'part no']).toUpperCase();
    const barcode = getField(r, ['barcode', 'ean', 'upc', 'gtin']);
    const name = getField(r, ['name', 'product', 'product name', 'item name', 'title']);
    const hsnCode = getField(r, ['hsn', 'hsn code', 'hsncode', 'hsn/sac']);
    const category = getField(r, ['categories', 'category', 'group', 'department']) || 'General';
    const subCategory = getField(r, ['sub categories', 'sub category', 'subcategory']);
    // Design No. is strictly an optional reference field — never treated as PID.
    const designNo = getField(r, ['design no.', 'design no', 'design number']);
    const description = getField(r, ['description']);
    const itemsIncluded = getField(r, ['item included in the package', 'items included']);
    const moreInfo = getField(r, ['more information']);
    const size = getField(r, ['size']);
    const color = getField(r, ['color', 'colour']);
    const hashtags = getField(r, ['hashtags']);
    const brand = getField(r, ['brand']);
    const branchLabel = getField(r, ['branch']);

    const priceText = getField(r, ['selling price', 'sale price', 'price', 'rate', 'sp', 'unit price']);
    const discountPriceText = getField(r, ['discount price']);
    const mrpText = getField(r, ['mrp', 'max retail price', 'retail price']);
    const parsedPrice = priceText ? parseNumericField(priceText) : NaN;
    const parsedDiscount = discountPriceText ? parseNumericField(discountPriceText) : NaN;
    const parsedMrp = mrpText ? parseNumericField(mrpText) : NaN;
    const basePrice = Number.isFinite(parsedPrice) ? parsedPrice : parsedMrp;
    const priceRaw = Number.isFinite(parsedDiscount) && parsedDiscount > 0 ? parsedDiscount : basePrice;
    const mrpRaw = Number.isFinite(parsedMrp) ? parsedMrp : basePrice;

    const costRaw = parseNumericField(getField(r, ['cost', 'purchase price', 'cost price', 'buy price']) || '0');
    const gstRaw = parseNumericField(getField(r, ['gst', 'gst rate', 'gst rate %', 'tax', 'gst %', 'gst_rate']) || '5');
    const stockRaw = Math.floor(parseNumericField(getField(r, ['stock', 'qty', 'quantity', 'opening stock']) || '0'));
    const reorderRaw = Math.floor(parseNumericField(getField(r, ['reorder', 'reorder level', 'min stock', 'minimum stock level']) || '10'));
    const unit = getField(r, ['unit', 'uom']) || 'Unit';

    // Preserve structured catalog attributes + any unknown Excel columns in extraAttributes
    const extraAttributes: Record<string, unknown> = {};
    if (designNo) extraAttributes.designNo = designNo;
    if (subCategory) extraAttributes.subCategory = subCategory;
    if (Number.isFinite(parsedDiscount) && parsedDiscount > 0) extraAttributes.discountPrice = parsedDiscount;
    if (itemsIncluded) extraAttributes.itemsIncluded = itemsIncluded;
    if (moreInfo) extraAttributes.moreInfo = moreInfo;
    if (hashtags) extraAttributes.hashtags = hashtags;
    if (branchLabel) extraAttributes.branch = branchLabel;
    for (const [k, v] of Object.entries(r)) {
      const trimmedKey = k.trim();
      if (!trimmedKey || trimmedKey.startsWith('__EMPTY')) continue;
      if (KNOWN_COLUMN_KEYS.has(trimmedKey.toLowerCase())) continue;
      if (v !== '' && v !== null && v !== undefined) {
        extraAttributes[trimmedKey] = typeof v === 'string' ? v.trim() : v;
      }
    }

    const nameKey = name.trim().toLowerCase();
    let error: string | undefined;
    let pidConflict = false;
    if (!name) error = `Row ${idx + 2}: Missing product name`;
    else if (Number.isNaN(priceRaw) || priceRaw < 0) error = `Row ${idx + 2} (${name}): Invalid selling price / MRP`;
    else if (productCode && seenPidsInFile.has(productCode)) {
      error = `Row ${idx + 2} (${name}): PID conflict — duplicate PID "${productCode}" inside file`;
      pidConflict = true;
    } else if (sku && seenSkusInFile.has(sku)) {
      error = `Row ${idx + 2} (${name}): Duplicate SKU "${sku}" inside file`;
    }

    if (productCode) seenPidsInFile.add(productCode);
    if (sku) seenSkusInFile.add(sku);

    let duplicate = false;
    let matchBy: 'PID' | 'SKU' | undefined;
    let existingPid: string | undefined;
    if (!error && productCode && existingPids.has(productCode)) {
      const meta = existingPidMeta.get(productCode);
      const skuOwnerPid = sku ? existingSkuToPid.get(sku) : undefined;
      if (meta) {
        const metaSku = (meta.sku || '').trim().toUpperCase();
        const metaDesign = (meta.designNo || '').trim().toLowerCase();
        const rowDesign = designNo.trim().toLowerCase();
        if (skuOwnerPid && skuOwnerPid.toUpperCase() !== productCode) {
          error = `Row ${idx + 2} (${name}): PID conflict — SKU "${sku}" belongs to ${skuOwnerPid}`;
          pidConflict = true;
        } else if (sku && metaSku && metaSku !== sku) {
          error = `Row ${idx + 2} (${name}): PID conflict — PID "${productCode}" belongs to "${meta.name}" (SKU ${metaSku})`;
          pidConflict = true;
        } else if (!sku && meta.name.trim().toLowerCase() !== nameKey) {
          error = `Row ${idx + 2} (${name}): PID conflict — PID "${productCode}" belongs to existing product "${meta.name}"`;
          pidConflict = true;
        } else if (!sku && rowDesign && metaDesign && rowDesign !== metaDesign) {
          error = `Row ${idx + 2} (${name}): PID conflict — PID "${productCode}" belongs to "${meta.name}" (Design ${meta.designNo})`;
          pidConflict = true;
        }
      }
      if (!error) {
        duplicate = true;
        matchBy = 'PID';
        existingPid = existingPids.get(productCode);
      }
    } else if (!error && sku && existingSkusSet.has(sku)) {
      const ownerPid = existingSkuToPid.get(sku);
      if (productCode && ownerPid && ownerPid.toUpperCase() !== productCode) {
        error = `Row ${idx + 2} (${name}): PID conflict — SKU "${sku}" belongs to ${ownerPid}, cannot assign "${productCode}"`;
        pidConflict = true;
      } else {
        duplicate = true;
        matchBy = 'SKU';
        existingPid = ownerPid;
      }
    }

    if (error) errors.push(error);

    let previewPid: string | undefined;
    if (!error) {
      if (duplicate && existingPid) {
        previewPid = existingPid;
      } else {
        previewPid = formatPreviewPid(nextSeq++);
      }
    }

    rows.push({
      productCode: productCode || undefined,
      previewPid,
      sku,
      barcode: barcode || undefined,
      name,
      hsnCode,
      category,
      price: Number.isNaN(priceRaw) ? 0 : priceRaw,
      mrp: Number.isNaN(mrpRaw) ? (Number.isNaN(priceRaw) ? 0 : priceRaw) : mrpRaw,
      cost: Number.isNaN(costRaw) ? 0 : costRaw,
      gstRate: Number.isNaN(gstRaw) ? 5 : Math.min(28, Math.max(0, gstRaw)),
      stock: Number.isNaN(stockRaw) ? 0 : Math.max(0, stockRaw),
      reorderLevel: Number.isNaN(reorderRaw) ? 10 : Math.max(0, reorderRaw),
      unit,
      description: description || undefined,
      color: color || undefined,
      size: size || undefined,
      brand: brand || undefined,
      extraAttributes: Object.keys(extraAttributes).length > 0 ? extraAttributes : undefined,
      error,
      duplicate,
      matchBy,
      pidConflict,
    });
  });

  return { rows, errors };
}

export function downloadInventoryTemplate(options?: { inventoryEnabled?: boolean }) {
  const inventoryEnabled = options?.inventoryEnabled !== false;
  const baseRow: Record<string, string | number> = {
    'Product Name': 'Sample Product Name',
    PID: '',
    'SKU (Optional)': '',
    'Design No.': 'DSN-101',
    Categories: 'General',
    'Sub Categories': 'Featured',
    Price: 500,
    'Discount Price': 450,
    Description: 'Short customer-friendly description',
    'Item Included In The Package': '1 x Item',
    'More Information': 'Optional details',
    Size: 'Medium',
    Color: 'Blue',
    Hashtags: '#new #bestseller',
  };
  if (inventoryEnabled) {
    baseRow['Opening Stock'] = 25;
    baseRow.Unit = 'pcs';
    baseRow['Purchase Price'] = 300;
    baseRow['Minimum Stock Level'] = 5;
    baseRow['GST Rate %'] = 5;
    baseRow.Branch = 'Main Store';
  }
  const ws = XLSX.utils.json_to_sheet([baseRow]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, inventoryEnabled ? 'Inventory' : 'Catalog');
  XLSX.writeFile(
    wb,
    inventoryEnabled ? 'smartbill-inventory-template.xlsx' : 'smartbill-catalog-billing-only-template.xlsx'
  );
}

export function exportInventoryExcel(products: Product[], options?: { inventoryEnabled?: boolean }) {
  const inventoryEnabled = options?.inventoryEnabled !== false;
  const ws = XLSX.utils.json_to_sheet(
    products.map((p) => {
      const attrs = (p.attributesJson ?? {}) as Record<string, unknown>;
      const row: Record<string, string | number> = {
        'Product Name': p.name,
        PID: p.productCode || '',
        'SKU (Optional)': p.sku || '',
        'Design No.': String(attrs.designNo ?? ''),
        Categories: p.category,
        'Sub Categories': String(attrs.subCategory ?? ''),
        Price: p.mrp ?? p.price,
        'Discount Price': p.price,
        Description: p.description || '',
        'Item Included In The Package': String(attrs.itemsIncluded ?? ''),
        'More Information': String(attrs.moreInfo ?? ''),
        Size: p.size || '',
        Color: p.color || '',
        Hashtags: String(attrs.hashtags ?? ''),
      };
      if (inventoryEnabled) {
        row['Opening Stock'] = p.stock;
        row.Unit = p.unit;
        row['Purchase Price'] = p.cost;
        row['Minimum Stock Level'] = p.reorderLevel;
        row['GST Rate %'] = p.gstRate;
        row['Stock Value'] = p.stock * p.cost;
      }
      row['QR Code'] = p.qr?.qrCodeValue || '';
      return row;
    })
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, inventoryEnabled ? 'Inventory' : 'Catalog');
  XLSX.writeFile(
    wb,
    `smartbill-${inventoryEnabled ? 'inventory' : 'catalog'}-${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export function exportInvoicesExcel(invoices: Invoice[]) {
  const ws = XLSX.utils.json_to_sheet(
    invoices.map((i) => ({
      'Invoice #': i.invoiceNumber,
      Date: i.date,
      Time: i.time,
      Customer: i.customerName,
      Mode: i.mode,
      Status: i.status,
      'Gateway Verified': i.paymentVerified ? 'Yes' : 'No',
      Taxable: i.subtotal,
      GST: i.gstAmount,
      Discount: i.discountAmount,
      Total: i.total,
    }))
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Invoices');
  XLSX.writeFile(wb, `smartbill-invoices-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportPaymentsExcel(payments: PaymentRecord[]) {
  const ws = XLSX.utils.json_to_sheet(
    payments.map((p) => ({
      'Payment Code': p.paymentCode,
      Date: p.date,
      Party: p.partyName,
      Type: p.type,
      Mode: p.mode,
      Status: p.status,
      Reference: p.reference,
      Amount: p.amount,
    }))
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Payments');
  XLSX.writeFile(wb, `smartbill-payments-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportCustomersExcel(customers: Customer[]) {
  const ws = XLSX.utils.json_to_sheet(
    customers.map((c) => ({
      Name: c.name,
      Phone: c.phone,
      Email: c.email,
      GSTIN: c.gstin,
      City: c.city,
      Status: c.status,
      'Total Spent': c.totalSpent,
      'Udhaar Balance': c.udhaarBalance,
      'Last Visit': c.lastVisit,
    }))
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Customers');
  XLSX.writeFile(wb, `smartbill-customers-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportExpensesExcel(expenses: Expense[]) {
  const ws = XLSX.utils.json_to_sheet(
    expenses.map((e) => ({
      Date: e.date,
      Category: e.category,
      Description: e.description,
      Mode: e.mode,
      Amount: e.amount,
    }))
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
  XLSX.writeFile(wb, `smartbill-expenses-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportCompleteReportExcel(data: {
  invoices: Invoice[];
  products: Product[];
  customers: Customer[];
  payments: PaymentRecord[];
  expenses: Expense[];
  stockMovements: StockMovement[];
}) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      data.invoices.map((i) => ({
        Invoice: i.invoiceNumber,
        Date: i.date,
        Customer: i.customerName,
        Mode: i.mode,
        Status: i.status,
        Taxable: i.subtotal,
        GST: i.gstAmount,
        Total: i.total,
      }))
    ),
    'Invoices'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      data.products.map((p) => ({
        PID: p.productCode || '',
        Name: p.name,
        'SKU (Optional)': p.sku || '',
        HSN: p.hsnCode,
        Category: p.category,
        MRP: p.mrp ?? p.price,
        'Selling Price': p.price,
        Cost: p.cost,
        Stock: p.stock,
        Unit: p.unit,
      }))
    ),
    'Inventory'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      data.stockMovements.map((m) => ({
        Date: m.createdAt,
        ProductId: m.productId,
        Type: m.operationType,
        Previous: m.previousQty,
        Change: m.changeQty,
        New: m.newQty,
        Ref: m.referenceId,
        Notes: m.notes,
      }))
    ),
    'Stock Movements'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      data.customers.map((c) => ({
        Name: c.name,
        Phone: c.phone,
        GSTIN: c.gstin,
        Spent: c.totalSpent,
        Udhaar: c.udhaarBalance,
      }))
    ),
    'Customers'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      data.payments.map((p) => ({
        Code: p.paymentCode,
        Date: p.date,
        Party: p.partyName,
        Type: p.type,
        Mode: p.mode,
        Status: p.status,
        Amount: p.amount,
      }))
    ),
    'Payments'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      data.expenses.map((e) => ({
        Date: e.date,
        Category: e.category,
        Description: e.description,
        Mode: e.mode,
        Amount: e.amount,
      }))
    ),
    'Expenses'
  );
  XLSX.writeFile(wb, `smartbill-business-report-${new Date().toISOString().slice(0, 10)}.xlsx`);
}
