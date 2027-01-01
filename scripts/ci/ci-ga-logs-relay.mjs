#!/usr/bin/env node
/* sequential-await: 逐个 job 串行取日志：并行会打乱正文顺序 */
/**
 * `ci-ga-logs-relay.mjs` —— GA 收尾 job 把**失败 job 的日志正文**搬到 CNB 侧（ISSUE #3437）。
 * ## 为什么有这一格
 *
 * #3378 演进线把 GA 的**结论**改成「GA 入站送回 + CNB 站内读」，但**日志正文**一直
 * 留在 `pnpm ship --gh-logs` 从 `api.github.com` 出站拉。本地 / 自托管机到 github.com 出网间歇不通，判红时想看「哪一步、哪一行」就卡在这一跳。
 *
 * 本格把日志正文也搬到 CNB：**产在 GA 侧（托管机，出网稳、有 actions: read）→ 存进 CNB（站内）→ 本地从 CNB 站内读**。与结论回调同一条「GA 写 / CNB 读」的分工。
 *
 * ## 顺带治「回调成功为什么还是红」（ISSUE #3452）
 *
 * commit-status 里那条 `cnb/api_trigger_ga_verdict/*` 叫「GA 判决回调」、显示
 * `error [2.2s]`，读起来像「回调腿挂了」；它其实是**GA 判决结论的镜像**——
 * 红恰恰是判决生效的证据，不是信使没送到。平台这格 `description` 写不进去
 * （Swagger 里三条 commit-status 路径全是 `get`，`StartBuildReq` 也没有该字段），
 * 承重退码更是一字不能动（§13.5.33.1）。于是把「送达」与「判决」两件事并列
 * 念进这条**本来就会发的 PR 评论**：复用 #3102 那族「红格可见性」思路，不另起
 * 一条判据、不新增一条 status。判绿时本就不发评论（没有失败 job），列表上不点开就能读出「回调已送达 / GA 判红」。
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
import { gzipSync } from "node:zlib";
import { jobLogUrl, redactSecrets, runJobsUrl } from "./ci-github-verdict-logs.mjs";
import { requestJson, requestText } from "./ci-github-verdict-request.mjs";
import { cnbRequest, safeFileName, uploadCnbTextFile } from "./ci-cnb-attachment.mjs";
/* 渲染/解析族已拆到 `ci-ga-logs-comment.mjs`（#6941，腾 max-lines）：这里 import 主流程
 * 要用的那几件，再 re-export 测试与读取侧（`ship-gh-logs` 等）沿用的那几件，import 路径不变。 */
import {
  mergeRelayDescription,
  parseRelayComment,
  RELAY_FILE_SUFFIX,
  RELAY_SCOPE,
  relayCommentBody,
  relayIdentityReadout,
  relayIdentitySha,
  renderRelayDescriptionBlock,
} from "./ci-ga-logs-comment.mjs";
import { scriptArgs } from "../lib/cli.mjs";

export {
  mergeRelayDescription,
  parseRelayComment,
  RELAY_DESCRIPTION_END,
  RELAY_MARKER,
  RELAY_SCOPE,
  relayCommentBody,
  relayIdentityReadout,
  relayIdentitySha,
  renderRelayDescriptionBlock,
  renderVerdictReadout,
  stripRelayDescription,
} from "./ci-ga-logs-comment.mjs";
/* `cnbRequest` 的唯一实现收在 `ci-cnb-attachment.mjs`；这里原样再导出，
 * 让 `ci-ga-desktop-relay.mjs` 的既有 import 逐字不变（§12.18：一份实现，多个出口）。 */
export { cnbRequest };
/** 从 env 读搬运范围；缺席 / 未知值都回 `failed`。
 * @param {Record<string, string | undefined>} env 进程环境
 * @returns {string} `failed` | `all`
 */
