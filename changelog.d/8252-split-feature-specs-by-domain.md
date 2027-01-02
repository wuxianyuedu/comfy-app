## Fixed

- `docs/product/feature-specs.md`（4297 行）按 `feature-catalog.md` §2 的 26 个域拆成
  `feature-specs/specs-01-ws.md` … `specs-26-cf.md` 共 26 篇分域详述，主篇仅留导航与判据说明；
  187 条 `#### FR-…` 标题、编号与 `- 状态：` 列逐条不变，相对链接随目录层级加一层 `../`。
- 把 26 篇登记进 `SCOPED_DOCS`（名单单一出处 `FEATURE_SPECS_FILES`，见 `doc-facts-parts.cjs`）；
  `checkProductStatusConsistency` 改为读 26 篇分域详述（不再读空壳主篇），编号集合与状态一致性
  判据、专项测试、`doc:check` 的落点/链接校验全部切到分域篇；相关文档引用改指具体分域篇。
- 决定给产品规格一条体量读数：`doc:lines` 软预算（800–1000 行）与 `--check` 判定档的适用范围
  扩展到 `docs/product/**`（与规范正文同档，`docs/guides/**` 台账仍不在此列）；32 篇产品文档
  （本篇 + 26 篇分域详述 + 其余 5 篇）现均在 1000 行内，最大分域篇 670 行。
- `check-issue-refs.mjs` 补「拆篇 / 搬移」识别：新增行与本次 diff 中某条被删行逐字相同 ⇒ 判为
  搬运来的历史内容（只计存量、不判红），只对新写的带号行判红；否则拆一篇老文档就会把数百条
  历史引用误报成新增。用例见 `tests/check-issue-refs.test.ts`。
