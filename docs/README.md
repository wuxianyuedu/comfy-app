---
AIGC:
  Label: "1"
  ContentProducer: 001191440300708461136T1XGW3
  ProduceID: 04b5474aa852c5c0d1326b763e831d7b_f2c88df6a1f311f192a2525400287e28
  ReservedCode1: WDbp/5f0mg4Hl6//abdwRFRwyW2eCWRnEBR2FUOplbjyLMS5or6w+U3aMhydhUQuhM+fjvNa6Mef90Ft98WuktczY97fr0L8YyYho1LXcTboQ6rJ+OsS+Lt9/cNCnT/4qiEJPaRtr7X5s8+7IQxzApwPy24l2enxSOnX/f+SJXZx4oRt+KsCR40hk/w=
  ContentPropagator: 001191440300708461136T1XGW3
  PropagateID: 04b5474aa852c5c0d1326b763e831d7b_f2c88df6a1f311f192a2525400287e28
  ReservedCode2: WDbp/5f0mg4Hl6//abdwRFRwyW2eCWRnEBR2FUOplbjyLMS5or6w+U3aMhydhUQuhM+fjvNa6Mef90Ft98WuktczY97fr0L8YyYho1LXcTboQ6rJ+OsS+Lt9/cNCnT/4qiEJPaRtr7X5s8+7IQxzApwPy24l2enxSOnX/f+SJXZx4oRt+KsCR40hk/w=
---

# Comfy-APP-T3 文档中心（统一索引）

> 修订时刻以 `git log -- docs/README.md` 为准（不写日期：写死的那天会和最后一次真实修订脱钩）。
> 本文件只做**导航**：每个文档在哪、是什么、什么强制级别。正文只有一处 —— 本表不复述它们的内容。
> 过程文件的生命周期（何时删）与台账季度巡检流程在 [doc-lifecycle.md](doc-lifecycle.md)。

## 1. 文档体系总览

| 文档                                                  | 路径                                                                                                       | 强制级别                    |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------- |
| 项目开发规范（主规范）                                | [standards/Comfy-APP-T3-项目开发规范.md](standards/Comfy-APP-T3-项目开发规范.md)                           | **强制总纲**                |
| 前端工程规范文档集（01~19 章）                        | [standards/README.md](standards/README.md)                                                                 | **强制细则**                |
| 启动与构建规范                                        | [standards/launch-and-build.md](standards/launch-and-build.md)                                             | **强制细则**                |
| 启动与构建规范 · 日志布局与排障分篇                   | [standards/launch-logs-and-troubleshooting.md](standards/launch-logs-and-troubleshooting.md)（§4–§5 导航） | **强制细则**                |
| 产品需求文档                                          | [product/README.md](product/README.md)                                                                     | **产品需求口径**            |
| 术语表                                                | [glossary.md](glossary.md)                                                                                 | **强制口径**                |
| 文档引用事实登记表                                    | [reference-facts.md](reference-facts.md)                                                                   | 配套（`pnpm doc:check` 核） |
| 设计系统契约                                          | [DESIGN.md](DESIGN.md)                                                                                     | 配套（评审基准）            |
| 产品与设计语境                                        | [PRODUCT.md](PRODUCT.md)                                                                                   | 配套（评审基准）            |
| 功能流程图 · 工坊                                     | [guides/feature-workshop-flow.md](guides/feature-workshop-flow.md)                                         | 功能方向口径                |
| 功能流程图 · 工作流库                                 | [guides/feature-workflow-library-flow.md](guides/feature-workflow-library-flow.md)                         | 功能方向口径                |
| 流程图 · CI 判决链                                    | [guides/ci-ga-flow.md](guides/ci-ga-flow.md)                                                               | 流程地图                    |
| 使用指南（各 `docs/guide-*.md` / `docs/guides/*.md`） | `docs/guides/`、`docs/guide-*.md`                                                                          | 配套                        |
| 文档生命周期与台账巡检                                | [doc-lifecycle.md](doc-lifecycle.md)                                                                       | 流程规则                    |
| 审计整改报告 / 读数台账                               | `docs/audits/`                                                                                             | 过程跟踪（只留仍被引用的）  |
| 功能设计规格                                          | `docs/superpowers/specs/`                                                                                  | 只留仍在推进或被引用的      |
| 生成文档（占位符原文）                                | 本地 `pnpm doc:render` 生成（不入库）                                                                      | 自动生成                    |
| API 文档（已退役）                                    | TypeDoc 链已整体删除；需要时直接查源码与 JSDoc                                                             | 无                          |

