#!/usr/bin/env node
/**
 * `ci-ga-logs-relay.mjs` —— GA 收尾 job 把**失败 job 的日志正文**搬到 CNB 侧（ISSUE #3437）。
 *
 * ## 为什么有这一格
 *
 * #3378 演进线把 GA 的**结论**改成「GA 入站送回 + CNB 站内读」，但**日志正文**一直
 * 留在 `pnpm ship --gh-logs` 从 `api.github.com` 出站拉。本地 / 自托管机到 github.com
 * 出网间歇不通，判红时想看「哪一步、哪一行」就卡在这一跳。
 *
 * 本格把日志正文也搬到 CNB：**产在 GA 侧（托管机，出网稳、有 actions: read）→ 存进
 * CNB（站内）→ 本地从 CNB 站内读**。与结论回调同一条「GA 写 / CNB 读」的分工。
 *
 * ## 顺带治「回调成功为什么还是红」（ISSUE #3452）
 *
 * commit-status 里那条 `cnb/api_trigger_ga_verdict/*` 叫「GA 判决回调」、显示
 * `error [2.2s]`，读起来像「回调腿挂了」；它其实是**GA 判决结论的镜像**——
 * 红恰恰是判决生效的证据，不是信使没送到。平台这格 `description` 写不进去
 * （Swagger 里三条 commit-status 路径全是 `get`，`StartBuildReq` 也没有该字段），
 * 承重退码更是一字不能动（§13.5.33.1）。于是把「送达」与「判决」两件事并列
 * 念进这条**本来就会发的 PR 评论**：复用 #3102 那族「红格可见性」思路，不另起
 * 一条判据、不新增一条 status。判绿时本就不发评论（没有失败 job），列表上不点开
 * 就能读出「回调已送达 / GA 判红」。
 *
 * ## 载体（2026-11-09 探针逐格坐实，不是推断）
 *
 *   1. `POST /{repo}/-/upload/files`（`repo-notes:rw`）：body `{name,size}` ⇒ 回
 *      `upload_url` / `assets.path` / `token`。`name` 带 `.b64`，平台按 `text/plain` 收。
 *   2. `PUT <upload_url>`：把 gzip→base64 的纯文本送上去（Content-Type: text/plain）。
 *   3. `POST /{repo}/-/pulls/{n}/comments`（`repo-notes:rw`）：body 里引用
 *      `assets.path` 转成 Markdown 附件链 —— **发布这一跳是「可读」的前提**：
 *      未发布时 `GET /-/files/<path>` 恒 404（探针 `2119667552891596800` 一族），
 *      发布后 `cnb pulls get-files` / 裸 GET 都逐字读回（探针 `3432`）。
 *   4. 评论正文带一行固定 marker `GA_LOG_RELAY_V1`（含 run/sha/pr/jobs/bytes），
 *      本地按 PR 号扫评论列表认它；marker 形状不动，正文额外并列念「送达 / 判决」。
 *   5. **PR 描述另挂一份「最新镜像」**（ISSUE #3454）：`GET /-/pulls/{n}` 读回整段
 *      body → 只替换自己 `<!-- GA_LOG_RELAY_V1 … -->` … `<!-- /GA_LOG_RELAY_V1 -->`
 *      那一块 → `PATCH /-/pulls/{n}` 写回（`repo-pr:rw`）。人工描述与前后内容逐字保留，
 *      同一 PR 永远只留最新一块，不重复堆叠。这一跳用**另一枚**令牌
 *      `CNB_PULL_REQUEST_TOKEN`（人已配 `repo-pr:rw`）：`CNB_ISSUE_TOKEN` 只有
 *      `repo-notes:rw`，写不了 PR 描述，也不给它扩权。评论先发（附件「发布」这一跳），
 *      描述随后镜像同一条 `asset_link`。
 *
 * PR 与 Issue 是两套独立编号（探测 `issues get --number 3432` 回 404），所以这里
 * 只用 `pulls` 那组端点；GA 侧没有 `cnb` CLI（四跑读数 #2551），全程裸 fetch。
 *
 * ## 判绿按需也能取（ISSUE #3667）
 *
 * 上面那条链只在**判红**时搬日志：`collectFailedJobLogs` 没有失败 job 就返回 null，
 * 判绿的 run 一条评论都不留 —— 本地 `--gh-logs pr:<n>` 在 CNB 侧读不到，只能退回
 * `api.github.com` 出站拉，而本地 / 自托管机到 github.com 的出网正是本单要绕开的。
 *
 * 本格给同一个脚本加一个**只读口径开关** `GA_LOG_SCOPE`：
 *   · `failed`（缺省）—— 逐字等于 #3437 现状：只搬失败 job，判绿不写评论；
 *   · `all`          —— 搬本 run **全部** job（含判绿的 success），判绿也写一条评论。
 * 两者共用同一套「脱敏 → gzip → base64 → CNB 附件 → PR 评论 / 描述镜像」载体，
 * marker 多一个 `scope=` 字段，本地读者按它把「失败 job」口径换成「全部 job」。
 * 旧评论没有 `scope` ⇒ 本地按 `failed` 读，逐字兼容（不需要数据迁移）。
 *
 * 「按需」的发起口是 GA 的 `workflow_dispatch`（`pr-gate.yml` 的 `pr_number` /
 * `relay_scope` / `run_id` 三个 input）：有需要时在 GA 侧手动跑一跑，或由 CNB
 * 平台池那条 `api_trigger_ga_logs` 短 build 代发（`ci-ga-logs-on-demand.mjs`，
 * 本地不必出站）。`GA_LOG_RUN_ID` 缺省 = 本 run（#3437 原样）；按需档点名另一条
 * **已跑完的绿 run** 时，relay 就搬那一条的 job 日志（`actions: read` 读同仓任意
 * run 的 jobs），不必为了看日志重跑一遍判据。读不到只多一行读数、不改三态。
 * 日志正文的流向仍是 **GA（托管机，出网稳）→ CNB（站内）→ 本地（站内读）**，
 * 本地一台都不碰 `api.github.com`；`#3437` 的判红自动搬运默认路径一字未改。
 *
 * ## 边界（与 `--gh-logs` 同一口径）
 *
 *   · **日志搬不到 ≠ 判红**：前提不全 / 401 / 403 / 404 / 网络不通，都只多一行读数，
 *     不改三态、不改本 run 的 conclusion。收尾 job 带 `continue-on-error: true`。
 *   · **只搬判红 job 的日志**（`GA_LOG_SCOPE=failed`，缺省）：与 `ci-github-verdict-logs.mjs`
 *     同口径，成功 job 不进包；`GA_LOG_SCOPE=all` 是 #3667 的按需档，搬全部 job。
 *   · **落 CNB 的是脱敏后的正文**（硬规则 17）：`redactSecrets` 抹精确令牌 /
 *     `ghp_` `github_pat_` / env / JSON 形状；再 gzip + base64 编成纯文本
 *     （`cnb` CLI 读附件走 JSON 信封，二进制会被转坏，端到端探针验过）。
 *   · **单 PR 一条评论**：marker 里带 run id 与 sha；不同 run 会留多条历史评论，
 *     但本地只认「最新一条 marker 评论」（按列表顺序，见 `ship-gh-logs.mjs`）。
 *   · **两个来源显式分开，优先级定死**：评论列表 = **唯一权威读源**（`ship-ga-logs-cnb.mjs`
 *     只扫 `cnb pulls list-comments`）；PR 描述 = relay 的**只写镜像**，本地读者**不读描述**。
 *     所以 `parseRelayComment` 的附件链正则永远只有一个输入面，不会出现「读到哪份全凭
 *     列表顺序」那种运气型行为（ISSUE #3454 技术注意）。描述缺令牌 / 读改写失败都只多
 *     一行读数，评论已送达就仍是送达。
 *   · **不碰承重**：不写 commit-statuses、不改流水线 name、不改 `GA_VERDICT` 折叠、
 *     不改三态退码。评论里那两行是**只读解释**，不参与任何判定（ISSUE #3452）。
 *
 * ## 用法（`pr-gate.yml` 的收尾 job，判红才跑）
 *
 * ```text
 * node scripts/ci/ci-ga-logs-relay.mjs            # 前提全从 env 读
 * node scripts/ci/ci-ga-logs-relay.mjs --dry-run   # 只打印计划，一条网络都不发
 * ```
 *
 * env：`CNB_ISSUE_TOKEN`（`repo-notes:rw`，与 code-scanning-triage 同一枚 secret，写评论 / 传附件）、
 * `CNB_PULL_REQUEST_TOKEN`（`repo-pr:rw`，**只**用于读改写 PR 描述；缺席则只发评论）、
 * `CNB_REPO_SLUG`、`CNB_PULL_REQUEST_IID`、`CNB_PULL_REQUEST_MERGE_SHA`、
 * `GITHUB_RUN_ID`、`GITHUB_TOKEN`（内置 `github.token`，`actions: read`）、
 * `GITHUB_REPOSITORY`（镜像仓 `owner/repo`，不是 CNB origin）、
 * `GA_JOB_RESULTS`（同结论回调那一跳，用来在评论里念出本次 verdict）、
 * `GA_LOG_SCOPE`（ISSUE #3667：`failed` 缺省 / `all` 判绿按需搬全部 job）、
 * `GA_LOG_RUN_ID`（ISSUE #3667：按需档点名要搬哪条 run；缺省 `GITHUB_RUN_ID`）。
 */
