#!/usr/bin/env node
/**
 * `ci-ga-logs-on-demand.mjs` —— CNB 侧**按需**发起「把 GA run 的日志搬进 CNB」（ISSUE #3667）。
 *
 * ## 补的是哪一格
 *
 * #3437 的 relay（`ci-ga-logs-relay.mjs`）只在**判红**时搬日志：没有失败 job 就一条
 * 评论都不写。判绿的 run 想「有需要时」也看一眼日志，本地 `--gh-logs pr:<n>` 在 CNB
 * 侧读不到、只能退回 `api.github.com` 出站 —— 而本地 / 自托管机到 github.com 的出网
 * 正是 #3437 要绕开的那一格。
 *
 * 本脚本是**发起那一跳**，跑在 CNB 平台池（`api_trigger_ga_logs` 事件，出网稳）：
 * 用 `GITHUB_MIRROR_TOKEN` 给镜像仓的 `pr-gate.yml` 发一次 `workflow_dispatch`，
 * 带 `relay_scope=all` + `pr_number`（+ 可选 `run_id`）。GA 那条 run 的收尾 relay
 * 便把**全部 job**（含判绿的 success）脱敏后搬进 CNB 附件 + PR 评论；本地随后
 * `pnpm ship --gh-logs pr:<n>` 站内读回。整条链：
 *
 *   本地 → CNB 平台池（本脚本代发）→ GA（托管机读日志、写 CNB）→ CNB（站内载体）→ 本地
 *
 * 本地一台都不碰 `api.github.com`；写 CNB 评论/附件也仍由 GA 侧那两枚已坐实的
 * secret（`CNB_ISSUE_TOKEN` / `CNB_PULL_REQUEST_TOKEN`）承担，本脚本不碰它们。
 *
 * ## 复用优先（§12.18 / 硬规则 24）
 *
 * 发请求的纯函数与发送面直接 import `ci-ga-dispatch.mjs` 的 `dispatchRequest` /
 * `sendDispatch` —— 与「五个固定档」共用同一套 URL / 头 / 令牌接法，不另抄一份。
 * 刻意**不**走它的 `main` / preset 注册表 / `awaitShaVisible`：按需动作不是「固定档」，
 * 也不必等某笔 sha 在镜像仓可见（relay 读的是 GA run 的 jobs，不是本次 checkout）。
 *
 * ## 三态退码（与 ci-ga-dispatch 同一套字面值）
 *
 *   · `0` —— 派发送达（或 `--dry-run` 走完计划）；GA 跑红跑绿不归本脚本判。
 *   · `1` —— 红：派发被拒 / 网络层没跑起来。
 *   · `2` —— 没判：前提不全（令牌 / PR 号缺席）。
 *
 * ## 用法（`.cnb.yml` 的 `api_trigger_ga_logs` 触发口）
 *
 * ```text
 * node scripts/ci/ci-ga-logs-on-demand.mjs                 # env 全从平台注入读
 * node scripts/ci/ci-ga-logs-on-demand.mjs --dry-run        # 只打计划，一条网络都不发
 * ```
 *
 * env：`GITHUB_MIRROR_TOKEN`（必填，平台池 `imports` 注入）、`GITHUB_MIRROR_REPO`
 * （缺省 `wuxianyuedu/comfy-app`）、`GA_LOG_PR_NUMBER`（必填，挂到哪张 PR）、
 * `GA_LOG_RUN_ID`（可选，要搬哪条 GA run；空 = GA 侧本次新跑的那条）、
 * `GA_LOG_HEAD_SHA`（可选，checkout 哪笔；空 = 镜像仓默认分支 HEAD）、
 * `CNB_COMMIT`（`GA_LOG_HEAD_SHA` 缺席时的兜底）、
 * `GA_LOG_MERGE_SHA`（ISSUE #6091：**本地点名的目标提交**，即 `--gh-logs` 目标那一笔）、
 * `GA_LOG_PR_LABEL` / `GA_LOG_PR_TITLE`（ISSUE #6497：GA run 标题里那两段，只影响**展示**，
 * 取不到就不带、标题退回只念 sha）。
 *
 * ## `head_sha` 的兜底（ISSUE #6189）
 *
 * `dispatchRequest` 恒把 `head_sha` 塞进 inputs（缺省是空串），而空串会覆盖 GA 那边的
 * `default: ""` ⇒ 那一跑 checkout 的是**镜像仓默认分支 HEAD**，与我们要核的 PR 那一笔
 * 半毛钱关系都没有。于是：`GA_LOG_HEAD_SHA` / `CNB_COMMIT` 都没有时，回落到派发目标
 * 那一枚（`GA_LOG_MERGE_SHA`，即 PR 的预合并 sha，镜像仓里一定检得出来）——
 * 仍是同一份取数（`resolveOnDemandContext` 一处判），不另立第二个变量。
 *
 * ## 为什么会话 sha 要单独一枚（ISSUE #6091）
 *
 * relay 评论 marker 里的 `sha` 取自 GA 侧的 `CNB_PULL_REQUEST_MERGE_SHA` = `pr-gate.yml`
 * `workflow_dispatch` 的 `inputs.merge_sha`。本地按需档过去从不带它 ⇒ 按需搬回来的
 * relay 恒是 `sha=`（空串），于是本地读者既没法把「这条日志属于哪一笔」念出来，也没法
 * 判断「派发出去的那一条有没有落地」—— 现场就退化成「拿别人那条 `scope=all` 冒充本次」
 * （#6091）。这一格由 `GA_LOG_MERGE_SHA` 补上：它**只**决定 marker 里那个 `sha`，
 * 与 `head_sha`（checkout 哪笔）是两件事，不合并成一个变量。
 */
