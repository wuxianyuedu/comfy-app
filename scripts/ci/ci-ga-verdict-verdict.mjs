#!/usr/bin/env node
/**
 * `ci-ga-verdict-verdict.mjs` —— 回读格「收工时念哪几句」那一档的**纯话术装配**
 * （ISSUE #6472 拆件）。
 *
 * ## 为什么单独一份
 *
 * `ci-ga-verdict-readout.mjs` 里装的是**轮询**（发请求、读应答、更新缓存），而这一段是
 * **声明层**：每多一种「这一笔认不认得出来」的形态，这里就多一行分支，而轮询那一段
 * 一个字都不用动。混在一份里时，后者会先把前者推到 `check-infra-file-size.cjs` 的
 * 900 行硬闸上（R5，无基线可登记）。
 *
 * ## 判据一个字都不在这里
 *
 * 每一枚布尔都由调用方从 `ci-ga-verdict-status.mjs` 的读数里折好再传进来；本模块只
 * 把「已经判完的几枚布尔」折成句子与人读那一行。退码仍走 `CODE` 那一个出口。
 *
 * @module scripts/ci/ci-ga-verdict-verdict — 收工话术装配
 */
import { onlyOthersRun, unverifiedStatus } from "./ci-ga-verdict-fold.mjs";
import { CODE } from "./ci-github-mirror-push.mjs";
import {
  absentLines,
  notOursLines,
  otherRunLines,
  ownerShaMissingLines,
  ownersDeniedLines,
  unrecognizedTerminalLines,
  unverifiedLines,
} from "./ci-ga-verdict-hints.mjs";

/**
 * 收工口那三段话术出口的签名（`@typedef` 而不是逐枚写在内联类型里）：
 * `attributionLines` 是归属读数、`greenCredentialLines` 是绿档凭据、`errorLogsHint`
 * 是判红提示，三者都**零档或一档**入参、交一组待念的句子。写成别名是因为内联
 * 类型里那几枚签名会变成多行英文注释（§12.4.6 的硬闸），而类型本身在代码里
 * 已有出处，不必在注释里再抄一份。
 *
 * @typedef {(...args: any[]) => string[]} Fn 交一组待念句子的话术出口
 */

/**
 * 收工口那几枚布尔：**这一跑该不该现在退出**与**为什么**（ISSUE #6496 从回读格搬来）。
 *
 * ## 为什么住在这里
 *
 * 它们是 `status` 读数的**声明层折法**（一枚读数折一枚布尔），既不读平台、也不改退码；
 * 与 {@link finishHints} 是同一份读数的两个消费面（一个折布尔、一个折句子）。此前它们
 * 挤在回读格的轮询函数里，把那份文件顶到了全规则档 `max-lines` 的余量上（ISSUE #6491
 * 现场：402 / 400，任何 PR 的 GA lint 格都红在这上面），而轮询链一行都不需要动。
 *
 * ## 判据一个字都不在这里新立
 *
 * 三态的唯一出处仍是 `verdictFromStatus`（`code` 由调用方传来）；这里只回答「还等不等」。
 *
 * @param {{status: any, code: number, deadline: number, at: number}} io 读数与已折好的值
 *   （`at` 是**这一眼的时刻**，调用方的时钟读数）
 * @returns {{codeWithOwner: number, denyEarly: boolean,
 *   ownersUnreachable: boolean, ownerShaMissing: boolean, terminalUnknown: boolean,
 *   terminalUnreachable: boolean, ownerIdentifiedBySelfReport: boolean,
 *   otherRun: boolean, stop: boolean}} 收工判定那一组读数（`stop` 即「现在退出」）
 */
