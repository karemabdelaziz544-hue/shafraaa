'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, m } from 'framer-motion';
import { Home, ShoppingCart, Package, Vault, Menu, X, ChevronLeft } from 'lucide-react';
import { cn } from '@/components/ui/button';
import {
  NAV_SECTIONS,
  getActiveSectionId,
  getDefaultSectionOpenState,
  isNavItemActive,
  readStoredSidebarSections,
  writeStoredSidebarSections,
} from './desktop-sidebar';
import { useShop } from '@/lib/store/shop-store';
import type { PermissionKey } from '@/lib/rbac';
import {
  MODAL_BACKDROP_TRANSITION,
  MOTION_DISTANCES,
  MOTION_DURATIONS,
  MOTION_EASINGS,
} from '@/lib/motion';
import { ICON_TOKENS } from '@/lib/design-tokens';

export function MobileBottomNav() {
  const pathname = usePathname();
  const {
    userId,
    userEmail,
    can,
    features = { preparations: false, returns: true, delivery: false },
    newOnlineOrdersCount,
  } = useShop();
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);

  const quickNav: Array<{
    href: string;
    label: string;
    icon: typeof Home;
    permission: PermissionKey;
    highlight?: boolean;
  }> = [
    { href: '/', label: 'الرئيسية', icon: Home, permission: 'dashboard.view' },
    { href: '/sales/new', label: 'بيع جديد', icon: ShoppingCart, permission: 'pos.view', highlight: true },
    { href: '/products', label: 'المنتجات', icon: Package, permission: 'products.view' },
    { href: '/drawer', label: 'الدرج', icon: Vault, permission: 'drawer.view' },
  ];

  const userKey = userId || userEmail || 'local';
  const visibleQuickNav = quickNav.filter((item) => can(item.permission));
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

  return (
    <>
      {/* Mobile drawer sheet */}
      <AnimatePresence>
        {isMoreMenuOpen && (
          <m.div
            key="mobile-drawer-backdrop"
            initial={MODAL_BACKDROP_TRANSITION.initial}
            animate={MODAL_BACKDROP_TRANSITION.animate}
            exit={MODAL_BACKDROP_TRANSITION.exit}
            transition={MODAL_BACKDROP_TRANSITION.transition}
            className="fixed inset-0 z-40 bg-abyssal/60 backdrop-blur-sm lg:hidden flex flex-col justify-end"
            onClick={() => setIsMoreMenuOpen(false)}
          >
            <m.div
              key="mobile-drawer-sheet"
              initial={{ opacity: 0, y: MOTION_DISTANCES.sheetSlideY }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: MOTION_DISTANCES.sheetSlideY }}
              transition={{
                duration: MOTION_DURATIONS.modal,
                ease: MOTION_EASINGS.standard,
              }}
              className="bg-surface text-ink rounded-t-card border-t border-line p-5 shadow-elevated dark:shadow-none max-h-[75vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-divider">
                <h3 className="font-bold text-ink-strong text-base">الأقسام المتاحة لك</h3>
                <button
                  type="button"
                  onClick={() => setIsMoreMenuOpen(false)}
                  aria-label="إغلاق القائمة"
                  className="inline-flex items-center justify-center w-10 h-10 rounded-control text-ink-muted hover:text-ink-strong hover:bg-surface-alt focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                  <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5" />
                </button>
              </div>
              <div className="pb-6">
                {visibleSections.map((section, idx) => {
                  const isOpen =
                    section.id === activeSectionId || Boolean(openSections[section.id]);
                  const sectionContentId = `mobile-sidebar-section-${section.id}`;
                  return (
                    <div
                      key={section.id}
                      data-mobile-sidebar-section={section.id}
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
                        <div id={sectionContentId} className="mt-1 grid grid-cols-2 gap-2">
                          {section.items.map((item) => {
                            const Icon = item.icon;
                            const isActive = isNavItemActive(pathname, item.href);
                            return (
                              <Link
                                key={item.href}
                                href={item.href}
                                prefetch={true}
                                onClick={() => setIsMoreMenuOpen(false)}
                                className={cn(
                                  'flex items-center gap-2.5 p-3 rounded-control text-sm font-semibold border transition-colors duration-150',
                                  isActive
                                    ? 'bg-primary border-primary text-primary-fg font-bold'
                                    : 'bg-surface-alt border-line text-ink hover:bg-primary-tint hover:text-primary'
                                )}
                              >
                                <Icon
                                  strokeWidth={ICON_TOKENS.strokeWidth}
                                  className={cn(
                                    'w-4 h-4 shrink-0',
                                    isActive ? 'text-primary-fg' : 'text-primary'
                                  )}
                                />
                                <span className="flex-1 truncate">{item.label}</span>
                                {item.href === '/online-orders' && newOnlineOrdersCount > 0 && (
                                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-pill bg-surface text-primary shrink-0">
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
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>

      {/* Fixed mobile bottom bar */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-surface/95 backdrop-blur-md border-t border-line px-2 py-1 flex items-center justify-around h-16 select-none no-print">
        {visibleQuickNav.map((item) => {
          const isActive = pathname === item.href;
          const Icon = item.icon;

          if (item.highlight) {
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={true}
                className="relative -top-3 flex flex-col items-center group"
              >
                <div className="w-12 h-12 rounded-pill bg-primary text-primary-fg shadow-accent dark:shadow-none flex items-center justify-center transition-transform duration-150 active:scale-95 border-2 border-surface">
                  <Icon strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5" />
                </div>
                <span className="text-[11px] font-bold text-ink-strong mt-0.5">{item.label}</span>
              </Link>
            );
          }

          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={true}
              className={cn(
                'flex flex-col items-center justify-center flex-1 h-full py-1 rounded-control transition-colors duration-150',
                isActive ? 'text-primary font-bold bg-primary-tint' : 'text-ink-muted hover:text-ink-strong'
              )}
            >
              <Icon
                strokeWidth={ICON_TOKENS.strokeWidth}
                className={cn('w-5 h-5 mb-0.5', isActive ? 'text-primary' : '')}
              />
              <span className="text-[10px] truncate">{item.label}</span>
            </Link>
          );
        })}

        <button
          type="button"
          onClick={() => setIsMoreMenuOpen(!isMoreMenuOpen)}
          className="flex flex-col items-center justify-center flex-1 h-full py-1 rounded-control transition-colors duration-150 text-ink-muted hover:text-ink-strong"
        >
          <Menu strokeWidth={ICON_TOKENS.strokeWidth} className="w-5 h-5 mb-0.5" />
          <span className="text-[10px]">المزيد</span>
        </button>
      </nav>
    </>
  );
}
