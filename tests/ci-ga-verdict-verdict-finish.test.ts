/**
 * `scripts/ci/ci-ga-verdict-verdict.mjs` 的**收工话术层**（ISSUE #6645）。
 *
 * 这一份是「回读格走到尽头那一刻念什么、退什么」的装配层：判据一个字都不在这里
 * （收不收工由 `stopDecision()` 定、三态由 `verdictFromStatus` 定），它只把**已经判完的
 * 几枚读数**折成句子。所以这里不比任何平台读数，只钉「哪一条出口被选中、念了哪一句」。
 *
 * 为什么值得单独一批：它此前是这一族里最接近「零直连判据」的一块 —— `finishLine` 与
 * `finishReadings` 在 `tests/**` 里 **0 引用**，`finishHints` 只有 1 条（只钉了排序），
 * `finalLookLines` 只有 1 条 2 个断言，`finishAndExit` 只有一句
 * `expect(source).toContain("finishAndExit")` 的**源码文本**断言。而这几行就是读者在
 * 日志末尾拿到的全部现场：`state=error` 曾被一律念成「还没判完」，判红时读者要的那句
 * 「日志去哪取」也由这里决定念不念。
 *
 * ## 断「选了哪一条」，不是断散文
 *
 * `finishHints` 的七枚布尔之间有**四条互斥优先规则**。逐条比字符串会把用例写成
 * 「散文快照」，改一个逗号就红、而真正要守的东西（选错了哪一支）反而看不出。
 * 这里直接拿**那一条出口自己的输出**当期望值（`toEqual(otherRunLines(...))`）：
 * 它同时证明「选对了这一支」与「没把别的那几支叠上去」，也不抄第二份话术。
 */
import { describe, expect, it, vi } from "vitest";

import { CODE } from "../scripts/ci/ci-github-mirror-push.mjs";
import {
  absentLines,
  notOursLines,
  otherRunLines,
  ownerShaMissingLines,
  ownersDeniedLines,
  unrecognizedTerminalLines,
  unverifiedLines,
} from "../scripts/ci/ci-ga-verdict-hints.mjs";
import {
  finalLookLines,
  finishAndExit,
  finishHints,
  finishLine,
  finishReadings,
} from "../scripts/ci/ci-ga-verdict-verdict.mjs";

const MERGE_SHA = "abcdef0123456789abcdef0123456789abcdef01";
const PR = "6487";
const PREFIX = "[ga-readout] GA 回调结论回读";
const WAITED = "已等 3m / 预算 70m";
/** `finishHints` 交给话术出口的那份「这一跑没认出身份的成因」（它恒是两枚字符串）。 */
const WHY = { identity: "", identityText: "" };

/**
 * 话术出口读的那枚 status：`sn` / `sha` / `state` / `context` 是四枚**必有**字段
 * （`ci-ga-verdict-status.mjs` 的读数形状），本批断的都是「选了哪一支」，缺哪一枚不是重点 ——
 * 但它们缺席时 `.mjs` 的 `@typedef` 会当场报错，所以这里一次给齐、再按档覆盖。
 */
function statusOf(over: Record<string, unknown> = {}) {
  return {
    context: "cnb/api_trigger_ga_verdict/pipeline-1(GA 判决回调)",
    others: [],
    present: false,
    sha: "",
    sn: "cnb-x-1",
    state: "",
    terminal: false,
    ...over,
  };
}

/** `finishReadings` 的三段话术出口：三枚 spy 分别记「有没有被叫、带了什么参数」。 */
function readingsIo(over: Record<string, unknown> = {}) {
  return {
    attributionLines: vi.fn(() => ["A"]),
    codeWithOwner: CODE.NO_FACT,
    errorLogsHint: vi.fn(() => ["E"]),
    greenCredentialLines: vi.fn(() => ["G"]),
    json: false,
    mergeSha: MERGE_SHA,
    pr: PR,
    status: { present: true },
    ...over,
  };
}

/** `finishHints` 要的七枚布尔（全假 = 「这一跑没有任何一档成立」）。 */
function hintsIo(over: Record<string, unknown> = {}) {
  return {
    mergeSha: MERGE_SHA,
    notOurs: false,
    notVerifiable: false,
    otherRun: false,
    ownerIdentifiedBySelfReport: false,
    ownerShaMissing: false,
    status: statusOf({ present: true }),
    terminalUnknown: false,
    terminalUnreachable: false,
    ...over,
  };
}

