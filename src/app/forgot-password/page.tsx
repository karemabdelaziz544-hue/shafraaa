import React from 'react';
import { getPublicShopName } from '@/lib/supabase/server';
import { ForgotPasswordClient } from '@/components/auth/forgot-password-client';

export const dynamic = 'force-dynamic';

export default async function ForgotPasswordPage() {
  const shopName = await getPublicShopName();
  return <ForgotPasswordClient initialShopName={shopName} />;
}
