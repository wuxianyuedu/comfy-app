## Fixed

- **GA 回调自报身份那行落成一行、`sha=` 在前，回读格才认得出本跑那一笔**（ISSUE #6480）：
  `.cnb.yml` 的内联 sh 是 `echo "[ga-verdict] $short\npr=$pr sha=$sha"`，而 **`sh` 的
  `echo` 内建不解释 `\n`** —— 线上真正落地的是一行**字面量**
  （`[ga-verdict] 5df3b2e6\npr=6480 sha=5df3b2e6…`），`sha=` 还排在 `pr=` 后面。
  回读格那条正则要「`sha=<40位>` 与 `pr=` 在**同一行**、`sha=` 在前」，两个条件都不满足
  ⇒ PR 档（三环归属全 403，唯一走得通的只有自报身份）下这一格**恒退 2**，PR 永远绿不了。

  改法：两侧都改成一行、形状逐字相同 ——

  ```sh
  echo "[ga-verdict] callback self sha=$sha pr=$pr"
  ```

  `scripts/ci/ci-ga-verdict-judge.mjs`（Node 侧对拍的那一份）同批改成同一行；
  回读的认法放宽一个 `(?:self )?`，老形状继续认（认不出仍是 `2`，退码一个字不改）。

  **用例以前看不出来**：`tests/ci-ga-verdict-judge.test.ts` 只比「Node 那份的行 ===
  内联那份的行」，而两份在那个形状上**一起错**（Node 抛两行、内联落一行字面量），
  谁都没撞见回读格。现在补的是**跨模块**判据：拿内联 sh 的**真实输出**喂给
  `identityFromStage()` —— 新形状必须认得出，旧的字面量 `\n` 那一形必须认不出。
