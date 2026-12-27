// Read-only inspector and metadata-based classifier for legacy SmartBill browser storage.
// Never modifies or deletes browser data during scan/preview.

export type MigrationEntityType =
  | 'settings'
  | 'suppliers'
  | 'products'
  | 'customers'
  | 'invoices'
  | 'invoiceItems'
  | 'payments'
  | 'purchases'
  | 'expenses';

export type RecordClassification = 'eligible' | 'demo_excluded' | 'needs_review';

export interface ClassifiedRecord<T = Record<string, unknown>> {
  sourceKey: string;
  sourceStorage: string; // e.g. localStorage:smartbill_business_os_v1 | indexedDB:mydb/products
  sourceId: string;
  entityType: MigrationEntityType;
  label: string;
  subtitle: string;
  classification: RecordClassification;
  reason: string;
  data: T;
  relatedIds?: {
    customerId?: string;
    supplierId?: string;
    invoiceId?: string;
    productId?: string;
  };
  linkedMediaUrl?: string;
  createdAt?: string;
}

export interface StorageSourceInfo {
  storageType: 'localStorage' | 'indexedDB';
  name: string;
  recordCount: number;
  status: 'detected' | 'empty' | 'ignored_runtime' | 'unsupported';
  note?: string;
}

export interface BrowserScanResult {
  scannedAt: string;
  sources: StorageSourceInfo[];
  legacyKeys: string[];
  indexedDbSupported: boolean;
  offlineQueueCount: number;
  productMediaCount: number;
  records: Record<MigrationEntityType, ClassifiedRecord[]>;
  totals: {
    detected: number;
    eligible: number;
    demoExcluded: number;
    needsReview: number;
    invoiceTotalSum: number;
    paymentTotalSum: number;
    inventoryQtySum: number;
  };
  rawBackup: Record<string, unknown>;
}

export const LEGACY_PRIMARY_KEY = 'smartbill_business_os_v1';
export const PRODUCT_MEDIA_KEY = 'smartbill_product_media_v1';
export const POS_SHORTCUTS_KEY = 'smartbill_pos_shortcuts_v1';
const OFFLINE_QUEUE_KEY = 'smartbill_offline_queue_v1';
const DEVICE_KEY = 'smartbill_device_key_v1';
const SIDEBAR_KEY = 'smartbill_sidebar_collapsed';

const IGNORED_RUNTIME_KEYS = new Set([OFFLINE_QUEUE_KEY, DEVICE_KEY, SIDEBAR_KEY]);

// Stable non-crypto FNV-1a hex hash for deterministic idempotency keys when no ID exists
function stableHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Classifies a record strictly from explicit provenance metadata and demo flags.
 * NEVER classifies as demo based solely on record names, SKUs, or amounts.
 * Uncertain records without explicit metadata are preserved as 'needs_review'.
 */
function classifyByMetadata(
  rec: Record<string, unknown>,
  containerMeta?: {
    hasExplicitDemoContainer?: boolean;
    hasExplicitUserContainer?: boolean;
    containerSource?: string;
  }
): { classification: RecordClassification; reason: string } {
  // 1. Explicit per-record demo/seed/sample flags
  const explicitDemoBool =
    rec.isDemo === true ||
    rec.demo === true ||
    rec.isSeed === true ||
    rec.isSeeded === true ||
    rec.isSample === true ||
    rec.isPlaceholder === true ||
    rec.__demo === true ||
    rec.__seed === true;

  if (explicitDemoBool) {
    return {
      classification: 'demo_excluded',
      reason: 'Marked with explicit demo/sample/seed metadata flag.',
    };
  }

  const metaSource = str(
    rec.source ?? rec.dataSource ?? rec.origin ?? rec.recordSource ?? rec._source ?? containerMeta?.containerSource
  ).toLowerCase();

  if (['demo', 'seed', 'seeded', 'sample', 'placeholder', 'mock', 'fixture', 'template'].includes(metaSource)) {
    return {
      classification: 'demo_excluded',
      reason: `Source metadata indicates "${metaSource}" record.`,
    };
  }

  // 2. Explicit user-created / genuine metadata flags
  const explicitUserBool =
    rec.isDemo === false ||
    rec.demo === false ||
    rec.isSeed === false ||
    rec.isSample === false ||
    rec.userCreated === true ||
    rec.isCustom === true ||
    rec.createdBy === 'user';

  if (explicitUserBool) {
    return {
      classification: 'eligible',
      reason: 'Verified non-demo/user-created metadata flag present.',
    };
  }

  if (
    ['user', 'manual', 'pos', 'import', 'csv', 'excel', 'api', 'billing', 'live', 'production'].includes(metaSource)
  ) {
    return {
      classification: 'eligible',
      reason: `Source metadata indicates genuine "${metaSource}" record.`,
    };
  }

  if (containerMeta?.hasExplicitDemoContainer) {
    return {
      classification: 'demo_excluded',
      reason: 'Stored inside a container flagged as demo/seed data.',
    };
  }

  if (containerMeta?.hasExplicitUserContainer) {
    return {
      classification: 'eligible',
      reason: 'Stored inside a user-created workspace snapshot.',
    };
  }

  // 3. Ambiguous / legacy snapshot lacking provenance metadata -> NEVER auto-drop!
  return {
    classification: 'needs_review',
    reason: 'Legacy record has no explicit demo/user provenance metadata. Please review before importing.',
  };
}

