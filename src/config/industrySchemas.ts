import type { BusinessTypeKey } from './businessConfig.ts';

export interface ParsedAddOnOption {
  name: string;
  price: number;
}

export interface IndustryExcelColumnDef {
  key: string;
  header: string;
  sample: string | number;
  required?: boolean;
  aliases?: string[];
}

export interface IndustryExcelSchema {
  businessType: BusinessTypeKey;
  templateFilename: string;
  stockTemplateFilename: string;
  exportPrefix: string;
  sheetName: string;
  templateLabel: string;
  catalogTitleBillingOnly: string;
  catalogTitleStock: string;
  catalogSubtitleBillingOnly: string;
  catalogSubtitleStock: string;
  addItemLabel: string;
  editItemLabel: string;
  itemNounSingular: string;
  itemNounPlural: string;
  searchPlaceholder: string;
  importModalTitle: string;
  suggestedCategories: string[];
  columns: IndustryExcelColumnDef[];
  sampleRows: Array<Record<string, string | number>>;
  previewColumns: Array<'pid' | 'name' | 'category' | 'itemType' | 'portion' | 'designNo' | 'size' | 'color' | 'fabric' | 'flavour' | 'weightSize' | 'unit' | 'mrp' | 'price' | 'sku' | 'availability' | 'stock'>;
  disallowedAutoFields?: Array<'size' | 'color' | 'brand' | 'fabric' | 'designNo'>;
}

export const STOCK_SUFFIX_COLUMNS: IndustryExcelColumnDef[] = [
  { key: 'stock', header: 'Opening Stock', sample: 25, aliases: ['stock', 'qty', 'quantity', 'opening stock'] },
  { key: 'unit', header: 'Unit', sample: 'pcs', aliases: ['unit', 'uom'] },
  { key: 'cost', header: 'Purchase Price', sample: 100, aliases: ['cost', 'purchase price', 'cost price', 'buy price'] },
  { key: 'reorderLevel', header: 'Minimum Stock Level', sample: 5, aliases: ['reorder', 'reorder level', 'min stock', 'minimum stock level'] },
  { key: 'gstRate', header: 'GST Rate %', sample: 5, aliases: ['gst', 'gst rate', 'gst rate %', 'tax', 'gst %', 'gst_rate'] },
  { key: 'branch', header: 'Branch', sample: 'Main Store', aliases: ['branch'] },
];

export const RESTAURANT_CATEGORIES = [
  'Chinese',
  'Italian',
  'Indian',
  'South Indian',
  'North Indian',
  'Beverages',
  'Desserts',
  'Snacks',
  'Other',
];

export const BAKERY_CATEGORIES = [
  'Cakes',
  'Pastries',
  'Breads',
  'Cookies & Biscuits',
  'Puffs & Savories',
  'Beverages',
  'Custom Orders',
  'Other',
];

export const CLOTHING_CATEGORIES = [
  'Shirts',
  'T-Shirts',
  'Jeans & Trousers',
  'Kurtas & Ethnic',
  'Dresses',
  'Kidswear',
  'Innerwear',
  'Accessories',
];

export const GIFT_SHOP_CATEGORIES = [
  'Personalized Gifts',
  'Decor & Showpieces',
  'Combos & Hampers',
  'Toys & Games',
  'Greeting Cards',
  'Mugs & Frames',
  'Festive Specials',
  'Other',
];

export const GROCERY_CATEGORIES = [
  'Staples & Grains',
  'Oil & Ghee',
  'Spices & Masala',
  'Dairy & Bakery',
  'Beverages',
  'Snacks & Biscuits',
  'Personal Care',
  'Household',
];

export const ECOMMERCE_CATEGORIES = [
  'Featured',
  'Electronics',
  'Fashion',
  'Home & Kitchen',
  'Beauty & Care',
  'Accessories',
  'Combos',
  'Other',
];

export const WHOLESALE_CATEGORIES = [
  'FMCG Bulk',
  'Staples & Grains',
  'Beverages',
  'Apparel Lots',
  'Hardware & Tools',
  'Packaging',
  'Other',
];

export const GENERAL_CATEGORIES = [
  'General',
  'Featured',
  'Accessories',
  'Beverages & Snacks',
  'Personal Care',
  'Electronics',
  'Services',
  'Other',
];

