#!/usr/bin/env node
/**
 * ship-diagnose.mjs —— `pnpm ship --diagnose [sn]`：CI 红了之后**只读**地取回
 * 「哪一格红了 + 失败行 + 尾部 + 完整日志链接」（ISSUE #2217，规范 §13.10.13）。
 *
 * ── 为什么要有这一格 ────────────────────────────────────────────
 *
 * 在此之前，CI 红了的标准动作是：`cnb build get-build-status -v` 找红格 →
 * `cnb build get-build-stage -v` 抄 `content` → 自己在几百上千行里搜 `FAIL` /
 * `×` / `AssertionError`。同一个动作每次红灯重抄一遍，而抄的过程里有两个已经在
 * 现场踩过的坑：
 *   · `data.pipelinesStatus` 是**按流水线 id 索引的对象**，不是数组（按数组读会得到
 *     `undefined`，于是「没有红格」）；
 *   · 格的 `content` 是**行数组**且带 ANSI 转义（按字符串读会得到 `"a,b,c"` —— 行号与
 *     失败行匹配全部失效，摘要空着会被读成「日志里没有失败行」）。
 * 两个坑都不会报错，只会给出一份看起来干净的空读数。这一格把取数与归一收进
 * `ci-build-readout.mjs` 的唯一实现里，`--diagnose` 只是它的第二个入口。
 *
 * ── 边界 ───────────────────────────────────────────────────────
 *
 *   · **一次也不写平台**：只发 `get-build-logs` / `get-build-status` /
 *     `get-build-stage` 三条读命令；不重跑、不评论、不改状态。
 *   · **不归因**：「红是我的还是主干的」由 `base-check.mjs` 判，这里只把红格原值
 *     与日志摘要摆出来，并在末尾点名那个入口。
 *   · **不猜构建**：不给号时按 HEAD 的 sha 在 `pull_request` 构建列表里**逐字**归属；
 *     找不到就落 2（没有结论），不拿「最新那条」顶上 —— 那会把别人的绿灯 / 红灯
 *     读成自己的。
 *   · 与主流程（提交 / 合并 / 关单）互斥：它在 preflight 之前分派，工作树干不干净、
 *     在 master 上、没有碎片都能跑 —— 红灯现场正是那种状态。
 */
import fs from "node:fs";
import path from "node:path";

import { gitScratchPath } from "../lib/git-dir.mjs";
import {
  classifyPrMergeable,
  CODE,
  codeTag,
  conflictAdviceLines,
  findPullForBranch,
  readPullVerdict,
} from "./ship-core.mjs";
import { cnbJson } from "./ship-exec.mjs";
import { scanPullPages } from "./ship-scan.mjs";
import {
  classifyBuildOutcome,
  describeFailedStages,
  enrichStageErrors,
  fetchBuildStatus,
  fetchStageReason,
  formatOutcome,
  gaReadoutExitKind,
  gaReadoutExitLines,
  gaReadoutStage,
  GA_READOUT_STAGE_NAME,
  pipelineForStage,
  progressReadout,
  resolveBuildSn,
  stalledStages,
  /* 与下面本文件导出的 `stallReadout`（念「签名没动」）同名不同义：这一条念「某一格停摆」
     （ISSUE #2901），所以进来就改名，免得两件事在同一个文件里读成一件事。 */
  stallReadout as stalledStageReadout,
} from "../ci/ci-build-readout.mjs";
import {
  MIRROR_STAGE_NAME,
  mirrorReadbackKind,
  mirrorReadbackLines,
} from "../ci/ci-build-mirror-readout.mjs";
import { formatDurationMs } from "../../src/lib/time-format.ts";
import { currentBranchAndRemote, logParallelSessionAdvice } from "./ship-local.mjs";

