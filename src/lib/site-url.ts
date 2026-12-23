/**
 * بناء رابط الموقع ديناميكياً من NEXT_PUBLIC_SITE_URL إن وُجد،
 * وإلا من أصل الطلب الحالي أو المتصفح — دون أي نطاق ثابت داخل الكود.
 */

function normalizeHttpOrigin(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getSiteOrigin(
  request?: { url?: string; headers?: Pick<Headers, 'get'> }
): string {
  const configured = normalizeHttpOrigin(process.env.NEXT_PUBLIC_SITE_URL);
  if (configured) return configured;

  if (request) {
    const fwdProto = request.headers?.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const fwdHost = request.headers?.get('x-forwarded-host')?.split(',')[0]?.trim();
    if (fwdProto && fwdHost) {
      const fromForwarded = normalizeHttpOrigin(`${fwdProto}://${fwdHost}`);
      if (fromForwarded) return fromForwarded;
    }
    if (request.url) {
      const fromUrl = normalizeHttpOrigin(request.url);
      if (fromUrl) return fromUrl;
    }
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    const fromWindow = normalizeHttpOrigin(window.location.origin);
    if (fromWindow) return fromWindow;
  }

  return '';
}

export function buildAuthCallbackUrl(
  nextPath: string = '/reset-password',
  request?: { url?: string; headers?: Pick<Headers, 'get'> }
): string {
  const origin = getSiteOrigin(request);
  const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
  const encodedOrPlain = /^\/[a-zA-Z0-9/_-]*$/.test(safeNext)
    ? safeNext
    : encodeURIComponent(safeNext);
  return `${origin}/auth/callback?next=${encodedOrPlain}`;
}
