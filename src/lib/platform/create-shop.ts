import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  type RoleKey,
} from '@/lib/rbac';
import { DEFAULT_EXPENSE_CATEGORIES } from '@/lib/closing';
import { isDuplicateEmailError, localizeAuthAndValidationError } from '@/lib/error-messages';
import {
  DEFAULT_SHOP_ROLES,
  DUPLICATE_SHOP_OWNER_EMAIL_MSG,
  EGYPT_GOVERNORATES,
  PLATFORM_CREATE_SHOP_STEPS,
  type CreateShopStepKey,
  type CreateShopStepState,
} from '@/lib/platform/constants';
import { normalizeBusinessType, type BusinessType } from '@/lib/business-types';

export interface CreateShopInput {
  shopName: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone?: string | null;
  businessType?: BusinessType;
  siteOrigin: string;
  actorUserId: string;
  /** يُستخدم في اختبارات العزل فقط لإنشاء مستخدم مؤقت دون إرسال بريد إلكتروني */
  testPassword?: string;
}

export interface CreateShopSuccess {
  ok: true;
  shopId: string;
  ownerUserId: string;
  shopName: string;
  businessType: BusinessType;
  ownerName: string;
  ownerEmail: string;
  steps: CreateShopStepState[];
  rolledBack: false;
}

export interface CreateShopFailure {
  ok: false;
  status: number;
  error: string;
  failedStep: CreateShopStepKey | 'validation';
  failedStepLabel: string;
  steps: CreateShopStepState[];
  rolledBack: boolean;
}

export type CreateShopResult = CreateShopSuccess | CreateShopFailure;

