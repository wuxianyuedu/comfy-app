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

> 索引的修订时刻以 `git log -- docs/README.md` 为准（这里不写日期：写死的那一天会和
> 最后一次真实修订脱钩）。
> 本文件是 `docs/` 目录的**统一索引入口**：从这里可导航至主规范《Comfy-APP-T3-项目开发规范》与《前端工程规范文档集》（standards，README + 01~19 章）全部章节，并标注两份文档的分工关系与冲突处理方式。

---

## 1. 文档体系总览

| 文档                                              | 路径                                                                                                                                                   | 定位                                                                                                                                                                                                                                                                                                                                                                                                                  | 强制级别                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 项目开发规范（主规范 v1.0）                       | [Comfy-APP-T3-项目开发规范.md](standards/Comfy-APP-T3-项目开发规范.md)                                                                                 | 高层强制基准：技术栈选型、架构分层、命名硬约束、Git 工作流、性能总则、测试门禁、安全、文档、构建发布、疑难排查                                                                                                                                                                                                                                                                                                        | **强制总纲**（与文档集冲突时以主规范最新版为准）                           |
| 前端工程规范文档集（standards v1.2）              | [standards/README.md](standards/README.md)                                                                                                             | 前端工程深度细则：状态管理、性能、样式、组件设计、类型安全、a11y、日志、异步、路由、错误处理、测试、代码组织、提交与 Code Review、反模式、附录                                                                                                                                                                                                                                                                        | **强制细则**（与主规范冲突时以主规范为准）                                 |
| 功能流程图 · 工坊                                 | [guides/feature-workshop-flow.md](guides/feature-workshop-flow.md)                                                                                     | 工坊全链路流程：六阶段主干 / 两条生成通道 / 草稿持久化 / 服务端编排 / 失败出口（**先看流程图把控方向，再看判据表核对实现**）                                                                                                                                                                                                                                                                                          | **功能方向口径**（改工坊流程时以本图为准）                                 |
| 功能流程图 · 工作流库                             | [guides/feature-workflow-library-flow.md](guides/feature-workflow-library-flow.md)                                                                     | 工作流库全链路流程：列表与磁盘跟踪 / 三条导入路径 / 详情五页签（含 IO 预览） / 对外参数落点 / 就地运行 / 交付给谁                                                                                                                                                                                                                                                                                                     | **功能方向口径**（改工作流库流程时以本图为准）                             |
| 流程图 · CI 判决链（CNB ⇄ GA）                    | [guides/ci-ga-flow.md](guides/ci-ga-flow.md)                                                                                                           | 一次 PR 判决的完整回路：三条 CNB 平台池流水线各自的角色 / GA 四格判据 / 结论回调与三态退码 / 日志两条搬运链 / 本地五招各自看得到什么 / 已知断点（带单号）                                                                                                                                                                                                                                                             | **流程地图**（改这条链前先照图确认边界；细则唯一出处仍是 §13.5.33 那一族） |
| 产品需求文档（五篇）                              | [product/README.md](product/README.md)（索引：overview / feature-catalog / feature-specs / pipeline-stages / team-architecture-roadmap）               | 产品功能与需求的唯一口径：产品概述与信息架构 / 26 个功能域 175 条编号化需求 / 逐条行为与验收口径；**后续开发以此为准**（变更控制见该 README §5）                                                                                                                                                                                                                                                                      | **产品需求口径**（做功能开发前以此对齐；与规范的分工见该 README §3）       |
| 代码成片使用与排期                                | [guides/codefilm-usage.md](guides/codefilm-usage.md)                                                                                                   | 合同驱动成片的最短路径（新建 → 校验 → 预览 → 逐镜渲染 → 采用 → 合成）、渲染器前置与缺件出口，以及成本估算口径（每镜固定开销 + 1080p 帧单价，短样片高价不可当单价）                                                                                                                                                                                                                                                    | 配套（功能方向口径）                                                       |
| 代码成片质量评审清单                              | [guides/codefilm-quality-review.md](guides/codefilm-quality-review.md)                                                                                 | 成片验收的可复做口径：每轮必跑读数（ffprobe/墙钟/磁盘/帧清理）、抽帧位点与判据、动作冒烟命令、已知限制边界                                                                                                                                                                                                                                                                                                            | 配套（功能方向口径）                                                       |
| 测试说明                                          | [TESTING.md](guides/TESTING.md)                                                                                                                        | 单测聚焦范围与测试体系说明                                                                                                                                                                                                                                                                                                                                                                                            | 配套                                                                       |
| 拉取更新后环境同步指南                            | [guides/sync-after-pull.md](guides/sync-after-pull.md)                                                                                                 | 远端改了 pnpm 配置/依赖后，本地拉取代码如何同步环境                                                                                                                                                                                                                                                                                                                                                                   | 配套                                                                       |
| 开发期环境体检（`pnpm doctor:env`）               | [guides/doctor.md](guides/doctor.md)                                                                                                                   | 十项三态读数（工具链 / 依赖与原生件 / `.env` / 库与迁移账本 / hooks / 检索 MCP / python-venv / `.mcp.json`）+ 每项的可执行下一步；`--fix` 只做三件幂等的事、一次也不跑 `pnpm install`（ISSUE #5448）                                                                                                                                                                                                                  | 配套                                                                       |
| 开发下一步聚合读数（`pnpm dev:next`）             | [guides/dev-next.md](guides/dev-next.md)                                                                                                               | 一屏回答「接下来开发什么」：运行时转调 `feature-catalog.md`（需求未做）/ `PRODUCTION-GAPS.md`（未勾缺口）/ `team-architecture-roadmap.md`（路线阶段）/ CNB open issues 四个既有出处、归并不复制清单；**是读数不是判据**（不排先、不判红，某源读不到点名「没读到」而非折成 0 条）（ISSUE #6429）                                                                                                                       | 配套                                                                       |
| CI 构建节点镜像与预装计划                         | [guides/ci-node-image.md](guides/ci-node-image.md)                                                                                                     | 「换台构建机器就要重来一遍」怎么快起来：`node scripts/ci/ci-image-plan.mjs` 打印的三条命令（造镜像 / 装进宿主机 / 钉身份），以及这份指南**不**替你做的事（仓库不碰 docker）                                                                                                                                                                                                                                           | 配套                                                                       |
| 开发盘（ReFS / Dev Drive）红利指南                | [guides/dev-drive-refs.md](guides/dev-drive-refs.md)                                                                                                   | 检出搬到开发盘之后怎么把红利吃满：实测硬链接 / 块克隆 / 稀疏文件并给动作矩阵；块克隆与 Defender 性能模式都要「开发驱动器指定」，而它只在格式化时给                                                                                                                                                                                                                                                                    | 配套                                                                       |
| 提交身份（同一台机器上区分开发者 / 仓库 / Agent） | [guides/git-identity.md](guides/git-identity.md)                                                                                                       | `includeIf` 按 remote 地址或检出目录分身份：哪一格（`author` vs `committer`）才该配、当前身份来自哪个文件、`gitdir:` / `hasconfig:` 的实测坑与只读自查清单                                                                                                                                                                                                                                                            | 配套                                                                       |
| 应用内「页面跑着旧代码」处置指南                  | [guide-stale-code.md](guide-stale-code.md)                                                                                                             | 应用长开期间拉到新代码后白屏/功能失效：怎么判断、怎么一次修好                                                                                                                                                                                                                                                                                                                                                         | 配套                                                                       |
| 数据库备份与迁移指南                              | [guide-database-backup.md](guide-database-backup.md)                                                                                                   | SQLite 数据库（db.sqlite）的备份、跨机器/跨用户迁移、WAL 损坏恢复、任务管理器进程说明                                                                                                                                                                                                                                                                                                                                 | 配套                                                                       |
| ComfyUI 执行器独立宿主指南                        | [guide-executor-host.md](guide-executor-host.md)                                                                                                       | `COMFY_EXECUTOR=host` 灰度开关：怎么开（必须走 launcher）、怎么退、日志在哪、恢复语义与已知观察项                                                                                                                                                                                                                                                                                                                     | 配套                                                                       |
| comfy-cli 执行排障指南                            | [guides/comfy-cli-debug.md](guides/comfy-cli-debug.md)                                                                                                 | comfy-cli 这条执行链的用法与排查：版本确认与升级（setup 脚本）、应用内提交参数（`--wait` / `--output-node-ids` 部分执行；1.26.0 起 `--client-id` 与 `--wait` 互斥、对账标识改由 `queued` 事件回报）、validate → 二分执行 → jobs 跟踪的建议顺序                                                                                                                                                                        | 配套                                                                       |
| 应用内控制台使用指南                              | [guide-console.md](guide-console.md)                                                                                                                   | 左侧栏「控制台」怎么用：预设命令、输入框边界（不是 shell）、三道安全闸与本机边界、单条命令在跑时的回收语义                                                                                                                                                                                                                                                                                                            | 配套                                                                       |
| 独立工具台使用指南                                | [guide-toolbox.md](guide-toolbox.md)                                                                                                                   | 怎么起独立工具台：Windows 双击 `tools/start/toolbox.ps1`（自动开浏览器）或 `pnpm toolbox`；按分组列出 `tools/**/*.ps1` 与精选 `pnpm` 脚本、显示文件头注释、点选运行并实时看输出；只绑回环地址、只收工具 id、与主应用无关                                                                                                                                                                                              | 配套                                                                       |
| 组件工作台 Storybook 使用指南                     | [guide-storybook.md](guide-storybook.md)                                                                                                               | 怎么起组件工作台（`pnpm storybook`）、怎么加 story、明暗两态怎么切，以及它**不**做什么（不替代页面级视觉回归、不进构建产物）                                                                                                                                                                                                                                                                                          | 配套                                                                       |
| 启动与构建规范                                    | [standards/launch-and-build.md](standards/launch-and-build.md)                                                                                         | 启动链路（编排 / 壳 / 端口两条链 / 日志分区）、构建与打包、分发产物卫生、跨平台动作对照表与**症状→根因排障手册**（本项目全部历史事故都在这里）                                                                                                                                                                                                                                                                        | **强制细则**（改启动 / 构建 / 打包时以本章为准，AGENTS「强制先读」表点名） |
| 启动方式与热更新详解                              | [startup-hotreload.md](startup-hotreload.md)                                                                                                           | 三种启动方式各自加载什么、改哪一类代码能不能热更新、重建 `src-tauri/static` 对哪种方式有实质影响                                                                                                                                                                                                                                                                                                                      | 配套                                                                       |
| 非开发人员本地运行上手指南                        | [guide-non-developer.md](guide-non-developer.md)                                                                                                       | 不装开发环境也能把项目跑起来：一键初始化、双击启动、关掉与重启、出问题看哪里                                                                                                                                                                                                                                                                                                                                          | 配套（面向非开发人员）                                                     |
| 工坊 MCP 支持                                     | [workshop-mcp.md](workshop-mcp.md)                                                                                                                     | 让外部 AI 客户端端到端指挥工坊创作全流程：stdio 与 HTTP 两种 transport、工具清单、连接方式                                                                                                                                                                                                                                                                                                                            | 配套                                                                       |
| 《出端之刃》制作 playbook                         | [guides/production-playbook-chuduan-zhi-ren.md](guides/production-playbook-chuduan-zhi-ren.md)                                                         | AI 短片五步工作流在本项目的落法：资产库登记 / 视觉圣经 / 结构化镜头提示词 / 尾帧接力 / 废片复盘（`film.create` 的 `visualBible` 出口见 ISSUE #5283）                                                                                                                                                                                                                                                                  | 制作口径（做剧集时先对照）                                                 |
| AI 短片五步工作流（通用模板）                     | [guides/ai-short-film-workflow.md](guides/ai-short-film-workflow.md)                                                                                   | 跨项目可照抄的空白骨架：资产库 / 视觉圣经清单 / 结构化镜头提示词 / 尾帧接力 / 避坑；填好的实例见《出端之刃》playbook                                                                                                                                                                                                                                                                                                  | 制作口径（新项目起步用）                                                   |
| 开发诊断命令速查                                  | [guides/DEV-QUERIES.md](guides/DEV-QUERIES.md)                                                                                                         | 按症状找命令：类型 / lint / 测试 / 数据层 / 构建的逐条自查命令（Windows + Git Bash 实测）                                                                                                                                                                                                                                                                                                                             | 配套                                                                       |
| 性能取证指南（按需录 trace）                      | [guides/perf-trace.md](guides/perf-trace.md)                                                                                                           | 冻结 / 卡顿类问题定位到行：`pnpm perf:trace [路由]`（`pnpm profile` 是 pnpm 内建命令，实际不跑脚本）录一段含主线程任务与 CPU 采样的 trace，按次命名落 `log/profiles/`，附「怎么读」与边界（按需、不进 CI）                                                                                                                                                                                                            | 配套                                                                       |
| 运行时性能采集（自动发现哪里慢）                  | [guides/perf-runtime-collector.md](guides/perf-runtime-collector.md)                                                                                   | `pnpm perf:report`：应用内常驻采集 LoAF / 长任务 / 慢交互 / 慢资源 / 堆（dev 默认开、生产默认关），汇总成排行供后续优化排期（#5195）                                                                                                                                                                                                                                                                                  | 配套                                                                       |
| 页面级 a11y 审计指南                              | [guides/a11y-pages.md](guides/a11y-pages.md)                                                                                                           | `pnpm a11y:pages` 在真浏览器 + 真 CSS 下对关键页面与一个弹窗打开态跑 `@axe-core/playwright`，只把 serious / critical 计入判据；命令、产物落点与读法见该篇                                                                                                                                                                                                                                                             | 配套                                                                       |
| UI 改动截图指南                                   | [guides/ui-screenshot.md](guides/ui-screenshot.md)                                                                                                     | 按规范 §13.12 的要求，改完 UI 怎么截「改后真实运行」图并回帖诉求单（硬规则 31）                                                                                                                                                                                                                                                                                                                                       | 配套（评审证据）                                                           |
| 多检出共同制作剧集操作指南                        | [guides/multi-checkout-collaboration.md](guides/multi-checkout-collaboration.md)                                                                       | 同一台机器上多个检出 / 安装副本共同完成同一部剧集（ISSUE #5207）：怎么部署、共享什么、不做什么                                                                                                                                                                                                                                                                                                                        | 配套                                                                       |
| GA 侧适配清单                                     | [guides/ga-migration-checklist.md](guides/ga-migration-checklist.md)                                                                                   | CI 判决链迁到 GitHub Actions（GA）时的适配清单：CNB 与 GA 两份配置的逐格对照（2026-11-06 并行期勘察输出）                                                                                                                                                                                                                                                                                                             | 配套（过程归档）                                                           |
| API 文档                                          | `api/index.html`（**本地 `pnpm run docs` 生成后才存在** —— 它不再进 git）                                                                              | typedoc 自动生成（`pnpm run docs`——**不是** `pnpm docs`，那是 pnpm 内建命令，会抢在脚本前），**不再进 git**（ISSUE #2231：产物已被 `.gitignore` 收掉，漂移那一族随「提交进 git 的那份」一起消失）；本地想看就自己生成一份（只在本机），平台侧那一格「每日 API 文档生成与自检」每天 01:37 自己生成一份自己用（2026-11-05 从 PR 侧降到每日档，ISSUE #2537：最晚次日 01:37 暴露、窗口 ≤24h；见 13 §13.5.5.1 / §13.5.23） | 自动生成（不入库）                                                         |
| 设计规格                                          | [superpowers/specs/](superpowers/specs/)（5 篇，逐篇见 §9.2）                                                                                          | 功能设计文档：当时怎么定的留档（口径以现行规范与产品需求为准）                                                                                                                                                                                                                                                                                                                                                        | 归档参考                                                                   |
| 生成文档（原文）                                  | `generated/`（**本地生成后才存在，不进 git**）                                                                                                         | 由 `pnpm doc:render` 从编辑文档自动生成，占位符已替换成真实值；#3586 起退出入库产物 —— 只维护编辑态源，谁需要原文谁本地生成一份自己看（可双击 `tools/docs/generate-docs.ps1`），不手改、不提交、也没有「同批带上」的门禁（与 `docs/api/` 同族，见 §1 那一行）                                                                                                                                                         | 自动生成（不入库）                                                         |
| 文档引用事实登记表                                | [reference-facts.md](reference-facts.md)                                                                                                               | 文档里硬编码值/路径的单一事实映射：占位符语义 + 权威来源 + 提取规则；由 `pnpm doc:check` 动态核对                                                                                                                                                                                                                                                                                                                     | 配套                                                                       |
| 术语表                                            | [glossary.md](glossary.md)                                                                                                                             | 全项目统一领域词汇：术语 → 唯一所指 → 代码落点（含「三种画布」判别口诀与歧义词限定规则）                                                                                                                                                                                                                                                                                                                              | **强制口径**（沟通/文档/命名发生歧义时以本表为准）                         |
| 设计系统契约                                      | [DESIGN.md](DESIGN.md)                                                                                                                                 | 从 `src/app/globals.css` 的 Tailwind v4 主题 + `src/components/ui` 基元**实测**反推的机器可读设计契约（token 两态取值、组件形态、Do/Don't、实测出的冲突与未决项）；Design QA / 设计债 / a11y / 组件对齐这几类评审的基准。**它不是 token 的权威源**——取值冲突一律以 `globals.css` 为准，样式判据仍以 [03 章](standards/03-样式与-tailwind.md) 为准                                                                     | 配套（评审基准）                                                           |
| 产品与设计语境（受众 / 目标 / 原则）              | [PRODUCT.md](PRODUCT.md)                                                                                                                               | 「给谁做、这一屏做完什么事、因此主次给谁」——设计评审与 PR 里「为什么这样排」的落点；另含**界面文案词表**（同一概念只用一个词，`pnpm design:audit` 按它出同义变体候选）；与 [DESIGN.md](DESIGN.md)（怎么画）分工，与 [03 §3.16](standards/03-样式与-tailwind.md)（反模式与评审分级）互指                                                                                                                               | 配套（评审基准）                                                           |
| 审计台账                                          | `docs/audits/`（10 篇，逐篇见 §9.1；性能审计台账与报告已按 §7 闭环删除，见 `changelog.d/3773-perf-audit-retire.md`；份数以目录 `ls` 为准，本表不记数） | 审计 / 取证的证据与台账（逐项记录违规、规则、严重度与状态；读数属于当时，结论可追溯）                                                                                                                                                                                                                                                                                                                                 | 过程跟踪（闭环后删除，见 §7）                                              |

