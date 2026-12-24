import { NextResponse } from 'next/server';
import { createAdminSupabaseClient, requirePlatformAdmin } from '@/lib/supabase/server';
import { localizeAuthAndValidationError } from '@/lib/error-messages';

export async function PATCH(
  request: Request,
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
  const body = await request.json().catch(() => ({}));
  if (typeof body.isOpen !== 'boolean') {
    return NextResponse.json(
      { ok: false, error: 'يرجى تحديد الحالة المطلوبة (مفتوح أو مقفول).' },
      { status: 400 }
    );
  }

  const { data: shop } = await adminSb
    .from('shops')
    .select('id, name')
    .eq('id', shopId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!shop) {
    return NextResponse.json({ ok: false, error: 'الداشبورد غير موجود.' }, { status: 404 });
  }

  const { error } = await adminSb
    .from('store_settings')
    .upsert(
      {
        shop_id: shopId,
        is_open: body.isOpen,
        updated_by: auth.ctx.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'shop_id' }
    );

  if (error) {
    return NextResponse.json(
      { ok: false, error: localizeAuthAndValidationError(error.message, 'تعذر تحديث حالة الداشبورد') },
      { status: 500 }
    );
  }

  await adminSb.from('audit_logs').insert({
    shop_id: shopId,
    table_name: 'store_settings',
    record_id: shopId,
    action: body.isOpen ? 'PLATFORM_SHOP_ENABLE' : 'PLATFORM_SHOP_DISABLE',
    changed_by: auth.ctx.userId,
    actor_name: auth.ctx.fullName,
    actor_role: 'platform_admin',
    new_data: {
      is_open: body.isOpen,
      details: body.isOpen
        ? `تفعيل الداشبورد "${shop.name}" من لوحة المنصة`
        : `إيقاف الداشبورد "${shop.name}" من لوحة المنصة`,
    },
  });

  return NextResponse.json({
    ok: true,
    shopId,
    isOpen: body.isOpen,
    message: body.isOpen
      ? `تم تفعيل الداشبورد "${shop.name}" بنجاح.`
      : `تم إيقاف الداشبورد "${shop.name}" بنجاح.`,
  });
}
