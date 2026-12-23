#!/usr/bin/env node
/**
 * `ci-ga-verdict-evidence.mjs` —— 回读格**开跑前的第一问**：这一跑到底派发没派发。
 *
 * ## 它补的是哪一格（ISSUE #5807 的第二个诉求）
 *
 * `GA 回调结论回读` 等的是「GA 那边的判据跑完、把结论送回来」。而 GA 那一跑是
 * **镜像格**（`GitHub 镜像同步（平台池）`）推过去并派发的 —— 推送 / LFS / 派发
 * 任意一跳失败，GitHub 侧就永远不会有 run，回调也就永远不会来。那种情况下
 * 回读格**等的是一个不存在的东西**：现象与「GA 跑得慢」逐字相同（status 一直缺席），
 * 于是一直挂到预算用完才判「没判过」。派发者原话：「我们等的是 GA 执行结果，
 * 需要检测推送镜像是否成功，如果推送镜像失败了就不要再等结果了。」
 *
 * ## 为什么不能读 `mirror-dispatch.json`
 *
 * 同一个机制在**自托管主列**上存在过（ISSUE #3148）：镜像格把结论落进工作区的
 * `.comfy-ci/mirror-dispatch.json`，回读格读它，一秒不轮询。但镜像格自 #3418 起
 * 挪去了**另一条流水线**（`pull_request` 事件下的第二条，「平台池」那条），
 * 工作区不与 `质量门禁` 这条共用 —— 那个文件在回读格这里**永远不存在**。
 * 「落盘给下一格读」这条路在 `质量门禁` 里没有对象，只能换成**读平台的事后读数**：
 * 同一个 PR 自己的构建历史里，那条平台池流水线的镜像格跑成了什么样。
 *
 * ## 判据只认正文里那几句原话
 *
 * 用的仍是 `check-mirror-attendance.mjs` 那**一份**形状判据（`readMirrorCell` →
 * `classifyMirrorText`）：镜像格的成功句是 `✓ 已推 … · 已派发 …`，失败各有各的原话。
 * 这里不写第二份分类（§12.12），只把它的结果折成回读格要问的那三件事：
 *
 *   · `dispatched` —— 镜像格明确写「已推 + 已派发」⇒ 派发发生，按预算等结果；
 *   · `failed`     —— 镜像格念得出失败形状（egress / 令牌 / LFS / 派发被拒 / 前提没配齐）
 *                     ⇒ 本跑**不会**有 GA 那一跑，立刻收工（不再等）；
 *   · `unknown`    —— 那一跑还没起来 / 正文取不到 / 这一跑里没有那一格 ⇒ **什么都不改**：
 *                     预算照旧跑满，行为与本模块上线前逐字相同。
 *
 * ## 只读、只提前收工，不改任何判决
 *
 * 它一次也不发网络请求、不写任何状态、不改三态退码的含义：`failed` 那一档仍然
 * 折成 `NO_FACT`（「没判过」），只是**不再把预算花完**才说这句话 —— 而 fail-closed
 * 方向一个字没动（没等到结论就不许合）。取不到读数时退化成「照旧等」，所以本模块
 * 自己坏掉也不会把一条本来能等到结论的跑提前判红。
 *
 * @module scripts/ci/ci-ga-verdict-evidence — 「上游派发发生了没有」的平台事后读数
 */
import path from "node:path";

import { asArray } from "../ship/ship-build.mjs";
import { cnbJson, makeRunner } from "../ship/ship-exec.mjs";
import { cnbRecords } from "../platform/cnb-fields.mjs";
import { probeExecutorAbsent } from "./ci-ga-verdict-executor.mjs";
/* 「这一跑的令牌恒读不到构建列表」的判据（ISSUE #6606）：PR 事件注入的 `CNB_TOKEN` 没有
 * `repo-cnb-history:r`（#3491）且这一档没有开关（#2551）⇒ 取证那一族列表查询不必发出去。 */
import { prTokenLacksHistoryScope } from "./ci-token-scopes.mjs";

