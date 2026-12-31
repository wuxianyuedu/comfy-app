#!/usr/bin/env node
/**
 * `ci-ga-logs-comment.mjs` —— GA 日志 relay 的**评论/描述正文渲染与解析族**（ISSUE #6941 拆出）。
 *
 * 从 `ci-ga-logs-relay.mjs` 按职责搬出来：那份脚本贴着 oxlint `max-lines: 400` 硬闸，
 * 而「点名红在哪个 job」需要给 `renderVerdictReadout` 多传一份失败 job 名 —— 在原文件里
 * 塞不下。拆的是职责（渲染/解析 vs 取数/搬运/发请求），不是行数：这里全是**纯函数**
 * （给身份读数 → 出 marker / 评论正文 / 描述块 / 反解析），不碰网络、不碰三态退码。
 *
 * 依赖只指向外部模块（`ci-cnb-attachment` 的 assetLink、`ci-ga-verdict-callback` 的
 * 结论折叠），**不反向 import 主文件** ⇒ 无循环依赖（§12.7）。主文件 re-export 这里的
 * 符号，测试与 `ship-gh-logs` 等读取侧的 import 路径逐字不变。
 */
import { assetLink } from "./ci-cnb-attachment.mjs";
import { conclusionFromJobResults, verdictFromConclusion } from "./ci-ga-verdict-callback.mjs";
import { extractFailureDigest, renderCommentDigest } from "../ship/ship-ga-logs-digest.mjs";

/** 本地按 marker 认这条评论；版本号留着，将来换格式不会认错上一代。 */
export const RELAY_MARKER = "GA_LOG_RELAY_V1";

/** 附件扩展名：正文是「gzip → base64」的**纯文本**，平台按 `.b64` 收成 text/plain。 */
export const RELAY_FILE_SUFFIX = ".b64";

/** 搬运范围（ISSUE #3667）：缺省 `failed` = #3437 原样；`all` = 判绿也搬全部 job。 */
export const RELAY_SCOPE = Object.freeze({ ALL: "all", FAILED: "failed" });

/** PR 描述里那块「最新镜像」的闭合标记；与起始 marker 成对，读改写只认这一块。 */
export const RELAY_DESCRIPTION_END = "<!-- /GA_LOG_RELAY_V1 -->";

/**
 * 本跑**说不说得清自己属于哪一笔**（ISSUE #6124）。
 *
 * @param {string | undefined} sha marker 里那个身份读数
 * @returns {string} 归一后的 sha；认不出身份时**空串**（不编、不回落到 run id）
 */
export function relayIdentitySha(sha) {
  const s = String(sha ?? "").trim();
  return /^[0-9a-f]{7,40}$/u.test(s) ? s : "";
}

/**
 * 「本跑有没有身份」那一行读数（ISSUE #6124）。**只念、不改三态**。
 *
 * @param {{sha:string, runId:string, scope:string, headSha?:string|undefined}} c 身份读数
 * @returns {string} 一行读数（有身份时念短 sha，没有时明说「认不出」）
 */
export function relayIdentityReadout(c) {
  const sha = relayIdentitySha(c.sha);
  const headSha = relayIdentitySha(c.headSha);
  if (sha !== "") {
    const head = headSha === "" ? "" : ` · head_sha ${headSha.slice(0, 8)}`;
    return `[ga-logs-relay] 本跑身份：run ${c.runId} · merge_sha ${sha.slice(0, 8)}${head}（marker \`sha=\`=merge/预合并侧 sha，\`head_sha=\`=源分支头；两者来源不同）`;
  }
  return (
    "[ga-logs-relay] 本跑没有身份：marker 的 `sha=` 是空串 ⇒ 本地读者不会把这条 relay " +
    "认成「这一跑已落地」（ISSUE #6091 / #6124）。要核的是派发那一跳有没有把 `merge_sha` " +
    "送进 `workflow_dispatch` 的 inputs（自动档看 `client_payload.cnb_merge_sha`，" +
    "按需档看 `ci-ga-logs-on-demand.mjs` 的 `GA_LOG_MERGE_SHA`）；日志正文已照常搬入 CNB。"
  );
}

