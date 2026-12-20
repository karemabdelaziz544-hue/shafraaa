/**
 * تعريب أخطاء المصادقة وقاعدة البيانات والتحقق لعرض رسائل عربية واضحة للمستخدم.
 */

const DUPLICATE_EMAIL_RE =
  /already\s+(been\s+)?registered|already\s+exists|duplicate\s+key|email.*exists|user_already_exists/i;

export function isDuplicateEmailError(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  return DUPLICATE_EMAIL_RE.test(raw);
}

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const RAW_ENGLISH_PREFIX_RE = /^(auth|postgres|pgrst|supabase|error|postgrest)\b/i;

export function localizeAuthAndValidationError(
  raw?: string | null,
  fallback: string = 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى.'
): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  if (isDuplicateEmailError(trimmed)) {
    return 'هذا البريد الإلكتروني مسجل بالفعل في النظام.';
  }

  if (/invalid\s+email|unable\s+to\s+validate\s+email|email\s+address.*invalid/i.test(trimmed)) {
    return 'صيغة البريد الإلكتروني غير صحيحة.';
  }

  if (
    /password.*(short|weak|at\s+least|characters)|weak_password|should\s+be\s+at\s+least/i.test(
      trimmed
    )
  ) {
    return 'كلمة المرور ضعيفة أو أقصر من الحد الأدنى المسموح (6 أحرف على الأقل).';
  }

  if (/invalid\s+login\s+credentials|invalid\s+credentials|wrong\s+password/i.test(trimmed)) {
    return 'بيانات الدخول غير صحيحة. تأكد من البريد الإلكتروني وكلمة المرور.';
  }

  if (/email\s+not\s+confirmed|email_not_confirmed/i.test(trimmed)) {
    return 'البريد الإلكتروني غير مؤكد بعد. يرجى تأكيد الحساب أولاً.';
  }

  if (/rate\s+limit|too\s+many\s+requests|over_email_send_rate_limit|for\s+security\s+purposes/i.test(trimmed)) {
    return 'تم إرسال عدد كبير من الطلبات. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.';
  }

  if (/row-level\s+security|permission\s+denied|not\s+authorized|insufficient_privilege|42501/i.test(trimmed)) {
    return 'غير مصرح لك بتنفيذ هذا الإجراء حسب صلاحيات حسابك.';
  }

  if (/foreign\s+key\s+constraint|violates\s+foreign\s+key|23503/i.test(trimmed)) {
    return 'لا يمكن إتمام العملية لوجود بيانات مرتبطة بهذا السجل.';
  }

  if (/unique\s+constraint|violates\s+unique|23505/i.test(trimmed)) {
    return 'القيمة المدخلة مسجلة بالفعل ولا يمكن تكرارها.';
  }

  if (/failed\s+to\s+fetch|networkerror|network\s+request\s+failed|econnrefused|etimedout|timeout/i.test(trimmed)) {
    return 'تعذر الاتصال بالخادم. تحقق من اتصال الإنترنت ثم أعد المحاولة.';
  }

  if (/user\s+not\s+found|no\s+user\s+found/i.test(trimmed)) {
    return 'المستخدم غير موجود في النظام.';
  }

  if (/jwt\s+expired|token.*expired|session.*expired|refresh_token_not_found/i.test(trimmed)) {
    return 'انتهت صلاحية الجلسة. يرجى تسجيل الدخول مرة أخرى.';
  }

  if (ARABIC_CHAR_RE.test(trimmed) && !RAW_ENGLISH_PREFIX_RE.test(trimmed)) {
    return trimmed;
  }

  return fallback;
}