class StepError extends Error {
  status: number;
  stepKey: CreateShopStepKey;
  constructor(stepKey: CreateShopStepKey, message: string, status = 500) {
    super(message);
    this.stepKey = stepKey;
    this.status = status;
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function initSteps(): CreateShopStepState[] {
  return PLATFORM_CREATE_SHOP_STEPS.map((s) => ({ ...s, status: 'pending' }));
}

function stepLabel(key: CreateShopStepKey): string {
  return PLATFORM_CREATE_SHOP_STEPS.find((s) => s.key === key)?.label || key;
}

async function emailAlreadyExists(adminSb: any, email: string): Promise<boolean> {
  const { data: profMatch } = await adminSb
    .from('profiles')
    .select('id')
    .ilike('email', email)
    .limit(1)
    .maybeSingle();
  if (profMatch?.id) return true;

  if (adminSb?.auth?.admin?.listUsers) {
    const perPage = 1000;
    for (let page = 1; page <= 10; page++) {
      const { data, error } = await adminSb.auth.admin.listUsers({ page, perPage });
      if (error || !data?.users) break;
      if (data.users.some((u: any) => (u.email || '').trim().toLowerCase() === email)) {
        return true;
      }
      if (data.users.length < perPage) break;
    }
  }
  return false;
}

export async function createShopWithOwner(
  adminSb: any,
  input: CreateShopInput
): Promise<CreateShopResult> {
  const steps = initSteps();
  const markStep = (key: CreateShopStepKey, status: CreateShopStepState['status'], error?: string) => {
    const target = steps.find((s) => s.key === key);
    if (target) {
      target.status = status;
      target.error = error;
    }
  };

  const shopName = (input.shopName || '').trim();
  const ownerName = (input.ownerName || '').trim();
  const ownerEmail = (input.ownerEmail || '').trim().toLowerCase();
  const ownerPhone = (input.ownerPhone || '').trim() || null;
  const businessType = normalizeBusinessType(input.businessType);

  if (shopName.length < 2) {
    return {
      ok: false,
      status: 400,
      error: 'يرجى إدخال اسم المحل (حرفان على الأقل).',
      failedStep: 'validation',
      failedStepLabel: 'التحقق من البيانات',
      steps,
      rolledBack: false,
    };
  }
  if (ownerName.length < 2) {
    return {
      ok: false,
      status: 400,
      error: 'يرجى إدخال اسم المالك (حرفان على الأقل).',
      failedStep: 'validation',
      failedStepLabel: 'التحقق من البيانات',
      steps,
      rolledBack: false,
    };
  }
  if (!EMAIL_RE.test(ownerEmail)) {
    return {
      ok: false,
      status: 400,
      error: 'يرجى إدخال بريد إلكتروني صحيح للمالك.',
      failedStep: 'validation',
      failedStepLabel: 'التحقق من البيانات',
      steps,
      rolledBack: false,
    };
  }

  // فحص مسبق لعدم تكرار البريد الإلكتروني قبل إنشاء أي صف
  const duplicate = await emailAlreadyExists(adminSb, ownerEmail);
  if (duplicate) {
    markStep('create_auth_and_invite', 'error', DUPLICATE_SHOP_OWNER_EMAIL_MSG);
    return {
      ok: false,
      status: 409,
      error: DUPLICATE_SHOP_OWNER_EMAIL_MSG,
      failedStep: 'create_auth_and_invite',
      failedStepLabel: stepLabel('create_auth_and_invite'),
      steps,
      rolledBack: false,
    };
  }

  let createdShopId: string | null = null;
  let createdAuthUserId: string | null = null;

  const rollback = async () => {
    try {
      if (typeof adminSb.rpc === 'function' && (createdShopId || createdAuthUserId)) {
        const rpcRes = await adminSb.rpc('platform_rollback_shop', {
          p_shop_id: createdShopId,
          p_user_id: createdAuthUserId,
        });
        if (!rpcRes?.error) {
          return;
        }
      }
    } catch {
      // fallback below when migration 21 isn't applied yet
    }
    if (createdShopId) {
      try {
        await adminSb.from('user_invitations').delete().eq('shop_id', createdShopId);
      } catch (rbErr) {
        console.error('Rollback delete invitations failed:', rbErr);
      }
    }
    if (createdAuthUserId) {
      try {
        await adminSb.auth.admin.deleteUser(createdAuthUserId);
      } catch (rbErr) {
        console.error('Rollback deleteUser failed:', rbErr);
      }
    }
    if (createdShopId) {
      try {
        await adminSb.from('shops').delete().eq('id', createdShopId);
      } catch (rbErr) {
        console.error('Rollback delete shop failed:', rbErr);
      }
    }
  };

  try {
    // 1. إنشاء الداشبورد وإعداداته الافتراضية (توقيت القاهرة، جنيه مصري، مغلق)
    markStep('create_shop', 'running');
    let { data: insertedShop, error: shopErr } = await adminSb
      .from('shops')
      .insert({
        name: shopName,
        owner_name: ownerName,
        phone: ownerPhone,
        currency: 'EGP',
        timezone: 'Africa/Cairo',
        business_type: businessType,
      })
      .select('id')
      .single();

    if (shopErr && shopErr.code === '42703' && businessType === 'general') {
      const retry = await adminSb
        .from('shops')
        .insert({
          name: shopName,
          owner_name: ownerName,
          phone: ownerPhone,
          currency: 'EGP',
          timezone: 'Africa/Cairo',
        })
        .select('id')
        .single();
      insertedShop = retry.data;
      shopErr = retry.error;
    }

    if (shopErr || !insertedShop?.id) {
      throw new StepError(
        'create_shop',
        `فشل في خطوة "${stepLabel('create_shop')}": ${localizeAuthAndValidationError(shopErr?.message, 'تعذر إنشاء الداشبورد')}`,
        500
      );
    }
    createdShopId = insertedShop.id;

    const { error: storeSetErr } = await adminSb.from('store_settings').insert({
      shop_id: createdShopId,
      is_open: false,
      closed_message: 'المتجر مغلق حالياً، نعود قريباً إن شاء الله.',
    });
    if (storeSetErr) {
      throw new StepError(
        'create_shop',
        `فشل في خطوة "${stepLabel('create_shop')}": ${localizeAuthAndValidationError(storeSetErr.message, 'تعذر إنشاء إعدادات المتجر')}`,
        500
      );
    }
    markStep('create_shop', 'done');

    // 2. إنشاء سجل المالك في جدول shop_owners
    markStep('create_shop_owner', 'running');
    const { error: ownerRowErr } = await adminSb.from('shop_owners').insert({
      shop_id: createdShopId,
      name: ownerName,
      is_active: true,
    });
    if (ownerRowErr) {
      throw new StepError(
        'create_shop_owner',
        `فشل في خطوة "${stepLabel('create_shop_owner')}": ${localizeAuthAndValidationError(ownerRowErr.message, 'تعذر إنشاء سجل المالك')}`,
        500
      );
    }
    markStep('create_shop_owner', 'done');

    // 3. تسجيل الدعوة ثم إنشاء مستخدم Auth وإرسال رابط تعيين كلمة المرور ديناميكياً
    markStep('create_auth_and_invite', 'running');
    const { error: invErr } = await adminSb.from('user_invitations').insert({
      shop_id: createdShopId,
      email: ownerEmail,
      full_name: ownerName,
      role: 'admin',
      is_active: true,
      invited_by: input.actorUserId || null,
      accepted_at: null,
    });
    if (invErr) {
      throw new StepError(
        'create_auth_and_invite',
        `فشل في خطوة "${stepLabel('create_auth_and_invite')}": ${localizeAuthAndValidationError(invErr.message, 'تعذر تسجيل دعوة المالك')}`,
        500
      );
    }

    const cleanOrigin = (input.siteOrigin || '').trim().replace(/\/+$/, '');
    const redirectTo = `${cleanOrigin}/auth/callback?next=/reset-password`;

    const authCall = input.testPassword
      ? await adminSb.auth.admin.createUser({
          email: ownerEmail,
          password: input.testPassword,
          email_confirm: true,
          user_metadata: { full_name: ownerName, role: 'admin' },
        })
      : await adminSb.auth.admin.inviteUserByEmail(ownerEmail, {
          redirectTo,
          data: { full_name: ownerName, role: 'admin' },
        });

    if (authCall.error || !authCall.data?.user?.id) {
      const rawErr = authCall.error?.message || '';
      if (isDuplicateEmailError(rawErr)) {
        throw new StepError('create_auth_and_invite', DUPLICATE_SHOP_OWNER_EMAIL_MSG, 409);
      }
      throw new StepError(
        'create_auth_and_invite',
        `فشل في خطوة "${stepLabel('create_auth_and_invite')}": ${localizeAuthAndValidationError(rawErr, 'تعذر إنشاء حساب المالك أو إرسال الدعوة')}`,
        500
      );
    }
    createdAuthUserId = authCall.data.user.id;
    markStep('create_auth_and_invite', 'done');

    // 4. إنشاء ملف المالك وصلاحيات الأدوار الثلاثة كاملة (42 صلاحية كاملة للمالك)
    markStep('create_profile_and_permissions', 'running');
    const baseProfileRow = {
      id: createdAuthUserId,
      shop_id: createdShopId,
      full_name: ownerName,
      email: ownerEmail,
      role: 'admin',
      is_active: true,
      created_by: input.actorUserId || null,
    };
    let profErr: any = null;
    const primaryProf = await adminSb.from('profiles').upsert({
      ...baseProfileRow,
      is_platform_admin: false,
    });
    if (
      primaryProf.error &&
      (primaryProf.error.code === '42703' || primaryProf.error.code === 'PGRST204')
    ) {
      const fallbackProf = await adminSb.from('profiles').upsert(baseProfileRow);
      profErr = fallbackProf.error;
    } else {
      profErr = primaryProf.error;
    }
    if (profErr) {
      throw new StepError(
        'create_profile_and_permissions',
        `فشل في خطوة "${stepLabel('create_profile_and_permissions')}": ${localizeAuthAndValidationError(profErr.message, 'تعذر إنشاء ملف المالك')}`,
        500
      );
    }

    await adminSb
      .from('user_invitations')
      .update({ accepted_at: new Date().toISOString() })
      .eq('shop_id', createdShopId)
      .ilike('email', ownerEmail);

    const { error: rolesErr } = await adminSb.from('roles').upsert(
      DEFAULT_SHOP_ROLES.map((r) => ({
        shop_id: createdShopId,
        ...r,
      })),
      { onConflict: 'shop_id,role_key' }
    );
    if (rolesErr) {
      throw new StepError(
        'create_profile_and_permissions',
        `فشل في خطوة "${stepLabel('create_profile_and_permissions')}": ${localizeAuthAndValidationError(rolesErr.message, 'تعذر إنشاء أدوار الداشبورد')}`,
        500
      );
    }

    const rolePermRows: Array<{
      shop_id: string;
      role_key: RoleKey;
      permission_key: string;
      allowed: boolean;
    }> = [];
    for (const roleKey of ['admin', 'cashier', 'accountant', 'kitchen'] as RoleKey[]) {
      const defaults = new Set(DEFAULT_ROLE_PERMISSIONS[roleKey]);
      for (const permKey of ALL_PERMISSIONS) {
        rolePermRows.push({
          shop_id: createdShopId!,
          role_key: roleKey,
          permission_key: permKey,
          allowed: roleKey === 'admin' ? true : defaults.has(permKey),
        });
      }
    }

    const { error: rpErr } = await adminSb
      .from('role_permissions')
      .upsert(rolePermRows, { onConflict: 'shop_id,role_key,permission_key' });
    if (rpErr) {
      throw new StepError(
        'create_profile_and_permissions',
        `فشل في خطوة "${stepLabel('create_profile_and_permissions')}": ${localizeAuthAndValidationError(rpErr.message, 'تعذر تهيئة صلاحيات الداشبورد')}`,
        500
      );
    }
    markStep('create_profile_and_permissions', 'done');

    // 5. تهيئة المحافظات الـ 27 للتوصيل (بدون تسعير بعد)
    markStep('seed_governorates', 'running');
    const govRows = EGYPT_GOVERNORATES.map((g) => ({
      shop_id: createdShopId,
      code: g.code,
      name_ar: g.name_ar,
      delivery_fee: 0,
      is_active: true,
      is_fee_configured: false,
      sort_order: g.sort_order,
    }));
    const { error: govErr } = await adminSb
      .from('delivery_governorates')
      .upsert(govRows, { onConflict: 'shop_id,code' });
    if (govErr) {
      throw new StepError(
        'seed_governorates',
        `فشل في خطوة "${stepLabel('seed_governorates')}": ${localizeAuthAndValidationError(govErr.message, 'تعذر تهيئة المحافظات الـ 27')}`,
        500
      );
    }
    markStep('seed_governorates', 'done');

    // 6. تهيئة تصنيفات المصروفات الافتراضية القياسية (10 تصنيفات)
    markStep('seed_expense_categories', 'running');
    const expRows = DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
      shop_id: createdShopId,
      name: c.name,
      cost_type: c.costType,
      is_active: c.isActive,
      sort_order: c.sortOrder,
    }));
    const { error: expErr } = await adminSb.from('expense_categories').insert(expRows);
    if (expErr) {
      throw new StepError(
        'seed_expense_categories',
        `فشل في خطوة "${stepLabel('seed_expense_categories')}": ${localizeAuthAndValidationError(expErr.message, 'تعذر تهيئة تصنيفات المصروفات')}`,
        500
      );
    }
    markStep('seed_expense_categories', 'done');

    return {
      ok: true,
      shopId: createdShopId!,
      ownerUserId: createdAuthUserId!,
      shopName,
      businessType,
      ownerName,
      ownerEmail,
      steps,
      rolledBack: false,
    };
  } catch (err: any) {
    const failedStep: CreateShopStepKey =
      err instanceof StepError ? err.stepKey : 'create_shop';
    const message =
      err instanceof StepError
        ? err.message
        : `فشل في خطوة "${stepLabel(failedStep)}": ${localizeAuthAndValidationError(err?.message, 'حدث خطأ غير متوقع')}`;
    const status = err instanceof StepError ? err.status : 500;
    markStep(failedStep, 'error', message);

    await rollback();

    return {
      ok: false,
      status,
      error: message,
      failedStep,
      failedStepLabel: stepLabel(failedStep),
      steps,
      rolledBack: true,
    };
  }
}