const HINTS_OFF = {
  notOurs: false,
  notVerifiable: false,
  otherRun: false,
  ownerIdentifiedBySelfReport: false,
  ownerShaMissing: false,
  terminalUnknown: false,
  terminalUnreachable: false,
};

describe("finishLine：终局那一行（状态是什么、据此判了什么）", () => {
  it("status 缺席 ⇒ 念「GA 还没送回结论」，不是「没判完」", () => {
    const line = finishLine({
      codeWithOwner: CODE.NO_FACT,
      prefix: PREFIX,
      status: statusOf(),
      waited: WAITED,
    });
    expect(line).toBe(`${PREFIX}：status 缺席 ⇒ GA 还没送回结论（${WAITED}）`);
  });

  it("status 缺席 + 平台上有别的回调 ⇒ 补一句「那不是本跑的」", () => {
    const line = finishLine({
      codeWithOwner: CODE.NO_FACT,
      prefix: PREFIX,
      status: statusOf({ others: [{ sha: MERGE_SHA }] }),
      waited: WAITED,
    });
    expect(line).toContain("平台上另有一笔回调，但那不是本跑的（已按 sha 归户排除）");
  });

  it("绿的折法：`codeWithOwner` 是 OK 就写「绿」，state 原样念", () => {
    const line = finishLine({
      codeWithOwner: CODE.OK,
      prefix: PREFIX,
      status: statusOf({ present: true, state: "success" }),
      waited: WAITED,
    });
    expect(line).toBe(`${PREFIX}：state=success ⇒ 绿`);
  });

  it("红的折法：FAIL 写「红」", () => {
    const line = finishLine({
      codeWithOwner: CODE.FAIL,
      prefix: PREFIX,
      status: statusOf({ present: true, state: "failure" }),
      waited: WAITED,
    });
    expect(line).toBe(`${PREFIX}：state=failure ⇒ 红`);
  });

  it("已是终态却没有可用判决 ⇒ 写「已是终态」，别让读者以为循环没退出", () => {
    const line = finishLine({
      codeWithOwner: CODE.NO_FACT,
      prefix: PREFIX,
      status: statusOf({ present: true, state: "error", terminal: true }),
      waited: WAITED,
    });
    expect(line).toBe(`${PREFIX}：state=error ⇒ 这一笔没有可用判决（已是终态，${WAITED}）`);
  });

  it("非终态且没判决 ⇒ 同一句话但**不**写「已是终态」", () => {
    const line = finishLine({
      codeWithOwner: CODE.NO_FACT,
      prefix: PREFIX,
      status: statusOf({ present: true, state: "pending" }),
      waited: WAITED,
    });
    expect(line).toBe(`${PREFIX}：state=pending ⇒ 这一笔没有可用判决（${WAITED}）`);
    expect(line).not.toContain("已是终态");
  });

  it("state 是空串 ⇒ 写 `(空)`（不许念成「state=undefined」或留白）", () => {
    const line = finishLine({
      codeWithOwner: CODE.OK,
      prefix: PREFIX,
      status: statusOf({ present: true }),
      waited: WAITED,
    });
    expect(line).toBe(`${PREFIX}：state=(空) ⇒ 绿`);
  });
});

describe("finishReadings：判绿 / 判红 / 没判过各念哪几段", () => {
  it("`--json` ⇒ 一个字都不念（三段出口一次都不叫）", () => {
    const io = readingsIo({ json: true });
    expect(finishReadings(io)).toEqual([]);
    expect(io.attributionLines).not.toHaveBeenCalled();
    expect(io.greenCredentialLines).not.toHaveBeenCalled();
    expect(io.errorLogsHint).not.toHaveBeenCalled();
  });

  it("判绿 ⇒ 归属 + **绿档凭据**（「凭什么是绿的」要落得下证据）", () => {
    const io = readingsIo({ codeWithOwner: CODE.OK });
    expect(finishReadings(io)).toEqual(["A", "G"]);
    expect(io.errorLogsHint).not.toHaveBeenCalled();
  });

  it("判红 ⇒ 归属 + **日志入口**（判红时读者要找的错误日志去哪取）", () => {
    const io = readingsIo({ codeWithOwner: CODE.FAIL });
    expect(finishReadings(io)).toEqual(["A", "E"]);
    expect(io.greenCredentialLines).not.toHaveBeenCalled();
  });

  it("没判过 ⇒ 只有归属那一段（补凭据 / 念日志入口都是错的下一步）", () => {
    const io = readingsIo({ codeWithOwner: CODE.NO_FACT });
    expect(finishReadings(io)).toEqual(["A"]);
    expect(io.greenCredentialLines).not.toHaveBeenCalled();
    expect(io.errorLogsHint).not.toHaveBeenCalled();
  });

  it("三段出口的参数原样透传（归属要 status + mergeSha + pr，日志入口只要 pr）", () => {
    const status = { present: true, state: "failure" };
    const io = readingsIo({ codeWithOwner: CODE.FAIL, status });
    finishReadings(io);
    expect(io.attributionLines).toHaveBeenCalledWith(status, MERGE_SHA, PR);
    expect(io.errorLogsHint).toHaveBeenCalledWith(PR);
  });
});

