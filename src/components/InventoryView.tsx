import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Minus,
  Package,
  Pencil,
  Plus,
  QrCode,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { Product, StockMovement } from '../types';
import {
  downloadInventoryTemplate,
  exportInventoryExcel,
  parseInventoryFile,
  type ParsedProductRow,
} from '../utils/excel';
import { formatDateTime, formatINR } from '../utils/format';
import {
  buildQRPayload,
  getAllProductMedia,
  getProductMedia,
  isValidImageUrl,
  saveProductMedia,
} from '../utils/productMedia';
import {
  ConfirmDialog,
  EmptyState,
  PageHeader,
  PaginationBar,
  ProductThumbnail,
  QRCodeImage,
  StatusBadge,
} from './ui/Primitives';
import { SmartImportModal } from './SmartImportModal';
import { BatchesExpiryPanel, VariantsQuickPanel } from './IndustryCatalogPanels';
import {
  formatAddOnsString,
  getIndustryExcelSchema,
  getTemplateFilename,
  isFoodServiceType,
  isRestaurantType,
  normalizeAvailability,
  normalizeItemType,
  parseAddOnsString,
} from '../config/industrySchemas';

export interface ProductDeleteReport {
  ok: boolean;
  deletionType: 'SINGLE' | 'BULK_DELETE' | 'DELETE_ALL';
  totalRequested: number;
  permanentlyDeleted: number;
  archived: number;
  alreadyArchived: number;
  failed: Array<{ id: number; productCode?: string; name?: string; reason: string }>;
}

interface InventoryViewProps {
  products: Product[];
  stockMovements: StockMovement[];
  activeBranchId?: number;
  branches?: Array<{ id: number; name: string }>;
  consolidatedMode?: boolean;
  businessName?: string;
  nextProductSeq?: number;
  userRole: string;
  businessType?: string;
  inventoryEnabled?: boolean;
  onAdjustStock: (productId: number, delta: number, reason?: string) => Promise<void>;
  onAddProduct: (product: Omit<Product, 'id' | 'productCode' | 'soldToday' | 'revenueToday'>) => Promise<void>;
  onUpdateProduct: (id: number, patch: Partial<Product>) => Promise<void>;
  onArchiveProduct: (id: number) => Promise<void>;
  onBulkDeleteProducts?: (productIds: number[]) => Promise<ProductDeleteReport>;
  onDeleteAllProducts?: (confirmation: string) => Promise<ProductDeleteReport>;
  onRefresh?: () => void;
  onImportProducts: (
    rows: ParsedProductRow[],
    updateExisting: boolean
  ) => Promise<{
    imported: number;
    updated: number;
    skipped: number;
    qrGenerated?: number;
    qrPreserved?: number;
    generatedPids?: string[];
    errors: string[];
  }>;
}

const EMPTY_FORM = {
  sku: '',
  barcode: '',
  hsnCode: '',
  name: '',
  category: 'General',
  subCategory: '',
  price: 100,
  mrp: 0,
  cost: 0,
  gstRate: 5,
  stock: 0,
  reorderLevel: 10,
  unit: 'pcs',
  description: '',
  designNo: '',
  size: '',
  color: '',
  fabric: '',
  itemType: 'Veg' as 'Veg' | 'Non-Veg' | 'Egg' | 'Other',
  portionSize: '',
  prepNotes: '',
  addOnsText: '',
  availability: 'Available' as 'Available' | 'Unavailable',
  flavour: '',
  weightSize: '',
  batchNumber: '',
  expiryDate: '',
  imageUrl: '',
  qrPayloadType: 'sku' as 'sku' | 'url' | 'json',
  qrCustomNote: '',
};

const PAGE_SIZE = 15;

