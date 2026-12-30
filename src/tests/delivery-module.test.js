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
    '@/components/ui/skeleton': {
      PosSkeleton: () => null,
      TableSkeletonRows: () => null,
    },
    '@/components/motion/toast-provider': {
      useToast: () => ({ successToast() {}, errorToast() {} }),
    },
    '@/lib/motion': { LIST_ITEM_TRANSITION: {} },
    '@/lib/formatters': {
      formatCurrency: (n) => `${Number(n || 0).toFixed(2)} ج.م`,
      formatArabicDateTime: (d) => String(d),
      formatUserGreeting: (name) => (name ? `أهلًا يا ${name}` : 'أهلًا بك'),
    },
    '@/lib/timezone': {
      ...loadTsModule('lib/timezone.ts'),
      getShopTodayDateKey: () => '2026-12-29',
    },
  };
}

test('G1) Migration 0028 تنشئ الجدولين والصلاحيتين والـ 3 RPCs دون المساس بـ online_orders أو paid_amount أو recompute_drawer_session_totals', () => {
  const mig28 = readRepo('supabase/migrations/20261229_000028_delivery_module.sql');
  assert.ok(mig28.includes('CREATE TABLE IF NOT EXISTS public.delivery_orders'));
  assert.ok(mig28.includes('CREATE TABLE IF NOT EXISTS public.delivery_order_events'));
  assert.ok(mig28.includes("'delivery.view'"));
  assert.ok(mig28.includes("'delivery.update_status'"));
  assert.ok(mig28.includes('CREATE OR REPLACE FUNCTION public.create_delivery_order('));
  assert.ok(mig28.includes('CREATE OR REPLACE FUNCTION public.update_delivery_status('));
  assert.ok(mig28.includes('CREATE OR REPLACE FUNCTION public.collect_invoice_payment('));

  // عدم المساس بـ online_orders أو إعادة تعريف recompute_drawer_session_totals
  const codeOnly = mig28
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  assert.ok(
    !/(ALTER|UPDATE|INSERT\s+INTO|DELETE\s+FROM|DROP)\s+(TABLE\s+)?(IF\s+EXISTS\s+)?(public\.)?online_orders\b/i.test(
      codeOnly
    ),
    'ممنوع لمس جدول online_orders'
  );
  assert.ok(
    !/(UPDATE\s+public\.sales_invoices\s+SET[\s\S]{0,160}\bpaid_amount\b)/i.test(codeOnly),
    'ممنوع تعديل أو تحديث paid_amount'
  );
  assert.ok(
    !/CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.recompute_drawer_session_totals/i.test(codeOnly),
    'ممنوع إعادة تعريف recompute_drawer_session_totals'
  );

  // عدم تعديل 0026 أو 0027
  const mig26 = readRepo('supabase/migrations/20261229_000026_cancel_sale_invoice.sql');
  assert.ok(!mig26.includes('delivery_orders'));
  const mig27 = readRepo('supabase/migrations/20261229_000027_invoice_edit_and_cancel_lock.sql');
  assert.ok(!mig27.includes('delivery_orders'));
});

test('G2) collect_invoice_payment يسجل reference_id ويرفض الدفع الزائد أو الملغاة أو بدون عميل أو البطاقة', () => {
  const mig28 = readRepo('supabase/migrations/20261229_000028_delivery_module.sql');
  const startIdx = mig28.indexOf('CREATE OR REPLACE FUNCTION public.collect_invoice_payment(');
  const endIdx = mig28.indexOf('REVOKE ALL ON FUNCTION public.collect_invoice_payment');
  const fnSql = mig28.slice(startIdx, endIdx);

  assert.ok(fnSql.includes('INSERT INTO public.customer_transactions'));
  assert.ok(fnSql.includes('reference_id'));
  assert.ok(fnSql.includes('p_invoice_id'));
  assert.ok(!/paid_amount/i.test(fnSql), 'collect_invoice_payment لا يلمس paid_amount إطلاقاً');
  assert.ok(fnSql.includes('الفاتورة غير مرتبطة بعميل، فمش ممكن تسجيل تحصيل عليها.'));
  assert.ok(fnSql.includes('v_amount <= 0 OR v_amount > v_outstanding'));
  assert.ok(fnSql.includes("p_method NOT IN ('cash', 'instapay', 'wallet')"));
  assert.ok(fnSql.includes("v_invoice.status = 'cancelled'"));
});

test('G3) خريطة التحولات ترفض التخطي وترفض الإلغاء بعد الخروج مع إلزام سبب 5 أحرف', () => {
  const del = loadTsModule('lib/delivery.ts');

  assert.strictEqual(del.validateDeliveryTransition('received', 'ready').ok, true);
  assert.strictEqual(del.validateDeliveryTransition('ready', 'dispatched').ok, true);
  assert.strictEqual(del.validateDeliveryTransition('dispatched', 'delivered').ok, true);

  // رفض التخطي
  assert.strictEqual(del.validateDeliveryTransition('received', 'dispatched').ok, false);
  assert.strictEqual(del.validateDeliveryTransition('received', 'delivered').ok, false);
  assert.strictEqual(del.validateDeliveryTransition('ready', 'delivered').ok, false);

  // رفض الإلغاء بعد الخروج أو التسليم
  assert.strictEqual(del.validateDeliveryTransition('dispatched', 'cancelled', 'سبب طويل جداً').ok, false);
  assert.strictEqual(del.validateDeliveryTransition('delivered', 'cancelled', 'سبب طويل جداً').ok, false);

  // الإلغاء من received أو ready يشترط سبب 5 أحرف
  assert.strictEqual(del.validateDeliveryTransition('received', 'cancelled', 'لا').ok, false);
  assert.strictEqual(del.validateDeliveryTransition('received', 'cancelled', 'العميل ألغى الطلب').ok, true);
  assert.strictEqual(del.validateDeliveryTransition('ready', 'cancelled', 'تأخر المندوب').ok, true);

  // التحقق من رقم الموبايل المصري والعنوان
  assert.strictEqual(
    del.validateDeliveryOrderInput({
      name: 'محمد',
      phone: '01012345678',
      address: 'دمياط الجديدة، الحي الثاني',
      paymentMode: 'on_delivery',
    }).ok,
    true
  );
  assert.strictEqual(
    del.validateDeliveryOrderInput({
      name: 'محمد',
      phone: '01912345678',
      address: 'دمياط الجديدة، الحي الثاني',
      paymentMode: 'on_delivery',
    }).ok,
    false
  );
});

