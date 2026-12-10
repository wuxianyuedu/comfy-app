/**
 * 「全规则档」存量挂账 · `typescript/no-dynamic-delete`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **63 处 / 41 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/base-check/git-ref.mjs": 1,
  "scripts/launcher-core/run.mjs": 1,
  "src/app/(main)/settings/components/LlmLocalSection.tsx": 1,
  "src/components/studio/canvas/hooks/use-related-edges-highlight.ts": 4,
  "src/components/studio/history/history-utils.ts": 1,
  "src/components/studio/reference-library/hooks/use-reference-library.ts": 1,
  "src/components/studio/workflow-editor/WorkflowStores.tsx": 2,
  "src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form.ts": 1,
  "src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.ts": 1,
  "src/components/studio/workflow-library/WorkflowLibraryList.tsx": 2,
  "src/components/studio/workflow-library/hooks/use-workflow-actions.ts": 1,
  "src/components/ui/use-item-errors.ts": 1,
  "src/components/ui/use-throttled-progress.ts": 3,
  "src/components/workshop/ShotAnchorsSection.tsx": 1,
  "src/components/workshop/ShotStudio.tsx": 1,
  "src/components/workshop/VideoStudio.tsx": 1,
  "src/components/workshop/hooks/use-model-test-json.ts": 1,
  "src/components/workshop/hooks/use-workshop-generation.ts": 2,
  "src/config/custom-nodes.ts": 2,
  "src/lib/comfyui/raw-overrides.ts": 1,
  "src/lib/console/console-registry.ts": 1,
  "src/lib/core/config.test.ts": 2,
  "src/lib/log/app-runtime-log.test.ts": 2,
  "src/lib/media/size-preset.server.ts": 1,
  "src/lib/workflow/workflow-io-edit.ts": 2,
  "src/lib/workflow/workflow-output-binding.ts": 3,
  "src/lib/workflow/workflow-param-mapping.ts": 1,
  "src/lib/workflow/workflow-param-wiring.ts": 2,
  "src/lib/workflow/workflow-size-source.ts": 2,
  "src/lib/workshop/reference-loader-binding.ts": 3,
  "tests/ci-pr-failure-issue.test.ts": 1,
  "tests/ci-run-tool-readout.test.ts": 1,
  "tests/daily-tracks.test.ts": 1,
  "tests/executor-mode-consistency.test.ts": 1,
  "tests/freshness-ledger-backend.test.ts": 1,
  "tests/git-sandbox-env.test.ts": 2,
  "tests/helpers/gate-repo.ts": 1,
  "tests/helpers/git-sandbox-env.ts": 3,
  "tests/shell-gate.test.ts": 1,
  "tests/ship-preflight-merge-state.test.ts": 1,
  "tests/storybook-tsc-input.test.ts": 2,
};
