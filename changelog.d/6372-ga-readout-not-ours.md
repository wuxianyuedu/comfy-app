## Fixed

- `GA 回调结论回读` 在「看见的回调一笔都不是本跑」时提前收工，不再把 70m 预算等完（#6372）：
  PR #6372 第一跑 `cnb-boq-1k9b6p7k5` 的红格是 `stage-0 GA 回调结论回读`，逐行读数是
  `[ga-readout] 不入账：平台上另一笔回调（build cnb-2t9-1k9b6sst7 绑 sha=e3ff192c ...）
  不是本跑（sha=(未给)）的结论` → 下一行 `status 缺席 ⇒ GA 还没送回结论（已等 2m / 预算 70m）`
  → 两分钟即到点。本跑的回调**其实已经送回来了**（`cnb-2t9-1k9b6sst7`，
  `state=error` 是因为它自己 `GA_VERDICT=failure`，正是本 PR 该判的红）。
- 根因：`--sha` 传的是 `CNB_PULL_REQUEST_MERGE_SHA`，而这一格**在运行期取不到它**——
  平台把 `CNB_PULL_REQUEST_*` 注入到**集群侧**，值不进容器环境（#6218 已记过同一件事）。
  于是 `mergeSha` 是空串，`belongsToOtherRun` 的「本跑 sha 缺席 ⇒ 照旧入账」那条安全边际
  被一笔绑着别人 sha 的旧回调填满，本跑那笔被一直排除在外，直到涨到预算。
- 修法（`ci-ga-verdict-readout.mjs`）：`#6240` 的按 sha 归户多出一档 —— 归户之后
  **一笔本跑的都没有**、而看见的那几笔**全部认得出**绑的是别人的 sha ⇒ 本跑的回调再等
  也不会从它们变出来，一秒都不再轮询。退码与「没判过」**同一枚**（`2`，fail-closed 拦合），
  判据仍是 `verdictFromStatus` 那一个出处（不另立第二份判定），差别只在话术与提前收工：
  `notOursLines()` 逐笔念出 `回调 build` / `绑 sha` / `state` / 与本跑 sha 的关系，
  并把下一动作指到派发侧 `ci-ga-verdict-callback.mjs`。任何一笔认不出 sha ⇒ 不算
  「只属于别人」（证据不全不作恶，照旧等满预算）。
- 同批把归属链的执行者补全：`ownersRun` 在**没注入了 `run`** 时按检出根起 `cnb`
  （与开跑前取证同一份注入面）。此前线上形态下 `ownersRun` 恒为 `null`，归属表恒为空 ——
  第 1 行那个 `sha=(未给)` 就是这么来的：**归户判据在线上一次都没生效过**。用例仍按
  老口径走（给假执行者就不碰平台、显式给 `null` 才整条链不取）。
- 同批按 R5 的 900 行硬闸拆出 `scripts/ci/ci-ga-verdict-status.mjs`：本族
  commit-status 的**读数与归属**（纯函数、一输入一输出）单列一层，回读格只剩「轮询 +
  折退码 + 话术」。回读格原样再导出 `STATUS_PREFIX` / `readCallbackStatus` /
  `readCallbackOwners` / `readCallbackSnList` / `readOneCallbackBuild` / `snOfTargetUrl` /
  `belongsToOtherRun` / `pipelineIdOf`，既有 import 逐字不变（一份实现、多个出口）。
- **真正的根因是「本跑的预合并 sha 读不到」**（#6372 第二跑 `cnb-1t4-1k9b87hel` 现场）：
  上面那两件都修好之后，线上仍然 `绑 sha=(未标) · (归属不可判：缺 sha 读数)`。三堵墙叠着：
  ① `--sha` 传的 `CNB_PULL_REQUEST_MERGE_SHA` 在这一格**运行期取不到**（平台把
  `CNB_PULL_REQUEST_*` 注入到集群侧、值不进容器环境，#6218）；② 想从构建列表反查那笔
  回调绑的 sha ⇒ **403**，PR 档的令牌没有 `repo-cnb-history:r`（#3491）；③ 于是
  `mergeSha` 恒为空，`belongsToOtherRun` 的「本跑 sha 缺席 ⇒ 照旧入账」那条安全边际失效，
  本跑那笔被一直排除到预算到顶。
  出路在同一次请求里：`GET /pulls/{n}/commit-statuses` 的**信封顶层带 `sha`**，那正是
  本跑的预合并 sha（实测 `4b901d1e…` = `CNB_PULL_REQUEST_MERGE_SHA`），而这个请求本来就
  在打、此前只读了 `statuses` 那一半。现在轮询第一眼把它收下（`--sha` 与平台注入都缺席
  时才取，不覆盖显式给的值）并念一行「取自应答信封」；归属判据一字未改，
  `#6240` 的按 sha 归户从此在线上真的生效。线上逐字复算：信封 sha=`4b901d1e`、
  回调 `cnb-1s5-1k9b8b7k7` 绑的就是它 ⇒ `present: true, state: error` ⇒ 本跑判红。

