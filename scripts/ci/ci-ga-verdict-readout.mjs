#!/usr/bin/env node
/**
 * `ci-ga-verdict-readout.mjs` —— PR 主列末尾的**承重回读格**（ISSUE #3378 转正）。
 *
 * ## 它替掉的是哪一段
 *
 * 旧 `GitHub 判决回读` 在自托管机上出站轮询 `api.github.com` 的 Actions
 * conclusion（45m 预算），再把几十 MB 日志压成分块打印，最后由
 * `GitHub 判决判定` 折成退码。自托管机到 github.com 的出网间歇不通，而
 * 托管机稳 —— 这一格把「CNB 出站去拉 GitHub 结论」换成「**站内读 GA 送回来的
 * 结论**」：读的是 `GET /{repo}/-/pulls/{n}/commit-statuses`，api.cnb.cool，
 * 与 `GitHub 镜像同步` 那格 `cnb pulls get-pull` 回读同一枚平台注入的
 * `CNB_TOKEN`、同一套站内链路。`ci-github-verdict-*` 那一族出站轮询与日志脚本
 * 保留在盘上，供 `pnpm ship --gh-logs` 按需复验与快速回退，不再在 PR 上跑。
 *
 * ## 数据源只有一个
 *
 * GA `pr-gate.yml` 的收尾 job（`if: always()`）用 `CNB_TRIGGER_TOKEN` 起一条
 * `api_trigger_ga_verdict` 短 build，把 `conclusion` 折成 `GA_VERDICT` 送回；
 * 平台把那条 build 的终态写进**本 PR 预合并 sha** 的 commit-statuses，context
 * 前缀 `cnb/api_trigger_ga_verdict/`。本格只认这一条 context 的**终态**：
 * success ⇒ 绿、failure/error ⇒ 红、pending/running ⇒ 还没判完、缺席/超时 ⇒
 * 没判过（fail-closed）。`cnb/pull_request/*` 那条 context 是**自己这一跑**，
 * 不能拿它给自己作证（自指面），聚合也不读它。
 *
 * ## fail-closed 三态
 *
 * 0 = 读到明确绿；1 = 读到明确红；2 = 没判过（前提不全 / 平台没回 / 到预算
 * 仍 pending 或 status 缺席）。2 与 1 一样折成流水线红，绝不让「GA 没送回来」
 * 被读成绿；占位腿因此不需要 —— 主列这条 build 自己活到出结论，超时即红。
 *
 * ## 判红时那条「错误日志怎么取」的指针
 *
 * 本格只回读 GA 送回的**结论**（commit-statuses），日志里没有失败 job 的正文。
 * 判红时看日志的人/AI 最容易卡在「看了这几行，不知道真正的错误日志去哪找」：
 * 正文由 GA 收尾 job 搬到 CNB（附件 + PR 评论/描述镜像，§13.5.33.4/.6），
 * 本地取回入口是 `pnpm ship --gh-logs pr:<号>`。于是明确判红（code=1）那一眼
 * 多打几行只读提示，把这条入口念出来。绿 / 没判过都不打，避免「没判过」被读成
 * 「有日志可取」；不改三态、不改退码、不发网络请求，`--json` 仍只给一行机器读数。
 *
 * ## 用法
 *
 * ```text
 * node scripts/ci/ci-ga-verdict-readout.mjs --pr <IID> --repo <slug> \
 *   [--budget-ms <毫秒>] [--poll-ms <毫秒>] [--json] [--dry-run]
 * ```
 *
 * 令牌取 `CNB_TOKEN`（平台注入）或 `CNB_TRIGGER_TOKEN`。PR 号 / 仓库 slug
 * 从平台注入的 `CNB_PULL_REQUEST_IID` / `CNB_REPO_SLUG` 兜底。
 */
import path from "node:path";
import process from "node:process";

import { CODE } from "./ci-github-mirror-push.mjs";
import { readOption } from "./ci-ga-verdict-callback.mjs";
import { readDispatchEvidence, renderDispatchEvidence } from "./ci-ga-verdict-evidence.mjs";
import { RETRY_BACKOFF_MS } from "./ci-mirror-retry-policy.mjs";
import { asArray } from "../ship/ship-build.mjs";
import { cnbJson, makeRunner } from "../ship/ship-exec.mjs";

/** 单次读数请求的墙钟预算（#4446）：无 `signal` 的 fetch 在对端不回话时会挂到
 *  undici 的默认超时；与同族请求层（`ci-github-verdict-request.mjs` 的 30s 档）
 *  对齐。 */
const REQUEST_TIMEOUT_MS = 30_000;

/** 网络类失败连续多少次才放弃整个轮询（#4446）：单次抖动（连接重置 / 代理闪断）
 *  不再直接把剩余的二三十分钟预算丢掉——预算内记一行读数、按退避阶梯续轮；
 *  连续 3 次仍发不出去才落「没判过」（fail-closed 方向不变）。 */
const MAX_CONSECUTIVE_REQUEST_FAILURES = 3;

/** 回调/占位共用的 context 前缀（与 `CALLBACK_EVENT` 同源）。 */
export const STATUS_PREFIX = "cnb/api_trigger_ga_verdict";

/** CNB OpenAPI 的缺省服务地址。 */
export const DEFAULT_API_ENDPOINT = "https://api.cnb.cool";