export function InventoryView({
  products,
  stockMovements,
  activeBranchId,
  branches = [],
  consolidatedMode = false,
  businessName,
  nextProductSeq: initialNextSeq,
  userRole,
  businessType,
  inventoryEnabled = true,
  onAdjustStock,
  onAddProduct,
  onUpdateProduct,
  onArchiveProduct,
  onBulkDeleteProducts,
  onDeleteAllProducts,
  onImportProducts,
  onRefresh,
}: InventoryViewProps) {
  const isBillingOnly = !inventoryEnabled;
  const isRestaurant = isRestaurantType(businessType);
  const isBakery = businessType === 'bakery';
  const isClothing = businessType === 'clothing';
  const isGiftShop = businessType === 'gift_shop';
  const isGrocery = businessType === 'grocery';
  const isRestaurantLike = isFoodServiceType(businessType);
  const schema = useMemo(() => getIndustryExcelSchema(businessType), [businessType]);
  const templateFilename = useMemo(
    () => getTemplateFilename(businessType, inventoryEnabled),
    [businessType, inventoryEnabled]
  );

  const catalogTitle = isBillingOnly ? schema.catalogTitleBillingOnly : schema.catalogTitleStock;
  const catalogSubtitle = isBillingOnly ? schema.catalogSubtitleBillingOnly : schema.catalogSubtitleStock;

  const makeDefaultForm = () => ({
    ...EMPTY_FORM,
    category: schema.suggestedCategories[0] || 'General',
    unit: isRestaurant ? 'Plate' : isBakery ? 'pcs' : businessType === 'wholesale' ? 'box' : 'pcs',
  });

  const [tab, setTab] = useState<'catalog' | 'variants' | 'batches' | 'ledger'>('catalog');
  const [showSmartImport, setShowSmartImport] = useState(false);
  const [industryCaps, setIndustryCaps] = useState<{
    supportsVariants: boolean;
    supportsBatches: boolean;
  }>({
    supportsVariants: !isRestaurantLike && (isClothing || businessType === 'ecommerce'),
    supportsBatches: Boolean(inventoryEnabled && isGrocery),
  });

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await authFetch('/api/industry/profile');
        if (!res.ok || !active) return;
        const json = await res.json();
        const caps = json?.capabilities ?? {};
        const hasVariantProds = products.some((p) => p.hasVariants);
        const hasBatchProds = products.some((p) => p.trackBatches);
        setIndustryCaps({
          supportsVariants: isRestaurantLike
            ? hasVariantProds
            : Boolean(caps.supportsVariants || hasVariantProds),
          supportsBatches: inventoryEnabled
            ? Boolean(caps.supportsBatches || caps.supportsExpiry || hasBatchProds)
            : false,
        });
      } catch {
        // keep safe defaults
      }
    })();
    return () => {
      active = false;
    };
  }, [products.length, isRestaurantLike, inventoryEnabled]);

  const [query, setQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');
  const [availFilter, setAvailFilter] = useState<'all' | 'Available' | 'Unavailable'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'price' | 'stock' | 'pid' | 'sku'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const [showAdd, setShowAdd] = useState(false);
  const [editTarget, setEditTarget] = useState<Product | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Product | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [mediaVersion, setMediaVersion] = useState(0);
  const [nextPidPreview, setNextPidPreview] = useState<string>('');
  const [nextSeqLive, setNextSeqLive] = useState<number>(Math.max(1, initialNextSeq ?? products.length + 1));

  const [form, setForm] = useState(EMPTY_FORM);

  // Import state
  const fileRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [importRows, setImportRows] = useState<ParsedProductRow[]>([]);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [importResult, setImportResult] = useState<{
    imported: number;
    updated: number;
    skipped: number;
    conflicts?: number;
    qrGenerated?: number;
    qrPreserved?: number;
    generatedPids?: string[];
    errors: string[];
  } | null>(null);
  const [importing, setImporting] = useState(false);

  const refreshNextPid = async () => {
    try {
      const res = await authFetch('/api/products/next-pid');
      if (!res.ok) return null;
      const json = await res.json();
      if (json?.nextProductSeq) setNextSeqLive(Number(json.nextProductSeq));
      if (json?.nextPid) setNextPidPreview(String(json.nextPid));
      return Number(json?.nextProductSeq ?? 0) || null;
    } catch {
      return null;
    }
  };

  const [showBulkDelete, setShowBulkDelete] = useState(false);
  const [showDeleteAll, setShowDeleteAll] = useState(false);
  const [deleteAllConfirmText, setDeleteAllConfirmText] = useState('');
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [deleteReport, setDeleteReport] = useState<ProductDeleteReport | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [selectNotice, setSelectNotice] = useState<string | null>(null);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  const canManage = ['Owner', 'Business Owner', 'Store Manager', 'Branch Manager', 'Inventory Clerk', 'Inventory Manager'].includes(userRole);
  const canArchive = ['Owner', 'Business Owner', 'Store Manager', 'Branch Manager'].includes(userRole);
  const isOwner = ['Owner', 'Business Owner'].includes(userRole);
  const mediaMap = useMemo(() => getAllProductMedia(), [products.length, mediaVersion]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const activeIdSet = new Set(products.map((p) => p.id));
      let changed = false;
      const next = new Set<number>();
      prev.forEach((id) => {
        if (activeIdSet.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [products]);

  const productById = useMemo(() => {
    const map = new Map<number, Product>();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter((p) => {
      const attrs = (p.attributesJson ?? {}) as Record<string, unknown>;
      const qMatch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.productCode || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        String(attrs.subCategory ?? '').toLowerCase().includes(q) ||
        String(attrs.designNo ?? '').toLowerCase().includes(q) ||
        String(attrs.flavour ?? '').toLowerCase().includes(q) ||
        (p.color || '').toLowerCase().includes(q) ||
        (p.size || '').toLowerCase().includes(q) ||
        p.hsnCode.toLowerCase().includes(q);
      const sMatch = !inventoryEnabled
        ? true
        : stockFilter === 'all'
        ? true
        : stockFilter === 'out'
        ? p.stock === 0
        : p.stock > 0 && p.stock <= p.reorderLevel;
      const itemAvail = normalizeAvailability(attrs.availability);
      const aMatch = !isRestaurant || availFilter === 'all' ? true : itemAvail === availFilter;
      return qMatch && sMatch && aMatch;
    });
    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'price') cmp = a.price - b.price;
      else if (sortBy === 'stock') cmp = a.stock - b.stock;
      else if (sortBy === 'pid') cmp = (a.productCode || '').localeCompare(b.productCode || '');
      else if (sortBy === 'sku') cmp = (a.sku || '').localeCompare(b.sku || '');
      else cmp = a.name.localeCompare(b.name);
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [products, query, stockFilter, availFilter, sortBy, sortDir, inventoryEnabled, isRestaurant]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const stats = useMemo(() => {
    return {
      totalSkus: products.length,
      stockValue: products.reduce((acc, p) => acc + p.stock * p.cost, 0),
      lowCount: products.filter((p) => p.stock > 0 && p.stock <= p.reorderLevel).length,
      outCount: products.filter((p) => p.stock === 0).length,
    };
  }, [products]);

  const toggleSort = (col: 'name' | 'price' | 'stock' | 'pid' | 'sku') => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const openEdit = (p: Product) => {
    const meta = getProductMedia(p.id);
    const attrs = (p.attributesJson ?? {}) as Record<string, unknown>;
    setFormError(null);
    setEditTarget(p);
    setForm({
      sku: p.sku || '',
      barcode: p.barcode ?? '',
      hsnCode: p.hsnCode || '',
      name: p.name,
      category: p.category || schema.suggestedCategories[0] || 'General',
      subCategory: String(attrs.subCategory ?? ''),
      price: p.price,
      mrp: p.mrp ?? p.price,
      cost: p.cost ?? 0,
      gstRate: p.gstRate ?? 5,
      stock: p.stock,
      reorderLevel: p.reorderLevel ?? 10,
      unit: p.unit || (isRestaurant ? 'Plate' : 'pcs'),
      description: p.description || '',
      designNo: String(attrs.designNo ?? ''),
      size: p.size || '',
      color: p.color || '',
      fabric: String(attrs.fabric ?? p.fabric ?? ''),
      itemType: normalizeItemType(attrs.itemType),
      portionSize: String(attrs.portionSize ?? ''),
      prepNotes: String(attrs.prepNotes ?? ''),
      addOnsText: formatAddOnsString(attrs.addOns),
      availability: normalizeAvailability(attrs.availability),
      flavour: String(attrs.flavour ?? ''),
      weightSize: String(attrs.weightSize ?? ''),
      batchNumber: String(attrs.batchNumber ?? ''),
      expiryDate: String(attrs.expiryDate ?? ''),
      imageUrl: meta.imageUrl ?? p.imageUrl ?? '',
      qrPayloadType: meta.qrPayloadType ?? 'sku',
      qrCustomNote: meta.qrCustomNote ?? '',
    });
  };

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new window.Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const max = 256;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setForm((prev) => ({ ...prev, imageUrl: canvas.toDataURL('image/webp', 0.8) }));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const mergedAttrs: Record<string, unknown> = {
        ...((editTarget?.attributesJson as Record<string, unknown> | undefined) ?? {}),
      };
      if (isRestaurant) {
        if (form.subCategory.trim()) mergedAttrs.subCategory = form.subCategory.trim();
        else delete mergedAttrs.subCategory;
        mergedAttrs.itemType = form.itemType;
        if (form.portionSize.trim()) mergedAttrs.portionSize = form.portionSize.trim();
        else delete mergedAttrs.portionSize;
        if (form.prepNotes.trim()) mergedAttrs.prepNotes = form.prepNotes.trim();
        else delete mergedAttrs.prepNotes;
        const parsedAddOns = parseAddOnsString(form.addOnsText);
        if (parsedAddOns.length > 0) mergedAttrs.addOns = parsedAddOns;
        else delete mergedAttrs.addOns;
        mergedAttrs.availability = form.availability;
      } else if (isBakery) {
        if (form.flavour.trim()) mergedAttrs.flavour = form.flavour.trim();
        else delete mergedAttrs.flavour;
        if (form.weightSize.trim()) mergedAttrs.weightSize = form.weightSize.trim();
        else delete mergedAttrs.weightSize;
        mergedAttrs.itemType = form.itemType;
        mergedAttrs.availability = form.availability;
      } else if (isClothing) {
        if (form.designNo.trim()) mergedAttrs.designNo = form.designNo.trim();
        else delete mergedAttrs.designNo;
        if (form.fabric.trim()) mergedAttrs.fabric = form.fabric.trim();
        else delete mergedAttrs.fabric;
      } else if (isGiftShop) {
        if (form.designNo.trim()) mergedAttrs.designNo = form.designNo.trim();
        else delete mergedAttrs.designNo;
      } else if (isGrocery) {
        if (form.batchNumber.trim()) mergedAttrs.batchNumber = form.batchNumber.trim();
        else delete mergedAttrs.batchNumber;
        if (form.expiryDate.trim()) mergedAttrs.expiryDate = form.expiryDate.trim();
        else delete mergedAttrs.expiryDate;
      }

      const payload: Omit<Product, 'id' | 'productCode' | 'soldToday' | 'revenueToday'> = {
        sku: form.sku.trim().toUpperCase(),
        barcode: form.barcode.trim(),
        hsnCode: form.hsnCode.trim(),
        name: form.name.trim(),
        category: form.category.trim() || schema.suggestedCategories[0] || 'General',
        price: Number(form.price) || 0,
        mrp: Number(form.mrp) > 0 ? Number(form.mrp) : Number(form.price) || 0,
        cost: Number(form.cost) || 0,
        gstRate: Number(form.gstRate) || 0,
        stock: inventoryEnabled ? Math.max(0, Math.floor(Number(form.stock) || 0)) : 0,
        reorderLevel: inventoryEnabled ? Math.max(0, Math.floor(Number(form.reorderLevel) || 0)) : 0,
        unit: form.unit.trim() || (isRestaurant ? 'Plate' : 'pcs'),
        description: form.description.trim(),
        size: isRestaurantLike ? '' : form.size.trim(),
        color: isRestaurantLike ? '' : form.color.trim(),
        fabric: isClothing ? form.fabric.trim() : '',
        industryKey: businessType || 'general_retail',
        isMenuItem: isRestaurantLike,
        attributesJson: mergedAttrs,
        imageUrl: form.imageUrl.trim() || undefined,
      };

      if (editTarget) {
        await onUpdateProduct(editTarget.id, {
          name: payload.name,
          sku: payload.sku,
          barcode: payload.barcode,
          hsnCode: payload.hsnCode,
          category: payload.category,
          price: payload.price,
          mrp: payload.mrp,
          cost: payload.cost,
          gstRate: payload.gstRate,
          reorderLevel: payload.reorderLevel,
          unit: payload.unit,
          description: payload.description,
          size: payload.size,
          color: payload.color,
          fabric: payload.fabric,
          industryKey: payload.industryKey,
          isMenuItem: payload.isMenuItem,
          attributesJson: payload.attributesJson,
          imageUrl: payload.imageUrl,
        });
        saveProductMedia(editTarget.id, {
          imageUrl: form.imageUrl.trim() || undefined,
          qrPayloadType: form.qrPayloadType,
          qrCustomNote: form.qrCustomNote.trim() || undefined,
        });
        setMediaVersion((v) => v + 1);
        setEditTarget(null);
      } else {
        await onAddProduct(payload);
        setShowAdd(false);
      }
      setForm(makeDefaultForm());
    } catch (err) {
      setFormError(err instanceof Error ? err.message : `Failed to save ${schema.itemNounSingular.toLowerCase()}.`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdjust = async (id: number, delta: number) => {
    setBusyId(id);
    try {
      await onAdjustStock(id, delta, delta > 0 ? 'Quick restock' : 'Quick stock deduction');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    setBusyId(archiveTarget.id);
    try {
      await onArchiveProduct(archiveTarget.id);
      setArchiveTarget(null);
    } finally {
      setBusyId(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportResult(null);
    const liveSeq = (await refreshNextPid()) ?? nextSeqLive;
    const existingPids = new Map<string, string>();
    const existingPidMeta = new Map<string, { productCode: string; name: string; sku: string; designNo?: string }>();
    const existingSkus = new Map<string, string>();
    for (const p of products) {
      if (p.productCode) {
        const key = p.productCode.toUpperCase();
        existingPids.set(key, p.productCode);
        const designNo = String((p.attributesJson as Record<string, unknown> | undefined)?.designNo ?? '').trim();
        existingPidMeta.set(key, {
          productCode: p.productCode,
          name: p.name,
          sku: p.sku || '',
          designNo: designNo || undefined,
        });
      }
      if (p.sku) existingSkus.set(p.sku.toUpperCase(), p.productCode);
    }
    try {
      const { rows, errors } = await parseInventoryFile(file, {
        existingPids,
        existingPidMeta,
        existingSkus,
        nextProductSeq: liveSeq,
        businessType,
        inventoryEnabled,
      });
      setImportRows(rows);
      setImportErrors(errors);
    } catch (err) {
      setImportRows([]);
      setImportErrors([err instanceof Error ? err.message : 'Failed to parse file.']);
    }
  };

  const handleRunImport = async () => {
    const validRows = importRows.filter((r) => !r.error);
    if (validRows.length === 0) return;
    setImporting(true);
    try {
      const res = await onImportProducts(validRows, updateExisting);
      setImportResult(res);
    } catch (err) {
      setImportErrors([err instanceof Error ? err.message : 'Import failed.']);
    } finally {
      setImporting(false);
    }
  };

  const allPageSelected =
    paginated.length > 0 && paginated.every((p) => selectedIds.has(p.id));
  const somePageSelected =
    paginated.some((p) => selectedIds.has(p.id)) && !allPageSelected;
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((p) => selectedIds.has(p.id));

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = somePageSelected;
    }
  }, [somePageSelected]);

  const togglePageSelect = () => {
    setSelectNotice(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        paginated.forEach((p) => next.delete(p.id));
      } else {
        paginated.forEach((p) => next.add(p.id));
      }
      return next;
    });
  };

  const selectAllMatching = () => {
    setSelectNotice(null);
    setSelectedIds(new Set(filtered.map((p) => p.id)));
  };

  const clearSelection = () => {
    setSelectNotice(null);
    setSelectedIds(new Set());
  };

  const handleConfirmBulkDelete = async () => {
    if (!onBulkDeleteProducts || selectedIds.size === 0 || bulkDeleting) return;
    setBulkDeleting(true);
    setDeleteError(null);
    try {
      const ids = Array.from(selectedIds);
      const report = await onBulkDeleteProducts(ids);
      setDeleteReport(report);
      setSelectedIds(new Set());
      setShowBulkDelete(false);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Bulk product deletion failed.');
      setShowBulkDelete(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleConfirmDeleteAll = async () => {
    if (!onDeleteAllProducts || deleteAllConfirmText !== 'DELETE ALL PRODUCTS' || bulkDeleting) return;
    setBulkDeleting(true);
    setDeleteError(null);
    try {
      const report = await onDeleteAllProducts(deleteAllConfirmText);
      setDeleteReport(report);
      setSelectedIds(new Set());
      setDeleteAllConfirmText('');
      setShowDeleteAll(false);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete all products.');
      setShowDeleteAll(false);
    } finally {
      setBulkDeleting(false);
    }
  };

  const drawerOpen = showAdd || Boolean(editTarget);
  const previewMargin =
    form.price > 0 ? (((form.price - form.cost) / form.price) * 100).toFixed(1) : '0.0';

  return (
    <div className="flex flex-col gap-3.5">
      <PageHeader
        title={catalogTitle}
        subtitle={catalogSubtitle}
        actions={
          <>
            <button
              type="button"
              onClick={() => exportInventoryExcel(products, { businessType, inventoryEnabled })}
              disabled={products.length === 0}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>
            {canArchive && (
              <button
                type="button"
                disabled={products.length === 0 || bulkDeleting}
                onClick={() => {
                  setTab('catalog');
                  if (selectedIds.size > 0) {
                    setSelectNotice(null);
                    setShowBulkDelete(true);
                  } else {
                    setSelectNotice(
                      'Select products using the checkboxes below, or use Select All / Delete All Products.'
                    );
                  }
                }}
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors ${
                  selectedIds.size > 0
                    ? 'border-red-300 dark:border-red-500/50 bg-red-600 text-white hover:bg-red-700'
                    : 'border-red-200 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {selectedIds.size > 0 ? `Delete Products (${selectedIds.size})` : 'Delete Products'}
              </button>
            )}
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setImportRows([]);
                    setImportErrors([]);
                    setImportResult(null);
                    void refreshNextPid();
                    setShowImport(true);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import
                </button>
                <button
                  type="button"
                  onClick={() => setShowSmartImport(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/10 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/20 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Smart Import
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormError(null);
                    setEditTarget(null);
                    setForm(makeDefaultForm());
                    void refreshNextPid();
                    setShowAdd(true);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {schema.addItemLabel}
                </button>
              </>
            )}
          </>
        }
      />

      {deleteError && (
        <div className="flex items-start justify-between gap-2 px-3 py-2 rounded-lg border border-red-200 dark:border-red-500/40 bg-red-50 dark:bg-red-500/15 text-xs text-red-700 dark:text-red-300">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{deleteError}</span>
          </div>
          <button type="button" onClick={() => setDeleteError(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {deleteReport && (
        <div className="flex items-start justify-between gap-2 px-3 py-2.5 rounded-lg border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 text-xs text-emerald-800 dark:text-emerald-300">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {deleteReport.deletionType === 'DELETE_ALL' ? 'Delete All completed: ' : 'Bulk delete completed: '}
                {deleteReport.permanentlyDeleted} permanently deleted
                {deleteReport.archived > 0 ? `, ${deleteReport.archived} archived (history preserved)` : ''}
                {deleteReport.alreadyArchived > 0 ? `, ${deleteReport.alreadyArchived} already archived` : ''}
                {deleteReport.failed.length > 0 ? `, ${deleteReport.failed.length} failed` : ''}.
              </span>
            </div>
            {deleteReport.failed.length > 0 && (
              <div className="text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5">
                {deleteReport.failed.slice(0, 6).map((f) => (
                  <div key={f.id}>
                    ID #{f.id}{f.name ? ` (${f.name})` : ''}: {f.reason}
                  </div>
                ))}
                {deleteReport.failed.length > 6 && (
                  <div>…and {deleteReport.failed.length - 6} more failed item(s).</div>
                )}
              </div>
            )}
          </div>
          <button type="button" onClick={() => setDeleteReport(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className={`grid gap-2.5 ${inventoryEnabled ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2'}`}>
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {isBillingOnly ? (isRestaurantLike ? 'Menu Items' : 'Active Items') : 'Active Products'}
          </div>
          <div className="font-headline text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5 leading-snug">
            {stats.totalSkus}
          </div>
        </div>
        {isBillingOnly ? (
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Categories</div>
            <div className="font-headline text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5 leading-snug">
              {new Set(products.map((p) => p.category || 'General')).size}
            </div>
          </div>
        ) : (
          <>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Stock Value (Cost)</div>
              <div className="font-headline text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5 leading-snug">
                {formatINR(stats.stockValue)}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Low Stock</div>
              <div className="font-headline text-lg sm:text-xl font-bold text-amber-600 dark:text-amber-400 tabular-nums mt-0.5 leading-snug">
                {stats.lowCount}
              </div>
            </div>
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Out of Stock</div>
              <div className="font-headline text-lg sm:text-xl font-bold text-red-600 dark:text-red-400 tabular-nums mt-0.5 leading-snug">
                {stats.outCount}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Tabs + Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 self-start">
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={`h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
              tab === 'catalog'
                ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Catalog ({products.length})
          </button>
          {industryCaps.supportsVariants && (
            <button
              type="button"
              onClick={() => setTab('variants')}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                tab === 'variants'
                  ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers className="w-3 h-3" />
              Variants
            </button>
          )}
          {industryCaps.supportsBatches && (
            <button
              type="button"
              onClick={() => setTab('batches')}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                tab === 'batches'
                  ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Calendar className="w-3 h-3" />
              Batches & Expiry
            </button>
          )}
          {inventoryEnabled && (
            <button
              type="button"
              onClick={() => setTab('ledger')}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                tab === 'ledger'
                  ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <History className="w-3 h-3" />
              Ledger ({stockMovements.length})
            </button>
          )}
        </div>

        {tab === 'catalog' && (
          <div className="flex flex-wrap items-center gap-1.5 flex-1 sm:justify-end">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder={schema.searchPlaceholder}
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs focus:outline-none focus:border-blue-500"
              />
            </div>
            {isRestaurant ? (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                {(['all', 'Available', 'Unavailable'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setAvailFilter(f);
                      setPage(1);
                    }}
                    className={`h-7 px-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      availFilter === f
                        ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f === 'all' ? 'All' : f}
                  </button>
                ))}
              </div>
            ) : inventoryEnabled ? (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                {[
                  { id: 'all' as const, label: 'All' },
                  { id: 'low' as const, label: 'Low' },
                  { id: 'out' as const, label: 'Out' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setStockFilter(f.id);
                      setPage(1);
                    }}
                    className={`h-7 px-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      stockFilter === f.id
                        ? 'bg-[#0F172A] dark:bg-blue-600 text-white'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Table Area */}
      {tab === 'catalog' ? (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {canArchive && products.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0B1120]/70 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={togglePageSelect}
                  className="h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                >
                  {allPageSelected ? 'Unselect Page' : 'Select All'}
                </button>
                {filtered.length > paginated.length && !allFilteredSelected && (
                  <button
                    type="button"
                    onClick={selectAllMatching}
                    className="h-7 px-2 rounded-md border border-blue-200 dark:border-blue-500/40 bg-blue-50 dark:bg-blue-500/10 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-500/20 cursor-pointer whitespace-nowrap"
                  >
                    Select All {filtered.length} Products
                  </button>
                )}
                {selectedIds.size > 0 && (
                  <>
                    <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                      {selectedIds.size} selected
                    </span>
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline cursor-pointer"
                    >
                      Clear Selection
                    </button>
                  </>
                )}
                {selectNotice && selectedIds.size === 0 && (
                  <span className="text-[11px] text-amber-700 dark:text-amber-300">{selectNotice}</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={selectedIds.size === 0 || bulkDeleting}
                  onClick={() => setShowBulkDelete(true)}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                >
                  {bulkDeleting ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Trash2 className="w-3 h-3" />
                  )}
                  Delete Selected ({selectedIds.size})
                </button>
                {isOwner && (
                  <button
                    type="button"
                    disabled={products.length === 0 || bulkDeleting}
                    onClick={() => {
                      setDeleteAllConfirmText('');
                      setShowDeleteAll(true);
                    }}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md border border-red-300 dark:border-red-500/50 text-red-700 dark:text-red-300 bg-white dark:bg-[#111827] hover:bg-red-50 dark:hover:bg-red-500/15 text-[11px] font-semibold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    Delete All Products
                  </button>
                )}
              </div>
            </div>
          )}

          {canArchive && allPageSelected && !allFilteredSelected && filtered.length > paginated.length && (
            <div className="px-3 py-1.5 bg-blue-50/80 dark:bg-blue-500/10 border-b border-blue-200 dark:border-blue-500/30 text-center text-[11px] text-blue-800 dark:text-blue-200">
              All <strong>{paginated.length}</strong> products on this page are selected.{' '}
              <button
                type="button"
                onClick={selectAllMatching}
                className="font-semibold underline hover:text-blue-900 dark:hover:text-white cursor-pointer"
              >
                Select all {filtered.length} matching products across all pages
              </button>
            </div>
          )}

          {filtered.length === 0 ? (
            <EmptyState
              icon={Package}
              title={products.length === 0 ? 'Your inventory is empty' : 'No matching products'}
              description={
                products.length === 0
                  ? 'Add your first product or import an Excel/CSV sheet to start billing.'
                  : 'Try adjusting your search query or stock filter.'
              }
              actionLabel={products.length === 0 && canManage ? 'Add Product' : undefined}
              onAction={
                products.length === 0 && canManage
                  ? () => {
                      setFormError(null);
                      setEditTarget(null);
                      setForm(EMPTY_FORM);
                      setShowAdd(true);
                    }
                  : undefined
              }
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-10">
                    <tr>
                      <th className="w-9 px-3 py-2">
                        <input
                          ref={headerCheckboxRef}
                          type="checkbox"
                          checked={allPageSelected}
                          onChange={togglePageSelect}
                          aria-label="Select all products on page"
                          title="Select all on this page"
                          className="rounded border-slate-300 text-blue-600 cursor-pointer"
                        />
                      </th>
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        <button
                          type="button"
                          onClick={() => toggleSort('name')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          {isRestaurantLike ? 'Item Name' : 'Product Name'} <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('pid')}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          PID <ArrowUpDown className="w-3 h-3" />
                        </button>
                      </th>
                      {isRestaurant ? (
                        <>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Category</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Portion</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleSort('price')}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ml-auto"
                            >
                              Selling Price <ArrowUpDown className="w-3 h-3" />
                            </button>
                          </th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Availability</th>
                        </>
                      ) : isBakery ? (
                        <>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Category</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Flavour</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Weight/Size</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleSort('price')}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ml-auto"
                            >
                              Price <ArrowUpDown className="w-3 h-3" />
                            </button>
                          </th>
                        </>
                      ) : isClothing ? (
                        <>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Design No.</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Category</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Size / Colour</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Fabric</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleSort('price')}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ml-auto"
                            >
                              Price <ArrowUpDown className="w-3 h-3" />
                            </button>
                          </th>
                        </>
                      ) : isGiftShop ? (
                        <>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Category</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">Design / Colour</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleSort('price')}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ml-auto"
                            >
                              Price <ArrowUpDown className="w-3 h-3" />
                            </button>
                          </th>
                        </>
                      ) : (
                        <>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            SKU (opt.)
                          </th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Category</th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right whitespace-nowrap">
                            MRP
                          </th>
                          <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleSort('price')}
                              className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer ml-auto"
                            >
                              Selling Price <ArrowUpDown className="w-3 h-3" />
                            </button>
                          </th>
                        </>
                      )}
                      {inventoryEnabled && (
                        <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-center">
                          <button
                            type="button"
                            onClick={() => toggleSort('stock')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                          >
                            Stock <ArrowUpDown className="w-3 h-3" />
                          </button>
                        </th>
                      )}
                      <th className="px-2 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-center whitespace-nowrap">
                        QR Code
                      </th>
                      {inventoryEnabled && (
                        <th className="px-2.5 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Status</th>
                      )}
                      {canManage && (
                        <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">
                          Actions
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {paginated.map((p) => {
                      const status =
                        p.stock === 0 ? 'Out of Stock' : p.stock <= p.reorderLevel ? 'Low Stock' : 'Healthy';
                      const meta = mediaMap[String(p.id)];
                      const attrs = (p.attributesJson ?? {}) as Record<string, unknown>;
                      const itemTypeVal = normalizeItemType(attrs.itemType);
                      const availVal = normalizeAvailability(attrs.availability);
                      const addOnsList = parseAddOnsString(attrs.addOns);
                      const dietDotClass =
                        itemTypeVal === 'Non-Veg'
                          ? 'border-red-600 bg-red-600'
                          : itemTypeVal === 'Egg'
                          ? 'border-amber-500 bg-amber-500'
                          : itemTypeVal === 'Other'
                          ? 'border-slate-400 bg-slate-400'
                          : 'border-emerald-600 bg-emerald-600';
                      const dietBorderClass =
                        itemTypeVal === 'Non-Veg'
                          ? 'border-red-600'
                          : itemTypeVal === 'Egg'
                          ? 'border-amber-500'
                          : itemTypeVal === 'Other'
                          ? 'border-slate-400'
                          : 'border-emerald-600';
                      return (
                        <tr
                          key={p.id}
                          className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                            isRestaurant && availVal === 'Unavailable' ? 'opacity-60' : ''
                          }`}
                        >
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(p.id)}
                              onChange={() =>
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(p.id)) next.delete(p.id);
                                  else next.add(p.id);
                                  return next;
                                })
                              }
                              aria-label={`Select ${p.name}`}
                              className="rounded border-slate-300 text-blue-600"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-2.5">
                              <ProductThumbnail name={p.name} imageUrl={meta?.imageUrl || p.imageUrl} size="sm" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100 truncate leading-tight">
                                  {isRestaurant && (
                                    <span
                                      title={itemTypeVal}
                                      className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-[2px] border shrink-0 ${dietBorderClass}`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${dietDotClass}`} />
                                    </span>
                                  )}
                                  <span className="truncate">{p.name}</span>
                                </div>
                                <div className="text-[10px] text-slate-400 truncate max-w-[260px]">
                                  {isRestaurant ? (
                                    <>
                                      {attrs.subCategory ? `${String(attrs.subCategory)} · ` : ''}
                                      {addOnsList.length > 0 ? `${addOnsList.length} add-on(s) · ` : ''}
                                      {attrs.prepNotes ? String(attrs.prepNotes) : p.description || `GST ${p.gstRate}%`}
                                    </>
                                  ) : isBakery ? (
                                    p.description || `GST ${p.gstRate}%`
                                  ) : (
                                    <span className="font-mono">
                                      {p.hsnCode ? `HSN ${p.hsnCode} · ` : ''}GST {p.gstRate}% · {p.unit}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-2.5 py-2 font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                            {p.productCode || '—'}
                          </td>
                          {isRestaurant ? (
                            <>
                              <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {p.category}
                              </td>
                              <td className="px-2.5 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {String(attrs.portionSize ?? '—')}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                                {formatINR(p.price)}
                              </td>
                              <td className="px-2.5 py-2 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                    availVal === 'Available'
                                      ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {availVal}
                                </span>
                              </td>
                            </>
                          ) : isBakery ? (
                            <>
                              <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {p.category}
                              </td>
                              <td className="px-2.5 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {String(attrs.flavour ?? '—')}
                              </td>
                              <td className="px-2.5 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {String(attrs.weightSize ?? '—')}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                                {formatINR(p.price)}
                              </td>
                            </>
                          ) : isClothing ? (
                            <>
                              <td className="px-2.5 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {String(attrs.designNo ?? '—')}
                              </td>
                              <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {p.category}
                              </td>
                              <td className="px-2.5 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {[p.size, p.color].filter(Boolean).join(' / ') || '—'}
                              </td>
                              <td className="px-2.5 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {String(attrs.fabric ?? p.fabric ?? '—')}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                                {formatINR(p.price)}
                              </td>
                            </>
                          ) : isGiftShop ? (
                            <>
                              <td className="px-2.5 py-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {p.category}
                              </td>
                              <td className="px-2.5 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {[String(attrs.designNo ?? ''), p.color].filter(Boolean).join(' / ') || '—'}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                                {formatINR(p.price)}
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-2.5 py-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {p.sku || '—'}
                              </td>
                              <td className="px-2.5 py-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {p.category}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                                {formatINR(p.mrp ?? p.price)}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                                {formatINR(p.price)}
                              </td>
                            </>
                          )}
                          {inventoryEnabled && (
                            <td className="px-2.5 py-2">
                              <div className="flex flex-col items-center gap-0.5">
                                <div className="flex items-center justify-center gap-1">
                                  {canManage && !consolidatedMode && (
                                    <button
                                      type="button"
                                      onClick={() => void handleAdjust(p.id, -1)}
                                      disabled={p.stock <= 0 || busyId === p.id}
                                      aria-label={`Decrease ${p.name} stock`}
                                      className="w-6 h-6 rounded-md border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                  )}
                                  <span
                                    className="min-w-8 text-center font-mono font-semibold tabular-nums"
                                    title={
                                      p.branchStocks && p.branchStocks.length > 0
                                        ? p.branchStocks.map((bs) => `${bs.branchName}: ${bs.quantity}`).join(' | ')
                                        : undefined
                                    }
                                  >
                                    {p.stock}
                                  </span>
                                  {canManage && !consolidatedMode && (
                                    <button
                                      type="button"
                                      onClick={() => void handleAdjust(p.id, 5)}
                                      disabled={busyId === p.id}
                                      aria-label={`Restock ${p.name} by 5`}
                                      title="Add 5 units"
                                      className="w-6 h-6 rounded-md border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                                {p.branchStocks && p.branchStocks.length > 1 && (
                                  <div className="text-[10px] text-slate-400 tabular-nums whitespace-nowrap max-w-[180px] truncate">
                                    {consolidatedMode
                                      ? p.branchStocks.map((bs) => `${bs.branchName}: ${bs.quantity}`).join(' · ')
                                      : `Total: ${p.branchStocks.reduce((s, bs) => s + bs.quantity, 0)}`}
                                  </div>
                                )}
                              </div>
                            </td>
                          )}
                          <td className="px-2 py-2 text-center whitespace-nowrap">
                            {p.qr?.qrCodeValue || p.productCode ? (
                              <span
                                title={p.qr?.qrCodeValue || p.productCode}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                              >
                                <QrCode className="w-3.5 h-3.5 text-slate-700 dark:text-slate-200" />
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          {inventoryEnabled && (
                            <td className="px-2.5 py-2 whitespace-nowrap">
                              <StatusBadge status={status} />
                            </td>
                          )}
                          {canManage && (
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => openEdit(p)}
                                  aria-label={`Edit ${p.name}`}
                                  className="p-1 rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {canArchive && (
                                  <button
                                    type="button"
                                    disabled={busyId === p.id}
                                    onClick={() => setArchiveTarget(p)}
                                    aria-label={`Delete ${p.name}`}
                                    title="Delete (or archive if used in history)"
                                    className="p-1 rounded-md text-slate-400 hover:bg-red-50 dark:hover:bg-red-500/10 hover:text-red-600 cursor-pointer disabled:opacity-40"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={safePage}
                totalPages={totalPages}
                totalItems={filtered.length}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
              />
            </>
          )}
        </div>
      ) : tab === 'variants' && activeBranchId ? (
        <VariantsQuickPanel
          products={products}
          branchId={activeBranchId}
          canEdit={canManage}
          onChanged={() => onRefresh?.()}
        />
      ) : tab === 'batches' && activeBranchId ? (
        <BatchesExpiryPanel
          products={products}
          branchId={activeBranchId}
          canEdit={canManage}
          onChanged={() => onRefresh?.()}
        />
      ) : (
        <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {stockMovements.length === 0 ? (
            <EmptyState
              icon={History}
              title="No stock movements yet"
              description="Every sale, purchase receipt, Excel import, and adjustment will appear in this audit ledger."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Time</th>
                    {consolidatedMode && (
                      <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Branch</th>
                    )}
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Product</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Operation</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Prev</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">Change</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 text-right">New</th>
                    <th className="px-3 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">Ref / Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {stockMovements.map((m) => {
                    const prod = productById.get(m.productId);
                    const brLabel = m.branchName || branches.find((b) => b.id === m.branchId)?.name || '—';
                    return (
                      <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                          {formatDateTime(m.createdAt)}
                        </td>
                        {consolidatedMode && (
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                            {brLabel}
                          </td>
                        )}
                        <td className="px-3 py-2">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                            {prod?.name ?? `Product #${m.productId}`}
                          </div>
                          {prod && (
                            <div className="font-mono text-[10px] text-slate-400">
                              {prod.productCode || prod.sku}
                              {prod.productCode && prod.sku ? ` · ${prod.sku}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 font-mono whitespace-nowrap">{m.operationType}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{m.previousQty}</td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-semibold tabular-nums ${
                            m.changeQty >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {m.changeQty > 0 ? `+${m.changeQty}` : m.changeQty}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums">
                          {m.newQty}
                        </td>
                        <td className="px-3 py-2 text-slate-500">
                          <span className="font-mono">{m.referenceId}</span>
                          {m.notes ? ` · ${m.notes}` : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 6-Section Right-Side Slide-Over Drawer for Add / Edit Product */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[70] flex justify-end bg-slate-950/45 backdrop-blur-[2px] animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setShowAdd(false);
              setEditTarget(null);
            }
          }}
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="w-full max-w-lg h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col animate-sb-drawer"
          >
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <div>
                <h2 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
                  {editTarget ? schema.editItemLabel : schema.addItemLabel}
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  {editTarget
                    ? `${editTarget.productCode}${editTarget.sku ? ` · SKU ${editTarget.sku}` : ''}`
                    : `Auto PID: ${nextPidPreview || `PID-${String(nextSeqLive).padStart(6, '0')}`}${isRestaurantLike ? '' : ' · SKU is optional'}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAdd(false);
                  setEditTarget(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              {formError && (
                <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400">
                  {formError}
                </div>
              )}

              {/* Section 1: Basic Industry-Specific Information */}
              <section className="space-y-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  1. {isRestaurant ? 'Menu Item Details' : isBakery ? 'Bakery Item Details' : 'Basic Information'}
                </h3>
                <div>
                  <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                    {isRestaurantLike ? 'Item Name *' : 'Product Name *'}
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-sm"
                    placeholder={
                      isRestaurant
                        ? 'e.g. Veg Noodles, Margherita Pizza'
                        : isBakery
                        ? 'e.g. Chocolate Truffle Cake'
                        : isClothing
                        ? 'e.g. Linen Casual Shirt'
                        : isGiftShop
                        ? 'e.g. Wooden Photo Frame'
                        : 'e.g. Britannia Good Day 200g'
                    }
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      PID (Auto-Generated)
                    </label>
                    <input
                      readOnly
                      disabled
                      value={
                        editTarget
                          ? editTarget.productCode
                          : nextPidPreview || `PID-${String(nextSeqLive).padStart(6, '0')}`
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 font-mono text-blue-700 dark:text-blue-400 font-semibold cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      Category {isRestaurant ? '(custom allowed)' : ''}
                    </label>
                    <input
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                      list="smartbill-categories"
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                      placeholder={schema.suggestedCategories[0] || 'General'}
                    />
                    <datalist id="smartbill-categories">
                      {schema.suggestedCategories.map((cat) => (
                        <option key={cat} value={cat} />
                      ))}
                    </datalist>
                  </div>
                </div>

                {/* Restaurant-specific fields */}
                {isRestaurant && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                          Subcategory
                        </label>
                        <input
                          value={form.subCategory}
                          onChange={(e) => setForm({ ...form, subCategory: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                          placeholder="e.g. Noodles, Starters"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                          Item Type
                        </label>
                        <select
                          value={form.itemType}
                          onChange={(e) =>
                            setForm({ ...form, itemType: e.target.value as 'Veg' | 'Non-Veg' | 'Egg' | 'Other' })
                          }
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="Veg">Veg</option>
                          <option value="Non-Veg">Non-Veg</option>
                          <option value="Egg">Egg</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                          Portion / Serving Size
                        </label>
                        <input
                          value={form.portionSize}
                          onChange={(e) => setForm({ ...form, portionSize: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                          placeholder="e.g. Full, Half, Regular (8&quot;)"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                          Availability
                        </label>
                        <select
                          value={form.availability}
                          onChange={(e) =>
                            setForm({ ...form, availability: e.target.value as 'Available' | 'Unavailable' })
                          }
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="Available">Available</option>
                          <option value="Unavailable">Unavailable</option>
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                        Add-ons (comma-separated, Name:Price)
                      </label>
                      <input
                        value={form.addOnsText}
                        onChange={(e) => setForm({ ...form, addOnsText: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        placeholder="e.g. Extra Cheese:40, Olives:30"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                        Preparation Notes
                      </label>
                      <input
                        value={form.prepNotes}
                        onChange={(e) => setForm({ ...form, prepNotes: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        placeholder="e.g. Thin crust, Medium spicy"
                      />
                    </div>
                  </>
                )}

                {/* Bakery-specific fields */}
                {isBakery && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Flavour</label>
                      <input
                        value={form.flavour}
                        onChange={(e) => setForm({ ...form, flavour: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        placeholder="e.g. Belgian Chocolate"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Weight / Size</label>
                      <input
                        value={form.weightSize}
                        onChange={(e) => setForm({ ...form, weightSize: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        placeholder="e.g. 500g, 1 Slice"
                      />
                    </div>
                  </div>
                )}

                {/* Clothing-specific fields */}
                {isClothing && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                          Design Number
                        </label>
                        <input
                          value={form.designNo}
                          onChange={(e) => setForm({ ...form, designNo: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                          placeholder="e.g. DSN-101"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Fabric</label>
                        <input
                          value={form.fabric}
                          onChange={(e) => setForm({ ...form, fabric: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                          placeholder="e.g. Pure Linen, Cotton"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Size</label>
                        <input
                          value={form.size}
                          onChange={(e) => setForm({ ...form, size: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                          placeholder="e.g. S, M, L, XL"
                        />
                      </div>
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Colour</label>
                        <input
                          value={form.color}
                          onChange={(e) => setForm({ ...form, color: e.target.value })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                          placeholder="e.g. Sky Blue"
                        />
                      </div>
                    </div>
                  </>
                )}

                {/* Gift Shop fields */}
                {isGiftShop && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Design</label>
                      <input
                        value={form.designNo}
                        onChange={(e) => setForm({ ...form, designNo: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        placeholder="e.g. Floral Engraved"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Colour</label>
                      <input
                        value={form.color}
                        onChange={(e) => setForm({ ...form, color: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        placeholder="e.g. Walnut Brown"
                      />
                    </div>
                  </div>
                )}

                {/* Grocery fields */}
                {isGrocery && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Batch</label>
                      <input
                        value={form.batchNumber}
                        onChange={(e) => setForm({ ...form, batchNumber: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                        placeholder="Optional batch no."
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Expiry Date</label>
                      <input
                        type="date"
                        value={form.expiryDate}
                        onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                      />
                    </div>
                  </div>
                )}

                {/* Description */}
                <div>
                  <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Description</label>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent resize-none"
                    placeholder={isRestaurantLike ? 'Short dish description shown on menu' : 'Optional short description'}
                  />
                </div>

                {/* SKU / Unit / Barcode only for non-food businesses */}
                {!isRestaurantLike && (
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                        SKU (Opt.)
                      </label>
                      <input
                        value={form.sku}
                        onChange={(e) => setForm({ ...form, sku: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                        placeholder="Optional"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">Unit</label>
                      <input
                        value={form.unit}
                        onChange={(e) => setForm({ ...form, unit: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                        placeholder="pcs / kg / box"
                      />
                    </div>
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                        Barcode
                      </label>
                      <input
                        value={form.barcode}
                        onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                        placeholder="Optional"
                      />
                    </div>
                  </div>
                )}
              </section>

              {/* Section 2: Pricing */}
              <section className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    2. Pricing &amp; Tax
                  </h3>
                  {inventoryEnabled && form.cost > 0 && (
                    <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                      Margin: {previewMargin}%
                    </span>
                  )}
                </div>
                <div className={`grid gap-3 ${inventoryEnabled ? 'grid-cols-3' : isRestaurantLike ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      Selling Price (₹) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={form.price}
                      onChange={(e) => setForm({ ...form, price: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                    />
                  </div>
                  {!isRestaurantLike && (
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                        MRP (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder={String(form.price)}
                        value={form.mrp || ''}
                        onChange={(e) => setForm({ ...form, mrp: Number(e.target.value) })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                      />
                    </div>
                  )}
                  {inventoryEnabled && (
                    <div>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                        Purchase Cost (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={form.cost}
                        onChange={(e) => setForm({ ...form, cost: Number(e.target.value) })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      GST Slab (%)
                    </label>
                    <select
                      value={form.gstRate}
                      onChange={(e) => setForm({ ...form, gstRate: Number(e.target.value) })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value={0}>0% (Exempt)</option>
                      <option value={5}>5%</option>
                      <option value={12}>12%</option>
                      <option value={18}>18%</option>
                      <option value={28}>28%</option>
                    </select>
                  </div>
                </div>
                {!isRestaurantLike && (
                  <div className="max-w-[50%]">
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      HSN Code (Optional)
                    </label>
                    <input
                      value={form.hsnCode}
                      onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                      placeholder="e.g. 6205"
                    />
                  </div>
                )}
              </section>

              {/* Section 3: Inventory (ONLY shown when Stock Maintenance is enabled) */}
              {inventoryEnabled && (
                <section className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    3. Inventory &amp; Stock
                  </h3>
                  <div className="grid grid-cols-2 gap-3">
                    {!editTarget && (
                      <div>
                        <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                          Opening Stock
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={form.stock}
                          onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })}
                          className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                        />
                      </div>
                    )}
                    <div className={editTarget ? 'col-span-2' : ''}>
                      <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                        Low Stock Reorder Level
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={form.reorderLevel}
                        onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })}
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                      />
                    </div>
                  </div>
                </section>
              )}

              {/* Section 4: Image (Optional) */}
              <section className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5" /> {isRestaurantLike ? 'Item Photo' : 'Product Image'}
                </h3>
                <div className="flex items-center gap-3">
                  <ProductThumbnail name={form.name || 'P'} imageUrl={form.imageUrl} size="lg" />
                  <div className="flex-1 space-y-2">
                    <input
                      value={form.imageUrl}
                      onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
                      placeholder="Paste image URL (https://...)"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-[11px]"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleImageFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => imageInputRef.current?.click()}
                        className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Upload Image
                      </button>
                      {isValidImageUrl(form.imageUrl) && (
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, imageUrl: '' })}
                          className="text-[11px] text-red-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {/* Section 6: QR Configuration */}
              <section className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <QrCode className="w-3.5 h-3.5" /> 6. QR Configuration
                </h3>
                <div className="flex items-start gap-4">
                  <QRCodeImage
                    value={buildQRPayload(
                      {
                        id: editTarget?.id ?? 0,
                        productCode: editTarget?.productCode || nextPidPreview || `PID-${String(nextSeqLive).padStart(6, '0')}`,
                        sku: form.sku,
                        name: form.name || 'Product',
                        price: form.price,
                        hsnCode: form.hsnCode,
                        gstRate: form.gstRate,
                      },
                      { qrPayloadType: form.qrPayloadType, qrCustomNote: form.qrCustomNote },
                      businessName
                    )}
                    size={88}
                  />
                  <div className="flex-1 space-y-2.5">
                    <div>
                      <label className="block mb-1 text-[11px] text-slate-500">Payload Format</label>
                      <select
                        value={form.qrPayloadType}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            qrPayloadType: e.target.value as 'sku' | 'url' | 'json',
                          })
                        }
                        className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      >
                        <option value="sku">PID (Fast POS Scan)</option>
                        <option value="url">Permanent Product URL</option>
                        <option value="json">Full JSON Metadata</option>
                      </select>
                    </div>
                    <input
                      value={form.qrCustomNote}
                      onChange={(e) => setForm({ ...form, qrCustomNote: e.target.value })}
                      placeholder="Optional shelf/rack note"
                      className="w-full h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-[11px]"
                    />
                  </div>
                </div>
              </section>
            </div>

            <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 shrink-0 bg-slate-50 dark:bg-slate-900/50">
              <button
                type="button"
                onClick={() => {
                  setShowAdd(false);
                  setEditTarget(null);
                }}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editTarget ? 'Save Changes' : 'Create Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Single Delete / Archive Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Delete product?"
        description={`"${archiveTarget?.name ?? ''}" will be permanently deleted if unused, or safely archived if referenced by past invoices, purchases, or stock movements.`}
        confirmLabel="Delete"
        destructive
        loading={busyId === archiveTarget?.id}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => void handleConfirmArchive()}
      />

      {/* Bulk Delete Selected Confirmation Modal */}
      {showBulkDelete && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !bulkDeleting) setShowBulkDelete(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4 animate-sb-modal">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="font-headline text-sm font-semibold text-slate-900 dark:text-white">
                  Delete {selectedIds.size} selected product{selectedIds.size === 1 ? '' : 's'}?
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  Are you sure you want to delete <strong>{selectedIds.size}</strong> selected product
                  {selectedIds.size === 1 ? '' : 's'}? This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-[11px] text-amber-800 dark:text-amber-300">
              Products referenced in invoices, purchases, stock movements, returns, or transfers are safely{' '}
              <strong>archived</strong> to preserve financial history. Unreferenced products are{' '}
              <strong>permanently deleted</strong>.
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setShowBulkDelete(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => void handleConfirmBulkDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-50"
              >
                {bulkDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {bulkDeleting ? 'Deleting…' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner-Only Delete All Products Modal */}
      {showDeleteAll && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !bulkDeleting) setShowDeleteAll(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-red-200 dark:border-red-500/40 rounded-2xl shadow-2xl w-full max-w-md p-5 space-y-4 animate-sb-modal">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-100 dark:bg-red-500/20 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="font-headline text-sm font-semibold text-red-700 dark:text-red-400">
                  Delete All Products
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  This will affect all <strong>{products.length}</strong> active product
                  {products.length === 1 ? '' : 's'} belonging to{' '}
                  <strong>{businessName || 'this business'}</strong>.
                </p>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-[11px] text-red-800 dark:text-red-300 space-y-1">
              <div>
                • Products linked to historical invoices, purchases, stock movements, returns, or transfers will be{' '}
                <strong>archived</strong> and hidden from POS.
              </div>
              <div>
                • Unreferenced products will be <strong>permanently deleted</strong>.
              </div>
              <div>• Branches, customers, invoices, and other businesses are never affected.</div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                Type <span className="font-mono font-bold text-red-600">DELETE ALL PRODUCTS</span> to confirm
              </label>
              <input
                type="text"
                autoFocus
                value={deleteAllConfirmText}
                onChange={(e) => setDeleteAllConfirmText(e.target.value)}
                placeholder="DELETE ALL PRODUCTS"
                className="w-full h-9 px-3 rounded-lg border border-red-300 dark:border-red-500/50 bg-white dark:bg-[#0B1120] font-mono text-xs focus:outline-none focus:border-red-500"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => {
                  setDeleteAllConfirmText('');
                  setShowDeleteAll(false);
                }}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkDeleting || deleteAllConfirmText !== 'DELETE ALL PRODUCTS'}
                onClick={() => void handleConfirmDeleteAll()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {bulkDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {bulkDeleting ? 'Processing…' : 'Confirm Delete All'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Excel Import Modal */}
      {showImport && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/45 backdrop-blur-[2px] p-4 animate-sb-fade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowImport(false);
          }}
        >
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-2xl p-5 space-y-4 max-h-[85vh] flex flex-col animate-sb-modal">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <div>
                  <h2 className="font-headline text-base font-semibold leading-tight">{schema.importModalTitle}</h2>
                  <p className="text-[11px] text-slate-500">
                    Template: <span className="font-mono">{templateFilename}</span> · Auto PID · SKU optional
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => void handleFileChange(e)}
                className="text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-200 dark:file:border-slate-700 file:bg-slate-50 dark:file:bg-slate-800 file:text-xs file:font-medium cursor-pointer"
              />
              <button
                type="button"
                onClick={() => downloadInventoryTemplate({ businessType, inventoryEnabled })}
                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 font-medium hover:underline cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download {schema.templateLabel}
              </button>
            </div>

            {importErrors.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs space-y-1 max-h-24 overflow-y-auto">
                <div className="font-semibold">
                  {importErrors.length} row issue(s) detected — valid rows can still be imported:
                </div>
                {importErrors.slice(0, 8).map((err, i) => (
                  <div key={i}>{err}</div>
                ))}
              </div>
            )}

            {importResult && (
              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 text-xs space-y-1">
                <div className="font-medium">
                  Import complete: {importResult.imported} added, {importResult.updated} updated,{' '}
                  {importResult.skipped} skipped
                  {(importResult.conflicts ?? 0) > 0 ? ` (${importResult.conflicts} PID conflict(s))` : ''}.
                </div>
                {(typeof importResult.qrGenerated === 'number' || typeof importResult.qrPreserved === 'number') && (
                  <div className="text-[11px] opacity-90">
                    QR Codes: <strong>{importResult.qrGenerated ?? 0}</strong> generated ·{' '}
                    <strong>{importResult.qrPreserved ?? 0}</strong> preserved
                    {importResult.generatedPids && importResult.generatedPids.length > 0 && (
                      <span className="ml-2 font-mono">
                        (PIDs starting {importResult.generatedPids[0]})
                      </span>
                    )}
                  </div>
                )}
                {importResult.errors && importResult.errors.length > 0 && (
                  <div className="mt-1 pt-1 border-t border-emerald-200 dark:border-emerald-700/40 text-amber-700 dark:text-amber-300 text-[11px] space-y-0.5">
                    {importResult.errors.slice(0, 6).map((err, i) => (
                      <div key={i}>{err}</div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {importRows.length > 0 && !importResult && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">
                    Previewing <strong>{importRows.length}</strong> row(s) ·{' '}
                    <strong>{importRows.filter((r) => !r.error && !r.duplicate).length}</strong> new PID(s) ·{' '}
                    <strong>{importRows.filter((r) => r.duplicate).length}</strong> match(es) ·{' '}
                    <strong>{importRows.filter((r) => r.error).length}</strong> error(s)
                  </span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={updateExisting}
                      onChange={(e) => setUpdateExisting(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Update existing products (keeps PID)
                  </label>
                </div>

                <div className="overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg flex-1 max-h-64">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/50 sticky top-0">
                      <tr>
                        <th className="px-2.5 py-2 whitespace-nowrap">Generated PID</th>
                        <th className="px-2.5 py-2">{isRestaurantLike ? 'Item Name' : 'Product Name'}</th>
                        <th className="px-2.5 py-2 whitespace-nowrap">Category</th>
                        {isRestaurant && (
                          <>
                            <th className="px-2.5 py-2 whitespace-nowrap">Type</th>
                            <th className="px-2.5 py-2 whitespace-nowrap">Portion</th>
                            <th className="px-2.5 py-2 whitespace-nowrap">Add-ons</th>
                          </>
                        )}
                        {isBakery && (
                          <>
                            <th className="px-2.5 py-2 whitespace-nowrap">Flavour</th>
                            <th className="px-2.5 py-2 whitespace-nowrap">Weight/Size</th>
                          </>
                        )}
                        {isClothing && (
                          <>
                            <th className="px-2.5 py-2 whitespace-nowrap">Design No.</th>
                            <th className="px-2.5 py-2 whitespace-nowrap">Size / Colour</th>
                          </>
                        )}
                        {!isRestaurantLike && !isClothing && (
                          <th className="px-2.5 py-2 whitespace-nowrap">SKU (Opt.)</th>
                        )}
                        <th className="px-2.5 py-2 text-right whitespace-nowrap">Selling Price</th>
                        {inventoryEnabled && (
                          <th className="px-2.5 py-2 text-right">Stock</th>
                        )}
                        <th className="px-2.5 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {importRows.slice(0, 60).map((r, i) => (
                        <tr key={`${r.previewPid || r.sku}-${i}`}>
                          <td className="px-2.5 py-1.5 font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                            {r.previewPid || '—'}
                          </td>
                          <td className="px-2.5 py-1.5">{r.name || '—'}</td>
                          <td className="px-2.5 py-1.5 text-slate-600 dark:text-slate-300">{r.category || '—'}</td>
                          {isRestaurant && (
                            <>
                              <td className="px-2.5 py-1.5 whitespace-nowrap">{r.itemType || 'Veg'}</td>
                              <td className="px-2.5 py-1.5 whitespace-nowrap text-slate-500">{r.portionSize || '—'}</td>
                              <td className="px-2.5 py-1.5 text-slate-500 truncate max-w-[140px]">{r.addOns || '—'}</td>
                            </>
                          )}
                          {isBakery && (
                            <>
                              <td className="px-2.5 py-1.5 text-slate-500">{r.flavour || '—'}</td>
                              <td className="px-2.5 py-1.5 text-slate-500">{r.weightSize || '—'}</td>
                            </>
                          )}
                          {isClothing && (
                            <>
                              <td className="px-2.5 py-1.5 font-mono text-slate-500">{r.designNo || '—'}</td>
                              <td className="px-2.5 py-1.5 text-slate-500">
                                {[r.size, r.color].filter(Boolean).join(' / ') || '—'}
                              </td>
                            </>
                          )}
                          {!isRestaurantLike && !isClothing && (
                            <td className="px-2.5 py-1.5 font-mono text-slate-500">{r.sku || '—'}</td>
                          )}
                          <td className="px-2.5 py-1.5 text-right font-mono">{formatINR(r.price)}</td>
                          {inventoryEnabled && (
                            <td className="px-2.5 py-1.5 text-right font-mono">{r.stock}</td>
                          )}
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            {r.error ? (
                              <span className="text-red-600 font-medium" title={r.error}>
                                Error
                              </span>
                            ) : r.duplicate ? (
                              <span className="text-amber-600 font-medium">
                                {updateExisting ? `Update (${r.matchBy})` : `Skip (${r.matchBy})`}
                              </span>
                            ) : (
                              <span className="text-emerald-600 font-medium">New</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
              >
                Close
              </button>
              {!importResult && (
                <button
                  type="button"
                  disabled={importing || importRows.filter((r) => !r.error).length === 0}
                  onClick={() => void handleRunImport()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] dark:bg-blue-600 text-white text-xs font-semibold cursor-pointer disabled:opacity-45"
                >
                  {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Import {importRows.filter((r) => !r.error).length} Valid Row(s)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showSmartImport && activeBranchId && (
        <SmartImportModal
          branchId={activeBranchId}
          businessType={businessType}
          inventoryEnabled={inventoryEnabled}
          existingProducts={products}
          nextProductSeq={nextSeqLive}
          onClose={() => setShowSmartImport(false)}
          onImported={() => {
            onRefresh?.();
          }}
        />
      )}
    </div>
  );
}
