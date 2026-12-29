const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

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

const cats = [
  { id: 'r1', name: 'قطع غيار', parentId: null, sortOrder: 10 },
  { id: 'r2', name: 'إكسسوارات', parentId: null, sortOrder: 20 },
  { id: 'c1', name: 'مفاتيح', parentId: 'r1', sortOrder: 20 },
  { id: 'c2', name: 'كوالين', parentId: 'r1', sortOrder: 10 },
  { id: 'g1', name: 'ليزر', parentId: 'c1', sortOrder: 10 },
  { id: 'g2', name: 'عادي', parentId: 'c1', sortOrder: 20 },
];

const prods = [
  { id: 'p1', name: 'صنف 1', categoryId: 'r1' },
  { id: 'p2', name: 'صنف 2', categoryId: 'c1' },
  { id: 'p3', name: 'صنف 3', categoryId: 'g1' },
  { id: 'p4', name: 'صنف 4', categoryId: 'r2' },
];

test('1) بيانات عرض الشجرة تحترم ترتيب الأب/الأبناء وتحسب الأعداد المباشرة والفرعية', () => {
  const lib = loadTsModule('lib/categories-tree.ts');
  const tree = lib.buildCategoryTree(cats, prods);

  assert.strictEqual(tree[0].name, 'قطع غيار');
  assert.strictEqual(tree[0].ownProductCount, 1);
  assert.strictEqual(tree[0].descendantProductCount, 2);
  assert.strictEqual(tree[0].children[0].name, 'كوالين', 'sortOrder 10 قبل 20');
  assert.strictEqual(tree[0].children[1].name, 'مفاتيح');

  const flat = lib.flattenCategoryTree(tree);
  const laserOpt = flat.find((f) => f.id === 'g1');
  assert.ok(laserOpt);
  assert.strictEqual(laserOpt.depth, 2);
  assert.strictEqual(laserOpt.path, 'قطع غيار › مفاتيح › ليزر');
  assert.ok(laserOpt.indentedLabel.startsWith('— — '));
});

test('2) البحث داخل الشجرة (filterCategoryTree) يُبقي الأقسام الأب ظاهرة مع المطابقات الفرعية', () => {
  const lib = loadTsModule('lib/categories-tree.ts');
  const tree = lib.buildCategoryTree(cats, prods);

  const filtered = lib.filterCategoryTree(tree, 'ليزر');
  assert.strictEqual(filtered.length, 1);
  assert.strictEqual(filtered[0].id, 'r1', 'الأب قطع غيار ظاهر');
  assert.strictEqual(filtered[0].children.length, 1);
  assert.strictEqual(filtered[0].children[0].id, 'c1', 'الأب مفاتيح ظاهر');
  assert.strictEqual(filtered[0].children[0].children.length, 1);
  assert.strictEqual(filtered[0].children[0].children[0].id, 'g1', 'المطابقة ليزر ظاهرة');
});

test('3) تصفية الأصناف بالقسم تشمل الأقسام الفرعية عبر getCategorySubtreeIds', () => {
  const lib = loadTsModule('lib/categories-tree.ts');
  const subtree = new Set(lib.getCategorySubtreeIds(cats, 'r1'));
  const matching = prods.filter((p) => subtree.has(p.categoryId));

  assert.deepStrictEqual(
    matching.map((p) => p.id),
    ['p1', 'p2', 'p3']
  );

  // استبعاد الفرعي عند اختيار قسم بدون أحفاد
  const accSubtree = new Set(lib.getCategorySubtreeIds(cats, 'r2'));
  assert.deepStrictEqual(
    prods.filter((p) => accSubtree.has(p.categoryId)).map((p) => p.id),
    ['p4']
  );
});

test('4) صلاحيات categories.view/manage وربط /categories في RBAC والسايدبار وإزالة الافتراضي إلكترونيات', () => {
  const rbac = loadTsModule('lib/rbac.ts');
  assert.ok(rbac.ALL_PERMISSIONS.includes('categories.view'));
  assert.ok(rbac.ALL_PERMISSIONS.includes('categories.manage'));
  assert.strictEqual(rbac.getRequiredPermissionForRoute('/categories'), 'categories.view');
  assert.ok(rbac.DEFAULT_ROLE_PERMISSIONS.admin.includes('categories.view'));
  assert.ok(rbac.DEFAULT_ROLE_PERMISSIONS.admin.includes('categories.manage'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.cashier.includes('categories.view'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.cashier.includes('categories.manage'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.accountant.includes('categories.view'));
  assert.ok(!rbac.DEFAULT_ROLE_PERMISSIONS.accountant.includes('categories.manage'));

  const sidebarSrc = fs.readFileSync(
    path.resolve(__dirname, '../components/layout/desktop-sidebar.tsx'),
    'utf8'
  );
  const productsIdx = sidebarSrc.indexOf("href: '/products'");
  const categoriesIdx = sidebarSrc.indexOf("href: '/categories'");
  assert.ok(productsIdx > 0 && categoriesIdx > productsIdx, '/categories مباشرة بعد /products');
  assert.ok(sidebarSrc.includes("label: 'الأقسام والأصناف'"));
  assert.ok(sidebarSrc.includes("permission: 'categories.view'"));

  const mobileNavSrc = fs.readFileSync(
    path.resolve(__dirname, '../components/layout/mobile-bottom-nav.tsx'),
    'utf8'
  );
  assert.ok(!mobileNavSrc.includes("'/categories'"), 'لا يجب تعديل mobile-bottom-nav.tsx');
});

test('5) نموذج المنتجات يمنع الحفظ بدون قسم، ويزيل الافتراضي إلكترونيات، ويعرض المسار الكامل، وصفحة الأقسام تتضمن رسائل الحذف والنقل', () => {
  const productsPageSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/products/page.tsx'),
    'utf8'
  );
  assert.ok(!productsPageSrc.includes("category: 'إلكترونيات'"));
  assert.ok(productsPageSrc.includes('CategoryPicker'));
  assert.ok(productsPageSrc.includes("if (!formData.categoryId.trim())"));
  assert.ok(productsPageSrc.includes('يجب اختيار قسم للصنف'));
  assert.ok(productsPageSrc.includes("searchParams.get('categoryId')"));
  assert.ok(productsPageSrc.includes('getCategorySubtreeIds(selectedCategory)'));
  assert.ok(productsPageSrc.includes('getCategoryPath(p.categoryId)'));

  const detailPageSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/products/[id]/page.tsx'),
    'utf8'
  );
  assert.ok((detailPageSrc.match(/getCategoryPath\(product\.categoryId\)/g) || []).length >= 2);

  const categoriesPageSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/categories/page.tsx'),
    'utf8'
  );
  assert.ok(categoriesPageSrc.includes('ابدأ بإضافة قسم رئيسي'));
  assert.ok(categoriesPageSrc.includes('شامل الأقسام الفرعية'));
  assert.ok(categoriesPageSrc.includes('إضافة صنف هنا'));
  assert.ok(categoriesPageSrc.includes('انقل الأصناف لقسم أعلى'));
  assert.ok(categoriesPageSrc.includes('/products?categoryId='));

  const storeSrc = fs.readFileSync(
    path.resolve(__dirname, '../lib/store/shop-store.tsx'),
    'utf8'
  );
  assert.ok(!storeSrc.includes("category: 'إلكترونيات'"));
});
