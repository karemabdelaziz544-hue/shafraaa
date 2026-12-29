export const MAX_CATEGORY_TREE_DEPTH = 10;
export const CATEGORY_PATH_SEPARATOR = ' › ';

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
}

export interface CategoryProductRef {
  id: string;
  categoryId?: string | null;
  category?: string | null;
  deletedAt?: string | null;
}

export interface CategoryTreeNode extends Category {
  depth: number;
  path: string;
  ownProductCount: number;
  descendantProductCount: number;
  totalProductCount: number;
  children: CategoryTreeNode[];
}

export interface FlatCategoryOption {
  id: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
  depth: number;
  path: string;
  indentedLabel: string;
  ownProductCount: number;
  totalProductCount: number;
}

export function normalizeCategoryName(name: string | null | undefined): string {
  return (name || '').trim().toLowerCase();
}

export function sortCategories(categories: Category[]): Category[] {
  return [...categories].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 100) - (b.sortOrder ?? 100);
    if (orderDiff !== 0) return orderDiff;
    return (a.name || '').localeCompare(b.name || '', 'ar');
  });
}

export function getCategoryPath(
  categories: Category[],
  id: string | null | undefined
): string {
  if (!id) return '';
  const byId = new Map(categories.map((c) => [c.id, c]));
  const parts: string[] = [];
  const visited = new Set<string>();
  let curId: string | null = id;
  let depth = 0;

  while (curId && depth < MAX_CATEGORY_TREE_DEPTH) {
    if (visited.has(curId)) break;
    visited.add(curId);
    const node = byId.get(curId);
    if (!node) break;
    parts.unshift(node.name);
    curId = node.parentId ?? null;
    depth += 1;
  }

  return parts.join(CATEGORY_PATH_SEPARATOR);
}

export function getCategorySubtreeIds(
  categories: Category[],
  rootId: string | null | undefined
): string[] {
  if (!rootId) return [];
  const byId = new Map(categories.map((c) => [c.id, c]));
  if (!byId.has(rootId)) return [];

  const childrenMap = new Map<string, string[]>();
  for (const cat of categories) {
    if (cat.parentId) {
      const list = childrenMap.get(cat.parentId) || [];
      list.push(cat.id);
      childrenMap.set(cat.parentId, list);
    }
  }

  const result: string[] = [];
  const visited = new Set<string>();
  const queue: string[] = [rootId];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    result.push(cur);
    const kids = childrenMap.get(cur);
    if (kids) {
      for (const kid of kids) {
        if (!visited.has(kid)) queue.push(kid);
      }
    }
  }

  return result;
}

export function getSubtreeMaxDepth(categories: Category[], rootId: string): number {
  const childrenMap = new Map<string, string[]>();
  for (const cat of categories) {
    if (cat.parentId) {
      const list = childrenMap.get(cat.parentId) || [];
      list.push(cat.id);
      childrenMap.set(cat.parentId, list);
    }
  }

  const visited = new Set<string>();
  const dfs = (id: string, depth: number): number => {
    if (visited.has(id) || depth > MAX_CATEGORY_TREE_DEPTH + 10) return 0;
    visited.add(id);
    const kids = childrenMap.get(id) || [];
    if (kids.length === 0) return 0;
    let maxChild = 0;
    for (const kid of kids) {
      const d = 1 + dfs(kid, depth + 1);
      if (d > maxChild) maxChild = d;
    }
    return maxChild;
  };

  return dfs(rootId, 0);
}

export function checkCategoryMoveValidity(
  categories: Category[],
  categoryId: string,
  nextParentId: string | null | undefined
): { valid: boolean; reason?: string } {
  const targetParentId = nextParentId || null;
  if (!targetParentId) {
    return { valid: true };
  }

  if (targetParentId === categoryId) {
    return { valid: false, reason: 'لا يمكن جعل القسم أباً لنفسه.' };
  }

  const byId = new Map(categories.map((c) => [c.id, c]));
  if (!byId.has(targetParentId)) {
    return { valid: false, reason: 'القسم الأب غير موجود.' };
  }

  // Walk ancestors from targetParentId to detect cycles and compute ancestor depth
  const visited = new Set<string>();
  let curId: string | null = targetParentId;
  let ancestorDepth = 0;

  while (curId) {
    if (curId === categoryId) {
      return {
        valid: false,
        reason: 'لا يمكن نقل القسم داخل نفسه أو داخل أحد أقسامه الفرعية.',
      };
    }
    if (visited.has(curId)) {
      return { valid: false, reason: 'تم اكتشاف دورة مغلقة في شجرة الأقسام.' };
    }
    visited.add(curId);
    ancestorDepth += 1;
    if (ancestorDepth + 1 > MAX_CATEGORY_TREE_DEPTH) {
      return {
        valid: false,
        reason: `لا يمكن تجاوز الحد الأقصى لعمق شجرة الأقسام (${MAX_CATEGORY_TREE_DEPTH} مستويات).`,
      };
    }
    curId = byId.get(curId)?.parentId ?? null;
  }

  const subtreeDepth = getSubtreeMaxDepth(categories, categoryId);
  if (ancestorDepth + 1 + subtreeDepth > MAX_CATEGORY_TREE_DEPTH) {
    return {
      valid: false,
      reason: `لا يمكن تجاوز الحد الأقصى لعمق شجرة الأقسام (${MAX_CATEGORY_TREE_DEPTH} مستويات) بعد نقل الأقسام الفرعية.`,
    };
  }

  return { valid: true };
}

