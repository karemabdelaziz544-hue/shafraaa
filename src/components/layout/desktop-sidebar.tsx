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
  ChevronLeft,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/components/ui/button';
import { useShop } from '@/lib/store/shop-store';
import { ROLE_LABELS, type PermissionKey } from '@/lib/rbac';
import type { BusinessFeatures } from '@/lib/business-types';
import { ICON_TOKENS } from '@/lib/design-tokens';

const SIDEBAR_STORAGE_KEY = 'shafra_sidebar_collapsed';
export const SIDEBAR_SECTIONS_STORAGE_KEY = 'shafraaa.sidebar.sections';

export interface NavItemConfig {
  href: string;
  label: string;
  icon: LucideIcon;
  permission: PermissionKey;
  feature?: keyof BusinessFeatures;
  highlight?: boolean;
}

export interface NavSectionConfig {
  id: string;
  title: string;
  defaultOpen?: boolean;
  items: NavItemConfig[];
}

export const NAV_SECTIONS: NavSectionConfig[] = [
  {
    id: 'daily-ops',
    title: 'التشغيل اليومي',
    defaultOpen: true,
    items: [
      { href: '/', label: 'الرئيسية', icon: Home, permission: 'dashboard.view' },
      { href: '/sales/new', label: 'فاتورة بيع (POS)', icon: ShoppingCart, permission: 'pos.view', highlight: true },
      { href: '/online-orders', label: 'الطلبات الأونلاين', icon: ShoppingBag, permission: 'online_orders.view' },
      { href: '/delivery', label: 'الدليفري', icon: Bike, permission: 'delivery.view', feature: 'delivery' },
      { href: '/sales', label: 'سجل الفواتير', icon: ScrollText, permission: 'sales.view' },
    ],
  },
  {
    id: 'products-inventory',
    title: 'المنتجات والمخزون',
    items: [
      { href: '/products', label: 'المنتجات والأسعار', icon: Package, permission: 'products.view' },
      { href: '/categories', label: 'الأقسام والأصناف', icon: FolderTree, permission: 'categories.view' },
      { href: '/preparations', label: 'التجهيزات', icon: UtensilsCrossed, permission: 'preparations.manage', feature: 'preparations' },
      { href: '/inventory', label: 'المخزون والجرد', icon: Boxes, permission: 'inventory.view' },
      { href: '/inventory/damaged', label: 'الهالك والتوالف', icon: AlertOctagon, permission: 'inventory.view' },
      { href: '/import', label: 'استيراد شيت إكسيل', icon: FileSpreadsheet, permission: 'import.view' },
    ],
  },
  {
    id: 'parties',
    title: 'الأطراف',
    items: [
      { href: '/customers', label: 'العملاء والديون', icon: Users, permission: 'customers.view' },
      { href: '/suppliers', label: 'الموردين والمشتريات', icon: Truck, permission: 'suppliers.view' },
    ],
  },
  {
    id: 'money-closing',
    title: 'الفلوس والإقفال',
    items: [
      { href: '/expenses', label: 'المصروفات', icon: Receipt, permission: 'expenses.view' },
      { href: '/withdrawals', label: 'مسحوبات المالك', icon: WalletCards, permission: 'withdrawals.view' },
      { href: '/drawer', label: 'تقفيل الدرج اليومي', icon: Vault, permission: 'drawer.view' },
      { href: '/closing/daily', label: 'الإقفال اليومي', icon: CalendarCheck, permission: 'closing.view' },
      { href: '/closing/monthly', label: 'الإقفال الشهري', icon: CalendarRange, permission: 'closing.view' },
      { href: '/reports', label: 'التقارير والأرباح', icon: BarChart3, permission: 'reports.view' },
    ],
  },
  {
    id: 'team',
    title: 'الفريق',
    items: [
      { href: '/employees', label: 'الموظفون والرواتب', icon: UserCheck, permission: 'employees.view' },
      { href: '/employees/payroll', label: 'كشف الرواتب الشهري', icon: Banknote, permission: 'employees.view' },
      { href: '/users', label: 'المستخدمون والصلاحيات', icon: ShieldCheck, permission: 'users.manage' },
    ],
  },
  {
    id: 'system',
    title: 'النظام',
    items: [
      { href: '/store-settings', label: 'إعدادات المتجر الإلكتروني', icon: Store, permission: 'store_settings.manage' },
      { href: '/settings', label: 'الإعدادات والنسخ', icon: Settings, permission: 'settings.view' },
      { href: '/audit-log', label: 'سجل التدقيق', icon: ClipboardList, permission: 'audit.view' },
    ],
  },
];

export const NAV_ITEMS: NavItemConfig[] = NAV_SECTIONS.flatMap((section) => section.items);

export function isNavItemActive(pathname: string, href: string): boolean {
  return (
    pathname === href ||
    (href === '/products' && pathname.startsWith('/products/')) ||
    (href === '/categories' && pathname.startsWith('/categories/')) ||
    (href === '/employees' &&
      pathname.startsWith('/employees/') &&
      !pathname.startsWith('/employees/payroll')) ||
    (href === '/reports' && pathname.startsWith('/reports/')) ||
    (href === '/closing/monthly' && pathname.startsWith('/closing/monthly'))
  );
}

