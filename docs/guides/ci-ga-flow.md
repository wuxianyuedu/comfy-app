# 流程 · CNB ⇄ GA 判决链（PR 门禁与日志搬运）

> **这张图解决什么问题**：回答「这个 PR 为什么红 / 红在哪一格 / 日志在哪 / 我该看哪一行」。
>
> **细则不在本文**：唯一出处是规范 [13 §13.5](../standards/13-提交与-code-review.md) 与 [CI 门禁与失败排查](../standards/ci-gates-and-troubleshooting.md)。
> 本文只做地图 —— 每个节点都标「谁执行 / 写在哪个文件」，改流程时先照图确认边界，再进规范读那一节的现场。
>
> **一句话现状**：PR 判决链已收敛为**一条 CNB 质量门禁流水线 + GA 三格判据与一个失败 relay job**：
> CNB 依次做「镜像推送」和「直接轮询 GA 判决」，不再有独立镜像流水线与回调载体流水线。

---

## 1. 三个执行面

| 面                           | 跑在哪                          | 干什么                                                            | 不干什么                                                                    |
| ---------------------------- | ------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **CNB 自托管 win（临时档）** | `.cnb.yml` 的 `质量门禁`        | 镜像推送并派发 GA、直接轮询 GA 结论、失败立案                     | 不跑门禁判据（判据全在 GA）；不在 PR 路径保留独立镜像流水线或 GA 回调流水线 |
| **GA 托管 runner**           | `.github/workflows/pr-gate.yml` | 三格门禁判据 + 判红日志 relay                                     | 不写 CNB 判决：只搬运日志与评论，结论由 CNB 直接轮询                        |
| **本地（你的检出）**         | `scripts/ship/**`               | `--status` / `--diagnose` / `--gh-logs` / `--explain`、重派、合并 | 不判红也不判绿：只报「读到什么」与「没读到」                                |

> 2026-12-27 起，平台池核时耗尽期间 `质量门禁` 整条（含镜像同步与 GA 判决回读）与 push 档的 `GitHub master 镜像（自托管临时）` 临时跑在自托管 win 节点（§13.5.40）。

---

## 2. 总图：一次 PR 判决的完整回路

```mermaid
flowchart TD
  DEV["推送 PR 源分支"] --> EV["CNB 事件 pull_request"]
  EV --> P1

  subgraph CNB["CNB 自托管 win（临时档 · §13.5.40）· 唯一一条 PR 流水线"]
    P1["质量门禁<br/>stage 1: GitHub 镜像同步<br/>stage 2: GA 判决回读<br/>endStage: PR 失败立案"]
  end

  P1 -->|"stage 1: 推 refs + repository_dispatch<br/>payload: pr_number / head_sha / pr_title / base_sha"| GA
  P1 -->|"stage 1 推送失败 ⇒ 后格不跑，整条红"| EARLY["拦合（镜像或派发没起来）"]

  subgraph GAW["GA 镜像仓 · pr-gate.yml（三格判据 + 一个失败 relay job）"]
    GA["static-gates · test-gates · heavy-gates<br/>（并行）"]
    RELAY["pr-failure-comment<br/>needs 三格 · if: always() · relay 日志"]
    GA --> RELAY
  end

  P1 -->|"stage 2: 直接轮询 GitHub Actions run<br/>ci-github-verdict-read.mjs · 预算 70m"| GAV["GA run 结论"]
  RELAY -->|"gzip+base64 附件 + 评论 marker<br/>+ PR 描述镜像"| CNBASSET["CNB 附件与 PR 评论"]

  GAV -->|"exit 0 · success/neutral/skipped"| GREEN["放行合并"]
  GAV -->|"exit 1 · failure 等红词"| RED["拦合（真红）"]
  GAV -->|"exit 2 · 没判过 / 没跑完 / 前提不成立"| NOFACT["拦合（fail-closed）<br/>不是判红，是「没有结论」"]

  CNBASSET --> LOCAL["本地：pnpm ship --gh-logs pr:N<br/>或 pnpm ship --explain pr:N"]
```

