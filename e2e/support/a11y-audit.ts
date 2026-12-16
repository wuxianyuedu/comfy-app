/**
 * 页面级 a11y 审计的判据内核（`e2e/a11y-pages.spec.ts` 唯一消费方）。
 *
 * 与 `tests/a11y-axe-stories.test.ts`（jsdom 里逐故事跑 axe）互补：那一档覆盖不到
 * 布局组合、动态挂载、弹窗打开态这些只有真浏览器 + 真 CSS 才成立的问题；这一档
 * 在 Playwright 的真页面上运行 `@axe-core/playwright`，按 impact 过滤后与负债台账
 * `scripts/gates/a11y-pages-known.ts` 双向对账（登记了却不再命中 = 该撤账，
 * 新命中却没登记 = 红），并把每一页的完整原始读数落 `log/e2e/a11y-pages-*.json`。
 *
 * 纯函数部分（filter / ledger 形状 / 报告拼装）留在这里给用例直接钉住；真浏览器
 * 那一步（AxeBuilder.analyze）只在 e2e 里发生，vitest 进程不碰。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

/** 起步只把 serious / critical 计入判据（ISSUE #5390）：其余影响面的存量另立台账评估。 */
export const A11Y_IMPACTS = ["critical", "serious"] as const;

/** axe 结果里本档真正读的那一半（便于用例用最小夹具钉住纯函数）。 */
export type AxeViolationSource = {
  violations: ReadonlyArray<{
    help: string;
    id: string;
    impact?: string | null;
    nodes: ReadonlyArray<{ target?: ReadonlyArray<string | ReadonlyArray<string>> }>;
  }>;
};

/** 台账键：`场景 | 规则`，场景是页面路径或 `路径#弹窗名`。 */
export type A11yFinding = { nodes: number; rule: string; scene: string };

/** 报告里记一条违规时留下的最小、可定位信息（不回显整页 HTML）。 */
export type A11yViolationDetail = {
  help: string;
  id: string;
  impact: string | null;
  nodes: number;
  scene: string;
  targets: Array<string>;
};

/** 一次审计的完整落盘读数（人看原始命中，机器只看 `findings` 对账）。 */
export type A11yPagesReport = {
  findings: Array<A11yFinding>;
  impacts: Array<string>;
  results: Array<{ scene: string; violations: Array<A11yViolationDetail> }>;
  runAt: string;
};

/** 一个待审计的场景：跳到哪、叫什么名字。 */
export type A11yPageScene = { name: string; path: string };

/** 关键页面集（首页 / 模型库 / 工坊 / 设置）。弹窗打开态在 spec 里单独加。 */
export const A11Y_PAGES: ReadonlyArray<A11yPageScene> = [
  { name: "/", path: "/" },
  { name: "/models", path: "/models" },
  { name: "/workshop", path: "/workshop" },
  { name: "/settings", path: "/settings" },
];

/** 报告落点：`log/e2e/a11y-pages-<时间戳>.json`（仓库本机日志目录，gitignored）。 */
export function a11yReportPath(logRoot: string, runAt: string): string {
  const stamp = runAt.replaceAll(":", "-").replace(/\.\d+Z$/, "Z");
  return path.join(logRoot, "e2e", `a11y-pages-${stamp}.json`);
}

/** 对 axe 结果按 impact 过滤，压成可登记的 `{scene, rule, nodes}` 三元组（按 scene|rule 排序）。 */
export function filterViolations(
  scene: string,
  source: AxeViolationSource,
  impacts: ReadonlyArray<string>,
): Array<A11yFinding> {
  const byRule = new Map<string, A11yFinding>();
  for (const violation of source.violations) {
    if (!impacts.includes(violation.impact ?? "")) {
      continue;
    }
    byRule.set(violation.id, {
      scene,
      rule: violation.id,
      nodes: violation.nodes.length,
    });
  }
  return [...byRule.values()].sort((a, b) =>
    `${a.scene}|${a.rule}`.localeCompare(`${b.scene}|${b.rule}`),
  );
}