import path from "node:path";
import process from "node:process";

import { cnbJson, makeRunner } from "../ship/ship-exec.mjs";
import { CODE, dispatchRequest, sendDispatch } from "./ci-ga-dispatch.mjs";
import { scriptArgs } from "../lib/cli.mjs";

/** 本仓检出根（`scripts/` 的上一层）—— `cnb` 子进程在这里跑（与镜像格同一口径）。 */
const ROOT = path.resolve(import.meta.dirname, "../..");

/** 按需档发到哪个 workflow（GA 侧收尾 relay 就挂在它上面）。 */
export const ON_DEMAND_WORKFLOW = "pr-gate.yml";

/** 派发的 ref：与固定档同口径（镜像仓 master）。 */
export const ON_DEMAND_REF = "master";

/** `relay_scope` 的字面值：relay 脚本 `relayScopeFromEnv` 只认这一个词切到全量档。 */
export const ON_DEMAND_SCOPE = "all";

/**
 * 读平台 PR 的**目标分支 sha**（`data.base.sha`）—— 按需档判据的判决面基线。
 *
 * ## 它补的是哪一格
 *
 * `pr-gate.yml` 的 `CNB_PULL_REQUEST_TARGET_SHA` 只从镜像 payload（自动档）或
 * `inputs.base_sha`（按需档）取；按需派发过去**一枚都不送** ⇒ 这一跑那一格恒空 ⇒
 * `syntheticMergeRange()` 算不出分叉点 ⇒ 「格式化提交与行为改动分离」记「没判」⇒
 * `ci-heavy-gates` 按「没判 1 条」退 1 ⇒ 整格 failure（`relayVerdictLine` 于是把
 * 这一跑念成「GA 判红」）。补的就是这一枚：本脚本跑在 CNB 平台池，`CNB_TOKEN` 与
 * `cnb` CLI 都在（同族读法见 `ci-mirror-payload.mjs` 的 `resolvePrTitle`），读一次
 * PR 详情即可；读不到就回空串 —— 判据照旧退「没判」，与它一直以来的行为一致。
 *
 * @param {{slug: string, pr: string, run?: ((cmd: string, args: Array<string>) => {stdout:string,stderr:string,status:number,error:string|null}) | undefined}} io
 *   `run` 是 `cnb` 执行者（缺省 `makeRunner(ROOT)`，用例给假件就不起子进程）
 * @returns {string} 40 位 sha；取不到 / 形状不对时为空串
 */
