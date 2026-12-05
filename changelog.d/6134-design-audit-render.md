## Added

- 逐界面设计审计补上**渲染态一层**：`pnpm design:audit:render`（`scripts/devtools/screen-render.mjs`，ISSUE #6134）。静态那一层（`pnpm design:audit`）读的是源码文本，读不出盒子几何与真实交互；新的一层起真应用、在真浏览器里按**同一份界面清单**逐屏量：axe 全规则（含 WCAG 2.2 `target-size` 与带比值的 `color-contrast`）、真焦点环（逐个 Tab 走一遍、比对聚焦前后的计算样式签名）、真截断（连同有没有看全入口）、实测命中区与页面级横向溢出、真实渲染出的字号 / 字重 / 文字色种数，外加明暗两态截图；「看不见焦点环」的候选另附聚焦态截图。读数与截图落本机 `log/design-audit/`。**候选不是判决**，不进门禁（登记按需召唤）；运行期到不了的屏逐屏点名，可达的屏导航失败退 2。入口面与规范同步：根 README、docs/README、DESIGN.md、03 §3.16.4、§9.5 对照表、design-review Skill、AGENTS 硬规则 31。
