/* ── 画布项目与**服务端**的同步（#6471 从 `canvas-store` 拆出）──
 * 服务端那一行的形状、拉取与对账落库、推送与删除，以及按 id 打开某一行的
 * 前置（`hydrateProjectFromServer`）。本地索引的读写原语在
 * `canvas-store-internal`。 */

import { fireAndForget } from "~/lib/async/async-action";
import { isPlainRecord, isRecord, isUnknownArray } from "~/lib/is-record";
import type { PersistedEdge, PersistedNode } from "~/lib/project-canvas/canvas-persistence-types";
import {
  clearSyncFailure,
  logSyncIssue,
  reportMirrorFailure,
} from "~/lib/project-canvas/sync-notice";
import { removeStorageItem } from "~/lib/browser-storage";
import { vanillaApi } from "~/trpc/vanilla";

import {
  ACTIVE_KEY,
  emitChanged,
  getActiveId,
  getProject,
  isPersistedEdgeList,
  isPersistedNodeList,
  readIndex,
  readMap,
  sortByUpdated,
  writeIndex,
  type CanvasProject,
} from "./canvas-store-internal";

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
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 旧版本写在盘上的行可能缺这一格
  const nodes = next.nodes ?? [];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部存档的缺键防御）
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
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部存档的缺键防御）
  const nodes = p.nodes ?? [];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部存档的缺键防御）
  const edges = p.edges ?? [];
  lastPushedToServer.set(p.id, { name: p.name, nodes, edges });
  /* 走 `fireAndForget` 而不是 `void fn()`：那条地基的语义就是「不 await、不抛、
   * 失败必须落到一个显式 onError」，`onError` 没有默认值 —— 通道恰恰是这里
   * 最不该被悄悄通用掉的东西（见 `~/lib/async/async-action`）。 */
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
export function deleteProjectOnServer(p: CanvasProject): void {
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

export function deleteProjectLocal(id: string): CanvasProject | null {
  const before = readIndex();
  const removed = before.find((project) => project.id === id);
  writeIndex(before.filter((project) => project.id !== id));
  if (getActiveId() === id) {
    removeStorageItem(ACTIVE_KEY);
  }
  emitChanged("delete", id);
  return removed ?? null;
}

export function deleteProject(id: string): void {
  const removed = deleteProjectLocal(id);
  // 尽力在服务端也删掉。
  if (removed) {
    deleteProjectOnServer(removed);
  }
}

/** 删除任何一行（含索引里没有、只在服务端的那一种），返回服务端是否删成功。 */
export async function deleteProjectEverywhere(id: string, name?: string): Promise<boolean> {
  const local = readIndex().find((project) => project.id === id);
  const target: CanvasProject = local ?? {
    id,
    name: name ?? "",
    updatedAt: Date.now(),
    nodes: [],
    edges: [],
  };
  if (local) {
    deleteProjectLocal(id);
  } else {
    if (getActiveId() === id) {
      removeStorageItem(ACTIVE_KEY);
    }
    emitChanged("delete", id);
  }
  if (typeof window === "undefined") {
    return true;
  }
  try {
    await vanillaApi.project.delete.mutate({ projectId: id });
    clearSyncFailure(id);
    return true;
  } catch (error) {
    /* catch-ignore: 删除失败登记到同步失败提示，由界面与日志出口统一展示 */
    reportMirrorFailure("这份画布没能从服务端删掉", target, error);
    return false;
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

/** 把服务端回包里的行收窄成 `ServerProjectRow`（丢弃形状不对的元素）。 */
function parseServerProjectRows(value: unknown): Array<ServerProjectRow> {
  if (!isUnknownArray(value)) {
    return [];
  }
  const rows: Array<ServerProjectRow> = [];
  for (const item of value) {
    if (!isRecord(item)) {
      continue;
    }
    const id = item["id"];
    const name = item["name"];
    const rawUpdatedAt = item["updatedAt"];
    const updatedAt =
      typeof rawUpdatedAt === "number"
        ? new Date(rawUpdatedAt)
        : typeof rawUpdatedAt === "string" || rawUpdatedAt instanceof Date
          ? rawUpdatedAt
          : null;
    if (typeof id === "string" && typeof name === "string" && updatedAt !== null) {
      rows.push({ ...item, id, name, updatedAt });
    }
  }
  return rows;
}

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
export async function fetchServerProjectsPage(): Promise<{
  hasMore: boolean;
  rows: Array<ServerProjectRow>;
  total: number;
}> {
  const result: unknown = await vanillaApi.project.list.query();
  if (isUnknownArray(result)) {
    const rows = parseServerProjectRows(result);
    return { hasMore: false, rows, total: rows.length };
  }
  if (isPlainRecord(result)) {
    const rows = parseServerProjectRows(result["items"]);
    const total = typeof result["total"] === "number" ? result["total"] : rows.length;
    return { hasMore: result["hasMore"] === true, rows, total };
  }
  return { hasMore: false, rows: [], total: 0 };
}

export async function fetchServerProjects(): Promise<Array<ServerProjectRow>> {
  return (await fetchServerProjectsPage()).rows;
}

/** 把一行服务端记录归一成本地索引用的 `CanvasProject`。 */
export function toCanvasProject(row: ServerProjectRow): CanvasProject {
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