export function readPullBaseSha(io) {
  /* slug 缺席（本地自查 / 用例没给）⇒ 一次子进程都不起 —— 与 `ci-mirror-payload.mjs`
   * 的 `resolvePrTitle` 同一条边界（`cnb` 那条路只走平台池）。 */
  if (io.slug.trim() === "") {
    return "";
  }
  const run = io.run ?? makeRunner(ROOT);
  const got = cnbJson(run, [
    "pulls",
    "get-pull",
    "--repo",
    io.slug,
    "--number",
    String(io.pr),
    "-v",
  ]);
  const data = got?.json?.data;
  const raw = typeof data?.base?.sha === "string" ? data.base.sha.trim() : "";
  return /^[0-9a-f]{40}$/iu.test(raw) ? raw.toLowerCase() : "";
}

/**
 * 收齐前提（纯函数，可注入 env 给用例）。
 *
 * @param {Record<string, string | undefined>} env 进程环境
 * @returns {{ok:true, token:string, repo:string, pr:string, prLabel:string, prTitle:string, runId:string, headSha:string, mergeSha:string} | {ok:false, reasons:string[]}}
 */
export function resolveOnDemandContext(env) {
  const token = String(env["GITHUB_MIRROR_TOKEN"] ?? "").trim();
  const repo = String(env["GITHUB_MIRROR_REPO"] ?? "wuxianyuedu/comfy-app").trim();
  const pr = String(env["GA_LOG_PR_NUMBER"] ?? "").trim();
  const runId = String(env["GA_LOG_RUN_ID"] ?? "").trim();
  /* 与 `mergeSha` 分开：前者是 checkout 哪笔，后者是 marker 里「这条日志属于哪一笔」。 */
  const mergeSha = String(env["GA_LOG_MERGE_SHA"] ?? "").trim();
  /* ISSUE #6189：本机点名的那一枚（预合并 sha）在镜像仓里一定检得出来，用它兜
   * `head_sha` —— 否则空串会覆盖 GA 的缺省，那一跑 checkout 的是默认分支 HEAD。 */
  /* 两个键都要**非空**才算给了值（`??` 只挡 null / undefined，空串会被当成有值，
   * 那样兜底就不生效 —— 平台注入空串与没注入在读数上长得一样）。 */
  const headSha = String(env["GA_LOG_HEAD_SHA"] || env["CNB_COMMIT"] || mergeSha).trim();
  /* run 标题那两段（ISSUE #6497）：由 `ship-ga-logs-on-demand.mjs` 从平台 PR 详情读好后
   * 随触发命令带进来。缺席就是空串 ⇒ 那一跑在 GA 的 run 列表上只念 sha（老形态）。 */
  const prLabel = String(env["GA_LOG_PR_LABEL"] ?? "").trim();
  const prTitle = String(env["GA_LOG_PR_TITLE"] ?? "").trim();
  /** @type {string[]} */
  const reasons = [];
  if (!token) {
    reasons.push("`GITHUB_MIRROR_TOKEN` 缺席（平台池 imports 那一格没接上？）");
  }
  if (!repo) {
    reasons.push("`GITHUB_MIRROR_REPO` 是空串");
  }
  if (!/^\d+$/u.test(pr)) {
    reasons.push("`GA_LOG_PR_NUMBER` 缺席或不是纯数字（挂到哪张 PR？）");
  }
  return reasons.length > 0
    ? { ok: false, reasons }
    : { headSha, mergeSha, ok: true, pr, prLabel, prTitle, repo, runId, token };
}

