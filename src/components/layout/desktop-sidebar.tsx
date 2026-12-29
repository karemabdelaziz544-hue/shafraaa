'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Home,
  ShoppingCart,
  ScrollText,
  Package,
  FolderTree,
  UtensilsCrossed,
  Users,
  Truck,
  Boxes,
  Receipt,
  Vault,
  BarChart3,
  WalletCards,
  FileSpreadsheet,
  Settings,
  AlertOctagon,
  ShieldCheck,
  ClipboardList,
  ShoppingBag,
  Bike,
  Store,
  UserCheck,
  Banknote,
  CalendarCheck,
  CalendarRange,
  LogOut,
  PanelRightClose,
  PanelRightOpen,
  Building2,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/components/ui/button';
import { useShop } from '@/lib/store/shop-store';
import { ROLE_LABELS, type PermissionKey } from '@/lib/rbac';
import type { BusinessFeatures } from '@/lib/business-types';
import { ICON_TOKENS } from '@/lib/design-tokens';

const SIDEBAR_STORAGE_KEY = 'shafra_sidebar_collapsed';

export interface NavItemConfig {
  href: string;
  label: string;
  icon: LucideIcon;
  permission: PermissionKey;
  feature?: keyof BusinessFeatures;
  highlight?: boolean;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { href: '/', label: 'الرئيسية', icon: Home, permission: 'dashboard.view' },
  { href: '/sales/new', label: 'فاتورة بيع (POS)', icon: ShoppingCart, permission: 'pos.view', highlight: true },
  { href: '/online-orders', label: 'الطلبات الأونلاين', icon: ShoppingBag, permission: 'online_orders.view' },
  { href: '/delivery', label: 'الدليفري', icon: Bike, permission: 'delivery.view', feature: 'delivery' },
  { href: '/sales', label: 'سجل الفواتير', icon: ScrollText, permission: 'sales.view' },
  { href: '/products', label: 'المنتجات والأسعار', icon: Package, permission: 'products.view' },
  { href: '/categories', label: 'الأقسام والأصناف', icon: FolderTree, permission: 'categories.view' },
  { href: '/preparations', label: 'التجهيزات', icon: UtensilsCrossed, permission: 'preparations.manage', feature: 'preparations' },
  { href: '/customers', label: 'العملاء والديون', icon: Users, permission: 'customers.view' },
  { href: '/suppliers', label: 'الموردين والمشتريات', icon: Truck, permission: 'suppliers.view' },
  { href: '/inventory', label: 'المخزون والجرد', icon: Boxes, permission: 'inventory.view' },
  { href: '/inventory/damaged', label: 'الهالك والتوالف', icon: AlertOctagon, permission: 'inventory.view' },
  { href: '/expenses', label: 'المصروفات', icon: Receipt, permission: 'expenses.view' },
  { href: '/employees', label: 'الموظفون والرواتب', icon: UserCheck, permission: 'employees.view' },
  { href: '/employees/payroll', label: 'كشف الرواتب الشهري', icon: Banknote, permission: 'employees.view' },
  { href: '/drawer', label: 'تقفيل الدرج اليومي', icon: Vault, permission: 'drawer.view' },
  { href: '/closing/daily', label: 'الإقفال اليومي', icon: CalendarCheck, permission: 'closing.view' },
  { href: '/closing/monthly', label: 'الإقفال الشهري', icon: CalendarRange, permission: 'closing.view' },
  { href: '/reports', label: 'التقارير والأرباح', icon: BarChart3, permission: 'reports.view' },
  { href: '/withdrawals', label: 'مسحوبات المالك', icon: WalletCards, permission: 'withdrawals.view' },
  { href: '/import', label: 'استيراد شيت إكسيل', icon: FileSpreadsheet, permission: 'import.view' },
  { href: '/users', label: 'المستخدمون والصلاحيات', icon: ShieldCheck, permission: 'users.manage' },
  { href: '/audit-log', label: 'سجل التدقيق', icon: ClipboardList, permission: 'audit.view' },
  { href: '/store-settings', label: 'إعدادات المتجر الإلكتروني', icon: Store, permission: 'store_settings.manage' },
  { href: '/settings', label: 'الإعدادات والنسخ', icon: Settings, permission: 'settings.view' },
];