/**
 * 连续两眼签名一致、且此刻没有一格在飞，要隔到多少分钟才念「疑似派发未出勤」。
 *
 * 这是**读数档**，不参与退码（ISSUE #2304）。三件要同时成立 —— 签名不变 + 到这一档 +
 * 没有一格落定，**缺一件就仍念「在飞 / 还在跑」**：#2184 与 #2172 记的都是同一族误判 ——
 * 「有一格正在长跑」与「整条没推进」在只读构建级状态时长得一模一样。
 */
export const DIAGNOSE_STALL_MINUTES = 10;

/** 上一眼读数的落点目录名（在 `.git/` 下，按构建号分文件，不入库）。 */
export const DIAGNOSE_STATE_DIR = "comfy-diagnose-last";

/**
 * 上一眼那份基数的路径。`git` 目录取不到时返回 `null`（不往检出里写文件）。
 *
 * @param {string} root 仓库根
 * @param {string} sn 构建号
 * @param {(cwd?: string) => string | null} [resolve] git 目录解析器（测试可注入）
 * @returns {string | null}
 */
function diagnoseStatePath(root, sn, resolve) {
  const dir = gitScratchPath(root, DIAGNOSE_STATE_DIR, resolve);
  if (!dir || !sn) {
    return null;
  }
  return path.join(dir, `${sn.replaceAll(/[^\w.-]/g, "_")}.json`);
}

/**
 * @param {string} root 仓库根
 * @param {string} sn 构建号
 * @param {(cwd?: string) => string | null} [resolve] git 目录解析器（测试可注入）
 * @returns {{signature: string, atMs: number} | null} 读不到就是「没有上一眼」，不当成 0 分钟
 */
function readDiagnoseState(root, sn, resolve) {
  const p = diagnoseStatePath(root, sn, resolve);
  if (!p) {
    return null;
  }
  try {
    const got = JSON.parse(fs.readFileSync(p, "utf8"));
    return typeof got?.signature === "string" && Number.isFinite(got?.atMs)
      ? { signature: got.signature, atMs: got.atMs }
      : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} root 仓库根
 * @param {string} sn 构建号
 * @param {string} signature 这一眼的签名（`buildSignature` 的原样）
 * @param {number} atMs 这一眼的时刻（毫秒）
 * @param {(cwd?: string) => string | null} [resolve] git 目录解析器（测试可注入）
 * @returns {boolean} 有没有真的落下去（落不下去就别念「已落基线」）
 */
function writeDiagnoseState(root, sn, signature, atMs, resolve) {
  const p = diagnoseStatePath(root, sn, resolve);
  if (!p) {
    return false;
  }
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ signature, atMs }), "utf8");
    return true;
  } catch {
    return false;
  }
}

/**
 * 「还在跑」这一支该念哪句话 —— 纯函数，五种情形各一条（用例逐条钉）。
 *
 * @param {{signature: string, flying: {count: number, names: string[]}, elapsedMinutes: number, previous: {signature: string, atMs: number} | null, stored?: boolean, prefix?: string}} input
 * @returns {string[]}
 */
export function stallReadout({
  signature,
  flying,
  elapsedMinutes,
  previous,
  stored = true,
  prefix = "[build-readout]",
}) {
  const tag = prefix;
  if (!previous) {
    return [
      stored
        ? `${tag}   第一眼看这一跑：已落一份基数（下一眼起，签名相同才谈得上「没推进」）`
        : `${tag}   这一跑没有可比基数（临时落点取不到）⇒ 只念进度，不念停滞`,
    ];
  }
  if (previous.signature !== signature) {
    return [`${tag}   上一眼 ${previous.signature} → 这一眼 ${signature} ⇒ 在推进，继续等`];
  }
  if (flying.count > 0) {
    return [
      `${tag}   签名没变（${signature}），但有 ${flying.count} 格在飞：` +
        `${flying.names.slice(0, 3).join("、")} ⇒ 还在跑，继续等`,
    ];
  }
  if (elapsedMinutes >= DIAGNOSE_STALL_MINUTES) {
    return [
      `${tag}   连续两眼签名一致（间隔 ${elapsedMinutes} 分钟）且此刻没有一格在飞（${signature}）`,
      `${tag}     ⇒ 疑似**派发未出勤**：在册、有构建号，但账面一格都没起 —— 这与「有一格正在长跑」不是一回事`,
      `${tag}     平台读数里问过了也没有执行体归属（\`runner\` / \`npc\` / \`node\` / \`agent\` 字段不存在或为空）⇒ 分不出「排队等空闲节点」还是「派发丢了」`,
      `${tag}     下一动作：pnpm ship --rerun-ci（推一个空提交重新派生一条流水线）—— 这一格仍退 2，不改成红`,
    ];
  }
  return [
    `${tag}   签名没变（${signature}）、也没有格在飞，但间隔 ${elapsedMinutes} 分钟未到 ${DIAGNOSE_STALL_MINUTES} 分钟这一档 ⇒ 先不下「停滞」的判断，下一眼再比`,
  ];
}

