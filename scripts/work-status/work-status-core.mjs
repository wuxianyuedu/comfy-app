/**
 * work-status-core.mjs —— `pnpm work:status` 的**取值与归并**（纯函数 + 注入执行者）。
 *
 * 入口 `work-status.mjs` 只做参数解析、渲染与退码；这一份负责把各处的读数取回来折成
 * 「一格一格的三态」（`ok` / `unreadable` / `offline`）。拆开的理由只有一条：
 * 一条文件过 400 行就被 lint 的 `max-lines` 拦，而按「取数」与「呈现」拆是职责切分，
 * 不是行数凑数。
 */
import { asArray } from "../ship/ship-build.mjs";
import {
  branchLandingRows,
  fetchPullsForBranches,
  readListHasMore,
  readLocalRefs,
} from "../ship/ship-branches.mjs";
import { cnbJson, makeRunner } from "../ship/ship-exec.mjs";
import { runningAppInstances } from "../launcher-core/port-reap.mjs";
import { resolveDevHandle } from "../platform/dev-handle.mjs";
import { ISSUE_LABEL_ROLES, labelValues } from "../ship/ship-ticket.mjs";
import path from "node:path";
import process from "node:process";

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * 一格的三态：`ok` 读到（哪怕 0 条）· `unreadable` 没读到（带原因）· `offline` 显式跳过。
 * @typedef {"ok" | "unreadable" | "offline"} CellState
 */

/**
 * 一条读数的宽松形状：各格的字段不同（工单 / PR / 分支），并集放在这一处。
 * @typedef {{
 *   number?: number, priority?: string, title?: string, labels?: string[],
 *   branch?: string, mergeable?: string, ci?: string | null, cells?: number,
 *   name?: string, verdict?: string, pr?: number | null, isMerged?: boolean | null,
 *   remote?: boolean, current?: boolean
 * }} Item
 */

/**
 * 一格的读数。
 * @typedef {{ state: CellState, items: Item[], reason?: string, note?: string }} Cell
 */

/**
 * `buildOverview` 的可注入 IO（用例直接喂形状用）。
 *
 * @typedef {{
 *   root?: string,
 *   run?: (cmd: string, args: Array<string>) => { stdout: string, status?: number | null },
 *   slug?: string | null, handle?: string, limit?: number,
 *   offline?: boolean, branchPages?: number, issuePages?: number,
 *   readInstances?: (() => Promise<{ running: boolean, pids: number[], via: string | null }>) | undefined,
 *   env?: Record<string, string | undefined>
 * }} OverviewIo
 */

/**
 * 一次总览的完整读数。
 * @typedef {{
 *   host: string,
 *   slug: string | null,
 *   handle: string,
 *   claims: Cell,
 *   highPriority: Cell,
 *   ciRed: Cell,
 *   pulls: Cell,
 *   branches: Cell,
 *   instances: { state: CellState, running: boolean, pids: number[], via: string | null, reason?: string },
 *   anyUnreadable: boolean
 * }} Overview
 */

/** 默认每格最多列几条（`--limit 0` = 不限）。 */
export const DEFAULT_LIMIT = 20;

/**
 * 分支落地那一格翻几页 PR 清单（每页 100 条）。
 *
 * 有界是刻意的：全量翻（本仓 47 页 / 4646 条）实测 25s，一屏总览不该为此付那笔钱。
 * 没取满的那部分分支落 `no-pull-in-window`（「没取到」），不冒充「没合并」。
 */
export const BRANCH_PULL_PAGES = 5;

/** 开放工单翻几页（每页 100 条）—— 本仓当前 open 单在 1 页内，5 页是宽裕的兜底。 */
export const ISSUE_PAGES = 5;

/**
 * 从 `git remote get-url origin` 的原文取 `组织/仓库`。
 *
 * 与 `scripts/ship/ship-core.mjs` 的 `parseSlug` 同一形状，但刻意不 import 那份所在模块
 * （一个只读总览不该扛整张 ship 内部图）—— 七行轻活、不构成孪生。
 *
 * @param {string} remoteUrl
 * @returns {string | null}
 */
export function parseSlug(remoteUrl) {
  const s = String(remoteUrl || "")
    .trim()
    .replace(/\/+$/, "");
  const m = s.match(/[:/](?<slug>[^/]+\/[^/]+?)(?:\.git)?$/);
  return m ? (m.groups?.["slug"] ?? null) : null;
}

/**
 * `list-issues -v` 的 JSON → 单行读数（号 / 优先级 / 标题）。
 *
 * @param {any} json
 * @returns {{number:number, priority:string, title:string, labels:string[]}[] | null} 认不出时 `null`
 */
