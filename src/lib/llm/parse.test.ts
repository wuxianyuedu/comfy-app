import { describe, expect, it } from "vitest";

import { extractJson, extractJsonArray, extractJsonResult, extractJsonSegments } from "./parse";

describe("extractJson 健壮抽取", () => {
  it("数组后跟尾随散文仍取到第一个完整 JSON 值", () => {
    const raw = '```json\n[{"description":"镜头一"}]\n```\n以上为全部分镜，请查收。';
    expect(extractJson(raw)).toEqual([{ description: "镜头一" }]);
  });

  it("对象后跟尾随散文（含括号）不被误包进切片", () => {
    const raw = '{"name":"炼"} 备注：[见附件]';
    expect(extractJson(raw)).toEqual({ name: "炼" });
  });

  it("双段 JSON：extractJson 取第一段并给出分段提示，数组抽取按段合并", () => {
    const raw = '[{"id":"a"}]\n\n[{"id":"b"}]';
    expect(extractJson(raw)).toEqual([{ id: "a" }]);
    expect(extractJsonSegments(raw)).toEqual([[{ id: "a" }], [{ id: "b" }]]);
    expect(extractJsonArray(raw)).toEqual([{ id: "a" }, { id: "b" }]);
    expect(extractJsonResult(raw).notice).toContain("2 段");
  });

  it("字符串内的括号 / 转义引号不参与深度配对", () => {
    const raw = String.raw`{"text":"a ] } { [ b \" c"} 尾随说明`;
    expect(extractJson(raw)).toEqual({ text: 'a ] } { [ b " c' });
  });

  it("被截断的回包给出可行动错误（字符数 + maxTokens）", () => {
    expect(() => extractJson('[{"description":"镜头一"},{"description":"镜头')).toThrow(
      /回包在 \d+ 字符处被截断，请提高 maxTokens 或缩短输入/,
    );
    expect(() => extractJson('{"name":"炼')).toThrow(/截断/);
    expect(() => extractJson('[{"name":"炼"}')).toThrow(/截断/);
  });

  it("完全不含 JSON 起始括号时保留原有非法 JSON 错误", () => {
    expect(() => extractJson("这里没有 JSON")).toThrow(/不是合法 JSON/);
    expect(() => extractJson("   ")).toThrow(/返回为空/);
  });
});
