/* sequential-await: 批量移动逐条等待并按任务汇总成败，不并发吞错 */
// ── 资产库目录操作辅助函数─────────────────────────
// 新建目录查重、重命名目录、单条移动资产的纯辅助逻辑，从 use-asset-folders 抽出来
// 控制单文件长度。

import { runAsyncAction } from "~/lib/async-action";
import { errorText } from "~/lib/error-message";
import {
  addDeclaredPath,
  buildFolderTree,
  folderDeclarationKey,
  folderTreePaths,
  isPathInFolder,
  isValidFolderName,
  joinFolderPath,
  mergeFolderPaths,
  normalizeFolderPath,
  parentFolderPath,
  readDeclaredPaths,
  rewriteDeclaredPrefix,
  type FolderDeclarations,
  type FolderNode,
} from "~/lib/media/asset-folders";

import { ASSET_CATEGORIES, type AssetCategoryKey } from "../asset-categories";

export type FolderToast = { error: (message: string) => void; info: (message: string) => void };
export type FolderTreeEntryRow = { category: string; count: number; subdir: string | null };
export type RenameFolderInput = {
  category: AssetCategoryKey;
  newPath: string;
  oldPath: string;
  projectId?: string;
  scope: "project" | "public";
};
type MoveAssetInput = { id: string; subdir?: string };
export type RenameMutationLike = { mutateAsync: (input: RenameFolderInput) => Promise<unknown> };
export type MoveMutationLike = { mutateAsync: (input: MoveAssetInput) => Promise<unknown> };

/** 完整树路径（资产 subdir ∪ 隐式祖先 ∪ 已声明空目录）：新建目录查重用。 */
export function existingFolderPathsFor(
  category: AssetCategoryKey,
  tree: ReadonlyArray<FolderNode>,
  entries: ReadonlyArray<FolderTreeEntryRow>,
  declared: ReadonlyArray<string>,
): Set<string> {
  return new Set<string>([
    ...folderTreePaths(tree),
    ...entries.flatMap((entry) =>
      entry.category === category && entry.subdir !== null && entry.subdir !== ""
        ? [entry.subdir]
        : [],
    ),
    ...declared,
  ]);
}

/** 校验「新建目录」的名称 / 查重 / 父目录存在性；返回规范路径或可读错误。 */
export function checkNewFolder(
  parentPath: string | null,
  name: string,
  existingPaths: ReadonlySet<string>,
): { ok: true; path: string } | { message: string; ok: false } {
  const cleanName = name.trim();
  if (!isValidFolderName(cleanName)) {
    return { message: "目录名不合法：不能为空、不能含 / 、长度不超过 60", ok: false };
  }
  const path = normalizeFolderPath(joinFolderPath(parentPath, cleanName));
  if (path === null) {
    return { message: "目录路径不合法", ok: false };
  }
  const existsOrIsAncestor = [...existingPaths].some(
    (existing) => existing === path || isPathInFolder(existing, path),
  );
  if (existsOrIsAncestor) {
    return { message: "同名目录已存在", ok: false };
  }
  /* 子目录必须挂在已存在的父目录下：父节点不在树上时先建父目录，不凭空造出
     只有叶子、没有上级的悬空路径。 */
  const parent = parentFolderPath(path);
  if (
    parent !== null &&
    ![...existingPaths].some((existing) => existing === parent || isPathInFolder(existing, parent))
  ) {
    return { message: "上级目录不存在，请先创建上级目录", ok: false };
  }
  return { ok: true, path };
}

export type RenameFolderArgs = {
  category: AssetCategoryKey;
  declarationKey: string;
  declarations: FolderDeclarations;
  invalidate: () => void;
  newName: string;
  oldPath: string;
  persistDeclarations: (next: FolderDeclarations) => void;
  renameMutation: RenameMutationLike;
  scope: "project" | "public";
  scopedProjectId: string | null;
  toast: FolderToast;
};

export async function renameFolderAction(args: RenameFolderArgs): Promise<string | null> {
  const {
    category,
    declarationKey,
    declarations,
    invalidate,
    newName,
    oldPath,
    persistDeclarations,
  } = args;
  const { renameMutation, scope, scopedProjectId, toast } = args;
  const cleanName = newName.trim();
  if (!isValidFolderName(cleanName)) {
    toast.error("目录名不合法：不能为空、不能含 / 、长度不超过 60");
    return null;
  }
  const parentPath = oldPath.includes("/") ? oldPath.slice(0, oldPath.lastIndexOf("/")) : "";
  const newPath = normalizeFolderPath(joinFolderPath(parentPath, cleanName));
  if (newPath === null) {
    toast.error("目录路径不合法");
    return null;
  }
  if (newPath === oldPath) {
    return newPath;
  }
  const declared = readDeclaredPaths(declarations, declarationKey);
  if (declared.includes(newPath)) {
    toast.error("同名目录已存在");
    return null;
  }
  const result = await runAsyncAction(
    () =>
      renameMutation.mutateAsync({
        scope,
        ...(scopedProjectId === null ? {} : { projectId: scopedProjectId }),
        category,
        oldPath,
        newPath,
      }),
    {
      report: (kind, detail) => {
        if (kind === "ok") {
          toast.info(detail);
        } else {
          toast.error(detail);
        }
      },
      failureText: "重命名目录失败",
      successText: "已重命名目录",
    },
  );
  if (!result.ok) {
    return null;
  }
  persistDeclarations({
    ...declarations,
    [declarationKey]: rewriteDeclaredPrefix(declared, oldPath, newPath),
  });
  invalidate();
  return newPath;
}