describe("finishHints：七枚布尔的互斥优先（选错一支就把人指向错的修复面）", () => {
  it("一枚都不成立 ⇒ 一句都不念", () => {
    expect(finishHints(hintsIo())).toEqual([]);
  });

  it("`notOurs` ⇒ 念「不是本跑」，不念其他档", () => {
    const io = hintsIo({ notOurs: true });
    expect(finishHints(io)).toEqual(notOursLines(io.status, MERGE_SHA));
  });

  it("`notOurs` 与 `otherRun` 同时成立 ⇒ 只念前者（认出来了就不再念「认不出」）", () => {
    const io = hintsIo({
      notOurs: true,
      otherRun: true,
      status: statusOf({ others: [{ sha: MERGE_SHA, state: "error" }], present: true }),
    });
    expect(finishHints(io)).toEqual(notOursLines(io.status, MERGE_SHA));
  });

  it("`terminalUnknown` 与 `otherRun` 同时成立 ⇒ 只念 `otherRun` 那一档", () => {
    const status = statusOf({ others: [{ sha: MERGE_SHA, state: "error" }] });
    const io = hintsIo({ otherRun: true, status, terminalUnknown: true });
    expect(finishHints(io)).toEqual(otherRunLines(status, MERGE_SHA, status.others));
    expect(finishHints(io)).not.toContain(unrecognizedTerminalLines(status, MERGE_SHA, {}).at(0));
  });

  it("认得出是本跑的、只是缺一枚 sha ⇒ 念 `ownerShaMissing` 那一档", () => {
    const io = hintsIo({ ownerShaMissing: true, status: statusOf({ pr: PR, present: true }) });
    expect(finishHints(io)).toEqual(ownerShaMissingLines(io.status, MERGE_SHA));
  });

  it("终态 + 结构性读不到 + **自报身份已认出** ⇒ 也走 `ownerShaMissing`，不许念「认不出归属」", () => {
    const io = hintsIo({
      ownerIdentifiedBySelfReport: true,
      status: statusOf({ denied: true, present: true }),
      terminalUnreachable: true,
    });
    expect(finishHints(io)).toEqual(ownerShaMissingLines(io.status, MERGE_SHA));
  });

  it("终态 + 结构性读不到，`cnb` 不在 PATH ⇒ 念 `absent` 那一档", () => {
    const io = hintsIo({
      status: statusOf({ absent: true, present: true }),
      terminalUnreachable: true,
    });
    expect(finishHints(io)).toEqual(absentLines(io.status, MERGE_SHA, WHY));
  });

  it("终态 + 结构性读不到，读权 403 ⇒ 念 `denied` 那一档", () => {
    const io = hintsIo({
      status: statusOf({ denied: true, present: true }),
      terminalUnreachable: true,
    });
    expect(finishHints(io)).toEqual(ownersDeniedLines(io.status, MERGE_SHA, WHY));
  });

  it("`terminalUnknown` 单独成立 ⇒ 念「认不出归属」，且把两枚缺席读数原样交下去", () => {
    const status = statusOf({ absent: true, present: true });
    const io = hintsIo({ status, terminalUnknown: true });
    expect(finishHints(io)).toEqual(
      unrecognizedTerminalLines(status, MERGE_SHA, { absent: true, denied: false }),
    );
  });

  it("`notVerifiable` 与 `terminalUnknown` 同时成立 ⇒ **不叠**三行同义的下一动作", () => {
    const status = statusOf({ absent: true, present: true });
    const io = hintsIo({ notVerifiable: true, status, terminalUnknown: true });
    expect(finishHints(io)).toEqual(
      unrecognizedTerminalLines(status, MERGE_SHA, { absent: true, denied: false }),
    );
  });

  it("`notVerifiable` 单独成立 ⇒ 念 `unverified` 那一档", () => {
    const io = hintsIo({ notVerifiable: true });
    expect(finishHints(io)).toEqual(unverifiedLines(io.status, MERGE_SHA, WHY));
  });
});

