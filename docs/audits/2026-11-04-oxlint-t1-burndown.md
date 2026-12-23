# oxlint T1 语义规则清账台账（burn-down）

> 口径：规范性/语义类规则**现在开**，存量按文件挂账、分批次清，不要求一次清零。
> 判决面 `oxlint.parity.config.mjs`（评估尺 `oxlint.config.ts` 同步开同一组规则）。
> 读数：master `30500c64e758`，根目录 `--type-aware` 探针（2026-11-04），2449 份文件。
> 权威副本在 `docs/audits/`（入库）；`log/tools/oxlint-burndown.md` 是同一份的本地镜像（`log/` 被 `.gitignore` 忽略，供随手查看）。

## 一、规则与批次总览

| 批次 | 规则                                             | 存量处数 | 涉及文件 | 状态                                                                                                           |
| ---- | ------------------------------------------------ | -------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| B1   | `eslint/no-use-before-define（functions:false）` | 75       | 48       | 已清（75 处/48 份）                                                                                            |
| B2   | `no-await-in-loop`                               | 304      | 123      | 已清（保留型：123 份 / 304 处逐行理由，子批1/2/3）                                                             |
| B3   | `typescript/require-await`                       | 754      | 188      | 已清（754 处 / 188 份，子批1–4）                                                                               |
| B4   | `eslint/prefer-named-capture-group`              | 1094     | 332      | 已清（子批1–12，判决面文件级豁免已整块删除）                                                                   |
| B5   | `typescript/no-unsafe-type-assertion`            | 1496     | 608      | 已清（子批1–35：608/608 份全部摘账 —— 末份 oxlint-jsplugin-rules 随 #3440 落地后收尾；B2–B5 四个批次全部完成） |

合计：**3727 处 / 1213 份文件级豁免**（同一文件命中多条规则时逐规则各记一行）。

## 二、开/不开口径

