#!/usr/bin/env node
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */
/**
 * ci-build-readout.mjs — 把一次平台构建的读数分成「绿 / 真失败 / 被取消」三档
 * （ISSUE #2158 第 2 条；规范 §13.5.27）。
 *
 * ## 为什么要有这一件（这一格答的是哪个问题）
 *
 * 平台的看板只给一列状态，而那一列把两件**完全不同**的事写成同一个字：
 *
 *   · 「某一格自己跑挂了」⇒ 该去查产物、查代码、查环境；
 *   · 「这一跑被人为终止 / 被同一把锁上的另一跑顶掉了」⇒ 产物一个字都没坏，
 *     下一动作是**重跑这一格**，不是去查产物。
 *
 * 现场读数（2026-10-22，`cnb-lm1-1k5h1otqt`）：`单跑生产构建（API 触发）` 的第二格
 * `单跑构建·同步数据库表结构` 状态是 `cancel`，第三格 `单跑构建·生产构建` 状态是
 * `skipped`（**0 秒，没跑**），而整条流水线的状态是 `error`。看板上它与「生产构建
 * 真的失败了」长得一样 —— 于是「去查产物」这件正确的事，被一件**根本没发生**的事
 * 带着跑了。那天的三条 `api_trigger_build` 里，两条是「体积拒涨」、一条是这条；
 * 混在一起读，就会把「被取消」当成「构建坏了」。
 *
 * ## 为什么改不了平台语义（这一条决定了出口只能是「读数」）
 *
 * 被取消的那一跑**整条流水线**都被终止了，下游格是 `skipped` 而不是「没跑成」——
 * 平台不会替下游格补跑一遍。于是 `.cnb.yml` 侧任何改法（加条件、调顺序、拆流水线）
 * 都改不了这件事：**被取消之后，那一跑就没有后续了**。
 *
 * 所以仓库能做的只有一件：把「被取消」从「失败」里**分出来**，并点名
 * 「哪一格被取消、下面哪几格根本没跑、平台给的原因原话是什么」。
 *
 * ## 它答什么 / 不答什么
 *
 * 答：这一跑的结论是哪一档；被取消时是哪一格、下面哪几格没跑；平台给的原因原话。
 * 不答：产物有没有问题（那一格真红了才知道）、该不该重跑（那件事在人）。
 *
 * ## 三档与退出码
 *
 * | 档         | 判据                                            | 退出码 | 下一动作             |
 * | ---------- | ----------------------------------------------- | ------ | -------------------- |
 * | 绿         | 没有红格、没有取消格，构建级状态是 `success`    | 0      | 用它                 |
 * | 真失败     | 有格子 `error` / `failed`                        | 1      | 去查产物与那一格     |
 * | 被取消     | 有格子 `cancel` / `cancelled`（或流水线级取消）  | 2      | 重跑这一格           |
 * | 没有结论   | 还在跑 / 读数形状不认识                          | 2      | 等一等再看           |
 *
 * 退出码三态与 `ship-core.mjs` 的 `CODE` 同一口径：**0 绿、1 有事实是红的、2 没拿到
 * 测量**。「被取消」落在 2 那一档而不是 1：那一跑**没有结论**，说它「红」就是替
 * 平台编了一个不存在的产物问题。
 *
 * ## 判据的顺序（有理由，不是随手排的）
 *
 * ① 任何一格**真失败** ⇒ 「真失败」—— 真红的那格永远是最该被看见的那一件，
 *    即便同一跑里还有别的格被取消；
 * ② 否则任何一格**被取消** ⇒ 「被取消」—— 这一跑没跑完，产物没被验证过；
 * ③ 否则看构建级状态 —— 这是**兜底**，只在没有逐格读数时用（老构建、形状变了）。
 *
 * ⚠️ 「逐格读数」只在 `get-build-status` 的 `data.pipelinesStatus[*].stages[]` 里
 * 才有，而它**是有的**（实测三份构建的 JSON 形状一致）。但它也可能缺席 ——
 * 缺席时**不许**把「取不到逐格读数」当成「没出问题」，那正是「取不到 ⇒ 未知」
 * 这条纪律（§13.6.4.1）。
 *
 * ## 这一份负责什么（判断与念文本都在隔壁）
 *
 * **判断**（三档分类、取消原因、格名反查、进度读数）全在 `ci-build-classify.mjs`；
 * **念成给人看的那几行**（`formatOutcome` / `stageLogExcerpt` 与那两份失败指纹表）在
 * `ci-build-print.mjs`（ISSUE #2526 切出去的那一半，零 IO）。这一份只剩**取数**：拉平台 JSON、
 * 把 `get-build-stage` 的原话补进逐格读数（`enrichStageErrors()`，ISSUE #2406 的关键一跳）、
 * 按 sha 归属要读的那一跑（`resolveBuildSn()`），以及那个 CLI。
 * 唯一的例外是 `describeFailedStages()` —— 它边取正文边念（要多问一次 `get-build-stage`），
 * 搬到念文本那一份里就会把那份变成「也摸 IO」的，所以留在这里。
 *
 * 分开的原因是 `check-infra-file-size.cjs` 的 900 行硬闸 —— 那一闸说的是「出口只有拆」，
 * 而拆法按职责：判断跟着「平台 JSON 的形状」变，念文本跟着「读的人要回答哪个问题」变，
 * 取数跟着「问平台的那几条命令」变。三份各管一族，加东西不必先问「这份还剩几行」。
 *
 * ⚠️ 消费方**不必知道拆过**：判断与念文本都由这一份转发出去（见下面那个 `export { … }`），
 * 所以新加调用点仍从这里 import；直接从隔壁两份 import 也算对，但同一族的读者面请选一处。
 *
 * ## 用法
 *
 *   node scripts/ci/ci-build-readout.mjs --repo moon-read/comfy-app-t3 --sn cnb-lm1-1k5h1otqt
 *   node scripts/ci/ci-build-readout.mjs --repo moon-read/comfy-app-t3 --event api_trigger_build
 *   node scripts/ci/ci-build-readout.mjs --repo moon-read/comfy-app-t3 --event api_trigger_build --limit 5
 *
 * `--repo` 缺省时从 git 远端推（单一远端用它；多个远端优先 `origin`；推不出就要
 * `--repo`，**不猜**一个仓库名 —— 猜错的代价是把读数挂到别的仓库上）。
 */
