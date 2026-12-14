import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * 三种形态顶部的**几何与样式契约**（ISSUE #3807 摆位、#4770 退役页签、#3824 全应用 chrome 统一）。
 *
 * 三种形态：
 *   · 主窗口 · 浏览器 —— 没有应用内标题行，内容列直接从 TopBar 起；
 *   · 主窗口 · Tauri 壳 —— 标题行（`TitleBar`）画在**内容列顶部**、x=侧栏右缘；
 *   · 整屏页 · Tauri 壳 —— 标题行（`WindowTitleBar`）画在**整窗第一行**、x=0。
 *
 * 三条判据（ISSUE #3824）：
 *   ① **样式同源**：两种壳形态下的标题行，其 `backgroundColor` / `borderBottomColor`
 *      计算值应完全相同（此前 `bg-panel` vs `bg-sidebar/40` 各写一份，切页那一帧有跳变）；
 *   ② **几何一致**：高度都是 `--spacing-title-bar`（36±1px）、三颗窗口按钮右缘 x 相同、
 *      窗口按钮计数为 3（按可访问名数，不按 `data-no-drag` 数 —— 标题行左侧那枚
 *      「主应用 ↔ ComfyUI 网页」切换（ISSUE #6294）同样带 `data-no-drag`）；
 *   ③ **主窗口侧栏贴顶**（#3807 不回退）+ **整屏页 chrome 标记就位**：整屏页有
 *      `[data-chrome-layout="full"]` 而主窗口没有；两处都不该再有 `data-shell`
 *      （`globals.css` 里那条把 `data-shell` 当选中前缀的让位规则与本单一起删除）。
 *
 * 这里量的是**几何 + 计算样式**而不是像素截图：三形态在同一浏览器里各开一个 context，
 * 壳态靠 `__TAURI_INTERNALS__` 摆形态（与 `overlay-boundary.spec.ts` 同一手法）。
 * 判据不写死 36 这类数字（36±1 只是让位抖动容差）；样式判据读 computedStyle，比对
 * 的是**同一份 class 串**（`WINDOW_CHROME_CLASS` 里的成员）在 DOM 上真的落到位。
 */
const VIEWPORT = { width: 1440, height: 900 };

async function openInShellMode(context: BrowserContext): Promise<Page> {
  await context.addInitScript(() => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: { invoke: () => null, transformCallback: () => 0 },
    });
  });
  return context.newPage();
}

/** 打开主窗口（`/workspace`）。`inShell=true` 打 Tauri 全局标记；`false` 走浏览器形态。 */
async function openWorkspace(browser: Browser, inShell: boolean): Promise<Page> {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = inShell ? await openInShellMode(context) : await context.newPage();
  await page.goto("/workspace", { waitUntil: "load" });
  /* 壳标题行是水合后按 `isDesktopShell()` 才挂上的，等它真到位再量。 */
  if (inShell) {
    await expect(page.locator('[data-slot="title-bar"]')).toBeVisible();
  } else {
    await expect(page.locator("header")).toBeVisible();
  }
  /* 侧栏容器也要等到真挂上（ISSUE #4946）：标题行先可见 ≠ 整个壳树都已就位，
   * 立刻量几何会读到「侧栏还不存在」的中间态（本地实测 sidebar.top = undefined）。 */
  await expect(page.locator('[data-slot="sidebar-container"]')).toBeVisible();
  return page;
}

/**
 * 打开整屏路由页（走 404 —— `src/app/not-found.tsx` 用 `ShellFullPage` 包，浏览器 / 壳
 * 形态由 hook 决定要不要画标题行）。挑一个**必然不存在**的路径，让 Next 命中 not-found。
 * 这里**不**去点 `Sidebar`——整屏页根本没有侧栏；量的是「这条 chrome 在不在、与主窗口同源否」。
 */
async function openFullPage(browser: Browser, inShell: boolean): Promise<Page> {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = inShell ? await openInShellMode(context) : await context.newPage();
  /* `/this-route-should-not-exist-3824` 走 not-found 边界；`waitUntil: "load"` 让水合完。 */
  await page.goto("/this-route-should-not-exist-3824", { waitUntil: "load" });
  if (inShell) {
    await expect(page.locator('[data-slot="title-bar"]')).toBeVisible();
    /* 让位规则的载体标记也要真在：水合前 `useTitleBarTabsActive()` 返回 false，
     * 光看 title-bar 会被 SSR fallback 蒙过去（ISSUE #4946 同一门道的教训）。 */
    await expect(page.locator('[data-chrome-layout="full"]')).toBeVisible();
  }
  return page;
}

type Rect = { height: number; left: number; top: number; width: number };

