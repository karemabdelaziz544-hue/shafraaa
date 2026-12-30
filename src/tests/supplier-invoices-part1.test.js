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
    return expand(Component(props));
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
    if (req.startsWith('./') || req.startsWith('../')) {
      const resolved = path.resolve(path.dirname(fullPath), `${req}.ts`);
      if (fs.existsSync(resolved)) {
        const subRel = path.relative(path.resolve(__dirname, '..'), resolved);
        return loadTsModule(subRel, extraMocks);
      }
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

function createSuppliersMocks(ReactMock, shopState) {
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

  const realFormatters = loadTsModule('lib/formatters.ts');
  const realTimezone = loadTsModule('lib/timezone.ts');

  return {
    react: Object.assign({ default: ReactMock }, ReactMock),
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
              { 'data-dialog': 'open', 'data-title': title },
              ReactMock.createElement('h3', null, title),
              ...(children || [])
            )
          : null,
    },
    '@/components/ui/skeleton': {
      TableSkeletonRows: () => null,
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({ successToast() {}, errorToast() {} }),
    },
    '@/lib/motion': { LIST_ITEM_TRANSITION: {} },
    '@/lib/formatters': realFormatters,
    '@/lib/timezone': realTimezone,
  };
}

test('formatArabicDateParts splits Arabic date and time in shop timezone and handles date-only keys', () => {
  const formatters = loadTsModule('lib/formatters.ts');
  // 2026-12-15T22:30:00Z is 2026-12-16 00:30 in Africa/Cairo (UTC+2)
  const parts = formatters.formatArabicDateParts('2026-12-15T22:30:00Z', 'Africa/Cairo');
  assert.ok(parts.date.length > 0);
  assert.ok(parts.time.length > 0);
  const dateOnly = formatters.formatArabicDateParts('2026-12-15', 'Africa/Cairo');
  assert.ok(dateOnly.date.length > 0);
  assert.strictEqual(dateOnly.time, '');
  assert.deepStrictEqual(formatters.formatArabicDateParts('', 'Africa/Cairo'), { date: '', time: '' });
});

test('getStockReferenceLink resolves purchase invoice number & supplier name and falls back when missing', () => {
  const stockLedger = loadTsModule('lib/stock-ledger.ts');
  const resolved = stockLedger.getStockReferenceLink('purchase_invoice', 'abc12345-6789', {
    purchaseInvoice: (id) =>
      id === 'abc12345-6789'
        ? { invoiceNumber: 'PUR-2026-00055', supplierName: 'مورد السلام', createdAt: '2026-12-15T10:00:00Z' }
        : null,
  });
  assert.strictEqual(resolved.href, '/suppliers?tab=invoices&invoiceId=abc12345-6789');
  assert.strictEqual(resolved.label, 'فاتورة توريد PUR-2026-00055 · مورد السلام');

  const missing = stockLedger.getStockReferenceLink('purchase_invoice', 'abc12345-6789', {
    purchaseInvoice: () => null,
  });
  assert.strictEqual(missing.href, '/suppliers?tab=invoices&invoiceId=abc12345-6789');
  assert.strictEqual(missing.label, 'فاتورة توريد #abc12345');

  const noResolver = stockLedger.getStockReferenceLink('purchase_invoice', 'abc12345-6789');
  assert.strictEqual(noResolver.label, 'فاتورة توريد #abc12345');

  // Verify both product pages destructure purchaseInvoices and pass the resolver
  const productDetailSrc = readRepo('src/app/products/[id]/page.tsx');
  assert.ok(productDetailSrc.includes('purchaseInvoices'));
  assert.ok(productDetailSrc.includes('getStockReferenceLink(\n                      mv.referenceType,\n                      mv.referenceId,\n                      stockRefResolver'));

  const productReportSrc = readRepo('src/app/reports/products/[id]/page.tsx');
  assert.ok(productReportSrc.includes('purchaseInvoices'));
  assert.ok(productReportSrc.includes('getStockReferenceLink(m.referenceType, m.referenceId, stockRefResolver)'));
  assert.ok(productReportSrc.includes('getStockReferenceLink(\n                    mv.referenceType,\n                    mv.referenceId,\n                    stockRefResolver'));
});

