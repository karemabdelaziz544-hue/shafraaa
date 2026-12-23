const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function createReactHarness() {
  let states = [];
  let stateIdx = 0;
  let effects = [];
  let effectIdx = 0;
  let currentComponent = null;
  let currentProps = {};
  let lastTree = null;

  const ReactMock = {
    Fragment: Symbol.for('react.fragment'),
    Suspense: ({ children }) => ReactMock.createElement(ReactMock.Fragment, null, ...(children || [])),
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
    useEffect(fn) {
      const idx = effectIdx++;
      effects[idx] = fn;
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
    effectIdx = 0;
    effects = [];
    lastTree = expand(Component(props));
    for (const eff of effects) {
      if (typeof eff === 'function') eff();
    }
    return lastTree;
  }

  function rerender() {
    return render(currentComponent, currentProps);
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

function createMockCallbackClient(overrides = {}) {
  const calls = {
    exchangeCodeForSession: [],
    getSession: 0,
    verifyOtp: [],
    setSession: [],
    signOut: 0,
    profileQueries: [],
  };

  const client = {
    auth: {
      async exchangeCodeForSession(code) {
        calls.exchangeCodeForSession.push(code);
        if (overrides.exchangeCodeForSession) {
          return overrides.exchangeCodeForSession(code);
        }
        return { data: { user: { id: 'u1' } }, error: null };
      },
      async getSession() {
        calls.getSession += 1;
        if (overrides.getSession) {
          return overrides.getSession();
        }
        return { data: { session: null }, error: null };
      },
      async verifyOtp(params) {
        calls.verifyOtp.push(params);
        if (overrides.verifyOtp) {
          return overrides.verifyOtp(params);
        }
        return { data: { user: { id: 'u1' } }, error: null };
      },
      async setSession(params) {
        calls.setSession.push(params);
        if (overrides.setSession) {
          return overrides.setSession(params);
        }
        return { data: { user: { id: 'u1' }, session: { access_token: params.access_token } }, error: null };
      },
      async signOut() {
        calls.signOut += 1;
        return { error: null };
      },
    },
    from(table) {
      return {
        select(columns) {
          return {
            eq(col, val) {
              return {
                async maybeSingle() {
                  calls.profileQueries.push({ table, columns, col, val });
                  if (overrides.profileResult) {
                    return overrides.profileResult({ table, columns, col, val });
                  }
                  return { data: { id: val, is_active: true }, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  return { client, calls };
}

function loadAuthCallbackLib() {
  return loadTsModule('lib/auth-callback.ts');
}

function createAuthUiMocks(ReactMock, supabaseClient) {
  const passthrough = (tag) => (props) =>
    ReactMock.createElement(tag, props, ...(props.children || []));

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
    'next/navigation': {
      useRouter: () => ({ replace: () => {}, push: () => {} }),
      useSearchParams: () => new URLSearchParams(),
    },
    'lucide-react': iconProxy,
    '@/components/ui/button': {
      Button: ({ children, isLoading, ...rest }) =>
        ReactMock.createElement('button', { ...rest, 'data-loading': isLoading }, ...(children || [])),
    },
    '@/components/ui/card': {
      Card: passthrough('div'),
      CardHeader: passthrough('div'),
      CardTitle: passthrough('h1'),
      CardContent: passthrough('div'),
    },
    '@/lib/supabase/client': {
      createClient: () => supabaseClient,
    },
    '@/lib/store/shop-store': {
      useShop: () => ({ completeFastLogin: async () => {}, shopName: 'السطوحي' }),
    },
    '@/lib/design-tokens': {
      ICON_TOKENS: { strokeWidth: 1.75 },
    },
  };
}

test('1) معالج /auth/callback يدعم ?code= (PKCE) مع التحقق من الملف النشط، ومعالجة سباق detectSessionInUrl، وتوجيه next', async () => {
  const { processAuthCallback } = loadAuthCallbackLib();

  // أ) مستخدم نشط مع ?next=/reset-password
  const active = createMockCallbackClient();
  const resActive = await processAuthCallback({
    supabase: active.client,
    search: '?code=pkce-code-1&next=%2Freset-password',
    hash: '',
  });
  assert.strictEqual(resActive.ok, true);
  assert.strictEqual(resActive.flow, 'code');
  assert.strictEqual(resActive.destination, '/reset-password');
  assert.deepStrictEqual(active.calls.exchangeCodeForSession, ['pkce-code-1']);
  assert.strictEqual(active.calls.profileQueries.length, 1);

  // ب) مستخدم غير نشط -> signOut وإعادة توجيه إلى /login?error=signup_disabled
  const inactive = createMockCallbackClient({
    profileResult: async () => ({ data: { id: 'u2', is_active: false }, error: null }),
  });
  const resInactive = await processAuthCallback({
    supabase: inactive.client,
    search: '?code=pkce-code-2',
    hash: '',
  });
  assert.strictEqual(resInactive.ok, false);
  assert.strictEqual(resInactive.flow, 'code');
  assert.strictEqual(resInactive.destination, '/login?error=signup_disabled');
  assert.strictEqual(inactive.calls.signOut, 1);

  // ج) إذا قام GoTrueClient._initialize() باستبدال الكود وإزالته من search قبلنا
  const race = createMockCallbackClient({
    exchangeCodeForSession: async () => ({
      data: { user: null },
      error: { message: 'code verifier not found' },
    }),
    getSession: async () => ({
      data: { session: { user: { id: 'u-race' } } },
      error: null,
    }),
  });
  const resRace = await processAuthCallback({
    supabase: race.client,
    search: '?code=already-used-by-init&next=%2Fsales',
    hash: '',
    getCurrentSearch: () => '?next=%2Fsales',
  });
  assert.strictEqual(resRace.ok, true);
  assert.strictEqual(resRace.flow, 'code');
  assert.strictEqual(resRace.destination, '/sales');
  assert.strictEqual(race.calls.getSession, 1);
  assert.strictEqual(race.calls.profileQueries[0].val, 'u-race');
});

test('2) معالج /auth/callback يدعم ?token_hash=&type= (recovery/invite/magiclink) ويعيد رسائل خطأ عربية دقيقة عند الانتهاء أو عدم الصلاحية', async () => {
  const { processAuthCallback, CALLBACK_EXPIRED_MESSAGE, CALLBACK_INVALID_MESSAGE } =
    loadAuthCallbackLib();

  // أ) recovery صالح -> /reset-password
  const rec = createMockCallbackClient();
  const resRec = await processAuthCallback({
    supabase: rec.client,
    search: '?token_hash=valid-hash-123&type=recovery&next=%2F',
    hash: '',
  });
  assert.strictEqual(resRec.ok, true);
  assert.strictEqual(resRec.flow, 'token_hash');
  assert.strictEqual(resRec.destination, '/reset-password');
  assert.deepStrictEqual(rec.calls.verifyOtp, [{ token_hash: 'valid-hash-123', type: 'recovery' }]);

  // ب) invite صالح -> /reset-password
  const inv = createMockCallbackClient();
  const resInv = await processAuthCallback({
    supabase: inv.client,
    search: '?token_hash=inv-hash-456&type=invite',
    hash: '',
  });
  assert.strictEqual(resInv.ok, true);
  assert.strictEqual(resInv.destination, '/reset-password');
  assert.deepStrictEqual(inv.calls.verifyOtp, [{ token_hash: 'inv-hash-456', type: 'invite' }]);

  // ج) magiclink صالح -> /
  const magic = createMockCallbackClient();
  const resMagic = await processAuthCallback({
    supabase: magic.client,
    search: '?token_hash=magic-789&type=magiclink&next=%2Freset-password',
    hash: '',
  });
  assert.strictEqual(resMagic.ok, true);
  assert.strictEqual(resMagic.destination, '/');

  // د) منتهي الصلاحية
  const expired = createMockCallbackClient({
    verifyOtp: async () => ({
      data: { user: null },
      error: { message: 'Email link is invalid or has expired' },
    }),
  });
  const resExpired = await processAuthCallback({
    supabase: expired.client,
    search: '?token_hash=old-hash&type=recovery',
    hash: '',
  });
  const locExp = new URL(`https://app.example.com${resExpired.destination}`);
  assert.strictEqual(locExp.pathname, '/login');
  assert.strictEqual(locExp.searchParams.get('error'), 'auth_callback_failed');
  assert.strictEqual(locExp.searchParams.get('error_message'), CALLBACK_EXPIRED_MESSAGE);

  // هـ) غير صالح أو مستخدم مسبقاً
  const invalid = createMockCallbackClient({
    verifyOtp: async () => ({
      data: { user: null },
      error: { message: 'Token has already been used or is invalid' },
    }),
  });
  const resInvalid = await processAuthCallback({
    supabase: invalid.client,
    search: '?token_hash=used-hash&type=recovery',
    hash: '',
  });
  const locInv = new URL(`https://app.example.com${resInvalid.destination}`);
  assert.strictEqual(locInv.pathname, '/login');
  assert.strictEqual(locInv.searchParams.get('error'), 'auth_callback_failed');
  assert.strictEqual(locInv.searchParams.get('error_message'), CALLBACK_INVALID_MESSAGE);
});

test('3) معالج /auth/callback يدعم fragment الضمني (#access_token=&refresh_token=)، يمسح الـ hash، ويحترم ترتيب الأولوية والحالات المفقودة', async () => {
  const { processAuthCallback, CALLBACK_EXPIRED_MESSAGE, CALLBACK_MISSING_MESSAGE } =
    loadAuthCallbackLib();

  // أ) invite في fragment -> setSession + clearFragment + /reset-password
  let clearedInvite = 0;
  const invFrag = createMockCallbackClient();
  const resInvFrag = await processAuthCallback({
    supabase: invFrag.client,
    search: '',
    hash: '#access_token=at-inv&refresh_token=rt-inv&type=invite',
    clearFragment: () => {
      clearedInvite += 1;
    },
  });
  assert.strictEqual(resInvFrag.ok, true);
  assert.strictEqual(resInvFrag.flow, 'fragment');
  assert.strictEqual(resInvFrag.destination, '/reset-password');
  assert.deepStrictEqual(invFrag.calls.setSession, [
    { access_token: 'at-inv', refresh_token: 'rt-inv' },
  ]);
  assert.strictEqual(clearedInvite, 1);

  // ب) recovery في fragment -> /reset-password
  let clearedRec = 0;
  const recFrag = createMockCallbackClient();
  const resRecFrag = await processAuthCallback({
    supabase: recFrag.client,
    search: '',
    hash: '#access_token=at-rec&refresh_token=rt-rec&type=recovery',
    clearFragment: () => {
      clearedRec += 1;
    },
  });
  assert.strictEqual(resRecFrag.ok, true);
  assert.strictEqual(resRecFrag.destination, '/reset-password');
  assert.strictEqual(clearedRec, 1);

  // ج) نوع آخر (signup أو بدون type) -> /
  const signupFrag = createMockCallbackClient();
  const resSignupFrag = await processAuthCallback({
    supabase: signupFrag.client,
    search: '',
    hash: '#access_token=at-up&refresh_token=rt-up&type=signup',
  });
  assert.strictEqual(resSignupFrag.ok, true);
  assert.strictEqual(resSignupFrag.destination, '/');

  // د) خطأ داخل fragment (مثل otp_expired) -> يمسح hash ويوجه لـ /login برسالة عربية
  let clearedErr = 0;
  const errFrag = createMockCallbackClient();
  const resErrFrag = await processAuthCallback({
    supabase: errFrag.client,
    search: '',
    hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    clearFragment: () => {
      clearedErr += 1;
    },
  });
  assert.strictEqual(resErrFrag.ok, false);
  assert.strictEqual(resErrFrag.flow, 'error');
  assert.strictEqual(clearedErr, 1);
  const locErrFrag = new URL(`https://app.example.com${resErrFrag.destination}`);
  assert.strictEqual(locErrFrag.pathname, '/login');
  assert.strictEqual(locErrFrag.searchParams.get('error'), 'auth_callback_failed');
  assert.strictEqual(locErrFrag.searchParams.get('error_message'), CALLBACK_EXPIRED_MESSAGE);

  // هـ) ترتيب الأولوية: code > token_hash > fragment
  const prec1 = createMockCallbackClient();
  const r1 = await processAuthCallback({
    supabase: prec1.client,
    search: '?code=c1&token_hash=t1&type=recovery',
    hash: '#access_token=a1&refresh_token=r1&type=invite',
  });
  assert.strictEqual(r1.flow, 'code');
  assert.strictEqual(prec1.calls.verifyOtp.length, 0);
  assert.strictEqual(prec1.calls.setSession.length, 0);

  const prec2 = createMockCallbackClient();
  const r2 = await processAuthCallback({
    supabase: prec2.client,
    search: '?token_hash=t1&type=recovery',
    hash: '#access_token=a1&refresh_token=r1&type=signup',
  });
  assert.strictEqual(r2.flow, 'token_hash');
  assert.strictEqual(prec2.calls.setSession.length, 0);

  // و) غياب جميع الأشكال الثلاثة -> /login?error=auth_callback_failed&error_message=...
  const empty = createMockCallbackClient();
  const resEmpty = await processAuthCallback({
    supabase: empty.client,
    search: '',
    hash: '',
  });
  assert.strictEqual(resEmpty.ok, false);
  assert.strictEqual(resEmpty.flow, 'missing');
  const locEmpty = new URL(`https://app.example.com${resEmpty.destination}`);
  assert.strictEqual(locEmpty.pathname, '/login');
  assert.strictEqual(locEmpty.searchParams.get('error'), 'auth_callback_failed');
  assert.strictEqual(locEmpty.searchParams.get('error_message'), CALLBACK_MISSING_MESSAGE);
});

test('3b) التحقق من إعفاء /auth/callback في كل حراس التوجيه وإزالة route.ts واستخدام history.replaceState في page.tsx', () => {
  const root = path.resolve(__dirname, '..');
  assert.strictEqual(
    fs.existsSync(path.join(root, 'app/auth/callback/route.ts')),
    false,
    'يجب حذف route.ts عند التحويل إلى page.tsx'
  );

  const callbackPageSrc = fs.readFileSync(path.join(root, 'app/auth/callback/page.tsx'), 'utf8');
  assert.ok(callbackPageSrc.includes('history.replaceState'), 'يجب مسح الـ fragment عبر history.replaceState');
  assert.ok(callbackPageSrc.includes('processAuthCallback'));

  const middlewareSrc = fs.readFileSync(path.join(root, 'middleware.ts'), 'utf8');
  const rbacSrc = fs.readFileSync(path.join(root, 'lib/rbac.ts'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(root, 'lib/store/shop-store.tsx'), 'utf8');
  const shellSrc = fs.readFileSync(path.join(root, 'components/layout/app-shell.tsx'), 'utf8');

  assert.ok(middlewareSrc.includes("'/auth/callback'"));
  assert.ok(rbacSrc.includes("'/auth/callback'"));
  assert.ok(storeSrc.includes("pathname === '/auth/callback'"));
  assert.ok(shellSrc.includes("pathname === '/auth/callback'"));
});

test('4) نموذج /reset-password يعرض «تعيين كلمة المرور الجديدة»، يستدعي updateUser، ولا يتحقق من التوكن داخل Server Component', async () => {
  // التأكد من عدم استدعاء verifyOtp داخل مكون السيرفر
  const resetPageSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/reset-password/page.tsx'),
    'utf8'
  );
  assert.ok(!resetPageSrc.includes('verifyOtp'), 'لا يجب التحقق من التوكن داخل Server Component');

  const harness = createReactHarness();
  const updateCalls = [];
  const mod = loadTsModule(
    'components/auth/reset-password-client.tsx',
    createAuthUiMocks(harness.ReactMock, {
      auth: {
        async updateUser(payload) {
          updateCalls.push(payload);
          return { data: { user: { id: 'u1' } }, error: null };
        },
      },
    })
  );

  let tree = harness.render(mod.ResetPasswordClient, { initialShopName: 'السطوحي' });
  assert.ok(getText(tree).includes('تعيين كلمة المرور الجديدة'));

  const inputs = findAll(tree, (el) => el.type === 'input' && el.props.type === 'password');
  assert.strictEqual(inputs.length, 2, 'يجب وجود حقلي كلمة المرور وتأكيدها');

  // اختبار عدم التطابق أولاً
  inputs[0].props.onChange({ target: { value: 'StrongPass1!' } });
  inputs[1].props.onChange({ target: { value: 'Mismatch1!' } });
  tree = harness.rerender();
  let form = findAll(tree, (el) => el.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  tree = harness.rerender();
  assert.ok(getText(tree).includes('كلمتا المرور غير متطابقتين.'));
  assert.strictEqual(updateCalls.length, 0);

  // إدخال كلمة مرور متطابقة وإرسال النموذج
  const inputs2 = findAll(tree, (el) => el.type === 'input' && el.props.type === 'password');
  inputs2[0].props.onChange({ target: { value: 'StrongPass1!' } });
  inputs2[1].props.onChange({ target: { value: 'StrongPass1!' } });
  tree = harness.rerender();
  form = findAll(tree, (el) => el.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  tree = harness.rerender();

  assert.deepStrictEqual(updateCalls, [{ password: 'StrongPass1!' }]);
  assert.ok(getText(tree).includes('تم تعيين كلمة المرور الجديدة بنجاح'));
});

test('5) شاشة الدخول تضم رابط «هل نسيت كلمة المرور؟» وصفحة /forgot-password ترسل للـ callback وتُظهر رسالة عربية واضحة عند رفض البريد', async () => {
  // أ) شاشة الدخول: رابط «هل نسيت كلمة المرور؟» إلى /forgot-password وقراءة error_message
  const loginHarness = createReactHarness();
  const loginMod = loadTsModule('components/auth/login-client.tsx', {
    ...createAuthUiMocks(loginHarness.ReactMock, { auth: {} }),
    'next/navigation': {
      useRouter: () => ({ replace: () => {} }),
      useSearchParams: () =>
        new URLSearchParams(
          'error=auth_callback_failed&error_message=' +
            encodeURIComponent('رابط التأكيد منتهي الصلاحية، يرجى طلب رابط جديد.')
        ),
    },
  });

  let loginTree = loginHarness.render(loginMod.LoginClient, { initialShopName: 'السطوحي' });
  loginTree = loginHarness.rerender();
  const forgotLink = findAll(
    loginTree,
    (el) => el.type === 'a' && el.props.href === '/forgot-password'
  ).find((el) => getText(el).trim() === 'هل نسيت كلمة المرور؟');
  assert.ok(forgotLink, 'يجب وجود رابط إلى /forgot-password في شاشة الدخول');
  assert.strictEqual(getText(forgotLink).trim(), 'هل نسيت كلمة المرور؟');
  const retryLink = findAll(
    loginTree,
    (el) => el.type === 'a' && el.props.href === '/forgot-password'
  ).find((el) => getText(el).trim() === 'طلب رابط جديد');
  assert.ok(retryLink, 'يجب وجود رابط «طلب رابط جديد» عند فشل رابط الدخول');
  assert.ok(
    getText(loginTree).includes('رابط التأكيد منتهي الصلاحية، يرجى طلب رابط جديد.'),
    'يجب عرض error_message القادمة من callback في شاشة الدخول'
  );

  // ب) صفحة /forgot-password: إرسال رابط الاستعادة + عرض رسالة واضحة عند رفض خادم البريد
  const prevWindow = global.window;
  global.window = { location: { origin: 'https://app.example.com' } };
  try {
    const forgotHarness = createReactHarness();
    const resetEmailCalls = [];
    let shouldReject = false;

    const forgotMod = loadTsModule(
      'components/auth/forgot-password-client.tsx',
      createAuthUiMocks(forgotHarness.ReactMock, {
        auth: {
          async resetPasswordForEmail(email, opts) {
            resetEmailCalls.push({ email, opts });
            if (shouldReject) {
              return { error: { message: 'SMTP error: recipient address refused' } };
            }
            return { error: null };
          },
        },
      })
    );

    let tree = forgotHarness.render(forgotMod.ForgotPasswordClient, { initialShopName: 'السطوحي' });
    const emailInput = findAll(tree, (el) => el.type === 'input' && el.props.type === 'email')[0];
    emailInput.props.onChange({ target: { value: 'khaledstohy20@gmail.com' } });
    tree = forgotHarness.rerender();

    // نجاح الإرسال
    let form = findAll(tree, (el) => el.type === 'form')[0];
    await form.props.onSubmit({ preventDefault() {} });
    tree = forgotHarness.rerender();
    assert.strictEqual(resetEmailCalls.length, 1);
    assert.strictEqual(resetEmailCalls[0].email, 'khaledstohy20@gmail.com');
    assert.strictEqual(
      resetEmailCalls[0].opts.redirectTo,
      'https://app.example.com/auth/callback?next=/reset-password'
    );
    assert.ok(getText(tree).includes('تم إرسال رابط تعيين كلمة المرور الجديدة'));

    // فشل البريد (رفض العنوان)
    shouldReject = true;
    form = findAll(tree, (el) => el.type === 'form')[0];
    await form.props.onSubmit({ preventDefault() {} });
    tree = forgotHarness.rerender();
    assert.ok(getText(tree).includes('تعذر إرسال رسالة الاستعادة إلى هذا البريد الإلكتروني'));
  } finally {
    if (prevWindow === undefined) delete global.window;
    else global.window = prevWindow;
  }
});
