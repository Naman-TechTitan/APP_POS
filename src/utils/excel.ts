import * as XLSX from 'xlsx';
import type {
  Customer,
  Expense,
  Invoice,
  PaymentRecord,
  Product,
  StockMovement,
} from '../types';
import {
  formatAddOnsString,
  getIndustryExcelSchema,
  getTemplateColumns,
  getTemplateFilename,
  normalizeAvailability,
  normalizeItemType,
  parseAddOnsString,
} from '../config/industrySchemas.ts';

export interface ParsedProductRow {
  productCode?: string;
  previewPid?: string;
  sku: string;
  barcode?: string;
  name: string;
  hsnCode: string;
  category: string;
  subCategory?: string;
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
  fabric?: string;
  designNo?: string;
  itemType?: 'Veg' | 'Non-Veg' | 'Egg' | 'Other';
  portionSize?: string;
  prepNotes?: string;
  addOns?: string;
  availability?: 'Available' | 'Unavailable';
  flavour?: string;
  weightSize?: string;
  batchNumber?: string;
  expiryDate?: string;
  variants?: string;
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
  businessType?: string | null;
  inventoryEnabled?: boolean;
}

const KNOWN_COLUMN_KEYS = new Set([
  'pid',
  'product id',
  'product_id',
  'product code',
  'product_code',
  'item id',
  'sku',
  'sku (optional)',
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
  'dish',
  'dish name',
  'menu item',
  'title',
  'hsn',
  'hsn code',
  'hsncode',
  'hsn/sac',
  'category',
  'categories',
  'cuisine',
  'sub category',
  'sub categories',
  'subcategory',
  'group',
  'department',
  'design',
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
  'wholesale price',
  'moq',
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
  'fabric',
  'material',
  'hashtags',
  'brand',
  'branch',
  // Restaurant & Cafe
  'item type',
  'food type',
  'veg/non-veg',
  'veg / non-veg',
  'dietary',
  'portion',
  'portion size',
  'portion / serving size',
  'serving size',
  'prep notes',
  'preparation notes',
  'kitchen notes',
  'add-ons',
  'addons',
  'add ons',
  'extras',
  'availability',
  'status',
  'in stock',
  // Bakery
  'flavour',
  'flavor',
  'weight',
  'weight/size',
  'weight / size',
  // Grocery
  'batch',
  'batch number',
  'batch no',
  'expiry',
  'expiry date',
  'exp date',
  // E-commerce
  'variants',
  'variant',
  'attributes',
  'qr code',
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

export function parseInventoryWorkbook(
  wb: XLSX.WorkBook,
  existingSkusOrOptions: Set<string> | ParseInventoryOptions
): { rows: ParsedProductRow[]; errors: string[] } {
  const opts: ParseInventoryOptions =
    existingSkusOrOptions instanceof Set
      ? { existingSkus: existingSkusOrOptions }
      : existingSkusOrOptions;

  const schema = getIndustryExcelSchema(opts.businessType);
  const disallowed = new Set(schema.disallowedAutoFields ?? []);
  const isRestaurant = opts.businessType === 'restaurant';
  const isBakery = opts.businessType === 'bakery';
  const isFood = isRestaurant || isBakery;

  const existingPids = opts.existingPids ?? new Map<string, string>();
  const existingPidMeta = opts.existingPidMeta ?? new Map<string, ExistingPidMeta>();
  const existingSkusSet =
    opts.existingSkus instanceof Map
      ? new Set(opts.existingSkus.keys())
      : opts.existingSkus ?? new Set<string>();
  const existingSkuToPid = opts.existingSkus instanceof Map ? opts.existingSkus : new Map<string, string>();
  let nextSeq = Math.max(1, Math.floor(opts.nextProductSeq ?? 1));

  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    return { rows: [], errors: ['Uploaded file contains no sheets.'] };
  }
  const sheet = wb.Sheets[sheetName];
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  if (raw.length === 0) {
    return { rows: [], errors: [`No ${schema.itemNounSingular.toLowerCase()} rows found in the uploaded file.`] };
  }

  const seenPidsInFile = new Set<string>();
  const seenSkusInFile = new Set<string>();
  const rows: ParsedProductRow[] = [];
  const errors: string[] = [];

  raw.forEach((r, idx) => {
    const productCode = getField(r, ['pid', 'product id', 'product_id', 'product code', 'product_code', 'item id']).toUpperCase();
    const sku = getField(r, ['sku (optional)', 'sku', 'code', 'item code', 'part no']).toUpperCase();
    const barcode = getField(r, ['barcode', 'ean', 'upc', 'gtin']);
    const name = getField(r, ['item name', 'dish name', 'menu item', 'dish', 'product name', 'product', 'name', 'title']);
    const hsnCode = getField(r, ['hsn', 'hsn code', 'hsncode', 'hsn/sac']);
    const category = getField(r, ['categories', 'category', 'cuisine', 'group', 'department']) || (isRestaurant ? 'General' : 'General');
    const subCategory = getField(r, ['sub categories', 'sub category', 'subcategory']);
    // Design No. is strictly an optional reference field — never treated as PID.
    const rawDesignNo = getField(r, ['design no.', 'design no', 'design number', 'design']);
    const description = getField(r, ['description']);
    const itemsIncluded = getField(r, ['item included in the package', 'items included']);
    const moreInfo = getField(r, ['more information']);
    const rawSize = getField(r, ['size']);
    const rawColor = getField(r, ['color', 'colour']);
    const rawFabric = getField(r, ['fabric', 'material']);
    const hashtags = getField(r, ['hashtags']);
    const rawBrand = getField(r, ['brand']);
    const branchLabel = getField(r, ['branch']);

    // Industry-specific fields
    const rawItemType = getField(r, ['item type', 'food type', 'veg/non-veg', 'veg / non-veg', 'dietary']);
    const portionSize = getField(r, ['portion / serving size', 'serving size', 'portion size', 'portion']);
    const prepNotes = getField(r, ['preparation notes', 'prep notes', 'kitchen notes']);
    const rawAddOns = getField(r, ['add-ons', 'addons', 'add ons', 'extras']);
    const rawAvailability = getField(r, ['availability', 'status', 'in stock']);
    const flavour = getField(r, ['flavour', 'flavor']);
    const weightSize = getField(r, ['weight/size', 'weight / size', 'weight']);
    const batchNumber = getField(r, ['batch number', 'batch no', 'batch']);
    const expiryDate = getField(r, ['expiry date', 'exp date', 'expiry']);
    const variants = getField(r, ['variants', 'variant']);
    const attributesCol = getField(r, ['attributes']);
    const moqText = getField(r, ['moq']);
    const wholesalePriceText = getField(r, ['wholesale price']);

    const size = disallowed.has('size') ? '' : rawSize;
    const color = disallowed.has('color') ? '' : rawColor;
    const fabric = disallowed.has('fabric') ? '' : rawFabric;
    const designNo = disallowed.has('designNo') ? '' : rawDesignNo;
    const brand = disallowed.has('brand') ? '' : rawBrand;

    const itemType = isFood && rawItemType ? normalizeItemType(rawItemType) : isRestaurant ? 'Veg' : undefined;
    const availability = isFood && rawAvailability ? normalizeAvailability(rawAvailability) : isRestaurant ? 'Available' : undefined;
    const parsedAddOns = isFood && rawAddOns ? parseAddOnsString(rawAddOns) : [];
    const normalizedAddOnsStr = parsedAddOns.length > 0 ? formatAddOnsString(parsedAddOns) : '';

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
    const defaultUnit = isRestaurant ? 'Plate' : isBakery ? 'pcs' : opts.businessType === 'wholesale' ? 'box' : 'pcs';
    const unit = getField(r, ['unit', 'uom']) || defaultUnit;

    // Preserve structured industry attributes + ALL unknown Excel columns in extraAttributes (zero data loss)
    const extraAttributes: Record<string, unknown> = {};
    if (designNo) extraAttributes.designNo = designNo;
    if (subCategory) extraAttributes.subCategory = subCategory;
    if (fabric) extraAttributes.fabric = fabric;
    if (Number.isFinite(parsedDiscount) && parsedDiscount > 0) extraAttributes.discountPrice = parsedDiscount;
    if (itemsIncluded) extraAttributes.itemsIncluded = itemsIncluded;
    if (moreInfo) extraAttributes.moreInfo = moreInfo;
    if (hashtags) extraAttributes.hashtags = hashtags;
    if (branchLabel) extraAttributes.branch = branchLabel;

    if (itemType) extraAttributes.itemType = itemType;
    if (portionSize) extraAttributes.portionSize = portionSize;
    if (prepNotes) extraAttributes.prepNotes = prepNotes;
    if (parsedAddOns.length > 0) extraAttributes.addOns = parsedAddOns;
    if (availability) extraAttributes.availability = availability;
    if (flavour) extraAttributes.flavour = flavour;
    if (weightSize) extraAttributes.weightSize = weightSize;
    if (batchNumber) extraAttributes.batchNumber = batchNumber;
    if (expiryDate) extraAttributes.expiryDate = expiryDate;
    if (variants) extraAttributes.variants = variants;
    if (attributesCol) extraAttributes.attributesText = attributesCol;
    if (moqText && Number.isFinite(parseNumericField(moqText))) {
      extraAttributes.moq = Math.max(1, Math.floor(parseNumericField(moqText)));
    }
    if (wholesalePriceText && Number.isFinite(parseNumericField(wholesalePriceText))) {
      extraAttributes.wholesalePrice = Math.max(0, parseNumericField(wholesalePriceText));
    }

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
    if (!name) error = `Row ${idx + 2}: Missing ${isFood ? 'item name' : 'product name'}`;
    else if (Number.isNaN(priceRaw) || priceRaw < 0) error = `Row ${idx + 2} (${name}): Invalid selling price`;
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
          error = `Row ${idx + 2} (${name}): PID conflict — PID "${productCode}" belongs to existing item "${meta.name}"`;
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
      subCategory: subCategory || undefined,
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
      fabric: fabric || undefined,
      designNo: designNo || undefined,
      itemType,
      portionSize: portionSize || undefined,
      prepNotes: prepNotes || undefined,
      addOns: normalizedAddOnsStr || undefined,
      availability,
      flavour: flavour || undefined,
      weightSize: weightSize || undefined,
      batchNumber: batchNumber || undefined,
      expiryDate: expiryDate || undefined,
      variants: variants || undefined,
      extraAttributes: Object.keys(extraAttributes).length > 0 ? extraAttributes : undefined,
      error,
      duplicate,
      matchBy,
      pidConflict,
    });
  });

  return { rows, errors };
}

