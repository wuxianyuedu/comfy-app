## Fixed

- `GA 回调结论回读` 的两支结论行不再踩「已清零 oxlint 规则」的回潮（#6436）：
  PR #6436 的 GA `重档静态判据` 那一格红在一行 ——
  `scripts/ci/ci-ga-verdict-readout.mjs:337:8  typescript(no-unnecessary-template-expression)`，
  探针是 `check-oxlint-zero-rules.mjs`（41 条已清零规则的全仓硬闸）。
  那一行是 #6422「结论行按档念」带回来的：两支话术里**没有插值**的片段被写成了
  带空插值的模板串 / 用 `+` 拼字面量尾巴，于是先撞 `no-unnecessary-template-expression`、
  改完形态再撞 `eslint/prefer-template`（两条都在同一份清零清单里）。
- 修法是**形态**而不是判据：两支整条写成一个模板串，条件片段先落局部变量再插值
  （`const note = …; return \`…${note}\``）。分档话术逐字未动，退码一字未改
  （仍是 fail-closed 的 `2`；本单只修「CI 红在形态」这一格）。
- 判据：`tests/ci-ga-verdict-readout.test.ts` 新增 1 条 —— 两支话术逐字还在
  （`本跑的回调还没到` / `平台上那笔回调绑的不是本跑的 sha` / `认不出归属`）、
  且源码里不再出现空 `{}` 插值形态；`check-oxlint-zero-rules.mjs` 全仓复跑 41 条 0 命中。
