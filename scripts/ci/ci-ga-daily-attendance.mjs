/**
 * GA `daily.yml` 每日出勤取数面。
 *
 * 定时执行者迁到 GitHub Actions 之后，CNB 构建列表里不会出现每日 `schedule`；
 * 本文件给 `check-daily-attendance` 补 GA 取数面，CNB 历史仍由 `classifyBuildOutcome()` 走。
 * 退码与 `check-daily-attendance` 同口径：0 出勤 / 1 缺勤 / 2 没结论。
 */
import { DEFAULT_MIRROR_REPO } from "./ci-ga-dispatch.mjs";
import { findTriggerTarget } from "./ci-ga-trigger-map.mjs";
import { RED_RUN_CONCLUSIONS } from "./ci-github-verdict-read.mjs";

/** 当前每日定时执行者的 workflow 文件名（从 `GA_TRIGGER_TARGETS` 取，不另抄第二份）。 */
export const GA_DAILY_WORKFLOW = findTriggerTarget("daily")?.workflow ?? "daily.yml";

/** GA 每日档镜像仓默认坐标（`GITHUB_MIRROR_REPO` 可覆盖；与 `ci-ga-dispatch` 同一字面值）。 */
export const GA_DAILY_MIRROR_REPO = DEFAULT_MIRROR_REPO;

/** `daily.yml` 哪些事件算每日派发：定时 + 同一份清单的手动口；不收其它 workflow 的 run。 */
export const GA_DAILY_EVENTS = Object.freeze(["schedule", "workflow_dispatch"]);

/** GA `daily.yml` 的 `conclusion` 里算整跑绿的值（其余不判为绿；红档复用 `RED_RUN_CONCLUSIONS`）。 */
export const GA_GREEN_CONCLUSIONS = Object.freeze(["success", "neutral", "skipped"]);

/** GA 分页缺省；调用方可用 `check-daily-attendance` 的同值覆盖。 */
export const GA_FETCH_PAGE_SIZE = 60;
export const GA_FETCH_MAX_PAGES = 8;

/**
 * 对象收窄。
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * 从对象里读字符串字段，认不出回空串。
 * @param {unknown} record
 * @param {string} key
 */
function stringField(record, key) {
  if (!isRecord(record)) {
    return "";
  }
  const value = record[key];
  return typeof value === "string" ? value : "";
}

/**
 * GitHub `workflow_run.created_at` / `gh run list.createdAt` 两种键都收。
 * @param {unknown} run
 */
function gaCreatedAt(run) {
  return stringField(run, "createdAt") || stringField(run, "created_at");
}

/**
 * GitHub run 号（`id` / `databaseId`）转成可念字符串。
 * @param {unknown} run
 */
function gaSn(run) {
  if (!isRecord(run)) {
    return "";
  }
  const id = run["id"] ?? run["databaseId"] ?? run["node_id"];
  return id === undefined || id === null ? "" : String(id);
}

/**
 * 跑的是不是 `daily.yml` 本身。
 * @param {unknown} run
 */
function gaDailyWorkflow(run) {
  const workflowPath = stringField(run, "path");
  return workflowPath === "" || workflowPath.endsWith(`.github/workflows/${GA_DAILY_WORKFLOW}`);
}

/**
 * 一条 GA run 算不算「每日那一跑」的派发：必须是 `daily.yml`，且事件是
 * `schedule` 或同一份清单的 `workflow_dispatch`；单跑 workflow 不算每日出勤。
 *
 * @param {unknown} run GitHub workflow run
 * @returns {boolean}
 */
export function isGaDailyRun(run) {
  if (!isRecord(run)) {
    return false;
  }
  return GA_DAILY_EVENTS.includes(stringField(run, "event")) && gaDailyWorkflow(run);
}

/**
 * `daily.yml` 的 `schedule` 事件单独取；`workflow_dispatch` 不冒充定时。
 * @param {unknown} run
 */
export function isGaScheduledDailyRun(run) {
  return isGaDailyRun(run) && stringField(run, "event") === "schedule";
}

/**
 * 每日 GA run 按创建时刻新→旧。
 * @param {unknown[]} runs
 */
function gaDailyRuns(runs) {
  return (Array.isArray(runs) ? runs : []).filter(isGaDailyRun).sort((a, b) => {
    const ta = Date.parse(gaCreatedAt(a));
    const tb = Date.parse(gaCreatedAt(b));
    const sa = Number.isNaN(ta) ? 0 : ta;
    const sb = Number.isNaN(tb) ? 0 : tb;
    return sb - sa;
  });
}

/**
 * GA `daily.yml` run → 同一种 `AttendanceVerdict`。
 *
 * @typedef {object} GaAttendanceInput
 * @property {unknown[]} runs `GET /repos/{repo}/actions/workflows/daily.yml/runs` 的 `workflow_runs`
 * @property {number} now 现在时刻（毫秒）
 * @property {number} windowHours 窗口小时数
 *
 * @typedef {object} GaAttendanceVerdict
 * @property {number} code 0 出勤 / 1 缺勤 / 2 没结论
 * @property {"present" | "absent" | "cancelled" | "running" | "unknown"} verdict 落在哪一档
 * @property {string} headline 念给人的那一句
 * @property {string[]} evidence 逐格读数
 * @property {number | null} ageHours 距「现在」几小时；认不出来时 null
 * @property {string | null} sn 判的是哪一跑；一次派发都没有时 null
 *
 * @param {GaAttendanceInput} input
 * @returns {GaAttendanceVerdict}
 */