**裁决链**：同主题两处口径不一致时，细则以 standards 对应章为准、总纲以主规范为准；
需求表述以 `docs/product/` 为准；**术语一律以 [glossary.md](glossary.md) 为最高**。
两处内容重复的，改一处另一处改指过去（不再约定「两处同步」）。

**启动与构建规范 · 日志布局与排障分篇**（`launch-and-build` §4–§5，按题拆出）：
[日志布局](standards/launch-log-layout.md) ·
[排障手册 · 启动、构建与壳](standards/launch-troubleshooting-startup.md) ·
[排障手册 · 服务、ComfyUI 与任务](standards/launch-troubleshooting-runtime.md) ·
[排障手册 · 界面、桌包与门禁](standards/launch-troubleshooting-ui-and-gates.md)；
分篇导航为 [standards/launch-logs-and-troubleshooting.md](standards/launch-logs-and-troubleshooting.md)。

**怎么改一个既有约定**：改它的唯一出处（不是在本表改一句摘要）。
新增 / 删除 / 重命名规范文档时更新本表，并在 `scripts/docs/doc-facts-parts.cjs` 的
`SCOPED_DOCS` 登记（或写进豁免名单附理由），否则 `pnpm doc:check` 的范围守卫报红。

## 2. 主规范 ↔ 文档集：谁是哪个主题的唯一出处

主规范只留硬约束与裁决，细则一律以文档集对应章为唯一出处（不再逐条抄映射表）：
目录 / tRPC / 数据层 / 认证 → 01 与 12 的 §12.1；命名 → 12 §12.6；TypeScript → 05；
React 组件 → 04；样式 → 03；UI 与逻辑分离 → 16 与 17；a11y → 06；日志 → 07；
异步与副作用 → 08；路由 → 09；错误处理 → 10；测试与门禁 → 11；
性能 → 02；提交与 Code Review → 13；代码质量与数字账 → 19；lib 层 → 18。
按改动面查该读哪一节：改动面确定后直接跑 `pnpm gates:which`（尚无改动时用 `pnpm gates:which --changed <计划路径…>` 按计划面先查；机器可读映射 `scripts/docs/doc-reading-map.mjs`）。

## 3. 文档集章节导航（standards，01~19 章）

章节清单与一句话定位只有一处出处：[standards/README.md](standards/README.md) 的「目录」。
本表不抄第二份（抄一份，加一章时这里就脱钩）。

## 4. 使用路径

- **日常开发**：改动面确定后跑 `pnpm gates:which`（尚无改动时用 `--changed <计划路径…>` 按计划面查）→ 读它点名的章节（`pnpm doc:toc <章> [关键词]` 打目录）。
- **产品功能**：先读 [product/README.md](product/README.md)（改用户可见行为同批更新它）。
- **改 UI**：`pnpm design:audit --screen` 出候选不是判决，口径见 03 §3.16。
- **术语**：先查 [glossary.md](glossary.md)。
- **提交前**：按 [13.1](standards/13-提交与-code-review.md#131-提交前自查清单) 逐条对照。
- **新成员**：按 [15.5](standards/15-附录.md#155-新成员-10-分钟速读路径) 建全局认知。
- **文档生命周期 / 台账巡检**：见 [doc-lifecycle.md](doc-lifecycle.md)。
