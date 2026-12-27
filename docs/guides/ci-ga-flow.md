# 流程 · CNB ⇄ GA 判决链（PR 门禁与日志搬运）

> **这张图解决什么问题**：回答「这个 PR 为什么红 / 红在哪一格 / 日志在哪 / 我该看哪一行」。
>
> **细则不在本文**：唯一出处是规范 [§13.5.33](../standards/13-提交与-code-review.md)（那一族十几小节逐笔记着事故与结论）。
> 本文只做地图 —— 每个节点都标「谁执行 / 写在哪个文件」，改流程时先照图确认边界，再进规范读那一节的现场。
>
> **一句话现状**：PR 门禁的**判据本体全在 GA**（GitHub 托管 runner），CNB 只剩三件事 ——
> 把改动派发过去、把结论读回来、把红的日志搬回来。

---

## 1. 三个执行面

| 面                                        | 跑在哪                             | 干什么                                          | 不干什么                                                                                      |
| ----------------------------------------- | ---------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **CNB 平台池**（云托管 Linux 容器，1 核） | `.cnb.yml`                         | 判决**回读与折叠**、镜像推送、GA 派发、失败立案 | 不跑任何门禁判据（判据全在 GA）；2026-12-27 核时耗尽后镜像同步与判决回调临时由自托管 win 承接 |
| **GA 托管 runner**（镜像仓的 workflow）   | `.github/workflows/pr-gate.yml` 等 | 门禁本体（四格判据）+ 判红日志 relay + 结论回调 | 不写 CNB 判决：只把结论「送」回来，折成什么退码是 CNB 的事                                    |
| **本地（你的检出）**                      | `scripts/ship/**`                  | 读平台读数、取日志、重派、合并                  | 不判红也不判绿：只有「读到什么」与「没读到」                                                  |

> 自托管 Windows 节点在临时档驻留期间承接 PR 路径上的质量门禁、镜像同步与判决回调（2026-12-27 起，§13.5.40）；
> GA 派发触发口仍留在平台池。`.cnb.yml` 顶注里那段自托管形态（无 Docker、PowerShell 5.1、`runner.cpus` 无效）在临时档驻留期间重新现役。

---

## 2. 总图：一次 PR 判决的完整回路

```mermaid
flowchart TD
  DEV["推送 PR 源分支"] --> EV["CNB 事件 pull_request"]

  EV --> P1
  EV --> P2

  subgraph CNB["CNB 自托管 win（临时档 · §13.5.40）· 两条流水线（并行，各一把锁）"]
    P1["① 质量门禁<br/>stages: GA 回调结论回读<br/>endStages: PR 失败立案"]
    P2["② GitHub 镜像同步（自托管临时）<br/>stages: GitHub 镜像同步<br/>ci-github-mirror-push.mjs"]
  end

  P2 -->|"推 refs + repository_dispatch<br/>payload: pr_number / head_sha / pr_title / base_sha"| GA
  P2 -.->|"推送 / LFS / 派发任一失败"| EARLY["回读格「开跑前取证」<br/>一秒不轮询 · exit 2"]

  subgraph GAW["GA 镜像仓 · pr-gate.yml（一组判据 + 一个收尾 job）"]
    GA["四格判据（并行）<br/>static-gates · typecheck-db-format<br/>test-gates · heavy-gates"]
    CB["ga-verdict-callback<br/>needs 四格 · if: always() · 5m"]
    GA --> CB
    RELAY["判红 relay<br/>ci-ga-logs-relay.mjs"]
    GA -->|"判红时"| RELAY
  end

  CB -->|"POST /-/build/start<br/>event=api_trigger_ga_verdict<br/>env: GA_ROLE / GA_VERDICT<br/>GA_CALLBACK_SHA / GA_PR_NUMBER"| VC
  RELAY -->|"gzip+base64 附件 + 评论 marker<br/>+ PR 描述镜像"| CNBASSET["CNB 附件与 PR 正文"]

  subgraph VCP["CNB 流水线 ③ · api_trigger_ga_verdict"]
    VC["GA 判决回调（骨架·休眠）<br/>git.enable: false · 判定逻辑内联"]
    VC --> TERM["终态写进<br/>commit-statuses<br/>context cnb/api_trigger_ga_verdict/*"]
  end

  TERM --> P1
  P1 -->|"exit 0 · GA 绿且同源"| GREEN["放行合并"]
  P1 -->|"exit 1 · GA 判红"| RED["拦合（真红）"]
  P1 -->|"exit 2 · 没判过"| NOFACT["拦合（fail-closed）<br/>不是判红，是「没有结论」"]

  CNBASSET --> LOCAL["本地取日志<br/>pnpm ship --gh-logs pr:N"]
```

