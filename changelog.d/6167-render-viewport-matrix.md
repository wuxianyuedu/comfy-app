## Added

- **渲染态设计审计补视口矩阵档（ISSUE #6167）**：`pnpm design:audit:render --matrix`
  在同一屏上逐档改视口（1024×700 / 1280×800 / 1440×900 / 1920×1080），
  只读**横向溢出**与**真截断**两类（不跑 Tab / axe / 截图），并挑出「首个出问题的视口」。
  - 编排：先在大视口（1440×900）到达目标屏，再逐档 `page.setViewportSize` ——
    小视口下侧栏折叠不会把「导航不到」误读成「这一屏没探」；每档等两帧再读布局。
  - 输出：每屏一份 `matrix.rows`（逐档溢出 px / 截断处数）、`overflowFirst` /
    `truncatedFirst`；报告里给「横向溢出首现：1280×800（12px）」与逐档行。
    没读成的档记 `error`，不冒充 0 处。
  - 矩阵档是一次独立读数：只跑暗色一态（溢出 / 截断与明暗无关），
    不与 `--forced-colors` / `--reduced-motion` 叠加（同时给时明说忽略）。
  - 分层：`scripts/devtools/screen-render-matrix.mjs`（矩阵编排 + `summarizeMatrix`）；
    状态表同时从主入口搬到 `screen-render-states.mjs`，主入口保持在 900 行硬闸内。
  - 用例：`tests/screen-render.test.ts` 补参数解析、矩阵挡位、`summarizeMatrix` 与报告读数。