test('Suppliers invoices tab: date filter (Cairo shop day) + search, mobile cards, desktop date column, detail dialog & ledger date', () => {
  const realFormatters = loadTsModule('lib/formatters.ts');
  const h = createReactHarness();
  const suppliers = [
    { id: 'sup-1', name: 'مورد السلام', phone: '01011111111', owedBalance: 200 },
    { id: 'sup-2', name: 'مورد النيل', phone: '01022222222', owedBalance: 0 },
  ];
  const purchaseInvoices = [
    {
      id: 'pi-1',
      invoiceNumber: 'PUR-2026-00001',
      supplierId: 'sup-1',
      supplierName: 'مورد السلام',
      // 2026-12-15T22:30:00Z is 2026-12-16 00:30 in Africa/Cairo!
      createdAt: '2026-12-15T22:30:00Z',
      items: [
        { id: 'item-1', productId: 'p1', productName: 'لحم', quantity: 2.5, unitCost: 200, lineTotal: 500 },
        { id: 'item-2', productId: 'p2', productName: 'كبدة', quantity: 1.5, unitCost: 100, lineTotal: 150 },
      ],
      totalAmount: 650,
      paidAmount: 450,
      remainingAmount: 200,
      paymentMethod: 'cash',
      invoicePhotoUrl: 'data:image/png;base64,abc',
      createdByName: 'أحمد الكاشير',
    },
    {
      id: 'pi-2',
      invoiceNumber: 'PUR-2026-00002',
      supplierId: 'sup-2',
      supplierName: 'مورد النيل',
      createdAt: '2026-12-15T10:00:00Z',
      items: [
        { id: 'item-3', productId: 'p1', productName: 'لحم', quantity: 3, unitCost: 100, lineTotal: 300 },
      ],
      totalAmount: 300,
      paidAmount: 300,
      remainingAmount: 0,
      paymentMethod: 'wallet',
      invoicePhotoUrl: null,
      createdByName: undefined,
    },
  ];

  const mod = loadTsModule(
    'app/suppliers/page.tsx',
    createSuppliersMocks(h.ReactMock, {
      shopTimezone: 'Africa/Cairo',
      suppliers,
      products: [],
      purchaseInvoices,
      supplierPayments: [],
      liveExpectedCash: 1000,
      currentUserName: 'المدير',
      addSupplier: async () => ({ ok: true }),
      addSupplierPayment: async () => ({ ok: true }),
      createPurchaseInvoice: async () => ({ ok: true }),
      can: () => true,
      isInitialLoading: false,
    })
  );

  let tree = h.render(mod.default);
  // Open invoices tab
  const invoicesTabBtn = findAll(
    tree,
    (el) => el.type === 'button' && getText(el).includes('سجل فواتير الشراء والتوريد')
  )[0];
  invoicesTabBtn.props.onClick();
  tree = h.rerender();

  // Quick filter chips (5) + default «الكل» active
  const chipLabels = ['اليوم', 'أمس', 'آخر ٧ أيام', 'هذا الشهر', 'الكل'];
  const chips = findAll(
    tree,
    (el) => el.type === 'button' && el.props['aria-pressed'] !== undefined
  );
  assert.strictEqual(chips.length, 5);
  chipLabels.forEach((label, idx) => {
    assert.strictEqual(getText(chips[idx]).trim(), label);
  });
  assert.strictEqual(chips[4].props['aria-pressed'], true, 'الكل هو الافتراضي');

  // Mobile card list exists and renders supplier, remaining badge, invoice #, Arabic date, 3-up totals, button, photo chip
  const mobileList = findAll(tree, (el) => el.props['data-invoices-mobile-list'] === 'true')[0];
  assert.ok(mobileList, 'يجب وجود قائمة بطاقات الموبايل لفواتير الموردين');
  const mobileText = getText(mobileList);
  assert.ok(mobileText.includes('مورد السلام'));
  assert.ok(mobileText.includes('مورد النيل'));
  assert.ok(mobileText.includes('مسدد بالكامل'));
  assert.ok(mobileText.includes('PUR-2026-00001'));
  assert.ok(mobileText.includes('مرفقة'));
  assert.ok(mobileText.includes('عرض الفاتورة'));
  assert.ok(mobileText.includes('الإجمالي'));
  assert.ok(mobileText.includes('المدفوع'));
  assert.ok(mobileText.includes('المتبقي'));

  // Desktop date cell renders formatted Arabic date & time in Africa/Cairo
  const cairoParts = realFormatters.formatArabicDateParts('2026-12-15T22:30:00Z', 'Africa/Cairo');
  assert.ok(getText(tree).includes(cairoParts.date));
  assert.ok(getText(tree).includes(cairoParts.time));

  // Filter by 2026-12-16 -> MUST include pi-1 (2026-12-15T22:30:00Z = 2026-12-16 in Cairo!) and exclude pi-2
  const fromInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'date' && el.props['aria-label'] === 'من تاريخ')[0];
  const toInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'date' && el.props['aria-label'] === 'إلى تاريخ')[0];
  fromInput.props.onChange({ target: { value: '2026-12-16' } });
  tree = h.rerender();
  findAll(tree, (el) => el.type === 'input' && el.props.type === 'date' && el.props['aria-label'] === 'إلى تاريخ')[0].props.onChange({ target: { value: '2026-12-16' } });
  tree = h.rerender();
  let filteredMobile = findAll(tree, (el) => el.props['data-invoices-mobile-list'] === 'true')[0];
  assert.ok(getText(filteredMobile).includes('PUR-2026-00001'));
  assert.ok(!getText(filteredMobile).includes('PUR-2026-00002'));
  assert.ok(getText(tree).includes('1 فاتورة في الفترة المحددة'));
  assert.ok(getText(tree).includes('مسح الفلتر'));

  // Compose search query with date filter -> empty state for period
  const searchInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'text')[0];
  searchInput.props.onChange({ target: { value: 'مورد النيل' } });
  tree = h.rerender();
  assert.ok(getText(tree).includes('لا توجد فواتير في هذه الفترة'));
  assert.ok(getText(tree).includes('0 فاتورة في الفترة المحددة'));

  // Clear search and filter
  findAll(tree, (el) => el.type === 'input' && el.props.type === 'text')[0].props.onChange({ target: { value: '' } });
  tree = h.rerender();
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'مسح الفلتر')[0].props.onClick();
  tree = h.rerender();
  assert.strictEqual(
    findAll(tree, (el) => el.type === 'button' && el.props['aria-pressed'] !== undefined)[4].props['aria-pressed'],
    true
  );

  // Open detail dialog for pi-1: shows createdByName, item count (2), total qty (4), and «كشف حساب المورد»
  const viewBtns = findAll(tree, (el) => el.type === 'button' && getText(el).includes('عرض الفاتورة'));
  viewBtns[0].props.onClick();
  tree = h.rerender();
  const invDialog = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(invDialog);
  const invDialogText = getText(invDialog);
  assert.ok(invDialogText.includes('سجّلها:'));
  assert.ok(invDialogText.includes('أحمد الكاشير'));
  assert.ok(invDialogText.includes('عدد الأصناف:'));
  assert.ok(invDialogText.includes('إجمالي الكمية:'));
  assert.ok(invDialogText.includes(realFormatters.formatNumber(2)));
  assert.ok(invDialogText.includes(realFormatters.formatNumber(4)));

  // Clicking «كشف حساب المورد» closes invoice dialog and opens supplier ledger with Arabic date (no raw ISO)
  const ledgerBtn = findAll(invDialog, (el) => el.type === 'button' && getText(el).includes('كشف حساب المورد'))[0];
  assert.ok(ledgerBtn);
  ledgerBtn.props.onClick();
  tree = h.rerender();
  const ledgerDialog = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(ledgerDialog);
  assert.ok(ledgerDialog.props['data-title'].includes('كشف حساب الأستاذ العام للمورد: مورد السلام'));
  const ledgerText = getText(ledgerDialog);
  assert.ok(ledgerText.includes(cairoParts.date));
  assert.ok(!ledgerText.includes('2026-12-16'), 'دفتر المورد لا يعرض تاريخ ISO خام');

  // Open pi-2 detail dialog: createdByName fallback is «غير مسجل»
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('عرض الفاتورة'))[1].props.onClick();
  tree = h.rerender();
  const inv2Dialog = findAll(
    tree,
    (el) =>
      el.props['data-dialog'] === 'open' &&
      String(el.props['data-title'] || '').includes('PUR-2026-00002')
  )[0];
  assert.ok(inv2Dialog);
  assert.ok(getText(inv2Dialog).includes('غير مسجل'));
});
