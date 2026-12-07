const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

test('حذف المستخدم يفك ارتباط السجلات التاريخية بـ ON DELETE SET NULL دون حذفها ويعرض أخطاء عربية واضحة داخل نافذة التأكيد', () => {
  const mig17 = fs.readFileSync(
    path.resolve(__dirname, '../../supabase/migrations/20261207_000017_user_delete_detach_history.sql'),
    'utf8'
  );
  const routeSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/api/admin/users/[id]/route.ts'),
    'utf8'
  );
  const usersPageSrc = fs.readFileSync(
    path.resolve(__dirname, '../app/users/page.tsx'),
    'utf8'
  );

  // Migration 17: تحويل كل مفاتيح المراجع التاريخية إلى ON DELETE SET NULL مع الإبقاء على profiles و overrides كـ CASCADE
  assert.ok(mig17.includes('ON DELETE SET NULL'));
  assert.ok(mig17.includes("NOT (t.relname = 'profiles' AND a.attname = 'id')"));
  assert.ok(mig17.includes("NOT (t.relname = 'user_permission_overrides' AND a.attname = 'user_id')"));
  // السماح لتريجرات الإقفال وفحص الفواتير والمسحوبات بتمرير فك ارتباط created_by / status_updated_by
  assert.ok(mig17.includes("(to_jsonb(NEW) - 'created_by') = (to_jsonb(OLD) - 'created_by')"));
  assert.ok(mig17.includes("(to_jsonb(NEW) - 'status_updated_by') = (to_jsonb(OLD) - 'status_updated_by')"));

  // API route: حفظ actor_name قبل الحذف + ترجمة خطأ الحذف برسالة عربية واضحة + توثيق USER_DELETE
  assert.ok(routeSrc.includes(".from('audit_logs')\n      .update({ actor_name: preservedName"));
  assert.ok(routeSrc.includes('database error deleting user'));
  assert.ok(routeSrc.includes('إيقاف الحساب مؤقتاً'));
  assert.ok(routeSrc.includes("action: 'USER_DELETE'"));

  // UI dialog: عرض deleteError داخل مودال الحذف بدلاً من الصمت التام
  assert.ok(usersPageSrc.includes('const [deleteError, setDeleteError]'));
  assert.ok(usersPageSrc.includes('role="alert"'));
  assert.ok(usersPageSrc.includes('{deleteError}'));
});
