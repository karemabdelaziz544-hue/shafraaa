import React from 'react';
import { redirect } from 'next/navigation';
import { requirePlatformAdmin } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function PlatformLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = await requirePlatformAdmin();
  if (!auth.ok) {
    if (auth.status === 401) {
      redirect('/login');
    }
    redirect('/no-permission');
  }

  return <>{children}</>;
}