**当前只有一条 PR 流水线，角色别混**：

- `质量门禁` 是**唯一合并闸**：两格有序阶段（`GitHub 镜像同步` → `GA 判决回读`），外加一个「红也要跑」的立案 endStage；
- `GitHub 镜像同步` 是**派发器**：它红了不等于判据红，而是「GA 那一跑根本没起来」；
- `GA 判决回读` 是**直接读数器**：轮询 GA run 的 `conclusion` 折成三态退码，不再经 CNB 第三条回调流水线。

---

## 3. 逐跳表（谁做 / 写在哪个文件 / 判据）

| #   | 跳                                        | 执行者                                                          | 判据 / 读数                                                                                                                                                                            |
| --- | ----------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | PR 事件起唯一质量门禁                     | `.cnb.yml`                                                      | 一把锁 `pr-$CNB_PULL_REQUEST_IID`，`cancel-in-progress` 换代旧跑                                                                                                                       |
| 2   | 镜像同步：推 LFS 对象 → 推 refs → 派发 GA | `scripts/ci/ci-github-mirror-push.mjs`                          | 15m 外框；LFS 对象先于 refs 推；令牌缺席/被拒折红（GA 没跑起来 = 不许合）；推送后回读超时按三态退 2（没结论，不是判据红），`ship --diagnose` 点名可重试出口 `pnpm ship --rerun-ci`     |
| 3   | GA 三格判据                               | `.github/workflows/pr-gate.yml`                                 | `static-gates`（含静态结构、类型检查、oxfmt、ESLint 零警告、lib Node-only 等，45m）/ `test-gates`（固定结构用例 + 受影响用例，90m）/ `heavy-gates`（重档静态判据 + Tauri 壳门禁，60m） |
| 4   | 失败日志 relay                            | 同文件 `pr-failure-comment`                                     | `needs` 三格 + `if: always()` + `continue-on-error` + 5m；只跑 `ci-ga-logs-relay.mjs`，**不再向 CNB 回送 verdict**                                                                     |
| 5   | 直接回读 GA 判决                          | `scripts/ci/ci-github-verdict-read.mjs`                         | 站内轮询 GitHub Actions runs API（认领本跑 `display_title` 的 sha）；预算 70m，外框 75m；回读 `conclusion` 三态退码                                                                    |
| 6   | 派发回执与认领                            | `.comfy-ci/mirror-dispatch.json` + `ci-github-verdict-read.mjs` | 回执缺失或长期认领不到目标 sha 走 5m 短窗口；不会把「还没起跑」读成判红                                                                                                                |
| 7   | 失败聚合评论                              | `scripts/ci/ci-ga-logs-comment.mjs`                             | 判红评论附全量日志 digest + 附件链接，并给出 `pnpm ship --rerun-ci` 与 `pnpm ship --explain pr:N`                                                                                      |
| 8   | 本地聚合诊断                              | `scripts/ship/ship-explain.mjs`                                 | `pnpm ship --explain pr:N`：先走 `--status` 统一状态；仅判红时自动调 `--diagnose` 与 `--gh-logs pr:N --brief`                                                                          |
| 9   | 合并闸                                    | 平台分支保护                                                    | 回读格 exit 0 才放行（§13.6「PR 跑绿才合并」的承重锚）                                                                                                                                 |

---

## 4. 三态退码：`0` / `1` / `2` 各是什么

| 退码 | 含义                                                | 谁会给                     | 看到它该做什么                                                |
| ---- | --------------------------------------------------- | -------------------------- | ------------------------------------------------------------- |
| `0`  | GA 判绿且同源                                       | 回读格                     | 可以合                                                        |
| `1`  | GA 判红（`failure` / `timed_out` / `cancelled` 等） | 回读格                     | 取 GA 日志修复：`pnpm ship --gh-logs pr:N --brief`            |
| `2`  | **没判过**（不是判红）                              | 回读格 / 镜像格 / 本地状态 | 先分「上游没跑起来」「权限/出网前提不成立」「run 还没认领到」 |

