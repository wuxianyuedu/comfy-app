import process from "node:process";
import { CODE } from "./ci-github-mirror-push.mjs";
import { REQUEST_MAX_ATTEMPTS } from "./ci-github-verdict-request.mjs";

/**
 * 两条路径都 401/403 的交账：exit 2（**主路径也没读到任何东西**的前提下的权限结论）。
 *
 * 只在主路径本身被拒时才有资格说「权限」；主路径读到 0 条而兜底被拒是另一回事
 * （令牌够、只是 GitHub 侧还没起跑），那一形走短窗口交账（相关记录）。
 *
 * @param {(line: string) => void} log 日志出口
 * @param {number} mainStatus 主路径被拒的 HTTP 状态
 * @param {number} fbStatus 兜底被拒的 HTTP 状态
 * @returns {number} 仓内三态退码
 */
export function reportBothDenied(log, mainStatus, fbStatus) {
  log(
    `[verdict] 主路径（runs API）被拒 HTTP ${String(mainStatus)}，兜底（checks API）也被拒 HTTP ${String(fbStatus)} ——` +
      "两条路径这枚令牌都没够上。",
  );
  log(
    "[verdict]   下一动作：给这枚 fine-grained PAT 追加 `actions: read`（优先，主路径 runs API）" +
      "或 `checks: read`（兜底，Checks API）—— 任一即可、两条都给最稳；" +
      "并把新值同步进密钥仓库 moon-read/GITHUB_MIRROR_TOKEN（PR / push 两条流水线都从那里 imports）。",
  );
  log("[verdict] 结论：exit 2 —— 前提没落地（权限），不是 GitHub 侧判出了红");
  return CODE.NO_FACT;
}

/**
 * @typedef {{state: "auth", status: number} | {state: "http", status: number, body: string} | {state: "egress", error: string}} FailRead
 * @typedef {{state: "data", runs: Array<unknown>} | {state: "empty", items?: Array<unknown>} | FailRead} PathRead
 * @typedef {{state: "data", runs: Array<unknown>} | FailRead} ChecksRead
 */

/**
 * 把 `requestJson` 的失败原样翻成路径读数状态（两条路径的尾巴同构）。
 *
 * @param {JsonRead} res 一次读数的结果
 * @returns {FailRead} 失败三态之一
 */
export function failState(res) {
  if (!res.ok && res.kind === "auth") {
    return { state: "auth", status: res.status };
  }
  if (!res.ok && res.kind === "http") {
    return { body: res.body, state: "http", status: res.status };
  }
  return { error: res.ok ? "未知读数失败" : res.error, state: "egress" };
}

/**
 * HTTP 层被拒（非 401/403）的交账：重试无意义，exit 2。
 *
 * @param {(line: string) => void} log 日志出口
 * @param {string} label 路径名
 * @param {number} status HTTP 状态码
 * @param {string} body 已脱敏的回话体
 * @returns {number} 仓内三态退码
 */
export function reportHttpReject(log, label, status, body) {
  log(`[verdict] ${label}读数被拒：HTTP ${String(status)}（不是网络层没通，重试无意义）`);
  if (body.trim()) {
    log(`[verdict]   ${body.trim()}`);
  }
  log("[verdict] 结论：exit 2 —— 有一步没跑起来（请求本身被拒，看上面那句）");
  return CODE.NO_FACT;
}

/**
 * egress 重试耗尽的交账：exit 2。
 *
 * @param {(line: string) => void} log 日志出口
 * @param {string} label 路径名
 * @param {string} error 最后一次失败的原文
 * @returns {number} 仓内三态退码
 */
export function reportEgressDown(log, label, error) {
  log(
    `[verdict] ${label}读数没跑起来（egress 类，${String(REQUEST_MAX_ATTEMPTS)} 次都没通）：${error}`,
  );
  log("[verdict] 结论：exit 2 —— 节点到 api.github.com 这一跳没通（出网问题在节点侧），与判据无关");
  return CODE.NO_FACT;
}