export function stopDecision({ status, code, deadline, at }) {
  /* 「认不出」也是**提前收工**那一支（ISSUE #6372）：本跑 sha 与归属链都问过、
   * 什么都没读回来 ⇒ 再等一眼也还是同一个空表，等满 70m 不会把读权等出来。 */
  const notVerifiable = unverifiedStatus(status);
  /* 归属链的缺席分两个方向，**收工判定要一起看**（ISSUE #6477）：
   *   · `denied`（403）—— 读完 ISSUE #6452 那一轮之后，这一支**不再**提前收工；
   *   · `absent`（`cnb` 不在 PATH）与 `denied` 同类：都是「这条路结构性地走不通」。
   * 而本笔一旦**已是终态**，等下去的唯一指望就是「归属读数下一眼答出来」——
   * 结构性缺席下那件事不会发生 ⇒ 收工。
   *
   * ⚠️ 两支都**不复述**「本笔已是终态」这一枚：`unverifiedStatus()` 自己只在
   * 「跑完了、且折出来的不是绿」时成立（`ci-ga-verdict-fold.mjs` 那一段），所以
   * 「没终态 ⇒ 这两个出口都不成立」是**同一条判据的两半**，不是巧合。ISSUE #6496
   * 那条口径纠正最后收在这里：不在调用点补一枚 `pending` —— 补了会把
   * `deniedEarly` 这个**独立出口**在 `state=pending` 时也关掉（实测：`_1k980ruo0`
   * 那一形从「一眼收工」变成走满预算），那是把判据改严到错的一侧。 */
  const denyEarly = notVerifiable && status.denied !== true;
  const ownersUnreachable = notVerifiable && (status.absent === true || status.denied === true);
  /* 本笔**已经报出终态**（ISSUE #6477 的收工口）。
   *
   * 收工依据只有一句：**再等下去不会有新读数**。平台已经对这一笔报了终态，
   * status 不会因为多等 70m 而改变 —— 变的只可能是归属读数，而归属读数在两种
   * **结构性**缺席下永远到不了：`absent`（`cnb` 不在 PATH）/ `denied`（403，
   * PR 档令牌没有 `repo-cnb-history:r`，#3491，且 #2551 记过没有开关可改）。
   * 其余缺席（问过、平台没给出记录）不在这一档：下一眼可能就答了，照旧等满预算。 */
  /* ⚠️ 这一支**不挂在 `unverified` 上**：它只问「本笔终态了吗」+「归属还读得出来吗」，
   * 与「归属表全空」那两条互补（ISSUE #6477 复核那一跑的现场：`unverified` 是假的、
   * 一条判据都没接上，预算被走满 70m）。 */
  /* ⚠️ 但「自报身份这条路还读得到东西」时**不算**结构性不到（ISSUE #6493 现场）：
   * 线上 PR #6487 · 回读格 `cnb-1nj-1k9gd264g` 那一跑终态 + 全 403，按这一档 6m13s
   * 就收工退了 2 —— 而回调 build `cnb-294-1k9gdda6d` 当时**还在排队**，「自报身份」
   * 那一跳读回的是骨架；等它跑完，同一格有 89 行、第 86 行就是
   * `callback self sha=f1b467b4… pr=6487`。那一刻的 `no-content` 是「还没写上去」，
   * 不是「永远读不到」—— 拿它替 GA 抢答正是 ISSUE #6452 记过的那个错。
   *
   * **这一枚守的是哪两支**（ISSUE #6496 的口径纠正）：`(no-content)` 与 `(denied)`
   * 都只说明「这一眼没读到那一格」，两支下一步都是**等下一次读**，所以两枚都认。
   * 旧写法只认 `(no-content)`，现场那次读落在 `(denied)`（`cnbJson` 取不到内容回
   * `null`，`refusedReading()` 再问一次撞到 403）⇒ 护栏空转。
   *
   * 它的位置也一并纠正（ISSUE #6496）：旧写法挂在 `terminalUnreachable` 那一条上，
   * 而那条路**永远轮不到**它 —— 逐形枚举过（见单子正文那张表），更早的出口总会先接上。
   * 护栏该去的是 403 那一侧真正的出口，也就是上面两支；`terminalUnreachable` 上不再写。 */
  /* 「本笔已是终态、而我不认识它」也是**提前收工**那一支（ISSUE #6477）：现场
   * （PR #6466 · `cnb-tvv-1k9fpk6im`）本跑 sha 三个来源全空 ⇒ `unverified` 恒假
   * ⇒ 这笔 `state=error` 的终态回调既折不成红也收不了工，70m 预算被一眼一眼走满。 */
  const terminalUnknown = status.unrecognizedTerminal === true;
  /* 「认得出是本跑的、只是它绑的 sha 读不到」（ISSUE #6472）：与上一档**同一类收工
   * 依据**（本笔已是终态 ⇒ 再等也还是同一行读数），但成因与下一动作完全不同 ——
   * PR #6466 现场（`cnb-9kj-1k9fvtout5`）那一跑：记录读到了、`title` 里自报
   * `(#6466)`，而记录上没有 sha 字段。话术必须先于「认不出」那一档念。 */
  const ownerShaMissing = status.ownerShaMissing === true;
  /* 「认出来了、只是少一枚 sha」这一形**也可能来自回调自报身份**（ISSUE #6472 ·
   * PR #6466 · `cnb-mn8-1k9g13fft` 现场）：三环全 403、`owners` 为空，而
   * `identityOfCallbackLog` 从回调自己的日志里读出了 `callback sha=d1e56e95 pr=6466`。
   * 那一跑 `ownerValue` 于是非空、`unverified` 为假，而 `unverifiedUnreachable` 仍为真
   * —— 收工是对的，可话术会走 `ownersDeniedLines`，念成「本跑那一笔**认不出归属**」，
   * 与已经认出来的事实打架。这一枚把「已经认出、只是缺一枚对号证据」分出来。 */
  const ownerIdentifiedBySelfReport =
    status.present === true && status.unverified !== true && status.pr !== "";
  /* 「看见的那一笔**认得出不是本跑的**」这一档（现场 PR #6466 · `cnb-6fk-1k9g1p35t`）：
   * 缺的不是读权、也不是 sha 读数，而是**本跑自己的那笔回调还没送到** —— 指着
   * 「补读权 / 送 `GA_CALLBACK_SHA`」是错的下一步。只在**本跑这一笔一个都没入账**时成立。 */
  const otherRun = status.others.length > 0 && status.present !== true;
  /* 认得出归属、只是读不到它绑的 sha ⇒ **同一类收工依据、不是「认不出」**（ISSUE #6472）：
   * 三态的唯一出处仍是 `verdictFromStatus`，这里只把「归属读数不全」那一档降回没结论。 */
  const codeWithOwner = ownerShaMissing ? CODE.NO_FACT : code;
  /* 「只属于别人」是**提前收工**那一支（#6372）：再等也等不到「本跑的回调变成它」。 */
  const stop =
    onlyOthersRun(status) ||
    denyEarly ||
    terminalUnknown ||
    terminalUnreachableOf(status, code) ||
    ownersUnreachable ||
    ownerShaMissing ||
    codeWithOwner !== CODE.NO_FACT ||
    at >= deadline;
  return {
    codeWithOwner,
    denyEarly,
    otherRun,
    ownerIdentifiedBySelfReport,
    ownerShaMissing,
    ownersUnreachable,
    stop,
    terminalUnknown,
    terminalUnreachable: terminalUnreachableOf(status, code),
  };
}