export function DesktopSidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
      const isCollapsed = saved === '1';
      setCollapsed(isCollapsed);
      document.documentElement.dataset.sidebar = isCollapsed ? 'collapsed' : 'expanded';
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
        document.documentElement.dataset.sidebar = next ? 'collapsed' : 'expanded';
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const {
    shopName,
    currentUserName,
    userRole,
    isPlatformAdmin = false,
    can,
    features = { preparations: false, returns: true, delivery: false },
    isSupabaseConfigured,
    isAuthenticated,
    newOnlineOrdersCount,
    signOut,
  } = useShop();

  const visibleItems = NAV_ITEMS.filter(
    (item) => can(item.permission) && (!item.feature || features[item.feature])
  );
  const displayName = (currentUserName || '').trim() || 'المستخدم';

  return (
    <aside
      aria-label="التنقل الرئيسي"
      className={cn(
        'shafra-rail hidden lg:flex flex-col bg-surface text-ink border-l border-line h-screen sticky top-0 select-none no-print shrink-0 overflow-x-hidden transition-[width] duration-200 ease-out'
      )}
    >
      {/* Top brand + collapse toggle */}
      <div
        className={cn(
          'p-3 border-b border-divider flex items-center gap-2',
          collapsed ? 'flex-col justify-center' : 'justify-between'
        )}
      >
        <div className={cn('flex items-center gap-2.5 min-w-0', collapsed && 'justify-center')}>
          <div className="w-10 h-10 rounded-control bg-primary text-primary-fg flex items-center justify-center font-bold text-lg shrink-0">
            {shopName.replace(/^محل\s+/, '').trim().slice(0, 1) || 'ش'}
          </div>
          {!collapsed && (
            <div className="shafra-rail-label min-w-0">
              <h1 className="font-bold text-ink-strong text-sm truncate">{shopName}</h1>
              <p className="text-label text-ink-muted truncate">لوحة الإدارة</p>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
          title={collapsed ? 'توسيع القائمة الجانبية' : 'طي القائمة الجانبية'}
          className="inline-flex items-center justify-center w-9 h-9 rounded-control border border-line bg-transparent hover:bg-surface-alt text-ink-muted hover:text-ink-strong transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 shrink-0"
        >
          {collapsed ? (
            <PanelRightOpen strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          ) : (
            <PanelRightClose strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Navigation items */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden p-2 space-y-1">
        {isPlatformAdmin && (
          <Link
            href="/platform/shops"
            prefetch={true}
            title="الداشبوردات"
            aria-label="الداشبوردات"
            className={cn(
              'relative flex items-center h-10 rounded-control text-sm font-bold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 border border-primary/25 mb-1.5',
              collapsed ? 'justify-center px-0' : 'gap-3 px-3',
              pathname === '/platform' || pathname.startsWith('/platform/')
                ? 'bg-primary text-primary-fg'
                : 'bg-primary-tint/60 text-primary hover:bg-primary-tint'
            )}
          >
            <Building2 strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 shrink-0" />
            {!collapsed && <span className="shafra-rail-label flex-1 truncate">الداشبوردات</span>}
          </Link>
        )}
        {visibleItems.map((item) => {
          const isActive =
            pathname === item.href ||
            (item.href === '/products' && pathname.startsWith('/products/')) ||
            (item.href === '/categories' && pathname.startsWith('/categories/')) ||
            (item.href === '/employees' &&
              pathname.startsWith('/employees/') &&
              !pathname.startsWith('/employees/payroll')) ||
            (item.href === '/reports' && pathname.startsWith('/reports/')) ||
            (item.href === '/closing/monthly' && pathname.startsWith('/closing/monthly'));
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={true}
              title={item.label}
              aria-label={item.label}
              className={cn(
                'relative flex items-center h-10 rounded-control text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                collapsed ? 'justify-center px-0' : 'gap-3 px-3',
                isActive
                  ? 'bg-primary-tint text-primary font-bold'
                  : item.highlight
                  ? 'text-primary hover:bg-primary-tint/70'
                  : 'text-ink-muted hover:bg-surface-alt hover:text-ink-strong'
              )}
            >
              <Icon
                strokeWidth={ICON_TOKENS.strokeWidth}
                className={cn(
                  'w-5 h-5 shrink-0',
                  isActive || item.highlight ? 'text-primary' : 'text-current'
                )}
              />
              {!collapsed && (
                <span className="shafra-rail-label flex-1 truncate">{item.label}</span>
              )}
              {item.href === '/online-orders' && newOnlineOrdersCount > 0 && (
                <span
                  className={cn(
                    'min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center text-[10px] font-bold rounded-pill bg-primary text-primary-fg shrink-0',
                    collapsed && 'absolute top-1 left-1'
                  )}
                >
                  {newOnlineOrdersCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Bottom user info & sign out */}
      <div className="p-2.5 border-t border-divider space-y-2">
        <div
          className={cn('flex items-center gap-2.5', collapsed && 'justify-center')}
          title={`${displayName} (${ROLE_LABELS[userRole]}) — ${isSupabaseConfigured ? 'متصل بالسحابة' : 'وضع محلي'}`}
        >
          <div className="relative w-9 h-9 rounded-pill bg-primary-tint text-primary border border-line flex items-center justify-center font-bold text-sm shrink-0">
            {displayName.slice(0, 1) || 'م'}
            <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-pill bg-success border-2 border-surface" />
          </div>
          {!collapsed && (
            <div className="shafra-rail-label min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink-strong truncate">{displayName}</p>
              <p className="text-label text-ink-muted truncate">{ROLE_LABELS[userRole]}</p>
            </div>
          )}
        </div>

        {isSupabaseConfigured && isAuthenticated && (
          <button
            type="button"
            onClick={() => void signOut()}
            title="تسجيل الخروج"
            aria-label="تسجيل الخروج"
            className={cn(
              'w-full h-10 inline-flex items-center justify-center rounded-control border border-line bg-transparent hover:bg-surface-alt text-ink-muted hover:text-danger-text text-label font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
              !collapsed && 'gap-2 px-3'
            )}
          >
            <LogOut strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4 shrink-0" />
            {!collapsed && <span className="shafra-rail-label">تسجيل الخروج</span>}
          </button>
        )}
      </div>
    </aside>
  );
}
