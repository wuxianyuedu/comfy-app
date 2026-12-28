import { describe, expect, it } from "vitest";

import {
  createAnsiSegmentParser,
  parseAnsiSegments,
  parseOllamaLogText,
  stripAnsi,
  wrapAnsi,
  type AnsiSegment,
} from "./log-ansi";

describe("stripAnsi", () => {
  it(String.raw`剥掉 SGR 颜色序列与 \r，保留正文`, () => {
    expect(stripAnsi("\u001b[31merror\u001b[0m\r\n")).toBe("error\n");
  });

  it("剥掉光标/清屏等非 SGR 序列", () => {
    expect(stripAnsi("\u001b[2K\rloading...\u001b[1A")).toBe("loading...");
  });
});

describe("parseAnsiSegments", () => {
  it("无序列文本原样返回单片段", () => {
    expect(parseAnsiSegments("plain log line")).toEqual([{ text: "plain log line" }]);
  });

  it("颜色序列解析为带样式片段", () => {
    const segs = parseAnsiSegments("\u001b[31mERROR\u001b[0m done");
    expect(segs).toEqual([{ text: "ERROR", styles: ["red"] }, { text: " done" }]);
  });

  it("样式跨片段延续，0m 复位", () => {
    const segs = parseAnsiSegments("\u001b[32mok\u001b[36mcyan\u001b[0m|");
    expect(segs).toEqual([
      { text: "ok", styles: ["green"] },
      { text: "cyan", styles: ["cyan"] },
      { text: "|" },
    ]);
  });

  it("bold/亮色/背景色映射", () => {
    const segs = parseAnsiSegments("\u001b[1mheavy\u001b[91mhot\u001b[41m bg\u001b[0m");
    /* bold 跨片段延续，直到 \x1b[0m 复位 */
    expect(segs.map((s) => s.styles)).toEqual([
      ["bold"],
      ["red-bright", "bold"],
      ["red-bright", "red-bg", "bold"],
    ]);
  });

  it("22/39/49 分别复位 bold、前景、背景", () => {
    const segs = parseAnsiSegments("\u001b[1;31mX\u001b[22mY\u001b[39mZ");
    /* 22 只复位 bold，39 才复位前景色 */
    expect(segs.map((s) => s.styles)).toEqual([["red", "bold"], ["red"], undefined]);
  });

  it("38;5;n / 38;2;r;g;b 不误染后续文本", () => {
    const segs = parseAnsiSegments("\u001b[38;5;208mhi\u001b[0m|tail");
    expect(segs.every((s) => s.styles?.includes("red") !== true)).toBe(true);
    expect(segs.at(-1)).toEqual({ text: "|tail" });
  });

  it(String.raw`空参数 \x1b[m 等价复位`, () => {
    const segs = parseAnsiSegments("\u001b[31ma\u001b[mb");
    expect(segs).toEqual([{ text: "a", styles: ["red"] }, { text: "b" }]);
  });

  it("空文本返回空数组", () => {
    expect(parseAnsiSegments("")).toEqual([]);
  });
});

describe("parseOllamaLogText（logrus 纯文本语义上色）", () => {
  it("level=INFO 行：时间戳前缀调暗、level 绿色、正文默认", () => {
    const segments = parseOllamaLogText(
      '[2026-09-06 14:27:22] [err] time=2026-09-06T14:27:22+08:00 level=INFO source=routes.go:2008 msg="Listening on 127.0.0.1:11434"',
    );
    const dim = segments.find((s) => s.styles?.includes("dim") === true);
    expect(dim?.text).toContain("[2026-09-06 14:27:22]");
    const green = segments.find((s) => s.styles?.includes("green") === true);
    expect(green?.text).toBe("level=INFO");
    expect(segments.some((s) => s.text.includes("Listening on"))).toBe(true);
  });

  it("level=ERROR 行标红；无 level= 的行走原样解析", () => {
    const segments = parseOllamaLogText('[err] level=ERROR msg="boom"\nplain line without level');
    expect(segments.find((s) => s.styles?.includes("red") === true)?.text).toBe("level=ERROR");
    expect(segments.some((s) => s.text.includes("plain line"))).toBe(true);
  });

  it("level=WARN 黄色；行间保留换行", () => {
    const segments = parseOllamaLogText('level=WARN msg="a"\nlevel=WARN msg="b"');
    expect(segments.filter((s) => s.styles?.includes("yellow") === true)).toHaveLength(2);
    expect(segments.filter((s) => s.text === "\n")).toHaveLength(1);
  });
});

describe("createAnsiSegmentParser — 流式解析与一次性解析逐段等价（ISSUE #4558）", () => {
  /**
   * 归一化：合并**相邻同样式**的片段。流式喂入的切割点可能落在一段文字
   * 中间（"err" | "or" 两个红色片段），与全文一次解析的片段边界不必逐段
   * 一致 —— 渲染等价的判据是「合并相邻同样式后逐段相等」。
   */
  function normalize(segs: Array<AnsiSegment>): Array<AnsiSegment> {
    const out: Array<AnsiSegment> = [];
    for (const seg of segs) {
      const key = seg.styles?.join("+") ?? "";
      const last = out.at(-1);
      if (last !== undefined && (last.styles?.join("+") ?? "") === key) {
        last.text += seg.text;
        continue;
      }
      out.push(seg.styles === undefined ? { ...seg } : { ...seg, styles: [...seg.styles] });
    }
    return out;
  }

  it("跨调用延续 SGR 状态：分段喂入与全文一次解析结果相同", () => {
    const full = "start \u001b[31merror\u001b[0m ok\nnext \u001b[32mdone\u001b[0m\n";
    const incremental = (() => {
      const parse = createAnsiSegmentParser();
      const a = parse(full.slice(0, 14));
      const b = parse(full.slice(14));
      return [...a, ...b];
    })();
    expect(normalize(incremental)).toEqual(normalize(parseAnsiSegments(full)));
  });

  it("未闭合的颜色跨调用延续、0m 复位同样跨调用生效", () => {
    const parse = createAnsiSegmentParser();
    const first = parse("A\u001b[31mred");
    expect(first.at(-1)?.styles).toEqual(["red"]);
    const second = parse("more\u001b[0mplain");
    expect(second.at(-1)?.styles).toBeUndefined();
  });

  it("每段解析空文本返回空数组（不打断状态）", () => {
    const parse = createAnsiSegmentParser();
    const first = parse("A\u001b[31mred");
    expect(parse("")).toEqual([]);
    /* red 状态延续到这段；0m 之后没有更多文本，最后一段仍是 reset 前的红色。 */
    const tail = parse("tail\u001b[0m");
    expect(tail.at(-1)?.styles).toEqual(first.at(-1)?.styles);
    expect(tail.at(-1)?.text).toBe("tail");
  });
});

describe("wrapAnsi（SGR 唯一写侧出口）", () => {
  it("套样式后再解析，得到等价的带样式片段（写侧/读侧同表）", () => {
    const wrapped = wrapAnsi("标题", ["cyan", "bold"]);
    expect(parseAnsiSegments(wrapped)).toEqual([{ text: "标题", styles: ["cyan", "bold"] }]);
  });

  it("尾部复位：拼接后续正文不会被染色", () => {
    const wrapped = `${wrapAnsi("标题", ["magenta", "bold"])}正文`;
    expect(parseAnsiSegments(wrapped)).toEqual([
      { text: "标题", styles: ["magenta", "bold"] },
      { text: "正文" },
    ]);
  });

  it("无有效样式键时原样返回", () => {
    expect(wrapAnsi("标题", [])).toBe("标题");
  });
});