test('G4) الكاشير يعرض خيار الدليفري، وصفحة /delivery تعمل لمستخدم المطبخ بدون أي مبالغ، وتوجيه الدخول يشمل /delivery', async () => {
  // أ) الصلاحيات وتوجيه الدخول
  const rbac = loadTsModule('lib/rbac.ts');
  assert.ok(rbac.ALL_PERMISSIONS.includes('delivery.view'));
  assert.ok(rbac.ALL_PERMISSIONS.includes('delivery.update_status'));
  assert.ok(rbac.DEFAULT_ROLE_PERMISSIONS.cashier.includes('delivery.view'));
  assert.ok(rbac.DEFAULT_ROLE_PERMISSIONS.cashier.includes('delivery.update_status'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.accountant.includes('delivery.view'));
  assert.strictEqual(rbac.getRequiredPermissionForRoute('/delivery'), 'delivery.view');
  assert.strictEqual(
    rbac.getDefaultHomeRoute({ 'delivery.view': true, 'delivery.update_status': true }),
    '/delivery'
  );

  const loginSrc = readRepo('src/components/auth/login-client.tsx');
  assert.ok(loginSrc.includes("{ href: '/delivery', key: 'delivery.view' }"));

  // ب) صفحة /delivery لمستخدم مطبخ يملك delivery.view + delivery.update_status فقط
  const statusCalls = [];
  const hKitchen = createReactHarness();
  const sampleDelivery = {
    id: 'del-1',
    invoiceId: 'inv-1',
    customerId: 'cust-1',
    customerName: 'عميل دليفري',
    customerPhone: '01012345678',
    customerAddress: 'شارع النيل عمارة 5',
    notes: 'بدون شطة',
    kitchenNote: 'بدون بصل',
    driverName: 'أحمد',
    paymentMode: 'on_delivery',
    status: 'received',
    receivedAt: new Date(Date.now() - 95 * 60000).toISOString(),
    createdAt: new Date(Date.now() - 95 * 60000).toISOString(),
  };
  const sampleInvoice = {
    id: 'inv-1',
    invoiceNumber: 'INV-2026-00099',
    totalAmount: 250,
    remainingAmount: 250,
    status: 'completed',
    items: [
      { id: 'i1', productName: 'سمك بوري', preparationName: 'مشوي', quantity: 2 },
    ],
  };

  const delMod = loadTsModule(
    'app/delivery/page.tsx',
    createCommonMocks(hKitchen.ReactMock, {
      deliveryOrders: [sampleDelivery],
      deliveryOrderEvents: [
        {
          id: 'ev-1',
          deliveryId: 'del-1',
          fromStatus: null,
          toStatus: 'received',
          note: 'ملاحظة الاستلام',
          createdAt: '2026-12-30T10:00:00Z',
        },
      ],
      salesInvoices: [sampleInvoice],
      features: { preparations: true, returns: false, delivery: true },
      updateDeliveryStatus: async (id, st, note) => {
        statusCalls.push({ id, st, note });
        return { ok: true };
      },
      collectInvoicePayment: async () => ({ ok: false }),
      can: (k) => k === 'delivery.view' || k === 'delivery.update_status',
      isInitialLoading: false,
    })
  );

  // شريط الفلاتر (6 شرائح) و«النشطة» محددة افتراضياً
  let kitchenTree = hKitchen.render(delMod.default);
  const listText = getText(kitchenTree);
  const filterButtons = findAll(
    kitchenTree,
    (el) => el.type === 'button' && el.props['aria-pressed'] !== undefined
  );
  assert.strictEqual(filterButtons.length, 6, 'يجب عرض 6 شرائح فلتر');
  assert.strictEqual(filterButtons[0].props['aria-pressed'], true, 'النشطة يجب أن تكون محددة افتراضياً');
  assert.ok(getText(filterButtons[0]).includes('النشطة'));
  assert.ok(listText.includes('INV-2026-00099'));
  assert.ok(listText.includes('متأخر'), 'يجب إظهار تحذير التأخير بعد 90 دقيقة بدون وقت تسليم');
  assert.ok(listText.includes('بدون بصل'), 'البطاقة تعرض السطر الأول من ملاحظة المطبخ');
  assert.ok(!listText.includes('250.00 ج.م'), 'مستخدم المطبخ لا يجب أن يرى أي مبالغ');
  assert.ok(!listText.includes('تحصيل'), 'مستخدم المطبخ لا يجب أن يرى زر تحصيل');

  // الضغط على البطاقة يفتح النافذة بالتفاصيل والمسار والملاحظات والأصناف
  const cardBtn = findAll(kitchenTree, (el) => el.type === 'button' && getText(el).includes('INV-2026-00099'))[0];
  assert.ok(cardBtn, 'البطاقة يجب أن تكون قابلة للضغط');
  cardBtn.props.onClick();
  kitchenTree = hKitchen.rerender();

  const popup = findAll(kitchenTree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(popup, 'يجب فتح نافذة تفاصيل الطلب');
  const popupText = getText(popup);
  assert.ok(popupText.includes('الحالة الآن'));
  assert.ok(popupText.includes('المسار'));
  assert.ok(popupText.includes('ملاحظة الاستلام'));
  assert.ok(popupText.includes('ملاحظة للمطبخ'));
  assert.ok(popupText.includes('بدون بصل'));
  assert.ok(popupText.includes('بدون شطة'));
  assert.ok(popupText.includes('سمك بوري (مشوي)'));
  assert.ok(!popupText.includes('250.00 ج.م'), 'النافذة لا تعرض أي مبالغ لمستخدم المطبخ');
  assert.ok(!popupText.includes('تحصيل'), 'النافذة لا تعرض زر تحصيل لمستخدم المطبخ');
  assert.ok(!popupText.includes('إلغاء'), 'مستخدم المطبخ لا يرى زر إلغاء');

  const readyBtn = findAll(popup, (el) => el.type === 'button' && getText(el).trim() === 'تم التجهيز')[0];
  assert.ok(readyBtn, 'يجب العثور على زر تم التجهيز داخل نافذة الطلب');
  await readyBtn.props.onClick();
  assert.deepStrictEqual(statusCalls, [{ id: 'del-1', st: 'ready', note: undefined }]);
  kitchenTree = hKitchen.rerender();
  assert.ok(findAll(kitchenTree, (el) => el.props['data-dialog'] === 'open').length === 1, 'تبقى النافذة مفتوحة بعد التحديث');

  // ج) الكاشير يعرض التبديل ويستدعي createDeliveryOrder بعد حفظ الفاتورة
  const createdSales = [];
  const createdDeliveries = [];
  const hPos = createReactHarness();
  const posMod = loadTsModule(
    'app/sales/new/page.tsx',
    createCommonMocks(hPos.ReactMock, {
      products: [
        {
          id: 'p1',
          name: 'سمك بلطي',
          barcode: '123',
          categoryId: null,
          category: 'أسماك',
          preparationIds: [],
          costPrice: 50,
          extraCost: 0,
          salePrice: 100,
          openingStock: 10,
          currentStock: 10,
          minStockAlert: 1,
          unit: 'كيلو',
          createdAt: '',
        },
      ],
      categories: [],
      features: { preparations: true, returns: false, delivery: true },
      getProductPreparations: () => [],
      customers: [{ id: 'cust-existing', name: 'محمود', phone: '01099998888', currentBalance: 0 }],
      shopName: 'السطوحي',
      shopTimezone: 'Africa/Cairo',
      isDateLocked: () => ({ locked: false }),
      createSaleInvoice: async (p) => {
        createdSales.push(p);
        return { ok: true, invoice: { id: 'inv-del-1', invoiceNumber: 'INV-1', items: [] } };
      },
      createDeliveryOrder: async (d) => {
        createdDeliveries.push(d);
        return { ok: true, deliveryId: 'del-new-1' };
      },
      activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-29T08:00:00Z' },
      drawerSessions: [],
      reopenDrawerSession: async () => ({ ok: true }),
      addCustomer: async () => ({ ok: false }),
      can: () => true,
      isInitialLoading: false,
    })
  );

  let posTree = hPos.render(posMod.default);
  assert.ok(getText(posTree).includes('استلام من الفرع'));
  const deliveryToggle = findAll(posTree, (el) => el.type === 'button' && getText(el).trim() === 'دليفري')[0];
  deliveryToggle.props.onClick();
  posTree = hPos.rerender();

  // تعبئة السلة وبيانات الدليفري
  findAll(posTree, (el) => el.type === 'button' && getText(el).includes('سمك بلطي'))[0].props.onClick();
  posTree = hPos.rerender();
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-name')[0].props.onChange({ target: { value: 'محمود' } });
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-phone')[0].props.onChange({ target: { value: '01099998888' } });
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-address')[0].props.onChange({ target: { value: 'دمياط الجديدة، شارع 100' } });
  posTree = hPos.rerender();

  // فتح حوار التأكيد والتحقق من ظهور كلمة «دليفري»
  findAll(posTree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  posTree = hPos.rerender();
  const dialog = findAll(posTree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(getText(dialog).includes('دليفري'), 'حوار التأكيد يجب أن يذكر نوع الطلب');

  await findAll(dialog, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();
  assert.strictEqual(createdSales.length, 1);
  assert.strictEqual(createdSales[0].paymentMethod, 'pending');
  assert.strictEqual(createdSales[0].paidAmount, 0);
  assert.strictEqual(createdDeliveries.length, 1);
  assert.strictEqual(createdDeliveries[0].invoiceId, 'inv-del-1');
  assert.strictEqual(createdDeliveries[0].customerId, 'cust-existing');
});

test('D1/D2) استبدال السياسات الواسعة بعرض delivery_invoice_view الآمن بدون تكلفة أو ربح ومعالجة unique_violation', () => {
  const mig28 = readRepo('supabase/migrations/20261229_000028_delivery_module.sql');

  // حذف السياسات الواسعة وعدم إنشائها
  assert.ok(mig28.includes('DROP POLICY IF EXISTS "delivery_view_select_sales_invoices" ON public.sales_invoices;'));
  assert.ok(mig28.includes('DROP POLICY IF EXISTS "delivery_view_select_sales_invoice_items" ON public.sales_invoice_items;'));
  assert.ok(!/CREATE\s+POLICY\s+"delivery_view_select_sales_invoices"/i.test(mig28));
  assert.ok(!/CREATE\s+POLICY\s+"delivery_view_select_sales_invoice_items"/i.test(mig28));

  // فحص تعريف العرض الآمن
  const viewStart = mig28.indexOf('CREATE OR REPLACE VIEW public.delivery_invoice_view');
  assert.ok(viewStart > -1);
  const viewEnd = mig28.indexOf('REVOKE ALL ON public.delivery_invoice_view', viewStart);
  assert.ok(viewEnd > viewStart);
  const viewSql = mig28.slice(viewStart, viewEnd);

  assert.ok(viewSql.includes('security_invoker = false'));
  assert.ok(viewSql.includes('i.shop_id = public.get_current_user_shop_id()'));
  assert.ok(viewSql.includes("public.has_permission('delivery.view')"));
  assert.ok(viewSql.includes('INNER JOIN public.delivery_orders d'));
  assert.ok(!/\btotal_cost\b/i.test(viewSql));
  assert.ok(!/\bgross_profit\b/i.test(viewSql));
  assert.ok(!/\bunit_cost\b/i.test(viewSql));
  assert.ok(!/\bline_cost\b/i.test(viewSql));
  assert.ok(!/\bline_profit\b/i.test(viewSql));
  assert.ok(!/\bi\.notes\b/i.test(viewSql));

  assert.ok(mig28.includes('REVOKE ALL ON public.delivery_invoice_view FROM PUBLIC, anon;'));
  assert.ok(mig28.includes('GRANT SELECT ON public.delivery_invoice_view TO authenticated;'));
  assert.ok(mig28.includes('GRANT SELECT ON public.delivery_invoice_view TO service_role;'));

  // معالجة unique_violation في create_delivery_order برسالة عربية واضحة
  assert.ok(mig28.includes('WHEN unique_violation THEN'));
  assert.ok(mig28.includes('هذه الفاتورة لها طلب دليفري بالفعل.'));

  // shop-sync.ts يقرأ من delivery_invoice_view فقط عند غياب صلاحيات المبيعات ويُصفّر حقول التكلفة والربح
  const syncSrc = readRepo('src/lib/supabase/shop-sync.ts');
  assert.ok(syncSrc.includes('const useDeliveryInvoiceView = Boolean('));
  assert.ok(syncSrc.includes("!canReadSales && businessFeatures.delivery && permissions['delivery.view']"));
  assert.ok(syncSrc.includes(".from('delivery_invoice_view')"));
  assert.ok(syncSrc.includes('unitCost: 0,'));
  assert.ok(syncSrc.includes('lineCost: 0,'));
  assert.ok(syncSrc.includes('lineProfit: 0,'));
  assert.ok(syncSrc.includes('totalCost: 0,'));
  assert.ok(syncSrc.includes('grossProfit: 0,'));
});

test('Follow-up 5 (D1/D2/D3): وضع الدليفري يخفي العميل النقدي وطريقة السداد والمبلغ المدفوع عند التسليم ويمرر الطريقة المختارة عند دفع الآن', async () => {
  const createdSales = [];
  const harness = createReactHarness();
  const product = {
    id: 'p1',
    name: 'سمك بلطي',
    barcode: '123',
    categoryId: null,
    category: 'أسماك',
    preparationIds: [],
    costPrice: 50,
    extraCost: 0,
    salePrice: 100,
    openingStock: 10,
    currentStock: 10,
    minStockAlert: 1,
    unit: 'كيلو',
    createdAt: '',
  };
  const posMod = loadTsModule(
    'app/sales/new/page.tsx',
    createCommonMocks(harness.ReactMock, {
      products: [product],
      categories: [],
      features: { preparations: true, returns: false, delivery: true },
      getProductPreparations: () => [],
      customers: [{ id: 'cust-1', name: 'محمود', phone: '01099998888', currentBalance: 0 }],
      shopName: 'السطوحي',
      shopTimezone: 'Africa/Cairo',
      isDateLocked: () => ({ locked: false }),
      createSaleInvoice: async (payload) => {
        createdSales.push(payload);
        return { ok: true, invoice: { id: `inv-${createdSales.length}`, invoiceNumber: 'INV-1', items: [] } };
      },
      createDeliveryOrder: async () => ({ ok: true, deliveryId: 'del-1' }),
      activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-29T08:00:00Z' },
      drawerSessions: [],
      reopenDrawerSession: async () => ({ ok: true }),
      addCustomer: async () => ({ ok: false }),
      can: () => true,
      isInitialLoading: false,
    })
  );

  // استلام من الفرع (الوضع العادي) يعرض كل شيء
  let tree = harness.render(posMod.default);
  const pickupText = getText(tree);
  assert.ok(pickupText.includes('عميل نقدي (بدون تسجيل حساب)'));
  assert.ok(pickupText.includes('+ إضافة عميل سريعاً'));
  assert.ok(pickupText.includes('طريقة السداد'));
  assert.ok(pickupText.includes('آجل'));
  assert.ok(findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-paid-amount').length === 1);

  // التبديل إلى دليفري (الافتراضي: عند التسليم)
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'دليفري')[0].props.onClick();
  tree = harness.rerender();
  const onDelText = getText(tree);
  assert.ok(!onDelText.includes('عميل نقدي (بدون تسجيل حساب)'));
  assert.ok(!onDelText.includes('+ إضافة عميل سريعاً'));
  assert.ok(!onDelText.includes('طريقة السداد'));
  assert.ok(!findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-paid-amount').length);

  // إتمام طلب عند التسليم -> pending و paidAmount = 0
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('سمك بلطي'))[0].props.onClick();
  tree = harness.rerender();
  findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-name')[0].props.onChange({ target: { value: 'محمود' } });
  findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-phone')[0].props.onChange({ target: { value: '01099998888' } });
  findAll(tree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-address')[0].props.onChange({ target: { value: 'دمياط الجديدة، شارع 100' } });
  tree = harness.rerender();
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  tree = harness.rerender();
  await findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();
  assert.strictEqual(createdSales.length, 1);
  assert.strictEqual(createdSales[0].paymentMethod, 'pending');
  assert.strictEqual(createdSales[0].paidAmount, 0);

  // العودة إلى «استلام من الفرع» يعيد كامل الواجهة العادية
  tree = harness.rerender();
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'استلام من الفرع')[0].props.onClick();
  tree = harness.rerender();
  const restoredText = getText(tree);
  assert.ok(restoredText.includes('عميل نقدي (بدون تسجيل حساب)'));
  assert.ok(restoredText.includes('+ إضافة عميل سريعاً'));
  assert.ok(restoredText.includes('طريقة السداد'));
  assert.ok(restoredText.includes('آجل'));

  // جلسة جديدة: دليفري + دفع الآن -> 3 طرق فقط بدون «آجل»، واستخدام الطريقة المختارة (إنستاباي)
  const h2 = createReactHarness();
  const posMod2 = loadTsModule(
    'app/sales/new/page.tsx',
    createCommonMocks(h2.ReactMock, {
      products: [product],
      categories: [],
      features: { preparations: true, returns: false, delivery: true },
      getProductPreparations: () => [],
      customers: [{ id: 'cust-1', name: 'محمود', phone: '01099998888', currentBalance: 0 }],
      shopName: 'السطوحي',
      shopTimezone: 'Africa/Cairo',
      isDateLocked: () => ({ locked: false }),
      createSaleInvoice: async (payload) => {
        createdSales.push(payload);
        return { ok: true, invoice: { id: `inv-${createdSales.length}`, invoiceNumber: 'INV-2', items: [] } };
      },
      createDeliveryOrder: async () => ({ ok: true, deliveryId: 'del-2' }),
      activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-29T08:00:00Z' },
      drawerSessions: [],
      reopenDrawerSession: async () => ({ ok: true }),
      addCustomer: async () => ({ ok: false }),
      can: () => true,
      isInitialLoading: false,
    })
  );
  let tree2 = h2.render(posMod2.default);
  findAll(tree2, (el) => el.type === 'button' && getText(el).trim() === 'دليفري')[0].props.onClick();
  tree2 = h2.rerender();
  findAll(tree2, (el) => el.type === 'button' && getText(el).trim() === 'دفع الآن')[0].props.onClick();
  tree2 = h2.rerender();
  const payNowText = getText(tree2);
  assert.ok(payNowText.includes('طريقة السداد'));
  assert.ok(payNowText.includes('كاش'));
  assert.ok(payNowText.includes('محفظة'));
  assert.ok(payNowText.includes('إنستاباي'));
  assert.ok(!payNowText.includes('آجل'), 'لا يجب عرض زر آجل عند دفع الآن في الدليفري');
  assert.ok(findAll(tree2, (el) => el.type === 'input' && el.props.id === 'pos-paid-amount').length === 1);

  findAll(tree2, (el) => el.type === 'button' && getText(el).trim() === 'إنستاباي')[0].props.onClick();
  findAll(tree2, (el) => el.type === 'button' && getText(el).includes('سمك بلطي'))[0].props.onClick();
  tree2 = h2.rerender();
  findAll(tree2, (el) => el.type === 'input' && el.props.id === 'pos-delivery-name')[0].props.onChange({ target: { value: 'محمود' } });
  findAll(tree2, (el) => el.type === 'input' && el.props.id === 'pos-delivery-phone')[0].props.onChange({ target: { value: '01099998888' } });
  findAll(tree2, (el) => el.type === 'input' && el.props.id === 'pos-delivery-address')[0].props.onChange({ target: { value: 'دمياط الجديدة، شارع 100' } });
  tree2 = h2.rerender();
  findAll(tree2, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  tree2 = h2.rerender();
  await findAll(tree2, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();
  assert.strictEqual(createdSales.length, 2);
  assert.strictEqual(createdSales[1].paymentMethod, 'instapay');
  assert.strictEqual(createdSales[1].paidAmount, 100);
});

test('Follow-up 6 (C1/C2): المسار السحابي لا يحجب createDeliveryOrder أو updateDeliveryStatus بفحص الكاش المحلي', () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');

  // createDeliveryOrder
  const cdoStart = storeSrc.indexOf('const createDeliveryOrder = async (');
  const cdoLocalIdx = storeSrc.indexOf('if (!supabase) {', cdoStart);
  const cdoEnd = storeSrc.indexOf('const updateDeliveryStatus = async (', cdoStart);
  assert.ok(cdoStart > -1 && cdoLocalIdx > cdoStart && cdoEnd > cdoLocalIdx);

  const cdoBeforeSupabaseCheck = storeSrc.slice(cdoStart, cdoLocalIdx);
  const cdoAfterSupabaseCheck = storeSrc.slice(cdoLocalIdx, cdoEnd);

  assert.ok(
    !cdoBeforeSupabaseCheck.includes('salesInvoices.find'),
    'يجب ألا يفحص createDeliveryOrder المصفوفة المحلية salesInvoices قبل المسار السحابي'
  );
  assert.ok(
    !cdoBeforeSupabaseCheck.includes('الفاتورة غير موجودة'),
    'يجب ألا يعيد createDeliveryOrder خطأ الفاتورة غير موجودة من الكاش على المسار السحابي'
  );
  assert.ok(cdoBeforeSupabaseCheck.includes('deliveryOrders.some'));
  assert.ok(cdoAfterSupabaseCheck.includes('salesInvoices.find'));
  assert.ok(cdoAfterSupabaseCheck.includes("sb.rpc('create_delivery_order'"));

  // updateDeliveryStatus
  const udsStart = cdoEnd;
  const udsLocalIdx = storeSrc.indexOf('if (!supabase) {', udsStart);
  const udsEnd = storeSrc.indexOf('const collectInvoicePayment = async (', udsStart);
  assert.ok(udsStart > -1 && udsLocalIdx > udsStart && udsEnd > udsLocalIdx);

  const udsBeforeSupabaseCheck = storeSrc.slice(udsStart, udsLocalIdx);
  const udsAfterSupabaseCheck = storeSrc.slice(udsLocalIdx, udsEnd);

  assert.ok(
    !udsBeforeSupabaseCheck.includes('deliveryOrders.find'),
    'يجب ألا يفحص updateDeliveryStatus المصفوفة المحلية deliveryOrders قبل المسار السحابي'
  );
  assert.ok(
    !udsBeforeSupabaseCheck.includes('validateDeliveryTransition'),
    'يجب ألا يفرض updateDeliveryStatus فحص الانتقال المحلي قبل المسار السحابي'
  );
  assert.ok(udsAfterSupabaseCheck.includes('deliveryOrders.find'));
  assert.ok(udsAfterSupabaseCheck.includes('validateDeliveryTransition'));
  assert.ok(udsAfterSupabaseCheck.includes("sb.rpc('update_delivery_status'"));
});

test('Follow-up 7 (F1): Migration 0029 يوسع CHECK إلى 6 قيم ويستبدل collect_invoice_payment بدون تعديل رصيد العميل لـ pending', () => {
  const mig29 = readRepo('supabase/migrations/20261229_000029_pending_payment_method.sql');

  // توسيع قيد payment_method لست قيم بالضبط وبشكل قابل لإعادة التشغيل
  assert.ok(mig29.includes('pg_constraint'));
  assert.ok(mig29.includes("pg_get_constraintdef(oid) ILIKE '%payment_method%'"));
  assert.ok(mig29.includes('DROP CONSTRAINT IF EXISTS %I'));
  assert.ok(mig29.includes('ADD CONSTRAINT chk_sales_invoices_payment_method'));
  assert.ok(
    mig29.includes("CHECK (payment_method IN ('cash', 'wallet', 'instapay', 'credit', 'split', 'pending'))")
  );

  // استبدال collect_invoice_payment مع الحفاظ على reference_id وعدم لمس paid_amount وعدم خصم رصيد العميل لـ pending
  assert.ok(mig29.includes('CREATE OR REPLACE FUNCTION public.collect_invoice_payment('));
  assert.ok(mig29.includes("IF COALESCE(v_invoice.payment_method, '') <> 'pending' THEN"));
  const guardIdx = mig29.indexOf("IF COALESCE(v_invoice.payment_method, '') <> 'pending' THEN");
  const updateCustIdx = mig29.indexOf('UPDATE public.customers', guardIdx);
  const endIfIdx = mig29.indexOf('END IF;', updateCustIdx);
  assert.ok(guardIdx > -1 && updateCustIdx > guardIdx && endIfIdx > updateCustIdx);
  assert.ok(mig29.includes('reference_id, notes, created_by'));
  assert.ok(!/UPDATE\s+public\.sales_invoices\s+SET[\s\S]*?\bpaid_amount\s*=/i.test(mig29));
  assert.ok(mig29.includes('REVOKE ALL ON FUNCTION public.collect_invoice_payment(UUID, NUMERIC, TEXT, TEXT, UUID) FROM PUBLIC, anon;'));
  assert.ok(mig29.includes('GRANT EXECUTE ON FUNCTION public.collect_invoice_payment(UUID, NUMERIC, TEXT, TEXT, UUID) TO authenticated, service_role;'));
});

test('Follow-up 7 (F2): createSaleInvoice لا يحرك رصيد العميل لـ pending، والدرج والإقفال يحتسبان pending صفراً', () => {
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  const csStart = storeSrc.indexOf('const createSaleInvoice = async (');
  const csEnd = storeSrc.indexOf('const createSaleReturn = async (', csStart);
  assert.ok(csStart > -1 && csEnd > csStart);
  const csBody = storeSrc.slice(csStart, csEnd);

  const debtGuardMatches = csBody.match(
    /if \(data\.customerId && totals\.remainingDebt > 0 && data\.paymentMethod !== 'pending'\)/g
  );
  assert.strictEqual(
    debtGuardMatches ? debtGuardMatches.length : 0,
    2,
    'يجب تخطي تحديث مديونية العميل في المسارين المحلي والسحابي عند paymentMethod === pending'
  );
  assert.ok(csBody.includes("headerInsertRes.error?.code === '23514' && data.paymentMethod === 'pending'"));

  const colStart = storeSrc.indexOf('const collectInvoicePayment = async (');
  const colEnd = storeSrc.indexOf("sb.rpc('collect_invoice_payment'", colStart);
  const colLocal = storeSrc.slice(colStart, colEnd);
  assert.ok(colLocal.includes("if (invoice.paymentMethod !== 'pending')"));
  assert.ok(colLocal.includes('invoiceId: invoice.id'));
  assert.ok(colLocal.includes('setInvoicePayments'));

  // حسابات الدرج والإقفال اليومي تعطي pending صفراً
  const calc = loadTsModule('lib/calculations.ts');
  const closing = loadTsModule('lib/closing.ts');
  const drawerTotals = calc.computeDrawerSessionTotals({
    session: {
      id: 'd1',
      openedAt: '2026-12-29T08:00:00Z',
      closedAt: null,
      openingCash: 100,
      actualCash: null,
    },
    salesInvoices: [
      {
        drawerSessionId: 'd1',
        createdAt: '2026-12-29T09:00:00Z',
        status: 'completed',
        deletedAt: null,
        paymentMethod: 'pending',
        paidAmount: 0,
      },
    ],
    salesReturns: [],
    customerPayments: [],
    supplierPayments: [],
    expenses: [],
    ownerWithdrawals: [],
    employeeTransactions: [],
  });
  assert.strictEqual(drawerTotals.cashSales, 0);
  assert.strictEqual(drawerTotals.walletTotal, 0);
  assert.strictEqual(drawerTotals.instapayTotal, 0);
  assert.strictEqual(drawerTotals.expectedCash, 100);

  const preview = closing.computeDailyClosePreview({
    closeDate: '2026-12-29',
    timeZone: 'Africa/Cairo',
    openingCash: 100,
    drawerSessions: [],
    salesInvoices: [
      {
        createdAt: '2026-12-29T09:00:00Z',
        subtotal: 200,
        totalAmount: 200,
        paidAmount: 0,
        paymentMethod: 'pending',
        status: 'completed',
      },
    ],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
  });
  assert.strictEqual(preview.directCashCollected, 0);
  assert.strictEqual(preview.transfersTotal, 0);
});

test('Follow-up 7 (F4): سجل المبيعات يعرض «تحصيل» و«معلقة» و«محصّلة» ويحسب المدفوع من المتبقي، والإيصال يعكس طريقة التحصيل', () => {
  const pendingInv = {
    id: 'inv-p1',
    invoiceNumber: 'INV-P1',
    customerId: 'c1',
    customerName: 'عميل معلق',
    items: [{ id: 'li1', productId: 'p1', productName: 'وجبة', barcode: '', quantity: 1, unitCost: 50, unitPrice: 200, discount: 0, lineTotal: 200, lineCost: 50, lineProfit: 150 }],
    subtotal: 200,
    discount: 0,
    totalAmount: 200,
    totalCost: 50,
    grossProfit: 150,
    paidAmount: 0,
    remainingAmount: 200,
    paymentMethod: 'pending',
    status: 'completed',
    createdAt: '2026-12-29T10:00:00Z',
  };
  const collectedInv = {
    id: 'inv-p2',
    invoiceNumber: 'INV-P2',
    customerId: 'c1',
    customerName: 'عميل محصل',
    items: [{ id: 'li2', productId: 'p1', productName: 'وجبة', barcode: '', quantity: 1, unitCost: 50, unitPrice: 150, discount: 0, lineTotal: 150, lineCost: 50, lineProfit: 100 }],
    subtotal: 150,
    discount: 0,
    totalAmount: 150,
    totalCost: 50,
    grossProfit: 100,
    paidAmount: 0,
    remainingAmount: 0,
    paymentMethod: 'pending',
    status: 'completed',
    createdAt: '2026-12-29T11:00:00Z',
  };

  const hSales = createReactHarness();
  const salesMod = loadTsModule(
    'app/sales/page.tsx',
    createCommonMocks(hSales.ReactMock, {
      products: [],
      salesInvoices: [pendingInv, collectedInv],
      salesReturns: [],
      ownerName: 'المالك',
      shopName: 'السطوحي',
      liveExpectedCash: 0,
      features: { preparations: true, returns: false, delivery: true },
      getProductPreparations: () => [],
      deliveryOrders: [],
      customers: [],
      addCustomer: async () => ({ ok: false }),
      createSaleReturn: async () => ({ ok: false }),
      cancelSaleInvoice: async () => ({ ok: false }),
      editSaleInvoice: async () => ({ ok: false }),
      createDeliveryOrder: async () => ({ ok: false }),
      collectInvoicePayment: async () => ({ ok: true }),
      can: (perm) => perm === 'customers.collect_payment',
      isInitialLoading: false,
    })
  );
  const salesTree = hSales.render(salesMod.default);
  const salesText = getText(salesTree);
  assert.ok(salesText.includes('معلقة'));
  assert.ok(salesText.includes('محصّلة'));
  assert.ok(salesText.includes('تحصيل'));
  assert.ok(salesText.includes('150.00'), 'يجب عرض المبلغ المحصّل (150.00) للفاتورة المحصلة بدلاً من 0');

  // فحص الإيصال للحالتين: معلقة ومحصّلة
  const hPrintPending = createReactHarness();
  const printPendingMod = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hPrintPending.ReactMock, {
      shopName: 'السطوحي',
      shopAddress: 'دمياط الجديدة',
      customerPayments: [],
    })
  );
  const pendingPrintText = getText(
    hPrintPending.render(printPendingMod.InvoicePrintView, { invoice: pendingInv, onClose: () => {} })
  );
  assert.ok(pendingPrintText.includes('طريقة السداد: معلقة (دفع عند التسليم)'));
  assert.ok(pendingPrintText.includes('المتبقي (عند التسليم):'));

  const hPrintCollected = createReactHarness();
  const printCollectedMod = loadTsModule(
    'components/invoice-print-view.tsx',
    createCommonMocks(hPrintCollected.ReactMock, {
      shopName: 'السطوحي',
      shopAddress: 'دمياط الجديدة',
      customerPayments: [
        {
          id: 'cp-1',
          customerId: 'c1',
          amount: 150,
          paymentMethod: 'instapay',
          referenceId: 'inv-p2',
          createdAt: '2026-12-29T12:00:00Z',
        },
      ],
    })
  );
  const collectedPrintText = getText(
    hPrintCollected.render(printCollectedMod.InvoicePrintView, { invoice: collectedInv, onClose: () => {} })
  );
  assert.ok(collectedPrintText.includes('طريقة السداد: إنستاباي'));
  assert.ok(collectedPrintText.includes('150.00'));
  assert.ok(!collectedPrintText.includes('المتبقي ('));
});

test('Follow-up 7 (F5): صفحة العملاء تستثني الفواتير المعلقة من كشف الحساب وتبقي تحصيل الديون الحقيقية', () => {
  const hCust = createReactHarness();
  const custMod = loadTsModule(
    'app/customers/page.tsx',
    createCommonMocks(hCust.ReactMock, {
      customers: [{ id: 'c1', name: 'محمود', phone: '01099998888', creditLimit: 500, currentBalance: 50, notes: '' }],
      salesInvoices: [
        {
          id: 'inv-pending',
          invoiceNumber: 'INV-PEND-99',
          customerId: 'c1',
          customerName: 'محمود',
          totalAmount: 200,
          paidAmount: 0,
          remainingAmount: 200,
          paymentMethod: 'pending',
          createdAt: '2026-12-29T10:00:00Z',
        },
        {
          id: 'inv-credit',
          invoiceNumber: 'INV-CRED-77',
          customerId: 'c1',
          customerName: 'محمود',
          totalAmount: 50,
          paidAmount: 0,
          remainingAmount: 50,
          paymentMethod: 'credit',
          createdAt: '2026-12-29T11:00:00Z',
        },
      ],
      currentUserName: 'المدير',
      addCustomer: async () => ({ ok: true }),
      addCustomerPayment: async () => ({ ok: true }),
      can: () => true,
      isInitialLoading: false,
    })
  );

  let tree = hCust.render(custMod.default);
  assert.ok(getText(tree).includes('تحصيل دفعة'), 'يجب إبقاء زر تحصيل دفعة للديون الحقيقية');

  // فتح كشف الحساب
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('كشف الحساب'))[0].props.onClick();
  tree = hCust.rerender();
  const stmtDialog = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  const stmtText = getText(stmtDialog);
  assert.ok(!stmtText.includes('INV-PEND-99'), 'يجب استثناء الفاتورة المعلقة من كشف حساب العميل');
  assert.ok(stmtText.includes('INV-CRED-77'), 'يجب عرض فاتورة الآجل الحقيقية في كشف حساب العميل');
});

test('Kitchen Note (G1/G2): Migration 0031 تضيف kitchen_note ومعامل p_kitchen_note التاسع دون تعديل 0028-0030', () => {
  const mig31 = readRepo('supabase/migrations/20261229_000031_delivery_kitchen_note.sql');
  const codeOnly = mig31
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  assert.ok(mig31.includes('ADD COLUMN IF NOT EXISTS kitchen_note TEXT;'));
  assert.ok(mig31.includes('char_length(kitchen_note) <= 300'));
  assert.ok(
    mig31.includes(
      'DROP FUNCTION IF EXISTS public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);'
    )
  );
  assert.ok(mig31.includes('p_kitchen_note TEXT DEFAULT NULL'));
  assert.ok(
    mig31.includes(
      'REVOKE ALL ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;'
    )
  );
  assert.ok(
    mig31.includes(
      'GRANT EXECUTE ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;'
    )
  );
  assert.ok(!/ALTER\s+TABLE\s+public\.sales_invoices/i.test(codeOnly));
  assert.ok(!/\bpaid_amount\b/i.test(codeOnly));
  assert.ok(!/\bseed_shop_rbac\b/i.test(codeOnly));
  assert.ok(!/\bdelivery_invoice_view\b/i.test(codeOnly));

  // عدم المساس بالميجريشنات السابقة 0028/0029/0030
  for (const prev of [
    'supabase/migrations/20261229_000028_delivery_module.sql',
    'supabase/migrations/20261229_000029_pending_payment_method.sql',
    'supabase/migrations/20261229_000030_invoice_payments.sql',
  ]) {
    assert.ok(!readRepo(prev).includes('kitchen_note'), `${prev} لا يجب أن يحتوي kitchen_note`);
  }
});

test('Kitchen Note (G3/G4/G5): التحقق من validateKitchenNote وتخزين المتجر وحقل الكاشير', async () => {
  const delivery = loadTsModule('lib/delivery.ts');
  assert.strictEqual(delivery.KITCHEN_NOTE_MAX_LENGTH, 300);
  assert.deepStrictEqual(delivery.validateKitchenNote('أ'.repeat(300)), {
    ok: true,
    value: 'أ'.repeat(300),
  });
  const tooLong = delivery.validateKitchenNote('أ'.repeat(301));
  assert.strictEqual(tooLong.ok, false);
  assert.strictEqual(tooLong.error, 'ملاحظة المطبخ يجب ألا تتجاوز 300 حرف.');
  assert.deepStrictEqual(delivery.validateKitchenNote('   \n\t  '), { ok: true, value: '' });

  // فحص store createDeliveryOrder: التحقق قبل RPC + تمرير p_kitchen_note + حفظ kitchenNote محلياً
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  const cdoStart = storeSrc.indexOf('const createDeliveryOrder = async (');
  const cdoEnd = storeSrc.indexOf('const updateDeliveryStatus = async (', cdoStart);
  const cdoBody = storeSrc.slice(cdoStart, cdoEnd);
  const validateIdx = cdoBody.indexOf('validateKitchenNote(input.kitchenNote)');
  const rpcIdx = cdoBody.indexOf("sb.rpc('create_delivery_order'");
  assert.ok(validateIdx > -1 && rpcIdx > validateIdx, 'يجب التحقق من طول ملاحظة المطبخ قبل استدعاء RPC');
  assert.ok(cdoBody.includes('kitchenNote: kitchen.value'));
  assert.ok(cdoBody.includes('p_kitchen_note: kitchen.value || null'));
  assert.ok(cdoBody.includes('note: notes || null'), 'يجب إبقاء note الخاص بـ delivery_order_events على notes فقط');
  assert.ok(cdoBody.includes('Migrations 0028/0031/0032'));

  // فحص shop-sync.ts
  const syncSrc = readRepo('src/lib/supabase/shop-sync.ts');
  assert.ok(syncSrc.includes("kitchenNote: d.kitchen_note || '',"));

  // فحص واجهة الكاشير: حقل ملاحظة للمطبخ بحد 300 حرف وتمرير القيمة
  const createdDeliveries = [];
  const hPos = createReactHarness();
  const posMod = loadTsModule(
    'app/sales/new/page.tsx',
    createCommonMocks(hPos.ReactMock, {
      products: [
        {
          id: 'p1',
          name: 'سمك بلطي',
          barcode: '123',
          categoryId: null,
          category: 'أسماك',
          preparationIds: [],
          costPrice: 50,
          extraCost: 0,
          salePrice: 100,
          openingStock: 10,
          currentStock: 10,
          minStockAlert: 1,
          unit: 'كيلو',
          createdAt: '',
        },
      ],
      categories: [],
      features: { preparations: true, returns: false, delivery: true },
      getProductPreparations: () => [],
      customers: [{ id: 'cust-1', name: 'محمود', phone: '01099998888', currentBalance: 0 }],
      shopName: 'السطوحي',
      shopTimezone: 'Africa/Cairo',
      isDateLocked: () => ({ locked: false }),
      createSaleInvoice: async () => ({
        ok: true,
        invoice: { id: 'inv-kn-1', invoiceNumber: 'INV-KN-1', items: [] },
      }),
      createDeliveryOrder: async (d) => {
        createdDeliveries.push(d);
        return { ok: true, deliveryId: 'del-kn-1' };
      },
      activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-29T08:00:00Z' },
      drawerSessions: [],
      reopenDrawerSession: async () => ({ ok: true }),
      addCustomer: async () => ({ ok: false }),
      can: () => true,
      isInitialLoading: false,
    })
  );

  let posTree = hPos.render(posMod.default);
  findAll(posTree, (el) => el.type === 'button' && getText(el).trim() === 'دليفري')[0].props.onClick();
  posTree = hPos.rerender();
  assert.ok(getText(posTree).includes('ملاحظة للمطبخ'));
  const kitchenTextarea = findAll(
    posTree,
    (el) => el.type === 'textarea' && el.props.id === 'pos-delivery-kitchen-note'
  )[0];
  assert.ok(kitchenTextarea, 'يجب وجود textarea لملاحظة المطبخ');
  assert.strictEqual(kitchenTextarea.props.maxLength, 300);

  kitchenTextarea.props.onChange({ target: { value: 'سنجاري بدون بصل' } });
  findAll(posTree, (el) => el.type === 'button' && getText(el).includes('سمك بلطي'))[0].props.onClick();
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-name')[0].props.onChange({ target: { value: 'محمود' } });
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-phone')[0].props.onChange({ target: { value: '01099998888' } });
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-address')[0].props.onChange({ target: { value: 'دمياط الجديدة، شارع 100' } });
  posTree = hPos.rerender();
  findAll(posTree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  posTree = hPos.rerender();
  await findAll(posTree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();
  assert.strictEqual(createdDeliveries.length, 1);
  assert.strictEqual(createdDeliveries[0].kitchenNote, 'سنجاري بدون بصل');
});

test('Promised Time (I1/I2/I3/I4): Migration 0032، validateDeliveryTime، formatDeliveryTime12h، المتجر، الكارد، والكاشير', async () => {
  const mig32 = readRepo('supabase/migrations/20261229_000032_delivery_promised_time.sql');
  const codeOnly = mig32
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  assert.ok(mig32.includes('Run 0031 first, then 0032'));
  assert.ok(mig32.includes('ADD COLUMN IF NOT EXISTS promised_time TIME;'));
  assert.ok(
    mig32.includes(
      'DROP FUNCTION IF EXISTS public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT);'
    )
  );
  assert.ok(mig32.includes('p_promised_time TIME DEFAULT NULL'));
  assert.ok(
    mig32.includes(
      'REVOKE ALL ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIME) FROM PUBLIC, anon;'
    )
  );
  assert.ok(
    mig32.includes(
      'GRANT EXECUTE ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TIME) TO authenticated, service_role;'
    )
  );
  assert.ok(!/ALTER\s+TABLE\s+public\.sales_invoices/i.test(codeOnly));
  assert.ok(!/\bpaid_amount\b/i.test(codeOnly));
  assert.ok(!/\bseed_shop_rbac\b/i.test(codeOnly));
  assert.ok(!/\bdelivery_invoice_view\b/i.test(codeOnly));

  // 0031 يحتفظ بتوقيع 9 معاملات ولا يحتوي promised_time؛ و0028-0030 لا يحتويان أياً من العمودين
  const mig31 = readRepo('supabase/migrations/20261229_000031_delivery_kitchen_note.sql');
  assert.ok(
    mig31.includes(
      'GRANT EXECUTE ON FUNCTION public.create_delivery_order(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;'
    )
  );
  assert.ok(!mig31.includes('promised_time'));
  for (const prev of [
    'supabase/migrations/20261229_000028_delivery_module.sql',
    'supabase/migrations/20261229_000029_pending_payment_method.sql',
    'supabase/migrations/20261229_000030_invoice_payments.sql',
  ]) {
    const src = readRepo(prev);
    assert.ok(!src.includes('kitchen_note'), `${prev} لا يجب أن يحتوي kitchen_note`);
    assert.ok(!src.includes('promised_time'), `${prev} لا يجب أن يحتوي promised_time`);
  }

  // validateDeliveryTime و formatDeliveryTime12h
  const delivery = loadTsModule('lib/delivery.ts');
  assert.deepStrictEqual(delivery.validateDeliveryTime('19:30'), { ok: true, value: '19:30' });
  assert.deepStrictEqual(delivery.validateDeliveryTime(''), { ok: true, value: '' });
  assert.deepStrictEqual(delivery.validateDeliveryTime(null), { ok: true, value: '' });
  for (const bad of ['7:30', '24:00', '19:60']) {
    const r = delivery.validateDeliveryTime(bad);
    assert.strictEqual(r.ok, false, `يجب رفض ${bad}`);
    assert.strictEqual(r.error, 'يرجى إدخال وقت تسليم صحيح بصيغة الساعة:الدقيقة.');
  }
  assert.strictEqual(delivery.formatDeliveryTime12h('19:30'), '7:30 م');
  assert.strictEqual(delivery.formatDeliveryTime12h('00:05'), '12:05 ص');
  assert.strictEqual(delivery.formatDeliveryTime12h('12:00'), '12:00 م');
  assert.strictEqual(delivery.formatDeliveryTime12h('13:05'), '1:05 م');
  assert.strictEqual(delivery.formatDeliveryTime12h(''), '');
  assert.strictEqual(delivery.formatDeliveryTime12h('invalid'), '');

  // المتجر و shop-sync.ts
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  const cdoStart = storeSrc.indexOf('const createDeliveryOrder = async (');
  const cdoEnd = storeSrc.indexOf('const updateDeliveryStatus = async (', cdoStart);
  const cdoBody = storeSrc.slice(cdoStart, cdoEnd);
  const vtIdx = cdoBody.indexOf('validateDeliveryTime(input.promisedTime)');
  const rpcIdx = cdoBody.indexOf("sb.rpc('create_delivery_order'");
  assert.ok(vtIdx > -1 && rpcIdx > vtIdx, 'يجب التحقق من وقت التسليم قبل استدعاء RPC');
  assert.ok(cdoBody.includes('promisedTime: promised.value'));
  assert.ok(cdoBody.includes('p_promised_time: promised.value || null'));
  assert.ok(
    readRepo('src/lib/supabase/shop-sync.ts').includes(
      "promisedTime: typeof d.promised_time === 'string' ? d.promised_time.slice(0, 5) : '',"
    )
  );

  // بطاقة الدليفري والنافذة: وقت فقط / الاثنان معاً / بدون أي منهما
  const renderCardAndPopup = (overrides) => {
    const h = createReactHarness();
    const m = loadTsModule(
      'app/delivery/page.tsx',
      createCommonMocks(h.ReactMock, {
        deliveryOrders: [
          {
            id: 'del-t1',
            invoiceId: 'inv-t1',
            customerId: 'cust-1',
            customerName: 'محمود',
            customerPhone: '01099998888',
            customerAddress: 'شارع النيل 5',
            notes: '',
            kitchenNote: '',
            promisedTime: '',
            driverName: '',
            paymentMode: 'on_delivery',
            status: 'received',
            receivedAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            ...overrides,
          },
        ],
        deliveryOrderEvents: [],
        salesInvoices: [{ id: 'inv-t1', invoiceNumber: 'INV-T1', totalAmount: 100, remainingAmount: 100, status: 'completed', items: [] }],
        features: { preparations: true, returns: false, delivery: true },
        updateDeliveryStatus: async () => ({ ok: true }),
        collectInvoicePayment: async () => ({ ok: true }),
        can: (k) => k === 'delivery.view',
        isInitialLoading: false,
      })
    );
    let tree = h.render(m.default);
    const btn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('INV-T1'))[0];
    btn.props.onClick();
    return h.rerender();
  };

  const timeOnlyTree = renderCardAndPopup({ promisedTime: '19:30' });
  const timeOnlyPopup = findAll(timeOnlyTree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.strictEqual(
    findAll(timeOnlyPopup, (el) => el.props && el.props.role === 'note').length,
    0,
    'وقت التسليم وحده لا يُعرض داخل البلوك البرتقالي'
  );
  const timeOnlyBand = findAll(
    timeOnlyPopup,
    (el) => el.props && el.props['data-promised-time-band'] === 'true'
  )[0];
  assert.ok(timeOnlyBand, 'يجب عرض شريط وقت التسليم المحايد في النافذة');
  assert.ok(getText(timeOnlyBand).includes('التسليم'));
  assert.ok(getText(timeOnlyBand).includes('7:30 م'));
  assert.ok(!getText(timeOnlyTree).includes('ملاحظة للمطبخ'), 'لا يجب ظهور عنوان ملاحظة للمطبخ بدون ملاحظة');

  const bothTree = renderCardAndPopup({ kitchenNote: 'بدون بصل', promisedTime: '19:30' });
  const bothPopup = findAll(bothTree, (el) => el.props['data-dialog'] === 'open')[0];
  const kitchenBlock = findAll(bothPopup, (el) => el.props && el.props.role === 'note')[0];
  assert.ok(kitchenBlock);
  assert.ok(getText(kitchenBlock).includes('ملاحظة للمطبخ'));
  assert.ok(getText(kitchenBlock).includes('بدون بصل'));
  assert.ok(!getText(kitchenBlock).includes('7:30 م'), 'البلوك البرتقالي يحمل ملاحظة المطبخ فقط');
  const bothTimeBand = findAll(
    bothPopup,
    (el) => el.props && el.props['data-promised-time-band'] === 'true'
  )[0];
  assert.ok(bothTimeBand);
  assert.ok(getText(bothTimeBand).includes('7:30 م'));

  const noneTree = renderCardAndPopup({});
  assert.strictEqual(findAll(noneTree, (el) => el.props && el.props.role === 'note').length, 0);

  // الكاشير يحتوي input[type=time] ويمرر promisedTime
  const created = [];
  const hPos = createReactHarness();
  const posMod = loadTsModule(
    'app/sales/new/page.tsx',
    createCommonMocks(hPos.ReactMock, {
      products: [
        {
          id: 'p1',
          name: 'سمك بلطي',
          barcode: '123',
          categoryId: null,
          category: 'أسماك',
          preparationIds: [],
          costPrice: 50,
          extraCost: 0,
          salePrice: 100,
          openingStock: 10,
          currentStock: 10,
          minStockAlert: 1,
          unit: 'كيلو',
          createdAt: '',
        },
      ],
      categories: [],
      features: { preparations: true, returns: false, delivery: true },
      getProductPreparations: () => [],
      customers: [{ id: 'cust-1', name: 'محمود', phone: '01099998888', currentBalance: 0 }],
      shopName: 'السطوحي',
      shopTimezone: 'Africa/Cairo',
      isDateLocked: () => ({ locked: false }),
      createSaleInvoice: async () => ({
        ok: true,
        invoice: { id: 'inv-pt-1', invoiceNumber: 'INV-PT-1', items: [] },
      }),
      createDeliveryOrder: async (d) => {
        created.push(d);
        return { ok: true, deliveryId: 'del-pt-1' };
      },
      activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-29T08:00:00Z' },
      drawerSessions: [],
      reopenDrawerSession: async () => ({ ok: true }),
      addCustomer: async () => ({ ok: false }),
      can: () => true,
      isInitialLoading: false,
    })
  );
  let posTree = hPos.render(posMod.default);
  findAll(posTree, (el) => el.type === 'button' && getText(el).trim() === 'دليفري')[0].props.onClick();
  posTree = hPos.rerender();
  const timeInput = findAll(
    posTree,
    (el) => el.type === 'input' && el.props.id === 'pos-delivery-promised-time'
  )[0];
  assert.ok(timeInput);
  assert.strictEqual(timeInput.props.type, 'time');
  timeInput.props.onChange({ target: { value: '19:30' } });
  findAll(posTree, (el) => el.type === 'button' && getText(el).includes('سمك بلطي'))[0].props.onClick();
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-name')[0].props.onChange({ target: { value: 'محمود' } });
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-phone')[0].props.onChange({ target: { value: '01099998888' } });
  findAll(posTree, (el) => el.type === 'input' && el.props.id === 'pos-delivery-address')[0].props.onChange({ target: { value: 'دمياط الجديدة، شارع 100' } });
  posTree = hPos.rerender();
  findAll(posTree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  posTree = hPos.rerender();
  await findAll(posTree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();
  assert.strictEqual(created.length, 1);
  assert.strictEqual(created[0].promisedTime, '19:30');
});

test('6-chip filter bar, equal-height card skeleton, ordering, read-only delivered/cancelled popups, and collapsed timeline', () => {
  const h = createReactHarness();
  const baseOrders = [
    {
      id: 'd-rec',
      invoiceId: 'inv-rec',
      customerName: 'عميل مستلم',
      customerPhone: '01011111111',
      customerAddress: 'عنوان 1',
      notes: '',
      kitchenNote: 'بدون بصل',
      promisedTime: '19:30',
      paymentMode: 'on_delivery',
      status: 'received',
      receivedAt: '2026-12-30T10:00:00Z',
      createdAt: '2026-12-30T10:00:00Z',
    },
    {
      id: 'd-ready',
      invoiceId: 'inv-ready',
      customerName: 'عميل جاهز',
      customerPhone: '01022222222',
      customerAddress: 'عنوان 2',
      notes: '',
      kitchenNote: '',
      promisedTime: '',
      paymentMode: 'on_delivery',
      status: 'ready',
      receivedAt: '2026-12-30T09:00:00Z',
      readyAt: '2026-12-30T09:10:00Z',
      createdAt: '2026-12-30T09:00:00Z',
    },
    {
      id: 'd-del-old',
      invoiceId: 'inv-del-old',
      customerName: 'مسلّم قديم',
      customerPhone: '01033333333',
      customerAddress: 'عنوان 3',
      notes: '',
      kitchenNote: '',
      promisedTime: '',
      paymentMode: 'now',
      status: 'delivered',
      receivedAt: '2026-12-30T06:00:00Z',
      readyAt: '2026-12-30T06:10:00Z',
      dispatchedAt: '2026-12-30T06:20:00Z',
      deliveredAt: '2026-12-30T06:40:00Z',
      createdAt: '2026-12-30T06:00:00Z',
    },
    {
      id: 'd-del-new',
      invoiceId: 'inv-del-new',
      customerName: 'مسلّم حديث',
      customerPhone: '01044444444',
      customerAddress: 'عنوان 4',
      notes: '',
      kitchenNote: '',
      promisedTime: '',
      paymentMode: 'now',
      status: 'delivered',
      receivedAt: '2026-12-30T08:00:00Z',
      readyAt: '2026-12-30T08:10:00Z',
      dispatchedAt: '2026-12-30T08:20:00Z',
      deliveredAt: '2026-12-30T08:40:00Z',
      createdAt: '2026-12-30T08:00:00Z',
    },
    {
      id: 'd-can-old',
      invoiceId: 'inv-can-old',
      customerName: 'ملغى قديم',
      customerPhone: '01055555555',
      customerAddress: 'عنوان 5',
      notes: '',
      kitchenNote: '',
      promisedTime: '',
      paymentMode: 'on_delivery',
      status: 'cancelled',
      cancelledReason: 'العميل ألغى القديم',
      receivedAt: '2026-12-30T05:00:00Z',
      createdAt: '2026-12-30T05:00:00Z',
    },
    {
      id: 'd-can-new',
      invoiceId: 'inv-can-new',
      customerName: 'ملغى حديث',
      customerPhone: '01066666666',
      customerAddress: 'عنوان 6',
      notes: '',
      kitchenNote: '',
      promisedTime: '',
      paymentMode: 'on_delivery',
      status: 'cancelled',
      cancelledReason: 'العميل ألغى الحديث',
      receivedAt: '2026-12-30T07:00:00Z',
      createdAt: '2026-12-30T07:00:00Z',
    },
  ];
  const baseInvoices = [
    { id: 'inv-rec', invoiceNumber: 'INV-REC', totalAmount: 100, remainingAmount: 100, status: 'completed', items: [{ id: 'i1', productName: 'شاورما', quantity: 1 }] },
    { id: 'inv-ready', invoiceNumber: 'INV-READY', totalAmount: 120, remainingAmount: 120, status: 'completed', items: [{ id: 'i2', productName: 'برجر', quantity: 2 }] },
    { id: 'inv-del-old', invoiceNumber: 'INV-DEL-OLD', totalAmount: 80, remainingAmount: 0, status: 'completed', items: [] },
    { id: 'inv-del-new', invoiceNumber: 'INV-DEL-NEW', totalAmount: 90, remainingAmount: 0, status: 'completed', items: [] },
    { id: 'inv-can-old', invoiceNumber: 'INV-CAN-OLD', totalAmount: 50, remainingAmount: 50, status: 'cancelled', items: [] },
    { id: 'inv-can-new', invoiceNumber: 'INV-CAN-NEW', totalAmount: 60, remainingAmount: 60, status: 'cancelled', items: [] },
  ];

  const delMod = loadTsModule(
    'app/delivery/page.tsx',
    createCommonMocks(h.ReactMock, {
      deliveryOrders: baseOrders,
      deliveryOrderEvents: [],
      salesInvoices: baseInvoices,
      features: { preparations: true, returns: false, delivery: true },
      updateDeliveryStatus: async () => ({ ok: true }),
      collectInvoicePayment: async () => ({ ok: true }),
      can: (k) => k === 'delivery.view' || k === 'delivery.update_status' || k === 'sales.view',
      isInitialLoading: false,
    })
  );

  const getChip = (tree, label) =>
    findAll(
      tree,
      (el) => el.type === 'button' && el.props['aria-pressed'] !== undefined && getText(el).includes(label)
    )[0];

  const getCards = (tree) =>
    findAll(
      tree,
      (el) => el.type === 'button' && el.props['aria-pressed'] === undefined && getText(el).includes('التفاصيل')
    );

  // 1. Default view: «النشطة» selected with 6 chips, active sum (2 != total 6), and divider before «تم التسليم»
  let tree = h.render(delMod.default);
  const allChips = findAll(
    tree,
    (el) => el.type === 'button' && el.props['aria-pressed'] !== undefined
  );
  assert.strictEqual(allChips.length, 6);
  const expectedChips = [
    ['النشطة', '2', true],
    ['تم الاستلام', '1', false],
    ['تم التجهيز', '1', false],
    ['في الطريق', '0', false],
    ['تم التسليم', '2', false],
    ['ملغاة', '2', false],
  ];
  expectedChips.forEach(([label, count, pressed], idx) => {
    const txt = getText(allChips[idx]);
    assert.ok(txt.includes(label), `Chip ${idx} should include ${label}, got ${txt}`);
    assert.ok(txt.includes(count), `Chip ${label} should include count ${count}, got ${txt}`);
    assert.strictEqual(allChips[idx].props['aria-pressed'], pressed);
  });
  assert.ok(
    !getText(allChips[0]).includes('6'),
    '«النشطة» يجب أن تعرض مجموع الطلبات الحية فقط وليس إجمالي الطلبات'
  );
  assert.ok(
    getText(tree).includes('تابع طلبات الدليفري، افتح أي طلب لتفاصيله، وحدّث حالته من جوّه.'),
    'يجب تحديث العنوان الفرعي للصفحة'
  );
  const dividers = findAll(
    tree,
    (el) => typeof el.props.className === 'string' && el.props.className.includes('w-px h-5 bg-line')
  );
  assert.strictEqual(dividers.length, 1, 'يجب وجود فاصل رأسي واحد بين المجموعتين');

  // Active cards are oldest-first (INV-READY created 09:00 before INV-REC created 10:00)
  let cards = getCards(tree);
  assert.strictEqual(cards.length, 2);
  assert.ok(getText(cards[0]).includes('INV-READY'));
  assert.ok(getText(cards[1]).includes('INV-REC'));

  // Card hierarchy: customer name is Row 1 (boldest) and invoice number is Row 2 (mono muted)
  const firstCustomer = findAll(
    cards[0],
    (el) => el.type === 'p' && String(el.props.className || '').includes('text-sm font-black')
  )[0];
  assert.ok(firstCustomer && getText(firstCustomer).includes('عميل جاهز'));
  const firstInv = findAll(
    cards[0],
    (el) => el.type === 'span' && String(el.props.className || '').includes('font-mono')
  )[0];
  assert.ok(firstInv && getText(firstInv).includes('#INV-READY'));

  // Equal skeleton: every card has data-card-note="true" and data-card-footer="true" with h-5
  const noteSlots = findAll(tree, (el) => el.props['data-card-note'] === 'true');
  assert.strictEqual(noteSlots.length, cards.length);
  const footers = findAll(tree, (el) => el.props['data-card-footer'] === 'true');
  assert.strictEqual(footers.length, cards.length);
  for (const footer of footers) {
    assert.ok(String(footer.props.className || '').includes('h-5'));
    assert.ok(String(footer.props.className || '').includes('items-center'));
  }

  // Zero <Badge usages on delivery page
  assert.ok(!readRepo('src/app/delivery/page.tsx').includes('<Badge'));

  // Ready order appears under «تم التجهيز» and nowhere else
  getChip(tree, 'تم الاستلام').props.onClick();
  tree = h.rerender();
  assert.ok(!getText(tree).includes('INV-READY'));
  assert.ok(getText(tree).includes('INV-REC'));

  getChip(tree, 'تم التجهيز').props.onClick();
  tree = h.rerender();
  assert.ok(getText(tree).includes('INV-READY'));
  assert.ok(!getText(tree).includes('INV-REC'));
  assert.ok(!getText(tree).includes('INV-DEL-NEW'));
  assert.ok(!getText(tree).includes('INV-CAN-NEW'));

  // Sticky footer scroll bottom padding (pb-16) and hollow dot on «لم يبدأ بعد» when active popup is open
  getCards(tree)[0].props.onClick();
  tree = h.rerender();
  let activePopup = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(
    findAll(activePopup, (el) => String(el.props.className || '').includes('pb-16')).length > 0,
    'يجب وجود pb-16 لتفادي تغطية المحتوى أسفل التذييل الثابت'
  );
  const pendingLi = findAll(
    activePopup,
    (el) => el.type === 'li' && getText(el).includes('لم يبدأ بعد')
  )[0];
  assert.ok(pendingLi, 'يجب وجود عنصر لم يبدأ بعد كـ <li> داخل المسار');
  assert.ok(
    findAll(
      pendingLi,
      (el) => String(el.props.className || '').includes('border border-line bg-surface')
    ).length === 1,
    'يجب وجود نقطة مفرغة لعنصر لم يبدأ بعد'
  );

  // Empty state on «في الطريق»
  getChip(tree, 'في الطريق').props.onClick();
  tree = h.rerender();
  assert.strictEqual(getCards(tree).length, 0);
  assert.ok(getText(tree).includes('لا توجد طلبات في هذه الحالة.'));

  // Delivered: newest-first, shows delivery time & duration (no «منذ»), read-only popup
  getChip(tree, 'تم التسليم').props.onClick();
  tree = h.rerender();
  cards = getCards(tree);
  assert.strictEqual(cards.length, 2);
  assert.ok(getText(cards[0]).includes('INV-DEL-NEW'), 'تم التسليم مرتب بالأحدث أولاً');
  assert.ok(getText(cards[1]).includes('INV-DEL-OLD'));
  assert.ok(getText(cards[0]).includes('سُلّم في'));
  assert.ok(getText(cards[0]).includes('خلال 40 دقيقة'));
  assert.ok(!getText(cards[0]).includes('منذ'), 'الطلب المسلّم لا يعرض «منذ»');
  assert.ok(!cards.some((c) => getText(c).includes('INV-READY')));

  cards[0].props.onClick();
  tree = h.rerender();
  let popup = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(popup);
  let popupButtons = findAll(popup, (el) => el.type === 'button').map((b) => getText(b).trim());
  assert.ok(!popupButtons.includes('تم التجهيز'));
  assert.ok(!popupButtons.includes('في الطريق'));
  assert.ok(!popupButtons.includes('تم التسليم'));
  assert.ok(!popupButtons.includes('إلغاء'));
  assert.ok(!getText(popup).includes('لم يبدأ بعد'), 'كل الخطوات مكتملة في المسلم');

  // Cancelled: newest-first, shows cancellation time (no «منذ»), reason, no actions, collapsed pending steps
  getChip(tree, 'ملغاة').props.onClick();
  tree = h.rerender();
  cards = getCards(tree);
  assert.strictEqual(cards.length, 2);
  assert.ok(getText(cards[0]).includes('INV-CAN-NEW'), 'ملغاة مرتب بالأحدث أولاً');
  assert.ok(getText(cards[1]).includes('INV-CAN-OLD'));
  assert.ok(getText(cards[0]).includes('أُلغي في'));
  assert.ok(!getText(cards[0]).includes('منذ'), 'الطلب الملغي لا يعرض «منذ»');

  cards[0].props.onClick();
  tree = h.rerender();
  popup = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
  assert.ok(popup);
  assert.ok(getText(popup).includes('العميل ألغى الحديث'));
  assert.ok(getText(popup).includes('لم يبدأ بعد'));
  popupButtons = findAll(popup, (el) => el.type === 'button').map((b) => getText(b).trim());
  assert.ok(!popupButtons.includes('تم التجهيز'));
  assert.ok(!popupButtons.includes('في الطريق'));
  assert.ok(!popupButtons.includes('تم التسليم'));
  assert.ok(!popupButtons.includes('إلغاء'));

  // Lateness helper checks (C): promised time vs 90-min fallback
  const del = loadTsModule('lib/delivery.ts');
  const createdCairo = '2026-12-30T16:00:00Z'; // 18:00 Cairo
  assert.strictEqual(
    del.isDeliveryOverdue('received', createdCairo, '19:00', Date.parse('2026-12-30T16:50:00Z'), 'Africa/Cairo'),
    false,
    'قبل وقت التسليم المتفق عليه لا يكون متأخراً'
  );
  assert.strictEqual(
    del.isDeliveryOverdue('received', createdCairo, '19:00', Date.parse('2026-12-30T17:05:00Z'), 'Africa/Cairo'),
    true,
    'بعد مرور وقت التسليم المتفق عليه يكون متأخراً'
  );
  assert.strictEqual(
    del.isDeliveryOverdue('received', createdCairo, '', Date.parse('2026-12-30T17:00:00Z'), 'Africa/Cairo'),
    false,
    'بدون وقت تسليم: 60 دقيقة ليس متأخراً'
  );
  assert.strictEqual(
    del.isDeliveryOverdue('received', createdCairo, '', Date.parse('2026-12-30T17:35:00Z'), 'Africa/Cairo'),
    true,
    'بدون وقت تسليم: 95 دقيقة متأخر'
  );
  assert.strictEqual(
    del.isDeliveryOverdue('delivered', createdCairo, '19:00', Date.parse('2026-12-30T20:00:00Z'), 'Africa/Cairo'),
    false
  );
  assert.strictEqual(
    del.isDeliveryOverdue('cancelled', createdCairo, '', Date.parse('2026-12-30T20:00:00Z'), 'Africa/Cairo'),
    false
  );

  // Timeline shows date once at top and repeats only when step falls on a new day
  const multiDayH = createReactHarness();
  const multiDayMod = loadTsModule(
    'app/delivery/page.tsx',
    createCommonMocks(multiDayH.ReactMock, {
      deliveryOrders: [
        {
          id: 'd-md',
          invoiceId: 'inv-md',
          customerName: 'عميل متعدد الأيام',
          customerPhone: '01077777777',
          customerAddress: 'عنوان',
          notes: '',
          kitchenNote: '',
          promisedTime: '',
          paymentMode: 'now',
          status: 'ready',
          receivedAt: '2026-12-29T21:30:00Z', // 29 Dec 23:30 Cairo
          readyAt: '2026-12-29T22:15:00Z',    // 30 Dec 00:15 Cairo
          createdAt: '2026-12-29T21:30:00Z',
        },
      ],
      deliveryOrderEvents: [],
      salesInvoices: [{ id: 'inv-md', invoiceNumber: 'INV-MD', totalAmount: 50, remainingAmount: 0, status: 'completed', items: [] }],
      features: { preparations: true, returns: false, delivery: true },
      shopTimezone: 'Africa/Cairo',
      updateDeliveryStatus: async () => ({ ok: true }),
      collectInvoicePayment: async () => ({ ok: true }),
      can: (k) => k === 'delivery.view',
      isInitialLoading: false,
    })
  );
  let mdTree = multiDayH.render(multiDayMod.default);
  getCards(mdTree)[0].props.onClick();
  mdTree = multiDayH.rerender();
  const mdPopup = findAll(mdTree, (el) => el.props['data-dialog'] === 'open')[0];
  const mdText = getText(mdPopup);
  assert.ok(mdText.includes(del.formatArabicDateShort('2026-12-29T21:30:00Z', 'Africa/Cairo')));
  assert.ok(mdText.includes(del.formatArabicDateShort('2026-12-29T22:15:00Z', 'Africa/Cairo')));
  assert.ok(mdText.includes(del.formatArabicTime12h('2026-12-29T21:30:00Z', 'Africa/Cairo')));
  assert.ok(mdText.includes(del.formatArabicTime12h('2026-12-29T22:15:00Z', 'Africa/Cairo')));
  const stepTimeEls = findAll(
    mdPopup,
    (el) => el.type === 'div' && String(el.props.className || '').includes('text-[10px] font-mono text-ink-muted')
  );
  assert.strictEqual(stepTimeEls.length, 2);
});
