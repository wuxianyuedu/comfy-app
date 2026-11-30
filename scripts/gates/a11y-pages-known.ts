/**
 * 页面级 a11y 的负债登记表（ISSUE #5390）：执行者是 `e2e/a11y-pages.spec.ts`（真浏览器 +
 * 真 CSS 下对首页 / 模型库 / 工坊 / 设置 + 命令面板打开态跑 `@axe-core/playwright`，
 * 只把 serious / critical 计入判据）。
 *
 * **账目粒度是 `(场景, 规则)`，不是命中节点数**：页面是异步渲染的（状态栏 `.value-tick`、
 * 队列、动态页签、悬浮提示），同一条 `color-contrast` 这一跑命中 1 个节点、下一跑命中
 * 3 个、再下一跑那一页还没挂载到 —— 节点数是噪声，把它写进判据等于造一扇永远随机红的门。
 * 红的是**新出现的 (场景, 规则)**：某个页面开始命中一条此前没登记过的规则，才需要人读
 * 当轮落盘的 `log/e2e/a11y-pages-*.json` 原文定性；已登记规则的节点数变化只记读数、不红。
 *
 * 与 `scripts/gates/.a11y-axe-known.json`（组件故事层）是两档，互不替代。**没有 --update**：
 * 新规则要人读过原文再逐条粘贴进 `findings`；修好了就撤账（撤账后不再命中即静默）。
 */
export type A11yKnownFinding = { rule: string; scene: string };

export const A11Y_PAGES_KNOWN: { findings: Array<A11yKnownFinding> } = {
  findings: [
    { scene: "/", rule: "color-contrast" },
    { scene: "/", rule: "label-content-name-mismatch" },
    { scene: "/models", rule: "color-contrast" },
    { scene: "/workshop", rule: "color-contrast" },
    { scene: "/settings", rule: "color-contrast" },
    { scene: "/#命令面板", rule: "color-contrast" },
  ],
};