/**
 * 「回调已经落终态，而落终态之后还没为『自报身份』那一格重读过」（ISSUE #6510）。
 *
 * ## 它守的是哪一格
 *
 * `stopDecision()` 只看**这一眼**的读数，而回调刚落终态时，「自报身份」要读的那一格可能
 * **正好在这一眼之后**才写完（PR #6499 三跑都是这一形：收工那一读是骨架，9.8s 后同一格
 * 89 行、第 86 行就是 `[ga-verdict] callback self sha=… pr=6499`）。在没有这一枚之前，
 * 那一刻的收工等于把整跑唯一不要构建历史读权的归属证据停在「还没写上去」上。
 *
 * ## 它不改任何判决
 *
 * 成立时调用方只做一件事：**再读一次**那一格，然后走**同一条**收工判定 —— 认不出仍是
 * `2`（fail-closed 拦合），落终态也不把预算走满（只多一次读，不等下一拍）。
 *
 * ## 只认骨架，且只读一次
 *
 * 骨架的两种成因都算（已过清理期 / 判定格还没写到）—— 两者的下一动作本来就要靠这一读
 * 分开念。认得出、读权被挡（下一动作是换证据）都不重读：再读一次不会变出正文。
 * `done` 落盘之后这一跑再也不会重读，所以「终态 + 骨架」也走不完 70m 预算。
 *
 * @param {{status: any, stop: {stop: boolean}, at: {mark?: string, pending?: boolean},
 *   done: boolean}} io 读数与已折好的收工结论
 * @returns {boolean} true ⇒ 收工之前先补一次终态后的重读
 */
