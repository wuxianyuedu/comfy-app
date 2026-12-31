## Changed

- **`scripts/README.md` 目录导航按磁盘现算重写**：删掉易腐的份数（「19 份 / 33 份 / 约 124 份」一类数字改成只说「这里是导航不是账」）、
  补齐漏登的域子目录（`agent-hooks/` `doctor/` `dev-next/` `work-status/` 与 `renderer/` 的 Blender 驱动）、
  顶层入口清单补上 `dev-launcher-facade.mjs` / `next-types-clean.mjs` / `screenshot-view-routes.mjs`，
  隐藏台账一节补全到 35 份对账 json；`docs/` 那一行的职责删掉已退役的 API 文档（TypeDoc）。
- **导航覆盖有了机器判据**：`scripts/gates/check-doc-layout-and-links.cjs` 新增 `checkScriptsReadmeCoverage()`，
  接进 `pnpm doc:check`（`scripts/gates/check-doc-references.cjs` 的 `main` 里调用）——
  顶层入口 / 域子目录 / 隐藏台账三类按磁盘现算逐条点名，导航表里列着已删目录的反向也判。
  新增或迁移一份脚本 / 一个子目录 / 一份隐藏台账而漏写导航，提交前的 `doc:check` 当场变红。
- **回归用例**：`tests/scripts-readme-coverage.test.ts` 钉纯判定五格（漏顶层入口 / 漏域子目录 / 漏隐藏台账 /
  死行反向 / 表格首列解析）与真仓库正控（改坏导航那一行 ⇒ `doc:check` 变红并点名 `scripts/README.md`）。
