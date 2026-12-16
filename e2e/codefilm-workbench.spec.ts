import { expect, test, type Page } from "@playwright/test";

/**
 * 代码成片工作台（P4-C）：建片 → 两镜可见 → 合同校验 → 资产插入 → 渲染触发。
 *
 * 判据分两层（不依赖本机装没装 Blender）：
 *  - 「合同通过静态校验」是服务端 QA 的真实结论；
 *  - 点「渲染这镜」之后，要么进入排队/渲染态（装了 Blender 的机器），要么给出可读出口
 *    （没有 Blender / 载荷缺失时是 PRECONDITION_FAILED 的提示）——两者都不许白屏或静默。
 * 真渲染（Blender 或 three 预览）不进 PR 档的 e2e：它要机器上有渲染器，属每日档/真机冒烟。
 */

const activeView = (page: Page) => page.locator("[data-view]:not(.hidden)").first();

test.describe("代码成片工作台 @critical", () => {
  test("新建 → 两镜 → 校验 → 插入配色 → three 首帧预览 → 渲染触发给出口或进入队列", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.goto("/workspace");
    await page.getByRole("button", { name: "代码成片", exact: true }).first().click();
    const view = activeView(page);
    await expect(view).toHaveAttribute("data-view", "codefilm");

    /* 空态与左上角都有入口：取名字最具体的那颗（无误触）。 */
    await view.getByRole("button", { name: "新建代码成片" }).first().click();

    /* 内置两镜模板：镜头卡按 id 渲染。 */
    await expect(view.getByText("s1", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(view.getByText("s2", { exact: true })).toBeVisible({ timeout: 15_000 });

    /* 服务端静态 QA 的真实结论（校验按钮 → notice 行）。 */
    await view.getByRole("button", { name: "校验" }).click();
    await expect(view.getByText("合同通过静态校验")).toBeVisible({ timeout: 15_000 });

    /* 快速预览（three，不需要 Blender）：合同按 timeline 渲首帧并出 mp4。 */
    await view.getByRole("button", { name: "快速预览" }).click();
    await expect(view.locator("video").first()).toBeVisible({ timeout: 150_000 });

    /* 资产目录插入：配色 id 写进合同 JSON（保存前的草稿即可见到）。 */
    await view.getByRole("button", { name: "cloud_white" }).click();
    await expect(view.getByRole("textbox", { name: "制片合同 JSON" })).toHaveValue(/cloud_white/);

    /* 结构化编辑：切点落在切片边界，软切才露出转场时长；批量线稿档位回显到镜头卡。 */
    await view.getByRole("button", { name: "添加切点" }).click();
    await expect(view.getByLabel("切点 1 帧")).toHaveValue("24");
    await view.getByLabel("切点 1 类型").selectOption("dissolve");
    await expect(view.getByLabel("切点 1 转场时长")).toBeVisible();
    await view.getByLabel("批量线稿档位").selectOption("enhanced");
    await view.getByRole("button", { name: "应用到全部镜头" }).click();
    await expect(view.getByLabel("s1 线稿档位")).toHaveValue("enhanced");

    /* 渲染触发：要么进了队列（有 Blender），要么给出可读出口（没有 Blender / 载荷缺失）。 */
    await view.getByRole("button", { name: "渲染这镜" }).first().click();
    await expect(
      view
        .getByText(/没有配置 Blender|Blender 不可用|渲染没有启动/)
        .or(view.getByText(/排队中|渲染中/))
        .first(),
    ).toBeVisible({ timeout: 15_000 });
  });
});
