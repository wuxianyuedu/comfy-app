/**
 * 「全规则档」存量挂账 · `react/rule-suppression`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **20 处 / 16 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "src/components/agent-run/ShotReviewDialog.tsx": 1,
  "src/components/studio/hooks/use-model-library.ts": 1,
  "src/components/studio/project-canvas/CanvasNode/hooks/use-generate.ts": 1,
  "src/components/studio/project-canvas/CanvasNode/hooks/use-workflow-io.ts": 3,
  "src/components/studio/project-canvas/GlobalStepLogPanel.tsx": 1,
  "src/components/studio/project-canvas/hooks/use-canvas-hydration.ts": 1,
  "src/components/studio/workflow-editor/FitOnOpen.test.tsx": 1,
  "src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts": 1,
  "src/components/studio/workflow-editor/hooks/use-workflow-graph-derivation.ts": 1,
  "src/components/studio/workflow-library/hooks/use-default-value-seeding.ts": 1,
  "src/components/ui/use-debounced-loader.ts": 1,
  "src/components/workshop/ModelTestView.tsx": 2,
  "src/components/workshop/ReviewVerdictDialogButton.tsx": 1,
  "src/components/workshop/hooks/use-workshop-pipeline-effects.ts": 2,
  "src/components/workshop/hooks/use-workshop-production-sync.ts": 1,
  "src/components/workshop/model-adapters/AdapterNav.tsx": 1,
};