export function terminalLookPending({ status, stop, at, done }) {
  if (done || stop.stop !== true) {
    return false;
  }
  /* 终态那一枚取自 status 原样读数（`readCallbackStatus` 的输出面），不在这里重折 ——
   * `stopDecision()` 用的是同一枚（`status.terminal`）。 */
  return status.terminal === true && at.pending === true;
}

/**
 * 「本笔终态 + 归属链结构性读不到」那一枚（ISSUE #6477）。
 *
 * 收工依据与 `unverifiedUnreachable` 同一句（再等也不会有新读数），但**不要求归属表
 * 全空**：`verdictFromStatus` 仍给出 `NO_FACT` 时成立。`identityStillPossible` 那条
 * 护栏已挪去 `denyEarly` / `ownersUnreachable` 两支（ISSUE #6496：挂在这一条上永远
 * 轮不到它，逐形枚举见单子正文那张表）。
 *
 * @param {any} status `readCallbackStatus()` 的读数
 * @param {number} code 已折出的码
 * @returns {boolean} true ⇒ 这一档成立
 */
function terminalUnreachableOf(status, code) {
  return (
    status.present &&
    status.terminal === true &&
    code === CODE.NO_FACT &&
    (status.absent === true || status.denied === true)
  );
}

/**
 * 终局那一行：说清「**这一笔**状态是什么、我据此判了什么」。
 *
 * `state=error` 明明是终态，旧话术却一律写「还没判完」—— 读者只会以为循环没退出。
 * 真正没判的是**归属**（各档的下一动作由 `finishHints` 分开念），状态本身是判得出的。
 *
 * @param {{status: any, codeWithOwner: number, waited: string, prefix: string}} io 读数与已折好的值
 * @returns {string} 人读那一行
 */
export function finishLine({ status, codeWithOwner, waited, prefix }) {
  if (!status.present) {
    const extra =
      status.others.length > 0 ? "；平台上另有一笔回调，但那不是本跑的（已按 sha 归户排除）" : "";
    return `${prefix}：status 缺席 ⇒ GA 还没送回结论（${waited}）${extra}`;
  }
  const verdict =
    codeWithOwner === CODE.OK
      ? "绿"
      : codeWithOwner === CODE.FAIL
        ? "红"
        : status.terminal === true
          ? `这一笔没有可用判决（已是终态，${waited}）`
          : `这一笔没有可用判决（${waited}）`;
  return `${prefix}：state=${status.state || "(空)"} ⇒ ${verdict}`;
}

/**
 * 「为什么收工、下一动作是什么」那几段人读读数。
 *
 * 逐条按**成因**分开念（ISSUE #6372 / #6452 / #6461 / #6472）：认不出归属、认得出但
 * 缺一枚对号证据（sha）、执行者缺席、读权被拒、只属于别人 —— 五档的下一动作各不相同，
 * 合成一句就等于把读者指向错的修复面。
 *
 * `identityMark` 是「回调自报身份」那条出路这一跑的缺席形态（ISSUE #6476）：只喂话术，
 * 不参与任何判决（认不出仍走 `2`）。
 *
 * @param {{status: any, mergeSha: string, notOurs: boolean, ownerShaMissing: boolean,
 *   terminalUnknown: boolean, terminalUnreachable: boolean,
 *   ownerIdentifiedBySelfReport: boolean, notVerifiable: boolean,
 *   identityMark?: string, identityText?: string, otherRun?: boolean}} io 读数与已折好的布尔
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀）
 */
