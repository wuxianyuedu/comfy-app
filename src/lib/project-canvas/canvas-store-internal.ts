/* ── 画布项目索引的**读写原语**（#6471 从 `canvas-store` 拆出）──
 * 两个 storage 键、索引缓存与逐行序列化备忘、变更广播，以及「是数组」那三个
 * 运行期守卫。本文件不导出给界面层：它是同一族几个模块之间的地基。 */

import { emitAppEvent } from "~/lib/app-events";
import type { PersistedEdge, PersistedNode } from "~/lib/project-canvas/canvas-persistence-types";
import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";

export type CanvasProject = {
  edges: Array<PersistedEdge>;
  id: string;
  name: string;
  /* 形状取 `Persisted*` 而不是 `@xyflow/react` 的 `Node` / `Edge`（规范 §12.19）：
   * 本模块只做 localStorage 读写，不该为了两个类型把画布引擎钉进静态图 ——
   * 入口 `src/app/workspace/page.tsx` 静态 import 它（见 canvas-types 里的说明）。 */
  nodes: Array<PersistedNode>;
  updatedAt: number;
};

export const INDEX_KEY = "comfyapp.canvas.projects.v1";
export const ACTIVE_KEY = "comfyapp.canvas.active.v1";

/** 画布仓库变更的类型（`comfyapp:canvas-store-changed` 的载荷，ISSUE #4600）：
 * 自动保存每 500ms 一拍，订阅方凭 `save` 就地增量更新那行，结构性变化才全量重取。 */
export type CanvasStoreChangeReason =
  | "active"
  | "delete"
  | "delete-remote"
  | "draft"
  | "hydrate"
  | "rename"
  | "save";

/* 每次画布仓库变更（upsert / delete / create）都会广播的事件名（带载荷）。
 * 订阅它的页面（侧栏 / 作品库 / 工作区首页）据此增量或全量刷新。 */
export function emitChanged(reason: CanvasStoreChangeReason, projectId?: string): void {
  emitAppEvent(
    "comfyapp:canvas-store-changed",
    projectId === undefined ? { reason } : { reason, projectId },
  );
}

/* 以下三个守卫只确认「是数组」这一层运行期判据（条目形状由写入端保证），
 * 替代无运行期校验的类型断言。 */
export function isCanvasProjectList(v: unknown): v is Array<CanvasProject> {
  return Array.isArray(v);
}

export function isPersistedNodeList(v: unknown): v is Array<PersistedNode> {
  return Array.isArray(v);
}

export function isPersistedEdgeList(v: unknown): v is Array<PersistedEdge> {
  return Array.isArray(v);
}

/* 索引的模块级缓存（ISSUE #4600）：读侧（listProjects / getProject / 各订阅方的
 * 事件回调）不再每次全量 JSON.parse。缓存带**原始串指纹**自校验——任何人绕过
 * writeIndex 直写 storage（含测试播种、手工改库），下一次读都会重新解析，
 * 不会拿到过期数组。返回的是**共享引用**，调用方不得就地改写行（要改走
 * upsertProject / deleteProject 这些出口）。 */
let indexCache: Array<CanvasProject> | null = null;
let indexCacheRaw: string | null = null;

/** 读项目索引（坏数据 / 没存过一律空表）。「能不能用 storage」与「坏数据怎么办」
 *  的口径与 `~/lib/browser-storage` 一致；解析在这里展开是因为缓存校验要拿到
 *  原始串本身（`readStorageJson` 不透出 raw）。 */
export function readIndex(): Array<CanvasProject> {
  const raw = readStorageItem(INDEX_KEY);
  if (indexCache !== null && raw === indexCacheRaw) {
    return indexCache;
  }
  let parsed: Array<CanvasProject> = [];
  if (raw !== null) {
    try {
      const value: unknown = JSON.parse(raw);
      parsed = isCanvasProjectList(value) ? value : [];
    } catch {
      parsed = [];
    }
  }
  indexCache = parsed;
  indexCacheRaw = raw;
  return parsed;
}

/* 逐项目序列化备忘（ISSUE #4600）：盘上仍是「一个键一份 JSON」，但落盘时
 * 只有**引用变了**的那一行才重新 JSON.stringify——自动保存一拍只换一行，
 * 其余行直接复用上次的串。WeakMap 按对象身份命中，upsert 换行即自然失效。 */
const serializedIndexRows = new WeakMap<CanvasProject, string>();

/** 写回项目索引（写失败静默 —— 与 `writeStorageJson` 同口径）。
 *  `"[" + rows.join(",") + "]"` 与 `JSON.stringify(all)` 逐字节相同。 */
export function writeIndex(all: Array<CanvasProject>): void {
  const parts = all.map((project) => {
    let serialized = serializedIndexRows.get(project);
    if (serialized === undefined) {
      serialized = JSON.stringify(project);
      serializedIndexRows.set(project, serialized);
    }
    return serialized;
  });
  const raw = `[${parts.join(",")}]`;
  writeStorageItem(INDEX_KEY, raw);
  indexCache = all;
  indexCacheRaw = raw;
}

export function setActive(id: string): void {
  if (getActiveId() === id) {
    return;
  }
  writeStorageItem(ACTIVE_KEY, id);
  emitChanged("active", id);
}

export function getActiveId(): string | null {
  return readStorageItem(ACTIVE_KEY);
}

export function listProjects(): Array<CanvasProject> {
  const all = readIndex();
  return all.sort((left, right) => right.updatedAt - left.updatedAt);
}

export function getProject(id: string): CanvasProject | null {
  const projects = readIndex();
  return projects.find((project) => project.id === id) ?? null;
}

export function sortByUpdated<T extends { updatedAt: number }>(byId: Map<string, T>): Array<T> {
  return [...byId.values()].sort((left, right) => right.updatedAt - left.updatedAt);
}

/** 读索引成 `id → 项目` 表（对账与单行落盘都从这里起步，别各写一遍）。
 *  同名的排序在 {@link sortByUpdated}：这一族的口径只有「按 `updatedAt` 倒序」一条。 */
export function readMap(): Map<string, CanvasProject> {
  return new Map(readIndex().map((project) => [project.id, project]));
}
