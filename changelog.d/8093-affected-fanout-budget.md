## Added

- **受影响面「扇出」变成可读账 + 有门槛**（规范 §11.32）：「受影响用例」的唯一判据是传递反向
  import 闭包，对高扇出公共件没有成本模型 —— 改 `src/lib/is-record.ts` 一行要拉 1059 份
  （全量 1984 的 53.4%），改 `clamp.ts` 920 份，而开发者只知道「这次要跑七百份」不知道为什么，
  也没有任何地方能盘「文件扇出」。新增 `scripts/affected-tests/affected-fanout.mjs`：
  - `pnpm test:affected` 每次先打一行扇出摘要（受影响 N 份 / 全量 M 份、`mode=subset|all`、
    最大一刀是谁）；`--report` 打全景：按文件归因、全库扇出热点 Top、`mode=all/wide` 触发记录、
    本地止损出口。数走同一条判决链（`resolveAffectedTests`），不另写第二份筛法。
  - 两条线随全量用例数**现算**：热点线 = 全量 ≥ 33%、近全量线 = 全量 ≥ 50%；`mode=all`
    那几跑记进本机 `.tmp/affected-tests/fanout-ledger.jsonl`（不入库，同钩子耗时账）。
  - 新增热点登记表 `scripts/affected-tests/.affected-fanout-hotspots.json`（现算 13 条）与
    守卫用例 `tests/affected-fanout-budget.test.ts`（进固定清单）：现算上了热点线却没登记 ⇒ 红，
    登记了却已降到线下 ⇒ 也红。热点现算 1.2s（闭包下界预筛 + 同一条判决链的精确数）。
  - 治理方向与读数落规范 §11.31 分篇的 §11.32、指南 `TESTING.md`、19 章 §19.3 那一行；
    `affected-tests.mjs` 里「5 个文件拉出 304 份」的旧读数改成现测口径。