export function finishHints(io) {
  const { status, mergeSha, notOurs, ownerShaMissing, terminalUnknown } = io;
  const { terminalUnreachable, ownerIdentifiedBySelfReport, notVerifiable } = io;
  /* 「看见的那一笔已认出是别的跑的」（`otherRun`）优先于下面那两条「认不出」的指针：
   * 认出来了就不该再念「认不出」（见 `otherRunLines` 那段注释）。 */
  const { otherRun = false } = io;
  /* 「回调自报身份」那条出路这一跑走到了哪一步（ISSUE #6476）：上面那几档都会把
   * 「认回调自报的身份」印成可走的路，可它自己这一跑走没走通一个字都没念 ——
   * 三种成因（读权 403 / 应答没日志正文 / 日志里没那一行）的下一步完全不同。 */
  const why = { identity: io.identityMark ?? "", identityText: io.identityText ?? "" };
  /** @type {string[]} */
  const out = [];
  if (notOurs) {
    out.push(...notOursLines(status, mergeSha));
  }
  if (ownerShaMissing) {
    /* 与 `terminalUnknown` 同一类收工依据、成因不同（ISSUE #6472）：这一档要先念，
     * 因为「认不出」那句话在**认得出**的现场是错的。 */
    out.push(...ownerShaMissingLines(status, mergeSha));
  }
  if (otherRun && !notOurs) {
    out.push(...otherRunLines(status, mergeSha, status.others));
  }
  if (terminalUnknown && !otherRun) {
    /* 这一档此前只在预算到点那一行里被读成「还没判完」，而成因（本跑 sha 一个都没
     * 读到）一个字都没念 —— 读的人只会看见「state=error 却在等」（ISSUE #6477）。 */
    out.push(
      ...unrecognizedTerminalLines(status, mergeSha, {
        absent: status.absent === true,
        denied: status.denied === true,
      }),
    );
  }
  /* 终态 + 结构性读不到（ISSUE #6477 复核那一跑）：成因与下一动作同 `absent` /
   * `denied` 那两档，只是这一支不要求「归属表全空」。认出来了只是缺一枚 sha 时，
   * 不许再念「认不出归属」（ISSUE #6472）：`cnb-mn8-1k9g13fft` 现场那一句是错的。 */
  if (terminalUnreachable && !otherRun) {
    out.push(
      ...(ownerIdentifiedBySelfReport
        ? ownerShaMissingLines(status, mergeSha)
        : status.absent
          ? absentLines(status, mergeSha, why)
          : ownersDeniedLines(status, mergeSha, why)),
    );
  }
  /* `terminalUnknown` / `terminalUnreachable` 与 `notVerifiable` 可能同时为真 ——
   * 上面那两档已经把「为什么收工」说全了，别再叠三行同义的下一动作。 */
  if (notVerifiable && !terminalUnknown && !terminalUnreachable && !otherRun) {
    out.push(
      ...(ownerIdentifiedBySelfReport
        ? ownerShaMissingLines(status, mergeSha)
        : status.absent
          ? absentLines(status, mergeSha, why)
          : status.denied
            ? ownersDeniedLines(status, mergeSha, why)
            : unverifiedLines(status, mergeSha, why)),
    );
  }
  return out;
}