/** 站内短轮询的缺省预算（GA 判据跑完通常远小于它；超时即「没判过」）。
 *
 * 预算对齐 **GA 的最坏路径**（#3593）：`pr-gate.yml` 最重的 `heavy-gates` job 顶层
 * `timeout-minutes: 60`，收尾回调 job（`ga-verdict-callback`）再要 5m，加派发/排队
 * 余量 5m ⇒ 70m。旧值 45m 比 GA 自己的预算还短：GA 正常跑满被 cancel 后才由
 * `if: always()` 发回调时，这里先到点判「没判过」—— 红的是「没等到」，不是 GA 判了红。
 * **别单独动这个数**：`tests/ci-ga-verdict-readout.test.ts` 的不变式用例会拿
 * `pr-gate.yml` 的 job 预算现算这条下限 —— 抬 GA 的 job 预算而不抬这里，当场红。
 *
 * #5807 曾把它压到 30m（「PR 在 30m 上一定出结论」），随后退回 70m：30m 比 GA 自己的
 * 最坏路径还短，等于**用「没等到」替 GA 抢答**。真正该治的不是预算长度，而是
 * 「推送镜像失败后还在等一个永远不会来的结论」—— 那一格由**开跑前取证**兜住
 * （{@link readDispatchEvidence}），与本预算并存：派发失败 ⇒ 一秒不轮询。
 */
export const DEFAULT_BUDGET_MS = 70 * 60 * 1000;

/** 两眼之间的间隔。10s：GA 结论落地后，这里最多再等一个间隔才把 PR 翻绿/翻红
 *  ——「GA 侧已经绿了、CNB 侧迟迟不翻」的体感直接由这个间隔决定（ISSUE #3924）；
 *  70m 预算下 10s 一眼的开销可忽略。 */
export const DEFAULT_POLL_MS = 10 * 1000;

/** 明确终态词：绿一档、红一档，其余都算「还没判完」。 */
const GREEN_STATES = new Set(["success"]);
const RED_STATES = new Set(["failure", "error"]);

/**
 * 一次 HTTP 读数的最小形状（注入面用）。
 *
 * @typedef {{ok: boolean, status: number, json: () => Promise<any>}} FetchResponse
 * @typedef {(url: string, init: {headers: Record<string, string>}) => Promise<FetchResponse>} FetchLike
 */

/**
 * 是能按键取值的对象吗（不做类型断言）。
 *
 * @param {unknown} value 任意值
 * @returns {value is Record<string, unknown>} true ⇒ 可按键取值
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 从一个可能不是对象的值里按字符串键取值（不做类型断言）。
 *
 * @param {unknown} value 任意值
 * @param {string} key 键名
 * @returns {unknown} 值；取不到时 undefined
 */
function field(value, key) {
  return isRecord(value) ? value[key] : undefined;
}

/**
 * 这条回调 context 的流水线 id（`cnb/api_trigger_ga_verdict/<pipelineId>`）。
 *
 * 回调 build 的 sn 形如 `<pipelineId>-<序号>`，所以 context 的第二段就是它。
 * 认不出时回空串 —— 一律按「认不出就跑赢不了」处置（见 {@link belongsToThisRun}）。
 *
 * @param {unknown} context commit-status 的 context
 * @returns {string} 流水线 id；认不出时空串
 */
export function pipelineIdOf(context) {
  const rest = String(context ?? "")
    .slice(STATUS_PREFIX.length)
    .replace(/^\/+/, "");
  const id = rest.split("/")[0] ?? "";
  /* 平台把流水线名缀在后面（`<pipelineId>(<name>)`）：名字不参与「同一跑」的判定 ——
   * 它取决于流水线配置，而换了代的是 id。 */
  return id.replace(/\([^)]*\)\s*$/, "").trim();
}

/**
 * 从 `target_url` 里认那笔回调 build 的构建号（`…/build/logs/<sn>#001`）。
 *
 * 平台给回调 build 的 target_url 就是它自己的日志页 —— 那串 sn 是**归属链的第一环**：
 * 拿它去 `get-build-logs` 能读到那笔 build 绑的 sha，而那个 sha 才是「这条 status
 * 属于哪一跑」的证据。status 项本身**不带 sha 字段**（实测
 * `list-pull-commit-statuses` 只回 `state` / `context` / `description` / `target_url` /
 * 时间戳），所以这一步不是可选的。
 *
 * @param {unknown} url commit-status 的 `target_url`
 * @returns {string} 构建号；认不出时空串
 */
export function snOfTargetUrl(url) {
  const m = /\/build\/logs\/(?<sn>cnb-[\w.-]+)/.exec(String(url ?? ""));
  return m?.groups?.sn ?? "";
}

