## Added

- **新增《流程 · CNB ⇄ GA 判决链》地图**（ISSUE #6672，`docs/guides/ci-ga-flow.md`）：一次 PR 判决的完整回路
  收成两张 mermaid 总图 + 四张表 —— 三条 CNB 平台池流水线各自的角色（`质量门禁` 是合并闸 /
  `GitHub 镜像同步（平台池）` 是派发器 / `api_trigger_ga_verdict` 是判决载体）、GA `pr-gate.yml` 四格判据与
  收尾回调、三态退码 `0`/`1`/`2` 及 `2` 的六个来路、日志两条搬运链（判红 relay 与判绿按需）、
  本地五招各自看得到什么。细则仍以规范 §13.5.33 那一族为唯一出处，本文只做地图，避免第二份出处。
  「已知断点」一节逐条带单号与实测读数：`--gh-logs` 认领 key 用错字段（#6660，实测等满 914s）、
  `.common` 锚点在册而无人引用（#6674）、`--diagnose` 的「下一动作」曾指向补读权 / 送
  `GA_CALLBACK_SHA` 两条走不通的路（#6675）。
- `scripts/docs/doc-facts.cjs` 把这份新指南登记进 `SCOPED_DOCS`：图里点名的每条路径都是执行者，
  纳入 `pnpm doc:check` 才保证「图上说有人跑」不会在脚本搬走之后继续成立。
