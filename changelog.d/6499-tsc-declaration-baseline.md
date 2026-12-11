## Fixed

- **`check-tsc-diagnostic-executors.cjs` 的零增量基线漏登了 `52d2b9c5b` 新写的那一处声明**
  （ISSUE #6499）：那一笔在 `scripts/gates/check-gate-executors.cjs` 里加了
  `/** @type {string | null} 第一条写着这串命令的行（不论它是不是真的调用行） */`
  —— 而 `scripts/gates/.tsc-diagnostic-executors.json` 的
  `gate-executor-claim.baseline` 还停在 **91**，实测已是 **92**。

  于是 PR 档的 `固定结构用例` 那一格红在 `tests/tsc-diagnostic-executors.test.ts`：

  ```
  · 声明新增：scripts/gates/check-gate-executors.cjs 的声明行从 91 涨到 92
    （「判据自称在跑 / 按需召唤台账的形状」）
  ```

  按判据自己给的出口手工改基线（不是抬阈值、不是加豁免 —— 那一支只许降不许升的规矩
  一个字未动）：确认那一处声明真被 tsc 判决面收进去、且由同一个执行者
  （`scripts/gates/check-gate-executors.cjs`，钩子 D 组「判据执行者台账」那一行）覆盖
  —— 它落在 `EXECUTOR_SOURCES` / `onDemand` 那两张表所在的同一份文件、同一个读数面里。
  只把 91 改成 92，并在 `why` 那一段把区间从「80 → 91」改成「80 → 92」。
