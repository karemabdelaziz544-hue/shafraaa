const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function createReactHarness() {
  let states = [];
  let stateIdx = 0;
  let refs = [];
  let refIdx = 0;
  let memos = [];
  let memoIdx = 0;
  let currentComponent = null;
  let currentProps = {};
  let lastTree = null;

  const ReactMock = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      const flatChildren = [];
      const pushChild = (c) => {
        if (Array.isArray(c)) {
          for (const item of c) pushChild(item);
        } else if (c !== null && c !== undefined && c !== false && c !== true) {
          flatChildren.push(c);
        }
      };
      pushChild(children);
      return {
        $$typeof: 'mock.element',
        type,
        props: { ...(props || {}), children: flatChildren },
      };
    },
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (updater) => {
        const prev = states[idx];
        states[idx] = typeof updater === 'function' ? updater(prev) : updater;
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
    },
    useMemo(factory) {
      const idx = memoIdx++;
      memos[idx] = factory();
      return memos[idx];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect() {},
  };

  function expand(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(expand).filter((x) => x !== null);
    if (typeof node === 'object' && node.$$typeof === 'mock.element') {
      if (typeof node.type === 'function') {
        return expand(node.type(node.props));
      }
      const children = (node.props.children || []).map(expand).filter((x) => x !== null);
      return { ...node, props: { ...node.props, children } };
    }
    return node;
  }

  function render(Component, props = {}) {
    currentComponent = Component;
    currentProps = props;
    stateIdx = 0;
    refIdx = 0;
    memoIdx = 0;
    lastTree = expand(Component(props));
    return lastTree;
  }

  function rerender(nextProps = currentProps) {
    return render(currentComponent, nextProps);
  }

  return { ReactMock, render, rerender };
}

function getText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getText).join('');
  if (typeof node === 'object' && node.props && node.props.children) {
    return getText(node.props.children);
  }
  return '';
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (typeof node === 'object' && node.$$typeof === 'mock.element') {
    if (predicate(node)) out.push(node);
    if (node.props && node.props.children) {
      findAll(node.props.children, predicate, out);
    }
  }
  return out;
}