/** 一份违规的原文细节：help / impact / 前几个命中 target，供人判「组件缺陷还是页面形态」。 */
export function describeViolation(
  scene: string,
  violation: AxeViolationSource["violations"][number],
): A11yViolationDetail {
  return {
    help: violation.help,
    id: violation.id,
    impact: violation.impact ?? null,
    nodes: violation.nodes.length,
    scene,
    targets: violation.nodes
      .slice(0, 5)
      .map((node) =>
        (node.target ?? []).map((t) => (Array.isArray(t) ? t.join(" ") : t)).join(" "),
      ),
  };
}

/** 台账键：只取 `(场景, 规则)` —— 节点数是异步渲染噪声，不进判据（见台账文件头）。 */
export function a11yLedgerKey(finding: { rule: string; scene: string }): string {
  return `${finding.scene}|${finding.rule}`;
}

/**
 * 台账对账：按 `(场景, 规则)` 比，返回新增（未登记 ⇒ 红）与陈旧（登记却不再命中 ⇒ 该撤账）。
 * 同一对命中的节点数变化不算差量 —— 那由异步渲染决定，不是判据。
 */
export function diffLedger(
  actual: ReadonlyArray<{ rule: string; scene: string }>,
  registered: ReadonlyArray<{ rule: string; scene: string }>,
): {
  added: Array<{ rule: string; scene: string }>;
  stale: Array<{ rule: string; scene: string }>;
} {
  const actualSet = new Set(actual.map(a11yLedgerKey));
  const registeredSet = new Set(registered.map(a11yLedgerKey));
  return {
    added: actual
      .filter((f) => !registeredSet.has(a11yLedgerKey(f)))
      .map((f) => ({ scene: f.scene, rule: f.rule })),
    stale: registered
      .filter((f) => !actualSet.has(a11yLedgerKey(f)))
      .map((f) => ({ scene: f.scene, rule: f.rule })),
  };
}

/** 把报告写到 `log/e2e/`（目录不存在就建，按次命名不覆盖；返回绝对路径）。 */
export function writeA11yReport(logRoot: string, report: A11yPagesReport): string {
  const target = a11yReportPath(logRoot, report.runAt);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return target;
}

/** 对一个场景跑 axe（真浏览器）。AxeBuilder 注入 axe 源、analyze 后返回原始结果。 */
export async function auditPage(page: Page): Promise<AxeViolationSource> {
  /* axe 前先等 DOM 安静下来：审计在每日档抓到过一帧「表单控件无可访问名」的过渡态
   * （GA 每日档，retry 才过）。全仓其他 e2e 都靠 locator 自等待，只有这一档在
   * `goto(domcontentloaded)` 之后**立刻**开审 —— 并发跑者被别的重用例榨干时，取样就会
   * 落在挂载中途。等静默而不是等 networkidle：应用挂着常驻 SSE（liveness / 队列事件），
   * networkidle 永不触发，用它等于把审计卡死。静默窗有上限（见参数），不会把整跑拖住。 */
  await waitForDomSettled(page);
  return new AxeBuilder({ page }).analyze();
}

/**
 * 等 DOM 安静一小段再放行（`quietMs` 内无任何变更，或到 `capMs` 上限为止）。
 *
 * 上限是刻意的：页面挂着常驻 SSE 时，toast / 状态条会周期性改 DOM，静默窗可能永远凑不满
 * —— 那就到上限照常审计，宁可回到「可能取到过渡帧」的旧形状，也不把判据卡死。
 *
 * @param {Page} page
 * @param {{capMs?: number, quietMs?: number}} [opts]
 * @returns {Promise<void>}
 */
async function waitForDomSettled(
  page: Page,
  { capMs = 3000, quietMs = 300 }: { capMs?: number; quietMs?: number } = {},
): Promise<void> {
  await page.evaluate(
    ({ capMs: cap, quietMs: quiet }) =>
      new Promise<void>((resolve) => {
        const startedAt = performance.now();
        let lastMutationAt = startedAt;
        const observer = new MutationObserver(() => {
          lastMutationAt = performance.now();
        });
        observer.observe(document, {
          attributes: true,
          childList: true,
          subtree: true,
        });
        const tick = () => {
          const now = performance.now();
          if (now - lastMutationAt >= quiet || now - startedAt >= cap) {
            observer.disconnect();
            resolve();
            return;
          }
          setTimeout(tick, 60);
        };
        tick();
      }),
    { capMs, quietMs },
  );
}
