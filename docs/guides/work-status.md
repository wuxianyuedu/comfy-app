# 开发状态总览（`pnpm work:status`）

> 用一屏回答「我手头有什么、平台上什么在飞、什么红了、什么能收」，**只读**、**恒退 0**。
> 实现：`scripts/work-status/work-status.mjs`。和 `pnpm dev:next` / `pnpm doctor:env` / `pnpm gates:which`
> 同族：跑一遍只转述既有出处的原值，不判红、不排序、不替你决定先做哪一条。

## 它把哪五格摆到一屏

| 格            | 取的是谁的原值                                                                                | 判据 / 取法                                                      |
| ------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 我领取中的单  | CNB open Issue 上带 `处理人:<我的短名>` 的那些                                                | 与 `pnpm ship --claims` 同一条：只认 `处理人:`，不认 `参与人:`   |
| 待处理高优    | CNB open Issue 里 `priority` 是 `P0` / `P1` 的                                                | 平台原生优先级字段（先 P0、再 P1，同级按号倒序）                 |
| CI 红单       | CNB open Issue 里 `提单人:ci-*`（机器流水线自起的单）                                         | 标签原值；不猜标题、不看正文                                     |
| 开放 PR 及 CI | `pulls list-pulls --state open` 的 `mergeable_state` + `list-pull-commit-statuses` 的 `state` | 平台原值逐字念；取不到那一条就留 `没取到`，不折成「绿」          |
| 可清理分支    | `branchLandingRows` 的 `verdict`                                                              | 与 `pnpm ship --branches` 同一份判据：**只认 PR 的 `is_merged`** |
| 本检出实例    | `runningAppInstances()`                                                                       | 硬规则 9 的唯一判据（session 锚点 / 端口归属）                   |

## 用法

```bash
pnpm work:status                 # 人读一屏
pnpm --silent work:status --json # 机器读（claims / highPriority / ciRed / pulls / branches / instances）
pnpm work:status --offline       # 不联网：只读本地（分支清单 / 本检出实例）
pnpm work:status --limit N       # 每格最多列 N 条（默认 20，0 = 不限；也认 --limit=N）
pnpm work:status --help
```

`--json` 想要干净的 JSON，用 `pnpm --silent …`（避开 pnpm 自己的 `$ node …` banner），
或直接 `node scripts/work-status/work-status.mjs --json`。

`--limit N`（或等号形 `--limit=N`）的截断发生在**分组之后**：三格（领取中 / 待处理高优 / CI 红单）都先在全部开放工单上
按各自的判据筛选，再各自按 `--limit` 截断。顺序反过来会让排在截断线之外的领取单从屏上消失 ——
读出「我没有领取中的单」的假象。

## 三态纪律：「没读到」≠「没有」

每一格带一个状态：

- `ok` —— 读到了（哪怕 0 条）；
- `unreadable` —— 没读到（`cnb` 不在 / 离线 / 无权限 / 响应不是 JSON），屏幕上点名带原因，
  **绝不**折成「0 条」，并在收尾再念一句「那是没量到，不是没有待办」；
- `offline` —— `--offline` 下的显式跳过，与「没读到」在屏幕上长得不一样。

实例探测抛错另一个口径：落「没量到」而不是「未发现」。

## 它是读数，不是判据

- **不判红**：CI 绿红、分支删不删的判决都在 `pnpm ship --status` / `--branches` 那边，
  这一屏只把原值念出来。
- **不写平台**：一次 `list-issues` / `list-pulls` / `list-pull-commit-statuses` 之外的写动作都不发。
- **不排序取舍**：谁先做归人。
- **不进 pre-commit / check:all**：登记在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`。

## 取数窗口是有界的（没取满要念出来）

一屏总览不该为了让「本地分支落地没落地」对上号去翻几十页 PR 清单 —— 本仓全量 PR 清单实测
47 页 / 4646 条、约 25s。所以：

- **分支那一格**：只翻 5 页（`BRANCH_PULL_PAGES`）。没取满时窗口外的分支落
  `no-pull-in-window` = **没取到**，不是「没合并」；那一格另附一行「窗口没取满」的说明。
- **工单那一格**：翻到平台说没有下一页为止，上限 5 页（`ISSUE_PAGES`）；到上界会明说「只取了 N 页」。

## 与 `pnpm dev:next` / `pnpm status:checkout` 的分工

| 入口                   | 回答的问题                                                                  |
| ---------------------- | --------------------------------------------------------------------------- |
| `pnpm work:status`     | **我此刻的**开发状态：领取中 / 高优待办 / 开放 PR 与 CI / 可收分支 / 实例   |
| `pnpm dev:next`        | **接下来可以做什么**（以 CNB Issue 为唯一可执行待办源；其余三处是背景口径） |
| `pnpm status:checkout` | **这个检出本身**的状态：HEAD / 脏文件 / stash / worktree / 上次 ship        |

## 相关

- 跨检出的开发实例（各 worktree 的端口 / PID / 内存 / 孤儿）：`pnpm dev:status`（只读）与 `pnpm dev:clean`（收孤儿）—— 本入口只看**本检出**那一格。
- 「接下来开发什么」：`docs/guides/dev-next.md`
- 开发诊断命令速查：`docs/guides/DEV-QUERIES.md`
- 提交 / PR / 合并这条流程：`pnpm ship`（见 `.qoder/skills/ship/SKILL.md`）
