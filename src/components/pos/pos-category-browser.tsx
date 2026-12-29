'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import {
  Search,
  Folder,
  FolderTree,
  ArrowRight,
  Package,
  X,
  ChevronLeft,
} from 'lucide-react';
import type { Product } from '@/lib/store/shop-store';
import {
  buildCategoryTree,
  filterCategoryTree,
  flattenCategoryTree,
  getCategoryPath,
  getCategorySubtreeIds,
  type Category,
  type CategoryTreeNode,
} from '@/lib/categories-tree';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { formatCurrency } from '@/lib/formatters';
import { ICON_TOKENS } from '@/lib/design-tokens';

export const POS_ALL_PRODUCTS_ID = '__all__';
export const POS_UNCATEGORIZED_ID = '__uncategorized__';

export interface BreadcrumbItem {
  id: string | null;
  name: string;
}

export interface PosCatalogData {
  effectiveCategories: Category[];
  tree: CategoryTreeNode[];
  rootNodes: CategoryTreeNode[];
  nodeById: Map<string, CategoryTreeNode>;
  productsByCategoryId: Map<string, Product[]>;
  uncategorizedCount: number;
  hasCategories: boolean;
  getBreadcrumb: (activeCategoryId: string | null) => BreadcrumbItem[];
  getProductPathLabel: (product: Product) => string;
  searchProducts: (query: string) => Product[];
  getBackTargetId: (activeCategoryId: string | null) => string | null;
}

export function preparePosCatalogData(
  products: Product[],
  categories: Category[]
): PosCatalogData {
  const hasCategories = categories.length > 0;
  const knownIds = new Set(categories.map((c) => c.id));

  const normalizedProducts: Product[] = [];
  let uncategorizedCount = 0;

  for (const p of products) {
    const hasValidCategory = Boolean(p.categoryId && knownIds.has(p.categoryId));
    if (hasCategories && !hasValidCategory) {
      uncategorizedCount += 1;
      normalizedProducts.push({
        ...p,
        categoryId: POS_UNCATEGORIZED_ID,
      });
    } else {
      normalizedProducts.push(p);
    }
  }

  const effectiveCategories: Category[] = hasCategories
    ? uncategorizedCount > 0
      ? [
          ...categories,
          {
            id: POS_UNCATEGORIZED_ID,
            name: 'بدون قسم',
            parentId: null,
            sortOrder: 999999,
          },
        ]
      : categories
    : [];

  const tree = hasCategories
    ? buildCategoryTree(effectiveCategories, normalizedProducts)
    : [];

  const nodeById = new Map<string, CategoryTreeNode>();
  const indexTree = (nodes: CategoryTreeNode[]) => {
    for (const node of nodes) {
      nodeById.set(node.id, node);
      if (node.children.length > 0) {
        indexTree(node.children);
      }
    }
  };
  indexTree(tree);

  const productsByCategoryId = new Map<string, Product[]>();
  for (let i = 0; i < products.length; i += 1) {
    const rawProduct = products[i];
    const normProduct = normalizedProducts[i];
    if (!normProduct.categoryId) continue;
    const list = productsByCategoryId.get(normProduct.categoryId) || [];
    list.push(rawProduct);
    productsByCategoryId.set(normProduct.categoryId, list);
  }

  const getProductPathLabel = (product: Product): string => {
    if (product.categoryId && knownIds.has(product.categoryId)) {
      const fullPath = getCategoryPath(categories, product.categoryId);
      if (fullPath) return fullPath;
    }
    if (hasCategories) return 'بدون قسم';
    return product.category || 'بدون قسم';
  };

  const getBreadcrumb = (activeCategoryId: string | null): BreadcrumbItem[] => {
    const rootItem: BreadcrumbItem = { id: null, name: 'كل الأقسام' };
    if (!activeCategoryId) return [rootItem];
    if (activeCategoryId === POS_ALL_PRODUCTS_ID) {
      return [rootItem, { id: POS_ALL_PRODUCTS_ID, name: 'كل الأصناف' }];
    }

    const byId = new Map(effectiveCategories.map((c) => [c.id, c]));
    const chain: BreadcrumbItem[] = [];
    const visited = new Set<string>();
    let curId: string | null = activeCategoryId;
    let depth = 0;

    while (curId && depth < 12) {
      if (visited.has(curId)) break;
      visited.add(curId);
      const cat = byId.get(curId);
      if (!cat) break;
      chain.unshift({ id: cat.id, name: cat.name });
      curId = cat.parentId ?? null;
      depth += 1;
    }

    return [rootItem, ...chain];
  };

  const getBackTargetId = (activeCategoryId: string | null): string | null => {
    if (!activeCategoryId || activeCategoryId === POS_ALL_PRODUCTS_ID) {
      return null;
    }
    const node = nodeById.get(activeCategoryId);
    return node?.parentId ?? null;
  };

  const searchProducts = (rawQuery: string): Product[] => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return products;

    const matchedCategoryIds = new Set<string>();
    if (hasCategories) {
      const filteredTree = filterCategoryTree(tree, q);
      const matchedFlat = flattenCategoryTree(filteredTree);
      for (const opt of matchedFlat) {
        if (
          opt.name.toLowerCase().includes(q) ||
          opt.path.toLowerCase().includes(q)
        ) {
          for (const subId of getCategorySubtreeIds(effectiveCategories, opt.id)) {
            matchedCategoryIds.add(subId);
          }
        }
      }
    }

    return products.filter((p, idx) => {
      const normCatId = normalizedProducts[idx].categoryId;
      const pathLabel = getProductPathLabel(p).toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.category && p.category.toLowerCase().includes(q)) ||
        pathLabel.includes(q) ||
        Boolean(normCatId && matchedCategoryIds.has(normCatId))
      );
    });
  };

  return {
    effectiveCategories,
    tree,
    rootNodes: tree,
    nodeById,
    productsByCategoryId,
    uncategorizedCount,
    hasCategories,
    getBreadcrumb,
    getProductPathLabel,
    searchProducts,
    getBackTargetId,
  };
}

