## Fixed

- **`GA 回调结论回读` 不再把「本 PR 的另一跑」的回调念成「认不出归属」**（ISSUE #6483）：
  现场（PR #6466 · `cnb-6fk-1k9g1p35t` · `stage-0` · 53s · exit 2）那一跑念的是
  「本跑那一笔**认不出归属**（读不出来 ≠ 它是本跑的）」，并把下一动作指到「补读权」与
  「派发侧送 `GA_CALLBACK_SHA`」—— 而那两条在已经认出来的现场都不成立：回调
  `cnb-unc-1k9g1utg9` 自己的日志里逐字写着 `[ga-verdict] callback sha=b40a63d8… pr=6466`
  （`repo-cnb-trigger:r`，PR 档就有），归属链 403 也挡不住这一条。

  根因在 `belongsToOtherRun` 的第一层：它把「自报 PR 号 = 本 PR」直接当成「入账」。
  可「号是本 PR」只证明**它属于这张 PR**，不证明**它是这一跑的** ——
  `pull_request` build 被 `cancel-in-progress` 换代之后，同一条 PR 上本就躺着若干跑的
  结论，上一代 run 的回调挂在一笔永远等不到 PR 事件的旧 sha 上。

  三处同批（判据一个字没松：退码仍是 `2`，fail-closed 拦合）：

  ① **归属判据**：自报 PR 号这一层只回答「号是谁的」（不是本 PR ⇒ 别人的；是本 PR ⇒
     交给 sha 那一层）。自报的 sha 不与本跑**预合并** sha 做等号（合并态合成提交，天然
     不同源），但与 `run.headSha`（本分支头，与它同源）比得出来 —— 对不上就是**另一跑**。
  ② **话术**：新增 `otherRunLines()`，「是别的跑的」这一档不再复用「认不出」那句，
     改念成因（上一代 run 的回调）与下一动作（等本跑那笔 / `pnpm ship --rerun-ci`）。
  ③ **不叠两段同义话术**：`finishHints()` 里 `otherRun` 先于 `terminalUnreachable` /
     `notVerifiable` 两支，认出来了就不再念「认不出归属」。

  **补丁（ISSUE #6485 · PR 上那跑现场）**：上面 ① 有一条前提没写下来 ——「自报 sha 与
  分支头对不上 ⇒ 另一跑」只在**本跑预合并 sha 也读到了**时才成立。`pull_request` 事件里
  `CNB_PULL_REQUEST_MERGE_SHA` 不进容器（`.cnb.yml` 那一行取到的就是空串），`run.sha`
  于是缺，只剩 `run.headSha` 在；而回调自报的 sha 是合并态合成提交、本来就与分支头不同源，
  `theirs !== head` 这一半恒成真 ⇒ **本跑自己那笔回调被稳稳判成「别人的」**，回读格念
  「是本 PR 的、但不是本跑的」并把结论锁在 `2`。现在先要求预合并 sha 在场；读不到就是
  **比不出来**（第三层的口径，不作恶）。