export async function moveSingleAsset(args: {
  assetId: string;
  invalidate: () => void;
  moveMutation: MoveMutationLike;
  targetPath: string;
  toast: FolderToast;
}): Promise<boolean> {
  const { assetId, invalidate, moveMutation, targetPath, toast } = args;
  let subdir: string | null = null;
  if (targetPath !== "") {
    subdir = normalizeFolderPath(targetPath);
    if (subdir === null) {
      toast.error("目录路径不合法");
      return false;
    }
  }
  const result = await runAsyncAction(
    () => moveMutation.mutateAsync({ id: assetId, ...(subdir === null ? {} : { subdir }) }),
    {
      report: (kind, detail) => {
        if (kind === "ok") {
          toast.info(detail);
        } else {
          toast.error(detail);
        }
      },
      failureText: "移动资产失败",
      successText: "已移动资产",
    },
  );
  if (result.ok) {
    invalidate();
  }
  return result.ok;
}

export type FolderTreeSummary = {
  categoryTotals: Record<string, number>;
  treesByCategory: Record<string, Array<FolderNode>>;
};

/** 把服务端目录计数 + 本地空目录声明聚成各分类的目录树与根角标。 */
export function buildFolderTreeSummary(args: {
  declarations: FolderDeclarations;
  entries: ReadonlyArray<FolderTreeEntryRow>;
  hasScopedProject: boolean;
  scope: "project" | "public";
  scopedProjectId: string | null;
}): FolderTreeSummary {
  const { declarations, hasScopedProject, scope, scopedProjectId } = args;
  const entries = hasScopedProject ? args.entries : [];
  const treesByCategory: Record<string, Array<FolderNode>> = {};
  const categoryTotals: Record<string, number> = {};
  for (const cat of ASSET_CATEGORIES) {
    const directCounts = new Map<string, number>();
    let total = 0;
    for (const entry of entries) {
      if (entry.category !== cat.key) {
        continue;
      }
      total += entry.count;
      if (entry.subdir === null || entry.subdir === "") {
        continue;
      }
      directCounts.set(entry.subdir, entry.count);
    }
    const declared = readDeclaredPaths(
      declarations,
      folderDeclarationKey(scope, cat.key, scopedProjectId),
    );
    const paths = mergeFolderPaths([...directCounts.keys()], declared);
    treesByCategory[cat.key] = buildFolderTree(
      paths.map((path) => ({ path, count: directCounts.get(path) ?? 0 })),
    );
    categoryTotals[cat.key] = total;
  }
  return { categoryTotals, treesByCategory };
}

export type CreateFolderArgs = {
  category: AssetCategoryKey;
  declarationKey: string;
  declarations: FolderDeclarations;
  entries: ReadonlyArray<FolderTreeEntryRow>;
  hasScopedProject: boolean;
  name: string;
  parentPath: string | null;
  persistDeclarations: (next: FolderDeclarations) => void;
  toast: FolderToast;
  treesByCategory: Record<string, Array<FolderNode>>;
};

/** 新建目录：查重 + 父目录校验 + 本地空目录声明落盘；返回规范路径或 null。 */
export function createFolderAction(args: CreateFolderArgs): string | null {
  const {
    category,
    declarationKey,
    declarations,
    hasScopedProject,
    parentPath,
    persistDeclarations,
    toast,
    treesByCategory,
  } = args;
  const entries = hasScopedProject ? args.entries : [];
  const declared = readDeclaredPaths(declarations, declarationKey);
  const existingPaths = existingFolderPathsFor(
    category,
    treesByCategory[category] ?? [],
    entries,
    declared,
  );
  const checked = checkNewFolder(parentPath, args.name, existingPaths);
  if (!checked.ok) {
    toast.error(checked.message);
    return null;
  }
  persistDeclarations({
    ...declarations,
    [declarationKey]: addDeclaredPath(declared, checked.path),
  });
  toast.info("已创建目录");
  return checked.path;
}

/** 批量移动：串行逐条（SQLite 单写者），逐条点名失败并汇总提示。 */
export async function moveAssetsAction(args: {
  assetIds: ReadonlyArray<string>;
  invalidate: () => void;
  moveMutation: MoveMutationLike;
  targetPath: string;
  toast: FolderToast;
}): Promise<{ failed: number; moved: ReadonlyArray<string> }> {
  const { assetIds, invalidate, moveMutation, targetPath, toast } = args;
  if (assetIds.length === 0) {
    return { failed: 0, moved: [] };
  }
  let subdir: string | null = null;
  if (targetPath !== "") {
    subdir = normalizeFolderPath(targetPath);
    if (subdir === null) {
      toast.error("目录路径不合法");
      return { failed: assetIds.length, moved: [] };
    }
  }
  const moved: Array<string> = [];
  const failed: Array<{ id: string; message: string }> = [];
  for (const id of assetIds) {
    try {
      await moveMutation.mutateAsync({ id, ...(subdir === null ? {} : { subdir }) });
      moved.push(id);
    } catch (error) {
      /* catch-ignore: 单条移动失败已收进 failed 汇总并由 toast 逐条点名，不中断其余条目 */
      failed.push({ id, message: errorText(error, "移动失败") });
    }
  }
  if (moved.length > 0) {
    invalidate();
    toast.info(`已移动 ${String(moved.length)} 份资产`);
  }
  if (failed.length > 0) {
    toast.error(
      `${String(failed.length)} 份资产移动失败：${failed.map((f) => `${f.id}（${f.message}）`).join("、")}`,
    );
  }
  return { failed: failed.length, moved };
}
