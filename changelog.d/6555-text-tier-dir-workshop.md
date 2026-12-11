## Changed

- **灰字用档第五批（按目录）：`src/components/workshop` 147 处清零（ISSUE #6555，续 #6459 / #6537 / #6541 / #6549）**。屏这一维走完之后，推进单位换成目录；口径一字不改：承载整句说明的 `<p>`/`<li>`/`<ul>`/`<ol>`/`<pre>` 提亮到 `text-ink-soft`，其余辅助位收成规范名 `text-ink-muted`（与别名逐字同值 ⇒ 渲染零变化）。
  - **正文提亮 25 处**：空态说明、字段旁整句解释、生成进度 `<pre>`、对比/质检的读数行、禁用原因等；**辅助换名 122 处**（计数、时间戳、短字段标签、Spinner、进度读数、三元分支容器、小节标题、`/70` 弱提示、`aria-hidden` 装饰）。
  - 46 处「分不清」的候选**逐处看过上下文**，其中 21 处判为辅助并写成例外清单（脚本 `AUX_EXCEPTIONS`）—— 所以「25 提亮」不是启发式的产物，而是逐处判的结果。典型如 `<p>角色描述</p>`、`<p>定妆照</p>` 这类 2–4 字字段标签：它们是标签，不是正文。
  - `src` 全仓 `text-muted-foreground`：**375 → 228**；`src/components/workshop` 归零。
- 审计报告 `docs/audits/2026-12-11-text-tier-audit.md` §2.1 更新为按目录的状态表（余 `app/(main)` 128 / `components/ui` 52 / `components/studio` 44 / 错误页 3 / `data-location` 1）。
- 判据未新立：四档下限仍由 `tests/text-tier-contrast.test.ts` 守着；`src/components/workshop` 的 85 份用例（570 条）全绿。