export async function parseInventoryFile(
  file: File,
  existingSkusOrOptions: Set<string> | ParseInventoryOptions
): Promise<{ rows: ParsedProductRow[]; errors: string[] }> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  return parseInventoryWorkbook(wb, existingSkusOrOptions);
}

export function buildInventoryTemplateWorkbook(options?: {
  businessType?: string | null;
  inventoryEnabled?: boolean;
}): { wb: XLSX.WorkBook; filename: string; sheetName: string; headers: string[] } {
  const businessType = options?.businessType ?? 'general_retail';
  const inventoryEnabled = options?.inventoryEnabled === true;
  const schema = getIndustryExcelSchema(businessType);
  const columns = getTemplateColumns(businessType, inventoryEnabled);
  const headers = columns.map((c) => c.header);

  const sampleRows = schema.sampleRows.map((baseRow, idx) => {
    const out: Record<string, string | number> = {};
    for (const col of columns) {
      if (Object.prototype.hasOwnProperty.call(baseRow, col.header)) {
        out[col.header] = baseRow[col.header];
      } else if (col.key === 'stock') {
        out[col.header] = 20 + idx * 5;
      } else if (col.key === 'unit') {
        out[col.header] =
          businessType === 'restaurant' ? 'Plate' : businessType === 'wholesale' ? 'box' : 'pcs';
      } else if (col.key === 'cost') {
        const priceVal = Number(baseRow['Selling Price'] ?? baseRow.Price ?? 100);
        out[col.header] = Math.round(priceVal * 0.6);
      } else {
        out[col.header] = col.sample;
      }
    }
    return out;
  });

  const ws = XLSX.utils.json_to_sheet(sampleRows, { header: headers });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, schema.sheetName);
  const filename = getTemplateFilename(businessType, inventoryEnabled);
  return { wb, filename, sheetName: schema.sheetName, headers };
}

