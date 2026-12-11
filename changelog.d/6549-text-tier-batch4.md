## Changed

- **灰字用档第四批：长尾五屏收口，48 屏全部归零（ISSUE #6549，续 #6459 / #6537 / #6541）**。口径一字不改：承载说明句子的 `<p>`/`<li>`/`<ul>`/`<ol>` 提亮到 `text-ink-soft`，其余辅助位（计数、时间戳、分组标题、按钮、弱提示、`aria-hidden` 装饰、`aria-live` / `role="status"` 播报位）收成规范名 `text-ink-muted`（与别名逐字同值 ⇒ 渲染零变化）。
  - `style` 风格库 6（正文 2 / 辅助 4）· `settings` 设置 4（1 / 3）· `effects` 特效库 3（0 / 3）· `project` 主页 2（0 / 2）· `queue` 队列 1（1 / 0）—— 合计 **16 处（正文 4 / 辅助 12）**，6 份文件。
  - `src` 全仓 `text-muted-foreground`：**391 → 375**。
- **审计报告补上「余下存量按目录分布」**（`docs/audits/2026-12-11-text-tier-audit.md` §2.1）：屏这一维收完之后仍有 375 处，**大头不在屏上** —— `components/workshop` 147 / `app/(main)` 128 / `components/ui` 52 / `components/studio` 44 / 错误页 3 / `data-location` 1。这条写进报告是为了让下一轮按**目录**推进，而不是又从「逐屏」重来。
- 判据未新立：四档下限仍由 `tests/text-tier-contrast.test.ts` 守着。至此 #6459 的「逐屏审计」维度全覆盖（48/48 屏归零），余下是共用件与宿主外壳的按目录清理。
