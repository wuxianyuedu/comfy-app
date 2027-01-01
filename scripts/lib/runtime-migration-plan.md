# scripts 公共运行时迁移清单（进度 + 分批 + 按域逐文件）

> 这份文件由 `node scripts/gates/check-scripts-runtime-ratchet.cjs --write-plan` 生成，
> 判据 `check-scripts-runtime-ratchet.cjs` 的用例核它与现算读数一致 —— **别手改**。
> 每迁完一批就重跑 `--update` 与 `--write-plan`（两份读数必须是同一份事实）。
> 批次划分与验收口径是政策，住在 `scripts/lib/runtime-migration-batches.mjs`；
> 份数一律现算，别在政策里抄一份会过期的数。

待迁移面：`scripts/` 下 668 份 `.mjs` / `.cjs`（不含 `scripts/lib/**`）。

## 进度

- 待迁移面：**668 份** = 仍待迁（命中至少一条形态）**286 份** + 干净（一条都不占）**382 份**
- 其中已 import 公共层的脚本：**16 / 668 份**（与上一行的两类口径不同、可重叠，**不可相加**）
- 三条形态命中合计：**433 份次**（较上一批 0）

- `spawnDirect`（直连 child_process（spawnSync / execFileSync））：剩余 **82 份** · 上一批 82 份 · 较上批 0 → `lib/proc.mjs 的 runCommand / runGateStep`
- `stdoutWrite`（裸 process.stdout.write）：剩余 **148 份** · 上一批 148 份 · 较上批 0 → `lib/gate.mjs 的 emitGateResult / formatGateJson`
- `argvSlice`（自取 process.argv.slice(2)）：剩余 **203 份** · 上一批 203 份 · 较上批 0 → `lib/cli.mjs 的 scriptArgs / hasFlag / getArgValue / parseCliArgs`

「上一批」= 上一次 `--update` **收紧前**记的读数（基线的 `previous` 字段）；`--update` 是「一批做完」唯一的落账动作，`previous` 只在真降了的时候才换。

## 分批计划（5 批）

按域切（同一域共用一套调用约定与依赖），风险低的先做、判据本体与壳入口最后做。
每批的份数是现算的：迁完一批 → `--update` → 批次会自然缩到 0 份。

### B1 · 小域（1~3 份）（风险 低 · 目标第 1 周）

- 剩余：**18 份**（argvSlice 11 / spawnDirect 8 / stdoutWrite 8）
- 域：`tw4` 3 份 · `base-check` 2 份 · `dev-drive` 2 份 · `e2e` 2 份 · `freshness` 2 份 · `lockfile` 2 份 · `reformat` 2 份 · `dev-next` 1 份 · `doctor` 1 份 · `work-status` 1 份
- 为什么这一批：域小、调用面窄，改坏了代价最小；先用这批把批次流程跑通（迁 → --update → --write-plan）。

### B2 · 中件域（运维 / 产物 / 交付 / 文档）（风险 中 · 目标第 2 周）

- 剩余：**50 份**（argvSlice 32 / stdoutWrite 41 / spawnDirect 12）
- 域：`db` 11 份 · `affected-tests` 10 份 · `build` 9 份 · `ship` 9 份 · `docs` 7 份 · `platform` 4 份
- 为什么这一批：都有人值守的运维与交付入口，改动能被各自的用例与 CI 当场兜住。

### B3 · 流水线与开发者工具（ci / devtools）（风险 中 · 目标第 3 周）

- 剩余：**87 份**（stdoutWrite 50 / argvSlice 62 / spawnDirect 25）
- 域：`ci` 44 份 · `devtools` 43 份
- 为什么这一批：这两片是平台格与本地钩子的执行者，改错了会直接拦住别人的提交，所以放中段并单独一批。

### B4 · 判据本体（gates）（风险 高 · 目标第 4 周）

- 剩余：**115 份**（stdoutWrite 39 / argvSlice 93 / spawnDirect 28）
- 域：`gates` 115 份
- 为什么这一批：最大的一片，且是各条门禁的判决口；它们的输出协议（三态退出码 / `--json` 形状）被钩子与平台格读，改动要逐条对拍既有用例。