import path from "node:path";
import process from "node:process";

import { CODE } from "./ci-github-mirror-push.mjs";
import { conclusionFromJobResults, verdictFromConclusion } from "./ci-ga-verdict-callback.mjs";
import { gzipSync } from "node:zlib";
import { jobLogUrl, redactSecrets, runJobsUrl } from "./ci-github-verdict-logs.mjs";
import { requestJson, requestText } from "./ci-github-verdict-request.mjs";
import { assetLink, cnbRequest, safeFileName, uploadCnbTextFile } from "./ci-cnb-attachment.mjs";

/* `cnbRequest` 的唯一实现收在 `ci-cnb-attachment.mjs`；这里原样再导出，
 * 让 `ci-ga-desktop-relay.mjs` 的既有 import 逐字不变（§12.18：一份实现，多个出口）。 */
export { cnbRequest };

/** 本地按 marker 认这条评论；版本号留着，将来换格式不会认错上一代。 */
export const RELAY_MARKER = "GA_LOG_RELAY_V1";

/** 附件扩展名：正文是「gzip → base64」的**纯文本**，平台按 `.b64` 收成 text/plain。
 * 不直接 PUT gzip 字节：`cnb assets get-files` 走 JSON 信封，二进制会被转坏；
 * base64 逐字读回后 decode+gunzip 还原（端到端探针验过）。 */
export const RELAY_FILE_SUFFIX = ".b64";

