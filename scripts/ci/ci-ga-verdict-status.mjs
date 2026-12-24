#!/usr/bin/env node
/**
 * `ci-ga-verdict-status.mjs` —— 本族 commit-status 的**读数与归属**。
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
 * 「我属于哪张 PR」这个字段（ 已踩过，别再加第二个判据）。
 *
 * @module scripts/ci/ci-ga-verdict-status — 本族 commit-status 的读数与归属
 */
import path from "node:path";

import { asArray } from "../ship/ship-build.mjs";
import { cnbJson, makeRunner } from "../ship/ship-exec.mjs";
import { probeExecutorAbsent } from "./ci-ga-verdict-executor.mjs";
import { field, snOfTargetUrl, STATUS_PREFIX } from "./ci-ga-verdict-ids.mjs";
import { ownerOf } from "./ci-ga-verdict-owner.mjs";
import { callbackBuildDenied, readOneCallbackBuild } from "./ci-ga-verdict-probe.mjs";
/* 「这一跑的令牌恒读不到构建列表」的判据住在范围件里：PR 事件注入的
 * `CNB_TOKEN` 没有 `repo-cnb-history:r` 且没有开关 ⇒ 列表查询不必发出去。 */
import { prTokenLacksHistoryScope } from "./ci-token-scopes.mjs";
import { readCallbackStatus } from "./ci-ga-verdict-status-read.mjs";

/* 三份原样再导出，让既有 import（用例、`ci-ga-verdict-readout.mjs` 的转出口）逐字
 * 不变 —— 一份实现、多个出口（§12.18）：
 *   · 单笔定向探针住在 `ci-ga-verdict-probe.mjs`（R5 的 900 行硬闸拆出来的）；
 *   · 取值与认号原语住在 `ci-ga-verdict-ids.mjs`；
 *   · 「这一笔是谁的」那几层判据住在 `ci-ga-verdict-owner.mjs`。
 * `callbackSnOf` 跟着探针那一份走（它也是「按一笔问出来」的读数，该次现场）。 */
export { callbackBuildDenied, callbackSnOf, readOneCallbackBuild } from "./ci-ga-verdict-probe.mjs";
export {
  CALLBACK_STAGE_NAME,
  callbackBuildClockOf,
  callbackStageId,
  belongsToOtherRun,
  identityOfCallbackLog,
  identityReadingOfCallbackLog,
  ownerOf,
  prOfBuild,
} from "./ci-ga-verdict-owner.mjs";
export {
  field,
  pipelineIdOf,
  readRunShas,
  snOfTargetUrl,
  STATUS_PREFIX,
} from "./ci-ga-verdict-ids.mjs";

/**
 * 「归属链被读权挡回来了」这一枚读数。
 *
 * 它不是构建号 —— 它挂在 {@link readCallbackOwners} 的 `deniedOut` 那个输出面上，
 * 用来回答一个只有平台答得出来的问题：**这一眼是三环都问过、平台给了空表，还是
 * 三环全被 403 挡在门外**。两档在旧读法（`unanswered` 非空）上长得一模一样，而
 * 下一步完全不同：前者「问过没答」，后者这条路**走不通**（PR 档令牌没有
 * `repo-cnb-history:r`，；这枚读权在 PR 事件上也没有开关可改，）。
 *
 * 前者的旧处置是「认不出归属 ⇒ 一眼收工退 2」—— 换成后者就是**拿读权的缺席替 GA
 * 抢答**（ 第四跑同一个错、只是从「pending 抢答」换成了「403 抢答」）。
 */
export const DENIED_MARK = "(denied)";

/**
 * 「这一跳的执行者不在场」：与 {@link DENIED_MARK} 同一个输出面，
 * 回答的是再前一步的问题 —— 那些 403 与空表，是「有 `cnb` 但没读权」，还是**这台
 * 机器上根本没有 `cnb`**？后者的下一步不是补读权、也不是等预算，是把它装上。
 * 两种缺席在旧读数上长得一样（都只剩「取不到」），读者会被指去查错的方向。
 */
export const ABSENT_MARK = "(absent)";

