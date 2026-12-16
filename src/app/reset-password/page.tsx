import React from 'react';
import { getPublicShopName } from '@/lib/supabase/server';
import { ResetPasswordClient } from '@/components/auth/reset-password-client';

export const dynamic = 'force-dynamic';

export default async function ResetPasswordPage() {
  const shopName = await getPublicShopName();
  return <ResetPasswordClient initialShopName={shopName} />;
}