/**
 * 这条回调算不算**本跑自己的结论**（ISSUE #6240）。
 *
 * 此前只按 context 前缀 `cnb/api_trigger_ga_verdict` 挑，再「后写覆盖前写」取最新 ——
 * 而那条 context 集合是**按 sha 分会话**的：本 PR 的预合并 sha 集合里若躺着一笔更早
 * 的回调（#6237 现场：`sha=3a9b4242`、`conclusion=failure`），它就会在「本跑的回调还
 * 没到」那段窗口里被当成「本 PR 的判决」读成红。（`pull_request` build 被
 * `cancel-in-progress` 换代之后，本跑自己那笔回调会挂到一笔永远等不到 PR 事件的旧
 * sha 上，于是那个窗口可以很长。）
 *
 * 归属只认一条**能自证**的证据：**这条 status 对应的回调 build 自己绑的 sha**
 * （`assignedSha`，由 `readCallbackOwners()` 从 target_url 那串 sn 回读得到）与本跑
 * 的预合并 sha 是否相同。取不到（没有 sha / 本跑的 sha 也不在场）就不作恶 ——
 * 照旧入账，与从前同形态。
 *
 * 为什么不比 PR 号（#6240 第一版踩过）：`target_url` 指**回调 build 的日志页**，
 * 不指向 PR；而回调 build 的 `eventUrl` 是 commit 页、`sourceRef` 是 `master` ——
 * 它自始至终没有「我属于哪张 PR」这个字段。唯一能把它和本跑对上的是 sha。
 *
 * @param {{sha?: string}} owner 这条 status 对应的回调 build 归属读数
 * @param {{sha?: string}} run 本跑的预合并 sha（缺失时为空串）
 * @returns {boolean} true ⇒ 与本跑无关，不入账
 */
export function belongsToOtherRun(owner, run) {
  const mine = String(run?.sha ?? "")
    .trim()
    .toLowerCase();
  const theirs = String(owner?.sha ?? "")
    .trim()
    .toLowerCase();
  if (mine === "" || theirs === "") {
    return false;
  }
  return mine !== theirs;
}

/**
 * 从 `ListPullCommitStatuses` 的应答里取本族 context 的**本跑终态**。
 *
 * 同一条 context 平台按「后写覆盖前写」收（探针 `cnb-edc-1k6subhok` 一族）；
 * 多条并存时取 `updated_at` 最新的那条，不按数组顺序猜。非终态（pending /
 * running）也算一条读数，由调用方继续等。
 *
 * 两处收窄（ISSUE #6240）：
 *
 *   · **先按归属筛**（{@link belongsToOtherRun}）：`owners` 里认得出「这笔回调绑的是
 *     哪个 sha」、而它**不是**本跑的 sha 时，这条 status 不计入候选 —— 它是「平台上
 *     另有一笔旧判决」，不是「本跑判了什么」；
 *   · **再判「同一跑里的新旧」**：候选里认得出流水线 id 时只跟**同一 id** 的候选比
 *     时间。换了代（本跑的回调挂在一笔被判成 `cancel-in-progress` 的旧 sha 上）时，
 *     旧代那条可能比新代**晚写** —— 跨代比时间会把新代的绿被旧代的红翻掉。
 *
 * `others` 是本读数**看见了但没入账**的那些，只作日志读数用；它不参与退码判定 ——
 * 不入账与「没有」在判决上是同一档（继续等 / 没判过）。
 *
 * @param {unknown} payload 平台应答（数组 / `{data:[]}` / `{data:{statuses:[]}}`）
 * @param {{sha?: string, pr?: string}} [run] 本跑的预合并 sha（缺省 = 不按归属筛）
 * @param {Map<string, string>} [owners] 构建号 → 那笔回调 build 绑的 sha
 * @returns {{present: boolean, state: string, context: string, sha: string, sn: string, updatedAt: string, others: Array<{context: string, state: string, sha: string, sn: string}>}}
 */
export function readCallbackStatus(payload, run = {}, owners = new Map()) {
  const data = field(payload, "data");
  const raw =
    [payload, data, field(data, "statuses"), field(payload, "statuses")].find((candidate) =>
      Array.isArray(candidate),
    ) ?? [];
  const ours = raw.filter((item) => {
    const context = String(field(item, "context") ?? "");
    return context.startsWith(STATUS_PREFIX);
  });
  /** @type {Array<{context: string, state: string, sha: string, sn: string}>} */
  const others = [];
  const mine = ours.filter((item) => {
    const sn = snOfTargetUrl(field(item, "target_url"));
    const sha = owners.get(sn) ?? "";
    if (belongsToOtherRun({ sha }, run)) {
      others.push({
        context: String(field(item, "context") ?? ""),
        sha,
        sn,
        state: String(field(item, "state") ?? field(item, "status") ?? "").toLowerCase(),
      });
      return false;
    }
    return true;
  });
  /** @param {unknown} item 一条候选 commit-status */
  const readOf = (item) => ({
    at: String(field(item, "updated_at") ?? field(item, "created_at") ?? ""),
    id: pipelineIdOf(field(item, "context")),
  });
  let latest;
  if (mine.length > 0) {
    latest = mine[0];
    for (const item of mine.slice(1)) {
      const candidate = readOf(item);
      const best = readOf(latest);
      const sameRun = candidate.id !== "" && candidate.id === best.id;
      /* 同一跑：后写覆盖前写；跨代：**先到者为准**（只让同 id 的候选互相比时间）。 */
      if (sameRun && candidate.at >= best.at) {
        latest = item;
      }
    }
  }
  /* 本跑那一笔的**身份读数**（#6369）：判红时「这条红是谁的」此前只能翻另一张单子的
   * 日志才拿得到 —— status 项自己带着 context / target_url / updated_at，那串 sn 还
   * 能回查到它绑的 sha。于是把「我读到的是哪一条」一并交出去，判红那一行就能自己说清。
   * 取不到（`latest` 缺席）时一律空串：认不出不是判据，只是读数缺席。 */
  const latestSn = latest === undefined ? "" : snOfTargetUrl(field(latest, "target_url"));
  return {
    context: latest === undefined ? "" : String(field(latest, "context") ?? ""),
    others,
    present: latest !== undefined,
    sha: latestSn === "" ? "" : (owners.get(latestSn) ?? ""),
    sn: latestSn,
    state:
      latest === undefined
        ? ""
        : String(field(latest, "state") ?? field(latest, "status") ?? "").toLowerCase(),
    updatedAt:
      latest === undefined
        ? ""
        : String(field(latest, "updated_at") ?? field(latest, "created_at") ?? ""),
  };
}