export function parseAddOnsString(raw: unknown): ParsedAddOnOption[] {
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => {
        if (typeof entry === 'string') return parseSingleAddOnToken(entry);
        if (entry && typeof entry === 'object') {
          const obj = entry as { name?: unknown; price?: unknown; label?: unknown };
          const name = String(obj.name ?? obj.label ?? '').trim();
          const price = Number(obj.price ?? 0);
          if (!name) return null;
          return { name, price: Number.isFinite(price) && price >= 0 ? price : 0 };
        }
        return null;
      })
      .filter((x): x is ParsedAddOnOption => Boolean(x));
  }
  const text = String(raw ?? '').trim();
  if (!text) return [];
  return text
    .split(/[,;\n]+/)
    .map((part) => parseSingleAddOnToken(part))
    .filter((x): x is ParsedAddOnOption => Boolean(x));
}

function parseSingleAddOnToken(token: string): ParsedAddOnOption | null {
  const cleaned = token.trim();
  if (!cleaned) return null;
  // Supports: "Extra Cheese:40", "Extra Cheese - 40", "Extra Cheese (₹40)", "Extra Cheese (+40)", "Extra Cheese"
  const m = cleaned.match(/^(.+?)\s*(?::|=|[-–]\s*₹?|\(\s*\+?₹?\s*)(\d+(?:\.\d{1,2})?)\s*\)?$/);
  if (m) {
    return {
      name: m[1].trim(),
      price: Math.max(0, Number(m[2]) || 0),
    };
  }
  return { name: cleaned, price: 0 };
}

export function formatAddOnsString(raw: unknown): string {
  const list = parseAddOnsString(raw);
  return list
    .map((opt) => (opt.price > 0 ? `${opt.name}:${opt.price}` : opt.name))
    .join(', ');
}

export function normalizeItemType(raw: unknown): 'Veg' | 'Non-Veg' | 'Egg' | 'Other' {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return 'Veg';
  if (v.includes('non') || v === 'nv' || v.includes('chicken') || v.includes('mutton') || v.includes('fish')) {
    return 'Non-Veg';
  }
  if (v.includes('egg')) return 'Egg';
  if (v === 'veg' || v.includes('vegetarian') || v === 'v' || v.includes('pure veg')) return 'Veg';
  return 'Other';
}

export function normalizeAvailability(raw: unknown): 'Available' | 'Unavailable' {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return 'Available';
  if (
    v === 'unavailable' ||
    v === 'out' ||
    v === 'no' ||
    v === 'false' ||
    v === '0' ||
    v.includes('sold out') ||
    v.includes('not available') ||
    v.includes('disabled')
  ) {
    return 'Unavailable';
  }
  return 'Available';
}

