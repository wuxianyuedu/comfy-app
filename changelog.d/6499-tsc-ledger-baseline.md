## Fixed

- **PR #6499 的 `固定结构用例` 红在类型层台账的基线（91 → 92）**：那一笔给
  `scripts/gates/check-gate-executors.cjs` 的入口执行者判据加了「分得清注释里写着的命令
  与真执行者」那一档，新写的 `@type {string | null}` 是一处**新的声明站点**，而
  `scripts/gates/.tsc-diagnostic-executors.json` 的
  `gate-executor-claim.baseline["scripts/gates/check-gate-executors.cjs"]` 仍停在 `91`
  —— 「声明行零增量」那条判据当场退 1（实测：干净检出上
  `node scripts/gates/check-tsc-diagnostic-executors.cjs` 一条不多不少就是这一条）。

  这一步**不给 `--update`**（那一支只许降不许升），所以按判据自己给的出口手工改基线；
  同批把那条 `why` 从「这 11 行（80 → 91）」改成两批合并的读数（80 → 92，前 11 行是
  Issue #5583 的 `notGates` 双向核对那一段，第 12 行是 Issue #6499 这一处 `@type`），
  免得下一个人对着一个只描述了一半的说明去核。

  新增的这一处声明已逐条核过：它由 `check-gate-executors.cjs` 自己的读者收进 tsc 判决面
  （`mineLines` 那一段就是它标注的那条 `const`），执行者是「判据执行者台账」那一格
  （`.githooks/pre-commit` 的 D 组；平台侧由复合档「重档静态判据」读同一份钩子注册表跑，
  §13.5.12）。判据一条没松：零增量仍然是零增量。