/**
 * 把应答里本族 status 的 `target_url` 摊成 sn 清单（去重、保序）。
 *
 * 归属链第一环：没有 sn 就没法问「绑的是哪笔 sha」。取不到（链接不是 build 日志页）
 * 的那几条不进清单 —— 它们在 {@link readCallbackStatus} 里同样入不了归属表，
 * 按「证据缺席 ⇒ 照旧入账」处置。
 *
 * @param {unknown} payload 平台应答
 * @returns {string[]} 构建号清单
 */
export function readCallbackSnList(payload) {
  const data = field(payload, "data");
  const raw =
    [payload, data, field(data, "statuses"), field(payload, "statuses")].find((candidate) =>
      Array.isArray(candidate),
    ) ?? [];
  /** @type {string[]} */
  const out = [];
  for (const item of raw) {
    const context = String(field(item, "context") ?? "");
    if (!context.startsWith(STATUS_PREFIX)) {
      continue;
    }
    const sn = snOfTargetUrl(field(item, "target_url"));
    if (sn !== "" && !out.includes(sn)) {
      out.push(sn);
    }
  }
  return out;
}

/**
 * 按构建号定向问一笔回调 build 绑的 sha（ISSUE #6218 的归属主路）。
 *
 * 平台**支持** `get-build-logs --sn <构建号>`（实测：应答里就一条记录，字段与列表档
 * 逐字同形，带 `sha` / `title` / `event`），所以归属不必靠「翻列表撞见它」——
 * 那件事在并行 PR 下会**结构性地**失败：每条 PR 都派发、列表按创建时间倒序，
 * 老 PR 的回调会被别的 PR 的回调挤出三页，而「证据取不到 ⇒ 照旧入账」就把一条
 * **别人的旧判决**记成了本跑的结论。
 *
 * 三条边界与列表档同形：**只读**（一次 GET）、**认不出就当没有**（没答 / 解析不出 /
 * 没这条记录 ⇒ 回空串，退回翻页那一环）、**不抛**（平台抖动不许把一条本来等得到的
 * 跑判红 —— 异常在这里就地折成空串）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} exec 平台执行者
 * @param {string} slug 仓库 slug
 * @param {string} sn 构建号
 * @returns {string} 那笔 build 绑的 sha；认不出时为空串
 */
export function readOneCallbackBuild(exec, slug, sn) {
  if (!sn) {
    return "";
  }
  let res;
  try {
    res = cnbJson(exec, [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--event",
      "api_trigger_ga_verdict",
      "--sn",
      sn,
      "-v",
    ]);
  } catch {
    /* 定向查自己坏掉不构成结论：退回翻页那一环，判决一个字不改。 */
    return "";
  }
  const list = res ? asArray(res.json) : null;
  const rec = list?.find((item) => String(item?.sn ?? "") === sn) ?? list?.[0];
  return String(rec?.sha ?? "").trim();
}

/**
 * 认「这一族 status 各自绑在哪笔 sha 上」（ISSUE #6240 的归属链第二环）。
 *
 * status 项本身不带 sha（实测），但它带的 `target_url` 是那笔回调 build 的日志页，
 * 那串 sn 在**构建列表**里有一条记录，记录上有 `sha` —— 那就是这条 status 归属的
 * 预合并 sha。于是：一次 `get-build-logs --event api_trigger_ga_verdict` 翻页，把
 * sn → sha 摊成一张表，交给 {@link readCallbackStatus} 比对本跑的 sha。
 *
 * **只读**，且**读不到就不作恶**：列表没答 / 翻页没命中 / 某笔没有 sha 值时，表里
 * 就没有那一项 —— 调用方（`belongsToOtherRun`）按「证据取不到 ⇒ 照旧入账」处置，
 * 与本次改动之前的行为逐字相同。
 *
 * **先按构建号定向查，再翻页**（ISSUE #6218）：平台支持
 * `get-build-logs --sn <构建号>`，一笔一条记录、带 `sha`。轮询按本 PR 各自的
 * `target_url` 去问，天然只碰这一张 PR 的回调，不必与别的 PR 争那三页列表 ——
 * 而列表那一档**结构上够不着老 PR 的回调**（每条 PR 都派发、列表按创建时间倒序，
 * 老 PR 的回调会被别的 PR 的回调挤到三页之外），届时「证据取不到 ⇒ 照旧入账」
 * 这条安全边际会被一条**旧 PR 的、不属于本跑的**旧判决填满，本跑就去等一个
 * 它永远等得到的绿 —— 归属判据在最该生效的那一格上反而失效。所以定向查是主路，
 * 翻页只留作「这一笔定向查没答」的兜底。
 *
 * @param {{run: ((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null,
 *   slug: string, sns: string[], maxPages?: number, pageSize?: number,
 *   log?: (line: string) => void}} io 执行者、仓库、要找的构建号
 * @returns {Map<string, string>} 构建号 → 那笔 build 绑的 sha（认不出的不进表）
 */