### B5 · 顶层单件与启动编排（<top> / launcher-core）（风险 高 · 目标第 5 周）

- 剩余：**16 份**（argvSlice 5 / stdoutWrite 10 / spawnDirect 9）
- 域：`<top>` 8 份 · `launcher-core` 8 份
- 为什么这一批：含壳运行期按路径引用的入口（dev-launcher / standalone-runtime / reap-process）与进程回收编排，路径与进程树语义都不能动；放最后，此时前四批已经给出可复制的做法。

## 验收口径（每批的「完成定义」）

一批**做完了**只认下面四条，少一条都不算：

1. 该批域的剩余份数归零（`--report` 里那一批的份数为 0），三条形态的命中份数都降下来；
2. 跑 `--update` 收紧基线（拒涨方向的唯一落账动作）+ `--write-plan` 刷新本清单；
3. 该批域里被改的脚本仍过各自的用例与门禁（`pnpm exec vitest run --no-file-parallelism` 点名跑）；
4. 收尾的 `changelog.d/<单号>-*.md` 写清「迁了哪些域、三条形态各降多少份」。

**净收益判据**（对应迁移账里 `after.totalLines` 高于 `before` 那一格）：

- 迁移允许**脚本侧行数上升**：公共层把三态退出码、`--json` 协议、整树回收收成一份实现，
  代价是调用方要写 import 与参数对象；净收益**不看总行数**，看 `duplicateHelpers` 那六格
  （`argv` / `repoRootLiteral` / `mainGuardLiteral` / `spawnSync` / 两份 `launcherShellImport`）
  是否持续下降 —— 那六格才是「同一段逻辑被抄了几遍」的计数。
- 判据在 `tests/scripts-lib-runtime.test.ts`：`totalLines` 只与现算比对（不做收敛判据），
  `duplicateHelpers` 逐格要求比迁移前下降。

## 三条形态的读数

- `spawnDirect` — 直连 child_process（spawnSync / execFileSync）：**82 份** → `lib/proc.mjs 的 runCommand / runGateStep`
- `stdoutWrite` — 裸 process.stdout.write：**148 份** → `lib/gate.mjs 的 emitGateResult / formatGateJson`
- `argvSlice` — 自取 process.argv.slice(2)：**203 份** → `lib/cli.mjs 的 scriptArgs / hasFlag / getArgValue / parseCliArgs`

## 按域待迁移份数

- `gates`（本地 / 平台门禁）：115 份
- `ci`（CI 流水线机制）：44 份
- `devtools`（开发者工具）：43 份
- `db`（数据库运维）：11 份
- `affected-tests`（受影响用例链）：10 份
- `build`（打包与产物）：9 份
- `ship`（交付链（pnpm ship））：9 份
- `<top>`（顶层单件入口）：8 份
- `launcher-core`（启动编排（壳 / 端口 / 进程））：8 份
- `docs`（文档与 changelog 工具）：7 份
- `platform`（CNB 平台协作）：4 份
- `tw4`（Tailwind v4 扫描）：3 份
- `base-check`（被拦下时的基线复算）：2 份
- `dev-drive`（开发盘探测）：2 份
- `e2e`（端到端编排）：2 份
- `freshness`（新鲜度账）：2 份
- `lockfile`（lockfile 守卫）：2 份
- `reformat`（格式化提交分离）：2 份
- `dev-next`（开发下一步聚合）：1 份
- `doctor`（环境体检）：1 份
- `work-status`（开发状态总览）：1 份

## 逐文件（按域）

### gates（本地 / 平台门禁）— 115 份