/**
 * 「终态之后那一眼」付出了多少、读回了哪一档（ISSUE #6519）。
 *
 * 那一读是整跑唯一不要构建历史读权的归属证据的最后一次机会，而它**落了终态之后仍可能
 * 读在正文写完之前**（PR #6513 · build `cnb-kf1-1k9hjp6fn` 现场：线上读骨架、隔几分钟
 * 本机读同一格是 89 行）。所以这一读现在先等一拍再读，而「等了几毫秒 / 读回什么形态」
 * 必须念出来 —— 不然下一次真红仍然分不开「等了但没追上」与「压根没等到」。
 *
 * 是**读数**：`codeWithOwner` 一个字不受它影响，认不出仍是 `2`（fail-closed 拦合）。
 *
 * @param {{finalLook?: {waitedMs: number, mark: string}, status: any}} io 这一读的读数与状态
 * @returns {string[]} 逐行（空数组 = 这次收工没有这一读）
 */
export function finalLookLines({ finalLook, status }) {
  /* 调用方没交这一份读数（`--json`、或这次收工根本没走到那一支）⇒ 一个字都不念：
   * 「没读到正文」与「没走这条路」的差别在别的读数里已经说过了，这里再念一遍只会
   * 把日志刷成噪音。**交了**就一定要念，哪怕等 0 毫秒 —— 那是预算余量不够这一档，
   * 读者的下一动作与「等了 10s 仍读到骨架」完全不同。 */
  if (!finalLook || finalLook.waitedMs < 0) {
    return [];
  }
  const sn = typeof status?.sn === "string" ? status.sn : "";
  const mark = finalLook.mark === "" ? "(未读)" : finalLook.mark;
  const seconds = (finalLook.waitedMs / 1000).toFixed(1);
  return [
    `[ga-readout] 终态后那一读：等 ${seconds}s 再读 build ${sn || "(未标)"} ⇒ ${mark}` +
      "（等的是平台把那一格正文写完；这一读只认身份，认不出仍是 fail-closed 拦合）",
  ];
}

/**
 * 收工那一刻**念什么、退什么**（ISSUE #6491 从回读格搬来）。
 *
 * 这里是同一个收工口的四句话：终局那一行（`finishLine`）、为什么收工那几段
 * （`finishHints`）、归属 / 绿档凭据 / 判红提示三段（`finishReadings` 内联的那三件），
 * 以及「没判过」那个共用出口的通知。它们此前与轮询挤在同一份文件里，而
 * `ci-ga-verdict-readout.mjs` 顶在 `max-lines` 的余量上（402 / 400，#6491 现场）。
 *
 * ## 判据一个字都不在这里
 *
 * 收不收工已由 `stopDecision()` 定下；三态由 `verdictFromStatus` 定下。本函数只按
 * `codeWithOwner` 与 `notOurs` 选出口 —— 与搬到这儿之前逐字同形。
 *
 * @param {{json: boolean, status: any, mergeSha: string, pr: string, code: number,
 *   codeWithOwner: number, notOurs: boolean, waited: string, waitedWall: number,
 *   present: boolean | undefined, state: string | undefined, prefix: string,
 *   finalLook?: {waitedMs: number, mark: string},
 *   log: (line: string) => void,
 *   emitNoFact: (io: {json: boolean, log: (line: string) => void,
 *     present: boolean | undefined, state: string | undefined, waitedMs: number}) => number,
 *   hints: {notOurs: boolean, ownerShaMissing: boolean, terminalUnknown: boolean,
 *     terminalUnreachable: boolean, ownerIdentifiedBySelfReport: boolean,
 *     notVerifiable: boolean, otherRun: boolean, identityMark?: string,
 *     identityText?: string},
 *   attributionLines: Fn, greenCredentialLines: Fn, errorLogsHint: Fn}} io 读数与几个话术出口
 * @returns {number} 这一跑的退码（与搬来之前逐字相同）
 */
