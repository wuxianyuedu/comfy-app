/**
 * 「全规则档」存量挂账 · `curly`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **452 处 / 121 份**，不是估读。
 * 2026-12-14 已清 386 处 / 108 份（B 批 `--fix`）—— 剩 13 份：12 份落在 >500 行的 src 文件上，
 * 加花括号会让行数增长，撞 R5 收缩棘轮（「改过的超限文件不得增长」），只能随拆件一起清；
 * 另 1 份是 `scripts/ship/ship-platform.mjs`：加 2 处花括号 898 → 902 行，撞 900 行 infra 硬闸。
 * 2026-12-15：拆 `workflow-library/WorkflowLibraryList.tsx` 三份时清掉 11 处（拆后两份都 ≤400 行，
 * 花括号不再撞棘轮），余 **59 处 / 13 份**。
 * 2026-12-15：拆 `studio/queue/hooks/use-queue-monitor.ts` 四份时清掉 15 处（拆后最大一份 424 行，
 * `--fix` 加花括号不再撞 R5），余 **44 处 / 12 份**。
 * 2026-12-15：拆 `studio/queue/QueueMonitorParts.tsx` 四份时清掉 1 处，余 **43 处 / 11 份**。
 * 2026-12-16：拆 `core/repository-task.ts` 三份时清掉 4 处（`--fix` 加花括号；拆后三份都
 * ≤400 行，改动不再撞 R5），余 **39 处 / 10 份**。
 * 2026-12-19：拆 `use-workflow-actions.ts` 时清掉 5 处（`if (result.ok) void load()` 等单行体加花括号）。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/ship/ship-platform.mjs": 2,
  "src/components/studio/workflow-library/workflow-library-config.ts": 10,
  "src/components/workshop/model-adapters/AdapterViewChrome.tsx": 7,
  "src/components/workshop/model-adapters/AdapterEditorPanels.tsx": 6,
  "src/components/studio/workflow-library/hooks/use-workflow-library.ts": 4,
  "src/lib/comfyui/status.ts": 2,
  "src/components/studio/history/HistoryDetailModal.tsx": 1,
  "src/components/studio/logs/LogPanel.tsx": 1,
  "src/components/workshop/ModelAdaptersView.tsx": 1,
};
