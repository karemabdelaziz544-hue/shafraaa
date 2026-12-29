import { NextResponse } from 'next/server';
import { requireServerAuth } from '@/lib/supabase/server';
import {
  getBusinessTypeLabel,
  isValidBusinessType,
  normalizeBusinessType,
  type BusinessType,
} from '@/lib/business-types';

export async function PATCH(request: Request) {
  const auth = await requireServerAuth('settings.manage');
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const { supabase, shopId, userId, fullName, role } = auth.ctx;

  if (role !== 'admin') {
    return NextResponse.json(
      { ok: false, error: 'تعديل إعدادات المحل متاح لمدير النظام (Admin) فقط.' },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => ({}));
  const hasShopName = Object.prototype.hasOwnProperty.call(body, 'shopName') && body.shopName !== undefined;
  const hasBusinessType =
    Object.prototype.hasOwnProperty.call(body, 'businessType') && body.businessType !== undefined;

  if (!hasShopName && !hasBusinessType) {
    return NextResponse.json(
      { ok: false, error: 'يرجى إرسال اسم المحل أو نوع النشاط للتحديث.' },
      { status: 400 }
    );
  }

  const dbUpdates: Record<string, any> = { updated_at: new Date().toISOString() };
  const auditNewData: Record<string, any> = {};
  const detailParts: string[] = [];
  let savedName: string | undefined;
  let savedBusinessType: BusinessType | undefined;

  if (hasShopName) {
    const rawName = typeof body.shopName === 'string' ? body.shopName.trim() : '';
    if (rawName.length < 2 || rawName.length > 80) {
      return NextResponse.json(
        { ok: false, error: 'يجب أن يكون اسم المحل بين حرفين و 80 حرفاً.' },
        { status: 400 }
      );
    }
    dbUpdates.name = rawName;
    auditNewData.shopName = rawName;
    detailParts.push(`تعديل اسم المحل إلى: ${rawName}`);
    savedName = rawName;
  }

  if (hasBusinessType) {
    if (!isValidBusinessType(body.businessType)) {
      return NextResponse.json(
        { ok: false, error: 'نوع النشاط غير صالح. القيم المسموحة: عام، مطعم، ملابس، بقالة.' },
        { status: 400 }
      );
    }
    const normalized = normalizeBusinessType(body.businessType);
    dbUpdates.business_type = normalized;
    auditNewData.businessType = normalized;
    detailParts.push(`تعديل نوع النشاط إلى: ${getBusinessTypeLabel(normalized)}`);
    savedBusinessType = normalized;
  }

  const { error } = await supabase
    .from('shops')
    .update(dbUpdates)
    .eq('id', shopId);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
  }

  await supabase.from('audit_logs').insert({
    shop_id: shopId,
    table_name: 'shops',
    record_id: shopId,
    action: 'SETTINGS_UPDATE',
    changed_by: userId,
    actor_name: fullName,
    actor_role: role,
    new_data: {
      ...auditNewData,
      details: detailParts.join(' • '),
    },
  });

  return NextResponse.json({
    ok: true,
    ...(savedName !== undefined ? { shopName: savedName } : {}),
    ...(savedBusinessType !== undefined ? { businessType: savedBusinessType } : {}),
  });
}