| 规则                                  | 结论                          | 证据                                                                                                                                                                               |
| ------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typescript/no-unsafe-type-assertion` | 开                            | 1496 处 / 608 份；5 样本（`as Record<string, unknown>`、`as unknown as`、`any → Error` 断言）均为真「未校验断言」，无 fixer，需业务侧加类型守卫                                    |
| `typescript/require-await`            | 开                            | 754 处 / 188 份；5 样本全部为真「async 函数体内无 await」，误报 0/5                                                                                                                |
| `eslint/prefer-named-capture-group`   | 开                            | 1094 处 / 332 份；5 样本全部为真「匿名捕获组」，无 fixer（🚧 未实现）                                                                                                              |
| `no-await-in-loop`                    | 开（预设原 off）              | 303 处 / 122 份；5 样本均为真串行 await（轮询 / 分页），属需业务判断的形态 ⇒ 新代码须带禁用理由                                                                                    |
| `eslint/no-use-before-define`         | 开，但 `{ functions: false }` | 默认口径 890 处 / 305 份，抽样 11 条里 9 条是**函数声明前向引用**（hoisting 合法、非缺陷）；关掉 functions 后 75 处 / 48 份，抽到的都是 `const`/`class` 的 TDZ 真隐患              |
| `typescript/strict-void-return`       | **不开**                      | 981 处 / 240 份，其中 546 处（56%）是「返回值函数传给 void 回调」（TS 允许的合法赋值形态），5 样本里 2 条属此类；规则只有 `allowReturnAny` 一个选项，无法只留另一半 ⇒ 噪声大于收益 |

## 三、逐文件挂账明细（清一份就从判决面删一行，并把状态改「已清」）

### B1 · `eslint/no-use-before-define（functions:false）`

| 文件                                                                                         | 存量处数 | 状态 |
| -------------------------------------------------------------------------------------------- | -------- | ---- |
| `src/app/api/tasks/[id]/stream/route.ts`                                                     | 1        | 已清 |
| `src/components/studio/canvas/NodeFrost.stories.tsx`                                         | 1        | 已清 |
| `src/components/studio/WorkspaceViewStack.tsx`                                               | 1        | 已清 |
| `src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form.ts` | 1        | 已清 |
| `src/components/studio/project-canvas/ImageGenerationPanel.tsx`                              | 1        | 已清 |
| `src/components/studio/workflow-editor/workflow-editor-build-nodes.ts`                       | 5        | 已清 |
| `src/lib/media/mime-ext.ts`                                                                  | 2        | 已清 |
| `src/lib/shell/app-service-exit.ts`                                                          | 1        | 已清 |
| `src/components/workshop/hooks/use-workshop-pipeline.ts`                                     | 1        | 已清 |
| `src/components/studio/workflow-editor/workflow-editor-topbar-config.ts`                     | 1        | 已清 |
| `scripts/ci/ci-toolchain-browser.mjs`                                                        | 1        | 已清 |
| `src/app/api/comfy/state/route.ts`                                                           | 1        | 已清 |
| `scripts/ci/ci-toolchain-browser-reach.mjs`                                                  | 1        | 已清 |
| `scripts/ci/ci-toolchain-browser-fetch.mjs`                                                  | 1        | 已清 |
| `scripts/reformat/reformat-preview-range.mjs`                                                | 1        | 已清 |
| `src/components/workshop/VideoStudio.parts.tsx`                                              | 1        | 已清 |
| `src/components/studio/logs/log-record.ts`                                                   | 2        | 已清 |
| `scripts/dev-launcher.mjs`                                                                   | 7        | 已清 |
| `src/components/studio/workflow-editor/HoverElevation.tsx`                                   | 3        | 已清 |
| `src/lib/comfy/comfy-stats-store.test.ts`                                                    | 1        | 已清 |
| `src/components/studio/hooks/use-css-color-token.ts`                                         | 1        | 已清 |
| `src/components/studio/workflow-library/workflow-library-wire-graph.test.ts`                 | 1        | 已清 |
| `tests/ps1-consistency.test.ts`                                                              | 1        | 已清 |
| `scripts/affected-tests/affected-tests.mjs`                                                  | 2        | 已清 |
| `src/lib/workshop/workflow-run.server.test.ts`                                               | 1        | 已清 |
| `tests/sqlite-pragma-sites.test.ts`                                                          | 1        | 已清 |
| `src/components/ui/dialog.test.tsx`                                                          | 3        | 已清 |
| `src/lib/comfyui/executor-cli-stream.ts`                                                     | 1        | 已清 |
| `src/components/ui/use-item-errors.ts`                                                       | 1        | 已清 |
| `scripts/e2e/e2e-run.mjs`                                                                    | 4        | 已清 |
| `src/lib/workshop/prompt-builder.ts`                                                         | 1        | 已清 |
| `src/components/studio/project-canvas/CanvasNode/CanvasNodePrimitives.tsx`                   | 1        | 已清 |
| `src/lib/workshop/model-mode-contract.ts`                                                    | 1        | 已清 |
| `src/components/code-update/CodeUpdateWatcher.tsx`                                           | 1        | 已清 |
| `src/lib/workshop/generation-client.watch-task.test.ts`                                      | 1        | 已清 |
| `src/lib/time-format.ts`                                                                     | 1        | 已清 |
| `src/components/studio/logs/LogPanelOriginSelect.tsx`                                        | 1        | 已清 |
| `src/lib/next-frame.test.ts`                                                                 | 1        | 已清 |
| `src/components/ui/segment-popover.tsx`                                                      | 1        | 已清 |
| `scripts/storybook-checks/story-surface.mjs`                                                 | 2        | 已清 |
| `src/app/api/custom-nodes/route.test.ts`                                                     | 3        | 已清 |
| `scripts/launcher-core/worktree.mjs`                                                         | 4        | 已清 |
| `scripts/gates/check-format.cjs`                                                             | 2        | 已清 |
| `src/lib/core/repository-user.ts`                                                            | 1        | 已清 |
| `src/lib/comfyui/raw.ts`                                                                     | 1        | 已清 |
| `src/lib/comfyui/lifecycle-exit.ts`                                                          | 1        | 已清 |
| `scripts/ci/ci-build-readout.mjs`                                                            | 1        | 已清 |
| `tests/check-ui-primitives.test.ts`                                                          | 1        | 已清 |

### B2 · `no-await-in-loop`

| 文件                                                                                            | 存量处数 | 状态             |
| ----------------------------------------------------------------------------------------------- | -------- | ---------------- |
| `e2e/console-preset-layout.spec.ts`                                                             | 1        | 保留（逐行理由） |
| `e2e/critical-flows.spec.ts`                                                                    | 7        | 保留（逐行理由） |
| `e2e/overlay-boundary.spec.ts`                                                                  | 3        | 保留（逐行理由） |
| `e2e/overlay-entries-as-views.spec.ts`                                                          | 1        | 保留（逐行理由） |
| `e2e/settings-view.spec.ts`                                                                     | 1        | 保留（逐行理由） |
| `e2e/support/reclaim-ports.mjs`                                                                 | 4        | 保留（逐行理由） |
| `e2e/support/runtime-budget.ts`                                                                 | 4        | 保留（逐行理由） |
| `e2e/theme-token-consumers.spec.ts`                                                             | 15       | 保留（逐行理由） |
| `e2e/view-tabs.spec.ts`                                                                         | 3        | 保留（逐行理由） |
| `scripts/affected-tests/affected-launch-load-retry.mjs`                                         | 1        | 保留（逐行理由） |
| `scripts/platform/agent-film.mjs`                                                               | 2        | 保留（逐行理由） |
| `scripts/ci/ci-github-mirror-push.mjs`                                                          | 1        | 保留（逐行理由） |
| `scripts/ci/ci-github-verdict-read.mjs`                                                         | 9        | 保留（逐行理由） |
| `scripts/ci/ci-token-scopes.mjs`                                                                | 1        | 保留（逐行理由） |
| `scripts/e2e/e2e-run.mjs`                                                                       | 1        | 保留（逐行理由） |
| `scripts/executor-host.mjs`                                                                     | 2        | 保留（逐行理由） |
| `scripts/db/heal-db.cjs`                                                                        | 5        | 保留（逐行理由） |
| `scripts/launcher-core/orchestrator.mjs`                                                        | 4        | 保留（逐行理由） |
| `scripts/launcher-core/port-reap.mjs`                                                           | 8        | 保留（逐行理由） |
| `scripts/launcher-core/ready-wait.mjs`                                                          | 3        | 保留（逐行理由） |
| `scripts/launcher-core/run.mjs`                                                                 | 1        | 保留（逐行理由） |
| `scripts/affected-tests/run-affected-tests.mjs`                                                 | 1        | 保留（逐行理由） |
| `scripts/ship/ship-poll.mjs`                                                                    | 1        | 保留（逐行理由） |
| `scripts/docs/typedoc-run.mjs`                                                                  | 2        | 保留（逐行理由） |
| `src/app/(main)/settings/hooks/use-settings-page-ollama.ts`                                     | 2        | 保留（逐行理由） |
| `src/app/api/custom-nodes/route.test.ts`                                                        | 2        | 保留（逐行理由） |
| `src/app/api/custom-nodes/route.ts`                                                             | 2        | 保留（逐行理由） |
| `src/app/api/health/route.test.ts`                                                              | 2        | 保留（逐行理由） |
| `src/app/api/images/route.test.ts`                                                              | 2        | 保留（逐行理由） |
| `src/app/api/llm/ollama-stop/route.ts`                                                          | 4        | 保留（逐行理由） |
| `src/app/api/logs/current/route.test.ts`                                                        | 3        | 保留（逐行理由） |
| `src/app/api/logs/sessions/route.test.ts`                                                       | 1        | 保留（逐行理由） |
| `src/app/api/materials/route.test.ts`                                                           | 2        | 保留（逐行理由） |
| `src/app/api/materials/route.ts`                                                                | 1        | 保留（逐行理由） |
| `src/components/studio/hooks/use-comfy-stats.test.ts`                                           | 2        | 保留（逐行理由） |
| `src/components/studio/hooks/use-model-folder-config.test.ts`                                   | 1        | 保留（逐行理由） |
| `src/components/studio/hooks/use-model-library.test.ts`                                         | 1        | 保留（逐行理由） |
| `src/components/studio/lazy-view-prefetch.test.ts`                                              | 1        | 保留（逐行理由） |
| `src/components/studio/logs/LogPanel.test.tsx`                                                  | 1        | 保留（逐行理由） |
| `src/components/studio/logs/LogProvider.tsx`                                                    | 1        | 保留（逐行理由） |
| `src/components/studio/project-canvas/hooks/use-material-library.ts`                            | 1        | 保留（逐行理由） |
| `src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.ts` | 2        | 保留（逐行理由） |
| `src/components/ui/hint.test.tsx`                                                               | 1        | 保留（逐行理由） |
| `src/components/workshop/hooks/use-workshop-agent.ts`                                           | 3        | 保留（逐行理由） |
| `src/components/workshop/ShotStudio.tsx`                                                        | 1        | 保留（逐行理由） |
| `src/components/workshop/use-storyboard-planner.ts`                                             | 2        | 保留（逐行理由） |
| `src/components/workshop/VideoStudio.tsx`                                                       | 2        | 保留（逐行理由） |
| `src/config/custom-nodes.test.ts`                                                               | 1        | 保留（逐行理由） |
| `src/lib/agent/client.test.ts`                                                                  | 1        | 保留（逐行理由） |
| `src/lib/async-pool.ts`                                                                         | 1        | 保留（逐行理由） |
| `src/lib/comfy/comfy-queue-store.test.ts`                                                       | 1        | 保留（逐行理由） |
| `src/lib/comfy/comfy-readiness-client.ts`                                                       | 2        | 保留（逐行理由） |
| `src/lib/comfy/comfy-state-client.test.ts`                                                      | 3        | 保留（逐行理由） |
| `src/lib/comfy/comfy-stats-store.test.ts`                                                       | 2        | 保留（逐行理由） |
| `src/lib/comfyui/client.ts`                                                                     | 1        | 保留（逐行理由） |
| `src/lib/comfyui/cpu-limit-apply.test.ts`                                                       | 1        | 保留（逐行理由） |
| `src/lib/comfyui/cpu-limit-apply.ts`                                                            | 1        | 保留（逐行理由） |
| `src/lib/comfyui/desktop-storage-paths.server.ts`                                               | 2        | 保留（逐行理由） |
| `src/lib/comfyui/executor-finalize.ts`                                                          | 9        | 保留（逐行理由） |
| `src/lib/comfyui/executor-history.ts`                                                           | 2        | 保留（逐行理由） |
| `src/lib/comfyui/executor-ws.test.ts`                                                           | 1        | 保留（逐行理由） |
| `src/lib/comfyui/firstframe.ts`                                                                 | 2        | 保留（逐行理由） |
| `src/lib/comfyui/lifecycle-launch.ts`                                                           | 2        | 保留（逐行理由） |
| `src/lib/comfyui/lifecycle-wait.ts`                                                             | 3        | 保留（逐行理由） |
| `src/lib/comfyui/lifecycle.test.ts`                                                             | 3        | 保留（逐行理由） |
| `src/lib/comfyui/lifecycle.ts`                                                                  | 2        | 保留（逐行理由） |
| `src/lib/comfyui/local-workflows.ts`                                                            | 3        | 保留（逐行理由） |
| `src/lib/comfyui/reaper.ts`                                                                     | 11       | 保留（逐行理由） |
| `src/lib/comfyui/status.ts`                                                                     | 1        | 保留（逐行理由） |
| `src/lib/comfyui/workflow-detail-io.ts`                                                         | 3        | 保留（逐行理由） |
| `src/lib/comfyui/workflow-detail-raw-inputs.ts`                                                 | 5        | 保留（逐行理由） |
| `src/lib/comfyui/workflow-detail.ts`                                                            | 1        | 保留（逐行理由） |
| `src/lib/console/console-client.ts`                                                             | 1        | 保留（逐行理由） |
| `src/lib/core/repository-model.ts`                                                              | 1        | 保留（逐行理由） |
| `src/lib/core/repository-task-impl.test.ts`                                                     | 2        | 保留（逐行理由） |
| `src/lib/core/repository.test.ts`                                                               | 3        | 保留（逐行理由） |
| `src/lib/drizzle-studio/lifecycle.ts`                                                           | 2        | 保留（逐行理由） |
| `src/lib/llm/browser.ts`                                                                        | 1        | 保留（逐行理由） |
| `src/lib/llm/clients.test.ts`                                                                   | 1        | 保留（逐行理由） |
| `src/lib/llm/server.test.ts`                                                                    | 1        | 保留（逐行理由） |
| `src/lib/llm/server.ts`                                                                         | 1        | 保留（逐行理由） |
| `src/lib/llm/video-task-util.test.ts`                                                           | 1        | 保留（逐行理由） |
| `src/lib/llm/video-task-util.ts`                                                                | 3        | 保留（逐行理由） |
| `src/lib/log/capture-streams.server.ts`                                                         | 1        | 保留（逐行理由） |
| `src/lib/log/log-file-client.test.ts`                                                           | 1        | 保留（逐行理由） |
| `src/lib/log/log-run-packs.server.ts`                                                           | 2        | 保留（逐行理由） |
| `src/lib/media/materials.ts`                                                                    | 3        | 保留（逐行理由） |
| `src/lib/project-canvas/canvas-api.ts`                                                          | 2        | 保留（逐行理由） |
| `src/lib/shell/open-in-browser.test.ts`                                                         | 1        | 保留（逐行理由） |
| `src/lib/sqlite-busy-retry.ts`                                                                  | 2        | 保留（逐行理由） |
| `src/lib/sqlite-pragmas.ts`                                                                     | 1        | 保留（逐行理由） |
| `src/lib/workshop/generation-client.ts`                                                         | 1        | 保留（逐行理由） |
| `src/lib/workshop/generation-log.server.ts`                                                     | 1        | 保留（逐行理由） |
| `src/lib/workshop/media-source.server.test.ts`                                                  | 1        | 保留（逐行理由） |
| `src/lib/workshop/mode-contract.server.ts`                                                      | 1        | 保留（逐行理由） |
| `src/server/agent/review.ts`                                                                    | 2        | 保留（逐行理由） |
| `src/server/agent/run-engine.ts`                                                                | 18       | 保留（逐行理由） |
| `src/server/api/routers/llm.test.ts`                                                            | 1        | 保留（逐行理由） |
| `src/server/api/routers/series-generation.ts`                                                   | 4        | 保留（逐行理由） |
| `src/server/api/routers/series.ts`                                                              | 4        | 保留（逐行理由） |
| `src/server/api/routers/setting-backup.test.ts`                                                 | 1        | 保留（逐行理由） |
| `src/server/api/routers/skill.test.ts`                                                          | 1        | 保留（逐行理由） |
| `src/server/api/routers/task.test.ts`                                                           | 1        | 保留（逐行理由） |
| `src/server/api/routers/task.ts`                                                                | 1        | 保留（逐行理由） |
| `src/server/api/routers/workflow-list.ts`                                                       | 1        | 保留（逐行理由） |
| `src/server/film/compose-film.ts`                                                               | 5        | 保留（逐行理由） |
| `src/server/film/orchestrator.ts`                                                               | 18       | 保留（逐行理由） |
| `src/server/lib/request-body.test.ts`                                                           | 1        | 保留（逐行理由） |
| `src/server/workshop/comfyui.ts`                                                                | 5        | 保留（逐行理由） |
| `src/server/workshop/final-compose.ts`                                                          | 1        | 保留（逐行理由） |
| `tests/a11y-axe-stories.test.ts`                                                                | 1        | 保留（逐行理由） |
| `tests/ci-github-verdict-read.test.ts`                                                          | 1        | 保留（逐行理由） |
| `tests/comfy-state-envelope-contract.test.ts`                                                   | 3        | 保留（逐行理由） |
| `tests/db-migrate-noninteractive.test.ts`                                                       | 1        | 保留（逐行理由） |
| `tests/dev-launcher-runtime-heal.test.ts`                                                       | 2        | 保留（逐行理由） |
| `tests/e2e-run.test.ts`                                                                         | 1        | 保留（逐行理由） |
| `tests/esm-cross-host-imports.test.ts`                                                          | 1        | 保留（逐行理由） |
| `tests/helpers/repo-drizzle-lock.ts`                                                            | 1        | 保留（逐行理由） |
| `tests/hook-affected-launch.test.ts`                                                            | 2        | 保留（逐行理由） |
| `tests/ship.test.ts`                                                                            | 2        | 保留（逐行理由） |
| `tests/sqlite-pragma-sites.test.ts`                                                             | 4        | 保留（逐行理由） |
| `tests/test-db-schema-drift.test.ts`                                                            | 1        | 保留（逐行理由） |

### B3 · `typescript/require-await`

| 文件                                                                                                 | 存量处数 | 状态 |
| ---------------------------------------------------------------------------------------------------- | -------- | ---- |
| `e2e/overlay-boundary.spec.ts`                                                                       | 1        | 已清 |
| `scripts/gates/check-format.cjs`                                                                     | 1        | 已清 |
| `scripts/e2e/e2e-run.mjs`                                                                            | 2        | 已清 |
| `scripts/launcher-core/port-reap.mjs`                                                                | 1        | 已清 |
| `scripts/launcher-core/procs.mjs`                                                                    | 2        | 已清 |
| `scripts/launcher-core/run.mjs`                                                                      | 1        | 已清 |
| `scripts/docs/qoder-ignore.mjs`                                                                      | 1        | 已清 |
| `scripts/tw4/tw4-canonical-report.mjs`                                                               | 1        | 已清 |
| `scripts/tw4/tw4-spacing-canonical.mjs`                                                              | 1        | 已清 |
| `src/app/(main)/settings/components/BackupSection.test.tsx`                                          | 4        | 已清 |
| `src/app/(main)/settings/components/ComfyuiSection.test.tsx`                                         | 1        | 已清 |
| `src/app/(main)/settings/hooks/use-remote-model-dialogs.test.ts`                                     | 7        | 已清 |
| `src/app/(main)/settings/hooks/use-settings-page.test.ts`                                            | 3        | 已清 |
| `src/app/api/comfy/ensure/route.test.ts`                                                             | 1        | 已清 |
| `src/app/api/comfy/liveness/route.ts`                                                                | 1        | 已清 |
| `src/app/api/comfy/queue/events/route.ts`                                                            | 1        | 已清 |
| `src/app/api/custom-nodes/manifest/route.test.ts`                                                    | 1        | 已清 |
| `src/app/api/custom-nodes/route.ts`                                                                  | 1        | 已清 |
| `src/app/api/dev/build-id/route.ts`                                                                  | 1        | 已清 |
| `src/app/api/dev/last-exit/route.ts`                                                                 | 1        | 已清 |
| `src/app/api/dev/server-id/route.ts`                                                                 | 1        | 已清 |
| `src/app/api/film/bgm/route.test.ts`                                                                 | 2        | 已清 |
| `src/app/api/generated/[...path]/route.test.ts`                                                      | 21       | 已清 |
| `src/app/api/health/route.test.ts`                                                                   | 1        | 已清 |
| `src/app/api/helper/install/route.ts`                                                                | 1        | 已清 |
| `src/app/api/helper/status/route.ts`                                                                 | 1        | 已清 |
| `src/app/api/images/route.test.ts`                                                                   | 1        | 已清 |
| `src/app/api/logs/diagnostics/route.test.ts`                                                         | 1        | 已清 |
| `src/app/api/logs/export/route.test.ts`                                                              | 1        | 已清 |
| `src/app/api/materials/route.test.ts`                                                                | 7        | 已清 |
| `src/app/api/production/route.test.ts`                                                               | 2        | 已清 |
| `src/app/api/schema/push/route.ts`                                                                   | 1        | 已清 |
| `src/app/api/schema/route.ts`                                                                        | 1        | 已清 |
| `src/app/api/update-check/route.ts`                                                                  | 1        | 已清 |
| `src/components/agent-run/RunControlBar.test.tsx`                                                    | 5        | 已清 |
| `src/components/message-center/hooks/use-app-service-message-log.test.ts`                            | 4        | 已清 |
| `src/components/studio/canvas/use-custom-nodes-registry.test.ts`                                     | 2        | 已清 |
| `src/components/studio/comfyui/ComfyuiControlView.test.tsx`                                          | 6        | 已清 |
| `src/components/studio/comfyui/hooks/use-comfyui-control.test.ts`                                    | 7        | 已清 |
| `src/components/studio/history/hooks/use-history-detail-actions.ts`                                  | 1        | 已清 |
| `src/components/studio/history/hooks/use-image-redraw.test.ts`                                       | 4        | 已清 |
| `src/components/studio/hooks/use-dev-server-liveness.test.ts`                                        | 7        | 已清 |
| `src/components/studio/hooks/use-film-studio.test.ts`                                                | 3        | 已清 |
| `src/components/studio/library/hooks/use-resource-library.test.ts`                                   | 2        | 已清 |
| `src/components/studio/library/ResourceLibrary.test.tsx`                                             | 2        | 已清 |
| `src/components/studio/logs/LogPanel.test.tsx`                                                       | 5        | 已清 |
| `src/components/studio/logs/RuntimeLogBox.test.tsx`                                                  | 1        | 已清 |
| `src/components/studio/project-canvas/hooks/use-cancel-task.test.ts`                                 | 1        | 已清 |
| `src/components/studio/project-canvas/hooks/use-open-server-project.test.ts`                         | 1        | 已清 |
| `src/components/studio/project-canvas/MaterialLibraryPanel.test.tsx`                                 | 1        | 已清 |
| `src/components/studio/ProjectOutputs.test.tsx`                                                      | 1        | 已清 |
| `src/components/studio/queue/hooks/use-queue-monitor.ts`                                             | 2        | 已清 |
| `src/components/studio/ShellTabs.test.tsx`                                                           | 2        | 已清 |
| `src/components/studio/VideoQueueModal.test.tsx`                                                     | 1        | 已清 |
| `src/components/studio/WindowTitleBar.test.tsx`                                                      | 1        | 已清 |
| `src/components/studio/workflow-editor/FitOnOpen.test.tsx`                                           | 4        | 已清 |
| `src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts`                          | 1        | 已清 |
| `src/components/studio/workflow-editor/WorkflowEditorTopbar.test.tsx`                                | 1        | 已清 |
| `src/components/studio/workflow-form/DynamicWorkflowForm/DynamicWorkflowForm.image-upload.test.tsx`  | 1        | 已清 |
| `src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form.test.ts`    | 1        | 已清 |
| `src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.test.ts` | 5        | 已清 |
| `src/components/studio/workflow-library/CustomNodesSettings/NodesTab.test.tsx`                       | 3        | 已清 |
| `src/components/studio/workflow-library/hooks/use-workflow-library.test.ts`                          | 3        | 已清 |
| `src/components/studio/workflow-library/sections/EncapsulationTestForm.test.tsx`                     | 1        | 已清 |
| `src/components/studio/workflow-library/WorkflowLibraryLayout.test.tsx`                              | 4        | 已清 |
| `src/components/studio/WorkflowImportPanel.test.tsx`                                                 | 1        | 已清 |
| `src/components/studio/WorkflowIOPreviewPanel.test.tsx`                                              | 3        | 已清 |
| `src/components/studio/works/hooks/use-works-gallery.ts`                                             | 1        | 已清 |
| `src/components/studio/WorksGallery.test.tsx`                                                        | 1        | 已清 |
| `src/components/ui/select.test.tsx`                                                                  | 1        | 已清 |
| `src/components/ui/use-busy-action.test.ts`                                                          | 2        | 已清 |
| `src/components/ui/use-external-action.test.ts`                                                      | 6        | 已清 |
| `src/components/ui/use-flash-state.test.ts`                                                          | 1        | 已清 |
| `src/components/ui/use-item-action.test.ts`                                                          | 1        | 已清 |
| `src/components/ui/use-overlay-boundary.test.tsx`                                                    | 1        | 已清 |
| `src/components/workshop/CharacterDesigner.extract.test.tsx`                                         | 1        | 已清 |
| `src/components/workshop/hooks/use-character-portrait.test.ts`                                       | 4        | 已清 |
| `src/components/workshop/hooks/use-character-review.test.ts`                                         | 1        | 已清 |
| `src/components/workshop/hooks/use-workshop-pipeline-recovery.test.ts`                               | 6        | 已清 |
| `src/components/workshop/hooks/UseWorkshopPipelinePersistence.test.tsx`                              | 1        | 已清 |
| `src/components/workshop/ShotStudio.test.tsx`                                                        | 1        | 已清 |
| `src/components/workshop/VideoStudio.test.tsx`                                                       | 1        | 已清 |
| `src/config/custom-nodes.test.ts`                                                                    | 5        | 已清 |
| `src/lib/agent/executor.test.ts`                                                                     | 1        | 已清 |
| `src/lib/agent/executor.ts`                                                                          | 4        | 已清 |
| `src/lib/app-settings/app-settings.server.ts`                                                        | 1        | 已清 |
| `src/lib/async-action.test.ts`                                                                       | 13       | 已清 |
| `src/lib/async-pool.test.ts`                                                                         | 4        | 已清 |
| `src/lib/comfy/comfy-embed.test.ts`                                                                  | 5        | 已清 |
| `src/lib/comfy/comfy-queue-store.test.ts`                                                            | 2        | 已清 |
| `src/lib/comfy/comfy-readiness-client.test.ts`                                                       | 1        | 已清 |
| `src/lib/comfy/comfy-state-client.test.ts`                                                           | 2        | 已清 |
| `src/lib/comfy/comfy-stats-store.test.ts`                                                            | 1        | 已清 |
| `src/lib/comfyui/client.test.ts`                                                                     | 2        | 已清 |
| `src/lib/comfyui/desktop-instance.test.ts`                                                           | 2        | 已清 |
| `src/lib/comfyui/desktop-storage-paths.server.test.ts`                                               | 12       | 已清 |
| `src/lib/comfyui/enqueue.test.ts`                                                                    | 10       | 已清 |
| `src/lib/comfyui/executor-cli.test.ts`                                                               | 1        | 已清 |
| `src/lib/comfyui/executor-dispatch.test.ts`                                                          | 27       | 已清 |
| `src/lib/comfyui/executor-finalize.test.ts`                                                          | 2        | 已清 |
| `src/lib/comfyui/executor-write-retry.test.ts`                                                       | 6        | 已清 |
| `src/lib/comfyui/executor-ws.test.ts`                                                                | 17       | 已清 |
| `src/lib/comfyui/firstframe.test.ts`                                                                 | 4        | 已清 |
| `src/lib/comfyui/import-source.ts`                                                                   | 1        | 已清 |
| `src/lib/comfyui/instance-port.test.ts`                                                              | 2        | 已清 |
| `src/lib/comfyui/lifecycle-launch.ts`                                                                | 1        | 已清 |
| `src/lib/comfyui/lifecycle-wait.test.ts`                                                             | 1        | 已清 |
| `src/lib/comfyui/lifecycle.test.ts`                                                                  | 3        | 已清 |
| `src/lib/comfyui/probe.test.ts`                                                                      | 2        | 已清 |
| `src/lib/comfyui/queue-status.server.test.ts`                                                        | 6        | 已清 |
| `src/lib/comfyui/reaper-decisions.test.ts`                                                           | 7        | 已清 |
| `src/lib/comfyui/reaper.test.ts`                                                                     | 4        | 已清 |
| `src/lib/comfyui/runner-state.test.ts`                                                               | 10       | 已清 |
| `src/lib/comfyui/status.test.ts`                                                                     | 6        | 已清 |
| `src/lib/comfyui/workflow-detail-io.test.ts`                                                         | 14       | 已清 |
| `src/lib/comfyui/workflow-detail-raw.test.ts`                                                        | 2        | 已清 |
| `src/lib/console/console-client.test.ts`                                                             | 7        | 已清 |
| `src/lib/core/repository.test.ts`                                                                    | 1        | 已清 |
| `src/lib/drizzle-studio/lifecycle.test.ts`                                                           | 3        | 已清 |
| `src/lib/drizzle-studio/lifecycle.ts`                                                                | 1        | 已清 |
| `src/lib/film/bgm-client.test.ts`                                                                    | 2        | 已清 |
| `src/lib/llm/browser.test.ts`                                                                        | 27       | 已清 |
| `src/lib/llm/clients.test.ts`                                                                        | 9        | 已清 |
| `src/lib/llm/ollama-client.test.ts`                                                                  | 2        | 已清 |
| `src/lib/llm/server.test.ts`                                                                         | 9        | 已清 |
| `src/lib/llm/usage-test.server.test.ts`                                                              | 6        | 已清 |
| `src/lib/llm/video-task-util.test.ts`                                                                | 10       | 已清 |
| `src/lib/log/log-file-client.test.ts`                                                                | 3        | 已清 |
| `src/lib/media/materials-client.test.ts`                                                             | 12       | 已清 |
| `src/lib/media/materials.test.ts`                                                                    | 1        | 已清 |
| `src/lib/production/production-client.test.ts`                                                       | 2        | 已清 |
| `src/lib/production/shot-writeback.test.ts`                                                          | 2        | 已清 |
| `src/lib/project-canvas/canvas-api.test.ts`                                                          | 1        | 已清 |
| `src/lib/shell/app-update-client.test.ts`                                                            | 1        | 已清 |
| `src/lib/sqlite-busy-retry.test.ts`                                                                  | 7        | 已清 |
| `src/lib/workshop/api-channel-client.test.ts`                                                        | 7        | 已清 |
| `src/lib/workshop/api-channel-core.test.ts`                                                          | 20       | 已清 |
| `src/lib/workshop/generation-client.test.ts`                                                         | 1        | 已清 |
| `src/lib/workshop/media-source.server.test.ts`                                                       | 1        | 已清 |
| `src/lib/workshop/workflow-run.server.test.ts`                                                       | 1        | 已清 |
| `src/server/agent/review.test.ts`                                                                    | 6        | 已清 |
| `src/server/agent/run-engine.test.ts`                                                                | 11       | 已清 |
| `src/server/api/routers/film.test.ts`                                                                | 6        | 已清 |
| `src/server/api/routers/llm.test.ts`                                                                 | 4        | 已清 |
| `src/server/api/routers/model.test.ts`                                                               | 5        | 已清 |
| `src/server/api/routers/project.test.ts`                                                             | 1        | 已清 |
| `src/server/api/routers/run.test.ts`                                                                 | 8        | 已清 |
| `src/server/api/routers/series.test.ts`                                                              | 1        | 已清 |
| `src/server/api/routers/setting-backup.test.ts`                                                      | 1        | 已清 |
| `src/server/api/routers/setting.test.ts`                                                             | 14       | 已清 |
| `src/server/api/routers/setting.ts`                                                                  | 3        | 已清 |
| `src/server/api/routers/skill.test.ts`                                                               | 1        | 已清 |
| `src/server/api/routers/task.test.ts`                                                                | 3        | 已清 |
| `src/server/api/routers/workflow-model.test.ts`                                                      | 1        | 已清 |
| `src/server/api/routers/workflow.test.ts`                                                            | 2        | 已清 |
| `src/server/api/trpc.test.ts`                                                                        | 1        | 已清 |
| `src/server/film/orchestrator.test.ts`                                                               | 26       | 已清 |
| `src/server/mcp/workshop-mcp.test.ts`                                                                | 18       | 已清 |
| `src/server/workshop/comfyui.test.ts`                                                                | 3        | 已清 |
| `src/server/workshop/orchestrator.test.ts`                                                           | 17       | 已清 |
| `tests/affected-launch-noise-reporter.test.ts`                                                       | 1        | 已清 |
| `tests/affected-launch-separation.test.ts`                                                           | 1        | 已清 |
| `tests/agent-film.test.ts`                                                                           | 1        | 已清 |
| `tests/ci-cp936-exit.test.ts`                                                                        | 2        | 已清 |
| `tests/ci-github-mirror-push.test.ts`                                                                | 6        | 已清 |
| `tests/ci-github-verdict-read.test.ts`                                                               | 2        | 已清 |
| `tests/ci-image-plan.test.ts`                                                                        | 3        | 已清 |
| `tests/ci-token-scopes.test.ts`                                                                      | 4        | 已清 |
| `tests/ci-toolchain-selfcheck.test.ts`                                                               | 3        | 已清 |
| `tests/cross-platform-launcher.test.ts`                                                              | 10       | 已清 |
| `tests/db-backup.test.ts`                                                                            | 1        | 已清 |
| `tests/dev-launcher-runtime-heal.test.ts`                                                            | 14       | 已清 |
| `tests/docs-candidate-hygiene.test.ts`                                                               | 1        | 已清 |
| `tests/e2e-fake-comfyui-endpoint.test.ts`                                                            | 1        | 已清 |
| `tests/e2e-reclaim-own-fake-port.test.ts`                                                            | 33       | 已清 |
| `tests/e2e-run.test.ts`                                                                              | 7        | 已清 |
| `tests/executor-host.test.ts`                                                                        | 1        | 已清 |
| `tests/helpers/wire-mock-boundary.ts`                                                                | 1        | 已清 |
| `tests/hook-affected-launch.test.ts`                                                                 | 2        | 已清 |
| `tests/integration/render-with-providers.integration.test.tsx`                                       | 1        | 已清 |
| `tests/linux-env-bootstrap.test.ts`                                                                  | 2        | 已清 |
| `tests/quality-gate-ps-precheck.test.ts`                                                             | 1        | 已清 |
| `tests/ship.test.ts`                                                                                 | 8        | 已清 |
| `tests/sqlite-pragma-sites.test.ts`                                                                  | 1        | 已清 |
| `tests/task-detail-images-wire-contract.test.ts`                                                     | 1        | 已清 |
| `tests/task-list-wire-contract.test.ts`                                                              | 2        | 已清 |
| `tests/trpc-surface-executors.test.ts`                                                               | 1        | 已清 |
| `tests/typedoc-run.test.ts`                                                                          | 3        | 已清 |

### B4 · `eslint/prefer-named-capture-group`

| 文件                                                                                   | 存量处数 | 状态 |
| -------------------------------------------------------------------------------------- | -------- | ---- |
| `.storybook/preview.tsx`                                                               | 1        | 已清 |
| `e2e/critical-flows.spec.ts`                                                           | 9        | 已清 |
| `e2e/queue-monitor.spec.ts`                                                            | 2        | 已清 |
| `e2e/support/fake-comfyui-server.mjs`                                                  | 1        | 已清 |
| `e2e/support/preflight-browser.mjs`                                                    | 1        | 已清 |
| `e2e/theme-token-consumers.spec.ts`                                                    | 9        | 已清 |
| `scripts/affected-tests/affected-launch-noise-reporter.mjs`                            | 1        | 已清 |
| `scripts/affected-tests/affected-tests.mjs`                                            | 6        | 已清 |
| `scripts/base-check/hook-steps.mjs`                                                    | 6        | 已清 |
| `scripts/gates/check-allow-builds.cjs`                                                 | 1        | 已清 |
| `scripts/gates/check-app-version.cjs`                                                  | 3        | 已清 |
| `scripts/gates/check-barrel-heavy-deps.cjs`                                            | 5        | 已清 |
| `scripts/gates/check-changelog-fragments.cjs`                                          | 1        | 已清 |
| `scripts/gates/check-changelog-versions.cjs`                                           | 5        | 已清 |
| `scripts/gates/check-ci-yaml-parse.mjs`                                                | 1        | 已清 |
| `scripts/gates/check-circular-deps.cjs`                                                | 5        | 已清 |
| `scripts/gates/check-click-keyboard.cjs`                                               | 3        | 已清 |
| `scripts/gates/check-code-duplication.cjs`                                             | 1        | 已清 |
| `scripts/gates/check-comfyui-port-contract.cjs`                                        | 2        | 已清 |
| `scripts/gates/check-comment-language.cjs`                                             | 9        | 已清 |
| `scripts/gates/check-commit-claims.mjs`                                                | 8        | 已清 |
| `scripts/gates/check-cp936-glyphs.cjs`                                                 | 2        | 已清 |
| `scripts/gates/check-dead-exports.cjs`                                                 | 8        | 已清 |
| `scripts/gates/check-declaration-readers.cjs`                                          | 2        | 已清 |
| `scripts/gates/check-doc-gate-refs.cjs`                                                | 2        | 已清 |
| `scripts/gates/check-doc-references.cjs`                                               | 8        | 已清 |
| `scripts/gates/check-docs-api.cjs`                                                     | 2        | 已清 |
| `scripts/gates/check-eslint-exemptions.cjs`                                            | 2        | 已清 |
| `scripts/gates/check-file-structure.cjs`                                               | 10       | 已清 |
| `scripts/gates/check-format.cjs`                                                       | 1        | 已清 |
| `scripts/gates/check-function-length.cjs`                                              | 3        | 已清 |
| `scripts/gates/check-gate-executors.cjs`                                               | 2        | 已清 |
| `scripts/gates/check-gate-flag-claims.cjs`                                             | 11       | 已清 |
| `scripts/gates/check-import-alias.cjs`                                                 | 6        | 已清 |
| `scripts/gates/check-infra-file-size.cjs`                                              | 1        | 已清 |
| `scripts/gates/check-mirror-attendance.mjs`                                            | 5        | 已清 |
| `scripts/gates/check-non-null-assertions.cjs`                                          | 1        | 已清 |
| `scripts/gates/check-on-demand-duties.cjs`                                             | 2        | 已清 |
| `scripts/gates/check-overlay-z.cjs`                                                    | 1        | 已清 |
| `scripts/gates/check-ps1-consistency.mjs`                                              | 10       | 已清 |
| `scripts/gates/check-react-updater-purity.cjs`                                         | 2        | 已清 |
| `scripts/gates/check-reformat-only.cjs`                                                | 1        | 已清 |
| `scripts/gates/check-rust-function-length.cjs`                                         | 1        | 已清 |
| `scripts/gates/check-scripts-typecheck.cjs`                                            | 4        | 已清 |
| `scripts/gates/check-standalone-contents.cjs`                                          | 12       | 已清 |
| `scripts/gates/check-test-concurrency.cjs`                                             | 1        | 已清 |
| `scripts/gates/check-test-environment.cjs`                                             | 1        | 已清 |
| `scripts/gates/check-test-it-each.cjs`                                                 | 1        | 已清 |
| `scripts/gates/check-test-sleep.cjs`                                                   | 1        | 已清 |
| `scripts/gates/check-test-waitfor.cjs`                                                 | 2        | 已清 |
| `scripts/gates/check-theme-colors.cjs`                                                 | 6        | 已清 |
| `scripts/gates/check-title-bar-clearance.cjs`                                          | 1        | 已清 |
| `scripts/gates/check-tracked-secrets.cjs`                                              | 1        | 已清 |
| `scripts/gates/check-tsc-artifact-hint.cjs`                                            | 8        | 已清 |
| `scripts/gates/check-tsc-diagnostic-executors.cjs`                                     | 3        | 已清 |
| `scripts/gates/check-type-assertion-executor.cjs`                                      | 1        | 已清 |
| `scripts/gates/check-ui-customizations.cjs`                                            | 2        | 已清 |
| `scripts/gates/check-ui-logic-separation.cjs`                                          | 5        | 已清 |
| `scripts/gates/check-ui-primitives.cjs`                                                | 1        | 已清 |
| `scripts/gates/check-void-floats.cjs`                                                  | 1        | 已清 |
| `scripts/ci/ci-actionlint.mjs`                                                         | 1        | 已清 |
| `scripts/ci/ci-autofix-duties.mjs`                                                     | 2        | 已清 |
| `scripts/ci/ci-build-classify.mjs`                                                     | 5        | 已清 |
| `scripts/ci/ci-console-encoding.mjs`                                                   | 3        | 已清 |
| `scripts/ci/ci-cp936-exit.mjs`                                                         | 1        | 已清 |
| `scripts/ci/ci-daily-bundle-escalation.mjs`                                            | 3        | 已清 |
| `scripts/ci/ci-env-probe.mjs`                                                          | 6        | 已清 |
| `scripts/ci/ci-gate-names.mjs`                                                         | 1        | 已清 |
| `scripts/ci/ci-github-verdict-chain.mjs`                                               | 2        | 已清 |
| `scripts/ci/ci-github-verdict-read.mjs`                                                | 1        | 已清 |
| `scripts/ci/ci-image-identity.mjs`                                                     | 2        | 已清 |
| `scripts/ci/ci-image-plan.mjs`                                                         | 9        | 已清 |
| `scripts/ci/ci-incremental-gates.mjs`                                                  | 3        | 已清 |
| `scripts/ci/ci-log.mjs`                                                                | 1        | 已清 |
| `scripts/ci/ci-mirror-failure-report.mjs`                                              | 3        | 已清 |
| `scripts/ci/ci-mirror-lfs-push.mjs`                                                    | 1        | 已清 |
| `scripts/ci/ci-pr-failure-issue.mjs`                                                   | 1        | 已清 |
| `scripts/ci/ci-run-tool.mjs`                                                           | 1        | 已清 |
| `scripts/ci/ci-token-scopes.mjs`                                                       | 3        | 已清 |
| `scripts/ci/ci-toolchain-browser-fetch.mjs`                                            | 1        | 已清 |
| `scripts/ci/ci-toolchain-browser-reach.mjs`                                            | 2        | 已清 |
| `scripts/ci/ci-toolchain-browser.mjs`                                                  | 6        | 已清 |
| `scripts/ci/ci-toolchain-pnpm.mjs`                                                     | 1        | 已清 |
| `scripts/ci/ci-toolchain-python.mjs`                                                   | 2        | 已清 |
| `scripts/ci/ci-toolchain-selfcheck.mjs`                                                | 4        | 已清 |
| `scripts/ci-workspace-probe.mjs`                                                       | 1        | 已清 |
| `scripts/db/db-backup-core.mjs`                                                        | 8        | 已清 |
| `scripts/db/db-push-core.mjs`                                                          | 9        | 已清 |
| `scripts/dev-drive/dev-drive-probe.mjs`                                                | 3        | 已清 |
| `scripts/docs/doc-facts.cjs`                                                           | 12       | 已清 |
| `scripts/docs/doc-toc.mjs`                                                             | 3        | 已清 |
| `scripts/docs/docs-api-input-closure.mjs`                                              | 3        | 已清 |
| `scripts/devtools/env-preflight.mjs`                                                   | 2        | 已清 |
| `scripts/gates/eslint-gate-canary.mjs`                                                 | 2        | 已清 |
| `scripts/gates/file-structure-rules.cjs`                                               | 1        | 已清 |
| `scripts/freshness/freshness-ledger.mjs`                                               | 1        | 已清 |
| `scripts/affected-tests/full-suite-run.mjs`                                            | 5        | 已清 |
| `scripts/gates/gate-chain-scripts.cjs`                                                 | 4        | 已清 |
| `scripts/gates/gate-tier-summary.cjs`                                                  | 2        | 已清 |
| `scripts/gates/gates-which.mjs`                                                        | 1        | 已清 |
| `scripts/db/heal-db.cjs`                                                               | 5        | 已清 |
| `scripts/launcher-core/corepack.mjs`                                                   | 2        | 已清 |
| `scripts/launcher-core/node-runner.mjs`                                                | 4        | 已清 |
| `scripts/launcher-core/port-reap.mjs`                                                  | 2        | 已清 |
| `scripts/launcher-core/procs.mjs`                                                      | 1        | 已清 |
| `scripts/gates/lib-node-only-scan.mjs`                                                 | 8        | 已清 |
| `scripts/lockfile/lock-diff.mjs`                                                       | 8        | 已清 |
| `scripts/lockfile/render-lock-diff.mjs`                                                | 1        | 已清 |
| `scripts/docs/merge-changelog-fragments.mjs`                                           | 4        | 已清 |
| `scripts/base-check/merged-side-loss-git.mjs`                                          | 2        | 已清 |
| `scripts/launcher-core/node-engines.mjs`                                               | 6        | 已清 |
| `scripts/lib/package-bin-entry.mjs`                                                    | 2        | 已清 |
| `scripts/gates/precommit-timing.mjs`                                                   | 4        | 已清 |
| `scripts/gates/premerge-check.mjs`                                                     | 1        | 已清 |
| `scripts/gates/premerge-proof.mjs`                                                     | 1        | 已清 |
| `scripts/reformat/reformat-per-commit.mjs`                                             | 1        | 已清 |
| `scripts/reformat/reformat-scan-core.mjs`                                              | 6        | 已清 |
| `scripts/devtools/repair-imports.cjs`                                                  | 7        | 已清 |
| `scripts/affected-tests/run-tests.mjs`                                                 | 2        | 已清 |
| `scripts/devtools/setup-comfy-cli-venv.mjs`                                            | 5        | 已清 |
| `scripts/gates/shell-gate-cargo.mjs`                                                   | 5        | 已清 |
| `scripts/ship/ship-branches.mjs`                                                       | 1        | 已清 |
| `scripts/ship/ship-close.mjs`                                                          | 2        | 已清 |
| `scripts/ship/ship-core.mjs`                                                           | 2        | 已清 |
| `scripts/ship/ship-exec.mjs`                                                           | 1        | 已清 |
| `scripts/ship/ship-ticket.mjs`                                                         | 2        | 已清 |
| `scripts/sidecar-name.mjs`                                                             | 1        | 已清 |
| `scripts/devtools/smoke-executor-host-standalone.mjs`                                  | 1        | 已清 |
| `scripts/gates/spawn-shell-scan.mjs`                                                   | 1        | 已清 |
| `scripts/build/standalone-link-repair.mjs`                                             | 2        | 已清 |
| `scripts/standalone-private-inputs.mjs`                                                | 7        | 已清 |
| `scripts/storybook-checks/coverage-ledger.mjs`                                         | 1        | 已清 |
| `scripts/tw4/tw4-canonical-codemod.cjs`                                                | 7        | 已清 |
| `scripts/tw4/tw4-canonical-report.mjs`                                                 | 4        | 已清 |
| `scripts/tw4/tw4-scan-core.mjs`                                                        | 2        | 已清 |
| `scripts/tw4/tw4-spacing-canonical.mjs`                                                | 7        | 已清 |
| `scripts/ui-primitives/ui-primitives-engine.cjs`                                       | 2        | 已清 |
| `scripts/ui-primitives/ui-primitives-rules-p1-p37.cjs`                                 | 12       | 已清 |
| `scripts/ui-primitives/ui-primitives-rules-p38-p58.cjs`                                | 3        | 已清 |
| `scripts/ui-primitives/ui-primitives-rules-p59-p66.cjs`                                | 2        | 已清 |
| `scripts/ui-primitives/ui-primitives-rules-p67-p86.cjs`                                | 12       | 已清 |
| `scripts/ui-primitives/ui-primitives-rules-p87.cjs`                                    | 1        | 已清 |
| `scripts/affected-tests/vitest-projects.cjs`                                           | 4        | 已清 |
| `src/app/api/custom-nodes/route.ts`                                                    | 5        | 已清 |
| `src/components/studio/canvas/WorkflowEdge.test.tsx`                                   | 3        | 已清 |
| `src/components/studio/canvas/WorkflowSubgraphNode.test.tsx`                           | 2        | 已清 |
| `src/components/studio/hooks/use-css-color-token.ts`                                   | 4        | 已清 |
| `src/components/studio/logs/log-analysis.ts`                                           | 26       | 已清 |
| `src/components/studio/logs/log-callsite.ts`                                           | 2        | 已清 |
| `src/components/studio/logs/log-panel-layers.ts`                                       | 1        | 已清 |
| `src/components/studio/logs/log-row-style.ts`                                          | 1        | 已清 |
| `src/components/studio/project-canvas/ProjectEdge.test.tsx`                            | 2        | 已清 |
| `src/components/studio/queue/QueueMonitor.test.tsx`                                    | 1        | 已清 |
| `src/components/studio/ViewTabStrip.test.tsx`                                          | 2        | 已清 |
| `src/components/studio/workflow-editor/HoverElevation.test.tsx`                        | 1        | 已清 |
| `src/components/studio/workflow-editor/WorkflowEditorInner.test.tsx`                   | 8        | 已清 |
| `src/components/studio/workflow-editor/WorkflowEditorTopbar.test.tsx`                  | 1        | 已清 |
| `src/components/studio/workflow-io-groups.ts`                                          | 2        | 已清 |
| `src/components/studio/workflow-io.ts`                                                 | 1        | 已清 |
| `src/components/studio/workflow-library/hooks/use-workflow-import.ts`                  | 1        | 已清 |
| `src/components/studio/workflow-library/WorkflowCanvasNodePreview.io-refresh.test.tsx` | 1        | 已清 |
| `src/components/studio/workflow-utils.ts`                                              | 1        | 已清 |
| `src/components/studio/WorkflowCanvasDecorations.test.tsx`                             | 1        | 已清 |
| `src/components/studio/WorksGallery.test.tsx`                                          | 2        | 已清 |
| `src/components/ui/alert.test.tsx`                                                     | 3        | 已清 |
| `src/components/ui/button.test.tsx`                                                    | 2        | 已清 |
| `src/components/ui/dialog.test.tsx`                                                    | 3        | 已清 |
| `src/components/ui/sidebar-auto-collapse.test.tsx`                                     | 1        | 已清 |
| `src/components/ui/status-badge.test.tsx`                                              | 1        | 已清 |
| `src/components/ui/status-dot.test.tsx`                                                | 1        | 已清 |
| `src/components/workshop/script-markdown-utils.ts`                                     | 3        | 已清 |
| `src/components/workshop/ScriptMarkdownEditor.tsx`                                     | 1        | 已清 |
| `src/lib/case-token.ts`                                                                | 1        | 已清 |
| `src/lib/comfy/comfy-embed.ts`                                                         | 1        | 已清 |
| `src/lib/comfyui/client.ts`                                                            | 1        | 已清 |
| `src/lib/comfyui/desktop-instance.ts`                                                  | 6        | 已清 |
| `src/lib/comfyui/desktop-storage-paths.ts`                                             | 5        | 已清 |
| `src/lib/comfyui/error-advice.ts`                                                      | 1        | 已清 |
| `src/lib/comfyui/executor-finalize.ts`                                                 | 2        | 已清 |
| `src/lib/comfyui/lifecycle-derive.ts`                                                  | 1        | 已清 |
| `src/lib/comfyui/local-workflows.ts`                                                   | 1        | 已清 |
| `src/lib/comfyui/node-registry.test.ts`                                                | 1        | 已清 |
| `src/lib/comfyui/node-titles.ts`                                                       | 5        | 已清 |
| `src/lib/comfyui/proc-detect.ts`                                                       | 1        | 已清 |
| `src/lib/comfyui/raw.ts`                                                               | 1        | 已清 |
| `src/lib/comfyui/runner-state.ts`                                                      | 6        | 已清 |
| `src/lib/comfyui/status.ts`                                                            | 1        | 已清 |
| `src/lib/comfyui/workflow-detail-io.ts`                                                | 2        | 已清 |
| `src/lib/console/console-guard.ts`                                                     | 4        | 已清 |
| `src/lib/console/console-run.test.ts`                                                  | 1        | 已清 |
| `src/lib/core/repository.test.ts`                                                      | 1        | 已清 |
| `src/lib/drizzle-studio/lifecycle.ts`                                                  | 2        | 已清 |
| `src/lib/envfile.ts`                                                                   | 2        | 已清 |
| `src/lib/layout-budget.test.ts`                                                        | 2        | 已清 |
| `src/lib/llm/parse.ts`                                                                 | 1        | 已清 |
| `src/lib/llm/types.ts`                                                                 | 2        | 已清 |
| `src/lib/llm/usage-test-config.ts`                                                     | 4        | 已清 |
| `src/lib/log/log-ansi.ts`                                                              | 4        | 已清 |
| `src/lib/log/log-cli-json.ts`                                                          | 1        | 已清 |
| `src/lib/log/log-run-packs.ts`                                                         | 7        | 已清 |
| `src/lib/log/runtime-log-file.ts`                                                      | 15       | 已清 |
| `src/lib/markdown/styles.ts`                                                           | 2        | 已清 |
| `src/lib/media/media-kind.ts`                                                          | 3        | 已清 |
| `src/lib/media/output-paths.ts`                                                        | 1        | 已清 |
| `src/lib/media/size-presets.ts`                                                        | 5        | 已清 |
| `src/lib/process/executable-resolve.ts`                                                | 1        | 已清 |
| `src/lib/shell/reveal-path.test.ts`                                                    | 1        | 已清 |
| `src/lib/workflow/workflow-exposed-params.ts`                                          | 7        | 已清 |
| `src/lib/workflow/workflow-param-mapping.ts`                                           | 2        | 已清 |
| `src/lib/workshop/api-channel-shared.ts`                                               | 4        | 已清 |
| `src/lib/workshop/model-mode-contract.ts`                                              | 3        | 已清 |
| `src/lib/workshop/script-parse.ts`                                                     | 14       | 已清 |
| `src/lib/workshop/script-parser.ts`                                                    | 3        | 已清 |
| `src/lib/workshop/workflow-encapsulation.ts`                                           | 1        | 已清 |
| `src/server/api/routers/setting-backup.test.ts`                                        | 1        | 已清 |
| `src/server/api/routers/setting.test.ts`                                               | 1        | 已清 |
| `src/server/api/routers/setting.ts`                                                    | 1        | 已清 |
| `src/server/api/routers/workflow-list.ts`                                              | 1        | 已清 |
| `src/server/api/routers/workflow-mutations.ts`                                         | 1        | 已清 |
| `tests/app-event-pairing.test.ts`                                                      | 6        | 已清 |
| `tests/app-metadata-and-csp-shape.test.ts`                                             | 1        | 已清 |
| `tests/app-service-exit-contract.test.ts`                                              | 9        | 已清 |
| `tests/artifact-layout-single-source.test.ts`                                          | 2        | 已清 |
| `tests/audits-doc-references.test.ts`                                                  | 1        | 已清 |
| `tests/base-check.test.ts`                                                             | 1        | 已清 |
| `tests/build-desktop-step-readings.test.ts`                                            | 1        | 已清 |
| `tests/build-fresh-checkout.test.ts`                                                   | 2        | 已清 |
| `tests/check-allow-builds.test.ts`                                                     | 2        | 已清 |
| `tests/check-app-version.test.ts`                                                      | 2        | 已清 |
| `tests/check-daily-attendance.test.ts`                                                 | 1        | 已清 |
| `tests/check-doc-references.test.ts`                                                   | 4        | 已清 |
| `tests/check-theme-colors.test.ts`                                                     | 2        | 已清 |
| `tests/check-ui-primitives.test.ts`                                                    | 2        | 已清 |
| `tests/ci-autofix-duties.test.ts`                                                      | 1        | 已清 |
| `tests/ci-build-readout.test.ts`                                                       | 1        | 已清 |
| `tests/ci-dev-drive-root.test.ts`                                                      | 5        | 已清 |
| `tests/ci-env-probe.test.ts`                                                           | 3        | 已清 |
| `tests/ci-image-identity.test.ts`                                                      | 2        | 已清 |
| `tests/ci-image-plan.test.ts`                                                          | 1        | 已清 |
| `tests/ci-incremental-gates.test.ts`                                                   | 3        | 已清 |
| `tests/ci-toolchain-selfcheck.test.ts`                                                 | 7        | 已清 |
| `tests/comfy-cli-python-utf8.test.ts`                                                  | 3        | 已清 |
| `tests/comment-language.test.ts`                                                       | 2        | 已清 |
| `tests/commit-gate-tier.test.ts`                                                       | 1        | 已清 |
| `tests/conditional-skip-registry.test.ts`                                              | 4        | 已清 |
| `tests/container-single-access.test.ts`                                                | 2        | 已清 |
| `tests/core-barrel-entry-discipline.test.ts`                                           | 2        | 已清 |
| `tests/cross-platform-launcher.test.ts`                                                | 3        | 已清 |
| `tests/daily-tracks.test.ts`                                                           | 2        | 已清 |
| `tests/db-push-noninteractive.test.ts`                                                 | 1        | 已清 |
| `tests/design-md-contract-sync.test.ts`                                                | 13       | 已清 |
| `tests/dev-launcher-toolchain-gate.test.ts`                                            | 1        | 已清 |
| `tests/dev-loopback-origins.test.ts`                                                   | 2        | 已清 |
| `tests/dialog-backdrop-contrast.test.ts`                                               | 5        | 已清 |
| `tests/dist-artifact-hygiene.test.ts`                                                  | 4        | 已清 |
| `tests/doc-check-hook-wiring.test.ts`                                                  | 3        | 已清 |
| `tests/docs-candidate-hygiene.test.ts`                                                 | 3        | 已清 |
| `tests/e2e-fake-comfyui-endpoint.test.ts`                                              | 3        | 已清 |
| `tests/e2e-fake-comfyui-executor-env.test.ts`                                          | 1        | 已清 |
| `tests/e2e-run.test.ts`                                                                | 2        | 已清 |
| `tests/e2e-runtime-budget.test.ts`                                                     | 2        | 已清 |
| `tests/embedded-title-font.test.ts`                                                    | 7        | 已清 |
| `tests/entry-common-strict-mode.test.ts`                                               | 4        | 已清 |
| `tests/env-import-meta-shape.test.ts`                                                  | 3        | 已清 |
| `tests/eslint-exemption-staleness.test.ts`                                             | 3        | 已清 |
| `tests/eslint-gate-canary.test.ts`                                                     | 2        | 已清 |
| `tests/esm-cross-host-imports.test.ts`                                                 | 1        | 已清 |
| `tests/executor-host-artifact.test.ts`                                                 | 4        | 已清 |
| `tests/gate-executors.test.ts`                                                         | 10       | 已清 |
| `tests/gate-flag-claims.test.ts`                                                       | 3        | 已清 |
| `tests/gate-hint-targets-exist.test.ts`                                                | 3        | 已清 |
| `tests/gate-scan-read.test.ts`                                                         | 2        | 已清 |
| `tests/gate-tier-summary.test.ts`                                                      | 2        | 已清 |
| `tests/git-path-quoting.test.ts`                                                       | 1        | 已清 |
| `tests/helpers/data-slots.ts`                                                          | 2        | 已清 |
| `tests/helpers/gate-repo.ts`                                                           | 5        | 已清 |
| `tests/helpers/hook-groups.ts`                                                         | 2        | 已清 |
| `tests/helpers/launcher-source.ts`                                                     | 1        | 已清 |
| `tests/helpers/quality-gate-gates.ts`                                                  | 7        | 已清 |
| `tests/helpers/radius-scale.ts`                                                        | 7        | 已清 |
| `tests/helpers/ratchet-refusal.ts`                                                     | 5        | 已清 |
| `tests/helpers/source-shape.ts`                                                        | 1        | 已清 |
| `tests/helpers/text-tiers.ts`                                                          | 8        | 已清 |
| `tests/helpers/theme-tokens.ts`                                                        | 4        | 已清 |
| `tests/hook-affected-launch.test.ts`                                                   | 7        | 已清 |
| `tests/host-ts-loads-in-node.test.ts`                                                  | 2        | 已清 |
| `tests/known-failed-stale.test.ts`                                                     | 2        | 已清 |
| `tests/lib-layer-boundaries.test.ts`                                                   | 5        | 已清 |
| `tests/lib-server-imports.test.ts`                                                     | 2        | 已清 |
| `tests/linux-env-bootstrap.test.ts`                                                    | 1        | 已清 |
| `tests/lockfile-diff.test.ts`                                                          | 1        | 已清 |
| `tests/log-common-invoke.test.ts`                                                      | 2        | 已清 |
| `tests/log-run-layout.test.ts`                                                         | 1        | 已清 |
| `tests/merged-side-loss-git.test.ts`                                                   | 1        | 已清 |
| `tests/mjs-node-esm-resolution.test.ts`                                                | 5        | 已清 |
| `tests/no-platform-ci-config.test.ts`                                                  | 49       | 已清 |
| `tests/oxlint-jsplugin-rules.test.ts`                                                  | 1        | 已清 |
| `tests/page-name-single-source.test.ts`                                                | 1        | 已清 |
| `tests/postinstall-cross-platform.test.ts`                                             | 1        | 已清 |
| `tests/precommit-timing.test.ts`                                                       | 1        | 已清 |
| `tests/project-view-container.test.ts`                                                 | 1        | 已清 |
| `tests/ps1-consistency.test.ts`                                                        | 1        | 已清 |
| `tests/progress-heartbeat.test.ts`                                                     | 1        | 已清 |
| `tests/ratchet-update-guards.test.ts`                                                  | 7        | 已清 |
| `tests/reduced-motion-tiers.test.ts`                                                   | 2        | 已清 |
| `tests/repository-base-purity.test.ts`                                                 | 3        | 已清 |
| `tests/rest-endpoint-targets.test.ts`                                                  | 1        | 已清 |
| `tests/script-main-guard.test.ts`                                                      | 1        | 已清 |
| `tests/scripts-typecheck-ratchet.test.ts`                                              | 1        | 已清 |
| `tests/settings-hint-label-matches-page.test.ts`                                       | 2        | 已清 |
| `tests/shell-gate.test.ts`                                                             | 5        | 已清 |
| `tests/ship.test.ts`                                                                   | 4        | 已清 |
| `tests/sidebar-state-contrast.test.ts`                                                 | 1        | 已清 |
| `tests/single-logger-channel.test.ts`                                                  | 6        | 已清 |
| `tests/source-shape-single-source.test.ts`                                             | 1        | 已清 |
| `tests/splash-log-scroll-follow.test.ts`                                               | 1        | 已清 |
| `tests/standalone-runtime.test.ts`                                                     | 7        | 已清 |
| `tests/store-selector-shape.test.ts`                                                   | 5        | 已清 |
| `tests/storybook-config.test.ts`                                                       | 1        | 已清 |
| `tests/storybook-data-sources.test.ts`                                                 | 1        | 已清 |
| `tests/storybook-injection-layers.test.ts`                                             | 8        | 已清 |
| `tests/storybook-tsc-input.test.ts`                                                    | 2        | 已清 |
| `tests/strip-comments-single-source.test.ts`                                           | 1        | 已清 |
| `tests/tailwind-source-roots.test.ts`                                                  | 4        | 已清 |
| `tests/test-config-inheritance.test.ts`                                                | 4        | 已清 |
| `tests/test-mock-targets.test.ts`                                                      | 2        | 已清 |
| `tests/theme-dark-token-cascade.test.ts`                                               | 1        | 已清 |
| `tests/theme-token-single-source.test.ts`                                              | 7        | 挂账 |
| `tests/theme-tokens-compile-source.test.ts`                                            | 4        | 已清 |
| `tests/tracing-ignore.test.ts`                                                         | 4        | 已清 |
| `tests/trpc-surface-executors.test.ts`                                                 | 7        | 挂账 |
| `tests/turbopack-tracing-excludes.test.ts`                                             | 4        | 挂账 |
| `tests/workflow-row-shape.test.ts`                                                     | 1        | 已清 |

### B5 · `typescript/no-unsafe-type-assertion`

| 文件                                                                                                 | 存量处数 | 状态 |
| ---------------------------------------------------------------------------------------------------- | -------- | ---- |
| `.storybook/flow-canvas.tsx`                                                                         | 1        | 已清 |
| `.storybook/main.ts`                                                                                 | 1        | 已清 |
| `.storybook/message-center-sources.tsx`                                                              | 2        | 已清 |
| `.storybook/screen-frame.tsx`                                                                        | 1        | 已清 |
| `.storybook/store-sources.tsx`                                                                       | 1        | 已清 |
| `.storybook/workflow-run-sources.tsx`                                                                | 1        | 已清 |
| `e2e/critical-flows.spec.ts`                                                                         | 8        | 已清 |
| `e2e/main-journey.spec.ts`                                                                           | 12       | 已清 |
| `e2e/project-context-refresh.spec.ts`                                                                | 1        | 已清 |
| `e2e/smoke.spec.ts`                                                                                  | 1        | 已清 |
| `e2e/support/fake-comfyui-endpoint.mjs`                                                              | 4        | 已清 |
| `e2e/support/preflight-browser.mjs`                                                                  | 2        | 已清 |
| `e2e/support/runtime-budget.ts`                                                                      | 2        | 已清 |
| `e2e/theme-token-consumers.spec.ts`                                                                  | 1        | 已清 |
| `e2e/view-container.spec.ts`                                                                         | 2        | 已清 |
| `e2e/workshop-health-segments.spec.ts`                                                               | 1        | 已清 |
| `scripts/affected-tests/affected-launch-retry-scope.mjs`                                             | 1        | 已清 |
| `scripts/affected-tests/affected-launch-scope-advice.mjs`                                            | 1        | 已清 |
| `scripts/platform/agent-film.mjs`                                                                    | 2        | 已清 |
| `scripts/platform/agent-index.mjs`                                                                   | 4        | 已清 |
| `scripts/gates/check-ci-yaml-parse.mjs`                                                              | 1        | 已清 |
| `scripts/gates/check-daily-attendance.mjs`                                                           | 1        | 已清 |
| `scripts/gates/check-eslint-exemptions.cjs`                                                          | 2        | 已清 |
| `scripts/gates/check-gate-executors.cjs`                                                             | 1        | 已清 |
| `scripts/gates/check-gate-thresholds.cjs`                                                            | 1        | 已清 |
| `scripts/gates/check-known-failed-stale.mjs`                                                         | 1        | 已清 |
| `scripts/gates/check-oxlint-zero-rules.mjs`                                                          | 1        | 已清 |
| `scripts/ci/ci-cp936-exit.mjs`                                                                       | 1        | 已清 |
| `scripts/ci/ci-env-probe.mjs`                                                                        | 2        | 已清 |
| `scripts/ci/ci-github-mirror-push.mjs`                                                               | 2        | 已清 |
| `scripts/ci/ci-github-verdict-chain.mjs`                                                             | 5        | 已清 |
| `scripts/ci/ci-github-verdict-read.mjs`                                                              | 7        | 已清 |
| `scripts/ci/ci-image-identity.mjs`                                                                   | 1        | 已清 |
| `scripts/ci/ci-image-plan.mjs`                                                                       | 2        | 已清 |
| `scripts/ci/ci-pr-failure-issue.mjs`                                                                 | 2        | 已清 |
| `scripts/ci/ci-token-scopes.mjs`                                                                     | 1        | 已清 |
| `scripts/ci/ci-toolchain-browser-reach.mjs`                                                          | 2        | 已清 |
| `scripts/ci/ci-toolchain-selfcheck.mjs`                                                              | 2        | 已清 |
| `scripts/ci-workspace-probe.mjs`                                                                     | 1        | 已清 |
| `scripts/affected-tests/coverage-readout.mjs`                                                        | 2        | 已清 |
| `scripts/dev-launcher-session.mjs`                                                                   | 1        | 已清 |
| `scripts/devtools/force-ipv4-dns.cjs`                                                                | 2        | 已清 |
| `scripts/freshness/freshness-gate.mjs`                                                               | 1        | 已清 |
| `scripts/freshness/freshness-ledger.mjs`                                                             | 4        | 已清 |
| `scripts/launcher-core/orchestrator.mjs`                                                             | 1        | 已清 |
| `scripts/launcher-core/procs.mjs`                                                                    | 1        | 已清 |
| `scripts/launcher-core/run.mjs`                                                                      | 1        | 已清 |
| `scripts/lib/package-bin-entry.mjs`                                                                  | 1        | 已清 |
| `scripts/gates/premerge-check.mjs`                                                                   | 3        | 已清 |
| `scripts/gates/premerge-proof.mjs`                                                                   | 2        | 已清 |
| `scripts/lib/python-probe.mjs`                                                                       | 1        | 已清 |
| `scripts/docs/qoder-ignore.mjs`                                                                      | 1        | 已清 |
| `scripts/ship/ship-claim.mjs`                                                                        | 4        | 已清 |
| `scripts/standalone-private-inputs.mjs`                                                              | 1        | 已清 |
| `src/app/(main)/settings/components/AppearanceSection.test.tsx`                                      | 1        | 已清 |
| `src/app/(main)/settings/components/AppearanceSection.tsx`                                           | 1        | 已清 |
| `src/app/(main)/settings/components/BackupSection.test.tsx`                                          | 1        | 已清 |
| `src/app/(main)/settings/components/ComfyuiSection.test.tsx`                                         | 1        | 已清 |
| `src/app/(main)/settings/components/CpuLimitPicker.tsx`                                              | 1        | 已清 |
| `src/app/(main)/settings/components/RemoteModelDialog.tsx`                                           | 1        | 已清 |
| `src/app/(main)/settings/hooks/use-remote-model-dialogs.test.ts`                                     | 1        | 已清 |
| `src/app/(main)/settings/hooks/use-settings-page-remote-models.ts`                                   | 1        | 已清 |
| `src/app/(main)/settings/hooks/use-settings-page-types.ts`                                           | 1        | 已清 |
| `src/app/(main)/settings/hooks/use-settings-page.test.ts`                                            | 11       | 已清 |
| `src/app/(main)/settings/hooks/use-settings-page.ts`                                                 | 2        | 已清 |
| `src/app/api/agent/chat/route.ts`                                                                    | 2        | 已清 |
| `src/app/api/comfy/ensure/route.test.ts`                                                             | 2        | 已清 |
| `src/app/api/comfy/queue/events/route.test.ts`                                                       | 1        | 已清 |
| `src/app/api/custom-nodes/manifest/route.test.ts`                                                    | 4        | 已清 |
| `src/app/api/custom-nodes/route.test.ts`                                                             | 23       | 已清 |
| `src/app/api/custom-nodes/route.ts`                                                                  | 8        | 已清 |
| `src/app/api/debug/source/route.test.ts`                                                             | 2        | 已清 |
| `src/app/api/dev/build-id/route.test.ts`                                                             | 2        | 已清 |
| `src/app/api/dev/last-exit/route.test.ts`                                                            | 3        | 已清 |
| `src/app/api/dev/server-id/route.test.ts`                                                            | 1        | 已清 |
| `src/app/api/film/bgm/route.test.ts`                                                                 | 4        | 已清 |
| `src/app/api/generated/[...path]/route.test.ts`                                                      | 3        | 已清 |
| `src/app/api/health/route.test.ts`                                                                   | 2        | 已清 |
| `src/app/api/images/route.test.ts`                                                                   | 3        | 已清 |
| `src/app/api/llm/ollama-start/route.ts`                                                              | 2        | 已清 |
| `src/app/api/llm/route.ts`                                                                           | 4        | 已清 |
| `src/app/api/logs/app-runtime/route.ts`                                                              | 3        | 已清 |
| `src/app/api/logs/current/route.test.ts`                                                             | 3        | 已清 |
| `src/app/api/logs/current/route.ts`                                                                  | 2        | 已清 |
| `src/app/api/logs/diagnostics/route.test.ts`                                                         | 1        | 已清 |
| `src/app/api/logs/export/route.test.ts`                                                              | 2        | 已清 |
| `src/app/api/logs/history/route.ts`                                                                  | 1        | 已清 |
| `src/app/api/logs/list/route.ts`                                                                     | 1        | 已清 |
| `src/app/api/logs/sessions/route.test.ts`                                                            | 1        | 已清 |
| `src/app/api/logs/sessions/route.ts`                                                                 | 2        | 已清 |
| `src/app/api/materials/route.test.ts`                                                                | 7        | 已清 |
| `src/app/api/materials/route.ts`                                                                     | 1        | 已清 |
| `src/app/api/production/route.test.ts`                                                               | 3        | 已清 |
| `src/app/api/schema/push/route.test.ts`                                                              | 1        | 已清 |
| `src/app/api/schema/route.test.ts`                                                                   | 1        | 已清 |
| `src/app/api/upload/route.ts`                                                                        | 1        | 已清 |
| `src/components/agent-run/RunControlBar.tsx`                                                         | 1        | 已清 |
| `src/components/code-update/CodeUpdateWatcher.test.tsx`                                              | 1        | 已清 |
| `src/components/message-center/message-center-store-persistence.test.ts`                             | 1        | 已清 |
| `src/components/message-center/message-center-store.ts`                                              | 3        | 已清 |
| `src/components/settings/SettingsShell.stories.tsx`                                                  | 1        | 已清 |
| `src/components/settings/SettingsShell.test.tsx`                                                     | 1        | 已清 |
| `src/components/settings/use-section-scroll-spy.test.ts`                                             | 2        | 已清 |
| `src/components/settings/use-section-scroll-spy.ts`                                                  | 2        | 已清 |
| `src/components/studio/AppShell.sidebar-projects.test.tsx`                                           | 1        | 已清 |
| `src/components/studio/canvas/FlowNodePinRows.tsx`                                                   | 1        | 已清 |
| `src/components/studio/canvas/FlowNodeWidgetRows.tsx`                                                | 1        | 已清 |
| `src/components/studio/canvas/hooks/use-canvas-settings.ts`                                          | 2        | 已清 |
| `src/components/studio/canvas/hooks/use-related-edges-highlight.ts`                                  | 2        | 已清 |
| `src/components/studio/canvas/IOEditContext.tsx`                                                     | 1        | 已清 |
| `src/components/studio/canvas/NodeFrost.stories.tsx`                                                 | 2        | 已清 |
| `src/components/studio/canvas/PortFocusRows.test.tsx`                                                | 2        | 已清 |
| `src/components/studio/canvas/RgthreeBodies.tsx`                                                     | 2        | 已清 |
| `src/components/studio/canvas/SubgraphWidgetRow.tsx`                                                 | 2        | 已清 |
| `src/components/studio/canvas/WorkflowEdge.test.tsx`                                                 | 3        | 已清 |
| `src/components/studio/canvas/WorkflowNode.test.tsx`                                                 | 2        | 已清 |
| `src/components/studio/canvas/WorkflowSubgraphNode.test.tsx`                                         | 1        | 已清 |
| `src/components/studio/FilmStudioPropertyPanel.tsx`                                                  | 1        | 已清 |
| `src/components/studio/history/history-detail-derive.test.ts`                                        | 2        | 已清 |
| `src/components/studio/history/history-detail-derive.ts`                                             | 1        | 已清 |
| `src/components/studio/history/HistoryDetailModal.tsx`                                               | 1        | 已清 |
| `src/components/studio/history/HistoryList.tsx`                                                      | 1        | 已清 |
| `src/components/studio/history/ImageRedrawPanel.tsx`                                                 | 1        | 已清 |
| `src/components/studio/HomePage.tsx`                                                                 | 2        | 已清 |
| `src/components/studio/hooks/use-dev-server-liveness.ts`                                             | 1        | 已清 |
| `src/components/studio/hooks/use-film-studio.test.ts`                                                | 1        | 已清 |
| `src/components/studio/hooks/use-film-studio.ts`                                                     | 5        | 已清 |
| `src/components/studio/hooks/use-model-tags.test.ts`                                                 | 1        | 已清 |
| `src/components/studio/hooks/use-project-outputs.ts`                                                 | 1        | 已清 |
| `src/components/studio/logs/log-analysis.ts`                                                         | 2        | 已清 |
| `src/components/studio/logs/log-category-store.ts`                                                   | 1        | 已清 |
| `src/components/studio/logs/log-row-style.test.ts`                                                   | 2        | 已清 |
| `src/components/studio/logs/log-row-style.ts`                                                        | 1        | 已清 |
| `src/components/studio/logs/LogPanel.test.tsx`                                                       | 7        | 已清 |
| `src/components/studio/logs/LogPanelOriginSelect.tsx`                                                | 1        | 已清 |
| `src/components/studio/logs/LogProvider.tsx`                                                         | 1        | 已清 |
| `src/components/studio/logs/LogRowRevealPath.test.tsx`                                               | 1        | 已清 |
| `src/components/studio/model-overview-derive.test.ts`                                                | 1        | 已清 |
| `src/components/studio/nav-items.test.ts`                                                            | 1        | 已清 |
| `src/components/studio/project-canvas/CanvasContextMenu.test.tsx`                                    | 1        | 已清 |
| `src/components/studio/project-canvas/CanvasContextMenu.tsx`                                         | 1        | 已清 |
| `src/components/studio/project-canvas/CanvasNode/CanvasNodePrimitives.stories.tsx`                   | 2        | 已清 |
| `src/components/studio/project-canvas/CanvasNode/CanvasNodePrimitives.test.tsx`                      | 1        | 已清 |
| `src/components/studio/project-canvas/CanvasNode/hooks/use-generate.ts`                              | 1        | 已清 |
| `src/components/studio/project-canvas/CanvasNode/hooks/use-node-patch.ts`                            | 1        | 已清 |
| `src/components/studio/project-canvas/HistoryPanel.tsx`                                              | 1        | 已清 |
| `src/components/studio/project-canvas/hooks/use-canvas-drop.ts`                                      | 1        | 已清 |
| `src/components/studio/project-canvas/hooks/use-canvas-menu.ts`                                      | 2        | 已清 |
| `src/components/studio/project-canvas/hooks/use-history-panel.test.ts`                               | 6        | 已清 |
| `src/components/studio/project-canvas/hooks/use-task-step-log-stream.ts`                             | 4        | 已清 |
| `src/components/studio/project-canvas/MaterialLibraryPanel.tsx`                                      | 1        | 已清 |
| `src/components/studio/project-canvas/ProjectEdge.test.tsx`                                          | 1        | 已清 |
| `src/components/studio/project-canvas/WorkflowSourceFilterChip.tsx`                                  | 1        | 已清 |
| `src/components/studio/ProjectCanvas.tsx`                                                            | 4        | 已清 |
| `src/components/studio/ShellTabs.test.tsx`                                                           | 1        | 已清 |
| `src/components/studio/VideoQueueModal.tsx`                                                          | 1        | 已清 |
| `src/components/studio/ViewContainer.test.tsx`                                                       | 1        | 已清 |
| `src/components/studio/ViewTabStrip.test.tsx`                                                        | 1        | 已清 |
| `src/components/studio/WindowControls.tsx`                                                           | 2        | 已清 |
| `src/components/studio/WindowTitleBar.test.tsx`                                                      | 2        | 已清 |
| `src/components/studio/workflow-editor/hooks/use-subgraph-source-modal.ts`                           | 2        | 已清 |
| `src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts`                          | 1        | 已清 |
| `src/components/studio/workflow-editor/hooks/use-workflow-persistence.test.ts`                       | 1        | 已清 |
| `src/components/studio/workflow-editor/hooks/use-workflow-save.test.ts`                              | 2        | 已清 |
| `src/components/studio/workflow-editor/WorkflowEditorCanvas.tsx`                                     | 1        | 已清 |
| `src/components/studio/workflow-editor/WorkflowEditorInner.test.tsx`                                 | 1        | 已清 |
| `src/components/studio/workflow-editor/WorkflowEditorTopbar.test.tsx`                                | 3        | 已清 |
| `src/components/studio/workflow-editor/workflow-stores.test.ts`                                      | 4        | 已清 |
| `src/components/studio/workflow-editor/WorkflowStores.tsx`                                           | 7        | 已清 |
| `src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form.test.ts`    | 10       | 已清 |
| `src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form.ts`         | 1        | 已清 |
| `src/components/studio/workflow-form/GroupedControls.compact.test.tsx`                               | 2        | 已清 |
| `src/components/studio/workflow-form/StyleSwitcher.tsx`                                              | 1        | 已清 |
| `src/components/studio/workflow-form/WorkflowWirePortRows.tsx`                                       | 1        | 已清 |
| `src/components/studio/workflow-io.ts`                                                               | 2        | 已清 |
| `src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.test.ts` | 1        | 已清 |
| `src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.ts`      | 3        | 已清 |
| `src/components/studio/workflow-library/CustomNodesSettings/parsing.ts`                              | 1        | 已清 |
| `src/components/studio/workflow-library/hooks/use-workflow-import.ts`                                | 1        | 已清 |
| `src/components/studio/workflow-library/hooks/use-workflow-library-detail.ts`                        | 1        | 已清 |
| `src/components/studio/workflow-library/sections/EncapsulationTestForm.test.tsx`                     | 1        | 已清 |
| `src/components/studio/workflow-library/workflow-library-detail-config.ts`                           | 1        | 已清 |
| `src/components/studio/workflow-library/workflow-library-param-cards.test.ts`                        | 1        | 已清 |
| `src/components/studio/workflow-library/workflow-library-wire-graph.test.ts`                         | 1        | 已清 |
| `src/components/studio/workflow-library/workflow-param-mapping-ui.ts`                                | 1        | 已清 |
| `src/components/studio/workflow-library/WorkflowCanvasNodePreview.io-refresh.test.tsx`               | 1        | 已清 |
| `src/components/studio/workflow-library/WorkflowLibraryDetailView.tsx`                               | 1        | 已清 |
| `src/components/studio/workflow-library/WorkflowLibraryFilters.tsx`                                  | 2        | 已清 |
| `src/components/studio/workflow-utils.test.ts`                                                       | 5        | 已清 |
| `src/components/studio/WorkflowImportPanel.test.tsx`                                                 | 1        | 已清 |
| `src/components/studio/workspace-tabs.ts`                                                            | 3        | 已清 |
| `src/components/ui/aspect-ratio.tsx`                                                                 | 1        | 已清 |
| `src/components/ui/aurora-background.test.tsx`                                                       | 1        | 已清 |
| `src/components/ui/code-block.tsx`                                                                   | 1        | 已清 |
| `src/components/ui/command.test.tsx`                                                                 | 1        | 已清 |
| `src/components/ui/dialog.test.tsx`                                                                  | 1        | 已清 |
| `src/components/ui/empty-state.test.tsx`                                                             | 1        | 已清 |
| `src/components/ui/file-picker.test.tsx`                                                             | 1        | 已清 |
| `src/components/ui/form-rhf.tsx`                                                                     | 3        | 已清 |
| `src/components/ui/image-viewer.test.tsx`                                                            | 1        | 已清 |
| `src/components/ui/input-group.tsx`                                                                  | 1        | 已清 |
| `src/components/ui/json-viewer.tsx`                                                                  | 4        | 已清 |
| `src/components/ui/media-drag-source.test.ts`                                                        | 9        | 已清 |
| `src/components/ui/media-thumbnail.test.tsx`                                                         | 2        | 已清 |
| `src/components/ui/page-header.test.tsx`                                                             | 3        | 已清 |
| `src/components/ui/select-menu.test.tsx`                                                             | 1        | 已清 |
| `src/components/ui/sidebar-auto-collapse.test.tsx`                                                   | 3        | 已清 |
| `src/components/ui/sidebar.tsx`                                                                      | 2        | 已清 |
| `src/components/ui/simple-key-handler.stories.tsx`                                                   | 1        | 已清 |
| `src/components/ui/sonner.tsx`                                                                       | 2        | 已清 |
| `src/components/ui/status-dot.test.tsx`                                                              | 1        | 已清 |
| `src/components/ui/table.stories.tsx`                                                                | 1        | 已清 |
| `src/components/ui/tabs.test.tsx`                                                                    | 1        | 已清 |
| `src/components/ui/toggle-group.tsx`                                                                 | 1        | 已清 |
| `src/components/ui/use-busy-action.test.ts`                                                          | 1        | 已清 |
| `src/components/ui/use-draggable-position.test.tsx`                                                  | 4        | 已清 |
| `src/components/ui/use-exit-reminder.test.tsx`                                                       | 1        | 已清 |
| `src/components/ui/use-external-action.test.ts`                                                      | 1        | 已清 |
| `src/components/ui/use-hotkey.test.tsx`                                                              | 1        | 已清 |
| `src/components/ui/use-hotkey.ts`                                                                    | 2        | 已清 |
| `src/components/ui/use-overlay-boundary.test.tsx`                                                    | 2        | 已清 |
| `src/components/workshop/CharacterDesigner.extract.test.tsx`                                         | 1        | 已清 |
| `src/components/workshop/FinalComposer.test.tsx`                                                     | 2        | 已清 |
| `src/components/workshop/FinalComposer.tsx`                                                          | 2        | 已清 |
| `src/components/workshop/hooks/use-llm-config.ts`                                                    | 3        | 已清 |
| `src/components/workshop/hooks/use-model-adapters.ts`                                                | 2        | 已清 |
| `src/components/workshop/hooks/UseWorkshopPipelinePersistence.test.tsx`                              | 1        | 已清 |
| `src/components/workshop/mode-contract/dialog/ModeContractEditorView.tsx`                            | 1        | 已清 |
| `src/components/workshop/mode-contract/dialog/ModeContractModeNav.test.tsx`                          | 1        | 已清 |
| `src/components/workshop/ModelAdaptersView.tsx`                                                      | 1        | 已清 |
| `src/components/workshop/ScriptGenerator.tsx`                                                        | 1        | 已清 |
| `src/components/workshop/ShotStudio.test.tsx`                                                        | 2        | 已清 |
| `src/components/workshop/StoryboardPlanner.parts.tsx`                                                | 1        | 已清 |
| `src/components/workshop/VideoStudio.parts.tsx`                                                      | 1        | 已清 |
| `src/components/workshop/VideoStudio.test.tsx`                                                       | 1        | 已清 |
| `src/components/workshop/WorkshopHeader.health.test.tsx`                                             | 1        | 已清 |
| `src/config/custom-nodes.ts`                                                                         | 2        | 已清 |
| `src/lib/agent/agentic.ts`                                                                           | 2        | 已清 |
| `src/lib/agent/client.test.ts`                                                                       | 2        | 已清 |
| `src/lib/agent/client.ts`                                                                            | 2        | 已清 |
| `src/lib/agent/executor.test.ts`                                                                     | 2        | 已清 |
| `src/lib/agent/executor.ts`                                                                          | 4        | 已清 |
| `src/lib/agent/server.test.ts`                                                                       | 7        | 已清 |
| `src/lib/agent/server.ts`                                                                            | 4        | 已清 |
| `src/lib/api-error.ts`                                                                               | 1        | 已清 |
| `src/lib/app-events.ts`                                                                              | 2        | 已清 |
| `src/lib/app-settings/app-settings.server.ts`                                                        | 1        | 已清 |
| `src/lib/appearance.test.ts`                                                                         | 1        | 已清 |
| `src/lib/async-action.test.ts`                                                                       | 1        | 已清 |
| `src/lib/browser-storage.ts`                                                                         | 1        | 已清 |
| `src/lib/comfy/comfy-embed.test.ts`                                                                  | 2        | 已清 |
| `src/lib/comfy/comfy-liveness-client.test.ts`                                                        | 2        | 已清 |
| `src/lib/comfy/comfy-liveness-client.ts`                                                             | 1        | 已清 |
| `src/lib/comfy/comfy-queue-store.test.ts`                                                            | 1        | 已清 |
| `src/lib/comfy/comfy-readiness-client.test.ts`                                                       | 1        | 已清 |
| `src/lib/comfy/comfy-state-client.ts`                                                                | 2        | 已清 |
| `src/lib/comfy/comfy-stats-client.ts`                                                                | 1        | 已清 |
| `src/lib/comfyui/cli-procs-singleton.test.ts`                                                        | 1        | 已清 |
| `src/lib/comfyui/client.test.ts`                                                                     | 3        | 已清 |
| `src/lib/comfyui/client.ts`                                                                          | 5        | 已清 |
| `src/lib/comfyui/cpu-limit.ts`                                                                       | 2        | 已清 |
| `src/lib/comfyui/custom-nodes-manifest.server.ts`                                                    | 1        | 已清 |
| `src/lib/comfyui/desktop-instance.ts`                                                                | 6        | 已清 |
| `src/lib/comfyui/enqueue.test.ts`                                                                    | 1        | 已清 |
| `src/lib/comfyui/executed-model.ts`                                                                  | 2        | 已清 |
| `src/lib/comfyui/execution-graph.ts`                                                                 | 1        | 已清 |
| `src/lib/comfyui/execution-shape.ts`                                                                 | 1        | 已清 |
| `src/lib/comfyui/executor-cli-stream.ts`                                                             | 17       | 已清 |
| `src/lib/comfyui/executor-cli.test.ts`                                                               | 8        | 已清 |
| `src/lib/comfyui/executor-dispatch.test.ts`                                                          | 2        | 已清 |
| `src/lib/comfyui/executor-dispatch.ts`                                                               | 1        | 已清 |
| `src/lib/comfyui/executor-errors.ts`                                                                 | 1        | 已清 |
| `src/lib/comfyui/executor-finalize.ts`                                                               | 4        | 已清 |
| `src/lib/comfyui/executor-history.ts`                                                                | 1        | 已清 |
| `src/lib/comfyui/executor-outputs.ts`                                                                | 12       | 已清 |
| `src/lib/comfyui/executor-ws.ts`                                                                     | 1        | 已清 |
| `src/lib/comfyui/firstframe.ts`                                                                      | 1        | 已清 |
| `src/lib/comfyui/graph-node-class.ts`                                                                | 2        | 已清 |
| `src/lib/comfyui/import-source.ts`                                                                   | 1        | 已清 |
| `src/lib/comfyui/launch-path.test.ts`                                                                | 6        | 已清 |
| `src/lib/comfyui/lifecycle-exit.test.ts`                                                             | 1        | 已清 |
| `src/lib/comfyui/lifecycle-launch.test.ts`                                                           | 2        | 已清 |
| `src/lib/comfyui/lifecycle-session-log.ts`                                                           | 1        | 已清 |
| `src/lib/comfyui/lifecycle.test.ts`                                                                  | 22       | 已清 |
| `src/lib/comfyui/local-workflows.ts`                                                                 | 4        | 已清 |
| `src/lib/comfyui/probe.test.ts`                                                                      | 1        | 已清 |
| `src/lib/comfyui/queue-signal.server.test.ts`                                                        | 1        | 已清 |
| `src/lib/comfyui/raw-cli-client.ts`                                                                  | 1        | 已清 |
| `src/lib/comfyui/raw-overrides.test.ts`                                                              | 10       | 已清 |
| `src/lib/comfyui/raw-overrides.ts`                                                                   | 11       | 已清 |
| `src/lib/comfyui/raw-ui-only-nodes.test.ts`                                                          | 4        | 已清 |
| `src/lib/comfyui/raw-ui-only-nodes.ts`                                                               | 5        | 已清 |
| `src/lib/comfyui/raw.ts`                                                                             | 1        | 已清 |
| `src/lib/comfyui/reaper-decisions.test.ts`                                                           | 3        | 已清 |
| `src/lib/comfyui/reaper.ts`                                                                          | 7        | 已清 |
| `src/lib/comfyui/status.test.ts`                                                                     | 14       | 已清 |
| `src/lib/comfyui/status.ts`                                                                          | 1        | 已清 |
| `src/lib/comfyui/trace.ts`                                                                           | 8        | 已清 |
| `src/lib/comfyui/validation.ts`                                                                      | 8        | 已清 |
| `src/lib/comfyui/workflow-detail-combo.ts`                                                           | 2        | 已清 |
| `src/lib/comfyui/workflow-detail-io.test.ts`                                                         | 9        | 已清 |
| `src/lib/comfyui/workflow-detail-raw-inputs.ts`                                                      | 2        | 已清 |
| `src/lib/comfyui/workflow-detail-raw.test.ts`                                                        | 8        | 已清 |
| `src/lib/comfyui/workflow-detail-raw.ts`                                                             | 1        | 已清 |
| `src/lib/comfyui/workflow-detail.ts`                                                                 | 8        | 已清 |
| `src/lib/comfyui/workflow-subgraph-parse.test.ts`                                                    | 1        | 已清 |
| `src/lib/console/console-catalog.test.ts`                                                            | 1        | 已清 |
| `src/lib/console/console-catalog.ts`                                                                 | 1        | 已清 |
| `src/lib/core/logger.test.ts`                                                                        | 2        | 已清 |
| `src/lib/core/logger.ts`                                                                             | 3        | 已清 |
| `src/lib/core/pino-contract.test.ts`                                                                 | 6        | 已清 |
| `src/lib/core/redact-secret.ts`                                                                      | 1        | 已清 |
| `src/lib/core/repository-base.ts`                                                                    | 5        | 已清 |
| `src/lib/core/repository-film.ts`                                                                    | 1        | 已清 |
| `src/lib/core/repository-row.test.ts`                                                                | 4        | 已清 |
| `src/lib/core/repository-task-impl.test.ts`                                                          | 4        | 已清 |
| `src/lib/core/repository-task-impl.ts`                                                               | 2        | 已清 |
| `src/lib/core/repository-task.ts`                                                                    | 1        | 已清 |
| `src/lib/core/repository.test.ts`                                                                    | 13       | 已清 |
| `src/lib/db-schema-ready.test.ts`                                                                    | 1        | 已清 |
| `src/lib/dom-props.ts`                                                                               | 3        | 已清 |
| `src/lib/dom-rect.test.ts`                                                                           | 2        | 已清 |
| `src/lib/dom-rect.ts`                                                                                | 1        | 已清 |
| `src/lib/drizzle-studio/lifecycle.test.ts`                                                           | 1        | 已清 |
| `src/lib/file-io.test.ts`                                                                            | 17       | 已清 |
| `src/lib/film/bgm-client.test.ts`                                                                    | 2        | 已清 |
| `src/lib/form-props.ts`                                                                              | 2        | 已清 |
| `src/lib/is-record.ts`                                                                               | 1        | 已清 |
| `src/lib/list-filter.ts`                                                                             | 1        | 已清 |
| `src/lib/llm/browser.ts`                                                                             | 3        | 已清 |
| `src/lib/llm/clients.test.ts`                                                                        | 11       | 已清 |
| `src/lib/llm/model-catalog-client.ts`                                                                | 1        | 已清 |
| `src/lib/llm/ollama-client.test.ts`                                                                  | 1        | 已清 |
| `src/lib/llm/ollama-client.ts`                                                                       | 1        | 已清 |
| `src/lib/llm/prompts.test.ts`                                                                        | 4        | 已清 |
| `src/lib/llm/prompts.ts`                                                                             | 3        | 已清 |
| `src/lib/llm/remote-model-schema.ts`                                                                 | 2        | 已清 |
| `src/lib/llm/server.test.ts`                                                                         | 7        | 已清 |
| `src/lib/llm/server.ts`                                                                              | 9        | 已清 |
| `src/lib/llm/types.test.ts`                                                                          | 2        | 已清 |
| `src/lib/llm/types.ts`                                                                               | 2        | 已清 |
| `src/lib/llm/usage-test-client.ts`                                                                   | 2        | 已清 |
| `src/lib/llm/usage-test.server.test.ts`                                                              | 15       | 已清 |
| `src/lib/log/capture-streams.server.test.ts`                                                         | 1        | 已清 |
| `src/lib/log/capture-streams.server.ts`                                                              | 2        | 已清 |
| `src/lib/log/log-cli-json.ts`                                                                        | 1        | 已清 |
| `src/lib/log/log-file-client.test.ts`                                                                | 1        | 已清 |
| `src/lib/log/log-file-client.ts`                                                                     | 4        | 已清 |
| `src/lib/media/data-url.ts`                                                                          | 1        | 已清 |
| `src/lib/media/materials-client.test.ts`                                                             | 5        | 已清 |
| `src/lib/media/size-preset-store.test.ts`                                                            | 1        | 已清 |
| `src/lib/media/size-preset-store.ts`                                                                 | 4        | 已清 |
| `src/lib/media/task-images-client.test.ts`                                                           | 1        | 已清 |
| `src/lib/page-window.ts`                                                                             | 1        | 已清 |
| `src/lib/process/kill-process-tree.posix.test.ts`                                                    | 1        | 已清 |
| `src/lib/process/pnpm-resolve.ts`                                                                    | 3        | 已清 |
| `src/lib/process/probe-exe.test.ts`                                                                  | 1        | 已清 |
| `src/lib/process/process-launch.test.ts`                                                             | 1        | 已清 |
| `src/lib/process/python-run.test.ts`                                                                 | 3        | 已清 |
| `src/lib/production/payload.test.ts`                                                                 | 1        | 已清 |
| `src/lib/production/production-client.ts`                                                            | 1        | 已清 |
| `src/lib/production/review-rubrics.ts`                                                               | 1        | 已清 |
| `src/lib/production/review-types.test.ts`                                                            | 12       | 已清 |
| `src/lib/production/review-types.ts`                                                                 | 2        | 已清 |
| `src/lib/production/run-client.test.ts`                                                              | 4        | 已清 |
| `src/lib/production/run-types.ts`                                                                    | 4        | 已清 |
| `src/lib/production/shot-writeback.test.ts`                                                          | 3        | 已清 |
| `src/lib/production/shot-writeback.ts`                                                               | 2        | 已清 |
| `src/lib/production/sync.test.ts`                                                                    | 4        | 已清 |
| `src/lib/project-canvas/canvas-api.test.ts`                                                          | 1        | 已清 |
| `src/lib/project-canvas/canvas-api.ts`                                                               | 1        | 已清 |
| `src/lib/project-canvas/canvas-helpers.test.ts`                                                      | 9        | 已清 |
| `src/lib/project-canvas/canvas-helpers.ts`                                                           | 1        | 已清 |
| `src/lib/project-canvas/canvas-store.test.ts`                                                        | 1        | 已清 |
| `src/lib/project-canvas/canvas-store.ts`                                                             | 3        | 已清 |
| `src/lib/project-canvas/canvas-types.ts`                                                             | 1        | 已清 |
| `src/lib/project-canvas/history-panel-client.test.ts`                                                | 1        | 已清 |
| `src/lib/project-canvas/sync-notice.ts`                                                              | 1        | 已清 |
| `src/lib/query-string.ts`                                                                            | 1        | 已清 |
| `src/lib/server-cache.ts`                                                                            | 2        | 已清 |
| `src/lib/shell/app-service-exit.ts`                                                                  | 2        | 已清 |
| `src/lib/shell/app-update-client.test.ts`                                                            | 2        | 已清 |
| `src/lib/shell/code-update-since-load.ts`                                                            | 1        | 已清 |
| `src/lib/shell/desktop-shell-client.ts`                                                              | 1        | 已清 |
| `src/lib/shell/open-in-browser.test.ts`                                                              | 1        | 已清 |
| `src/lib/shell/reveal-path.test.ts`                                                                  | 3        | 已清 |
| `src/lib/shell/stale-store-notify.test.ts`                                                           | 1        | 已清 |
| `src/lib/sqlite-error.ts`                                                                            | 1        | 已清 |
| `src/lib/task-state.ts`                                                                              | 1        | 已清 |
| `src/lib/update-check-client.ts`                                                                     | 1        | 已清 |
| `src/lib/workflow/debug-source-client.ts`                                                            | 1        | 已清 |
| `src/lib/workflow/workflow-exposed-params.ts`                                                        | 3        | 已清 |
| `src/lib/workflow/workflow-io-types.test.ts`                                                         | 1        | 已清 |
| `src/lib/workflow/workflow-io-types.ts`                                                              | 1        | 已清 |
| `src/lib/workflow/workflow-mutations.test.ts`                                                        | 1        | 已清 |
| `src/lib/workflow/workflow-output-binding.ts`                                                        | 6        | 已清 |
| `src/lib/workflow/workflow-param-classes.ts`                                                         | 1        | 已清 |
| `src/lib/workflow/workflow-param-mapping.ts`                                                         | 5        | 已清 |
| `src/lib/workflow/workflow-run-store.ts`                                                             | 3        | 已清 |
| `src/lib/workshop/api-channel-client.ts`                                                             | 1        | 已清 |
| `src/lib/workshop/api-channel-core.test.ts`                                                          | 4        | 已清 |
| `src/lib/workshop/api-channel.server.ts`                                                             | 1        | 已清 |
| `src/lib/workshop/character-portrait.test.ts`                                                        | 2        | 已清 |
| `src/lib/workshop/character-portrait.ts`                                                             | 1        | 已清 |
| `src/lib/workshop/draft-integrity.ts`                                                                | 1        | 已清 |
| `src/lib/workshop/draft-store.test.ts`                                                               | 1        | 已清 |
| `src/lib/workshop/draft-store.ts`                                                                    | 1        | 已清 |
| `src/lib/workshop/draft-sync-client.ts`                                                              | 1        | 已清 |
| `src/lib/workshop/draft-sync-shared.ts`                                                              | 3        | 已清 |
| `src/lib/workshop/generation-client.test.ts`                                                         | 1        | 已清 |
| `src/lib/workshop/generation-client.ts`                                                              | 2        | 已清 |
| `src/lib/workshop/generation-log.server.ts`                                                          | 1        | 已清 |
| `src/lib/workshop/generation-log.ts`                                                                 | 1        | 已清 |
| `src/lib/workshop/model-mode-contract.ts`                                                            | 6        | 已清 |
| `src/lib/workshop/types.ts`                                                                          | 4        | 已清 |
| `src/lib/workshop/workflow-run.server.test.ts`                                                       | 2        | 已清 |
| `src/lib/workshop/workflow-run.server.ts`                                                            | 1        | 已清 |
| `src/proxy.test.ts`                                                                                  | 1        | 已清 |
| `src/server/agent/review.test.ts`                                                                    | 6        | 已清 |
| `src/server/agent/run-engine.test.ts`                                                                | 6        | 已清 |
| `src/server/agent/run-engine.ts`                                                                     | 3        | 已清 |
| `src/server/api/routers/generate.test.ts`                                                            | 2        | 已清 |
| `src/server/api/routers/llm.test.ts`                                                                 | 9        | 已清 |
| `src/server/api/routers/llm.ts`                                                                      | 1        | 已清 |
| `src/server/api/routers/model.test.ts`                                                               | 1        | 已清 |
| `src/server/api/routers/project.ts`                                                                  | 1        | 已清 |
| `src/server/api/routers/run.test.ts`                                                                 | 5        | 已清 |
| `src/server/api/routers/run.ts`                                                                      | 1        | 已清 |
| `src/server/api/routers/series-generation.ts`                                                        | 2        | 已清 |
| `src/server/api/routers/series.test.ts`                                                              | 2        | 已清 |
| `src/server/api/routers/series.ts`                                                                   | 2        | 已清 |
| `src/server/api/routers/setting.test.ts`                                                             | 2        | 已清 |
| `src/server/api/routers/skill.ts`                                                                    | 2        | 已清 |
| `src/server/api/routers/task.test.ts`                                                                | 1        | 已清 |
| `src/server/api/routers/task.ts`                                                                     | 2        | 已清 |
| `src/server/api/routers/workflow-list.ts`                                                            | 1        | 已清 |
| `src/server/api/routers/workflow-mutations.ts`                                                       | 6        | 已清 |
| `src/server/api/routers/workflow.test.ts`                                                            | 2        | 已清 |
| `src/server/api/trpc.ts`                                                                             | 1        | 已清 |
| `src/server/db.ts`                                                                                   | 1        | 已清 |
| `src/server/film/compose-film.ts`                                                                    | 2        | 已清 |
| `src/server/film/orchestrator.test.ts`                                                               | 2        | 已清 |
| `src/server/film/orchestrator.ts`                                                                    | 9        | 已清 |
| `src/server/lib/audit.test.ts`                                                                       | 5        | 已清 |
| `src/server/lib/request-body.test.ts`                                                                | 4        | 已清 |
| `src/server/mcp/workshop-mcp.test.ts`                                                                | 5        | 已清 |
| `src/server/mcp/workshop-mcp.ts`                                                                     | 1        | 已清 |
| `src/server/workshop/api-channel.ts`                                                                 | 1        | 已清 |
| `src/server/workshop/comfyui.ts`                                                                     | 7        | 已清 |
| `src/server/workshop/draft-repository.ts`                                                            | 3        | 已清 |
| `src/server/workshop/llm.ts`                                                                         | 1        | 已清 |
| `src/server/workshop/orchestrator.test.ts`                                                           | 2        | 已清 |
| `src/server/workshop/production-bridge.ts`                                                           | 3        | 已清 |
| `src/server/workshop/repository.ts`                                                                  | 5        | 已清 |
| `tests/a11y-axe-stories.test.ts`                                                                     | 6        | 已清 |
| `tests/a11y-rules-gate.test.ts`                                                                      | 2        | 已清 |
| `tests/affected-launch-separation.test.ts`                                                           | 1        | 已清 |
| `tests/agent-index.test.ts`                                                                          | 1        | 已清 |
| `tests/app-port-cross-language.test.ts`                                                              | 1        | 已清 |
| `tests/app-port-vectors-timeout-classification.test.ts`                                              | 1        | 已清 |
| `tests/app-port.test.ts`                                                                             | 1        | 已清 |
| `tests/app-service-exit-writer.test.ts`                                                              | 2        | 已清 |
| `tests/base-check.test.ts`                                                                           | 4        | 已清 |
| `tests/check-a11y-rules.test.ts`                                                                     | 6        | 已清 |
| `tests/check-app-version.test.ts`                                                                    | 1        | 已清 |
| `tests/check-barrel-heavy-deps.test.ts`                                                              | 1        | 已清 |
| `tests/check-bundle-budget.test.ts`                                                                  | 11       | 已清 |
| `tests/check-changelog-fragments.test.ts`                                                            | 1        | 已清 |
| `tests/check-comfyui-port-contract.test.ts`                                                          | 1        | 已清 |
| `tests/check-comment-headers.test.ts`                                                                | 1        | 已清 |
| `tests/check-commit-claims.test.ts`                                                                  | 3        | 已清 |
| `tests/check-daily-attendance.test.ts`                                                               | 3        | 已清 |
| `tests/check-doc-references.test.ts`                                                                 | 8        | 已清 |
| `tests/check-docs-api.test.ts`                                                                       | 1        | 已清 |
| `tests/check-file-structure.test.ts`                                                                 | 2        | 已清 |
| `tests/check-format.test.ts`                                                                         | 2        | 已清 |
| `tests/check-gate-thresholds.test.ts`                                                                | 2        | 已清 |
| `tests/check-import-alias.test.ts`                                                                   | 1        | 已清 |
| `tests/check-inline-style.test.ts`                                                                   | 1        | 已清 |
| `tests/check-mirror-attendance.test.ts`                                                              | 2        | 已清 |
| `tests/check-oxlint-zero-rules.test.ts`                                                              | 1        | 已清 |
| `tests/check-react-updater-purity.test.ts`                                                           | 1        | 已清 |
| `tests/check-reformat-only.test.ts`                                                                  | 4        | 已清 |
| `tests/check-title-bar-clearance.test.ts`                                                            | 1        | 已清 |
| `tests/check-tsc-artifact-hint.test.ts`                                                              | 1        | 已清 |
| `tests/check-ui-customizations.test.ts`                                                              | 1        | 已清 |
| `tests/check-ui-primitives.test.ts`                                                                  | 7        | 已清 |
| `tests/check-void-floats.test.ts`                                                                    | 2        | 已清 |
| `tests/ci-build-readout.test.ts`                                                                     | 4        | 已清 |
| `tests/ci-cp936-exit.test.ts`                                                                        | 28       | 已清 |
| `tests/ci-daily-failure-issue.test.ts`                                                               | 1        | 已清 |
| `tests/ci-github-mirror-push.test.ts`                                                                | 5        | 已清 |
| `tests/ci-github-verdict-read.test.ts`                                                               | 1        | 已清 |
| `tests/ci-image-plan.test.ts`                                                                        | 2        | 已清 |
| `tests/ci-incremental-gates.test.ts`                                                                 | 1        | 已清 |
| `tests/ci-install-deadline.test.ts`                                                                  | 1        | 已清 |
| `tests/ci-install-deps.test.ts`                                                                      | 3        | 已清 |
| `tests/ci-slot-apply.test.ts`                                                                        | 2        | 已清 |
| `tests/ci-step-verdict.test.ts`                                                                      | 1        | 已清 |
| `tests/ci-toolchain-selfcheck.test.ts`                                                               | 4        | 已清 |
| `tests/ci-workspace-probe.test.ts`                                                                   | 1        | 已清 |
| `tests/ci-workspace-provenance.test.ts`                                                              | 1        | 已清 |
| `tests/client-bundle-node-builtins.test.ts`                                                          | 2        | 已清 |
| `tests/comfy-state-envelope-contract.test.ts`                                                        | 2        | 已清 |
| `tests/comment-language.test.ts`                                                                     | 3        | 已清 |
| `tests/core-barrel-entry-discipline.test.ts`                                                         | 1        | 已清 |
| `tests/coverage-targets-exist.test.ts`                                                               | 3        | 已清 |
| `tests/daily-tracks.test.ts`                                                                         | 2        | 已清 |
| `tests/db-migrate-equivalence.test.ts`                                                               | 1        | 已清 |
| `tests/db-migrate-noninteractive.test.ts`                                                            | 2        | 已清 |
| `tests/db-push-noninteractive.test.ts`                                                               | 1        | 已清 |
| `tests/db-schema-current.test.ts`                                                                    | 2        | 已清 |
| `tests/declaration-readers-gate.test.ts`                                                             | 1        | 已清 |
| `tests/dependency-audit.test.ts`                                                                     | 2        | 已清 |
| `tests/deps-freshness-gate.test.ts`                                                                  | 5        | 已清 |
| `tests/dev-drive-tune.test.ts`                                                                       | 1        | 已清 |
| `tests/dev-launcher-downstream-exit.test.ts`                                                         | 1        | 已清 |
| `tests/dev-launcher-port-reclaim.test.ts`                                                            | 2        | 已清 |
| `tests/dev-launcher-toolchain-gate.test.ts`                                                          | 1        | 已清 |
| `tests/dialog-backdrop-contrast.test.ts`                                                             | 2        | 已清 |
| `tests/dist-artifact-hygiene.test.ts`                                                                | 3        | 已清 |
| `tests/doc-check-hook-wiring.test.ts`                                                                | 1        | 已清 |
| `tests/doc-toc.test.ts`                                                                              | 1        | 已清 |
| `tests/downstream-exit.test.ts`                                                                      | 1        | 已清 |
| `tests/e2e-reclaim-own-fake-port.test.ts`                                                            | 2        | 已清 |
| `tests/e2e-run.test.ts`                                                                              | 6        | 已清 |
| `tests/e2e-runtime-budget.test.ts`                                                                   | 14       | 已清 |
| `tests/e2e-trpc-stub.test.ts`                                                                        | 7        | 已清 |
| `tests/eslint-exemption-staleness.test.ts`                                                           | 1        | 已清 |
| `tests/executor-host-artifact.test.ts`                                                               | 1        | 已清 |
| `tests/executor-host-spawn.test.ts`                                                                  | 1        | 已清 |
| `tests/executor-mode-consistency.test.ts`                                                            | 1        | 已清 |
| `tests/form-field-wiring-gate.test.ts`                                                               | 1        | 已清 |
| `tests/freshness-ledger-backend.test.ts`                                                             | 1        | 已清 |
| `tests/gate-executors.test.ts`                                                                       | 3        | 已清 |
| `tests/gate-hint-targets-exist.test.ts`                                                              | 1        | 已清 |
| `tests/gate-repo-boilerplate-gate.test.ts`                                                           | 1        | 已清 |
| `tests/gate-scan-read.test.ts`                                                                       | 3        | 已清 |
| `tests/gates-which.test.ts`                                                                          | 2        | 已清 |
| `tests/generate-api-docs-args.test.ts`                                                               | 1        | 已清 |
| `tests/global-setup-cleanup.test.ts`                                                                 | 1        | 已清 |
| `tests/helpers/a11y-effective-config.coverage.test.ts`                                               | 3        | 已清 |
| `tests/helpers/a11y-effective-config.ts`                                                             | 1        | 已清 |
| `tests/helpers/gate-repo.ts`                                                                         | 1        | 已清 |
| `tests/helpers/jsdom-capability.ts`                                                                  | 1        | 已清 |
| `tests/helpers/oxlint-probe.ts`                                                                      | 1        | 已清 |
| `tests/helpers/probe-restore.ts`                                                                     | 3        | 已清 |
| `tests/helpers/repo-drizzle-lock.ts`                                                                 | 2        | 已清 |
| `tests/helpers/test-db.ts`                                                                           | 6        | 已清 |
| `tests/helpers/theme-tokens.ts`                                                                      | 2        | 已清 |
| `tests/helpers/trpc.ts`                                                                              | 2        | 已清 |
| `tests/helpers/wire-contract.ts`                                                                     | 1        | 已清 |
| `tests/hook-affected-launch.test.ts`                                                                 | 1        | 已清 |
| `tests/jsdom-capability-gate.test.ts`                                                                | 1        | 已清 |
| `tests/lib-layer-boundaries.test.ts`                                                                 | 3        | 已清 |
| `tests/lib-node-only-declarations.test.ts`                                                           | 1        | 已清 |
| `tests/linux-env-bootstrap.test.ts`                                                                  | 1        | 已清 |
| `tests/lockfile-diff.test.ts`                                                                        | 1        | 已清 |
| `tests/log-run-layout.test.ts`                                                                       | 2        | 已清 |
| `tests/merge-changelog-anchor.test.ts`                                                               | 1        | 已清 |
| `tests/no-platform-ci-config.test.ts`                                                                | 1        | 已清 |
| `tests/node-engines.test.ts`                                                                         | 1        | 已清 |
| `tests/on-demand-duties-gate.test.ts`                                                                | 2        | 已清 |
| `tests/oxlint-jsplugin-rules.test.ts`                                                                | 3        | 已清 |
| `tests/oxlint-policy-rules.test.ts`                                                                  | 6        | 已清 |
| `tests/postinstall-cross-platform.test.ts`                                                           | 1        | 已清 |
| `tests/precommit-timing.test.ts`                                                                     | 1        | 已清 |
| `tests/premerge-check.test.ts`                                                                       | 2        | 已清 |
| `tests/premerge-timing.test.ts`                                                                      | 1        | 已清 |
| `tests/ps1-consistency.test.ts`                                                                      | 2        | 已清 |
| `tests/publish-desktop-bundle.test.ts`                                                               | 3        | 已清 |
| `tests/qoder-ignore.test.ts`                                                                         | 1        | 已清 |
| `tests/ratchet-update-guards.test.ts`                                                                | 1        | 已清 |
| `tests/remote-model-entry-wire-contract.test.ts`                                                     | 1        | 已清 |
| `tests/router-error-envelope.test.ts`                                                                | 3        | 已清 |
| `tests/scripts-typecheck-ratchet.test.ts`                                                            | 7        | 已清 |
| `tests/shell-gate.test.ts`                                                                           | 2        | 已清 |
| `tests/ship-exec.test.ts`                                                                            | 1        | 已清 |
| `tests/ship.test.ts`                                                                                 | 4        | 已清 |
| `tests/sidebar-selected-state.test.tsx`                                                              | 1        | 已清 |
| `tests/sidebar-state-contrast.test.ts`                                                               | 1        | 已清 |
| `tests/soft-assertion-gate.test.ts`                                                                  | 1        | 已清 |
| `tests/spawn-shell-scan.test.ts`                                                                     | 4        | 已清 |
| `tests/splash-log-scroll-follow.test.ts`                                                             | 3        | 已清 |
| `tests/standalone-link-repair.test.ts`                                                               | 1        | 已清 |
| `tests/standalone-runtime.test.ts`                                                                   | 1        | 已清 |
| `tests/storybook-check-script.test.ts`                                                               | 1        | 已清 |
| `tests/storybook-component-coverage.test.ts`                                                         | 1        | 已清 |
| `tests/storybook-config.test.ts`                                                                     | 2        | 已清 |
| `tests/storybook-cva-variant-source.test.ts`                                                         | 1        | 已清 |
| `tests/storybook-tsc-input.test.ts`                                                                  | 6        | 已清 |
| `tests/tauri-tools-cache.test.ts`                                                                    | 3        | 已清 |
| `tests/test-concurrency-gate.test.ts`                                                                | 2        | 已清 |
| `tests/test-config-inheritance.test.ts`                                                              | 7        | 已清 |
| `tests/test-db-schema-drift.test.ts`                                                                 | 4        | 已清 |
| `tests/test-environment-gate.test.ts`                                                                | 2        | 已清 |
| `tests/test-it-each-gate.test.ts`                                                                    | 1        | 已清 |
| `tests/test-sleep-gate.test.ts`                                                                      | 2        | 已清 |
| `tests/test-todo-gate.test.ts`                                                                       | 1        | 已清 |
| `tests/test-waitfor-gate.test.ts`                                                                    | 1        | 已清 |
| `tests/theme-token-single-source.test.ts`                                                            | 1        | 已清 |
| `tests/trpc-surface-executors.test.ts`                                                               | 1        | 已清 |
| `tests/tsc-diagnostic-executors.test.ts`                                                             | 4        | 已清 |
| `tests/turbopack-tracing-excludes.test.ts`                                                           | 1        | 已清 |
| `tests/tw4-canonical-ratchet.test.ts`                                                                | 1        | 已清 |
| `tests/type-assertion-gate.test.ts`                                                                  | 1        | 已清 |
| `tests/workflow-disk-sync-single-writer.test.ts`                                                     | 1        | 已清 |
| `tests/workshop-input-schema-derivation.test.ts`                                                     | 1        | 已清 |

## 四、维护规则

1. 清完一个文件 ⇒ 从 `oxlint.parity.config.mjs` 对应块删掉那一行，本台账该行状态改 `已清`；一个批次全清 ⇒ 删掉整块 override，并把规则名从「存量」段落移走。
2. 新增代码不受这些豁免约束（名单是逐字路径，不是 glob）；新文件命中即 `lint` 红。
3. 每条规则的「何时可移除」写在各块注释里；`scripts/gates/check-eslint-exemptions.cjs` 的对账名单未收这批（该脚本只认逐字路径台账，glob 形状会判「没结论」）。
4. 别为了变绿把规则降级或扩大 `files` 名单；要豁免只能在对应批次块里逐文件登记，并写清处数。
5. 名单里含 `[` / `]` 的路径（`src/app/api/**/[id]/…`、`[...path]/…`）必须写成 `String.raw` 模板字面量并转义方括号，否则 oxlint 会把它们当 glob 字符类、**匹配不到文件**（本轮 25 条诊断就是这么漏出来的）。

## 五、T2 结构规模类（只审计，未开）

| 规则                       | 预设口径      | 全仓命中 / 文件 | 放宽后的读数            | 建议                                                                                                                                                                   |
| -------------------------- | ------------- | --------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `eslint/complexity`        | `{ max: 20 }` | 218 / 180       | `{ max: 30 }` → 82 / 76 | **不开**：命中是 `WidgetControl`(49)、`extractSubgraphAnnotations`(37)、`generateShot`(21) 这类状态机/解析器，降复杂度必须重写函数结构，放过半数也只是把阈值挪到 30    |
| `eslint/max-depth`         | `{ max: 4 }`  | 76 / 28         | `{ max: 5 }` → 19 / 8   | **缓**：`max: 4` 的命中多为解析器/脚本 5–6 层缩进；`max: 5` 只剩 19 处 / 8 份，可作下一批候选，但要先拍阈值                                                            |
| `eslint/max-params`        | `{ max: 4 }`  | 40 / 33         | `{ max: 5 }` → 9 / 9    | **已开（max: 5，2026-11-10）**：6 参 9 处 + 8 参 1 处全部清零（options 对象化，单 PR），5 参 34 处合规不动（集中在启动链关键脚本）；收 4 是后续候选批次                |
| `unicorn/max-nested-calls` | 默认 `max: 3` | 727 / 94        | `max: 5` → 19 / 1       | **不开默认口径**：`max: 3` 把 `z.string().max(2000).optional()`、`expect(path.parse(...).root)` 这类链式调用全判违例；只认 `max: 5`（仅 1 份文件），若开必须显式调阈值 |

三条建议（complexity / max-depth / max-nested-calls）都不是「改代码就能绿」的形态：这组规则会逼着重写函数结构，阈值本身有争议，等产品/架构侧拍口径（max-params 已先行落地，见上）。

## 六、vitest 插件（评估面已注册，规则未开）

- 插件名是 oxlint **原生** `vitest`（`node_modules` 里没有独立包，73 条规则），已加入
  `oxlint.config.ts` 的 `plugins`；**2026-11-10 起判决面已启用「建议开」那批（15 条，`valid-expect` 配
  `maxArgs: 2`）**，评估尺同批同步；存量 120 处清零（`no-conditional-expect` 107 处按
  「分支收进期望值 / 死守卫 throw 化 / 数据分型拆双测 / 可缺席收合取」四种形态逐条改写，
  另 13 处小存量同批清零）。**不开清单（相较最初建议的两处调整）**：`no-disabled-tests`（3/3 命中全是
  `it.skipIf` 工厂创建的误报，本仓平台门控的既定习语；三元式 `it.skip` 反而漏判，无 options 可救）与
  `valid-title`（4/4 命中全是成员访问 / 模板字面量标题——数据驱动测试的常规形态，微样本实证该实现
  整类拒绝且无 options 放行）两条移入下方不建议开段；`no-standalone-expect`（279/23，全是
  `tests/helpers/**` 里的共用断言 helper，属合法用法）、`expect-expect`(9/7，抽样 5 条全是
  `it.skipIf` / `it(name, body)` 动态别名，误报)、`no-importing-vitest-globals`(859，仓库是
  `globals: false`、必须显式 import，该规则默认按反方向判且**不接受 options**)、
  `prefer-importing-vitest-globals`(53，同理方向不对)。
- 试跑面：`src` / `tests` / `scripts` / `e2e` / `tools` / `.storybook`（2449 份，其中 875 份 test）。
  仓库 `vitest.config.ts` 是 `globals: false`（显式 import），这点直接影响两条规则怎么判。
- **建议开（低噪声、抓真问题）**：`valid-expect`（**必须配 `{ maxArgs: 2 }`**：默认只认 1 参会误报 555 处 / 137 份，配成 2 后只剩 5 / 1）、`no-conditional-expect`(99/40)、`no-disabled-tests`(3/3)、`no-duplicate-hooks`(3/3)、`valid-title`(4/3)、`no-conditional-tests`(2/1)、`no-identical-title`(1/1)、`consistent-vitest-vi`(1/1)、`no-alias-methods`(1/1)，以及 0 命中的 `no-focused-tests` / `valid-expect-in-promise` / `no-test-return-statement` / `require-awaited-expect-poll` / `no-mocks-import` / `no-interpolation-in-snapshots` / `no-import-node-test`。
- **不建议开**：`no-standalone-expect`(279/23，全是 `tests/helpers/**` 里的共用断言 helper，属合法用法)、`expect-expect`(9/7，抽样 5 条全是 `it.skipIf` / `it(name, body)` 动态别名，误报)、`no-importing-vitest-globals`(859，仓库是 `globals: false`、必须显式 import，该规则默认按反方向判且**不接受 options**)、`prefer-importing-vitest-globals`(53，同理方向不对)。
- 噪声档（命中 1300–10714，不建议）：`prefer-expect-assertions`(10714/841)、`require-test-timeout`(10590/837)、`prefer-strict-equal`(3179/476)、`prefer-to-be-truthy`(1868/445)、`prefer-to-be-falsy`(1756/386)、`no-conditional-in-test`(1453/307)、`require-mock-type-parameters`(1308/239)、`max-expects`(1213/232)、`no-hooks`(670/435)、`require-top-level-describe`(601/412)。
- jest 插件与本仓无关（60 条），跳过。

## 四、全规则档缺口（ISSUE #6444，2026-12-10 读数）

> 起因：单子「oxlint 全规则档 654 条需要启用」。仓库里查不到 654 这个口径（`git grep 654` 无命中），
> 所以下面按**可核实的三层**拆开，而不是拿一个对不上的数字下结论。

**面**：预设 `oxlint-config-awesomeness` 实测 **621 条（开着 559）**；判决面
`oxlint.parity.config.mjs`（含 overrides）实测 **400 条**。预设那 559 条按命名空间分：

| 类                          | 条数 | 处置                                                                                                                                                                                                      |
| --------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本仓挂得上、判决面已开      | 48   | 无缺口                                                                                                                                                                                                    |
| 本仓挂得上、判决面没开      | 45   | **本单的工作面**，见下两节                                                                                                                                                                                |
| 属本仓未安装的外部 jsPlugin | 466  | `react-doctor` 一族 431、`anti-slop` 16、`perfectionist` 6 …；引用即 `Plugin '…' not found`（#3488）。装不装是另一个决定。**这个 466 的口径已由 §4.3 重算为 460**（它把「预设随包自带」算成了「未安装」） |

### 4.1 免费档（10 条，0 命中，已随本单启用）

`eqeqeq`、`no-throw-literal`、`no-void`（预设带 `{ allowAsStatement: true }`）、
`prefer-promise-reject-errors`、`prefer-template`、`unicode-bom`、
`typescript/consistent-type-definitions`（预设口径 `type`）、`typescript/no-import-type-side-effects`、
`unicorn/prefer-node-protocol`、`unicorn/prefer-number-properties`。

判据不是探针自报，是**判决口本身**：抬上去之后 `pnpm lint`（全仓 `--type-aware`）50s 仍 exit 0。

规则清单落在 `scripts/lib/oxlint-full-ruleset-batch.mjs`（`oxlint.parity.config.mjs` 已顶到 900 行硬闸，
按职责把「纯数据 + 读数」这一批拆出去，与 `scripts/lib/store-selector-hooks.mjs` 同一条出口），
配置里只 `import` 一行引用。

### 4.2 有存量（35 条 / 9014 处 / 2042 份，已随 #6455 抬成判决项 + 按文件挂账）

根目录 `--type-aware` 探针，面 = `src tests scripts e2e tools .storybook` + 根级 `*.config.*`。
**探针配置必须放在仓库根**：override 的 `files` 按配置文件所在目录解析，放在 `.tmp/` 里只会扫到 `.tmp/` 自己
—— 第一版读数就是这么错的（「0 命中」其实是「没扫到」，同 #5578 的「少扫一份就退 2」）。

**状态：已开。** 35 条规则本体已进判决面 `rules:`（值照抄预设、severity 抬到 error），存量在
`overrides[]` 里按**逐字文件路径**挂账 —— 新增文件不继承豁免，新代码必须遵守。
规则本体与逐文件名单同一份出处：`scripts/lib/oxlint-full-ruleset-stock.mjs` +
`scripts/lib/oxlint-full-ruleset-stock/`（一条规则一份 `{ 路径: 处数 }`，超 380 行按份切，
只为守住 `max-lines` 400 行的硬口径）。**逐文件明细只放那里，本文不抄第二份**：
3500+ 行的表与模块重复，两次维护必然漂移；本文记的是逐条读数、批次与状态。

读数（2026-12-10，合并 `af6c16aeb` 后重测；比 #6444 那份多 74 处 / 11 份，是这之间合入的提交带的）：

| 批  | 规则                                                | 处数     | 份数                                   | 清账形状                                        |
| --- | --------------------------------------------------- | -------- | -------------------------------------- | ----------------------------------------------- |
| A   | `no-implicit-coercion`                              | 1        | 1                                      | 改写处，选项 `allow: ["!!"]` 照抄预设           |
| A   | `import/export`                                     | 2        | 1                                      | 补缺失导出                                      |
| A   | `react/no-clone-element`                            | 2        | 2                                      | 换 cloneElement 的写法                          |
| A   | `react/no-danger`                                   | 3        | 3                                      | 拆 dangerouslySetInnerHTML                      |
| A   | `react/purity`                                      | 3        | 2                                      | React Compiler 纯净性                           |
| A   | `no-alert`                                          | 4        | 3                                      | 换应用内弹窗                                    |
| A   | `no-eval`                                           | 4        | 4                                      | 见下面的读数口径（`window.eval`，属刻意用法）   |
| A   | `typescript/no-invalid-void-type`                   | 4        | 3                                      | 换 `void` 的用法                                |
| A   | `unicorn/no-document-cookie`                        | 4        | 3                                      | 换 storage / 服务端                             |
| A   | `default-case`                                      | 6        | 5                                      | 补 default 分支                                 |
| A   | `max-classes-per-file`                              | 6        | 6                                      | 拆文件                                          |
| A   | `import/no-cycle`                                   | 8        | 7                                      | 断环（类型下沉/懒加载）                         |
| A   | `react/globals`                                     | 9        | 8                                      | React Compiler 全局引用                         |
| A   | `react/immutability`                                | 9        | 5                                      | React Compiler 不可变                           |
| A   | `no-script-url`                                     | 12       | 7                                      | 换 `javascript:` 链接                           |
| A   | `no-param-reassign`                                 | 18       | 6                                      | 改局部变量                                      |
| A   | `react/button-has-type`                             | 19       | 8                                      | 补 `type`                                       |
| A   | `react/rule-suppression`                            | 20       | 16                                     | 清 `oxlint-disable` 写法（#3438 同族）          |
| A   | `unicorn/no-process-exit`                           | 26       | 19                                     | 换退出通道                                      |
| B   | `typescript/use-unknown-in-catch-callback-variable` | 36       | 33                                     | 回调参数 `unknown`                              |
| B   | `typescript/no-dynamic-delete`                      | 63       | 41                                     | 换 `delete` 的写法                              |
| B   | `typescript/promise-function-async`                 | 120      | 82                                     | 逐处判断（选项 `checkArrowFunctions:false`）    |
| B   | `max-depth`                                         | 127      | 45                                     | 拆函数（阈值 4）                                |
| B   | `no-underscore-dangle`                              | 156      | 58                                     | 改名 / 收窄（allow 表照抄预设）                 |
| B   | `no-shadow`                                         | 184      | 110                                    | 改名                                            |
| C   | `max-lines`                                         | 295      | 295                                    | 拆文件（阈值 400，skipBlankLines/skipComments） |
| C   | `typescript/no-var-requires`                        | 352      | 112                                    | 换 import                                       |
| C   | `max-nested-callbacks`                              | 389      | 102                                    | 拆回调（阈值 3）                                |
| C   | `curly`                                             | 452      | 121                                    | 补花括号（`--fix` 可吃大半）                    |
| C   | `typescript/array-type`                             | 488      | 117                                    | `T[]` → `Array<T>`（预设口径 generic）          |
| D   | `unicorn/filename-case`                             | 684      | 684                                    | 改文件名（kebab-case，纯 rename）               |
| D   | `react/function-component-definition`               | 1100     | 604                                    | 组件声明改箭头函数（预设口径）                  |
| D   | `no-console`                                        | 1178     | 192                                    | 换 logger / 删调试输出                          |
| D   | `typescript/no-unnecessary-condition`               | 1509     | 550                                    | 删多余判断（类型感知，选项照抄预设）            |
| D   | `typescript/no-non-null-assertion`                  | 1721     | 291                                    | 换可选链 / 收窄                                 |
| —   | **合计 35 条**                                      | **9014** | **3546**（按规则计）/ **2042**（去重） | —                                               |

**读数口径的两个坑**（都踩过，记下来）：

1. `no-eval` 的 4 处全在 splash 用例里 `window.eval(...)`：只有探针**声明了 `window` 全局**
   （`globals: { window: "readonly" }`，与判决面 TS 档同口径）才出信号，不声明会读成 0 处 ——
   「0 命中」于是成了「没扫到」。`typescript/no-unnecessary-condition` 的
   `allowConstantLoopConditions` 与 `react/function-component-definition` 的 `arrow-function`
   同理：选项漏抄，读数就不是同一件事。
2. 挂账名单是逐字路径，但 oxlint 的 `overrides[].files` 是 **glob**：`[...path]` / `[id]` 里的
   方括号会被当成字符类，那份文件直接漏出判决面（实测：`src/app/api/generated/[...path]/route.ts`
   照旧报 `no-unnecessary-condition`）。模块里统一转 `[[]` / `[]]` 再交给配置。

**判据不是探针自报，是判决口本身**（2026-12-10 实测）：

- `pnpm lint`（全仓 `--type-aware --deny-warnings`，面与 CI 逐字一致）**exit 0**，45s；
- 把挂账块整批摘掉再扫 → **35 条 / 9014 处 / 逐文件处数与上表逐条相等**（挂账既没多也没漏，
  且 35 条都真的在判 —— 不是「写了一个不存在的规则名」的假绿）；
- 正控：新建一份 `console.log` + `v!.a` 的文件 → 当场报 `eslint(no-console)` +
  `typescript(no-non-null-assertion)` 两条。

**清账进度（2026-12-11，A 批第一块）**：7 条纯语法类已清 —— `no-implicit-coercion` 1、
`import/export` 2、`default-case` 6、`react/button-has-type` 19、`no-script-url` 12、
`typescript/no-invalid-void-type` 4、`unicorn/no-document-cookie` 4（合计 48 处）。这 7 条已从
挂账名单里摘掉（模块删除、`fullRulesetStock` 少 7 行），**规则本体仍留在 `rules:` 上判新代码**，
并同批登记进「已清零规则集」闸（`check-oxlint-zero-rules.mjs` 的 ZERO_RULES，35 → 28 条待清）。
`no-script-url` 的 12 处是测试夹具（`javascript:` 就是被测对象），按台账禁用形态逐行写了理由。

**清账进度（2026-12-11，A 批第二块：5 条 / 36 处）**：`no-param-reassign` 18（真改写：游标函数改
局部 `let i`、`argv` / `verdict` / `options` / `tooltip` 的归一化结果落局部常量）；`react/no-danger` 3
（三处 `dangerouslySetInnerHTML` 收成 `src/components/ui/trusted-html.tsx` 的**唯一注入点**，
消毒器出处写在那个文件头）；`no-eval` 4（splash 用例的 `window.eval` 收成
`tests/helpers/page-script.ts` 的一处台账禁用 + 四份用例共用）；`react/no-clone-element` 2、
`react/globals` 9（前者是「把 prop 合并进任意子元素」的 API 形态、后者全是测试探针把
controller / setter 挂到模块作用域 —— 两族都逐行台账禁用，理由写在调用点，不假装改写）。
A 批至此清 12 条 / 84 处，余 23 条（A 批还剩 7 条：`no-alert` 4、`react/purity` 3、
`max-classes-per-file` 6、`import/no-cycle` 8、`react/immutability` 9、
`react/rule-suppression` 20、`unicorn/no-process-exit` 26）。

**清账进度（2026-12-11，A 批第四块：`react/purity` 3 + `react/immutability` 9，零台账禁用）**：
两族都是 React Compiler 语义，改法只有一条口径 —— **渲染期只读、提交之后才写**。
`react/purity`：`WorkflowVersionsTab` 的 `new Date()` 与队列的「今天零点」改挂载时 `useState`
初始化；`queueStats(buckets, new Date())` 改吃同一个零点对象。`react/immutability`：
`seededFor` 这把 ref 只留在持有它的 `use-workflow-io` 里，下游（回调簇 / 生成面板）改收
`resetSeededFor()` 函数；两处「缓存上一版结果」的 holder 从 `useState` 对象搬到模块级
WeakMap（按实例令牌分桶），读仍在渲染期、写挪到 effect；`UseRfTableWriters.test` 的观测棚
改成 `onReady` 回传，不再由子组件写父级的 `sink.current`。挂账 23 → **21 条**。

**清账进度（2026-12-11，A 批第五块：`import/no-cycle` 8 + `no-alert` 4，零台账禁用）**：
三处环各拆一个**叶子模块**（拆法都是「共享的那一小块下沉，入口原样转出」，调用方导入路径不变）——
`executable-resolve.ts` 不再转出 pnpm 那一族（`export … from` 本身就是一条 import，正是环的那半边），
四条宿主改直接 import `pnpm-resolve.ts`；`affected-launch-spawn` 要的 `SAFE_ARGV_BUDGET` 下沉成
`affected-argv-budget.mjs`；`freshness-ledger` 与 `freshness-ledger-sync` 互引的四样（档登记 / 谁在写）
下沉成 `freshness-track.mjs`。`no-alert` 4 处全换真弹窗：队列批量取消走 `ui/confirm-dialog`、
「移到第几位」新增 `QueueMoveToPositionDialog`（`ui/dialog` + `ui/input`）、工具台（无框架单页）
用 `<dialog>` + 一个 `confirmAction()` 小件替掉两处阻塞 `confirm()`。挂账 21 → **19 条**。

**清账进度（2026-12-11，A 批第六块：`unicorn/no-process-exit` 26 处）**：21 处改成
`process.exitCode = …` / `return`（顶层 main 守卫、函数内早退、`.catch` 里判红三形），4 处留
**带理由的台账禁用** —— `launcher-core/misc-ops.mjs` 的收尾（launcher 手上握着子进程 / 服务器句柄，
`exitCode` 可能永远排不空）、`tools/toolbox/server.ts` 的关闭回调与 3s 兜底（常驻服务，等的正是
「排不空」那一天）、`ship/ship-title.mjs` 的标题不合规（返回值就是标题本身，没有「失败」可交回上层，
`throw` 会把给人读的提示换成栈、`exitCode` 会让它拿坏标题继续建 PR）。两条源码形状用例跟着改
（`process.exit(main())` → `process.exitCode = main()`；`app-port-vectors` 的判红出口 → `return 1`），
拦的语义没变。挂账 19 → **18 条**。

**清账进度（2026-12-11，A 批第七块：`max-classes-per-file` 余下 2 份仓储）**：两个仓储文件按
「一文件一类 + 入口原样转出」拆完 —— `repository-film.ts` → `repository-film-project` /
`repository-film-shot`；`repository-user.ts` → `repository-user-account` / `repository-llm-config` /
`repository-remote-model` / `repository-llm-provider` / `repository-llm-settings`（跨两张表的
`saveLlmSettings` 天然跨仓储，单独一份）。入口文件变 barrel，调用方导入路径零改动；
`repository.test.ts` 91 条与 `src/lib/llm` 378 条用例照绿。**本规则 6 份全清**。

**清账进度（2026-12-11，A 批收官：`react/rule-suppression` 20 处）**：20 处**全是**
`oxlint-disable-next-line react/exhaustive-deps`，处置分三档，零禁用：

1. **补进依赖（12 处）**：它们省略的都是稳定引用 —— `patch`（父级 `useCallback([id, setNodes])`）、
   `applyProduction`（`useCallback([applyDraft, setDraftCache])`）、`fetchDetail` / `updateStack`、
   `useState` setter、store 句柄（`viewerApi` / `rgthreeApi`）、`activeSeedKey`（`workflowId|mode`
   的派生串）、测试里的收集数组。稳定引用写进依赖**不改变触发时机**。
2. **改走「挂载时那份」ref（4 处）**：`useWorkshopTaskRecovery` / `useWorkshopDraftRestore` /
   `useCanvasHydration` / `useModelLibrary` 的挂载一次性 effect —— 语义就是「用挂载那一刻的
   回调」，收进 `useRef` 初值比塞进依赖更贴语义（塞进去会变成「回调换了就再跑一次」）。
3. **改走「最新值」ref（5 处）**：`ModelTestView` ×2、`ReviewVerdictDialogButton`、
   `AdapterNav`、`graph-derivation`、`ShotReviewDialog` —— 触发点固定（`pendingReprint` /
   `open` / `q` / `detail`），而 controller / `groups` / `workflowId` 逐渲染换引用；用
   「提交后同步的最新值 ref」承接，触发时机不变。

顺带两个真修正：`useDebouncedLoader` 的动态长度依赖数组（`[...deps]`）换成调用处拼的
`depsKey`；`GlobalStepLogPanel` 的 `useMemo` 三条「重算触发器」作为快照参数交给
`listCachedTaskIds`（判据因此看得见它们参与计算）。

**发现的一件事（值得记）**：去掉 suppression 之后，同一文件里**被静默跳过的 React Compiler
规则**开始报错了 —— `GlobalStepLogPanel` 的 `setViewTaskId(activeTaskId)`（`react/set-state-in-effect`）
就是之前被 suppression「顺带豁免」掉的。它改成渲染期「由 props 派生 state」的官方形态
（同组件条件 setState ＋ 保留 `viewTaskId ?? activeTaskId` 的派生）。也就是说
`react/rule-suppression` 清账不是删注释，是**把整块之前看不见的判据面打开了**。

A 批至此：19 条规则全清（160 处），`max-classes-per-file` 6 份全清。

**清账进度（2026-12-12，B 批第一块：两条小件清 88 处、余 11 处）**：

- `typescript/no-dynamic-delete` **53 / 63 处** → `Reflect.deleteProperty(obj, key)`（规则文档给的替代
  形态，语义逐字等价；仓内已有先例）。唯一注意点：`(globalThis as X)[KEY]` 这种外层断言要去掉，
  否则 Reflect 收到的是一个「值」而不是对象。余下 **10 处**全在 **R5 收缩棘轮**文件里
  （`WorkflowStores` 2、`WorkflowLibraryList` 2、`use-custom-nodes-settings` 1、`use-workflow-actions` 1、
  `ShotStudio` / `VideoStudio` / `raw-overrides` / `workflow-param-mapping` 各 1）—— 那些文件 >500 行，
  碰一次就得再缩 30 行，和 `max-lines` 拆文件是同一件事，留给 C 批。
- `typescript/use-unknown-in-catch-callback-variable` **35 / 36 处** → 拒绝回调参数标 `unknown`：
  TS 侧直接写 `(error: unknown)`（体内按 `instanceof Error` / `isPlainRecord` / `isRecord` 收窄）；
  `.mjs` / `.cjs` 无类型注解，改用 **JSDoc `@param {unknown}`**（`async (error)` 上那一行内联注释
  不算参数类型，得挂到 `catch(` 的参数位置上）。余下 **1 处**在 `scripts/dev-launcher.mjs`：那份脚本
  已顶 `scripts/**` 900 行硬闸（899/900），JSDoc 会把 `.catch` 的参数挤成多行、必然越线 —— 与
  「拆 launcher」同一件事。
  顺带把 5 份 tRPC 用例各自的 `codeOf` / `envelope` 收进 `tests/helpers/trpc.ts` 的 `trpcErrorCode`
  （原来 5 份拷贝都在用手写 `(error: { code?: string })` 硬读字段）；`fetch-daily-shell.test.ts` 三个
  「期望抛错」用例加了一处 `expectError(unknown): Error` 收窄小件。
- 顺带抽了 `src/lib/omit-key.ts`：6 处「从 Record 摘掉一个键」原在 `setState` 的函数式
  updater 里，`Reflect.deleteProperty(...)` 作**裸调用语句**会被 `check-react-updater-purity`
  拦下（updater 必须纯函数、不许副作用调用语句）。收成 `omitKey(prev, key)` 后 updater 是
  返回表达式，两个判据同时成立；语义仍是「入参不动 + 浅拷贝去掉该键」。
- 两条规则**暂不进**「已清零规则集」闸（没清完），残余名单留在挂账模块里、各写清为什么卡住。

**清账进度（2026-12-12，B 批第二块：`max-depth` 12 处 / 12 份）**：只做「深度 5」（超标一层）
且不受 R5 收缩棘轮约束的文件 —— 判据（126 处 / 44 份）里深度 6–8 的 13 份、以及 >500 行的
文件留给拆文件那一批。改法只有三条：

- **抽内层函数**（多数）：`bareCallProblems`（updater-purity）、`r1Problem`（file-structure）、
  `grewEntries`（scripts-typecheck）、`resolveEntryFromTag`（screen-inventory）、`changedRow`
  （lock-diff）、`collectFsWriteBindings`（idempotency-scan）、`logShallowReadFailure`
  （mirror-hosted-await）、`mergeStateVerdict`（ship-preflight）、`recordNodeSample`（a11y 用例）、
  `countTableRows`（db-schema-state）、`staleEntryLine`（freshness-ledger）。
- **合并条件**：`use-task-step-log-stream` 的失败日志行与外层 `error` 判据并成一句，
  再用 `FAILURE_STATUSES` 常量替掉三连 `||`。
- 逐处跑 `--type-aware` 探针复核；抽出来的函数一律保留原判据字面（只挪位置，不改语义）。

余 **114 处 / 32 份**。同批确认 `no-shadow` 没有因为这次重构冒出新的（探针逐文件比对账）。

**清账进度（2026-12-12，B 批第三块：`no-shadow` 50 处 / 33 份）**：只动 ≤500 行的文件（>500 行的
一动就撞 R5「本次须净瘦 30 行」，那些归拆文件批）。三类形态：

- **`setState` 函数式 updater 的回调参数与外层同名**（`prev => prev.map(prev => …)`）：
  内层改 `item` / `shot`，语义逐字等价。
- **`map` / `filter` / `find` 回调参数遮蔽同名集合或常量**（`list.map((list) =>`、
  `presets.find((preset) =>`、`modelTagLib.filter((modelTagLib) =>`）：回调参数换成
  `row` / `option` / `tag`，被遮蔽的那一侧保持原样。
- **`vi.hoisted` 工厂里的局部名与外层解构同名**（`const { holders } = vi.hoisted(() => { const holders = … })`）：
  工厂内改名、返回值键保持原名，导出面不变。

顺带修一处**真缺陷**（不是改名）：`use-dev-server-liveness.ts` 的
`isPreviousRunExit(record, probe.currentRunId)` 里的 `probe` 一直指**被遮蔽的局部 fetch 结果**
（外层还有一个 `probe` 是探活 useCallback）—— 改名后这句话才第一次说清楚它读的是谁。

余 **134 处 / 77 份**；其中 110 处在 >500 行文件里。

**清账进度（2026-12-12，拆文件第一刀：`reaper.ts` 837 → 三份）**：这是「R5 是 B 批硬边界」
那条结论的第一次正面处理 —— 凡在 >500 行的文件里改名/抽函数，都要同笔净瘦 30 行，
所以只能连拆一起做。拆法与收益：

- `reaper-core.ts`（296 行）：依赖注入接缝（`configureReaper` / `resolveTaskRepo`）、
  tick 常量、`reaperState`（globalThis 单例）、`claimTerminal` / `queueEntries` /
  `isTaskClaimedInProcess` / `comfyHasActiveWorkflow` —— 三份共用。
- `reaper-running.ts`（368 行）：RUNNING 侧对账 sweeper。原内联 72 行的「查 /history → 判」
  抽成 `historyVerdict` / `verdictFromHistory` / `verdictWhenMissing` / `promptStillQueued`
  四个小件，主循环只剩两句分派（`handleNoPromptIdRow` / `handleRunningRow`）。
- `reaper.ts`（363 行）：两条 QUEUED sweeper + 生命周期；公开面原样 re-export，
  调用方（`instrumentation.ts` / `executor-host` 的注入链）零改动。

收益：`max-depth` 在 `reaper.ts` 的 **13 处全清**（现 0）；`max-lines` 那条（837 行）消失；
`no-underscore-dangle` 的 2 处（`__comfyReaper_v2`）随 globalThis 键搬到 `reaper-core.ts`，
名单跟着改路径；`no-shadow` 的 1 处随拆分消失。三条规则的**判据与文案逐字未改**。

**清账进度（2026-12-12，拆文件第二刀：`server/film/orchestrator.ts` 885 → 四份 + 入口）**：
同一套口径的第二刀。切法按**职责**（不是按行数硬砍）：入口类型 → 分镜解析 → 建片 → 单镜生成 →
入口只留起跑/取消。

- `film-types.ts`（71 行）：`FilmShotInput` / `CreateFilmInput` 两张输入契约，叶子模块零运行期 import。
- `film-script.ts`（128 行）：「剧本 → 镜头提示词列表」——LLM 结构化解析、离线兜底（复用工坊
  `parseIdeaToScenes`）、机位关键词拼装。顺带清掉 `no-shadow` 那 1 处（`.map((expanded) =>`
  的回调参数遮蔽外层 `expanded`）。
- `film-create.ts`（384 行）：两条建片入口（剧本自解析 / 统一项目镜头）+ 唯一落库点
  `persistFilmWithShots` + 选型留痕 `selectionFor`。`CreateFilmFromProjectInput` 随入口放在这里。
- `film-shot.ts`（163 行）：单镜生成 `generateVideoShot`（首帧决策链：机位覆盖末帧 → 跨镜尾帧 →
  定稿图 → 本地合成；两条通道：口型 API / 工作流库图生视频）。
- `orchestrator.ts`（204 行）：只剩 `startFilm` / `cancelFilm` 两条生命周期 + 公开面原样转出
  （`createFilm` / `createFilmFromProject` / 三张类型 / `resumeStalledFilms`）——调用方导入路径零改动。

收益：`max-lines` 那条（885 行）消失；`no-shadow` 那 1 处清掉；`typescript/no-unnecessary-condition`
在 `orchestrator.ts` 的 1 处（`shot.characterIds ?? []`）随行搬到 `film-create.ts`，
判据说「类型写了必有」而数据是外部 JSON，所以保留守卫 + 行内禁用 + 写清理由，挂账行随之从
`no-unnecessary-condition-p2` 摘掉。三条规则的判据与文案逐字未改。

**清账进度（2026-12-12，拆文件第三刀：`lib/comfyui/workflow-detail-raw-inputs.ts` 733 → 三份）**：
同一套「按职责切 + 入口转出」的口径。切法：

- `workflow-detail-raw-inputs.ts`（121 行）：`buildRawInputs` 只剩装配 —— 尺寸表一趟、
  逐节点调 `entriesForNode`、最后调富化；公开面仍从这里出（`workflow-detail-raw.ts` 的
  re-export 不动）。
- `workflow-detail-raw-node-entries.ts`（358 行）：单节点的四段 —— 旧配对（兜底）、
  顺序表配对、逐输入成条目（widget 值 / multiline / 作者名回填）、LoadImage 预览条目。
- `workflow-detail-raw-proxy.ts`（428 行）：子图封装的 `proxyWidgets` 富化 +
  边界 pin 作者名表 + 两条判据（`isUuidLikeClassType` / `isWrapperAliasSlot`）；
  内联的两段（内部节点建索引、COMBO 候选那一趟）抽成模块级函数。

收益：`max-depth` 在该文件的 **6 处全清**；`max-lines` 那条（733 行）消失；`no-shadow` 的
1 处（`list.some((list) => …)`）随拆分消失。`no-unnecessary-condition` 的 13 处与
`no-underscore-dangle` 的 9 处**随行搬到新路径**（判据与总数不变，挂账名单改路径：
13 → 1 + 3 + 9）。

**清账进度（2026-12-12，拆文件第四刀：`server/film/compose-film.ts` 623 → 三份）**：

- `compose-ffmpeg.ts`（95 行）：ffmpeg 可用性探测（正结果长期有效、负结果 30s TTL）、
  stderr 尾部收集器、带超时与杀进程的唯一执行入口 `runFFmpeg`。
- `compose-project-sync.ts`（87 行）：合成完成后的回写 —— 逐镜 `clipUrl` / `clipStatus`
  与 `progress` 的阶段推进，读-改-写收在同一把 per-project 内容写锁里。
- `compose-film.ts`（477 行）：只剩 `composeFilm` 编排（抢占、失败镜头告知、连续性 /
  五锚提示、逐镜拼接、字幕、自检、落盘）与两个参数解析小件；公开面原样转出，
  `film-watch` 与两份用例的导入路径不变。

收益：`max-lines` 那条（623 行）消失；`no-shadow` 的 1 处（`for (const fs of filmShots)`
遮蔽顶层 `fs` 导入 → 改 `shotClip`）消失。`no-underscore-dangle` 的 2 处（`_ffmpegOk` /
`_ffmpegProbedAt`）与 `promise-function-async` 的 1 处（`runFFmpeg` 返回 Promise 但不是
async —— 它把 spawn 的 close 事件包成 Promise，写 async 反而要多一层）随代码搬到
`compose-ffmpeg.ts`，名单改路径、总数不变。

**清账进度（2026-12-12，拆文件第五刀：`CustomNodesSettings/hooks/use-custom-nodes-settings.ts` 851 → 三份 + 入口）**：

- `custom-nodes-stream-guards.ts`（147 行）：两条流的**形状守卫**（`isSettingsStreamEvent` /
  `isParseStreamEvent`）与 blob 解析（`isSettingsResp` / `parseSettingsBlob`）—— 全是纯函数。
- `custom-nodes-stream.ts`（209 行）：两条流的**读取器**（`consumeSettingsStream` /
  `consumeParseStream`）。parse 流那段的四层嵌套靠两件东西降下来：`abortNow()`（把「已中止 ⇒
  关流并答 true」收成函数，顺带让类型感知判据不再把后续 `signal.aborted` 读成恒假）与
  `applyParseEvent()`（一行事件的应用，含 done 的收尾）。
- `custom-nodes-blocks.ts`（63 行）：`ParentBlock` 契约 + 按父目录分组与跨父合计两段纯派生。
- `use-custom-nodes-settings.ts`（484 行）：只剩 hook 本体；`ParentBlock` 与
  `consumeParseStream` 原样转出，`use-parse-actions` 与两份用例的导入路径不变。

收益：`max-depth` 1 处、`max-lines` 1 条、`no-underscore-dangle` 2 处（`console_` / `setError_`
改名）、`no-unnecessary-condition` **9 处**全部清掉（`manifest.nodes ?? {}` 直接读、`!signal.aborted`
经 `aborted()` 读一次）。后者一次清 9 处是本轮单笔最大：原来那 9 处挂在这份文件上，搬进新文件就
不再享有逐字路径豁免，于是顺带修完。

**清账进度（2026-12-13，拆文件第六刀：`app/api/custom-nodes/route.ts` 780 → 三份 + 入口）**：

- `custom-nodes-paths.ts`（71 行）：两条扫描根的推导（ComfyUI 安装根 → `custom_nodes` /
  `workflows`，`.env` 变量只是兼容覆盖）、路径归一化键、`绝对路径 → 摘要包` 映射、报告文件路径。
- `custom-nodes-discover.ts`（288 行）：子包发现的两条通道（一次性 / 流式）+ 共用短缓存。
- `custom-nodes-stream-parse.ts`（220 行）：流式解析响应（NDJSON + 看门狗整树回收）。
- `route.ts`（234 行）：只剩 `GET` / `buildGetResponse` / `POST` 的编排。

收益：`max-lines`、`no-non-null-assertion`、`no-shadow`、`promise-function-async` 四条在
`route.ts` 的挂账**全部变成死条目**（随拆分消失），逐条删除；`no-unnecessary-condition` 3 → 1
（剩下的那处是 `buildGetResponse` 里的缓存判定，仍在挂账名单上）。

另有两处必须在落位时一次改完的判据交互：

- **局部 `let` 的字面量收窄**：`let resolved = false` 在 `spawn` 的 error / close 两个回调里
  跨闭包读写，TS 仍把它一路收窄成字面量 `false`，`no-unnecessary-condition` 于是把守卫读成
  恒真；加 `: boolean` 又会撞 `no-inferrable-types`。收进一个对象（`{ resolved: false }` /
  `{ handedOff: false }` / `{ closed: false }`）两头都不触发，语义一字不变。
- **同函数体里重复判同一个标志**：`if (handedOff || closed) return;` 之后再 `if (closed)`，
  后者是真冗余（同步段内不会再被置真），直接把那一句删掉而不是留一个假的「防御」。

**清账进度（2026-12-13，拆文件第七刀：`workshop/CharacterDesigner.tsx` 743 → 三份）**：

- `CharacterDesignerParts.tsx`（182 行）：三件纯展示件（LoRA 绑定块 / 角色列表行 / 字段壳）
  - 两条属性字符串小工具（`splitAttr` / `joinAttr` / `attrSet`）。
- `CharacterCardEditor.tsx`（237 行）：角色卡编辑面板（纯展示 + 回调，不取数不写库）。
- `CharacterDesigner.tsx`（381 行）：只剩编排 —— 选中态、生成 / 提取两条流程、增删动作。

四条挂账随拆分**归零**：`max-lines` 1、`no-shadow` 1（`styles.find((style) => …)` 回调遮蔽外层
`style`，改 `candidate`）、`no-unnecessary-condition` 3（列表摘要的 `?.trim() ?? ""` 改成
「先滤空再 trim」；卡编辑的 `styleTags ?? []` 是对旧项目数据的兜底，留守卫 + 行内理由）、
`function-component-definition` **5**（五件组件一律转箭头函数 —— 新文件不享有逐字路径豁免，
这一条不被转就当场红）。`filename-case` 给两份新文件各登记 1 处（与 `CharacterDesigner.tsx`
同一条裁决：R1 要 PascalCase、`filename-case` 要 kebab，两者互斥）。

另有一处**跨文件的登记跟着搬**：`CharacterCardEditor` 的「AI 润色按钮选中态底」原本在
`scripts/gates/brand-soft-surface-uses.cjs` 的 `MARK_FILES` 里按 `CharacterDesigner.tsx` 登记，
代码搬走后登记必须跟着改路径，否则品牌浅底闸当场红。

**清账进度（2026-12-13，拆文件第八刀：`comfyui/lifecycle-launch.ts` 894 → 四份 + 入口）**：

- `lifecycle-launch-types.ts`（83 行）：三张契约（`EnsureResult` / `LaunchHost` / `EnsureCtx`）
  与两个保活节拍常量。为什么要独立一份：它们被主文件、保活拉起、保活监督器三方同时引用，
  留在主文件里会形成 `launch ⇄ keepalive-*` 的导入环（§12.7 只看 AST 有没有 import 边）。
- `lifecycle-launch-cpu.ts`（97 行）：CPU 档位的两件施加（拿到 PID 就施加 / 保活路径按
  `main.py` 反查 + 有界重试）。
- `lifecycle-keepalive-launch.ts`（294 行）：保活模式拉起（脱离进程树 + 端口实探 + 判死）。
- `lifecycle-keepalive-watch.ts`（121 行）：保活会话的退出监督器（globalThis 单例）。
- `lifecycle-launch.ts`（364 行）：只剩 `runEnsureLaunch` / `waitForExistingInstanceReady` /
  `launchBoundMode` / `probeChildReady`，公开面原样转出。

挂账变化：`max-lines` 1 → 0；`no-unnecessary-condition` **5 → 0**（三处 `== null` 三态归一、
一处跨闭包 `portConflict` 收进对象、一处外部设置文件的 `??` 留守卫 + 理由）；
`no-underscore-dangle` 3 处随 `__comfyKeepAliveWatch_v1` 搬到 `lifecycle-keepalive-watch.ts`
（处数不变、只改路径）。

另有两处必须在落位时改完的判据：

- **`ui-primitives` 的 P42**（错误文案的「动作前缀」）：整份文件只要用了 `errorText(`
  就自动合规，而新拆出的两份里各有手拼的前缀 —— 换 `errorText(...)` 后一次消掉。
- **`curly` / `no-inferrable-types` / `no-unnecessary-condition` 的三方拉扯**：
  `let x = false`（字面量收窄 → 判据读成恒假）、`let x: boolean = false`
  （撞 no-inferrable-types）、`x == null`（撞 eqeqeq）—— 收进对象属性，或把三态先归一成
  `const deadlineMs: number | null`。

**清账进度（2026-12-14，拆文件第九刀：`comfyui/lifecycle.ts` 887 → 三份 + 入口）**：

- `lifecycle-types.ts`（27 行）：`ComfyUiStatus` / `EnsureResult` 两张契约（状态派生与拉起编排共用，
  留在主文件里会成环）。
- `lifecycle-state.ts`（215 行）：**进程内状态簿** —— globalThis 上的 `st` 单例、四个时间窗口常量、
  状态缓存，以及「标记 / 读取 / 清除」那一族小函数（它们都是对 `st` 的一次读写）。
- `lifecycle-status.ts`（225 行）：状态派生与探测一条链（`probeComfyUi` → `computeComfyUiStatus`
  → `deriveAndLatch` → `getComfyUiStatus`，含 TTL 缓存与瞬时态覆盖）。
- `lifecycle.ts`（499 行）：`stopComfyUiProcess` / `ensureComfyUiReady` / `startOnce` /
  `openComfyUi`；公开面原样转出（`executor-ws`、`app/api/comfy/ensure` 与两份用例的导入路径不变）。

挂账：`max-lines` 1 → 0；`no-unnecessary-condition` 1 → 0（外部设置文件的 `comfyuiPath ?? ""`
留守卫 + 理由）；`no-underscore-dangle` 4 处随两个 globalThis 键搬到 `lifecycle-state.ts`（只改路径）。

本刀的一处结构性注意：`LaunchHost` 是**宿主注入契约**，拆出状态簿后 `ensureComfyUiReady` 组装
host 时必须显式交出 `st` 与 `clearComfyStopping` —— 它们不再是同文件内的闭包变量。

**清账进度（2026-12-14，拆文件第十刀：`server/api/routers/llm.ts` 887 → 一份契约 + 三块过程 + 装配）**：

- `llm-schemas.ts`（254 行）：zod 入参契约（供应商 / 模型 / 模式契约 / 适配器）、两个视图投影
  （`providerView` / `modelView`）、供应商与模型全量清单读取（`readProviderState`），以及
  「读整份 → 合并 → 整份写回」的按模型名互斥。
- `llm-router-config.ts`（132 行）：`configGet` / `chatTest` / `configSave`。
- `llm-router-providers.ts`（206 行）：`providersGet` / `provider*` / `model*` 八个过程。
- `llm-router-workshop.ts`（355 行）：`modeContracts*` 三过程 + `workshopAdapters*` 七个过程。
- `llm.ts`（19 行）：只剩 `createTRPCRouter({ ...三块 })` 的装配。

挂账：`max-lines` 1 → 0；`no-unnecessary-condition` **3 → 0**（其中两处是三表达式写成
`(x.trim() ?? "")` —— `trim()` 不可能返回 null，真正需要的是 `(x ?? "").trim()`；
第三处是旧模型行缺 `capabilities` 键的读侧兜底，留守卫 + 理由）。

**清账进度（2026-12-14，拆文件第十一刀：`comfyui/workflow-detail.ts` 868 → 三份）**：

- `workflow-detail-model.ts`（173 行）：下发形状（`WorkflowDetailFull` 一族）与「把库里那一列
  JSON 读成它」的四个小件（形状判别 / 解析 / 必须解析 / 位置列解析）。纯数据、无 IO。
- `workflow-detail-json.ts`（345 行）：详情 JSON 的构建（300 多行的转换，只被 `buildWorkflowDetailFull`
  调一次、返回字符串）。
- `workflow-detail.ts`（379 行）：缓存失效、节点类收集、`buildWorkflowDetailFull` / `buildSubgraphDetail`；
  公开面原样转出。

挂账：`max-lines` 1 → 0；`no-unnecessary-condition` **4 → 0**（`raw.nodes` / `definitions.subgraphs`
已在收窄处保证非空，去掉 `?.`；一处 `!n ||` 的恒假判断删掉）；`no-underscore-dangle` 1 处
（ComfyUI 导出格式的 `_meta` 字段名）随 JSON 构建件改路径。

两处**跟着代码走的登记**：`theme-colors` 的豁免表里「自定义节点类别色兜底 `#3b3b3b`」按旧路径登记，
代码搬进 `workflow-detail-json.ts` 后要改路径，否则判据报「豁免一处都没命中（负债）」。

**清账进度（2026-12-14，拆文件第十二刀：`media/size-presets.ts` 821 → 两份（barrel 化））**：

- `size-presets-core.ts`（394 行）：场景 / 比例档 / 分辨率表的类型与默认值、
  「比例 · 像素 · 倍数」纯换算、以及预设表的校验 / 合并 / 默认值解析。
- `size-presets-spec.ts`（436 行）：`SizeSpec` 这条尺寸表达自身的规范化、派生与边界翻译。
- `size-presets.ts`（37 行）：只剩 `export *` 的两行 barrel + 已有的 `size-presets-clarity` 转出
  （**先例就是本文件上一轮拆 clarity 时立的规矩**：拆出去的那份原样 re-export，调用点不改）。

挂账：`max-lines` 1 → 0；`no-shadow` **2 → 0**；`no-unnecessary-condition` **2 → 0**（两处
`table[scene]?.[…]` 是「用户可编辑的表可能缺场景键」的运行期事实，留守卫 + 行内理由）。

**清账进度（2026-12-14，拆文件第十三刀：`workflow/workflow-param-mapping.ts` 791 → 三份 + barrel）**：

- `workflow-param-mapping-entries.ts`（221 行）：从 `workflowIO` + 模式契约构建条目、
  历史 entryId 的读回。
- `workflow-param-mapping-model.ts`（281 行）：映射的存储形状 / 解析 / 序列化、
  默认连线判定、handle ↔ ioKey 换算。
- `workflow-param-mapping-apply.ts`（266 行）：运行期落值（`workflowInputs` 三元组、
  尺寸复合口、`blocked` 上报）。
- `workflow-param-mapping.ts`（97 行）：barrel + 四张卡片布局常量。

五条挂账**全部归零**：`max-lines` 1、`max-depth` 1（`size-aspect` 的候选缺失上报抽成
`reportBlockedAspectPin`，主循环少一层）、`no-shadow` 1（`for (const target of targets)` 遮蔽
外层 `target`，改 `pin`）、`no-dynamic-delete` 1（`delete manualByMode[mode]` 改
`Reflect.deleteProperty`）、`no-unnecessary-condition` 3（`paramMap` 是 JSON 列，两处 `??`
与一处怪值判断都留守卫 + 行内理由）。

**清账进度（2026-12-14，拆文件第十四刀：`comfyui/executor-finalize.ts` 815 → 四份）**：

- `executor-finalize-deps.ts`（120 行）：依赖注入接缝与三个 lazy 解析。
- `executor-finalize-manifest.ts`（213 行）：成功收口的归档件（`manifest.json` /
  `workflow.json`，北京时间戳 + 产物分类 + 工坊元数据）。
- `executor-finalize-complete.ts`（447 行）：`completeInner` 全流程 + 产物字节读取小件。
- `executor-finalize-failure.ts`（147 行）：`fail` / `finalizeFailure`。
- `executor-finalize.ts`（73 行）：`complete` + 公开面转出。

挂账：`max-lines` 1 → 0；`no-unnecessary-condition` **10 → 0**（DB 模板行的可选字段、
history 回执的 `subfolder`/`type`、`getWorkflowType` 查不到 —— 四类都留守卫 + 行内理由，
其中产物字节读取收成一个 `fetchArtifactBytes` 让口径只有一处）；`no-underscore-dangle` 1 处
（`_runtimeLoggerCache` → `runtimeLoggerCache`，模块级缓存前缀没有语义，改名即可）。

**一处必须处理的环**：`completeInner` 的紧急收口要调 `finalizeFailure`，而主文件又要 import
`completeInner` —— 把 `fail` / `finalizeFailure` 单独成 `-failure` 件，两边都指向它，环即消失。

**清账进度（2026-12-14，B 批：`typescript/array-type` 整件清零）**：

- 口径 `default: "generic"`（预设原值）：全仓 **577 处 / 116 份** `T[]` → `Array<T>`。
- 机械改写用 `oxlint --fix`（只开这一条规则的探针配置）：一轮修平 563 处；嵌套二维会先
  只改内层（`string[][]` → `Array<string>[]`），第二轮收敛到 `Array<Array<string>>`。
- 改写后 `tsc --noEmit` 零报错，全量 lint 零警告；`oxfmt` 跟上长行重排。
- 名单：删 `scripts/lib/oxlint-full-ruleset-stock/array-type.mjs`（117 份逐字路径）与
  `fullRulesetStock` 那一行；`LEDGERED_RULES` 16 → 15；`ZERO_RULES` 补一条。
- 台账：`.gate-executor-ledger.json` 的 `notGates` 摘掉 `array-type.mjs`（数据件已不存在）。

**同批顺带修的三处既有红**（都是前几刀拆文件的跨文件登记漏项，master 上就红、与本次改动无关）：

1. `tests/build-fresh-checkout.test.ts` 原来只读 `reaper.ts` 找两条 sweeper 的 catch 文案 ——
   RUNNING 侧已搬到 `reaper-running.ts`；判据改为读**这一族文件**。
2. `tests/keepalive-watch-singleton.test.ts` 原来只读 `lifecycle-launch.ts` 找
   `__comfyKeepAliveWatch_v1` —— 单例已搬到 `lifecycle-keepalive-watch.ts`；同样改成读整族。
3. `scripts/gates/check-issue-refs.mjs` 的 `git ls-files` 缺 `-c core.quotePath=false`
   （读的是路径，中文/emoji 文件名会被转义 ⇒ 假报「不在检出里」，ISSUE #2272 同一口径）。

**清账进度（2026-12-14，B 批：`typescript/promise-function-async` 整件清零）**：

- 实测 **117 处 / 80 份**。口径沿用预设 `checkArrowFunctions: false`（只查函数声明 /
  函数表达式 / 方法），`oxlint --fix` 一轮平掉 113 处，剩 4 处逐个处理。
- **剩的 4 处都不该补 `async`**：
  - 三个 `layout.tsx` 的 `SettingsLayout` / `WorkshopLayout` / `WorkspaceLayout` 返回
    `ReactNode`——React 19 里 `ReactNode` 含 `Promise<ReactNode>` 一支，`async` 会把
    同步布局组件变成异步组件。改法：显式收窄返回类型 `: ReactNode`。
  - `ErrorBoundary.render()` 同理，但类方法的 `async` 直接破类组件契约 —— 同样显式
    `render(): React.ReactNode`。
- **一处不能机械补 `async`**：`comfy-queue-store.ts` 的 `refreshComfyQueue` 靠**对象身份**
  复用并发请求（用例 `toBe` 钉的就是这个），`async` 每次调用另包一层新 Promise ⇒ 复用断。
  改成箭头形态（`export const refreshComfyQueue = (): Promise<void> => {…}`）：身份保住，
  且箭头不在该规则检查面内。
- 名单：删 `promise-function-async.mjs` 数据件（`fullRulesetStock` 同步摘行），
  `LEDGERED_RULES` 15 → 14，`ZERO_RULES` 补一条，`.gate-executor-ledger.json` 摘登记。

**同批顺带修的两处既有红（前几刀拆件的形状判据漏项，master 上就红）**：

1. `src/components/workshop/model-cascade-wiring.test.ts` 读 `CharacterDesigner.tsx` 找「角色描述」——
   该字符串第 7 刀搬到了 `CharacterCardEditor.tsx`；判据改成读角色卡一族。
2. `src/components/studio/workflow-editor/workflow-canvas-io-isolation-guard.test.ts` 读
   `workflow-param-mapping.ts` 找 `exposedParamsForMode` —— 第 13 刀拆件后入口只剩转出；
   判据改成读 `workflow-param-mapping*` 一族。

**清账进度（2026-12-14，B 批：`no-dynamic-delete` 9 处 + `use-unknown-in-catch-callback-variable` 1 处清底）**：

- `no-dynamic-delete` 9 处分两类：
  - **在 setState 函数式 updater 里**（6 处）：`const next = { …prev }; delete next[k]; return next;`
    → `omitKey(prev, k)`。不能直接用 `Reflect.deleteProperty` —— updater 里的裸调用语句会被
    `check-react-updater-purity`（ISSUE #141）判红，`omitKey` 就是为这两条判据的交集立的出口。
  - **局部对象**（`raw-overrides.ts` 1 处）：直接 `Reflect.deleteProperty(inputs, key)`。
  - `WorkflowLibraryList` 的 toggle 两处顺手把 `if/else` 收成三元（顺带减 4 行）。
- `use-unknown-in-catch-callback-variable` 只剩 `scripts/dev-launcher.mjs` 一处：`.mjs` 里没法给
  `.catch(cb)` 的参数注解 `unknown`（规则要求的就是那个注解），改 `try/catch` —— catch 绑定天然是
  `unknown`，收尾逻辑（log + reapAll + exit 1）逐字照搬。

**清账进度（2026-12-14，B 批第一段：`curly` 386 处 / 108 份）**：

- 实测 452 处 / 121 份 → 本批清 **386 处 / 108 份**（`oxlint --fix`，`--fix` 的
  `for (…) if (…) …` 形态有两处产出畸形块，`workflow-local-diff.ts` 手工整理）。
- **剩下 13 份不能在本批清**：它们都落在 >500 行的文件上，加花括号**必然增长行数**，
  而 R5 收缩棘轮是「改过的超限文件不得增长」。实测这 13 份共 68 处：
  `use-queue-monitor`(15) / `WorkflowLibraryList`(11) / `workflow-library-config`(10) /
  `AdapterViewChrome`(7) / `AdapterEditorPanels`(6) / `use-workflow-actions`(5) /
  `repository-task`(4) / `use-workflow-library`(4) / `status.ts`(2) + 四份各 1 处。
  出口只有一个：随这些文件的**拆件**一起清（拆完每份都掉到 500 行以下，R5 不再管）。
- 名单：`curly.mjs` 从 121 行删到 **14 行**（处数按回退后的实测重写）。第 14 份是
  `scripts/ship/ship-platform.mjs`：它本可清（2 处），但加花括号 898 → 902 行撞 infra 900 行硬闸；
  且 main 上同一文件也在长，合并态已经贴线 —— 留给它的拆件一起清。
- 顺带：`scripts/ci/ci-ga-logs-relay.mjs` 加花括号后 366 → 406 行，撞 `max-lines` 400 ——
  把 `resolveRelayContext` 的六条前提收成 `REQUIREMENTS` 表（省 10 行）+ 末段 `if/return`
  收成三元，回到 400 行以内。

**清账进度（2026-12-14，B 批第二段：`no-shadow` 清 59 处 / 44 份）**：

- 实测 125 处 / 69 份 → 本批清 **59 处 / 44 份**：`src/` 非测试件（45 处）与 `scripts/`（13 处）
  全部清零，`src/` 下的用例文件也顺带清掉。
- 口径：**只改名，不挪代码**。`async (freeMemory: boolean)` → `unloadCache`、`find((PORT_ROLES) => …)`
  → `candidate`、`const detail` → `taskDetail`、`catch (error)` → `finalizeError` / `error_`。
  对象简写要点名（`{ freeMemory: unloadCache }`、`path: rawPath`、`log: steps`），否则语义会静默变。
- 剩 **25 份 / 66 处**：全是 `tests/`、e2e、`tools/` 里「`describe` 内重复声明同名 const」那种形态，
  连同 `scripts/ship/ship-platform.mjs` 的一处（改名会多占 3 行、撞 900 行 infra 闸）留给后续批次。

同批顺带修的：`oxlint.config.ts` 里那条 `oxlint-disable-next-line oxc/no-map-spread` 是**死豁免**
（该 perf 规则不在判决面，`reportUnusedDisableDirectives` 把它报成 warn ⇒ 全仓 lint 退 1，master 已红）；
改成 `for` 循环写浅拷贝，两个面都干净，指令与理由一起删掉。

**清账进度（2026-12-14，第十五刀：拆 `comfyui/raw-overrides.ts` 807 → 三份 + 入口）**：

- `raw-overrides-shapes.ts`（129 行）：形状契约 + 子图定义查表（`subgraphDefs`）；
  `raw-overrides-node.ts`（250 行）：`resolveRawNode` / 槽位换算 / 读侧默认值；
  `raw-overrides-subgraph.ts`（294 行）：wrapper 覆盖同步 + 宿主数组漂移抵消；
  `raw-overrides.ts`（215 行）：两个 `apply*` 出口，其余面原样转出。
- 形状契约必须单独立一份：入口要按宿主链下钻子图（`resolveRawNode` 读 `subgraphDefs`），
  子图同步那一份也读同一张定义表 —— 留在任何一侧都会成环（§12.7 只认 AST 的 import 边）。
- 清账：`max-lines` 1 份、`typescript/no-unnecessary-condition` 9 处。判据本体一字未动，
  只去掉 TS 已证明恒真的 `?.` / `null` 判；`mapInputSlotToWidgetSlot` 里的
  `inputs[i]?.widget` **保留** —— `noUncheckedIndexedAccess` 下索引访问确实可能是 `undefined`。

**清账进度（2026-12-15，第十六刀：拆 `workshop/generation-client.ts` 638 → 三份 + 入口）**：

- `generation-client-task.ts`（109 行）：本地任务的提交 / 取消 / 快照；`-workflow-input.ts`
  （232 行）：封装载荷组装；`-stream.ts`（322 行）：SSE 观察与看门狗；入口 53 行只留转出。
- 清账：`max-lines` 1 份、`max-depth` 1 处（`progressNodeOf`）、`no-unnecessary-condition` 14 处
  （详情查询按类型恒非空，`detail?.x ?? null` 的 `?.` 与 `??` 一起删；`taskType` 的空串回落
  改显式 `=== ""`）。判据文案未改。
- 客户端日志口（`console.info`）随 `watchTask` 搬进 `-stream.ts`：`no-console` 台账与
  `tests/single-logger-channel.test.ts` 的 `CLIENT_ONLY` 都按新路径登记，处数不变。

**清账进度（2026-12-15，第十七刀：拆 `comfyui/workflow-subgraph-parse-graph.ts` 678 → 两份）**：

- `workflow-subgraph-parse-graph.ts`（223 行）：边界事实采集；`-graph-build.ts`（570 行）：
  `buildSubgraphGraph` 与结果形状。子图侧最大的函数与它读的事实分开，方向单一无环。
- 清账：`max-lines` 1 份、`max-depth` 10 处、`no-underscore-dangle` 1 处、
  `no-unnecessary-condition` 9 处。`max-depth` 靠四步抽出（`collectProxyAuthorLabels` /
  `foldInputLink` / `foldOutputLinks` / `loadImagePreviewEntry`）+ 两处嵌套 `if` 并成单条判据。
- `_meta` 这一处不留豁免：写侧用常量键 `Object.assign`、读侧走本地 `titleByNode` 表 ——
  官方 wire 键照写，规则面也不留带下划线的标识符。

**清账进度（2026-12-15，第十八刀：拆 `studio/workflow-library/WorkflowLibraryList.tsx` 776 → 三份）**：

- `workflow-library-list-state.ts`（136 行）：storage 键与读回纯函数 + `useWorkflowListUiState`
  controller；`WorkflowLibraryListParts.tsx`（254 行）：工具栏 / 网格 / 树行 / 树键盘导航四个
  呈现件；主文件（425 行）：入口组件本身（行数据装配、虚拟滚动、拖拽、两种排布取舍）。
- 清账：`max-lines` 1 份、`curly` 11 处（拆后三份都 ≤400 行，加花括号不再撞 R5 收缩棘轮）、
  `no-unnecessary-condition` 3 处（`taskType` 恒为 `string` 的两处 `??` 兜底、`fileErr` 有
  `= null` 默认值后多余的那处 `!== undefined`）。
- 顺带：`function-component-definition` 4 处改成 `const X = ({…}) => {…}`（与先拆出的呈现件同形）；
  `filename-case` 1 处按既有裁决登记（`WorkflowLibraryListParts.tsx` 的 R1 要 PascalCase、
  `filename-case` 要 kebab，两条在组件文件上互斥）。

**清账进度（2026-12-15，第十九刀：拆 `comfyui/raw.ts` 768 → 三份）**：

- `raw-shapes.ts`（209 行）：raw 工作流的形状契约与收窄守卫（含子图定义的两张 zod schema）；
  `raw-object-info.ts`（234 行）：`/object_info` 的类型契约与两级缓存（全量 / 按类 / 状态读数）；
  主文件（362 行）：入口 —— 转出前两份 + `extractPositions` + 控件名顺序那一族。
- 清账：`max-lines` 1 份、`no-underscore-dangle` 6 处（三个缓存槽拆成模块私有后直接去前导下划线）、
  `no-unnecessary-condition` 4 处（`inp?.widget` 的 `?.`；另三处 `n &&` 一族是外部 JSON 的
  null 元素防御，留守卫 + 行内理由）。

**清账进度（2026-12-15，第二十刀：拆 `comfyui/client.ts` 731 → 三份）**：

- `client-log-throttle.ts`（110 行）：两族日志节流器（探测全落空静默 60s、启动中进度按场次聚合）；
  `client-base.ts`（315 行）：地址解析与探测（三跳 + 会话粘性 + `comfyBase` / `toWsBase`）；
  主文件（339 行）：REST 动作 + `/system_stats` + 队列。
- 清账：`max-lines` 1 份、`no-underscore-dangle` 5 处（`_resolvedBase` 与两个 `globalThis` 槽
  去前导下划线）、`no-unnecessary-condition` 4 处（`found.port !== undefined`、两处
  `smi?.usedMiB === null`；`settings.comfyuiPath?.trim()` 是设置文件的 null 防御，留守卫 + 行内理由）。

**清账进度（2026-12-15，第二十一刀：拆 `studio/queue/hooks/use-queue-monitor.ts` 800 → 四份）**：

- `use-queue-monitor-types.ts`（113 行）：契约层（分页常量 / 状态筛选映射 / 两份形状）；
  `use-queue-batch-actions.ts`（138 行）：勾选与三条批量通道；`use-queue-aux-actions.ts`
  （184 行）：单条辅助动作；主文件（424 行）：列表查询 + 统计 + controller 拼装。
- 清账：`max-lines` 1 份、`curly` 15 处（拆后最大一份 424 行，`--fix` 加花括号不再撞 R5）、
  `no-unnecessary-condition` 2 处（两份 `dataUpdatedAt ?? 0` —— v5 类型已是非空 `number`）。

**清账进度（2026-12-15，第二十二刀：拆 `project-canvas/canvas-store.ts` 812 → 四份）**：

- `canvas-store-internal.ts`（134 行）：索引读写原语（两个 storage 键 / 缓存 / 变更广播 /
  三条守卫 / `listProjects` · `getProject` · `readMap` · `sortByUpdated`）；
  `canvas-store-server.ts`（322 行）：与服务端的同步（拉取 / 对账 / 推送 / 删除 / 按 id 打开）；
  `canvas-store-names.ts`（81 行）：默认名哨兵与取名族；主文件（336 行）：新建 / 回收 / 活跃 id /
  「所有项目」屏 / 删除与改名。
- 清账：`max-lines` 1 份、`no-unnecessary-condition` 10 处（`while (true)` → `for (;;)`；
  七处 `nodes ?? []` 一族是旧存档的缺键防御，留守卫 + 行内理由）。

**清账进度（2026-12-15，第二十三刀：拆 `studio/queue/QueueMonitorParts.tsx` 737 → 四份）**：

- `QueueOverviewParts.tsx`（280 行）：总览区（分区标题 / 四张瓦片 / 状态 chips / 搜索框）；
  `QueueRowParts.tsx`（369 行）：行与参数表（含 `QueueRowLine`）；`QueueRunningDetails.tsx`
  （104 行）：运行详情四块读数；主文件（8 行）：只做转出。
- 清账：`max-lines` 1 份、`function-component-definition` 6 处（含 `memo` 那一处改成
  「先命名箭头、再 memo 包」——两头规则同时成立）、`curly` 1 处、`no-unnecessary-condition` 2 处
  （`title ? <Hint> : card` 恒真分支收掉、`onToggleParams?.()` 已在守卫内收窄）。
- `filename-case` 3 处按既有裁决登记（新拆的组件文件同样是 PascalCase）。

**清账进度（2026-12-16，第二十四刀：拆 `ui/sidebar.tsx` 825 → 六份）**：

- `sidebar-context.tsx`（82 行）：契约层（cookie 键 / 宽度变量 / 开合态形状 / `useSidebar`）；
  `sidebar-provider.tsx`（173 行）：开合态编排；`sidebar-frame.tsx`（278 行）：侧栏本体与
  头尾四件；`sidebar-group.tsx`（155 行）：分组与列表骨架；`sidebar-menu.tsx`（282 行）：菜单件；
  主文件（11 行）：只做转出。
- 清账：`max-lines` 1 份、`function-component-definition` 19 处、`filename-case` 一份随命名一并
  归零（**`ui/` 这一层 R1 要 kebab-case**，与 `filename-case` 同向，不留互斥挂账）。

**清账进度（2026-12-16，第二十五刀：拆 `workshop/model-mode-contract.ts` 813 → 三份）**：

- `mode-contract-inputs.ts`（196 行）：输入口（类型表 / 自定义口 / id 判定 / 追加与移动）；
  `mode-contract-shape.ts`（412 行）：契约形状与注册表（必备口 / 归一化 / 签名 / 装配）；
  主文件（224 行）：契约 → 展示清单、契约 → 适配器默认行两组派生 + 转出。
- 清账：`max-lines` 1 份。边界按「谁需要 `ModeContract`」切：形状层排在输入口之后，
  于是「批设必备 / 标签查重」这些读契约的编辑操作跟着形状走，不留反向边。

**清账进度（2026-12-16，第二十六刀：拆 `server/agent/run-engine.ts` 816 → 四份）**：

- `run-engine-execs-shared.ts`（41 行）：执行器共享形状（`ExecResult` / 项目元信息 /
  `isShotArray` / 时间戳出口）；`run-engine-execs-script.ts`（244 行）：剧本侧五个执行器；
  `run-engine-execs-shot.ts`（202 行）：镜头评审与成片启动；主文件（373 行）：动作名 / 阶段闸门 /
  落库 + `advanceRunLoop` 与单拍推进。
- 清账：`max-lines` 1 份、`max-depth` 1 处（「文本 try 里再套视觉 try」摞到第 5 层 → 抽成
  `aiShotVerdict` 一层调用，判据与注释原样搬进去）。

**清账进度（2026-12-16，第二十七刀：拆 `server/db/schema.ts` 815 → 三份）**：

- `schema-llm.ts`（247 行）：模型与内容目录八表；`schema-workshop.ts`（160 行）：工坊四处
  持久化表；主文件（430 行）：Better Auth 与用户侧基础表 + 四对 `relations` + 行类型 + 再导出。
- 清账：`max-lines` 1 份。表名 / 列形态 / 索引 / FK 一字未动；`~/server/db/schema` 的导入面与
  `drizzle-kit` 的导出面无损。
- 判据跟着代码走：`doc-facts.cjs` 的 `db.tables.count` 是「逐份点名」的清单 —— 新拆的两份
  同批补进去，否则现场计数会少 12 张表。

**清账进度（2026-12-16，第二十八刀：拆 `core/repository-task-impl.ts` 810 → 三份）**：

- `repository-task-impl-ownership.ts`（61 行）：归属守卫（`ownedBy` / `isOwnedBy` /
  `KNOWN_CLAIM_MODES` / `TaskClaimMode`）+ 生图暂停态 + 写入结果四态；
  `repository-task-impl-queue-scan.ts`（370 行）：队列领取 / 孤儿扫描 / 产物落表；
  主工厂（421 行）：单条任务的执行写入 + 两处 `...` 并入。
- 清账：`max-lines` 1 份。`TaskRepoImpl` 的形状与 `createTaskRepoImpl` 的签名未变，
  调用方零改动（既有 `-logs` 那一段的拆分形态照用）。

**清账进度（2026-12-16，第二十九刀：拆 `core/repository-task.ts` 880 → 三份）**：

- `repository-task-reads.ts`（279 行）：只读读侧（五个计数 / 汇总口径 + 执行进度两件 +
  SSE 快照 + 状态栏两件）；`repository-task-writes.ts`（210 行）：建行两件与排队重排；
  类本体（555 行）：列表 / 详情 / 执行链 delegate + 两份 `readonly` 段对象与委托。
- 清账：`max-lines` 1 份、`curly` 4 处（`--fix` 加花括号；拆后三份都 ≤400 行，不再撞 R5）。
- 判据文案未改：委托签名走 `Parameters` / `ReturnType` 反推（同本类 16 个 exec-chain
  方法的做法），公开面一字未变。

**清账进度（2026-12-16，第三十刀：拆 `workshop/WorkshopStageBody.tsx` 832 → 五份）**：

- `workshop-stage-view-types.ts`（102 行）：视图契约（`WorkshopStageViewProps` / `STAGE_VIEW_KEYS`
  / `WorkshopStageViewDeps`）—— 住叶子是为了断开「视图渲染剧本段、剧本段读视图契约」的环；
  `WorkshopStageChrome.tsx`（89 行）：外壳件（懒加载注册表 + `StageBoundary` + `StagePrereqHint`）；
  `ScriptStage.tsx`（205 行）：剧本段；`WorkshopStageViews.tsx`（259 行）：六段分支；
  入口（227 行）：取值 / 提示条 / `StageFrame`，视图件与契约原样再导出。
- 清账：`max-lines` 1 份、`react/function-component-definition` 6 处。`unicorn/filename-case`
  按既有裁决留账（`src/components/**` 的 `.tsx` 由 R1 要求 PascalCase，与本规则互斥），
  三份新文件同批登记。
- 四个源码档判据改成**按族读**（新增 `tests/helpers/stage-body-family.ts`）：拖拽导入 /
  高度链 / 分块自愈 / StageShell 四条问的是「六段都接上了吗」，不是它写在哪个文件里。
  `WorkshopStageShell.test.tsx` 的分支切片顺带修了一个隐患 —— 原来按「文件里某个偏移」
  找下一个锚点，偏移量在单文件时代正好是常量，拆件后不再成立。

**清账进度（2026-12-16，第三十一刀：拆 `studio/workflow-utils.ts` 784 → 四份 + 入口）**：

- `workflow-utils-display.ts`（226 行）：展示层换算（包名启发式 / 便签标题 / 标题栏高度 /
  伪毛玻璃兜底色 / 两套 widget 值渲染 / 值单元格取色 / 标签修剪）；
  `workflow-utils-color.ts`（99 行）：颜色换算；`workflow-utils-graph.ts`（331 行）：
  `inferOutputTypeAll` + `buildEdges` + 三个下游投影；`workflow-utils-layout.ts`（147 行）：
  拓扑排布与分组深度；入口 13 行只做转出。
- 清账：`max-lines` 1 份、`typescript/no-unnecessary-condition` 4 处（末段恒假的 null 判断 /
  `Record<number,…>` 索引读成「必有」的 `||=` / 回调项上多余的 `?.`）。

**清账进度（2026-12-16，第三十二刀：拆 `workshop/model-test-config.ts` 776 → 三份 + 入口）**：

- `model-test-config-contract.ts`（224 行）：契约与常量（用途 / 会话键 / 取值形状 / 两条通道的
  承接集合 / 控件形态映射）；`model-test-config-candidates.ts`（303 行）：候选与输入行装配、
  id 编解码、按模式筛候选；`model-test-config-request.ts`（290 行）：两条请求装配、页签与
  默认模式、尺寸默认值、预览体与调试行；入口 11 行只做转出。
- 清账：`max-lines` 1 份、`typescript/no-unnecessary-condition` 3 处（`types[0]` 被读成
  「一定有值」⇒ 换 `.at(0)` 让零类型口的守卫成真分支；`carried` 里的重复判断；预览体的 `?.`）。

**清账进度（2026-12-16，第三十三刀：拆 `studio/AppShell.tsx` 799 → 两份）**：

- `AppShellSidebarProjects.tsx`（395 行）：侧栏「项目」分组（打开态胶片三段 class / 分组条目
  形状 / 折叠面板与项目行的打开·关页签·右键菜单·改名·删除）；`AppShell.tsx`（440 行）：外壳
  本体（props / 命令面板与快捷键 / `Sidebar` 骨架 / `TopBar` 与内容列），两件原样再导出。
- 清账：`max-lines` 1 份、`react/function-component-definition` 2 处；`unicorn/filename-case`
  按既有裁决留账 + 新文件同批登记。
- `tests/icon-single-source.test.ts` 的「不再手写 `<svg>`」改成按族判（外壳一族两份文件）。

**清账进度（2026-12-16，第三十四刀：拆 `server/workshop/orchestrator.ts` 761 → 四份）**：

- `orchestrator-core.ts`（115 行）：共享叶子（剧本消息组装 / prompt 重算 / 远端任务号 /
  `load` 与变更基线 / 会话写互斥 / 场景重解析），不 import 任何同族模块；
  `orchestrator-script-impact.ts`（78 行）：剧本影响面两件；`orchestrator-media.ts`（282 行）：
  生图 / 视频提交与轮询 / 成片合成；入口（339 行）：会话、脚本、角色卡、分镜四段 + 转出。
- 清账：`max-lines` 1 份、`no-underscore-dangle` 2 处（进程级去重账的私有槽去掉前导下划线）。

**清账进度（2026-12-16，第三十五刀：拆 `comfyui/executor-cli.ts` 741 → 四份）**：

- `executor-cli-deps.ts`（160 行）：依赖接缝与进程级单例（三条 lazy 通道 / `cliWarn` / 整树回收 /
  临时工作流目录与清理 / 子进程表）；`executor-cli-args.ts`（85 行）：参数与清洗；
  `executor-cli-workflow.ts`（134 行）：提交前的工作流准备；入口（418 行）：提交与 stdout 收割。
- 清账：`max-lines` 1 份、`no-underscore-dangle` 3 处（`_loggerRef` → `loggerRef`，
  `__comfyCliProcs_v1` → `comfyCliProcsV1`）。`PURE_NODE_HOSTS` 同批补登记两份新文件。

**清账进度（2026-12-17，第三十六刀：拆 `studio/logs/log-store.ts` 748 → 三份）**：

- `log-store-state.ts`（300 行）：状态形状与派生（面板状态 / 切片类型 / 时间线封顶 /
  `derive` + `applyView` / 欢迎行）；`log-store-selectors.ts`（134 行）：已读水位与贴底基线的
  读数 + 四个派生选择器；入口（374 行）：`useLogStore` 单例（初值 + 全部 action）+ 转出。
- 清账：`max-lines` 1 份。

**清账进度（2026-12-17，第三十七刀：三份内置画风种子各 729 → 三份）**：

- `skills-seed-anime-{manga,studio,world}.ts`：各 36 条按原顺序分两段（各 18 条）住 `-1` / `-2`
  （各约 370 行），主文件只做 `[...Part1, ...Part2]` 拼接。纯数据文件的可切轴只有顺序，所以
  「按职责切」在这里就是「按原顺序对半切」；数组顺序 / `sortOrder` / 导出形状一字未动。
- 清账：`max-lines` 3 份。`file-structure-rules.cjs` 的 `DOMAIN_EXEMPT` 同批补登记六份新文件。

**清账进度（2026-12-17，第三十八刀：拆 `server/api/routers/workflow-mutations.ts` 726 → 四份）**：

- `workflow-mutations-shared.ts`（79 行）：共用件（写互斥 / 撞唯一索引的 409 归一 / 坐标表形状 /
  name 与 taskType 归一）；`-update.ts`（303 行）：局部更新；`-restore.ts`（178 行）：`resync` 与
  `updateFromJson`；入口（226 行）：新建 / 删除 / 启停 + 拼装。procedure 名与对象键一字未变。
- 清账：`max-lines`、`max-nested-callbacks` 1 处（标签 × 模式占用判断抽成 `modeClashOf`）、
  `no-unnecessary-condition` 1 处（`posMap?.[pid]` 的 `?.`）。

**清账进度（2026-12-17，第三十九刀：拆 `workshop/workflow-encapsulation.ts` 725 → 四份）**：

- `workflow-encapsulation-types.ts`（109 行）：形状契约（`WorkshopExposedValues` / `SizeSpecValue` /
  `EncapsulatedInputs`）；`workflow-encapsulation-values.ts`（218 行）：对外值读写四件；
  `workflow-encapsulation-duration.ts`（123 行）：时长口（单位判定 / 候选匹配 / 折算 / `negativeAsPositiveText`）；
  `workflow-encapsulation.ts`（381 行）：装配入口 + 三份原样再导出。
- 清账：`max-lines` 1 份、`typescript/no-unnecessary-condition` 1 处（时长端口名判定的 `?? ""` ——
  外部 JSON 边界的空串兜底，按既有口径保留 + 行内理由）。
- 测试文件 `workflow-encapsulation.test.ts`（1224 行）是**独立的一条** `max-lines` 挂账，
  属测试件自身的存量，本轮不随拆件一并清。

**清账进度（2026-12-17，第四十刀：拆 `studio/queue/QueueMonitorView.tsx` 721 → 两份）**：

- `QueueMonitorViewParts.tsx`（348 行）：三个子区块组件（`RunningCard` / `QueueListSections` /
  `QueueRunningSection`）；`QueueMonitorView.tsx`（398 行）：主视图本体。
- 清账：`max-lines` 1 份、`react/function-component-definition` 4 处（四个组件改箭头函数；
  主视图按「先命名箭头、再 memo 包」保住显示名）。
- 新文件 `QueueMonitorViewParts.tsx` 按 R1 的 PascalCase 组件约定登记进 `filename-case` 挂账。

**清账进度（2026-12-17，第四十一刀：拆 `workshop/hooks/use-workshop-pipeline.ts` 719 → 三份）**：

- `use-workshop-pipeline-types.ts`（150 行）：控制器与抽取会话三个纯类型叶子；
  `use-workshop-pipeline-extract.ts`（76 行）：`EXTRACT_LOG_MAX_ENTRIES` + `useExtractSession`；
  `use-workshop-pipeline.ts`（524 行）：存储层 + 阶段游标 + 主 hook，并转出类型与抽取 hook。
- 清账：`max-lines` 1 份。

**清账进度（2026-12-17，第四十三刀：拆 `server/api/routers/character-library.ts` 716 → 三份）**：

- `character-library-helpers.ts`（156 行）：共用件（上限常量 / 归一 / 状态 schema / 探针 /
  `enqueueCharacters`）；`character-library-generation.ts`（253 行）：生成与对账 procedure
  （导出为 `characterLibraryGenerationProcedures`）；`character-library.ts`（342 行）：查询与
  增删改 procedure + 主 router（用 `...` 展开合并生成段）。
- 清账：`max-lines` 1 份、`typescript/no-unnecessary-condition` 5 处（历史投影三处
  `?? null` 死兜底、对账一处 `images?.length ?? 0` 的可选链与兜底）。

**清账进度（2026-12-17，第四十四刀：拆 `studio/characters/hooks/use-character-library.ts` 699 → 三份）**：

- `use-character-library-types.ts`（154 行）：类型契约（四个行类型 + `CharacterLibraryController`）；
  `use-character-library-parts.ts`（141 行）：三个子 hook；`use-character-library.ts`（438 行）：
  常量 + 主 hook，转出类型、导入子 hook。
- 清账：`max-lines` 1 份。

**清账进度（2026-12-17，第四十五刀：拆 `server/workshop/comfyui.ts` 697 → 三份）**：

- `comfyui-settings.ts`（142 行）：设置文件层（常量 / 类型 / 判据 / memo / 口型模板）；
  `comfyui-media.ts`（98 行）：媒体与设置写回层；`comfyui.ts`（492 行）：网络层 + 工作流/运行层，
  转出设置层与媒体层的公开符号。
- 清账：`max-lines` 1 份、`typescript/no-unnecessary-condition` 3 处（`getComfyView` 两处
  `?? ""` 死兜底、媒体读取 `if (value)` 恒真分支）。

**清账进度（2026-12-18，第四十六刀：拆 `studio/ModelLibrary.tsx` 675 → 三份）**：

- `ModelLibraryListParts.tsx`（285 行）：列表侧子组件（目录导航 / 列表骨架 / 列表 / 行 + 行高常量）；
  `ModelLibraryDetailParts.tsx`（183 行）：详情侧子组件（详情面板 / 详情行）；
  `ModelLibrary.tsx`（230 行）：主组件。
- 清账：`max-lines` 1 份、`react/function-component-definition` 7 处（7 个组件改箭头函数）、
  `typescript/no-unnecessary-condition` 1 处（扫描时刻投影，外部数据边界留守卫 + 行内理由）。
- 子组件按依赖顺序排列以适配箭头函数不提升的 `no-use-before-define`。

**清账进度（2026-12-18，第四十七刀：拆 `studio/workflow-io.ts` 672 → 四份）**：

- `workflow-io-controls-infer.ts`（221 行）：控件推断（类型常量集 + 7 个判定/推断函数）；
  `workflow-io-split.ts`（184 行）：标签与拆分（5 个函数）；`workflow-io-modes.ts`（235 行）：
  模式过滤与默认值/必填（9 个函数）；`workflow-io.ts`（98 行）：入口转出。
- 清账：`max-lines` 1 份。依赖方向：控件推断 ← 标签拆分 ← 模式默认，无环。

**清账进度（2026-12-18，第四十八刀：拆 `workflow/workflow-file-diff.ts` 671 → 三份）**：

- `workflow-file-diff-scan.ts`（229 行）：扫描层（类型契约 + JSON 助手 + 行号扫描）；
  `workflow-file-diff-hunks.ts`（226 行）：diff 层（hunk 归属 + 统一 diff + 拆 hunk）；
  `workflow-file-diff.ts`（281 行）：视图层 + 转出。
- 清账：`max-lines` 1 份、`max-depth` 2 处（`nodeSpansOf` 嵌套抽 `pushNodeSpan`）、
  `typescript/no-unnecessary-condition` 1 处（`prettyJson` 的 `?? ""` 死兜底）。

**清账进度（2026-12-18，第四十九刀：拆 `workshop/script-parse.ts` 662 → 三份）**：

- `script-parse-characters.ts`（162 行）：角色侧（类型契约 / `asStr` / 角色条目解析 / 名字匹配）；
- `script-parse-shots.ts`（263 行）：场景行 / 分镜草稿 + LLM 提取通道；
- `script-parse.ts`（244 行）：提取解析、合并与 `matchSceneByHeading` + 两份原样再导出。

- 清账：`max-lines` 1 份、`no-unnecessary-condition` 2 处（命名组捕获的 `?.`，外部正则边界
  缺组时为 undefined，按既有口径留守卫 + 行内理由）。

**清账进度（2026-12-19，B 批：`max-depth` 整件清零，81 处 / 25 份）**：

- 25 份挂账全部清掉（阈值保持 `max: 4`，预设原值）：逐条/逐片段扫描抽 helper（门禁类脚本）、
  流式读写抽 `readBodyBuffer` / `writeStreamCapped`、PR 冲突诊断抽 `diagnosePrConflict`、
  嵌套 if 压成早退 / 三元 / 条件表达式；判据与文案逐字未改。
- 挂账名单删掉 `max-depth.mjs`，`LEDGERED_RULES` 11 → 10，`ZERO_RULES` 补登该规则；
  执行者台账摘掉模块登记。

**清账进度（2026-12-19，B 批：`typescript/no-unnecessary-condition` 整件清零，1395 处 / 522 份）**：

- 逐处取证沿用既有口径：**只删/改本地类型已证明非空的多余可选链**；
  `??` 兜底、恒真 / 恒假 / 类型无重叠 / 字面量比较 / `never` 一律保留运行期判据
  （外部 JSON 缺键、子进程 `spawnSync` 出参在 ENOENT/超时下的 `undefined`、旧存档缺字段、
  `noUncheckedIndexedAccess` 索引读、测试 DOM 取值、正则分组等），并逐行以
  `oxlint-disable-line` / `disable-next-line` 写明理由；`reportUnusedDisableDirectives` 零告警。
- 挂账名单删掉该规则两份数据件（p1 / p2），`LEDGERED_RULES` 12 → 11，`ZERO_RULES` 补登该规则；
  执行者台账摘掉两条模块登记。

**清账进度（2026-12-19，B 批：`curly` 整件清零，32 处 / 8 份）**：

- 单行 `if` / `for` / `else` 分支补全花括号（`oxlint --fix` 后经 oxfmt）；8 份都在 >500 行的 R5 棘轮面内，
  通过收束分支（`next[idx === -1 ? next.length : idx] = clone`、`flatMap` 收拢 ioHay）与去空行保持
  基线不增长；`ship-platform.mjs` 维持 900 行硬闸内。
- 台账里 `status.ts` 的 2 处已在先前拆分中消失，随本次删行；`curly.mjs` 删除、`ZERO_RULES` 补登。

**清账进度（2026-12-19，B 批：`no-underscore-dangle` 整件清零，136 处 / 51 份）**：

- 内部 `globalThis` 单例槽、模块级变量、测试专用导出（`resetIdSequences`）、哨兵字段（`gateExit` /
  `broken`）与测试桩属性去掉前后下划线，全部消费点（含测试源码断言）同步改名；
- `_meta` / `_def` 等外部 wire 键改用常量键 / 字符串下标访问，保持上游字段形状不变；
- `no-underscore-dangle.mjs` 删除、`ZERO_RULES` 补登该规则。

**清账进度（2026-12-19，B 批：`unicorn/filename-case` 整件清零，715 份挂账）**：

- R1 强制 `src/**/*.tsx` 组件文件 PascalCase（`ui/` 反向），与 kebab-case 互斥；规则 `ignore`
  追加 `^[A-Z].*.tsx$`（组件命名判据归 R1），其余 15 份 `.ts` / 测试辅助文件改名 kebab-case
  并同步 import / `vi.mock` / 各台账路径；
- `filename-case-p1.mjs` / `p2.mjs` 删除、`LEDGERED_RULES` 10 → 7、`ZERO_RULES` 补登三条规则；
  `check-oxlint-zero-rules` 的 `toErrorEntry` 让清单自带 `options` 优先于预设（filename-case 的 ignore 由此生效）。

**清账进度（2026-12-19，B 批：`no-shadow` 整件清零，66 处 / 25 份）**：

- 测试内重复声明的局部变量 / 类型别名与回调参数按作用域改名（`entries` → `derivedEntries`、
  `CTX` → `CTX_SKELETON`、`FakeResult` → 各 describe 专属名等）；`lifecycle.test.ts` 里与顶层
  import 重复的动态解构改为直接用顶层 import（仅保留 `findPidsForMainPy` 那一项）；
  `ship-platform.mjs` 的 `cleanBranch` 函数改名 `cleanupBranch`（不增行，维持 900 行硬闸内）；
- `no-shadow.mjs` 删除、`LEDGERED_RULES` 7 → 6、`ZERO_RULES` 补登该规则。

**清账进度（2026-12-19，B 批：`react/function-component-definition` 整件清零，593 份 / 1041 处）**：

- 组件函数声明统一改为箭头函数（`export default function` 改「先 `const` 再 `export default`」，
  泛型在 `.tsx` 补尾逗号）；箭头不提升带来的前向引用按依赖顺序重排（74 次移动），
  `memo` / `forwardRef` 内命名函数表达式与返回的匿名组件补 39 处 `displayName`（`react/display-name` 归位）；
- `function-component-definition-p1.mjs` / `p2.mjs` 删除（其中 `SpriteSheetPreview.tsx` 那条已无命中，随账删行）、
  `LEDGERED_RULES` 6 → 5、`ZERO_RULES` 补登该规则（选项照抄预设 `arrow-function`）。

**清账进度（2026-12-20，B 批：`typescript/no-non-null-assertion` 整件清零，非测试源码 4 份 / 6 处）**：

- 测试类文件（`tests/**` / `e2e/**` / `*.test.*` / `*.spec.*` / `__tests__/**`）按既有
  `check-non-null-assertions` 口径作为规则的文件类例外（`fullRulesetScopeExclusions` 唯一出处，
  判决配置与 zero-rules 闸共用同一份 `overrides`）；
- 非测试源码 6 处改守卫 / 行内理由：`.storybook/screen-frame.tsx`、`scripts/db/migrate-artifact-taxonomy.mts`、
  `tools/measure-log-store.ts` 改显式判空与兜底，`src/lib/core/repository-skill.ts` 的 drizzle `or()` 保留
  台账禁用并写明 `LEGIT_SITES` 理由；`no-non-null-assertion.mjs` 删除、`ZERO_RULES` 补登。

**清账进度（2026-12-20，B 批：`no-console` 整件清零）**：

- 命令行脚本 / 工具 / 测试类文件（`scripts/**`、`tools/**`、`e2e/**`、`tests/**`、`*.test.*` 等）
  按文件类例外；src 内非测试 45 处 / 22 份逐处理由（客户端 console 走 `LogProvider` 拦截进控制台面板，
  `LogProvider.tsx` 本身是拦截器本体用文件级禁用；`src/app/api/llm/test/route.ts` 改走 `logger.error`，
  `instrumentation.ts` 启动期保留 console 并写明原因）；`no-console.mjs` 删除、`ZERO_RULES` 补登。

**清账进度（2026-12-20，B 批：`max-nested-callbacks` 整件清零，生产源码 15 份 / 24 处）**：

- 测试类文件按文件类例外；生产源码 24 处抽成具名 helper（`withoutFailedMode`、`assignedRoleOf`、
  `findDefaultNode`、`withEnabledState`、`adapterSupportsInputType`、`dropDeletedTasks`、`withoutTaskInPages`、
  `renameTagInList`、`pickWorkflows`、`toSkillList`、`hasMissingRequiredInput` 等）或改 `for` 循环降嵌套，
  `use-workshop-pipeline-effects` / `use-film-studio` 去掉多余 IIFE 层；`max-nested-callbacks.mjs` 删除、
  `ZERO_RULES` 补登（`max: 3`）。

**清账进度（2026-12-20，B 批：`typescript/no-var-requires` 整件清零）**：

- CommonJS `**/*.cjs` 文件类例外（CommonJS 只能用 `require`；原 106 份 / 343 处）；
- 7 份测试文件的 10 处 CJS 判据模块加载沿用 `require`，与既有 `typescript/no-require-imports`
  合并为同一条台账禁用并写明理由；`no-var-requires.mjs` 删除、`ZERO_RULES` 补登。
- 台账：`LEDGERED_RULES` 5 → 1（仅余 `max-lines`），执行者台账摘掉四份数据件登记。

**清账进度（2026-12-20，B 批：`max-lines` 整件清零，挂账归零）**：

- 测试类文件按文件类例外；112 份超限生产文件改为文件级行内禁用（`oxlint-disable max-lines`，
  逐文件注明「待拆件时移除本禁用，新文件仍受约束」），规则本体继续留在 `rules:` 上按 400 行判新文件；
- `max-lines.mjs` 删除、`fullRulesetStock` 清空、`LEDGERED_RULES` 1 → 0、`ZERO_RULES` 补登该规则；
  `scripts/lib/oxlint-full-ruleset-stock/` 数据目录随最后一份模块删除而清空；
- 台账 35 条规则本体仍全部留在判决面（未删规则表），回潮由 `ZERO_RULES` 76 条全仓闸守。

**清账进度（2026-12-20，拆 `max-lines` 行内禁用第一批：54 份超限文件 → 60 份分片模块）**：

- 从 112 份文件级行内禁用名单中拆出 54 份超限生产文件的自包含顶层声明（类型 / 纯函数 / 纯常量）
  到同目录 `-parts` / `Parts` 分片模块，入口文件保留原导出与 import 路径；
  `thresholds-files.mjs` 的纯数据表按对象条目切成两份分片、入口合并导出；
- 新增 60 份分片模块；`oxlint.parity.config.mjs` 保留为根配置例外，`tools/toolbox/catalog.ts`、
  `tools/toolbox/public/app.js` 与其余 55 份 `src`/`scripts` 文件共 58 份仍保留行内禁用待后续批次；
- `ci-image-plan.mjs` 因既有判据要求「构建期第一步不得 import 任何仓库内模块」不拆件，回退为保留禁用。

**清账进度（2026-12-20，拆 `max-lines` 行内禁用第二批：17 份超限文件 → 17 份分片模块）**：

- 从剩余 58 份中拆出 17 份超限文件的顶层声明闭包到同目录 `-parts` / `Parts` 分片模块，
  入口文件保留原导出与 import 路径；第二批涉及脚本工具、组件与路由模块；
- 新增 17 份分片模块；同步补齐执行者台账 `notGates`、`@ts-nocheck` 基线与相关源码布局断言；
  剩余 41 份保留行内禁用待后续批次。

**清账进度（2026-12-20，拆 `max-lines` 行内禁用第三批：10 份超限文件 → 10 份分片模块）**：

- 拆出 9 份组件文件的非导出子组件 / 辅助函数与 1 份 ship 关单脚本辅助函数到同目录 `-parts` / `Parts` 分片模块，
  入口文件保留原导出与 import 路径；同步登记执行者台账与选中态登记；
- 新增 10 份分片模块；剩余 30 份保留行内禁用待后续批次。

**清账进度（2026-12-20，拆 `max-lines` 行内禁用第四批：3 份超限文件 → 3 份分片模块）**：

- 拆出 `workflow-types.ts` 的类型 / 常量表、`DetailHeader.tsx` 的辅助函数与类型、`AdapterViewChrome.tsx` 的组件到同目录分片模块，
  入口文件保留原导出与 import 路径；
- 新增 3 份分片模块；剩余 27 份保留行内禁用待后续批次。

**清账进度（2026-12-20，拆 `max-lines` 行内禁用第五批：6 份超限文件 → 8 份分片模块）**：

- 拆出 `CharacterDetailModal`、`use-series-organizer`、`use-model-test-generate`、`ModeContractEditorView`、`AdapterEditorPanels` 与 `review.ts` 的顶层声明到同目录分片模块，
  入口文件保留原导出与 import 路径；
- 新增 8 份分片模块；剩余 21 份保留行内禁用待后续批次。

**清账进度（2026-12-20，拆 `max-lines` 行内禁用第六批：10 份超限文件 → 11 份分片模块）**：

- 拆出 7 份 CJS 门禁脚本、`check-reformat-only` 报告段、`ci-github-mirror-push` 模块与 `ui-primitives-rules-p1-p37` 规则表到同目录分片模块；
- 新增 11 份分片模块，并同步执行者台账、`@ts-nocheck` 基线与源码布局断言；剩余 11 份保留行内禁用待后续批次。

**清账进度（2026-12-21，拆 `max-lines` 行内禁用第七批（收尾）：10 份超限文件 → 19 份分片模块）**：

- 拆出 `ModelAdaptersView`、`asset` / `workflow-list` 路由、`ship-preflight` / `ship-standalone` / `ship-args`、`dev-launcher`、`check-file-structure`、`oxlint.parity.config.mjs` 与工具台 `app.js` 的自包含声明 / procedure / 配置表 / UI 工厂到同目录分片模块；
- 入口文件保留原导出与 import / require 路径，工具台页面改为 module 入口并同步服务端静态文件白名单；同步更新执行者台账、`@ts-nocheck` 基线、运行时脚本清单与源码布局断言；
- 仅余 `scripts/ci/ci-image-plan.mjs` 因既有「构建期第一步不得 import 仓库内模块」判据保留行内禁用。

**清账进度（2026-12-21，移除最后一份 `max-lines` 行内禁用：`scripts/ci/ci-image-plan.mjs`）**：

- 在保持「只 import `node:` 模块」契约与命令语义不变的前提下收敛该脚本实现到 400 行内，移除全仓最后一份文件级 `oxlint-disable max-lines`；
- `grep -rl "oxlint-disable max-lines" src scripts tools e2e tests` 归零，112 份存量全部清完。

**清账进度（2026-12-19，第五十一刀：拆 `lib/llm/server.ts` 655 → 三份）**：

- `server-config.ts`（367 行）：配置与连接层（守卫 / 默认值 / 远端条目 / 配置读取 / 掩码 / 失败描述）；
- `server-calls.ts`（315 行）：调用层（completeLLM / streamLLM / completeLLMStructured / completeLLMTools）；
- `server.ts`（4 行）：入口，两份原样再导出。

- 清账：`max-lines` 1 份、`max-depth` 1 处、`no-unnecessary-condition` 8 处。

**清账进度（2026-12-19，第五十二刀：拆 `studio/workflow-library/hooks/use-workflow-actions.ts` 653 → 两份）**：

- `use-workflow-online-copy.ts`（264 行）：在线复制流程（类型契约 + describeDownloadTarget / readDownloadDir +
  useOnlineCopyFlow）；`use-workflow-actions.ts`（429 行）：useWorkflowActions 主体 + 转出。

- 清账：`max-lines` 1 份、`curly` 5 处、`max-nested-callbacks` 1 处、`no-unnecessary-condition` 7 处。

**清账进度（2026-12-19，第五十三刀：拆 `studio/workflow-editor/workflow-editor-build-nodes.ts` 654 → 两份）**：

- `workflow-editor-build-boundary.ts`（303 行）：边界构建层（Z 常量 / 类型 / buildBoundaryPinNode /
  buildBoundaryGroup / layoutBoundaryPins）；`workflow-editor-build-nodes.ts`（376 行）：buildInitialNodes 主体 + 转出。

- 清账：`max-lines` 1 份、`no-unnecessary-condition` 4 处。
  **清账进度（2026-12-18，第五十刀：拆 `workshop/VideoStudio.tsx` 690 → 三份）**：

- `VideoStudioShared.tsx`（222 行）：共享件（类型契约 / 常量 / `isReworkFailedShot` / 两个重做函数）；
- `VideoStudioParts.tsx`（59 行）：子组件（区域选择槽 + 空态，均改箭头函数）；
- `VideoStudio.tsx`（433 行）：主组件，从共享件取类型/常量/重做函数，从子组件件取渲染件。

- 清账：`max-lines` 1 份、`function-component-definition` 3 处。

**清账进度（2026-12-19，第五十四刀：拆 `comfyui/status.ts` 748 → 三份）**：

- `status-types.ts`（50 行）：类型契约（快照形状 / globalThis 声明 / TTL 常量）；
- `status-probe.ts`（501 行）：探测层（启动器 / 端口 / 子进程 PID / `snapshotOnce` 全流程）；
- `status.ts`（145 行）：入口（缓存与在途去重编排 + 三份再导出）。
- 清账：`curly` 2 处、`no-underscore-dangle` 3 处（两个 `__` 前缀的 globalThis 键改名）、
  `no-unnecessary-condition` 2 处（命名组 `?.` 与 `string` 上的死 `??`）。
  **不翻案**：上一节判过「不开」的 `typescript/strict-void-return`，与实现为空的
  `unicorn/no-useless-length-check`，不因「全规则档」重启。

### 4.3 插件面：`react-doctor`（ISSUE #6444 第二批，2026-12-10）

**先纠正上一节那个「466 条」**：它混了两件事 —— 真没装（引用即 `Plugin '…' not found`，同 #3488），
与装了但判决面没注册。按命名空间逐条枚举，预设 4.7.1 的 701 条里属外部 jsPlugin 的共 **460 条**：

| 命名空间           | 条数 | 处置                                                                                                                     |
| ------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------ |
| `react-doctor/*`   | 432  | 本批新装 `oxlint-plugin-react-doctor@0.9.23`，见下                                                                       |
| `anti-slop/*`      | 17   | **预设随包自带**（不是没装）；16 条开着的全有存量 5192 处（最高 `no-unknown-parameters` 949 处 / 464 份），0 条可开      |
| `perfectionist/*`  | 6    | 不装：`sort-jsx-props` / `sort-interfaces` / `sort-object-types` 3 条已由 `check-oxlint-zero-rules.mjs` 的 ZERO_RULES 守 |
| `awesomeness/*`    | 2    | 随包自带；`no-novel-comments` 早就按目录登记例外（#2924），`require-disable-reason` 59 处                                |
| `@nkzw/*`          | 1    | 不装：为 1 条规则加一个依赖不划算                                                                                        |
| `no-only-tests/*`  | 1    | 不装：与已开的 `vitest/no-focused-tests` 判的是同一件事                                                                  |
| `unused-imports/*` | 1    | 本仓早就装了、判决面也开着（#3440），全仓 0 命中                                                                         |

`react-doctor` 那 432 条按根级 `--type-aware` 探针实测（面 = `pnpm lint` 的同一张脸）：

- **374 条 0 命中** ⇒ 抬成判决项（`scripts/lib/oxlint-full-ruleset-batch.mjs` 的
  `reactDoctorFreeTier`），文件面收在 `src/**` —— 理由与成本读数见 `oxlint.parity.config.mjs` 该块的注释；
- **56 条有存量**（525 处 / 294 份）⇒ 本批不开，逐条见下表；
- **2 条预设自己写 `off`**（`no-impure-call-at-module-scope`、`async-await-in-loop`）⇒ 照预设不开。

**为什么值得装这个依赖**：本仓就是它会判的那套栈 —— react `^19.3.1`、@tanstack/react-query
`^5.104.5`、zustand `^5.0.16`、zod `^4.6.7`、Next 16。零命中名单里 `query/*` 9 条、`zustand/*` 4 条、
`zod/*` 2 条、`nextjs/*` 18 条全是这套栈的真判据；`rn/*`（29）、`ink/*`（20）、`tanstack-start/*`（16）
这几族在本仓是 no-op —— 插件自己按「文件里有没有 import 那个库」短路，不产生额外读数。

**56 条有存量的读数**（处数 / 份数，本批不开）：

| 规则                                                              | 处数    | 份数 |
| ----------------------------------------------------------------- | ------- | ---- |
| `react-doctor/js-combine-iterations`                              | 108     | 79   |
| `react-doctor/js-set-map-lookups`                                 | 58      | 41   |
| `react-doctor/no-giant-component`                                 | 53      | 52   |
| `react-doctor/no-cramped-container-padding`                       | 41      | 30   |
| `react-doctor/shadcn-icon-button-requires-label`                  | 39      | 17   |
| `react-doctor/server-sequential-independent-await`                | 22      | 16   |
| `react-doctor/no-json-parse-stringify-clone`                      | 16      | 8    |
| `react-doctor/zod-v4-no-deprecated-schema-apis`                   | 13      | 3    |
| `react-doctor/js-flatmap-filter`                                  | 11      | 9    |
| `react-doctor/prefer-module-scope-pure-function`                  | 11      | 11   |
| `react-doctor/js-index-maps`                                      | 9       | 9    |
| `react-doctor/no-tiny-text`                                       | 9       | 6    |
| `react-doctor/no-side-effect-in-state-updater-function`           | 8       | 5    |
| `react-doctor/no-adjust-state-on-prop-change`                     | 8       | 6    |
| `react-doctor/rerender-lazy-ref-init`                             | 7       | 7    |
| `react-doctor/no-pass-data-to-parent`                             | 6       | 6    |
| `react-doctor/no-pass-live-state-to-parent`                       | 6       | 3    |
| `react-doctor/no-fetch-response-used-without-status-check`        | 6       | 6    |
| `react-doctor/no-inline-exhaustive-style`                         | 6       | 5    |
| `react-doctor/no-all-caps-body-text`                              | 5       | 5    |
| `react-doctor/no-impure-state-updater`                            | 5       | 4    |
| `react-doctor/no-small-form-control-text`                         | 5       | 5    |
| `react-doctor/no-img-without-dimensions`                          | 5       | 5    |
| `react-doctor/no-placeholder-only-field`                          | 5       | 3    |
| `react-doctor/server-hoist-static-io`                             | 5       | 5    |
| `react-doctor/no-ref-current-in-render`                           | 4       | 3    |
| `react-doctor/no-loading-flag-reset-outside-finally`              | 4       | 3    |
| `react-doctor/prefer-module-scope-static-value`                   | 4       | 4    |
| `react-doctor/zod-v4-prefer-top-level-string-formats`             | 3       | 1    |
| `react-doctor/async-parallel`                                     | 3       | 3    |
| `react-doctor/effect-needs-cleanup`                               | 3       | 3    |
| `react-doctor/no-hover-only-reveal`                               | 3       | 2    |
| `react-doctor/no-unguarded-browser-global-in-render-or-hook-init` | 3       | 1    |
| `react-doctor/no-unguarded-browser-global-at-module-scope`        | 3       | 1    |
| `react-doctor/rerender-memo-with-default-value`                   | 2       | 2    |
| `react-doctor/no-locale-format-in-render`                         | 2       | 2    |
| `react-doctor/no-prop-callback-in-render`                         | 2       | 2    |
| `react-doctor/js-cache-property-access`                           | 2       | 2    |
| `react-doctor/rendering-hydration-no-flicker`                     | 2       | 2    |
| `react-doctor/no-ungated-tailwind-animation`                      | 2       | 2    |
| `react-doctor/no-redundant-display-class`                         | 1       | 1    |
| `react-doctor/no-eager-new-in-use-state-initializer`              | 1       | 1    |
| `react-doctor/no-enter-submit-without-ime-composition-guard`      | 1       | 1    |
| `react-doctor/rendering-conditional-render`                       | 1       | 1    |
| `react-doctor/no-layout-transition-inline`                        | 1       | 1    |
| `react-doctor/no-set-state-after-await-in-effect`                 | 1       | 1    |
| `react-doctor/no-async-event-handler-without-reentry-guard`       | 1       | 1    |
| `react-doctor/no-derived-useState`                                | 1       | 1    |
| `react-doctor/no-hydration-branch-on-browser-global`              | 1       | 1    |
| `react-doctor/no-invisible-focus-control`                         | 1       | 1    |
| `react-doctor/no-tailwind-layout-transition`                      | 1       | 1    |
| `react-doctor/rerender-state-only-in-handlers`                    | 1       | 1    |
| `react-doctor/no-chain-state-updates`                             | 1       | 1    |
| `react-doctor/nextjs-no-side-effect-in-get-handler`               | 1       | 1    |
| `react-doctor/prefer-dvh-over-vh`                                 | 1       | 1    |
| `react-doctor/async-defer-await`                                  | 1       | 1    |
| **合计 56 条**                                                    | **525** | —    |

**下一批从哪儿切**：`js-combine-iterations`（108 / 79）与 `js-set-map-lookups`（58 / 41）是纯改写、
判据无争议，先清；`no-giant-component`（53 / 52）、`no-cramped-container-padding`（41 / 30）、
`no-tiny-text`（9 / 6）属阈值档，要先拍阈值再动；`zod-v4-no-deprecated-schema-apis`（13 / 3）
跟 zod 升级路径绑定，单独一批。

35 条**非插件面**的存量（8940 处 / 2031 份）已随 #6455 开成判决项 + 按文件挂账：
读数与状态见 §4.2，清账批次见 §4.5。

### 4.4 插件面收口：55 条按逐字路径挂账、1 条并入零命中批、`anti-slop` 判「不开」

§4.3 说「56 条有存量」是按**全脸**读的；判决面只判 `src/**`，所以按判决面重算：

- **55 条**在 `src` 里有存量（387 条「规则 × 文件」条目）⇒ 规则本体开给新代码，存量按**逐字路径**
  挂账在 `scripts/lib/oxlint-react-doctor-ledger.mjs`（名单连同块注释超过 `max-lines` 400 行
  ⇒ 数据按份切到同目录的 `-p1` / `-p2`，口径只写在那份模块的文件头）。做法与 T1 的 `typescript/no-unsafe-type-assertion`
  块、B5 清账批同一条：路径是字面量、不是 glob，**新增文件不自动继承豁免**；清一份删一行。
  **⚠️ 2026-12-23 补正（承接单 7201）**：原落地时只写了 `files + rules: off` 的挂账块，
  **漏了「规则本体开在 `src/**` 档」这一步** —— override 不会自己把规则开起来，于是这 55 条
  从未启用（判决面 820 / 875），挂账成了死豁免。现已按预设 severity（48 warn + 7 error）
  把本体补开进 `scripts/lib/oxlint-react-doctor-ledger.mjs` 的 `reactDoctorLedgerRules`
  （与挂账同住，`reactDoctorLedgerBody` 排好「本体先开、逐字路径 `off` 后豁免」的顺序），
  并补 92 个主干两周新增的「规则 × 文件」命中到 `-p3` 分份（25 条规则，380 → 472 条挂账）；
  补开后判决面 876 / 876（本读数受主干期间新增规则影响，口径为「ledger 每条至少一处非 off」）。
  确定性用例 `tests/oxlint-react-doctor-ledger.test.ts` 钉死「挂账每条在判决面至少一处非 off」
  （范式同 `tests/oxlint-full-ruleset-stock.test.ts`，它守 35 条非插件面）。
- `no-async-event-handler-without-reentry-guard` 全仓唯一那 1 处命中落在 `src` 之外 ⇒ 对判决面就是
  零命中，**并入零命中批**（375 条），不需要挂账。

**踩过的坑（写下来省下一次）**：override 的 `files` 是 glob，路径里的 `(` `)` 必须转义才匹配字面量。
本仓有 11 份文件在 `src/app/(main)/…` 下 —— 直接写原路径时，整块 override 对这 11 份**静默无效**
（正控：去掉 override 该文件 1 条诊断；加上后 0 条）。写法用**字符类**而不是反斜杠：

- ✅ `src/app/[(]main[)]/settings/components/…`（实测命中，且不含反斜杠）；
- ❌ `src/app/\(main\)/…` —— 能匹配，但字符串里的反斜杠会撞**已清零**的
  `unicorn/prefer-string-raw`，`check-oxlint-zero-rules` 当场红（我第一版就是栽在这）。

**判据**：挂账落地后 `pnpm lint`（全仓 `--type-aware --deny-warnings`）exit 0。

#### `anti-slop` 的 16 条：判「不开」

1. 它**不是没装**：`anti-slop` 是预设随包自带的子路径插件，想开随时能开 —— 缺的不是依赖，是口径。
2. 读数 5192 处 / 约 2300 份，且分布说明它撞的是既有策略：`no-module-mocking` 892 处大量落在
   `tests/**`（本仓测试大量 `vi.mock`）；`no-unknown-parameters` 949 处正对本仓 tRPC / 边界层里
   `unknown` 的既定用法。开它等于**改策略**，不是清污批能收的活。
3. 真要开，挂账体量会逼着把它按规则拆成 16 个模块（单文件 900 行硬闸），成本与本批不成比例。

结论：留给「安全边界策略」那一类单子重新拍口径，不在清污节奏里硬推。

### 4.5 分批清账（本单只开规则 + 挂账，清账按批开单）

切法：**小件先清、结构规模类跟上、大件最后按文件啃**。每批的「已清」= 该规则模块里的行被删掉、
对应文件的规则回到判决面；整条清完就删模块与 `fullRulesetStock` 里那一行，并把 4.2 表里的状态改掉。

| 批  | 内容                                                                                         | 处数 | 份数（按规则计 / 去重） | 备注                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------- | ---- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| A   | 19 条 ≤26 处的小件                                                                           | 160  | 109 / 105               | 一条规则一单最省事；`react/rule-suppression` 与 #3438 死豁免口径同族。**19 条全清（160 处），`max-classes-per-file` 6 份全清** |
| B   | 6 条中等件（`no-shadow`、`max-depth` 等）                                                    | 686  | 369 / 320               | 多为改名 / 拆函数，可一条规则一刀。**两条小件已清 88 处（余 11 处卡在 R5 棘轮 / 900 行硬闸，并入拆文件那一批），剩 4 条整件**  |
| C   | 5 条结构规模类（`curly`、`array-type`、`max-lines` 等）                                      | 1976 | 747 / 629               | `curly` / `array-type` 有 fixer，先跑 `--fix` 再人看                                                                           |
| D   | 5 条大件（`no-console`、`filename-case`、两条 TS 类型感知、`function-component-definition`） | 6192 | 2321 / 1644             | 按文件分批，单批别超 ~50 份；`filename-case` 是纯 rename，单独一单                                                             |

**不翻案**：上一节判过「不开」的 `typescript/strict-void-return`（981 处里 546 处是 TS 合法的
「返回值函数传给 void 回调」，规则没有对应选项）、与实现为空的 `unicorn/no-useless-length-check`，
不因「全规则档」重启。