export function judgeGaAttendance({ runs, now, windowHours }) {
  const latest = gaDailyRuns(runs)[0];
  if (!latest) {
    return {
      code: 1,
      verdict: "absent",
      headline: "缺勤 ✗ GA `daily.yml` 窗口内一次每日类派发都没有（schedule / workflow_dispatch）",
      evidence: [],
      ageHours: null,
      sn: null,
    };
  }
  const sn = gaSn(latest);
  const event = stringField(latest, "event");
  const status = stringField(latest, "status").toLowerCase();
  const conclusion = stringField(latest, "conclusion").toLowerCase();
  const createdText = gaCreatedAt(latest);
  const created = Date.parse(createdText);
  const url = stringField(latest, "html_url") || stringField(latest, "url");
  if (Number.isNaN(created)) {
    return {
      code: 2,
      verdict: "unknown",
      headline: `未校验 ? GA daily.yml 最近一次派发「${sn}」的创建时间读不出 —— 不构成结论`,
      evidence: [],
      ageHours: null,
      sn,
    };
  }
  const ageHours = (now - created) / 3_600_000;
  const evidence = [
    `GA daily.yml 最近一次派发：${sn} · 事件 ${event || "(没给)"} · ` +
      `status ${status || "(没给)"} · conclusion ${conclusion || "(没给)"} · ` +
      `${createdText}（${ageHours.toFixed(1)} 小时前）${url === "" ? "" : ` · ${url}`}`,
  ];
  if (status === "cancelled" || conclusion === "cancelled") {
    return {
      code: 2,
      verdict: "cancelled",
      headline: `没结论 ? GA daily.yml ${sn} 那一跑被取消 —— 它没有验证过任何产物，下一动作是重跑`,
      evidence,
      ageHours,
      sn,
    };
  }
  if (status !== "completed") {
    return {
      code: 2,
      verdict: status === "" ? "unknown" : "running",
      headline:
        status === ""
          ? `未校验 ? GA daily.yml ${sn} 的 status 读不出 —— 不替平台编结论`
          : `没结论 ? GA daily.yml ${sn} 还在跑（status=${status}）—— 等它到终态再看`,
      evidence,
      ageHours,
      sn,
    };
  }
  if (conclusion === "") {
    return {
      code: 2,
      verdict: "unknown",
      headline: `未校验 ? GA daily.yml ${sn} 已完成但 conclusion 读不出 —— 不构成结论`,
      evidence,
      ageHours,
      sn,
    };
  }
  if (GA_GREEN_CONCLUSIONS.includes(conclusion)) {
    if (ageHours <= windowHours) {
      return {
        code: 0,
        verdict: "present",
        headline: `出勤 ✓ GA daily.yml ${sn} 在 ${ageHours.toFixed(1)} 小时前跑完，整跑 ${conclusion}`,
        evidence,
        ageHours,
        sn,
      };
    }
    return {
      code: 1,
      verdict: "absent",
      headline: `缺勤 ✗ GA daily.yml 最近一次是绿的，但已经 ${ageHours.toFixed(1)} 小时没有下一次（窗口 ${windowHours}h）`,
      evidence,
      ageHours,
      sn,
    };
  }
  if (RED_RUN_CONCLUSIONS.has(conclusion)) {
    return {
      code: 1,
      verdict: "absent",
      headline: `缺勤 ✗ GA daily.yml ${sn} 那一跑真失败（conclusion=${conclusion}）`,
      evidence,
      ageHours,
      sn,
    };
  }
  return {
    code: 2,
    verdict: "unknown",
    headline: `未校验 ? GA daily.yml ${sn} 的 conclusion=${conclusion} 不认识 —— 不替平台编结论`,
    evidence,
    ageHours,
    sn,
  };
}

/**
 * @typedef {object} GaWindow
 * @property {unknown[] | null} list
 * @property {boolean} covered
 * @property {number} pages
 * @property {number | null} oldestMs
 * @property {string} note
 * @property {string | null} failure
 */

/**
 * GitHub run 创建时刻。
 * @param {unknown} run
 */