function makeSourceKey(
  sourceStorage: string,
  entityType: MigrationEntityType,
  rawId: string,
  fingerprintPayload: string
): string {
  if (rawId) {
    return `${sourceStorage}:${entityType}:id:${rawId}`.slice(0, 180);
  }
  return `${sourceStorage}:${entityType}:fp:${stableHash(fingerprintPayload)}`.slice(0, 180);
}

function isSafeImageUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(url);
}

function readProductMediaMap(): Record<string, { imageUrl?: string }> {
  try {
    const raw = localStorage.getItem(PRODUCT_MEDIA_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return asObj(parsed) as Record<string, { imageUrl?: string }> ?? {};
  } catch {
    return {};
  }
}

function extractRecordsFromObject(
  sourceStorage: string,
  root: Record<string, unknown>,
  mediaMap: Record<string, { imageUrl?: string }>,
  out: Record<MigrationEntityType, ClassifiedRecord[]>,
  seenKeys: Set<string>
): number {
  let count = 0;

  const rootMeta = {
    hasExplicitDemoContainer:
      root.isDemo === true ||
      root.demo === true ||
      root.isSeed === true ||
      ['demo', 'seed', 'sample'].includes(str(root.dataSource ?? root.source ?? root.origin).toLowerCase()),
    hasExplicitUserContainer:
      root.isDemo === false ||
      root.demo === false ||
      root.userCreated === true ||
      ['user', 'manual', 'pos', 'live'].includes(str(root.dataSource ?? root.source ?? root.origin).toLowerCase()),
    containerSource: str(root.dataSource ?? root.source ?? root.origin),
  };

  const pushUnique = (rec: ClassifiedRecord) => {
    if (seenKeys.has(rec.sourceKey)) return;
    seenKeys.add(rec.sourceKey);
    out[rec.entityType].push(rec);
    count += 1;
  };

  // Settings (single object or businessSettings)
  const settingsObj = asObj(root.settings) ?? asObj(root.businessSettings);
  if (settingsObj) {
    const businessName = str(settingsObj.businessName ?? settingsObj.name);
    const hasUsefulFields = Boolean(
      businessName ||
        str(settingsObj.gstin) ||
        str(settingsObj.phone) ||
        str(settingsObj.address) ||
        str(settingsObj.upiId) ||
        str(settingsObj.invoicePrefix)
    );
    if (hasUsefulFields) {
      const cls = classifyByMetadata(settingsObj, rootMeta);
      // Settings without demo flag are generally safer to review so we never overwrite newer PG settings
      const classification: RecordClassification =
        cls.classification === 'demo_excluded' ? 'demo_excluded' : cls.classification;
      pushUnique({
        sourceKey: makeSourceKey(sourceStorage, 'settings', str(settingsObj.id), JSON.stringify(settingsObj)),
        sourceStorage,
        sourceId: str(settingsObj.id || 'settings'),
        entityType: 'settings',
        label: businessName || 'Business Settings',
        subtitle: [str(settingsObj.gstin), str(settingsObj.upiId), str(settingsObj.invoicePrefix)]
          .filter(Boolean)
          .join(' · ') || 'Invoice & store preferences',
        classification,
        reason: cls.reason,
        data: settingsObj,
        createdAt: str(settingsObj.updatedAt ?? settingsObj.createdAt) || undefined,
      });
    }
  }

  // Products
  const productArrays = [root.products, root.items, root.catalog].filter(Array.isArray) as unknown[][];
  for (const arr of productArrays) {
    for (const raw of arr) {
      const p = asObj(raw);
      if (!p) continue;
      const name = str(p.name ?? p.productName ?? p.title);
      const sku = str(p.sku ?? p.SKU ?? p.code).toUpperCase();
      if (!name && !sku) continue;
      const rawId = str(p.id ?? p.productId ?? p.pid ?? p.productCode);
      const cls = classifyByMetadata(p, rootMeta);
      const mediaEntry = (rawId && mediaMap[rawId]) || (sku && mediaMap[sku]) || undefined;
      const linkedMediaUrl = isSafeImageUrl(mediaEntry?.imageUrl) ? mediaEntry!.imageUrl : undefined;
      const sourceKey = makeSourceKey(sourceStorage, 'products', rawId, `${sku}|${name}|${num(p.price)}`);
      pushUnique({
        sourceKey,
        sourceStorage,
        sourceId: rawId || sku,
        entityType: 'products',
        label: name || sku,
        subtitle: `SKU: ${sku || 'N/A'} · ₹${num(p.price).toLocaleString('en-IN')} · Stock: ${num(p.stock ?? p.quantity ?? p.qty)}`,
        classification: cls.classification,
        reason: cls.reason,
        data: {
          ...p,
          imageUrl: isSafeImageUrl(str(p.imageUrl)) ? str(p.imageUrl) : linkedMediaUrl || '',
        },
        linkedMediaUrl,
        createdAt: str(p.createdAt ?? p.updatedAt) || undefined,
      });
    }
  }

  // Customers
  if (Array.isArray(root.customers)) {
    for (const raw of root.customers) {
      const c = asObj(raw);
      if (!c) continue;
      const name = str(c.name ?? c.customerName);
      if (!name) continue;
      const rawId = str(c.id ?? c.customerId);
      const cls = classifyByMetadata(c, rootMeta);
      const phone = str(c.phone ?? c.mobile);
      pushUnique({
        sourceKey: makeSourceKey(sourceStorage, 'customers', rawId, `${name}|${phone}|${str(c.email)}`),
        sourceStorage,
        sourceId: rawId,
        entityType: 'customers',
        label: name,
        subtitle: [phone || 'No phone', str(c.city), num(c.udhaarBalance) > 0 ? `Due ₹${num(c.udhaarBalance)}` : '']
          .filter(Boolean)
          .join(' · '),
        classification: cls.classification,
        reason: cls.reason,
        data: c,
        createdAt: str(c.createdAt ?? c.lastVisit) || undefined,
      });
    }
  }

  // Suppliers
  if (Array.isArray(root.suppliers)) {
    for (const raw of root.suppliers) {
      const s = asObj(raw);
      if (!s) continue;
      const name = str(s.name ?? s.supplierName);
      if (!name) continue;
      const rawId = str(s.id ?? s.supplierId);
      const cls = classifyByMetadata(s, rootMeta);
      pushUnique({
        sourceKey: makeSourceKey(sourceStorage, 'suppliers', rawId, `${name}|${str(s.gstin)}|${str(s.phone)}`),
        sourceStorage,
        sourceId: rawId,
        entityType: 'suppliers',
        label: name,
        subtitle: [str(s.phone), str(s.gstin), str(s.category)].filter(Boolean).join(' · ') || 'Supplier record',
        classification: cls.classification,
        reason: cls.reason,
        data: s,
        createdAt: str(s.createdAt) || undefined,
      });
    }
  }

  // Invoices (plus embedded items)
  const invoiceArrays = [root.invoices, root.bills, root.sales].filter(Array.isArray) as unknown[][];
  for (const arr of invoiceArrays) {
    for (const raw of arr) {
      const inv = asObj(raw);
      if (!inv) continue;
      const invNo = str(inv.invoiceNumber ?? inv.number ?? inv.billNo ?? inv.id);
      const total = num(inv.total ?? inv.grandTotal ?? inv.amount);
      if (!invNo && total <= 0) continue;
      const rawId = str(inv.id ?? inv.invoiceId ?? invNo);
      const cls = classifyByMetadata(inv, rootMeta);
      const customerId = str(inv.customerId);
      const embeddedItems = Array.isArray(inv.items)
        ? inv.items
        : Array.isArray(inv.lineItems)
          ? inv.lineItems
          : [];
      pushUnique({
        sourceKey: makeSourceKey(
          sourceStorage,
          'invoices',
          rawId,
          `${invNo}|${str(inv.date)}|${total}|${str(inv.customerName)}`
        ),
        sourceStorage,
        sourceId: rawId,
        entityType: 'invoices',
        label: invNo || 'Legacy Invoice',
        subtitle: `${str(inv.customerName) || 'Walk-in'} · ₹${total.toLocaleString('en-IN')} · ${str(inv.date) || 'No date'} · ${str(inv.status) || 'Paid'} (${embeddedItems.length} item${embeddedItems.length === 1 ? '' : 's'})`,
        classification: cls.classification,
        reason: cls.reason,
        data: inv,
        relatedIds: customerId ? { customerId } : undefined,
        createdAt: str(inv.createdAt ?? inv.date) || undefined,
      });
    }
  }

  // Standalone invoice items (if stored separately)
  if (Array.isArray(root.invoiceItems)) {
    for (const raw of root.invoiceItems) {
      const it = asObj(raw);
      if (!it) continue;
      const rawId = str(it.id);
      const cls = classifyByMetadata(it, rootMeta);
      pushUnique({
        sourceKey: makeSourceKey(
          sourceStorage,
          'invoiceItems',
          rawId,
          `${str(it.invoiceId)}|${str(it.sku)}|${str(it.name)}|${num(it.qty)}|${num(it.price)}`
        ),
        sourceStorage,
        sourceId: rawId,
        entityType: 'invoiceItems',
        label: str(it.name) || str(it.sku) || 'Line Item',
        subtitle: `Invoice ${str(it.invoiceId) || 'N/A'} · Qty ${num(it.qty)} × ₹${num(it.price)}`,
        classification: cls.classification,
        reason: cls.reason,
        data: it,
        relatedIds: {
          invoiceId: str(it.invoiceId) || undefined,
          productId: str(it.productId) || undefined,
        },
      });
    }
  }

  // Payments
  if (Array.isArray(root.payments)) {
    for (const raw of root.payments) {
      const pay = asObj(raw);
      if (!pay) continue;
      const amount = num(pay.amount);
      if (amount <= 0) continue;
      const rawId = str(pay.id ?? pay.paymentCode);
      const cls = classifyByMetadata(pay, rootMeta);
      pushUnique({
        sourceKey: makeSourceKey(
          sourceStorage,
          'payments',
          rawId,
          `${str(pay.paymentCode)}|${str(pay.date)}|${str(pay.partyName)}|${amount}|${str(pay.reference)}`
        ),
        sourceStorage,
        sourceId: rawId,
        entityType: 'payments',
        label: str(pay.paymentCode) || str(pay.partyName) || 'Payment',
        subtitle: `₹${amount.toLocaleString('en-IN')} · ${str(pay.mode) || 'Cash'} · ${str(pay.type) || 'Inflow'} · ${str(pay.date) || 'No date'}`,
        classification: cls.classification,
        reason: cls.reason,
        data: pay,
        relatedIds: {
          invoiceId: str(pay.invoiceId) || undefined,
          customerId: str(pay.customerId) || undefined,
          supplierId: str(pay.supplierId) || undefined,
        },
        createdAt: str(pay.createdAt ?? pay.date) || undefined,
      });
    }
  }

  // Purchases
  if (Array.isArray(root.purchases)) {
    for (const raw of root.purchases) {
      const po = asObj(raw);
      if (!po) continue;
      const amount = num(po.amount ?? po.total);
      const poNumber = str(po.poNumber ?? po.number ?? po.id);
      if (!poNumber && amount <= 0) continue;
      const rawId = str(po.id ?? poNumber);
      const cls = classifyByMetadata(po, rootMeta);
      pushUnique({
        sourceKey: makeSourceKey(
          sourceStorage,
          'purchases',
          rawId,
          `${poNumber}|${str(po.supplierName)}|${str(po.date)}|${amount}`
        ),
        sourceStorage,
        sourceId: rawId,
        entityType: 'purchases',
        label: poNumber || 'Purchase Order',
        subtitle: `${str(po.supplierName) || 'Supplier'} · ₹${amount.toLocaleString('en-IN')} · ${str(po.date) || 'No date'}`,
        classification: cls.classification,
        reason: cls.reason,
        data: po,
        relatedIds: str(po.supplierId) ? { supplierId: str(po.supplierId) } : undefined,
        createdAt: str(po.createdAt ?? po.date) || undefined,
      });
    }
  }

  // Expenses
  if (Array.isArray(root.expenses)) {
    for (const raw of root.expenses) {
      const ex = asObj(raw);
      if (!ex) continue;
      const desc = str(ex.description ?? ex.title ?? ex.note);
      const amount = num(ex.amount);
      if (!desc && amount <= 0) continue;
      const rawId = str(ex.id);
      const cls = classifyByMetadata(ex, rootMeta);
      pushUnique({
        sourceKey: makeSourceKey(
          sourceStorage,
          'expenses',
          rawId,
          `${str(ex.date)}|${str(ex.category)}|${desc}|${amount}`
        ),
        sourceStorage,
        sourceId: rawId,
        entityType: 'expenses',
        label: desc || str(ex.category) || 'Expense',
        subtitle: `₹${amount.toLocaleString('en-IN')} · ${str(ex.category) || 'General'} · ${str(ex.date) || 'No date'}`,
        classification: cls.classification,
        reason: cls.reason,
        data: ex,
        createdAt: str(ex.createdAt ?? ex.date) || undefined,
      });
    }
  }

  return count;
}

function readIndexedDbStoreReadOnly(
  dbName: string,
  storeName: string
): Promise<unknown[]> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName);
      req.onerror = () => resolve([]);
      req.onupgradeneeded = () => {
        // Do not create or mutate any DB during read-only inspection
        req.transaction?.abort();
        resolve([]);
      };
      req.onsuccess = () => {
        const database = req.result;
        try {
          if (!database.objectStoreNames.contains(storeName)) {
            database.close();
            resolve([]);
            return;
          }
          const tx = database.transaction(storeName, 'readonly');
          const store = tx.objectStore(storeName);
          const getAll = store.getAll();
          getAll.onsuccess = () => {
            const rows = Array.isArray(getAll.result) ? getAll.result : [];
            database.close();
            resolve(rows);
          };
          getAll.onerror = () => {
            database.close();
            resolve([]);
          };
        } catch {
          database.close();
          resolve([]);
        }
      };
    } catch {
      resolve([]);
    }
  });
}