/**
 * 「红在 `GA 回调结论回读` 那一格，而它是**按设计**退的 2」这段读数（ISSUE #6515）。
 *
 * ## 它补的是哪一格
 *
 * `--diagnose` 红格列表里那一条读数是「格名 + `data.status=error` + 平台原话
 * `任务执行失败，返回码：2`」。而这一格有**两种完全不同的红**长得一模一样：
 * 判据 fail-closed 收工（该去补读权 / 送 `GA_CALLBACK_SHA`）与执行器自己跑挂
 * （该去修脚本）—— 下一动作是反的。
 *
 * ## 它只念、不判
 *
 * 成因分类交给 `gaReadoutExitKind()`（看那一格的**正文**里有没有
 * `[ga-readout] 结论：exit 2 —— 没判过` 那一行）。正文由 `describeFailedStages()`
 * 取过一次后经 `onDetail` 交到这里 —— 不在这里再发一次 `get-build-stage`。
 * 退码一个字不改：红仍是红。
 *
 * @param {{detail: {text: string} | null, stage: any}} got 那一格的详情（`null` = 没取到）
 * @param {{outcome: ReturnType<typeof classifyBuildOutcome>, log: (line: string) => void}} io
 * @returns {void}
 */
export function gaReadoutExitReadout({ detail, stage }, { outcome, log }) {
  const name = String(stage?.name ?? stage?.id ?? "");
  if (!name.includes(GA_READOUT_STAGE_NAME)) {
    return;
  }
  if (!detail) {
    log(
      `[ship]   「${name}」这一格的正文取不到 ⇒ 分不出它是 fail-closed 收工还是执行器崩溃（不是「判据跑挂了」）。`,
    );
    return;
  }
  const kind = gaReadoutExitKind({ text: detail.text });
  if (kind === "unknown") {
    log(
      `[ship]   「${name}」这一格的正文是空的 ⇒ 分不出它是 fail-closed 收工还是执行器崩溃（不是「判据跑挂了」）。`,
    );
    return;
  }
  const others = outcome.failed
    .filter((s) => s.id !== stage?.id)
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    .map((s) => String(s.name ?? s.id))
    .filter((other) => !other.includes(GA_READOUT_STAGE_NAME));
  for (const line of gaReadoutExitLines({ kind, otherFailed: others })) {
    log(line.replace("[build-readout]", "[ship]"));
  }
}

/**
 * 「红在 `GitHub 镜像同步` 那一格」时，把脚本三态退码里的**没结论（exit 2）**与
 * **事实红（exit 1）**分开念，并给回读超时的可重试出口。
 *
 * 平台只看非零退出码，两个三态都会把格记成 error；`--diagnose` 不额外下判断，只读
 * 那一格自己写过的结论行（`mirrorReadbackKind`），红格与退码一个字都不改。
 *
 * @param {{detail: {text: string} | null, stage: any}} got 那一格的详情（`null` = 没取到）
 * @param {{log: (line: string) => void}} io
 * @returns {void}
 */
