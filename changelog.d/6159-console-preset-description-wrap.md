## Fixed

控制台左栏预设的说明小字不再单行截断（#6159）：240px 侧栏里 33 条预设的 desc 全部被 `truncate` 成省略号，改为 `line-clamp-2 + whitespace-normal`（Button 基类带 `whitespace-nowrap`，不显式改回 normal 时 line-clamp 只会在单行里横向截断）；完整名、说明与命令仍由外层 `Hint` 浮层兜底。`pnpm design:audit:render --screen console` 明暗两态真截断 33 → 0。
