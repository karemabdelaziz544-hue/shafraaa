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

test('1) صلاحية preparations.manage موجودة في ALL_PERMISSIONS ومجموعة المنتجات والباركود وغير ممنوحة افتراضياً للكاشير أو المحاسب', () => {
  const rbac = loadTsModule('lib/rbac.ts');

  assert.ok(rbac.ALL_PERMISSIONS.includes('preparations.manage'));
  const def = rbac.PERMISSION_DEFINITIONS.find((d) => d.key === 'preparations.manage');
  assert.ok(def, 'يجب وجود تعريف لصلاحية preparations.manage');
  assert.strictEqual(def.group, 'المنتجات والباركود');
  assert.strictEqual(def.label, 'إدارة التجهيزات');
  assert.strictEqual(rbac.getRequiredPermissionForRoute('/preparations'), 'preparations.manage');

  assert.ok(rbac.DEFAULT_ROLE_PERMISSIONS.admin.includes('preparations.manage'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.cashier.includes('preparations.manage'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.accountant.includes('preparations.manage'));
});

test('2) ملف الميجريشن 0024 ينشئ الجدولين والفهارس الفريدة وRLS وrole_permissions ولا يذكر sales_invoice_items', () => {
  const sql = readRepo('supabase/migrations/20261229_000024_product_preparations.sql');

  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.preparations'));
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.product_preparations'));
  assert.ok(sql.includes('ux_preparations_shop_name'));
  assert.ok(sql.includes('ux_product_preparations_product_prep'));
  assert.ok(sql.includes('idx_product_preparations_shop_prep'));
  assert.ok(sql.includes('enforce_product_preparation_shop'));
  assert.ok(sql.includes("has_permission('preparations.manage')"));
  assert.ok(sql.includes('INSERT INTO public.role_permissions'));
  assert.ok(sql.includes("'preparations.manage'"));
  assert.ok(!sql.includes('sales_invoice_items'), 'لا يجب المساس بـ sales_invoice_items في الميجريشن 0024');
});

test('3) shop-sync يقيد تحميل التجهيزات بـ features.preparations ويتجاهل 42P01، وshop-store يحمي الكتابة بالميزة والصلاحية', () => {
  const syncSrc = readRepo('src/lib/supabase/shop-sync.ts');
  assert.ok(syncSrc.includes('getBusinessFeatures(businessType)'));
  assert.ok(syncSrc.includes('businessFeatures.preparations'));
  assert.ok(syncSrc.includes('42P01'));
  assert.ok(syncSrc.includes('42703'));
  assert.ok(syncSrc.includes("from('preparations')"));
  assert.ok(syncSrc.includes("from('product_preparations')"));
  assert.ok(syncSrc.includes('preparationIds:'));

  const storeSrc = readRepo('src/lib/store/shop-store.tsx');
  assert.ok(storeSrc.includes('denyIfPreparationsDisabled'));
  assert.ok(storeSrc.includes('التجهيزات غير مفعّلة لنوع نشاط هذا المحل'));
  assert.ok(storeSrc.includes("denyIfUnauthorized('preparations.manage')"));
  assert.ok(storeSrc.includes('create_product_with_opening_stock_v2'));
  assert.ok(storeSrc.includes('rpcData?.product_id'));
  assert.ok(storeSrc.includes('getProductPreparations'));
  assert.ok(storeSrc.includes('setProductPreparations'));
});

test('4) عنصر القائمة يحمل permission وfeature، وصفحة المنتجات تقيد قسم التجهيزات خلف features.preparations', () => {
  const sidebarSrc = readRepo('src/components/layout/desktop-sidebar.tsx');
  assert.ok(sidebarSrc.includes("href: '/preparations'"));
  assert.ok(sidebarSrc.includes("permission: 'preparations.manage'"));
  assert.ok(sidebarSrc.includes("feature: 'preparations'"));
  assert.ok(sidebarSrc.includes('(!item.feature || features[item.feature])'));

  const mobileSrc = readRepo('src/components/layout/mobile-bottom-nav.tsx');
  assert.ok(mobileSrc.includes('(!item.feature || features[item.feature])'));

  const productsSrc = readRepo('src/app/products/page.tsx');
  assert.ok(productsSrc.includes('features?.preparations && canManagePreparations && activePreparations.length > 0'));
  assert.ok(productsSrc.includes('التجهيزات المتاحة لهذا الصنف'));
  assert.ok(productsSrc.includes('تحديد الكل'));
  assert.ok(productsSrc.includes('إلغاء الكل'));
  assert.ok(productsSrc.includes('preparationIds: selectedPreparationIds'));

  const prepPageSrc = readRepo('src/app/preparations/page.tsx');
  assert.ok(prepPageSrc.includes('ميزة التجهيزات غير مفعّلة لنوع نشاط هذا المحل'));
  assert.ok(prepPageSrc.includes('href="/settings"'));
  assert.ok(prepPageSrc.includes('مشوي، سنجاري، زيت وليمون'));
});