- `scripts/gates/base-check-parts.mjs` — stdoutWrite
- `scripts/gates/base-check.mjs` — argvSlice / stdoutWrite
- `scripts/gates/brand-soft-surface-uses.cjs` — argvSlice
- `scripts/gates/bundle-budget-parts.cjs` — argvSlice
- `scripts/gates/check-a11y-rules.cjs` — argvSlice
- `scripts/gates/check-affected-readdir.cjs` — argvSlice
- `scripts/gates/check-annotate-consumer.cjs` — argvSlice
- `scripts/gates/check-app-port-vectors.cjs` — spawnDirect
- `scripts/gates/check-app-version.cjs` — stdoutWrite
- `scripts/gates/check-barrel-heavy-deps.cjs` — argvSlice / stdoutWrite
- `scripts/gates/check-branch-guard.cjs` — argvSlice / spawnDirect
- `scripts/gates/check-changelog-versions.cjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/check-cn-lost-classes.cjs` — argvSlice
- `scripts/gates/check-code-duplication.cjs` — argvSlice
- `scripts/gates/check-comment-headers.mjs` — argvSlice / stdoutWrite
- `scripts/gates/check-comment-language.cjs` — argvSlice
- `scripts/gates/check-commit-claims-parts.mjs` — stdoutWrite
- `scripts/gates/check-commit-claims.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/check-coverage-subdomain-thresholds.cjs` — argvSlice / stdoutWrite
- `scripts/gates/check-daily-attendance.mjs` — argvSlice
- `scripts/gates/check-dead-exports.cjs` — argvSlice
- `scripts/gates/check-declaration-readers.cjs` — argvSlice / stdoutWrite
- `scripts/gates/check-dependency-audit.mjs` — argvSlice
- `scripts/gates/check-deps-freshness.mjs` — stdoutWrite
- `scripts/gates/check-design-slop.cjs` — argvSlice
- `scripts/gates/check-executor-host-stability.mjs` — argvSlice
- `scripts/gates/check-exemption-growth.cjs` — argvSlice / spawnDirect
- `scripts/gates/check-form-field-wiring.cjs` — argvSlice
- `scripts/gates/check-format.cjs` — argvSlice
- `scripts/gates/check-function-complexity.cjs` — argvSlice
- `scripts/gates/check-function-length.cjs` — argvSlice / spawnDirect
- `scripts/gates/check-gate-executors.cjs` — spawnDirect
- `scripts/gates/check-gate-flag-claims.cjs` — argvSlice
- `scripts/gates/check-gate-name-executors.mjs` — stdoutWrite
- `scripts/gates/check-gate-repo-boilerplate.cjs` — argvSlice / spawnDirect
- `scripts/gates/check-gate-thresholds.cjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/check-idempotency.cjs` — argvSlice / stdoutWrite
- `scripts/gates/check-import-alias.cjs` — argvSlice
- `scripts/gates/check-infra-file-size.cjs` — argvSlice
- `scripts/gates/check-issue-refs.mjs` — stdoutWrite
- `scripts/gates/check-known-failed-stale.mjs` — argvSlice
- `scripts/gates/check-merge-parents.mjs` — argvSlice / spawnDirect
- `scripts/gates/check-merged-side-loss.mjs` — argvSlice / spawnDirect
- `scripts/gates/check-mirror-attendance.mjs` — argvSlice
- `scripts/gates/check-motion-contract.cjs` — argvSlice
- `scripts/gates/check-on-demand-duties.cjs` — argvSlice / stdoutWrite
- `scripts/gates/check-overlay-z.cjs` — argvSlice
- `scripts/gates/check-passive-view-io.cjs` — argvSlice
- `scripts/gates/check-patch-coverage.mjs` — argvSlice / stdoutWrite
- `scripts/gates/check-pending-merge-loss.mjs` — argvSlice / spawnDirect
- `scripts/gates/check-pnpm-available.mjs` — stdoutWrite
- `scripts/gates/check-ps1-consistency.mjs` — spawnDirect
- `scripts/gates/check-react-updater-purity.cjs` — argvSlice
- `scripts/gates/check-reformat-only.cjs` — argvSlice
- `scripts/gates/check-rust-function-length.cjs` — argvSlice
- `scripts/gates/check-secrets-history.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/check-skip-probe-readings.mjs` — argvSlice
- `scripts/gates/check-soft-assertions.cjs` — argvSlice
- `scripts/gates/check-standalone-cli.mjs` — argvSlice / stdoutWrite
- `scripts/gates/check-swallowed-errors.cjs` — argvSlice
- `scripts/gates/check-task-meta-consumer.cjs` — argvSlice
- `scripts/gates/check-test-boundary-mocks.cjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/check-test-concurrency.cjs` — argvSlice
- `scripts/gates/check-test-environment.cjs` — argvSlice
- `scripts/gates/check-test-inventory.cjs` — argvSlice
- `scripts/gates/check-test-it-each.cjs` — argvSlice
- `scripts/gates/check-test-single-clock.cjs` — argvSlice
- `scripts/gates/check-test-sleep.cjs` — argvSlice
- `scripts/gates/check-test-todo.cjs` — argvSlice
- `scripts/gates/check-test-waitfor.cjs` — argvSlice
- `scripts/gates/check-theme-colors.cjs` — argvSlice
- `scripts/gates/check-tracked-secrets.cjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/check-ts-nocheck-ledger.cjs` — argvSlice / spawnDirect
- `scripts/gates/check-tsc-artifact-hint.cjs` — argvSlice / stdoutWrite
- `scripts/gates/check-tsc-diagnostic-executors.cjs` — argvSlice / stdoutWrite
- `scripts/gates/check-type-assertion-executor.cjs` — argvSlice
- `scripts/gates/check-ui-customizations.cjs` — argvSlice
- `scripts/gates/check-unreachable-imports.cjs` — argvSlice
- `scripts/gates/check-view-hotspots.cjs` — argvSlice / spawnDirect
- `scripts/gates/check-visual-rhythm.cjs` — argvSlice
- `scripts/gates/check-void-floats.cjs` — argvSlice
- `scripts/gates/claimed-file-retirement.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/coverage-threshold-ratchet.cjs` — spawnDirect
- `scripts/gates/coverage/sync-thresholds.mjs` — argvSlice
- `scripts/gates/doc-clause-executors.cjs` — spawnDirect
- `scripts/gates/dual-ts-parity.mjs` — argvSlice
- `scripts/gates/e2e-which.mjs` — argvSlice / stdoutWrite
- `scripts/gates/executor-host-stability-parts.mjs` — stdoutWrite
- `scripts/gates/file-size-ratchet.cjs` — spawnDirect
- `scripts/gates/format-files.mjs` — argvSlice / stdoutWrite
- `scripts/gates/function-length-ratchet.cjs` — spawnDirect
- `scripts/gates/gate-executors-parts.cjs` — argvSlice
- `scripts/gates/gate-roi.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/gate-root.cjs` — argvSlice
- `scripts/gates/gate-run.mjs` — argvSlice / stdoutWrite
- `scripts/gates/gate-scan-read.cjs` — spawnDirect
- `scripts/gates/gate-tier-summary.cjs` — argvSlice
- `scripts/gates/gates-which.mjs` — argvSlice / stdoutWrite
- `scripts/gates/known-failed-selftest-gate.mjs` — argvSlice
- `scripts/gates/precommit-timing.mjs` — argvSlice / stdoutWrite
- `scripts/gates/premerge-check.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/gates/premerge-proof.mjs` — spawnDirect / stdoutWrite
- `scripts/gates/premerge-timing.mjs` — argvSlice / stdoutWrite
- `scripts/gates/progress-heartbeat.mjs` — argvSlice
- `scripts/gates/quality-gate.mjs` — spawnDirect
- `scripts/gates/recompute-lint.mjs` — argvSlice
- `scripts/gates/run-ast-gates.cjs` — argvSlice
- `scripts/gates/rust-coverage.mjs` — stdoutWrite
- `scripts/gates/scan/lib-node-only-scan.mjs` — stdoutWrite
- `scripts/gates/screen-audit.cjs` — argvSlice
- `scripts/gates/scripts-typecheck-gate-parts.cjs` — argvSlice
- `scripts/gates/selection-tone-uses.cjs` — argvSlice
- `scripts/gates/shell-gate.mjs` — stdoutWrite
- `scripts/gates/spawn-shell-scan.mjs` — stdoutWrite
- `scripts/gates/ui-primitives-gate-parts.cjs` — argvSlice

