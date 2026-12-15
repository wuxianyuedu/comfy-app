/* ── 画布项目持久化（可命名、可多个） ──
 * 用一套「项目索引」取代旧的单草稿 localStorage 键，
 * 让用户可以保留多个命名画布并安全切换。
 */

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
  readIndex,
  setActive,
  sortByUpdated,
  type CanvasProject,
} from "./canvas-store-internal";
import {
  deleteProject,
  deleteProjectOnServer,
  fetchServerProjects,
  toCanvasProject,
  upsertProject,
} from "./canvas-store-server";
import { EMPTY_DRAFT_NAME, findNextAvailableName } from "./canvas-store-names";
/* 拆件（#6471）后索引原语、服务端同步与取名各自成模块：入口原样转出，
 * 界面层的 import 路径与出口名零改动。 */
export type { CanvasProject, CanvasStoreChangeReason } from "./canvas-store-internal";
export { getProject, listProjects } from "./canvas-store-internal";
export { getActiveId, setActive } from "./canvas-store-internal";
export * from "./canvas-store-names";
export * from "./canvas-store-server";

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
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部存档的缺键防御）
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
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部存档的缺键防御）
      nodes: project.nodes ?? [],
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（外部存档的缺键防御）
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