async function geometry(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string): Rect | null => {
      const el = document.querySelector(selector);
      if (!el) {
        return null;
      }
      const r = el.getBoundingClientRect();
      return {
        height: Math.round(r.height),
        left: Math.round(r.left),
        top: Math.round(r.top),
        width: Math.round(r.width),
      };
    };
    const style = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) {
        return null;
      }
      const cs = getComputedStyle(el);
      return {
        backgroundColor: cs.backgroundColor,
        borderBottomColor: cs.borderBottomColor,
        borderBottomWidth: cs.borderBottomWidth,
      };
    };
    const bar = document.querySelector('[data-slot="title-bar"]');
    /* 只数三颗窗口按钮（最小化 / 最大化-还原 / 关闭）：标题行左侧的切换按钮同样带
     * `data-no-drag`（它也不该被拖拽吞掉），按属性整条数会把它算进来。 */
    const controls = bar
      ? [...bar.querySelectorAll("button[data-no-drag]")].filter((btn) => {
          const name = btn.getAttribute("aria-label") ?? "";
          return ["最大化", "向下还原", "最小化", "关闭"].includes(name);
        })
      : [];
    /* 最右边那颗按钮的右缘：主窗口与整屏页都应是**同一个**（窗口按钮被推到右端，
     * ISSUE #1918 说的那格 `flex-1` 兜底不许丢）。 */
    let rightmostButtonRight: number | null = null;
    const last = [...controls].at(-1);
    if (last instanceof HTMLElement) {
      rightmostButtonRight = Math.round(last.getBoundingClientRect().right);
    }
    return {
      shellMark: document.querySelector("[data-shell]") !== null,
      chromeLayoutFull: document.querySelector('[data-chrome-layout="full"]') !== null,
      sidebar: rect('[data-slot="sidebar-container"]'),
      inset: rect('[data-slot="sidebar-inset"]'),
      titleBar: rect('[data-slot="title-bar"]'),
      titleBarStyle: style('[data-slot="title-bar"]'),
      noDragButtonCount: controls.length,
      rightmostButtonRight,
      topBar: rect("header"),
      home: rect('[data-view="home"]'),
    };
  });
}