import path from "node:path";
import process from "node:process";

import { asArray, pickBuildForSha } from "../ship/ship-build.mjs";
import { LIST_MAX_PAGES, LIST_PAGE_SIZE, parseSlug } from "../ship/ship-core.mjs";
import { cnbJson, makeRunner, short } from "../ship/ship-exec.mjs";
/* 时长档位用 `~/lib/time-format` 那一份定义（与 ComfyUI 退出记录同一件事）。
   本文件此前把平台的 `duration` 字段**当秒**印（`${duration}s`），而它是毫秒 ——
   一次 15m30s 的格子被念成 `930916s`（≈ 10.7 天，ISSUE #2442）。同仓另一个消费者
   一直按毫秒用它：`scripts/ci/ci-probe-lock-readout.mjs` 的 `create + durationMs`。 */
import { formatDurationMs } from "../../src/lib/time-format.ts";
/* 「念成那几行」这件事在 `ci-build-print.mjs`（ISSUE #2526 切出去的那一半）：它零 IO、
 * 只吃分类结果与正文。这里 import 再转发，消费口不必知道拆过。 */
import { formatOutcome, stageLogExcerpt } from "./ci-build-print.mjs";
/* 回读格红成两种成因的分型（ISSUE #6515）住在 `ci-build-ga-readout.mjs`：那边的判断
 * 只服务这一个读者面，而本文件顶在 `max-lines` 的余量上。这里 import 再转发，消费口
 * 不必知道拆过（与下面 `formatOutcome` / `stageLogExcerpt` 同一口径）。 */
import { gaReadoutExitKind, gaReadoutExitLines } from "./ci-build-ga-readout.mjs";
import {
  CODE,
  cancelledCause,
  classifyBuildOutcome,
  classifyStages,
  downstreamSkipped,
  failedStageNames,
  findStageMatches,
  gaReadoutStage,
  GA_READOUT_STAGE_NAME,
  inFlightStages,
  pipelineSn,
  progressReadout,
  stageInFlight,
  stalledStages,
  stallReadout,
} from "./ci-build-classify.mjs";

/* 判断全在 `ci-build-classify.mjs`、念文本全在 `ci-build-print.mjs`，这里只是**转发**给既有
 * 调用点（`ship-poll` / `ship-diagnose` / `ship-stage-log` / 两个失败立案脚本 / 独立 CLI 都按
 * 这一份导入）。转发而不是让各处改 import：拆文件是「压回 900 行硬闸」这一件事的代价，
 * 不该让五个消费口各改一行去承担 —— 那五处会开始漂。 */
export {
  CODE,
  cancelledCause,
  classifyBuildOutcome,
  classifyStages,
  downstreamSkipped,
  failedStageNames,
  findStageMatches,
  formatOutcome,
  gaReadoutExitKind,
  gaReadoutExitLines,
  gaReadoutStage,
  GA_READOUT_STAGE_NAME,
  inFlightStages,
  pipelineSn,
  progressReadout,
  stageInFlight,
  stageLogExcerpt,
  stalledStages,
  stallReadout,
};

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * 把那一格的日志正文归一成一段文本。
 *
 * 平台在不同版本里给过三种形状，这里**一处收口**：`content: string` /
 * `content: string[]`（逐行，实测是本仓现在这一形）/ 带 ANSI 转义的控制序列。
 * 不归一的后果不是「显示难看」：`content` 是行数组时按字符串读会得到
 * `"a,b,c"`，行号与 `FAIL` 匹配全部失效，于是「摘要空着」被读成「日志里没有失败行」。
 *
 * @param {unknown} content `get-build-stage` 的 `data.content`
 * @returns {string}
 */