- `GA 回调结论回读` 不再把「读不出归属」折成红（#6372 第三跑 `cnb-3n3-1k9b8ijmj`）：
  那一跑唯一的红格是 `stage-0 GA 回调结论回读`，而它同一份日志里两句话自相矛盾 ——
  上面 `[ga-readout] 归属：回调构建列表取不到 ⇒ 归户证据缺席（照旧入账，不改判决）`，
  下面 `[ga-readout] 这条读数属于：… 绑 sha=(未标) · (归属不可判：缺 sha 读数)`，
  却仍打出 `cnb/api_trigger_ga_verdict：state=error ⇒ 红` 并 exit 1。
- 根因：归属链两环（`build get-build-logs --sn <sn>` 定向查、`--event` 翻页）在 PR 档
  令牌上都 403（缺 `repo-cnb-history:r`，#3491），`ownerShaOf` 于是只有「认过、但值是
  空串」的条目；`#6240` 的安全边际把「认不出 ⇒ 照旧入账」写成了结论，一笔来路不明的
  status 就被直接折红。**「读不出来」不是「它是本跑的」**。
- 修法：`readCallbackStatus` 多一个 `unverified` 读数（本跑 sha 与归属链**都问过**、
  而那一笔的 sha 读回来是空的 ⇒ 认不出），`ci-ga-verdict-readout.mjs` 把这一档降回
  `NO_FACT`（`2`，fail-closed 拦合，与「别人的红」同一出口）并一眼收工 —— 再等一眼也
  还是同一个空表。话术走新增的 `unverifiedLines()`：念清「认不出」与前两档的区别，
  下一动作指到**补读权**（不是再等一个回调）。证据不全仍然不作恶：本跑 sha 也缺席、
  或归属链这一眼压根没问 ⇒ 保持从前的「照旧入账」，一个字不改。
- 判据：新增 5 条用例（现场回归 exit 2 且不折红、不把「我不知道」升格成结论、
  没问过不走这一档、认得出照常判红、`--json` 仍只一行）；两条既有用例的断言随判据
  一起改到新口径（「归属表读不到 ⇒ 照旧入账」正是被修掉的那一形）。
- 顺带修掉一处判据空转：`unknownOwner` 一开始写成 `!owners.has(sn)`，而调用方会先把
  每串 sn 预付成空串 ⇒ `has()` 恒真、这条判据一次都不成立。改成判**值**。
- 与 `8f64d8f94`（同一 PR 的另一笔）不重叠、不冲突：那一笔修的是**类型检查**格红
  （`verdictFromStatus` 的 JSDoc 入参形状没跟上`others`），本条修的是**运行期判据**
  （读不出归属那一档被折成了红）。合并时两处在同一份 JSDoc 上相遇，按并集取：
  形状带上 `others` **且**带上 `unverified`。
- 同批修掉这一档自己的一个抢答（`cnb-m8e-1k9ba2upc` 现场）：「认不出」起初**不看
  终态**就一眼收工 —— 而那一跑的回调 `state=pending`、GA 的结论还在路上，于是
  `exit 2` 先落地，随后 GA 把 `success` 送了回来（`cnb-aag-1k9baanci`）。等于用
  「我没读权」替 GA 抢答。现在只有那一笔**已终态**（`success` / `failure` / `error`）
  仍认不出才收工；没终态照旧继续等，预算与 #3593 / #5807 同一条口径。
