## Fixed

- **`GA 回调结论回读` 认得出本跑自报的身份了：自报行改成一行**
  （ISSUE #6480）。现场（PR #6480 · `cnb-24f-1k9g2imlm` · stage-0 · 2m53s）这一格退 `2`
  —— PR 档三环归属全被读权挡回（403），唯一走得通的是回调 build **自己日志**里那句自报
  身份，而它读出来是：

  ```
  [ga-verdict] 5df3b2e6\npr=6480 sha=5df3b2e6…
  ```

  `\n` 是**字面量**。根因在 `.cnb.yml` 那段内联 sh：
  `echo "[ga-verdict] $short\npr=$pr sha=$sha"` —— `sh` 的 `echo` 内建**不解释** `\n`
  （只有 `echo -e` / `printf` 才解释），所以那一行原样落地，且 `sha=` 排在 `pr=` **后面**。
  回读格的正则（`scripts/ci/ci-ga-verdict-owner.mjs` 的 `identityFromStage`）要
  「`sha=<40 位>` 与 `pr=` 在**同一行**、`sha=` 在前」，两个条件都不满足 ⇒ 自报身份
  **恒认不出**。而 `tests/ci-ga-verdict-judge.test.ts` 那份「Node 侧 ↔ 内联 sh 逐行对拍」
  也看不出来：Node 那份抛的是**两行**（`[ga-verdict] <short>` / `pr=… sha=…`），
  内联那份是一行字面量 —— **两份一起错在同一个形状上**，对拍全绿。

  改法：自报行两侧都改成**一行、`sha=` 在前**，形状就是回读格认的那一形 ——

  ```sh
  echo "[ga-verdict] callback self sha=$sha pr=$pr"
  ```

  回读正则放宽一个 `(?:self )?`，老形状（`callback sha=… (short=…) pr=… role=…`）继续认；
  只有 `call` 而已（`callback self`）的新形状也认。退码一个字不改：认不出仍是 `2`。

  用例补两层，都对着「现场那一形」判：`tests/ci-ga-verdict-judge.test.ts` 拿内联 sh 的
  **真实输出**喂给回读格的同一份认法（字面量 `\n` 那一形必须认不出、新形状必须认得出）；
  `tests/ci-ga-verdict-readout.test.ts` 把两种形状逐字钉住。