export function mirrorReadbackExitReadout({ detail, stage }, { log }) {
  const name = String(stage?.name ?? stage?.id ?? "");
  if (!name.includes(MIRROR_STAGE_NAME)) {
    return;
  }
  if (!detail) {
    log(
      `[ship]   「${name}」这一格的正文取不到 ⇒ 分不出它是回读没通（没结论）还是判据红（不猜）。`,
    );
    return;
  }
  const kind = mirrorReadbackKind({ text: detail.text });
  if (kind === "unknown") {
    log(
      `[ship]   「${name}」这一格的正文里没有可辨认的结论行 ⇒ 分不出它是回读没通还是判据红（不猜）。`,
    );
    return;
  }
  for (const line of mirrorReadbackLines({ kind })) {
    log(line.replace("[build-readout]", "[ship]"));
  }
}

/**
 * `--diagnose --dry-run` 打印的计划 —— 与真跑同一份 argv 的形状。
 *
 * @param {string} slug 仓库路径
 * @param {string | null} sn 构建号（未给时按 HEAD 归属）
 * @returns {string[]}
 */
export function diagnosePlan(slug, sn) {
  const target = sn ?? "<sn>";
  return [
    `cnb build get-build-logs --repo ${slug} --page <p> --page-size 20 -v（未点名构建号时，按 HEAD 的 sha 在 pull_request 构建里归属；逐页扫到命中或到顶，ISSUE #2950）`,
    `cnb build get-build-status --repo ${slug} --sn ${target} -v`,
    `cnb build get-build-stage --repo ${slug} --sn ${target} --pipelineId <pipelineId> --stageId <stageId> -v（只对红格逐格取）`,
  ];
}

/**
 * 跑一次诊断。只读、幂等，结论按三态码返回。
 *
 * 退出码与 `ci-build-readout.mjs` 同一口径：绿 0、有格子真红 1、
 * 被取消 / 还在跑 / 取不到读数 2（**2 不是通过**）。
 *
 * @param {object} ctx
 * @param {(cmd: string, args: string[]) => import("./ship-exec.mjs").ExecResult} ctx.run 执行者
 * @param {(line: string) => void} ctx.log 输出通道
 * @param {string | null} ctx.slug 仓库路径
 * @param {boolean} ctx.cnbOk cnb 在不在
 * @param {string | null} [ctx.remote] 远端名（并行会话自查用；取不到就不发 ls-remote）
 * @param {string | null} [ctx.sn] 人点名的构建号
 * @param {string} [ctx.headSha] 当前 HEAD 的 sha（未点名构建号时用来归属）
 * @param {boolean} [ctx.dryRun] 只打印计划
 * @param {string} [ctx.root] 仓库根（「上一眼」的基数落在 `.git/` 下，按构建号分文件）
 * @param {number} [ctx.nowMs] 此刻（测试注入用；不参与任何判定）
 * @param {(cwd?: string) => string | null} [ctx.resolveGit] git 目录解析器（测试注入用）
 * @returns {number} `CODE` 之一
 */
