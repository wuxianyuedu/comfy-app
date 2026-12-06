## Fixed

Button / Toggle 的 `sm` 档字号从 `text-[0.8rem]`（12.8px）改为字阶上的 `text-xs`（12px）（#6157）：12.8px 不在本仓 10 / 11 / 12 / 14 / 16 字阶上，23 屏每屏的渲染字号统计都多出这一种。`docs/DESIGN.md` 的 `button-sm` 契约同步；button / toggle 各补一条尺寸档用例。全量 `pnpm design:audit:render`（44 个可探屏）读数里不再出现 12.8px，截断与横向溢出均 0。
