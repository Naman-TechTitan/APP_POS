import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  History,
  Keyboard,
  LayoutGrid,
  List,
  Loader2,
  Minus,
  Phone,
  Plus,
  QrCode,
  Search,
  ShoppingCart,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  Customer,
  InvoiceItem,
  isValidOrderType,
  OrderType,
  PaymentMode,
  PosShortcutConfig,
  Product,
  SplitPaymentPart,
  TaxType,
} from '../types';
import { formatINR } from '../utils/format';
import { getAllProductMedia } from '../utils/productMedia';
import { LastScannedItem, QRScannerModal } from './QRScannerModal';
import { EmptyState, ProductThumbnail } from './ui/Primitives';
import { getBusinessTypeDefinition } from '../config/businessConfig';
import {
  isFoodServiceType,
  isRestaurantType,
  normalizeAvailability,
  normalizeItemType,
  parseAddOnsString,
  type ParsedAddOnOption,
} from '../config/industrySchemas';

const DEFAULT_SHORTCUTS: PosShortcutConfig = {
  focusSearch: 'F2',
  openScanner: 'F3',
  focusCustomerName: 'F4',
  focusCustomerPhone: 'F5',
  openPayment: 'F8',
  generateBill: 'Ctrl+Enter',
  closeModal: 'Escape',
};

const SHORTCUT_LABELS: Array<{ key: keyof PosShortcutConfig; label: string }> = [
  { key: 'focusSearch', label: 'Focus Product Search' },
  { key: 'openScanner', label: 'Open QR / Barcode Scanner' },
  { key: 'focusCustomerName', label: 'Focus Customer Name' },
  { key: 'focusCustomerPhone', label: 'Focus Customer Phone' },
  { key: 'openPayment', label: 'Focus Payment Options' },
  { key: 'generateBill', label: 'Generate Bill' },
  { key: 'closeModal', label: 'Close Modal' },
];

const PRIMARY_PAYMENT_MODES: Array<{ value: PaymentMode; label: string }> = [
  { value: 'Cash', label: 'Cash' },
  { value: 'UPI', label: 'UPI' },
  { value: 'Card', label: 'Card' },
  { value: 'Credit', label: 'Credit' },
];

const EXTRA_PAYMENT_MODES: Array<{ value: PaymentMode; label: string }> = [
  { value: 'Online', label: 'Online' },
  { value: 'Split Payment', label: 'Split' },
];

const LOCAL_SHORTCUT_KEY = 'smartbill_pos_shortcuts_v1';
const LOCAL_POS_DRAFT_KEY = 'smartbill_pos_draft_v1';

interface RecentCustomerInvoice {
  id: number;
  invoiceNumber: string;
  date: string;
  time: string;
  mode: string;
  status: string;
  total: number;
}

interface CustomerSuggestion extends Customer {
  address?: string;
  lastInvoice?: { invoiceNumber: string; date: string; total: number; status: string } | null;
}

interface POSViewProps {
  products: Product[];
  customers: Customer[];
  activeBranchId?: number;
  isOnline: boolean;
  allowOversell?: boolean;
  inventoryEnabled?: boolean;
  businessType?: string;
  posShortcuts?: PosShortcutConfig;
  userRole?: string;
  autoOpenScanner?: boolean;
  onAutoScannerHandled?: () => void;
  onCustomerCreated?: () => void;
  onShortcutsSaved?: (next: PosShortcutConfig) => void;
  onCreateBill: (payload: {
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
    items: InvoiceItem[];
    estimatedTotal: number;
  }) => Promise<void>;
}

interface CatalogVariantLite {
  id: number;
  sku: string;
  label: string;
  price: number;
  stock: number;
}

interface CatalogBatchLite {
  id: number;
  batchNumber: string;
  expiryDate?: string;
  quantity: number;
  sellingPrice?: number;
  status?: string;
}

interface CatalogRichProduct extends Product {
  variants?: CatalogVariantLite[];
  batches?: CatalogBatchLite[];
  wholesaleSlabs?: Array<{ minQty: number; maxQty?: number | null; price: number }>;
}

function resolveSlabPrice(
  basePrice: number,
  slabs: Array<{ minQty: number; maxQty?: number | null; price: number }> | undefined,
  qty: number
): number {
  if (!slabs || slabs.length === 0) return basePrice;
  const hit = slabs
    .filter((s) => qty >= s.minQty && (s.maxQty == null || qty <= s.maxQty))
    .sort((a, b) => b.minQty - a.minQty)[0];
  return hit && Number(hit.price) > 0 ? Number(hit.price) : basePrice;
}

