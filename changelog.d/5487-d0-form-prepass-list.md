## Fixed

- **#5487 落地后主干的两处红，本笔一起收掉**（同一张 PR 的后续修正）。

  **① D0 名单漏登：** PR #5487 往 `.githooks/pre-commit` 的 D0 档加了
  `run "视图层自己取数的硬闸" node scripts/gates/check-passive-view-io.cjs --staged`，
  却没有同批把这一步登记进 `tests/doc-check-hook-wiring.test.ts` 的那份 `FORM_PREPASS` 名单 ——
  `D0 的成员与顺序都不许无声变化` 当场红（GA `固定结构用例` 那一格，
  `expected [ 'CHANGELOG 碎片', …(22) ] to deeply equal [ 'CHANGELOG 碎片', …(21) ]`）。
  那份名单的用意正是「往串行档里加一条就是给每一次绿提交加税，挪走一条就是让那一类红
  重新等满 C 组的墙钟」要过人的眼，所以它**硬编码**、刻意不从钩子文本里推导；加一步就得同批补一行。

  **② 判据脚本踩了已清零的 oxlint 规则：** 同一份 `scripts/gates/check-passive-view-io.cjs`
  第 240 行写成 `ts.forEachChild(node, (child) => visit(child, node))` —— 箭头简写把
  `visit`（返回 `void`）的返回值直接当表达式返回，`typescript/no-confusing-void-expression`
  命中（`已清零 oxlint 规则集` 两条都红：暂存面快检 + 全仓 41 条零命中）。
  按 #2918 清零批的既有形态 1 改写为块体（`(child) => { visit(child, node); }`），
  不是抬基线、不是加禁用。行为不变，判据的 13 条自测与全仓零规则复扫都复跑过。