/** 身份读数那一行（marker），评论与镜像共用同一形状。
 * `headSha` 是**源分支头**（自动档 `client_payload.cnb_commit`，可缺席）：marker 的
 * `sha=` 恒绑预合并 sha（verdict 同源），而本地 `--gh-logs` 的认领口径是源分支头 ——
 * 两个 sha 都写上，本地按任一命中即可认领（缺席时整个字段不写，旧 marker 逐字不变）。
 * @param {{pr:string, runId:string, sha:string, headSha?:string|undefined, jobs:number, bytes:number, scope?:string|undefined}} c
 * @returns {string} 一行 HTML 注释 marker
 */
export function relayMarkerLine(c) {
  const scope = c.scope ?? RELAY_SCOPE.FAILED;
  const headSha = relayIdentitySha(c.headSha);
  const headToken = headSha === "" ? "" : ` head_sha=${headSha}`;
  return `<!-- ${RELAY_MARKER} run=${c.runId} sha=${relayIdentitySha(c.sha)}${headToken} pr=${c.pr} jobs=${String(c.jobs)} bytes=${String(c.bytes)} scope=${scope} -->`;
}

/**
 * 「送达 / 判决」并列读数（ISSUE #3452）+ 「红在哪些 job」点名（ISSUE #6941）。
 *
 * 回调那一跳是**信使**；commit-status 那条 `error` 是**GA 判决结论的镜像**。CNB 的
 * `GA 回调结论回读` 只回读总结论、认不出是哪个 job 红，读者只能回 GA 日志大海捞针 ——
 * 这里用 relay 已拉到的失败 job 名补一个指针，只进评论正文、不进 marker、不参与判定。
 *
 * 按需档（`opts.onDemand`，ISSUE 7220）整段换话术：它判的是点名提交自身的树
 * （非合并预览），且结论不写 commit-status —— 此时念「允许合并 / 拦截合并」就是把
 * 分支头树的结论冒充承重判决（PR 7205 现场：同一张 PR 自动档红、按需档绿交替）。
 *
 * @param {string} jobResults `GA_JOB_RESULTS`（逗号分隔的 `needs.*.result`）
 * @param {string[]} [names] 本次搬运动机里的失败 job 名（`collectFailedJobLogs` 现成带回）
 * @param {{onDemand?: boolean}} [opts] 按需档旗标（`GA_LOG_ON_DEMAND`，workflow_dispatch 为真）
 * @returns {string} 一段人读摘要（纯函数，缺席时如实念「前提缺席」，不猜）
 */
export function renderVerdictReadout(jobResults, names, opts = {}) {
  const conclusion = conclusionFromJobResults(jobResults);
  const jobLine = names && names.length > 0 ? `**红在哪些 job**：${names.join("、")}。` : "";
  if (conclusion === "") {
    return `判决读数：GA_JOB_RESULTS 缺席 ⇒ 本次结论读不出（不影响日志搬运与送达判定）。${jobLine}`;
  }
  const verdict = verdictFromConclusion(conclusion);
  if (opts.onDemand === true) {
    return [
      `**本轮读数**：GA 本次 conclusion=${conclusion} → GA_VERDICT=${verdict}。`,
      "**不承重**：按需档判的是点名提交自身的树（非合并预览），结论不写 commit-status、" +
        "不拦合 —— 本跑只搬日志，别把这里的绿红读成「这张 PR 能不能合」；" +
        "承重结论以自动档（`cnb-pr-sync` 镜像跑）写回的那条 status 为准。",
      ...(jobLine ? [jobLine] : []),
    ].join("\n");
  }
  const color =
    verdict === "success"
      ? "这条 status 是绿的 = GA 判绿、允许合并"
      : "这条 status 的 error 是 GA 判红、已生效拦截合并";
  return [
    `**判决**：GA 本次 conclusion=${conclusion} → GA_VERDICT=${verdict}；${color}。`,
    "**送达**：结论回调是「信使」，退出码只表「送没送到」，判绿判红都恒绿 —— 它和这条 status 的红绿**无关**。",
    "要查回调本身有没有送到，看 GA 收尾 job「把结论送回 CNB」那格的 `[ga-callback]` 读数；",
    "这条 commit-status 是**GA 判决结论的镜像**，不是回调腿的检查。承重退码一字未改（§13.5.33.1）。",
    ...(jobLine ? [jobLine] : []),
  ].join("\n");
}

