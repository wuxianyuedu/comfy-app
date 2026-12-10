/**
 * 「全规则档」存量挂账 · `typescript/use-unknown-in-catch-callback-variable`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **36 处 / 33 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/ci/ci-ga-daily-failure-issue.mjs": 1,
  "scripts/ci/ci-ga-desktop-relay.mjs": 1,
  "scripts/ci/ci-ga-dispatch.mjs": 1,
  "scripts/ci/ci-ga-logs-on-demand.mjs": 1,
  "scripts/ci/ci-ga-logs-relay.mjs": 1,
  "scripts/ci/ci-ga-verdict-callback.mjs": 1,
  "scripts/ci/ci-ga-verdict-placeholder.mjs": 1,
  "scripts/ci/ci-ga-verdict-readout.mjs": 1,
  "scripts/ci/ci-ga-verdict-title.mjs": 1,
  "scripts/dev-launcher.mjs": 1,
  "scripts/devtools/logs.mjs": 1,
  "scripts/devtools/vrt.mjs": 1,
  "scripts/executor-host.mjs": 1,
  "scripts/gates/check-a11y-rules.cjs": 1,
  "scripts/gates/check-app-port-vectors.cjs": 1,
  "scripts/gates/check-comment-language.cjs": 1,
  "scripts/gates/check-coverage-subdomain-thresholds.cjs": 1,
  "scripts/gates/check-cp936-glyphs.cjs": 1,
  "scripts/gates/check-daily-attendance.mjs": 1,
  "scripts/gates/check-docs-api.cjs": 1,
  "src/components/studio/workflow-editor/WorkflowEditorInner.tsx": 1,
  "src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts": 1,
  "src/lib/async-action.ts": 1,
  "src/server/api/routers/film.test.ts": 1,
  "src/server/api/routers/llm.test.ts": 1,
  "src/server/api/routers/project.test.ts": 1,
  "src/server/api/routers/skill.test.ts": 1,
  "src/server/api/routers/workflow-model.test.ts": 1,
  "src/server/lib/audit.ts": 1,
  "tests/a11y-rules-gate.test.ts": 2,
  "tests/fetch-daily-shell.test.ts": 3,
  "tests/launcher-procs-netstat-snapshot.test.ts": 1,
  "tools/workshop-mcp-stdio.ts": 1,
};
