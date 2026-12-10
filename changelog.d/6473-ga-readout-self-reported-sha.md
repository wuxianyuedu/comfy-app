## Fixed

- **`GA 回调结论回读` 不再把「回调自报的 sha 与本跑不同源」读成「这笔是别人的」**
  （ISSUE #6473）：现场（PR #6466 · build `cnb-l16-1k9g074ha`）这一格在 2m17s 就以
  `exit 2` 收工，念的是「本跑那一笔**认不出归属**」，而 `commit-statuses` 上
  **只有这一条**本族 status —— 它就是本跑自己的回调。

  成因在归属判据的第二层：三环读权全 403（PR 档令牌没有 `repo-cnb-history:r`）时，
  归属只能退回**回调自报**的身份（ISSUE #6452 那条路，走 `get-build-stage` 的
  `repo-cnb-trigger:r`）。而那一跑自报身份只读到了 `sha=`、没读到 `pr=`，
  `belongsToOtherRun()` 于是落到「sha 等不等」这一端 —— 自报的 sha 是**合并态合成
  提交**，与本跑预合并 sha 天然不同源（ISSUE #6442 的整段缘起），等号必然不等，
  本跑那一笔被挤进 `others`。同一进程下一行 `attributionLines()` 念的又是
  「绑 sha=(未标)」，两处对同一笔给出互相矛盾的读数。

  同批三处，判据一个字没松（退码仍是 `2`，fail-closed 拦合）：

  ① **归属判据**：`ownerOf()` 的读数带上 `selfReported`，`belongsToOtherRun()` 的第二层
     只对**归属链读回来的**同源 sha 做等号；回调自报的那一枚只在「自报了本跑的 PR 号」
     时用来认亲，读不出 PR 号时**不作恶**（退回「证据缺席 ⇒ 照旧入账」）。
  ② **人读读数**：`attributionLines()` 不再拿自报 sha 做等号，读不出自报 PR 号时明写
     「缺 sha 读数」，别把「这枚 sha 不同源」冒充成「它不是本跑」。
  ③ **话术**：`ownersDeniedLines()` 说清那条走得通的路（自报身份）**这一跑也没认出
     这一笔**，别把下一动作指回一条已经试过的路。

  顺带按 R5 的 900 行硬闸拆出两份模块：`ci-ga-verdict-attribution.mjs`（身份读数那一行）
  与 `ci-ga-verdict-owners.mjs`（归属链三环，唯一发请求的那一段）。
