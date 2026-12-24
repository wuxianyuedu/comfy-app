## Fixed

- **把「props 12 / hook 200 行 / import 25 条」这组数字条款接进条款执行者判据的射程（ISSUE 7212）**：`doc-clause-executors.cjs` 只认 `**判据一句话**：` / `**拆分阈值**：` 两种起头（边界刻意窄，规范 19 章的既定口径），而账面停在这些条款「仅评审 / 待建」的旧态——执行者 `scripts/gates/check-view-hotspots.cjs` 早已在盘（AST 聚合档，props ≤12 / 组件与 hook ≤200 行 / import ≤25 条，改动面命中即红，阈值三条挂在 `.gate-thresholds.json`），三处账都没跟上。按 issue 出路①逐处收口：
  - `docs/standards/04-组件设计.md` §4.6 的条款段从「仅评审」改为点名在盘执行者；`scripts/gates/.review-only-clauses.json` 同步摘掉该条（清单只减不增：6 → 5）；
  - §19.3 第 11 行「props 12 个、hook 200 行、import 25 条」执行者从「待建」改为 `scripts/gates/check-view-hotspots.cjs`（含自测 `tests/view-hotspots-gate.test.ts`），状态「仅评审」→「硬闸（改动面；全量档只出读数）」；
  - §19.7「待确认的数字」按其节首流程（确认之后写回 §19.3 并从本节移出）删掉两行：「新函数 / 新文件 200/500」（§19.3 第 1 条的目标值行早已落硬闸）与「组件解构 props / hook 行数 / import 条数 12/200/25」（本轮落闸）。
  - 未被本轮收口的两行维持原态并注明原因：「目录直接子项上限」数字仍待定（无数字无从落判据，落闸时同批改表）；「失败路径有日志与用户可见出口」维持「待建」。issue 点名的示例注释「10+ 个可选 prop」是代码示例说明而非阈值条款，留在散文。
  - 验证：`pnpm doc:check` 全链绿（条款双向对账、清单条数棘轮与文档引用同判据）。
