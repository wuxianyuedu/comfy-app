#!/usr/bin/env node
/**
 * `ci-ga-verdict-status.mjs` —— 本族 commit-status 的**读数与归属**（ISSUE #6240 / #6369）。
 *
 * ## 它替掉的是哪一段
 *
 * `ci-ga-verdict-readout.mjs` 长到 900 行硬闸（R5，`check-infra-file-size.cjs`）之前
 * 一直在做两件事：**读平台读数并归属到本跑**（纯函数、一输入一输出、可单独测），
 * 以及**站内短轮询 + 折退码 + 话术**（有网络、有墙钟、有预算）。两者变化方向不同 ——
 * 归属判据只因「平台把 status 写成什么形状」而变，轮询只因「等多久、怎么收工」而变 ——
 * 混在一份里时每加一条读数都要在同一个文件里挪一遍。拆开之后，回读格只 import 本层，
 * 本层不认识任何预算、退码与话术。
 *
 * ## 边界
 *
 * 本层**不发请求、不判红绿、不写日志**：它只把一份应答折成「本跑那一笔是谁 / 看见了
 * 但没入账的那几笔是谁」。归属只认一条能自证的证据 —— 那笔回调 build 自己绑的 sha
 * （status 项自带 `target_url`，认成 sn 之后回查得到）—— 因为 status 项自始至终没有
 * 「我属于哪张 PR」这个字段（#6240 已踩过，别再加第二个判据）。
 *
 * @module scripts/ci/ci-ga-verdict-status — 本族 commit-status 的读数与归属
 */
import path from "node:path";

import { asArray } from "../ship/ship-build.mjs";
import { cnbJson, makeRunner } from "../ship/ship-exec.mjs";

/** 回调/占位共用的 context 前缀（与 `CALLBACK_EVENT` 同源）。 */
export const STATUS_PREFIX = "cnb/api_trigger_ga_verdict";

/**
 * 「还没判完」的状态词（小写）。
 *
 * 这些档**没有结论可折**，处置是「继续等」—— 归属读没读到都不影响它（ISSUE #6372
 * 第四跑：本跑那笔 `state=pending` 被判成「认不出归属」，一秒收工、话术还指到补读权，
 * 而它该等的是那 70m 预算里本跑自己的结论）。
 */