> 本文档集成的范围为：**主规范 + standards 文档集（README + 01~19 章，共 20 篇）**。两者共同构成项目开发规范的"总纲 + 细则"双层体系；**产品需求文档（`docs/product/` 五篇）是第三层**——它定「要实现什么、怎么算做完」，与规范（「怎么实现」）分工见该目录 README §3。其余 docs/api、superpowers 等为配套产物。

---

## 2. 定位与分工原则

1. **主规范 = 总纲（What & Why）**：保留高层强制基准与已沉淀的落地决策。凡属"必须/禁止/统一"级别的硬约束（技术栈、架构分层、命名、Git 流程、安全、构建）在主规范中保持权威表述，不做过度展开。
2. **standards = 细则（How）**：保留深度细则、代码示例、速查表与反模式对照。每个细则主题在其对应章节给出可执行写法与反面教材，供日常开发、Review、提交前逐条对照。
3. **分层引用**：主规范对细则主题给出"完整细则见文档集对应章节"的指引；文档集各章开头或正文标注"对齐主规范 §x.x"。本索引第 3 节是两者间的完整映射。
4. **冲突裁决**：两份文档同时覆盖同一主题时，以**主规范最新版本**为准；本索引第 4 节对已知重叠/差异给出处理结论，后续修订需同步本索引。