**图里那三条 CNB 流水线的角色不同，别混**：

- ① `质量门禁` 是**合并闸**：它只有一格（读 GA 结论），外加一个「红也要跑」的立案格；
- ② `GitHub 镜像同步（自托管临时）` 是**派发器**：它红了不等于判据红，而是「GA 那一跑根本没起来」；
- ③ `api_trigger_ga_verdict` 是**判决载体**：它自己不算任何东西，只把 GA 送来的 `verdict` 折成三态退码，其终态才是回读格要读的那一行。

---

## 3. 逐跳表（谁做 / 写在哪个文件 / 判据）

| #   | 跳                                        | 执行者                                                       | 判据 / 读数                                                                                                                                                                                                                                                                                                             |
| --- | ----------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | PR 事件起两条 CNB 流水线                  | `.cnb.yml`                                                   | 两条各带自己的锁（`pr-$CNB_PULL_REQUEST_IID` / `mirror-pr-$CNB_PULL_REQUEST_IID`），**不共用**（共用会让一条掐掉另一条）                                                                                                                                                                                                |
| 2   | 镜像同步：推 LFS 对象 → 推 refs → 派发 GA | `scripts/ci/ci-github-mirror-push.mjs`                       | 15m 外框；推送预算与 LFS 各自独立；**令牌缺席/被拒 ⇒ 折红**（推不出去 = 这一跑没判过 = 不许合）；**LFS 对象先于 refs 推** —— GitHub 的 pre-receive 会拒掉「引用到的 LFS 对象远端还不存在」的推送（GH008），顺序倒过来新加 LFS 资产的 PR 必死锁                                                                          |
| 3   | GA 四格判据                               | `.github/workflows/pr-gate.yml`                              | `static-gates`（静态结构判据：分支守卫 / 提交声明 / 文件结构 / 跨平台动作 / 函数长度 / 循环依赖 / 主题色 / UI 与逻辑分离 / `@ts-nocheck` 台账等十余项）/ `typecheck-db-format`（类型 / oxfmt / ESLint 零警告 / lib Node-only）/ `test-gates`（固定结构用例 + 受影响用例）/ `heavy-gates`（重档静态判据 + Tauri 壳门禁） |
| 4   | 收尾回调                                  | 同文件 `ga-verdict-callback`                                 | `needs` 四格 + `if: always()`：**总要在**，否则判红时反而没有结论                                                                                                                                                                                                                                                       |
| 5   | 送结论回 CNB                              | `scripts/ci/ci-ga-verdict-callback.mjs`                      | `event=api_trigger_ga_verdict`、`sha=<预合并 sha>`、`env.GA_VERDICT`、`env.GA_CALLBACK_SHA`、`env.GA_PR_NUMBER`、`env.GA_ROLE`                                                                                                                                                                                          |
| 6   | 折三态                                    | `.cnb.yml` 的 `GA 结论判定`（内联 sh）                       | 归属读数五档（`no-sha` / `unbound` / `merge-env-absent` / `bound` / `other-sha`）+ `GA_VERDICT` 绿词⇒0、红词或缺席⇒1、不同源或角色不对⇒2                                                                                                                                                                                |
| 7   | 终态进 `commit-statuses`                  | 平台                                                         | context 前缀 `cnb/api_trigger_ga_verdict/`，挂在 PR 的预合并 sha 上                                                                                                                                                                                                                                                     |
| 8   | 读回来                                    | `scripts/ci/ci-ga-verdict-readout.mjs --sha --pr`            | 站内轮询，预算 70m（外框 75m = GA 最重 job 60m + 回调 5m + 余量）                                                                                                                                                                                                                                                       |
| 9   | 开跑前取证                                | `scripts/ci/ci-ga-verdict-evidence.mjs`                      | 轮询之前先看本 PR 的构建历史：上游若念得出失败形状（egress / 令牌 / LFS / 派发被拒）⇒ **一秒不轮询**，直接 exit 2 并把上游原因念出来                                                                                                                                                                                    |
| 10  | 归属链（判「这是不是本跑的判决」）        | `ci-ga-verdict-readout.mjs` + `ci-ga-verdict-owner.mjs` 一族 | 三环：`target_url` → 构建号 → 定向查；按本跑 sha 定向枚举；`--event` 翻页。**三环共用同一枚 `repo-cnb-history:r`**                                                                                                                                                                                                      |
| 11  | 合并闸                                    | 平台分支保护                                                 | 回读格 exit 0 才放行（§13.6「PR 跑绿才合并」的承重锚）                                                                                                                                                                                                                                                                  |

