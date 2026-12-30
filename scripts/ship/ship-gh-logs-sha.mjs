#!/usr/bin/env node
/* sequential-await: 逐个 job 串行取日志：并行会打乱屏幕顺序，也更容易撞限流 */
/**
 * `ship-gh-logs-sha.mjs` —— `--gh-logs sha:<sha>` 形态：按**提交**找那一跑的 GA 失败日志
 * （ISSUE #5890）。
 *
 * ## 为什么这一形态必须存在
 *
 * 同一张 PR 上会累积多条 relay 评论（每次判红 / 每次按需搬运各留一条），每条标记的是
 * **它自己那一笔提交**。只按 PR 号读时，手上没有「这一笔」的概念 —— HEAD 换了而 GA
 * 还没搬完，读到的仍是上一笔的日志，于是「当前 HEAD 红了、日志却对不上」变成一句
 * 无法归因的读数（#5890 现场：四个 build 连续 GA 回调 error，`--gh-logs pr:5868`
 * 反复返回 `bdae1455` 那条旧 run）。按 sha 读就没有这个歧义：要么有这一笔的日志，
 * 要么**明说没有**。
 *
 * ## 取数顺序（两条都不发明判定）
 *
 *   1. CNB 站内：`resolveRelayLogs` 按 sha 挑 marker，命中就交给调用方既有的
 *      `renderRelayLogs` 呈现（零出站 github.com）；
 *   2. 缺席：`workflow_runs` 列表里按 `head_sha` 逐字比出这一笔的 run，再走既有 job
 *      日志链路。这里**不**复用 `selectRunForPr` —— 那个按标题里的 PR 号认、判红优先，
 *      问的是「这张 PR 最近红的哪一跑」，与「这一笔提交跑的哪一跑」是两个问题。
 *
 * 两步都没命中时**如实说没有**：用户点名了一笔提交，报「没有」才是答案，退回「随便找
 * 一条最新的」正是本单要消掉的那个行为。
 *
 * ## 边界
 *
 *   · **只加读数、不改三态**：这一层永远回 `CODE.GREEN`，与 `--gh-logs` 同一口径；
 *   · **不写平台**：一次都不发写命令；
 *   · **不落第二份呈现**：窗口 / 注解 / 归因 / 落盘全走调用方给的那几个函数
 *     （`renderRelayLogs` / `renderFailureWindow` / `writeGhLogsFile` …），本模块不抄。
 */
import path from "node:path";

import { requestJson, requestText } from "../ci/ci-github-verdict-request.mjs";
import {
  extractFailureWindow,
  jobLogUrl,
  redactSecrets,
  runJobsUrl,
  JOB_LOG_FILE_MAX_BYTES,
  truncateJobLog,
} from "../ci/ci-github-verdict-logs.mjs";
import { RED_RUN_CONCLUSIONS, workflowRunsUrl } from "../ci/ci-github-verdict-read.mjs";
import { resolveRelayLogs } from "./ship-ga-logs-cnb.mjs";
import { CODE } from "./ship-core.mjs";

/**
 * 回话里的一条是不是对象（口径与 `ship-gh-logs.mjs` 那两份小工具一致）。
 *
 * @param {unknown} value 任意值
 * @returns {value is Record<string, unknown>} 是不是对象
 */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * `workflow_runs` 那一列（不是数组时给空表 —— 与 `ship-gh-logs.mjs` 的 `asList` 同口径：
 * 「取到了但是空的」与「取不到」在这一层已经由 `res.ok` 分开，不在这里再分一次）。
 *
 * @param {unknown} value 任意值
 * @returns {unknown[]} 列表（非数组给空表）
 */