/** 搬运范围（ISSUE #3667）：缺省 `failed` = #3437 原样；`all` = 判绿也搬全部 job。
 * 只有字面值 `all` 切档，其余任何值（含缺席 / 拼错）一律回落 `failed` —— 不新增前提、
 * 不改三态、不把一次拼错的 env 变成「没判过」。 */
export const RELAY_SCOPE = Object.freeze({ ALL: "all", FAILED: "failed" });

/** 从 env 读搬运范围；缺席 / 未知值都回 `failed`。
 * @param {Record<string, string | undefined>} env 进程环境
 * @returns {string} `failed` | `all`
 */
export function relayScopeFromEnv(env) {
  return String(env.GA_LOG_SCOPE ?? "").trim() === RELAY_SCOPE.ALL
    ? RELAY_SCOPE.ALL
    : RELAY_SCOPE.FAILED;
}

/**
 * 本跑**说不说得清自己属于哪一笔**（ISSUE #6124）。
 *
 * marker 的 `sha=` 由 `CNB_PULL_REQUEST_MERGE_SHA` 来，而它只在这三种情形下有值：
 * 自动档（`repository_dispatch` 的 `client_payload.cnb_merge_sha`）、按需档真的把
 * `merge_sha` 输入送到了、或有人在本机手带 `--env`。缺它就是一条 `sha=` 空串的
 * relay —— 本地读者（#6091 起）不认这种 marker，于是「搬进来了」在读者眼里等于
 * 「没搬」。
 *
 * 写者侧过去对这件事**一声不响**：照样发评论、照样写 `sha=` 空串。现在把判据收在
 * 这里一处（`relayIdentityReadout` 念它、`relayMarkerLine` 用它），不再让每个
 * 复用点各判一遍「sha 是不是空」。
 *
 * @param {string} sha marker 里那个身份读数
 * @returns {string} 归一后的 sha；认不出身份时**空串**（不编、不回落到 run id）
 */
export function relayIdentitySha(sha) {
  const s = String(sha ?? "").trim();
  return /^[0-9a-f]{7,40}$/u.test(s) ? s : "";
}

/**
 * 「本跑有没有身份」那一行读数（ISSUE #6124）。**只念、不改三态**：身份缺席不构成
 * 「没判过」——日志正文照样搬进来了，缺的只是归因能力。
 *
 * 文案刻意点名三处可能断掉的取值口（自动档 payload / 按需档 inputs / 本机 `--env`）：
 * 读者看到这一行时，下一步要核的正是「派发那一跳到底送没送 `merge_sha`」。
 *
 * @param {{sha:string, runId:string, scope:string}} c 身份读数
 * @returns {string} 一行读数（有身份时念短 sha，没有时明说「认不出」）
 */
export function relayIdentityReadout(c) {
  const sha = relayIdentitySha(c.sha);
  if (sha !== "") {
    return `[ga-logs-relay] 本跑身份：run ${c.runId} · sha ${sha.slice(0, 8)}（marker 里的 \`sha=\` 就是它）`;
  }
  return (
    "[ga-logs-relay] 本跑没有身份：marker 的 `sha=` 是空串 ⇒ 本地读者不会把这条 relay " +
    "认成「这一跑已落地」（ISSUE #6091 / #6124）。要核的是派发那一跳有没有把 `merge_sha` " +
    "送进 `workflow_dispatch` 的 inputs（自动档看 `client_payload.cnb_merge_sha`，" +
    "按需档看 `ci-ga-logs-on-demand.mjs` 的 `GA_LOG_MERGE_SHA`）；日志正文已照常搬入 CNB。"
  );
}

/** GA 侧判红结论词表（与 `ci-github-verdict-read.mjs` 同一族，不另抄一份）。
 * 导出给 `ci-ga-failure-logs.mjs` 认「哪些 job 要给下载端点」用 —— 两处同一个集合，
 * 免得「日志搬来了、端点却只给 failure 那几格」在换词表时悄悄分叉。 */
export const FAILED_JOB_CONCLUSIONS = new Set([
  "failure",
  "timed_out",
  "cancelled",
  "action_required",
  "startup_failure",
]);

/**
 * 是不是可按字段取值的对象。
 *
 * @param {unknown} v 任意值
 * @returns {v is Record<string, unknown>} true ⇒ 对象
 */
function isRecord(v) {
  return typeof v === "object" && v !== null;
}

/**
 * @param {unknown} v 任意值
 * @returns {unknown[]} 数组（非数组给空表）
 */
function asList(v) {
  return Array.isArray(v) ? v : [];
}

/**
 * 收齐前提，缺哪件念哪件（fail-closed 的「读数」半边）。
 *
 * @param {Record<string, string | undefined>} env 进程环境
 * `prToken` 是**可选**的：PR 描述只是评论的镜像，缺它仍照发评论（不进 reasons、
 * 不改三态）。两枚令牌分开取，是因为写评论要 `repo-notes:rw`、写描述要 `repo-pr:rw`，
 * 不给 `CNB_ISSUE_TOKEN` 扩权（ISSUE #3454 期望 3 的答案：另配写描述专用令牌）。
 *
 * @returns {{ok:true, token:string, prToken:string, repo:string, pr:string, sha:string, runId:string, ghToken:string, ghRepo:string, endpoint:string, scope:string} | {ok:false, reasons:string[]}}
 */