export function issueRows(json) {
  const list = asArray(json);
  if (!list) {
    return null;
  }
  return list
    .map((it) => {
      const labels = (Array.isArray(it?.labels) ? it.labels : [])
        .map((/** @type {any} */ l) => (typeof l === "string" ? l : String(l?.name ?? "")))
        .filter(Boolean);
      return {
        number: Number(it?.number ?? 0),
        priority: String(it?.priority ?? "?"),
        title: String(it?.title ?? "")
          .replaceAll(/\s+/g, " ")
          .trim(),
        labels,
      };
    })
    .filter((r) => Number.isInteger(r.number) && r.number > 0);
}

/**
 * `pulls list-pull-commit-statuses -v` 的 JSON → 这一条 PR 的 CI 读数。
 *
 * 只念平台的原值：顶层 `state`（`success` / `failure` / `pending` / 空串）与逐条
 * `statuses[].state`。**不**折成「绿 / 红」—— 那是 `ship --status` 的分类器的事，
 * 这里只把原值摆到屏幕上。
 *
 * @param {any} json
 * @returns {{ state: string, statuses: { state: string, context: string }[] } | null}
 */
export function commitStatusOf(json) {
  const d = json?.data;
  if (!d || typeof d !== "object" || Array.isArray(d)) {
    return null;
  }
  const raw = Array.isArray(d.statuses) ? d.statuses : [];
  return {
    state: String(d.state ?? ""),
    statuses: raw.map((/** @type {any} */ s) => ({
      state: String(s?.state ?? ""),
      context: String(s?.context ?? ""),
    })),
  };
}

/**
 * `pulls list-pulls -v` 的 JSON → 开放 PR 的行（号 / 分支 / mergeable / 标题）。
 *
 * @param {any} json
 * @returns {{number:number, branch:string, mergeable:string, title:string}[] | null}
 */
export function openPullRows(json) {
  const list = asArray(json);
  if (!list) {
    return null;
  }
  return list
    .map((p) => ({
      number: Number(p?.number ?? 0),
      branch: String(p?.head?.ref ?? "").replace(/^refs\/heads\//, ""),
      mergeable: String(p?.mergeable_state ?? "unknown"),
      title: String(p?.title ?? "")
        .replaceAll(/\s+/g, " ")
        .trim(),
    }))
    .filter((r) => Number.isInteger(r.number) && r.number > 0);
}

/** @param {number} limit @param {any[]} items */
function capped(limit, items) {
  return limit > 0 ? items.slice(0, limit) : items;
}

/**
 * 我领取中的单 —— `处理人:<我的短名>` 且在 open 清单里（与 `ship --claims` 同一条判据：
 * 认 `处理人:` 这一枚「当前状态」标签，不认 `参与人:`）。
 *
 * 先在全量开放工单上筛出领取中的，再按 `limit` 截断 —— 顺序反过来会让排在截断线之外的
 * 领取单从屏上消失（读出「我没有领取中的单」的假象）。
 *
 * @param {{ issues:{state:CellState, items:any[], reason?:string, note?:string}, handle:string, limit?:number }} io
 * @returns {Cell}
 */
export function claimsCell({ issues, handle, limit = DEFAULT_LIMIT }) {
  if (issues.state !== "ok") {
    return { state: issues.state, items: [], ...(issues.reason ? { reason: issues.reason } : {}) };
  }
  if (String(handle).trim() === "") {
    return {
      state: "unreadable",
      items: [],
      reason: "取不到留痕短名（--handle / COMFYAPP_DEV_HANDLE）",
    };
  }
  const rows = issues.items.filter((r) =>
    labelValues(r.labels, ISSUE_LABEL_ROLES.handler).includes(handle),
  );
  return { state: "ok", items: capped(limit, rows), ...(issues.note ? { note: issues.note } : {}) };
}

/**
 * 平台当前 open 的 Issue（翻页取全，窗口取不满时明说「没取到」）。
 *
 * 三格（高优待办 / CI 红单 / 领取中）共用这一份取数：它们的分组不同，取的是同一张清单。
 *
 * @param {{ run:any, slug:string|null, maxPages?:number }} io
 * @returns {{ state: CellState, items: {number:number,priority:string,title:string,labels:string[]}[], reason?: string, note?: string }}
 */
export function openIssues({ run, slug, maxPages = 5 }) {
  if (!slug) {
    return { state: "unreadable", items: [], reason: "取不到仓库 slug" };
  }
  /** @type {NonNullable<ReturnType<typeof issueRows>>} */
  let rows = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const got = cnbJson(run, [
      "issues",
      "list-issues",
      "--repo",
      slug,
      "--state",
      "open",
      "--page",
      String(page),
      "--page-size",
      "100",
      "-v",
    ]);
    const batch = got ? issueRows(got.json) : null;
    if (!batch) {
      return {
        state: "unreadable",
        items: [],
        reason: "cnb 未取到开放工单（不在 / 离线 / 无权限）",
      };
    }
    rows = [...rows, ...batch];
    const more = got ? readListHasMore(got.json) : null;
    if (batch.length === 0 || more === false || (more === null && batch.length < 100)) {
      return { state: "ok", items: rows };
    }
  }
  return {
    state: "ok",
    items: rows,
    note: `开放工单只取了 ${maxPages} 页 —— 页界之外的单没取到（不是「没有」）`,
  };
}

