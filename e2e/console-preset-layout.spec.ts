/* sequential-await: e2e 按轮次串行取元素/断言，并行会让失败归因与截图错位 */
import { expect, test, type Page } from "@playwright/test";

/**
 * 控制台「常用命令」分组头的排布账（ISSUE #1902，@critical）。出问题的是布局且是静默失效：分组头面板配 `basis-full`，
 * 行上没有 `flex-wrap` 时「独占下一行」变「横着占满」，240px 侧栏被吃掉、中文按字竖排；jsdom 不算样式，单测永远绿
 * （`ConsolePresetList.test.tsx` 只判折叠语义）。故判读数而非类名：组头宽度近侧栏、高度不失控、展开面板落在组头下方。
 */

async function openConsole(page: Page): Promise<void> {
  await page.goto("/workspace");
  /* #4770 起页签在侧栏「临时页签」组，起步没有页签时整组不渲染 —— 不再等旧 tablist。 */
  const consoleBtn = page.getByRole("button", { name: "控制台", exact: true }).first();
  await expect(consoleBtn).toBeVisible();
  await consoleBtn.click();
  /* Base UI 迁移后（ISSUE #4034）：激活态是 `data-active` 属性在场（值为空串）。 */
  await expect(consoleBtn).toHaveAttribute("data-active", { timeout: 20_000 });
  await expect(page.locator('[data-view="console"]:not(.hidden)')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("console-preset-list")).toBeVisible();
}

/** 可见那一屏里的预设列表（视图栈按当前页显隐，不活跃的带 `hidden`）。 */
const presetList = (page: Page) =>
  page.locator('[data-view="console"]:not(.hidden) [data-testid="console-preset-list"]');

test.describe("控制台 · 常用命令分组头排布 @critical", () => {
  test("组头不被挤成竖线：宽度接近侧栏、高度不失控", async ({ page }) => {
    await openConsole(page);
    const list = presetList(page);
    const listWidth = (await list.boundingBox())!.width;

    const headers = page.locator(
      '[data-view="console"]:not(.hidden) [data-slot="disclosure-trigger"]',
    );
    const count = await headers.count();
    expect(count).toBeGreaterThan(3);

    for (let i = 0; i < count; i += 1) {
      const box = (await headers.nth(i).boundingBox())!;
      /* 组头要么与列表同宽（`flex-wrap` 正常换行时触发开关会短一点 —— 条数
         占掉右侧十来像素），要么至少是列表宽度的一半以上。塌成几十像素就是
         「面板横着占满整行」那个病。 */
      expect(
        box.width,
        `第 ${i + 1} 个组头只有 ${box.width}px 宽（列表 ${listWidth}px）—— 面板把整行吃掉了`,
      ).toBeGreaterThan(listWidth * 0.5);
      /* 竖排时一个 4 字标题就能撑到 100px 以上，且竖排必然伴生宽度塌缩 —— 那半边由
         上面的宽度线主拦；这条高度线拦「宽度没塌但整体失控」的异形。阈值按形态现状定：
         组名一行 + 说明小字至多三行 ≈ 85px（「AI 成片」组 60 字长说明在三字栏宽下正是三行，
         806e10b8f 起为 84.5px），取 130 = 再高一行说明 + 富余；曾取 80 是按「说明两行」
         校准，动作型组长说明入列后把正常换行误判成竖排（每日全量E2E 读数 84.5 / 三次重试同值）。 */
      expect(box.height, `第 ${i + 1} 个组头高 ${box.height}px —— 文字多半在按字竖排`).toBeLessThan(
        130,
      );
    }
  });

  test("展开的那一组落回组头下方（向下展开，不是横着铺）", async ({ page }) => {
    await openConsole(page);
    const first = page
      .locator('[data-view="console"]:not(.hidden) [data-slot="disclosure"]')
      .first();
    const trigger = first.locator('[data-slot="disclosure-trigger"]');
    const panel = first.locator('[data-slot="disclosure-panel"]');

    await expect(panel).toHaveAttribute("hidden", /.*/);
    await trigger.click();

    const t = (await trigger.boundingBox())!;
    const p = (await panel.boundingBox())!;
    expect(p.y, "面板没有落在组头下方").toBeGreaterThanOrEqual(t.y + t.height - 2);
    /* 面板宽度要撑满列表：它是「一整块内容」，不该被内容宽度挤窄。 */
    const listWidth = (await presetList(page).boundingBox())!.width;
    expect(p.width).toBeGreaterThan(listWidth * 0.8);
  });

  test("整列折起时全部组一屏放得下（不再是一条滚不到底的流水账）", async ({ page }) => {
    await openConsole(page);
    const list = presetList(page);
    const { scrollHeight, clientHeight } = await list.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    /* 折起态下每组就是「组名 + 一行说明」。竖排时这个比值会到两倍以上
       （实测 1463 / 698）。这里只问「有没有明显超出」，不钉死像素。 */
    expect(
      scrollHeight,
      `折起时内容 ${scrollHeight}px 仍远高于可视 ${clientHeight}px`,
    ).toBeLessThan(clientHeight * 1.5);
  });
});
