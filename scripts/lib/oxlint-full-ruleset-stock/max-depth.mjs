/**
 * 「全规则档」存量挂账 · `max-depth`（ISSUE #6455）。
 *
 * 读数：2026-12-10 探针实测 127 处 / 45 份；2026-12-12 清掉 12 处 / 12 份
 *（深度 5 的简单形态：抽内层函数或合并条件），余 114 处 / 32 份；
 * 2026-12-12 拆 `reaper.ts`（837 行 → 三份）时把它的 13 处一并清完，余 **101 处 / 31 份**。
 * 2026-12-15：拆 `workshop/generation-client.ts` 三份时清掉它最后 1 处（`progress` 帧的节点级
 * 读数抽出 `progressNodeOf`），余 **100 处 / 30 份**。
 * 2026-12-18：拆 `workflow/workflow-file-diff.ts` 三份时清掉 2 处（`nodeSpansOf` 里
 * 「解析节点 JSON + 压入 span」的多层嵌套抽成 `pushNodeSpan` 辅助函数）。
 * 2026-12-16：拆 `server/agent/run-engine.ts` 时清掉 1 处（镜头评审的「文本 try 里再套视觉 try」
 * 摞成第 5 层 —— 抽成 `aiShotVerdict` 一层调用，判据仍在同一处），余 **99 处 / 29 份**。
 * 2026-12-15：拆 `comfyui/workflow-subgraph-parse-graph.ts` 时清掉 10 处（`buildSubgraphGraph`
 * 里四步抽出：`collectProxyAuthorLabels` / `foldInputLink` / `foldOutputLinks` / 预览条目），
 * 余 **90 处 / 29 份**。

 * 2026-12-19：拆 `lib/llm/server.ts` 时清掉 1 处（SSE 行解析的 try 块抽成 `feedSseToken`，
 *  降一层嵌套）。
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
  "scripts/devtools/screen-render.mjs": 3,
  "scripts/gates/check-allow-builds.cjs": 6,
  "scripts/gates/check-cn-lost-classes.cjs": 10,
  "scripts/gates/check-soft-assertions.cjs": 5,
  "scripts/gates/check-tsc-diagnostic-executors.cjs": 7,
  "scripts/gates/check-ui-primitives.cjs": 4,
  "scripts/ship/ship-close.mjs": 2,
  "scripts/ship/ship-poll.mjs": 4,
  "scripts/storybook-checks/cva-variant-source.mjs": 2,
  "src/components/studio/project-canvas/CanvasNode/hooks/use-generate.ts": 3,
  "src/components/studio/workflow-library/hooks/use-workflow-import.ts": 2,
  "src/lib/comfyui/reference-loader-chain.ts": 2,
  "src/lib/comfyui/workflow-detail-io.ts": 1,
  "src/lib/comfyui/workflow-detail-raw.ts": 2,
  "src/lib/llm/video-task-util.ts": 3,
  "src/lib/production/prompt-lint.ts": 4,
  "src/lib/workshop/generation-log.server.ts": 3,
  "src/lib/workshop/media-source.server.ts": 3,
  "tests/button-hover-depth.test.ts": 4,
  "tools/scripts/object-info-baseline-sync.mjs": 2,
};
