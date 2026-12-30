/**
 * دوال المحافظ الإلكترونية المسماة للمحل (Pure TS — بدون React أو Supabase).
 * المحفظة بُعد إضافي على حركات الدفع ولا تغيّر قيمة payment_method = 'wallet'
 * أو أي معادلة مالية قائمة.
 */

export const UNASSIGNED_WALLET_LABEL = 'غير محدد';

export interface ShopWallet {
  id: string;
  shopId?: string;
  name: string;
  phone?: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  deletedAt?: string | null;
}

export interface WalletBreakdownRow {
  walletId: string | null;
  name: string;
  total: number;
}

/**
 * المحافظ النشطة وغير المحذوفة، مرتبة حسب sortOrder ثم createdAt.
 */
export function getActiveWallets(wallets: ShopWallet[]): ShopWallet[] {
  return wallets
    .filter((w) => !w.deletedAt && w.isActive)
    .sort((a, b) => {
      const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
}

/**
 * إرجاع اسم المحفظة (حتى لو موقوفة) أو «غير محدد» إذا كانت فارغة أو غير معروفة.
 */
export function resolveWalletName(
  wallets: ShopWallet[],
  walletId?: string | null
): string {
  if (!walletId) return UNASSIGNED_WALLET_LABEL;
  const matched = wallets.find((w) => w.id === walletId);
  return matched ? matched.name : UNASSIGNED_WALLET_LABEL;
}

/**
 * تجميع مبالغ المحافظ حسب walletId مع إبقاء أسماء المحافظ الموقوفة،
 * وترتيب المحافظ المسماة أبجدياً بالعربية مع وضع «غير محدد» في النهاية.
 */
export function buildWalletBreakdown(
  rows: Array<{ walletId?: string | null; amount: number }>,
  wallets: ShopWallet[]
): WalletBreakdownRow[] {
  const walletById = new Map(wallets.map((w) => [w.id, w]));
  const totals = new Map<string, { walletId: string | null; name: string; total: number }>();

  for (const row of rows) {
    const amount = Number(row.amount || 0);
    if (!Number.isFinite(amount) || amount === 0) continue;

    const matched = row.walletId ? walletById.get(row.walletId) : undefined;
    const key = matched ? matched.id : '__unassigned__';
    const existing = totals.get(key);
    if (existing) {
      existing.total = Number((existing.total + amount).toFixed(2));
    } else {
      totals.set(key, {
        walletId: matched ? matched.id : null,
        name: matched ? matched.name : UNASSIGNED_WALLET_LABEL,
        total: Number(amount.toFixed(2)),
      });
    }
  }

  return Array.from(totals.values())
    .filter((entry) => entry.total !== 0)
    .sort((a, b) => {
      if (a.walletId === null && b.walletId !== null) return 1;
      if (a.walletId !== null && b.walletId === null) return -1;
      return a.name.localeCompare(b.name, 'ar');
    });
}
