export const SHOP_LOGO_BUCKET = 'shop-logos';
export const SHOP_LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const SHOP_LOGO_ALLOWED_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export type ShopLogoMimeType = (typeof SHOP_LOGO_ALLOWED_MIME_TYPES)[number];
export type ShopLogoExt = 'png' | 'jpg' | 'webp';

export type ShopLogoValidationResult =
  | { ok: true; ext: ShopLogoExt; contentType: ShopLogoMimeType }
  | { ok: false; error: string };

const MIME_TO_EXT: Record<string, { ext: ShopLogoExt; contentType: ShopLogoMimeType }> = {
  'image/png': { ext: 'png', contentType: 'image/png' },
  'image/jpeg': { ext: 'jpg', contentType: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', contentType: 'image/jpeg' },
  'image/webp': { ext: 'webp', contentType: 'image/webp' },
};

const FILE_EXT_TO_INFO: Record<string, { ext: ShopLogoExt; contentType: ShopLogoMimeType }> = {
  png: { ext: 'png', contentType: 'image/png' },
  jpg: { ext: 'jpg', contentType: 'image/jpeg' },
  jpeg: { ext: 'jpg', contentType: 'image/jpeg' },
  webp: { ext: 'webp', contentType: 'image/webp' },
};

export function validateShopLogoFile(
  file: { type?: string; name?: string; size?: number } | null | undefined
): ShopLogoValidationResult {
  if (!file || typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: 'يرجى اختيار صورة صالحة للوجو.' };
  }

  const rawMime = (file.type || '').trim().toLowerCase();
  let matched = rawMime ? MIME_TO_EXT[rawMime] : undefined;

  if (!rawMime && file.name) {
    const parts = file.name.trim().toLowerCase().split('.');
    const ext = parts.length > 1 ? parts[parts.length - 1] : '';
    matched = FILE_EXT_TO_INFO[ext];
  }

  if (!matched) {
    return { ok: false, error: 'الصيغ المدعومة للوجو هي PNG أو JPG أو WebP فقط.' };
  }

  if (file.size > SHOP_LOGO_MAX_BYTES) {
    return { ok: false, error: 'حجم الصورة يجب أن يكون أقل من ٢ ميجا.' };
  }

  return { ok: true, ext: matched.ext, contentType: matched.contentType };
}

export function buildShopLogoPath(shopId: string, ext: ShopLogoExt): string {
  const cleanShopId = (shopId || '').trim();
  return `${cleanShopId}/logo.${ext}`;
}

export function getShopInitial(shopName: string): string {
  return (shopName || '').replace(/^محل\s+/, '').trim().slice(0, 1) || 'ش';
}

export function isMissingLogoColumnError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '').toLowerCase();
  return (code === '42703' || code === 'PGRST204') && msg.includes('logo_url');
}

export function isMissingLogoBucketError(
  err: { message?: string; statusCode?: number | string } | null | undefined
): boolean {
  if (!err) return false;
  const msg = String(err.message || '');
  return /bucket.*not found|not found/i.test(msg);
}
