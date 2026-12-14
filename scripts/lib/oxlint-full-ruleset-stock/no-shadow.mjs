/**
 * 「全规则档」存量挂账 · `no-shadow`（ISSUE #6455）。
 *
 * 读数：2026-12-10 探针实测 184 处 / 110 份；2026-12-12 清掉 50 处 / 33 份（`setState` 回调
 * 与外层同名、`map`/`filter` 回调参数遮蔽、`vi.hoisted` 内层与外层解构同名三类），
 * 余 **134 处 / 77 份** —— 其中 110 处在 >500 行的文件里，那些必须跟「拆文件」一起做（R5）。
 * 2026-12-14 B 批清了 45 份里的全部源码 / 脚本面（`src/` 非测试件 + `scripts/` + `src/` 下的用例文件），
 * 剩下面 25 份：`tests/` 与 e2e / tools 里的「describe 内重复声明同名 const」形态，随各自批次清；
 * 另 1 份 `scripts/ship/ship-platform.mjs` 的 `cleanBranch` 改名会多占 3 行、撞 900 行 infra 闸，留给它的拆件。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/ship/ship-platform.mjs": 1,
  "e2e/critical-flows.spec.ts": 1,
  "src/components/studio/comfyui/hooks/use-comfyui-control.test.ts": 4,
  "src/components/studio/history/history-detail-derive.test.ts": 1,
  "src/components/studio/workflow-library/WorkflowLibraryLayout.test.tsx": 1,
  "src/components/studio/workflow-library/workflow-library-param-cards.test.ts": 2,
  "src/lib/comfyui/executor-dispatch.test.ts": 1,
  "src/lib/comfyui/lifecycle.test.ts": 23,
  "src/lib/workflow/workflow-exposed-params.test.ts": 1,
  "src/lib/workshop/api-channel-core.test.ts": 1,
  "tests/changed-scope.test.ts": 1,
  "tests/ci-daily-failure-issue.test.ts": 1,
  "tests/ci-ga-verdict-readout.test.ts": 5,
  "tests/ci-toolchain-selfcheck.test.ts": 3,
  "tests/daily-tracks.test.ts": 2,
  "tests/dev-launcher-toolchain-gate.test.ts": 1,
  "tests/helpers/gate-repo.ts": 1,
  "tests/no-platform-ci-config.test.ts": 1,
  "tests/precommit-timing.test.ts": 1,
  "tests/shell-gate.test.ts": 3,
  "tests/ship.test.ts": 4,
  "tests/spawn-shell-scan.test.ts": 1,
  "tests/sqlite-pragma-sites.test.ts": 2,
  "tests/surface-ladder-contrast.test.ts": 1,
  "tools/toolbox/public/app.js": 3,
};