function loadTsModule(relPath, extraMocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: fullPath,
  });

  const mod = { exports: {} };
  const customRequire = (req) => {
    if (Object.prototype.hasOwnProperty.call(extraMocks, req)) {
      return extraMocks[req];
    }
    if (req.startsWith('@/lib/')) {
      const sub = req.replace(/^@\//, '');
      const tsPath = path.resolve(__dirname, '..', `${sub}.ts`);
      if (fs.existsSync(tsPath)) {
        return loadTsModule(`${sub}.ts`, extraMocks);
      }
    }
    if (req.startsWith('@/components/')) {
      const sub = req.replace(/^@\//, '');
      const tsxPath = path.resolve(__dirname, '..', `${sub}.tsx`);
      if (fs.existsSync(tsxPath)) {
        return loadTsModule(`${sub}.tsx`, extraMocks);
      }
    }
    return require(req);
  };

  const fn = new Function('require', 'module', 'exports', outputText);
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

function createCommonMocks(ReactMock, shopState) {
  const passthrough = (tag) => ({ children, ...rest }) =>
    ReactMock.createElement(tag, rest, ...(children || []));

  const iconProxy = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === '__esModule') return true;
        return () => ReactMock.createElement('svg', { 'data-icon': String(prop) });
      },
    }
  );

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
    'next/link': ({ href, children, ...rest }) =>
      ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
    'next/dynamic': () => () => null,
    'framer-motion': {
      AnimatePresence: passthrough('div'),
      m: { div: passthrough('div') },
    },
    'lucide-react': iconProxy,
    '@/lib/store/shop-store': { useShop: () => shopState },
    '@/components/ui/button': { Button: passthrough('button') },
    '@/components/ui/input': { Input: (props) => ReactMock.createElement('input', props) },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('h3'),
      CardContent: passthrough('div'),
    },
    '@/components/ui/badge': { Badge: passthrough('span') },
    '@/components/ui/dialog': {
      Dialog: ({ isOpen, title, children }) =>
        isOpen
          ? ReactMock.createElement(
              'div',
              { 'data-dialog': 'open' },
              ReactMock.createElement('h3', null, title),
              ...(children || [])
            )
          : null,
    },
    '@/components/ui/skeleton': { PosSkeleton: () => null },
    '@/components/motion/toast-provider': {
      useToast: () => ({ successToast() {}, errorToast() {} }),
    },
    '@/lib/motion': { LIST_ITEM_TRANSITION: {} },
    '@/lib/formatters': {
      formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م`,
      formatArabicDateTime: (d) => String(d),
    },
    '@/lib/timezone': { getShopTodayDateKey: () => '2026-12-29' },
    '@/lib/validation': {
      findDuplicatePhone: () => null,
      validatePhone: () => ({ valid: true, normalized: '' }),
    },
  };
}

test('1) ملف الميجريشن 0025 يضيف الأعمدة الثلاثة بـ IF NOT EXISTS مع DEFAULT 0 على preparation_price فقط', () => {
  const sql = readRepo('supabase/migrations/20261229_000025_sale_line_preparation.sql');
  assert.ok(sql.includes('ALTER TABLE public.sales_invoice_items'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS preparation_id UUID REFERENCES public.preparations(id) ON DELETE SET NULL'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS preparation_name TEXT'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS preparation_price NUMERIC(12,2) NOT NULL DEFAULT 0'));
  assert.ok(!/UPDATE\s+public\./i.test(sql), 'لا يجب عمل backfill أو UPDATE');
  assert.ok(!/CREATE\s+POLICY/i.test(sql), 'لا يجب تعديل RLS');
});

test('2) SaleInvoiceItem والإدراج وقراءة الـ redacted select تتضمن حقول التجهيز، ومعادلات الربح والخصم والمخزون لم تتغير', () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes('preparationId?: string | null;'));
  assert.ok(storeSrc.includes('preparationName?: string | null;'));
  assert.ok(storeSrc.includes('preparationPrice?: number;'));
  assert.ok(storeSrc.includes('preparation_id: it.preparationId ?? null'));
  assert.ok(storeSrc.includes('preparation_name: it.preparationName ?? null'));
  assert.ok(storeSrc.includes('preparation_price: Number(it.preparationPrice || 0)'));

  // المعادلات وحراس الخصم وحركات المخزون باقية كما هي
  assert.ok(storeSrc.includes('const lineTotal = Number(Math.max(0, item.quantity * unitPrice - discount).toFixed(2));'));
  assert.ok(storeSrc.includes('const lineCost = Number((item.quantity * unitCost).toFixed(2));'));
  assert.ok(storeSrc.includes('const lineProfit = Number((lineTotal - lineCost).toFixed(2));'));
  assert.ok(storeSrc.includes("if (hasAnyDiscount && !can('pos.apply_discount'))"));
  assert.ok(storeSrc.includes('requestedMap.set(prod.id,'));

  // قراءة الفواتير المحجوبة تتضمن الأعمدة الثلاثة مع fallback عند غياب 0025
  const syncSrc = readRepo('src/lib/supabase/shop-sync.ts');
  assert.ok(syncSrc.includes('preparation_id, preparation_name, preparation_price'));
  assert.ok(syncSrc.includes('preparationId: item.preparation_id ?? null'));
  assert.ok(syncSrc.includes('preparationName: item.preparation_name ?? null'));
  assert.ok(syncSrc.includes('preparationPrice: Number(item.preparation_price || 0)'));

  // F2: عدم دفع معرف UUID مؤقت في products قبل رجوع RPC
  assert.ok(storeSrc.includes('const persistedProduct: Product = { ...newProduct, id: createdProductId };'));
});

test('3) السلة تفصل البنود حسب (productId + preparationId) وتفتح نافذة الاختيار عند وجود تجهيزات', async () => {
  const preps = [
    { id: 'prep-grill', name: 'مشوي', priceDelta: 15, sortOrder: 10, isActive: true, createdAt: '' },
    { id: 'prep-oil', name: 'زيت وليمون', priceDelta: 0, sortOrder: 20, isActive: true, createdAt: '' },
  ];
  const fish = {
    id: 'prod-fish',
    name: 'سمك بوري',
    barcode: '9001',
    categoryId: null,
    category: 'أسماك',
    preparationIds: ['prep-grill', 'prep-oil'],
    costPrice: 120,
    extraCost: 0,
    salePrice: 200,
    openingStock: 10,
    currentStock: 10,
    minStockAlert: 2,
    unit: 'كيلو',
    createdAt: '',
  };

  const createdPayloads = [];
  const harness = createReactHarness();
  const shopState = {
    products: [fish],
    categories: [],
    preparations: preps,
    features: { preparations: true },
    getProductPreparations: () => preps,
    customers: [],
    shopName: 'السطوحي',
    shopTimezone: 'Africa/Cairo',
    isDateLocked: () => ({ locked: false }),
    createSaleInvoice: async (payload) => {
      createdPayloads.push(payload);
      return { ok: true, invoice: { id: 'inv-1', items: [] } };
    },
    activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-29T08:00:00Z' },
    drawerSessions: [],
    reopenDrawerSession: async () => ({ ok: true }),
    addCustomer: async () => ({ ok: false }),
    can: () => true,
    isInitialLoading: false,
  };

  const mod = loadTsModule('app/sales/new/page.tsx', createCommonMocks(harness.ReactMock, shopState));
  const posSrc = readRepo('src/app/sales/new/page.tsx');
  assert.ok(posSrc.includes("return `${productId}:${preparationId || 'none'}`;"));

  let tree = harness.render(mod.default);
  const fishBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('سمك بوري'))[0];
  assert.ok(fishBtn);
  fishBtn.props.onClick();
  tree = harness.rerender();

  // نافذة اختيار التجهيز مفتوحة وفيها «مشوي» و«بدون تجهيز»
  const dialog = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(dialog, 'يجب فتح نافذة اختيار التجهيز');
  assert.ok(getText(dialog).includes('مشوي'));
  assert.ok(getText(dialog).includes('بدون تجهيز'));

  // اختيار «مشوي» (+15 -> 215)
  const grillBtn = findAll(dialog, (el) => el.type === 'button' && getText(el).includes('مشوي'))[0];
  grillBtn.props.onClick();
  tree = harness.rerender();

  // اختيار نفس الصنف مرة أخرى «بدون تجهيز» (200) -> سطرين منفصلين في السلة
  const fishBtn2 = findAll(tree, (el) => el.type === 'button' && getText(el).includes('سمك بوري'))[0];
  fishBtn2.props.onClick();
  tree = harness.rerender();
  const dialog2 = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  const noPrepBtn = findAll(dialog2, (el) => el.type === 'button' && getText(el).includes('بدون تجهيز'))[0];
  noPrepBtn.props.onClick();
  tree = harness.rerender();

  assert.ok(getText(tree).includes('سلة الفاتورة (2 أصناف)'));
  assert.ok(getText(tree).includes('215.00'));
  assert.ok(getText(tree).includes('200.00'));
});

test('4) قالب الطباعة يعرض التجهيز على سطر الصنف، ونموذج المنتجات يقيد تعديل التجهيزات بـ preparations.manage (F1)', () => {
  const harness = createReactHarness();
  const shopState = { shopName: 'السطوحي', ownerName: 'خالد' };
  const printMod = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(harness.ReactMock, shopState)
  );

  const tree = harness.render(printMod.InvoicePrintView, {
    invoice: {
      invoiceNumber: 'INV-2026-00010',
      createdAt: '2026-12-29T12:00:00Z',
      customerName: 'عميل نقدي',
      paymentMethod: 'cash',
      subtotal: 215,
      discount: 0,
      totalAmount: 215,
      paidAmount: 215,
      remainingAmount: 0,
      items: [
        {
          id: 'i1',
          productName: 'سمك بوري',
          preparationName: 'مشوي',
          preparationPrice: 15,
          quantity: 1,
          unitPrice: 215,
          lineTotal: 215,
        },
      ],
    },
    onClose: () => {},
  });

  const text = getText(tree);
  assert.ok(text.includes('سمك بوري'));
  assert.ok(text.includes('التجهيز: مشوي'));
  assert.ok(text.includes('+15 ج.م'));

  // F1: التجهيزات في نموذج المنتجات مقيدة بصلاحية preparations.manage
  const productsSrc = readRepo('src/app/products/page.tsx');
  assert.ok(productsSrc.includes("const canManagePreparations = can('preparations.manage');"));
  assert.ok(productsSrc.includes('features?.preparations && canManagePreparations && activePreparations.length > 0'));
  assert.ok(productsSrc.includes('features?.preparations && canManagePreparations'));
});
