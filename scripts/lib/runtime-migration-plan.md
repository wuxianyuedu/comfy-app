# scripts 公共运行时迁移清单（按域分组）

> 这份文件由 `node scripts/gates/check-scripts-runtime-ratchet.cjs --write-plan` 生成，
> 判据 `check-scripts-runtime-ratchet.cjs` 的用例核它与现算读数一致 —— **别手改**。
> 每迁完一批就重跑 `--update` 与 `--write-plan`（两份读数必须是同一份事实）。

待迁移面：`scripts/` 下 660 份 `.mjs` / `.cjs`（不含 `scripts/lib/**`）。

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