### ci（CI 流水线机制）— 44 份

- `scripts/ci/ci-affected-tests.mjs` — stdoutWrite
- `scripts/ci/ci-attribute.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-build-cache-slot.mjs` — stdoutWrite
- `scripts/ci/ci-build-readout.mjs` — argvSlice
- `scripts/ci/ci-code-scanning-triage.mjs` — argvSlice
- `scripts/ci/ci-console-encoding.mjs` — spawnDirect
- `scripts/ci/ci-cp936-exit-support.mjs` — argvSlice / spawnDirect
- `scripts/ci/ci-cp936-exit.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-cp936-write.mjs` — spawnDirect
- `scripts/ci/ci-daily-build.mjs` — argvSlice
- `scripts/ci/ci-daily-failure-issue.mjs` — argvSlice
- `scripts/ci/ci-dependabot-triage.mjs` — argvSlice
- `scripts/ci/ci-dependency-update-git.mjs` — spawnDirect
- `scripts/ci/ci-dependency-update-pr.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-ga-daily-failure-issue.mjs` — argvSlice
- `scripts/ci/ci-ga-desktop-relay.mjs` — argvSlice
- `scripts/ci/ci-ga-dispatch.mjs` — argvSlice
- `scripts/ci/ci-ga-failure-logs.mjs` — argvSlice
- `scripts/ci/ci-ga-logs-on-demand.mjs` — argvSlice
- `scripts/ci/ci-ga-logs-relay.mjs` — argvSlice
- `scripts/ci/ci-ga-verdict-attendance.mjs` — argvSlice
- `scripts/ci/ci-ga-verdict-callback.mjs` — argvSlice
- `scripts/ci/ci-github-verdict-decide.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-heavy-gates.mjs` — stdoutWrite
- `scripts/ci/ci-image-plan.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-install-deps.mjs` — spawnDirect / stdoutWrite
- `scripts/ci/ci-log.mjs` — stdoutWrite
- `scripts/ci/ci-mirror-drift.mjs` — argvSlice / spawnDirect
- `scripts/ci/ci-mirror-egress-issue.mjs` — argvSlice
- `scripts/ci/ci-mirror-retry-policy.mjs` — spawnDirect
- `scripts/ci/ci-nsis-tool-probe.mjs` — spawnDirect / stdoutWrite
- `scripts/ci/ci-pr-failure-issue.mjs` — argvSlice
- `scripts/ci/ci-print-log-chunk.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-probe-lock-readout.mjs` — stdoutWrite
- `scripts/ci/ci-run-tool.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-step-verdict.mjs` — argvSlice / stdoutWrite
- `scripts/ci/ci-token-scopes.mjs` — argvSlice
- `scripts/ci/ci-toolchain-browser-fetch-parts.mjs` — stdoutWrite
- `scripts/ci/ci-toolchain-browser-fetch.mjs` — spawnDirect
- `scripts/ci/ci-toolchain-browser-reach.mjs` — spawnDirect / stdoutWrite
- `scripts/ci/ci-toolchain-pnpm.mjs` — spawnDirect
- `scripts/ci/ci-toolchain-python-parts.mjs` — spawnDirect
- `scripts/ci/ci-toolchain-python-support.mjs` — spawnDirect
- `scripts/ci/ci-toolchain-selfcheck.mjs` — spawnDirect

