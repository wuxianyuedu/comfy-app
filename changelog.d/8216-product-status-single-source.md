## Fixed

- 产品需求的**状态现在只有一处出处**（`docs/product/feature-catalog.md` §2 状态列）：
  词表外写法（「部分上线」「已移除」）与句首无状态词的四条一并收进 §1 的五词表
  （`已上线` / `灰度` / `部分实现` / `计划中` / `已退役`），同编号在四份文档里的状态改成一词。
- 修掉四处互相矛盾：`feature-catalog.md` §3 原把 FR-TM-03~05 归在「计划中」而 §2 写另一个词；
  `team-architecture-roadmap.md` §2.2 原写「分享 / 评审包权限 / Render Farm 也尚无实现」；
  同文件 §4.2 原写「状态仍保持 `计划中`……不改为已上线 / 部分实现」（增量备份与系列级权限隔离早已落地）；
  `feature-specs.md` 的 FR-TM-06 原写「计划中」而 catalog 写「部分实现」；FR-AU-01 / 02 在目录表停在
  「已上线」而规格写「已移除」。
- `team-architecture-roadmap.md` §4 登记表改成只抄录状态词（残余与已落地子块指向 catalog 与 specs），
  不再复写第二份状态结论；§3 收尾的话术从「保持 `计划中`」改为「不写 `已上线`、已落地子块写 `部分实现`」。
- 新增 `doc:check` 检查点 `scripts/gates/doc-product-status-consistency.cjs`（状态词表封闭 /
  同编号同状态 / catalog §3 归组与 §2 同源），入口接在 `check-doc-references.cjs` 的 `main()`；
  口径登记在 `docs/reference-facts.md` §3.12，用例 `tests/check-doc-product-status.test.ts`（14 条，
  含三条一次性克隆正控：词表外写法、specs 同编号异词、路线图与目录表异词都会当场判红）。