export function finishAndExit(io) {
  const { json, status, mergeSha, pr, code, codeWithOwner, notOurs, log } = io;
  const summary = finishLine({
    status,
    codeWithOwner,
    waited: io.waited,
    prefix: `[ga-readout] ${io.prefix}`,
  });
  if (codeWithOwner === CODE.NO_FACT || notOurs) {
    /* 「没判过」走**同一个**出口（`emitNoFact`），与「派发没发生」提前收工那一路共用
     * 一份话术与退码：三处都是「没等到本跑的结论」，差别只在前面那句原因。`--json`
     * 那一档仍只吐一行机器读数，人读的话不掺进去。 */
    if (!json) {
      log(summary);
      for (const line of finalLookLines(io)) {
        log(line);
      }
      for (const hint of finishHints({ ...io.hints, mergeSha, status, notOurs })) {
        log(hint);
      }
    }
    io.emitNoFact({
      json,
      log,
      present: io.present,
      state: io.state,
      waitedMs: io.waitedWall,
    });
    return codeWithOwner;
  }
  /* 机器读数那一行与上面 `emitNoFact` 同形（`--json` 只有一行，ISSUE #6478 的绿档凭据
   * 与人读归属**都不掺进去**）：两处都是一行 JSON，不抄第二份拼装。 */
  const machine = { code, present: io.present, state: io.state, waitedMs: io.waitedWall };
  log(json ? JSON.stringify(machine) : summary);
  for (const line of finishReadings({
    attributionLines: io.attributionLines,
    codeWithOwner,
    errorLogsHint: io.errorLogsHint,
    greenCredentialLines: io.greenCredentialLines,
    json,
    mergeSha,
    pr,
    status,
  })) {
    log(line);
  }
  return codeWithOwner;
}

/**
 * 收工时**逐行念出来**的那几段人读读数（ISSUE #6491 从回读格搬来）。
 *
 * 三段的开关各是一枚**已判完的读数**（不是判据）：归属读数、绿档凭据、判红提示。
 * 它们此前与轮询挤在同一份文件里，而 `ci-ga-verdict-readout.mjs` 顶在 `max-lines`
 * 的余量上（402 / 400，#6491 现场）；搬出来不碰一个字判据：`finishLine()` 与
 * `finishHints()` 本来就住在这里，这三段正是同一个收工口的另外三句。
 *
 * `--json` 那一档**一个字都不念**（机器读数只有一行，§6478 的绿档凭据与归属散文
 * 都不掺进去）—— 这个判断原样搬来，不在这里再折一遍。
 *
 * @param {{json: boolean, status: any, mergeSha: string, pr: string, codeWithOwner: number,
 *   attributionLines: Fn, greenCredentialLines: Fn, errorLogsHint: Fn}} io 读数与三个话术出口
 * @returns {string[]} 逐行（每行自带 `[ga-readout]` 前缀；`--json` 时为空数组）
 */
export function finishReadings(io) {
  if (io.json) {
    return [];
  }
  const { status, mergeSha, pr, codeWithOwner } = io;
  /** @type {string[]} */
  const out = [];
  /* 判红 / 判绿都把「这条 status 是谁的」念出来（ISSUE #6369）：判红时它是「这条红归谁」
   * 的唯一当场读数，判绿时它让「凭什么是绿的」也落得下证据。 */
  out.push(...io.attributionLines(status, mergeSha, pr, io.binding));
  /* 绿档单独补一行**凭据**（ISSUE #6478）：「认出了归属才绿」与「结论恰好是绿、归属
   * 没认出」在旧读数上长得一模一样，而后者是零信息量的绿 —— 同一条零信息量的绿连着
   * 长出了 #6469 / #6472 / #6479 那一族红。`unverifiedStatus()` 刻意不拦绿
   * （fail-closed 拦的是「没结论」），所以这一支只把「凭什么是绿的」说明白。
   * `io.binding` 是绑定注解通道的最近读数（decided / 回调 build 号 / 注解自报 PR 号）
   * —— 定案时凭据层念定案，不再误报「归属未认出」。 */
  if (codeWithOwner === CODE.OK) {
    out.push(...io.greenCredentialLines(status, io.binding));
  }
  if (codeWithOwner === CODE.FAIL) {
    out.push(...io.errorLogsHint(pr));
  }
  return out;
}