const BASE_SCHEMAS: Record<BusinessTypeKey, IndustryExcelSchema> = {
  restaurant: {
    businessType: 'restaurant',
    templateFilename: 'SmartBill_Restaurant_Menu_Template.xlsx',
    stockTemplateFilename: 'SmartBill_Restaurant_Menu_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Restaurant_Menu',
    sheetName: 'Restaurant Menu',
    templateLabel: 'Restaurant Menu Template',
    catalogTitleBillingOnly: 'Menu / Items',
    catalogTitleStock: 'Menu & Stock',
    catalogSubtitleBillingOnly: 'Manage dishes, categories, veg/non-veg tags, portion sizes, add-ons & menu imports — no stock tracking required.',
    catalogSubtitleStock: 'Manage your restaurant menu, add-ons, availability and optional ingredient/item stock counts.',
    addItemLabel: 'Add Menu Item',
    editItemLabel: 'Edit Menu Item',
    itemNounSingular: 'Menu Item',
    itemNounPlural: 'Menu Items',
    searchPlaceholder: 'Search dish, PID, category...',
    importModalTitle: 'Import Restaurant Menu from Excel / CSV',
    suggestedCategories: RESTAURANT_CATEGORIES,
    columns: [
      { key: 'name', header: 'Item Name', sample: 'Veg Noodles', required: true },
      { key: 'category', header: 'Category', sample: 'Chinese', required: true },
      { key: 'subCategory', header: 'Subcategory', sample: 'Noodles & Rice' },
      { key: 'price', header: 'Selling Price', sample: 180, required: true },
      { key: 'description', header: 'Description', sample: 'Wok-tossed noodles with crisp vegetables' },
      { key: 'itemType', header: 'Item Type', sample: 'Veg' },
      { key: 'portionSize', header: 'Portion / Serving Size', sample: 'Full Plate' },
      { key: 'prepNotes', header: 'Preparation Notes', sample: 'Medium spicy' },
      { key: 'addOns', header: 'Add-ons', sample: 'Extra Sauce:20, Paneer Topping:50' },
      { key: 'availability', header: 'Availability', sample: 'Available' },
    ],
    sampleRows: [
      {
        'Item Name': 'Veg Noodles',
        Category: 'Chinese',
        Subcategory: 'Noodles',
        'Selling Price': 180,
        Description: 'Classic wok-tossed vegetable hakka noodles',
        'Item Type': 'Veg',
        'Portion / Serving Size': 'Full',
        'Preparation Notes': 'Less oil option',
        'Add-ons': 'Extra Sauce:20, Paneer Topping:50',
        Availability: 'Available',
      },
      {
        'Item Name': 'Paneer Chilli',
        Category: 'Chinese',
        Subcategory: 'Starters',
        'Selling Price': 220,
        Description: 'Crispy cottage cheese tossed in garlic chilli sauce',
        'Item Type': 'Veg',
        'Portion / Serving Size': '8 pcs',
        'Preparation Notes': 'Dry or Gravy',
        'Add-ons': 'Extra Gravy:30',
        Availability: 'Available',
      },
      {
        'Item Name': 'Margherita Pizza',
        Category: 'Italian',
        Subcategory: 'Pizza',
        'Selling Price': 250,
        Description: 'Fresh tomato sauce and mozzarella cheese',
        'Item Type': 'Veg',
        'Portion / Serving Size': 'Regular (8")',
        'Preparation Notes': 'Thin crust',
        'Add-ons': 'Extra Cheese:40, Olives:30',
        Availability: 'Available',
      },
      {
        'Item Name': 'Cold Coffee',
        Category: 'Beverages',
        Subcategory: 'Cold Drinks',
        'Selling Price': 120,
        Description: 'Chilled creamy espresso blend',
        'Item Type': 'Veg',
        'Portion / Serving Size': '300 ml',
        'Preparation Notes': 'Served chilled',
        'Add-ons': 'Ice Cream Scoop:40',
        Availability: 'Available',
      },
      {
        'Item Name': 'Masala Dosa',
        Category: 'South Indian',
        Subcategory: 'Dosa',
        'Selling Price': 100,
        Description: 'Crisp rice crepe with spiced potato filling',
        'Item Type': 'Veg',
        'Portion / Serving Size': '1 pc',
        'Preparation Notes': 'Served with chutney & sambar',
        'Add-ons': 'Extra Butter:20, Cheese:35',
        Availability: 'Available',
      },
    ],
    previewColumns: ['pid', 'name', 'category', 'itemType', 'portion', 'price', 'availability'],
    disallowedAutoFields: ['size', 'color', 'fabric', 'designNo', 'brand'],
  },

  bakery: {
    businessType: 'bakery',
    templateFilename: 'SmartBill_Bakery_Products_Template.xlsx',
    stockTemplateFilename: 'SmartBill_Bakery_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Bakery_Products',
    sheetName: 'Bakery Items',
    templateLabel: 'Bakery Products Template',
    catalogTitleBillingOnly: 'Bakery Menu / Items',
    catalogTitleStock: 'Bakery Items & Stock',
    catalogSubtitleBillingOnly: 'Manage cakes, pastries, flavours, weights & pricing — no stock tracking required.',
    catalogSubtitleStock: 'Manage bakery items, flavours, weights and daily counter stock counts.',
    addItemLabel: 'Add Bakery Item',
    editItemLabel: 'Edit Bakery Item',
    itemNounSingular: 'Bakery Item',
    itemNounPlural: 'Bakery Items',
    searchPlaceholder: 'Search cake, pastry, PID, flavour...',
    importModalTitle: 'Import Bakery Items from Excel / CSV',
    suggestedCategories: BAKERY_CATEGORIES,
    columns: [
      { key: 'name', header: 'Item Name', sample: 'Chocolate Truffle Cake', required: true },
      { key: 'category', header: 'Category', sample: 'Cakes', required: true },
      { key: 'flavour', header: 'Flavour', sample: 'Belgian Chocolate' },
      { key: 'weightSize', header: 'Weight/Size', sample: '500g' },
      { key: 'price', header: 'Price', sample: 450, required: true },
      { key: 'description', header: 'Description', sample: 'Rich layered chocolate truffle sponge' },
    ],
    sampleRows: [
      { 'Item Name': 'Chocolate Truffle Cake', Category: 'Cakes', Flavour: 'Chocolate', 'Weight/Size': '500g', Price: 450, Description: 'Rich dark chocolate ganache cake' },
      { 'Item Name': 'Red Velvet Pastry', Category: 'Pastries', Flavour: 'Red Velvet', 'Weight/Size': '1 Slice', Price: 90, Description: 'Soft cream cheese frosting pastry' },
      { 'Item Name': 'Garlic Bread Loaf', Category: 'Breads', Flavour: 'Garlic Herb', 'Weight/Size': '250g', Price: 80, Description: 'Freshly baked herb butter loaf' },
    ],
    previewColumns: ['pid', 'name', 'category', 'flavour', 'weightSize', 'price'],
    disallowedAutoFields: ['size', 'color', 'fabric', 'designNo'],
  },

  clothing: {
    businessType: 'clothing',
    templateFilename: 'SmartBill_Clothing_Products_Template.xlsx',
    stockTemplateFilename: 'SmartBill_Clothing_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Clothing_Products',
    sheetName: 'Clothing Products',
    templateLabel: 'Clothing Products Template',
    catalogTitleBillingOnly: 'Clothing Catalogue',
    catalogTitleStock: 'Clothing Inventory & Stock',
    catalogSubtitleBillingOnly: 'Manage apparel by design number, size, colour, fabric & price — no stock tracking required.',
    catalogSubtitleStock: 'Manage apparel catalogue, design numbers, size/colour stock levels & Excel imports.',
    addItemLabel: 'Add Garment',
    editItemLabel: 'Edit Garment',
    itemNounSingular: 'Garment',
    itemNounPlural: 'Products',
    searchPlaceholder: 'Search garment, PID, design no, size...',
    importModalTitle: 'Import Clothing Products from Excel / CSV',
    suggestedCategories: CLOTHING_CATEGORIES,
    columns: [
      { key: 'name', header: 'Product Name', sample: 'Linen Casual Shirt', required: true },
      { key: 'designNo', header: 'Design Number', sample: 'DSN-101' },
      { key: 'size', header: 'Size', sample: 'L' },
      { key: 'color', header: 'Colour', sample: 'Sky Blue' },
      { key: 'fabric', header: 'Fabric', sample: 'Pure Linen' },
      { key: 'category', header: 'Category', sample: 'Shirts', required: true },
      { key: 'price', header: 'Price', sample: 1299, required: true },
    ],
    sampleRows: [
      { 'Product Name': 'Linen Casual Shirt', 'Design Number': 'DSN-101', Size: 'L', Colour: 'Sky Blue', Fabric: 'Pure Linen', Category: 'Shirts', Price: 1299 },
      { 'Product Name': 'Cotton Printed Kurta', 'Design Number': 'DSN-204', Size: 'M', Colour: 'Mustard', Fabric: 'Cotton', Category: 'Kurtas & Ethnic', Price: 899 },
    ],
    previewColumns: ['pid', 'name', 'designNo', 'category', 'size', 'color', 'fabric', 'price'],
  },

  gift_shop: {
    businessType: 'gift_shop',
    templateFilename: 'SmartBill_Gift_Items_Template.xlsx',
    stockTemplateFilename: 'SmartBill_Gift_Items_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Gift_Items',
    sheetName: 'Gift Items',
    templateLabel: 'Gift Items Template',
    catalogTitleBillingOnly: 'Gift Items',
    catalogTitleStock: 'Gift Items & Stock',
    catalogSubtitleBillingOnly: 'Manage gift items, designs, colours, descriptions & pricing — no stock tracking required.',
    catalogSubtitleStock: 'Manage gift catalogue, designs, colours & branch stock counts.',
    addItemLabel: 'Add Gift Item',
    editItemLabel: 'Edit Gift Item',
    itemNounSingular: 'Gift Item',
    itemNounPlural: 'Gift Items',
    searchPlaceholder: 'Search gift item, PID, design, colour...',
    importModalTitle: 'Import Gift Items from Excel / CSV',
    suggestedCategories: GIFT_SHOP_CATEGORIES,
    columns: [
      { key: 'name', header: 'Item Name', sample: 'Wooden Photo Frame', required: true },
      { key: 'category', header: 'Category', sample: 'Mugs & Frames', required: true },
      { key: 'designNo', header: 'Design', sample: 'Floral Engraved' },
      { key: 'color', header: 'Colour', sample: 'Walnut Brown' },
      { key: 'price', header: 'Price', sample: 499, required: true },
      { key: 'description', header: 'Description', sample: '6x8 inch wooden frame with gift box' },
    ],
    sampleRows: [
      { 'Item Name': 'Wooden Photo Frame', Category: 'Mugs & Frames', Design: 'Floral Engraved', Colour: 'Walnut Brown', Price: 499, Description: '6x8 inch frame with gift wrap' },
      { 'Item Name': 'Ceramic Couple Mug Set', Category: 'Combos & Hampers', Design: 'Minimal Print', Colour: 'White', Price: 650, Description: 'Set of 2 ceramic mugs in box' },
    ],
    previewColumns: ['pid', 'name', 'category', 'designNo', 'color', 'price'],
  },

  grocery: {
    businessType: 'grocery',
    templateFilename: 'SmartBill_Grocery_Products_Template.xlsx',
    stockTemplateFilename: 'SmartBill_Grocery_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Grocery_Products',
    sheetName: 'Grocery Products',
    templateLabel: 'Grocery Products Template',
    catalogTitleBillingOnly: 'Grocery Products',
    catalogTitleStock: 'Grocery Inventory & Stock',
    catalogSubtitleBillingOnly: 'Manage grocery items, units, MRP, selling prices, batches & expiry dates.',
    catalogSubtitleStock: 'Manage grocery items, units, MRP discounts, batches, expiry & branch stock.',
    addItemLabel: 'Add Product',
    editItemLabel: 'Edit Product',
    itemNounSingular: 'Product',
    itemNounPlural: 'Products',
    searchPlaceholder: 'Search grocery item, PID, barcode, category...',
    importModalTitle: 'Import Grocery Products from Excel / CSV',
    suggestedCategories: GROCERY_CATEGORIES,
    columns: [
      { key: 'name', header: 'Product Name', sample: 'Basmati Rice 1kg', required: true },
      { key: 'category', header: 'Category', sample: 'Staples & Grains', required: true },
      { key: 'unit', header: 'Unit', sample: 'kg' },
      { key: 'mrp', header: 'MRP', sample: 140 },
      { key: 'price', header: 'Selling Price', sample: 125, required: true },
      { key: 'batchNumber', header: 'Batch', sample: 'BCH-2026-01' },
      { key: 'expiryDate', header: 'Expiry', sample: '2027-06-30' },
    ],
    sampleRows: [
      { 'Product Name': 'Basmati Rice 1kg', Category: 'Staples & Grains', Unit: 'kg', MRP: 140, 'Selling Price': 125, Batch: 'BCH-2026-01', Expiry: '2027-06-30' },
      { 'Product Name': 'Toned Milk 1L', Category: 'Dairy & Bakery', Unit: 'ltr', MRP: 68, 'Selling Price': 66, Batch: 'MLK-102', Expiry: '2026-12-30' },
    ],
    previewColumns: ['pid', 'name', 'category', 'unit', 'mrp', 'price'],
  },

  ecommerce: {
    businessType: 'ecommerce',
    templateFilename: 'SmartBill_Ecommerce_Products_Template.xlsx',
    stockTemplateFilename: 'SmartBill_Ecommerce_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Ecommerce_Products',
    sheetName: 'E-Commerce Products',
    templateLabel: 'E-Commerce Products Template',
    catalogTitleBillingOnly: 'Products',
    catalogTitleStock: 'Products & Stock',
    catalogSubtitleBillingOnly: 'Manage online catalog PIDs, optional SKUs, descriptions, variants & attributes.',
    catalogSubtitleStock: 'Manage e-commerce catalog, variants, SKUs, auto PIDs & multi-branch stock.',
    addItemLabel: 'Add Product',
    editItemLabel: 'Edit Product',
    itemNounSingular: 'Product',
    itemNounPlural: 'Products',
    searchPlaceholder: 'Search product, PID, SKU, category...',
    importModalTitle: 'Import E-Commerce Products from Excel / CSV',
    suggestedCategories: ECOMMERCE_CATEGORIES,
    columns: [
      { key: 'name', header: 'Product Name', sample: 'Wireless Earbuds Pro', required: true },
      { key: 'productCode', header: 'PID', sample: '' },
      { key: 'sku', header: 'SKU', sample: '' },
      { key: 'category', header: 'Category', sample: 'Electronics', required: true },
      { key: 'description', header: 'Description', sample: 'Bluetooth 5.3 earbuds with charging case' },
      { key: 'price', header: 'Price', sample: 1499, required: true },
      { key: 'variants', header: 'Variants', sample: 'Black / White' },
      { key: 'attributes', header: 'Attributes', sample: 'Warranty: 1 Year' },
    ],
    sampleRows: [
      { 'Product Name': 'Wireless Earbuds Pro', PID: '', SKU: '', Category: 'Electronics', Description: 'Noise isolating Bluetooth earbuds', Price: 1499, Variants: 'Black, White', Attributes: 'Warranty: 1 Year' },
      { 'Product Name': 'Canvas Tote Bag', PID: '', SKU: '', Category: 'Accessories', Description: 'Reusable heavy-duty tote bag', Price: 399, Variants: 'Natural, Navy', Attributes: 'Washable' },
    ],
    previewColumns: ['pid', 'name', 'sku', 'category', 'price'],
  },

  wholesale: {
    businessType: 'wholesale',
    templateFilename: 'SmartBill_Wholesale_Products_Template.xlsx',
    stockTemplateFilename: 'SmartBill_Wholesale_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Wholesale_Products',
    sheetName: 'Wholesale Products',
    templateLabel: 'Wholesale Products Template',
    catalogTitleBillingOnly: 'Wholesale Products',
    catalogTitleStock: 'Wholesale Inventory & Stock',
    catalogSubtitleBillingOnly: 'Manage wholesale catalog, MOQ, bulk rates & descriptions.',
    catalogSubtitleStock: 'Manage bulk SKUs, MOQ, wholesale pricing & warehouse stock levels.',
    addItemLabel: 'Add Product',
    editItemLabel: 'Edit Product',
    itemNounSingular: 'Product',
    itemNounPlural: 'Products',
    searchPlaceholder: 'Search product, PID, SKU, category...',
    importModalTitle: 'Import Wholesale Products from Excel / CSV',
    suggestedCategories: WHOLESALE_CATEGORIES,
    columns: [
      { key: 'name', header: 'Product Name', sample: 'Detergent Box (24 pcs)', required: true },
      { key: 'productCode', header: 'PID', sample: '' },
      { key: 'sku', header: 'SKU', sample: '' },
      { key: 'category', header: 'Category', sample: 'FMCG Bulk', required: true },
      { key: 'unit', header: 'Unit', sample: 'box' },
      { key: 'moq', header: 'MOQ', sample: 5 },
      { key: 'wholesalePrice', header: 'Wholesale Price', sample: 820 },
      { key: 'price', header: 'Selling Price', sample: 850, required: true },
      { key: 'description', header: 'Description', sample: 'Master carton of 24 packs' },
    ],
    sampleRows: [
      { 'Product Name': 'Detergent Box (24 pcs)', PID: '', SKU: '', Category: 'FMCG Bulk', Unit: 'box', MOQ: 5, 'Wholesale Price': 820, 'Selling Price': 850, Description: 'Master carton of 24 packs' },
    ],
    previewColumns: ['pid', 'name', 'sku', 'category', 'unit', 'price'],
  },

  general_retail: {
    businessType: 'general_retail',
    templateFilename: 'SmartBill_General_Products_Template.xlsx',
    stockTemplateFilename: 'SmartBill_General_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_General_Products',
    sheetName: 'Products',
    templateLabel: 'General Products Template',
    catalogTitleBillingOnly: 'Products & Services',
    catalogTitleStock: 'Inventory & Stock',
    catalogSubtitleBillingOnly: 'Manage products, categories, auto-generated PIDs & descriptions — no stock tracking required.',
    catalogSubtitleStock: 'Manage auto-generated PIDs, optional SKUs, pricing, QR codes & bulk Excel imports.',
    addItemLabel: 'Add Product',
    editItemLabel: 'Edit Product',
    itemNounSingular: 'Product',
    itemNounPlural: 'Products',
    searchPlaceholder: 'Search PID, product, category...',
    importModalTitle: 'Import Products from Excel / CSV',
    suggestedCategories: GENERAL_CATEGORIES,
    columns: [
      { key: 'name', header: 'Product Name', sample: 'Stainless Water Bottle', required: true },
      { key: 'category', header: 'Category', sample: 'General', required: true },
      { key: 'productCode', header: 'PID', sample: '' },
      { key: 'price', header: 'Selling Price', sample: 399, required: true },
      { key: 'description', header: 'Description', sample: '750ml insulated stainless bottle' },
    ],
    sampleRows: [
      { 'Product Name': 'Stainless Water Bottle', Category: 'General', PID: '', 'Selling Price': 399, Description: '750ml insulated bottle' },
      { 'Product Name': 'Notebook A5 Ruled', Category: 'General', PID: '', 'Selling Price': 95, Description: '160 pages hardcover' },
    ],
    previewColumns: ['pid', 'name', 'category', 'price'],
  },

  custom: {
    businessType: 'custom',
    templateFilename: 'SmartBill_General_Products_Template.xlsx',
    stockTemplateFilename: 'SmartBill_General_Stock_Template.xlsx',
    exportPrefix: 'SmartBill_Products',
    sheetName: 'Products',
    templateLabel: 'General Products Template',
    catalogTitleBillingOnly: 'Products & Services',
    catalogTitleStock: 'Inventory & Stock',
    catalogSubtitleBillingOnly: 'Manage products or services, auto-generated PIDs & prices — no stock tracking required.',
    catalogSubtitleStock: 'Manage products, auto-generated PIDs, pricing & stock counts.',
    addItemLabel: 'Add Item',
    editItemLabel: 'Edit Item',
    itemNounSingular: 'Item',
    itemNounPlural: 'Items',
    searchPlaceholder: 'Search PID, item, category...',
    importModalTitle: 'Import Items from Excel / CSV',
    suggestedCategories: GENERAL_CATEGORIES,
    columns: [
      { key: 'name', header: 'Product Name', sample: 'Standard Service Item', required: true },
      { key: 'category', header: 'Category', sample: 'General', required: true },
      { key: 'productCode', header: 'PID', sample: '' },
      { key: 'price', header: 'Selling Price', sample: 500, required: true },
      { key: 'description', header: 'Description', sample: 'Short description' },
    ],
    sampleRows: [
      { 'Product Name': 'Standard Service Item', Category: 'General', PID: '', 'Selling Price': 500, Description: 'Short item description' },
    ],
    previewColumns: ['pid', 'name', 'category', 'price'],
  },
};

export function getIndustryExcelSchema(businessType?: string | null): IndustryExcelSchema {
  const key = (businessType || 'general_retail') as BusinessTypeKey;
  return BASE_SCHEMAS[key] ?? BASE_SCHEMAS.general_retail;
}

export function getTemplateFilename(businessType?: string | null, inventoryEnabled = false): string {
  const schema = getIndustryExcelSchema(businessType);
  return inventoryEnabled ? schema.stockTemplateFilename : schema.templateFilename;
}

export function getTemplateColumns(businessType?: string | null, inventoryEnabled = false): IndustryExcelColumnDef[] {
  const schema = getIndustryExcelSchema(businessType);
  if (!inventoryEnabled) return schema.columns;
  const existingKeys = new Set(schema.columns.map((c) => c.key));
  return [...schema.columns, ...STOCK_SUFFIX_COLUMNS.filter((c) => !existingKeys.has(c.key))];
}

export function isRestaurantType(businessType?: string | null): boolean {
  return businessType === 'restaurant';
}

export function isFoodServiceType(businessType?: string | null): boolean {
  return businessType === 'restaurant' || businessType === 'bakery';
}
