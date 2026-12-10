/**
 * 「全规则档」存量挂账 · `max-depth`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **127 处 / 45 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/ci/ci-ga-verdict-readout.mjs": 1,
  "scripts/ci/ci-github-verdict-chain.mjs": 2,
  "scripts/ci/ci-github-verdict-logs.mjs": 3,
  "scripts/ci/ci-github-verdict-read.mjs": 1,
  "scripts/ci/ci-mirror-hosted-await.mjs": 1,
  "scripts/db/db-schema-state.mjs": 1,
  "scripts/devtools/screen-render.mjs": 3,
  "scripts/freshness/freshness-ledger.mjs": 1,
  "scripts/gates/check-allow-builds.cjs": 6,
  "scripts/gates/check-cn-lost-classes.cjs": 10,
  "scripts/gates/check-file-structure.cjs": 1,
  "scripts/gates/check-react-updater-purity.cjs": 1,
  "scripts/gates/check-scripts-typecheck.cjs": 1,
  "scripts/gates/check-soft-assertions.cjs": 5,
  "scripts/gates/check-tsc-diagnostic-executors.cjs": 7,
  "scripts/gates/check-ui-primitives.cjs": 4,
  "scripts/gates/idempotency-scan.cjs": 1,
  "scripts/gates/screen-inventory.cjs": 1,
  "scripts/lockfile/lock-diff.mjs": 1,
  "scripts/ship/ship-close.mjs": 2,
  "scripts/ship/ship-poll.mjs": 4,
  "scripts/ship/ship-preflight.mjs": 1,
  "scripts/storybook-checks/cva-variant-source.mjs": 2,
  "src/components/studio/project-canvas/CanvasNode/hooks/use-generate.ts": 3,
  "src/components/studio/project-canvas/hooks/use-task-step-log-stream.ts": 1,
  "src/components/studio/workflow-library/CustomNodesSettings/hooks/use-custom-nodes-settings.ts": 1,
  "src/components/studio/workflow-library/hooks/use-workflow-import.ts": 2,
  "src/lib/comfyui/reaper.ts": 13,
  "src/lib/comfyui/reference-loader-chain.ts": 2,
  "src/lib/comfyui/workflow-detail-io.ts": 1,
  "src/lib/comfyui/workflow-detail-raw-inputs.ts": 6,
  "src/lib/comfyui/workflow-detail-raw.ts": 2,
  "src/lib/comfyui/workflow-subgraph-parse-graph.ts": 10,
  "src/lib/llm/server.ts": 1,
  "src/lib/llm/video-task-util.ts": 3,
  "src/lib/production/prompt-lint.ts": 4,
  "src/lib/workflow/workflow-file-diff.ts": 2,
  "src/lib/workflow/workflow-param-mapping.ts": 1,
  "src/lib/workshop/generation-client.ts": 1,
  "src/lib/workshop/generation-log.server.ts": 3,
  "src/lib/workshop/media-source.server.ts": 3,
  "src/server/agent/run-engine.ts": 1,
  "tests/a11y-axe-stories.test.ts": 1,
  "tests/button-hover-depth.test.ts": 4,
  "tools/scripts/object-info-baseline-sync.mjs": 2,
};
