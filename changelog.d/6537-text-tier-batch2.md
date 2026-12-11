## Changed

- **灰字用档第二批：`model-test` / `mode-contract` 两屏归零（ISSUE #6537，续 #6459）**。口径一字不改（`DESIGN.md §Typography` 那张四档表）：承载说明句子的 `<p>`/`<li>`/`<ul>` 提亮到 `text-ink-soft`，其余辅助位（计数、时间戳、`<dt>` 标签、按钮、`/70`·`/60` 弱提示、`aria-hidden` 图标）收成规范名 `text-ink-muted`（与别名逐字同值 ⇒ 渲染零变化）。
  - **`model-test` 36 处**：正文提亮 2（对比面板的说明段、运行历史的「勾选两次可对比」引导），辅助换名 34。
  - **`mode-contract` 28 处**：正文提亮 8（输入目录两段说明、表单预览空态、JSON 面板说明、编辑器右侧说明段等），辅助换名 20。
  - **触及 36 份文件**（含两屏共用的 `TaskProgressPanel` / `ReferenceImageField` 等），两屏 `text-muted-foreground` 均归零；`src` 全仓存量 **499 → 435**。
  - 一处启发式误判被人工剔掉：`ContractHistoryControls` 那行虽是 `<p>`，但它是 `role="status"` 的进度提示、属辅助位 —— 按 `aria-live` 语义留在辅助档，没被提亮。
  - 审计报告 `docs/audits/2026-12-11-text-tier-audit.md` 的逐屏状态列已同步（前五屏里三屏归零，余 `workshop` / `model-adapters` 为下一批）。
  - 判据未新立：四档下限仍由 `tests/text-tier-contrast.test.ts` 守着；本批只改**用档**。