export function getActiveSectionId(
  pathname: string,
  sections: NavSectionConfig[] = NAV_SECTIONS
): string | null {
  for (const section of sections) {
    if (section.items.some((item) => isNavItemActive(pathname, item.href))) {
      return section.id;
    }
  }
  return null;
}

export function getDefaultSectionOpenState(
  activeSectionId: string | null
): Record<string, boolean> {
  const state: Record<string, boolean> = {};
  for (const section of NAV_SECTIONS) {
    state[section.id] = Boolean(section.defaultOpen) || section.id === activeSectionId;
  }
  return state;
}

export function readStoredSidebarSections(
  userKey: string,
  activeSectionId: string | null
): Record<string, boolean> {
  const state = getDefaultSectionOpenState(activeSectionId);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const maybeUserMap = parsed[userKey];
          const source =
            maybeUserMap && typeof maybeUserMap === 'object' ? maybeUserMap : parsed;
          for (const section of NAV_SECTIONS) {
            if (typeof source[section.id] === 'boolean') {
              state[section.id] = source[section.id];
            }
          }
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  if (activeSectionId) {
    state[activeSectionId] = true;
  }
  return state;
}

export function writeStoredSidebarSections(
  userKey: string,
  state: Record<string, boolean>
): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      let root: Record<string, unknown> = {};
      const raw = window.localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          root = { ...parsed };
        }
      }
      root[userKey] = state;
      window.localStorage.setItem(SIDEBAR_SECTIONS_STORAGE_KEY, JSON.stringify(root));
    }
  } catch {
    // ignore storage errors
  }
}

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
    userId,
    userEmail,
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

  const userKey = userId || userEmail || 'local';
  const visibleSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter(
      (item) => can(item.permission) && (!item.feature || features[item.feature])
    ),
  })).filter((section) => section.items.length > 0);
  const activeSectionId = getActiveSectionId(pathname, visibleSections);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() =>
    getDefaultSectionOpenState(activeSectionId)
  );

  useEffect(() => {
    setOpenSections(readStoredSidebarSections(userKey, activeSectionId));
  }, [userKey, activeSectionId]);

  const toggleSection = (sectionId: string) => {
    setOpenSections((prev) => {
      const next = { ...prev, [sectionId]: !prev[sectionId] };
      writeStoredSidebarSections(userKey, next);
      return next;
    });
  };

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

      {/* Navigation items grouped into collapsible sections */}
      <nav className="flex-1 overflow-y-auto overflow-x-hidden p-2">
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
        {visibleSections.map((section, idx) => {
          const isOpen = section.id === activeSectionId || Boolean(openSections[section.id]);
          const sectionContentId = `sidebar-section-${section.id}`;

          if (collapsed) {
            return (
              <div
                key={section.id}
                data-sidebar-section={section.id}
                className={cn(idx > 0 && 'mt-2 pt-2 border-t border-divider', 'space-y-1')}
              >
                {section.items.map((item) => {
                  const isActive = isNavItemActive(pathname, item.href);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      prefetch={true}
                      title={item.label}
                      aria-label={item.label}
                      className={cn(
                        'relative flex items-center justify-center h-10 px-0 rounded-control text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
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
                      {item.href === '/online-orders' && newOnlineOrdersCount > 0 && (
                        <span className="min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center text-[10px] font-bold rounded-pill bg-primary text-primary-fg shrink-0 absolute top-1 left-1">
                          {newOnlineOrdersCount}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          }

          return (
            <div
              key={section.id}
              data-sidebar-section={section.id}
              className={idx > 0 ? 'mt-3' : undefined}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={sectionContentId}
                onClick={() => toggleSection(section.id)}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-black tracking-wide text-ink-muted hover:text-ink-strong transition-colors"
              >
                <span>{section.title}</span>
                <ChevronLeft
                  strokeWidth={ICON_TOKENS.strokeWidth}
                  className={cn(
                    'w-3.5 h-3.5 shrink-0 transition-transform duration-150',
                    isOpen && '-rotate-90'
                  )}
                />
              </button>
              {isOpen && (
                <div id={sectionContentId} className="mt-1 space-y-1">
                  {section.items.map((item) => {
                    const isActive = isNavItemActive(pathname, item.href);
                    const Icon = item.icon;

                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        prefetch={true}
                        title={item.label}
                        aria-label={item.label}
                        className={cn(
                          'relative flex items-center h-10 rounded-control text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 gap-3 px-3',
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
                        <span className="shafra-rail-label flex-1 truncate">{item.label}</span>
                        {item.href === '/online-orders' && newOnlineOrdersCount > 0 && (
                          <span className="min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center text-[10px] font-bold rounded-pill bg-primary text-primary-fg shrink-0">
                            {newOnlineOrdersCount}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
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