---

## 4. 三态退码：`0` / `1` / `2` 各是什么

| 退码 | 含义                   | 谁会给                   | 看到它该做什么                               |
| ---- | ---------------------- | ------------------------ | -------------------------------------------- |
| `0`  | GA 判绿**且同源**      | 回读格                   | 可以合                                       |
| `1`  | GA 判红（结论是红词）  | 回读格                   | 去取 GA 日志，修                             |
| `2`  | **没判过**（不是判红） | 回读格 / 派发 / 覆盖脚本 | 先分「是没跑起来」还是「跑完了但证据认不出」 |

`2` 的六个来路（都不等于「判据红」）：

1. 回读格 fail-closed 收工：正文里有 `[ga-readout] 结论：exit 2 —— 没判过`；
2. 归属链读不出来：三环共用那枚读权拿不到（PR 档令牌没有它，且没有开关可改）；
3. 同源不成立：`GA_CALLBACK_SHA` ≠ 本跑预合并 sha，或 `GA_PR_NUMBER` ≠ 本 PR；
4. 被后来的一跑取代 / 取消（`unknown` / `cancelled`）；
5. 开跑前取证认出上游派发失败（GA 那一跑**根本不存在**）；
6. 派发脚本自身前提不全（令牌 / preset / sha 缺席）。

---

## 5. 日志怎么取回来：两条链，各自的前提不同

```mermaid
flowchart LR
  subgraph RED["① 判红 relay（自动，GA 侧写）"]
    R1["GA 收尾 job"] --> R2["ci-ga-logs-relay.mjs<br/>gzip + base64"]
    R2 --> R3["CNB 附件 .b64"]
    R3 --> R4["评论（marker GA_LOG_RELAY_V1）"]
    R3 --> R5["PR 描述镜像（同一块 marker）"]
  end

  subgraph ONDEMAND["② 按需搬运（本地发起，判绿也要）"]
    O1["pnpm ship --gh-logs pr:N<br/>站内没有 relay"] --> O2["start-build<br/>event=api_trigger_ga_logs"]
    O2 --> O3["ci-ga-logs-on-demand.mjs<br/>workflow_dispatch pr-gate.yml"]
    O3 --> O4["GA 侧 scope=all 重跑并 relay"]
    O4 --> O1
  end

  R4 --> READ["本地读者<br/>scripts/ship/ship-ga-logs-cnb.mjs"]
  R5 -.->|"兜底手工路径，见 §8"| MANUAL["手工：cnb assets get-files -v<br/>剥 BOM → base64 → gunzip"]
  O1 --> READ
  READ --> OUT["逐格失败行"]
```

**两条链的前提不同**：

- ① 只在**判红**时写（`scope=failed`），代价为零，但前提是「评论或正文里已经有那份 relay」；
- ② 在**没有 relay** 时才发起，代价是一次 GA 重跑（`scope=all`），本地轮询间隔 20s、**上限 15 分钟**；超时是「没拿到」，不是「日志为空」。

---

## 6. 本地入口：每一招能看到什么、看不到什么

