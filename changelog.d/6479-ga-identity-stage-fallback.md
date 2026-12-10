## Fixed

- **`GA 回调结论回读` 不再因为「`stage-0` 的应答没有 `content`」就把自报身份判死**
  （ISSUE #6479 · PR #6480 现场 `cnb-7j4-1k9g3p6ee`）：那一跑这一格退 `2`，读数落在
  「自报身份没认出来 · 第 二格（stage-lookup）· 没读到 content」—— 也就是**两格都没读到**，
  而本机用同一个仓库、同一个 sn 读同一笔回调 build 是 85 行、认得出 `pr=6480`。

  根因在 `identityReadingOfCallbackLog()` 的「先试 `stage-0`」：它用**「`content` 是数组」**
  当「格 id 蒙对了」的判据。现场 `stage-0` 回来的应答**有 `data`、没有 `content`**
  （平台对那一笔给的是骨架），于是判据立刻判「这一格读错了」，去问一次流水线结构 ——
  而那一枚要构建历史读权、PR 档恒 403（#3491）⇒ 两格都没读到，`IDENTITY_NO_CONTENT`
  成了唯一结论。

  改法：判据换成「**认出了自报身份**才叫蒙对」—— 第一格认不出就再问一次格 id；
  第二次读到东西才换掉第一次的应答（两格都空时保留第一次那份，`mark` 不会从
  `no-content` 漂成 `broken`）。认日志那段抽成 `selfReportedOf()` / `stripOf()`，
  两个调用点走同一份认法。

  退码一个字不改：认不出仍是 `2`（fail-closed 拦合）。
