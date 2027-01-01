## Fixed

- **`pnpm verify:changed` 的墙钟预算旋钮 `COMFY_VERIFY_BUDGET_MS` 现在真的被读到**：文件头
  承诺「每档都带自己的墙钟预算（默认 180s，`COMFY_VERIFY_BUDGET_MS` 可调）」，而实现此前
  从未读过这个变量 —— 每处 `timeoutMs` 硬编码 180s，大改动面按注释设 `600000` 也无效，仍在
  180s 到点按「没跑起来」退 2。现在预算在入口解析一次（`resolveStepBudgetMs`）并逐档传进
  `timeoutMs`；**非法值（非正整数 / 读不成数）当场退 2 并点名该变量**，不静默按缺省办
  （与 `COMFY_PREMERGE_TIMEOUT_MS` 同一档口径）。
- **逐档执行器搬进 `scripts/devtools/verify-changed-steps.mjs`**：`verify-changed.mjs` 已在 R5
  推荐规模（500 行）之上，按 `check-infra-file-size.cjs` 的棘轮不得再增长 —— 搬出的是「一档
  怎么跑」（起哪条命令、给多少预算、读数怎么收），留下的是编排（算改动面、按面决定跑不跑、
  汇总三态退码）。判定一字未改：每一档仍调既有执行者，`code` 三态口径逐字照搬；`--json` 读数
  多一个 `budgetMs` 字段，`--help` 念出预算旋钮与非法值退 2。
- 判据（`tests/verify-changed.test.ts` 新增 5 条）：解析口径（未设 / 空串回缺省、正整数原值、
  非法值 `null`）、入口非法预算退 2 并点名且一档都不跑、1ms 预算把一档判成「没跑起来」而不是绿、
  逐档执行器 7 处 `timeoutMs` 全接预算（不再有硬编码常量）、`main` 里七档拿到同一个 `budgetMs`
  且 env 只读一次。
- 台账同步：`scripts/gates/.gate-executor-ledger.json` 新增 `verify-changed-steps.mjs` 的
  notGates 条目并改 `verify-changed.mjs` 的描述；`scripts/lib/runtime-migration-metrics.json` 的
  `after.totalLines` 6757 → 6514（现算比对）与 `scripts/lib/runtime-migration-plan.md` 由
  `check-scripts-runtime-ratchet.cjs --write-plan` 重生成。
