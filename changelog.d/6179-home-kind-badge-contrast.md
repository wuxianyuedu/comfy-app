## Fixed

- 首页「最近项目」类别徽标浅色档对比度 1.54:1（10px axe P0 `#22d3ee` on `#d7f2f8`）→ 徽标文字 `text-ink-strong`，暗色档 `dark:[color:var(--kind-color)]` 还原类型色、保持现状；类型色表 / icon / `kindTint(15)` 载体底 / ring `kindTint(30)` 不变；两处徽标共用 shared `kindBadgeClass`/`kindBadgeStyle`（#6179，规范 03 §3.6.1 类型色例外只豁免不改 token、不解决浅色底可读性）。`pnpm design:audit:render --theme light --screen home` `axe:color-contrast`=0。`canvas/generation/workflow/video` 全覆盖用例。
