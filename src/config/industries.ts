export type IndustryKey =
  | 'clothing'
  | 'grocery'
  | 'wholesale'
  | 'restaurant'
  | 'bakery'
  | 'electronics'
  | 'pharmacy'
  | 'hardware'
  | 'cosmetics'
  | 'footwear'
  | 'mobile'
  | 'general_retail'
  | 'custom';

export type POSWorkflowMode = 'retail' | 'clothing' | 'grocery' | 'wholesale' | 'restaurant';

export type CustomFieldDataType =
  | 'text'
  | 'number'
  | 'dropdown'
  | 'multi_select'
  | 'date'
  | 'checkbox'
  | 'measurement'
  | 'image';

export interface IndustryAttributeTemplate {
  key: string;
  label: string;
  dataType: CustomFieldDataType;
  options?: string[];
  unit?: string;
  filterable?: boolean;
  variantAxis?: boolean;
  placeholder?: string;
}

export interface IndustryUnitTemplate {
  code: string;
  label: string;
  category: 'count' | 'weight' | 'volume' | 'length' | 'pack';
  allowsDecimal?: boolean;
}

export interface IndustryFilterDef {
  key: string;
  label: string;
  type: 'select' | 'toggle' | 'attribute';
  attributeKey?: string;
}

export interface IndustryTemplate {
  key: IndustryKey;
  label: string;
  shortLabel: string;
  description: string;
  posMode: POSWorkflowMode;
  defaultCategories: string[];
  defaultUnits: IndustryUnitTemplate[];
  defaultAttributes: IndustryAttributeTemplate[];
  inventoryFilters: IndustryFilterDef[];
  supportsVariants: boolean;
  supportsBatches: boolean;
  supportsWholesaleSlabs: boolean;
  supportsMenuModifiers: boolean;
  headerHints: string[];
}

export const COMMON_UNITS: IndustryUnitTemplate[] = [
  { code: 'pcs', label: 'Pieces (pcs)', category: 'count', allowsDecimal: false },
  { code: 'unit', label: 'Unit', category: 'count', allowsDecimal: false },
  { code: 'box', label: 'Box', category: 'pack', allowsDecimal: false },
  { code: 'pack', label: 'Packet', category: 'pack', allowsDecimal: false },
];