### devtools（开发者工具）— 43 份

- `scripts/devtools/branch-clean.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/checkout-status.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/create-app-shortcut.mjs` — argvSlice / spawnDirect
- `scripts/devtools/deps-install-ipv4.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/deps-triage.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/deps-unused.mjs` — argvSlice / spawnDirect
- `scripts/devtools/dev-clean.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/dev-log.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/dev-status.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/diag-pack.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/devtools/dns-check.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/env-init.mjs` — stdoutWrite
- `scripts/devtools/env-preflight-cli.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/fetch-daily-shell-parts.mjs` — stdoutWrite
- `scripts/devtools/fetch-daily-shell.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/inspect-runtime.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/license-sbom.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/logs.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/perf-report.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/perf-trace.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/prune-virtual-store.mjs` — argvSlice
- `scripts/devtools/report-dev-cache.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/screen-render.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/screenshot.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/scripts-inventory.mjs` — argvSlice / spawnDirect
- `scripts/devtools/setup-comfy-cli-venv.mjs` — spawnDirect / stdoutWrite
- `scripts/devtools/ship-cleanup.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/smoke-executor-host-standalone.mjs` — spawnDirect
- `scripts/devtools/start-tauri.mjs` — spawnDirect
- `scripts/devtools/storage-root.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/storybook-check-cli.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/storybook-check.mjs` — spawnDirect / stdoutWrite
- `scripts/devtools/storybook.mjs` — argvSlice / spawnDirect
- `scripts/devtools/tool-dispatch.mjs` — argvSlice / spawnDirect
- `scripts/devtools/tools-registry.mjs` — argvSlice
- `scripts/devtools/tw4.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/verify-changed.mjs` — stdoutWrite
- `scripts/devtools/version-set.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/view-timing.mjs` — argvSlice / spawnDirect
- `scripts/devtools/vrt.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/workflow-validate.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/worktree-add.mjs` — argvSlice / stdoutWrite
- `scripts/devtools/worktree-remove.mjs` — argvSlice / stdoutWrite