/**
 * 拼这次派发的 inputs（纯函数，`--dry-run` 与真实发送共用）。
 *
 * 只把非空的值带进 `inputs`：GA `workflow_dispatch` 的空串输入会覆盖 `default: ""`，
 * 语义上等价，但少带几个键让「按需档到底改了哪几格」一眼可读。
 *
 * @param {{pr:string, runId:string, headSha:string, mergeSha?:string, prLabel?:string, prTitle?:string, baseSha?:string}} c 前提
 * @returns {Record<string, string>} `dispatchRequest` 的 `extraInputs`
 */
export function onDemandInputs(c) {
  /** @type {Record<string, string>} */
  const inputs = { pr_number: c.pr, relay_scope: ON_DEMAND_SCOPE };
  /* ISSUE #6497：run 标题那两段。`pr_number` 只决定「日志挂到哪张 PR」，而 run 列表上
   * 那一行是靠 `pr_label` / `pr_title` 念「在修什么」—— 少了它们，按需档在 GA 上
   * 恒是一条 `PR #manual · <sha>`，几十条同形条目谁也认不出谁。取不到就不带。 */
  if ((c.prLabel ?? "") !== "") {
    inputs["pr_label"] = c.prLabel ?? "";
  }
  if ((c.prTitle ?? "") !== "") {
    inputs["pr_title"] = c.prTitle ?? "";
  }
  if (c.runId !== "") {
    inputs["run_id"] = c.runId;
  }
  /* ISSUE #6091：把目标提交带进去，GA 侧 relay marker 才写得出一条有身份的 `sha=`
   * （缺它 ⇒ `sha=` 空串 ⇒ 本地读者既念不出「属于哪一笔」，也判不出「本条落地了没有」）。 */
  if ((c.mergeSha ?? "") !== "") {
    inputs["merge_sha"] = c.mergeSha ?? "";
  }
  /* 目标分支 sha（= 判据的判决面基线）：`workflow_dispatch` 没有 payload 的 `base_sha`
   * ⇒ 按需档 `CNB_PULL_REQUEST_TARGET_SHA` 恒空 ⇒ `syntheticMergeRange()` 记「没判」⇒
   * `重档静态判据` 整格红。空串不带（缺席 ≠ 填过空值）。 */
  if ((c.baseSha ?? "") !== "") {
    inputs["base_sha"] = c.baseSha ?? "";
  }
  /* `head_sha` 由 `dispatchRequest` 从 `sha` 那一格放进 inputs（缺它是空串 ⇒ 覆盖 GA 的
   * 缺省、checkout 到默认分支）；它在 `resolveOnDemandContext` 里已经兜过 #6189 那一条。
   * 若那一格仍是空串，这里补上 `mergeSha` —— 两条路都能把「检哪一笔」指对人。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const head = (c.headSha ?? "").trim();
  if (head === "" && (c.mergeSha ?? "") !== "") {
    return { ...inputs, head_sha: c.mergeSha ?? "" };
  }
  return inputs;
}

/**
 * 主入口。返回三态退码；独立导出供测试整链注入（fetch / log 全可换）。
 *
 * @param {{argv?:string[], env?:Record<string, string | undefined>, fetchImpl?:typeof fetch, log?:(l:string)=>void, run?:(cmd: string, args: Array<string>) => {stdout:string,stderr:string,status:number,error:string|null}}} [options]
 * @returns {Promise<number>}
 */
export async function main(options = {}) {
  const { argv = scriptArgs(), env = process.env, ...io } = options;
  const log = io.log ?? console.log;
  const ctx = resolveOnDemandContext(env);
  if (!ctx.ok) {
    for (const reason of ctx.reasons) {
      log(`[ga-logs-on-demand] 前提不成立：${reason}`);
    }
    return CODE.NO_FACT;
  }
  /* 判决面基线（目标分支 sha）：按需档没人送它 ⇒ 现读一次 PR 详情（只读）。
   * `--dry-run` 也读，计划里念出来的就是真会发出去的那一枚。 */
  const baseSha = readPullBaseSha({ pr: ctx.pr, run: io.run, slug: env["CNB_REPO_SLUG"] ?? "" });
  if (baseSha === "") {
    log(
      "[ga-logs-on-demand] 判决面基线（PR 目标分支 sha）读不到 ⇒ 不带 `inputs.base_sha`：" +
        "这一跑的「格式化提交与行为改动分离」会记「没判」⇒ `重档静态判据` 折红（如实念，不编基线）。",
    );
  }
  const inputs = onDemandInputs({ ...ctx, baseSha });
  const request = dispatchRequest({
    extraInputs: inputs,
    ref: ON_DEMAND_REF,
    repo: ctx.repo,
    sha: ctx.headSha,
    workflow: ON_DEMAND_WORKFLOW,
  });
  if (argv.includes("--dry-run")) {
    log(`[ga-logs-on-demand] DRY-RUN：POST ${request.url}`);
    log(`[ga-logs-on-demand] DRY-RUN：body=${request.init.body}`);
    log("[ga-logs-on-demand] DRY-RUN：不发任何请求");
    return CODE.OK;
  }
  const runPart = ctx.runId === "" ? "" : ` · run=${ctx.runId}`;
  const mergePart = ctx.mergeSha === "" ? "" : ` · merge_sha=${ctx.mergeSha.slice(0, 8)}`;
  const basePart = baseSha === "" ? " · base_sha=(读不到)" : ` · base_sha=${baseSha.slice(0, 8)}`;
  /* run 标题那一念（ISSUE #6497）：派发前把「GA 上会叫什么」念出来，读者不必去 run
   * 列表里对；两段都缺时这一行就是老形态，一眼能看出「标题没带到」而不是「渲染坏了」。 */
  const labelPart = [ctx.prLabel, ctx.prTitle].filter((x) => x !== "").join(" · ");
  if (labelPart === "") {
    log(
      "[ga-logs-on-demand] GA run 标题：只有 sha（`GA_LOG_PR_LABEL` / `GA_LOG_PR_TITLE` 都没带）⇒ 本跑在 run 列表上认不出「在修什么」",
    );
  } else {
    log(`[ga-logs-on-demand] GA run 标题：${labelPart} · <sha>`);
  }
  log(
    `[ga-logs-on-demand] 按需发起：PR #${ctx.pr} · scope=${ON_DEMAND_SCOPE}${runPart}${mergePart}${basePart} → ` +
      `${ctx.repo}/.github/workflows/${ON_DEMAND_WORKFLOW}`,
  );
  const { status, body } = await sendDispatch({
    io: { fetchImpl: io.fetchImpl, log },
    request,
    token: ctx.token,
  });
  if (status !== 204) {
    log(`[ga-logs-on-demand] 派发被拒：HTTP ${status}`);
    if (body.trim()) {
      log(`[ga-logs-on-demand]   ${body.replaceAll(ctx.token, "***")}`);
    }
    log(
      "[ga-logs-on-demand] 结论：exit 1 —— 派发没送达（401/403 核令牌 actions: write；404 核 workflow 文件）",
    );
    return CODE.FAIL;
  }
  log(
    `[ga-logs-on-demand] 派发送达：GA 收尾 relay 将按 scope=all 把日志搬进 CNB PR #${ctx.pr}；` +
      `本地随后 \`pnpm ship --gh-logs pr:${ctx.pr}\` 站内读回（无需出站 github.com）。`,
  );
  return CODE.OK;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main({ argv: scriptArgs() }).then(
    (code) => {
      process.exitCode = code;
    },
    /** @param {unknown} error */ (error) => {
      console.error(`[ga-logs-on-demand] 没判过：${String(error)}`);
      process.exitCode = CODE.NO_FACT;
    },
  );
}