test.describe("三形态顶部几何与样式契约 @critical", () => {
  test("浏览器与 Tauri 壳主窗口：侧栏、内容列都从 y=0 起；标题行只在壳态、贴内容列（ISSUE #3807/#4770）", async ({
    browser,
  }) => {
    const browserPage = await openWorkspace(browser, false);
    const shellPage = await openWorkspace(browser, true);
    try {
      const web = await geometry(browserPage);
      const shell = await geometry(shellPage);

      /* ① 侧栏贴顶：这一格收口前壳态是 36px（[data-shell] 让位）。 */
      expect(web.sidebar?.top, "浏览器态侧栏应贴视口顶").toBe(0);
      expect(shell.sidebar?.top, "壳态侧栏不该再为标题行让位").toBe(0);
      expect(shell.inset?.top, "壳态内容列应贴视口顶").toBe(0);
      expect(shell.shellMark, "主窗口不该再打 data-shell（#3807 后已下线）").toBe(false);
      /* ISSUE #3824：`data-chrome-layout` 只属于整屏页 —— 主窗口不该打它。 */
      expect(shell.chromeLayoutFull, "主窗口不该打整屏页独有的布局标记 data-chrome-layout").toBe(
        false,
      );

      /* ② 标题行只在壳态：贴内容列顶（top=0、左缘 = 侧栏右缘），且**没有页签**
         —— 页签栏已退役到侧栏「临时页签」组（ISSUE #4770）。 */
      expect(web.titleBar).toBeNull();
      expect(shell.titleBar).not.toBeNull();
      expect(shell.titleBar?.top).toBe(0);
      expect(shell.titleBar?.left, "标题行左缘应等于内容列左缘（侧栏右缘）").toBe(
        shell.inset?.left,
      );
      expect(shell.titleBar?.width, "标题行宽度应等于内容列").toBe(shell.inset?.width);
      expect(
        await shellPage.locator('[data-slot="title-bar"] [role="tab"]').count(),
        "标题行上不应再有页签",
      ).toBe(0);

      /* ③ 首页内容起点：两形态都从「标题行（壳态才有）+ TopBar」之后开始，
         差值应恰好是一条标题行的高度，不允许再长出别的层。 */
      expect(web.home).not.toBeNull();
      expect(shell.home).not.toBeNull();
      expect((shell.home?.top ?? 0) - (web.home?.top ?? 0)).toBe(shell.titleBar?.height ?? 0);

      /* ④ 窗口功能没被「退役」掉：无边框窗口的三颗按钮仍在标题行上。 */
      expect(shell.noDragButtonCount).toBe(3);
    } finally {
      await browserPage.context().close();
      await shellPage.context().close();
    }
  });

  test("两种壳形态的标题行样式同源：底色 / 下边框 computedStyle 一致（ISSUE #3824 核心判据）", async ({
    browser,
  }) => {
    /* 主窗口壳态（TitleBar 落在内容列顶）与整屏页壳态（WindowTitleBar 落在整窗顶）
     * 用的是同一份 `WINDOW_CHROME_CLASS`；这条断言拦的就是「下次改一个组件、
     * 另一个又漂」的老路——以前是 `bg-sidebar/40 border-border` vs `bg-panel
     * border-border-subtle` 的漂移，肉眼能看到切页时那 160px 左段突然变亮。 */
    const shellMain = await openWorkspace(browser, true);
    const shellFull = await openFullPage(browser, true);
    try {
      const main = await geometry(shellMain);
      const full = await geometry(shellFull);
      expect(main.titleBarStyle, "主窗口壳态标题行没读到").not.toBeNull();
      expect(full.titleBarStyle, "整屏页壳态标题行没读到").not.toBeNull();
      /* 底色与下边框完全一致（同一份 class 串 → 同一份 computedStyle）。 */
      expect(full.titleBarStyle?.backgroundColor).toBe(main.titleBarStyle?.backgroundColor);
      expect(full.titleBarStyle?.borderBottomColor).toBe(main.titleBarStyle?.borderBottomColor);
      expect(full.titleBarStyle?.borderBottomWidth).toBe(main.titleBarStyle?.borderBottomWidth);

      /* 高度：`--spacing-title-bar` = 36px，两形态差 ≤1（让位抖动的容差）。 */
      expect(
        Math.abs((main.titleBar?.height ?? 0) - (full.titleBar?.height ?? 0)),
      ).toBeLessThanOrEqual(1);
      expect(main.titleBar?.height).toBeGreaterThanOrEqual(35);
      expect(main.titleBar?.height).toBeLessThanOrEqual(37);

      /* 右缘 x：三颗窗口按钮的最右一颗在**同一 x** —— 都钉在视口右边、
       * 不因横向布局不同（主窗口在内容列、整屏页铺满）而漂出（ISSUE #1918）。 */
      expect(full.rightmostButtonRight).not.toBeNull();
      expect(main.rightmostButtonRight).not.toBeNull();
      expect(full.rightmostButtonRight, "整屏页三颗按钮的最右缘应与主窗口一致").toBe(
        main.rightmostButtonRight,
      );

      /* 两处标题行上 `button[data-no-drag]` 计数都是 3：拖拽判定不误吃按钮。 */
      expect(main.noDragButtonCount).toBe(3);
      expect(full.noDragButtonCount).toBe(3);
    } finally {
      await shellMain.context().close();
      await shellFull.context().close();
    }
  });

  test("整屏页壳态：标题行铺满整窗、内容从 y=36 起；浏览器态整屏页无标题行（ISSUE #3824）", async ({
    browser,
  }) => {
    const fullShell = await openFullPage(browser, true);
    const fullBrowser = await openFullPage(browser, false);
    try {
      const shell = await geometry(fullShell);
      const web = await geometry(fullBrowser);

      /* 整屏页的 chrome 标记就位；`data-shell` 已下线（旧让位规则的选中前缀）。 */
      expect(shell.chromeLayoutFull).toBe(true);
      expect(shell.shellMark, "`data-shell` 已随 ISSUE #3824 下线").toBe(false);
      expect(web.chromeLayoutFull).toBe(false);

      /* 壳态：标题行铺满整窗宽（无侧栏，故左缘 = 视口 x=0），高 36；内容区从 y=36 起。 */
      expect(shell.titleBar?.top).toBe(0);
      expect(shell.titleBar?.left).toBe(0);
      expect(shell.titleBar?.width).toBe(VIEWPORT.width);
      expect(shell.titleBar?.height).toBeGreaterThanOrEqual(35);
      expect(shell.titleBar?.height).toBeLessThanOrEqual(37);

      /* 浏览器 / dev 形态：整屏页没有应用内标题行（系统窗口自己给）。 */
      expect(web.titleBar).toBeNull();
    } finally {
      await fullShell.context().close();
      await fullBrowser.context().close();
    }
  });

  test("侧栏折叠成图标轨时，壳态标题行的左缘跟着收窄（不留在 160px）", async ({ browser }) => {
    const shellPage = await openWorkspace(browser, true);
    try {
      const expanded = (await geometry(shellPage)).titleBar?.left ?? 0;
      await shellPage.setViewportSize({ width: 1100, height: 800 });
      await expect(shellPage.locator('[data-slot="sidebar"]')).toHaveAttribute(
        "data-state",
        "collapsed",
      );
      /* 侧栏宽度走 200ms transition（ISSUE #4946）：`data-state` 翻转 ≠ 几何到位，
       * 立刻量会读到展开态的 160（CI 实测恰好 160）。等左缘真的收进去再断言
       * —— 等动画收敛，不是抬断言超时。 */
      await expect
        .poll(async () => (await geometry(shellPage)).titleBar?.left ?? 999, { timeout: 5000 })
        .toBeLessThan(160);
      const collapsed = (await geometry(shellPage)).titleBar?.left ?? 0;
      expect(collapsed, "折叠后标题行仍钉在展开态的左缘 = 又退回按整窗算偏移").toBeLessThan(
        expanded,
      );
      expect(collapsed).toBeLessThan(160);
    } finally {
      await shellPage.context().close();
    }
  });
});
