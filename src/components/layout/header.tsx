'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Plus, Lock, Clock, LogOut, ShoppingBag, Search } from 'lucide-react';
import { useShop } from '@/lib/store/shop-store';
import { ROLE_LABELS } from '@/lib/rbac';
import { Button } from '@/components/ui/button';
import { ShopLogo } from '@/components/ui/shop-logo';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { NAV_ITEMS } from '@/components/layout/desktop-sidebar';
import { formatArabicDate } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const [quickSearch, setQuickSearch] = useState('');

  const {
    activeDrawer,
    currentUserName,
    shopName,
    shopLogoUrl = null,
    userRole,
    can,
    isAuthenticated,
    isSupabaseConfigured,
    newOnlineOrdersCount,
    signOut,
  } = useShop();

  const displayName = (currentUserName || '').trim() || 'المستخدم';
  const activeNav = NAV_ITEMS.find((item) => item.href === pathname);
  const pageTitle = activeNav ? activeNav.label : shopName;

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickSearch.trim()) return;
    if (can('products.view')) {
      router.push('/products');
    }
  };

  const drawerBadge = activeDrawer ? (
    <div className="shafra-pill status-paid">
      <span className="w-2 h-2 rounded-pill bg-success animate-pulse" />
      <span>الدرج مفتوح</span>
    </div>
  ) : (
    <div className="shafra-pill status-pending">
      <Lock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
      <span>الدرج مقفل</span>
    </div>
  );

  return (
    <header className="sticky top-0 z-20 bg-surface/95 backdrop-blur-md border-b border-line px-4 sm:px-6 py-3 flex items-center justify-between gap-3 no-print">
      {/* Page title & date */}
      <div className="flex items-center gap-3 min-w-0">
        <ShopLogo logoUrl={shopLogoUrl} shopName={shopName} size={28} />
        <div className="min-w-0">
          <h2 className="text-page-title font-bold text-ink-strong truncate">
            {pageTitle}
          </h2>
          <p className="text-label text-ink-muted flex items-center gap-1.5 mt-0.5 truncate">
            <Clock strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5 text-ink-muted shrink-0" />
            <span className="truncate">{formatArabicDate(new Date())}</span>
          </p>
        </div>
      </div>

      {/* Top bar search */}
      <form onSubmit={handleQuickSearch} className="hidden md:block flex-1 max-w-xs">
        <div className="relative">
          <Search
            strokeWidth={ICON_TOKENS.strokeWidth}
            className="w-4 h-4 text-ink-muted absolute right-3 top-3 pointer-events-none"
          />
          <input
            type="text"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
            placeholder="بحث سريع في المحل..."
            aria-label="بحث سريع في المحل"
            className="shafra-input w-full pr-9 pl-3"
          />
        </div>
      </form>

      {/* Actions: status pills, POS button, dark mode toggle, avatar, sign out */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {can('online_orders.view') && newOnlineOrdersCount > 0 && (
          <Link
            href="/online-orders"
            className="inline-flex items-center gap-1.5 px-3 h-10 rounded-pill bg-primary text-primary-fg text-label font-bold hover:bg-primary-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            title="طلبات أونلاين جديدة بانتظار التأكيد"
          >
            <ShoppingBag strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">طلبات جديدة:</span>
            <span>{newOnlineOrdersCount}</span>
          </Link>
        )}

        {can('drawer.view') && (
          <div className="hidden sm:block">
            <Link href="/drawer" className="hover:opacity-90 transition-opacity cursor-pointer">
              {drawerBadge}
            </Link>
          </div>
        )}

        {can('pos.view') && can('pos.create') && (
          <Link href="/sales/new" className="hidden sm:inline-flex">
            <Button variant="primary" size="md">
              <Plus strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
              <span>فاتورة بيع</span>
            </Button>
          </Link>
        )}

        {/* Unified dark mode toggle (same size, icon & position as store header) */}
        <ThemeToggle />

        {/* User avatar */}
        <div
          className="w-10 h-10 rounded-pill bg-primary-tint text-primary border border-line flex items-center justify-center font-bold text-sm shrink-0"
          title={`${displayName} • ${ROLE_LABELS[userRole]} • ${shopName}`}
        >
          {displayName.slice(0, 1) || 'م'}
        </div>

        {isSupabaseConfigured && isAuthenticated && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void signOut()}
            title="تسجيل الخروج"
            aria-label="تسجيل الخروج"
            className="text-ink-muted hover:text-danger-text px-2.5"
          >
            <LogOut strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            <span className="hidden xl:inline text-label font-semibold">خروج</span>
          </Button>
        )}
      </div>
    </header>
  );
}
