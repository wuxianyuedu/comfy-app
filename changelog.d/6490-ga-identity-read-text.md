## Fixed

- **`GA 回调结论回读` 不再把「自报行明明在正文里」念成「日志里没有那一行」**
  （ISSUE #6490）：现场（PR #6484 · `cnb-9j5-1k9ga3dpm` · stage-0 · 203s）那一格念的是
  「那几格日志里没有 `callback sha=… pr=…` 这一行」，而同一笔回调 build 的 `stage-0`
  正文里自报行**是执行出来的、形状完全正确**（`[ga-verdict] callback self sha=55ec54f2… pr=6484`）。

  根因不是正则，是**读数缺一格**：`identityReadingOfCallbackLog()` 认不出时只交
  `mark`（走到哪一步），不交**它读到了什么**。于是「那儿真没有那一行」（该换通路，
  派发侧送 `GA_CALLBACK_SHA`）与「有、只是判据没认下」（该查 `selfReportedOf` 那一行
  正则）共用同一句话术 —— 两种下一步被压成一句，现场被指向一个没有病因的方向。

  改法：`identityFromStage()` / `identityReadingOfCallbackLog()` / 回读格的
  `identityReadingOf()` 一并交回**那一格已剥色的日志正文**（新格 `text`，只供话术）。
  `identityMarkLines()` 的 `(no-line)` 那一档先按正文念：认得出自报行就明说「有、只是
  判据没认下」并照录首行，认不出才继续念「真没有」。正文为空串（那一格没读到正文）
  照旧按原来那一句念 —— 不拿「没读到」推「确认没有」。

  退码一个字不改：认不出仍是 `2`（fail-closed 拦合）。
