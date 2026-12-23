import React from 'react';
import { PlatformShopDashboardClient } from '@/components/platform/platform-shop-dashboard-client';

export const dynamic = 'force-dynamic';

export default function PlatformShopDetailPage({
  params,
}: {
  params: { id: string };
}) {
  return <PlatformShopDashboardClient shopId={params.id} />;
}