export function readCallbackOwners({
  run,
  slug,
  sns,
  maxPages = 3,
  pageSize = 100,
  log = () => {},
}) {
  /** @type {Map<string, string>} */
  const owners = new Map();
  const wanted = new Set(sns.filter(Boolean));
  if (run === null || wanted.size === 0) {
    return owners;
  }
  const exec = run ?? makeRunner(path.resolve(import.meta.dirname, "../.."));
  /* 第一环：按构建号定向查（#6218）。一笔一条记录，平台支持按 `--sn` 收窄，
   * 于是这条链不再受「别的 PR 的回调把列表挤到三页之外」影响。查不到就落到下一环，
   * 不给新形态造新失败面 —— 只读、缺证据照旧入账。 */
  for (const sn of wanted) {
    const one = readOneCallbackBuild(exec, slug, sn);
    if (one !== "") {
      owners.set(sn, one);
    }
  }
  /* 第二环：定向查没答的那几笔，退回按事件翻页（改动前的老路径）。 */
  const stillWanted = () => [...wanted].filter((sn) => !owners.has(sn));
  if (stillWanted().length === 0) {
    return owners;
  }
  for (let page = 1; page <= maxPages && stillWanted().length > 0; page += 1) {
    const res = cnbJson(exec, [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--event",
      "api_trigger_ga_verdict",
      "--page",
      String(page),
      "--page-size",
      String(pageSize),
      "-v",
    ]);
    const list = res ? asArray(res.json) : null;
    if (!list) {
      log("[ga-readout] 归属：回调构建列表取不到 ⇒ 归户证据缺席（照旧入账，不改判决）");
      break;
    }
    if (list.length === 0) {
      break;
    }
    const pending = new Set(stillWanted());
    for (const rec of list) {
      const sn = String(rec?.sn ?? "");
      const sha = String(rec?.sha ?? "").trim();
      if (pending.has(sn) && sha !== "") {
        owners.set(sn, sha);
      }
    }
    if (list.length < pageSize) {
      break;
    }
  }
  return owners;
}

/**
 * 把一条读数折成三态（绿 / 红 / 还没判完）。
 *
 * 只有「别人那几份」入不了账（`others` 非空、本跑一份没有）时仍是 `NO_FACT`：
 * 那条 context 集合里确实躺着一笔旧判决，但它不是本跑判了什么（ISSUE #6240）。
 *
 * @param {{present: boolean, state: string}} status 本族读数
 * @returns {number} 0 绿 / 1 红 / 2 还没判完或没判过
 */
export function verdictFromStatus(status) {
  if (!status.present) {
    return CODE.NO_FACT;
  }
  if (GREEN_STATES.has(status.state)) {
    return CODE.OK;
  }
  if (RED_STATES.has(status.state)) {
    return CODE.FAIL;
  }
  return CODE.NO_FACT;
}

/**
 * 本条读数**归属于谁**（ISSUE #6369）：判红 / 判绿那一行后面补的身份读数。
 *
 * 这一格的读数此前只有一句 `state=failure ⇒ 红`：红的时候读者拿不到「这条 status
 * 属于哪笔回调、绑的是哪个 sha、什么时候写的」—— 于是 #6365 现场只能翻另一张单子的
 * 日志才知道「那是 #6367 的 failure」。而这三件读数**本来就在手上**：`context` 与
 * `updated_at` 是 status 项自带的，`target_url` 的那串 sn 还能回查到它绑的 sha
 * （{@link readCallbackOwners} 已经查过一轮）。
 *
 * 只读、不改三态、不进 `--json` 那一行机器读数（机器消费方读的是字段，不是散文）。
 *
 * @param {{context?: string, sn?: string, sha?: string, updatedAt?: string}} status 本族读数
 * @param {string} mergeSha 本跑的预合并 sha（缺失时为空串）
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）；没得念时为空数组
 */
export function attributionLines(status, mergeSha) {
  const sn = String(status?.sn ?? "");
  const sha = String(status?.sha ?? "");
  const context = String(status?.context ?? "");
  const updatedAt = String(status?.updatedAt ?? "");
  if (sn === "" && sha === "" && context === "") {
    return [];
  }
  const mine = String(mergeSha ?? "")
    .trim()
    .toLowerCase();
  /** @param {string} v 原值 @returns {string} 前 8 位（空串明写未标） */
  const short = (v) => (v === "" ? "(未标)" : v.slice(0, 8));
  const relation =
    sha === "" || mine === ""
      ? "(归属不可判：缺 sha 读数)"
      : sha.toLowerCase() === mine
        ? "本跑"
        : "**不是本跑**";
  return [
    `[ga-readout] 这条读数属于：context=${context || "(空)"} · 回调 build=${sn || "(未标)"} · ` +
      `绑 sha=${short(sha)}${updatedAt ? ` · 写入 ${updatedAt}` : ""} · ${relation}`,
  ];
}