function asList(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * 这一跳没答上来时的那一行缺因（话术与 `ship-gh-logs.mjs` 的 `noteReadFailure` 一致；
 * 本模块拆出去之后不该回主模块拿一个未导出的函数，那句话这里留一份）。
 *
 * @param {(line: string) => void} log 打印口
 * @param {string} what 读的是什么
 * @param {{ok: boolean, reason?: string, status?: number}} res 请求回话
 * @returns {void}
 */
function noteReadFailure(log, what, res) {
  const why = res.reason ?? `HTTP ${String(res.status ?? "?")}`;
  log(`[ship] ${what}读不到 ⇒ 跳过（缺的只是日志）：${why}`);
}

/**
 * relay marker 里的 `scope` 是不是「按需全量」那一档（ISSUE #3667）。
 *
 * 旧评论（#3437 时代）没有这个键 ⇒ 按 `failed` 读，逐字兼容；只有字面 `all` 才算
 * 全量 —— 「多搬了几条但仍是判红档」不许被念成「判绿日志」。
 *
 * 这一条是**判定**，两条取数路径（`pr:` / `sha:`）与按需发起方都读它，
 * 所以它只写一份、从主模块转出去。
 *
 * @param {{scope?: unknown} | null | undefined} meta marker 身份读数
 * @returns {"all" | "failed"} 归一后的档位
 */
export function relayScopeOf(meta) {
  return meta?.scope === "all" ? "all" : "failed";
}

/**
 * 把 CNB 侧那份「已拼好的失败 job 正文」渲染成台面读数（#3437 / #3667）。
 *
 * `sha:` 形态（`ship-gh-logs-sha.mjs`）复用同一份呈现：两条取数路径产出的正文形状
 * 相同，窗口 / 注解 / 归因 / 落盘都该是同一套，不按入口各写一遍。
 *
 * @param {string} text 还原后的日志正文
 * @param {{run:string,sha:string,pr:string,jobs:number,bytes:number,assetPath:string,scope?:string}} meta marker 身份读数（scope 缺省 failed，兼容 #3437 旧评论）
 * @param {{log: (l: string) => void, windowMaxBytes?: number, dir?: string, brief?: boolean}} io 注入面
 * @param {Record<string, any>} helpers 主模块回传的呈现件（窗口 / 归因 / 落盘）—— 两条取数
 *   路径产出的正文形状相同，呈现就该是同一套，不按入口各写一遍
 * @returns {void}
 */
export function renderRelayLogs(text, meta, io, helpers) {
  const { log } = io;
  const {
    classifyFailureName,
    classifyFailureOrigin,
    renderFailureWindow,
    shipFailureWindow,
    writeGhLogsFile,
    SHIP_WINDOW_MAX_BYTES,
  } = helpers;
  const shortSha = meta.sha ? meta.sha.slice(0, 8) : "n/a";
  /* `--brief`：只吐失败点，不打印窗口、不落全量盘（要详情再走不带 --brief 的同一条命令）。 */
  if (io.brief === true) {
    helpers["renderBriefJob"](log, text, `run ${meta.run} · sha ${shortSha}`);
    log(`[ship] 完整日志：\`pnpm ship --gh-logs pr:${meta.pr}\`（不带 --brief）`);
    return;
  }
  /* ISSUE #3667：`all` 是判绿按需全量档，正文里没有 `##[error]` 是**正常形态**
   * （绿跑本就没有失败注解），不许把「没有注解」念成「失败 job 缺了日志」。
   * 档位判定只有一份：`relayScopeOf`。 */
  const scope = relayScopeOf(meta);
  const heading =
    scope === "all"
      ? `[ship] CNB 侧 GA 日志·全量：run ${meta.run} · sha ${shortSha} · ${String(meta.jobs)} 个 job（含判绿） · 站内读取，未出站 github.com`
      : `[ship] CNB 侧 GA 判红日志（ISSUE #3437）：run ${meta.run} · sha ${shortSha} · ${String(meta.jobs)} 个失败 job · 站内读取，未出站 github.com`;
  log(heading);
  const sections = String(text).split(/^== run /mu);
  /** @type {Array<{name:string, kind:"content"|"environment"|"unknown"}>} */
  const failureReadings = [];
  /** @type {string[]} */
  const archive = [
    scope === "all"
      ? "# ship GA 日志回读·全量（CNB 侧 relay 正文，已脱敏）"
      : "# ship GA 失败日志回读（CNB 侧 relay 正文，已脱敏）",
    `# run ${meta.run} / sha ${meta.sha} / pr ${meta.pr} / jobs ${String(meta.jobs)} / scope ${scope}`,
  ];
  for (const sec of sections) {
    if (!sec.trim()) {
      continue;
    }
    const head = /^(?<id>[^\s]+)\s*\/\s*job「(?<name>[^」]*)」(?:（(?<conclusion>[^）]+)）)?/u.exec(
      sec,
    );
    const label = head?.groups?.["name"] ?? "job";
    const conclusion = head?.groups?.["conclusion"] ?? "";
    const clean = sec.replace(/^[^\n]*\n/u, "");
    const raw = extractFailureWindow(clean);
    if (raw.errors.length > 0) {
      log(`[ship] ✗ job「${label}」失败注解（共 ${String(raw.errors.length)} 条）：`);
      for (const line of raw.errors) {
        log(`[ship]     ${line}`);
      }
    } else {
      log(
        scope === "all"
          ? `[ship] ✓ job「${label}」：无 ##[error] 行（判绿 job 的正常形态，正文照常落盘）`
          : `[ship] ✗ job「${label}」：没有 ##[error] 行（日志里没有注解）`,
      );
    }
    const win = shipFailureWindow(raw.lines, io.windowMaxBytes ?? SHIP_WINDOW_MAX_BYTES);
    for (const line of renderFailureWindow(`job「${label}」`, win)) {
      log(line);
    }
    /* scope=all 是全量正文（含判绿 job）：只有真实结论判红的 job 才能喂给
     * classifyFailureOrigin，否则绿跑的 heavy-gates/test-gates 会被念成「内容判据」。 */
    if (scope !== "all" || RED_RUN_CONCLUSIONS.has(conclusion)) {
      failureReadings.push({ kind: classifyFailureName(label), name: label });
    }
    archive.push("", `== ${sec.split("\n")[0]}`, clean);
  }
  const absPath = writeGhLogsFile(archive.join("\n"), meta.run, io.dir ?? helpers["GH_LOGS_DIR"]);
  log(`[ship] 全量日志已落盘：${absPath}（CNB 侧 relay 正文）`);
  log(`[ship] 清理提示：删掉 ${path.dirname(absPath)} 即可（系统临时目录，不进仓库）`);
  if (scope === "all" && failureReadings.length === 0) {
    log("[ship] 结论：这一跑判绿、没有失败 job");
  } else {
    log(`[ship] 结论：${classifyFailureOrigin(failureReadings)}`);
  }
}

/**
 * `sha:<sha>` 形态：按**提交**找那一跑的 GA 失败日志（ISSUE #5890）。
 *
 * ## 为什么这一形态必须存在
 *
 * 同一张 PR 上会累积多条 relay 评论（每次判红 / 每次按需搬运各留一条），每条标记的是
 * **它自己那一笔提交**。只按 PR 号读时，手上没有「这一笔」的概念 —— HEAD 换了而 GA
 * 还没搬完，读到的仍是上一笔的日志，于是「当前 HEAD 红了、日志却对不上」变成一句
 * 无法归因的读数。按 sha 读就没有这个歧义：要么有这一笔的日志，要么**明说没有**。
 *
 * ## 取数顺序（两条都不发明判定）
 *
 *   1. CNB 站内：`resolveRelayLogs` 按 sha 挑 marker，命中就呈现（零出站）；
 *   2. 缺席：`workflow_runs` 列表里按 `head_sha` 找这一笔的 run，再走既有 job 日志链路。
 *      这里**不**复用 `selectRunForPr` —— 那个按标题里的 PR 号认、判红优先，问的
 *      是「这张 PR 最近红的哪一跑」，与「这一笔提交跑的哪一跑」是两个问题。
 *
 * 两步都没命中时**如实说没有**：`sha:` 形态下用户点名了一笔提交，报「没有」才是答案，
 * 退回「随便找一条最新的」正是本单要消掉的那个行为。
 *
 * @param {{ghRepo: string | null, log: (line: string) => void, sha: string, io: Record<string, any>, helpers: Record<string, any>}} ctx
 * @returns {Promise<number>} 退码（与 `pr:` 形态同一条纪律：只加读数、不改三态）
 */
export async function runShaLogs(ctx) {
  const { ghRepo, helpers, io, log, sha } = ctx;
  /* 解构名加 `helper` 前缀：本模块自己也有一个 `renderRelayLogs`（同名的实现体在这里）。 */
  const { renderRelayLogs: helperRenderRelayLogs, resolveGhToken, shortRelaySha } = helpers;
  const short = sha.slice(0, 8);
  /* ── 1. CNB 站内 ──────────────────────────────────────────────── */
  if (io["cnbIo"]) {
    try {
      const relay = resolveRelayLogs({
        number: 0,
        run: io["cnbIo"].run,
        sha,
        slug: io["cnbIo"].slug,
      });
      if (relay.failed === "none" && relay.text !== null && relay.meta) {
        const head = relay.meta.headSha ? ` · head_sha=${shortRelaySha(relay.meta.headSha)}` : "";
        log(
          `[ship] CNB 侧 relay 身份：run ${relay.meta.run} · marker sha=${shortRelaySha(relay.meta.sha)}${head} · 与目标 sha ${short} 一致`,
        );
        helperRenderRelayLogs(
          relay.text,
          relay.meta,
          { dir: io["dir"], log, windowMaxBytes: io["windowMaxBytes"] },
          helpers,
        );
        return CODE.GREEN;
      }
      if (relay.failed !== "no-marker") {
        /* ISSUE #6439：`attachment` / `payload` 两种读失败要各自念一句「为什么」——
         * 只念「没有这一笔」会把「附件读不回」冒充成「没搬过」。 */
        const why = relay.failed === "sha-mismatch" ? "" : `（${relay.why ?? "原因未知"}）`;
        log(
          `[ship] CNB 侧有 ${String(relay.shas.length)} 笔 relay 但没有 ${short} 这一笔${why}` +
            `（列表里的是 ${relay.shas.map((x) => shortRelaySha(x)).join(" · ") || "（空）"}）⇒ 改走 GA 按 sha 直取`,
        );
      }
    } catch (error) {
      log(`[ship] CNB 侧读回异常 ⇒ 改走 GA 按 sha 直取（不改三态）：${String(error)}`);
    }
  }
  /* ── 2. GA 按 head_sha 找 run ─────────────────────────────────── */
  const token = resolveGhToken(io["env"] ?? {});
  if (token === "") {
    log("[ship] 未设置令牌 ⇒ 跳过 GH 日志回读（GITHUB_MIRROR_TOKEN / GITHUB_TOKEN）");
    return CODE.GREEN;
  }
  if (!ghRepo) {
    log("[ship] GH 日志回读：取不到仓库 slug ⇒ 跳过（缺的只是日志）");
    return CODE.GREEN;
  }
  if (io["dryRun"]) {
    log(`[ship] --dry-run：将按 head_sha=${short} 回读 GH run，一条网络都不发。`);
    return CODE.GREEN;
  }
  const fetchImpl = io["fetchImpl"] ?? globalThis.fetch;
  const sleep = io["sleep"] ?? (() => Promise.resolve());
  /** @type {(ms: number) => Promise<void>} */
  const reqSleep = async (ms) => {
    await sleep(ms);
  };
  const reqIo = { fetchImpl, log, sleep: reqSleep, token };
  try {
    const res = await requestJson(reqIo, workflowRunsUrl(ghRepo), "runs 列表");
    if (!res.ok) {
      noteReadFailure(log, "runs 列表", res);
      noteNoShaRun(log, short);
      return CODE.GREEN;
    }
    /** @type {any[]} */
    const runs = asList(isRecord(res.body) ? res.body["workflow_runs"] : null);
    /* 平台侧 `head_sha` 过滤是「建议」不是保证（测试 / 分页边界都可能多给），
     * 所以本地再按 head_sha 逐字比一次，不把过滤条件当结论。 */
    const mine = runs.filter(
      (run) => isRecord(run) && String(run["head_sha"] ?? "").toLowerCase() === sha,
    );
    if (mine.length === 0) {
      noteNoShaRun(log, short);
      return CODE.GREEN;
    }
    /** @param {unknown} v 一条 run @returns {number} 排序用的 id */
    const idOf = (v) => (isRecord(v) ? Number(v["id"] ?? 0) : 0);
    const run = mine.sort((a, b) => idOf(b) - idOf(a))[0] ?? null;
    const runStatus = isRecord(run) ? String(run["status"] ?? "") : "";
    const runConclusion = isRecord(run) ? String(run["conclusion"] ?? "") : "";
    log(
      `[ship] GH 按 sha 命中 run #${String(isRecord(run) ? (run["id"] ?? "?") : "?")}（head_sha=${short}，共 ${String(mine.length)} 条）`,
    );
    if (runStatus !== "" && runStatus !== "completed") {
      log(
        `[ship] 该 run 仍在跑（status=${runStatus}${runConclusion ? ` conclusion=${runConclusion}` : ""}）⇒ 日志可能不完整/尚未产出；可稍后再跑同一条命令。`,
      );
    }
    return await readRunJobLogs({ ghRepo, helpers, io, log, reqIo, run, token });
  } catch (error) {
    log(`[ship] 按 sha 回读出现异常（不改三态）：${redactSecrets(String(error), token)}`);
    return CODE.GREEN;
  }
}

/**
 * 「这一笔提交没有 GA run / 没有日志」的**正面读数**（ISSUE #5890）。
 *
 * 与「取不到」分开念：这里是**读到了，确实没有**。旧的 `pr:` 形态在这一格退回「最新
 * 一条 run」，于是一笔刚推上去、GA 还没起的提交会被报成「有日志（其实是上一笔的）」。
 *
 * @param {(line: string) => void} log 打印口
 * @param {string} short 短 sha
 * @returns {void}
 */
function noteNoShaRun(log, short) {
  log(
    `[ship] GA 侧没有 ${short} 这一笔的 workflow run ⇒ **当前提交无可用 GA 日志**（不是「日志取不到」）。`,
  );
  log("[ship] 下一动作：确认这一笔已推到镜像仓（GA 由 dispatch 触发），或等 GA 起跑后再回读。");
}

/**
 * 渲染一条已选中的 run 的失败 job 日志（`sha:` / `run:` 共用同一份取数与呈现）。
 *
 * @param {{ghRepo:string, io:Record<string, any>, log:(l:string)=>void, reqIo:any, run:any, token:string, helpers:Record<string, any>}} ctx 上下文
 * @returns {Promise<number>} 退码（永远 GREEN —— 这一格只加读数）
 */
async function readRunJobLogs(ctx) {
  const { ghRepo, helpers, io, log } = ctx;
  const { reqIo, run, token } = ctx;
  const {
    renderFailureWindow,
    shipFailureWindow,
    writeGhLogsFile,
    classifyFailureName,
    classifyFailureOrigin,
    noteReadFailure: helperNoteReadFailure,
    ghRunHtmlUrl,
    SHIP_WINDOW_MAX_BYTES,
    GH_LOGS_DIR,
  } = helpers;
  const runId = String(run.id ?? "?");
  const conclusion = String(run.conclusion ?? run.status ?? "?");
  const title = String(run.display_title ?? "");
  const url = String(run.html_url ?? ghRunHtmlUrl(ghRepo, runId));
  log(
    `[ship] GH run #${runId}（conclusion=${conclusion}）${title === "" ? "" : `「${title}」`}：${url}`,
  );
  if (!RED_RUN_CONCLUSIONS.has(conclusion)) {
    log(`[ship] 该 run 不是红的 ⇒ 没有失败 job 要回读（conclusion=${conclusion}）。`);
    return CODE.GREEN;
  }
  if (run.id === undefined || run.id === null) {
    log("[ship] run 回话里没有 id ⇒ 跳过 job 日志（只回读 conclusion）");
    return CODE.GREEN;
  }
  const jobsRes = await requestJson(reqIo, runJobsUrl(ghRepo, runId), "job 列表");
  if (!jobsRes.ok) {
    helperNoteReadFailure(log, "job 列表", jobsRes);
    return CODE.GREEN;
  }
  const jobs = asList(isRecord(jobsRes.body) ? jobsRes.body["jobs"] : null);
  if (jobs.length === 0) {
    log("[ship] job 列表读到了但为空（0 个 job）—— 与「取不到」不是同一形");
    return CODE.GREEN;
  }
  const failed = jobs.filter(
    (job) =>
      isRecord(job) &&
      RED_RUN_CONCLUSIONS.has(String(job["conclusion"])) &&
      job["conclusion"] !== "skipped",
  );
  if (failed.length === 0) {
    log(
      `[ship] 这条 run 的 ${String(jobs.length)} 个 job 里没有失败项（日志无对象）—— conclusion=${conclusion}`,
    );
    return CODE.GREEN;
  }
  const archive = [
    "# ship GH 失败日志回读（全量正文，已脱敏）",
    `# run ${runId} / conclusion=${conclusion} / ${url}`,
  ];
  let archiveFiles = 0;
  /** @type {Array<{name: string, kind: "content" | "environment" | "unknown"}>} */
  const failureReadings = [];
  for (const job of failed) {
    if (!isRecord(job)) {
      continue;
    }
    const jobName = String(job["name"] ?? "(未命名 job)");
    log(`[ship] ✗ job「${jobName}」（${String(job["conclusion"])}）`);
    failureReadings.push({ kind: classifyFailureName(jobName), name: jobName });
    if (job["id"] === undefined || job["id"] === null) {
      log(`[ship]   job「${jobName}」没有 id ⇒ 跳过日志（只回读 conclusion）`);
      continue;
    }
    const logRes = await requestText(
      reqIo,
      jobLogUrl(ghRepo, String(job["id"])),
      `job「${jobName}」日志`,
    );
    if (!logRes.ok) {
      helperNoteReadFailure(log, `job「${jobName}」日志`, logRes);
      continue;
    }
    if (logRes.text.trim() === "") {
      log(`[ship]   job「${jobName}」日志取到了但为空（0 行）—— 与「取不到」不是同一形`);
      continue;
    }
    const clean = redactSecrets(logRes.text, token);
    if (io["brief"] === true) {
      helpers["renderBriefJob"](log, clean, `job「${jobName}」`);
      continue;
    }
    const raw = extractFailureWindow(clean);
    if (raw.errors.length === 0) {
      log("[ship]   失败注解：没有 ##[error] 行（日志里没有注解）");
    } else {
      log(`[ship]   失败注解（共 ${String(raw.errors.length)} 条）：`);
      for (const line of raw.errors) {
        log(`[ship]     ${line}`);
      }
    }
    const win = shipFailureWindow(raw.lines, io["windowMaxBytes"] ?? SHIP_WINDOW_MAX_BYTES);
    for (const line of renderFailureWindow(`job「${jobName}」`, win)) {
      log(line);
    }
    const cut = truncateJobLog(clean, JOB_LOG_FILE_MAX_BYTES);
    archiveFiles += 1;
    archive.push(
      "",
      `== run ${runId} / job「${jobName}」（${String(job["conclusion"])}）==`,
      cut.text,
    );
  }
  if (io["brief"] === true) {
    log(`[ship] 完整日志：\`pnpm ship --gh-logs run:${runId}\`（或 pr 号）`);
    return CODE.GREEN;
  }
  if (archiveFiles === 0) {
    log("[ship] 没有取到任何 job 日志正文 —— 不落盘（缺的只是日志）");
  } else {
    const absPath = writeGhLogsFile(archive.join("\n"), runId, io["dir"] ?? GH_LOGS_DIR);
    log(`[ship] 全量日志已落盘：${absPath}（${String(archiveFiles)} 份 job）`);
  }
  log(`[ship] 结论：${classifyFailureOrigin(failureReadings)}`);
  return CODE.GREEN;
}
