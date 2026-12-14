// @vitest-environment happy-dom
/**
 * 工具台页面 · 分类切换与搜索回归（ISSUE #6310）。
 *
 * 页面是手写静态 JS（`tools/toolbox/public/app.js`，不进 tsc），这里用 happy-dom
 * 挂上真实 `index.html` 的 body、桩掉 `fetch("/api/tools")`，再原生 import 页面脚本，
 * 断言「切分类只显示该组」「当前工具不在新组时自动选第一条」「搜索自动回到全部」。
 *
 * 页面脚本用**带 query 的原生 import** 加载（不经 Vite 分析，也不拉进 tsc 的
 * `.ts` 程序图）：每次 mount 换个 query，避免 ESM 缓存把上一份 DOM 的状态带进来。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

const ROOT = process.cwd();
const INDEX = join(ROOT, "tools", "toolbox", "public", "index.html");
const APP = pathToFileURL(join(ROOT, "tools", "toolbox", "public", "app.js"));
let mountCase = 0;

const CATALOG = {
  generatedAt: "2026-12-08T00:00:00.000Z",
  platform: "win32",
  groups: [
    {
      id: "script:design",
      label: "设计审计",
      hint: "设计审计的提示",
      items: [
        tool("design:audit", "design:audit", "设计审计", {
          danger: true,
          targets: [".codegraph/（索引）"],
        }),
        tool("design:audit:render", "design:audit:render", "设计审计"),
      ],
    },
    {
      id: "script:quality",
      label: "质量门禁",
      hint: "质量门禁的提示",
      items: [
        tool("check:toolchain", "check:toolchain", "质量门禁"),
        tool("lint", "lint", "质量门禁"),
      ],
    },
  ],
};

function tool(
  id: string,
  label: string,
  groupLabel: string,
  options: { danger?: boolean; targets?: Array<string> } = {},
): Record<string, unknown> {
  return {
    id,
    label,
    description: `${label} 的说明`,
    command: `pnpm run ${label}`,
    groupId: "g",
    groupLabel,
    kind: "script",
    platform: "all",
    danger: options.danger ?? false,
    longRunning: false,
    source: `package.json#scripts.${label}`,
    targets: options.targets ?? [],
  };
}

/**
 * 取 `index.html` 的 body，并去掉所有 `script` / `link` 元素。
 *
 * 用 DOM 解析而不是正则剥标签（CodeQL #6404 / #6405）：正则要处理大小写混写
 * （`<SCRIPT>`）与嵌套（`<<script>`），单趟 replaceAll 都可能留下可执行片段。
 * 先按大小写不敏感的 `<body>` 边界切出正文，再交给 **inert 的 `<template>`** 解析
 * （template 内容不连文档，脚本 / 样式表不会被加载），最后按 DOM 节点删除 ——
 * 不依赖标签文本的形状，也不会像 DOMParser 那样去拉 head 里的外部样式。
 */
function bodyHtmlWithoutScripts(html: string): string {
  const lower = html.toLowerCase();
  const bodyStart = lower.indexOf("<body");
  const bodyOpenEnd = bodyStart === -1 ? -1 : html.indexOf(">", bodyStart);
  const bodyEnd = lower.lastIndexOf("</body>");
  if (bodyStart === -1 || bodyOpenEnd === -1 || bodyEnd === -1) {
    throw new Error("index.html 里读不到 body");
  }
  const template = document.createElement("template");
  template.innerHTML = html.slice(bodyOpenEnd + 1, bodyEnd);
  for (const node of template.content.querySelectorAll("script, link")) {
    node.remove();
  }
  return template.innerHTML;
}

function bodyOfIndex(): string {
  return bodyHtmlWithoutScripts(readFileSync(INDEX, "utf8"));
}

function need<T>(value: T | null, what: string): T {
  if (value === null) {
    throw new Error(`缺少 ${what}`);
  }
  return value;
}

/**
 * 这一发 fetch 是不是打给 `/api/run` 的。谓词提到模块级，是为了在 `vi.waitFor(() => …)` 里
 * 只留一层内联箭头 —— 再套一层就撞 `max-nested-callbacks`（本仓 3 层上限）。
 * @param {Array<unknown>} call 一次 fetch 的参数列表
 * @returns {boolean} true ⇒ 那是启动执行的请求
 */
function isRunCall(call: Array<unknown>): boolean {
  return String(call[0]) === "/api/run";
}

/**
 * 页内确认弹窗（`<dialog id="confirm">`，ISSUE #6444 / #6536 起替换 `window.confirm`）的正文读数。
 * @returns {string} `#confirm-body` 的文本
 */
function confirmBody(): string {
  return need(document.querySelector("#confirm-body"), "#confirm-body").textContent;
}

/**
 * 回答那个弹窗：`confirmAction()` 认的是「`close` 事件 + `returnValue === "ok"`」
 * （`app.js:32`），所以这里直接置值并派发 `close` —— 不靠点 submit 按钮，
 * happy-dom 对 `<form method="dialog">` 的提交回写不作保证。
 * @param {boolean} ok true = 确认，false = 取消
 */
