## Fixed

- **`GA 回调结论回读` 把「回调自报身份这条路走到哪一步」念出来**（ISSUE #6476）：
  「归属链被 403 挡回来」那一档会给出两条走得通的路，其中①是「回读侧认回调自报的
  身份（它自己日志里那句 `callback sha=… pr=…`，见 `identityOfCallbackLog`）」——
  可**这条路自己这一跑走没走通，一个字都不念**。现场（PR #6466 · `cnb-qfp-1k9g0vhg2`
  · `stage-0`，2m11s 后 exit 2）那一格一边把①印成「可走的」，一边把「认不出归属」
  念成唯一结论；而同一笔回调 build 的日志里 `callback sha=d1e56e95 pr=6466`
  **是在的**（本机同一份代码读得到）。

  三种「读不回来」在旧读数上长得一模一样，下一步却完全不同：

  - 读权被 403 挡回来（与归属链三环同一枚读权）⇒ 换证据；
  - 平台对已过清理期的跑只回一份**没有 `content`** 的骨架 ⇒ 换通路；
  - 读到了日志、里面**没有**那一行 ⇒ 换通路；
  - 读不成（执行者出错 / 平台非 403 地回了个空的）⇒ 看一眼执行者。

  同批三处（**判据一个字没松**：认不出仍走 `2`，fail-closed 拦合）：

  ① `identityReadingOfCallbackLog()` 额外交出「这条路走到哪一步」——`(read)` /
  `(denied)` / `(no-content)` / `(no-line)` / `(no-input)` / `(broken)`，与
  `ABSENT_MARK` / `DENIED_MARK` 同一族（读数、不参与判决）。`cnbJson` 回 `null` 时
  按 `callbackBuildDenied` 那套口径再问一次原始回执，把 403 从「读不成」里分出来。
  ② 三档人读读数（`ownersDeniedLines` / `absentLines` / `unverifiedLines`）接上这一枚，
  逐条念成因与下一动作。`identityOfCallbackLog` 的老出口 `{pr, sha}` 逐字不变。
  ③ 按职责拆三刀（R5 的 900 行硬闸：readout 曾涨到 926 行）：折三态那几条纯判据进
  `ci-ga-verdict-verdict.mjs`、预合并 sha / 分支头 sha 的取值进 `ci-ga-verdict-ids.mjs`
  的 `readRunShas()`、「自报身份」那一段话术进 `ci-ga-verdict-identity-hints.mjs`；
  既有 import 逐字不变（原样再导出）。
