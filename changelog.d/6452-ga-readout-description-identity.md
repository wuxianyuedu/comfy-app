## Fixed

- **`GA 回调结论回读` 不再拿「没读权」替 GA 抢答**（ISSUE #6452）：PR 档令牌没有
  `repo-cnb-history:r`（#3491，且这一枚在 PR 事件上没有开关可改，#3446）时，归属链三环
  （`--sn` 定向查 / `--event` 翻页 / `--sha` 定向枚举）全部 403、归属表恒为空，
  `unverifiedStatus()` 把它折成「认不出归属」并走**提前收工**那一支 —— 现场最短 **2.1s**
  就退 2，70m 预算根本没机会用上，话术还把下一动作指到一条走不通的路。三处同批：

  ① **回读侧认「回调自报的身份」**：三环走 `get-build-logs`（要 `repo-cnb-history:r`），
  但**回调 build 自己的日志**走的是 `repo-cnb-trigger:r` —— 那正是派发那一跳用的那枚，
  PR 档上一定在。`.cnb.yml` 的 `GA 结论判定` 已经在日志里念了 `callback sha=… pr=…`，
  新增的 `identityOfCallbackLog()` 按 status 项的 sn 读回那一格、把两枚认出来，归属链
  认不出时用它补位。别人的回调自报了别的号 ⇒ 照样不入账。
  ② **「问不出来」与「还没等到」分开**：新增 `denied` 读数（`callbackBuildDenied()`
  直接读执行者 stderr 认 403 —— 403 那一形 stdout 为空、`cnbJson` 回 `null`），这一档
  **不许提前收工**，照旧把预算走满。
  ③ **话术先改**：`ownersDeniedLines()` 替掉原先把「补读权」印成下一动作的那一段，
  改成「等回调自报身份」/「补 `env`（`GA_CALLBACK_SHA`）」两条走得通的路。

  三态判据一个字没改：红仍是 `1`、没结论仍是 `2`（fail-closed 拦合）。顺带收掉两处
  `--json` 契约泄漏（未终态等待行、归属链散文原先不过 `json` 闸），机器档从此恒为一行。

  排查记录：平台**不接受**写 `commit-status.description`（写进去回读到的仍是回调 build
  自己的终态摘要 `success [4.7s]`），所以身份只能从日志那一侧念 —— 别再试第二次。