/**
 * 回调流水线里那一格的名字（`.cnb.yml` 的 `api_trigger_ga_verdict` 段）。
 *
 * `get-build-stage` 要的是**格 id**（`stage-0`），不是名字 —— 而那条流水线只有一格
 * 自定义 stage（`prepare` / `stage-0` / `beforeEnd` / `debugDetection` / `end`），
 * 所以按名字在 `get-build-status` 的 `stages[]` 里认 id，认不出时退回 `stage-0`
 * （现场实测的那一格）。
 */
/**
 * 「还没判完」的状态词（小写）。
 *
 * 这些档没有结论可折，处置是继续等；归属读没读到都不影响它。
 */

export { readCallbackStatus };

/**
 * 把应答里本族 status 的 `target_url` 摊成 sn 清单（去重、保序）。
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
 * 认「这一族 status 各自绑在哪笔 sha 上」。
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
 * **先按构建号定向查，再翻页**：平台支持
 * `get-build-logs --sn <构建号>`，一笔一条记录、带 `sha`。轮询按本 PR 各自的
 * `target_url` 去问，天然只碰这一张 PR 的回调，不必与别的 PR 争那三页列表 ——
 * 而列表那一档**结构上够不着老 PR 的回调**（每条 PR 都派发、列表按创建时间倒序，
 * 老 PR 的回调会被别的 PR 的回调挤到三页之外），届时「证据取不到 ⇒ 照旧入账」
 * 这条安全边际会被一条**旧 PR 的、不属于本跑的**旧判决填满，本跑就去等一个
 * 它永远等得到的绿 —— 归属判据在最该生效的那一格上反而失效。所以定向查是主路，
 * 翻页只留作「这一笔定向查没答」的兜底。
 *
 * **另一端：按本跑预合并 sha 定向枚举**。前面那几环都从 status 项的
 * `target_url` 起头，而那份链接在平台应答里**不是必有的** —— 现场（PR  ·
 * `cnb-kmv-1k9dcjcni`）那几条 status 一个 `target_url` 都没有，于是「一笔都问不出去」，
 * 本跑自己那笔 `failure` 被念成「没判过」。可是**回调 build 自己就绑着本跑的预合并
 * sha**（`build get-build-logs --sha <预合并 sha> --event api_trigger_ga_verdict`
 * 实测直接命中一条记录，带 `title` 里的 `(#<PR号>)`）—— 这条最短的路从没被走过。
 * 它不依赖 `target_url`，只要调用方递得进本跑 sha。
 * 只读、认不出照旧不作恶（与另几环同一条安全边际）。
 * ⚠️ 此前这一句写着「也不依赖列表翻页的 PR 档读权」—— **不成立**：
 * 它走的是同一个 `build get-build-logs` 端点，只是多带一枚 `--sha` 过滤，要的还是
 * `repo-cnb-history:r`；PR 档同样 403。于是 PR 档上环 3 与环 2/4 一起不发（见下面那段守卫）。
 *
 * @param {{run: ((cmd: string, args: string[]) => import("../ship/ship-exec.mjs").ExecResult) | null,
 *   slug: string, sns: string[], mergeSha?: string, maxPages?: number, pageSize?: number,
 *   log?: (line: string) => void, unanswered?: Set<string> | null,
 *   deniedOut?: Set<string> | null, env?: Record<string, string | undefined>}} io
 *   执行者、仓库、要找的构建号
 *   （`mergeSha` 是本跑的预合并 sha，第三环用它定向枚举；缺席时第三环不发请求）
 *   `unanswered` 是**输出面**：两环都问完仍没读到的 sn 逐个写进去，
 *   与「这张表里没有它的读数」分开 —— 只有它能支撑「认不出归属」那一档结论。
 *   `deniedOut` 也是**输出面**：三环里有任何一环被读权挡回来（403）、
 *   或 PR 档根本不必发出去（）时，往里写 {@link DENIED_MARK} ——
 *   这一档是「这条路走不通」，不是「问过没答」。
 *   `env` 只用来判档位（{@link prTokenLacksHistoryScope}）；缺省空对象 = 非 PR 档。
 * @returns {Map<string, {sha: string, title: string, eventUrl: string, pr: string}>}
 *   构建号 → 那笔 build 的归属读数（认不出的不进表；有读数但没 sha 的仍进表 ——
 *   它的 `title` 里可能带着 PR 号，那才是 该次现场 之后的主证据）
 */