/**
 * 一行结论读数：这一跑 GA 到底判了绿还是红（评论里必须看得出来）。
 *
 * 上一轮把「判决 / 送达」两段解释删掉时，`GA_JOB_RESULTS` 折出的结论也一起没了 ⇒
 * 判绿按需档（scope=all）与判红的评论标题只差「几个 job / 几个失败 job」，读者分不出
 * 这一跑成没成。这里只补**一行**（复用 `conclusionFromJobResults` /
 * `verdictFromConclusion`，不另抄结论词表），解释性长文仍不进评论。
 *
 * `opts.onDemand`（`GA_LOG_ON_DEMAND`）那一档判的是点名提交自身的树、结论不写
 * commit-status、不拦合 ⇒ 话术换成「本轮读数」并明说「不承重」，不冒充承重判决。
 *
 * @param {string} [jobResults] `GA_JOB_RESULTS`（逗号分隔的 `needs.*.result`）
 * @param {{onDemand?: boolean}} [opts] 按需档旗标
 * @returns {string} 一行结论读数（纯函数；缺席时如实念「读不出」）
 */
export function relayVerdictLine(jobResults = "", opts = {}) {
  const conclusion = conclusionFromJobResults(jobResults);
  if (conclusion === "") {
    return "**结论**：`GA_JOB_RESULTS` 缺席 ⇒ 本次结论读不出（看完整日志判断）";
  }
  const verdict = verdictFromConclusion(conclusion);
  const word = verdict === "success" ? "判绿" : verdict === "unknown" ? "未判定" : "判红";
  /* 按需档判的是点名提交自身的树、结论不写 status 也不拦合 ⇒ 换个标签并明说不承重，
   * 但「判绿 / 判红」那个词照留 —— 读者第一眼要的就是成没成。 */
  const tag = opts.onDemand === true ? "**本轮读数**" : "**结论**";
  const note = opts.onDemand === true ? " · 按需跑、结论不承重、不拦合" : "";
  return `${tag}：GA ${word}（conclusion=${conclusion}${note}）`;
}

/** 「摘要 0 条」那一行：判红但没抽到已知失败行时的读数（不许留空白）；判绿整块省略。 */
export const RELAY_EMPTY_DIGEST_LINE =
  "**红在哪**：0 条可识别的失败行（摘要与 `--brief` 同源；要原文看完整日志）";

/**
 * 这一跑判绿吗（判绿时省略「红在哪」整块）。
 *
 * 结论缺席（`GA_JOB_RESULTS` 没给）时按**非绿**处理：不能把「没结论」当成绿灯
 * 去隐藏红在哪，否则判红的 run 反而不显示失败点。判据复用 callback 那一族，不另抄词表。
 *
 * @param {string} [jobResults] `GA_JOB_RESULTS`（逗号分隔的 `needs.*.result`）
 * @returns {boolean}
 */
function relayIsGreen(jobResults = "") {
  const conclusion = conclusionFromJobResults(jobResults);
  return conclusion !== "" && verdictFromConclusion(conclusion) === "success";
}

/** 搬运正文里每段 job 的头：`== run <id> / job「<name>」（<conclusion>）==`。 */
const RELAY_JOB_HEADER = /^== run \d+ \/ job「(?<name>.+?)」（(?<conclusion>[^）]+)）==$/u;

/**
 * 从搬运日志正文里读出判红的 job 名（与「红在哪」摘要同源，都吃这份 `logText`）。
 *
 * 结论判定复用 `verdictFromConclusion`（`failure` 判红、`success` / `skipped` 非红），
 * 不另抄一份结论词表。`scope=all` 时正文含 success job，这里只点名真正判红的那几格。
 *
 * @param {string} [logText] 搬运的日志正文
 * @returns {string[]} 判红 job 名（去重、保序；缺席回空数组）
 */