export function normalizeStageContent(content) {
  const raw = Array.isArray(content)
    ? content
        .map((x) => (typeof x === "string" ? x : x === null || x === undefined ? "" : String(x)))
        .join("\n")
    : typeof content === "string"
      ? content
      : "";
  return raw.replaceAll(/\u001b\[[0-9;]*[A-Za-z]/g, "").replaceAll(/\r\n?/g, "\n");
}

/**
 * 某一格的详情（状态 / 耗时 / 平台给的原因 / 日志正文）。
 *
 * `get-build-stage` 此前只被 `fetchStageReason()` 用来读 `error` —— 而 `content`
 * 才是「红在哪一行」的唯一来源（ISSUE #2217）。这里把它一次取全，两个消费者共用。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {string} sn 构建号
 * @param {string} pipelineId 流水线 id
 * @param {string} stageId 格 id
 * @returns {{status: string, duration: number | null, error: string, text: string} | null}
 */
export function fetchStageDetail(run, slug, sn, pipelineId, stageId) {
  const res = cnbJson(run, [
    "build",
    "get-build-stage",
    "--repo",
    slug,
    "--sn",
    sn,
    "--pipelineId",
    pipelineId,
    "--stageId",
    stageId,
    "-v",
  ]);
  const d = res?.json && typeof res.json === "object" ? res.json.data : null;
  if (!d || typeof d !== "object") {
    return null;
  }
  return {
    status: typeof d.status === "string" ? d.status : "",
    duration: Number.isFinite(d.duration) ? Number(d.duration) : null,
    error: typeof d.error === "string" ? d.error.trim() : "",
    text: normalizeStageContent(d.content),
  };
}

/** 一次最多展开几格失败日志（再多就该直接看完整日志了）。 */
export const MAX_DETAIL_STAGES = 3;

/**
 * 把每一格的**平台原话**填进 `get-build-status` 那份读数（ISSUE #2406）。
 *
 * 为什么必须有这一步：`get-build-status -v` 的 `stages[]` **没有 `error` 这一栏**
 * （实测 `cnb-9qi-1k5qojle1` 的 `prepare` 只有 `status/duration/name/id`），
 * 而「被抢锁」与「真失败」的唯一分界线就在那句话上 —— 同一格用 `get-build-stage -v`
 * 取回来才带 `error`。所以「这一跑是被取消还是真红」这个问题的答案，**不可能**只靠
 * 构建级那次调用拿到。
 *
 * 取哪几格：**非 success / skipped 的那几格**（绿的那几格原话没有意义，多问一次就是白花
 * 一次请求），上限 `MAX_DETAIL_STAGES` 格。取不到的那格就留空串 —— **空不等于「没有异常」**，
 * 分类会照 `status` 判，只是念不出原话（这一点写进 `formatOutcome` 的那一行里）。
 *
 * 返回**新的对象**（不改入参）：调用方可能还要拿原值去比对，就地改会让「读到的」与
 * 「被改过的」分不开，而这一族判据的全部价值就在「只读平台原值」。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {string} sn 构建号
 * @param {any} json `get-build-status -v` 的原值
 * @returns {any} 填过原话的那一份（形状不变，只多 `stages[].error`）
 */
export function enrichStageErrors(run, slug, sn, json) {
  const data = json && typeof json === "object" ? json.data : null;
  const table =
    data?.pipelinesStatus && typeof data.pipelinesStatus === "object" ? data.pipelinesStatus : null;
  if (!table) {
    return json;
  }
  let asked = 0;
  /** @type {Record<string, any>} */
  const pipelinesStatus = {};
  for (const key of Object.keys(table)) {
    const p = table[key];
    if (!p || typeof p !== "object" || !Array.isArray(p.stages)) {
      pipelinesStatus[key] = p;
      continue;
    }
    const stages = p.stages.map((/** @type {any} */ st) => {
      if (!st || typeof st !== "object") {
        return st;
      }
      const status = typeof st.status === "string" ? st.status.toLowerCase() : "";
      if (status === "success" || status === "skipped") {
        return st;
      }
      if (asked >= MAX_DETAIL_STAGES) {
        return st;
      }
      asked += 1;
      const detail = fetchStageDetail(run, slug, sn, String(p.id ?? key), String(st.id ?? ""));
      if (!detail || detail.error === "") {
        return st;
      }
      return { ...st, error: detail.error };
    });
    pipelinesStatus[key] = { ...p, stages };
  }
  return { ...json, data: { ...data, pipelinesStatus } };
}

/**
 * 某一格在哪条流水线里（同一跑里格 id 在流水线内唯一）。
 *
 * @param {ReturnType<typeof classifyBuildOutcome>} outcome
 * @param {string} stageId
 * @returns {ReturnType<typeof classifyBuildOutcome>["pipelines"][number] | null}
 */
export function pipelineForStage(outcome, stageId) {
  return outcome.pipelines.find((p) => p.diagnosable.some((s) => s.id === stageId)) ?? null;
}

/**
 * 把失败格的日志摘要写出来：格头 + 失败行（带行号）+ 尾部 + 完整日志链接。
 *
 * 这里是**唯一一份**实现：`ci-build-readout` 自己的入口与 `pnpm ship --diagnose`
 * 都走它 —— 两份各写一遍的后果，是同一次红在两条命令里给出不一样的行号/摘要。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} run 执行者
 * @param {object} deps
 * @param {string} deps.slug 仓库路径
 * @param {string} deps.sn 构建号
 * @param {ReturnType<typeof classifyBuildOutcome>} deps.outcome 分类结果
 * @param {(line: string) => void} [deps.log] 输出通道
 * @param {string} [deps.prefix] 每行前缀
 * @param {(got: {detail: {status: string, duration: number | null, error: string, text: string},
 *   stage: any}) => void} [deps.onDetail] 每展开一格就把那份详情交出去（消费方拿正文做
 *   别的判断；本函数自己不因此多取一次网络）
 * @returns {number} 真正取到日志正文的格数（取不到不算「没有失败行」）
 *
 * 门禁闭包里的 `s.status` / `pipeline.name` 等按 `classifyBuildOutcome` 的形状是必填，
 * 但那几个字段在它内部也是从平台 JSON 兜出来的（`String(x ?? "")`）—— 「平台没给
 * status」这一支照样要能念出来，所以下面 `??` / `||` 保留。
 */
export function describeFailedStages(
  run,
  { slug, sn, outcome, log = console.log, onDetail, prefix = "[build-readout]" },
) {
  let detailed = 0;
  /* 红在 endStage 的那几格与判决面的红走**同一个展开路径**（同一份取数、同一份摘要），
   * 只是念的时候把「它不计入流水线判决」标出来（ISSUE #3047：`GitHub 镜像同步` 红了而
   * `--diagnose` 一个字不念，因为这一族掉在 `configured` 那条 id 口径外面）。
   * 展开上限两边共用 —— 超出的照旧只给完整日志链接，不假装展开了。 */
  const reds = [...outcome.failed, ...outcome.endFailed];
  const shown = reds.slice(0, MAX_DETAIL_STAGES);
  for (const s of shown) {
    const pipeline = pipelineForStage(outcome, s.id);
    if (!pipeline) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
      const shownName = s.name ?? s.id;
      log(`${prefix}   失败格：${shownName}（${s.id}）不在任何一条流水线的读数里 ⇒ 取不到日志。`);
      continue;
    }
    const detail = fetchStageDetail(run, slug, sn, pipeline.id, s.id);
    /* 两处都是「详情是 null」的出口：`fetchStageDetail` 拿不到/读不懂时回 null，
     * 那时退回摘要里的 status、不打耗时 —— 判定上「取不到详情」与「有详情」必须分开。 */
    const status = detail?.status || s.status;
    const duration =
      detail && detail.duration !== null ? ` · ${formatDurationMs(detail.duration) ?? "未知"}` : "";
    /* 两个面共用这一行，差别只在中间那句「它属于哪一面」—— 不另起一套话术。 */
    const face = outcome.endFailed.includes(s) ? " · endStage，不计入流水线判决" : "";
    log(
      `${prefix}   ── 失败格：${s.name || s.id}（${s.id} · ${pipeline.name || pipeline.id}${face} · status=${status}${duration}）`,
    );
    if (!detail) {
      log(`${prefix}      取不到这一格的日志正文 ⇒ 没有结论（不是「日志里没有失败行」）。`);
      continue;
    }
    detailed += 1;
    /* 这一格的详情原样交出去（ISSUE #6515）：`--diagnose` 要用**正文**分「退 2 是判据的
     * 结论还是执行器崩了」，而正文只在这里取过一次（再取一次就是同一个读走两遍网络）。 */
    if (onDetail instanceof Function) {
      onDetail({ detail, stage: s });
    }
    if (detail.error) {
      log(`${prefix}      平台给的原因：${detail.error}`);
    }
    const excerpt = stageLogExcerpt(detail.text);
    if (excerpt.failure.length === 0) {
      log(
        `${prefix}      没认出失败行（正文共 ${excerpt.totalLines} 行）—— 看下面的尾部与完整日志。`,
      );
    } else {
      log(`${prefix}      失败行（行号即完整日志的行号）：`);
      for (const l of excerpt.failure) {
        log(`${prefix}      L${l.line} ${l.text}`);
      }
    }
    if (excerpt.demoted > 0) {
      const why = excerpt.anchored
        ? "（有 FAIL / 超时锚点时只列锚点，那批多是夹具驱动的正常日志）"
        : "";
      log(
        `${prefix}      另有 ${excerpt.demoted} 行含错误形状文本，未列出${why} —— 完整日志见下一动作那行链接。`,
      );
    }
    log(`${prefix}      末 ${excerpt.tail.length} 行：`);
    for (const l of excerpt.tail) {
      log(`${prefix}      L${l.line} ${l.text}`);
    }
  }
  if (reds.length > shown.length) {
    log(
      `${prefix}   另有 ${reds.length - shown.length} 格也红了，此处没展开；完整日志：https://cnb.cool/${slug}/-/build/logs/${sn}`,
    );
  }
  return detailed;
}