export function downloadInventoryTemplate(options?: {
  businessType?: string | null;
  inventoryEnabled?: boolean;
}) {
  const { wb, filename } = buildInventoryTemplateWorkbook(options);
  XLSX.writeFile(wb, filename);
}

export function buildInventoryExportWorkbook(
  products: Product[],
  options?: { businessType?: string | null; inventoryEnabled?: boolean }
): { wb: XLSX.WorkBook; filename: string; headers: string[] } {
  const businessType = options?.businessType ?? 'general_retail';
  const inventoryEnabled = options?.inventoryEnabled === true;
  const schema = getIndustryExcelSchema(businessType);
  const columns = getTemplateColumns(businessType, inventoryEnabled);

  const hasPidCol = columns.some((c) => c.key === 'productCode');
  const exportCols = [
    ...(hasPidCol ? [] : [{ key: 'productCode', header: 'PID' }]),
    ...columns.map((c) => ({ key: c.key, header: c.header })),
    ...(inventoryEnabled ? [{ key: 'stockValue', header: 'Stock Value' }] : []),
    { key: 'qrCode', header: 'QR Code' },
  ];

  const mappedRows = products.map((p) => {
    const attrs = (p.attributesJson ?? {}) as Record<string, unknown>;
    const row: Record<string, string | number> = {};
    for (const col of exportCols) {
      switch (col.key) {
        case 'productCode':
          row[col.header] = p.productCode || '';
          break;
        case 'sku':
          row[col.header] = p.sku || '';
          break;
        case 'name':
          row[col.header] = p.name;
          break;
        case 'category':
          row[col.header] = p.category || '';
          break;
        case 'subCategory':
          row[col.header] = String(attrs.subCategory ?? '');
          break;
        case 'price':
          row[col.header] = p.price;
          break;
        case 'mrp':
          row[col.header] = p.mrp ?? p.price;
          break;
        case 'description':
          row[col.header] = p.description || '';
          break;
        case 'itemType':
          row[col.header] = String(attrs.itemType ?? (businessType === 'restaurant' ? 'Veg' : ''));
          break;
        case 'portionSize':
          row[col.header] = String(attrs.portionSize ?? '');
          break;
        case 'prepNotes':
          row[col.header] = String(attrs.prepNotes ?? '');
          break;
        case 'addOns':
          row[col.header] = formatAddOnsString(attrs.addOns);
          break;
        case 'availability':
          row[col.header] = String(attrs.availability ?? 'Available');
          break;
        case 'flavour':
          row[col.header] = String(attrs.flavour ?? '');
          break;
        case 'weightSize':
          row[col.header] = String(attrs.weightSize ?? '');
          break;
        case 'designNo':
          row[col.header] = String(attrs.designNo ?? '');
          break;
        case 'size':
          row[col.header] = p.size || '';
          break;
        case 'color':
          row[col.header] = p.color || '';
          break;
        case 'fabric':
          row[col.header] = String(attrs.fabric ?? (p as unknown as { fabric?: string }).fabric ?? '');
          break;
        case 'batchNumber':
          row[col.header] = String(attrs.batchNumber ?? '');
          break;
        case 'expiryDate':
          row[col.header] = String(attrs.expiryDate ?? '');
          break;
        case 'variants':
          row[col.header] = String(attrs.variants ?? '');
          break;
        case 'attributes':
          row[col.header] = String(attrs.attributesText ?? '');
          break;
        case 'moq':
          row[col.header] = attrs.moq !== undefined ? Number(attrs.moq) : '';
          break;
        case 'wholesalePrice':
          row[col.header] = attrs.wholesalePrice !== undefined ? Number(attrs.wholesalePrice) : '';
          break;
        case 'stock':
          row[col.header] = p.stock;
          break;
        case 'unit':
          row[col.header] = p.unit;
          break;
        case 'cost':
          row[col.header] = p.cost;
          break;
        case 'reorderLevel':
          row[col.header] = p.reorderLevel;
          break;
        case 'gstRate':
          row[col.header] = p.gstRate;
          break;
        case 'branch':
          row[col.header] = String(attrs.branch ?? '');
          break;
        case 'stockValue':
          row[col.header] = p.stock * p.cost;
          break;
        case 'qrCode':
          row[col.header] = p.qr?.qrCodeValue || '';
          break;
        default:
          row[col.header] = '';
      }
    }
    return row;
  });

  const headers = exportCols.map((c) => c.header);
  const ws = XLSX.utils.json_to_sheet(mappedRows, { header: headers });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, schema.sheetName);
  const filename = `${schema.exportPrefix}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  return { wb, filename, headers };
}

export function exportInventoryExcel(
  products: Product[],
  options?: { businessType?: string | null; inventoryEnabled?: boolean }
) {
  const { wb, filename } = buildInventoryExportWorkbook(products, options);
  XLSX.writeFile(wb, filename);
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