export function relayFailedJobsInLog(logText = "") {
  /** @type {string[]} */
  const names = [];
  for (const line of logText.split(/\r?\n/u)) {
    const m = RELAY_JOB_HEADER.exec(line);
    const conclusion = m?.groups?.["conclusion"];
    const name = m?.groups?.["name"];
    if (
      conclusion !== undefined &&
      name !== undefined &&
      verdictFromConclusion(conclusion) === "failure" &&
      !names.includes(name)
    ) {
      names.push(name);
    }
  }
  return names;
}

/**
 * 点名真正判红的 job 那一行（只进判红评论，判绿不出现）。
 *
 * @param {string[]} [failedJobs] 本次搬运里判红的 job 名
 * @returns {string} 一行读数（缺席时回空串）
 */
function relayFailedJobsLine(failedJobs = []) {
  return failedJobs.length > 0 ? `**红在哪些 job**：${failedJobs.join("、")}。` : "";
}

/**
 * 判红评论里的「红在哪些 job + 红在哪」两段（合并成一段，判绿时整段不出现）。
 *
 * @param {string} redJobs 失败 job 点名那一行（缺席回空串）
 * @param {string} digest 失败点清单（缺席回空串）
 * @param {boolean} hasLog 本次是否搬了日志正文（没搬就不念「0 条」）
 * @returns {string[]} 可直接展开进正文数组的行
 */
function redSection(redJobs, digest, hasLog) {
  return [
    ...(redJobs ? ["", redJobs] : []),
    ...(digest ? ["", digest] : hasLog ? ["", RELAY_EMPTY_DIGEST_LINE] : []),
  ];
}

/**
 * PR 描述里那块「最新镜像」：marker 起 / 闭合标记止，中间是同源附件链与人读说明。
 *
 * @param {{pr:string, runId:string, sha:string, headSha?:string|undefined, fileName:string, assetPath:string, jobs:number, bytes:number, scope?:string|undefined, logText?:string|undefined, jobResults?:string|undefined, onDemand?:boolean|undefined}} c
 * @returns {string} 一块可整体替换的描述片段
 */
export function renderRelayDescriptionBlock(c) {
  const short = relayIdentitySha(c.sha).slice(0, 8) || "n/a";
  const headShort = relayIdentitySha(c.headSha).slice(0, 8);
  const shaLabel =
    headShort === "" ? `merge_sha ${short}` : `merge_sha ${short} · head_sha ${headShort}`;
  const scope = c.scope ?? RELAY_SCOPE.FAILED;
  const green = relayIsGreen(c.jobResults ?? "");
  const digest = c.logText ? renderCommentDigest(extractFailureDigest(c.logText)) : "";
  const redJobs = green ? "" : relayFailedJobsLine(relayFailedJobsInLog(c.logText));
  const title = scope === RELAY_SCOPE.ALL ? "### GA 日志附件（全量）" : "### GA 判红日志附件";
  return [
    relayMarkerLine(c),
    title,
    "",
    relayVerdictLine(c.jobResults ?? "", { onDemand: c.onDemand === true }),
    `run ${c.runId} · ${shaLabel} · ${String(c.jobs)} 个${scope === RELAY_SCOPE.ALL ? " job" : "失败 job"} · ${String(c.bytes)} 字节 gzip`,
    ...(green ? [""] : redSection(redJobs, digest, Boolean(c.logText))),
    `轻量直取：\`pnpm ship --gh-logs pr:${c.pr} --brief\` · 完整拉取（落盘）：\`pnpm ship --gh-logs pr:${c.pr}\` · 附件：${assetLink(c.fileName, c.assetPath)}`,
    "",
    RELAY_DESCRIPTION_END,
  ].join("\n");
}

/**
 * 把 PR 描述里**自己那几块** marker 块摘掉，人工内容逐字保留。
 *
 * @param {string | undefined} previous 读回的整段描述
 * @returns {string} 摘掉自己那几块后的描述
 */
export function stripRelayDescription(previous) {
  const re = /<!--\s*GA_LOG_RELAY_V1\b[\s\S]*?<!--\s*\/GA_LOG_RELAY_V1\s*-->/gu;
  return String(previous ?? "").replaceAll(re, "");
}