export function wouldCreateCategoryCycle(
  categories: Category[],
  categoryId: string,
  nextParentId: string | null | undefined
): boolean {
  return !checkCategoryMoveValidity(categories, categoryId, nextParentId).valid;
}

export function hasDuplicateSiblingName(
  categories: Category[],
  name: string,
  parentId: string | null | undefined,
  excludeId?: string
): boolean {
  const normName = normalizeCategoryName(name);
  if (!normName) return false;
  const normParent = parentId || null;

  return categories.some(
    (c) =>
      c.id !== excludeId &&
      (c.parentId || null) === normParent &&
      normalizeCategoryName(c.name) === normName
  );
}

export function getCategoryDeleteBlockReason(
  categories: Category[],
  products: CategoryProductRef[],
  categoryId: string
): {
  canDelete: boolean;
  childCount: number;
  productCount: number;
  message?: string;
} {
  const childCount = categories.filter((c) => (c.parentId || null) === categoryId).length;
  const productCount = products.filter(
    (p) => !p.deletedAt && p.categoryId === categoryId
  ).length;

  if (childCount === 0 && productCount === 0) {
    return { canDelete: true, childCount: 0, productCount: 0 };
  }

  const parts: string[] = [];
  if (childCount > 0) parts.push(`${childCount} قسم فرعي`);
  if (productCount > 0) parts.push(`${productCount} صنف`);

  return {
    canDelete: false,
    childCount,
    productCount,
    message: `لا يمكن حذف هذا القسم لوجود ${parts.join(' و')} مرتبط به. (الأقسام الفرعية: ${childCount}، الأصناف: ${productCount})`,
  };
}

export function buildCategoryTree(
  categories: Category[],
  products: CategoryProductRef[] = []
): CategoryTreeNode[] {
  const ownCounts = new Map<string, number>();
  for (const p of products) {
    if (p.deletedAt || !p.categoryId) continue;
    ownCounts.set(p.categoryId, (ownCounts.get(p.categoryId) || 0) + 1);
  }

  const idSet = new Set(categories.map((c) => c.id));
  const childrenMap = new Map<string | null, Category[]>();

  for (const cat of sortCategories(categories)) {
    const validParent = cat.parentId && idSet.has(cat.parentId) && cat.parentId !== cat.id
      ? cat.parentId
      : null;
    const list = childrenMap.get(validParent) || [];
    list.push(cat);
    childrenMap.set(validParent, list);
  }

  const visited = new Set<string>();
  const buildNode = (cat: Category, depth: number, parentPath: string): CategoryTreeNode => {
    visited.add(cat.id);
    const path = parentPath ? `${parentPath}${CATEGORY_PATH_SEPARATOR}${cat.name}` : cat.name;
    const rawKids = childrenMap.get(cat.id) || [];
    const children: CategoryTreeNode[] = [];
    let descendantProductCount = 0;

    if (depth < MAX_CATEGORY_TREE_DEPTH) {
      for (const kid of rawKids) {
        if (visited.has(kid.id)) continue;
        const kidNode = buildNode(kid, depth + 1, path);
        children.push(kidNode);
        descendantProductCount += kidNode.totalProductCount;
      }
    }

    const ownProductCount = ownCounts.get(cat.id) || 0;
    return {
      ...cat,
      depth,
      path,
      ownProductCount,
      descendantProductCount,
      totalProductCount: ownProductCount + descendantProductCount,
      children,
    };
  };

  const roots = childrenMap.get(null) || [];
  return roots
    .filter((root) => !visited.has(root.id))
    .map((root) => buildNode(root, 0, ''));
}

export function filterCategoryTree(
  nodes: CategoryTreeNode[],
  rawQuery: string
): CategoryTreeNode[] {
  const q = normalizeCategoryName(rawQuery);
  if (!q) return nodes;

  const result: CategoryTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterCategoryTree(node.children, q);
    const selfMatch =
      normalizeCategoryName(node.name).includes(q) ||
      normalizeCategoryName(node.path).includes(q);
    if (selfMatch || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: filteredChildren,
      });
    }
  }
  return result;
}

export function flattenCategoryTree(nodes: CategoryTreeNode[]): FlatCategoryOption[] {
  const out: FlatCategoryOption[] = [];
  const visit = (list: CategoryTreeNode[]) => {
    for (const node of list) {
      const indent = node.depth > 0 ? `${'— '.repeat(node.depth)}` : '';
      out.push({
        id: node.id,
        name: node.name,
        parentId: node.parentId,
        sortOrder: node.sortOrder,
        depth: node.depth,
        path: node.path,
        indentedLabel: `${indent}${node.name}`,
        ownProductCount: node.ownProductCount,
        totalProductCount: node.totalProductCount,
      });
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return out;
}

export function getValidParentOptions(
  categories: Category[],
  movingCategoryId: string
): FlatCategoryOption[] {
  const blocked = new Set(getCategorySubtreeIds(categories, movingCategoryId));
  blocked.add(movingCategoryId);

  const tree = buildCategoryTree(categories);
  return flattenCategoryTree(tree).filter((opt) => {
    if (blocked.has(opt.id)) return false;
    return checkCategoryMoveValidity(categories, movingCategoryId, opt.id).valid;
  });
}
