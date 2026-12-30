const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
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
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), resolved), extraMocks);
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
      return [
        states[idx],
        (updater) => {
          states[idx] = typeof updater === 'function' ? updater(states[idx]) : updater;
        },
      ];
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

test('1) Migration 0034 creates shop_wallets with unique index, RLS, three wallet_id columns, updated collect_invoice_payment, and wallet_breakdown', () => {
  const sql = readRepo('supabase/migrations/20261230_000034_shop_wallets.sql');
  const codeOnly = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  // Table + unique index
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.shop_wallets'));
  assert.ok(sql.includes('CREATE INDEX IF NOT EXISTS idx_shop_wallets_shop_id'));
  assert.ok(sql.includes('ON public.shop_wallets (shop_id, lower(trim(name)))'));
  assert.ok(sql.includes('WHERE deleted_at IS NULL'));

  // Grants & RLS
  assert.ok(sql.includes('GRANT SELECT, INSERT, UPDATE, DELETE ON public.shop_wallets TO authenticated;'));
  assert.ok(sql.includes('GRANT ALL ON public.shop_wallets TO service_role;'));
  assert.ok(sql.includes('ALTER TABLE public.shop_wallets ENABLE ROW LEVEL SECURITY;'));
  assert.ok(sql.includes('USING (shop_id = public.get_current_user_shop_id());'));
  assert.ok(sql.includes("public.has_permission('settings.manage')"));

  // Three nullable wallet_id columns + partial indexes, NO backfill
  for (const tbl of ['sales_invoices', 'invoice_payments', 'supplier_payments']) {
    assert.ok(
      sql.includes(
        `ALTER TABLE public.${tbl}\n    ADD COLUMN IF NOT EXISTS wallet_id UUID NULL REFERENCES public.shop_wallets(id) ON DELETE SET NULL;`
      ),
      `Missing wallet_id column on ${tbl}`
    );
    assert.ok(
      sql.includes(`ON public.${tbl} (shop_id, wallet_id)\n    WHERE wallet_id IS NOT NULL;`),
      `Missing partial wallet_id index on ${tbl}`
    );
  }
  assert.ok(!/UPDATE\s+public\.(sales_invoices|invoice_payments|supplier_payments)\s+SET\s+wallet_id/i.test(codeOnly));

  // collect_invoice_payment keeps every 0030 check + adds p_wallet_id
  const collectStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.collect_invoice_payment(');
  const collectEnd = sql.indexOf('REVOKE ALL ON FUNCTION public.collect_invoice_payment');
  const collectBody = sql.slice(collectStart, collectEnd);
  assert.ok(collectBody.includes('p_wallet_id UUID DEFAULT NULL'));
  assert.ok(collectBody.includes("RAISE EXCEPTION 'يجب تسجيل الدخول لتسجيل التحصيل';"));
  assert.ok(collectBody.includes("RAISE EXCEPTION 'الفاتورة غير موجودة';"));
  assert.ok(collectBody.includes("RAISE EXCEPTION 'لا يمكن تسجيل تحصيل على فاتورة ملغاة.';"));
  assert.ok(collectBody.includes('الفاتورة غير مرتبطة بعميل، فمش ممكن تسجيل تحصيل عليها.'));
  assert.ok(collectBody.includes("IF p_method NOT IN ('cash', 'wallet', 'instapay', 'card')"));
  assert.ok(collectBody.includes("IF COALESCE(v_invoice.payment_method, '') <> 'pending' THEN"));
  assert.ok(collectBody.includes('المحفظة المختارة غير مسجلة في هذا المحل.'));
  assert.ok(collectBody.includes("'wallet_id', v_wallet_id"));
  assert.ok(collectBody.includes('drawer_session_id, wallet_id, notes, created_by'));
  assert.ok(!/paid_amount/i.test(collectBody), 'collect_invoice_payment must never touch paid_amount');

  // recompute_drawer_session_totals adds wallet_breakdown via LEFT JOIN shop_wallets & 'غير محدد'
  const recStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.recompute_drawer_session_totals(');
  const recEnd = sql.indexOf('REVOKE ALL ON FUNCTION public.recompute_drawer_session_totals');
  const recBody = sql.slice(recStart, recEnd);
  assert.ok(recBody.includes("'wallet_breakdown', COALESCE(v_wallet_breakdown, '[]'::jsonb)"));
  assert.ok(recBody.includes('LEFT JOIN public.shop_wallets sw'));
  assert.ok(recBody.includes("COALESCE(sw.name, 'غير محدد')"));
  assert.ok(recBody.includes("si.payment_method = 'wallet'"));
  assert.ok(recBody.includes("ip.method = 'wallet'"));
  assert.ok(recBody.includes("'card_total', round(v_inv_pay_card::numeric, 2)"));

  // Migrations 0028–0033 remain untouched (no shop_wallets reference)
  for (const prev of [
    'supabase/migrations/20261229_000028_delivery_module.sql',
    'supabase/migrations/20261229_000029_pending_payment_method.sql',
    'supabase/migrations/20261229_000030_invoice_payments.sql',
    'supabase/migrations/20261229_000031_delivery_kitchen_note.sql',
    'supabase/migrations/20261229_000032_delivery_promised_time.sql',
    'supabase/migrations/20261230_000033_kitchen_role.sql',
  ]) {
    assert.ok(!readRepo(prev).includes('shop_wallets'), `${prev} must not be modified`);
  }
});

test('2) src/lib/wallets.ts: getActiveWallets, resolveWalletName, and buildWalletBreakdown', () => {
  const walletsMod = loadTsModule('lib/wallets.ts');
  const wallets = [
    {
      id: 'w-vod',
      name: 'فودافون كاش',
      phone: '01012345678',
      isActive: true,
      sortOrder: 2,
      createdAt: '2026-12-02T00:00:00Z',
      deletedAt: null,
    },
    {
      id: 'w-eti',
      name: 'اتصالات كاش',
      phone: '01112345678',
      isActive: false, // deactivated
      sortOrder: 1,
      createdAt: '2026-12-01T00:00:00Z',
      deletedAt: null,
    },
    {
      id: 'w-org',
      name: 'أورنج كاش',
      isActive: true,
      sortOrder: 0,
      createdAt: '2026-12-03T00:00:00Z',
      deletedAt: null,
    },
  ];

  // getActiveWallets filters out deactivated and orders by sortOrder
  assert.deepStrictEqual(
    walletsMod.getActiveWallets(wallets).map((w) => w.id),
    ['w-org', 'w-vod']
  );

  // resolveWalletName keeps deactivated wallet name and returns 'غير محدد' for null/unknown
  assert.strictEqual(walletsMod.resolveWalletName(wallets, 'w-vod'), 'فودافون كاش');
  assert.strictEqual(walletsMod.resolveWalletName(wallets, 'w-eti'), 'اتصالات كاش');
  assert.strictEqual(walletsMod.resolveWalletName(wallets, null), 'غير محدد');
  assert.strictEqual(walletsMod.resolveWalletName(wallets, 'unknown-id'), 'غير محدد');

  // buildWalletBreakdown sums exactly, keeps deactivated name, puts 'غير محدد' last, orders named wallets by Arabic name
  const rows = [
    { walletId: 'w-vod', amount: 150.25 },
    { walletId: null, amount: 40.5 },
    { walletId: 'w-eti', amount: 80.25 },
    { walletId: 'w-vod', amount: 49.75 },
    { walletId: 'missing-id', amount: 9.5 },
  ];
  const expectedTotal = Number(rows.reduce((s, r) => s + r.amount, 0).toFixed(2));
  const breakdown = walletsMod.buildWalletBreakdown(rows, wallets);
  const breakdownTotal = Number(breakdown.reduce((s, b) => s + b.total, 0).toFixed(2));
  assert.strictEqual(breakdownTotal, expectedTotal);

  assert.strictEqual(breakdown.length, 3);
  assert.deepStrictEqual(breakdown[0], { walletId: 'w-eti', name: 'اتصالات كاش', total: 80.25 });
  assert.deepStrictEqual(breakdown[1], { walletId: 'w-vod', name: 'فودافون كاش', total: 200 });
  assert.deepStrictEqual(breakdown[2], { walletId: null, name: 'غير محدد', total: 50 });
});

test('3) shop-sync gracefully tolerates missing shop_wallets table, and shop-store validates & audits without hard delete', () => {
  const syncSrc = readRepo('src/lib/supabase/shop-sync.ts');
  assert.ok(syncSrc.includes(".from('shop_wallets')"));
  assert.ok(syncSrc.includes('const ignoreMissingShopWallets = isMissingTableErr(shopWalletsRes.error);'));
  assert.ok(syncSrc.includes("{ name: 'shop_wallets', err: ignoreMissingShopWallets ? null : shopWalletsRes.error }"));

  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes('const addShopWallet = async ('));
  assert.ok(storeSrc.includes('const updateShopWallet = async ('));
  assert.ok(storeSrc.includes('const deactivateShopWallet = async ('));
  assert.ok(storeSrc.includes("pushLocalAudit('INSERT', 'shop_wallets'"));
  assert.ok(storeSrc.includes("'shop_wallets'"));
  assert.ok(!storeSrc.includes(".from('shop_wallets').delete()"), 'shop_wallets must never be hard-deleted');
});

test('4) /settings renders «المحافظ الإلكترونية» card for settings.manage with add form, suggestion chips, inline edit, and toggle only', async () => {
  const addCalls = [];
  const updateCalls = [];
  const deactivateCalls = [];

  const renderSettings = (canManage) => {
    const h = createReactHarness();
    const passthrough = (tag) => ({ children, ...rest }) =>
      h.ReactMock.createElement(tag, rest, ...(children || []));
    const iconProxy = new Proxy(
      {},
      { get: (_t, prop) => (prop === '__esModule' ? true : () => null) }
    );

    const mod = loadTsModule('app/settings/page.tsx', {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'lucide-react': iconProxy,
      '@/components/layout/theme-provider': {
        useTheme: () => ({ theme: 'light', setTheme() {} }),
      },
      '@/components/ui/button': { Button: passthrough('button') },
      '@/components/ui/card': {
        Card: passthrough('div'),
        CardHeader: passthrough('div'),
        CardTitle: passthrough('h3'),
        CardContent: passthrough('div'),
      },
      '@/components/ui/badge': { Badge: passthrough('span') },
      '@/lib/store/shop-store': {
        useShop: () => ({
          shopId: 'shop-1',
          shopName: 'السطوحي',
          shopAddress: '',
          businessType: 'restaurant',
          updateBusinessType: async () => ({ ok: true }),
          shopTimezone: 'Africa/Cairo',
          currentUserName: 'المدير',
          userEmail: 'admin@example.com',
          userRole: canManage ? 'admin' : 'cashier',
          isSupabaseConfigured: true,
          cloudStatus: 'connected',
          cloudError: null,
          refreshFromCloud: async () => ({ ok: true }),
          exportDatabaseJSON: () => '{}',
          restoreDatabaseJSON: () => true,
          resetToSampleData: () => {},
          can: (k) => (k === 'settings.manage' ? canManage : false),
          sessionTimeoutMinutes: 60,
          updateSessionTimeout: async () => ({ ok: true }),
          closingVarianceThreshold: 100,
          updateClosingVarianceThreshold: async () => ({ ok: true }),
          updateShopName: async () => ({ ok: true }),
          updateShopAddress: async () => ({ ok: true }),
          shopOwners: [],
          ownerWithdrawals: [],
          addShopOwner: async () => ({ ok: true }),
          updateShopOwner: async () => ({ ok: true }),
          deleteShopOwner: async () => ({ ok: true }),
          shopWallets: [
            {
              id: 'w-1',
              name: 'فودافون كاش',
              phone: '01011112222',
              isActive: true,
              sortOrder: 0,
              createdAt: '2026-12-30T10:00:00Z',
            },
            {
              id: 'w-2',
              name: 'اتصالات كاش',
              phone: undefined,
              isActive: false,
              sortOrder: 1,
              createdAt: '2026-12-30T11:00:00Z',
            },
          ],
          addShopWallet: async (d) => {
            addCalls.push(d);
            return { ok: true };
          },
          updateShopWallet: async (id, u) => {
            updateCalls.push({ id, u });
            return { ok: true };
          },
          deactivateShopWallet: async (id) => {
            deactivateCalls.push(id);
            return { ok: true };
          },
        }),
      },
      '@/lib/export-feedback': {
        triggerBlobDownload: () => ({ ok: true }),
      },
    });
    return { h, mod };
  };

  // Hidden when lacking settings.manage
  const denied = renderSettings(false);
  const deniedTree = denied.h.render(denied.mod.default);
  assert.strictEqual(findAll(deniedTree, (el) => el.props['data-wallets-card'] === 'true').length, 0);

  // Visible with settings.manage
  const allowed = renderSettings(true);
  let tree = allowed.h.render(allowed.mod.default);
  const card = findAll(tree, (el) => el.props['data-wallets-card'] === 'true')[0];
  assert.ok(card);
  const cardText = getText(card);
  assert.ok(cardText.includes('المحافظ الإلكترونية'));
  assert.ok(cardText.includes('فودافون كاش'));
  assert.ok(cardText.includes('اتصالات كاش'));
  assert.ok(cardText.includes('أورنج كاش'));
  assert.ok(cardText.includes('+ محفظة تانية'));
  assert.ok(cardText.includes('01011112222'));
  assert.ok(cardText.includes('موقوفة'));
  assert.ok(cardText.includes('تعديل الاسم'));
  assert.ok(!cardText.includes('حذف'), 'يجب عدم وجود زر حذف في بطاقة المحافظ');

  // Clicking suggestion chip fills name input, submitting calls addShopWallet
  const orangeChip = findAll(card, (el) => el.type === 'button' && getText(el).trim() === 'أورنج كاش')[0];
  orangeChip.props.onClick();
  tree = allowed.h.rerender();
  const updatedCard = findAll(tree, (el) => el.props['data-wallets-card'] === 'true')[0];
  const nameInput = findAll(
    updatedCard,
    (el) => el.type === 'input' && el.props['aria-label'] === 'اسم المحفظة الجديدة'
  )[0];
  assert.strictEqual(nameInput.props.value, 'أورنج كاش');

  const form = findAll(updatedCard, (el) => el.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  assert.deepStrictEqual(addCalls, [{ name: 'أورنج كاش', phone: undefined }]);

  // Deactivate active wallet & re-activate inactive wallet
  const deactivateBtn = findAll(updatedCard, (el) => el.type === 'button' && getText(el).trim() === 'إيقاف')[0];
  await deactivateBtn.props.onClick();
  assert.deepStrictEqual(deactivateCalls, ['w-1']);

  const activateBtn = findAll(updatedCard, (el) => el.type === 'button' && getText(el).trim() === 'تفعيل')[0];
  await activateBtn.props.onClick();
  assert.deepStrictEqual(updateCalls, [{ id: 'w-2', u: { isActive: true } }]);
});

test('5) POS wallet picker: hidden with no active wallets; blocks sale & passes walletId when active wallets exist', async () => {
  const createdSales = [];
  const activeWallets = [
    { id: 'w-vod', name: 'فودافون كاش', isActive: true, sortOrder: 0, createdAt: '2026-12-30T10:00:00Z' },
    { id: 'w-org', name: 'أورنج كاش', isActive: true, sortOrder: 1, createdAt: '2026-12-30T10:00:00Z' },
  ];

  const makePosHarness = (shopWallets) => {
    const h = createReactHarness();
    const passthrough = (tag) => ({ children, ...rest }) =>
      h.ReactMock.createElement(tag, rest, ...(children || []));
    const iconProxy = new Proxy(
      {},
      { get: (_t, prop) => (prop === '__esModule' ? true : () => null) }
    );
    const realFormatters = loadTsModule('lib/formatters.ts');
    const realTimezone = loadTsModule('lib/timezone.ts');

    const mod = loadTsModule('app/sales/new/page.tsx', {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'next/dynamic': () => () => null,
      'framer-motion': { AnimatePresence: passthrough('div'), m: { div: passthrough('div') } },
      'lucide-react': iconProxy,
      '@/components/pos/pos-category-browser': {
        POS_ALL_PRODUCTS_ID: '__all__',
        POS_UNCATEGORIZED_ID: '__uncat__',
        PosCategoryBrowser: ({ products, onAddProduct }) =>
          h.ReactMock.createElement(
            'div',
            null,
            ...products.map((p) =>
              h.ReactMock.createElement('button', { type: 'button', onClick: () => onAddProduct(p) }, p.name)
            )
          ),
      },
      '@/components/ui/button': { Button: passthrough('button') },
      '@/components/ui/input': { Input: (p) => h.ReactMock.createElement('input', p) },
      '@/components/ui/card': {
        Card: passthrough('div'),
        CardHeader: passthrough('div'),
        CardTitle: passthrough('h3'),
        CardContent: passthrough('div'),
      },
      '@/components/ui/badge': { Badge: passthrough('span') },
      '@/components/ui/dialog': {
        Dialog: ({ isOpen, children }) =>
          isOpen ? h.ReactMock.createElement('div', { 'data-dialog': 'open' }, ...(children || [])) : null,
      },
      '@/components/ui/skeleton': { PosSkeleton: () => null },
      '@/components/motion/toast-provider': { useToast: () => ({ successToast() {}, errorToast() {} }) },
      '@/lib/motion': { LIST_ITEM_TRANSITION: {} },
      '@/lib/formatters': realFormatters,
      '@/lib/timezone': realTimezone,
      '@/lib/store/shop-store': {
        useShop: () => ({
          products: [
            {
              id: 'p1',
              name: 'برجر',
              barcode: '1',
              categoryId: null,
              category: 'عام',
              preparationIds: [],
              costPrice: 40,
              extraCost: 0,
              salePrice: 100,
              openingStock: 10,
              currentStock: 10,
              minStockAlert: 1,
              unit: 'قطعة',
              createdAt: '',
            },
          ],
          categories: [],
          features: { preparations: false, returns: true, delivery: false },
          getProductPreparations: () => [],
          customers: [],
          shopWallets,
          shopName: 'السطوحي',
          shopTimezone: 'Africa/Cairo',
          isDateLocked: () => ({ locked: false }),
          createSaleInvoice: async (payload) => {
            createdSales.push(payload);
            return { ok: true, invoice: { id: 'inv-1', invoiceNumber: 'INV-1', items: [] } };
          },
          createDeliveryOrder: async () => ({ ok: true }),
          activeDrawer: { id: 'd1', status: 'open', openedAt: '2026-12-30T08:00:00Z' },
          drawerSessions: [],
          reopenDrawerSession: async () => ({ ok: true }),
          addCustomer: async () => ({ ok: false }),
          can: () => true,
          isInitialLoading: false,
        }),
      },
    });
    return { h, mod };
  };

  // A) No active wallets -> picker hidden, sale saves with walletId: null
  const noWallet = makePosHarness([]);
  let tree = noWallet.h.render(noWallet.mod.default);
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'برجر')[0].props.onClick();
  tree = noWallet.h.rerender();
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'محفظة')[0].props.onClick();
  tree = noWallet.h.rerender();
  assert.strictEqual(findAll(tree, (el) => el.props['data-pos-wallet-picker'] === 'true').length, 0);
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  tree = noWallet.h.rerender();
  await findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();
  assert.strictEqual(createdSales[0].paymentMethod, 'wallet');
  assert.strictEqual(createdSales[0].walletId, null);

  // B) Active wallets present -> picker renders, blocks submit until selected, resets on cash, sends walletId
  const withWallets = makePosHarness(activeWallets);
  tree = withWallets.h.render(withWallets.mod.default);
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'برجر')[0].props.onClick();
  tree = withWallets.h.rerender();
  findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'محفظة')[0].props.onClick();
  tree = withWallets.h.rerender();
  const picker = findAll(tree, (el) => el.props['data-pos-wallet-picker'] === 'true')[0];
  assert.ok(picker);
  assert.ok(getText(picker).includes('المحفظة المستلمة'));
  assert.ok(getText(picker).includes('اختار المحفظة اللي استلمت المبلغ.'));
  const completeBtn = findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0];
  assert.strictEqual(completeBtn.props.disabled, true);

  // Select wallet chip -> hint gone, enabled, sale passes walletId
  findAll(picker, (el) => el.type === 'button' && getText(el).trim() === 'فودافون كاش')[0].props.onClick();
  tree = withWallets.h.rerender();
  assert.strictEqual(
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.disabled,
    false
  );
  findAll(tree, (el) => el.type === 'button' && getText(el).includes('إتمام وحفظ الفاتورة'))[0].props.onClick();
  tree = withWallets.h.rerender();
  await findAll(tree, (el) => el.type === 'button' && getText(el).includes('تأكيد وإتمام البيع'))[0].props.onClick();
  assert.strictEqual(createdSales[1].walletId, 'w-vod');
});

