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

function loadCallbackRoute(verifyOtpHandler, exchangeCodeHandler) {
  const cookieJar = new Map();
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const prevAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';

  class MockNextResponse {
    constructor(status, headers) {
      this.status = status;
      this.headers = headers;
      const setMap = new Map();
      this.cookies = {
        set(name, value, options) {
          setMap.set(name, { value, options });
        },
        get(name) {
          return setMap.get(name);
        },
        getAll() {
          return [...setMap.entries()].map(([name, v]) => ({ name, ...v }));
        },
      };
    }

    static redirect(url) {
      return new MockNextResponse(307, {
        location: url instanceof URL ? url.toString() : String(url),
      });
    }
  }

  const routeMod = loadTsModule('app/auth/callback/route.ts', {
    'next/server': { NextResponse: MockNextResponse },
    'next/headers': {
      cookies: () => ({
        getAll: () => [...cookieJar.entries()].map(([name, value]) => ({ name, value })),
        set: (name, value) => cookieJar.set(name, value),
      }),
    },
    '@supabase/ssr': {
      createServerClient: (_url, _key, options) => ({
        auth: {
          async verifyOtp(params) {
            return verifyOtpHandler(params, options.cookies);
          },
          async exchangeCodeForSession(code) {
            if (exchangeCodeHandler) return exchangeCodeHandler(code, options.cookies);
            return { data: { user: null }, error: { message: 'unused' } };
          },
          async signOut() {
            return { error: null };
          },
        },
        from() {
          return {
            select() {
              return {
                eq() {
                  return {
                    async maybeSingle() {
                      return { data: { id: 'u1', is_active: true }, error: null };
                    },
                  };
                },
              };
            },
          };
        },
      }),
    },
  });

  return {
    GET: routeMod.GET,
    restoreEnv() {
      if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
      if (prevAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = prevAnon;
    },
  };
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

test('1) مسار /auth/callback يتحقق من token_hash الصالح للاستعادة، يكتب الكوكيز، ويعيد التوجيه إلى /reset-password', async () => {
  const calls = [];
  const { GET, restoreEnv } = loadCallbackRoute(async (params, cookieAdapter) => {
    calls.push(params);
    cookieAdapter.setAll([
      { name: 'sb-access-token', value: 'recovery-jwt', options: { path: '/', httpOnly: true } },
    ]);
    return { data: { user: { id: 'user-1' } }, error: null };
  });

  try {
    const res = await GET({
      url: 'https://app.example.com/auth/callback?token_hash=valid-hash-123&type=recovery&next=%2Freset-password',
    });
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0], { type: 'recovery', token_hash: 'valid-hash-123' });
    assert.strictEqual(res.headers.location, 'https://app.example.com/reset-password');
    assert.strictEqual(res.cookies.get('sb-access-token')?.value, 'recovery-jwt');
  } finally {
    restoreEnv();
  }
});

test('2) مسار /auth/callback عند انتهاء صلاحية الرابط أو عدم صلاحيته/إعادة استخدامه يوجّه إلى /login بالرسالة العربية الصحيحة', async () => {
  // أ) منتهي الصلاحية
  const expiredHarness = loadCallbackRoute(async () => ({
    data: { user: null },
    error: { message: 'Email link is invalid or has expired' },
  }));
  try {
    const resExpired = await expiredHarness.GET({
      url: 'https://app.example.com/auth/callback?token_hash=old-hash&type=recovery&next=%2Freset-password',
    });
    const loc = new URL(resExpired.headers.location);
    assert.strictEqual(loc.pathname, '/login');
    assert.strictEqual(
      loc.searchParams.get('error_message'),
      'رابط التأكيد منتهي الصلاحية، يرجى طلب رابط جديد.'
    );
  } finally {
    expiredHarness.restoreEnv();
  }

  // ب) غير صالح أو مستخدم مسبقاً
  const invalidHarness = loadCallbackRoute(async () => ({
    data: { user: null },
    error: { message: 'Token has already been used or is invalid' },
  }));
  try {
    const resInvalid = await invalidHarness.GET({
      url: 'https://app.example.com/auth/callback?token_hash=used-hash&type=recovery',
    });
    const loc = new URL(resInvalid.headers.location);
    assert.strictEqual(loc.pathname, '/login');
    assert.strictEqual(
      loc.searchParams.get('error_message'),
      'رابط التأكيد غير صالح أو تم استخدامه مسبقًا.'
    );
  } finally {
    invalidHarness.restoreEnv();
  }
});

test('3) مسار /auth/callback بدون code أو token_hash يحتفظ بالتوجيه القديم إلى ?error=auth_callback_failed', async () => {
  const { GET, restoreEnv } = loadCallbackRoute(async () => {
    throw new Error('verifyOtp should not be called');
  });

  try {
    const res = await GET({ url: 'https://app.example.com/auth/callback' });
    assert.strictEqual(res.headers.location, 'https://app.example.com/login?error=auth_callback_failed');
  } finally {
    restoreEnv();
  }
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
        new URLSearchParams('error_message=' + encodeURIComponent('رابط التأكيد منتهي الصلاحية، يرجى طلب رابط جديد.')),
    },
  });

  let loginTree = loginHarness.render(loginMod.LoginClient, { initialShopName: 'السطوحي' });
  loginTree = loginHarness.rerender();
  const forgotLink = findAll(
    loginTree,
    (el) => el.type === 'a' && el.props.href === '/forgot-password'
  )[0];
  assert.ok(forgotLink, 'يجب وجود رابط إلى /forgot-password في شاشة الدخول');
  assert.strictEqual(getText(forgotLink).trim(), 'هل نسيت كلمة المرور؟');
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