/**
 * 待处理高优单（`state=open` 且 `P0` / `P1`）。
 *
 * 优先级走平台原生字段（`priority`，来源就是 `list-issues` 的原值），排序「先 P0、再 P1、
 * 同级按号倒序」与 `dev:next` 的开放工单同一个排法。
 *
 * @param {{ issues:{state:CellState, items:any[], reason?:string, note?:string}, limit?:number }} io
 * @returns {Cell}
 */
export function highPriorityCell({ issues, limit = DEFAULT_LIMIT }) {
  if (issues.state !== "ok") {
    return { state: issues.state, items: [], ...(issues.reason ? { reason: issues.reason } : {}) };
  }
  const rows = issues.items
    .filter((r) => r.priority === "P0" || r.priority === "P1")
    .sort((a, b) => a.priority.localeCompare(b.priority) || b.number - a.number);
  return { state: "ok", items: capped(limit, rows), ...(issues.note ? { note: issues.note } : {}) };
}

/**
 * CI 红单：机器自起的单（`提单人:ci-daily` / `提单人:ci-pr`）里**仍 open** 的那些。
 *
 * 判据只有标签的原值 —— 机器流水线建的单用 `machineHandle("ci-daily" | "ci-pr")` 署名
 * （`scripts/platform/dev-handle.mjs`），前缀都是 `ci-`；这里不猜标题、不看正文。
 *
 * @param {{ issues:{state:CellState, items:any[], reason?:string, note?:string}, limit?:number }} io
 * @returns {Cell}
 */
export function ciRedCell({ issues, limit = DEFAULT_LIMIT }) {
  if (issues.state !== "ok") {
    return { state: issues.state, items: [], ...(issues.reason ? { reason: issues.reason } : {}) };
  }
  const rows = issues.items.filter((r) =>
    labelValues(r.labels, ISSUE_LABEL_ROLES.author).some((v) => v.startsWith("ci-")),
  );
  return { state: "ok", items: capped(limit, rows), ...(issues.note ? { note: issues.note } : {}) };
}

/**
 * 开放 PR 及各自的 CI 原值。
 *
 * 每一条 PR 另发一次 `list-pull-commit-statuses`（平台没有批量口）—— 取不到时那一条的
 * `ci` 留 `null` 并带原因，**不**折成「绿」。
 *
 * @param {{ run:any, slug:string|null, limit:number }} io
 * @returns {Cell}
 */
export function pullsCell({ run, slug, limit }) {
  if (!slug) {
    return { state: "unreadable", items: [], reason: "取不到仓库 slug" };
  }
  const got = cnbJson(run, [
    "pulls",
    "list-pulls",
    "--repo",
    slug,
    "--state",
    "open",
    "--page-size",
    "100",
    "-v",
  ]);
  const rows = got ? openPullRows(got.json) : null;
  if (!rows) {
    return {
      state: "unreadable",
      items: [],
      reason: "cnb 未取到开放 PR 清单（不在 / 离线 / 无权限）",
    };
  }
  const items = capped(limit, rows).map((r) => {
    const st = cnbJson(run, [
      "pulls",
      "list-pull-commit-statuses",
      "--repo",
      slug,
      "--number",
      String(r.number),
      "-v",
    ]);
    const ci = st ? commitStatusOf(st.json) : null;
    return {
      ...r,
      ci: ci ? ci.state || "(空)" : null,
      cells: ci ? ci.statuses.length : 0,
    };
  });
  return { state: "ok", items };
}

/**
 * 本地分支的「落地了没有」—— 判据只有 PR 的 `is_merged`（与 `ship --branches` 同一份）。
 *
 * 取数窗口是**有界**的：一屏总览不该为了对照几条本地分支去翻几十页 PR 清单（实测全量
 * 47 页 / 4646 条要 25s）。窗口默认 5 页（`BRANCH_PULL_PAGES`），**没取满时窗口外的分支
 * 落 `no-pull-in-window` = 「没取到」，不是「没合并」** —— 与 `--branches` 同一套三态。
 *
 * @param {{ run:any, slug:string|null, limit:number, maxPages?:number }} io
 * @returns {Cell}
 */