export function resolveRelayContext(env) {
  const token = String(env.CNB_ISSUE_TOKEN ?? env.CNB_TOKEN ?? "").trim();
  const prToken = String(env.CNB_PULL_REQUEST_TOKEN ?? "").trim();
  const repo = String(env.CNB_REPO_SLUG ?? "").trim();
  const pr = String(env.CNB_PULL_REQUEST_IID ?? "").trim();
  /* ISSUE #6189：`inputs.head_sha` 是本机点名的那一笔（预合并 sha）—— 派发那一跳一定会
   * 带上它，而 `CNB_PULL_REQUEST_MERGE_SHA` 在某些派发形态下取到空串。空串的 marker
   * 读者侧一律不认（#6091），所以这里用同一次派发的目标提交兜底 —— 仍是「这条日志属于
   * 哪一笔」那一格，不另立变量、不改 marker 形状（`relayIdentitySha` 照旧归一）。 */
  const sha = String(env.CNB_PULL_REQUEST_MERGE_SHA || env.GA_LOG_MERGE_SHA || "").trim();
  /* ISSUE #3667：按需档可点名另一条已跑完的 run（含判绿的），搬它的 job 日志；
   * 缺省仍是本 run 的 GITHUB_RUN_ID ⇒ #3437 自动路径逐字不变。
   * 用 `||` 不用 `??`（ISSUE #3710）：workflow_dispatch 的 YAML 侧给缺席 input
   * 写的是**空串**（`inputs.run_id || ''`），`??` 不拦空串 —— 会让空串遮住
   * GITHUB_RUN_ID，按需档就在「runId 缺席」上 0s 退出（continue-on-error 把
   * 它盖成绿，肉眼看到的是「成功但没日志」）。 */
  const runId = String(env.GA_LOG_RUN_ID || env.GITHUB_RUN_ID || "").trim();
  const ghToken = String(env.GITHUB_TOKEN ?? "").trim();
  const ghRepo = String(env.GITHUB_REPOSITORY ?? "").trim();
  const endpoint = String(env.CNB_API_ENDPOINT || "https://api.cnb.cool").replace(/\/+$/u, "");
  const scope = relayScopeFromEnv(env);
  /** @type {string[]} */
  const reasons = [];
  /** @type {Array<[boolean, string]>} */
  const REQUIREMENTS = [
    [Boolean(token), "`CNB_ISSUE_TOKEN` / `CNB_TOKEN` 缺席（写 CNB 要 repo-notes:rw）"],
    [Boolean(repo), "`CNB_REPO_SLUG` 缺席"],
    [/^\d+$/u.test(pr), "`CNB_PULL_REQUEST_IID` 缺席或不是纯数字"],
    [Boolean(runId), "`GITHUB_RUN_ID` 缺席（没有 run 就没有 job 日志对象）"],
    [Boolean(ghToken), "`GITHUB_TOKEN` 缺席（要 actions: read 读 job logs）"],
    [Boolean(ghRepo), "`GITHUB_REPOSITORY` 缺席（镜像仓 owner/repo）"],
  ];
  for (const [present, text] of REQUIREMENTS) {
    if (!present) {
      reasons.push(text);
    }
  }
  return reasons.length > 0
    ? { ok: false, reasons }
    : { endpoint, ghRepo, ghToken, ok: true, pr, prToken, repo, runId, scope, sha, token };
}

/**
 * 「送达 / 判决」并列读数（ISSUE #3452）：把两件同名却颜色相反的事一次念清。
 *
 * 回调那一跳是**信使**（`ci-ga-verdict-callback.mjs`：送达成功恒退 0，判绿判红都一样）；
 * commit-status 那条 `error` 是**GA 判决结论的镜像**，红 = 判决生效的证据，不是回调挂了。
 * 平台这格 `description` 没有写入口，承重退码也不许动，于是把两件事并列念进 PR 评论。
 * 复用 callback 已导出的结论折叠函数，不另抄一份词表（§12.18 / 硬规则 24）。
 *
 * @param {string} jobResults `GA_JOB_RESULTS`（逗号分隔的 `needs.*.result`）
 * @returns {string} 一段人读摘要（纯函数，缺席时如实念「前提缺席」，不猜）
 */
export function renderVerdictReadout(jobResults) {
  const conclusion = conclusionFromJobResults(jobResults);
  if (conclusion === "") {
    return "判决读数：GA_JOB_RESULTS 缺席 ⇒ 本次结论读不出（不影响日志搬运与送达判定）。";
  }
  const verdict = verdictFromConclusion(conclusion);
  const color =
    verdict === "success"
      ? "这条 status 是绿的 = GA 判绿、允许合并"
      : "这条 status 的 error 是 GA 判红、已生效拦截合并";
  return [
    `**判决**：GA 本次 conclusion=${conclusion} → GA_VERDICT=${verdict}；${color}。`,
    "**送达**：结论回调是「信使」，退出码只表「送没送到」，判绿判红都恒绿 —— 它和这条 status 的红绿**无关**。",
    "要查回调本身有没有送到，看 GA 收尾 job「把结论送回 CNB」那格的 `[ga-callback]` 读数；",
    "这条 commit-status 是**GA 判决结论的镜像**，不是回调腿的检查。承重退码一字未改（§13.5.33.1）。",
  ].join("\n");
}

/** 身份读数那一行（marker），评论与镜像共用同一形状。
 * @param {{pr:string, runId:string, sha:string, jobs:number, bytes:number, scope?:string}} c
 * @returns {string} 一行 HTML 注释 marker
 */
