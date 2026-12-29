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
    if (req.startsWith('@/lib/')) {
      const sub = req.replace(/^@\//, '');
      const tsPath = path.resolve(__dirname, '..', `${sub}.ts`);
      if (fs.existsSync(tsPath)) {
        return loadTsModule(`${sub}.ts`, extraMocks);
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
    'lucide-react': iconProxy,
    '@/lib/store/shop-store': { useShop: () => shopState },
    '@/components/ui/button': { Button: passthrough('button') },
    '@/components/ui/card': { Card: passthrough('div'), CardContent: passthrough('div') },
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
    '@/components/ui/skeleton': { TableSkeletonRows: () => null },
    '@/lib/formatters': {
      formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م`,
      formatArabicDateTime: (d) => String(d),
    },
  };
}

test('D1) Migration 0027 تضيف حراسي اليوم المقفول والطلب الأونلاين لـ cancel_sale_invoice دون المساس بـ 0026', () => {
  const mig26 = readRepo('supabase/migrations/20261229_000026_cancel_sale_invoice.sql');
  assert.ok(!mig26.includes('daily_closes'), 'لا يجب تعديل ملف 0026 المطبق');
  assert.ok(!mig26.includes('linked_invoice_id'), 'لا يجب تعديل ملف 0026 المطبق');

  const mig27 = readRepo('supabase/migrations/20261229_000027_invoice_edit_and_cancel_lock.sql');
  assert.ok(mig27.includes('CREATE OR REPLACE FUNCTION public.cancel_sale_invoice('));
  assert.ok(mig27.includes('public.daily_closes'));
  assert.ok(mig27.includes('public.monthly_closes'));
  assert.ok(mig27.includes("Africa/Cairo"));
  assert.ok(mig27.includes('public.online_orders'));
  assert.ok(mig27.includes('linked_invoice_id = p_invoice_id'));
  assert.ok(mig27.includes('لا يمكن إلغاء فاتورة من يوم مقفول. أعد فتح اليوم أو الشهر من شاشة الإقفال أولاً.'));
  assert.ok(mig27.includes('لا يمكن إلغاء فاتورة مرتبطة بطلب أونلاين. عدّل الطلب أولاً.'));
  assert.ok(!/ALTER\s+TABLE/i.test(mig27), 'ميجريشن 0027 لا تعدل أي جدول');
  assert.ok(!/CREATE\s+TABLE/i.test(mig27), 'ميجريشن 0027 لا تنشئ أي جدول');
});

test('D2) صلاحية sales.edit للمدير فقط وRPC edit_sale_invoice ترفض الملغاة والمرتجعة والمرتبطة بطلب واليوم المقفول', () => {
  const rbac = loadTsModule('lib/rbac.ts');
  assert.ok(rbac.ALL_PERMISSIONS.includes('sales.edit'));
  assert.ok(rbac.DEFAULT_ROLE_PERMISSIONS.admin.includes('sales.edit'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.cashier.includes('sales.edit'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.accountant.includes('sales.edit'));

  const mig27 = readRepo('supabase/migrations/20261229_000027_invoice_edit_and_cancel_lock.sql');
  assert.ok(mig27.includes("'sales.edit'"));
  assert.ok(mig27.includes('CREATE OR REPLACE FUNCTION public.edit_sale_invoice('));
  assert.ok(mig27.includes("has_permission('sales.edit')"));
  assert.ok(mig27.includes('لا يمكن تعديل فاتورة ملغاة.'));
  assert.ok(
    mig27.includes(
      'لا يمكن تعديل فاتورة عليها مرتجع. لا توجد طريقة لعكس المرتجع في النظام، فصحّحها من سجل المرتجعات أو راجع الإدارة.'
    )
  );
  assert.ok(mig27.includes('لا يمكن تعديل فاتورة مرتبطة بطلب أونلاين. عدّل الطلب أولاً.'));
  assert.ok(mig27.includes('لا يمكن تعديل فاتورة من يوم مقفول. أعد فتح اليوم أو الشهر من شاشة الإقفال أولاً.'));
  assert.ok(mig27.includes('REVOKE ALL ON FUNCTION public.edit_sale_invoice(UUID, TEXT, JSONB) FROM PUBLIC, anon;'));
  assert.ok(mig27.includes('GRANT EXECUTE ON FUNCTION public.edit_sale_invoice(UUID, TEXT, JSONB) TO authenticated, service_role;'));
});

test('D3) فروق المخزون (return_in للنقص والحذف / sale_out للزيادة والإضافة) وإعادة الحساب تطابق calculateInvoiceTotals', () => {
  const mig27 = readRepo('supabase/migrations/20261229_000027_invoice_edit_and_cancel_lock.sql');
  assert.ok(mig27.includes("'return_in'"));
  assert.ok(mig27.includes("'sale_out'"));
  assert.ok(mig27.includes('public.record_stock_movement('));
  assert.ok(mig27.includes('v_total_after := GREATEST(0, ROUND((v_subtotal - COALESCE(v_invoice.discount, 0))::numeric, 2));'));
  assert.ok(mig27.includes('v_gross_profit := ROUND((v_total_after - v_total_cost)::numeric, 2);'));
  assert.ok(mig27.includes('v_remaining_after := GREATEST(0, ROUND((v_total_after - COALESCE(v_invoice.paid_amount, 0))::numeric, 2));'));
  assert.ok(mig27.includes('v_overpaid_amount := GREATEST(0, ROUND((COALESCE(v_invoice.paid_amount, 0) - v_total_after)::numeric, 2));'));
  assert.ok(mig27.includes('public.recompute_drawer_session_totals(v_invoice.drawer_session_id);'));
  assert.ok(mig27.includes("'EDIT'"));

  const { calculateInvoiceTotals } = loadTsModule('lib/calculations.ts');
  // مثال: فاتورة مدفوعة 300 مع خصم 10، تعدلت الكمية فانخفض الإجمالي إلى 190 -> overpaid = 110
  const edited = calculateInvoiceTotals(
    [{ quantity: 2, unitCost: 60, unitPrice: 100, discount: 0 }],
    10,
    300
  );
  assert.strictEqual(edited.subtotal, 200);
  assert.strictEqual(edited.totalAmount, 190);
  assert.strictEqual(edited.totalCost, 120);
  assert.strictEqual(edited.grossProfit, 70);
  assert.strictEqual(edited.remainingDebt, 0);
  assert.strictEqual(Math.max(0, edited.paidAmount - edited.totalAmount), 110);
});

test('D4) المتجر يتحقق من denyIfDateLocked وغياب 0027، وشاشة /sales تقيد التعديل بـ sales.edit وتعرض تحذير الزيادة', async () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes("const denied = denyIfUnauthorized('sales.edit');"));
  assert.ok(storeSrc.includes('const lockedCheck = denyIfDateLocked(invoice.createdAt);'));
  assert.ok(storeSrc.includes('Migration 0027'));
  assert.ok(storeSrc.includes("sb.rpc('edit_sale_invoice'"));

  // بدون صلاحية sales.edit يختفي زر تعديل الفاتورة
  const hNoPerm = createReactHarness();
  const baseInvoice = {
    id: 'inv-edit-1',
    invoiceNumber: 'INV-2026-00077',
    customerId: null,
    customerName: 'عميل نقدي',
    paymentMethod: 'cash',
    status: 'completed',
    subtotal: 200,
    discount: 0,
    totalAmount: 200,
    totalCost: 120,
    grossProfit: 80,
    paidAmount: 200,
    remainingAmount: 0,
    createdAt: '2026-12-29T12:00:00Z',
    items: [
      {
        id: 'line-1',
        productId: 'p1',
        productName: 'سمك بوري',
        preparationId: 'prep-1',
        preparationName: 'مشوي',
        preparationPrice: 15,
        quantity: 2,
        returnedQuantity: 0,
        unitCost: 60,
        unitPrice: 100,
        discount: 0,
        lineTotal: 200,
        lineCost: 120,
        lineProfit: 80,
      },
    ],
  };

  const salesModNoPerm = loadTsModule(
    'app/sales/page.tsx',
    createCommonMocks(hNoPerm.ReactMock, {
      products: [{ id: 'p1', name: 'سمك بوري', salePrice: 100, costPrice: 60, extraCost: 0, unit: 'كيلو' }],
      salesInvoices: [baseInvoice],
      salesReturns: [],
      ownerName: 'خالد وليد',
      shopName: 'السطوحي',
      liveExpectedCash: 500,
      features: { preparations: true, returns: false },
      getProductPreparations: () => [],
      createSaleReturn: async () => ({ ok: false }),
      cancelSaleInvoice: async () => ({ ok: false }),
      editSaleInvoice: async () => ({ ok: true }),
      can: (k) => k === 'sales.view' || k === 'sales.cancel',
      isInitialLoading: false,
    })
  );
  let tNoPerm = hNoPerm.render(salesModNoPerm.default);
  findAll(tNoPerm, (el) => el.type === 'button' && getText(el).trim() === 'التفاصيل')[0].props.onClick();
  tNoPerm = hNoPerm.rerender();
  assert.strictEqual(findAll(tNoPerm, (el) => el.type === 'button' && getText(el).includes('تعديل الفاتورة')).length, 0);

  // مع صلاحية sales.edit يظهر الزر ويحسب التحذير عند زيادة المدفوع عن الإجمالي الجديد
  const editCalls = [];
  const hPerm = createReactHarness();
  const salesModPerm = loadTsModule(
    'app/sales/page.tsx',
    createCommonMocks(hPerm.ReactMock, {
      products: [{ id: 'p1', name: 'سمك بوري', salePrice: 100, costPrice: 60, extraCost: 0, unit: 'كيلو' }],
      salesInvoices: [baseInvoice],
      salesReturns: [],
      ownerName: 'خالد وليد',
      shopName: 'السطوحي',
      liveExpectedCash: 500,
      features: { preparations: true, returns: false },
      getProductPreparations: () => [],
      createSaleReturn: async () => ({ ok: false }),
      cancelSaleInvoice: async () => ({ ok: false }),
      editSaleInvoice: async (id, reason, lines) => {
        editCalls.push({ id, reason, lines });
        return { ok: true, overpaidAmount: 100 };
      },
      can: () => true,
      isInitialLoading: false,
    })
  );
  let tPerm = hPerm.render(salesModPerm.default);
  findAll(tPerm, (el) => el.type === 'button' && getText(el).trim() === 'التفاصيل')[0].props.onClick();
  tPerm = hPerm.rerender();
  findAll(tPerm, (el) => el.type === 'button' && getText(el).includes('تعديل الفاتورة'))[0].props.onClick();
  tPerm = hPerm.rerender();

  // إظهار التجهيز بالاسم فقط بدون سعر
  assert.ok(getText(tPerm).includes('مشوي'));
  assert.ok(!getText(tPerm).includes('+15 ج.م'));

  // تقليل الكمية من 2 إلى 1 -> الإجمالي الجديد 100 والمدفوع 200 -> تحذير فارق 100 مستحق للعميل
  const qtyInput = findAll(tPerm, (el) => el.type === 'input' && el.props['aria-label'] === 'كمية سمك بوري')[0];
  qtyInput.props.onChange({ target: { value: '1' } });
  tPerm = hPerm.rerender();
  assert.ok(getText(tPerm).includes('100.00 ج.م'));
  assert.ok(getText(tPerm).includes('مستحق رده للعميل'));

  // التأكيد معطل قبل كتابة سبب من 10 أحرف
  const confirmDisabled = findAll(tPerm, (el) => el.type === 'button' && getText(el).includes('تأكيد تعديل الفاتورة'))[0];
  assert.strictEqual(confirmDisabled.props.disabled, true);
  assert.strictEqual(editCalls.length, 0);

  const reasonBox = findAll(tPerm, (el) => el.type === 'textarea' && el.props.id === 'edit-invoice-reason')[0];
  reasonBox.props.onChange({ target: { value: 'تعديل الوزن الفعلي بعد الميزان' } });
  tPerm = hPerm.rerender();

  const confirmEnabled = findAll(tPerm, (el) => el.type === 'button' && getText(el).includes('تأكيد تعديل الفاتورة'))[0];
  assert.strictEqual(confirmEnabled.props.disabled, false);
  await confirmEnabled.props.onClick();
  assert.strictEqual(editCalls.length, 1);
  assert.strictEqual(editCalls[0].id, 'inv-edit-1');
  assert.strictEqual(editCalls[0].lines[0].quantity, 1);
});

test('B1/B2) المتجر لا يستعلم role_permissions عن sales.edit ويشترك cancel/edit في تحويل PGRST202 و42883', () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');

  // لا يوجد أي استعلام عن role_permissions لـ sales.edit
  assert.ok(
    !/from\(['"]role_permissions['"]\)[\s\S]{0,160}sales\.edit/.test(storeSrc),
    'يجب حذف فحص role_permissions لـ sales.edit بالكامل'
  );

  // دالة مساعدة مشتركة تربط PGRST202 و42883 وcould not find the function برسالة Migration 0027
  assert.ok(storeSrc.includes('const throwIfMissingMigration0027Rpc = ('));
  assert.ok(storeSrc.includes("code === 'PGRST202'"));
  assert.ok(storeSrc.includes("code === '42883'"));
  assert.ok(storeSrc.includes('/could not find the function/i.test(rawMsg)'));
  assert.ok(
    storeSrc.includes(
      "throwIfMissingMigration0027Rpc(rpcRes.error, 'cancel_sale_invoice', 'إلغاء الفاتورة');"
    )
  );
  assert.ok(
    storeSrc.includes(
      "throwIfMissingMigration0027Rpc(rpcRes.error, 'edit_sale_invoice', 'تعديل الفاتورة');"
    )
  );
});