/**
 * 一次构建的逐格状态。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径（`组织/仓库`）
 * @param {string} sn 构建号
 * @returns {any | null} 平台 JSON；取不到时 null
 */
export function fetchBuildStatus(run, slug, sn) {
  const res = cnbJson(run, ["build", "get-build-status", "--repo", slug, "--sn", sn, "-v"]);
  return res ? res.json : null;
}

/**
 * 最近几跑（按事件）。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {string} event 事件名
 * @param {number} limit 要几条
 * @param {{log?: (line: string) => void}} [opts] 取不到时念一行**原因**（只读，不改结论）
 * @returns {Array<{sn: string, createTime: string, status: string, eventUrl: string}> | null}
 *   列表；取不到时 null
 */
export function fetchBuildList(run, slug, event, limit, opts = {}) {
  /* `event` 为空 ⇒ **不带 `--event`**，也就是「什么事件的都要」。
   * 为什么要有这个形态（ISSUE #2550）：`ci-pr-failure-issue.mjs` 那一格按「我自己这一跑」
   * 查列表，而它服务的那一档**不是** `pull_request`（桌包那一档挂在 `crontab` / 手点上）——
   * 沿用「只查 pull_request」的过滤，`pickSelf()` 就找不到自己那一行 ⇒ 事件念成
   * `(取不到)`、`self` 为 null ⇒ 连「这一跑是谁」都认不出来。 */
  const args = event
    ? ["build", "get-build-logs", "--repo", slug, "--event", event]
    : ["build", "get-build-logs", "--repo", slug];
  const res = cnbJson(run, [...args, "--page-size", String(limit), "-v"]);
  /* 平台在这条命令上有两种信封，实测都出现过：列表直挂 `data`（`{data:[…]}`）与套一层
   * （`{data:{total,totalCapped,data:[…]}}`）。只认前者会回 `null`，而调用方读到的是
   * 一句「取不到构建列表」—— 一次**看起来像网络故障**的空读数；而 PR 档那一格正是靠
   * 这份列表认出「这一跑是谁」的，认不出 ⇒ 一律不写 ⇒ 那一格绿着、红没人知道
   * （ISSUE #2335 的 `cnb-vko-1k5oj5gb0`）。第二种形状与 `check-daily-attendance.mjs`
   * 的 `asBuildArray()` 同一口径 —— 那一份是每日档自己发的同形命令留下的读数。 */
  const list = res ? (asArray(res.json) ?? asArray(res.json?.data)) : null;
  if (!list) {
    /* 「取不到」必须自己说清是哪一种取不到（ISSUE #2335 现场：这一格只留下
     * `取不到构建列表` 六个字，而排障时根本分不出是命令没起来、退码非零（凭据 /
     * 权限）、还是信封又变了 —— 三种的下一个动作完全不同）。读到一行 stderr 的
     * 代价远小于一次现场重跑。**只读、不判**：结论仍由调用方按「没有结论」处理。 */
    if (opts.log) {
      /* 信封的**内容**也要念：实测 runner 上拿到的是
       * `{status:200, …, data:{code:401, message:"…"}}` —— 顶层键与本地完全一样
       * （`status,trace,header,contentType,data`），只念顶层键等于什么都没说。
       * 截断到 160 字：够看清 `code` / `message`，又不至于把一整份 JSON 倒进流水线。 */
      const shape = res
        ? (() => {
            const d = res.json?.data;
            const inner = Array.isArray(d)
              ? "data 是数组但没有 sn 字段"
              : `data=${JSON.stringify(d ?? null).slice(0, 160)}`;
            return ` · ${inner}`;
          })()
        : "";
      const why = res
        ? `退码 ${res.code}${res.stderr.trim() ? ` · stderr: ${res.stderr.trim().split("\n")[0]}` : ""}` +
          ` · 信封里认不出列表${shape}`
        : "命令没起来或输出不是 JSON（`cnb` 不可用 / 非 JSON 输出）";
      opts.log(`[build-readout] 构建列表取不到：${why}`);
    }
    return null;
  }
  const builds = list
    .filter((b) => b && typeof b.sn === "string")
    /* `status` 与 `eventUrl` 是**列表自带字段的原样透出**（不另立判据）：`eventUrl`
     * 用来把红挂回出问题的那张 PR 上（这个字段只有列表这一侧有 —— `get-build-status -v`
     * 只给 `status` + `pipelinesStatus`，说不出自己是哪一跑，见 `fetchDailyDetails` 那段），
     * `status` 由各调用方自己决定怎么用；失败立案那两格**不拿它判终态** —— 它们挂在
     * `endStages`，列表里当前这一跑的 `status` 恒 `pending`，判红没红改认逐格读数
     * （ISSUE #3298）。 */
    .map((b) => ({
      sn: String(b.sn),
      createTime: String(b.createTime ?? ""),
      status: String(b.status ?? ""),
      eventUrl: String(b.eventUrl ?? ""),
    }));
  builds.sort((a, b) => b.createTime.localeCompare(a.createTime));
  return builds.slice(0, limit);
}