export function relayMarkerLine(c) {
  const scope = c.scope ?? RELAY_SCOPE.FAILED;
  /* `sha` 走 `relayIdentitySha`（#6124）：认不出的身份**照旧留空串**，marker 形状一字
   * 不变（本地读者按「空串 ⇒ 不认」读它，见 `isOnDemandHit`）。这一格只保证「有值就
   * 是认得的值」，不在这里改读者侧的判据。 */
  return `<!-- ${RELAY_MARKER} run=${c.runId} sha=${relayIdentitySha(c.sha)} pr=${c.pr} jobs=${String(c.jobs)} bytes=${String(c.bytes)} scope=${scope} -->`;
}

/** PR 描述里那块「最新镜像」的闭合标记；与起始 marker 成对，读改写只认这一块。 */
export const RELAY_DESCRIPTION_END = "<!-- /GA_LOG_RELAY_V1 -->";

/**
 * PR 描述里那块「最新镜像」：marker 起 / 闭合标记止，中间是同源附件链与人读说明。
 *
 * 与评论正文**不是同一段**：评论是 append-only 的历史 + 权威读源，描述是 relay 的
 * 只写镜像，本地读者从不读描述（两个来源显式分开，见头注边界）。
 *
 * @param {{pr:string, runId:string, sha:string, fileName:string, assetPath:string, jobs:number, bytes:number, scope?:string}} c
 * @returns {string} 一块可整体替换的描述片段
 */
export function renderRelayDescriptionBlock(c) {
  const short = relayIdentitySha(c.sha).slice(0, 8) || "n/a";
  const scope = c.scope ?? RELAY_SCOPE.FAILED;
  const title =
    scope === RELAY_SCOPE.ALL
      ? "### GA 日志附件（按需全量，挂在 PR 本体，ISSUE #3667）"
      : "### GA 判红日志附件（挂在 PR 本体，ISSUE #3454）";
  const what =
    scope === RELAY_SCOPE.ALL
      ? `本次按需全量（GA run ${c.runId} · sha ${short} · ${String(c.jobs)} 个 job · ${String(c.bytes)} 字节 gzip）的日志正文附件，与评论区同源：`
      : `本次判红（GA run ${c.runId} · sha ${short} · ${String(c.jobs)} 个失败 job · ${String(c.bytes)} 字节 gzip）的日志正文附件，与评论区同源：`;
  return [
    relayMarkerLine(c),
    title,
    "",
    what,
    "",
    `- ${assetLink(c.fileName, c.assetPath)}`,
    "",
    `本地取回：\`pnpm ship --gh-logs pr:${c.pr}\`（评论列表是权威读源；PR 本体这份是最新镜像）。`,
    "",
    RELAY_DESCRIPTION_END,
  ].join("\n");
}

/**
 * 把 PR 描述里**自己那几块** marker 块摘掉，人工内容逐字保留。
 *
 * 认「起始 marker → 闭合标记」这一对；评论正文那种单行 marker（没有闭合标记）不匹配，
 * 所以即使有人把评论正文贴进描述也不会被误删。命中多块（历史堆叠）时一并摘掉，
 * 保证下一步写回去后只剩一块。
 *
 * @param {string} previous 读回的整段描述
 * @returns {string} 摘掉自己那几块后的描述
 */
export function stripRelayDescription(previous) {
  const re = /<!--\s*GA_LOG_RELAY_V1\b[\s\S]*?<!--\s*\/GA_LOG_RELAY_V1\s*-->/gu;
  return String(previous ?? "").replaceAll(re, "");
}

/**
 * 读-改-写里的「改」：保留人工描述、去掉旧的自己那块、把新块补到末尾。
 *
 * 不整段覆盖：`PATCH /-/pulls/{n}` 的 `body` 虽是整段写，内容来自「刚读回的原文 +
 * 只替换自己那一块」。末尾空白归一，避免每跑一次多攒一个空行。
 *
 * @param {string} previous 读回的整段描述
 * @param {string} block 新的镜像块
 * @returns {string} 要写回的描述
 */
export function mergeRelayDescription(previous, block) {
  const base = stripRelayDescription(previous).replace(/\s+$/u, "");
  return base === "" ? `${block}\n` : `${base}\n\n${block}\n`;
}

/**
 * 评论正文：一行 marker（本地按它认）+ 送达/判决并列读数 + 人读摘要 + 附件链。
 *
 * marker 里带 run id 与预合并 sha 的前 8 位 —— 本地能把「这条日志是哪一跑」念出来，
 * 不用跳 GA 页面（与 #3430 给回调日志补身份读数是同一条理由）。
 * 「送达 / 判决」那一段是只读解释，**不进 marker、不参与 parseRelayComment**
 * （本地读者只认 marker 与附件链，形状不变，ISSUE #3452）。
 *
 * @param {{pr:string, runId:string, sha:string, fileName:string, assetPath:string, jobs:number, bytes:number, verdictReadout?:string, scope?:string}} c
 * @returns {string} 评论正文（纯函数）
 */
