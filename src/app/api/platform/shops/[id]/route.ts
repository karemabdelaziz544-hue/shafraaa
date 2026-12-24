import { NextResponse } from 'next/server';
import { createAdminSupabaseClient, requirePlatformAdmin } from '@/lib/supabase/server';
import { localizeAuthAndValidationError } from '@/lib/error-messages';
import {
  computeStoreReadiness,
  resolvePlatformStoreState,
} from '@/lib/platform/store-readiness';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  context: { params: { id: string } }
) {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const adminSb = createAdminSupabaseClient();
  if (!adminSb) {
    return NextResponse.json(
      { ok: false, error: 'مفتاح صلاحيات الخدمة (SUPABASE_SERVICE_ROLE_KEY) غير متوفر على الخادم.' },
      { status: 503 }
    );
  }

  const shopId = context.params.id;
  try {
    const [shopRes, settingsRes, usersRes, productsRes, customersRes, salesRes, drawersRes, govsRes] =
      await Promise.all([
        adminSb
          .from('shops')
          .select('id, name, owner_name, phone, currency, timezone, created_at')
          .eq('id', shopId)
          .is('deleted_at', null)
          .maybeSingle(),
        adminSb.from('store_settings').select('is_open, closed_message').eq('shop_id', shopId).maybeSingle(),
        adminSb
          .from('profiles')
          .select('id, full_name, email, role, is_active, last_login_at, created_at')
          .eq('shop_id', shopId)
          .order('created_at', { ascending: true }),
        adminSb
          .from('products')
          .select('id, name, barcode, category_name, sale_price, current_stock, unit')
          .eq('shop_id', shopId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(50),
        adminSb
          .from('customers')
          .select('id', { count: 'exact', head: true })
          .eq('shop_id', shopId)
          .is('deleted_at', null),
        adminSb
          .from('sales_invoices')
          .select('id, invoice_number, customer_name, total_amount, paid_amount, payment_method, status, created_at')
          .eq('shop_id', shopId)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(20),
        adminSb
          .from('drawer_sessions')
          .select('id, session_number, status, opening_cash, expected_cash, opened_at')
          .eq('shop_id', shopId)
          .order('opened_at', { ascending: false })
          .limit(1),
        adminSb
          .from('delivery_governorates')
          .select('is_active, is_fee_configured')
          .eq('shop_id', shopId),
      ]);

    if (shopRes.error) {
      return NextResponse.json(
        { ok: false, error: localizeAuthAndValidationError(shopRes.error.message, 'تعذر قراءة بيانات الداشبورد') },
        { status: 500 }
      );
    }

    if (!shopRes.data) {
      return NextResponse.json({ ok: false, error: 'الداشبورد غير موجود.' }, { status: 404 });
    }

    const sales = salesRes.data || [];
    const totalRevenue = sales
      .filter((s: any) => s.status !== 'cancelled')
      .reduce((sum: number, s: any) => sum + Number(s.total_amount || 0), 0);

    const isOpen = Boolean(settingsRes.data?.is_open ?? false);
    const readiness = computeStoreReadiness(govsRes.data || []);
    const storeState = resolvePlatformStoreState(isOpen, readiness.isReady);

    return NextResponse.json({
      ok: true,
      shop: {
        ...shopRes.data,
        isOpen,
        storeReady: readiness.isReady,
        storeState,
        activeGovernoratesCount: readiness.activeCount,
        unconfiguredGovernoratesCount: readiness.unconfiguredCount,
        closedMessage: settingsRes.data?.closed_message || '',
      },
      summary: {
        productsCount: (productsRes.data || []).length,
        customersCount: customersRes.count || 0,
        salesCount: sales.length,
        recentRevenue: Number(totalRevenue.toFixed(2)),
        usersCount: (usersRes.data || []).length,
        latestDrawer: (drawersRes.data || [])[0] || null,
      },
      users: usersRes.data || [],
      products: productsRes.data || [],
      sales,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: localizeAuthAndValidationError(err?.message, 'حدث خطأ أثناء تحميل الداشبورد') },
      { status: 500 }
    );
  }
}