/**
 * 「要读哪一跑」：人点名就照点名，没点名就按 HEAD 的 sha 在 `pull_request` 列表里**逐字**归属。
 *
 * `--diagnose` 与 `--stage-log` 是同一个读者的两个入口，而归属这件事只能有一份算法：
 * 两边各写一遍的漂移形态是「同一个 sha 在两条命令里落到不同的跑」，那两条读数就会被
 * 当成互相矛盾的证据（ISSUE #2455 要的正是「同一跑不许给出两种答案」）。
 *
 * ⚠️ 归属不到就回 `null` 并念出原因，**不拿「最新那条」顶上** —— 那会把别人的绿灯 /
 * 红灯读成自己的（与 `ship-build.mjs` 的 `pickBuildForSha` 同一条纪律）。
 *
 * ⚠️ 列表是**分页**的，只看第一页的归属在 master 构建密集时静默失效（ISSUE #2950）：
 * 平台按 createTime 新→旧返回，主干每日档与别的 PR 把这条 sha 的构建挤出首页之后，
 * 归属照不到它，失败被念成「还没推 / CI 还没起」—— 而构建明明在第二页。所以这里
 * 逐页扫（与 `ship-platform.mjs` 的 `scanPullPages` 同一口径：有界扫，扫不到照实回，
 * 不假装「没有」）。
 *
 * @param {object} io
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} io.run 执行者
 * @param {(line: string) => void} io.log 输出通道
 * @param {string} io.slug 仓库路径
 * @param {string | null} [io.sn] 人点名的构建号
 * @param {string} [io.headSha] 当前 HEAD 的 sha（未点名时用来归属）
 * @param {string} [io.command] 念「下一动作」时引用的那条命令（默认 `pnpm ship --diagnose`）
 * @param {string} [io.prefix] 每行前缀
 * @returns {string | null} 要读的那个构建号；归不到时 null
 */
