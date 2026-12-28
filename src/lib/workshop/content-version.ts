/**
 * 创作内容的统一版本模型（ISSUE #5503 / #5486 G-QA-VER）。
 *
 * 只做纯判据与形状归一：版本号 / 父版本 / diff / 锁定 / 回滚 / 分支试拍。
 * 不碰 DB、不碰 React、不读时钟——时间、作者、id 由调用方注入（可测）。
 * 当前落点为本机版本库；项目内 JSON 列迁实体属 G-PROJ，不在这里做。
 */
import { z } from "zod";

export const CONTENT_KINDS = ["script", "character", "shot", "scene", "style", "film"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];

export const CONTENT_KIND_LABEL: Record<ContentKind, string> = {
  character: "角色",
  film: "成片",
  scene: "场景",
  script: "剧本",
  shot: "镜头",
  style: "风格",
};

export const contentVersionSchema = z.looseObject({
  author: z.string().default("本机"),
  branch: z.string().optional(),
  createdAt: z.string(),
  entityId: z.string().min(1),
  id: z.string().min(1),
  kind: z.enum(CONTENT_KINDS),
  locked: z.boolean().default(false),
  parentVersion: z.number().int().positive().optional(),
  reason: z.string().default(""),
  snapshot: z.unknown(),
  version: z.number().int().positive(),
});
export type ContentVersion = z.infer<typeof contentVersionSchema>;

/** 宽容读取单条；脏值返回 null（调用方跳过，不整库崩）。 */
export function normalizeVersion(raw: unknown): ContentVersion | null {
  const parsed = contentVersionSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** 宽容读取整库：坏记录跳过，顺序按 version 稳定排序。 */
export function normalizeVersions(raw: unknown): Array<ContentVersion> {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .map(normalizeVersion)
    .filter((item): item is ContentVersion => item !== null)
    .sort((a, b) => a.version - b.version);
}

/** 下一版本号：同 kind + entityId 内严格递增，不回绕（删中间版本也不复用）。 */
export function nextVersionNumber(versions: ReadonlyArray<ContentVersion>): number {
  return versions.reduce((max, item) => Math.max(max, item.version), 0) + 1;
}

/** 同一对象的版本栈（新→旧），按 branch 过滤（缺省 = 只看主线）。 */
export function versionStackOf(
  versions: ReadonlyArray<ContentVersion>,
  kind: ContentKind,
  entityId: string,
  branch?: string,
): Array<ContentVersion> {
  const matched = versions.filter(
    (item) =>
      item.kind === kind &&
      item.entityId === entityId &&
      (branch === undefined ? item.branch === undefined : item.branch === branch),
  );
  return [...matched].sort((a, b) => b.version - a.version);
}

/** 新增版本的入参（version 由本模块分配，locked 默认 false）。 */
export type VersionInput = {
  author: string;
  branch?: string | undefined;
  createdAt: string;
  entityId: string;
  id: string;
  kind: ContentKind;
  locked?: boolean;
  parentVersion?: number | undefined;
  reason: string;
  snapshot: unknown;
};

/**
 * 新增版本：不改原数组；锁定版本不能作为新版本的父（要改先解锁）。
 * 返回 null 表示判据不通过。
 */
export function appendVersion(
  versions: ReadonlyArray<ContentVersion>,
  input: VersionInput,
): Array<ContentVersion> | null {
  if (input.reason.trim() === "") {
    return null;
  }
  if (input.parentVersion !== undefined) {
    const parent = versions.find(
      (item) =>
        item.kind === input.kind &&
        item.entityId === input.entityId &&
        item.version === input.parentVersion,
    );
    if (parent === undefined || parent.locked) {
      return null;
    }
  }
  const next: ContentVersion = {
    ...input,
    locked: input.locked ?? false,
    version: nextVersionNumber(versions),
  };
  return [...versions, next];
}

/** 锁定 / 解锁定稿版：找不到 id 原样返回；已锁版本只能解锁，不能重复锁。 */
export function setLocked(
  versions: ReadonlyArray<ContentVersion>,
  id: string,
  locked: boolean,
): Array<ContentVersion> {
  if (!versions.some((item) => item.id === id && item.locked !== locked)) {
    return [...versions];
  }
  return versions.map((item) => (item.id === id ? { ...item, locked } : item));
}

/**
 * 回滚：不是抹历史，而是以目标快照为内容新增一个版本（父 = 目标版本）。
 * 目标锁定也可以回滚（锁定只挡「从它继续改」，挡不住复制出一条新版本）。
 */
export function rollbackTo(
  versions: ReadonlyArray<ContentVersion>,
  targetId: string,
  input: { author?: string; createdAt: string; id: string; reason: string },
): Array<ContentVersion> | null {
  const target = versions.find((item) => item.id === targetId);
  if (target === undefined || input.reason.trim() === "") {
    return null;
  }
  return appendVersion(versions, {
    author: input.author ?? "本机",
    branch: target.branch,
    createdAt: input.createdAt,
    entityId: target.entityId,
    id: input.id,
    kind: target.kind,
    parentVersion: target.version,
    reason: input.reason,
    snapshot: target.snapshot,
  });
}

/**
 * 分支试拍：从某版派生一条带 branch 标记的新版本；主线版本不受影响。
 * 分支名不能为空，且派生源必须存在。
 */
export function branchFrom(
  versions: ReadonlyArray<ContentVersion>,
  sourceId: string,
  input: { author?: string; branch: string; createdAt: string; id: string; reason: string },
): Array<ContentVersion> | null {
  const source = versions.find((item) => item.id === sourceId);
  if (source === undefined || input.branch.trim() === "" || input.reason.trim() === "") {
    return null;
  }
  return appendVersion(versions, {
    author: input.author ?? "本机",
    branch: input.branch.trim(),
    createdAt: input.createdAt,
    entityId: source.entityId,
    id: input.id,
    kind: source.kind,
    parentVersion: source.version,
    reason: input.reason,
    snapshot: source.snapshot,
  });
}

/** 把未知值摊平成 `a.b[0].c` 路径 → 标量，供 diff 比较（数组按序，不排序）。 */
function flatten(value: unknown, prefix: string, out: Map<string, string>): void {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.set(prefix, "[]");
    }
    value.forEach((item, index) => {
      flatten(item, `${prefix}[${index}]`, out);
    });
    return;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      out.set(prefix, "{}");
    }
    for (const [key, child] of entries) {
      flatten(child, prefix === "" ? key : `${prefix}.${key}`, out);
    }
    return;
  }
  out.set(prefix, String(value));
}

export type VersionDiff = {
  added: Array<string>;
  changed: Array<string>;
  removed: Array<string>;
};

/** 两版快照的结构化 diff（键路径级）；快照相同的两版 diff 全空。 */
export function diffVersions(a: unknown, b: unknown): VersionDiff {
  const left = new Map<string, string>();
  const right = new Map<string, string>();
  flatten(a, "", left);
  flatten(b, "", right);
  const added: Array<string> = [];
  const changed: Array<string> = [];
  const removed: Array<string> = [];
  for (const [key, value] of right) {
    if (!left.has(key)) {
      added.push(key);
    } else if (left.get(key) !== value) {
      changed.push(key);
    }
  }
  for (const key of left.keys()) {
    if (!right.has(key)) {
      removed.push(key);
    }
  }
  return {
    added: added.sort(),
    changed: changed.sort(),
    removed: removed.sort(),
  };
}

/** diff 是否为空（视图据此决定要不要渲染对比区）。 */
export function hasDiff(diff: VersionDiff): boolean {
  return diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0;
}