export function relayCommentBody(c) {
  const short = relayIdentitySha(c.sha).slice(0, 8) || "n/a";
  const readout = c.verdictReadout ?? "";
  const scope = c.scope ?? RELAY_SCOPE.FAILED;
  const headline =
    scope === RELAY_SCOPE.ALL
      ? `GA 日志正文·按需全量（ISSUE #3667）：run ${c.runId} · sha ${short} · ${String(c.jobs)} 个 job（含判绿） · ${String(c.bytes)} 字节（gzip）。`
      : `GA 判红日志正文（ISSUE #3437）：run ${c.runId} · sha ${short} · ${String(c.jobs)} 个失败 job · ${String(c.bytes)} 字节（gzip）。`;
  return [
    relayMarkerLine(c),
    headline,
    ...(readout ? ["", readout] : []),
    `本地取回：\`pnpm ship --gh-logs pr:${c.pr}\`（优先读本评论的附件，无需出站 github.com）。`,
    "",
    assetLink(c.fileName, c.assetPath),
  ].join("\n");
}

/**
 * 从评论正文里认 marker，并取出 run / sha / 附件路径。
 *
 * 平台把相对链接回读时会补成绝对 URL，所以两种形状都认；只认**最新一条**（调用方
 * 按列表顺序从新到旧扫，命中即停）。
 *
 * @param {string} body 评论正文
 * @returns {{run:string, sha:string, pr:string, jobs:number, bytes:number, assetPath:string, scope:string} | null}
 */
export function parseRelayComment(body) {
  const text = String(body ?? "");
  if (!text.includes(RELAY_MARKER)) {
    return null;
  }
  /** @type {Record<string, string>} */
  const kv = {};
  for (const m of text.matchAll(/(?<key>[a-z]+)=(?<val>[^\s>]+)/gu)) {
    const key = m.groups?.key ?? "";
    if (key !== "") {
      kv[key] = m.groups?.val ?? "";
    }
  }
  const link = /\]\((?<url>[^)]*\/-\/files\/[^)]+)\)/u.exec(text);
  if (!link) {
    return null;
  }
  const hit = /\/-\/files\/(?<tail>.+)$/u.exec(link.groups?.url ?? "");
  if (!hit) {
    return null;
  }
  return {
    assetPath: hit.groups?.tail ?? "",
    bytes: Number(kv.bytes ?? 0),
    jobs: Number(kv.jobs ?? 0),
    pr: kv.pr ?? "",
    run: kv.run ?? "",
    scope: kv.scope === RELAY_SCOPE.ALL ? RELAY_SCOPE.ALL : RELAY_SCOPE.FAILED,
    sha: kv.sha ?? "",
  };
}

/**
 * 取本次 run 的 job 日志，脱敏后拼成一份正文（不压缩、不写盘）。
 *
 * 与 `ship-gh-logs.mjs` 的判红读数同一份 GA API：runs/{id}/jobs → 逐个目标 job
 * 拉 `/actions/jobs/{id}/logs`。取不到只多一行读数，不抛、不改三态。
 *
 * 范围由 `ctx.scope` 定（ISSUE #3667）：`failed`（缺省）= #3437 原样，只搬失败 job；
 * `all` = 搬全部 job（含判绿的 success），判绿也有一份可站内读的正文。旧调用方
 * （`ci-ga-failure-logs.mjs`）不给 `scope` ⇒ 落到 `failed`，逐字兼容。
 *
 * @param {{ctx:{ghRepo:string,ghToken:string,runId:string,scope?:string}, fetchImpl:typeof fetch, log:(l:string)=>void, sleep:(ms:number)=>Promise<void>}} io
 * @returns {Promise<{text:string, jobs:number} | null>} 拼好的正文；没有目标 job 日志时 null
 */