export function resolveBuildSn({
  run,
  log,
  slug,
  sn = null,
  headSha = "",
  command = "pnpm ship --diagnose",
  prefix = "[ship]",
}) {
  const target = typeof sn === "string" && sn.trim() !== "" ? sn.trim() : null;
  if (target) {
    return target;
  }
  /* 逐页扫（ISSUE #2950）：只看第一页的归属在「这条 sha 的构建被更新的构建挤出首页」时
   * 静默失效 —— master 构建一密，PR 构建就落到第 2 页之后，归属失败被念成「CI 还没起」。
   * 页界与 `ship-platform.mjs` 的 `scanPullPages` 同一口径；列表按 createTime 新→旧，
   * 第一个命中页里的命中就是最新一条，不必继续往后翻。 */
  /* 页界取自 ship-core 那份共用的（`LIST_PAGE_SIZE` / `LIST_MAX_PAGES`）—— 与
   * `scanPullPages` 同一口径：两处只留一份常量，改一处即两处，不再各写一份。 */
  const PAGE_SIZE = LIST_PAGE_SIZE;
  const MAX_PAGES = LIST_MAX_PAGES;
  /** @type {{sn: string, createTime: string} | null} */
  let hit = null;
  /** 命中的页码（>1 时念出来：归属绕过了首页，这件事本身值得留痕）。 */
  let hitPage = 0;
  /** 至少拿到过一页 —— 一页都拿不到是「没跑起来」，不是「没有构建」。 */
  let sawPage = false;
  /** 真翻了几页（念「已翻 N 页」用：空页也算翻过，取不到的那次不算）。 */
  let pagesScanned = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const got = cnbJson(run, [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--page",
      String(page),
      "--page-size",
      String(PAGE_SIZE),
      "-v",
    ]);
    const list = got ? asArray(got.json) : null;
    if (!list) {
      break; // 取不到 —— 与「拿到了但是空的」是两件事，不许并成一格。
    }
    sawPage = true;
    pagesScanned = page;
    if (list.length === 0) {
      break; // 拿到了，是空的：那就是「没有构建」，不必再往后翻。
    }
    hit = pickBuildForSha(list, headSha);
    if (hit) {
      hitPage = page;
      break;
    }
    if (list.length < PAGE_SIZE) {
      break;
    }
  }
  if (!sawPage) {
    log(
      `${prefix} 取不到 build 列表 ⇒ 没有结论（不是「没有构建」）；` +
        `要读哪一跑就点名：${command} <sn>`,
    );
    return null;
  }
  if (!hit) {
    log(
      `${prefix} 按 HEAD ${short(headSha)} 没找到 pull_request 构建（已翻 ${pagesScanned} 页${pagesScanned >= MAX_PAGES ? " 到顶" : ""}；还没推 / CI 还没起 / 构建挂在别的 sha 上）` +
        " ⇒ 没有结论。",
    );
    log(`${prefix} 下一动作：在 PR 上确认构建已创建后重跑，或点名构建号：${command} <sn>`);
    return null;
  }
  log(
    `${prefix} 按 HEAD ${short(headSha)} 归属到构建 ${hit.sn}（列表里 sha 逐字相同，取最新一条${
      hitPage > 1 ? `；命中在第 ${hitPage} 页` : ""
    }）。`,
  );
  return hit.sn;
}

