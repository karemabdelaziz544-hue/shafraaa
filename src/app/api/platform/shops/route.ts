import { NextResponse } from 'next/server';
import { createAdminSupabaseClient, requirePlatformAdmin } from '@/lib/supabase/server';
import { getSiteOrigin } from '@/lib/site-url';
import { createShopWithOwner } from '@/lib/platform/create-shop';
import { localizeAuthAndValidationError } from '@/lib/error-messages';
import {
  computeStoreReadiness,
  resolvePlatformStoreState,
} from '@/lib/platform/store-readiness';
import { getBusinessTypeLabel, normalizeBusinessType } from '@/lib/business-types';

export const dynamic = 'force-dynamic';

export async function GET() {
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

  try {
    const shopsQuery = async () => {
      const primary = await adminSb
        .from('shops')
        .select('id, name, owner_name, phone, currency, timezone, business_type, created_at')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (primary.error && primary.error.code === '42703') {
        return adminSb
          .from('shops')
          .select('id, name, owner_name, phone, currency, timezone, created_at')
          .is('deleted_at', null)
          .order('created_at', { ascending: false });
      }
      return primary;
    };

    const [shopsRes, settingsRes, profilesRes, govsRes] = await Promise.all([
      shopsQuery(),
      adminSb.from('store_settings').select('shop_id, is_open'),
      adminSb.from('profiles').select('id, shop_id, email, full_name, role, is_active'),
      adminSb
        .from('delivery_governorates')
        .select('shop_id, is_active, is_fee_configured'),
    ]);

    if (shopsRes.error) {
      return NextResponse.json(
        { ok: false, error: localizeAuthAndValidationError(shopsRes.error.message, 'تعذر تحميل الداشبوردات') },
        { status: 500 }
      );
    }

    const openMap = new Map<string, boolean>();
    for (const s of settingsRes.data || []) {
      openMap.set(s.shop_id, Boolean(s.is_open));
    }

    const usersByShop = new Map<string, any[]>();
    for (const p of profilesRes.data || []) {
      const list = usersByShop.get(p.shop_id) || [];
      list.push(p);
      usersByShop.set(p.shop_id, list);
    }

    const govsByShop = new Map<string, any[]>();
    for (const g of govsRes.data || []) {
      const list = govsByShop.get(g.shop_id) || [];
      list.push(g);
      govsByShop.set(g.shop_id, list);
    }

    const shops = (shopsRes.data || []).map((shop: any) => {
      const shopUsers = usersByShop.get(shop.id) || [];
      const ownerProfile =
        shopUsers.find((u) => (u.role === 'admin' || u.role === 'owner') && u.is_active) ||
        shopUsers.find((u) => u.role === 'admin' || u.role === 'owner') ||
        null;
      const isOpen = Boolean(openMap.get(shop.id) ?? false);
      const readiness = computeStoreReadiness(govsByShop.get(shop.id) || []);
      const storeState = resolvePlatformStoreState(isOpen, readiness.isReady);

      return {
        id: shop.id,
        name: shop.name,
        ownerName: shop.owner_name || ownerProfile?.full_name || '—',
        ownerEmail: ownerProfile?.email || '—',
        phone: shop.phone || null,
        currency: shop.currency || 'EGP',
        timezone: shop.timezone || 'Africa/Cairo',
        businessType: normalizeBusinessType(shop.business_type),
        createdAt: shop.created_at,
        isOpen,
        storeReady: readiness.isReady,
        storeState,
        activeGovernoratesCount: readiness.activeCount,
        unconfiguredGovernoratesCount: readiness.unconfiguredCount,
        userCount: shopUsers.length,
      };
    });

    return NextResponse.json({ ok: true, shops });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: localizeAuthAndValidationError(err?.message, 'حدث خطأ أثناء جلب قائمة الداشبوردات') },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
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

  const body = await request.json().catch(() => ({}));
  const siteOrigin = getSiteOrigin(request);

  const requestedBusinessType = normalizeBusinessType(body.businessType);

  const result = await createShopWithOwner(adminSb, {
    shopName: typeof body.shopName === 'string' ? body.shopName : '',
    ownerName: typeof body.ownerName === 'string' ? body.ownerName : '',
    ownerEmail: typeof body.ownerEmail === 'string' ? body.ownerEmail : '',
    ownerPhone: typeof body.ownerPhone === 'string' ? body.ownerPhone : null,
    businessType: requestedBusinessType,
    siteOrigin,
    actorUserId: auth.ctx.userId,
  });

  if (!result.ok) {
    return NextResponse.json(result, { status: result.status });
  }

  await adminSb.from('audit_logs').insert({
    shop_id: result.shopId,
    table_name: 'shops',
    record_id: result.shopId,
    action: 'PLATFORM_CREATE_SHOP',
    changed_by: auth.ctx.userId,
    actor_name: auth.ctx.fullName,
    actor_role: 'platform_admin',
    new_data: {
      shop_name: result.shopName,
      business_type: result.businessType,
      owner_name: result.ownerName,
      owner_email: result.ownerEmail,
      details: `إنشاء داشبورد جديد من شاشة المنصة: ${result.shopName} (النوع: ${getBusinessTypeLabel(result.businessType)}، المالك: ${result.ownerName})`,
    },
  });

  return NextResponse.json(result, { status: 201 });
}
