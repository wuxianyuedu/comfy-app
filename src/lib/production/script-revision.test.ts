import { describe, expect, it } from "vitest";

import {
  SCRIPT_REVISION_DEFAULT_LIMIT,
  SCRIPT_REVISION_LIMIT_ENV,
  asScriptRevisionReason,
  describeScriptRevision,
  diffScriptLines,
  formatRevisionAge,
  normalizeRevisionReviewSnapshot,
  resolveScriptRevisionLimit,
  scriptCharCount,
  type ScriptRevisionView,
} from "~/lib/production/script-revision";

describe("resolveScriptRevisionLimit", () => {
  it("缺省 / 空串回落 30，合法整数原样采用", () => {
    expect(SCRIPT_REVISION_DEFAULT_LIMIT).toBe(30);
    expect(resolveScriptRevisionLimit(undefined)).toBe(30);
    expect(resolveScriptRevisionLimit("")).toBe(30);
    expect(resolveScriptRevisionLimit("8")).toBe(8);
    expect(resolveScriptRevisionLimit("500")).toBe(500);
  });

  it("非法、越界与小数一律回落 30", () => {
    for (const raw of ["0", "-3", "501", "1.5", "abc", "  "]) {
      expect(resolveScriptRevisionLimit(raw)).toBe(30);
    }
  });

  it("配置项名稳定", () => {
    expect(SCRIPT_REVISION_LIMIT_ENV).toBe("COMFY_SCRIPT_REVISION_LIMIT");
  });
});

describe("词表与快照", () => {
  it("未知原因回落 manual；快照宽容解析脏数据", () => {
    expect(asScriptRevisionReason("ai-revise")).toBe("ai-revise");
    expect(asScriptRevisionReason("weird")).toBe("manual");
    expect(normalizeRevisionReviewSnapshot(null)).toEqual({
      history: [],
      humanVerdict: null,
      review: null,
    });
    const snapshot = normalizeRevisionReviewSnapshot({
      review: { pass: true, issues: [], scoredAt: "2026-01-01T00:00:00.000Z", suggestion: "" },
      history: [{ pass: false, issues: ["x"], scoredAt: "t", suggestion: "" }, { bad: 1 }],
      humanVerdict: { pass: true, at: "t", note: "" },
    });
    expect(snapshot.review?.pass).toBe(true);
    expect(snapshot.history).toHaveLength(1);
    expect(snapshot.humanVerdict?.pass).toBe(true);
  });
});

describe("展示辅助", () => {
  it("字数去空白；相对时间按档位念；未知时间给兜底", () => {
    expect(scriptCharCount(" 你好 \n 世界 ")).toBe(4);
    const now = new Date("2026-01-10T00:00:00.000Z");
    expect(formatRevisionAge("2026-01-09T23:59:30.000Z", now)).toBe("刚刚");
    expect(formatRevisionAge("2026-01-09T23:30:00.000Z", now)).toBe("30 分钟前");
    expect(formatRevisionAge("2026-01-09T20:00:00.000Z", now)).toBe("4 小时前");
    expect(formatRevisionAge("2026-01-01T00:00:00.000Z", now)).toBe("9 天前");
    expect(formatRevisionAge("not-a-date", now)).toBe("时间未知");
  });

  it("describeScriptRevision 串起原因、字数、时间与当时结论", () => {
    const version: ScriptRevisionView = {
      id: "rev1",
      at: "2026-01-09T23:00:00.000Z",
      reason: "ai-revise",
      charCount: 12,
      markdown: "x",
      snapshot: {
        review: { pass: false, issues: [], scoredAt: "t", suggestion: "" },
        history: [],
        humanVerdict: { pass: true, at: "t", note: "" },
      },
    };
    const text = describeScriptRevision(version, new Date("2026-01-10T00:00:00.000Z"));
    expect(text).toContain("AI 改写前的版本");
    expect(text).toContain("约 12 字");
    expect(text).toContain("1 小时前");
    expect(text).toContain("评审未过");
    expect(text).toContain("人工通过");
  });
});

describe("diffScriptLines", () => {
  it("相同行标 same，左列独有标 removed，右列独有标 added", () => {
    const rows = diffScriptLines("第一行\n当前新增\n共同", "第一行\n历史独有\n共同");
    const kinds = rows.map((row) => `${row.left.kind}/${row.right.kind}`);
    expect(kinds).toContain("same/same");
    expect(kinds).toContain("removed/empty");
    expect(kinds).toContain("empty/added");
    const leftTexts = rows.filter((r) => r.left.kind !== "empty").map((r) => r.left.text);
    const rightTexts = rows.filter((r) => r.right.kind !== "empty").map((r) => r.right.text);
    expect(leftTexts).toEqual(["第一行", "当前新增", "共同"]);
    expect(rightTexts).toEqual(["第一行", "历史独有", "共同"]);
  });

  it("空串与换行差异不抛错", () => {
    expect(diffScriptLines("", "a")).toEqual([
      { left: { kind: "empty", text: "" }, right: { kind: "added", text: "a" } },
    ]);
    expect(diffScriptLines("a\r\nb", "a\nb")).toEqual([
      { left: { kind: "same", text: "a" }, right: { kind: "same", text: "a" } },
      { left: { kind: "same", text: "b" }, right: { kind: "same", text: "b" } },
    ]);
  });
});