/**
 * 读-改-写里的「改」：保留人工描述、去掉旧的自己那块、把新块补到末尾。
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
 * 「送达 / 判决」那一段是只读解释，**不进 marker、不参与 parseRelayComment**。
 *
 * 人读正文只留「一行结论（这一跑判绿还是判红）」+「红在哪」（与 `--brief` 同源的
 * 失败点清单）+ 一行取回出口，附件链给要看全量的人。解释性长文（判决/送达）不占篇幅。
 * 摘要 0 条时明说 0 条，不留空白 —— 否则绿红两形在评论里同形。
 *
 * @param {{pr:string, runId:string, sha:string, headSha?:string|undefined, fileName:string, assetPath:string, jobs:number, bytes:number, jobResults?:string|undefined, onDemand?:boolean|undefined, scope?:string|undefined, logText?:string|undefined}} c
 * @returns {string} 评论正文（纯函数）
 */
export function relayCommentBody(c) {
  const short = relayIdentitySha(c.sha).slice(0, 8) || "n/a";
  const headShort = relayIdentitySha(c.headSha).slice(0, 8);
  const shaLabel =
    headShort === "" ? `merge_sha ${short}` : `merge_sha ${short} · head_sha ${headShort}`;
  const scope = c.scope ?? RELAY_SCOPE.FAILED;
  const green = relayIsGreen(c.jobResults ?? "");
  const digest = c.logText ? renderCommentDigest(extractFailureDigest(c.logText)) : "";
  const redJobs = green ? "" : relayFailedJobsLine(relayFailedJobsInLog(c.logText));
  const headline =
    scope === RELAY_SCOPE.ALL
      ? `GA 日志（run ${c.runId} · ${shaLabel}）：${String(c.jobs)} 个 job`
      : `GA 判红（run ${c.runId} · ${shaLabel}）：${String(c.jobs)} 个失败 job`;
  return [
    relayMarkerLine(c),
    headline,
    relayVerdictLine(c.jobResults ?? "", { onDemand: c.onDemand === true }),
    ...(green ? [""] : redSection(redJobs, digest, Boolean(c.logText))),
    ...(green
      ? []
      : [`复跑：\`pnpm ship --rerun-ci\` · 聚合诊断：\`pnpm ship --explain pr:${c.pr}\``]),
    `轻量直取：\`pnpm ship --gh-logs pr:${c.pr} --brief\` · 完整拉取（落盘）：\`pnpm ship --gh-logs pr:${c.pr}\` · 附件：[${c.fileName}](/-/files/${c.assetPath})`,
  ].join("\n");
}

/**
 * 从评论正文里认 marker，并取出 run / sha / 附件路径。
 *
 * `headSha` 是 marker 上的第二身份（源分支头，缺席为空串）：老 marker 没有
 * `head_sha=` 字段 ⇒ 空串，逐字兼容。key 正则带下划线（`head_sha` 不是 `[a-z]+`）。
 *
 * @param {string | undefined} body 评论正文
 * @returns {{run:string, sha:string, headSha:string, pr:string, jobs:number, bytes:number, assetPath:string, scope:string} | null}
 */
export function parseRelayComment(body) {
  const text = String(body ?? "");
  if (!text.includes(RELAY_MARKER)) {
    return null;
  }
  /** @type {Record<string, string | undefined>} */
  const kv = {};
  for (const m of text.matchAll(/(?<key>[a-z_]+)=(?<val>[^\s>]+)/gu)) {
    const key = m.groups?.["key"] ?? "";
    if (key !== "") {
      kv[key] = m.groups?.["val"] ?? "";
    }
  }
  const link = /\]\((?<url>[^)]*\/-\/files\/[^)]+)\)/u.exec(text);
  if (!link) {
    return null;
  }
  const hit = /\/-\/files\/(?<tail>.+)$/u.exec(link.groups?.["url"] ?? "");
  if (!hit) {
    return null;
  }
  return {
    assetPath: hit.groups?.["tail"] ?? "",
    bytes: Number(kv["bytes"] ?? 0),
    headSha: kv["head_sha"] ?? "",
    jobs: Number(kv["jobs"] ?? 0),
    pr: kv["pr"] ?? "",
    run: kv["run"] ?? "",
    scope: kv["scope"] === RELAY_SCOPE.ALL ? RELAY_SCOPE.ALL : RELAY_SCOPE.FAILED,
    sha: kv["sha"] ?? "",
  };
}
