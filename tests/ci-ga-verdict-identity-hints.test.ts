/**
 * `scripts/ci/ci-ga-verdict-identity-hints.mjs` 的判据 —— 「自报身份」那条出路走到了哪一步。
 *
 * 这一份只折句子，不改判决；但句子折错了，下一步就指向错的方向（#6490 现场：三种
 * 「没读到」共用一句「日志里没有那一行」，读者照着去查「那一笔没跑到判定格」，而真实
 * 成因是平台只回骨架）。所以按标记逐个钉：
 *
 *   ① 六个标记各有一句人读成因，未标 / 空串给「成因未标」（不猜）；
 *   ② 汇总结论行：认出来报 `pr + sha 前 8 位`；认不出报成因；`shape` 非空才追加；
 *   ③ 分档话术：`(read)` / 空串 / 未知标记一个字都不念；每个缺席档都带「退码仍是 2」，
 *      且 `(no-line)` 给了正文时按正文分「确有」与「真没有」。
 */
import { describe, expect, it } from "vitest";

import {
  identityLine,
  identityMarkLines,
  missReasonOf,
} from "../scripts/ci/ci-ga-verdict-identity-hints.mjs";
import {
  IDENTITY_DENIED,
  IDENTITY_NO_CONTENT,
  IDENTITY_NO_INPUT,
  IDENTITY_NO_LINE,
  IDENTITY_READ,
  IDENTITY_BROKEN,
} from "../scripts/ci/ci-ga-verdict-owner.mjs";

const MARKS = [
  IDENTITY_NO_CONTENT,
  IDENTITY_NO_LINE,
  IDENTITY_DENIED,
  IDENTITY_NO_INPUT,
  IDENTITY_BROKEN,
];

describe("missReasonOf：每个标记各有一句成因", () => {
  it("五个缺席标记都有各自的成因（不许共用一句）", () => {
    const reasons = MARKS.map((mark) => missReasonOf(mark));
    expect(new Set(reasons).size).toBe(MARKS.length);
    for (const reason of reasons) {
      expect(reason).not.toBe("");
      expect(reason).not.toBe("成因未标");
    }
  });

  it("认出来了 / 空串 / 未知标记 ⇒ 「成因未标」（不猜）", () => {
    expect(missReasonOf(IDENTITY_READ)).toBe("成因未标");
    expect(missReasonOf("")).toBe("成因未标");
    expect(missReasonOf("(whatever)")).toBe("成因未标");
    expect(missReasonOf()).toBe("成因未标");
  });
});

describe("identityLine：一眼看出发没发出来", () => {
  it("认出来 ⇒ 报 PR 号与 sha 前 8 位", () => {
    const line = identityLine({ pr: "6620", sha: "0f1e2d3c9a9a9a9a" }, IDENTITY_READ);
    expect(line).toContain("pr=6620");
    expect(line).toContain("sha=0f1e2d3c");
    expect(line).not.toContain("没认出来");
  });

  it("两枚任意一枚在场就算「报出来了」，缺的那一枚明写 (未标)", () => {
    expect(identityLine({ pr: "6620", sha: "" }, IDENTITY_READ)).toContain("sha=(未标)");
    expect(identityLine({ pr: "", sha: "0f1e2d3c" })).toContain("pr=(未标)");
  });

  it("两枚都空 ⇒ 报成因（按标记分）", () => {
    expect(identityLine({ pr: "", sha: "" }, IDENTITY_DENIED)).toContain(
      missReasonOf(IDENTITY_DENIED),
    );
    expect(identityLine({ pr: "", sha: "" }, IDENTITY_NO_CONTENT)).toContain("骨架");
  });

  it("shape 非空才追加（空串就到此为止，不留尾巴）", () => {
    expect(identityLine({ pr: "", sha: "" }, IDENTITY_NO_CONTENT, "stage-0 · 89 行")).toContain(
      "stage-0 · 89 行",
    );
    expect(identityLine({ pr: "1", sha: "abcdef12" }, IDENTITY_READ, "")).toBe(
      "pr=1 · sha=abcdef12",
    );
  });
});

describe("identityMarkLines：每个缺席档都自带「只改读数」的落款", () => {
  it("五个缺席标记都念得出东西，且都带「退码仍是 2」", () => {
    for (const mark of MARKS) {
      const lines = identityMarkLines(mark);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.join("\n")).toContain("退码仍是 2");
    }
  });

  it("认出来了 / 空串 / 未知标记 ⇒ 一个字都不念", () => {
    expect(identityMarkLines(IDENTITY_READ)).toEqual([]);
    expect(identityMarkLines("")).toEqual([]);
    expect(identityMarkLines("(whatever)")).toEqual([]);
    expect(identityMarkLines()).toEqual([]);
  });

  it("(no-line) 有正文且里面确有那一行 ⇒ 明说「有、只是判据没认下」", () => {
    const text = [
      "[noise] 1",
      "[ga-verdict] callback self sha=0f1e2d3c pr=6484 role=callback",
      "[noise] 2",
    ].join("\n");
    const joined = identityMarkLines(IDENTITY_NO_LINE, text).join("\n");
    expect(joined).toContain("确有");
    expect(joined).toContain("callback self");
    /* 指向判据那一侧，而不是「日志没落地」。 */
    expect(joined).toContain("selfReportedOf");
    expect(joined).not.toContain("里面没有");
  });

  it("(no-line) 有正文但没有那一行 ⇒ 仍念「真没有」", () => {
    const joined = identityMarkLines(IDENTITY_NO_LINE, "[noise] 1\n[noise] 2").join("\n");
    expect(joined).toContain("里面没有");
    expect(joined).not.toContain("selfReportedOf");
  });

  it("(no-content) 同时给出「已过清理期」与「还没跑到判定格」两种成因（下一步相反）", () => {
    const joined = identityMarkLines(IDENTITY_NO_CONTENT).join("\n");
    expect(joined).toContain("GA_CALLBACK_SHA");
    expect(joined).toContain("还没跑到那一格");
  });

  it("(denied) 指向「别再指望日志」，(broken)/(no-input) 指向执行者", () => {
    expect(identityMarkLines(IDENTITY_DENIED).join("\n")).toContain("GA_CALLBACK_SHA");
    expect(identityMarkLines(IDENTITY_BROKEN).join("\n")).toContain("执行者");
    expect(identityMarkLines(IDENTITY_NO_INPUT).join("\n")).toContain("根本没跑");
  });
});