export function runDiagnose({
  run,
  log,
  slug,
  cnbOk,
  remote = null,
  sn = null,
  headSha = "",
  dryRun = false,
  root = process.cwd(),
  nowMs = Date.now(),
  resolveGit = undefined,
}) {
  if (!slug) {
    log("[ship] --diagnose 取不到仓库路径 ⇒ 没有结论（不猜一个仓库名去读别人的构建）。");
    return CODE.NOT_RUN;
  }
  if (dryRun) {
    for (const line of diagnosePlan(slug, sn)) {
      log(`[ship] --dry-run 计划：${line}`);
    }
    log("[ship] --dry-run：只打印计划，一条都没执行。");
    return CODE.GREEN;
  }
  if (!cnbOk) {
    log("[ship] --diagnose 没有执行者（cnb 不在）⇒ 没有结论，不猜这一跑绿没绿。");
    return CODE.NOT_RUN;
  }
  const branch = run("git", ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
  /* 「要读哪一跑」与 `--stage-log` 共用一份归属算法（`resolveBuildSn`）—— 两个入口
   * 各写一遍的漂移形态是「同一个 sha 落到不同的跑」，那两条读数就成了互相矛盾的证据。 */
  const target = resolveBuildSn({
    run,
    log,
    slug,
    sn,
    headSha,
    command: "pnpm ship --diagnose",
  });
  if (!target) {
    /* ISSUE #3083：「归不到 build」有两种真相 —— 当前分支的开放 PR 与 base 冲突
     * （平台**永不**派生，出口是解冲突）与 sha 归属不上 / 平台延迟（出口是等或
     * 核 sha）。两者在读数上长得一样，不问一眼就落 2 会把前一种人留在「再等等」
     * 上。问不到（不在分支上 / 清单或回读没跑起来 / 缺键）⇒ 照实念「未知」，不猜。 */
    const scan = branch
      ? scanPullPages(
          { run, slug },
          { state: "open", visit: (json) => findPullForBranch(json, branch) },
        )
      : { hit: null, ran: false, scanned: 0 };
    const pr = scan.hit
      ? cnbJson(run, ["pulls", "get-pull", "--repo", slug, "--number", String(scan.hit), "-v"])
      : null;
    const pv = pr ? readPullVerdict(pr.json) : null;
    const cls = classifyPrMergeable(pv);
    if (cls === "conflict" && scan.hit) {
      log(
        `[ship] 当前分支的开放 PR #${scan.hit} 与 base 冲突 ⇒ 平台不会为它派生 build：` +
          `「归不到 build」的真因是冲突，不是「还在排队」（${codeTag(CODE.CONFLICT)}）。`,
      );
      for (const line of conflictAdviceLines({ number: scan.hit, baseRef: null })) {
        log(line);
      }
      return CODE.CONFLICT;
    }
    if (cls === "mergeable" && scan.hit) {
      log(
        `[ship] 当前分支的开放 PR #${scan.hit} 可合并（不是冲突）⇒ 归不到 build 是另一回事：` +
          `sha 没推上去，或平台还没开跑（${codeTag(CODE.CI_PENDING)}）。`,
      );
      return CODE.CI_PENDING;
    }
    /** 分型不了的原因，逐字念事实（不猜）。 */
    let why = "当前不在任何分支上";
    if (branch) {
      why = scan.hit ? "PR 可合并状态缺键 / 回读没跑起来" : "当前分支没有开放 PR，或开放清单取不到";
    }
    log(
      `[ship] 「归不到 build」的可合并性分型取不到读数（${why}）⇒ 只能报未知，不猜` +
        `（${codeTag(CODE.READOUT_MISSING)}）。`,
    );
    return CODE.READOUT_MISSING;
  }
  const rawStatus = fetchBuildStatus(run, slug, target);
  if (!rawStatus) {
    log(`[ship] 构建 ${target} 取不到状态 ⇒ 没有结论（不念绿也不念红）。`);
    return CODE.NOT_RUN;
  }
  /* 「被取消」与「真失败」的唯一分界线是平台那句**原话**，而它只在 `get-build-stage -v`
   * 的 `data.error` 里（`get-build-status` 的 `stages[]` 没有这一栏）⇒ 分类之前先把原话
   * 问回来（ISSUE #2406）。这一跳是只读的，取不到就照旧按状态判、只是念不出原话。 */
  const statusJson = enrichStageErrors(run, slug, target, rawStatus);
  const outcome = classifyBuildOutcome(statusJson);
  /** 被取消时平台给的原因原话（真红那一路由 `describeFailedStages` 逐格取）。 */
  let reason = outcome.reasons.find((r) => r.reason)?.reason ?? null;
  if (!reason && outcome.state === "cancelled") {
    const first = outcome.cancelled[0];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
    const pipeline = first ? pipelineForStage(outcome, first.id) : null;
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
    if (first && pipeline) {
      reason = fetchStageReason(run, slug, target, pipeline.id, first.id);
    }
  }
  for (const line of formatOutcome(outcome, {
    sn: target,
    slug,
    reason,
    /** 把原值 JSON 一起交给它：「还在跑」那一支要念格子进度，且必须与轮询那行同一份计算。 */
    json: statusJson,
    prefix: "[ship]",
  })) {
    log(line);
  }
  /* 「这一跑的绿是谁给的」要念出来（ISSUE #3620）：门禁本体在 GA 的那一跑，
   * CNB 侧只有「GA 回调结论回读」一格 —— 整跑判决要说明绿来自 GA 回读；
   * 而回读还没拿到终态时更要明说「现在不是结论」，别让构建级的 success 冒充门禁绿。 */
  const ga = gaReadoutStage(statusJson);
  if (ga) {
    if (outcome.state === "green") {
      const dur = ga.durationMs ? formatDurationMs(ga.durationMs) : "";
      log(
        `[ship]   本次绿来自 GA 回读（「${ga.name}」成功${dur ? `，等了 ${dur}` : ""}）：门禁本体在 GA，CNB 侧只是回读；要看 GA 侧逐格读数：pnpm ship --gh-logs ${String(target)}`,
      );
    } else if (outcome.state === "running") {
      log(
        `[ship]   GA 回读未取到终态（「${ga.name}」${ga.status || "还在跑"}）⇒ 现在的 success 只是 CNB 侧回读格的壳，门禁结论以 GA 回读为准，别当绿用。`,
      );
    }
  }
  if (outcome.state === "running") {
    /* 单发读数没有「上一眼」可比 ⇒ 自己留一份基数（`.git/` 下，按构建号分文件，不入库）。
       三件同时成立才念「疑似派发未出勤」：签名不变 + 到 `DIAGNOSE_STALL_MINUTES` + 没一格在飞。 */
    const progress = progressReadout(statusJson, target);
    const previous = readDiagnoseState(root, target, resolveGit);
    const elapsedMinutes = previous ? Math.max(0, Math.floor((nowMs - previous.atMs) / 60_000)) : 0;
    const stored = writeDiagnoseState(root, target, progress.signature, nowMs, resolveGit);
    for (const line of stallReadout({
      signature: progress.signature,
      flying: { count: progress.flyingCount, names: progress.flyingNames },
      elapsedMinutes,
      previous,
      stored,
      prefix: "[ship]",
    })) {
      log(line);
    }
    /* 「有格在飞」那一支可能是**停摆**而不是长跑（ISSUE #2901）：平台把 `endTime` 写成等于
     * `startTime`、`duration` 却不为 0，而那一格永远不会回来 —— 平台的兜底是 8640s 超时。
     * 这一句只把那一形念出来，不改上面的判断、也不改退码。 */
    for (const line of stalledStageReadout({
      signature: progress.signature,
      sn: target,
      stalled: stalledStages(statusJson),
      minutes: DIAGNOSE_STALL_MINUTES,
      slug,
    })) {
      log(line);
    }
  }
  if (outcome.state === "failed") {
    describeFailedStages(run, {
      slug,
      sn: target,
      outcome,
      log,
      /* 红在回读格时把「这是判据收工还是执行器崩了」分开念（ISSUE #6515）：两种红的
       * 下一动作是反的，而平台读数一模一样。只念、不改判 —— 红仍是红、退码仍看 `state`。 */
      onDetail: (got) => {
        gaReadoutExitReadout(got, { log, outcome });
        mirrorReadbackExitReadout(got, { log });
      },
      prefix: "[ship]",
    });
    /* 修 CI 红的第一步先做一次并行会话只读自查：远端同一 ref 若已被另一会话
     * 推过，可能同一处红已经被修掉 —— 先 fetch 看一眼，别直接重写一份等价补丁。 */
    logParallelSessionAdvice({
      run,
      log,
      remote: remote ?? currentBranchAndRemote(run).remote,
      branch,
    });
    log(
      "[ship] 归因不在这一格（「红是我的还是主干的」）：node scripts/gates/base-check.mjs <拦住你的那条门禁>",
    );
    return CODE.RED;
  }
  return outcome.state === "green" ? CODE.GREEN : CODE.NOT_RUN;
}
