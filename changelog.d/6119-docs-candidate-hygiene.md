## Fixed

候选名卫生判据在 master 上长期红（#6119）：`tests/docs-candidate-hygiene.test.ts` 的 offender 已收口（报案时 8 处，收口前实测 13 处 / 8 文件 —— #6110 又带入一批 `text-…`）—— 逐字 fixture / 检索式（`animate-[bounce_1s]`、`duration-[350ms]`、`ease-[...]`、`gap-[14px]`、`p-[13px]`、`min-w-[220px]`、`w-[220px]`、`text-[15px]`、`text-[9.5px]`）登记进 `REGISTERED` 并写理由；`animate-[bounce…]` 用例标题改为方括号内侧留空格的写法，不再被引擎解成候选名；`text-[<数字>px]` / `text-[Npx]` 等占位写法同样改为带空格（读者看到的仍是同一类名）。审计报告里漂移的读数补了复核注记（立案 6 处/4 文件 → 报案 8 处/5 文件 → 收口前 13 处/8 文件 → 本单收口为 0）。
