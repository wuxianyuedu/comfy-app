# 前端工程规范文档

> **适用范围**：T3 Stack 项目（Next.js 16.3 + TypeScript 6 + tRPC 11 + Drizzle ORM（better-sqlite3）+ better-auth + Tailwind v4 + Zustand 5 + @xyflow/react 12 + Tauri）
>
> **版本**：v1.2 | 2026-08-27（审核修订）
>
> **目标**：将已验证的架构决策与代码质量问题固化为团队规范，避免重复踩坑；达到商业级覆盖。
>
> **与项目开发规范的关系**：本套文档是前端工程细则，总纲以 `Comfy-APP-T3-项目开发规范.md` 为准；两处冲突时以主规范最新版本为准。统一索引（章节映射、分工与冲突处理）：[docs/README.md](../README.md)。

## 快速查阅

- **反模式速查表**（Code Review 时逐条对照）→ [14](14-反模式速查表.md)
- **提交前自查清单**（提交前扫一遍，拦住 80% 问题）→ [13.1](13-提交与-code-review.md#131-提交前自查清单)
- **CHANGELOG 记什么 / 不记什么**（发版前对照）→ [13.10](changelog-and-issue-workflow.md#1310-changelog-记录规范)
- **门禁脚本的结论行怎么写**（绿 / 跳过 / 红三态、一条判决一行）→ [CI 门禁与失败排查](ci-gates-and-troubleshooting.md)
- **注释写什么**（只写当前 Why，历史归 git）→ [12.4](12-代码组织与文件结构.md#124-注释规范只写当前代码的-why)
- **源码里别塞控制字节**（一个 NUL 就让整个文件变二进制、评审与检索全失效）→ [12.11](code-org-import-graph-and-hygiene.md#1211-源码里禁止内嵌控制字符nul-让整个文件变二进制机器强制)
- **改 `src/lib/**` 之前**（它曾是四类门禁的盲区：分层、文件/函数长度、覆盖率、安全）→ [18](18-lib层规范.md)
- **写新代码、加豁免、写 `catch` 之前**（新代码按目标值、存量只减不增、豁免一条是一条；数字 ⇄ 执行者 ⇄ 状态）→ [19](19-代码质量最严规范.md) §19.3
- **新成员 10 分钟速读路径** → [15.5](15-附录.md#155-新成员-10-分钟速读路径)
- **组件质量评分参考**（评审/自审打分）→ [15.2](15-附录.md#152-组件质量评分参考)
- **技术栈速查** → [15.1](15-附录.md#151-技术栈速查)

## 目录

1. [架构与状态管理](01-架构与状态管理.md)
2. [性能规范](02-性能规范.md)
3. [样式与 Tailwind](03-样式与-tailwind.md)
4. [组件设计](04-组件设计.md)
5. [类型安全](05-类型安全.md)
6. [无障碍访问 (a11y)](06-无障碍访问-a11y.md)
7. [日志系统](07-日志系统.md)
8. [异步与副作用](08-异步与副作用.md)
9. [路由与导航](09-路由与导航.md)
10. [错误处理与降级](10-错误处理与降级.md)
11. [测试与可观测性](11-测试与可观测性.md)
12. [代码组织与文件结构](12-代码组织与文件结构.md)
13. [提交与 Code Review](13-提交与-code-review.md)
14. [反模式速查表](14-反模式速查表.md)
15. [附录（技术栈速查 / 质量评分 / ADR / 命令速查）](15-附录.md)
16. [shadcn/ui 与表单校验](16-shadcn-ui与表单校验.md)
17. [UI 与逻辑分离（全库分批推进计划 + 棘轮护栏）](17-UI与逻辑分离.md)
18. [lib 层规范（门禁与边界）](18-lib层规范.md)
19. [代码质量最严规范（数字 ⇄ 执行者 ⇄ 存量）](19-代码质量最严规范.md)

- [启动与构建规范（launch-and-build）](launch-and-build.md)（母章入口；分篇见下方）

## 超大章拆分分篇

`13` / `16` / `11` / `launch-and-build` 四篇超大规范已按主题拆分；母章保留现行入口与导航，历史事故经过与逐次实测读数从规范正文剥离，需要追溯时查 git 历史。

`03` / `07` / `12` 三章随后按同一口径拆出分篇（母章各留开头几节 + 分篇导航）；`11` 章的 `testing-vitest-patterns` 再拆出 `testing-harness-and-budgets`（§11.29–§11.32）。`launch-and-build` 的 §4–§5
（原 `launch-logs-and-troubleshooting.md`）按题拆为日志布局 1 篇 + 排障手册 3 篇，原文导航保留在原文件名下。

**体量预算**：规范正文（`docs/standards/**`）与产品规格（`docs/product/**`，含 `feature-specs.md` 与 26 篇分域详述）
单篇建议不超过 800–1000 行、单篇 ≤ 200 KB（204800 字节）、单行 ≤ 300 字符，超限时按主题 / 分域拆分或拆段。
存量超限按文件挂账、只降不升（挂账值 = 改动前基线实测值，不设可手改的 JSON 账本）。
预算已有可执行的拦口（行数 8047；字节与行宽在本轮落地）：提交钩子 D0 与 `pnpm verify:changed` 都会对改动面跑
`doc:lines --check` —— 已有过提醒线（>800 行）的文档不得继续增长，新增 / 未过线文档超过 1000 行即红；
字节 / 行宽超过阈值的新增或未超限文档即红，存量超限维度不得增长。
适用面是规范正文 + 产品规格（两者都要一条条列条款）；长期台账（`docs/guides/**`）按内容边界长，不在此列。

**读数**：`pnpm doc:lines`（= `node scripts/docs/doc-lines.mjs`，默认档只读、恒退 0）逐篇列出预算适用面的行数、
字节与最长一行字符数及三态（`ok` / 提醒线 800 / 超预算 1000，超线的排前面）；`--json` 机器读、`--top N` 只看最长几篇、
`--all` 连指南一起读、`pnpm doc:lines 07 12` 看点的几篇（认前缀，与 `pnpm doc:toc` 同口径）。默认档仍是读数不是闸 —— 超预算照旧退 0，只有读不到输入面才退 2；
判定档是 `pnpm doc:lines --check`（提交钩子加 `--staged`），退 0 绿 / 1 越线 / 2 没跑成。

- **13 章（提交与 Code Review）**
  - [CI 门禁与失败排查](ci-gates-and-troubleshooting.md)
  - [CHANGELOG 与诉求单工作流](changelog-and-issue-workflow.md)
  - [上线诊断、CI 排障与回帖](ship-diagnosis-and-replies.md)
- **16 章（shadcn/ui 与表单校验）**
  - [UI 基元复用与治理](ui-primitive-reuse-rules.md)
  - [UI 故事与注入层治理](ui-storybook-governance.md)
  - [UI 浮层层级与 z-index 刻度](ui-overlay-z-index.md)
- **11 章（测试与可观测性）**
  - [E2E 与视觉回归](testing-e2e-visual.md)（§11.8–§11.9）
  - [Tauri 壳测试与本地门禁](testing-shell-and-local-gates.md)（§11.10–§11.12）
  - [Vitest 用例模式](testing-vitest-patterns.md)（§11.13–§11.16）
  - [统一测试脚手架与测试预算](testing-harness-and-budgets.md)（§11.29–§11.32）
  - [测试环境与并发](testing-env-and-concurrency.md)（§11.17–§11.19）
  - [静态契约测试](testing-static-contracts.md)（§11.20–§11.24）
  - [棘轮与清单台账](testing-ratchets-inventory.md)（§11.25–§11.28）
- **03 章（样式与 Tailwind）**
  - [主题 token 与暗色模式](style-theme-and-dark-mode.md)（§3.6）
  - [布局、渐变、模糊与源扫描面](style-layout-blur-and-surface.md)（§3.7–§3.13）
  - [间距节奏、视觉主次与动效](style-rhythm-and-motion.md)（§3.14–§3.17）
- **07 章（日志系统）**
  - [应用运行日志与面板时间线](logs-runtime-and-panel-timeline.md)（§7.11–§7.17）
  - [服务输出接入与面板排布](logs-service-output-and-panel-layout.md)（§7.18–§7.23）
  - [面板复审：计数、分类与虚拟滚动](logs-panel-reviews.md)（§7.24–§7.28）
  - [启动日志与隐私边界](logs-startup-and-privacy.md)（§7.29–§7.33）
- **12 章（代码组织与文件结构）**
  - [导入图与文件组织卫生](code-org-import-graph-and-hygiene.md)（§12.7–§12.11）
  - [重复块、函数长度与出口纪律](code-org-duplication-and-dead-code.md)（§12.12–§12.17）
  - [复用优先与手工流程收口](code-org-reuse-and-entrypoints.md)（§12.18–§12.20）
- **launch-and-build（启动与构建流程）**
  - [启动预检与进程树管理](launch-preflight-and-process.md)（§2–§3）
  - [日志布局与排障手册 · 导航](launch-logs-and-troubleshooting.md)（§4–§5 分篇导航）
    - [日志布局](launch-log-layout.md)（§4）
    - [排障手册 · 启动、构建与壳](launch-troubleshooting-startup.md)（§5）
    - [排障手册 · 服务、ComfyUI 与任务](launch-troubleshooting-runtime.md)（§5）
    - [排障手册 · 界面、桌包与门禁](launch-troubleshooting-ui-and-gates.md)（§5）
  - [构建流水线与产物](build-pipeline.md)（§7.0–§7.4）
  - [桌包成品档与发布](desktop-packaging.md)（§7.5–§7.7）
  - [Windows 与跨平台规范](windows-and-cross-platform.md)（§8–§9）

## 使用方式

- **日常开发**：遇到具体问题时，按目录定位对应章节（如"列表卡顿"→ 第 2 章）。
- **Code Review**：对照 [第 14 章反模式速查表](14-反模式速查表.md) 逐项检查。
- **提交前**：按 [13.1 提交前自查清单](13-提交与-code-review.md#131-提交前自查清单) 逐项核对。
- **新成员入门**：按 [15.5 新成员 10 分钟速读路径](15-附录.md#155-新成员-10-分钟速读路径) 顺序阅读。
- **拆分 UI 与逻辑**：范式见 [16.2.1](16-shadcn-ui与表单校验.md#1621-落地范式controller-hook--纯展示视图)，
  全库推进顺序与护栏见 [第 17 章](17-UI与逻辑分离.md)。
- **往规范里写数字条款**：以 `**判据一句话**：` / `**拆分阈值**：` 起头的条款，要么同批点名一个在盘的执行者脚本，
  要么段内标「仅评审」并按 文档 + 节 登记 `scripts/gates/.review-only-clauses.json`（条数只减不增）——
  由 `pnpm doc:check` 的条款执行者判据判（口径见 [19 章](19-代码质量最严规范.md) §19.2 第 5 条）。
