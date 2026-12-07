// @vitest-environment jsdom
/**
 * 回归护栏：启动页日志区的**水平**滚动条贴在面板底边、纵向滚动不被两向挤压出纵条
 * （ISSUE #6218）。
 *
 * 现场（用户截图）：展开日志后，横条长在日志文字的最末一行下面、下面还留着半屏空白；
 * 同时纵向内容一高一低时两条滚动条互相挤压，右边出现一段错位的竖条。
 *
 * 根因是「两个方向各归哪一层」没有分工：纵滚在 `.log-scroll`、横滚在 `pre`，两者
 * 叠在同一块矩形里，而 `pre` 的横条位置由它自己的内容长度决定 —— 日志短的时候它就
 * 停在文字末尾。修法是把横向归给占满内容区宽度的 `pre`、纵向归给外层容器，并在
 * 外层显式 `overflow-x: hidden`（否则内容一宽，外层自己也会长出第二条横条）。
 *
 * 这里同时钉住 CSS（两个方向各归哪一层）与行为（横向归零、纵向贴底互不干扰）。
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, test } from "vitest";

import { isRecord } from "~/lib/is-record";

const ROOT = process.cwd();
/** 装进壳的那三份必须同形（`splash-assets-sync.test.ts` 守着内容一致）。 */
const PAGE_RELS = ["src-tauri/splash-assets/index.html", "public/splash.html"] as const;

/** 从 CSS 里取出某条选择器的声明块（页面只有这一段 `<style>`）。 */
function cssBlock(html: string, selector: string): string {
  /* 选择器里带 `.` 这类正则元字符（`.log-scroll`），先转义再拼。 */
  const escaped = selector.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const re = new RegExp(String.raw`${escaped}\s*\{([^}]*)\}`, "m");
  const body = re.exec(html)?.[1];
  if (body === undefined) throw new Error(`页面里找不到 ${selector} 的样式块`);
  return body;
}

function pageScript(html: string): string {
  const match = /<script>(?<body>[\s\S]*?)<\/script>/i.exec(html);
  const body = match?.groups?.body ?? "";
  if (body === "") throw new Error("启动页里找不到内联 <script>");
  return body;
}

const SCROLL_HEIGHT = 2000;
const CLIENT_HEIGHT = 300;

type SplashInternals = {
  renderLog: (text: string) => void;
};

function isSplashInternals(value: unknown): value is SplashInternals {
  return isRecord(value) && typeof value.renderLog === "function";
}

/** 把启动页装进当前 jsdom 文档并跑它的脚本（与 splash-log-scroll-follow 同一装载方式）。 */
function bootSplash(): {
  openPanel: () => void;
  pre: HTMLElement;
  renderLog: (text: string) => void;
  scroll: HTMLElement;
  setScrollTop: (value: number) => void;
} {
  const html = fs.readFileSync(path.join(ROOT, PAGE_RELS[0]), "utf8");
  document.documentElement.innerHTML = html;

  Object.defineProperty(window, "setInterval", { configurable: true, value: () => 0 });
  Object.defineProperty(window, "setTimeout", { configurable: true, value: () => 0 });
  window.console.warn = (): void => {
    /* 壳 IPC 与网络在用例里都不可用，页面会各喊一嗓子：与断言无关。 */
  };
  window.fetch = () => Promise.reject(new Error("网络在用例里不可用"));

  const evaluated: unknown = window.eval(`${pageScript(html)}\n;({ renderLog })`);
  if (!isSplashInternals(evaluated)) {
    throw new Error("启动页脚本没有交出可调用的 renderLog");
  }

  const scroll = document.getElementById("log-scroll")!;
  Object.defineProperty(scroll, "scrollHeight", {
    configurable: true,
    get: () => SCROLL_HEIGHT,
  });
  Object.defineProperty(scroll, "clientHeight", {
    configurable: true,
    get: () => CLIENT_HEIGHT,
  });

  return {
    scroll,
    pre: document.getElementById("log-pre")!,
    setScrollTop: (value: number) => {
      scroll.scrollTop = value;
      scroll.dispatchEvent(new window.Event("scroll"));
    },
    renderLog: evaluated.renderLog.bind(window),
    openPanel: () => {
      document
        .getElementById("log-btn")!
        .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    },
  };
}

describe("启动页日志区：横条的归属层", () => {
  /* 参数化一律 `test.for`（规范 §11.15）：一行原样进、回调自己解构。 */
  test.for(PAGE_RELS.map((rel) => [rel] as const))(
    "%s：横向滚动归 pre，外层纵向归容器",
    ([rel]) => {
      const html = fs.readFileSync(path.join(ROOT, rel), "utf8");
      const scrollCss = cssBlock(html, ".log-scroll");
      const preCss = cssBlock(html, ".log-panel pre");

      /* 横条挂在占满内容区宽度的 pre 上 —— 它贴着面板底边横贯整行。 */
      expect(preCss, "横向滚动要在 pre 上").toContain("overflow-x: auto");
      /* 纵向滚动只发生在外层；pre 不参与纵向滚动，否则两条条会互相挤压错位。 */
      expect(scrollCss, "纵向滚动要在 .log-scroll 上").toContain("overflow-y: auto");
      expect(scrollCss, "外层不许自己长横条").toContain("overflow-x: hidden");
      /* 左右内边距交给 pre：内边距留在外层会把横条缩进成「文字下面那一小条」。 */
      expect(scrollCss, "外层只留上下内边距").toMatch(/padding:\s*10px 0;/);
      expect(preCss, "pre 自带左右内边距").toMatch(/padding:\s*0 12px;/);
      /* 面板这一级不回滚（横条不许贴到卡片外面去）。 */
      expect(cssBlock(html, ".log-panel")).toContain("position: relative");
    },
  );
});

describe("启动页日志区：贴底与横向归零", () => {
  it("纵向贴底时把横向也归零（横着拖出去过也回得来）", () => {
    const env = bootSplash();
    env.openPanel();
    env.renderLog("[a] 第一批");
    expect(env.scroll.scrollTop).toBe(SCROLL_HEIGHT);

    env.pre.scrollLeft = 420;
    document
      .getElementById("log-latest")!
      .dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    expect(env.pre.scrollLeft, "「回到最新」要把横向一起拽回起点").toBe(0);
  });

  it("横向位置不影响纵向跟随判据（两向各归一层，互不干扰）", () => {
    const env = bootSplash();
    env.openPanel();
    env.renderLog("[a] 第一批");

    /* 只横向拖出去：纵向仍贴底 ⇒ 仍在跟随，刷新照旧贴底。 */
    env.pre.scrollLeft = 900;
    env.renderLog("[b] 第二批");
    expect(env.scroll.scrollTop, "纵向仍在跟随").toBe(SCROLL_HEIGHT);
    expect(env.pre.scrollLeft, "刷新不该改用户选中的横向位置").toBe(900);

    /* 上翻纵向之后，刷新一个像素都不动他。 */
    const parked = SCROLL_HEIGHT - CLIENT_HEIGHT - 800;
    env.setScrollTop(parked);
    env.renderLog("[c] 第三批");
    expect(env.scroll.scrollTop).toBe(parked);
  });
});