export function branchesCell({ run, slug, limit, maxPages = BRANCH_PULL_PAGES }) {
  const refs = readLocalRefs(run, "origin");
  if (!refs.ok) {
    return { state: "unreadable", items: [], reason: refs.note ?? "读不到本地分支清单" };
  }
  const trunk = trunkBranchOf(run);
  const candidates = refs.branches.filter((b) => b.name !== trunk);
  if (candidates.length === 0) {
    return { state: "ok", items: [], note: `本地只有主干 ${trunk}` };
  }
  if (!slug) {
    return { state: "unreadable", items: [], reason: "取不到仓库 slug" };
  }
  const fetched = fetchPullsForBranches(run, slug, { maxPages });
  if (!fetched.ok) {
    return { state: "unreadable", items: [], reason: fetched.note ?? "取不到 PR 清单" };
  }
  const rows = branchLandingRows(candidates, fetched.pulls, refs.remoteRefs, refs.current, {
    windowComplete: fetched.windowComplete,
  });
  return {
    state: "ok",
    items: capped(limit, rows),
    note: fetched.windowComplete
      ? `PR 清单取了 ${fetched.pages} 页 / ${fetched.pulls.length} 条（窗口取满）`
      : `PR 清单只取了 ${fetched.pages} 页 / ${fetched.pulls.length} 条（窗口**没取满**）—— 窗口外的分支是「没取到」，不是「没合并」`,
  };
}

/**
 * 主干分支名：读 `refs/remotes/origin/HEAD`（零网络），读不到回落 `master`。
 *
 * @param {(cmd:string,args:string[])=>any} run
 * @returns {string}
 */
function trunkBranchOf(run) {
  const r = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const raw = String(r?.stdout ?? "").trim();
  if (r?.status !== 0 || raw === "") {
    return "master";
  }
  const slash = raw.indexOf("/");
  return slash === -1 ? raw : raw.slice(slash + 1);
}

/**
 * 本检出实例（硬规则 9 的唯一判据：`runningAppInstances`）。
 *
 * @param {{ readInstances?: (() => Promise<{running:boolean,pids:number[],via:string|null}>) | undefined }} io
 * @returns {Promise<Overview["instances"]>}
 */
async function instancesCell(io) {
  const read = io.readInstances ?? (() => runningAppInstances(ROOT));
  try {
    const got = await read();
    return {
      state: "ok",
      running: Boolean(got.running),
      pids: Array.isArray(got.pids) ? got.pids : [],
      via: got.via ?? null,
    };
  } catch {
    return {
      state: "unreadable",
      running: false,
      pids: [],
      via: null,
      reason: "端口 / 进程探测没跑起来（不是「没有实例」）",
    };
  }
}

/**
 * 聚合一次总览。每格自带 `state`，不互相顶替。
 *
 * @param {OverviewIo} [io]
 * @returns {Promise<Overview>}
 */
export async function buildOverview(io = {}) {
  const root = io.root ?? ROOT;
  const run = io.run ?? makeRunner(root);
  const env = io.env ?? process.env;
  const handle = io.handle ?? resolveDevHandle({ root, env }).name;
  const limit = io.limit ?? DEFAULT_LIMIT;
  const offline = Boolean(io.offline);
  const slug =
    io.slug === undefined ? parseSlug(run("git", ["remote", "get-url", "origin"]).stdout) : io.slug;

  /** @type {Cell} */
  const offlineCell = { state: "offline", items: [] };
  /* 工单那三格共用一次取数（同一张 open 清单，分组不同）—— 不为「分组」多发三轮网络。 */
  const issues = offline
    ? offlineCell
    : openIssues({ run, slug, maxPages: io.issuePages ?? ISSUE_PAGES });
  const claims = offline ? offlineCell : claimsCell({ issues, handle, limit });
  const highPriority = offline ? offlineCell : highPriorityCell({ issues, limit });
  const ciRed = offline ? offlineCell : ciRedCell({ issues, limit });
  const pulls = offline ? offlineCell : pullsCell({ run, slug, limit });
  /** @type {Cell} */
  const branches = offline
    ? { state: "offline", items: [] }
    : branchesCell({ run, slug, limit, maxPages: io.branchPages ?? BRANCH_PULL_PAGES });
  const instances = await instancesCell({ readInstances: io.readInstances });
  const anyUnreadable = [claims, highPriority, ciRed, pulls, branches, instances].some(
    (c) => c.state === "unreadable",
  );
  return {
    host: root,
    slug,
    handle,
    claims,
    highPriority,
    ciRed,
    pulls,
    branches,
    instances,
    anyUnreadable,
  };
}
