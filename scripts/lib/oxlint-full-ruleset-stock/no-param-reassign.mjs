/**
 * 「全规则档」存量挂账 · `no-param-reassign`（ISSUE #6455）。
 *
 * 读数：2026-12-10 根目录 `--type-aware` 探针实测 **18 处 / 6 份**，不是估读。
 * 下面每行 = 一份文件 + 该文件存量处数；名单是逐字路径而不是 glob，所以新增文件
 * **不自动继承**豁免 —— 新代码必须遵守规则，只在现存的这几份里留账。清一份就从这里删一行，
 * 那份文件的规则随之回到判决面。口径与批次切法：`docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5。
 *
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/devtools/force-ipv4-dns.cjs": 5,
  "scripts/gates/base-check.mjs": 1,
  "scripts/gates/check-cn-lost-classes.cjs": 2,
  "scripts/gates/check-ts-nocheck-ledger.cjs": 1,
  "scripts/ui-primitives/ui-primitives-engine.cjs": 8,
  "src/components/ui/sidebar.tsx": 1,
};