/**
 * 判红那一眼补的人读提示：本格只读 GA 结论，失败 job 的日志正文怎么取。
 *
 * 日志正文由 GA 收尾 job 搬到 CNB（附件 + PR 评论/描述镜像），本地取回入口是
 * `pnpm ship --gh-logs pr:<号>`（站内读、无需出站 github.com）。提示只在**明确判红**
 * 时打（绿 / 没判过都不打），且只读：不改三态、不改退码、不发网络请求。命令形状与
 * `ci-ga-logs-relay.mjs` 评论/描述里那条同源，由用例逐字对账，别两处各写一份形状。
 *
 * @param {string} pr PR 号（IID；前提齐全时必是数字串）
 * @returns {string[]} 逐行日志（每行自带 `[ga-readout]` 前缀）
 */
export function errorLogsHint(pr) {
  return [
    "[ga-readout] 判红了：本格只站内回读 GA 送回的结论（commit-statuses），这里没有失败 job 的日志正文。",
    `[ga-readout] 错误日志怎么取：\`pnpm ship --gh-logs pr:${pr}\`（优先从 CNB 站内读判红日志附件，无需出站 github.com，也不需要 GitHub 令牌）。`,
    "[ga-readout] 同一份附件链也挂在本 PR 的评论与描述里，可直接点开；CNB 侧缺席会如实念一行并退回 GitHub 链路。",
  ];
}

/**
 * 「已经等了多久 / 预算多少」那一句读数（#3593 / ISSUE #5544）。
 *
 * 两处共用一份：终态那一行与**每一眼未终态**的等待行。
 * 未终态那一支原先只打一句同文，读的人在长预算里看不到自己走到哪一段，
 * 只能数行数 —— 而行数不是答案（间隔里有失败退避那一支，长度并不相等）。
 *
 * @param {number} nowMs 当前时刻
 * @param {number} deadlineMs 预算到顶的时刻
 * @param {number} budgetMs 总预算
 * @returns {string} 形如 `已等 3m / 预算 70m`
 */
export function waitedLabel(nowMs, deadlineMs, budgetMs) {
  const waitedMin = Math.round(Math.max(0, nowMs - (deadlineMs - budgetMs)) / 60_000);
  return `已等 ${waitedMin}m / 预算 ${Math.round(budgetMs / 60_000)}m`;
}

/**
 * 「没判过」那一档的**统一出口**（三态里的 `2`）：fail-closed，绝不冒充绿。
 *
 * 两个入口共用它：预算到顶（照旧）与**取证提前收工**（派发没发生）。共用一份是
 * 为了让「没等到」在两处念成同一件事 —— 差别只在前面那句原因，退码一个字不改。
 *
 * @param {{json: boolean, state: string | undefined, present: boolean | undefined,
 *   waitedMs: number, log: (line: string) => void}} io 出口参数
 * @returns {number} 恒为 `CODE.NO_FACT`
 */
export function emitNoFact({ json, state, present, waitedMs, log }) {
  /** @type {number} */
  const code = CODE.NO_FACT;
  log(
    json
      ? JSON.stringify({ code, state, present, waitedMs })
      : "[ga-readout] 结论：exit 2 —— 没判过（fail-closed：没等到结论不许合）",
  );
  return code;
}

/**
 * 主流程：站内短轮询，直到拿到终态或预算到顶。
 *
 * @param {{argv?: string[], env?: Record<string, string | undefined>, fetchImpl?: FetchLike, now?: () => number, sleep?: (ms: number) => void | Promise<void>, log?: (line: string) => void, run?: ((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null}} io
 *   `run` 是**取证**那一跳的平台执行者（`cnb build …`）；不注入时不取证 —— 取证是
 *   让「等一个不存在的东西」提前收工的增益，缺席时退回「照旧等满预算」的老行为。
 * @returns {Promise<number>} 0 绿 / 1 红 / 2 没判过
 */