function getIndexedDbStoreNames(dbName: string): Promise<string[]> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName);
      req.onerror = () => resolve([]);
      req.onupgradeneeded = () => {
        req.transaction?.abort();
        resolve([]);
      };
      req.onsuccess = () => {
        const database = req.result;
        const names = Array.from(database.objectStoreNames);
        database.close();
        resolve(names);
      };
    } catch {
      resolve([]);
    }
  });
}

function emptyRecords(): Record<MigrationEntityType, ClassifiedRecord[]> {
  return {
    settings: [],
    suppliers: [],
    products: [],
    customers: [],
    invoices: [],
    invoiceItems: [],
    payments: [],
    purchases: [],
    expenses: [],
  };
}

function isLikelySmartBillKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (
    lower.includes('smartbill') ||
    lower.includes('smart_bill') ||
    lower.includes('pos_data') ||
    lower.includes('billing_data')
  );
}

function isFirebaseOrAuthKey(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('firebase:') || lower.includes('firebaseauth') || lower.startsWith('sb_token');
}

export function hasPendingLegacyLocalStorageKey(): boolean {
  try {
    if (localStorage.getItem(LEGACY_PRIMARY_KEY)) return true;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || IGNORED_RUNTIME_KEYS.has(key) || key === PRODUCT_MEDIA_KEY || key === POS_SHORTCUTS_KEY) continue;
      if (isFirebaseOrAuthKey(key)) continue;
      if (isLikelySmartBillKey(key)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function inspectBrowserStorage(): Promise<BrowserScanResult> {
  const records = emptyRecords();
  const seenKeys = new Set<string>();
  const sources: StorageSourceInfo[] = [];
  const legacyKeys: string[] = [];
  const rawBackup: Record<string, unknown> = {};
  const mediaMap = readProductMediaMap();
  const productMediaCount = Object.keys(mediaMap).length;

  let offlineQueueCount = 0;
  try {
    const qRaw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (qRaw) {
      const qParsed = JSON.parse(qRaw);
      offlineQueueCount = Array.isArray(qParsed) ? qParsed.length : 0;
      sources.push({
        storageType: 'localStorage',
        name: OFFLINE_QUEUE_KEY,
        recordCount: offlineQueueCount,
        status: 'ignored_runtime',
        note: 'Active offline POS sync queue (preserved automatically; synced via live POS queue).',
      });
    }
  } catch {
    // Ignore parse error
  }

  // 1. Scan localStorage keys (read-only)
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (IGNORED_RUNTIME_KEYS.has(key) || isFirebaseOrAuthKey(key)) continue;

      if (key === PRODUCT_MEDIA_KEY) {
        sources.push({
          storageType: 'localStorage',
          name: key,
          recordCount: productMediaCount,
          status: productMediaCount > 0 ? 'detected' : 'empty',
          note: 'Product thumbnail URLs linked to matching migrated products.',
        });
        rawBackup[`localStorage:${key}`] = mediaMap;
        continue;
      }

      if (key === POS_SHORTCUTS_KEY) {
        const rawShortcuts = localStorage.getItem(POS_SHORTCUTS_KEY);
        if (rawShortcuts) {
          sources.push({
            storageType: 'localStorage',
            name: key,
            recordCount: 1,
            status: 'ignored_runtime',
            note: 'Keyboard shortcut preference (synced separately via Settings).',
          });
        }
        continue;
      }

      if (!isLikelySmartBillKey(key)) continue;

      const raw = localStorage.getItem(key);
      if (!raw) continue;

      try {
        const parsed = JSON.parse(raw);
        const obj = asObj(parsed);
        if (obj) {
          const found = extractRecordsFromObject(`localStorage:${key}`, obj, mediaMap, records, seenKeys);
          if (found > 0) {
            legacyKeys.push(key);
            rawBackup[`localStorage:${key}`] = parsed;
            sources.push({
              storageType: 'localStorage',
              name: key,
              recordCount: found,
              status: 'detected',
            });
          } else {
            sources.push({
              storageType: 'localStorage',
              name: key,
              recordCount: 0,
              status: 'empty',
              note: 'No business records matched known structures.',
            });
          }
        }
      } catch {
        sources.push({
          storageType: 'localStorage',
          name: key,
          recordCount: 0,
          status: 'empty',
          note: 'Could not parse JSON value safely; left untouched.',
        });
      }
    }
  } catch {
    // localStorage unavailable
  }

  // 2. Dynamically inspect IndexedDB databases (read-only) if supported
  let indexedDbSupported = false;
  if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
    indexedDbSupported = true;
    try {
      const dbList = await indexedDB.databases();
      for (const dbInfo of dbList) {
        const dbName = dbInfo?.name;
        if (!dbName) continue;
        const lower = dbName.toLowerCase();
        // Skip Firebase internal IndexedDB stores (auth/firestore caches)
        if (lower.startsWith('firebase') || lower.includes('firebase-') || lower.startsWith('firestore/')) {
          continue;
        }
        if (!lower.includes('smartbill') && !lower.includes('billing') && !lower.includes('pos')) {
          continue;
        }

        const storeNames = await getIndexedDbStoreNames(dbName);
        let dbCount = 0;
        const dbBackup: Record<string, unknown[]> = {};
        const synthesizedRoot: Record<string, unknown[]> = {};

        for (const storeName of storeNames) {
          const rows = await readIndexedDbStoreReadOnly(dbName, storeName);
          if (rows.length === 0) continue;
          dbBackup[storeName] = rows;
          const sLower = storeName.toLowerCase();
          if (sLower.includes('product') || sLower.includes('catalog')) synthesizedRoot.products = rows;
          else if (sLower.includes('customer')) synthesizedRoot.customers = rows;
          else if (sLower.includes('supplier') || sLower.includes('vendor')) synthesizedRoot.suppliers = rows;
          else if (sLower.includes('invoice') && sLower.includes('item')) synthesizedRoot.invoiceItems = rows;
          else if (sLower.includes('invoice') || sLower.includes('bill') || sLower.includes('sale'))
            synthesizedRoot.invoices = rows;
          else if (sLower.includes('payment')) synthesizedRoot.payments = rows;
          else if (sLower.includes('purchase')) synthesizedRoot.purchases = rows;
          else if (sLower.includes('expense')) synthesizedRoot.expenses = rows;
        }

        if (Object.keys(synthesizedRoot).length > 0) {
          dbCount = extractRecordsFromObject(
            `indexedDB:${dbName}`,
            synthesizedRoot,
            mediaMap,
            records,
            seenKeys
          );
          if (dbCount > 0) {
            rawBackup[`indexedDB:${dbName}`] = dbBackup;
          }
        }
        sources.push({
          storageType: 'indexedDB',
          name: dbName,
          recordCount: dbCount,
          status: dbCount > 0 ? 'detected' : 'empty',
          note: storeNames.length ? `Stores: ${storeNames.join(', ')}` : 'No object stores',
        });
      }
    } catch {
      sources.push({
        storageType: 'indexedDB',
        name: 'IndexedDB',
        recordCount: 0,
        status: 'unsupported',
        note: 'Browser blocked IndexedDB database enumeration.',
      });
    }
  } else {
    sources.push({
      storageType: 'indexedDB',
      name: 'IndexedDB',
      recordCount: 0,
      status: 'unsupported',
      note: 'IndexedDB enumeration is not supported in this browser.',
    });
  }

  // Compute summary totals
  let detected = 0;
  let eligible = 0;
  let demoExcluded = 0;
  let needsReview = 0;
  let invoiceTotalSum = 0;
  let paymentTotalSum = 0;
  let inventoryQtySum = 0;

  (Object.keys(records) as MigrationEntityType[]).forEach((k) => {
    for (const r of records[k]) {
      detected += 1;
      if (r.classification === 'eligible') eligible += 1;
      else if (r.classification === 'demo_excluded') demoExcluded += 1;
      else needsReview += 1;

      if (k === 'invoices') {
        invoiceTotalSum += num(r.data.total ?? r.data.grandTotal ?? r.data.amount);
      } else if (k === 'payments') {
        paymentTotalSum += num(r.data.amount);
      } else if (k === 'products') {
        inventoryQtySum += Math.max(0, Math.floor(num(r.data.stock ?? r.data.quantity ?? r.data.qty)));
      }
    }
  });

  return {
    scannedAt: new Date().toISOString(),
    sources,
    legacyKeys,
    indexedDbSupported,
    offlineQueueCount,
    productMediaCount,
    records,
    totals: {
      detected,
      eligible,
      demoExcluded,
      needsReview,
      invoiceTotalSum: Number(invoiceTotalSum.toFixed(2)),
      paymentTotalSum: Number(paymentTotalSum.toFixed(2)),
      inventoryQtySum,
    },
    rawBackup,
  };
}

export function downloadJsonBackup(scan: BrowserScanResult): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'SmartBill Business OS',
    version: 'migration-backup-v2',
    summary: scan.totals,
    sources: scan.sources,
    data: scan.rawBackup,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smartbill-browser-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
