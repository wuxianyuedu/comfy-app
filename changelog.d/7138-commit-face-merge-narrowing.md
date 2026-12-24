## Fixed

- 合并提交上的 `--staged` 判据改用同一份「本次提交的判决面」（ISSUE #7138）：
  `scripts/gates/gate-scan-read.cjs` 新增 `readCommitFace()`，`MERGE_HEAD` 在场时取
  `git diff --cached MERGE_HEAD` ∪ `git diff MERGE_HEAD`，剔掉与对侧逐字相同的文件；
  `check-format`、`check-oxlint-zero-rules`、`check-docs-api`、`check-cn-lost-classes`、
  `check-write-rate-limit`、`check-deps-freshness`、`freshness-gate` 等 `--staged` 消费方
  统一改调它，不再把整个对侧分支的改动算成「本次提交」。
- `check-oxlint-zero-rules.mjs` 的目标路径按字符预算分批调用 oxlint 并合并诊断读数
  （收窄之外的第二层保险，避免 Windows 命令行上限 `ENAMETOOLONG`）。