| 入口                           | 看得到                                                                   | 看不到                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `pnpm ship --status`           | PR 态、CI 跑态、`mergeable_state`                                        | GA 侧逐格读数                                                                                      |
| `pnpm ship --diagnose <sn>`    | 某一格的日志正文 + 成因分型（fail-closed / crashed / unknown）+ 下一动作 | 别的格；GA 侧任何一格（CNB 侧根本没有那些格）                                                      |
| `pnpm ship --gh-logs pr:N`     | GA 失败 job 的日志正文（走 CNB 站内 relay；缺席则按需搬运）              | 一次 20s×N 的等待（上限 15m）；旧 sha 的 relay 不会冒充当前失败（取不到就念「没有这一笔」，见 §8） |
| `pnpm ship --stage-log <格名>` | **绿跑**里某一格的日志正文                                               | 红跑（红跑走 `--diagnose`）                                                                        |
| `pnpm ship --rerun-ci`         | 推空提交重派整条 PR 流水线                                               | 不改任何结论；重派后仍要从头等 GA                                                                  |

---

## 7. 已知断点（每条带实测读数或盘上落点）

### 7-1 `.common` 锚点在册而无人引用

`.cnb.yml` 里 `<<: *common` 现在是 **0 处**（只有散文在讲它）；PR 主列 / 镜像出口 / 判决回调 / 派发口
全部自带 runner 形态。而 `tests/no-platform-ci-config.test.ts` 仍按 `.common` 的 runner 与 `lock` 断言
「这两条流水线解析得出 `namespace: group`」—— 锚点没有引用者时，这条判据**恒真而无对象**。

这不是「配置写错了」，是台账那一族的老问题：**在册而无人出勤**。留着的代价是它继续骗过读配置的人
（顶注至今描述着自托管形态）与读用例的人（以为还有人守它）。

### 7-2 设计取舍：70m 预算与「陪 GA 挂」

回读格预算 70m / 外框 75m 是**刻意**长于 GA 最坏路径（60m + 5m）：压到 30m 会让「GA 真跑过 30m」被读成
「没等到」，红的是「没等到」而不是 GA 的判决（那次「压到 30m 又退回」的往返记在规范 §13.5.33 那一族）。
真正治「陪着挂」的不是预算长度，是 §3 第 9 跳的**开跑前取证**：派发没发生时一秒都不轮询。

---

## 8. 断过、已修好的两处（别再当成活断点）

- **`--gh-logs` 的认领 key 曾读错字段**：`pickPrClaimSha()` 一度拿 `pulls get-pull` 的 `data.head.sha`
  当「预合并 sha」，而实测那是**分支头**（本地推上去的那一笔）；relay marker 写的是预合并 sha，
  两者恒不等 ⇒ `resolveRelayLogs()` 恒 `sha-mismatch`，**哪怕那份 relay 就挂在同一个 PR 的正文里**。
  现在它只认**那条 `pull_request` build 绑的预合并 sha**，取不到就念「没有这一笔」。有一条行为是
  刻意留下的、不要当 bug 修：HEAD 换过而 relay 还没跟上时，旧 sha 那份属于**上一笔**，拿它归因当前
  失败会把两件事混成一件 ⇒ 宁可念「读不到」。
- **`--diagnose` 的「下一动作」曾指两条走不通的路**：旧话术写「补读权（`repo-cnb-history:r`）或把
  `GA_CALLBACK_SHA` 送进来」，三半都站不住 —— 门禁本体在 GA，CNB 侧没别的红格**不说明** GA 没判红；
  那枚读权在 PR 事件上结构性拿不到、且没有开关可改；`GA_CALLBACK_SHA` 早就在送
  （`ci-ga-verdict-callback.mjs` 的 `SHA_ENV_KEY`），而且它换不来读权。现行口径由
  `ci-ga-verdict-hints.mjs` 的 `ownersDeniedLines()` 与 `ci-build-ga-readout.mjs` 那两处话术一起守：
  「补读权」与「送 `GA_CALLBACK_SHA`」都**不是**下一动作。

---

## 9. 改这条链之前先自问三句

1. **这一跳是「判据」还是「搬运」？** 判据在 GA，搬运在 CNB —— 把判据塞回 CNB 就等于同时存在两个判决源。
2. **失败时念的那句「下一动作」走得通吗？** 走不通的那两条已经被修过两次（#6452 / #6538），还会再犯。
3. **这一格红了，是「判红」还是「没判过」？** 两者在 CNB 侧长得一样（都是红），只有退码 `2` 与那句
   `[ga-readout] 结论` 能分开；把 `2` 当 `1` 报出去，等于拿「没等到」冒充别人的判决。