/**
 * 取一个带值的命令行选项（`--name value`；缺值 / 没有这一项 ⇒ `null`）。
 *
 * @param {string[]} argv 参数表
 * @param {string} name 选项名
 * @returns {string | null} 选项值
 */
export function readOption(argv, name) {
  const at = argv.indexOf(name);
  if (at === -1 || at === argv.length - 1) {
    return null;
  }
  return argv[at + 1] ?? null;
}

/**
 * git 子进程的环境：清掉 `GIT_DIR` / `GIT_WORK_TREE`（与镜像格文件头第 7 条同因）。
 *
 * @returns {NodeJS.ProcessEnv} 交给 `spawnSync` 的环境
 */
export function gitEnv() {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env };
  delete env["GIT_DIR"];
  delete env["GIT_WORK_TREE"];
  return env;
}

/**
 * 运行时收窄：API 回话 / `JSON.parse` 出来的条目，先过这道守卫再当对象读。
 *
 * @param {unknown} v 待收窄的值
 * @returns {v is Record<string, unknown>} true ⇒ 是普通对象（非 null / 非数组）
 */
export function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 主路径读数的 URL。
 *
 * 不用 `?head_sha=`：repository_dispatch 触发的 run，其 `head_sha` 落**默认分支 HEAD**
 * （dispatch 那一时刻的），payload 里那笔 sha 只在 `client_payload` —— 按 head_sha 过滤
 * 恒得 `total_count=0`（既有 PR 线上实测：主路径 200 / total_count=0 → 空回落）。
 * 改按 `event=repository_dispatch` 拉最近一页，再用 {@link matchesTargetSha} 按
 * `display_title`（= pr-gate.yml 的 run-name，含 payload 的 head_sha）认领本跑。
 * `per_page=100`：一页盖住最近的 dispatch 触发表，远远够。
 *
 * @param {string} repo `owner/repo`
 * @returns {string} API URL
 */
export function workflowRunsUrl(repo) {
  return `https://api.github.com/repos/${repo}/actions/runs?event=repository_dispatch&per_page=100`;
}

/**
 * 「这一轮读到了触发表，但一条都认领不上」——提前夭折判据的那一位（相关记录）。
 *
 * 零条 run 是「GitHub 侧还没起跑」，那是真·等待（相关记录为它放开了整段预算），
 * 不属于这一形：本函数只在 `items` 非空时成立。
 *
 * @param {{state: string, items?: Array<unknown>, runs?: Array<unknown>, status?: number}} read 主路径本轮读数
 * @returns {boolean} true ⇒ 这一轮计入「认不上」的连击
 */
export function isUnclaimedNonEmpty(read) {
  return read.state === "empty" && (read.items ?? []).length > 0;
}

/**
 * 兜底路径读数的 URL（`per_page=100`：pr-gate 一格 5 个 job，单页远远够）。
 * ⚠️ 需 workflow 主动建 check-run 才有效（当前 pr-gate.yml 未建，本批不实现）；
 * 读到零条由汇总层当「还没跑完」继续等，不误判。
 *
 * @param {string} repo `owner/repo`
 * @param {string} sha 要读的那一笔
 * @returns {string} API URL
 */
export function checkRunsUrl(repo, sha) {
  return `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`;
}

/** @typedef {import("./ci-github-verdict-request.mjs").JsonRead} JsonRead */

/** 两轮轮询之间的间隔：30s —— GitHub 侧那一跑以十分钟计，读数不需要更密的采样。 */
export const POLL_INTERVAL_MS = 30_000;