### db（数据库运维）— 11 份

- `scripts/db/cas-gc.mjs` — argvSlice / stdoutWrite
- `scripts/db/db-backup.mjs` — stdoutWrite
- `scripts/db/db-inspect.mjs` — argvSlice / stdoutWrite
- `scripts/db/db-legacy-sweep.mjs` — stdoutWrite
- `scripts/db/db-migrate.mjs` — stdoutWrite
- `scripts/db/db-push-core.mjs` — stdoutWrite
- `scripts/db/db-push.mjs` — stdoutWrite
- `scripts/db/db-schema-state.mjs` — stdoutWrite
- `scripts/db/db-sync.mjs` — stdoutWrite
- `scripts/db/db-unique-sweep.mjs` — stdoutWrite
- `scripts/db/heal-db.cjs` — spawnDirect

### affected-tests（受影响用例链）— 10 份

- `scripts/affected-tests/affected-launch-full-run.mjs` — stdoutWrite
- `scripts/affected-tests/affected-launch-spawn.mjs` — spawnDirect / stdoutWrite
- `scripts/affected-tests/affected-tests.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/affected-tests/daily-run.mjs` — stdoutWrite
- `scripts/affected-tests/fixed-structural-tests.mjs` — spawnDirect
- `scripts/affected-tests/full-suite-run.mjs` — stdoutWrite
- `scripts/affected-tests/run-affected-tests.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/affected-tests/run-tests.mjs` — argvSlice
- `scripts/affected-tests/test-affected.mjs` — argvSlice / stdoutWrite
- `scripts/affected-tests/test-budget.mjs` — argvSlice / stdoutWrite

### build（打包与产物）— 9 份

- `scripts/build/artifact-run.mjs` — argvSlice / stdoutWrite
- `scripts/build/package-desktop-portable.mjs` — argvSlice / stdoutWrite
- `scripts/build/publish-bundle-cli.mjs` — argvSlice / stdoutWrite
- `scripts/build/publish-desktop-bundle.mjs` — argvSlice / stdoutWrite
- `scripts/build/release-version.mjs` — argvSlice / stdoutWrite
- `scripts/build/shell-input-stamp.mjs` — argvSlice / stdoutWrite
- `scripts/build/target-prune.mjs` — argvSlice
- `scripts/build/tauri-tools-cache.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/build/update-manifest.mjs` — argvSlice / stdoutWrite

### ship（交付链（pnpm ship））— 9 份

- `scripts/ship/run-commit.mjs` — spawnDirect / stdoutWrite
- `scripts/ship/ship-exec.mjs` — spawnDirect
- `scripts/ship/ship-flow.mjs` — argvSlice / stdoutWrite
- `scripts/ship/ship-merge-state.mjs` — argvSlice / spawnDirect
- `scripts/ship/ship-mode.mjs` — stdoutWrite
- `scripts/ship/ship-result.mjs` — argvSlice / stdoutWrite
- `scripts/ship/ship-status.mjs` — argvSlice
- `scripts/ship/ship.mjs` — stdoutWrite
- `scripts/ship/wait-for-ship.mjs` — argvSlice / stdoutWrite

### <top>（顶层单件入口）— 8 份

