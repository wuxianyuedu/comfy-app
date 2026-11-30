import { expect, test, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import path from "node:path";

import { A11Y_PAGES_KNOWN } from "../scripts/gates/a11y-pages-known";
import {
  A11Y_IMPACTS,
  A11Y_PAGES,
  a11yReportPath,
  auditPage,
  describeViolation,
  diffLedger,
  filterViolations,
  writeA11yReport,
  type A11yFinding,
  type A11yPagesReport,
  type A11yViolationDetail,
} from "./support/a11y-audit";

/**
 * 页面级 a11y 审计（ISSUE #5390）：`tests/a11y-axe-stories.test.ts` 只覆盖组件故事，
 * 覆盖不到布局组合 / 动态挂载 / 弹窗打开态。这一档在真浏览器 + 真 CSS 上对关键页面
 * （首页 / 模型库 / 工坊 / 设置）与一个弹窗打开态跑 `@axe-core/playwright`，
 * 只把 serious/critical 计入判据，与负债台账 `scripts/gates/a11y-pages-known.ts`
 * 按 `(场景, 规则)` 对账（无 `--update`，只有新出现的对才红；节点数是异步渲染噪声不进
 * 判据，新违规要人读过再粘贴，判据自己不许「跑一下就绿」）。
 *
 * 每一次跑都把**完整原始读数**（每页的 help / impact / 命中 target）落
 * `log/e2e/a11y-pages-<ts>.json` —— 判红时既看台账差量，也看那份原文定性。
 *
 * PR 档不跑 E2E（AGENTS 硬规则 7 / §11.3.1）：这是每日全量档的判据；改了本 spec
 * 或 `e2e/support/a11y-audit.ts` 时，合并前按 `pnpm e2e:which` 自跑本文件一次并把
 * 读数写进 PR 描述。
 */

/** 弹窗打开态：全局命令面板（⌘/Ctrl+K，CommandDialog 真 dialog 角色）。 */
const DIALOG_SCENE = { name: "/#命令面板", path: "/" };

async function openCommandPalette(page: Page): Promise<void> {
  await expect(page.locator('[data-slot="sidebar-container"]')).toBeVisible();
  const input = page.getByPlaceholder("搜索视图或命令…");
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(input).toBeVisible();
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole("dialog")).toBeVisible();
}

const knownFindings: Array<{ rule: string; scene: string }> = A11Y_PAGES_KNOWN.findings;

test.describe("页面级 a11y 审计 @a11y-pages", () => {
  test("关键页面 + 弹窗打开态的 serious/critical 违规与台账一致，原始读数落 log", async ({
    page,
  }) => {
    const scenes = [...A11Y_PAGES, DIALOG_SCENE];
    const findings: Array<A11yFinding> = [];
    const details: Array<A11yViolationDetail> = [];

    for (const scene of scenes) {
      // oxlint-disable-next-line no-await-in-loop -- e2e 按场景串行跑 axe，并发会让报告归因与弹窗态互相干扰
      await page.goto(scene.path, { waitUntil: "domcontentloaded" });
      if (scene === DIALOG_SCENE) {
        // oxlint-disable-next-line no-await-in-loop -- 弹窗态必须串行打开，随后才能 analyze
        await openCommandPalette(page);
      }
      // oxlint-disable-next-line no-await-in-loop -- 同上：逐场景串行 analyze
      const results = await auditPage(page);
      findings.push(...filterViolations(scene.name, results, A11Y_IMPACTS));
      for (const violation of results.violations) {
        details.push(describeViolation(scene.name, violation));
      }
    }

    const runAt = new Date().toISOString();
    const report: A11yPagesReport = {
      findings,
      impacts: [...A11Y_IMPACTS],
      results: scenes.map((scene) => ({
        scene: scene.name,
        violations: details.filter((d) => d.scene === scene.name),
      })),
      runAt,
    };
    const logRoot = path.resolve(process.cwd(), "log");
    const reportPath = writeA11yReport(logRoot, report);

    // 报告必须真的落盘（判据在场 = 判据在跑，§11.23）：落点可回读才算数。
    const checkPath = a11yReportPath(logRoot, runAt);
    expect(reportPath).toBe(checkPath);
    expect(existsSync(reportPath), `a11y 读数没落到 ${reportPath}`).toBe(true);

    /* 判据只认「新出现的 (场景, 规则)」：页面异步渲染，已登记规则的命中节点数
       这一跑 1、下一跑 3 是噪声，不该让它决定红灯（见台账文件头）。节点数变化与
       「登记了却不再命中」都只作读数打给人看，不参与退码。 */
    const { added, stale } = diffLedger(findings, knownFindings);
    if (stale.length > 0) {
      console.log(
        `[a11y-pages] 台账里本轮未命中的（可能修好了，也可能异步没渲出来；读 log 确认后决定撤不撤账）：\n${JSON.stringify(stale, null, 2)}`,
      );
    }
    expect(
      added,
      [
        `出现未登记的 serious/critical (场景, 规则)，完整读数已落 ${reportPath}`,
        `读 log 原文（含命中 target）定性，再逐条粘贴到台账：\n${JSON.stringify(added, null, 2)}`,
      ].join("\n\n"),
    ).toEqual([]);
  });
});