export function readCallbackOwners({
  run,
  slug,
  sns,
  mergeSha = "",
  maxPages = 3,
  pageSize = 100,
  log = () => {},
  unanswered = null,
  deniedOut = null,
  /* 缺省**不读宿主环境**（与 `readCallbackOwners` 其余注入面同口径）：档位由调用方给定，
   * 线上是回读格那份 `io.env ?? process.env`，用例注入假 env。 */
  env = {},
}) {
  /** @type {Map<string, {sha: string, title: string, eventUrl: string, pr: string}>} */
  const owners = new Map();
  /* 「这一眼到底问没问出去」：三环若**一笔请求都没发出去**（执行者
   * 本身缺席 / slug 缺席），那是「没问过」，不许被读成「问过、平台没给」—— 后者
   * 是「认不出归属」那一档的前提，前者只是证据不全。 */
  const asked = /** @type {Set<string>} */ (unanswered ?? new Set());
  /* 读权被拒的当场读数：PR 档令牌没有 `repo-cnb-history:r`（），
   * 三条入口一律 403。这一档**不是**「平台答了空表」，而是「这条路根本走不通」——
   * 回读格据此**不许**提前收工（读权缺席 ≠ 本跑的回调不会来），也据此把话术从
   * 「补读权」换成走得通的那条路。 */
  let denied = false;
  /** @param {unknown} result 执行者回执 / 人读错误 @returns {string} 全部文本 */
  const execText = (result) => {
    if (typeof result === "string") {
      return result;
    }
    if (result === null || typeof result !== "object") {
      return "";
    }
    const { stdout, stderr } = /** @type {{stdout?: unknown, stderr?: unknown}} */ (result);
    return `${String(stdout ?? "")}\n${String(stderr ?? "")}`;
  };
  /** @param {unknown} result 执行者回执 / 人读错误 @returns {boolean} 是不是读权被拒 */
  const isDenied = (result) =>
    /\b403\b|permission|forbidden|unauthor|not allowed/i.test(execText(result));
  /* 「执行者不在场」：`cnb` 不在 PATH 上时三环全部落进「取不到」，
   * 与「平台没答」同形 —— 分开它是因为下一步完全不同（装工具 vs 换证据 / 补读权）。
   * 判据住在 `ci-ga-verdict-executor.mjs`，与取证 / 回读格共用一份（§12.18）。 */
  let absent = false;
  const wanted = new Set(sns.filter(Boolean));
  /* 仓库 slug 缺席 ⇒ 一次请求都不发：`cnb build get-build-logs --repo undefined` 只会
   * 换来一句平台错误，而那一形在读数上会被读成「问过、没答」。没问过就是没问过 —— 证据不全不作恶。 */
  /* `wanted` 为空也可以往下走：平台那份 status 项可能一个 `target_url`
   * 都没有，于是「从链接认构建号」的输入本身缺席 —— 而按本跑 sha 定向枚举那一段
   * 恰恰不需要 sn，它是这一形下唯一的归属证据。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  if (run === null || (wanted.size === 0 && String(mergeSha ?? "").trim() === "") || !slug) {
    return owners;
  }
  /* 「问过平台、它没给」的构建号：第四档原来的判据只有
   * 「值读回来是空的」，而**没问过**与**问过但没答**在读数上长得一模一样 ——
   * 于是本跑那笔 `state=pending`（明明未终态、该继续等）会被判成「认不出归属」
   * 一秒收工、还念着「补读权」。这一枚把两种缺席分开：它只收**真的发过请求、
   * 平台没给出可用记录**的 sn。取不到就不改判决（证据不全不作恶）。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const exec = run ?? makeRunner(path.resolve(import.meta.dirname, "../.."));
  /* 环 1：按构建号定向查（）。一笔一条记录，平台支持按 `--sn` 收窄，
   * 于是这条链不再受「别的 PR 的回调把列表挤到三页之外」影响。查不到就落到下一环，
   * 不给新形态造新失败面 —— 只读、缺证据照旧入账。 */
  for (const sn of wanted) {
    const one = readOneCallbackBuild(exec, slug, sn);
    if (one.sha === "" && one.pr === "") {
      /* 读权被拒与「答了空表」分开记：前者不是证据缺席，是这条路
       * 走不通 —— 只有后者撑得起「认不出归属」那一档结论。 */
      denied = denied || callbackBuildDenied(exec, slug, sn);
      /* 再往上一层：这一笔压根没发出去（`cnb` 不在场，该次现场）。 */
      absent = probeExecutorAbsent(exec);
      asked.add(sn);
      continue;
    }
    /* 认出来了，但**记录里没有 sha**：那枚「问过没答」的读数得留着 ——
     * `readCallbackStatus` 的「认得出、只是缺 sha」那一档靠它（`ownerAsked`）把
     * 「认得出」与「根本没记录」分开。扫掉它这一笔就会退回「认不出」，把一条本跑的
     * 终态念成来路不明（PR  · `cnb-9kj-1k9fvtout5` 现场）。 */
    if (one.sha === "") {
      asked.add(sn);
    }
    owners.set(sn, one);
  }
  /** 还没认出归属的那几笔（三环共用一份判据，别各算一份）。 */
  const stillWanted = () => [...wanted].filter((sn) => !owners.has(sn));
  /* 输出面交回调用方（三环与「PR 档一次都不发」那一支**共用同一份**，§12.20）。
   *
   * 读权被拒这一枚交回调用方：它不是「认不出」，是「这条路走不通」，
   * 回读格据此不许提前收工、也不许把「补读权」印成下一动作。挂在 `unanswered` 那个
   * 同一个输出面上（同为 Set，非空即「这一眼问过」），判据只有一处出处。
   * 执行者不在场也交回调用方：它比 403 更前面一层 —— 前者是
   * 「换条证据、补读权」的事，后者是「把 cnb 装上」的事，日志里要说得出是哪一种。 */
  const finish = () => {
    if (denied) {
      deniedOut?.add(DENIED_MARK);
    }
    if (absent) {
      deniedOut?.add(ABSENT_MARK);
    }
    return owners;
  };
  /* 环 3 与环 2/4 是**列表**查询（`build get-build-logs` 不带 `--sn`），而 PR 事件注入的
   * 那枚令牌恒无 `repo-cnb-history:r`（）且这一档没有开关（）⇒ 一次都不发
   * 。落进与「被 403 挡回来」
   * **完全相同**的输出面 —— `denied` 置位（「这条路走不通」≠「问过没答」，回读格据此不许提前
   * 收工）、stillWanted 逐个记「问过没答」，判决一个字不改。执行者不在场仍单独分开
   * （：装工具与换证据是两种下一步）。环 1 那条 `--sn` 定向查**照发**：它是
   * 之后剩下的另一条归属路，本单不收它 —— 而它在 CI 里读成骨架（`data=errcode,errmsg`）
   * 正是  在追的那件事，不在这里顺手判。 */
  if (prTokenLacksHistoryScope(env)) {
    absent = probeExecutorAbsent(exec);
    /* 这条缺席**每轮都会走到**（归属链在轮询里，该次现场：线上 5m46s 那一跑念了约 30 遍）。
     * 不新造去重机制 —— 直接借本格已有的输出面：`finish()` 要往 `deniedOut` 里置的那枚标记
     * 第一轮就置进去了，之后每一轮看见它已在 ⇒ 闭嘴。判决面（`denied` / `asked`）照旧每轮一样，
     * 与 `readout` 里 `seenOthers` 那枚是同一个道理（同一读数每 10s 一遍会淹掉日志）。 */
    const said = deniedOut?.has(absent ? ABSENT_MARK : DENIED_MARK) ?? false;
    if (!said) {
      log(
        absent
          ? "[ga-readout] 归属：这台机器上没有 `cnb`（执行者不在场）⇒ 归属链一条都发不出去（照旧入账，不改判决）"
          : "[ga-readout] 归属：PR 档令牌恒无 `repo-cnb-history:r` ⇒ 一次构建列表查询都不发，归属走剩余两路（照旧入账，不改判决）",
      );
    }
    if (!absent) {
      denied = true;
      for (const sn of stillWanted()) {
        asked.add(sn);
      }
    }
    return finish();
  }
  /* 环 3：按本跑的预合并 sha 定向枚举。前两环都要 status 项的
   * `target_url` 起头，而平台并非总给那个链接（ 现场一条都没有）；回调 build
   * 自己绑的正是本跑预合并 sha，按它问一次就把「本跑那一笔是谁」直接读了出来。
   * 只认 `--sha` 命中的那几笔；问不到（没答 / 空表 / 坏掉）一个字不改，照旧落回
   * 「证据缺席 ⇒ 照旧入账」那条安全边际。 */
  const shaKey = mergeSha.trim();
  if (shaKey !== "") {
    let res;
    try {
      res = cnbJson(exec, [
        "build",
        "get-build-logs",
        "--repo",
        slug,
        "--event",
        "api_trigger_ga_verdict",
        "--sha",
        shaKey,
        "-v",
      ]);
      denied = denied || isDenied(execText(res));
    } catch (error) {
      /* 这一环坏掉不构成结论：另两环照旧跑。读权被拒要单独记下来。 */
      denied = denied || isDenied(String(error));
      res = null;
    }
    absent = probeExecutorAbsent(exec);
    const bySha = res ? asArray(res.json) : null;
    if (bySha) {
      /* 这一环**按本跑预合并 sha 收窄过**，命中的那几笔本来就是本跑的：即使它自报了
       * 别的号（`title` 里那串 `(#N)` 是 PR 标题自带的指代，不等于它属于哪张 PR），
       * 也不能让它掉出归属表 —— 掉了就退回「证据缺席 ⇒ 照旧入账」，一串别人的号
       * 反而变成折红的理由。收窄在前、认亲在后，这一环只负责「是谁」不负责「属于谁」。 */
      /* 这一环按本跑 sha 收窄过：命中的每一笔都记进表（没有要先「在 wanted 里」这个
       * 前提 —— `target_url` 缺席时 `wanted` 本来就是空的）。 */
      for (const rec of bySha) {
        const sn = String(rec?.sn ?? "");
        if (sn === "") {
          continue;
        }
        owners.set(sn, ownerOf(rec ?? {}));
        asked.delete(sn);
      }
    }
  }
  /* 环 2 / 环 4：另几环都没认出来的那几笔，退回按事件翻页（改动前的老路径）。 */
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
    denied = denied || isDenied(res);
    absent = probeExecutorAbsent(exec);
    const list = res ? asArray(res.json) : null;
    if (!list) {
      log(
        absent
          ? "[ga-readout] 归属：这台机器上没有 `cnb`（执行者不在场）⇒ 归属链一条都发不出去（照旧入账，不改判决）"
          : "[ga-readout] 归属：回调构建列表读不成（令牌缺 `repo-cnb-history:r` 时平台回 403 / 空体，见 ）" +
              "⇒ 归户证据缺席（照旧入账，不改判决）",
      );
      /* 各环都问完仍没读到 ⇒ 这几笔是「问过、平台没给」，留给第四档判「认不出」。 */
      for (const sn of stillWanted()) {
        asked.add(sn);
      }
      break;
    }
    if (list.length === 0) {
      /* 同上：**答了空数组**与**取不到**是两个读数，而两者都是「问过、没给出记录」。
       * 现场那一形（ 第四跑）正是这一支：两环各答 `data: []`，日志里一行都没留 ——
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
      const one = ownerOf(rec ?? {});
      if (pending.has(sn) && (one.sha !== "" || one.pr !== "")) {
        owners.set(sn, one);
        asked.delete(sn);
      }
    }
    if (list.length < pageSize) {
      break;
    }
  }
  return finish();
}
