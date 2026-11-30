## Fixed

- **补登 `tests/doc-check-hook-wiring.test.ts` 的 D0 名单**（#5487 的 CI 红）：
  PR #5487 往 `.githooks/pre-commit` 的 D0 档加了 `视图层自己取数的硬闸`
  （`check-passive-view-io.cjs --staged`），却没有同批把这一步登记进用例的那份
  `FORM_PREPASS` 名单 —— `D0 的成员与顺序都不许无声变化` 当场红（GA `固定结构用例` 那一格，
  `expected [ 'CHANGELOG 碎片', …(22) ] to deeply equal [ 'CHANGELOG 碎片', …(21) ]`）。
  那份名单的用意正是「往串行档里加一条就是给每一次绿提交加税，挪走一条就是让那一类红
  重新等满 C 组的墙钟」要过人的眼，所以它**硬编码**、不从钩子文本里推导；加一步就得同批补一行。
  本笔只补这一行（连同那段为什么落在 D0 的注释），一格判据都没改。