test('6) Collection dialogs (/sales and /delivery) & supplier payment modal gate on active wallets, pass walletId, and print «محفظة · name» internally only', async () => {
  const activeWallets = [
    { id: 'w-vod', name: 'فودافون كاش', isActive: true, sortOrder: 0, createdAt: '2026-12-30T10:00:00Z' },
  ];

  // /sales collection dialog + badge display
  {
    const calls = [];
    const h = createReactHarness();
    const passthrough = (tag) => ({ children, ...rest }) =>
      h.ReactMock.createElement(tag, rest, ...(children || []));
    const iconProxy = new Proxy(
      {},
      { get: (_t, prop) => (prop === '__esModule' ? true : () => null) }
    );
    const realFormatters = loadTsModule('lib/formatters.ts');
    const mod = loadTsModule('app/sales/page.tsx', {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'next/link': ({ href, children, ...rest }) => h.ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
      'next/dynamic': () => () => null,
      'lucide-react': iconProxy,
      '@/components/ui/button': { Button: passthrough('button') },
      '@/components/ui/card': { Card: passthrough('div'), CardContent: passthrough('div') },
      '@/components/ui/badge': { Badge: passthrough('span') },
      '@/components/ui/dialog': {
        Dialog: ({ isOpen, title, children }) =>
          isOpen
            ? h.ReactMock.createElement('div', { 'data-dialog': 'open', 'data-title': title }, ...(children || []))
            : null,
      },
      '@/components/ui/skeleton': { TableSkeletonRows: () => null },
      '@/lib/formatters': realFormatters,
      '@/lib/store/shop-store': {
        useShop: () => ({
          products: [],
          salesInvoices: [
            {
              id: 'inv-w',
              invoiceNumber: 'INV-W1',
              customerId: 'c1',
              customerName: 'عميل 1',
              items: [],
              subtotal: 100,
              discount: 0,
              totalAmount: 100,
              totalCost: 50,
              grossProfit: 50,
              paidAmount: 100,
              remainingAmount: 0,
              paymentMethod: 'wallet',
              walletId: 'w-vod',
              status: 'completed',
              createdAt: '2026-12-30T10:00:00Z',
            },
            {
              id: 'inv-p',
              invoiceNumber: 'INV-P1',
              customerId: 'c1',
              customerName: 'عميل 2',
              items: [],
              subtotal: 200,
              discount: 0,
              totalAmount: 200,
              totalCost: 100,
              grossProfit: 100,
              paidAmount: 0,
              remainingAmount: 200,
              paymentMethod: 'pending',
              status: 'completed',
              createdAt: '2026-12-30T11:00:00Z',
            },
          ],
          salesReturns: [],
          deliveryOrders: [],
          invoicePayments: [],
          shopWallets: activeWallets,
          customers: [{ id: 'c1', name: 'عميل 1', phone: '01012345678', currentBalance: 0 }],
          ownerName: 'المدير',
          shopName: 'السطوحي',
          liveExpectedCash: 0,
          features: { preparations: false, returns: false, delivery: true },
          getProductPreparations: () => [],
          collectInvoicePayment: async (input) => {
            calls.push(input);
            return { ok: true };
          },
          can: () => true,
          isInitialLoading: false,
        }),
      },
    });

    let tree = h.render(mod.default);
    assert.ok(getText(tree).includes('محفظة · فودافون كاش'), 'سجل المبيعات يعرض اسم المحفظة');
    const collectBtn = findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'تحصيل')[0];
    collectBtn.props.onClick();
    tree = h.rerender();
    const dlg = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
    findAll(dlg, (el) => el.type === 'button' && getText(el).trim() === 'محفظة')[0].props.onClick();
    tree = h.rerender();
    const dlg2 = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
    assert.ok(findAll(dlg2, (el) => el.props['data-sales-collect-wallet-picker'] === 'true').length === 1);
    assert.strictEqual(
      findAll(dlg2, (el) => el.type === 'button' && getText(el).trim() === 'تأكيد التحصيل')[0].props.disabled,
      true
    );
    findAll(dlg2, (el) => el.type === 'button' && getText(el).trim() === 'فودافون كاش')[0].props.onClick();
    tree = h.rerender();
    const dlg3 = findAll(tree, (el) => el.props['data-dialog'] === 'open')[0];
    await findAll(dlg3, (el) => el.type === 'button' && getText(el).trim() === 'تأكيد التحصيل')[0].props.onClick();
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].walletId, 'w-vod');
  }

  // /delivery collection dialog
  {
    const calls = [];
    const h = createReactHarness();
    const passthrough = (tag) => ({ children, ...rest }) =>
      h.ReactMock.createElement(tag, rest, ...(children || []));
    const iconProxy = new Proxy(
      {},
      { get: (_t, prop) => (prop === '__esModule' ? true : () => null) }
    );
    const realFormatters = loadTsModule('lib/formatters.ts');
    const mod = loadTsModule('app/delivery/page.tsx', {
      react: Object.assign({ default: h.ReactMock }, h.ReactMock),
      'next/link': ({ href, children, ...rest }) => h.ReactMock.createElement('a', { href, ...rest }, ...(children || [])),
      'lucide-react': iconProxy,
      '@/components/ui/button': { Button: passthrough('button') },
      '@/components/ui/card': { Card: passthrough('div'), CardContent: passthrough('div') },
      '@/components/ui/dialog': {
        Dialog: ({ isOpen, title, children }) =>
          isOpen
            ? h.ReactMock.createElement('div', { 'data-dialog': 'open', 'data-title': title }, ...(children || []))
            : null,
      },
      '@/lib/formatters': realFormatters,
      '@/lib/store/shop-store': {
        useShop: () => ({
          deliveryOrders: [
            {
              id: 'del-1',
              invoiceId: 'inv-d1',
              customerId: 'c1',
              customerName: 'عميل دليفري',
              customerPhone: '01012345678',
              customerAddress: 'عنوان',
              notes: '',
              kitchenNote: '',
              promisedTime: '',
              paymentMode: 'on_delivery',
              status: 'received',
              receivedAt: '2026-12-30T10:00:00Z',
              createdAt: '2026-12-30T10:00:00Z',
            },
          ],
          deliveryOrderEvents: [],
          salesInvoices: [
            { id: 'inv-d1', invoiceNumber: 'INV-D1', totalAmount: 150, remainingAmount: 150, status: 'completed', items: [] },
          ],
          invoicePayments: [],
          shopWallets: activeWallets,
          shopTimezone: 'Africa/Cairo',
          features: { preparations: false, returns: false, delivery: true },
          updateDeliveryStatus: async () => ({ ok: true }),
          collectInvoicePayment: async (input) => {
            calls.push(input);
            return { ok: true };
          },
          can: () => true,
          isInitialLoading: false,
        }),
      },
    });
    let tree = h.render(mod.default);
    findAll(tree, (el) => el.type === 'button' && getText(el).includes('INV-D1'))[0].props.onClick();
    tree = h.rerender();
    findAll(tree, (el) => el.type === 'button' && getText(el).trim() === 'تحصيل')[0].props.onClick();
    tree = h.rerender();
    const dlg = findAll(tree, (el) => el.props['data-dialog'] === 'open' && String(el.props['data-title']).includes('تحصيل'))[0];
    findAll(dlg, (el) => el.type === 'button' && getText(el).trim() === 'محفظة')[0].props.onClick();
    tree = h.rerender();
    const dlg2 = findAll(tree, (el) => el.props['data-dialog'] === 'open' && String(el.props['data-title']).includes('تحصيل'))[0];
    assert.ok(findAll(dlg2, (el) => el.props['data-delivery-collect-wallet-picker'] === 'true').length === 1);
    assert.strictEqual(
      findAll(dlg2, (el) => el.type === 'button' && getText(el).trim() === 'تأكيد التحصيل')[0].props.disabled,
      true
    );
    findAll(dlg2, (el) => el.type === 'button' && getText(el).trim() === 'فودافون كاش')[0].props.onClick();
    tree = h.rerender();
    const dlg3 = findAll(tree, (el) => el.props['data-dialog'] === 'open' && String(el.props['data-title']).includes('تحصيل'))[0];
    await findAll(dlg3, (el) => el.type === 'button' && getText(el).trim() === 'تأكيد التحصيل')[0].props.onClick();
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].walletId, 'w-vod');
  }

  // Receipt keeps plain «محفظة» (never exposes internal wallet name)
  const printSrc = readRepo('src/components/invoice-print-view.tsx');
  assert.ok(!printSrc.includes('resolveWalletName'));
  assert.ok(!printSrc.includes('walletId'));

  // Store guards & retry logic (K5, L3, M2)
  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes("return { ok: false, invoice: null, error: 'اختار المحفظة المستلمة أولاً.' };"));
  assert.ok(storeSrc.includes("return { ok: false, error: 'اختار المحفظة المستلمة أولاً.' };"));
  assert.ok(storeSrc.includes('p_wallet_id: resolvedWalletId'));
  assert.ok(
    storeSrc.includes("code === 'PGRST202' ||\n            code === '42883'"),
    'collectInvoicePayment retries without p_wallet_id on PGRST202/42883'
  );
  assert.ok(storeSrc.includes('wallet_id: newInvoice.walletId || null'));
  assert.ok(storeSrc.includes('wallet_id: resolvedWalletId'));
});