/* 判据住在 `ci-ga-verdict-executor.mjs`（本族三处共用一份，§12.18）；这里原样再导出，
 * 既有 import（用例 / 回读格）逐字不变。 */
export { executorAbsent, probeExecutorAbsent } from "./ci-ga-verdict-executor.mjs";
import { readMirrorCell } from "../gates/check-mirror-attendance.mjs";

/** 本仓检出根（`scripts/` 的上一层）—— 缺省执行者在这里起 `cnb`，不靠继承的工作目录。 */
const DEFAULT_ROOT = path.resolve(import.meta.dirname, "../..");

/** 该事件的构建列表里最多往回翻几页找「这一跑自己的镜像格」。 */
export const EVIDENCE_MAX_PAGES = 3;

/** 每页几条（与 `resolveBuildSn` 同口径的清单大小）。 */
export const EVIDENCE_PAGE_SIZE = 100;

/**
 * 从 `eventUrl` 里认 PR 号（`…/pulls/5803` 与旧形态 `…/pull/5803` 都认）。
 *
 * 与 `ci-pr-failure-issue.mjs` 的 `prIidFromUrl` 同一形状；这里不 import 它是为了
 * 让本模块只依赖「平台读数」三件（`cnb-fields` / `readout` / `attendance`），
 * 不牵进失败立案那一族的话术与写链。
 *
 * @param {unknown} url 平台给的 `eventUrl`
 * @returns {number | null} PR 号；认不出时 null
 */
