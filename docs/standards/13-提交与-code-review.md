## 13. 提交与 Code Review

> 规范落地靠流程保障。本章给出提交前自查、PR 描述、Review 重点维度的可执行清单。

### 13.1 提交前自查清单

提交前快速扫一遍，能拦住 80% 的问题：

- [ ] **反模式速查表**（见 [14](14-反模式速查表.md)）逐条对照，无命中
- [ ] 触碰**共享可变状态 / 终态状态列 / 轮询 / SSE 消费**的改动，已按 [8.9 有序性与并发写纪律](08-异步与副作用.md#89-有序性与并发写纪律) 逐条对照：终态写入条件更新、check-then-act 原子化或先占位、异步回调只读发起时快照、轮询带轮次令牌、SSE 消费全窗去重
- [ ] 触碰**业务唯一键 / 幂等写入**的改动：唯一性落在库层唯一约束并登记进 `tests/schema-uniqueness.test.ts` 的 `REQUIRED_UNIQUE_KEYS`；写入走单语句 upsert 或「先查后写 + 唯一冲突转业务 409」，并发路径按 [8.9 ②](08-异步与副作用.md#89-有序性与并发写纪律) 原子化（见 [1.10](01-架构与状态管理.md#110-数据层规范drizzle-orm--sqlite对齐主规范-23)）
- [ ] 工作区换行符为 **LF**（CRLF 文件在本次提交一并转 LF，禁止增量混用，见 [13.7](#137-换行符与提交噪声lf唯一出处)）
- [ ] `tsc --noEmit` 通过（类型检查零错误）- 跑门禁前先确认依赖在：`pnpm check:toolchain`；`node_modules` 缺失 = **先装**
      （`pnpm install --frozen-lockfile`，冷装约 8 分钟），**不是**「本机跑不了门禁」。
      禁止以此为由跳过本清单里任何一条，见 [13.6.3](#1363-环境里跑不到门禁不是结论--先-pnpm-install)
- [ ] `pnpm run lint` 零错误零警告（`--deny-warnings`；扫描范围与规则面见 `oxlint.parity.config.mjs` 顶部）；无 `set-state-in-effect` 违规（React 19，见 [8.6](08-异步与副作用.md#86-避免-useeffect-内-setstate-触发循环)）
- [ ] 新增/修改的组件有对应测试或手动验证记录
- [ ] **UI 改动**（改了用户看得见的界面）已附「改后真实运行」截图、并回帖到本次诉求那张 Issue（明暗两态各一张 / 局部 + 上下文），交付总结点出贴在哪张单 —— 详见 [13.12](ship-diagnosis-and-replies.md#1312-ui-改动改完要截图在诉求单里回复)；没贴 = 没交付完
- [ ] 无 `console.log` 遗留（生产代码；`LogProvider` 拦截的 `console` 除外）
- [ ] 无 `eslint-disable` 新增（确需禁用须单行 + 原因注释）
- [ ] 无 `any` / `as Record<string, any>` 新增（确需用 `unknown` + 类型守卫）
- [ ] 无单字母变量新增（循环索引 i/j/k、catch 参数 e、占位 _ 除外）
- [ ] 新写的逻辑确认过全库无等价实现；属通用能力的已落到地基（`src/lib/<domain>` / `core`）而非埋在 feature 目录，也没为「这次不一样」复制粘贴（见 [12.18](code-org-reuse-and-entrypoints.md#1218-复用优先写之前先查缺能力补地基不造第二轮子)）
- [ ] 同一串手工命令已经被敲过**第二次** ⇒ 已收成有名字的入口（`pnpm <动词>` / `scripts/*.mjs` / `tools/<分类>/*.ps1`），且入口只编排既有判定、不另立第二套结论，降档会被念出来（见 [12.20](code-org-reuse-and-entrypoints.md#1220-重复的手工流程收成有名字的入口能做成工具的就做成工具)）
- [ ] 这一轮里**换过判断方式**（原先那个命令/量具被实测推翻过）⇒ 正确的口径已写进规范可引用的那一节、「每次都要重做的判断」收成只读入口、错法本身当场立案 —— **不许只留在会话或代理的私有笔记里**（那是私有状态，下一个读者读不到；见 [12.20 第五种登记物](code-org-reuse-and-entrypoints.md#第五种要登记的东西方法型教训我刚换了一种判断方式)）
- [ ] 注释无作者 / 日期 / 版本流水，只写「当前代码的 Why」（见 [12.4](12-代码组织与文件结构.md#124-注释规范只写当前代码的-why)）
- [ ] 新增 / 改动的注释是**中文**（只有 `reference-facts` 登记的「纯 ASCII 模块」写英文；由 `node scripts/gates/check-comment-language.cjs` 在 pre-commit 的「注释语言硬闸」一步强制，见 [12.4.6](12-代码组织与文件结构.md#1246-注释语言一律中文只有纯-ascii-模块例外机器强制)）
- [ ] 用户可感知的变更已写入 `changelog.d/<日期>-<slug>.md` 碎片（内部重构/文档修订除外）——**不直接改 `CHANGELOG.md`**，见 [13.10.5](changelog-and-issue-workflow.md#13105-碎片化落地改-changelogd不改-changelogmd)
- [ ] 碎片名 / commit message 里那个 **ISSUE 号确实对应本次改动的诉求**（动手前读过那张单的正文）——号不对等于把改动挂到别人的账上，查那张单的人只会读到无关内容；**没有对应单时走 `0-<slug>.md`**，不许拿一个「看起来相关」的号凑，见 [13.10.8](changelog-and-issue-workflow.md#13108-issue-号是改动--诉求之间的唯一接线写错比不写更贵)
- [ ] 新组件 200 行以内；超过则已拆分（见 [4.1](04-组件设计.md#41-单一职责一个组件干一件事)）
- [ ] 列表/日志有内存上限（见 [2.1](02-性能规范.md#21-列表日志必须有上限)）
- [ ] 高频状态用 Zustand 而非 Context（见 [1.1](01-架构与状态管理.md#11-全局高频状态禁止用-react-context)）
- [ ] 图标用 `lucide-react`，无新增内联 SVG（装饰性除外）
- [ ] 可交互元素有 `aria-label`；模态/抽屉有焦点管理；**非原生元素（`div` / `li` / `span`）上的 `onClick` 有键等价物**（换原生可交互元素，或补 `simpleKeyHandler`；由 oxlint `jsx_a11y/click-events-have-key-events` + `jsx_a11y/no-static-element-interactions` 在 `pnpm lint` 中强制，见 [06 §6.11](06-无障碍访问-a11y.md#611-非原生元素上的点击必须有键等价物)）
- [ ] `jsx-a11y` 的规则没有被**悄悄**关掉，也没有**没人决定过**的规则（关一条 / 官方两份配置谁都没提到的非废弃规则，都要在 `scripts/gates/.a11y-rule-ledger.json` 登记「为什么 + 谁在守它」，由 `node scripts/gates/check-a11y-rules.cjs` 双核，见 [06](06-无障碍访问-a11y.md#612-jsx-a11y-的规则开关官方-recommended-全开方言逐条登记check-a11y-rulescjs)）
- [ ] 无 monkey-patch（`history.pushState` 等）→ 改用 `usePathname`（见 [8.4](08-异步与副作用.md#84-禁止-monkey-patch-全局-api)）
- [ ] 代码行为变更已同步文档（文档与代码同提交，见主规范 §9）
- [ ] 说「行为面跑过了」时，证据不是 `-t` 的那一屏绿 —— `-t` 没命中会**跑 0 条也退 0**，
      拿它当证据等于给「没测」发证书；先对「该看到几条」，对不上就换文件级那一档
      （见 [11.13.2](testing-vitest-patterns.md#11132--t-的绿不是证据先分清跑了-0-条和跑过且绿了)）
- [ ] Review 中发现的**可复用改进模式已归档**（见 [13.9](#139-优化点归档强制)）

### 13.2 Commit Message 规范

采用 [Conventional Commits](https://www.conventionalcommits.org/)：

```
<type>(<scope>): <subject>

<body>

<footer>
```

| type       | 含义                   |
| ---------- | ---------------------- |
| `feat`     | 新功能                 |
| `fix`      | 修复 bug               |
| `refactor` | 重构（不改变外部行为） |
| `perf`     | 性能优化               |
| `docs`     | 仅文档                 |
| `test`     | 新增/修改测试          |
| `chore`    | 构建/工具/依赖         |
| `style`    | 代码格式（不影响逻辑） |

示例：

```
feat(history): 任务详情支持下载 workflow.json

- 新增 downloadWorkflow 按钮（detail 头部）
- 空态说明工作流未暴露参数时引导文案
- 关联: #123
```

### 13.3 PR 描述模板

```markdown
## 变更说明

<!-- 一句话概括 + 关键变更点 -->

## 动机 / 关联 Issue

<!-- 为什么改、解决什么问题、关联 #issue -->

## 变更类型

- [ ] feat / [ ] fix / [ ] refactor / [ ] perf / [ ] docs

## 影响范围

<!-- 涉及哪些模块/页面；是否有 breaking change -->

## 验证方式

<!-- 手动测试步骤 / 新增测试 / 截图 -->
<!-- UI 改动：改后截图已回帖到诉求单 #N（贴哪些态、请核什么见 13.12），此处给出链接；非 UI 改动删掉本行 -->

## 自查

- [ ] tsc / eslint 通过
- [ ] 无 any / eslint-disable 新增
- [ ] a11y / 性能自查
```

### 13.4 Code Review 重点维度

Reviewer 按以下维度逐项检查，而非只"看能不能跑"：

| 维度              | 检查要点                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **正确性**        | 逻辑是否符合需求；边界/异常/空态是否处理；竞态是否防护                                                                                                                                                             |
| **并发与有序性**  | 终态写入是否条件更新（CAS）；check-then-act 是否原子化 / 先占位；异步回调是否只读发起时快照；轮询有无轮次令牌；SSE 消费有无全窗去重 —— 逐条对照 [8.9 有序性与并发写纪律](08-异步与副作用.md#89-有序性与并发写纪律) |
| **类型安全**      | 有无 `any`/不当 `as`；API 响应是否 Zod 校验                                                                                                                                                                        |
| **性能**          | 是否触发不必要重渲染；大列表是否虚拟滚动；动画是否用 transform/opacity                                                                                                                                             |
| **状态归属**      | 状态放对层（Zustand/tRPC/useState）；无双写/重复存储                                                                                                                                                               |
| **组件拆分**      | 单文件不超过 200 行；职责单一；子组件可独立测试                                                                                                                                                                    |
| **a11y**          | 可交互元素有 label；模态焦点管理；颜色对比度                                                                                                                                                                       |
| **样式一致性**    | 用 Design Token/语义色；图标用 lucide；无魔法值散落                                                                                                                                                                |
| **错误处理**      | 异步失败有 toast/降级；ErrorBoundary 隔离关键区域                                                                                                                                                                  |
| **测试**          | 关键逻辑有测试；行为断言而非实现细节                                                                                                                                                                               |
| **可读性**        | 命名清晰；注释只解释「当前 Why」、无作者/日期/版本流水；无内联 IIFE 逻辑；无单字母变量                                                                                                                             |
| **安全**          | 无敏感信息进埋点/日志；用户输入校验（前后端双重）；受保护 procedure 覆盖                                                                                                                                           |
| **React 19 lint** | 无 `set-state-in-effect` 违规；无文件级 eslint-disable 掩盖                                                                                                                                                        |
| **提交卫生**      | 换行符 LF 无增量混用；无 git-lfs 挂起残留；单 PR 单语义，无混入无关文件                                                                                                                                            |

### 13.5 CI 门禁（平台侧**已重新启用**）

**`.cnb.yml` 重新启用（跑在根组织自托管节点上，不参与核时计费）**（ISSUE #1959）。
门禁因此重新有两层：本地钩子 + 平台侧 `pull_request`。

> **为什么这次不被 160 核时约束卡住**：13.5.3 的全部推理建立在计费上
> （160 核时/月 ÷ 8 核 = 一个月约二十次 PR），而官方文档写明自托管 Runner
> 「构建脚本直接运行在宿主机上……`runner.cpus` 配置无效，**不参与核时计费**」。
> 前提被推翻，结论随之反转 —— 这是**一次完整的决策反转**（连同守卫与本文的
> 锚点句一起改），不是把一段 yaml 贴回来。代价从「核时」换成了「一台要自己
> 维护的 Windows 构建机」，形态差异见 13.5.3 那张对照表。
>
> **#1229 那次为什么不算反转**：那份配置顶层直接写 `stages:` / `jobs:`，
> 而 CNB 的形态是 `分支: { 事件: [流水线] }` —— **匹配不到任何事件**，
> 静默失效，比删掉还糟。`tests/no-platform-ci-config.test.ts` 从那以后就守着这件事，
> 这次反转之后它改守**形态**（顶层分支键 / `namespace: group` / 非空 `tags` /
> 两个事件键）与**登记**（`doc-facts` 与本文的锚点句必须同步跟上）——判据没撤，
> 换了个方向。
>
> **自托管不是「零成本」**：节点离线 / 被禁用 / 触发上限时，平台**会自动改派到
> 其他可用节点**，而这一档的「其他」就是计费的平台池 —— 最坏情况是悄悄花回核时
> 且不报错。所以 push 侧**不重跑全套**（全套是 PR 那条的事）；它不判「这次改动」，
> 判的是**合并后的树**（2026-10-28 起是「树级校验档」，见 `COMFYAPP_CI_PUSH_GATES`）。
>
> **一条从 #623 那次留下的判据（这次直接可用）**：`push` 侧的合并形态复核
> （`node scripts/gates/check-branch-guard.cjs --merge-commit`）**必须认得 Squash Merge**
> ——squash 落到 `master` 的提交只有 **1 个父**，与「本地直连主干提交」在拓扑上
> 同形。此前判据是「父提交数 > 1 才算合并」，后果是 `master` 的 push 复核**每一次
> 都是红的**（`611150b`…`8a9efb3` 全部命中），却一次真正的绕过都没抓到。现在判据是
> 「合并提交 **或** 提交信息带 PR 关联（平台 squash 时写下的 `PR-URL: #NNN`）」，
> 两者都不满足时**保守放行**（见 13.6.1）。

**现状（两层）**

| 层                    | 位置                                                                                          | 拦什么                                                                                                                                                                                                                                                                | 能绕过吗                                  |
| --------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 本地                  | `.githooks/pre-commit`（D0 形态前置档串行，A/B/C/D 四组并行；**默认档只跑 D0**，见 §13.5.25） | 分支守卫 + 形态前置那几条；tsc / eslint / 受影响用例 / 其余静态判据仍逐字在注册表里，由 `COMFY_HEAVY_GATES` 决定谁执行                                                                                                                                                | 只能 `--no-verify`（进历史，Review 可见） |
| 平台（push 保护）     | CNB **分支保护设置**                                                                          | `master` 的直接 push（放行 PR 合并）                                                                                                                                                                                                                                  | 需管理员改设置                            |
| 平台（代码判据）      | `.github/workflows/pr-gate.yml` → GitHub Actions                                              | 三格并行：`static-gates`（分支守卫 / 提交声明 / 库表结构 / 类型检查 / 静态判据 / `oxfmt` / `lib Node-only` / lint）/ `test-gates`（固定结构 + 受影响用例）/ `heavy-gates`（重档静态判据 + Tauri 壳）；失败 relay 由 `pr-failure-comment` 单 job 承担                  | 无（PR 必跑）                             |
| 平台（流水线）        | 仓库根 `.cnb.yml` → 质量门禁（平台池）                                                        | 唯一 PR 流水线 `质量门禁`：`stage 1 GitHub 镜像同步` → `stage 2 GA 判决回读`（直接轮询 GA run 结论，三态 fail-closed），`endStages` 失败立案；push 档只保留 `master` 镜像（平台池）。失败评论与 `pnpm ship --explain` 构成统一诊断入口（`docs/guides/ci-ga-flow.md`） | 源分支删入口（见 13.6.1 服务端那两条）    |
| 平台（push 树级判据） | `.github/workflows/master-gate.yml` → GitHub Actions                                          | `文档引用与权威源一致`（2026-11-06 起与 CNB push 档**并行**判，同一入口，见 `.github/workflows/master-gate.yml`）；`生成态文档与源同步` 那一格已随 `docs/generated/**` 退出入库产物而退役                                                                             | 无（镜像仓 master 每笔 push 必跑）        |

> **服务端形态重新有了调用方**：`scripts/gates/check-branch-guard.cjs` 的
> `--pr-check` / `--merge-commit` 由 `.github/workflows/pr-gate.yml`（前者）与
> `.cnb.yml` 的 push 流水线（后者）调用。它们从来不是「为 CI 准备的第二份判据」——
> `tests/check-branch-guard.test.ts` 用真仓库跑三种拓扑，与本地门槛共用同一份实现。
> 其中 `--merge-commit` 必须认得 squash，理由见上面那段。
>
> **`.cnb.yml` 的形态本身有判据**（`tests/no-platform-ci-config.test.ts`，在
> 提交门槛的固定清单里）：顶层必须是分支键 → 事件键、每条流水线声明
> 平台池标签 `cnb:arch:amd64`（`runner.tags` 非空、不写 `namespace: group`）、
> 必须挂 `pull_request` 与 `push` 两个事件。写错了都不会报错、只是静默不干该干的事，
> 所以必须由判据守。配置安全同在同一只读检查面（`pnpm check:ci-yaml` 与固定结构用例）：
> `.cnb.yml` 活动内容里出现本机用户目录路径或 `GIT_SSL_NO_VERIFY=true` 即判红。

```
本地提交前必须通过门槛的注册表（.githooks/pre-commit）。下面这份是「登记了什么、各自归
哪节」的索引，**不是「这次跑了哪几条」的凭证**：步骤行与 flag 的唯一出处是钩子里的
`run "<标签>" <命令>`，默认档只串行跑 D0 形态前置档，A/B/C/D 由 `COMFY_HEAVY_GATES`
决定谁执行（§13.5.25）。编排：D0 在前，其余四组并行——A=tsc、B=oxlint（标签 #4896 跟随执行器改名；平台格名 `ESLint 零警告` 是稳定标识，不改）、
C=受影响用例（它的执行者已不在本地，见下面那一行）、D=其余静态检查：
✅ node scripts/gates/check-branch-guard.cjs     # 不在 master 上直接提交（见 13.6）
✅ node scripts/gates/check-file-structure.cjs   # 命名/组织硬规则 R1-R12 + R5 硬闸（见 §12.6/§12.8/§12.11）
✅ node scripts/gates/check-ps1-consistency.mjs  # 跨平台动作对照表：.ps1⇄.mjs 两侧齐全、会静默失效的清单只定义一次、入口清单与磁盘/package.json 三向对齐（见 launch-and-build §9.5）
✅ node scripts/devtools/scripts-inventory.mjs --check # scripts 入口调用图盘点：无真实调用者且未登记为独立工具的脚本必须为零；按需召唤台账里登记的脚本算真实入口（见 §19.3）
✅ node scripts/gates/run-ast-gates.cjs --staged  # **AST 判据聚合档**：6 条判据（updater 纯净性 / 非空断言 / void 悬空 / TS 重复属性 / FormField 接线 / 点击键等价物）共享**一次解析**，省 ≈1.9s（见下 13.5.8.2「第四笔账」）。共享的是解析产物，遍历与判定各归各条；人的动作仍跑单条脚本
✅ node scripts/gates/check-title-bar-clearance.cjs --staged # 输入面跳过（见下 13.5.8.2）
✅ pnpm exec tsc --noEmit
✅ pnpm run lint
✅ node scripts/gates/check-ui-logic-separation.cjs   # 视图层 IO 硬闸（命中即阻断，见 17）
✅ node scripts/gates/check-passive-view-io.cjs --staged # 视图层「组件体自己取数」硬闸：众视图共用的提示级组件（徽标 / 图标 / 小标签）里调 `useTRPC()` / `useQuery(` / `use<X>Format()` / 裸 `fetch(` 即红（#5472；规范 17 §17.3.1）。`check-ui-logic-separation` 判的是「视图文件里出现取数」，判不到「组件体自己另开一条通道」
✅ node scripts/gates/check-write-origin-gate.cjs   # 写端点同源闸覆盖硬闸：带 POST/PUT/DELETE/PATCH 的 REST 路由必须过 `~/server/lib/same-origin` 的统一同源出口（#4723；跨站「简单请求」不经 preflight，鉴权在单用户模式不构成边界）
✅ node scripts/gates/check-read-side-effect-guard.cjs   # 重副作用 GET 闸门覆盖硬闸：会起子进程 / 对外发请求 / 全仓扫描的 `GET` 路由必须过 `~/server/lib/read-side-effect-guard` 的闸（跨站与「无 Origin 的 `<img>` / 导航」也拒、非回环拒、按端点限流）。写端点那两道闸按 HTTP 方法归类，GET 这一族是它们的盲区
✅ node scripts/gates/check-write-rate-limit.cjs   # 写端点限流覆盖硬闸：带 POST/PUT/DELETE/PATCH 的 REST 路由必须挂 `~/server/lib/rest-rate-limit` 的滑动窗口（或直接 `checkRateLimit`），或经同目录委托模块挂上；确实不该挂的在 `scripts/gates/.write-rate-limit-exempt.json` 登记带理由的豁免，台账双向对账（漏挂红、豁免留着不撤也红）。tRPC 侧的全量档挂在 `authedProcedure` 的 mutation 分支上，敏感操作另有更严的 `rateLimitedProcedure`
✅ node scripts/gates/check-server-bare-fetch.cjs   # 服务端出网收口硬闸：src/server、src/app/api 与声明服务端身份的 src/lib 模块内出现绕过 safeFetch 的裸 `fetch(` 即红（#4724；safeFetch 本体不在扫描面）
✅ node scripts/gates/check-changelog-fragments.cjs
✅ node scripts/gates/check-changelog-versions.cjs # 待发段落的**来源锚** ⇄ 条目归属：锚写歪了 / 解析不出提交 / 同一 ISSUE 号跨锚分裂（见 §13.10.6）
✅ node scripts/gates/check-gate-thresholds.cjs # 判据自身的数值 ⇄ 账：把 R5 的 900、函数长度 300 这类阈值**调松而不同批改 `scripts/gates/.gate-thresholds.json`** 即红（方向逐条记，见下 `scripts/gates/check-gate-thresholds.cjs` 文件头）
✅ node scripts/gates/check-coverage-subdomain-thresholds.cjs # 覆盖率门槛的**覆盖面**：`src/lib` 的每个子域都得有门槛桶、且整目录在 `coverage.include` 里；零覆盖率数据依赖，所以「新增子域该设门槛」不必等次日全量（ISSUE #5444，口径见 11 §11.7 末节 / 18 §18.6）
✅ node scripts/gates/check-env-contract.cjs # 环境变量三面一致：`src/env.js` 的 server/client ⇄ runtimeEnv 成对、每个键在 `.env.example` 有声明行、`src/**` 的 `NEXT_PUBLIC_*` 读取点在 client schema（ISSUE #5424，口径见脚本头）
✅ node scripts/gates/check-tracked-secrets.cjs --staged # 被跟踪的文字里的凭据形状：明文凭据进 `docs/**` / `.cnb.yml` / 夹具即红，只点名位置与形状、不回显内容，无基线无 `--allow`（见 launch-and-build.md §7.3 末节）
✅ node scripts/gates/check-tracked-hygiene.cjs # 被跟踪路径的提交物卫生：提交物卫生 未展开变量路径（`%VAR%` / `${...}` / `$NAME`）、非资产目录系统缓存 / 数据库二进制、非资产路径超 5MB 二进制即红；资产目录（public / docs / fixtures / blender assets / icons）不判
✅ node scripts/gates/check-ts-nocheck-ledger.cjs --staged # `@ts-nocheck` 台账双向对账：清单外新增 / 台账陈旧 / 条目没可读理由 各自红（口径见 `scripts/gates/check-ts-nocheck-ledger.cjs` 文件头）；`--staged` 只收窄消息面，陈旧那一向仍全量判
✅ node scripts/gates/check-exemption-expiry.mjs          # 挂账到期硬闸：react-doctor 逐字挂账条目缺 expiresOn / 格式错 / 已过期即红，并输出总数/缺到期/已过期读数（规范 §19.2 第 3 条 / §19.3）
✅ node scripts/gates/check-issue-refs.mjs --staged # 仓库内容不留 tracker 号（硬规则 34 / §13.13）：本次暂存的新增行里出现「`#` 紧跟数字」即红；全仓 `--all` 是每日档的读数档（不判红）
✅ node scripts/gates/check-test-boundary-mocks.cjs --staged # 测试只替外部边界（规范 11 §11.30）：暂存面每份测试的业务模块 `vi.mock` 目标计数不许增长，新增目标 / 计数变大即红；`--report` 只读存量趋势
✅ node scripts/gates/check-legacy-test-helpers.cjs --staged # 旧测试基建入口只减不增（规范 11 §11.29）：`tests/helpers` 的 db / render / trpc-msw / test-trpc 引用逐文件计数不许增长，新增文件带引用即红；`--report` 只读存量趋势
✅ node scripts/gates/check-doc-references.cjs # 文档引用与权威源一致（`pnpm doc:check`）：文档里的裸值 / 路径 / 命令与权威源一致，纯文本、零网络、0.3s（见 13 §13.5 的「文档引用与权威源一致」那一行）
✅ node scripts/docs/doc-lines.mjs --check --staged # 规范正文体量软预算：已有过提醒线（>800 行）的文档不得增长、新增 / 未过线文档超过 1000 行即红；`--check` 判定档只看暂存面（8047）
✅ node scripts/gates/check-import-alias.cjs --staged # import 别名只有一种前缀 `~`（R13，见 §12.8.0）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-app-port-vectors.cjs   # 端口推导跨语言一致性（见 launch-and-build §1.1）
✅ node scripts/gates/check-ui-primitives.cjs --staged # UI 基元复用棘轮（见 16 §16.2.3；`--staged` = 只碰了 `src/` 下的扫描根才扫，见下 13.5.8.2）
✅ node scripts/gates/check-overlay-z.cjs --staged # 浮层层级刻度硬闸（见 16 §16.2.5）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-theme-colors.cjs       # 主题色扫描**硬闸**：豁免（类型色例外 / 固定暗色清单）之外不得有未 token 化的写死色值（见 03 §3.6.1）
✅ node scripts/gates/brand-soft-surface-uses.cjs --staged # 品牌浅底用法**硬闸**：`bg-primary-soft/<n>` 这类调淡的品牌浅底任何文件都不许（当"面"用）；顶格的只许出现在登记过的记号文件里（见 03 §3.6.5）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/selection-tone-uses.cjs --staged # 选中态形状**硬闸**：选中态前缀后不许跟 `bg-primary*`（选中用框不用品牌底）；`bg-primary/N` 存量按文件挂账、只减不增（见 03 §3.6.6）
✅ node scripts/gates/check-comfyui-port-contract.cjs # ComfyUI 端口口径一致性（见 launch-and-build §5）
✅ node scripts/gates/check-inline-style.cjs --staged # 视图层不得动态注入 <style>（见 03 §3.5）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-cn-lost-classes.cjs --staged # `cn()` 静默丢类**硬闸**：`<Button>` 的 `className` 里同维度写了两个档时，尾风合并按冲突组留一个、另一个消失（见 16 §16.2.3.3）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-code-duplication.cjs --staged # 跨文件重复块硬闸（见 12 §12.12）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-function-length.cjs --staged # 函数长度硬闸 TS/TSX（见 12 §12.13）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-rust-function-length.cjs # 函数长度硬闸 Rust 壳（见 12 §12.13.1）
✅ node scripts/gates/check-infra-file-size.cjs --staged # 基础设施层文件长度**硬闸**：`scripts/**` 的 .cjs/.mjs 与 `tools/**` 的 .ps1，与 R5 同阈值同口径、另立一档（见 12 §12.8 R5 姊妹档）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-format.cjs --staged   # oxfmt 格式**硬闸**（无基线、无 `--update`）：执行者有两层 —— 本地 D 组这一档带 `--staged`，平台侧第二层是 GA `.github/workflows/pr-gate.yml` 的两格「oxfmt 格式」（`--changed` 改动面 ＋ 全量档）。红了当场 `pnpm exec oxfmt <它点名的文件>` —— **只点本次改的**，全库 `--write` 违 §13.7；改动面两档的扫描面 = 改动面 ∩ `GLOBS`（含 `md`/`json`）、不过 `IGNORE_GLOBS`，判据口径见 `scripts/gates/check-format.cjs` 文件头
✅ node scripts/gates/shell-gate.mjs               # 桌面壳门禁：**只在暂存命中 src-tauri 四类壳输入时**
   # 才做事 —— 有 .rs 改动就跑 `cargo test`（壳内全部 #[test] 唯一的执行者；条数随源码
   # 变动，不在文档里记账），并复用
   # `dev-launcher.mjs` 的 `shellStaleWarning` 把硬规则 5「改了壳必须重编」升成阻断（见 11 §11.10.4）
✅ node scripts/freshness/freshness-gate.mjs           # 每一档都有主（**三份同形的账**，见 11 §11.8）：
   # **全量 e2e**（`scripts/freshness/.e2e-freshness.json`）、**全量单测 + 覆盖率**
   # （`scripts/freshness/.full-suite-freshness.json`）、**产物级护栏**（`scripts/freshness/.artifact-freshness.json`）
   # —— 判「每一档都有一条新鲜度记录，且写清谁 / 什么时候 / 按哪条命令复核的」。
   # 三档**同形**（`track.dirty` 都非空，钩子重构 4）：口径是「当天动过这一档的输入面就
   # 必须今天自证，没动过以 `graceMs`（7 天）为宽限」；而三档**现在都登记着 `ciStage`**
   # ⇒ 本地这一层只打读数、不拦（撤掉的是「必须跑」，不是让读数可以假；清空某档的
   # `ciStage` 就回到拦截口径）。执行者在平台每日档，见 `scripts/gates/.on-demand-duties.json`。
   # e2e 那档吃的面 = `src/` / `e2e/` / `playwright.config.ts` / `next.config.js` / `pnpm-lock.yaml`；
   # 它以前按**本地日历日**判，于是只动 `.githooks/` 或文档的提交也欠一次全量 e2e（现场见 §11.8）。
   # 出路：跑一次（跑绿即记）/ `--skip "<理由>"`
   # （今天故意不跑）/ `--dirty "<理由>"`（这次改动不吃这一档）；账文件还没入库时只提醒、不阻断。
   # 判决面由 `FRESHNESS_TRACKS` **现算**（`trackScopes()`），不手抄档名清单。钩子里**不跑**这三档
   # （起 webServer / 十分钟量级），记账走各自的跑法脚本（见 `scripts/gates/.on-demand-duties.json`）。
   # 动手前想知道「今天欠哪几档」：`pnpm check:freshness`（只读、不阻断，见 §11.8）。
✅ node scripts/affected-tests/run-affected-tests.mjs       # C 组登记的那一步：结构守护固定清单 + 本次改动
   # 牵扯到的用例，一次 vite。**这一档的本地执行者已撤下**，现在跑它的是 `.cnb.yml` 的
   # `受影响用例` 那一格（同一个 `run-affected-tests.mjs`、同一条判决链，见 §13.5.25）；
   # 钩子里那一行留着不删，是因为入口形状由 `tests/affected-launch/` 下的用例钉着，
   # 删掉就没有第二处说「受影响用例从哪起」。
   # （固定清单唯一出处是 `affected-tests.mjs` 里的
   # FIXED_STRUCTURAL_TESTS，见下 13.5.8）。**启动这一步单独有脚本**：清单是位置参数，
   # 直接拼进 `pnpm exec vitest run $files` 会在 Windows 上顶穿 cmd.exe 的 8191 字符
   # 命令行上限 —— 表现是「组 C 红、一条用例没跑、原因是一行 GBK 乱码」。
   # 面大时它还会在起 vitest **之前**打一段读数（这次多大 / 哪一刀最值 / 拆开估算剩多少），
   # 那是「把大改动拆小」那条建议的执行者；**纯提示、不改变退出码**（见下 13.5.8.2 第七笔账）
✅ node scripts/gates/check-unreachable-imports.cjs --staged # 断链 import 硬闸（见 12 §12.7.1，ISSUE #5441）
✅ node scripts/gates/check-barrel-heavy-deps.cjs   # 入口静态图上不许有重依赖（见 12 §12.19 / 02 §2.9）
✅ node scripts/gates/check-reformat-only.cjs --staged  # 格式化提交与行为改动分离（见下 13.5.2；`--staged` = 面上没有源文件时跳过，ISSUE #1993）
✅ node scripts/gates/check-gate-flag-claims.cjs  # 翻闸删掉的 `--update` / `--strict` 不许还在被人教着跑（见下 13.5.16）
✅ node scripts/gates/check-dead-exports.cjs --staged # src/lib + src/trpc 零消费导出硬闸（见 12 §12.16）；`--staged` 见下 13.5.8.2
✅ node scripts/gates/check-production-reachability.mjs # 生产入口可达性：登记外仅测试 / story 可达的生产模块即红（见 19 §19.2 第 12 条；只读读数 `pnpm production:reachability`）
✅ node scripts/gates/check-ui-customizations.cjs  # ui/ 定制标记与台账（见 16 §16.8）
✅ node scripts/gates/check-visual-rhythm.cjs  # 间距挡位（离档值须登记角色，反向也判）+ 一屏一个实心主按钮（见 03 §3.14 / §3.15）
✅ node scripts/tw4/tw4-spacing-canonical.mjs --check --staged  # px 任意值 → spacing 倍数，只看暂存面；没碰 src 的 .ts/.tsx 就明说跳过（见 03 §3.14，ISSUE #5742）
✅ node scripts/devtools/storybook-check.mjs --changed # 故事枚举来源（cva 返回值 / 漏档）+ 组件覆盖率棘轮 + 故事面（见 16 §16.2.3.4 / §16.2.3.8）
✅ node scripts/gates/check-comment-language.cjs   # 注释语言硬闸：注释一律中文，只有「纯 ASCII 模块」例外（见 12 §12.4.6；§12.4.6 早写着它在钩子里报红，而它一直不在，ISSUE #1451 补齐）
✅ node scripts/gates/check-design-slop.cjs   # 视觉反模式：渐变文字硬 0；Tailwind 默认色板裸类按文件计数棘轮、只许降（见 03 §3.16.1，ISSUE #5788）
✅ node scripts/gates/check-motion-contract.cjs   # 动效挡位：档外时长 / 一次性曲线须登记角色（反向也判）；回弹硬 0；transition-all 按文件棘轮只许降（见 03 §3.17，ISSUE #5827）
✅ node scripts/gates/check-cp936-glyphs.cjs   # CP936 字形登记：会进 CI 日志的面里，没有 CP936 字形的字符必须已登记替代写法（否则它们在平台日志里各变成一个问号 —— 连「这一条过了」都认不出；见 `docs/guides/ci-node-image.md`）
✅ node scripts/gates/check-gate-executors.cjs     # 判据 ⇄ 执行者双向判据：判定型脚本无执行者即红（除非登记按需召唤台账）、报告型自称供 pre-commit 调用即红、而登记成**入口**的每一形（台账 `entrypoints`：脚本 + 那串旗标 + 执行者）必须在写明的执行者里真找得到那行命令 —— 同一脚本的两档在账上不许塌成一个（见下 13.5.12）
✅ node scripts/gates/check-gate-selftests.cjs     # 判据自身的回归保护：新门禁必须在 tests/ 下带正反样本自测；存量未引用脚本逐条登记在 scripts/gates/.gate-selftest-inventory.json（仅间接覆盖 / 无测试 + 理由）；读数 node scripts/gates/check-gate-selftests.cjs --report 可复算（见下 13.5.8）
✅ node scripts/gates/check-declaration-readers.cjs # 声明 ⇄ 读者索引：本仓库每一种「声明」（判据自称在跑 / 条件性 skip / 已知基线失败登记 / 环境归属 / 并发隔离 / 类型断言执行者 / 软断言语义 / 新鲜度档…）都必须答出「谁在读它 + 执行者在哪」——读者丢了、执行者从门禁链里被摘掉、索引自己静默降级，都红（见 11 §11.23）
✅ node scripts/gates/check-affected-readdir.cjs --staged # readdir 自扫声明对账：用例运行期用 readdir 遍历真实仓库子树（src/scripts/docs/tests…）做全树断言时，必须写 `// @affected-source <目录>/` 把它登记进受影响用例图（静态 import 看不见运行期遍历；只扫沙盒与「数仓库根清单」那一形刻意不判，见 13 §13.5.25 / 台账 E1，ISSUE 7181）
✅ node scripts/gates/check-gate-name-executors.mjs # 「PR 上跑什么」那份清单里的每个名字 ⇄ 执行者：清单里那几个名字**以注释形态留在 `.gates` 里**（停用形态与「换了执行者」形态机器分不出两者），「换了执行者」在配置里机器可读地登记一次（`COMFYAPP_CI_GATES_ELSEWHERE`，登记的是入口路径），双向核对「清单里每个名字都有执行者 / 登记的每个入口都真在执行面里 / 既不是停用也不是在跑的注释残留当场点名」（见下 13.5.8）
✅ node scripts/gates/check-on-demand-duties.cjs   # 「不进钩子」的按需档 ⇄ 执行者索引：每一行的机器事实仍在（新鲜度档键 / 门禁 run:false / 按需召唤条目，全部现算）+ 每一个机器事实都被登记（新增一档忘了登记 ⇒ 那一档谁都不判）（见 13.5.4）
✅ node scripts/gates/check-test-environment.cjs   # 用例的环境档：环境早退（绿但一条断言没跑）+ 目录档与文件头矛盾 + 冗余文件头（见 11 §11.17）
✅ node scripts/gates/check-soft-assertions.cjs    # 软断言（expect.soft）只许用在循环体里（一张清单逐项判）；落在循环外会把真正的原因吞掉（见 11 §11.18）
✅ node scripts/gates/check-test-concurrency.cjs  # 并发档位（it.concurrent）用在哪：不许与 expect.poll 同文件、且必须有隔离声明（见 11 §11.19）
✅ node scripts/gates/check-test-sleep.cjs        # 测试层裸 sleep 硬闸：`await new Promise(r => setTimeout(r, N))` 一处即阻断（正当形态逐站点声明 `sleep-ok`；见 11 §11.14）
✅ node scripts/gates/check-test-waitfor.cjs      # 测试层 `waitFor` 的边界：只有「等 DOM」与「假定时器窗口内」两种形态该留 `waitFor`，其余等值的一律 `expect.poll`（见 11 §11.14.3）
✅ node scripts/gates/check-test-single-clock.cjs # 测试层「一个用例一把时钟」硬闸：同一用例体内先真实时钟等待（`expect.poll` / `await waitFor`）再 `vi.useFakeTimers()`，或 `expect.poll` 落在假时钟窗口内 —— 命中即阻断（**硬闸**：两条规则实测存量 0，无基线、无 `--update`；不判挂载位置、不判跨 `describe` 的窗口归属；见 11 §11.14）
✅ node scripts/gates/check-test-it-each.cjs     # 参数化用例 `it.for` ⇄ `it.each`（**硬闸**：站点须为 0）；`it/test/describe.each` 一视同仁（本地同名 helper 不看、夹具字符串不算；见 11 §11.15.1）
✅ node scripts/gates/check-gate-repo-boilerplate.cjs # 门禁自测**别再手搓临时仓库样板**：`tmpdir()` + 从 `workdir` 拉判据脚本 + 没 import 共享件 —— 三条同时成立即红。用 `tests/helpers/gate-repo.ts` 的 `defineGateRepo`（见 11 §11.16.1）
✅ node scripts/gates/check-type-assertion-executor.cjs # 类型层断言（expectTypeOf/assertType）的执行者在场：站点必须在 tsconfig 的 include 面里 —— 它在 vitest 里没有牙，唯一执行者是 tsc（见 11 §11.20）
✅ node scripts/gates/check-annotate-consumer.cjs # `ctx.annotate` 的消费方在场：有站点就必须登记「谁读、怎么读」—— 它写下的注释只有失败时可见、JSON 报告里没有（见 11 §11.21）
✅ node scripts/gates/check-task-meta-consumer.cjs # `ctx.task.meta` 的消费方在场：它是唯一能从 CLI 那侧读到的通道，但门禁链没带 `--reporter=json` —— 有站点就必须登记「谁读、怎么读」（见 11 §11.22）
✅ node scripts/gates/check-test-todo.cjs        # `test.todo` 的消费方在场：退出码 0、不进失败计数，而门禁链只看退出码 —— 一份零成本、没人读的声明；有站点就必须登记「谁读、怎么读」（见 11 §11.24）
✅ node scripts/gates/check-skip-probe-readings.mjs # 「按环境跳过的那一组，得说得出为什么」：有 `firstRunnable(` 探测站点就必须配 `describeProbeMisses(` —— 机器上真没有（去装）与「有个同名的东西顶掉了它」（改探测）是两个下一动作完全不同的形态，暗下去时说不清是哪一种就红（见 11 §11.17）
✅ node scripts/gates/check-known-failed-stale.mjs  # 已知基线失败登记过期：登记项必须指向真实文件、且真的还红着（见 11 §11.12；清单为空时零耗时）
✅ node scripts/gates/known-failed-selftest-gate.mjs # 上一条的自证档执行者：**只在暂存命中这套机制
   # （登记表 / 判据本体 / 钩子接线）时**才做事，跑一次 `--self-test`（红侧 + 绿侧对照组）。
   # 上一条「清单为空 ⇒ 零耗时」是代价的正确取舍，但它留下的空档是「真跑那一档在干净仓库
   # 上从没被执行过、自证入口一个执行者都没有」（见 11 §11.12.1）
✅ node scripts/gates/check-deps-freshness.mjs --staged # 依赖新鲜度（ISSUE #1569）：远端改过库的
   # 版本而本地还停在旧的那套上 —— 只在**本次暂存动了依赖面**时判（否则退 0 零输出），
   # 判据自身不做网络请求，远端引用陈旧只打 [未校验]、不阻断（见下 13.5.13）
✅ node scripts/gates/check-allow-builds.cjs --staged # 依赖构建脚本 ⇄ allowBuilds 对账（AGENTS 硬规则 8）：
   # 每个已安装且带 preinstall/install/postinstall 的包都必须在 `pnpm-workspace.yaml` 的
   # `allowBuilds` 里有一条显式条目 —— `true`（批准）与 `false`（显式拒绝）都算回答过，
   # 漏答才红。反向（名单里有无脚本的条目）刻意不判。读不到扫描面判红、不静默放行。
   # `--staged` = 只在本次提交动了**依赖面**（`package.json` / `pnpm-lock.yaml` /
   # `pnpm-workspace.yaml`，取的是唯一出处 `scripts/lib/dependency-face.mjs` 的**声明子集**
   # `DEPENDENCY_DECLARATION_FILES`；整面含 `next.config.js` 的那份是 `DEPENDENCY_FACE_FILES`）时才扫全树，
   # 未命中打印「未触及依赖面」而不是冒充结论（见下 13.5.15）
✅ node scripts/gates/check-tsc-diagnostic-executors.cjs # 类型层声明 ⇄ 执行者（见下 13.5.14）：19 条 tsc 错
   # 落进 master 的共同根因是「声明（JSDoc / 类型注解）落后于实现」，而 tsc 那条判据缺的是
   # 「什么时候被敲」。本步不跑第二遍 tsc（合并前那一跳归 §13.6.2 的 check:base:batch），
   # 判的是那条判据自己的执行者：每条登记项的执行者在场 + 与声明 ⇄ 读者索引逐行同源 +
   # **声明行计数零增量**（新写一处就红，直到你回答「它谁在执行」）
✅ node scripts/gates/check-scripts-runtime-ratchet.cjs  # 公共运行时（`scripts/lib/` 那 8 个模块）的迁移棘轮：
   # 三条形态（直连 child_process / 裸 process.stdout.write / 自取 `process.argv.slice(2)`）的命中份数
   # **只降不增**（账 `scripts/gates/.scripts-runtime-ratchet-baseline.json`，`--update` 只许收紧、拒涨），
   # 且**迁移账之外的新脚本**再出现这三条形态即红（棘轮挡不住「删旧添新」的对穿）。
   # 口径只有一处出处（`scripts/lib/runtime-metrics.mjs`）；存量按域分**五批**推进，批次 / 风险 /
   # 周节奏 / 验收口径是政策（`scripts/lib/runtime-migration-batches.mjs`，不抄份数），份数与
   # 按域逐文件清单 `scripts/lib/runtime-migration-plan.md` 由 `--write-plan` 生成；
   # `--init` 只用于首次落地。`--report` 出进度（待迁移面 = 仍待迁 + 干净；已 import 公共层单列、可重叠不可相加；各形态「较上批」下降，
   # 上一批 = 基线的 `previous`）、`--json` 是机读读数档。
   # 纯文本扫 660 份脚本、实测 0.1s ⇒ 与同族棘轮同档（重档）
✅ node scripts/gates/check-scripts-typecheck.cjs  # 脚本档的类型层（见下 13.5.14.1）：主 tsconfig 的 include 里没有
   # `**/*.mjs`，于是**未被 import 的脚本**整个不在判决面上（实测 210 份里只在场 169 份）。
   # 这一档跑第二份配置（`tsconfig.scripts.json` = 全量 `**/*.mjs`）+ 判决面自证 + 按
   # `(文件, TS 码)` 记账的只降不升棘轮（账在 `scripts/gates/.scripts-typecheck-baseline.json`；
   # 现值由 `pnpm check:scripts-types -- --report` 现算，登记那一刻实测 310 处 / 29 份，
   # 之后由 #2589 按批往下清 —— 别在这里抄一个会过期的数）。
   # 本机实测 12.5–17.9s ⇒ 在重档（`COMFY_HEAVY_GATES` / 平台「重档静态判据」条目），与 A 组同档
✅ node scripts/gates/check-app-version.cjs        # 产品版本号三处同步（D7，ISSUE #1611）：package.json /
   # src-tauri/tauri.conf.json / src-tauri/Cargo.toml 三处逐字相等 + 形态合法（见 launch-and-build §7.1.1）。
   # 只判相等，刻意不判「该不该升」——那是发布判断
✅ node scripts/gates/check-test-inventory.cjs # 用例存量：磁盘上的 `*.test.ts(x)` ⇄ `vitest.config.ts`
   # 两个 project 的 `include` / `exclude` 给出的**收集面**。「一个档都没接住」（漏收）与
   # 「两个档都接住」（重叠）即阻断 —— 前者的失效方向是静默的：那份文件从此不在任何
   # project 的收集面上，却照样被 eslint / tsc 扫、照样进 PR diff，只是再也没人跑它。
   # 判据**不起 vite**（成本 < 1s），收集面从同一份配置离线算，与 `check-test-environment.cjs`
   # 共用解析件 `scripts/affected-tests/vitest-projects.cjs`；那一份刻意不判这两条（它判文件头与目录档
   # 有没有打架），这一份专判。已知边界：判不出「收了但零条用例」（整份 skip / 只剩类型导出）
   # —— 那一层归 `conditional-skip-registry` 与 `check-test-todo.cjs`（见 11 §11.27）
✅ node scripts/gates/check-a11y-rules.cjs         # jsx-a11y 的规则开关 ⇄ 判据（见 06 §6.12）：
   # 官方 recommended 集合全开（从插件自己的数据算，不手抄规则表）、本仓与官方默认的
   # 每一处不同都在 scripts/gates/.a11y-rule-ledger.json 登记（关掉一条 / 就地豁免一个文件，
   # 都要答出「为什么」+「谁在守它」）；**官方两份配置谁都没提到、又没被标记废弃的**
   # 规则也要有一笔裁决（开着、或登记为不开）—— 台账双向拦
✅ node scripts/gates/check-eslint-exemptions.cjs  # eslint 的**文件级豁免台账** ⇄ 真违例（见本文下面那一行注释）：
   # 只判「多登记」那一向 —— 台账里替某份文件关着一条规则，而那份文件现在**已经不含**该规则的
   # 命中，就是该从 `files` 里摘掉的陈旧豁免（那块台账自己的注释写着「何时可移除」，此前没有
   # 执行者）。「漏登记」（有命中而没登记）由 `pnpm run lint` 本体报，这里不立第二个执行者。
   # 取数用**规则本体**（同进程 eslint `Linter` + 内联 flat 配置，不是自写正则 —— 自写那把尺
   # 实测把 13 量成 42），读台账复用 `check-a11y-rules.cjs` 导出的 `loadEslintConfig()`。
   # ⚠️ **任何一份没判成 ⇒ 退 2（没结论）**，既不判红也不判绿：`verify` 的内联配置写成
   # eslintrc 形时它对每份文件都抛错，而朴素实现照样打「命中 0 处」= 「台账全部陈旧」
✅ node scripts/gates/check-oxlint-zero-rules.mjs # 已清零 oxlint 规则集防回潮（见下 13.5.32，ISSUE #3016）：
   # `ZERO_RULES` 在册清单（41 条）全仓 `--type-aware` 复扫判 0 命中，命中逐条列位置退 1；
   # 实测约 155s，只在重档付
✅ node scripts/gates/check-oxlint-zero-rules.mjs --staged # 同一清单的提交前置快检（ISSUE #3585 / #4884）：
   # 只扫本次暂存源码；#4884 起不挂 --type-aware（共享机上类型感知能到分钟级，实测同一对文件
   # >300s 撞预算、不带 15.1s），类型级规则由上一行的全仓档在推送前复算与平台侧判
```

#### 13.5.8 判据自测覆盖

新门禁必须带正反样本自测：`scripts/gates/check-gate-selftests.cjs` 在 pre-commit D 组（重档静态判据）扫描
`scripts/gates/**` 的 js/cjs/mjs，凡在 `tests/` 下按文件名 / 路径查不到引用的脚本，必须在
`scripts/gates/.gate-selftest-inventory.json` 登记状态（已有测试 / 仅间接覆盖 / 无测试）与理由，
否则判红。清单只收存量，新门禁不登记即红；读数
`node scripts/gates/check-gate-selftests.cjs --report` 可复算份数、有测试引用与清单在册。
判据自身的正反样本见 `tests/check-gate-selftests.test.ts`；豁免 / 台账、跳过 / 白名单、
失败路径这几类高风险门禁优先补直接自测。

> **本地钩子没接的判据**（`test:coverage` / `build` / E2E `@critical` / `db:push`）：
> 它们**不为每次 commit 服务**，但在平台侧 `.cnb.yml` 里有执行者（#1959 起）。
>
> **另有三条 2026-10-16 从钩子挪到平台侧**（`生成态文档与源同步` /
> `API 文档生成与自检` / `文档引用与权威源一致`）：前两条已先后退役（镜像不入库 / TypeDoc 链整体
> 删除，拆篇前的 13 §13.5 已把这些沿革剥离到 git 历史），**只剩 `文档引用与权威源一致`**。它判的是文档面引用一致，
> 挡不住代码回归，但纯文本、零网络、实测 0.3s ⇒ 已回到 **pre-commit 的 D0 形态前置档**，
> GA `master-gate.yml` 每笔 master push 再跑一份作第二层（见 13 §13.5 的「文档引用与权威源一致」那一行）。
> 本地仍然是「按需召唤」那一层（由人 @ 评审 NPC 唤起，或改动命中对应范围时手动跑，
> 逐条登记在 13.5.4）。**不要**把它们塞回每次 commit —— 那是本地提交速度的问题，
> 与平台侧有没有执行者是两件事。
> **R5 原来在这份名单里，现已接进钩子**（ISSUE #1404 加 `--strict` 棘轮；ISSUE #1811
> 基线归零后收成**硬闸**，`--strict` 一并删除，见上面清单与 13.5 的表）：
> 它当时的理由是「被拦下的动作要求拆分文件，不适合每次提交都挡一次」，而那一档挂着 11 个存量；
> 基线归零之后这条前提不再成立；而它当时连一个自动执行者都没有（#623 删掉平台侧、
> #1959 才重新启用），所以接进钩子是**唯一**能让它真跑起来的位置 —— 这条结论不因
> 平台侧回来而改变：钩子管的是「提交那一刻」。
> **`tw4-canonical-report` / `tw4-spacing-canonical` 也不在这份清单里，但它们「不进钩子」不再等于
> 「没人管」**（ISSUE #1451 要求 2，见下 13.5.12）：两者各带 `--check` 判定档
> （ISSUE #1811 的 tw4 项已把它们的基线删掉、翻成硬闸，候选数须为 0）。
> 其中 `tw4-spacing-canonical` 自 ISSUE #5742 起多了一档**暂存面形态**（`--check --staged`），
> 已接进 D0（见 03 §3.14，它判的是「这次提交自己写进来的那一行」）；全量档仍按需召唤，
> 与 `tw4-canonical-report` 一起登记在 `scripts/gates/.gate-executor-ledger.json` 里 ——
> 那份台账本身由 `check-gate-executors.cjs` 在 D 组强制，**登记了却其实有执行者**同样拦。

**平台侧仍需两步人工动作**：① 把 `master` 配成**保护分支**（禁直接 push + 要求 PR）。
**别用** `git create-branch-lock` —— 它锁整分支写入，会把 PR 合并一起拦死（见 13.6.1）；
② 根组织 / 组织设置 / 构建节点里把自托管节点**接入并启用**（标签要与
`.cnb.yml` 的 `runner.tags` 对得上，判据见 13.5.3.6）。

**规则**：

- **本地钩子清单**只在 `.githooks/pre-commit` 一处（上面那份清单就是全文）。
  `package.json` 里的单项脚本（`pnpm run typecheck` / `test:coverage` / `build` 等）
  是「本地怎么手动跑一遍全套」的入口；新增 / 修改门禁脚本时**同时**加进钩子。
  **平台侧 `.cnb.yml` 是另一份清单，不是这份的副本**：它跑的是「钩子不跑的那几档
  - 钩子跑的核心几档」，且两台机器的语义不同（钩子走 `--staged` 增量、平台侧走全量）。
    两份都要改的时候**逐条核对**，不要「照抄一份」——#1229 就是这么来的。
    **钩子由 `pnpm install` 自动接上**（`package.json` 的 postinstall →
    `scripts/install-git-hooks.mjs` 写 `core.hooksPath=.githooks`，幂等）；装了依赖但
    `git config core.hooksPath` 仍为空时手动执行一次即可。
- 任一步失败即阻断提交；紧急绕过用 `git commit --no-verify`（会留在历史上，慎用）。
- **一律 pnpm，禁止 npm/npx**（AGENTS.md 硬规则 1）：npm 在本项目解析 typescript
  别名链会崩溃（`Class extends value undefined`）。
- **E2E 用 `@critical` tag 圈定关键流程**：新增冒烟用例若属于「必须验证的主流程」，
  标题带上 `@critical`。PR 档（GA `pr-gate.yml` 的「关键 E2E」）跑
  `e2e-run.mjs --grep @critical` 子集；每日档的 `全量E2E` 跑不带 `--grep` 的**整档**
  （`@critical` 是它的子集）。同为 PR 档的 `生产构建与 bundle 预算` 先产出 `.next` 再起 E2E。
  本地快跑同样用 `pnpm test:e2e -- --grep=@critical`，按 `isWholeTrackRun` **不构成整档凭证**、不记整档账。
- **格式判据（现名 oxfmt）是硬闸，且两层都有执行者**：见 13 §13.5 与 `scripts/gates/check-format.cjs` 文件头（执行者、判面与旗标都在那份头注里）。
  它此前回到 `.githooks/pre-commit`（带 `--staged`，红了当场
  `pnpm exec oxfmt <点名的文件>`；因单条耗时膨胀已从串行 D0 移到 D 组，仍由 `COMFY_HEAVY_GATES=1`
  与平台重档执行），平台侧「oxfmt 格式」那一格判**改动面**（`--changed`）；
  「棘轮 + 基线」那一版早已随 ISSUE #1811 收尾作废（无 `--update`、无基线文件）。
- 新增含 postinstall 构建脚本的依赖，同步 `pnpm-workspace.yaml` 的 `allowBuilds`
  （AGENTS.md 硬规则 7），否则非交互 `pnpm install` 会 exit 1。
- 历史口径：`.github/workflows/ci.yml`（27 步）在 CNB 上**从未被触发过一次**，已删；
  `.cnb.yml` 经历过「跑起来过 → 按额度约束删除（#623）→ 被人贴回一份从不触发的
  （#1229，已删）→ 随自托管节点重新启用（#1959）」。**不要从历史版本复制门禁清单**
  —— 现役清单只看仓库根那份 `.cnb.yml`（它的形态由
  `tests/no-platform-ci-config.test.ts` 守着）。

- ⚠️ **单跑那一跑不是每日档的出勤**：单跑只回答「这一档现在过不过」，**不许**被读成「今天定时档已经跑过」；每日出勤看 `pnpm check:daily-attendance`。

#### 现行门禁速览与排障入口

原 §13.5 里按判据逐条展开的事故经过、逐次实测读数与门禁沿革已从规范正文剥离（需要追溯时查 git 历史中本次拆分前的版本）。现行规则按主题分篇：

- [CI 门禁与失败排查](ci-gates-and-troubleshooting.md)：本地钩子档位、平台 CI 拼图、镜像身份读数与常用排障命令。
- [上线诊断、CI 排障与回帖](ship-diagnosis-and-replies.md)：`pnpm ship --diagnose`、`--brief`、`--status` 与 UI 截图回帖纪律。

##### 13.5.3.4.1 镜像身份与自托管节点读数

自托管节点不自动声明镜像；唯一可追的是宿主 `docker pull` 钉下的标签与 digest，由 `scripts/ci/ci-image-identity.mjs` 通过 `COMFYAPP_NODE_IMAGE` / `COMFYAPP_NODE_IMAGE_DIGEST` 读数输出。未声明或标签漂移只给读数、不判红；声明与磁盘是否一致仍需人核对。

#### 13.5.25 本地钩子档位与降档口径

- 默认本地提交只串行跑 **D0 形态前置档**；A/B/C/D 四组由 `COMFY_HEAVY_GATES=1` 决定执行。
- D0 整组有总时长预算（中位 ≤ 60s、单次最高 ≤ 120s，窗口最近 10 次带 D0 组的记录），阈值与钩子散文同源；
  核对入口 `node scripts/gates/precommit-timing.mjs --d0-budget`（0 在预算内 / 1 超预算 / 2 没读数不算绿），
  `--report` 与 `pnpm gates:roi` 也会显示该读数。超出预算时优先把慢步骤移回 D 组或做增量，不放宽预算。
- pre-push 本地只跑轻档（`COMFY_PREMERGE_LIGHT=1`），重档在平台 PR 流水线与每日档；手动跑全套用 `pnpm check:premerge --full`，手动轻档用 `pnpm check:premerge --light`。
- 降档必须被逐组念出来，跳过 ≠ 通过；本地全量单测、覆盖率、E2E、构建整档不作为本机凭证。
- 本地只跑 D0 不等于 tsc / lint / 用例过了；本地可信增量入口是 `pnpm verify:changed`（按改动面串跑 format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例，不替代平台全套），可用 `pnpm ship --verify` 显式接在阶段 0 提交前（默认只念提示、不与 D0 叠加）。

##### 13.5.25.1 verify:changed 预算超时口径

- `pnpm verify:changed` 每档有墙钟预算（默认 180s，`COMFY_VERIFY_BUDGET_MS` 可调）；到点按「没跑起来」（退 2）收，不把超时读成通过。预算值非法同样退 2 并点名。

### 13.6 分支与合并策略

- 功能分支：`feat/<short-desc>`；修复分支：`fix/<issue-id>-<desc>`。
- 合并方式：优先 **Squash Merge**（保持主干线性、单 PR 单提交）；大型重构可 Rebase。
- 项目主分支为 **`master`**；禁止直接 push 或直接 commit 到 `master`；所有变更走 PR + Review。
- 「分支 → 提交 → push → PR → 等 CI → 绿了合并」统一走 `pnpm ship`。四条红线：显式动作不许被推断（`--merge` / `--close-issue` / `--clean-branch` / `--reap`）；终态只认 build 的 `data.status` 与 PR 的 `is_merged`；不另立判定、不 `--no-verify` / `--force` / `git add -A`；CI 红了先 `pnpm ship --diagnose` 再归因。
- 全托管 `pnpm ship --mode auto` 等价显式给出 `--merge --close-issue --clean-branch`；逐步确认用 `--mode confirm`；旗标与失败语义以 `scripts/ship/ship.mjs` 文件头及 `.qoder/skills/ship/SKILL.md` 为准。
- `pnpm ship` 默认只在阶段 0 念一行 `verify:changed` 提示；显式 `--verify` 才把 `scripts/devtools/verify-changed.mjs` 接在提交前（红 / 没跑起来按阶段 0 口径落码停手，不与 D0 预跑叠加）。
- 合并后验真以平台合并回执的 `mergeData.sha` 为准：对象没同步到本地（或回执没给 sha）落 `READOUT_MISSING`（退 5），不重复合并；平台 `is_merged=false` 或对象在而碎片不在仍判红。
- 关单时在单子内回帖「改动情况」（根因、改了什么、落地 PR 号与合并 sha、用例）；内容由执行者写，`ship` 不代写。

#### 13.6.1 master 只接受「分支开发 → PR → 合并」（机器强制）

- 三层防线：平台分支保护（禁止直接 push、放行 PR 合并）、本地 `.githooks/pre-commit` 的 `check-branch-guard.cjs`、平台 `.cnb.yml` 的服务端 `--pr-check` / `--merge-commit` 复核。
- 本地判据看父提交数：`master` 上 ≤ 1 个父提交即阻断直连；> 1 个父提交视为合并提交放行；取不到分支名（非 git / detached）放行并说明。
- 服务端形态必须认得 Squash Merge（落到 `master` 只有 1 个父提交，但提交信息带 `PR-URL: #NNN`）；两者都不满足时保守放行。
- 误提交到本地 `master`：`git branch feat/<描述>` → `git reset --hard origin/master` → `git checkout feat/<描述>` → 推送开 PR。
- 平台侧只能用分支保护设置，不能用分支锁（`create-branch-lock` 会把 PR 合并一起拦死）。

#### 13.6.2 master 基线可以带着硬闸红 —— 被拦先复算，别以为是自己改坏了

硬闸类判据没有存量基线；若 `master` 带着硬闸红，所有从它分出的提交都会被拦。先复算再怀疑自己：

```bash
node scripts/gates/base-check.mjs <钩子标签|脚本名|整条命令>
node scripts/gates/base-check.mjs --fetch "UI 基元复用棘轮"
node scripts/gates/base-check.mjs --json node scripts/gates/check-ui-primitives.cjs
node scripts/gates/base-check.mjs --merge-state <命令>
```

| 结论            | 含义                              | 动作                                                               |
| --------------- | --------------------------------- | ------------------------------------------------------------------ |
| `baseline-red`  | 干净基线同样命中                  | 挡路的就地修；不挡路的按 §11.12 登记；不许放宽判据或 `--no-verify` |
| `yours`         | 基线绿、本检出红                  | 修自己的代码，别动基线                                             |
| `current-green` | 本检出已不红                      | 无需复算                                                           |
| `inconclusive`  | 某一侧没跑出结论（命令/环境问题） | 先修前置再复算，不作为登记依据                                     |
| `load-flake`    | 两侧都因超时形态红                | 先隔离复跑定性，别照 `baseline-red` 登记                           |
| `merge-red`     | 本检出绿、合并态红                | 组合才现形的问题，留在自己分支修                                   |

「没跑起来」与「判据跑了且红」退码可能同形（Node 找不到模块也退 1），复算工具按输出指纹区分：目标不存在、没收集到用例、判据自己退 2 都要按提示修环境或命令，不能登记成基线红。

##### 13.6.2.1 「合并前的固定动作」是一条命令，不是三条纪律

合并前在干净快照上复算由 `pnpm check:premerge`（`scripts/gates/premerge-check.mjs`）统一编排：本地 pre-push 默认只跑轻档（`--light`），平台 PR 流水线跑重档；本地手动 `pnpm check:premerge --full` 可跑全套。降档时被跳过的组会逐组点名，不代表通过。

#### 13.6.3 「环境里跑不到门禁」不是结论 —— 先 pnpm install

`node_modules` 缺失、corepack/pnpm 占位文件、Node 版本不对都会让门禁退非零；先 `pnpm install --frozen-lockfile`（冷装约 8 分钟）并确认工具链版本，再复跑。不要把环境问题当成代码红或基线红。

#### 13.6.4 时间型判据在 CPU 高负载下容易误红 —— 先隔离复跑，别抬预算

共享机高负载时超时形态的失败先隔离复跑定性；钩子会对超时形态自动等负载回落并隔离复跑。禁止用抬高 `testTimeout` / `maxWorkers` 换绿；本地不要跑整档覆盖率或全量测试，重活交给 CI。

#### 13.6.5 「这条分支落地了没有」只认 PR 的 is_merged —— 三点 diff 与 branch -d 都不是判据

判断分支是否已落地只看 PR 的 `is_merged`（`pnpm ship --branches` 读同一事实）；`git branch -d` 失败或三点 diff 为空都不能证明已合并，删分支前先确认平台状态。

#### 13.6.5.1 「这枚 PR 还有没有内容」判的是平台算出来的差异

PR 是否还有可合并内容以平台计算出的差异为准，不看本地三点 diff，也不要单凭关联编号判断。

### 13.7 换行符与提交噪声（LF，唯一出处）

- **仓库统一 LF**（2026-08-27 起）。历史 CRLF 文件随下次改动一并转 LF，禁止增量混用（同一文件部分行 CRLF、部分 LF）。
- 本地提交用 `git -c core.autocrlf=false add`，避免 autocrlf 改写换行造成全文件 diff 噪声。
- 提交前检查：`git diff --stat` 若出现与功能无关的全文件变更，先核对换行符。

### 13.8 Windows git-lfs 提交（唯一出处）

Windows 环境提交时 git-lfs 可能挂起（`filter.lfs` 卡住）。统一加绕过参数：

```bash
git -c filter.lfs.process= -c filter.lfs.required=false -c filter.lfs.smudge= -c filter.lfs.clean= add -A
git -c filter.lfs.process= -c filter.lfs.required=false commit -m "type(scope): subject"
```

无 lfs 文件时亦可使用；避免无谓超时重试。

### 13.9 优化点归档（强制）

- Review/排查中发现**可复用的改进模式**（如某类性能瓶颈、某种错误处理套路）必须归档到本套文档，禁止只口头同步。
- 开发过程中沉淀的**工具、脚本、流程约定、规范缺口** likewise 必须归档（例如新的诊断脚本用法、换行符处理参数、CHANGELOG 维护方式），确保后续开发者能复用而不是重新踩坑。
- 归档时机：PR 合入前随代码一起提交（`docs` 类提交），保证"代码 + 规范"原子更新。
- 本节是**归档的唯一落点**（主规范 §6.4 只留指针，不再另存一份）。

已沉淀的可复用模式：

| 模式                       | 适用场景                                                                                                                                                                                        | 落地方案（范例）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 大组件拆分三件套           | 组件文件过大（>1000 行），混合编排、持久化、CRUD                                                                                                                                                | 持久化 effect 抽 `useProjectPersistence` hook；纯函数逻辑抽 `canvas-helpers.ts`；CRUD 状态与方法抽 `useProjectManager` hook；容器只保留编排与 JSX（范例：`ProjectCanvas.tsx` 拆分）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 多形态节点类型洞           | 节点 data 形态随 type 变化，遍历时需按类型分派                                                                                                                                                  | 必须用 discriminated union（`type` 字面量判别），禁止 `as unknown as` 双重断言；遍历先守卫窄化（`isCanvasNode`）再访问字段（范例：`canvas-types.ts` CanvasNodeType）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 节点 id 工厂               | 多处重复 `n_${Date.now()}_${random}` 生成节点 id                                                                                                                                                | 收敛为单一工厂 `makeNodeId()`，禁止散落内联生成（范例：`canvas-helpers.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| fitView 时序               | 依赖 setTimeout 魔法数字等待布局完成                                                                                                                                                            | 用 `onInit` / `requestAnimationFrame` 双保险，禁止裸 setTimeout（范例：`makeFitViewScheduler`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 渲染链路分组               | 调试标签平铺无层级，难以区分画布级/节点级模块                                                                                                                                                   | `RenderChainModule.scope` 字段区分 `canvas`（容器/编排/状态）与 `node`（节点渲染/工具），DebugChainFooter 按组分行渲染（范例：`DebugChainFooter.tsx` + 各 `*-render-chain.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 弱元数据回退推断           | 元数据由外部服务富化、该服务不可达时字段为空（ComfyUI 离线 → `workflowIO` 无 `type`），下游按类型分派的功能**静默退化**（控件变纯文本框、组合选择器整块消失），用户只看到「组件不见了」而不报错 | 分派函数对空类型做**分级回退**：先按 `defaultValue` 实际类型，再按名称/标签关键词推断；回退判据与 `inferDimensionGroup` 共用同一张名字表（中文标签 宽度/高度/比例/纵横 也认），避免「分组认得出、控件认不出」的错位（那条「DimensionControl 消失」回归的中文侧）。**关键约束**：回退出的数值控件**不许造默认值**——`defaultValue` 缺失时 `defaultInputValues` 不下发该键，否则 ComfyUI 离线时静默下发一个猜出的数字会污染出图结果（与在线状态得到不同 payload，即「结果不一致」）。根上把 `type`/`defaultValue` 在**保存 IO 映射时**用图内字面量固化进库（`persistEnrichedWorkflowIO`，离线可用、不依赖 object_info），GET 时把存档值当兜底基线，富化链路查不到该节点也不退化成 `*`。回退逻辑是纯函数，**必须有单测锁定**，否则极易在下一次类型重构中静默回归（范例：`workflow-io.ts` 的 `inferControlFromName` + `defaultInputValues` + `inferDimensionGroup`，测试见 `workflow-io.test.ts` / `workflow-detail-io.test.ts`） |
| exhaustive-deps 三分类处置 | 清理 `react/exhaustive-deps` 时机械地照规则加减依赖，导致副作用被放大或功能回归                                                                                                                 | 先判定属于哪一类再动手：**真缺失**（补上，往往顺带修复潜在 bug——fitView effect 缺 `nodes.length` 会让异步填充的画布永不 fit）、**不必要依赖**（模块级导出 / setState 等恒定引用，直接移除）、**规则静态盲区**（「重算触发器」「按 id 触发」这类无法被静态推断的意图，逐处 `eslint-disable-next-line` 并写明理由，禁止文件级 disable）。补依赖前一律先判断「该依赖每次渲染是否为新引用」（范例：`WorkflowEditorInner.tsx` fitView effect、`GlobalStepLogPanel.tsx` cachedIds）                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 不稳引用自激循环           | `useQuery` / `useMutation` 的返回值放进 effect 依赖数组（含依赖它们的 `useCallback`），而该 effect 里又做写动作（mutation / refetch）                                                           | 「挂载时跑一次」的 effect 依赖数组收成 `[]`，最新一份实现收进 ref（赋值写在另一个 effect 里，不写渲染期）；effect 在**零交互下持续打请求**是这类缺陷的特征，单测不重渲染时看不见，回归测试须 `rerender()` 数轮断言请求计数不增长（范例：`use-model-library.ts` / `use-model-folder-config.ts` / `use-workflow-library.ts`，判据与实测见 [08 §8.5.1](08-异步与副作用.md#851-依赖写全的反面不稳引用会把跑一次变成每次渲染都跑issue-1803)）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 规则关闭后的失效指令回收   | 为消除某类告警而在配置层关闭规则后，代码里原有的行内 `eslint-disable` 变成「未使用的 disable 指令」，在 `reportUnusedDisableDirectives` 下又是一批新告警                                        | 关闭规则与回收失效指令必须**成对进行**：改完配置立刻 `eslint --fix`，否则只是把告警从一类搬到另一类（范例：关闭 `@next/next/no-img-element` 后回收 8 处失效 disable）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### 13.10 CHANGELOG 记录规范

完整规则已拆为分篇，主章只保留导航：

- [CHANGELOG 与诉求单工作流](changelog-and-issue-workflow.md)：原 §13.10.1–§13.10.12（该记/不该记、碎片落地、段落锚、先立案、领取与建单）。
- [上线诊断、CI 排障与回帖](ship-diagnosis-and-replies.md)：原 §13.10.13–§13.10.18（`--diagnose`、`--brief`、`--comment` 等）。

### 13.11 随手改与 TODO 记录规范

浏览、修改代码时，如果发现不符合本规范、可优化或设计不合理的地方：

1. **5 分钟内能顺手修**的（命名、单字母变量、注释 Why、简单重复代码、失效禁用指令、
   类型收紧等）：直接改，与当前改动一起提交。
2. **超出现有 PR 范围、需要单独设计或改动较大**的：必须留下记录，禁止「先堆债再说」。

#### 13.11.1 记录方式

- **代码内 TODO**：在问题最近的位置加 `// TODO: <原因> · <建议方案或指向的 issue/文档>`。
  - ❌ `// TODO: fix`（无原因、无方案）
  - ✅ `// TODO: 该循环 O(n²)，节点数 >500 时卡顿；建议改为 Map 索引`
- **文档归档**：可复用的模式、工具链约定、规范缺口，归档到本套文档或主规范
  （见 [13.9](#139-优化点归档强制)）。
- **Issue / 任务单**：涉及跨模块、需要排期的，建 issue 并在 TODO 中引用编号。

#### 13.11.2 Review 时的债务拦截

Reviewer 在 Code Review 中发现未记录的新债务时，应要求：

- 要么顺手修；
- 要么在该 PR 内留下 TODO / issue；
- 要么明确说明为什么现在不能修（并入
  [13.4 Code Review 重点维度](#134-code-review-重点维度) 的可维护性检查）。

---

### 13.12 UI 改动：改完要截图、在诉求单里回复

UI 改动（明暗两态各一张 / 局部 + 上下文）的截图、回帖位置与交付核验规则详见 [上线诊断、CI 排障与回帖](ship-diagnosis-and-replies.md) 中的 §13.12。

### 13.13 仓库内容不留 tracker 引用：结论落文档，单只作临时存放

（硬规则见 AGENTS 第 34 条；执行者 `scripts/gates/check-issue-refs.mjs`。）

**政策**：仓库内容里不出现 tracker 引用 —— 代码注释、文档正文、配置注释、判红消息、用例注释，
一律不写 `#` 紧跟编号的形态（裸号、`ISSUE` 前缀、`PR` 前缀同罪）。**要记录就写进文档或就地写清；
单只作临时存放**，不作为知识的最终落点。

### 为什么这是一条规范，不是文风

1. **本仓的 issue 与 PR 共用一条编号序列**。一个号写在仓库里，读者无法从字面判断它指哪一类；
   按号去翻，可能翻到的是另一种对象、或什么都翻不到（号被删、被改标题、平台改面）。
   于是那句话在仓库里变成**无法复核**的断言 —— 它比"没写出处"更坏，因为它给了一个假的出处。
2. **判据会把修法寄存出去**。最坏的一形是判红的消息只写一句"修法见 ISSUE …"，
   而规范正文通篇没有那个词：站在终端前的人拿不到任何可执行信息，只能去开 tracker。
   判据的价值在于现场可读，指针不是价值。
3. **号会漂，结论不会**。真正需要长期成立的是"为什么这么判、换成另一种写法会怎样"，
   那些内容写进文档就永远在场；写进单里，它就随单的可见性、标题、状态一起腐化。

### 替代写法（三选一，按内容性质）

| 你想留的东西                       | 留法                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------- |
| 一个结论 / 一次取舍的理由          | **就地写清**：写在这段代码或这一节文档里，说得出"为什么不是另一种写法" |
| 一条更长的口径                     | 写进规范正文，引用时用**节号锚点**（如本节、§13.13），不用 tracker 号  |
| 确需溯源（哪一次现场、哪一轮复核） | 写**日期 + 标题或文件名**（"2026-12-14 那次令牌面实测"），不写号       |

### 存量与历史面

- **存量约 2.7 万处不批量重写**：政策只堵新增，谁碰到那一行谁顺手改。批量抹会让评审不可读，
  也把"政策上线"变成一次没有指代对象的大 diff。
- **历史面不抹**：`changelog.d/**` 与 `CHANGELOG-archive.md` 是一份份"当时说了什么"的记录，
  改掉其中的号等于伪造历史 ⇒ 执行者对这两类落点**只列读数、不判红**。
- 新写碎片：文件名用**日期前缀**（`2026-12-14-<slug>.md`，命名判据两种前缀都收），正文不写号。

### 执行者与三态

`node scripts/gates/check-issue-refs.mjs [--staged | --base | --all]`

- `1` = 本次**新增的行**里出现 tracker 引用（逐条点名 `文件:行`）；`src/server/mcp/**` 例外：工具名 /
  描述 / instructions 会原样外发给 AI 客户端，改动任一文件即整文件扫（存量旧号同样判红）；
- `0` = 没有；`--all` 走**读数档**（列存量不判红）；
- `2` = 改动面取不到（非 git 检出 / `git diff` 失败）⇒ 判据没跑成，**不冒充"都干净"**
  （与 §13.6.2 的 fail-closed 口径同一条）。

只看新增行有两个理由，缺一不可：**指代明确**（我没碰那一行，不该被这次提交判红）与
**代价可控**（纯文本、零网络、零子进程）。`src/server/mcp/**` 是唯一刻意的例外 —— 那里的字符串
直接进 AI 客户端的工具清单，一条旧号也等于给模型一个假出处。

需要豁免时**逐行**显式标记 `issue-refs:allow` 并写原因（判据自己的用例与规范正文都要能引用反例
才测得动、讲得清）；不做整文件、整目录豁免。

### 为什么这一版不查平台

上一版会拿每个号去问平台"这是单还是 PR"，据此判"拿 PR 号当单引"。它被两条实测否掉了：

1. **抓不到最初那个病灶**：现场那句是裸写号，而裸号在仓库约定里两种对象都合法 ——
   一律判"裸号须是单"，在一次真实改动里就造出十几处误报。**误报会把真违规淹掉**，
   这条与 §11.25 反对"抬基线换安静"是同一件事。
2. **它跑不完**：全仓 1,788 个独立号 × 每号两次同步 CLI 调用（冷启动）≈ 二十分钟，
   而它在流水线里的预算是读数格的五分钟 —— **判据跑不完，就等于没有判据**。

而在新政策下"号对不对"已经不是问题：**这里不该有号**。于是取数路径、三态折码、取数上限、
读数旗标一并删除，判据回到一句能自证的话。审计存量是一次动作（跑 `--all` 看数），
不是一条常驻判据。

### 本地怎么验

```text
node scripts/gates/check-issue-refs.mjs --staged     # 提交前自查（暂存的新增行）
node scripts/gates/check-issue-refs.mjs              # 默认档：与基线的行级差异
node scripts/gates/check-issue-refs.mjs --all        # 存量读数（不判红）
pnpm exec vitest run tests/check-issue-refs.test.ts  # 判据自检（零网络，含"不许问平台"的计数断言）
```

### 工具侧（已落地的部分）

PR 标题**原样**落进 squash 提交信息 —— `ship-platform.mjs` 的合并调用不再追加编号尾数，
所以 git 历史里不再出现 tracker 号（此前那枚 `(#PR号)` 尾数是 ship 自己拼的，不是平台加的；
而它与 issue 号共用编号空间，`ship-close.mjs` 里早就记着这条歧义）。
关单因此**必须显式 `--close-issue`**：标题里没有认领形态可推定，没点名时念「这一格没有对象，
要关请点名」（推定通道与剥历史尾数的判据都保留，主干上的旧提交仍需保护 —— 见 §13.10.9 末段）。
CHANGELOG 碎片文件名改用日期前缀（命名判据两种前缀都收，存量不批量改名 —— 见 §13.10.5）。

**仍未证实的一格，写在这里而不是写成结论**：标题不带号之后，平台时间线是否还会记
「引用了当前合并请求」这一事件 —— 本仓现有取数口验证不了（`cnb issues` 没有事件 / 时间线子命令，
`list-issue-comments` 回 0 条也不含系统事件）。若它在某次人工核对中确认失效，退路是**由单侧留痕**：
关单评论里已经写了落地 sha，补一句 PR 号即可（那属 tracker 侧，不受本政策约束）。