- `scripts/dev-launcher-facade.mjs` — argvSlice
- `scripts/dev-launcher.mjs` — argvSlice / stdoutWrite
- `scripts/dev.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/executor-host.mjs` — argvSlice
- `scripts/install-git-hooks.mjs` — spawnDirect / stdoutWrite
- `scripts/reap-process.mjs` — stdoutWrite
- `scripts/standalone-runtime.mjs` — spawnDirect / stdoutWrite
- `scripts/start.mjs` — argvSlice / spawnDirect / stdoutWrite

### launcher-core（启动编排（壳 / 端口 / 进程））— 8 份

- `scripts/launcher-core/command-echo.mjs` — stdoutWrite
- `scripts/launcher-core/corepack.mjs` — spawnDirect
- `scripts/launcher-core/dev-shell-update.mjs` — stdoutWrite
- `scripts/launcher-core/executor-host-supervisor.mjs` — spawnDirect / stdoutWrite
- `scripts/launcher-core/log.mjs` — stdoutWrite
- `scripts/launcher-core/node-runner.mjs` — spawnDirect
- `scripts/launcher-core/runtime-heal.mjs` — spawnDirect
- `scripts/launcher-core/shell.mjs` — spawnDirect

### docs（文档与 changelog 工具）— 7 份

- `scripts/docs/changelog-entry.mjs` — argvSlice / stdoutWrite
- `scripts/docs/doc-reading-table.mjs` — argvSlice / spawnDirect
- `scripts/docs/doc-stale-scan.mjs` — argvSlice / stdoutWrite
- `scripts/docs/doc-toc.mjs` — argvSlice / stdoutWrite
- `scripts/docs/merge-changelog-fragments.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/docs/qoder-ignore.mjs` — argvSlice / stdoutWrite
- `scripts/docs/render-doc-placeholders.cjs` — argvSlice

### platform（CNB 平台协作）— 4 份

- `scripts/platform/agent-codefilm.mjs` — argvSlice / stdoutWrite
- `scripts/platform/agent-film.mjs` — argvSlice / stdoutWrite
- `scripts/platform/agent-index.mjs` — argvSlice / spawnDirect / stdoutWrite
- `scripts/platform/session-report.mjs` — argvSlice / stdoutWrite

### tw4（Tailwind v4 扫描）— 3 份

- `scripts/tw4/tw4-canonical-codemod.cjs` — argvSlice
- `scripts/tw4/tw4-canonical-report.mjs` — argvSlice
- `scripts/tw4/tw4-spacing-canonical.mjs` — argvSlice / spawnDirect

### base-check（被拦下时的基线复算）— 2 份

- `scripts/base-check/hook-steps.mjs` — spawnDirect
- `scripts/base-check/merge-state-report.mjs` — stdoutWrite

### dev-drive（开发盘探测）— 2 份

- `scripts/dev-drive/dev-drive-probe.mjs` — spawnDirect
- `scripts/dev-drive/dev-drive-tune.mjs` — argvSlice / spawnDirect / stdoutWrite

### e2e（端到端编排）— 2 份

- `scripts/e2e/e2e-run-playwright.mjs` — spawnDirect
- `scripts/e2e/e2e-run.mjs` — argvSlice / stdoutWrite

### freshness（新鲜度账）— 2 份

- `scripts/freshness/freshness-gate.mjs` — stdoutWrite
- `scripts/freshness/freshness-ledger-sync.mjs` — spawnDirect

### lockfile（lockfile 守卫）— 2 份

- `scripts/lockfile/deps-diff.mjs` — argvSlice / stdoutWrite
- `scripts/lockfile/diff-cli.mjs` — argvSlice

### reformat（格式化提交分离）— 2 份

- `scripts/reformat/reformat-per-commit.mjs` — spawnDirect
- `scripts/reformat/reformat-scan-core.mjs` — argvSlice / spawnDirect

### dev-next（开发下一步聚合）— 1 份

- `scripts/dev-next/dev-next.mjs` — argvSlice / stdoutWrite

### doctor（环境体检）— 1 份

- `scripts/doctor/doctor.mjs` — argvSlice / stdoutWrite

### work-status（开发状态总览）— 1 份

- `scripts/work-status/work-status.mjs` — argvSlice / stdoutWrite
