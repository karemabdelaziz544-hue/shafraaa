export const SHOP_SNAPSHOT_PREFIX = 'shafra_snapshot_';
export const SHOP_SNAPSHOT_VERSION = 2;

export interface TenantSnapshotMeta {
  version: number;
  userId: string;
  shopId: string;
}

export interface TenantSnapshotEnvelope<T> {
  _meta: TenantSnapshotMeta;
  payload: T;
}

export function buildShopSnapshotKey(userId: string, shopId: string): string {
  return `${SHOP_SNAPSHOT_PREFIX}${userId}_${shopId}`;
}

export function clearAllShopSnapshots(storage?: Storage | null): void {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(SHOP_SNAPSHOT_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export function readShopSnapshot<T extends { shopId?: string | null }>(
  storage: Storage | null | undefined,
  expectedUserId: string | null | undefined,
  expectedShopId: string | null | undefined
): T | null {
  if (!storage || !expectedUserId || !expectedShopId) return null;

  // Discard any legacy user-only snapshot key that lacks shop_id scoping
  try {
    const legacyKey = `${SHOP_SNAPSHOT_PREFIX}${expectedUserId}`;
    if (storage.getItem(legacyKey) !== null) {
      storage.removeItem(legacyKey);
    }
  } catch {
    // ignore
  }

  const key = buildShopSnapshotKey(expectedUserId, expectedShopId);
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TenantSnapshotEnvelope<T>> | null;
    const meta = parsed?._meta;
    const payload = parsed?.payload;

    if (
      !meta ||
      meta.version !== SHOP_SNAPSHOT_VERSION ||
      meta.userId !== expectedUserId ||
      meta.shopId !== expectedShopId ||
      !payload ||
      typeof payload !== 'object' ||
      payload.shopId !== expectedShopId
    ) {
      storage.removeItem(key);
      return null;
    }

    return payload;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
    return null;
  }
}

export function writeShopSnapshot<T extends { shopId?: string | null }>(
  storage: Storage | null | undefined,
  userId: string | null | undefined,
  payload: T | null | undefined
): boolean {
  if (!storage || !userId || !payload?.shopId) return false;
  const shopId = payload.shopId;
  const targetKey = buildShopSnapshotKey(userId, shopId);

  try {
    // Never keep snapshots from any other user/shop or legacy keys
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(SHOP_SNAPSHOT_PREFIX) && key !== targetKey) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }

    const envelope: TenantSnapshotEnvelope<T> = {
      _meta: {
        version: SHOP_SNAPSHOT_VERSION,
        userId,
        shopId,
      },
      payload,
    };
    storage.setItem(targetKey, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

export function patchShopSnapshot(
  storage: Storage | null | undefined,
  userId: string | null | undefined,
  shopId: string | null | undefined,
  updates: Record<string, unknown>
): boolean {
  if (!storage || !userId || !shopId) return false;
  const existing = readShopSnapshot<Record<string, unknown> & { shopId?: string | null }>(
    storage,
    userId,
    shopId
  );
  if (!existing) return false;
  return writeShopSnapshot(storage, userId, {
    ...existing,
    ...updates,
    shopId,
  });
}