/**
 * 被取消那一格的详情 —— 平台自己给的原因原话。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} run 执行者
 * @param {string} slug 仓库路径
 * @param {string} sn 构建号
 * @param {string} pipelineId 流水线 id
 * @param {string} stageId 格 id
 * @returns {string | null} 原因原文；取不到时 null
 *
 * ⚠️ 走 `enrichStageErrors()` 补过原话之后，`outcome.reasons` 里已经有这句话了
 * （ISSUE #2406）——调用方应当先用 `reasons`，这里只是「那一格没被分类覆盖到」时的
 * 补充入口（它多问一次平台，别当成常规路径）。
 */
export function fetchStageReason(run, slug, sn, pipelineId, stageId) {
  const detail = fetchStageDetail(run, slug, sn, pipelineId, stageId);
  return detail && detail.error !== "" ? detail.error : null;
}

/**
 * 从 git 远端推仓库路径（`组织/仓库`）。
 *
 * ⚠️ **不猜**：远端多于一个且没有 `origin` 时回 null，由调用方要 `--repo`。
 * 猜错的代价是把读数挂到别的仓库上 —— 那比「没读到」坏得多。
 *
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} run 执行者
 * @returns {string | null}
 */
export function resolveRepoSlug(run) {
  const listed = run("git", ["remote"]);
  const remotes = (listed.stdout || "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  if (remotes.length === 0) {
    return null;
  }
  const picked = remotes.length === 1 ? remotes[0] : remotes.includes("origin") ? "origin" : null;
  if (!picked) {
    return null;
  }
  const url = run("git", ["remote", "get-url", picked]);
  return parseSlug(url.stdout || "");
}

/**
 * 解析命令行。
 *
 * @param {string[]} argv
 * @returns {{repo: string | null, sn: string | null, event: string, limit: number, help: boolean, error: string | null}}
 */
export function parseArgs(argv) {
  /** @type {{repo: string | null, sn: string | null, event: string, limit: number, help: boolean, error: string | null}} */
  const out = {
    repo: null,
    sn: null,
    event: "api_trigger_build",
    limit: 3,
    help: false,
    error: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    /* `argv` 是 `process.argv`，`i + 1` 越界时是 `undefined`（`noUncheckedIndexedAccess`
     * 那一层规则没建模）—— 下面两处 `value === undefined` 是「旗标后面没跟值」的出口。 */
    const next = () => /** @type {string | undefined} */ (argv[i + 1]);
    if (arg === "--help" || arg === "-h") {
      out.help = true;
      continue;
    }
    if (arg === "--repo" || arg === "--sn" || arg === "--event") {
      const value = next();
      if (value === undefined || value.startsWith("--")) {
        out.error = `${arg} 后面要跟一个值`;
        return out;
      }
      i += 1;
      if (arg === "--repo") {
        out.repo = value;
      } else if (arg === "--sn") {
        out.sn = value;
      } else {
        out.event = value;
      }
      continue;
    }
    if (arg === "--limit") {
      const value = next();
      const n = Number(value);
      if (value === undefined || !Number.isInteger(n) || n < 1) {
        out.error = "--limit 后面要跟一个 ≥1 的整数";
        return out;
      }
      i += 1;
      out.limit = n;
      continue;
    }
    out.error = `认不出的参数：${arg}`;
    return out;
  }
  return out;
}

