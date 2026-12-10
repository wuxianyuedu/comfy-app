## Fixed

- **终态读数不许被念成「还没判完」，且收工口不挂在「归属表全空」上**（ISSUE #6477
  线上复核那一跑）：`cnb-3jn-1k9fuqqso` · stage-0「GA 回调结论回读」逐行读数里，
  同一跑同时出现两句互相打架的话 ——

  ```
  L17 [ga-readout] cnb/api_trigger_ga_verdict：state=error ⇒ 还没判完（已等 2m / 预算 70m）
  L18 [ga-readout] 结论：exit 2 —— 本跑那一笔**认不出归属**
  L20 [ga-readout] 归属链三环全被读权挡回来了（403）
  ```

  `state=error` 是**终态**，却念成「还没判完」；而上一版那两条收工口
  （`unverifiedUnreachable` / `unrecognizedTerminal`）都要求「归属表全空」—— 现场那张表
  **非空**（环 1 / 环 3 先认出了一笔），于是判据一条都没接上，预算照旧走满。

  同批四处，判据一个字没松（退码仍是 `2`，fail-closed 拦合）：

  ① **读数自带终态**：`readCallbackStatus()` 新增 `terminal`（词表 `success` /
     `failure` / `error`，与折码那一个出处同源），回读格不再拿「未终态」那行去套一个
     已经落定的读数。
  ② **收工口互补**：新增 `terminalUnreachable`（本笔终态 + `code === NO_FACT` +
     `absent` / `denied`），**不要求归属表全空** —— 表非空只说明归属链跑得通，挡住本笔
     那一份的是执行者或读权，那条链下一眼也不会答。`pending` 那档一字未改。
  ③ **收窄上一版那一档**：`unrecognizedTerminal` 补上 `owners.size === 0`，与 ② 互补而
     不重叠（表里认出了别的笔时不该按「认不出」收工）。
  ④ **取证也分开念**：`readDispatchEvidence()` 在列表取不到时再探一次 403
     （`readListDenied()`，与归属链 `isDenied()` 同一口径），念「被读权挡回来了」而不是
     「平台没答」—— 前者要换证据，后者才是查端点。`absentLines()` 末尾那句「照旧把预算
     走满」改成与行为一致的判据说明（这两句此前自相矛盾）。
- **认得出回调 build 的构建号就把那条命令念出来**（同一跑的第二处）：现场日志里
  `回调 build=cnb-0bq-1k9g0au6l` 与下一段「可走的两条：① 读它自己日志里那句
  `callback sha=… pr=…`」并排出现 —— 那两条路**都要先知道这串号**，而它早就在手上。
  现在 `absentLines()` / `ownersDeniedLines()` 把它念出来并给出可粘贴的
  `cnb build get-build-stage --sn … --pipelineId <sn>-001 -v`；`status.sn` 认不出时
  退回新增的 `callbackSnOf()`（`snOfTargetUrl` 那一份实现 + 归属表那层筛），
  认不出就**不写**那条命令（不印一个空号）。搬进 `ci-ga-verdict-probe.mjs` 是为了
  不把 `ci-ga-verdict-status.mjs` 推过 R5 的 900 行硬闸（941 → 889）。
- **认格 id 不再先撞一次 403**（同一跑的第三处）：`identityOfCallbackLog()` 读回调 build
  自己的日志（`get-build-stage`，只要 `repo-cnb-trigger:r`），而它此前**无条件先**问一次
  `get-build-status` 去认格 id —— 那一条要构建历史读权，PR 档恒 403（#3491）。
  现场（`cnb-akk-1k9g1e74u`）回调流水线就是一格 `stage-0`，于是每次都在同一个已知形状上
  白付一次被拒请求，读得到的日志绕了一圈才读到。现在先按 `stage-0` 直接读；认不出才回落
  那一问（`callbackStageId(..., { skipLookup })`）。判据一个字没改，省的是白跑一趟。
