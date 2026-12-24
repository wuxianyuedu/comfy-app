/**
 * 外部 JSON 来源的统一解析出口：合法/畸形/形状不符三态，错误带来源且不回显内容。
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { parseJsonText, parseJsonUnknown, tryParseJsonUnknown } from "../src/lib/core/json-parse";

describe("parseJsonUnknown", () => {
  it("合法 JSON 解析成 unknown", () => {
    expect(parseJsonUnknown('{"a":1}', "文件")).toEqual({ a: 1 });
  });

  it("非法 JSON 抛带来源的错误，且不回显原文", () => {
    let message = "";
    try {
      parseJsonUnknown("{secret-token}", "模型回包");
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("模型回包");
    expect(message).not.toContain("secret-token");
  });
});

describe("tryParseJsonUnknown", () => {
  it("合法返回 unknown，非法返回 undefined", () => {
    expect(tryParseJsonUnknown('["a"]')).toEqual(["a"]);
    expect(tryParseJsonUnknown("not-json")).toBeUndefined();
  });
});

describe("parseJsonText", () => {
  it("按 schema 校验：合法通过、形状不符抛带来源的错误", () => {
    const schema = z.object({ a: z.number() });
    expect(parseJsonText('{"a":1}', schema, "进程输出")).toEqual({ a: 1 });
    expect(() => parseJsonText('{"a":"x"}', schema, "进程输出")).toThrow(/进程输出/);
    expect(() => parseJsonText("x", schema, "进程输出")).toThrow(/进程输出/);
  });
});
