/**
 * 「全规则档」存量挂账 · `typescript/no-invalid-void-type`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **4 处 / 3 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "src/components/studio/project-canvas/hooks/use-canvas-hydration.test.ts": 1,
  "src/components/ui/use-interval.test.tsx": 2,
  "src/components/workshop/VideoStudio.tsx": 1,
};