export function relayScopeFromEnv(env) {
  return String(env["GA_LOG_SCOPE"] ?? "").trim() === RELAY_SCOPE.ALL
    ? RELAY_SCOPE.ALL
    : RELAY_SCOPE.FAILED;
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
 * @returns {{ok:true, token:string, prToken:string, repo:string, pr:string, sha:string, headSha:string, runId:string, ghToken:string, ghRepo:string, endpoint:string, scope:string} | {ok:false, reasons:string[]}}
 */
export function resolveRelayContext(env) {
  const token = String(env["CNB_ISSUE_TOKEN"] ?? env["CNB_TOKEN"] ?? "").trim();
  const prToken = String(env["CNB_PULL_REQUEST_TOKEN"] ?? "").trim();
  const repo = String(env["CNB_REPO_SLUG"] ?? "").trim();
  const pr = String(env["CNB_PULL_REQUEST_IID"] ?? "").trim();
  /* ISSUE #6189：`inputs.head_sha` 是本机点名的那一笔（预合并 sha）—— 派发那一跳一定会
   * 带上它，而 `CNB_PULL_REQUEST_MERGE_SHA` 在某些派发形态下取到空串。空串的 marker
   * 读者侧一律不认（#6091），所以这里用同一次派发的目标提交兜底 —— 仍是「这条日志属于
   * 哪一笔」那一格，不另立变量、不改 marker 形状（`relayIdentitySha` 照旧归一）。 */
  const sha = String(env["CNB_PULL_REQUEST_MERGE_SHA"] || env["GA_LOG_MERGE_SHA"] || "").trim();
  /* 源分支头（自动档 `client_payload.cnb_commit`，**不是** `head_sha`——那是平台合成的
   * merge 提交，本地永不拿它当目标 sha）：marker 的 `sha=` 绑预合并 sha，而本地认领口径
   * 是 CNB `pull_request` build 那一行的 sha（源分支头）⇒ 两个身份都写进 marker
   * （`head_sha=`），任一命中即认领、不再为拿日志按需重跑。缺席（按需档 / 老 payload）
   * ⇒ 空串 ⇒ 不写该字段，逐字兼容。**可选前提**：不进 REQUIREMENTS，不改三态。 */
  const headSha = String(env["GA_RELAY_HEAD_SHA"] ?? "").trim();
  /* ISSUE #3667：按需档可点名另一条已跑完的 run（含判绿的），搬它的 job 日志；
   * 缺省仍是本 run 的 GITHUB_RUN_ID ⇒ #3437 自动路径逐字不变。
   * 用 `||` 不用 `??`（ISSUE #3710）：workflow_dispatch 的 YAML 侧给缺席 input
   * 写的是**空串**（`inputs.run_id || ''`），`??` 不拦空串 —— 会让空串遮住
   * GITHUB_RUN_ID，按需档就在「runId 缺席」上 0s 退出（continue-on-error 把
   * 它盖成绿，肉眼看到的是「成功但没日志」）。 */
  const runId = String(env["GA_LOG_RUN_ID"] || env["GITHUB_RUN_ID"] || "").trim();
  const ghToken = String(env["GITHUB_TOKEN"] ?? "").trim();
  const ghRepo = String(env["GITHUB_REPOSITORY"] ?? "").trim();
  const endpoint = String(env["CNB_API_ENDPOINT"] || "https://api.cnb.cool").replace(/\/+$/u, "");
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
    : { endpoint, ghRepo, ghToken, headSha, ok: true, pr, prToken, repo, runId, scope, sha, token };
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
 * @returns {Promise<{text:string, jobs:number, names:string[]} | null>} 拼好的正文 + 失败 job 名；没有目标 job 日志时 null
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
  const jobs = asList(isRecord(res.body) ? res.body["jobs"] : null);
  /** @param {unknown} j 一条 job 回话 @returns {boolean} 是否失败 job */
  const isFailed = (j) =>
    isRecord(j) &&
    FAILED_JOB_CONCLUSIONS.has(String(j["conclusion"])) &&
    j["conclusion"] !== "skipped";
  /** `all` 只排除 `skipped`（没有日志正文的 job），其余 conclusion 全收 —— 判绿的
   * success / neutral 也在内。`failed` 维持 #3437 的集合，一词未改。
   * @param {unknown} j 一条 job 回话 @returns {boolean} 是否进本次搬运 */
  const inScope = (j) =>
    scope === RELAY_SCOPE.ALL ? isRecord(j) && j["conclusion"] !== "skipped" : isFailed(j);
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
  /** @type {string[]} */
  const names = [];
  for (const job of target) {
    if (!isRecord(job)) {
      continue;
    }
    const name = String(job["name"] ?? "(未命名 job)");
    const id = job["id"];
    if (id === undefined || id === null) {
      log(`[ga-logs-relay] job「${name}」没有 id ⇒ 跳过正文`);
      continue;
    }
    const lr = await requestText(reqIo, jobLogUrl(ctx.ghRepo, String(id)), `job「${name}」日志`);
    if (!lr.ok) {
      log(`[ga-logs-relay] job「${name}」日志取不到 ⇒ 跳过这一份（缺的只是日志）`);
      continue;
    }
    const clean = redactSecrets(lr.text, ctx.ghToken);
    parts.push("", `== run ${ctx.runId} / job「${name}」（${String(job["conclusion"])}）==`, clean);
    names.push(name);
  }
  if (names.length === 0) {
    return null;
  }
  const title =
    scope === RELAY_SCOPE.ALL
      ? `# GA 日志正文·全量（run ${ctx.runId} · 已脱敏）`
      : `# GA 判红日志正文（run ${ctx.runId} · 已脱敏 · ISSUE #3437）`;
  parts.unshift(title);
  return { jobs: names.length, names, text: parts.join("\n") };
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
 * @param {{pr:string, runId:string, sha:string, headSha?:string|undefined, fileName:string, assetPath:string, jobs:number, bytes:number, logText?:string|undefined}} c 与评论同源的身份读数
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
  const data = isRecord(got.json)
    ? isRecord(got.json["data"])
      ? got.json["data"]
      : got.json
    : null;
  if (!data || !("body" in data)) {
    log("[ga-logs-relay] PR 描述应答缺 body 字段 ⇒ 不镜像（评论已发，缺的只是镜像）");
    return;
  }
  const body = mergeRelayDescription(String(data["body"] ?? ""), renderRelayDescriptionBlock(c));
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
 * @param {{ctx:{endpoint:string,repo:string,token:string,prToken:string,pr:string,runId:string,sha:string,headSha?:string,scope?:string,jobResults?:string,onDemand?:boolean}, fetchImpl:typeof fetch, log:(l:string)=>void, gzipSync:(b:Buffer)=>Buffer}} io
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
      : isRecord(existing.json) && Array.isArray(existing.json["data"])
        ? existing.json["data"]
        : [];
    const dup = items.some((c) => {
      if (!isRecord(c) || typeof c["body"] !== "string") {
        return false;
      }
      const parsed = parseRelayComment(c["body"]);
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
    headSha: ctx.headSha,
    jobResults: ctx.jobResults ?? "",
    jobs: collected.jobs,
    onDemand: ctx.onDemand === true,
    pr: ctx.pr,
    runId: ctx.runId,
    scope: ctx.scope ?? RELAY_SCOPE.FAILED,
    sha: ctx.sha,
  };
  const posted = await cnbRequest({ ctx, fetchImpl }, "POST", `${api}/-/pulls/${ctx.pr}/comments`, {
    json: { body: relayCommentBody({ ...meta, logText: collected.text }) },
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
    { ...meta, logText: collected.text },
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
  const argv = io.argv ?? scriptArgs();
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
        ctx: {
          ...ctx,
          /* 结论一行由评论渲染族折出（复用同一份结论折叠）；按需档念「本轮读数 · 不拦合」。 */
          jobResults: env["GA_JOB_RESULTS"] ?? "",
          onDemand: String(env["GA_LOG_ON_DEMAND"] ?? "").trim() === "1",
        },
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
