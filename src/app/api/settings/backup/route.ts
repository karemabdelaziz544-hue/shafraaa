import { NextResponse } from 'next/server';
import { requireServerAuth } from '@/lib/supabase/server';

const SHOP_BACKUP_TABLES = [
  'profiles',
  'roles',
  'role_permissions',
  'user_permission_overrides',
  'user_invitations',
  'categories',
  'expense_categories',
  'recurring_expense_templates',
  'recurring_expense_postings',
  'store_settings',
  'delivery_governorates',
  'store_product_settings',
  'products',
  'stock_movements',
  'price_history',
  'customers',
  'customer_transactions',
  'suppliers',
  'supplier_payments',
  'supplier_transactions',
  'purchase_invoices',
  'purchase_invoice_items',
  'sales_invoices',
  'sales_invoice_items',
  'sales_returns',
  'sales_return_items',
  'online_orders',
  'online_order_items',
  'shipping_settlements',
  'damaged_items',
  'physical_inventory_counts',
  'physical_inventory_items',
  'expenses',
  'shop_owners',
  'owner_withdrawals',
  'employees',
  'employee_transactions',
  'monthly_salary_runs',
  'monthly_salary_run_items',
  'drawer_sessions',
  'daily_closes',
  'monthly_closes',
  'closing_adjustments',
  'audit_logs',
] as const;

export async function GET() {
  const auth = await requireServerAuth('settings.manage');
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const { supabase, shopId, userId, fullName, role } = auth.ctx;
  if (role !== 'admin') {
    return NextResponse.json(
      { ok: false, error: 'تنزيل النسخة الاحتياطية الكاملة متاح لمدير النظام (Admin) فقط.' },
      { status: 403 }
    );
  }

  const shopRes = await supabase.from('shops').select('*').eq('id', shopId).maybeSingle();
  if (shopRes.error) {
    return NextResponse.json({ ok: false, error: shopRes.error.message }, { status: 500 });
  }

  const results = await Promise.all(
    SHOP_BACKUP_TABLES.map(async (table) => {
      const res = await supabase.from(table).select('*').eq('shop_id', shopId);
      return { table, data: res.error ? [] : res.data || [], error: res.error?.message || null };
    })
  );

  const tables: Record<string, any[]> = {};
  const warnings: Record<string, string> = {};
  for (const r of results) {
    tables[r.table] = r.data;
    if (r.error) warnings[r.table] = r.error;
  }

  // توثيق تنزيل النسخة الاحتياطية في سجل التدقيق
  await supabase.from('audit_logs').insert({
    shop_id: shopId,
    table_name: 'shops',
    record_id: shopId,
    action: 'BACKUP_EXPORT',
    changed_by: userId,
    actor_name: fullName,
    actor_role: role,
    new_data: {
      tablesCount: SHOP_BACKUP_TABLES.length + 1,
      details: `تنزيل نسخة احتياطية كاملة (JSON) تشمل ${SHOP_BACKUP_TABLES.length + 1} جدولاً بما في ذلك المستخدمون والصلاحيات وإعدادات المتجر والطلبات والمرتبات`,
    },
  });

  const payload = {
    version: '2.0-complete',
    exportDate: new Date().toISOString(),
    shopId,
    shop: shopRes.data || null,
    includedTables: ['shops', ...SHOP_BACKUP_TABLES],
    tablesCount: SHOP_BACKUP_TABLES.length + 1,
    tables,
    ...(Object.keys(warnings).length > 0 ? { warnings } : {}),
  };

  return NextResponse.json(payload);
}
