/**
 * 「全规则档」存量挂账 · `typescript/no-unnecessary-condition`（ISSUE #6455），第 2/2 份。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **1509 处 / 550 份**，不是估读。
 * 2026-12-14：拆 `comfyui/raw-overrides.ts` 四份时清掉 9 处 / 1 份（`inp?.widget` 那一族在
 * `RawUiNode.inputs` 上恒非空 —— 索引访问的 `?.` 留在用到 `inputs[i]` 的那一处）。
 * 2026-12-15：拆 `workshop/generation-client.ts` 时清掉 14 处（`detail?.` 那一族 —— tRPC 的
 * 详情查询按类型恒非空，`?? null` 的兜底与 `?.` 一并去掉；`taskType` 的空串回落改成显式判空）。
 * 2026-12-15：拆 `comfyui/workflow-subgraph-parse-graph.ts` 时清掉 9 处（裸 id / 输出项的 `?.`
 * 与恒真的 `!inp`、`flags !== null` 判据；`flags` 用 `?? {}` 兜空）。
 * 2026-12-15：拆 `comfyui/raw.ts` 时清掉 4 处（`inp?.widget` 的 `?.` 去掉；`nodes[]` / 子图内层
 * 三处 `n &&` / `!wrapper` / `inner &&` 是**外部 JSON 的 null 元素防御**，按既有口径留守卫 + 行内理由）。
 * 2026-12-15：拆 `project-canvas/canvas-store.ts` 四份时清掉 10 处（`while (true)` 改 `for (;;)`；
 * `nodes ?? []` / `edges ?? []` / `nodes?.length ?? 0` 那七处是旧存档的缺键防御，按既有口径
 * 留守卫 + 行内理由）。
 * 2026-12-15：拆 `comfyui/client.ts` 时清掉 4 处（`found.port !== undefined` 与两处 `smi?.usedMiB ===
 * null` 这类类型上恒真的分支收掉；`settings.comfyuiPath?.trim()` 是设置文件的 null 防御，留守卫 + 行内理由）。
 * 2026-12-16：拆 `workshop/model-test-config.ts` 三份时清掉 3 处（`entry.types[0]` 被读成
 * 「一定有值」⇒ 换 `.at(0)` 让两处守卫成真分支；`carried` 里已含的重复判断；
 * `workflowPreviewBody` 的 `value?.trim() ?? ""`）。
 * 2026-12-17：拆 `server/api/routers/workflow-mutations.ts` 时清掉 1 处（`posMap?.[pid]` ——
 * 该表已由 `isPositionMap` 收窄成 `Record<string, [number, number]>`，索引处的 `?.` 是死的）。
 * 2026-12-18：拆 `workflow/workflow-file-diff.ts` 三份时清掉 1 处（`prettyJson` 的
 * `JSON.stringify(...) ?? ""` —— stringify 恒返回 string，兜底是死的）。
 * 2026-12-17：拆 `server/workshop/comfyui.ts` 三份时清掉 3 处（`getComfyView` 的
 * `subfolder/type ?? ""` 两处死兜底、媒体读取里 `if (value)` 的恒真分支）。
 * 2026-12-17：拆 `server/api/routers/character-library.ts` 三份时清掉 5 处（历史投影里
 * `task.prompt/status/workflowName ?? null` 三处死兜底、对账里 `task.images?.length ?? 0` 的
 * 可选链与兜底各一处 —— `task` 是仓储读出的强类型行）。
 * 2026-12-17：拆 `workshop/workflow-encapsulation.ts` 四份时清掉 1 处（时长端口名判定里的
 * `?? ""` —— 按既有口径保留为外部 JSON 边界的空串兜底，加行内理由）。
 * 2026-12-18：拆 `workshop/script-parse.ts` 时清掉 2 处（`matchSceneHeading` 里命名组捕获的
 *  `?.` —— 分组是外部正则边界，缺组时为 undefined，按既有口径留守卫 + 行内理由）。
 * 2026-12-19：拆 `lib/llm/server.ts` 时清掉 8 处（`maxTokens` / `temperature` 是必填 number
 *  的 `!== null && !== undefined` 守卫、`JSON.stringify(cause) ?? ""` 的死兜底、
 *  `reader.cancel?.()` 的方法调用、`e !== null` 在已收窄类型上的多余判断）。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 * 按份切（每份 ≤380 行）只为守住 `max-lines` 400 行的硬口径：台账不给自己开豁免。
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "src/components/workshop/hooks/use-model-test-generate.ts": 1,
  "src/components/workshop/hooks/use-model-test.test.ts": 1,
  "src/components/workshop/hooks/use-model-test.ts": 1,
  "src/components/workshop/hooks/use-workflow-mode-defaults.ts": 1,
  "src/components/workshop/hooks/use-workshop-production-sync.ts": 1,
  "src/components/workshop/mode-contract/dialog/ContractFormPreview.tsx": 1,
  "src/components/workshop/model-adapters/AdapterMappingRows.tsx": 1,
  "src/components/workshop/model-adapters/AdapterNav.tsx": 1,
  "src/lib/app-settings/app-settings.server.ts": 4,
  "src/lib/browser-io.ts": 1,
  "src/lib/browser-storage.ts": 1,
  "src/lib/character/tag-extract.ts": 1,
  "src/lib/codefilm/season-contract.ts": 1,
  "src/lib/comfyui/clone-json-graph.ts": 1,
  "src/lib/comfyui/executor-cli-cancel.test.ts": 2,
  "src/lib/comfyui/executor-ws.ts": 1,
  "src/lib/comfyui/instance-port.ts": 1,
  "src/lib/comfyui/lifecycle-exit.ts": 4,
  "src/lib/comfyui/model-files.server.ts": 1,
  "src/lib/comfyui/object-info-disk-cache.ts": 1,
  "src/lib/comfyui/protocol-adapter.ts": 7,
  "src/lib/comfyui/queue-signal.server.ts": 1,
  "src/lib/comfyui/raw-view-graph.ts": 3,
  "src/lib/comfyui/reference-loader-augment.ts": 4,
  "src/lib/comfyui/reference-loader-chain.ts": 3,
  "src/lib/comfyui/status.ts": 3,
  "src/lib/comfyui/workflow-detail-io.ts": 8,
  "src/lib/comfyui/workflow-detail-raw-node-entries.ts": 3,
  "src/lib/comfyui/workflow-detail-raw-inputs.ts": 1,
  "src/lib/comfyui/workflow-detail-raw-proxy.ts": 9,
  "src/lib/comfyui/workflow-detail-raw.ts": 15,
  "src/lib/comfyui/workflow-preview.ts": 2,
  "src/lib/comfyui/workflow-subgraph-parse.test.ts": 1,
  "src/lib/comfyui/workflow-subgraph-parse.ts": 7,
  "src/lib/console/console-run.ts": 3,
  "src/lib/core/repository-user.ts": 2,
  "src/lib/dom/shared-resize-observer.ts": 1,
  "src/lib/history-detail-actions.ts": 1,
  "src/lib/llm/builtin-providers.ts": 1,
  "src/lib/llm/parse.ts": 1,
  "src/lib/llm/prompts.ts": 1,
  "src/lib/llm/provider-form.ts": 2,
  "src/lib/llm/types.ts": 1,
  "src/lib/log/capture-streams.server.ts": 1,
  "src/lib/log/event-loop-watch.server.ts": 1,
  "src/lib/media/media-url.ts": 2,
  "src/lib/media/task-images-client.ts": 1,
  "src/lib/network/read-bounded-buffer.ts": 2,
  "src/lib/ordered-set.test.ts": 1,
  "src/lib/poll-timer.ts": 1,
  "src/lib/process/process-launch.ts": 1,
  "src/lib/production/json-equals.ts": 1,
  "src/lib/production/review-calibration.ts": 2,
  "src/lib/production/review-types.ts": 4,
  "src/lib/production/sync.ts": 3,
  "src/lib/project-canvas/canvas-api.ts": 8,
  "src/lib/project-canvas/canvas-helpers.ts": 7,
  "src/lib/project-canvas/history-panel-types.ts": 1,
  "src/lib/shell/sidebar-tab-behavior.test.ts": 1,
  "src/lib/task-cancel-client.ts": 3,
  "src/lib/utils.test.ts": 1,
  "src/lib/workflow/builtin-workflows/registry.ts": 1,
  "src/lib/workflow/workflow-copy-to-online.server.ts": 1,
  "src/lib/workflow/workflow-io-edit.test.ts": 1,
  "src/lib/workflow/workflow-io-types.ts": 1,
  "src/lib/workflow/workflow-local-diff.ts": 2,
  "src/lib/workflow/workflow-update-remap.ts": 1,
  "src/lib/workshop/api-channel-core.test.ts": 1,
  "src/lib/workshop/api-channel.server.ts": 3,
  "src/lib/workshop/draft-store.ts": 4,
  "src/lib/workshop/draft-sync-shared.ts": 1,
  "src/lib/workshop/generation-api-client.ts": 1,
  "src/lib/workshop/localization-state.ts": 1,
  "src/lib/workshop/media-source.server.ts": 1,
  "src/lib/workshop/reference-loader-plan.ts": 1,
  "src/lib/workshop/script-parser.ts": 1,
  "src/lib/workshop/storyboard-export.ts": 4,
  "src/lib/workshop/storyboard-field-warnings.test.ts": 1,
  "src/lib/workshop/workflow-run.server.ts": 2,
  "src/server/agent/run-images.ts": 2,
  "src/server/api/routers/film.test.ts": 1,
  "src/server/api/routers/llm.test.ts": 1,
  "src/server/api/routers/project.test.ts": 2,
  "src/server/api/routers/series-character.ts": 2,
  "src/server/api/routers/skill.test.ts": 1,
  "src/server/api/routers/workflow-diff.test.ts": 2,
  "src/server/api/routers/workflow-list.ts": 6,
  "src/server/api/routers/workflow-model.test.ts": 1,
  "src/server/api/trpc.ts": 1,
  "src/server/db.ts": 1,
  "src/server/db/schema-common.ts": 2,
  "src/server/film/film-audit.ts": 1,
  "src/server/film/voice-track.ts": 1,
  "src/server/mcp/workshop-mcp.test.ts": 1,
  "src/server/workshop/api-channel.ts": 1,
  "src/server/workshop/llm.ts": 5,
  "src/server/workshop/production-bridge.test.ts": 1,
  "src/server/workshop/repository.ts": 5,
  "tests/a11y-axe-stories.test.ts": 1,
  "tests/affected-tests.test.ts": 9,
  "tests/ast-gates-aggregate.test.ts": 4,
  "tests/check-daily-attendance.test.ts": 2,
  "tests/check-file-structure.test.ts": 4,
  "tests/check-oxlint-zero-rules.test.ts": 2,
  "tests/check-theme-colors.test.ts": 4,
  "tests/ci-build-readout.test.ts": 2,
  "tests/ci-ga-daily-failure-issue.test.ts": 2,
  "tests/ci-ga-verdict-judge.test.ts": 1,
  "tests/ci-github-mirror-push.test.ts": 2,
  "tests/ci-run-tool-readout.test.ts": 1,
  "tests/ci-toolchain-selfcheck.test.ts": 2,
  "tests/code-film-router.test.ts": 4,
  "tests/commit-gate-tier.test.ts": 1,
  "tests/coverage-subdomain-thresholds.test.ts": 1,
  "tests/db-schema-current.test.ts": 1,
  "tests/dev-launcher-toolchain-gate.test.ts": 22,
  "tests/dialog-backdrop-contrast.test.ts": 1,
  "tests/downstream-exit.test.ts": 5,
  "tests/e2e-python-preflight.test.ts": 2,
  "tests/eslint-gate-canary.test.ts": 15,
  "tests/gate-flag-claims.test.ts": 2,
  "tests/gate-tier-summary.test.ts": 1,
  "tests/git-dir.test.ts": 1,
  "tests/git-sandbox-env.test.ts": 9,
  "tests/helpers/clipped-width.ts": 2,
  "tests/helpers/gate-repo.ts": 2,
  "tests/hook-affected-launch.test.ts": 4,
  "tests/host-ts-loads-in-node.test.ts": 2,
  "tests/linux-env-bootstrap.test.ts": 12,
  "tests/log-common-invoke.test.ts": 2,
  "tests/no-platform-ci-config.test.ts": 1,
  "tests/passive-view-io-gate.test.ts": 2,
  "tests/precommit-timing.test.ts": 2,
  "tests/premerge-timing.test.ts": 1,
  "tests/probe-worktree.test.ts": 1,
  "tests/progress-heartbeat.test.ts": 1,
  "tests/quality-gate-fail-paths.test.ts": 9,
  "tests/quality-gate-ps-precheck.test.ts": 5,
  "tests/ratchet-update-guards.test.ts": 1,
  "tests/ship-preflight-merge-state.test.ts": 2,
  "tests/ship.test.ts": 2,
  "tests/splash-log-tabs.test.ts": 1,
  "tests/storybook-tsc-input.test.ts": 2,
  "tests/theme-token-single-source.test.ts": 2,
  "tests/ui-kit-gallery.test.tsx": 1,
  "tests/video-qc.test.ts": 1,
  "tests/workspace-loading-shell.test.tsx": 1,
  "tools/scripts/object-info-baseline-sync.mjs": 1,
  "tools/toolbox/public/app.js": 10,
};
