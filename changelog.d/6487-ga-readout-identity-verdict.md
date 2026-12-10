## Fixed

- **`GA 回调结论回读` 把「已经读到的身份」念成「没认出来」，还配了一句指向错方向的成因**（ISSUE #6487 · PR #6487 现场）：`cnb-65t-1k9gc0eg4` 那一跑（stage-0，6m46s，exit 2）逐字打出两行互相打架的读数 ——

  ```
  [ga-readout] 自报身份：build cnb-1oi-1k9gcc6pt ⇒ 没认出来（那几格日志里没有 `callback sha=… pr=…` 这一行） · 第二格（stage-lookup）· 没读到 content
  [ga-readout] … 它读到了 sha 却没有 `pr=`，于是归属判据只剩「sha 等不等」这一端…
  ```

  第二句是 `ownersDeniedLines()` 里**写死的一种成因**（「读到了 sha 却没有 `pr=`」）。而同一份日志正文里，回调 build 自己的 `stage-0` 第 86 行逐字写着 `[ga-verdict] callback self sha=dfe7c1d4… pr=6487` —— 两枚都在，缺 `pr=` 这件事从来没发生过。用同一份应答在本地跑 `identityReadingOfCallbackLog` 得到 `{pr: "6487", sha: "dfe7c1d4…"}`、`mark=(read)`，与线上那句「没认出来」直接矛盾。

  两处同批（判据与退码一个字没动，认不出仍是 `2` = fail-closed 拦合）：

  ① **成因不再写死**：`identityNotRecognizedLines()` 按 `identityMarkLines` 的同一枚词表分档 —— 「没有那一行」只说没有那一行（逐条成因由 `identityMarkLines` 补在下面），「其实认出来了却仍没入账」则改指「等本跑那笔回调送到 / `pnpm ship --rerun-ci`」，不再指补读权、也不再指再读日志。
  ② **只读到半截时的读数分开念**：旧字面量只在两枚都空时才说「没有这一行」，只读到一枚时打出来的是 `sha=(未标)` / `pr=(未标)` 这种半截读数，读者会以为读到了那一行、只是少了半枚值。现在「没有那一行」与「只读到半截」分成两句。

  顺带把收工那一段的 `waitedMs` 收成一处（三条出口逐字同形地算了三次，§12.12）：`ci-ga-verdict-readout.mjs` 403 → 398 行（全规则档 `max-lines` 400）。
