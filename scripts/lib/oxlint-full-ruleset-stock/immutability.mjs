/**
 * 「全规则档」存量挂账 · `react/immutability`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **9 处 / 5 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "src/components/studio/history/hooks/use-stable-history-tasks.ts": 2,
  "src/components/studio/project-canvas/CanvasNode/hooks/use-workflow-callbacks.ts": 2,
  "src/components/studio/project-canvas/ImageGenerationPanel.tsx": 3,
  "src/components/studio/queue/hooks/use-queue-monitor.ts": 1,
  "src/components/studio/workflow-editor/hooks/UseRfTableWriters.test.tsx": 1,
};
