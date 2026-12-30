## Changed

- **工具脚本一轮检查只取一次仓库上下文**：新增 `scripts/lib/repo-context.cjs`，在 pre-commit 与 premerge 入口按本轮生成一次快照（全仓被跟踪清单、暂存改动面、合并态信息），各判据通过共享快照读取；无快照或根不匹配时逐字回落原路径。`gate-scan-read`、`check-issue-refs`、`check-tracked-secrets`、`check-gate-thresholds`、`check-ts-nocheck-ledger`、`check-known-failed-stale`、`scripts-typecheck`、`affected-tests` 已接入，避免同一轮重复 `git ls-files` / `git diff --cached` / `git rev-parse MERGE_HEAD`。
- **统一子进程执行层与可观测读数**：新增 `scripts/lib/proc/process-runner.mjs`（超时、退出码、stdout/stderr、整树回收与并发上限）及 `scripts/lib/proc/stats.cjs`（子进程数、git 子进程数、快照复用次数）；`launcher-core/shell.mjs` 与 `gate-scan-read` 接入记账，pre-commit / premerge 耗时账新增逐脚本墙钟 Top N、子进程数与只降不增趋势读数。
- 新增用例覆盖并发上限、超时回收、快照复用后零 git 启动、账本聚合与报告展示。