describe("finalLookLines：终态后那一读等了多少、读回哪一档", () => {
  it("没走到那一支（调用方没交读数）⇒ 一个字都不念", () => {
    expect(finalLookLines({ status: { sn: "cnb-x-1" } })).toEqual([]);
  });

  it("负的等待时长 ⇒ 同样不念（那是没发生，不是「等了 0 秒」）", () => {
    expect(finalLookLines({ finalLook: { mark: "(read)", waitedMs: -1 }, status: {} })).toEqual([]);
  });

  it("等了 0 秒 ⇒ 要念出来（预算余量不够与「等了 10s 没追上」的下一动作相反）", () => {
    const lines = finalLookLines({
      finalLook: { mark: "(no-content)", waitedMs: 0 },
      status: { sn: "cnb-x-1" },
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("终态后那一读：等 0.0s");
    expect(lines[0]).toContain("cnb-x-1");
    expect(lines[0]).toContain("(no-content)");
  });

  it("等 10 秒、`mark` 是空串、`sn` 缺席 ⇒ 一档写 `(未读)`、一档写 `(未标)`", () => {
    const lines = finalLookLines({ finalLook: { mark: "", waitedMs: 10_000 }, status: {} });
    expect(lines[0]).toContain("等 10.0s");
    expect(lines[0]).toContain("build (未标)");
    expect(lines[0]).toContain("⇒ (未读)");
  });
});

describe("finishAndExit：收工口念哪几段、退什么码", () => {
  function exitIo(over: Record<string, unknown> = {}) {
    return {
      attributionLines: () => ["A"],
      code: CODE.OK,
      codeWithOwner: CODE.NO_FACT,
      emitNoFact: vi.fn(() => 0),
      errorLogsHint: () => ["E"],
      greenCredentialLines: () => ["G"],
      hints: HINTS_OFF,
      json: false,
      log: vi.fn(),
      mergeSha: MERGE_SHA,
      notOurs: false,
      pr: PR,
      prefix: "GA 回调结论回读",
      present: true,
      state: "error",
      status: statusOf({ present: true, state: "error", terminal: true }),
      waited: WAITED,
      waitedWall: 1000,
      ...over,
    };
  }

  it("没判过 ⇒ 终局行 + 收尾读数照念，机器那一行交给 `emitNoFact`（退码原样）", () => {
    const io = exitIo();
    expect(finishAndExit(io)).toBe(CODE.NO_FACT);
    expect(io.log).toHaveBeenCalledWith(expect.stringContaining("这一笔没有可用判决（已是终态"));
    expect(io.emitNoFact).toHaveBeenCalledWith({
      json: false,
      log: io.log,
      present: true,
      state: "error",
      waitedMs: 1000,
    });
  });

  it("没判过 + `--json` ⇒ 人读那几段一句都不念（只留机器那一行）", () => {
    const io = exitIo({ json: true });
    finishAndExit(io);
    expect(io.log).not.toHaveBeenCalled();
    expect(io.emitNoFact).toHaveBeenCalledWith(expect.objectContaining({ json: true }));
  });

  it("「只属于别人」⇒ 即便折出的码是绿，也走没判过那个出口", () => {
    const io = exitIo({ codeWithOwner: CODE.OK, notOurs: true });
    expect(finishAndExit(io)).toBe(CODE.OK);
    expect(io.emitNoFact).toHaveBeenCalledTimes(1);
    /* 第一行是终局行，其后逐字就是「不是本跑」那一档的读数（不掺别的档）。 */
    const lines = io.log.mock.calls.map((call) => String(call[0]));
    expect(lines.slice(1)).toEqual(notOursLines(io.status, MERGE_SHA));
  });

  it("判绿 ⇒ 先念终局行，再念归属与绿档凭据；不走 `emitNoFact`", () => {
    const io = exitIo({ codeWithOwner: CODE.OK });
    expect(finishAndExit(io)).toBe(CODE.OK);
    expect(io.emitNoFact).not.toHaveBeenCalled();
    expect(io.log.mock.calls.map((call) => String(call[0]))).toEqual([
      "[ga-readout] GA 回调结论回读：state=error ⇒ 绿",
      "A",
      "G",
    ]);
  });

  it("判绿 + `--json` ⇒ 恰好一行机器读数，散文一段都不掺", () => {
    const io = exitIo({ codeWithOwner: CODE.OK, json: true });
    finishAndExit(io);
    expect(io.log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(io.log.mock.calls[0]?.[0] ?? ""))).toEqual({
      code: CODE.OK,
      present: true,
      state: "error",
      waitedMs: 1000,
    });
  });
});
