/**
 * إدارة ملاك المحل وتجميع مسحوبات كل مالك (Pure Domain Helpers)
 */

export interface ShopOwner {
  id: string;
  shopId?: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  deletedAt?: string | null;
}

export interface OwnerWithdrawalSummary {
  ownerId: string;
  ownerName: string;
  isActive: boolean;
  count: number;
  total: number;
}

export function getActiveOwners(owners: ShopOwner[]): ShopOwner[] {
  return owners.filter((o) => !o.deletedAt && o.isActive);
}

export function getDefaultActiveOwner(owners: ShopOwner[]): ShopOwner | null {
  const active = getActiveOwners(owners);
  if (active.length > 0) return active[0];
  const nonDeleted = owners.filter((o) => !o.deletedAt);
  return nonDeleted[0] || null;
}

export function canDeactivateOwner(
  owners: ShopOwner[],
  ownerId: string
): { allowed: boolean; error?: string } {
  const target = owners.find((o) => o.id === ownerId && !o.deletedAt);
  if (!target) {
    return { allowed: false, error: 'المالك غير موجود.' };
  }
  if (!target.isActive) {
    return { allowed: true };
  }
  const activeCount = getActiveOwners(owners).length;
  if (activeCount <= 1) {
    return {
      allowed: false,
      error: 'يجب الإبقاء على مالك نشط واحد على الأقل للمحل.',
    };
  }
  return { allowed: true };
}

export function canDeleteOwner(
  owners: ShopOwner[],
  withdrawals: Array<{ ownerId?: string | null; deletedAt?: string | null }>,
  ownerId: string
): { allowed: boolean; error?: string } {
  const target = owners.find((o) => o.id === ownerId && !o.deletedAt);
  if (!target) {
    return { allowed: false, error: 'المالك غير موجود.' };
  }
  const hasWithdrawals = withdrawals.some(
    (w) => !w.deletedAt && w.ownerId === ownerId
  );
  if (hasWithdrawals) {
    return {
      allowed: false,
      error: 'لا يمكن حذف هذا المالك لوجود مسحوبات مسجلة باسمه. يمكنك إيقاف تفعيله بدلاً من الحذف.',
    };
  }
  if (target.isActive && getActiveOwners(owners).length <= 1) {
    return {
      allowed: false,
      error: 'يجب الإبقاء على مالك نشط واحد على الأقل للمحل.',
    };
  }
  return { allowed: true };
}

export function summarizeWithdrawalsByOwner(
  owners: ShopOwner[],
  withdrawals: Array<{ ownerId?: string | null; ownerName: string; amount: number }>,
  options: { includeZero?: boolean } = {}
): {
  overallTotal: number;
  overallCount: number;
  byOwner: OwnerWithdrawalSummary[];
} {
  const includeZero = Boolean(options.includeZero);
  const map = new Map<string, OwnerWithdrawalSummary>();

  for (const owner of owners) {
    if (owner.deletedAt) continue;
    if (includeZero) {
      map.set(owner.id, {
        ownerId: owner.id,
        ownerName: owner.name,
        isActive: owner.isActive,
        count: 0,
        total: 0,
      });
    }
  }

  let overallTotal = 0;
  let overallCount = 0;

  for (const w of withdrawals) {
    const amt = Number(w.amount || 0);
    if (!Number.isFinite(amt)) continue;
    overallTotal += amt;
    overallCount += 1;

    const ownerRecord = w.ownerId ? owners.find((o) => o.id === w.ownerId) : undefined;
    const key = w.ownerId || `name:${w.ownerName}`;
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      existing.total = Number((existing.total + amt).toFixed(2));
    } else {
      map.set(key, {
        ownerId: w.ownerId || key,
        ownerName: ownerRecord?.name || w.ownerName,
        isActive: ownerRecord ? ownerRecord.isActive : true,
        count: 1,
        total: Number(amt.toFixed(2)),
      });
    }
  }

  return {
    overallTotal: Number(overallTotal.toFixed(2)),
    overallCount,
    byOwner: Array.from(map.values()),
  };
}
