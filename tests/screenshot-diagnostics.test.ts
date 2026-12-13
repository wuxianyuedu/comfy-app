import { describe, expect, it } from "vitest";

import {
  BROWSER_ERROR_LIMIT,
  DIAGNOSTIC_TAIL_LINES,
  blankAcceptance,
  blankVerdict,
  collectBrowserError,
  databaseDriftHint,
  describeCaptureFailure,
  tailLines,
  toBlankReading,
} from "../scripts/devtools/screenshot-diagnostics.mjs";

/**
 * `scripts/devtools/screenshot.mjs` 的诊断面（ISSUE #6470）。
 *
 * 上一单 #6467 的现场：`--wait-for` 超时，工具只打了那句 playwright 的 timeout，
 * 而 dev server 日志里明明有 `no such column: origin`（开发库 schema 落后）——
 * 交付的人只能自己去起服务、翻终端、翻 `db.sqlite` 才定位。
 *
 * 这一批用例钉住两件事：**失败时念得出已经抓到的现场**，**骨架态不许静默报成功**。
 * 判据全在纯函数里，所以不用真起 dev server / 真等 60s 超时就能验。
 */
describe("tailLines —— 失败时念的日志尾巴", () => {
  it("留末尾若干行，丢掉空行（日志里的空行不占配额）", () => {
    expect(tailLines(["a", "", "  ", "b", "c"])).toEqual(["a", "b", "c"]);
  });

  it("超过上限只留最后 limit 行（dev server 能刷出几百行）", () => {
    const many = Array.from({ length: DIAGNOSTIC_TAIL_LINES + 5 }, (_, i) => `line-${String(i)}`);
    const kept = tailLines(many);
    expect(kept).toHaveLength(DIAGNOSTIC_TAIL_LINES);
    expect(kept.at(-1)).toBe(`line-${String(DIAGNOSTIC_TAIL_LINES + 4)}`);
    expect(tailLines(many, 2)).toEqual(["line-33", "line-34"]);
  });

  it("全空给空数组（不是 ['']）", () => {
    expect(tailLines([])).toEqual([]);
    expect(tailLines(["", "   "])).toEqual([]);
  });
});

describe("collectBrowserError —— 浏览器侧 error 级读数", () => {
  it("收进 sink，并把多行错误压成一行", () => {
    const sink: Array<string> = [];
    collectBrowserError(sink, "console.error: TypeError: boom\n  at /a-very/long/stack");
    expect(sink).toEqual(["console.error: TypeError: boom at /a-very/long/stack"]);
  });

  it("空串不收（不许刷出一堆空行）", () => {
    const sink: Array<string> = [];
    collectBrowserError(sink, "   ");
    expect(sink).toEqual([]);
  });

  it("超上限丢最老的（长跑页面能刷几千条）", () => {
    const sink: Array<string> = [];
    for (let i = 0; i < BROWSER_ERROR_LIMIT + 3; i += 1) {
      collectBrowserError(sink, `err-${String(i)}`);
    }
    expect(sink).toHaveLength(BROWSER_ERROR_LIMIT);
    expect(sink.at(-1)).toBe(`err-${String(BROWSER_ERROR_LIMIT + 2)}`);
    expect(sink[0]).toBe("err-3");
  });
});

describe("databaseDriftHint —— 「开发库 schema 落后」那一句（#6467 的真根因）", () => {
  it("命中 no such column 时点名原文并给出口", () => {
    const hint = databaseDriftHint(["⨯ DrizzleQueryError", "no such column: origin"]);
    expect(hint).not.toBeNull();
    expect(hint).toContain("no such column: origin");
    expect(hint).toContain("pnpm db:push");
  });

  it("别的不相关日志不给提示（宁可不猜）", () => {
    expect(databaseDriftHint(["✓ Compiled /workspace in 2.1s"])).toBeNull();
    expect(databaseDriftHint([])).toBeNull();
  });
});

