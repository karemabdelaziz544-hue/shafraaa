import { NextResponse } from 'next/server';
import { requireServerAuth } from '@/lib/supabase/server';
import {
  getBusinessTypeLabel,
  isValidBusinessType,
  normalizeBusinessType,
  type BusinessType,
} from '@/lib/business-types';
import { isMissingLogoColumnError } from '@/lib/shop-logo';

export async function PATCH(request: Request) {
  const auth = await requireServerAuth('settings.manage');
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  }

  const { supabase, shopId, userId, fullName, role } = auth.ctx;

  const body = await request.json().catch(() => ({}));
  const hasShopName = Object.prototype.hasOwnProperty.call(body, 'shopName') && body.shopName !== undefined;
  const hasBusinessType =
    Object.prototype.hasOwnProperty.call(body, 'businessType') && body.businessType !== undefined;
  const hasAddress = Object.prototype.hasOwnProperty.call(body, 'address') && body.address !== undefined;
  const hasLogoUrl = Object.prototype.hasOwnProperty.call(body, 'logoUrl') && body.logoUrl !== undefined;

  if ((hasShopName || hasBusinessType || hasAddress) && role !== 'admin') {
    return NextResponse.json(
      { ok: false, error: 'تعديل إعدادات المحل متاح لمدير النظام (Admin) فقط.' },
      { status: 403 }
    );
  }

  if (!hasShopName && !hasBusinessType && !hasAddress && !hasLogoUrl) {
    return NextResponse.json(
      { ok: false, error: 'يرجى إرسال اسم المحل أو العنوان أو نوع النشاط أو اللوجو للتحديث.' },
      { status: 400 }
    );
  }

  const dbUpdates: Record<string, any> = { updated_at: new Date().toISOString() };
  const auditNewData: Record<string, any> = {};
  const detailParts: string[] = [];
  let savedName: string | undefined;
  let savedBusinessType: BusinessType | undefined;
  let savedAddress: string | undefined;
  let savedLogoUrl: string | null | undefined;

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

  if (hasAddress) {
    if (body.address !== null && typeof body.address !== 'string') {
      return NextResponse.json(
        { ok: false, error: 'عنوان المحل يجب أن يكون نصاً.' },
        { status: 400 }
      );
    }
    const rawAddress = typeof body.address === 'string' ? body.address.trim() : '';
    if (rawAddress.length > 200) {
      return NextResponse.json(
        { ok: false, error: 'يجب ألا يتجاوز عنوان المحل 200 حرف.' },
        { status: 400 }
      );
    }
    dbUpdates.address = rawAddress;
    auditNewData.address = rawAddress;
    detailParts.push(
      rawAddress ? `تعديل عنوان المحل إلى: ${rawAddress}` : 'مسح عنوان المحل'
    );
    savedAddress = rawAddress;
  }

  if (hasLogoUrl) {
    if (body.logoUrl === null || body.logoUrl === '') {
      savedLogoUrl = null;
    } else if (typeof body.logoUrl === 'string') {
      const trimmedLogo = body.logoUrl.trim();
      if (!trimmedLogo) {
        savedLogoUrl = null;
      } else if (
        trimmedLogo.length > 1000 ||
        !/^https?:\/\//i.test(trimmedLogo) ||
        trimmedLogo.includes('<') ||
        trimmedLogo.includes('>')
      ) {
        return NextResponse.json(
          { ok: false, error: 'رابط لوجو المحل غير صالح.' },
          { status: 400 }
        );
      } else {
        savedLogoUrl = trimmedLogo;
      }
    } else {
      return NextResponse.json(
        { ok: false, error: 'رابط لوجو المحل غير صالح.' },
        { status: 400 }
      );
    }
    dbUpdates.logo_url = savedLogoUrl;
    auditNewData.logoUrl = savedLogoUrl;
    detailParts.push(savedLogoUrl ? 'تحديث لوجو المحل' : 'إزالة لوجو المحل');
  }

  const { error } = await supabase
    .from('shops')
    .update(dbUpdates)
    .eq('id', shopId);

  if (error) {
    if (hasLogoUrl && isMissingLogoColumnError(error)) {
      return NextResponse.json(
        {
          ok: false,
          error: 'عمود لوجو المحل غير مفعّل بعد في قاعدة البيانات (يرجى تطبيق التحديث 0035 أولاً).',
        },
        { status: 400 }
      );
    }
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
    ...(savedAddress !== undefined ? { address: savedAddress } : {}),
    ...(savedLogoUrl !== undefined ? { logoUrl: savedLogoUrl } : {}),
  });
}
