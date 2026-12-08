import { expect, test, type Page } from "@playwright/test";

/**
 * 纯图标按钮的图标必须**光学居中**（ISSUE #6223）：按真实 rect 量 button 与 svg
 * 的中心差、并核对左右 / 上下内边距对称 —— 只验 class 存在抓不到「class 都对、
 * 盒子却不对称」那一类（`has-data-[icon=inline-start]:pl-*` 只在有 data-icon 子节点
 * 时生效，静态看类名看不出它有没有命中）。
 */
async function expectIconOnlyCentered(page: Page, name: string): Promise<void> {
  const button = page.getByRole("button", { name, exact: true }).first();
  await expect(button, `${name}：纯图标按钮不在场`).toBeVisible();
  const m = await button.evaluate((el) => {
    const svg = el.querySelector("svg");
    const box = el.getBoundingClientRect();
    const icon = svg?.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      dx: icon ? icon.left + icon.width / 2 - (box.left + box.width / 2) : Number.NaN,
      dy: icon ? icon.top + icon.height / 2 - (box.top + box.height / 2) : Number.NaN,
      pl: Number.parseFloat(cs.paddingLeft),
      pr: Number.parseFloat(cs.paddingRight),
      pt: Number.parseFloat(cs.paddingTop),
      pb: Number.parseFloat(cs.paddingBottom),
      w: box.width,
      h: box.height,
    };
  });
  expect(Number.isNaN(m.dx), `${name}：按钮里没有 svg`).toBe(false);
  expect(Math.abs(m.dx), `${name}：图标水平偏心 ${m.dx}px`).toBeLessThanOrEqual(0.5);
  expect(Math.abs(m.dy), `${name}：图标垂直偏心 ${m.dy}px`).toBeLessThanOrEqual(0.5);
  expect(m.pl, `${name}：左右内边距不对称 L${m.pl}/R${m.pr}`).toBeCloseTo(m.pr, 1);
  expect(m.pt, `${name}：上下内边距不对称 T${m.pt}/B${m.pb}`).toBeCloseTo(m.pb, 1);
  expect(Math.abs(m.w - m.h), `${name}：纯图标按钮不是方形 ${m.w}×${m.h}`).toBeLessThanOrEqual(1);
}

/**
 * ISSUE #3525：UI 控件总览页（/ui-kit）的运行时守卫。
 *
 * 此前该页在浏览器里报三类错（tsc / build / 静态测试全都看不见）：
 *   1. button 套 button（OptionListPopover 的 trigger 塞了 <Button>）→ 无效 HTML → 水合失败；
 *   2. NavigationMenuTrigger render 成 <Link>（锚点）却没关 nativeButton → base-ui 运行时不变量报错；
 *   3. CodeBlock 高亮 `bash` 但 shiki 预载语言表没有 bash → ShikiError。
 * 本用例把「真实浏览器里零 console error / 零未捕获异常」变成门禁：这正是静态检查
 * 覆盖不到的那一档（水合只在 DOM 里发生，shiki 语言是动态 import 后才校验）。
 * 标 @critical：控件页是全部基元的陈列面，它水合失败意味着同样的坑也会埋在生产页面里。
 */
test.describe("UI 控件总览", () => {
  test("@critical /ui-kit 渲染完整且浏览器控制台零报错", async ({ page }) => {
    const consoleErrors: Array<string> = [];
    const pageErrors: Array<string> = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    await page.goto("/ui-kit");

    // 页面骨架：标题与三段代表分区都真实渲染（文案来自 ui-kit-gallery*.tsx）
    await expect(page.getByRole("heading", { name: "UI 控件总览" })).toBeVisible();
    await expect(page.getByText("按钮、徽标与状态件").first()).toBeVisible();
    await expect(page.getByText("数据展示与杂项").first()).toBeVisible();

    // 主体控件交互可用：主题开关翻面不抛错（顺带覆盖 next-themes 链路）
    await page.getByRole("button", { name: "浅色", exact: true }).click();
    await page.getByRole("button", { name: "深色", exact: true }).click();

    expect(pageErrors, "未捕获的页面异常").toEqual([]);
    expect(consoleErrors, "浏览器 console error").toEqual([]);
  });

  test("@critical 全部基元都能用滚轮看到（ISSUE #3798）", async ({ page }) => {
    await page.goto("/ui-kit");
    /* 滚动锚用文档型容器的公共标记（`DocumentFrame` 的 `data-document-scroll`），
       不认本页自己的 `data-slot`：后者是 #6108 之前的写法，那一轮把这一屏并进
       统一容器时随节点一起没了，而用例当时没跟上 ⇒ 每日档连红三天（ISSUE #6171）。
       公共标记还有第二个好处 —— 页签与独立路由两个挂载点共用同一份实现，谁都没有
       理由再给自己发一个新名字。 */
    const scroller = page.locator("[data-document-scroll]");
    await expect(scroller).toBeVisible();

    /* 只断言「有 overflow-y-auto」是空的：容器没溢出时 scrollTop 恒为 0，
       而诉求正是「内容看不全」。先量内容真的比容器高，再滚到底看最后一节。 */
    const metrics = await scroller.evaluate((el) => ({
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }));
    expect(metrics.scrollHeight, "内容应高于可视区").toBeGreaterThan(metrics.clientHeight);

    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect.poll(async () => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    /* 真滚到底，不是只挪了一点：容器底与内容底对齐。 */
    const reachedBottom = await scroller.evaluate(
      (el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
    );
    expect(reachedBottom, "滚动容器没能滚到内容底部").toBe(true);
    /* 最后一节真的落进视口 —— 判的是「看得全」，不是「有个 overflow 值」。
       只钉节标题会误判：滚到底时标题已被卷上去，但整节内容还在视口里。 */
    const lastSection = page.locator("section").filter({ hasText: "数据展示与杂项" }).last();
    await expect(lastSection).toBeInViewport();
  });

  /* ISSUE #6223 的回归口径：真浏览器量 rect，而不是只验 class 存在。 */
  test("纯图标档（icon / icon-sm / icon-xs）的图标居中、内边距对称、盒子方形", async ({ page }) => {
    await page.goto("/ui-kit");
    for (const name of ["下载", "收藏", "压缩"] as const) {
      // oxlint-disable-next-line no-await-in-loop -- e2e 按轮次串行取元素/断言，并行会让失败归因与截图错位
      await expectIconOnlyCentered(page, name);
    }
  });
});
