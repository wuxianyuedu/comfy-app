## Fixed

- **`GA 回调结论回读` 那一格的三处读数（ISSUE #6491 / #6494 / #6496）**：三张单改的都是
  **读数怎么说**，判据一个没动 —— 认不出仍是 `2`（fail-closed 拦合），收不收工的结论与
  改之前逐字相同。

  **#6491（`max-lines` 余量）**：`scripts/ci/ci-ga-verdict-readout.mjs` 在 #6452 → #6476 →
  #6479 → #6483 四轮追加话术后顶到 402 行（全规则档 `max-lines` 400），而 GA 侧
  `typecheck-db-format` 那一格跑的就是这条判据 ⇒ 任何 PR 都红在那上面。这个文件**不在**
  存量挂账名单里，也不该进：挂账是给旧账的，这一份是新的。改法是把**同一个收工口**的
  那几段搬到本来就住着 `finishLine` / `finishHints` 的 `ci-ga-verdict-verdict.mjs` ——
  收工口那几枚布尔折进 `stopDecision()`、收工那一刻念什么退什么折进 `finishAndExit()`，
  回读格只剩调用。文件现在 **381 行**（余量 19 行），轮询链一行未动。

  **#6494（两行读数自相矛盾）**：那一格此前把「读了哪一格 / 几行」与「自报行命中没命中」
  分成两行念，于是 `没读到 content` 与「里面没有这一行」可以同时成立 —— 而现场那一次读
  其实回得来 89 行。现在合成一枚 `shapeOf()`：没读到正文就只说「没读到 content」（不谈
  那一行在不在），读到了就把行数与「自报行 命中 / 未见」一起念；`identityFromStage()`
  另交一枚 `hit`（自报行**出现过**没有，与「认没认下」是两个问题）。`(no-content)` 那一档
  同批补一行**执行者读数**（`executorVersionOf()`：这一跳实际跑的 `cnb` 版本）——
  「线上读不到、本机读得到」的已知唯一差别就在那儿。

  **#6496（够不到的护栏）**：`terminalUnreachable` 上那枚 `!identityStillPossible` 事实上
  永远轮不到（条件链上更早的出口总会先接上，逐形枚举见单子正文那张表）⇒ 删掉，不留一枚
  读不出来也改不动的条件。同批把 `deniedEarly` / `ownersUnreachable` 两支的注释改成
  「它们才是 403 那一侧的真正出口」，并记下**为什么不在这里补一枚 `pending`**：补了会把
  `deniedEarly` 这个独立出口在 `state=pending` 时也关掉（实测 `_1k980ruo0` 那一形从「一眼
  收工」变成走满预算），那是把判据改严到错的一侧。

  **#6499（换应答按行数取多的一份，反把认得出的那一份扔掉）**：`identityReadingOfCallbackLog`
  在两次都认不出时按 `again.lines > first.lines` 选应答，而 PR 档 `get-build-status` 恒 403
  ⇒ `callbackStageId()` 回落 `stage-0` ⇒ 第二读与第一读**读的是同一格**，同一份日志比行数
  让读数在「有正文」与「没正文」之间抖；那一格恰好就是判定格（`name` 是 `GA 结论判定`、
  89 行、自报行在里头），于是唯一一条不要构建历史读权的归属证据被自己扔掉、终态
  `state=error` 折成 `2`。现在只认「认出身份」这一件事：第一次认出就留第一次，两次都
  认不出也留第一次，只有「第一次没正文、第二次有正文」才换。判据与退码一个字未改。

  **#6500（判定格还在跑的那一眼被当成「读不到」，还被缓存到底）**：`probe()` 只取
  `json.data.content`，把平台同一份应答里的 `name` 丢掉了 —— 于是「这一格叫什么」在读数上
  只剩调用方按名字查到的那件事。回调 build 一启动，判定格 `stage-0` 就挂在排行榜上
  （`duration=0`、没有正文），而回读格据此念「`stage-0` · 没读到 content」，再把这一份
  **落进缓存**（只有名字里带 `no-content` 的那一档不落，可它那时已经落了）；4m 后同一格
  写完 89 行、第 86 行就是 `callback self sha=…`，回读格却每眼都交回缓存里那份骨架 ⇒
  终态 `state=error` 折成 `2`。（PR #6499 · 回读格 `cnb-dap-1k9hei6ee` · 回调
  `cnb-u38-1k9hepfvb` 现场；本机同一份 `cnb` 版本 `--stageId stage-0` 一次就读得出那 89 行
  —— 差别只在**读的那一眼早不早**。）三处同批改：`identityFromStage()` 多交两枚原始读数
  （`stageName` / `isVerdictStage`，来自应答的 `data.name`）；骨架而平台答的格名是
  `GA 结论判定` 时**不再问一遍流水线结构**（PR 档那一问恒 403、只会读回同一格）；
  `shapeOf()` 把格名摆在 `stage-0（GA 结论判定）` 里念，`identityMarkLines` 的
  `(no-content)` 那一档据此把「已过清理期」与「还没跑到」分开 —— 两者下一步是反的
  （换通路 vs 再等一眼）。判据与退码一个字未改：认不出仍是 `2`。

  同批（#6497 那一张归档单里点名的其余几张）：各修都没动判据，#6483 / #6486 / #6490 /
  #6476 / #6479 / #6482 / #6492 的落点已在 master 上。

  **#6510（回调落终态之后就不再读那一格）**：上面 #6500 的「骨架不落缓存」只覆盖
  **未终态**那一半 —— 回调**一上来就是终态**的现场，收工判定（`terminalUnreachable` /
  `ownersUnreachable`）当场成立，循环退出，于是**再也没有第二眼**。PR #6499 三跑全是这
  一形：收工那一读 `stage-0` 只有骨架，9.8s 后同一格 89 行、第 86 行就是
  `[ga-verdict] callback self sha=… pr=6499`。修法是收工之前补一条读数
  `terminalLookPending()`（落在 `ci-ga-verdict-verdict.mjs`，与收工判定同居一份）：
  **回调已落终态 + 那一格读到的是骨架 + 这一跑还没为它重读过** ⇒ 先读一次那一格，再走
  **同一条**收工判定。只读一次（`finalLookDone`），只认骨架（认得出 / 读权被挡都不重读，
  再读一次变不出正文），认不出仍是 `2`（fail-closed 拦合）、落终态也不把预算走满。
  同批：`identityReadingOfCallbackLog` 的第二读只在「这一格有正文、但里面不像自报行」时
  才做（骨架一律不问，起因与 #6500 同一条），`probe` 的原始读数里 `ok` 一枚直接喂上面那条
  判定（不按 `mark` 反推 —— 认不出时 `(no-content)` 之外还有 `(denied)` / `(broken)`）。

- **`--gh-logs pr:<号>` 的第二跳整条不存在（ISSUE #6499 现场顺手读出来的）**：那一条兜底
  走的是 `cnb build list-builds` —— `cnb build --help` 的 12 条里没有这条命令（现名
  `get-build-logs`），于是恒回「未知命令」；而它按 `Array.isArray(data)` 读应答，可
  `get-build-logs` 实测的形状是 `{data:{data:[…]}}`。两处都不会自己出声：读数只念「认领
  改按那条 build 的 sha」那一句，而实际上一次都没取到过。于是 `get-pull` 的 `head.sha`
  读出源分支头（同树不同 sha）时，认领再也退不到预合并 sha，`--gh-logs pr:` 恒念「没有
  目标 sha 那一笔」。改法：命令名换成 `get-build-logs`，信封交给既有的 `asArray()`
  （`ship-build.mjs`，ISSUE #2335 踩过同一个坑），用例里那四份假执行者也一并改名 ——
  它们此前按同一个错名字造应答，所以单测一路绿。
