## Fixed

- **`GA 回调结论回读` 的自报行改成「一行、`sha=` 在前」，回读格那条正则才认得出**
  （ISSUE #6480）。现场（PR #6480 · `cnb-24f-1k9g2imlm` · stage-0 · 2m53s）这一格退 `2`，
  而 PR 档三环归属全被读权挡回（403），唯一走得通的是回调 build **自己日志**里那句自报
  身份。

  根因在 `.cnb.yml` 那段内联 sh：
  `echo "[ga-verdict] $short\npr=$pr sha=$sha"` —— **`sh` 的 `echo` 内建不解释 `\n`**
  （只有 `echo -e` / `printf` 才解释），于是那行原样落地成
  `[ga-verdict] 5df3b2e6\npr=6480 sha=5df3b2e6…`（`\n` 是字面量，`sha=` 还排在 `pr=` 后面）。
  而回读格（`identityFromStage`）要「`sha=<40 位>` 与 `pr=` 在**同一行**、`sha=` 在前」
  —— 两个条件都不满足 ⇒ 自报身份**恒认不出**。

  `tests/ci-ga-verdict-judge.test.ts` 那份「Node 侧 ⇄ 内联 sh 逐行对拍」也看不出来：
  Node 那份抛两行、内联那份一行字面量 —— **两份一起错在同一个形状上**，对拍全绿。

  改法：两侧都改成一行、`sha=` 在前，形状就是回读格认的那一形 ——

  ```sh
  echo "[ga-verdict] callback self sha=$sha pr=$pr"
  ```

  回读正则放宽一个 `(?:self )?`，老形状（`callback sha=… (short=…) pr=… role=…`）继续认。
  退码一个字不改：认不出仍是 `2`。

  **线上读数（这一笔自己的回调 build `cnb-p8c-1k9g3j237`）：** 改完之后那格的日志里
  `[ga-verdict] callback self sha=587096b5… pr=6484` 已经是一行、正则认得出。

  ⚠️ 这一跑仍退 `2`：还有一条**独立**的缺口在路上（`describedOf()` 拿 `target_url` 取
  sn，而平台那份 status 项不带这个链接 ⇒ 自报身份那条路压根没被问，已另立 #6486）。
  本碎片只收「自报行形状」这一条，不冒充那一跑已经修好。

  用例补两层，都对着现场那一形判：`tests/ci-ga-verdict-judge.test.ts` 拿内联 sh 的
  **真实输出**喂给回读格的同一份认法（字面量 `\n` 那一形必须认不出、新形状必须认得出）；
  `tests/ci-ga-verdict-readout.test.ts` 把两种形状逐字钉住。
