# 开发下一步聚合读数（`pnpm dev:next`）

> 一屏回答「接下来开发什么」：把散在四个唯一出处里的候选**在运行时读回来归并**，不复制清单、不替你排先后。
>
> **唯一可执行待办源是 CNB Issue**（有号、有优先级、能领取、能关单）。屏上的开放工单排在最前；
> 需求状态 / 生产级缺口 / 路线阶段三组标「背景口径」—— 它们说的是验收标准与来龙去脉，**不是勾选台账**
> （拿它们当待办清单，就会出现「台账上还挂着未勾、平台上的承接单早已关了」这种双份真值）。
> 我要看自己此刻的开发状态：`pnpm work:status`（`docs/guides/work-status.md`）。
> 实现：`scripts/dev-next/dev-next.mjs`（ISSUE #6429）。它**是读数、不是判据**——和 `pnpm doctor:env`、
> `pnpm gates:which`、`pnpm design:audit` 同族：跑一遍只转述既有出处的原值。

## 它聚合哪四个出处

| 来源       | 原处（唯一出处）                                        | 这一格读的是                             | 性质           |
| ---------- | ------------------------------------------------------- | ---------------------------------------- | -------------- |
| 开放工单   | CNB issues（`cnb issues list-issues --state open`）     | 未关闭的 Issue，按优先级再按号排         | **可执行待办** |
| 需求侧未做 | `docs/product/feature-catalog.md` §2 分域总表（状态列） | 状态为 `灰度 / 部分实现 / 计划中` 的行   | 背景口径       |
| 生产级缺口 | `docs/guides/PRODUCTION-GAPS.md`                        | 台账里仍未勾的 `- [ ]` 项，按 P0–P3 分节 | 背景口径       |
| 路线阶段   | `docs/product/team-architecture-roadmap.md` §3          | 阶段化迁移路径表（先质量 → 团队 → 规模） | 背景口径       |

各出处仍是各自事实的唯一权威；本工具**不把它们的条目抄进任何文档**（`feature-catalog.md` §3 明写「生产级缺口
以 PRODUCTION-GAPS 为准，本目录不复制它的清单」，本工具同守这条）。它只做「把四处摆到一起」这一步，
**取舍归人**。

## 用法

```bash
pnpm dev:next               # 人读的一屏（四个来源分组 + 计数）
pnpm dev:next --no-issues   # 不联网、只读仓内三处（离线 / 没有 cnb 时用）
pnpm dev:next --limit N     # 每源最多列 N 条（默认 40；0 = 不限），计数仍给全量
pnpm --silent dev:next --json   # 机器读（{ code, sources, counts }；stdout 只有 JSON）
pnpm dev:next --help
```

`--json` 想只拿到干净的 JSON，用 `pnpm --silent …`（避开 pnpm 自己的 `$ node …` banner），
或 `node scripts/dev-next/dev-next.mjs --json`。

## 三态纪律：「没读到」≠「没有」

每个来源带一个状态：

- `ok` —— 读到了（哪怕 0 条）；
- `unreadable` —— 读不到（文件缺失 / cnb 不在 / 无网络 / JSON 解析失败），输出里点名「没读到」**并带原因**，
  **绝不**折成「0 条」。把「没量到」读成「没有下一步」是本工具要杜绝的那种静默，口径同 `doctor.mjs`。
- `skipped` —— 工单那格在 `--no-issues` 下的显式跳过。

退码：正常读数恒 `0`（它不判成败）；只有**未知旗标 / 用法错**退 `2`——那句「退 2 表示这一格什么都没读，
不是没有下一步」也是这个意思。

## 它不做什么

- **不排序、不指「先做哪条」**：优先级词表与路线口径在人手里（`docs/product/team-architecture-roadmap.md` §1），
  本工具只把候选摆全。做成「自动排好下一步」会掩盖判断，正是要避免的那一形。
- **不进 pre-commit / check:all**：它是给人按需跑的读数，登记在 `scripts/gates/.gate-executor-ledger.json`
  的 `notGates`。
- **不联网取工单以外的东西**：`--no-issues` 之外它只额外起一条 `cnb issues list-issues`，一次也不写库、不写平台。

## 相关

- 我此刻的开发状态（领取中 / 高优待办 / CI 红单 / 开放 PR / 可收分支 / 本检出实例）：`pnpm work:status`（`docs/guides/work-status.md`）

- 台账 / 需求本身怎么看：`docs/product/README.md` §3、`docs/guides/PRODUCTION-GAPS.md` 头部巡检约定；
- 同类读数入口：`pnpm doctor:env`（环境体检，`docs/guides/doctor.md`）、`pnpm gates:which`（这次改动该跑哪几档）。
