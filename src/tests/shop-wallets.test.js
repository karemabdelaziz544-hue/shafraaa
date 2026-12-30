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
