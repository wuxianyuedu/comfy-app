import { describe, expect, it } from "vitest";

import {
  getWorkflowNoteTranslation,
  hashWorkflowNoteText,
  parseWorkflowNoteTranslations,
  upsertWorkflowNoteTranslation,
} from "./workflow-note-translations";

describe("workflow-note-translations", () => {
  it("同一原文得到稳定 hash，不同原文 hash 不同", () => {
    const a = hashWorkflowNoteText("hello");
    const b = hashWorkflowNoteText("hello");
    const c = hashWorkflowNoteText("hello!");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("命中同 hash 译文，原文变更后失配返回 null", () => {
    const text = "Load first frame";
    const hash = hashWorkflowNoteText(text);
    const map = {
      [hash]: {
        sourceHash: hash,
        lang: "zh-CN" as const,
        text: "加载首帧",
        model: "gpt-test",
        provider: "remote" as const,
        translatedAt: "2026-12-29T00:00:00.000Z",
      },
    };
    expect(getWorkflowNoteTranslation(map, text)?.text).toBe("加载首帧");
    expect(getWorkflowNoteTranslation(map, "Load first frame!")).toBeNull();
  });

  it("畸形 JSON 按空处理", () => {
    expect(parseWorkflowNoteTranslations(null)).toEqual({});
    expect(parseWorkflowNoteTranslations("bad")).toEqual({});
    expect(parseWorkflowNoteTranslations({ x: 1 })).toEqual({});
    expect(
      parseWorkflowNoteTranslations({ k: { sourceHash: "k", lang: "en", text: "x" } }),
    ).toEqual({});
  });

  it("upsert 覆盖同 hash 条目并保留其他条目", () => {
    const h1 = hashWorkflowNoteText("a");
    const h2 = hashWorkflowNoteText("b");
    const base = {
      [h1]: { sourceHash: h1, lang: "zh-CN" as const, text: "甲" },
      [h2]: { sourceHash: h2, lang: "zh-CN" as const, text: "乙" },
    };
    const next = upsertWorkflowNoteTranslation(base, {
      sourceHash: h1,
      lang: "zh-CN",
      text: "甲-新",
      model: "m1",
    });
    expect(next[h1]?.text).toBe("甲-新");
    expect(next[h2]?.text).toBe("乙");
  });
});