export function prNumberFromEventUrl(url) {
  const m = /\/pulls?\/(?<pr>\d+)/.exec(String(url ?? ""));
  if (!m?.groups?.pr) {
    return null;
  }
  const n = Number(m.groups.pr);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * 在构建列表里认「本 PR 的那条平台池流水线」。
 *
 * 同一条 `pull_request` 事件下，`.cnb.yml` 现在有**两条**流水线：`质量门禁`（本格所在）
 * 与 `GitHub 镜像同步（平台池）`。列表里两者 `event` 相同、都指向同一个 `eventUrl`，
 * 分不开 —— 所以这里**不挑某一跑**，按新→旧逐跑读那一格：哪一跑有
 * `GitHub 镜像同步` 这一格、且念得出结论，就用哪一跑。两条流水线各跑各的，镜像是
 * 派发的那一条，读数取最新那次判断（`readMirrorCell` 已经按格名精确匹配）。
 *
 * @param {Array<Record<string, unknown>>} records 列表里的记录（新→旧）
 * @param {number} pr 本 PR 号
 * @returns {Array<string>} 候选 sn（新→旧）
 */
export function mirrorCandidateSns(records, pr) {
  const out = [];
  for (const rec of Array.isArray(records) ? records : []) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    if (prNumberFromEventUrl(rec?.eventUrl) !== pr) {
      continue;
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const sn = String(rec?.sn ?? "");
    if (sn !== "") {
      out.push(sn);
    }
  }
  return out;
}

/**
 * 「执行者不在场」的哨兵（ISSUE #6461）。
 *
 * 与「平台答了个空 / 没答」分开的**唯一**目的，是让日志念得出一句说得清的话 ——
 * 前者要做的动作是「把 `cnb` 装上」，后者是「查令牌 / 查端点 / 查读权」。
 * 两者在三态读数里都是 `unknown`、退码一个字不改（fail-closed 方向不动）。
 * 判据本身（`executorAbsent()` / `probeExecutorAbsent()`）在
 * `ci-ga-verdict-executor.mjs`，本族三处共用一份（§12.18）。
 */
const ABSENT = Symbol("cnb-absent");

/**
 * 读「本跑到底派发了没有」。**取不到读数不是错**（见模块头：那一档退化成照旧等）。
 *
 * @param {object} io
 * @param {((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null} [io.run] 执行者
 *   （缺省按检出根起 `cnb`）；显式传 null 时**不取证**，直接回 `null`
 * @param {string} io.slug 仓库路径
 * @param {number} io.pr 本 PR 号
 * @param {(line: string) => void} [io.log] 读数通道（只念，不改结论）
 * @param {Record<string, string | undefined>} [io.env] 进程环境（判 PR 档形态用；测试可注入）
 * @returns {{state: "dispatched" | "failed" | "unknown", shape: string, evidence: string,
 *   sn: string, note: string, absent?: boolean} | null} 三态读数（`null` = 没有执行者，
 *   不取证）；`unknown` 的 `note` 说清「为什么只能等下去」，`absent: true` 表示**执行者
 *   不在场**（`cnb` 起不来，ISSUE #6461）而不是「平台没答」
 */
export function readDispatchEvidence({ run, slug, pr, log = () => {}, env = {} }) {
  if (run === null || !Number.isInteger(pr) || pr <= 0) {
    return null;
  }
  const exec = run ?? makeRunner(DEFAULT_ROOT);
  /** @param {string} note @param {boolean} [absent] 是不是「执行者不在场」 @returns {{state: "unknown", shape: string, evidence: string, sn: string, note: string, absent?: boolean}} */
  const unknown = (note, absent = false) => ({
    state: /** @type {"unknown"} */ ("unknown"),
    shape: "",
    evidence: "",
    sn: "",
    note,
    ...(absent ? { absent: true } : {}),
  });
  /* PR 档恒无 `repo-cnb-history:r`（#3491 / #2551）⇒ 这一族列表查询一次都不发（ISSUE #6606）。
   * 此前这里每跑发两跳：`collectCandidateSns` 的候选翻页 + `readListDenied()` 那一记
   * 「是不是被读权挡回来」的再探。后者存在的唯一理由（#6477）是把「被读权挡回来」与
   * 「平台没答 / 应答坏掉」分开 —— 而在 PR 档这个分野由**事件形状**直接给定，不必再花一次
   * 请求去问同一件事。执行者不在场仍先判（#6461：装工具与换证据是两种下一步）。
   * 三态与退码一个字不改：仍是 `unknown`，照旧按预算等结论。 */
  if (prTokenLacksHistoryScope(env)) {
    if (probeExecutorAbsent(exec)) {
      return unknown(
        "这一格没有 `cnb` CLI（执行者不在场，不是平台没答）⇒ 无法判断派发发生没发生",
        true,
      );
    }
    return unknown(
      "这一跑是 PR 事件，注入的令牌按平台形态恒无 `repo-cnb-history:r`（结构性缺省，PR 档没有开关可改；" +
        "实测表与结论记在本模块头注）⇒ 本跑不发构建列表查询，无法判断派发发生没发生",
    );
  }
  /** 候选：本 PR 的 `pull_request` 构建，新→旧。 */
  const candidates = collectCandidateSns({ run: exec, pr, slug });
  if (candidates === ABSENT) {
    /* 执行者不在场（ISSUE #6461）：这一支此前与「平台没答」共用一句「`cnb` 不可用 /
     * 平台没答」，读者分不出该装工具还是该查令牌。话术分开，退码不动。 */
    return unknown(
      "这一格没有 `cnb` CLI（执行者不在场，不是平台没答）⇒ 无法判断派发发生没发生",
      true,
    );
  }
  if (candidates === null) {
    /* 这一支今天是线上最常见的那一形（ISSUE #6461 复核）：`cnb` **在**这台机器上
     * （同一份代码在本机读同一个仓库读得出构建列表），而这一格上 `cnb build …` 的应答
     * 读不成列表 —— PR 事件注入的 `CNB_TOKEN` 缺 `repo-cnb-history:r`（#3491），平台回
     * 403 / 空体，`cnbJson()` 一律折成 `null`。所以话术不许只写「平台没答」：它把读者
     * 指向「平台挂了」，而真正的下一动作是「换一条不依赖构建历史读权的证据」。
     * 「执行者不在场」（`ABSENT`）是另一支、已在上面分开。
     *
     * 再补一次**定向探针**（ISSUE #6477 复核那一跑）：上面那段是把「令牌缺枚读权」
     * 当成这一形的成因陈述，而不是**读数**。`readListDenied()` 真去看一眼应答里有没有
     * 403 形状，于是「被读权挡回来」与「平台没答 / 应答坏掉」在同一格日志里分得开。
     * 判据一个字不改：仍是 `unknown`，照旧按预算等（取证只是增益，读不到不许判红）。 */
    return unknown(
      readListDenied({ run: exec, pr, slug })
        ? "构建列表被读权挡回来了（403：PR 档令牌没有 `repo-cnb-history:r`）⇒ 无法判断派发发生没发生"
        : "构建列表读不成（这一格上 `cnb build …` 没有可用应答：令牌缺 `repo-cnb-history:r` 时平台回 403 / 空体）" +
            "⇒ 无法判断派发发生没发生",
    );
  }
  if (candidates.length === 0) {
    return unknown("构建列表里没有本 PR 的 pull_request 构建 ⇒ 无法判断派发发生没发生");
  }
  /** 逐跑读那一格：第一次读到明确结论就停（`present` / 任一失败形状）。 */
  for (const sn of candidates) {
    const cell = readMirrorCell(exec, slug, sn);
    if (cell.shape === "present") {
      return {
        state: "dispatched",
        shape: cell.shape,
        evidence: cell.evidence,
        sn,
        note: `镜像格 ${sn} 已推并已派发 ⇒ GA 侧会起跑，按预算等结论`,
      };
    }
    if (cell.shape === "no-cell" || cell.shape === "unreadable") {
      log(
        `[ga-readout] 取证：构建 ${sn} 上没有可读的镜像格读数（${cell.shape}${cell.evidence ? ` · ${cell.evidence}` : ""}）⇒ 继续往下翻`,
      );
      continue;
    }
    return {
      state: "failed",
      shape: cell.shape,
      evidence: cell.evidence,
      sn,
      note: `镜像格 ${sn} 的读数是「${cell.shape}」⇒ 派发没发生`,
    };
  }
  return unknown(
    `本 PR 的 ${candidates.length} 跑里都读不到镜像格的正文读数 ⇒ 无法判断派发发生没发生`,
  );
}

/**
 * 这一跳的「构建列表取不到」**是不是被读权挡回来的**（ISSUE #6477）。
 *
 * 与 {@link probeExecutorAbsent} 同一个位置、互补的一档：那一枚分的是「执行者不在场」，
 * 这一枚分的是「执行者在、但读权不在」—— 前者要装工具，后者要换证据（或补那枚在 PR
 * 事件上没有开关的读权，`#2551`）。两者在三态读数里都是 `unknown`、退码一个字不改。
 *
 * 判据是**一份应答**里有没有 403 形状，和 `ci-ga-verdict-status.mjs` 的 `isDenied()`
 * 同一口径（那天那一条只服务归属链，本模块此前只探了 ENOENT 那一半）。
 *
 * @param {{run: (cmd: string, args: string[]) => any, slug: string, pr: number}} io 执行者与目标
 * @returns {boolean} true ⇒ 平台用 403 回了这一跳
 */
function readListDenied({ run, slug, pr }) {
  if (!slug || !Number.isInteger(pr) || pr <= 0) {
    return false;
  }
  let res;
  try {
    res = run("cnb", [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--event",
      "pull_request",
      "--page",
      "1",
      "--page-size",
      "1",
      "-v",
    ]);
  } catch (error) {
    /* 探测自己坏掉不构成结论：证据不全不作恶（与 `probeExecutorAbsent` 同一条）。 */
    return /\b403\b|permission|forbidden|unauthor|not allowed/i.test(String(error));
  }
  /* 只读两个键、不做类型断言：执行者回执是 `any`，断言会被 lint 判成不安全断言。 */
  const stdout = res === null || typeof res !== "object" ? "" : String(res.stdout ?? "");
  const stderr = res === null || typeof res !== "object" ? "" : String(res.stderr ?? "");
  return /\b403\b|permission|forbidden|unauthor|not allowed/i.test(`${stdout}\n${stderr}`);
}

/**
 * 翻页取本 PR 的候选 sn（新→旧、去重保序）。
 *
 * @param {{run: (cmd: string, args: string[]) => any, slug: string, pr: number}} io
 * @returns {Array<string> | typeof ABSENT | null} 候选；执行者不在场时 {@link ABSENT}；
 *   其余取不到（平台没答 / 坏掉）时 null
 */
function collectCandidateSns({ run, slug, pr }) {
  /** @type {string[]} */
  const out = [];
  let sawPage = false;
  /* 「这一眼看的是执行者缺席」的那一枚（ISSUE #6461）：只要有一页的失败形状是
   * `ENOENT`，这一跳就不是「平台没答」，而是「这台机器上没有 cnb」。 */
  let absent = false;
  for (let page = 1; page <= EVIDENCE_MAX_PAGES; page += 1) {
    const res = cnbJson(run, [
      "build",
      "get-build-logs",
      "--repo",
      slug,
      "--event",
      "pull_request",
      "--page",
      String(page),
      "--page-size",
      String(EVIDENCE_PAGE_SIZE),
      "-v",
    ]);
    const list = res ? asArray(res.json) : null;
    if (!list) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
      absent = absent || probeExecutorAbsent(run);
      break;
    }
    sawPage = true;
    if (list.length === 0) {
      break;
    }
    for (const sn of mirrorCandidateSns(cnbRecords(list), pr)) {
      if (!out.includes(sn)) {
        out.push(sn);
      }
    }
    /* 找到过「本 PR 的构建」就够了：一条 PR 事件下两条流水线，它们的 createTime
     * 几乎同刻，翻下去的收益是零（更旧的页只会是更早的推送）。 */
    if (out.length > 0) {
      break;
    }
    if (list.length < EVIDENCE_PAGE_SIZE) {
      break;
    }
  }
  if (sawPage) {
    return out;
  }
  return absent ? ABSENT : null;
}