describe("describeCaptureFailure —— 失败时念得出根因（ISSUE #6470 第 1 条）", () => {
  it("#6467 现场：timeout 之外把 dev server 日志与漂移提示一起念出来", () => {
    const text = describeCaptureFailure({
      browserErrors: [],
      message: "page.waitForSelector: Timeout 60000ms exceeded.",
      route: "/workspace",
      serverLog: [
        "▲ Next.js 16.4.6 (turbopack)",
        "✓ Compiled /workspace in 2.1s",
        "⨯ DrizzleQueryError: Failed query: select * from workflow_template",
        "no such column: origin",
      ],
    });
    /* 原来那句也在（不许信息丢失），日志尾巴与漂移提示是新增的。 */
    expect(text).toContain("截图失败（/workspace）");
    expect(text).toContain("Timeout 60000ms exceeded");
    expect(text).toContain("Compiled /workspace in 2.1s");
    expect(text).toContain("no such column: origin");
    expect(text).toContain("pnpm db:push");
    /* 浏览器侧没有读数时也要明说「这里是 0 条」，别让读者以为那一段被吞了。 */
    expect(text).toContain("0 条 error 级");
  });

  it("浏览器侧有 error 级时逐条念出来（前端的错与后端的错长得不一样）", () => {
    const text = describeCaptureFailure({
      browserErrors: [
        "console.error: tRPC failed with status 500",
        "pageerror: Cannot read properties of undefined",
      ],
      message: "page.goto: net::ERR_ABORTED",
      route: "/",
      serverLog: ["ready in 900ms"],
    });
    expect(text).toContain("error 级 2 条");
    expect(text).toContain("console.error: tRPC failed with status 500");
    expect(text).toContain("pageerror: Cannot read properties of undefined");
  });

  it("复用的应用没有日志可念时，明说「不在本进程里」而不是装作没有", () => {
    const text = describeCaptureFailure({
      browserErrors: [],
      message: "boom",
      route: "/settings",
      serverLog: null,
    });
    expect(text).toContain("已经在跑");
    /* 空读数与「读数为零」是两件事：这两段都得给说法。 */
    expect(text).toContain("0 条 error 级");
  });

  it("末尾给三条可执行的下一步（判红的话要给得出出口）", () => {
    const text = describeCaptureFailure({
      browserErrors: [],
      message: "boom",
      route: "/",
      serverLog: [],
    });
    expect(text).toContain("--wait-for");
    expect(text).toContain("--settle 5000");
  });
});

describe("toBlankReading —— 跨进程回来的读数要能验形状（不靠类型断言）", () => {
  it("形状对 ⇒ 原样取两个字段", () => {
    expect(toBlankReading({ skeletons: 2, textLength: 99 })).toEqual({
      skeletons: 2,
      textLength: 99,
    });
  });

  it("形状不对 ⇒ null（调用方按「判不出」处理，不拦）", () => {
    expect(toBlankReading({ skeletons: "2", textLength: 99 })).toBeNull();
    expect(toBlankReading({ skeletons: 2 })).toBeNull();
    expect(toBlankReading({})).toBeNull();
    expect(toBlankReading(null)).toBeNull();
    expect(toBlankReading("2")).toBeNull();
    expect(toBlankReading(undefined)).toBeNull();
  });
});

describe("blankVerdict —— 这张图是不是真界面", () => {
  it("骨架还在场 ⇒ 判为骨架（理由是那个标记，不是形容词）", () => {
    const verdict = blankVerdict({ skeletons: 2, textLength: 120 });
    expect(verdict.blank).toBe(true);
    expect(verdict.reason).toContain("骨架");
    expect(verdict.reason).toContain("2");
  });

  it("可见文本 0 字 ⇒ 判为空白", () => {
    const verdict = blankVerdict({ skeletons: 0, textLength: 0 });
    expect(verdict.blank).toBe(true);
    expect(verdict.reason).toContain("0 字");
  });

  it("正常页面不误报（误报会让健康流程每次退 1，比漏报更坏）", () => {
    expect(blankVerdict({ skeletons: 0, textLength: 42 }).blank).toBe(false);
  });
});

describe("blankAcceptance —— loading 骨架不许报 ✓（ISSUE #6470 第 2 条）", () => {
  const blank = { blank: true, reason: "页面上还有 1 个 loading 骨架" };
  const real = { blank: false, reason: "" };

  it("给了 --wait-for 就不判（调用方点名的信号比启发式可靠）", () => {
    expect(blankAcceptance({ allowBlank: false, blank, waitFor: "text=官方" })).toEqual({
      fail: false,
      text: null,
    });
  });

  it("判为真界面 ⇒ 一句话都不用念", () => {
    expect(blankAcceptance({ allowBlank: false, blank: real, waitFor: null })).toEqual({
      fail: false,
      text: null,
    });
  });

  it("判为骨架且没放行 ⇒ 拦（退 1），文案给三条出口", () => {
    const gate = blankAcceptance({ allowBlank: false, blank, waitFor: null });
    expect(gate.fail).toBe(true);
    expect(gate.text).toContain("骨架");
    expect(gate.text).toContain("--wait-for");
    expect(gate.text).toContain("--allow-blank");
  });

  it("--allow-blank 显式放行 ⇒ 不拦，但仍然念一句", () => {
    const gate = blankAcceptance({ allowBlank: true, blank, waitFor: null });
    expect(gate.fail).toBe(false);
    expect(gate.text).toContain("--allow-blank");
  });
});
