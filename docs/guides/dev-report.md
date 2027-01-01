# AI 开发过程日志与周聚合报告（`pnpm dev:report`）

> 把「AI 开发过程是黑盒」变成一张可复查的账：每一次 AI 开发任务自动落结构化事件（本机
> append-only JSONL）+ 一份人读摘要，`pnpm dev:report` 按时间范围给出指标与 Top 摩擦点，
> 每条都指回原始 run。**它是读数，不是判据** —— 判决仍只在 `scripts/gates/**` 那一批。
> 实现：`scripts/agent-runs/dev-report.mjs`（集合 `agent-run-core/report/store.mjs`）、
> 采集侧 `.githooks/pre-commit` 的 `record-commit.mjs` 与 `scripts/agent-hooks/run-log.mjs`。

## 采集什么、怎么采

**机械采集优先，不靠 AI 写日记**：事件由钩子与工具回调自动记录，AI 只额外补少量决策摘要。

| 采集点                                  | 记成什么事件                                           | 谁在调                            |
| --------------------------------------- | ------------------------------------------------------ | --------------------------------- |
| 提交钩子收尾那一格                      | 一条 `commit` + 每个 `run` 步骤一条 `gate`（门禁档位） | `.githooks/pre-commit`            |
| 代理宿主的 PostToolUse 回调             | `edit` / `gate` / `test` / `commit` / `pr` / `wait`    | `scripts/agent-hooks/run-log.mjs` |
| `pnpm dev:report record …`（人 / 脚本） | 计划、等待、用户介入、PR、关联单号                     | 手工或脚本补录                    |

事件字段（`agent-run-core.mjs` 归一）：时间戳、`runId`、阶段（`understand` / `plan` /
`edit` / `gate` / `test` / `commit` / `pr` / `wait` / `wrapup`）、工具名、命令与 cwd、
退出码、耗时、`files`、门禁/测试结果（`green` / `red` / `skip` / `unrun` 四态）、重试
（`attempt`）、用户介入（`userIntervention`）、大输出的 `outputSha256` 引用、最终状态
（`success` / `failed` / `interrupted`）、关联单号 / 分支 / commit / PR。**不记隐藏思维链**。

## 存储、保留与隐私边界

- 落点：`<检出根>/.tmp/agent-runs/<yyyy-mm-dd>/<run-id>.jsonl` + 同目录 `<run-id>.summary.md`。
  `.tmp/` 已在 `.gitignore` 里 ⇒ 日志**不进 Git 状态**，也不进受管资源 / 用户素材目录。
- 默认只存本机、不上传；共享 / 上传需显式开启（当前没有任何上传路径）。
- 保留期：默认 **30 天**，`pnpm dev:report --prune`（`--keep-days N` 调）整目录清数字日期目录。
- 脱敏：敏感键（password / token / secret / cookie / authorization / apiKey / sessionId …）
  与常见凭据形状（Bearer / sk- / ghp_ / JWT / URL 内嵌口令）一律替换成 `***`，`.env`
  一类路径从文件清单里剔除；命中数进读数，**不回显原值**。
- 大输出：只留前 `OUTPUT_PREVIEW_LIMIT`（2000）字符的预览（同样过脱敏）+ 全文 sha256 +
  字节数，整段落不复制。
- 写侧 **best-effort**：记账失败只往 stderr 打一行，**绝不影响**被记账那一步的退出码。

## 关联工单 / 分支 / commit / PR

`COMFY_AGENT_RUN` 环境变量显式指定本次 run id（同一任务的多个采集点据此并到一份日志）；
不给就退到「当天最新的一份 run」，没有则新建。关联字段缺失时如实标「未关联」——
`dev-report --json` 里 `issue` / `branch` / `commit` / `pr` 空串即未关联。

## 用法

```bash
pnpm dev:report                       # 最近 7 天：耗时分布 / 四态计数 / Top 摩擦点 / 逐 run
pnpm dev:report --last 24h            # 窗口：7d / 24h / 2w；或 --since yyyy-mm-dd
pnpm --silent dev:report --json       # 机器读（stdout 只有 JSON）
pnpm dev:report --run <run-id>        # 看某一份 run 的摘要（summary.md 优先，缺了从 JSONL 现渲染）
pnpm dev:report --prune               # 按保留期清理（默认 30 天，--keep-days N 调）
pnpm dev:report record --phase gate --name 函数长度 --result red --ms 1200
pnpm dev:report record --start --issue 8073 --branch feat/x --goal 一句话目标
pnpm dev:report record --output-file <文件>   # 大输出只留截断 + sha256
pnpm dev:report --help
```

退码：正常读数恒 `0`；未知旗标 / 窗口认不出 / `--result` 不在四态词表 / `--ms` 非数字退 `2`
（退 `2` 表示这一次什么都没读，不是「没有 run」）。

## 报告里读什么

- **每任务耗时分布**：合计 / 中位 / P95 / 最长；`phaseMs` 给出按阶段的耗时。
- **门禁/测试四态**：`green` / `red` / `skip` / `unrun` —— **「没跑到」与「绿」分开**；
  一条门禁事件都没有的 run 进 `noGateRuns` 单列，**不算通过**。
- **首次通过率**：有门禁事件的 run 里「第一条门禁结果就是绿」的占比；一条门禁都没有时它是
  `null`，屏上写「未测到」，不折成 0%。
- **摩擦计数**：失败重试、用户介入、等待时长、返工次数（门禁红过之后又动代码的次数）。
- **Top 摩擦点**：反复红的门禁 / 测试名、单步超过 `SLOW_STEP_MS`（120s）的步；每条带
  run id 与原始日志路径（`.tmp/agent-runs/<日期>/<run>.jsonl`）。

## 从报告到闭环

记录 → 周 / 月聚合报告 → 针对 Top 问题开改进单 → 改完按同一指标复测。报告只是派生视图：
**不替代**任何既有门禁执行者与判定，也不改它们的退出码。

## 它不做什么

- **不判红、不进 pre-commit / check:all**：登记在 `scripts/gates/.gate-executor-ledger.json`
  的 `notGates`。
- **不写平台**：一个平台请求都不发。
- **不复制清单**：读数每次由 `git ls-files` 与磁盘现算。
