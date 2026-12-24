export type PlatformStoreState = 'open' | 'closed' | 'not_ready';

export const STORE_NOT_READY_ACTIVATION_MESSAGE =
  'لا يمكن تفعيل المتجر قبل تحديد أسعار التوصيل لكل محافظات الشحن النشطة. صاحب الداشبورد يحددها من إعدادات المتجر الإلكتروني.';

export const PLATFORM_STORE_STATE_LABELS: Record<PlatformStoreState, string> = {
  open: 'المتجر مفتوح',
  closed: 'المتجر مقفول',
  not_ready: 'المتجر غير جاهز للتفعيل',
};

export interface DeliveryGovernorateReadinessRow {
  is_active?: boolean | null;
  is_fee_configured?: boolean | null;
}

export interface StoreReadinessSummary {
  activeCount: number;
  unconfiguredCount: number;
  isReady: boolean;
}

export function computeStoreReadiness(
  governorates: DeliveryGovernorateReadinessRow[] | null | undefined
): StoreReadinessSummary {
  const rows = Array.isArray(governorates) ? governorates : [];
  let activeCount = 0;
  let unconfiguredCount = 0;

  for (const row of rows) {
    if (Boolean(row?.is_active)) {
      activeCount += 1;
      if (!Boolean(row?.is_fee_configured)) {
        unconfiguredCount += 1;
      }
    }
  }

  return {
    activeCount,
    unconfiguredCount,
    isReady: activeCount > 0 && unconfiguredCount === 0,
  };
}

export function resolvePlatformStoreState(
  isOpen: boolean,
  isReady: boolean
): PlatformStoreState {
  if (isOpen) return 'open';
  return isReady ? 'closed' : 'not_ready';
}

export function getPlatformStoreBadgeVariant(
  state: PlatformStoreState
): 'success' | 'warning' | 'draft' {
  if (state === 'open') return 'success';
  if (state === 'closed') return 'warning';
  return 'draft';
}
