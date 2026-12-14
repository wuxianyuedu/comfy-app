/* ── 画布项目持久化（可命名、可多个） ──
 * 用一套「项目索引」取代旧的单草稿 localStorage 键，
 * 让用户可以保留多个命名画布并安全切换。
 */

import { emitAppEvent } from "~/lib/app-events";
import { fireAndForget } from "~/lib/async-action";
import type { PersistedEdge, PersistedNode } from "~/lib/project-canvas/canvas-persistence-types";
import {
  clearSyncFailure,
  logSyncIssue,
  reportMirrorFailure,
} from "~/lib/project-canvas/sync-notice";
import { readStorageItem, removeStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { vanillaApi } from "~/trpc/vanilla";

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

const INDEX_KEY = "comfyapp.canvas.projects.v1";
const ACTIVE_KEY = "comfyapp.canvas.active.v1";

/** 画布仓库变更的类型（`comfyapp:canvas-store-changed` 的载荷，ISSUE #4600）：
 * 自动保存每 500ms 一拍，订阅方凭 `save` 就地增量更新那行，结构性变化才全量重取。 */
export type CanvasStoreChangeReason =
  | "delete"
  | "delete-remote"
  | "draft"
  | "hydrate"
  | "rename"
  | "save";

/* 每次画布仓库变更（upsert / delete / create）都会广播的事件名（带载荷）。
 * 订阅它的页面（侧栏 / 作品库 / 工作区首页）据此增量或全量刷新。 */
function emitChanged(reason: CanvasStoreChangeReason, projectId?: string): void {
  emitAppEvent(
    "comfyapp:canvas-store-changed",
    projectId === undefined ? { reason } : { reason, projectId },
  );
}

/* 以下三个守卫只确认「是数组」这一层运行期判据（条目形状由写入端保证），
 * 替代无运行期校验的类型断言。 */
function isCanvasProjectList(v: unknown): v is Array<CanvasProject> {
  return Array.isArray(v);
}

function isPersistedNodeList(v: unknown): v is Array<PersistedNode> {
  return Array.isArray(v);
}

function isPersistedEdgeList(v: unknown): v is Array<PersistedEdge> {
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
function readIndex(): Array<CanvasProject> {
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
function writeIndex(all: Array<CanvasProject>): void {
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

export function listProjects(): Array<CanvasProject> {
  const all = readIndex();
  return all.sort((left, right) => right.updatedAt - left.updatedAt);
}

export function getProject(id: string): CanvasProject | null {
  const projects = readIndex();
  return projects.find((project) => project.id === id) ?? null;
}

/* 服务端的一行落进本地索引（读侧在**只读到服务端那一行**时的唯一出口）——
 * `hydrateFromServer` 的对账与 `hydrateProjectFromServer`（打开某一行的前置）
 * 共用它，两份各写一遍迟早会漂（§12.12：抽共享内核，两边只留差异）。
 *
 * 索引里已经有这一行时按 `updatedAt` 取较新的一侧：与对账、与
 * `listProjectsWithServer` 都是同一条「同 id 取较新」口径。**已经写过就返回
 * `false`**，两个调用方都靠它判断「要不要广播变更 / 要不要落盘」。
 * `changed` 由调用方持有而不是这里返回：一次对账要算多行，逐行落盘会把
 * 一整轮读侧变成 N 次同步写。 */
function adoptServerProject(row: ServerProjectRow, byId: Map<string, CanvasProject>): boolean {
  const serverCopy = toCanvasProject(row);
  const local = byId.get(row.id);
  if (local && local.updatedAt > serverCopy.updatedAt) {
    return false;
  }
  byId.set(row.id, serverCopy);
  return true;
}

/* 直写到服务端。尽力而为，但**不是「无声」**：失败按「重试有没有用」分两档处置
 *（判据与原因在 `~/lib/project-canvas/sync-notice`）—— 暂时拿不到只留日志、
 * 下一轮自动保存还会再试；服务端明确不收这一份则登记成一个可查的状态，
 * 由视图层给用户一条看得懂的提示。此前这里是 `catch {}`，于是「画布 id 属于
 * 别人」（A3 装上归属闸之后的新后果）与「dev server 正在重启」压成同一种静默，
 * 用户界面显示已保存、换端口一看是空的，且毫无线索。
 * 每次有意义的变更都会从 `upsertProject` 调它，于是服务端副本在换端口 / 换设备时
 * 也保持同步（单靠 localStorage 是按来源隔离的，换端口时数据会静默丢失，
 * 例如从 3100 换到 3102）。
 */
/* 上次已推送服务端的快照（ISSUE #4600）：内容没变就不重发整项目 POST。
 * 判据是**引用级**：自动保存每个 500ms 拍从 React Flow store 重新取
 * nodes/edges，没有内容变化的拍里元素引用不变——逐项全等即可跳过
 * （重命名那一拍 name 不同，照发）。 */
const lastPushedToServer = new Map<
  string,
  { edges: Array<PersistedEdge>; name: string; nodes: Array<PersistedNode> }
>();

function samePushedContent(
  prev: { edges: Array<PersistedEdge>; name: string; nodes: Array<PersistedNode> },
  next: CanvasProject,
): boolean {
  const nodes = next.nodes ?? [];
  const edges = next.edges ?? [];
  if (
    prev.name !== next.name ||
    prev.nodes.length !== nodes.length ||
    prev.edges.length !== edges.length
  ) {
    return false;
  }
  for (let i = 0; i < nodes.length; i += 1) {
    if (prev.nodes[i] !== nodes[i]) {
      return false;
    }
  }
  for (let i = 0; i < edges.length; i += 1) {
    if (prev.edges[i] !== edges[i]) {
      return false;
    }
  }
  return true;
}

/* 已确认推上服务端的项目 id（本会话内）。项目列表（侧栏 / 作品库）现在以
 * 服务端为准，而推送是 fire-and-forget —— 「新建项目」到「服务端可查」之间
 * 由**首次推送成功**时补发一次结构性事件，让列表及时把这一行取回来；此后
 * 的常规编辑推送保持安静（自动保存的刷新口径见各订阅方，ISSUE #4600）。 */
const everPushedToServer = new Set<string>();

function persistProjectToServer(p: CanvasProject): void {
  if (typeof window === "undefined") {
    return;
  }
  const pushed = lastPushedToServer.get(p.id);
  if (pushed && samePushedContent(pushed, p)) {
    return;
  }
  /* 快照**调用时乐观记录**（而不是等成功回执）：自动保存 500ms 一拍，
   * 上一拍还在飞时下一拍就会进来——等回执再记，内容相同的连拍会漏判成
   * 「没推过」而重发。推送失败则撤销快照，让下一拍照常重试。 */
  const nodes = p.nodes ?? [];
  const edges = p.edges ?? [];
  lastPushedToServer.set(p.id, { name: p.name, nodes, edges });
  /* 走 `fireAndForget` 而不是 `void fn()`：那条地基的语义就是「不 await、不抛、
   * 失败必须落到一个显式 onError」，`onError` 没有默认值 —— 通道恰恰是这里
   * 最不该被悄悄通用掉的东西（见 `~/lib/async-action`）。 */
  fireAndForget(
    vanillaApi.project.upsert
      .mutate({
        projectId: p.id,
        name: p.name,
        nodes,
        edges,
      })
      /* 成功要把之前的拒收记录撤掉：用户照着提示把名字改对之后，
       * 旧提示继续留在界面上等于制造第二条假故障。 */
      .then(() => {
        clearSyncFailure(p.id);
        if (!everPushedToServer.has(p.id)) {
          everPushedToServer.add(p.id);
          emitChanged("hydrate", p.id);
        }
      }),
    (e) => {
      lastPushedToServer.delete(p.id);
      reportMirrorFailure("这份画布没能存进服务端", p, e);
    },
  );
}

/* 在服务端硬删除（尽力而为）。与 `deleteProject` 对应，失败处置与上面同一档判据：
 * 「本机已经删了、服务端没删掉」是有后果的（换端口 / 换设备时它会再冒出来），
 * 所以也不能只是 `.catch(() => undefined)`。
 */
function deleteProjectOnServer(p: CanvasProject): void {
  if (typeof window === "undefined") {
    return;
  }
  fireAndForget(
    vanillaApi.project.delete.mutate({ projectId: p.id }).then(() => {
      clearSyncFailure(p.id);
    }),
    (e) => {
      reportMirrorFailure("这份画布没能从服务端删掉", p, e);
    },
  );
}

export function upsertProject(p: CanvasProject): void {
  const all = readIndex();
  const idx = all.findIndex((item) => item.id === p.id);
  const next: CanvasProject = { ...p, updatedAt: Date.now() };
  if (idx === -1) {
    all.push(next);
  } else {
    all[idx] = next;
  }
  writeIndex(all);
  emitChanged("save", next.id);
  // 同步到服务端（持久、跨来源的存储）。不阻塞。
  persistProjectToServer(next);
}

export function deleteProject(id: string): void {
  const before = readIndex();
  /* 名字要在过滤**之前**取：拒收提示要落在用户认得出的那条画布上，
   * 而删掉之后索引里已经没有这一条了。 */
  const removed = before.find((project) => project.id === id);
  writeIndex(before.filter((project) => project.id !== id));
  if (getActiveId() === id) {
    removeStorageItem(ACTIVE_KEY);
  }
  emitChanged("delete", id);
  // 尽力在服务端也删掉。
  if (removed) {
    deleteProjectOnServer(removed);
  }
}

/** 服务端 `project` 表的一行（`project.list` 的出口形状）。 */
export type ServerProjectRow = {
  edges?: unknown;
  id: string;
  name: string;
  nodes?: unknown;
  /** tRPC 走 SuperJSON 给 Date，REST 那路给 ISO 串 */
  updatedAt: string | Date;
};

/**
 * 读服务端的项目列表（按用户，`project.list`）。
 *
 * 单独抽出来是因为它有**两个读侧**：`hydrateFromServer` 的对账，与「所有项目」
 * 那一屏的并集（`listProjectsWithServer`）。此前只有前者，于是服务端独有行
 * 除了「被对账搬进索引」以外没有任何界面可见路径 —— 那一屏读的是索引，
 * 看不出两侧的差集（ISSUE #1522）。
 *
 * 归一收在这里：服务端两路（tRPC 的 SuperJSON Date / REST 的 ISO 串）进来的是
 * 同一列的两个形状，调用方要的只是一个能比较的毫秒数。
 */
export async function fetchServerProjects(): Promise<Array<ServerProjectRow>> {
  const rows = (await vanillaApi.project.list.query()) as Array<ServerProjectRow>;
  return Array.isArray(rows) ? rows : [];
}

/** 把一行服务端记录归一成本地索引用的 `CanvasProject`。 */
function toCanvasProject(row: ServerProjectRow): CanvasProject {
  return {
    id: row.id,
    name: row.name,
    updatedAt: new Date(row.updatedAt).getTime(),
    nodes: isPersistedNodeList(row.nodes) ? row.nodes : [],
    edges: isPersistedEdgeList(row.edges) ? row.edges : [],
  };
}

/* 拉取服务端的项目列表，并与 localStorage 对账：
 *   - 服务端项目的 `updatedAt` 比本地新时以服务端为准
 *    （覆盖「换端口 / 换设备后本地为空或是旧数据」的情形）。
 *   - 只存在于本地的项目（从未同步过）会被推上服务端，
 *     让本次修复上线后第一次访问时既有数据不丢。
 * 画布挂载时调一次，且在读取当前活动项目之前 ——
 * 于是画布加载的是合并后的索引。
 */
let hydrated = false;
export async function hydrateFromServer(): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }
  if (hydrated) {
    return;
  }
  hydrated = true;
  try {
    const serverProjects = await fetchServerProjects();
    const localAll = readIndex();
    const byId = readMap();
    let changed = false;
    for (const sp of serverProjects) {
      if (adoptServerProject(sp, byId)) {
        changed = true;
      }
    }
    // 把只存在于本地的项目推上去（迁移修复前的数据）。
    for (const lp of localAll) {
      if (!serverProjects.some((sp) => sp.id === lp.id)) {
        persistProjectToServer(lp);
      }
    }
    if (changed || localAll.length > 0) {
      const merged = [...byId.values()].sort((left, right) => right.updatedAt - left.updatedAt);
      writeIndex(merged);
      emitChanged("hydrate");
    }
  } catch (error) {
    /* 拉不到服务端列表 ⇒ 这一轮只用本地索引（local-first 的承诺），并把
     * `hydrated` 退回 false 让下一次挂载再试。但「静默重试」不等于「静默」：
     * 这一行日志是「我的画布为什么没出现在列表里」唯一的可查出口（硬规则 4），
     * 而它走的是 `sync-notice` 那一条诊断口 —— 本文件不许自己写 console。 */
    logSyncIssue("读取服务端画布列表失败，本轮只用本地索引", error);
    hydrated = false;
  }
}

/**
 * 把**一条**服务端项目行拉进本地索引，并落盘。
 *
 * 为什么需要它：界面能看见项目，不等于本机能打开它。侧栏与「所有项目」那一屏
 * 读的是**并集**（`listProjectsWithServer`），于是「服务端有一行、索引里没有」
 * 的项目看是看得见的；而打开它的一跳读的是 `getProject(id)`（索引），
 * 索引里没有 ⇒ 拿到 null ⇒ 闸门照旧弹「先创建或选择一个项目」
 *（ISSUE #1874：列表里明明点得着，点进去让用户**再建一个**）。
 *
 * 判据是「这条是谁的」：索引里有 ⇒ 本机本来就能打开，不碰网络、不写盘
 *（每次点开项目都发一次请求是另一码事）；索引里没有 ⇒ 这一份此前从来不在
 * 本机，必须先把服务端那一行落下来，`getProject(id)` 才有东西可交。
 *
 * 拉不到 / 服务端说没有这一行 ⇒ 交回 null，调用方照旧走「没有这个项目」那条
 * 出口（渲染闸门），**不抛**：这里在 `onClick` 里，抛出去就是一句没人接的
 * unhandled rejection。失败同样不是无声的（硬规则 4）——走 `sync-notice`
 * 那一条诊断口，本文件不许自己写 console。
 */
export async function hydrateProjectFromServer(id: string): Promise<CanvasProject | null> {
  if (typeof window === "undefined") {
    return null;
  }
  if (getProject(id)) {
    return getProject(id);
  }
  try {
    const wanted = (await fetchServerProjects()).find((row) => row.id === id);
    /* 服务端没有这一行 ⇒ 没有东西可落，交回 null。**不顺手把整表并进来**：
     * 本函数回答的是「怎么打开 `id`」，别的行为不归它管 —— 那种「多做了没人
     * 要的一件事」正是下一轮分叉的来源（整表并进来还会把已有条目的时间戳换成
     * 本机这一轮的，下一轮对账就分不出谁是新的）。 */
    if (!wanted) {
      return null;
    }
    /* 起点是**当前索引**（不是一张空表）：`adoptServerProject` 要在「索引里
     * 已经有一行」时按 `updatedAt` 决定听谁的，喂空表等于把那条判据跳过去。 */
    const index = readMap();
    if (!adoptServerProject(wanted, index)) {
      return null;
    }
    writeIndex(sortByUpdated(index));
    emitChanged("hydrate", id);
    return getProject(id);
  } catch (error) {
    logSyncIssue("读取服务端画布列表失败，这一行没能拉到本机", error);
    return null;
  }
}

/* 新建草稿项目的默认名。它同时是 `reapEmptyProject` 用的哨兵：
 * 只有当项目「零节点零连线**且**名字等于该字面量」时，
 * 才算是可安全回收的空草稿。
 * 用户自己命名的空项目（他确实有意保存了一个空画布）**不会**被回收。 */
export const EMPTY_DRAFT_NAMES = ["未命名"] as const;
export const EMPTY_DRAFT_NAME = EMPTY_DRAFT_NAMES[0];

/* 当且仅当 `name` 是空草稿哨兵名时为真。用它代替在每个回收判据里
 * 硬编码「未命名」，让默认名只有一处事实源、不会漂移。 */
export function isEmptyDraftName(name: string | undefined | null): boolean {
  /* 哨兵名非空，空串与缺省在最后的全等比较里同样判 false */
  if (name === undefined || name === null) {
    return false;
  }
  return name === EMPTY_DRAFT_NAME;
}

/**
 * 返回索引里所有项目当前已占用的名字集合。调用方据此检查
 * `taken.has(name.trim())` 判断是否重名，或用 `findNextAvailableName(base)`
 * 取一个不冲突的变体。`excludeId` 会被排除，
 * 好让重命名场景能问「如果我用这个名字，会不会和别人撞」。
 */
export function getAllProjectNames(excludeId?: string): Set<string> {
  const all = listProjects();
  const set = new Set<string>();
  for (const p of all) {
    if (p.id !== excludeId) {
      set.add(p.name.trim());
    }
  }
  return set;
}

/* 便捷判据：这个名字是否已被别的项目占用？ */
export function isProjectNameTaken(name: string, excludeId?: string): boolean {
  const taken = getAllProjectNames(excludeId);
  return taken.has(name.trim());
}

/**
 * 返回 `base` 的下一个不冲突变体：
 *   - `base` 本身就空闲 → 直接返回 `base`。
 *   - 否则依次试 `base_2`、`base_3` … 直到找到空闲的。
 *   - 举例：当已占用的是「未命名」「未命名_2」，而 `base` 是「未命名」时，
 *     这里返回「未命名_3」。
 *   - `base` 为空或只有空白 → 回落到 `EMPTY_DRAFT_NAME`。
 *
 * 只看索引；在变更之前调用是安全的，
 * 因为 `commitRename` / `upsertProject` 里的 upsert 紧跟在它之后同步执行。
 */
export function findNextAvailableName(base: string, excludeId?: string): string {
  const baseClean = base.trim() || EMPTY_DRAFT_NAME;
  const taken = getAllProjectNames(excludeId);
  if (!taken.has(baseClean)) {
    return baseClean;
  }
  // 匹配候选后缀末尾的「_<数字>」，避免 base 本身以「_<n>」结尾时
  // 陷入死循环 —— 例如用户
  // already named a project "灵感_3" and we start from "灵感_3", we'd
  // 否则会一直与它相撞，而不是找到下一个空闲槽位。
  let suffix = 2;

  while (true) {
    const candidate = `${baseClean}_${suffix}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
    suffix += 1;
    if (suffix > 9999) {
      // 病态情形：撞了 10000 次。直接粘一段时间戳切片。
      return `${baseClean}_${Date.now().toString(36).slice(-4)}`;
    }
  }
}

export function createProject(name?: string): CanvasProject {
  const p: CanvasProject = {
    id: `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: findNextAvailableName(name?.trim() ?? EMPTY_DRAFT_NAME),
    updatedAt: Date.now(),
    nodes: [],
    edges: [],
  };
  upsertProject(p);
  setActive(p.id);
  return p;
}

/**
 * 忘掉当前活跃项目的 id，但不动索引。
 * 用户离开一张空画布时调用（配合 `reapEmptyProject`：回收成功才清 active）。
 */
export function clearActiveIfDraft(pid: string): void {
  if (getActiveId() === pid) {
    removeStorageItem(ACTIVE_KEY);
  }
}

/* 「这条能不能回收」的唯一判据，「回收一条」与「清扫一批」共用它 ——
 * 两份各写一遍时它们已经漂过一次（一处比名字与内容，另一处还多比一项），
 * 而这里的每一项都是「删掉用户东西」的必要条件（§12.12：抽共享内核，
 * 两边只留差异）。
 *
 * `pid` 是**当前活跃项目**时一律不可回收：用户此刻正站在里面。
 * 这条是 ISSUE #1501 的根因 —— 首页「新建项目」走的 `createProject`
 * 会立刻落一行「零节点零连线 + 名字 = 未命名」的索引，于是它**正好命中**
 * 空草稿哨兵，刷新时被这里清掉、连带清掉 active-id，六个项目页签随之消失
 *（`openableViews` 只在 active 非空时列它们）。而沉淀在 `project` 表里的
 * 那几行 `未命名*` 也是同一件事的另一半：本机删了索引、服务端那份没人删。
 *
 * 注意：清扫只对「真的进了索引的行」负责；本地不再有「从不进索引的草稿项目」
 *（ISSUE #4765 起新建一律先命名再创建），这条判据只剩**清理旧版本遗留的
 * 「未命名」空行**这一个职责，且不能对「用户正在用的那一行」负责。 */
function isReapableEmptyDraft(project: CanvasProject, activeId: string | null): boolean {
  if (project.id === activeId) {
    return false;
  }
  if (project.name !== EMPTY_DRAFT_NAME) {
    return false;
  }
  return (project.nodes?.length ?? 0) === 0 && (project.edges?.length ?? 0) === 0;
}

/**
 * 当且仅当该项目是「空 + 默认名」且**不是当前活跃项目**时从索引里移除它
 *（见 `EMPTY_DRAFT_NAME`）。确实回收了才返回 true。
 * 已命名 / 非空的项目**从不**被回收 —— 于是用户特意命名成「空白灵感板」
 * 的空画布能在清回收中活下来。
 */
export function reapEmptyProject(pid: string): boolean {
  const projects = readIndex();
  const p = projects.find((project) => project.id === pid);
  if (!p) {
    return false;
  }
  if (!isReapableEmptyDraft(p, getActiveId())) {
    return false;
  }
  deleteProject(pid);
  return true;
}

/**
 * 清扫项目索引里遗留的空草稿 —— 可能是旧版编辑器留下的，
 * 也可能是用户在本次修复前回访时留下的。返回移除的条数。
 * 画布挂载时调一次，首页挂载时再调一次。
 *
 * **当前活跃项目不在清扫范围内**（判据见 `isReapableEmptyDraft`）：
 * 它是不是「空草稿」与「能不能删」是两件事 —— 用户刚从首页进来、
 * 还什么都没做的那个项目确实是空的，但把它删掉等于把用户踢出上下文，
 * 而 active-id 也就跟着没了（ISSUE #1501）。
 */
export function reapAllEmptyDrafts(): number {
  const all = readIndex();
  const activeId = getActiveId();
  /* 先按当前索引定下要清哪些（判据只算一次，避免边删边看时判据对象变了），
   * 再**逐条走 `deleteProject`** —— 那是「本机删了、服务端那份也要删」的唯一
   * 出口（`deleteProjectOnServer`）。此前这里直接 `writeIndex(survivors)` 就算
   * 完事，于是**每一条被清扫的空草稿都在服务端留下永久的一行**：界面再也指不
   * 回它（索引里没有它了），而 `project` 表里那几个 `未命名` / `未命名_2` /
   * `未命名_3` 就是这么攒出来的（ISSUE #1501）。
   * 逐条删的代价可以忽略：这是挂载时的一次性清扫，且删到最后就是空转。 */
  const doomed = all.filter((project) => isReapableEmptyDraft(project, activeId));
  if (doomed.length === 0) {
    return 0;
  }
  for (const project of doomed) {
    deleteProject(project.id);
  }
  /* 活跃项目本身不在 `doomed` 里，所以走到这里它没被删。但 active-id 可能指向
   * 一条**索引里根本没有的行**（它本来就是个 draft、或索引被外部清过）——
   * 那种悬空 active 指向谁都不存在，留着只会让上层以为「我有项目」而六个
   * 项目页签点进去全落空。是活跃项目就保留，否则清掉。 */
  const survivors = readIndex();
  /* 活跃 id 是持久化里的项目 id，不会是空串 */
  if (activeId !== null && !survivors.some((survivor) => survivor.id === activeId)) {
    removeStorageItem(ACTIVE_KEY);
  }
  return doomed.length;
}

export function setActive(id: string): void {
  writeStorageItem(ACTIVE_KEY, id);
}

export function getActiveId(): string | null {
  return readStorageItem(ACTIVE_KEY);
}

/* ── 「所有项目」那一屏的事实源（ISSUE #1522）─────────────────────────────
 *
 * 服务端为准 + 并集：这一屏此前只读客户端索引（`listProjects()`），而索引是
 * `hydrateFromServer` 对账**之后**的本地副本 —— 于是「服务端有一行、索引里没有」
 * 的分叉一旦出现，那一行在界面上**彻底不可见，也没有任何删除入口**。
 * 实测现场就是 `project` 表里那几行 `未命名*`：`reapAllEmptyDrafts` 早期版本
 * 只清索引、不清服务端（ISSUE #1501 修的是这半边），留下的一批行既进不了列表、
 * 又删不掉。
 *
 * 现在改读**两侧的并集**，并给每一行标出处：
 *   · `server` —— 只存在于服务端（索引里没有它）。界面因此看得见、也能删。
 *   · `local`  —— 只存在于本地索引（刚建、还没推上去，或推送被拒）。仍然显示，
 *                 否则「刚建好的画布」会在这一屏消失（`persistProjectToServer`
 *                 是 fire-and-forget，落定之前必然会有一段这样的窗口）。
 *   · `both`   —— 两侧都有（正常行）。
 *
 * 为什么不干脆只读服务端：本地索引是**离线时唯一有的那一份**，而这一屏有一条
 * 明确的承诺「本地 · 可继续编辑」（见 `WorksGallery`）。只读服务端会让 dev
 * server 未起 / 拉取失败时这一屏直接清空，把「看不见」换成「全都看不见」。
 * 并集 + 标注是信息最全的那一支，代价（两套语义）由 `origin` 这一个字段承担。
 */

/** 一行在「所有项目」屏里的出处。 */
export type ProjectOrigin = "server" | "local" | "both";

export type ProjectListEntry = {
  edges: CanvasProject["edges"];
  id: string;
  name: string;
  nodes: CanvasProject["nodes"];
  origin: ProjectOrigin;
  /** 毫秒时间戳（本地索引与 `fetchServerProjects` 归一后的同一口径）。 */
  updatedAt: number;
};

/**
 * 事件触发取数的短 TTL 合并窗口（ISSUE #4678）：同一拍的结构性事件会让侧栏
 * （use-sidebar-projects）与作品库（use-works-gallery）**各自**全量重拉一次并集
 * —— 同一事件两路各发一次 `project.list`（全列、上限 500 行）。窗口内的第二路
 * 复用**同一在飞 Promise**（不是过期缓存），窗口过了才重新取。
 */
export const EVENT_FETCH_COALESCE_TTL_MS = 2000;

let eventFetchInFlight: Promise<{
  entries: Array<ProjectListEntry>;
  ok: boolean;
}> | null = null;
let eventFetchStartedAt = 0;

/**
 * 「本地 ∪ 服务端」项目并集（侧栏 / 作品库共用的那一条取数）。
 *
 * `coalesce: true` 只给**事件触发**的那一跳（`comfyapp:canvas-store-changed`
 * 的订阅回调）：短 TTL 内共享同一在飞请求，同一拍的结构性事件不再两路各发
 * 一次 `project.list`（ISSUE #4678）。手动 `refresh()` / 挂载首拉 / 动作后的
 * 强制刷新**不带**这个标记 —— 那些必须拿新鲜读数，行为一字不变。
 */
export async function listProjectsWithServer(options?: { coalesce?: boolean }): Promise<{
  entries: Array<ProjectListEntry>;
  ok: boolean;
}> {
  if (options?.coalesce === true) {
    const now = Date.now();
    if (eventFetchInFlight !== null && now - eventFetchStartedAt < EVENT_FETCH_COALESCE_TTL_MS) {
      return eventFetchInFlight;
    }
    const pending = listProjectsWithServerFresh();
    eventFetchInFlight = pending;
    eventFetchStartedAt = now;
    return pending;
  }
  return listProjectsWithServerFresh();
}

/**
 * 并集取数本体：永远全量重取（事件合并壳见 `listProjectsWithServer`）。
 *
 * 这一屏要显示的**全部**项目行：本地索引 ∪ 服务端，按 `updatedAt` 倒序。
 * 同名 id 以 `updatedAt` 较新的一侧为准（与 `hydrateFromServer` 的对账口径一致）
 * —— 不这样的话，同一份画布会在列表里出现两行。
 *
 * 拉取失败返回 `ok: false` + 本地索引那一份：视图据此照常列出本地项目，
 * 并给一句「服务端那份没拉到」的说法（不是把一个空列表端上去）。
 */
async function listProjectsWithServerFresh(): Promise<{
  entries: Array<ProjectListEntry>;
  ok: boolean;
}> {
  const localAll = readIndex();
  const byId = new Map<string, ProjectListEntry>();
  for (const project of localAll) {
    byId.set(project.id, {
      ...project,
      nodes: project.nodes ?? [],
      edges: project.edges ?? [],
      origin: "local",
    });
  }
  try {
    const serverProjects = await fetchServerProjects();
    for (const row of serverProjects) {
      const serverCopy = toCanvasProject(row);
      const local = byId.get(row.id);
      if (!local) {
        byId.set(row.id, { ...serverCopy, origin: "server" });
        continue;
      }
      const newer = serverCopy.updatedAt >= local.updatedAt ? serverCopy : local;
      byId.set(row.id, { ...newer, origin: "both" });
    }
    return { entries: sortByUpdated(byId), ok: true };
  } catch (error) {
    /* 「服务端那份没拉到」与「服务端确实没有这一行」是两件事，读侧要能分辨
     * （`ok: false` ⇒ 界面别把「看不到」说成「不存在」）。日志照旧走
     * `sync-notice` 那一条诊断口 —— 本文件不许自己写 console。 */
    logSyncIssue("读取服务端项目列表失败，本屏只列出本地项目", error);
    return { entries: sortByUpdated(byId), ok: false };
  }
}

function sortByUpdated<T extends { updatedAt: number }>(byId: Map<string, T>): Array<T> {
  return [...byId.values()].sort((left, right) => right.updatedAt - left.updatedAt);
}

/** 读索引成 `id → 项目` 表（对账与单行落盘都从这里起步，别各写一遍）。
 *  同名的排序在 {@link sortByUpdated}：这一族的口径只有「按 `updatedAt` 倒序」一条。 */
function readMap(): Map<string, CanvasProject> {
  return new Map(readIndex().map((project) => [project.id, project]));
}

/**
 * 删**任何一行**（含索引里没有、只在服务端的那一种）。
 *
 * 与 `deleteProject` 的分工是判据而不是便利：`deleteProject` 的名字要在
 * **索引里**找，找不到就只剩「本机无操作」—— 服务端那一行留在原地、界面上
 * 也没有别的入口（这正是 ISSUE #1522 问的那个口子）。这里反过来以 `id` 为准：
 * 本机有就一并清（连带 active-id），服务端那份则照旧走
 * `deleteProjectOnServer` 那一条出口（失败按「重试有没有用」分两档处置）。
 *
 * `name` 由调用方给：索引里有就取索引的，索引里没有的那一行只有服务端给的
 * 名字可作提示文案（`SyncNotice.projectName` 要的是用户认得出的那个词）。
 */
export function deleteProjectEverywhere(id: string, name?: string): void {
  const local = readIndex().find((project) => project.id === id);
  if (local) {
    /* 索引里有 → 交给原有出口：它已经实现「清索引 + 清 active-id + 删服务端」
     * 这三件事，不在这里重抄一遍（§12.12）。 */
    deleteProject(id);
    return;
  }
  /* 索引里没有这行：本机无状态可清，只删服务端那一份。active-id 指向它的
   * 概率极低（索引都没有它），但真指向了就得一起清 —— 否则上层以为「我有
   * 一个项目」，六个项目页签点进去全落空（与 `reapAllEmptyDrafts` 尾部
   * 那条悬空 active 的处理同一口径）。 */
  if (getActiveId() === id) {
    removeStorageItem(ACTIVE_KEY);
  }
  deleteProjectOnServer({
    id,
    name: name ?? "",
    updatedAt: Date.now(),
    nodes: [],
    edges: [],
  });
  emitChanged("delete-remote", id);
}

/** 改项目名（侧栏「项目」行右键菜单，ISSUE #4808）。重名沿用新建那套
 * `findNextAvailableName`（自动 _2/_3 后缀，排除自己；查重面与新建同是
 * 本地索引 —— 服务端本就不强制唯一）。两条落点：
 * 本地索引有这一行 → 走 `upsertProject`（与自动保存同一条推送管道，
 * 「重命名那一拍 name 不同，照发」；侧栏凭 `save` 事件就地改行）；
 * 本地没有（服务端-only，从未在本机打开，没有 nodes/edges 可推）→
 * 只 patch 服务端名字，成功后广播一次 `rename` 让订阅方整表重取。
 * 空名不落（与新建「名称为空不能确认」同口径）；与现名相同是 no-op；
 * 失败处置与镜像写入同一档（`reportMirrorFailure`，不无声）。 */
export async function renameProject(id: string, rawName: string): Promise<void> {
  const name = rawName.trim();
  if (name === "") {
    return;
  }
  const finalName = findNextAvailableName(name, id);
  const local = getProject(id);
  if (local !== null) {
    if (local.name === finalName) {
      return;
    }
    upsertProject({ ...local, name: finalName });
    return;
  }
  if (typeof window === "undefined") {
    return;
  }
  try {
    await vanillaApi.project.patch.mutate({ projectId: id, name: finalName });
  } catch (error) {
    reportMirrorFailure("项目名没能存进服务端", { id, name: finalName }, error);
    return;
  }
  clearSyncFailure(id);
  emitChanged("rename", id);
}