function normalizeShortcutEvent(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey && !['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) parts.push('Shift');
  const k = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (!['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
    parts.push(k);
  }
  return parts.join('+');
}

function matchesShortcut(e: KeyboardEvent, target: string): boolean {
  if (!target) return false;
  return normalizeShortcutEvent(e).toLowerCase() === target.trim().toLowerCase();
}

export function POSView({
  products,
  customers,
  activeBranchId,
  isOnline,
  allowOversell: rawAllowOversell = false,
  inventoryEnabled = true,
  businessType,
  posShortcuts,
  userRole = 'Cashier',
  autoOpenScanner = false,
  onAutoScannerHandled,
  onCustomerCreated,
  onShortcutsSaved,
  onCreateBill,
}: POSViewProps) {
  // In Billing Only mode, bypass all stock validations and hide stock counts cleanly.
  const allowOversell = rawAllowOversell || !inventoryEnabled;
  const bizDef = getBusinessTypeDefinition(businessType);
  const isRestaurant = isRestaurantType(businessType);
  const isFoodService = isFoodServiceType(businessType);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [remoteProducts, setRemoteProducts] = useState<CatalogRichProduct[] | null>(null);
  const [productSearchLoading, setProductSearchLoading] = useState(false);
  const [productSearchError, setProductSearchError] = useState<string | null>(null);
  const [pickerProduct, setPickerProduct] = useState<CatalogRichProduct | null>(null);
  const [addOnPickerProduct, setAddOnPickerProduct] = useState<CatalogRichProduct | null>(null);
  const [selectedAddOns, setSelectedAddOns] = useState<ParsedAddOnOption[]>([]);
  const [orderType, setOrderType] = useState<OrderType>(bizDef.defaultOrderType);
  const [tableNumber, setTableNumber] = useState('');
  const orderTypeUserPickedRef = useRef(false);
  const [industryCaps, setIndustryCaps] = useState<{
    supportsRestaurantMenu: boolean;
    supportsWholesaleSlabs: boolean;
    supportsVariants: boolean;
    supportsBatches: boolean;
  }>({
    supportsRestaurantMenu: isFoodService,
    supportsWholesaleSlabs: businessType === 'wholesale',
    supportsVariants: businessType === 'clothing' || businessType === 'ecommerce',
    supportsBatches: businessType === 'grocery',
  });
  const [category, setCategory] = useState('All');
  const [showCatalogGrid, setShowCatalogGrid] = useState(true);
  const [catalogLayout, setCatalogLayout] = useState<'grid' | 'list'>('grid');
  const [separateLineMode, setSeparateLineMode] = useState(false);
  const [expandedLineKey, setExpandedLineKey] = useState<string | null>(null);
  const [showMorePayments, setShowMorePayments] = useState(false);

  const [cart, setCart] = useState<InvoiceItem[]>([]);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [matchedCustomer, setMatchedCustomer] = useState<Customer | null>(null);
  const [recentInvoices, setRecentInvoices] = useState<RecentCustomerInvoice[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Customer server-side autocomplete + Create New Customer modal
  const [custQuery, setCustQuery] = useState('');
  const [custSearchOpen, setCustSearchOpen] = useState(false);
  const [custSuggestions, setCustSuggestions] = useState<CustomerSuggestion[]>([]);
  const [custSearchLoading, setCustSearchLoading] = useState(false);
  const [custSearchError, setCustSearchError] = useState<string | null>(null);
  const [custHighlightIdx, setCustHighlightIdx] = useState(0);
  const custWrapRef = useRef<HTMLDivElement>(null);

  const [showCreateCust, setShowCreateCust] = useState(false);
  const [createCustForm, setCreateCustForm] = useState({ name: '', phone: '', address: '', city: '', email: '', gstin: '' });
  const [createCustBusy, setCreateCustBusy] = useState(false);
  const [createCustError, setCreateCustError] = useState<string | null>(null);
  const [duplicateCustPrompt, setDuplicateCustPrompt] = useState<CustomerSuggestion | null>(null);

  const [taxType, setTaxType] = useState<TaxType>('INTRA');
  const [mode, setMode] = useState<PaymentMode>('UPI');
  const [splitPayments, setSplitPayments] = useState<SplitPaymentPart[]>([
    { mode: 'Cash', amount: 0 },
    { mode: 'UPI', amount: 0 },
  ]);
  const [billDiscount, setBillDiscount] = useState(0);
  const [packingEnabled, setPackingEnabled] = useState(false);
  const [packingCost, setPackingCost] = useState(0);
  const [additionalEnabled, setAdditionalEnabled] = useState(false);
  const [additionalCost, setAdditionalCost] = useState(0);
  const [deliveryEnabled, setDeliveryEnabled] = useState(false);
  const [deliveryCost, setDeliveryCost] = useState(0);
  const draftLoadedRef = useRef(false);
  const [reference, setReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [lastScanned, setLastScanned] = useState<LastScannedItem | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanCount, setScanCount] = useState(0);

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState<PosShortcutConfig>(() => {
    if (posShortcuts) return { ...DEFAULT_SHORTCUTS, ...posShortcuts };
    try {
      const saved = localStorage.getItem(LOCAL_SHORTCUT_KEY);
      if (saved) return { ...DEFAULT_SHORTCUTS, ...JSON.parse(saved) };
    } catch {
      // ignore
    }
    return DEFAULT_SHORTCUTS;
  });
  const [draftShortcuts, setDraftShortcuts] = useState<PosShortcutConfig>(shortcuts);
  const [recordingKey, setRecordingKey] = useState<keyof PosShortcutConfig | null>(null);
  const [savingShortcuts, setSavingShortcuts] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);
  const customerNameRef = useRef<HTMLInputElement>(null);
  const customerPhoneRef = useRef<HTMLInputElement>(null);
  const paymentSectionRef = useRef<HTMLDivElement>(null);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const lineSeqRef = useRef(1);
  const wedgeBufferRef = useRef('');
  const wedgeLastTimeRef = useRef(0);

  useEffect(() => {
    if (posShortcuts) {
      setShortcuts({ ...DEFAULT_SHORTCUTS, ...posShortcuts });
    }
  }, [posShortcuts]);

  useEffect(() => {
    if (autoOpenScanner) {
      setScanError(null);
      setScannerOpen(true);
      onAutoScannerHandled?.();
    }
  }, [autoOpenScanner, onAutoScannerHandled]);

  useEffect(() => {
    if (!isOnline) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await authFetch('/api/industry/profile');
        if (!res.ok || cancelled) return;
        const json = await res.json();
        const caps = json?.capabilities ?? {};
        const mode = String(caps.posMode ?? '');
        setIndustryCaps({
          supportsRestaurantMenu: Boolean(isFoodService || caps.supportsRestaurantMenu || mode === 'restaurant'),
          supportsWholesaleSlabs: Boolean(businessType === 'wholesale' || caps.supportsWholesaleSlabs || mode === 'wholesale'),
          supportsVariants: Boolean(caps.supportsVariants),
          supportsBatches: Boolean(caps.supportsBatches || caps.supportsExpiry),
        });
        if (!orderTypeUserPickedRef.current) {
          if (isRestaurant || mode === 'restaurant') setOrderType(bizDef.defaultOrderType);
          else if (businessType === 'wholesale' || mode === 'wholesale') setOrderType('Wholesale');
          else setOrderType(bizDef.defaultOrderType);
        }
      } catch {
        // non-blocking
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  // Restore saved draft (cart, discount, additional charges) so reloads never drop in-progress bills
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LOCAL_POS_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          cart?: InvoiceItem[];
          billDiscount?: number;
          packingEnabled?: boolean;
          packingCost?: number;
          additionalEnabled?: boolean;
          additionalCost?: number;
          deliveryEnabled?: boolean;
          deliveryCost?: number;
          taxType?: TaxType;
          orderType?: unknown;
          tableNumber?: string;
        };
        if (Array.isArray(parsed.cart) && parsed.cart.length > 0) {
          setCart(parsed.cart);
        }
        if (typeof parsed.billDiscount === 'number' && parsed.billDiscount >= 0) {
          setBillDiscount(parsed.billDiscount);
        }
        setPackingEnabled(Boolean(parsed.packingEnabled));
        setPackingCost(Math.max(0, Number(parsed.packingCost) || 0));
        setAdditionalEnabled(Boolean(parsed.additionalEnabled));
        setAdditionalCost(Math.max(0, Number(parsed.additionalCost) || 0));
        setDeliveryEnabled(Boolean(parsed.deliveryEnabled));
        setDeliveryCost(Math.max(0, Number(parsed.deliveryCost) || 0));
        if (parsed.taxType === 'INTRA' || parsed.taxType === 'INTER') {
          setTaxType(parsed.taxType);
        }
        if (isValidOrderType(parsed.orderType)) {
          orderTypeUserPickedRef.current = true;
          setOrderType(parsed.orderType);
        }
        if (typeof parsed.tableNumber === 'string') {
          setTableNumber(parsed.tableNumber);
        }
      }
    } catch {
      // ignore corrupted draft
    } finally {
      draftLoadedRef.current = true;
    }
  }, []);

  useEffect(() => {
    if (!draftLoadedRef.current) return;
    try {
      const hasDraft =
        cart.length > 0 ||
        billDiscount > 0 ||
        packingEnabled ||
        additionalEnabled ||
        deliveryEnabled;
      if (!hasDraft) {
        localStorage.removeItem(LOCAL_POS_DRAFT_KEY);
        return;
      }
      localStorage.setItem(
        LOCAL_POS_DRAFT_KEY,
        JSON.stringify({
          cart,
          billDiscount,
          packingEnabled,
          packingCost,
          additionalEnabled,
          additionalCost,
          deliveryEnabled,
          deliveryCost,
          taxType,
          orderType: isValidOrderType(orderType) ? orderType : bizDef.defaultOrderType,
          tableNumber,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [cart, billDiscount, packingEnabled, packingCost, additionalEnabled, additionalCost, deliveryEnabled, deliveryCost, taxType, orderType, tableNumber]);

  const mediaMap = useMemo(() => getAllProductMedia(), [products.length]);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(products.map((p) => p.category)))],
    [products]
  );

  const localSearchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return products.slice(0, 8);
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.productCode || '').toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q) ||
          (p.hsnCode || '').toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [products, query]);

  // Debounced server-side product autocomplete against PostgreSQL
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !isOnline) {
      setRemoteProducts(null);
      setProductSearchLoading(false);
      setProductSearchError(null);
      return;
    }

    let cancelled = false;
    setProductSearchLoading(true);
    setProductSearchError(null);
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ q: trimmed, limit: '16' });
        if (activeBranchId) qs.set('branchId', String(activeBranchId));
        const res = await authFetch(`/api/catalog/search?${qs.toString()}`);
        if (cancelled) return;
        if (!res.ok) {
          setProductSearchError('Live search unavailable — showing cached catalog.');
          setRemoteProducts(null);
          return;
        }
        const json = (await res.json()) as { results?: CatalogRichProduct[] };
        if (!cancelled) {
          const items = Array.isArray(json.results) ? json.results : [];
          // Hydrate with full local metadata when available so all billing fields remain intact
          const byId = new Map(products.map((p) => [p.id, p]));
          setRemoteProducts(
            items.map((it) => {
              const local = byId.get(it.id);
              return local
                ? { ...local, ...it, soldToday: local.soldToday, revenueToday: local.revenueToday }
                : { ...it, soldToday: 0, revenueToday: 0 };
            })
          );
        }
      } catch {
        if (!cancelled) {
          setProductSearchError('Search request failed — showing cached catalog.');
          setRemoteProducts(null);
        }
      } finally {
        if (!cancelled) setProductSearchLoading(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, isOnline, activeBranchId, products]);

  const searchResults = remoteProducts !== null && query.trim() ? remoteProducts : localSearchResults;

  // Debounced server-side customer autocomplete (matches name, phone, normalized phone, ID)
  useEffect(() => {
    const trimmed = custQuery.trim();
    if (!custSearchOpen || trimmed.length < 2) {
      setCustSuggestions([]);
      setCustSearchLoading(false);
      setCustSearchError(null);
      return;
    }

    if (!isOnline) {
      const qLower = trimmed.toLowerCase();
      const digits = trimmed.replace(/\D/g, '');
      const localHits = customers
        .filter((c) => {
          const nameHit = c.name.toLowerCase().includes(qLower);
          const phoneHit = digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits);
          return nameHit || phoneHit;
        })
        .slice(0, 8);
      setCustSuggestions(localHits);
      setCustSearchLoading(false);
      setCustSearchError(null);
      return;
    }

    let cancelled = false;
    setCustSearchLoading(true);
    setCustSearchError(null);
    const timer = setTimeout(async () => {
      try {
        const res = await authFetch(`/api/search/customers?q=${encodeURIComponent(trimmed)}&limit=8`);
        if (cancelled) return;
        if (!res.ok) {
          setCustSearchError('Could not search customers.');
          setCustSuggestions([]);
          return;
        }
        const json = (await res.json()) as { items?: CustomerSuggestion[] };
        if (!cancelled) {
          setCustSuggestions(Array.isArray(json.items) ? json.items : []);
          setCustHighlightIdx(0);
        }
      } catch {
        if (!cancelled) {
          setCustSearchError('Customer search failed.');
          setCustSuggestions([]);
        }
      } finally {
        if (!cancelled) setCustSearchLoading(false);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [custQuery, custSearchOpen, isOnline, customers]);

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      const catMatch = category === 'All' || p.category === category;
      const qMatch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.productCode || '').toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.hsnCode || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return catMatch && qMatch;
    });
  }, [products, query, category]);

  // Click outside closes search & customer dropdowns
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
      if (custWrapRef.current && !custWrapRef.current.contains(e.target as Node)) {
        setCustSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  // Debounced customer phone lookup against real DB
  useEffect(() => {
    const digits = customerPhone.replace(/\D/g, '');
    if (digits.length < 6) {
      setMatchedCustomer(null);
      setRecentInvoices([]);
      return;
    }

    // Immediate local match fallback when offline
    if (!isOnline) {
      const suffix = digits.length >= 10 ? digits.slice(-10) : digits;
      const hit = customers.find((c) => c.phone.replace(/\D/g, '').endsWith(suffix)) ?? null;
      setMatchedCustomer(hit);
      if (hit && !customerName.trim()) setCustomerName(hit.name);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLookupLoading(true);
      try {
        const res = await authFetch(`/api/customers/lookup?phone=${encodeURIComponent(customerPhone.trim())}`);
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as {
          customer: Customer | null;
          recentInvoices: RecentCustomerInvoice[];
        };
        if (cancelled) return;
        setMatchedCustomer(json.customer);
        setRecentInvoices(json.recentInvoices ?? []);
        if (json.customer?.name) {
          setCustomerName(json.customer.name);
        }
      } catch {
        // silent fail
      } finally {
        if (!cancelled) setLookupLoading(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [customerPhone, isOnline, customers]);

  const getProductStock = useCallback(
    (productId: number, fallback = 0) => products.find((p) => p.id === productId)?.stock ?? fallback,
    [products]
  );

  const totalQtyInCartForProduct = useCallback(
    (productId: number, rows: InvoiceItem[]) =>
      rows.filter((i) => i.productId === productId).reduce((s, i) => s + i.qty, 0),
    []
  );

  const addToCart = useCallback(
    (
      product: CatalogRichProduct,
      variant?: CatalogVariantLite,
      batch?: CatalogBatchLite,
      chosenAddOns?: ParsedAddOnOption[]
    ): boolean => {
      const attrs = (product.attributesJson ?? {}) as Record<string, unknown>;
      if (isRestaurant && normalizeAvailability(attrs.availability) === 'Unavailable') {
        const msg = `${product.name} is currently unavailable.`;
        setError(msg);
        setScanError(msg);
        return false;
      }

      const liveStock = variant
        ? variant.stock
        : batch
        ? batch.quantity
        : getProductStock(product.id, product.stock);
      if (!allowOversell && liveStock <= 0) {
        const msg = `${product.name}${variant ? ` (${variant.label})` : ''} is out of stock (0 available). Enable overselling in Settings to bill below zero.`;
        setError(msg);
        setScanError(msg);
        return false;
      }

      const addOns = Array.isArray(chosenAddOns) ? chosenAddOns : [];
      const addOnKey = addOns
        .map((a) => a.name.trim().toLowerCase())
        .sort()
        .join('|');
      const addOnTotal = addOns.reduce((sum, a) => sum + (Number(a.price) || 0), 0);

      const slabs = product.wholesaleSlabs ?? product.wholesaleSlabsJson;
      const basePrice = variant && variant.price > 0
        ? variant.price
        : batch && batch.sellingPrice && batch.sellingPrice > 0
        ? batch.sellingPrice
        : product.price;

      let blocked = false;
      setCart((prev) => {
        const existing = !separateLineMode
          ? prev.find(
              (i) =>
                i.productId === product.id &&
                (i.variantId ?? null) === (variant?.id ?? null) &&
                (i.batchNumber ?? '') === (batch?.batchNumber ?? '') &&
                (i.customAddOns ?? [])
                  .map((a) => a.name.trim().toLowerCase())
                  .sort()
                  .join('|') === addOnKey
            )
          : undefined;
        if (existing) {
          const nextQty = existing.qty + 1;
          if (!allowOversell && nextQty > liveStock) {
            blocked = true;
            return prev;
          }
          const nextPrice =
            !variant && !batch && addOns.length === 0
              ? resolveSlabPrice(basePrice, slabs, nextQty)
              : existing.price;
          return prev.map((i) =>
            i.lineKey === existing.lineKey
              ? { ...i, qty: nextQty, price: nextPrice, availableStock: liveStock }
              : i
          );
        }
        const currentTotal = variant || batch ? 0 : totalQtyInCartForProduct(product.id, prev);
        if (!allowOversell && currentTotal >= liveStock) {
          blocked = true;
          return prev;
        }
        const lineKey = `${product.id}-${variant?.id ?? 'base'}-${batch?.batchNumber ?? 'nb'}-${addOnKey || 'na'}-${lineSeqRef.current++}`;
        const mrpVal = product.mrp && product.mrp > 0 ? product.mrp : basePrice;
        const unitPrice = (!variant && !batch ? resolveSlabPrice(basePrice, slabs, 1) : basePrice) + addOnTotal;
        return [
          ...prev,
          {
            lineKey,
            productId: product.id,
            productCode: product.productCode || '',
            name: product.name,
            sku: variant?.sku || product.sku,
            hsnCode: product.hsnCode,
            imageUrl: product.imageUrl || mediaMap[String(product.id)]?.imageUrl || '',
            unit: product.unit || (isRestaurant ? 'Plate' : 'pcs'),
            weightQty: 1,
            availableStock: liveStock,
            qty: 1,
            mrp: mrpVal,
            price: unitPrice,
            gstRate: product.gstRate,
            discountPct: 0,
            variantId: variant?.id ?? null,
            variantLabel: variant?.label,
            batchNumber: batch?.batchNumber,
            customAddOns: addOns.length > 0 ? addOns : undefined,
          },
        ];
      });

      if (blocked) {
        const msg = `Only ${liveStock} ${product.unit || 'unit'}(s) of ${product.name} available in stock.`;
        setError(msg);
        setScanError(msg);
        return false;
      }
      setError(null);
      setScanError(null);
      return true;
    },
    [allowOversell, getProductStock, mediaMap, separateLineMode, totalQtyInCartForProduct, isRestaurant]
  );

  const selectProductOrPick = useCallback(
    (product: CatalogRichProduct) => {
      const attrs = (product.attributesJson ?? {}) as Record<string, unknown>;
      if (isRestaurant && normalizeAvailability(attrs.availability) === 'Unavailable') {
        setError(`${product.name} is currently unavailable.`);
        return;
      }
      const hasVar = Array.isArray(product.variants) && product.variants.length > 0;
      const hasBat = Array.isArray(product.batches) && product.batches.length > 0;
      if (hasVar || hasBat) {
        setPickerProduct(product);
        setSearchOpen(false);
        return;
      }
      const itemAddOns = isFoodService ? parseAddOnsString(attrs.addOns) : [];
      if (itemAddOns.length > 0) {
        setSelectedAddOns([]);
        setAddOnPickerProduct(product);
        setSearchOpen(false);
        return;
      }
      addToCart(product);
      setQuery('');
      setSearchOpen(false);
      setHighlightIdx(0);
    },
    [addToCart, isFoodService, isRestaurant]
  );

  const updateLineQty = (lineKey: string, nextQty: number) => {
    const qty = Math.floor(Number.isFinite(nextQty) ? nextQty : 0);
    setCart((prev) => {
      const target = prev.find((i) => i.lineKey === lineKey);
      if (!target) return prev;
      if (qty <= 0) return prev.filter((i) => i.lineKey !== lineKey);
      const liveStock =
        target.variantId || target.batchNumber
          ? target.availableStock ?? qty
          : getProductStock(target.productId, target.availableStock ?? 0);
      const otherQty = prev
        .filter(
          (i) =>
            i.productId === target.productId &&
            (i.variantId ?? null) === (target.variantId ?? null) &&
            (i.batchNumber ?? '') === (target.batchNumber ?? '') &&
            i.lineKey !== lineKey
        )
        .reduce((s, i) => s + i.qty, 0);
      if (!allowOversell && otherQty + qty > liveStock) {
        setError(`Only ${liveStock} available for ${target.name}.`);
        return prev;
      }
      setError(null);
      const prod = products.find((p) => p.id === target.productId);
      const nextPrice =
        !target.variantId && !target.batchNumber && prod
          ? resolveSlabPrice(prod.price, prod.wholesaleSlabsJson, qty)
          : target.price;
      return prev.map((i) => (i.lineKey === lineKey ? { ...i, qty, price: nextPrice } : i));
    });
  };

  const updateLineWeight = (lineKey: string, weightVal: number) => {
    const safe = Number.isFinite(weightVal) && weightVal > 0 ? weightVal : 0;
    setCart((prev) => prev.map((i) => (i.lineKey === lineKey ? { ...i, weightQty: safe } : i)));
  };

  const updateLineDiscount = (lineKey: string, pct: number) => {
    const safe = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
    setCart((prev) => prev.map((i) => (i.lineKey === lineKey ? { ...i, discountPct: safe } : i)));
  };

  const removeLine = (lineKey: string) => {
    setCart((prev) => prev.filter((i) => i.lineKey !== lineKey));
  };

  const resolveScannedCode = useCallback(
    async (rawCode: string, fromScannerModal = false) => {
      const trimmed = rawCode.trim();
      if (!trimmed) return;
      setError(null);
      setScanError(null);

      let candidate = trimmed.split('|')[0].trim();
      if (/^https?:\/\//i.test(candidate)) {
        const m = candidate.match(/\/p\/([^/?#]+)/i);
        if (m?.[1]) candidate = decodeURIComponent(m[1]);
      }
      const lower = candidate.toLowerCase();

      const localHit = products.find(
        (p) =>
          p.sku.toLowerCase() === lower ||
          (p.productCode || '').toLowerCase() === lower ||
          (p.barcode || '').toLowerCase() === lower ||
          (p.qr?.qrToken || '').toLowerCase() === lower
      );

      if (localHit) {
        const added = addToCart(localHit);
        if (added) {
          setLastScanned({
            name: localHit.name,
            code: localHit.productCode || localHit.sku,
            price: localHit.price,
            stock: localHit.stock,
          });
          setScanCount((c) => c + 1);
        }
        if (isOnline) {
          void authFetch('/api/qr/resolve', {
            method: 'POST',
            body: JSON.stringify({ code: trimmed, source: 'pos_billing' }),
          }).catch(() => {});
        }
        return;
      }

      if (isOnline) {
        try {
          const res = await authFetch('/api/qr/resolve', {
            method: 'POST',
            body: JSON.stringify({ code: trimmed, source: 'pos_billing' }),
          });
          if (!res.ok) {
            const json = await res.json().catch(() => ({}));
            const msg = json?.error || `No product found for "${trimmed}".`;
            setError(msg);
            if (fromScannerModal) setScanError(msg);
            return;
          }
          const json = (await res.json()) as { product: Product };
          const added = addToCart(json.product);
          if (added) {
            setLastScanned({
              name: json.product.name,
              code: json.product.productCode || json.product.sku,
              price: json.product.price,
              stock: json.product.stock,
            });
            setScanCount((c) => c + 1);
          }
        } catch {
          const msg = `Could not resolve "${trimmed}".`;
          setError(msg);
          if (fromScannerModal) setScanError(msg);
        }
      } else {
        const msg = `No local product matches "${trimmed}".`;
        setError(msg);
        if (fromScannerModal) setScanError(msg);
      }
    },
    [addToCart, isOnline, products]
  );

  // Global USB / Bluetooth barcode scanner rapid-keystroke wedge listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (scannerOpen || shortcutsOpen) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const inEditable =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';

      const now = Date.now();
      const delta = now - wedgeLastTimeRef.current;

      if (e.key === 'Enter') {
        const buf = wedgeBufferRef.current.trim();
        // Rapid burst of >=4 chars ending in Enter behaves as a hardware scanner
        if (buf.length >= 4 && delta < 120) {
          e.preventDefault();
          wedgeBufferRef.current = '';
          if (inEditable && target === searchRef.current) {
            setQuery('');
          }
          void resolveScannedCode(buf);
        } else {
          wedgeBufferRef.current = '';
        }
        return;
      }

      if (e.key.length === 1) {
        if (delta > 65) {
          wedgeBufferRef.current = inEditable ? '' : e.key;
        } else {
          wedgeBufferRef.current += e.key;
        }
        wedgeLastTimeRef.current = now;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [resolveScannedCode, scannerOpen, shortcutsOpen]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSearchOpen(true);
      setHighlightIdx((i) => Math.min(searchResults.length - 1, i + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === 'Escape') {
      setSearchOpen(false);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const raw = query.trim();
    if (!raw) return;

    const normalized = raw.split('|')[0].trim().toLowerCase();
    const exact = products.find(
      (p) =>
        p.sku.toLowerCase() === normalized ||
        (p.productCode || '').toLowerCase() === normalized ||
        (p.barcode || '').toLowerCase() === normalized
    );
    const match = exact ?? searchResults[highlightIdx] ?? (searchResults.length === 1 ? searchResults[0] : null);
    if (match) {
      selectProductOrPick(match as CatalogRichProduct);
      if (isOnline) {
        void authFetch('/api/qr/resolve', {
          method: 'POST',
          body: JSON.stringify({ code: raw, source: 'pos_billing' }),
        }).catch(() => {});
      }
    } else if (/^https?:\/\//i.test(raw) || raw.startsWith('qr_') || raw.toUpperCase().startsWith('P-')) {
      void resolveScannedCode(raw);
      setQuery('');
      setSearchOpen(false);
    }
  };

  // Tax-inclusive calculation matching backend formula exactly
  const totals = useMemo(() => {
    let rawTaxable = 0;
    let rawGst = 0;
    let totalUnits = 0;
    for (const item of cart) {
      totalUnits += item.qty;
      const gross = item.price * item.qty * (1 - item.discountPct / 100);
      const base = gross / (1 + item.gstRate / 100);
      rawTaxable += base;
      rawGst += gross - base;
    }
    const subtotalBeforeDiscount = rawTaxable + rawGst;
    const disc = Math.min(Math.max(0, billDiscount), subtotalBeforeDiscount);
    const factor =
      subtotalBeforeDiscount > 0 ? (subtotalBeforeDiscount - disc) / subtotalBeforeDiscount : 1;
    const taxable = Number((rawTaxable * factor).toFixed(2));
    const gst = Number((rawGst * factor).toFixed(2));
    const cgst = taxType === 'INTER' ? 0 : Number((gst / 2).toFixed(2));
    const sgst = taxType === 'INTER' ? 0 : Number((gst - cgst).toFixed(2));
    const igst = taxType === 'INTER' ? gst : 0;
    const safePacking = packingEnabled ? Math.max(0, Number(Number(packingCost || 0).toFixed(2))) : 0;
    const safeAdditional = additionalEnabled ? Math.max(0, Number(Number(additionalCost || 0).toFixed(2))) : 0;
    const safeDelivery = deliveryEnabled ? Math.max(0, Number(Number(deliveryCost || 0).toFixed(2))) : 0;
    const totalAdditionalCharges = Number((safePacking + safeAdditional + safeDelivery).toFixed(2));
    // Final Total = Product Subtotal (incl. GST) + Additional Charges - Discount
    const netBeforeRound = subtotalBeforeDiscount + totalAdditionalCharges - disc;
    const rounded = Math.round(netBeforeRound);
    const roundOff = Number((rounded - netBeforeRound).toFixed(2));
    return {
      totalItems: cart.length,
      totalUnits,
      subtotalBeforeDiscount: Number(subtotalBeforeDiscount.toFixed(2)),
      packingCost: safePacking,
      additionalCost: safeAdditional,
      deliveryCost: safeDelivery,
      totalAdditionalCharges,
      discount: Number(disc.toFixed(2)),
      taxable,
      gst,
      cgst,
      sgst,
      igst,
      roundOff,
      grandTotal: Number(rounded.toFixed(2)),
    };
  }, [cart, billDiscount, taxType, packingEnabled, packingCost, additionalEnabled, additionalCost, deliveryEnabled, deliveryCost]);

  const splitSum = useMemo(
    () => Number(splitPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2)),
    [splitPayments]
  );
  const paymentPreview = useMemo(() => {
    const isCredit = mode === 'Credit' || mode === 'Udhaar';
    if (isCredit) {
      return { amountPaid: 0, balanceDue: totals.grandTotal };
    }
    if (mode === 'Split Payment') {
      const paid = splitPayments
        .filter((p) => p.mode !== 'Credit')
        .reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const safePaid = Math.min(totals.grandTotal, Number(paid.toFixed(2)));
      return {
        amountPaid: safePaid,
        balanceDue: Math.max(0, Number((totals.grandTotal - safePaid).toFixed(2))),
      };
    }
    return { amountPaid: totals.grandTotal, balanceDue: 0 };
  }, [mode, splitPayments, totals.grandTotal]);
  const splitRemaining = Number((totals.grandTotal - splitSum).toFixed(2));
  const hasPhoneRef = customerPhone.replace(/\D/g, '').length >= 6;
  const hasCustomerRef = Boolean(matchedCustomer?.id || hasPhoneRef);
  const needsCustomerForCredit =
    mode === 'Credit' ||
    mode === 'Udhaar' ||
    (mode === 'Split Payment' && splitPayments.some((p) => p.mode === 'Credit' && p.amount > 0));

  const canSubmit =
    cart.length > 0 &&
    !submitting &&
    (!needsCustomerForCredit || hasCustomerRef) &&
    (mode !== 'Split Payment' || (splitPayments.length > 0 && Math.abs(splitRemaining) <= 0.05));

  const handleCheckout = async () => {
    if (!canSubmit) {
      if (needsCustomerForCredit && !hasCustomerRef) {
        setError('Enter a customer phone number to record Credit (Udhaar).');
      } else if (mode === 'Split Payment' && Math.abs(splitRemaining) > 0.05) {
        setError(`Split payment amounts must equal Grand Total (${formatINR(totals.grandTotal, 2)}).`);
      }
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const cleanedSplits =
        mode === 'Split Payment'
          ? splitPayments.filter((p) => Number(p.amount) > 0).map((p) => ({
              mode: p.mode,
              amount: Number(Number(p.amount).toFixed(2)),
              reference: p.reference?.trim() || undefined,
            }))
          : undefined;

      await onCreateBill({
        customerId: matchedCustomer?.id ?? null,
        customerName: customerName.trim() || matchedCustomer?.name || 'Walk-in Customer',
        customerPhone: customerPhone.trim() || undefined,
        mode,
        taxType,
        discountAmount: totals.discount,
        packingCost: totals.packingCost,
        additionalCost: totals.additionalCost,
        deliveryCost: totals.deliveryCost,
        reference: reference.trim() || undefined,
        splitPayments: cleanedSplits,
        orderType: isValidOrderType(orderType) ? orderType : bizDef.defaultOrderType,
        tableNumber: orderType === 'Dine-in' ? tableNumber.trim() || undefined : undefined,
        items: cart,
        estimatedTotal: totals.grandTotal,
      });

      setCart([]);
      setBillDiscount(0);
      setPackingEnabled(false);
      setPackingCost(0);
      setAdditionalEnabled(false);
      setAdditionalCost(0);
      setDeliveryEnabled(false);
      setDeliveryCost(0);
      setTableNumber('');
      try {
        localStorage.removeItem(LOCAL_POS_DRAFT_KEY);
      } catch {
        // ignore
      }
      setReference('');
      setCustomerName('');
      setCustomerPhone('');
      setMatchedCustomer(null);
      setRecentInvoices([]);
      setHistoryOpen(false);
      setScanCount(0);
      setLastScanned(null);
      setSplitPayments([
        { mode: 'Cash', amount: 0 },
        { mode: 'UPI', amount: 0 },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bill processing failed.');
    } finally {
      setSubmitting(false);
    }
  };

  // Configurable keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutsOpen) {
        if (recordingKey) {
          e.preventDefault();
          const combo = normalizeShortcutEvent(e);
          if (combo && !['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
            setDraftShortcuts((prev) => ({ ...prev, [recordingKey]: combo }));
            setRecordingKey(null);
          }
          return;
        }
        if (matchesShortcut(e, shortcuts.closeModal)) {
          e.preventDefault();
          setShortcutsOpen(false);
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.closeModal)) {
        if (scannerOpen) {
          e.preventDefault();
          setScannerOpen(false);
        } else if (historyOpen) {
          e.preventDefault();
          setHistoryOpen(false);
        } else if (searchOpen) {
          e.preventDefault();
          setSearchOpen(false);
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.focusSearch)) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        setSearchOpen(true);
      } else if (matchesShortcut(e, shortcuts.openScanner)) {
        e.preventDefault();
        setScanError(null);
        setScannerOpen(true);
      } else if (matchesShortcut(e, shortcuts.focusCustomerName)) {
        e.preventDefault();
        customerNameRef.current?.focus();
      } else if (matchesShortcut(e, shortcuts.focusCustomerPhone)) {
        e.preventDefault();
        customerPhoneRef.current?.focus();
      } else if (matchesShortcut(e, shortcuts.openPayment)) {
        e.preventDefault();
        paymentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        paymentSectionRef.current?.focus();
      } else if (matchesShortcut(e, shortcuts.generateBill)) {
        if (canSubmit) {
          e.preventDefault();
          void handleCheckout();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleSaveShortcuts = async () => {
    setSavingShortcuts(true);
    try {
      setShortcuts(draftShortcuts);
      try {
        localStorage.setItem(LOCAL_SHORTCUT_KEY, JSON.stringify(draftShortcuts));
      } catch {
        // ignore
      }
      if (isOnline && (userRole === 'Owner' || userRole === 'Store Manager')) {
        const res = await authFetch('/api/settings/pos-shortcuts', {
          method: 'PATCH',
          body: JSON.stringify(draftShortcuts),
        });
        if (res.ok) {
          onShortcutsSaved?.(draftShortcuts);
        }
      }
      setShortcutsOpen(false);
    } finally {
      setSavingShortcuts(false);
    }
  };

  const cartQtyMap = useMemo(() => {
    const m = new Map<number, number>();
    cart.forEach((i) => m.set(i.productId, (m.get(i.productId) ?? 0) + i.qty));
    return m;
  }, [cart]);

  const setWalkInCustomer = () => {
    setCustomerName('Walk-in Customer');
    setCustomerPhone('');
    setMatchedCustomer(null);
    setRecentInvoices([]);
    setHistoryOpen(false);
  };

  const updateSplitRow = (idx: number, patch: Partial<SplitPaymentPart>) => {
    setSplitPayments((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  return (
    <div className="flex flex-col gap-3 pb-16 xl:pb-0">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-headline text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white truncate leading-tight">
            {isRestaurant ? 'New Bill / Menu Order' : isFoodService ? 'New Bakery Bill' : 'New Sale / POS'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate hidden sm:block">
            {isRestaurant
              ? 'Select dishes, optional add-ons, Dine-in / Takeaway / Delivery & share on WhatsApp.'
              : isFoodService
              ? 'Pick bakery items, add optional customer details & generate bills quickly.'
              : 'Search, scan QR or barcode, and generate GST bills.'}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isOnline && (
            <div className="inline-flex items-center gap-1 h-8 px-2 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 text-xs font-medium">
              <WifiOff className="w-3.5 h-3.5" />
              Offline
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setDraftShortcuts(shortcuts);
              setRecordingKey(null);
              setShortcutsOpen(true);
            }}
            className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Keyboard className="w-3.5 h-3.5" />
            Shortcuts
          </button>
        </div>
      </div>

      {/* Adaptive Order Type Bar (Restaurant / Wholesale / Retail) */}
      {(industryCaps.supportsRestaurantMenu || industryCaps.supportsWholesaleSlabs) && (
        <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 rounded-lg px-2.5 py-1.5">
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">Order:</span>
          {([
            { id: 'Retail', label: 'Retail' },
            ...(industryCaps.supportsWholesaleSlabs ? [{ id: 'Wholesale', label: 'Wholesale' }] : []),
            ...(industryCaps.supportsRestaurantMenu
              ? [
                  { id: 'Dine-in', label: 'Dine-in' },
                  { id: 'Takeaway', label: 'Takeaway' },
                  { id: 'Delivery', label: 'Delivery' },
                ]
              : []),
          ] as Array<{ id: OrderType; label: string }>).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                orderTypeUserPickedRef.current = true;
                setOrderType(opt.id);
              }}
              className={`h-6 px-2.5 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                orderType === opt.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {opt.label}
            </button>
          ))}
          {orderType === 'Dine-in' && (
            <input
              type="text"
              value={tableNumber}
              onChange={(e) => setTableNumber(e.target.value)}
              placeholder="Table #"
              className="h-6 w-20 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-transparent text-[11px] font-mono ml-auto"
            />
          )}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        {/* LEFT: Large Search + Scan + Products Grid/List */}
        <section className="xl:col-span-7 flex flex-col gap-2.5">
          {/* Primary Search & Scan Bar */}
          <div className="flex items-center gap-1.5">
            <div ref={searchWrapRef} className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                ref={searchRef}
                type="search"
                value={query}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSearchOpen(true);
                  setHighlightIdx(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search product name, PID, SKU or barcode..."
                className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 transition-colors"
              />

              {/* Instant Server-Side Search Dropdown */}
              {searchOpen && query.trim().length > 0 && (
                <div className="absolute left-0 right-0 top-12 z-40 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden max-h-80 overflow-y-auto">
                  {productSearchLoading && (
                    <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2 text-[11px] text-slate-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                      Searching database...
                    </div>
                  )}
                  {productSearchError && (
                    <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-500/10 text-[11px] text-amber-700 dark:text-amber-300">
                      {productSearchError}
                    </div>
                  )}
                  {!productSearchLoading && searchResults.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400">
                      No matching product for &quot;{query}&quot;. Press Enter to look up barcode or QR.
                    </div>
                  ) : (
                    searchResults.map((p, idx) => {
                      const rp = p as CatalogRichProduct;
                      const varCount = rp.variants?.length ?? 0;
                      const batCount = rp.batches?.length ?? 0;
                      const hasSlabs = (rp.wholesaleSlabs?.length ?? 0) > 0;
                      const out = !allowOversell && rp.stock <= 0 && varCount === 0 && batCount === 0;
                      return (
                        <button
                          key={rp.id}
                          type="button"
                          disabled={out}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => selectProductOrPick(rp)}
                          className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left border-b last:border-b-0 border-slate-100 dark:border-slate-800 transition-colors ${
                            out
                              ? 'opacity-50 cursor-not-allowed'
                              : idx === highlightIdx
                              ? 'bg-blue-50 dark:bg-blue-500/15 cursor-pointer'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ProductThumbnail
                              name={rp.name}
                              imageUrl={rp.imageUrl || mediaMap[String(rp.id)]?.imageUrl}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {rp.name}
                              </div>
                              <div className="font-mono text-[11px] text-slate-400 truncate">
                                {[
                                  rp.productCode,
                                  rp.sku !== rp.productCode ? rp.sku : null,
                                  `GST ${rp.gstRate}%`,
                                  varCount > 0 ? `${varCount} variants` : null,
                                  batCount > 0 ? `${batCount} batches` : null,
                                  hasSlabs ? 'Slab pricing' : null,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                              {formatINR(rp.price)}
                            </div>
                            {inventoryEnabled && (
                              <div
                                className={`text-[11px] font-medium tabular-nums ${
                                  rp.stock <= 0 && varCount === 0
                                    ? 'text-red-600 dark:text-red-400'
                                    : rp.stock <= rp.reorderLevel
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              >
                                {varCount > 0 ? 'Pick size/color' : rp.stock <= 0 ? 'Out' : `${rp.stock} ${rp.unit}`}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setScanError(null);
                setScannerOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap transition-colors"
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>Scan</span>
            </button>
          </div>

          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-400 text-xs flex items-center justify-between gap-2">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} className="cursor-pointer shrink-0">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Product Catalog (Grid or List) */}
          <div className="bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowCatalogGrid((v) => !v)}
                className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                <span>{isFoodService ? 'Menu Items' : 'Products'} ({filteredCatalog.length})</span>
                {showCatalogGrid ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>

              <div className="flex items-center gap-2">
                <label className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={separateLineMode}
                    onChange={(e) => setSeparateLineMode(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Separate repeat</span>
                </label>

                <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
                  <button
                    type="button"
                    onClick={() => setCatalogLayout('grid')}
                    aria-label="Grid view"
                    className={`p-1.5 rounded-md cursor-pointer ${
                      catalogLayout === 'grid'
                        ? 'bg-slate-900 dark:bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatalogLayout('list')}
                    aria-label="List view"
                    className={`p-1.5 rounded-md cursor-pointer ${
                      catalogLayout === 'list'
                        ? 'bg-slate-900 dark:bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {showCatalogGrid && (
              <div className="p-2.5 space-y-2">
                {categories.length > 1 && (
                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`h-7 px-2.5 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors shrink-0 ${
                          category === cat
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {cat === 'All' ? 'All' : cat.split('&')[0].trim()}
                      </button>
                    ))}
                  </div>
                )}

                {filteredCatalog.length === 0 ? (
                  <EmptyState
                    icon={ShoppingCart}
                    title="No matching products"
                    description="Add products in Inventory or clear your search filter."
                  />
                ) : catalogLayout === 'grid' ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 max-h-[480px] overflow-y-auto pr-0.5">
                    {filteredCatalog.map((product) => {
                      const attrs = (product.attributesJson ?? {}) as Record<string, unknown>;
                      const unavailable = isRestaurant && normalizeAvailability(attrs.availability) === 'Unavailable';
                      const itemTypeVal = isRestaurant ? normalizeItemType(attrs.itemType) : null;
                      const itemAddOns = isFoodService ? parseAddOnsString(attrs.addOns) : [];
                      const out = unavailable || (!allowOversell && product.stock <= 0);
                      const inCart = cartQtyMap.get(product.id) ?? 0;
                      const dotBorder =
                        itemTypeVal === 'Non-Veg' ? 'border-red-600' : itemTypeVal === 'Egg' ? 'border-amber-500' : itemTypeVal === 'Other' ? 'border-slate-400' : 'border-emerald-600';
                      const dotFill =
                        itemTypeVal === 'Non-Veg' ? 'bg-red-600' : itemTypeVal === 'Egg' ? 'bg-amber-500' : itemTypeVal === 'Other' ? 'bg-slate-400' : 'bg-emerald-600';
                      return (
                        <button
                          key={product.id}
                          type="button"
                          disabled={out}
                          onClick={() => selectProductOrPick(product)}
                          className={`text-left p-2 rounded-lg border flex flex-col gap-1.5 transition-colors ${
                            out
                              ? 'opacity-50 cursor-not-allowed bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                              : inCart > 0
                              ? 'cursor-pointer bg-blue-50/40 dark:bg-blue-500/10 border-blue-500'
                              : 'cursor-pointer bg-white dark:bg-[#111827] border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <ProductThumbnail
                              name={product.name}
                              imageUrl={product.imageUrl || mediaMap[String(product.id)]?.imageUrl}
                              size="sm"
                            />
                            {inCart > 0 ? (
                              <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full bg-blue-600 text-white text-[11px] font-bold tabular-nums shrink-0">
                                {inCart}
                              </span>
                            ) : unavailable ? (
                              <span className="text-[10px] font-medium text-slate-400 shrink-0">Unavail.</span>
                            ) : inventoryEnabled ? (
                              <span
                                className={`text-[11px] font-medium tabular-nums shrink-0 ${
                                  product.stock <= 0
                                    ? 'text-red-500'
                                    : product.stock <= product.reorderLevel
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-400'
                                }`}
                              >
                                {product.stock <= 0 ? 'Out' : product.stock}
                              </span>
                            ) : itemTypeVal ? (
                              <span
                                title={itemTypeVal}
                                className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-[2px] border shrink-0 mt-0.5 ${dotBorder}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${dotFill}`} />
                              </span>
                            ) : null}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {product.name}
                            </div>
                            {(attrs.portionSize || itemAddOns.length > 0) && isFoodService && (
                              <div className="text-[10px] text-slate-400 truncate">
                                {[
                                  attrs.portionSize ? String(attrs.portionSize) : '',
                                  itemAddOns.length > 0 ? `+${itemAddOns.length} add-on` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                            <div className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400 tabular-nums mt-0.5">
                              {formatINR(product.price)}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[420px] overflow-y-auto -mx-3 px-3">
                    {filteredCatalog.map((product) => {
                      const attrs = (product.attributesJson ?? {}) as Record<string, unknown>;
                      const unavailable = isRestaurant && normalizeAvailability(attrs.availability) === 'Unavailable';
                      const out = unavailable || (!allowOversell && product.stock <= 0);
                      const inCart = cartQtyMap.get(product.id) ?? 0;
                      const itemAddOns = isFoodService ? parseAddOnsString(attrs.addOns) : [];
                      return (
                        <button
                          key={product.id}
                          type="button"
                          disabled={out}
                          onClick={() => selectProductOrPick(product)}
                          className={`w-full py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                            out ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ProductThumbnail
                              name={product.name}
                              imageUrl={product.imageUrl || mediaMap[String(product.id)]?.imageUrl}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {product.name}
                              </div>
                              <div className="text-[11px] text-slate-400 font-mono truncate">
                                {product.productCode || product.sku}
                                {inventoryEnabled
                                  ? ` · ${product.stock <= 0 ? 'Out' : `${product.stock} ${product.unit}`}`
                                  : product.category
                                  ? ` · ${product.category}`
                                  : ''}
                                {itemAddOns.length > 0 ? ` · +${itemAddOns.length} add-on` : ''}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                              {formatINR(product.price)}
                            </span>
                            {inCart > 0 ? (
                              <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-full bg-blue-600 text-white text-[11px] font-bold tabular-nums">
                                {inCart}
                              </span>
                            ) : (
                              <Plus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT: Customer + Cart + Summary & Payment Checkout */}
        <aside
          id="pos-cart-panel"
          className="xl:col-span-5 bg-white dark:bg-[#111827] border border-slate-200/90 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col xl:sticky xl:top-16"
        >
          {/* Customer Selection with Smart Autocomplete & Duplicate-Safe Creation */}
          <div ref={custWrapRef} className="relative p-3 border-b border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <User className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  ref={customerNameRef}
                  value={customerName}
                  onFocus={() => {
                    setCustQuery(customerName || customerPhone);
                    setCustSearchOpen(true);
                  }}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomerName(v);
                    setMatchedCustomer(null);
                    setCustQuery(v);
                    setCustSearchOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (!custSearchOpen) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setCustHighlightIdx((i) => Math.min(Math.max(custSuggestions.length - 1, 0), i + 1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setCustHighlightIdx((i) => Math.max(0, i - 1));
                    } else if (e.key === 'Enter' && custSuggestions[custHighlightIdx]) {
                      e.preventDefault();
                      const picked = custSuggestions[custHighlightIdx];
                      setMatchedCustomer(picked);
                      setCustomerName(picked.name);
                      setCustomerPhone(picked.phone || '');
                      setCustSearchOpen(false);
                    } else if (e.key === 'Escape') {
                      setCustSearchOpen(false);
                    }
                  }}
                  placeholder="Search or enter name"
                  className="w-full h-9 pl-8 pr-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white dark:focus:bg-slate-900"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <Phone className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    ref={customerPhoneRef}
                    type="tel"
                    value={customerPhone}
                    onFocus={() => {
                      setCustQuery(customerPhone || customerName);
                      setCustSearchOpen(true);
                    }}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCustomerPhone(v);
                      setCustQuery(v);
                      setCustSearchOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (!custSearchOpen) return;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setCustHighlightIdx((i) => Math.min(Math.max(custSuggestions.length - 1, 0), i + 1));
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setCustHighlightIdx((i) => Math.max(0, i - 1));
                      } else if (e.key === 'Enter' && custSuggestions[custHighlightIdx]) {
                        e.preventDefault();
                        const picked = custSuggestions[custHighlightIdx];
                        setMatchedCustomer(picked);
                        setCustomerName(picked.name);
                        setCustomerPhone(picked.phone || '');
                        setCustSearchOpen(false);
                      } else if (e.key === 'Escape') {
                        setCustSearchOpen(false);
                      }
                    }}
                    placeholder="Phone number"
                    className="w-full h-9 pl-8 pr-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 placeholder:font-sans focus:outline-none focus:border-blue-500 focus:bg-white dark:focus:bg-slate-900"
                  />
                  {(lookupLoading || custSearchLoading) && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin absolute right-2 top-1/2 -translate-y-1/2 text-blue-500" />
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setWalkInCustomer();
                    setCustSearchOpen(false);
                  }}
                  className="h-9 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Walk-in
                </button>
              </div>
            </div>

            {/* Customer Autocomplete Dropdown */}
            {custSearchOpen && custQuery.trim().length >= 2 && (
              <div className="absolute left-3.5 right-3.5 top-[52px] z-40 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl overflow-hidden max-h-72 overflow-y-auto">
                {custSearchLoading && (
                  <div className="px-3 py-2 flex items-center gap-2 text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-500" />
                    Searching customers...
                  </div>
                )}
                {custSearchError && (
                  <div className="px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-500/10 border-b border-slate-100 dark:border-slate-800">
                    {custSearchError}
                  </div>
                )}
                {!custSearchLoading && custSuggestions.length === 0 && (
                  <div className="px-3 py-2.5 text-xs text-slate-400 text-center">
                    No matching customer found for &quot;{custQuery}&quot;.
                  </div>
                )}
                {custSuggestions.map((c, idx) => (
                  <button
                    key={c.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setMatchedCustomer(c);
                      setCustomerName(c.name);
                      setCustomerPhone(c.phone || '');
                      setCustSearchOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left border-b border-slate-100 dark:border-slate-800 transition-colors cursor-pointer ${
                      idx === custHighlightIdx
                        ? 'bg-blue-50 dark:bg-blue-500/15'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{c.name}</span>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0">{c.phone || 'No phone'}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400 mt-0.5">
                      {(c.address || c.city) && (
                        <span className="truncate max-w-[180px]">{[c.address, c.city].filter(Boolean).join(', ')}</span>
                      )}
                      {c.udhaarBalance > 0 && (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold tabular-nums">
                          Due {formatINR(c.udhaarBalance)}
                        </span>
                      )}
                      {c.lastInvoice && (
                        <span className="font-mono">
                          Last: {c.lastInvoice.invoiceNumber} ({formatINR(c.lastInvoice.total)})
                        </span>
                      )}
                    </div>
                  </button>
                ))}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setCustSearchOpen(false);
                    setCreateCustError(null);
                    setDuplicateCustPrompt(null);
                    setCreateCustForm({
                      name: customerName.trim(),
                      phone: customerPhone.trim(),
                      address: '',
                      city: '',
                      email: '',
                      gstin: '',
                    });
                    setShowCreateCust(true);
                  }}
                  className="w-full px-3 py-2.5 flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  + Create New Customer
                </button>
              </div>
            )}

            {matchedCustomer && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-50/80 dark:bg-emerald-500/10 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 text-emerald-800 dark:text-emerald-300 min-w-0">
                  <UserCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-semibold truncate">{matchedCustomer.name}</span>
                  {matchedCustomer.udhaarBalance > 0 && (
                    <span className="text-amber-700 dark:text-amber-400 font-semibold tabular-nums">
                      · Due {formatINR(matchedCustomer.udhaarBalance)}
                    </span>
                  )}
                </div>
                {recentInvoices.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                  >
                    <History className="w-3 h-3" />
                    History ({recentInvoices.length})
                  </button>
                )}
              </div>
            )}

            {!matchedCustomer && hasPhoneRef && !lookupLoading && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 px-0.5">
                <span>New customer will be saved automatically with this bill.</span>
                <button
                  type="button"
                  onClick={() => {
                    setCreateCustError(null);
                    setDuplicateCustPrompt(null);
                    setCreateCustForm({
                      name: customerName.trim(),
                      phone: customerPhone.trim(),
                      address: '',
                      city: '',
                      email: '',
                      gstin: '',
                    });
                    setShowCreateCust(true);
                  }}
                  className="text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer whitespace-nowrap"
                >
                  + Add details
                </button>
              </div>
            )}

            {historyOpen && recentInvoices.length > 0 && (
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg max-h-32 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {recentInvoices.map((inv) => (
                  <div key={inv.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                      {inv.invoiceNumber} · {inv.date}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatINR(inv.total, 2)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Cart Items (clean mobile-friendly rows) */}
          <div className="border-b border-slate-100 dark:border-slate-800">
            <div className="px-3 py-2 flex items-center justify-between border-b border-slate-50 dark:border-slate-800/60">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                <ShoppingCart className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Cart</span>
                {cart.length > 0 && (
                  <span className="text-slate-400 font-normal tabular-nums">
                    ({totals.totalUnits} item{totals.totalUnits === 1 ? '' : 's'})
                  </span>
                )}
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setScanCount(0);
                    setLastScanned(null);
                  }}
                  className="text-xs font-medium text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-6 px-3 text-center text-xs text-slate-400">
                Tap products or scan a QR / barcode to add items.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[250px] overflow-y-auto">
                {cart.map((item) => {
                  const lineTotal = item.price * item.qty * (1 - item.discountPct / 100);
                  const key = item.lineKey || String(item.productId);
                  const isExpanded = expandedLineKey === key;
                  return (
                    <div key={key} className="px-3 py-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => setExpandedLineKey(isExpanded ? null : key)}
                            className="text-left w-full cursor-pointer group"
                          >
                            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400">
                              {item.name}
                              {item.variantLabel ? (
                                <span className="ml-1.5 text-[10px] font-medium text-blue-600 dark:text-blue-400">
                                  ({item.variantLabel})
                                </span>
                              ) : null}
                            </div>
                            {Array.isArray(item.customAddOns) && item.customAddOns.length > 0 && (
                              <div className="text-[10px] text-emerald-700 dark:text-emerald-400 truncate">
                                + {item.customAddOns.map((a) => (a.price > 0 ? `${a.name} (₹${a.price})` : a.name)).join(', ')}
                              </div>
                            )}
                            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                              {formatINR(item.price)} · GST {item.gstRate}%
                              {item.batchNumber ? ` · Batch ${item.batchNumber}` : ''}
                              {item.discountPct > 0 ? ` · -${item.discountPct}%` : ''}
                            </div>
                          </button>
                        </div>

                        <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0">
                          <button
                            type="button"
                            onClick={() => updateLineQty(key, item.qty - 1)}
                            aria-label="Decrease quantity"
                            className="w-8 h-8 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            value={item.qty}
                            onChange={(e) => updateLineQty(key, Number(e.target.value))}
                            className="w-9 h-8 text-center font-mono text-xs tabular-nums bg-transparent focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => updateLineQty(key, item.qty + 1)}
                            aria-label="Increase quantity"
                            className="w-8 h-8 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="text-right shrink-0 min-w-[68px]">
                          <div className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                            {formatINR(lineTotal, 2)}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeLine(key)}
                          aria-label={`Remove ${item.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="flex items-center gap-3 pl-0.5 text-[11px] text-slate-500">
                          <label className="inline-flex items-center gap-1.5">
                            <span>Weight ({item.unit || 'u'})</span>
                            <input
                              type="number"
                              min={0.01}
                              step="any"
                              value={item.weightQty ?? 1}
                              onChange={(e) => updateLineWeight(key, Number(e.target.value))}
                              className="w-14 h-7 px-1.5 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-transparent tabular-nums"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1.5">
                            <span>Disc %</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step="any"
                              value={item.discountPct || ''}
                              placeholder="0"
                              onChange={(e) => updateLineDiscount(key, Number(e.target.value))}
                              className="w-14 h-7 px-1.5 text-right font-mono rounded border border-slate-200 dark:border-slate-700 bg-transparent tabular-nums"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Summary & Payment Controls */}
          <div className="p-3 space-y-2.5">
            {/* Additional Charges (placed immediately before Discount) */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/35 px-2.5 py-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Additional Charges
                </span>
                {totals.totalAdditionalCharges > 0 && (
                  <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                    +{formatINR(totals.totalAdditionalCharges, 2)}
                  </span>
                )}
              </div>
              <div className="space-y-1.5 text-xs">
                {[
                  {
                    id: 'packing',
                    label: 'Packing Cost',
                    checked: packingEnabled,
                    onToggle: (next: boolean) => setPackingEnabled(next),
                    value: packingCost,
                    onChange: (val: number) => setPackingCost(Math.max(0, Number.isFinite(val) ? val : 0)),
                  },
                  {
                    id: 'additional',
                    label: 'Additional Cost',
                    checked: additionalEnabled,
                    onToggle: (next: boolean) => setAdditionalEnabled(next),
                    value: additionalCost,
                    onChange: (val: number) => setAdditionalCost(Math.max(0, Number.isFinite(val) ? val : 0)),
                  },
                  {
                    id: 'delivery',
                    label: 'Delivery Cost',
                    checked: deliveryEnabled,
                    onToggle: (next: boolean) => setDeliveryEnabled(next),
                    value: deliveryCost,
                    onChange: (val: number) => setDeliveryCost(Math.max(0, Number.isFinite(val) ? val : 0)),
                  },
                ].map((charge) => (
                  <div key={charge.id} className="flex items-center justify-between gap-2 min-h-[28px]">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={charge.checked}
                        onChange={(e) => charge.onToggle(e.target.checked)}
                        className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      />
                      <span className="font-medium">{charge.label}</span>
                    </label>
                    {charge.checked ? (
                      <div className="relative flex items-center">
                        <span className="absolute left-2 text-[11px] font-mono text-slate-400 pointer-events-none">₹</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          inputMode="decimal"
                          value={charge.value === 0 ? '' : charge.value}
                          placeholder="0"
                          aria-label={`${charge.label} amount`}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              charge.onChange(0);
                              return;
                            }
                            const num = Number(raw);
                            if (Number.isFinite(num) && num >= 0) {
                              charge.onChange(num);
                            }
                          }}
                          className="w-24 h-7 pl-5 pr-2 text-right font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    ) : (
                      <span className="text-[11px] font-mono text-slate-400 pr-1">—</span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 pb-1 border-b border-dashed border-slate-200 dark:border-slate-800">
                <span>Discount (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={billDiscount || ''}
                  placeholder="0"
                  onChange={(e) => setBillDiscount(Math.max(0, Number(e.target.value) || 0))}
                  className="w-24 h-7 px-2 text-right font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-xs tabular-nums focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex justify-between text-slate-500 dark:text-slate-400">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{formatINR(totals.subtotalBeforeDiscount, 2)}</span>
              </div>
              {packingEnabled && (
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Packing Cost</span>
                  <span className="font-mono tabular-nums">{formatINR(totals.packingCost, 2)}</span>
                </div>
              )}
              {additionalEnabled && (
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Additional Cost</span>
                  <span className="font-mono tabular-nums">{formatINR(totals.additionalCost, 2)}</span>
                </div>
              )}
              {deliveryEnabled && (
                <div className="flex justify-between text-slate-600 dark:text-slate-300">
                  <span>Delivery Cost</span>
                  <span className="font-mono tabular-nums">{formatINR(totals.deliveryCost, 2)}</span>
                </div>
              )}
              {totals.discount > 0 && (
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">-{formatINR(totals.discount, 2)}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <button
                  type="button"
                  onClick={() => setTaxType((t) => (t === 'INTRA' ? 'INTER' : 'INTRA'))}
                  className="hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer underline-offset-2 hover:underline"
                >
                  GST ({taxType === 'INTER' ? 'IGST' : 'CGST+SGST'})
                </button>
                <span className="font-mono tabular-nums">{formatINR(totals.gst, 2)}</span>
              </div>
              {Math.abs(totals.roundOff) > 0.001 && (
                <div className="flex justify-between text-slate-400">
                  <span>Round-off</span>
                  <span className="font-mono tabular-nums">
                    {totals.roundOff > 0 ? `+${formatINR(totals.roundOff, 2)}` : formatINR(totals.roundOff, 2)}
                  </span>
                </div>
              )}
              <div className="flex justify-between items-baseline pt-2 border-t border-slate-100 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Grand Total
                </span>
                <span className="font-headline text-xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
                  {formatINR(totals.grandTotal, 2)}
                </span>
              </div>
              <div className="flex justify-between text-slate-500 dark:text-slate-400 pt-1">
                <span>Amount Paid</span>
                <span className="font-mono font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatINR(paymentPreview.amountPaid, 2)}
                </span>
              </div>
              <div className="flex justify-between text-slate-500 dark:text-slate-400">
                <span>Balance Due</span>
                <span
                  className={`font-mono font-medium tabular-nums ${
                    paymentPreview.balanceDue > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {formatINR(paymentPreview.balanceDue, 2)}
                </span>
              </div>
            </div>

            {/* Clean Payment Mode Selection */}
            <div ref={paymentSectionRef} tabIndex={-1} className="space-y-2.5 focus:outline-none">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Payment Method
                </span>
                <button
                  type="button"
                  onClick={() => setShowMorePayments((v) => !v)}
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  {showMorePayments ? 'Fewer options' : 'Split / Online'}
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {PRIMARY_PAYMENT_MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    onClick={() => setMode(m.value)}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                      mode === m.value
                        ? 'bg-slate-900 dark:bg-blue-600 text-white border-transparent'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {(showMorePayments || mode === 'Online' || mode === 'Split Payment') && (
                <div className="grid grid-cols-2 gap-1.5">
                  {EXTRA_PAYMENT_MODES.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => {
                        setMode(m.value);
                        if (
                          m.value === 'Split Payment' &&
                          splitPayments.every((p) => p.amount === 0) &&
                          totals.grandTotal > 0
                        ) {
                          const half = Number((totals.grandTotal / 2).toFixed(2));
                          setSplitPayments([
                            { mode: 'Cash', amount: half },
                            { mode: 'UPI', amount: Number((totals.grandTotal - half).toFixed(2)) },
                          ]);
                        }
                      }}
                      className={`min-h-[38px] rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                        mode === m.value
                          ? 'bg-slate-900 dark:bg-blue-600 text-white border-transparent'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}

              {(mode === 'UPI' || mode === 'Card' || mode === 'Online') && (
                <input
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder="Optional UTR / reference number"
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs font-mono"
                />
              )}

              {mode === 'Split Payment' && (
                <div className="space-y-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                  {splitPayments.map((part, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <select
                        value={part.mode}
                        onChange={(e) =>
                          updateSplitRow(idx, { mode: e.target.value as SplitPaymentPart['mode'] })
                        }
                        className="h-8 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs"
                      >
                        {(['Cash', 'UPI', 'Card', 'Online', 'Credit'] as const).map((pm) => (
                          <option key={pm} value={pm}>
                            {pm}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={part.amount || ''}
                        placeholder="Amount"
                        onChange={(e) => updateSplitRow(idx, { amount: Number(e.target.value) || 0 })}
                        className="flex-1 h-8 px-2 text-right font-mono text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] tabular-nums"
                      />
                      {splitPayments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setSplitPayments((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="flex items-center justify-between text-[11px] pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setSplitPayments((prev) => [
                          ...prev,
                          { mode: 'Card', amount: Math.max(0, splitRemaining) },
                        ])
                      }
                      className="text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                    >
                      + Add payment
                    </button>
                    <span
                      className={`font-mono font-semibold tabular-nums ${
                        Math.abs(splitRemaining) <= 0.05
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {Math.abs(splitRemaining) <= 0.05
                        ? 'Balanced'
                        : `Rem: ${formatINR(splitRemaining, 2)}`}
                    </span>
                  </div>
                </div>
              )}

              {needsCustomerForCredit && !hasCustomerRef && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Enter a customer phone number above to record Credit.
                </p>
              )}
            </div>

            {/* Generate Invoice CTA */}
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleCheckout()}
              className="w-full h-12 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              {isOnline
                ? `Generate Invoice · ${formatINR(totals.grandTotal, 2)}`
                : `Queue Offline · ${formatINR(totals.grandTotal, 2)}`}
            </button>
          </div>
        </aside>
      </div>

      {/* Mobile floating jump-to-cart bar above bottom navigation */}
      {cart.length > 0 && (
        <div className="xl:hidden fixed bottom-[68px] inset-x-4 z-20">
          <button
            type="button"
            onClick={() => {
              document.getElementById('pos-cart-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="w-full h-11 px-4 rounded-xl bg-slate-900 dark:bg-blue-600 text-white shadow-lg flex items-center justify-between text-xs font-semibold cursor-pointer"
          >
            <span className="tabular-nums">
              {totals.totalUnits} item{totals.totalUnits === 1 ? '' : 's'} in cart
            </span>
            <span className="font-mono tabular-nums">
              View Bill · {formatINR(totals.grandTotal, 2)}
            </span>
          </button>
        </div>
      )}

      {/* Continuous QR / Barcode Camera Scanner Modal */}
      <QRScannerModal
        open={scannerOpen}
        title="Scan Product QR / Barcode"
        subtitle="Scan continuously to build the bill. Duplicate reads pause briefly."
        continuous
        allowContinuousToggle
        lastScanned={lastScanned}
        scanCount={scanCount}
        scanError={scanError}
        onClose={() => setScannerOpen(false)}
        onScan={(code) => {
          void resolveScannedCode(code, true);
        }}
      />

      {/* Keyboard Shortcuts Modal */}
      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setRecordingKey(null);
              setShortcutsOpen(false);
            }
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-sb-modal">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
                  POS Keyboard Shortcuts
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRecordingKey(null);
                  setShortcutsOpen(false);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-2.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any shortcut badge and press a key combination to rebind it.
              </p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {SHORTCUT_LABELS.map(({ key, label }) => (
                  <div key={key} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{label}</span>
                    <button
                      type="button"
                      onClick={() => setRecordingKey(key)}
                      className={`px-2.5 py-1 rounded-md font-mono text-[11px] border cursor-pointer transition-colors ${
                        recordingKey === key
                          ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/20 text-blue-600 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {recordingKey === key ? 'Press key...' : draftShortcuts[key]}
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setRecordingKey(null);
                    setDraftShortcuts(DEFAULT_SHORTCUTS);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  Reset defaults
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingKey(null);
                      setShortcutsOpen(false);
                    }}
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingShortcuts}
                    onClick={() => void handleSaveShortcuts()}
                    className="h-9 px-4 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {savingShortcuts && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Shortcuts
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Inline Create New Customer Modal (with transaction-safe duplicate check) */}
      {showCreateCust && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowCreateCust(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-3.5 text-xs animate-sb-modal">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-sm font-bold text-slate-900 dark:text-white">
                Create New Customer
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateCust(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {duplicateCustPrompt ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-1.5">
                  <div className="font-semibold text-amber-800 dark:text-amber-300">
                    Customer with this phone number already exists
                  </div>
                  <div className="text-slate-800 dark:text-slate-200 font-semibold text-sm">
                    {duplicateCustPrompt.name}
                  </div>
                  <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    {duplicateCustPrompt.phone}
                    {duplicateCustPrompt.address ? ` · ${duplicateCustPrompt.address}` : ''}
                    {duplicateCustPrompt.city ? `, ${duplicateCustPrompt.city}` : ''}
                  </div>
                  {duplicateCustPrompt.udhaarBalance > 0 && (
                    <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                      Outstanding balance: {formatINR(duplicateCustPrompt.udhaarBalance)}
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setDuplicateCustPrompt(null)}
                    className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 font-medium cursor-pointer"
                  >
                    Edit Phone
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMatchedCustomer(duplicateCustPrompt);
                      setCustomerName(duplicateCustPrompt.name);
                      setCustomerPhone(duplicateCustPrompt.phone || '');
                      setDuplicateCustPrompt(null);
                      setShowCreateCust(false);
                    }}
                    className="flex-1 h-9 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer"
                  >
                    Use Existing Customer
                  </button>
                </div>
              </div>
            ) : (
              <form
                className="space-y-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!createCustForm.name.trim()) return;
                  setCreateCustBusy(true);
                  setCreateCustError(null);
                  try {
                    const res = await authFetch('/api/customers', {
                      method: 'POST',
                      body: JSON.stringify({
                        name: createCustForm.name.trim(),
                        phone: createCustForm.phone.trim(),
                        address: createCustForm.address.trim(),
                        city: createCustForm.city.trim(),
                        email: createCustForm.email.trim(),
                        gstin: createCustForm.gstin.trim().toUpperCase(),
                      }),
                    });
                    const json = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      setCreateCustError(json?.error || 'Could not save customer.');
                      return;
                    }
                    if (json.duplicate && json.customer) {
                      setDuplicateCustPrompt(json.customer as CustomerSuggestion);
                      return;
                    }
                    const saved = json.customer as Customer;
                    setMatchedCustomer(saved);
                    setCustomerName(saved.name);
                    setCustomerPhone(saved.phone || '');
                    setShowCreateCust(false);
                    onCustomerCreated?.();
                  } catch {
                    setCreateCustError('Network error while saving customer.');
                  } finally {
                    setCreateCustBusy(false);
                  }
                }}
              >
                {createCustError && (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400">
                    {createCustError}
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Name *</label>
                    <input
                      required
                      value={createCustForm.name}
                      onChange={(e) => setCreateCustForm({ ...createCustForm, name: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Phone</label>
                    <input
                      type="tel"
                      value={createCustForm.phone}
                      onChange={(e) => setCreateCustForm({ ...createCustForm, phone: e.target.value })}
                      placeholder="10-digit mobile"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Address</label>
                  <input
                    value={createCustForm.address}
                    onChange={(e) => setCreateCustForm({ ...createCustForm, address: e.target.value })}
                    placeholder="Street / area"
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">City</label>
                    <input
                      value={createCustForm.city}
                      onChange={(e) => setCreateCustForm({ ...createCustForm, city: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">GSTIN</label>
                    <input
                      value={createCustForm.gstin}
                      onChange={(e) => setCreateCustForm({ ...createCustForm, gstin: e.target.value.toUpperCase() })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs font-mono"
                    />
                  </div>
                </div>
                <div>
                  <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Email</label>
                  <input
                    type="email"
                    value={createCustForm.email}
                    onChange={(e) => setCreateCustForm({ ...createCustForm, email: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCreateCust(false)}
                    className="h-9 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={createCustBusy}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {createCustBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Customer
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Quick Variant / Batch Picker Modal */}
      {pickerProduct && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPickerProduct(null);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-4 space-y-3 animate-sb-modal">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {pickerProduct.name}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Select a variant or batch to add to this bill
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerProduct(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pickerProduct.variants && pickerProduct.variants.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Variants</div>
                <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {pickerProduct.variants.map((v) => {
                    const out = !allowOversell && v.stock <= 0;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        disabled={out}
                        onClick={() => {
                          addToCart(pickerProduct, v);
                          setPickerProduct(null);
                          setQuery('');
                        }}
                        className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">{v.label}</div>
                          <div className="font-mono text-[10px] text-slate-400">{v.sku}</div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-xs font-bold">{formatINR(v.price)}</div>
                          <div className={`text-[10px] ${v.stock <= 0 ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                            {v.stock <= 0 ? 'Out' : `${v.stock} in stock`}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {pickerProduct.batches && pickerProduct.batches.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">Batches</div>
                <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {pickerProduct.batches.map((b) => {
                    const out = !allowOversell && b.quantity <= 0;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        disabled={out}
                        onClick={() => {
                          addToCart(pickerProduct, undefined, b);
                          setPickerProduct(null);
                          setQuery('');
                        }}
                        className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <div>
                          <div className="text-xs font-semibold font-mono text-slate-900 dark:text-white">{b.batchNumber}</div>
                          <div className="text-[10px] text-slate-400">
                            {b.expiryDate ? `Exp: ${b.expiryDate}` : 'No expiry'}
                            {b.status ? ` · ${b.status}` : ''}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-xs font-bold">{formatINR(b.sellingPrice || pickerProduct.price)}</div>
                          <div className={`text-[10px] ${b.quantity <= 0 ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                            {b.quantity <= 0 ? 'Empty' : `${b.quantity} qty`}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                addToCart(pickerProduct);
                setPickerProduct(null);
                setQuery('');
              }}
              className="w-full h-8 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Add base product ({formatINR(pickerProduct.price)})
            </button>
          </div>
        </div>
      )}
      {/* Restaurant Menu Add-on Picker Modal */}
      {addOnPickerProduct && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAddOnPickerProduct(null);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-sm p-4 space-y-3 animate-sb-modal">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-headline text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {addOnPickerProduct.name}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Base price: {formatINR(addOnPickerProduct.price)} · Optional add-ons
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddOnPickerProduct(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg max-h-56 overflow-y-auto">
              {parseAddOnsString((addOnPickerProduct.attributesJson as Record<string, unknown> | undefined)?.addOns).map(
                (opt) => {
                  const checked = selectedAddOns.some((a) => a.name.toLowerCase() === opt.name.toLowerCase());
                  return (
                    <label
                      key={opt.name}
                      className="flex items-center justify-between px-3 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedAddOns((prev) =>
                              checked
                                ? prev.filter((a) => a.name.toLowerCase() !== opt.name.toLowerCase())
                                : [...prev, opt]
                            )
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span className="font-medium text-slate-800 dark:text-slate-100">{opt.name}</span>
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {opt.price > 0 ? `+${formatINR(opt.price)}` : 'Free'}
                      </span>
                    </label>
                  );
                }
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  addToCart(addOnPickerProduct, undefined, undefined, []);
                  setAddOnPickerProduct(null);
                  setSelectedAddOns([]);
                  setQuery('');
                }}
                className="flex-1 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Skip add-ons
              </button>
              <button
                type="button"
                onClick={() => {
                  addToCart(addOnPickerProduct, undefined, undefined, selectedAddOns);
                  setAddOnPickerProduct(null);
                  setSelectedAddOns([]);
                  setQuery('');
                }}
                className="flex-1 h-9 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer"
              >
                Add ·{' '}
                {formatINR(
                  addOnPickerProduct.price + selectedAddOns.reduce((s, a) => s + (Number(a.price) || 0), 0)
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