/**
 * 轮询总预算：100 分钟。
 *
 * 取法：GitHub 侧最长 job 超时是 90m（`pr-gate.yml` 的 `test-gates`；`static-gates` 45m /
 * `heavy-gates` 60m），而本格排在 `.cnb.yml` 主列**末尾** —— 镜像格在主列开头就派发，
 * 等轮到本格起跑时 GitHub 已经跑了 CNB 主列全程（实测整跑约 42 分钟），正常情形下本格
 * 第一读就该拿到完整或接近完整的结论；但 GA 侧 `test-gates` 允许跑到 90m，回读预算必须
 * ≥ 最长 job + 10m 余量（100m），否则 GA 还在 70–90m 区间跑、CNB 已按预算耗尽退 2 拦合。
 * 外框取 105m 包住脚本预算与进程开销；跨文件一致性由
 * `tests/no-platform-ci-config-3.test.ts` 解析 `pr-gate.yml` 最大 `timeout-minutes` 与
 * 本常量、`.cnb.yml` 外框对账，任一侧漂移即红。耗尽按 exit 2 交账（文件头第 1 条）。
 */
export const POLL_BUDGET_MS = 100 * 60_000;

/**
 * 认领不上时**提前夭折**的门槛：连续这么多轮「触发表里有 run、但一条 `display_title`
 * 都不含目标 sha」⇒ 判为「认不上了」，不再把 100m 预算花完（相关记录）。
 *
 * 取 4 轮（= 2 分钟）的理由：迟到的 dispatch 是**排队**造成的，而排队中的 run 一出现
 * 就带着 payload 的「pr_number / head_sha」渲染出的 `display_title`（`run-name` 是 run
 * 创建时就定死的，不是跑完才写）⇒ 「表里有 run 而认不上」不是迟到，是锚点恒假。
 * 4 轮只是给「GitHub 侧刚建 run、标题还没落」留一格余量；再多就只是把墙钟还给平台。
 *
 * ⚠️ 只有**读到过非空触发表**才累计：零条 run 的 `empty`（GitHub 侧压根没起跑）走
 * {@link NO_RUN_WINDOW_MS} 的短窗口，不吃满 100m（相关记录）。
 */
export const CLAIM_MISS_STREAK_TO_ABORT = 4;

/** 触发表样本里最多念几条（只进日志，不进判据）。 */
export const SAMPLE_TITLES_LIMIT = 5;

/**
 * 兜底（checks API）失败三态（auth / http / egress）的处置。
 *
 * 兜底只是**降级读数**，两条纪律：
 * 1. 主路径被拒（`mainAuthStatus > 0`）时兜底才是唯一读数 ⇒ 照旧交账（两条都拒 / HTTP /
 *    egress 各按原形退 2）。
 * 2. 主路径读得通时，兜底的非 401/403 HTTP 错（典型 422 —— 本格 HEAD 那笔在镜像仓里不
 *    存在）与 403 同形：只记一句降级读数，不许顶掉主路径的形状。照旧交账等于让降级路径
 *    一票否决主路径，几秒就把「还没起跑」读成「没跑起来」。
 *
 * @param {(line: string) => void} log 日志出口
 * @param {FailRead} fb 兜底路径的失败读数
 * @param {number} mainAuthStatus 主路径被拒的 HTTP 状态（0 = 主路径读得通）
 * @returns {{code: number} | {note: string}} `code` ⇒ 这一形要交账；`note` ⇒ 降级读数那句话
 */
export function resolveChecksFailure(log, fb, mainAuthStatus) {
  if (fb.state === "egress") {
    return { code: reportEgressDown(log, "兜底（checks API）", fb.error) };
  }
  if (fb.state === "http") {
    if (mainAuthStatus > 0) {
      return { code: reportHttpReject(log, "兜底（checks API）", fb.status, fb.body) };
    }
    log(`[verdict] 兜底（checks API）HTTP ${String(fb.status)} —— 主路径读得通，**仅降级读数**`);
    return { note: `（兜底（checks API）不可用：HTTP ${String(fb.status)}，仅降级读数）` };
  }
  log(
    `[verdict] 兜底（checks API）被拒 HTTP ${String(fb.status)} —— 无 checks: read，**仅降级读数**（不参与结论、不需补权限）`,
  );
  if (mainAuthStatus > 0) {
    return { code: reportBothDenied(log, mainAuthStatus, fb.status) };
  }
  return {
    note: `（兜底（checks API）不可用：HTTP ${String(fb.status)}，无 checks: read，仅降级读数）`,
  };
}