export async function main(io = {}) {
  const argv = io.argv ?? process.argv.slice(2);
  const env = io.env ?? process.env;
  const log =
    io.log ??
    ((line) => {
      console.log(line);
    });
  const now = io.now ?? (() => Date.now());
  const sleep = io.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const fetchImpl = io.fetchImpl ?? fetch;
  const pr = (readOption(argv, "--pr") || env.CNB_PULL_REQUEST_IID || "").trim();
  const repo = (readOption(argv, "--repo") || env.CNB_REPO_SLUG || "").trim();
  /* 本跑的预合并 sha（ISSUE #6240）：归属判据的主证据 —— 这条 status 集合本身就是
   * 「按 sha 分会话」的，读的时候不该把它丢掉。平台在 PR build 上注入
   * `CNB_PULL_REQUEST_MERGE_SHA`；缺席时归属判据退化成「只认 target_url 的 PR 号」。 */
  const mergeSha = (readOption(argv, "--sha") || env.CNB_PULL_REQUEST_MERGE_SHA || "").trim();
  const token = (env.CNB_TOKEN || env.CNB_TRIGGER_TOKEN || "").trim();
  const endpoint = (env.CNB_API_ENDPOINT || DEFAULT_API_ENDPOINT).replace(/\/+$/, "");
  const budgetRaw = Number(readOption(argv, "--budget-ms") || DEFAULT_BUDGET_MS);
  const pollRaw = Number(readOption(argv, "--poll-ms") || DEFAULT_POLL_MS);
  const budgetMs = Number.isFinite(budgetRaw) && budgetRaw > 0 ? budgetRaw : DEFAULT_BUDGET_MS;
  const pollMs = Number.isFinite(pollRaw) && pollRaw > 0 ? pollRaw : DEFAULT_POLL_MS;
  const json = argv.includes("--json");
  const reasons = [];
  if (!/^\d+$/.test(pr)) {
    reasons.push("PR 编号缺席（--pr / CNB_PULL_REQUEST_IID）");
  }
  if (!repo) {
    reasons.push("仓库 slug 缺席（--repo / CNB_REPO_SLUG）");
  }
  if (!token) {
    reasons.push("令牌缺席（CNB_TOKEN / CNB_TRIGGER_TOKEN）");
  }
  if (reasons.length > 0) {
    for (const reason of reasons) {
      log(`[ga-readout] 前提不成立：${reason}`);
    }
    return CODE.NO_FACT;
  }
  const url = `${endpoint}/${repo}/-/pulls/${pr}/commit-statuses`;
  if (argv.includes("--dry-run")) {
    log(`[ga-readout] DRY-RUN：GET ${url}`);
    return CODE.NO_FACT;
  }
  /* 开跑前先问一句「派发到底发生没发生」（派发者口径：等的是 GA 的结果，推送镜像
   * 失败时那个结果永远不会来）。三态里只有 `failed` 会提前收工：`dispatched` 与
   * `unknown` 都照旧按预算等 —— 取证自己坏掉不许把一条本来等得到的跑提前判红。 */
  const evidence = argv.includes("--skip-evidence")
    ? null
    : readDispatchEvidence({
        log,
        pr: Number(pr),
        /* `run` 是注入面：用例给假执行者就不碰平台；**不给**时按检出根起 `cnb`
         * （线上形态）；显式给 `null` 才是「这一跑不取证」。 */
        ...("run" in io ? { run: io.run } : {}),
        slug: repo,
      });
  if (evidence !== null) {
    /* `--json` 只吐机器读数（一行）：取证的人读话术只留给正常档，与「判红提示不给
     * --json」同一条口径 —— 机器消费方不该被一段散文打断。 */
    if (!json) {
      for (const line of renderDispatchEvidence(evidence)) {
        log(line);
      }
    }
    if (evidence.state === "failed") {
      /* 一秒都不轮询：派发没发生 ⇒ GA 那一跑不存在 ⇒ 回调永远不会来。退码仍是 2
       * （没判过 = fail-closed 拦合），只是不再把 70m 预算花在一个不存在的结果上。 */
      return emitNoFact({ json, log, present: false, state: "", waitedMs: 0 });
    }
  }
  const deadline = now() + budgetMs;
  let lastState;
  let lastPresent;
  /** 已经念过的「不入账」读数（同一笔每 10s 念一次会淹掉日志）。 */
  const seenOthers = new Set();
  /** 构建号 → 那笔回调 build 绑的 sha（认过就不再翻列表；值空 = 认过但认不出）。 */
  const ownerShaOf = new Map();
  /* 归属链的执行者（`cnb`）：与开跑前取证共用同一份注入面 —— 用例给假执行者就
   * 不碰平台，显式给 `null` 就整条链不取（归属表为空 ⇒ 照旧入账）。 */
  /** @type {((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null} */
  const ownersRun = "run" in io && io.run ? io.run : null;
  /* 网络类失败连续计数（#4446）：预算内按退避阶梯续轮，连续超限才放弃。 */
  let requestFailures = 0;
  for (;;) {
    let response;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
      response = await fetchImpl(url, {
        headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      requestFailures = 0;
    } catch (error) {
      requestFailures += 1;
      const left = Math.max(0, deadline - now());
      if (requestFailures >= MAX_CONSECUTIVE_REQUEST_FAILURES || left <= 0) {
        log(
          `[ga-readout] 请求连续 ${requestFailures} 次没发出去（预算余 ${Math.round(left / 1000)}s）：${String(error)}`,
        );
        return CODE.NO_FACT;
      }
      const backoff =
        RETRY_BACKOFF_MS[Math.min(requestFailures - 1, RETRY_BACKOFF_MS.length - 1)] ?? 10_000;
      log(
        `[ga-readout] 请求失败（连续 ${requestFailures} 次，${Math.round(left / 1000)}s 后继续轮）：${String(error)}`,
      );
      // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
      await sleep(Math.min(backoff, Math.max(0, deadline - now())));
      continue;
    }
    if (!response.ok) {
      log(`[ga-readout] 平台回 ${response.status} ⇒ 没取到读数`);
      return CODE.NO_FACT;
    }
    let payload;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
      payload = await response.json();
    } catch {
      log("[ga-readout] 应答不是 JSON ⇒ 没取到读数");
      return CODE.NO_FACT;
    }
    /* 归属链第二环：这条 status 的 target_url 指哪笔回调 build，那笔 build 绑的 sha
     * 才是它的归属。只翻**还没认过**的那几串 sn，认过一次就进缓存（每 10s 一眼时
     * 不该每眼都翻三页构建列表）。读不到就空表 ⇒ 照旧入账，不改判决。 */
    for (const item of readCallbackSnList(payload)) {
      if (!ownerShaOf.has(item)) {
        ownerShaOf.set(item, "");
      }
    }
    const unknownSns = [...ownerShaOf].filter(([, sha]) => sha === "").map(([sn]) => sn);
    if (unknownSns.length > 0) {
      const found = readCallbackOwners({ log, run: ownersRun, slug: repo, sns: unknownSns });
      for (const [sn, sha] of found) {
        ownerShaOf.set(sn, sha);
      }
    }
    const status = readCallbackStatus(payload, { sha: mergeSha }, ownerShaOf);
    lastPresent = status.present;
    lastState = status.state;
    /* 看见了、但**不是本跑**的那几条（绑的是别的预合并 sha）：念一次读数就够了。
     * 它们是「平台上另有一笔旧判决」，折成红没有任何依据 —— 不入账，也不静默吞掉。 */
    for (const other of status.others) {
      const otherKey = `${other.context}|${other.sha}|${other.state}`;
      if (seenOthers.has(otherKey)) {
        continue;
      }
      seenOthers.add(otherKey);
      log(
        `[ga-readout] 不入账：平台上另一笔回调（build ${other.sn || "(未标)"} 绑 ` +
          `sha=${other.sha.slice(0, 8) || "(未标)"} · state=${other.state || "(空)"}）` +
          `不是本跑（sha=${mergeSha.slice(0, 8) || "(未给)"}）的结论`,
      );
    }
    const code = verdictFromStatus(status);
    if (code !== CODE.NO_FACT || now() >= deadline) {
      /* 「没判过」那一档要能把「等了多久、预算多少」念出来（#3593）：
       * 「GA 还在预算里跑」与「GA 压根没起跑」不该共用一句无声的 status 缺席。
       * 与未终态那一行共用同一个读数函数，免得两处各算一份（ISSUE #5544）。 */
      const waited = waitedLabel(now(), deadline, budgetMs);
      const line = status.present
        ? `[ga-readout] ${STATUS_PREFIX}：state=${status.state || "(空)"} ⇒ ${code === CODE.OK ? "绿" : code === CODE.FAIL ? "红" : `还没判完（${waited}）`}`
        : `[ga-readout] ${STATUS_PREFIX}：status 缺席 ⇒ GA 还没送回结论（${waited}）${status.others.length > 0 ? "；平台上另有一笔回调，但那不是本跑的（已按 sha 归户排除）" : ""}`;
      if (code === CODE.NO_FACT) {
        /* 「没判过」走**同一个**出口（`emitNoFact`），与「派发没发生」提前收工那一路
         * 共用一份话术与退码：两处都是「没等到结论」，差别只在前面那句原因。
         * `--json` 那一档仍只吐一行机器读数（`emitNoFact` 自己那一行），人读的话不掺进去。 */
        if (!json) {
          log(line);
        }
        emitNoFact({
          json,
          log,
          present: lastPresent,
          state: lastState,
          waitedMs: Math.max(0, now() - (deadline - budgetMs)),
        });
      } else {
        log(
          json
            ? JSON.stringify({
                code,
                state: lastState,
                present: lastPresent,
                waitedMs: Math.max(0, now() - (deadline - budgetMs)),
              })
            : line,
        );
      }
      /* 判红 / 判绿都把「这条 status 是谁的」念出来（#6369）：判红时它是「这条红
       * 归谁」的唯一当场读数，判绿时它让「凭什么是绿的」也落得下证据。 */
      if (!json) {
        for (const attrib of attributionLines(status, mergeSha)) {
          log(attrib);
        }
      }
      if (!json && code === CODE.FAIL) {
        for (const hint of errorLogsHint(pr)) {
          log(hint);
        }
      }
      return code;
    }
    /* state 为空的读数 = 回调 build 已建档（status 行已写）但还没跑到「GA 结论
     * 判定」那一格——排队 / 启动中。这正是「GA 侧已经跑完、CNB 侧还没有结果」
     * 体感的来源之一（ISSUE #3924）：把话说全，别让「(空)」被读成判据坏了。
     * 同时把「已等多久 / 预算多少」一起念（ISSUE #5544）：70m 预算下这条每 10s
     * 打一行、同文重复 ⇒ 读的人看不到自己在预算的哪一段，只能数行数；
     * 行数也不是答案——每一步的间隔不同（含失败退避那一支）。 */
    const waiting =
      status.state === ""
        ? "回调 build 已建档、尚未跑到结论判定（排队/启动中）"
        : `state=${status.state}`;
    log(
      `[ga-readout] ${STATUS_PREFIX}：${waiting}（未终态，${waitedLabel(now(), deadline, budgetMs)}），继续等`,
    );
    // oxlint-disable-next-line no-await-in-loop -- 轮询本就是串行等待，并行没有意义
    await sleep(Math.min(pollMs, Math.max(0, deadline - now())));
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (invokedDirectly) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`[ga-readout] 没判过：${String(error)}`);
      process.exitCode = CODE.NO_FACT;
    },
  );
}