`2` 的典型来路（都不等于「判据红」）：

1. 回读轮询预算耗尽 / GA run 一直未 completed；
2. runs API 与 checks API 两条路径都被 401/403（令牌缺 `actions: read` / `checks: read`）；
3. 结构正证据表明不会产生 run（workflow 不存在 / 未监听 dispatch / 分支过滤）；
4. 连续多轮认领不到目标 sha（`display_title` 没带本跑 sha）；
5. 派发回执缺失 / 上游镜像失败导致 GA run 根本不存在；
6. 镜像脚本自身前提不全（令牌 / sha 缺席）；
7. 镜像推送后回读超时（`git ls-remote` 没拿到回话）：脚本退 2，平台格记 error，但这是测量缺失不是判据红；不改代码，网络恢复后重跑 `pnpm ship --rerun-ci`。

---

## 5. 日志怎么取回来：两条链，各自的前提不同

```mermaid
flowchart LR
  subgraph RED["① 自动失败 relay（GA 侧写）"]
    R1["GA pr-failure-comment"] --> R2["ci-ga-logs-relay.mjs<br/>gzip + base64"]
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
  R5 -.->|"兜底手工路径"| MANUAL["手工：cnb assets get-files -v<br/>剥 BOM → base64 → gunzip"]
  O1 --> READ
  READ --> OUT["逐格失败行"]
```

- ① 失败 relay 只用一次 job（`pr-failure-comment`），前提是该 job 在仓库里拿到日志并写回 CNB 评论/附件；
- ② 本地按需搬运只在站内没有当前 sha 的 relay 时才触发一次 GA 重跑（`scope=all`），轮询间隔 20s、上限 15 分钟；超时是「没拿到」，不是「日志为空」。

---

## 6. 本地入口：每一招能看到什么、看不到什么

| 入口                           | 看得到                                                         | 看不到                                                        |
| ------------------------------ | -------------------------------------------------------------- | ------------------------------------------------------------- |
| `pnpm ship --status`           | PR 态、CI 跑态、`mergeable_state`                              | GA 逐格读数                                                   |
| `pnpm ship --explain [pr:N]`   | 一步聚合：状态 +（仅判红时）CNB 失败格诊断 + GA 失败日志 brief | 不替代人做归因；绿跑不额外取日志                              |
| `pnpm ship --diagnose <sn>`    | 某一 CNB 构建格的日志正文 + 成因分型 + 下一动作                | 别的格；GA 侧 job 本身（除非走 `--gh-logs`）                  |
| `pnpm ship --gh-logs pr:N`     | GA 失败 job 的日志正文（走 CNB 站内 relay；缺席则按需搬运）    | 一次 20s×N 等待（上限 15m）；旧 sha 的 relay 不会冒充当前失败 |
| `pnpm ship --stage-log <格名>` | 绿跑里某一格的日志正文                                         | 红跑（红跑走 `--diagnose` / `--explain`）                     |
| `pnpm ship --rerun-ci`         | 推空提交重派整条 PR 流水线                                     | 不改任何结论；重派后仍要从头等 GA                             |

---

## 7. 改这条链之前先自问三句

1. **这一跳是「判据」还是「搬运」？** 判据在 GA，搬运在 CNB —— 把判据塞回 CNB 就等于同时存在两个判决源。
2. **失败时念的那句「下一动作」走得通吗？** 失败聚合评论已经直接给出 `--rerun-ci` 和 `--explain`，新失败格照此方言接。
3. **这一格红了，是「判红」还是「没判过」？** 两者在 CNB 侧都是非零，只有退码 `1` / `2` 与日志结论能分开；把 `2` 当 `1` 报出去，等于拿「没等到」冒充别人的判决。