export async function collectFailedJobLogs(io) {
  const { ctx, fetchImpl, log } = io;
  const scope = ctx.scope === RELAY_SCOPE.ALL ? RELAY_SCOPE.ALL : RELAY_SCOPE.FAILED;
  const reqIo = {
    fetchImpl,
    log,
    sleep: io.sleep,
    token: ctx.ghToken,
  };
  const res = await requestJson(reqIo, runJobsUrl(ctx.ghRepo, ctx.runId), "job 列表");
  if (!res.ok) {
    log(`[ga-logs-relay] job 列表取不到 ⇒ 跳过搬运（缺的只是日志）`);
    return null;
  }
  const jobs = asList(isRecord(res.body) ? res.body.jobs : null);
  /** @param {unknown} j 一条 job 回话 @returns {boolean} 是否失败 job */
  const isFailed = (j) =>
    isRecord(j) && FAILED_JOB_CONCLUSIONS.has(String(j.conclusion)) && j.conclusion !== "skipped";
  /** `all` 只排除 `skipped`（没有日志正文的 job），其余 conclusion 全收 —— 判绿的
   * success / neutral 也在内。`failed` 维持 #3437 的集合，一词未改。
   * @param {unknown} j 一条 job 回话 @returns {boolean} 是否进本次搬运 */
  const inScope = (j) =>
    scope === RELAY_SCOPE.ALL ? isRecord(j) && j.conclusion !== "skipped" : isFailed(j);
  const target = jobs.filter(inScope);
  if (target.length === 0) {
    log(
      scope === RELAY_SCOPE.ALL
        ? `[ga-logs-relay] 这条 run 没有可搬的 job ⇒ 不搬运日志`
        : `[ga-logs-relay] 这条 run 没有失败 job ⇒ 不搬运日志`,
    );
    return null;
  }
  /** @type {string[]} */
  const parts = [];
  let count = 0;
  for (const job of target) {
    if (!isRecord(job)) {
      continue;
    }
    const name = String(job.name ?? "(未命名 job)");
    const id = job.id;
    if (id === undefined || id === null) {
      log(`[ga-logs-relay] job「${name}」没有 id ⇒ 跳过正文`);
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- 逐个 job 串行取日志：并行会打乱正文顺序
    const lr = await requestText(reqIo, jobLogUrl(ctx.ghRepo, String(id)), `job「${name}」日志`);
    if (!lr.ok) {
      log(`[ga-logs-relay] job「${name}」日志取不到 ⇒ 跳过这一份（缺的只是日志）`);
      continue;
    }
    const clean = redactSecrets(lr.text, ctx.ghToken);
    parts.push("", `== run ${ctx.runId} / job「${name}」（${String(job.conclusion)}）==`, clean);
    count += 1;
  }
  if (count === 0) {
    return null;
  }
  const title =
    scope === RELAY_SCOPE.ALL
      ? `# GA 日志正文·按需全量（run ${ctx.runId} · 已脱敏 · ISSUE #3667）`
      : `# GA 判红日志正文（run ${ctx.runId} · 已脱敏 · ISSUE #3437）`;
  parts.unshift(title);
  return { jobs: count, text: parts.join("\n") };
}

/**
 * 把同一份附件链镜像进 **PR 描述**（ISSUE #3454）：读-改-写，只替换自己那块。
 *
 * 这一跳与评论通道**解耦**：先发评论（附件「发布」这一跳，是 `GET /-/files/` 可读的
 * 前提），评论成功之后才镜像描述。描述用**另一枚**令牌 `prToken`（`repo-pr:rw`）：
 * `CNB_ISSUE_TOKEN` 只有 `repo-notes:rw`，写描述会 403；缺席 / GET 读不到 / PATCH 失败
 * 都只多一行读数，**不影响评论已送达**这一结论，也不改三态。
 *
 * 读改写保留人工描述：`mergeRelayDescription` 先摘掉旧的自己那块（认起始 + 闭合标记
 * 这一对，不会碰到评论那种单行 marker），再把新块补到末尾。同一 PR 永远只留最新一块。
 *
 * @param {{ctx:{endpoint:string,repo:string,prToken:string,pr:string}, fetchImpl:typeof fetch, log:(l:string)=>void}} io
 * @param {{pr:string, runId:string, sha:string, fileName:string, assetPath:string, jobs:number, bytes:number}} c 与评论同源的身份读数
 * @returns {Promise<void>} 永远不抛；失败也只记一行读数
 */
export async function mirrorRelayDescription(io, c) {
  const { ctx, fetchImpl, log } = io;
  if (!ctx.prToken) {
    log("[ga-logs-relay] 没配 CNB_PULL_REQUEST_TOKEN（repo-pr:rw）⇒ 只发评论，PR 描述不镜像");
    return;
  }
  const pullUrl = `${ctx.endpoint}/${ctx.repo}/-/pulls/${ctx.pr}`;
  const descCtx = { endpoint: ctx.endpoint, repo: ctx.repo, token: ctx.prToken };
  const got = await cnbRequest({ ctx: descCtx, fetchImpl }, "GET", pullUrl);
  if (!got.ok) {
    log(
      `[ga-logs-relay] PR 描述读不回（HTTP ${String(got.status)}）⇒ 不镜像（评论已发，缺的只是镜像）`,
    );
    return;
  }
  const data = isRecord(got.json) ? (isRecord(got.json.data) ? got.json.data : got.json) : null;
  if (!data || !("body" in data)) {
    log("[ga-logs-relay] PR 描述应答缺 body 字段 ⇒ 不镜像（评论已发，缺的只是镜像）");
    return;
  }
  const body = mergeRelayDescription(String(data.body ?? ""), renderRelayDescriptionBlock(c));
  const patched = await cnbRequest({ ctx: descCtx, fetchImpl }, "PATCH", pullUrl, {
    json: { body },
  });
  if (!patched.ok) {
    log(
      `[ga-logs-relay] PR 描述写不进（HTTP ${String(patched.status)}）⇒ 不镜像（评论已发，缺的只是镜像）`,
    );
    return;
  }
  log(`[ga-logs-relay] PR 描述已镜像：PR #${ctx.pr} · run ${c.runId}（评论仍是权威读源）`);
}

/**
 * 把一份已拼好的正文搬上 CNB：上传 → PUT → 发PR评论（发布）。
 *
 * @param {{ctx:{endpoint:string,repo:string,token:string,prToken:string,pr:string,runId:string,sha:string,scope?:string,verdictReadout?:string}, fetchImpl:typeof fetch, log:(l:string)=>void, gzipSync:(b:Buffer)=>Buffer}} io
 * @param {{text:string, jobs:number}} collected 目标 job 日志正文
 * @returns {Promise<number>} 0 送达成功 / 2 没判过（前提不全或没发出去）
 */
export async function relayLogs(io, collected) {
  const { ctx, fetchImpl, log } = io;
  const gz = io.gzipSync(Buffer.from(collected.text, "utf8"));
  const payload = Buffer.from(gz).toString("base64");
  const fileName = safeFileName(
    `ga-logs-${ctx.runId}-${relayIdentitySha(ctx.sha).slice(0, 8) || "noid"}${RELAY_FILE_SUFFIX}`,
  );
  const api = `${ctx.endpoint}/${ctx.repo}`;
  /* 同 run 去重（ISSUE #3858）：GA 收尾 job 被 re-run 时，同一 runId+sha 不再
   * 重复上传附件 / 重复发评论 —— 先扫 PR 评论里是否已有本 run 的 relay marker
   * （parseRelayComment 是读取侧的既有判据，这里只补写入侧的查重）。 */
  const existing = await cnbRequest(
    { ctx, fetchImpl },
    "GET",
    `${api}/-/pulls/${ctx.pr}/comments?page=1&per_page=100`,
  );
  if (existing.ok) {
    const items = Array.isArray(existing.json)
      ? existing.json
      : isRecord(existing.json) && Array.isArray(existing.json.data)
        ? existing.json.data
        : [];
    const dup = items.some((c) => {
      if (!isRecord(c) || typeof c.body !== "string") {
        return false;
      }
      const parsed = parseRelayComment(c.body);
      return parsed !== null && parsed.run === ctx.runId && parsed.sha === ctx.sha;
    });
    if (dup) {
      log(`[ga-logs-relay] 同 run 的 relay 评论已在（run ${ctx.runId}）⇒ 跳过重复发布`);
      return CODE.OK;
    }
  }
  const up = await uploadCnbTextFile({
    endpoint: ctx.endpoint,
    fetchImpl,
    fileName,
    repo: ctx.repo,
    text: payload,
    token: ctx.token,
  });
  if (!up.ok) {
    log(`[ga-logs-relay] ${up.detail} ⇒ 跳过（缺的只是日志）`);
    return CODE.NO_FACT;
  }
  const meta = {
    assetPath: up.assetPath,
    bytes: gz.length,
    fileName: up.fileName,
    jobs: collected.jobs,
    pr: ctx.pr,
    runId: ctx.runId,
    scope: ctx.scope ?? RELAY_SCOPE.FAILED,
    sha: ctx.sha,
  };
  const posted = await cnbRequest({ ctx, fetchImpl }, "POST", `${api}/-/pulls/${ctx.pr}/comments`, {
    json: { body: relayCommentBody({ ...meta, verdictReadout: ctx.verdictReadout }) },
  });
  if (!posted.ok) {
    log(
      `[ga-logs-relay] PR 评论发布失败（HTTP ${String(posted.status)}）⇒ 附件未发布（缺的只是日志）`,
    );
    return CODE.NO_FACT;
  }
  log(
    `[ga-logs-relay] 已搬到 CNB：PR #${ctx.pr} · run ${ctx.runId} · ${String(collected.jobs)} 个失败 job · ${String(gz.length)} 字节（gzip）`,
  );
  /* 评论先发（发布这一跳让附件可读），随后把同一条 asset_link 镜像进 PR 描述。
   * 描述那一格是只写镜像、永不承重：失败只多一行读数，不改上面已定的送达结论。 */
  await mirrorRelayDescription(
    {
      ctx: { endpoint: ctx.endpoint, prToken: ctx.prToken, pr: ctx.pr, repo: ctx.repo },
      fetchImpl,
      log,
    },
    meta,
  );
  return CODE.OK;
}

/**
 * 主流程：收前提 → 取失败 job 日志 → 搬上 CNB。永不抛异常、永不改三态。
 *
 * @param {{argv?:string[], env?:Record<string,string|undefined>, fetchImpl?:typeof fetch, log?:(l:string)=>void, sleep?:(ms:number)=>Promise<void>, gzipSync?:(b:Buffer)=>Buffer}} io
 * @returns {Promise<number>} 0 送达 / 2 没判过
 */
export async function main(io = {}) {
  const argv = io.argv ?? process.argv.slice(2);
  const env = io.env ?? process.env;
  const log =
    io.log ??
    ((l) => {
      console.log(l);
    });
  const fetchImpl = io.fetchImpl ?? globalThis.fetch;
  const sleep = io.sleep ?? (() => Promise.resolve());
  const ctx = resolveRelayContext(env);
  if (!ctx.ok) {
    for (const reason of ctx.reasons) {
      log(`[ga-logs-relay] 前提不成立：${reason}`);
    }
    return CODE.NO_FACT;
  }
  if (argv.includes("--dry-run")) {
    log(
      `[ga-logs-relay] DRY-RUN：将从 GA run ${ctx.runId} 按 scope=${ctx.scope} 取 job 日志，搬到 CNB PR #${ctx.pr}（一条网络都不发）`,
    );
    return CODE.OK;
  }
  log(
    `[ga-logs-relay] 搬运范围：scope=${ctx.scope}（${ctx.scope === RELAY_SCOPE.ALL ? "全部 job，判绿也搬" : "只搬失败 job，#3437 默认"}）`,
  );
  /* ISSUE #6124：身份能不能念出来，必须在**搬之前**就说 —— 搬完才说，读者看到的已经是
   * 一条 `sha=` 空串的评论，而写者侧当时一声不响。只念、不改三态。 */
  log(relayIdentityReadout(ctx));
  try {
    const collected = await collectFailedJobLogs({ ctx, fetchImpl, log, sleep });
    if (!collected) {
      return CODE.OK;
    }
    return await relayLogs(
      {
        ctx: { ...ctx, verdictReadout: renderVerdictReadout(env.GA_JOB_RESULTS ?? "") },
        fetchImpl,
        gzipSync: io.gzipSync ?? gzipSync,
        log,
      },
      collected,
    );
  } catch (error) {
    log(`[ga-logs-relay] 搬运出现异常（不改三态）：${String(error)}`);
    return CODE.OK;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main().then(
    (code) => {
      process.exitCode = code;
    }, // main 的收尾：单行块省一行（本文件贴着 max-lines 400）
    /** @param {unknown} error */ (error) => {
      console.error(`[ga-logs-relay] 没判过：${String(error)}`);
      process.exitCode = CODE.NO_FACT;
    },
  );
}