function gaCreatedMs(run) {
  const parsed = Date.parse(gaCreatedAt(run));
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * @typedef {object} GaPageInput
 * @property {typeof fetch} fetchImpl
 * @property {string} url
 * @property {Record<string, string>} headers
 * @property {number} page
 * @property {number} perPage
 * @property {number} maxPages
 * @property {number} horizonMs
 * @property {number} pages
 * @property {unknown[]} acc
 * @property {number | null} oldestMs
 */

/**
 * 取 GA 分页：递归而不是 `await` 进循环（`no-await-in-loop`）。
 * @param {GaPageInput} input
 */
async function readGaPages(input) {
  const { fetchImpl, url, headers, page, perPage, maxPages, horizonMs, pages, acc, oldestMs } =
    input;
  let res;
  try {
    res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    return {
      list: pages === 0 ? null : acc,
      covered: false,
      pages,
      oldestMs,
      note: `第 ${page} 页取不到（已翻 ${pages} 页）`,
      failure: `取不到 GA daily.yml 构建列表（${error instanceof Error ? error.name : "fetch-error"}）`,
    };
  }
  if (!res.ok) {
    return {
      list: pages === 0 ? null : acc,
      covered: false,
      pages,
      oldestMs,
      note: `第 ${page} 页取不到（已翻 ${pages} 页）：HTTP ${res.status}`,
      failure: `取不到 GA daily.yml 构建列表（HTTP ${res.status}）`,
    };
  }
  /** @type {unknown} */
  let json;
  try {
    json = await res.json();
  } catch {
    return {
      list: pages === 0 ? null : acc,
      covered: false,
      pages,
      oldestMs,
      note: `第 ${page} 页不是 JSON（已翻 ${pages} 页）`,
      failure: "取不到 GA daily.yml 构建列表（响应不是 JSON）",
    };
  }
  const rawBatch = isRecord(json) ? json["workflow_runs"] : null;
  const batch = Array.isArray(rawBatch) ? rawBatch : null;
  if (batch === null) {
    return {
      list: pages === 0 ? null : acc,
      covered: false,
      pages,
      oldestMs,
      note: `第 ${page} 页缺 workflow_runs（已翻 ${pages} 页）`,
      failure: "取不到 GA daily.yml 构建列表（响应缺 workflow_runs）",
    };
  }
  const nextPages = pages + 1;
  const nextAcc = [...acc, ...batch];
  const createdTimes = batch.map(gaCreatedMs);
  const batchOldest = createdTimes.filter((t) => typeof t === "number");
  const nextOldest = batchOldest.length > 0 ? Math.min(...batchOldest) : oldestMs;
  const exhausted = batch.length < perPage;
  if (exhausted || (nextOldest !== null && nextOldest <= horizonMs) || nextPages >= maxPages) {
    const covered = exhausted || (nextOldest !== null && nextOldest <= horizonMs);
    const span = `${nextPages} 页 / ${nextAcc.length} 条 · 最早 ${
      nextOldest === null ? "(认不出时刻)" : new Date(nextOldest).toISOString()
    }`;
    return {
      list: nextAcc,
      covered,
      pages: nextPages,
      oldestMs: nextOldest,
      note: covered
        ? `取满窗口：${span}${exhausted ? " · 已到列表末尾" : ""}`
        : `没取满窗口，撞在页数上界：${span}`,
      failure: null,
    };
  }
  const nextUrl = new URL(url);
  nextUrl.searchParams.set("page", String(page + 1));
  return readGaPages({
    ...input,
    url: nextUrl.toString(),
    page: page + 1,
    pages: nextPages,
    acc: nextAcc,
    oldestMs: nextOldest,
  });
}

/**
 * 取 GA `daily.yml` 近窗口 run 列表。网络失败 ⇒ `list=null` / `failure`，由 `main` 回退 CNB 历史。
 * 公开镜像仓不带 token 也能读；不把任何 token 打进日志。`fetchImpl` 供离线用例注入。
 *
 * @param {{repo?:string,windowHours:number,now?:number,perPage?:number,maxPages?:number,fetchImpl?:typeof fetch}} input
 * @returns {Promise<GaWindow>}
 */
export async function fetchGaDailyRuns({
  repo = GA_DAILY_MIRROR_REPO,
  windowHours,
  now = Date.now(),
  perPage = GA_FETCH_PAGE_SIZE,
  maxPages = GA_FETCH_MAX_PAGES,
  fetchImpl = fetch,
}) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const safeRepo = String(repo ?? GA_DAILY_MIRROR_REPO).trim() || GA_DAILY_MIRROR_REPO;
  const safePerPage = Math.max(1, Number.isFinite(perPage) ? perPage : GA_FETCH_PAGE_SIZE);
  const safeMaxPages = Math.max(1, Number.isFinite(maxPages) ? maxPages : GA_FETCH_MAX_PAGES);
  const horizonMs = now - windowHours * 3_600_000;
  const url = new URL(
    `https://api.github.com/repos/${safeRepo}/actions/workflows/${GA_DAILY_WORKFLOW}/runs`,
  );
  url.searchParams.set("per_page", String(safePerPage));
  url.searchParams.set("page", "1");
  /** @type {Record<string, string>} */
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Cache-Control": "no-cache",
    "User-Agent": "comfy-app-check-daily-attendance",
  };
  return readGaPages({
    fetchImpl,
    url: url.toString(),
    headers,
    page: 1,
    perPage: safePerPage,
    maxPages: safeMaxPages,
    horizonMs,
    pages: 0,
    acc: [],
    oldestMs: null,
  });
}
