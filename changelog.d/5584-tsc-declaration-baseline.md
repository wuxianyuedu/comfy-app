## Fixed

- **补登 #5550 漏掉的第五处登记面：tsc 声明基线 80 → 91**（#5584）。那笔给
  `scripts/gates/check-gate-executors.cjs` 加了「按需召唤」那一格（`auditNotGates`
  多收一个 `onDemand` 形参 + 第三张表的判定 + 第二道事实来源），声明行随之从 80 涨到 91，
  而 `scripts/gates/.tsc-diagnostic-executors.json` 的 `gate-executor-claim.baseline`
  停在 80 ⇒ `check-tsc-diagnostic-executors.cjs` 判「声明新增」，**重档静态判据**在
  `master` 上红（PR 档不跑重档，所以合并后才露面）。

  这条判据只许降不许升、不给 `--update`：上涨必须有人逐条回答「谁执行、谁敲」。
  本轮回答：执行者是 `.githooks/pre-commit` 的「判据执行者台账」一步；声明确会被
  tsc 判决面收进去（主 `tsconfig.json` 的 `allowJs` + `checkJs` 沿 `include` 收 `.cjs`），
  口径同 §13.5.14.1。不新造判据 —— 缺的只是这一处登记没跟上。
