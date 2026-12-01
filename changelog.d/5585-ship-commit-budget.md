## Fixed

- `pnpm ship` 的 `git commit` 一跳不再被固定 180s 执行器预算砍断：新增 `commitBudgetMs()`（默认 600s，可用 `COMFY_PRECOMMIT_TIMEOUT_MS` 抬，非法回落），普通提交与空提交都带该预算。慢机 D0 实测 322~381s 会报 `exit -1` 且屏幕误写「提交被门槛拦下」，实际是钩子连同 commit 被自家预算砍掉、测量没发生；判据一条未松，pre-commit 原样跑。同步更新规范 §13.6、ship Skill 与 AGENTS 硬规则 28，并补默认 / 抬高 / 回落 / 接线四用例。