const NON_TERMINAL_STATES = new Set(["", "pending", "running", "queued", "waiting"]);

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
export function field(value, key) {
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
 * @param {{payloadSha?: string, ownersRead?: boolean, ownersUnanswered?: Set<string>}} [evidence]
 *   认不出来时该怎么说 (ISSUE #6372 第三跑 / 第四跑)：`payloadSha` 是应答信封顶层的
 *   sha（本跑的预合并 sha，与这次请求同源），`ownersRead` 表示归属链**跑过**
 *   （哪怕是空表），`ownersUnanswered` 是**真发过请求、平台没给出可用记录**的那几串
 *   sn。三枚只服务 `unverified` 那一个读数，一律不参与「入不入账」的判定。
 *   `unattributedState` 是**不入账那一笔的终态**（别人的、或认不出归属的）：`state`
 *   折成空串时它仍留着原值，让读的人看得见「那个 error 是谁的」，又不许它冒充本跑的
 *   结论（#6422 第二跑）。
 * @returns {{present: boolean, state: string, rawState: string, unattributedState: string, context: string, sha: string, sn: string, updatedAt: string, others: Array<{context: string, state: string, sha: string, sn: string}>, unverified: boolean}}
 */
export function readCallbackStatus(payload, run = {}, owners = new Map(), evidence = {}) {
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
  /* 「这一笔认不出是谁的」= 归属表里**没有它的读数**，而本跑的预合并 sha 与归属链
   * **都问过**（#6372 第三跑的现场）：那一跑环 1 定向查、环 2 翻页全 403（PR 档令牌
   * 没有 `repo-cnb-history:r`，§3491），于是 `owners` 是空的；而 `#6240` 的安全边际
   * 把「认不出 ⇒ 照旧入账」当成了结论 —— 结果是**一笔来路不明的 status 直接判红**。
   *
   * 这与 `attributionLines` 对同一笔的读数**直接打架**：那边写的是「归属不可判：缺
   * sha 读数」，这边却折了红。认不出不是判据（读不出来 ≠ 它是本跑的），所以这一档
   * 与「别人的」同档：不入账、念清楚、退 `2`（fail-closed 拦合）。
   *
   * 只在**证据问过、而读不出来**时成立：本跑 sha 缺席、或归属链这一眼压根没问
   * （`ownersRead` 缺省 `true`，用例给假执行者时按「问过」算），一律保持从前的
   * 「照旧入账」—— 证据不全不许拿「我不知道」替读者判红。 */
  /* 「认不出」判的是**值**，不是键在不在：调用方会先把每串 sn 预付成空串（认过就不再
   * 翻列表的那份缓存），所以 `has()` 恒真 —— 拿它当判据等于这条判据永远不成立。
   *
   * 但「值是空的」还不够（ISSUE #6372 第四跑 `cnb-fmq-1k9b9qfsi` 现场）：归属链
   * 两环都跑了、都答了空，而本跑那一笔**明明是 `state=pending`**（未终态、该继续等
   * 那 70m 预算），却被判成「认不出归属」一秒收工，话术还把下一动作指到补读权 ——
   * `pending` 这一档从来不需要 sha 才能判：它没结论，等就是了。
   * 所以 `unverified` 只在**本笔已是终态候选**、且归属链**问过平台却没给出记录**
   * 时成立：两枚证据（`ownersUnanswered` 点名的 sn、或「一笔都没问成」这一整表缺席）
   * 任一在场即可。没问过（用例给假执行者 / 平台没答 / 本笔 pending）⇒ 保持从前的
   * 「照旧入账」，一个退码都不改。 */
  const ownerValue = latest === undefined ? "" : String(owners.get(latestSn) ?? "").trim();
  const ownerAsked =
    latestSn !== "" &&
    (evidence.ownersUnanswered?.has?.(latestSn) === true ||
      (evidence.ownersUnanswered === undefined && owners.size === 0));
  const unknownOwner = latest !== undefined && latestSn !== "" && ownerValue === "" && ownerAsked;
  /* 只有**已经报出终态**的那一笔才谈得上「认不出 ⇒ 不许折红」：`pending` / `running`
   * 这类本来就没有结论可折，它们的处置是「继续等」，与归属读没读到无关。 */
  const terminalish =
    latest !== undefined &&
    !NON_TERMINAL_STATES.has(
      String(field(latest, "state") ?? field(latest, "status") ?? "").toLowerCase(),
    );
  const mineKnown =
    String(run?.sha ?? "").trim() !== "" || String(evidence.payloadSha ?? "").trim() !== "";
  const unverified = unknownOwner && terminalish && mineKnown && evidence.ownersRead !== false;
  /* 「认不出」那一档的 `state` **不许借用别人的终态**（#6422 现场）：`unverified` 成立
   * 意味着入账的这一笔归属不可判，而它此刻的终态是 `failure` / `error` 还是 `success`，
   * 判定上**一律等于没判过**（退码 `2`）。此前的返回值把它的 `state` 原样带出去，于是
   * 同一份日志上下两行打架：
   *
   *     [ga-readout] cnb/api_trigger_ga_verdict：state=error ⇒ 还没判完（已等 4m / 预算 70m）
   *     [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**（读不出来 ≠ 它是本跑的）
   *
   * 上一行那个 `error` 读者只会读成「本跑判了红，只是没认出来」—— 而它其实**不是**
   * 结论（认不出 ⇒ 不入账，与「没有」同档）。第三跑那次的 `error` 甚至可能属于平台上
   * 另一笔回调。所以这一档把 `state` 折成空串：读数里没有结论，话术由
   * `unverifiedLines()` 单独说清。退码一个字不改（仍走 `verdictFromStatus` 的 `2`）。 */
  const rawState =
    latest === undefined
      ? ""
      : String(field(latest, "state") ?? field(latest, "status") ?? "").toLowerCase();
  /* 不入账那几笔（「别人的」「认不出是谁的」）的终态读数（#6422 第二跑现场）。这一档的
   * 日志曾经把 `others` 里**别人那几条**的终态念成「已入账这一笔的 state」：
   *
   *     [ga-readout] 不入账：平台上另一笔回调（build … 绑 sha=… · state=error）不是本跑的结论
   *     [ga-readout] cnb/api_trigger_ga_verdict：state=error ⇒ 还没判完（已等 3m / 预算 70m）
   *
   * 入账的那一笔当时根本没有 state（`latest` 缺席 / 未终态），那个 `error` 是别人那笔的。
   * 读的人只会读成「本跑判了红、只是没认出来」—— 被否证的是「这一条有结论」这件事，
   * 所以这一档的 `state` 折成空串，原值另放 `unattributedState`，话术仍由
   * `onlyOthersRun` / `unverified` 那两行单独说清。退码一个字不改。 */
  const unattributed = latest === undefined ? others.length > 0 || unverified : unverified;
  /* 同一条道理的两个来源：`unverified`（入账那笔认不出归属）与 `others` 非空且本笔
   * 缺席（看见的全是别人的）。两者都已在前面的分支里念过原值，这里只负责「不许冒充
   * 本跑的结论」。 */
  const state = unattributed ? "" : rawState;
  return {
    context: latest === undefined ? "" : String(field(latest, "context") ?? ""),
    others,
    present: latest !== undefined,
    sha: latestSn === "" ? "" : (owners.get(latestSn) ?? ""),
    sn: latestSn,
    unverified,
    /* 已入账那一条的**原始**终态。「这一笔跑完了没有 / 它送的是不是绿」仍然要它：
     * 未终态那一档要继续等、绿要放行（#6372 第四跑）。`state` 才是「折成三态」的
     * 那一份读数，判据仍走 `verdictFromStatus` 那一个出处。 */
    rawState,
    state,
    /* 「不入账那一笔的终态」（#6422 第二跑）：`state` 是折成三态那一份读数，这一枚
     * 让读的人仍看得见原值，又不让它冒充「本跑有结论」。 */
    unattributedState: unattributed
      ? latest === undefined
        ? (others[0]?.state ?? "")
        : rawState
      : "",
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
 *   log?: (line: string) => void, unanswered?: Set<string> | null}} io 执行者、仓库、要找的构建号
 *   `unanswered` 是**输出面**（ISSUE #6372 第四跑）：两环都问完仍没读到的 sn 逐个写进去，
 *   与「这张表里没有它的读数」分开 —— 只有它能支撑「认不出归属」那一档结论。
 * @returns {Map<string, string>} 构建号 → 那笔 build 绑的 sha（认不出的不进表）
 */
export function readCallbackOwners({
  run,
  slug,
  sns,
  maxPages = 3,
  pageSize = 100,
  log = () => {},
  unanswered = null,
}) {
  /** @type {Map<string, string>} */
  const owners = new Map();
  const wanted = new Set(sns.filter(Boolean));
  /* 仓库 slug 缺席 ⇒ 一次请求都不发：`cnb build get-build-logs --repo undefined` 只会
   * 换来一句平台错误，而那一形在读数上会被读成「问过、没答」（ISSUE #6372 第四跑那次
   * 复核就是这么差点读错的）。没问过就是没问过 —— 证据不全不作恶。 */
  if (run === null || wanted.size === 0 || !slug) {
    return owners;
  }
  /* 「问过平台、它没给」的构建号（ISSUE #6372 第四跑）：第四档原来的判据只有
   * 「值读回来是空的」，而**没问过**与**问过但没答**在读数上长得一模一样 ——
   * 于是本跑那笔 `state=pending`（明明未终态、该继续等）会被判成「认不出归属」
   * 一秒收工、还念着「补读权」。这一枚把两种缺席分开：它只收**真的发过请求、
   * 平台没给出可用记录**的 sn。取不到就不改判决（证据不全不作恶）。 */
  /** @type {Set<string>} */
  const asked = unanswered ?? new Set();
  const exec = run ?? makeRunner(path.resolve(import.meta.dirname, "../.."));
  /* 第一环：按构建号定向查（#6218）。一笔一条记录，平台支持按 `--sn` 收窄，
   * 于是这条链不再受「别的 PR 的回调把列表挤到三页之外」影响。查不到就落到下一环，
   * 不给新形态造新失败面 —— 只读、缺证据照旧入账。 */
  for (const sn of wanted) {
    const one = readOneCallbackBuild(exec, slug, sn);
    if (one === "") {
      asked.add(sn);
      continue;
    }
    owners.set(sn, one);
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
      /* 两环都问完仍没读到 ⇒ 这几笔是「问过、平台没给」，留给第四档判「认不出」。 */
      for (const sn of stillWanted()) {
        asked.add(sn);
      }
      break;
    }
    if (list.length === 0) {
      /* 同上：**答了空数组**与**取不到**是两个读数，而两者都是「问过、没给出记录」。
       * 现场那一形（#6372 第四跑）正是这一支：两环各答 `data: []`，日志里一行都没留 ——
       * 读的人分不出「没问过」与「问过没答」，而这两档的下一步完全不同。 */
      for (const sn of stillWanted()) {
        asked.add(sn);
      }
      log(
        `[ga-readout] 归属：平台答了空表（翻页 ${page} 页）⇒ 这几笔问过但没给出记录：` +
          `${stillWanted().join(", ") || "(无)"}（不等于「没问过」，见下一行结论）`,
      );
      break;
    }
    const pending = new Set(stillWanted());
    for (const rec of list) {
      const sn = String(rec?.sn ?? "");
      const sha = String(rec?.sha ?? "").trim();
      if (pending.has(sn) && sha !== "") {
        owners.set(sn, sha);
        asked.delete(sn);
      }
    }
    if (list.length < pageSize) {
      break;
    }
  }
  return owners;
}