/**
 * 把三态读数折成一句给日志看的话（`--json` 那一档仍只吐机器读数，不走它）。
 *
 * @param {{state: "dispatched" | "failed" | "unknown", shape: string, evidence: string,
 *   sn: string, note: string, absent?: boolean}} evidence 取证读数（非 null；null 表示没取证，
 *   调用方自己跳过）
 * @returns {string[]} 逐行（含下一动作）
 */
export function renderDispatchEvidence(evidence) {
  if (evidence.state === "dispatched") {
    return [`[ga-readout] 取证：${evidence.note}`];
  }
  if (evidence.state === "failed") {
    return [
      `[ga-readout] 取证：${evidence.note}（形状=${evidence.shape}）`,
      ...(evidence.evidence ? [`[ga-readout]   镜像格原话：${evidence.evidence}`] : []),
      "[ga-readout] ⇒ 不再等 GA 结论：推送镜像失败时 GitHub 侧根本不会有 run，回调永远不会来；",
      "[ga-readout]   这种等的不是结果，是等一个不存在的东西（exit 2 = 没判过，不是判红）。",
      "[ga-readout]   下一动作：修镜像格那一跳（形状见 `pnpm check:mirror-attendance --hours 2 --json`），修好后重跑本 PR。",
    ];
  }
  /* 「执行者不在场」那一档要把**下一动作**说清（ISSUE #6461）：它与「平台没答」共用过
   * 同一句读数，而两者的下一步完全不同 —— 前者是装工具，后者才是查令牌 / 端点 / 读权。 */
  if (evidence.absent === true) {
    return [
      `[ga-readout] 取证：${evidence.note} ⇒ 照旧按预算等结论（不改任何结论）`,
      "[ga-readout]   下一动作：本格所在的容器/节点上没有 `cnb`（`.cnb/ci-image/Dockerfile` 里那句",
      "[ga-readout]   `npm install -g @cnbcool/cnb-cli` 只有吃这份镜像的流水线才有）。装上它之后再说。",
    ];
  }
  return [`[ga-readout] 取证：${evidence.note} ⇒ 照旧按预算等结论（不改任何结论）`];
}
