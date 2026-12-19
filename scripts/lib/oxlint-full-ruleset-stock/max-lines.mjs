/**
 * 「全规则档」存量挂账 · `max-lines`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **295 处 / 295 份**，不是估读。
 * 2026-12-14：拆 `comfyui/raw-overrides.ts` 四份时清掉 1 份（807 → 215 行），余 280 份。
 * 2026-12-15：拆 `workshop/generation-client.ts`（638 → 53 行）再清 1 份，余 279 份。
 * 2026-12-15：拆 `comfyui/workflow-subgraph-parse-graph.ts`（678 → 边界事实 223 行 + 图构建
 * 570 行）再清 1 份，余 278 份。
 * 2026-12-15：拆 `studio/workflow-library/WorkflowLibraryList.tsx`（776 → 425 / 254 / 136 行）
 * 再清 1 份，余 277 份。
 * 2026-12-15：拆 `comfyui/raw.ts`（768 → 362 / 209 / 234 行）再清 1 份，余 276 份。
 * 2026-12-15：拆 `comfyui/client.ts`（731 → 339 / 315 / 110 行）再清 1 份，余 275 份。
 * 2026-12-15：拆 `studio/queue/hooks/use-queue-monitor.ts`（800 → 424 / 184 / 138 / 113 行）
 * 再清 1 份，余 274 份。
 * 2026-12-15：拆 `project-canvas/canvas-store.ts`（812 → 336 / 322 / 134 / 81 行）再清 1 份，
 * 余 273 份。
 * 2026-12-15：拆 `studio/queue/QueueMonitorParts.tsx`（737 → 369 / 280 / 104 / 8 行）
 * 再清 1 份，余 272 份。
 * 2026-12-16：拆 `ui/sidebar.tsx`（825 → 282 / 278 / 173 / 155 / 82 / 11 行）再清 1 份，余 271 份。
 * 2026-12-16：拆 `workshop/model-mode-contract.ts`（813 → 224 / 412 / 196 行）再清 1 份，
 * 余 270 份。
 * 2026-12-16：拆 `server/agent/run-engine.ts`（816 → 373 / 244 / 202 / 41 行）再清 1 份，
 * 余 269 份。
 * 2026-12-16：拆 `server/db/schema.ts`（815 → 430 / 247 / 160 行）再清 1 份，余 268 份。
 * 2026-12-16：拆 `core/repository-task-impl.ts`（810 → 421 / 370 / 61 行）再清 1 份，
 * 余 267 份。
 * 2026-12-16：拆 `core/repository-task.ts`（880 → 555 / 279 / 210 行）再清 1 份，余 266 份。
 * 2026-12-16：拆 `workshop/WorkshopStageBody.tsx`（832 → 259 / 227 / 205 / 102 / 89 行）
 * 再清 1 份，余 265 份。
 * 2026-12-16：拆 `studio/workflow-utils.ts`（784 → 331 / 226 / 147 / 99 行 + 13 行入口）
 * 再清 1 份，余 264 份。
 * 2026-12-16：拆 `workshop/model-test-config.ts`（776 → 291 / 236 / 130 行 + 10 行入口）
 * 再清 1 份，余 263 份。
 * 2026-12-16：拆 `studio/AppShell.tsx`（799 → 440 / 395 行）再清 1 份，余 262 份。
 * 2026-12-16：拆 `server/workshop/orchestrator.ts`（761 → 339 / 282 / 115 / 78 行）
 * 再清 1 份，余 261 份。
 * 2026-12-16：拆 `comfyui/executor-cli.ts`（741 → 418 / 160 / 134 / 85 行）再清 1 份，
 * 余 260 份。
 * 2026-12-17：拆 `studio/logs/log-store.ts`（748 → 374 / 300 / 134 行）再清 1 份，余 259 份。
 * 2026-12-17：拆 `lib/skills-seed-anime-{manga,studio,world}.ts`（各 729 → 370 / 370 / 16 行，
 * 数据按原顺序分两段拼接）再清 3 份，余 256 份。
 * 2026-12-17：拆 `server/api/routers/workflow-mutations.ts`（726 → 226 / 303 / 178 / 79 行）
 * 再清 1 份，余 255 份。
 * 2026-12-17：拆 `workshop/workflow-encapsulation.ts`（725 → 381 / 218 / 123 / 109 行）
 * 再清 1 份，余 254 份。
 * 2026-12-17：拆 `studio/queue/QueueMonitorView.tsx`（721 → 398 / 348 行）再清 1 份，
 * 余 253 份。
 * 2026-12-17：拆 `workshop/hooks/use-workshop-pipeline.ts`（719 → 524 / 150 / 76 行）再清 1 份，
 * 余 252 份。
 * 2026-12-17：拆 `server/api/routers/character-library.ts`（716 → 342 / 253 / 156 行）再清 1 份，
 * 余 251 份。
 * 2026-12-17：拆 `studio/characters/hooks/use-character-library.ts`（699 → 438 / 154 / 141 行）
 * 再清 1 份，余 250 份。
 * 2026-12-17：拆 `server/workshop/comfyui.ts`（697 → 492 / 142 / 98 行）再清 1 份，
 * 余 249 份。
 * 2026-12-18：拆 `studio/ModelLibrary.tsx`（675 → 230 / 285 / 183 行）再清 1 份，
 * 余 248 份。
 * 2026-12-18：拆 `studio/workflow-io.ts`（672 → 98 / 235 / 221 / 184 行）再清 1 份，
 * 余 247 份。
 * 2026-12-18：拆 `workflow/workflow-file-diff.ts`（671 → 281 / 229 / 226 行）再清 1 份，
 * 余 246 份。
 * 2026-12-18：拆 `workshop/script-parse.ts`（662 → 244 / 263 / 162 行）再清 1 份，
 * 余 245 份。
 * 2026-12-19：拆 `lib/llm/server.ts`（655 → 367 / 315 / 4 行）再清 1 份，
 * 余 244 份。
 * 2026-12-19：拆 `studio/workflow-library/hooks/use-workflow-actions.ts`（653 → 429 / 264 行）
 * 再清 1 份，余 243 份。
 * 2026-12-19：拆 `studio/workflow-editor/workflow-editor-build-nodes.ts`（654 → 376 / 303 行）
 * 再清 1 份，余 242 份。
 * 2026-12-18：拆 `workshop/VideoStudio.tsx`（690 → 433 / 222 / 59 行）再清 1 份，
 * 余 244 份。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "e2e/critical-flows.spec.ts": 1,
  "oxlint.parity.config.mjs": 1,
  "scripts/affected-tests/affected-tests.mjs": 1,
  "scripts/affected-tests/full-suite-run.mjs": 1,
  "scripts/affected-tests/run-affected-tests.mjs": 1,
  "scripts/build/tauri-tools-cache.mjs": 1,
  "scripts/ci/ci-build-readout.mjs": 1,
  "scripts/ci/ci-code-scanning-triage-platform.mjs": 1,
  "scripts/ci/ci-daily-failure-issue.mjs": 1,
  "scripts/ci/ci-env-probe.mjs": 1,
  "scripts/ci/ci-github-mirror-push.mjs": 1,
  "scripts/ci/ci-github-verdict-read.mjs": 1,
  "scripts/ci/ci-heavy-gates.mjs": 1,
  "scripts/ci/ci-image-plan.mjs": 1,
  "scripts/ci/ci-pr-failure-issue.mjs": 1,
  "scripts/ci/ci-toolchain-browser-fetch.mjs": 1,
  "scripts/ci/ci-toolchain-python.mjs": 1,
  "scripts/db/db-backup-core.mjs": 1,
  "scripts/db/db-schema-state.mjs": 1,
  "scripts/dev-drive/dev-drive-levers.mjs": 1,
  "scripts/dev-launcher.mjs": 1,
  "scripts/devtools/fetch-daily-shell.mjs": 1,
  "scripts/devtools/screen-render-probes.mjs": 1,
  "scripts/devtools/screen-render.mjs": 1,
  "scripts/devtools/screenshot.mjs": 1,
  "scripts/docs/doc-facts.cjs": 1,
  "scripts/gates/base-check.mjs": 1,
  "scripts/gates/check-bundle-budget.cjs": 1,
  "scripts/gates/check-cn-lost-classes.cjs": 1,
  "scripts/gates/check-commit-claims.mjs": 1,
  "scripts/gates/check-daily-attendance.mjs": 1,
  "scripts/gates/check-doc-references.cjs": 1,
  "scripts/gates/check-file-structure.cjs": 1,
  "scripts/gates/check-gate-executors.cjs": 1,
  "scripts/gates/check-reformat-only.cjs": 1,
  "scripts/gates/check-scripts-typecheck.cjs": 1,
  "scripts/gates/check-theme-colors.cjs": 1,
  "scripts/gates/check-ui-primitives.cjs": 1,
  "scripts/gates/coverage/thresholds-files.mjs": 1,
  "scripts/gates/idempotency-scan.cjs": 1,
  "scripts/gates/precommit-timing.mjs": 1,
  "scripts/gates/premerge-check.mjs": 1,
  "scripts/gates/premerge-proof.mjs": 1,
  "scripts/gates/screen-audit-probes.cjs": 1,
  "scripts/gates/screen-inventory.cjs": 1,
  "scripts/gates/shell-gate.mjs": 1,
  "scripts/launcher-core/run.mjs": 1,
  "scripts/ship/ship-args.mjs": 1,
  "scripts/ship/ship-close.mjs": 1,
  "scripts/ship/ship-core.mjs": 1,
  "scripts/ship/ship-gh-logs.mjs": 1,
  "scripts/ship/ship-local.mjs": 1,
  "scripts/ship/ship-platform.mjs": 1,
  "scripts/ship/ship-preflight.mjs": 1,
  "scripts/ship/ship-standalone.mjs": 1,
  "scripts/ship/ship-status.mjs": 1,
  "scripts/storybook-checks/story-surface.mjs": 1,
  "scripts/ui-primitives/ui-primitives-engine.cjs": 1,
  "scripts/ui-primitives/ui-primitives-rules-p1-p37.cjs": 1,
  "src/app/(main)/settings/components/AppearanceSection.tsx": 1,
  "src/app/(main)/settings/components/ProviderModelDialog.tsx": 1,
  "src/app/(main)/settings/components/UsageTestDialog.tsx": 1,
  "src/app/(main)/settings/hooks/use-settings-page.test.ts": 1,
  "src/app/api/custom-nodes/route.test.ts": 1,
  "src/app/api/logs/sessions/route.test.ts": 1,
  "src/components/message-center/hooks/use-app-service-message-log.test.ts": 1,
  "src/components/studio/ProjectOutputs.tsx": 1,
  "src/components/studio/WorkflowNodeJsonPopover.tsx": 1,
  "src/components/studio/assets/AssetLibrary.tsx": 1,
  "src/components/studio/assets/hooks/use-asset-library.ts": 1,
  "src/components/studio/characters/CharacterDetailModal.tsx": 1,
  "src/components/studio/characters/CharacterLibrary.tsx": 1,
  "src/components/studio/comfyui/hooks/use-comfyui-control.test.ts": 1,
  "src/components/studio/history/HistoryDetailModal.test.tsx": 1,
  "src/components/studio/history/HistoryDetailModal.tsx": 1,
  "src/components/studio/history/HistoryTaskCard.test.tsx": 1,
  "src/components/studio/history/HistoryTaskCard.tsx": 1,
  "src/components/studio/history/history-detail-derive.test.ts": 1,
  "src/components/studio/history/history-detail-derive.ts": 1,
  "src/components/studio/history/hooks/use-history-list.ts": 1,
  "src/components/studio/hooks/use-dev-server-liveness.test.ts": 1,
  "src/components/studio/logs/LogPanel.test.tsx": 1,
  "src/components/studio/logs/LogPanel.tsx": 1,
  "src/components/studio/logs/log-analysis.ts": 1,
  "src/components/studio/logs/log-store.test.ts": 1,
  "src/components/studio/project-canvas/ImageGenerationPanel.tsx": 1,
  "src/components/studio/project-home/hooks/use-series-organizer.ts": 1,
  "src/components/studio/queue/QueueMonitor.test.tsx": 1,
  "src/components/studio/queue/hooks/use-queue-monitor.test.ts": 1,
  "src/components/studio/research/ResearchLibraryView.tsx": 1,
  "src/components/studio/styles/StyleLibrary.tsx": 1,
  "src/components/studio/styles/hooks/use-style-library.ts": 1,
  "src/components/studio/workflow-editor/WorkflowStores.tsx": 1,
  "src/components/studio/workflow-form/AspectMegapixelControl.tsx": 1,
  "src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form.test.ts": 1,
  "src/components/studio/workflow-io-groups.ts": 1,
  "src/components/studio/workflow-io.test.ts": 1,
  "src/components/studio/workflow-library/CustomNodesSettings/NodesTab.tsx": 1,
  "src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.test.ts": 1,
  "src/components/studio/workflow-library/WorkflowLibraryLayout.test.tsx": 1,
  "src/components/studio/workflow-library/WorkflowLibraryList.test.tsx": 1,
  "src/components/studio/workflow-library/hooks/use-workflow-library-detail.ts": 1,
  "src/components/studio/workflow-library/hooks/use-workflow-library.ts": 1,
  "src/components/studio/workflow-library/reference-loader/ReferenceLoaderPresetModal.tsx": 1,
  "src/components/studio/workflow-library/sections/DetailHeader.tsx": 1,
  "src/components/studio/workflow-library/workflow-library-param-cards.test.ts": 1,
  "src/components/ui/json-viewer.tsx": 1,
  "src/components/workshop/ModelAdaptersView.tsx": 1,
  "src/components/workshop/ModelTestResultPanel.tsx": 1,
  "src/components/workshop/ModelTestTree.test.tsx": 1,
  "src/components/workshop/ModelTestTree.tsx": 1,
  "src/components/workshop/ShotStudio.tsx": 1,
  "src/components/workshop/hooks/use-model-test-generate.ts": 1,
  "src/components/workshop/hooks/use-model-test.test.ts": 1,
  "src/components/workshop/hooks/use-model-test.ts": 1,
  "src/components/workshop/mode-contract/dialog/ModeContractEditorView.tsx": 1,
  "src/components/workshop/model-adapters/AdapterEditorPanels.tsx": 1,
  "src/components/workshop/model-adapters/AdapterViewChrome.tsx": 1,
  "src/components/workshop/model-test-config.test.ts": 1,
  "src/components/workshop/model-test-tree.ts": 1,
  "src/lib/character/roster-seed.ts": 1,
  "src/lib/comfy/comfy-queue-store.test.ts": 1,
  "src/lib/comfy/comfy-stats-store.test.ts": 1,
  "src/lib/comfyui/executor-cli-stream.test.ts": 1,
  "src/lib/comfyui/executor-cli-stream.ts": 1,
  "src/lib/comfyui/executor-cli.test.ts": 1,
  "src/lib/comfyui/executor-dispatch.test.ts": 1,
  "src/lib/comfyui/lifecycle-derive.test.ts": 1,
  "src/lib/comfyui/lifecycle.test.ts": 1,
  "src/lib/comfyui/reaper-decisions.test.ts": 1,
  "src/lib/comfyui/reference-loader-chain.ts": 1,
  "src/lib/comfyui/status.test.ts": 1,
  "src/lib/comfyui/types.ts": 1,
  "src/lib/comfyui/workflow-detail-io.test.ts": 1,
  "src/lib/comfyui/workflow-detail-raw.test.ts": 1,
  "src/lib/console/console-catalog.ts": 1,
  "src/lib/core/repository-task-impl.test.ts": 1,
  "src/lib/core/repository-user.ts": 1,
  "src/lib/core/repository.test.ts": 1,
  "src/lib/llm/api-format.test.ts": 1,
  "src/lib/llm/server.test.ts": 1,
  "src/lib/llm/usage-test.server.test.ts": 1,
  "src/lib/process/executable-resolve.test.ts": 1,
  "src/lib/process/process-launch.test.ts": 1,
  "src/lib/production/review-types.test.ts": 1,
  "src/lib/production/run-types.test.ts": 1,
  "src/lib/production/run-types.ts": 1,
  "src/lib/project-canvas/canvas-store.test.ts": 1,
  "src/lib/workflow/workflow-param-mapping.test.ts": 1,
  "src/lib/workflow/workflow-types.ts": 1,
  "src/lib/workshop/api-channel-core.test.ts": 1,
  "src/lib/workshop/api-channel-core.ts": 1,
  "src/lib/workshop/api-channel.server.ts": 1,
  "src/lib/workshop/controlled-rework.ts": 1,
  "src/lib/workshop/model-mode-contract.test.ts": 1,
  "src/lib/workshop/workflow-encapsulation.test.ts": 1,
  "src/server/agent/review.test.ts": 1,
  "src/server/agent/review.ts": 1,
  "src/server/agent/run-engine.test.ts": 1,
  "src/server/api/routers/asset.test.ts": 1,
  "src/server/api/routers/asset.ts": 1,
  "src/server/api/routers/character-library.test.ts": 1,
  "src/server/api/routers/llm.test.ts": 1,
  "src/server/api/routers/run.test.ts": 1,
  "src/server/api/routers/run.ts": 1,
  "src/server/api/routers/series.test.ts": 1,
  "src/server/api/routers/setting.test.ts": 1,
  "src/server/api/routers/task.test.ts": 1,
  "src/server/api/routers/workflow-list.ts": 1,
  "src/server/api/routers/workflow.test.ts": 1,
  "src/server/film/orchestrator.test.ts": 1,
  "src/server/mcp/workshop-mcp.ts": 1,
  "tests/affected-tests.test.ts": 1,
  "tests/base-check.test.ts": 1,
  "tests/changed-scope.test.ts": 1,
  "tests/check-allow-builds.test.ts": 1,
  "tests/check-bundle-budget.test.ts": 1,
  "tests/check-daily-attendance.test.ts": 1,
  "tests/check-doc-references.test.ts": 1,
  "tests/check-file-structure.test.ts": 1,
  "tests/check-format.test.ts": 1,
  "tests/check-reformat-only.test.ts": 1,
  "tests/check-theme-colors.test.ts": 1,
  "tests/check-ui-primitives.test.ts": 1,
  "tests/ci-affected-tests.test.ts": 1,
  "tests/ci-build-readout.test.ts": 1,
  "tests/ci-cp936-exit.test.ts": 1,
  "tests/ci-daily-failure-issue.test.ts": 1,
  "tests/ci-dependabot-triage.test.ts": 1,
  "tests/ci-env-probe.test.ts": 1,
  "tests/ci-ga-daily-failure-issue.test.ts": 1,
  "tests/ci-ga-desktop-relay.test.ts": 1,
  "tests/ci-ga-logs-relay.test.ts": 1,
  "tests/ci-ga-verdict-readout.test.ts": 1,
  "tests/ci-github-mirror-push.test.ts": 1,
  "tests/ci-github-verdict-read.test.ts": 1,
  "tests/ci-heavy-gates.test.ts": 1,
  "tests/ci-install-deps.test.ts": 1,
  "tests/ci-pr-failure-issue.test.ts": 1,
  "tests/ci-toolchain-selfcheck.test.ts": 1,
  "tests/comment-language.test.ts": 1,
  "tests/cross-platform-launcher.test.ts": 1,
  "tests/daily-tracks.test.ts": 1,
  "tests/db-backup.test.ts": 1,
  "tests/db-schema-current.test.ts": 1,
  "tests/design-md-contract-sync.test.ts": 1,
  "tests/dev-drive-tune.test.ts": 1,
  "tests/dev-launcher-toolchain-gate.test.ts": 1,
  "tests/dist-artifact-hygiene.test.ts": 1,
  "tests/doc-check-hook-wiring.test.ts": 1,
  "tests/e2e-fake-comfyui-endpoint.test.ts": 1,
  "tests/e2e-run.test.ts": 1,
  "tests/fetch-daily-shell.test.ts": 1,
  "tests/gate-executors.test.ts": 1,
  "tests/helpers/test-db.ts": 1,
  "tests/hook-affected-launch.test.ts": 1,
  "tests/linux-env-bootstrap.test.ts": 1,
  "tests/log-run-layout.test.ts": 1,
  "tests/no-platform-ci-config.test.ts": 1,
  "tests/precommit-timing.test.ts": 1,
  "tests/premerge-push-trigger.test.ts": 1,
  "tests/screen-audit.test.ts": 1,
  "tests/screen-render.test.ts": 1,
  "tests/scripts-typecheck-ratchet.test.ts": 1,
  "tests/shell-gate-linux-sysdeps.test.ts": 1,
  "tests/shell-gate.test.ts": 1,
  "tests/shell-self-launch.test.ts": 1,
  "tests/ship-ga-logs-on-demand.test.ts": 1,
  "tests/ship-gh-logs.test.ts": 1,
  "tests/ship-preflight-d0.test.ts": 1,
  "tests/ship.test.ts": 1,
  "tests/spawn-shell-scan.test.ts": 1,
  "tests/sqlite-pragma-sites.test.ts": 1,
  "tests/standalone-runtime.test.ts": 1,
  "tests/storybook-tsc-input.test.ts": 1,
  "tests/tauri-tools-cache.test.ts": 1,
  "tests/tsc-diagnostic-executors.test.ts": 1,
  "tests/workflow-validate-cli.test.ts": 1,
  "tools/toolbox/catalog.ts": 1,
  "tools/toolbox/public/app.js": 1,
};
