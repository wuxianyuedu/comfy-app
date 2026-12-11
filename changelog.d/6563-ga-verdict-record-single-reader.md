## Fixed

- **GA 回读：环 1 与「构建记录认身份」收成同一个读法，「认不出」只剩一种口径**
  （ISSUE #6563，承 #6550）。

  ## 症状

  同一笔回调 build 上，日志里会同时出现两句互相打架的读数：环 1 念「问过平台没答」
  （`sha="" && pr=""` ⇒ 记 `callbackBuildDenied` 再落 `asked`），而紧跟着那条「从记录
  认身份」却在同一份应答里读出了 `sha`。读者分不出哪一行才是这笔 build 的真读数。

  ## 当场读数

  `scripts/ci/ci-ga-verdict-probe.mjs` 的 `readOneCallbackBuild()` 与
  `scripts/ci/ci-ga-verdict-identity-record.mjs` 的 `identityFromBuildRecord()` 发的是
  **逐字同一条** `build get-build-logs --sn … -v`，差别只在「读不到时怎么落」：前者
  退回翻页并记「问过没答」，后者遇 `sha === ""` 直接返回空 —— 同一份应答，两个结论。

  ## 根因

  #6550 加的是一条**读通路**，却没把它收进归属链的环 1：两处各自挑记录、各自决定
  缺字段时怎么落。

  ## 期望（已按此实现）

  收成一处：`readCallbackBuildRecord()`（问一次 + 认成一条记录）与
  `pickCallbackRecord()`（应答怎么认成记录）只有一份实现，环 1 与「从记录认身份」
  都建在它上面 —— 「有没有这条记录」是此刻唯一的判据，两个出口不再对同一份应答给出
  两种「认不出」。环 1 那一处 `--event` 字面量同时换成 `CALLBACK_EVENT` 常量。

  **退码一个字不改**：认不出仍是 `2`（fail-closed 拦合）。这是把读数口径收成一份，
  不是放宽判据。
