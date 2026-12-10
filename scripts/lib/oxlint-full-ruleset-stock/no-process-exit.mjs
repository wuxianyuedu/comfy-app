/**
 * 「全规则档」存量挂账 · `unicorn/no-process-exit`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **26 处 / 19 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/build/standalone-link-repair.mjs": 1,
  "scripts/ci/ci-console-encoding.mjs": 1,
  "scripts/ci/ci-env-probe.mjs": 1,
  "scripts/ci/ci-image-plan.mjs": 1,
  "scripts/ci/ci-incremental-gates.mjs": 1,
  "scripts/ci/ci-mirror-drift.mjs": 1,
  "scripts/ci/ci-toolchain-selfcheck.mjs": 2,
  "scripts/db/migrate-artifact-taxonomy.mts": 2,
  "scripts/devtools/shell-smoke.mjs": 4,
  "scripts/devtools/worktree-remove.mjs": 1,
  "scripts/freshness/freshness-gate.mjs": 1,
  "scripts/gates/check-app-port-vectors.cjs": 2,
  "scripts/gates/check-file-structure.cjs": 1,
  "scripts/launcher-core/misc-ops.mjs": 1,
  "scripts/ship/ship-title.mjs": 1,
  "scripts/standalone-private-inputs.mjs": 1,
  "tools/scripts/object-info-baseline-sync.mjs": 1,
  "tools/toolbox/server.ts": 2,
  "tools/workshop-mcp-stdio.ts": 1,
};