export interface PosCategoryBrowserProps {
  products: Product[];
  categories: Category[];
  onAddProduct: (product: Product) => void;
  activeCategoryId: string | null;
  onActiveCategoryChange: (id: string | null) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  canViewCategories: boolean;
}

export function PosCategoryBrowser({
  products,
  categories,
  onAddProduct,
  activeCategoryId,
  onActiveCategoryChange,
  searchQuery,
  onSearchQueryChange,
  canViewCategories,
}: PosCategoryBrowserProps) {
  const catalog = useMemo(
    () => preparePosCatalogData(products, categories),
    [products, categories]
  );

  const trimmedQuery = searchQuery.trim();
  const isSearching = trimmedQuery.length > 0;

  const searchResults = useMemo(
    () => (isSearching ? catalog.searchProducts(trimmedQuery) : []),
    [catalog, isSearching, trimmedQuery]
  );

  const renderProductCard = (p: Product, categoryLabel: string) => {
    const isOut = p.currentStock <= 0;
    const isLow = !isOut && p.currentStock <= p.minStockAlert;

    return (
      <button
        key={p.id}
        type="button"
        disabled={isOut}
        onClick={() => {
          if (!isOut) onAddProduct(p);
        }}
        className={`group text-right bg-surface p-3.5 rounded-2xl border transition-all flex flex-col justify-between select-none ${
          isOut
            ? 'border-danger-border/60 opacity-65 cursor-not-allowed'
            : 'border-line hover:border-flame hover:shadow-card cursor-pointer active:scale-95'
        }`}
      >
        <div className="w-full">
          <div className="flex items-center justify-between gap-1 mb-1">
            <span className="text-[10px] font-semibold text-ink-muted truncate">
              {categoryLabel}
            </span>
            {isOut ? (
              <span className="text-[10px] bg-danger-bg text-danger-text border border-danger-border font-bold px-1.5 py-0.5 rounded-full shrink-0">
                نفد المخزون (0)
              </span>
            ) : isLow ? (
              <span className="text-[10px] bg-warning-bg text-warning border border-warning-border font-bold px-1.5 py-0.5 rounded-full shrink-0">
                مخزون: {p.currentStock}
              </span>
            ) : (
              <span className="text-[10px] text-ink-muted font-mono shrink-0">
                متاح: {p.currentStock}
              </span>
            )}
          </div>
          <h4 className="text-xs sm:text-sm font-bold text-ink-strong line-clamp-2 leading-tight">
            {p.name}
          </h4>
        </div>
        <div className="mt-3 w-full flex items-center justify-between pt-2 border-t border-divider">
          <span className="text-xs sm:text-sm font-black text-danger-text dark:text-flame">
            {formatCurrency(p.salePrice)}
          </span>
          <span className="w-7 h-7 rounded-lg bg-flame/15 dark:bg-abyssal border border-flame/40 text-abyssal dark:text-flame flex items-center justify-center font-bold text-base group-hover:bg-primary group-hover:text-primary-fg transition-colors">
            +
          </span>
        </div>
      </button>
    );
  };

  const renderCategoryCard = (node: CategoryTreeNode) => (
    <Card
      key={node.id}
      role="button"
      tabIndex={0}
      onClick={() => onActiveCategoryChange(node.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onActiveCategoryChange(node.id);
        }
      }}
      className="p-3.5 rounded-2xl border border-line bg-surface hover:border-flame hover:shadow-card cursor-pointer transition-all active:scale-95 flex flex-col justify-between gap-2 select-none"
    >
      <div className="flex items-start justify-between gap-2">
        <span className="w-9 h-9 rounded-xl bg-primary-tint text-primary flex items-center justify-center shrink-0">
          <Folder strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
        </span>
        <div className="flex flex-col items-end gap-0.5 shrink-0">
          <Badge variant="default" className="text-[10px] font-mono">
            {node.ownProductCount}
          </Badge>
          {node.descendantProductCount > 0 && (
            <span className="text-[10px] font-mono text-ink-muted">
              +{node.descendantProductCount} فرعي
            </span>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <h4 className="text-xs sm:text-sm font-bold text-ink-strong truncate" title={node.path}>
          {node.name}
        </h4>
        {node.children.length > 0 && (
          <p className="text-[10px] text-ink-muted mt-0.5">
            {node.children.length} قسم فرعي
          </p>
        )}
      </div>
    </Card>
  );

  // الحالة 0: لا توجد أقسام في المتجر بعد -> الشبكة المسطحة الحالية + تلميح للأدمن
  if (!catalog.hasCategories) {
    const flatFiltered = isSearching ? searchResults : products;
    return (
      <div className="space-y-3">
        <div className="relative">
          <Search
            strokeWidth={ICON_TOKENS.strokeWidth}
            className="w-5 h-5 text-ink-muted absolute right-3.5 top-3 pointer-events-none"
          />
          <Input
            type="text"
            placeholder="ابحث بالاسم أو الباركود أو القسم..."
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            className="pr-11 pl-10"
          />
          {isSearching && (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              aria-label="مسح البحث"
              className="absolute left-3 top-3 text-ink-muted hover:text-ink-strong"
            >
              <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
            </button>
          )}
        </div>

        {canViewCategories && (
          <div className="p-2.5 rounded-xl bg-info-bg border border-info-border text-xs text-ink flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <FolderTree
                strokeWidth={ICON_TOKENS.strokeWidth}
                className="w-4 h-4 text-info shrink-0"
              />
              <span>لا توجد أقسام مضافة بعد. يمكنك تنظيم شجرة الأقسام لتسهيل البيع.</span>
            </span>
            <Link
              href="/categories"
              className="font-bold text-primary hover:underline shrink-0"
            >
              الأقسام والأصناف
            </Link>
          </div>
        )}

        {flatFiltered.length === 0 ? (
          <div className="p-8 rounded-2xl bg-surface border border-line text-center text-xs text-ink-muted space-y-2">
            <p className="font-bold text-ink-strong">
              {products.length === 0
                ? 'لا توجد منتجات مسجلة في هذا المتجر حتى الآن'
                : 'لا توجد منتجات مطابقة للبحث'}
            </p>
            <p>أضف منتجات من صفحة المنتجات أو عبر فاتورة توريد من الموردين للبدء في البيع.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[600px] overflow-y-auto p-1">
            {flatFiltered.map((p) => renderProductCard(p, p.category || 'بدون قسم'))}
          </div>
        )}
      </div>
    );
  }

  const activeNode =
    activeCategoryId && activeCategoryId !== POS_ALL_PRODUCTS_ID
      ? catalog.nodeById.get(activeCategoryId) || null
      : null;

  const isViewingAllProducts = activeCategoryId === POS_ALL_PRODUCTS_ID;
  const effectiveActiveId =
    isViewingAllProducts || activeNode ? activeCategoryId : null;

  const breadcrumbItems = catalog.getBreadcrumb(effectiveActiveId);
  const directProducts = activeNode
    ? catalog.productsByCategoryId.get(activeNode.id) || []
    : [];
  const childCategories = activeNode ? activeNode.children : [];

  return (
    <div className="space-y-3">
      {/* شريط البحث */}
      <div className="relative">
        <Search
          strokeWidth={ICON_TOKENS.strokeWidth}
          className="w-5 h-5 text-ink-muted absolute right-3.5 top-3 pointer-events-none"
        />
        <Input
          type="text"
          placeholder="ابحث بالاسم أو الباركود أو القسم..."
          value={searchQuery}
          onChange={(e) => onSearchQueryChange(e.target.value)}
          className="pr-11 pl-10"
        />
        {isSearching && (
          <button
            type="button"
            onClick={() => onSearchQueryChange('')}
            aria-label="مسح البحث"
            className="absolute left-3 top-3 text-ink-muted hover:text-ink-strong"
          >
            <X strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* الحالة 1: البحث (يتجاهل القسم النشط ويعرض كل النتائج مع المسار الكامل) */}
      {isSearching ? (
        searchResults.length === 0 ? (
          <div className="p-8 rounded-2xl bg-surface border border-line text-center text-xs text-ink-muted space-y-1.5">
            <p className="font-bold text-ink-strong">لا توجد نتائج مطابقة للبحث</p>
            <p>جرّب اسماً آخر أو امسح البحث للعودة إلى تصفح الأقسام.</p>
          </div>
        ) : (
          <div className="space-y-2 max-h-[600px] overflow-y-auto p-1">
            {searchResults.map((p) => {
              const isOut = p.currentStock <= 0;
              const isLow = !isOut && p.currentStock <= p.minStockAlert;
              const fullPath = catalog.getProductPathLabel(p);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={isOut}
                  onClick={() => {
                    if (!isOut) onAddProduct(p);
                  }}
                  className={`w-full text-right bg-surface p-3 rounded-xl border transition-all flex items-center justify-between gap-3 ${
                    isOut
                      ? 'border-danger-border/60 opacity-65 cursor-not-allowed'
                      : 'border-line hover:border-flame hover:shadow-card cursor-pointer'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <h4 className="text-xs sm:text-sm font-bold text-ink-strong truncate">
                      {p.name}
                    </h4>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <Badge variant="default" className="text-[10px]">
                        {fullPath}
                      </Badge>
                      {p.barcode && (
                        <span className="text-[10px] font-mono text-ink-muted">
                          {p.barcode}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-left">
                      <p className="text-xs sm:text-sm font-black text-danger-text dark:text-flame">
                        {formatCurrency(p.salePrice)}
                      </p>
                      {isOut ? (
                        <span className="text-[10px] font-bold text-danger-text">
                          نفد المخزون (0)
                        </span>
                      ) : isLow ? (
                        <span className="text-[10px] font-bold text-warning">
                          مخزون: {p.currentStock}
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono text-ink-muted">
                          متاح: {p.currentStock}
                        </span>
                      )}
                    </div>
                    <span className="w-7 h-7 rounded-lg bg-flame/15 dark:bg-abyssal border border-flame/40 text-abyssal dark:text-flame flex items-center justify-center font-bold text-base">
                      +
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )
      ) : effectiveActiveId === null ? (
        /* الحالة 2: الجذر (كل الأصناف + الأقسام الرئيسية) */
        products.length === 0 ? (
          <div className="p-8 rounded-2xl bg-surface border border-line text-center text-xs text-ink-muted space-y-2">
            <p className="font-bold text-ink-strong">
              لا توجد منتجات مسجلة في هذا المتجر حتى الآن
            </p>
            <p>أضف منتجات من صفحة المنتجات أو عبر فاتورة توريد من الموردين للبدء في البيع.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[600px] overflow-y-auto p-1">
            <Card
              role="button"
              tabIndex={0}
              onClick={() => onActiveCategoryChange(POS_ALL_PRODUCTS_ID)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onActiveCategoryChange(POS_ALL_PRODUCTS_ID);
                }
              }}
              className="p-3.5 rounded-2xl border border-primary/40 bg-primary-tint hover:border-primary hover:shadow-card cursor-pointer transition-all active:scale-95 flex flex-col justify-between gap-2 select-none"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="w-9 h-9 rounded-xl bg-primary text-primary-fg flex items-center justify-center shrink-0">
                  <Package strokeWidth={ICON_TOKENS.strokeWidth} className="w-4 h-4" />
                </span>
                <Badge variant="info" className="text-[10px] font-mono">
                  {products.length}
                </Badge>
              </div>
              <div className="min-w-0">
                <h4 className="text-xs sm:text-sm font-black text-primary truncate">
                  كل الأصناف
                </h4>
                <p className="text-[10px] text-ink-muted mt-0.5">
                  عرض جميع المنتجات دفعة واحدة
                </p>
              </div>
            </Card>

            {catalog.rootNodes.map((node) => renderCategoryCard(node))}
          </div>
        )
      ) : (
        /* الحالة 3: داخل قسم محدد أو «كل الأصناف» */
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                onActiveCategoryChange(catalog.getBackTargetId(effectiveActiveId))
              }
              className="shrink-0"
            >
              <ArrowRight strokeWidth={ICON_TOKENS.strokeWidth} className="w-3.5 h-3.5" />
              <span>رجوع</span>
            </Button>

            <nav
              aria-label="مسار القسم"
              className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap py-1 text-xs min-w-0 flex-1"
            >
              {breadcrumbItems.map((item, idx) => {
                const isLast = idx === breadcrumbItems.length - 1;
                return (
                  <React.Fragment key={item.id ?? '__root__'}>
                    {idx > 0 && (
                      <ChevronLeft
                        strokeWidth={ICON_TOKENS.strokeWidth}
                        className="w-3.5 h-3.5 text-ink-muted shrink-0"
                      />
                    )}
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => onActiveCategoryChange(item.id)}
                      className={`shrink-0 ${
                        isLast
                          ? 'font-bold text-ink-strong cursor-default'
                          : 'font-semibold text-primary hover:underline cursor-pointer'
                      }`}
                    >
                      {item.name}
                    </button>
                  </React.Fragment>
                );
              })}
            </nav>
          </div>

          <div className="max-h-[600px] overflow-y-auto p-1 space-y-4">
            {isViewingAllProducts ? (
              products.length === 0 ? (
                <div className="p-8 rounded-2xl bg-surface border border-line text-center text-xs text-ink-muted">
                  لا توجد منتجات مسجلة في هذا المتجر حتى الآن
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {products.map((p) =>
                    renderProductCard(p, catalog.getProductPathLabel(p))
                  )}
                </div>
              )
            ) : childCategories.length === 0 && directProducts.length === 0 ? (
              <div className="p-8 rounded-2xl bg-surface border border-line text-center text-xs text-ink-muted space-y-1.5">
                <p className="font-bold text-ink-strong">
                  هذا القسم لا يحتوي على أصناف أو أقسام فرعية حالياً
                </p>
                <p>اختر قسماً آخر أو استخدم شريط البحث للوصول السريع.</p>
              </div>
            ) : (
              <>
                {childCategories.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {childCategories.map((child) => renderCategoryCard(child))}
                  </div>
                )}

                {directProducts.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {directProducts.map((p) =>
                      renderProductCard(p, activeNode?.name || 'بدون قسم')
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
