## Fixed

- **`pnpm ship` 提交段「预算到点」不再被念成「门槛拦下」**（#5579）：`git commit`
  统一走受控执行器 `scripts/ship/run-commit.mjs`（异步 spawn 拿 pid）。预算到点时按
  硬规则 3 的唯一入口回收 `git commit` 及 pre-commit 钩子整棵树，再回读 HEAD：
  - HEAD 前进 ⇒ `timeout_committed`：念「提交实际落地」并继续（不是红）；
  - HEAD 未前进 ⇒ `timed_out`：念「预算到点、已回收、HEAD 未前进」，落 `NOT_RUN`
    （退 2，不冒充门槛红）；
  - 钩子真退非 0 且 HEAD 没动 ⇒ `gate_failed`：仍按原样念「提交被门槛拦下」；
  - 执行器没有可读结果 ⇒ `NOT_RUN`。
    空提交（`--rerun-ci`）那一跳同口径。`commitBudgetMs()` / `COMFY_PRECOMMIT_TIMEOUT_MS`
    的预算口径不变，判据一条没松。
- 补用例：`tests/ship-commit-helper.test.ts`（真 git / 真钩子：成功 / 钩子红 /
  超时后整树回收且 HEAD 不动）、`tests/ship-exec.test.ts`（`makeRunner` 分流）、
  `tests/ship.test.ts`（三态分类与 HEAD 回读）。
- 同步规范 §13.6、ship Skill 与 AGENTS 硬规则 28 的读数口径。