/** 用法正文。 */
export function usage() {
  return [
    "用法：",
    "  node scripts/ci/ci-build-readout.mjs --repo <组织/仓库> [--sn <构建号>]",
    "  node scripts/ci/ci-build-readout.mjs --repo <组织/仓库> --event <事件名> [--limit <条数>]",
    "",
    "  --repo    仓库路径；缺省时从 git 远端推（推不出就要显式给）",
    "  --sn      只读这一跑",
    "  --event   按事件取最近几跑（缺省 api_trigger_build，即「单跑生产构建（API 触发）」）",
    "  --limit   取几条（缺省 3）",
    "",
    "  退出码：0 = 绿；1 = 有格子真红了；2 = 没有结论（被取消 / 还在跑 / 读不出来）",
  ].join("\n");
}

/**
 * 入口。
 *
 * @param {object} [deps] 依赖（三个都可不给，缺省各取本机那一份）
 * @param {string[]} [deps.argv] 命令行参数
 * @param {(cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult} [deps.run] 外部命令执行者
 * @param {(line: string) => void} [deps.log] 输出通道
 * @returns {number} 三态退出码之一
 */
export function main({
  argv = process.argv.slice(2),
  run = makeRunner(ROOT),
  log = console.log,
} = {}) {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    log(usage());
    return CODE.GREEN;
  }
  if (parsed.error) {
    log(`[build-readout] ${parsed.error}`);
    log(usage());
    return CODE.NOT_RUN;
  }
  const slug = parsed.repo ?? resolveRepoSlug(run);
  if (!slug) {
    log("[build-readout] 取不到仓库路径（远端多于一个且没有 origin）⇒ 给 --repo <组织/仓库>。");
    return CODE.NOT_RUN;
  }
  /** @type {string[]} */
  let sns;
  if (parsed.sn) {
    sns = [parsed.sn];
  } else {
    const builds = fetchBuildList(run, slug, parsed.event, parsed.limit);
    if (!builds) {
      log("[build-readout] 取不到 build 列表 ⇒ 没跑起来，不当成「绿」也不当成「红」。");
      return CODE.NOT_RUN;
    }
    sns = builds.map((b) => b.sn);
    if (sns.length === 0) {
      log(`[build-readout] 事件 ${parsed.event} 下一条构建也没有 ⇒ 没跑起来。`);
      return CODE.NOT_RUN;
    }
  }
  let worst = CODE.GREEN;
  for (const sn of sns) {
    const rawStatus = fetchBuildStatus(run, slug, sn);
    if (!rawStatus) {
      log(`[build-readout] build ${sn} ⇒ 取不到状态 ⇒ 没有结论。`);
      worst = CODE.NOT_RUN;
      continue;
    }
    /* 分类之前先补原话：`get-build-status` 的 `stages[]` 没有 `error` 这一栏，
     * 而「被顶掉」与「真失败」的分界就在那句话上（ISSUE #2406）。 */
    const statusJson = enrichStageErrors(run, slug, sn, rawStatus);
    const outcome = classifyBuildOutcome(statusJson);
    /* `r.reason` 在 `classifyBuildOutcome` 的返回类型上是必填（它自己兜成 `""`），
     * 这处 `?.` 与 `??` 属于「没有一条带原因」那一支的兜底，按 §5.10 的 C 格原地保留。 */
    /** @type {string | null} */
    let reason = outcome.reasons.find((r) => r.reason)?.reason ?? null;
    if (!reason && outcome.state === "cancelled") {
      /* 注记是给规则的：索引访问在它那里拿不到 `T | undefined`（`noUncheckedIndexedAccess`
       * 那一层没建模），`first &&` 就会被读成恒真。可空是真的：`cancelled` 可以为空数组。 */
      const first = /** @type {{id: string} | undefined} */ (outcome.cancelled[0]);
      const pipeline = first ? pipelineForStage(outcome, first.id) : null;
      if (first && pipeline) {
        reason = fetchStageReason(run, slug, sn, pipeline.id, first.id);
      }
    }
    for (const line of formatOutcome(outcome, { sn, slug, reason })) {
      log(line);
    }
    if (outcome.state === "failed") {
      describeFailedStages(run, { slug, sn, outcome, log });
      worst = CODE.RED;
    } else if (outcome.state !== "green" && worst !== CODE.RED) {
      worst = CODE.NOT_RUN;
    }
  }
  return worst;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exit(main());
}