export const INDUSTRY_TEMPLATES: IndustryTemplate[] = [
  {
    key: 'clothing',
    label: 'Clothing & Fashion',
    shortLabel: 'Clothing',
    description: 'Size & colour variants, fabric, gender, collection, season, and style management',
    posMode: 'clothing',
    defaultCategories: ['Shirts', 'T-Shirts', 'Jeans & Trousers', 'Kurtas & Ethnic', 'Dresses', 'Kidswear', 'Innerwear', 'Accessories'],
    defaultUnits: [
      { code: 'pcs', label: 'Pieces (pcs)', category: 'count', allowsDecimal: false },
      { code: 'set', label: 'Set', category: 'pack', allowsDecimal: false },
      { code: 'pair', label: 'Pair', category: 'pack', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
      { key: 'gender', label: 'Gender', dataType: 'dropdown', options: ['Men', 'Women', 'Kids', 'Unisex'], filterable: true },
      { key: 'size', label: 'Size', dataType: 'dropdown', options: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Free Size'], filterable: true, variantAxis: true },
      { key: 'color', label: 'Colour', dataType: 'text', filterable: true, variantAxis: true },
      { key: 'fabric', label: 'Fabric', dataType: 'text', filterable: true },
      { key: 'pattern', label: 'Pattern', dataType: 'dropdown', options: ['Solid', 'Striped', 'Checked', 'Printed', 'Embroidered', 'Textured'] },
      { key: 'collection', label: 'Collection', dataType: 'text', filterable: true },
      { key: 'season', label: 'Season', dataType: 'dropdown', options: ['All Season', 'Summer', 'Winter', 'Monsoon', 'Festive'] },
      { key: 'style', label: 'Style', dataType: 'text' },
      { key: 'material', label: 'Material', dataType: 'text' },
    ],
    inventoryFilters: [
      { key: 'size', label: 'Size', type: 'attribute', attributeKey: 'size' },
      { key: 'color', label: 'Colour', type: 'attribute', attributeKey: 'color' },
      { key: 'brand', label: 'Brand', type: 'attribute', attributeKey: 'brand' },
      { key: 'collection', label: 'Collection', type: 'attribute', attributeKey: 'collection' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: false,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['size', 'colour', 'color', 'fabric', 'gender', 'collection', 'season', 'apparel', 'shirt', 'kurta', 'jeans', 'dress'],
  },
  {
    key: 'grocery',
    label: 'Grocery & Supermarket',
    shortLabel: 'Grocery',
    description: 'Weight & volume units, MRP, batch numbers, mfg/expiry alerts, and quick billing',
    posMode: 'grocery',
    defaultCategories: ['Grains & Pulses', 'Oil & Ghee', 'Dairy & Eggs', 'Snacks & Biscuits', 'Beverages', 'Spices & Masala', 'Personal Care', 'Household'],
    defaultUnits: [
      { code: 'kg', label: 'Kilogram (kg)', category: 'weight', allowsDecimal: true },
      { code: 'g', label: 'Gram (g)', category: 'weight', allowsDecimal: true },
      { code: 'l', label: 'Litre (L)', category: 'volume', allowsDecimal: true },
      { code: 'ml', label: 'Millilitre (ml)', category: 'volume', allowsDecimal: true },
      { code: 'pack', label: 'Packet', category: 'pack', allowsDecimal: false },
      { code: 'bottle', label: 'Bottle', category: 'pack', allowsDecimal: false },
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
      { key: 'weight', label: 'Weight', dataType: 'measurement', unit: 'g', filterable: true },
      { key: 'volume', label: 'Volume', dataType: 'measurement', unit: 'ml' },
      { key: 'pack_size', label: 'Pack Size', dataType: 'text', placeholder: 'e.g. 500g, 1L' },
      { key: 'shelf_life', label: 'Shelf Life', dataType: 'text', placeholder: 'e.g. 12 months' },
    ],
    inventoryFilters: [
      { key: 'expiring_soon', label: 'Expiring Soon', type: 'toggle' },
      { key: 'expired', label: 'Expired', type: 'toggle' },
      { key: 'has_batch', label: 'With Batch', type: 'toggle' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: false,
    supportsBatches: true,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['expiry', 'exp date', 'mfg', 'batch', 'mrp', 'weight', 'volume', 'kg', 'gram', 'litre', 'ml', 'grocery', 'packet'],
  },
  {
    key: 'wholesale',
    label: 'Wholesale & Distribution',
    shortLabel: 'Wholesale',
    description: 'Carton/box quantities, MOQ, wholesale vs retail pricing, bulk slabs, and supplier batches',
    posMode: 'wholesale',
    defaultCategories: ['Bulk FMCG', 'Carton Lots', 'Seasonal Goods', 'Raw Material', 'Packaged Supplies', 'General Wholesale'],
    defaultUnits: [
      { code: 'carton', label: 'Carton', category: 'pack', allowsDecimal: false },
      { code: 'box', label: 'Box', category: 'pack', allowsDecimal: false },
      { code: 'dozen', label: 'Dozen (12)', category: 'pack', allowsDecimal: false },
      { code: 'bag', label: 'Bag / Sack', category: 'pack', allowsDecimal: false },
      { code: 'kg', label: 'Kilogram (kg)', category: 'weight', allowsDecimal: true },
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
      { key: 'manufacturer', label: 'Manufacturer', dataType: 'text', filterable: true },
      { key: 'hsn_desc', label: 'Pack Specification', dataType: 'text' },
    ],
    inventoryFilters: [
      { key: 'bulk_stock', label: 'Bulk / MOQ Ready', type: 'toggle' },
      { key: 'has_slab', label: 'Bulk Slabs', type: 'toggle' },
      { key: 'has_batch', label: 'With Batch', type: 'toggle' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: true,
    supportsWholesaleSlabs: true,
    supportsMenuModifiers: false,
    headerHints: ['wholesale', 'moq', 'carton', 'box qty', 'slab', 'bulk', 'manufacturer', 'distributor', 'trade price', 'dealer'],
  },
  {
    key: 'restaurant',
    label: 'Restaurant & Cafe',
    shortLabel: 'Restaurant',
    description: 'Menu categories, portions, add-ons, customization, availability, and dine-in/takeaway orders',
    posMode: 'restaurant',
    defaultCategories: ['Starters', 'Main Course', 'Breads & Rice', 'Beverages', 'Desserts', 'Combos', 'Snacks', 'Specials'],
    defaultUnits: [
      { code: 'plate', label: 'Plate', category: 'count', allowsDecimal: false },
      { code: 'portion', label: 'Portion', category: 'count', allowsDecimal: false },
      { code: 'cup', label: 'Cup / Glass', category: 'count', allowsDecimal: false },
      { code: 'combo', label: 'Combo', category: 'count', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'diet_type', label: 'Type', dataType: 'dropdown', options: ['Veg', 'Non-Veg', 'Vegan', 'Egg', 'Jain'], filterable: true },
      { key: 'spice_level', label: 'Spice Level', dataType: 'dropdown', options: ['Mild', 'Medium', 'Spicy', 'Extra Spicy'] },
      { key: 'prep_time', label: 'Prep Time (mins)', dataType: 'number' },
    ],
    inventoryFilters: [
      { key: 'available', label: 'Available', type: 'toggle' },
      { key: 'unavailable', label: 'Unavailable', type: 'toggle' },
      { key: 'diet_type', label: 'Diet', type: 'attribute', attributeKey: 'diet_type' },
    ],
    supportsVariants: false,
    supportsBatches: false,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: true,
    headerHints: ['menu', 'dish', 'portion', 'modifier', 'addon', 'add-on', 'veg', 'non-veg', 'cuisine', 'prep', 'cafe', 'coffee', 'food'],
  },
  {
    key: 'bakery',
    label: 'Bakery & Food',
    shortLabel: 'Bakery',
    description: 'Cakes, pastries, fresh batches, expiry tracking, portions, and takeaway orders',
    posMode: 'restaurant',
    defaultCategories: ['Cakes', 'Pastries', 'Breads & Buns', 'Cookies & Rusks', 'Savouries', 'Beverages', 'Custom Orders'],
    defaultUnits: [
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
      { code: 'kg', label: 'Kilogram (kg)', category: 'weight', allowsDecimal: true },
      { code: 'g', label: 'Gram (g)', category: 'weight', allowsDecimal: true },
      { code: 'box', label: 'Box', category: 'pack', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'flavour', label: 'Flavour', dataType: 'text', filterable: true },
      { key: 'diet_type', label: 'Type', dataType: 'dropdown', options: ['Eggless', 'Contains Egg', 'Vegan'], filterable: true },
      { key: 'weight', label: 'Weight', dataType: 'measurement', unit: 'g' },
    ],
    inventoryFilters: [
      { key: 'expiring_soon', label: 'Expiring Soon', type: 'toggle' },
      { key: 'available', label: 'Available', type: 'toggle' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: false,
    supportsBatches: true,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: true,
    headerHints: ['cake', 'pastry', 'bread', 'flavour', 'eggless', 'bakery', 'cookie'],
  },
  {
    key: 'electronics',
    label: 'Electronics & Appliances',
    shortLabel: 'Electronics',
    description: 'Model numbers, serial numbers, warranty periods, IMEI, and technical specs',
    posMode: 'retail',
    defaultCategories: ['TV & Audio', 'Kitchen Appliances', 'Home Appliances', 'Computers & Laptops', 'Accessories', 'Lighting & Power'],
    defaultUnits: [
      { code: 'unit', label: 'Unit', category: 'count', allowsDecimal: false },
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
      { code: 'set', label: 'Set', category: 'pack', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
      { key: 'model_number', label: 'Model Number', dataType: 'text' },
      { key: 'warranty_period', label: 'Warranty', dataType: 'text', placeholder: 'e.g. 1 Year' },
      { key: 'specifications', label: 'Specifications', dataType: 'text' },
    ],
    inventoryFilters: [
      { key: 'brand', label: 'Brand', type: 'attribute', attributeKey: 'brand' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: false,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['model', 'serial', 'warranty', 'imei', 'voltage', 'watt', 'appliance', 'specification'],
  },
  {
    key: 'pharmacy',
    label: 'Pharmacy & Medical',
    shortLabel: 'Pharmacy',
    description: 'Batch numbers, expiry monitoring, pack strips, manufacturer, and GST tracking',
    posMode: 'grocery',
    defaultCategories: ['Tablets & Capsules', 'Syrups & Liquids', 'Ointments & Creams', 'Medical Devices', 'Personal Wellness', 'Baby Care'],
    defaultUnits: [
      { code: 'strip', label: 'Strip', category: 'pack', allowsDecimal: false },
      { code: 'bottle', label: 'Bottle', category: 'pack', allowsDecimal: false },
      { code: 'box', label: 'Box', category: 'pack', allowsDecimal: false },
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'composition', label: 'Composition / Salt', dataType: 'text', filterable: true },
      { key: 'manufacturer', label: 'Manufacturer', dataType: 'text', filterable: true },
      { key: 'schedule', label: 'Prescription Type', dataType: 'dropdown', options: ['OTC', 'Rx', 'H', 'H1'] },
    ],
    inventoryFilters: [
      { key: 'expiring_soon', label: 'Expiring Soon', type: 'toggle' },
      { key: 'expired', label: 'Expired', type: 'toggle' },
      { key: 'has_batch', label: 'With Batch', type: 'toggle' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: false,
    supportsBatches: true,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['medicine', 'tablet', 'syrup', 'strip', 'batch', 'expiry', 'composition', 'pharma', 'rx', 'otc'],
  },
  {
    key: 'hardware',
    label: 'Hardware & Building Materials',
    shortLabel: 'Hardware',
    description: 'Material type, dimensions, length, width, thickness, weight, grade, and units',
    posMode: 'retail',
    defaultCategories: ['Pipes & Fittings', 'Electrical', 'Paints & Coatings', 'Tools', 'Fasteners', 'Plywood & Timber', 'Sanitaryware'],
    defaultUnits: [
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
      { code: 'm', label: 'Metre (m)', category: 'length', allowsDecimal: true },
      { code: 'ft', label: 'Feet (ft)', category: 'length', allowsDecimal: true },
      { code: 'sqft', label: 'Sq. Ft', category: 'length', allowsDecimal: true },
      { code: 'kg', label: 'Kilogram (kg)', category: 'weight', allowsDecimal: true },
      { code: 'l', label: 'Litre (L)', category: 'volume', allowsDecimal: true },
      { code: 'box', label: 'Box', category: 'pack', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'material_type', label: 'Material Type', dataType: 'text', filterable: true },
      { key: 'grade', label: 'Grade', dataType: 'text', filterable: true },
      { key: 'length', label: 'Length', dataType: 'measurement', unit: 'm' },
      { key: 'width', label: 'Width', dataType: 'measurement', unit: 'mm' },
      { key: 'thickness', label: 'Thickness', dataType: 'measurement', unit: 'mm' },
      { key: 'weight', label: 'Weight', dataType: 'measurement', unit: 'kg' },
    ],
    inventoryFilters: [
      { key: 'material_type', label: 'Material', type: 'attribute', attributeKey: 'material_type' },
      { key: 'grade', label: 'Grade', type: 'attribute', attributeKey: 'grade' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: false,
    supportsWholesaleSlabs: true,
    supportsMenuModifiers: false,
    headerHints: ['thickness', 'length', 'width', 'grade', 'pipe', 'cement', 'paint', 'plywood', 'hardware', 'sqft', 'mm'],
  },
  {
    key: 'cosmetics',
    label: 'Cosmetics & Personal Care',
    shortLabel: 'Cosmetics',
    description: 'Shades, volume, brand, batch/expiry tracking, and skin-type attributes',
    posMode: 'retail',
    defaultCategories: ['Skincare', 'Haircare', 'Makeup', 'Fragrances', 'Bath & Body', 'Tools & Brushes'],
    defaultUnits: [
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
      { code: 'ml', label: 'ml', category: 'volume', allowsDecimal: true },
      { code: 'g', label: 'g', category: 'weight', allowsDecimal: true },
      { code: 'set', label: 'Set', category: 'pack', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
      { key: 'shade', label: 'Shade / Variant', dataType: 'text', variantAxis: true },
      { key: 'skin_type', label: 'Skin / Hair Type', dataType: 'dropdown', options: ['All Types', 'Dry', 'Oily', 'Normal', 'Sensitive', 'Combination'] },
    ],
    inventoryFilters: [
      { key: 'expiring_soon', label: 'Expiring Soon', type: 'toggle' },
      { key: 'brand', label: 'Brand', type: 'attribute', attributeKey: 'brand' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: true,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['shade', 'cosmetic', 'makeup', 'serum', 'cream', 'lipstick', 'perfume', 'skin'],
  },
  {
    key: 'footwear',
    label: 'Footwear',
    shortLabel: 'Footwear',
    description: 'Shoe sizes, colours, brands, material, and fast variant billing',
    posMode: 'clothing',
    defaultCategories: ['Sports Shoes', 'Casual Shoes', 'Formal Shoes', 'Sandals & Slippers', 'Heels & Flats', 'Kids Footwear'],
    defaultUnits: [
      { code: 'pair', label: 'Pair', category: 'pack', allowsDecimal: false },
      { code: 'box', label: 'Box', category: 'pack', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
      { key: 'size', label: 'Shoe Size', dataType: 'dropdown', options: ['UK 4', 'UK 5', 'UK 6', 'UK 7', 'UK 8', 'UK 9', 'UK 10', 'UK 11', 'UK 12'], filterable: true, variantAxis: true },
      { key: 'color', label: 'Colour', dataType: 'text', filterable: true, variantAxis: true },
      { key: 'gender', label: 'Gender', dataType: 'dropdown', options: ['Men', 'Women', 'Kids', 'Unisex'], filterable: true },
      { key: 'material', label: 'Material', dataType: 'text' },
    ],
    inventoryFilters: [
      { key: 'size', label: 'Size', type: 'attribute', attributeKey: 'size' },
      { key: 'color', label: 'Colour', type: 'attribute', attributeKey: 'color' },
      { key: 'brand', label: 'Brand', type: 'attribute', attributeKey: 'brand' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: false,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['shoe', 'sandal', 'footwear', 'uk 6', 'uk 7', 'uk 8', 'uk 9', 'sneaker', 'sole'],
  },
  {
    key: 'mobile',
    label: 'Mobile & Accessories',
    shortLabel: 'Mobile',
    description: 'IMEI numbers, storage/colour variants, warranties, and accessories',
    posMode: 'retail',
    defaultCategories: ['Smartphones', 'Chargers & Cables', 'Cases & Covers', 'Screen Guards', 'Earphones & Audio', 'Power Banks'],
    defaultUnits: [
      { code: 'unit', label: 'Unit', category: 'count', allowsDecimal: false },
      { code: 'pcs', label: 'Piece', category: 'count', allowsDecimal: false },
    ],
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
      { key: 'model_number', label: 'Model', dataType: 'text' },
      { key: 'storage', label: 'RAM / Storage', dataType: 'text', variantAxis: true },
      { key: 'color', label: 'Colour', dataType: 'text', variantAxis: true },
      { key: 'warranty_period', label: 'Warranty', dataType: 'text' },
    ],
    inventoryFilters: [
      { key: 'brand', label: 'Brand', type: 'attribute', attributeKey: 'brand' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: false,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['imei', 'smartphone', 'charger', 'tempered', 'cover', 'mah', 'gb', 'ram', 'mobile'],
  },
  {
    key: 'general_retail',
    label: 'General Retail',
    shortLabel: 'Retail',
    description: 'Fast everyday POS billing, barcode/QR products, stock tracking, and GST invoices',
    posMode: 'retail',
    defaultCategories: ['General', 'Bestsellers', 'New Arrivals', 'Accessories', 'Offers'],
    defaultUnits: COMMON_UNITS,
    defaultAttributes: [
      { key: 'brand', label: 'Brand', dataType: 'text', filterable: true },
    ],
    inventoryFilters: [
      { key: 'brand', label: 'Brand', type: 'attribute', attributeKey: 'brand' },
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: false,
    supportsWholesaleSlabs: false,
    supportsMenuModifiers: false,
    headerHints: ['sku', 'product', 'item', 'price', 'mrp', 'gst', 'stock', 'qty'],
  },
  {
    key: 'custom',
    label: 'Other / Custom Business',
    shortLabel: 'Custom',
    description: 'Build your own categories, units, and custom product fields for any business type',
    posMode: 'retail',
    defaultCategories: ['General', 'Services', 'Products'],
    defaultUnits: COMMON_UNITS,
    defaultAttributes: [],
    inventoryFilters: [
      { key: 'low_stock', label: 'Low Stock', type: 'toggle' },
    ],
    supportsVariants: true,
    supportsBatches: true,
    supportsWholesaleSlabs: true,
    supportsMenuModifiers: false,
    headerHints: [],
  },
];

export const INDUSTRY_MAP: Record<IndustryKey, IndustryTemplate> = INDUSTRY_TEMPLATES.reduce(
  (acc, t) => {
    acc[t.key] = t;
    return acc;
  },
  {} as Record<IndustryKey, IndustryTemplate>
);

export function getIndustryTemplate(key?: string | null): IndustryTemplate {
  if (key && key in INDUSTRY_MAP) return INDUSTRY_MAP[key as IndustryKey];
  return INDUSTRY_MAP.general_retail;
}

export function resolvePrimaryPOSMode(industryKeys: string[]): POSWorkflowMode {
  if (industryKeys.includes('restaurant') || industryKeys.includes('bakery')) return 'restaurant';
  if (industryKeys.includes('wholesale')) return 'wholesale';
  if (industryKeys.includes('grocery') || industryKeys.includes('pharmacy')) return 'grocery';
  if (industryKeys.includes('clothing') || industryKeys.includes('footwear')) return 'clothing';
  return 'retail';
}

export function mergeIndustryCapabilities(industryKeys: string[]) {
  const keys = industryKeys.length > 0 ? industryKeys : ['general_retail'];
  const templates = keys.map((k) => getIndustryTemplate(k));
  const seenFilter = new Set<string>();
  const inventoryFilters: IndustryFilterDef[] = [];
  for (const t of templates) {
    for (const f of t.inventoryFilters) {
      if (!seenFilter.has(f.key)) {
        seenFilter.add(f.key);
        inventoryFilters.push(f);
      }
    }
  }
  return {
    posMode: resolvePrimaryPOSMode(keys),
    supportsVariants: templates.some((t) => t.supportsVariants),
    supportsBatches: templates.some((t) => t.supportsBatches),
    supportsWholesaleSlabs: templates.some((t) => t.supportsWholesaleSlabs),
    supportsMenuModifiers: templates.some((t) => t.supportsMenuModifiers),
    inventoryFilters,
  };
}
