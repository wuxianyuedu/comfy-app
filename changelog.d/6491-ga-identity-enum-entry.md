## Fixed

- **`GA 回调结论回读` 在 status 项不带 `target_url` 时也会去问回调自报身份**
  （ISSUE #6491 · 现场 PR #6484 · build `cnb-mki-1k9gbii4v`）：那一跑念的是

  ```
  [ga-readout] 自报身份：build cnb-f44-1k9gboqor ⇒ 没认出来（那几格只回了骨架、没读到日志正文）
  [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**
  ```

  而按同一个 sn 手工读那一格，自报行就在、形状也对：`[ga-verdict] callback self
  sha=91e76812… pr=6484`。#6486 的兜底（「枚举出来的那一笔」）接在了
  `readCallbackStatus` 的 `onlyOneEnum` 上，而**喂给归属链的那张表**（`ownerShaOf` /
  `unknownSns`）只收「从 `target_url` 认出来的」那些 sn —— 枚举出来的那一笔永远不进表，
  于是永远没人去问它的自报身份。

  改法：归属链跑完之后，若「链接一笔都没认出来」且枚举恰好命中一笔，把那一笔补进那张表。
  只补唯一那一笔（多笔时「这条 status 是哪一笔」本来就无解，与 `onlyOneEnum` 同一条前提）。

- **身份读数与回读格共用同一份缓存**：`identityOf()` 原先每次直连
  `identityReadingOf()` 之外的那条路，`readCallbackStatus` 逐条候选都要问一次身份，
  同一格会被读两遍、日志里多念一行。现在两条走同一份 `selfReported` 缓存。

判据一个字不改：认不出仍是 `2`（fail-closed 拦合），变的只是「本来问得到的证据这一跑真的去问了」。