test('7) Drawer & daily close wallet breakdowns sum EXACTLY to walletTotal (incl. deactivated & «غير محدد»)', () => {
  const wallets = [
    { id: 'w-vod', name: 'فودافون كاش', isActive: true, sortOrder: 0, createdAt: '2026-12-01T00:00:00Z' },
    { id: 'w-eti', name: 'اتصالات كاش', isActive: false, sortOrder: 1, createdAt: '2026-12-02T00:00:00Z' },
  ];
  const calc = loadTsModule('lib/calculations.ts');
  const drawerTotals = calc.computeDrawerSessionTotals({
    session: { id: 'd1', openedAt: '2026-12-30T08:00:00Z', openingCash: 100 },
    timeZone: 'Africa/Cairo',
    shopWallets: wallets,
    salesInvoices: [
      { drawerSessionId: 'd1', createdAt: '2026-12-30T09:00:00Z', paymentMethod: 'wallet', walletId: 'w-vod', paidAmount: 120 },
      { drawerSessionId: 'd1', createdAt: '2026-12-30T10:00:00Z', paymentMethod: 'wallet', walletId: 'w-eti', paidAmount: 80 },
      { drawerSessionId: 'd1', createdAt: '2026-12-30T11:00:00Z', paymentMethod: 'wallet', walletId: null, paidAmount: 50 },
    ],
    invoicePayments: [
      { drawerSessionId: 'd1', businessDate: '2026-12-30', method: 'wallet', walletId: 'w-vod', amount: 30 },
    ],
  });
  const drawerSum = Number(drawerTotals.walletBreakdown.reduce((s, r) => s + r.total, 0).toFixed(2));
  assert.strictEqual(drawerTotals.walletTotal, 280);
  assert.strictEqual(drawerSum, drawerTotals.walletTotal);
  assert.strictEqual(drawerTotals.walletBreakdown[drawerTotals.walletBreakdown.length - 1].name, 'غير محدد');
  assert.ok(drawerTotals.walletBreakdown.some((r) => r.name === 'اتصالات كاش' && r.total === 80));

  const closing = loadTsModule('lib/closing.ts');
  const dailyPreview = closing.computeDailyClosePreview({
    closeDate: '2026-12-30',
    timeZone: 'Africa/Cairo',
    shopWallets: wallets,
    salesInvoices: [
      { createdAt: '2026-12-30T09:00:00Z', subtotal: 120, totalAmount: 120, paidAmount: 120, paymentMethod: 'wallet', walletId: 'w-vod', status: 'completed' },
      { createdAt: '2026-12-30T10:00:00Z', subtotal: 80, totalAmount: 80, paidAmount: 80, paymentMethod: 'wallet', walletId: 'w-eti', status: 'completed' },
      { createdAt: '2026-12-30T11:00:00Z', subtotal: 50, totalAmount: 50, paidAmount: 50, paymentMethod: 'wallet', walletId: null, status: 'completed' },
    ],
    salesReturns: [],
    onlineOrders: [],
    shippingSettlements: [],
    expenses: [],
    supplierPayments: [],
    employeeTransactions: [],
    closingAdjustments: [],
    invoicePayments: [
      { businessDate: '2026-12-30', amount: 45, method: 'wallet', walletId: 'w-vod' },
      { businessDate: '2026-12-30', amount: 15, method: 'wallet', walletId: null },
    ],
  });
  const dailySum = Number(dailyPreview.walletBreakdown.reduce((s, r) => s + r.total, 0).toFixed(2));
  assert.strictEqual(dailySum, dailyPreview.walletTotal);
  const pendingSum = Number(
    dailyPreview.pendingCollectionsWalletBreakdown.reduce((s, r) => s + r.total, 0).toFixed(2)
  );
  assert.strictEqual(pendingSum, dailyPreview.pendingCollectionsWallet);
  assert.strictEqual(dailyPreview.pendingCollectionsWallet, 60);
});
