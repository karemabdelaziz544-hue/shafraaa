const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function createReactHarness() {
  let states = [];
  let stateIdx = 0;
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
    useMemo(factory) {
      const idx = memoIdx++;
      memos[idx] = factory();
      return memos[idx];
    },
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

function createPosMocks(ReactMock) {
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
    'lucide-react': iconProxy,
    '@/components/ui/button': { Button: passthrough('button') },
    '@/components/ui/input': {
      Input: (props) => ReactMock.createElement('input', props),
    },
    '@/components/ui/badge': { Badge: passthrough('span') },
    '@/components/ui/card': { Card: passthrough('div') },
    '@/lib/formatters': { formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م` },
    '@/lib/design-tokens': { ICON_TOKENS: { strokeWidth: 1.75 } },
  };
}

const sampleCategories = [
  { id: 'parts', name: 'قطع غيار', parentId: null, sortOrder: 10 },
  { id: 'keys', name: 'مفاتيح', parentId: 'parts', sortOrder: 10 },
  { id: 'laser', name: 'ليزر', parentId: 'keys', sortOrder: 10 },
  { id: 'acc', name: 'إكسسوارات', parentId: null, sortOrder: 20 },
];

const sampleProducts = [
  {
    id: 'p-root',
    name: 'صنف رئيسي',
    barcode: '1001',
    categoryId: 'parts',
    category: 'قطع غيار',
    costPrice: 10,
    extraCost: 0,
    salePrice: 25,
    openingStock: 5,
    currentStock: 5,
    minStockAlert: 2,
    unit: 'قطعة',
    createdAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'p-leaf',
    name: 'مفتاح ليزر تويوتا',
    barcode: '1002',
    categoryId: 'laser',
    category: 'ليزر',
    costPrice: 30,
    extraCost: 0,
    salePrice: 75,
    openingStock: 10,
    currentStock: 10,
    minStockAlert: 2,
    unit: 'قطعة',
    createdAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'p-out',
    name: 'مفتاح منتهي',
    barcode: '1003',
    categoryId: 'laser',
    category: 'ليزر',
    costPrice: 15,
    extraCost: 0,
    salePrice: 40,
    openingStock: 0,
    currentStock: 0,
    minStockAlert: 2,
    unit: 'قطعة',
    createdAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'p-orphan',
    name: 'صنف قديم بدون تصنيف',
    barcode: '1004',
    categoryId: 'deleted-cat-id',
    category: 'قديم',
    costPrice: 5,
    extraCost: 0,
    salePrice: 15,
    openingStock: 3,
    currentStock: 3,
    minStockAlert: 1,
    unit: 'قطعة',
    createdAt: '2026-12-01T00:00:00Z',
  },
];

test('1) بطاقات الجذر تعرض كل الأصناف (الإجمالي) وعدد الأصناف المباشرة والفرعية وتجميع «بدون قسم»', () => {
  const harness = createReactHarness();
  const mod = loadTsModule(
    'components/pos/pos-category-browser.tsx',
    createPosMocks(harness.ReactMock)
  );

  const data = mod.preparePosCatalogData(sampleProducts, sampleCategories);
  const partsNode = data.nodeById.get('parts');
  assert.ok(partsNode);
  assert.strictEqual(partsNode.ownProductCount, 1);
  assert.strictEqual(partsNode.descendantProductCount, 2);

  // الصنف الذي لا يوجد قسمه في القائمة يُجمّع تحت «بدون قسم»
  assert.strictEqual(data.uncategorizedCount, 1);
  const orphanNode = data.nodeById.get(mod.POS_UNCATEGORIZED_ID);
  assert.ok(orphanNode);
  assert.strictEqual(orphanNode.name, 'بدون قسم');
  assert.strictEqual(orphanNode.ownProductCount, 1);

  const tree = harness.render(mod.PosCategoryBrowser, {
    products: sampleProducts,
    categories: sampleCategories,
    onAddProduct: () => {},
    activeCategoryId: null,
    onActiveCategoryChange: () => {},
    searchQuery: '',
    onSearchQueryChange: () => {},
    canViewCategories: true,
  });

  const text = getText(tree);
  assert.ok(text.includes('كل الأصناف'));
  assert.ok(text.includes('4'), 'إجمالي الأصناف');
  assert.ok(text.includes('قطع غيار'));
  assert.ok(text.includes('+2 فرعي'));
  assert.ok(text.includes('بدون قسم'));
});

test('2) بناء مسار التنقل (breadcrumb) والرجوع وحماية الأصناف المنتهية (currentStock <= 0)', () => {
  const harness = createReactHarness();
  const added = [];
  const changes = [];
  const mod = loadTsModule(
    'components/pos/pos-category-browser.tsx',
    createPosMocks(harness.ReactMock)
  );

  const data = mod.preparePosCatalogData(sampleProducts, sampleCategories);
  assert.deepStrictEqual(data.getBreadcrumb('laser'), [
    { id: null, name: 'كل الأقسام' },
    { id: 'parts', name: 'قطع غيار' },
    { id: 'keys', name: 'مفاتيح' },
    { id: 'laser', name: 'ليزر' },
  ]);
  assert.strictEqual(data.getBackTargetId('laser'), 'keys');
  assert.strictEqual(data.getBackTargetId('parts'), null);
  assert.strictEqual(data.getBackTargetId(mod.POS_ALL_PRODUCTS_ID), null);

  const tree = harness.render(mod.PosCategoryBrowser, {
    products: sampleProducts,
    categories: sampleCategories,
    onAddProduct: (p) => added.push(p.id),
    activeCategoryId: 'laser',
    onActiveCategoryChange: (id) => changes.push(id),
    searchQuery: '',
    onSearchQueryChange: () => {},
    canViewCategories: true,
  });

  const nav = findAll(tree, (el) => el.type === 'nav')[0];
  assert.ok(nav);
  const navText = getText(nav);
  assert.ok(navText.includes('كل الأقسام'));
  assert.ok(navText.includes('قطع غيار'));
  assert.ok(navText.includes('مفاتيح'));
  assert.ok(navText.includes('ليزر'));

  // النقر على صنف متاح يضيف للسلة، بينما المنتهي معطّل ولا يستدعي onAddProduct
  const activeBtn = findAll(
    tree,
    (el) => el.type === 'button' && getText(el).includes('مفتاح ليزر تويوتا')
  )[0];
  const outBtn = findAll(
    tree,
    (el) => el.type === 'button' && getText(el).includes('مفتاح منتهي')
  )[0];

  assert.ok(activeBtn && !activeBtn.props.disabled);
  assert.ok(outBtn && outBtn.props.disabled);
  assert.ok(getText(outBtn).includes('نفد المخزون (0)'));

  activeBtn.props.onClick();
  outBtn.props.onClick();
  assert.deepStrictEqual(added, ['p-leaf']);

  // زر رجوع يعود للقسم الأب 'keys'
  const backBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('رجوع'))[0];
  backBtn.props.onClick();
  assert.deepStrictEqual(changes, ['keys']);
});

test('3) البحث يتجاهل القسم النشط ويعرض النتائج على مستوى المحل مع المسار الكامل', () => {
  const harness = createReactHarness();
  const mod = loadTsModule(
    'components/pos/pos-category-browser.tsx',
    createPosMocks(harness.ReactMock)
  );

  // القسم النشط 'acc' (فارغ)، لكن البحث عن «تويوتا» يجد صنف «ليزر» مع مساره الكامل
  const tree = harness.render(mod.PosCategoryBrowser, {
    products: sampleProducts,
    categories: sampleCategories,
    onAddProduct: () => {},
    activeCategoryId: 'acc',
    onActiveCategoryChange: () => {},
    searchQuery: 'تويوتا',
    onSearchQueryChange: () => {},
    canViewCategories: false,
  });

  const text = getText(tree);
  assert.ok(text.includes('مفتاح ليزر تويوتا'));
  assert.ok(text.includes('قطع غيار › مفاتيح › ليزر'));
  assert.ok(!text.includes('هذا القسم لا يحتوي على أصناف'));

  // مسح البحث يعيد المستخدم إلى القسم النشط 'acc'
  const clearedTree = harness.rerender({
    products: sampleProducts,
    categories: sampleCategories,
    onAddProduct: () => {},
    activeCategoryId: 'acc',
    onActiveCategoryChange: () => {},
    searchQuery: '',
    onSearchQueryChange: () => {},
    canViewCategories: false,
  });
  assert.ok(getText(clearedTree).includes('هذا القسم لا يحتوي على أصناف'));
});

test('4) عند غياب الأقسام يعرض الشبكة المسطحة ويُظهر رابط /categories لمن يملك categories.view فقط', () => {
  const harness = createReactHarness();
  const mod = loadTsModule(
    'components/pos/pos-category-browser.tsx',
    createPosMocks(harness.ReactMock)
  );

  const adminTree = harness.render(mod.PosCategoryBrowser, {
    products: sampleProducts,
    categories: [],
    onAddProduct: () => {},
    activeCategoryId: null,
    onActiveCategoryChange: () => {},
    searchQuery: '',
    onSearchQueryChange: () => {},
    canViewCategories: true,
  });
  const adminLink = findAll(adminTree, (el) => el.type === 'a' && el.props.href === '/categories')[0];
  assert.ok(adminLink, 'يجب إظهار رابط /categories عند canViewCategories=true');
  assert.ok(getText(adminTree).includes('مفتاح ليزر تويوتا'));

  const cashierTree = harness.render(mod.PosCategoryBrowser, {
    products: sampleProducts,
    categories: [],
    onAddProduct: () => {},
    activeCategoryId: null,
    onActiveCategoryChange: () => {},
    searchQuery: '',
    onSearchQueryChange: () => {},
    canViewCategories: false,
  });
  const cashierLink = findAll(cashierTree, (el) => el.type === 'a' && el.props.href === '/categories')[0];
  assert.strictEqual(cashierLink, undefined, 'لا يظهر رابط /categories عند canViewCategories=false');
  assert.ok(getText(cashierTree).includes('مفتاح ليزر تويوتا'));
});

test('5) ربط شاشة الكاشير (sales/new/page.tsx) يحفظ إعادة التعيين بعد البيع وتلميح الباركود وقراءة الأقسام للكاشير', () => {
  const posSrc = fs.readFileSync(path.resolve(__dirname, '../app/sales/new/page.tsx'), 'utf8');
  assert.ok(posSrc.includes('<PosCategoryBrowser'));
  assert.ok(posSrc.includes('setActiveCategoryId(null)'));
  assert.ok(posSrc.includes('setScannedHint('));
  assert.ok(posSrc.includes("BarcodeScannerModal"));
  assert.ok(posSrc.includes('handleBarcodeScan'));

  const syncSrc = fs.readFileSync(path.resolve(__dirname, '../lib/supabase/shop-sync.ts'), 'utf8');
  assert.ok(syncSrc.includes("permissions['pos.view']"), 'يجب تحميل الأقسام لمن يملك pos.view');
});
