## Fixed

- **`GA 回调结论回读` 那档「认不出归属」的下一动作不再指向两条走不通的路**（ISSUE #6538）：
  `scripts/ci/ci-ga-verdict-hints.mjs` 的 `unverifiedLines()`（「归属链问过没答 / 没问过」
  那一档）还留着 #6437 之前的口径 —— 把「**补读权** `repo-cnb-history:r`」与「派发侧把
  预合并 sha 送进 `env`（`GA_CALLBACK_SHA`）」印成下一动作。而两件事都已经不成立：

  ① 那枚读权在 PR 事件上**没有开关可改**（#3446），印成下一动作 = 把人指向一条走不通的路。
  同文件 `ownersDeniedLines()`（403 那一档）在 #6452 / #6476 那一轮早就改掉了这半句，
  `unverifiedLines()` 漏了 ⇒ 同一格日志里两处对「下一动作」各说各话。

  ② `GA_CALLBACK_SHA` **早就在送**（`ci-ga-verdict-callback.mjs` 的 `SHA_ENV_KEY`），
  回读侧按它定向枚举也早在跑（`ci-ga-verdict-owners.mjs` 环 3，`.cnb.yml` 递 `--sha`）。
  更关键的是那枚 sha **换不来读权**：环 3 与环 1（`--sn` 定向查）、环 2（`--event` 翻页）
  **共用** `get-build-logs`、共用同一个 403。它解决的是「问什么」，不解决「问得出去」。

  话术改三处：三环（旧话术只数「两环」，而 #6437 之后是三环）逐条点名并明说共用同一枚
  读权；把上面两条**明写成「都不是下一动作」**；指出唯一还走得通的那条 —— 回调 build
  自己的日志（`get-build-stage`，走 `repo-cnb-trigger:r`），读数交回 `identityMarkLines()`。

- **判据与退码一个字不改**：这一档仍是 `2`（fail-closed 拦合）。本条只改「这一档该往哪走」
  这句话，与 #6452 那批同形。回归见 `tests/ci-ga-verdict-readout.test.ts` 新增的那条
  （三环都念到 / 两条过期路线被明说成不是下一动作 / 唯一出路仍是 `get-build-stage`）。

- 顺带清掉 `unverifiedLines()` 上**三份重复的 JSDoc**（同一段被贴了三遍），并把「要补的是
  读权」这句改掉 —— 它正是本条修的那半句。