---

## 3. 主规范 ↔ 文档集 章节映射

| 主规范章节                 | 文档集对应章节                                                                                                                                                                                                                                   | 关系说明                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| §1 项目总览与技术栈        | [15.1 技术栈速查](standards/15-附录.md#151-技术栈速查)                                                                                                                                                                                           | 主规范为选型总纲；附录为速查表（版本/约定一致）                                               |
| §2.1 目录结构约定          | [12.1 顶层目录约定](standards/12-代码组织与文件结构.md#121-顶层目录约定与主规范-21-一致)                                                                                                                                                         | 文档集细化（含 `(studio)` 分组路由、`api/`、`HistoryList` 拆目录、`ui/`）                     |
| §2.2 tRPC router 组织      | [1.9 认证与会话](standards/01-架构与状态管理.md#19-认证与会话better-auth对齐主规范-24)、[1.7 tRPC/React Query/Zustand 分工](standards/01-架构与状态管理.md#17-trpc--react-query-与-zustand-的分工)                                               | 主规范总则；文档集提供 context 接入代码与数据流示例                                           |
| §2.3 数据层规范（Drizzle） | [1.10 数据层规范](standards/01-架构与状态管理.md#110-数据层规范drizzle-orm--sqlite对齐主规范-23)                                                                                                                                                 | 内容基本一致（历史重复）；主规范保留强制条款，文档集补充 `db:*` 命令与细节                    |
| §2.4 better-auth 会话      | [1.9 认证与会话](standards/01-架构与状态管理.md#19-认证与会话better-auth对齐主规范-24)                                                                                                                                                           | 内容基本一致（历史重复）；文档集补充受保护 procedure 示例                                     |
| §3 命名规范                | [12.6.1 变量命名硬约束](standards/12-代码组织与文件结构.md#1261-变量命名硬约束对齐主规范-3)、[14.4 C8](standards/14-反模式速查表.md#144-组件)                                                                                                    | 主规范为命名总表；文档集细化变量级硬约束（禁单字母、事件参数语义化）                          |
| §4.1 TypeScript 规范       | [05 类型安全](standards/05-类型安全.md)                                                                                                                                                                                                          | 主规范硬约束（strict/禁 any）；文档集展开 any/unknown/as/Zod/类型守卫与接口契约兼容纪律       |
| §4.2 React 组件模式        | [04 组件设计](standards/04-组件设计.md)、[1.1 状态归属](standards/01-架构与状态管理.md#11-全局高频状态禁止用-react-context)                                                                                                                      | 文档集全面展开拆分阈值、事件隔离、memo 准则                                                   |
| §4.2 UI/逻辑分离           | [16.2.1 四层范式](standards/16-shadcn-ui与表单校验.md#1621-落地范式controller-hook--纯展示视图)、[17 UI 与逻辑分离](standards/17-UI与逻辑分离.md)                                                                                                | 16 章讲单组件怎么拆；17 章讲全库分批推进与棘轮护栏（脚本已接入 pre-commit/CI）                |
| §4.3 样式规范              | [03 样式与 Tailwind](standards/03-样式与-tailwind.md)                                                                                                                                                                                            | 文档集展开 Tailwind v4 透明度、Design Token、图标规范                                         |
| §4.4 UI/UX 生产级规范      | [03 样式](standards/03-样式与-tailwind.md)（Design Token）、[06 a11y](standards/06-无障碍访问-a11y.md)、[2.7 动画](standards/02-性能规范.md#27-动画用-transformopacity不动画-layout-属性)                                                        | 主规范为生产级底线；文档集逐项展开（对比度、焦点管理、晕动症）                                |
| §4.5 文案与注释            | [12.4 注释规范](standards/12-代码组织与文件结构.md#124-注释规范只写当前代码的-why)                                                                                                                                                               | 主规范总则；文档集给"为什么型注释"示例与"不写作者/日期流水"硬约束                             |
| §4.6 React 19 严格 lint    | [2.4 渲染期 setState](standards/02-性能规范.md#24-避免在-render-阶段调用-setstate)、[8.6 set-state-in-effect](standards/08-异步与副作用.md#86-避免-useeffect-内-setstate-触发循环)、[14.5 Y3](standards/14-反模式速查表.md#145-类型异步a11y错误) | 文档集提供两种规范写法与禁禁禁用声明                                                          |
| §4.7 外部生态调研          | [12.18.1 先向外看一眼](standards/12-代码组织与文件结构.md#12181-先向外看一眼外部生态调研与提单评估issue-5151)                                                                                                                                    | 主规范总纲：动手前先看外部有没有更优方案并立单评估；文档集给动作顺序与边界                    |
| §5 Git 工作流              | [13 提交与 Code Review](standards/13-提交与-code-review.md)                                                                                                                                                                                      | 文档集展开为完整流程：自查清单、PR 模板、Review 维度、CI 门禁、LF/git-lfs、CHANGELOG（13.10） |
| §6 性能规范                | [02 性能规范](standards/02-性能规范.md)                                                                                                                                                                                                          | 主规范沉淀已落地模式（画布/列表）；文档集全面展开（虚拟滚动、分片、动画、memo）               |
| §7 测试与质量规范          | [11 测试与可观测性](standards/11-测试与可观测性.md)、[19 代码质量最严规范](standards/19-代码质量最严规范.md)                                                                                                                                     | 文档集展开测试分层、行为测试、埋点、CI 门禁                                                   |
| §8 安全规范                | [5.5 API 响应 Zod 校验](standards/05-类型安全.md#55-api-响应一律-zod-校验)、[10 错误处理与降级](standards/10-错误处理与降级.md)                                                                                                                  | 主规范为安全基线；文档集落实输入校验、降级、敏感信息防护                                      |
| §9 文档规范                | [README 关系说明](standards/README.md)、[13.9 优化点归档](standards/13-提交与-code-review.md#139-优化点归档强制对齐主规范-64)                                                                                                                    | 主规范为文档维护总则；文档集落实"代码+规范"原子更新                                           |
| §10 构建与发布             | [15.4 常用命令速查](standards/15-附录.md#154-常用命令速查)                                                                                                                                                                                       | 配套                                                                                          |
| §11 疑难排查记录           | [15.6 疑难排查记录](standards/15-附录.md#156-疑难排查记录随问题归档对齐主规范-11)                                                                                                                                                                | 主规范保留深度排查（子工作流卡死清单）；文档集 15.6 为索引与同步约定                          |

---

## 4. 内容重叠与冲突处理

两份文档历史上由不同批次编写，存在主题重叠与少量表述差异。逐项核查后的处理结论如下（**已消除矛盾**）：

| #   | 主题                         | 主规范表述                                                                                                 | 文档集表述                                                                                                          | 处理结论                                                                                                                                                                                                                                                                                                                                                    |
| --- | ---------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | lint 告警门槛                | §4.6/§7：errors 必须清零，warnings 另立任务跟踪                                                            | 11.7/13.1/13.5：`--max-warnings 0`（零错误零警告）                                                                  | **从严执行**：提交/CI 按文档集要求零错误零警告；主规范 §7 保留"零 error"最低门槛语义，两者不冲突，取更严格者                                                                                                                                                                                                                                                |
| 2   | commit type 表               | §5.1：feat/perf/refactor/fix/chore/docs/test（7 项，无 style）                                             | 13.2：feat/fix/refactor/perf/docs/test/chore/style（8 项）                                                          | **以文档集 13.2 为完整 type 表**；主规范为子集，新增 `style` 类已纳入文档集                                                                                                                                                                                                                                                                                 |
| 3   | 右侧面板动画                 | §4.4.3：`transition-all + w-(--panel-right-width)` CSS 宽度过渡（已落地）                                  | 2.7：通用规则避免动画 layout 属性；同节"与主规范调和"明确面板显隐为**面板级例外**；15.3 ADR 记录常驻 DOM + 列宽过渡 | **已调和**：元素级动画走 2.7（transform/opacity）；面板显隐走主规范 §4.4.3 特例。新增类似面板过渡须注释引用该例外                                                                                                                                                                                                                                           |
| 4   | 版本与裁决                   | v1.0 强制基准                                                                                              | README 声明 v1.2 细则、冲突以主规范最新版为准                                                                       | **冲突裁决链**：standards → 主规范 → 本索引；本索引为唯一入口，修订时须同步更新                                                                                                                                                                                                                                                                             |
| 5   | Drizzle 数据层 / better-auth | §2.3/§2.4                                                                                                  | 1.9/1.10（内容几乎逐字重复）                                                                                        | 保留双份（主规范强制条款 + 文档集示例与命令）；**今后增补须两处同步**，或只改文档集并在主规范保留引用                                                                                                                                                                                                                                                       |
| 6   | 目录结构                     | §2.1 简化版                                                                                                | 12.1 细化版（含 `(studio)`、`api/`、组件拆目录）                                                                    | 无矛盾：12.1 是 2.1 的实现细则；文档集 12.5 明确"无顶层 hooks/stores/types 目录"，与主规范一致                                                                                                                                                                                                                                                              |
| 7   | 测试门禁命令                 | §7：typecheck/lint/format:check/test/build                                                                 | 11.7/13.5：typecheck/lint/test/build/playwright                                                                     | 以 package.json 脚本为准，两者为同一套（文档集 11.7 已注明"避免两处重复维护"）                                                                                                                                                                                                                                                                              |
| 8   | 命名规范                     | §3 总表（引用《命名规范》v1.1）；§3 文件行 kebab-case 仅约束**非组件模块**，反例 `wfNode.tsx` 属域前缀违规 | 12.6 文件命名约定：**组件文件 PascalCase**、非组件模块 kebab-case；12.6.1 变量级硬约束（禁单字母、事件参数语义化）  | 互补：命名总表在主规范，变量细则在文档集；文档集 C8 反向引用主规范 §3。**T13 裁决（2026-08-28）**：组件文件 PascalCase 合规，依据 §3 组件行"组件 PascalCase；文件与导出组件同名" + 文档集 12.6；与 §3 文件行 kebab-case 不构成字面冲突（该行仅针对非组件模块），**组件文件不改名**。存量 84 个非组件模块 `.ts` 为 PascalCase 属另一类问题，后续单列任务处理 |
| 9   | 疑难排查                     | §11.1 子工作流卡死深度清单                                                                                 | 15.6 疑难排查索引 + 同步约定                                                                                        | 主规范保留深度排查；文档集 15.6 为"定位根因后归档"的同步机制                                                                                                                                                                                                                                                                                                |
| 10  | 换行符 LF                    | §11.2 仓库统一 LF                                                                                          | 13.7 同（含 `core.autocrlf=false`）                                                                                 | 一致；本索引文件同样以 LF 提交                                                                                                                                                                                                                                                                                                                              |

---

## 5. 文档集章节导航（standards，共 19 篇）

| 章节 | 文件                                                        | 一句话定位                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 总览 | [README.md](standards/README.md)                            | 文档集用法、快速查阅、与主规范关系                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 01   | [架构与状态管理](standards/01-架构与状态管理.md)            | Context vs Zustand、状态归属、React Flow/tRPC/Drizzle/认证边界                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 02   | [性能规范](standards/02-性能规范.md)                        | 列表上限、虚拟滚动、动画 transform、分片、memo 准则、画布性能                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 03   | [样式与 Tailwind](standards/03-样式与-tailwind.md)          | Tailwind v4 透明度、Design Token、**品牌/状态色必须走语义 token**（3.6.2）、图标、暗色模式                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 04   | [组件设计](standards/04-组件设计.md)                        | 单一职责、数组驱动、事件隔离、props、memo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 05   | [类型安全](standards/05-类型安全.md)                        | 禁 any、Zod 校验、类型守卫、union 替代 enum、**接口契约与兼容纪律**（错误信封与状态码按族对齐 / 枚举与入参 schema 单源派生 / 列表必答分页与截断 / 批量必答部分成功语义 / 传输形状用真实链路测试钉住 / 同族端点鉴权与幂等对齐）                                                                                                                                                                                                                                                                                                                                                                                   |
| 06   | [无障碍访问 a11y](standards/06-无障碍访问-a11y.md)          | aria-label、焦点管理、对比度、晕动症                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 07   | [日志系统](standards/07-日志系统.md)                        | LogProvider、环形缓冲、console 拦截、Tauri 事件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 08   | [异步与副作用](standards/08-异步与副作用.md)                | 竞态防护、AbortController、乐观更新、React 19 set-state、**有序性与并发写纪律**（终态 CAS / check-then-act 原子化 / 发起时快照 / 轮询令牌 / SSE 去重）、**重试与轮询纪律**（有界 / 退避 / 抖动 / 幂等 / 超时预算）、**可终止性纪律**（等待必有预算 / 取消传播到干活层 / 队列有界 / 常驻循环能退 / 子进程与请求生命周期绑死）、**一致性与双写纪律**（权威先定 / 同事务双写 / 缓存不先于持久化 / 版本对账 / 外部调用补偿）                                                                                                                                                                                         |
| 09   | [路由与导航](standards/09-路由与导航.md)                    | use client 边界、URL State vs Zustand、动态路由                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 10   | [错误处理与降级](standards/10-错误处理与降级.md)            | 三级降级、ErrorBoundary、error.tsx、空状态、**服务端错误出口唯一形态**（10.9）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 11   | [测试与可观测性](standards/11-测试与可观测性.md)            | 测试分层、行为测试、埋点、CI 门禁                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 12   | [代码组织与文件结构](standards/12-代码组织与文件结构.md)    | 目录约定、barrel、命名、循环依赖预防、文件卫生与提交防线（12.8，含**本机作业目录 `.tmp/` 的布局规范** 12.8.8）、Next 代理约定（12.10）、**源码禁内嵌控制字符**（12.11）、**跨文件重复块**（12.12，含**小函数跨层复制** 12.12.1）、**函数长度上限**（12.13，含 Rust 壳 12.13.1）、**本机服务端点收口**（12.14）、**死代码裁决口径**（12.15）、**零消费导出硬闸**（12.16）、**出口纪律：barrel 与基类**（12.17）、**复用优先·写之前先查、缺能力补地基**（12.18）、**先向外看一眼：外部生态调研与提单评估**（12.18.1）、**barrel 不得把重依赖拖进入口静态图**（12.19）、**重复的手工流程收成有名字的入口**（12.20） |
| 13   | [提交与 Code Review](standards/13-提交与-code-review.md)    | 提交前自查、Commit Message、PR、Review 维度、CI、LF/git-lfs、CHANGELOG 记录规范与碎片化（13.10.5）、**UI 改动改完截图回帖到诉求单（13.12）**                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 14   | [反模式速查表](standards/14-反模式速查表.md)                | 状态/性能/样式/组件/类型/异步/a11y/Git 反模式对照，**测试证据**（T9：`-t` 的绿不是证据，11.13.2）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 15   | [附录](standards/15-附录.md)                                | 技术栈速查、组件评分、ADR、命令速查、新成员路径、疑难索引                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 16   | [shadcn/ui 与表单校验](standards/16-shadcn-ui与表单校验.md) | ui/ 定位、四层范式（controller hook + 纯展示）、表单方案、**UI 基元复用棘轮与混合形态台账**（16.2.3 / 16.2.4）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 17   | [UI 与逻辑分离](standards/17-UI与逻辑分离.md)               | 分离判定、棘轮护栏脚本、全库分批推进计划与落地记录                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 18   | [lib 层规范](standards/18-lib层规范.md)                     | `src/lib` 的边界与门禁：分层 element、Node-only 声明规则、文件/函数长度棘轮、覆盖率里程碑、`lib → server` 登记清单（**已归零**）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 19   | [代码质量最严规范](standards/19-代码质量最严规范.md)        | 十二条规矩（新代码按目标值、存量只减不增、豁免一条是一条、「清零」连豁免一起数、数字必有执行者、失败不静默、覆盖率在 PR 上会红…）与**数字 ⇄ 执行者 ⇄ 状态**的唯一出处（§19.3）                                                                                                                                                                                                                                                                                                                                                                                                                                   |

---

## 6. 使用路径

- **日常开发**：先读主规范对应章节（总纲约束）→ 再进文档集对应章节看代码示例（第 3 节映射）。
- **核对某个功能的方向对不对**：先看对应的**功能流程图**（工坊 / 工作流库），
  按图确认流向与阶段边界，再看图后的判据表逐条核对实现落点；两篇都是
  `pnpm doc:check` 纳管文档，图里引用的路径与值不会静默过期。
- **做功能开发 / 对齐需求**：先读 [产品需求文档](product/README.md) ——
  catalog 定位需求编号、specs 读「行为与验收」，状态词表（已上线 / 灰度 /
  部分实现 / 计划中 / 已退役）以它为准；改用户可见行为的功能同批更新它。
- **改 UI / 做设计评审**：改完一屏后跑 `pnpm design:audit`（按屏读数 + [03 章 §3.16.2](standards/03-样式与-tailwind.md) 第 7–12 条的评审项候选，含按 [PRODUCT.md](PRODUCT.md) 界面文案词表出的同义变体候选；**候选不是判决**，判级归人），口径见 [03 章 §3.16.4](standards/03-样式与-tailwind.md)。静态读数只说明「写了什么类名」—— 要**实测值**（命中区几像素、对比度几比几、焦点环看不看得见、文字截没截、高对比度下哪些图标看不见、减少动效后还有哪些动画在跑、缩到哪一档开始溢出 / 截断、同容器间距聚类 / 同排近似对齐）时跑渲染态那一层 `pnpm design:audit:render`（ISSUE #6134；要起应用与浏览器，明暗截图落本机 `log/design-audit/`，同样**候选不是判决**；`--forced-colors` / `--reduced-motion` 两个可选媒体档见 ISSUE #6168，`--matrix` 视口矩阵档见 ISSUE #6167，间距聚类 / 近似对齐见 ISSUE #6166）；配套的评审基准是 [DESIGN.md](DESIGN.md)（怎么画）与 [PRODUCT.md](PRODUCT.md)（为什么这样排）。
- **说术语/写 Issue/起 PR 标题**：先查 [术语表](glossary.md)——`画布`/`节点`/`运行`/`项目`/`视图` 这类一词多指的词必须带限定词（判别口诀见 glossary §2）。
- **提交前自查**：按 [13.1 提交前自查清单](standards/13-提交与-code-review.md#131-提交前自查清单) 逐条对照；换行符 LF 与 git-lfs 参数见 [13.7/13.8](standards/13-提交与-code-review.md#137-换行符与提交噪声lf对齐主规范-112)。
- **Code Review**：对照 [14 反模式速查表](standards/14-反模式速查表.md) + [13.4 Review 维度](standards/13-提交与-code-review.md#134-code-review-重点维度) 逐项检查。
- **新成员**：按 [15.5 新成员 10 分钟速读路径](standards/15-附录.md#155-新成员-10-分钟速读路径) 建立全局认知。
- **修订规范**：修改任一文档后，同步更新本索引（章节映射、冲突处理表），保持体系可索引、无矛盾。

### 6.1 按角色直达（不知道从哪读起时用这张表）

| 你是谁 / 要做什么             | 第一站                                                                                           | 接着读                                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| 新成员（10 分钟建立全局认知） | [15.5 新成员 10 分钟速读路径](standards/15-附录.md#155-新成员-10-分钟速读路径)                   | 本索引 §1 文档体系总览 → [AGENTS.md](../AGENTS.md) 的「改动前必读文档」                                          |
| 做功能开发 / 对齐需求         | [产品需求文档](product/README.md)                                                                | [feature-specs](product/feature-specs.md) → 对应**功能流程图**（工坊 / 工作流库）                                |
| 改 UI / 做设计评审            | [DESIGN.md](DESIGN.md) + [PRODUCT.md](PRODUCT.md)                                                | [03 样式与 Tailwind](standards/03-样式与-tailwind.md) §3.16 → [guides/ui-screenshot.md](guides/ui-screenshot.md) |
| 改服务端 / 数据层 / lib 层    | [01 架构与状态管理](standards/01-架构与状态管理.md) → [18 lib 层规范](standards/18-lib层规范.md) | [05 类型安全](standards/05-类型安全.md) · [10 错误处理与降级](standards/10-错误处理与降级.md)                    |
| 改启动链路 / 构建 / 打包      | [启动与构建规范](standards/launch-and-build.md)                                                  | [启动方式与热更新详解](startup-hotreload.md) · [guide-stale-code.md](guide-stale-code.md)                        |
| 排障（症状 → 根因）           | [启动与构建规范](standards/launch-and-build.md) 的「症状 → 根因」排障手册                        | [guides/DEV-QUERIES.md](guides/DEV-QUERIES.md) · [guides/doctor.md](guides/doctor.md)                            |
| 提交 PR / Code Review         | [13 提交与 Code Review](standards/13-提交与-code-review.md)                                      | [14 反模式速查表](standards/14-反模式速查表.md) · 13.1 提交前自查清单                                            |
| 翻历史结论 / 审计证据         | 本索引 §9 归档索引                                                                               | `docs/audits/`（审计台账）· `docs/superpowers/specs/`（设计规格）· `docs/guides/reviews/`（评审归档）            |
| 维护文档本身                  | 本索引 §7（生命周期）· §8（季度巡检）                                                            | `pnpm doc:check` 的判据口径见 §8.6                                                                               |

---

## 7. 审计/整改/过程文件生命周期规则

> 针对 `docs/audits/` 下的整改跟踪文件及类似过程产物，统一以下处理规则：
> 台账的**周期性逐条复核**流程见 §8（季度巡检）。`docs/audits/` 目录可以**为空**
> （2026-09-03 那两份整改文件已全部闭环并按其生命周期删除过；今天目录里的那几份还没走完——
> 逐份还剩哪些条以各文件自己的状态图例为准，本文不抄清单也不记份数，
> 按 §7.2/§7.3 未闭环即**不得删除**），
> 新增审计文件时再建目录，不需要为「占位」保留空目录。

### 7.1 文件归宿

- **审计整改报告** → `docs/audits/`（单数复数统一用 **audits**）
- **Code Review 归档**（涉及可复用改进模式）→ 更新到 `docs/standards/` 对应章节（见 [13.9 优化点归档](standards/13-提交与-code-review.md#139-优化点归档强制对齐主规范-64)），过程性文件不长期保留
- **功能设计规格** → `docs/superpowers/specs/`

### 7.2 闭环判定

审计整改报告中的条目达到以下状态即为**闭环**，可删除文件：

| 状态      | 含义                           | 处理                                                |
| --------- | ------------------------------ | --------------------------------------------------- |
| ✅ 已整改 | 修复已提交并通过验证           | 无需保留过程记录（git history 已有）                |
| 📝 已记录 | 有意保留（附理由），不计划变更 | 同上                                                |
| ⬜ 待整改 | 仍有未处理事项                 | **不得删除**——要么先处理，要么转为 Issue 跟踪后删除 |

### 7.3 删除时机

- **全部闭环** → 直接从 `docs/audits/` 删除该文件。修复与决策历史已存于 git，无需长期保留过程文档。
- **有 ⬜ 待整改** → 保留文件作为跟踪记录；如需删除，先把未完成项转成 Issue 并链接后删除。
- **新增审计/整改文档** → 放入 `docs/audits/`，文件名以 `YYYY-MM-DD-` 为前缀（如 `2026-09-03-xxx.md`），并同批在 §9.1 审计台账索引补一行（否则索引里找不到它）。

### 7.4 目录命名约定

- `docs/` 下禁止出现仅差一个字母的相似目录（如 `audit` vs `audits`）。
- 目录名使用复数形式表"可容纳多份"语义：`audits`（不叫 `audit`）、`guides`（不叫 `guide`）。
- 新建目录前先在 `docs/README.md` 的文档体系总览中登记，避免产生孤儿目录。

---

## 8. 台账季度巡检流程

> 起因（ISSUE #323）：`docs/guides/PRODUCTION-GAPS.md` 这类「未竟事项台账」过去没有巡检机制
> ——条目完成了没人勾、条目过时了没人清、结论沉在 Issue 里没回流成文档。本节把它变成**可重复、
> 可核验**的流程：谁负责、检查什么、闭环后如何处理、以及由哪个命令验证文档一致性。

### 8.1 巡检对象

| 台账               | 路径                                                   | 性质                                                     |
| ------------------ | ------------------------------------------------------ | -------------------------------------------------------- |
| 生产级缺口清单     | [guides/PRODUCTION-GAPS.md](guides/PRODUCTION-GAPS.md) | 未竟事项台账（P0~P3），**长期保留**，逐条勾销            |
| 规范文档集索引     | 本文件（`docs/README.md`）                             | 索引/映射/裁决链，随规范修订同步                         |
| 审计整改报告       | `docs/audits/*.md`                                     | 过程文件，闭环后删除（见 §7）                            |
| 文档引用事实登记表 | [reference-facts.md](reference-facts.md)               | 硬编码值的单一事实映射，由 `pnpm doc:check` 动态核对     |
| 评审归档           | [guides/reviews/](guides/reviews/)                     | 一次性审查结论，历史快照                                 |
| 规范正文           | [standards/](standards/)（01~19 章）                   | 强制细则，随代码同步演进                                 |
| 产品需求文档       | [product/](product/)（README + 三篇）                  | 需求口径：状态词表随代码同步，防「文档说做了、代码没做」 |

> **不引入新的过程文件目录**：巡检结论写回上述**既有文件**（台账就地勾销 / 删除），
> 不新建 `docs/audits/2026-Qx-巡检.md` 之类的季度过程文件——那等于把问题换个地方沉底。

### 8.2 触发时机

- **常规**：每季度首月（1 / 4 / 7 / 10 月）第一个工作日，随「版本计划」Issue 一起排一轮。
- **触发式**（不等季度）：
  - 有新台账文件被创建时，创建者当轮先完成一次逐条复核；
  - 台账条目指向的代码/脚本被删除或改名时，当次提交内同步修正该条目；
  - `pnpm doc:check` 或结构检查报错指向某台账条目时，当即处理。
- **不引入 CI 定时任务**：本流程只建立人工流程与文档**判据**，自动化（如定时巡检流水线）另开任务。

### 8.3 责任人

| 角色                                                       | 职责                                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **台账所有者**（条目所属子系统的负责人）                   | 对自己名下条目给出「已完成 / 仍开放 / 已过时」判定，并提供**可核验证据**（命令输出或代码位置） |
| **当轮执行者**（季度首轮由「版本计划」Issue 的承接人担任） | 遍历 §8.1 全部台账逐条复核；产出差异表；就地修正文件；跑 §8.5 验证                             |
| **评审人**（PR reviewer）                                  | 核对差异表里的每条判定都有证据，不接受「看起来应该做了」这类无证据结论                         |

单人项目时三角色可重叠，但**证据要求不放松**：没有可核验证据的条目一律按「仍开放」保留。

### 8.4 检查什么（逐条判定规则）

对台账里**每一条**，必须落到下列三种状态之一，不允许「无标注的遗留项」：

| 判定       | 判据                                       | 动作                                                                                          |
| ---------- | ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| **已完成** | 能用命令 / 代码位置证明现状已满足条目诉求  | 勾掉（`[x]`）或改写为「已解决（证据）」；**修正条目里过期的事实**（命令、路径、行数、文件名） |
| **仍开放** | 现状确实不满足，且是本项目要做的           | 保留并**指向承接它的 Issue 编号**；无 Issue 的当场补开                                        |
| **已过时** | 触发条件已消失 / 前提被推翻 / 结论已不成立 | 改写成当前现状，或删除该条（在 PR 描述里说明删除理由）                                        |

**事实性漂移专项**（每次巡检必查，这是台账最容易烂的地方）：

- 命令类：`npm run` / `npx` 一律改为 `pnpm`（AGENTS 硬规则 1；`npm run test:e2e` → `pnpm test:e2e`）；
- 路径类：条目里的文件/脚本是否还在（`git ls-files` 或 `ls` 验证）；
- 数字类：行数、覆盖率、用例数是否与实测一致（重新跑一次，不沿用旧数字）；
- 状态类：条目说的「未做」是否其实已经在 `docs/standards/` 或 Issue 里闭环了（反向核对 §8.1 前两张表）。

### 8.5 闭环判据（巡检算不算做完）

一轮巡检**同时**满足以下全部条件才算闭环，否则整轮视为未完成：

1. §8.1 每份台账的**每条**都有 ✅ / 仍开放（带 Issue）/ 已过时 三态之一，PR 描述给出**差异表**（复核前 → 复核后 + 证据）；
2. 已闭环的 `docs/audits/` 文件按其自身生命周期处理完（删除或写明保留理由，见 §7.3）；
3. 台账中不再出现 `npm run` / `npx` 一类违反 AGENTS 硬规则 1 的命令；
4. `pnpm run doc:check` 通过——涉及 `docs/standards/**`、`docs/guides/**` 的改动属 `SCOPED_DOCS` 范围，裸值（exe 名 / splash / 端口）与失效路径都会被拦下；
5. `pnpm check` 零错误零警告；`node scripts/gates/check-file-structure.cjs` 通过；
6. **未引入新的过程文件目录或固定名过程文件**（讨论结论写回既有台账）。

### 8.6 由哪个脚本验证文档一致性

| 命令                                          | 验证什么                                                                                                                                                                                                                                                              | 何时跑                                                                                                                      |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `pnpm doc:check`                              | 文档里的硬编码值/路径与权威源（源码/配置）一致；新增规范文档未登记进 `SCOPED_DOCS` 或豁免名单即报错（ISSUE #316 守卫）                                                                                                                                                | **平台侧流水线**（`.cnb.yml` 的「文档引用与权威源一致」，ISSUE #1975 从 pre-commit 挪走，见 13 §13.5.17）；巡检收尾也可手跑 |
| `pnpm run doc:render -- --check`（本地自检）  | 只判不写：本机生成的 `docs/generated/**` 与编辑态源文档一致与否（落后 / 缺失 / 多余三个方向）。#3586 起镜像退出入库产物，平台侧「生成态文档与源同步」与本地 D0 配对判据一并退役 —— 没有入库的产物可比，这不再是任何一次提交的必经动作（沿革见 13 §13.5.5 / §13.5.19） | 本地想核对刚生成的原文时；不进提交门禁                                                                                      |
| `pnpm doc:render`                             | 把编辑态的占位符渲染成原文，产出本机 `docs/generated/`（`.gitignore` 收掉、不入库）；`--only <源>` 只生成点名那几份                                                                                                                                                   | 谁需要原文谁本地跑；不随提交走                                                                                              |
| `node scripts/gates/check-file-structure.cjs` | 结构/命名/注释流水硬规则（R1-R12 + R14，钩子标签见上），在 pre-commit 强制                                                                                                                                                                                            | **默认档不跑**：它在 D 组，注册表在场而执行时机由 `COMFY_HEAVY_GATES` 决定（13 §13.5.25）；本地要全套用 `pnpm check:all`    |
| `pnpm check`                                  | `pnpm run lint`（零警告，范围与规则面见 `oxlint.parity.config.mjs`）+ `tsc --noEmit`                                                                                                                                                                                  | **默认档不跑**：tsc / lint 在 A、B 两组，同上；平台侧在场哪几格以 `.cnb.yml` 的两份清单为准                                 |

> `doc:check` 的校验范围与豁免名单定义在 `scripts/docs/doc-facts.cjs`
> （`SCOPED_DOCS` / `SCOPED_DOC_DIRS` / `SCOPED_DOC_EXEMPTIONS`），
> 人类可读映射见 [reference-facts.md](reference-facts.md)。

### 8.7 巡检记录

不做季度过程文件。**历史结论靠 git history + 本条目的「上次巡检」标注**：

- `docs/guides/PRODUCTION-GAPS.md` 头部有「上次巡检：YYYY-MM-DD」行，每轮更新；
- 每轮的差异表写进当轮 PR 描述（复核前 → 复核后 + 证据），PR 合并即永久留档；
- 本轮（2026-09-10，ISSUE #323）为制度建立后的**第一次巡检**：
  - 修正 `PRODUCTION-GAPS.md` 的 `npm run test:e2e` → `pnpm test:e2e`（事实性漂移）；
  - 勾销/改写了 P0 两条（`parse_custom_nodes.py` + `src/generated/` 实为已解决；LLM `provider` 已收紧为 enum）、
    P2 一条（`errorSuggestion` 规则表已外置）、P3 一条（`model-library` 撞车确认为职责不同、不合并）；
  - 删除 `docs/audits/` 两份整改文件（条目全部闭环，按 §7.3 删除）。
- 本轮（2026-10-10，ISSUE #1611 阶段三）为**第二次巡检**：
  - P0 段四条卡在外部资源的缺口（更新 / 崩溃 / sourcemap / 签名）改写成
    「**等外部输入（等什么）**」——每条三样：现状到哪一步 → 等什么 → 拿到之后做什么；
  - 纠正一处**台账漂移**：阶段计划表把 P0 段记成「…/ 签名 / 自动备份」，
    实际是「CI / 更新 / 崩溃 / sourcemap / migrate / 签名」——备份是 P1 段的 **D6**，
    CI 那条反被表漏掉；
  - **D6 改写成「等一个决策，不是等外部输入」**，并逐条给出三种待拍口径的建议默认
    （备份时机 / 保留份数与落位 / 恢复入口），依据都对着机器事实而非偏好；
  - 顺带纠正 D6 原文里一处**运行时不存在**的方案：「复用 better-sqlite3 的在线
    `backup()`」——`better-sqlite3` 是 `devDependencies`，生产走 `@libsql/client`
    且它没有 `backup()`；热备份机制按实测改为 `VACUUM INTO`。
- 承接上一条（2026-10-10，同一 Issue）**D6 拍板并落地**：
  - 拍板口径是「**照建议默认**」——备份时机 / 保留份数与落位 / 恢复入口三条
    全部按上一轮给出的建议执行，无替换值；
  - 落地形态：`scripts/db/db-backup-core.mjs` 是**唯一实现**（备份走 `VACUUM INTO`、
    `integrity_check` 验证、按次命名 + 轮转最近 3 份、待恢复标记与换文件），
    启动链在起 Next 之前应用待恢复、`db-sync.mjs --force` 之前自动备份，
    设置页新增「备份与恢复」分区（登记恢复 → **下次启动生效**）；
  - 两条刻意不做的事写进了台账：恢复**不提供就地换文件**（运行期多进程持有该库）、
    换文件前**必先留退路**（那一步失败就不换）。
    差异表（复核前 → 复核后 + 证据）见该笔 PR 描述，PR 合并即永久留档。

---

## 9. 归档索引（审计台账 · 设计规格 · 评审归档）

> 三类都是**过程 / 归档文件**（不是强制细则，口径以现行规范与产品需求为准）：
> `docs/audits/` 的生命周期规则见 §7；设计规格是「当时怎么定的」留档；
> 评审归档是一次性审查的记录。本节点名逐篇，**不靠目录 `ls` 找**（§7.4 的「无孤儿目录」口径）。

### 9.1 审计台账（`docs/audits/`，10 篇）

| 台账                                                                                                          | 一句话                                                                                             |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [2026-10-12-architecture-risk-review.md](audits/2026-10-12-architecture-risk-review.md)                       | 架构风险与质量审查（risk-quality-reviewer）：风险网络图（同名 `.dot`）+ 逐条风险与验收判据         |
| [2026-10-16-hook-baseline-map.md](audits/2026-10-16-hook-baseline-map.md)                                     | 提交钩子基线地图（重构前的现状账）：`.githooks/pre-commit` 逐条解析 + 本机逐步耗时                 |
| [2026-10-21-timing-baseline-refs-volume.md](audits/2026-10-21-timing-baseline-refs-volume.md)                 | 耗时基线复测：开发盘与 CI 搬到 ReFS 之后（每个数带盘 / 冷热 / 并发前提）                           |
| [2026-11-01-no-unnecessary-condition-ledger.md](audits/2026-11-01-no-unnecessary-condition-ledger.md)         | `no-unnecessary-condition` 取证台账：逐条命中与可否消的取证                                        |
| [2026-11-04-oxlint-t1-burndown.md](audits/2026-11-04-oxlint-t1-burndown.md)                                   | **oxlint T1 语义规则清账台账（burn-down）**：规则 × 文件 × 处数 × 批次 × 状态（含 #6444 全规则档） |
| [2026-11-13-frontend-backend-startup-evaluation.md](audits/2026-11-13-frontend-backend-startup-evaluation.md) | 前后端启动是否该分开：评估（#3575），只评估不改行为                                                |
| [2026-12-03-ui-design-system-audit.md](audits/2026-12-03-ui-design-system-audit.md)                           | UI 设计规范审计：够不够、是不是最佳（#5742 / #5743 补齐）                                          |
| [2026-12-03-visual-regression-evaluation.md](audits/2026-12-03-visual-regression-evaluation.md)               | 视觉回归（VRT）在本仓的可行性：评估（#5843）                                                       |
| [2026-12-07-next-16-5-build-baseline.md](audits/2026-12-07-next-16-5-build-baseline.md)                       | Next 16.5.0 构建基线（本仓形态，本机实测）                                                         |
| [2026-12-11-text-tier-audit.md](audits/2026-12-11-text-tier-audit.md)                                         | 文字层级审计：正文提亮、灰只留辅助（ISSUE #6459）                                                  |

### 9.2 设计规格（`docs/superpowers/specs/`，5 篇）

| 规格                                                                                                                     | 一句话                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| [2026-08-24-wf-debug-mode-design.md](superpowers/specs/2026-08-24-wf-debug-mode-design.md)                               | 画布调试模式（渲染链路标签）设计                                 |
| [2026-09-21-unified-project-production-design.md](superpowers/specs/2026-09-21-unified-project-production-design.md)     | 统一项目与生产模型（画布 / 工坊 / 成片收敛）设计（提案）         |
| [2026-09-26-p3-phase2-executor-host-design.md](superpowers/specs/2026-09-26-p3-phase2-executor-host-design.md)           | P3 §5 第 2 期：ComfyUI 执行器迁出 Next 进程（executor-host.mjs） |
| [2026-11-27-multi-checkout-series-collaboration.md](superpowers/specs/2026-11-27-multi-checkout-series-collaboration.md) | 多检出共同制作动漫剧集：拓扑与口径（ISSUE #5206）                |
| [2026-11-28-code-driven-video-generation-design.md](superpowers/specs/2026-11-28-code-driven-video-generation-design.md) | 代码驱动视频生成（CodeFilm）：设计规格                           |

### 9.3 代码评审归档（`docs/guides/reviews/`，1 篇）

| 归档                                                                              | 一句话                                               |
| --------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [2026-08-30-canvasnode-review.md](guides/reviews/2026-08-30-canvasnode-review.md) | `CanvasNode.tsx` 外部审查 6+2 条的逐条核实结论与处置 |