function answerConfirm(ok: boolean): void {
  const dialog = need(document.querySelector<HTMLDialogElement>("#confirm"), "#confirm");
  dialog.returnValue = ok ? "ok" : "cancel";
  dialog.dispatchEvent(new Event("close"));
}

function groupSelect(): HTMLSelectElement {
  return need(document.querySelector<HTMLSelectElement>("#group-filter"), "#group-filter");
}

function searchBox(): HTMLInputElement {
  return need(document.querySelector<HTMLInputElement>("#search"), "#search");
}

function titles(): Array<string | null> {
  return [...document.querySelectorAll("#list .group-title")].map((node) => node.textContent);
}

function itemNames(): Array<string | null> {
  return [...document.querySelectorAll("#list .item-name")].map((node) => node.textContent);
}

function item(name: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>("#list .item")].find(
      (node) => node.querySelector(".item-name")?.textContent === name,
    ) ?? null
  );
}

function sse(events: Array<Record<string, unknown>>): string {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

async function mount(): Promise<ReturnType<typeof vi.fn>> {
  vi.resetModules();
  document.body.innerHTML = bodyOfIndex();
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "/api/tools") {
      return new Response(JSON.stringify(CATALOG), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      });
    }
    if (url === "/api/run") {
      return new Response(
        sse([
          { type: "start", command: "pnpm run check:toolchain" },
          { type: "out", text: "第一行输出\n" },
          { type: "exit", code: 0, durationMs: 1200, killed: false },
          {
            type: "suggestions",
            id: "check:toolchain",
            items: [
              { command: "pnpm db:migrate", label: "迁移" },
              { command: "pnpm agent:index --init", label: "建索引" },
            ],
          },
        ]),
        { headers: { "Content-Type": "text/event-stream" }, status: 200 },
      );
    }
    if (url === "/api/run-suggestion") {
      return new Response(
        sse([
          { type: "start", command: "pnpm agent:index --init" },
          { type: "out", text: "建议执行完成\n" },
          { type: "exit", code: 0, durationMs: 500, killed: false },
          { type: "suggestions", id: "check:toolchain", items: [] },
        ]),
        { headers: { "Content-Type": "text/event-stream" }, status: 200 },
      );
    }
    throw new Error(`没预料到的请求：${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  const url = new URL(APP);
  mountCase += 1;
  url.searchParams.set("case", String(mountCase));
  await import(/* @vite-ignore */ url.href);
  await vi.waitFor(() => {
    expect(document.querySelectorAll("#group-filter option")).toHaveLength(3);
  });
  return fetchMock;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("工具台 index.html 的 script 剥离（CodeQL #6404 / #6405）", () => {
  it("大小写混写与嵌套 script 都按 DOM 节点删除，正文保留", () => {
    const body = bodyHtmlWithoutScripts(
      "<html><body><SCRIPT>bad()</SCRIPT><p>keep</p><script>alsoBad()</script></body></html>",
    );
    expect(body).not.toContain("<script");
    expect(body).not.toContain("<SCRIPT");
    expect(body).toContain("keep");
  });
});

describe("工具台分类切换", () => {
  it("下拉列出「全部」与各分类计数，默认全部", async () => {
    await mount();
    const select = groupSelect();
    expect(select.value).toBe("all");
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "全部（4）",
      "设计审计（2）",
      "质量门禁（2）",
    ]);
    expect(titles()).toEqual(["设计审计（2）", "质量门禁（2）"]);
  });

  it("选分类后只显示该组；当前工具不在新组时自动选该组第一条", async () => {
    await mount();
    const select = groupSelect();
    select.value = "script:quality";
    select.dispatchEvent(new Event("change"));
    expect(titles()).toEqual(["质量门禁（2）"]);
    expect(itemNames()).toEqual(["check:toolchain", "lint"]);
    expect(need(document.querySelector("#label"), "#label").textContent).toBe("check:toolchain");

    select.value = "script:design";
    select.dispatchEvent(new Event("change"));
    expect(titles()).toEqual(["设计审计（2）"]);
    expect(need(document.querySelector("#label"), "#label").textContent).toBe("design:audit");
  });

  it("输入搜索自动回到「全部」，并跨分类命中", async () => {
    await mount();
    const select = groupSelect();
    select.value = "script:design";
    select.dispatchEvent(new Event("change"));
    expect(titles()).toEqual(["设计审计（2）"]);

    const search = searchBox();
    search.value = "lint";
    search.dispatchEvent(new Event("input"));
    expect(select.value).toBe("all");
    expect(titles()).toEqual(["质量门禁（1）"]);
    expect(itemNames()).toEqual(["lint"]);
  });

  it("日志跟随工具：跑完切走显示空，切回恢复该工具自己的输出", async () => {
    await mount();
    /* 初始选中的是第一条 design:audit；先切到 check:toolchain 再跑，
     * 才能验证「日志挂在跑它的那个工具上」。 */
    need(item("check:toolchain"), "check:toolchain 列表项").click();
    need(document.querySelector<HTMLButtonElement>("#run"), "#run").click();
    await vi.waitFor(() => {
      expect(need(document.querySelector("#verdict"), "#verdict").textContent).toContain(
        "完成（退出码 0",
      );
    });
    expect(need(document.querySelector("#output"), "#output").textContent).toContain("第一行输出");

    need(item("design:audit"), "design:audit 列表项").click();
    expect(need(document.querySelector("#label"), "#label").textContent).toBe("design:audit");
    expect(need(document.querySelector("#output"), "#output").textContent).toBe("");
    expect(need(document.querySelector<HTMLElement>("#verdict"), "#verdict").hidden).toBe(true);

    need(item("check:toolchain"), "check:toolchain 列表项").click();
    expect(need(document.querySelector("#label"), "#label").textContent).toBe("check:toolchain");
    expect(need(document.querySelector("#output"), "#output").textContent).toContain("第一行输出");
    expect(need(document.querySelector("#verdict"), "#verdict").textContent).toContain(
      "完成（退出码 0",
    );
  });

  it("输出里的下一步命令：多条给选项，执行只回传下标", async () => {
    const fetchMock = await mount();
    need(item("check:toolchain"), "check:toolchain 列表项").click();
    need(document.querySelector<HTMLButtonElement>("#run"), "#run").click();
    await vi.waitFor(() => {
      expect(need(document.querySelector<HTMLElement>("#suggestions"), "#suggestions").hidden).toBe(
        false,
      );
    });

    const select = need(
      document.querySelector<HTMLSelectElement>("#suggestion-select"),
      "#suggestion-select",
    );
    expect(select.hidden).toBe(false);
    expect([...select.options].map((option) => option.textContent)).toEqual([
      "pnpm db:migrate — 迁移",
      "pnpm agent:index --init — 建索引",
    ]);
    expect(
      need(document.querySelector("#suggestion-command"), "#suggestion-command").textContent,
    ).toBe("pnpm db:migrate");

    select.value = "1";
    select.dispatchEvent(new Event("change"));
    expect(
      need(document.querySelector("#suggestion-command"), "#suggestion-command").textContent,
    ).toBe("pnpm agent:index --init");
    need(document.querySelector<HTMLButtonElement>("#run-suggestion"), "#run-suggestion").click();
    /* 先过页内确认弹窗（#6536 起 `no-alert`：不再弹原生 confirm）—— 正文要点名要执行的命令。 */
    await vi.waitFor(() => {
      expect(confirmBody()).toContain("执行建议命令？");
    });
    expect(confirmBody()).toContain("pnpm agent:index --init");
    answerConfirm(true);
    /* 等**只有这一跑才会带来**的那行输出（`/api/run-suggestion` 的夹具正文）—— 不能等
     * `#verdict` 里的「完成（退出码 0」：第一跑就已经把它写上了，那会立刻为真、什么都没说清。 */
    await vi.waitFor(() => {
      expect(need(document.querySelector("#output"), "#output").textContent).toContain(
        "建议执行完成",
      );
    });
    /* 追加而不是覆盖：原诊断还在。 */
    expect(need(document.querySelector("#output"), "#output").textContent).toContain("第一行输出");
    /* 新输出没有再给建议 ⇒ 面板收起。 */
    expect(need(document.querySelector<HTMLElement>("#suggestions"), "#suggestions").hidden).toBe(
      true,
    );

    const calls: Array<Array<unknown>> = fetchMock.mock.calls;
    const call = calls.find(([url]) => String(url) === "/api/run-suggestion");
    expect(call).toBeTruthy();
    const init = call?.[1];
    const body =
      typeof init === "object" && init !== null && "body" in init ? init.body : undefined;
    expect(JSON.parse(String(body))).toEqual({ index: 1, toolId: "check:toolchain" });
  });

  it("会改文件的工具：详情与确认框都写出具体目标", async () => {
    const fetchMock = await mount();
    expect(need(document.querySelector("#label"), "#label").textContent).toBe("design:audit");
    expect(need(document.querySelector("#targets"), "#targets").textContent).toContain(
      "· .codegraph/（索引）",
    );

    /* #6536 起确认走页内 `<dialog id="confirm">`：断言读它的正文，不再桩 `window.confirm`
     * （那个桩已经不会被调用 —— 这正是主干那 2 条红的成因，见 ISSUE #6631）。 */
    need(document.querySelector<HTMLButtonElement>("#run"), "#run").click();
    await vi.waitFor(() => {
      expect(confirmBody()).toContain("会写入 / 影响：");
    });
    expect(confirmBody()).toContain("· .codegraph/（索引）");
    /* 取消 ⇒ 不启动进程（默认保守：只有 returnValue === "ok" 算确认）。 */
    answerConfirm(false);
    await vi.waitFor(() => {
      const calls: Array<Array<unknown>> = fetchMock.mock.calls;
      expect(calls.some(isRunCall)).toBe(false);
    });
  });
});
