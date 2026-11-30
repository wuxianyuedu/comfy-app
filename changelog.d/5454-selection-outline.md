## Changed

- 选中态改用「品牌色细框 + 很淡的品牌调底」，不再整块铺品牌紫底：侧栏导航项、工坊阶段轨道与项目左列表、设置页分区、模型库目录、资产目录树、模型树 / 适配器树、模式导航，以及 `ui/select-chip` / `ui/toggle` / `ui/field` / `ui/select` / `ui/select-menu` / `ui/segment-popover` 的选中档都在这一批里。行内文字回到中性的 `--color-ink`，深色档上不再有压在紫底上读不清的字（#5405 第三轮反馈 / #5454）。

## Added

- 选中态专用 token：`--color-selection-edge`（框）与 `--color-selection-tone`（很淡的调底），以及 `globals.css` 的 `u-selection` / `u-selection-tone` 两个组合类（#5454）。
- 机器判据 `scripts/gates/selection-tone-uses.cjs`（`pnpm theme:selection`，pre-commit D 组硬闸）：选中态前缀后面不许跟 `bg-primary*`；`bg-primary/N` 存量按文件挂账、只减不增。
- 读数用例 `tests/selection-contrast.test.ts`（框压在四个承载面上 ≥3:1）与 `tests/selection-tone-tokens.test.ts`（调底相对承载面 ≤1.35:1，按 `color-mix()` 的加数复算）。
