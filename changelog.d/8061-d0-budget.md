## Fixed

- 提交前置 D0 组把最慢的七条判据（地基层零消费导出 / 生产可达性 / `@ts-nocheck` 台账 / 已清零 oxlint 暂存快检 / 间距挡位 / oxfmt 格式 / 判据数值同批）移回 D 组，命令与执行者逐字保留，默认本地提交不再为每次绿提交付这笔串行开销；平台重档与 `COMFY_HEAVY_GATES=1` 照旧执行。
- `precommit-timing` 新增 D0 总时长预算（中位 ≤ 60s、单次最高 ≤ 120s，窗口最近 10 次带 D0 组的记录）：`node scripts/gates/precommit-timing.mjs --d0-budget` 三态退出（0 在预算内 / 1 超预算 / 2 没读数），`--report` 与 `pnpm gates:roi` 同口径显示；阈值常量登记在 `scripts/gates/.gate-thresholds.json`，`tests/d0-budget.test.ts` 校验阈值账、钩子散文与实现值同源。
- `.githooks/pre-commit` 与 `timing.sh` 的陈旧耗时注释（16.1s / 15.4s / ≈47s 等）改为指向 `--d0-budget` 与实测账本口径，并同步更新提交规范、CI 门禁排障、跨平台表与 19 章数字账。
