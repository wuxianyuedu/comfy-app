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
