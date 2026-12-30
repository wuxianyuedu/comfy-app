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
      禁止以此为由跳过本清单里任何一条，见 [13.6.3](#1363-环境里跑不到门禁不是结论--先-pnpm-installissue-1568)
- [ ] `pnpm run lint` 零错误零警告（`--deny-warnings`；扫描范围与规则面见 `oxlint.parity.config.mjs` 顶部）；无 `set-state-in-effect` 违规（React 19，见 [8.6](08-异步与副作用.md#86-避免-useeffect-内-setstate-触发循环)）
- [ ] 新增/修改的组件有对应测试或手动验证记录
- [ ] **UI 改动**（改了用户看得见的界面）已附「改后真实运行」截图、并回帖到本次诉求那张 Issue（明暗两态各一张 / 局部 + 上下文），交付总结点出贴在哪张单 —— 详见 [13.12](#1312-ui-改动改完要截图在诉求单里回复issue-3630)；没贴 = 没交付完
- [ ] 无 `console.log` 遗留（生产代码；`LogProvider` 拦截的 `console` 除外）
- [ ] 无 `eslint-disable` 新增（确需禁用须单行 + 原因注释）
- [ ] 无 `any` / `as Record<string, any>` 新增（确需用 `unknown` + 类型守卫）
- [ ] 无单字母变量新增（循环索引 i/j/k、catch 参数 e、占位 _ 除外）
- [ ] 新写的逻辑确认过全库无等价实现；属通用能力的已落到地基（`src/lib/<domain>` / `core`）而非埋在 feature 目录，也没为「这次不一样」复制粘贴（见 [12.18](12-代码组织与文件结构.md#1218-复用优先写之前先查缺能力补地基不造第二轮子)）
- [ ] 同一串手工命令已经被敲过**第二次** ⇒ 已收成有名字的入口（`pnpm <动词>` / `scripts/*.mjs` / `tools/<分类>/*.ps1`），且入口只编排既有判定、不另立第二套结论，降档会被念出来（见 [12.20](12-代码组织与文件结构.md#1220-重复的手工流程收成有名字的入口能做成工具的就做成工具)）
- [ ] 这一轮里**换过判断方式**（原先那个命令/量具被实测推翻过）⇒ 正确的口径已写进规范可引用的那一节、「每次都要重做的判断」收成只读入口、错法本身当场立案 —— **不许只留在会话或代理的私有笔记里**（那是私有状态，下一个读者读不到；见 [12.20 第五种登记物](12-代码组织与文件结构.md#第五种要登记的东西方法型教训我刚换了一种判断方式)）
- [ ] 注释无作者 / 日期 / 版本流水，只写「当前代码的 Why」（见 [12.4](12-代码组织与文件结构.md#124-注释规范只写当前代码的-why)）
- [ ] 新增 / 改动的注释是**中文**（只有 `reference-facts` 登记的「纯 ASCII 模块」写英文；由 `node scripts/gates/check-comment-language.cjs` 在 pre-commit 的「注释语言硬闸」一步强制，见 [12.4.6](12-代码组织与文件结构.md#1246-注释语言一律中文只有纯-ascii-模块例外issue-678机器强制)）
- [ ] 用户可感知的变更已写入 `changelog.d/<日期>-<slug>.md` 碎片（内部重构/文档修订除外）——**不直接改 `CHANGELOG.md`**，见 [13.10.5](#13105-碎片化落地改-changelogd不改-changelogmd)
- [ ] 碎片名 / commit message 里那个 **ISSUE 号确实对应本次改动的诉求**（动手前读过那张单的正文）——号不对等于把改动挂到别人的账上，查那张单的人只会读到无关内容；**没有对应单时走 `0-<slug>.md`**，不许拿一个「看起来相关」的号凑，见 [13.10.8](#13108-issue-号是改动--诉求之间的唯一接线写错比不写更贵issue-1693)
- [ ] 新组件 200 行以内；超过则已拆分（见 [4.1](04-组件设计.md#41-单一职责一个组件干一件事)）
- [ ] 列表/日志有内存上限（见 [2.1](02-性能规范.md#21-列表日志必须有上限)）
- [ ] 高频状态用 Zustand 而非 Context（见 [1.1](01-架构与状态管理.md#11-全局高频状态禁止用-react-context)）
- [ ] 图标用 `lucide-react`，无新增内联 SVG（装饰性除外）
- [ ] 可交互元素有 `aria-label`；模态/抽屉有焦点管理；**非原生元素（`div` / `li` / `span`）上的 `onClick` 有键等价物**（换原生可交互元素，或补 `simpleKeyHandler`；由 `node scripts/gates/check-click-keyboard.cjs` 在 pre-commit 强制，见 [06 §6.11](06-无障碍访问-a11y.md#611-非原生元素上的点击必须有键等价物check-click-keyboardcjs)）
- [ ] `jsx-a11y` 的规则没有被**悄悄**关掉，也没有**没人决定过**的规则（关一条 / 官方两份配置谁都没提到的非废弃规则，都要在 `scripts/gates/.a11y-rule-ledger.json` 登记「为什么 + 谁在守它」，由 `node scripts/gates/check-a11y-rules.cjs` 双核，见 [06](06-无障碍访问-a11y.md#612-jsx-a11y-的规则开关官方-recommended-全开方言逐条登记check-a11y-rulescjs)）
- [ ] 无 monkey-patch（`history.pushState` 等）→ 改用 `usePathname`（见 [8.4](08-异步与副作用.md#84-禁止-monkey-patch-全局-api)）
- [ ] 代码行为变更已同步文档（文档与代码同提交，见主规范 §9）
- [ ] 说「行为面跑过了」时，证据不是 `-t` 的那一屏绿 —— `-t` 没命中会**跑 0 条也退 0**，
      拿它当证据等于给「没测」发证书；先对「该看到几条」，对不上就换文件级那一档
      （见 [11.13.2](11-测试与可观测性.md#11132--t-的绿不是证据先分清跑了-0-条和跑过且绿了)）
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

| 层                    | 位置                                                                                          | 拦什么                                                                                                                                                                                              | 能绕过吗                                  |
| --------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 本地                  | `.githooks/pre-commit`（D0 形态前置档串行，A/B/C/D 四组并行；**默认档只跑 D0**，见 §13.5.25） | 分支守卫 + 形态前置那几条；tsc / eslint / 受影响用例 / 其余静态判据仍逐字在注册表里，由 `COMFY_HEAVY_GATES` 决定谁执行                                                                              | 只能 `--no-verify`（进历史，Review 可见） |
| 平台（push 保护）     | CNB **分支保护设置**                                                                          | `master` 的直接 push（放行 PR 合并）                                                                                                                                                                | 需管理员改设置                            |
| 平台（代码判据）      | `.github/workflows/pr-gate.yml` → GitHub Actions                                              | 分支守卫 / 提交声明核对 / 同步数据库表结构 / 类型检查 / 十四格静态判据 / `oxfmt 格式` / `lib Node-only 声明` / 重档静态判据（2026-11-05 起这些格从 CNB 整格搬来，见 §13.5.33）                      | 无（PR 必跑）                             |
| 平台（流水线）        | 仓库根 `.cnb.yml` → 自托管节点（标签 `win`）                                                  | **平台读数**（镜像身份 / 工作区复用读数 / 缓存槽读数 / 环境前提）+ **判决**（`GA 回调结论回读` 站内读 GA 送回的 status）+ `master` 合并形态复核；镜像推送与派发在**平台池**那条流水线（§13.5.33.2） | 源分支删入口（见 13.6.1 服务端那两条）    |
| 平台（push 树级判据） | `.github/workflows/master-gate.yml` → GitHub Actions                                          | `文档引用与权威源一致`（2026-11-06 起与 CNB push 档**并行**判，同一入口，见 §13.5.34）；`生成态文档与源同步` 那一格已随 `docs/generated/**` 退出入库产物于 #3586 退役                               | 无（镜像仓 master 每笔 push 必跑）        |

> **服务端形态重新有了调用方**：`scripts/gates/check-branch-guard.cjs` 的
> `--pr-check` / `--merge-commit` 由 `.github/workflows/pr-gate.yml`（前者）与
> `.cnb.yml` 的 push 流水线（后者）调用。它们从来不是「为 CI 准备的第二份判据」——
> `tests/check-branch-guard.test.ts` 用真仓库跑三种拓扑，与本地门槛共用同一份实现。
> 其中 `--merge-commit` 必须认得 squash，理由见上面那段。
>
> **`.cnb.yml` 的形态本身有判据**（`tests/no-platform-ci-config.test.ts`，在
> 提交门槛的固定清单里）：顶层必须是分支键 → 事件键（#1229 的根因）、必须有
> `runner.namespace: group` 与非空 `tags`（漏掉会静默回落到计费的平台池）、
> 必须挂 `pull_request` 与 `push` 两个事件。写错了都不会报错、只是静默不干该干的事，
> 所以必须由判据守。

```
本地提交前必须通过门槛的注册表（.githooks/pre-commit）。下面这份是「登记了什么、各自归
哪节」的索引，**不是「这次跑了哪几条」的凭证**：步骤行与 flag 的唯一出处是钩子里的
`run "<标签>" <命令>`，默认档只串行跑 D0 形态前置档，A/B/C/D 由 `COMFY_HEAVY_GATES`
决定谁执行（§13.5.25）。编排：D0 在前，其余四组并行——A=tsc、B=oxlint（标签 #4896 跟随执行器改名；平台格名 `ESLint 零警告` 是稳定标识，不改）、
C=受影响用例（它的执行者已不在本地，见下面那一行）、D=其余静态检查：
✅ node scripts/gates/check-branch-guard.cjs     # 不在 master 上直接提交（见 13.6）
✅ node scripts/gates/check-file-structure.cjs   # 命名/组织硬规则 R1-R12 + R5 硬闸（见 §12.6/§12.8/§12.11）
✅ node scripts/gates/check-ps1-consistency.mjs  # 跨平台动作对照表：.ps1⇄.mjs 两侧齐全、会静默失效的清单只定义一次、入口清单与磁盘/package.json 三向对齐（见 launch-and-build §9.5）
✅ node scripts/gates/run-ast-gates.cjs --staged  # **AST 判据聚合档**：6 条判据（updater 纯净性 / 非空断言 / void 悬空 / TS 重复属性 / FormField 接线 / 点击键等价物）共享**一次解析**，省 ≈1.9s（见下 13.5.8.2「第四笔账」）。共享的是解析产物，遍历与判定各归各条；人的动作仍跑单条脚本
✅ node scripts/gates/check-title-bar-clearance.cjs --staged # 输入面跳过（见下 13.5.8.2）
✅ pnpm exec tsc --noEmit
✅ pnpm run lint
✅ node scripts/gates/check-ui-logic-separation.cjs   # 视图层 IO 硬闸（命中即阻断，见 17）
✅ node scripts/gates/check-passive-view-io.cjs --staged # 视图层「组件体自己取数」硬闸：众视图共用的提示级组件（徽标 / 图标 / 小标签）里调 `useTRPC()` / `useQuery(` / `use<X>Format()` / 裸 `fetch(` 即红（#5472；规范 17 §17.3.1）。`check-ui-logic-separation` 判的是「视图文件里出现取数」，判不到「组件体自己另开一条通道」
✅ node scripts/gates/check-write-origin-gate.cjs   # 写端点同源闸覆盖硬闸：带 POST/PUT/DELETE/PATCH 的 REST 路由必须过 `~/server/lib/same-origin` 的统一同源出口（#4723；跨站「简单请求」不经 preflight，鉴权在单用户模式不构成边界）
✅ node scripts/gates/check-write-rate-limit.cjs   # 写端点限流覆盖硬闸：带 POST/PUT/DELETE/PATCH 的 REST 路由必须挂 `~/server/lib/rest-rate-limit` 的滑动窗口（或直接 `checkRateLimit`），或经同目录委托模块挂上；确实不该挂的在 `scripts/gates/.write-rate-limit-exempt.json` 登记带理由的豁免，台账双向对账（漏挂红、豁免留着不撤也红）。tRPC 侧的全量档挂在 `authedProcedure` 的 mutation 分支上，敏感操作另有更严的 `rateLimitedProcedure`
✅ node scripts/gates/check-server-bare-fetch.cjs   # 服务端出网收口硬闸：src/server、src/app/api 与声明服务端身份的 src/lib 模块内出现绕过 safeFetch 的裸 `fetch(` 即红（#4724；safeFetch 本体不在扫描面）
✅ node scripts/gates/check-changelog-fragments.cjs
✅ node scripts/gates/check-changelog-versions.cjs # 待发段落的**来源锚** ⇄ 条目归属：锚写歪了 / 解析不出提交 / 同一 ISSUE 号跨锚分裂（见 §13.10.6）
✅ node scripts/gates/check-gate-thresholds.cjs # 判据自身的数值 ⇄ 账：把 R5 的 900、函数长度 300 这类阈值**调松而不同批改 `scripts/gates/.gate-thresholds.json`** 即红（方向逐条记，见下 §13.5.26）
✅ node scripts/gates/check-coverage-subdomain-thresholds.cjs # 覆盖率门槛的**覆盖面**：`src/lib` 的每个子域都得有门槛桶、且整目录在 `coverage.include` 里；零覆盖率数据依赖，所以「新增子域该设门槛」不必等次日全量（ISSUE #5444，口径见 11 §11.7 末节 / 18 §18.6）
✅ node scripts/gates/check-env-contract.cjs # 环境变量三面一致：`src/env.js` 的 server/client ⇄ runtimeEnv 成对、每个键在 `.env.example` 有声明行、`src/**` 的 `NEXT_PUBLIC_*` 读取点在 client schema（ISSUE #5424，口径见脚本头）
✅ node scripts/gates/check-tracked-secrets.cjs --staged # 被跟踪的文字里的凭据形状：明文凭据进 `docs/**` / `.cnb.yml` / 夹具即红，只点名位置与形状、不回显内容，无基线无 `--allow`（见 launch-and-build.md §7.3 末节）
✅ node scripts/gates/check-ts-nocheck-ledger.cjs --staged # `@ts-nocheck` 台账双向对账：清单外新增 / 台账陈旧 / 条目没可读理由 各自红（ISSUE #5445，口径见 §13.5.14.2）；`--staged` 只收窄消息面，陈旧那一向仍全量判
✅ node scripts/gates/check-issue-refs.mjs --staged # 仓库内容不留 tracker 号（硬规则 34 / §13.13）：本次暂存的新增行里出现「`#` 紧跟数字」即红；全仓 `--all` 是每日档的读数档（不判红）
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
✅ node scripts/gates/check-format.cjs --staged   # oxfmt 格式**硬闸**（无基线、无 `--update`）：2026-10-29 起回到 D0（见 13.5.1.1，ISSUE #2610）。红了当场 `pnpm exec oxfmt <它点名的文件>` —— **只点本次改的**，全库 `--write` 违 §13.7；平台侧「oxfmt 格式」那一格 2026-11-05 起由 GA `pr-gate.yml` 跑 `--changed`（改动面 ∩ `GLOBS`，ISSUE #2979 起 `GLOBS` 含 mjs/cjs、不过 `IGNORE_GLOBS`；ISSUE #6737 起再含 `md`/`json`，见 13.5.1.0）作第二层，`--staged` 见下 13.5.8.2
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
   # `ciStage` 就回到拦截口径）。执行者在平台每日档，见 §13.5.4 那张表。
   # e2e 那档吃的面 = `src/` / `e2e/` / `playwright.config.ts` / `next.config.js` / `pnpm-lock.yaml`；
   # 它以前按**本地日历日**判，于是只动 `.githooks/` 或文档的提交也欠一次全量 e2e（现场见 §11.8）。
   # 出路：跑一次（跑绿即记）/ `--skip "<理由>"`
   # （今天故意不跑）/ `--dirty "<理由>"`（这次改动不吃这一档）；账文件还没入库时只提醒、不阻断。
   # 判决面由 `FRESHNESS_TRACKS` **现算**（`trackScopes()`），不手抄档名清单。钩子里**不跑**这三档
   # （起 webServer / 十分钟量级），记账走各自的跑法脚本（见 §13.5.4 那张「谁在什么时候跑它」表）。
   # 动手前想知道「今天欠哪几档」：`pnpm check:freshness`（只读、不阻断，见 §11.8）。
✅ node scripts/affected-tests/run-affected-tests.mjs       # C 组登记的那一步：结构守护固定清单 + 本次改动
   # 牵扯到的用例，一次 vite。**这一档的本地执行者已撤下**，现在跑它的是 `.cnb.yml` 的
   # `受影响用例` 那一格（同一个 `run-affected-tests.mjs`、同一条判决链，见 §13.5.25）；
   # 钩子里那一行留着不删，是因为入口形状由 `tests/hook-affected-launch.test.ts` 钉着，
   # 删掉就没有第二处说「受影响用例从哪起」。
   # （固定清单唯一出处是 `affected-tests.mjs` 里的
   # FIXED_STRUCTURAL_TESTS，见下 13.5.8）。**启动这一步单独有脚本**：清单是位置参数，
   # 直接拼进 `pnpm exec vitest run $files` 会在 Windows 上顶穿 cmd.exe 的 8191 字符
   # 命令行上限 —— 表现是「组 C 红、一条用例没跑、原因是一行 GBK 乱码」。
   # 面大时它还会在起 vitest **之前**打一段读数（这次多大 / 哪一刀最值 / 拆开估算剩多少），
   # 那是「把大改动拆小」那条建议的执行者；**纯提示、不改变退出码**（见下 13.5.8.2 第七笔账）
✅ node scripts/gates/check-circular-deps.cjs --staged # 模块循环依赖硬闸（见 12 §12.7）；`--staged` 见下 13.5.8.2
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
✅ node scripts/gates/check-cp936-glyphs.cjs   # CP936 字形登记：会进 CI 日志的面里，没有 CP936 字形的字符必须已登记替代写法（否则它们在平台日志里各变成一个问号 —— 连「这一条过了」都认不出；见 13 §13.5.3.5）
✅ node scripts/gates/check-gate-executors.cjs     # 判据 ⇄ 执行者双向判据：判定型脚本无执行者即红（除非登记按需召唤台账）、报告型自称供 pre-commit 调用即红、而登记成**入口**的每一形（台账 `entrypoints`：脚本 + 那串旗标 + 执行者）必须在写明的执行者里真找得到那行命令 —— 同一脚本的两档在账上不许塌成一个（见下 13.5.12）
✅ node scripts/gates/check-declaration-readers.cjs # 声明 ⇄ 读者索引：本仓库每一种「声明」（判据自称在跑 / 条件性 skip / 已知基线失败登记 / 环境归属 / 并发隔离 / 类型断言执行者 / 软断言语义 / 新鲜度档…）都必须答出「谁在读它 + 执行者在哪」——读者丢了、执行者从门禁链里被摘掉、索引自己静默降级，都红（见 11 §11.23）
✅ node scripts/gates/check-affected-readdir.cjs --staged # readdir 自扫声明对账：用例运行期用 readdir 遍历真实仓库子树（src/scripts/docs/tests…）做全树断言时，必须写 `// @affected-source <目录>/` 把它登记进受影响用例图（静态 import 看不见运行期遍历；只扫沙盒与「数仓库根清单」那一形刻意不判，见 13 §13.5.8 / 台账 E1，ISSUE 7181）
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
   # `pnpm-workspace.yaml`，清单 import 自 `dependency-face.mjs` 的导出）时才扫全树，
   # 未命中打印「未触及依赖面」而不是冒充结论（见下 13.5.15）
✅ node scripts/gates/check-tsc-diagnostic-executors.cjs # 类型层声明 ⇄ 执行者（见下 13.5.14）：19 条 tsc 错
   # 落进 master 的共同根因是「声明（JSDoc / 类型注解）落后于实现」，而 tsc 那条判据缺的是
   # 「什么时候被敲」。本步不跑第二遍 tsc（合并前那一跳归 §13.6.2 的 check:base:batch），
   # 判的是那条判据自己的执行者：每条登记项的执行者在场 + 与声明 ⇄ 读者索引逐行同源 +
   # **声明行计数零增量**（新写一处就红，直到你回答「它谁在执行」）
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
✅ node scripts/gates/check-eslint-exemptions.cjs  # eslint 的**文件级豁免台账** ⇄ 真违例（见本文 §13.5.31，ISSUE #2607 第 3 条）：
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

> **本地钩子没接的判据**（`test:coverage` / `build` / E2E `@critical` / `db:push`）：
> 它们**不为每次 commit 服务**，但在平台侧 `.cnb.yml` 里有执行者（#1959 起）。
>
> **另有三条 2026-10-16 从钩子挪到平台侧**（`生成态文档与源同步` /
> `API 文档生成与自检` / `文档引用与权威源一致`；其中第一条已随 #3586 退役）——
> 它们判的是**文档与文档生成物**，
> 挡不住任何一次代码回归，而 `check-docs-api.cjs` 只要真做事就是**数十秒级**
> （这一族秒数在本仓只有**一份出处**，带取法与量具：见 §13.5.17 —— 不往各处抄现价，
> 抄一份就会漂第二次，而账面一条红都不会出现）。判据一字未改，
> 挪的只是执行者；平台侧那三步见 §13.5.17。
> ⚠️ **2026-11-05 其中 `API 文档生成与自检` 再降一档到每日**（ISSUE #2537：新面 98%
> 触发率、中位 40.9s、占 30.6%）：PR/合并侧不再即时判，最晚次日 01:37 暴露，窗口 ≤24h
> （见 §13.5.23 第五处）。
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
  标题带上 `@critical`。⚠️ **这个 tag 现在不再决定平台侧跑什么**（2026-10-19）：
  PR 那一条流水线上的 `E2E 关键流程` 整格撤到了每日档（`每日全量E2E` 跑不带 `--grep` 的
  **整档**，`@critical` 是它的子集），原因与那条实测红写在 §13.5.23 末节。
  tag 本身仍然有用：它圈的是「人本地要快跑一遍时跑哪几条」（`pnpm test:e2e -- --grep=@critical`），
  而它按 `isWholeTrackRun` **不构成整档凭证**、不记账。
- **格式判据（现名 oxfmt）是硬闸，且两层都有执行者**：见下面 13.5.1 / 13.5.1.1。
  它 2026-10-29 起回到 `.githooks/pre-commit` 的 D0（带 `--staged`，红了当场
  `pnpm exec oxfmt <点名的文件>`），平台侧「oxfmt 格式」那一格判**改动面**（`--changed`）；
  「棘轮 + 基线」那一版早已随 ISSUE #1811 收尾作废（无 `--update`、无基线文件）。
- 新增含 postinstall 构建脚本的依赖，同步 `pnpm-workspace.yaml` 的 `allowBuilds`
  （AGENTS.md 硬规则 7），否则非交互 `pnpm install` 会 exit 1。
- 历史口径：`.github/workflows/ci.yml`（27 步）在 CNB 上**从未被触发过一次**，已删；
  `.cnb.yml` 经历过「跑起来过 → 按额度约束删除（#623）→ 被人贴回一份从不触发的
  （#1229，已删）→ 随自托管节点重新启用（#1959）」。**不要从历史版本复制门禁清单**
  —— 现役清单只看仓库根那份 `.cnb.yml`（它的形态由
  `tests/no-platform-ci-config.test.ts` 守着）。

#### 13.5.1 oxfmt 格式判据（ISSUE #575 第 9 项 / #1811 收尾翻硬闸）

`format:check` 是**唯一长期没有纳入门禁**的既有质量命令。原因很实在：全库
**576 个文件**未过 prettier，一次性 `--write` 会产生与本次改动无关的全文件 diff
（违反 [13.7](#137-换行符与提交噪声lf唯一出处)，评审无法从 diff 里看出改了什么）。
但「等基线整改完再接入」的代价是**每个新文件都可以带着任意格式进来**，存量只增
不减，那一天永远不会到。

判据因此**先**改为「基线 + 只许下降」（`scripts/gates/check-format.cjs`，与重复块 /
函数长度 / 文件行数 / 环依赖同口径）；存量清零之后（ISSUE #1811 收尾）**再翻成硬闸**：

| 情形                                                                                   | 结果                                                     |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 未过 oxfmt 的文件（无论新增还是原本干净后被弄脏；判据对象随 #2541 的格式化器迁移而换） | **阻断**（硬闸：命中即退 1）                             |
| `--update` / `--strict`                                                                | **不存在**（翻闸时删掉，只留 `--report` 作清零后的自证） |

**为什么清零后必须翻闸**：棘轮的两个动作这时候都无事可做（`--update` 无余地、
`--strict` 恒绿），留下的却是一条「手改那份 JSON 就能把新违规登记成已知存量」的通道
—— 硬闸类本来没有那个中间态（§13.6.2 的两类对照）。

##### 13.5.1.0 判面含 `.md` / `.json`，全量档整仓一次扫（ISSUE #6737）

判据面（`check-format.cjs` 的 `GLOBS`）从 `.ts/.tsx/.js/.jsx/.mjs/.cjs/.mdx`
扩到**再含 `**/*.md` 与 `**/*.json`**，全量档的枚举从「逐 `SCAN_ROOTS` 五个目录」
改成**整仓一次扫**（`oxfmt --check .`，oxfmt 自己认 `.gitignore`），判决面照旧由
同一份 `GLOBS` ∖ `IGNORE_GLOBS` 收口。

这么改的现场是「重排撑不过一次别人的提交」：全库重排（#6706 / `3f01d123c`）落地后，
主干又进了几笔，git 自动合并把没格式化的新内容（5 个 changelog 碎片 + 13 章正文 +
执行者台账 JSON）带了进来，`oxfmt --check .` 立刻回到 7 份；而两档判面都不含 `.md`，
`--staged` 甚至念「未触及扫描面，跳过」—— 于是「全库 0 命中」这个承诺只由那一次重排
背书，下一次别人改文档就作废。

同时收紧的还有两处**面外原因**：全量档从前只逐 `src` / `.storybook` / `scripts` /
`tools` / `e2e` 五个目录跑，`docs/**`、`changelog.d/**`、`drizzle/**`、`src-tauri/**`
与**根级文件**根本不在任何根下（扩展名进了 `GLOBS` 也判不到）；`package.json` 的
`format:write` 同步换成同一份扩展名面（两处逐字一致，`tests/check-format.test.ts` 判）。

**代价要说清**：此后任何 PR 只要碰 `.md` / `.json`（**包括手写的 changelog 碎片**），
就必须过 oxfmt。这是「全库随时干净」的前提，不是意外。

**没进面的三类**（各有消费者，不与本单混）：`src-tauri/splash-assets/*.html` 与内联
脚本的排版耦合着硬规则 5（改了壳资产要重编 release 壳）；`pnpm-workspace.yaml`（`.yaml`）
与 `.gitleaks.toml`（`.toml`）是钉死项所在；`drizzle/**` 是 `drizzle-kit` 写的快照
（外部生成器，样式不由本仓决定，见 `IGNORE_GLOBS` 那一条）。这四类在 #6706 里已
一次性排好、当时是干净的，单独跟进。

##### 13.5.1.1 执行者有两层：本地 D0 判 + 平台侧只判（ISSUE #2010 → #2342 → #2610）

这条判据的落点换过三次，每一次都留在这里 —— 因为它反复验证的是同一件事：
**「谁在跑它」必须被写下来并被钉住，否则「挪执行者」与「撤掉判据」在账面上长得一模一样。**

1. **ISSUE #2010**：从 `.githooks/pre-commit` 的 D 组挪到平台侧 `.cnb.yml` 的「oxfmt 格式」，
   判据一个字没改。依据是它挡不住什么（与 §13.5.17 那三条同一条口径）：格式漂了**没有任何
   运行时症状**，最坏后果是一次 `--write` 产出与本次改动无关的全文件 diff（§13.7）—— 那一眼
   看得出来，改回来也只是再跑一次格式化。而它留在每次提交里的成本实测：冷缓存 ~21s、
   热缓存 ~4.5s，`--staged` 只省掉「没碰到扫描面」那一半，而 `src/` 正是最高频的提交类别。
2. **ISSUE #2342 → #2362 / #2365**：让平台那一格「红 ⇒ 就地修 ⇒ 委托可信事件把修复提交推回
   PR 源分支」。这条已在 #2610 整条撤销，机制与撤它的读数在 §13.5.19 末段。
3. **ISSUE #2610（2026-10-29，业主口径「本地判 + 本地修，CI 只判」）**：判与修回到本地 D0。
   撤销 #2010 那个挪动的**不是成本变了**（oxfmt 全量档现在 2s 级，比当年 prettier 的
   2.9s 略便宜 —— 这一格便宜了一个数量级，正是「回到本地」今天才成立的前提），
   而是**白跑一次 CI 往返**：平台那一格既不能修也不能推，红了只能等人回来补一次
   `pnpm exec oxfmt`，那一次往返什么也没买到（它买到的东西 —— 自动回写 —— 本来就不存在）。

**现在这三处的关系与判据**：

| 位置                                                 | 档位                                                   | 谁在跑                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `.githooks/pre-commit` 的 **D0**                     | 输入面跳过（带 `--staged`）                            | 每次提交，**第一层**                                                            |
| `.github/workflows/pr-gate.yml` 的「oxfmt 格式」step | **改动面**（`--changed`，每次 PR 都跑，无 `ifModify`） | `pull_request`（GA 侧），每次 PR；2026-11-05 起从 CNB PR 档整格搬来（§13.5.33） |
| `pnpm check:all` 的 `format` 项                      | 改动面（`--changed`，含本地未提交）                    | 人的动作（完整验证那一档）                                                      |
| `pnpm format:check`（本地日常）                      | 改动面（`--changed`，含本地未提交；与平台同一条命令）  | 人的动作                                                                        |
| `pnpm format:report`（存量盘点）                     | 全量 `--report`（只列清单、退 0）                      | 人的动作，看欠账                                                                |

⚠️ **`--changed` 的改动面 = 已提交区间 ∪ 本地暂存 / 未暂存 / 未跟踪**（ISSUE #5628）：
它最常被调用的时机是**提交之前**（`pnpm format:check` / `pnpm check:all`），旧口径只读
`<基线>...HEAD`，于是「改完还没 git add」时报告「0 个改动文件」并跳过（本机以为干净、
提交时被 D0 拦下）。平台 PR 格的工作区是干净的，这一并集读到空集，判决面与从前逐字相同。
输出里会念「其中 N 个来自暂存 / 未暂存 / 未跟踪」，不把本地面混进基线读数而不说。

红了只有一条出路：`pnpm exec oxfmt <它点名的那几个文件>` —— **只点本次改的文件**。
全库 `--write` 会产出与本次改动无关的整文件重排（违 §13.7，而紧邻的
`格式化提交分离` 那一条判的就是这种提交）。

**全量欠账怎么查**（2026-11-03，ISSUE #3011）：`printWidth` 80→100 的增量迁移还没走完，
`pnpm format:report` 列出「未过 oxfmt」的全量清单（只列、退 0），当前 117 份（立案时
146 份，随「谁碰谁迁」下降，这个数字随迁移变化，别当基线写死）。`format:ratchet` 仍是
不带旗标的全量硬闸，只有迁移完成才会绿；日常判定用 `format:check`（改动面）。

⚠️ 平台侧那一步**不许带 `--staged`**：那里的工作区就是这次要判的那份源码，
`--staged` 读的是「本次暂存」、恒为空 ⇒ 这一步会恒跳过（挂了等于没挂）。
本地那一步反过来**必须带**：不命中扫描面（只改文档 / 只动 `scripts/`）时那 2s 是纯白付。
**两边都有判据钉**（`tests/doc-check-hook-wiring.test.ts`：D0 有且带旗标、平台侧有且带
`--changed`、本地 `format:check` 与平台格点名的都是同一份脚本同一条命令）。撤掉「平台侧
那一格」是不许的 —— 本地 D0 只覆盖走钩子的那条路，`--no-verify` 与平台侧 squash 合并
（硬规则 6）都绕过它。

⚠️ **紧邻的 `check-reformat-only.cjs`（§13.5.2）不跟着挪**，两件事别混：那条判的是
「这次提交有没有把真实改动埋进几百个文件的重排里」，后果**不可逆**（`git blame`
永久失真，而 squash 合并之后本地再没有拆分的机会）；这一条判的只是「文件现在干不干净」，
随时可以再修。前者必须留在提交那一刻，后者不必。

⚠️ 它与 `COMFYAPP_CI_DISABLED_GATES` 里那条同名登记**不是同一件事**：那一条是
2026-10-16 的**临时停用**（让位给 E2E 调试），恢复条件是「E2E 一绿 + 平台日志中文可读」；
本轮它是被**挪过来接管**的，判据与执行者的关系变了，所以那两条恢复条件与它无关
（`.cnb.yml` 的 `DISABLED_GATES` 旁边写着同一句话，`tests/no-platform-ci-config.test.ts`
据此要求它此刻在 `GATES` 里、不在停用清单里）。

刻意的设计：

- **命令没跑成不能被读成「全库干净」（fail-closed，台账 E11）。** 本门禁过去经
  `pnpm exec prettier` 起进程，而 `--list-different` 的退出码 1 含义是「有差异，
  清单在 stdout」——`pnpm exec` 找不到 prettier 时（沙箱、依赖没装、pnpm 形态选错）
  同样是退出 1 且 **stdout 为空**，旧代码把空清单当成「0 个文件未过」并打
  `[format] OK`，门禁当场瞎掉而全绿。现在三条出路全部 fail-closed：入口解析不到 →
  exit 2；子进程被信号终止 → exit 2；**退出 1 却一行都没列出来** → exit 2。
  prettier 也不再经 pnpm 层起（`node <本地入口>`，口径同台账 E10：平台 shim 那一层
  正是这类「起不来却被读成没问题」的藏身处），缓存从机器全局的 `os.tmpdir()` 路径
  改到本次检出的 `node_modules/.cache/prettier-gate.json` —— 门禁用例会并发搭临时
  沙箱，共用一份缓存时读数不可信，且跟着用户走的缓存无法按检出隔离。
  同族两处已核过、形态本来就是安全的：`check-reformat-only.cjs`
  （`status !== 0` 一律当失败并退回逐文件兜底）与 `run-tests.mjs`（透传退出码）。
- **判据落在「文件」这一层，不记全局计数。** 计数只约束总量 —— 修好 3 个、弄坏 4 个，
  总数变大才失败，弄坏的那 3 个无人知晓。文件级判定下「把干净的文件弄脏」当场失败，
  而「这个文件此前是干净的」本身就是一个可断言的事实（棘轮时代这条记账方式是
  §13.5.1 的原设计，翻硬闸后仍然成立：判据点名的就是文件）。
- **白名单是形态（glob），不是文件列表。** 第一类是**高频 churn 路径** ——
  `scripts/**`、`tests/**`、`e2e/**`、根级配置（每次排障都要改一遍），把它们纳入
  判定会让每一次排障提交都顺带产生格式 diff。第二类是**非源码产物** ——
  `src-tauri/target/**`（`cargo build` 输出，由嵌套的 `src-tauri/.gitignore`
  忽略）：prettier 只按仓库根读 `.gitignore`，看不到嵌套忽略文件，构建过一次的
  检出会拿 `target/**/out/__global-api-script.js` 阻断每一次提交。用 glob 表达
  「这类文件暂不纳入」不会漂移，且新增这类文件时**自动**落在白名单里。

**存量文件怎么治理**（棘轮时代的 SOP，留作历史）：单独立项、单独一个 PR，对一批文件跑
`pnpm exec oxfmt <文件>`，再收紧基线。**禁止**在功能提交里顺手做（见 13.5.2）。

#### 13.5.2 格式化提交与行为改动分离（同批）

格式判据只判「文件干不干净」，管不住「顺手全库 `format:write`」—— 后者会把一次
真实改动埋在几百个文件的重排里，`git blame` 当场失效、评审看不出改了什么。
`scripts/gates/check-reformat-only.cjs` 判**这次提交的形态**：

- 某文件的改动若「把改动前的**整份文件**交给 oxfmt 重排，结果逐字等于改动后」，
  即记为**纯格式化文件**；
- 一次提交里纯格式化文件 ≥ **10** 个 → 阻断，并打印可照抄的拆分命令。

四个实现上的硬口径（都踩过）：

1. **必须比整份文件，不能比 `git diff` 的 hunk 片段**。片段不是完整的语法单元，
   单独交给 prettier 会 `SyntaxError` —— 那样每个文件都「无法判定」，门禁静默失效
   （实测：`<p className=...>` 片段报 `'>' expected`）。
2. **判据必须用真 formatter，不能是「抹掉空白后比对」**。真 formatter 覆盖
   **重新断行**（超宽对象拆成多行）与**类名重排**（`mt-1 text-sm` → `text-sm mt-1`，
   oxfmt 内置 Tailwind 排序，不需要插件），后两类在抹空白口径下都看不见（实测漏报）。
3. **阈值取 10 而不是 1**。改一行时顺手格式化同文件是正常操作，拦在 1 会让门禁
   变成「每次提交都要拆两次」的噪声源 —— 那样的门禁活不过一周。10 个以上文件
   同时「只动格式」已经不是顺手，而是一次全库 / 全目录格式化。
4. **「改写过没有」由回读比对定，不靠格式化器的输出文案**（2026-10-28 格式化器
   换 oxfmt 之后的新口径）。批量口径仍是性能要求：逐文件起进程的成本在改动文件数
   上线性叠加（历史上 12 个文件约 5s，正好顶穿当时那套默认超时 —— 慢的是子进程
   冷启动，不是断言）。批量这一档现在是：

   | 批量结果                  | 真结论           | 判据                   |
   | ------------------------- | ---------------- | ---------------------- |
   | 退出 0 + 回读内容**变了** | **改写了它**     | 回读它拿规范形态       |
   | 退出 0 + 回读内容**没变** | 它**本来就规范** | 不是纯格式化（是结论） |
   | **批量没跑起来**（非 0）  | **没有结论**     | 全部退回逐文件兜底     |

   旧口径（prettier 时代）是解析 `--write` 的 stdout，靠行尾 `(unchanged)` 标记分档：
   没标记 = 改写过、有标记 = 本来规范、**连这一行都没有** = 没有结论（无 parser /
   被忽略跳过 → 必须退回 `--stdin-filepath`）。那套判据绑死在 prettier 的输出文案上
   （还得先剥颜色码 —— `(unchanged)` 那行整段被涂灰，带色时永远匹配不上），
   换格式化器就得重写一次。现在改为**写盘前留快照、写盘后回读比对正文**：判定只
   依赖文件内容本身，将来再换工具也不会因为文案变一次而漂。

   **第二档必须被当成结论，不许退回逐文件兜底**：实际提交里绝大多数文件本来就是
   规范的（历史实测 59 个改动文件里 49 个属于这一档），把它退回兜底时 D 组那 14.8s
   里 ~13s 就是白跑的（ISSUE #1610）。读成结论之后该步 28.1s → 5.7s，
   **结论一个字没变**。

   兜底的代价只在「批量真的没跑起来」时付出，所以这条既没有放宽判据、也没有把
   成本放回去。`tests/check-reformat-only.test.ts` 用真格式化器锁住它（反向验证：
   把「没变」当没有结论 / 拿掉逐文件兜底 / 批量非 0 时不退回，三条各一条）。

5. **换格式化器时走「格式化迁移」声明**（2026-10-28 prettier → oxfmt 时开的门）。
   两条硬闸在迁移这件事上**互锁**：格式判据是硬闸且没有基线 ⇒ 全量重排必须和切换
   **同批**落地；而本判据的阈值（10）又会拦住同批里的重排。于是给迁移一条显式的
   出口 —— 区间里**每一笔含重排的**提交的正文都写 `format-migration: <一句话说明>`
   尾注，本判据就按「这是一次格式化器迁移」读：**不阻断**，但清单照打、读数照报
   （可审计）。

   两道护栏，缺一即回到阻断那一支：① **每一笔含重排的**提交都要声明（迁移是整件事
   的性质，不是某一笔的）；② **逐提交**看，重排要么不到阈值（顺手那几份），要么
   这条提交**整条都是重排**。想借这扇门夹带功能改动，第 ② 关会把你拦回去 ——
   声明不是万能钥匙。

   **护栏 ① 不问「每一个提交」，只问「含重排的那几笔」**（ISSUE #3054）。迁移 PR 的
   生命周期里必然会追加与迁移无关的功能提交（修判据自己、补文档、解冲突 —— 都是
   正常动作），它们不碰重排、也不该为凑这一关去写迁移尾注。拿「每个提交都要声明」
   去要求它们，等于让合规的迁移 PR 永远凑不齐这一关：PR #2990 就是被 5 笔修判据的
   提交（2~8 个文件、零重排）判成 `172 份里 118 份纯格式化` 的。判定口径是
   「`reformatOnly > 0` 的那几笔都带尾注」—— 与护栏 ② 同一张逐提交表，不另算一份。

   同一条口径收窄过**两次**，病根相同：别让与迁移无关的提交参与迁移的判定。
   #3034 摘掉的是**空提交**（`pnpm ship --rerun-ci` 推的那一笔不带尾注，重跑一次 CI
   就能把一个合规的迁移 PR 判红）；#3054 摘掉的是**零重排的功能提交**。

   护栏 ② 刻意**按提交算**而不是按区间汇总取占比：切换那一笔本身要改判据脚本、
   文档、依赖清单 —— 它们不是重排却必须与重排同批，汇总口径把它们算进分母
   （实测 32 份重排 / 56 份源文件 = 57%），会把「重排独占一条」这种**正确形态**
   拦死 —— 那正是这扇门要解的互锁。同理这里也不留「占比 90% 就放行」那种缝：
   那条缝等于允许每 10 份重排夹带 1 份功能改动。
   （反向验证：把「没变」当没有结论 / 拿掉逐文件兜底 / 批量非 0 时不退回，
   三条各有一到两条用例变红）。

**声明从哪读，按口径分两块面**（ISSUE #6703）：`--range`（平台那一格，**唯一承重**）
逐提交读**提交正文里的** `format-migration:` 尾注；`--staged`（`pre-commit`）读提交人
显式给的 `COMFY_FORMAT_MIGRATION=1`。为什么本地不读尾注：pre-commit 跑在提交对象生成
**之前**，本次消息当时不存在（`COMMIT_EDITMSG` 仍停在上一条）—— 从前的实现仍按
`HEAD~1..HEAD` 去读，于是本地拿到的是**上一条**提交的尾注，两个错同时在：一次正经的
（单独一个提交/PR 做的）全库重排本地**永远声明不上**；而 HEAD 恰好带尾注时，本次任何
纯格式化都被它**顶包放行**。现在本地只认这一枚，且这一枚**不是放宽判据**：平台那一跑
照旧逐提交验尾注，正文没有那一行，重排照旧红。

6. **`--range` 的两种写法必须解析成同一对端点**（ISSUE #3024）。`A..B` 判的是
   「A 到 B」，`A...B` 判的是「**分叉点**到 B」—— 后者要先 `merge-base` 出一侧，
   因为取「改动后的内容」用的是 `git show <侧>:<路径>`，它只能吃一条 rev。
   按 `".."` 裸切 `A...B` 会切出 `["A", ".B"]`：每一份文件的「改动后」都取不到，
   `collectPairs` 把它们**全部**按「任一侧取不到」跳过，判据只剩「没有纯格式化」
   那一个出口 —— 不报错、也不说「没判」。平台侧盘点是按 `A...B` 调的，于是在
   本地两点档上红的一批改动，在 CI 上是一句干干净净的
   `[ok] 本次改动 162 个源文件，没有纯格式化的`（实测同一批：两点 120/162，三点 0/162）。

7. **「没有可判的改动面」不许冒充「判过了」**（ISSUE #3026）。区间两侧解析成**同一个
   提交**时（平台那一跑就是 `--range <merge-sha>..<merge-sha>`），每一份配对的两侧都
   取不到、格式化器一次都没起 —— 而那与「真的判过且干净」在终端里逐字相同。这两句
   必须分档：空区间落 `[skip]`，`[ok]` 只留给真跑过的那一轮（§13.5.25 的三态）。
   「改动后」的取法也因此钉成**两档各一种**：暂存区口径只认 `:<路径>`（index），区间
   口径只认 `<after>:<路径>`。混着「先 rev 再 index」试过一次 —— 暂存档会先命中 `HEAD`
   的内容，`pre-commit` 那条「暂存区里格式化 12 个文件」当场变绿（反向验证即此）。

8. **平台合并预览下的判决面：区间两端都取自「本 PR 那一段」**（ISSUE #3022 / #3035）。
   平台那一跑没有暂存区，判据落到「判 `HEAD` 这一次提交」那一支，而**那一支的区间两侧
   不能是 `HEAD~1..HEAD`** —— 平台合成的合并提交不保证把本分支放在第一父（实测第二父
   那一侧才是本 PR），于是 `HEAD~1` 是**目标分支**，整段主干被算进分母，逐提交护栏把
   「重排独占一条」读成夹带（现场 `cnb-kf6-1k6bvdese` 120/162、`cnb-3lk-1k6d2lm2l`
   118/164，两跑各是拼法的一侧）。

   现在的取法（`headRangeEnds()`，分两档，都不猜）：
   - 认得出合成提交（`CNB_COMMIT` 是 HEAD 的某一父）⇒ 走 `changed-scope.mjs` 的
     `reconcileSyntheticMergeFace()`（与 `shell-gate --base` **同一个函数**）认这次合成，
     区间两端再各收一次：**起点取分叉点**（`merge-base(第一父, 第二父)`，不是第一父自己
     —— 目标分支在分叉点之后落过的提交不该进本 PR 的分母）、**终点取第二父**（本 PR 那一侧
     的 tip，不是合成提交：`第一父..合成提交` 正好是整个 PR 区间，把主干那一批与本 PR
     混成一段）。现场 `cnb-o9p-1k6d5ohhj`：终点取了合成提交 ⇒ 170 份里 118 份被判纯格式化，
     而同一区间逐提交复算只有一条 offender；
   - 认不出（没有 `CNB_COMMIT` / 父关系对不上）⇒ 按拓扑挑起点：`merge-base(目标 sha, HEAD)`
     或第一父，取第一个「`--first-parent` 计数 = 总数」的（= 拿掉合并提交之后历史单调）；
     都过不了才退回 `HEAD~1`，并用 `[skip]` 把「这一档读数与本次改动对不上账」念出来。

   ⚠️ **别再把它挪回去让复合档换发旗标**（#3032 试过 `--range <基线>..HEAD`，在平台上
   连红三轮）：那条路的判决面来自平台给的基线，而基线是不是分叉点取决于拼法 ——
   与这一条要治的是同一个变量。`check-reformat-only.cjs` 因此**不在 `CHANGED_SCOPED` 里**。

   **平台有两种检出形态，递判决面的那一跳两种都得给**（`syntheticMergeRange()`，
   ISSUE #3048）。同一格在不同拼法下 `HEAD` 的父提交数不同，这就是分界线：
   - **合成合并预览**（`HEAD` 的父提交 ≥ 2、`CNB_COMMIT` 是其中一父）⇒ 区间取
     「`merge-base(另一父, CNB_COMMIT)` .. `CNB_COMMIT`」；
   - **PR 头检出**（`HEAD` 只有一个父、且 `HEAD` 就是 `CNB_COMMIT`）⇒ 区间取
     「`merge-base(CNB_PULL_REQUEST_TARGET_SHA, HEAD)` .. `HEAD`」（三点口径）。

   两种形态用的是同一把尺（起点分叉点、终点本 PR 那一侧的 tip）。只认第一种的代价是
   实测出来的：`cnb-o9p-1k6d5ohhj` / `cnb-2f9-1k6d890pk` 都是头检出形态，递判决面那一跳
   报「HEAD 不是合并提交 ⇒ 没有可用的判决面」，这一条于是**既不红也不绿** —— 那一格在
   平台上从来没有真正判过这个 PR。三种形态都认不出才记成「没判」，且仍**不**退回
   `HEAD~1..HEAD`（那条读数与「这个 PR 是什么」无关，恒绿的判据比红更贵）。

9. **合并提交自己承担重排**（ISSUE #3035）。从前 `--no-merges` 把合并整条摘出逐提交
   那张表，而重排恰恰常坐在合并那一笔里（同步 master、并行线互合）——「重排有没有
   独占一条」在 `--range` 口径下永远问不出答案（PR #2990 的 118 份纯格式化一次都没被
   判过）。三件事同批落地：

   - **合并行按「目标侧 .. 合并」取补丁** —— 落到默认分支上的形态与 `git merge
     --squash` 逐字相同。目标侧由 `landed`（目标分支那一侧的 tip，平台 env 现认）
     定位：是 `landed` 祖先的那个父；认不出退第一父。目标侧..合并读出来是空的
     （整份取了目标侧 / 两父同树）时按单子的退路改判「`<基线> .. 第二父`」。
   - **合并行与已判行去重**：同步 master 的合并对目标侧的 diff 是「分支的全部净
     工作」，其中被更早提交判定过、声明过的重排会整批重现（现场 `a1eb6022`：159 份
     里 120 份是 `8d052468` 已判过的重排）—— 不去重，#3054 刚修好的「合规迁移 PR
     被永久拦红」换个方向复发。去重从 `files` / `reformatOnly` 同减，读数点名
     「与已判提交去重 N 份」；合并节点上**新**出现的重排（手工解冲突混进去的）
     照样现形，护栏 ① 也要求那一笔带尾注（bodies 表经 `-m` 认得合并）。
   - **汇总分母取 `landed`**：区间起点（分叉点）..终点 的 diff 会把「主干在分叉点
     之后落过、经同步合并进来的那批」（含**别的 PR 的迁移重排**）算进本次改动 ——
     现场 `cnb-o9p-1k6d5ohhj` 的 118 份就是这么混进来的。landed 认不出（本地无平台
     env）退回区间起点，与改动前逐字一致；landed 在场时分母那一步明念一行。

   三件都对过真仓回放：PR #2990 的旧判决面（`181281acd..42eccaf4`）上，合并行
   `a1eb6022` 读成「39 份 / 0 纯［合并行，与已判提交去重 120 份］」，迁移 PR 照旧
   `[ok] 按迁移放行`；「手工混重排进合并」的合成现场被护栏 ② 点名、护栏 ① 缺声明
   拦下；landed 分母把 master 侧的重排挡在分母外（12 而不是 24）。

10. **不认识的旗标 ⇒ 非零退出，不许「明念一句但照旧判」**（ISSUE #3163）。这条判据的
    判决面由参数决定，而旧实现用 `args.indexOf("--range")` 裸取：传 `--base` 时那个旗标
    被完全忽略，它照默认面判完还给一句 `[ok]` —— **判据面在没人说话的情况下换了**，屏幕
    上与正常放行逐字相同（假绿）。现在 `parseFaceArgs()`（`scripts/reformat/reformat-scan-core.mjs`）
    是唯一解析处，认识的只有 `--staged` / `--strict` / `--range <值>`；其余一律 exit 2，
    并念出 ① 哪个旗标/参数不认识、② **当前实际判决面**、③ 合法写法与例子。`--range`
    缺取值、取值解析不出区间（如漏了 `..`）同办 —— 「判据面不确定」就不该给结论。
    现有调用方逐处核过（`package.json` 的无旗标档、钩子的 `--staged`、
    `ci-heavy-gates.mjs` 换发的 `--range <值>`），没有一处传未知旗标，收紧不误伤。

判据是**保守**的：重排后只要有一个字符不同就当成真实改动 —— 宁可漏报（放行一次
没拆开的提交）也不误伤（把真实改动判成格式化而阻断）。

**这道判据此前只在 CI 上跑**（#623 删掉平台侧之后曾有一段空档，见 13.5）：squash 合并后
`master` 上只剩一个提交，「拆成两次提交」在本地不做就再没有机会补，而它造成的后果
（blame 失真）是永久性的。现在它**两处都在**：`.githooks/pre-commit` 提交那一刻就拦住
（本地那一层），平台侧 `pull_request` 那条流水线再复核一遍（全量语义）。

#### 13.5.3 平台侧的**两次**取向反转：核时预算与自托管节点（ISSUE #623 → #1959）

**结论（当前）：`.cnb.yml` 跑在根组织自托管 Windows 节点上（标签 `win`），不参与核时计费。**
这一节留的是**两次反转合起来的决策记录** —— 下一次有人想「关掉 / 打开 / 改挂哪台机器」
时，别再从头推一遍，也别只抄一半。

##### 13.5.3.3 第一次反转：为什么平台侧被关掉（ISSUE #623）

计量口径（`docs.cnb.cool/zh/pricing`）：社区版免费额度 **160 核时/月**，每 5 分钟冻结一次、
冻结量 = 5 min × 节点规格。平台池节点写死 `cpus: 8`，而本仓是 `vitest + next build + Playwright`
串行 —— **约二十次 PR 就吃光额度**，是**用不起**，不是跑得慢。

两条当时做对的降配，新配置继承了它们：门禁只挂 `pull_request`（`push` 只留合并形态复核，
省掉同一份代码的第二遍）；`test` 与 `test:coverage` 合成一次 coverage 运行（覆盖率本来就跟着这一次运行出）。

##### 13.5.3.4 第二次反转：为什么这次能回来（ISSUE #1959）

**反转的是一个前提，不是一句结论。** #623 的全部推理都建立在「按核时计费」上，
而官方文档（`docs.cnb.cool/zh/build/build-node.html`「限制」一节）原文：

> 自定义 Runner 默认不开启 Docker 能力，构建脚本直接运行在宿主机上，因此：
> `runner.cpus` 配置无效（资源限额由 Docker cgroups 实现，宿主机直跑时整机资源
> 直接可用），**不参与核时计费**。

计价页（`/zh/pricing`）的计量项是「云原生构建-CPU」，统计范围是**云原生构建 CPU**。
**前提没了，结论随之反转。** 这是**一次完整的决策反转**（配置 + 守卫 + 本文锚点 +
碎片四件同批），不是把一段 yaml 贴回来。

**代价换了个位置，不是消失了** —— 同一节里其余限制对本仓全是硬约束：

| 文档原文                                                       | 对本仓意味着什么                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 「默认不开启 Docker 能力……`pipeline.docker.image` 等不会生效」 | 旧版靠 `docker.image: node:24` 提供工具链，**这条路没了**：Node / pnpm / git 必须预装在宿主机 ⇒ 配置里多了一步「工具链自证」，把它变成会红的断言（§13.5.3.5）                                                                                                        |
| 「Linux 构建机**仅支持 arm64/aarch64**」                       | 想用 Linux 节点替代原来的 amd64 平台池**做不到**，只能走 Mac / Windows                                                                                                                                                                                               |
| 「`runner.cpus` 配置无效」                                     | 旧版「核数写死避免耗时读数漂移」的口径在自托管上不成立，配置里**不再声明它**（声明了只会让人以为核数被控制）                                                                                                                                                         |
| 「OverlayFS 不可用，秒级克隆自动降级为普通 git clone」         | 每次构建都是全量 clone，这条路径没有配置能省。它与上一条是**同一条限制的两个后果**（§13.5.3.4.2）                                                                                                                                                                    |
| 节点离线 / 被禁用 / 达上限时「自动重新分配到其他可用节点」     | **最坏情况是悄悄花回核时且不报错**（那儿的「其他节点」就是计费平台池）⇒ `push` 侧复核**仍只留一条**                                                                                                                                                                  |
| 宿主机**只预装 Node / pnpm / git**                             | Python 不在预装清单里，而本仓三处判据真需要它（`log-run-layout` 与 `logs/diagnostics/route` 用 `zipfile` 验包、`e2e-fake-comfyui-executor-env` 与 E2E `@critical` 的假 comfy-cli）⇒ 自证那一步**既判也装**：`winget` 按用户装，装完仍找不到即非零退出（§13.5.3.5.1） |

##### 13.5.3.4.1 「默认不开启」不等于「开不了」——但那扇门不在仓库手里（ISSUE #1959）

上面那张表里第一条是这条件路径成立的**全部前提**，而它的原文措辞里有一个词很容易被读成别的东西：
**「默认」**。直觉的下一问是「那非默认呢、能不能让管理员开一下」—— 于是「自托管没有 docker」
被当成本仓配置写错了、或者平台能力缺了一块。

**先把结论说清：这一格对本仓是硬约束，不因为「也许能开」而变。** 理由是**没有任何文档能回答
「怎么开」** —— 官方对自托管 Runner 只有「构建节点」这一篇，通篇讲接入、`runner.namespace` /
`runner.tags` 与节点调度，**不含任何开关式的配置项**；`services: docker` 属 `pipeline` 级语法，
而它注入的 daemon 与 `docker cli` 是**平台池那种容器化构建环境的组成**，`pipeline.docker.image`
本身已写明「不会生效」—— 容器这层运行时在整个自托管路径上都不成立，`services` 不可能单独接回去。

**所以真正的分岔不是「默认 vs 非默认」，而是「谁控制这台机器」**：节点接进来之后它就是根组织自己
维护的机器，「有没有 docker」由**那台机器**回答、不由流水线语法回答（平台侧连「不可用」都没报错）。
要问的因此不是「官方怎么开」，而是「本仓真需要容器吗」：

| 真需要容器时                                         | 为什么现在不走它                                                                                                                                                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 让平台给这个节点开 `dind`                            | 文档里不存在这个开关，这条只能向平台问 —— 而它是**一次要有人答复的行动**，不是本仓能自己判定的配置                                                                                                                                               |
| 把节点机自己变成 docker 宿主（裸装 runtime）         | 本仓当前**不需要**它（工具链全部预装在宿主机上、`pnpm run build` 是纯宿主机链路，见 §13.5.3.5 那张清单），为不存在的需求维护一台 docker 宿主是净负债                                                                                             |
| 改用**平台池**（那里有 docker，也有 `docker.image`） | 代价是核时计费回来 —— 那正是 #623 关掉平台侧的**同一个理由**，等于把 #1959 这次反转原地撤销（见 §13.5.3.3）                                                                                                                                      |
| 要的只是「构建一个镜像 / 跑一个工具容器」            | **插件任务与脚本任务级 `image:` 要平台先为这一格起一个容器**，而平台此刻不给这台节点起（2026-10-17 实测：任务级 `image:` 70ms 红在 `Runner does not enable Docker`，见 §13.5.3.4.1.3）。要容器要么让平台开那项能力、要么换平台池 —— 那是人的决策 |

⚠️ 表里最后那条红说的是**平台不肯为这一格起容器**，不是「这台机器上没有 docker」—— 后者是推论
不是读数，而它**错**：换一条码路（`pipeline.docker.image`），runner 真的执行到了 `docker run`，
读数在 §13.5.3.4.1.6。「我不能用 docker」与「我不能起一个容器来干活」被混为一谈时，会得出
「这一步没路可走」的错误结论。

于是出路只剩一条半：**要「装好工具的现成环境」**，只能把节点**预装成那张镜像**
（§13.5.3.4.1.2），或在 `工具链自证` 里当场装（Python / 浏览器那两步就是这么做的）；
**要构建镜像**，技术上只剩容器内的 Kaniko 这一类（原文「基于 Google Kaniko 在容器内安全构建
Docker 镜像，无需 Docker daemon」），而它本身又是一个要平台起容器的插件任务 ⇒ 在这台节点上
当前同样跑不起来，本仓因此**不入流水线** —— 真要构建镜像，先解决「节点起不起得来容器」。

**这条判断写在文档里而不是配置里**，因为可执行的那一半已经在了：`.cnb.yml` 不声明任何
`docker` / `volumes`，**也不在任何 stage 上写 `image:`**（§13.5.3.4.1.3），「工具链自证」把
「这台机器上该有什么」变成会红的断言（§13.5.3.5 / §13.5.3.9）；而「本仓到底还需要不需要 docker」
是**人**的问题，机器判据答不了 —— 与 §13.5.3.8 那条「不要靠调 `runner.cpus` 调优」同族：
都在说「别去动那个不生效的旋钮」。

##### 13.5.3.4.1.1 宿主侧怎么「用起来」那张镜像：`docker pull` + 标签钉版本（ISSUE #1993）

上一条把「自托管上没有声明镜像的地方」写死了。剩下的问题只有一句：**那张镜像在
宿主机上到底怎么被用**。答案是三类用法里只有一类是「真按镜像跑」，另外两类与
「这台机有没有 docker」无关：

| 用法                                        | 它做什么                                                             | 要宿主机有 docker 吗 | 本仓判据                                                   |
| ------------------------------------------- | -------------------------------------------------------------------- | -------------------- | ---------------------------------------------------------- |
| **① 当拉取源**（`docker pull`，钉版本标签） | 装机时按那张镜像装出一台机器 —— 这是唯一「真按镜像跑」的一档         | **要**               | 读数 `镜像身份`                                            |
| ② 当参考与自证基线                          | Dockerfile 是「该有什么」的声明，`工具链自证` 是它在宿主机上的执行者 | 不要                 | `tests/ci-image-identity.test.ts` 判「同一份清单两个出口」 |
| ③ 当跨节点缓存（`docker:cache`）            | 平台把缓存**构建成镜像**走制品库（OverlayFS 不可用的替身）           | 不要（平台侧任务）   | 无（本仓未启用）                                           |

**① 的操作顺序**（人做，机器不代劳 —— 构建容器里没有 docker）：

```powershell
# 1. 拉。标签**必须钉版本** —— latest 等于「环境每换一次都没有记录」
docker pull <registry>/<namespace>/<repo>:<版本标签>

# 2. 取 digest（标签可以被移动，digest 不会）—— 下面这条命令是唯一出处
docker image inspect --format "{{index .RepoDigests 0}}" <同样的引用>

# 3. 按它装好后，把身份钉成**机器级**环境变量（Runner 以服务账号跑，用户级它看不见
#    —— 与 Python 那一格同一条教训，见 §13.5.3.5.1）
[Environment]::SetEnvironmentVariable("COMFYAPP_NODE_IMAGE", "<registry>/<namespace>/<repo>:<版本标签>", "Machine")
[Environment]::SetEnvironmentVariable("COMFYAPP_NODE_IMAGE_DIGEST", "sha256:…", "Machine")
```

**两个变量名与它们的判读**（实现与取值只有一处：`scripts/ci/ci-image-identity.mjs`）：

- `COMFYAPP_NODE_IMAGE` —— `pinned`（有版本标签）/ `floating`（`latest` 或无标签）/
  `missing`（没声明）。后两档都只说一件事：**「哪一版」不可追**，下一动作一样是钉个标签；
- `COMFYAPP_NODE_IMAGE_DIGEST` —— 只判**形态**（`sha256:` + 64 位十六进制）。
  它**不是**真伪判据：那个 digest 是不是那张镜像只有镜像库答得出，本进程查不到。

**这一步是读数、不是判据**，`镜像身份` 那一档**恒退 0**，三条理由：

1. 工具链靠**断言**守（`工具链自证` 判四件、`环境前提` 判版本下限）—— 那些是**实际
   能力**，镜像是**期望身份**。不一致时以能力为准，再加一条镜像判据就是第二个判据源
   （§12.18）；
2. **没有标识不等于这台机器不对**：裸装机是本路径的历史形态（#1959 之前全部时间都是
   它），把第一次接进节点的一跑判红，等于用一条与新事实无关的红挡住所有变更；
3. 「标签 / digest 对不对得上镜像库」本进程**判不了**（这一步跑在宿主机直跑的形态里，
   而本仓判据一律不出网 —— 上一版在这里写的「构建容器里没有 docker daemon」两处都不准，
   见 §13.5.3.4.1.6）。与日志乱码那一格同形：能判的只有宿主读数。

它换来的是那条一直缺的读数：**这一跑的机器长自哪一版**。缺了它，`工具链自证` 红一次
就要靠翻上一次的红色日志反推「这台机到底有什么」—— 那正是 §13.5.3.5 那张清单反复
被重写的成因。所以它排在 `工具链自证` 之后、一切安装之前：**跟着那台机器的身份，
贴着那台机器的自证**。

⚠️ 两条容易走偏的：

- **别把它当成「流水线跑在镜像里」的证据**：`.cnb.yml` 里没有、也不该有 `image:`。
  这一档记的是「人按哪张镜像装了这台机」，不是「平台给它起了容器」；
- **别用 `latest` 换「方便」**：这是它唯一会主动劝退你的地方 —— `latest` 下「回滚」
  与「诊断」都退化成「再拉一次，看会不会不一样」。

##### 13.5.3.4.1.2 「用 docker 提速」只提得了那一段：一张预装镜像，与它替不掉的（ISSUE #1993）

上一条把「镜像在宿主侧怎么被用起来」写死了，剩下的自然一问是：**既然装机这么贵，能不能
用一张镜像把它一次性装好**。答案是能，但**能省的那一段很具体**，而把它说过头会让下一个人
以为「有了镜像就不用管构建时长了」。

**能省的 = 「换台机器就要重来一遍」的那三件**（代价都量过）：

| 那件事                       | 代价                                                          | 出处                 |
| ---------------------------- | ------------------------------------------------------------- | -------------------- |
| `pnpm install` 冷装          | 约 8 分钟                                                     | AGENTS 硬规则 26     |
| Playwright 的 headless shell | ~120 MiB，而这台节点**一次取不完一个大响应**（0 字节 + 120s） | §13.5.3.10「第七跑」 |
| Python                       | 三条装通道挨个试（唯一跑通的是 embed 包：下载 + 解压）        | §13.5.3.5.1          |

**替不掉的 = 依赖当次源码的那几段**：`next build`、`vitest`、Playwright 跑用例、
`cargo build` 的墙钟。它们每一跑都要重算，任何预装都不改变这件事 —— §13.5.3.10 的预算表
与 §13.5.3.10 末的耗时构成都不因镜像而变。

**所以这张镜像里装的是「依赖 + 二进制」，不是「仓库」。** 把整棵检出烤进去会让「这一跑跑的
是哪份源码」不可追，而那正是 `镜像身份` 那一档存在的理由（环境必须是**可见**的，
§13.5.3.5 反复红的根因就是「环境是隐形的」）。

###### 实现落点：`scripts/ci/ci-image-plan.mjs`（**不碰 docker**）

它只**算命令**（造镜像 / 装进宿主机 / 钉身份）与**打包**，一行 `spawn("docker")` 都没有。
三条理由，与上一条那三档逐条对应：

1. **流水线这一档没有「容器」可依赖**（§13.5.3.4.1.3：`image:` 起不来）：在流水线里起容器
   只会得到一条看不懂的红。⚠️ 上一版这里写的是「构建容器里没有 docker daemon」，那两句都
   不准 —— 现役形态根本没有「构建容器」这一层（整条宿主机直跑），而**宿主上 `docker` 是可达的**
   （探针里 runner 就是用它在执行 `docker info` / `pull` / `run`，见 §13.5.3.4.1.6）。
   结论不变、动作也不变：这个脚本仍然只算命令不碰 docker。
2. **造镜像需要网络**，而本仓判据一律不出网（离线容器里 `pnpm test` 也要绿）；
3. **判据要能在本机跑**：层序、版本现读、tarball 的三种字节语义全部可判
   （`tests/ci-image-plan.test.ts`）。

**层序是这一层唯一「不报错」的错误。** 正确的提交点是
`COPY package.json pnpm-lock.yaml pnpm-workspace.yaml` → `pnpm install` → 浏览器 →
`COPY . .`。写偏一层不会失败，只会让**改一行业务代码就重装一遍**，而那恰好是这个文件
要买的东西 —— 所以 `imagePlanLayersAreOrdered()` 把它变成判据（反向复算见用例）。

**版本号一律现读，不在文件里写死**：`engines.node` 的下限、`packageManager` 的 pnpm 版本、
那两件工具在 `pnpm-lock.yaml` 里的实际版本（`toolingVersionsFromLock()`，只认**根
importer** 那一段：本仓锁文件里 `importers:` 出现两次，取第一段会得到「没有这两个依赖」，
而那与真没有逐字同形）；Node 的精确补丁号与它的 `SHASUMS256.txt` 由**构建那一步现取**
（`fetchNodePlan()`）。写死两份的形态是「上游一升，这里还指着一个已经不存在（或更糟：
还存在但已过时）的版本」，两种在日志里长得一样。

**四件清单只有一处出处**（`IMAGE_CHECKS`）：它在**镜像构建期自证**与**装完之后逐件核对**
两个出口上被读同一份 —— 漂了就是两处各说各话（与 §13.5.3.10「装完必须复验」同一条口径）。

**交付物的三种字节语义**（`buildTarStream()`，不押宿主 `tar` 的行为）：权限位（可执行文件
在容器里 EACCES，而报错指不到这一层）、符号链接（`node_modules/.bin` 全是链接；穿过去会
打重并改变语义）、可复现（`mtime`/uid/gid 归零 ⇒ 同一份输入两次打包逐字节相同）。
最后一条让「装进去的到底是哪一份」变成一句可核对的话，与 digest 那条同源。

**两个「人照着敲会走弯路」的形态也上了判据**（都是实测踩过的，一句话各记一条）：

- `--dockerfile` **只打 stdout、不写文件**，`--write` 才是落盘那一个 —— 正文开头的 `#`
  注释里就写着这句（`dockerfileHint()`），两种消费方式都不受伤：`| docker build -f -`
  当注释忽略它，`> docker/ci-node.Dockerfile` 让它成为文件头的一条说明。提示**不进
  stderr**：不重定向时它会与管道抢终端，`2>` 了它的人又什么都看不到。
- 造镜像那条命令是 `| docker build -f -`，**不是 `-f <(…)`** —— 进程替换是 POSIX shell
  的语法，PowerShell / cmd 上会得到「The system cannot find the file specified」，而那条
  红读起来像「脚本没产出文件」。判据只看命令形状（`imagePlan().build` 里不许出现 `<(`）。

**边界写清，别当成判据的前置**：走了镜像之后 `工具链自证` / `Python 可用性` / `浏览器安装`
**照旧要跑**，它们判的是**能力**、镜像是**期望身份**，不一致时以能力为准（这与上一条那
三条「为什么是读数不是判据」逐字同源）。用户侧步骤见
[docs/guides/ci-node-image.md](../guides/ci-node-image.md)。

##### 13.5.3.4.1.3 任务级 `image:` **同样是红的**：整条流水线一格容器都不起（ISSUE #1993 续）

上一对（§13.5.3.4.1.1 与 §13.5.3.4.1.2）把「自托管上没有声明镜像的地方」写死了。
那句话**容易被读成另一个意思**：「失效的只是 `pipeline.docker.image`，任务级 `image:`
照旧能起容器」。**第二句是错的，而且它已经害过一次**。

推理链看起来很顺：官方 `script-vs-plugin.md`「执行环境」写着「指定 `image` 的脚本任务
在独立容器中执行」「插件任务必须指定 `image`，始终在独立容器中执行」—— 于是
`.cnb.yml` 给 `浏览器安装` / `E2E 关键流程` 各加了一行 `image:`（先是写在 stage 上、
后来又拆成 Job 级），理由是「它们在**等网络**不在算 CPU，官方镜像里已经装好 headless
shell」。那一版合进了 `master`（`0edf6837` / `0324c7e1`），而 PR #2003 的第一跑就把它
判死（`cnb-cqk-1k550gpp2`）：

```
浏览器安装  error [70ms]
Runner does not enable Docker.
```

**70 毫秒、脚本一行都没执行、前面三十三步全绿。**「无需重下浏览器」那个好处一次都没
兑现，代价是整条流水线在倒数第二步红。

###### 为什么两句官方文档都真、结论却错

`build-node.md` 的「限制」只写了「不能使用基于 Docker 镜像的构建环境（`pipeline.
docker.image` 等不会生效）」—— 它讲的是**声明构建环境**那一档；`script-vs-plugin.md`
讲的是**平台池**那种形态（流水线容器 + 独立容器都由平台自己的容器运行时提供）。两句
各自都对，但「任务级 `image:` 在自托管节点上也能起容器」是**从它们推出来的第三句**，
而这一句没有任何文档背书 —— 只有实测能答，实测的答案是 `Runner does not enable Docker`。

这与 §13.5.3.4.1 那句「`services: docker` 接不回来」是同一件事的另一面：**平台侧没给这台
runner 开容器能力**，所以任何要求它起容器的东西都在起格之前被拒。**「默认不开启」在这里
等于「这一档开不了」**，区别只在于这一次不必去问平台 —— 70ms 的那条报错就是答案。

⚠️ 但别把这句再往前推一格：「平台不给起」推不出「这台机器跑不了容器」。上一版在这里写的是
「节点上没有 docker daemon，平台连『起容器』这第一步都做不到」—— 那半句是**错的**，读数在
§13.5.3.4.1.6。它不影响本条的操作性结论（一格都不写 `image:`），只影响下一步该去找谁。

###### 一个反例：`image:` 写在 **stage** 上，整格 99ms 就红

上面那些讲的是「写得对不对」，这一条讲「写在哪一层」—— 因为**写错层不是不生效，
是整格起不来**。现场（`cnb-0ka-1k5517hk3`，本仓唯一一次「配置在解析期就被平台挡下」）：

```

失败 Stage: 浏览器安装 (status: error)
错误信息: Runner does not enable Docker.
耗时: 99ms

```

上一版把 `image:` / `volumes:` 写在**stage 级**，于是平台按「给这条流水线换构建环境」
去准备 —— 而那正是自托管 Runner 明确不具备的能力（`.cnb.yml` 头注第 1 条）。两层语义
是完全不同的东西：

| 写在哪一层                                  | 平台语义（原文）                                          | 自托管上的结果                                      |
| ------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------- |
| **Job 级**（`- name: X` 里）                | 脚本任务「指定 `image` 时在**独立容器**中执行」           | 语义上可用 —— 但本节点没开容器能力（§13.5.3.4.1.5） |
| **Stage 级**（`- name: X` 直接带 `image:`） | 「当前 **Stage 下的所有任务**默认都在这个镜像环境中执行」 | **整格失败**：`Runner does not enable Docker.`      |

两层语义确实不同（stage 级换的是整条流水线的构建环境，Job 级只给这一个任务起容器），
而**这台节点上两层都起不来** —— 70ms 与 99ms 两次读数说的就是这件事。所以本仓此刻
不写 `image:`；哪天节点开了容器能力，要写的是 **Job 那一层**（`- name: <stage 名>` +
`jobs:` + 同名 Job），`env` / `volumes` / `timeout` 跟着下移 —— 它们本来就该与 `image`
在同一层（一个容器的镜像、挂载、变量、预算说的是同一件事）。

两条判据把这件事钉住，缺哪条都不够：

- `stageLevelImages()`（`scripts/ci/ci-container-plan.mjs`）**点名**写在 stage 上的那一格，
  `tests/ci-container-plan.test.ts` 要求现役配置里它**为空**——「写错层」此前没有任何
  执行者，而它的形态是「配置看着完全正常」；
- `容器计划` 那三行读数里，写错层的那一行排在**最前**：那一格压根跑不起来，比
  「几格进容器 / 桥通不通」更重。

###### 现在的形态：一档，整条宿主机直跑

| 档位 | 怎么写            | 谁在这一档                                                               |
| ---- | ----------------- | ------------------------------------------------------------------------ |
| 唯一 | **不写 `image:`** | 全部 stage：工具链自证 / 安装 / 静态判据 / `每日生产构建` / 浏览器 / E2E |

**为什么不做「主干宿主机 + 少数几格进容器」那半档**：那半档的每一格都要一份新环境、
一次新安装（`node_modules` 含 better-sqlite3 的原生绑定），而不隔离也完全够用 ——
主干的输入就是这份检出。**浏览器那一格当初想买的东西现在由三条通道给**：
① 落点上已有那一件 ⇒ 秒级返回；② 分片自取 + 续传（这台节点唯一走完过 119 MiB 的路，
§13.5.3.5）；③ 才交给 `playwright install`（用它自己 `env` 里的
`PLAYWRIGHT_DOWNLOAD_HOST`）。长期看最省事的一条仍然是**把浏览器预装进节点的落点**
（`scripts/ci/ci-image-plan.mjs` 那份节点镜像计划里就带着这一步），装过一次之后这一格
再也不碰网络。

⚠️ 连带撤掉的一件事：`PLAYWRIGHT_BROWSERS_PATH: /ms-playwright` 那一行**是给容器配的**
（镜像把浏览器装在那儿，落点判据得去那儿找）。带 `image:` 的 stage 既然必然红，这一行
剩下的唯一效果就是**把落点判据指到宿主上一个不存在的目录** —— 「明明装过」与
「一件都没有」在日志里逐字同形（本仓最贵的那类红）。宿主机上不给覆盖就对了，
落点按 `playwrightBrowsersRoot()` 自己推（`%LOCALAPPDATA%\ms-playwright`）。

> ⚠️ **「不给覆盖」这句话后来收窄过一次，但没收掉**（2026-10-21，§13.5.3.4.4）：
> **覆盖本身**又合法回来了 —— 指向**宿主上真实存在**的落点（自托管节点把浏览器放到
> 开发盘，`G:\.cache\ms-playwright`）。仍然要拦的只有**容器那个路径**
> （`/ms-playwright` 在 Windows 宿主上不存在）。所以判据从「`.cnb.yml` 里不许出现
> `PLAYWRIGHT_BROWSERS_PATH`」改成「它不许指向 `/ms-playwright`」，
> 形状那一半（三行必须在**流水线级** env、`TEMP` 与 `TMP` 成对、三者同卷）由
> `tests/ci-dev-drive-root.test.ts` 判。

###### 判据

- `tests/ci-image-identity.test.ts` 的「容器格」一组：允许带 `image:` 的 stage 名单
  **是空数组**，多一格就红；并且带一条**非空转**用例（喂一份真带 `image:` 的配置，
  断言解析器认得出来、并因此与名单不等）—— 名单为空时「解析器永远返回空」与
  「配置真的干净」在结果上无法区分，那正是这条判据要堵的失效形态；
- 同一组还判 `.cnb.yml` 里 `PLAYWRIGHT_BROWSERS_PATH` **不许指向容器那个路径**
  （`/ms-playwright`；撤掉它的理由见上，**收窄**的那一次见 §13.5.3.4.4）；
- `scripts/ci/ci-image-identity.mjs` 的 `platformImageStages()` 与那条读数**保留**：
  `镜像身份` 每跑打一行 `容器格（任务级 image:）：…`，下一次有人加一格时当场看得见
  名字，不必等 70ms 的那句红。

> 与上面两条的分工：§13.5.3.4.1.1 / §13.5.3.4.1.2 讲的是**宿主机**长自哪张镜像（人装机时
> 钉的身份）、以及怎么把节点预装成那张镜像。**那一条是本仓唯一还兑现得了的「镜像」用法**，
> 也是浏览器那一格的长期出路。

##### 13.5.3.4.1.4 「不用平台池，用自托管节点上的容器」——两道门 + 一条桥（ISSUE #1993 收口）

> ⚠️ **射程修订（2026-11-10，ISSUE #3478）**：这一决定对**门禁主列**已不适用 ——
> 主列判据走光后整条迁平台池（§13.5.36）。本节的三件合取继续守着仍在自托管上的
> 每日 / 单跑 / 打包 / GA 判决回调四条手动复验口。

上面三条讲的是**能力**（自托管上没有 `pipeline.docker.image`、Job 级 `image:` 在这台
节点上也起不来、宿主镜像怎么装）。这一条记的是**决定**，因为用户在 ISSUE 里把它说死了，而决定与能力的区别是：
决定写错了**不报错**。

> 原话：「**永远不用平台池，使用自托管节点上的容器**」。

这句话在配置里不是**一个键**，而是三件的合取 —— 前两件判「跑在哪台机器」，第三件判
「这一格跑在什么环境里」。**混起来是这一节存在的全部理由**：

| 那件事         | 配置里的形状                                                               | 写错的症状                                                                                                                                                                                |
| -------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 派到自托管节点 | `runner.namespace: group`                                                  | **静默回落计费的平台池**，而配置看起来一模一样                                                                                                                                            |
| 改派也不许出池 | `runner.tags` 非空、且不含 `cnb:arch:*` 那一族                             | 节点离线/满载时平台**自动改派**，配置一个字不变                                                                                                                                           |
| 用容器         | **Job 级** `image:`（`pipeline.docker.image` 与 stage 级 `image:` 都无效） | 写 `docker.image` = 写了也不生效；写 stage 级 `image:` = 整格起不来（§13.5.3.4.1.3）；而**这台节点两种都起不来** —— `Runner does not enable Docker.`（§13.5.3.4.1.5），所以此刻一格都不写 |

第二行最容易漏，而它的成因不在配置里：官方文档写明节点「离线、被临时禁用，或资源使用达到
上限」时系统会自动尝试改派到其他可用节点 —— 在自托管这一档上，「其他可用节点」就是平台池
（`.cnb.yml` 头注第 5 条记的就是这一次真实发生的形态）。所以**只写 `namespace` 不够**：
它声明的是「优先派到哪」，不是「禁止派到哪」。

###### 一条桥：跨容器存活的浏览器落点（**节点开了容器能力之后**才用得上）

⚠️ 这一段记的是「哪天这台节点有了容器能力、那两格改回去」时要一起补的另一半；
此刻没有容器格，桥是 `none`（`describePlan()` 照打这一行）。

「用自托管节点上的容器」还有一半，是第一眼看不出来的。Job 级 `image:` **每一格都是一格
新容器** —— 所以 `浏览器安装` 那一格下的 120 MiB 到 `E2E 关键流程` 那一格就不存在了：
不报错，只是每跑一遍重取一遍，而那正是这条档七跑以来的全部卡点。桥就是一行：

```yaml
volumes:
  - comfyapp-ms-playwright:/ms-playwright
```

两条边界：

1. **两格必须挂同一份卷、同一个落点** —— 卷分叉时症状是「上一格绿、这一格报
   `Executable doesn't exist at …`」（红在别处，本仓真实出现过）；
2. **卷是节点级的**（Job 容器没有别的作用域）：同一台节点上的多条流水线共用这一份，
   所以**镜像标签与卷里的二进制版本必须同批升** —— 这一条与 §13.5.3.4.1.3 那条
   「升级 Playwright 要同批改 `.cnb.yml`」是同一件事的两半。

###### 实现落点与判据

`scripts/ci/ci-container-plan.mjs` 从 `.cnb.yml` 读出三件（`pipelineRunnerShapes()` /
`containerStages()` / `plan()`），`describePlan()` 把「几格进容器、桥通不通」打成几行人读的
话，由 `镜像身份` 那一档每跑打一遍 —— 让「这一次跑在什么环境上」不必翻 1000 行 YAML。

⚠️ **runner 必须逐条读，不能读「文件里第一份」**（这一格刚踩过）：本仓 `.common: &common` 锚点里
存着自托管时代的 `runner` / `lock` / 九个流水线级 `env` 键，而该锚点今天**零引用**
（`<<: *common` 在非注释行 0 处）—— 15 条流水线全部自带平台池 `runner`。旧实现「只认第一个
`runner:`」正好读到那份没人继承的模板，于是 `容器计划：runner self-hosted` 这句读数与那句
「自托管上整格会答 `Runner does not enable Docker.`」的警告**射程为零**，而用例还把
`self-hosted` 钉成了期望值。教训与「在册而无人出勤」那一族同源：**判据的输入必须是活引用，
不是"看起来像规格的那一段"**。

它**不碰 docker、不出网**，与 `ci-image-plan.mjs` / `ci-image-identity.mjs` 同一条分工：
能判的只有「声明对不对」，「那台机拉不拉得下来」只有平台侧日志答得出（§13.5.3.4.1.1 第 3 条）。

判据在 `tests/ci-container-plan.test.ts`，正向四条 + **反向复算**（这是这一层最容易退化的地方）：

- 现役 `.cnb.yml` 逐条读完 **15 条全是 `platform-pool`**（4 条自身声明 + 11 条经 `&ga_dispatch`
  展开），且主列那一格点名可读；把主列单独改成自托管形态 ⇒ **只有那一条翻**、其余 14 条不动
  （证明读的是逐条真形态，不是硬编码或整块没读到）；漏掉 `namespace` / 带 `cnb:arch:*` 标签 /
  整块缺掉 三档各自判出不同的读数（`platform-pool` 与 `missing` 刻意分开 —— 前者是显式选择，
  后者的下一动作是「补上」）；
- 现役每一格容器格都挂同一份浏览器落点；删掉卷 / 只给一格挂 ⇒ 判 `broken` 并**点名**；
- `containerStages()` 与 `platformImageStages()` 是同一批格（两个出口，一份事实）；
- 注释里的 `namespace:` / `env:` 里的同名键**不算**声明（本仓注释量极大，一段注释里
  出现这些键是常态）。

⚠️ **一件事别混进来**：池子（`runner`）与容器（Job 级 `image:`）是**两个维度**。
上一次把「能不能用容器」和「能不能用池子」混成一问，结论就成了「要么池子、要么没有容器」
—— 而事实是**这两件事各有各的判据**：`runner` 那两道门管「跑在哪台机器」，
`image:` 管「这一格跑在什么环境里」，而后者在这台节点上的答案是「一格都不写」
（§13.5.3.4.1.5）。混成一问会让「池子」与「容器」互相背锅。

##### 13.5.3.4.1.5 两格退回宿主机直跑：节点没开容器能力，平台在起格之前就拒（ISSUE #1993 收口）

上一条讲的是**写在哪一层**（stage 还是 Job）。这一条讲的是**另一件事**，而它把上一条的
例外档整个否掉了：**这个节点上，任务级 `image:` 连试都试不了。**

现场两跑、两种写法，回的是同一句话：

```
（#2001 / cnb-p4g-1k54valf0，109ms）  失败 Stage: 浏览器安装
（#2003 / cnb-cqk-1k550gpp2，70ms） 错误信息: Runner does not enable Docker.
```

- 第一跑：`image:` 写在 **stage** 上 ⇒ 我们当时归因为「写错层」；
- 第二跑：拆成 `jobs:` + 同名 Job，`image:` 写在 **Job** 上 ⇒ **同一句话、同样的毫秒级**。

⇒ 那句错误的判据**不区分层**：它说的是这个 Runner **没有开容器能力**，任何要求平台
为它起容器的东西都在这条线之外。而平台文档本来就写着（`.cnb.yml` 头注第 1 条抄的原文）：

> 「自定义 Runner **默认不开启 Docker 能力**，构建脚本直接运行在宿主机上」

所以 `script-vs-plugin.md` 那句「指定 `image` 的脚本任务在独立容器中执行」**是对的，
但它的前提（Runner 开了容器能力）在这台机上不成立** —— 前一版把它读成「Job 级是另一种
机制、与 `docker.*` 无关」，读漏的正是那句前提。

###### 处置：退回去，而不是绕过

`.cnb.yml` 那两格**不写** `image:`（默认档 ⇒ 宿主机直跑），`浏览器安装` 走它自己那条
已经量过很多次的链路：**分片自取 + 落点复验**（§13.5.3.5「第七跑」—— 119 MiB 在这台机上
真取完过）。三条随之作废的声明与它们作废的理由：

| 作废的声明                                       | 为什么它只在容器里成立                                                                                                                                                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image: …/playwright:v1.63.0-noble`              | 节点没有容器能力 ⇒ 起格之前就被拒（70~109ms），不是「拉不下来」                                                                                                                                                                                    |
| `volumes: comfyapp-ms-playwright:/ms-playwright` | 没有容器就没有「跨容器」这回事；宿主机上两格本来就共用同一块盘                                                                                                                                                                                     |
| `PLAYWRIGHT_BROWSERS_PATH: /ms-playwright`       | 那个路径在 Windows 宿主上不存在 —— 留着它等于让落点判据去一个空目录找东西，而「装好了」与「一件都没有」在日志里逐字同形（⚠️ **这一条只否那个路径**，不否「覆盖」本身：流水线级 env 里指向开发盘真实落点的那一行是 §13.5.3.4.4 那一档，与容器无关） |

**为什么不用 `allowFailure` 放过那两格**（一条查过的备选）：`allowFailure: true` 的语义是
「任务失败不影响后续流程与最终结果」—— 用在这里等于把「浏览器装不上 / E2E 跑不过」变成
一条**永远绿**的读数。而这一档要的恰恰相反：装不上就得红，只是红在**别的机器能力到位之前
没意义**。所以宁可把整格退回一条**真会红**的链路。

###### 「怎样才允许写回去」

判据只能判**形态**，判不了那台机器 —— 所以前提写成一句话留在两处（`.cnb.yml` 那两段注释
与本条）：**平台真的给这台 runner 开了容器能力**（⚠️ 「或换一台开了容器的机器」这个出路
是上一版的错因果留下的，读数见 §13.5.3.4.1.6 —— 这台机器上的 daemon 本来就开着，缺的是
平台那一档能力与 runner 的 `docker run` 形态）。到那天，两格改回去必须**同批**做四件事，
否则判据会各说各的：

1. `.cnb.yml` 两格恢复 `image:`（**Job 那一层**，形态见 §13.5.3.4.1.3 那段代码块）；
2. `tests/ci-image-identity.test.ts` 的 `CONTAINER_STAGES` 名单（此刻是 `[]`）与
   `PLAYWRIGHT_BROWSERS_PATH` 那一条（两态同向）；
3. `tests/ci-container-plan.test.ts` 的桥判据 —— 它现在拿**夹具**判「挂没挂卷」，
   现役配置一旦有容器格那条「现役」用例会自动走另一支；
4. 本条与 §13.5.3.4.1.3/§13.5.3.4.1.4 的措辞，以及 §13.5.3.4.1.6 末点名那三处
   还写着「没有 docker daemon」的注释与断言话术。

⚠️ 在那之前写回去是**确定会红**的一条，不是「待补读数」—— 这两跑已经把读数补上了。

##### 13.5.3.4.1.6 探针收口：`pipeline.docker.image` 一路走到了 `docker run`，死因是命令行形态（因果订正）

上面几条把两件事写成了一句：「平台不肯为这一格起容器」是**读数**（70ms / 99ms / 109ms
那三次红），「这台机器上没有 docker daemon」是**推论**。后者在文档与配置里被当成因写了好几处，
而它决定的是**下一步去问谁** —— 读成「机器不行」会去找机器，读成「平台没开那一档」才会去找平台。
本条只订正因果，**不动任何操作性结论**：一格都不写 `image:` 仍然对 —— 让它成立要的是别人的
两个动作（能力位 + runner 形态），而本仓连「换一张自己造的镜像」这一格都过不了这台节点的出口
（下面那张表与 §13.5.3.10 第七跑）。

读数取节点自己落盘的 stream-log（`F:\runner\data\orange-ci\stream-log\<sn>-001.log`，JSONL；
`"type":"cmd"` 那行的 `msg` 就是 runner **实际执行**的命令行原文）。三次 `api_trigger` 探针，
声明的是 `pipeline.docker.image`（不是任务级 `image:` —— 那是另一条码路，见下面那张表）：

```text
（cnb-5k3-1k56oe6fk，10-18 13:41，声明 image: node:24）
docker info -f json                                              → exit 0，真 JSON
  Driver: overlayfs / driver-type: io.containerd.snapshotter.v1 / Images: 1
docker pull node:24                                              → exit 0，2.6s
  Status: Image is up to date / Digest: sha256:14078204b6bb268c…
docker run -d --rm … --cpus 16 -m 31g --shm-size 15g
  -v F:\runner\…\cnb-5k3-1k56oe6fk-001~s1g\workspace\:c:\workspace
  -w c:\workspace --entrypoint= --init node:24 cmd /c "ping -n 72060 127.0.0.1 > nul"
                                                                 → exit 1，655ms
docker: Error response from daemon: the working directory 'c:\workspace' is invalid,
it needs to be an absolute path

（cnb-0a7-1k56lmok4，10-18 12:53，声明 mcr.microsoft.com/devcontainers/typescript-node:24-bookworm）
docker pull …24-bookworm      第一遍：开始逐层 Pulling fs layer，13.5m 后退 1
docker pull …24-bookworm      第二遍：exit 1，47.2s
Error response from daemon: failed to resolve reference …: Head
"https://mcr.microsoft.com/v2/devcontainers/typescript-node/manifests/24-bookworm":
net/http: TLS handshake timeout

（cnb-tmn-1k570508d，10-18 15:55，声明自建 comfyapp-ci:ci-node-v1）
docker pull comfyapp-ci:ci-node-v1      → exit 1，27.6s（重试 24.9s）
Error response from daemon: error from registry: … 这镜像不在白名单.
this image is not in the allowlist.
docker inspect --type=image "comfyapp-ci:ci-node-v1" > /dev/null   → exit 1，659ms
out-file : Could not find a part of the path 'F:\dev\null'.
    + CategoryInfo : OpenError: (:) [Out-File], DirectoryNotFoundException
```

于是四句被推翻或收窄的话，逐条写清：

1. **「没有 docker daemon」错。** 这台节点上 runner 执行 `docker info` 拿到的是可用 daemon 的
   应答，`docker pull node:24` 真的退 0。
2. **真正拦下 `pipeline.docker.image` 的是 runner 构造 `docker run` 的姿势**：工作目录给
   `-w c:\workspace`、保活命令给 `cmd /c "ping …"` —— 那是 **Windows 容器**的写法，递给一个
   Linux 镜像的 daemon 就得到那句「needs to be an absolute path」。**只有平台能改**（改
   `orange-runner`），不是配置层能绕的事。
3. **「拉不到镜像」要拆成两个不同的死法**，它们指向不同的人：
   - 这台机的 daemon 被配成走**镜像代理**，代理**有白名单** —— 自建 tag 直接被 daemon 回
     `this image is not in the allowlist`（原文前面还挂着一个 DaoCloud 的 issue 链接；那句中文
     在 log 里是 GBK 被按 UTF-8 读出来的乱码，与 §13.5.3.6 那一族同源）。
   - 而 `mcr.../typescript-node:24-bookworm` **不是**被白名单挡的：它开始逐层拉了，13.5 分钟
     没拉完，重试拿到 `TLS handshake timeout` —— **这与 §13.5.3.10「第七跑」那条「这台节点一次
     取不完一个大响应」是同一件事**（Playwright 那 119 MiB 也是这么死的）。
   - `node:24` 既在白名单里也已在本地（`Image is up to date`，2.6s）。⇒ 「能不能拉」是**按镜像
     不同**的读数，不是一条能提前引用的规则。
4. **runner 那条「本地到底有没有这张镜像」的确认语句在这台机上恒假** —— 它写的是
   `docker inspect --type=image "<tag>" > /dev/null`，而这些语句是在**宿主 PowerShell** 里执行的，
   `>` 于是被解析成 `Out-File` 到一个相对路径：`Could not find a part of the path 'F:\dev\null'`，
   镜像在不在都退 1。⚠️ 所以**别把第 3/4 两条叠成「runner 看不见自建镜像」**：这一次
   `comfyapp-ci:ci-node-v1` 确实早就 build 好了（07:33Z = 本机 15:33，比那一跑早 22 分钟），
   而 daemon 报的 `Images` 数与本机 CLI 对得上 —— 「看不见」这个结论**没有证据**，
   有证据的是「pull 被白名单挡」与「inspect 那条语句本身坏」。

把两条码路分开的意义在「谁做什么」那一格（这一版**替换** §13.5.3.4.1.5 里「或换一台开了
容器的机器」那句给出的出路 —— 这台机器已经开着，缺的不是机器）：

| 想用的那一档                              | 缺的是谁的动作                                    | 依据                                                               |
| ----------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| Job / stage 级 `image:`（任务级独立容器） | **平台**：给这台 runner 打开 Docker 能力位        | 70ms 那句红发生在起格之前，节点上的 daemon 根本没被问到            |
| `pipeline.docker.image`（声明构建环境）   | **平台**：改 runner 构造容器的形态                | 已经走到 `docker run`，死的是 `-w c:\workspace` 那半句             |
| 换成自建镜像                              | **平台/人**：白名单，或换一条不依赖 pull 的装载路 | daemon 回 `not in the allowlist`；`inspect … > /dev/null` 恒退 1   |
| 让大镜像真的能拉下来                      | **这台节点的出口带宽**（与镜像无关）              | 13.5m 拉不完一层、重试 TLS handshake timeout，同 §13.5.3.10 第七跑 |

**为什么这四格都不构成本仓现在改配置的理由**：它们要的都是别人的动作，而本仓要的从来不是
「有容器」，是「这一跑更快」—— 那就必须先知道容器这一档**到底快在哪、贵在哪**。
下面那三档是在同一台机、同一棵检出上量的（`--extendedDiagnostics` 与计时来自同一次运行）：

| 工作区放置                   | `tsc` 冷 | Parse   | Check  | `install` 冷 | 每文件 stat | 每文件 create |
| ---------------------------- | -------- | ------- | ------ | ------------ | ----------- | ------------- |
| 容器原生 ext4（命名卷）      | 11.0s    | 0.893s  | 7.654s | 63.8s        | 5.7µs       | 67.1µs        |
| 宿主 NTFS                    | 40.1s    | 26.877s | 7.726s | 59.8s        | 996.0µs     | 3100.6µs      |
| 把宿主目录经 **9p** 挂进容器 | 386.5s   | —       | —      | 1615.2s      | 11059.4µs   | 23042.3µs     |

两棵树是同一棵（6057 文件 / 1120680 行 / 1078381 类型 / 4537219 实例化），所以这组数能直接比：

- **`Check` 两档一致**（7.654s vs 7.726s）—— 差的不是算力。**差的全在 `Parse`**
  （0.893s vs 26.877s），也就是「把 6057 个文件读进来」这一件事的成本。
- 于是那句常被引用的「容器慢」**方向取决于挂载方式，不取决于容器**：容器原生 fs 比宿主 NTFS
  **快 3.6×**，而把 Windows 目录经 9p 挂进容器要**倒贴 9.6×**。前者是 ext4 的元数据便宜，
  后者是 9p 每一次 stat 都要跨一次协议。
- **`install` 那一档基本持平**（63.8s vs 59.8s）⇒ 容器不替「装依赖」省钱。它省的是
  `tsc` / lint / 构建这类**读大量小文件**的步骤，而那正是本仓流水线的大头（§13.5.3.10 的预算表）。
- **进程创建也是同一方向**：同一份 Node `spawnSync` 脚本（200 次起一个 `node -e 0`），
  容器 57ms/次 vs 宿主 126ms/次。⚠️ 这两个数必须由**同一个脚本**量 —— 此前宿主那一档是在
  Git Bash 里跑 shell 循环量的，得到 430ms/次，那里面混着 MSYS 的 fork 模拟，是量具的牙不是机器的牙。
- **`tmpfs` 不是「更快」的那一格**：它的 stat 与 ext4 同量级（5.5µs vs 5.7µs），而 `--tmpfs`
  默认带 `noexec`，冷装直接 `exit=1`（109s 白烧）。拿它提速要先解决 exec 位，收益却不比 ext4 卷多。
- **NTFS 那 40.1s 里有多少是实时杀软**：技术上加一条 `Add-MpPreference -ExclusionPath` 就能量，
  本轮**没有留档**，所以这里不给数字。排除项是**安全决定**而不是性能决定，这台机器上不留。
- **顺带否掉一条看起来更省的路**：用 junction 把 `node_modules` 挂在检出外面**不划算** ——
  74 个逐项联接让 `tsc` 从 39.5s 涨到 78.0s、`eslint` 冷档从 318.5s 涨到 812.9s，
  而联接 `.modules.yaml` 会直接 `ERR_PNPM_MODULES_YAML_READ_IO os error 5`。

⚠️ **这张表缺现在那一档**：上表三行量的都是 `F:`/NTFS 与容器形态，而 2026-10-20 起开发与 CI 都在
`G:`/ReFS（与 `F:` 同一块 NVMe）。2026-10-21 用**同一份量具**在两卷各跑了一遍（stat / create / unlink /
进程创建，空机）：ReFS 那一档的 `stat` 暖是 **77.0µs/文件**、`create` **569.2µs/文件**，对 NTFS 的
296.7µs 与 1226.5µs —— **元数据密集那一族反而快 2–4×**，而进程创建同档（Node 二进制不在被测卷上）。
两条不许混：**这份量具与上面那张表不同尺**（那张的 NTFS `stat` 996.0µs 量的是一次冷遍历，换量具即作废
历史可比性，两栏不许相减）；**这一族快不等于每一格都快** —— 逐格墙钟要看
[`docs/audits/2026-10-21-timing-baseline-refs-volume.md`](../audits/2026-10-21-timing-baseline-refs-volume.md) 那两张表。

**可复用的手法**（这一轮真正值得留下的两件，与本条结论无关）：

- **免提交触发**：`cnb build start-build --event api_trigger --config <内联 YAML>` —— 探针不必
  进 `.cnb.yml`，也就不会被 `master:` 那套门禁牵着跑；配置面与现役流水线完全隔离。
- **取节点侧原始读数**：直接读上面那个 stream-log 目录，**不需要** build scope 的 token，
  而且拿到的是 runner 实际执行的命令行（平台 UI 的日志会把这一层折掉）。

**这句错话术还活在别处，本条不一次扫干净**（改到任何一个时按本节口径**同批改**，否则判据的
注释会与它解释的那条结论相反）。入口是一条检索式，不是一份清单 —— 清单会过期，检索式不会：

```bash
rg -n "没有 docker daemon|连「起容器」|连起容器" --glob '!docs/generated/**'
```

此刻命中 `scripts/ci/ci-env-probe.mjs`、`scripts/ci/ci-image-plan.mjs`、`scripts/ci/ci-image-identity.mjs`、
`tests/ci-image-identity.test.ts`、`docs/guides/ci-node-image.md` 与三份已登记的 `changelog.d/`
碎片（后两者里那句会随发版进 `CHANGELOG.md`）。本条只改了**正文权威源**与 `.cnb.yml` 头注：
那两处是「下一个人先读到」的地方，其余是注释与话术。

##### 13.5.3.4.2 「秒级克隆」与 `runner.cpus` 是同一条限制的两个后果（ISSUE #1959）

上面那张表里这两行的**措辞不一样，成因却是同一个** —— 平台侧把它们分两条写
（「配置无效」/「自动降级」），读起来像两件独立失效，于是很容易推出一个错误动作：
「既然是两条，也许能单独保住其中一条」。

**先说清官方那两句的重心在哪：** 「[秒级克隆](https://docs.cnb.cool/zh/build/intro.md)」
的机制是节点侧拿 **OverlayFS + `docker.volumes` 的 copy-on-write** 复用一份 `.git`
（[pipeline-cache](https://docs.cnb.cool/zh/build/pipeline-cache.md) 原文「基于 OverlayFS 的
缓存即时复制技术」），而 `runner.cpus` 的实现是 **Docker cgroups 的资源限额**。两者要的
是**同一个底座** —— 平台那套容器化构建环境。所以自托管这条路径上不是「坏了两个功能」，
而是**那个底座整套不存在**：没有它，进度条上那句「秒级克隆」也就没有东西可指。

**因此「那我们自己让它在宿主机上转起来」这条路是死的。** 宿主机上装个 Docker、
或者拿 `git clone --reference` / `--dissociate` 手搓一份共享对象库，
确实能让 _某一次_ clone 变快 —— 但它换来的是**一台要自己维护的 docker 宿主或一份
自己维护的共享仓库**，而它省下的那点时间只落在**一次构建的开头**（后面 3000+ 用例、
`next build`、Playwright 一件不减，见 §13.5.3.10 的预算表）。更要紧的是**没有判据**：
「这份共享库还是不是那次 clone 的那个版本」在仓库里没有任何东西会红，属于
§13.5.3.7 那一类「加一层没有执行者的机制」。

**而这条「死」的范围要划清，别把它读成「这件事到此为止」。** 上面判死的是**手搓共享对象库**
那一条（它要一份没人核对的仓库）。平台侧另有一个此前从未进本表的旋钮：Pipeline 级的
`git.enable`（官方语义「指定是否拉取代码」，默认 `true`）。关掉它、由第一档自己 `fetch` 到
一份常驻目录，与「手搓共享库」不是同一件事 —— 对象库由 git 自己维护，每次核对的是同一个
remote。**它今天仍然没有被启用**，缺的不是决定而是**读数**：那 31.5s 究竟花在下面哪一种
形态上，而三种里只有一种是 `git.enable` 动得了的成本 ——

| 那一种                                | 31.5s 的大头在哪            | 出路                                     |
| ------------------------------------- | --------------------------- | ---------------------------------------- |
| ① 每次新 job 目录、对象库从零 `fetch` | 从零搬对象库（实测 56 MiB） | 让对象库常驻（正是 `git.enable: false`） |
| ② 同目录、增量 `fetch`                | checkout 落盘 + 杀软        | `git.enable` 动不到成本，别为它改检出层  |
| ③ 同目录但 `.git` 每次被重建          | 目录活着、对象库重造        | 常驻已有了一半，缺的是别把 `.git` 清掉   |

现在这一格由 CI 的 `工作区复用读数` 一档回答（`scripts/ci-workspace-probe.mjs`）：它打
`cwd` 与 `.git` / `.git/FETCH_HEAD` 的**出生时间**、HEAD 形状（detached / `refs/heads`
条数 / 历史深度 / 浅不浅 / 有没有 remote）、对象库大小，并把逐次对照记进**工作区之外**的账本
—— 写进检出目录就成了未跟踪文件、被结构门禁那一套判，而这一档要的恰恰是「跨检出存活」。
它是**读数、恒退 0**（与 `镜像身份` 同一口径：判的是这台机器怎么被调度，那不是任何一次 PR 的
缺陷；而账本第一跑必然没有对照，拿它当判据就是把第一次接入节点的一跑判红）。

**它自己那一跑的读数（`cnb-f3v-1k57a1o1l`）已经把答案定成 ①**，而且是路径自己说的：工作区
目录名带着本次流水线的 id（`…\runner\<repoId>\cnb-f3v-1k57a1o1l-001~c5g\workspace`）⇒ 每次
构建一个新目录；`.git` / `.git/FETCH_HEAD` 出现在 59s / 58s 前（那一跑 `Prepare` 是 35.5s）、
HEAD detached、`refs/heads` 零条、浅克隆 false、对象库 **57168 KiB**。同一跑的第二格也一并定了：
`node_modules` / `.next` / `coverage` / `playwright-report` **四个都不在场** ⇒ 安装与生产构建都
从冷态起 —— 那两笔（59s / 131s）比克隆那 31.5s 大。**这一句对挪到每日档之后的构建同样成立**
（2026-10-18 起 PR 那一条不再跑构建，但每日那一跑也是**全新 job 目录**，形态①是节点级的、
不是流水线级的；而 PR 那一条现在连「`.next` 会不会在场」这个问题都不再产生）。
**两处随之订正**：① 本节此前按开发机
`.git` 的总量写过「130 MiB」，而 CI 取的是协商后的单 ref，实测 56 MiB，两个数不是一回事；
② 那一跑的 HEAD 是 **merge 提交**（`d399bd34…`），它**不等于** `CNB_COMMIT`（那是源分支 head，
`f2325166…`）—— 所以「真要动 `git.enable` 时那条同批前提」里要比对的变量是
**`CNB_PULL_REQUEST_MERGE_SHA`**，拿 `CNB_COMMIT` 去断言会把绿的一跑判成红（假红比没有判据更
坏：它会教会所有人绕过这一档）。断言本身仍然必须补 —— 少了它，「这一跑跑的是哪份源码」又退成
一句没有执行者的话，那正是本节判死手搓共享库用的同一格理由。

**第二跑（`cnb-f5b-1k57bgqol`）自证了这条链，也当场暴露它自己一处「读了等于没读」**：账本已有
上一跑那条，新跑的 job 目录换成 `cnb-f5b-1k57bgqol-001~ttf\workspace`，于是它自己印出
「结论·①每次新目录」；`→` 与 `※` 这一跑在平台日志里逐字可读（上一跑的两处 `?` 被同一台机器
复核掉了）。但**对照行两跑都印成 `workspace`** —— 平台把每个 job 检出成 `…\<流水线 id>~<随机段>\
workspace`，最后一段恒定，只取 `basename` 就把有区分度的那一半（父目录）丢了。改成 `jobLabel()`
取「父目录名 + 最后一段」，并配判据（两个不同 job 的标签必须不同）。这一格记下来是因为它和本节
开头那条是同一类病：**读数落在日志里读不出来，与没有读数等价**——而它只在真机上、第二跑才现形。

> 这一节**刻意不复制**上面那张表的「Linux 构建机仅支持 arm64/aarch64」那一行：
> 它已经在表里了，复述一遍只会多一处会过期的引用。这里只收「同一个底座的另一个后果」，
> 因为那一格**看起来像一件独立的事**。

##### 13.5.3.4.3 「每次都热态跑」的门槛是工作区路径，不是容器（ISSUE #2022）

> ⚠️ **退役横幅（2026-11-10，ISSUE #3479）**：本节讲的**依赖面缓存槽**
> （`缓存槽读数` 格 + `ci-slot-apply.mjs` 执行档 + `COMFY_CI_SLOT` 开关）已整体退役
> —— 执行面为零（PR 档不再装依赖、其余安装格从不置开关，#3474 评估），机制与四条
> 实测**留作历史**；**构建缓存槽**（`.next` 那一行，第三增量）不在退役之列，仍在
> `每日生产构建` / `单跑构建·生产构建` 承重。现状口径见 §13.5.37。

「自托管慢」最自然的两个猜想是容器（§13.5.3.4.1.6 已经把那条否掉一半）和缓存。实测下来
真正的门槛是第三个、也是更不好挪的那个：**runner 每个作业新建一个带流水线 id 的工作区目录，
作业结束删掉**（形态由 `工作区复用读数` 定死：`…\cnb-<id>-001~<rand>\workspace`）。
因为**要复用的那四样东西里，三样的键里写着绝对路径**：

| 想复用的那一样                      | 它的键里带什么                                                           | 在「每跑换目录」下                  | 能省的那一格                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------ |
| `node_modules`                      | 只带**依赖面**（锁文件 / `package.json` / `pnpm-workspace.yaml` / 补丁） | ✅ 可复用（整树联接）               | `Install dependencies`（当日读数见本节末的三档表；跨天不可引用）⇒ ≈0                       |
| `.eslintcache`                      | **文件的绝对路径** + 内容哈希                                            | ❌ 每跑路径都换 ⇒ 逐条 miss         | 0 —— 曾把它当成最大单项（实测 318.5s→32.3s），那是**同一棵树原地重跑**那一档，不是 CI 形态 |
| `tsconfig.tsbuildinfo`              | 输入文件的绝对路径                                                       | ❌ 搬不动，也不在 `node_modules` 里 | 0                                                                                          |
| `.next` 的**产物**                  | 绝对路径 + 构建产物                                                      | ❌ 同上                             | 0                                                                                          |
| `.next/cache`（Turbopack 持久缓存） | 内容哈希（**不含**工作区路径）                                           | ✅ 换路径照样命中                   | 编译段 95s → 14.9s（实测，见下）                                                           |

⇒ **结论的方向因此改了一次**：把 `node_modules` 缓存起来只买得到那一跳（`Install dependencies`
本身），剩下几格
要一起热，必须先让**路径**稳定，也就是常驻工作区 —— 那是「换缓存」换不出来的，只能改检出形态。

**而 2026-10-22 那次实测把 `.next` 这一格拆成了两半**：`.next` 里的**产物**确实带绝对路径
（搬不动，那一半的结论不变），但 **Turbopack 的持久缓存**（`.next/cache`）**不含工作区路径** ——
换一个工作区目录再构建，它照样命中。所以这一格**不必**等常驻工作区：缓存那一半可以单独接，
机制与读数见下面「第三增量」。

三格实测把「怎么做」也一并钉住了（别按直觉写）：

1. **不能穿过 junction 从零安装。** 装出来的树看着完整（75 项、`.pnpm` 1379 项、
   `@types/react` 在场、版本与主检出逐字相同），但 `tsc` 当场红
   `TS2339 Property 'children' does not exist` —— 机制是**同一份声明经两条路径解析成两个身份**
   （`react` 走联接路径、`@types/react` 走 realpath）。安装必须在真实目录里做。
2. **也不能把装好的树搬/复制进缓存目录。** pnpm 在 Windows 上给 `.pnpm/*/node_modules/*` 建的是
   **绝对路径**联接，换根 = 内部链接全断，红法与「方案不成立」在日志里一模一样。
   ⇒ 唯一正确形态：**缓存目录本身就是安装位置**（就地装），作业把自己的 `node_modules` 联过去。
3. **runner 收尾那句 `Remove-Item -Path <workspace> -Recurse -Force` 实测不穿链** —— 删的是链接，
   缓存本体毫发无损（对照档同样验证）。这一格必须先量：它不成立的话，整个方案是「每跑一次
   自毁一次缓存」，而且**红在别处**，永远指不到这一层。

所以顺序是**先做出处判据，再谈常驻目录**，而这一序不是谨慎：常驻一词在评审桌上天然带着
「这棵树凭什么是可信的」那一句反问，本仓对这句话的口径一直是「环境必须可见」（同
§13.5.3.4.1.2 末段那句「把整棵检出烤进去会让『这一跑跑的是哪份源码』不可追」）。
落下来的那一档叫 **`工作区出处`**（`.cnb.yml` 末段，逻辑与判据在
`scripts/ci-workspace-provenance.mjs` / `tests/ci-workspace-provenance.test.ts`），判三格：

- ① 工作区的树**有没有含**这次事件声明的那一份 —— 三档：与声明面逐字相等 ⇒ ok；声明面是
  HEAD 的**祖先** ⇒ ok 并把父提交与树一起打出来（这才是「跑的是这份码」的证据）；
  都不成立 ⇒ 红；祖先关系**算不出来**（声明对象在本检出取不到）⇒ 「未校验」而不是红。
  **这里先是本档自己踩了一次假红**：上线后连着两跑红在这一格，两次 HEAD 互不相同
  （`7776cc6bfb1f` / `aa0a02578300`）、声明面是 `202c7524` / `c87f48c7`，且两个 HEAD 都不在
  任何远程引用上 —— 因为 `pull_request` 事件检出的就是一枚临时合并提交。而这件事
  §13.5.3.4.2 早已记下（要比对的是 **`CNB_PULL_REQUEST_MERGE_SHA`**，拿 `CNB_COMMIT` 断言
  必假红），本档却把那句结论又犯了一遍 —— **规范里写过的结论不会因为是散文就自动生效**，
  它得落进判据的键名顺序里。所以现在按 `DECLARED_SHA_ENVS` 的顺序取第一个非空者
  （merge 面在前、源 head 面在后），并留下「含不含」这层与键名无关的语义兜底：
  换成别的平台形态（squash、另一种 merge 姿势）时它问的仍是那句真话，而不是某个等式。
  **拿不到声明时同样退成「未校验」而不是红**（「不知道」既不等于「不一致」也不等于
  「一致」，与 §13.5.13 那条同一口径）；
- ② tracked 面上出现的改动必须落在**登记过的写者**前缀下 —— 名单不另抄一份，
  由 `AUTOFIX_DUTIES` 的 `outputs` 派生（给一档加自动修时改的是登记表，抄了第二处就会漏，
  而漏的那一侧静默）；这一格**今天就有牙**：此刻全仓只有两档 `--check --autofix` 会写工作区；
- ③ 未跟踪文件只**取数**、不判红 —— 一条在此刻恒真的断言不是判据，它只会教会人忽略红。
  常驻树落地那天，③ 升级为判据：那时「上一个作业留下的东西被下一个作业当事实」才是真风险。

**它刻意排在所有会写工作区的档之后**：中间位置看到的必然是「干净」，那与没验等价。
**也刻意不写 `ifModify`**（与 §13.5.20 那种「由判据自己导出触发面」相反的一档）：它判的是
工作区的**状态**而不是某棵树的文本，任何收窄都可能正好筛掉真正动了源码的那一次。

**第二增量先落的是读数，不是开关**（2026-10-20）：新增一格 `缓存槽读数`
（`scripts/ci/ci-cache-slot.mjs`，恒退 0，与 `工作区复用读数` 同性质），只回答三问 ——
有没有槽（`COMFY_CI_CACHE_ROOT` 配没配）、该落哪个键、这一跑与它的关系是 `reuse` /
`install-into-slot` / `no-cache` 哪一档。**键复用 `ci-install-deps.mjs` 的
`pnpmInstallFingerprint`，不在这里重算一份 sha**：两处各算一份的漂移形态是具体的 ——
「缓存命中判断」与「碰了依赖面就得真装」不再一致，那时的表现是**依赖不对而门禁全绿**。
四档关系必须分开（没配槽 / 算不出键 / 槽不在 / 槽在但键变了），合成一档之后日志上那句
`install-into-slot` 就说不清是第一次还是有人改了依赖面。

为什么不与开关同批：那一格接的是 `Install dependencies`，**每次构建都要过它**，键算错的代价是所有 PR 装不上 —— 与 §13.5.25 那一刀立的「先让判据在场，再把开关拨过去」是同一条纪律。

**第二增量的执行档已落地，开关已拨**（机制在 #2045、拨动在 2026-10-20）：动作全在
`scripts/ci/ci-slot-apply.mjs`，由 `COMFY_CI_SLOT=1` 才走。不置它时 `ci-install-deps.mjs`
的行为与本增量之前逐字相同（一次槽都不问）；回退 = 摘掉那两行 env。

**第三增量：构建缓存槽**（ISSUE #2158，2026-10-22）。这一格与前两格**不是一回事** ——
但差别**不在「键带不带工作区路径」**（那句是本节过去写错的话，见下面「两臂」段末的订正）：
依赖面那两格的键同样是**纯内容**哈希（`pnpmInstallFingerprint` = `DEP_FILES` 的内容 +
`patches/` 摘要，`scripts/ci/ci-deps-face.mjs`），槽根由 `pnpm store path` 所在卷 + 包名推导
（`cacheRootFacts`），两者都不含作业目录 ⇒ **换一个 job 目录照样命中**。真正的区别是
**缓存的对象**：前两格缓存装出来的依赖树（`node_modules`），这一格缓存 **Turbopack 的编译产物**
（`<仓库>/.next/cache`），且它带一枚默认关的开关 `COMFY_CI_BUILD_CACHE`。实测（同机、同源码、
两次都先清掉 `.next`、只差「缓存目录冷/暖」这一个变量；`next build` 自报的编译段）：

| 跑            | 缓存目录                       | 编译段                           | 总墙钟 |
| ------------- | ------------------------------ | -------------------------------- | ------ |
| 冷            | 一个**空**目录                 | `Compiled successfully in 95s`   | 135.7s |
| 暖            | **上一个工作区**留下的常驻目录 | `Compiled successfully in 14.9s` | 55.0s  |
| 暖 + 改了源码 | 同上                           | `Compiled successfully in 14.8s` | 88.3s  |

⇒ 省的是**整个编译段**（95s → 14.9s，6.4×）；第三跑那一行是**正确性**证据：改了源码再用
同一份缓存重建，产物里出现了新源码的内容（18 个文件命中哨兵、0 个陈旧）—— 缓存按内容失效，
不按路径失效。

机制在 `scripts/ci/ci-build-cache-slot.mjs`（四步，每一步都能单独不成立而不影响构建）：

1. **槽根**与依赖面那套槽**同一个推导**（问 `pnpm store path` 取它所在卷，再拼
   `ci-build-cache/<包名>`）—— 写在 `ci-cache-slot.mjs` 的 `resolveBuildCacheRoot` 里，
   两处各问一次 store 就会有两份「槽在哪」的答案（§12.12）。**两者不同目录**是必须的：
   依赖面那侧的读数与淘汰把槽根下**每个目录**都当成一个键，混在一个根下时它会删掉这边
   正在用的目录。
2. **构建面指纹** = `pnpm-lock.yaml` / `package.json` / `next.config.js` / `tsconfig.json`
   四份的**内容** sha256 ⇒ 槽按面分目录，工具链变了就换一份目录。
   ⚠️ **指纹里不含源码**：源码变了不该换槽（换槽 = 丢缓存，而 Turbopack 自己按内容失效）；
   把源码算进键会把这份机制的收益整个吃掉。
3. **接槽**：`<仓库>/.next/cache` ← **junction** → `<槽根>/<面指纹>`。Next 往里写就是往常驻
   目录写（实测：构建后 `.next/cache` 仍是链接，缓存目录体积在长）。
4. **收尾**：`finally` 里摘链 + 放锁（构建失败也收）。

**边界逐条实测过，不是推的**：

- **runner 收尾不穿链**：平台那句 `Remove-Item -Path <workspace> -Recurse -Force` 实测**不跟着
  链接删**（链接在 `.next/cache` 与在 `.next` 两种嵌套形态各测一次）⇒ 常驻目录活得过作业结束。
  这条与上头第 3 条（依赖面那侧量过的同一条）是**两回事**：那次量的是「链接在 `node_modules`
  里」，这次量的是「链接在 `.next/cache` 里」。
- **摘链摘的是「链接」不是「它指着的目录」**：Node 的 `fs.rmSync(link, { recursive: true })`
  走 lstat ⇒ 链接被判成符号链接 ⇒ 删链接不动目标。这条必须成立 —— 穿链删 = 一次构建把常驻
  缓存整个删掉。判据在 `tests/ci-build-cache-slot.test.ts`（「接上后 `.next/cache` 是链接；
  收尾摘链后**槽里的文件仍在**」）。本机对三个候选原语各量过一次（`rmSync` / `rmdirSync` /
  `unlinkSync` —— 三者都只删链接、都不动目标）。
- **「那个路径上有东西」要问 lstat，不是 `existsSync`**：`existsSync` **跟链走** ⇒ 一个**悬空**
  的链接（目标已被删）会被读成「不在」⇒ 于是去建链接 ⇒ 撞 `EEXIST`。本机实测踩到过这个形态
  （一次实验把 `.next/cache` 指到后来删掉的目录）—— 它不会造成损坏（建链接失败 ⇒ 失败即退回），
  但那句读数会从「工作区里已经有 `.next/cache`」变成「建链接失败（EEXIST）」，**读的人得自己
  翻译**。
- **`.next/cache` 已经是一个真实目录 ⇒ 这一跑不接槽**（本地形态：`.next` 是上一跑留下的）。
  接上去要删掉本地那份缓存 —— 那是对工作区的副作用，不该由一个缓存机制顺手做掉。CI 形态
  （工作区全新）不受这条限制。
- **任何一步不成立都退回「照常构建」**：开关、槽根、指纹、空间四道门任一不成立，或那把单写
  锁没抢到（并发跑不共用一份缓存），就只打一行读数、不改行为。**缓存是加速，不是前提。**

**开关 `COMFY_CI_BUILD_CACHE=1`（默认关），只拨在平台「每日生产构建」与「单跑构建·生产构建」
两格** —— 前者是这台节点上**唯一每天都会发生的构建**，后者是同一份脚本的副本（两格正文必须
逐字相同）。而 runner 每个作业都新建一个带流水线 id 的工作区目录（形态由「工作区复用读数」
定死）⇒ 缓存每次都从零开始。**先让判据在场，再把开关拨过去**（§13.5.25）：判据是
`tests/ci-build-cache-slot.test.ts` 那一档（机制形状），开关才拨。

**为什么不与「每日生产构建」那一格的其他改动同批**：那一格同时跑构建、数产物、冒烟；
缓存槽是**加速**而不是**前提**，它坏了的表现是「慢」而不是「错」—— 与 §13.5.25 那一刀立的
纪律同源，但它落在**每日**档而不是 **PR** 档 ⇒ 坏了第二天才看见，而不是每个 PR 都看见。

这里留一个**被既有判据否掉的想法**，因为它正是那种「不查判据就设计」会设计出来的东西：
原打算只拨 PR 那一格、把 `每日安装依赖` 留成「不走槽的对照臂」。它当场红在
`tests/no-platform-ci-config.test.ts` 那条既有判据上 —— 那条判据比的就是两条流水线的
「命令行 **+ env 赋值**」两组字面必须逐字相同，理由写在 §12.12（同一份脚本长在两条链上
各配一份 env，就是两条链各自漂）。**该让位的是我的对照臂，不是那条判据**。而对照臂其实
并不必要：该比的两侧（未命中＝冷装那一跳、命中＝那一跳根本没发生）在同一条流水线里各自
都有打印，取那句打印即可 —— 拿「另一条不走的流水线」当对照，换来的是漂移风险，付出的是
一条每次构建都要过的链少一个执行者。

机制是照着四个实测数写的，不是反过来（都在本机同一台节点、同一天量）：

| 量的那一格     | 读数                                                                                                                                                        | 它决定了机制里的哪一条                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 建那条链的代价 | 磁盘 **12 KB**；摘掉之后回收 0 KB                                                                                                                           | 接槽不是成本项，所以「命中时做什么」可以写得厚一点（见下 B）                            |
| 一个槽的净盘   | 表观 982 MiB / 83,664 个文件，其中 `nlink==1` 的只有 2,599 个（3.1%）、1.7 MiB；删掉实测**回收 52 MiB**                                                     | 配额按**键控个数**（默认 4）而不按 GB —— 按 `du` 那个 3.5G 定配额会把配额定成一个假数   |
| 冷装           | 全量检出装 69s；只放依赖面输入装 52.6s（节点侧当日同机三档见下面那张三行表：普通装 51s / 建槽 69.2s / 命中 ≈2s）                                            | 命中省的正是这一跳；未命中那一跳不但要跑、还更贵，所以槽不能假装省掉第一次              |
| 接过去以后     | `tsc --noEmit` 退 0、零诊断；`vitest` 三份 29 条全绿。`.bin` 也是从链里解析起来的（真实进程命令行 `<job>\node_modules\.bin\..\@typescript\native\bin\tsc`） | 「整树联接」这一档**不需要 `.next/`**，所以干净检出直接可用；不需要为它再造一层准备动作 |

那三张判据不是随便挑的：`check-allow-builds` 是**真去走 `node_modules/.pnpm` 的事实**的那一条
（链上的树读不出虚拟 store 就会红），`db-schema-ready` 那一条要 `require` 到原生 `.node`。
两条都绿才叫「接过去能用」，只跑一条是把结论建在最不像它的那一格上。

三条只有跑起来才知道的边界，因此进了机制而不是只进文档：

- **A. 作业的运行期写入落在槽里，而依赖树不落。** 一次 `vitest` 之后，`<槽>/node_modules/.vite`、
  `.vite-temp` 的 mtime 对得上起跑时刻，`eslint` 的缓存与指纹（`node_modules/.cache/eslint*`，
  见 §13.5.9）也落在那一侧，而 `.pnpm` **一个条目都没多**。⇒ 树是只读的、缓存是可写的：
  按键加一把 `wx` 单写锁只管住「装」那一跳（并发写同一份缓存不会坏正确性，最坏是彼此把
  对方的缓存判成过期），而跨作业共享那份 eslint 缓存是**顺带的收益**而不是风险。
- **B. 有一笔生命周期写入接不过来。** 本仓的 `postinstall` 写的是**检出的 `.git/config`**
  （`core.hooksPath` + `git lfs install --local --manual`），它不在 `node_modules` 里 ——
  整个跳过 install 的复用路径会少掉它。后果不是这一跑红，而是这一跑里后续任何一次
  `git checkout` / `git lfs pull` 把 LFS 文件拿回一段指针文本。所以接槽成功后**显式补跑**
  `node scripts/install-git-hooks.mjs`（那支脚本自己幂等，走普通安装时补跑也只是同一份配置写两次）。
- **C. 槽里只需要依赖面那几份输入。** 拿 `DEP_FILES` + `patches/` 装出来的闭包与拿整棵检出装的
  **逐条相同**（虚拟 store 1379 vs 1379，两侧差集均为 0），前提是把 `package.json` 自己的
  `scripts` 摘掉（理由就是 B：那一条不属于槽）。复制面因此**不另列清单**，与算键那份
  `ci-deps-face.mjs` 同源 —— 两处各列一份的漂移形态是「槽照旧的一套装、判据照新的一套认」，
  而 B 里那个前提被写进用例钉住（加了补丁必须动键）。

**开关拨下去之后第一次实测到的是「空转」，不是收益**（2026-10-20，#2049 合并后）：节点上
`F:\runner\ci-cache\comfy-app-t3` 没有被创建，CI 全绿 —— 而**回退本来就是绿的**，所以这一格
的绿完全不包含「槽生效了」这个信息。成因在量具那一侧：`fs.statfsSync` 对**还不存在的路径**抛
`ENOENT`（本机实测），而槽根在第一次被建出来之前必然不存在；那句「读不到 ⇒ 按不够处理」于是
把每一跑都判成不建槽。修法不是放宽那条判据，而是**把量具指对量具**：空闲空间是**卷级**事实，
`statfsFreeBytes` 沿同一卷向上找到最近存在的祖先，读到的还是同一个数；真的读不到（盘符不存在、
权限拒绝）照旧 `null` ⇒ 不够。

这一格为什么没被实验台抓到，值得单独记：可丢弃 worktree 那次跑的是 **`reuse` 那一档**，
而 `reuse` 路径根本不问空闲空间；唯一碰 `hasRoomForSlot` 的用例注入的是假读数。
⇒ 分档实现里「第一次才会走到的那一档」必须**至少有一次不注入默认量具**跑过，否则它测的是
替身不是机制（与 §13.6.2 那句「看见绿 ≠ 执行了」同一口径，这里多一型：**看见绿 ≠ 那一档被执行过**）。
用例里现在有两条钉住它：一条不注入 `probe` 而对一个不存在的槽根做出「去建」的决定；
一条把旧的错误断言（「路径不存在 ⇒ null」）反过来钉成新语义。

**同一族还有第二形态：那个下限本身定得过头**（ISSUE #3113）。空闲下限（`FREE_SPACE_FLOOR_BYTES`）
一度是 **20 GiB**，而节点上的实测读数是 `[缓存槽] 不建槽：空闲 16.0 GiB 低于下限 20.0 GiB
⇒ 退回作业内普通装` —— 机制在盘还剩 16 GiB 的时候就永久退化成普通装，而**账面全绿**、日志里
那句读起来像「盘满了」。现在收到 **10 GiB**：这道门要挡的是「盘已经快满了还去建槽」，而一个槽
的净占只有几十 MiB（本节上面那张表里量过：删掉回收 52 MiB，配额本身就是按「个」不是按 GB 定的），
20 GiB 挡掉的是**一半还多的余量**。判据没有因此变松 —— 仍然是「读不到 ⇒ 按不够处理」、
仍然是「不够就不建槽」，改的是那个数。
⇒ 与上面「空转」那条合起来是一条教义：**这类闸门挡得过头与挡得不够，在日志上是同一个形状**
（都是一句「不建槽」+ 一个数），所以那个数必须能对得上「它要挡的到底是什么」。生产侧只有这一个
默认值（构建缓存槽与发布那两处调用点各自显式传 `floorBytes`），改它就是改全部依赖面槽的上限。

**从此往上读收益时，出处只能是那三句打印**：`✓ 走缓存槽（reuse）` /
`走缓存槽（install-into-slot）` / `槽未接管（原因）⇒ 照常装`；再加一条物理核对 ——
槽根目录在不在、里面有没有 `.ci-deps-fingerprint`。日志绿 + 槽根空 = 没生效。

**淘汰那一刀也差点删到别人正在用的树**（写代码时想窄了，这里连同修法一起留档）：
`pruneSlots` 原先按**目录 mtime** 做 LRU，注释还写着「接槽那次会碰到它，所以命中即续期」——
那句是**错的**：接槽是在**作业**里建一条 junction，根本不碰槽目录那一层；运行期的写入
（`.vite` 之类）落在 `node_modules` 里面，也不碰槽根的 mtime。于是「天天被命中的热键」
看起来可能最旧，而并发作业下我的键是 Y、把键 X 判成最久不用**整目录删掉** ——
X 上那个构建的依赖树当场消失。现在的形态：

- 接槽/装槽那一刻写一枚 `.ci-slot-used`（内容就是一个毫秒时刻）—— 这是「用过」的**唯一出处**，
  不靠文件系统时间猜；
- 淘汰要**同时**满足「落在配额之外」与「过了 TTL（26 小时，比最坏的构建墙钟长一个身位）」；
- **读不到邮票的键一律留着** —— 宁可多占 52 MiB，也不赌它没人用。
  ⇒ 代价写明白：盘可能暂时超出 `keep`。这是**用空间换正确性**，方向只许这么换。

`keep` 管盘、TTL 管「有没有人还在用」，这两件事不能由同一个数字管 —— 混成一个就是上面那个 bug
的形状。用例里三条分别钉住：过期才可淘汰、TTL 内一个都不删、没邮票的留着。

**槽根不写盘符，由 `pnpm store path` 推导**（同日另一件事逼出来的订正：这台机器的 runner 从
`F:` 搬到了 `G:`）。原先 `.cnb.yml` 里两处写着 `F:\runner\ci-cache\comfy-app-t3` —— 搬家之后
那句话不会跟着搬，于是槽留在 F: 而这个作业真正用的 store 在 G:（实测 `pnpm store path` 的答案
**随 cwd 变**：从 `F:\AI\…` 答 `F:\.pnpm-store\v11`、从 `G:\runner` 答 `G:\.pnpm-store\v11`、
从 `C:` 的用户临时目录答 `C:\Users\…\pnpm\store\v11`）。跨卷那一刻 pnpm 不再硬链接，
**一个槽的净成本从 52 MiB 变成表观的 982 MiB** —— 也就是「同卷」不是选址偏好，而是这件事
全部收益的前提，所以它必须由推导得到，不能由人抄下来。

现在的规则（`resolveCacheRoot`）：`COMFY_CI_CACHE_ROOT` 若显式配置则优先（那是「这台机器要把
缓存放另一块盘」的出口，用它的人自己承担同卷这件事）；否则在**作业根上**问一次
`pnpm store path` —— 与那次 `pnpm install` 同一条 cwd、同一条解析面，所以答的就是它真正会用的
store —— 取该 store 所在**卷根**下的 `ci-cache/<包名小写>`。问不出 store ⇒ **不设槽**
（宁可不省，也不猜一个卷）。读数那一格会把**来源**与结论一起打印，因为一个孤零零的路径
读不出它是配的还是推的。

**同卷这件事有两条，不是一条**（第二条是别人一次真红教的，不是推演出来的）：

| 那一条同卷        | 破了会怎样                                                                                             | 症状落在哪儿                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 槽 ⇄ **store**    | pnpm 不做硬链接，退化成整树复制                                                                        | 没有红 —— 只有一个槽从 52 MiB 悄悄变成表观 982 MiB（量级看上面那张四数表）                                                                                                     |
| 槽 ⇄ **作业检出** | 作业里 `node_modules` 是指向槽的链接，于是「往 `node_modules` 里挪一个文件」这类 `rename` **直接失败** | 红在**别人的一条用例里**：`EXDEV: cross-device link not permitted, rename '<G:>\…\workspace\.storybook\generated\app-origin.json' -> '<G:>\…\workspace\node_modules\.cache\…'` |

第二行就是 #2049 那批写死盘符的直接后果：runner 搬到 `G:` 之后作业在 G:、槽根还钉在 F:。
所以 `planSlot` 多了一档 —— `sameVolume` 为假 ⇒ **no-cache**，且那句话把 EXDEV 的后果写进去；
读数与执行两条链共用这一个判断（不各判一份，同 `COMFY_AFFECTED_CHANGED` 那条纪律）。
推导出来的根天然满足两条：`pnpm store path` 的答案本来就随 cwd 变，作业在哪个卷，store 与槽
就在哪个卷。**显式 `COMFY_CI_CACHE_ROOT` 那个出口仍然留着**（换盘是真实需求），但它现在被这档
管着 —— 配到别的卷上会被执行档自己拒掉并打印原因，而不是变成别人用例里一条看不懂的 EXDEV 红。

**那条 store 残余已于当晚在节点身份上关掉**（#2050 的 runner 日志，`cnb build
build-runner-download-log --pipelineId cnb-ous-1k5c5lpe5-001`）：节点上那次槽内安装自己写着
`Content-addressable store is at: F:\.pnpm-store\v11` 与 `Packages are hard linked from the
content-addressable store to the virtual store`，而 `fsutil hardlink list` 对槽里一个
`package.json` 数出 **9 个链接名**（store + 各并行检出 + `F:\runner\ci-cache\…` 这一条）。
⇒ LocalSystem 这个 profile 解析到的就是同一个 store，52 MiB/键 那个成本读数是**节点上的**形态。
实测的墙钟（**2026-10-20 同日同机三档**，都取自各跑自己的那句打印，不是从「这格变快了」倒推）：

| 那一档                                 | 节点上的读数                                                                                                                      | 出处                                                                                                                    |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 普通装（对照臂：开关拨了但执行档空转） | `Done in 51s`                                                                                                                     | #2049（`[ci-install-deps] 槽未接管（读不到空闲空间 ⇒ 按不够处理）⇒ 照常装` 之后紧跟着这一句 —— 这一跑同时是空转的自证） |
| 未命中（第一次为该键建槽）             | `Done in 1m 9.2s`                                                                                                                 | #2050（`走缓存槽（install-into-slot）`）                                                                                |
| 命中（接槽）                           | 整步 ≈2s：`00:00:54` 判 `reuse · 键与槽内指纹逐字相同 ⇒ 跳过安装` → `00:00:56` `✓ 走缓存槽（reuse）：作业侧 .git/config 那笔已补` | #2051                                                                                                                   |

⇒ **两句话，第二句不好听但必须写**：① 命中省下的是**整条流水线里最便宜的那一跳**，
按同日读数 51s → ≈2s；② **未命中比不建槽更贵**（69.2s vs 51s，+18s），因为槽里那次装要把
整棵虚拟 store 的目录项新建进一个空目录，而作业里那次是往工作区里写。于是盈亏平衡点是
**每个键命中一次以上才回本**（+18s 的冷成本 ⇔ 每命中一次省 ~49s）。这两个差值都来自
**跨构建**的读数（三条构建的内容与当时的机器负载都不同），所以它们是当日量级、不是精确系数；
本仓的口径是「绝对读数跨天不可引用」——引用时连同这一句一起引。
`package.json` 里被摘掉的 `scripts` 不是那 +18s 的解释（它只会让槽内装更**便宜**）。

**第四档「键变」的节点读数（#2068；2026-10-24 自然发生两例，不是为读数造的）**：这一档
此前只有执行面、没有读数。两次都是真动了依赖面：

| 那一次                                                                       | 键变                      | 那一跳                                                                       | 淘汰那一刀                                        |
| ---------------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------- |
| #2280（Node 26 + 升级依赖；`pnpm-lock.yaml` 598869→597939 字节）             | `9c9ddda9…` → `087da906…` | `install-into-slot`，`Done in 1m 3.7s`（`cnb-h87-1k5l176ti`，stage 96.8s）   | `配额档：淘汰 1 个（ca409070）·超配额但留着 0 个` |
| #2298（standalone tracing 收 styled-jsx；`next.config.js` 12645→13304 字节） | `087da906…` → `4932679d…` | `install-into-slot`，`Done in 2m 25.8s`（`cnb-su5-1k5mgnvl3`，stage 183.3s） | `配额档：淘汰 1 个（2288ce54）·超配额但留着 0 个` |

两跑打的是同一句自证：`install-into-slot · 该键的槽不在（第一次，或槽根被清过）` ——
新键的槽不在，于是**在新键目录里就地装**，旧键目录一个字节都没被写（旧键的输入副本至今
仍是原字节：`9c9ddda9…` 的 `pnpm-lock.yaml` 598869、`087da906…` 是 597939；`next.config.js`
从 12645 变成 13304）。旧键也不是被淘汰的那一个：淘汰落在**另一个**更旧的键上。到 2026-10-27
实读 `G:\ci-cache\comfy-app-t3`，`9c9ddda9…` / `087da906…` / `4932679d…` 三个旧键**都还在盘上**，
与当前键 `c9a7a13e…` 并列为 4 个键 = `MAX_SLOT_KEYS`。

⇒ 三句话：
① 键变 = **新开一个键**，不是把旧键改脏；
② 旧键**不会**因键变被立刻删 —— 它只在「落在配额之外」**且**「过了 26h TTL」时才被淘汰，
而 TTL 比一次构建的墙钟长，所以接在旧键上的并发作业不会被这一刀砍掉；
③ **别把「旧键留下」读成「TTL 保护了它」**：这两跑都打印 `超配额但留着 0 个`，旧键留下靠的是
配额（按 `.ci-slot-used` 排在前三），真正被淘汰的是另一个已过 TTL 的键。两件事分开记，
等「超额但还留着 N 个」那一档出现时才有对照。

**同一把尺子量到的毛边已修**（#2489）：复制进槽的 `package.json` 摘掉 `scripts`，而算键曾对
**原文**取哈希 —— 于是「只往 `scripts` 加一行」也换键（#2330（`0a03628d`）之后 `4932679d…`
与 `c9a7a13e…` 的 4 份输入副本 sha256 全等、键却不同，那一跑 `cnb-h6v-1k5rss9kr` 付了一次
`Done in 3m 41.4s` 的整装）。现在两个面共用 `ci-deps-face.mjs` 的 `normalizePackageJson`
（摘 `scripts` + 固定缩进）：键先规范化再哈希，复制面写进去的就是同一个函数的产物 ——
用例直接钉「槽里那份输入的键 == 作业的键」，以及「只加一行脚本 ⇒ 键不动」。
⚠️ 口径变了 ⇒ **现存所有槽键一次性失效**（下一跑各自冷装一次），这不是零代价。

**2026-10-21 在同一台机上把这四个数重开了一遍**（`G:`/ReFS，臂 = 逐字取 `.daily-gates` 原文、只摘掉
`COMFY_CI_SLOT` 那一行）：普通装 **48.8s（暖）/ 88.5s / 216s（冷）** —— 同一条命令在 25 分钟内跨 4.4×，
所以**「冷态还是暖态」这一格比「NTFS 还是 ReFS」承重**，引用上面那三个旧数时先问它是哪一态；
接槽命中那一臂读到 **13.8s**（旧读数 ≈2s）。⚠️ 而这一臂同时暴露了一条边界：
**接槽形态下 `每日生产构建` 起不来** —— Turbopack 直接
`Symlink [project]/node_modules is invalid, it points out of the filesystem root`，
而本小节第 1 条那句「接过去是干净的」验的是 `tsc` 与 `vitest`，**从没验过 `next build`**。
不接槽那一臂过了 Turbopack（跑到 121.3s 才红在别处）⇒ 这一条红归给接槽，不归给搬盘。

**处置（同日，ISSUE #2081）：每日那一格退回不接槽，PR 那一格继续接。** 三条出路里挑它的
理由不是省事，是读数：`experimental.turbopackAdditionalRoots`（官方为「`node_modules` 是指向
全局虚拟 store 的链」准备的那一格）**在本仓锁定的 Next 16.3.8 里不存在** —— 判法不是查文档，
是在装出来的那份 `node_modules/next/dist/server/config-shared.d.ts` 上 grep；而把
`turbopack.root` 放宽到能同时罩住作业与槽，官方自己就写了「别放宽到家目录那样」——
Turbopack 会 watch 整个根目录，而这里要罩住的是整块 `G:\`。剩下的「让槽树以实目录进作业」
与「每日不接槽」付的是**同一笔钱**（都是往工作区里真写一遍，48.8s 暖），却多出一条新机制。
⇒ 形态定为：**每天多付 ~35s，换回一个能构建的工作区**。

这条差别在配置里**不是**「两边各漂一份」：`tests/no-platform-ci-config.test.ts` 把它收成一条
**登记过的例外**（`DAILY_ENV_ONLY_ON_PR`），钉的形状比「可以不一样」窄得多 —— PR 那一侧必须
正好置着一行 `COMFY_CI_SLOT: "1"`、每日那一侧**一个字都不许出现**（写 `"0"` 也算违规：那是一条
谁都不读的关掉的开关，下一次会被读成「这里本来就该有它」），其余各行仍逐字相同。
四种坏形状（每日补回开关 / 写成 `"0"` / PR 侧被摘掉 / 同键写两遍）由
`PR-only env 例外不是空转` 那组用例逐个点名。

**这条线不认档名，认"后面有没有真构建格"——因此副本的真身也可以是另一族**（ISSUE #2853）。
`单跑<档>·X` 那些前提格的正文由注册表 `scripts/ci-oneshot-gates.mjs` 逐格登记真身（默认 = 每日那一格，
判据是「每个单跑格的正文与它对应的真身格逐字相同」）。`单跑单测·安装依赖` 登记的是
`source: "安装依赖"`（push 那一格，也就是接槽那一族）—— 因为这一档后面只有
`full-suite-run.mjs`（vitest 不是 Turbopack 消费者，而 PR 档的 `受影响用例` 是同一类消费者、
早就在接槽形态下每跑都绿 —— **注意不是 push 档**：那份清单里没有测试格，见 `覆盖率上报`
为何不搬过去那一段），
而 `每日安装依赖` 不接的理由是「它后面背着 `next build`」，那个主语本来就不是这一档。
**这不是把"逐字相同"放宽成"可以不一样"**：比较面一字未松，换的只是"与谁相同"，
而那一格为什么可以换、写成注册表里的一行 + 头注里的一段因果（不是判据里的一个例外名单）。
同批把这条线做成**双向**判据（`tests/no-platform-ci-config.test.ts` 新增那一格）：
① 凡把 `COMFY_CI_SLOT` 置成 1 的安装格，它所在那条档后面**不许**有会真构建的格子
（「置了」认的是 `COMFY_CI_SLOT: "1"` 这一赋值形态，不是"正文里出现过这个名字" ——
改名成 `COMFY_CI_SLOT_MUTATED` 或写成 `"0"` 都等于没接，用 `includes()` 认会同时骗过两个方向）；
② 注册表里指了 `source` 的那些格，配置里**必须真的**把开关置成 1（摘掉那一行原本谁都不红）。
两条各证过一次红：把 `每日安装依赖` 补上开关 ⇒ ①红并点出 `每日生产构建`；
把 `单跑单测·安装依赖` 的开关写成 `"0"` ⇒ ②红并把该格正文原样打出来。
**刻意不判逆命题**（「没有构建格的档就必须接」）：`单跑E2E` 就是那条不成立的逆命题 ——
它清单里没有构建消费者，但它后面那格带 `COMFY_E2E_SERVER: start` 而这一档没有构建格，
`.next` 从哪来没有读数（#2853 期望 2 仍挂着，等一次真派发；历史上那两口的 `total` 都是 0）。

**push 档也接槽（ISSUE #2851）：分档的那条线是「这一档后面有没有会真构建的格子」，不是档名。**
`master 合并复核` 那一档扩成树级校验档之后背着六格（形态复核 / 安装 / 文档链三格 / 工作区出处），
它的 `安装依赖` 沿用了「按策略不接槽」那句话，于是在这一格把开关拨下去之前，
每次合并到主干都要在**全新作业目录**里从零装一遍
（两跑原值：`cnb-5bd-1k68jvmbt` 177.6s、`cnb-9jr-1k68hp05h` 308.4s），而那句「不接」的**理由**
——「后面背着 `next build`」—— 主语上就不是这一档。

这一单**先按「证伪」走，不按「推断成立」走**：真机 push 档只能由一次合并触发，所以先把
**同一份入口、同一份旗标**的另一条臂取回来 —— 文档链那三格与 `工作区出处` 在搬到 push 档之前
本来就长在**接了槽的** PR 流水线上（开关 2026-10-20 拨下、撤档 2026-10-28）。两臂都在同一跑里
读得到「打印的是哪一档」与「后面那几格绿没绿」：

| 那一跑的臂                              | `Install dependencies` 自己打印的                                  | 同一跑里接在链上那几格的原值                                                                                                   |
| --------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| 未命中（为该键建槽）`cnb-btq-1k5uq6pl7` | `√ 走缓存槽（install-into-slot）` · 整格 254s                      | `类型检查` 21s / `生成态文档与源同步` 3s / `API 文档生成与自检` 103s / `文档引用与权威源一致` 3s / `工作区出处` 6s，全 success |
| 命中 `cnb-imr-1k5unh2r9`                | `reuse · 键与槽内指纹逐字相同` → `√ 走缓存槽（reuse）` · 整格 8.3s | `类型检查` 13s / `API 文档生成与自检` 137s / `文档引用与权威源一致` 5s / `工作区出处` 9s，全 success                           |

⇒ 取回来的那些格**没有一格因为那条 junction 红**。说准确一点：push 清单那六格中，
`合并形态复核` 走的入口只 `require` node 内建（不碰 `node_modules`，而 push 档自己那一跑也当场绿过）；
其余四格在两条臂里**都被执行到过、且都是绿的** —— 但按臂数一遍才读得对：
`cnb-imr-1k5unh2r9` 那一跑的 `生成态文档与源同步` 是 `skipped`（`ifModify` 没命中，那一臂执行到的是
三格），四格是由两臂**并起来**才盖满的，不许记成「两臂各跑满四格」。
`typedoc`（这一档里唯一真的解析 `node_modules` 的消费者）在两臂下都跑到绿 ⇒ 推断没被推翻，开关拨过去。

第二行那一跑还顺手否掉了本节早前那句
「键里带工作区路径 ⇒ 换目录即 miss」：链头是**这一个作业独有**的目录
（`…\cnb-imr-1k5unh2r9-001~hjs\workspace\node_modules`），槽在 `G:\ci-cache\comfy-app-t3` ——
**跨作业目录命中是实测形状**，那也正是这一档省得到时间的前提（那句已在「第三增量」开头订正）。

⚠️ **收益不写成承诺，而落地后必须回查**（这一节「代价」那一段就是同一型的四次教训）：
合并后那一跑按同一格取回了原值 —— `cnb-b4k-1k68rhp9m`（`master 合并复核` 整条 success）里
`安装依赖` 打印 `reuse · 键与槽内指纹逐字相同` → `√ 走缓存槽（reuse）`，整格 **16.3s**，
链头是它自己独有的作业目录（`…\cnb-b4k-1k68rhp9m-001~qee\workspace\node_modules`）；
同一格的改动前两跑是 **177.6s**（`cnb-5bd-1k68jvmbt`）与 **308.4s**（`cnb-9jr-1k68hp05h`）。
⇒ **两个方向都不许外推**：① 不许写成「每次 push 都省 160s」—— 这一跑省的前提是**同一依赖面
刚在 PR 档被装进过槽**（跨档命中就是这条机制的形状），未命中那一臂仍然是建槽那一跑（同格
254s 那一型）；② 也不许反过来因为「这次命中了」就把它当恒真 —— 绝对读数跨天不可引用，
引用时连同这一句一起引。
⚠️ **同一次回查没覆盖到的那一格要说出来**：那一跑的 `API 文档生成与自检` 是 `skipped`
（`ifModify` 没命中 —— 这次合并没碰那一格自己登记的收窄面：全表就写在那一格的 `ifModify` 上，
由 `scripts/docs/docs-api-input-closure.mjs` 算出、`tests/ci-incremental-gates.test.ts` 双向核对），
所以「typedoc 在**接槽形态的 push 档**上绿」这一条**至今没有 push 档自己的读数**，
它靠的是上面 PR 档那两臂（同一入口、同一旗标）。
要拿那一格的原值，得等一次真动 typedoc 输入面的合并 —— 那不是可以拿「配置在场」抵账的一格。

⚠️ **这一档敢接的唯一前提是「清单里没有构建格」**，而这句话现在是判据，不是注释：
`tests/no-platform-ci-config.test.ts` 用 `BUILD_CONSUMER_MARKERS` 扫那一档每一格**真正执行的命令行**
（`executableScriptLines()` 丢掉空行与 shell 注释 ⇒ **注释里出现的名字不进场**），
出现 `ci-daily-build.mjs` / `build-desktop.mjs` / `next build` / `tauri build` 任一形态即红并点名是哪一格。
往那份清单里加构建格的人因此必须先回答开关 —— 而不是等一次 13.8s 的死法重演。
**同一张表现在也反向扫桌包那一档**（ISSUE #2883）：`打包·桌面成品构建` 执行的是 `pnpm tauri build`，
它调起 `build-desktop.mjs` 这件事写在 `src-tauri/tauri.conf.json` 的 `beforeBuildCommand` 里、
以及 `.cnb.yml` 那一格的**注释**里 —— 两处都不在上面那个扫描面上，所以补 `tauri build` 之前，
这张表判现役桌包档给的是**假阴性**「没有构建格」（而它的自检用例是绿的，因为那条正例写的是
理想形态 `node tools/build/build-desktop.mjs --release`，不是配置里那一行 ⇒ **正例必须长得像事实**）。
现在两件事都钉住了：按**现役配置**解析出的桌包清单必须扫得出那一格是构建消费者，
且 `打包·安装依赖` **不许**置 `COMFY_CI_SLOT`（要接得先证明 #2521 那扇门在这一档跑得通）。
这一枚标记不是学术问题：#2853 的期望 1 原本要把「桌包的安装格」也接上槽，依据就是这张表的读数 ——
按当时的量程它会答"可以接"。
同批把镜像判据补齐：`DAILY_SCRIPT_MIRRORS` 改名为 `CROSS_LANE_SCRIPT_MIRRORS`（它管的早就不止
每日一条），push 的 `安装依赖` 与 PR 的 `Install dependencies` 从此按**命令行 + env + `timeout`
三样**逐字对账 —— `.cnb.yml` 里那句「`timeout` 也在比对面里」写到这一批**才有执行者**（此前不在）。
四条坏形状（push 摘掉开关 / push 换成别的键 / push 改墙钟 / push 那档长出构建格）各证过一次红。
每日那一档**仍不接**，而它的性质现在要说准确：不是「无解」，是**没验过** —— #2521 已把官方
`turbopackAdditionalRoots` 装进 `next.config.js`（只在 `COMFY_CI_SLOT=1` 时登记槽根），可这些档
从不置那个开关 ⇒ 那份缓解在任何一条有构建格的档上**一次都没被执行过**。撤「不接」之前要先拿
一次真构建验它承重。

顺带把两处散文变成了执行者：**「绝不穿过链装」**（上面第 1 条实测的成因）现在是
`clearJobLink` —— 真要在作业里装，先摘掉作业那条指进槽的链，只摘 reparse point、
顺着它删就是删槽；「退出 0 就算装上」也不再被相信 —— 装完先验槽里那棵产物在不在，
不在就删掉半套、退回普通装（同一型静默失效在 `typedoc` 那格实测过，见 §13.5.17）。
`DEP_FILES` / `FINGERPRINT_FILE` / `pnpmInstallFingerprint` 抽到叶子 `ci-deps-face.mjs`，
是为了断掉「装不装」与「接谁」之间的循环依赖：那两个判断共用一份输入声明，而其中一侧
必须调用另一侧，环留在一个每次构建都要过的脚本上不会当场报错，它报错的形态是将来有人
在其中一份文件加了顶层求值。

还缺的那一格是**平台侧三档收益的实测**（命中 / 未命中 / 键变）：本增量给的是机制与本机的数，
节点上的那三个数要开关真的拨一次才取得到 —— 拿本机的 52 MiB 与 69s 替节点说话，正是本规范
反复订正过的那一型（本机的 69s 与节点普通装的 51s 之差本身就是这一型的现场）。**开关已于 2026-10-20 拨下去**，
所以这三个数从此有出处：`Install dependencies` 那一格自己会打印走的是哪一档
（`✓ 走缓存槽（reuse）` / `走缓存槽（install-into-slot）` / `槽未接管（原因）⇒ 照常装`），
读数取那一句、不取「这格看起来变快了」。其中「键变」那一档只在真有一次动依赖面的 PR 上出现。

⚠️ **那句承诺现在才有第四条**（#2081 之后）：每日那一格改成**按策略不接槽**，而旧实现里
「开关没拨」这一条**什么都不打印** —— 它在日志里与「什么都没发生」逐字同形，读的人分不开
「按策略不接」与「配了槽却没接管」。现在这一档打的是
`槽未接管（开关没拨：这一档按策略不接槽 …）⇒ 照常装`。
同批把状态说准确：**开关不是「两条都拨」，是按档拨**（当时是 PR 接、每日不接；
push 那一档后来也接 —— 分档的那条线见上面「push 档也接槽」那一段），
而那条「两格 env 必须同值」的判据没有因此变松 —— 它现在认一条**形状受限的登记例外**
（`DAILY_ENV_ONLY_ON_PR`），四种坏形状由 `no-platform-ci-config` 的用例逐个点名。

**拨开关之前先补的一处洞**（它属于「打开才会踩到」那一类，所以放在这里而不是增量正文）：
槽里的指纹文件「**在、但这一趟读不动**」原先与「不在」同判，于是被判成「键变了」⇒ 走重装，
而重装失败时那一句是**删掉槽**。并发作业下那棵树可能正被另一个作业接在上面（它是读到匹配
指纹才接的），一次 `EBUSY` 的代价就是删掉别人正在用的依赖树 —— 比「这一跑没省到时间」重得多。
现在 `readSlotState` 把三格分开（树在不在 / 读到什么 / 读不动），**读不动 ⇒ 不接、不重装、不删**，
直接退回普通装；用例里用「同名的目录」造出 `existsSync` 真而 `readFileSync` 必抛的形状钉住它。

第二增量要做的三件事已经由上面那三条实测限定死：槽是**能就地跑 `pnpm install` 的真实目录**、
作业侧只能把 `node_modules` **接**过去（不能穿链装、不能搬树）、以及一把**单写锁**
（并发 PR 同键时两个作业写同一个槽）。收益的三档（命中 / 未命中 / 键变）在那之前不写数 ——
没有执行者的收益表就是 §13.5.3.4.1.1 里「装完不复核安装器退出码」同一族的错。

**「键有没有上限」这件事此前只有执行面、没有读数面**（2026-10-21 补上）：淘汰发生在
`ci-slot-apply.mjs` 里，而日志上只有一句「淘汰 N 个·超配额但留着 M 个」—— 于是
「现在到底有几个键、超额的那几个是被闸门挡着还是真淘汰了」在日志里读不出来，而这一问
正是「键无上限」这句话的落点。现在 `缓存槽读数` 那一格多打一行：

    [缓存槽读数] 键数 5（配额 4）·超配额 1 个（其中被 TTL 挡着 1 个 ⇒ 它们可能正被人用，
    这是用空间换正确性；空壳不在其中，执行档无条件回收它们）·空槽 0 个·当前键已在盘上

⚠️ **这一行的「超配额」是「这一跑之后」的口径，与 `pruneSlots` 同一份**（#2490）：配额的
最后一格留给当前键，而当前键若已经在盘上，它已经在「键数」里数过一次。早先读数把它扣了两次
（`keys` 里数一次、预算里再扣一次），于是「键数 4（配额 4）」也报「超配额 1 个」，执行面却
一个都不删（`pruneSlots` 先在入口 `filter` 掉当前键、再按 `keep - 1` 切）。现在两处一致；
行尾还明说当前键在不在盘上（`当前键已在盘上` / `当前键未落盘（它要占一格）`）——
「键数等于配额却仍报超额」那一眼看着矛盾的情形，成因就写在行里。

配套三件事，缺一件那条读数就答不完整：

- **配额与 TTL 的数字住在读数那一侧**（`scripts/ci/ci-cache-slot.mjs`），执行档从那里取 ——
  漂了之后的表现是「读数说够、执行按另一份算」，而淘汰那一刀是**会删盘**的动作；
- **淘汰在「命中」那条路上也跑**（此前只在「装槽」那条路上跑）—— 于是「不再新建键 ⇒
  旧键永不回收」：依赖面不再变的那段时间里，过了 TTL 的键会一直躺着。而命中是最常走的
  一条路（它每次都在碰缓存根），所以它是回收旧键的**主要时机**；
- **空壳另有一档**：没有产物、没有指纹、没有锁、目录 mtime 过了 TTL ⇒ 回收。它
  **不受配额约束** —— 空壳不是「一个槽」，它是崩在半路的安装留下的渣，既不好用也永远
  不会自己好起来。⚠️ 这里的 mtime 与「按 mtime 做 LRU」那一档**不是一回事**：那一档在
  **有产物**的目录上排序（栽在「天天被命中的热键看起来最旧」那一次），这一档只判空壳 ——
  没有产物的目录里没有任何东西值得保护，而目录自己的 mtime 就是「它从哪儿来」的证据。
  ⚠️ **读数那一格按同一份谓词把空壳从「被 TTL 挡着」里剔掉**（#2494）：空壳没有邮票、
  看起来在闸门内，旧读数会把它数进去 —— 于是同一份盘上「读数说它被挡着」与「执行档
  无条件回收它」同时成立。谓词只有一份、住在读数侧（`scripts/ci/ci-cache-slot.mjs` 的
  `isUselessShell`），执行档从那里 import：依赖方向本来就是执行 → 读数，反向会成环。

⚠️ **配额那一档一个字没改**：仍是「超配额**且**过了 TTL 才淘汰」，闸门内的键一律留着
（用空间换正确性，方向只许这么换）。本批只补了「淘汰的**时机**」与「读数**看得见**」，
以及一档**零风险**的空壳回收。

##### 13.5.3.4.4 落点也要跟着搬：临时根与浏览器落点（2026-10-21）

自托管节点从 `F:` 搬到 `G:` 之后，**检出工作区、pnpm store、缓存槽**三样都在开发盘上了，
而**临时目录与浏览器落点**还留在服务账号的系统盘那一侧。读数全部来自节点自己的
stream-log（`G:\runner\data\orange-ci\stream-log\cnb-<sn>-001.log`）：

| 环节           | 落点（实测）                                                                | 在开发盘 |
| -------------- | --------------------------------------------------------------------------- | -------- |
| 检出工作区     | `G:\runner\data\orange-ci\runner\<repoId>\<job>~<rand>\workspace`           | ✅       |
| pnpm store     | `G:\.pnpm-store\v11`（跟着检出所在卷走）                                    | ✅       |
| 缓存槽         | `G:\ci-cache\comfy-app-t3\<键>`                                             | ✅       |
| **临时目录**   | `C:\Windows\System32\config\systemprofile\AppData\Local\`（`TEMP` / `TMP`） | ❌       |
| **浏览器落点** | `C:\Windows\System32\config\systemprofile\AppData\Local\ms-playwright`      | ❌       |

⇒ 处置：`.cnb.yml` 的**流水线级** env 里加三行（`TEMP` / `TMP` / `PLAYWRIGHT_BROWSERS_PATH`），
都指到开发盘。

**为什么必须写在流水线级，而不是某一格的 `env:`** —— 这一组变量的作用面是**跨格**的：
浏览器装在 `每日浏览器安装` 那一格、跑在 `每日全量E2E` 那一格，两格必须看**同一个**落点。
写在某一格里 ⇒ 那一格看得到、另一格看不到 ⇒ **装好了，探不到** —— 而「明明装过」与
「一件都没有」在日志里原本逐字同形（本仓最贵的那类红）。

**落点判据同批改**：生效落点扑空时，判据会再问一次平台默认根，答「装在 <默认根>，而运行时
只看 <生效落点>」。⚠️ **判据本身一个字没放宽** —— 默认根里有、而生效落点里没有时仍然判不过
（`ok` 仍是假）：运行时只看生效落点，判过它才是假的。这一问只改**读数说的是什么**。
而「装」与「判」之所以还能是同一个落点，靠的是**落点推导只有一份实现**
（`scripts/ci/ci-toolchain-browser-root.mjs`，从 `ci-toolchain-browser.mjs` 里拆出来的 ——
那一族三个文件已经在 900 行硬闸边上）。

**临时根必须事先存在**：临时根不存在时 Node 的 `os.tmpdir()` 仍会把它当临时目录返回，
于是第一笔写就 ENOENT，而日志里读不出「目录没了」。所以 `环境前提` 那一格会把它
**补出来**（幂等，缺了才建）并打印读数；补不出来（权限拒绝 / 盘符不存在）才判红。

**判据**（两处各守一半）：

- `tests/ci-image-identity.test.ts`：「`PLAYWRIGHT_BROWSERS_PATH` **不许指向容器那个路径**」
  （§13.5.3.4.1.3 的那一档在宿主上不成立）；
- `tests/ci-dev-drive-root.test.ts`：三行必须在**流水线级** env（不在任何一格的 `env:` 里）、
  `TEMP` 与 `TMP` 成对且相等、三个落点都是绝对路径且**同卷**、落点推导只有一处实现。

###### 13.5.3.4.4.1 为什么是「一次性的临时根」，不是「跑完再挪」（ISSUE #2939）

诉求原话：「能不能 CI 跑的过程中的东西落在 G 盘其他目录，执行完后再挪到 `G:\Temp`，
这样随时都能清空 `G:\Temp`」。

**仓库侧的答复：`G:\Temp` 本身就是那个「随时可清」的目录；「跑完再挪」这一步不做。**
三格理由，逐格都有执行者或读数：

1. **`G:\Temp` 是逐进程一次性落点，不是归档区。** 两跑之间没有任何东西依赖上一跑留在
   那里的文件：浏览器按 `PLAYWRIGHT_BROWSERS_PATH` 落在 `G:\.cache\ms-playwright`、
   工具链走机器级安装、pnpm store 跟着检出所在卷、缓存槽在 `G:\ci-cache\…`。
   挪过去的字节**没有第二个读者** ⇒ 那条链换来的收益是 0，代价是一次整树拷贝
   （`node_modules` 十几万个文件跨卷重写）。
2. **「跑完」那一刻的钩子在平台上不成立。** `stages` 是串行链，前面一红后面整片
   `skipped`（平台没有 `when:` / `always()` 可依赖，实测 `cnb-dbu-1k5ohq6p4`）；
   `endStages` 虽然「无论 stages 是否成功都执行」，但它与主流程**并发**
   （顺序不由我们定）、且它自己失败不影响流水线状态 —— 拿它当收尾钩子，最该收尾的那一跑
   （红了、被掐了）恰恰可能在主流程的临时文件还在写的时候就去搬。
3. **那条诉求的真正前提是「`G:\Temp` 里只有可以随手删掉的东西」，而它今天是成立的**：
   临时根在流水线级 env 里指到 `G:\Temp`，浏览器与工具链都在别处。要守住的是这个**形状**，
   不是「多一次搬运」。

所以判据判形状、不判动作（`tests/ci-dev-drive-root.test.ts` 两条）：

- **临时根不许落进会被整目录清空的那棵树**：不许在检出根内部（那样「清空临时目录」等于
  删掉正在跑的工作区），也不许与 `PLAYWRIGHT_BROWSERS_PATH` 互相嵌套（两边的清理动作会
  互相误伤）；三行仍然必须同卷（跨卷时「往落点里挪一个文件」会 EXDEV）；
- **`.cnb.yml` 里不许出现搬文件的动作**（`robocopy` / `Move-Item` / `Copy-Item`）：
  下一任执行者读到那条诉求时最容易的动作就是往 `stages` 末尾加一格 —— 而它只在**绿**的
  那一跑上生效，是个「看起来做了」的标本。

**节点侧的清理口径**（不进仓库、也不该进流水线）：`G:\Temp` 可以随时整目录清空；
清之前**别清 `G:\.cache` 与 `G:\.cargo`** —— 那两个是下一跑要复用的缓存，而清空
`G:\Temp` 之所以安全，恰恰因为里面只有这一跑的一次性文件。

##### 13.5.3.5 构建机要准备什么（从首跑读数里反推出来的清单）

自托管最大的成本是「这台机器要自己维护」，而它**不会因为少装了什么就报错** ——
表现是某几条判据以「这台机器探测不到 X」的名义**退出比对**（静默少判）。首跑
（#1959 的 PR 上那一跑）照出来的清单：

| 要准备的                                                | 缺了会怎样（首跑实测）                                                                                                                                                                                                                                     | 配置里的执行者                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **git**                                                 | 自托管机的基本依赖（官方文档原话「必装」）                                                                                                                                                                                                                 | 工具链自证                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Node**（在 `engines.node` 范围内）                    | 什么都跑不起来                                                                                                                                                                                                                                             | 工具链自证                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **pnpm**                                                | 同上（`corepack` 会在缺它时自己去下载 `packageManager` 指的那版，但那是每次构建的额外网络往返）                                                                                                                                                            | 工具链自证                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Python**                                              | `check-app-port-vectors.cjs` 把这一侧归进 `missing` 档、**退出四侧比对**；`log-run-layout` / `api/logs/diagnostics` 直接 `spawnSync python3 ENOENT`；E2E `@critical` 的假 comfy-cli 是一个 Python 包，没有解释器时执行器起不来                             | **`scripts/ci/ci-toolchain-selfcheck.mjs`（编排与打印）＋ `scripts/ci/ci-toolchain-python.mjs`（Python 那一层的机制）**：候选表读 `src/lib/process/python-candidates.ts`（同口径探 `python` / `py` / `python3`，`py` 带 `-3`）。缺件时**按序三条真装通道** —— ① `winget`（入口按**一串落点**找：本账号 → 其他账号 profile → 各盘 `Program Files`；安装 **`--scope user` → `--scope machine` 两条都试** —— Runner 常以服务账号跑，用户级安装它看不见）② `scoop` ③ **官方 embed 包解到检出本地**（固定版本号，不碰系统 / 不需要管理员 / 不依赖包管理器）。**装完一律用同一个探针复验**（不采信安装器的退出码），三条都不成时非零退出并把它写成平台侧人工动作；详见 §13.5.3.5.1 |
| **（说明）缺 Python 那一档在单元测试层是 `env` 档跳过** | 三条验包 / 真跑的用例没有它就跑不了 —— 它们跳过后**在 `tests/conditional-skip-registry.test.ts` 里看得见**（档位 `env`，与 `check-file-structure.test.ts` 的 `!python` 同处置）。机器缺工具是**环境**缺口，本仓的既有口径是「跳过 + 登记」，不是让流水线红 | 守卫是文件顶部的 `PYTHON_OK` 常量。**别写成 `it.skipIf(!hasPython())`**：登记表的扫描器按 `[^)]*` 取守卫文本，守卫里带一对括号会让它整个匹配不上，新增的 skip 站点于是在登记表里**隐形** —— 那正是登记表要防的失效形态                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| git 的可提交身份                                        | `tests/helpers/gate-repo.ts` 那一族（`base-check` / `merged-side-loss` / `deps-freshness`）里夹具的 `git commit` 失败                                                                                                                                      | **夹具自己说话**，见下                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

> **最后一行后来收口了**：夹具那个 `git()` 原先用 `stdio: "ignore"` 把真正的 git
> 报错吞了 —— 那正是本仓反模式表里「报错指不到夹具」的形态，只不过它藏的常常是
> **宿主**。当时留作已知开口是因为「拿不到那句报错」（复现要先有一台能复现的
> Windows 机）。现在改成把 `stderr` 拼进抛出的消息里 —— **不需要先有那台机器**：
> 下一台机器上它自己会把那句话打出来，这一格才第一次可诊断。

> **日志本身也会失真，而且它的成因与上面「缺件」那一族毫无关系**（#1959：
> 「构建日志有乱码，需要解决」）。形态是 `工具链自证通过 ✓` 在平台日志页上变成
> `宸ュ叿閾捐嚜璇侀€氳繃 鉁?`。**逐字节复算**（不是推断）：把 `宸ュ叿閾捐嚜璇侀€氳繃`
> 按 UTF-8 取字节、再按 GBK 解，正好回到 `工具链自证通过`；末尾那个 `?` 是 `✓`
> （U+2713，UTF-8 三字节 `E2 9C 93`）被 CP936 解出 `鉁` 之后剩下的**孤字节**。
> 也就是说 **Node 写出去的 UTF-8 被按 CP936 解码了**。
>
> 旁证在同一条链上：同一份 runner 日志里 `Set-Variable : 缺少参数"Exclude"…`
> （**PowerShell 自己打的**，连 `行:1 字符: 5` 都在）是**完好中文**。两个方向互为
> 对照，所以「谁按什么编码解码」这一格是可判的：**抓取端按宿主的 ANSI 代码页解码**
> —— PowerShell 顺着它写字节所以是好的，而 Node / pnpm / drizzle-kit **无条件写
> UTF-8**，所以它们打的每一个非 ASCII 字符都花。清点那一跑全部带非 ASCII 的输出：
> 干净的只有 PowerShell 那几行与抓取端回显的脚本行（那是抓取端自己的字符串），
> 其余全花。
>
> 处置分两层，按「谁的事实」分：
>
> - **仓库侧（已做）**：新增 `scripts/ci/ci-console-encoding.mjs`，流水线第一步
>   （`工具链自证`）**先纠编码再打印任何中文** —— `chcp` 与
>   `[Console]::OutputEncoding` 都钉成 UTF-8。它们改的是**控制台对象**上的设置、
>   同一控制台里的进程共享它，所以第一步设、后面的 stage 都受益。`环境前提` 那一步
>   把宿主代码页当**读数**打出来（非 UTF-8 时话术里直接给下一动作）。
> - **宿主侧（在人不在仓）**：若已纠而读数仍不是 UTF-8，说明这台节点的控制台设置
>   没有传递到后续 stage —— 在那台机上把系统区域设成
>   「Beta: 使用 Unicode UTF-8 提供全球语言支持」，或让 Runner 服务以 UTF-8 控制台
>   启动。
>
> ⚠️ **能判什么、不能判什么（别把它写成本仓没有的判据）**：**不能**判「日志里到底
> 有没有乱码」—— 抓取端的解码发生在本进程之外，本进程看不到自己的字节被怎么解。
> 能被机器判的只有**宿主当前的代码页读数**、以及纠正动作有没有真的把读数改到
> UTF-8（`tests/ci-console-encoding.test.ts`）。也**不判红**：编码不对只让日志难读，
> 不会让哪一步算错，把它判红等于拦住与之无关的变更。

> **「工具链自证」这一条有一段自己的教训**（#1959 第二轮）。它最初对 Python 写的是
> 裸的一行 `python -V`，而门禁那边探的是 `["python3", "python"]` —— 于是这一步在
> 「宿主机只有 `python3`」的机器上**红得与「压根没装」逐字同形**，而它本来要回答的
> 恰恰是「门禁要的那个解释器在不在」。

**根因不是「探错了一个名字」，而是同一件事有四份写法在漂**：门禁脚本、

> `.cnb.yml` 的就地 PowerShell、E2E 假 comfy-cli 夹具、`tests/helpers/python-exe.ts`。
> 把它们改成同一串字符串不解决问题（第四份仍会漂），所以**收成一处事实源**：
>
> - **候选名 / 顺序 / `py` 要带 `-3` 只有一处**：`src/lib/process/python-candidates.ts`；
>   「真起一次确认」连同候选遍历收在 `src/lib/process/python-resolve.ts`，由 E2E 夹具
>   与 `tests/helpers/python-exe.ts` 直接取用。
> - **「退避着起解释器跑一个脚本」另有一份**：`src/lib/process/python-run.ts` 收走三件跨调用点
>   同形的事 —— `pythonAttempts()`（顺序与每个候选的 argv，转调上面那份判据）、
>   `isInterpreterMiss()`（`ENOENT` 与退出码 127 **同因**）、`forEachOutputLine()`（按行切分）。
>   调用点（`src/app/api/custom-nodes/route.ts` 的三条链）不再自写候选表；
>   **平台字面量只住在 `python-run.test.ts`**，调用点的用例取 `pythonCandidates()` 当期望 ——
>   两边同时写死一串字面量时一起错也一起绿，那正是台账 A14 的成因。
> - **跨宿主的两处保留文本副本、由用例对账**：`scripts/gates/check-app-port-vectors.cjs`
>   是 `.cjs`（`require` 不到那份 `.ts`），`scripts/ci/ci-toolchain-selfcheck.mjs` 刻意不
>   `import` 它（这一步要在「Node 模块链还没被证明可用」的机器上也能给出可读输出）。
>   两份副本由 `tests/ci-toolchain/（按 describe 组拆分的多份）` 逐项对账 —— **漂了就红**。
> - **逻辑从配置里搬进脚本**：那一步原先是一段 ~70 行就地 PowerShell（探 Python、
>   `winget` 当场装、打印取证），而**配置里的逻辑一条判据都测不到它**
>   （`.cnb.yml` 只在平台上跑，本地一个执行者都没有）。现在它是
>   `scripts/ci/ci-toolchain-selfcheck.mjs`，能被单测直接跑；判的是 git / node
>   （含 `engines.node` 的 caret **上界**）/ pnpm / Python 四件。
> - **红的时候必须给下一动作**：`CommandNotFoundException` 分不出「装了 Python 但没进
>   PATH」与「压根没装」，而处置不同（改 PATH vs 去装一个）。失败分支把这两条处置
>   直接打印出来，并指向本节；
> - **红的时候还要把「这个执行账号到底看得见什么」打出来**（#1959 第三轮）。现场是
>   同一台机器上**人机读数相反**：有人在**自己的会话**里跑出 `python -V` →
>   `Python 3.12.2`，而构建步骤报「`python3` / `python` / `py` 一个都没有」。两者
>   不矛盾，是**执行身份不同** —— 自托管 Runner 以服务 / 代理账号跑、用的是**机器
>   PATH**（或它自己那份环境），而 python.org 安装包的默认选项
>   「Install for me only」只写进**安装者那个用户的** PATH。两种情形在日志里逐字
>   同形，而处置相反。所以脚本的失败分支连**执行账号名、PATH 逐条、解释器在盘上的
>   命中情况**一起打印 —— 取证不需要有人远程登进那台机器，下一跑自己会说。

> **取证落点按「这台机的实际布局」问，不按「我们指望它装在哪」问**（同一轮第二跑
> 当场订正的）：最初只查标准落点（`LOCALAPPDATA\Programs\Python` 一族），读数是一族
> **零命中** ⇒ 会得出「这台机真的没装」；可同一份日志的 PATH 里明明带着
> `D:\Users\<name>\...` 与 `D:\Program Files\...` —— 这台机把用户数据与程序放在
> `D:` 盘，解释器根本不在标准落点上。**只查标准落点会反向误导。** 现在
> `scripts/ci/ci-toolchain-selfcheck.mjs` 的落点清单一处定义、三处用（取证 / 装后回找 /
> 安装），扩成三类：**标准落点** + **本机 PATH 上出现过的盘符下的同类位置**
> （从 PATH 反推盘符，不写死 `C:` / `D:` —— 写死等于又假设了一遍）+
> **其他账号 profile 里的按用户安装**（`<盘>:\Users\*\AppData\Local\Programs\Python`）
> —— 最后一类正是「`yuedu` 会话答得出来、`NT AUTHORITY\SYSTEM` 构建账号答不出来」
> 的那一格，也就是这条路径最初的症状。
> （探盘符时**不要按 `path.delimiter` 切**：它是**跑判据的宿主**的分隔符，开发机上是
> `:`，而盘符自带 `:` —— 一按 `:` 切就把 `C:\` 切成 `C` 与 `\`，盘符一个都认不出来。
> 在整串 PATH 上直接匹配「行首或 `;` 之后紧跟 `X:\`」即可。）

> **第四轮：e2e 那一档也有了自己的 Python 前置。** 假 comfy-cli 是一个 Python 包，
> 缺解释器时主链路那条 `@critical` 只会以「执行器收口失败」红 —— 一件事被报成两条
> 功能红，而报错不指向真因。现在 `scripts/e2e/e2e-run.mjs` 在起 Playwright **之前**判一次
> （`e2e/support/preflight-python.mjs`），判红**不放行**（与同批的浏览器预检同口径），
> 出口指向 `scripts/ci/ci-toolchain-selfcheck.mjs`。同批修掉一个真 bug：`fakeExecutorEnv()`
> 交给应用的 `COMFY_CLI_PYTHON` 是个**裸名字**（`python` / `py`），而应用侧直接 `spawn`
> 它 —— Windows 上 Node 不认 PATHEXT，裸名字必然 `ENOENT`。现在 pre-flight 把它解析成
> **绝对路径**，经 `E2E_PYTHON_PREFLIGHT` 带进 `playwright.config.ts`；读不到时退回裸
> 名字（那一格是「不知道」而不是「没有」，别把手工 `pnpm exec playwright test` 弄崩）。

> **同一份 `run()` 探四件工具，只有 pnpm 那一格会红 —— 因为它唯一可用的形态最「绕」**
> （PR #1961）。首跑读数：`== git ==` / `== node ==` / `== python ==` 都答得出来，
> 只有 `== pnpm ==` 空着 ⇒ 流水线第 1 秒停下、后面 30 个 stage 全 `skipped`，
> 而那台机器上 `pnpm install` 本来跑得好好的（**一条不成立的结论比没有结论更贵**）。
>
> 差别的来源是**可得形态**：git / node / python 都是 `.exe`，裸名字交给 CreateProcess
> 就能命中；而 corepack 摆在盘上的 pnpm 是三个形态（无扩展名 shim / `.cmd` / `.ps1`），
> **Node 一个都起不来** —— shim 是 `#!/usr/bin/env node`（libuv 不解析 shebang）、
> `.cmd` 只有 cmd.exe 解释（实测 `EINVAL`）、唯一能用的 `.ps1` 要 PowerShell 宿主。
>
> 于是这一格有三处同批修（缺任一处那一格仍然红）：
>
> 1. **`.ps1` 无条件进候选表**：它此前要 `PATHEXT` 声明才进得来，而 Windows 默认的
>    `PATHEXT` **从不含 `.PS1`** ⇒ 唯一能跑的形态一个候选都命中不了，
>    `whichCommand()` 返回 `null`、上层报「没有任何可用的 pnpm 形态」；
> 2. **`.ps1` 交宿主起**：直接命中的 `.ps1` 此前落在「真起一次」那档、返回
>    `prefixArgs: []` —— 即「拿 `.ps1` 当可执行文件起」。这一档**在开发机上判不出来**
>    （POSIX 的探针会把「起一个 `.ps1`」报成功），所以按形态分派：Windows 上的 `.ps1`
>    直接交 `powershellHost()` 给 `-File`，没有宿主时判 `no-powershell-host`；
> 3. **自证那一步按 `PATH × 扩展名` 解析**（`findPnpm()`），不再裸起一个名字。
>
> **第四处是同一条链上最容易漏的一环：探针参数必须交给垫片。** 上面三条把
> `pnpm.ps1` 找出来之后，`findPnpm()` 还会**真起一次**它来确认能不能用 —— 而那次起
> 只把宿主前缀（`-NoProfile -ExecutionPolicy Bypass -File <shim>`）交了过去、
> **没把 `-v` 接在后面**。后果与前三条逐字同形：垫片收到空参数，corepack 的
> `pnpm.ps1` 会打 usage 并**退非零**（实测无参数 `pnpm` 退非零、`pnpm -v` 退 0），
> 而 `runProbe` 正是以退出码判「起没起来」—— 唯一可用的形态被否掉，读数照旧
> `== pnpm == (pnpm 不可用)`。
>
> 这一环**单测当时全绿**：注入的 `probeRun` 一律返回成功，而「交出去的参数对不对」
> 它从不看。所以判据要反过来写 —— 注入的 `probeRun` **复刻真垫片的语义**
> （没收到 `-v` 就退非零），并逐条断言两处调用点交出去的参数里都有 `-v`、宿主前缀
> 一件不少。教训归一行：**「判据能跑」不等于「判据问的是真机上那个问题」**。
>
> 判据与回归见 `launch-and-build.md` §2.1.1、
> `tests/dev-launcher-toolchain-gate.test.ts`、`tests/ci-toolchain/（按 describe 组拆分的多份）`
> （修复前 9 条全红；探针参数那一条同样反向复算过 —— 去掉 `-v` 当场点名）。

> **四处的修法都落在「候选找得到」，于是失败读数也得跟着长到那一层**（#1961 第五处）。
> 上面四处排掉之后，`pnpmForensics()` 仍然只答一个问题：**PATH 上命中在哪几个目录**。
> 而那一步真正要判的是**下一个**问题 —— 命中的这几处里**有哪个真被试过、各自怎么败的**。
> 这条链上连着几轮的红都出在这条缝里：候选表全对，败在**探它的方式**（最典型的是
> 「`.ps1` 找到之后探它时漏了 `-v`」，垫片收空参数退非零、唯一可用的形态被否掉）。
>
> 所以 `findPnpm()` 的失败路径另交两条读数：`tried`（**在盘上但没起起来**的候选，
> 按尝试顺序）与 `hostFound`（解释器宿主在不在），一并由 `pnpmForensics()` 打出。
> 后者单独就能收口一整档猜测：**宿主都不在 ⇒ 这几个形态谁也解释不了**，
> 不必再回去翻候选表。
>
> 形态教训一句话：**取证要长到「判据真正在下判断的那一层」**。前三处的取证答的是
> 「文件在不在」，而判据答的是「起了之后行不行」—— 两件事之间那条缝，日志里此前
> 一个字都没有，于是每一轮都只能靠再猜一个修法去填。

> **「判」与「能跑」之间差着一步**（#1959 第五轮）。第三轮把失败话术改成自带下一动作，
> 实测的收获是**一条更清楚的报错** —— 那台节点上确实没有 Python，于是流水线在**第一个
> stage** 断掉、后面 28 个 stage 全 `skipped`，一条门禁判据都没跑到。所以那一步从
> 「只判」变成「**判 + 装 + 复验**」，三条形态差异各有一个来源：
>
> - **Windows 上必须机器级**：Runner 是服务账号，而 python.org 安装包的默认选项
>   「Install for me only」与 `--scope user` 都只写**安装者那个用户**的 PATH ——
>   那正是「人在自己会话里 `python -V` 答得出来、构建步骤一个都探不到」的成因。
>   机器级要管理员权限，本入口**不假设有**：没权限时把 `winget` 的原话原样打出来；
> - **装完必须复验**：安装器退 0 不等于解释器已在 PATH 上（机器级安装要新会话才刷新）。
>   复验拿不到就如实报「重跑一次即可」，**不把安装器的退出码当结论**；
> - **POSIX 上不猜包管理器**：Linux 在 `apt-get` / `dnf` / `apk` 里挑**第一个真存在**的，
>   且刻意**不调 `sudo`**（无人值守的流水线里一次权限提示 = 一次挂死，权限那一层归平台
>   侧的人）；macOS 只认 `brew`，没有就给 python.org 这条出口。
>
> 同一份实现有两个调用形态：整机自证（流水线第一步，判 git / node / pnpm / Python 四件）
> 与 `--python-only`（E2E 之前那一步，只答 Python 一格，且**每次都把用了哪个解释器打出来**
> —— 第一步那段是成功即静默的）。两者调的是同一份 `findPython` / `installPython` /
> `pythonForensics`，不造第二套判据（§12.18）。

> **由此得到一条「装没装」的判读顺序**（同机上人机差异不是异常，是两种 PATH）：
> 看失败分支打出的三样 —— **执行账号**（是 `NT AUTHORITY\SYSTEM` 这类服务账号、
> 还是某个用户？这决定它读的是机器 PATH 还是用户 PATH）、**PATH 逐条**、
> **盘上命中情况**：**盘上命中而探测不到命令** ⇒ 装过、只是这个账号看不见
> （改 PATH 或机器级重装，**别重复装**）；**盘上也没命中** ⇒ 这台机真的没装
> （此时 `winget` 那条路是对的）。缺了这份打印，两种情形都只能靠猜。

> **`winget` 那一步还有两个形态细节**（都从现场读出来，也都在那一步的实现里）：
>
> - **它常年在盘上却不在这个会话的 PATH 上** —— `%LOCALAPPDATA%\Microsoft\WindowsApps`
>   那条按用户追加的路径要新会话才生效，所以除了 PATH 还要**按落点再找一遍**，找到就用
>   绝对路径起它。少了这一条，「机器上明明有 winget」会被读成「没有」。
>
>   **而「按落点再找一遍」的落点是**一串**，不是本账号那一个**（#1959 第四轮）。
>   这条与下面那条 scope 的教训**是同一个错认的两半**：`winget` 是**按用户**安装的
>   MSIX 别名，落点在**装它的那个用户**的 profile 下；而我们实测的构建账号是
>   `NT AUTHORITY\SYSTEM`，它的 `%LOCALAPPDATA%` 是
>   `C:\Windows\system32\config\systemprofile\AppData\Local` —— 那里**结构上
>   不可能**有 winget。所以只探本账号时，日志报的是「盘上也没找到 winget」，真因却是
>   「找错了账号的 profile」：**装 scope 错了、找入口也错了，只修一处那一步仍会红在
>   同一个位置**。
>
>   > **由此得到那条反复出现的推理**（第三轮写进取证打印、第四轮才写进查找本身）：
>   > 凡按账号 / 路径判「有没有」，先问一句
>   > **「我找的这条路径，这个账号结构上可能有吗」**。漏问这一句，红的位置就总与要
>   > 回答的问题无关。
>
>   **修法不是再写第二份落点清单**（那正是反模式里的「第二轮子」）：把上一笔为 Python
>   取证建的「盘符从 PATH 反推 + 其他账号 profile」那套证据抽成
>   `pathDrives()` / `userRoots()`，**一处定义、两处用** —— `pythonInstallRoots()`
>   与 `wingetCandidates()` 读同一份来源（现场那台把用户数据放在 `D:` 盘，用 PATH
>   反推正好拿到它，写死 `C:` 就会漏）。
>
>   `wingetCandidates()` 的候选串是「**本账号 → 其他账号的 `AppData\Local` → 各盘
>   `Program Files` → `%ProgramFiles%`**」。三种「基」的拼法**不同**，所以要分开拼
>   而不是套一个通用后缀：本账号的 `%LOCALAPPDATA%` 已经是 `…\AppData\Local`；
>   其他账号还要补 `AppData\Local`；机器级直接就在 `WindowsApps\` 下 —— 套后缀会把
>   用户 profile 那几条拼成**不存在**的路径（这一笔实现时正是这么错的，被用例当场
>   照出来）。逐个判在不在盘上（别人的 profile 常常读不动 —— 读不动与不存在都当没有，
>   不抛）。找到谁的 `winget` 都能用：`--scope user` 装进的是**当前执行账号**的
>   profile，与那个 `winget.exe` 属于谁无关。
>
>   判据：`tests/ci-toolchain/（按 describe 组拆分的多份）` 直接调 `wingetCandidates()`（列目录
>   那一步可注入 —— 真实现读 `fs`，在 Linux 上恒空，不注入这条用例就随环境静默恒
>   绿），三条钉住**候选里确含其他账号 profile 与反推盘符下的位置**、**别处 profile
>   读不动时不抛**、**一个落点都不在时不编路径也不发起安装**；已用「把这两类来源
>   去掉」反向复算会红。
>
> - **`--scope user` 一个不够，要连机器级一起试**。`--scope user` 对
>   `NT AUTHORITY\SYSTEM` 这种没有真用户配置目录的服务账号，要么装不上、要么装到一个
>   **这次构建之后的会话也看不见**的地方 —— 结果与「压根没装」逐字同形。所以顺序是
>   先 `--scope user`、不行再 `--scope machine`，两条都试过仍找不到才认输，并把
>   「试过什么」写进失败原因（下一步读到它的人不必再猜是「装不上」还是「装对了但
>   看不见」）。

##### 13.5.3.5.1 「既判也装」的三条通道，与「装完必须复验」（#1959 第三轮）

上一条把 `winget --scope user` 写成「真的没装时的那条路」。**实测这条路在本节点上也走
不通**，两次跑各照出一半：

| 跑次                               | 读数                                    | 为什么                                                                                                                                                                                             |
| ---------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 第二跑                             | `（盘上也没找到 winget，跳过自动安装）` | `winget` 在 `%LOCALAPPDATA%\Microsoft\WindowsApps` 下确实**不在构建会话的 PATH 上**（按用户追加的路径要新会话生效）—— 所以先按标准落点找一遍是对的，**但那时脚本连落点也判成了不在**               |
| 第三跑（按落点找到 `winget` 之后） | `winget` 起得来，但**装不成**           | 两条子原因：① 仓库没有与 `msstore` 源达成协议 ⇒ 交互式询问被非交互宿主读成「否」；② `--scope user` 走 `msstore` 源时要 `--accept-msstore-source-agreements`，而它**要管理员**，`--silent` 下起不来 |

于是「既判也装」按**三条通道按序**收口，找到一条能用的就停：

1. `winget install --scope user` —— 能过就走它，最省事（含按标准落点找 `winget`）；
2. `scoop install python` —— 开发机常见，按用户、无管理员；
3. **按需下载官方 embed 包解到检出本地**（`python-embeded/`，**固定版本号**）——
   前两条都够不着时的兜底，也是这台节点上**唯一真跑通过**的一条：zip 解出来就在那儿，
   不碰系统、不需要管理员、不依赖任何包管理器。本仓只需要解释器本身（`zipfile` /
   `json` 都是标准库），所以 embed 包**不带 pip** 也不影响。

固定版本号是刻意的：取 `latest` 会让同一个提交在两台节点上装出两个不同的 Python，
而这一步的读数（`== python ==` 那行版本号）是要拿来比对的。

**「装上了」不等于「能用了」——复验不许采信安装器的退出码。** 安装器报成功、而解释器
仍然起不来（解压坏了、杀软拦了、PATH 还没生效）都是真有的形态；下一个人读的是
`== python ==` 那一行有没有版本号。所以 `main()` 装完**一律回到 `findPython()` 再探
一遍**，判据只有那一个。装与判分家的另一个好处是本地也能自查 ——
`node scripts/ci/ci-toolchain-selfcheck.mjs` 不装任何东西，只回答「这台机器够不够跑门禁链」。

**这一层为什么与「自证」分开成一个文件**：`scripts/ci/ci-toolchain-selfcheck.mjs` 一度涨到
900 行以上，而 `check-infra-file-size.cjs` 的硬闸（§12.6 R5 的姊妹档）就在那儿 ——
**没有基线可登记，出路只有拆**。拆的边界按职责，不按长度：`ci-toolchain-python.mjs`
回答「哪个解释器能跑、弄不到时怎么弄到手」（候选探测 / 三条装通道 / 安装根 / 取证），
`ci-toolchain-selfcheck.mjs` 回答「这台机器够不够跑门禁链」（四件工具链的判据与话术）。
两份都只用 `node:child_process` / `node:fs` / `node:path`，都**不 import 任何仓库内模块**
—— 这条约束对两份同样成立（这一步是流水线第一步，模块加载崩掉时报错会落在一句
`Cannot find module` 上，而那时真正要回答的「这台机器上有什么」一个都没答）。

**这一步为什么不进 §9.5 的「跨平台动作对照表」**：那张表每一行必须同时给出 `.ps1` 与
跨平台侧脚本（判据是「同一件事在两个平台上各有一份实现」），而工具链自证**只有一份
实现** —— `scripts/ci/ci-toolchain-selfcheck.mjs`，`.cnb.yml` 那一步直接 `node` 它，本地
自查也是同一个入口。它内部按平台分叉的只有「Python 那条探测与三条装通道」（Windows
专属），那是**同一份脚本里的分支**，不是两份实现。登记进对照表反而会把「这里有两份要
同步的东西」说过头 —— 而对照表的存在意义正是让「必须同步的那几对」看得见。

**这一格最坏的样子是「装了个假的」**：`python.exe` 在盘上、`--version` 非零退出
（Microsoft Store 的占位别名就是它）。它的下一动作是**换探测方式**，不是「去装一个
已经装了的 Python」—— 与「压根没有」糊成一句「没有 Python」，就是把后者指错方向，
而人照着做会白折腾一轮。本仓的四态口径
（`ok` / `missing` / `present-but-nonzero` / `timeout`，见
`check-app-port-vectors.cjs` 的 `probeCommand`）就是为这一格立的。

> **还有一条硬约束：写进 `.cnb.yml` 的就地脚本跑在 Windows PowerShell 5.1 上，不是
> PowerShell 7**。宿主是自托管节点上的默认 `powershell`，所以 `?.`（空条件运算符）、
> `??`（空合并）这类 pwsh 7 才有的语法**整段当场报错**（实测：第一版按标准落点找
> `winget` 时写了 `(Get-Command winget -ErrorAction SilentlyContinue)?.Source`，报错是
> 「表达式或语句中包含意外的标记」，指向 `?.Source` 那一行 —— 而本机 Linux 侧无从发现）。
> 写那一份时按 **5.1 的语法面**自查：要判空就显式 `if ($x) { … }`，不要用 `?.`。
>
> （同一件事的另一半理由：正因为这类**只有推上台才照得出来**的坑，工具链自证的逻辑
> 现在整体搬进了 `scripts/ci/ci-toolchain-selfcheck.mjs` —— Node 侧，本地能跑、能被单测跑。）

> **「自查」这件事现在有执行者**（只靠人记得是不够的：开发机通常只有 `pwsh` 7，
> 同一行在那边完全正常 —— **「我这儿跑得通」在这条上不构成证据**）。
> `tests/no-platform-ci-config.test.ts` 的 `ps7OnlySyntaxIn()` 按行扫 `.cnb.yml`
> 的 `script: |` 块（按缩进收口，块外的同形文本不算；先剥行内注释），命中
> `?.` / `??` / `::new(` / `-AsHashtable` 即红，并**点名行号与替代写法**。
> 「不许空转」那组自证同时钉住两端：真语法要红（已用原始 bug 反向复算过），
> **注释里**的同形文本要放过 —— 本文件与配置里那条 ⚠️ 说明正当地会写出 `?.` 这个
> 形状，把说明判成违规等于逼人删注释。

**另一类不是宿主的缺口**：有几条用例本身只在 POSIX 上成立（写 `#!/bin/sh` 再 `chmod`），
在 Linux 平台池上恒绿所以从没暴露。这类**是仓库的 bug**，处置是补 `skipIf` 并登记进
`tests/conditional-skip-registry.test.ts`；**不要**靠「换台机器就没事了」了事 ——
那等于让一条判据在某个平台上静默不存在。

首跑照出来的 `app-port-vectors` 那两条按**两种**处置分开收了（判据是「这一格在 Windows
上到底成不成立」，不是「夹具跑不跑得动」）：

- 「**没有执行位 ⇒ missing**」—— 执行位是 POSIX 语义（Windows 上 `chmodSync` 是空操作），
  Windows 没有等价的可注入形态 ⇒ 补 `needsPosixExec` 别名并登记（档位 `platform`）；
- 「**命令在、只是非零退出 ⇒ present-but-nonzero**」—— 那一格在 Windows 上**照样成立**，
  红的只是夹具（写 `#!/bin/sh` 的临时脚本）⇒ 换成两个平台都真能起的
  `process.execPath` + `-e process.exit(3)`，**不 skip**。拿「平台」当借口 skip 掉它，
  等于把一条本来跨平台的判据在 Windows 上永久关掉。

**第三类：判据把「这台宿主长什么样」写成了恒真性质**（第四轮，`ci-toolchain-selfcheck`
6 例 + `base-check` 1 例）。这一类比上面两族更隐蔽 —— 夹具没问题、被测逻辑也没问题，
错的是**断言里的期望值**：

- **期望值写死正斜杠字面量**。被测脚本用平台的 `path.join` 拼落点（POSIX 给
  `/L/Programs/Python`、Windows 给 `\L\Programs\Python`），而判据把期望值写成 POSIX
  字面量、`PATH` 又用 `:` 分隔（`path.delimiter` 在 Windows 上是 `;`）—— 于是「探了哪个
  落点」这条结论悄悄变成了「跑判据的宿主是不是 Windows」。处置是**在判据里归一**
  （分隔符归一 + 折叠重复），`PATH` 用 `path.delimiter` 拼，**不 skip**：这一格在两个平台
  上都成立，只是形态不同。
- **结论取决于跑判据那台机器的真 `fs`**。一条判「两条 scope 都试」的用例，被测逻辑
  在第一条 scope 报成功后会去扫安装根找解释器（读**真 fs**）—— 跑判据的机器上碰巧
  装着 Python 时，第一条就提前返回、第二条根本不跑。处置**不是改断言**，而是给那一步
  补一个**注入面**（`installPython({ findExe })`，默认仍是真实现），判据注入「一定找不到」
  的替身。判据的可通过性只能取决于用例自己造的东西 —— 这是同一句里两半，上面
  `db-schema-ready` 文件头那条「两条确定性约束」是它的另一半（环境也得自己造齐）。
- **拿「本检出」当夹具**。`base-check` 有一条断言「本仓库自己的检出取得到上游」，
  而平台侧克隆是 `git init -b master` → `fetch refs/pull/N/merge` → `checkout -f FETCH_HEAD`：
  HEAD **detached**、`refs/heads/*` 一个都没有、`@{u}` 更不存在，于是
  `resolveUpstreamRef()` 三条候选全落空、如实回 `null` —— **「取不到上游」在 CI 上是
  正常状态**。要判「某条候选够得着」就在临时仓库里造出**只有那条候选**的形态，
  别拿「我这台机器上的检出」当夹具。

**第四类：判据的「动作」泄漏到真网络 / 真盘**（第六轮，`ci-toolchain-selfcheck` 2 例）。
前三类错的是**期望值**或**夹具**，这一类错的是**用例自己发起的那一下** —— 它看起来
完全正常（绿色时也不报错），红法却换着话术出：

- `installPython` 在一个 `run` 全报成功的世界里会**按序走完三条通道**，最后那条 embed
  通道默认是**真去 python.org 下载、真解压、真写盘**。两个「判到哪一步」的用例只注入了
  `findExe`，于是：
  - 一条红成 `expected true to be false` —— 节点上一次真下载把 `python-embeded/python.exe`
    落进检出，下一次运行里「两条 scope 都失败 ⇒ `installed === false`」这条断言读到了
    **上一跑留下的目录**（跨次运行的状态泄漏，不是同一跑内的）；
  - 另一条红成 `Test timed out in 30000ms` —— 同一份代码，只是那一次下载 + 解压的墙钟
    随网络走、在冷节点上一次跨过全局预算。**同一个病，两种话术**（与 §11.26 那条
    「超时不是真因」同源）。
- 处置与第二类同形、但注入面要**按「会不会碰外部世界」列全**：命令与查找
  （`run` / `findExe`）、盘（`existing`）、第三条通道的落点（`download` / `unzip` /
  `mkdir` / `cwd`）—— 漏一个就等于「这条用例仍然会真去下载」。本仓的形态是夹具
  `noExternalAction`，用例 `...noExternalAction` 展开后只覆盖自己要判的那一格。
- 一条同族但不同面的红：`e2e-fake-comfyui-endpoint` 有一条用例判「探到的形状归哪一档」，
  写法是「**关掉上一个服务，再起下一个**」，自托管节点上实测红成
  `expected 'free' to be 'real'`（`free` 就是 `status: 0`，也就是探针那一下没连上）。
  **判「探到的东西是什么」不需要先腾出端口**：让两个服务同时活着，`afterEach` 一起收
  —— 这条改法本身没有问题（见下），但它**只收掉了一半**。

  ⚠️ 这里要订正一句当初写在提交信息里的诊断：那次红**不是**「再绑定竞态」。
  `listen(0, host, cb)` 的回调**就是**「绑定已完成」的信号，回调返回后立刻连一定连得上
  （实测 40/40 全中）。把它归到竞态上会让下一个人以为「腾端口」才是修法，而真因是
  `probeFakeComfySlot` 把 `status: 0` **同时**用于「连接被拒」与「预算耗尽」——
  端口上明明坐着服务，只是探针没在 1500ms 内拿到应答。同机复现：8 核上把 CPU 占满，
  对一台**已监听**的临时服务探一次，`status 0 / aborted due to timeout`。

  **这一格的代价是不对称的**：`free` 会让 `assertFakeSlotFree()` 放行，而「真件坐在
  替身端口上」那一格本意是**当场阻断** —— 判成 `free` 等于把那条判据在负载高的时候
  静默关掉。所以修法落在**分岔**上，不在「腾端口」上：按 `err.cause.code` 认
  `ECONNREFUSED` 一族 ⇒ `status: 0` ⇒ `free`；`TimeoutError` 与**认不出的失败**
  一律 `status: -1` ⇒ `unknown`（判据拦下）。**不许靠抬高预算** —— 抬它只会让真挂死
  晚一点被看见，静默放行那半边一字未变。

  顺带：`http://127.0.0.1:1/` 在 undici 那里是 `bad port`（`cause` 上**没有**
  `ECONNREFUSED`），拿它验「端口空着」验的其实是「端口号非法」—— 这两种形状在本
  ISSUE 之前恰好同形，正是它掩盖了上面这条差异。

> 这一类的自查手法只有一条：**用例里凡是出现「真的去下 / 真的去读一个仓库外的位置」，
> 就要问它判的是那一格本身，还是只是顺路撞上的**。前者（比如 embed 通道那条）
> 在自己的用例里显式注入 `download` / `unzip` 并断言「下载了什么、解到哪儿」；
> 后者一律注入死。

**第五类：判据与被判的对象不是同一条解析链**（第七轮，`E2E 关键流程` 1 例，
**崩溃在加载期**）。前四类都是用例内部的事，这一类是**判据本身从没走到那条路上**：

- 现场：`node scripts/e2e/e2e-run.mjs --grep @critical` 在 **897ms** 退 1 ——
  `ERR_MODULE_NOT_FOUND: Cannot find module '…/src/lib/process/executable-resolve'
  imported from …/src/lib/process/python-resolve.ts`。而这一跑前面全绿：ESLint 196s、
  `单元测试` 13.2m、27 条结构判据、`生产构建` 2.1m（bundle 在预算内、产物干净）。
- 根因：`python-resolve.ts` / `python-candidates.ts` 里三条**无后缀**的相对 import，
  而这两个模块被 `e2e/support/preflight-python.mjs` 与
  `fake-comfyui-executor-env.mjs` **直接静态 import**（Node 24 类型擦除）——
  **Node 的 ESM 解析器对相对说明符不做扩展名猜测**。
- **为什么三道既有判据全都放过它**：`tsc`（`moduleResolution: Bundler`）、
  `eslint`、**vitest**（Vite 解析）都认无后缀形态。于是
  `tests/e2e-python-preflight.test.ts` 直接 import 那个 `.mjs` **一直是绿的**，
  而真入口一跑就崩 —— **判据与被判的对象走的不是同一条解析链**。这与第一~四类是
  同一个坑的不同入口：那四类错在用例内部，这一类错在**判据的解析器不是运行时的解析器**。
- 处置：① 三条说明符补 `.ts`；② 新增 `tests/mjs-node-esm-resolution.test.ts` ——
  从 `scripts/**` / `e2e/**` / `tools/**` 下的 `.mjs` / `.cjs` 入口做静态闭包，
  凡「由 `.mjs` 这条链加载到的」模块，其相对说明符都必须显式带 `.ts`，
  **按 Node 的口径复算**（不引 `import()`：那会执行入口的主流程）。
- **自查手法**：凡是「判据 import 了 X，而线上是另一个东西按另一种解析规则加载 X」，
  就要问一次**两者的解析器是不是同一个**。绕过写法是拿运行时的那个解析器复算一遍
  （本条用静态复算，因为它要与运行时同一套规则、又不带副作用）。
- ⚠️ **这条判据自己栽过一次**：第一版对 `.mjs` 直接 `continue`（「只扫 `.ts`」），
  于是**入口那一跳根本没走出去** —— 把原始 bug `sed` 放回去它也不红。
  现在那一格有**双向反向复算**：摘掉后缀 ⇒ 三条全点名；补回 ⇒ 绿。
  凡「扫某种形态」的判据，都要能回答「把原始 bug 放回去，它红不红」。

> **这一族还有两个面，落在「链的闭包」上**（同一笔实测）：
>
> - **判据要按链走，不是按「一份文件」走**。`platform.ts` 那个叶子挂上去之后，
>   `tests/standalone-runtime.test.ts` 的随包清单（`RUNTIME_SRC`）、
>   `scripts/gates/check-standalone-contents.cjs` 的 `ALLOWED_SRC_FILES`、
>   `tests/linux-env-bootstrap.test.ts` / `tests/dependency-audit.test.ts` /
>   `tests/check-reformat-only.test.ts` 三份临时仓库夹具**当场全红** ——
>   它们列的都是**一份文件**，而不是那条链的闭包。逐文件放行的语义是
>   「一个都不能少」：漏掉的那一份在**加载阶段**就断，红出来的样子与那些门禁
>   本身无关（那正是这一笔在修的那一类）。四处都改成按链抄。
> - **`import()` 真加载一次是本地唯一能照出它的判据**（`tests/esm-cross-host-imports.test.ts`）。
>   上一条那个静态闭包判据已经够用；这一条的价值在它**不依赖任何解析规则的白名单**：
>   把 `.mjs` 宿主真 `import()` 一遍，Node 自己会说它找不到什么。两者互补 ——
>   只看静态那条，判据的「扫描面」写窄了就会像它自己栽过的那次一样静默放行；
>   只看真加载那条，遇到带顶层副作用的宿主就不好办（只加载、不调用导出）。
>   (fix(ci): 平台侧 E2E 的 ERR_MODULE_NOT_FOUND —— `.mjs` 加载链上的扩展名形态)

**第六类：同一个「这台机器上有 X 吗」的问题被两条链各答一次，二者喂进去的判据参数
不是同一组**（第八轮，`E2E 关键流程` 1 例）。第五类问的是「两条链的**解析规则**
是不是同一个」，这一类问的是**参数** —— 同一个真因（`py` 的可用判据是
`py -3 --version`，裸 `py --version` 退非零）在这一族里**有两个落点**，修一处不够：

1. `resolvePython()` 把探针参数写死成 `["--version"]` 一刀切 ⇒ `py` 在**探测期**
   就被 `whichCommand` 当成不可用跳过、整个函数答「这台机没有 Python」。
   修法与「为什么旧的注入式探针照不出来」见 §13.5.3.10 那一小节（判据必须
   **记下探针真收到了什么参数**）。
2. `e2e/support/preflight-python.mjs` **第二次**问 PATH 要绝对路径时没带参数 ——
   它按 `whichCommand` 的缺省 `["--version"]` 重探一次。这一格**当时能过靠的是
   `whichCommand` 的记忆化键不含 `probeArgs`**（读到上面第 1 处的缓存），
   换句话说**是巧合不是判据**：换个调用顺序、或第 1 处改成先解析绝对路径，
   它就会按裸 `py` 判死、退回那条「解析不到绝对路径」的话术。

判据落在 `tests/e2e-python-preflight.test.ts`：记下 `which` 真收到的
`probeArgs`，断言它是 `["-3", "--version"]`（反向复算见该文件）。

- **自查手法**：凡「同一个问题有两条解析链」，除了问「解析规则是不是同一个」，
  还要问一次**「喂进去的判据参数是不是同一组」**；再有第二处解析时，还要问
  **它靠的是判据还是缓存**。注入式探针尤其要小心：它把「调用形状」抹平之后，
  测的就只剩下调用方自己写的那几个断言了 —— **探针要能看见它收到的参数**。

##### 13.5.3.6 怎么确认真的跑在自托管上（这条路径唯一的诊断出口）

自托管最坏的失效形态是**没有报错**：#1229 那种是静默不跑，节点离线那种是静默改派
回平台池。两者都不会让哪一步变红。所以「确认」只能靠读数：

- **看构建列表里那条流水线的标签**：平台池恒为 `ARCH=amd64,cpus=8,memory=16`；
  自托管节点的标签是你接入时声明的那套（本仓是 `win`）。
  对照命令：`cnb build get-build-logs --repo <slug> --page-size 100 --page <n>`，
  看返回里 `pipelines[].labels`（**平台池与自托管在同一个字段上就能区分**，
  不需要别的通道）。
- **看第一步的「工具链自证」输出**（`scripts/ci/ci-toolchain-selfcheck.mjs`）：
  `== OS ==` 那一段打出的是 `win32` / 宿主 arch —— 它是这条流水线里唯一与
  「跑在 Windows 宿主机上」绑定的证据，平台池（Linux）上会直接是 `linux`。
  这也是那一步不只是「打印版本」的原因。它同时打出 `== python ==` 那一行：
  自托管节点**不预装 Python**，而三处判据与 E2E 主链路都需要它，所以那一步会在
  缺失时按序试三条真装通道（见 §13.5.3.5.1），装完**用同一个探针复验**；
  **五个小节都在、最后一行是「工具链自证通过 ✓」**才说明环境是配齐的。

> **「五个小节」里的第五个是 `== pnpm ==`，而它在流水线上照出来的样子是空的**
> （PR #1961）。这一格值得单独记，因为它的失效形态与这一节反复讲的**恰好相反**：
> 那不是「没有报错」，而是**报错的方向错了** —— 那一跑打的是 `== pnpm ==` /
> `(pnpm 不可用)`，于是流水线在第 1 秒退 1、后面 30 个 stage 全 `skipped`，而
> **同一台机器上 `pnpm install --frozen-lockfile` 后来跑得好好的**
> （`Done in 35.9s using pnpm v12.4.1`）。**一条不成立的结论比没有结论更贵。**
>
> 差别的来源是**可得形态**：`git` / `node` / `python` 都是 `.exe`，裸名字交给
> CreateProcess 就能命中；而 corepack 摆在盘上的 pnpm 是三个形态（无扩展名 shim /
> `.cmd` / `.ps1`），**Node 一个都起不来** —— shim 是 `#!/usr/bin/env node`（libuv
> 不解析 shebang）、`.cmd` 只有 cmd.exe 解释（实测 `EINVAL`）、唯一能用的 `.ps1`
> 要 PowerShell 宿主。修法与回归见 `launch-and-build.md` §2.1.1：口径按**形态**问
> （「Node 起得来哪些形态」），不按「cmd.exe 会试哪些后缀」问
> （`tests/ci-toolchain/（按 describe 组拆分的多份）`，修复前 9 条全红）。
>
> **这一格最该被记住的是它的代价形态**：那一步同时是「确认跑在自托管上」的唯一
> 诊断出口，而它自己误报时**连「跑在哪台机器上」都读不到**（五个小节一个都没打）
> —— 诊断出口与它的被测对象一起没了。所以它不许用「机器上明明有 pnpm」了结。

> 立案现场（#1959 反转时对账出的读数，供日后比对）：本仓全部构建历史 1267 条里，
> 事件侧 `push` / `pull_request` 最后一次出现在 **2026-09-16**（`748f1c3d` 删配置那天），
> 此后一个月**一条自动事件都没有**；节点侧 1267 条的标签**全部**是
> `ARCH=amd64,cpus=8,memory=16`（平台池），**没有一条**来自 `group` 命名空间。
> 也就是说重启这一刻起，「跑在自托管上」是**由本配置与节点接入共同保证的新事实**，
> 不是从历史里继承来的。

##### 13.5.3.7 反转之后仍然成立的几条「不要」

下面这些不因反转而失效 —— 它们与「花不花额度」无关，而是判据可靠性问题：

- **不要靠 `pull_request.target` / `ifModify` 之类的 write 过滤跳步**：本仓库改动
  边界跨目录（`src/lib` 牵动 `scripts` / `tests` / 文档），任何过滤都制造
  「这次没跑、但看起来跑了」的静默盲区 —— 正是 AGENTS 硬规则最反对的形态。
- **不要 commit 一个「依赖预热镜像」的 Dockerfile 换缓存**：那会把 `pnpm install`
  的语义改成「交给缓存镜像」，而缓存镜像的版本键与 `pnpm-lock.yaml` 之间没有任何
  判据会在漂移时报警（自托管上更没意义：本来就没有 docker）。
- **不要靠调 `runner.cpus` 调优**：自托管上它无效；平台池上它不省额度
  （核时 = 核数 × 时长，核数减半时长通常翻倍），还会拉长墙钟时间、放大超时风险。
- **不要在自托管上写平台专属的步骤类型**：`docker.image` / `docker.volumes` /
  `type: testing:coverage` 这类依赖容器或平台能力的东西，在宿主机直跑的环境里
  要么不生效、要么直接失败。新配置里凡涉及覆盖率、产物、E2E 的地方，走的都是
  **仓库自己的脚本**（`vitest run --coverage` / `pnpm run build` / `e2e-run.mjs`），
  不依赖平台插件。

**唯一一处例外，而且它是「上报」不是「判据」**（ISSUE #1990）：覆盖率读数
（洞察 → 单元测试覆盖率 那一页）只能由平台侧的 `cnb insight ut report` 写进去，
没有仓库自己的等价通道 —— 那一页在 #623 删旧版流水线后一直显示「无 / 无」，因为
写它的 `testing:coverage` 插件随旧配置一起没了、#1959 重建时没被带回来。现在它是
一条**后置**的普通 step（`scripts/ci/ci-coverage-report.mjs`），三处与旧插件不同：
① 自己判 `coverage/lcov.info` 在不在，缺了只跳过、**不判红**（`单元测试` 此刻被
临时停用时报告本来就不存在，判红等于让停用连带把整条流水线拦死）；
② **不设任何阈值**（平台阈值是绝对百分比，与本仓「按目录记门槛 + 棘轮」的口径冲突）；
③ 上报失败照实打出来但不判红 —— 它推不出代码有问题，而它一红就是整条流水线红。
判据在 `tests/ci-coverage-report.test.ts` 与 `tests/no-platform-ci-config.test.ts`
（「`覆盖率上报` 那一档接回了上报链」）。

**反转之后谁来守门禁**：两处**都要**，且不是同一份判据的两个副本。

1. `.githooks/pre-commit` —— 判据清单见 13.5。它**只保护「启用了钩子、且没加
   `--no-verify`」的检出**，别的检出直推 `master` 仍然只能靠平台的分支保护设置拦。
2. 平台侧 `.cnb.yml` —— 跑「钩子不跑的那几档」。**2026-10-19 之后这两条流水线分工变了**：
   `pull_request` 那一条只剩形态与静态判据 + 建库 + 类型检查，而三档重跑（全量单测 + 覆盖率、
   `next build` + 产物护栏、全量 E2E）**都在每天 01:37 那一条**上； `db:push` 两边都有。
   `master` 的合并形态复核照旧挂在 `push`；2026-10-28 起 push 档扩成「树级校验档」
   （形态复核 + 安装依赖 + 文档链三格 + 工作区出处，清单在 `COMFYAPP_CI_PUSH_GATES`）。
   下表**按职责写、不写序号**：那份流水线里的步骤序号换个版本就会漂，写出来只会
   指到不存在的东西上。

| 判据                                                                            | 平台侧的落点（今天**分两条**：`pull_request` 与每天 01:37 那一条，写明在哪一条）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 本地这一层（`.githooks/pre-commit`）/ 现状                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 全量单测 + 覆盖率门槛（`vitest run --coverage`，3000+ 用例）                    | **有**，但**在每天 01:37 那一跑**、不在每个 PR 上（`每日单元测试` → `full-suite-run.mjs`，理由与判据见 §13.5.23；它此前被临时停用，停用期间这张表这一行是**说的有、实际没有**）。**这一跑现在自带 §13.6.4.1 那张档位表**（红里带超时指纹 ⇒ 等机器喘口气 + `--no-file-parallelism` 只复跑失败的那几份；第二遍绿=负载假红、仍带指纹=记「未校验」并逐条点名、指纹消失=真红照拦，两种放行都**不记账**）—— 触发事实 `cnb-b0l-1k59op66t`：一份文件的一条 `Test timed out in 30000ms` 把后面三格全部 skip 掉，而没有任何断言报错。指纹清单与等待都 import 组 C 那两份模块，不重写第二份 | 提交门槛里只有固定清单 + 受影响用例（见 13.5 的 C 组与 13.5.8）；本地另有那张新鲜度账（`scripts/affected-tests/full-suite-run.mjs` → `scripts/freshness/.full-suite-freshness.json`），但 2026-10-19 起钩子 D0 那一步对它**只打读数、不再要求当天自证** —— 这一档登记的执行者就是前面那一格（`ciStage` = `每日单元测试`，见 13.5.4 与 11 §11.8）。此前这里写的「平台侧回来不等于这张账可以不要」**已被处置权在人的一方改掉**：本地那一跑与每日那一跑判的是同一份命令，两次都付墙钟买不到第二份信息。（读侧已按主体分权 —— ISSUE #2300：平台侧的读者是每日档的 `每日新鲜度账`、主体 = `master`，PR 上没有这一格，与本地这笔账无涉） |
| `pnpm run build` + `check-standalone-contents.cjs`（产物级护栏）                | **有**，但**也在每天 01:37 那一跑**、2026-10-18 起不在每个 PR 上（`每日生产构建` → `ci-daily-build.mjs`，外面那层壳里的判据仍是 `artifact-run.mjs`：`pnpm run build` 内部已串 `next build` → 剥私有输入 → 数产物 → 冒烟，不另拼一遍）                                                                                                                                                                                                                                                                                                                                            | 同上：本地的新鲜度账在 `scripts/freshness/.artifact-freshness.json`，而它从 2026-10-19 起**只打读数、不再要求当天自证**（`ciStage` 那一栏指着 `每日生产构建`）—— 于是「这次改动能不能构建」在合并之前**没有机器执行者**，理由与代价见 §13.5.23（读侧的主体分权同上行：#2300 起平台读者是每日档的 `每日新鲜度账`，PR 上没有这一格）                                                                                                                                                                                                                                                                                                 |
| E2E：整档 / `@critical` 子集                                                    | **有**，且**只在每天 01:37 那一跑**（`每日全量E2E` → `e2e-run.mjs` 不带收窄参数，显式声明 `COMFY_E2E_SERVER: start`）。PR 上那一格 2026-10-19 撤：它起的是生产服务器，而产物随 `生产构建` 一起离开了 PR（`cnb-ob4-1k5828a36`），改跑现场编译档这条路本仓**没走** —— 理由与两条出路的取舍见 §13.5.23 末节                                                                                                                                                                                                                                                                         | 本地是「自证账」那一档（账在 `scripts/freshness/.e2e-freshness.json`，口径见 §11.8）。它是全量 e2e 的**子集**，所以不另立一档。它证明的是功能链路                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `db:push` 建库                                                                  | **有**（E2E 要真的读到库，故排在 E2E 之前）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 本地只在手动跑 E2E 前需要；启动链路本身由 `ensureSchemaCurrent` 自动建表（§9.1），所以它**不是**一条独立的人为纪律                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 分支守卫 `--pr-check` / 合并形态复核 `--merge-commit`                           | **有**（分别挂在 `pull_request` 与 `push` 两条流水线）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 钩子里是本地形态（判 `HEAD` 的父提交数）；两者**共用同一份实现**，不是两份判据（见 13.6.1）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| R5 超 900 行文件（`check-file-structure.cjs` 的那一半）                         | 也跑（与钩子同一脚本，无 `--strict` 之类的模式差）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | **已在本地钩子里，且已是硬闸**（D 组「文件结构硬规则(R1-R12，R5 硬闸)」；沿革 = 只提醒 → ISSUE #1404 加 `--strict` 棘轮 → ISSUE #1811 基线归零后收成硬闸、`--strict` 一并删除）                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `pnpm doc:check`（文档引用与权威源一致）                                        | **有**（2026-10-16 起：它从钩子挪到了这里，理由见 §13.5.17；2026-10-19 起跑在聚合档 `重档静态判据` 的条目里，仍是一次不落）                                                                                                                                                                                                                                                                                                                                                                                                                                                      | **已不在钩子里**（D 组那一步撤销）。ISSUE #1371 翻掉旧「手动档」签字的结论不撤回 —— 它只是换了个执行者。本地出口：`pnpm doc:check`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `docs/api/**` 生成与自检（`check-docs-api.cjs`）                                | **有**（2026-10-16 起从钩子挪到这里，理由见 §13.5.17；2026-10-22 起恢复成各自的活 stage，带 `ifModify`；⚠️ **2026-10-23 起判据对象变了** —— 产物不再进 git、那一格改判「生成一份 + 可不可用」，也不再带 `--autofix`，见 §13.5.5.1）                                                                                                                                                                                                                                                                                                                                              | **已不在钩子里**（D 组那一步撤销）。它按输入面触发，但**只要触发就是百秒级**（这一族秒数只有一份出处，含取法与量具：见 §13.5.17）—— 它在撤销出 D 组之前是那一组最贵的一步。本地出口：`pnpm run docs` 生成一份（**只在本机**，`.gitignore` 已收）；**不再有「一并提交」这回事**。历史：翻档前实测 2627 个文件差异、留着指向已删模块的 `lib_comfyui_markdown.html`（ISSUE #1329 收尾）                                                                                                                                                                                                                                               |
| `docs/generated/**` 生成态文档与源同步（`render-doc-placeholders.cjs --check`） | **已退役（#3586）** —— `docs/generated/**` 退出入库产物（`.gitignore` 的 `/docs/generated/`）：平台侧这一格、GA `master-gate.yml` 的 `--check --autofix` step、两张收窄/自动修登记与本地 D0 配对判据一并撤掉（沿革见 §13.5.5）                                                                                                                                                                                                                                                                                                                                                   | **没有「提交进 git 的镜像」可比，也没有「同批带上」这个动作**。谁想看带真实值的原文，本地跑一次 `pnpm doc:render`（`--only <源>` 只生成点名那几份），产物只在本机；`--check` 保留给本地自检，不进任何提交门禁。编辑态引用仍由 `pnpm doc:check` 把关（上一行）                                                                                                                                                                                                                                                                                                                                                                      |
| `tw4-canonical-report` / `tw4-spacing-canonical`（CSS 等价改写汇总）            | **不跑**（起 Tailwind 引擎 ~6s/次，代价判据见 13.5.4）；例外：`tw4-spacing-canonical --check --staged` 自 #5742 起在 **D0**（判暂存面那一行，见 03 §3.14）                                                                                                                                                                                                                                                                                                                                                                                                                       | **按需召唤 + 硬闸**：各带 `--check` 判定档（候选须为 0），并登记 `scripts/gates/.gate-executor-ledger.json`（详见 §13.5.12）。ISSUE #1811 的 tw4 项已把它们从「基线 `total: 0` 的棘轮」翻成硬闸                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `report-ts-duplicate-keys`（同一属性指定两次）                                  | **不跑**（同上）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | **已收成判定档**：`check-ts-duplicate-keys.cjs` 接进 D 组「TS 重复属性判定」。落地时实测 0 处，按硬闸落、不走棘轮（ISSUE #1451）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

> **平台侧那份清单不是这份的副本**（#1229 就是这么栽的）：平台侧跑的是「**钩子不跑的
> 那几档 + 钩子的核心几档**」，而两台机器的语义不同 —— 钩子走 `--staged` 增量、
> 平台侧走全量。改一侧时逐条核对另一侧，别照抄。
>
> 本地钩子仍然**有意不接**全量档：把 3000+ 用例塞进每次 commit 会让提交慢到没人愿意用。
> 那与「平台侧有没有执行者」是两件事 —— 平台侧现在有（#1959），本地的「按需召唤」
> （13.5.4）照旧，因为它管的是**提交那一刻的快慢**。

##### 13.5.3.8 平台侧并发为什么写死 4（不是配置里那个 8）

> ⚠️ **本节的两处数字都是历史条件，不是现状**：那一步后来改走跑法脚本
> `scripts/affected-tests/full-suite-run.mjs`（#1979），并发不再由 `.cnb.yml` 写死，而是由
> `scripts/ci/ci-load.mjs` 按现场核数折算（#1993 → §13.5.21）；档位从「一 worker 至少 4 核」
> 抬到「至少 8 核」（#2317，16 核 ⇒ 2）；而**本节当作对照的那个 `vitest.config.ts` 的 8**
> 自 #2324 起也改成同一个出处推导 —— 「写死 4 vs 吃配置里的 8」这个**两副本**的问题
> 已经不存在，剩下的是**一个数**在两个消费点。下面这些读数与推导**保留原样**当账本
> （它们带的是当时的机器形态与负载条件，改数字就等于毁掉可比性）。

`.cnb.yml` 的「单元测试」一步是 `vitest run --coverage --maxWorkers=4`，
**显式传 4 而不是吃 `vitest.config.ts` 的 `maxWorkers: 8`** —— 这三个量叠在一起
才让这一格与本地跑不是同一种负载：

1. 宿主机是 16 逻辑核的整机（没有 docker 隔离、也没有别的租户），vitest 若照默认
   铺开就是 ~15 个 worker；
2. `--coverage` 给每个文件都加一层插桩（本机实测同样两份文件 6.2s → 9.2s，约 +50% CPU）；
3. 这一套里有大量**真起子进程**的用例（git / node / oxfmt / PowerShell），
   超订的那一份直接从「等 CPU」变成「等子进程」。

表现就是 §11.13 反复量到的那一格：`Test timed out in 30000ms`，隔离重跑全绿。
**杠杆是并发不是预算**（用户侧同一句写在 `vitest.config.ts` 的 `maxWorkers` 注释里），
所以这里降并发：用例、预算、覆盖率阈值一个字不动，只把排队的宽度收窄。
代价是墙钟变长（§11.13 那张表里 `--maxWorkers=4` 的全量实测就是 32m35s 量级），
这是这条路径上唯一买得到的交换 —— **别再往上抬预算**，那等于把「真挂死」的检出
时间一起放大（§13.6.4 同一句）。

##### 13.5.3.9 stage 的**顺序**与「缺件在哪一步报出来」（PR #1961）

上面几条都在讲「判什么」，这条讲**它排在哪**。自托管这条路径上一个 stage 卡住
不是本地那种「等一会儿」，是整机被压到**一步都推不动**：

| 跑次                | 读数                                                                       | 说明                                                                                                                                             |
| ------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cnb-jt3-1k5071kou` | `ESLint 零警告` 挂在 `start` **>1h**（同分支更早那跑同一步是 256s 跑过的） | 不是「新提交让它变慢」，是节点侧的队列 / 负载                                                                                                    |
| `cnb-did-1k50659np` | `单元测试` `error`，耗时 **2h24m**，`timeout of 8640000ms exceeded`        | 前面 `ESLint` 那一步自己跑满 4.3m；到这一步被平台 8640s 的墙钟上限掐断 —— 时间线上的 `skipped` 是**它在 2h24m 里只跑到部分用例**，不是它「没跑」 |
| `cnb-s61-1k50eo6p1` | `npc go` 挂在 `start`，整机不推进                                          | 五次 `@CodeBuddy` 触发的跑里**三次是这个形状**                                                                                                   |

三跑的共同点：**一条失败原因都读不到**。而且它**不是 JS 代码的问题**（同一份源码本地
全绿），所以「修代码」这条路在这条上一步都走不动。

**能改的那一半是顺序。** 缺 Python 这一格原先排在 **29 个 stage 之后**（`Python 可用性`
→ `E2E 关键流程`），而它前面是一条会跑到 2h24m 的 `单元测试`。而这一格**不会让它所在的
stage 变红** —— 用到解释器的那几条用例按既有口径走 `env` 档**跳过并登记**
（`tests/helpers/python-exe.ts` 的 `hasPython()`，见 §13.5.3.5 那张表里 Python 一行），
也就是说：**缺件在日志里是隐身的**。于是它排在后面 = 这个结论要么永远看不到，
要么在最贵的位置才看到。现在它排到 `单元测试` **之前**（`Install dependencies` **之前**，
代价几秒），红在能指路的位置。

**同批补上「跳过的是哪几条」这一半。** 跳过既不报错也不阻断，所以「心里有数」只能靠
**有人把话说出来**：新增 `scripts/lib/python-probe.mjs`，逐个候选打印「这个**命令**起不起得来」
（`python` / `py` / `python3`，`py` 的判据是 `py -3 --version`），并由
`.githooks/pre-commit` 的 C 组在跑结构守护用例**之前**打印一次。两处分工要说清：

- `--python-only`（`scripts/ci/ci-toolchain-selfcheck.mjs`）判**结论** —— 「门禁链要的那个
  解释器在不在」，判据只有一条，缺件时非零退出；
- `python-probe.mjs` 列**论据** —— 「另外那几个命令在哪」，退出码恒为 0，
  它是打印、不是判据。

两者**共用** `ci-toolchain-python.mjs` 的 `findPython` / `pythonForensics`（`findPython`
的「探哪些候选、每个带什么参数」提成了入参，正是为了这一点），所以不会各问一次 ——
那是 #1959 第二轮红过的形态：配置里探的面与门禁探的面不是同一份。

**为什么钩子里那一步只打印、不阻断**：开发机没装 Python 不该变成提交门槛（那会把
环境缺口变成「这个检出提交不了」）。而平台侧那一步会红 —— 它要回答的是
「这台**构建机**够不够跑门禁链」，与开发机的环境是两件事。

> **同一条读数现在也挂在流水线上**（`Python 探针读数`，紧跟 `Python 可用性`）。
> 起因是一次**两条链给出相反结论**的现场：`Python 可用性` 绿（`findPython` 起**裸名字**，
> Windows 交给 CreateProcess 按 PATH 解析）而 `E2E 关键流程` 报「PATH 上没有可用的
> Python」（`resolvePython` 手工扫 `PATH × PATHEXT`、再对**绝对路径**起一次）。
> 只看一边的日志**分不出是哪一边错**，而 E2E 那一步要等十几分钟才轮得到。
> `python-probe.mjs` 因此把**两条链的结论并列打出来**（第二条是本节新增的那一节），
> 并把它挂在整条流水线最便宜的位置上。两条链为什么不是同一个实现、以及
> 「探针参数」那一格（`py` 的 `-3`），见 §13.5.3.10 与 §13.5.3.5 的「第六类」。

**顺序这件事现在有执行者。** `.cnb.yml` 的 `env` 登记两件（`env` 的值不经过 shell，
写错了不会报任何错，所以要么有判据、要么没人看）：

- `COMFYAPP_CI_PYTHON_PROBE` —— 探测入口的路径，判据核对它**真的在盘上**
  （这一步不能进 `steps`：`steps` 会内联进工作区、被 checkout 时 `git checkout -f` 抹掉，
  而它答的是 HEAD 的事、与源码无关）；
- `COMFYAPP_CI_GATES` —— 有序的 stage 名清单，判据据此判
  「`Python 可用性` 必须排在 `单元测试` 之前」。

两条都在 `tests/no-platform-ci-config.test.ts`（那条**形态**判据），并带「不许空转」
的反向复算：喂进一份「单元测试 排在 Python 前面」的配置要能点名，喂进**没有那个键**的
配置要答「解析不出」（键被删掉 = 这条约束没人守了）。

###### 同一个面的第三件：**临时停用一个 stage**（`COMFYAPP_CI_DISABLED_GATES`，ISSUE #1959）

宿主侧测试环境没就绪时，能做的处置是**先把那一档摘掉**、让流水线往下走，等环境好了
再加回来。而「摘掉」的两半——`.gates` 里把条目注释掉、从 `COMFYAPP_CI_GATES` 摘名——
**都不报错**：前者是 YAML 注释、后者只是数组少一项。于是**「临时停用」与「永久删除」
在配置里长得一模一样**，下一个读这份文件的人只能靠猜它是不是被人删了。

所以停用要有第三个执行者：`env.COMFYAPP_CI_DISABLED_GATES` —— 被停用的 stage 名清单。
它此刻有三项，理由各不同：`单元测试`（宿主侧测试环境未就绪）与
`ESLint 零警告` / `oxfmt 格式`（2026-10-16 **临时让位**：两项都跑得通，但在「把
E2E 那两格调绿」的每一轮里都要白重跑一遍，节点侧 ESLint 是 256~274s）。
`浏览器安装` 与 `E2E 关键流程` 曾是这份清单里的名字，2026-10-16 按下面这套动作恢复
（依据与欠账见 §13.5.3.5 最后一节）。

⚠️ **「让位」那两项的恢复条件是两条，缺一不可** —— 这一格是那套恢复动作**第一次被用上
又被退回**的地方，值得单独记：① `E2E 关键流程` 一绿；② **平台日志的中文可读**。
① 在 2026-10-16 成立（`cnb-h80-1k51ukj26`：整条流水线 success，34 个 stage，`浏览器安装`
0.7s / `E2E 关键流程` 51.3s），于是当天只按 ① 取消注释加回来过一次；而 ② 不成立 ——
`ESLint 零警告` 真红时最该读的那几行全是乱码，等于把「每轮多花 5 分钟」换成一个**读不出
原因的红**。当天退回：PR 关闭、分支删除、`.gates` 里那两段注释原样留着（停用的两半
一件没动，所以退回的代价就是零）。② 的现状见 §13.5.3.5 的「第二次探针」与「第三次」——
两个嫌疑人（控制台代码页 / 宿主 ANSI 代码页）都已被实测否掉，剩下能走的只有仓库侧
「让每个字节以 CP936 出口」那一条。
`.gates` 里那两步的注释与 `DISABLED_GATES` 旁边那一段都按「两条」写着恢复条件。

⚠️ 同批补的那一格：`合并形态复核`（master 合并复核那条流水线里的唯一步骤）此前是**唯一
没钉控制台编码**的 `script`。补它**不改变今天的读数**（解码那一跳在子进程输出侧，钉什么
都一样），但它让那一步不再依赖「控制台代码页恰好是多少」这个**继承来的**状态 —— 而这台
机器上恰恰刚把它从 936 改成 65001（§13.5.3.5 第二次探针）。
判据据此把三件事分开（都在 `tests/no-platform-ci-config.test.ts`）：

| 形态                                      | 判据怎么判                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------- |
| 不在 `GATES`、**也**不在 `DISABLED_GATES` | **删除**，当场点名（这正是要拦的静默形态）                                         |
| 不在 `GATES`、但在 `DISABLED_GATES`       | **停用**，放行；并要求 `.gates` 里仍留着它的**注释原文**（否则恢复动作无原文可依） |
| 同时在 `GATES` 与 `DISABLED_GATES`        | 既跑又停，清单自相矛盾，当场点名                                                   |

跟着 stage 走的两条判据（顺序、`timeout` 预算）也按**停用清单**让步：条目不在清单里时
它们不要求「排在 Python 之后」也不要求有预算；**恢复动作是把名字挪回 `GATES`、从
`DISABLED_GATES` 删掉**，那两条要求会自动回来（不需要有人记得改回判据）。

> 这条与上面「清单会长成没人看的名单」是同一句话的两面：**停用不是删除**，
> 所以它必须留痕；而痕迹要能被机器读，不能只写在注释里。

> **这一条与本文件反复出现的「清单会长成没人看的名单」是同一件事**：上面的清单里
> `.cnb.yml` 的步骤序号也**刻意不写**（换了版本就会漂）。所以这里登记的不是序号，
> 是**一条真的会读错的约束**（缺件那个 stage 必须便宜），外加一条「它排在哪」的机器判据。

###### 同一族的第二个面：**「在」不等于「够用」** —— 版本门槛与配置语法面（ISSUE #1959）

上一条把「缺件」挪到了最便宜的位置。这一条补它旁边的两格 —— 而这两格的红法
**不是「没有」，是「晚」**：找得到东西，但那个东西**用不了**。

| 面                         | 缺了会怎样（红在哪）                                                                                                                                                                                                                                                  | 现在的执行者                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **解释器的版本**           | **哪一步都不会红**：门禁的 Python 侧探到解释器就把那一侧拉进四向比对（版本不够时它自己先抛 `SyntaxError`，报出来的是一句看不懂的 Python 栈）、那几条真跑的用例走 `env` 档跳过并登记 —— 「版本不对」与「装好了」在日志里**逐字同形**                                   | `环境前提`（`scripts/ci/ci-env-probe.mjs`），下限 `Python 3.10`                                             |
| **`.cnb.yml` 的语法面**    | 不在解析期报错，只在跑到那一段时整段炸。实测落点在 `Install dependencies` —— 而它前面的预算已经花掉了                                                                                                                                                                 | `环境前提`（同一份 `ps7OnlySyntaxIn`，与 `tests/no-platform-ci-config.test.ts` 的判据同源）                 |
| **浏览器那一格的网络前提** | **红在整条流水线的倒数第二步**（`浏览器安装`）：落点空 + 下载根不通 ⇒ 必然失败，而那之前几十步（含 `单元测试` 897s、`生产构建`）的预算已经花掉。实测这一格红过四次，形态都是「前面三十步全绿、二十几分钟之后卡在下载上」（`cnb-gt1-1k513ill4` / `cnb-g9d-1k515kvrq`） | `环境前提`（同一份 `browserExecutableExists()` + `playwrightReachabilityVerdicts()`，与 `浏览器安装` 同源） |

**第三条（浏览器那一格）的两支判读**，两支的处置完全不同，所以它**先看落点、再决定要不要碰网**：

- **落点上已经有那一件** ⇒ 一条读数、**一次网络探测都不发**、退 0。这不是「省流量」——
  它是这一格在**断网时仍然绿**的依据：自托管节点是台长期存在的机器，浏览器一旦落地就
  一直在那儿，而这一趟（`--playwright-only` 的「已装，跳过下载」那一支）根本不需要网络。
- **落点上是空的** ⇒ **现在**量一次「下载根通不通」。全都不通就当场红 —— 因为那意味着
  第 31 步**必然**失败，而它在前面白花掉三十分钟之后才告诉你。

⚠️ 它与 `浏览器安装` 失败分支那份**取证**刻意不同：那里是「装都装失败了，把四个候选域
全量量一遍供人定位」，这里是**前置判定**，只量真正会被用到的那一个（设了
`PLAYWRIGHT_DOWNLOAD_HOST` 就只量它 —— 那是 `playwrightDownloadRoots()` 已经收口的语义：
给上了还去铺开候选，等于把那条判据降级成「多试一个根」，实测会让读数撒谎）。
它**也不**替 `浏览器安装` 去装：探测到「都不通」时的出路在人不在仓（换一个这台节点真能到的
镜像根 / 配内网代理 / 预先把 `chromium-headless-shell` 装进落点），这一步只负责把结论提前。

> ⚠️ **这一格自己误报过一次，形态是「最便宜的位置报了一个反过来的结论」**（PR #1966）。
> 现场：`环境前提` 在第 41 秒退非零，说「一个下载根都到不了」，而 `.cnb.yml` 里配着的那个
> 根**好着** —— 于是整条流水线停在第一步、后面 30 步全 `skipped`，看起来比原来更糟。
>
> 根因是探测拿**裸根**去 HEAD，而根与真资源是两个不同的地址（同一时刻实测）：
>
> | 地址                                                          | 裸根 | 真资源（`builds/cft/<版本>/<档>/<包>`） |
> | ------------------------------------------------------------- | ---- | --------------------------------------- |
> | `https://cdn.npmmirror.com/binaries/playwright`（配置里那个） | 404  | 200                                     |
> | `https://cdn.playwright.dev`                                  | 400  | 307                                     |
>
> 「通不通」这件事只有**真资源**答得了 —— 判据量的地址与它要说明的那件事（这一趟装得成吗）
> 必须是同一个。所以现在一律经 `playwrightProbeUrl()` 拼上本档真要下的那件包的路径再量
> （路径的版本号与平台档**现读** `playwright-core` 的 `browsers.json`，读不到才退缺省；
> 写死会让判据在上游升版之后**永远绿**，那比红更坏）。
> 三态因此从 `{url, verdict, ok}` 变成 `{url, root, verdict, ok}`：`root` 是**配置面**
> （人照着它配 `PLAYWRIGHT_DOWNLOAD_HOST`），`url` 是**实测面** —— 话术里点 `root`，
> 因为「改哪一行」只有它答得出。
>
> 同一族的第二个坑：`playwright-core` 在 pnpm 的严格布局下**不在 `node_modules/` 根**
> （`createRequire().resolve("playwright-core/browsers.json")` 在仓库根回
> `MODULE_NOT_FOUND`），`browsers.json` 实际落在 `node_modules/.pnpm/playwright-core@<版本>/`
> 下面 —— 解析要走那份**可能位置表**，只按根目录找等于这条读数恒为缺省。
>
> 回归判据是 `tests/ci-env-probe.test.ts` 的「量的是真资源不是裸根」那一条：注入一份
> 「裸根 404 / 真资源 200」的探测，断言**打到的是真资源 URL** 且这一格**判通**。

**顺序**：`环境前提` 排在 `Python 探针读数` 之后、`Install dependencies` **之前**
（`COMFYAPP_CI_GATES` 里登记，`tests/ci-env-probe.test.ts` 判序）。
它跑在**任何依赖安装之前** —— 所以它只 import `node:*`（`node_modules` 那时还没有），
也**不 import `src/**`**。

**三条边界（这一节最容易做过头的三处）**：

- **不重复判「缺件」**：命令根本不在那一半归 `工具链自证` / `Python 可用性`，
  这里只答「在的那几件版本够不够」+「配置有没有配错」+「浏览器那一格这回装得成吗」。
  同一件事两份答案，正是本文件反复出现的那个病。
- **判据不重写**：「解释器在哪」走 `ci-toolchain-python.mjs` 的 `findPython()`
  （与 `Python 可用性` 同一份候选表、同一个探针）；浏览器那一格走
  `ci-toolchain-browser.mjs` 的 `browserExecutableExists()` /
  `ci-toolchain-browser-reach.mjs` 的 `playwrightReachabilityVerdicts()`（与 `浏览器安装`
  同源 —— 打印与判据共用**同一次**探测结论，所以「人读的那份」与「机器判的那份」不会漂；
  探测那一层按职责独立成文件，理由见 §13.5.3.9 那条误报的注）；`.cnb.yml` 的语法面**复用**
  `tests/no-platform-ci-config.test.ts` 导出那一份而留一份**文本副本** —— 那一条是
  `.ts`、本步跑在装依赖之前，import 不到，处置与 `check-app-port-vectors.cjs`
  ⇄ `python-candidates.ts` 那一对逐字相同（两份文本 + 一条对账判据：
  `tests/ci-env-probe.test.ts` 逐项比两份副本的命中面，漂了就红）；同一个理由，
  摘 `浏览器安装` 那一步 stage 块的 `stageBlockIn()` / 取它 `env` 值的
  `stageEnvValue()` 也是 `stageBlock()` 的文本副本（用途见下一条）。
  浏览器那一格量的是**配置里 `浏览器安装` 那一步会用的那个根**，不是「某个还算通的根」：
  「某个根通」与「我们要用的那个根通」是两个结论，而这一步存在是为了回答后者
  （PR #1966 之后那一跑就是前者绿着放行了后者必败的一趟，见 §13.5.3.5 ⑧）。
- **「不知道」不放行也不拦**：版本号解析不出、探测本身出错、裸名字起不来 pnpm，
  一律只记**读数**、不退非零（§13.6.4.1「拿不到测量 ≠ 测量结果是红的」）。
  退非零的只有三条真的判据：**低于下限**、**配置里有 host 认不了的写法**、
  **浏览器落点空、而配置里那一步要用的下载根取不回字节**（没配根时退成「候选那一族
  一条都到不了」——那时「这台机器出得去这类域吗」才是要答的问题）。

**`Install dependencies` 那一步同批补了 1 秒的自证**（`node scripts/gates/check-pnpm-available.mjs`）
—— 判在 `pnpm install` **之前**。它判的是「host 自己的解析面起不起得来 pnpm」，
与 `工具链自证` 那份**刻意按形态解析**的探针不是同一条链（corepack 的三个形态里
Node 只起得来一个，见 §2.1.1）；两者不一致时此前的形态是「第一步绿、几十步之后
才以一个看不懂的错收场」。⚠️ 它**不是**为这一步新写的一份判据：判据全在
`scripts/launcher-core/corepack.mjs`，那个脚本自己是薄壳（文件头写着这条边界）。

###### 「缺件在最便宜的位置报出来」这一步自己也会**误报**：裸名字在 Windows 上 Node 认不出来

上面那条「顺序」的意图是「缺 Python 要在最便宜的位置说」。而这一步（`工具链自证`）
第一次真的跑起来（`file://` 守卫修好之后，见 §13.5.3.10）就当场误报了一次：

```
== pnpm ==
(pnpm 不可用)
工具链自证未通过：pnpm 不可用 —— 本仓门禁全走 pnpm（AGENTS 硬规则 1 禁 npm）
```

而**同一次构建**里 `Install dependencies` 跑 `pnpm install --frozen-lockfile`
是**成功**的（`Done in 35.9s using pnpm v12.4.1`）。所以 pnpm 在这台机上是可用的 ——
差别只在**谁去解析这个名字**：

| 谁在起                               | 怎么解析 `pnpm`                  | 结果        |
| ------------------------------------ | -------------------------------- | ----------- |
| `.cnb.yml` 的 `script`（PowerShell） | 按 PATHEXT 找到 `pnpm.cmd`       | ✅          |
| `spawnSync("pnpm")`（本步骤）        | Node 的 `spawn` **不认 PATHEXT** | ❌ `ENOENT` |

这一格本仓早有唯一判据：`src/lib/process/executable-resolve.ts`（硬规则 3 / §2.1.1
那一条「Windows 上 `spawn("pnpm")` 必然 ENOENT」）。但**这一步刻意不 import 它**
（见 `ci-toolchain-selfcheck.mjs` 文件头：它必须在「Node 模块链还没被证明可用」的机器上
也能给出可读输出），所以退路只能自足：`run()` 在非零 / 报错之后，**只在 `win32` 上**
再走一次 `shell: true` —— 让 cmd.exe 按它自己的 PATHEXT 规则解析这个名字。

POSIX **不走这条退路**：那边裸名字本来就解析得了（内核认执行位），多一层 `/bin/sh`
只会让参数过一遍引号解析。

> ⚠️ 这个形态值得单独记一笔，因为它与「缺件报得早」是**反向的代价**：
> 一步能在最便宜的位置报错误，也就能在最便宜的位置**误报**。而它的误报代价是整条
> 流水线（后面 30 步全 skipped）。判据因此按**结构**判（`tests/ci-toolchain/（按 describe 组拆分的多份）`）：
> 两份脚本的 `run()` 都必须有这条退路、且必须限定在 `win32` 上 —— 本机构造不出
> 「`pnpm` 只有 `.cmd` 形态」的世界，能判的只有形状。

##### 13.5.3.10 stage 的**超时预算**与流水线锁：卡死不要等满 2h 才有人知道（PR #1961）

上一条讲的是「stage 排在哪」，这条讲**它跑多久算跑完了**。

上一节的表格里已经能看到形态：`ESLint 零警告` 与 `单元测试` 各有一条跑次挂在
**8640s（2h24m）** 才被掐断，留下的只有一句 `timeout of 8640000ms exceeded`。
而**同一步在别的跑次上是 114s / 256s / 827s** —— 差两个数量级，说明那不是它变慢了，
是**这台机被压死了、它根本没在算**。

**为什么会等满 2 小时**：平台对每个 Job 的默认上限就是 **2 小时**
（`docs.cnb.cool/zh/build/timeout.md`：无输出超时 10 分钟、最大执行时间默认 2h /
最大可设 12h）。本档此前**一个 stage 都没声明 `timeout`**，于是卡死的最坏收场就是
「等满平台上限、然后丢掉全部上下文」。**这一格不需要修代码，需要给预算。**

现在几个真花钱的 stage 带上量级余量的预算（判据在 `tests/no-platform-ci-config.test.ts`）：

| stage                | 实测（跑得完的形态）                                                                                                                                                                                                                          | 预算  | 依据                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------- |
| `每日 ESLint 零警告` | 114s（本机热缓存）/ 311s（本机冷跑）/ 256~274s（节点历史）                                                                                                                                                                                    | `30m` | 与 `每日生产构建` 同档；**2026-10-19 起它在每日那一条上**，见 §13.5.23                                           |
| `单元测试`           | 827s（`cnb-eus-1k5058g8l` 全量绿）/ 198s（本机 `--maxWorkers=4`）                                                                                                                                                                             | `45m` | 三倍余量（**当前临时停用**，见 §13.5.3.9 第三件）                                                                |
| `每日生产构建`       | 118s（`cnb-eus-1k5058g8l`）/ 131.0s（`cnb-ln5-1k540cfn1`）                                                                                                                                                                                    | `30m` | `next build` 在冷节点上慢得多；**2026-10-18 起它在每日那一条上**，PR 的预算名单里不再要求它有（判据见 §13.5.23） |
| `浏览器安装`         | 首跑 2m12s（`cnb-7oo-1k51r518b`：自取走完 119 MiB，红在老路要拉的 ffmpeg 上）；二跑 1.1s（`cnb-cdt-1k51s6mf1`：落点已有那一件，走「已装，跳过下载」）                                                                                         | `20m` | 首下 ~100+ MiB，装不上要能报出来                                                                                 |
| `E2E 关键流程`       | **首次真跑到**是 2026-10-21 的每日档：`1 failed / 80 passed`、本格 100.0s（红在一条主题 token 断言，三次 retry 同形；读数与定性见账页 表 D + 立案 5）。这一格此前**零执行记录**——不是「没跑过」的猜测，是每日档前面的构建格一直红着把它挡住了 | `30m` | 与本地那一档同量级；预算**不动**（100s 离 30m 差一个量级，而那条红不是超时形态）                                 |

⚠️ **上表那批秒数是 `F:`/NTFS 时代的**（2026-10-13 → 10-20 之间在各跑次上量的）。开发与 CI 已于
2026-10-20 搬到 `G:`/ReFS（两卷同一块 NVMe），2026-10-21 用同一台机、同一份 master 复测了一轮：
每日档在**不接槽**那一臂上读到 `每日 ESLint 零警告` 168.1s、`每日单元测试` 627.9s 墙钟（1 红，不是超时形态）、
`每日安装依赖` 48.8s（暖）/216s（冷），`每日生产构建` 的 `next build` 本体 ≈116s——
**方向是「没有变慢，多数还更快」，所以那四个 `timeout` 预算一个都不动**（它们与实测之间还有 10–20 倍余量）。
逐格读数、两个臂、以及「每日档此刻被两条与搬盘无关的在红挡住」那件事本身，都在
[`docs/audits/2026-10-21-timing-baseline-refs-volume.md`](../audits/2026-10-21-timing-baseline-refs-volume.md)；
引用旧数时连同这一句一起引，别把 NTFS 时代的绝对值当今天的基线。

**其余 stage 刻意不给**：它们都是秒级的 `node scripts/check-*.cjs` 一族，
给它加预算只是噪音，而「所有 stage 都要有预算」这种规则本身就会长成一张没人看的名单。
判据那边也按**点名**判（不是「全都要有」），并且判**量级**——
写成 `2h` 等于没写（与平台默认同值），写成 `1m` 会误杀真跑得完的形态。

**另一半是让「几条流水线挤一台机」不再发生。** 自托管这一档只有**一台**节点
（`orange-connector`），而一次 PR 上连着推几个提交，每个 `pull_request` 事件都起一条
**全量**流水线、全落到同一台机上 —— 实测有三条并行、三条一起冻结。被压死的那一条
**拿不到 CPU，于是既不推进也不报错**。

流水线级 `lock` 加 `cancel-in-progress: true`：同分支上前一跑被新一跑终止，不同分支
互不影响。**这不是「跳过门禁」**—— 被终止的那条对应的修订号已经不在分支上了，
它的读数本来就没有意义。

> ⚠️ 「它的读数本来就没有意义」这句**对 PR 成立、对 `push` 不成立**（ISSUE #2396）：
> `master 合并复核` 判的是落到 master 的那**一笔**，不是「分支现在的样子」——
> 被终止即那笔没有结论。所以那一把改成排队（`cancel-in-progress: false`），
> 理由与现场读数见本章 §13.5.3.10 的「`push` 那一把排队而不终止」。

> **与「降并发不抬预算」那条（§13.5.3.8）是同一句话的两个面**：那边降的是**单条流水线
> 内部的宽度**（`--maxWorkers=4`），这边收的是**同时在跑的流水线条数**。
> 两条都不动用例、预算、覆盖率阈值。

两条都在 `tests/no-platform-ci-config.test.ts`，各带反向复算：把 `lock` 那两行去掉、
或把四个 `timeout` 去掉，判据当场点名（实测见该文件的「判据不是空转」那组）。

###### `lock.key` 不能吃默认值：**它在 PR 上会退化成「全仓共用一把锁」**（ISSUE #1981）

上面那条「同分支只留最新那一跑」有个前提被写错了：默认 key 是 `分支名-流水线名`，
而**`pull_request` 事件下 `CNB_BRANCH` 取的是目标分支名**（官方 `build-in-env.md`
§CNB_BRANCH：「合并类事件 → 目标分支名」）。于是「分支名」这一半在所有 PR 上**恒等于
`master`**，`cancel-in-progress: true` 实际变成**全仓只留最新那一跑**：

- 任意两条并行 PR **互相掐停**（现场：PR #1980 掐掉了 #1982 那条）。
  代价不是「慢」，是**白跑一整条** —— 而且被掐的那条连失败原因都不会留下；
- 节点总共只有一台，于是「并行 PR」被这件事变成了互斥排队。

修法**不是**把 `cancel-in-progress` 关掉（那会退回 #1961 那条「几条全量流水线挤一台机、
三条一起冻结」），而是**把 key 写出来**：

```yaml
lock:
  key: pr-$CNB_PULL_REQUEST_IID
  cancel-in-progress: true
```

- PR 上 ⇒ `pr-<PR 编号>`：**每个 PR 互不相同**，不同 PR 之间再不相干；同一个 PR 里连着
  推几个提交仍落回同一把锁（后一跑终止前一跑 —— 这才是原本想要的粒度）；
- `push` 上 ⇒ `pr-`（`CNB_PULL_REQUEST_IID` 在非合并类事件上无值）：**这一档当时只有一条流水线**
  （`master 合并复核`），「一条就够」，不带分支名不丢语义。

依据两条，都在官方文档里：`lock.key` 是 `build/env.md`「支持变量替换的属性」那张表里
**点名**的一格；`CNB_PULL_REQUEST_IID` 见 `build-in-env.md`（PR 仓库内编号）。
**刻意不用** `CNB_BRANCH`（正是它会退化成目标分支），也**不用**
`CNB_PULL_REQUEST_ID`（PR 的全局 ID，跨仓库才需要那个粒度）。

为什么**不**按事件分两档各写一份 `lock`：那要么靠「变量缺省为空」去兜（没实据），
要么把 `lock` 从 `.common` 锚点里搬出来抄两遍 —— 而两份锁配置漂了之后「哪一份是真的」
没有判据能回答。一条 key、用「非 PR 事件该变量无值」这条有文档依据的性质分叉，
是这里能拿到的唯一一份事实。

###### 那半句前提被两次新增推翻：非 PR 的锁现在**按触发类**各一把（ISSUE #2114）

上面那句「这一档只有一条流水线」是 2026-10-17 的事实，而它写在注释里、没人回来改。
每日档的三条触发口（定时 / 手点 / API）与单跑口的六条都是 `<<: *common` ⇒ 到 2026-10-22
已经有**九条**非 PR 流水线共用一把退化的字面 `pr-`。后果不是排队变慢，是**读数被销毁**，
两次都取到了逐秒对账：

- `cnb-5j9-1k5bc4p4u`：前 9 格全绿，最后一格 `每日单元测试` **cancel** ——
  终止时刻与两笔 master push 的 `createTime` 相差 3 秒；
- `cnb-lm1-1k5h1otqt`（`api_trigger_build`，一次按需复验）：跑到第 **244.06 秒**被 `cancel`，
  与那次 push（`cnb-ndi-1k5h20bhg`，`2026-10-22T05:40:39.000Z`）差 **0.2 秒**；
  它前面已经花了 244 秒装依赖 —— 被掐掉的正是「一个人为了排障刚点下去的那一跑」。

所以这把锁**按触发类**分开，键名一律是**字面量**（不带变量 = 不存在「某个事件上无值就退化」）：
`push` / `daily`（三条每日触发口，那份互斥是刻意保留的）/ `oneshot-build` / `oneshot-e2e` /
`oneshot-unit`。PR 那一把（`pr-$CNB_PULL_REQUEST_IID`）一字未动。

###### `push` 那一把**排队而不终止**：它判的是逐提交的读数（ISSUE #2396）

分锁之后仍然有一处「掐掉旧的一跑」，而且它掐的是一个**逐提交**的判据。
`master 合并复核`（`check-branch-guard.cjs --merge-commit`）回答的是「落到 master 的
这笔是不是 PR 合并形态」，一个提交一个结论；被终止的那一跑 `status: cancel`、
那一格 `skipped` —— **前一笔提交从此没有读数**，而 `cancel` 在界面上看起来就是「挂了」。

现场是同一晚的两对，间隔都在 12 秒以内：

| 构建                | createTime | 时长    | 终态    |
| ------------------- | ---------- | ------- | ------- |
| `cnb-9qi-1k5qojle1` | 16:08:50Z  | 13910ms | cancel  |
| `cnb-jpf-1k5qok15v` | 16:09:02Z  | 23584ms | success |
| `cnb-qta-1k5ptts6m` | 16:22:33Z  | 12195ms | cancel  |
| `cnb-bt0-1k5ptu59c` | 16:22:42Z  | 30470ms | success |

两条 prepare 里的原文互相印证（`cnb-9qi` 写 `The current pipeline is terminated`，
`cnb-jpf` 写 `the ongoing pipeline is terminated: cnb-9qi-1k5qojle1`）——
`cancel-in-progress: true` 的语义就是「同 key 上后到的终止先到的」，而 `key: push`
是仓库级字面量，没有分支 / sha 维度。

推论的依据只有一条：**这条流水线不吃「互斥省时间」那一套收益**。
2026-10-28 定时读数时它整条只有一格（合并形态复核）、20~35 秒，大头是全量 clone 的
Prepare；终止换来的不是省时间，是**销毁读数**。于是它成为唯一一把
`cancel-in-progress: false` 的类锁（同 key 上排队，逐笔给结论）。

> **2026-10-28 扩格后的订正**：push 档现在是「树级校验档」（`COMFYAPP_CI_PUSH_GATES`：
> 形态复核 + 安装依赖 + 文档链三格 + 工作区出处），整条不再只有一格、成本也不再是
> 20~35 秒 —— 而这正是当年那句「若哪天它扩成多格、成本上去了，先改判据与本节」所指的
> 时刻。**结论不变、理由加重**：成本越高，终止销毁的结论越贵，`cancel-in-progress: false`
> 比以前更不能松。

###### `cancel-in-progress: false` 单独在场**不等于排队**：这把锁还缺 `wait: true`（ISSUE #3207）

上面那一节把「不终止旧的一跑」修掉了，可它自己留下了一个没被读出来的前提：
**「不终止」不等于「会等」**。官方 `grammar.md#pipeline-lock` 那一行是两个参数：

| 参数                 | 默认值 | 说明                           |
| -------------------- | ------ | ------------------------------ |
| `cancel-in-progress` | false  | 终止占用锁**或等待锁**的流水线 |
| `wait`               | false  | 锁被占用时是否**等待**         |

两个默认值叠起来是「既不终止、也不等」—— 于是两跑重叠时**后到那一跑的读数被销毁**，
而 #2396 要的是「**两笔都该有结论**」。现场是同一分钟内的一对（2026-11-05）：

| 构建                | createTime | 时长     | 终态      | Prepare 原文                                                                                                     |
| ------------------- | ---------- | -------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| `cnb-310-1k6m7jap1` | 16:10:17Z  | 110274ms | success   | `get lock moon-read/comfy-app-t3-push` 之后 6 格全绿                                                             |
| `cnb-o1g-1k6m7jj8q` | 16:10:26Z  | 405ms    | **error** | `Pipeline init error: The lock (moon-read/comfy-app-t3-push) is occupied and the current process is terminated.` |

后到那一跑 6 格全 `skipped`、连一格都没跑。**最常见的产生方式不是人手连推**：
合并后紧跟一次「删源分支」就是第二笔 `push`（`branch.delete` 用默认分支的代码与配置
跑，见 `trigger-rule.md` §Branch 事件），而它是平台自己发起的 —— 没人会去补跑那笔，
缺的读数就永久缺着。用户侧的观感正是「合并后触发的 push ci 被中断」。

修法是把那个参数补上（`wait: true`，与 `cancel-in-progress: false` **不冲突**，
官方 schema 里两者是同一张表的两个键）：

```yaml
.lock-push: &lock_push
  key: push
  cancel-in-progress: false # 别终止旧的那一跑（#2396）
  wait: true # 别掐掉新来的那一跑（#3207）
```

判据随之扩成两条，都在 **R6**（`tests/no-platform-ci-config.test.ts`）：`key: push`
那把必须 `cancel-in-progress: false` **且** `wait: true`。反向复算三种：写回 `true`
⇒ 点名「逐提交读数被销毁」；摘掉 `wait: true`、或写成 `wait: false`（与漏写同义，
平台默认就是 `false`）⇒ 点名「后到那一跑在 Prepare 里直接被判 `the lock … is occupied`」。

⚠️ 不要顺手把 `wait: true` 抄到 `daily` / `oneshot-*` 那几把上：那几档要的正是
「同一台机上不要同时压两遍」（§13.5.3.8 / §13.5.21），排队会把互斥换成高峰时段的堆积。
`wait` 的代价在这里是可以承受的 —— push 档两跑重叠时后到者只是**等**一条 110s 级的
流水线（Prepare 大头的全量 clone 在等锁**之前**已经做完），而不是被销毁。

⚠️ 这是**这一档**的取舍，不是「`cancel-in-progress` 不好」：`daily` 与 `oneshot-*`
那几档照旧终止（同一台机上不要同时压两遍那几格重档，见 §13.5.3.8 / §13.5.21）。
若哪天 `push` 扩成多格、成本上去了，先改判据与本节，而不是把 `true` 悄悄写回来。

⚠️ 与用户报告的现象要对上：**不同分支的两笔 push 不会被这条互掐**（key 是字面量
`push`，但 PR 走的是 `pr-<iid>` 那一把，合并进 master 之后的 push 也各自从头到尾
只与自己的前一跑竞争）。真正的灭点是「同一个 master 上连着来两笔」——
squash 不同分支 = 连续两次落 master = 两条 `push` 流水线，第二笔终止第一笔。

判据在同一条用例里：**R2** 从「必须 `cancel-in-progress: true`」改成「必须**显式写了**
这一行」（`null` = 漏写，两件事不同），**R6** 判 `key: push` 那把必须是 `false`
**且** `wait: true`（后一半见下一小节）。
反向复算三种：把 `push` 那把写回 `true` ⇒ 点名「逐提交读数被销毁」；摘掉 `wait: true`
⇒ 点名「后到那一跑在 Prepare 里直接被判 occupied」；
把 `daily` 那把的 `cancel-in-progress` 删掉 ⇒ 点名「没有显式写」。

**它不推翻 §13.5.21 那条「不动 `lock.key`、先有车道再分锁」的决定** —— 那条拒的是
**按车道分锁**（给一台机造出并行容量），这里做的是相反的一件事：把「一件工作被另一件
不相干的工作掐掉」修回去。同一台机上几条重档会叠加这件事**本来就存在**（PR 之间各用
`pr-<iid>`，早已在并行；每日档这一把 `pr-` 与它们本就不同名），压力的答案住在
`scripts/ci/ci-load.mjs` 那条按现场核数收敛里（§13.5.21），不在锁里。
而「按事件分两档各写一份」那条反对意见在这里仍然被避开：**每类只有定义一处**
（`.lock-*` 锚点），流水线只**引用** —— 漂移的那一半由下面的判据拦。

判据是 `pipelineLockKeyTemplate()` + `resolveLockKey()` + `pipelineLockAssignments()` +
`lockClassViolations()` 四条（`tests/no-platform-ci-config.test.ts`）：
前两条把 `.cnb.yml` 里那份**原文**摘出来（回 `null` = 没写，判红）、把变量**真代进去**
算平台会得到的 key —— 只看原文判不出「两条 PR 会不会撞」，必须代。后两条把每条流水线
的**有效锁**与它引用的 stage 清单收出来，判五件事：
**R1** 非 PR 每条都有显式 `lock:`（靠继承 = 那次退化的入口）；**R2** 引用的类锁在场、
**显式写了** `cancel-in-progress`、key 是字面量；**R3** 同一把锁只许给同一份工作清单
（一把锁挡的是「同一件事被重复排队」，不是「所有非 PR 的事」）；
**R4** 任何一条非 PR 的 key 都不许等于退化形状 `pr-` 或 PR 那把；
**R5** PR 那一条的 key 仍随 PR 编号变（#1981 那一半不许回退）；
**R6** `key: push` 那把必须是 `cancel-in-progress: false` **且** `wait: true`
（#2396 + #3207，理由见上面两小节 —— 前者管「别终止旧的」，后者管「别掐掉新的」）。
反向复算实测过十种红形态：删掉 `key` 那一行 / 换回 `$CNB_BRANCH-质量门禁` /
**去掉某条的 `lock:` 覆盖** / 两类并成一把 / 类锁漏掉 `cancel-in-progress` /
`push` 那把写回 `cancel-in-progress: true` / **`push` 那把摘掉 `wait: true`** /
**`push` 那把写成 `wait: false`**（与漏写同义）/ 类锁里放变量 / 类锁写成 `pr-` ——
以及「解析器收不出流水线时必须出声」（恒空转的判据比没有判据更坏，见 §13.5.12）。

###### 那条模板本身也是**在册而无人出勤**：`.common` 降级成门禁台账

上面这一族最初全部挂在 `.common: &common` 上 —— 它是自托管时代的**流水线模板**（`runner` +
`lock` + `retries` + 九个流水线级 `env`）。主列、触发口、判决回调三次迁移之后，
**`<<: *common` 在非注释行里归零**：15 条流水线每条都自带形态，那份模板一个字都没生效过。

留着它的代价不是「多几行」，而是**判据照着它出假读数**：

- 容器计划按「文件里第一份 `runner:`」读，第一份就是那份自托管模板 ⇒ 全仓平台池时它照念
  `self-hosted`（改逐条，见 §13.5.3.4.1.5 的实现落点）；
- 锁这一族按锚点体判「有没有 `cancel-in-progress` / key 是不是 `pr-$CNB_PULL_REQUEST_IID`」⇒
  判的是模板，不是任何一条真会跑的锁；
- 而顶注仍在讲「漏掉那一行会退化成平台池、核时重新开始计费」——读配置的人会以为自托管还是现形态。

处置（取向：能生效的留下，惰性的删掉，而不是把判据改回去迁就模板）：

1. 块名改为 `.ci-gate-registry`，**只保留确实被判据从文件文本读取的登记项**
   （`COMFYAPP_CI_GATES` / `_DISABLED_GATES` / `_GATES_ELSEWHERE` / `COMFYAPP_CI_PYTHON_PROBE`），
   头注写死「没有任何 `<<:` 引用它，也不该有」；惰性的 `runner` / `retries` 与从未生效的
   六个 env 键删除。
2. 两把 PR 锁改成显式锚点 `.lock-pr` / `.lock-mirror-pr`，主列与镜像出口由内联块改为引用
   ⇒ **锁只剩一种读法：引用**。`lockRef === null` 从此是缺陷信号（落平台默认 key），
   不再是「它大概吃的是模板」这种含混读数。
3. 判据逐条化：`hasPipelineLockCancelInProgress()` / `pipelineLockKeyTemplate()` 按每条自己
   引用的锁定义判；runner 复用唯一那份解析器（`ci-container-plan.mjs`），不在测试里写第二份
   —— 本仓已有六份 `.cnb.yml` 解析器，再加一份就是再多一处会漂的事实。
4. `lockClassViolations()` 两道卫兵换序：先判「一条流水线都没解析出来」，再判「主列没声明锁」。
   原次序会把**解析器坏了**误报成**配置没写锁**，把修的人指到错的门上。

⚠️ 这一族顺带挖出解析器一个潜伏的洞：`pipelineLockAssignments()` 只认缩进 6 的 `name:`，
而 `- name: 质量门禁` 这一族把名字写在列表项那一行 ⇒ 那四条流水线在表里一直是**空名字**。
过去没人拿名字过判所以没响；改逐条判之后它当场显形。**「判据从没用到某个字段」不等于
「那个字段读对了」** —— 这是恒转判据的另一张脸。

###### 同一族的一个面：**探针参数**不合格，「有 Python」会被判成「没有」

把上面那些收干净之后，红点前移到最后一个从没跑过的 stage（`E2E 关键流程`）。
它先是在**加载期**崩（`.ts` 的无后缀相对 import，见 §13.5.3.5.1 的「第五类」），
修掉之后换成一句**错的**判决：

```
工具链自证 / Python 可用性   597ms  ✅（找到了解释器）
单元测试                      ✅（相关用例走 env 档跳过，全量档 38 skipped 而不是本机 24）
E2E 关键流程                 562ms  ❌  [e2e] ✗ PATH 上没有可用的 Python
```

`resolvePython` 一度把 `whichCommand` 的 `probeArgs` 写成**硬编码的 `["--version"]`**，
绕过了本模块自己的 `pythonProbeArgs` —— 而后者的存在理由**只有一条**：给 `py` 补 `-3`。
裸 `py --version` 是「列出已装版本」并退非零，于是 `py` 被 `whichCommand` 当成
**不可用**跳过、整个函数答「这台机器没有 Python」。而 `resolvePython` 的 `return` 里
明明写着 `args: ["-3"]` —— 它知道 `-3`，但只用在「选中之后怎么起它」，
管不了「选不选得中」。

**这与 §13.5.3.5 记的那次「两处各探一次、各判一次没有」（#1959 第二轮）是同一个病**，
只是这次两条探针都在本仓、而且**同一次构建里互相矛盾**。修法一句话：探针参数也走
`pythonProbeArgs(name, ["--version"])` —— 一份事实源。

**为什么旧的用例没照出来（这条比修法更值得记）**：那个注入探针只看**文件名**、
把 `args` 整个丢掉，所以「选中了 `py`」这条断言**恒真**。要照出这一格，判据必须
**记下真收到了什么参数**，并让探针「只有带 `-3` 才答起得来」—— 那样它判的才是
`whichCommand` 眼里 `py` 到底可不可用。反向复算：改回硬编码，判据当场点名
（`src/lib/process/python-resolve.test.ts`）。

> 与本文件反复出现的那句同源：**「命令在」不是「可用」**。这里多一层 ——
> **「可用」也得用对的那条命令去问**，问错了得到的「不可用」同样是一句假话。

###### 同一族的第三个面：**探针失败码也要分「没量到」与「起不来」**

`E2E 关键流程` 那一格的**真因**是另一个：`{ ...process.env }` 在 Windows 上拿不到
`PATH`（系统把键存成 `Path`，普通对象不认），`whichCommand` 因此扫了一个**空 PATH**
—— 读数只有 0.6s 正是「扫空」的形状。修法见 `changelog.d/1961-env-path-key-case.md`
（`envVar(env, name, platform)`）。本条记的是同一条链上**另一件独立成立**的事：它由
`c42b15f3` 立案、由本笔把范围收齐，两者不互斥。

机制：一次「起一次确认」失败时 libuv 给的 `code` 是**非空**的，而 `usableCommand`
原先照「非空即失败」读 ⇒ 候选被跳过 ⇒ 全跳过 ⇒ `whichCommand()` 返回 `null` ⇒
上层读成「这个命令不存在」。而失败码里有一类说的是**机器当时的状态**、不是这个命令的
属性：

| 归类       | 码                                                                      | 读成                                                         |
| ---------- | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| **没量到** | `ETIMEDOUT`、`EAGAIN`、`EMFILE`、`ENFILE`、`ENOMEM`、`EBUSY`、`UNKNOWN` | **可用**（跳过它等于把「拿不到测量」读成「被测对象有问题」） |
| **结论**   | `ENOENT`、`EACCES`、`EINVAL`、`ENOEXEC`                                 | 不可用（「起了一次、明确失败」）                             |

`UNKNOWN` 单列的理由：libuv 认不出的错误码一律落到它，满载节点上它来得**快**
（不是超时那条路）。

判据是 `isTransientSpawnCode()`，放在 `usableCommand` 而不是默认探针里 —— 探针只负责
**取事实**（libuv 给了什么 code），「这个 code 算不算不可用」是判据，对注入探针的单测
一视同仁。同类码用**具名集合**表达，下一个码该归哪一类看集合名就知道。

> 与 §13.6.2 那条同源：**拿不到测量 ≠ 测量结果是红的**。这里多一层 ——
> 它也不等于**被测对象**有问题。判据在任何一次失败的进程交互之后，先问的是
> 「这一次量到了吗」，再问「量到的值说明什么」。

###### 同一族的第四个面：**裸宿主机没有「镜像预装」那一层**（浏览器）

上面三件收干净之后，`E2E 关键流程` 终于**进到了用例层之前的那一步**，红在浏览器缺件上：

```
[e2e-run] Python 预检：用 python → D:\Program Files\Python312\python.exe   ✅（这一格修好了）
[e2e] ✗ Playwright 要用的浏览器二进制不在（headless 档走的是 chromium_headless_shell，
      它与完整 chromium 是**两个**下载物）
[e2e]   期望的路径：C:\WINDOWS\system32\config\systemprofile\AppData\Local\
        ms-playwright\chromium_headless_shell-1243\chrome-headless-shell-win64\chrome-headless-shell.exe
```

**成因不是配置写错，是这条件路径与旧版的一处形态差异**（见 §13.5.3 开篇那张表的
第 1 行）：旧版 `docker.image: node:24` 那条路里，Playwright 的浏览器是**镜像白拿的**；
换成自托管裸宿主机之后那层兜底没了，而 `pnpm install` **不会**拉 Playwright 的浏览器
二进制（那是 `playwright install` 的事）。也就是说，这一格是**白拿的东西被还回来了**，
不是新冒出来的需求。

修法与 Python 那一步**刻意不同**，差别的来源是「这一格有没有第二条路」：

| 格     | 机器上存在别的路吗                                                          | 所以这一步                                                    |
| ------ | --------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 解释器 | 存在 —— 可能装了、只是这个执行账号的 PATH 看不见（那要人改 PATH，不是代装） | **探**：探到放行、探不到才红并把取证打出来（`--python-only`） |
| 浏览器 | 不存在 —— 二进制**只可能来自 `playwright install` 这一条命令**              | **装**：装不上才红（`--playwright-only`）                     |

即：「能不能替机器做这个决定」，取决于这一格有没有别人也能满足的形态。
硬凑成一种（两边都装、或两边都判红）会在其中一格上错。

同批两条约束：

- **顺序**：`浏览器安装` 排在 `E2E 关键流程` 之前。要下 ~120 MiB（见下面那条
  「只装 headless shell」）；而判「装没装成」是零成本的。排在后面 = 那个结论要么
  看不到、要么在最贵的位置才看到（与 `Python 可用性` 同源）。
- **装的是哪几件**：**只有 `chromium-headless-shell`**，不是
  `playwright install chromium chromium-headless-shell` 那两件。本仓
  `playwright.config.ts` 只有**一个** project（`chromium` + 设备档 `Desktop Chrome`），
  CI 上恒 headless ⇒ 真被启动的是 headless shell。而 `chromium` 那一件是
  `chrome-win64.zip` **205 MB**、headless shell 是 **120 MB** ——
  实测（`cnb-g9d-1k515kvrq`）这台节点把前者拉到 **120s 超时**收场（同一镜像上
  后者是好的），于是「多下一件以防万一」变成了这一步红、`E2E 关键流程` 一步都
  跑不到的唯一原因。判据仍是「装完复验」（按落点找 headless shell），所以少装那件
  **不改判据**；`preflight-browser.mjs` 里那条两件的出口命令是**给人**的手工出口，
  与流水线这一步不是同一件事。台账在 `BROWSER_PACKAGES`（一处定义，装与判都从它取）。
- **预算**：给 `20m`。冷节点 + 慢链路够用，而卡死（CDN 不通）时也能在 20m 报出来，
  不必等满平台默认的 2h 墙钟。判据是「装完退 0」，预算只管多久放弃 —— **不是放宽判据**。

两条都在 `tests/no-platform-ci-config.test.ts` 里带反向复算（把 `浏览器安装` 从
`COMFYAPP_CI_GATES` 里摘掉，判据当场点名）。

> **⚠️ 这一格落地时连着踩了两个「绿着不干活」，两个都值得留着。**
>
> **① 拼命令行时带上了探针参数。** `findPnpm()` 交出来的 `args` 是「**探一趟**
> pnpm」的完整形态（宿主形态时是 `[…] -File pnpm.ps1 -v`，直接命中时是 `["-v"]`）。
> 照 `args` 拼真命令会得到 `pnpm -v exec playwright install …` —— 而 `pnpm -v`
> **只打印版本并退 0**。实测那一句一个字节都没下载，于是这条 stage 报**绿**、
> E2E 照旧报「浏览器二进制不在」。远比直接红难过：看日志的人会以为浏览器装好了。
> 修法是分开表达这两种形态（`findPnpm()` 另交一份去掉探针参数的 `prefixArgs`），
> 判据钉住「`prefixArgs` 里不许有 `-v`」并反向复算过。
>
> **② 退出码没转出去 —— 这一条更隐蔽，因为它把「修好的①」也一起废掉。**
> 本脚本末尾的「是不是被直接执行」守卫此前是裸 `main();`，而 `main()` 的返回值就是
> 退出码。于是 `--python-only` / `--playwright-only` 里那些 `return 1` **全部被吞
> 掉**，进程**恒退 0**。实测：把 `浏览器安装` 的复验指到一个空落点，它明明打了
> 「`playwright install` 报了成功，但那一件二进制不在盘上」并 `return 1`，
> **退出码仍是 0** —— 那一段话是给人看的，平台读的是退出码。
> 也就是说 `Python 可用性` 与 `浏览器安装` 这两步**存在的全部意义就是「缺件时红」**，
> 而它们从来红不了。修法是把返回值交给 `process.exit()`。
>
> **③ 顺带的第三件：装完必须复验。** `playwright install` 是一条**下载**命令，
> 有三种「退 0 但东西没落地」的形态：传输被截断、落点不可写、CDN 回了一份错误页
> （HTTP 200 的 HTML，Playwright 不解析它 —— 既没报错也没装上）。自托管节点是台
> 长期存在的机器，盘满与代理拦都不稀奇。所以装完按落点找一次那个 headless shell
> （按**形状**找、不写死 revision 号），与 `installAndReverify()` 的「装完回到
> `findPython()` 再探一遍」同一条口径：**装与判是两件事**。
>
> 三条都有判据（`tests/ci-toolchain/（按 describe 组拆分的多份）`），且都**反向复算过**
> （把 bug 形态放回去，判据当场点名）。这一格的教训一句话：**「这一步报了绿」
> 与「这一步做成了那件事」之间，差的正是这三条。**
>
> **④ 第四件：失败时给的是「读数」，不是又一句「装不上」。** 三条收干净之后这一格
> **会红**了，但红的时候日志里得能读出**为什么**。上面那句现场里
> `timed out after 30000ms` 的 30s 是 Playwright 的默认**套接字**超时
> （`NET_DEFAULT_TIMEOUT`），而这一件包是 180 MiB —— 慢链路上它被按时掐断，与
> 「这个地址不通」长得一模一样，**处置却相反**：前者要换镜像
> （`PLAYWRIGHT_DOWNLOAD_HOST`），后者要放宽多久算超时
> （`PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT`）。
>
> 所以失败话术后面跟的是 `playwrightInstallHints()`：逐条列出试过哪个地址、各自
> 怎么败的，再给上面那两个出口（都是 Playwright 自己的键，本仓不发明第二套）。
> 只有真撞上「下载失败」字样时才打 —— 别的失败形态（pnpm 不可用、盘满）不需要这两条
> 建议，凑上去只会让人往错的方向看。`浏览器安装` 那一步同批显式给
> `PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT: "120000"`（只关「多久放弃」，**不改任何
> 判据**）。两条判据：`tests/ci-toolchain/（按 describe 组拆分的多份）`（读数的两个方向）与
> `tests/no-platform-ci-config.test.ts`（那一步必须带这个键 —— `env` 的写法错了
> 不会有任何解析期报错，只会在下一次下载时以同一个形态再红一次）。
>
> **④ 的续集：把「多久放弃」放宽之后照旧超时，结论就变了 —— 换成镜像。**
> 实测（`cnb-gt1-1k513ill4`）：30s 放宽到 120s 之后，原文变成
> `timed out after 120000ms`。于是「这一次没量完」不再是解释 —— 这台节点**真的
> 到不了** `cdn.playwright.dev`，180 MiB 在这样一条链路上等多久都不会到。
>
> 所以 `.cnb.yml` 的 `浏览器安装` 那一步同批给
> `PLAYWRIGHT_DOWNLOAD_HOST: https://cdn.npmmirror.com/binaries/playwright`
> （Playwright 自己的键）。选这个镜像是因为**它真能供上这一件**：按同一段路径实测
> 回 HTTP 200，15s 内收到 99 MiB —— 「换个镜像」这句话没有读数撑着就只是猜测。
>
> 判据补在 `tests/no-platform-ci-config.test.ts`：那一步的块里**必须同时有**
> `PLAYWRIGHT_DOWNLOAD_HOST` 与 `PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT`。
> 少了镜像那一行，这一步会以「超时」的形态一直红下去，而人只会不断去调那个超时数字
> —— 调它对「到不了」这件事一点用都没有。
>
> **这一格的第五个面（口径收成一句）**：`playwright install` / `python -V` /
> `which pnpm` **退 0，都只是「那条命令」的属性**；要判的是**下一格** ——
> 二进制落没落地、解释器在不在 PATH 上、pnpm 的哪种形态真能被起。判据必须长在
> 下一格上，否则「绿」只说明这一步自己没报错，而它要回答的问题一个字都没答。
>
> **⑤ 第五件：第三次红不是配置写错、也不是判据缺失 —— 是那一步「无条件重下」。**
> 现场 `cnb-gt1-1k513ill4`：1732s 的门禁**全绿**，最后红在 `浏览器安装` 的下载上，
> 而机器上**什么都不缺**（浏览器早就在落点里）。四个面收干净之后这一格**会红**了，
> 于是它开始**在链路抖的时候红** —— 而这一格要回答的问题是「这一档跑得起来需要的东西
> 在不在」，不是「今天能不能连上 CDN」。
>
> 三处同批（都记在 `scripts/ci/ci-toolchain-browser.mjs` 的头注里）：
>
> - **装过的就不下**：开跑前先按落点判一次（与那条复验**同一份实现**），两件都齐
>   直接跳过。判据仍是「东西落地了」，所以「只装了完整 `chromium`」这一档**不会**被
>   放过 —— headless 档用的是 `chromium_headless_shell`，两者是 `browsers.json` 里的
>   两个条目。
> - **下载根由外面给**：`runPlaywrightInstall()` 认 `PLAYWRIGHT_DOWNLOAD_HOST`
>   （Playwright 自己的键），设了就**只用它**；`.cnb.yml` 那一步同批配上。
>   为什么必须有一条「外面给」的路：Playwright 的**三个内置镜像是同一族**
>   （`cdn.playwright.dev` / `playwright.download.prss.microsoft.com`），
>   `retryCount = 5` 是换镜像重试 —— 这一族一起不通时，那次「回退」在同一张网里
>   **等于没有**（实测逐字打了 5 次同一个域名，然后 `Download failure, code=1`）。
>   ⚠️ **分母是两个不同的地方，别混**：**具体那个镜像站**写在 `.cnb.yml`（它本来就
>   与节点/网络绑定，换机器时是人在改配置）；**源码里不写死任何镜像**，只认那个键 ——
>   写死等于把「哪面墙怎么过」塞进逻辑层，换台机器就静默失效，而这一步的判据是
>   「装完能起才放行」，它会绿着把错的东西放过去。
> - **失败读数认得出「同一族被反复试」**：`playwrightInstallHints()` 按试过的根分两档，
>   同族那一档给的出口是「**给一个能通的根**」，而不是「超时再改大一点」
>   （`5 × 120s` 已经试完了，加时间不解决）。别的失败形态照旧不给这两条建议。
>
> 判据：装过的一次下载都**不发起**（`exec` 真被调过即红）、只装一半**不许跳过**、
> 设了根就**只用它**、拼出来的命令行里**不许有探针参数 `-v`**（那是 `findPnpm().args`
> 的形态，拼进去只会打印版本并退 0），以及 `.cnb.yml` 那一步必须带这两个键。

> **⑥ 第六件（第四次红）：上了下载根却还去试它替不掉的那一族。**「给上了就只用它」
> 此前只是实现里的一句意图，**没有任何判据钉住**。现场 `cnb-g9d-1k515kvrq`：
>
>     下载根由 PLAYWRIGHT_DOWNLOAD_HOST 指定：
>     https://cdn.npmmirror.com/binaries/playwright
>     Downloading … from https://cdn.npmmirror.com/binaries/playwright/…/chrome-win64.zip   ← 同一个根逐字两条
>     Downloading … from https://cdn.npmmirror.com/binaries/playwright/…/chrome-win64.zip
>     Failed to install browsers | … timed out after 120000ms
>
> 同一个根被拆成两条，然后逐次超时。**代价不在那一跑白花的时间上，在两处读数被搅坏**：
>
> - 外面给的那个根**替不掉 Playwright 自己那一族**（实测 `5 × 120s` 全落在 `*.playwright.dev`），
>   所以「再接着试内置族」不是多一条出路，是把同一次不通再花一遍时间；
> - `playwrightInstallHints()` 分「同族被反复试」与「慢链路上没量完」两档，靠的正是**试过的根里
>   有没有非 Playwright 族的**。多出一个 `undefined` 之后前者的判据再也不成立，日志把人引回
>   「把超时再改大一点」那条错路上 —— 而这一步的处置恰恰相反：**这条路对这个根不通**，
>   出口在宿主机 / 网络侧，不在那个数字上（这正是 §13.5.3.5.1 那条「读数必须指向下一动作」的反面）。
>
> 修法是把「试哪几个根」与「没设时回落到谁」分成两个问题：
> `playwrightDownloadRoots()` 说**这一趟起几次进程**（设了就恰好一次；没设就一条空宿主 =
> 交给 Playwright 自己的三档），`playwrightHostsToTry()` 保留原不变量（设了就 `[configured]`、
> 没设就 `[undefined]`，**本仓不替它挑第三方镜像**）。
> 判据在 `tests/ci-toolchain/（按 describe 组拆分的多份）`：设了根就**恰好起一次**、且用的就是它
> （反向复算过：把循环换回「总去试」，判据当场点名）。⚠️ 只钉两个函数的返回值**不够** ——
> 钉不住 `runPlaywrightInstall()` 怎么用它们，所以这一条判的是**真响了几次**。

> **⑦ 第七件（第四次红的下半场）：在别处量到的读数，不能当这台机器的事实。**
> ⑥ 修完「只用它」之后这一跑红才是**对的读数**（这台节点确实到不了那个根），
> 而它红出来的下一步仍然只能靠猜 —— 因为那个镜像值本身是在**别的机器上**量的
> （`cdn.npmmirror.com` 回 HTTP 200、15s 收到 99 MiB），没有人**从这台节点**量过。
>
> 于是失败时**当场量一次**：`playwrightReachability()` 逐个 HEAD 一遍候选下载域
> （Playwright 的三个内置 CDN + 常见的 npm 二进制镜像那两段路径），把每条链路的结论
> 打成读数。三条边界：
>
> - **它是读数、不是判据** —— 探测要几秒且依赖外网，真正的判据仍是「装完能起才放行」；
> - **它不改配置** —— `PLAYWRIGHT_DOWNLOAD_HOST` 是这台机器的事实（镜像站在 `.cnb.yml`，
>   换机器时是人在改配置）。自动改写 = 把一次探测结论冒充成长期决定；
> - **它逐个串行、不并发** —— 这几个域在同一张网上，并发只会让慢的那条把快的一起拖到
>   同一个超时上，读数反而分不开。
>
> 结论里「超时（8000ms 内没有响应）」与「`ENOTFOUND`」刻意分开：前者是「连上了但不
> 说话」（链路慢 / 被拦），后者是「域名都解析不了」（DNS 被切）—— 处置不同。
>
> 判据在 `tests/ci-toolchain/（按 describe 组拆分的多份）`：每个候选出一条结论、两条分得开、
> 探测本身出错也当成一条读数（不抛不吞）、且**装失败时它真的被打印**（不是写了没人调）。
>
> **这一笔不替人做「换哪个根 / 走不走内网代理」那个决定** —— 平台侧仍有一件人工动作。
> 它保证的是：下一次红的时候，日志里有一段**实测**告诉人哪些通、哪些不通，
> 而不是又一句「换个镜像试试」（那句话的性质是猜，而猜已经被证过两次没用）。

###### 这一格的最后一缝：**探测与装之间从来没有过执行者**（ISSUE #1959 第六跑）

上面 ⑦ 把「从这台机器量一次」接上了 —— 但它接在**失败分支**里，也就是说：
它让**下一次**少一点猜测，没阻止**这一次**红。第六跑把这一点摆得很直：

```
环境前提 ✓（它量到 cdn.npmmirror.com → HTTP 200、cdn.playwright.dev → HTTP 307）
浏览器安装 ✗ timed out after 120000ms（同一个根、同一台机器、同一分钟）
```

两句之间隔了四十秒，而**「哪个根到得了」这条读数早就有了**。缺的不是读数，
是把读数**用掉**：`环境前提` 在**它自己的进程**里量（`.cnb.yml` 那一步的 `env` 看不见
`浏览器安装` stage 的 `PLAYWRIGHT_DOWNLOAD_HOST`，反向也一样），装那一步照旧从配着的
那个根开始 —— 于是同一句 `timed out after 120000ms` 连着红了三次
（`cnb-gt1-1k513ill4` / `cnb-g9d-1k515kvrq` / `cnb-t3f-1k51ho0k2`）。

**修法是让装那一步先量一次再决定**（`pickPlaywrightRoots()`）：几秒、无副作用，
用的就是与 `环境前提` 同一份探测（§12.18：打印与判据共用同一次结论，不造第二轮子）。
判读按**三态**，而不是「通 / 不通」两态：

| 探测结论                    | 算哪一档  | 在挑根里的位置                             |
| --------------------------- | --------- | ------------------------------------------ |
| `HTTP 2xx/3xx`              | `ok`      | **排前面** —— 「这一趟量得完」的那一档     |
| `超时（8000ms 内没有响应）` | `timeout` | 按原序跟在后面 —— 它是**唯一值得再试**的   |
| `HTTP 4xx` / `ENOTFOUND`    | `worse`   | 按原序跟在后面 —— 这条链路不通，再试不会变 |

⚠️ **为什么 `ok` 只是首选、不是唯一**：探测是**一次 HEAD**（几百毫秒），而装是
**GET 拉 120 MiB**（起手就是几十秒）。同一台机器、同一分钟，两者可以给出相反结论 ——
第六跑的现场正是如此（探测里那个根本来回 HTTP 200，而装的时候 `timed out after
120000ms`）。所以「量得到的排前面」是**排序**，不是**过滤**：一个都不删。
放行那条判据仍是「装完能起才放行」，这一步只决定**先试哪个根**。

⚠️ **它与 §13.5.3.5.1 那条「给上了就只用它」并存，不是推翻**：那条反对的是
**盲目重试同族内置镜像**（实测 5 次全落在同一个域名上、`retryCount = 5` 的回退等于没有），
而这一笔试的根是**量出来的**。两个分支都判（`tests/ci-toolchain/（按 describe 组拆分的多份）`）：

- 配着的根**量得到** ⇒ 仍然只起一次、只试它（别去试那些不通的）;
- 配着的根**量不到** ⇒ 量得到的那个接过去。这一档正对着第六跑那条读数。

⚠️ **没配根时一个都不量**：那时 `roots` 只有 `undefined`（走 Playwright 自己的内置族，
它自己会挨个试），量它没有地址。所以 `pickPlaywrightRoots()` 的 `probe` 缺省是
**「不量」**、由调用方显式注入 —— 这一支同时是判据「**不出网**」的依据：
探测要用 `httpHeadStatus` 显式给，否则跑一次用例就往真 CDN 发几次请求，
而那类判据只会在别人的机器上红。

> 同一个「接错线的静默降级」在实现里也踩过一次，值得记：`pickPlaywrightRoots`
> 的缺省参数写成它自己（而不是 `undefined` + 显式绑）时，传进来的 `probe`
> **永远到不了那一层**（JS 的缺省参数只在「实参是 `undefined`」时取值），
> 于是它收到的是自己那份「一个都不量」的缺省 —— 新路看起来接好了、其实一次都没走。
> 形态是判据里的假根被**真出网**的探测判成 `ENOTFOUND`，然后开始挨个试真 CDN。
> 这与本文件反复记的那句同源：**「接上了」与「那次接线真的生效」是两件事。**

###### 那「一次 HEAD」其实是错的一格：它把取不下字节的链路判成好链路

上面那张表按「一次 HEAD 的结论」排序 —— 而 HEAD 答的是「这个 URL **允不允许**被取」，
不是「**取得下来吗**」。一台能做 TLS 握手、能回小响应头、却在**大 body 上停住**的链路
（代理 / 深度包检测 / MTU 黑洞）在 HEAD 面前与好链路**逐字同形**，于是：

- `环境前提` 拿它报绿（把 30 分钟后的失败原样放行 —— 它要防的就是这个）；
- `pickPlaywrightRoots()` 拿它把那条**卡死在大 body 上**的根排到**第一位** ——
  于是「机器自己挑一条真能通的根」挑中的恰好是那条走不动的。

现场 `cnb-ald-1k51g8dt9` 把两句话并排放在一起：

```
（HEAD 读数）…/binaries/playwright/builds/cft/…/chrome-headless-shell-win64.zip → HTTP 200
（真实下载）Downloading … from 同一个 URL …… 然后 timed out after 120000ms（**0 字节**）
```

所以探测从 HEAD 换成 `httpDownloadProbe()`：**带 `Range` 的 GET**、跟随 3xx、
**收到第一批字节就收手**（它是判通不通，不是下载），读数里带上**实收字节数**；
超时那一档还分「连上了但 0 字节」（现场那一档）与「压根没连上」——两者处置不同
（前者在宿主机 / 网络侧，后者是 DNS / 路由）。`probeGrade()` 的两条口径因此仍然成立
（`^HTTP\s+(\d{3})` 与 `^超时` 都还认得出），只是它排的序这回量的是**字节流没流过**。

⚠️ 它**仍然不是**「拉完整个包」那一次测量（那是 120 MiB，本步不做）。所以上面那句
「`ok` 只是首选、不是唯一」**一个字没改** —— 这次改的是那三态的**证据强度**。
真要说「这一趟装得成」，只有把包拉完才算；而这一步的职责是**几秒内给出排序**。

###### 候选表里那两条 `…/dbazure/download/playwright` 对本档这一件是结构性错的

它们是拿 `PLAYWRIGHT_CDN_MIRRORS`（**三档**内置镜像）那张表抄进来的，可那张表服务的是
老的 `builds/chromium/<revision>/…` 形状；本档要下的 `chromium-headless-shell` 走
`cftUrl()`，它对这一件返回的 `mirrors` **只有一条**：`https://cdn.playwright.dev`
（见 `playwright-core/lib/coreBundle.js`）。给前两条接上 `builds/cft/…` 得到的地址
**永远**供不上这一件 —— 实测跟到最后一跳是 400：

```
https://cdn.playwright.dev/dbazure/download/playwright/builds/cft/…/…zip
  → 307 → https://playwright.download.prss.microsoft.com/dbazure/download/playwright/… → 400
https://playwright.download.prss.microsoft.com/dbazure/download/playwright/builds/cft/…/…zip
  → 400
```

留在表里的后果不止「读数里两条噪音」：`pickPlaywrightRoots()` 会把它们**当候选参与
挑根**，于是「换一个能通的根」可能换到一个保证 400 的地址（现场 `cnb-oqf-1k51ifhis`
那两条逐字就是 400）。判据在 `tests/ci-toolchain/（按 describe 组拆分的多份）`：候选表里不许再有
那两条，正的那一条必须在，且每一条都要能拼出 `builds/cft/…` 的地址。

###### 失败话术把两件**已经做过**的事当成建议给了出来

同一跑里还有第三处：`.cnb.yml` **已经**配了 `PLAYWRIGHT_DOWNLOAD_HOST`、**已经**把
套接字超时放宽到 120000，而失败的那一趟用的**就是**那个根、超时**就是** 120000ms ——
话术却照旧说「30s 是默认套接字超时」并建议「放宽到 `120000`」。**照它做一遍，形状逐字
不变地再红一次**（§13.5.3.5.1 那条「读数必须指向下一动作」的反面）。

现在 `playwrightInstallHints(out, facts)` 收 `playwrightInstallHintFacts(env)`
（**生效**的套接字超时 + 配着的根），按**已做的动作**分岔：做过的不再当建议给，
只把没做过的给出去；生效的那个数**优先取输出里那句 `timed out after <N>ms`**
（它比 env 更贴现场 —— env 可能没传进子进程、也可能用的是 Playwright 自己的缺省）。

###### 第七跑：根因不在「挑哪个根」，在 Playwright 那条路**没有续传**

上一小节把「先量一次再挑根」接上了，可第七跑里那条路**根本没有更好的根可挑** ——
三个候选根全部量得到（现场 `cnb-vnu-1k51kes4k`）：

```
装之前的探测  cdn.npmmirror.com → HTTP 206（实收 1901 字节）      （ok）
              cdn.playwright.dev → HTTP 206（实收 589 字节）       （ok）
              registry.npmmirror.com → HTTP 206（实收 15435 字节）（ok）
playwright install  同一个根 → timed out after 120000ms，Download failure
                    （三个根 × 每个 5 次，逐字同一句）
```

真因在上游 `browserFetcher.ts`：每个 URL 重试 `retryCount = 5` 次，而**每次失败都
`unlink(zipPath)` + `removeFolders(browserDirectory)`，从第 0 字节重来**。所以一条
「能握手、能吐前几 KB、然后在大 body 上停住」的链路（这台节点七跑以来的形态）
永远到不了 114 MiB 的尽头 —— 换多少个根、放宽多久，都不改变这件事。

**修法是多给一条路，不是换一个根**：自己分片取字节（`ci-toolchain-browser-fetch.mjs`
的 `fetchUrlResumable()`，编排在 `ci-toolchain-browser-seed.mjs`）：

| 这一层做的事                 | 为什么它是这个形态                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| 整包切固定大小的片           | 把「不确定长短的一次大传输」换成「一串**有界**的传输」—— 单片的代价上限就是超时值  |
| 片长**自适应**退档           | 链路能稳吐多少字节是量不出来的；从大往小退（下限 16 KiB），而不是赌一个片长        |
| 片先落 `<dest>.part`         | 整片走完才接到 `dest` 上 —— 失败那一片的半成品不会留在文件里（否则重试会与它重叠） |
| 已落盘的不重下               | 这正是与 Playwright 那条路的**唯一**、也是关键差别                                 |
| 写好 `INSTALLATION_COMPLETE` | 上游那份标记：它在了，`playwright install` 就是 no-op（不是本仓发明的第二套状态）  |

两条边界要说清：

- **它是尝试，不是判据**。成功就等于那一件到手；失败一个字都不改，原样交给
  `playwright install` 的老路。放行始终是 `browserExecutableExists()`（按落点看
  东西在不在），这里**不新增第二个判据**；
- **不许因为它失败就把这一步判红**。老路仍有机会成功（比如落点其实已经有了、
  或 Playwright 那个根恰好通）。

⚠️ **落点目录名用的是 `revision`，不是 `browserVersion`**（`chromium_headless_shell-1243`
里的 `1243`，而 CDN 路径里用的是 `153.0.8010.12`）。拿错一个号**不会报错**：包解到一个
没人会看的目录，Playwright 随即 `Removing unused browser` 把整包重下一遍 —— 自取白做，
而日志两个方向都像成功。两个号都由 `readPlaywrightBrowserTarget()` 一处读出来。

⚠️ **解压不再押 Windows 自带的 `tar`**。`ci-toolchain-python.mjs` 的 `unzipArchive()`
押的是「Windows 10 起自带的 `tar` 是 bsdtar、bsdtar 认 zip」—— 那两件事都真，但
**只在那一个平台上**：GNU tar 对同一个包直接报
`This does not look like a tar archive`，而这一步是全平台的。所以自己读 zip 的
central directory（只认 `0` 原样 / `8` deflate 两档、无 zip64 —— 上游那个包实测就是
这两档），并按 `external_attr` 复原权限位（headless shell 缺了它会在 POSIX 上以
EACCES 收场，而报错指不到这一步）。

判据在 `tests/ci-toolchain/（按 describe 组拆分的多份）`（7 条）。分片那一条起一个**只吐固定
字节数就挂起**的假链路 —— 它的形状就是现场那条：

- **服务必须起在子进程里**：分片取字节走的是 `spawnSync` 起的另一个进程，而
  `spawnSync` 会**阻塞父进程的事件循环**，在同一个进程里起服务必然连不上
  （第一版就是这么写错的，形态是一句看着像「链路不通」的超时）；
- 断言的是「**逐字节**等于声明长度」两向都判：少了说明收尾没接上，多了说明失败那一片
  的半成品被留在了文件里；
- 另判「片长真的退档了」「已落盘的前缀没有被重下」（后者靠注入面记偏移）。

同批按 §12.6 R5 的 900 行硬闸拆出编排层 `ci-toolchain-browser-seed.mjs`
（`ci-toolchain-browser.mjs` 接进去当场超闸）。

###### 同一批的第四处：**前置判定问错了对象** —— 它答「某个根通不通」，要答的是「这一趟装得成吗」

`PLAYWRIGHT_DOWNLOAD_HOST` 设在 `浏览器安装` 那一步的 `env` 上、`环境前提` 这个 stage
看不到它 —— 但**它读得到那份配置**，所以现在量的是**配置里那一个根**
（`stageBlockIn()` / `stageEnvValue()`，`stageBlock()` 的文本副本，处置与
`ps7OnlySyntaxIn` 逐字相同）。它取不回字节就**当场红**（5 秒，不是 30 分钟），
并把下一动作点成「换 `.cnb.yml` 里那一行」。没配根时照旧铺开候选那一族
（那时「这台机器出得去这类域吗」才是要答的问题）。

判据在 `tests/ci-env-probe.test.ts`（量的就是配置里那个根、它不通则当场红、
没配根时照旧铺开、两份 `stageBlock` 的对账）。

###### 取证坐实了「这台节点取不回那 120 MiB」，于是这一格临时停用

⑨ 之后有一跑专门做取证：把 `浏览器安装` 那一步的根与超时**临时**改回内置族
（`cdn.playwright.dev` / 30s），看它到底是不是「只有那一个第三方镜像不通」。读数
（`cnb-ve6-1k51jaudm`）逐字是：

```
内置族（cdn.playwright.dev）+ 30s  → 5 次 `timed out after 30000ms`、0 字节
配着的 npmmirror 根 + 120s        → `timed out after 120000ms`、0 字节（`cnb-oqf-1k51ifhis`）
失败分支的逐候选探测             → 三条都只取回**小段**字节（582 / 1889 / 442），
                                   即「连得上、也收得到开头」，而**大 body 停住**
```

三个读数合起来把出路的数量钉死了：**换根也没用**（两个族都一样）。这条链路是
「握手能成、小响应能过、大 body 停住」的形态（代理 / 深度包检测 / MTU 黑洞那一类），
而那 120 MiB 无论等多久都走不完 —— 于是这一格在这一档取法下**红是必然的**。

**这与前面的读数不矛盾，是同一件事的两面**：`环境前提` 那一步量的是「连得上、
收得到第一批字节」—— 它为此**通过**是对的（它答的就是那个问题），而它区分不出
「第一批字节」与「120 MiB」。两个阶段的绿与红各自成立，合起来才是真相。

**处置：`浏览器安装` 与 `E2E 关键流程` 登记进 `COMFYAPP_CI_DISABLED_GATES`**
（`.gates` 里那两段以**注释形态**留着，恢复动作 = 取消注释 → 名字挪回 `GATES` →
从停用清单删掉）。理由与 `单元测试` 那次同族，而这里是它的**极端形态**：

- 这一格要绿**需要**「这台节点能取回那 120 MiB」，而**按当时那一条取法**（一次请求、
  一个响应）它取不回来 —— 见下面那条订正：「一次取不完」不等于「永远不会绿」；
- 留着它 = 让**每一个** PR 都卡在一个仓库改不动的地方 —— 那是把「环境动作的代价」
  冒充成「代码判据」，也正是 ISSUE #1959 那一句「别等到执行几十分钟后才发现」的
  反面：发现之后**不能只把它留在那里**；
- 停用**不等于放行**：那一格的判据一个字没改、`.cnb.yml` 里那两行也照旧配着，
  恢复后它仍然是「装完真起一次浏览器」才放行。

⚠️ **这是「不替人做那个决定」这条边界唯一留下的尾巴**：仓库能做的是
「不因为一个改不动的环境格挡住所有 PR」，不能做的是替人判断「值不值得恢复」。
恢复动作一直是「取消那两段注释 → 名字挪回 `GATES` → 从停用清单删掉」——
它们原文都在 `.cnb.yml` 里，grep 得回来；判据
（`tests/no-platform-ci-config.test.ts` 的「停用登记」两条）会要求这两项
留在 `DISABLED_GATES` 里且注释原文仍在（停用 ≠ 删除）。
**这条尾巴在 2026-10-16 收掉了** —— 走得不是「节点网络修好」那条路，见下面那节。

###### 「一次取不完」不等于「永远不会绿」：订正 ⑩ 的推论，与按恢复动作把这两格加回来

⑩ 把停用理由写成「**这台节点取不回那 120 MiB**，而这一格要绿只有这一个条件」。前半句是读数，
后半句**只对了一半** —— 条件确实在链路上（这条链路一次取不完一个大响应），但**「怎么取」是仓库
能改的那一半**，不在宿主机侧。同一天落地的分片自取（`ci-toolchain-browser-fetch.mjs` +
`ci-toolchain-browser-seed.mjs`，上面「第七跑」那一小节）把「一次请求、一个响应」换成「一串
**有界**的分片请求」、断了从已落盘的字节接着来 —— 「一次取不完」因此不再等于「这一格永远不会绿」。

**停用当时仍然保留**（处置权在人：分段那条通道在**这台节点**上还没有一次完整读数，不拿本机结论
替它作保）。要订正的只是**恢复时读到的那句理由**：它现在说的是「这条路走不通」，不是「无路可走」。

2026-10-16 按恢复动作把这两格加回来，这里记的是**人做了什么决定**与**机器跟着变了什么**：
`.cnb.yml` 那两段注释取消 → `浏览器安装` 与 `E2E 关键流程` 挪回 `COMFYAPP_CI_GATES`（排在
`生产构建` 之后、`浏览器安装` 在前）→ 从 `COMFYAPP_CI_DISABLED_GATES` 删掉（那份清单现在只剩
`单元测试`）。判据**一个字都不用改**：顺序与 `timeout` 两条要求是**跟着 `GATES` 走**的
（§13.5.3.9 第三件），名字一挪回来自动生效。**恢复的依据不是「节点网络修好了」，是「取法换掉了」**
—— 这台节点的网络一个字没变，所以这一格**仍然可能红**；区别在于红的读数现在分得开两条通道
（自取分片那条 / `playwright install` 那条），而不是一句 `timed out`。

⚠️ **当时欠一笔账**：「取法换掉了 ⇒ 这一格能绿」只有**本机**读数（119809080 字节、18.5s），
分段那条通道在**这台节点**上还没有跑过一次完整读数。所以恢复后的第一次真跑到要把读数补回来 ——
`.cnb.yml` 那两段注释里（构建号 + 走了哪条通道 + 结果）与本节的表各一份。那笔账**当天就还了**，
见下一节：读数一半成立、一半是**另一件**（ffmpeg）。`E2E 关键流程` 同批欠它在自托管路径上的
**第一笔**历史读数（它此前从来没有跑到过）。

###### 恢复后的**第一跑**：自取走完了 119 MiB，红的是**另一件**（`cnb-7oo-1k51r518b`）

这一跑就是上面那笔账的读数，逐字如下（`浏览器安装`，2m12s，`orange-connector` 16 核）：

```
== playwright ==
下载根由 PLAYWRIGHT_DOWNLOAD_HOST 指定：https://cdn.npmmirror.com/binaries/playwright
自取：从 https://cdn.npmmirror.com/binaries/playwright 分片取这一件（可续传，断了接着来）
自取成功：…\ms-playwright\chromium_headless_shell-1243\…\chrome-headless-shell.exe
---- 下载根（装之前现场量的）----          （三个根全部 206、都取回了小段字节）
Downloading FFmpeg (playwright ffmpeg v1011) from …/builds/ffmpeg/1011/ffmpeg-win64.zip   × 5 次
Error: Request to …/ffmpeg-win64.zip timed out after 120000ms
Error: Download failure, code=1
Failed to install browsers
浏览器装不上（`playwright install` 退非零）…
Finished, code: 1, duration: 2m 12s
```

**两句话各成立一半**：

- **「怎么取」确实换掉了那件事**：119 MiB 的自取**在这台节点上真走完了**，
  `INSTALLATION_COMPLETE` 也写了。这条链路一次取不完一个大响应，但**一串有界的
  分片请求**走得完 —— 恢复的依据在这一跑上被证实（`.cnb.yml` 的两段注释与
  本节的表都要按这条读数改）；
- **而 `playwright install` 不只是「装那一件浏览器」**：它还会顺手拉 **ffmpeg**
  （chromium 的依赖，~2.5 MB），而那件在同一条链路上照旧 5 次 `timed out after
  120000ms`、0 字节 ⇒ 整格红在一件**已经装好的浏览器**旁边，日志读起来却像
  「浏览器没装成」。

**订正的是上一节那句「写好标记 ⇒ `playwright install` 变成 no-op」** —— 那句话
**不成立**，它是按「install 只装浏览器」推的，而实测里它还要 ffmpeg。处置是让
这一步在自取成功之后**再按落点复验一次**（同一个 `browserExecutableExists()`），
通过就直接放行、不再交给老路：

| 这一层做什么                 | 为什么是这个形态                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------- |
| 自取成功后**复验同一个判据** | 放行判据只有一条（按落点看东西在不在），这里不新增第二个 —— 复验不是为了放宽，是为了确认 |
| 复验通过 ⇒ **跳过老路**      | 老路在那条链路上唯一还会做的事就是把 ffmpeg 拉成红的（而那件本档不用）                   |
| 复验**没**通过 ⇒ 老路照走    | 与自取失败那一支逐字相同：「自取是一次尝试，不是判据」                                   |

本仓 `playwright.config.ts` 没有开 `video`（只有 `trace: "on-first-retry"`，它不需要
ffmpeg），而 E2E 真启动的是 headless shell —— 所以 ffmpeg 不是这一档的缺件。
回归判据在 `tests/ci-toolchain/（按 describe 组拆分的多份）`：「自取成功 + 落点复验通过 ⇒
不再交给老路」（那一跑里 `exec` 一次都不许被调到）。

⚠️ 那一行实现只有一行、没有第二段注释，理由是**硬约束**：`ci-toolchain-browser.mjs`
在改动后正好 **900 行**（`check-infra-file-size.cjs` 的闸是「> 900 阻断」）。
也就是说这份文件**已经到顶**了 —— 下一次要往里加东西时，先按 §12.6 R5 拆，
别去动那两条判据。

###### 第二跑（`cnb-cdt-1k51s6mf1`）：`浏览器安装` 绿了，E2E 红在一个**`@`** 上

- **`浏览器安装` 绿，1.1s** —— 落点上已经有那一件（上一跑自取装好的那份跨跑还在，
  `ms-playwright` 在 workspace 之外），于是走了函数开头那条「已装，跳过下载」的
  快路。这同时说明前一跑的自取**不是侥幸**：它是真的把东西落到了那个点上。
- **`E2E 关键流程` 8.5s 红**，但不是判据红，是**命令形态**红：

  ```
  [e2e-run] 浏览器预检 / Python 预检 / schema 预检 …
  error: option '-g, --grep <grep>' argument missing
  ```

  根因：`script: node scripts/e2e/e2e-run.mjs --grep @critical` 里那个 `@critical`
  **在 stage shell 那一层就没了**。`.cnb.yml` 头注第 3 条写着「脚本语言是
  PowerShell」—— 在 PowerShell 里 `@critical` 是**给 `$critical` 的 splatting**，
  变量不存在就展开成空，于是 Playwright 只收到一个没有值的 `--grep`。
  修法是一行的：写成 `--grep=@critical`（`@` 不再是某个 token 的第一个字符，
  bash / cmd / PowerShell 下都原样传过去），并在
  `tests/e2e-python-preflight.test.ts` 里钉住「不许写回空格那版」。

- ⚠️ 这一类**只在平台上红**：本地是直接调 node，`--grep @critical` 传得进去。
  它与上面「自取成功但红在 ffmpeg」同源 —— **停用期间看不见的那一类**。

###### 第三件：平台日志的乱码（同一个 PowerShell 的另一面）

那一跑里有这样一条读数（原文见 `e2e/support/preflight-ports.mjs` 文件头）：

```
[e2e-run] 起 Playwright 前：应用端口 空 / 替身端口 有人
```

而它在**平台日志里呈现为 GBK 误读形态、完全不可读**。（ISSUE #2257 之前，本节曾
手抄过那份乱码字面并称「逐字长这样」—— 那份手抄其实是**二次转码**的产物：GBK 误读的
文本再被当 UTF-8 存进仓里，解不出来的字节成了 `�`，比平台原始输出**多**了替换符，
并不逐字。所以仓里不再存乱码字面；「在平台上是乱码」这件事由这句说明承担。）

这是标准的「**UTF-8 被当 GBK 读了一遍**」。链条在 stage shell 这一层：Node 往管道里
写 UTF-8 字节 → PowerShell 拿 `[Console]::OutputEncoding`（中文 Windows 上 = CP936）
去解 → 再按同一个编码吐回给平台。平台自己那条 `任务执行失败，返回码：1` 是好的，
说明**病不在平台解码侧**。

处置：**每个 stage 的脚本都以
`$enc=[Text.Encoding]::UTF8; [Console]::OutputEncoding=$enc;` 开头**（单行脚本用 `;`
接，块脚本写成第一行），`.cnb.yml` 头注第 6 条记着这条形态。
两处判据跟着放宽的是「入口在第几个词」而不是判据本身：
`tests/ci-env-probe.test.ts`（环境前提的入口）与 `tests/no-platform-ci-config.test.ts`
（浏览器安装的入口）现在从**整段命令里**找 `scripts/…`，并各自正向判一句
「编码设置还在不在」。
⚠️ 这句不是装饰：**红的时候最该读的那些行正好是中文。**

**顺手被咬的一口（值得记）**：第一版写成 `[Console]::OutputEncoding=…;`，也就是让
`script:` 的值以 `[` 开头 —— 在 YAML 里那是**流式序列**的开头，整份文件当场解析不过
（当年是 prettier 报 `SyntaxError: Unexpected scalar at node end`），而平台侧只会表现成
「流水线起不来」，看不出是哪一行。所以写成 `$enc=…` 开头的两句。语法判据是**免费**的：
`pnpm check:ci-yaml`（`scripts/gates/check-ci-yaml-parse.mjs`，用 `yaml` 包解析 `.cnb.yml` 与
`.github/workflows/`，2026-11-02 起；prettier 已随 #2541 退役，当年那句
`pnpm exec prettier --check .cnb.yml` 今天跑不了 —— 别再照它敲）。改完配置文件跑一下，
就知道语法有没有炸、锚点引用断没断。

###### 三行探针把这件事**定到了层**：抓取端按**宿主 ANSI 代码页**解码（`cnb-rrl-1k51u7hov`）

上面那一版的处置（把控制台输出编码钉成 65001）**没有修好乱码** —— 第三跑里
`[e2e-run]` 那几行照旧是「UTF-8 被当 GBK 读」的样子。而这件事**不能靠猜**：两种病因
（stage shell 解子进程输出 / 抓取端解码）会产出**逐字相同**的结果。所以在
`工具链自证`（第一步，几秒）里固定吐三行中文，分别由三层产出，读数如下
（那三行是在**控制台已被钉成 65001 之后**打的）：

```
编码探针·PS 原生：中文一二三  → 缂栫爜鎺㈤拡路PS 鍘熺敓锛氫腑鏂囦竴浜屼笁
编码探针·CMD：中文一二三      → 缂栫爜鎺㈤拡路CMD锛氫腑鏂囦竴浜屼笁
编码探针·NODE：中文一二三     → 缂栫爜鎺㈤拡路NODE锛氫腑鏂囦竴浜屼笁
```

**三行同一种乱法**说明的事很硬：抓取端**不是**按「当前控制台代码页」解码的 ——
它按**宿主 ANSI 代码页**（这台机器上是 CP936；`scripts/ci/ci-console-encoding.mjs`
自己那行读数 `宿主输出代码页：936（非 UTF-8 …）` 就是答案），而**改控制台对象上的
设置动不了它**。这同时否掉了本仓此前写在 `ci-console-encoding.mjs` 头注里的那半句
「PowerShell 自己打的字是好的」（那是在**没钉** UTF-8 时的形态：PS 按 936 写、
抓取端按 936 解 ⇒ 可读；钉成 65001 之后它反而成了乱码）。

于是出路只剩两条：

| 出路                                | 代价                                                                                                                                                     | 适用               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| ~~机器侧把 ANSI 代码页改成 UTF-8~~  | 改一处（系统区域设置里的「使用 Unicode UTF-8 提供全球语言支持」/ `activeCodePage=UTF-8` 清单）—— **2026-10-16 已做过并重启过，乱码一个字没变**，见下两节 | **已被实测否掉**   |
| **仓库侧让每个字节都以 CP936 出口** | 每个 stage 都要转码（Node 无 GBK 编码器，得靠 PowerShell 的 `GetEncoding(936)` 包一层）                                                                  | **剩下的唯一一条** |

⚠️ 这张表 2026-10-16 前后订正过**两次**，两次都是被读数逼的：第一次把「以 65001 启动
runner」从首选里摘掉（它改的是控制台代码页，实测无关），第二次把**整套机器侧方案划掉**
（实测做过、也重启过，读数说没关系）。**留下的只有仓库侧那一条。** 谁要再动那台机器的
设置之前先看这一页：两条路都已经有人走过，读数是现成的。

⚠️ **那条仓库侧动作（钉 65001）为什么照旧留着**：它让 PS 把 Node 的 UTF-8 **解对**，
而那正是「以 CP936 出口」这一步的前提（不先解对，转码拿到的已经是乱码串）。探针**留在
`工具链自证` 里当常读读数**（它不是一次性调试）：换了代码页 / 换了 runner / 加了新出口，
一眼就知道。**四行**探针里第 4 行是 2026-10-16 晚加的（直接以 CP936 字节写 stdout）。

###### 第二次探针：控制台代码页**真的**换成了 65001，而乱码一个字没变（`cnb-qub-1k524q0o1`）

上一节留了一句需要被验的话：「或让 runner 以 65001 启动」到底算不算数？2026-10-16 晚这条
路**真的被走过一遍**，而读数（同一个 `工具链自证`）把它否掉了：

```
编码探针·PS 原生：中文一二三  → 缂栫爜鎺㈤拡路PS 鍘熺敓锛氫腑鏂囦竴浜屼笁   ← 与上次**逐字相同**
编码探针·CMD：中文一二三      → 缂栫爜鎺㈤拡路CMD锛氫腑鏂囦竴浜屼笁       ← 同上
编码探针·NODE：中文一二三     → 缂栫爜鎺㈤拡路NODE锛氫腑鏂囦竴浜屼笁      ← 同上
[console-encoding] 控制台输出编码已钉成 65001（UTF-8）
[console-encoding] 宿主输出代码页：65001（UTF-8，与 Node 的输出对齐）  ← 上一次这里是 936
[console-encoding] chcp 读数：Active code page: 65001                ← 上一次是 936
```

两件事并排摆着，读法没有第二种：

- **读数自己变了**：`readConsoleEncoding()` 读的那个值是**新起的一个 PowerShell 子进程**
  报出来的（`[Console]::OutputEncoding.CodePage` + `chcp`），所以它是从宿主**继承**来的、
  不是 `--apply` 在同一个进程里设的 ⇒ 这台机器的**控制台代码页**确实是 65001 了；
- **三行探针一个字没变**（与 `cnb-rrl-1k51u7hov` 那次逐字相同）⇒ 抓取端解码用的**不是**
  控制台代码页。于是「以 65001 启动 runner / `chcp`」这条被当场否掉。

###### 第三次：连**宿主 ANSI 代码页**也换掉了，读数仍然一个字没变

同一天晚些时候确认的另一件事：那台机器的**宿主 ANSI 代码页也已经是 UTF-8 了** —— 系统区域
设置里勾了「使用 Unicode UTF-8 提供全球语言支持」**并且重启过**（读数行里那个值同步从 936
变成 65001，所以不是「勾了没重启」那种半成品）。而四行探针**依旧逐字未变**。

于是嫌疑人换了一轮：**不是**控制台代码页，**也不是**宿主 ANSI 代码页。定案靠的是同一份日志
里早就摆着、此前没人当回事的那组对照：

| 同一份日志里的两类行                       | 形态                      |
| ------------------------------------------ | ------------------------- |
| **runner 自己打的行**（`script` 原文回显） | **完好中文**              |
| **子进程输出的每一行**                     | 「UTF-8 字节按 CP936 解」 |

⇒ 解码发生在**子进程输出那一跳**，用的是**不与宿主设置联动的 CP936**（写死的那种），
而 runner 自己那一路的中文是好的。这同时解释了为什么「机器侧改一处全好」**不成立**：
两条路都已经有人走过，读数说没关系。

⚠️ 这条对处置的意义：**仓库侧只剩一条路** —— 让每个字节以 CP936 出口（逐 stage 转码）。
在动那 ~30 处之前，`工具链自证` 里加了**第 4 行探针**（绕过控制台对象、**直接以 CP936 字节
写 stdout**）：它可读就等于把「解码端是 CP936」钉死，那条出路才作数。

⚠️ 而本仓那套「每个 stage 钉 65001」**在这个结论下依然要留**：钉它 = 让 PS 把 Node 的
UTF-8 **解对**，那正是「以 CP936 出口」这一步的前提 —— 不先解对，转码那一步拿到的**已经
是乱码串**了。`合并形态复核` 那一步（唯一没钉的）同批补上，见 §13.5.3.9 第三件；补它的
理由也随这次订正变了：**不是**「等 ACP 换掉」，而是「不能靠继承活着」。

###### 「以 CP936 出口」已经有执行者了（ISSUE #1977）

上面那条「逐 stage 转码」此前只是一个**结论**，没有任何执行者 —— 每个 stage 照旧只钉
65001，子进程的 UTF-8 字节照旧被平台按 CP936 解（现场就是 `Python 探针读数` 那一行
`ok  python --version  鈫? Python 3.12.10`）。现在它落成了
**`scripts/ci/ci-cp936-exit.mjs`**，`.cnb.yml` 里每个 stage 的命令都包在它外面：

    node scripts/ci/ci-cp936-exit.mjs -- <真命令> [参数...]

三件事值得记，都不是风格：

1. **顺序是两段，不是一段。** 直接 `chcp 936` 会**先毁掉解码** —— PowerShell 拿 936
   去解 Node 的 UTF-8 字节，拿到的已经是乱码串，再按 936 写出去只是把乱码换个编码存下来。
   正确的链是「先按 **UTF-8 读对**（上一节那套钉 65001 负责这一半），再按 **CP936 写回**」。
   这正是「钉 65001 必要不充分」这句话的**操作含义**。
2. **转码必须借 PowerShell。** 实测 `new TextEncoder("gbk")` 不抛错但**静默落到 UTF-8**
   （`NONSTANDARD_allowLegacyEncoding` 也不认）⇒ Node 侧编码不出 GBK 字节；而
   `TextDecoder("gbk")` 是好的（带全 ICU）。所以这条路只能是
   `[Text.Encoding]::GetEncoding(936)`，而**判据**由 Node 的解码器反向复算
   （`tests/ci-cp936-exit.test.ts` 那条「按 CP936 解回来就是原文、不转码时正好是截图上
   那种 `鈫`」）—— 「借 PS 编码、用 Node 复核」是这条链能同时成立与被判的唯一形态。
3. **退出码必须转出去。** 外壳吞退出码是本仓踩过的坑（`ci-toolchain-selfcheck.mjs` 的
   `main()` 返回值被丢，那两步**存在的全部意义就是缺件时红**，而它们从来红不了）。
   用例按「子进程退 3 ⇒ 外壳退 3」「命令起不来 ⇒ 非零」两档钉住。

   还有一条同源的：**可执行形态走仓里那一份判据**。本外壳是「包着别的命令起进程」的
   那一层，而 Windows 上 `pnpm` 是 `.cmd` / `.ps1` 垫片（Node 直接 `spawn("pnpm")` 给
   `EINVAL`）—— §2.1.1 已经为此收了口（`commandInvocation`，`.mjs` import 它时说明符
   要带 `.ts`），所以这里**必须**过它，自己写「Windows 用 pnpm.cmd」就是第四次踩同一个坑。

边界照旧如实记：**非 Windows 直通**（CP936 是中文 Windows 的事）；**转码这一步没做成时
原文照打并说明「日志可能仍是乱码」**，退出码不受影响 —— 转码是外壳，不是判据。
两处会因此看不见被包命令的判据（`.cnb.yml` 两处「这一步点名的入口在不在盘上」）同批
接上 `unwrapCp936()`：不剥外壳，它们抓到的就是**外壳自己**（它当然在盘上），判据从
「接线对不对」退化成「外壳在不在」。

###### CP936 不是 Unicode 全集 —— 最后一个问号在**编码侧**（`✓` 那一格）

「以 CP936 出口」这一步成立之后，日志里的中文可读了。但**还有一个问号**留在那里，
而且它比乱码更难发现 —— **它长得跟一个普通问号一模一样**。

**成因**：CP936 只有两万多个字形（GBK 的两万多码位 + ASCII）。**落在字表之外的字符**，
.NET 的编码器默认 fallback 会把它写成**一个问号**（单字节 `0x3F`）。而那个问号与
「原文里本来就有的问号」**逐字同形** —— 于是「这里本来是个符号」这件事，在日志上**读不出来**。

被吃掉的往往不是装饰，是**判决**：

| 原文                              | CP936 里   | 日志里原来显示成 |
| --------------------------------- | ---------- | ---------------- |
| `✓`（vitest 的**绿色通过标记**）  | **没有**   | `?`              |
| `×`（vitest 的红色失败标记）      | 有（A1C1） | `×`              |
| `⇒`（本仓文案里最常见的那个箭头） | **没有**   | `?`              |
| `→`（同一个意思的另一个箭头）     | 有（A1FA） | `→`              |

⇒ 同一句话里两个箭头**一个活一个死**；而「这一条过了」在日志上打印成问号，
「这一条挂了」是清清楚楚的 `×`。

⚠️ **这一格订正了上面那段判读里的一个说法**：早先的现场（`宸ュ叿閾捐嚜璇侀€氳繃 鉁?`）把末尾那个
问号读成「`✓` 的 UTF-8 三字节被 CP936 **解**出 `鉁` 之后剩下的**孤字节**」—— 那是**解码侧**的模型，
对应的是「Node 的 UTF-8 字节被平台直接按 CP936 解」的那一段历史。**转码层成立之后**，
成因换到了**编码侧**：是我们自己按 CP936 编出去的那一步，遇到没有字形的字符，写成了一个问号。
两处**现象一样、位置相反** —— 所以这一格只能由**同一个字符**的两侧读数分开认，不能只看日志。

**处置**：换字形，而不是换编码。

- **仓库侧**：`scripts/ci/ci-cp936-glyphs.mjs` 在**转码之前**把没有字形的字符换成**读得出来的等价写法**
  （`✓` → `√`、`✗` → `×`、`⇒` → `→`；这些替代物全都在 CP936 里）；零宽类（零宽空格 /
  变体选择符 / BOM / 软连字符）**删掉**；其余写成 `\uXXXX`（纯 ASCII，**信息不丢**）。
  归一化**幂等**，且**读数自己**必须全是 CP936 编得出来的字符 —— 否则读数自己会变成问号，
  那正是这一层要治的病（`tests/ci-cp936-glyphs.test.ts` 判这一条）。
- **入口守卫**：`scripts/gates/check-cp936-glyphs.cjs` 判「会进 CI 日志的面里（`scripts/**`、`tests/**`、
  `tools/**`、`src/**` 的测试文件、`.cnb.yml`），没有字形的字符是不是都登记了替代写法」。
  没登记的那些走 `\uXXXX` 兜底 —— 信息不丢，但那是「如实记下」而不是「好好显示」，
  作者得知道自己在日志里写出来的是什么样子。

⚠️ **emoji 不逐个登记**：CP936 的四字节区**不收**这一段，于是每一个 emoji 都是「坏的」，
那张表会长成一张 emoji 名录。口径是：**表收的是「有专门写法」的字符**，emoji 走通用兜底。

**这一层的读数只在「有人需要看」的时候出声**（ISSUE #2326，业主口径「能替的别显示，
替换不了的打印出来才有意义」）：`describeGlyphReplacements()` 现在**只点名落到 `\uXXXX` 兜底**
的那些字符（上面那类 emoji 本来就走这条路，所以它们就是这一行现在唯一会念的东西），再补一句
「另有 N 处按登记表换过」把总量留住；**全批都在登记表里 ⇒ 整行不发**（两处调用点同判据：
逐块那一条与收尾「这一跑」那一条 —— 只改一处会变成「逐块安静、收尾照吵」，那种半静默比原来更吵）。
原来那一行是「有替换发生就报」，于是它每跑都在、说的全是「按设计办完了」；而**一行每次都出现、
每次都无需行动的读数，教给读者的是忽略它** —— 这一行唯一的对象是那种需要人看一眼的形态。
入口守卫那条硬闸（未登记即退 1）**一字未动**：本单改的是转码层的出声条件，不是谁的判定。

###### 这个外壳第一次上平台，自己先炸了两处（**本地全绿**，ISSUE #1977 后续）

落地后平台侧 `工具链自证` 直接红，报的是 `ci-cp936-exit.mjs` 里的一行 —— 而它在本地
**一辈子执行不到**：

    TypeError [ERR_UNKNOWN_ENCODING]: Unknown encoding: buffer
        at Buffer.from (node:buffer:339:12)
        at spawnSync (node:child_process:916:29)
        at scripts/ci/ci-cp936-exit.mjs:121

`spawnSync` 的 `encoding` 收的是**编码名字符串**（或 `null`，表示 stdout/stderr 给
`Buffer`），`"buffer"` **不是**编码名。这条错法有个连体的第二形态：被拒之后自然会改成
`Buffer` —— **同样被拒**（两者都进 `Buffer.isEncoding` 查表，查不到就在
`Buffer.from(input, encoding)` 那里抛）。**要 Buffer 输出的唯一写法是 `encoding: null`。**
之所以本地判不到，是因为这一句在 `writeCp936` 的 Windows 分支里，而它在非 Windows
**直接 return**；而且它只在子进程**有输出**时才走到 `Buffer.from`（拿 `-e "0"` 当探针
是炸不出来的 —— 这一点让「写个本地探针试试」也不成立）。

同批收掉这条链上**第二个同类隐患**：抓子进程输出那一跳写的是 `String(d)`（`d` 是
`Buffer`），而 `buf.toString()` 的默认编码取自 `process.stdout` 的 `writableEncoding` ——
**在 Windows 上那是宿主代码页（CP936）**。转码链是「先解对、再编回」两段，这里断的是
**第一段**：子进程的 UTF-8 字节在**进 PowerShell 之前**就已经被解错，后面按 936 编回去
只是把乱码换个编码存下来（即上面第 1 条那个顺序，前半段自己先塌了）。Linux 的
`process.stdout` 是 UTF-8，**这个 bug 在本机永远不会显形**。

> 两条边界因此要写清：**「本地绿」对这条链不是证据** —— 它跑在 Windows 上，
> 而本仓的 Linux 检出（含 NPC 工作区、自托管节点的开发壳）走的是另一条分支。
> 判据只能靠**形状**：`writeCp936` 因此开了第三个注入面 `spawnImpl`（前两个是
> `platform` / `run`），让「真实现起的是什么、传了什么值」在本地就能判；
> 抓输出那一跳则判「两条流各以 `utf8` 钉过一次」。

第三处**本地就能踩到、但只在某种调用形态下踩到**：`runWithCp936Exit` production 解析口
`resolve` 的默认值是 `undefined`、靠 `?? commandInvocation` 回退，而 Promise executor 的
形参**也叫 `resolve`**。一旦取默认值那一句落进 executor 里，它就是**恒真的 Promise
resolve 函数**，回退整段消失、`spawn(undefined, …)` 当场抛（离真因一整层）。现在走
模块级别名 `resolveCommandInvocation`，并校验解析口交出的形状。**这三条都已反向复算**
（把任一处改回去，对应用例当场点名）。

###### 第四处：解析口选错了一层，「回退」把裸名字交给了 `spawn`（同一次上平台）

修掉上面三条之后 `工具链自证` 转绿（**那一 stage 的中文现在是可读的** —— 这正说明
CP936 出口这一步成立），红的位置往下走到 `Install dependencies`：

    [cp936-exit] 起不了这条命令：pnpm

`.cnb.yml` 那一行是 `node scripts/ci/ci-cp936-exit.mjs -- pnpm install --frozen-lockfile`
—— 包的是**一个名字**，而外壳当时用的是 `commandInvocation()`。那一层的契约是
「**候选路径** → spawn 形态」：它解析不出来时**原样退回候选**（`{command: candidate}`），
对一条已经在盘上的路径是忠实的，对 `pnpm` 这种名字却等于把 `spawn("pnpm")` 直接扔给
Windows（`ENOENT`；Windows 上 Node 不认 PATHEXT，也不解析 corepack 那只无扩展名 shim 的
shebang）。**「回退」在这里不是保守，是把判据的对象换成了注定失败的那一个。**

正确的那一层是**同文件的兄弟 `resolveCommandInvocation()`**：它收的是**名字**、交的是
`{command, args, resolved}`，并用 `resolved: false` 把「PATH 上查无此命令」变成一个
**可读出口**（说清找过了、它不在盘上，退出 127），而不是丢一句信息量很低的 ENOENT。
收它与收 `commandInvocation()` 的差别有实测对照（造一份 corepack 三形态并存的假 PATH、
按 `EACCES` 判无扩展名 shim）：前者回 `"pnpm"`（裸名字，必 ENOENT），后者回一个真路径。

**这就是「本地绿对这条链不是证据」的第二个样本**：Linux 上两条解析口给出的结论一样，
差别只在 Windows 的候选表上显形 —— 而判据现在钉在**形状**上（注入面必须交出
`{command, args, resolved}`），另加一条专判 `resolved: false` 的可读出口（**一条进程都不许起**）。

###### 第五处：同一处理，但**对象有两类** —— 路径不该拿去问 PATH（同一次上平台）

`Install dependencies` 转绿之后，红又走到 `类型检查`：

    [cp936-exit] PATH 上找不到这条命令：node_modules/.bin/tsc

`resolveCommandInvocation()` 是**纯 PATH 查找**。而当时那份清单里**两类对象都真实
存在**：`node_modules/.bin/tsc` / `scripts/check-*.cjs` 是**路径**（相对检出根），
`pnpm` / `node` 是**名字**。对一条相对路径，PATH 查找当然回答 `resolved: false` ——
那不是「找不到」，是**这条不该问 PATH**。把两者混作一谈，第四处刚补上的那条
「查无此命令即拒」就把**该保守的方向用反了**（判据从「不许把裸名字丢给 spawn」退化成
「不许用路径」）。

修法**是两半，缺一不可**：外壳自己判「路径 or 名字」（含 `/` 或 `\` 即路径，
**不判它存不存在**），然后按对象分派 ——

- **名字** → PATH 查找 + 形态（`resolveCommandInvocation()`）；
- **路径** → **不查 PATH**（`isPathLike()`），但仍要**过分态判据**
  （`commandInvocation()`）：先 `path.resolve` 绝对化，再由它把同目录的 `.ps1`
  回退（`siblingFallback`）找出来。

⚠️ **第二半不是可有可无的锦上添花**：只做第一半（「路径原样交给 `spawn`」）只解决了
**误报**，命令在 Windows 上**照样起不来** —— pnpm 给 `node_modules/.bin/<工具>` 摆的三个
垫片（`.cmd` / `.ps1` / 无扩展名 shim），Node 一个都起不了（`.cmd` 只有 cmd.exe 解释、
shim 是 shebang），而当时 `.cnb.yml` 里那条 `node_modules/.bin/tsc` 与三条 `vitest`
要用的正是这三个垫片。**「不问 PATH」回答的是「该问谁」，「过形态判据」回答的是「怎么起」
—— 这是两个问题。**

> **#2572 把这一处从「起得来」升级成「起得省」**：那两格后来改走
> `node scripts/ci/ci-run-tool.mjs <名字>` —— 它按**垫片名字**问出包真身的 JS 入口，再
> `spawn(process.execPath, [入口, …])`。外壳对垫片路径的处理**一字未改**（清单里再没有
> 那种写法，判据仍在 `tests/ci-cp936-exit.test.ts`），少掉的只是「非要经一层 PowerShell
> 宿主才能起一个仓里的编译器」这一跳。为什么必须按名字问、不能按依赖名问（本仓 `tsc`
> 与 `tsc6` 是两份不同的编译器），读数与口径在 `scripts/lib/package-bin-entry.mjs` 的
> `resolveBinEntryByName` 上方。

> 这一处与第四处合起来是同一句话的两面：**「回退」和「拒绝」都要先认清对象是谁。**
> 收名字的那一层不能拿「原样退回候选」当保守（那会把裸名字交给 spawn），
> 而「查无此命令」这条戒律也不能套到路径上（那会把合法的 stage 命令拦下）；
> 而认清了对象之后**还得回答「怎么起」**，否则只是不误报、命令照样起不来。

> **这一串里最值钱的一条边界（它在下一处之前）：注入面能盖住「实现写错了」，盖不住
> 「接错线了」。** 这一串里前几处都是实现写错，而判「解析口改对了」的用例**全都注入 `resolve`**
> —— 注入面是个「输入什么就交回什么」的假实现，于是三类错法在它下面**全部看不出来**：
> 接错线了（默认值写错 / 压根没接上）、只覆盖了一半形状（第五处的路径那一半，而上一处
> 的用例全拿裸名字当输入）。所以新增的判据里有两条**不注入 `resolve`**：「默认解析口
> 真的接在编排上」（反向复算：换回裸名字透传当场报
> `expected [ 'pnpm' ] to deeply equal [ '/tmp/…/pnpm' ]`）与「路径真的过形态判据」
> （反向复算：退回「原样透传」当场点名两条）。用例 25 → 27 条。

###### 第七处：起不来那条出口**没有真因**（ISSUE #1977 第四轮）

第四轮外壳把一条命令起成了**拼错的两段**（`node_modules/.bin/npx tsc --noEmit` 被当成
一个文件名），平台侧只拿到一句：

    [cp936-exit] 起不了这条命令：node_modules/.bin/npx tsc --noEmit

**「盘上没有那个文件」这件事从这个出口上读不出来** —— 而它本来就不该读不出来。第五处
刻意选的方向是「路径不进 PATH 查找，让盘自己回答」，于是 `resolved: true` 只表示
「调用方写的是**路径**」、**不表示它在盘上**；「盘说没有」这一格的结论**全在
`child.on("error")` 的 `err` 上**，而那条出口把 `err` 整个丢掉了。

现在 `formatSpawnFailure()` 把三样东西一起打出来，各自回答一个不同的问题：

| 打出来的                                       | 回答的问题                                                                                                                                                                         |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `err.code`（`ENOENT` / `EACCES` / `EINVAL` …） | **判据**：`ENOENT` 是「盘上没有这件东西」（名字 / 入参对不上），`EACCES` / `EINVAL` 是「有，但起不来」（Windows 上那是批处理 / shim 形态，处置见 §2.1.1）—— 两类要做的动作完全不同 |
| 解析口交回的**绝对路径**                       | 一行 `module.exports` 的 shim 与真可执行文件，看路径一眼就知道（只在解析真的发生过时才多打一行，路径原样交出去时那句只是噪音）                                                     |
| **当前目录 + 调用方的原文**                    | 相对路径是相对**谁**的 —— stage 的工作目录由平台给，本壳看不到，不写出来只能猜                                                                                                     |

判据两条、**三处都反向复算过**（退回旧出口 / 把两类失败码的措辞压成一句 / 去掉当前目录，
各自当场红）：一条判**措辞**（两类结论必须分开、cwd 要在），一条判这出口**真的走得到**
（起一条不存在的相对路径，断言回 `ENOENT` 与那段原文 —— 这一格在 Linux 上判得动，
错误码与 Windows 上的现场同形）。

###### 第八处：判据自己的**读法**有个洞 —— 块注释里的反面举例被当成「真写了这句」

`tests/dev-launcher-toolchain-gate.test.ts` 那条「由 Node 起 pnpm 一律经形态判据」的
扫描器只剥 `//` 行注释、**不剥块注释**：

```js
const code = raw
  .split("\n")
  .map((line) => line.replace(/^\s*\/\/.*$/, "").replace(/([^:])\/\/.*$/, "$1"))
  .join("\n");
```

而 `scripts/ci/ci-cp936-exit.mjs` 的头注（`/** … */`）里正好拿 `spawn("pnpm")` 当**反面
举例**。块注释的每一行都以 `*` 起头，上面那种剥法一条都匹配不上 —— 于是判据把注释里的
引文读成「这个文件真写了这句」，点名 `scripts/ci/ci-cp936-exit.mjs: 直接起 pnpm`。

它此前一直没露出来，原因有两个、彼此独立：平台侧停在 `类型检查` 前面几步；而
`scripts/base-check/hook-steps.mjs` 里同形态的引文被「该文件**别处**用了 `runPnpmSync`」
这一巧合遮住（判据是「有没有裸起 pnpm」**且**「有没有走共享判据」，后者为真就整体放行）。

修法是把剥注释补齐 —— 先剥 `/* … */` 再剥行注释，与仓里已有同类实现
（`scripts/gates/lib-node-only-scan.mjs` / `check-dead-exports.cjs` 的 `stripComments`）同口径。
**不动 `ci-cp936-exit.mjs`**：它确实复用了同一处形态判据，该改的是判据自己的读法，
不是把正确代码改成判据认得的形状（这一条与「判据的对象被中间层顶掉」是同一族 —
两处都问「判据看的到底是不是它以为的那个东西」）。

反向复算：在真代码里写一句 `spawnSync("pnpm", …)`，这条判据照旧当场点名 ——
剥掉的只是注释，不是判据本身。

###### 第九处：转码「成功」的时候，输出被吞掉了（ISSUE #1977 第五轮）

第五轮 `类型检查` 已经在 21s 内转绿（**第四处那两半都成立**），红往下走到了
`生成态文档与源同步` —— 而它的日志里**一个字都没有**：

    Runner[orange-connector] 2026-10-16 22:37:36 $ … node scripts/docs/render-doc-placeholders.cjs --check
    Finished, code: 1, duration: 4.5s

**「输出被吞」与「这条命令本来就不打字」在日志上完全同形** —— 读的人连它红在哪一步都
分不出来，只能本地重跑一遍（而本地那一档是绿的）。

根因在 `writeCp936` 的默认实现：

    spawnSync(cmd, args, { input, encoding: null })

那个 `null` **是对的**（要 Buffer 输出的唯一写法，见「这个外壳第一次上平台」那一节），
可它同时意味着 `spawnSync` 的 `stdio` 仍是默认的 `pipe`：PowerShell 编好的那批
**936 字节确实是对的**，却落进 `r.stdout` 这个 Buffer，然后**整份丢掉**。退出码照转、
字节一个不漏地丢 —— 「转码是外壳」这句话在这里被执行成了**吞掉被包命令的输出**，
而它本来要保证的恰好是「原文能到日志里」。

正确取值是 `stdio: ["pipe", "inherit", "inherit"]` —— **只把 stdout / stderr
接出去，stdin 必须留在管道上**。这一格第一次修成了 `stdio: "inherit"`（一个字符串），
结果是**平台日志仍然一个字都没有**（`E2E 关键流程`：退出 1、日志零行）：
`stdio: "inherit"` 是一句「三路都别再管」的话，配 `input` 用时会把那份 UTF-8 原文
**静默丢掉**（stdin 变成真终端），PowerShell 的 `[Console]::In.ReadToEnd()` 于是读到
空串、一个字节都不发。**「标准输出落日志」与「整个 stdio 都别管」是两句话，
而后者在形状上与前者长得几乎一样。** 编排那一侧同批显式传同一个值（默认值同改，
两处都钉住 —— 只改一边就是「默认对了而编排没带上」）。

⚠️ 这一格**Linux 上永远判不到**（`writeCp936` 非 Windows 直接 return，而 Windows 分支
本地跑不了真 PowerShell），所以判据钉在**形状**上、三条互补：默认实现交出去的是
`["pipe", "inherit", "inherit"]`（`spawnImpl` 注入面）、编排真的把它带上了（注入
`write` 那一层收 `opts.stdio`）、以及**这个形状真能用**（拿 `process.execPath` 假冒
PowerShell 跑一遍那三路：`input` 送得到 stdin、子进程输出真的落到本进程 ——
`spawnSync` 的 stdio 语义与平台无关，所以这一条在 Linux 上判得动）。
另外，把「修完之后仍然全空」这个形态在本地复现了一遍：`spawnSync(..., { input,
encoding: null })`（旧实现）下 56 字节确实编好了，却完整落在 `r.stdout` 里、
**一个字节都不打印**。

> 这一处与第四轮那次「两条命令被当成一条」是**同一类病的两面**：那一处的出口**说得太少**
> （读不出真因），这一处的出口**一个字都不说**（输出整份被吞）。两次的现场都不是
> 「判据错了」，而是**判据的结论到不了读日志的人手里**。

###### 第十处：一句 `⚠` 被读成「拒绝」—— 换入口那一改反而把 E2E 全档弄红（ISSUE #1977 第六轮）

上面那些都修完之后，日志**终于有内容了** —— 于是 E2E 那一格把它的第一行输出说出来：

    [WebServer] ? "next start" does not work with "output: standalone" configuration.
                 Use "node .next/standalone/server.js" instead.

这句被读成「Next 16 对这对组合是**明确拒绝**的」，于是给 `scripts/start.mjs` 加了
「盘上有 `.next/standalone/server.js` 就走它」的分支。**那是一句 `⚠` 警告，不是拒绝**
—— 实测 `next start` 照常起（`✓ Ready in 119ms`）、静态资源 200、`/api/health` 报
`db: "up"`；同一次红里真正让 Playwright 当场抛的是**另一条**（替身端口被上一跑漏下的
进程占着，见第十一处）。

而换到 standalone 入口之后，**E2E 几乎全档红、每条都在 5s 超时** —— 因为
**仓库检出里的 standalone 载荷是不完整的**（它只由 `build-desktop.mjs` 组装成可分发的形态）：

| 缺口                                   | 现场                                                                                                       |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `.next/standalone/.next/static` 不存在 | `/_next/static/chunks/*` 全 404、MIME `text/plain` ⇒ 浏览器拒绝执行 ⇒ **前端不 hydrate**，交互断言全线超时 |
| `server.js` 启动即 `chdir(__dirname)`  | `DATABASE_URL` 的 `./db.sqlite` 落到 `.next/standalone/db.sqlite`（**空库**，实测 0 张表）⇒ `db: "empty"`  |

两条并排就是「页面 HTML 是好的（SSR 出来了）、JS 一条没跑」—— 报「element(s) not found」
的那些断言，真因在这里。

**这一处要守的因此是「别把检出当桌包」**：仓库检出里 `next start` 是唯一正确取值；
standalone 入口属于**桌包链**（`standalone-runtime.mjs`）—— 那边有完整载荷，静态资源
与数据锚点也由它自己给。`scripts/start.mjs` 已退回 `next start` 并就地写明这段来历，
`tests/standalone-runtime-completeness.test.ts` 那一组**反向**钉住：不许出现
`useStandalone` / `[standaloneServer]` / `buildStandaloneRuntimeEnv(` 这三样。
实测 `CI=1 node scripts/e2e/e2e-run.mjs --grep=@critical` ⇒ **73 passed（36.7s）**。

> 这一处与前面九处同源、方向相反：前面几处是「结论到不了人手里」，这一处是**结论到了、
> 被误读了** —— 一句 `⚠` 与一句 `Error:` 在日志里只差一个符号，按错的那一个改下去，
> 代价是整档 e2e 从「能跑」变成「全红」。处置也因此不是「换入口之后把产物补齐」
> （那等于把桌包链的组装搬进检出，是另一件工程），而是**不许换**。

###### 第十一处：同一份日志的**另一条**线索 —— 上一跑漏下的替身占着端口（ISSUE #1977）

**这一处与乱码、也与上一处无关**，是同一次红（`cnb-ooc-1k52laqqh`）里**并排**摆着的
另一行。CP936 修好之前这一步是「退出 1、日志零行」（输出被吞），修好之后日志第一次
露出来，而**它自己那一栏**红在 Playwright 的一句话上：

    [e2e-run] 起 Playwright 前：应用端口 空 / 替身端口 有人
    Error: http://127.0.0.1:18188/system_stats is already used, make sure that
           nothing is running on the port/url or set reuseExistingServer:true

⚠️ **它与上一处是两件事，别把后者当成前者的症状**：那一份 pre-flight（`e2e-run.mjs`
在 spawn Playwright **之前**跑的 `runPreflight`）读的是**本轮之前**的真实世界状态，
它说的是「**起 Playwright 之前**替身端口就有人」—— 与 `pnpm start` 起不起得来无关
（应用端口那一栏同时报的是「空」）。替换掉 `start.mjs` 的入口不会让那个占位者消失。

两件事并排摆着，读法没有第二种：

- pre-flight（`e2e/support/preflight-ports.mjs`）已经说了「**起 Playwright 之前**替身
  端口就有人」—— **不是本轮自己起的**；
- 而 CI 档 `reuseExistingServer` 是 `false` ⇒ Playwright 在探测到「这个 URL 已有人应答」
  时**直接抛**，连会说清「谁在那儿」的 `globalSetup`（`describeSlotConflict` 的两条出口）
  都到不了。

占位者是**同一台自托管节点上上一跑漏下的替身**：它在 Playwright 的 webServer 里挂在
`shell: true` 那一层下面（是孙子进程），流水线被取消 / 被杀时收不到 teardown 信号，而
节点是复用的。那一跑的 15 分钟前是同一条命令、同一节点（`cnb-02o-1k52kenip`，23s 即红，
日志零行），中间还夹着两条 `cancel` 的构建。

**处置：认出「是我们自己的上次留下的」才收，收完把 pre-flight 结论重算一遍。**

- 新增 `e2e/support/reclaim-ports.mjs`；`scripts/e2e/e2e-run.mjs` 在 `spawn` Playwright
  **之前**调它（`if (env.CI && preflight.fakeOccupied)`）。位置只有一个正确取值：
  Playwright 抛在探测那一步，收它只能在 `spawn` 之前。
- 判据是**两条证据、缺一不可**：命令行点名本仓的 `e2e/support/fake-comfyui-server.mjs`
  （回答「它**是什么**」）**且** 它此刻答出来的 `/system_stats` 是替身形状
  （`isFakeComfyuiPayload`，回答「它此刻**真是**那个东西」）。
  - 只判命令行 ⇒ 会把**别的检出**正在跑的替身当成残留杀掉（§1.4 多检出并行保护要求
    「拿不准就不动别人的进程」）；
  - 只判形状 ⇒ 收不了一个**半死**的替身（它答不出形状，而端口照样占着）；
  - **两条都不满足时一个进程都不动**，退回原来那条话术（让人看一眼，不替人杀进程）。
- 回收走 AGENTS 硬规则 3 的**唯一出口**（`launcher-core/port-reap.mjs` 的
  `reapProcessTree` → `killProcessTree`）。**必须杀整棵树**：单杀 leader 会把
  `shell: true` 下面那层 node 留下，端口照样占着 —— 那正是历史反复出现的形态。
- 端口空着时**零代价**（一条子进程都不起、一次 fetch 都不发）；`/system_stats` 也只对
  「命令行走形的那几个 PID」才探，不相关的占位者不被访问。
- **只在 CI 档生效**：本地 `reuseExistingServer` 为真，Playwright 会**复用**那个替身
  （`globalSetup` 会如实说「已在运行（复用）；它的 history 带着上一轮的产物」）——
  那是本地刻意留的方便，不该被这一步悄悄改成「杀掉重启」。

判据在 `tests/e2e-reclaim-own-fake-port.test.ts`（14 条）：两条证据各自的**反面**
（命令行像但 payload 不像、payload 像但命令行不像）都不收、端口空着不收、认不出时
如实报出是哪几个 PID、`/system_stats` 只对走形的那几个才探、回收交出去的契约
（`pid` + `force` + `detached`），以及**接线在位**三条 —— 在 `spawn` 之前、有 CI 档守卫、
收完重算 pre-flight。最后那条按**相对位置**判（从回收那一句截一段、在那一段里找重算），
「两句都在文件里」这种判法在删掉重算那一行时照样绿 —— 已反向复算过。

> 这一处值得记的是**「拿不准」的默认方向**：这一步的代价是**杀进程**，而两条证据里
> 任何一条拿不到（进程半死、payload 不是 JSON、命令行走形而应答超时）都落到「否」。
> 与 §13.6.2 那条「拿不到结论 ≠ 结论是坏的」**不矛盾**：那里默认放行是因为代价是
> 「少报一条红」，这里默认不碰是因为代价是「杀错别人的进程」—— 两条都按「拿不准时，
> 哪个方向不可挽回」来定。

###### 第十二处：日志**攒到 `close` 才发** —— 长跑 stage 被 kill 时整轮日志一起消失（ISSUE #1977 第七轮）

第十处（一句 `⚠` 被当成拒绝，换入口反而把全档弄红）那一改与第十一处（漏下的替身）
处置完之后，`E2E 关键流程` 那一格**第一次真跑到了最后**，而它红了 —— 红的方式是这七轮里
最没有信息量的一种：

    ❌ E2E 关键流程: 2160122ms (error)
       错误信息: timeout of 2160000ms exceeded
       ─── 日志 ───
       $enc=[Text.Encoding]::UTF8; [Console]::OutputEncoding=$enc; node scripts/ci/ci-cp936-exit.mjs -- node scripts/e2e/e2e-run.mjs --grep=@critical
       Finished, code: ECONNABORTED, duration: 36m 0s

**36 分钟、零行输出**（`cnb-ib5-1k52mvr8k`）。`e2e-run` 那几条前置读数
（应用端口 / 替身端口 / Python 预检 / webServer 档 / 浏览器预检）**一条都没有** —— 而它们
在上一跑（`cnb-ooc-1k52laqqh`，18 秒就退出）里是好好的。

❌ **这不是「CP936 又坏了」，也不是「命令没有输出」** —— 判据在这一格上完全使不上力，
因为**输出确实产生了、也确实被转码了，只是发出去的时机太晚**。

根因在 `runWithCp936Exit` 的**时序**上，与前两处都无关：

| 写法                                      | 秒级 stage | 分钟级 stage 被 kill                          |
| ----------------------------------------- | ---------- | --------------------------------------------- |
| `chunks.push(…)` → `close` 时发一次（旧） | 看不出差别 | **外壳被掐掉 ⇒ 一句都不会执行，整轮日志消失** |
| 每来一块就切整行发出去（现在）            | 一样       | 前面每一行**都已经发出去了**                  |

旧写法的发送点只有 `close` 那一处，而**外壳自己被平台按 stage 墙钟掐掉**时本文件没有任何
一句会执行 —— 攒了 36 分钟的那份 `chunks` 随进程一起消失。所以「输出被吞」
在这条链上有**两个形态、坏在不同的时刻**：第五节那处是「转码成功但字节落进 Buffer
丢掉」（**发不出去**），这一处是「攒到最后才发、而最后那个时刻没等到」（**发得太晚**）。
**长跑这一格上，后者把前者的可见性又收回去一次。**

处置：**边到边发**。

- `splitStreamChunk(carry, chunk)`（纯函数，可测）把每一块切出**整行**立刻转码 / 落盘，
  行尾那份可能被截断的残余留到下一块。**按 `\n` 切而不是按块切**：一块可能正好截在
  多字节字符中间，而 GBK 是变长的，编出去就是乱码字节。
- `close` 时**补发**最后那半行 —— 它是那一行的终点。子进程被信号终止时 `close`
  **照样来**（带着 `code=null` + `signal`，见下面第十七处），所以那一行半截也不会丢；
  真正什么都收不到的只有「外壳自己被掐掉」那一档，而那时前面每一行都已经发出去了 ——
  这正是流式要买的东西。
- 粒度是**块 / 整行**，不是逐行起一次 PowerShell：分钟级 stage 上逐行转码会把耗时拖成
  另一个量级，而这一步要买的只是「别攒到最后」。`flush()` 因此是「一批整行一次
  `write()`」，`stdio` 仍是 `inherit`（第五处那条口径不变）。
- 转码失败那条提示**只说一次**（`warnedTranscodeFailure`）：它原来是跑完收尾一句，
  按行发时每行重复一遍会把真输出埋掉；而**每一行的原文照打**不能省 —— 那是转码没做成
  时唯一还能读的东西。

判据在 `tests/ci-cp936-exit.test.ts` 新增的一组（6 条，32 → 38）：

- `splitStreamChunk` 的四种切法（整行 / 半行 / 与残余拼接 / 一块里一行都没有）；
- **第一块到就发出去** —— 这条刻意**不触发 `close`**：它判的是「`close` 那句还没执行到
  的时候，输出是不是已经在外面了」；
- 半行不算一行、拼齐了才发；
- `close` 补发行尾残余；
- Windows 每块各转一次且 `stdio` 仍是 `inherit`；
- 转码失败提示只说一次，而每一行的原文照打。

**反向复算做过**：把 `data` 回调退回「只累加、不 `flush`」（= 旧的时机），其中 3 条当场红。

真实现也真跑过一次（Linux，`process.execPath` 起一条子进程，打一行、睡 3 秒、再打一行）：
第一行 **+27ms** 到、第二行 **+3030ms** 到 —— 旧写法两行都会在 +3030ms 一起出现。

> 这一串的形状：**每一处修完都只是把红往下推一格**。它们不是业务缺陷，是**取证工具自己的
> 缺陷** —— 而恰好出现在最需要取证的那一格上（36 分钟的 stage 红了、却一个字都读不到）。

###### 第十三处：探针**把真命令跑了一遍** —— 外壳在起那条命令之前先起了它一次（ISSUE #1977 第八轮）

第七跑（`cnb-6r3-1k52q61ul`，构建的 sha 就是当时的 tip）的 `E2E 关键流程` 与上一跑
**同一个形态**：36 分钟、零行输出。⇒ 第十二处那一条（边到边发）修的不是这一格的红，
真因在**解析口**上，不在时序上。

外壳起那条命令之前会先问一句「这个候选在这台机器上起得来吗」，而那次确认
（`usableCommand` 的「真起一次」）喂的参数**正是那条命令自己的真实参数**：

    resolveShellInvocation("node", ["scripts/e2e/e2e-run.mjs", "--grep=@critical"])
      → resolveCommandInvocation("node", <同一份真实参数>)
      → usableCommand(<node 的绝对路径>, <同一份真实参数>)   ← 探针在这里**起了它**

于是 `.cnb.yml` 里每一格 `node scripts/…` 都被**执行了两遍**。E2E 那一格最贵：

- 探针真起了一次 `node scripts/e2e/e2e-run.mjs --grep=@critical` —— 它把 Playwright 的
  webServer（`pnpm start` = standalone server + 假 ComfyUI）**拉起来**；
- `spawnSync` 的超时**只收直接子进程**，那些服务器是孙子进程、留在端口上继续跑
  （本机真跑一次量过：`spawnSync(…, {timeout: 3000})` 退 `ETIMEDOUT`，孙子 `listening`
  的痕迹还在）；
- `ETIMEDOUT` 被 `usableCommand` 读成「没量到」⇒ 判**可用**（§13.6.2 那条口径的本意）
  ⇒ 真那一跑照常起来，**两套 E2E 抢同一个端口**。

这也是第十一处（上一跑漏下的替身占着端口）**反复出现**的供给侧：制造孤儿进程的不是
上一跑，是**本跑的探针**。代价不止 E2E —— `pnpm install --frozen-lockfile` 那一格被
探针砍在半路是**残缺的 `node_modules`**。

修法在**地基**上（`src/lib/process/executable-resolve.ts` 的 `resolveCommandInvocation`）：
**探针参数与调用参数解耦**。第二入参在语义上只剩一件事 —— 拼进最终命令行、一个字节都
不改写；探针恒用一条**廉价、无副作用**的参数（默认 `["--version"]`；`usableCommand`
只读 `error.code`，非零退出也算「起得来」，所以 `--version` 退非零的形态不会被误判）。
需要**带宿主参数才能应答**的候选（`py` 启动器那种）走 `probeArgs` 显式给 —— 那是
`python-resolve.ts` 那条链的事，它直接调 `whichCommand()`，不经过本函数。

同一处还有一条**同源但次要**的加固：第五章那一步的 `spawnSync`（起 PowerShell 按 936
重发）**补上墙钟预算**（`TRANSCODE_TIMEOUT_MS`）。它是同步的、跑在子进程 `data` 回调里
—— 无 `timeout` 就是「挂住就一直挂」：子进程那一侧的管道随即填满、它卡在 `write()`
上，`close` 永不到来。**与第十二处同形，但坏在更早的一跳**；撞上预算只会退化成既有的
「原文照打 + 说明」出口（转码是外壳、不是判据）。

判据：

- `src/lib/process/executable-resolve.test.ts` 新增一条**不注入探针**的用例（注入面
  自己会把这条缺陷抹平）：真起一次，拿一个「跑起来会留下痕迹」的脚本当那条命令 ——
  解析照旧成立、`args` 一个字节不改写，而**痕迹文件不存在**。反向复算：把探针参数换回
  `args`（旧写法）当场红；
- `tests/ci-cp936-exit.test.ts` 新增一条判「转码那一步带墙钟预算」—— 形状判据，
  理由与该文件既有的 `spawnImpl` 那一组同源（落字节那一跳在 Linux 上判不到）。

###### 第十四处：替身那一格修好之后，红落到**同一个成因的另一个对象**上（ISSUE #1977）

`reclaimOwnFakePort`（第十一处）把「上一跑漏下的替身」收掉之后，`E2E 关键流程` 又红在
**同一句话**上，只是这次占的是**应用端口**（`cnb-p0k-1k52srtjv`）：

    [e2e-run] 起 Playwright 前：应用端口 有人 / 替身端口 有人
    [e2e-run] 替身端口 18188 上坐着本检出上一跑漏下的替身（PID …），已回收整棵树
    …
    Error: http://localhost:3989 is already used, make sure that nothing is
           running on the port/url or set reuseExistingServer:true

成因与替身那一格**逐字相同**：两个 webServer（应用 + 替身）都是 Playwright 在
`shell: true` 下面起的，父进程被 stage 墙钟 kill 时（第十二处那次 36 分钟超时）
teardown 那条路没走 —— 于是**第一个和第二个** webServer 都会漏下。第十一处只收第二个。

处置与第十一处同构，**换两条证据**：

| 证据                     | 替身那一格                                             | 应用这一格                                                                                                                            |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| ① 「是我们这一类进程」   | 命令行点名本仓的 `e2e/support/fake-comfyui-server.mjs` | `isAppDevServerCmdline`（含检出根 + 本仓 `dev.mjs` / `start.mjs` / `next dev\|start`）**或** `pidBelongsToRoot`（工作目录在检出根下） |
| ② 「此刻它真是那个东西」 | `/system_stats` 是替身形状                             | `/api/health` 是本应用形状（`status` / `db` / `t`）                                                                                   |

⚠️ **① 必须是「两条并列」而不是只有命令行** —— 这是实测逼出来的：监听端口的那个进程
是 Next 起的 **`next-server`**，而它**改写自己的进程标题**，命令行与 `/proc/<pid>/cmdline`
两头都只剩 `next-server (v16.3.8)`。工作目录是它身上唯一还留着的线索（两个平台都拿得到：
`procs.mjs` 的 `processCwd`，正是 `reconcilePort` 用的那一条）。两条判据都不是新写的，
是编排器回收残留实例用的同一对。

② 是**端口级**的事实（不是逐 PID）：判据问的是「那个口上坐着的是不是一个在应答的
本应用」，而端口上可能同时有好几层进程；所以探一次，且只在 ① 命中过时才探。

实测（本地真起服务 + 真收）：端口上留着一个本检出的 `next-server` ⇒
`应用端口 3311 上坐着本检出上一跑漏下的应用服务（PID …），已回收整棵树`，
端口当场空出来，随后 `E2E 关键流程` 的 `@critical` **73 passed（36.3s）**。

判据在 `tests/e2e-reclaim-own-fake-port.test.ts` 的应用那一组（新增 13 条）：两条证据
各自的反面（命令行像但答不出形状、形状像但归属不对）都不收、**标题被改写的
`next-server`** 靠工作目录认得出、别的检出的应用服务（命令行命中脚本名但检出根不是我们的）
不收、端口空着零代价、① 未命中时**一次 HTTP 都不发**、② 是端口级的一次、以及接线三条
（在 `spawn` 之前 / 有 CI 档守卫 / 收完重算，按相对位置判）。

###### 第十五处：`spawnSync` 的 `inherit` **不落日志** —— 输出攒在调用方的 Buffer 里（PR #1998）

第十四处修完之后，`E2E 关键流程` 走到了**生产者自己那一层**：跑满 30 分钟被 stage 墙钟
kill（`cnb-m0t-1k54oljem`），而日志**零行** —— 连 `e2e-run` 那几条「起 Playwright 前：
应用端口 空 / 替身端口 空」都没有。那一段与第十二处逐字同形（`Finished, code: ECONNABORTED,
duration: 36m 0s`），只差构建号与那十几毫秒。

第十二处修的是**外壳**（`ci-cp936-exit.mjs` 攒到 `close` 才发），这一处的缓存落在
**调用方**那一层：`e2e-run.mjs` 用 `spawnSync(process.execPath, [entry, …],
{ stdio: "inherit" })` 起 Playwright，而 `spawnSync` 的「同步」意味着它**必须**自己收着
子进程的输出才能把结论交回去 —— `inherit` 只继承 fd，`res.stdout` 照旧攒着一整份，而
本文件从不读那个字段。被 kill 时那份缓冲随进程一起消失。

⇒ 与第十二处**同形、不同层**。处置只有一条：

| 写法                                       | 秒级 stage | 分钟级 stage 被 kill          |
| ------------------------------------------ | ---------- | ----------------------------- |
| `spawnSync(…, { stdio: "inherit" })`（旧） | 看不出差别 | 缓冲随进程消失 ⇒ **日志零行** |
| `spawn` + `{ stdio: "inherit" }`（现在）   | 一样       | 每一行**都已经发出去了**      |

起法现在由 `scripts/e2e/e2e-run-playwright.mjs` 的 `resolvePlaywrightInvocation()` 一处给出
（**不缓存**：这是它与旧写法唯一的实质差别），`runChild()` 负责真起一次并把退出码 /
被信号打死 / `ENOENT` 三条收场分开交出。

**同批的第二半**：开跑前那几条读数（端口 / Python / schema / 浏览器）此前是「算一条、
打一条」夹在几条短路 `return 2` 之间，于是它们**一旦排在短路之后就不再说**。现在由
`runPreflightReadings()` 编排成一步（`makePreflightCollectors()` 把三份判决翻成
「一句读数 / 一句阻断话术」，判据一个字没搬）：**拦之前先把已算出来的说出口**。

**为什么这一格要拆文件**：`scripts/e2e/e2e-run.mjs` 加上这两半之后越过了
`check-infra-file-size.cjs` 的 900 行硬闸（存量已清零、无基线可登记），出口只有拆。
拆的边界是「怎么起 Playwright」这一族（入口解析 + 起法 + 等结论 + 读上游源码），
`e2e-run.mjs` 留住「这一跑算不算跑绿了、要不要记账」。

判据（`tests/e2e-run.test.ts` 新增 10 条，其中 5 条判起法、5 条判编排）：

- 起法那一组的**第一格在 Linux 上是看不见的**（缓冲不影响退出码，本地终端里输出照旧），
  所以它判形状：`options.stdio === "inherit"`、`env` 是拷一份（`E2E_PREFLIGHT` /
  `E2E_PYTHON_PREFLIGHT` 两条结论不能丢）、`args` 不改写；
- 真跑一次 `node -e "process.exit(3)"` 拿回 `status: 3`（`runChild` 不是空壳），
  再拿一个不存在的路径拿回 `status: null`（起不来不抛，转非零退出码）；
- 「跑法脚本里不再有 `spawnSync(` 调用行」按**调用形态**判（注释里写着它的来历不算）；
- 编排那一组：三步各说一句、第一条 `abort` 就停且它之前那几步**已经说过**、`null` 步跳过、
  Python 缺件时结论仍写进 `env`、schema 的阻断话术逐条列出丢数据语句并给 `pnpm db:push`。

**同批收掉的另一个供给侧**（`playwright.config.ts` 的 `resolveE2eWorkers()`）：它此前在
`CI` / `PNPM_START` 那一档回 `undefined`（= Playwright 默认），而默认是 `cpus - 1` ——
16 核节点上 15 个 worker + 两条 webServer + `fullyParallel`，这正是那 36 分钟的另一半。
现在**两档都收敛**（上界仍是 2，来自 #1834 的实测档），且按现场核数
（`CNB_CPUS` → `os.availableParallelism()`）取 `max(1, min(2, cpus - 1))`：小机器上
不开 2，大机器上不铺开。`timeout: 60_000` 一个字节没动 —— **降的是负载，不是预算**。

###### 第十六处：**换下载源治的是「从哪儿取」，治不了「怎么取」**（ISSUE #2006）

这一处没有平台读数，起点是一句用户观察：「`pnpm exec playwright install --with-deps
chromium-headless-shell` 很慢，需要换下载源，`ENV PLAYWRIGHT_DOWNLOAD_HOST`」。它把注意力
指向了下载源 —— 而这一格此前已经把源换过一次（`.cnb.yml` 那条 `PLAYWRIGHT_DOWNLOAD_HOST`
就是 npmmirror），所以先把「慢」拆成两件事，再谈换源。

**两件事的分工**（这条分工就是本节的结论）：

| 那一层                                                      | 谁在管                                                                  | 换源能不能治 |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- | ------------ |
| **从哪儿取**（域名 / 镜像站 / 境内还是境外）                | `.cnb.yml` 的 `PLAYWRIGHT_DOWNLOAD_HOST` + `PLAYWRIGHT_HOST_CANDIDATES` | **能**       |
| **怎么取**（一次请求拉完整个 120 MiB，失败从第 0 字节重来） | `fetchUrlResumable()` 的分片自取（§13.5.3.5 第七跑）                    | **不能**     |

所以换源是**该做的**，但它只治第一层。第二层治不了的原因写在 `browserFetcher.ts` 里：
每 URL 重试 5 次、每次失败 `unlink(zipPath)` + `removeFolders(browserDirectory)`，
链路一慢就永远走不到头 —— 换哪个源都一样，因为**每一次都是从 0 开始**。

**同批做的三件（都不改判据）**：

1. **候选表顺序掉了过来**：`PLAYWRIGHT_HOST_CANDIDATES` 从「内置族打头」改成
   「npmmirror 两段路径打头、`cdn.playwright.dev` 垫底」。行为后果只在「没配根」那一档
   —— `playwrightDownloadRoots()` 的「配了根就只用它」压过这张表（那条判据一个字没动）；
   而没配根的环境（本地开发机 / 别的节点）从此也先试离得近的源。
   分片自取那一步的缺省根是 `PLAYWRIGHT_HOST_CANDIDATES[0]`，它跟着一起变。
2. **探测改成「只有真资源那一跳能定结论」，并加一个总闸**：`httpDownloadProbe()` 的载荷
   此前在每次 `req.on("timeout")` 上都直接定结论，重定向之后那一跳卡住时会被读成
   「第一跳超时」（指错方向），或者把这一步拖成 `timeoutMs × 跳数`。现在：
   · 总闸 `timeoutMs × (maxRedirects + 1)`，中途的超时交给下一跳与总闸；
   · 起下一跳之前先 `destroy()` 上一跳 —— 一条 302 的响应**自己也可能带 body**，
   不掐掉它会与下一跳抢同一个结论（实测量到的形态是整条被判成
   「HTTP 200（已收到字节后就断了）」，而真资源一个字节都没到）；
   · **0 字节一律不许判成到得了**：`res` 的 `end` / `error` 那两支若一个字节都没收到，
   结论**不以 `HTTP <code>` 开头**（形如「响应出错了但 0 字节（200）」）。这一条是这次
   真正被「反向复算」逼出来的 —— 原先那两支印的是 `HTTP <code>`，于是 0 字节的链路
   被 `isReachableVerdict()` 判成了通，正是 HEAD 那个坑换了层皮。
   这一档的现场就是镜像根：`registry.npmmirror.com/-/binary/playwright` 实测回 **302**，
   真资源在下一跳。
3. **失败读数不出新话术**（刻意）：同族根都试过时那句仍只指向
   `PLAYWRIGHT_DOWNLOAD_HOST`。想加的「换源之后还慢要看取法」那一句最终**没加**——
   `ci-toolchain-browser.mjs` 在改动后正好 900 行（`check-infra-file-size.cjs` 的闸是
   「> 900 阻断」），加一行就超闸。也就是说那份文件**已经到顶**：下一次要往里加东西，
   先按 §12.6 R5 拆，**不要**为了塞一句注释去动判据或抬闸。
   这条分工本身写在这里与 `ci-toolchain-browser-reach.mjs` 的头注里，足够查到。

**判据**：`tests/ci-toolchain/（按 describe 组拆分的多份）` 新增「首跳重定向后面那一段卡住」一条
（夹具 `redirectStall`）—— 断言 `isReachableVerdict()` 为**假**（一个字节都没到就不许判通），
且总耗时不超过总闸。它**刻意不断言那句话术长什么样**：同一条链路在本机走的是 `res` 的
`error` 回调（而不是 `end`），话术随平台漂。

⚠️ **同批还改了那条用例旁边的一个「指向邻居」的洞**：「只装了完整 chromium ⇒ 仍然要装」
此前没注入 `seed`，于是它的缺省实现会去 CDN 真取 120 MiB（本机实测 23.5s 就把 headless
shell 装进了那个临时落点），量到的是「自取成功 ⇒ 跳过老路」，与它要判的「不许跳过」
是两件事 —— 而它照样会红。现在 `seed` 被注入成「不装」。判据里也不许出网：`pnpm test`
在离线容器里要绿。

候选表顺序**没有**加判据：顺序是「先试哪个」的偏好，不是判据（判它等于把一次运维选择
钉进代码），而「配了根就只用它」那条已有判据守着真正承重的那一半。

###### 第十七处：第十二处那句因果是**错的** —— 而错的前提把「被 kill 的一跑」修成了「通过」（ISSUE #2571）

第十二处把「36 分钟零行」归因为「**被 kill 的进程上 `close` 永远不会触发**」。这句话
在本文件头注里活了很久，还顺带解释了为什么 `settle(code ?? 0)` 看起来安全 ——
既然 `close` 不来，那一行就只在正常路径上被读到。

**当场复现否掉了它**（本机 Node 26.12.1，`process.execPath` 起一条 `setInterval` 长跑
子进程、400ms 后 `SIGTERM`）：

    close: code=null signal=SIGTERM
    旧写法 settle(code ?? 0) 会退出： 0

⇒ `close` **照来**。不来的那一档是**外壳自己被掐掉**（平台按 stage 墙钟收走的是它起的
那一跳），那一档里本文件一句都不会执行 —— 那部分结论没变，变的是**归因**。

错归因的代价不是措辞，是一格**假绿**：`code === null` 在这一族里的语义是
「这条命令不是自己退出的」（被信号终止，或连终止方式都没交代），而 `?? 0` 把它落成
「通过」。与 §13.6.4.1 那句「拿不到测量 ≠ 测量结果是红的」是同一条区分、方向相反：
**拿到的既不是红，也不许被念成绿**。文件头那句「外壳不许吞退出码」当时只防了「吞掉」，
没防「**编出一个**」—— 而编出来的这条恰好长得像成功。

**一条边界要说清，免得这一处被读成「今天有格子是假的绿」**：平台按 stage 墙钟掐掉
外壳那一跳时，读数用的是平台自己的 `timeout of 2160000ms exceeded`（第十二处那格的
`Finished, code: ECONNABORTED` 就是它），**没有**读外壳的退出码。所以这一格的现场是
「子进程被终止而外壳活到收尾」那一族（外部 kill、回收链、人工 `taskkill` 打进子进程），
以及**任何**将来程序化调用 `runWithCp936Exit()` 的读者 —— 它是一个潜伏缺陷，不是一张
已经在账上的假绿。立案时把它写成「被 kill 的一格会被平台判绿」是**说过头了**，
单子上这句话已按本节订正。

处置（三件同批）：

- 折算收成一处纯函数 `exitCodeFromTermination(code, signal)`：有码**照原样**，
  无码有号按 POSIX 折 `128 + 号`（`os.constants.signals` 查表），**号查不到与
  双 null 都落 `UNKNOWN_TERMINATION_EXIT = 128`** —— 三个分支没有一个能回到 0。
- `close` 接第二形参；`code === null` 时**念一行出声**（「子进程被 `<signal>` 终止
  （没有跑到结论）⇒ 外壳退出 `<n>`；这不是那条命令自己退的码」），因为那个码是
  外壳折算的、不是子进程给的 —— 不写明，读日志的人会拿 143 去查「哪条命令退 143」。
  这行走 `write`（CP936 那一跳），与收尾那条总数同一条通道；`emit` 是 UTF-8 直写，
  平台按 CP936 解会把它的中文念成乱码。
- **正常路径不多说话**：`code` 有值时那一行不发（与 ISSUE #2326「只在该出声时才出声」
  同一条口径），否则每个绿 stage 末尾都挂一条像红的提示。

判据 `tests/ci-cp936-exit.test.ts` 39 → 45（六条）：信号终止 ⇒ 非零**且**那行读数里
带着信号名与折算出的码；双 null ⇒ `UNKNOWN_TERMINATION_EXIT`；干净退出的 `0` 照旧是
`0` **且不发那句话**；那一行走 `write` 而不走 `emit`；折算表本体逐档（`3`/`127`/`0`
原样、`SIGKILL`→137、`SIGTERM`→143、未知号非零）；以及**真起一条长跑子进程再从外面
`SIGTERM`** 那一条 —— 这条是本档的现场而不是形状，`spawnProc` 交回的是真 `spawn`
出来的进程，收尾走生产那条 `close` 回调（「`close` 到底带什么」只有真进程能回答，
假执行者答的就是头注错过的那次）。注入面 `fakeChild` 由此补了第二个形参：只喂 `code`
的话，「被信号终止」那一档在测试层根本不存在。

反向复算做过三次：把 `settle(exitCode)` 退回 `settle(code ?? 0)` ⇒ 4 红；把那句出声
整条压掉 ⇒ 3 红；把折算表里「有码照原样」那一行废掉 ⇒ 3 红（其余 41/42 条恒绿，
说明这三格各自只有这一条判据看得见）。

> 这一处值得记的是**错前提的第二重代价**：它通常不止写错一句注释，而是**让一处可疑的
> 代码看起来被解释过了**。`?? 0` 之所以能活那么久，就是因为上面那句因果替它作了解释 ——
> 复核一个「已经有注释说明为什么安全」的位置，要复核的是那句注释的事实部分，不是它的结论。

##### 13.5.3.1 按需档的**墙钟预算**：`600_000` 是别的调用方的默认，不是这几档的量级（ISSUE #1834）

按需档（全量单测 + 覆盖率 / 产物级护栏）都经 `launcher-core/shell.mjs` 的
`runPnpmSync()` 起子进程，而它的 **`timeoutMs` 缺省是 600_000**。那个数是
「单条 `pnpm exec …` 门禁」的合理默认，**不是**这两档的：全量档在 win32 检出上
无争抢实测就是 ~10 分钟（`Test Files 3 failed | 695 passed`），只要有任何并发
（叠一次运行、机器被别人占着）就正好撞在 600s 上 —— 子进程被砍、`res.status` 为
null，而 harness 打的是「退出码 **信号** / 不记账」。

**病不在那个数，在两种收场长得一样**。`status === null`（测量没发生）与
`status === 1`（测量结果是红的）在**退出码上逐字同形**，而调用方普遍写着
`res.status ?? 1` —— 于是「这次没测成」被读成「这批用例红了」，下一个人去查用例、
查到的是空气。同 §13.6.2 那条「**拿不到测量 ≠ 测量结果是红的**」。

现在的口径：

- **预算显式给**：`full-suite-run.mjs` 的 `FULL_SUITE_TIMEOUT_MS`、
  `artifact-run.mjs` 的 `ARTIFACT_TIMEOUT_MS`，都取 30 分钟（挡的是**真挂死**，
  不是「机器慢」；实测 10 分钟量级留出并发余量）。
- **两种收场分开报**：判据只有一份实现 —— `launcher-core/shell.mjs` 的
  `classifyOutcome()`（`error` 在、或 `status === null` ⇒ `aborted`）与
  `abortedAdvice()`。被砍时**不记账**、话术明写「要修的不是用例」，并且**不**引导
  人去隔离重跑单份文件（那回答的是另一个问题）。
- **退出码仍是非零**：`aborted` 会阻断本次提交（拿不到测量不等于可以放过），
  但它与「判据红」在**话术与账面上**分得开。
- **aborted 的三态话术**（ISSUE #3332）：`abortedAdvice()` 按成因分三句 ——
  `error=ETIMEDOUT` 才是「在墙钟预算处被砍」；其余 `error` 是「压根没起来」（查落点
  与参数形态）；`error` 不在而 `signal` 在是「被信号打死」（外击：OOM / 杀树，下一动作
  是取内核证据定性再复跑整档，不是「让开」—— hosted runner 上没有「别人」）。
  `runPnpmSync` 因此把 `result.signal` 带出来：旧形状丢 signal，读数只剩一个「信号」
  字样，分不出 `SIGTERM`（预算砍）与 `SIGKILL`（外击）—— GA run 42364056027 的现场
  就是后者被念成前者（子进程 3m07s 死在覆盖率收尾段，30 分钟预算从未到）。

回归：`tests/daily-tracks.test.ts` 的「墙钟预算：**测量没发生**与「判据红」必须分得开」。

##### 13.5.3.2 本地 e2e 的两档负载：**降并发，不抬预算**（ISSUE #1834）

`pnpm test:e2e` 在本地默认跑的是 `pnpm dev`（Turbopack），而 dev server 是
**按需编译**的：某条路由要在第一个 worker 导航到它的那一刻编译出来。实测
（win32 检出、8 worker）43 failed / 35 passed，其中 **33 条正好卡在
`Test timeout of 60000ms exceeded (1.0m)`**，且散在互不相干的屏上
（`appearance-steps` / `critical-flows` / `nav-auto-collapse` …）—— **同形态跨屏**
说明红的是服务响应，不是某一条断言。

两件事不是一个旋钮：抬 `timeout` 是**拿预算换绿**（会把真挂死的检出时间一起放大，
§11.13），降并发是**改负载**。所以这一档只做后者，判据在
`playwright.config.ts` 的 `resolveE2eWorkers()` 一处（**纯函数**，两向钉住）：

| 形态                              | webServer              | 并发                   |
| --------------------------------- | ---------------------- | ---------------------- |
| 本地默认（未给 `PNPM_START`）     | `pnpm dev`（现场编译） | 收敛到 2（`workers`）  |
| `PNPM_START=1` / `CI=1`（已构建） | `pnpm start`           | 不覆盖 Playwright 默认 |

**档位 2 是 win32 真读数定的（2026-10-13）**：先取过 4，实测仍有 3 条 `page.goto`
卡 60s（`/settings` ×2、`/workspace` ×1），而单 worker 独跑同一条 spec 时冷编译只要
14.8s —— 路由不慢，红的是并发下首帧编译被同伴撕超；降到 2 后复测，超时形态
33 → 3 → 1（剩下那条在 runtime-budget 的 `/workspace`，该 spec 本机单跑也是真红，
与负载无关）。档位三处同批：`playwright.config.ts` / `scripts/e2e/e2e-run.mjs` /
`tests/e2e-runtime-budget.test.ts` 的钉值。

**本地那条默认刻意不减配**：`pnpm start` 要求先 `pnpm build`，那会把「按需跑一次
e2e」变成「先花十分钟构建」。要那一档的人用 `PNPM_START=1` 显式说 —— 而那时账面
的 `how` 会写成 `PNPM_START=1 pnpm test:e2e`（`writeFreshness` 的 `how` 那一栏就是
为「这次是怎么证的」存在的；两档的负载形态不同，账面上必须分得开）。

`e2e-run.mjs` 会在起 Playwright 前把这一档**打出来**（`resolveServerMode()`）：
否则「8.7 分钟 / 43 failed」这个读数读不出是哪种负载，下一个人只能重新量一遍。

回归：`tests/e2e-runtime-budget.test.ts` 的「e2e 的并发档」那组（含一条红线：
`timeout` 一个字节都不许动）。

#### 13.5.4 「按需召唤」的那一层（ISSUE #656）

13.5.3 那张表登记的是「**钩子不跑**」的判据。钩子不跑不等于没有执行者 ——
执行者有两类，**它们不是互为替代的关系**：

- **平台侧 `.cnb.yml`**（#1959 起）：那几档在 PR 上**无条件、全量**跑一遍。
  这是「机器保证」，代价是每次 PR 都要花掉构建机的时间；
- **按需召唤的 NPC**（本节）：在 Issue / PR 里 `@` 对应 NPC 才触发一轮。
  这是「**人**的那一层」，管的是机器判据答不了的问题（语义评审、定性）。

**为什么两样都要**：平台侧那套只对「进了 PR 的改动」有意义 —— 它还活着的**唯一**
场景是源分支上真的开了 PR；而 PR 之外（比如「这个改法对不对」这类判断、或者
没开 PR 时想先跑一遍全量）仍然只有按需召唤那条路。**平台侧回来不取消本节**，
本节也不再用「没有配置」当理由。

**机制**：平台把 Issue / PR 评论里的 `@npc/<slug>(<name>)` 解析成
`issue.comment@npc` 事件并召唤该 NPC —— 仓库里不需要为它写任何文件。
构建历史里 `issue.comment@npc` 一直是同一个机制在生效。

> **旧的「不写任何配置，因此不花核时」这条结论已作废**（#1959）：它成立的唯一前提是
> 「核时不够用」，而自托管节点不参与核时计费（13.5.3.4）。**但它的另一半仍然成立**：
> 把「PR 评审」这条**人**的动作写成流水线是错的 —— 见下面那条边界。

| 想验证什么                  | 怎么做                                                                                                                                    | 对应 13.5 清单里的哪一步                                                                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 代码评审（语义判断）        | 在 PR / Issue 里 `@` 评审 NPC                                                                                                             | 不在机器清单里，是**人**的那一层                                                                                                                                                       |
| 全量单测 + 覆盖率门槛       | `pnpm run test:coverage`（跑绿即记）—— 「改了就当天跑」那套判据**仍在，但 2026-10-19 起本地不拦**（`ciStage` 指着每日那一格，见下面那条） | 13.5.3 欠账条目 1                                                                                                                                                                      |
| 产物级护栏                  | `pnpm run build`（跑绿即记；两步都在它里面）—— 同上                                                                                       | 13.5.3 欠账条目 2                                                                                                                                                                      |
| E2E 关键流程                | `@` 跑 `pnpm exec playwright test --grep @critical`，或 `pnpm test:e2e --grep @critical`（先 `db:push`）                                  | 欠账条目 3/4                                                                                                                                                                           |
| 全量 E2E（§11.8）           | `pnpm test:e2e`（跑绿即记一笔新鲜度账，见下面那条）                                                                                       | 不进钩子，账仍在（`scripts/freshness/.e2e-freshness.json`）；2026-10-19 起「当天动过面就要今天证一次」那层**本地不拦**，执行者是每日档 `每日全量E2E`（`ciStage`，见 §11.8 / §13.5.23） |
| 页面级运行时读数（§11.8.1） | 搭上面那一档：`e2e/runtime-budget.spec.ts` 随 `pnpm test:e2e` 一起跑                                                                      | **不新增档** —— 与全量 e2e 同一笔开销（起 webServer + 浏览器），因此被同一条「每档都有主」守着；不进钩子的理由同 §11.8.1                                                               |
| 其余按需档的去向            | 逐条答「不进钩子，那谁在什么时候跑它」——答不出就不许留在这张表里                                                                          | 见下面「**「不进钩子」不等于「没人管」**」那条                                                                                                                                         |

**「不进钩子」不等于「没人管」：每一条按需档都要答出执行者**（ISSUE #1282 续）。这张表
此前有一条隐形的缝：判据「不进钩子」是**代价判据**（起 webServer / 十分钟量级 / 网络请求），
而它**不回答「那谁在什么时候跑它」**。缝里漏掉的正是代价最高的那几条 —— 它们曾经只有一句
「按需手动跑」，而那句话没有任何东西在守（同 §13.5.12 的立案现场）。现在每一条都答得出：

**这张表现在是机器判的**（ISSUE #1569 收尾）：它的机器可读形态是
`scripts/gates/.on-demand-duties.json`，由 `scripts/gates/check-on-demand-duties.cjs` 在 pre-commit
的 D 组**双向**核对 —— 上一轮补的是**散文**，而写进文档的表格不会自己响：

- **每一行点名的机器事实仍然存在**（档被删 / 改名 / 已接进 `check:all` ⇒ 过期承诺）；
- **每一个机器事实都被本索引登记**（新增一个新鲜度档却忘了登记 ⇒ **那一档谁都不判** ——
  判据的覆盖面与它自称的不符，正是 §13.5.12 的立案现场）。

事实**从既有出处现算**、不抄第二份清单：新鲜度档键取 `FRESHNESS_TRACKS`、
「不进 `all`」取 `quality-gate.mjs` 的 `run: false`、按需召唤条目取
`scripts/gates/.gate-executor-ledger.json`、**「挂在 `--base` 链上」取 `base-check.mjs` 的
`scripts/base-check/chained-steps.mjs` 的 `CHAINED_STEPS`**（第四类事实，`fact.kind = base-check-chained`，ISSUE #1605 —— 它登记
的是「**有执行者、但执行者不是钩子步骤**」那一格，与上面那条「没有执行者、只能人手召唤」
是两件事，别混）。这条纪律与 §13.5.4 那句「判决面由 `FRESHNESS_TRACKS` 现算，
不另抄一份档名清单」同源。

| 档                                                     | 不进钩子的理由（代价）                                                                                                                                                                             | 谁在什么时候跑它                                                                                                                                                                                                                                                 | 机器事实的出处                                                                                                     |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 全量 e2e（`pnpm test:e2e`）                            | 起 webServer + 浏览器，十几分钟量级                                                                                                                                                                | 钩子 D0 从 2026-10-19 起**只打读数**（`ciStage` = `每日全量E2E`，本地不再要求当天自证）；跑整档的是那一格，PR 上的 `E2E 关键流程` 仍只跑 `@critical` 子集、不构成整档凭证、不记账                                                                                | `FRESHNESS_TRACKS.e2e`                                                                                             |
| 全量单测 + 覆盖率（`pnpm run test:coverage`）          | 十分钟量级；覆盖率门槛只在全量档判（§11.7）                                                                                                                                                        | 钩子 D0 只打**读数**（`ciStage` = `每日单元测试`，2026-10-19 起本地不拦）；跑它的是每日那一格 → `full-suite-run.mjs`（PR #2018，理由见 §13.5.23）。PR 那一格 `单元测试` 仍登记在停用清单里 —— 它不再是「全量单测在平台侧没执行者」那句话的依据                   | `FRESHNESS_TRACKS.full`                                                                                            |
| 产物级护栏（`pnpm run build`）                         | 分钟量级（`next build` + 起 sidecar 冒烟）                                                                                                                                                         | 钩子 D0 只打**读数**（本地不再要求当天自证，2026-10-19）；跑它在平台侧的**每日档** `ci-daily-build.mjs`（里面还是 `artifact-run.mjs` 那一份），PR 那一格 2026-10-18 起撤掉 —— 见 §13.5.23                                                                        | `FRESHNESS_TRACKS.artifact`                                                                                        |
| 依赖漏洞扫描（`check-dependency-audit.mjs`）           | 网络请求（离线 / registry 抖动不该变成提交失败）                                                                                                                                                   | `pnpm check:all` 的默认档（`quality-gate.mjs` 的 `dependencyAudit`）                                                                                                                                                                                             | `quality-gate.mjs` 的 `dependencyAudit`                                                                            |
| `tw4-canonical-report` / `tw4-spacing-canonical`       | 起 Tailwind 引擎（~6s），判的是 CSS 等价改写而非正确性（`--check --staged` 那一档自 #5742 起已在 D0，判暂存面）                                                                                    | 按需召唤 + `--check` 棘轮                                                                                                                                                                                                                                        | `.gate-executor-ledger.json` 的 `onDemand`                                                                         |
| **每日档的出勤**（`check-daily-attendance.mjs`）       | 要上网问平台（一次 `get-build-logs` + 至多三跑逐格详情）。把网络请求放进每次提交的编辑循环是另一回事 —— 同 §13.5.13 那条「`git fetch` 是人的动作，判据自身不做网络请求」                           | 按需召唤：`pnpm check:daily-attendance`（0 出勤 / 1 缺勤 / **2 没结论或取不到读数 —— 退 2 不算绿**）。谁在什么时候该跑：任何一次拿「平台那一档在跑」当本地豁免理由的争论现场，以及换时刻 / 撤档之后第一次核对（ISSUE #2114 / §13.5.23 末节）                     | `quality-gate.mjs` 的 `GATES.dailyAttendance`（`run: false`）+ `.on-demand-duties.json` 的 `daily-attendance` 行   |
| **GitHub 镜像的出勤**（`check-mirror-attendance.mjs`） | 同样是上网问平台（一次构建列表 + 至多三跑的逐格正文）；而且它问的是**外部仓库收到没有**，一次 PR 改不动出网与令牌（ISSUE #3046）                                                                   | 按需召唤：`pnpm check:mirror-attendance`（0 出勤 / 1 缺勤 / **2 没结论 —— 退 2 不算绿**）。⚠️ 那一格是**读数档**（#3051 的 `--readout`），它的 `status` 不承载判决 ⇒ 出勤只从正文那句三态原值认；七类形状各有下一动作，不许念成同一句（详见 §13.5.4 同族那一节） | `quality-gate.mjs` 的 `GATES.mirrorAttendance`（`run: false`）+ `.on-demand-duties.json` 的 `mirror-attendance` 行 |
| 提交信息里的声明 ⇄ 事实（§11.23.5）                    | **本地钩子连形态都看不到**（丢失发生在平台侧 squash）                                                                                                                                              | `pnpm check:base:batch` 的 `CHAINED_STEPS`（合并前 / 事后盘点，人点一次）                                                                                                                                                                                        | `base-check/chained-steps.mjs` 的 `CHAINED_STEPS`                                                                  |
| **合并前的固定动作**（`pnpm check:premerge`）          | 平台侧 squash 合并**不跑本地钩子**、本地看不到那次合并；单次分钟级（钩子内三次实测 116 / 84 / 83 秒、单独跑 336 秒，见 §13.6.2.1），挂进每次提交是拿它换一个不会天天变的结论（§13.6.2 / §11.23.5） | `.githooks/pre-push` 在 HEAD 或上游引用变动时自动跑（§13.6.2.1）；人仍可手工敲一次，或在 PR 里 `@` 评审 NPC 唤起一轮                                                                                                                                             | `quality-gate.mjs` 的 `GATES.premerge`（`run: false`）+ `scripts/gates/premerge-proof.mjs`                         |

| **bundle 体积预算**（`pnpm check:bundle`） | 测量对象是 `next build` 的产物（`.next/static/chunks`），判据在一次构建之后才有结论，而构建是半分钟级（实测 26–33s）—— 把它塞进每次提交是拿半分钟换一个不会天天变的结论（成本判据同本节，另见 §13.5.3）。**注意**：ISSUE #1781 原稿把 `next build` 记成「分钟级」，实测是半分钟级；这条**不影响**「不该进每次提交」的取向 | 按需召唤（`pnpm check:bundle`）+ 棘轮（`scripts/gates/.bundle-budget-baseline.json`）；同一脚本也挂在 `pnpm build` 收尾（形态 C 兜底，见 §13.5.3 欠账条目 2） | `quality-gate.mjs` 的 `GATES.bundleBudget`（`run: false`，+ 本节下面「测量口径」那四条） |

**平台侧从 ISSUE #1979 起是第二个执行者**（判据一字未改，多的是执行者）。这一对在
2026-10-18 各变了一次形态，两件事仍然各是一半：

1. **构建那一格的入口换成跑法脚本** —— 写 `node scripts/build/artifact-run.mjs`
   （它内部就是 `pnpm run build`，外面多出来的那一跳是记账）。旧形态是裸 `pnpm run build`，
   于是这一步的绿只落在日志里、`scripts/freshness/.artifact-freshness.json` 一个字不变；
   `单元测试` 恢复时的入口同理写 `node scripts/affected-tests/full-suite-run.mjs`。
   **而这一格如今不在 PR 上**：它整体挪进每日档（`每日生产构建` → `ci-daily-build.mjs`，
   同一份 `artifact-run.mjs`），全量单测同理（`每日单元测试`）。见 §13.5.23。
2. **「新鲜度账」那一格：2026-10-18 落在 PR 侧，2026-10-23 起撤到每日档**（ISSUE #2300
   主体分权，判据本体一字未改 —— 仍是 `scripts/freshness/freshness-gate.mjs`，与钩子 D 组同一份）。
   **今日形状**：每日档有 `每日新鲜度账`（`.daily-gates`，env 多带
   `COMFY_CI_SUBJECT: "master"` ⇒ 读**主干主体**的权威账），PR 档**没有**这一格
   （名字以注释形态留在 `.gates`，登记在 `COMFYAPP_CI_DISABLED_GATES`）。
   为什么撤：`FRESHNESS_TRACKS` 三档的 `subject` 都是 `master`（`contextSubject()` 读
   `COMFY_CI_SUBJECT`，空 ⇒ `"pr"`），权威账在**主干**那边 —— PR 上下文读的是主干的账，
   判的是「这台机器 / 主干怎么被调度」，不是任何一次 PR 的缺陷（与「工作区复用读数」
   同一句原则）。**当初那条顺序约束没有消失，是整套搬到了每日那一条**：跑法脚本跑绿会
   刷新自己那笔账，同一分支的 stage 共享工作区，排在后面时它读到的是「刚被这一次运行
   证过的账」⇒「账是旧的」永远判不出来。每日档里会刷新账的三格是 `每日生产构建` /
   `每日全量E2E` / `每日单元测试` ⇒ `每日新鲜度账` 排在它们**之前**。
   判据：`tests/doc-check-hook-wiring.test.ts` 的「每日侧有『每日新鲜度账』这一步」与
   「每日那一条上凡刷新新鲜度账的档都排在『每日新鲜度账』之后（PR 那一条上一格都不许有）」
   两条，加上 `tests/no-platform-ci-config.test.ts` 的 `PR_MOVED_TO_DAILY`
   （恢复动作与 `ESLint 零警告` 那条同款，写在 `.cnb.yml` 那一格的注释里）。

两条边界说清「它不做什么」：

- **平台侧跑绿 ≠ 本地那笔账被更新**。CI 的工作区是只读检出，`writeFreshness` 写下的账
  留在这个一次性检出里、**不落回任何分支** —— 本地钩子读的仍是它自己那份账。
  这一步的价值是「**源分支上账是旧的**这件事会在合并之前被机器说出来」，不是
  「本地那笔账可以不管了」。
- **回写仓库是一条单独的决策，本档不动它**。把它落回去要动「CI 能不能回写分支」这条平台
  能力：`repo-code:rw` 在 push / 定时任务这类**可信事件**上确实有（官方「默认环境变量」文档的
  权限表；定时任务那一档另有「令牌仅能访问当前仓库」的范围限定，回写同仓不受影响），
  但 `master` 走**分支保护**（直接推被拦，见 §13.6.1）、而 **PR 类事件是「不可信事件」**
  （那时只有 `repo-code:r`，源分支还可能来自 fork）。**在此之前不许把这笔账的权利从本地
  钩子移走**：
  两处判的是同一个事实，账只有一个作者（本地的提交），平台侧读它。
  判据见 `tests/doc-check-hook-wiring.test.ts` 的「新鲜度账：平台侧的第二个执行者」一组
  （三半都判：平台侧那一步在、**PR 上凡刷新账的档都排在它之后而此刻一格都不许有**、
  **本地那一半不许撤**；「入口是跑法脚本」那一半挪到
  `tests/no-platform-ci-config.test.ts` 的每日档判据，不在此处写第二份）。

  **要往下走的话，形状已经定下来了（设计不落在实现之前，这一节只记口径）**：回写通道与
  账的存放位置**分开** ——

  · 回写推给一条**机器自有分支** `ci/freshness-ledger`（不是 `master`、更不是作者的
  源分支）。三条理由都是机器层面的，不是偏好：`master` 有分支保护，推不动；
  回写作者的源分支会让他的下一次 `push` 变成 non-fast-forward，而且**每次回写都会推动
  PR head**（PR 的 `pull_request` 事件**掐不掉**，见下一条），等于每记一次账就重跑一遍门禁；
  机器分支两者都不碰，也不需要为它开 PR。
  · **它不触发流水线，两条独立机制，任一成立就够**：① 本仓 `.cnb.yml` 的**唯一分支键是
  `master:`**，推 `ci/*` 没有匹配的配置 ⇒ 不产生构建（2026-10-17 实测：两个探针分支
  各推一笔，构建历史里没有对应条目）；② commit message 带 `[ci skip]`（或 `git push -o
  ci.skip`）—— 官方口径，**在 `push` / `commit.add` / `branch.create` 三种事件上生效**。
  ⚠️ ②**掐不掉 `pull_request` 事件**，这正是「不能回写 PR 源分支」的机器层面的理由。
  · 触发者是**定时任务**（挂 `master` 的 `crontab`，可信事件 ⇒ 同仓 `repo-code:rw`），
  不是 PR —— 于是「谁能让账被写」这件事不在任何作者手里。
  · 读取侧：`freshness-gate` 仍是**只读本地 ref、不发网络请求**（钩子是离线路径）。
  账的第一出处仍是工作树里那三份 `scripts/.<档>-freshness.json`；机器分支是**第二出处**，
  只在工作树那份缺该档时兜底。`git pull` 会连带 fetch 所有分支，所以正常开发不需要
  多一个动作。**两个出处之间的优先级必须写清并被判据钉住** —— 否则「读哪一份」会变成
  随检出状态漂的东西，而这正是 §11.23 那一族要拦的静默降级。
  · 回写的那一笔是**机器写的**，所以 `who` 走 `CNB_BUILD_USER_NICKNAME` 那一组
  （`gitUserCandidates()`，见 `freshness-ledger.mjs`），不是检出器的占位名。
  · **回写失败要做两件事，缺一件都不算收干净**（ISSUE #2344，2026-10-26）：
  ① 原因里带 git 的**原文** —— 那三个出口过去只念一个词（`add-failed` / `commit-failed` /
  `push-failed`），「commit 为什么失败」在整跑日志里**不存在**，下一次撞上还得从头查
  （硬规则 27 那句「效应不许只转述自己的 stdout」在同一段代码上的第二次发生）；
  ② `add` 已成而 `commit` 失败时，**把那几份账本从暂存区撤回** —— 不撤的话，同一跑
  后面每一条「按暂存区判」的判据（`--staged` 那一族）读的都是这一格留下的面，
  **脏的是整跑的输入，账面只红一条用例**。撤回只属于失败路径：`push` 失败时提交已落地、
  索引是干净的，再撤就是把成功的改动重新 stage 成待提交（第二次错）。撤回本身失败也要念出来。
  判据：`tests/freshness-ledger-backend.test.ts` 的那一组（注入 `run`，一次 git 都不真跑 ——
  这四种现场在真仓库里造出来就得污染这台机器，而每日那一跑正是它的现场）。

三档「每天首次自证」现在**同形**、判据一份（`FRESHNESS_TRACKS` 的 `daily` / `dirty` /
`graceMs`）：都按「**当天动过这一档的输入面就必须今天证一次，没动过以 7 天为宽限**」判。
（e2e 以前是唯一不吃面的那档 —— 那句「结论与改了哪几个文件无关」对改动本身成立、对
「这一笔是不是那个改动」不成立，撤它的现场与理由见 §11.8。「人人都跑得动」不等于
「每一笔提交都吃得着这笔」。）
两条出路都要留下能复核的事实：`--skip "<理由>"`（今天故意不跑）/ `--dirty "<理由>"`
（这次改动不吃这一档），占位理由一律被拦。四条边界见 §11.8。

#### 13.5.23 三档重档**每天一次**：定时任务回答的是另一个问题（ISSUE #2010 / #2018 / 2026-10-19）

> ##### 2026-11-10（ISSUE #3504）：每日档的**执行者**整体迁到 GitHub Actions
>
> 本节以下写的 `.cnb.yml` 形态（`*daily_gates` 锚点、`每日*` 各格、
> `COMFYAPP_CI_DAILY_GATES` 核对面、`ci-oneshot-gates.mjs` 注册表）是 **#3504 之前**
> 的形状，按历史保留 —— 每一条判决与口径**仍然成立**，动的只有「谁在什么时候跑它」
> （§13.5.17 那句话的又一次兑现）。#3504 起的形状：
>
> - 每日档整条迁到 GA `.github/workflows/daily.yml`（北京时间 01:37 定时 + 触发口
>   手动派发，两个入口跑**同一份** step 清单）；CNB 侧 `crontab` 与手动 / API 触发
>   流水线的正文收敛为一格 `GA 派发·每日档`（`scripts/ci/ci-ga-dispatch.mjs`，
>   `timeout: 10m`，平台池）—— **CNB 不再执行任何构建**。
> - 「格名 ⇄ step 名」的执行者核对面从 `COMFYAPP_CI_DAILY_GATES`（连同其解析器
>   一起删除）换到 `scripts/ci/ci-ga-trigger-map.mjs` 的 `DAILY_GATE_EXECUTORS`；
>   `FRESHNESS_TRACKS[*].ciStage` 的逻辑格名（`每日单元测试` 等）**保持不变**，
>   freshness-gate / daily-tracks 的判据面零改动，对账对象换到 GA 的 step 名
>   （`tests/no-platform-ci-config.test.ts` 判「每个非空 `ciStage` 的执行者 step
>   必须真的在 GA `daily.yml` 里」）。
> - 单跑三档各成 GA oneshot workflow（`oneshot-build/e2e/unit.yml`：
>   `workflow_dispatch` + `head_sha`），与每日档的共享格**逐字同形**；
>   桌包档 `package-desktop.yml`（windows runner）承接原 `*package_gates`。
>   旧 `ci-oneshot-gates.mjs` 注册表退役，「每日名 ⇄ 单跑名」配对由
>   `tests/ci-ga-trigger-map.test.ts` 与共享格同形判据接住。
> - PR 档的 `GA 回调结论回读` 与镜像同步**留在 CNB**（只搬构建，用户拍板的口径）。

> ##### 2026-11-20（ISSUE #4644）：「我现在就想跑一次全量，在哪跑」的操作口径
>
> **优先派 GA**：手动单跑走 `node scripts/ci/ci-ga-dispatch.mjs --preset unit [--sha <sha>]`
> （落到 `oneshot-unit.yml`；`--sha` 可指某张 PR 的 head sha），或不赶时间就等定时的
> `每日单元测试` 那一跑。两跳与本地跑的是**同一份判据**（§13.5.37 的同形判据钉着），
> 本机不必付整面墙钟、也不用把整机让给 vitest。本地 `pnpm test` / `pnpm run test:coverage`
> 仍是合法入口（跑绿照记 `FRESHNESS_TRACKS.full` 那笔账），常规用途收窄为两件：
> 改完代码的快速自检、与红的 `--no-file-parallelism` 隔离复跑定性（§13.6.4）。

**问题原话**先后有三句：「生产构建改为定时任务，每天 1 次」（#2010）、
「可能会负载假红的都看看能不能挪 CI 去执行」（#2018，答成全量单测进每日档）、
「生产构建放到每日档」（2026-10-18，把 PR 那一格撤掉）。三句合起来才是这一节。

先把它拆成两件事，因为本仓此前把这两件事合成了一件：

| 问题                                  | 谁在答（2026-10-18 起）                                                               | 什么时候跑                       |
| ------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------- |
| **这次改动**能不能构建出来            | 本地 D0「每档都有主」那笔账（`FRESHNESS_TRACKS.artifact`），**PR 上不再有构建这一格** | 动了构建输入面 ⇒ 当天自己证一次  |
| **master 的 HEAD 今天**能不能构建出来 | `master."crontab: …"` 的 `每日生产构建`                                               | 每天一次，与今天有没有人提交无关 |

**为什么后者不是前者的重复**（这是这一节存在的理由，那句话没有作废）：

- **空转是最贵的失效形态**。构建链坏了两周而这两周没人推代码 —— PR 侧一次都不会红，
  等下一次有人提交时才会在 PR 上炸出来，而那时已经很难分清「是不是他改坏的」。
- **`next build` 的结论不只由源码决定**。锁文件与 typedoc 对不上（实测形态：
  `API 文档生成与自检` 那一格红在 typedoc 而不是源码）、上游 advisory、
  Playwright 的下载根、节点上那个 Python 解释器 —— 这些都会在某个早上变掉。
  「今天没人推代码」的日子里，这些**只有定时任务看得见**。
- **执行身份确定**。官方 `zh/build/crontab.md` 的负责人机制：定时任务的执行身份是
  **最后修改这条配置并推送的人**。于是「这条流水线红了」有一个确定的人去看 ——
  而 PR 那条的执行身份是最后推分支的那位，空转的日子里根本不存在这个人。
  ⚠️ 这一条自 2026-10-18 起是**双刃**的（见下面那节）：PR 那一格撤了之后，构建坏掉
  唯一的机器目击者就是这一跑，而它的执行身份**不是改坏的那个人**。

##### 2026-10-18：PR 上那一格撤掉 —— 第二次决定的内容、依据与代价

撤的是 `COMFYAPP_CI_GATES` 里的 `生产构建`（`artifact-run.mjs`，实测 118s /
`cnb-eus-1k5058g8l`，131.0s / 整条 12m14s 的 17.9%），不是判据：`pnpm run build`
那条链（next build → 剥私有输入 → 数产物 → 冒烟）与记账通道**一个字未改**，
按 §13.5.17 只换执行者。依据是这台机器的事实，三条：

- **同一份信息已经在本地记账**。`新鲜度账` 那一步（D0 与平台侧同一份
  `freshness-gate.mjs`）读 `FRESHNESS_TRACKS.artifact.dirty` = `next.config.js` /
  `src-tauri/` / `scripts/build-desktop.mjs` / 三份 standalone 脚本 —— 动了这些面，
  这一次提交**必须**自带一笔当天跑绿的账，否则当场红。PR 那一格是**第二次执行同一个
  判据**，它多出来的只有「一个冷态、全新的 job 工作区」这一个条件。
  ⚠️ **这一条今天只剩半句**：2026-10-19 那节把本地那半的「必须」撤了（`ciStage`），
  所以它现在是「同一份命令已经有另一个每天答一次的执行者」。留原话不改成事后口径 ——
  它是那一天做这个决定的真实依据，而依据变了要写在下面，不是改写上面。
- **它是这条线上仅有的两档没有并发旋钮的重档之一**（§13.5.21）：`next build` 的 worker
  数由构建器自己按机器定，`NODE_OPTIONS` 改的是内存不是并发。不同 PR 之间仍然叠加
  （`lock` 按 PR 分锁只掐同一 key 的旧跑），所以它在 PR 上的耗时是变量，而**红了之后
  分不清是构建挂了还是机器被压死**那一族（§13.6.4）正是这里要避免的形态。
- **挪走不减少总负载，但改变谁被卡住**：这条与 #2018 给全量单测讲的是同一件事 ——
  CI 与本地钩子跑在同一台 16 核机上，「挪到 CI」省的是**作者的墙钟**，不是机器的。

**代价写在明处，两条**：

1. **最晚 24 小时才知道**。PR 上不再有人替你验构建；红了是第二天 01:37 那一跑。
   这一条与把全量单测放进每日档是同一个取舍，接受它的理由是上面那三条。
2. **归因变粗**。每日那一跑跑的是 master 的 HEAD，红的时候不知道是哪一笔改动带来的，
   而负责人机制把「去看的人」固定成配置持有者。下一动作写进
   `scripts/ci/ci-daily-build.mjs` 的头注：**按上一次绿的构建取提交区间**
   （`git log --since=<上次绿>`）定位，不要直接派单给负责人。

**这一格撤掉之后仍在场的判据**（别把「stage 没了」读成「这条判据没人执行了」）：

| 钉住的事实                                                              | 判据                                                                                                                              |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `生产构建` 不许回到 `COMFYAPP_CI_GATES`                                 | `tests/no-platform-ci-config.test.ts` 的 `PR_MOVED_TO_DAILY`（含「恢复动作」的四面：名字、disabled 登记、注释形态、每日侧同名格） |
| 刷新账的档必须排在 `每日新鲜度账` **之后**（每日侧；PR 侧一格都不许有） | `tests/doc-check-hook-wiring.test.ts`「每日那一条上凡刷新新鲜度账的档都排在『每日新鲜度账』之后」那一组                           |
| 每日那一格的入口是跑法脚本、且带 `timeout`                              | `tests/no-platform-ci-config.test.ts`「定时那一跑」一组                                                                           |
| 谁把它加回 PR 并顺手 `ifModify` 收窄 ⇒ 红                               | `tests/ci-incremental-gates.test.ts` 的 `MUST_ALWAYS_RUN`（名字刻意留着）                                                         |

（此前这一张表里还有一行「动了构建面而当天没自证 ⇒ 本地 D0 拦」—— 那一行随下面那节一起撤了：
本地那一步从 2026-10-19 起只打读数与判形状，不再要求当天有凭证。）

##### 2026-10-19：第三次决定 —— 三档新鲜度**全部不在本地跑**

**问题原话**：「新鲜度都不要本地跑，都 CI 跑」。这一句把前面两条线的最后一块本地负担拿走：
D0 那一步此前要求「动了这一档的输入面 ⇒ 当天自己跑绿一次」，代价是 10~25 分钟墙钟
（组 C 中位 1108s 之外另付一趟全量），而它证的与每日那一跑是**同一份命令**。

落成的形状是 `FRESHNESS_TRACKS[*].ciStage` 一栏（数据不是分支）：非空 ⇒
`checkFreshnessLedger` 里「今天必须有凭证」那一层整层跳过。三档的执行者现在是

| 那一档                       | 平台侧的执行者 | 入口                                      |
| ---------------------------- | -------------- | ----------------------------------------- |
| 全量单测 + 覆盖率            | `每日单元测试` | `full-suite-run.mjs`                      |
| 产物级护栏（build + 数产物） | `每日生产构建` | `ci-daily-build.mjs` → `artifact-run.mjs` |
| 全量 e2e                     | `每日全量E2E`  | `e2e-run.mjs`（**不带任何收窄参数**）     |

`每日全量E2E` 是这一节为这条决定**新加的一格**（它前面还挂着 `每日浏览器安装`，因为缺件时
E2E 只红在 `launch` 那一跳、指不到真正缺的那一格）。它同时是「e2e 那 7 天宽限凭什么敢给」
那句话换掉的新理由：原来撑它的是「PR 上有人答 `@critical` 子集」，而子集按
`isWholeTrackRun` **不构成整档凭证**。

**四条边界，缺一条这件事就退化成「谁都不跑」**（判据逐条对着写，机制在 §11.8）：
① 每个非空 `ciStage` 必须出现在 `COMFYAPP_CI_DAILY_GATES` 里
（`tests/no-platform-ci-config.test.ts`）；② 撤的是「必须跑」不是**账面形状**，
记录存在时 `who` / `how` / `verifiedAt` / `trackedBy` 照旧逐项判
（`tests/daily-tracks.test.ts` 的 `ciStage` 那一组）；③ 本地没有留痕从此是合法状态，
所以「上次本地自证」那一句会越读越旧 —— 那是预期，不是回归；
④ 走不到的那几支判据由**合成档**（`ciStage` 清空）打着，不会悄悄死掉。

**代价比前两条更明**：合并之前，「这次改动能不能构建 / 全量单测能不能过 / 端到端整链路
通不通」**没有任何机器执行者**。第二天 01:37 那一跑回答它们，而定时那一跑的执行身份是
配置的持有者、不是改坏的那个人 —— 归因下一动作见 `scripts/ci/ci-daily-build.mjs` 头注。
这是处置权在人的一次签字，不是判据被放宽：三档的命令、用例、阈值、覆盖率门槛一个字没动。

##### 同日第三处：只判**节点事实**的那四格，不再每个 PR 都判（业主口径）

口径是「类似工具链自证、Python 可用性、浏览器安装这些只是判断环境的，不要每次都判断 ——
这个环境不会经常改动」。先把分母摆出来（合并前那一跑的逐格读数，同一台 16 核机）：
`工具链自证 13.8s`、`Python 可用性 2.8s`、`Python 探针读数 3.0s`、`浏览器安装 3.0s`
≈ 每个 PR 34s。而比墙钟更要紧的是**这些格子最容易因环境噪声变红** —— 今天卡住每日那一跑的
三条基线红里就有一条长在 `ci-toolchain-selfcheck` 那一族上：「每次都判」换到的是噪声，
不是结论。

先排除一条看着最顺的路：**`ifModify` 不适用**。那套机制（§13.5.18）按「本次改动有没有
落进列出的仓库文件」决定跑不跑，而这三份脚本问的是 **PATH、winget 装没装、解释器住哪、
浏览器在不在盘上** —— 一次 PR 改不动任何一项。拿改动面去跳过节点事实，造出来的正是
登记表自己禁止的那种失效：「没跑」看起来像「过了」。也不做「节点侧指纹缓存」：这台机上
每个 job 都是全新工作区（§13.5.20 的实测），指纹要么落进 git（CI 反推提交）要么落进
节点目录（结论从此只在那台机上成立），两种都比「每天判一次」贵。

落成的形状是**换执行者，不换判据**：四格从 `COMFYAPP_CI_GATES` 撤进
`COMFYAPP_CI_DAILY_GATES`，每日那份清单从七格变九格（新增 `每日工具链自证` 与
`每日 Python 探针读数` —— 另两格本来就有同名执行者）。留在 PR 上的是
`Install dependencies` 里的 `check-pnpm-available.mjs`：它回答的是「这台机跑不动整条链吗」，
那才是每个 PR 都需要有人接着的一问，且它一秒出结果。

**撤拦 ≠ 撤账，这一次也有机器形式**（`tests/no-platform-ci-config.test.ts` 的
「从 PR 撤下来的环境格，每一格在每日那一跑里都有同名执行者」）：对 `PR_MOVED_TO_DAILY`
那四格逐条判 ① PR 清单里不许再出现它；② 每日清单里必须有那一格；③ 那一格点的仍是
**同一个入口脚本**、共用脚本时还带着**那面分档旗标**（`--python-only` /
`--playwright-only`）。少了③，「撤到每日档」与「把块换成一条别的命令」在配置文件里
逐字同形 —— 名字还在清单上，那一格其实谁都不判。

一处会重现的坑，写在判据的注释里：**每日名是写出来的、不是拼出来的**。真实名字是
`每日 Python 可用性`（中间有空格），拿 `` `每日${旧名}` `` 拼出来的是
`每日Python 可用性`，那条判据从此恒红，而红的原因与配置对不对毫无关系（第一版就是这么错的）。

另两处随这次同批动的：`.cnb.yml` 里散落的**数量措辞**（「那七格」「三十七格」「前提三格」）
一律改成不带数字的说法 —— 清单每加一格它们就烂（同 §13.5.8.2 那条「两个刻意的设计」的教训）；
以及 `每日浏览器安装` 从此是**唯一**的执行者，它那段镜像源与套接字超时的实测历史（四次读数换来的
两行 `env`）跟着搬进每日档，判据读的名字也换成新名（`ci-env-probe` / `ci-container-plan`
两处按名字取块的判据同批改，`BROWSER_INSTALL_STAGE` 收成脚本里的一个常量，判据 import 它）。

##### 2026-10-19 晚第四处：`ESLint 零警告` 撤到每日档，且命令口径收到一处

现场（`cnb-hpl-1k5a0s6ss`）：`ESLint 零警告` 跑满 **20m** 被平台强杀，
`Finished, code: 1` 来自强制终止而不是规则报错。同一跑里 `类型检查` 77.3s、
`重档静态判据`（本地串行实测 50 条约 125s）都不超两分钟 —— 同一台机、同一个工作区，
所以那 20m 不是「机器整体慢」，是**这一步在算一份比别处大得多的东西**。

两件事同批，缺一件都只治一半：

1. **命令口径写宽了**。那一格写的是 `eslint .`（当时还是 eslint 两档之一），而本仓的
   扫描范围**只有一处出处**：`package.json` 的 `lint` 脚本（#3157 起是 oxlint 单档，
   `--deny-warnings`；范围与规则面见 `oxlint.parity.config.mjs` 顶部那节）。钩子 B 组、
   `quality-gate.mjs`、`quality-gate.ps1` 用的都是它，平台侧这一格是第四个调用点 ——
   也是唯一一个没跟上的。
2. **档位（历史）**。那一档当年带 `--cache`，在平台上**恒定失效**：缓存键含
   `eslint.config.js` 的绝对路径，而平台每个作业都是新目录 ⇒ 路径每跑都换。
   让它热起来要常驻工作区，而那件事的前提是 `工作区出处` 那套判据先成立
   （`scripts/ci-workspace-provenance.mjs` 头注）。#3157 起 eslint 退役，缓存这一步
   整体删除（`scripts/eslint-cache-fingerprint.mjs` 与其用例一并移除），当前读数按
   oxlint 单档计。按 `每日生产构建` / `每日单元测试` 同一条理由（§13.5.21：并行 PR 下墙钟
   读数不可信），它现在是 `每日 ESLint 零警告`，30m 预算。

判据一字未改：仍是 `--deny-warnings`（在 `lint:oxlint` 脚本里），仍是同一个入口。
`tests/no-platform-ci-config.test.ts` 把它加进 `PR_MOVED_TO_DAILY`（PR 清单里不许再有、
每日清单里必须有一格、那一格点的仍是 `pnpm run lint`），`.gates` 里那段原文以注释形态
留着（停用 ≠ 删除）。

**这不等于是「lint 撤出 PR」**：`oxfmt 格式`、`格式化提交分离`、`类型检查` 与一批
`check-*.cjs` 仍在 PR 上；撤的只有这一格，因为只有它同时满足「起一堆子进程」与
「本地有等价执行者（`pnpm run lint`）」两条。

##### 同日第二处：`E2E 关键流程` 也被同一件事挤出 PR（本 PR 自己那一跑教出来的）

撤掉 PR 的构建之后，PR 的端到端那一格当场红了（`cnb-ob4-1k5828a36`，前面 34 格全绿）：

```
[WebServer] Error: Could not find a production build in the '.next' directory.
Error: Timed out waiting 180000ms from config.webServer.
```

**病根不是这条 lane 写错了**，是 `playwright.config.ts` 旧那句
`CI || PNPM_START ⇒ pnpm start` 把两件本来独立的事绑成了一件：「这是不是一条 CI」与
「这个工作区里有没有 `next build` 的产物」。撤掉构建之后前者仍然成立、后者不再成立 ⇒
它去起一台没有产物的生产服务器。`PNPM_START` 帮不上 —— 它的缺席本来代表 dev 档，
而 `CI` 那一支排在它前面。这一族叫**红在没人声明过的东西上**。

两条出路，选了第二条：

| 出路                                                  | 为什么走 / 不走                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PR 那一格改跑现场编译档（`COMFY_E2E_SERVER=dev`）     | **不走**。这一档在这台节点上从来没有读数，而配置文件旧注释记着它的历史形态：首屏要现场编译，冷启动远超 180s 的等待窗口、冒烟用例集体超时（ISSUE #1834，当时 8 worker）。把它放上来得到的是一条**大概会红、红了又分不清是链路还是负载**的 lane —— 那比没有 lane 更坏，因为它教人的是「一致地忽略红」。抬 `timeout` 换绿被 §11.13 / §13.6.4 明令禁止，剩下的杠杆只有把并发再往下压，而那是在猜一个没有读数的数 |
| 整格挪到每日那一跑（`每日全量E2E`，不带任何收窄参数） | **走这条**。它排在 `每日生产构建` 之后，同一分支的 stage 共享工作区 ⇒ 产物真的在；并把这件事**写在一行 env 里**（`COMFY_E2E_SERVER: start`），而不是留给「它是 CI」去推                                                                                                                                                                                                                                      |

**覆盖面没有变小，只是变晚**：整档是 `@critical` 的超集（子集跑过的一切整档都跑）。
失去的是「合并之前有人替这次改动跑一遍端到端」—— 与构建、与全量单测同一个 24 小时的取舍，
而这一格是那串里最后剩下的。

配套的三件判据（`tests/no-platform-ci-config.test.ts` / `tests/e2e-runtime-budget.test.ts`）：
`E2E 关键流程` 不许回到 PR 清单、也不许被登进停用清单（**撤档 ≠ 停用**，后者要留原文）；
每日那一格必须显式带着 `COMFY_E2E_SERVER: start` 且 `每日生产构建` / `每日浏览器安装`
排在它之前；而 `playwright.config.ts` 与 `e2e-run.mjs` 那两份对 webServer 档位的实现
**必须给同一个答案**（两处刻意不互相 import，与 `resolveE2eWorkers` 同一条理由），
认不出的值两份都抛而不是回落 —— 静默换档的表现正是「e2e 集体超时」，读起来像用例问题。

**形态**（`.cnb.yml`，判据在 `tests/no-platform-ci-config.test.ts`）：

```yaml
# 清单只写一份，三个触发口共用同一个锚点
# ⚠️ 这份摘录是**示意**（少一格不会红）：权威名单是 env.COMFYAPP_CI_DAILY_GATES，
# 而「配置里的三份流水线 ⇄ 那份名单」的双向核才是判据（缺格红、多格红、顺序也钉两头）。
.daily-gates:
  &daily_gates # 名单是 env.COMFYAPP_CI_DAILY_GATES（判据双向核对）：立案 + 前提格 + 三档重档
  - name: 每日失败立案 # node scripts/ci/ci-daily-failure-issue.mjs --no-block --lane 每日生产构建，timeout: 5m —— **排最前**，理由见下面那节
  - name: 每日工具链自证
  - name: 每日安装依赖 # script 与 PR 那格逐字相同（镜像判据连 env 一起钉）
  - name: 每日 Python 可用性
  - name: 每日 Python 探针读数
  - name: 每日同步数据库表结构
  - name: 每日生产构建 # node scripts/ci/ci-daily-build.mjs，timeout: 30m
  - name: 每日 ESLint 零警告 # 2026-10-19 从 PR 撤到这里（撤节奏 ≠ 撤账）
  - name: 每日浏览器安装 # 与 PR 那格同 command + 同 env；缺件要在便宜位置报
  - name: 每日全量E2E # node scripts/e2e/e2e-run.mjs，timeout: 45m，不带 --grep，env: COMFY_E2E_SERVER=start
  - name: 每日单元测试 # node scripts/affected-tests/full-suite-run.mjs，timeout: 45m —— **排最后**，理由见下

master:
  "crontab: 0 0 * * *":
    - <<: *common
      name: 每日生产构建
      stages: *daily_gates
  # 同一个锚点的第二个触发口（按钮在 `.cnb/web_trigger.yml`）
  web_trigger_daily:
    - <<: *common
      name: 每日档（手动触发）
      stages: *daily_gates
  # 第三个触发口：CLI / API（不需要声明文件，事件名本身就是入参）
  api_trigger_daily:
    - <<: *common
      name: 每日档（API 触发）
      stages: *daily_gates
```

**为什么 `每日单元测试` 排在最后**（业主口径：「最容易出问题的放最后，然后执行过的就不用
重复执行了」）。CNB 的 stage 是串行且**失败即停**的，而这一格是这条流水线上唯一会因
**这台机器的负载**而红的格子：套件里大量用例真起子进程，超订的那一份从等 CPU 变成等
子进程，形态是 `Test timed out in 30000ms` 而单跑全绿。实测 `cnb-b0l-1k59op66t` ——
775 份里只 1 份这样红，其余 774 份全绿，而它后面三格全部 `skipped`。它排在中间时，
一单条与代码无关的抖动就决定 `每日生产构建` / `每日浏览器安装` / `每日全量E2E` 这一天
跑不跑（那三格此前一次都没有执行记录）。顺序由
`tests/no-platform-ci-config.test.ts` 的那条「它是每日那一跑的最后一条」钉住 ——
要把它挪回中间，先补上「超时指纹 ⇒ 等机器喘口气 ⇒ 隔离复跑一次」那一档（钩子 C 组
早就有，每日这一跑还没有）。

**每日档还要能手点**（2026-10-19 追加的要求：「每日档除了指定时间触发，还需要可手动触发」）。
这件事的全部理由是**延迟**：撤掉 PR 那一条之后，「master 行不行」这个答案最晚要等到第二天
00:00 —— 而刚合完一笔碰构建链的改动、或夜里那次红修好了想立刻复验的人，不该被这个延迟按住。
五件配套的事实，每件都有判据：

> ⚠️ **#3504（2026-11-10）起下面两张表与两段里的 `.cnb.yml` 形态是历史**：触发口不再
> `stages: *daily_gates` 本机执行，正文收敛为一格 `GA 派发·<档>`；`COMFYAPP_CI_DAILY_GATES`
> 与 `ci-oneshot-gates.mjs` 注册表退役，配对登记换到 `scripts/ci/ci-ga-trigger-map.mjs`
> （`tests/ci-ga-trigger-map.test.ts` 双向钉住触发口 ⇄ workflow 文件）。决策与理由照旧成立：
> 「两个入口同一件事」在 GA 侧由 daily.yml 的 schedule + workflow_dispatch 兑现，
> 「单跑不是出勤」那条边界原文照用。

| 事实                           | 落成                                                                                                                     | 判据                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 三个触发口跑的是**同一件事**   | 三条都 `stages: *daily_gates`（同一个锚点，不复制清单）                                                                  | 三边各自解析出的名单必须等于 `COMFYAPP_CI_DAILY_GATES`                                                                            |
| 按钮与事件键**两两对上**       | `.cnb/web_trigger.yml` 的 `event:` ⇄ `.cnb.yml` 的 `web_trigger_*:` 键                                                   | 双向：多一边就是「按了没反应」或「永远没人按」，两种都不会让另一边自己变红                                                        |
| API 那一口**事件名形状合法**   | `api_trigger_daily`（服务端硬要求 `^api_trigger`，实测 400 `Event must be 'api_trigger' or start with 'api_trigger_'.`） | 判**前缀**不判整串：后缀是自由命名的；写成 `daily_api` 那一类配置解析期一个字都不报，而那条流水线永远没人能触发                   |
| 只在 master 上能点             | `reg: ^master$`（`reg` 是**正则**，写 `master` 会前缀匹配到 `master-x` 那种分支，按下去跑的是那条分支的 HEAD）           | 同一组里锚定形状那条                                                                                                              |
| 仍然在**同一台自托管节点**上跑 | 每条都 `<<: *common`（`runner.namespace` + `tags` + `lock` 全在锚点里）                                                  | 锚点引用数 = 带 `stages:` 的流水线数（**现推，不写死条数**——写死就等于「加一条流水线」判红）；少一条 = 那条悄悄回落到计费的平台池 |

**为什么按钮那个口还要再配一个 API 口**（同日实测）：手点要**一双手**。这次修完 `每日单元测试`
那格之后想立刻复验，而编码代理这边打不开那个按钮，服务端也**拒绝**用 CLI 发 `web_trigger_daily`
（`cnb build start-build --event web_trigger_daily` → 400，`--event` 只认 `api_trigger` 或其前缀）。
于是「四格依次过」这件事的机器证明只剩两种：等人手点，或等到第二天 00:00 —— 这两条都不是修法，
是把同一个洞留给下一个人。`api_trigger_daily` 与它的区别只在**入参来源**：
`cnb build start-build --repo <slug> --branch master --event api_trigger_daily`，
不需要声明文件、没有 `reg` 那一层（分支由 `--branch` 给，缺省是主分支），执行身份同样是发命令的人。

两处仍然不同，别把「手点」读成「重跑夜里那一跑」：**执行身份**是按按钮的人（定时那条是
配置持有者），**取的是按下那一刻的 master HEAD**。夜里那次红修好后手点，验的是「修完的
master 行不行」，不是「复现夜里那一跑」—— 要复现得先确认 master 在这中间没被别人推过。
`lock` 与定时那条同为一把 `*lock_daily`：01:37 那一跑还在跑时手点，新的会把旧的掐掉
（`cancel-in-progress`），不会出现两条重档同时压同一台机 —— 这份互斥**不依赖**非 PR 事件
上那把退化的 `pr-`（那正是被 #2114 记为第二死因的东西，见 §13.5.3.10）。

**重档还要能单点**（业主 2026-10-21 追加：「再加一些按钮触发单独构建的，比如全量e2e / 生产构建」）。
整档手点付的是**十格**的墙钟，而「我只想知道 E2E 现在过不过」常常不需要另外六格陪跑。落成三档
（`每日生产构建` / `每日全量E2E` / `每日单元测试`），每档两个触发口（`web_trigger_*` 手点 +
`api_trigger_*` 自动化），共六条流水线。三条设计决定 + 一条**被否掉的形态**，每条都有理由：

| 决定                                             | 落成                                                                                                                                                              | 为什么不是别的做法                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **自动带最小前提**，不是「只跑那一格」           | 清单 = `[前提…, 目标]`，逐档不同（构建带安装+建库；E2E 再带浏览器；单测只带安装）                                                                                 | 每次构建都是全新 job 目录、`node_modules` 恒不在场 ⇒ 缺前提那一跑会红在「找不到 next / 连不上库」，那是**已知的假红**，不是结论                                                                                                                                                                                                                        |
| **前提格的正文是副本，逐字钉住**，不是各自漂两份 | 三张整表锚点（`.oneshot-build` / `.oneshot-e2e` / `.oneshot-unit`），每格另起一个不重名的名字 `单跑<档>·X`；判据比 `script` / `env` / `timeout`（注释与名字不算） | 副本会漂是已知病（#2081 就是这套判据抓的）；名字带目标档前缀是因为安装那一格出现在三张表里，重名会让「按名字取块」的解析器读到哪一份变成运气                                                                                                                                                                                                           |
| 前提集是**数据**，一份出处                       | `scripts/ci-oneshot-gates.mjs` 的 `ONESHOT_TARGETS`（存「每日名 ⇄ 单跑名」的配对与顺序，**不存命令**）                                                            | 判据 import 它去比六条流水线展开后的清单与逐格正文；写在测试里重抄一遍等于判据自己就是第二份事实                                                                                                                                                                                                                                                       |
| ❌ **试过后否掉的形态**：序列元素级锚点          | 探针 `cnb-7d7-1k5f9m3c5` 证明**平台确实会展开并执行** `- *stage_x`（两格 `success`），但这条路要求把列表项拆成两行（`- &anchor` 换行 `name: X`）                  | 本仓有**六份各自独立的 `.cnb.yml` stage 解析器**（`ci-autofix-duties` / `ci-env-probe` / `ci-container-plan` / `ci-image-identity` / `ci-incremental-gates` / `no-platform-ci-config`），认的都是 `- name: X` 那一行形状；实测红三处且每条红的报都指不到「形状」这个真因。**不是能力问题，是这份配置的解析面付不起** —— 写在这里是为了下次别再试第二遍 |

三处必须一起读的边界：

- ⚠️ **单跑那一跑不是每日档的出勤**：它只回答「这一档现在过不过」，**不许**被读成「今天定时
  那一跑跑过了」。那条区分见 ISSUE #2114 —— 三张新鲜度账的豁免挂的是「每天有人判」，而单点一次
  不改变「定时那一跑今天有没有落到这台机上」这件事。
- **六条流水线都挂在已有的 `master:` 里面**，不新开第二个 `master:` 顶层键。YAML 遇到同名顶层键
  **不报错**，后一处静默覆盖前一处 —— 而这份配置的 `master:` 下面挂着 `"crontab: 0 0 * * *"`，
  所以「新开一个 `master:` 好加几条流水线」这个动作会**当场让定时那一跑消失**，配置读起来完全
  正常。判据 `topLevelKeys()` 钉的就是「同一个顶层键不许出现第二行」。
- `lock` 按**触发类**各一把（`.lock-daily` / `.lock-oneshot-build|-e2e|-unit`，键名是字面量）：
  同一档的单跑被连点两次仍然只留最新那一跑，而**单跑不再掐掉正在跑的定时那一跑**，反之亦然。
  这一半正是 ISSUE #2114 记下的第二个死因（`<<: *common` ⇒ 非 PR 事件全部落回一把 `pr-`），
  2026-10-22 修掉 —— 当初这里写的是「本条不修它；点单跑之前先看定时那一跑在不在场」，
  让它变成问题的是现场：`cnb-lm1-1k5h1otqt` 一次按需复验跑到第 244.06 秒被一次无关
  push 掐掉（与那条 push 的 `createTime` 差 0.2 秒）。五件事与形状见 §13.5.3.10。

`.cnb/web_trigger.yml` 那边新增的三个按钮各自 `event:` 对上上面三个 `web_trigger_*` 键 ——
双向配对那条判据是**通用**的（它扫 `^ {2}web_trigger_\w+:$`），加按钮不需要改判据本身。

四件互相独立的事实，缺任一件都**静默失效**（平台不报错，只是不按人想的那样跑）：

1. **事件键必须是带引号的 `"crontab: <五段 cron>"`**。写成 `crontab:` 映射或 `schedule:`
   都不会报错、只是永远不触发 —— 与 #1229 那次「顶层写 `stages:` 匹配不到事件」同形。
2. **分支键必须是单一明确分支名**（官方原文：定时任务**不支持 glob**）。挂 `master:`：
   要证的就是 master 的 HEAD。
3. **频率是「每天 1 次」**：cron 的分钟段与小时段必须是**单值**，日 / 月 / 周是 `*`。
   第 2 段一旦写成 `*`（每小时）或 `4,16`（一天两次），「每天一次」当场变成「每天 N 次」，
   而配置看起来仍像一条正常的定时任务。小时段现在是 `0`（沿革：`4` →（2026-10-22 上午）`2` →
   （同日业主再拍）`0`）：判据只认「单值 = 每天一次」，**不认具体是几点** ⇒ 这个数字漂了不会有
   任何红，改它必须连 `.cnb.yml` 里事件键旁边那段注释（检索「这个点换过两次」）一起改。
   挑时刻的真实约束不是「离开工还有几小时」，而是**这台机那时刻醒着**
   （实测四晚：04:00 缺勤 2 次、02:00 缺勤 1 次，逐条数据与取证见 ISSUE #2114）。
   ⚠️ 挪到 `00:00` 买到的是「那四个夜里 00:00 都醒着」，代价是**它同时是这台机最可能还在被人用的
   时刻** —— 而 §13.5.23 把重档放到每日那一跑的理由恰恰是「没有并发 PR、机器是空的」。
   这两条前提对冲的后果是：**那一跑变慢不再能读成判据回归**（先按 §13.5.3.10 那张叠读数量具表定性），
   而样本只有四晚，别把它读成保证。
4. **每一格都是跑法脚本**。#2010 立这条时是「只跑一格」；#2018 加上全量单测、
   2026-10-19 加上构建与全量 E2E 之后，它是「四格前提 + 三档重档」，而**前提那几格不是
   装饰**：每次构建都是全新 job 目录、`node_modules` 恒不在场（§13.5.3.4.2 形态①），
   缺了它们这一条会在 00:00 以「找不到 next / 连不上库 / Executable doesn't exist」的形态红
   —— 一天只红这一次，等于当天没结论。**手点那一口不改变这一点**：同一份清单，缺哪格都一样红。
   `node scripts/ci/ci-daily-build.mjs` 就是 `artifact-run.mjs`（同一条 `pnpm run build` 链、
   同一份记账）外面一层**只属于定时那一跑**的壳：打事件身份（`CNB_EVENT` / `CNB_BUILD_ID` /
   执行身份）、打一次工具链镜像读数（`ci-image-identity.mjs`，读数、恒退 0）、把退出码
   原样转出去。判据一个字都没有在这里重写 —— 重写一遍得到的就是「两条产物链各自漂」（§12.12）。

**它刻意不做的事**：

- **不跑全套门禁**。那是 `pull_request` 那条流水线的差事；定时任务的价值是「一天一次、
  结论稳定」，不是「把 PR 的门禁换个时间再跑一遍」（后者只会让节点每天多背一条十几分钟
  的流水线，换来一堆与今天改动无关的红）。这一条上有的只有**三格前提与两档重档**：
  全量单测（#2018 搬进来）与构建（#2010 搬进来、2026-10-18 起是**唯一**一处）——
  它们搬进来的理由与「换个时间再跑一遍」不同，见下面那节与上面那节；
  其余 30 多档判据仍然只在 PR 上跑。
- **不记账第二次**。`artifact-run.mjs` 跑绿时已经刷了 `scripts/freshness/.artifact-freshness.json`；
  再写一遍就是两处各记一次（§12.12），两份一漂账面上看不出哪份是真的。
- **不设法把账回写仓库**。定时任务的工作区是**一次性检出**，写下的东西不落回任何分支。
  回写是一条单独的决策（`ci/freshness-ledger` 那样一条机器分支），口径见 §13.5.4，
  本节不越界。
- **两份 stage 清单不合并**。PR 那份是 `env.COMFYAPP_CI_GATES`，定时这份是
  `env.COMFYAPP_CI_DAILY_GATES`；混成一份之后「谁在什么时候跑」就再也读不出来
  （定时那格写进 PR 清单 = 每个 PR 多跑一次构建；反过来 = 每天那一跑跑满全套）。

##### 生产构建那一格的输出里，哪些提示是**预期内**的（ISSUE #2158 第 8 条）

这一格的日志每次都带着几句 Next.js 的提示，而它们既不是红也不是警告，却让读的人反复停下来
问「这是不是坏了」。这一小节把那份对照表写下来 —— 口径取自 `cnb-723-1k5h25hkt` 那一跑的
原始 runner 日志（`cnb build build-runner-download-log --pipelineId …` 取的）。

**A. 已定性为预期内的**（读到它们不用停下来）：

| 提示（原文）                                                      | 为什么预期内                                                                                                                                                                                                                                                                                            | 它**不**证明什么                                                                                                                                                       |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `- Experiments (use with caution):` 里的 `? useTypeScriptCli`     | `next.config.js` 已把 `experimental.useTypeScriptCli` 回到 `true`（2026-11-23，#4905）：16.4.6 起 CLI 入口按 bin 元数据解析并对 `tsc<N>` 兜底，TS6 别名（bin/tsc6）可用；该提示行只在取**非默认值**时出现，回默认后不应再出现在构建日志                                                                 | 若再见到这一行，说明有人把 `useTypeScriptCli` 改回了非默认值 —— 先查 next.config.js 与 AGENTS 硬规则 2，不是噪声                                                       |
| `Skipping validation of types`                                    | `next.config.js` 的 `typescript.ignoreBuildErrors: true` —— 内嵌的类型校验被跳过（内建检测认不出 alias 包）                                                                                                                                                                                             | **不证明类型是好的**：类型正确性由独立的 `tsc --noEmit`（CI 的「类型检查」那一格）保证                                                                                 |
| `Attention: Next.js now collects completely anonymous telemetry…` | Next 16 的遥测提示                                                                                                                                                                                                                                                                                      | 不证明本仓把什么发出去了（那是 Next 的匿名遥测）                                                                                                                       |
| `⚠ Failed to copy traced files for …route.js`（ENOENT copyfile）  | **2026-10-23 定性**：缺的是 `@libsql/darwin-arm64` 那一类**非本平台的原生变体** —— pnpm 在 win32 上只装本平台那份 binding，那些目录盘上根本不在；与 §7.3 那 4 条死链同一族（ISSUE #2158 第 3 条已认下「非本平台的变体不是缺件」）。CI 上 **0 次**：CI 的 install 布局不产生这些变体链接。原 B 组第 6 条 | **不证明产物没缺件**：它只说明**这一条**警告指向的是非本平台变体。哪天这条警告点名的**不是**非本平台变体，那就是缺件，不是噪声 —— 判据是「缺的那个路径属不属于本平台」 |
| `? No build cache found. Please configure build caching…`         | **2026-10-22 处置**：本仓不接 remote cache（要 token），改用**文件系统持久缓存落常驻目录**（§13.5.3.4.3 第三增量）—— 而它按内容哈希命中、换工作区路径照样命中，所以「要 token」不是唯一出路。原 B 组第 5 条                                                                                             | 不证明缓存一定命中：槽根算不出 / 空间不够 / 槽被别人占着时它会**失败即退回**（只读数、照常构建）                                                                       |
| `WARN [Better Auth]: [better-auth] Base URL is not set…`          | **2026-10-22 处置**：改动态 baseURL（`{ allowedHosts, fallback, protocol }`），origin 按请求的 `Host` 头解析 ⇒ 桌面端口随机也天然对，且**没有值进产物**。原 B 组第 4 条                                                                                                                                 | 不证明「设置了 baseURL」：动态形态**永远**不打这条警告，所以警告消失也不等于 origin 一定对（那由 `tests/better-auth-origin-policy.test.ts` 判）                        |

**B. 已知、但待决的**（读到它们不许当成「没问题」，也不许当成「坏了」）：

**B 组现在没有条目**（2026-10-23）：原三条（build cache / Better Auth baseURL / traced files
ENOENT）都已定性或处置，上表逐条记了它们各自的**边界**（「它不证明什么」那一列）—— 那三列
比「已修」三个字重要：这三条每一条都曾经是「每次构建都在、没人查」的东西，而把它们移进
A 组的依据是**现场读数**，不是「看着无害」。

**新提示一律先落 B 组**，定性之后才准搬进 A 组。

**为什么值得写这一份**：这些提示每次都在，而「这一格红了怎么看」此前没有一份对照表，于是读
的人只能自己猜「这是不是坏了」；猜错的方向往往是「去查产物」—— 而 B 组那些真正待决的事项，
去查产物是查不出来的（要 token 的那条、要产品口径的那条、要先补判据的那条都是如此）。

⚠️ 这份对照表**不是**「所有看着像提示的行」的清单：**没定性的一律不许进 A 组** ——
「把没查过的说成没问题」正是这份表最容易变成的那种东西。

**全量单测也搬到这里（PR #2018）**。**问题原话**是「可能会负载假红的，都看看能不能挪
CI 去执行」。答成「能，但**不是挪到 PR 那一条**」，理由有两条，都是这台机器的事实而不是
偏好：

| 为什么不能放回 PR 那条        | 读数 / 出处                                                                                                                                                                                                                                         |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **同机 ⇒ 挪过去不减少总负载** | CI 与本地钩子跑在同一台 16 核自托管节点上（`cpus=16` 标签）。挪动改变的是「谁被假红卡住」与「重试的代价」，不是负载本身                                                                                                                             |
| **不同 PR 之间仍会叠加**      | `scripts/ci/ci-load.mjs` 文件头明写：`lock` 按 PR 分锁只掐同一 key 的旧跑，平台不给「同时跑几条」的旋钮。历史上三条全量流水线挤同一台机，`单元测试` 跑到 **8640s 被墙钟掐断**，只留下 `timeout of 8640000ms exceeded`（`cnb-jt3-1k5071kou` 那一族） |
| **套件里大量用例真起子进程**  | 超订的那一份从「等 CPU」变成「等子进程」，形态就是 `Test timed out in 30000ms` 而单跑全绿（§11.13 / §13.6.4）。本仓账本给的分母：组 C 前 20 份里 **15 份起子进程、5 份建 worktree、1 份碰网络**（§13.5.8.3 第九笔账）                               |

放在每天 01:37 那一跑，这三个前提同时消失：**没有并发的 PR、机器是空的** —— 而这正是
「负载读数不可信」这一族唯一的解法（抬超时预算与降门槛都被 §11.13 / §13.6.4 明令禁止）。
⚠️ **这句「机器是空的」现在是时刻的函数，不再是常量**：小时段 2026-10-22 从 `2` 挪到 `0`
之后，那一跑落在「人还没合上电脑」的那一侧 —— 出勤率换的是这一格（见 §13.5.23 开头那条
「真实约束是这台机那时刻醒着」）。所以每日那一跑变慢时，**先按 §13.5.3.10 那张叠读数量具表
定性**（同一格独跑与重叠的两次读数），不许照旧登记成判据回归，更不许为此抬 `timeout`。
**代价说在明处**：最晚 24 小时才发现，与 `生产构建` 那条现在是**同一个取舍、同一条流水线**
（2026-10-18 起两档都只在每日档）；而本仓已有
「每日档有主」的新鲜度账（`daily-run.mjs` / `test:coverage:tracked` / 钩子那一步在每次
提交里把日期打出来）接得住它，红了第二天上班时有人在。

形态上它**不是**「把 PR 那一格换个名字再跑一遍」：入口仍是跑法脚本 `full-suite-run.mjs`
（内部就是 `pnpm run test:coverage`，外面那一跳是记账），且必须**整档**跑 ——
`isWholeTrackRun` 会把「透传了 `--grep` / 指到单个文件」的绿判成不构成凭证。判据
（`tests/no-platform-ci-config.test.ts`）钉四件事：它在定时清单里、`script` 点名跑法脚本、
**没带任何收窄参数**、`timeout` 大于 `FULL_SUITE_TIMEOUT_MS`（先被平台掐的是 stage，而那一刀
不带「被预算砍 vs 判据红」的分流话术，读起来就像判据红）。

**同一批补掉的三个前提格，与一个当场发现的黑洞**：`每日安装依赖` / `每日 Python 可用性` /
`每日同步数据库表结构`。定时这一跑此前**只有构建那一格**，而 `artifact-run.mjs` 跑的是
`pnpm run build` —— 每次构建都是全新 job 目录、`node_modules` 恒不在场（`工作区复用读数`
两跑实测，形态①），**所以那一格会在 00:00 以「找不到 next」的形态红**。这就是
§13.5.3.4.2 那条读数在这儿的直接代价：没有它，这条昨天刚合入的流水线要等到第一次触发才
暴露，而它一天只触发一次。顺序由判据钉（安装 / Python / 建库必须在单测之前），
两跑之间同几格**不共用名字**（按名字取块的解析器会撞车），改由镜像判据钉住
「命令行逐字相同」—— 只比真正会执行的那些行，注释各写各的解释。

它的读数：这一档在 CI 上也打**分文件耗时榜**（前 10 + 合计 + 中位，junit 落**仓库内**的
`node_modules/.cache/`，与钩子那侧**共用 `parseJunitXml`**），并明写「只算测试阶段、用来排序不当 stage
墙钟」。没有它，「这台机上跑全量时哪几份在吃时间」只在开发机上看得见 —— 而砍线要的是
节点上的那份。junit 没落盘时打的是「**没有**」而不是「0 份」（拿不到测量 ≠ 测量结果是 0，
§13.6.4.1 同一条）。

**落点为什么不能是 `os.tmpdir()`**（首跑实测，`cnb-2in-1k589j0kp` 2026-10-19 04:00）：临时目录
在这台节点上是 `C:\WINDOWS\TEMP\…`，拼出来就是 `--outputFile.junit=C:\WINDOWS\TEMP\a.xml`，而
**PowerShell 宿主会在第一个冒号处把一个参数切成两个** —— 到达 vitest 的是 `--outputFile.junit=C`
与 `\WINDOWS\TEMP\a.xml`，后一截成了**位置过滤器**，整跑以 `No test files found` 收场（12.6s 退 1，
它后面三档全部 `skipped`）。这一形态本机逐形状复现过，边界只有一交集：**破折号开头 + 带 `=` +
值里有冒号**；裸绝对路径（`C:\dir\a.xml` 单独一个参数）、不带破折号的 `out=C:\x`、`a=b:c`
都原样到达，所以「别用绝对路径」不是这条判据（按它写会拦掉本来能跑的命令）。包引号无效
（`-File` 不剥引号）。两处防线同一条口径：`scripts/affected-tests/full-suite-run.mjs` 的 `toTransportSafePath()`
把落点换成仓库内的相对形式（仓库外**直接抛** —— 落点猜错的表现是「读数没有」，与「这一档
没跑过文件」在日志里同形），`runPnpmSync()` 在宿主形态下**当场拒**任何还能带冒号的
`--x=…`（返回「命令没起来」那一族，与 `classifyOutcome` 同一条分流，不让一次坏翻译冒充一次真失败）。
谓词只有一份：`scripts/launcher-core/shell.mjs` 的 `PS_UNSAFE_ARG_RE`，形状由
`tests/daily-tracks.test.ts` 钉（含**反面**那几条：拦错了也是红）。

**像素回归那一行已经撤掉**（见 §11.8）：这一档连同 `pnpm check:visual` / `GATES.visual` /
`.githooks/pre-commit` 那两步一起删除，理由是「结论只在录过基线的那台机器上成立」+ 字体栈

- 每屏输入面登记 + 每次过期都要人工定性，收益比不成立。**界面有没有变形**这件事现在
  **没有任何自动判据**，靠 review 看图 —— 这是有意的空白，不是漏了（§11.8 写清了这段）。

**「全量 E2E」这一行为什么需要一条账**（PR #1545 / #1547）：`pnpm test:e2e` 此前是
「人记得就跑」，而**没有任何东西守它上一次是绿的** —— 实测的形态是靠人手动把这条入口跑了
一遍才发现它已经红了两天。现在它走 `scripts/e2e/e2e-run.mjs`，跑绿即记
`scripts/freshness/.e2e-freshness.json`（与另两档**同形而不同键**，见 §13.5.12 的同款纪律与
§11.8 的对照表），并由钩子那一步在每一次提交里把它的日期打出来 ——
「这一档上次真跑绿是什么时候」从此是被看见的读数。

**为什么三档都有「今天有没有自证」这条判据**（ISSUE #1282 立档；钩子重构 4 收成同形）：
这三档缺的只是「有人跑」（不是「只有少数人跑得动」），所以除「有主、写清」之外多判一条。
三档**同一味**：当天动过这一档的输入面就必须今天自证（e2e 的面 = `src/` / `e2e/` /
`playwright.config.ts` / `next.config.js` / `pnpm-lock.yaml`），没动过以七天为宽限 ——
**没碰这一档的一天跑一遍全量，换来的是一个不会变的结论**，而那种提交在本仓是大头
（文档 / 门禁自测 / 编排钩子）。三条出路都要留下能复核的事实：跑一次（跑绿即记）/
`--skip "<理由>"` / `--dirty "<理由>"`（占位理由一律被拦，豁免不是绕过）。账文件还没入库时
**只提醒、不阻断**（平台侧 squash 合并不跑本地钩子，硬规则 6）。三档的形状见 §11.8 的对照表，
「现在欠哪几档」可以在动手前用 `pnpm check:freshness` 直接问。

**bundle 体积预算：形态、测量口径与例外流程**（ISSUE #1781，从 #1777「性能优化」清单里分出来的真缺口）

清单原稿写的是「在 CI 里加 bundle size budget」——**方向对，但落点不对**：它要一次完整
`next build` 才有结论（实测 26–33s），挂进每次事件等于让每次 PR 都多花半分钟买一个不会
天天变的结论（成本判据见 13.5.4）。**特别注意**：这条理由与「本仓有没有 CI」无关 ——
`.cnb.yml` 在 #1959 已重新启用，而它**依然不该**被写进流水线（#623 时代那句「本仓没有 CI」
已作废，判据本身没变）。所以这条判据的落点不是「阈值定多少」，而是「挂在哪、谁来跑」。
三种形态里选定的是 **B + C 组合**：

- **B（按需档）**：`pnpm check:bundle` —— 明确入口，给「发布前 / 大改动后 / 改依赖后」；
- **C（产物层兜底）**：挂在 `pnpm build` 收尾 —— 构建已经发生，不额外买成本（它现在是全链
  里最便宜的一步）。

**不进 pre-commit（形态 A）的理由**是代价判据：`next build` 实测 26–33s（冷 / 热都一样），
半分钟 × 每次提交仍然不值，且会把「`--no-verify` 绕过」的动机推高（最坏的失效形态）。
这与 §13.5.3「下沉不等于无条件塞进提交」是同一逻辑的两面。

**测量口径**（ISSUE 第 2 问那四条，逐条有实测答案）：

1. **测哪个数**：`.next/static/chunks` 下所有 `.js` chunk 的 **gzip 后字节数之和**，外加
   **文件数**（两档都记）。ISSUE 给的另一候选（`app-build-manifest.json` 的每路由 chunk 集合）
   在**当前 Next 版本上已经不存在** —— `.next/` 下根本没有这个文件，最接近的
   `build-manifest.json` 也已空心化，所以「按路由量」当前没有数据源、口径没得选。
   **文件数比总量更敏感**：Turbopack 会把新依赖拆成上百个 chunk（实测 shiki 探针：
   gzip +49.6% 的同一次，文件数 +193）。
2. **抖动怎么判**：**不用判 —— 它不抖**。Turbopack 的 chunk 名**就是内容哈希**，实测同环境
   连续两次构建、乃至 `rm -rf .next` 后的**全冷构建**，215 个 chunk 的**文件名与 sha256
   全部一致**（新增 0 / 消失 0）。唯一会变的是 `.next/static/<BUILD_ID>/` 下那 3 个 manifest
   （随机目录名、合计 gzip 0.5 KB），它们**不在测量面内**（只量 `chunks/`）。

   **第一版口径在这里是错的**（ISSUE #1781 的第二轮实测订正）：它按 **basename** 逐文件对账，
   并声称「唯一的抖动是 BUILD_ID」。实测把这条推翻了两次 —— ① `chunks/` **里也有**名字随
   构建变化的内容（不是 manifest 那三个）；② 更根本的是，**名字不是易抖的旁支信息，它就是
   内容本身**，所以逐文件按名字对账在基线过期时产出的是一串**无法复核的行**：源码动过之后，
   旧名字既不在新产物里、又没有留下可对照的内容，读者拿到的「新增 N 个 / 变大 M 个」
   既推不出「谁真的变大了」、也推不出「哪个只是换了名」。

3. **放哪个基准**：与 `scripts/.file-size-baseline.json` 那批棘轮**同构**，独立一份
   `scripts/gates/.bundle-budget-baseline.json`（头部记 raw / gzip / 文件数三个**实测初值**，
   不是估的）。**基线里另存一份逐文件内容指纹（`name` + `sha256`）——它只服务诊断、
   不参与判定**：判定只看 `gzip` 与 `文件数` 两个总量。这条分工是上面第 2 条的直接后果：
   既然名字就是内容哈希，「按内容对齐」才是唯一能区分「换了名」与「真的变了」的口径，
   而它只有在基线**存了指纹**时才可能成立。

   **基线还要记 `baselineRev`**（`--update` 写入；`check-file-structure.cjs` 那套同名的
   机制已随 R5 棘轮在 ISSUE #1811 下线，**本条这一份是独立实现**、不受影响 ——
   它对账的是「产物读数取自哪一版源码」，见 §12.13.3 的最后两段「留给下一个做按行数
   记账棘轮的人」）：判红时先说出「这批读数取自基线之后的源码还是同一版」——
   实测现场就是这一格漏了会走错路。`086e16a0` 落的那份基线是**诚实读数**，
   之后 `50c1845f` 改了 17 个组件文件、体积真涨 1074 字节；而没有归因时，
   判红那句话只有「涨了 493 字节 gzip」，读者的第一反应必然是「抖动 / 量错了」，
   于是动作落在**压回去**上，而正确动作是「先分清这 1074 字节是不是那次改动想要的」
   （例外流程的第一步）。**四档**输出各有明确写法：`其后本检出上有 N 次提交`（这批读数
   取自基线之后的源码）/ `就是本检出的 HEAD`（上涨来自未提交的改动）/
   `取不到`（压根没记：旧格式基线 / 不在 git 检出里）/ `在本检出里不可达（基线过期 ——
   本仓常态是 squash 合入后那枚分支提交不再有 ref 指向；浅克隆是另一种）`（记了，但那个提交本检出里没有 —— 与「没记」下一步不同，见下条）。
   说清是哪一档，不拿猜测顶替，同 §12.13.3 记的 PR #653 那一条处置口径。

   **第四档不再是一句死话（ISSUE #2082）**：旧形态在这一档只说「无法判断这批读数与基线之间
   源码动过几次」，然后把下一步推回「先分清这点体积该不该认」—— 而那一步需要的正是它刚说拿不到的
   东西。现在这一档**改走基线里另一个实测值 `generatedAt`**：`commitsSinceDateTouchingSource()`
   数主干上其后动过 `src/` 的提交，并把最近几笔的标题一起打出来（现场：
   `改按基线日期 2026-10-17 归因：src/ 侧其后有 11 次主干提交` —— 排在最前的正是
   `44e45fdc 懒加载分块空闲预热`、`55aa5aac 新增全局队列事件通道` 那几笔往客户端加代码的合并）。
   三条边界：**① 数出来是 0 也要报 0** 并说清「那么这笔上涨**不是**基线之后的源码换来的」——
   0 是一条结论，不是量不到；**② 日期本身不可信**（缺 `generatedAt` / 形状不合法 / git 不可用）
   时明说「判断不了」，不编一个数顶上去；**③ 这一档补的是归因，不是判决** —— 红照旧红，
   `别直接 --update 重记` 那句一字不松。判据是 `tests/check-bundle-budget.test.ts` 的四条
   （有数 / 数是 0 / 日期不可信 / 锚点那半），各带反向复算。

   **「就是本检出的 HEAD」这一格还要再问一句「HEAD 是不是合并提交」**（`headIsMergeCommit()`，
   `git rev-list --parents -n 1 HEAD`，取不到回 `null`、不与「只有一个父」合并成一句）：
   合并提交是**两侧祖先里都没有**的提交，索引里那份基线记的是「合并前某一侧」的读数，
   而产物是合并后源码的输出 —— 两者本就不可比，此时再套「取自未提交的改动」那句话，
   就是把「量不出」写成了一句有依据样子的结论。所以第三档拆两支：HEAD 是合并提交 ⇒
   说清「记的是合并前某一侧的读数，别拿这一档判谁涨了」，并给动作「在合并后的完整产物链上
   重跑 `--update`，读数与归因同时才可信」；判不出 ⇒ 说「判断不出 HEAD 是不是合并提交」。
   这条不是纸面约定：解冲突时取一侧的基线是**最常见**的合并形态，而它在旧输出里
   恰好长得像「你还有未提交的改动」（§11.23.6 的立案现场同一族）。判据是
   `tests/check-bundle-budget.test.ts` 的真合并用例（侧枝 + `--no-ff`）：输出必须出现
   「HEAD 是合并提交」、**不许**出现「未提交的改动」。两处 git 调用的 `cwd` 也显式钉到
   仓库根 —— 否则判据被从别的目录起起来时，读的是**另一个仓库**的 HEAD。

   **诊断那一档的「新增内容」只在两侧产物形状相同（同一条 `pnpm build` 链、同一天）时
   才有解读价值**（PR #1988 的现场）：`新增内容` 的判据是「指纹在基线里找不到」，于是
   **任何**让整体产物换一批 chunk 的改动都会被读成几十个「新增」—— 它分得清「这份字节
   变没变」，分不清「多出来的是新功能还是一份重排」。现场两次数（PR #1988）：
   `next build` 单独跑一次是 **79 个新增 / 最大 103.7 KB**，同一源码走完整条 `pnpm build`
   之后是 **7 个**；而那 7 个与**干净 master 上同一条链**的读数按内容对齐后是
   **+1297 B gzip / 0 文件，7 换 7 逐个一一对应**（最大一对 `+97 B`），全部来自 PR 自己
   那 12 个文件的几字节抖动，没有一笔可回收的体积。所以这一档**回 0 不是「没问题」的证
   据**：「读数的分母来自哪条命令、哪一版源码」必须先答，否则那几十个「新增」会把人推向
   「先压回去」这条错路。半条链（只跑了 `next build`）留下的 `.next` 在诊断上就是
   「与全链产物对不上口径」，此时那一段诊断不构成证据。

   **--update 取不到修订号就拒绝写盘**（PR #1988）：上面三档里「取不到」是给**读者**的
   说明，但写盘那一侧不许产出这种基线 —— `headRev()` 在非 git 检出里返回 `null`，写出来的
   就是 `baselineRev: null`，此后每一次判红都只说「取不到」，归因这一档**永久失效**而没人
   报错。本仓就踩过：master 上那份基线（生成于 2026-10-15、修订号 `b6c3c353`）记的是一个
   检出里根本不存在的提交，于是「基线是否过期」从此只能猜。判据落在
   `tests/check-bundle-budget.test.ts` 的两条反面用例上：非 git 检出退 1 且一个字没落盘，
   真 git 检出落盘的 `baselineRev` 必须是 40 位十六进制。

   **而「形状合法」不够 —— 锚点要落在主干可达的那一枚**（ISSUE #2082 是 #1988 的另一半）：
   #1988 挡住的是 `baselineRev: null`，可 master 上那份基线记的是 `0a618c1c` ——
   **形状完全合法、却在任何一次主干检出上都查不到**。成因不是浅克隆，是本仓的 squash 合并：
   记录那一刻 HEAD 是**分支提交**，PR 合入后没有 ref 指向它，`git gc` 之后一律消失。
   于是那条归因通道在**每一次判红上**都失效，而账面全绿、没人报错 —— 比 #1988 那一半更安静。
   现在的规则（`trunkReachableRev()`）：`--update` 落 `merge-base HEAD origin/master`
   （主干上的提交，squash 之后仍在场），问不到主干（没有这个 ref / 不在 git 检出里）才退回 HEAD，
   **且把用的是哪一枚连同为什么打在输出里** —— 两种锚点的失效方向不同，不写出来就只能事后猜。
   用例两条：夹具里把 `origin/master` 摆在 seed 上、分支再走一步，`--update` 必须落 seed 那枚
   而不是 HEAD；没有主干 ref 时必须退回 HEAD 并打出「这一枚在 squash 合入后多半不可达」。

   **`raw` 量、打、但不判**：`gzip` 才是「用户要下载多少」，raw 是磁盘/内存形态。两者会
   分叉（往 chunk 末尾塞可压缩冗余：raw 明显涨、gzip 几乎不动），拿 raw 判红只会制造误报。

4. **新依赖怎么算**：预算是**棘轮**（只许降不许升），加一个大依赖会当场红 —— 这是想要的
   （正是防劣化）。**例外流程**见下一条。

**逐文件账降级为诊断**（口径订正的落点）：判定只看两个总量，逐文件账**没有删** ——
它以 `sha256` 对齐后进 `--report` 与判红时的输出，分四类：**同内容换名**（指纹相同、
名字不同 ⇒ **不计变化**）、**新增内容**（指纹在基线里找不到）、**消失内容**（基线里那一块
既无同内容现块、也无同名现块）、**同名且变大**（名字恰好没变、能直接点名到文件）。
基线若是旧格式（没指纹），诊断这一段会**明确打出它为什么缺**
（而不是静默换口径 —— 那会让读者拿两种语义的账互相印证）。

⚠️ **「新增内容」是一个混装袋，不许单独打印**（ISSUE #2141）：老块内容涨几十字节就会换哈希，
于是同一块在账上同时是「新增 1」与「消失 1」——只报前一半时，一笔 **44 B** 的小改在屏幕上
长得像新增了 30 KB（现场：总差 `+45 B` 被打成「新增内容 2 个，最大的 30.6 KB」，而配对的
两条消失是 31250 B 与 877 B —— 两边合计都是 31.4 KB，差的正是那 45 B）。所以两份输出（判红那一档与 `--update` / `--report` 那一档）**共用 `deltaLines()` 一处实现**，
必须并排给出**消失合计与净差**；至于「哪块变成哪块」这种身份配对，**不由体积猜** ——
要认定就得读块内的模块路径（本轮就是这么定到 `f5f9e05e` 的），判据不假装知道它。

**例外流程**（ISSUE 第 4 问，必须写清否则第一次撞上就会被当成「挡住正常需求」而放宽掉）：

- 判据红了先读它是**总量上升**还是**文件数上升**（两档读数都在输出里）；
- 再读诊断那几行：**先看「并排净差」那一行，再看名字**。诊断按内容指纹对齐，「同内容换名」
  那一类**不计变化**；而「新增内容」是混装袋（内容小改也会落进去），所以它必须与「消失」并排、
  并给出净差 —— 判「涨了多少」读净差，读那个最大的块名只会吓自己一跳（见上一条）。
  **基线的 `generatedAt` 也要看** ——
  一份几天前的基线在源码动过之后报红，先想「这涨是不是就是那几次改动换来的」，
  而不是当抖动放过去（实测过这一幕：涨的 1074 字节正好来自那几天合的组件改动）；
- 若确认这个体积值得，在 **PR 里贴 before/after 两档读数 + 说明为什么值这个体积**，
  带 `--allow-increase` 重跑 `--update`（**不许**默默 `--update` 放水：
  不带 `--allow-increase` 时 `--update` 会**拒绝抬高**，与 `check-void-floats.cjs` 那批仍在棘轮车道的判据同口径）。

  **签字的人是「带它合入的那条 PR」**（ISSUE #2149 订正）。这一句原先写的是「由评审确认后」，
  而「确认后」在实践里等于「等一个不认为这账是自己的路过」：六天内实到四笔 ——
  #1988（+1.3 KB，10-17）/ #2082（+543 B，10-21）/ #2132（+539 B，10-22 上午）/
  #2149（+41 B，10-22 下午）—— **没有一笔是造成它的那条 PR 认的**，全部挂在主干上等下一次构建。
  代价不是「多写一句话」：每笔都要有人重做一遍「一次完整 `pnpm build` + 一次逐文件对账 +
  一个专门 PR」，而挂着的那段时间里 `每日生产构建` **之后的四格一天没有读数**
  （ESLint / 浏览器安装 / 全量 E2E / 全量单测，其中两格的**唯一执行者**就在这条上，§13.5.21）
  —— 这与 §13.5.4 存在的理由正好相反：一条防劣化的判据，成了四格出勤的堵头。
  为什么落在造成它的那条 PR：只有那里同时有这三样 —— **为什么加了客户端字节**、
  before/after（同一次构建就量得到）、「压回去」这条路还来不来得及（还没合）。
  ⚠️ 触发面过去写成「加依赖」（ISSUE #1781 那一版想到的只有它），而这四笔**全是代码增量**：
  把 `as` / `as unknown as` 换成服务端与客户端**共用**的运行时 schema（台账 E4 那条线），
  而「共用」在这里必然意味着它被打进客户端。那句窄写法让每个人都不觉得这条流程是自己的。

- **不是你的账：立案，别替别人签。** 判红那一档会打 `其后本检出上有 N 次提交`（#2082 那条归因通道）
  —— 若那些提交**都已进主干、且没有一笔在你这条线上**，这是上一批人留下的账，不是你造成的。
  替别人签字的代价是**这笔体积的来源从此不可追**（签的人不知道它换来了什么），而那正是这条流程
  唯一在防的东西。这一档退回原形态：立案（写清哪几笔、净差多少、它挡住哪些格），由单子拍板认账。
  ⚠️ 这条订正的**执行者是判红那句话本身**（它的红话现在写着「谁签」与「这笔是不是你的」），
  **不新增启发式扫描器** —— 「哪笔改动动了客户端可达图、加了多少字节」没有便宜的可靠量法，
  写一个只会多一条会静默失效的清单（§12.18 / 硬规则 24）。便宜的独立读数已有：单跑口
  `api_trigger_build`（§13.5.23），但它**不改本地账** —— 认那一次 `--update` 读的是本地产物。
- **开发期暂撤两条总量判据**（2026-10-29 业主口径，ISSUE #2634）：上面那档「不是你的账」走到
  极端形态时，判据会反过来吃掉它要保护的证据 —— `每日生产构建` 因 `gzip +17.4 KB / chunk +1`
  恒红（基线 `dd8d4647`，其后 35 次**全部已进主干**的提交，没有一笔有 before/after 与
  「值这个体积」那句话），于是 `每日单元测试` / `每日全量E2E` / `每日 ESLint 零警告` /
  `每日浏览器安装` 四格一起 `skipped`。此刻这条判据的**信号价值低于它挡掉的出勤价值**，
  所以停它的**执行**，不停它的**量具**：

  | 停掉的                                                             | 没停的                                                                                                                                                                                  |
  | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `gzip 总量上升`、`chunk 文件数上升` 两条**参与判定**（默认档退 0） | 三条结构量的测量、逐文件指纹诊断、`其后 N 次提交` 那套归因，一句没少打                                                                                                                  |
  | ——                                                                 | **`--update` 的拒涨棘轮一条没动**（抬高仍要显式 `--allow-increase`），基线仍停在 `224 / 2196.3 KB` ⇒ 恢复那天，开发期累计的涨幅一次性摆在同一个对照物前面，不会被「边涨边重记基线」抹平 |
  | ——                                                                 | 撤档这件事**每次运行都念**：默认档在 stdout 打「这一格今天没判」+ 恢复方式（`TOTALS_ENFORCED` 改回 `true`）+ 自查口（`--enforce-totals`）；那句 `✓ 在预算内` 在这一档**不会出现**       |

  ⚠️ 两个形状上的讲究，都是为了让这次撤档不变成永久豁免：① **判决行走 stdout** —— 退 0 的判据
  在很多消费者那里只转述 stdout（`quality-gate.mjs` 的绿档、门禁自测夹具都是这个形状），
  「今天没判」要是只落 stderr，就会被读成「它绿了，所以没东西可看」（硬规则 27 那句
  「效应不许只转述自己的 stdout」）；② **恢复能力用同一把判据、不另立第二套** ——
  `--enforce-totals` 走的是同一段判定代码，判据里因此留下一组「同一份读数，默认档退 0、
  硬档退 1」的成对断言，撤与不撤都能被验出牙齿（`tests/check-bundle-budget.test.ts`
  「开发期暂撤」那一组四条；把常量改回 `true` 那天其中两条会红，那是设计的一部分 ——
  恢复的人必须带着读数决定删掉还是改翻它们，而不是顺手留着一条长期判据焊死一次口径变更）。

- 否则先把它压回去（拆动态 import / 回到 PR #1778 那条「重依赖入口静态图」的修法）。

**与 `pnpm analyze` 的分工**：那份走 Next 16 内置 Turbopack 分析器（`next analyze`，
#2538 起；曾用挂在 webpack 上的 `@next/bundle-analyzer`，已删）生成可视化报告给人看；
本判据是**机器判定档**、量**默认 Turbopack 链**的产物 —— 两者如今同链，但分工不混：
分析器回答「字节在哪儿、谁贡献的」，本判据回答「超没超、棘轮放不放」。

**读数写进 CI 摘要（ISSUE #5391）：加的是可见性，不是第二把尺**。判据的量（`pnpm check:bundle`
/ `pnpm build` 收尾）早已存在，缺的是「平台侧一眼看得见涨了多少」。`check-bundle-budget.cjs
--summary` 是**纯读数档**：恒退 0、不判定、不改基线，把三行写进 `$GITHUB_STEP_SUMMARY`（有则写，
本地 / CNB 无此变量则只打日志）——① 总量净差（当前 / 基线）；② **启动关键 chunk 分组**；
③ 判据当前档位。它在 GA `daily.yml` 里紧接「生产构建」之后跑（`if: always()`，吃同一份 `.next`），
**不进 PR 红灯**：口径同 #4876 的 E2E 分档与 #2634 的总量暂撤 —— 红不红仍由判据默认档回答，
这一格只把读数摆到界面上。启动组的口径是 `build-manifest.json` 的 `rootMainFiles` +
`polyfillFiles`（实测 5 个，是所有页面 bootstrap 必载的那一批），**按 manifest 声明取、不按文件名猜**
—— chunk 名是内容哈希，猜名字的判据会在下次构建静默读空。量具从判据注入给摘要模块
（同一把尺，§12.12 不造孪生）；读不出就如实说读不出，不拿总量冒充分组。档位行必须念出
「暂撤 / 没判」，不许在摘要里长得像「已在预算内」（§13.5.25）。ISSUE 点名的 `size-limit`
/ `@lhci/cli` 不引入：本仓判据覆盖分组预算与棘轮例外流程，第三人量具只会多一条会漂的账
（§12.18 / 硬规则 24）；Lighthouse 那一档已由 `e2e/runtime-budget.spec.ts` 搭每日全量 E2E
落地（§11.8.1），不另起一条。

**bundle 体积预算的右半边：页面级运行时读数**（ISSUE #1781 的另一半 / §11.8.1）

体积预算判的是**首屏要下载多少**，运行时断言判的是**下载完之后跑得多快** —— 两者无
替换关系（实测：客户端同步循环让 `loadEventEnd` 稳态 `min` 从 318 抬到 349ms，而 bundle
一个字节没变）。它的落点**不是新开一档**，而是搭「全量 e2e」那班车
（`e2e/runtime-budget.spec.ts`）：运行时断言要起 webServer + 浏览器，与全量 e2e 是同一笔
开销，另开一条同形状的账正是 §12.12 / §12.18 要拦的。于是它天然被「每档都有主」那条判据
守着，**不新增档、不新增账、不新增 `pnpm` 入口**。

**不进 pre-commit** 这条比上面那条 bundle 预算更硬：它比 `next build` 还贵，且冷启动抖幅
会直接变成提交时的随机红（实测形态见 §11.8.1 的斜坡那一栏）。取数口径、阈值来源与边界
（它只抓主线程侧、抓不到 SSR）全在 §11.8.1，本节不重述。

这张表里**原本还有一行**「canonical 候选 → `@` 跑 `tw4-canonical-report.mjs`」，
随 ISSUE #1451 摘掉：它们不再靠「人记得跑」，而是各带 `--check` 判定档，并登记在
`scripts/gates/.gate-executor-ledger.json` 的按需召唤台账里 —— **「按需」从此是有判据的**
（详见 §13.5.12），不再是一句谁都能忘的人为提醒。判定档的形态在 ISSUE #1811 的 tw4 项
里又收了一步：从「基线 `total: 0` 的棘轮」翻成**硬闸**（删基线、删 `--update`，
`--check` 命中即退 1）。`tw4-spacing-canonical` 再多走一步（ISSUE #5742）：它的
`--check --staged` 形态已接进 **D0**，因为「这一次提交自己写进来的那行 px」是本次
提交的形态、且只花秒级；全量面仍按需召唤。

**在册 ≠ 出勤：`pnpm check:daily-attendance`**（ISSUE #2114 出路 1）

上面那句「这一档是 X 的唯一执行者」此前只被**在册**那一半守着 —— `no-platform-ci-config`
数的是格名在不在每日清单里。而 2026-10-18 → 10-22 那**五派发零跑完**（两次没落到这台机、
一次被 8640s 墙钟掐成 error、一次被同一把锁取消、一次睡满 3.0h）期间**账面全绿**：
`FRESHNESS_TRACKS[*].ciStage` 非空 ⇒ 本地 D0 那层「今天必须有凭证」整层跳过，
而被跳过的理由是「平台会跑」—— 那句话当时没有人判。

补上的这一档答的是同一个问题的另一半：

- **判什么**：窗口内（默认 36h = 每天一次 + 半天余量，吃得下实测存在的延迟补派）
  最近一次**每日那一档的派发**在不在、跑成了哪一档。当前每日定时执行者是 GA
  `.github/workflows/daily.yml`（`schedule` + `workflow_dispatch` 两条口跑同一份清单），
  `pnpm check:daily-attendance` **GA 取数面优先**：认 `daily.yml` 的 run（不认具体钟点），
  `conclusion` 整跑绿/红；**CNB 侧作为历史窗口保留**：`crontab:` 前缀 + CNB 两条手点 / API 派发口
  收候选，再按**流水线名**认档（名单是 `DAILY_LANE_PIPELINES`，与 `GA_TRIGGER_TARGETS`
  派发到 `daily.yml` 的两个触发口由 `tests/no-platform-ci-config.test.ts` 双向对账；
  每日格 ⇄ GA step 名单对账 `DAILY_GATE_EXECUTORS`，本机 `.cnb.yml` 不再登记每日清单、不挂 `crontab`）。
  `no-platform-ci-config` 判在册，`check-daily-attendance` 判出勤，**在册 ≠ 出勤**；
  `check-daily-attendance` 既读 GA `daily.yml` run 也读 CNB 历史，不只认 CNB 构建列表；
  **让开的别档要念在证据行里**，不是 `continue` 掉 —— 读数里只剩一条而窗口里有两条，
  与没有读数等价；
- **不判什么**：清单全不全（还是 `no-platform-ci-config` 的活）、这一跑红在哪
  （逐格判定整个复用 `ci-build-readout.mjs` 的 `classifyBuildOutcome()`，
  不在这里写第二份格级判定 —— 那是 §12.12 的孪生）；
- **三态退码**：`0` 出勤 / `1` 缺勤（真失败，或窗口内压根没有派发）/
  **`2` 没结论、没跑到，或取不到读数**。「被取消」与「拿不到测量」都落 2：
  说成红就是替平台编一个不存在的产物问题（`ci-build-readout.mjs` 那条口径同），
  而并进绿更是直接把这条判据变成会说谎的那一种；
- **取数盖不住窗口就不判**（ISSUE #2392）：翻页翻到最早一条早于窗口地平线才停（撞页数上界
  或中途取不到 ⇒ 落 **2**，不是 1）。那一格 `1` 的主语是「它没跑」，而这里知道的是
  「我没取到」—— 把后者写成前者，账上就多出一条谁也查不出来的假缺勤（实测忙的一天里
  「拿最近 60 条」只回到约 7.5 小时，连自己声明的 36h 都盖不住）。在线档每次念一行
  「取数覆盖自证：N 页 / 最早一条 <时刻>」，`--from` 那份念「离线档不证明覆盖」
  （谁取的列表谁负责）；
- **网络只在被要求时发生**：判据自身不做网络请求（§13.10 之外另见 §13.5.13 那句
  「`git fetch` 是人的动作」）。`--from <JSON>` 那一档是给「已经取回一份读数」的场景
  （也是用例的执行面）：**列表那份没有逐格读数 ⇒ 只能落 2**，一份没有 `event` /
  `createTime` 的详情也落 2 —— 凑形状判出勤是这条判据最不该犯的错。
  登记在 `quality-gate.mjs` 的 `GATES.dailyAttendance`（`run: false`）并在
  `scripts/gates/.on-demand-duties.json` 补一行（`fact.kind = gate-not-in-all`）—— 理由与
  「谁在什么时候跑」都在那两处；**不**登记进 `scripts/gates/.gate-executor-ledger.json`
  的 `onDemand`，因为台账那条口径是「**没有任何执行者**、只能人手召唤」，而这一档在
  `check:all` 的注册表里有名字（判据 `check-gate-executors.cjs` 会当场指出两边的不符）。

⚠️ **它的先天限制要一起留着**：*睡过去的那一次*不会有任何执行者去判 —— 那一跑根本没落地，
本地判据只能在下一次有人跑它时把「已经 N 小时没有绿过」读出来。所以这条把「缺勤」变成可失败的
事实，**不**等于睡眠那一半被处置完（那一半要么落到电源侧 `powercfg`，要么落到节点唤醒后自报，
见 #2114 出路 2）。第一次 `0 0` 派发的真读数（2026-10-23 00:00:17，
`cnb-hk7-1k5i5euak`，10 格全 success）跑出来的就是这一档的绿：
`出勤 ✓ … 在 0.8 小时前跑完`。

**同一族的第二个入口：`pnpm check:mirror-attendance`（ISSUE #3046）**

上面那一档问的是「每日那一跑执行了没有」，这一档问的是「**GitHub 那一侧有没有 receiving**」——
双远端（cnb 主）这条线要把一部分格从 cnb 挪去 GitHub Actions，而「能不能挪」的前置不是
「格名在不在清单里」，是「镜像那一跳到底通过没有」。这句话此前没有只读出口：镜像仓是私有的
（匿名 `GET /repos/wuxianyuedu/comfy-app` = 404），唯一的证据躺在 cnb 那一格的日志正文里。

⚠️ **为什么只能从正文认，不能从格状态认**（这是 #3051 换来的一个必然后果，不是实现偷懒）：
那一格自 #3051 起在主列，2026-11-05 起翻成**承重**（摘除 `--readout`，推不出去即退非零、拦合）。
但承重只改了「退码归谁」，没让 `status` 变成可读的形状 —— 它只回答「退没退非零」，而七类形状
仍然只有正文里那一行才分得出来。下面这条读数就是它还是读数档时的现场：实测
`cnb-vj3-1k6ddf69d` 那一格写的是 `status=success`，正文却是
`推送失败（exit 128）：schannel: server closed abruptly`。拿 status 判出勤会把「推不通」念成「天天出勤」。

- **判什么**：窗口内（默认 24h）PR 那些跑里，`GitHub 镜像同步` 这一格有没有至少一次
  「已推 · 已派发」；没有的话各是什么形状。形状是**七类**、各有自己的下一动作，
  **不许念成同一句**（#3046 记的实测教训：TCP 连不上被念成「令牌活不活」，人就当真去查令牌）——
  `egress` / `repo-missing` / `token-scope` / `push-failed`（含 Schannel 断流这一形）/
  `dispatch-rejected` / `missing-prereq` / `no-cell`（这一跑里根本没有这一格 ⇒ 前移未生效
  或不是 PR 档，**不算缺勤**）/ `unreadable`（格子找到而正文取不到 ⇒ 也不构成「它没跑」的证据）；
- **不判什么**：GitHub 那侧的 workflow 跑成什么 —— 那要令牌与仓库侧读权，本仓够不着，
  归「按同一笔 sha 回读判决」那一单（#3051 期望第 3 条：那一步之后这一格才翻成 fail-closed）；
- **三态退码**与取数纪律逐字沿用上面那一档：`0` 出勤 / `1` 缺勤 / **`2` 没结论**
  （列表取不到、窗口没盖满、一格正文都没取到 —— 退 2 不算绿也不算红）；覆盖自证照念
  「N 页 / 最早一条 <时刻>」；逐格判定与取数全部复用 `ci-build-readout.mjs` 那一份
  （`classifyBuildOutcome` / `findStageMatches` / `fetchStageDetail`），这里不写第二份；
- **什么时候跑**：决定「从 `COMFYAPP_CI_GATES` 摘哪一格」之前一次，通道形状每变一次之后一次
  （业主口径 2026-11-02：先打通通道 + 建回读格，再摘格 —— **在此之前 GATES 里的名字一个不许摘**）。
  第一次真读数里带出一条**要一起记的教训**：默认 `--limit 3` 那一跑念的是
  `缺勤 ✗ 窗口 48h 内 2 跑有这一格、零次推成（egress×1、push-failed×1、no-cell×1）`
  （覆盖自证「8 页 / 480 条 · 最早 2026-10-30T15:30:03Z」），而把面放到 4 跑就撞到
  `cnb-8uu-1k6dbf7oc` 那句「已推 · 已派发」——**那句「零次推成」是取数面比结论窄造出来的假缺勤**
  （#2392 那一族在一个新入口上当场复发）。于是默认放到 8 跑，headline 的主语也从「窗口内」改成
  「最近读的 N 跑」并明写「未逐跑读 M 跑」。现在的默认读数（24h、读 8 跑）：
  `出勤 ✓ 最近读的 8 跑里 1/6 跑「已推 · 已派发」（最近：cnb-8uu-1k6dbf7oc）· 窗口 24h 内共 189 跑`，
  形状分布 `egress×1 / push-failed×3 / token-scope×1 / no-cell×2` —— 即通道**至少真通过过一次**，
  失败是间歇的，断点会在写那一跳（Schannel）或更早的出网层；「摘格」的前置仍不成立。
- 登记同样两处：`quality-gate.mjs` 的 `GATES.mirrorAttendance`（`run: false`）+
  `.on-demand-duties.json` 的 `mirror-attendance` 行（`fact.kind = gate-not-in-all`），
  理由与「谁在什么时候跑」在那两处；也**不**进 `.gate-executor-ledger.json` 的 `onDemand`
  （那条口径是「没有任何执行者」，而它在 `check:all` 注册表里有名字）。

这张表里**原本还有一行**「R5 行数棘轮 → `@` 跑 `check-file-structure.cjs --strict`」，随
ISSUE #1404 摘掉：基线 `total: 0`（那句「本地保持只提醒」的前提「挂着 11 个存量」不再成立）之后，
带 `--strict` 的这一档就写在 pre-commit 的 D 组「文件结构硬规则(R1-R12，R5 硬闸)」里，
每次提交都执行 —— **不再需要召唤**（13.5 的清单同步改了这一行）。

**边界（不要做过头）**：

- **这不是把门禁从本地搬回平台**：两处**都要**（#1959 起）。本地钩子管「提交那一刻」，
  平台侧管「PR 上的全量」，按需召唤管「机器答不了的定性」。三者覆盖面不同，
  不是同一份判据的三个副本。
- **不要把「按需召唤专属」的那些写成流水线步骤**：`tw4-*`、bundle 体积预算这类
  起引擎 / 要一次完整构建才有结论的档，代价判据没过（见本节下面的表），
  写进 `.cnb.yml` 只会让每次 PR 都多花那几个钟头；它们该在的地方是本节的按需档。
- **不要把「节流」当理由**：`pull_request` / `push` 类事件是**无条件执行**的，
  「每天只跑一次」这种节流平台也不支持（无「今天跑过就跳过」的判据）。
  #623 时代这条是用来劝退「把配置贴回去」的；今天它是用来劝退
  「贴回去之后再想办法少跑几次」—— 后者的复杂度换不来任何东西。
- **不要在自动触发的流水线里 `@` NPC**：`@` 是**人的动作**。把它写进流水线
  等于按事件触发，而且判据（NPC 说得对不对）本来就不可机器复核。

#### 13.5.5 生成态文档与源同步（**已退役，#3586**；以下为沿革留档）

> ⚠️ **本档自 #3586 起整档退役，以下全部是历史沿革，不是现行口径。**
> `docs/generated/**` 退出入库产物（`.gitignore` 的 `/docs/generated/`）：仓库只维护
> 编辑态文档源，谁需要带真实值的原文谁本地 `pnpm doc:render` 自己生成自己看。
> 随它一同撤掉的执行者：平台侧「生成态文档与源同步」（GA `master-gate.yml` 的
> `--check --autofix` step）、`ci-autofix-duties` / `ci-incremental-gates` 两条登记、
> 本地 D0 的「文档源 ⇄ 生成态镜像同批」（`check-doc-mirror-pairing.cjs` 及其自测）。
> **现行口径只有两条**：`pnpm doc:check`（编辑态引用与权威源一致，GA 每笔 master
> push 跑）与本地 `pnpm doc:render`（纯生成入口，不进任何门禁）；总纲见 AGENTS 硬规则 7。
> 本节保留下来，是为了那几类失效形态（「自动修 + 再判」让陈旧隐形、配对判据的
> 执行者不在漏做的那个人身上、`--only` 与全量档的分工）不再被第二次重新发明。

`docs/generated/**` **曾是**提交进 git 的原文文档（把 `{{…}}` 占位符替换成真实值，供直接
阅读），由 `pnpm doc:render` 从编辑态重渲染。**读者看的是它，而它此前没有任何判据**：
改了编辑文档却忘了重渲染，生成物就静默过期 —— 实测 5 份落后于源、缺整节内容
（如 `12-代码组织与文件结构.md` 的 §12.4.6），而这类差异在 `pnpm doc:check` 眼里是
「编辑态文档一切正确」，两个判据管的不是同一件事。

判据 2026-10-16 起从 `.githooks/pre-commit` 的 D 组挪到平台侧（§13.5.17），2026-10-19
起跑在聚合执行者 `重档静态判据` 的条目里（`scripts/ci/ci-heavy-gates.mjs`），与写入模式
**共用同一份「源 → 生成物」计算**（`scripts/docs/render-doc-placeholders.cjs` 的
`renderDocContent()`，只比对不写入）。

报三个方向 —— 少报任何一个，漏掉的那类都会静默留在产物目录里：

| 方向     | 含义                                 | 典型来因                         |
| -------- | ------------------------------------ | -------------------------------- |
| **落后** | 生成物 ≠ 用当前源渲染出的内容        | 改了编辑文档却没重渲染（最常见） |
| **缺失** | 源在 `SCOPED_DOCS` 里、生成物不存在  | 新登记文档忘了生成               |
| **多余** | 生成物在、对应源已不在 `SCOPED_DOCS` | 源被删 / 改名后留下的孤儿        |

修法：`pnpm run doc:render -- --only <这次动过的那几份源>`，把**自己那几份**镜像一并提交
（不要手改生成物）。比对前把换行归一到 LF —— 这条判据问的是「内容是否一致」，行尾由
`.gitattributes` 与 §13.7 负责，两件事不混在一处。

**`--only` 与无参全量档的分工是口径，不是便利**（ISSUE #2527）：写入档**无条件**重生成
`SCOPED_DOCS` 全部 38 份 —— 于是「按 D0 那格的要求带上自己那份镜像」这个动作，会顺带把
**别人留在 HEAD 上的陈旧镜像**一起改脏进自己这批。实测一例：改 1 份规范，`git diff --stat
docs/generated` 里另一份镜像带出 **126 行整表重排**（一个字节都不是我的内容），处置是
`git checkout --` 退回那一份、只提交自己那份。两个方向各自要有出口，别混成一个：

| 想问的问题                         | 用哪一条                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------- |
| 「我这批该写哪几份」               | `pnpm run doc:render -- --only docs/standards/x.md[,…]`（认不出的名字退 1） |
| 「全量现在漂了谁」（**只判不写**） | `pnpm run doc:render -- --check`                                            |

判据本体没有第二条：`--only` 就是 `writeAll()` 少写几份，`--check` 的名单与报告一个字没改
（§12.18 复用优先 —— 为「少带点噪音」再写一份比对器，得到的就是两处迟早各漂一份）。
回归见 `tests/check-doc-references.test.ts` 的「doc:render 的 scoped 档」三格：
只写点名那份、别人的漂移**逐字不动**、认不出的名字一份都不写。

另一处不对称也写在这里，免得被读成「CI 说绿就是没漂」：平台那一格跑
`--check --autofix`（**先就地重渲染、再判**），所以「镜像在 HEAD 上已经陈旧」这件事在平台
读数里**从不出现** —— 与 `docs/api/**` 那一格在 #2231 里改掉判据对象的原因是同一个形状
（「自动修 + 再判」正是让陈旧隐形的那一格）。差别只在于 `docs/generated/**` 仍进 git、
因而「谁落后」还有人能答（就是上面那条 `--check`），而这一格不换执行者、只补上面那张表。

**但它有一个半边回到了本地，而且必须回到本地**：`check-doc-mirror-pairing.cjs`
（钩子步骤标签 `文档源 ⇄ 生成态镜像同批`，D0 形态档）判的不是「内容一不一致」，
而是「**这次提交有没有把镜像带上**」这一件提交的形态。理由在那一格的执行方式：
平台跑的是 `--check --autofix` —— 它**就地修好再判**，所以「改了源、没带镜像」
在平台的读数里从不出现；唯一还照得出它的，是 `受影响用例` 那格里
`tests/check-doc-references.test.ts` 的「绿的时候不多写」，而那一格按增量面命中，
于是红总落在**下一个动文档面的人**身上（实测 2026-10-21 一天内三次，每次吃掉一次
CI 往返，且红话指着那个人根本没碰过的文件 —— 与 §13.6.2 那句「报错指向的文件你
根本没碰过」同一族，只是这次的根因不是硬闸落进主干，而是一条判据的**执行者不在
漏做的那个人身上**）。
成本口径：它不读任何文档内容，一次 `git diff --cached --name-only -z` 加一次集合比对，
实测 0.28s（含 node 启动），与 D0 里那两条 CHANGELOG 判据同量级；「源 → 镜像」那条映射
也不另写一遍，取 `scripts/docs/doc-facts.cjs` 的 `generatedPathFor()`（渲染器同一个函数）。
自测：`tests/check-doc-mirror-pairing.test.ts` —— 八个方向（漏带 ⇒ 拦且点名那一对、
同批 ⇒ 放行、只改镜像 ⇒ 不判、不在 `SCOPED_DOCS` 里 ⇒ 不判、删源 ⇒ 同样要同批、
暂存为空 ⇒ 说「没有可判」而不是「已通过」、**空索引 + 说出来的意图** ⇒ 正面按 0 收、
**意图旗标在场而索引非空** ⇒ 当场念「作废」并照正常档判）
加两条接线（钩子里有这一步；映射只有一处）。

**空索引有两种来路，所以这条不猜**（ISSUE #2354）：「忘了 `git add`」与「刻意要一笔空提交」
在索引上**逐字同形**，而后者是 `pnpm ship --rerun-ci` 的全部机制 —— 平台侧没有 PR 重跑入口
（`cnb build` 只有 `start-build` / `stop-build`，`--event` 只认 `api_trigger` 前缀），
红了的 PR 要再跑一次只能重新推一笔。原先这里写着「`git commit` 不许空提交 ⇒ 本地这一跳的
暂存集永远非空」—— 那句是错的（`--allow-empty` 存在），而它的后果是这个入口从写下那天起
没走过一次。现在只认**说出来的意图**：旗标 `COMFY_INTENTIONAL_EMPTY_COMMIT` 由那一格自己带，
口径与反滥用只在 `scripts/platform/intentional-empty-commit.mjs` 一处，两个消费者（这一步与
「已知基线失败·自证」那一步）共用 ——

- 旗标在场**且**索引真的是空 ⇒ 这两条的问题都**没有对象**（空提交不改任何文件），正面按 `0` 收，
  判据自己把那句话说出口。**但成功路径上看不到它**：钩子对每一步成功只汇成一行
  「入选档位全部通过」，那句判据输出被吞在成功里 —— 所以这件事由**发起方**负责让人看见：
  `ship` 那一格在回执里点名「这一跳带了 `COMFY_INTENTIONAL_EMPTY_COMMIT`，两步按『没有对象』收」。
  同一族口径见 §11.23（声明要落在**有读者的那一面**：读者在发起方的屏幕上，句子就该在那儿）；
- 旗标在场而索引**非空** ⇒ 旗标**当场作废**并打印，一切照正常判决面判 —— 它不是
  `--no-verify` 的第二形态（那条是硬规则 7 禁的），也不给「改了源没带镜像」开任何口子；
- 旗标不在场 ⇒ 与这个口子存在之前**逐字同形**（默认不放松）。

**同一句里还有半句也是错的，而且它能骗过用例自己**（ISSUE #2344，2026-10-26）：那两条 reason
过去写的是「本地这一跳的暂存集永远非空；**空的那一档只出现在平台上，而平台上没有暂存区**」。
前半句由 #2354 订正过，后半句一直没人碰 —— 而每日那一跑的实测是：**平台上有索引，而且它可以非空**
（上一格 `新鲜度账` 回写失败，把两份**入库的**账本留在里面）。被这句话骗到的地方正是钉它的用例：
`tests/known-failed-stale.test.ts` 那两格当时写 `resolveFace([])`，于是它们判的其实是
「**此刻这台机器的索引是不是空的**」——一个与代码无关的前提，被别人的事故决定 ⇒
`expected true to be false` 那种假红，而同一份树本地隔离复跑全绿。

⇒ 两条口径同时落地：① 这一族的用例**显式交清单**（`--staged` 后面不带名字 = 空清单）或注入
`readStaged`，**不读当场索引**；判决面的输入必须可由调用方交进来，这与
`runGate({ staged, selfTest })` 是同一个取舍 —— 不然「造得出那个现场」就只能在真仓库里污染一台机器。
② 「平台那一格拿不到本次改动面」这句**仍然成立**（那正是 `--base` 存在的理由），
但它从来推不出「平台上没有暂存区」——复述这句话的四处（`known-failed-selftest-gate.mjs` 与
`check-doc-mirror-pairing.cjs` 的 reason 原文、`ci-heavy-gates.mjs` 与
`tests/ci-heavy-gates.test.ts` 的叙述）已按实测一并订正。

同一份口径的取证在 `tests/ship.test.ts`（那一调带没带上旗标 —— 不带就是装饰）、
`tests/check-doc-mirror-pairing.test.ts` 与 `tests/known-failed-stale.test.ts`（三个形状各一条）。

##### 13.5.5.1 同族第二处：API 文档生成与自检（`node scripts/gates/check-docs-api.cjs`）

上一节管的是 `docs/generated/**`（**编辑文档**的渲染产物）。这里管的是另一族：
**TypeDoc 产物** `docs/api/**`（两千多份 HTML/JS），它的源是**代码**。

⚠️ **2026-10-23 订正（ISSUE #2231）：这一节判的东西换了 —— 产物不再进 git。**

⚠️ **2026-11-05 再订正（ISSUE #2537）：执行者从 PR/合并侧降到每日档。** 它不再在 PR 侧
即时判，**最晚次日 01:37 暴露，暴露窗口 ≤24h**；失败走既有 daily 红 build /
`每日失败立案` 同一条通道（见 §13.5.23 末节）。降档的理由是「#2528 型漏判 vs 关键路径
成本」：旧触发面 40%、新面 **98%**（回放同 40 次 master 改动），CI 中位 **40.9s**、
占 140.2s 串行流水线的 **30.6%** —— 每个 PR 都付这笔，只换来「文档站今天能不能生成」。

**它此前为什么是零判据的过期面**（历史，仍然成立）：AGENTS 与主规范 §9 都写着它
「随构建链更新」，而实测**构建链里没有任何一处调用 `pnpm docs`**；
`docs/reference-facts.md` 又把它作为「TypeDoc 自动生成」显式豁免出文档引用核对；
`doc:check` / `doc:render` 只管 `docs/generated/`；钩子也不跑 typedoc。四条理由
叠起来 = 「进 git + 谁都不看」，于是产物停在最开始那两次提交上（`ab12a551` /
`b2c32994`），之后所有 `src/lib/**` 增删都没再重生成。ISSUE #1329 收尾时实测：
**2627 个文件差异**（214 删 / 2229 新增 / 184 改），其中
`docs/api/modules/lib_comfyui_markdown.html` 指向一个**已不存在**的模块，而新域
`src/lib/markdown/**` 的五个模块零产物。

**为什么改成「不进 git」**（ISSUE #2231 的现场）：产物进库就得有人守它，而当时那道
守门的形状是「**先就地重生成、再判一次**」（平台那一格带 `--autofix`）⇒「修好了」与
「本来就对」在读数上完全同形 ⇒「git 里那份是陈旧的」这件事在 CI 上**根本看不见**。
实测：master 上那份产物与源差 **9 处**，而平台那一格**报绿** —— 差别只在于它先把自己
改了一遍。⇒ 处置不是「再补一道不受自动修影响的判据」，而是**把产物从库里搬走**：
`.gitignore` 的 `docs/api/` + `git rm --cached`。没有提交进 git 的产物，就没有「过期」
这回事 ——「源与产物同不同步」这个问题**没有对象**了。

**现在这一格判什么**（三件能答、且答得准的事）：

| 判据         | 问的是什么                                        | 抓什么                                         |
| ------------ | ------------------------------------------------- | ---------------------------------------------- |
| **跑得通**   | typedoc 能不能跑完并**真的写了**产物              | 配置写坏 / 源码让 typedoc 崩 / 退出 0 但没写   |
| **骨架齐全** | 默认主题每一页都引用的那几份在不在 + 有没有模块页 | 渲染器形态变了 / 入口 glob 写错 ⇒ 产物没有内容 |
| **可移植**   | 产物里有没有本机（仓库根）的绝对路径              | 这份副本换台机器就不成立                       |

**为什么没有第四条「覆盖面」**：模块页的**文件名由 doc tag 决定**（`@module`），不是由
路径决定 —— 实测 `src/lib/core/config.ts` 的页面叫 `core_config_—_配置的__类型契约…`，
同一批产物里还有 `comfyui_*` / `collections_*` / `sqlite-pragmas.html` 这些与入口根
不同名的页面 ⇒「每个入口根至少一个落点」这件事**没有可机械判的形状**。硬写一条就是
判据在自己骗自己（假红一出现，所有人立刻学会忽略它）。要判覆盖面就得重做 typedoc 的
命名推导 —— 那是第二份会漂的实现（§12.12 / §12.18）。

**「产物与源脱节」那一族没有被放过，只是换了主人**：

- 「改了什么会让产物变」= **输入面** ⇒ `INPUT_RES` / `INPUT_GLOBS` 供判据自己的 `--staged`
  档与元测试使用（**2026-11-05 起不再喂 PR/合并侧的 `ifModify`**，见上）。那份面由
  `scripts/docs/docs-api-input-closure.mjs` 的 `docsApiTriggerGlobs()` **从 typedoc 的解析根派生**
  （`tsconfig.json` 展开 ∩ git 跟踪文件 → `dir/**` + 根级 `*.<ext>`；ISSUE #2537 ——
  `entryPoints` 只决定渲染哪几页，不是解析面），由
  `tests/docs-api-input-closure.test.ts` 逐文件对账、`tests/ci-incremental-gates.test.ts` 核形态。
- 「产物本身过期」= **不存在了** —— 每一轮生成的副本都是**这一轮**的（typedoc 的
  `cleanOutputDir` 默认开 ⇒ 输出目录先被清空再写，上一轮的孤儿页面不可能留在里面；
  本判据把这条当不变量用，并检查 `typedoc.json` 没有把它关掉）。

**三个实现口径，都不是可有可无的**：

1. **输入面是从解析根派生出来的，不是手抄的**（2026-11-05 起它在每日档、**不带 `ifModify`**、
   每跑必判）。重生成一次是**数十秒级**，所以「谁在什么时候调用它」仍然重要 —— 但不再由改动面
   决定，而是由档位决定。触发面本身 = `docsApiTriggerGlobs()` 从 typedoc 的解析根派生
   （`tsconfig.json` 展开 ∩ git 跟踪 → `dir/**` + 根级 `*.<ext>`；ISSUE #2537 的旧面按
   `entryPoints` 算，`scripts/build/publish-desktop-bundle.mjs` 这类被 tests import 的文件漏在外面
   ⇒ 静默跳格）。派生只服务于判据自己的 `--staged` 档与元测试，**面没有被收窄**。
   单元用例把两条边界都钉住（宽了会拖慢本地、窄了判据白挂），见
   `tests/check-docs-api.test.ts` 与 `tests/ci-incremental-gates.test.ts`。
   ⚠️ **产物面 `docs/api/**` 已不在面里**（2026-10-23）：产物不再进 git ⇒ 它既不在
   变更文件清单里、也不会被谁改坏 ⇒ 留在面里只是白占一行。
2. **重生成这一步按产物判，不按 typedoc 的退出码判**（`scripts/docs/typedoc-run.mjs`，
   `pnpm run docs` 与 `pnpm docs:check` 共用同一份，跨平台动作见规范 §9.5 的
   对照表）。typedoc **写出失败时照样退 0**、日志照样收在
   `[info] html generated at …` 上 —— 现场是「退出码 0 + 说生成了 + 产物一个没更新」
   三件套同时出现，而「跑没跑成功」在当时没有任何一个环节在判。落到本判据里的形状
   更糟：拿一份空的产物去比，仓库里的产物会被**全报成多余**（源已不再产出），
   照那条提示去修就是把 `docs/api` 删掉。所以判据落在产物上 —— 探针文件
   （`index.html`，HTML 渲染器每一次必然重写）的 mtime 早于本次开始时刻 =
   这一轮没写 ⇒ 判失败并**重试**（Windows 上目录里某个文件仍被占用是瞬时失败，
   等 1s / 3s 再试通常就过去了），全部尝试都失败才退非零，并带上 out 目录绝对路径、
   跑前后文件数与探针 mtime（「产物没更新」这种事没有这些数只能靠猜）。
   用例见 `tests/typedoc-run.test.ts`：注入缝把「起了但没写」的现场直接喂进来，
   钉住「会重试」与「救回来算成功」两条（typedoc 冷跑以数十秒计，用例真跑不起；
   那一格现在自己的墙钟见 §13.5.17）。
3. **`--autofix` 不再被接受**（2026-10-23）。产物不进 git ⇒ 没有「自动修完再提交」的
   对象 ⇒ 那一档在 `scripts/ci/ci-autofix-duties.mjs` 的登记表里**被删掉**（自动修名单
   当时只剩 `docs/generated/**` 那一族；#3586 把这一族也摘了，登记表自此为空。
   空表是合法终态，不是「清单被掏空」，反向半判据见 `tests/ci-autofix-duties.test.ts`）。
   撞上 `--autofix` 的调用直接退 1 并说明为什么 ——
   静默忽略一个旗标正是本仓最恨的那族（脚自称与实际不一致）。

**产物面本身的三条口径**：递归收集**不穿符号链接**（同 §7.3 的减法口径）；
「可移植」查的是**仓库根**的两种分隔符形态（Windows 与 POSIX）；「骨架齐全」的那份
清单是默认主题的 `index.tsx` 里**每一页都引用**的那几份（`index.html` /
`assets/style.css` / `assets/main.js` / `assets/icons.js` / `assets/search.js` /
`assets/navigation.js`）—— 缺任何一份 = 渲染器形态变了，读者打开就是坏的。

**本地怎么办**：`pnpm run docs` 生成一份（**只在本机**，`.gitignore` 已经收了它），
`pnpm docs:check` 生成 + 自检。两者都**不是任何一次提交的必经产物** —— 平台侧那一格
自己会生成一份自己用（各跑各的，互不比对）。
⚠️ 入口是 `pnpm run docs` 而不是 `pnpm docs` —— 后者是 pnpm 的内建命令
（`pnpm docs <PACKAGE>`），会抢在脚本前面，typedoc 根本不跑。

**一条容易踩的连带判据**：仓库的 `tsconfig.json` 把 `**/*.cjs` / `**/*.ts` / `**/*.js`
都编进了 program，而 typedoc 用的正是那份 program ⇒ 一个被 `await import` 的 `.mjs`
会**跟着进 typedoc 的类型检查面**，它身上的类型错误会让 typedoc 直接退 3（实测：
`scripts/` 下一批 `.mjs` 有几十处存量类型错误）。现在 `scripts/gates/check-docs-api.cjs`
只 import `scripts/docs/typedoc-run.mjs` 与 `scripts/docs/docs-api-input-closure.mjs` ——
这两个（连同它们的传递依赖）都是类型干净的。

##### 13.5.5.2 这一格怎么修：warning 三类各自的处置（原 #2444 的修法，搬进规范）

上一节定了「判什么」，这一节定「**红了怎么办**」<!-- issue-refs:allow 本节引用反例原文 -->
—— 原来这段只写在一个单里
（`check-docs-api.cjs` 的判红那句一度写「修法见 ISSUE #2444」），而判红的人站在现场， <!-- issue-refs:allow 本行引用反例原文，不是真引用 -->
开不了 tracker 就等于没有修法（ISSUE #6680 治的正是这个形态）。

**为什么 warning 也算红**：这一格最初只按 typedoc 的**退出码**判，而 typedoc 在
`Found 0 errors and 61 warnings` 时**退 0** ⇒ 61 条坏链、61 页「产物里说的是不存在的入参」
既不入账也不拦路。warning 是产物质量的唯一读数，却不承载任何后果 —— 这就是静默漂。
现在按**产物 + warning 计数**判（见 `scripts/docs/typedoc-run.mjs`），有一条就算红。

三类 warning 的处置各不相同，**别混成一种**：

1. **`@param` 与签名漂移**（形如 `The compiler ... parameter "io" is not found` / 参数页讲的是不存在的入参）。
   成因几乎都是**重构后注释没跟着改**：函数从「多个独立入参」改成「一个解构对象」之后，
   JSDoc 里那批 `@param io` / `@param paramMap` 还留着旧形状。
   ⇒ **改注释，不改签名**；顺手把注释语义对回现行参数（不是删光了事 —— 删掉就没有文档了）。
2. **被引用但收不进文档的符号**（形如 `X, defined in …, is referenced by … but is not included in the documentation`）。
   这一类要**逐个定性**，三条出路，按符号的真实身份选：
   - 它本就是公开契约面（被导出的类型/常量的签名引用它）⇒ **导出它**（同 #6542 里 `ReaperGlobal` 那一刀）；
   - 它是内部件、不该出现在文档面上 ⇒ 引用它的那句注释改成不带链接的表述，或把它移出被文档收录的入口；
   - 刻意不进文档 ⇒ 用 typedoc 自己的口径（`ignoreCompilerErrors` 之外的显式排除面）收口，
     **别留一条永久红**。
3. **死链 `{@link X}`**，两种形态，修法不同：
   - `Failed to resolve link to "X"` ⇒ 目标**在解析范围内看不见**。最常见的是**拆文件把注释带过去了**
     （符号留在父模块、注释随代码搬进子模块 ⇒ 子模块看不见它，正是 #6542 里
     `SIZE_RATIO_PRESETS` 那一刀）。⇒ 改成无链接的同形表述；
     **不要为了让链接解析而反向 import 父模块** —— 那会把死链换成模块环。
   - `resolved but not included` ⇒ 目标存在但不在产物面内。补 `externalSymbolLinkMappings`
     或按第 2 类导出，二选一。

**门槛策略与它的取舍**（为什么现在是「有一条就红」而不是记基线数）：本仓对「只降不升」的
存量面有成熟做法（`scripts/gates/.gate-thresholds.json` 那一族，如主题色扫描记基线数），
但这一格的存量在 #6542 之后**已经归零** —— 归零的面用「不许新增」判，比再造一份基线账
少一层腐化面（基线表本身会过期，见 §11.25 对「抬基线」的口径）。**若将来出现必须保留的
存量**，再按 §11.25 建基线条目并写明理由，而不是就地放宽判据。

**本地怎么验**（不必等每日档暴露，窗口 ≤24h 是平台侧的代价，不是你的）：

```text
pnpm docs:check          # = node scripts/gates/check-docs-api.cjs，生成 + 自检（分钟级，全量 typedoc）
pnpm run docs            # 只生成一份到本机 docs/api/（已 gitignore，只在本机）
```

⚠️ 两个已知代价，别误判成「我的改动坏了」：① 全量 typedoc 是分钟级，本机跑要留时间；
② 本机若没有 Linux 侧那套工具链不影响这一格 —— 它只跑 Node。

#### 13.5.6 src 非空断言 `!` 硬闸（`node scripts/gates/check-non-null-assertions.cjs`）

**须为 0**。判据走 TypeScript AST 的 `ts.isNonNullExpression`（不用正则——
正则会把 `!==` / `!x` / 注释里的 `!` 全误伤），扫描 src 下的 .ts/.tsx
非测试文件（测试里 `expect(x!.field)` 是常见形态，`.d.ts` 是类型声明，
一并豁免）。

**为什么不是 eslint `@typescript-eslint/no-non-null-assertion`**：lib 侧 102 处
`!` 分两族——13 处「filter/map 不 narrow 病灶」与 ~89 处 `arr[i]!` /
`match[N]!`（`noUncheckedIndexedAccess` 打开后的惯用法）。直接开规则一次报
100+ 处，评审看下来全是"这里其实合理"的噪声；不开规则又挡不住下一轮病灶
长出。**扫描范围是整个 src**：只挡 lib 等于给病灶留一条**漂移通道**——写视图
侧的 `!` 门不会响（v1 的 102 只算 lib，v2 首跑落到 225 处 / 85 文件）。

**为什么先棘轮、后翻硬闸**（ISSUE #1811）：160 处存量一次清不干净，所以先以
基线棘轮（与 §12.12 / §12.13 同构）逐批治理；**归零之后翻成硬闸**——棘轮在
0 上只剩坏处：`--update`（收紧）与 `--strict`（要求下降）两个动作都无事可做，
留下的却是一条「手改那份 JSON 就能把新违规登记成已知存量」的通道，而硬闸类
**本来没有**这个中间态（§13.6.2 的两类对照）。

**合法例外走 `LEGIT_SITES`，逐条登记理由**——这是这条判据**唯一**的例外车道
（与 `check-click-keyboard` 的 `EXEMPT_SITES` 同构）。登记的靶子是
`RegExpExecArray` 的捕获组（`m[2]!`、`match[1]!`）与 drizzle 的判据构造
（`or(...)!`）：它们的下标/返回值**在结构上必然存在**，`!` 不是省略判据，而是
唯一准确的表达（写 `?? ""` 会把「匹配到了但组是空」也吞掉）。键是
**「文件 + 所在函数名 + 变量名 + 组下标」而不是行号**——行号会随无关改动漂移，漂了就等于
没登记；函数名锚点让同文件的同名变量在不同函数里不再一刀放行。

新登记一条的门槛：必须能指着代码说出「这个下标/返回值在**结构上**必然存在」
（正则组的定义、被调方的返回契约），而不是「跑起来没出过问题」。

这条判据在 ISSUE #1811 里**翻了硬闸**：存量清零后删基线、删 `--update`，
于是原先那个「判据口径变了才允许一次性重记」的 `RULE_VERSION` 常量（v1 → v2 =
扫描范围从 lib 扩到 src；v2 → v3 = 存量清零）**连同基线一并删除** —— 没有基线
就没有「两个口径时代」要拉平。今后扩展形态（`<T>x!` / `x?.y!`）直接扩判据即可，
不需要版本号。判据排在 `.githooks/pre-commit` 的 D 组（AST 判据聚合档）。

#### 13.5.7 src/lib `void someFn(...)` 悬空棘轮（`node scripts/gates/check-void-floats.cjs`）

类型安全审查 src/lib 报告 **H-6** 的机器化收口。PR-4b 加了 `fireAndForget(task, onError)`
作为「刻意不 await、失败必须落到显式 onError」的地基；PR-10 逐个审了 lib 里
30+ 处 `void fn()`、把 10 处真漏改走 fireAndForget。但**人工审计会漂**——下一
位写下 `void persistLogs(taskId)`（若被调方没有内部 catch）就是一颗未来的
unhandledRejection，pre-commit 不会响。

**为什么不直接开 eslint `@typescript-eslint/no-floating-promises`**：那条判据
覆盖面大得多——除了 `void someFn()`，还会把「裸 `someFn()`（无 await 无 void
无 catch）」「`await someFn()` 后没接住 rejection 的写法」「Promise.all 未
await」等一并揪出来，一次报几百处、评审看下来全是"这里合理"的噪声。合理
路径是**基线棘轮**（与 §12.12 / §12.13 / §13.5.6 同构）：判据走 TypeScript AST，
**只认**「ExpressionStatement 的表达式是 `VoidExpression` 且操作数是
`CallExpression`」这一形状；`.catch(...)` 链尾（`void someFn().catch(...)`）
视为**显式**接管了 rejection、跳过；`await someFn()` / 裸 `someFn()` 也不在
本判据里（前者显式等待、后者是 no-floating-promises 完整版的活，未来若真要
覆盖，把 RULE_VERSION 升到 2 并扩判据即可）。

**为什么只扫 src/lib 不扫视图**：`void fetch(...)`、`void setState(fn())`
这一族在 React 事件处理器里是**表现层职责**——用户点了按钮触发的异步动作
不需要 UI 层的 await，`void` 前缀在这里是"我知道我在悬空、lint 请闭嘴"的
标记。视图层的悬空靠 §17 UI/逻辑分离那一条去治理（业务逻辑下沉 hooks/，
`void` 的取舍变成 hook 内部的事）。**lib 侧**是地基、被跨端共同消费，悬空
一次可能污染整条链，值得单独收口。

基线 `scripts/gates/.void-floats-baseline.json` 首建 14 处 / 5 文件（`enqueue.ts` 4、
`executor-scheduler.ts` 3、`runner-state.ts` 3、`reaper.ts` 2、
`canvas-store.ts` 2）；`--update` 需伴随下降、`--strict` 强制下降同批收紧。
判据排在 `.githooks/pre-commit` 的 D 组末尾。

#### 13.5.8 提交前增量测试层：改到哪、测到哪（`node scripts/affected-tests/affected-tests.mjs`）

`.githooks/pre-commit` 的 C 组从「写死几个结构守护用例」升级成**固定清单 + 本次
改动牵扯到的用例**，仍然只起一次 vite（§13.5 的口径：需要 vite 的测试并入同一行
`vitest run`，别新起一次冷启）。⚠️ **2026-10-20 起这一档本地不再执行**：执行者是
平台侧 PR 流水线的 `受影响用例` 一格（`scripts/ci/ci-affected-tests.mjs` → 本节这条
判决链；撤销原因与边界见 §13.5.25）。固定清单的**唯一出处**是
`scripts/affected-tests/fixed-structural-tests.mjs` 里的 `FIXED_STRUCTURAL_TESTS`（它原先嵌在
`scripts/affected-tests/affected-tests.mjs` 里，拆出来是因为「登记一条守卫要写四五行理由」会把判据代码
本身写长到撞 §12.6 的长度棘轮 —— 数据与编排分档，两边才都写得清楚），钩子不再抄一份 ——
抄的那份在用例改名后会变成
「一条都不跑、钩子却全绿」。固定清单守的是**全库级不变量**（不会因为
「本次没改到」而变得安全）：

| 用例                                         | 守的东西                                      |
| -------------------------------------------- | --------------------------------------------- |
| `tests/single-logger-channel.test.ts`        | 日志实现只有一处（§7）                        |
| `tests/container-single-access.test.ts`      | 仓储只有一种取用法（§18）                     |
| `tests/core-spine-single-source.test.ts`     | core 骨架的三处「唯一事实源」（§18.8）        |
| `tests/lib-node-only-declarations.test.ts`   | `src/lib` 的 Node-only 声明唯一口径（§18.4）  |
| `tests/core-barrel-entry-discipline.test.ts` | `src/lib/core/index.ts` 的出口纪律（§18.8）   |
| `tests/test-mock-targets.test.ts`            | `vi.mock` 的说明符解析到真实存在的模块        |
| `tests/repository-base-purity.test.ts`       | `repository-base` 保持纯机械 CRUD 基类（§18） |
| `tests/affected-tests.test.ts`               | 本层自己的判据（见本节末尾）                  |

**六条命中判据**（方向一律是「宁可多跑，不许漏跑」）：

| 判据             | 抓住的是什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 自身             | 改测试就跑它                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 同名兄弟 / 快照  | 改 `x.ts` 跑 `x.test.ts(x)`；改 `__snapshots__/x.test.tsx.snap` 跑宿主                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 反向 import 闭包 | 谁 import 了改动文件、谁又 import 了那些文件……沿 import 图走到测试为止。静态 `from`、副作用 import、动态 `import()`、`require`、`vi.mock` 都算；说明符由 TypeScript 的预处理扫描器（`ts.preProcessFile`）取出 —— **字符串 / 模板串 / 注释里「长得像 import 语句」的那一段不算引用**（ISSUE #2830），扫描器没覆盖的三处各补一条：`vi.mock` / `jest.mock` 与 `export * as ns from` 跑在剥注释后的文本上、JSDoc 的 `import("…")` 类型引用只认注释里那一份（tsc 与 typedoc 都沿它解析类型，`scripts/lockfile/lock-diff.d.mts` 就靠它进 typedoc 闭包）；别名 `~/` `@/`、相对说明符按**引用方位置**解析；目录 import 命中 `dir/index.*`，所以 barrel 的转出口天然在图里（**没有**「同目录就算消费」那种放宽） |
| 按路径引用       | 改动路径以字面量出现在测试的**代码文本**里（门禁 `execFileSync` 起被测脚本、主题用例按路径读 CSS），另含 `scripts/<name>` ⇄ `tests/<name>.test.ts` 的同名配对                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 编排器闭包成员   | 改动落在 `dev-launcher.mjs` 的相对 import 闭包内（或产物清单判据直接读文本的两份本体：`check-standalone-contents.cjs` / `build-desktop.mjs`）⇒ 跑 `tests/dist-artifact-hygiene.test.ts`。这份判据对闭包成员的消费是**运行时读文本解析**，反向 import 闭包追不到 —— 不补这一格，「新增内部分件漏登记 `RUNTIME_SCRIPTS`」会以同一形态反复漏出增量面（ISSUE #3812：#3732 漏登记 `app-data-backup.mjs` 就是这样落到主干的）。闭包算法的唯一实现在 `scripts/affected-tests/launcher-closure.mjs`（`tests/dist-artifact-hygiene.test.ts` 与 `scripts/affected-tests/affected-tests.mjs` 共用，两处各抄一份就会漂）                                                                                            |
| 显式源依赖       | 用例文件头写 `// @affected-source <仓库相对路径>`（结尾 `/` 表示整个子树），把「运行期拼路径读文件、但不是 import」的消费登记进图：改到声明的路径或子树就跑这份用例。③ 看不到 `.rs` / `.html` 这类不在解析目录与扩展名里的文件，④ 的整串字面量也抓不到 `join(ROOT, "src-tauri", "src", "lib.rs")` 这种拆开写的路径 —— #4642 的 splash 尺寸漂移就是这样从 PR 漏到 master 的。声明解析只有一份（`declaredSourcesOf()`），`tests/affected-tests.test.ts` 另有存在性守卫：写错路径 = 那一行永远命不中（ISSUE #4648）                                                                                                                                                                                        |

**改名（`R`）的旧路径也进改动面**（ISSUE #2226）：改动面由 `git diff --name-status -M`
产出（本地暂存区与平台 PR 入口同一份解析 `changedPathsFromNameStatus`），`R` 行的
**旧路径与新路径都进 roots**。`--name-only` 只剩新路径，而「按路径读那个文件、又不
import」的用例（门禁自测的常态）正是靠旧路径那一串才被选中 —— 改名于是把它的消费方
整条抹掉，钩子 / PR 照样全绿。旧路径已不在索引里时，「按路径引用」再退一档：测试代码
文本里同时出现**目录**与**文件名**两片（`join(ROOT, "src/a", "b.ts")` 的写法）也算命中；
这一档只在调用方给了 `tracked`（`git ls-files`）且该路径**确实已消失**时启用 —— 单看
basename 会把半个测试面误拉进来（`route.ts` / `index.ts` 这类名字遍地都是）。改名事件
本身也会被念出来 —— 本地那一档在 stderr、平台那一格在 stdout 各一行，不是静默多跑几份。判据在
`tests/affected-tests.test.ts` 的「改名」一组与 `tests/ci-affected-tests.test.ts`。

**改动面的口径只有一处**（ISSUE #2224 的连带）：`scripts/lib/changed-scope.mjs` 是「这次改了什么」
的**唯一出处**（基线怎么选 + diff 形态 + 改名的两侧），「受影响用例」这一格
（`scripts/ci/ci-affected-tests.mjs`）与桌面壳门禁（`scripts/gates/shell-gate.mjs --base <ref>`）
**都调它**。两边各算一次，就会在某一次改动里漂开 —— 改名的旧路径算不算？三点 diff 还是两点？
基线取 PR 目标 sha 还是 merge-base？判据见 `tests/changed-scope.test.ts`；两档的 diff 形态
逐字沿用既有实现（PR 三点 / 兜底两点），**判决链一个字没改**。

**「PR 上跑什么」那份清单里的每个名字，执行者是谁**（ISSUE #2227 的现场）。`.cnb.yml` 的
`COMFYAPP_CI_GATES` 是「PR 上跑什么」的**有序清单**，而「这一格在平台侧归谁执行」这件事
**在配置里只由注释表达** —— 停用形态（`COMFYAPP_CI_DISABLED_GATES` 登记的那批）与「换了
执行者」形态（清单里那几个名字）**都以注释形态留在 `.gates` 里** ⇒ 两种形态在配置里长得
一模一样，机器分不出两者。

那条缝的代价是实的：把 `tests/core-spine-single-source.test.ts` 从固定清单里删掉 ⇒
`core 骨架单一事实源` 的**唯一执行者消失**，而清单照旧说它在 PR 上跑 ⇒ **账面全绿**。

现在的口径：**「换了执行者」在配置里机器可读**（`.cnb.yml` 的
`COMFYAPP_CI_GATES_ELSEWHERE`，键名与 `COMFYAPP_CI_DISABLED_GATES` 同一形态）。登记的值是
**入口路径**（`scripts/xxx.cjs` / `tests/xxx.test.ts`），不是执行者自己的定义 ⇒ 判据
`scripts/gates/check-gate-name-executors.mjs` 去执行面（复合档条目 / 固定清单用例 / 钩子步骤 /
**GA PR 门禁 workflow 的 `run:` 行** 四面）核「这个路径真的会被跑」，**不抄第二份**
（§12.12 / §12.18）。第四面是 2026-11-13 补的（§13.5.40）：PR 主列的代码判据全在 GA 侧，
而前三面一处都不在 GA ⇒ 指向 GA step 的入口路径会被误判成「没有执行者」。

判三件事：① 清单里的每个名字 ⇒（自己的 stage ｜「执行者在别处」的登记）二选一，且登记的
入口真在执行面里；② 登记的每个名字都在清单里、每个入口都真在执行面里、且不与「活 stage」
重复登记；③ 配置里以注释形态留着、却三处登记都没有的名字 —— 既不是停用也不是在跑。

⚠️ **它必须有一个执行者**：判据脚本进 `.githooks/pre-commit` 的 D 组 ⇒ 平台侧复合档
`重档静态判据` 自动跑它（那一格跑的正是钩子注册表，见 §13.5.25）。判据见
`tests/ci-gate-names.test.ts`（每一条都拿夹具把判据逼红 —— 一条只会绿的判据就是又一条恒绿
判据）。那份用例同时登记进**固定结构守护清单**（`scripts/affected-tests/fixed-structural-tests.mjs`）——
不登记的话它只在 `scripts/ci/ci-gate-names.mjs` 改动时才跑，而「有人把它改软」恰好**不在**
改动面上（与 `doc-check-hook-wiring` 同因进固定清单）。

**复合档「重档静态判据」逐条按面收窄**（ISSUE #2255 的现场）。平台侧那 13 个 stage 带
`ifModify` 收窄（面没被本次改动碰到 ⇒ 那一格不执行），而**同一份判据**在复合档里照跑
全量 ⇒ **收窄白做**（本机实测两轮：复合档逐条墙钟合计 218746ms（带负载）/ 79123ms（空载），
这 13 条合计 22908ms / 8578ms ⇒ 占比 **10.5% / 10.8%**，**占比稳定在 ~10.5%**；同一跑里平台侧
stage-11 / 14~21 / 23 共 10 个带 `ifModify` 的 stage 确实 `skipped`，而复合档里那 10 条照跑）。

现在的口径是「**整格不收窄、格内逐条收窄**」：

- **整格**仍不许挂 `ifModify` —— 一格装多条时它只能表达「一起跑 / 一起不跑」，而那几条的
  扫描面并不相同（后者是「判据在场、结论静默变成放行」，比不收窄坏得多）。
- **格内**逐条按**收窄登记表**（`scripts/ci/ci-incremental-gates.mjs` 的 `INCREMENTAL_GATES`）
  判面 —— 与平台那一格的 `ifModify` **同一份 glob**（`checkIncrementalGates()` 已在核
  「表 ⇄ `.cnb.yml`」的双向一致）⇒ 两处口径逐字相同。查表按**判据脚本**查
  （`narrowingEntryForScript()`），不按标签名查 —— 标签名是平台那一侧的说法。
- 收窄的两条边界：**改动面取不到 ⇒ 一条都不跳**（「不知道」≠「没改」，空清单同样不算）；
  **跳过的逐条点名，且不计入「绿」**（跳过不是判过 —— 静默跳过与静默放行是同一族病）。
  合计行因此多一档「按面未触及 N」。
- 判据见 `tests/ci-heavy-gates.test.ts`；面从哪儿来见 `scripts/ci/ci-incremental-gates.mjs`
  末尾那两个出口（`narrowingEntryForScript()` / `faceTouched()`，glob→正则**复用**
  `scripts/affected-tests/vitest-projects.cjs` 的 `globToRe` —— 另写一份就会与 vitest 收集面那套 `**`
  语义漂开）。

**复合档的绿步读数也要有出口**（ISSUE #2256）。这一格此前**只转述红步的输出** ⇒
「exit 0、但自己说了『我没有判任何东西』」的那类形状在平台日志里**一个字都不打** ——
那一格与「真的判过了」逐字同形。最实的一例是 `文档源 ⇄ 生成态镜像同批`：平台上没有
暂存区，而那份判据「不带 `--staged` 那一档」判的**仍是暂存集** ⇒ 它打印「暂存区是空的
—— 没有什么可判（这不是「已通过」）」并退 0 ⇒ 被计成绿，而那句话此前被丢掉。

⇒ 现在绿步也转述它的**最后一行非空行**（结论都在末尾；红步那边取尾部若干行，同一口径）。
⚠️ 这一条只治「**无声**」；「平台上那一格到底判没判」是另一件事 —— 形态档那一步在平台上
仍没有真实输入面（单独立单 **#2265** 跟进，不在这里混着改）。

**形态档在平台上也要有判决面**（ISSUE #2265，#2256 的另一半）。上面那条只治「**无声**」；
这一条治「**恒绿**」—— 看见之后，还要让它**不再是绿**。

现场（空暂存区 = 平台同形态，`node scripts/ci/ci-heavy-gates.mjs --no-narrow` 逐条读数）：
复合档 56 条里**只有 2 条**的判决面不成立，而它们都被计成了「绿」：

| 步                                          | 判据脚本                                       | 平台上实际发生了什么                       |
| ------------------------------------------- | ---------------------------------------------- | ------------------------------------------ |
| `文档源 ⇄ 生成态镜像同批`                   | `scripts/check-doc-mirror-pairing.cjs`         | 自认「暂存区是空的 —— 没有什么可判」并退 0 |
| `已知基线失败登记·自证（碰了这套机制才跑）` | `scripts/gates/known-failed-selftest-gate.mjs` | **一个字都不打**就退 0                     |

处置三条，逐条都有落点：

1. **换判决面**：这两条与 `shell-gate` 同属「判决面只在本次改动上」那一族
   （登记表：`scripts/base-check/hook-steps.mjs` 的 `CHANGED_SCOPED`）⇒ 复合档给它们
   `--base <ref>`（相对基线改了什么，基线由 `scripts/lib/changed-scope.mjs` 统一选，
   与「受影响用例」那一格同一份口径），**判决链一字未改**。
   ⚠️ 这一族**连 `--staged` 一起剥掉**再挂 `--base`：判据只该看到**一个**判决面来源。
   ⚠️ 剥旗标这一手**对 `check-doc-mirror-pairing.cjs` 本来无效** —— 它剥掉旗标之后
   判的**仍是暂存集**（镜像与源是否**同批**是提交的属性，不是仓库的属性）。
2. **没判不是绿**：判决面取不到（暂存集为空 / 基线给不出 / 基线取不到）⇒ 判据**退 2**
   （仓库三态：0 绿 / 1 红 / 2 没跑起来），不许退 0 混进「绿」。
   ⚠️ **空清单不算「取不到」**：`--base` 形态下基线取到了、diff 跑成功了、结果是空 ⇒
   那是**成功测得「这次什么都没改」** ⇒ 没有可判的内容 ⇒ 绿（并把「0 个文件」念出来）。
   只有「暂存集为空」那种形态才算「取不到面」（那里根本没有一次提交）。
   把空清单一律读成「不知道」会让 master 上的本地复算永远退 2 —— 那正是
   「降档不许被读成全套过了」的忌讳。
3. **机械兜底**：复合档跑完，**绿步一个字都不打 ⇒ 那一格「没判」**（退 2，不计入「绿」）。
   这一条把「有没有判决面」从**逐条核对**变成**机械判据** —— 将来任何一条判据在这个
   形态下丢掉判决面，账面上就再也混不进「绿」里。

**为什么 `CHANGED_SCOPED` 这份登记表是「一处出处」**：合并前复算（`mayDecideOnCleanSnapshot`）
与平台复合档（`heavyGateArgv`）问的是**同一个问题** —— 「这一步的判决面是不是只存在于
「本次改动」上」。两处各写一份名单就会漂开，而漂开的形态是「一处判了、另一处没判」。
⚠️ 这一族是**按参数形态识别抓不到的那一半**：`shell-gate` 与 `known-failed-selftest-gate`
的钩子行**连 `--staged` 都没有**（它们自己读暂存区），而 `check-doc-mirror-pairing.cjs`
带了 `--staged` 却**剥掉之后判的仍是暂存集** —— 三种形态都要靠这份名单兜住。

**第四种形态：带了 `--staged`，而那个旗标不是可剥的**（ISSUE #3032）

`check-reformat-only.cjs` 的钩子行是 `… --staged`，但那个旗标在这条判据上**同时是两件事**：
「输入面跳过」的开关，与「判哪一份面」的开关。剥掉它之后判据回落到 `HEAD~1..HEAD`，而平台
跑的是**合并预览**（HEAD 是合并提交、`HEAD~1` 是它的第一父）⇒ 那个区间就是**整个 PR**。
汇总口径下「重排独占一整条提交」这种正确形态会被自己的逐提交护栏（护栏 ②）判成夹带：
现场是 PR #2990 的 `cnb-kf6-1k6bvdese`，**162 个源文件里 120 个被判纯格式化**，而那 120 份
逐条验过是「重排单独成一条提交」。

处置与前三例同源，只是**换发的旗标不同**：它只认 `<before>..<after>`，所以复合档换发的是
`--range <基线>..HEAD`（`scripts/ci/ci-heavy-gates.mjs` 的 `RANGE_SCOPED`），而不是
`shell-gate` 那种 `--base <ref>`。给它一个裸 ref，判据那一侧 `split("..")` 会拿到
`[ref, undefined]` —— 「判了但面是错的」，比不判更糟。

**这一条的判据是「区间从哪起算」，不是「重排占多少」**：阈值、迁移声明、两条护栏一个字都
没改。同一族已经在这一格上改过两次区间（`#3022` 的「合并预览区间从平台目标 sha 起算」与
本轮），两次都只动分母 —— 而判据自己那三处读数（`HEAD~1` 回落 / 空 patch / 未命中）各自
都自洽，能证伪它们的只有「拿平台上的合并预览真跑一次」。

**判决面要拿到「原样路径」：git 的 `core.quotePath` 不许左右机器之间的判决**（ISSUE #2272）

上面那条治「判决面**取不到**」；这一条治「**取到了，但取回来的是另一个东西**」。

现场（PR #2270 的「受影响用例」在平台上红了 1 条，而**同一份代码在本机全绿**）：

```
FAIL node tests/check-doc-mirror-pairing.test.ts > … > --base 形态：相对基线改了源、没带镜像 → 同样拦
AssertionError: [doc-mirror-pairing] OK：本次没有「改了文档源、镜像没同批带上」的情形（判决面：基线 HEAD~1，1 个文件）。
```

「**1 个文件**」是关键：改动面**取到了**（不是取不到），但那条路径与 `SCOPED_DOCS` 的键
对不上 ⇒ 判成「没改源」⇒ 绿。

根因是 git 输出路径时的**表示形式**：`core.quotePath=true`（**git 的默认值**）时，含
非 ASCII 字符的路径按 C 风格转义并**加引号** —— 实测输出是
`M\t"docs/standards/15-\351\231\204\345\275\225.md"`（`git status --porcelain` 同理）。

⚠️ **机器之间本来就有差别**，而差别恰好落在默认值那一侧：

| 机器                             | `core.quotePath`      | 判决                        |
| -------------------------------- | --------------------- | --------------------------- |
| 开发机（本机）                   | 全局配了 `false`      | 路径原样 ⇒ 该红的红         |
| CI runner（自托管 Windows 节点） | **git 默认值 `true`** | 路径被转义 ⇒ 该红的**不红** |

runner 检出后只 `git config --local` 配了身份与凭据，**一条 `core.quotePath` 都没有**
⇒ 它的宿主**没有**全局 `.gitconfig` ⇒ 全部走 git 默认（这与它每次都要 local 配身份是
同一件事的两面）。

本仓有 **38 份被跟踪文件的文件名带非 ASCII**（`git ls-files` 量出来的，全在 `docs/` 下）
⇒ **每次改文档面，平台上的改动面就认不出那个文件**。最坏的一处是**暂存面**：
`skipUnlessStagedTouches()` 拿暂存清单与扫描根比对，不命中就**跳过整条判据** ⇒
**判据在场却没跑**（§13.5.12 那一族里最坏的一种）。

处置三条，逐条都有落点：

1. **读 git 路径必须拿原样路径**：要么带 `-z`（NUL 分隔，git 不加引号），要么带
   `-c core.quotePath=false`（关掉 C 风格转义；`git -c` 的优先级压得住全局配置与
   `GIT_CONFIG_*` 注入，两层都实测过）。机制写在 `scripts/lib/changed-scope.mjs` 的文件头
   「口径 ④」，那一处是**改动面的唯一出处**。
2. **判据不许依赖机器配置**：行为用例在**强制 `core.quotePath=true`** 的环境里跑一遍
   （`tests/git-path-quoting.test.ts`），判决必须与本机一致 —— **复现靠配置**，不靠
   「这台机器恰好配了什么」。
3. **防复发**：一条静态判据 —— `scripts/**` 里凡是读 git 路径的调用必须带守卫；豁免
   逐条登记（同一份用例的 `EXEMPT`），**处数对不上就红**（豁免是负债，不是赦免名单）。

⚠️ **这一族仓库里已经踩过一次、修了一处、没传播**：`scripts/gates/check-commit-claims.mjs`
早就把机制写清楚了（「`-c core.quotePath=false` 是**必须的**……名单**静默变成 0 份**」，
实测贡献 4 处假红），那一处修好了，**改动面/暂存面那几处没有** ⇒ 同一个机制在别处
继续生效。**这正是「写新的那一处之前先查既有那一处」为什么不能靠自觉**：修一处要连
**读同一份数据的那几处**一起收，否则下一次有人读那份数据时，红还是落在别人身上。

**「按路径引用」的比对面是剥注释之后的代码文本，不是原文**（ISSUE #2022）：这一条
最初写成 `text.includes(改动路径)`，而本仓的门禁自测**在文件头的 JSDoc 里引用规范章节**
是硬规则 15 要求的动作 —— 于是「改一句注释」与「运行期读了那个文件」在判据里逐字同形。
实测代价（同一台机器、同一份 `FIXED_STRUCTURAL_TESTS`，逐文件耗时取账本
`.tmp/timing/comfy-precommit-timing.jsonl` 最后一次读数）：只提交文档时，
`docs/standards/13-提交与-code-review.md` 这一个路径把 **6 份**门禁自测按「按路径引用」
拉进增量面 —— `tests/check-reformat-only.test.ts` 278.9s、`check-bundle-budget` 101.2s、
`check-format` 52.0s、`check-void-floats` 12.3s、`check-non-null-assertions` 8.4s、
`check-changelog-fragments` 3.0s，合计 **455.8s**（这几份的量级；带负载，**不作因果
读数**，见 §13.5.24 那句「要一个可引用的前后对比得在机器空的时候各跑一次」）。而这六份里
没有任何一份在运行期读那份 `.md` —— 那个字符串只在注释里。

改法是拿**唯一那份** `stripComments`（`scripts/tw4/tw4-scan-core.mjs` 的重导出，纯 Node 层
不能 import `tests/helpers/` 的 TS 版本，见 §12.18 与该文件的台账注释）在建树时顺手算出
`codeTexts`，第 ④ 档只比它；`importedBy` 那一档改由 `ts.preProcessFile` 取说明符（ISSUE #2830），
也就是说**它自己也不再被字符串与注释骗到** —— 两档面对「不像代码的那一片」口径一致，
差别只在「比的是整条路径字面量」还是「比的是解析后的 import 关系」。
四条口径：

- **不是收紧「文档改动不测」**：`check-reformat-only` 这类文件仍然由**输入面**（它自己
  那条判据的面）与 `scripts/<name>` ⇄ `tests/<name>.test.ts` 的同名配对决定，动到被测脚本
  一定跑；这一刀只把「注释里的引用」从消费关系里摘掉。
- **命中判据仍然只减不误加**：`package.json` 那类被 33 份测试以**代码字面量**真实引用的
  路径，剥注释后照样全部命中（实测 raw 35 → stripped 33，掉的那 2 份是注释里提了一句）；
  `.cnb.yml` raw 18 → 12、只掉 6 份零耗时的。
- **夹具字符串不是依赖**（ISSUE #2830）：门禁自测常把源码样例写成字符串，旧正则把它们
  全算成 import 边 —— `tests/check-ui-primitives.test.ts` 一份就 682 条、修后 11 条。
  代价是扫描器比正则慢（全库 2351 份 / 17.2MB：2.3s → 3.6s），买的是「重档自测只在该跑
  的提交上跑」。**注释不是一刀切掉**：JSDoc 里的 `import("…")` 是类型引用，tsc 与
  typedoc 都会沿它解析 —— 那一条单独按「落在注释里」补回来（`stripComments` 保持长度，
  剥完变空白的那一段才算注释），否则 typedoc 输入面闭包会少掉
  `scripts/lockfile/lock-diff.d.mts`。
- **归因与主链同一条判定链**：`attributeAffected` 复用注入的同一份图，所以 `--attribute`
  的数与真正要跑的清单继续对得上（§13.5.8.4 那条「两处漂移是静默的」在这里同样成立）。

成本：234 份测试 / 2.5MB 剥注释实测 281ms，建树时一次（不是每次调用、更不是每个改动文件
一次 —— 那会把 220ms 的解析成本再乘一遍，见 §13.5.8.2）。

闭包为什么必须走满：视图层的常态是 `X.test → Panel → X.tsx`，只走一跳时改 `X.tsx`
解析出来是「受影响 0 个用例」（实测撞到过），那「改到哪、测到哪」就是空话。
图按**说明符候选**建键、不按「目标文件是否存在」过滤 —— 暂存删除之后路径已经不在
索引里，而「谁还 import 着它」正是这次改动最直接的破坏面。

**别线的基线红从增量面里剔掉，但必须留痕**：闭包会把无关的测试拉进来，其中有的在
master 上本来就红（属别线），于是「一笔无关改动」会被别人的红拦住 —— 那是这一层第一次
真撞上就有的形态。处理方式是复用 `scripts/gates/quality-gate-shared.mjs` 的
`KNOWN_FAILED_FILES`（与 `run-tests.mjs` / 一键门禁**同一份**清单，不另立第二份），
只从**增量**面剔除，钩子的 stderr 打印跳过了哪几条与清单在哪。**固定清单不参与剔除**
（那几条是全库不变量的唯一执行者）。粒度是文件，所以一条红会连同一文件里其他断言一起
放行 —— 登记前先确认那条门禁在别处还有没有更强的执行者（清单里每条都注了归属与该句）。
修好后**立刻删登记**：留着 = 永久静默跳过，退化不会再被发现（§11.12 第 3、4 条）。

**这一层仍然抓不到的**（写清楚，不要当成已完成）：运行时拼出来的路径
（`import(base + name)`、`path.join(dir, …)`）与解析目录（`src` / `tests` /
`scripts` / `tools`）之外的消费方 —— **除非用例自己在文件头用 `@affected-source`
声明了它**（⑥）。声明是例外、不是默认：没声明的拼路径消费照旧漏得掉，所以这一层
**不是全量的替代**，全量仍由 `pnpm test` / `pnpm check:all` 负责。

**公共地基被改时是「放弃收窄」而不是「猜一个子集」**：`vitest.config.ts`、
`tests/setup.ts`、`package.json` / lockfile、`tsconfig.json`、`.githooks/**` 命中时
固定清单全跑、**本次变更路径命中的用例照样并进来**，并把放弃的理由打到 stderr
（钩子的组日志里看得见）。兜底是**扩大范围、不是替换**（ISSUE #2792）：过去这一档
只跑固定清单，碰一下 `package.json` 就连这次新加/改过的用例一起丢 —— 平台上那份改动
一次都没被执行，账面却是绿的。
**兜底刻意不是「跑全量」**，但**理由不是**「全量带着别线的基线红」—— 那句是假前提，
已在 master `9392a88f` 上重测推翻：`pnpm test`（`maxWorkers: 8`）559 份里只红 1 条，
而那条是 `Test timed out in 30000ms`、`--no-file-parallelism` 隔离重跑 65/65 绿，
**真断言红 = 0**，`KNOWN_FAILED_FILES` 也是空数组。今天真正拦着的是两条别的东西（ISSUE #1393 签字口径）：

1. **耗时**：wide 那一档改成跑全量，就是给「动 lockfile / `vitest.config.ts` / `tests/setup.ts` /
   `tsconfig.json` / `.githooks/**`」的每次提交收 **32m35s**（同一台机器、
   `--maxWorkers=4`、560 files / 6887 passed 全绿的实测墙钟）。本节上面那句
   「那种闸活不过一周」今天仍然成立 —— 只是理由换了。
2. **没有全量通道**：这一层的形态是「把筛出来的清单当位置参数交给 vitest」，
   而钩子刻意**拒绝空参数**（空参数 = 谁都没筛过，红了也归不到本次提交头上），
   把 559 个路径拼进 argv 在 Windows 上还要撞命令行上限。翻兜底的前置是先造一条
   **显式的全量通道** —— **这一格已经补上了**，见下节。

⇒ 要重开这件事的条件因此是「愿意付那半小时 + 通道建好」，**不是**「等基线红清零」——
后面那个条件已经满足了，别拿它当还没做完的理由。**通道那一半现在也在场了**
（ISSUE #1393 的签字），所以 wide 那一档要不要真改跑全量，**只剩「愿不愿意付那半小时」
一个决定**，不再有「没有出口」这个借口 —— 当前口径仍是**不自动跑全量**（耗时不值），
而出口是一条人按需要的具名命令。

**显式全量档：`node scripts/affected-tests/run-affected-tests.mjs --full`**（ISSUE #1393 写下的前置，承接 #1679 的「增量 / 全量两档」一问）

- **它是「按名字要全量」**，与上面那条空清单守卫是**相反方向**的两件事：`--full`
  跳过暂存区解析、**不拼位置参数**（`vitest run` 不带位置参数即全量收集），由调用方
  明确点名；「谁都没筛过」的意外空集**仍然阻断**（`return 1`），话术里指出另一档是它 ——
  两者在退出码与日志上必须可分辨，否则这一档就成了「静默放行全体」的后门。
- **它复用同一条判决链**：走 `runChunk([], …)`，所以「超时形态 ⇒ 等负载回落 +
  `--no-file-parallelism` 隔离复跑」那一套照样生效，`COMFY_PRECOMMIT_MAX_WORKERS` 也照样认
  —— 全量档不该成为「机器太满」的结论出口。
- **它不接进钩子**：钩子只有增量档。埋进每次提交就是把门禁变成半小时的仪式；
  它与 `pnpm test:full`（`run-tests.mjs --full`，保留 `KNOWN_FAILED_FILES` 那一档，
  用来复现基线失败）是**两件事**，不要互相替代。
- **wide 话术指名它**：`wideFallbackNote()` 的文本里写着这条命令，由
  `tests/hook-affected-launch.test.ts` 两半一起钉（话术里有这条出口 **且** 入口认这个旗标）。

**连带要求：守「钩子自身内容」的判据必须进固定清单**。`.githooks/**` 被改时固定清单是
唯一的执行者，所以这类判据留在「按路径/按字面量引用才会被拉起」的那份用例里 = 零执行者，
而它要拦的动作恰恰就是那次改动。实测（ISSUE #1371）：收录 `tests/doc-check-hook-wiring.test.ts`
之前，`node scripts/affected-tests/affected-tests.mjs --changed .githooks/pre-commit` 给出 17 个用例，
里面**没有**「`doc:check` 这一步还在不在钩子里」那组断言 —— 同一份断言写在
`tests/check-doc-references.test.ts` 里时，改钩子的那次提交一条都不会跑到。
同族先例：`tests/no-platform-ci-config.test.ts`（平台侧有没有兜底）、
`tests/conditional-skip-registry.test.ts`（每个暗掉的站点都有人登记）。

**在场判据要解析、不要 `toContain`**：把钩子里那一行前面加 `# ` 注掉，行内仍含同一段
字面量，`toContain` 照样命中（实测只有「计数陈述」那条会红）。判据按行首锚定解析 D 组的
`  run "<标签>" <命令>` 行、再断言目标命令在其中 ——「把这一步静音」正是这一族要拦的动作
（同台账 F13「对编译器按下静音键」）。

**代价实测**（16 逻辑核的开发机）：建图 + 解析约 **1.0–1.1s**（读 1.2k 个源码文件、
6.4k 条说明符）。解析出来的面按改动半径线性放大 —— 改一个基元
（`ui/tooltip.tsx`）52 个用例、钩子那批实测 1m40s；改一条链路
（`lib/comfyui/reaper.ts`）83 个用例；改一个只被一块面板消费的筛选条 10 个。
不按耗时取舍：跑多少由**改动的影响面**决定，这正是这一层的定义；嫌慢的出口是把
大改动拆小（本来就该拆），而不是给解析加天花板。
**钩子那一档另配并发**：C 组跑 `--maxWorkers=4`（不是配置里的 8）—— 钩子里
A(tsc)、B(oxlint)、D(组内串行的静态判据) 与它并行，再按 8 起 forks 就会抢不过来，
现场不是用例红而是 `Failed to start forks worker / Timeout waiting for worker to
respond`（几百条全过、退出码非零）。全量 `pnpm test` 仍走配置里的 8。这个常数现在
写在启动器 `scripts/affected-tests/run-affected-tests.mjs` 里，不在钩子的那行 shell 上。

**启动面自己也是一条判据面**（`tests/hook-affected-launch.test.ts`，固定清单成员）：
清单是**位置参数**，长度随改动面线性增长。原先钩子直接 `pnpm exec vitest run $files`，
而 `pnpm exec <bin>` 在 Windows 上经 `.cmd` shim —— cmd.exe 的命令行上限是
**8191 字符**。实测一次改 22 个文件的提交算出 229 个用例 / **10840 字符**：vitest
根本没起，stdout 只有一行 GBK 乱码（「文件名或扩展名太长」），钩子的表现是
「组 C 失败」而看不见任何用例名。它的危害不是「提交被拦」，而是**它长得像任何别的
东西**——判据在场、跑的是 0 个用例、退出码非零但原因读不出，与本仓库反复在收的
「绿 ≠ 跑过」是同一族的两面（**红也 ≠ 跑过**）。改法：启动那一步交给
`run-affected-tests.mjs`，用 `spawnSync(process.execPath, [vitest 的 ESM 入口, …])`
直接起（不经 cmd 层，上限回到 Win32 的 32767），并按 24000 字符的预算**分块** ——
**宁可多起一次 vite 也不许丢用例**，因为「少跑几条」的表现正是这一条事故本身。
入口按 `require.resolve("vitest/package.json")` + `bin.vitest` 解析，不写死
`node_modules/vitest/…`：pnpm 布局下真身在 `.pnpm/vitest@<ver>…/`，顶层只是链接。
判据钉四件事：分块后并集等于输入且顺序不变、每块都在预算内（单条路径超预算则**点名红**，
不许静默跳过）、启动器没有 `shell: true` 也不出现 `pnpm exec vitest` / `npx vitest` 形态、
钩子里 C 组确实指向这个入口。最后那条按 `run_group C … sh -c '<body>'` **解析出实调用体**
再断言并剔掉行首是 `#` 的行 —— 就是上一条「在场判据要解析、不要 `toContain`」在本判据上的
落地：机制说明里也写着那个文件名，只看整份文本时「执行行已被静音」与「接得好好的」长得一样。

**同一族的第二处载体：改动面那一跳也不走 argv**（ISSUE #2240）。上面那条讲的是
**vitest 那一跳**的命令行；而「改动面 ⇒ 清单」那一跳早先是逐个把路径铺进 argv
（`affected-tests.mjs --changed a b c …`）⇒ 改动面大到几千条时（实测 2672 条 /
172796 字符）那个子进程**根本起不来**（`spawnSync` 报 `ENAMETOOLONG`、`status=null`）
⇒ 平台「受影响用例」那一格红在「清单解析失败（退出码 信号）」，**后面 22 个 stage 全
`skipped`**。同一个上限在这个仓里早被写着（见本节第 2 条 —— 那是**全量清单**那条路，
为此造了 `--full`），只是**认错了对象**。
现在改动面走 **stdin**（`--changed-stdin`，一行一个路径）：**判决链一个字没动**，
换的只是**载体**；那一跳住在 `scripts/affected-tests/affected-launch-changed-list.mjs`（与话术层、
复跑面同一刀 —— 读不动的那一层的失效形态是「判据恒绿」，不是报错）。
失败话术也分开了：「**起不来**」（子进程没起来）与「**判红**」（跑起来但退非零）
两件事各有各的处置，**条数一起念出来**（对账用：送过去的条数与改动面条数必须对得上，
不许静默截断）。

**这个入口现在还兼一职：负载自适应**（ISSUE #1657 / §13.6.4.1）。本块失败、**且输出带
超时指纹**时，它会先等负载回落、再 `--no-file-parallelism` 复跑同一份清单一次 ——
绿的算过、红的照拦，**不抬任何预算**。所以「带超时指纹的红」不再等于「提交被拦」，
而「真断言红」一次都不复跑（这是这一档最该守住的方向）。返回值形状也据此变了：
`spawnVitest` 把输出**抓在手里**（`encoding: "utf8"`）再原样回吐，而不是 `stdio: "inherit"`
—— 抓不到输出就没有任何东西能区分「真断言红」与「机器太满」。判据由同一个测试文件
（现 27 条）钉住，其中「整条判决链」那一节用**注入的假 spawn / 假负载**把五条路径各跑一遍
（两向都断退出码），不是只断源码形状。

判据由 `tests/affected-tests.test.ts` 钉住（53 条，实测 `pnpm exec vitest run` 的读数；
这个数没有判据核，改完数量要顺手同步这里）：六条判据各一组夹具、**两跳
传递**与 barrel 转出口（含「没转出去的 sibling 不算消费」这条反面）、被删文件的
消费方仍被拉起、**改名旧路径**（R 行两侧都进面、整串字面量与「目录 + 文件名」分片、
后者只在旧路径确实消失时启用）、公共地基的放弃收窄、**结果永不为空**（空参数会让
`vitest run` 跑成全量）、固定清单每个文件真实存在、`isTestPath` 与 `vitest.config.ts` 的
`include` 不漂移。

##### 13.5.8.1 共享机上 C 组为什么慢、慢多少、杠杆在哪（ISSUE #1648）

**结论先说**：C 组在共享机上「吃并发」是**墙钟**问题，不是「预算被顶穿」问题 ——
它的重型用例都带显式预算（§11.13 的口径：按实测登记，不撞默认档），实测到
**16 倍核超订都没有一条红**。这张表是同一份 C 组（67 文件 / 685 例）在同一台
8 逻辑核机器上、只改机器负载的读数：

| 机器负载 | C 组墙钟 | 判定 | 单条最慢（非预算档）            |
| -------- | -------- | ---- | ------------------------------- |
| ≈0       | 19.7s    | 全绿 | `tw4-canonical` 拒涨 8.2s       |
| ≈16      | 114.5s   | 全绿 | 同上 69.3s（`CLI_BUDGET` 120s） |
| ≈65      | 214s     | 全绿 | 同上 69.3s · `--report` 36.6s   |
| ≈128     | 229s     | 全绿 | 同上 69.3s                      |

两点值得记住：① **慢是成比例的，不是某个用例坏了** —— 门禁用例普遍真起子进程
（Node / git / oxfmt / Tailwind 引擎 / tsc），它们与 A/B/D 争的是同一样东西：
核；② **占用率最高的一格是 `tests/ratchet-update-guards.test.ts`**（load ≈65 下
210s，占 C 组总墙钟约一半），它的 tw4 那一对每次提交要起 8 次 Tailwind 引擎
（每次约 2s 的首次 class list 构建，按进程付，跨不了进程）。

**杠杆：降预算不行、降并发也不行（都实测过）。**

| 动作                                          | 读数                                                        | 结论           |
| --------------------------------------------- | ----------------------------------------------------------- | -------------- |
| 抬预算                                        | §11.13 / §13.6.4 明写不许                                   | 不做           |
| C 组 `--maxWorkers=2`（负载 ≈20）             | 120.0s vs `=4` 的 **73.2s**                                 | **更慢**，不做 |
| 整条钩子四组改串行（负载 ≈25）                | 全部完成但 ≈460s（不是零收益，但也没换来「不超时」）        | 不做           |
| 降**绝对成本**（本条与 §13.5.8.2 共同的杠杆） | 找不到语义等价的减法（tw4 两格各自都要真跑，§11.25 的六步） | 见下           |

**那共享机上的人怎么办**：钩子的并发此前**写死 4、没有覆盖口** —— 文件头那句
「机器紧张把 C/D 也挪成串行即可」只是一句话，没有执行者，于是唯一的出路变成改钩子
或 `--no-verify`（两条都不该是常态）。现在 `scripts/affected-tests/run-affected-tests.mjs` 认一个
**只调并发、不碰任何判据**的环境变量：

```sh
COMFY_PRECOMMIT_MAX_WORKERS=1 git commit …   # 机器被别的东西占着时
```

缺省仍是 4，非法值（非整数 / <1）按默认办并打一行提醒 —— **不静默降级成 0**
（那会让 vitest 报一个与真因无关的错）。⚠️ 它**不是「让慢用例过关的旋钮」**：
候选清单、每条预算、退出码口径一个字不变，调小只会更慢；它解决的场景是
「机器已经被别的进程占满、连 4 份 forks 都排不进调度」，那时把它压到 1
至少让**每一条自己**跑得完（口径同 §13.6.4：降负载的杠杆是并发，不是预算）。

**为什么不把 tw4 那一对搬出固定清单**（本轮量过、结论是「不搬」）：固定清单的门槛
是「**全库级不变量**」（§13.5.8），而 `tests/ratchet-update-guards.test.ts` 里
**廉价的那一半**（`discoveredBaselines()` 的三表双向核对、文本判据）确实是全库级
不变量；**贵的那一半**（每家的六步行为证明，含 tw4 的 8 次引擎启动）守的是**某一家的
实现**，看起来该走 `COVERED_LOCALLY`。但搬过去只是把成本挪到另一份固定清单成员上
（`tests/tw4-canonical-ratchet.test.ts` 故意只做**静态**事实、文件头写明「真跑红/绿的
现场在 ratchet-update-guards」），总墙钟不减、判据覆盖面反而多一处接缝 —— 所以不动它。
**那一刀后来去量了，结论是「不存在」，这里把账留下**（ISSUE #1679）：上面那句
「让两格共用一次引擎启动」是**当时没量时的方向**，实测不成立。它假设那 8 次里有
可摊平的部分，而真相是 **8 × 一个不可摊平的常数**：

| 量的是                                        | 读数                                                         |
| --------------------------------------------- | ------------------------------------------------------------ |
| `import "tailwindcss"` + `loadDesignSystem()` | **17–19ms**（引擎**不**随 import 或建 ds 预热）              |
| 第一次 `canonicalizeCandidates([…])`          | **1.83–1.88s**（全量类名表在这一步才建）                     |
| 之后同实例再问                                | **0ms**                                                      |
| 空沙箱（`src/` 里只有 1 个 token 的一条违规） | 单次 `--check` 仍 **1.85s** —— 那 1.85s 与「问了多少条」无关 |

两格的每一次（`--update` / `--check` / `--update`）都**必须**问引擎，没有一次是
空跑；而每格用 `createGateRepo()` 搭一份**新沙箱**、起一个**新进程** —— 引擎的状态
跨不了进程，也跨不了沙箱（`4.3.3` 的 `lazy` 是模块级 `new WeakMap()`）。所以
「共用一次启动」在一格**内部**无对象可共（同一格自己就起 4 次进程）。

**本轮逐条试过、逐条被实测否决的三个方向**（都别再走一遍）：

| 方向                               | 实测                                                                                                                                                                                     | 为什么否决                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 按「形状」把 token 收窄后再问引擎  | 18914 → 2570 条过引擎，**总时长 4.0s vs 3.9s**（无收益）；且对抗性探针证明任何「值形状」判据都是假的：`rotate-[ 45deg ]` / `delay-[200ms]` / `bg-[#fff]` / `w-[ var(--x) ]` 全都能被改写 | 判据不完备 ⇒ 静默漏报，收益≈0             |
| 批量化 `canonicalizeCandidates`    | 快 700×，但返回数组会因**去重**而整体错位（18914 条进、18913 条出，从第 3388 项起把 `z-200` 配给了 `hover:z-50`）                                                                        | 按索引 zip = 凭空建议（该文件已记过这条） |
| 预热候选（「把 1.6s 挪到扫描前」） | 总时长不变 —— 那 1.6s 是**绕不过的工作**，只是换了位置                                                                                                                                   | 无收益                                    |

**结论**：这一格的绝对成本**降不动**，它买的是「带 `--update` 的每一个棘轮都真拒涨」
（台账 E5 那条横切判据；**份数由 `discoveredBaselines()` 现算、不写死** —— 装机时 21 个，
随 ISSUE #1811 逐条翻硬闸已显著减少）。要动它就得动判据强度 —— 那是 §11.25 六步里过不去的一步，
所以维持现状。**共享机上唯一的杠杆仍是上面那个环境变量**（降并发，别抬预算）。

**C 组的墙钟不由任何单份决定 —— 它是「总 CPU 时间 ÷ worker 数 + 调度空洞」（ISSUE #1747「C 组第五笔账」）**

上面那张表回答了「为什么慢、慢多少」，但**没有回答「降单份有没有用」**。本轮把这个问题
量到了底，结论是反直觉的：**降任何单份的时长都不会改变 C 组墙钟，除非那份同时降低了
总 CPU 时间**。实测（8 核、热缓存、固定清单 77 份 / 867 例 —— 那是**当时那份清单**的份数，
下面几处「77 份」同指这一次取样，现值以 `FIXED_STRUCTURAL_TESTS` 为准）：

| 口径                                          | 读数                                                     |
| --------------------------------------------- | -------------------------------------------------------- |
| 总 CPU 时间（`--maxWorkers=1`，近似纯计算量） | **66.8s**                                                |
| 4 worker 的**理论下界**（66.8 ÷ 4）           | **16.7s**                                                |
| 钩子档实测墙钟（`--maxWorkers=4`）            | **21.5–23.4s** ⇒ **调度空洞 ≈6.5s（约 30%）**            |
| 未改前的 `ratchet-update-guards`（单份）      | 21.8s，**0.0s 开始、21.8s 结束 —— 独占一个 worker 到底** |

**两个实测反例**（都做过、都留账，别重复走）：

1. **降单份的绝对值，墙钟不动**：`tests/ast-gates-aggregate.test.ts` 把「全量 `src/`
   逐字节对拍」换成「临时仓库 + 违规探针」之后，这一份 **6.6s → 2.6s（省 4s CPU）**，
   而 C 组墙钟 **23.4s → 23.2s**（噪声级）。原因就是上面那行下界公式 —— 省掉的是
   某一份的时长，不是总 CPU 时间里那份**空闲 worker**。
2. **拆文件只换分配，不换总量**：把 `ratchet-update-guards`（21.8s）按「tw4 那一家
   ≈16.6s vs 其余 13 家 ≈5.2s」拆成两份文件、甚至把 tw4 两格再拆成两份，
   **单跑确实各降**（两格同文件 13.2s → 两文件并行 8.0s），而 C 组墙钟
   **拆前 22.4s ≈ 拆后 22.5s**（三组读数各自取中位数）。
   拆开的收益被「剩下的用例少了一个 worker 可排」精确抵消 —— 与 §13.5.8.2 那句
   「并发只是把同一批核重新分配一次」是同一件事的另一个面。
   **所以那一轮拆分没有落地**（3 个新文件换 0 收益 = 纯复杂度）。

⇒ **C 组剩下的杠杆只有两条**，且都已经被量过：

- **降总 CPU 时间**（66.8s 这个分母）：§13.5.8.1 已逐条证明 tw4 那 12.9s 是
  **不可摊平的真工作**，这一格「降不动」；
- **抹平调度空洞**（6.5s）：它来自**长尾** —— 最长的几份（`ratchet-update-guards`
  21.8s、`ast-gates-aggregate` 6.6s、`a11y-axe-stories` 5.9s）在末尾占不满 4 个
  worker。**提高并发解不了**（实测 `--maxWorkers` 4/5/6 → 23.8/23.3/24.3s，
  与 §13.5.8.2 的结论一致：核就那么多，多开只是重新分配）。

**共享机上唯一还能兑现的仍是那个环境变量**（`COMFY_PRECOMMIT_MAX_WORKERS`，
降并发让「每一条自己」跑得完），以及——**把大改动拆小**：C 组的时长由改动面决定，
一次改一个基元（142 份 / 1705 例 / 实测 44.2s）和只加一个 changelog 碎片
（77 份 / 867 例 / 实测 23.4s）不是一回事（§13.5.8 末尾那句同源）。

**「拆小」这条后来补上了执行者与一组可复核的读数**（ISSUE #1747 的第七笔账）。
在此之前它只是一句话：提交的人拿不到「这次多大、哪一刀最值、拆完能省多少」，
而**没有这三件的建议不会有人照做**。

先把「改动面 → 墙钟」这条关系坐实（8 核、热缓存、机器空闲、同一份检出，
`--maxWorkers=4`，固定清单 77 份是每档共有的底）：

| 改动面                      | 清单份数（固定 + 受影响） | C 组墙钟  |
| --------------------------- | ------------------------- | --------- |
| 只加一个 changelog 碎片     | 77 + 0                    | **28.3s** |
| `sheet.tsx`（只被几处消费） | 77 + 10                   | ≈30s      |
| `tooltip.tsx`（一个基元）   | 77 + 65                   | **57.7s** |
| `button.tsx`                | 77 + 106                  | **71.2s** |
| `core/repository.ts`        | 77 + 134                  | **63.1s** |
| 5 个枢纽文件                | 77 + 227                  | **90.1s** |

分界很清楚：**受影响份数 60 以上的那一档全部翻倍**（28s → 55s+），而 60 以下与
「没改代码」没有区别。这个 60 因此是仓库**自己的数据**划出来的，不是拍的整数。

**归因是这条建议的实质**：改动面不是一个数，它是一组**贡献极不均衡**的数 ——
上表最后一行那 227 份里，`src/lib/endpoints.ts` 一个就占 173，另外四个加起来不到
四分之一。不知道这件事，「拆小」就是盲拆。所以 C 组跑之前会打一段读数，逐条点名
「哪个改动文件把面撑大了」、标出最大的一刀，并给出「拆开之后剩多少」的**估算**。

**这条建议的四条口径**（都由 `tests/commit-scope-advice.test.ts` 逐条钉住）：

1. **只提示、不阻断**。大改动有时**不可分**（一次接口重命名天然横跨几十个文件）——
   这是**代价**问题，不是正确性问题，把代价伪装成结论就错了（同 §13.5.8.1 对
   「抬预算 / 抬并发」的边界）。
2. **只在面大时打**。阈值是上面那个 60；面小时一次都不该出现，否则它变成每次提交
   都刷的噪声，而噪声不会被读。
3. **「剩下多少」必须自认是估算**。归因给的是「单独改它一个会跑多少份」，同一份测试
   常被多个改动文件共同拉到，所以 `总受影响 − 最大那个` **只会偏大**。说成精确值就是
   给一条对不上的账（同 §13.5.8.2「不伪造绿」）。
4. **在起 vitest 之前打**。它讲的是「这次的代价」，而一条真断言红会把收尾段整个截断
   —— **真红的时候恰恰更该看到这个数**（本轮实测踩到过：探针触发一条真门禁，
   放在收尾的建议一次都没印出来）。

**归因的数与主链必须同源**，这是这条链最容易做坏的一格：第一版另写了一份「这个文件
拉到哪些测试」的判定，实测 `--attribute` 报 180 / 67 / 3，而主链报 173 / 65 / 2 ——
差在「按路径引用」那一档（主链只对增量面里尚未被其他原因选中的测试做字面量匹配）。
多报几份看着无害，实际是给了一条**对不上账**的建议。现在的做法是：归因**逐文件调用
同一条判定链**（`resolveAffectedTests`，图通过参数注入、只建一次），所以它的数
**结构性地**与真正要跑的清单一致 —— 用两条用例钉：一条拿夹具逐文件与主链对拍
（拦「两处漂开」），一条拿能手算的夹具把期望值写死（拦「两边同时错」—— 只对拍的话
后者是瞎的，实测把「按路径引用」整体跳过时对拍照样全绿）。

**「tw4 那两格降频」与「55 份小用例合并」这两个方向后来也各量了一次，两条都被实测否决**
（ISSUE #1747 的第六笔账，见下 §13.5.8.2 末尾）：tw4 的 `canonical` 那一格 7.5s 是
**每进程 1.6–1.8s 的引擎冷启**（与问了多少条无关），降频等于废掉 §11.25 的六步行为证明；
55 份小用例合计只值 **≈1.5s**，且它们本来就被长尾（`ratchet-update-guards` 16.8s）
留下的**空闲 worker** 吃掉，**合并到 8 份实测墙钟零变化**。

##### 13.5.8.2 D 组**不并发** —— 结论与账（ISSUE #1610 / #1619）

**结论：不做。** D 组（其余静态判据）组内**保持串行**，这条是有意取舍、量过之后定的，不是没想过的直觉。

| 场景                                | wall     | 峰值 RSS               |
| ----------------------------------- | -------- | ---------------------- |
| D 组**隔离**跑（判据串行）          | 20.3s    | 484MB                  |
| D 组在**真钩子**里（与 A/B/C 并行） | **≈44s** | —                      |
| 整条钩子热跑                        | 69～73s  | **5.27GB**（16G 机器） |

**为什么隔离档的 20s 在真钩子里变成 44s**：那 20s 是「8 核闲着、并发吃掉 idle 核」时的读数。真钩子里 C（4 个 vitest worker）+ A（`tsc`）+ B（eslint）**已经把核占满**，D 再并发只是把同一批核重新分配一次 —— 实测四组数字（44.7 / 43.6 / 44.1 / 43.6s）对 44.3s，**wall 净零**，而峰值照涨 0.3GB。

**并发的收益为什么在这里兑现不了**：钩子时刻表上 `C vitest 0→67.5s` 与 `D 判据 0→69s` 是**并列的两堵墙**。只并发 D ⇒ 墙切到 C、≈0 收益；只降 C ⇒ 墙切到 D、≈0 收益。**只有两者一起降才兑现** —— 而这条结论只负责 D 这一半。

**那 D 组的成本靠什么降**：靠「每条判据自己别做无用功」，不靠并发编排。本轮的实际例子是 `check-reformat-only.cjs`（§13.5.9 之前那一节）：它此前把 prettier 说 `(unchanged)` 的文件**全部**退回逐文件 `stdin` 兜底，59 个改动文件里 49 个是这一档 —— 白跑的 ~13s 正是 D 组最大头。把 `(unchanged)` 读成**结论**之后该步 28.1s → 5.7s，**结论一个字没变**（PR #1633）。

**共享可写路径不是这一格的拦路石**（#1619 §2 点名的两条，实测只有一条是真的）：

| 判据                                       | 真相                                                                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check-known-failed-stale.mjs --self-test` | **真实竞态** —— 往仓库根 `tests/` 写**固定文件名**探针（实测共存 1.8 秒），而 `tests/**/*.test.ts` 正在 C 组 vitest 的 `include` 面里。当前没炸只是因为时间窗够窄 |
| `check-reformat-only.cjs`                  | 用 `mkdtempSync`，**本来就隔离**，不需要动                                                                                                                        |
| 其余 20 余条                               | 写盘**全在 `--update` 档**（人的动作，不在钩子里），check 档一条都不写                                                                                            |

⇒ 真要做也只该按 #1608 给 `check-a11y-rules.cjs` 加 `--ledger <path>` 的**同一招**（临时路径入参），而不是先造一套并发编排。**但结论仍是「不做」** —— 并发的收益本来就不在这堵墙上兑现。

**给下一个人的话**：`隔离跑 / 本地体检`可以并发（4 是实测最优档，8 更慢更占内存），但**不要**为了「让 D 看起来快」去动钩子里的串行 —— 那样只会把同一批核重新分配一次。真要再降 D，先问「这条判据有没有在白付」，而不是「它能不并发跑」。

**上面那句「每条判据自己别做无用功」的第二笔账（ISSUE #1747）**：D 组里最贵的两步
都是**全库扫描**（实测热缓存，8 核，56 步合计 ≈18.9s）：

| 判据                                                    | 热跑（全库） | 扫描面（实测）                                    | 加 `--staged` 后（不在面内） |
| ------------------------------------------------------- | ------------ | ------------------------------------------------- | ---------------------------- |
| `check-ui-primitives.cjs`（D 组最贵）                   | **3.6s**     | 五条扫描根全在 `src/` 下（`SCAN_DIRS`）           | **~30ms**（只读 git）        |
| `check-format.cjs`（**2026-10-29 起在 D0**，§13.5.1.1） | **2.9s**     | `src/**` 1586 份 + `.storybook/**` 10 份（=1596） | **~30ms**                    |
| （该步冷缓存）                                          | 17.6s        | 同上                                              | 同上                         |

⚠️ 这两行今天读起来要换参照系：**这一步已不在 D 组，而在 D0（串行前置档）**（ISSUE #2610）。
上面「两步合计占 D 组 34%」那笔账是 #1747 那轮的量，格式那一步现在的墙钟记在
`run_group D0` 上；本地实测 oxfmt 全量档 2s 级（比当年 prettier 的 2.9s 略便宜），
而「回到本地」成立靠的正是这一格便宜 + 平台那一格修不了东西（见 §13.5.1.1）。
`--staged` 那一半的语义没变：不命中扫描面 ⇒ ~30ms 并明说「跳过」。

两步合计**占 D 组的 34%**。而它们的扫描面都**只是全库的一个子集**：`check-format.cjs`
的 `GLOBS` 连 `.md` 都不收、`IGNORE_GLOBS` 又剔掉 `scripts/` `tests/` `tools/` `e2e/`
`public/` `docs/{api,generated}` `src-tauri/target/**` 与根级 `*.js` / `*.config.*`
（`git ls-files` 跟踪 5940 份，落在面内的只有 1596 份）。于是「只加 changelog 碎片 /
只改文档 / 只动 `scripts/` 或 `tests/`」这一大类高频提交，在这两步上**白付 6.5s**。
⚠️ 这段是 2026-11 的读数与立论；`GLOBS` 自 ISSUE #6737 起**含 `.md` / `.json`**
（全量档也改成整仓一次扫，「只改文档」不再是白付），见 §13.5.1.0 —— 成本读数按
当时的 5940/1596 记，不要拿它当今天的面。

**改动面两档的扫描面在 ISSUE #2979 撒开了 `IGNORE_GLOBS`**：`--staged` / `--changed`
的扫描面 = **改动面 ∩ `GLOBS`**（`GLOBS` 扩到含 `mjs` / `cjs`），`IGNORE_GLOBS`
只对全量档生效 —— 它是「存量迁移」的白名单，不是「这些文件不用管格式」的白名单
（在它旧口径下，`scripts/**` 的格式没有任何一个判决面拦得到：本地说「跳过」、
平台那格 `ifModify` 不含 ⇒ 根本不执行，#2942 重跑现场点名的三份全在 `scripts/`）。
平台那一格的 `ifModify` 同批扩到 `scripts/**` `tests/**` `tools/**` `e2e/**`

- 根级 `*.config.*`（逐字对账在 `scripts/ci/ci-incremental-gates.mjs` 的登记条目）。
  存量读数（2026-11-04 现测）：新面内 **136 份**未过（`scripts/tests/tools/e2e`
  134 + 根级 config 2），按 #2710 的增量口径「谁碰谁迁」，不随这一格清。

**改法与三条口径**（与 `check-docs-api.cjs --staged` / `check-deps-freshness.mjs --staged`
同源）：

1. **判据面由既有配置现算，不抄第二份目录清单**。`check-format.cjs` 过
   `GLOB_RES` + `IGNORE_RES`（就是 `GLOBS` / `IGNORE_GLOBS` 的两条正则；这一步本身
   已随 ISSUE #2010 挪到平台侧，但 `--staged` 那一档仍按这套口径留着，见 §13.5.1.1）、
   `check-ui-primitives.cjs` 把 `SCAN_DIRS` 交给共享件。抄一份就会漂，而漂移的形态是
   静默的：抄的那份多收一个目录，那类文件的违规从此没人查（§12.12 / §12.18）。
   「读暂存清单 + 判前缀 + 跳过话术 + fail-closed」这套四件套收进
   **`scripts/gates/gate-scan-read.cjs` 的 `skipUnlessStagedTouches()`**（与 `walk()` 当年
   收进同一处同一个理由）—— 实测全仓有 9 处各自手写 `git diff --cached --name-only`，
   这一层是它们的共同地基。
2. **跳过是结论，不是沉默放行**。两步都打印「本次提交未触及扫描面，跳过」，与扫过
   之后的输出在形态上可分辨（§11.23 的「声明 ⇄ 读者」）。
3. **只跳过 check 档**。`--report` / `--update` 是人的动作，照旧全库 —— 否则收紧基线
   会按残缺清单记账。

**实测两端**（同一份检出、同一台 8 核机）：两步合计在「暂存里没有扫描面内文件」时
**7.1–7.3s → 0.4s**（省 ≈6.8s）；「暂存里有 `src/` 文件」时 **7.2–8.1s ≈ 7.2–8.1s**
（多一次 `git diff --cached` 的读，噪声级，无回归）。判据强度一个字不放松 ——
触发面就是「有文件落在扫描面内」，而**只要有一个**就照旧扫全库。

**第三笔账：第二梯队 14 步也各扫一个固定子集（ISSUE #1747 续）**。上面两步是「最贵的
两步」，但它们不是唯一「扫全库的一个子集」的判据 —— 第二梯队 14 步的扫描面全是**固定
前缀**，单项 0.27–1.85s，合计 **≈8.5s**（实测热缓存，8 核）：

| 判据                                                    | 扫描面                                              | 热跑（全库） |
| ------------------------------------------------------- | --------------------------------------------------- | ------------ |
| `check-a11y-rules.cjs`                                  | 读 eslint 配置（不进这一轮）                        | 1.85s        |
| `check-ts-duplicate-keys.cjs`                           | `src/**`                                            | 1.23s        |
| `check-non-null-assertions.cjs`                         | `src/**`                                            | 1.09s        |
| `check-react-updater-purity.cjs`                        | `src/**`                                            | 1.02s        |
| `check-click-keyboard.cjs`                              | `src/**`（`.tsx`）                                  | 0.78s        |
| `check-code-duplication.cjs`                            | `src/**`                                            | 0.72s        |
| `check-form-field-wiring.cjs`                           | `src/**`（`.tsx`）                                  | 0.71s        |
| `check-dead-exports.cjs`                                | `src/lib` + `src/trpc` + 语料 `src`/`scripts`/`e2e` | 0.36s        |
| `check-void-floats.cjs`                                 | `src/lib/**`                                        | 0.59s        |
| `check-function-length.cjs`                             | `src/**`                                            | 0.35s        |
| `check-overlay-z.cjs` / `check-title-bar-clearance.cjs` | `src/components` + `src/app`                        | 0.27 / 0.09s |
| `check-import-alias.cjs`                                | `src` + `e2e`                                       | 0.17s        |
| `check-circular-deps.cjs`                               | `src/**`                                            | 0.15s        |
| `check-inline-style.cjs`                                | `src/**`                                            | 0.09s        |

它们的扫描面**都只是全库的一个子集**（`git ls-files` 跟踪 5952 份、`src/**` 的
`.ts/.tsx` 只有 1078 份），而**只加 changelog 碎片 / 只改文档 / 只动 `scripts/` 或
`tests/`** 这一大类提交根本不在靶子里 —— 实测占最近 60 次提交的 **57%（34/60）**。
14 步各加一档 `--staged`（同一个 `skipUnlessStagedTouches()`，同一个口径），
这一大类提交在它们上面省的 **≈8.0s** 是白拿的。

**这一步实测过、也确实踩到的两个坑（都写进接线判据了）**：

1. **短路点必须在重活之前**。第一版把 `skipUnlessStagedTouches()` 放进 `main()`，
   实测「跳过」档仍要 **211–342ms** —— `require("typescript")` 的模块加载 ≈180ms、
   `check-dead-exports.cjs` 的语料预加载 IIFE ≈340ms 都发生在 `main()` 之前。
   把短路提到它们**前面**之后降到 **32–40ms**。退出码看不出这个差别（两边都是 0），
   所以只能钉在接线判据上：短路行号必须小于该脚本里第一条真 `require("typescript")`。
2. **扫描根常量会被 TDZ 卡住**。「把短路提到 `require("typescript")` 之前」意味着
   它也要提到 `const SCAN_DIR = "src"` 之前 —— 第一版有一半脚本在跳过档直接
   `ReferenceError: Cannot access 'SCAN_DIR' before initialization`。修法是把扫描根
   常量一并上提（它们本来就是配置，没有依赖）。

**实测两端**（同一份检出、8 核、热缓存）：这 14 步在「暂存里没有扫描面内文件」时
**8.5s → 0.5s**（含进程启动，每步 ≈35ms）；「暂存里有 `src/` 文件」时逐条复核
**14/14 照旧真扫**（其中 `check-overlay-z` / `check-title-bar-clearance` 只认
`src/components` + `src/app` —— 只改 `src/lib` 的文件跳过它们是对的，用 `src/app/**`
的探针复核过确实真扫）。判据强度一个字不放松，`--report` / `--update` 照旧全库。

**接线判据**（`tests/doc-check-hook-wiring.test.ts`）：14 步逐条钉「钩子里带
`--staged`」+「脚本真的实现了它」+「短路在重活之前」。抹掉任意一条，
**没有任何别的判据**会看见差异 —— 它只会让每次提交慢一点，慢不会让任何人报错。

**第四笔账：6 份 AST 判据各自把 `src/` 全量解析一遍（ISSUE #1747 续）**。上面两笔账
治的是「扫描面只是全库一个子集」⇒ 输入面跳过（`--staged`）。**这一笔性质不同**：改到
`src/` 的提交里文件**真在面内**，`--staged` 对它完全无效；而 6 份判据判的是**同一批
文件**（`src/**` 的 `.ts`/`.tsx`，实测 1082 份 / 7.3MB），每份各自
`require("typescript")` + `walk` + `readFileSync` + `createSourceFile` 全量走一遍。
省的是**计算重复**，不是代码重复。

实测（8 核，热缓存，同一份检出）：

| 口径                                    | 读数                                   |
| --------------------------------------- | -------------------------------------- |
| 6 个独立进程（改前）                    | `681+629+627+451+462+348` = **3198ms** |
| 一次 `walk`+`read`                      | 35ms                                   |
| 一次 `createSourceFile` 全量（1082 份） | **≈550–800ms** ← 大头                  |
| 各判据自己的 AST 遍历（62 万节点）      | **≈52ms / 遍**，6 遍 ≈318ms            |
| 聚合档（一次解析 + 6×遍历）             | **≈1.3s**                              |

**共享颗粒度：只共享解析产物（`SourceFile`），不共享遍历、更不共享判定。**

- **共享**：`SourceFile` 是 `createSourceFile(fileName, text, target, kind)` 的**纯函数
  产物** —— 同一份文本 + 同一个 `ScriptTarget`/`ScriptKind` ⇒ 逐位相同，共享它
  **不引入跨判据的状态耦合**。
- **不共享遍历 / 判定**：`visit` 是每条判据自己的规则语义。把它一起共享，六条规则就
  混进一个遍历器 ——**改一条的豁免要重读另外五条**（与 §13.5.8.2 那句「缓存的是纯函数、
  不是『某条规则的计数』」是同一条边界）。实测全遍历只 52ms/遍，**不值得动**。

**落点是单进程聚合，不是磁盘缓存**：`SourceFile` 是不可序列化的大对象（1082 份 /
62 万节点），落盘 + 反序列化比重新解析更贵。

**形状：两条腿，判据强度一个字不放松。**

1. **6 份判据仍是独立可跑的脚本**（`node scripts/check-*.cjs`）——黑盒契约、单独退出码、
   单独 `--report` / `--update` / `--staged` **逐字节不变**（用改前脚本对拍过：默认 /
   `--json` / `--with-tests` / `--report` / `--staged` 五档 stdout 相同、退出码相同）。
   每份拆成「**规则本体**（吃已解析的 `SourceFile`）」+「判定」两半，规则本体供聚合档用。
2. **新增聚合档 `scripts/gates/run-ast-gates.cjs`**：一个进程里 `walk`+`read`+`parse` 一次，
   注入给 6 条判据各自的 `main(parsed)`。钩子 D 组那 6 行换成这 1 行（D 组 56 → 51 步，
   计数陈述同步）。

**判定代码一行都不重写**（这是本档最容易做坏的一格）：聚合档用
`captureProcessExit()` 接住各判据的 `process.exit`、`captureOutput()` 接住它的
stdout/stderr，于是**它的判定代码原样执行、打印的每一个字也由它自己写**。重写一遍就是
孪生实现（§12.12），而漂开的形态是静默的：聚合档说绿、单条脚本说红（或反过来），
**没有任何判据会看见**。

**三条不许松的口径**：

1. **每条判据都必须真跑**：任一条红 ⇒ 聚合档 rc 1 且**继续跑完其余各条**（不被第一处
   `process.exit` 打死 —— 那会让后面几条一条都不跑，而「少跑几条」没有任何判据会看见），
   并逐条点名 + 给单条复验命令。
2. **人的动作不走聚合档**：`--report` / `--update` / `--json` / `--with-tests` 一律仍跑
   **单条脚本**（rc 2 拒绝）—— 收紧基线要按单条记账，混在一起会写错账。
3. **`--staged` 短路仍按条判**：6 条的扫描面不同（`check-void-floats` 只认 `src/lib`、
   其余认 `src`）。`loadGate()` 在 **argv 里没有 `--staged` 时** `require` 各判据 ——
   否则判据模块层的 `skipUnlessStagedTouches()` 会在 `require` 当场 `process.exit(0)`，
   把整个聚合档打死。短路判断提升到聚合档按条算；**全不命中则一次解析都不做**
   （不先解析再跳过，与原 `--staged` 同一条口径）。

**实测两端**（8 核、热缓存）：改到 `src/` 时 **6 条单跑合计 3198–3913ms（随机器负载浮动）
→ 聚合档 ≈1.2–1.3s**（省 ≈1.9–2.7s）；暂存全不在面内时 **≈40ms**（一次解析都不做）；
`src/app/**` 在面内、`src/lib` 不在时 **只跑 5 条 + 1 条打「未触及扫描面」**（逐条复核过）。

**接线判据**（`tests/ast-gates-aggregate.test.ts`，8 条）：`--list` 清单与 GATES 表一致、
**聚合档输出与 6 条单跑各自输出逐字节相同**、6 条逐条真跑（不是数个数）、有红时继续跑完
其余各条、抛异常按红算、`--staged` 全不命中则零解析、人的动作被拒、**钩子里 6 条单条脚本
不再各占一行**（否则等于跑两遍）。变异实测：从 GATES 表删一条 ⇒ 3 条用例红；
把 `--staged` 短路写坏 ⇒ 1 条用例红。

**第六笔账：两个「看起来能省」的方向都被实测否决 —— tw4 那两格不能降频，48（现 55）
份 <300ms 小用例不能靠合并省墙钟（ISSUE #1747 续）**。这两个方向是上一轮结尾「我有两个
方向可选、按规矩该您拍板」的那两条，本轮把它们量到了底，**两条都不落地**，账留在这里。

**（一）tw4 报告的拒涨两格：必须每次提交都真跑 —— 它降不了频，只能降成本（降不动）**

先分清**两格的成本根本不对称**（同一个 `RATCHETS` 表里，三格读数差 30 倍）：

| 格                                                | 四次 spawn 的读数（8 核，热缓存）                   | 为什么                                                                                   |
| ------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `tw4-canonical-report.mjs` 第一格（六步里的 ①–④） | `1928 + 1865 + 1940 + 1817` = **7553ms**            | 违规样本 `!bg-subtle` 真问引擎 ⇒ **首次 `canonicalizeCandidates` 付 1.6–1.8s**           |
| `tw4-canonical-report.mjs` 第二格（基线清到 0）   | （上表两次）                                        | 同上                                                                                     |
| `tw4-spacing-canonical.mjs` 两格                  | `56 + 52 + 50 + 45` = **206ms**（第二格 `220+180`） | 沙箱里**没有任何 px 任意值候选** ⇒ `TOKEN`/`PX_VALUE` 正则当场早退，**一行都没问过引擎** |

**那个 1.6–1.8s 是本轮的实测根因，且与「问了多少条」无关**：`import "tailwindcss"` 只
**8ms**、`__unstable__loadDesignSystem()` 只 **15–26ms**（引擎**不**随 import 或建 ds 预热）；
第一次 `ds.canonicalizeCandidates([…])` 或 `ds.candidatesToCss([…])` **1.6–1.8s**（全量类名表
在这一步才建），**之后同实例 0ms**。空沙箱（`src/` 里只有一个 token）单次 `--check` 仍 **1.9s**
—— 那 1.9s 与问了多少条、有没有违规**都无关**（干净沙箱实测 `1992/1799/1934ms`）。

所以两格的每一次运行**都**必须起一个**新进程**（每格 `createGateRepo()` 搭新沙箱）、
**都**要问引擎、**都**付那 1.8s —— 引擎状态跨不了进程，也跨不了沙箱。**「共用一次启动」
在一格内部无对象可共**（同一格自己就起 4 次进程）。这一格「降不动」与 §13.5.8.1 那句
「tw4 那 12.9s 是不可摊平的真工作」是同一件事的第二次取证。

**为什么降频（搬出固定清单 / 只跑一次）不成立**：这六步守的是**全库级不变量里最贵的那条**
—— 「带 `--update` 的每一个棘轮**都**真拒涨」（§11.25 / 台账 E5；份数现算，见上）。六步里 ①–④ 是**行为证明**
（夹具不是空转 / 退出码含义 / 真在计数 / 拦下且不落盘），⑤ 是「基线清到 0 时也不许放宽」
（`if (before && …)` 的短路失效），⑥ 是「拒涨那句话给出可执行的下一步」。**五步缺一不可、
且每一步都只在「下一次有人改这个脚本」时才拦得住** —— 降频 = 把「回潮就响」变成「下次
想起来了才响」，而那正是 §13.5.12 立案的那一族（`check-comment-language.cjs` 自称在跑、
一个执行者都没有）。**搬去 `COVERED_LOCALLY` 只是把成本挪到另一份固定清单成员上**
（`tests/tw4-canonical-ratchet.test.ts` 故意只做静态事实），总墙钟不减。⇒ **维持现状。**

**（二）55 份 <300ms 的小用例：合并省不出墙钟 —— 它们被长尾的**空闲 worker**吃掉了**

先纠正一个读数：**不是 48 份，是 55 份**（清单会长，别在文档里写死，以判据现算为准）。
固定清单 77 份 / 854 例的分布（`--maxWorkers=1` 逐份 time 实测）：

| 分档       | 份数   | 例数 | 逐份时长之和                                         |
| ---------- | ------ | ---- | ---------------------------------------------------- |
| **<300ms** | **55** | 543  | **4.8s**                                             |
| ≥300ms     | 22     | 311  | 40.6s（其中 `ratchet-update-guards` **单份 16.8s**） |

**合并在「隔离跑」里确实很快**（受控探针，40 份合成 8 份）：`1.6s → 0.52s`，**3 倍**。
vitest 自己也算得出来那笔账：「`40 workers spawned · ~90ms startup each (spawn + environment,
per file)`」并建议 `isolate: false`。**但它在真 C 组里一分不省**，因为 C 组有长尾：

| 受控探针（同一份 vitest，4 worker） | 墙钟         |
| ----------------------------------- | ------------ |
| 40 份独立 + 一个 16s 长尾           | **16.5s**    |
| 8 份合并（同样 40 例）+ 同一长尾    | **16.5s**    |
| 20 份独立 + 长尾                    | 16.9 / 16.4s |
| 4 份合并 + 长尾                     | 16.4 / 16.4s |
| 20 份独立 + 长尾 + `isolate: false` | 16.4 / 16.4s |

**真仓库上同向复核**（固定清单 77 份，`--maxWorkers=4`）：全量 **22.0 / 22.1s**，
**只留 22 份大用例 20.3 / 20.7s** —— 那 55 份小用例**合计只值 ≈1.5s（≈7%）**，
而合并后能兑现的**还不到这 1.5s**（合并省的是「文件调度」，而那批本来就排在长尾的
**空闲 worker** 上：`ratchet-update-guards` 一个人占满一个 worker 16.8s，其余 3 个 worker
把 55 份小用例全部吃完还有余）。⇒ **合并 = 3 个新文件换 ≈0 收益 = 纯复杂度**，
与 §13.5.8.1「拆文件只换分配、不换总量」是同一件事的另一个面。

**附带说一句 `isolate: false`**：探针里它也一分没省（16.4s = 16.4s），**且它是判据强度问题
而不是性能问题** —— 复用 worker 会让**文件之间的模块状态与副作用互相可见**，本仓库大量
门禁用例读真仓库文本、起子进程、写临时目录，跨文件共享 state 的失效形态是静默的
（某一份的副作用让另一份「碰巧绿」）。**不在这里开这个口子。**

**结论**：真正能让「每次提交更快」的仍只有 §13.5.8.1 末尾那两条 —— **把大改动拆小**
（改一个基元 142 份 / 1705 例 / 44.2s vs 只加一个 changelog 碎片 77 份 / 867 例 / 23.4s），
以及机器被占满时的 `COMFY_PRECOMMIT_MAX_WORKERS`（降并发）。**这一格的墙钟由长尾决定，
不由那 55 份决定。**

**第七笔账：上面那条「拆小」被补上了执行者 —— 它此前一直是一句没有读者的建议**
（ISSUE #1747 续）。前六笔账治的都是「同一批工作被重复做」，这一笔治的是**另一类洞**：
一条**写在规范里、却被所有机器路径忽略**的出路（§11.23「声明 ⇄ 读者」那一族的典型）。

**「怎么算拆小」的答案不是「少改文件」，而是「让总 CPU 时间小下来」** —— 而这两件事
在数字上是可分辨的：C 组的墙钟由清单份数决定，清单份数由**受影响面**决定，受影响面
又由「改动的文件被多少测试（直接或间接）消费」决定。实测（8 核、热缓存、机器空闲、
`--maxWorkers=4`）：

| 改动面                    | 受影响份数 | C 组墙钟  |
| ------------------------- | ---------- | --------- |
| 只加一个 changelog 碎片   | 0          | **28.3s** |
| `sheet.tsx`               | 10         | ≈30s      |
| `tooltip.tsx`（一个基元） | 65         | **57.7s** |
| `button.tsx`              | 106        | **71.2s** |
| `core/repository.ts`      | 134        | **63.1s** |
| 5 个枢纽文件              | 227        | **90.1s** |

⇒ **分界落在「受影响 60 份」这个量级上**：往下与「不改代码」没区别，往上立刻翻倍。
60 因此是**本仓库自己的数据**划出来的（见 `SCOPE_ADVICE_MIN` 的文档），不是拍的整数。

**归因（`scripts/affected-tests/affected-tests.mjs --attribute`）才是这条建议的实质**：改动面不是
一个数，而是一组**贡献极不均衡**的数 —— 最后那行 227 份里，`src/lib/endpoints.ts`
一个就占 173，另外四个加起来不到它的一半。**不知道这件事，「拆小」就是盲拆。**

**归因怎么拿到改动面**：与主链**同一份清单**（同一条载体 `--changed-stdin`，
ISSUE #2240 那一刀）。原先那一档**不带清单** ⇒ `affected-tests.mjs` 只能读**暂存区**，
而平台侧没有暂存区 ⇒ 归因恒为空 ⇒ 那条「拆小」建议在平台上**从来没生效过**
（只影响提示、不影响判定，但与 ISSUE #2240 同处一处失修）。

**落点与四条口径**（判据在 `tests/commit-scope-advice.test.ts`，从
`tests/hook-affected-launch.test.ts` 拆出来 —— 两者守的是不同的东西）：

1. **只提示、不阻断**。大改动有时**不可分**（一次接口重命名天然横跨几十个文件），
   这是代价问题不是正确性问题 —— 同 §13.5.8.1「抬预算 / 抬并发」那条边界：
   **代价不许伪装成结论**。判据按源码结构钉住建议那一段里**没有任何 `return`**。
2. **只在面大时打**。判定读的是**已经拿到**的清单份数（不额外起一次 git），
   面小时连归因都不去算 —— 否则每次提交白付一次约 220ms 的图构建。
3. **「剩下多少」必须自认是估算**。归因不可加（同一份测试常被多个改动文件共同拉到），
   所以 `总受影响 − 最大那个` **只会偏大**。说成精确值就是给一条对不上的账
   （同上一节「不伪造绿」）。
4. **在起 vitest 之前打**。它讲的是「这次的代价」，而真断言红会把收尾段整个截断 ——
   **真红时恰恰更该看到这个数**（本轮实测踩到过：探针触发一条真门禁，放在收尾的
   建议一次都没印出来）。

**归因必须与主链同源，这是本档最容易做坏的一格**：第一版另写了一份判定，实测
`--attribute` 报 180 / 67 / 3 而主链报 173 / 65 / 2（差在「按路径引用」那一档 ——
主链只对增量面里尚未被其他原因选中的测试做字面量匹配）。多报几份看着无害，
实际是给了一条**对不上账**的建议。现在归因**逐文件调用同一条判定链**
（`resolveAffectedTests`，`importedBy` 图通过参数注入、只建一次），所以它的数
**结构性地**与真正要跑的清单一致。**钉它的用例要两条**：一条逐文件与主链对拍
（拦「两处漂开」），一条拿能手算的夹具把期望值写死（拦「两边同时错」—— 只对拍
的话后者是瞎的，实测把「按路径引用」整体跳过时对拍照样全绿）。

##### 13.5.8.2.1 D 组内怎么排都不省墙钟 —— 省的是「红的那几次」：D0 形态前置档

上面那条否证（D 组不该并发）反过来还有一层，读起来像矛盾，所以单独写：**把便宜的
判据挪到 D 组前面，同样不会让任何一次提交变快**。理由是收尾那个
`for id in A B C D; do wait` —— 四组并行且**全部等完**，墙钟 = max(各组) = C 组，
与 D 内部的顺序无关。结论早到了几十秒，人还是站在同一堵墙前面。

> 「墙钟其实由 C 组决定」不是本节的新发现：`docs/audits/2026-10-16-hook-baseline-map.md`
> 用 9 个样本把它量成了结论（并给出 51 条的逐条耗时基线与「动 D 组省不了墙钟」那句推论）。
> **本节新增的只有「红的那几次」那一格** —— 那份快照量的是绿档，而形态错迟到 87–233s
> 仍然要付满 C 组的墙钟这件事，只有在按 `set -e` 把红的记录逐条念开时才看得见。

**真正被浪费的是红的那几次。** D 组带 `set -e`，一次红的记录里「记到哪一条」就是拦下你的
那一条（后面的没有跑）。⚠️ 念这份账之前先记着一处坑：**失败那一条自己以前不进账** ——
`timed_step` 里裸跑 `"$@"`，`set -e` 在那一行就把整个组截断了，下面的 printf 根本没执行，
于是「最后一条」其实是拦下者**前面**那一条。本轮已修（`"$@" || _ts_rc=$?`：放进 `||` 右侧
不触发 `set -e`，退出码照旧由 `return` 带出去 ⇒ **阻断语义一字未变**，只是失败那条也留下
读数），下面这张表是按修好之后的口径重念的。本机最近 17 次提交里 6 次红：

| 拦下提交的判据                        | 判红时 D 组已跑 | 整条钩子付了多少 |
| ------------------------------------- | --------------- | ---------------- |
| `check-changelog-fragments.cjs`       | 14.2s           | 157.6s           |
| `freshness-gate.mjs`                  | 86.8s           | 208.6s           |
| `freshness-gate.mjs`                  | 111.8s          | 182.4s           |
| `freshness-gate.mjs`                  | 106.4s          | 1181.6s          |
| `render-doc-placeholders.cjs --check` | 142.7s          | 3629.6s          |
| `render-doc-placeholders.cjs --check` | 232.9s          | 2384.4s          |

三次是「跨过一个 00:00 之后的第一次提交还欠一次自证」，两次是「改了源忘了重渲染生成物」
（那一条已随 ISSUE #1975 挪到平台侧，本地不再付），一次是「碎片首行写歪」。**六次全都不是
代码内容的错，却都要付满一堵 C 组的墙才告诉你。**

⇒ 能省的形状只有一个：**在 A/B/C 启动之前**先拿到这一档结论。于是钩子里多了一档 `D0`
（形态前置档，串行）：这六次从 157–3630s 变成 ≈25s，且其余四组根本不启动。

**入选口径**（两条都要满足，缺一条就留在 D 的并行档里）：

1. 判的是**这次提交自身的形态** —— 暂存的内容 / 提交元数据 / 登记台账；违例的修法是
   「改你刚 stage 的东西」，不依赖其它组的结论，也不是「等测试告诉你为什么」。
2. 落在**整组预算**里。这一档是串行的 ⇒ 它的墙钟**就是全部入选判据之和**（并行档不是），
   所以预算按组算、不按条算：一次真实绿提交的读数是 **D0 组 16.1s（步之和 15.4s）**。
   按条筛会放过「一条就吃掉整份预算」的判据 —— 逐条基线见
   `docs/audits/2026-10-16-hook-baseline-map.md`：`文件结构硬规则(R1-R12，R5 硬闸)` 中位 9.4s、
   `jsx-a11y 规则开关⇄判据（§6.12）` **31.3s（一条 > 整份预算）**。这两条**明知同属「形态」
   这一族**也留在 D：**贵的判据放在并行档里是免费的**（墙钟由 C 决定），挪进串行档就是给
   每一次绿提交加税。

**这笔税是拿绿档换红档，不是免费午餐**：一次真实绿提交（本档落地那一笔）里 **D0 组 16.1s**
⇒ 绿提交的墙钟 141s 变 ≈157s（约 +11%），换来那 6/17 从 157–3630s 变 ≈16s。
写下这句是因为它会被人当成免费午餐继续往里加东西 —— 名单与**顺序**都由
`tests/doc-check-hook-wiring.test.ts` 钉住（顺序也是决定：本机账里真拦下过提交的那两条排最前，
让最可能用到的结论最早到），往串行档加一条必须过人的眼。

**2026-12-01 的成员回摆（ISSUE #5595）：串行档只留秒级判据。** 8 条全库扫描判据
（CHANGELOG 碎片 / 环境变量契约 / 每档都有主 / UI-逻辑分离 / 零消费导出 / 视图层取数 /
故事面 / import 别名）在慢机上单条 10~72s、合计约 323s，而同一档在快机上是 11~17s；
把它们放进串行 D0，等于每一次提交都付满整组墙钟，而 §13.5.24 的口径正是「钩子慢过
5 分钟，人就用 `--no-verify`」。这 8 条**原样移到 D 组**（命令一字未改），
推送那一跳的 `check:premerge` 与平台重档照旧执行，判据一条没删、没松；
D0 缩到约 40s。`scripts/base-check/declared-hook-steps.mjs` 的两个名单同批移动
（只挪钩子不挪注册表会被双向对账当场点名），`tests/commit-gate-tier.test.ts`
钉住「这 8 条不在本地档、但仍在钩子与注册表里」，`tests/ship-preflight-d0.test.ts`
按命令认 D0 最小面时不再点名已挪走的 `check-changelog-fragments.cjs`。
把 `git commit` 的墙钟预算抬到 600s（#5585）只是「测量没发生」那一格的兜底，
**不是**让提交变慢的理由。

**五处容易做错的细节（每一处都是本轮当场踩到或量到的）**：

- **代价一律取稳态读数**。第一次跑那批全库扫描会撞冷文件缓存：同一份
  `check-ui-logic-separation.cjs` 在一次连跑 24 条的 burst 里读成 **30.4s**，单独复跑
  两次是 1.8s / 2.4s（与账本中位一致）。拿 burst 的数写口径，会得到一份「谁都不信」的账。
- **记账自己的开销也要量，它会冒充判据的成本**。每步取两次时钟，而 `$(date +%s%3N)` 在
  MSYS 上每次 **fork 约 467ms** ⇒ 一份 14 步的组墙钟 54.0s、步之和 41.1s（差的 12.9s 全是
  取钟的钱），而且这笔钱**就藏在每条步的读数里面**（`UI/逻辑分离硬闸` 读出 4.2s，其中约
  0.9s 是时钟）。改成 bash 5 的内建 `$EPOCHREALTIME`（`timing.sh` 的 `set_now_ms`，
  纯变量展开、零 fork；没有这个变量的 shell 自动退回原路）后：同一方法复测整组 **25.0s**、
  步之和 26.2s —— **两者从此基本重合**（差 <1.5s），说明剩下的钱都是判据自己的。落到真实
  一次绿提交里（本档落地那一笔）读到的则是 **16.1s / 15.4s**；负载窗口不同 ⇒ 这些数与上面
  那份快照同样是**量级、不是承诺值**。⚠️ **跨这条线对比读数时要记得**：本轮之前的逐步账
  每条都含着 ≈0.5–0.9s 的取钟开销。
- **读不到退出码 ⇒ 拦下，不是放行**，两处同口径：D0 是后面四组的唯一前置；而收尾那段
  原来是 `code=0` 默认放行 ⇒ **一个被 OOM 杀掉的组会表现成「tsc 与 vitest 都过了」的绿提交**。
  「判据没跑完」不等于「判据通过」（同 §13.5.15 对「读不到输入时报绿是最坏的一种」、
  §13.6.2 的 `inconclusive` 不是证据）。
- **`run()` 只在 `.githooks/timing.sh` 里定义一份**。钩子现在有两个 `sh -c` 块（D0 与 D），
  各写一份的漂移形态与那份文件头里「两份时钟必然漂成两个刻度」同款 —— 例如后来有人只给
  其中一处加「跳过时不打标签」，两组的逐步账就再也不能并排读，而账本自己不会报错。
  钉它的用例是 `tests/precommit-timing.test.ts`（正向：两处都 source；反向：钩子里不许
  再长出第二份 `run()` 定义）。
- **组的收尾引号并进正文行里时，`sh -n` 不会拦**。本轮重排 D0 就产出了这么一份
  「合法但坏掉」的钩子：`… check-infra-file-size.cjs --staged'` —— 那个 `'` 确实闭合了本组的
  `sh -c`，所以 shell 语法过；但四个解析器（`check-gate-executors` /
  `check-declaration-readers` / `base-check/hook-steps` / §13.1 清单对账）读到的命令多了一个
  引号，而「取 D0 块」的切片会一路吞到 D 组的收尾 ⇒ D0 数出来是 51 步。
  靠人读文件才发现，所以收成两条判据（`tests/doc-check-hook-wiring.test.ts`）：
  **两组的步骤数之和 == 全文步骤总数**，且**没有任何一条命令以 `'` 结尾**。

##### 13.5.8.3 每一次提交的墙钟留在本机（`scripts/gates/precommit-timing.mjs`，ISSUE #1747 第八笔账）

**这一节与上面几笔账的性质不同**：§13.5.8.1 / §13.5.8.2 记的是**一次性测量出来的
结论**（哪一步贵、哪条杠杆通），写完就冻在文档里；而**「我这台机器上刚才那一次
多久」「上一次慢在哪一步」这两个问题此前**根本没有数据源** —— 钩子只把每组一行
`[ok]` 摘要打出来，逐步骤的时长在滚动输出里一闪而过，跑完就没了。

所以这里做的事只有一件：**把每一次的墙钟留下来**，并给一个翻看它的入口。

| 面     | 内容                                                                                                                                                                                                                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 记什么 | 总墙钟 + **A/B/C/D 四个并行组的墙钟** + **D0 那一档的墙钟** + 每一步的墙钟 + **组 C 每一份用例文件的墙钟**（新增，见下面「第九笔账」）+ 本次暂存文件数 + 退出码                                                                                                                                                          |
| 记在哪 | `<检出根>/.tmp/timing/comfy-precommit-timing.jsonl`（JSONL，追加写，**本机、不入库**；`.tmp/` 布局见 §12.8.8）                                                                                                                                                                                                           |
| 怎么看 | `node scripts/gates/precommit-timing.mjs`（最近 10 次）；`--last N` / `--json` / `--clear`；`--files [--last N] [--top N]` 打**某一次**的组 C 全量逐份排名（ISSUE #2769 —— `--last` 在这一档里是「从末尾数的第 N 次」，`--top N` 显式砍线，默认全量；那一次没有 `files[]` 时明写「没有逐份读数」，不冒充「每份都很快」） |
| 谁在跑 | `.githooks/pre-commit` 的 EXIT trap（**被拦下的那次也记**）                                                                                                                                                                                                                                                              |

**为什么记「暂存文件数」**：§13.5.8.1 量出「耗时由改动面决定」（只加一个碎片 77 份 /
28.3s，改一个基元 142 份 / 44.2s）。只有时长没有面就是**半条账** —— 看到 90s 时
第一个要问的是「这次改了多少」。

**为什么不去库、也不放 `log/`**：它记的是「**这台检出**这一次提交」。写进版本库的话，
同仓的并行检出会互相污染（A 的读数变成 B 的账），而「哪次慢」这个问题本来就只有问本机
才有意义。也不放 `log/`：那是**应用运行期**的日志布局（§4「固定写点 + 一次一包」，
归启动编排者），与开发者机器上的钩子耗时不是同一件事。落点是 `.tmp/timing/`（本机作业
目录，§12.8.8；ISSUE #4520 起从 `.git/` 迁来，与 premerge 那份耗时账同址）—— 工作树根用
`git rev-parse --show-toplevel` 现算，不硬编码 `<root>/.tmp`：`git worktree` 建的那一份
是**另一份工作树**（`base-check.mjs` 正是靠 worktree 跑的，硬编码会把它的读数混进
「人提交」的账）。

**它不是门禁 —— 这是本档最该守住的一条口径。** 记账自己失败（没 git、盘满、
文件被锁）只往 stderr 说一句，**绝不影响提交的退出码**：一条记账线路变成提交的
必经之路，迟早会有人为了它 `--no-verify`（同 §13.5.8.2 对「提示 vs 阻断」的边界）。
判据因此落在**形态**上 —— 账本少记一条、记错刻度、或者根本没被钩子调用，
三种都**不会让任何提交红**，只有接线判据看得见。

**时钟要跨平台，且只能有一份。** GNU `date`（Linux / git-bash）的 `%N` 给纳秒；
**BSD/macOS 的 `date` 不认它**（原样吐出那两个字）。所以探测一次，退化到
「秒 × 1000」—— 精度只影响亚秒级步骤的读数，而账本要回答的是「哪一步最贵」。
时钟与逐步计时收在 **`.githooks/timing.sh` 一份**：D 组跑在 `sh -c` 起的**新 shell**
里，外层定义的函数它一个都看不到，而抄两份的漂移形态是静默的（一份用纳秒、一份退到秒，
两处的读数从此不在一个刻度上，而账本会把它们并排摆出来）。同一件事还有一格：
`COMFY_TIMING_SH` 与 `LOGD` **都必须 `export`** —— 未导出的 shell 变量新 shell 读不到，
读不到 `$LOGD` 的形态是「逐步读数落到一个空路径」，**静默地丢掉整组逐步的账**
（第一版就是这么错的）。

**记账挂在 EXIT trap 上，不在收尾那一行。** 被拦下的那次提交**恰恰是最该被记的**
（「为什么这次要我拦你 / 要你重跑」的答案就在时长里），而拦下走的是 `exit 1`，
收尾那一行到不了。顺序也钉住了：**先记账、再删 `$LOGD`**（反了就记不到了）。

**人看的那一档取中位数而不是平均**：单次读数受负载与冷缓存影响极大
（§13.5.8.1 那张表：同一份代码 19.7s → 229s），平均会被一个离群值拉走，
中位数回答的是「通常多少」。输出也只打**最贵的前几步**而不是全量 ——
一屏读不完的表等于没人读。

**第九笔账：组 C 此前只有一个数，而那一个数就是全部（PR #2017 续）**。上面那张表里
「每一步的墙钟」有一条一直没被注意的空白 —— **51 步全在 A/B/D，组 C 是一整块**。而本机
13 次提交把它读成了结论：总时长中位 **1110s**，组 C 中位 **1108s** —— 也就是说这一族里
「哪几条非必要、该挪去平台侧」这个问题，**从来没有任何数据能回答**：D 组最贵的一步在
那一次取样里还只是几十秒量级（取样与现价各在哪儿，见 §13.5.17 末那格），
A/B/D 又与 C 并行（挪走它们省不到墙钟），真正的大头 C 却是个没有明细的黑盒。凭印象砍线
正是 §13.5.8.2.1 反对的那种账（「代价一律取稳态读数」）。

所以这一格只做一件事：**让 vitest 自己把每份用例文件的耗时写出来**，落进同一个本机账本。

| 那一格         | 做法与为什么这么做                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 用什么取       | vitest 的 **junit reporter**：每个文件一个内层 `<testsuite name="tests/x.test.ts" time="0.33">`。`json` reporter 的 `duration` 是**逐用例**的、没有文件级时长 —— 拿它拼只能再自己加一遍聚合                                                                                                                                                                                                                                                                                                                                                                                                                |
| 落在哪         | 钩子的 `$LOGD`（每次新建、随 EXIT trap 删除、**不在检出里**）—— 写进检出就是未跟踪文件，被结构门禁那一套判，且会被下一次 checkout 牵走。平台那一格没有 `$LOGD`，由 `scripts/ci/ci-affected-tests.mjs` 自己造一份同布局目录（`node_modules/.cache/comfy-affected-*`，跑完删掉）经 `LOGD` 交给启动器（ISSUE #2074）：此前这一格**没有账本**，复跑面每次都退回整块、对账也没做成                                                                                                                                                                                                                              |
| 怎么不顶掉输出 | **`--reporter=default` 与 `--reporter=junit` 两个都给**：只给 junit 会把人类可读的输出整个换掉，而真红那一屏是唯一能读的东西（由 `tests/hook-affected-launch.test.ts` 钉住）。唯一例外是 quiet 档（`--reporter=dot`，平台日志预算）：已经有人读的出口时**不再叠 default**，否则同一跑打印两遍，正好把 102400 字节的预算作废（`junitReportArgs` 的 `withDefaultReporter`，ISSUE #2074）                                                                                                                                                                                                                     |
| 清单谁念       | quiet 档换掉的是**逐一打印的那一份**（`dot` 只打点），于是「这次跑了哪些用例」在平台日志里**一个文件名都没有**，只剩 `Tests N passed` —— 而清单里排在最前面的是**固定清单**（份数**不写在本文里**：现值取 `FIXED_STRUCTURAL_TESTS.length`，一条命令的取法见本节末「日志预算的另一半」那一段），它们才是「这次守的到底是什么」的答案，总数答不了。所以 `affected-launch-file-list.mjs` 在 quiet 档把**送进 vitest 的那一份清单**逐行念一遍（默认 200 行封顶，超出只念条数；**只打、不为它多起一次 vitest**、不改任何判据）。不 quiet 时不打 —— 默认 reporter 已经打过了，重复打印会把那一档的预算又作废一次 |
| 两块 / 两遍    | 每块、每遍各一个文件。合并按 `(块, 遍)` 升序、**后写的覆盖先写的** ⇒ 隔离复跑那遍赢。拿首跑那组数排序会把**负载**读成**文件的成本**（§13.6.4 那一族）                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 分母           | 同目录落一份「这次真正跑了哪些文件」的清单。没有它，「junit 里只有 88 份」与「清单就是 88 份」在账本里**逐字同形**，而前者意味着两份文件一次都没被计时 —— 缺的份数被点名，且明写「不是 0 秒」                                                                                                                                                                                                                                                                                                                                                                                                              |
| 对账           | 报表给「分文件之和 ⇄ 组 C 墙钟」两行对照：junit 的 `time` 只算**测试阶段**，不含 vitest 启动、收集/transform 与 worker 拉起。所以这张表用来**排序**，不能当墙钟用                                                                                                                                                                                                                                                                                                                                                                                                                                          |

**第一份真实排序**（机器空着时跑的一轮完整组 C：90 份全部取到读数、零缺失、零解析丢弃）：

| 那一格       | 读数                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 分文件之和   | **692.9s**（同一次组 C 墙钟 1108s ⇒ 差的 415s 是启动 / 收集 / transform / worker 拉起与并发摊薄 —— 见上面那条「对账」） |
| 每一份的分布 | 最长 **93.0s**、p90 21.9s、**中位 2.0s**、p10 0.0s、最短 0.006s                                                         |
| 头部集中度   | **前 15 份占 69.9%，前 30 份占 91.0%** —— 剩下 60 份合计约 63s                                                          |

这张表把「砍哪几条」从一个开放问题变成一个有分母的问题：**要动的不是那 51 步（它们在
那一次取样里最贵也只是几十秒量级，见 §13.5.17 末那格），而是这十几份重档**。而它们贵的原因恰好就是负载假红的来源 —— 前 20 份里
**15 份真起子进程**（`spawnSync` / `execFile`）、**5 份建 git worktree**、1 份碰网络：
超订的那一份从「等 CPU」变成「等子进程」，表现就是 `Test timed out in 30000ms`
而单跑全绿（§11.13 / §13.6.4 立过案的那一格）。最贵的一份 `base-check.test.ts` 93.0s
同时是这三样的交集（起判据脚本 + 建 worktree + 自己带超时话术）。

**这份排序只是第一轮（n=1）**：谁「经常」抽红要用跨次的方差判，而方差要第二、第三轮
才出得来（账本已经存得下 —— `files` 一格一条记录，报表取的是中位数并标注「N/M 次有记录」）。
拿 n=1 就动手把某条降级，等于把一次观测当稳态读数（§13.5.8.2.1 那条）。

它是**读数**，与 §13.5.10 那条「提示 vs 阻断」同口径：不进 D0、不改变任何退出码，
`--junit-dir` 没递到时连一个字都不加（人自己跑 `node scripts/affected-tests/run-affected-tests.mjs`
的形态与今天逐字相同）。

**布局只有一份出处**：清单文件名与 junit 前缀定义在账本那一侧（`C_MANIFEST_NAME` /
`C_FILES_PREFIX` / `cFileXmlName`），写的一侧 import 它。抄成两份的漂移形态是静默的 ——
改名那侧照常跑、读的那侧从此读不到，而「读不到」在这一格长得和「这次没有读数」一模一样。

**日志预算的另一半：quiet 档要自己把清单念出来**（ISSUE #2683 的现场）。上面那条
「quiet 只换 reporter」买到了「结论不被逐文件的行挤出去」，代价是**「跑了哪些用例」
在平台日志里彻底消失** —— `--reporter=dot` 只打点，`.cnb.yml` 那一格是 quiet，于是
一屏日志只剩 `Tests 1116 passed (1116)` 这类总数。而清单里排在最前面的是**固定清单**
（`scripts/affected-tests/fixed-structural-tests.mjs`；**份数不写在本文里** —— 它随每次加判据变动，而「文档里那份数」
没有任何判据会因它漂开而红，写下来就是一份会过期的读数且没人收到账。要现值就跑一条命令：
`pnpm exec node -e "import('./scripts/affected-tests/fixed-structural-tests.mjs').then((m) => console.log(m.FIXED_STRUCTURAL_TESTS.length))"`
—— 这也是上面 §13.5.8 那句「现值以 `FIXED_STRUCTURAL_TESTS` 为准」的唯一取法）。
这份清单守的是**全库级不变量**：日志实现只有一处、lib 的 Node-only
声明口径、core 骨架单一事实源……，它们才是「这次守的到底是什么」的答案 —— 总数答不了。

> 平台对单次日志的硬上限是 102400 字节、**保留尾部**（见 `affected-launch-log-budget.mjs`
> 的文件头）。所以这份清单打在**起 vitest 之前**、紧接着 `reporter：dot` 那行 —— 它落在
> 尾部保留区里，与「失败明细 + 汇总行」同侧；截掉的仍是更早的东西（环境读数那一批）。

处置只加一处**读数**，判据一个字不动：`affected-launch-file-list.mjs` 的 `fileListReport()`
拿**送进 vitest 的那一份清单**（不是从 junit 反读的实到结果）逐行念一遍。

| 那一格   | 口径与理由                                                                                                                                                        |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 什么时候 | **只在 quiet 档**。不 quiet 时默认 reporter 已经逐文件打过了 —— 再打一遍就是把 102400 字节的预算作废两次（同 `junitReportArgs` 的 `withDefaultReporter` 那条）    |
| 打什么   | 送进 vitest 的清单本身。**不额外起一次 vitest**、不解析 junit ⇒ 这一档买的是可读性，不是第二份证据                                                                |
| 封顶     | 200 行（`MAX_LISTED`）。几百份的名单本身也是预算的消耗方，而改名 / 依赖升级那种改动面能到几千条 —— 那时「结论」比「名单」重要                                     |
| 截断     | 必须念出来（「另有 N 份未列出」）。「少打一份」与**「少跑一份」在日志上长得一模一样**，静默截断正是本仓立案最狠的那一族（§13.5.8 的反面）                         |
| `--full` | 那一档的「清单」是 vitest 自己收集的全集，逐份列出来只会把预算吃光 ⇒ 只念一句「本档不逐份列出」。不静默：读的人要能分辨「这一档本来就不列」与「列清单这件事坏了」 |

它同样是**读数**：不进 D0、不改任何退出码，
`tests/hook-affected-launch.test.ts` 的「跑了哪些用例这一格」一组钉住它（不 quiet 一个字都不打、
逐份列、超封顶必须点名、封顶是 200、空清单不许静默、以及两个调用点的形状）。

**清单的另一半：每份用例跑了多久**（ISSUE #2683 的第二问）。上面那条让「跑了哪些用例」
回到了日志里，但在平台上**一个时长都没有** —— 业主读到的下一句就是「跑哪一个耗时多少
也要加上」。用时其实一直在 junit 里（那条流本来就有，见上表「用什么取」），问题只在
**读它的链只有钩子的收尾账**：`ci-affected-tests.mjs` 的收尾复述念的是「分文件读数
**N 份**」（份数），而账本目录随这一跑被删 ⇒ 「这一跑跑了哪些」与「那一份多贵」分住在
两个读者面，平台只拿得到前者。

处置同样只加一处**读数**：`affected-launch-file-timing-report.mjs` 的 `fileTimingReport()`
把 junit 里读回来的逐份用时排成一段，由启动器在**收尾**（`flush`）打出来 —— 清单回答
「跑了什么」（起 vitest 之前），这一段回答「各自多久」（跑完之后读 junit），两句读完才算
读完了这一格。

| 那一格     | 口径与理由                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 什么时候   | **只在 quiet 档**（同清单那一份）：不 quiet 时默认 reporter 已经逐文件打了行，再打一遍是把预算作废两次                                                            |
| 取数在哪   | `collectFileTimings`（`precommit-timing.mjs`，账本布局的唯一读者）。启动器**转出**它的出口而不是自己扫目录 —— 抄一份文件名正则的漂移形态是静默的                  |
| 排什么     | 用时前 15 份（`TIMED_SHOWN`，降序）+ 门槛以上的最慢 5 份（`SLOWEST_SHOWN` / `SLOWEST_MS`）+ 其余一份总账。逐份打 108 行就是把这 200 行的预算作废第二次            |
| 合计是什么 | **各份相加，不是墙钟**（并发下这些文件同时在跑）。这一句必须念 —— 不说就会被当成「这一格跑了多久」（上表「对账」那一行同一条理由）                                |
| 截断       | 念出省了多少行（「其余 N 份合计 …」）。「少打一行」与「少跑一份」在日志上长得一模一样                                                                             |
| 读不到     | 打「**读不到**（没有 junit 读数）—— 不是「每份都很快」」。全量档没有清单 / 账本目录没造出来 / junit 一份都没写出，三种形状在这一格同形，都**不编数**（§13.6.4.1） |
| 缺份       | 进了清单但 junit 里没有它 ⇒ 单独点名并明写「别读成它们很快」。那一份是**一次都没被计时**（加载即炸 / 被跳过 / reporter 没记上）                                   |

判据一个字没动：不改退出码、不改复跑面、不碰任何预算。钉它的是
`tests/hook-affected-launch.test.ts` 的「逐份用时：读数怎么排成给人那一段」一组
（不 quiet 一个字都不打、每份与自己的数挨着、降序、超封顶念出省了多少行、封顶值、
无最慢项时不打空标题、读不到两种形状、缺份点名、真喂一份 junit 走一遍取数、以及接在
收尾那一段的形状）。

**合并带进来的那批代码让启动器越过 900 行硬闸时，切线是「判决链 / 起进程」**
（PR #2688 的现场）。旁支那边已经在 829 行上又拆过一刀（「改动面归因 ⇒ 拆小建议」整格
进了 `affected-launch-scope-advice.mjs`）；与 master 的 oxlint 那一批合起来仍然越闸 ——
越闸的形态**不是报错**，是 `check-infra-file-size.cjs` 恒红、所有人的提交停在门口，
所以出口只有再拆。

这一刀切的不是长度，是**职责**：留在启动器里的是**判决链**（第 1 遍是什么档、复不复跑、
逐文件补跑、退哪个码），出列的是**起进程那一层** —— 并发怎么定（`resolveMaxWorkers`）、
清单怎么切（`planLaunches`）、入口在哪（`resolveVitestEntry`）、子进程输出怎么抓
（`spawnVitest`），新落点 `affected-launch-spawn.mjs`。

两条口径跟着走，都不是可选的：

- **调用点按真实落点 import**（机制层不转假出口）：转一层的话，「搬走了」与「还能用」
  这两件事长得一样，而下一次搬动就没人知道该改哪一处；
- **`@ts-nocheck` 是随代码走的既有声明**：那批函数原本住在一份带 `@ts-nocheck` 的脚本里
  （「提交门槛脚本、无类型消费方」），出列时不带上它，一整套 `TS7006` 会当场变成
  「新增脚本的存量红」—— 而棘轮对新增零容忍，那是**用一条假红换一条真红**。

**判据**：`tests/precommit-timing.test.ts`（22 条，其中 6 条是这一格的：分母与缺失点名、
首跑 ⇄ 复跑谁赢、没有清单不许冒充分母、报表只打前 10 且不许把外层汇总当一个文件、
旧记录不许打空表、`--junit-dir` 的接线与「shell 里不解析 XML」）+
`tests/hook-affected-launch.test.ts`（7 条判分文件读数 + 6 条判「跑了哪些用例」那一格：不 quiet
一个字都不打、quiet 逐份列出且说明这是唯一出处、超封顶必须点名、封顶是 200、空清单不许静默、
两个调用点的形状）。分文件读数那 7 条是：没有账本目录就一个字都不加、两块两遍各一个
文件、`runChunk` 真把参数拼进两次 spawn、**写侧生成的路径喂读侧解析器**的往返、清单写不进
去时回 false 不抛、quiet 档只叠 junit 不叠 default（两遍都不许重复打印））。8 条判记账/读账的往返与边界
（落点在 `.tmp/timing/`、追加不打乱前面的、解析不出的读数被丢弃并计数、不在检出里不报错、
报告形状、`--last` / `--clear`、半截行容错），3 条判**接线**（钩子两处 source 同一份、
D 组的 `run()` 走 `timed_step`、`COMFY_TIMING_SH` 与 `LOGD` 都导出、trap 里先记账
再删目录）。抹掉任意一条，**没有任何别的判据会看见差异**。

#### 13.5.9 依赖漏洞扫描棘轮（`node scripts/gates/check-dependency-audit.mjs`，ISSUE #1331）

**它补的是「发现」这一步，不是「修」这一步。** 本仓此前没有任何依赖漏洞扫描（无
`pnpm audit` 门禁、无 dependabot/renovate），`pnpm-workspace.yaml` 里那几条
`overrides` 的注释就是证据：每一次都是「有人恰好发现了 → 手工查传递路径 → 手工写
override → 手工写注释解释为什么」，而**「这次忘了查」没有任何反馈**。实测开立时的
一个例子足够说明问题：`js-yaml` 的修复版 `4.3.2` 早已发布，仓库里躺着 `4.3.1` ——
没有任何机器路径会提醒这件事。

**判据形状三条，都是刻意的**（细则在脚本头，改判据前先读它）：

1. **按 `(包名, advisory id)` 记账，不按计数。** 计数口径下「修好 1 个、引入 2 个」
   要总量变大才失败，而引入的那 2 个无人知晓 —— 与 13.5.1 对「按文件判定」讲的是同一个道理。
   用 advisory id 做键还有个副作用是想要的：同一条漏洞换了引入路径**不算新增**。
2. **双向拦**（与 §12.12 那条台账型判据同口径）：基线外出现新条目 → 红；基线里的条目
   **已经不再命中** → 也红。只写「不许新增」的话，收敛掉一份却把条目留在台账里，
   这张表就失去记账能力。
3. **每条基线必须有 `reason`。** 空 reason 判红 ——「登记了但没人写为什么现在修不了」
   的条目没有记账价值，它只是把红换成沉默。

`--update` **只许降**：可以删掉不再命中的条目，**拒绝把新出现的条目写进基线**（否则
`--update` 就是放宽棘轮的后门，与 13.5.1 / 12.13 同口径）；唯一例外是基线文件不存在时
的首次记账，而它写下的 `reason` 一律为空、随后每一轮都会被判红，直到有人逐条补上原因。
`RULE_VERSION` 管的是「拦哪些严重级」这类**判据口径**变更 —— 旧台账与新判据不是同一个量。

**为什么它不在 `.githooks/pre-commit`，而在 `pnpm check:all`**：这是**网络请求**
（依赖 registry 可达性）。塞进每次提交会把「离线 / registry 抖动」变成提交失败，与
13.5.4「按需召唤」那一层的分层一致。同一条理由决定了脚本内部对三种形态的区分：

| 形态                           | 判定                                   | 为什么                                                         |
| ------------------------------ | -------------------------------------- | -------------------------------------------------------------- |
| 拿到可解析的 JSON              | 正常判定（有无漏洞由台账说）           | ——                                                             |
| 命令起来了但没有 JSON（离线）  | **未扫描**，退 0，话术禁止出现「干净」 | 离线不是「依赖干净」；把它印成绿会把下一次的真红一起吞掉       |
| stdout 不是 JSON / pnpm 没起来 | **判红**                               | 这是判据自身坏了，与网络抖动不同形；静默跳过的判据等于没有判据 |

跨平台侧照 §9.5 的口径三处同步：`scripts/gates/quality-gate.mjs` 的 `GATES`、
`scripts/gates/quality-gate.ps1` 的 `$Blocks` 与 `-Mode` 单选值、上面那张跨平台动作对照表的
一行（`check-ps1-consistency.mjs` 会核对登记的脚本真实存在）。顺带把 `quality-gate.mjs`
里「用 node 直跑门禁脚本」那条分支从只认 `.cjs` 扩到也认 `.mjs` —— 只认前者会把新的
ESM 门禁当成 pnpm 参数送出去。

**PS 侧的既有缺陷（① 本刀修、② 由 #1338 收口、运行器层另立 #1345），记清楚形状**：① `quality-gate.ps1`
**整份脚本此前解析失败** —— 第 56 行那个正则写在双引号串里用了 `\"`，而 PowerShell 的转义符是
反引号不是反斜杠，于是字符串被提前结束；`[Parser]::ParseFile` 在 PS 5.1 与 pwsh 7 上**各报
3 个错**（本机实测），`-Mode` 给什么都进不了脚本体。它由 `fbabbc25` 引入，而**当时没有任何
自动化执行者会去解析 `.ps1` 的语法**，所以这件事一直红不出来。本刀为了验证「两侧清单一致」
这句必须先修它（改单引号串）；现在两宿主都是 0 个 ParserError，且**这类失效有了执行者**
（`tests/quality-gate-ps-precheck.test.ts` 扫 `scripts/` 与 `tools/` 下每份 `.ps1`）。
② 修完 ① 还剩一条挡在前面，已由 **ISSUE #1338** 收口：那条依赖一致性预检比的是
`pnpm-lock.yaml` 与 `node_modules/.pnpm/lock.yaml` 两个文件的 **SHA256 是否相等**，而这两份
文件**本就不同形**（实测 13068 行 vs 12910 行、顶层键顺序不同、根锁文件含 2 个 `---` 文档分隔
而 `.pnpm` 那份没有，且两者由同一次 install 写下、mtime 只差 1 秒）⇒ 预检**恒 FAIL**、
走不到 `$Blocks`；而它下面打印的差异明细用的正是 Node 侧那份语义比较器，结论恰好是
「实质一致」——**同一段里两个结论互相矛盾**。同一个坑 `prepare-local-run.ps1` 早就修对并把
理由写在注释里，只是没被复用到门禁这一处（AGENTS 硬规则 24「写之前先查有没有现成实现」的
反面教材）。现在判决与明细共用 `scripts/lockfile/diff-cli.mjs` 的退出码（0 一致 / 1 实质差异 /
2 判不了），并把**「判不了」与「不一致」分成两条话术**（`[DEP-JUDGE]` / `[DEP-DRIFT]`）——
判据自身跑不起来时 Node 默认退 1，不分开就会把「判据没了」报成「依赖陈旧、去重装」。
修完之后的实测读数：**预检这一半成立** —— 三态各自说话（`[DEP-JUDGE]` / `[DEP-DRIFT]` / 放行），
`-Mode dependencyAudit` 不再停在预检。

**但当时随本刀写下的那句「第一次真的跑到门禁本体」是错的，由 ISSUE #1345 订正。**
错因是证据选错了：`==>` 那行 label 是脚本在 `&` **之前**用 `Write-Host` 打的，进程起没起都会
出现，拿它当「跑到本体」的证据等于钉一个假绿（`tests/quality-gate-ps-precheck.test.ts` 当时
钉的就是同一个弱标记，所以用例跟着一起绿）。走进 `$Blocks` 之后 `Invoke-Check` 还叠着三条
通道，让 `Cmd = "node"` 那两条门禁（`format`、`dependencyAudit`）**不论子脚本做什么都是绿的**：

1. 它给 `^(pnpm|npm|node)$` 一律拼 `.cmd`（`ac62b64d` 引入的假设），而本机 `node` 是真
   `node.exe`、`node.cmd` 不存在（`Get-Command node.cmd` → NOT FOUND）⇒ `&` 连进程都没起。
   对 pnpm/npm 拼 `.cmd` 是对的（裸名会解析到同名 `.ps1`，受执行策略摆布）。
2. `&` 起不来时 PowerShell 只发一条非终止错误、**不写 `$LASTEXITCODE`**，于是下一步读到的是
   **预检那次成功调用留下的 0** ⇒ `[OK] ... passed`、整体退 0。定性证据：同一条命令直跑子脚本
   一定打得出 `[dep-audit]` / `[format]`，而这两行在 PS 侧一次都没出现过。
   （排除了另一种猜测：`$null -eq 0` 在 pwsh 7 是 False，所以那个 0 是陈旧值不是空值。）
3. 子进程的 stdout 默认进函数的输出流，和 `return $code` 拼成数组
   （实测 `Object[] ["child-marker-line", 0]`）⇒ 即便进程起来了，判决也不是纯退出码、
   输出还被吞进变量里看不见（旧形状下 pnpm 那几条门禁的输出同样是被吞掉的）。

现在的形状：命令按 `<name>.cmd` → `<name>` 候选解析，解析不到直接 `[FAIL][GATE-NOEXEC]` 退 127；
调用前 `$global:LASTEXITCODE = $null`（实测两宿主一致：失败启动后仍为 `$null`，成功启动必写
真实码），调用后仍为 `$null` 同样判 `[GATE-NOEXEC]`；子进程输出经 `| Out-Host` 落宿主，返回值
只剩退出码。**口径（可迁移到别的判据）：证明「某一步跑过了」只能拿那一步自己的输出当证据。**
Node 侧 `quality-gate.mjs` 不受这条影响（`result.error` + `status ?? 1`），已核对，不再写第二份。
回归用例见 `tests/quality-gate-ps-precheck.test.ts` 里「运行器真跑」那组。

**首批落地的读数**（2026-10-01 本机）：`pnpm audit --json` 当时报 **10 条
high/critical**（其中 1 条是 `next` 的 **critical**），**全部有同 major 的现成修复版**，
所以走的是「修掉」而不是「登记」：`next` 与 `eslint-config-next` 到 `16.3.8`，
`js-yaml` / `fast-uri` / `undici` / `brace-expansion` 按 major 加 `overrides`
（`brace-expansion` 有两条 major 同时中招，键上必须带 major，写一条全局 override 会把
1.x 的消费方顶到 5.x 的 API 上）。修完重数 **0 条**，台账为空。
**`moderate` / `low` 那 15 条本轮不纳入判据**，理由是台账噪声会淹没真新增 —— 要收窄这个
口径就改 `BLOCKED_SEVERITIES` 并同步 `RULE_VERSION`，别在调用点各写一份。

**`moderate` 那批的现状已由 ISSUE #1623 重收一版**（这是「口径也更新一版」那句的落点，
别只把包升掉就完事）。上一段那句「15 条不纳入判据」在案时**没有区分「修不了」与
「还没人去修」**，而 #1623 实测把它们分开了：

| 那批的构成                                    | 处理                                                                     | 读数                                    |
| --------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------- |
| **9 条有最小可达修复版**                      | 走 §13.5.9 出路①（`overrides` 升到 registry 给的 patched），**全部升掉** | `pnpm audit` 的 moderate 命中 **9 → 0** |
| 1 条 low（`elliptic`）+ 1 条 high（`braces`） | **无修复版**，留台账（各写了 reason）                                    | 不变                                    |

所以「moderate 不纳入判据」这条口径现在管的是**真的修不了的那一类**，不再是「整档不看」。
这个区分值得记下来：**噪声的来源不是严重级，是「登记了却没人写为什么修不了」** —— 那
9 条有修复版的留在「不判」里，等于让真实可收敛的存量躲在一条噪声论证后面（同 §11.23
那族：**声明写得出来不算数，有人去读、去修才算**）。

顺带量出一条更普遍的教训：`overrides` 的版本号**会被新 advisory 追上**。本批里
`fast-uri@3`（`3.1.7` → `3.1.8`）与 `brace-expansion@1`/`@5`（`1.1.20`/`5.0.11` →
`1.1.21`/`5.0.12`）三条**本来就是 #1331 那一轮填掉的**，而 advisory 库后来把同一个库的
**另一条** advisory 的 patched 提到更高 —— 于是「已修过」的 override 反而落回受影响区间。
**修完不是终点**：`pnpm audit` 每次跑都会重新问一遍，这正是它不进钩子（网络请求）却必须
在 `pnpm check:all` 里跑的理由。

**2026-11-01 那一轮：台账清零，八条全走「修掉」而不是「登记」**（ISSUE #2989 的同批，
「台账只许降」那条现在退化成一句「这份文件里还剩几条」）。
`受影响用例` 那一格在 PR #2982 上并没有跑这条判据（那一格跑的是 `tests/dependency-audit.test.ts`
的夹具输出），但同一屏里 `pnpm audit` 的真实读数已经摆着：high 命中 **0 → 8**。
八条**全部有现成修复版**，于是按出路①各走一步：

| advisory                                                | 落点                                               | 处置                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `happy-dom#1243084` / `#1243623`                        | `vitest` 的环境（devDependency）                   | **21.0.4**（跨大版本：两条的 patched 分别是 `>=21.0.4` / `>=21.0.0`，取交集的最小可行版） |
| `markdown-it#1242600` / `#1242672`                      | `typedoc > markdown-it`（只在 `pnpm docs`）        | `overrides` `markdown-it@14` → `14.3.3`                                                   |
| `undici#1243113` / `#1243473` / `#1243475` / `#1243478` | `shadcn > @shadcn/registry` / `> @dotenvx/dotenvx` | `overrides` `undici@7` → `7.30.1`                                                         |

**happy-dom 那一步为什么是跨大版本**：两条 advisory 的受影响区间是 `>=17.0.0 <=21.0.3`
与 `<=20.14.6`，20.x 里**没有**同时躲开两者的版本 —— 20.14.6 是 20 线最后一个，而
`>=21.0.4` 才同时出两个区间。它只在测试环境（`environment: "happy-dom"`）里跑，
不进运行时不进产物；风险面是「大版本的行为差异」，所以改完必须真跑一批 DOM 用例
（本批实跑 `src/components/studio/**` 与 `src/app/api/logs/**` 共 31 份 / 257 条，全绿）。

`overrides` 那两条是**抬已经存在的键**（`undici@7: 7.29.1` → `7.30.1`、
`markdown-it@14: 14.3.1` → `14.3.3`），不是新加规则 —— 上一段那句「override 的版本号会被
新 advisory 追上」在这一轮又兑现了一次，两条都还在原键上，只是 patched 抬高了。
台账随后被 `--update` 收紧到 **0 条**（`braces#1240992` 那条已随上一轮消掉，双向拦把它点名出来）。

判据由 `tests/dependency-audit.test.ts` 钉住：键的形状、严重级筛选、引入路径按 registry
的**真分隔符**切（裸 `>`，首段 `.` 是工作区根 —— 按 `" > "` 切会得到一整段没人看得懂的
字符串，这是本机跑真 `pnpm audit` 时量出来的）、双向拦、空 reason 判红、`--update` 拒绝
新增且**被拒之后基线文件没被动过**、以及三种 registry 不可用形态各一条。跑真脚本的那几组
用 `--fixture` 喂固定 JSON：把外部 registry 当测试依赖会让这盏灯随上游 advisory 自己变红，
那时红就不可归因了。

#### 13.5.10 引用门禁步骤：写标签，不写序号（ISSUE #1374，签字口径）

**口径**：引用 `.githooks/pre-commit`（或仓库根 `.cnb.yml` 里的某一步）的某一步，一律写
**日志里打印的标签** —— `── check: <标签>` 那一行的 `<标签>` —— 或直接写那一步跑的脚本名。
**不写「第 N 步」**。

**为什么序号不能用**：钩子早已是「组 0 + D0 串行前置档 + A/B/C/D 四个并行组」，「第 N 步」在这份形状上
没有唯一解释。同一批文档里混着两种口径（「branch-guard 算第 1 步」与「判据从第 1 条起算」），
立案时实测的错位：`check-title-bar-clearance.cjs` 写作「第 3 步」而它是 D 组第 4 条、
`check-ui-logic-separation.cjs` 写作「第 3 步」而实际第 5 条、`check-app-port-vectors.cjs`
写作「第 11 步」而实际第 8 条、`check-ui-primitives.cjs` 写作「第 12 步」而实际第 9 条、
`check-overlay-z.cjs` 写作「第 27 步」而实际第 22 条、`render-doc-placeholders.cjs --check`
写作「第 26 步」而实际第 21 条；**另有三处（§12.17 / §18.8）把 C 组固定清单里的用例称作
「pre-commit 第 23 步」—— 那里根本没有序号可言**。序号也不属于任何现有事实核，
所以每给 D 组追加一步，文档里那批数字就整体错位一次 —— **表现不是红，是指到别的判据上**，
比找不到更糟。

**标签从哪来**：`grep -n '^  run "' .githooks/pre-commit` 逐字取，或跑一次提交看 `── check:`
那些行。D 组当前的标签里，`文件结构硬规则(R1-R12，R5 硬闸)`、
`UI/逻辑分离棘轮(--strict)`、`生成态文档与源同步`、`文档引用与权威源一致` 这几个是最常被引用的。

**判据**：`scripts/gates/check-doc-references.cjs` 的 `checkGateStepIndexRefs()`（= `pnpm doc:check`，
已在 pre-commit 的 D 组「文档引用与权威源一致」这一步）。同一行既要出现 `第 N 步`，
也要出现 `pre-commit` / `.githooks` / `CI` 才报错；**有主人的过程序号**
（§2.2 的第 5 步、`prepare-local-run.ps1` 的第 3 步）不在此列，
描述这条口径本身的句子带纠正词即豁免。
**刻意不扫** `changelog.d/**` 与 `CHANGELOG.md`：碎片是当时那次变更的账本（13.10.5），
里面的序号是历史事实，回头改写等于伪造证据 —— 这条边界由用例「历史碎片不被扫」钉住。

**序号的近亲：门禁的步数也不要写（ISSUE #1407，签字口径 (a)）**。立案现场是 `docs/standards/11`
那节写着「`.githooks/pre-commit`（24 步）」（这个数字早已过期，别再照它数），外加抄了清单的前 6 行 ——
那一天钩子的真实形状是 **组 0 + A + B + C + D，D 组 27 条**（当场读数：
`grep -c '^  run "' .githooks/pre-commit` = 27；此后钩子注释里连这个数都不写了，
`tests/doc-check-hook-wiring.test.ts` 判的是「散文里不出现 `N 个判据脚本`」（ISSUE #5473））。
所以那句不是「将来会过期」，是**当场就已经是错的**，而没有任何东西会变红：步数既不是序号、
也不属于任何事实核，与上面那条「不写第 N 步」是同一个失效机制。
**副本是另一半**：#1404 给「§13.1 清单 = 钩子 D 组」装判据时照出，那份**权威清单自己**都漂了 5 步 ——
抄一份的部分清单只会更难保持正确。所以 §11 现在只留指针（唯一出处 = §13.1 / `.githooks/pre-commit`），
不抄命令、也不写步数。
判据是 `checkGateStepCounts()`（同在 `pnpm doc:check` 里）：同一行出现裸计数（`24 步`）与
`pre-commit` / `.githooks` / `CI` 即报错；命中「第 N 步」的行交给上面那条报，**不双报**；
豁免集合与那条共用（新增 `不再` / `过期` 两个纠正词）。
两条边界用例钉着：§11 不许再出现 `✅ node scripts/check-*` 那种命令副本；
`prepare-local-run.ps1` 那种**有主人的过程计数**不误伤。

**顺带修掉的同族缺陷**（`tests/check-doc-references.test.ts`）：四处「已接入 main 流程」的老写法是 `expect(mainBody).toContain("checkX()")`，而把那一行前面加 `// ` 注掉之后
**它仍然绿**（注释行里也含同一段字面量）—— 也就是「接入判据」自己是假判据。
改成 `isCalledInMain()`：要求它是一行独立语句（行首只有缩进、行尾是分号），
并补一条「量具自己没坏」的对照用例（同一形状的 `wired` / `muted` 两段源码，前者真、后者假）。
这与 13.5.8 末尾那条「在场判据要解析、不要 `toContain`」是同一条纪律的第二个载体。

#### 13.5.11 eslint 增量缓存的依赖指纹失效（`scripts/eslint-cache-fingerprint.mjs`，ISSUE #1399；#3157 起已退役）

**它补的是「缓存的已知边界由谁执行」这一步。** `pnpm run lint` 带
`--cache --cache-location node_modules/.cache/eslint --cache-strategy content`，而
eslint 的缓存键 =「**文件内容 + 解析后的 eslint 配置**」—— 既**不含装了哪些依赖**，
也不含 `tsconfig.json` 的解析口径。而 `@typescript-eslint/no-unsafe-*` 那一族是
**类型化规则**（判决要看 AST 上的类型）。于是依赖一变，旧判决被**整片重放**，
两个方向都会错：

| 方向     | 表现                                                      | 为什么它是最坏的一类                                                                                      |
| -------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| **假红** | 那份红拦住从该缓存起的**所有**提交                        | 平台侧那条流水线取自源分支、跑的是另一份清单（13.6.1），`--no-verify` 又不许用 → 最容易被换掉的是判据本身 |
| **假绿** | 新依赖 / 新类型口径带进来的真违规被旧缓存洗掉，看起来全绿 | 它不制造任何摩擦，只在某次全量或线上暴露                                                                  |

**实测现场**（用户报告）：依赖已装好，`pnpm run lint` 仍报 3 条
`no-unsafe-assignment`（`src/components/ui/{badge,button,empty-state}.stories.tsx`）；
同一批文件加 `--no-cache` 是 **0 条**，删掉缓存目录后全仓冷跑也是 **0 条**。差的
就是那份缓存。

**此前的处理为什么不够**：`.githooks/pre-commit` 里那句
⚠️「升级 eslint / typescript-eslint **之后**先手动删该缓存目录 —— 插件实现变更不在
缓存键里（这是 `--cache` 的已知边界，不是本仓的判据问题）」三处都错：

1. **触发面写窄了** —— 不只是升 eslint，**任何依赖变化**都触发（本期就是
   `pnpm install` 补上 storybook）；
2. 「不是判据问题」这句被事实推翻 —— 它同时造出假红（拦死提交）与假绿（洗掉违规）；
3. **靠人记得删 = 没有执行者**。

**机制**：记一份指纹，变了就删缓存目录，没变就留着。指纹进三份输入 ——
少任何一份都会让某个方向的旧判决被重放：

| 输入                           | 代表什么       | 为什么要它                                                                                                          |
| ------------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm-lock.yaml`               | 声明要装什么   | 增删依赖首先落在这里                                                                                                |
| `node_modules/.pnpm/lock.yaml` | 实际装上了什么 | 与上面那份**不同形**（实测 13068 vs 12910 行，见 13.5.9）—— 只比一份会把「lockfile 改了但没重装」读成「依赖已更新」 |
| `tsconfig.json`                | 类型解析口径   | 口径变了，同一份源码的类型判决就该重算                                                                              |

**#3157 起这一节整体退役**：eslint 的 `--cache` 不再存在，`scripts/eslint-cache-fingerprint.mjs`
与其用例一并删除。下面保留原始记录，只作为历史口径（行文按当时形态，不再当作现行判据）。
当时**刻意不含 `eslint.config.js`**：它在 eslint 自己的缓存键里，重复登记等于给
「改了配置却删不掉缓存」这种假象留口子。缺失的文件记成 `<missing>` 而**不是跳过** ——
跳过会让「lockfile 被删掉」这种拓扑变化哈希不变，正好是「依赖树变了但判决被重放」
的极端形态。指纹**要落盘**（`node_modules/.cache/eslint-fingerprint.json`）：只在内存里
算、或拿缓存目录 mtime 当判据，都答不了「这次 install 之后依赖到底比上次变没变」。

**执行者：`postinstall`。** 它逐字是 `node scripts/install-git-hooks.mjs`（跨平台同一
入口，契约见 `launcher-core/node-runner.mjs::checkPostinstall()`，AGENTS 硬规则 7）。
指纹这一步**并进那个入口内部**，而不是往 `postinstall` 再挂一条命令 —— 后者会被上述
契约拦下，且那正是 #636 的事故形态（拼接命令在 Windows 的 cmd.exe 语义下直接崩）。
同理，入口里原有的两条提前 `process.exit(0)`（「不在 git 检出里」「`core.hooksPath`
已指向」）都改成了不退出：它们恰好是**最常见**的两种 install 形态，提前退出等于让这一步
在最常见路径上静默跳过。

**失败语义**：任何一步异常（算不出指纹、删不掉、写不进去）都只提示、退 0 ——
`postinstall` 非零会带走整次 `pnpm install`。`--cache-location` 与失效器盯的目录必须
**逐字同源**（改了参数而失效器还盯着老路径 = 白清），这条由用例钉住；跑真入口那条用例
用临时根目录（`COMFYAPP_LINT_CACHE_ROOT`）注入，否则一个测试会在别人机器上清掉热缓存
—— 有副作用的用例不许碰全局状态。

**代价实测**（同一台机器、全仓）：冷跑 / 无缓存 `real 5m16.890s`（316s）；稳态热跑
28.8–46.3s（取自 `.githooks/pre-commit` 组 B 里那组已量过的数）。⇒ 真装完依赖后的第一次
提交多等约 **4.5 分钟**，买回「判决来自当前依赖树」而不是「上一次碰巧看到什么」；日常
`pnpm install`（lockfile 没动）不触发。**一次冷跑的墙钟曾不可用**（跑期间机器休眠、
计时成了 537 分钟）—— 上面那个 316s 取自随后一次 `--no-cache` 全仓跑，不是取自那次冷跑。

**#3157 起自查入口与用例一并移除**：`node scripts/eslint-cache-fingerprint.mjs --check`
与 `tests/eslint-cache-fingerprint.test.ts` 都不再存在（eslint 退役，缓存这一步整体删除）。
下面保留原始判据形状，只作为历史口径：指纹由用例钉住（两个方向各一组：**变了 → 真删**、
**没变 → 保留**；反向验证：把 `runFingerprint` 改成永远不删，前一组的「缓存已消失」
即失败），并登记在 `scripts/affected-tests/affected-tests.mjs` 的固定清单里 —— 改 `.githooks/**`
会让增量层放弃收窄，而「接线断掉」正是它要拦的动作。

#### 13.5.12 判据 ⇄ 执行者的双向判据（`node scripts/gates/check-gate-executors.cjs`，ISSUE #1451 要求 2）

`scripts/gates/check-comment-language.cjs` 头部自称「提交门槛脚本，供 `.githooks/pre-commit`
调用」、§12.4.6 也写着它在钩子里报红 —— 而 `grep -c comment-language .githooks/pre-commit`
一直是 **0**，CI 又随 ISSUE #623 删除：**一条基线为 0 的硬闸一个执行者都没有，而文档
说它在执行**。这类事故比漏报更难发现 —— 漏报只是判据不响，「自称在跑」会让所有人
以为有人在守。所以「判据有没有执行者」这件事本身要有机器判据。

**「这类」分两种，别再混成一句「没有自动执行者」**：

| 形态                              | 含义                         | 失效表现                                           |
| --------------------------------- | ---------------------------- | -------------------------------------------------- |
| **报告档**（0 处 `process.exit`） | 只出清单、不判失败           | 接进钩子 = 接一个恒 `exit(0)` 的东西（接了个寂寞） |
| **判定档**（有 `process.exit`）   | 有能力以非零退出阻断某次运行 | 判据在场、没人敲它，文档却可能说它在跑             |

判定档**没有执行者**才是真空白；报告档按定义不该有判定者。`check-gate-executors.cjs`
只对**判定型**要求「要么有执行者、要么登记按需召唤」，对报告型只拦「自称在跑」。

**扫描面 = 门禁链事实 ∪ 名字族**（ISSUE #1444 残活 A）。旧口径只看名字前缀
（`check-` / `tw4-` / `report-` / …），于是 **`shell-gate.mjs` / `storybook-check.mjs` /
另两份真在门禁链里跑的判定型判据（如 `shell-gate.mjs`）不在盘点里** ——
判据自报「40 份」而真值是 44（现读数由判据自己每次打印，**别在文档里写死** ——
`check-soft-assertions.cjs` 落地后就变成 45 了），漏掉的恰是「最容易被摘掉又没人发现」
的那类（`storybook-check.mjs` 连 `pnpm check:all` 那一档都在跑）。现在主口径换成**事实**：

| 来源                              | 取哪个位置                                         |
| --------------------------------- | -------------------------------------------------- |
| `.githooks/pre-commit`            | `run "<标签>" <命令>` 的**步骤行**（不是文件全文） |
| `scripts/gates/quality-gate.mjs`  | gate 表的 `args: ["../scripts/<x>"]`               |
| `scripts/gates/quality-gate.ps1`  | `$Blocks` 的 `Args = @("scripts\<x>")`             |
| 名字前缀（`check-` / `tw4-` / …） | 兜底：保证「新写的 `check-*` 还没接钩子」当场可见  |

**为什么主口径不能只留事实**：那样「新写一个判定型脚本、没接钩子也没登记」永远不会
被看见 —— 判据的扫描面本身就只含「有执行者的东西」，而问题出在没有执行者的那些。
**为什么不能只留名字**：以上四份漏报就是答案。「判据的覆盖面与它自称的不符」正是
本节（#1451）的立案现场，所以这条判据自己的覆盖面必须由事实算出来。
**只读步骤位置、不读文件全文**同样是实测撞出来的：全文匹配会把散文里的占位符
（`x.cjs` / `xxx.cjs`）与被注释提到 / 被 import 的脚本（`affected-tests.mjs` /
`install-git-hooks.mjs` / `quality-gate-shared.mjs`）一起打进 —— 凭空多出三份不是判据的
东西（当时 44 涨到 47）。

**这条判据的契约用例也栽过同一个坑**（ISSUE #1444）：`tests/gate-executors.test.ts`
原先把这个份数写成 `.toBe(44)`，于是 **#1485 新增 `check-soft-assertions.cjs` 时它红了
—— 而红的原因与「散文举例被误认成判据」毫无关系**（用例本意守的是那个差，不是数字）。
它是 `FIXED_STRUCTURAL_TESTS` 成员、每次提交都跑，`master` 从那以后一直红着
（`git worktree` 到 `09aca6df` 复算：基线 12 条全绿 ⇒ 红是 #1485 带进来的）。
现在份数改成与「名字族 ∪ 门禁链事实」**独立数一遍**来对：新增一份 `check-*` 用例仍绿，
而口径一旦退化成全文匹配（实测 45 → 48）当场红 —— **两向都咬**。
**会漂的读数不写死**这条纪律（§12.14）对判据自己的用例同样适用。

**判据（三向，都由本脚本强制）**：

1. **判定型脚本无执行者** ⇒ 红，除非显式登记在 `scripts/gates/.gate-executor-ledger.json`
   的「按需召唤」台账里（每条含「为什么不能进钩子」+「谁按需跑」）。
2. **报告型脚本自称「供 pre-commit 调用」** ⇒ 红。报告档恒 `exit(0)`，那句承诺必然
   是假的（`check-comment-language.cjs` 的事故就是这句话本身）。判定面只看脚本
   **文件头 20 行** —— 那是脚本自我介绍的位置，也避开正文里「不要接 pre-commit」这类
   否定句被误读成自白。
3. **台账双向拦**：登记了却其实有执行者 ⇒ 红（台账是负债，不是赦免名单）；
   登记了一个不存在的脚本 ⇒ 红（改名 / 删除后留下的孤儿条目）。

**「执行者」的口径**（只认直接调用，不做跨文件传递闭包推断 —— 闭包会把
「A 调用 B、B 调用 C」的间接链一路上溯，误报一片、也会随重构静默失效）：
`.githooks/pre-commit`、`scripts/gates/quality-gate.mjs`、`package.json` 的 `scripts`、
`scripts/build-desktop.mjs`、`scripts/standalone-private-inputs.mjs`、`tests/**`。
把 `tests/**` 算执行者，因为本仓库多条判据的**唯一**执行者就是契约测试
（`lib-node-only-scan.mjs` 由 `tests/lib-node-only-declarations.test.ts` 跑），而它们在
C 组的固定清单里、每次提交都执行 —— 那是真的执行者，不是「文档里写着」。

**两类来源的取证宽度不同**（判据自身踩过的坑）：命令型来源「出现脚本名即算」；
测试型来源**必须同一文件里既有该脚本名、又有子进程调用 API**
（`execFileSync` / `spawnSync` / `execFile` / `spawn`）。理由是「读它的文本」与
「跑它」是两件事 —— 新增一份只 `readFileSync` 判据源码、断言 `--check` 分支还在的
形态用例之后，那两个 canonical 棘轮一度被判成「有执行者」，于是台账双向判定把
两条正当的按需召唤登记报成负债。

**当前台账（两条，都是 canonical 组合）**：`tw4-canonical-report.mjs` 与
`tw4-spacing-canonical.mjs` 都起 Tailwind 引擎、单次约 6s，判的是「CSS 等价改写」
而非正确性（成本判据同 §13.5.4 给 `doc:check` 翻档那条）。它们不进钩子，但**「按需」
不再是人为提醒**：各自带一个**硬闸判定档** `--check`（源文件候选数 / 待改写处数须为
**0**，命中即退 1），红了就 `--write` 落盘。两份基线
（`scripts/.tw4-canonical-baseline.json` / `scripts/.tw4-spacing-baseline.json`）
已随 ISSUE #1811 的 tw4 项**删掉** —— 存量清零后棘轮只留下「手改那份 JSON 就能把新候选
登记成已知存量」这一条通道，而那是硬闸类本来没有的中间态（§13.6.2）。形态由
`tests/tw4-canonical-ratchet.test.ts` 钉住（判定档在位 + 放宽通道没被加回来 +
扫描走共享内核 + 台账登记，四向各一组），行为另由
`tests/tw4-hardgate-behaviour.test.ts` 钉住（真候选即退 1、注释里的示例不算候选、
`--update` 已不存在）——**形状守不住行为**：一个把判定档写成永远退 0 的版本同样
满足「有 `--check`、有 `process.exit(1)` 字样」。

**姊妹维度：声明 ⇄ 读者（`scripts/gates/check-declaration-readers.cjs`，规范 §11.23）。**
本节判的是**脚本**有没有执行者（`process.exit` 那条线）；它不覆盖另一种同样常见的
声明 —— 「我在读某份数据 / 我声明了某个契约」。后者的索引是
`scripts/gates/.declaration-readers.json`：每一种声明都必须答出「谁在读它 + 执行者在哪」，
读者丢了、执行者从门禁链里被摘掉、或索引自己静默降级，都红。两节维度不同、**互不替代**
（本节判「判据在场 ≠ 判据在跑」里的**脚本**那一半，§11.23 判**声明**那一半）。

**还有一条**：`scripts/gates/check-ts-duplicate-keys.cjs` 此前是报告型
（`scripts/report-ts-duplicate-keys.mjs`，0 处 `process.exit`）、**零判定档** ——
而它判的正是「命令行全绿、编辑器标红」那一族（项目钉的 `typescript6` 对重复属性不报，
editor 的 TS 服务报 `ts(2783)`），判据只能落在源码形态上。收成判定档的前提是
**实测量产为 0**（落地时全仓 0 处；读数由它自己每次打印，见上），所以按**硬闸**落、不走棘轮，
并接进 D 组「TS 重复属性判定」。`--with-tests` 不进判定档：测试里的重复多半是有意夹具。

**第五个方向：⑤「不是判据」也要有名字**（ISSUE #5441）。前面四个方向判的都是「被判成判据的
那些有没有主」，它们的盲区是**没被判成判据**的那一类 —— 而这条盲区的边界此前只由**散文**画：
文件头那句「一次性工具（`repair-imports.cjs` / `heal-db.cjs`）」就是全部依据。立案现场：
`scripts/devtools/repair-imports.cjs` 自称「一次性修复脚本」，实际跑 `tsc --noEmit`、解析
`TS2307`、试四候选深度、**选中真实存在的那个再改写** —— 那是一套完整的判定 + 自动修，
只因名字不叫 `check-` 又不在门禁链上，就同时逃过 ① 与名字族兜底；它自己带 `@ts-nocheck`，
于是 `tsconfig.scripts.json` 那一档也一个字不报。**两份账上都不存在的东西，没有任何判据会发现它。**

处置分两层，**判据只落第二层**：

- **退役那份脚本**：判定归 §12.7.1 的 `check-unreachable-imports.cjs`（只报不改，接在 D 组）；
  **改写没有自动化执行者** —— 一次性的那轮做完了，要长期做属于新能力，先立单（硬规则 29）。
- **扩登记面，不扩判定面**：`scripts/` 下每份 `.cjs` / `.mjs` 只要不在判据表里，就必须在
  `.gate-executor-ledger.json` 的 `notGates` 里登记「它是什么 + 为什么不是判据」。
  它是**存量的一整张**（落地时 372 份逐条点过名），判定档是**增量**：新出现又没交代身份 ⇒ 红；
  孤儿条目（文件已删）或「登记了却其实在判据表里」⇒ 也红（与 `onDemand` 那半边同一条反向判据）。

**为什么不做成「把 ① 扩到全目录」**：全目录三百多份里绝大多数是模块件（`affected-tests/**`
被判决链 import、`launcher-core/**` 是启动编排的实现件），逼它们各自答「我的执行者是谁」=
制造噪音，而噪音会让人整条规则都不看（本文件第一段的理由）。**为什么不再要求「每条登记指得出
一个落点」**：实测 372 份里 152 份指不出（由同目录入口 import 而不被门禁链或用例按名字调起），
判它会误报一片 —— 一条判据只回答一个它真答得准的问题。

用例在 `tests/gate-executors.test.ts` 的 ⑤ 那组（未登记 ⇒ 红并点名、登记了就绿、孤儿 ⇒ 红、
「登记了却在判据表里」⇒ 红、真实仓库那张账与目录此刻一致），另有一条接替面的用例在
`tests/check-unreachable-imports.test.ts`（含反向验证：把落点补上，红转绿）。

**同一族的第二条教训：几条同形的账必须能被分开**（PR #1547）。`freshness-gate.mjs` 现在判
**三份同形的账**（全量 e2e / 全量单测 + 覆盖率 / 产物级护栏，见 §11.8 的对照表），而「同形」这件事
本身带来了一个新的静默失效面：把 A 档的绿抄进 B 档的账，**账面上完全正常** —— 日期合法、人名合法、
命令是一条真命令，只有「这条记录由哪个跑法证出来」这一件事被搞错了。所以记录多了一栏 `trackedBy`，
判据逐条比对它；几份账的读写（`readFreshnessLedgerAt` / `writeFreshness`）与记录形状
（`freshnessRecord`）收在 `scripts/freshness/freshness-ledger.mjs` **一份实现**里，各跑法脚本只留
「怎么算口径 / 什么时候不记」（§12.12）。

**这条纪律与前一条同源**：`check-gate-executors.cjs` 判的是「判据有没有执行者」，
而本族判的是「账有没有**说清自己是哪一档的账**」。两者都在收同一个形状的洞 ——
**一份看着正常的记录，指的却是另一件事**。

**第四个方向：登记成入口的每一形都要验得出，而且**每一形只能被认成它自己那一形**
（ISSUE #2530 落这一层；ISSUE #2590 把它从「无旗标 vs 带旗标」那一特例推广成一般式 ——
原来那句「两档不再塌成一个」的实际量程只覆盖一半，写窄了下一个读的人会以为多形已经全验过）。
本节的①按 **basename** 认执行者，这是刻意的（整命令逐字比会随引号形态与参数顺序漂），
但它留下一条盲区：**同一份脚本的两个入口在账上塌成一个**，而那两档判的可能根本不是同一件事。
立案现场是 §13.5.13 那一族（ISSUE #2385）：钩子里排的是
`check-deps-freshness.mjs --staged`（只在动了依赖面时判），而硬规则 25 说的「开工前跑一次」
是**无参数那一档**（②远端陈旧 + ③装没装对全判）—— 账面按名字认，于是报「有主」，
而宽的那一档在门禁链里一度真的没有执行者。

台账因此多了第二张表：

```json
"entrypoints": {
  "check-deps-freshness.mjs": [
    { "flags": ["--staged"], "judges": "只判这次动没动依赖面", "executors": [".githooks/pre-commit"] },
    { "flags": ["--json"],   "judges": "全档判定，供 ship 阶段 0 念", "executors": ["scripts/ship/ship-preflight.mjs"] },
    { "flags": [],           "judges": "开工前那一档：②+③ 全判", "executors": ["package.json", "scripts/gates/quality-gate.mjs"] }
  ]
}
```

判据四条，都红得回来：① 登记的每一形必须在那个执行者文件里**真找得到一行以这串旗标调起它**
（找不到 ⇒ 红）；② **每一形只能被认成它自己那一形**（ISSUE #2590 把这条从特例推广成一般式）——
一行的旗标要「含本形点名的每一枚」**且**「不含任何被同一脚本的别的形点名、却不属于本形的旗标」。
原来那句只写在「无旗标那一形」的分支上（`flags.length === 0` 才排除），于是**两个带旗标形之间
还开着**：`--staged` ⊂ `--staged --json` 时超集那一行同时满足两形 ⇒ 子集那一形一个执行者都没有
而账面全绿。这就是 #2530 那个「塌成」换了个方向 —— 当年把不变量写成了特例，一般情形必然漏。
推广之后无旗标那一形自动退化成原行为（它的排除集就是全部被登记的旗标），两个分支合成一个。
③ 条目自身不许空着（`judges` 必须写「这一形判的是什么」、至少两形、脚本必须在扫描面里），
**且登记的脚本必须是判定型**（`hasExit(src)` 为真）—— 口径选定与理由见本节末那段；
④ **`--update` 必须原样带上 `entrypoints`**
—— 那一步只写 `onDemand` 就会把人一条条核出来的另一半整块抹掉，而抹掉之后这一层不再对任何东西红
（账面连「空转」都不会说）。

登记面另有一条先于匹配的规则：**同一脚本任意两个「都点了旗标」的形，旗标集合不许有包含关系
（含相等）**。相等就是同一形登记了两遍（合成一条，`executors` 并起来）；包含则要么本来就是一形，
要么给它们各配一行真的不同的命令。⚠️ **这条的范围是实测定的，不是照字面推的**：
「无旗标那一形」表达的是「整档、不收窄输入面」，而空集在集合论上是任何集合的子集 ——
照字面把「任意两形 `A ⊆ B`」做成判据，在册那 2 份 5 形当场红 2 条
（`--json ⊃ (无旗标)`、`--staged ⊃ (无旗标)`），而本层在册对照的期望是 0 红（用例里就钉着这条）。
要拒的是「两个带旗标形互相冒充」，不是「全档 vs 收窄」这一对 —— 后者在 ② 那条匹配里
各自被认成自己那一形，一行 `--json` 证不了 `(无旗标)`，反之亦然。

**「入口」要求判定型**这一格有两个出口，选的是补正向判据那个：本仓「入口」在读者面上一直指
「一条会判成败的命令」（`.cnb.yml` 的格表、钩子的 `run` 行、`quality-gate.mjs` 的 `args:`
都是那个形状），而 `entrypoints` 登记的语义就是「这一形由这条命令执行」—— 一份 0 处
`process.exit` 的报告型没有「这一形的结论」可执行，它的在册面是 §11.23 的声明索引
（`check-declaration-readers.cjs`）。另一个出口（在注释里写明「不要求判定型」）等于把读者面的
歧义留在原地，而**那条歧义正是症状的成因**，所以不选。对照读数：在册 2 份 5 份登记跑这条 0 红，
**不需要改任何一条既有的 `judges` 文案**（台账是结论，不是缓冲区）。同理，`hook-step` 那一支
往下读那行命令时**复用**本文件的 `ownFlags` + `isCallLine`，不新写第三份正则。

`--report` 那行多念一个计数（`入口级登记 N 份 M 形`），**0 也念出来**：这一层不是自动发现的清单，
而是人登记的账，静默为 0 就是「多形还塌着」。刻意**不做**的正是自动发现（「还有哪些脚本有多形没登记」）：
那是一台启发式机器，实测探针把转述型包装器（`ci-cp936-exit.mjs -- node 别的脚本 --json`）在一份
`.cnb.yml` 里数成 11 形，误报一片 —— 与硬规则 24 末句「不新写会静默失效的清单」同一条纪律。
包装器那一形在本判据里有专门处理：**属于这个脚本的旗标只算它名字之后、到一个独立的 `--`
参数分隔符之前**那一段（用例把方向钉死：外层包装器认得到「无旗标」，认不到内层命令的 `--json`）。

用例在 `tests/gate-executors.test.ts` 的「入口级登记」那一组（9 条，四个方向 + 正向不报 +
`--update` 保留 + 真仓库那份账此刻验得过；#2590 之后又多 5 条 ⇒ 14 条：超集行冒充子集形 ⇒ 红、
只有子集行而登记超集形 ⇒ 仍红（方向没被改坏）、两行都在 ⇒ 绿、在册那种「全档形 + 收窄形」
不算包含关系、报告型不许登记成入口（含反证：同一份登记补上 `process.exit` 就不再报））。
反向自证做过：把 `problems.push(...entryAudit.problems)`
那一行摘掉，9 条里 6 条当场红（另外 3 条是「正向不报」与「`--update` 保留」，本来就不该依赖它）。

#### 13.5.13 依赖新鲜度：远端改过库的版本，本地还在旧的上面干活（`node scripts/gates/check-deps-freshness.mjs`，ISSUE #1569）

远端 `master` 上别人升过依赖，而本地检出还停在旧的那一套上 —— 这时在旧依赖树上
改代码、跑门禁，结论**看起来一切正常**，其实判据的版本已经不是远端那份了。这一格
此前**没有任何执行者**，而它的知识本身早就写下来了（`docs/guides/sync-after-pull.md`
整篇在讲「拉取更新后本地还要做什么」）——「想起来去读它」这件事没人守。

**既有机制盖不住它，别把两层合并**（这是本节的立案现场）：

| 层                                      | 判据                                               | 回答的问题                       | 此前      |
| --------------------------------------- | -------------------------------------------------- | -------------------------------- | --------- |
| 装了没装对（`node_modules` ⇄ lockfile） | `lockfileDrift` / 启动器 1.5 步 / `check:all` 预检 | 「我的安装与当前检出一致吗」     | ✅ 有     |
| **该装的是不是远端那一套**              | `check-deps-freshness.mjs` ②                       | 「远端改过依赖、而我还没同步？」 | ❌ **无** |

**判据三层，各自独立**（合并会把「没看」读成「没问题」）：

| 层                | 比较对象                                                        | 漂移的含义                           |
| ----------------- | --------------------------------------------------------------- | ------------------------------------ |
| ① 远端引用新鲜度  | `refs/remotes/origin/master` **自己的 reflog** 时间             | ② 可信不可信（**不是**「你落后了」） |
| ② 基线依赖 ⇄ 远端 | 分叉点（`git merge-base`）的三份依赖文件 vs `origin/master`     | 你分叉之后远端改过依赖，基线是旧的   |
| ③ 依赖安装 ⇄ 本地 | 仓库 lockfile vs `node_modules/.pnpm/lock.yaml`                 | 装了，但装的不是当前检出声明的那套   |
| ③ 的**第二块**    | 声明里的关键包在 `node_modules` 里**解析得到吗**（ISSUE #1721） | 装了、文本也对得上，而某个包解析不到 |

**① 不判红**：远端引用陈旧只说明「这次校验看不见远端」，`git fetch` 就能解除；拿它
阻断提交等于让离线 / 久未 fetch 的检出寸步难行。但它**不许被静默吞掉** —— 脚本打的是
`[未校验]`，**话术里不许出现「已最新」**（同 §13.5.9 给 `dependencyAudit` 定的
「未扫描 ≠ 干净」口径：把「没看」与「看了且没有」在输出形态上分开）。

**② 的基准是分叉点，不是 `origin/master`**（本判据最容易写错的一处）：拿
`origin/master` 直接比工作区，在「你在 PR 分支上自己加了依赖」这种**正常**工作流里会
**反向误报**（远端没有你新加的包 ⇒ 报成「远端改过依赖」）。真正要问的是「**我分叉之后，
远端在依赖面上前进过吗**」，所以基准取 `git merge-base HEAD origin/master`。自己的工作区
改动不进 ② —— 那是你自己的改动，不是「忘了同步」。拿不到分叉点时 ② **判不了**，
按「未校验」处理，**不是**「无差异」。

**② 有一态是「没什么要查」而不是「判不了」：合并已解完、提交还没落地**（ISSUE #1587 的
解冲突现场）。`git commit` 落地之前 HEAD **还没动**，于是 `merge-base HEAD origin/master`
回的仍是**合并前那个分叉点**（合并只是多一个父提交，不移动分叉点），`--is-ancestor` 也看不见
「远端已经在我的历史里」—— 结果是：解冲突的人把 `origin/master` 合了进来、依赖面与远端
**逐字一致**，提交却被拦下，而出口让他做的事（「把 `origin/master` 合并进来」）他**刚做完**，
形成死循环。
判据取「本次提交是不是一个待落地的合并提交」= `$GIT_DIR/MERGE_HEAD` 在场（git 自己写的
状态文件，也是「这次提交将有两个父提交、第二个就是被合并的 rev」的唯一权威信号 —— 前面两条
近似都看不出来，而「暂存区里有 `package.json`」更是无关：自己改依赖也是这个形态）。
命中时 ② **不判**，且话术打的是 `[已合并]`（「远端那份依赖面就在这次合并里」）而**不是**
`[未校验]`（那是「没看」，两者读起来正好相反）。

**③ 走 `lockfileDrift`（`launcher-core/worktree.mjs`）这一个出处**，与启动器、
`quality-gate.mjs` 的依赖预检共用同一份「实质差异」口径。`quality-gate.mjs` 里那份
自己拼 `diffLockfiles` 的实现已在本条落地时收口 —— 三处边界（「直接读安装时 lockfile」
与「读不到时算不算漂移」）各写各的，正是 §12.12 说的那种会静默分叉的重复。

**③ 由两块拼成，因为它们对不上时是两种病、两种动作**（ISSUE #1721）：**文本层**
（上面那句，两份 lockfile 的实质 diff）判「你的安装记录与声明对得上吗」；**解析层**
（`unresolvableDeclaredDeps()`，同一个模块）判「声明里的关键包在这棵树上解析得到吗」。
只有文本层会漏掉立案现场：本地 `node_modules` 停在**装某个新直接依赖之前**时，那个包
只以**传递依赖的旧版本**落在**包自己的私有层**（实例：`node_modules/@storybook/
addon-a11y/node_modules/axe-core` 是 4.13.0，而声明要的是 4.14.0），顶层既没有提升出来
的那一份、也没有任何可解析路径 —— 而两份 lockfile 可以**逐字一致**。表现是
`tsc --noEmit` / `eslint` 报 `Cannot find module`（TS2307），`brokenKeyDeps()` 也判绿
（它只点名 typescript / next，新加的那个包不在清单上）。解析层红了**单独说一句话**
（「解析不到」而不是「装的不是你声明的那套」）：后者会把读的人送去核对一份本来就对的
文件。

解析层**只点名探针**（`RESOLVE_PROBES` = typescript / next / axe-core / pino），刻意不扫
全部 `package.json`：这三条是跑门禁时无论如何都会解析到的包，多解析一次不产生新的工作，
而「把所有直接依赖都解析一遍」会让这份清单跟着依赖表一起长 —— 每次加依赖都要动判据，
那正是「会静默失效的清单」的成因（§12.18）。探针按**仓库根**解析
（`createRequire(<root>/package.json)`，与 `tsconfig` / eslint 同一个根），而不是
`import.meta.resolve`（那从判据模块自身出发，同一份判据在不同布局下会给出不同答案）。
**依赖从来没装过时不表态**（无 `.modules.yaml` ⇒ 归 `no-install`）：对着一棵不存在的树
报「这几个包解析不到」是准确的噪声，动作一样是重装、结论读起来却完全不同。

用户侧的现场、自测命令与「为什么删掉重装不是这里的处方」写在
[`../guides/sync-after-pull.md`](../guides/sync-after-pull.md) §3.1。

**lockfile 那一路走实质 diff（`diffLockfiles`）而不是字符串比**：注释、空行、条目顺序
会随 pnpm 版本漂移，字符串比会把「同一份解析结果」报成大改动 —— 而这条判据的每一次
误报都会教人去 skip 它。三个依赖文件（`package.json` / `pnpm-lock.yaml` /
`pnpm-workspace.yaml`）**逐个都判**：远端只改 `allowBuilds` 那一档（同一份 lockfile
装出来的东西都可能不同）正是最容易漏的。

**谁在什么时候跑它**（不写清就等于没有执行者，§13.5.12）：

| 场景                                   | 形态                                      | 判什么                |
| -------------------------------------- | ----------------------------------------- | --------------------- |
| 本次提交**动了依赖面**（钩子 D 组）    | `--staged`                                | ② + ③，任一命中即阻断 |
| 本次提交没碰依赖面（钩子 D 组）        | `--staged` 未触发 → 退 0、零输出          | 不给无关提交加时间    |
| AI / 人开工前、PR 评审前（**主场景**） | `pnpm check:deps-freshness`（无参数）     | ② + ③ 全判            |
| 完整验证那一档                         | `pnpm check:all`（`GATES.depsFreshness`） | 全判                  |

**为什么钩子那档只在「动了依赖面」时判**：在分支上开发时本地 HEAD 与 `origin/master`
不同步是**常态**（PR 流程本来就该如此），每次提交都拿它拦人 = 一条天天红的闸，人只会
去 skip 它（同 §13.5.4 的成本判据）。而「**你自己刚改过依赖**」不一样 —— 那时「我的
基线是不是旧的」是**必须回答**的问题：否则你会在旧依赖上解冲突，或把一份基于旧基线的
lockfile 推上去。判据的口径与代价都收在脚本文件头。

**平台侧「重档静态判据」这一格只判 ③**（`scripts/ci/ci-heavy-gates.mjs` 的
`heavyGateArgv()` 把钩子里这一步换发 `--offline`）：那一格跑在**平台构造的合成 merge
预览**上，第一父是派发那刻的 master 快照，而 master 在 PR 存活期间继续前进、可能改过
依赖面 ⇒ ② 会把「分叉点 vs 领先后的 `origin/master`」读成「你的基线旧了」，出口却是
`git pull` —— 开发者无从 pull 一个平台造出来的落后 base。按默认口径把 `--staged` 剥成
全量判，等于把「只在动了依赖面时判」变成「每次 CI 都判 ②」，正是上面那句「天天红的闸」。
② 的执行者是本节的开工前 / PR 评审前那一档与钩子 `--staged`，复合档不重复它；③
（本地安装 ⇄ 本检出声明）在 CI 里仍有意义，照判。判据脚本一字不改，`--offline` 是它
既有形态，换发由 `tests/ci-heavy-gates.test.ts` 的契约用例钉住。

**判据自身不做网络请求**：`git fetch` 是人的动作。把网络塞进提交门槛会把「离线 / 远端
抖动 / 鉴权过期」变成提交失败 —— 与 §13.5.9 的 `dependencyAudit` 不进钩子是同一条理由。

**出口**（红了照做）：`git pull`（或把 `origin/master` 合并进来）→ 在项目根
`pnpm install` → 重跑一次本判据。要删 `node_modules` 重装的情形见
[`../guides/sync-after-pull.md`](../guides/sync-after-pull.md)。

**契约测试**：`tests/deps-freshness-gate.test.ts`（15 条）。它在真 git 仓库上跑
（「远端」就是一条引用加一条 reflog，不是可 mock 的模块），覆盖 ② 的正反两向
（远端改过 → 红 + 明细；远端只改注释 → 不报）、① 的两档（无引用 / 无 reflog 都打
`[未校验]` 且**不给**「一致」这个结论）、③、`--offline`、`--staged` 的触发面、
非 git 检出判 2、**基准那条**（分叉后自己在分支上加依赖不误报），以及**合并那一态**
（`MERGE_HEAD` 在场 → ② 不判、话术是 `[已合并]`；再补一条反向对照：不在合并时同一比对
照旧报红，证明放行的是那一态而不是把 ② 关掉了）。③ 的解析层另有三条：命中那一档
（两侧 lockfile 逐字一致、`axe-core` 解析不到 ⇒ `state: "unresolved"`，且话术**不含**
「装不是你声明的那套」）＋两条反向对照（无 `.modules.yaml` 仍走 `no-install`；探针全部在位时
都在位时不误报 —— 少了这条，「探针永远返回缺失」这种失灵测不出来）。

#### 13.5.14 类型层声明 ⇄ 执行者：tsc 判的是哪份文件，谁在敲那条判据（ISSUE #1591）

**立案现场**：`master` 最近一次 `tsc` 红是 **19 条**（前一轮还有 17 条）。逐条扒下来，
**没有一行是行为改动**，共同根因只有一个 —— **声明（JSDoc / 类型注解）落后于实现**：

| 提交干了什么                                                                                                           | 后果                                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `FRESHNESS_TRACKS` 长出 `daily` / `skipHow`、`freshnessRecord` 接上 `skippedReason`、`checkFreshnessLedger` 接上 `now` | 三处 JSDoc 还停在旧的四栏形状 → 12 条                                   |
| `findCargo()` 用 `&&` 拼候选再 `filter`                                                                                | 数组是 `(string \| false)[]`，`.filter` 在这形状上**构不成收窄** → 4 条 |
| 用例里的期望对象仍是四栏                                                                                               | 3 条                                                                    |

**判据本来是现成的，缺的是「什么时候被敲」。** 这正是 §11.23 那一族的形态：
**声明写得对、没有人读**。`tsc --noEmit` 是真的在跑（钩子 A 组），但它只保护
「启用了钩子、且没加 `--no-verify`」的**那一次本地提交**；PR 在平台侧是 **squash 合并**、
那一步不跑钩子；平台侧 `.cnb.yml`（#1959 起）虽然回来了，但它跑的是**另一份清单**
（全量档 + 核心档），与这份本地增量判据不是同一件事 —— 别把「有流水线了」读成
「本地绿 = 合并后绿」。于是「本地绿」推不出「合并后绿」，
而那 12 条在干净仓库上长久**全绿**。

**这一档判什么 —— 不是再写一份 tsc。** 全仓**另一遍** `tsc` 是 §12.18 明令要避免的
第二轮子（§13.6.2 的 `pnpm check:base:batch` 已经把「合并前在干净快照上复算一遍」
做完了）。所以本判据判的是**那条判据自己的执行者**：

```bash
node scripts/gates/check-tsc-diagnostic-executors.cjs            # 检查（D 组「类型层声明 ⇄ 执行者」）
node scripts/gates/check-tsc-diagnostic-executors.cjs --report   # 只出清单不判失败（盘点用）
node scripts/gates/check-tsc-diagnostic-executors.cjs --update   # 把基线收紧到当前实测（只许降）
```

三条口径（每一条不满足都会退化成「看着在守、其实没守」）：

| 口径                  | 做法                                                                                    | 不做会怎样                                                     |
| --------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **执行者在场 + 同源** | 每条登记项与 `scripts/gates/.declaration-readers.json` **逐行同源**（id / reader 双核） | 两处各记一份必然分叉，而分叉之后「哪一份是真的」没有判据能回答 |
| **零增量**            | 声明行计数（JSDoc 类型位 + TS 声明头）只许降不许升，`--update` **拒绝写入上涨**         | 新写一处声明没人问「它谁在执行」，这一档就成了事后补救         |
| **不许静默降级**      | 台账读不出 / 空表 / 对侧读不到 ⇒ **判失败**                                             | 与本判据要拦的病逐字同形：解析失灵 ⇒ 读出 0 条 ⇒ 全绿          |

**扫描面与 `tsconfig.include` 同口径**（`src/` + `scripts/` + `tests/`，含 `.cjs` / `.js`
且 `checkJs: true`）—— 这一点是前提之一：很多人以为「`.mjs` 是脚本、类型不收」，
而立案那 19 条里有 **12 条**正是 `scripts/freshness/freshness-ledger.mjs` 的三处 JSDoc。

> ⚠️ **这一句过去写错了**（ISSUE #2524）：原文把覆盖面写成「含 `.mjs` / `.cjs`」，
> 而 `tsconfig.json` 的 `include` 里**只有 `**/*.cjs` 与 `**/*.js`，没有 `**/*.mjs`**。
> `.mjs` 进 program 只有一条路 —— 被某个在场文件 import 到。所以那句话对**被 import 到的
> `.mjs`** 成立（本案那 12 条正是这一类：`freshness-ledger.mjs` 被 `check-deps-freshness.mjs`
> 引到），对**从未被 import 的入口脚本**从不成立。范围口径与那一格的执行者见下面 §13.5.14.1。

**登记的意义**：把「声明 ⇄ 读者」（§11.23，判的是**声明**有没有人读）与
「判据 ⇄ 执行者」（§13.5.12，判的是**脚本**有没有人跑）这两个维度接到**类型层**这一格上。
台账 `scripts/gates/.tsc-diagnostic-executors.json` 的每一条都要答出「这份文件里的声明行交给谁、
由谁来敲」，而 `id` 与姊妹索引逐行同源 —— 两个索引的**维度不同**（谁会被敲 vs 判据本身是谁），
**载体是同一个**。

**刻意不做的事**（都写进判据的文件头了）：

- **不跑第二遍 tsc** —— 那份钱由 `check:base:batch` 付（§13.6.2）。
  ⚠️ **但这条判据自己不在那批复算面上**（ISSUE #5583）：`check:base:batch` 待复算的面从钩子里取
  （`resolveMergeBatch`），台阶是 `base-check/hook-steps.mjs` 的两张名单 —— `PLATFORM_ONLY_IN_BASE`
  （平台已有执行者 ⇒ 本地不收）与 `STAGED_TO_FULL_TREE`（剥旗标后判全仓 ⇒ 照收）。这一步两个都没登记，
  所以它**在**默认复算批里：合并前那一跳会敲它。别把「它不在平台上」读成「合并前也没人敲」
  —— 反过来的误读才是 #5583 的现场：`tests/tsc-diagnostic-executors.test.ts` 确实在 C 组固定清单里、
  门禁链确实跑它，可平台 PR 档逐格都拉不到它，于是「基线被别的分支抬高」只在合进 `master` 之后才显形。
- **不判「某处声明该不该有」** —— 收益判断，要实测（同 §11.23.4）。
- **不做「暂存里有 `scripts/*.mjs` 而没动台账 ⇒ 提示重新自证」** —— 改任何一个脚本都会命中，
  会立刻退化成一条天天响的提示，人只会去绕开它（§11.18.4「会误报的判据活不过一次评审」）。

规则自测：`tests/tsc-diagnostic-executors.test.ts`（进 C 组固定清单，条数以文件自己为准）——
该拦的（涨了 / 落点扫不到声明 / 关键词没了 / 姊妹索引缺 id / 两处 reader 不一致 /
字段不全 / 缺 baseline / id 重复 / 台账读不出 / 空表 / 对侧读不到 / `--update` 涨）与该放的
（降了只提示 / 声明行识别不吃夹具字符串 / 真仓判绿）每一档各一条执行者，外加两格**执行面的漏洞面**
（ISSUE #5583）：① `base-check/hook-steps.mjs` 里这张判据的标签**不在** `PLATFORM_ONLY_IN_BASE`
⇒ 合并前复算批收得到它；② 平台 PR 档的每一格（`.github/workflows/pr-gate.yml`）**都没有**
「按改动面收窄」的分支把这条判据摘出去 —— 「零增量」判的是全仓声明基线，而「别人的分支把它抬上去」
从不出现在任何一次 PR 的改动面上，所以它只能落在跑到全仓的那些格里。

##### 13.5.14.1 脚本档判决面的**范围口径**：未被 import 的 `.mjs`（ISSUE #2524）

**一句话口径**：**脚本档的判决面 = `tsconfig.scripts.json` 展开的 `**/*.mjs` 全量**
（按 TS 的 glob 语义不穿以点开头的目录），**不是**「被 import 可达的那一部分」；可达性
只是主 `tsconfig.json` 那一档的**顺带结果**，从来不是谁作出的决定。

**主面通道是登记过的决定，不是「顺带」两个字能打发的**（ISSUE #3049）：主 `tsconfig.json`
的 `allowJs` + `checkJs` 会沿 import 图把**被引到的 `.mjs`** 也拉进 program —— 那部分
`.mjs` 按主面的口径判（硬闸零容忍，红了当场修，没有账）。它不是 §13.5.14.1 的例外，也
不能反过来把棘轮顶掉 —— 两档的关系是**互补**：

|                  | 主面（`tsc --noEmit`，硬闸）                    | 脚本档（`check-scripts-typecheck.cjs`，棘轮）        |
| ---------------- | ----------------------------------------------- | ---------------------------------------------------- |
| 面               | 程序图 = `include` ∪ import 可达的 `.js`/`.mjs` | `tsconfig.scripts.json` 展开的 `**/*.mjs` ∩ 入库清单 |
| 处置             | 零容忍，红了当场修                              | `(文件, TS 码)` 只降不升                             |
| 各自独有的那一格 | `.ts`/`.tsx`/`.cjs`/`.js` 与**被引到的** `.mjs` | **从未被 import 的入口脚本**（主面永远看不到的那批） |

两档是**同一把尺**（`tsconfig.scripts.json` 只 `extends` 主配置、不改任何严格度，tsc 是
同一个二进制），交集上的两份结论不可能相反 —— 所以不存在「谁的话算数」：红就是红，
区别只在**处置**（主面当场修、棘轮按账不许涨）。分工真正补的是「谁也替代不了谁」：
主面看不到未引用的入口，棘轮不给主面那份「当场修」的账。

**别照「主面不含 `.mjs`」这句话去归因**（#3041 的误诊现场：两条根因候选都从这句推出，
全不成立）：`.mjs` 报错先看「类型检查」格的三行读数 —— `[ci-run-tool] 判决面`
（判的是哪份 tsconfig、它的 include / exclude、哪把 tsc）、`[ci-run-tool] 读取的树`
（`HEAD` 与 `CNB_COMMIT` 两个 sha；不相等 ⇒ 平台合成合并预览，报错行号属于**合并后的树**，
别拿 PR 顶端逐行对照）与红跑之后的 `[ci-run-tool] 程序图里的 .mjs`
（通道在不在场、这份文件是不是被引到的），再下结论。

**面上还要过一次「入库」这道闸（ISSUE #2681）**：上面那句里的「展开」走的是 TS 的 glob
引擎，它读的是**这台机器此刻的目录**，不是这份提交 —— 于是任何落在非点目录、非 exclude
里的工作区产物都会进面。当场读数：同一份代码，本地展开 211 份（= `git ls-files '*.mjs'`
的数），平台那一跑展开 **212** 份，而红只给「212 vs 210」两个数 —— 问题是「差一份」有
两种**相反**的修法（新加了入库脚本没记账 ⇒ 该记账；磁盘上多一份没入库的产物 ⇒ 该归
exclude 或删掉，照前者记账就是把一份不在版本控制里的东西写成全仓判决面）。
所以口径补一条，且它只动「算不算进账」这一半：

- **面（以及账）算的是「入库的那一份」**（`configFace` 的结果再与 `git ls-files '*.mjs'`
  求交，唯一实现是 `check-scripts-typecheck.cjs` 的 `trackedMjs()` + `splitTrackedFace()`，
  用例读同一份、不抄第二遍）；
- **被剔掉的必须点名**（`面外未入库 N 份：…` + `面外读数（未入库，不记账）：…`）——
  「不判它」与「看不见它」是两句话，后者会让下一次同类污染再次无名；
- **取不到 git 清单 ⇒ 不筛并明写**（临时夹具不是它自己的 git 顶层，那种时候筛成空集
  长得像「面缩了」，是反方向）；
- **「include 有没有被改窄」那一问坚持用未筛的展开** —— 它判的是配置，与磁盘上落了
  什么产物无关（两条判据不能互相顶包，同 §13.5.29 的「一条判决一行」）；
- **账本里没有「判了多少份」这一格**（#2984）—— 面的份数由判据每次从入库清单现算
  （`trackedMjs()` + `splitTrackedFace()`），账本只记 `(文件, TS 码)` 与总数（见本节末
  「账上只有一本账」）。

**立案现场**：`scripts/ci/ci-daily-build.mjs` 里躺着两处死声明（`ARTIFACT_TIMEOUT_MS` 被
import 却从未使用、`const HERE` 定义后从未使用），而 `pnpm exec tsc --noEmit` 在主干上
**一个字都不报**。它们现形的唯一变量是 ISSUE #2503 新增的
`scripts/build/publish-desktop-bundle.mjs` 里那一行 `import { runContext } from "./ci-daily-build.mjs"`
—— 那行 import 把那份模块**拉进了 program**。换句话说：**同一种死代码，被引到的那份红、
没被引到的那份不红**，而「有没有人 import 一个入口脚本」本来与它的正确性无关（入口是被
`package.json` / 钩子 / 平台直接 `node` 起来的）。

**当场读数（2026-10-28 本机，`tsc --noEmit --listFiles` 与磁盘枚举对账）**：

| 量                                | 实测                                                                      |
| --------------------------------- | ------------------------------------------------------------------------- |
| 磁盘上非点目录的 `.mjs`           | 210 份（`scripts/**` 203 + `e2e/**` 7）                                   |
| 主 program 里在场的               | 169 份                                                                    |
| **从来不在判决面上的**            | **41 份**（`scripts/**` 40 + `e2e/**` 1）                                 |
| 把这一格收进来之后量出的存量红    | 本分支单跑 **320 处 / 31 份**；合并 `#2585` 之后重测 **310 处 / 29 份**   |
| 最大一类                          | 167 处 `TS7006`（参数隐式 any）                                           |
| `TS6133`（声明了没用到 = 死代码） | 登记时 9 处；**合并 `#2585` 之后账上 0 处** —— 那一类被并行那一批当场清零 |
| 其中**两处是真故障**              | 见下面那一格（`quality-gate.mjs` 的 `fail`）                              |

**扩面当场就读到的真故障**：`scripts/gates/quality-gate.mjs` 有四处 `fail(...)` 调用，
而那个名字在本文件里**既没定义也没 import**（`TS2304`）—— 那四条失败路径运行期抛的是
`ReferenceError`，不是它想打的那句话（`pnpm check:all` 在「PATH 上取不到 pnpm」「lockfile
漂移」这些时刻给用户的因此是一屏栈）。第二例是合并 `#2585` 那一批时读出来的：那一批删掉
`scripts/docs/generate-api-docs.mjs` 里 `value()` 那个没用到的形参，**没改两处调用点**
（`value("out")` / `value("attempts")`）⇒ `TS2554` ×2 —— JS 里多传实参没有运行期症状，
所以这是一处能安静躺在主干上的真错。两例合起来才是本条存在的理由：**面不收口，这类东西
不是「偶尔漏掉」，是永远读不到**。立案 **#2588** / **#2609**（缺陷各一张，不混进本单）。

**这一档判什么**（`node scripts/gates/check-scripts-typecheck.cjs`，退出码 0 / 1 / 2 = 过 / 阻断 / 没结论）：

| 口径                       | 做法                                                                                                                                                            | 不做会怎样                                                                                                                                                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **判决面自证**             | 盘上独立枚举 ⊆ 配置展开（**未筛**那一份）⊆ tsc 报回的 `--listFiles`（比对用**入库的**那一份），且配置展开**非空**（两套算法对账）                               | 「覆盖面比它自称的小」除了对账没有别的机器读法 —— 本案的病根；两问各用各的那一份，别互相顶包（#2681）                                                                                                         |
| **存量按格子记账**         | 按 `(文件, TS 码)` 只降不升；基线里没有的文件 / 码 = 新增 ⇒ 红                                                                                                  | 按总量比较时，一份新文件的红能被另一文件的下降 smuggle 过去                                                                                                                                                   |
| **被截断的一跑不算绿**     | 出现语法层报错（`TS1xxx` / `TS8xxx`）⇒ 红，且**拒绝按它重写基线**                                                                                               | 实测一份 `.mjs` 写了类型注解后**整跑只打出那一行**，其余几百格一个都不报（基线有多少格，就是这一次少读多少格）—— 会被读成「你把整档都修好了」                                                                 |
| **新脚本零容忍**           | 新增 `.mjs` 不带任何基线额度                                                                                                                                    | 扩面的同一天就把面重新放开，等于没收                                                                                                                                                                          |
| **面由判据自己对，不进账** | 面 = `configFace()` 展开 ⇄ `git ls-files '*.mjs'` 求交（`splitTrackedFace()`，唯一实现），份数**不写进任何文件**；账本只有 `(文件, TS 码)` 与总数，多出字段即红 | 记进账本就等于两份口径，而账那一份只由 `--update`（或判定档自己）写 ⇒ 每新增一份干净脚本都逼人来记一次账；改成「判据自己写回」又多出「判定档只读还是可写」这一处自相矛盾（2026-11-01 一天 8 次：#2939…#2955） |

**面为什么会漂（2026-11-01 的两次现场，读作「为什么不再有那一格」）**：这一档此前只在
`grows` 那一圈看**报错数**，而「判了多少份」只在 `--update` 时被写进账本的 `face`、
读出来之后**从不参与判定** —— 于是「面变了」这件事两个方向都没有执行者，两次都是从
「别人提的 PR 全绿、重跑一次红了」那边读回来的。

- **收缩**：一份带红的脚本被删掉时，存量下降**是对的**、判据覆盖的面也一起缩小，两者在读数上
  分不开，账面一句提示都没有。现场：主干连续三次提交（`e56dc88f` / `11dd2416` / `78733ef6`）
  把入库 `.mjs` 从 221 推到 222，而账上的 `face` 还是 `67fd235e` 记的 228 —— 数天没人念，
  红落在「一个不动的 PR 重跑 CI」那一刻、一个与它无关的人身上（读数 `配置展开 229 份，账上写 228`）。
- **扩张**：新入库一份**一个错都没有**的脚本时，`grows` 一个格子都不涨（存量本来就是 0 处），
  `face` 是唯一本该开口的信号。现场：`#2948` 新增 `scripts/affected-tests/suspended-gate-tests.mjs`，谁都没跑
  `--update` ⇒ **同一条判据两个相反读数**：判据 `✓ 判决面 230 份`（退 0）、用例
  `配置展开 230 份，账上写 229`（红）。红只落在下一个动脚本的人身上。

**这一格修过两版，最后收成「没有第二个数」**（#2944 → #2984）：

- **第一版（#2944）**：`face.length !== baseline.face` ⇒ 退 1，两个方向都红、出路 `--update`。
  它让**判据**也说红了，但**没有让记账这件事发生** —— 本档是空账（`total: 0`），新增一份
  干净脚本时一个格子都不涨，要满足那条比对只有一条路：人再跑一次 `--update`。于是人手跟
  一次提交，红就每落一次在无关的人身上（**2026-11-01 一天里同一行被 8 个人各改一次**：
  #2939 / #2940 / #2945 / #2947 / #2952 / #2955）。
- **第二版（判定档自动对齐，`alignFace()`）**：数不再由人跟 —— 它自己对齐到入库的那一份。
  但它长出了第二处判定：判定档**写了**一个文件，而同一份用例里「`--update` 拒涨且一个字节
  都不写回基线」那条判的正是「判定档不许写」—— 两种跑法各自自洽、轮流红。
- **现行口径（#2984）**：`face` **不是字段**。判据能红不等于这件事该由人来记，那是判据自己的
  事实（`git ls-files` ⇄ 配置展开，`splitTrackedFace()` 唯一实现）；而「判据自己写回」又把
  「判定档只读」这条既有判据顶翻了。所以两条都不留：账本只有一本账 —— `(文件, TS 码)` 的
  处数与 `total`（存量，只降不升），`alignFace()` 退场。

**面上的份数是读数，不是数据**：它由判据每次跑完从 `git ls-files '*.mjs'` 现算，打在输出里
（`判决面：… 展开 N 份 .mjs（入库的 M 份）` 与结论行 `✓ 判决面 M 份 / 存量 K 处`），用例读的
是**同一次**算出来的值。于是「面 ⇄ 账两份口径」这一问没有了对象：新入库一份干净脚本 ⇒
存量一格不涨、账本一个字节不动、结论行自己跟着变；删掉一份脚本同理。`--update` 只留
「收紧存量」这一件事，`grows` 仍零容忍（新脚本带错照旧退 1）。
**账本多出任何字段都判红**（`tests/scripts-typecheck-ratchet.test.ts` 的「账本里没有
『判了多少份』那一格」）—— 因为多出来的那个字段，就是下一份会漂的副本。

> 这条口径在 2026-11-01 由 #2963 与 #2984 两张单**并行**得出（同一个结论、同一份删字段的
> 改动同时出现在两条分支上）。两张单都留着：各自的现场读数不同（#2963 记的是「`--update`
> 是谁都不跑的那一步」，#2984 记的是「自动对齐把判定档变成了会写文件的档」），而结论只有
> 一个 —— 记在本文这一节。

**为什么不是「当场清零」**（这是范围口径的另一半，别读成「登记了就没人管了」）：登记那一刻的
那 310 处里约一半是 `TS7006` 隐式 any 参数（要给 JSDoc 补类型），另一半是 `TS2339` /
`TS18048` / `TS2532` 那一族 —— 要在**启动链与构建链**的脚本里加守卫。把「覆盖面收口」与「改动面最大的
一次脚本重写」押进同一张单子，结论会互相遮挡：改动跑挂了会被人读成「扩面这件事不该做」。
所以本批只做面 + 账 + 自证，那批存量由 **#2589** 按批清（读数由
`pnpm check:scripts-types -- --report` 现算，不在文档里抄一份会过期的清单）。
**那一格现在清完了**（#2589 的最后一批：`scripts/lib/git-dir-literal-scan.mjs`）：合并后当场复算 =
**存量 0 处 / 0 份文件**、基线 `files` 为 `{}`、面仍是 `tsconfig.scripts.json` 展开的 215 份。
上面「为什么不是当场清零」因此是**历史成因**，不是现状描述 —— 账本自己的 `note` 也按这个
改成了空账声明（那段文字每次 `--update` 会被机器重写，它说什么下一个人就信什么）。
**空账不等于判据空转**：往一份无关脚本追加一个无形参类型的函数
（`export function f(a) { return a + 1; }`），默认档当场退 1 并逐格点名
`TS7006: 基线 0 → 当前 1（新增 1 处）`；账到 0 关掉的是**额度**，不是那一跑。
清账第一跑量到的一条**类型层的因果**（值得写在这里，因为它会反复遇到）：给形参补上
`{string[]}` 之后，`noUncheckedIndexedAccess` 会把「按下标取到的那一格是
`string | undefined`」这笔账**当场现形** —— 实测 `scripts/dev.mjs` 补一个 `@param`
就多读出四格新账，于是**「补类型」这一步不是纯减法**：改一份就要重跑一次那一条判据，
看总数往哪边走（涨了不是白改，是那几格一直在那儿、只是从前看不见）。

**执行者**（`check-gate-executors.cjs` 认的那一份，不是本文抄的）：
`.githooks/pre-commit` 的 D 组那一步 `脚本档类型检查(tsc 的 .mjs 全量面)`，与平台侧
「重档静态判据」的**同名条目**（`scripts/ci/ci-heavy-gates.mjs` 的 `HEAVY_GATES` —— 名称与
argv 必须与钩子逐字一致，`heavyGateRegistryProblems()` 在开跑前先自证，对不上就判红且
一条都不跑）。人在本地想单跑：`pnpm check:scripts-types`。

**代价说清楚**：这一档自己起一次 tsc，本机同一份基线连跑四次的墙钟是
**12.5 / 15.3 / 17.6 / 17.9 秒**（跨度来自 tsc 自己的冷 / 暖盘，不是判据在变 ——
跨天不要引用绝对数，口径同 §11.13）。因此它与 A 组那条 `tsc --noEmit` **同档**（重档，
`COMFY_HEAVY_GATES=1` 或平台那一跑），**不进默认那次提交**；`--no-run` 那一档只做面对账、
不起 tsc（实测 1.4s），它打印「这一跑**不构成**『类型层过了』」—— 便宜的出口不许被读成结论。

**与 §12.18 / §13.5.14 那句「不跑第二遍 tsc」的关系**（这条不是例外，是**互补**）：
那句禁的是**对同一张面复算一遍**（那份钱由 `check:base:batch` 在干净快照上付，§13.6.2）。
本档跑的是主配置**收不到的那 41 份** —— 与既有那遍的交集为空集，复算不出第二条结论，
只补出一格原本没人看的读数。判据本体（`tsc` 自己、那份 `strict` 尺）一字未改，
`tsconfig.scripts.json` 只有 `include`，`compilerOptions` 全部 `extends` 主配置 ——
**脚本档与应用档必须是同一把尺**，否则「脚本过了」和「业务过了」是两个不同的命题。

**刻意不做**：

- **不判 `.cjs` / `.js`** —— 那两种扩展名本来就在主配置的 `include` 里（实测 82 份 `.cjs`
  全部在场且零红），本案只补 `.mjs` 那一格。
- **不把 `.mjs` 加进主 `tsconfig.json` 的 `include`** —— 那样 `pnpm typecheck` 会当场带着
  **账上那一整本**红（读数由 `--report` 现算），而 `tsc` 自己没有「基线」这个出口；把它做成第二份配置 + 一条带账的执行者，
  才能让「全量在场」与「存量可记账」这两件事同时成立。
- **不在这一格里修存量、也不在这一格里判「谁该修」** —— 那是 #2589 那张单。

**账上只有一本账**（#2944 → #2984）：面是**构成**（判了多少份），存量才是棘轮（欠了多少处）。
把一个「构成」写成账本字段，就必然有两处要对的读数 —— 而 `--update` 是谁都不跑的那一步，
于是红的形态是**两个相反的读数**：判据 `✓ 判决面 230 份 / 存量 0 处`，用例
`AssertionError: 配置展开 230 份，账上写 228`，两者都没有说错话。「份数」本来就是一次
**读数**而不是一份**数据**：它由 `git ls-files` 决定，任何字段都只是它的缓存；
`--update` 因此只留「收紧存量」这一件事。

规则自测：`tests/scripts-typecheck-ratchet.test.ts`（13 条，全部落在临时夹具仓库里跑**真 tsc**，
一次也不写回仓库基线；条数以文件自己为准）—— 该拦的（面被改窄 / 面为空 / 新脚本带错 /
已有格子上涨 / `--update` 拒涨且**一个字节都不写回** / 被截断的一跑 / 未入库的产物被点名
且不进账（#2681：求交走判据自己的 `trackedMjs`，不在用例里抄第二遍））与该放的（等值绿 /
下降只提示不拦 / `--no-run` 不冒充结论 / 干净脚本入库与删脚本时账本**一个字节不动**、结论行
自己跟着变 / 账本字段面只有 `(文件, TS 码)` 与总数）每一档各一条执行者。
⚠️ 夹具必须**是它自己的 git 顶层**（`git init` + `git add -A`，`runCheck()` 在每次起判据前
同步一次）：否则判据走「没按入库清单筛」那一档、面取磁盘原值，「入库的 N 份」这条读数
就没有对象（实测 1 failed）。

##### 13.5.14.2 `@ts-nocheck` 的逐份台账（ISSUE #5445）

**立案现场**：`scripts/**` + `tests/**` 里有一批文件以 `// @ts-nocheck` 开头，整份从**类型
判决面**上摘掉。`check-scripts-typecheck.cjs`（§13.5.14.1）知道这件事，但它管的是「还剩多少条
tsc 红」—— 被 `@ts-nocheck` 摘掉的那份**一条红都不会产生**，于是它在那个读数里根本不可见。
立案时实测：**103 份**带这条指令，其中 **97 份**写了理由、**6 份光秃**，而两者在判据眼里
没有区别。其中 `check-doc-references.cjs`（`pnpm doc:check` 的唯一实现，AGENTS 硬规则 1
点名的执行者）与 `render-doc-placeholders.cjs`（`pnpm doc:render` 的执行者）都在光秃那 6 份里
—— **判据执行者自己不在类型判决面上，且没写理由**。

**为什么它值一条判据**：本仓所有静态门禁都以「棘轮只降不升 / 新增零容忍」为口径（死导出、
文件长度、函数长度、lint 规则、注释语言、脚本类型面皆是），而 `@ts-nocheck` 是唯一一条
**新增即豁免、且由写它的人自己决定**的通道：写一行，那份文件从今天起不进类型面，**不红、
不计数、不需要理由**。它不是理论风险 —— §13.5.14.1 记的「`ci-daily-build.mjs` 躺着两处死声明、
`tsc --noEmit` 全绿」正是这一格的历史现场，而 `@ts-nocheck` 比**没被 import 到**更彻底：
它连「被 import 进主 program」这条唯一入口也一并掐掉了。

**这一档判什么**（`node scripts/gates/check-ts-nocheck-ledger.cjs`，退 0 / 1 / 2 = 过 / 阻断 / 没结论）：

| 方向                   | 判据                                                                                                              | 不做会怎样                                                                                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **清单外新增**         | 源码里有 `@ts-nocheck`、台账 `scripts/gates/.ts-nocheck-baseline.json` 里没有它 ⇒ 红                              | 「写一行就生效」的通道原样留着，这就是本单要关的那一格                                                                              |
| **台账陈旧（双向拦）** | 台账里有、源码里已经没有了 ⇒ 红                                                                                   | 收紧一份却把条目留着，这张表就开始说假话，而它此后不会再有任何一次机会被发现（同 `check-eslint-exemptions.cjs` 判陈旧豁免那条理由） |
| **逐条必须有理由**     | 源码那一行的 `-- <原因>` 与台账的 `reason` 都要过下限（12 字）且不是占位说法                                      | 「历史遗留」说的是「这件事还没有答案」，而这一格要的正是答案                                                                        |
| **src 零容忍**         | 扫描面为 `src` / `scripts` / `tests` / `tools`；`src/**` 出现 `@ts-nocheck` 即红、不进台账                        | 应用代码没有豁免额度，出现即回到类型面                                                                                              |
| **条数棘轮**           | 台账相对 `origin/master` 同名台账只减不增；新增条目须带 `movedFrom`（主干条数）+ `movedIssue`（单号），无签字即红 | 新增一条豁免必须显形为一次判断，不能写一行就生效                                                                                    |

三条口径各有一处**刻意**（另加一条相对主干的条数棘轮，见上表）：

- **台账里不记份数**。份数是**读数**（`parseNocheck` 每次现算），写进台账就是第二份会漂的
  副本 —— §13.5.14.1 的 `face` 字段 2026-11-01 一天里被 8 个人各改一次（#2939…#2955）就是
  这个形状。账本只记**判断**：这份文件属于哪一类（`kind`：判据执行者 / 纯 Node 宿主 /
  一次性工具，用来回答「退出条件是什么」）、以及它凭什么还进不了类型面。
- **判据自己的落点不进扫描面**（`SELF_FILES`）。判据被拷进临时夹具时那一份自己就带着
  `@ts-nocheck`，而台账登记的是「被豁免的业务脚本」—— 不剔的话每一次夹具跑都多出一份
  「清单外新增」，与「这条判据自己是不是干净」根本不是一件事。同目录依赖
  `gate-scan-read.cjs` 由 `copyGateDeps()` 自动带进夹具，同一条口径。
- **理由只判长度那一档对纯 ASCII 让路**：`scripts/build/*` 那批紧挨着「会被
  `next-code-frame` 渲染到」的构建期模块（§12.4.6 的 ASCII 例外），英文一句
  `build-time script: runs outside the Next module graph` 已经是完整回答。

**执行者**（`check-gate-executors.cjs` 认的那一份，本文不抄）：`.githooks/pre-commit` 的 **D0**
那一步「`@ts-nocheck` 台账（新增即豁免的唯一通道，§13.5.14）」、`pnpm check:all` 的
`tsNocheckLedger` 一项（`quality-gate.mjs` 与 `quality-gate.ps1` **两侧同批登记** ——
这一档最初只落在 `.mjs` 一侧，`tests/ps1-consistency.test.ts` 的「两侧门禁名集合一致」当场判红，
因为只登记一侧的后果是 Windows 上 `-Mode tsNocheckLedger` 报「参数不在可选集合内」而 Linux
上 `check:all` 悄悄多跑一档，两侧谁都没有别的东西会红）、GA `pr-gate.yml` 静态格的「`@ts-nocheck` 台账」
（钩子 D0 那一步还要在 `scripts/base-check/declared-hook-steps.mjs` 的 `DECLARED_D0_STEPS` 登记，
否则 `tests/commit-gate-tier.test.ts` 的双向对账会红 —— 与 `.ps1` 那一侧同属「新增一步要同批改
哪几处」那张名单）。**为什么在 D0**：
纯读文件 + 正则、零网络零子进程（实测 < 0.3s），而豁免必须在**引入它的那一笔**上被拦 ——
挪到平台侧就是让下一个动那个文件的人替它付账（同 `check-tracked-secrets` 的 D0 理由）。
人在本地想单跑：`node scripts/gates/check-ts-nocheck-ledger.cjs`；`--staged` 只收窄**消息面**
（新增 / 理由按暂存面过滤），**陈旧那一向仍然全量判** —— 删掉源码的提交不带台账一起收敛，
这张表从那一刻起就在说假话。

**`--update` 只做加法**：它把**有理由**的新增收进台账，光秃的当场拒绝并**退 1**（「拒绝登记」
退 0 的语义是「额度已收到」，而一份也没进账 —— 那是假绿）。陈旧条目的清理是判断（删了？
改名了？），让脚本自己删就是「手改一下就把额度腾出来」的另一条通道。

规则自测：`tests/ts-nocheck-ledger.test.ts`（24 条）—— 纯判决（`judge` / `reasonDefect` /
`parseNocheck` / `narrowToStaged` 四支各喂夹具，含 src 零容忍与相对主干新增签字）与临时夹具
检出里的真子进程（新增红 / 陈旧红 / src 下出现即红 / 未签字新增红 / 台账缺失退 2 / JSON 坏退 2 /
面为空退 2 / `--report` 不参与退码 / `--update` 只加不减且拒退 0），外加一条**真仓正控**（本仓台账今天必须对得上）。

#### 13.5.15 依赖构建脚本 ⇄ `allowBuilds` 对账（`node scripts/gates/check-allow-builds.cjs`）

**立案现场**：AGENTS 硬规则 8 写着「新增含 postinstall 构建脚本的依赖：同步更新
`pnpm-workspace.yaml` 的 `allowBuilds`，否则非交互模式 `pnpm install` 会 exit 1」，
而这条规则此前**一个执行者都没有**。`allowBuilds` 在仓库里只被当**输入**读两次 ——
`check-deps-freshness.mjs` 拿它判「远端只改了 `allowBuilds` 这一档」的新鲜度、
`check-type-assertion-executor.cjs` 在文件头解释为什么不引 `jsonc-parser`（理由正是
「多一条依赖就要给 `allowBuilds` 记账」）—— 没有任何一处判过
「某个带构建脚本的依赖到底在不在名单里」。

**为什么这条值得在提交时响**：它要防的故障形状是**改动点与故障点不同人，中间还隔一次安装**。

- 漏登记的人当场看不出来 —— 他自己的 `node_modules` 早就装好了，增量 install
  甚至直接 short-circuit；
- 第一次复现是在**下一个人**（或另一台检出、另一个容器、另一台 NPC 工作区）跑
  `pnpm install --frozen-lockfile` 的那一刻，`ERR_PNPM_IGNORED_BUILDS` 以 exit 1 中断；
- 表现是「这个仓库装不上依赖」，而按 §13.6.3 的口径这句话会被误读成
  「本机跑不了门禁」—— 一条登记疏漏升级成一次全场排查。

同族先例：`check-app-version.cjs` 守的也是「同一个事实抄在多份清单里、漏改一处时
当场看不出来」。那一处判「三处相等」，这一处判「名单覆盖齐全」。

**判什么**（三点都不是新增语义，而是照 pnpm 自己的判定口径抄：它按**包名**批准，
对名单里没有的构建脚本直接失败而不是警告）：

1. `pnpm-workspace.yaml` 在，且其中有 `allowBuilds:` 块 —— 块没了就是名单整档消失，
   正是本判据要拦的根状态；
2. `node_modules/.pnpm` 在 —— **缺依赖判红而不是跳过**：把「读不到扫描面」写成
   静默 `exit(0)`，判据会在一份依赖都没读的情况下报绿，那是 §13.5.12 那一族里最坏的
   一种。话术里直接给出那一条命令（`pnpm install --frozen-lockfile`），并按 §13.6.3
   写明「缺失只表示还没装，不表示本机装不了」；
3. 每一个**已安装且带 `preinstall` / `install` / `postinstall` 的包**，都必须在
   `allowBuilds` 里有一条显式条目 —— `true`（批准执行）与 `false`（显式拒绝）**都算
   回答过**，漏答才是问题；
4. **「已安装」以当前依赖图为准**（ISSUE #3523）：pnpm 移掉一个依赖之后**不回收虚拟
   store 里那个条目的目录** —— 磁盘上留着上一份依赖图的条目，而名单是按**当前**依赖图
   维护的。不把两者对齐，一次「移掉一个带构建脚本的依赖」的提交就会在**本地**被判红，
   而平台流水线（全新检出、没有残留）是绿的 —— 同一份代码、两台机器两个结论。
   归属问**锁文件**（`pnpm-lock.yaml` 的 `packages` 段就是当前依赖图的解析结果，
   粒度 `name@version`）；残留**不参与**对账，但**会被点名**（它还在磁盘上，不点名
   就完全不可见）。锁文件不在 ⇒ 归属问不出来 ⇒ 按「磁盘上的一切实打实算」处理 ——
   那个方向是**误红**而不是**误绿**（把一个真依赖漏掉才会让别人的安装炸）。

**刻意不判的**（都写进判据的文件头）：

- **名单里多余的反向条目**（登记了、但当前没有构建脚本的包）。这一档在现状里是**多数**，
  且其中一半是故意的：`better-sqlite3` 显式 `false` 的理由写在 `pnpm-workspace.yaml` 里
  （v13 改成随包附带 `prebuilds/`，仍带 `gypfile` 会触发一次必然失败又毫无产物的
  `node-gyp rebuild`），`@prisma/*` 是给可选 peer 覆盖留的位。反向判红会把这两种
  正当形态一起打成违规 —— 那是「误报一片」，不是收紧判据（§11.18.4）。
- **store 残留**（磁盘上还在、但已不在当前依赖图里的包）：它们不会被装、因而不会让
  别人的 `pnpm install --frozen-lockfile` 失败 —— 判它们等于拿一个不会发生的故障去
  阻断一次提交（ISSUE #3523 的那一条）。判据仍会**念出**它们并给出清法。
- **该不该批准**（`true` 还是 `false`）：发布/构建判断，与「同步更新名单」不是同一件事
  （§12.18：不再为此写一个启发式扫描器）。
- **版本粒度**：pnpm 按名字批准，同名多版本共享一条条目是既定语义。

**为什么读 `node_modules` 而不是 lockfile 或 registry**：`pnpm-lock.yaml` 不带 `scripts`
字段（它记解析结果与完整性，不记生命周期），从它推「有没有 postinstall」要引第二份数据源；
问 registry 要网络，与本仓判定型入口的「零网络」口径相反（同 §13.5.13 那句
「判据自身不做网络请求」）。而 `node_modules/.pnpm/<条目>/node_modules/<包>/package.json`
是**已经装出来的事实**，与 pnpm 判定构建脚本时读的是同一份输入，不存在
「判据与工具看不同来源」那道缝。扫描复用 `gate-scan-read.cjs` 那层容错读取
（条目在扫描期间消失要计数并进结论行，不能崩、也不能静默跳过）。
**锁文件仍然读**，但读的是**另一个问题**（归属，见上面第 4 条）：生命周期脚本问磁盘，
归属问锁文件 —— 两问各取自己的权威源。锁文件的解析复用**本仓已有**的那一份
（`scripts/lockfile/lock-diff.mjs`，零依赖、已处理 pnpm 12「两份 YAML 文档」的形态），
不另抄一个解析器（§12.12 / §12.18）。

**输入的三态：消失 / 没读到 / 读不成**（ISSUE #3269 / #3274）。「条目在扫描期间
消失」（ENOENT 族）计 `unread`，以 `exit 2` 不给结论；**第三种形状是文件在、字节
读到了、但内容不可信**（`package.json` 解析失败或解析出来不是对象 —— 安装被中断
写了一半、盘上损坏都长这样），单独计 `untrusted`，同口径 `exit 2`，但话术各念各的：
`vanishedNote()` 那句「扫描期间消失（工作区并发变更）」对解析失败不成立，解析失败时
工作区可能完全静止。此前这一支被 `scriptBearingPackage()` 返回 `null` 折进「无站点」
静默跳过、照旧报绿 —— 而那份坏内容里可能正好藏着一条 postinstall。合法的「无站点」
（合法对象、没有生命周期脚本）不受影响，仍判绿；两族「没读全」时已经读到的违规
事实照旧列出，不因 `exit 2` 被吞。

**为什么是条件触发（`--staged`）而不是每次提交都扫**：一次全树扫描实测 4.5s、零网络、
零子进程，与 `check-non-null-assertions.cjs` / `check-ui-primitives.cjs` 同档（同为全树扫描
那一类），而能让「带构建脚本的依赖」发生变化的输入**只有那三个文件** —— `package.json`
（直接依赖）、`pnpm-lock.yaml`（解析结果；传递依赖的新版本可能新带一个 postinstall）、
`pnpm-workspace.yaml`（名单自己）。只加碎片 / 只改文档 / 只动 `src/` 的那一类提交根本不在
靶子里，扫多少遍结论都一样。这与 ISSUE #1747 给 D 组两步全库扫描定的口径同源，也是
§13.5.12 那句「无条件挂上昂贵的判据 ⇒ 所有人开始 `--no-verify` ⇒ 判据归零」的直接推论。
跳过时**打印「未触及依赖面」**（与「扫过之后没问题」在输出上可分，不伪造绿），
读不到暂存清单走 `exit 2` 而不是冒充跳过 —— 这两件事都由 `gate-scan-read.cjs` 的
`skipUnlessStagedTouches()` 一处实现，本判据不另写一份；依赖面清单的**唯一出处是
`scripts/lib/dependency-face.mjs`**（`check-deps-freshness.mjs` 与 `check-allow-builds.cjs` 共用）。
为什么单独成件而不是从那份判据 import：它带着 `lockfile/lock-diff.mjs`、
`launcher-core/worktree.mjs` 一串下游，为一个三项常量拖进整条链，代价落在门禁自测的
临时工作区上（少拷一个就是 `ERR_MODULE_NOT_FOUND`，读起来像被测判据坏了）；就地抄第二份
则会在清单将来加第四项时静默漏判（§12.12「漂开的形态是静默的」）。

**「只在依赖面判」不是把判据松掉**：带构建脚本的包只能从那三个文件进来，触发条件与违规
的可能来源是同一批文件；且存量实测为 0（1377 个安装条目里只有 3 个带构建脚本、全部已登记），
没有历史欠账被留在跳过档里。

步数**不写在这里**（§13.5.10 与 ISSUE #1407 的口径：数字会静默过期，唯一出处是钩子里那句
`D(N 个判据脚本)`，由 `tests/doc-check-hook-wiring.test.ts` 核）。

规则自测：`tests/check-allow-builds.test.ts` 分三层 —— 判决面（登记 `true` 放行 /
显式 `false` 放行 / 漏登记判红且点名 / 作用域包按 `@scope/name` 认名字 / 空串脚本不算站点 /
同名多版本按去重后的名字计 / 反向条目不误报）、输入面（`allowBuilds` 块缺失 /
`pnpm-workspace.yaml` 缺失 / `node_modules/.pnpm` 缺失三档都必须红，且话术指路那一条命令；
另有 hoisted 层与「没读全」三态、以及「读到了但读不成」的不可信输入两组 ——
坏 JSON / 非对象 ⇒ `exit 2` 且话术不与「消失」混用，合法无 scripts 仍判绿）、
**归属面**（ISSUE #3523：在图里但没登记 ⇒ 照旧红；store 残留 ⇒ 不参与对账且被点名；
锁文件不在 ⇒ 按磁盘上的一切实打实算 —— 误红不误绿）、
条件触发面（暂存不在依赖面 ⇒ 跳过且打印理由；暂存命中依赖面 ⇒ **照旧真扫、违规照样阻断**；
无暂存 ⇒ 跳过 —— 只看退出码不够，「跳过」与「扫过没问题」同码，把 `--staged` 实现成
「永远跳过」的改动会全绿通过）。接线那两条与 §13.5.12 那一族同形：解析 D 组步骤、
只认真调用，另钉一份 §13.1 清单在场；而断言里 `cmd` 逐字带 `--staged`，
所以「抹掉这个 flag」与「摘掉整步」在本文件里等价（同 §13.5.5.1 那条的理由）。

#### 13.5.16 翻闸删掉的旗标 ⇄ 还在教人跑它们的散文（`node scripts/gates/check-gate-flag-claims.cjs`）

**立案现场**：ISSUE #1811 把 18 条棘轮翻成硬闸，每条都删掉 `--update` / `--strict`
与那份基线。**判据本身没问题，问题是「谁还在说跑那条命令」**—— 收尾复审里人工 grep
一遍翻出 8 处（最重的一处在**用户可见的阻断输出**里：`check-reformat-only.cjs`
的红话末尾叫人去跑 `check-format.cjs` 的 `--update`，而那条命令**已经删掉**了）。那一轮的做法是**补实例 + 写下一个动作**（「翻闸时顺手 grep 一遍旧旗标」），
而**动作没有执行者** —— 下一批翻闸必然再漂一次。

这一节把它机器化。**judged 面刻意不覆盖「全仓 grep 有没有出现这个词」**：

- 沿革叙述里必须出现它（§11.25.1、§13.5.1、§16.2.3、`changelog.d/**` 大量如实写着
  「曾经带 `--update`、翻闸时删掉」），而「写错」与「如实记述沿革」在文本上同形；
- 实测把口径放成「用法块里提到的任何旗标都得在实现里读得到」，全仓报出 **17 处**、
  **16 处是假红**（`argv.indexOf("--x")` / `flags.has(名字)` / `argv[i-1] !== "--baseline"`
  / 位置透传）——「实现里读不到」与「这个旗标不存在」是两件事，而前者的读法有**无穷多种**。
  判据一旦靠枚举读法，就会在每种新写法上静默失效或误报，而**会误报的判据活不过一次评审**
  （§11.18.4）—— 那正是 §12.18 点名的那类「靠清单守、下一次就漂」。

所以判据面**恰好等于翻闸的风险面**，四格：

| 格  | 判什么                                                                                                                                                                  | 少了它会怎样                                                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ①   | **用法块承诺 ⇄ 实现**：脚本头部注释块里教人跑**自己**的那一行承诺了 `--update` / `--strict`，而实现里一个字都读不到                                                     | 翻闸删旗标后用法块一直「照它跑却没反应」，而没有任何东西会红（`--report` 一路绿灯，读的人只会以为那旗标大概没用）                                                                                     |
| ②   | **棘轮归类表的陈词 ⇄ 事实**：`tests/ratchet-update-guards.test.ts` 的表里点名一份基线 = 断言「拥有它的脚本今天仍带 `--update` 落盘通道」                                | 口径改了、表没跟着改，而表是**别人读它时的唯一线索**（#1845 那 8 处里有 2 处正是「别人替它做的断言」）                                                                                                |
| ③   | **命令清单 / 红话字面量里的旧旗标**：`node scripts/<已翻闸脚本> --update` 出现在钩子、规范门禁清单、或字符串字面量（红话）里                                            | #1845 那处「红话叫人跑一条自己会拒绝他的命令」原样复发                                                                                                                                                |
| ④   | **翻闸台账点名的脚本必须有执行者**：`HARD_GATE_FLIPS` 的键在**门禁链**（钩子 / `quality-gate` 三处步骤行 / `run-ast-gates.cjs` 的聚合表）**或**按需召唤台账里至少占一条 | 「已翻硬闸」这句话只兑现了一半 —— 翻闸的语义是「命中即退 1」，而**退 1 要有人跑**才发生。把一条判据从棘轮翻成硬闸却不给它落点，得到的是「账面写着硬闸、实际连棘轮都不如」（棘轮至少有钩子里的那一步） |

四格的落点都**只认「命令」形态**，不认「提到了那个旗标」：
①看**头部注释块**（实现里的红话话术与用法行同形同词，混进来判的就是另一件事）、
②把基线名经 `baselineOwners()` 现算翻成脚本名再问它自己（不抄第二份对照表）、
③认「脚本名 + 旗标**同现于一行、且落在引号里**」，再过一道 `RETIRED_WORDS`
（已删 / 原本还有 / 同族先例 / 棘轮时代…）滤掉如实记述沿革的行；
**④ 的两条落点都现读**（门禁链那三处与聚合档的 `script:` 表项、按需台账的 JSON），
不在这里抄第二份清单 —— 新增一条翻闸时不需要回来改这份判据。

**④ 为什么不复用 `check-gate-executors` 的「无执行者」口径**（§13.5.12）：那一条判的是
「**登记了没有**」（每份判定型脚本都要有落点或台账），这一格判的是「**翻闸台账里那句
『命中即退 1』有没有兑现**」—— 对象不同（一个是全部判定型脚本，一个是翻了闸的那批），
而后者是 ISSUE #1811 这条线上唯一还没被机器盯过的断言。`tw4-*` 两条正是实例：
它们在 §13.5.12 的台账里是**正当**的（起 Tailwind 引擎、单次约 6s，按需召唤），
若无 ④，「翻闸」与「有没有人跑」这两件事之间就没有任何接线。
`RETIRED_WORDS` 不是「让判据猜语义」，它是**把已知的正当形态显式列出来**
（与各判据的 `EXEMPT_SITES` 同构），逐条都能指到实例。

**这条判据自己有一处自豁免**：它的文件头是**立案现场的描述**，必然要点名那两个脚本与
旗标 —— 描述的是**过去发生的事**，不是教人跑。豁免只覆盖这一份文件，不是
「凡是描述历史就不判」。

**刻意不判的**（写进判据文件头）：

- **沿革叙述里的旧旗标**（同上）；
- **散文那一半**（本节自己、§11.25.1 的收尾叙述）—— 与 `RETIRED_RATCHETS` 那格的
  结论相同：文字不可判，只能靠人对读。本判据只把**能证明的那一半机器化**；
- **`--report` / `--verify` / `--grep` 一类**：读法有多种，且都不是翻闸的动作对象；
- **跨行的「注释块描述了一个相邻调用没传的旗标」**（#1845 里 `.githooks/pre-commit`
  的 R5 注释就是这一形：整段讲 `--strict`，而紧下一行的调用不带任何 flag）——
  判它要先确定「哪段注释配哪一行代码」，那是启发式，会误报一片。这一形留在人对读那一半。

**成本**：纯文本扫描 140+ 份脚本 + 两张清单，实测 < 0.3s（零网络、零子进程）——
照 §13.5.4 的成本判据，这个量级该进钩子而不是按需召唤。

规则自测：`tests/gate-flag-claims.test.ts`（14 条）**四格**各自**双向**验 —— 该红的红、
对照组（当前真仓库）绿，并显式钉住「扫描面非空」（一份脚本都没扫到时本判据恒绿，
那正是它要防的形态）。它进 C 组固定清单：判据读的是**别的文件的文本**，
import 图一概追不到 —— 而「改一份判据脚本的用法块」恰恰就是它要抓的那种改动。

#### 13.5.17 三条「文档面」判据从钩子挪到平台侧（ISSUE #1975）

**背景：平台侧回来了，钩子就该只留「提交那一刻非过不可」的那一批。** `.cnb.yml`
在 ISSUE #1959 重新启用（跑在自托管节点、不参与核时计费，见 13.5.3），于是同一批判据
**第一次有了第二个执行者**。而有第二个执行者的判据里，有一批的共同形状是
**「它的结论挡不住任何一次代码回归」** —— 判的是文档、生成物、台账这些**读者面**的
一致性，漂了的最坏后果是「有人照着一份错的文档去做」。这类判据留在每次提交里，
买到的只是「更早半小时知道」，付的却是「每个提交都等一遍」。

**这一批挪走的是三条**（对应 D 组那三步的撤销）：

| 判据                                                         | 钩子档实测·那一次的取样    | 为什么它在「提交那一刻」这一档上不承重                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check-docs-api.cjs`（`docs/api/**` 生成与自检）             | **三十秒级（触发即付满）** | **当时本档最贵的一步**。它的输入面跳过是 `ifModify` 那一层，但 `src/lib` 一分都不落空地落在输入面里 —— 于是「改一个 `src/lib` 文件」这种**最常见的提交**照旧付满整笔。而它判的是「API 文档能不能生成出来、生成的那份可不可用」，产物漂了不影响任何一次运行（⚠️ 2026-10-23 起它的**判据对象**也变了：产物不再进 git，见 §13.5.5.1） |
| `render-doc-placeholders.cjs --check`（`docs/generated/**`） | 72ms（便宜）               | 便宜不是留下的理由。它判的是「编辑文档改了却没重渲染」，而**忘了重渲染**在本地跑一次 `pnpm doc:render` 就知道 —— 这是个「人顺手做」的动作，不值得进提交门槛                                                                                                                                                                        |
| `check-doc-references.cjs`（= `pnpm doc:check`）             | 154ms（便宜）              | 同上。ISSUE #1371 把它从「手动档」翻进钩子时，翻的理由是「§13.5.4 记的『不进钩子』依据是网络与耗时，而它零网络、0.6s」—— 那个理由仍然成立，但**它回答的是「能不能进」，不是「该不该留」**。平台侧回来后，「该不该留」的答案变了                                                                                                    |

⚠️ **上面那一列是「挪走那一刻的取样读数」，不是现价**（口径同 §13.5.8 里的取样读数，也同
ISSUE #2694 那一批把「固定清单有几份」收成命令形态的决定）。`API 文档生成与自检` 这一格的墙钟，
在本仓**只许写在这一处**，而写的仍然是**取法 + 带量具的样本**：

| 取法                                            | 谁在给这个数                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm ship --stage-log <sn> API 文档生成与自检` | 平台那一格自己的逐格原值（毫秒由平台计，剥 ANSI、给完整日志行号）      |
| `node scripts/gates/check-docs-api.cjs`         | 本机全量档（写 `docs/api/`，**不进 git**，产物只在本机，见 §13.5.5.1） |

2026-10-31 取到的样本，**量具随数一起引**：

- 平台：`cnb-btq-1k5uq6pl7` **103s**、`cnb-imr-1k5unh2r9` **137s**（两跑都是接槽形态、
  同一入口同一旗标，取自 `get-build-status` 的 `stages[*].duration`）；#2839 的单子上另记一笔
  `3m 5s`（≈185s）—— 那一笔**没留 sn**，所以只当量级看，别当对照臂。
- 本机：#2839 里那次暖态、ReFS、非并发、无其它负载 —— **169.4s**，且 `EXIT=1`
  （那次红的是同一天由 #2835 修掉的主干存量 ⇒ **退码与墙钟是两件事**，读数照样能用）。

⇒ **同一个入口在 100~190s 之间走**：产物面在长（一次生成两千多份）、typedoc 的耗时随解析面与
负载走，所以它**没有单一现值**可写。这一格从挪走那一次取样的三十秒级漂到今天，**差 5 倍而账面
一条红都没有** —— 那才是「不往各处抄秒数」的全部理由（#2839 数到十处复述点，本批全部改成
「数十秒级 + 见本节」的形状，含 `AGENTS.md` 与 `.githooks/pre-commit` 里那两处）。

**2026-11-03 复测（ISSUE #2843 落地后）**，同一台机、暖态、ReFS、非并发，取法与量具同上：

- 端到端 `node scripts/gates/check-docs-api.cjs`：改前 **111.7s**（`EXIT=0`）→ 带旗标 **33.6s**
  （`EXIT=0`），产物读数一字不差：**2859 份文件 / 391 个模块页**。
- 同一份 `typedoc.json` 直接跑 typedoc，正反两种顺序各一对（排除缓存先后的影响）：
  无旗标 **58.1s / 83.3s**，带旗标 **29.5s / 26.8s** —— 省下的正是 typedoc 自己那趟类型检查。
- **type error 不再由 typedoc 报**：它和 PR 档的 `tsc --noEmit` 是同一份结论，现在由那道闸
  唯一承担；本仓没有任何一处把「typedoc 报 type error」当成门禁（typedoc 退 3 时平台那一格
  只是红，红里读不出是哪一类错）。合成样本实测：一个 `return value` 的类型错误在无旗标时是
  `Found 1 errors and 0 warnings` / `EXIT=3`，带旗标后不再出现。
- **warning 类照报**：临时往入口文件放一个坏 `{@link}` —— 带旗标时 typedoc 仍打
  `Failed to resolve link to …` 与 `Found 0 errors and 1 warnings`，且本判据照旧退 1
  （它的口径是「JSDoc 漂移、死链与收不进文档的符号不许静默漂」）。旗标只跳过类型检查，
  不动 validation。

**落地方式**：`scripts/docs/typedoc-run.mjs` 起 typedoc 的那一处固定带 `--skipErrorChecking`
（参数面收进 `typedocArgs()`，由 `tests/typedoc-run.test.ts` 钉住）。要价的时候**当场取**，
别引用上面任何一行。

**不新写判据**去对账「文档里的秒数 ⇄ 实测一致」（硬规则 24 末句：那是一条按字面量扫文档的脆判据，
而秒数本来就该带量具，机器判不了量具）。

**同一族的另一形是「条数」**（ISSUE #2878）：一份清单的**条数**被抄进注释/话术，而判据比的
是清单本身 ⇄ 它的真相源 —— 于是数字漂了**没有任何一格会红**。2026-10-31 那次普查与处置一共
落在 **7 处 / 8 个数字**上（`.cnb.yml` 五处、`.cnb/web_trigger.yml` 一处、一条判据的话术一处），
当场读数：「收窄面（17 条）」那份面实际 **18** 条（数那一格 `ifModify:` 那段即得）；
「每日那 **12** 格」共**五处**（`.cnb.yml` 三处 + `.cnb/web_trigger.yml` 一处 +
`tests/no-platform-ci-config.test.ts` 的断言话术一处），而那条档今天 **13** 格
（`node -e` 数 `.daily-gates` 锚点 ⇄ `COMFYAPP_CI_DAILY_GATES` 那份折叠清单，两份都是 13、
且逐字同名）；同一行里那句「这一条是三格」实际 **5** 格（`.package-gates`，另加
`endStages` 那两格）；「80 条 spec」而 `pnpm exec playwright test --list` 报
**81 tests in 21 files**。
处置口径与秒数同一条：**注释里不记账数，要数就问取法**（清单本身 ⇄ 算它的那份模块 ⇄
双向核对它的那条判据），并把「这里曾经写过几」留在原句里当来历。
`ci-token-scopes.mjs` 的「**14** 条探针」三处**当场核对为正确**（`PROBES` 数组实测 14 条），
所以本批没动它 —— 它是同一族里"还没漂"的那一半，不是例外。
**同样不新写判据**去对账「注释里的条数 ⇄ 实际条数」：#2839 已经量过那种扫描的代价
（扫 48 份文档得 52 处命中、几乎全是误报 —— `pnpm tauri` 那类二进制名、散文里的那个词、
以及带年代的历史叙述），而名字空间是三层、判据只比得到一层。

**两格配套口径**（ISSUE #2885，#2878 收尾时被我自己漏掉的那两处）：

- **引用别人原话而那句话里带条数**：处置是**保留实质、把数标成"当时的"并给取法**，
  既不留在现在时里当现值（下一个人会照它复核并得出"漂了"的假结论），也**不许换成今天的数**
  ⚠️ **「不用 `head -N` 收口」只解决「命令截断」，不解决「命令本身是 POSIX 形态」**
  （ISSUE #2978）：本仓日常开发与 CI 节点**都是 Windows**（`.cnb.yml` 头注第 3 条：
  stage script 默认走 PowerShell，`rm -rf` / `>` 那套一律不成立），而 `head` / `sed -n` /
  `awk` / `wc -l` 这些是 POSIX 工具、在 PowerShell 里**不是别名也不是 cmdlet**，它们给出的是
  `CommandNotFoundException: The term 'head' is not recognized as …` —— 那行红**不是**判据红、
  也不是数据异常，是**命令写法不适用本机宿主**。两个坑叠在一起时最难分辨：#2878 那种是
  「跑成功了但只看了一半」，#2978 这种是「一个字节都没跑」。
  ⇒ 普查 / 取读数的命令一律写成**跨平台形态**：一行 `node -e`（或 `node scripts/<名>.mjs`）,
  要截断就在 JS 里 `slice`，要计数就 `list.length`；**计数时更不许截断后报数**
  （`grep -c` / `list.length` 取满再说不存在，同 §13.5.13 的「取满再说没有」）。
  —— 那是把证据改写成现值，A/B 族那条分界禁止的事。实例：`tests/no-platform-ci-config.test.ts`
  里那句「业主口径是『不与现有那 12 格混在…』」，改成陈述实质（「独立一条，不要并进
  `*daily_gates` 那张表」）+ 一句「原话里的数不在这里记账，取法见本节」。
- **做这类"数有几处"的普查时，检索命令不许用 `head -N` 收口**。#2878 那一批就是这么漏的：
  命令接了 `| head -12`，我看到 12 行就当全量在报，于是"7 处 / 8 个数字"这句话本身是**截断态的
  读数**；合并之后不带截断重跑同一条检索，多出来一处现役的（同一份判据文件里另一条用例的注释）。
  这与 §13.5.13 / #2392 给判据侧立的「取满再说没有」是同一条纪律的人侧形态：
  **覆盖面要自证** —— 报"共 N 处"之前先 `| wc -l` 一次，并把分类逐条对上号（对不上的那几行
  要么归入某族、要么写进"查了没动"，两种都比沉默强）。

**编号引用的载体口径**（ISSUE #2591）：本仓文档里的 `ISSUE #n` **只指单子**，PR 一律写 `PR #n`
—— 单号与 PR 号是两套共存的编号段（ship 建单、PR 标题再带单号），
载体互斥可机械判定（实测：#2586 是单子而 get-pull 2586 → 404；#2581 是 PR 而
get-issue 2581 → 404）。历史上把 PR 号写成 `ISSUE #` 的 17 个号已改标为 `PR #`；
引用一个 PR 号而写着 ISSUE ⇒ 是缺陷。平台快照判据（离线档检出力实测为 0 的原因
也记在那张单里）待落地。

**判据一个字没改，挪的只是执行者。** 三条脚本的 `--check` / `--staged` 档原样保留，
本地随时可手跑（`pnpm doc:check` / `pnpm doc:render` / `pnpm run docs`），
平台侧那三步跑的是**同一份脚本、同一个档**。所以这不是「放宽判据」，是
**换一个更贴切的执行者**：平台侧走全量档，判的是「合并后的源码与产物一致」，
比本地那一档（对着工作区里半成品状态的暂存区判）更接近要守的那件事。

**为什么偏偏是这三条，而不是别的**（判据是「结论的作用面」，不是「步骤有多贵」）：
D 组里比它们贵、也同样「不必每次跑」的步骤还有的是（`check-a11y-rules` 1.6s）——
但**那些判的是源码形态**（a11y 规则开关、重复块、函数长度），漂了会当场变成一次真回归，
留在提交那一刻是对的。

⚠️ 这一节当时把 `check-format`（冷缓存 21s）也归进了「判的是源码形态，留在钩子里是对的」
那一列。**那个归类后来被推翻了一条**（ISSUE #2010，见 §13.5.1.1）：格式漂了不构成真回归
（没有运行时症状、改回来只是再跑一次 `--write`），所以它按同一把尺子（「结论挡不挡得住
一次代码回归」）挪到了平台侧 —— 挪它的理由与这三条**逐字同源**，不是新开一套口径。
而这三条的落点是**文档与文档生成物**：`docs/generated/**` 当时是**提交进 git 的产物**
（#3586 起已退出入库产物，见 §13.5.5 的退役块），
漂了不会有任何运行时症状，只会在下一次有人读文档时误导他。
（⚠️ **2026-10-23 起 `docs/api/**` 不再提交进 git**（ISSUE #2231）—— 那一族的判据对象
随之从「与源同不同步」改成「生成一份 + 自检」，见 §13.5.5.1。）

**「挪走」这件事的两条边界**（同 §13.5.4 的代价判据，别把它读成「便宜就该进钩子」）：

1. **不是「进 platform 就等于可以不管」**。三条在 `.cnb.yml` 里各有一步，
   它们的在场由 `tests/no-platform-ci-config.test.ts` 的 `COMFYAPP_CI_GATES` 顺序清单
   与 `tests/doc-check-hook-wiring.test.ts` 的接线判据一起钉住（「钩子里没有」+
   「平台侧有」两半都判）—— 撤掉钩子里那一步之后，**没有任何别的判据**会看见
   「平台侧那一步也没了」，而它的失效形态正是「谁都没跑它」。
   ⚠️ **2026-10-20 至 2026-10-22 之间，那两半都「绿」而那三步一个执行者都没有**
   （两次搬动在中间对穿，详见 §13.5.28）。⇒ 接线判据现在核的是「**真会跑**」，
   不再是「名字在某张表里」。
2. **本地出口照旧在，且是唯一入口的形态没变**：`pnpm doc:check` / `pnpm doc:render` /
   `pnpm run docs` 三个脚本入口一字未动。「不知道平台侧跑没跑」的人仍然可以在本地
   按需跑一次 —— 挪执行者不等于删能力。

**钩子这一档的步数一律不写进文档**（§13.5.10 / ISSUE #1407 的签字口径）：
想知道它现在几条，跑 `grep -c '^  run "' .githooks/pre-commit` —— 钩子注释本身**不写**这个数
（ISSUE #5473：写进散文就要人工同步两处，且并行分支合并必冲突），文档里写死一个数
只会变成第三个各自过期的副本。

#### 13.5.18 平台侧门禁的增量收窄：`ifModify` ⇄ 登记表双向同源（ISSUE #1981）

**立案现场**：用户问「CI 里的检查能否增量，而不是没有改动也重跑」。答案在这一处
**平台与本地是两套形态、同一件事**：

| 这一层                           | 本地钩子                                                          | 平台侧（`.cnb.yml`）                                              |
| -------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| 「改动没碰到扫描面就跳过」的机制 | `scripts/gates/gate-scan-read.cjs` 的 `skipUnlessStagedTouches()` | stage 级 `ifModify: [glob…]`                                      |
| 输入面                           | 暂存区（`git diff --cached`）                                     | 本次事件的变更文件（`push` 对比 before/after、`PR` 统计 PR 变更） |
| 语义                             | 一个都没落在扫描面内 ⇒ 跳过                                       | 一个都没落在 glob 内 ⇒ 不执行                                     |

官方语法手册（`zh/build/grammar.md` 的 `#stage-ifmodify`）明确它**支持 PR 触发的事件**
（原文：「PR 触发的事件，统计 PR 中的变更文件」），正是这条流水线要跑的那一类。
`ifModify` 在 Pipeline / Stage / Job 三层都有，本仓用 **Stage 级**：这样「前提步骤 +
全库级判据照跑、按扫描面收窄的判据按需跑」能表达在同一份流水线里。

**两条安全边界（都是「宁可多跑」的方向，不必额外加判据）**：

- **新建分支的 `push` 事件忽略 `ifModify`**（官方：没有「上一个 commit」作为对比基准）
  ⇒ 全部照跑；
- **没有 `ifModify` 的 stage 就是默认档 = 任何改动都跑** —— 本档绝大多数 stage 在这一档，
  含**全部前提步骤**与**全部全库级不变量**。

**判据门槛（哪类能进收窄名单，不是「哪几条更贵」）**：扫描面**封闭且可穷举**。
三条必要条件，缺一不许进：

1. 脚本里有 `SCAN_DIR` / `SCAN_DIRS` / `SCAN_ROOTS` 这类常量（也就是它本地那一档
   `skipUnlessStagedTouches()` 用的**同一份根**）；
2. 没人能「从别处」把它弄红 —— 违规只可能出现在扫描面内的文件里；
3. 它自己不判**全库级不变量**。

⇒ 因此下列几类**一律不收**（收窄成任何子集都是漏判）：

- **前提类**（`工具链自证` / `Python 可用性` / `Python 探针读数` / `环境前提` /
  `Install dependencies` / `分支守卫` / `同步数据库表结构`）—— 后面每一步都依赖它们，
  跳过等于让「没跑」看起来像「过了」；
- **全库级不变量**（`类型检查` / `文件结构硬规则` / `UI/逻辑分离` / `lib Node-only 声明`）——
  扫描面是整个 `src/**` + `scripts/**` + `tests/**`；
  > ⚠️ **`格式化提交分离` 2026-10-17 曾从这一列挪进登记表**（ISSUE #1993，口径见 §13.5.21）：
  > 它判的是「这次提交里有多少个文件只是被格式化器重排过」（现役 oxfmt；判据本体是
  > 把改动前的内容整批跑一遍格式化器再回读比对）—— 面是「源文件扩展名」，不是
  > 「全仓任何一处改动」，所以它属于「扫描面封闭」那一档。**2026-10-19 起它随另外几条一起收进聚合执行者**（见下一段），于是登记表里也
  > 没有它了：它的执行者换了，而「收窄」这一层对一个装十条判据的格子不成立。
- **文档面三条** —— `API 文档生成与自检` 的输入面是从 typedoc 的解析根派生的
  （`tsconfig.json` 展开 ∪ import 闭包，域远大于「改了 docs」；2026-11-05 起已降到每日档、
  **不再挂 `ifModify`**，见 §13.5.23 第五处）；`文档引用与权威源一致` 判的是**全库**文档
  里的引用与权威源一致。`生成态文档与源同步` 曾是唯一被收窄的三条之一（ISSUE #1981：
  `SCOPED_DOCS` 全在 `docs/**`、`FACTS` 的提取源是 `src/**` 与三份配置），2026-10-19 起
  与另两条一起进聚合执行者，收窄登记随之删掉；2026-10-22 恢复成独立 stage 后重新登记在
  `INCREMENTAL_GATES`（面 = `docs/**`）。

> **聚合执行者：`重档静态判据`（2026-10-19）**
>
> 上面点到的这批静态判据（`生成态文档与源同步` / `API 文档生成与自检` /
> `文档引用与权威源一致` / `覆盖率上报` / `core 骨架单一事实源` / `零消费导出` /
> `core 出口纪律与基类纯度` / `格式化提交分离`）现在**只占一个 stage**，条目串行跑在
> `scripts/ci/ci-heavy-gates.mjs` 里。立的理由是现场：`cnb-hpl-1k5a0s6ss` 上 `ESLint 零警告`
> 撞平台单 stage 的 **20m 硬上限**被强杀（一行输出都没有），后面三十格整片 skipped，
> 而同一台机上另一次同类跑是 305s 过的 —— 差的是「每一格都在各付一次 job 开销与盘上
> 扫描」，不是判据变慢。
>
> 两条边界值得记住：
>
> 1. **它不收窄**。`ifModify` 按**整格**跳过，一格装十条时它只能表达「十条一起跑」或
>    「十条一起不跑」，而那十条的扫描面并不相同 —— 后者是「判据在场、结论静默变成放行」。
>    `ci-incremental-gates.mjs` 的 `COMPOUND_EXECUTORS` 把这条判成机器判据（带了就红）。
> 2. **条目表就是收窄面**。哪一条在跑、跑的是哪个入口，唯一出处是 `HEAVY_GATES`；
>    原来按 stage 名登记的两张表（`INCREMENTAL_GATES` / `AUTOFIX_DUTIES`）现在按**条目名**
>    核对，所以「哪一档会自己改工作区」仍然只有一处出处（§13.5.19）。

- `生产构建` / `浏览器安装` / `E2E 关键流程` —— 产物与端到端链路，且后两者互为前提。
  （`生产构建` 那一格 2026-10-18 起**不在 PR 上**、只剩每日档，见 §13.5.23；这个名字
  留在 `MUST_ALWAYS_RUN` 里防的是「将来有人把它加回 PR 并顺手收窄」，而
  `parseStageIfModify()` 只认 `stages:` 直接子项的两空格缩进 —— 每日那五格是 8 空格，
  不在这一列的作用范围内，它们的在场与入口由 `tests/no-platform-ci-config.test.ts` 判。）

**「收窄名单只有一处出处」怎么被守**：`scripts/ci/ci-incremental-gates.mjs` 的
`INCREMENTAL_GATES`（每条写着它守的是哪份脚本、为什么这条收窄安全），
`tests/ci-incremental-gates.test.ts`（**进固定清单**，每次提交都跑）双向核对：

- 登记表里每条 ⇒ `.cnb.yml` 同名 stage **逐字**带着那组 `ifModify`；
- `.cnb.yml` 里带 `ifModify` 的 ⇒ **必须在登记表里**（绕过登记表直接收窄也红）；
- 外加一条**点名式**的「必跑集合」：`文件结构硬规则` / `类型检查` / `生产构建` 这些
  一个都不许出现在 `ifModify` 里（两个方向都堵）。

**为什么后一半非有不可**：只有「登记表 ⇒ 配置」时，有人可以在 YAML 里直接给一条
全库级判据挂上窄 glob，判据强度当场被削而**没有任何信号** —— 这类失效形态不会让任何
别的判据变红，只会让下一次真回归**静默漏过**。而触发面恰好是 `.cnb.yml`：
只改配置在静态 import 图里追不到任何用例，所以「只在受影响时才跑」等于让它随下一次
配置改动过去（这就是它进固定清单的理由）。

**边界（别读成「收窄等于少跑」）**：

- **判据本身一字未改**：收窄的只是「这一步要不要执行」，`--staged` / 全量档的判定口径、
  脚本、阈值全部原样。`.cnb.yml` 里那些 stage 跑的还是同一份脚本的**全量档**；
- **本地那一档照旧**：`skipUnlessStagedTouches()` 与这套 `ifModify` 是**两个执行者、
  同一份扫描面定义**，谁替换不了谁（本地判暂存区、平台判本次事件）；
- **新增一处 `ifModify` 的完整动作**是两件同批：`scripts/ci/ci-incremental-gates.mjs`
  登记（含「为什么安全」）＋ `.cnb.yml` 写上那组 glob。自查 `pnpm run check:ci-incremental`。

**这一档买到的**：只改文档 / 只改 `changelog.d/` / 只改 `src-tauri` 的一次 PR，
不再把「只扫 `src/**`」的那一批判据重跑一遍 —— 而代价是 **0 条判据被放宽**。
买不到的：全仓级不变量与前提步骤一步都没省（那是刻意留的），它们的耗时与这一步无关。

#### 13.5.19 平台侧的「自动修档」：红了就地补上再判一次（ISSUE #1981）

**立案现场**是用户的一句话：「`pnpm doc:render` 尽量不要本地跑，浪费时间。CI 能不能先
检测是否有文档修改，有的话就先跑 `pnpm doc:render` 后一并提交，提交后再重新 CI」。

这句话里其实有**三件事**，而它们各自该落在不同的地方 —— 混成一件事去实现，得到的
往往是「CI 会自己改分支」这种没人敢开的东西：

| 那一件事                    | 落到哪儿                                                                                                                             | 状态                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| 「先检测有没有文档修改」    | 2026-10-19 起**不再靠 `ifModify`**：那一档随全局那批判据收进了聚合执行者 `重档静态判据`，每次 PR 都跑（格内不收窄，理由见 §13.5.18） | 本节的同批改动里也给了这一档 |
| 「红了就自己跑一遍再判」    | **自动修档**（`--check --autofix`，本节的主角）                                                                                      | 本节                         |
| 「跑完一并提交、再重新 CI」 | **不做**（理由见下「为什么不自己 commit / push」）                                                                                   | 刻意留白                     |

**形态**：`--check --autofix` = 先判一次；绿 → 立刻返回（**一次都不多写**）；红 → 就地
重渲染、**再判一次**，结论**永远来自第二次判定**。只跑写入模式就退 0 是把一次未经复核的
写入报成「通过」（写入模式本身不判任何东西）—— 那正好是本节要避免的形态。

**为什么这一档能收（两条前提，缺一不许进 `AUTOFIX_DUTIES`）**：

1. **产物是纯确定的重新生成** —— 跑一次就得到唯一答案，没有人工判断；
2. **红了没有第二种成因** —— 不是「也可能你的源码本身就错了」。绝大多数判据不满足这条：
   对它们自动「修」，等于把一次真回归悄悄改写成一次通过。

满足这两条的目前是**一档**（`AUTOFIX_DUTIES` 的一行）：

- `生成态文档与源同步`（`render-doc-placeholders.cjs`）：渲染是「当前源 + 当前占位符
  事实 → 产物」的**唯一一处计算**（`--check` 与写入模式共用 `renderDocContent()`），
  而落后 / 缺失 / 多余三个方向都只说明「产物与源不一致」，源一侧不会因为门禁而写错。

⚠️ **2026-10-23：`API 文档生成与自检` 从本节删掉了**（ISSUE #2231）。它的产物
`docs/api/**` **不再进 git** ⇒ 没有「自动修完再提交」的对象 ⇒ 而「自动修 + 再判」这个
形状恰恰是**漂移隐形**的成因（#2231 的现场：master 上那份与源差 9 处，而平台那一格
**报绿** —— 它先把自己改了一遍，第二次判定自然一致）。⇒ 那一格改判「生成一份 + 这份
可不可用」，`--autofix` 一并摘掉，本表的第二行随之删除（`docs/generated/**` 那一族
仍然提交进 git，所以它仍然是生成物这一族里唯一够格自动修的一档）。

**那一档的共同形状**（才是判据，而不是「越贵越该自动修」）：它判的是**产物与源同不同步**，
源一侧写错由别处去红，所以「重生成一遍」不会把任何真回归改写成一次通过。

其余判据一律**没有** `--autofix`。**所以「修不好」那一支必须写清**：`render-doc-placeholders.cjs`
的第二轮判定仍然不一致时退非零，并说明它不是「忘了重新生成」（自动修只写「源 → 产物」
这一条路，孤儿产物要手工删、两份源映射到同一个产物名它修不明白）。

**为什么不自己 `commit` / `push`**（这条边界要写进配置旁边，因为「顺手加上去」的诱惑很大）：
这条流水线在 `pull_request` 与 `push` 两个事件上都跑，而「CI 回写分支」的能力绑在目标分支
的策略上 —— `master` 走分支保护，PR 的源分支可能来自 fork。§13.5.4 已经为「新鲜度账要不要
回写」写过同一条判断：那是**一条单独的决策**，不该由某一档顺手带上。所以本档交付的形态是
「**修好的工作区 + 一句照抄就能用的命令**」，提交与重跑仍由人 / 代理那一侧做。

> **2026-10-25 的一个例外（ISSUE #2342，业主拍板；**这条已在 2026-10-29 被 #2610 撤销**，
> 留文是为了「谁在跑它」这条判据有历史可查）**：`oxfmt 格式` 一档获准
> 「红 ⇒ bot 推 format-only 提交回 PR 源分支」（当时的入口脚本已删除，
> 执行者已换、判据本体一字未改）。它是上述留白的**受控解除**而非推翻：回写对象
> 限 PR 源分支（master 恒拒）、bot 身份固定可辨（`comfy-format-bot`）、提交不带
> `[ci skip]`（新提交必须重跑完整流水线）、复判必须全绿才推、HEAD 已是 bot 修复
> 提交而仍红就停（防连环）、只 add 本轮写过的文件。push 被拒（PR 事件令牌常见
> `repo-code:r`）时**可读地红**并点名业主动作 —— 失败不许静默。其余判据的回写
> 留白照旧。

> **2026-10-25 的第二次订正（ISSUE #2362 / #2365）：PR 事件**只判不推**，回写走
> `api_trigger`。** 上面那个例外的后半句（「push 被拒就红并点名业主动作」）在平台侧
> 没有出口：`CNB_TOKEN` 的权限按**事件可信度**分档，`pull_request` 整族
> （`.update` / `.target` / `.approved` / `.changes_requested` / `.comment` /
> `.comment@npc`）在「不可信事件」名单里 ⇒ 恒只有 `repo-code:r`，**没有任何 YAML 开关
> 能翻**；OIDC 也不给 PR / Issue 事件签发 `id_token`。信任单位是「事件 + ref」而不是
> 「谁在推」，所以同仓、管理员身份一样只读。红路径实测（#2362 的 `cnb-1mr` 那跑）走到
> 最后一格才撞上：判红 → 就地修 → 复判全绿 → 源分支反查正确 → plumbing 建好 `488837a1`
> → **push 被拒**。护栏一条没错，缺的是「谁有权推」。
>
> 出路**不是**要权限、也不是配一套长期 bot 凭据（多一个轮换面 + 泄漏面），而是**换执行口**：
> `api_trigger` 是可信事件、令牌 `rw`（同一轮用一条临时流水线实测
> `git push --dry-run` 得 `PUSH_RC=0`）。落地形状三件：
>
> 1. `pull_request` 那一格只做「判 / 修 / 复判」，再把 `cnb build start-build --event
>    api_trigger_formatfix` 发出去 —— 那一格的绿只说明**委托发出去了**，不说明回写成了；
> 2. `api_trigger_formatfix`（`.cnb.yml`）带 `--delegate` 跑同一个入口：它是回写口，自己推；
> 3. 幂等闸是**传进来的 `--sha`** 与 `git ls-remote` 的实时头相等，不是 `CNB_COMMIT`
>    （后者是触发那一刻的快照，会一直对得上 ⇒ 白推一次非 fast-forward）。参数一律走
>    `--ref` / `--sha` / `env`：`CNB_BRANCH` 在 `api_trigger` 上是「流水线所在分支」
>    （实测 `master`），拿它当回写目标正是 #2358 首跑认错分支的同一个根因。
>
> 代价是多一格流水线（装依赖 + 一次 prettier），只在该格真红时才发生。这一档的四道护栏
> （master 恒拒、bot 身份可辨、复判全绿才推、防连环）一条未动 —— 变的只是「谁按下去」。

> **2026-10-29 的第三次订正（ISSUE #2610，业主拍板：本地判 + 本地修，CI 只判）：上面那条
> 「换执行口」的出路在实测中不成立，整条 autofix / 委托已撤。** 委托那一跳本身也要权限：
> PR 事件的 `CNB_TOKEN` 只有 `repo-code:r`，而 `cnb build start-build` 属于**触发**流水线，
> 需要 `repo-cnb-trigger:rw`。2026-10-28 实测（build `cnb-tb0-1k61hpvhf` 的 `oxfmt 格式` 那格）
> 平台回的是 `403 / errcode 10023 · "Missing required scopes: repo-cnb-trigger:rw"`，
> 脚本按 fail-closed 退 1 并把原文打全 —— **它没有撒谎，但也没有任何东西被修好**。
> #2362 那一段说「`api_trigger` 是可信事件、令牌 `rw`」——那句对**被委托的那一条**成立，
> 而发起委托的那一跳仍然挂在 PR 事件上，所以它从来没有真绕过那个限制（这是当年漏判的半句）。
>
> 落点因此整体挪回本地：
>
> | 位置                             | 跑什么                           | 带什么旗标         | 红了怎么办                                                                     |
> | -------------------------------- | -------------------------------- | ------------------ | ------------------------------------------------------------------------------ |
> | `.githooks/pre-commit` 的 **D0** | `scripts/gates/check-format.cjs` | `--staged`         | 当场 `pnpm exec oxfmt <它点名的文件>`（只点本次改的，全库 `--write` 违 §13.7） |
> | `.cnb.yml` 的 `oxfmt 格式`       | 同一份脚本                       | 不带旗标（全量档） | **只判不修** —— 兜住 `--no-verify` 与平台侧 squash 合并那两条本地钩子不跑的路  |
> | `pnpm check:all` 的 `format` 项  | 同一份脚本                       | 不带旗标           | 人的完整自查                                                                   |
>
> 三条口径要一起记住：**① 判据本体没有第二个实现**（三处都指同一份脚本，
> `tests/doc-check-hook-wiring.test.ts` 钉这一点）；**② 平台那一格不许带 `--staged`**
> （那边的工作区就是要判的那份源码，带了读到的是空暂存区 ⇒ 恒跳过、挂了等于没挂）；
> **③ 谁要把 `--autofix` 请回来，先要有能推出去的凭据**（那是 ISSUE #2551「给 CI 配单独令牌」
> 那件事，且顺序不能反 —— 「就地修好但推不回去」正是让陈旧在 CI 上隐形的那一格，
> 与 ISSUE #2231 记的 `docs/api` 那次同型）。
>
> 副作用记一条好的：`AUTOFIX_DUTIES` 从此只剩「源 → 产物」那一档，**平台再没有任何一格
> 有资格改写 `src/` 与 `.storybook/`** —— `tests/ci-workspace-provenance.test.ts` 已把这条
> 翻成正面断言（谁再往里加源文件写者，那一条会红）。

**「哪几档会自己改工作区」也只有一处出处**（与 §13.5.18 同一条口径）：
`scripts/ci/ci-autofix-duties.mjs` 的 `AUTOFIX_DUTIES`，`tests/ci-autofix-duties.test.ts`
（**进固定清单**，每次提交都跑）双向核对 —— 登记表里每条 ⇒ 配置里同名 stage 的 `script`
真的点名它的入口、且 `--check` 与 `--autofix` 逐字都在；配置里带 `--autofix` 的 ⇒ 必须在
登记表里。少了任一半，「某天某个 stage 忽然改写了工作区」就没有任何信号（`--autofix` 只是
一个词，删掉它不会让别的判据变红）。触发面恰好是 `.cnb.yml`，只改配置在静态 import 图里
追不到任何用例，所以它与 §13.5.18 那条一样进固定清单。

**修不好时必须红，而且要说清是哪一种**：自动修只写「源 → 产物」这一条路 —— 孤儿产物它
不删、缺失的源它不替、手改过的产物它修不明白。所以重渲染之后仍不一致时，这一档把
`落后 / 缺失 / 多余` 点名打出来并退非零，而不是「跑过写入模式就当我赢了」（否则「多余」
这一类会永远留在产物目录里，而每一步都报绿）。

> **成本**：绿的时候与 `--check` 同价（一次比对）；红的时候多一次 30 份文档的渲染（秒级）。
> 所以它带 10m 的 `timeout` 预算 —— 与 `API 文档生成与自检` 的 20m 同款理由：真跑得完
> 的形态差一两个数量级，卡死的形态十分钟就报出来。

#### 13.5.20 收窄的第二、第三种形态：步内判据与「不手抄触发面」（ISSUE #1981 收尾）

§13.5.18 给的是**第一种**形态（stage 级 `ifModify`：扫描面封闭的判据按改动触发）。
把那一批做完之后，两次实测读数（`cnb-s8n-1k53n81u0` 11m5s / `cnb-ln5-1k540cfn1`
12m14s）把**剩下的钱在哪**说得很清楚：

| 那一格                 | 读数      | 占比  | 它凭什么还是「任何改动都跑」                                                                                                                           |
| ---------------------- | --------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `API 文档生成与自检`   | 201.8s    | 27.5% | 当时登记表把它归进「文档面三条，域不是改了 src」                                                                                                       |
| `生产构建`             | 131.0s    | 17.9% | 整仓能不能起来，一个 import 就能让它挂 —— 不收（**但 2026-10-18 起它整格离开 PR**，见 §13.5.23：收窄这条路当时判它「不该收」是对的，出路在另一条轴上） |
| `E2E 关键流程`         | 78.4s     | 10.7% | 端到端链路，且依赖 `浏览器安装` —— 不收                                                                                                                |
| `Install dependencies` | 59.4s     | 8.3%  | 它是**前提**步骤，跳过等于让「没验过」看起来像「验过了」                                                                                               |
| `Prepare`              | 31.5s     | 4.7%  | 克隆（自托管上没有 OverlayFS，见 §13.5.3.4.2）                                                                                                         |
| 其余 30 余档           | 合计 ≈95s | ≈13%  | 逐条都是秒级的判据                                                                                                                                     |

于是这一节处理**前两名里可以处理的那两个**。它们的形态与 §13.5.18 都不一样 ——
那两个之所以留下，都是因为**「跳」这件事本身在那里是错的工具**。

##### 一、`API 文档生成与自检`：触发面的唯一出处是判据自己

§13.5.18 把它留在「任何改动都跑」那一档，理由是「它的域不是『改了 docs』，而是
typedoc 的入口 glob」。那句话对，结论错 —— **入口 glob 是能点清的**，而且它已经写在
判据自己的文件头里（`check-docs-api.cjs` 第 4 条：「触发面 = typedoc 的输入面」），
落实为常量 `INPUT_RES`。

所以这一档的 `ifModify` **不由人抄**，由那份常量机械反推：
`scripts/ci/ci-incremental-gates.mjs` 的 `globFromInputRe()` 把每条「锚定到仓库根」的
输入面正则还原成 glob（`/^src\/lib\/.*\.ts$/` → `src/lib/**`，
`/^typedoc\.json$/` → `typedoc.json`），认不出的形状**直接抛**（猜窄了 = 静默漏跑，
猜宽了 = 静默白跑，两种都没有信号）。于是：

- 「产物由哪些输入决定」只有一处出处 —— 改判据的触发面，配置跟着变；
- 反过来那条漂也被判据钉住了：`tests/ci-incremental-gates.test.ts` 用**注入样本**复算
  「判据认的每一类输入面，配置的 globs 里都有对应项」（不靠读实现，靠样本过判据）。

顺带补上原输入面漏掉的两格：`scripts/gates/check-docs-api.cjs` 与
`scripts/docs/typedoc-run.mjs` 也是它的输入（改判据当然能改变「这一步红不红」）——
此前改它们**不触发它们自己**，「改了判据 → 推上去 → 它没跑」是这类改动的默认形状。

**省的价钱**：一行 `src/lib|server|trpc` 都没碰的 PR，不再为它付 200 秒与 2618 个文件的
比对。判据**一个字没改**，跑的仍是同一份脚本的全量档。

##### 一之补、那份面曾被说成「产物只由这些输入决定」（ISSUE #2223 订正）

上面那段把收窄面称作「**不是启发式收窄**，是『产物只由这些输入决定』的直接映射」——
**后半句是错的**，而且错的恰好是最坏的那一侧：

- typedoc **沿 import 走**。入口点（三条 `entryPoints` glob）之外的文件，只要被入口点
  静态引用，**它定义的类型就会出现在 `docs/api/**` 里**；
- 现场：`BackupResult` 定义在 `scripts/db/db-backup-core.mjs`，`src/lib/db-backup/backup.ts`
  导入它，而它出现在 `docs/api/functions/lib_db-backup_backup.createBackup.html` 里
  ⇒ 改那份 `.mjs` **会改产物**，可它**不在**那三条 glob 之下 ⇒ 那一格被 `ifModify`
  跳过 ⇒ **漏判**，而漏判是静默的（被跳过的形态与「判过且通过」在读数上无差别）；
- 当时的兜底判据也拦不住：它只比「窄面的**第一段前缀**是不是落在某条 glob 里」，
  于是 `scripts/db/db-backup-core.mjs` 的前缀 `scripts` 被 `scripts/gates/check-docs-api.cjs`
  那条满足 ⇒ **任何 `scripts/` 下的新文件都算「已覆盖」**。

**处置**：面 = 三根 ∪ **闭包叶子集**，而叶子集**不是手抄的** ——
`scripts/docs/docs-api-input-closure.mjs` 从 `typedoc.json` 的 `entryPoints` 出发沿静态
import 走，算出「根外的那批文件」（实测 11 个，其中 10 个原先不在面内）；声明侧是
`scripts/gates/check-docs-api.cjs` 的 `CLOSURE_LEAVES`，两侧由
`tests/docs-api-input-closure.test.ts` **双向对账**（闭包多出任何一个文件而面里没有
它 ⇒ 当场红）。同时把那条前缀比较换成**真「罩住」**：窄面命中的每一个文件都要被某条
glob 真的罩住（枚举办法是从每条正则里取出它锚定的字面前缀，把那个前缀下的文件逐个过）。

**为什么现在才红**：这不是新出现的漏判，它是「收窄面 = 三根」这个决定**一直**的后果；
只是这一格自 2026-10-20 起连执行者都没有（§13.5.28），于是连「面判窄了」这件事都
没人看得见 —— 两件事叠在一起才成了静默。**教训落在「收窄」这一侧**：一份收窄面必须
有一份**能算出来的事实**与它对账，否则它只是一串手抄的 glob，而手抄的那份永远比真相
窄（真相是闭包，手抄的是入口点）。

##### 一之补之二、产物面被摘掉了：判据的对象换了（2026-10-23，ISSUE #2231）

上面两段处理的都是**面**（哪些改动会改产物）。2026-10-23 处理的是**产物本身**：

- 产物 `docs/api/**` **从 git 里搬走了**（`.gitignore` 的 `docs/api/` + `git rm --cached`）
  ⇒ 它**不在收窄面里**了（既不在变更文件清单里、也不会被谁改坏）；
- 那一档**改了判据对象**：从「与源同不同步」改成「生成一份 + 这份可不可用」
  ⇒ `--autofix` 一并摘掉，自动修登记表里那一行随之删除；
- **名字**从「API 文档生成物与源同步」改成「API 文档生成与自检」—— 原名里的
  「与源同步」从这一版起**没有对象**了。

为什么是搬走而不是「补一道不受自动修影响的判据」：#2231 的现场是「master 上那份
产物与源差 9 处，而平台那一格**报绿**」—— 那一格的形状是「自动修 + 再判」，「修好了」
与「本来就对」在读数上完全同形 ⇒ 漂移在 CI 上隐形。**没有提交进 git 的产物，就没有
「过期」这回事** —— 这比再补一道判据更省，也更不容易再漂。

##### 二、`Install dependencies`：它有一半是前提，所以收窄只能落在步内

`ifModify` 只有「整步跳过」与「整步都跑」两档，而这一步是两半拼起来的：

- `check-pnpm-available.mjs` 是**前提** —— 它回答「这个宿主起不起得来 pnpm」，
  后面几十步都建立在这个答案上。**跳过它等于让「没验过」看起来像「验过了」**，
  所以 `ifModify` 在这里是错的工具；
- `pnpm install --frozen-lockfile` 是**可以空转的** —— 锁文件与依赖面一个都没碰时，
  `node_modules` 里装的还是锁文件说的那一套，这一跳就是一次空操作。

所以收窄放在**步内**：整步照常执行，只有「装」那一跳按语义判。判定收在
`scripts/ci/ci-install-deps.mjs`（**不在 `.cnb.yml` 里就地写 PowerShell** —— 配置里的逻辑
一条判据都测不到它，这条链上已经为此付过两次学费，见 §13.5.3.5）。三条口径：

1. **依赖面** = `pnpm-lock.yaml` / `package.json` / `pnpm-workspace.yaml` / `next.config.js`
   任一项出现在本次变更清单里 ⇒ 真装。清单与 `pnpm install` 真读的那几份对齐
   （`allowBuilds` 与 `next.config.js` 的钉死项都会改变「装完之后 node_modules 长什么样」）。
   **判宽了只是少省几秒，判窄了是拿一个陈旧的 `node_modules` 去跑门禁** ——
   所以拿不准就加进来。
2. **拿不到变更清单 ⇒ 装**（新建分支的 `push`、非 git 环境）：「不知道」不是「没变」。
3. **`node_modules` 不在 ⇒ 装**：跳过的前提是它真在（走 `node_modules/.modules.yaml`，
   与启动器「装没装好」同一份口径）。

> `changedFiles()` 里还有一格值得记下来：PR 事件上 `origin/<target>...HEAD` 在
> 「源分支就基于目标分支」时**退 0 且回空**。照「退 0 就采信」会把它读成「什么都没变」——
> 于是**依赖面被碰过的那次 PR 跳过安装**，用一个陈旧的 `node_modules` 去跑门禁。
> 所以判据是「拿到了非空清单」，不是「命令退 0」，空清单与「拿不到」同一档。

判据是 `tests/ci-install-deps.test.ts`（进固定清单）：三个方向各一条 —— 该装的必须装、
不该装的必须跳过、「退 0 但清单为空」不许被读成「没变」。

##### 三、还剩什么，以及为什么这一轮不做

- **`生产构建` / `E2E 关键流程`**：域是「整仓能不能起来」，收窄成任何子目录都是漏判 ——
  这一档**不该收**（§13.5.18 已经写过，这里不改口）。**而 `生产构建` 后来不是被收窄、
  是被整格换走了**：2026-10-18 起它只在每日档，PR 上那一格撤掉（§13.5.23）——
  这句话与上面那句不冲突，「不该拿 `ifModify` 收」的判断至今成立，出路在另一条轴上；
- **`Prepare`（31.5s）是克隆**：自托管上没有 OverlayFS（§13.5.3.4.2），「自己搓一份共享
  对象库」那条路已经判死（要维护一台 docker 宿主或一份共享仓库，而省下的时间只落在一次
  构建的开头）；**而「这 31.5s 到底花在哪一种复用形态上」那一格现在有读数档了** ——
  `工作区复用读数`（`scripts/ci-workspace-probe.mjs`，恒退 0）把检出目录与 `.git` 的出生时间、
  跨构建对照、以及 `node_modules` / `.next` 冷不冷一起打出来；它顺带回答的正是「这一轮
  还剩哪些钱根本没进这张表」。三种形态与它们各自的出路、以及启用平台侧 `git.enable` 的
  那条同批前提，见 §13.5.3.4.2 末段；
- **`浏览器安装`** 现在 4.9s（落点已有那一件就走「已装，跳过下载」），不是瓶颈；
- **剩下 30 余档合计约 95 秒**：逐条都是秒级判据，「按需跳过」的收益已经按 §13.5.18 的
  门槛收过一轮，再收的边际收益小于「多一处会漂的清单」的代价。

**这一轮买到的**：这两档在「只改文档 / 只改 `changelog.d/` / 只改 `src-tauri` / 只改组件」
这几类 PR 上不再付费，而**代价仍是 0 条判据被放宽**。买不到的：`生产构建` 与 `E2E` 的
时间一分没省 —— 它们判的正是「整仓」，那笔钱省不得。

#### 13.5.21 「runner 配置能不能控负载」—— 不能，所以改成让每一档按现场核数收敛（ISSUE #1993）

**问题原话**：用户想把上一条建议（按车道切职责 + 分 `lock.key` + 重算并发预算）
**先做一半**，并问「runner 配置可以控制负载吗」。

**先答问题，因为答案决定了另一半该怎么做。**

| 想控的东西                     | 平台给的旋钮                            | 本仓的结论                                                     |
| ------------------------------ | --------------------------------------- | -------------------------------------------------------------- |
| 一个 runner 分到几核           | `runner.cpus`                           | **无效**（自托管上官方明写「配置无效」，见 §13.5.3.4）         |
| 构建环境 / 镜像                | `docker.image` / `services` / `volumes` | **无效**（同上：不开启 Docker 能力）                           |
| 任务级 `image:`（脚本 / 插件） | `stages[].image`                        | **红**：`Runner does not enable Docker`（70ms，§13.5.3.4.1.3） |
| 同一 key 上的并发流水线        | `lock.key` + `cancel-in-progress`       | **有效**，但只掐「同一个 key」                                 |
| 同一台上接几个 runner          | 不在仓库的声明面里                      | 平台不限制，仓库也管不到                                       |
| **一次构建内部开几个 worker**  | 没有平台旋钮                            | **只能在脚本里按事实收敛**（本条）                             |

前三行是「平台侧」的事实，第四行是「仓库侧唯一还兑现得了的动作」。所以
**「用 runner 配置控负载」这条路不存在**：`runner.cpus` 写上去只会让人以为核数被控住了
（`.cnb.yml` 因此刻意不声明它，头注第 2 条）。

**落地的这一半**：把「几个并发」从**常数**变成**按现场核数算出来的值**。

- 唯一出处 `scripts/ci/ci-load.mjs`：`resolveCores()`（`CNB_CPUS` → `os.availableParallelism()`
  → 兜底）、`workersForCores()`（`ceil(cores / perWorker)`，`perWorker` 按平台档取：
  共享宿主机 8 / GA 独享 2 / 本地开发机 2，见下方「平台分档」）、
  `resolveCiWorkers()`（叠一层人的出口 `COMFY_CI_MAX_WORKERS`）。
- **消费点现在有三处，全都从这一处取**（ISSUE #2324 之前是三份副本）：
  ① `ci-affected-tests.mjs`（PR `受影响用例`）；② `full-suite-run.mjs`（每日 `单元测试`）；
  ③ `vitest.config.ts` 的根 `maxWorkers` —— 它管的是**所有没带 `--maxWorkers` 的 vitest**，
  也就是本地那一跳（`pnpm test`、`run-tests.mjs`、`quality-gate.mjs` 的
  `["exec","vitest","run","--coverage"]`，即 `pnpm check:all`）。
  同一批里 `run-affected-tests.mjs` 那条 `DEFAULT_MAX_WORKERS = 4` **连常数带
  `.gate-thresholds.json` 里那一条一起撤掉**，兜底改为调用点注入
  （`resolveMaxWorkers(raw, resolveCiWorkers().workers)`，**漏传兜底直接 `throw`**；
  `runChunk` 的默认档同样从 `ci-load` 推导，本地那份常数一并消失）。
  ⇒ 本地默认档自 #4613 起按 `cores/2` 铺开（16 核 ⇒ 8，`vitest.config.ts` 会在输出里
  打一行读数）；机器被别的东西占着时压并发：`COMFY_CI_MAX_WORKERS=<n> pnpm test`
  （一处旋钮管全部，只调并发）。

**这一档为什么从「至少 4 核」抬到「至少 8 核」（ISSUE #2317，代价叙述由 #2320 订正）**：
抬档买的不是「跑得快」，是**单条流水线别把整台机占满** —— 这一档唯一承诺的是**峰值占用减半**，
不承诺墙钟的方向。当场依据（改档前）：`受影响用例` 一格占这条流水线 37 格合计格时的**七成**
（1187s / 1660s），而同一格里首跑以负载形态假红（`Test Files 3 failed` ⇒ 隔离复跑 `95 passed`，
两条用例各自 106s / 61s）。16 逻辑核上因此从 **4 个 worker 降到 2 个**。

改档之后同一格的两跑对照：

| 跑                  | worker 档 | 选中测试文件 | 该格内部                                                                   | 该格耗时 |
| ------------------- | --------- | ------------ | -------------------------------------------------------------------------- | -------- |
| `cnb-ung-1k5mq9k2g` | 4         | 95           | 首跑 `424.56s`（`Test Files 3 failed`）→ 隔离复跑 `738.66s`（`95 passed`） | 1187s    |
| `cnb-lvg-1k5nbdtjf` | 2         | 103          | 单遍 `240.72s`（`103 passed`），**没触发第二遍**                           | 252s     |

⚠️ **这组数不能读成「降并发省了 935 秒」**：两跑的现场负载不是同一个条件 —— 前一跑那台机上
并行着别人的 PR 与每日档，那 `3 failed` 正是超订下的争用形态；降档消掉的是**第二遍复跑**那一半
成本，而在空闲机器上「worker 少 ⇒ 单遍更慢」那一侧仍然成立。⇒ 能写进教义的只有形状：
**峰值占用降了、这一跑没有负载假红**。**墙钟数字不进判据、也不作承诺**（同一套、同一台机
在冷 / 暖两态之间差 3~10 倍，见 §11.13 与 `docs/audits/2026-10-21-timing-baseline-refs-volume.md`）。

> **订正记录**：本节在 #2317 落地时把代价写成「该格时长大约翻倍」—— 那是**改前的预估**，
> 被上面那跑实测推翻（预估把「单遍更慢」当成了唯一代价，没算到它会消掉复跑那一遍）。
> 留着这句话有两个害处：下一个人拿它对不上账会怀疑自己的读数；而它把「峰值占用换余量」
> 这个判断写成了一句墙钟承诺。三条边界照旧钉住：

- **判据一个字不动**：用例、`testTimeout` 预算、覆盖率阈值都不放宽（拿放宽预算冒充修好负载
  是 §13.6.4 明令禁止的那条）；降负载的防线仍在 `run-affected-tests.mjs` 的
  `--no-file-parallelism` 隔离复跑，降并发只是让它更少触发。
- **常数不许钉成恒等式**：`tests/ci-load.test.ts` 里那条以前写
  `toBe(16 / CORES_PER_WORKER)` —— 改成任何常数它都绿。现在逐字钉 `CORES_PER_WORKER=8`
  与 `workersForCores(16)===2`，改档位必须同时改判断。
- **读得到才算数**：并发那行原本只打在日志**开头**，而平台对超长 stage 日志截掉的正是
  开头那一段（实测某跑第 2 行是 `The log length exceeds the limit(102400)`）——
  所以 `ci-affected-tests.mjs` 现在在**收尾再复述一次** `--maxWorkers / 核数 / 来源 / 子进程退出码`。

- 消费者是 `scripts/affected-tests/full-suite-run.mjs` 的 `planRun()`：`--maxWorkers` 由它拼进
  `pnpm run test:coverage`。**并发不进 `extra`** —— 进了 `isWholeTrackRun()` 会把每一次跑
  判成「跑的不是整档」、于是记账通道整个失效（那比不加并发严重得多）。
- 人还能再压一档：`COMFY_CI_MAX_WORKERS=1`（只调并发、不动任何判据，与
  `.githooks` 的 `COMFY_PRECOMMIT_MAX_WORKERS` 同一句口径）。

**为什么这一半值得先做**：`单元测试` 与 `生产构建` 的耗时是**变量**（§11.13 那张表：
同一套、同一台机，负载不同墙钟差 3~10 倍），而配置里那个常数与「这台机现在几个核」
没有任何联系。节点换规格、或同一台机上多了第二条流水线（平台不限制并发数）时，
写死的 4 与配置里的 8 都会照旧铺开 —— 现场形态是**既不推进也不报错**
（`cnb-jt3-1k5071kou` 的 `ESLint 零警告` 挂 8640s、`cnb-did-1k50659np` 的 `单元测试`
挂 2h24m，都只留下 `timeout of … exceeded`）。

**平台分档（2026-11-06 补 GA，2026-11-20 补本地，ISSUE #4613）。** 上面那个 8 的前提是
**共享宿主机** —— 同机并着别人的 PR 与每日档、仓库又控不住「一台机接几个 runner」，
只能靠并发数给邻居留余量。GA 托管 runner 是**每个 job 独享一台 4 核 VM**，没有邻居要保护：
照抄 8 只会得到 `ceil(4/8)=1`（三核空转），而这一档买的东西（峰值占用减半）在独享机上
一分也换不到 ⇒ GA 侧 `ceil(cores / 2)`，4 核 ⇒ 2。本地开发机同属「没有邻居」的一侧，
却一直在付共享档的钱（16 核 ⇒ 2，全量墙钟明显偏长）⇒ 非 CI 环境同样按 `cores/2` 铺开。
所以 `platformCpusPerWorker()` 按「平台给了什么条件」分档：
GA（`GITHUB_ACTIONS==="true"`）⇒ `GA_CORES_PER_WORKER=2`（留一半余量，4 核 ⇒ 2）；
本地开发机（`CNB_CPUS` / `GITHUB_ACTIONS` / `CI` 三者都缺席，`isCiEnvironment()` 判）⇒
`LOCAL_CORES_PER_WORKER=2`（独占整机用一半，16 核 ⇒ 8）；CNB 共享宿主机 ⇒
`CORES_PER_WORKER=8`，CNB 的 16⇒2 / 8⇒1 / 12⇒2 **一个不改**（`tests/ci-load.test.ts`
三档断言同时钉住）。**4 worker 不写进默认**：GA 托管 runner 的「4 vCPU / 16GB」只是口径，
本仓没有内存读数；取数计划与待定项在 `docs/guides/ga-migration-checklist.md` G-1，
没有读数就不升档。

**刻意没做的（以及为什么）**：

- **不给 `生产构建` 造旋钮**：`next build` 的 worker 数由构建器自己定，没有「按核数
  收敛」的键；`NODE_OPTIONS=--max-old-space-size` 改的是内存上限、不是并发。拿它冒充
  降载就是换一个东西 —— `.cnb.yml` 那一步的注释里写明了这条边界。
- **不按标签切职责**：那是「接第二个 runner」的前置，而本仓此刻**只有一台机**
  （同一台机上两条全量流水线并行 = 直接复现 §13.5.3.9 那张表），先做等于先制造问题。
- **不动 `lock.key`**：它已经是「按 PR 分锁」（§13.5.3.10），**PR 之间**的粒度正确；
  再按**车道**分锁的前提是「先有车道」。
  ⚠️ 「粒度正确」这半句后来只对 PR 成立：非 PR 那一半因为 `CNB_PULL_REQUEST_IID` 无值
  退化成一把共用锁，2026-10-22 按**触发类**分锁修掉（ISSUE #2114 / §13.5.3.10 末段）。
  那条决定拒的是「用锁给一台机造并行容量」，与本条无关 —— 压力的答案在 `ci-load.mjs`，
  不在锁里。

**同批收掉的两处空转**（都属 §13.5.18 的收窄，判据一字未改）：

- `格式化提交分离`：判据本体是整批跑一遍格式化器（现役 oxfmt）再回读比对，而「这次一个源文件都没改」的提交
  （只改图 / 只改 yaml）连文件都列不出来。登记进 `INCREMENTAL_GATES`，本地钩子那一步
  同批接 `--staged`（面 = `discernRoots()` 现算的顶层目录 + 根级文件名，见下一条）。
- `端口推导跨语言一致性`：它判「同一份向量 ⇄ 四侧实现」，域是五个点（四侧实现 + 向量），
  一个都没碰时不可能变 —— 登记进 `INCREMENTAL_GATES`。

> ⚠️ **一个刚踩到的坑，值得留在这里**：`discernRoots()` 返回的名字**不带尾斜杠**，
> 而 `isUnderAny()` 判的是 `rel.startsWith(dir + "/")`。写成 `src/` 会变成 `"src//"`、
> 永不命中 —— 于是「面上明明有源文件」也被跳过，读数还写着「0 个落在 N 条根内」，
> 看着像真的没有。所以 `check-reformat-only.cjs` 的 `stagedRoots()` 只做
> 「现算 → 原样转根」这一步，尾斜杠一律不加；`tests/check-reformat-only.test.ts`
> 那组用例**真起脚本**判「面上有源文件时不许跳过」（不是数清单里有几个元素）。

**判据**：`tests/ci-load.test.ts`（核数读取顺序 / 换算方向 / 人给的出口）、
`tests/daily-tracks.test.ts`（`planRun()` 钉形状不钉数字 + 并发不进 `extra`）、
`tests/ci-incremental-gates.test.ts`（双向同源 + 「必跑集合」里 `格式化提交分离` 已挪出）、
`tests/check-reformat-only.test.ts`（`--staged` 的真起脚本的反向判据）。

**买不到的**：`生产构建` 的时间一分没省（它没有旋钮，见上）；两条并行流水线压同一台机
时，「谁先谁后」仍然没有平台侧的旋钮（只能靠 `lock` 的粒度与 PR 的节奏）。

> ⚠️ **这一句已经被后面那一格改写了**：`生产构建` 的时间最终**是在另一条轴上省掉的** ——
> 2026-10-18 它整格离开 PR、只剩每日档（§13.5.23）。这一节当时给的判断（「没有旋钮，
> 所以这一档省不了」）在它自己的轴上仍然成立，别拿它当「挪不走」的结论。而它留下的
> 那一格仍然没有旋钮：每日那一跑与 PR 那一跑是同一条 `next build`。

#### 13.5.22 三格耗时项的收窄：前提档的**空转档**与「触发面由判据自己导出」（ISSUE #2010）

**问题原话**：用户点名三格慢 —— `Install dependencies`、`同步数据库表结构`、
`文件结构硬规则`，问「每次 PR 都跑生产构建有些浪费时间」。

**先分清哪一件是「量」、哪一件是「能不能不跑」**。生产构建那半句在这条线上**没有答案**：
`next build` 判的正是「整仓能不能起来」，一个 import 就能让它挂（§13.5.18 已写过，
§13.5.21 又写了它连并发旋钮都没有），所以它一分钱都省不得。**真正有账可算的是那三格
前提 / 判据档**：

| 那一格                 | 读数（本机 / 节点）   | 原来的形态为什么贵                                                |
| ---------------------- | --------------------- | ----------------------------------------------------------------- |
| `Install dependencies` | 59~61s（节点实测）    | 判据是「本次变更碰没碰依赖面」，而**平台侧每次都是全新 clone**    |
| `同步数据库表结构`     | 十几秒（本机均 1.9s） | 每次都起一趟 `drizzle-kit push`，绝大多数回 `No changes detected` |
| `文件结构硬规则`       | 2~4s                  | 每次 PR 都遍历 `src/` + `scripts/` + `tools/` + 仓库根            |

**① `Install dependencies`：旧判据在全新 clone 上**一次都没生效**

上一版（§13.5.20 之二）判的是「依赖面碰没碰 + `node_modules` 在不在」，而自托管上
**没有 OverlayFS**（§13.5.3.4.2）⇒ 每次构建都是全新 clone ⇒ `node_modules` 一个都没有
⇒ 第一条先命中、装照跑。也就是说那条判据写得很对，但它**永远走不到「跳过」那一支**。

现在的判据换成「装出来的那一套 ⇄ 现在的依赖面」对不对得上，实现是
`scripts/ci/ci-install-deps.mjs` 的 `pnpmInstallFingerprint()`（这份声明的**住处**自
#2022 第二增量起是叶子 `scripts/ci/ci-deps-face.mjs`，前者原样转出这三个名字，调用方不变；
抽出去的原因见 §13.5.3.4.3 末段那条环）：

- 指纹 = `DEP_FILES` 四份内容的 sha256 + `patches/` 目录摘要（**内容**，不是 mtime ——
  全新 clone 上「存在且刚写」恒真）；
- **装之前算、装成功后落盘**（`node_modules/.ci-deps-fingerprint`）：中途失败留下的
  半套绝不会被下一次读成「已验证」；
- 没有指纹 / 算不出指纹 / 指纹对不上 / 拿不到变更清单 —— **任一都装**
  （「没有证据」与「不知道」都不是「没变」）；
- 依赖面在本次变更里碰过 —— 照旧装（指纹只说明「装的时候输入是什么」，一次装完又
  改了 `package.json` 的情形两个答案可能不一致，方向永远是多跑一次）。

> 顺带治的是另一格：从缓存 / 归档恢复出来的 `node_modules`（TS 里没有工作区命令、
> `ENOENT .bin/`）在旧判据下同样被判成「装好了」。

**② `同步数据库表结构`：库已经是这一版 schema 建的那张，就一次 drizzle 都不起**

判据是 `db-schema-state.mjs` 的 `probeSchemaFresh()` —— **只读、毫秒级**，三种结论：

- `synced`（表在 + 库里登记的指纹 == 源码 schema 的指纹）⇒ 空转：那一趟 drizzle、
  那次表数复核、那次结构收敛复核都没有新信息（`Changes applied` 与
  `No changes detected` 是同一份 schema 的两次同一结果）；
- `outdated`（两侧都读到但不相等）⇒ **照跑**，由 drizzle 说「有什么要改」，本脚本不替它猜；
- `unknown`（库不在 / 空库 / 从未登记过指纹 `user_version = 0` / 读不到 schema 源）
  ⇒ **照跑** —— 「拿不到结论」不是「已经一致」。

判据**只有这一处**：`pnpm db:push` 的空转档、启动链路的指纹闸门、e2e 的开跑前预检
问的是同一个问题（此前 e2e 那份自己比了一次指纹，两处各写一份必然分叉 —— §12.18）。

> 同批收掉的另一笔：`e2e-run.mjs` 的 `main` 在预检算完 schema 判决之后**又调了一次**
> `checkSchemaBeforeRun()` 问同一个问题 —— 而那一调在「指纹对不上」的机器上会再起一轮
> drizzle dry-run（十几秒）。现在判决由 `makePreflightCollectors()` 算一次、挂出来给
> `main` 读（`collectors.schemaVerdict`）。

**③ `文件结构硬规则`：扫描面封闭，所以能收窄；触发面**不手抄**

它扫的是**盘上的某一组目录**，不是整仓：R1–R5 / R10–R12 在 `src/`，R7 / R8 在
`src/` `scripts/` `tools/`，R9 的两形态（根目录里散落的入口 `.ps1` + git 临时状态
文件）只可能出现在**仓库根**，R13 / R14 只看 `src/lib` 的顶层条目。这几处一个都没碰时，
「文件名 / 归属 / 注释流水 / 控制字符」这些判据不可能变 —— 它不属于 §13.5.18 那条
「跨全仓的单一事实源」不变量。

于是登记进 `INCREMENTAL_GATES`，而它的 `ifModify` **由判据自己的声明层导出**：
`scripts/gates/file-structure-rules.cjs` 的 `TRIGGER_GLOBS` = `SCAN_ROOTS`（`src` /
`scripts` / `tools`）+ 根目录的扩展名清单（`ROOT_SCRIPT_GLOBS`，**点名的六个扩展名**，
不是 `*` —— 根目录里还有 README、配置、`.gitignore`，它们一个都不参与 R7/R8）。
「扫描根」与「配置里的 globs」因此不可能各自漂。

**代价写在明处**：新增一条以**别的目录**为扫描根的规则时，必须同批更新 `SCAN_ROOTS`
（否则改那个目录不会触发本步）。这条由 `tests/ci-incremental-gates.test.ts` 挡了一半 ——
它断言「`SCAN_ROOTS` 里每一个目录，判据源码里都真的在遍历它」，所以把新根写进
`SCAN_ROOTS` 却忘了让判据去扫它，会当场红。

**这一轮买到的**：三道判据一格没放宽（收窄的只是「这一步要不要执行」），而
`Install dependencies` 从「每跑必装 59~61s」变成「依赖面没动就是秒级」；
`同步数据库表结构` 从「每次一趟 drizzle」变成「一致时毫秒级」；`文件结构硬规则`
在「只改文档 / 只改 `changelog.d/` / 只改组件」这几类 PR 上不再跑。

**判据**：`tests/ci-install-deps.test.ts`（四个方向：该装 / 该跳 / 退 0 空清单 / 指纹
不符）、`tests/db-push-noninteractive.test.ts`（`synced` / `outdated` / `unknown` 三档，
真造 sqlite 文件）、`tests/ci-incremental-gates.test.ts`（双向同源 + 触发面同源）。

##### 2026-11-05 第五处：`API 文档生成与自检` 降到每日档（ISSUE #2537）

第四次决定（`ESLint` 撤档）之后，同一把尺落到 docs-api 那一格 —— 但它这次不只是「贵」，
是「贵，而且旧面判得不准」。

**为什么它不能留在 PR 侧即时判**：#2537 要治的是 #2528 型漏判 —— 旧触发面按
`typedoc.json` 的 `entryPoints` 算，而 typedoc **解析**的是 TS 程序（`tsconfig.json` 展开的根
∪ 沿 import 走到的文件），`entryPoints` 只决定渲染哪几页。`scripts/build/publish-desktop-bundle.mjs`
被 `tests/**` import 进程序、却不在旧面里 ⇒ 改它不会触发那一格（判据在场、结论静默变成放行）。
把面改成从解析根派生之后，实测（回放同 40 次 master 改动）：旧面触发 **40%**、新面触发
**98%**；CI 中位 **40.9s**、p95 **136.8s**，占 140.2s 串行流水线的 **30.6%**。两件事同向：
面越准，关键路径上付的钱越多。

**处置：按业主口径降频，不改判据**（方案 A）。docs-api 这一格从
`COMFYAPP_CI_PUSH_GATES` 撤出、接进 `COMFYAPP_CI_DAILY_GATES`（`每日 API 文档生成与自检`）。
口径写在明处：**不再在 PR 侧即时判，最晚次日 01:37 暴露，暴露窗口 ≤24h**。位置排在
`每日全量E2E` 之后、`每日单元测试` 之前 —— 后者必须是整份清单最后一个会红的格，而它与
E2E 互不依赖。⚠️ 定时那一跑**稍晚**于名义时刻暴露（平台排队 + 流水线串行），所以「≤24h」
是上限而不是承诺的精确时刻。名义时刻 #3485 起从北京 01:00 挪到 **01:37**（桌包档同步
03:00 → 03:37）：GitHub 官方明示 schedule 在高负载（含每小时开头）下会延迟、负载够高时
排队任务可能被整条丢弃 —— 2026-11-09 的 Daily 缺席（无 run、无 cancelled）即此形态。

**「跑了但没人看见」是这一格唯一要防的失败**：定时那一跑（GA `.github/workflows/daily.yml`
的 schedule，2026-11-05 起这一档从 CNB `crontab`（当时每天 01:00，#3485 起为 01:37）迁过去）红了即那次 daily 红 job；CNB 的
手点 / API 两口由整份清单**最前面**的 `每日失败立案`（上面那一节）在下一跑立案 ——
与既有 daily 失败同一条通道，没有新开第二条。

**触发面没有削弱，只是不再喂 `ifModify`**：`docsApiTriggerGlobs()` 的派生逻辑一字未改，
`INPUT_GLOBS` / `INPUT_RES` 照旧；`tests/docs-api-input-closure.test.ts` 的「面罩得住事实面」
对账照旧是红的来源。元测试守住新形态：`tests/ci-incremental-gates.test.ts` 断言 push 侧
收窄名单与 `ifModify` 里**不再有**这一格、每日档那一格**不许挂 `ifModify`**；
`tests/no-platform-ci-config.test.ts` 断言每日清单里有它且位于 `每日单元测试` 之前；
旧名以 `retired` 进 `GATE_TIER_LEDGER`（必须带理由）。

**每日档整体时长**：这一格给每日那一跑增加约 **40.9s**（中位；p95 136.8s），相对每日档
现有的数百秒到十几分钟量级是「几十秒级」。它没有从账上消失 —— 从「每个 PR 一次」变成
「每天一次」。

##### 每日档红了要有人知道：`每日失败立案`（ISSUE #2274）

出勤有判据（`pnpm check:daily-attendance`，0 出勤 / 1 缺勤 / 2 没结论），但**判据要有人跑
才出结论** —— 它按 §13.5.13 同一口径刻意不发网络请求（「什么时候去问平台」是人的动作）。
于是「没人问」等于「没有结论」：夜里那一跑红了不响、不进账，第二天也没人知道。
而一红的代价不是少一句话：`每日生产构建` 之后四格整片 `skipped`，其中 `每日单元测试` 与
`每日全量E2E` 的**唯一执行者**就在这条链上（§13.5.21）⇒ 一天红 = 主干一天没有行为面读数，
而账面全绿。现场：`cnb-8r8-1k5knrl91`（2026-10-23T16:00:17Z），红了四十分钟账上没有一张单。

现在这件事由链上**第一格**负责：`node scripts/ci/ci-daily-failure-issue.mjs --no-block`。

| 它判什么                 | 用谁判（判决链一个字不另立）                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 哪一跑算「上一跑」       | `fetchBuildsCoveringWindow()` / `isDailyDispatch()` / `fetchDailyDetails()` 同一份取数，再按 `--lane` 给的**流水线名**核一次归属，最后**排除没有终态的那一跑** —— 此刻正在跑的这条恰好是列表里最新那条，拿它立案等于给一条还没出结果的链写红字。**取数按时间窗翻页，不按条数**（下面第 4 条）；**归属见下面第 5 条**                                                                          |
| 这一跑红没红             | `classifyBuildOutcome()` 的绿 / 真失败 / 被取消 / 没结论四档原样接过来。**被取消与没结论一律不写**：把「没拿到测量」写成红是 #1747 明令禁止的那一型                                                                                                                                                                                                                                           |
| 红在哪一格、失败行是什么 | `downstreamSkipped()` + `describeFailedStages()`（与 `pnpm ship --diagnose` 同一条链，不是第二份取数）                                                                                                                                                                                                                                                                                        |
| 这张单是不是已经有了     | 标题里那段 `红在「<格名>」`（`titleKey()`）。标题另外带构建号 / 事件 / 时刻（#2399：同一格每天红时，只差格名的标题在列表里分不出哪张是哪天的），但**那三件不进键** —— 进键就等于「同一格每天都是新的一张」。同一格再次红 ⇒ 在旧单下追加一条读数、**不新建**（硬规则 29「一条诉求一张单」）。人工按 §13.5.4 写的那张单只要带同一串，就自动进这一族、被同一套去重接住（#2273 就是这么并进来的） |
| 怎么写进去               | `runNewIssue()`：建 → 补 `提单人:` → **独立回读**（回执不算结论）；执行身份 = `machineHandle("ci-daily")`（**不取** `CNB_BUILD_USER_NICKNAME` —— 那是人的昵称，#2355 的现场是机器建的单被读成「月读提的」）                                                                                                                                                                                   |

四条口径要说在明处：

1. **机器只报事实，不代写因果**：正文 = 症状 / 当场读数 / 出处 / 出口，并明写「根因未判定」。
   把判断自动化正是 §13.5.4 与 ISSUE #2149 否掉过的形状（「净差小于 N 就自动抬 + 留痕」是同一家族）。
   这一格买的是**看得见**，不是「有人替谁说这是谁的错」—— 定性仍走 `pnpm ship --diagnose <sn>`
   与 `node scripts/gates/base-check.mjs <那条门禁>`，两个出口都印在正文里。
2. **排在最前不是排版选择**：写在任何一条可能红的格之后，都会被那条红一起 `skipped`，而那正是
   它要治的形态。平台侧没有可依赖的条件语法（本仓 `.cnb.yml` 今天只有 `ifModify`，没有一处
   `when:` / `fail()` ⇒ 别猜它有），所以**顺序就是它的语义**，由判据钉住。
3. **`--no-block` 是一条取舍，写在配置与脚本两处**：这一格自己坏掉（取不到读数 / 写单被拒）时，
   拦路等于用「后面四格没有读数」换「红被承认」，而那四格正是每天唯一的执行者。所以非零都落成退 0，
   **但那句话原样打在日志里**并给出可粘贴的手工出口；本地与判据档不带这个旗标，照旧 0/1/2 三态。
   用例钉的是「带 `--no-block` 时话术一句不少」—— 哪天有人把它改成静默 `return`，那一条就红。

4. **取数按时间窗翻，不按条数翻**（ISSUE #2392）：「拿最近 60 条」折算多久**由当天多忙决定，
   不由判据决定** —— 实测会话密集的一天里 60 条只回到约 7.5 小时，于是列表里唯一的每日类派发
   恰好是**正在跑的这一跑**，排除之后得到「有 1 条、无一终态」⇒ 什么都没写，而这一格带
   `--no-block`，平台读数是一格 `success`：机制在最需要它的那一晚安静失明（同一份取数的
   `check:daily-attendance` 那侧更糟 —— 它会把「我没取到」念成「缺勤」，退 1）。
   现在翻页翻到最早一条早于窗口地平线才停，**盖不住窗口就不构成结论**（立案那侧一个字不写、
   出勤那侧落 2 而不是 1），并把「翻了 N 页 / 最早一条是什么时候」念出来 —— 「窗口内没有派发」
   这句话必须有依据才能念。窗口只有 `DEFAULT_WINDOW_HOURS` 那一把尺子，两个消费点共用，不各写一份。

5. **「每日类派发」这个事件判据认不出档，归属靠流水线名**（ISSUE #2595）：桌包那条定时口
   （`.cnb.yml` 里那条独立流水线；小时由业主定，而 10-22 一天内它换过两次
   `0 4` → `0 2` → `0 0` —— 所以**这一串钟点不是这条判据的依据**，正文也不替它记账）
   的事件名同样是 `crontab:` 前缀，而 `isDailyDispatch()` 认的就是这个前缀 ——
   于是「上一跑」会把**桌包那一跑**挑进来。
   现场：`cnb-7g8-1k60e2jk5`（2026-10-28T05:00:12Z）是一跑桌包，红在 `打包·壳工具链自证`、
   后面三格 `skipped`，而这一格把它写成了 `ci(daily): … 红在「打包·壳工具链自证」`，
   正文还替它说「其中 `每日单元测试` / `每日全量E2E` 的唯一执行者就在这条链上」——
   读者顺着那张单会去找每日档的账，而每日档那天根本没红。
   现在平台那一跳给 `--lane 每日生产构建`，`pickPreviousDaily()` 拿平台自己写进
   `get-build-status -v` 的 `pipelinesStatus[*].name` 再核一次；最近那条有终态的若属于别的档，
   就继续往下挑，一条都不是本档的则给「属于别的档」这句（**不是**「没有红」）。
   两条口径要钉住：**认不出的 `--lane` 退 2「没有结论」**（退化成「不过滤」就是 #2595 复发，
   而她复发的形态跟前一次逐字相同、账面看不出来）；**空名单只为旧调用点与 `--from` 离线复现保留**，
   平台侧不再走那条路。
   同一格在**出勤判据**那侧一直到 2026-10-31 都还只有前缀这一层，于是把桌包那一跑的死法
   念成了每日档的缺勤 —— 补齐的口径、三种「挑不着」的分法，以及那份名单与配置的双向对账
   见 §13.5.23 末节（ISSUE #2873）。

6. **预算账的「拖到多久了」要有触发器**（ISSUE #2639）：每日档只回答「红了 ⇒ 一张单」，
   而 #2639 记的那六次同一形复发说明还差一层 —— **账被重新签过，旧的那笔既没人认也没人压回**。
   所以正文多一节「该有人出面了（预算账读数触发器）」，**只挂预算闸那一张单**（别的格的红与
   这笔账无关，挂上去就是替它说一句没有读数支撑的话），位置在「当场读数」与「根因未判定」之间。
   判法只读判据**自己打的那两句判决行**（`BUNDLE_GATE_MARKERS`，与 `check-bundle-budget.cjs`
   源码对账 —— 判据那一侧改词、这一格没跟上，用例当场红），满足其一即点名：
   **基线其后提交数 ≥ 15**（`BUNDLE_BASELINE_STALE_COMMITS`）或 **预算闸连续红 ≥ 2 天**
   （`BUNDLE_GATE_RED_STREAK_DAYS`）。两个数都在数值账（`scripts/gates/.gate-thresholds.json`）里，
   业主改那两条即可，这一格不写第二份门限表。三条边界不许含糊：**只认真红**
   （`违规（阻断）`）—— 开发期暂撤（`读数（不参与判定）`，#2634）那一档**不升级**，否则触发器
   会每天响一次、与业主的暂撤决定正面冲突；**读不出 ≠ 没到门限** —— 正文取不到 / 归因行读不出 /
   连续天数回看不到（含某一天那格 `skipped`）都念「读不出 ⇒ 不构成结论」，不许落成 0；
   **它不改判据的判定**，只把「拖了多久」与 §13.5.4 的两条出口（认账：在造成这批字节的 PR 里贴
   before/after 并同批带 `--allow-increase` 重跑 `check-bundle-budget.cjs --update`；压回：开一条
   把字节降回去的 PR）念出来。判定层（判决行解析 / 门限 / 升级那一节）抽在
   `scripts/ci/ci-bundle-escalation-core.mjs`（纯判定、零本仓依赖 —— GA 那条链运行在不装
   `node_modules` 的 job 里），CNB 与 GA 两侧的取数链各留一半。连续天数：CNB 侧与主取数共用
   `fetchBuildsCoveringWindow()`（窗口按门限天数算，`covered` 自证照旧），离线档（`--from`）只从
   `stageLogs[sn]` 读正文、连续天数一律「读不出」；GA 侧（#3504 起每日档整体迁 GA）按
   `Daily (mirror)` 的 completed runs 回看（`schedule` 与 `workflow_dispatch` 都算每日那一跑），
   当前跑复用立案那一跳已取到的正文，顶层 `success` 即「连续在这里断」、其余结论即「读不出」，
   与 CNB 侧同一口径。只挂 `Daily (mirror)` 那一档（桌包档复用本脚本时不挂）。

去重为什么用标题而不是标签：动态标签词表要先在平台侧存在才落得下来，而「按标签筛单」这件事需要
一个读者 —— 本档自己用标题就能查，加一枚没人筛的标签就是 §11.23 点名的「写了没有读者」。

**判据**：`tests/ci-daily-failure-issue.test.ts`（挑上一跑 / 五种「不该写」的情形 /
去重两向 / 正文只含读数且不含因果句 / 离线档强制只读 / `--no-block` 的退码与话术同场 /
**取数窗口两向**：第 2 页里那条真红必须被翻出来并真的走到写动作，翻到上界仍盖不住则一个字不写 /
**按流水线名归属五向**：桌包那一跑在不给 lane 时会被误挑（缺陷本身的形状）、给了 lane 就不算、
本档那一跑照旧被认出来、两跑都在只挑本档、`--lane` 词表只有一处 / **预算账触发器**：判决行四档
（真红 / 暂撤 / 没红 / 认不出）/ 门限边界（`>=` 与参数注入）/ 升级段位置与负控制 / 连续天数
六向（两跑红、断点截断、读数认不出、格没跑、窗口没盖住、派发不足）/ 判决行与判据源码对账 /
离线档三种读数各念一句），加
`tests/no-platform-ci-config.test.ts` 里新增那条 —— 每日链必须有一格点的是
`scripts/ci/ci-daily-failure-issue.mjs --no-block` 且排在最前（**名字还在、块被换成别的命令，
那种绿本档不认**，与上面「撤档 ≠ 撤账」是同一族）。GA 那一侧的同一条判据在
`tests/ci-ga-daily-bundle-escalation.test.ts`（runs 列表取不到 / 上一跑不在 completed runs 里 /
顶层结论 cancelled / `success` 即断 / in_progress 过滤 / 历史跑没判红）与
`tests/ci-ga-daily-failure-issue.test.ts` 的「main：预算账陈旧度触发器」一组里（真红 + 昨天也红
⇒ 正文多一节 / 暂撤不升、不发历史请求 / 门限没到不升 / 日志取不到不升、不发历史请求 /
`--dry-run` 念出判定但不发历史请求、不写平台）。条数随用例变，这里不写死它（同 `cargo test`
那条口径）。

⚠️ 一处**未核**的外部前提：节点上那个执行身份有没有建单权限（`repo-issue:rw`）。本地用开发者
token 建单是通的（#2273 / #2274 就是那么建的），CI 那一侧**还没有一次真实写读数** ——
过去它连输入都没拿到（就是上面第 4 条那一格），现在取数会翻到盖住窗口为止，
下一跑每日档的日志要么给出「追加/新建 + 平台回读」，要么给出那句「写平台失败」。
这一格不会因为没权限而把链拖红（见上面第 3 条），但会在日志里念一句红话并给出粘贴命令；
没权限就去平台把节点身份的权限补上，**不要**改成「静默跳过当作没问题」。
这一格的账在 ISSUE #2345。

##### GA 每日档跑红也立案，完整日志直接挂附件（ISSUE #3563 / #3584 / #4408）

GA `Daily (mirror)` 红了 ⇒ `daily.yml` 的下游 `daily-failure-issue` job（`needs: daily` +
`if: failure()`，#3563：红格的 conclusion 只在下游 job 形态下是终值）跑
`scripts/ci/ci-ga-daily-failure-issue.mjs`：jobs API 认红格 → 按同一串 `红在「<格名>」` 键去重
→ 建单 / 在旧单下追加读数。正文带**红色失败窗口**（注解 + 失败 step 原始行，#3584）；
**完整日志作为 CNB 附件挂在本单**（ISSUE #4408）：上传链收在
`scripts/ci/ci-cnb-attachment.mjs`，与 PR 侧日志搬运（§13.5.33.4）同一条
`POST /-/upload/files` → `PUT` → 随单子正文发布 的载体 —— 本地从单子里直接下载，
不出站 `api.github.com`、不靠 `gh`（本地 / 自托管机到 github.com 出网间歇不通）。
附件**不参与「写不写」的判定**：传不成就退回「窗口 + 下载端点」的旧形状，立案照写
（立案的价值是「红了看得见」，不能因为附件那一跳不通就退回没人问）。

**首格与失败日志节先说清「红在哪步 / 红的原因」**：正文（含旧单下的追加评论）的
「先看这里」与「失败日志」头都带失败 step 命令、`失败原因（日志原话）` 与 Playwright
失败用例摘要。`失败原因` 只转述日志原话（非通用 `##[error]` → `[红]` → `Error:` 行；
只有通用 `Process completed with exit code N` 时，取它之前最近一条带失败语义的脚本诊断行，
并纳入关键行），不代判根因；多行 shell 步骤的首行是 `if (...)` 等控制流时，失败 step 取脚本片段
（`shell:` / `env:` 前）第一条实际命令（如 `pnpm tauri build`），不显示 `Run if (...) {` 半截头；
关键行只在失败 step 的输出段（`##[group]Run` 到下一 group）里取，
不再把前序构建 step 的裸文件清单 / chunk 体积行误认成失败行；Playwright `✘` 失败结果按
`文件:行` + 用例标题去重（保留含重试的尝试数与 spec 分布），关键行只放最先出现的
3 条不重复样例。回归在 `tests/ci-ga-daily-failure-brief.test.ts` 的超时 / Playwright /
脚本诊断行 / 多行步骤命令组与 `tests/ci-ga-failure-logs.test.ts`。

##### 镜像出勤也要有人问：`每日镜像出勤立案`（ISSUE #3278 方案 B）

**补的是「判据在场、执行者不在场」的第二次**。§13.5.23 那一格把「每日那一跑红了」自动变成一张单；
`scripts/gates/check-mirror-attendance.mjs`（#3046 期望第 2 条）则把「`GitHub 镜像同步` 那一格
有没有推成、没推成是什么形状」判成三态 `0 出勤 / 1 缺勤 / 2 没结论`，按**正文**认
「已推 · 已派发」、七类形状各有下一动作，`egress` 独立成键。但那份判据是**按需档**：
`COMFYAPP_CI_GATES` / `_PUSH_GATES` / `_DAILY_GATES` 三份清单里没有一格跑它 ⇒ 节点到
`github.com:443` 的断流，只有在有人手动敲一次 `pnpm check:mirror-attendance`、或某条 PR
恰好红了被人翻日志时才看得见。这和 §13.5.13 那一族逐字同形。

**还有一层更隐蔽的**：修 `judgeMirrorAttendance()` 前，窗口里只要有一次 `present` 就退 0。
24h 窗口 `6 present + 2 egress` 仍是 `code=0 / verdict=present` —— 就算给它挂个每天跑的
执行者，间歇性断流期间也会天天绿、一张单都不立。于是 #3278 在同一份判据里加了一条
**不改退码**的 `signal`（`stable` / `intermittent-egress` / `egress-only` /
`other-absent` / `no-verdict`）：退码答「这一格在窗口内出过勤」，信号单独答
「其中几跑是被节点出网卡住的」。`--json` 带 `signal`，日志档带 `signal=` 那一行。

**方案 B 的边界（治理口径，不越权）**：`ci-github-mirror-push.mjs` 一个字不改，不给镜像格
加回 `--readout`，`GitHub 判决回读 / 日志分块 ×3 / GitHub 判决判定` 的 fail-closed 一字不动
（#3046「在这一跳被证实之前清单一个都不许摘」）。断流时 PR **照旧会红** —— 变的只是红之前
≤24h 已有一张单把「环境红 ≠ 内容红」写成机器标记 `environment-red=github-mirror-egress`。
把这一格做成会红的判据是错的：CNB stage 串行且失败即停，`每日单元测试` / `每日全量E2E` 的
唯一执行者就排在后面，而间歇性 egress 几乎天天有（§13.5.21）。所以平台那一跳带
`--no-block`：非零折成退 0，但**那句红话原样打在屏幕上**并给可粘贴的手工出口。

**取数 / 判决 / 写单一处都不另立**（§12.12 / §12.18）：`collectMirrorAttendance()` 收起
「窗口翻页 → 逐跑读格 → 判决 → 信号」整段，`main()` 与每日档执行者读同一份 `payload`；
开着的单 = `openDailyIssues()`；建单与「写后独立回读」= `runNewIssue()` /
`runAppendIssueComment()`。去重键是标题里的固定串 `ci(mirror): GitHub 镜像同步 egress 出勤读数`，
构建号 / 时刻 / 次数都不进键（#2399）。正文只含读数、覆盖自证与下一动作，**根因写「未判定」**；
治理口径本身在 #3278 跟踪，出勤读数是另一族（#2251 一条诉求一张单）。

**三态**与仓内其余档同口径：列表取不到 / 窗口没盖满 / 开着的单取不到一律退 2「没结论」，
**不新建、不判绿**（§13.6.3）。排位在 `每日安装依赖` 之后（`cnbSpawn()` 要装完依赖才解析得到
包真身，自托管 runner 宿主 PATH 上没有 `cnb`，见 §13.10.16 的五跑读数）、`每日单元测试`
之前（最后一条会红的格那条顺序约束）。

**判据**：`tests/check-mirror-attendance.test.ts`（信号五形 / 现场 6+2 仍 `code=0` /
headline 点名 egress / `--json` 与日志档都有信号）、
`tests/ci-mirror-egress-issue.test.ts`（四道门 / 正文只报读数 / `--no-block` 只改退码不改话术）、
`tests/no-platform-ci-config.test.ts`（这一格有执行者、带 `--no-block`、排位两头）逐层钉住。
条数随用例变，这里不写死它。

#### 13.5.24 本地钩子的预算是 5 分钟：同一把尺接到组 C（ISSUE #2022）

**为什么这是一个硬约束而不是偏好**：pre-commit 慢过 5 分钟，人的真实反应是 `--no-verify` ——
而「钩子拦得住」是 §13.6 整节的前提。一个被绕过的钩子比一个慢的钩子危险得多：前者没有
任何一次提交经过它，后者只是让人等。所以这一节的目标不是「让钩子更快一点」，是
**让「不用绕过它」这件事成立**。

**账是怎么对上的**（同一次只改 14 个文件、其中 0 个 `src/**` 的提交）：

| 那一格                     | 读数                                                                   |
| -------------------------- | ---------------------------------------------------------------------- |
| 全钩子墙钟                 | 570.7s                                                                 |
| 组 C / A / B / D / D0      | **545.4s** / 46.5 / 126.7 / 112.0 / 22.4（四组并行，所以总时长就是 C） |
| 组 C 的分文件之和 ÷ 并发 4 | 1099.0s ÷ 4                                                            |
| 前 20 份 vs 其余 90 份     | **74%（815.7s）** vs 283.4s（中位数 1–2s）                             |

两个结论直接从这张表来：

1. **砍那 90 份便宜的换不来任何时间**（它们合计 26%），要动就得动最贵的那几条；
2. 最贵的几条恰好是**最不该每次都跑**的 —— 它们都是「工具行为自检」：在临时工作区里现拷
   夹具、跑那个被测工具。`base-check` 105.9s、`tw4-hardgate-behaviour` 54.5s、
   `check-bundle-budget` 51.7s、`a11y-rules-gate` 47.5s —— 业务代码怎么改都不会让它们的
   判决漂，可它们在固定清单里，**每次提交都跑**。

**机制沿用 §13.5.20 / §13.5.22，不另造一套**：平台侧那 13 条 `ifModify` 的触发面早已是
「由判据自己的常量机械反推」；这里把同一把尺接到钩子这一层 —— 登记在
`scripts/gates/fixed-gate-input-faces.mjs`，`resolveAffectedTests` 在**增量档**按面切固定清单。
**什么该登记**：触发面窄、代价高、且那个面**写得出来**的判据自测（拿真子进程 / 真 git /
真渲染的那几条）；反过来，守「增量层还在增量」的自指那一条**永不开面** —— 筛它等于让解析器
的缺陷把自己筛掉。

**四条口径，每条都对应一种「悄悄不跑」的形态**：

- **面写「它读什么」，不写「它大概关于什么」**：写宽了等于没筛，写窄了就是让一条判据永久
  缺席。所以判据钉「每个模式至少命中一个被跟踪路径」（拼写错误当场红）与「登记的每一条
  都真的在固定清单里」（给一条本来走 import 图的判据写面 = 写一条死面）——
  后者这次就抓到了两条：`check-reformat-only` 与 `ci-toolchain-selfcheck` **不在**固定清单，
  它们这次会跑是因为本次真改了 `scripts/**`，那是该跑，不需要第二道闸；
- **名单封闭**（判据钉死那份名单）：加一条是一次签字，不由这一层代码自己扩张；
- **跳过必须说出口**：`main()` 打「固定清单按输入面跳过 N 条（逐条点名）」，而
  `固定 N` 那个数改成**这次真跑到的条数** —— 拿清单长度冒充实跑，跳过的那几条就在这句话里消失了；
- **两种「别信筛出来的结果」完全不过筛**：`wide`（放弃收窄，改了全局测试配置或公共地基）
  与**空改动清单**（分不清「什么都没改」与「拿不到清单」）。后者与 `ci-install-deps.mjs`
  那两条安全边界同一取向：「不知道」不等于「没变」。

**实测效果**：`node scripts/affected-tests/affected-tests.mjs --changed docs/README.md` 从 90 份变 86 份，
跳过的正是当时登记的那几条（合计 260s 分文件耗时）。清单后来按同一把尺补过两轮
（#2793 / #2798），份数以 `INPUT_FACES` 为准 —— 这里记的是那一跑的读数，不重抄现值。

⚠️ **两套机制是并集，不是替换** —— 这一格是量出来才发现的：`check-bundle-budget` 在跳过名单里，
可当次提交改了 `scripts/affected-tests/affected-tests.mjs`，import 图照样把它点回来（那次 C 的分文件读数里
它仍在，81.2s）。方向上这是对的一侧（图说相关就跑），但它意味着**只筛固定清单省不到账面那么多**：
固定清单那 4 条合计 260s，实际省下的要看图有没有同时放行。

**但这次那组数不能当因果读数**：同一次里 A 从 46.5s 涨到 300.6s、B 从 126.7s 涨到 277.9s ——
那一刻兄弟检出（`F:\AI\Other\Comfy-APP-T3`）正在跑它自己的门禁，两个会话的 100+ 用例在同一台
16 核上抢。C 545.4s → 419.1s 这个差值里有多少是筛掉的、有多少是负载噪声，这份账分不开；
能钉住的只有「清单 110 → 96 份、跳过逐条点名、复跑 0 次」这三件形状。要一个可引用的前后对比，
得在机器空的时候各跑一次（§13.6.4 那条「降负载的杠杆是并发不是预算」在这里同样适用）。

**还没达成的部分说清楚**：改了 `scripts/**` 的提交仍会被 import 图点进
`check-reformat-only`（本次 245.3s，单它一条就是预算的一半）与
`ci-toolchain-selfcheck`（67.0s），那是**图那层的边**比真实依赖关系宽（「任一 `scripts/**`
改动 ⇒ 拉进这两个测试」）。下一刀的形态因此已经清楚：把同一把「面由判据自己导出」的尺
用到**边**上去，而不是继续从 86 份里砍便宜的 —— 那一刀就是下面的第三刀，已落。

**判据**：`tests/fixed-gate-input-faces.test.ts`（名单在清单内 / 每个模式命中真实路径 /
每个模式不整条落在宽面触发上 —— 那一格的唯一口径是 `affected-tests.mjs` 导出的
`wideReasonFor`，不在测试里另抄一份宽面清单 / **用例直接 import 的每一份仓库文件都在它自己的
面里**，按语法树取 import（夹具字符串里的 `import … from` 不算依赖），解析不到的相对说明符
单独判红 / 名单封闭 / 三种匹配形状 / 两向切分且点名 / 空清单不过筛 / `wide` 不过筛 /
每条按自己的面回来且不互相带起），
`tests/affected-tests.test.ts` 里那三处「比整表」的断言同步改成「比该跑的那些」
（用同一个选择函数，不在测试里再抄一遍那些名字）。

**第三刀（已落）：收窄的是「边」，不是清单** —— 把同一把尺用到第 ④ 档的比对面。
文档类提交的整条尾巴不是固定清单带进来的，而是「测试的**注释**里引用了这份文档路径」
带进来的：`node scripts/affected-tests/affected-tests.mjs --changed docs/standards/13-提交与-code-review.md`
改前 **94 份**（固定 87 + 受影响 7）、改后 **88 份**（固定 86 + 受影响 2）。掉出去的六份
正是那几台最贵的门禁自测（`check-reformat-only` 278.9s、`check-bundle-budget` 101.2s、
`check-format` 52.0s、`check-void-floats` 12.3s、`check-non-null-assertions` 8.4s、
`check-changelog-fragments` 3.0s —— 账本最后一次逐文件读数，量级参考；机制与口径在
§13.5.8）。这一刀与第二刀不同：**份数与被剔文件的身份是确定性的**，不随负载变；而
**墙钟差值现在仍给不出可引用的读数** —— 落这一刀的当口兄弟检出在跑自己的钩子
（机器 100%、27 个 node 进程），按上面那条纪律，前后各一次要在机器空的时候跑，
不能拿这一轮冒充因果。

安全方向当场在真仓库上复算过：改 `scripts/gates/check-reformat-only.cjs` 时
`tests/check-reformat-only.test.ts` **仍然**被「脚本同名回归」点回来（87 份里含它），
所以这一刀不是「把守卫关掉」，是把「注释里的引用」不再当消费关系。
**判据**：`tests/affected-tests.test.ts` 新增两例 —— 注释里的路径不拉人、同一份路径写在
代码字面量里照旧拉人（只判前一条的话，把整个 ④ 删掉也能过）。

剩下的最贵一格是常驻的：`storybook-tsc-input`（真起 `tsc --noEmit`，本批 39.1~146.5s）与
`check-commit-claims`（真造提交，47.8~90.7s）都在固定清单里、没有可收窄的输入面，所以
「文档提交 ≤ 5 分钟」这一档现在是**擦线而不是宽松**。下一格只能从两个方向来：**A** 键控
持久缓存（把 `Install dependencies` 那一跳从「每跑重装」变成「命中就接槽、秒级」，
当日三档读数见 §13.5.3.4.3 末的表）、
**D** 常驻检出（把 `D0` 与 `D` 组那 30~50s 的冷启摊平）。

**本节这三刀的实际结局在 §13.5.25**：收窄到 88 份之后仍然超——钩子总墙钟中位 346.6s
（墙钟取 `max(各组)`，等于组 C 那一档）。因为尾巴不是「哪几份用例还太贵」，而是「每次提交
都把全套行为面跑一遍」这个形状本身。最后一刀因此换了维度：不再砍清单，而是**分档**。
上面那些「下一刀只能从 A / D 两个方向来」的推断留着，是为了让读到的人知道这条路上
还欠什么——A 与 D 那两格（键控缓存、常驻检出）仍未做，它们省的是 CI 那侧的冷启，
不是本地这一档。

#### 13.5.25 档位：本地只跑形态档，重档的家在平台（ISSUE #2022）

**业主口径是硬的**：pre-commit 超过 5 分钟，人们就用 `--no-verify`，而「门槛拦得住」是
§13.6 整节的前提。§13.5.24 那三刀(复跑面 / 固定清单输入面 / 边④的比对面)把组 C 从
110 份压到 88~89 份，但**仍超**：本机账本 33 次提交的组墙钟中位是
**A(tsc) 17.6s / B(oxlint) 109.0s / C(受影响用例) 362.7s / D(静态判据) 126.0s /
D0(形态前置) 21.2s**，而**钩子总墙钟的中位是 346.6s、p90 894.9s**。这两个数别念错——墙钟取
`max(各组)` 而不是求和，所以总墙钟约等于组 C 那一档；把「各组中位之和」(636.5s 那个数)当成
总耗时写进结论，没有人能复算它。同几档在满载时分别涨到 412.3 / 480.9 / 422.5s。
**继续从清单里砍便宜的已经没有意义** —— 尾巴是「每次提交都把全套行为面跑一遍」这个形状本身。

于是刀口从「跑哪些用例」换成「**在哪跑**」：

| 档                     | 内容                                                                                                                                                                                                             | 现在由谁执行                                                                                                                                                                                                                                                                                                                                                                                                               | 实测                                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 组 0 + **D0**          | 分支守卫 + 这次提交**自身的秒级形态**(来源锚 / 判据数值 / 覆盖率登记 / 凭据 / `@ts-nocheck` / 写端点 / 出网 / 版本号 / ui 台账 / 跨平台 / 端口 / 依赖面 / 长度 / 格式 / oxlint…；#5595 把 8 条全库扫描挪进 D 组) | `.githooks/pre-commit`(默认)                                                                                                                                                                                                                                                                                                                                                                                               | **28.3s**(一次实测墙钟；**入选那几条的条数不写在这里**——出处是钩子里 `run_group D0` 那一块与 `localTierLabels()`) |
| A `tsc`                | 类型检查                                                                                                                                                                                                         | **pre-push**（`check:premerge` 的 `base` 段在合并快照上复算）+ 平台 `类型检查` 格(既有)                                                                                                                                                                                                                                                                                                                                    | 节点侧 125.9s                                                                                                     |
| B `oxlint`             | 零警告（#4896 起本地标签跟随执行器改名；平台格名 `ESLint 零警告` 是稳定标识，不改）                                                                                                                              | **平台 `ESLint 零警告` 格**（唯一执行者，#4904 起；本地 pre-push 复算批不再收，登记在 `PLATFORM_ONLY_IN_BASE`）。判据仍是同一份 `pnpm run lint`、同一扫描面（§13.5.25 的旧内容验真对本地与平台同判那件事）                                                                                                                                                                                                                 | 节点侧 256~274s（30m 预算内）                                                                                     |
| C 单测                 | 受影响用例（增量层）                                                                                                                                                                                             | **GA `pr-gate.yml` 的 `受影响用例` 一格**（2026-10-20 起；CNB 侧那一格 2026-11-02 随 #3052 撤掉，**GA 侧这一格仍在**——读数见 §13.5.41；入口 `scripts/ci/ci-affected-tests.mjs` → `run-affected-tests.mjs`，改动面由 `COMFY_AFFECTED_CHANGED` 传入，走**同一条判决链**，并发按 `ci-load.mjs` 收敛）；全量在节点上归 `每日单元测试`（**不在 PR 档**：并行 PR 会让带超时的读数不可信，且它跑绿要刷「整档凭证」，见 §13.5.21） | 本地两个执行者（C 组 / pre-push 的 `unitTests` 段）2026-10-20 双双撤销，原因见下面那段                            |
| D 静态判据(整张注册表) | 结构 / 复用 / 棘轮 / 文档一致性                                                                                                                                                                                  | **pre-push**（`base` 段复算）+ 平台 `重档静态判据` 格(**本批新增**，`node scripts/ci/ci-heavy-gates.mjs`)                                                                                                                                                                                                                                                                                                                  | 本地同一条命令串行跑完：**全绿、零条「没跑起来」**（逐条读数在 `[重档] 合计` 那行输出里，条数不在这里写）         |

**函数长度判据进 D0、且只判这次改动的那几份文件**（#5795）：这一条此前**只在 D 组**

**「本地跑不跑」比「贵不贵」更要紧 —— D 组里那些增量判据搬进 D0**（#5824）：推送那一跳
走的是 **light 档**（`pre-push` 设 `COMFY_PREMERGE_LIGHT=1`，复算只跑 D0 那几条）⇒
**留在 D 组的判据本地一次都不跑**，红只能等平台 CI 那一次往返才现形 —— 这与「判据在
仓库里、平台上有人跑、本地没人跑」是同一族病（#5821 的函数长度是它的一例）。

于是这一轮把 D 组里**本来就是增量档**（`--staged`：只判这次暂存面）、且判「这次提交
自身的形态」的七条搬进 D0：**标题行让位硬规则 / UI 基元复用棘轮 / 品牌浅底用法 /
选中态形状 / 内联样式注入 / 跨文件重复块 / 模块循环依赖(硬闸)**。命令一字未改，只换档位。

- **代价**：本机实测单条 0.6~1.9s（暂存面命中时；不命中面时只付起进程那份钱 ≈0.3s），
  D0 组步之和从 ~15s 变 **≈27s**（暂存面命中 src 时），只碰文档 / 碎片时 ≈13s
  （本机实测 2026-12-03）。这是拿绿档换红档的取舍，数字写在这里是为了下一个人别把它
  当成免费午餐。
- **覆盖面不丢**：平台 `static-gates` 那一格显式跑这些命令（逐字同一条），CNB 的
  `重档静态判据` 复合档读的是**同一份钩子注册表**（`readHookSteps()` 读全部 `run` 行，
  不分档）⇒ 两条执行面上都还在。
- **本地这一跳的增量性**：D0 里它们跑的是 `--staged` 增量档（只判这次暂存面），比平台
  那一格的**全量档**便宜得多 —— 本地是「早一拍 + 便宜」，平台是「兜住全仓」。
- 判据侧三处同批：钩子里的档位、档位登记

**第三批：D 组里剩下的增量判据也搬进 D0**（#5830）：D 组里带 `--staged` 的判据至此
**全部**搬进本地默认档 —— **AST 判据聚合（6 条共享一次解析）/ 断链 import(硬闸) /
格式化提交与行为改动分离 / 浮层层级刻度硬闸 / 地基层零消费导出(硬闸) / 视图层自己取数的
硬闸 / import 别名统一(~ 前缀)**。命令一字未改，只换档位。

- **为什么两条最贵的也搬**：「格式化提交与行为改动分离」判的是「这次提交有没有把真实
  改动埋进几百个文件的重排里」—— 后果**不可逆**（`git blame` 永久失真，squash 合并之后
  没有补救机会），早拦的价值最高；「AST 判据聚合」一份解析判 6 条硬规则，拆成 6 条各
  起一次进程反而更贵。
- **留在 D 组的那一条**：「故事面」（`storybook-check.mjs --changed`）—— 它的改动面语义
  不同（`--changed` = 已提交区间 ∪ 本地暂存 / 未暂存 / 未跟踪），提交那一刻判的不是
  「这次提交」；且它要起 storybook。
- **复算面（合成合并树）上也要真判**：那一面**没有暂存区**，带 `--staged` 的步骤在它
  上面恒跳过（#4833 那一族）⇒ 本轮把**够便宜的四条硬闸**（断链 import 1.76s /
  地基层零消费导出 2.02s / 视图层自己取数 1.94s / import 别名统一 1.10s）登记进
  `STAGED_TO_FULL_TREE`（剥旗标后判全量）；**两条贵的**（AST 聚合 6.69s /
  格式化提交分离 4.15s）不登记 —— 它们在提交那一刻（D0 增量档）已经判过，复算面再付
  一遍全量不划算。
- **代价**（本机实测 2026-12-03）：D0 组 33 步，步之和 **≈28s**（暂存面命中 src 时）、
  **≈20s**（只碰文档 / 碎片时）；七条最贵的面面都碰时最坏约 47s。
  （`scripts/base-check/declared-hook-steps.mjs` 的 `DECLARED_D0_STEPS`）、
  `tests/doc-check-hook-wiring.test.ts` 里那份 D0 名单（双向对账：`localTierLabels()`
  与名单必须同数）。
  （本地重档）与平台 `static-gates` 那一格跑 —— 本地默认档一次提交都不判它，于是「把某个
  函数写长」这件事第一次被看见是在平台 CI（#5697 的现场：本地全绿，CI 的 `static-gates`
  报「408 行 `useHistoryList`」，一次往返只买到一句「拆一下」）。它判的是**这次提交自身的
  形态**（暂存面里那些文件里的函数有多长），违例的修法就是「改你刚 stage 的东西」⇒ 合 D0
  第①条口径；成本靠 `--staged` 增量档压住：**只扫本次暂存改动里落在 `src/**` 的那几份源
  文件**（函数长度是单文件内部的性质 ⇒ 按文件收窄不漏判，全仓存量已清零），本机实测
  0.33s（此前那一档扫全库 1.5s 上下）。平台那一侧仍走全量档（不带旗标），覆盖面不丢。
  判据侧的三处同批：`scripts/gates/check-function-length.cjs` 的 `--staged` 语义（增量档）、
  `.githooks/pre-commit` 里那一步从 D 组挪进 D0、`scripts/base-check/declared-hook-steps.mjs`
  的档位登记（双向对账：`localTierLabels()` 与 `DECLARED_D0_STEPS` 必须同数）。

**这一刀唯一的正确形态是「步骤留在钩子里，档位决定谁执行」，不是「把步骤搬走」** ——
理由不是审美：`scripts/gates/check-gate-executors.cjs` 认的执行者出处只有三处(钩子里
`^  run "<标签>" <命令>` 那些步骤行、`quality-gate.mjs` 的 gate 表、`quality-gate.ps1` 的
`$Blocks`)，**`.cnb.yml` 不在它的解析面上**。把那些步骤删过去 = 那一族判据当场没有执行者，
而账面一条红都不会出现(「没有档要找执行者」)。所以 `.githooks/pre-commit` 里那些步骤行逐字
留在原处(缩进都不动 —— 台账按文本解析；**条数不在这里写** —— 它由
`tests/commit-gate-tier.test.ts` 逐字钉住，加一步减一步都要同批改那里，见 ISSUE #2135 记的那次冻结)，只有
`run_group()` 自己按
`COMFY_HEAVY_GATES` 决定启不启；CI 那一格读的是**同一份注册表**
(`readHookSteps()`，它顺手把 `--staged` 剥掉 —— CI 没有暂存区，留着那些脚本判的是「空提交」，
那是一条**恒绿**的判据)。

**带 `--staged` 的步骤与两个执行面的差**（#4833）：平台那一格剥旗标跑**全仓**
（`fullTreeArgv()`），而本地合并前复算的快照（分支 ⊕ 目标的合成树）同样没有暂存区
—— 这两件事过去不同步：「UI 基元复用棘轮 / 浮层层级刻度硬闸」这类带 `--staged` 的
步骤在本地复算面上**没有任何执行者**，红只能等 GA 才暴露（#4831 首轮实测一次完整
CI 往返）。现在由 `base-check/hook-steps.mjs` 的 `STAGED_TO_FULL_TREE` 登记表收口：
登记在案的 `--staged` 步骤在复算收批时剥旗标、在合并树上判**全仓**（与平台同一手，
剥旗标函数也只有一份 —— `ci-heavy-gates.mjs` 的 `fullTreeArgv()` 转述它）。入表条件是
**无基线、无 `--update` 的硬闸**（全量面上红就是真红）且全量扫描毫秒到秒级；要不要给
后续步骤入表，按这条口径逐条评估 —— `CHANGED_SCOPED` 那族（判决面只在「本次改动」上）
剥了旗标也判不出这棵树的事，**不收**。

**「跳过」必须被说出来**，否则一次只跑了 D0 的绿会被读成「全套过了」：

- 钩子收尾那句「⚠ 本次提交本地**没跑**：…」自 ISSUE #2154 起由
  `scripts/gates/gate-tier-summary.cjs` 按**这一轮实际降了哪几档**逐组念（标签当场从钩子那五行
  `run_group <id> "<说明>"` 取，脚本里不许另存一份表），并紧跟一句「这句不是『已通过』，
  它等价于这次没测行为面」，再给出本地拿回全套的出口（`COMFY_HEAVY_GATES=1 git commit`
  或 `pnpm check:all`）。⚠️ 这句话术**过去住在钩子里、清单是写死的**，于是在
  `COMFY_HEAVY_GATES=1` 那一跑里它紧挨着三行 `[ok] ── 组 A / B / D` 打印一句当场为假的话
  （而那一跑恰恰是有人主动跑了全套的一次）；同段的「本地要 A/B/D 全套」与收尾的
  「D0 形态档；重档见平台」是同一个病 —— 措辞不住在事实旁边，事实变了它不变。
  判据在 `tests/gate-tier-summary.test.ts`（三种档位形态 + 一次「钩子改了名」的变异）；
  **挪去平台的组（C）不进「降档」那句**，它单独念一句「本地不再执行、执行者是平台那一格」，
  因为混在「组 A B C D」里会被读成「下一台机器上还会跑」。
- **「跳过」也要在**读代码的**第一眼**看得见（ISSUE #5569）**：上面那句收尾读数是**运行期的**，
  它落在滚动输出里；而 `run_group A` / `run_group B` 那两行 `run_group` 的**文本形态与
  「跑了」一字不差**，读钩子的人（以及写「提交时会跑 lint」那句话的人）会把它读成
  「提交时已判过」。于是 `.githooks/pre-commit` 里那两行**正上方**有一段散文明说
  「默认档下组 A 与组 B 都是 skipped」，并把**当前真正的执行者**点出来（B 组 = 平台
  `ESLint 零警告` 格 + 每日档，A 组 = 平台 `类型检查` 格 + 推送那一跳的复算），
  B 组标签自己也带上这件事（`oxlint（零警告；默认档 skipped…）`—— 标签是
  `gate-tier-summary.cjs` 与 `PLATFORM_ONLY_IN_BASE` 共用的**唯一入口名**，它比散文多活一处）。
  判据 `tests/commit-gate-tier.test.ts` 判三件，各挡一个失效形态：开关仍在场且**排在 A/B 之前**
  （拆掉开关 = 没人拍板地改了业主口径）、开关与 `run_group A` 之间那段散文必须含
  「默认档…skipped」（删散文 = 回到「读代码看不出来」）、B 组标签含 `skipped`
  且它在 `PLATFORM_ONLY_IN_BASE` 里有**同名键**（改标签不同批改登记表 = 一条豁免指向空处）。
  两条都做过负控（删那句话 / 摘掉标签 / 只改一侧的键，各自当场红）。
  这是**读数补可见性**，不是新增执行者：判据、执行者、档位口径一个字都没动。

- 推送那一跳(`.githooks/pre-push` → `pnpm check:premerge`)**默认跑 `base` 段复算**
  （干净快照上的全仓判据）+ 提交信息声明 + 合并丢一侧。想只推本地档那几条、把其余交给平台：
  `--light`，它会打印跳过了几条重档；两处「本地档是哪几条」共用 `localTierLabels()`
  从钩子文本的 `run_group D0` 块边界取，**不另立名单**；
- **受影响用例那一档 2026-10-20 从本地两个执行者整体撤到平台 PR 流水线**
  （`.cnb.yml` 的 `受影响用例` 一格）。立案读数：本地这一跳在共享机（另一条检出并发推自己的
  分支 + 多个 dev server 抢核）上的失效形态**不是用例红**，而是 `Failed to start forks
  worker / Timeout waiting for worker to respond` —— 实测 pre-push 的那一档被这种调度超时
  拦下，而隔离复跑 88 个用例文件 / 1116 条**全绿**。也就是说：拦与放都和代码无关，
  它在最需要给出结论的机器上给的恰是最不可信的读数。撤的两个执行者是 pre-commit 的 C 组与
  pre-push 的 `unitTests` 段（后者活了不到一天）；判据与判决链一字未改
  （`run-affected-tests.mjs` + `COMFY_AFFECTED_CHANGED`），换的只是谁起它。新入口
  `scripts/ci/ci-affected-tests.mjs` 做三件事：按 `CNB_PULL_REQUEST_TARGET_SHA` 算这个 PR 的
  改动面（三点 diff，`--name-status -M` —— 改名的旧路径也进面，见 §13.5.8；取不到 ⇒ **退 2**，
  空清单同样退 2 —— 放行会让启动器把 vitest 跑成全量，
  而全量绿在 PR 这一跳上是被 §13.5.21 否掉的读数）、按 `ci-load.mjs` 收敛并发、把退出码
  三态原样转出去。C 组的 `run_group C` 行仍逐字留在钩子里当登记
  （`tests/hook-affected-launch.test.ts` 钉的就是那个入口形状），`COMFY_HEAVY_GATES=1`
  也换不回来它；本地要跑受影响面只有 `pnpm check:all`（全量）或手工起启动器两条路；
- `ci-heavy-gates.mjs` 的退出码三态与 `base-check` / `premerge` 逐字同口径：
  `0` 全绿 / `1` 有档红 / `2` **有档没跑起来**(127 哨兵) —— 把 127 并进「红」就等于宣布
  判据判出失败，而事实是它没判(§13.6.2)。

**2026-12-01 的一次回摆：全量 lint 回到 PR 档（ISSUE #5551）。** 上面那张表里 B 组那一格
（「平台 `ESLint 零警告` 格是唯一执行者，#4904 起」）执行者是**每日档**——而那是撤档时的
结论，它有一个**会过期**的前提：撤出 PR 的理由是「起一堆子进程，并行 PR 下墙钟读数不可信」，
那份读数是 **eslint + `eslint-plugin-boundaries`** 时代的（节点侧 256~274s、挂满过 20m 与
8640s 两条上限；#4904 诊断出大头是 boundaries 插件按 `boundaries/elements` 给每个文件建
整棵依赖图，占规则执行时间 ~90%）。`#3157` 起 lint 是 oxlint 单档，那笔成本不复存在。

代价是实打实的两次现身：#5539 与 #5551 两条存量红都是**在 master 上活到下一次每日跑**
才被看见——「判据在场、执行者只在每日档」让红在合入那一刻不可能被看见，暴露窗口最长 24h。
#5551 的期望写的就是这一格：「要么把全量 lint 加回 PR 档（成本实测 18s 量级，尚未核）」。
现在核过了：

| 项                   | 读数（2026-12-01，本机 8 核）                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `pnpm run lint` 墙钟 | **20s**（oxlint 自报 `18.8s on 3375 files`, 399 rules, 8 threads）                                               |
| 落在哪个 job         | GA `pr-gate.yml` 的 `typecheck-db-format`（**已装好依赖**的那一格）                                              |
| 新增的装机成本       | 0（不新增 `pnpm install`、不新增 job）                                                                           |
| 预算                 | `timeout-minutes: 30`（与每日档同名 step 同值）+ `NODE_OPTIONS=--max-old-space-size=4096`（同每日档的 OOM 处置） |

§13.5.30 三条门槛逐条评过：**确定性**（结论只由这份树决定，负载只影响多久、不影响红不红）、
**快**（20s 量级，远低于那条「全仓 ESLint 121s 属 L2」的参照）、**本地可复现**
（`pnpm run lint`，与平台逐字同一份）。

**每日档那一格不摘。** 两处判的是两件事：PR 档判「这个 PR 能不能合入」，每日档判「今天的
master 全量健康」（每日那一跑还在跑生产构建 / 全量 E2E / 全量单测，lint 留在同一条链上
是它的读数之一）。这不是重复判定，就像 `类型检查` 同时出现在 PR 与本地 A 组里也不是。

**登记面同批改了四处**（少一处就会出现「档位说一套、配置做另一套」）：
① GA `pr-gate.yml` 的 `typecheck-db-format` job 新增该 step；
② `GATE_TIER_LEDGER` 的 `ga-pr` 段新增一条（双向对账要求：GA PR 侧跑的每一格都要有一席）；
③ `PR_MOVED_TO_DAILY` **摘掉** `ESLint 零警告` 那一行（那张表的约束是「PR 清单不许再有它」，
摘档之后那句话是假的——**不许再把它加回去**）；
④ `.cnb.yml` 里 `COMFYAPP_CI_GATES` 那段注释补明「它为什么不在本站 PR 清单里」。
判据 `tests/no-platform-ci-config.test.ts` 的四条（门格总账双向相等 / ga-pr 无「跑了没人记」/
撤档格在 GA 每日档仍有执行者 / PR 清单 ⇄ 每日档那对）全部照旧，一处登记面漏改就当场红。

**换来的是什么，要说清楚**：红仍然可以被本地提交（那正是这一刀要的效果），但**推不出去**——
推送那一跳就是原来的提交那一跳的判据面；平台是第二层 ⇒ **「PR 跑绿才合并」从今往后是纪律而不是习惯**
(§13.6.1 里平台分支保护「拦 push、放行 PR 合并」这句话因此在实践上更承重了)。代价是
PR 一轮的墙钟按上面的数约 ~20 分钟，且 `单元测试` 那格的 45m 预算是量级余量、不是判据。
**这一格还顺带把两条旧停用理由的前提清了**：`单元测试` 当初因「宿主侧够不着 Python」停用，
而今天同一台节点上 `Python 可用性` / `Python 探针读数` 两格在 PR 流水线就有读数；
`ESLint 零警告` 当初因「本地 B 组每条提交都在跑，这里再跑没新信息」让位，今天那条前提反转。
恢复的三格都带 `scripts/ci/ci-cp936-exit.mjs` 那层包裹 —— 「真红时读不出原因」是当初退回它的
一半理由，不带它就是重新犯一遍。

**平台首跑的读数**（`cnb-tuj-1k59trjac`，整体 success）：`ESLint 零警告` 470.6s success
（这一格此前是注释停用态，恢复动作成立）、`重档静态判据` 180.9s success（新增的那格在节点上
跑完整张注册表）、`工作区出处` 25.6s success。`oxfmt 格式` 是 skipped（92ms）—— 它的
`ifModify` 面只有 `src/**` + `.storybook/**`，这一批改动落在 `scripts/` / `tests/`，
**跳过是设计行为**，不是漏跑（触发面与 §13.5.18 同源）。

**「CI 那格有没有比本地宽」这件事被验过，不是假定**：拿本地同一条 eslint 跑一份**旧内容**
（平台上报 `no-floating-promises` 的那份文件，改动前版本），报的正是同样两处、同样两条规则、
退 1 ⇒ 平台 `eslint . --max-warnings 0`（现在叫 `ESLint 零警告` 那一格，跑的是 `pnpm run lint`）与本地 B 组 `pnpm run lint` 判的是同一件事，
降档既没把 lint 弄宽也没弄窄。**为什么必须这么验**：恢复一格的正当理由是「本地不再跑了，
它从重复变成唯一执行者」，而这句话的失效形态是——那一格与本地判的根本不是同一件事，于是
「唯一执行者」是个假话。用旧内容 × 本地命令复算，是唯一能当场证伪它的形状。

**一条天然对照（读的时候带上这句：它不是受控 A/B）**：同一台机器、同一天，两笔**没有档位
改造**的提交（另一条分支仍是旧的五组并行档）实测 **455.0s** 与 **1817.2s**；改造后的那条线上
两笔实测 **11.9s** 与 **10.9s**。量级差是真的（约两个数量级），但四笔的改动内容与当时负载
都不同，旧档那两笔里整组 vitest 在跑 ⇒ 它能证「形状变了」，**不能**当「快了 N 秒」的因果读数。
墙钟的可引用对比仍欠着：要等机器空的时候各跑一次。

**判据不钉墙钟数**：`tests/commit-gate-tier.test.ts` 钉的全是形状（注册表 ⇄ 钩子双向对账与本地档边界、
标签零漂移、档位哨兵/跳过标记/收尾点名三者同场、四组 `run_group` 仍在场、premerge 段表里
**没有** `unitTests`、平台那一格的三个事实——GATES 里有名字 / 跑法脚本走同一条判决链 /
改动面经 env 传入且拿不到退 2、`COMFY_AFFECTED_CHANGED` **两向**验证、premerge 与 CI 读同一份
注册表、`--staged` 只剥这一个旗标、注册表读不到时退 2 而不是退 0）。
而任何墙钟数一旦被钉成断言，就会变成「机器忙就红」的第二份假前提（§11.13 同一条理由）。

**条数既不写进散文、也不写成断言里的常数**（ISSUE #2235 收掉的就是后面那半）：应然清单住在
`scripts/base-check/declared-hook-steps.mjs`（本地档那批 + 重档那批），总数与边界都从它派生，
`registryProblems()` 做的是**双向**核 —— 钩子里加了没登记、登记了而钩子里没有，两个方向都红且
**点名是哪一条**。旧写法钉的是三个手写数（`56 / 17 / 39`），而它们正是 #2135 点名的那一型：
加一步要同批改三个数，忘了就红；而这份测试读的是钩子**文本**、没有 import 依赖 ⇒ 改钩子那条线
自己选不到它，红只落在**之后每一条 PR** 上。「总数不等」还有一处比点名弱：它只说差一条，
排查「差的是哪条」得把整张注册表重读一遍。散文里也不再抄第二个数 —— 钩子注释里连那句「D 档 N 条」也**不写**了（ISSUE #5473 让那个数
只剩「`run` 步骤行」一个主人：写进散文就要人工同步两处，而它在并行分支上必冲突、
`git merge` 又解不干净），`tests/doc-check-hook-wiring.test.ts` 判的正是「钩子散文里不出现
`N 个判据脚本` 这个形态」（见 ISSUE #1407 收掉的那一型）。

#### 13.5.25.1 单条本地命令的墙钟上限：超 3 分钟就停，结论交平台（ISSUE #6762）

**这一条管的是「你（或代理）自己发起的那一条命令」，不是钩子的预算**：§13.5.24 那 5 分钟是
`pre-commit` 整组的开销上限，判据对象是一整批步骤；这里判的是**一条命令** —— `pnpm typecheck`、
一份或一批单测、一次构建、一次全仓扫描。它们的共同点是**平台上有同一件事的执行者**
（谁在哪一格跑，见 §13.5.25 那张档位表），所以「本地跑多久」不该成为「结论在哪」的条件。

- **上限是 180 秒**，从进程启动算到退出。到点就停 —— 不「再等一下」、不「马上就完了」。
  起点与终点都是**进程**，不是「我盯着屏幕的那段时间」。
- **停了不是结论，是换了执行者**：先看这次改动命中平台哪一格（`类型检查` / `ESLint 零警告` /
  `受影响用例` / `重档静态判据`），用 `pnpm ship --status` 拿 CI 终态；红了用
  `pnpm ship --diagnose [sn]` 取失败格与失败行；绿跑里要读某一格用 `pnpm ship --stage-log <格名>`。
  判据**仍然有人在跑**，只是这一次不是你这台机器。
- **三态分明**：被自己掐掉、被壳超时杀掉的进程 ⇒ `not-run`，**既不许写成红，也不许写成绿**。
  交付总结里的写法是「本地没跑完（180s 上限），结论见 CI 的 `类型检查` 格」——
  既不是「本地通过」，也不是「本地红」。「跑了 40 秒没报错」同样不是绿：没到终态就没有判决。
- **临时探针同理**：`.tmp` 下那种一次性脚本没有平台替身 ⇒ 停了就写 `not-run`，并把
  「没取到读数」说清楚；不许拿半个读数（半截日志、只跑了前一半的清单）当作结论。
- **允许超时只有三种情形，且必须写进 PR 描述或交付总结**（要写清「我为什么在这里破了例」）：
  ① 这条命令本身就是本次改动对象（改判据那一次，你就是它的执行者）；
  ② 复现一条只在全量面上出现的红（`pnpm ship --diagnose` 给的行指不到具体原因时）；
  ③ 用户明确要求本地跑全量。**没有第四种「我感觉快好了」**。
- **反向约束两条**：不许把「调大自己的等待 / 超时」当成让红变绿的出口（同 §13.6.4
  「先隔离复跑，别抬预算」）；不许因为掐掉了就把这条判据从清单里摘掉或降档 ——
  摘掉的后果是它从「本地慢」变成「没人跑」，那是 §13.5.12 那一族「没有执行者」的判据。
- **为什么这条是可执行的**：它钉的不是「你要有耐心」，而是**到点之后的三步动作**
  （停 → 认 `not-run` → 去平台那一格取结论）。三步都指向仓库里已有的入口，没有一步需要人去问。

#### 13.5.26 判据自身的数值也要有账：`node scripts/gates/check-gate-thresholds.cjs`（ISSUE #2156）

上面每一格判据都把「什么算违规」钉在源码里的某个数值上（R5 的 900、函数长度 300、孪生 0.75/60、
注释语言的 3…）。**而把这些数值调松，此前没有任何一格会红** —— `check-file-structure.cjs`
判的是「这份文件超没超 900」，不是「这条判据里的 900 还是不是 900」。于是一条只改阈值的 PR
可以本地全绿、CI 全绿、评审一眼看不出来（那些数值就是各文件头部的一行 `const`，diff 里与旁边的
注释无异），落进 `master` 之后
那道闸对所有人事后失效，而且**没有一条红可查**。这一格与 §13.5.25 是同一类问题的两面：
那边防「判据被跳过」，这边防「判据被掏空」。

**账**：`scripts/gates/.gate-thresholds.json`，每条记 `{ file, const, value, unit, kind, strictness, why }`。
分档是**扫出来的**，不是先设想好的；账里有多少条由脚本自己念（跑一次即知），散文里不抄那个数 ——
抄一份就会与判据文件漂移（ISSUE #1407 收掉的那一型）：

| `kind`      | 含义                                     | 例子                                                           | 漂移的后果                      |
| ----------- | ---------------------------------------- | -------------------------------------------------------------- | ------------------------------- |
| `threshold` | 阻断阈值，**方向逐条记**                 | R5 `900`（越大越松）与孪生 `MIN_LINES=60`（越大越严）          | 与账不等即红，话术点名变松/变严 |
| `floor`     | 防静默失效的地板                         | `MIN_DUTIES`、`MIN_CHUNKS`、以及**这一格自己的** `MIN_ENTRIES` | **变小**才是变松（方向相反）    |
| `report`    | 不是松紧量（探测预算、搜索窗口、版本戳） | `PROBE_TIMEOUT_MS`、`WINDOW_MAX`、`RULE_VERSION`               | 只报不拦                        |

`report` 这一档不是让步，是让这条判据**值得被留着**：若调一个探测超时就红，下一动作一定是
有人给这格加旁路 —— 而旁路比没有判据更坏（§13.5.25 同一条理由）。方向必须逐条记：
一条通用的「数值变大 = 变松」会把 B 档五条判反，那条用例就在
`tests/check-gate-thresholds.test.ts`（变异自证：让 `isLooser` 忽略账上方向 ⇒ 恰好那条红）。

**它判四件 + 自证一件**：① 账 ⇄ 源码数值相等；② 同组必须同数（R5 与 `check-infra-file-size.cjs`
是同一把尺子的两处，只改一把 = 半边失效）；③ 判据文件里出现而账上没有的顶层数值 ⇒ 红
（不承重的就以 `kind:"report"` 入账 —— **入账这个动作本身就是那次判断**）；④ 相对主干账变松
必须带 `movedFrom` + `movedIssue`（形状 `#\d{2,}`，只验形状不查网络，同 §13.5.13 那条口径）；
⑤ 自证：账非空且每条定位得到 —— 正则写漂会让「比对了 0 条」与「全部一致」长得一模一样。

**③ 的输入面是磁盘现算的，不是从账里推的**（ISSUE #2188）：旧写法循环的是「账上点名的文件」，
于是**整份没进账的判据文件根本不进循环**，它那几个顶层数值一个字都不被判 —— 而这条判据的本职
恰恰是「新建判据那一笔要显形」。那不是假想的形状：#2157 那批新建 `check-tracked-secrets.cjs`
时，四个顶层下限是作者**自己记得**去入账的；没记得的话这一格当场也绿。现在的扫描根是磁盘上的
`scripts/check-*.cjs`（数量由脚本自己数，散文不抄），凡「含 ≥1 个顶层具名数值、而账里一条都没有」
的文件 ⇒ 红，**只报数名不报数值**（数值要在账里才对读者可见），话术与 ③ 那两条出路一致。
为什么不按「哪些文件算判据」再抄一份清单：那是第二本账，漂移形态是静默的 —— 清单少一份，
那份就永远不被扫，而账面一条红都没有（同 §13.5.4 那句「判决面由既有出处现算」）。

**「顶层具名」认 `const`，也认 `export const`**（ISSUE #2236）：一条阈值承不承重，与它会不会被
别的文件 import 无关；按**可见性**划覆盖面，等于教下一个人把阈值藏到 `export` 后面。这条也不是
假想的 —— 本仓自己先撞上：一次新增写成 `export const`，账一个字都没念它，改成非导出才进得来面。
**扫面与「按账上点名的常量取值」是两处消费，必须同一把尺子**（源码里那一处 `CONST_HEAD`）：
只放宽扫面会造出「这份文件被扫到了，但账上那条找不到」这种自相矛盾的红，只放宽取值则永远
不会新抓到东西。放宽当场新吃到两处（`run-affected-tests.mjs` 的 `SAFE_ARGV_BUDGET` /
`DEFAULT_MAX_WORKERS`），两条都以 `report` 入账 —— 它们是命令行预算与并发旋钮，不是松紧量。
**其中 `DEFAULT_MAX_WORKERS` 后来被连常数带账上那一条一起撤掉**（ISSUE #2324）：钩子档的兜底
并发改由调用点从 `ci-load.mjs` 注入，源码里不再有这么一个数 —— 留着账上那一条，
`check-gate-thresholds.cjs` 会当场报「源码里找不到该常量声明」，而那是**对的**（账与源码
必须同批），不是判据太严。撤掉后 31 条，地板 `MIN_ENTRIES = 15` 不受影响。

**执行者与档位**：D0 形态前置档（`run "判据自身的数值 ⇄ 账同批"`，纯读文本、零网络）。
换输入面之后的实测：整步 0.28~0.31s（Node 起动与 `git show origin/master:` 占大头），
其中「读文件 + 正则」那一段由 20 份抬到 61 份、5~7ms → 约 14ms —— 抬的是量级里最小那一格，
而它换来的是「新建判据那一笔当场显形」。它必须在本地、且必须
落在改阈值那一笔上 —— 放平台侧等于「红落在下一个动判据的人身上」，那正是 §13.5.5 那个镜像例外
搬回本地的同一条理由。

**它把自己也算进去**：`MIN_ENTRIES`（那条自证的下限）本身在账里。否则「把自证的下限调成 0」
就是这本账自己的盲区 —— 而那恰好是它要防的那一型。

**明确不覆盖的三块**（写在这里，不假装管住了）：`vitest.config.ts` 那一大片覆盖率门槛项由
`scripts/ci/ci-coverage-report.mjs` 从**实测**生成，再抄一份进第二本账必然脱钩（§11.7 那条棘轮
有自己的账）；写进表达式里的**内联数值**（如 `check-theme-colors.cjs` 判短写法 hex 的
`v.length <= 5`）这一格扫不到 —— 它只认顶层具名常量，把它们先提成具名常量属于改判据本身，另案处理；
**扫描根只有 `check-*.cjs`** —— `*-check.mjs` / `ship-*.mjs` / `quality-gate.mjs` 这些形状可以被账
点名（现在就有一条 `ship-poll.mjs` 的 `POLL_STALL_MAX`），被点名的那些数照样逐判核，但不会因为整份没入账而红。
这三块的「有多少处」都**不写成数**：没有任何一格会随它过期而红，那正是 §13.5.25 收掉的那一型。

#### 13.5.27 「被取消」与「真失败」在读数上分得开（ISSUE #2158 第 2 条）

**问题**：平台的看板只给一列状态，而那一列把两件**完全不同**的事写成同一个字 ——
「某一格自己跑挂了」（去查产物）与「这一跑被人为终止 / 被同一把锁上的另一跑顶掉了」
（产物一个字都没坏，重跑即可）。现场读数（`cnb-lm1-1k5h1otqt`，2026-10-22，单跑生产构建
（API 触发））：第二格 `单跑构建·同步数据库表结构` 是 `cancel`，第三格 `单跑构建·生产构建`
是 `skipped`（**0 秒，没跑**），而整条流水线的状态是 `error` —— 看板上它与「生产构建真的
失败了」长得一样。那天的三条 `api_trigger_build` 里两条是「体积拒涨」、一条是这条；混在一起
读，就会把「被取消」当成「构建坏了」去查产物。

**为什么改不了平台语义（这一条决定了出口只能是「读数」）**：被取消的那一跑**整条流水线**
都被终止了，下游格是 `skipped` 而不是「没跑成」—— 平台不会替下游格补跑一遍。于是
`.cnb.yml` 侧任何改法（加条件、调顺序、拆流水线）都改不了这件事：**被取消之后，那一跑就没有
后续了**。仓库能做的只有一件：把两件事在读数上分开，并点名「哪一格被取消、下面哪几格根本没跑」。

**落成**：一份分类 + 两个消费口。分类只有一份，在 `scripts/ci/ci-build-classify.mjs` 的
`classifyBuildOutcome()`（逐格读数优先于构建级状态），不许两处各写一套（§12.12）。
这一族现在按**变化方向**分成三份（ISSUE #2526 —— 起因是 `ci-build-readout.mjs` 顶到 900 硬闸
只剩 12 行，与 §13.6 那两条「顶到闸才发现」同一个出口）：判断在 `ci-build-classify.mjs`、
取数在 `ci-build-readout.mjs`、念成那几行在 `ci-build-print.mjs`；消费口**不用改 import**，
后两份由 `ci-build-readout.mjs` 转发出去。「取数那份还兼具念文本」这句旧话就此订正 ——
形状由 `tests/ci-build-readout.test.ts` 那条「一族读数各只有一份定义」钉着（转发清单少了名字、
或谁把哪一份又抄回原处，都会红）。两个消费口都吃同一份分类：

| 消费口                   | 入口                                                   | 答的是哪一档                                                       |
| ------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------ |
| **单跑口**（手点 / API） | `node scripts/ci/ci-build-readout.mjs --repo … --sn …` | 这一跑是哪一档；被取消时是哪一格、下面哪几格没跑、平台给的原因原话 |
| **PR 口**（`pnpm ship`） | `scripts/ship/ship-platform.mjs` 的判决那一格          | 同上一份分类；「被取消」不再被念成「CI 红」                        |

**三档与退出码**（与 `ship-core.mjs` 的 `CODE` 同一口径：0 绿、1 有事实是红的、2 没拿到测量）：

| 档       | 判据                                            | 退出码 | 下一动作         |
| -------- | ----------------------------------------------- | ------ | ---------------- |
| 绿       | 没有红格、没有取消格，构建级状态是 `success`    | 0      | 用它             |
| 真失败   | 有格子 `error` / `failed`                       | 1      | 去查产物与那一格 |
| 被取消   | 有格子 `cancel` / `cancelled`（或流水线级取消） | 2      | 重跑这一格       |
| 没有结论 | 还在跑 / 读数形状不认识                         | 2      | 等一等再看       |

⚠️ **「被取消」落在 2 那一档而不是 1**：那一跑**没有结论**，说它「红」就是替平台编了一个
不存在的产物问题。`pnpm ship` 那一侧因此把「被取消」从 `red` 里分出来（第三种形状），
且合并那一格照旧只在 `green` 时才放行。

**判据顺序（有理由，不是随手排的）**：① 任何一格**真失败** ⇒ 真失败 —— 真红的那格永远
是最该被看见的那一件，即便同一跑里还有别的格被取消；② 否则任何一格**被取消** ⇒ 被取消；
③ 否则看构建级状态 —— 那是**兜底**，只在没有逐格读数时用。逐格读数在
`get-build-status -v` 的 `data.pipelinesStatus[*].stages[]` 里（实测三份构建的形状一致），
但它**可能缺席** —— 缺席时**不许**当成「没出问题」（§13.6.4.1）。

**它刻意不做的事**：

- **不重跑、不代劳**：下一动作是「重跑这一格」，那件事在人。
- **不判产物好坏**：那一格真红了才知道；「被取消」这一档一个字都不提产物。
- **不猜仓库名**：`--repo` 缺省时从 git 远端推（单一远端用它；多个远端优先 `origin`；
  推不出就要 `--repo`）—— 猜错的代价是把读数挂到别的仓库上。
- **不念平台自带那几格**（`Prepare` / `End` / `DebugDetection` / `BeforeEnd`）：它们不是本仓
  配置的格，念它们只会把读数变成噪声；而若平台改了 id 形状（一个 `stage-N` 都匹配不上），
  判据退回「全收」，宁可多念几行也不把证据一起丢掉。

##### 13.5.27.1 那一档**读漏了一半**：一格都没跑到的那一形被判成了真失败（ISSUE #2406）

上面那张表落地后 `cancel` 与 `failed` 在**有格 `cancel`** 的那一形上分开了，
而 2026-10-26 的现场证明还有另一半完全没被覆盖：

```
Error reading `git config`: ... exit status 0xc0000142
Pipeline prepare error: Pipeline was stoped，Pipeline: cnb-jpf-1k5qok15v-001 got lock:
  moon-read/comfy-app-t3-push. The current pipeline is terminated
```

`cnb-9qi-1k5qojle1` / `cnb-qta-1k5ptts6m` 两条 `push` 构建连着被同一把锁顶掉，
`get-build-status -v` 读回来是这样：构建级 `data.status = error`、流水线 `status = cancel`、
**`Prepare` 格 `status = error`**（`12855ms` / `10325ms`）、`stage-0 合并形态复核` 是
`skipped`（`0ms`，没跑）、`End` 反而 `success`。

三件叠在一起，判据就**判错了方向**：

1. `classifyStages()` 只收 `stage-N` —— `Prepare` 被当成「平台自带的噪声」丢掉，
   而这一跑里它是**唯一**有读数的格；
2. `stage-0` 是 `skipped` ⇒ `cancelled` 集合也是空的；
3. 流水线级 `cancel` 的兜底被写在「有格被取消」之后，而它那一条恰好
   `cancelled.length === 0` 也进不去 ⇒ 一路落到构建级 `error` ⇒ **`failed`**。

于是「被取消」被念成「去查产物」，那条路上没有产物可查。同一个漏读还顺着
`ci-pr-failure-issue.mjs` / `ci-daily-failure-issue.mjs` 变成**写一张红单**
（那两处的 `cancelled ⇒ 不立案` 判据一行没错，缺的是判对）。

**根因有两处，第二处才是关键**：

- **格口径**：`prepare` 必须算「工作格」。它不是噪声 —— 全量 clone 在它里面跑，
  而「一格都没跑到」时它是唯一的证人。`end` / `beforeEnd` / `debugDetection` 仍不认。
- **原话不在那一层**：`get-build-status -v` 的 `stages[]` **没有 `error` 这一栏**
  （实测那一格只有 `status/duration/name/id`），而「被顶掉」与「真失败」的分界就在那句话上。
  同一格用 `get-build-stage -v` 取回来才带 `error`：

  | 构建                | 格                     | `status` | `get-build-stage -v` 的 `data.error`                                                                        |
  | ------------------- | ---------------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
  | `cnb-9qi-1k5qojle1` | `prepare`              | error    | `Pipeline was stoped，Pipeline: cnb-jpf-1k5qok15v-001 got lock: …-push. The current pipeline is terminated` |
  | `cnb-4hp-1k5pkjjhe` | `stage-6 提交声明核对` | cancel   | `The pipeline has been manually terminated or terminated by another pipeline.`                              |
  | `cnb-ico-1k5r2letb` | `stage-9 受影响用例`   | error    | `任务执行失败，返回码：1, signal: -1`                                                                       |

  前两行是**被终止**（第三行不是）—— 而前两行里只有第一行需要靠原话才分得出来
  （`cancel` 那一行的状态自己就说了；`prepare` 那种格平台只记 `error`）。

**落成四件**（判定仍只有一份实现）：

- `classifyStages()` 的工作格口径 = `stage-N` ∪ `prepare`，且**分池按原话判**
  （格状态是 `error` 但原话是被终止的，进 `cancelled` 而不是 `failed`）；
- `cancelledCause()` 是「这一格属于哪一边」的唯一实现，返回
  `{kind, reason, holder, sn}` —— `holder` / `sn` 是抢锁那一跑（`pipelineSn()` 把
  `cnb-jpf-1k5qok15v-001` 收成 `cnb-jpf-1k5qok15v`），认不出就 `null`，**不猜**；
- `enrichStageErrors()`：分类之前只对**非绿非 skipped** 的那几格补取原话（上限三格），
  返回新对象、**不改入参** —— 「只读平台原值」那条纪律在执行面上也成立；
- `outcome.reasons` 把「哪一格 / 哪条流水线 / 构建级」被终止逐条念出来，
  `formatOutcome()` 先念原因再念「下一动作」。

**边界照旧**：退码 `被取消 = 2`（没有结论），不是 `1`；平台状态词本身
（`data.status=error` 而流水线 `cancel`）改不了，那是平台语义；「谁抢到锁谁留下」
这件事也不在本节的量程里（`push` 那一把已改成排队，见 §13.5.3.10，但先到的那一跑
仍然会被终止 —— 那是平台对 `lock` 的实现，不是 `.cnb.yml` 能改的）。

**判据**：`tests/ci-build-readout.test.ts` 的 `cancelledCause` / `enrichStageErrors` /
「现场那一形」三组，样本照真机两份读数抄（`get-build-status` 那份**没有** `error`、
`get-build-stage` 那份**有**），反向样本是「真失败那条原话 ⇒ 仍然 `failed`」与
「没补原话时不许被念成绿」。

#### 13.5.28 登记面 ⇄ 执行面：两次搬动方向相反，在中间对穿（2026-10-22）

**症状**：`docs/api/**` 与源脱节了 32 份（落后 / 缺失 17 / 多余 1 三类都报）。本地
`node scripts/gates/check-docs-api.cjs --check` **退 1**，墙钟 **491.2s** —— 而这条判据
本该在每次 PR 上把这件事挡下来。

**根因不是「判据写错了」，是两次搬动在中间对穿**：

| 日期      | 提交       | 事件                                                                      |
| --------- | ---------- | ------------------------------------------------------------------------- |
| 10-05     | `0d96163d` | `check-docs-api.cjs` 的 `run` 步骤行**加进**钩子（ISSUE #1329 收尾）      |
| 10-16     | `8d0d0b23` | ISSUE #1975：三条「文档面」判据**从钩子里撤掉**（理由：「挪到平台侧」）   |
| 10-19     | `0bd29fc3` | 复合执行者 `重档静态判据` 建起来（**执行面 = 钩子注册表**）               |
| **10-20** | `0c6c8897` | `.cnb.yml` 里那几格的原文**注释掉**（理由：「收进聚合档」）⇒ 平台侧也没了 |

（`覆盖率上报` 从来没进过钩子 —— 它是 10-19 才被收进条目表的，而条目表不执行任何东西。）

钩子说「我搬去平台了」，平台说「我收进聚合档了」，而**聚合档只认钩子**。落空的四条：
`生成态文档与源同步` / `API 文档生成与自检` / `文档引用与权威源一致` / `覆盖率上报`
—— 从 2026-10-20 起，它们**一个执行者都没有**。

**为什么两张登记表互核没抓住**：它们互核的是「表 ⇄ 表」
（`tests/ci-autofix-duties.test.ts` 拿登记表对聚合档条目表、
`tests/ci-incremental-gates.test.ts` 拿登记表对 `.cnb.yml` 的 `ifModify`）——
两边都绿，因为**表上写着它们在**。缺的是第三对：**登记面 ⇄ 执行面**
（「表上写着」与「有人真跑」是两件事）。

**处置三件**：

1. **四条恢复成各自的活 stage**（`生成态文档与源同步` / `API 文档生成与自检` /
   `文档引用与权威源一致` / `覆盖率上报`）。前两条各带 `ifModify`：
   `API 文档生成与自检` 的面 = `check-docs-api.cjs` 自己的 `INPUT_GLOBS`
   （**上界**形态）**+ 产物面 `docs/api/**`**（⚠️ **2026-10-23 起产物面已从面里去掉**
   —— 产物不再进 git，见 §13.5.5.1）；`生成态文档与源同步` 的面 = `docs/**`
   （源 `SCOPED_DOCS` 与产物 `docs/generated/**` 同在它下面 —— 这一格连同它的
   `ifModify` 登记已随 #3586 退役，所以现在 `INCREMENTAL_GATES` 是一张空表）。
   `文档引用与权威源一致` **不挂** `ifModify`（它判的是全库文档里的引用与权威源，
   域不是某几个目录，收窄成任何子集都是漏判；而它自己只要 0.42s）。
2. **复合执行者的成员表收成真相**：只剩钩子里真有的那几条，而这一格**先自证、后跑** ——
   表里每一条的 `argv` 必须逐字出现在钩子的步骤行里，对不上就判红、什么都不跑
   （`scripts/ci/ci-heavy-gates.mjs` 的 `heavyGateRegistryProblems()`）。
   ⇒ 「把这一步摘掉而表上还留着」从此当场红，那正是 2026-10-20 的动作。
3. **逐条墙钟进读数**：这一格此前只打「ok / 红」，**没有任何计时**（文件头承诺过
   「每条的墙钟」，代码里没有）。48.3s 的 53 条只有总数没有分布 ⇒ 无从判断该优化谁。
   现在每条带毫秒、末尾带合计。

**三条从此写死的口径**：

- **需要收窄的判据自己占一格**。平台的 `ifModify` 是**按整格**算的，而复合执行者
  一条都不许挂（格内扫描面不同的判据一起静默放行 —— §13.5.18 / §13.5.22）。
  ⇒ 「按条目判扫描面」在平台侧的唯一实现形状是**一格一条**。
- **触发面不手抄**：从判据自己的声明层取（`check-docs-api.cjs` 的 `INPUT_GLOBS`、
  `doc-facts.cjs` 的 `SCOPED_DOCS`），登记表与配置逐字对齐（§13.5.18 的双向同源）。
  手抄一份就是第二份会漂的副本，而漂的方向恰好是「新增一篇文档忘了加进收窄面」。
- **复合执行者不是「收窄的借口」**：它治的是「每格各付一次 job 开销」，
  不是「让判据从有执行者变成没执行者」。**先问「这一格真会跑它吗」，再问「它贵不贵」。**

#### 13.5.29 判据之间说同一件事：一条判决一行，三态分明（ISSUE #2506 / #2507）

**症状**（业主原话）：「ci 相关的日志格式统一化，用可读性最强的方式，现在一个脚本一个样。」

**当场读数** —— 同一次 PR 上，被平台「重档静态判据」那一格逐个转述的判据，结论行各写各的：

```text
[重档] 1/3 ok 地基层零消费导出(硬闸)（162ms）
        ✓ 无零消费导出(§12.16;扫描 214 个模块)
[重档] 3/3 ok CP936 字形登记（…）（1834ms）
        [cp936-glyph] 扫描面 1517 个文件：没有「CP936 编不出来且没登记」的字符
[重档] 合计 3 条：红 0、…；墙钟合计 2997ms
```

四种形状（`✓ …` / `[xx] OK` / `[xx] 扫描 N 个文件：没有…` / `[重档] … ok …`）说同一件事。
**比「不好看」更贵的是第二层**：`生成态文档与源同步` 那一跑打
`[doc-mirror] 暂存区是空的 ⇒ 这一批没有要判的东西` 并退 0，跑批那边只能看见 `ok` ——
**「我判了，是干净的」与「我没有判」在屏幕上逐字同形**。这与 §13.5.20 / §13.5.25
反复钉的「判据在场 ≠ 判据在跑」是同一个病，只是它长在**措辞**上。

**落成：`scripts/ci/ci-log.mjs` 是这一层的唯一出口**。三个动词，对应三态：

| 动词                      | 什么时候用                          | 打出来的那一行                                                      |
| ------------------------- | ----------------------------------- | ------------------------------------------------------------------- |
| `gatePass(name, 读数)`    | 判过了，且干净                      | `[ok] 函数长度 · src/**（超过 300 行 0 个）`                        |
| `gateSkip(name, 原因)`    | **没有判**（暂存区空 / 按面不适用） | `[skip] 生成态文档与源同步（暂存区是空的 …）`                       |
| `gateFail(name, 证据, …)` | 判出问题                            | `[红] 跨文件重复块 · src/**（命中 2 条）` + `→ 下一动作` + 逐条证据 |

四件**结构性**的事，逐条都有理由：

- **三态不是两态**。这与仓库既有的退出码三态（`0` 绿 / `1` 红 / `2` 没跑起来，
  §13.6.2 的 `inconclusive`、`premerge-check.mjs`、`ci-heavy-gates.mjs`）**同一口径**的内部版：
  「没判」必须有自己的名字，否则它只能借「绿」的位置站着。
- **降级是自动的**。判据的读数里出现「暂存区是空的 / 没有要判的东西 / 按面未触及」这类
  **固定说法**时，`gatePass()` 自己降成 `skip`（`SKIP_MARKERS`）。为什么不让判据自己记着打
  哪一档：那就把「说对」押在每个人每次的记性上，而这类漂移是静默的。词表与判据里的措辞
  是同一件事 —— 新增说法时**先改判据的措辞，再把新说法加进表**。
- **没有证据就不打红**。`gateFail` 收到空清单时一条都不打并回 `ok` —— 反过来就是屏幕上出现
  一条「命中 0 条」的红，读的人第一动作是去找那 0 条在哪。调用点该做的是「先判，再打」。
- **前缀只用 ASCII + CP936 有字形的符号**。`[ok]` / `[skip]` / `[红]`、`·`（U+00B7）、
  `→`（U+2192）都在 CP936 里（`scripts/ci/ci-cp936-glyphs.mjs` 那张表说了算）；颜色不参与可读性
  （平台日志页与本地终端对 ANSI 的处理不一致，而 `ci-cp936-exit.mjs` 那一跳会让颜色码变成乱码
  字节 —— 结构和措辞才是可读性）。

**红那一档的三件事**（都是从前各写各的、现在收成一处）：

1. **`→ 下一动作`** 紧跟在判决行下面（缩 6 格）：判据不只要说「哪里错了」，还要说「下一步做什么」；
2. **证据缩 4 格**，与判决的前缀列对齐 —— 一眼看出「哪一行是判决、哪几行是证据」；
3. **截断必须报数**：`max` 之外的证据打 `…另有 N 条未展开（共 M 条）`。省略不许静默。

**跑批那一格（`ci-heavy-gates.mjs`）不再自己拼标签**。它现在按三态打印，且多认一档：
判据退 0、也打了字、而**它自己说的是「这一轮没判」** ⇒ `[skip]`（与「一个字都没说」的
`notJudged` 分开 —— 那一档退 `2`，这一档不算没结论）。绿步的读数取判据的**最后一行非空行**、
压到 90 字（超了写「又 N 字」），红步的取法从「猜哪一行是结论」改成**按位置**（头 5 行 +
尾 15 行，中间报数）—— 理由记录在那个文件的头注里（ISSUE #2367 的现场：红行是一句
普普通通的 `[deps-freshness] 有漂移`，任何词表都不会命中它）。

**同一层还收口了三处「同一件事的第二种说法」**：

| 入口                 | 从前                                                        | 现在                                                        |
| -------------------- | ----------------------------------------------------------- | ----------------------------------------------------------- |
| `quality-gate.mjs`   | `==> 标题` + `  [OK] … passed` / `  [FAIL] … failed (exit)` | 同一套三态出口；末尾 `[ok]/[红] 一键门禁（N 档…）`          |
| `quality-gate.ps1`   | 同上的 PowerShell 版 + `[FAIL][GATE-NOEXEC]`                | 逐字同形的 `[ok]` / `[skip]`（没跑起来）/ `[红]`            |
| `premerge-check.mjs` | `[premerge] ── 段名：绿\|红\|没跑起来`                      | 段判走三态出口，三档与它自己的退出码逐字同口径              |
| `base-check.mjs`     | `  · 绿/红  <label>（本检出 x / 基线 y）`                   | 逐条判决走出口；**`[base-check] 结论：<verdict>` 一字未动** |

⚠️ **`base-check.mjs` 那一行结论是对外契约**：`premerge-check.mjs` 的 `lastSummary()` 按
`[base-check] 结论：` 这一行的前缀读回五态词（`tests/premerge-check.test.ts` 钉着）。
所以那里**新增**的是同一屏上那行判决，旧结论行原样留着 —— 两处说的是同一件事，
读者不必在两种形状之间翻译。这一条也是**改这一层时必须先查的**：任何被别的脚本按行读的
结论行，都不是排版。

**判据**：`tests/ci-log.test.ts`（三态前缀互不相同 / 降级是自动的 / 截断报数 / 空证据不打红）
与 `tests/quality-gate-ps-precheck.test.ts`（两个宿主的措辞逐字同形，「没跑起来」不再与
「跑了且失败」共用前缀）。**它不判**「命令行的措辞好不好看」，只判三态分得开、
省略被读出来 —— 措辞是判断，判据只管形态。

#### 13.5.29.1 后半句：颜色、色带与收尾清单（同一张单的第二轮）

三态让「没判」与「判过了」分得开，但**一屏十几条判决全是同一种灰**时，眼睛仍要先读字才能
知道哪一条是红的。业主那条单的后半句就是这件事（「现在颜色有些单一…还有什么手段能提高可读性
都用上」）。这一轮给同一层补三样，**都在 `scripts/ci/ci-log.mjs` 里，只有一处口径**：

| 手段       | 形态                                                        | 治的是什么                                     |
| ---------- | ----------------------------------------------------------- | ---------------------------------------------- |
| 三态配色   | `[ok]` 绿 / `[skip]` 灰 / `[红]` **亮红加粗**（`1;31`）     | 滚动时靠「重量」而不是色相认出那一条要动手的   |
| 左侧色带   | 每行前面一条 `▌`（U+258C），色同三态                        | 一条判决 + 它的证据在视觉上是一块；不压平缩进  |
| 收尾清单   | `[红] 合计 12 条：判过 9、没判 2、红 1` + 红 / 没判逐条点名 | 一屏几十条之后，「这一轮要不要停下来看」       |
| 逐行认标签 | `colorizeLine()`：判据自己的 `[info]` / `[x] OK` 也带上颜色 | 过程读数与结论行不再整片同色（#2506 的那张图） |

四条**边界**，缺一条这一层就会变成「本地好看、平台一堆乱码」：

- **色号只取 ASCII 那一段**（SGR 序列本身是纯 ASCII）。`ci-cp936-exit.mjs` 把每个字节按 936
  重发，而 ASCII 在 936 里**逐字节等价** ⇒ 色号原样穿过转码，不会被改写成问号。色带用的
  `▌`（U+258C）CP936 有字形（`check-cp936-glyphs.cjs` 覆盖 `scripts/**`，本文件也在扫面内）。
- **`NO_COLOR` / 非 TTY 一律不着色**（`colorEnabled()`）。被重定向、被别的脚本抓输出时拿到的
  仍是那行干净文本 —— `ci-heavy-gates.mjs` 读回判据结论靠的是**子进程的管道**（那一路天然
  非 TTY），色号进了那份文本，它的 90 字压缩与「按行判是不是 skip」两件事都会算错。
- **颜色是附加，不是判决**：`renderVerdict()` 等仍是纯函数，着色只发生在出口 `emit()` 里；
  删光所有 SGR 序列必须逐字等于不着色的那一份（`tests/ci-log.test.ts` 判这条）。
- **色带不沿用上一行的颜色**：混进日志的第三方输出（vitest / oxfmt / PowerShell）本来就不该
  被染成上一条判决的颜色 —— 那会让人以为它是那段证据的一部分。

⚠️ 但**「调用方给了 `out`」不等于「要抓文本」**（ISSUE #2748）。那条短路曾把只是
「换个写法往 stdout 写」的转述型跑批一起短路：`ci-heavy-gates.mjs` 把每条判决转交给
`gatePass` / `gateSkip` / `gateFail` 时都带着自己的 `out`，于是聚合档那一屏里十五条
`[ok]` 与四条 `[skip]` 逐字同灰，颜色层在它那一格**从不生效**（现场：build
`cnb-j9g-1k64gcftk` 的 stage-27 —— 唯一显红的那条，靠的是被转述的那份子进程自己带出的
ANSI）。现在上色与色带的**合成点**收成 `paintLine()` 一处：`emit()` 的默认出口走它，
聚合档在「真的往 stdout 写」那一档也走它；**注入 `io.log` 的那一路与 `--json` 那一档
仍拿干净行**（前者是用例与抓文本的调用方，后者整屏机器可读）。合计行自己不带三态前缀，
故显式按 `renderTally()` 的同一口径取色（红 > 没判 > 判过），不留第二份「什么时候算红」。

⚠️ 但**上面那条「非 TTY 不着色」的边界盖不住平台那一屏**（ISSUE #2755，#2748 的下一跳）。
业主看的那一屏是**平台的日志页**，而 #2748 合上去之后的绿跑读数：build
`cnb-gig-1k65nb59l` 的 stage-27 正文 64 行里**只有 2 行带 ANSI**，那两行还是平台自己的
`Runner` / `Finished` 前缀 —— 我们那一层的 `[ok]` / `[skip]` 一个字都没上色。原因是平台
stage 的 stdout 不是 TTY；而同一份正文里那枚绿色的 `Runner` 证明**查看器是渲染色号的**。
于是那一格落在边界两个判据之外：它既不是 TTY，也没有人在按字节解析它，它是「一块会渲染
色号的屏幕」。

出路是给这一格一枚**只被本层认**的旗标：`.cnb.yml` 流水线级 env 里的 `COMFYAPP_CI_COLOR`，
由 `colorEnabled()` 在 `NO_COLOR` 之后、TTY 之前认（`0` 与空串按关算）。**为什么不用
`FORCE_COLOR` 顶这一格** —— 那枚是全生态共识旗标，chalk / picocolors / oxfmt 的 anstyle
都读它，一旦挂上，被聚合档**捕获后解析**的那份子进程输出会开始带色号，而 `lastLine()` /
`looksSkipped()` / 90 字压缩三处都会把色号算进内容：正是上面那条边界写明的后果。
回归：`tests/ci-log.test.ts` 判那枚旗标的四条次序（`NO_COLOR` 仍一票否决），
`tests/ci-heavy-gates.test.ts` 判**端到端那一形** —— 它起子进程时 stdout 是管道（非 TTY），
与平台同拓扑，且刻意从环境里摘掉 `FORCE_COLOR`，免得开发机上恰好有它时这条为错误的理由通过。

`API 文档生成与自检` 这一格是本轮的标本（业主给的那张图就是它）：`[info]` 从前是裸
`console.log`，与「通过」同一种灰；现在中间读数走 `[info]`（带色），三种结论走
`gateSkip`（按面未触及）/ `gateFail`（typedoc 生成失败、产物不可用）/ `gatePass`（生成并自检通过）。

#### 13.5.33 2026-11-05 薄化：CNB PR 档只留「平台读数 + 判决链」

**改的是执行者，不是判据。** CNB PR 档（`.cnb.yml` 的 `质量门禁`）此前和
`.github/workflows/pr-gate.yml` 同时在同一个 PR 事件上跑同一批静态判据 —— 同一份结论算两遍，
而 PR 档的墙钟正是这台自托管节点最紧的共享资源（§13.5.21）。薄化后两边分工成一句话：
**GA 判「这次改动的代码行不行」，CNB 判「这台节点此刻能不能跑、以及 GA 那边到底判成了什么」。**

CNB PR 档保留的两类（它们**不在** GA 覆盖面上，摘了就没有执行者）：

| 类       | 格                                                                             | 为什么只能在这边                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 平台读数 | `镜像身份` / `工作区复用读数` / `缓存槽读数` / `环境前提`                      | 问的都是**这台节点**的事实（runner 身份、工作区复用路径、pnpm 槽根、工具链在不在）；GA 的 runner 是另一台机器，读数在那里没有对象                     |
| 判决链   | `GitHub 镜像同步` → `GitHub 判决回读` → `日志分块 1/3…3/3` → `GitHub 判决判定` | 镜像仓派发由这边做；GA 的结论必须**回读**才进本跑的退码（**这是 2026-11-05 当时的快照**：五格已停用、镜像格已挪到平台池，见 §13.5.33.1 / §13.5.33.2） |

撤出的 24 格与它们现在的执行者（与 `.gates` 顶部那段同表，任一处改必须同批改另一处）：

| 撤出格                                                                                                                                                                                                                                                                             | 现在的执行者                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `分支守卫` / `提交声明核对` / `同步数据库表结构` / `类型检查`                                                                                                                                                                                                                      | `pr-gate.yml` 各自的同名 job                                                      |
| `标题行让位` / `文件结构硬规则` / `跨平台动作对照` / `import 别名统一` / `ComfyUI 端口口径` / `内联样式注入` / `跨文件重复块` / `函数长度 TS` / `函数长度 Rust` / `模块循环依赖` / `端口推导跨语言一致性` / `CHANGELOG 碎片` / `主题色扫描` / `UI/逻辑分离` / `lib Node-only 声明` | `pr-gate.yml` 的 `静态判据` job（同一条命令、逐格 step）                          |
| `oxfmt 格式`                                                                                                                                                                                                                                                                       | `pr-gate.yml` 的 `oxfmt 格式` step（`check-format.cjs --changed`，无 `ifModify`） |
| `重档静态判据`（含 `格式化提交分离` / `零消费导出`）                                                                                                                                                                                                                               | `pr-gate.yml` 的 `重档静态判据` job（`ci-heavy-gates.mjs`）                       |
| `Install dependencies`                                                                                                                                                                                                                                                             | 各 job 自己的 `安装依赖` step；PR 档此后没有吃 `node_modules` 的格                |

**判决链的三条语义**（都已在 `.cnb.yml` 落地，退码归属不许混）：

1. `GitHub 镜像同步` **承重**：推不出去/派发失败即退非零。理由是「推不出去 = 这跑没判过 =
   不许合」（#3051 期望第 3 条）；它的三态原值照旧打在正文里，出勤读数仍从正文认
   （§13.5.23 的 `check:mirror-attendance` 那一档），不按 `status` 判。
   ⚠️ **这条是当时的口径**：ISSUE #3418 起该格从自托管主列停用，推送与派发整个挪到
   平台池那条流水线（§13.5.33.2）。「承重」转由 `GA 回调结论回读` 的 fail-closed 承担。
2. `GitHub 判决回读` 带 `--decision-out <文件>`，**退码恒 0**：它只取数与落盘（run / job /
   step / 注解 / 失败窗口），判定交给最后一格 —— 中间格红了会把后面的格整片 `skipped`，
   而「取不到判决」与「判决是红」必须分开念。
3. `GitHub 判决判定` **承重**：读那份 decision 文件，读不到 ⇒ `exit 2`（没判过 ≠ 判过）。
   取不到日志**不改变**三态与退码 —— 日志是证据，不是判决。

**日志通道为什么不是附件**：`cnbcool/attachments` 这类插件格要 Docker，而自托管节点没开
（实测 build `cnb-l4r-1k6lcffnv`：0s 红，原文 `Runner does not enable Docker.`）。现在走的是
**压缩 + 分块打印**：只取失败 job 的日志 → gzip → base64 → 按 CNB 单 stage 102400 字节上限
切块，每块带 `chunk i/N` 与校验和，三块约 300 KB（30 MB 原始日志 gzip 后通常几 MB，
base64 再 ×1.33）。附件 stage 已删除，**不留一个每次都红的格**。

**恢复动作是两处同批**：把某一格从 GA 搬回 CNB，要同时删 `pr-gate.yml` 的 step、把 stage
加回 `.gates`、把名字加回 `COMFYAPP_CI_GATES`；`tests/no-platform-ci-config.test.ts` 的总账
（`GATE_TIER_LEDGER`）会当场点名只改一边的形态。

##### 13.5.33.1 2026-11-08 转正：老轮询主列退场，判决链改站内读回调 status（ISSUE #3378）

**改的是执行者，不是判据，也不是承重锚。** §13.5.33 留下的判决链是「CNB 出站轮询
GitHub Actions conclusion（45m）→ 日志分块 ×3 → `GitHub 判决判定` 折退码」。
自托管机到 `github.com` 的出网间歇不通（本单从头的痛点），而托管机稳 ——
于是把「CNB 出站去拉」换成「GA 入站推送 + CNB 站内读」。

**双写先说清**：骨架落地时 GA 收尾 job 是 `if: always()`、无开关，secret 修好
之后每个 PR 都真写一条 `cnb/api_trigger_ga_verdict/*` 进 `commit-statuses`、
参与聚合；而老轮询主列仍在承重。两套独立判决各占一条 context、全绿才绿 ——
这不是「休眠」，是外部条件变了之后腿自己醒了。本转正把它收成**一个数据源、
两个读数**，双写消失。

**逐笔对账（与 §13.5.33 撤 24 格同形，五处同批）**：

| 面                              | 动作                                                                                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COMFYAPP_CI_GATES`             | 撤 `GitHub 判决回读` / `日志分块 1/3..3/3` / `GitHub 判决判定` 五格，加 `GA 回调结论回读`                                                            |
| `COMFYAPP_CI_DISABLED_GATES`    | 五格登记为**停用**（停用 ≠ 删除，原文按注释形态留在 `.gates`，恢复动作照旧「取消注释 → 挪回 GATES → 从停用清单删」）                                 |
| `.gates`                        | 五格真身转注释形态；新增一格 `GA 回调结论回读` 点 `scripts/ci/ci-ga-verdict-readout.mjs`                                                             |
| `GATE_TIER_LEDGER`              | 五格进 `retired` 段并逐项写明「现在谁跑」；新格进 `PR` 段；`慢 stage 的 timeout 预算` 与两份顺序锚用例（`ci-env-probe` / `ci-image-identity`）同批改 |
| `pr-gate.yml` / `.cnb.yml` 注释 | 收尾 job 与 `api_trigger_ga_verdict` 段从「骨架·休眠」改成转正事实；占位写者（`GA_ROLE=placeholder`）退役                                            |

**新格的三态（fail-closed）**：`GA 回调结论回读` 读
`GET /{repo}/-/pulls/{n}/commit-statuses`（api.cnb.cool，站内，与镜像格
`get-pull` 回读同族、同一枚平台注入 `CNB_TOKEN`），只认
`cnb/api_trigger_ga_verdict/*` 这条 context 的终态 —— success ⇒ 0、
failure/error ⇒ 1、pending / 缺席 / 未知词 / 到 70m 预算仍没终态 ⇒ 2。
预算对齐 **GA 的最坏路径**（#3593）：最重 job `heavy-gates` 顶层 60m + 收尾回调
job 5m + 派发/排队余量 5m ⇒ 70m；不变式由 `tests/ci-ga-verdict-readout.test.ts`
现算 `pr-gate.yml` 的 job 预算钉住，`.cnb.yml` 的 stage 外框（75m）再包住它 ——
单独改任何一处都会当场红。2 与 1 一样折成 `pull_request` build 的退码，**保护分支与 `ship` 仍认这条
build**（§13.6「PR 跑绿才合并」的承重锚一个字没换）。

**归属归户：一条 context 集合不等于「本跑的判决」（ISSUE #6240）**。上面的
「只认 `cnb/api_trigger_ga_verdict/*` + 后写覆盖前写」漏了一件事：`pulls/{n}/commit-statuses`
是**按 sha 分会话**的，而本 PR 的预合并 sha 集合里可能还躺着**另一笔**回调 ——
#6237 现场（2026-12-07）：`sha=3a9b4242` 上那条 `conclusion=failure` 属于更早的时刻，
本跑自己的 `pull_request` build 被 `cancel-in-progress` 换代，于是整条回读链在这一段
窗口里把**别人的红读成了本 PR 的判决**（`--diagnose` 也只看得见那一格），而同一张 PR
的评论里 `GA_LOG_RELAY_V1 run=47785554037 sha=6eae4fa7` 明写本分支 GA 已判绿。

**归属链有两环，缺一不可**（实测 `list-pull-commit-statuses` 的 status 项**不带 `sha`
字段**，只有 `state` / `context` / `description` / `target_url` 与时间戳）：

| 环                                 | 从哪读                                                                          | 得到什么                                              |
| ---------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------- |
| ① `snOfTargetUrl()`                | status 项的 `target_url`（就是那笔回调 build 的日志页 `…/build/logs/<sn>#001`） | 构建号                                                |
| ② `readCallbackOwners()`           | `build get-build-logs --event api_trigger_ga_verdict`（翻页，认出 sn → `sha`）  | **那笔回调绑的预合并 sha**                            |
| ③ **按本跑 sha 定向枚举**（#6437） | `build get-build-logs --sha <本跑预合并 sha> --event api_trigger_ga_verdict`    | 本跑那一笔回调自己（带 `title` 里自报的 `(#<PR号>)`） |

③ 是**唯一不以 `target_url` 起头的一环**，也是 #6437 现场唯一能走通的一环：平台那份
`GET /pulls/{n}/commit-statuses` 的应答里 `target_url` **不是必有的**（#6436 那几条一个都
没有），①②两环于是连输入都取不到，「一笔都问不出去」⇒ 本跑自己那笔真判决被念成
「没判过」。回调 build 自己绑着本跑的预合并 sha，按它问一次就够，既不要那个链接、也不要
列表翻页在 PR 档上拿不到的读权（`repo-cnb-history:r`，#3491）。

这一环按本跑 sha **收窄过**，命中的本来就是本跑的：即使它自报了别的号（`title` 里那串
`(#N)` 是 PR 标题自带的指代，不等于「它属于哪张 PR」），也**不许**因此掉出归属表 ——
掉了就退回「证据缺席 ⇒ 照旧入账」，一串别人的号反而变成折红的理由。收窄在前、认亲在后。

有了 ② 才有 `belongsToOtherRun()`：**这条 status 对应的回调 build 绑的 sha ≠ 本跑的
预合并 sha（`CNB_PULL_REQUEST_MERGE_SHA`）⇒ 不入账**。不入账与「没有」在判决上是同一档 ——
本跑一份没有就继续等、到预算即 2，**不是 1**（别人的红没有资格替本 PR 下判决），
也不打「错误日志怎么取」那句判红提示。

三条边界：**证据取不到就不作恶**（本跑 sha 缺席 / 那笔 build 没 sha / 构建列表读不到 ⇒
照旧入账，与改动前逐字同形）；**只读**（不发写请求、不改三态退码的含义）；**认过就缓存**
（每 10s 一眼，不该每眼翻三页构建列表）。

同一跑里仍是**后写覆盖前写**，但「同一跑」按流水线 id 判：换了代（`cancel-in-progress`
之后）时旧代那条可能比新代晚写，跨代比时间会把新代的绿被旧代的红翻掉，所以换了代就
**先到者为准**。

**「下一动作」只认还走得通的那一条（ISSUE #6538）**：归属链三环（`--sn` 定向查 /
按本跑 sha 定向枚举 / `--event` 翻页）**共用** `get-build-logs` 与同一枚
`repo-cnb-history:r`。所以判「下一动作」时有两句话不许再说：

- **「补读权」** —— `repo-cnb-history:r` 是 **CNB 侧**的令牌 scope（说的是 CNB 给 PR 事件那次构建注入的
  `CNB_TOKEN`，与 GA 无关；GA 只是结论的另一侧），而那枚读权在 PR 事件上**没有开关可改**
  （#2551 §13.10.16 的实测表 + 官方 `build-in-env.md` §CNB_TOKEN「权限按事件可信度分档」），印成下一动作 = 把人指向
  一条走不通的路；
- **「派发侧把预合并 sha 送进 `env`（`GA_CALLBACK_SHA`）」** —— 它**早就在送**
  （`ci-ga-verdict-callback.mjs` 的 `SHA_ENV_KEY`）、回读侧按它枚举**也早在跑**（三环之三，
  `.cnb.yml` 递 `--sha`）。那枚 sha 解决的是「问什么」（不再依赖 status 项的 `target_url`
  起头），**不解决「问得出去」**——枚举那一问与另两环是同一个 403。

两条出口（`ownersDeniedLines()` 的 403 那一档、`unverifiedLines()` 的「问过没答 / 没问过」
那一档）**是同一件事的两半**，话术必须同口径：#6452 / #6476 那一轮只改了前者，后者留在
#6437 之前的旧口径上（#6538 收掉）。判据与退码一个字不改 —— 两档都是 `2`（fail-closed 拦合）。

回调 build 自己那一侧同批补一行日志身份读数（`target_check=bound|other-sha`）：
`GA_CALLBACK_SHA` 与 `CNB_PULL_REQUEST_MERGE_SHA` 不同时明写 `other-sha` —— 但实测
回调 build 上 `CNB_PULL_REQUEST_MERGE_SHA` 为空（`target=unbound`），所以**归属只能靠
①②这条链**，不能指望那行日志替它作证。那行只加日志，三态与 `GA_VERDICT` 折叠一字未动。

**归属链第一环读的是「定向查」不是列表**（ISSUE #6218）：`readCallbackOwners()` 拿到 sn 之后
先按构建号问一笔（`build get-build-logs --sn <构建号>`，应答就一条记录、字段与列表档逐字同形），
翻列表退回**只兜底**。原因不是性能，是**覆盖**：每条 PR 都派发、列表按创建时间倒序，笔数上来
之后一条老 PR 的回调会被别的 PR 的回调挤出那三页，而「证据取不到 ⇒ 照旧入账」那条安全边际
届时会把一条**别人的旧判决**记成本跑的结论 —— 判据在最该生效的那一格上反而失效。定向查按
`target_url` 里那串 sn 去问，只碰这一张 PR 的回调，与时序无关。两条边界照旧：认不出（没答 /
解析不出 / 没这条记录）⇒ 回空串并退回翻页；异常就地折成空串（平台抖动不许把一条本来等得到
的跑判红）。判据在 `tests/ci-ga-verdict-readout.test.ts` 的 #6218 三组（定向查命中即止 /
没答才翻页 / 坏掉不抛）。

**同一格日志那行 `target_check` 分成五档**（同一单）：它原先只有
`bound|other-sha|unbound`，而 `unbound` 把「平台没给」与「派发没带」混成了一个读数 ——
这一档跑在 `api_trigger*` 事件上、平台**不注入** `CNB_PULL_REQUEST_*`（连
`CNB_PULL_REQUEST` 都缺席），所以 `CNB_PULL_REQUEST_MERGE_SHA` 恒为空，光看它分不出这两种。
能分开的只有**本 build 自己的绑定 sha**（`GA_CALLBACK_SHA`，即派发请求体的 `sha`）：
`no-sha`（两边都空）/ `unbound`（派发侧没带）/ `merge-env-absent`（平台形态）/
`other-sha` / `bound`。前两种要查派发侧，第三种不必再查；归属正主仍是①②那条链。

**「陪着 GA 挂」这一格治的不是预算长度**（#5807 的一次往返，两次都要读懂）：

- 试过的一版：把预算压到 **30m**（派发者口径「PR 的 GA 回调上限改为 30 分钟」），
  `.cnb.yml` 外框 40m。它比 GA 自己的最坏路径（60m + 5m）还短 —— 于是 GA 判据真的
  跑过 30m 时，回读格**先到点判「没判过」**，红的是「没等到」而不是「GA 判了红」。
  现场仍要读一次「是 GA 慢还是根本没跑」，预算却已经花完了。
- **现行**：预算退回 70m，真正那件事交给**开跑前取证**。派发者原话点出的是因果，不是
  数字：「原先等待 GA 结果的过程中，即使推送镜像失败了也是一直在等，这是有问题的，
  我们等的是 GA 执行结果」—— 推送失败时 GA 那一跑**根本不存在**，等的是一个不存在的东西。

**开跑前取证**（`scripts/ci/ci-ga-verdict-evidence.mjs`，`GA 回调结论回读` 轮询之前
一跳）：读**本 PR 自己的 `pull_request` 构建历史**，按 PR 号从 `eventUrl` 认那一族，
逐跑读 `GitHub 镜像同步` 那一格的正文，用 `check-mirror-attendance.mjs` 的
`readMirrorCell` / `classifyMirrorText`（**同一份**形状判据，不新写）折成三态：

| 取证读数     | 含义                                                                                                                       | 回读格的动作                                    |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `dispatched` | 镜像格念过「已推 + 已派发」                                                                                                | 照旧按 70m 预算等结论                           |
| `failed`     | 镜像格念得出失败形状（`egress` / `token-scope` / `repo-missing` / `push-failed` / `dispatch-rejected` / `missing-prereq`） | **一秒不轮询**，exit 2 并把上游形状与原话念出来 |
| `unknown`    | 列表没答 / 那一跑还没起来 / 正文取不到 / 这一跑没有那一格                                                                  | 什么都不改，照旧按预算等                        |

三条边界：**不为 `mirror-dispatch.json` 建第二套**（ISSUE #3148 那套是同一工作区上的
下一格，而镜像格自 #3418 起在**另一条流水线**上，这个文件在回读格这里永远不存在）；
**不改判决**（`failed` 仍折 `NO_FACT`，fail-closed 方向一个字没动，只是不把预算花在
一个不存在的结果上）；**取证自己坏了不许冤枉人**（读不到就退化成照旧等）。

**为什么不选「让 `质量门禁` 秒级结束、靠 api_trigger context 拦合」**：那条要求
保护分支把 `cnb/api_trigger_ga_verdict/*` 计成必需状态检查，而端到端合并按钮
实测一直没坐实，10:52 的 `mergeable_state=mergeable` 读数反而倾向不计入。
站内回读这条不需要那格前提：判决仍落在原生 `pull_request` build 的退码上。

**单写者，不需要占位腿**：骨架期「占位撑 pending + 回调改判 + cancel 锁」那一半
随转正退役 —— 主列这条 build 自己活到 GA 出结论，超时即红，fail-closed 由
它承担，没有两个写者竞态。`*lock_ga_verdict` 的 `cancel-in-progress` 保留，
只管「同 PR 连派发几次时后一条掐掉前一条」。

**保留与快速回退**：`ci-github-verdict-*` 出站轮询/日志脚本与
`ci-ga-verdict-placeholder.mjs` 只读对账入口都留在盘上 —— 前者供
`pnpm ship --gh-logs`（§13.10.13）按需取 GA 判红日志，后者做现场读数；
五格原文按注释形态留着，回退三步与停用清单配对。流水线 `name`
（`GA 判决回调（骨架·休眠）`）**不改名**：commit-status 的 context 含它，
改名会让「同一条 context 后写覆盖前写」的读数与历史现场对不上。

**PR 节点读权已坐实**：`GA 回调结论回读` 依赖 `CNB_TOKEN` 在 PR 节点上读得到
`commit-statuses`。本机真读（`ci-ga-verdict-readout.mjs --pr 3398` ⇒
`state=success ⇒ 绿`）验了端点与令牌形状，PR #3408 第二跑
（`cnb-i2o-1k6tit72t`）上这一格在真实 `pull_request` build 里 `success`，端到端
成立。首跑（`cnb-p7n-1k6thqak3`）红在 `GitHub 镜像同步` 的 15m 外框超时
（egress 抖动、与本格无关），后面几格整片 skipped，不是这一格的读数 —— 环境格
的红不靠抬超时或反复重跑掩盖（§13.6.4），rerun 只为取一次新读数。

##### 13.5.33.2 2026-11-08 自托管镜像推送退役：推送出口挪到平台池（ISSUE #3418 / #3378 后续指令）

**改的是推送的执行者，不是承重锚。** §13.5.33.1 收掉了老轮询主列，但
`GitHub 镜像同步` 仍留在自托管 `质量门禁` 主列里：它要出站 github.com 推 + 派发，
而这条链路正是本单从头到尾在治的「自托管机出网不稳」——判断推送成功没成功
半天出不来，一红就把后面几格整片 skipped（#3408 首跑 `cnb-p7n-1k6thqak3`、
#3398 两跑、#3394 同因）。#3346 的托管机实验已经量过：平台池（腾讯云侧）是
另一条出网路径、稳。

**指令口径**（#3378 下 13:57 那条）：自托管机可以留着，但「别再因为判断推送是否
成功而红」——直接认为托管机推送成功走后续流程，后续流程走不通再红。

**落地的三件事**：

| 面         | 动作                                                                                                                                                                                                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 自托管主列 | `GitHub 镜像同步` **停用**：出 `COMFYAPP_CI_GATES`、进 `COMFYAPP_CI_DISABLED_GATES`、`.gates` 原文按注释形态留着（恢复三步同 §13.5.33.1）、`GATE_TIER_LEDGER` 进 retired。`质量门禁` 的 `GITHUB_MIRROR_TOKEN` imports 一并撤掉（这一条不再出站）                                                         |
| 平台池出口 | `pull_request` 第二条流水线从「实验」转正：摘 `--once`（恢复缺省重试档）与 `--readout`（退码生效，推不出去/派发失败即非零），流水线名带「（平台池）」后缀、stage 名仍是 `GitHub 镜像同步`（出勤入口按格名认，换机器不换名）。`--await-hosted` 等托管机前置随自托管那格一起停用，双派发竞态窗消失、单写者 |
| 承重       | **不换锚**：`质量门禁` 的 `pull_request` build 仍是 `ship` / 保护分支 / PR 聚合认的那一条。GA 没跑起来 / 没送回结论 ⇒ `GA 回调结论回读` 站内回读撑到 70m 预算、超时即红（fail-closed）；镜像格自己失败时由它的**开跑前取证**提前收工（#5807）⇐ 这就是「后续流程走不通再红」                              |

**为什么「不再判断推送成功」不等于「没人推」**：平台池那条 `--readout` 已摘，
它自己推不出去会退非零；但那个退码落在**另一条流水线**上，不进 `质量门禁`
的 build。会不会因此假绿？不会 —— 没推送就没有 `repository_dispatch`、GA 不起跑、
`GA 回调结论回读` 等不到 `cnb/api_trigger_ga_verdict/*` 的终态，预算到点判红（推送失败那一形
由 #5807 的**开跑前取证**提前收工：读出镜像格的失败形状就一秒不轮询），
`pull_request` build 照样拦合。把「判断推送成功」从承重主列摘掉，换来的是
**自托管机一台都不碰 github.com**，而 fail-closed 由本来就在场的回读格承担。

**逐笔对账**：`COMFYAPP_CI_GATES` / `COMFYAPP_CI_DISABLED_GATES` /
`GATE_TIER_LEDGER` / `tests/no-platform-ci-config.test.ts` 的钉面（锚点计数、
正式出口形状、锁计数、停用登记、总账双向相等）/ `pr-gate.yml` 头注 / 本节 /
生成态镜像 / `changelog.d` 碎片，与 §13.5.33.1 同形同批。
`HOSTED_MIRROR_PROBE_BY` 那个「有期限例外」随转正退役：这条流水线现在是唯一
执行者，删掉就没有推送出口，不该再挂自毁日期。

**回退**：把 `GitHub 镜像同步` 从停用清单挪回 `COMFYAPP_CI_GATES`、`.gates`
取消注释、`GATE_TIER_LEDGER` 挪回 PR 段，并把平台池那条改回 `--once --readout`
（实验档）。`ci-github-mirror-push.mjs --await-hosted` 与
`ci-mirror-hosted-await.mjs` 完整留在盘上，就是为这一跳准备的。这两份当前
**没有活调用点**（`.cnb.yml` 的活 `script:` 行不带该旗标，正式出口在平台池），
是休眠的回退实现而非运行中的链路；状态、保留理由与接线位置写在
`ci-mirror-hosted-await.mjs` 文件头，接线时同批更新那里与「等托管机」那一组用例。

##### 13.5.33.3 2026-11-08 push 档镜像出口也挪到平台池（ISSUE #3426 / #3378 后续指令）

**改的是 push 档镜像的执行机器，不是承重锚。** §13.5.33.2 把 PR 出口挪到平台池之后，
`push` 事件的「GitHub master 镜像」仍留在自托管 `master 合并复核` 主列里，带
`--readout`（退码恒 0）：出站 github.com 不稳时，推不出去被折成绿，失败只留在日志正文，
靠 `findMirrorReadoutFailure()` 回读日志补立案，加每日 `镜像漂移判据` 兜「之后没人再推」。
同一条不稳的链路，PR 侧治了、push 侧没治。

**落地的三件事**（与 §13.5.33.2 同形同批）：

| 面         | 动作                                                                                                                                                                                                                                                                                                                              |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| push 主列  | `GitHub master 镜像` 出 `COMFYAPP_CI_PUSH_GATES` / `.push-stages` / `GATE_TIER_LEDGER`（进 retired）；`master 合并复核` 不再 import `GITHUB_MIRROR_TOKEN`。主列此后只判「合并后的树」                                                                                                                                             |
| 平台池出口 | `push` 事件新增**第二条**流水线 `GitHub master 镜像（平台池）`：平台池 tags + docker git-lfs + 自带类锁 `*lock_push_mirror` + import 同一枚令牌；stage 名仍是 `GitHub master 镜像`（与历史出勤读数同名，换机器不换名），脚本 `node scripts/ci/ci-github-mirror-push.mjs --master`（**摘 `--readout`**、退码生效），`timeout: 10m` |
| 兜底       | 失败出口 = 该流水线自己的 error 落进 push build（`push 失败立案` 读逐格读数，它挂在**本条**的 `endStages`、与本格同跑）+ 每日 `镜像漂移判据`（`always()`、跨仓匿名 ls-remote）兜「之后没人再推」。`findMirrorReadoutFailure()` 那套「读数档折零」专用立案随 `--readout` 一起退役                                                  |

**为什么分两条流水线**：镜像出口不校验树、不吃 `node_modules`，与「文档链红不红」没有对偶关系。
合并形态复核 fail-stop 时不该连镜像一起不推；拆开之后两件事各自给结论。锁也不共用：
`*lock_push` 管主列逐提交排队（`wait: true`），`*lock_push_mirror` 管镜像出口自己的
`cancel-in-progress: true`（force-push 幂等「跟住」，后一笔必然覆盖前一笔）。

**逐笔对账**：`COMFYAPP_CI_PUSH_GATES` / `.push-stages` / `GATE_TIER_LEDGER` /
`tests/no-platform-ci-config.test.ts`（出口名单扩成两个、`nextEventAt` 收口、锁计数按事件分开、
新增 push 主列不带令牌用例）/ `ci-pr-failure-issue.mjs` + 用例 / `.github/workflows/daily.yml`
与 `master-gate.yml` 头注 / `ci-mirror-drift.mjs` 处置话术 / 本节 + 生成态镜像 /
`changelog.d` 碎片，与 §13.5.33.2 同形同批。

**边界**：#3397 的「摘掉 GA 已跑过的格、镜像迁 GitHub-hosted」是另一张单、另一个选型
（GA-hosted runner + 摘重复格）；本单只做镜像出口换机器，不动 push 档其余格。

**回退**：把 `GitHub master 镜像` 挪回 `COMFYAPP_CI_PUSH_GATES` 与 `.push-stages`、从 retired
摘掉、`master 合并复核` 补回令牌 import、平台池那条改回 `--master --readout`，并恢复
`findMirrorReadoutFailure()` 立案。`--readout` 旗标本身完整留在盘上，就是为这一跳准备的。

##### 13.5.33.4 2026-11-09 GA 判红日志正文改从 CNB 侧获取（ISSUE #3437 / #3378 后续指令）

**改的是日志正文的数据源，不是判决链、不是承重锚。** §13.5.33.1 把**结论**改成
「GA 入站送回 + CNB 站内读 commit-statuses」，§13.5.33.2/.3 把镜像推送挪到平台池；
但**失败 job 的日志正文**一直留在 `pnpm ship --gh-logs`（含判红自动回读
`runGhLogsOnRed`）从 `api.github.com` 出站拉。本地 / 自托管机到 github.com 出网
间歇不通时，判红想看「哪一步、哪一行」就卡在这一跳 —— 结论已经不用出站了，日志
还得出站。本格把日志正文也搬到 CNB 侧，让本地从站内读。

**落地的三件事（与前面几节同形：改执行者，不另立判定）**：

| 面         | 动作                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GA 侧写者  | `pr-gate.yml` 收尾 `ga-verdict-callback` job 末尾加一步 `ci-ga-logs-relay.mjs`：用内置 `github.token`（顶层补 `actions: read`）读本 run 的失败 job 日志 → `redactSecrets` 脱敏（硬规则 17）→ gzip + base64 编成**纯文本** → `POST /-/upload/files` 拿上传链接 → PUT 正文 → `POST /-/pulls/{n}/comments` 发一条带 `GA_LOG_RELAY_V1` marker 的评论（附 run / sha / pr / jobs / bytes 身份读数 + 附件链）。写 PR 评论 / 传附件用已配好的 `CNB_ISSUE_TOKEN`（`repo-notes:rw`，code-scanning-triage.yml 同一枚）；**PR 描述镜像另配** `CNB_PULL_REQUEST_TOKEN`（`repo-pr:rw`，见 §13.5.33.6），旧令牌不扩权。`if: always()` + step 级 `continue-on-error`：日志搬不到绝不改本 run 的 conclusion |
| CNB 侧载体 | **附件 + PR 评论**（不是 commit-statuses、不是 build stage 日志）。探针逐格坐实：`upload-file` 返回 `asset_link` 即上传成功；**未发布时 `GET /-/files/<path>` 恒 404**，链进评论发布后 `cnb assets get-files` 逐字读回。PR 与 Issue 是两套独立编号（`issues get --number <PR号>` 回 404），所以只用 `pulls` 那组端点。载体用 base64 纯文本而非 gzip 二进制：`cnb` CLI 的 `-v` 走 JSON 信封，二进制会被转坏（端到端探针验过 decode/gunzip 逐字还原）                                                                                                                                                                                                                                        |
| 本地读者   | `ship-ga-logs-cnb.mjs`：`cnb pulls list-comments`（列表旧→新、两个 list 命令都不支持 `--sort` ⇒ 倒着扫第一条 marker）→ `cnb assets get-files` 读 base64 → decode + gunzip。`pnpm ship --gh-logs <PR号>` 与判红自动回读**优先走这里**（注入 `cnbIo={run,slug}`，放在 GitHub 令牌闸之前 ⇒ CNB 命中时**不需要任何 GitHub 凭据、零 `api.github.com` 请求**），复用既有 `extractFailureWindow` / `shipFailureWindow` / `renderFailureWindow` 呈现，口径与 GitHub 链路同形。CNB 侧缺席（旧 PR 没跑过 relay / 评论被清 / 平台读不到）⇒ 如实念一行，退回原 GitHub 出站链路（快速回退完整留盘）                                                                                                     |

**为什么不动承重**：`.cnb.yml` 的 `质量门禁` / `GA 回调结论回读` / `COMFYAPP_CI_GATES` /
停用清单 / `GATE_TIER_LEDGER` / 流水线 `name`（context 含它）/ `GA_VERDICT` 折叠
**一字未改**。日志是证据，不是判决（§13.5.33 第 3 条原话）：取不到 ≠ 判红的三态
语义不变，relay 脚本与本地读者都永不改退码。新增的是一条**只写评论与附件**的旁路。

**逐笔对账**：`pr-gate.yml`（`permissions.actions: read` + 收尾 step + 头注）/
`ci-ga-logs-relay.mjs` / `ship-ga-logs-cnb.mjs` / `ship-gh-logs.mjs`（双数据源头注 +
CNB 优先分支 + `cnbIo` 注入面）/ `ship-standalone.mjs` 与 `ship.mjs`（两处调用点注入
`cnbIo`）/ `tests/no-platform-ci-config.test.ts`（钉住接线在场 + 不改名 + step 不承重）/
三份 ga-logs 用例（GA 搬运 10 条、本地读回 9 条、`--gh-logs` CNB 优先 4 条）/
本节 + 生成态镜像 / `## Changed` 碎片，与 §13.5.33.1 同形同批。

**边界（写进配置注释了，没假装已验）**：`actions: read` 能不能读到**同 run** 的
job logs、`CNB_ISSUE_TOKEN` 在 PR 事件上带不带 `repo-notes:rw`，得看首跑那条
relay step 的 stage 读数（`[ga-logs-relay] 已搬到 CNB` / 「前提不成立」那几行）。
没坐实前不改承重；坐实不了也只是日志搬不到，退回旧链路，不拦合。探针在
#3432 / #3437 上留了两条自检评论（无删除/编辑权限，403 清不掉），全绿、不阻塞。

##### 13.5.33.5 2026-11-09 回调 status 红了分不清「送达失败」还是「GA 判红」：只补可读性（ISSUE #3452）

**改的是解释文字，不是承重，也不是颜色。** PR #3448 上，GA 收尾 job 明明
把结论送回了（`ci-ga-verdict-callback.mjs` 送达成功恒退 0），commit-status 里那条
`cnb/api_trigger_ga_verdict/pipeline-1(GA 判决回调（骨架·休眠）)` 却显示
`error [2.2s]`。月读原话：「为什么判决回调成功了，还是红的，不能回调成功是绿的吗，
这样还要打开看才能知道是回调失败还是流水线红了。」

**先核平台能力，别凭印象改**：Issue 期望给这格 `description` 补原因。Swagger
（`https://api.cnb.cool/swagger.json`）里三条 commit-status 路径
（`/build/status/{sn}` / `/git/commit-statuses/{commitish}` /
`/pulls/{number}/commit-statuses`）**全是 `get`**，`dto.StartBuildReq` 也没有
`description` 字段 ⇒ 那条 `error [2.2s]` 是平台按 build 终态**自动生成**的，
外部写不进去。期望 1 此路不通；能承载「不承重可读性文字」的只有 §13.5.33.4
已经落地的那条 PR 评论。

**为什么不改颜色**：把它恒做成绿，`GA 回调结论回读` 就永远读到绿、承重失效，
§13.6「PR 跑绿才合并」被架空，GA 判红再也拦不住合并。**红恰恰是判决生效的证据，
不是回调挂了**（§13.5.33.1 的三态退码与 `GA_VERDICT` 折叠一字未动）。真正的
混淆是**名字与颜色错位**：context 叫「GA 判决回调」、名字带「骨架·休眠」，看上去
像一条回调腿的检查，它其实是「GA 判决结论的镜像」；而 GA 侧「送达」那一跳
（#3404 已恒绿）与 CNB 侧「判决」这一格颜色相反、两处都叫「回调」。

**落地的三件事（改解释，不改判定）**：

| 面            | 动作                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GA 侧评论写者 | `ci-ga-logs-relay.mjs` 的 `relayCommentBody` 在「判红日志正文」那条**本来就会发**的 PR 评论里，并列念两件事：`**判决**`（本次 `conclusion` → `GA_VERDICT`、这格红/绿各是什么）、`**送达**`（信使那一跳恒绿、与这格红绿无关、要查送达看 `[ga-callback]` 读数、这格是判决镜像不是回调腿检查）。新增纯函数 `renderVerdictReadout()` **复用** `ci-ga-verdict-callback.mjs` 已导出的 `conclusionFromJobResults` / `verdictFromConclusion`（§12.18 / 硬规则 24），不另抄结论词表、不另立判据（复用 #3102 那族「红格可见性」思路） |
| 接线          | `pr-gate.yml` 的 relay step 补 `GA_JOB_RESULTS: ${{ join(needs.*.result, ',') }}`（与结论回调那一跳同源）；step 仍 `if: always()` + `continue-on-error`，判绿不发评论（无失败 job），`GA_JOB_RESULTS` 缺席时如实念「读不出」、不猜                                                                                                                                                                                                                                                                                          |
| 本地读者      | `parseRelayComment` 只认 marker 与附件链 —— 新增的解释**不进 marker**、形状不变，`ship-ga-logs-cnb.mjs` / `ship-gh-logs.mjs` 一行不改                                                                                                                                                                                                                                                                                                                                                                                       |

**逐笔对账**：`ci-ga-logs-relay.mjs`（头注 / 纯函数 / 评论正文 / env 注入）/
`pr-gate.yml`（relay step env + 注释）/ `tests/ci-ga-logs-relay.test.ts`（并列读数
三档 + 正文形状不变 + `main` 端到端接线）/ `tests/no-platform-ci-config.test.ts`
（钉 env 接线 + 复用折叠 + 流水线 name 与三态退码一字不动）/ 本节 + 生成态镜像 /
`ga-migration-checklist.md` + 镜像 / `## Changed` 碎片，与 §13.5.33.4 同形同批。

**边界**：「回调成功 = 绿」那条（Issue 期望 3）是把结论从 status 颜色里搬走、
改成回读格读 `GA_VERDICT`、或拆两条 status，属重做数据源，要同批改 `STATUS_PREFIX` /
回读格 / 保护分支 / 契约用例 / 本节，代价高且会断历史读数，**倾向不做、本单不做**。
评论里的两行是**只读解释**：日志搬不到 / 结论读不出都不改三态、不改本 run 的
conclusion、不拦合（与 §13.5.33.4「取不到 ≠ 判红」同口径）。

##### 13.5.33.6 2026-11-09 判红日志附件挂到 PR 本体：另配写描述专用令牌（ISSUE #3454）

**改的是载体的一条只读镜像，不是承重、不是读源。** 用户在 PR #3448 连问两次「附件现在
放在评论里，不能直接放在 PR 本身吗」；11:05 那一跑的 todo 记着「给出结论并回复 =
completed」，评论区却没有对应回复落地（期望 1 先把附件链用 `patch-pull` 写进 #3448
描述坐实「能放 PR 本体」，纯 API、一条命令可回退）。本格把那条一次性探针收成 relay 的
常规通道。

**期望 3（令牌那一格）人已拍板**：**另配一枚 `CNB_PULL_REQUEST_TOKEN`（`repo-pr:rw`），
不给 `CNB_ISSUE_TOKEN` 扩权**。权限面是硬约束：`post-pull-comment` / `upload-file` 要
`repo-notes:rw`，`patch-pull` 要 `repo-pr:rw`（`cnb pulls patch-pull --help` 逐字），
两枚各管一条通道、谁也不越界。#3437 收敛时写下的「不新增 secret」旧约束就此解除，
但**只**为描述这一格解除：评论 / 附件仍走原来那枚。

**落地的三件事（与 §13.5.33.4/.5 同形：改载体，不另立判定）**：

| 面         | 动作                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GA 侧写者  | `ci-ga-logs-relay.mjs` 在「上传 → PUT → 发 PR 评论」之后，多一跳**只写镜像**：`GET /-/pulls/{n}` 读回整段 body → `mergeRelayDescription` 摘掉自己旧的 `<!-- GA_LOG_RELAY_V1 … -->` … `<!-- /GA_LOG_RELAY_V1 -->` 成对块、逐字保留人工描述、把最新一块补到末尾 → `PATCH /-/pulls/{n}` 写回。评论先发（附件「发布」那一跳），镜像随后用**同一条** `asset_link`；`PATCH` 的 `body` 是整段覆盖（cnb-upload-attachment skill 原文），所以读改写只换自己那块、不整段重发、不重复堆叠 |
| 令牌与降级 | `resolveRelayContext` 把 `CNB_PULL_REQUEST_TOKEN` 作为**可选**前提（不进 `reasons`）：缺席 / GET 读不回 / 应答缺 `body` / PATCH 403 都只多一行读数，**评论已送达就仍是送达**，不改三态、不改本 run 的 conclusion、不拦合。两枚令牌在 `relayLogs` 里显式分开传（评论用 `token`、描述用 `prToken`），契约用例逐跳核 `Authorization`                                                                                                                                              |
| 本地读者   | **一行不改**：`ship-ga-logs-cnb.mjs` 仍只扫 `cnb pulls list-comments`，评论列表 = 唯一权威读源，PR 描述 = relay 的只写镜像、本地从不读。这正面回答接手时那条技术注意——一旦给描述通道加读回，`parseRelayComment` 的附件链正则就会把两处都命中、出现「读到哪份全凭列表顺序」；把描述定成只写，两个来源天生分开，不需要优先级规则。§13.5.33.4 建议的「评论为权威、描述只作最新镜像」由此落地                                                                                      |

**为什么不动承重**：与 §13.5.33.4/.5 同一句 —— 不写 commit-statuses、不改流水线
`name`、不改 `GA_VERDICT` 折叠、不改三态退码。relay step 仍 `if: always()` + step 级
`continue-on-error`；描述是证据的镜像，不是判决，「取不到 ≠ 判红」不变。判绿不发评论
（无失败 job），自然也不写描述。

**逐笔对账**：`ci-ga-logs-relay.mjs`（头注载体第 5 件 + 两个来源边界 / `resolveRelayContext`
可选前提 / 三个纯函数 / `mirrorRelayDescription` / `relayLogs` 接线）/ `pr-gate.yml`
（relay step 注入新 secret + 头注改成两枚令牌各管一摊）/ `tests/ci-ga-logs-relay.test.ts`
（镜像块形状 / 摘块与人工描述保留 / 替换不堆叠 / 专用令牌逐跳 / 四种降级 / 描述失败仍
`CODE.OK`）/ `tests/no-platform-ci-config.test.ts`（钉 env 接线 + 本地读者不读描述 +
step 不承重）/ 本节 + 生成态镜像 / `ga-migration-checklist.md` + 镜像 / `## Changed`
碎片，与 §13.5.33.4 同形同批。

**边界**：`repo-pr:rw` 在**镜像仓这一跑**的 secret 上带不带写权、`GET /-/pulls/{n}` 读回的
`body` 字段形状，仍看首跑那条 relay step 的 stage 读数（`PR 描述已镜像` / 「只发评论」/
「写不进」那几行）；坐实不了只是描述没镜像，评论区附件照常可读，退回 §13.5.33.4 的
旧行为，不拦合。构建详情页那个「附件」tab 仍是第三个对象（§13.5.33 已记：插件格要
Docker、自托管节点没开），与本格的 PR 描述不是一回事。

##### 13.5.33.7 2026-11-09 GA 回读结论判红时补「错误日志怎么取」的指针（ISSUE #3469 / #3454 后续指令）

**改的是判红日志里的一行可读性，不是判决、不是载体。** 月读贴出 `GA 回调结论回读` stage
判红截图：日志只有 `[ga-readout] … state=error → 红` 与 `任务执行失败，返回码：1`，
没有一句话告诉看日志的人/AI「真正的失败日志去哪找」，AI 分析/修复拿着这份空读数只能猜。
而取法早就存在（§13.5.33.4/.6）：GA 收尾 job 判红时把失败 job 日志正文搬到 CNB
（附件 + PR 评论 / 描述镜像），本地取回是 `pnpm ship --gh-logs pr:<号>` —— 这条提示
**只写在 PR 评论 / 描述正文里**，回读格的 build 日志看不到，两条通道在读的人那里没合流。

| 面         | 动作                                                                                                                                                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 承重回读格 | `ci-ga-verdict-readout.mjs` 新增纯函数 `errorLogsHint(pr)`：明确判红（`code === CODE.FAIL`）那一眼，在 `⇒ 红` 之后多打三行只读提示 —— 本格只站内读 GA 送回的结论、这里没有失败 job 正文；错误日志取 `pnpm ship --gh-logs pr:<号>`（优先 CNB 站内读、无需出站 github.com / GitHub 令牌）；同一份附件链也挂在 PR 评论与描述里 |
| 边界       | **只在明确判红给**：绿（0）/ 没判过（2，pending / 缺席 / 前提不全 / 平台没回）都不刷，避免把「没判过」读成「有日志可取」；`--json` 仍只给一行机器读数，判红也不夹提示。提示不改三态、不改退码、不发网络请求、不写 commit-statuses；`pr` 本就从 `--pr` / `CNB_PULL_REQUEST_IID` 解析好，拼它不需要新前提                     |
| 单一出处   | 命令形状与 `ci-ga-logs-relay.mjs` 的 `relayCommentBody` / `renderRelayDescriptionBlock` 同源（都是 `pnpm ship --gh-logs pr:<号>`），由用例逐字对账，别两处各写一份形状；取法本身（relay / 本地读者 / ship）一行不改                                                                                                         |

**为什么不动承重**：与 §13.5.33.4/.5/.6 同一句 —— 日志是证据，不是判决。新增的只是
「把现成入口念出来」，不碰流水线 `name` / `COMFYAPP_CI_GATES` / `GATE_TIER_LEDGER` /
`GA_VERDICT` 折叠 / 三态退码；`.cnb.yml` 那段配置注释只补一行口径（它本来就在讲
「GA 侧判红的全量日志仍可 `--gh-logs` 按需取」）。

**逐笔对账**：`ci-ga-verdict-readout.mjs`（头注 + `errorLogsHint` + `main` 判红接线）/
`tests/ci-ga-verdict-readout.test.ts`（提示带 PR 号且与 relay 评论同源 / 判红给且退 1 /
绿与没判过不给 / `--json` 不污染 / 前提不全不刷）/ `.cnb.yml`（回读格注释补口径）/
本节 + 生成态镜像 / `ga-migration-checklist.md` + 镜像 / `## Changed` 碎片挂 #3469，
与 §13.5.33.4 同形同批。

##### 13.5.33.8 2026-11-11 GA 侧那一格要在 Linux 上编 Tauri：系统库归 workflow 那一层装（ISSUE #3572）

**改的是平台前提的归属与判据缺前提时的归因，不是判决链、不是三态退码、不是承重锚。**
PR #3567（ISSUE #3562 的修复）在 GA 侧判红，红的是 `heavy-gates` job 的「重档静态判据」
里那一格「桌面壳（改了 src-tauri 才跑）」：

```
[红] 桌面壳（改了 src-tauri 才跑）（退出码 101 · 147 行输出 · 27947ms）
    pkg-config exited with status code 1
    > PKG_CONFIG_ALLOW_SYSTEM_CFLAGS=1 pkg-config --libs --cflags glib-2.0 'glib-2.0 >= 2.70'
    The system library `glib-2.0` required by crate `glib-sys' was not found.
```

CNB 侧 `pull_request` build 因此读到 `state: error`、`GA 判决回调`读到 `conclusion: failure`
（run 42991680023 · sha `1c92b95c`）—— **两者是同一根因的两个下游**，不是两个独立问题。

**根因三段事实**（缺一段就不成立）：

| 段                       | 事实                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 这一格在 Linux 上跑      | `pr-gate.yml` 六个 job 全部 `runs-on: ubuntu-24.04`；ubuntu-24.04 runner 只预装 `pkg-config`，不预装 `libwebkit2gtk-4.1-dev` / `libglib2.0-dev` / `libayatana-appindicator3-dev` / `librsvg2-dev`（actions/runner-images 的 Ubuntu2404 apt 清单逐条核对过）                                                                                                                  |
| 它以前不在 Linux 上跑    | ISSUE #3064（2026-11-02，`feat(ci): 承重流水线迁 GitHub Actions`）把承重门禁从 CNB 自托管节点迁到 GA，而那个节点是 **Windows**（`.cnb.yml` 节点 tag = win）—— Windows 编 Tauri 走 MSVC + WebView2，不需要 glib/webkit。迁移后 master 上**没有一笔提交**碰过 `src-tauri/src/`（立案时的读数：连续 418 笔）⇒ 这一格在 GA 上**从来没真跑过 `cargo test`**。ISSUE #3562 是第一次 |
| 仓库里没有一层准备系统库 | `.github/workflows/**` 与 `.cnb.yml` 全文检索 `apt-get` / `webkit2gtk` / `libgtk` / `appindicator` / `librsvg`：**零命中**（`.cnb/ci-image/Dockerfile` 只装 `git-lfs`）                                                                                                                                                                                                      |

对照 `shell-gate` 自己做的准备 —— sidecar 按 Linux 三元组落位
（`node-x86_64-unknown-linux-gnu`）、`static/` 空目录建好 —— 都齐了。**唯独系统库这一层，
判据管不着也不该管**（它不是判据，是平台前提），于是无人负责。

**为什么不能靠「换个平台」绕开**：这个 crate **刻意**支持跨平台构建，不是 Windows-only ——
`src-tauri/Cargo.toml` 的 `windows` 是 target 条件依赖（注释明写「无条件声明时整棵
windows crate 会在 Linux/macOS 上参与编译并以 `error[E0425]: cannot find type IMarshal
in windows_core::imp` 失败」）；`single_instance.rs` / `shell_launch.rs` /
`detached_spawn.rs` 都有 `#[cfg(not(windows))]` 的 POSIX 实现；壳内那批 `#[test]`
**全部平台无关**（逐个查过：测试模块里没有一处 `windows::` 调用；路径断言用 `/proj`；
`normalize_is_platform_and_cwd_independent` 还显式断言了 POSIX 路径）。
⇒ 补齐系统库后 Linux 上 `cargo test` 能编能跑；挪去 Windows runner 是更大的改动
（要动 runner 分配与门禁归属），且会让「Linux 上编不出壳」这件事继续藏着。

**落地的两件事**：

| 面                          | 动作                                                                                                                                                                                                                                                                                                                                   |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 平台前提（workflow 那一层） | `pr-gate.yml` 的 `heavy-gates` job 在跑重档**之前**装 Tauri 在 Linux 上编译要的那批 dev 包。清单**照抄官方**这条已被 #3580 推翻（官方那一栏是「给人装环境」用的，其中四项**编译期根本不问**）—— 现行清单是「每个被探的 `.pc` 由哪个 `-dev` 包提供」那张映射表，见 §13.5.33.9                                                           |
| 判据（只说人话，不自己装）  | `shell-gate` 在跑 `cargo test` **之前**探一次 `pkg-config --exists`（与编译期同一把尺）：缺哪个点哪个，并给出安装出口。**判据不 `sudo` 装** —— 判据 `sudo` 改本机是错的边界（提交一次就被 sudo 改一次机器）。缺前提时归因是独立的一格「cargo test 没跑起来：缺哪几个系统库」，**不与「cargo test 失败」混**（后者是「Rust 侧真坏了」） |

**为什么不动判决链**：退出码语义、GA 结论回读、`GA_VERDICT` 折叠、三态退码、
`COMFYAPP_CI_GATES` / `GATE_TIER_LEDGER` 一个字节未动。缺前提那一档**退 1** 而不是退 2 ——
平台侧最终都是红（退 2 会被聚合层归进「没跑起来」那一档，而那一档**只打印标签、不打印
判据的输出** ⇒ 真正的原因会整段消失，读的人只看到「没跑起来」四个字）。这一档必须把
「缺哪几个包、去哪装」**露出来** ⇒ 只能走「红」那条路。

**逐笔对账**：`.github/workflows/pr-gate.yml`（装库那一步 + 根因注释）/
`scripts/gates/shell-gate.mjs`（`missingLinuxSystemLibs()` 探针 + `prereq-missing` 那一格 +
`linesFor` 的归因句 + `runCargoTest` 的可注入依赖）/
`tests/shell-gate-linux-sysdeps.test.ts`（12 条：探针 5 + 接线 3 + workflow 4）/
规范 §11.10.4 与 launch-and-build §9.3 + 生成态镜像 / `ga-migration-checklist.md` + 镜像 /
`## Fixed` 碎片挂 #3572，与 §13.5.33.4 同形同批。

##### 13.5.33.9 2026-11-11 探针问的模块名按「编译期真会问到的」定，不是按官方清单（ISSUE #3580）

**改的是探针问的模块名与 apt 清单的对应关系，不是判决链、不是三态退码、不是承重锚。**
§13.5.33.8 补上「平台前提归 workflow 装、判据只说人话」这层分工之后，PR #3567 在 GA
侧**仍判红**，红的那一格还是「桌面壳（改了 src-tauri 才跑）」：

```
[shell-gate] ✗ cargo test 没跑起来：这台机器缺 Tauri 在 Linux 上编译要的系统库
（ayatana-appindicator3-0.1 / rsvg-2.0 / xdo / openssl）—— 补上它们再跑（上面有安装出口）。
```

而 GA 日志里 apt 那一段**成功**（`Setting up librsvg2-dev` / `Setting up libxdo-dev`
都在，10:59:20），探针 22 秒后才跑 ⇒ **不是安装失败，是探针问错了模块名**。

**根因**：§13.5.33.8 的探针名单是照 Tauri 官方 Prerequisites 的库清单写的，而**编译期真正
会被 pkg-config 问到的模块**是另一批。那四个**注定永远报缺**：

| 原名单里的                  | 裁定                                     | 依据                                                                                                                                                                                                    |
| --------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rsvg-2.0`                  | **名字就错**，且依赖图里无人链接 rsvg    | 发行版给的实名是 `librsvg-2.0`（`librsvg2-dev` 的文件清单）；锁文件全文检索 `rsvg` / `resvg` 零命中                                                                                                     |
| `xdo`                       | **不在依赖图**，且发行版不提供任何 `.pc` | 锁文件里 `libxdo` 计数 = 0（`muda` 的 `libxdo` 是可选 feature，而 `tauri` 依赖 `muda` 时写死 `default-features = false` 且只要 `serde` / `gtk3`）；`libxdo-dev` 的文件清单里只有 `xdo.h` 与 `libxdo.so` |
| `ayatana-appindicator3-0.1` | **不是编译期**：运行期 `dlopen`          | `libappindicator-sys-0.9.0` **没有 build.rs**，源码是 `Library::new("libayatana-appindicator3.so.1")`                                                                                                   |
| `openssl`                   | **不参与编译**                           | 依赖图里只有 `rustls`，没有 `openssl-sys`                                                                                                                                                               |

⇒ apt 明明装成功了、探针仍报「缺库」⇒ 那一格对**任何**碰 `src-tauri/**` 的 PR 恒红。

⚠️ **这一层「装得对」不等于「探得对」**：实测 `libwebkit2gtk-4.1-dev` 的 apt 依赖闭包
（395 个包）**已经把那 15 个 `.pc` 的提供包全部带进来**（含 `libdbus-1-dev`，路径是
`libwebkit2gtk-4.1-dev → libgtk-3-dev → libatk-bridge2.0-dev → libatspi2.0-dev →
libdbus-1-dev`）⇒ GA runner 上**其实不缺任何库**，红的**只**是探针名单。
「平台前提装齐了」与「探针问对了」是**两件事**，前者绿不表示后者绿。

**名单怎么定下来的**：穷尽扫描，不是照抄 —— Linux 目标依赖图 334 个包、其中 69 个带
`build.rs`，逐个读 build.rs ⇒ 17 个碰 pkg-config；编译期**硬失败**的（缺了必编译不过）
是那 15 个 `.pc`。另有四处**软失败**不进这一列：`x11` 按 feature 逐个探、而依赖它时一个
feature 都没开；`x11-dl` 与 `gtk` / `gdk-sys` 各自的 `get_variable` 把错误吞掉了。

**落地的两件事**：

| 面                          | 动作                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 判据（名单与出口）          | `scripts/gates/shell-gate.mjs` 的 `TAURI_LINUX_PC_MODULES` 换成那 15 个 `.pc`；新增 `TAURI_LINUX_PC_PACKAGES`（「模块 → 提供它的 `-dev` 包」）与 `tauriLinuxAptPackages()`；缺前提时的出口从「一句笼统的装官方清单」改成「缺哪个点哪个包 + 一条可复制的 apt 命令」。探的是**在不在**，版本够不够由 pkg-config 在编译期按 crate 自己的要求再问一次（那种失败 cargo 的报错里会点名 crate 与版本要求） |
| 平台前提（workflow 那一层） | `pr-gate.yml` 的 apt 清单与那张映射表**一一对应**（`tauriLinuxAptPackages()` 是唯一出处）：去掉 `librsvg2-dev` / `libxdo-dev` / `libssl-dev`（依赖图里无人链接 rsvg、无 `libxdo`、`openssl` 不参与编译），`libdbus-1-dev` 从「靠闭包带进来」改成**写明**，`libayatana-appindicator3-dev` 保留但标注为**运行期**托盘后端（编译期不探它）                                                             |

**为什么不动判决链**：退出码语义、GA 结论回读、`GA_VERDICT` 折叠、三态退码、
`COMFYAPP_CI_GATES` / `GATE_TIER_LEDGER` 一个字节未动。缺前提那一档仍**退 1**（§13.5.33.8
的理由原样成立）。

**逐笔对账**：`scripts/gates/shell-gate.mjs`（名单 + 映射表 + 出口文案）/
`.github/workflows/pr-gate.yml`（apt 清单与根因注释）/
`tests/shell-gate-linux-sysdeps.test.ts`（17 条：名单 5 + 探针 5 + 接线 3 + workflow 4）/
规范 §11.10.4 与 launch-and-build §9.3 + 生成态镜像 / `ga-migration-checklist.md` + 镜像 /
`## Fixed` 碎片挂 #3580，与 §13.5.33.8 同形同批。

##### 13.5.33.10 2026-11-13 判绿时按需也能拿到 GA 日志：scope=all + CNB 代发口（ISSUE #3667）

**改的是「日志正文什么时候搬」这一格，不是判决链、不是载体、不是承重锚。** §13.5.33.4
把判红日志正文搬进 CNB（GA 侧写 / CNB 站内读），本地 `pnpm ship --gh-logs pr:<n>`
从此不必出站 `api.github.com`；但 `ci-ga-logs-relay.mjs` 的 `collectFailedJobLogs` 只收
**失败 job**，判绿的 run 没有失败 job ⇒ 一条评论都不写 ⇒ 本地在 CNB 侧读不到，只能退回
GitHub 出站链路。月读原话：「现在只有红了才能拉取 ga 日志，而绿的情况不行。需要绿了在
有需要的情况下，不直接从 GA 侧获取日志，因为可能网络受限，所以要先通过 cnb 侧拿到 GA
日志然后，再本地从获取。」

**落地的三件事（与前面几节同形：改执行者，不另立判定）**：

| 面        | 动作                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GA 侧写者 | 同一个 `ci-ga-logs-relay.mjs` 加只读口径 `GA_LOG_SCOPE`：`failed`（缺省）= #3437 逐字原样，只搬失败 job、判绿不写评论；`all` = 搬本 run **全部 job**（含 `success`，只排除 `skipped`），判绿也写一条评论。两者共用同一套「脱敏 → gzip → base64 → CNB 附件 → PR 评论 / 描述镜像」载体，`RELAY_MARKER` 多一个 `scope=` 字段；旧评论没有 `scope` ⇒ 本地按 `failed` 读，**不需要数据迁移**。`GA_LOG_RUN_ID` 可点名另一条**已跑完的绿 run**，连判据都不必重跑；缺省仍是本 run 的 `GITHUB_RUN_ID`。`GA_LOG_SCOPE` 只认字面 `all`，其余任何值（含拼错 / 大小写不同）一律回落 `failed` —— 不新增前提、不把一次拼错的 env 变成「没判过」                                                                                           |
| 按需发起  | `pr-gate.yml` 的 `workflow_dispatch` 加 `pr_number` / `relay_scope` / `run_id` 三个**只服务手动档**的 input；`repository_dispatch`（PR 自动档）不带它们 ⇒ 收尾 relay step 读到空串 ⇒ #3437 默认路径一字未改。CNB 侧新增 `api_trigger_ga_logs`（平台池，复用 `*ga_dispatch` 的 runner / docker / `GITHUB_MIRROR_TOKEN` imports，独占 `*lock_ga_logs`），跑 `ci-ga-logs-on-demand.mjs`：复用 `ci-ga-dispatch.mjs` 已导出的 `dispatchRequest` / `sendDispatch` 发一次 `workflow_dispatch`（带 `relay_scope=all`），**不是** `--preset` 固定档（它搬的是「已跑完的 run 的日志」，不是「跑哪套判据」）。触发口由 `start-build --event api_trigger_ga_logs --env GA_LOG_PR_NUMBER=<号>` 点名；本地只写平台、零 `api.github.com` |
| 本地读者  | `parseRelayComment` 认 `scope`（缺省 `failed`）；`ship-gh-logs.mjs` 的 `renderRelayLogs` 按它换呈现：`all` 念「按需全量 · N 个 job（含判绿）」，绿跑没有 `##[error]` 是**正常形态**、不刷成「失败 job 缺日志」，窗口 / 落盘 / 一行结论仍复用既有函数（§12.18）。`--gh-logs pr:<n>` 与判红自动回读的 CNB 优先分支一行不改 —— 它们本来就只读最新一条 marker 评论，scope 是评论正文里的一个字段。**后续（本单月读追问）**：那一跳 `start-build` 不再要人每次手敲，`--gh-logs pr:<n>` 在 CNB 侧连 marker 都没有时自己代发并等回读（§12.20 / §13.10.13），实现收在 `ship-ga-logs-on-demand.mjs`                                                                                                                                |

**为什么不动承重**：与 §13.5.33.4/.5/.6 同一句 —— 不写 commit-statuses、不改流水线
`name`、不改 `GA_VERDICT` 折叠、不改三态退码、`COMFYAPP_CI_GATES` /
`GATE_TIER_LEDGER` / 停用清单一个字节未动。relay step 仍 `if: always()` + step 级
`continue-on-error`；日志是证据不是判决，「取不到 ≠ 判红」不变。新增的那条 CNB 触发口
也不在门格总账里（它是人点名的读日志动作，不是每次 PR 都判的格）。

**「按需」为什么不在本地直接拉 GA**：本地 / 自托管机到 `api.github.com` 出网间歇不通，
正是 #3437 绕开的那一跳。整条链仍是 **GA（托管机，`actions: read` 读日志）→ CNB（站内
附件 + 评论）→ 本地（站内读回）**；CNB 平台池只代发一次 `workflow_dispatch`（它出网稳），
写 CNB 评论 / 附件仍由 GA 侧那两枚已坐实的 secret 承担，不给 `CNB_TOKEN` 扩权
（§13.5.33.6 的权限面口径一字未改）。

**逐笔对账**：`ci-ga-logs-relay.mjs`（头注 #3667 节 / `RELAY_SCOPE` / `relayScopeFromEnv` /
`collectFailedJobLogs` 按 scope 选 job / marker 与评论、描述带 `scope`）/ `pr-gate.yml`
（三个 input + relay step 三行 env）/ `ci-ga-logs-on-demand.mjs`（新入口，复用
`dispatchRequest` / `sendDispatch`）/ `ci-ga-dispatch.mjs`（`dispatchRequest` 加可选
`extraInputs`，五个固定档请求体逐字不变）/ `.cnb.yml`（`*lock_ga_logs` +
`api_trigger_ga_logs`）/ `ship-ga-logs-cnb.mjs`（JSDoc 透传 `scope`，代码一行不改）/
`ship-gh-logs.mjs`（`renderRelayLogs` 按 scope 换措辞）/ `ship-ga-logs-on-demand.mjs`（按需触发 →
等站内回读，收进一条 `--gh-logs`）/ 用例新增 29 + 7 + 2 + 10 + 4 条（含
`tests/ship-ga-logs-on-demand.test.ts` 与 `tests/ship-gh-logs.test.ts` ⑥ 组）/
`tests/ci-ga-trigger-map.test.ts`（`NON_DISPATCH_LANES` 豁免登记 + 专用脚本接线）/
`tests/no-platform-ci-config.test.ts`（#3667 接线在场 + 不承重）/ 本节 +
`ga-migration-checklist.md` + `## Added` 碎片挂 #3667，与 §13.5.33.4 同形同批。

**边界（没假装已验）**：`workflow_dispatch` 那三个 input 在**镜像仓这一跑**带不带得进来、
`GA_LOG_RUN_ID` 点名的旧 run 其 job logs 是否仍在 GA 保留期内、`CNB_ISSUE_TOKEN` 在
手动档带不带 `repo-notes:rw`，看首跑那条 relay step 的 stage 读数
（`[ga-logs-relay] 搬运范围：scope=all` / `已搬到 CNB` / 「前提不成立」那几行）。
坐实不了只是这次按需没搬到日志，退回 §13.5.33.4 的判红默认行为，不拦合、不改结论。

##### 13.5.33.11 2026-11-19 Tauri 的 Linux 系统依赖改成 deb 包档跨跑缓存（ISSUE #4480）

**改的是环境前置的耗时，不是判据、不是包清单、不是那一格的触发面。** #4294 把 apt 的
重试与超时硬化之后，「找不到包 / 连接死等」那一族故障退去了，剩下的痛点是**慢**。
#4480 的现场读数：这批系统库（167 个包，含 webkit2gtk 全家桶）全量 63.5MB，GA runner
到 Ubuntu 镜像的下载段实测 `Fetched 63.5 MB in 13min 27s (78.6 kB/s)` —— 15 分钟步级
超时罩两次尝试，慢镜像时段随时被击穿。根因：**apt 对下载的 deb 装完即清** ⇒ 每个碰壳
的 PR 都从零下载同一批包。

**落地的四枚 step**（判据与包清单一字不改，restore/save 包住 install）：

| 面      | 动作                                                                                                                                                                                                                                                                                     |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| chown   | `sudo chown -R "$(id -u):$(id -g)" /var/cache/apt/archives` —— apt 以 root 落包，而 cache action 以 runner 身份跑，restore 要往这个目录**解包**；不 chown 就写不进去（restore 只 warn 不红 ⇒ 缓存永远不命中，这一步是功能前提不是装修）                                                  |
| restore | `actions/cache/restore@v6` 恢复 deb 档，key `tauri-linux-apt-archives-v1`（**不带 sha / 时间**：apt 按候选版本的校验和认 deb，缓存里的旧版本会被重新下载、不会装错；多出来的旧 deb 只占空间，runner 镜像大版本升级时升 key 清档）。与装依赖同一条 fail-open 条件 —— 没碰壳就不白付这几步 |
| install | 加 `-o APT::Keep-Downloaded-Packages=true` 显式留档 —— 不留档 deb 装完即清，缓存永远空                                                                                                                                                                                                   |
| save    | `actions/cache/save@v6` 落档；条件 `!cancelled()`（被取消的那一跑不抢缓存上传）且同一条 fail-open 条件。**装挂了也落档**：已下载的 deb 是完整文件（apt 按校验和把关，残包不会被采用），下一次少付一截；key 已在 ⇒ save 自动跳过不报错                                                    |

命中 ⇒ install 只解包不下载，13 分钟级的下载段整段消失（解包是秒到十秒级）；未命中 ⇒
照旧下载、落档给下一跑。重试 / 超时 / 包清单 / 探针判据全部保持 #4294 / #4309 / #3580
的形状。

**为什么是缓存而不是换镜像或砍清单**：换镜像是把稳定性押到另一个不承诺 SLA 的源上；
砍清单会直接红在缺库上（清单与 `TAURI_LINUX_PC_PACKAGES` 一一对应，§13.5.33.9）。
deb 档是**可校验的**缓存对象 —— apt 认校验和，缓存里多出的旧 deb 不会装错，三类方案里
唯一不引入新风险面的。

**逐笔对账**：`.github/workflows/pr-gate.yml`（四枚 step + install 留档选项 + 注释）/
`tests/shell-gate-linux-sysdeps.test.ts`（新增 5 条：步序、chown、path 与 key、
Keep-Downloaded-Packages、fail-open 与 `!cancelled()`；原有断言一字未改）/ 本节 +
`## Fixed` 碎片挂 #4480，与 §13.5.33.8 同形同批。

**边界（没假装已验）**：首跑 key 不存在必 miss，这一跑仍付一次完整下载；命中后的实际
步耗时与 save 落不落得进（容量 / 权限），看下一笔碰壳 PR 的 `Restore cache` / `Save cache`
段读数。save 落不进只影响下一跑的速度，不影响本跑结论。

##### 13.5.33.12 2026-11-20 apt 拥塞击穿步级超时、且 deb 缓存 save 恒 Permission denied（ISSUE #4513）

**改的是这一步的重试预算与缓存落档的权限，不是判据、不是包清单、不是触发面。** #4480 的
deb 缓存上线后，PR #4508 的两条流水线仍在同一步判红：`装 Tauri 的 Linux 系统依赖（壳门禁
要在本机编 Tauri）` 连续两次 `timed out after 15 minutes`（build `cnb-odg-1k7ph7uj0` /
`cnb-5u7-1k7pid0o0`）。两次日志尾部都是 `us-east-2.ec2.archive.ubuntu.com` 的 apt 下载
极慢（单包 1~2 分钟、成片 `Ign:` 重试）；同一步当天更早（#4505，16:44 前后）还是全绿
（GA 等待 2m38s）—— 拥塞是 17:12 之后开始的时段性现象。附带发现：超时后
`actions/cache/save` 报 `tar: .../var/cache/apt/archives/partial: Cannot open:
Permission denied` ⇒ `##[warning]Failed to save`，`tauri-linux-apt-archives-v1` 这份
缓存兜底没接住。

**根因两段**（缺一段就不成立）：

| 段                 | 事实                                                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 重试预算被拥塞吃光 | #4294 的两次尝试没有各自的时长上限；慢镜像是「连接活着、传输极慢」，`Acquire::http::Timeout=30` 那类**空闲**超时不触发 ⇒ 第一次尝试就能烧满 15 分钟步级预算，重试根本没机会发生                                                                  |
| 缓存 save 恒失败   | #4480 的 chown 只在 restore **之前**跑一次；apt 以 root 落包，`partial/` 被 apt 以 root:root 0700 重建 ⇒ save（runner 身份）打包时读不到 `partial`，Permission denied。缓存永远存不进去 ⇒ 每个碰壳的 PR 都从零下载，拥塞时段每个 PR 都可能被击穿 |

**落地的三件事**（判据与包清单一字不改）：

| 面                                | 动作                                                                                                                                                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 每条 apt 命令加 timeout 上限      | update `timeout 180`、install `timeout 480` —— 第一次尝试烧不完步级预算，重试才真的会发生；拥塞是「慢」不是「死」，掐掉后重试接着下，已下载的完整 deb 留档（`Keep-Downloaded-Packages`）成为有效进度。步级超时 15 → 25 分钟罩住两次有界尝试（最坏 2×(180s+480s)+5s ≈ 22.1m，余量给 dpkg 收尾与 shell 开销） |
| 重试前 dpkg 收尾                  | `timeout` 以 SIGTERM 掐 apt；掐在解包段会留半配置的 dpkg ⇒ 重试前 `sudo dpkg --configure -a \|\| true`（没脏就不动；修不动也让下一次尝试报真因，不吞成假绿）                                                                                                                                                |
| save 之前把 deb 档目录交回 runner | 新增一步 `deb 档目录交回缓存步（#4513）`（条件与 save 同一条 `!cancelled() && shell != 'false'`）：`sudo chown -R` 把 apt 以 root 落的 deb 与 0700 的 `partial/` 交回 runner 用户，save 才落得进档。装挂了 / 超时了也落档 ⇒ 缓存从「永远空」变成「逐跑累积」，拥塞时段只有缓存未命中的第一跑付全量下载      |

**为什么不是换镜像**：与 §13.5.33.11 同一句 —— 换镜像是把稳定性押到另一个不承诺 SLA 的
源上；deb 缓存修好之后，拥塞时段只有「缓存未命中的第一跑」付下载，且失败也留进度。
「改用预装好的依赖镜像」是更大的基建改动（仓库不碰 docker 镜像，见 `docs/guides/ci-node-image.md`
的定位），不在本单的量程里。

**逐笔对账**：`.github/workflows/pr-gate.yml`（两条 apt 命令的 timeout、步级超时 25、
重试前 dpkg 收尾、新增交回缓存步 + 注释）/ `tests/shell-gate-linux-sysdeps.test.ts`
（新增 4 条：两条命令的 timeout、步级超时预算、dpkg 收尾、交回步的位置与条件；原有断言
一字未改）/ `tests/no-platform-ci-config.test.ts`（前提设施豁免名单 +1，注释同步）/
本节 + `## Fixed` 碎片挂 #4513，与 §13.5.33.8 同形同批。

**边界（没假装已验）**：拥塞时段「第一跑付满下载、失败留档、下一跑命中收敛」的实际读数，
要看下一段拥塞期里碰壳 PR 的 `Restore cache` / `Save cache` / apt 段日志；timeout 掐在
解包段的场景（下载快、解包慢到 8 分钟）在实测里没出现过，dpkg 收尾是保险不是已验路径。

##### 13.5.33.13 两种附件路径形状都试：把「试错两次才猜到」收成一次读（ISSUE #6434）

**改的是读的成功率与缺因文案，不是判定。** 同一份 GA 日志附件在平台上挂着**两套**路径
形状，差别只在第一段：

| 形状                                       | 谁认它                                         | 本仓哪里在用                                                                         |
| ------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| `<uid>/<uuid>/<文件名>`                    | `cnb assets get-files --filePath <这段>`       | relay 写进评论的相对链（上传应答 `assets.path` 尾段）；`ship-ga-logs-cnb.mjs` 的读法 |
| `<issues\|pulls>/<数字 ID>/<key>/<文件名>` | `cnb pulls get-files` / `cnb issues get-files` | 评论链落库后平台补出来的那一种；`cnb-api` skill「图片与附件解析」登记的就是它        |

喂错一条就是 `404 / errcode 5`。原现场（#6424 排障）是按评论链去喂 `pulls get-files` 撞上
404，换成另一种才对，试错两次才猜到 —— 属硬规则 27「方法型教训」那一档，所以收成代码与
文档两处，不再留在会话里。

**落地**：`ship-ga-logs-cnb.mjs` 新增 `assetPathCandidates()`（三段以上的路径多给一个
「去掉首段」的候选），`fetchRelayAttachment()` 逐字那一段读不到时再试它；逐字那一段命中
就**不**多发调用（顺序判据不动）。两种形状都读不回时缺因把两种形状**并列念出来**；
附件链为空时明说并由调用方跳过调用。模块头注与本节各登记一次「手工复现两条都可以」。

**判定一个字没动**：三态、退码、「取不到 ≠ 判红」全部照旧；取不到仍然只回 `null`、
由调用方退回 GitHub 链路。

##### 13.5.33.14 `description` 里那两枚自报身份：归属不必先有读权（ISSUE #6452）

**改的是「归属证据从哪来」与「问不出来的那一档怎么处置」，不是三态判据。** 承重退码一个字
没动：读到绿仍是 `0`、读到红仍是 `1`、没结论仍是 `2`（fail-closed 拦合）。

现场（PR #6432 · build `cnb-nlp-1k9epus9g` / `cnb-npn-1k9f2un8h`）：`GA 回调结论回读`
这一格跑在 `pull_request` build 上，令牌没有 `repo-cnb-history:r`（#3491）—— 归属链三环
（`--sn` 定向查 / `--event` 翻页 / `--sha` 定向枚举）**全部 403**，归属表恒为空。此时
`unverifiedStatus()` 把「本笔已终态 + 归属链问过没答」折成 `NO_FACT` 并走**提前收工**
那一支：现场最短 **2.1s** 就退 2，70m 预算根本没机会用上，日志还把下一动作指到
「补读权 `repo-cnb-history:r`」—— 而那枚读权是 **CNB 侧** PR 事件注入令牌（`CNB_TOKEN`）的事，与 GA 无关，
且在 PR 事件上**没有开关可改**（#2551 §13.10.16 实测表：`repo-cnb-history` 一行「未获授权 · 平台点名缺
`repo-cnb-history:r`」；官方 `build-in-env.md` §CNB_TOKEN 写明权限按事件可信度分档）。

三处同批落地：

| 层次 | 改了什么                                                                                                                                                                                                                                                       | 落在哪                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 证据 | 回调 build **自己的日志**里那句 `[ga-verdict] callback sha=… pr=…`：`get-build-stage` 走 `repo-cnb-trigger:r`（派发那一跳用的就是它），`identityOfCallbackLog()` 按 status 项的 sn 读回那一格把两枚认出来，`readCallbackStatus` 在归属链认不出那一笔时用它补位 | `scripts/ci/ci-ga-verdict-status.mjs`                                        |
| 判据 | 新增 `denied` 读数（`callbackBuildDenied()` 直接读执行者 stderr 认 403，因为 403 那一形 stdout 为空、`cnbJson` 回 `null`）：「问不出来」不再等于「还没等到」，这一档**不提前收工**                                                                             | `ci-ga-verdict-status.mjs` / `ci-ga-verdict-readout.mjs` 的 `ownersDenied()` |
| 话术 | `ownersDeniedLines()` 替掉原先把「补读权」印成下一动作的那一段，改成两条走得通的路                                                                                                                                                                             | `ci-ga-verdict-readout.mjs`                                                  |

**⚠️ 平台不接受写 `commit-status.description`**（实测）：往那里注入身份读数之后，回读到的
仍是回调 build 自己的终态摘要（`success [4.7s]`）—— 那条路不通，别再试第二次。可走的是
**回调自己的日志**：它不依赖 `target_url`（平台那份 status 项可以不带，#6436 现场一条都
没有，sn 从 `target_url` 认不出来时也能退到「按本跑 sha 定向枚举」那一环），不依赖构建
历史读权（三环要 `repo-cnb-history:r`，PR 档拿不到），只走 `repo-cnb-trigger:r` —— 而那
正是派发那一跳自己就在用的那枚。别人的回调自报了别的号 ⇒ 照样由 `belongsToOtherRun`
判成不入账，**别人的红仍不许折成本跑的红**。

**两份执行者同批改**：`.cnb.yml` 的内联 sh 与 `scripts/ci/ci-ga-verdict-judge.mjs` 逐行对拍
（`tests/ci-ga-verdict-judge.test.ts`），只改一边当场红。

**顺手收掉两处 `--json` 契约泄漏**：未终态那行等待读数与归属链的人读散文原先不过 `json`
闸，机器档可能被几行散文打断；此后 `--json` 恒为一行。

##### 13.5.33.15 2026-12-14 commit 元数据实测：归属有一条不要读权的通道（两侧已上台，每轮先问；定案时降级自报身份链）

上一节把归属证据收窄到「唯一不要构建历史读权的那条路 = 回调 build 自己的日志」。本节记录一次
spike 的实测结论：**还有第二条** —— CNB 的 commit 元数据（键值对，挂在 commit 或 tag 上），
而它的载体正好是回读格本来就拿着的那枚**预合并 sha**。

✅ **两侧都已上台（本节下面那条「判决链未改」的历史口径已作废）**：写侧住在本仓 `.cnb.yml` 的
「归属绑定写入（元数据·非承重）」格（在判定格**之前**，恒 `exit 0`，日志前缀 `[ann-bind]`），
读侧住在 `scripts/ci/ci-ga-verdict-annotation.mjs`，由回读格**每轮先问一次**（按 sn 只发一问）。
它不是新的承重锚：读不到 / 读失败 / 键是别人的 ⇒ 判决与上台前逐字相同（仍折 `2`）。

**绑定定案时降级一条旁证（不是三条）**：命中（`decided`）⇒ 回读格**不发**自报身份链那一问
（若干次 hop + 读回调日志正文），并在日志里念出这一手（`归属：本次由绑定定案 ⇒ 自报身份链这一问没发`）；
缺席 / 旧绑定 / 矛盾一律 `decided=false`，旁证照旧跑 —— 降级只发生在主证据确实定案时，
fail-closed 的松紧一寸没动。**时机证据不降级**：它零网络、且是「主证据没答成」时唯一的免费兜底，
拿一次 GET 去换一次都不发的观测方向是反的。降级的前提是量出来的现场分布（119 条 PR 档回放）：
注解在场且落本跑窗口内 = 116（97.5%），其中「时机本来也能认下」的 67 条绑定同样命中 ⇒
先问绑定不改判；台上从未出现过 stale / 矛盾形（0/119），故保守支只能由用例守（已钉）。

**四条实测读数**

| 测什么                   | 现场                                                        | 读数                                          | 结论                                                                                          |
| ------------------------ | ----------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| PR 档能否**读**元数据    | PR build 里对 `CNB_PULL_REQUEST_MERGE_SHA` 发 GET           | `200 · []`                                    | **能读**，且**不需要** `repo-cnb-history:r`（那枚读权 PR 事件结构性没有，实测表见 §13.10.16） |
| 预合并合成 commit 能否挂 | 对一枚真实预合并 sha（不在任何分支上）发 PUT → GET → DELETE | `200 / 200（键读得回）/ 200`                  | **能挂、能读回、能删**                                                                        |
| PR 档能否**写**          | 同一 PUT                                                    | `403 · Missing required scopes: repo-code:rw` | 不能写 —— 与插件文档「PR 事件只支持 GET」一致                                                 |
| 回调档能否**写**         | `api_trigger*` 事件注入的令牌                               | `200 / 200 / 200`                             | **能写**                                                                                      |

⇒ **闭环成立：回调侧写、回读侧读，载体是双方本来就共识的那枚预合并 sha，不需要新令牌、
不需要给任何旧令牌扩权。** 若将来采用，上一节那条自报身份旁证链与 `absent` / `denied` 两档
大概率降级为兜底，而不是主证据。

**API 形状（取自公共插件源码，不是文档转述）**

```text
读   GET    /{repo}/-/git/commit-annotations/{sha}
写   PUT    /{repo}/-/git/commit-annotations/{sha}      体 {annotations:[{key,value}]}
删   DELETE /{repo}/-/git/commit-annotations/{sha}/{key}
tag  同理，把 commit 换成 /-/git/tag-annotations/{tag}
鉴权 Authorization: token <CNB_TOKEN>
```

⚠️ 两条头必须带对，否则拿到的不是权限结论：

- `Authorization` 前缀是 **`token`**，不是 `Bearer` —— 与本仓 `ci-token-scopes.mjs` 用的那枚不同。
- **`accept: application/json` 不能省**。第一次探针三条请求全回 `406 · either of 'application/json'
  or 'application/vnd.cnb.api+json' content type supported`，**差点被读成「回调档写不了」**。
  406 是探针自己的缺陷，不是权限答案 —— 这是「先确认问对了没有，再回答答案」的一条现场。

**两条机制事实（改这条链之前必须知道）**

1. **回调档的 `.cnb.yml` 取自 `master`，而且是本仓自己钉的**：`scripts/ci/ci-ga-verdict-callback.mjs`
   派发时显式传 `branch: "master"`（配合 `git.enable: false` —— 预合并 sha 不在任何分支上，
   开检出只会 `fatal: reference is not a tree`）。实测每条 `api_trigger_ga_verdict` build 的
   `sourceRef` / `targetRef` 都是 `master`。
   **这不是限制，是防篡改**：判定链的配置若随 PR 头走，一个 PR 就能自定义判定格判自己。
   ⇒ 推论：**在分支上改回调流水线不会生效**，要改必须先进主干。
2. **顶层分支选择器本仓只用了 `master:` 一个**，而 `tests/no-platform-ci-config.test.ts` 按
   6 空格缩进的 `stages:` 数流水线条目、只走既有结构 —— 硬加一个以分支名为键的顶层段会被
   「有一条流水线没人判」那条判据拦下。本次实测因此**没有改动任何仓库文件**：改用
   `cnb build start-build --config <内联 YAML>` 触发一条一次性 build 来量回调档的写权限。

**复测怎么走（不必重新摸索）**

- 可复用探针在 `scripts/ci/probe-cnb-annotations.mjs`：恒退 0、从不输出令牌值、取不到一律念
  「没问到」而不是「读不到」；它在 `notGates` 台账里登记为读数件，不是判据。
  **它不接任何流水线**（spike 期间临时挂过的那两格随探针分支一起撤了，不留常驻读数格），
  复测靠本地手跑或下面那条内联触发。
- 回调档**不在流水线里留格子**（理由见上面第 1 条），复测用 `start-build --config` 内联触发。

**删后确认（已实测，不再是缺口）**

- `DELETE → 200` 之后**再 GET 了一次**：应答 `200 · []` ⇒ 探针数据确实清干净，不留常驻注解。
  读后删这一手要在采用载体的复测里照做，别只信状态码。

**读侧落地的三条判据（为什么不能只认「键存在」）**

1. **两条同时成立、且与那一行自己同向才认归属**：`ga-build` 等于这行 status 的构建号、`ga-at`
   **晚于**本读回格开跑（严格大于，见下面「边界算在哪一侧」），并且这一行自己**没有**被判成
   旧行（那条「写在本跑开跑之前」的读数）。预合并 sha 是「分支 tip ⊕ 目标分支」的函数，
   而网页点「重新构建」**不改 tip** ⇒ 复用同一枚合成 commit，上一跑留下的键名完全相同。
   只认键在就会把**上一跑的绑定**当成本跑的 —— 那比没有证据更坏（假权威）。同 commit 上
   「同时只有一条回调在跑」由现有锁（`lock.key` 按 commit 分 + `cancel-in-progress`）保证。
2. **`sn` 缺席不构成证据**：那行 status 连构建号都没有时一次网络都不发（没有可比的东西）。
3. **缓存分档**：平台确实答了（哪怕答的是空表）⇒ 按 sn 落缓存，整跑不再重问 —— 「读过没有」是
   稳定事实。传输失败（超时 / 5xx）**至多再试三次**就按「没有这条证据」缓存：不设上限的话，
   预算 70m / 20s 一轮会把一条持续失败的端点问上两百多次，那是把兜底通道当轮询目标。

**边界算在哪一侧（同秒不算命中）**

写侧「归属绑定写入」格排在「GA 结论判定」**之前**，同一条回调 build 的格按顺序跑 ⇒ 恒有
`ga-at <= 那一行 status 的 updated_at`。于是：本跑自己那笔回调的 `ga-at` 通常比开跑晚**几分钟**
（要等 GA 判完），严格不等号没有代价；而上一跑那笔唯一还能钻的缝就是「与本跑开跑同一秒」。
收紧成 `>` 把缝关掉。真撞上同秒的本跑回调（GA 秒回），代价只是**不升级**、退回现状折 `2`。

**主证据 / 兜底那层关系（这一格现在的样子）**

- 时机证据与归属表先认；认得出就不会问绑定（正常路径零额外网络，这条性质**没变**）。
- 一旦落到「认不出归属」那一档，绑定是**第一**顺位，其余旁证降为兜底。
- 降级动作必须在日志里念得出来：命中念「主证据 = 绑定注解认下 …旁证本次没有参与判决」；
  缺席 / 没答成也要念「由旁证兜底」——以前这两形刻意不出声，那在主证据语义下就是**静默换锚**。
- 两处读数矛盾（绑定说 hit、那一行说写于开窗之前）⇒ **不认下**并点名矛盾。它按写侧那两格的
  顺序是不可能形状，出现即仪器坏了（时钟偏移 / 注解被改写过），不拿自相矛盾的读数翻本跑判决。
- 绑定**不是新的承重锚**：读到才算数；`other-build` / `stale` 只能「不支持」，绝不反过来
  「证明不是本跑」（同一 commit 上可能有多个回调，注解只留最新那次写）。

**契约变更（一处，写清为什么）**

`--json` 那一档的契约是「只给一行机器读数」。上一笔落地的绑定读侧在这里埋着洞：命中 / 旧绑定
两支都会往 `--json` 里塞散文，只是没有用例恰好把绑定喂成有值，所以一直没响。本次把这条例外
写死：`bindChannel` 收 `json` 旗标，机器档一行散文都不发（结论由那一行的 `code` 承载），
并补了一条用例钉住「绑定命中时 `--json` 仍只有那行机器读数」。

##### 13.5.33.16 2026-12-22 GA 判红/全量评论看不出成败、`--brief` 摘要漏判据级失败点（本仓）

**改的是评论正文与摘要抽取，不动任何判定。** 一次判红/全量档的 PR 截图暴露一件事：GA 全量档
（`scope=all`）那一条评论只写「GA 日志（run …）：4 个 job」+ 一行取回出口，读者读不出
这一跑**是绿还是红**。同一次现场的两处根因：

1. 上一轮删掉「判决 / 送达」两段解释时，`GA_JOB_RESULTS` 折出的结论也一起没了
   （`ctx.verdictReadout` 传进 `relayLogs` 却没人读）⇒ 判绿与判红的评论只剩标题上
   「个 job / 个失败 job」的差别，`scope=all` 那一档更是绿红同形；
2. 摘要抽取面只认「文件(行,列) → 错误行」：判据级失败行（`[红] <判据>（退出码 …）`、
   `[skip] <判据>（这一条没判：…）`）与整格红的日志**共用**那一形 —— 现场那一跑
   77 条判据里「红 0、没判 1」，日志里一条编译器诊断都没有 ⇒ `extractFailureDigest`
   回 0 条，`pnpm ship --gh-logs pr:<号> --brief` 与评论同时读成「没有失败点」；
3. 摘要 0 条时评论直接跳过整块、什么都不说 —— 读者分不出「绿」还是「摘要没抽出来」。

**落地的三件事**：

| 面             | 动作                                                                                                                                                                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 摘要抽取       | `extractFailureDigest` 补 `[红] <判据>（…）` 与 `[skip] <判据>（这一条没判：…）` 两形（`kind: gate-red` / `gate-skip`）；`renderCommentDigest` 标题带条数，与 `--brief` 同源                                                                                                                      |
| 评论 / 描述    | `relayCommentBody` / `renderRelayDescriptionBlock` 各补一行 `relayVerdictLine`（判绿 / 判红 / 未判定 / `GA_JOB_RESULTS` 缺席，复用 `conclusionFromJobResults` / `verdictFromConclusion`）；按需档换标签为「本轮读数 · 不承重」；摘要 0 条时打 `RELAY_EMPTY_DIGEST_LINE`（「0 条可识别的失败行」） |
| `--brief` 条数 | `renderBriefJob` 的条数改读 `digest.total`（去重后命中总数），不再拿 `rows.length` 比 —— 超上限时那行「…另有 N 条」会与它打架                                                                                                                                                                     |

**边界**：评论里那一行是**只读读数**（`GA_JOB_RESULTS` 缺席时如实念「读不出」）；日志搬不到 /
摘要抽 0 条都不改三态、不改本 run 的 conclusion、不拦合（与 §13.5.33.4 同口径）。marker 与
附件链形状一字未动（本地读者只认这两件）。

**逐笔对账**：`scripts/ship/ship-ga-logs-digest.mjs`（两种判据级形状 + 摘要标题）/
`scripts/ci/ci-ga-logs-comment.mjs`（`relayVerdictLine` / `RELAY_EMPTY_DIGEST_LINE` /
评论与描述各一行）/ `scripts/ci/ci-ga-logs-relay.mjs`（`jobResults` / `onDemand` 两项透传）/
`scripts/ship/ship-gh-logs-render.mjs`（条数取 `total`）/ `tests/ci-ga-logs-relay.test.ts`
（四档结论 + 绿红两形 + 空摘要 + 描述块同源）/ `tests/ship-ga-logs-digest.test.ts`
（判据级两形 + 汇总噪声仍不冒充）/ `changelog.d/` 碎片。

##### 13.5.33.17 2026-12-22 按需档 GA 跑的 `CNB_COMMIT` 恒空 ⇒ 重档「格式化提交与行为改动分离」恒记没判 ⇒ 整格红

**按需搬日志（`api_trigger_ga_logs` → `workflow_dispatch`）那一跑，`heavy-gates` 恒 `failure`。**
现场：那张 PR 自己的 CI 已绿（build `cnb-ucs-1kaepr0j8` = success），而为取日志发起的按需跑
`51053640028`（scope=all）里 `== 51053640028 / job「heavy-gates」（failure）==` 那一行是

```text
[skip] 格式化提交与行为改动分离（这一条没判：没有 CNB_COMMIT，判不出这一跑是不是平台合成的合并预览）
[重档] 结论：红（判据没跑 1 条）
```

**根因**：`.github/workflows/pr-gate.yml` 的 `heavy-gates` 顶层 env 只从**镜像 payload** 取
`CNB_COMMIT`（`client_payload.cnb_commit`），`workflow_dispatch` 没有 payload ⇒ 空串 ⇒
`scripts/reformat/reformat-preview-range.mjs` 的 `syntheticMergeRange()` 第一句就命中
「没有 CNB_COMMIT ⇒ 没有可用的判决面」⇒ `ci-heavy-gates` 按「没判 1 条」退 1 ⇒ 整格 failure。
同一份 workflow 的 `GA_LOG_MERGE_SHA` / `CNB_PULL_REQUEST_MERGE_SHA` 早就有 `|| inputs.*` 的兜底，
只有这一枚没有（顶层 `CNB_PULL_REQUEST_TARGET_SHA` 有 `|| inputs.base_sha`，那一枚却仍然空 ——
按需派发过去从不送 `inputs.base_sha`）。

**落地的两件事**：

| 面                | 动作                                                                                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CNB_COMMIT`      | `heavy-gates` 顶层改成 `client_payload.cnb_commit \|\| github.event.inputs.head_sha`，与顶层 `CNB_PULL_REQUEST_TARGET_SHA` 逐字同形（两种触发形态各取自己那一侧）                           |
| `inputs.base_sha` | `scripts/ci/ci-ga-logs-on-demand.mjs` 新增 `readPullBaseSha()`：平台 PR 详情的 `data.base.sha`（`cnb pulls get-pull -v`，平台池自带 `cnb` CLI + `CNB_TOKEN`），读不到就念一行并**不**送空串 |

**边界（刻意的）**：读不到基线时**不编一枚**（`inputs.base_sha` 缺席 ⇒ 判据照旧退「没判」，
与它一直以来的行为一致）；`--dry-run` 也读那一次（只读动作），计划里念的 `base_sha` 就是
真会发出去的那一枚；`GA_LOG_*` 那一族没新增枚数（`GA_LOG_BASE_SHA` 的写法试过，最后改在
CNB 侧现读 —— 少一个要两半各写一次的契约）。

**逐笔对账**：`.github/workflows/pr-gate.yml`（`CNB_COMMIT` 那一行）/
`scripts/ci/ci-ga-logs-on-demand.mjs`（`readPullBaseSha` + `inputs.base_sha` + 计划行里的
`base_sha`）/ `tests/ci-ga-logs-on-demand.test.ts`（读数据 + 形状不对回空串 + 请求体真带
`base_sha`）/ `tests/ci-ga-trigger-map.test.ts`（两枚赋值行同形 + 不含已废弃键）/
`changelog.d/7280-ga-on-demand-reformat-face.md`。

##### 13.5.33.18 2026-12-23 lint 的红是一行 `##[warning]` ⇒ 摘要回「0 条可识别的失败行」

**只改摘要抽取面，不动任何判定。** 一次 PR 的 GA 判红现场：`typecheck-db-format` 这个 job
是 failure，整份日志唯一的失败行是

```text
2026-12-23T16:16:16.4411332Z ##[warning]src/lib/workshop/prompt-builder.ts:146:16: This loops over your list twice because .filter().map() makes two passes, so do it in one pass with .reduce() or a for...of loop
2026-12-23T16:16:16.4419191Z Found 1 warning and 0 errors.
2026-12-23T16:16:16.5575780Z ##[error]Process completed with exit code 1.
```

本仓 `pnpm run lint` 是 `oxlint --type-aware --deny-warnings`，一条警告就让整格退 1；而 GA 在
日志里把这条警告写成 `##[warning]<文件>:<行>:<列>: <消息>`。`extractFailureDigest` 此前只认三类
形状（`##[error]` 注解、带 `error <码>:` 的编译器诊断、判据级 `[红]`/`[skip]` 与 vitest `FAIL`
块），这一行落空 ⇒ `--brief`、relay 评论与 PR 描述镜像同时读成「0 条可识别的失败行」。

| 面       | 动作                                                                                                                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 摘要抽取 | `parsePoint` 新增 `WARN_ANNOTATION` 分支：`^##[warning]<文件>:<行>:<列>: <消息>` ⇒ `kind: "warning"`、`text = <文件>(<行>,<列>): warning: <消息>`；不带代码位置的 `##[warning]`（runner / 缓存那类）仍按噪声丢弃，不冒充失败点 |
| 用例     | `tests/ship-ga-logs-digest.test.ts` 第 ⑥ 组：带位置的警告进摘要且点出文件行号、无位置的基础设施警告回空、重复行只留一条                                                                                                        |

**边界（刻意的）**：这一形只加读数，不改三态、不改退码、不拦合；`extractFailureWindow` 的
失败窗口仍按 `##[error]` 取，不动（窗口是另一件事，摘要只回答「红在哪一行」）。

**逐笔对账**：`scripts/ship/ship-ga-logs-digest.mjs`（`WARN_ANNOTATION` + `parsePoint` 新分支）/
`tests/ship-ga-logs-digest.test.ts`（第 ⑥ 组三条用例）/
`changelog.d/2026-12-23-ga-warning-annotation-digest.md`。

#### 13.5.34 2026-11-06 GA push 档：镜像仓 master 的文档链并行执行者（任务 3 并行期）

新增 `.github/workflows/master-gate.yml`，在镜像仓 master 的 `push` 上跑文档链两格：

- **触发**：`on: push: branches: [master]`。镜像格 `git push --force HEAD:refs/heads/master`
  之后，判的就是被推上去的那一笔。并发 `push-master` + `cancel-in-progress: false`：
  master 上每一笔都要有自己的读数，后一笔不许把前一笔的结论掐掉。
- **命令与 CNB push 档逐字一致**（同一入口、同一旗标）：
  `node scripts/docs/render-doc-placeholders.cjs --check --autofix`、
  `node scripts/gates/check-doc-references.cjs`。`--autofix` 不改口径：它是「红了就地重渲染再判
  一次」，与既有入口同旗标。
- **检出面**：`fetch-depth: 0` + `lfs: true`；保留 `pnpm install --frozen-lockfile`
  （用户已定，不为省时间引入「无 node_modules 能否真跑」的未验证前提）。
  不复刻 CNB 的 `ifModify: docs/**`：两条命令都是秒级文本读，按路径过滤会在「代码改动
  破坏文档引用」时漏判（那类红的因在 docs 之外）。
- **失败可见性**：不回传 CNB、不改 `ship` 判据。红只出现在镜像仓 Actions + GitHub 通知，
  现场日志用 `pnpm ship --gh-logs <run-id|pr号>`（§13.10.13）。

**并行期纪律（本次只加这一侧）**：CNB push 档的文档链两格与 `COMFYAPP_CI_PUSH_GATES`、
`GATE_TIER_LEDGER` 一个字节不动。先跑若干轮合并、逐格比对两侧结论一致，再做切换 PR ——
出问题时才能分清是谁红。切换要同批做三处：从 `.push-stages` 摘两格、把
`COMFYAPP_CI_PUSH_GATES` 缩到四格（形态复核 / 安装 / 文档链两格 / 工作区出处）、
在台账里把撤出格登记为「GA `master-gate.yml` 承接」；`CROSS_LANE_SCRIPT_MIRRORS` 的
`每日安装依赖 ⇄ 安装依赖` 对账面同批失效（CNB push 此后没有安装格）。镜像出口另按
§13.5.33.3 挪成 `push` 事件下第二条平台池流水线，不占这份主列清单。

**已验证（ISSUE #3299 收尾，不再是推断）**：镜像格 `git push --force HEAD:refs/heads/master`
**确实每笔都触发 `push`** —— 公开只读 API 取 `master-gate.yml`（`on: push`）的 run 列表，
#36–#47 逐笔 `event=push success`，`head_sha` 与本仓 commit 逐字一致（含 `5fc65679` /
`b209aa05` / `2686e35b`），即「被推上去的那一笔」就是被判的那一笔。下面那条「未验证」的推断
到此有读数支撑。

⚠️ **但「有 push 事件」不等于「该 workflow 声明了 push」**（这一格是 #3299 换来的口径，
完整实测与三条判断见 launch-and-build §7.7.1）：同一时段 `package-desktop.yml`（`on:` 里
**只有** `schedule` + `workflow_dispatch`）在修好后**零 run**，修坏前却每笔 push 都长一条
`event=push`、`0` 个 job 的 failure run —— 那是**无效 workflow 文件**为每个到达事件伪造的空 run
（页面带 `Invalid workflow file` / `Unrecognized named-value` 注解，见 #3276）。所以：
**触发面只认 `on:` 那一份，不许拿 run 的 `event` 字段反推**；`event` 记的是「平台把哪个事件
投递到了这个 workflow」，不是「这个 workflow 声明了哪些事件」。看到「长出没声明事件的空 run」
先去查文件有效性，别改 `on:`。

#### 13.5.35 2026-11-09 CNB 侧退成「站内回读 + 平台池镜像出口」，只为承重而存在的格子退役（ISSUE #3378 收尾）

**改的是 CNB 主列的形状，不是承重锚。** §13.5.33.1 转正之后，`质量门禁` 这条
`pull_request` build 的实质工作只剩一件：站内读 GA 收尾 job 送回 `commit-statuses` 的结论，
把它折成本 build 的退码（§13.6「PR 跑绿才合并」）。push 事件下 `master 合并复核` 主列
判的是「合并后的树」，而文档链两格自 §13.5.34 起已由 GA `master-gate.yml` 同款逐字承接。
业主口径（08:25 指令）：「有些是因为之前 CNB 侧承重才使用的，现在没必要的就去掉，
能挪到 GA 侧的就挪过去」。

**逐格对账**（降级 ≠ 删除：`GATE_TIER_LEDGER` 的 retired 段逐条写明「现在谁跑」，
脚本与判据完整留盘；恢复动作 = 把 stage 加回配置 + 名字挪回清单 + 从 retired 摘掉）：

| 档               | 退役格                                                    | 性质                            | 现在谁跑 / 为什么摘                                                                                                                                          |
| ---------------- | --------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| PR               | `镜像身份` / `工作区复用读数` / `缓存槽读数` / `环境前提` | 自托管节点读数（恒退 0 或几秒） | GA `pr-gate.yml` 承接全部代码判据后，这条 build 不再判节点事实，四格无消费者。脚本留盘；每日档同名环境判据仍在                                               |
| PR / 桌包 / push | `令牌权限读数`                                            | `endStages` 读数                | 量 `CNB_TOKEN` 够得着哪些能力；CNB 主列已无写平台 / 出网动作，只剩每日档那一格（`每日令牌权限读数`）。`ci-token-scopes.mjs` 的 `whereItLives()` 收敛到每日档 |
| push             | `生成态文档与源同步` / `文档引用与权威源一致`             | 文档链判据                      | **挪 GA**：`.github/workflows/master-gate.yml` 同名 step（同款入口、同款旗标，§13.5.34 并行期逐格比对后才切换）                                              |
| push             | `安装依赖`                                                | 前提格                          | 只被上面两格吃 `node_modules`；两格挪 GA（它自己 `pnpm install`）后无消费者。`单跑单测·安装依赖` 的逐字相同真身改向 `每日安装依赖`                           |
| push             | `合并形态复核`                                            | 形态留痕                        | `check-branch-guard.cjs --merge-commit` 头注自承「真正的防线是平台分支保护，本条是形态留痕、不是那条防线」；主列撤掉后无对象。平台分支保护设置一字未动       |
| push             | `工作区出处`                                              | 自托管工作区出处判据            | CNB 侧不再有写盘判据，GA runner 无此概念（`ga-migration-checklist.md` G-19）。脚本留盘                                                                       |

**保留**：PR 档 `GA 回调结论回读`（§13.6 承重锚，把 GA 结论折成 `pull_request` build
的退码）、`push` 事件下 `GitHub master 镜像（平台池）`（GA 侧三份 schedule 与
`master-gate.yml` 的树来源）、`pull_request` 下 `GitHub 镜像同步（平台池）`（派发出口）、
两档 `失败立案`（`endStages`，红也要跑）。**没换锚**：保护分支 / `ship` 仍认那条
原生 `pull_request` build；`api_trigger_ga_verdict` 的 context 仍只是回读格的数据源。

**CNB 侧的形状变化**：`COMFYAPP_CI_GATES` 缩到 3 格（`GA 回调结论回读` +
两条无 stage 的 `COMFYAPP_CI_GATES_ELSEWHERE`），`COMFYAPP_CI_PUSH_GATES` 键随主列
一起删除（留一个空清单 = 「在册 ≠ 出勤」那族静默失效），`.push-stages` / `*lock_push`
/ `*push_fail_stage` 锚点退役，`push 失败立案` 内联进平台池镜像出口的 `endStages`
（`--lane push` 显式声明，红也要跑的语义仍由平台 `endStages` 保证）。

**逐笔对账（与 §13.5.33 同形）**：`.cnb.yml` 三份清单 / 两份登记表
（`AUTOFIX_DUTIES` / `INCREMENTAL_GATES` 的执行面从 `.cnb.yml` 扩到 GA
`master-gate.yml`，表内容不空转）/ `GATE_TIER_LEDGER` / `ci-oneshot-gates.mjs`
的 `source` 摘除 / `ci-token-scopes.mjs` 的触发口映射 / 两份顺序锚契约用例
（`ci-env-probe.test.ts` / `ci-image-identity.test.ts`）/ `doc-check-hook-wiring.test.ts`
的 `platformExecutor` / 本节 + 生成态镜像 / `changelog.d` 碎片，同批改动。

**边界（写进配置注释了，没假装已验）**：① 「保护分支是否把 `cnb/api_trigger_ga_verdict/*`
计成必需状态检查」的端到端合并按钮实测仍缺 `repo-manage:r` 令牌没坐实 —— 这正是
承重回读格不能删的理由；② GA `master-gate.yml` 当时的 `--check --autofix` 就地重渲染
写的是 GA 自己的工作区、不回写 CNB，`docs/generated/**` 的镜像带不带由本地
D0「文档源 ⇄ 生成态镜像同批」判据守（§13.5.5）—— **这一整格已随 #3586 退役**：
镜像退出入库产物后，GA 那份 workflow 只剩 `check-doc-references.cjs` 一条纯文本
判据，不写工作区也不判镜像（见本节开头那张表）；③ `push 失败立案`
内联进平台池出口那一跳已在 push 节点上实测：因为照抄了自托管那句 Windows
PowerShell 编码前缀，整格 `sh` 退 127（ISSUE #3453）—— 修法是把该格收成 Linux 原生
`node scripts/ci/ci-pr-failure-issue.mjs --no-block --lane push`，并给平台池镜像的
Dockerfile 预装 `cnb` CLI（立案脚本的判决链要起 `cnb` 子进程；不装会「绿着空转」）。
失败出口另由每日 `镜像漂移判据` 兜底。平台池 `CNB_TOKEN` 的 scope 边界另见 #3457。

#### 13.5.36 2026-11-10 PR 主列迁平台池：自托管节点退出 PR 路径（ISSUE #3478 / #3474 评估）

**改的是主列在哪台机，不是承重锚。** §13.5.35 之后 `质量门禁` 主列只剩一格
`GA 回调结论回读`（+ endStages `PR 失败立案`）—— 两件纯 API 动作，不吃
`node_modules`、不碰 Windows 特性，自托管的算力与缓存对它没有对象（#3474 评估的
结论）。整条流水线迁平台池 Linux（`cnb:arch:amd64` + `cpus: 1` + `.cnb/ci-image`
Dockerfile 预装 `cnb`，与两条镜像出口同族），自托管节点自此退出 PR 路径：
PR 期间开发机零打扰，代价是平台池 1 核 × 分钟级（#3429 四档实测无核数敏感度）。

**这是对 #1993「门禁主列永远自托管」的显式推翻**（§13.5.3.4.1.4 保留为历史并加了
射程修订注，其「两道门」判据继续守着仍在自托管上的每日 / 单跑 / 打包 / GA 判决回调
四条手动口）：那条决定的射程是主列还扛三十七格重判据的时代（核时计费 + 并发挤占）；
判据走光后顾虑消失，镜像出口（#3418）先走出第一步，本节把主列也交出去。
fail-closed 承重锚一字未动：「GA 回调没终态 ⇒ 判红」（§13.6「PR 跑绿才合并」），
保护分支 / `ship` 仍认那条原生 `pull_request` build。

**逐笔对账**：`.cnb.yml`（`pull_request` 块重写、`*pr_fail_stage` 锚点退役、
`.gates` 回读格收 Linux 原生 script、`.common` 注释改记射程）/
`no-platform-ci-config.test.ts`（锚点计数的例外清单纳入质量门禁 + 专用形态段：
平台池标签 / 无 `namespace: group` / 不吃锚点 / script 无 PowerShell 前缀与 cp936 /
锁仍是 `pr-$CNB_PULL_REQUEST_IID` 这把钥匙唯一的用户 / `.gates` 段 script 判据）/
本节 + 生成态镜像 / `changelog.d` 碎片，同批改动。

**边界**：`PR 失败立案` 与 `push 失败立案` 同形收 Linux 原生 script（#3453 那一刀的
教训已写成契约断言：PowerShell 前缀 / cp936 不许进平台池格）；立案格要的 `cnb` CLI
由 Dockerfile 预装（#3457 端到端坐实）；`COMFYAPP_CI_GATES` 三格清单是**文本级契约**
（`ci-gate-names.mjs` 解析自配置原文），不随 runner 走 —— 一字未动。

#### 13.5.37 2026-11-10 依赖面缓存槽退役：执行面为零，机制留档、活件留盘（ISSUE #3479 / #3474 评估）

**退役的对象**：依赖面缓存槽三件 —— `缓存槽读数` 格（#2022 第二增量）+
`ci-slot-apply.mjs` 执行档（`applySlot` / `clearJobLink` / 配额与 TTL 淘汰器）+
`COMFY_CI_SLOT` 开关。退役的判据是**执行面为零**：`.cnb.yml` 活配置对开关与执行档
的置点为 0（PR 档薄化后不再装依赖，GA pr-gate 的安装 step 接管；其余安装格从不置
开关）—— 「判据在场、执行者不在场」的反向形态：执行者被撤、代码还在。

**不在退役之列的两件活件**（同一份文件里各剪一半，引用面逐个核过）：

| 活件                                     | 是什么                                                                                                        | 谁在用                                                                                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `ci-cache-slot.mjs` 的**根推导**         | 四套常驻根共用一份 `pnpm store path` 卷推导（§12.12：两处各问一次就会有两份「槽在哪」）                       | `ci-build-cache-slot.mjs`（构建缓存槽）、`publish-desktop-bundle.mjs`（成品）、`tauri-tools-cache.mjs` / `ci-actionlint.mjs`（工具镜像） |
| `ci-slot-apply.mjs` 的**槽锁与盘面原语** | `acquireSlotLock`（建槽前互斥）、`hasRoomForSlot` / `statfsFreeBytes`（盘够不够，向上找最近存在祖先那条口径） | 构建缓存槽（执行者已随 #3504 迁 GA：`daily.yml` / `oneshot-build.yml` 置 `COMFY_CI_BUILD_CACHE=1`）与发布 Bundle                         |

**顺手核清的一个误判**：评估单曾写「退役 `ci-cache-slot.mjs` / `ci-slot-apply.mjs`
两份文件」—— 引用面核对发现两份文件各有一半是活件的共用底座（构建缓存槽的锁原语
与根推导都从它们 import），**整删会把还在承重的构建缓存槽一起删掉**。所以这一刀的
真实形状是「剪掉依赖槽半边、保留共用半边」，`check-dead-exports` 硬闸在裁剪后
兜住「导出无人消费」的残留。

**边界（如实记两条）**：① 构建缓存槽**没有自己的淘汰器** —— 此前唯一的淘汰器
（`pruneSlots`）属于依赖槽，随退役消失；构建缓存目录按构建面指纹分、量级 = 工具链
变更数，暂不淘汰，哪天要补按同一纪律「先有读数再有动作」。② 显式出口
`COMFY_CI_CACHE_ROOT`（「这台机器想把缓存放另一块盘」）只覆盖依赖面那套槽，
随它退役；构建缓存 / 成品 / 工具三套根各有自己的显式出口，不受影响。

**逐笔对账**：`ci-cache-slot.mjs` / `ci-slot-apply.mjs` / `ci-install-deps.mjs`
（槽支路与死话术剪净，`pnpmInstallFingerprint` 指纹账本与「依赖面没动就不装」判据
一字未动 —— 那是「装没装对」的判据，不是槽）/ 三份测试重写或裁剪
（`ci-cache-slot-quota.test.ts` 删）/ `.cnb.yml` 失真注释改记退役口径 / 本节 +
§13.5.3.4.3 退役横幅 + 生成态镜像 / `changelog.d` 碎片。

#### 13.5.38 2026-11-11 两件工作区读数判据退役：孤儿脚本落账（ISSUE #3480 / #3474 评估）

§13.5.35 把 `工作区复用读数` / `工作区出处` 两格从流水线摘下时说了「脚本留盘」；
#3474 评估把它们归入「执行面为零」，#3478 / #3504 两轮迁移之后这个判据更硬 ——
CNB 侧再无任何会写工作区的判据，两份脚本只是无调用的孤儿。本轮退役：

- `ci-workspace-probe.mjs`（工作区复用读数；结论「每次新建目录」已在
  §13.5.35 的 retired 段留档）与 `ci-workspace-provenance.mjs`（工作区出处；
  push 树级校验档退役后无对象）+ 两份用例，import 图核实零外部引用后删除。
- `.cnb.yml` 两段退役叙事改写为简短退役注；`no-platform-ci-config` 的
  retired 段两行「脚本留盘」改「已随 #3480 退役」。
- 引用面里的**注释**引用（`git-dir.mjs` / `ci-token-scopes.mjs` /
  `ci-autofix-duties.mjs` / `git-dir-literal-scan.mjs`）是共享惯用法的出处指引，
  不构成 import —— 随各文件下次触碰时顺手更新，本批不动。

#### 13.5.39 2026-11-11 GA 判决回调流水线迁平台池：自托管节点退出判决必经链（ISSUE #3529 / #3528 现场）

**改的是判决回调在哪台机，不是三态退码。** `api_trigger_ga_verdict` 的
「GA 判决回调（骨架·休眠）」是每条 PR 判决的必经链：GA pr-gate 收尾 job 起这条
build，`GA 结论判定` 把 GA 送回的 verdict 折成三态退码，主列「GA 回调结论回读」
读它的终态（fail-closed）。#3528 现场：它是 #3504 迁移后 CNB 侧**唯一**还钉自托管
的流水线，节点 runner 连接掉 ⇒ build 死在 prepare（`runner not connected`），
fail-closed 把 error 送回主列，**所有 PR 的判决变红** —— 与代码无关，与「开发机
几点睡觉」有关。整条迁平台池 Linux（`cnb:arch:amd64` + `cpus: 1`，与质量门禁 /
镜像出口同族）后，CNB 侧再无任何钉自托管的活流水线。

**迁移的形态**：判定逻辑**保持内联**（`git.enable: false` 时工作区没有代码，调不了
`scripts/` 下任何入口 —— 这是当初内联的原因，不是惯性），从 PowerShell 换 **sh**
（`$env:` 取值 → `${VAR:-}`、`-contains` → `case`，三态退码 `exit 2 / 0 / 1` 与
身份日志逐字同语义）。锁仍 `*lock_ga_verdict`（同 PR 连派发的互斥）；
`git.enable: false` 在平台池上照常生效。

**里程碑记一笔**：至此 `.cnb.yml` 活配置的 PowerShell / cp936 调用**归零**
（此前 41 处），cp936 外壳族（`ci-cp936-exit` / `ci-console-encoding` /
`ci-cp936-glyphs` / `ci-cp936-write`）从 CI 面完全退出 —— 它们的判据与用例留盘
（本地 Windows 开发场景仍可能用到），退役另立单据评估。

**逐笔对账**：`.cnb.yml`（`api_trigger_ga_verdict` 块重写）/ `no-platform-ci-config`
（例外清单收编判决回调 + 专用形态段 + 判定脚本断言换 sh 形态，PowerShell 残留
零容忍）/ 本节 + 生成态镜像 / `changelog.d` 碎片，同批改动。

**边界**：首次真验看下一个 PR build 的 `GA 结论判定` 读数（平台池上跑一次）；
fail-closed 语义与 5m 预算一字未动 —— 迁歪的表现是那格红，不是假绿。

#### 13.5.39.1 回调 build 带上 PR 标题：从「都是 API custom event」到「认得出是哪张 PR」（ISSUE #3981）

**改的是那一列的显示，不是三态退码。** CNB 构建历史里每条 `api_trigger_ga_verdict`
的 build 此前一律显示平台缺省标题 `API custom event` —— 一排下来分不清哪条属于哪张 PR，
只能点进去看。三处读数说明这是**一个漏填的请求字段**，不是「事件名/流水线名决定显示名」：

| 读数     | 内容                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------- |
| 请求体   | `ci-ga-verdict-callback.mjs` 的 `startBuildRequest()` 只送 `branch / env / event / sha / sync`，**没有 `title`**       |
| 平台契约 | `dto.StartBuildReq.title`（"构建标题。Build title."）是独立字段；`dto.LogInfo.title` 就是列表那一列                    |
| 旁证     | `GET /{repo}/-/build/logs?title=` 的说明是「构建标题关键字；**无标题的构建不会命中**」—— 本仓这一类 build 一直命中不了 |

流水线 `name`（`GA 判决回调（骨架·休眠）`）与那一列**不是同一个源**，所以「改流水线名」
这条路从一开始就走不通；§13.5.33.1 那句「`name` 不改名」也因此没有被这条动到。

**落成三件**：

| 面                                      | 动作                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/ci/ci-ga-verdict-callback.mjs` | 新增 `buildTitle(title, pr)` → `<标题> (#<号>)`（空白折叠成单行、超长截断、号不是数字就不拼号）+ `resolveCallbackContext()` 读 `GA_PR_TITLE` / `--title`；**拼不出来就不写 `title` 键**（回落平台缺省，不发明「无标题」这一形态）                                                                                       |
| `.github/workflows/pr-gate.yml`         | 收尾 job 前**一步**把标题写进 `GITHUB_ENV`（`取 PR 标题（写进 GITHUB_ENV）`，入口唯一：`scripts/ci/ci-ga-verdict-title.mjs`）。⚠️ 第一版写成「自动档读 `pull_request.title` / 按需档读 API」两步 —— 前者的判据根本不存在，#3980 已订正为「读 `client_payload.pr_title`」，见 §13.5.39.2                                 |
| 判据                                    | `tests/ci-ga-verdict-callback.test.ts`（拼装 / 不写键 / 号非数字）+ `tests/ci-ga-verdict-title.test.ts`（三条路径写**同一个键**、`pull_request.title` **不在取值面**、取不到一律退 2 且一个键都不写）；`tests/no-platform-ci-config.test.ts` 的 `GA_PR_INFRA_STEPS` 登记那个 step（它是**判决的显示面**，一步也不判红） |

**为什么走 `GITHUB_ENV` 而不是各步各读一遍**：两条触发形态的标题来源不同，
但下游只认一个键 —— 否则「按需档的回调又变回无标题」是只修一半的那种形态
（与 §13.5.33.1「两条触发形态都读」同一个教训）。

**边界**：标题的成败**不进判决**。`按需档补 PR 标题` 带 `continue-on-error`，
`main()` 取不到标题一律退 2 并说清是哪一件（没有 `GITHUB_ENV` / 号不是数字 / 没令牌 /
平台非 200 / 请求抛异常 / 标题空白），而 `把结论送回 CNB` 那一步的退码口径一字未动 ——
缺标题只让那条 build 回落平台缺省。

#### 13.5.39.2 「还是都叫 API custom event」：取了一个本 workflow 上不存在的上下文字段（ISSUE #3980）

§13.5.39.1 合并后，构建历史里 100% 的 `api_trigger_ga_verdict` build 仍是
`API custom event`（#3980 的现场读数：改动合并后 5 条回调 build 的 `title` 逐条都是缺省值）。
根因不是「请求体没送 `title`」——那一半已经修好了——而是**标题根本没取到**：

| 读数           | 内容                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 触发面         | `pr-gate.yml` 的 `on:` 只有 `repository_dispatch` / `workflow_dispatch`，**没有 `pull_request`**                                  |
| 后果 ①         | 第一步 `记下 PR 标题（自动档）` 的 `if: github.event.pull_request.title` 恒假 ⇒ 这一步**从来没执行过**                            |
| 后果 ②         | 第二步 `if: !github.event.pull_request.title` 恒真，但 `CNB_PULL_REQUEST_IID` 表达式与它同一前提 —— 号取不到 ⇒ 站内读那一步也空转 |
| 真正的标题在哪 | 镜像格的 `client_payload.pr_title`（`scripts/ci/ci-mirror-payload.mjs` 的 `dispatchPayload`），`run-name` 用的就是它              |

**判据缺失是病灶**：`tests/ci-ga-verdict-title.test.ts` 当时只钉「两个触发形态写同一个键 /
取不到退 2」，一次也没问「自动档那一格的输入在这个 workflow 上存不存在」——
所以一条**恒假的分支**照样是绿的。

**修法（一条路一个入口）**：`scripts/ci/ci-ga-verdict-title.mjs` 内部依次回落
① `GA_PR_TITLE`（显式注入）→ ② `GITHUB_EVENT_PATH` 的 `client_payload.pr_title`
→ ③ 站内 `GET /{repo}/-/pulls/{n}`；workflow 侧两步并成一步（`取 PR 标题（写进 GITHUB_ENV）`，
`if: always()` + `continue-on-error`）。payload 里的 `pr_number` 顺带当站内读的号 ——
不再依赖「表达式算得出 PR 号」这个同一前提。

**回归判据**：`titleFromEvent` 只认 `client_payload.pr_title`，并有用例明写
`{pull_request: {title: …}}` **取不到**（钉死「不再读那个字段」这一条）；
`titleFromPull` 兼容 `pull_number` / `number` 两种信封。

**边界**：仍是显示面 —— 取不到标题只让那一列回落缺省，判决退码与 `GA_VERDICT` 一字未动。

**真验**：下一次 PR 的回调 build 的 `title` 应形如 `<PR 标题> (#<号>)`；
构建历史的读数是 `cnb build get-build-logs --repo moon-read/comfy-app-t3 --event api_trigger_ga_verdict`。

#### 13.5.39.3 回调的两枚前提在自动档上恒空：`||` 不回落空串（ISSUE #3998）

#3998 那一跑（`cnb-2vg-1k7gdc4e2`）读数是：`GA 回调结论回读` 等满 70m 预算报
`status 缺席 ⇒ GA 还没送回结论`。终态不是判据红，是**根本没有结论** —— 顺着查过去，
GA 侧的 `ga-verdict-callback` job 跑了，但「把结论送回 CNB」那一步自己退了 2：

```
[ga-callback] 前提不成立：预合并 sha 缺席或不是 40 位十六进制（回调必须绑 PR 预合并 sha）
```

**根因不在脚本的判据，在 workflow 那一行的取值写法**：

```yaml
CNB_PULL_REQUEST_MERGE_SHA: ${{ github.event.client_payload.cnb_merge_sha || '' }}
```

这一行只认自动档的 `client_payload`。看着「自动档恒有值所以够用」，实际不成立 ——
镜像格推那一刻 `CNB_PULL_REQUEST_MERGE_SHA` 在 CNB 侧可以是空的（`ci-github-mirror-push.mjs`
的 `resolveContext()` 对它**刻意不阻断**：「缺席不阻断 —— 那一格不读它」），payload 里
`cnb_merge_sha` 于是就是空串 ⇒ 回调这边 sha 判据 fail-closed 退 2 ⇒ CNB 侧那条
commit-status 从头到尾没被写过 ⇒ 主列白等预算到点判红。

**同一个病灶的另一半**：`CNB_PULL_REQUEST_IID: ${{ github.event.inputs.pr_number || github.event.client_payload.pr_number || '' }}`
这条「两条触发形态都读」的写法在**自动档上也是空转** —— GitHub 的 `||` 是**表达式语法**，
只在左侧为 `null` / `false` 时短路；`github.event.inputs` 这个键在 `repository_dispatch`
上**存在且为空串**，空串不算假 ⇒ 永远取到空串、回不到 `client_payload`。
（也正因为「空串不算假」，`||` 那侧写什么都救不回来 —— 只能先按事件分形态。）

**修法两层，同指向一份字段名**：

| 层       | 改动                                                                                                                                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| workflow | 两枚都改成 `github.event_name == 'repository_dispatch' && github.event.client_payload.X \|\| inputs.X \|\| ''` —— 先分形态，`\|\|` 两边才各是「这个形态下真的会空」的取值；`workflow_dispatch` 补 `merge_sha` input（按需档把结论送回 CNB 要的正是这一笔） |
| 脚本     | `ci-ga-verdict-callback.mjs` 自己读 `GITHUB_EVENT_PATH` 的 `client_payload`：取值顺序 **显式旗标 → payload → 环境变量**。环境变量那条路留着给「payload 里没有这个键」的老形态；`--sha` / `--pr` 仍是手跑复验的显式覆盖                                     |

**为什么脚本那层必须独立**：workflow 的表达式只在 runner 上算得出来，本地跑不出来；
而「前提从哪来」是这个脚本自己的契约。payload 形状与 `ci-mirror-payload.mjs` 的
`dispatchPayload()` 同源，两处读同一份字段名，不另立第二套。

**回归判据**：

- `tests/ci-ga-verdict-callback.test.ts` 的「前提取值口」那组：环境变量两枚都空时从
  payload 补回 sha / PR 号（**改动前这一格是红的**）；旗标仍压过 payload；payload 也缺时
  照旧退「没判过」，不编一个 sha。
- `tests/no-platform-ci-config.test.ts` 的 #3667 那一格改为钉「先按事件分形态」的写法 ——
  原来钉的是 `github.event.inputs.pr_number || github.event.client_payload.pr_number`，
  而那正是本条要拆掉的形状。

**边界**：判决链、三态退码、`GA_VERDICT` 折叠、`质量门禁` 的承重锚一字未动。本条只修
「前提送不进去」，不碰「判了什么」。

**真验**：下一次 PR 的回调 build 在 `cnb build get-build-stage --stageId stage-0` 里的日志应
形如 `callback sha=<40 位> ... sha_check=match`，且本 PR 的 `cnb/api_trigger_ga_verdict/*`
status 有终态（不再是「缺席」）。

### 13.6 分支与合并策略

- 功能分支：`feat/<short-desc>`；修复分支：`fix/<issue-id>-<desc>`。
- 合并方式：优先 **Squash Merge**（保持主干线性、单 PR 单提交）；大型重构可 Rebase。
- 项目主分支为 **`master`**；禁止直接 push 到 `master`；所有变更走 PR + Review。
  **`master` 同样禁止直接 commit**（连「先提交到 master 再推」也不行）——
  本条的强制口径见下方 13.6.1。

**这条流程有编排入口：`pnpm ship`**（§12.20「能做成工具的就做成工具」的标本）。在它之前，
「分支 → 提交 → push → PR → 等 CI → 绿了合并」由每个执行者临时手敲一遍，而每一套走法都可能
在它自己没想到的地方静默判错：其中一套实测把平台信封上的 HTTP `status: 200` 读成流水线终态
（非 JSON 输出里两个字段同名，`grep '^status:'` 恒取到 200），于是对一条**从没跑起来**的 build
白轮询几十次。`ship` 只**编排**既有执行者（pre-commit、pre-push 的 `check:premerge`、平台 build），
一次也不自己判 —— 四条红线因此都是「不许把别人的结论换成自己的」：

| 红线                  | 含义                                                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 显式动作不许被推断    | `--merge` / `--close-issue` / `--clean-branch` / `--reap` 都要人点名，默认止于「CI 出终态 + 打印下一动作」；`--close-issue` 只跟在**验真的合并**之后，误带在没有合并的那一跳上 ⇒ 退 2 并说明原因                                                                          |
| 终态只认两个原值      | build 的 `data.status` 与 PR 的 `is_merged`（都取自 `cnb … -v` 的 JSON 里的 `data.*`）；信封上的 HTTP `status` 与流水线过没过毫无关系                                                                                                                                     |
| 不另立判定、不藏绕过  | 结论必须来自既有执行者的原值；不 `git add -A`（暂存面由 `--add` 逐个点名，它同时打印「暂存了什么、还有什么没暂存」；点名即**封闭面**，index 里另有未点名的文件 ⇒ 退 2，见本节末「`--add` 是封闭暂存面」那一段）、不 `--no-verify`、不 `--force`、不改历史、不代写提交信息 |
| CI 红了先取读数再归因 | `pnpm ship --diagnose [sn]` 取失败格与失败行（§13.10.13），归因仍归 `scripts/gates/base-check.mjs`（§13.6.2）；「PR 跑绿才合并」是纪律而不是习惯（§13.5.25）                                                                                                              |

用法全表与失败语义的**脚本侧台账**在 `scripts/ship/ship.mjs` 文件头（与 `ship-core` /
`ship-platform` / `ship-claim` 等分模块同族）；**代理侧的执行说明**在 project Skill
`.qoder/skills/ship/SKILL.md`。规范各处不重抄旗标清单——抄一份，下一个旗标加进来时它就是第二次脱钩。

**跑完（或跑到一半）之后「每一格现在什么状态」有只读统一出口：`pnpm ship --status [<PR号|分支名>]`**（ISSUE #3811）。它把 PR 存在与合并态 / CI 终态（与轮询同一份分类器，含 GA 回读说明）/ 标题认领单子的关单状态 / 本地上一次跑的落盘结论摆到同一张屏上，替掉「手敲 grep 翻自己的运行日志」——日志是那块屏幕的过去，平台的原值才是现在。退码复用既有码表（0 绿/已合并 · 1 CI 红或没提过 PR · 2 没结论 · 3 冲突 · 4 CI 无终态）；CI 红只念一行判决、深挖仍归 `--diagnose`（不抄第二份逐格读数）。判据与边界只有一份出处：`scripts/ship/ship-status.mjs` 文件头。

**这一跑自己的「走到哪了 / 结论」也落在盘上：`.git/ship-result.json`（ISSUE #3206 / #3923）。** ship 每一轮**开跑即写**（write-ahead，`status=running`），随每行读数更新状态快照（`status` / `branch` / `sha` / `repo` / `pr` / `exitCode` / `conclusion`），并追加**带时间戳的事件**（`start` / `stage`（含结构化 `facts`）/ `conclusion` / `finished` / `interrupted`）；落盘是**原子替换**（先写同目录临时文件再 rename），另一只轮询的眼睛不会读到半截 JSON。后台跑 ship 时，进度用只读口取：`pnpm ship --result`（人读摘要 + 事件时间线）或 `pnpm ship --result=json`（原始 JSON），**不要 `sleep + grep` 自己的运行日志** —— 日志是那一块屏幕的过去，落盘读数是进程自己写下的现在；`running` / `interrupted` 一律是「没给结论」，与退码 `2` 同口径，不许读成通过。**只读单件动作自己不落盘**（`--result` / `--status` / `--whoami` / `--branches` / `--claims` / `--diagnose` / `--stage-log` / `--gh-logs` / `--gh-prs`）：查询自己再写一份进去，会把后台那一跑的活读数覆盖掉 —— 轮询的眼睛不能毁掉它正在看的东西。平台侧「PR / CI / 关单」的现在仍走 `pnpm ship --status`（上一段）。判据与形状只有一份出处：`scripts/ship/ship-result.mjs` 文件头。

`--result` 的**退出码反映被跟踪那一跑的死活**，不是「这次读成功」（ISSUE #4764）：还在跑 ⇒ `4`（无终态，不是 0）、被打断 ⇒ `2`、读不出来 ⇒ `2`、收口了照抄那一跑的 `exitCode`；没有上一次（`missing`）仍是 `0`（合法读数「还没跑过」）。收尾结论行同样不复用写链码表词 —— 只读口与写侧快动作（建单 / 评论 / 领取 / 重派 CI）共用 `finish()`，它们的 `0` 只表示「这一件做完了」，末行念「单件动作完成（**不代表**写链绿到终态）」，不会在 running 的后台跑旁边打出「全绿到终态」。写链结论词与 `pnpm ship:wait`（另走落盘 JSON 字段判定）一字未改。旗标面「单件动作」的判据只有一份：`scripts/ship/ship-args.mjs` 的 `singleActionSettled`。

**工作模式：全托管与逐步确认（ISSUE #3512）。** 四条红线没有为模式开口子 —— 模式是
**打包旗标的显式别名**：`pnpm ship --mode auto` 在语义上等于人亲手给了
`--merge --close-issue --clean-branch` 三枚旗标（展开发生在解析层、所有阶段之前，
阶段表不认识「模式」这个词），「显式动作不许被推断」由「模式本身是人点名的」这一格守住，
终态仍只认 build 的 `data.status` 与 PR 的 `is_merged` 两个原值。两种模式：
**`--mode auto`**（全托管：CI 绿 ⇒ 合并 ⇒ 验真关单 ⇒ 删这次那条分支，一次跑完）与
**`--mode confirm`**（同一组动作，但合并 / 关单 / 删分支每一步先问一句 `[y/N]`，读自
stdin）。confirm 的回答不是 `y` / `yes`（含 EOF / 非交互）⇒ 该动作**未授权**：跳过、
当场念出手动出口，收尾结论行**之前**汇总跳过清单 —— 跳过不是失败（与默认不给
`--merge` 的那一跳同状态），但**跳过必须被读出来**，不许在屏幕上长得像执行过。
CI 已经红的那一跳不问合并（问了也会被验真守卫拒掉，照旧退 1）；被拒合并的那一跳，
关单 / 删分支整体跳过 —— 它们的守卫是「合并验真过没有」，硬跑只会落一串「没跑起来」，
而人说的是「不要继续」，那不是失败。默认（不给 `--mode`）行为一字不变；模式与单件动作
（`--claims` / `--diagnose` / `--reap` 等）互斥走既有清单（展开后守卫点名的是展开面）。
词表只有 `auto` / `confirm`，词表外 / 重复 / 缺值 ⇒ 退 2 不静默收下。
实现收在 `scripts/ship/ship-mode.mjs`（词表 / 展开 / 确认应答，与 `ship-args` 同一档
「跟着命令行长什么样动」）；确认应答对「stdin 断流」fail-closed —— EOF 时 readline 的
question 可能永不定案，实现里让回答与流断开赛跑，先到者收口。

**合并验真读的是「合并后的那一笔提交」，不是刷新前的远端跟踪引用（ISSUE #3465）。**
`--merge` 合并成功后要回读两件独立事实：PR 的 `is_merged`，以及本轮碎片真的落在合并提交里。
后者此前用 `cat-file -e <origin/master>:<碎片>` 查，而 squash 合并回执与 git 服务端 ref 传播之间
有一个窗口——窗口内本地 `origin/master` 仍指向上一笔，本轮净新增的碎片必然查不到，于是
「`is_merged=true` + `碎片在主干顶端=false`」把合上了读成退 1。旧码确实先跑过
`git fetch <远端> <主干>`，但验真随后读的是那条引用、不是合并回执给出的那笔提交，两处读数取自
不同时刻的对象。现在 `mergeAndVerify` 仍先 fetch，但「主干顶端」只认平台回执里的
`mergeData.sha`：`git cat-file -e <sha>^{commit}` 判合并提交对象在不在本检出、
`git cat-file -e <sha>:<碎片>` 判碎片在不在合并提交里。两条边界与 #3059 同一口径——
**① 对象没同步到本地（或回执没给 sha）⇒ 这一格没有测量对象，落 `READOUT_MISSING`（退 5）、
不落红、不重复合并**，合并事实以平台 `is_merged=true` 为准（「拿不到测量 ≠ 测量结果是红的」）；
② 对象在、碎片确实不在，或平台明确 `is_merged=false`，仍按事实退红，新口径不是绕过口。
`tests/ship.test.ts` 那组 ISSUE #3465 用例逐条钉住「`cat-file` 查的是 mergeSha、一次也没问
`origin/master`」，避免下一次换旗标 / 换分支时又漂回去。

**关单那一跳要在单子内回帖一条「改动情况」（ISSUE #3680）。** ship 的收尾状态评论只有
模板那两行（「已接单」/「开发结束」）—— 单子内页看不到改了什么、也看不出是哪条 PR 合的，
派发者要自己点开 PR 才能对上号。所以**关单时（或关单后当即）执行者要在单子内回帖一条
「改动情况」**：根因一句、改了什么、落地 PR 号与合并 sha、用例 —— 让人不看 PR 也能对上号。
内容是判断，由执行者写，**ship 一次也不代写**（与「不代写提交信息」同一条纪律）；它是
交付纪律、不是钩子判据 —— 做成闸只会收获一串为闭嘴而补的空帖（与 §13.12 同一条理由）。

**阶段 0 有一格「预付」：D0 预跑**（ISSUE #3200）。`git commit` 触发 pre-commit 之前，
先把钩子 D0 组（§13.5.8.2.1）那批只读形态判据跑一遍，**所有红一次报齐** ⇒ 落 `1` 停手，
与「提交钩子会拦下它」同权。省的是往返：钩子 D0 带 `set -e`，一次红就截断、后面的不跑 ——
多处形态错原本要一处付一次提交往返，预跑红不短路，一次修完再 ship。三条边界：
**清单只有一份出处** —— 从 `.githooks/pre-commit` 的 D0 组解析 `run "<标签>" <命令>` 步骤行
（与 `check-gate-executors.cjs` 认的是同一批行），不抄第二份，钩子加一步预跑自动跟上；
取不到清单（文件不在 / 区间不闭合 / 读出零步）⇒ 念「取不到」跳过、不冒充结论，提交时钩子照判。
**不另立判定** —— 每步按原样命令起子进程，红不红只看各判据自己的退出码；有步骤没跑起来
（退出码取不到）落「没跑起来」家族，不念成「有事实是红的」。
**成本明说** —— 预跑是双付（提交钩子还会再付一遍），所以有显式关闭旗标
`--no-preflight-d0`（用法见 `ship.mjs` 文件头）；跳过条件各念一行（dry-run / 带 `--add` ⇒
暂存面还没成形、预跑没有对象 / 依赖没就绪），暂存面为空静默跳过（提交段本来就跳过），
跑了就报总耗时。依赖新鲜度那一步不双付（阶段 0 刚跑过同一判据的 `--json` 形态）。
机制层 `scripts/ship/ship-preflight-d0.mjs`、接线 `scripts/ship/ship-preflight.mjs`；
清单漂移由 `tests/ship-preflight-d0.test.ts` 对真钩子钉住。

**阶段 0 还有一格「合并态复算」：一处登记的清单，在合出来的那棵树上过不过**（ISSUE #5560）。
立案现场是 #5548：并行两支各改 `scripts/gates/.ts-nocheck-baseline.json`，本地把
`origin/master` 并进源分支得到的那棵树 `check-ts-nocheck-ledger.cjs` 退 0、台账与源分支
逐字节相同，而平台合成的合并态上同一份判据红在「台账是旧的」—— 这类清单的每一格是
「路径 ⇄ 分类 ⇄ 理由」的三元组，两边在**文本**上不冲突、在**语义**上互相撤销时，git 一声不响。
所以推送前由 ship 主动造那棵树：`git merge-tree --write-tree <基线> HEAD`（**只读**：不建
worktree、不动工作区与暂存区、不写任何 ref），把这一簇登记过的清单换成合并态的版本铺到一份
临时快照上（基线树 + 合并态的清单，跑完即删），再用 `--root <快照>` 跑**既有判据** ——
红不红只看判据自己的退出码，ship 一次也不判（硬规则 28 红线 ③）。
判据面登记在 `scripts/ship/ship-merge-state.mjs` 的 `MERGE_STATE_GATES`，入表三条缺一不可：
① 判的是一份「一处登记、人人改同一行」的清单；② 判据纯读文件、秒级（这一格每轮 ship 都跑）；
③ 判据认 `--root`（`scripts/gates/gate-root.cjs` 是那半句的唯一解析，缺值退 2 不许猜一个根）。
今天入表两条：`check-ts-nocheck-ledger.cjs`（台账）与 `check-gate-thresholds.cjs`（阈值账）。
三种读数各走各的路：**判据在合并态上退 1 ⇒ 落 `1` 停手**（那是提交钩子看不见、只有平台
看得见的红，下一动作是 `git merge <基线>` 把合并态解出来再按判据原话修清单）；
**不可测 ⇒ 念出来、但不动这一轮的结论**（老 git 没有 `--write-tree` / 基线取不到 /
与基线有冲突建不出树 / 快照装配失败 / 判据自己退 2）：它答的是「我量不出来」，
把它压成 `NOT_RUN` 会让一次本来全绿的 push 变成「没跑起来」，甚至盖掉后面真正红的那一格
（§13.5.25 的「降档永远要被读出来」是同一条口径：读得出来，但不冒充结论）。
**它刻意不量 HEAD 那一侧** —— 本地树「绿」正是 #5548 骗人的那个读数，拿它做对照只会把
一大批本来就在本检出上绿的判据拉进来。判据与接线由 `tests/ship-merge-state.test.ts`
（真仓库 + 真合并态：台账换成一版陈旧豁免必须红）与
`tests/ship-preflight-merge-state.test.ts`（红 / 不可测 / 用完即删 / dry-run 不发音）钉住。

**`git commit` 那一跳有单独的墙钟预算，且「预算到点」与「门槛拦下」是两件事
（ISSUE #5585 / #5579）。** 与 push 同族（#4753）：ship 的执行器曾给所有命令统一
180s，而 D0 形态档在慢机上实测 322~381s（快机 11~17s）。commit 预算默认 600s，
慢机可用 `COMFY_PRECOMMIT_TIMEOUT_MS` 抬（与复算预算同一个解析器，非法值回落默认）；
空提交那一跳同口径。判据一条未松绑，pre-commit 原样跑。

更要紧的是**超时之后怎么收口**（#5579 的现场）：`spawnSync` 的 timeout 只杀直接
子进程（`git`），pre-commit 钩子会继续跑完、提交可能**实际落地**，而 `status=null`
被读成 `-1` ⇒ ship 报「提交被门槛拦下」，HEAD 却已经前进。现在 `git commit` 统一
经受控执行器 `scripts/ship/run-commit.mjs`：它用异步 spawn 拿到 pid，到点按硬规则 3
的唯一入口（`kill-process-tree` / `reap-process.mjs`）**回收整棵树**，再回读 HEAD：

- HEAD 前进 ⇒ `timeout_committed`：念「提交实际落地」并继续（不是红）；
- HEAD 未前进 ⇒ `timed_out`：念「预算到点、已回收、HEAD 未前进」，落 `NOT_RUN`
  （退 2，**不是**门槛红；拿不到测量 ≠ 测量结果是红的）；
- 钩子真退非 0 且 HEAD 没动 ⇒ `gate_failed`：仍按原样念「提交被门槛拦下」并退 1；
- 执行器没给出可读结果 ⇒ `NOT_RUN`，不冒充门槛红。

`ship-exec.mjs` 的 `makeRunner` 对 `git commit` 做这一跳的分流（调用形状不变，
测试注入的 `run` 仍看到 `git commit`）；`ship-local.mjs` 的
`classifyCommitBudgetTimeout()` 只负责「先回读 HEAD、再下结论」。实现收在
`scripts/ship/run-commit.mjs` 与 `commitBudgetMs()`；用例
`tests/ship-commit-helper.test.ts`（真 git / 真钩子：成功 / 钩子红 / 超时回收整树）、
`tests/ship-exec.test.ts`（执行器分流）与 `tests/ship.test.ts`（三态分类与
HEAD 回读）钉住这一形。

**受控执行器必须把 `--message=` 之外的旗标一并透传（ISSUE #6328）。** 分流那一层此前只
从 argv 里摘出 `--message=` 交给 `run-commit.mjs`，执行器再重建 `git commit --message=<msg>`
—— `--rerun-ci` 的 `--allow-empty` 在两跳之间被丢掉，干净工作树上的 `git commit` 自然退 1；
钩子明明全过、HEAD 却没前进，ship 把这次「没 allow」读成「提交被门槛拦下」，让人去修一条
并不存在的红。现在其它旗标走 `SHIP_COMMIT_EXTRA_ARGS_B64`（与消息同一 B64 形状）原样带给
执行器，非法形状按空数组收；`--allow-empty` 透传后仍**不绕过钩子**（钩子退 1 照样
`gate_failed`）。正反用例在 `tests/ship-commit-helper.test.ts` 与 `tests/ship-exec.test.ts`。

**`--add` 是封闭暂存面：点名之外不许有「顺便」进提交的文件**（ISSUE #3597）。
`--add <路径>` 的语义是「这一笔的提交面 = 我点名的这些」，但 `git commit` 吃的是**整个
index** —— 两步之间没有收口时，任何在调用 ship **之前**就已经暂存的文件都会随本次提交
进历史：`git apply --3way` 解基线冲突留下的东西、手工 `git add` 过的、另一份并行检出
的在途工作被顺手带进来的。实测代价（#3596 的合并提交 `fc3f75c8`）：15 行
`scripts/gates/check-allow-builds.cjs` 上了主干，它既不在 `--add` 名单里、也没有配套用例，
事后要三张单子披露。`--add` 对这类文件**没有豁免力**：它只做增量 `git add`。
所以提交段在 `git add` 之后、`git commit` 之前读一次暂存面
（`git -c core.quotePath=false diff --cached --name-only -z`），逐条比对点名集合：
点名的是**目录** ⇒ 该目录下已暂存的文件都算声明过（`git add <目录>` 本来就是「这个
目录下我都认」）；其余已在暂存区的文件 ⇒ **这一笔退 2**，并逐个念出路径与三条出口
（补点名 / `git restore --staged` 撤出去 / 确认要一起走就显式 `--allow-staged`）。
判据本体是 `ship-local.mjs` 的 `classifyStagedSurface`（纯函数，用例在 `tests/ship.test.ts`）。
三条边界：**只在给了 `--add` 时判**（没给 `--add` 的那条路暂存面本来就由调用方负责，
脚本没有声明可收口，行为一字不变）；**读不到暂存清单落 `2` 而不是放行**（「拿不到测量
≠ 测量结果是绿的」，与 §13.6.2 同一条口径）；**`--allow-staged` 单独出现 ⇒ 退 2**
（没有 `--add` 就没有可放行的对象，与 `--as-merged` 没带 `--close-issue` 同一条纪律：
无执行者的旗标当场点名，不留一句沉默）。路径一律按 `-z` 原值读：`core.quotePath` 的
默认八进制转义与 `--add` 里的人写的原值逐字对不上，名单匹配会把「提前暂存的中文名
路径」判成「没这回事」—— 那样这一格就会在不该绿的时候绿。

**「这一笔我自己已经提交过」也有显式出口：`--no-commit`（ISSUE #3619 / #3676）。**
并行检出的工作树上常年挂着**别的会话**的常驻脏文件，而「树上哪些是我的」在 porcelain 里
没有可靠判据（长得一样）—— 所以跳过提交段由**人点名**：`--no-commit` 跳过提交段、不看
工作树，HEAD 原样进推送段；`--mode auto` 的纯合并一跳（改动已全部在 HEAD、PR 已存在）
靠它免掉重报一整串 `--add`。dry-run 的计划同步反映「不 add、不看暂存面、不 commit」。
push 及之后的各段原样照走，不新增也不绕过任何门禁。

**它有三种用法，差别只在「那几枚旗标还开不开口」（ISSUE #5489）。** #5489 之前
`--add` / `--message` / `--message-file` 一律退 2，于是「已经自己 `git commit` 过、
只想给 PR 标题兜一句、或只想让脚本核一遍『这些路径真的都在 HEAD 里』」这条**常态路**
没有形状：实测在一张 PR 上四次退回手敲 `git commit -F …` 再 `--no-commit`，
而这正是 §12.20 说「同一串手工命令被敲到第二次就该有名字」的形态。现在三态由
`noCommitModes`（`scripts/ship/ship-args.mjs`）**一处**判定：

| 形态                             | 这一跳替人做的事                                                                                                     | 冲突面                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 裸 `--no-commit`                 | HEAD 原样进推送段                                                                                                    | —                                            |
| `+ --add`                        | **核对**：逐条 `git status --porcelain -- <路径>`，有输出 ⇒ 那条没进 HEAD ⇒ 退 2 并逐条点名                          | —                                            |
| `+ --message` / `--message-file` | 提交段已跳过 ⇒ **不用于提交**，只在该分支取不到提交说明时兜 PR 标题（来源报 `fallback`，排在 branch-first 推导之后） | —                                            |
| `+ --allow-staged`               | 什么都不做                                                                                                           | **恒退 2**：暂存面根本不看，没有可放行的对象 |

`--add` 的核对是它在这一跳**唯一的执行者**：不核就放过去，「我说提交过了 / 它其实没进」
的代价是推一条缺内容的分支、白跑一轮 CI，而屏幕上写着「已提交过」。核对按**路径限定
查询的输空不空**判，不解析 porcelain 的路径（`core.quotePath` 的八进制转义与 `--add`
原值逐字对不上，与上面暂存面那一格同一个理由）。阶段 0 与提交段都会先念一行**形态读数**
（`noCommitModeReading`：这一跳干了什么、那两枚旗标各自去哪），免得「已由我自己提交过」
这句唯一的事实被读成「脚本核对过了」。

**解冲突后工作区还留着修正时，那一跳要把这些修正逐条念出来（ISSUE #5255）。**
`--no-commit` 的语义是「已提交的 HEAD 原样推进」，它与「合并后工作区里还有未提交修正」
组合时最贵：提交段跳过 = 这些修正不进 HEAD、也不进 PR，平台跑的是旧测试；人若误把
「本地已修」当成「已在 HEAD 里」，就会推一个内容落后的分支、白跑一轮 CI 才发现。
所以阶段 0 在检测到 HEAD 之外的未暂存 / 未跟踪改动时，逐条点名路径并念「这些改动不在
HEAD 里、平台不会看到」。这是显式**读数**、不参与退码（是否阻断另议）—— 做成硬闸会误拦
并行检出里别的会话的常驻脏文件（那正是 `--no-commit` 当初允许跳过提交段的理由）；
`--no-commit` 跳过提交段的语义一字未改。判据本体 `noCommitOutsideHeadReading`
（`scripts/ship/ship-local.mjs`，纯函数），接线在 `ship-preflight.mjs`，用例在
`tests/ship.test.ts`。

**同一把尺还有第三种误读：`cnb` 的退出码 `0` 不等于「这条命令做了事」**（ISSUE #2436）。
认不出的子命令打印的是**模块 usage**，而退出码是 `0` —— 于是「一次也没写」在终端上与
「写成功」逐字同形。现场：手工补落地评论时把命令名敲成 `cnb issues create-comment`
（仓里既有的正确形状是 **`post-issue-comment`**，`scripts/ship/ship-claim.mjs` 用的就是它），
`POST_EXIT=0` 当场被读成「写了」；独立回读 `list-issue-comments --sort -created` 才给出真相
—— 条数一条也没多（换正确名字后才 2 → 3）。
**脚本侧对这一族早有防线，而且是刻意的**：`scripts/ship/ship-exec.mjs` 的 `cnbJson` 以
「输出必须是可解析 JSON」为在场条件，拿不到 JSON 就落 `NOT_RUN`（= 那一格**没有结论**，
既不是绿也不是红，见上面退出码三态）。所以暴露面只剩**人手工那一跳**与任何绕开 `cnbJson`
新写的一次性脚本，而这一条**不新写门禁**（§12.20）：要买的是一句读数口径，不是第二轮子。
口径就一句 —— **`cnb … -v` 的结论只认 JSON 里的 `data.*`；退出码 `0` 既不许读成「写成功」，
也不许读成「取到了空结果」，要下结论必须独立回读对象本身一次。**
**取法也收成了一份出处**（ISSUE #3060，`scripts/platform/cnb-fields.mjs`）：信封解包（`cnbData`）、
缺键显式化（`readCnbField` —— 「data 缺键 X」与「信封形状不对」是两种 `ok:false`，从前它们
在读数上长得一样）、清单解包（`cnbRecords` —— `data` 数组 / 分页双层 `data.data` / 裸数组
三种形状一份出口）。`ship-*` 家族的取法点已经收口到这一份；类型收窄走谓词不走断言
（#3167 那条 `no-unsafe-type-assertion` 对断言收窄零容忍）。

**复用/落地判定的开放清单翻页终止先信平台规模读数**（ISSUE #4768）。`scanPullPages`
（`ship-scan.mjs`，复用与落地判定共用）旧判据只看「这一页不满页大小 ⇒ 到顶」，在
`list-pulls` 按 `-created_at` 排序、目标开放 PR 被新条目挤到后面页、而第一页恰好不满时
提前 `break`，把「有开放 PR」读成「没有」⇒ 新建重复 PR（#4767 与一直 open 的 #4762
同分支同标题同 head.sha，后者成悬空 PR）。平台响应明确带 `totalPages` / `total`（顶层）
与 `header.x-cnb-total`，终止判据优先信它：给了总页数就翻到那一页，缺键才回落「不足页 ⇒
到顶」的旧判据（与 `readListHasMore` 的 #3058 缺键口径同族）。`--branches` 那个只读入口的
翻页是另一份实现（`ship-branches.mjs` 的 `has_more`/`next` 口径，见 §13.6.5），两处形状不同、
不合并。判据在 `tests/ship.test.ts`（复现用例先红后绿 + `readListTotalPages` 三种形状与缺键回落）。

**「同一条分支上再跑一次」的两种情形分开判**（ISSUE #2250）。旧形状只有一格幂等：在
`list-pulls --state open` 里按 `head.ref` 找，找到就复用、**找不到就建**。但 squash 合并成功会把
PR 转 `closed`，那一格因此恰好在「已经合过」的那一刻失效，于是同一条分支上再跑一次会长出一条
**内容已在主干的幽灵 PR** —— 它能被再 squash 一次（主干落一笔重复提交），还白烧一轮 CI。
现在建 PR 之前先问平台一次：`list-pulls --state closed` 逐条认 `is_merged`，命中
`head.sha === HEAD` 就**停**，念「已随 PR #N 落地 ⇒ 要接着改请开新分支」并按 `6` 收
（守卫类退码，#3083 起的分型见下；这一格没有 `--force-pull` 那类绕过口，红线③）。读不到 closed 清单时**不撤销结论**、照旧建 PR：
「取不到」不等于「没落地」，把缺读数判成「已落地」会多出一条假阻塞（网络抖一下 PR 就发不出去）。

**同一格还按 `head.ref` 认「分支形」落地（ISSUE #3642）。** squash 合并在同一条分支上补一笔
再跑 ship 时，`head.sha` 已是新 sha、按 sha 认落地在这一形上失明，而开放清单里又没有这条
分支的 PR —— 旧形状直接建出重复 PR（#3642 现场：内容已随 #3640 落地的分支照样派生出
#3641 + 一轮白烧的红 CI）。现在 closed 清单里同名分支（`head.ref === refs/heads/<分支>`）
挂着 `is_merged === true` 的历史 PR 也一样停（退 `6`），话术念的是「这条分支已随 PR #N
落地」。两档的读数刻意分档：sha 相同是「这一笔已在主干」的**强证据**，缺 `is_merged` 键
照样退 `5` 不建；ref 相同只是「这条分支的历史 PR 合过」的**弱证据**（分支上可能还有未落地
的新提交），缺键不拦、照常建 PR —— 让一次平台键抖动静默挡住正常工作，比漏拦一条重复 PR
更贵。两档命中与话术都在 `ship-scan.mjs`（`findLandedPull` / `findMergedPullForBranch`，
与翻页同一份读者面）。

**PR 标题与 squash 那一行的权威顺序：`--title` > 平台上这条 PR 的现标题 > branch-first 推导 >
顶端那一笔（兜底）**（ISSUE #2806）。branch-first 是「这条分支相对主干的第一笔非常规提交」；
而复用一条**已在平台上改过标题**的 PR 时，squash 标题取平台现标题 —— 评审在平台上读到的
标题与主干 `git log` 里那一行本该是同一句，照 branch-first 写就会落一行与内容不符的历史。
没给 `--title` 才回读平台标题（省一次往返）；回读没跑起来时明念「读数缺失」再退回
branch-first，与「这条 PR 本来没改标题」在屏幕上长得不一样（缺读数不许静默成结论，
与 §13.6.2 那句「拿不到测量 ≠ 测量结果是红的」同一口径）。

**标题的形态合规在建 / 并两跳前先判（ISSUE #4527）。** `pickTitle` 取得标题后过一份
纯函数检查：`类型(范围): 描述` 前缀（类型词表 = cnb-code-commit 技能「PR 规范 → 标题」
那一份 + 本仓历史在用的 ci/style/revert/build）、全长 ≤ 72 字符、每个 `#数字` 都落在
**关单逻辑认得的认领括号形态**里 —— 最后这条直接复用 `ship-close.mjs` 的
`claimNumbersFromTitle`（同一份出处，不另写第二套括号正则）：#4524 的标题写成
`（#4519/#4520）`（斜杠分隔），合并完成了、关单格却静默跳过，靠人工改标题才补关。
违规逐条打印 ⇒ 退 `2`（NOT_RUN，「这一跳没有结论」），ship **不代改标题**：改分支
第一笔的提交说明，或给 `--title` 重给一份。空标题不进这格 —— 「取不到标题 ⇒ 不建 PR」
是上面那条既有守卫。

**带号碎片的落地标题必须认领同一个号（§13.10.9）。** 上一格只管「标题里出现的号写法
对不对」，不管「标题该不该带号」；但全托管（`--mode auto`）的自动关单**只认落地那一行
标题的认领号**（`claimNumbersFromTitle`），标题没带号就走到 7213 的「按设计跳过」，
得靠人工补关。因此 `titleLintViolations` 增一条：本次 `changelog.d/` 碎片挂在 `#N`
（号取自碎片文件名，是既成事实），标题就必须把每一张带号碎片的号都认领进括号
（如 `(#单号)` / `（#单A #单B）`），缺一个即退 `2` 并点名缺的号与补关代价。
**这条不违背 §13.10.9「不逼无号碎片造号」**：号来自已立案的碎片、不是临时随手挂别人的
单；无号碎片（`0-` 出口）时本条不生效，标题照旧可以不带号，7213 的 SKIPPED 仍是
无号变更与绕过路径的兜底。

**PR 正文有显式注入口：`--pr-body-file <文件>`。** 建 PR 时它把这份人写的正文注入到自动事实段
**之前**（`changelog.d/` 碎片清单、**碎片原文照录**与 diffstat 在后，用 `---` 与一句「以下由 `pnpm ship` 拼装」
隔开）；复用已有 PR 时同一枚旗标做**整篇更新**（人写正文 + 新自动事实段）。**复用时不给这枚旗标，
自动事实段仍会刷新**（ISSUE #3629）：碎片清单、碎片原文与 diffstat 是机器**当场量的当前事实**，
不再停在建 PR 那一次的快照（#3513 / PR #3610 现场：三笔落地，正文与 diffstat 停在第一笔）；人写的
部分按「给了才覆盖、不给不动」——ship 从平台现有正文里找自己的拼装标记（`---` + 拼装说明），
只重写标记之后的自动段，标记之前的人写内容（含平台上手工补的）原样保留；现有正文没有拼装标记
（手工写过 / 旧版拼装）就不动正文并明说原因。正文只从文件读（与 `--message-file` 同一条理由）；
空文件 / 读不到按用法错退 `2`。
它**不自动加 `Closes`**，原文里本来有就念一行提示（关单是统一动作，§13.10.9）。写后独立回读
逐字比对：回读缺 `body` 键退 `2`（没有落地证明）、回读与写入不一致退 `1`（有写入但没落地）
—— 回执不算结论，与 §13.10.17 评论那一格同一条纪律。
**复用路径上 `--title` 同样生效**（ISSUE #3629）：给了就 `patch-pull` 更新并独立回读；没给就
明念「标题未刷新（现标题以平台为准）」—— 复用那一跳不再两头沉默。

**PR 概览里要能看到「具体改了什么」（ISSUE #3360）。** 自动事实段此前只列碎片**文件名 +
段落标题**（`foo.md → ## Added`），读 PR 的人只能去「文件」那一格自己翻，而 `changelog.d/`
那份碎片里写着的才是根因、改动、代价与用例。所以 `ship-pull-body.mjs` 把每份碎片
**去掉首行段落标题之后的正文原样照录**进 PR 正文（引用块，一份一节）——照搬盘上已有的字，
不是脚本生成的因果句，因而不落 `check-commit-claims.mjs` 那批复核句式。三条边界：
① 标题与正文各由 `ship-ticket.mjs` 的 `fragmentHead` / `fragmentBody` 读一处，不重抄；
② 碎片原文整体占一份字节预算（`FRAGMENT_BODY_BUDGET`，入账 §13.5.26），超了按**整份**
逐份贴满、装不下的省略并把省了几份念出来（截断半份比不贴更糟），预算减到 0 仍装不下才走 #2248 那条
「正文本身太大 ⇒ 不建 PR」出口；③ 长度一律按 `Buffer.byteLength(text, "utf8")` 量，
平台拒的是字节数，用 `.length` 判中文正文会低估到三分之一。没有可贴的正文时
（碎片不在盘上 / 空正文）输出与旧形态**逐字节相同**，`tests/ship.test.ts` 钉着。

**「看到退码就知道是哪件事」：退码分型表 + 冲突当场可见 + 「走到哪了」进度行（ISSUE #3083）。**
活证据 PR #3075：建 PR 那一刻 `mergeable_state=conflict`，平台**不为冲突的 PR 派生 CI**，
而旧形状把「冲突」「还在排队」「读数缺键」「被守卫拦下」「本地前置不成立」五种出口全折在
同一个 `2` 里 —— 看到退码不知道是哪件事，只能回头翻日志。现在三件套：

1. **冲突当场可见**：建 / 复用 PR 后立即回读 `mergeable_state` / `blocked_on`（此前
   `post-pull` 响应只取 `number`，复用路径完全不问 PR 状态）；轮询读到冲突当场收口
   （#2645 只念警告却继续轮满预算，「说别干等、行为在干等」自相矛盾）；判决格与
   `--diagnose` 的「没拿到 build 终态」用同一套三分型 —— 冲突（报冲突 + 出口）/
   可合并（明说「可能仍在排队」）/ 缺键或回读没跑起来（照实念「取不到」，#3059 口径，
   不 `=== true` 误读）。冲突面用 `git merge-tree --write-tree --name-only <基线> HEAD`
   **只读探测**列出（不改工作树、不改 ref；老 git 探测不到就照实说探测不到）。
   **脚本只检测、不自动解冲突**（#3075 那类取舍要人判）：出口是人工
   `git fetch <远端> && git merge <基线>` 逐个解 → push → 重跑 `pnpm ship`（PR 复用幂等，
   接着等 CI）。分型与出口话术各只有一份（`ship-core.mjs` 的 `classifyPrMergeable` /
   `conflictAdviceLines`），各格共用。
2. **退码分型表**（单一出处 `scripts/ship/ship-codes.mjs`，`--merge` 与 `--diagnose` 同一套码）：
   `0` 绿、`1` 红、`2` 没跑起来（泛化兜底：执行者不在 / cancelled / 归属不到 / 用法错）
   三态语义**不变**，「没跑起来家族（≥2）压 1、1 压 0」的合码口径也不变，CI 与自动化照旧按
   「非零即不过」消费；新增的是对「没跑起来」的细分 —— `3` 冲突（PR 与 base 冲突，平台不
   派生 CI）/ `4` CI 无终态（排队 / 在跑超预算 / 签名断流，PR 可合并）/ `5` 关键读数缺失
   （`mergeable_state` / `is_merged` / `state` 缺键、回读没跑起来、基线取不到）/ `6` 守卫
   拦住这一跳（本节 #2250 那格与 #2812 漂移守卫，原退 `2`）/ `7` 本地前置不成立
   （非 git 检出 / 在 master 上 / 缺碎片 / 依赖没装，原退 `1`/`2`）/ `8` **push 被远端 ref
   抢先**（`! [rejected] … (fetch first)` / `(non-fast-forward)`，ISSUE #5490）。行为变更逐条
   登记在 `changelog.d/3083-ship-conflict-visibility.md`。

   `8` 与 `3` 同族：**改动本身没有问题，是树外面先动了**。push 那一跳被远端抢先时，`git push`
   根本没走完，pre-push 的合并前复算红不红与这句话无关 —— 旧形状把它折进 `1` 并念一句
   「pre-push 的合并前复算没放行」，读起来像「我的代码有问题」，而事实常常是**另一个并发
   会话刚往同一条 ref 推过一笔**（#5490 现场：同一份检出被多个会话共享，一轮里撞三次）。
   分型由 `ship-push-failure.mjs` 的 `classifyPushFailure` 给（`non_fast_forward` 一支，优先级排在
   `remote` 之后、`hook` 之前 —— 每条对应「终止原因在哪一跳」），落码由 `ship-local.mjs` 的
   `pushFailureCode` 给，主链与 `--rerun-ci` 两个调用点共用这一份。**出口只引导、不做动作**：
   `git fetch <远端> && git merge <远端>/<分支>`（或 `rebase`）再 push —— 要不要把人家的补笔
   并进来是人判，脚本一次也不自动 pull / rebase（与本节冲突出口同一条口径）。
   同一处还补了一条**读数**（`probeRemoteRef` / `remoteRefMovedLine`）：push 被拒之后现读一次
   远端同一 ref（`git ls-remote`）与本地跟踪引用（上次看到的那一笔）比一比，两者不同就念一句
   「这条 ref 的远端顶端已经是另一笔」—— 本地跟踪引用天然是**上次 fetch 时的**事实，它落后于
   远端正是 ref 冲突的成因；读数取不到就一个字不说，不编。
   **同一读数前移到修 CI 红的第一步**：`--diagnose` 判红时与 `pnpm ship` 阶段 0 都先跑
   `logParallelSessionAdvice`（复用 `probeRemoteRef`，只读、不改退码）；远端顶端与本地跟踪引用不一致
   就提示先 `git fetch` 看远端那笔 —— 若已是同一处修复（同文件 / 同根因）**不要重写、不要并轨**，
   直接复用远端那笔；退 8 的话术也同时给出「并轨」与「不要重写」两条分支。

3. **阶段化进度输出**（唯一出处 `scripts/ship/ship-stage.mjs`）：预检通过 / 分支推送 /
   新建或复用 PR（PR 号 + **平台回读**的标题）/ 等 CI（构建号）/ 冲突（PR 号 + 冲突面）/
   合并（squash + 合并提交 sha + 目标分支）/ 关单（issue 号 + 回读 state/state_reason）/
   清分支，每格一句 `[ship] ▶ <阶段> | key=value`，完整不截断、可 grep。进度说「走到哪」，
   退码说「结果分类」，**两套信息互不替代**；`▶` 与 `✓` / `✗`（那一格的结论）也不是一回事。

同一笔改动**顺带修掉 #3059**：平台应答间歇缺 `is_merged` / `state` 键，而调用点的
`=== true` 会把「没取到」读成「未合并 / 没关成」——那正是红线②「终态只认原值」的另一面：
**原值缺键时连「认原值」都无从谈起**。现在所有消费这两键的调用点走三态分型（确认真值 /
确认假值 / **缺键**，唯一出处 `ship-core.mjs` 的 `classifyIsMerged`），缺键一律 unknown、
**不得按 false 处理**：落地守卫（#2250 那格）里 `head.sha` 逐字相同而 `is_merged` 缺键
⇒ 不建幽灵 PR、退 `5`；合并后回读缺 `is_merged` ⇒ 不按「没合上」落红（原退 `1`，现退 `5`）；
关单回读缺 `state` ⇒ 不按「没关成」落红（原退 `1`，现退 `5`）；关单证明扫描里标题点名了
目标单子而那条 PR 的 `is_merged` 缺键 ⇒ 念「证明读数缺」退 `5`，不按「没证明」静默跳过。

⚠️ **顺带订正一条正在流传的归因**：「合并后再跑 ship 会让 `受影响用例` 那一格恒红
（空改动面退 2）」**不成立于 squash 形态**。三点 diff 取的是 merge-base，squash 只让**内容**相同、
不改 merge-base（实测：两条当天已合并的分支头，`git diff --name-status -M origin/master…<分支头>`
仍给出 7 / 4 个文件，且都不在 master 的祖先里）。那一格真能把面判成 0 的条件是**分支头已成为
目标的祖先**（非 squash 合并，或把整个目标合进分支后内容与主干逐字一致），此时退 2 是**正确的**
阻断 —— 空清单放行会把 vitest 跑成全量，而全量绿在 PR 这一跳上是被 §13.5.21 否掉的读数。
读那一格的红时先问「这批内容是不是已在主干里」，处置是关掉那条重复 PR，而不是去查代码。

#### 13.5.30 门禁级别：L1 / L2 / L3（2026-10-28 立）

三条流水线的清单（`COMFYAPP_CI_GATES` / `COMFYAPP_CI_PUSH_GATES` / `COMFYAPP_CI_DAILY_GATES`）
各有登记、各有判据双向核对，但「**哪一格属哪一级**」此前只存在于口头。级别不是流水线的名字，
是**每一格自己的强制语义**——同一条流水线上可以同时装着不同级别的格子。

| 级别   | 强制语义            | 在哪跑                   | 红了怎么办                            | 预算                   |
| ------ | ------------------- | ------------------------ | ------------------------------------- | ---------------------- |
| **L1** | 阻塞合并            | `pull_request` 质量门禁  | PR 不准合                             | 快、确定性、本地可复现 |
| **L2** | 阻塞主线 / 发布健康 | 每日档（合并后）+ 发布档 | 当天有人修（`每日失败立案` 自动建单） | 可全量、可重、容忍久   |
| **L3** | 仅记录，不阻塞      | 每日档 / 夜构            | 进趋势与报告                          | 不限                   |

⚠️ **L2 与 L3 共用每日档那一条流水线**（`crontab: 0 0 * * *`）。区别不在「在哪跑」，
而在「**红了要不要当天修**」：`每日生产构建` / `每日单元测试` / `每日全量E2E` 是 L2
（红了当天有人），而观察类（趋势、矩阵、flaky 普查）是 L3。写成两条流水线的那一刻
就是它们开始各漂的那一刻（§12.12 同族）。

**判「这一格该属哪一级」的三条门槛**（升 L1 必须同时满足，缺一条就留在 L2/L3）：

1. **确定性**：结论由源码决定，不随节点负载 / 并发条数 / 网络抖动变。会自己起一堆子进程、
   或读数的墙钟在并发下不可信的那一族（§13.5.21）**不进 L1**。
2. **快**：跑在 PR 上要能被等得起。全仓 ESLint（121s）那一量级属 L2；秒级判据才谈 L1。
3. **本地可复现**：开发者在本机能先跑一遍。`只判节点/运行事实`的格子（`工具链自证` /
   `Python 可用性` / `工作区出处` 那批）**不进 L1** —— 换个环境就换答案，不是每次改动的问题。

**降级不许等于删除**：连续误报的格子先**降一级观察**（L1 → L3），把名字与理由留在登记里；
直接删掉与「临时停用」在配置里逐字同形（§13.5 那套「停用 ≠ 删除」机制同款），
下一次评审的人只能靠猜。恢复动作三步：格子回到清单 → 名字从观察登记摘掉 → 判据一字不改。

**2026-10-31（#2640）把「降级登记」判据化**：升 L1 的三条门槛（确定性 / 快 / 本地可复现）机器
判不了，仍只在上面由人判；但「撤出某一档后必须登记在册、且登记的名字不许还在跑」可以判 ——
否则「悄悄删掉」与「降级登记」在 `.cnb.yml` 里逐字同形。落点是 `tests/no-platform-ci-config.test.ts`
的「门格总账」判据 + 一份手维护的 `GATE_TIER_LEDGER`（每一格的档位归属）：① 三份清单
（PR / push / 每日）各自 ⇄ 总账双向相等（清单多/少一格而总账没同批改 ⇒ 红，这正是
「清单↔流水线」双向判据在「两边一起被删」时仍绿的那个洞）；② 记成 `retired` 的格不许再
出现在任何清单里（降级≠删除），且必须带理由。「某一格该属哪一级」仍靠读规范（§13.5.30
三条门槛）；本账只拦「改档却没定级 / 撤档却没登记」。

**2026-10-28 的第一次应用**（级别契约的首次落地，形态见 `COMFYAPP_CI_PUSH_GATES`）：
push 档从「一格形态复核」扩成「树级校验档」（形态 + 安装依赖 + 文档链三格 + 工作区出处），
PR 档随之卸下这四格。判据面：新增 push 档「声明与事实双向核对」与前提格顺序钉
（`tests/no-platform-ci-config.test.ts`）。`覆盖率上报` 当时刻意留守 PR 档：它读同跑
`受影响用例` 产出的 `coverage/lcov.info`，挪到不跑测试的档上是「报告不在 → 自己跳过」的
静默空转（红在没人声明过的东西上）。2026-11-02 它随 ISSUE #3052 挪到每日档（沿用原名，
接在 `每日单元测试` 之后）—— PR 上产出 lcov 的两格测试格同批撤走，数据源不在了，
留守就只剩空转。

#### 13.5.31 lint 文件级豁免台账 ⇄ 真违例（ISSUE #2607 第 3 条）

`oxlint.parity.config.mjs` 里有一批「某条 core 规则对**指定文件**关掉」的台账（形状是
`{ files: [...], rules: { "<规则>": "off" } }`）。那份台账自己的注释写着**何时可移除**
（`no-control-regex` 那一片的原话是「若某文件改用非正则方案处理控制字符，可把该文件从这里
摘掉」）—— 而这句话此前没有任何执行者：文件改干净了，台账那一行照样躺着，一条都不会红。
这仍是本仓那一型（**判据在场、执行者不在场**，§13.5.8 / §11.23），只是这次「判据」是
一条 npm 包里的规则，而欠账形式是**多登记的豁免**。

**执行者**：`.githooks/pre-commit` D 组那一步 `lint 文件级豁免台账⇄真违例（§13.5.31）`
（`node scripts/gates/check-eslint-exemptions.cjs`，与 `jsx-a11y 规则开关⇄判据（§6.12）`
同族同档），加上 `tests/eslint-exemption-staleness.test.ts`（在 `FIXED_STRUCTURAL_TESTS` 里，
它那条 bin 用例起真子进程跑真配置 —— 平台侧的执行者是这一条，与 a11y 那件的落地形状一致）。

**只判一个方向**：

| 方向                         | 谁在执行                                                                                             |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| **漏登记**（有命中而没登记） | `pnpm run lint` 本体（`ESLint 零警告` 那一格，`--deny-warnings`）——**不再实现第二遍**（硬规则 28 ③） |
| **多登记 / 陈旧豁免**        | 本判据（此前没有任何东西在读）                                                                       |

**取数必须用规则本体**，不许自写正则近似：实测自写「找 `\xNN` 转义」那把尺量出 **42 份**，
而规则真报 **13 份**（转义也会出现在字符串与注释里，规则只管正则字面量）——
拿 42 那份集合建判据会把 29 处正当写法判红。同理，读台账用
`scripts/gates/check-a11y-rules.cjs` 已经导出的 `loadOxlintConfig()`（每进程一次的去重单飞，
**不另写第二份配置加载器**，硬规则 24）取那块 `files` 数组本身，而不是抠配置文本。

**三把尺的实测（eslint 侧，历史）**：真配置 CLI **27.8s** / 最小配置 CLI
（`--no-config-lookup -c <临时件>`）**1.9s** / 同进程 `Linter` + 内联 flat 配置 **755ms**，
三份读数**逐字相同**（19 处 / 13 份）。取第三把，端到端实测 **10.4 / 10.9 / 11.6s**
—— 大头是 `eslint.config.js` 自己的求值（同族件记的是进程内首值 36.4s、真子进程 57.1s、
冷检出 40s+）。**#2777 PR-C 起取数改走 oxlint CLI**（读 `oxlint.parity.config.mjs`，不再求值
eslint 配置）：本机 1s 级；用库里那条 bin 的预算仍与 a11y 同档（`{ timeout: 120_000 }`），
不是给慢用例兜底（口径见 §11.13）。
⚠️ 这也意味着「把它并进 a11y 那一跑、共用同一次求值」能省下约 10s，但代价是改写那份件
自己的范围声明（它的名字、`.a11y-rule-ledger.json` 与 §6.12 都按 jsx-a11y 写）——
**这是一次口径变更，需要人拍**，所以本批按独立件落地（可逆：将来合并只是搬函数，不改判据语义）。

**这一格最要紧的教训是形状而不是判据**：`Linter#verify` 的内联配置必须是 **flat 形**
（`languageOptions.parser`），写成 eslintrc 形（顶层 `parser`）时它对**每一份文件都抛错**，
而朴素的取数照样能打出一行「命中 0 处 / 0 份文件」——「一条都没判」长得像
「台账 13 条全部陈旧」这个最刺眼的结论。所以判决的前置是**失败计数**：任何一份没判成 ⇒
退 2（没结论），既不判红也不判绿（§13.6.2 的 `inconclusive` 同一口径）；
台账条目是 glob 形状时同样退 2（展开那一步没验过，就不放进承重位），
而「台账读出来是空的」要再分两种（这条规则在配置里根本没出现过 = 无事可判；
出现过但认不出那块 = 取数落空）—— 同一个空集合，成因不同就必须给不同退出码。

存量（本机，判据上线那一刻）：`no-control-regex` 台账 13 条 ⇄ 真违例 13 份，
**两个方向零漂移** ⇒ 这条判据**不需要基线文件**，直接做成会红的那一档。

#### 13.5.32 四张「是否引入」裁决单的落档：oxlint / tsgolint / 密钥扫描 / 单测分片（ISSUE #2635–#2638，2026-10-31）

四张单同日立案、同一个形状：**「是否引入 X」的评估单**，每张自带岔路口与「不做的影响」。
四条裁决全部落在这里；裁决只认读数，复评触发写在各自条目末尾——「不做」从此是**带到期条件的
决定**，不是一个没有到期日的债（#2637 原话）。

**#2638 oxlint（PR 秒级前置 lint）⇒ 不进 CI 常驻第二道闸；「评估尺 + 清污批驱动」的现行用法落档。**

- 单子的「现状」读数已过时：oxlint **已经引入**——`oxlint` / `oxlint-config-awesomeness` /
  `oxlint-plugin-eslint` 在 devDependencies（`oxlint-plugin-boundaries` 已在后续清理批移除），根级
  `oxlint.config.ts` 已提交（awesomeness 预设 + boundaries 元素表与 `eslint.config.js`
  逐字对应 + store selector 与 router 错误信封两条同判据镜像）。单子落笔之后，
  #2774 / #2775 / #2841 一族已经把「oxlint 怎么用」跑成了既成事实：**单规则临时配置 +
  `--fix` 全仓清零批**（每批零行为变更，读数记 changelog）。
- 这是 #2541 拍板口径的延续（`eslint.config.js` 头注原话：oxlint 评估后**不引第二道
  gate**，信号在本仓唯一的 ESLint 门禁里按需单条引入）。oxlint 在这个体系里的角色 =
  **评估尺 + 清污批驱动 + 迁移彩排**——config 里那三块镜像（boundaries / store selector /
  错误信封）就是在为「万一上闸」做等价性验证。
- L1「秒级前置」那一格**仍然空着、而且是有意的**：全预设 oxlint 今天并没有全绿（各批只
  清了单条规则到 0），直接上闸等于把存量一次性全端上来，与清污批「按规则分批」的节奏
  相反。且两份 config 目前**同判据双执行者**（boundaries、store selector、错误信封三块
  两边都在说），上闸前必须收敛成单一执行者或写死去重口径（§13.5.29）。
- **复评触发**：清污批推进到「全预设 0 命中」那天，按 §13.5.30 三条门槛重过一遍——届时
  「快、确定性」天然满足，缺的只剩去重口径那一份文字。

**#2637 tsgolint（每日档 L3 复评）⇒ 并轨进 #2638 的复评，独立 watchlist 条目撤编。**

- 单子读数「tsgolint 仓内没有」同样过时：`oxlint-tsgolint` 在 devDependencies——tsgolint
  以 **oxlint 类型感知引擎**的身份入了仓（`oxlint --type-aware` 那一族），不再是
  「要不要装一个独立 linter」的问题。
- 原 watchlist 条件（「覆盖补齐**且**冷启动 <5s」）的形状随之改写，且仍是 AND：
  「覆盖补齐」= `oxlint --type-aware` 的类型感知规则面对照 `eslint.config.js` 在用规则集
  逐条核对（缺口 = 0 或每条有明确映射）；「冷启动 <5s」= 在 CI 冷检出上实测
  oxlint+tsgolint 的墙钟；去重口径 = 上一条的同判据双执行者收敛（§13.5.29）。三条齐了
  才谈上 L3——但它们现在是**同一张复评清单**（挂在 #2638 的触发条件上），不再有独立的
  tsgolint 诉求面。
- **复评触发**：同 #2638（全预设清零日），外加 tsgolint 引擎本身的大版本公告。

**密钥扫描（gitleaks 之类）⇒ 不进 CI 常驻第二道闸；按需人工档另有一把 gitleaks 全历史扫描（见下），且单子的「现状」读数不成立——判据已经在场。**

- 「仓内没有任何密钥扫描工具」搜漏了：`scripts/gates/check-tracked-secrets.cjs`（ISSUE #2157，
  launch-and-build.md §7.3 末节 / AGENTS 硬规则 17）就是这一格的执行者，两档都在岗——
  `--staged` 增量面挂 `.githooks/pre-commit` D0（扫本次暂存新增行，0.34~0.37s，对位
  「PR 只扫新增 diff 的 L1」）；`--all` 全仓档即「全历史扫描兜 base 漏网」，存量实测
  **0 命中**。单子搜的是 `gitleaks / secret.?scan / 密钥扫描`，没搜 `tracked-secrets`
  这个名字——**搜不到 ≠ 不在场，判据 ⇄ 执行者以 `check-gate-executors.cjs` 的对账为准
  （§13.5.12）**。
- **「不引入」的准确含义是不进 CI 常驻第二道闸**（不进 pre-commit、也不进 PR / 每日档流水线）：
  密钥扫描这一格的**日常判决**只有一把尺 —— `check-tracked-secrets.cjs` 的三类形状表
  （前缀锚定 / 赋值式 / URL 内嵌，形状名单是 `PREFIX_SHAPES` 一族）。
- **按需人工档另有一把 gitleaks 全历史扫描**：`scripts/gates/check-secrets-history.mjs`
  （`quality-gate.mjs` 的 `secretsHistory`，`run: false`；执行者登记在
  `scripts/gates/.on-demand-duties.json` 的 `secrets-history` 行，不进钩子的理由同 §13.5.4
  那条「全历史扫描与本次提交无关、且要外部 gitleaks 二进制」）。它扫的是**全历史**
  （`git log --all`，配置在仓库根 `.gitleaks.toml`：默认规则 + 逐条核实过的白名单），
  输出只报「提交 · 文件:行 · 规则名」、绝不回显内容；gitleaks 缺失或跑不起来退 2，
  **不冒充「全历史干净」**。跑它的现场是整理依赖 / 安全巡检时的一次人工动作。
- **两把尺的分工**：日常形状闸判「这次带进来的文字」（`--staged` 增量面 + `--all` 全仓被
  跟踪文本）；按需 gitleaks 判「历史上提交过、后来删掉也仍在仓里」那一格。它相对现状的增量
  = 更大的厂商签名库与熵检测；代价 = 二进制在这台节点的获取（§13.5.3 那族下载根问题）+
  第二份规则源的去重口径（§13.5.29）+ 它必需的 allowlist —— 这三样只住在**按需档**里，
  日常判据**刻意没有**（头注原话：那是「会被用来放走下一个真凭据的通道」）。自研误报的学费
  仓里也付过一次：docs 里 redact 示例的占位密钥值曾被通用密钥扫描器当真凭据误报。
- **复评触发**：日常形状闸那一格 = 真实漏网事故且归因到形状缺口 ⇒ 扩 `PREFIX_SHAPES`
  一族；按需 gitleaks 那一格**仍不进 CI 常驻**（要它上闸先得有去重口径 §13.5.29 与另一条
  独立读数）。
- **两套名单不是互相矛盾的两套**：`PREFIX_SHAPES` 是**形状名单**（哪些形态算凭据，日常闸判它）；
  `.gitleaks.toml` 是 **gitleaks 默认规则 + 白名单**（哪些已核实不是凭据，按需档用）——
  两份东西回答的是两个不同的问题，刻意不互抄（形状缺口改 `PREFIX_SHAPES`，白名单只改
  `.gitleaks.toml`）。白名单只收「逐条核实 + 最窄锚定」的写法：正则整串锚定（`^…$`）或
  `regexTarget = "line"` 整行锚定，不写无界子串、不按整笔提交豁免（`commits = […]`）——
  那两种写法会把同一行 / 同一笔里的真凭据一起放走（实测：`LLM_API_KEY=` 作无界子串时，
  `api_key: LLM_API_KEY=<真凭据>` 那一行从命中变成 0 命中）。形态由
  `tests/check-secrets-history.test.ts` 的三条守卫钉住。

**#2635 vitest `--shard`（跨 job 分片）⇒ 维持现状（单子的方案 1）。**

- 待核已答：单测库是 **`:memory:`**（`tests/helpers/test-db.ts` 的 `createTestDb()`，
  每次 `new Database(":memory:")`）——**没有共享库文件这回事**。隔离粒度是「每测试文件
  一份、每进程独立」，比单子问的「按 worker 隔离」更强；分片前提「按 shard 隔离 SQLite」
  在现状下自动成立，方案 2 若做，改动面只剩 shard 维度本身。
- 决定性读数：全平台流水线（PR / push / 每日 / 桌包）落**同一台 16 核自托管节点**
  （`.cnb.yml` runner 注释；§13.5.3）。跨 job 分片在这台机上**不产生新的核时**——把一个
  vitest 进程树拆成 N 个 job 的进程树，净效果是复现 `.cnb.yml` 里记过的并行挤占现场
  （两条流水线各挂 8640s 直到超时）。分片的收益前提「存在闲置的横向算力」在这台机上
  不成立；全量单测满载实测 2466s 贴 45m 预算，瓶颈是**单机总负载**，分片不解决它
  （§13.5.21：纵向被否；横向在单机上无增量）。
- **复评触发**：runner group 扩容出第二个构建节点。到那天方案 2 的全部前置（含库隔离）
  已就绪，改动面 = shard 维度。

**#3016 判空三元的写法口径：肯定侧在前（`x === undefined ? 兜底 : 主路`）；「已清零规则集」落成在册清单 + 防回潮闸。**

- 互斥现场：`typescript/strict-boolean-expressions`（type-aware，要求显式 `x !== undefined`）
  与 `unicorn/no-negated-condition`（要求非否定条件）在判空三元上互斥 —— 满足一条就触犯
  另一条，#2917 一族的清污批每批带回 12 处量级的漂移（#2977 清零 → #3015 续清 12 处 →
  #3016 再清 14 处）。拍板（方案 A）：判空三元一律写 `x === undefined ? 兜底 : 主路`
  —— 条件取等号判空、**肯定侧在前**，只交换真/假分支、条件本身不动，两条规则同时满足；
  `no-negated-condition` 的配置不动。本批 14 处按此形态改完（`src/lib/comfyui` 9 份 10 处、
  `scripts/reformat/reformat-preview-range.mjs` 3 处、`src/lib/comfyui/firstframe.test.ts` 1 处），
  与 #2977 已清零形态逐字一致。
- 防回潮：已清零规则此前是「人工复扫惯例」、无在册清单 —— 清零批落地之后没人守，下一批
  落地就把同形态带回来。现落成 `scripts/gates/check-oxlint-zero-rules.mjs` 的 `ZERO_RULES`
  （41 条 = #2775 批 39 条 + #2776 的 `eqeqeq` / `no-void`），**清单是唯一登记面：
  每清零一条新规则就往那里加一行**。闸的形态是探针而非根级 config 条目（理由见脚本
  文件头：extends 同一预设、categories 全关、只抬清单内规则为 error 的全仓
  `--type-aware` 扫描，判 0 命中，命中逐条列位置退 1）；挂载分两档：
  `.githooks/pre-commit` D0 的 `--staged` 快检只扫本次暂存源码，把「新文件带回清零规则」
  提前到提交时拦（ISSUE #3585）；**#4884 起这一档不挂 `--type-aware`** —— 同一对暂存文件
  在本机实测带类型感知 >300s（撞 D0 的 300s 预算，整档没结论）、不带 15.1s，
  成本来自 TS 程序启动而非文件数（旧读数「约 7s / 3 份」只在轻载机上成立）。类型级规则的
  全量判定仍由 D 组尾部与 `quality-gate` 的 `oxlintZeroRules` 承担（全仓 `--type-aware`，
  实测约 155s，只在重档付；平台侧由 `ci-heavy-gates.mjs` 读同一份钩子注册表执行）；
  契约测试 `tests/check-oxlint-zero-rules.test.ts` 钉住「staged 不带、全仓带」。
  **#4894 起本地 pre-push 的合并前复算批也不再收这条全仓档** —— 平台那一格已判同一件事
  （GA PR 档在场且绿），本地两侧各 42–146s 的重复只推高复算墙钟。摘的是复算批、不是判据：
  步骤行、`D_STEPS` 登记与 `quality-gate` 的 `oxlintZeroRules` 全部保留（删步骤行会让
  `check-gate-executors.cjs` 判无执行者），手工 `pnpm check:all` 与显式点名的
  `base-check <label>` 仍可诊断；唯一登记面是 `scripts/base-check/hook-steps.mjs` 的
  `PLATFORM_ONLY_IN_BASE`，`tests/base-check.test.ts` 双向核对。
  **#4904 把 B 组整条全仓 lint 也收进同一张登记表**：本地 pre-push 复算批不再收它，平台
  `ESLint 零警告` 格是唯一执行者（判据仍是同一份 `pnpm run lint`、同一扫描面）。诊断读数：
  B 组单次 246–609s，其中 ~90% 的规则执行时间花在 `eslint-plugin-boundaries` —— 它按
  `boundaries/elements` 元素表为每个文件构建整棵依赖图（src 面去掉它 309s→28s；
  命令行 `-A boundaries/dependencies` 只压诊断、插件照跑，实测 384s 不省）。
  type-aware 的 TS 程序构建是另一笔与规则数无关的固定成本 ~122–153s。摘的是本地复算批、
  不是判据：判据本体、`lint` 脚本与平台那一格全部不动。

**#3441「类型参数有默认值」不等于「可以交给空数组推断」：`no-unnecessary-type-arguments` 的例外口径。**

- 症状（#3403 清污批当场踩到，本单补落档）：`@xyflow/react` 的签名是
  `useEdgesState<EdgeType extends Edge = Edge>(initialEdges: EdgeType[])`。写
  `useEdgesState<Edge>([])` 会被 `typescript/no-unnecessary-type-arguments` 报
  「`Edge` 是该类型参数的默认值，可以省略」；真删掉 `<Edge>` 之后类型**不会回落到
  默认值 `Edge`**——`EdgeType` 由实参 `[]` 反推成 `never`，`setEdges` 收
  `SetStateAction<never[]>`，之后塞 `Edge[]` 全线报错。规则只比「显式实参 == 默认值」，
  看不见推断发生在哪个位置，所以这条提示对 `f<T = Default>([])` 恒偏；按提示改反而是
  「过了 lint 崩了类型」。
- 可复算读数（TypeScript 7.0.2 / oxlint 1.90.0；单规则 `--type-aware` 探针
  `OXLINT_RULE=typescript/no-unnecessary-type-arguments` + `pnpm exec tsc --noEmit`）。
  三份同族夹具必须放 `tests/` 下而非点开头目录——TS 的 `**/*.ts(x)` glob 跳过点目录，
  放错会得到「`tsc exit=0`」的假绿：

  | 夹具                | 形态                                            | 规则探针                                                                           | `tsc --noEmit`                                                                                           |
  | ------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
  | `with-arg.tsx`      | `useEdgesState<Edge>([])`                       | 1 命中：`This is the default value for this type parameter, so it can be omitted.` | 绿                                                                                                       |
  | `no-arg.tsx`        | `useEdgesState([])` 后 `setEdges(next: Edge[])` | 0 命中（另报 `typescript(TS2345)`）                                                | 红：`TS2345: Argument of type 'Edge[]' is not assignable to parameter of type 'SetStateAction<never[]>'` |
  | `typed-initial.tsx` | 显式初值（见下）                                | 0 命中                                                                             | 绿                                                                                                       |

- **本仓拍板写法**：把类型交给初值变量，不带类型参数、不带类型断言、不加 disable——
  规则不报，`EdgeType` 也确实推成 `Edge`。

  ```ts
  // 空数组会把类型参数推成 never[]，用显式类型的初值保住 Edge[]（省掉泛型参数仍等价）
  const initialEdges: Edge[] = [];
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  ```

  两处现场已由 #3403 按此形态落地：`src/components/studio/ProjectCanvas.tsx`、
  `src/components/studio/workflow-editor/WorkflowEditorInner.tsx`。新写同类调用点直接照抄，
  不要先按 lint 提示删泛型再靠 `tsc` 把类型崩塌找回来。

- **为什么不给 `ZERO_RULES` 探针加「按形状豁免」**：规则实现在上游 oxlint、不在仓里；
  要认 `f<T = Default>([])` 就必须在探针里另写一套 AST / 形状扫描器，正是硬规则 24 末句与
  `AGENTS.md`「遇到代码怪癖：当场立案，不就地绕开」那节明禁的「新造判据抓怪癖」——
  误报一片且本身会静默失效。`ZERO_RULES` 是**规则名**清单，不掺调用点形状；怪癖的归宿是
  口径文档 + 单子，不是门禁。`scripts/gates/check-oxlint-zero-rules.mjs` 文件头指向本节，改规则
  清单时能看到这条例外。
- **复评触发**：上游 `typescript/no-unnecessary-type-arguments` 开始把「默认值 + 空数组实参」
  纳入判断，或 `@xyflow/react` 把 `useEdgesState` 改成不靠初值反推类型参数时，重跑上面三份
  夹具；只有当 `with-arg.tsx` 不再被报、且 `no-arg.tsx` 的 `tsc` 也是绿的时候，才撤编本段
  并允许调用点用最简形态。在那之前本节是这条规则的固定读者面。

#### 13.5.40 2026-12-22 质量门禁临时迁自托管 win 节点：月底核时配额（业主指令，2027-01 初恢复）

**定位：临时档。** 本节记录的是一次**月底临时**迁移（2026-12-22 → 2027-01 初恢复平台池原形态，
恢复动作已立案跟踪），不是对 §13.5.36 的再次永久推翻 —— 长期形态仍以 §13.5.36 为准；
判据面与 §13.5.36 时代一样钉着，只是钉的目标从「平台池形态」换成「自托管形态」，恢复时
同批换回。**2026-12-27 追加**：根组织月度核时配额耗尽（平台池 Prepare 预冻结失败，镜像同步
无法启动 ⇒ GA 派不出去），业主指令把两条镜像出口也一并临时迁到自托管 win；随后 GA 判决回调
回调 build 也因同一配额在 Prepare 失败（`cnb-559-1kaqiiq1r`，预冻结 600 核秒 > 余额 588 核秒），
一并临时迁到自托管 win（stage 外壳改 PowerShell，内嵌原 POSIX sh 由 Git Bash 执行，
判定语义与 `ci-ga-verdict-judge.mjs` 的逐行对拍不变）。现役形态改为 11 条平台池 + 4 条自托管
（质量门禁、`GitHub 镜像同步（自托管临时）`、`GitHub master 镜像（自托管临时）`、
`GA 判决回调（骨架·休眠）`），均于 2027-01 初恢复平台池原形态。

**改的是主列在哪台机，判据一格没动。** `master.pull_request.质量门禁` 自 §13.5.36 那批迁移起在平台池
（1 核），主列只剩「GA 回调结论回读」（预算 75m，实际占用 ≈ GA pr-gate 全程 ≈ 每条 PR 事件
0.3–1.2 核时）+ endStages「PR 失败立案」两件纯 API 动作。CNB 社区版免费额度 = **160 核时/月**
（超出 0.125 元/核时；额度耗尽流水线会被预冻结终止 —— 不只是计费问题），本条是全仓唯一
**按 GA 时长占核**的流水线，是当月用量大头。业主指令把它临时迁到自托管 win 节点
（`namespace: group` + `tags: [win]`），官方 build-node.md 原文「自定义 Runner 不参与核时
计费」—— 省的就是这一大头。这是 §13.5.36 那次推翻（被推翻的原决定记在 §13.5.3.4.1.4）
之后的一次**临时反转**：§13.5.36 的结论（「自托管节点退出 PR 路径」）只在临时档驻留期间
对质量门禁一条不成立，恢复平台池后重新全域成立。

**分流边界（同批决定，勿再扩大）**：哪些流水线**不**跟着回自托管，按「出网面 + 可用性」划线：

| 流水线                       | 处置           | 理由                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub 镜像同步 ×2           | 临时自托管 win | 2026-12-27 起：平台池核时配额耗尽会在 Prepare 预冻结失败，镜像同步起不来则 GA 派不出去；临时挪到不参与核时计费的自托管 win。服务以 LocalSystem 跑、读不到用户级 git 代理，直连 `github.com:443` 三次分别在 LFS batch / 核对 / 推送超时，因此这两格脚本临时注入本机 dev-sidecar 代理与 CA 环境变量（Node fetch / git / git-lfs 三路），代理路径随本机环境变；恢复平台池原形态时整段同批摘掉 |
| GA 派发触发口 ×11 + 日志搬运 | 留平台池       | 派发出站 `api.github.com`，自托管上恒不稳                                                                                                                                                                                                                                                                                                                                                  |
| GA 判决回调                  | 临时自托管 win | 2026-12-27 起：平台池 Prepare 预冻结 10 分钟 × 1 核需 600 核秒，余额只剩 588 核秒，回调 build 死在 Prepare（`cnb-559-1kaqiiq1r`）；临时用自托管 win，PowerShell 外壳以 Git Bash 执行原 POSIX sh 判定本体（内嵌标记之间，逐行对拍不变）。恢复平台池时摘掉外壳并还原为 `runner: { tags: [cnb:arch:amd64], cpus: 1 }` + sh 直跑                                                               |

**形态（自托管三件套逐条生效，`.cnb.yml` 头注第 1/3/6 条）**：runner 换
`namespace: group` + `tags: [win]`（`namespace` 缺了会**静默回落计费平台池**——核时白花还
没有报错；tags 与节点标签是「与」关系）；删 `docker:` / `cpus:`（前者不生效只会骗人，后者
无效）；`.gates` 回读格与 endStages 立案格的 script 恢复 `$enc=` 前缀 + `ci-cp936-exit.mjs`
外壳（`[` 起头的纯量是 YAML 流式序列，解析不过 —— 必须走变量赋值形态）。`cnb` CLI 由
**宿主机预装**（缺席时回读格恒念「构建列表取不到」退 2 拦合 —— 读数与形态记在回读脚本头注）；`node` 同理。

**回退留档（业主要求随时可退回全平台池原形态）**：旧平台池形态逐字留在 `.cnb.yml` 注释里
（流水线头上的「回退留档」段 + `.gates` 回读格头顶的「平台池回退原文」行 + 立案格的回退原文
行）。回退动作三步：① runner 换回注释里的平台池形态（含 `docker.build`）；② 两处 script 摘掉
PowerShell 前缀与 cp936 外壳；③ 三个判据文件恢复到本批之前版本（`no-platform-ci-config` 的
质量门禁段、`ci-container-plan` 的现役档、`ci-console-encoding` 的平台池那条）+ 本节改回
§13.5.36 口径。判据与配置**同批反转**，不存在「配置退了判据还拦着」的中间态。

**可用性代价写在明处**：本条 fail-closed（回读超时即判「没判过」⇒ 拦合），win 节点不在线 =
所有 PR 无法合并 —— 这台机要按服务器养（禁休眠、断电自启、心跳可观测）。节点离线时的改派
行为有三种说法（官方 build-node.md「排队等恢复」/ 头注第 5 条「静默改派回计费平台池」/
§13.5.39 现场「prepare 死」），**以探针读数为准**，未实测前不把任何一种写成结论。

**逐笔对账**：`.cnb.yml`（质量门禁块重写 + 头注现役叙述改 + `.gates` 回读格包壳，旧形态
逐字留档）/ `no-platform-ci-config.test.ts`（质量门禁段反转：自托管形态 + PowerShell/cp936
必带 + 无平台池标签；`nextAnchorAt` 修为「下一个顶层键」—— 旧实现在 `.gates` 之后无锚点时
把整份文件截进「锚点段」，全零时代恰好全绿掩住了缺陷）/ `ci-container-plan.test.ts`
（现役档改「14 平台池 + 1 自托管」，反向复算换向）/ `ci-console-encoding.test.ts`
（「平台池不许带前缀」反转成「自托管必须带」）/ 本节 + 生成态镜像 / `changelog.d` 碎片，
同批改动。

**边界**：`GITHUB_MIRROR_TOKEN` 的 imports 与本条无关（回读只说话给 api.cnb.cool，用平台
注入 `CNB_TOKEN`）；锁、`stages: *gates`、`COMFYAPP_CI_GATES` 三格清单一字未动；GA 侧
`pr-gate.yml` 判据面与本批无关。首次真验看下一个 PR build：红在「runner not connected /
构建列表取不到」= 节点或宿主 CLI 没备好，不是判据红。

#### 13.6.1 master 只接受「分支开发 → PR → 合并」（机器强制）

只用「禁止直接 push」约束不住主干：本地 `git commit` 到 `master` 完全不经过任何
检查，而 `--no-verify` 与「新克隆没启用钩子」都能让提交门槛形同虚设，等发现时
绕过评审的变更已经躺在所有人的基线里。因此本仓库把「不在 master 上提交」
做成三层防线（ISSUE #492）：

| 层   | 位置                                                                                          | 拦什么                                     | 能绕过吗                                  |
| ---- | --------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------- |
| 平台 | CNB **分支保护设置**（保护分支 + 禁止直接 push，要求 PR）                                     | `master` 的**直接 push**，**放行 PR 合并** | 需管理员改设置（本身就要权限）            |
| 本地 | `.githooks/pre-commit` 开头的「master 分支提交守卫」跑 `scripts/gates/check-branch-guard.cjs` | `master` 上的**每一次本地提交**            | 只能 `--no-verify`（进历史，Review 可见） |

> **服务端那两层已随 `.cnb.yml` 重新启用**（ISSUE #1959；#623 那次曾随删除一同
> 失去调用方，但判据本身从未删过）。`scripts/gates/check-branch-guard.cjs` 的
> `--pr-check` / `--merge-commit` 两个服务端形态由 `.cnb.yml` 调用（前者在
> `pull_request` 那条流水线、后者在 `push` 那条）；它们是**判据本身**
> （`tests/check-branch-guard.test.ts` 用真仓库跑三种拓扑），与本地门槛共用同一份实现。
> `--merge-commit` 判的是「落到 `master` 的能不能被认定为 PR 合并的形态」
> （合并提交 **或** 提交信息带 `PR-URL: #NNN`），两者都不满足时保守放行 ——
> 为什么不能只判「父提交数 > 1」见 13.5。

**⚠️ 平台层必须用「分支保护」，不能用「分支锁」**：`git create-branch-lock`
（仓库设置里 `locked: true`）锁的是**整个分支的写入**——它连 **PR 合并**一起拦掉，
`master` 一旦被锁，任何 PR 都无法合并（实测：锁上后 PR 的 `mergeable_state` 虽然仍是
`mergeable`，平台侧合并动作直接失败）。想「禁直接 push、但要能合 PR」只有
**分支保护设置**这一条路：保护分支 + 禁止直接 push + 需要评审批准。
`create-branch-lock` 只适合「冻结分支，谁都不许动」的场景（如临时封版），
**不要**拿它当 PR 流程的守卫。

**判据（为什么不能只看分支名）**：pre-commit 在**合并提交**时 `HEAD` 也是 `master`，
只看 `git rev-parse --abbrev-ref HEAD` 会把「PR 合并」一起拦掉。可用的事实是
「本次提交有几个父」：合并提交有 2 个父（被合分支 + `master`），普通提交只有 1 个。
所以 `scripts/gates/check-branch-guard.cjs` 的口径是：

- `HEAD` 不在 `master` 上 → 放行（正常的分支开发）；
- `HEAD` 在 `master` 上且父提交数 > 1 → 放行（PR 合并提交，在平台侧完成）；
- `HEAD` 在 `master` 上且父提交数 ≤ 1 → **阻断**（直连主干的提交）；
- 取不到分支名（非 git 目录 / detached）→ 放行并说明（判据无从命中，不该误报）。

**被拦下的自救**（提交已经在本地 `master` 上、还没 push）：

```bash
git branch feat/<简短描述>            # 用当前提交建分支，提交不丢
git reset --hard origin/master        # master 回退到远端状态
git checkout feat/<简短描述>          # 换到分支继续开发
git push origin HEAD                  # 推送并创建 PR
```

**为什么用「父提交数」而不是「HEAD 是否等于 origin/master」**：刚 `pull` 过、
或本地领先远端若干提交时，两者都不成立；父提交数是 git 里唯一稳定表达
「这次提交是不是合并」的事实，且与当前工作树位置无关。

> 规则自测：`tests/check-branch-guard.test.ts`（临时仓库跑真脚本：分支提交放行、
> master 直提阻断并给出搬迁出口、master 合并提交放行、非 git 目录不崩、
> 钩子里守卫排在最开头（组 0「master 分支提交守卫」）；另有 `--pr-check` 的三种拓扑与「取不到目标分支时保守放行」）。
>
> **分级口径**：本地钩子拦的是**提交**，平台层的分支保护拦的是**直接 push**
> —— 两者判据不同、不可互相替代：只有平台保护挡不住 `--no-verify` 的本地提交，
> 只有本地钩子挡不住别的检出直推。**后一句（#1959 起）多了一层**：直推 `master`
> 会被分支保护拦下、合并只走 PR，而 PR 上那条流水线会跑 `--pr-check` ——
> 也就是说「别的检出绕过本地钩子」这条路上，服务端复核**又有了**。
>
> **服务端形态为什么要「自持」**：`pull_request` 类事件的流水线配置取自**源分支**，
> 属「不可信事件」——触发者本可以把那行 `check-branch-guard.cjs` 删掉。因此脚本里
> 的服务端判定**不读 `CNB_PULL_REQUEST`、不依赖任何外部事实**；`.cnb.yml` 里也把它
> 排在安装之后的**第一条**（删掉它等于让流水线当场失败，而不是「静默不检查」）。
>
> **服务端的判据与本地不是同一条**（踩过）：CNB 在 `pull_request` 事件上 checkout 的是
> **预合并提交**，容器里 `symbolic-ref HEAD` 恒等于**目标分支**——照搬本地那条
> 「HEAD 在 `master` 上 = 直连主干」会把**每一条正常 PR 都拦死**（PR #633 第一次跑就是这么红的）。
> 服务端因此判**提交拓扑**：`git rev-list --count origin/master..HEAD`
> —— `> 0` 说明源分支确有超出目标分支的提交（正常 PR）；`= 0` 说明源分支就是目标分支
> （平台允许创建 source=master 的 PR，正是要拦的场景）。判据与分支叫什么名字无关。
> 三种拓扑（领先 / 预合并 / 完全同步）由 `tests/check-branch-guard.test.ts` 用**真仓库**跑。

**第二个本地钩子：`prepare-commit-msg`（合并提交必须双亲，ISSUE #1594）**

13.6.1 守的是「**在哪儿**提交」，它不回答「这次提交**是不是**合并」。而这正是上一次
squash 合并把 `master` 上几批修复整体回退的现场：解冲突时 `git checkout`
（含 `checkout -b`、`branch -f` + `checkout`）会**静默清掉** `.git/MERGE_HEAD`
与 `.git/MERGE_MSG`（实测退出码 0、不留痕迹），此后 `git commit` 照常把合并结果落成
**单亲提交** —— 树是对的、拓扑是错的，平台侧认不出「已合并」，PR 一直显示冲突，
而本地钩子四组全绿。

所以补一条判据，落在 `.githooks/prepare-commit-msg`（入口）→
`node scripts/gates/check-merge-parents.mjs`（判据本体）：

- **提交信息声明自己是合并**（首行是 git 会写的那几种：`Merge branch` /
  `Merge remote-tracking` / `Merge tag` / `Merge commit` / `Merge pull request`）
  **时，本次提交必须真的有两个父**。父数取自 git 自己的事实：`1 + MERGE_HEAD 行数`；
  `MERGE_HEAD` 不在而消息是合并信息 —— 那就是回退发生的形态，**当场阻断**并给出
  重建合并的出口（`git reset --soft HEAD^` → `git merge --no-commit <分支>` → `git commit`）。
- **为什么不在 `pre-commit`**：`pre-commit` **看不到本次的消息** —— 实测
  `COMMIT_EDITMSG` 在那一刻仍停在**上一条**提交的信息上（git 先跑钩子、后落盘消息）。
  `prepare-commit-msg` 收到 `$2`（source），能干净地把 `--amend` 排除在判据之外：
  amend 一个合并提交时消息照样是 `Merge …`、`MERGE_HEAD` 也照样不在，但父提交从
  `HEAD` **继承**（结果仍是双亲）—— 只看消息 + `MERGE_HEAD` 会把真正来修合并信息的
  人 100% 拦下。
- **边界**（都取保守放行，与 13.6.1 同口径：判据无从命中时不该误报）：
  source 是 `commit`（`--amend` / `-c` / `-C` / cherry-pick / revert）→ 放行；
  取不到消息 → 放行；非 git 目录 → 放行；合并字样只出现在正文（非首行）→ 放行。
- 规则自测：`tests/check-merge-parents.test.ts`（真仓库跑拓扑：普通提交放行、
  真合并提交放行、**声明是合并但单亲阻断并给出出口**、`--amend` 一个合并提交放行、
  正文提到 `Merge branch` 不算声明、非 git 目录放行，另加钩子入口的 `$1` / `$2` 透传）。

**同一入口的第二条判据：双亲在、内容丢了一侧（ISSUE #1618）**

上面那条判的是**形态**。而实测丢东西的那两次（`ad81a912` / `bdabd26f`）**形态全对**
—— 双亲在、消息也像样，只是某个文件**整份取了非 HEAD 那一侧**，把 HEAD 侧已合入的
改动一笔退回。所以 `.githooks/prepare-commit-msg` 里**一前一后**接了两条判据：

```sh
node scripts/gates/check-merge-parents.mjs "$1" "$2" || exit 1     # ① 形态档（#1594）
exec node scripts/gates/check-pending-merge-loss.mjs "$2"          # ② 内容档（#1618）
```

② 的三条合起来才算命中（缺一条都会误报）：结果版（索引里那一版）**不等于**
`HEAD` 侧那一版、**等于** `MERGE_HEAD` 侧历史上对那个文件出现过的某一版、
且 `HEAD` 侧在该文件上**确有还没被取代的改动**（`HEAD` 那一版 ≠ merge-base 那一版）。
只有「你动了它、对方也有一版、结果取了对方那版」才是整份取一侧；「只有对方动过那个
文件」是**正当**的，不报。阻断话术指名叫哪几份、并给出口（`git checkout HEAD -- <文件>`
或 `git checkout --merge <文件>` 重解一次，**别整份 goback**）。

**它与 1-1（事后复算档）共用内核** `scripts/base-check/merged-side-loss-core.mjs` 的
`findEarlierVersion` —— 两个执行者问的是同一件事：「结果里这一版的内容，是不是等于
某个更早版本的内容」。内核只接**已经取好的事实**（结果 blob、候选历史 sha 清单、
取某版本的函数），不认识「基线」「HEAD」「MERGE_HEAD」这些业务名词，也不含任何
传输层代码（§18.4 / §12.12 的分工）。

- **认账出口**（「逐份确认后按原样提交，并在提交信息里写清为什么」的执行者，ISSUE #1981）：
  `acknowledgeReason()` 读 `prepare-commit-msg` 给的 `$1`（提交信息文件），三件都要 ——
  ① 消息里有本案落款「整份取一侧」（一句「我确认了」不算，得先说明在认哪一档账）；
  ② 被拦的**每一份**文件路径都出现在消息里；③ 路径所在那一行**真有理由**（只有一条
  `- <路径>` 的清单行不算：「写清为什么」是这条出口的全部内容）。读不到消息维持原判
  （「没读到」不是「认过账」）。没有这一档时，那条出口等于不存在 —— 唯一的出路退化成
  `--no-verify`，而它关掉的是**整条钩子**（分支守卫与全部结构判据一起走），比误报贵得多。
  入口侧两处配套：`.githooks/prepare-commit-msg` 必须**两个参数都透传**（`"$1" "$2"`），
  判据侧按**形状**认位置参数（第一个落进 `$1` 位置的若是 `merge` / `commit` 这类 source，
  说明 `$1` 缺省）—— 只带 source 的调用（体检、`--amend` 那一档的用例）与带齐两个的调用
  都要能跑通，因为这个入口已经因为「`$2` 落进 `$1`」静默失效过一次。
- **取证用 `cwd` 指仓库根**：判据会从**别的目录**被起起来（钩子、自检、临时工作区），
  靠继承来的 cwd 去问 `git diff` / `merge-base`，那是「在另一个路径上问同一个问题」。
- **边界**（全取保守放行）：`source=commit`（`--amend` / cherry-pick / revert）→ 放行；
  **非合并提交 → 零输出、零耗时**（`MERGE_HEAD` 不在时第一行就返回，普通提交每次都
  会走到它，不能加噪声）；浅克隆 / 取不到 merge-base → 放行并说明；
  生成物（`docs/api/**`、`docs/generated/**`）→ 不判（退回即常态，同 1-1）。
- 规则自测：`tests/pending-merge-loss-gate.test.ts`（格子数以 `pnpm exec vitest run` 的
  输出为准，别在这里写死：真仓库跑合并 —— 整份取一侧 → 拦并指名、正确保留两侧 → 放行、
  非合并 → 零输出、`--amend` → 放行、**只有对方动过那个文件 → 放行**（误报防线）、
  生成物 → 不报、非 git → 放行、混合 → 只报该报的那一份；认账出口三条反面
  （没落款 / 只有路径没理由 / 点错了文件）；另加两条钩子接线与「与 1-1 共用内核」）。

> **`.githooks` 下的两个钩子是两件事**：`pre-commit` 管「提交这一刻的门槛」，
> `prepare-commit-msg` 管「提交消息与拓扑是否自洽」。两者都由
> `core.hooksPath=.githooks` 覆盖调用，`scripts/install-git-hooks.mjs` 不必改 ——
> 但**判据执行者的口径要跟着长**：`scripts/gates/check-gate-executors.cjs` 的
> `EXECUTOR_SOURCES` 已把 `prepare-commit-msg` 一并收进「谁在跑它」的来源
> （漏登记 = 那条判据被判成「无执行者」，方向正好反了）。

#### 13.6.2 master 基线可以带着硬闸红 —— 被拦先复算，别以为是自已改坏了

**机制缺口**：本地 `pre-commit` 拦的是**提交**，PR 在平台侧是 **squash 合并**，
那一步**不跑本地钩子**；而平台侧那条流水线（#1959 起）取自**源分支**、属「不可信事件」
（13.6.1），且它跑的是另一份清单。两条合起来的后果是**违规仍可能落进 `master`** ——
不是「必然」，但足以成为所有人接下来的基线。

为什么这比「测试基线红」严重一档：门禁分两类——

| 类型                         | 有无「带病通行」的中间态                 | 落到 master 的后果                                               |
| ---------------------------- | ---------------------------------------- | ---------------------------------------------------------------- |
| 棘轮类（有基线文件）         | 有：基线数字就是「已知存量」             | 下一个人照常提交，存量被记账、看得见                             |
| **硬闸类**（须为 0，无基线） | **没有**：设计上就不接受「冻结一个数字」 | **从那一刻起，凡是从 `master` 分出的提交都被拦住**，包括无关改动 |

实例（实测）：#1183 合并后的 `master`（8363f21）带着 1 处 P80（视图层 `w-N` 与 `h-N`
同值应换 `size-N`，`src/components/workshop/ShotStudio.tsx`）。P80 属 82 条硬闸之一，
没有基线可登记 → 后续**每一个**提交都在钩子 D 组被拦，而被拦的人第一反应会是
「我改坏了」。

**处置口径（按序做，不要跳）**：

1. **先复算基线，再怀疑自己**：把拦住你的那条门禁在干净的上游提交上再跑一遍——
   **这一条现在有执行者**（`node scripts/gates/base-check.mjs`，ISSUE #1569 收尾）：

   ```bash
   node scripts/gates/base-check.mjs check-ui-primitives          # 换成拦住你的那条（钩子标签 / 脚本名 / 整条命令都认）
   node scripts/gates/base-check.mjs --fetch "UI 基元复用棘轮"     # 先 fetch 再复算
   node scripts/gates/base-check.mjs --json node scripts/gates/check-ui-primitives.cjs   # 机器可读（碎片里要贴的那句事实）
   ```

   它给你**五态之一**（`--merge-state` 那一档给第六态 `merge-red`，见下），每一态的下一动作不同（下面的口径就是它的话术）：

   | 结论            | 含义                                                          | 动作                                                                                                                                                                  |
   | --------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `baseline-red`  | 干净基线上**同样命中** ⇒ 别线的红，与你的改动无关             | 挡路的就地修掉；不挡路的按 §11.12 登记。**不许**为它放宽判据，也不许 `--no-verify`                                                                                    |
   | `yours`         | 基线上绿、你的检出红 ⇒ 你的改动引入的                         | 修你自己的代码，别去动基线                                                                                                                                            |
   | `current-green` | 你的检出上已经不红了                                          | 没什么可复算的（已修 / 判据只在别的输入面上触发；`--merge-state` 在场时会**先把合并态量掉**再说这句，见下）                                                           |
   | `inconclusive`  | 命令在某一侧**没跑出结论**（三条入口，见下）                  | **不构成证据**。先让它真能跑出结论再复算（三种形态的出口不同，见下）                                                                                                  |
   | `load-flake`    | 两侧都红、且两侧输出**都是超时形态**                          | **疑似负载假红**，不是别线的红、也不是你的红。先隔离复跑定性（见 §13.6.4），**不要**照 `baseline-red` 登记                                                            |
   | `merge-red`     | 本检出绿、**合并态红**（只出自 `--merge-state`，ISSUE #3043） | 红来自「分支 ⊕ 目标」的**组合**：不是基线的红、也不是本检出的红，别照那两档的动作走。本地复现这棵树（`git merge <目标分支>`），把组合才现形的那处修在**自己的分支**上 |

   **为什么「没跑起来」要单独一态**：Node 找不到模块时的退出码是 **1**，与「判据跑了
   且红」逐字同形 —— 只读退出码必然把后者读成前者，而这两件事的下一动作完全相反
   （一个去修代码、一个去查命令/环境为什么不对）。所以这一档不能由退出码判。

   它有**三条入口**，都是实测撞出来的：

   | 入口                                        | 指纹                                                                                                          | 出口                                                                                                                                               |
   | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
   | **目标不存在**（静态）                      | `node <相对路径>` 那个文件不在快照里 ⇒ 判据自己造 127                                                         | 那条判据多半只存在本检出的未提交改动里 —— 先提交或修正命令（基线是干净的上游快照，看不到工作区，这是正确语义）                                     |
   | **一条用例都没收集到**（动态，ISSUE #1652） | `Tests  no tests`、`Cannot find package` / `Cannot find module` / `ERR_MODULE_NOT_FOUND` / `MODULE_NOT_FOUND` | 在基线 worktree 里跑一次 `pnpm install --frozen-lockfile`，或把 worktree 建到与目标侧**同一个盘 / 同一个根**下（`--keep` 会把路径打出来）          |
   | **判据自己退 2**（三态口径，ISSUE #2791）   | 退出码就是 **2**；它的输出里通常逐字写着「不算绿也不算红」/「前提不成立」那一类话                             | **不是**修代码、**更不是**登记 `KNOWN_FAILED_FILES`：照它点名的那个前置清掉（例如环境里串进来的 `npm_config_*`、缺的引用），**然后重跑这一次复算** |

   第二条入口的现场：被 C 组拦下一条 30s 超时，按 §13.6.4 复算，第一次报
   `inconclusive`、第二次却报了 `baseline-red` —— 依据是基线那一侧
   `Test Files  1 failed (1)` + **`Tests  no tests`**（`@testing-library/jest-dom`
   链到了链不上的 `@adobe/css-tools`）。**一个用例都没跑起来**，这不是「判据跑了且红」，
   而它退的是 1，静态那条「目标存不存在」也看不见它（目标在，是运行时依赖链断了）。
   走错这一档的下场不是「结论难看」：`baseline-red` 的下一动作是就地修 / 按 §11.12
   登记，而这次根本没有「一条有主的账」可登 —— 下一次它不红，那条登记从此就解释不清
   （同 §13.6.4 反对把负载假红读成 `baseline-red` 的理由，只是换了触发原因）。

   第三条入口的现场（同一条命令、两侧同码）：`node scripts/gates/base-check.mjs "node scripts/ci/ci-affected-tests.mjs"`
   报的是 **`baseline-red`（本检出 2，origin/master 2）**，而它自己引用的那段基线输出末尾
   逐字写着「※ 这一档**不算绿也不算红**」—— 两份说法在同一条结论里并存。根因很薄：
   `judge()` 只看「非零」，而本仓门禁入口普遍是**三态**（0 绿 / 1 事实红 / 2 这一跳没结论，
   且 2 压 1 —— 同口径见 `check-daily-attendance` 的「退 2 不算绿」与 §13.5.25 的档位话术），
   于是 **2 与 1 在代码层面逐字同权**。后果与前两条同型：`baseline-red` 的下一动作是
   「就地修或按 §11.12 登记」，而这一次什么都没判 —— 登记的是一条不存在的账。
   它是 #2597（corepack 占位文件让每条 pnpm 形态的门禁退 **1** ⇒ 也被读成 `baseline-red`）
   的另一半：那一单修了「1 里有一种是环境」，这一单修「还有整整一档 2 从来没入口」。

   判据自己的话术会把命中的是**哪一侧、哪一种**打在 `没跑出结论：…` 那一行里
   （退出码同形，只有输出里的指纹分得开）；而「收集到了用例」的**反向**也被钉住 ——
   `Test Files  1 failed (1)` + `Tests  3 failed | 5 passed` 必须仍判 `baseline-red`，
   不许把真红吞成 `inconclusive`。

   **为什么「负载假红」也要单独一态**（ISSUE #1641）：它同样与「真红」在退出码上同形，
   而它的归属**第三种** —— 「既不是别线的、也不是你的，是这一刻机器的」。四态里没有
   它时，两侧都红 ⇒ 报 `baseline-red` ⇒ 照那个动作**把一次调度抖动登记进
   `KNOWN_FAILED_FILES`**，而下一次它又不红 —— 那条登记从此就是一条会静默失效的账。
   判据是指纹（两侧输出都带 `Test timed out in …` / `Failed to start forks worker` /
   `超时（Ns）` 这类形态），**指纹不是结论**：命中只说明「值得再验一次」，
   放行仍由隔离复跑的结论定。完整口径见 **§13.6.4**。

   **为什么要有 `merge-red`（第六态）**（ISSUE #3043）：`current-green` 的短路隐含着
   一个前提 —— 「被判的就是本地这棵树」。而平台 PR 建的是**合并态**（分支 ⊕ 目标分支），
   存在第三种事实：**本地绿、合并态红、没人量过**。那一形下「无需复算」这句话
   **不构成证据** —— 立案现场里，归因的人为了定性跑足了四条命令（diagnose、本地 tsc、
   base-check、`git show` 上游那份文件），这四条正是 base-check 该替人做的事。
   `--merge-state` 把那棵树真建出来量（临时 worktree 落在目标 ref 上
   `git merge --no-commit --no-ff <HEAD>`，与平台合并预览同一内容；跑不起来 / 冲突 ⇒
   `inconclusive` 并点名冲突面）。**它只接单命令档**（被拦下时复算那一条；
   `--base` 那一批本来就是合并语义）；不给这个输入时行为与从前逐字一致。
   读数里要点名树的两端（`origin/master@<sha> ⊕ HEAD <sha>`）—— `origin/master`
   旧不旧，读者拿它与平台 build 的 sha 对照（`--fetch` 是人的动作，判据自己不发网络）。

   **档位高低**（`judge()` 逐条判的顺序，也是整批 `summarizeRows` 的优先级）：

   ```
   current-green  >  inconclusive  >  yours  >  load-flake  >  baseline-red
   ```

   即：绿压过一切；「没跑出结论」压过一切红（127、「一条用例都没收集到」与判据自己
   退 **2** 都算 —— 第三种就是上面那格 #2791，它在代码层面与 1 同权过一次）。
   ⚠️ 「绿压过一切」**只在被判的就是本地这棵树时成立**：`--merge-state` 在场时，
   「本检出全绿」不再短路，而是先把合并态量掉（#3043）—— 没量过的树不构成证据。

   **Windows 上的 `pnpm exec …` 形态**（ISSUE #1652 顺带）：`pnpm` 在那里是 `.cmd`
   垫片，`spawnSync` 不开 `shell` 就找不到它（`ENOENT` ⇒ 127 ⇒ `inconclusive`）。
   判据现在对 `pnpm` / `npm` 这两个命令开一层 shell，所以那一形态能跑；
   若仍看到 127，话术会直接点名「改用 `node node_modules/<pkg>/<bin>` 形态」，
   而不是让人以为是自己命令写错了。

   **它刻意不做的事**：不 `git fetch`（网络是人的动作）、不替你决定「挡不挡路」、
   不自动登记 `KNOWN_FAILED_FILES`、不自动改判据 —— 那是判断，判据只保证**事实**
   这一半可复算。临时 worktree 建在系统临时目录、跑完即删（`--keep` 保留人工排查）。

   **并行 worktree 的落点口径**（ISSUE #2935 / #6261 / AGENTS 硬规则 30）：
   `git worktree add` 分两类 —— **功能 worktree**（为某张单并行开发的那一份）统一落
   仓内 `.worktrees/<名>`（已入 `.gitignore`，检出内容不进库），不再用系统临时目录；
   **自动化探针的一次性快照**（`scripts/gates/base-check.mjs`、
   `tests/helpers/probe-worktree.ts`）仍可落系统临时目录
   （`mkdtempSync(join(tmpdir(), …))`），它们各有「跑完即删 / `--keep` 保留」的生命周期。
   **清理是完成条件**：PR 合并 / 关闭 / 放弃后，当次从主检出执行
   `pnpm worktree:remove .worktrees/<名>`（先摘 `node_modules` 链接，再
   `git worktree remove`）→ `git worktree prune`；顺序必须**先摘 worktree、再删分支** ——
   分支被另一棵 worktree 检出时 `git branch -D` 会失败，`pnpm ship --clean-branch`
   那一跳也一样。建树入口 `pnpm worktree:add` 已只收 `.worktrees/` 下的落点
   （ISSUE #6261）；系统临时目录只留给不经该入口的自动化探针。
   **禁止落 `.git/` 下**：Vite/vitest 的 `server.fs.deny` 默认含 `**/.git/**`，
   落进去的检出里 DOM 档用例在模块加载期就被 deny（报错是 "Cannot find module" 族，
   指不到真实原因）；且 `.git/` 是 git 自己的簿记目录，不是放工作树的地方。契约判据
   `tests/worktree-location.test.ts` 扫全仓调用点守着这条（正/负控在场）。

   **worktree 里也不许放指向主检出的 junction / symlink**（ISSUE #4058 现场）：为省一次
   冷装，把主检出的 `node_modules` 用 `mklink /J` 接进临时 worktree 后跑测试，随后
   `git worktree remove --force` 清理该 worktree —— 目录删除**沿 junction 递归进了链接
   目标**，主检出的依赖被整棵删空（`ls node_modules` = 0 项，`vitest` / `oxlint` / `tsc`
   全部 `Command not found`），只能 `pnpm install --frozen-lockfile` 重装。口径：
   **worktree 里不要放指向主检出的 junction / symlink**（尤其 `node_modules`）；共享依赖
   要么每树自装（`pnpm install --frozen-lockfile`），要么用 pnpm 自身的共享机制，不要用
   目录链接；**删 worktree 前先拆掉这类链接**。将来谁写 worktree 清理工具，判据必须
   「先拆链、再删树」。

2. **判断它挡不挡路**：挡路（硬闸类，所有人都提交不了）就地修掉；不挡路（棘轮类、
   或测试基线红）按 §11.12 登记进 `KNOWN_FAILED_FILES` 并写清归属与「别处更强的执行者」。
3. **修了就写清归属**：硬闸红随本批一起修时，**单独一个 commit + 单独一条
   `changelog.d/` 碎片**，碎片里写明「这条不是本 PR 引入的」＋复算证据（哪个上游提交、
   命中几处）＋为什么顺手收掉。混进功能提交里会让人以为那是本次改动的附带调整。

**为什么允许「顺手修别线的一行」**：一行 class token 替换零业务语义，而它挡住的是
全仓库的提交能力 —— 代价不对称。**判据不是「谁的文件归谁」**：这条判据的成立条件是
「修法的机械性」＋「不修就没人能提交」。反例：别线的**测试断言红**不许这样处理
（那要判据的作者决定并档还是改判据，见 §11.12 的「每一条都写归属与谁来修」）。

**这条纪律的执行者在哪**（ISSUE #1569 收尾前它是「还没有机器判据」的）：

- **第 1 步（复算基线）**：`node scripts/gates/base-check.mjs <被你拦下的那条>` —— 见上面
  那张四态表。它把「哪个上游提交、命中几处」这句碎片必须写的事实**算出来**，
  而不是让人凭记忆复述。
  - **它拿哪条当基线**（PR #1913 的教训）：**主干与 `HEAD` 不同 ⇒ 取主干**，只有两者
    同义（在 `master` 上直接干活 / 刚快进过）时才退回 `@{u}` 那套候选。旧口径那句
    「与你对比的就是你这条线的上游」在**推送过的 PR 分支**上是错的：`@{u}` 就是你自己
    那条线，而人复算前往往刚把 `origin/master` 合进来 —— 那批改动不在基线那一侧，于是
    **主干自带的红会被判成 `yours`**（极端形态：合并还没推，`@{u}` 逐字等于 `HEAD`，
    等于自己跟自己比）。实测正是这个形状：合并 master 后 e2e 冒出的 3 条红属于
    `baseline-red`，旧口径要算到复算的人头上。
  - 报告**必须把取了哪条说出来**（`[base-check] 基线取的是主干 \`origin/master\`…`）——
    一份写着 `up/<自己的分支>`的输出读起来像「与主干比过」，而它一个字都没比。
    回归见`tests/base-check.test.ts`的`PR 分支合过主干 ⇒ 基线取主干`，那条夹具就是把
    主干推进一个违规、再在 PR 分支上合并它。
- **第 2 步（挡不挡路）**：仍由人判（硬闸类 vs 棘轮类），判据不代替这个判断。
- **第 3 步（修了写清归属）**：`check-changelog-fragments.cjs` 在钩子里守着碎片的
  形态；「这条不是本 PR 引入的」这句话本身没法机器判（它是叙述），但它引用的
  **复算证据**由 `base-check.mjs --json` 给出，可被复核。
- **合并前跑一遍 `pnpm check:premerge`**（= `node scripts/gates/premerge-check.mjs`）：
  **这一条现在有执行者了**（ISSUE #1591 起立、#1611 拍板收成一条命令）。

  上面三步全是**事后**的（被拦下才知道基线红）。而「我的分支绿 → `master` 绿」之间
  那**一跳**此前没有任何判据 —— 平台侧 squash 合并**不跑本地钩子**，而平台侧那条流水线
  （#1959 起）跑的是另一份清单、且取自源分支（13.6.1）。于是「本地绿」这个事实推不出
  「合并后绿」，实测代价是
  一批 `tsc` 错直接落进 `master`，然后拦住从它分出的**每一个**提交（硬闸形态）。

  `--base` 补的就是那一跳，且**不新开通道**：它复用「被拦下时复算一条」的同一套事实
  （干净快照 + 五态归属），只是把面从一条扩成一批 ——

  ```bash
  pnpm check:base:batch                    # 复算「钩子里那批全仓判据」
  pnpm check:base:batch --json             # 机器可读（逐条给归属）
  node scripts/gates/base-check.mjs --base "tsc --noEmit"   # 只复算点名的那几条
  ```

  四条设计口径（决定它是不是「看着在守、其实没守」）：

  | 口径             | 做法                                                                                                                                             | 不做会怎样                                                                         |
  | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
  | **面从哪来**     | 从 `.githooks/pre-commit` 的步骤里**现算**（`run` 与单行 `run_group` 两种形态都收）                                                              | 抄第二份清单 → 漂；只读 `run` → **漏掉 A/B 两条**（tsc 与 eslint，正是立案那两条） |
  | **哪些能进这批** | 有 `--staged` / `--changed` 的、或只在改动命中某目录时才做事的（`shell-gate`）**一律不收**                                                       | 问一个它们回答不了的问题（干净快照里没有暂存区）⇒ 一行**假绿**                     |
  | **整批结论**     | 任一条「没跑出结论」（127 / 一条用例都没收集到 / **退 2**）**压过**「有红」⇒ `inconclusive`；混着 `baseline-red` 与 `yours` 时报更严重的 `yours` | 拿一个无法归因的读数下判决（三者与「跑了且红」在退出码上同形）                     |
  | **快照里的依赖** | `git worktree` 快照里**链上本检出的 `node_modules`**（符号链接、只读方向）                                                                       | 近一半判据以「红」的形态报错（实测 9 条），结论被污染                              |

  三条环境口径（都是实测撞出来的）：

  - **钩子从被复算的那份检出读**，不锚在脚本安装位置 —— 锚错时在两个不同检出上跑
    同一条命令会各自拿到**对方那份钩子**，而输出看起来完全正常（实测：临时仓库里报
    「50 条判据」，那 50 条来自另一个检出、在临时仓库里一条都跑不起来 ⇒ 整批假红）。
  - **基线引用只认「要并进去的那条」**（各 remote 的 `master` / 本地 `master`），
    **不退回 `@{u}`**。后者是「我这份检出从哪来」，在 PR 分支上就是**你自己的分支**
    —— 拿它当基线等于自己跟自己比，输出「50 条全绿」、看起来一切正常，却一个字节
    都没回答「并进去会怎样」。取不到就判失败让人显式给一条，不拿错的基充数
    （同 §13.6.2 第 1 步那句「取不到上游引用即判复算失败」）。
  - **快照收尾的顺序固定为「先摘链、后摘 worktree」**（ISSUE #2852）：快照里那条
    `node_modules` 链接的方向是「快照 → 你的工作树」，而 `git worktree remove --force`
    与 `fs.rmSync(dir, {recursive: true})` 在 Windows 上都会**跟着 junction 走进目标
    目录** —— 清快照等于清你的工作树（实测：一次 remove 之后主树的 `node_modules/.bin`
    与受版本控制文件一起没了）。`base-check.mjs` 的 `unlinkDependencies()` 只摘
    reparse point 本身（实测主树毫发无损），两步顺序不可换；机器上若有**修复前遗留**
    的 `comfy-base-check-*` 残骸（实测一次清出 13 个目录、6 条活链接，指向的还是
    另一份检出），清它们也按同一顺序：`rmdir` 链接本体 → 再删目录。

  它不需要 CI、不花核时、零事件：人点合并前跑一次，或在 PR 里 `@` 评审 NPC 唤起一轮
  （§13.5.4 的「按需召唤」那一层，不 `@` 就不跑）。`pnpm check:all` 仍是**更宽**的那一档
  （它另外跑全量单测 + 覆盖率 + 依赖漏洞扫描），两者不互相替代：`--base` 判的是
  「**这批全仓判据**在合并后会不会红」，`check:all` 判的是「整条质量面」。

  **这批判据的第二个来源：`CHAINED_STEPS`**（ISSUE #1605）。上面那一段说的是「面从
  钩子步骤现算」—— 而有一族判据**天然进不了钩子、却同样属于「合并前该算一遍」**：
  首发成员是 `scripts/gates/check-commit-claims.mjs`（提交信息里的声明 ⇄ 那次提交的事实，
  口径见 11 §11.23.5）。理由是**本地看不到那个形态**：声明说的是某一次提交的树
  （「§x.y 照旧保留」），而丢失发生在**平台侧 squash** 那一刻 —— 实测 `ad81a912` /
  `bdabd26f` / `b9bedd37` 在 `master` 上都是**单亲**，信息里却带 `Merge origin/master
  into …` 字样，所以 `check-merge-parents`（§13.6.1）在 squash 之后判不出来（单亲
  是它的**正常形态**）。硬塞进钩子只会让人学会绕开它。

  这一族的成员表在 **`scripts/base-check/chained-steps.mjs` 的 `CHAINED_STEPS`**
  （**事实从它现算**，不在这里抄第二份清单）；它单独成模块有一条具体的理由：
  `scripts/gates/.tsc-diagnostic-executors.json` 把 `base-check.mjs` 的**声明行数**当零增量
  棘轮管（§13.5.14），而这一族的答案在 `--base` 那条链上 —— 写在同目录的这份模块里，
  **棘轮的对象与答案才落在同一个地方**。两条口径：

  - **`baseSide: false`** —— 它**不在基线那一侧跑**：它的对象是本检出这条线上的提交
    对象，而基线快照里没有那些提交（两侧问的不是同一问题）。不排除的后果实测过：
    新判据在基线上必然 `MODULE_NOT_FOUND` ⇒ 127 ⇒ `summarizeRows` 把**整批**压成
    `inconclusive`，而这一批里其它几十条的读数本来是好的。它红的时候只可能是
    「这次提交的声明与它自己的树矛盾」⇒ 纯粹的 `yours`，故另给了 `judgeOneSide`，
    不硬塞进四态的 `judge`（`baseCode === null` 在 `judge` 里会被读成 `baseline-red`，
    也就是**把这条红甩给别线**）。
  - **判的是「本检出相对基线的那些提交」**（`<ref>..HEAD`）—— 与 `--base` 问的
    「并进去之后会不会红」同源；没有待并提交时给空，不报假红。

  新增这一族的成员时，`scripts/gates/.on-demand-duties.json` 里那行也同批加（`fact.kind`
  是 `base-check-chained`，`check-on-demand-duties.cjs` 双向核对会当场发现漏登记）。

  **与「提交信息里的声明 ⇄ diff 的事实」的分工**（ISSUE #1605）：`--base` 自带的
  那批判据复算的是**代码**在合并后会不会红，它读不出「提交信息里那句话是不是真的」。
  那一半归 `scripts/gates/check-commit-claims.mjs`（§11.23.5）—— 立案现场 `ad81a912` 的
  文字自称保留了两节、而那次提交的树里两节都不在，`--base` 原生的那批对这一句无话可说。
  **两者都不进本地钩子**（平台侧 squash 本地看不到形态），但差别在**谁在敲**：
  原生那批由**钩子步骤**现算（人在合并前点一次 `--base` 就跑），而声明那一族是
  **`CHAINED_STEPS`** 收上来的第二个来源 —— 同一个入口、同一次敲击，多算一条事实。

  ##### 13.6.2.1 「合并前的固定动作」是**一条命令**，不是三条纪律（ISSUE #1611）

  这一跳此前有三条**都天然跑不进 `pre-commit`** 的判据（本地钩子面前根本没有那次
  squash 合并）：

  | 判据                    | 核什么                                                                                                                                                                                                                                             | 落点                                |
  | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
  | `--base` 复算（#1591）  | 钩子里那批全仓判据在**干净快照**上红不红（快照 = 分支 ⊕ 目标的合成树；带 `--staged` 的步骤按 `STAGED_TO_FULL_TREE` 登记表剥旗标判全仓，#4833；平台已判全量的按 `PLATFORM_ONLY_IN_BASE` 登记表摘出复算批，#4894 —— 判据本身仍留在钩子与平台那一格） | `base-check.mjs` 的 `baseCheckMany` |
  | `check:claims`（#1605） | 提交信息里那句「§x.y 照旧保留」是不是真的                                                                                                                                                                                                          | `check-commit-claims.mjs`           |
  | 合并面（#1617）         | 合并有没有把**一侧整份覆盖掉**                                                                                                                                                                                                                     | `check-merged-side-loss.mjs`        |

  三条各自的判据都不缺，缺的是**「记住跑全」这件事本身**。把它写成文档里的三条命令
  等于把执行者交给纪律，而纪律的三种漏法（漏跑一步 / 顺序反了 / 只跑了自己记得的那条）
  **都不报错** —— 这正是 §9.2 第 3 条禁止的静默失败，也是本仓库反复踩的那一族
  （「声明写得出来不算数，读的人在跑才算」，§11.23）。

  ```bash
  pnpm check:premerge                 # 三段全跑，人眼看的报告（手动默认跑全套）
  pnpm check:premerge --full          # 同上；「全套」这一档的显式写法（手动与默认逐字相同；pre-push hook 自带 --light，不会出现 --full）
  pnpm check:premerge --json          # 机器可读（逐段给结论）
  pnpm check:premerge --skip-claims   # PR 里还没写合并信息时
  pnpm check:premerge --only=base     # 只跑一段（排查用）
  ```

  认不出的旗标**退 2 并点名**（ISSUE #2764）：拼错的旗标既不生效也不报错的那些年里，
  「我加了全套那一档」这句话没有任何依据 —— 2 的读法是「这一跳没有结论」，不是「跑过了且绿」。
  `--full` 与 `--light` 同时给同样退 2（两个方向的口号同时出现时，入口不替人挑档）。
  **本地 pre-push 默认轻档（改判：本地不跑重档，重档放 CI）**：`.githooks/pre-push` 设
  `COMFY_PREMERGE_LIGHT=1`，`premerge-proof.mjs` 据此给 `premerge-check.mjs` 追加 `--light`，
  只跑本地形态档那几条（钩子调用形态 `node scripts/gates/premerge-proof.mjs "$1" "$2" <"$refs_in"`
  不变）；跳过的重档由 `premerge-check` 逐组点名，**不算「全套凭证」**；重档仍在平台 PR 流水线
  与每日兜底；要在本机跑全套用 `pnpm check:premerge --full`。

  **执行者不再是「人的记性」：这一跳现在挂在 push 上**（`.githooks/pre-push` →
  `scripts/gates/premerge-proof.mjs`）。本地看不到平台侧那次 squash 合并，而 push 是本地最后一个
  紧贴「这条分支要被合」的事件，所以触发点选它。代价实测过四次（同一台机器、同样的
  53–54 条判据红 0）：钩子内三次 **116 / 84 / 83 秒**（第一次 dry-run、后两次真 push，
  每次都完整走过「为什么要跑 → 复算 → 记证明」那条链），单独跑那次 **336 秒**。下界一直在往下走，说明这是
  缓存与机器负载的函数，不是常数 —— 所以**这一串数只写在这一个位置**：AGENTS.md 硬规则 6 与
  钩子打印那句都只说「分钟级」并指回这里。理由与本节立案的那族同源：同一个会漂的量抄到
  三处，就会有三处各自过期的机会（本轮刚在硬规则 5 那条上修过一次「壳里 37 条 `#[test]`」，
  实测已经是 52）。
  **600s 预算罩的是整个复算子进程**（本检出 + 干净快照两侧、四段），不是只罩快照那一侧 ——
  实测挂死的那次进度行写的是「本检出:eslint」（ISSUE #4662）。共享机上 type-aware oxlint
  可能 healthy-but-slow：7–10 分钟是正常的，并发负载下能到 30 分钟以上。600s 到点就把
  「慢到没跑完」压成退 2，而退 2 既不是绿也不是红 —— 不能拿它当「过了」，也不该让它
  把一次正常复算卡死。两条出口，**都不伪造绿**：① `COMFY_PREMERGE_TIMEOUT_MS=<整数毫秒，
  ≥60000>` 显式抬预算（非法值退 2 并点名，抬升本身也会在 stdout 念出来）；② 在飞的改动
  先手工 `pnpm check:premerge --light` 把判定交给平台，跳过的重档会被念出来、不构成全套
  凭证。别改默认值去「顺手修好」某一台机器，也别手工写 `.git/comfy-premerge-proof.json`
  冒充钩子跑过 —— `how` 字段会如实区分两条路径。
  **单格预算同源抬升（ISSUE #4889）**：上面那条出口此前只罩整个复算子进程，48 条判据仍各吃
  `runGateStep` 写死的 600s —— 实测本检出 eslint 601.3s 被砍成「没跑起来」（退 2），
  第一次推送整跳被拦；抬整体预算对它无效。现 `runGateStep` 的缺省预算取同一个显式值
  （恒 ≤ 整体预算；未设 / 非法值回 600s，非法仍由复算入口 `recomputeTimeoutMs` 退 2 并点名），
  `recomputeTimeoutMs` 的唯一实现收在 `scripts/launcher-core/shell.mjs`，并由
  `tests/run-gate-step.test.ts` 钉住「抬整体预算时单格同步抬」。
  **ship 侧的 `git push` 预算随这条预算走**（ISSUE #4753）：ship 的执行器曾给所有外部命令
  统一 180s 预算，而 push 会触发本条复算 —— 复算一超过 180s，`spawnSync` 就把 `git push`
  连同钩子整棵砍掉，`status: null` 被读成「push 失败（exit -1）」。症状是「后台跑 ship 稳定
  死在 eslint 档、前台裸 `git push` 正常」—— 前后台的差异其实是「有没有那条预算」，与宿主
  的进程管理无关（后台裸跑同一档 lint 实测 97s 完整跑完）。现在 push 预算 =
  `COMFY_PREMERGE_TIMEOUT_MS`（同一解析器，默认 600s）+ 180s 的 LFS / 网络余量；push 失败
  遇 `ETIMEDOUT` 时 ship 念「测量没发生，不是复算红」的尸检行，不再落进「看原话定因」的
  unknown。
  —— 每次 push 都跑它，按本仓库的节奏（一天几十次提交）换来的是每人十几分钟墙钟，
  而那不会让人更严谨，只会让人 `git push --no-verify`。所以它只在**两个输入之一变了**时跑：

  ```bash
  # 过期判定（两颗引用 + 一条本机记录）：
  #   本检出的 HEAD  · 上次 fetch 看到的 refs/remotes/origin/master
  git rev-parse HEAD                                # 证明里记的那颗不一样 ⇒ 跑
  git rev-parse --verify --quiet refs/remotes/origin/master   # 前移了 ⇒ 跑
  ```

  证明写在 **`.git/comfy-premerge-proof.json`**，不入库。理由是它记的是「**这台检出**在某个
  上游引用位置上复算过某一颗 HEAD」：放进版本库就会让同仓的并行检出互相作证（A 跑过、B
  直接免检），而假证正是这一族最坏的形态。它也**没有**登记成第四档新鲜度账 ——
  `FRESHNESS_TRACKS` 那三档的语义是「仓库级、今天有人自证过」，与本条的「这台检出对这两颗
  引用复算过」不是同一件事；登记了就会被 pre-commit 判成「每天必须跑一次五分钟」，那是另一
  种仪式。

  **这一跳的耗时也有账**（ISSUE #2832 起逐格、#4520 起补总墙钟与触发来源）：落在
  **`<检出根>/.tmp/timing/comfy-premerge-timing.jsonl`**（本机、不入库，布局见 §12.8.8），
  每次复算追加一行：**总墙钟** + 逐格读数（本检出每条门 / 快照建树 / 快照每条门 / 两个
  脚本段——各格之间有并发，**相加不是墙钟**，所以两格都记）+ `trigger`（`pre-push` 自动
  触发还是 `manual` 手工跑——两者负载不同，读数不许混着比）。翻看：
  `node scripts/gates/premerge-timing.mjs`（最近 10 次 + 逐格中位数前 10）；`--last N` /
  `--json`。Windows 双击入口是 `tools/start/view-timing.ps1`（默认把 pre-commit 那份
  `precommit-timing` 账一起看；跨平台等价 `pnpm timing:view`，登记在
  [launch-and-build.md](launch-and-build.md) §9.5）。它是**读数不是门禁**：记账失败只往
  stderr 说一句，绝不影响 push 的退出码。

  四条口径要说清，否则这条线会变成新的说谎源：① 上游引用来自**上次 fetch**，判据不做网络
  请求，所以话术里不许出现「已最新」（与 §13.5.13 同一条口径）；② 取不到上游引用时
  **退 2 拦住 push**，不许读成「没必要跑」—— 那会让没 fetch 过的检出静默免检；③ 红按
  **归属**决定拦不拦，不按「有没有红」决定：`yours` / `load-flake` / `inconclusive` 一律拦，
  逐条全是 `baseline-red`（master 上本来就红）时放行、但把每一条念出来并随证明记下 ——
  「不挡路」不等于「不说」。立案现场：这条线接上不到十分钟就撞上一条红，上游刚加的
  「基础设施层文件长度棘轮」在**干净的 origin/master 上就已经命中**（那条文件 957 行、
  基线登记 952），若照「有红就拦」，等于把别人的库存红变成每个人每次 push 的墙钟，
  而这一族最终的结局只有一个：学会用 `--no-verify`。归属由 `base-check --base --json` 的
  逐条 `verdict` 给出（只在 base 段报红的稀有路径上多问一次，绿路径仍只跑一次）；
  别的段（提交信息里的声明 / 合并丢一侧）红了不查归属，按构造就是本分支的事；④ 证明只在
  **没有引入新的红**时写（全绿一条干净的，`baseline-red` 那条带名单），红着不记 ——
  「跑过」与「跑绿过」是两件事（与 §11.8 同形）。
  **目的地那一问：推的不是本仓远端 ⇒ 跳过**（ISSUE #3025）。`pre-push` 对**每一次** push
  都跑，包括 `.cnb.yml` 的 endStage 把 PR 分支推向**镜像仓库**（GitHub）以及任何第三方
  备份远端 —— 那些 ref 与本条判的「这条分支要不要合进本仓 `master`」毫无关系。所以钩子把
  git 给的 `$1`（远端名）`$2`（远端 URL）一并传下去，判据侧 `isForeignRemotePush()` 拿
  URL 与 `git remote get-url --all` 逐个比对（**比 URL 不比名字**：名字随克隆方式变），
  对不上就按 `skip` 放行并念出目的地。

  立案现场是一次**假红**：平台侧检出是 `git init` + 单条 ref 的 `fetch` +
  `git checkout -f FETCH_HEAD`（`prepare` 阶段原文），`refs/remotes/**` 一条都没有 ⇒
  取不到上游引用 ⇒ `unavailable` ⇒ 退 2 ⇒ 镜像格那次 push 被自家钩子拦死，日志上看起来
  像镜像逻辑坏了，实际 `[mirror] 推送前这一读：通` 早就绿了。本地按同一形态复现：
  `resolveMergeBaseRef()` 回 `null`、`readRevisions()` 回 `upstreamSha: null`，与本仓
  `git clone` 那一形态（有 `refs/remotes/origin/master`）正相反。

  ⚠️ 这一判的**误判方向是不对称的**，别「顺手改成对称」：**取不到 remote 清单、或拿不到
  push URL ⇒ 判「不是外来」、照旧复算**。误判成外来的代价是**跳过一次该跑的复算**，误判
  成自己的代价是多跑几分钟 —— 前者会让假绿溜进 `master`，后者只是慢。同理 `unavailable`
  在**该有上游的地方**仍退 2（本仓远端 + 上游取不到那条用例钉着），这一刀不放宽②。

  钩子那侧只负责调用与 stdin 的分配（pre-push 的 stdin 只能读一次，LFS 与复算都要它），
  判据与编排一律不重抄（§12.12）。这条接线由 `tests/premerge-push-trigger.test.ts` 守着，
  并登记在 `scripts/affected-tests/affected-tests.mjs` 的固定清单里 —— 改 `.githooks/**` 会让增量层放弃收窄，
  守接线的那条如果只跟着改动走，恰好会在「有人把这一行注掉」那一次一条都不跑。

  **它不发明第二套编排**（§12.18 / §12.12）：`base` 段**直接 import** 既有实现的
  `baseCheckMany` + `resolveMergeBatch`（连「面从钩子里现算」这条都不再抄一份），
  另外两段是**子进程 + 退出码原样透传**。本入口只做两件事：**筛段**与**合成总码**。

  ⚠️ **段表 2026-10-20 又少一段**：`unitTests`（受影响用例）撤了 —— 它在本地两个执行者
  形态下给的都可能是调度超时假红（实测与边界见 §13.5.25），增量档先归平台 PR 流水线的
  `受影响用例` 一格；2026-11-02 那一格连同 `固定结构用例` 也随 ISSUE #3052 从 **CNB 侧**
  撤到每日全量单测（增量面是全量子集，覆盖不丢）。
  ⚠️ **「CNB 侧」这三个字是 2026-11-13 补的**（ISSUE #3662）：GA 的 PR 侧**仍跑**这两格
  （`pr-gate.yml` 的 `affected-tests` / `fixed-structural-tests` 两个 job）—— 撤的是 CNB 的
  stage 与本地那两个执行者，不是「PR 事件上不再判增量面」这件事。读数与逐条理由见 §13.5.41。
  撤段而不是「留一段恒跳过」：恒跳过的段会让
  `--json` 的读数里永远有一格「没跑起来」，而那一格不构成证据（本节的口径：没判 ≠ 绿）。

  | 口径         | 做法                                                                          | 不做会怎样                                                   |
  | ------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
  | **总码合成** | **「没跑起来」(2) 压过「红了」(1)**                                           | 拿一个无法归因的读数下判决 —— 正是 §13.6.2 第 1 步那条实测   |
  | **四态折算** | `current-green`=0 / `yours`·`baseline-red`=1 / `inconclusive`=2，只在**一处** | 两处各折算一遍 → 漂，且「同一个事实在两条入口上说成两回事」  |
  | **筛空**     | 三段全被跳过 ⇒ **退 2**，不许报全绿                                           | 「什么都没复算」被读成「复算过且全绿」（静默的绿比没有更坏） |

  **带锚点那两格的锚点由入口自己算**（`resolveForkBaseline()`，原名 `resolveLossBaseline`，
  #2070 起 `claims` 那格也用同一个）：`check-merged-side-loss.mjs`
  需要一个 `--baseline`，而它在「合并前」这一刻**是算得出来的** —— 就是那条线的
  **分叉点**：

  ```bash
  git merge-base <要并进去的那条> HEAD      # = 锚点
  ```

  语义与判据本身对得上：它问的是「结果版是不是退回了**基线之前**的某一版」，所以
  「基线」是分叉点，**不是上游的尖端** —— 拿尖端会把分支侧自己的正当改动整片读成
  差异（那个方向上的误报会让这条判据被学会绕开）。这与 `.githooks/prepare-commit-msg`
  那条提交前档（#1618）同源，那边用的是 `MERGE_HEAD` + merge-base。

  这一格**不是**「让判据自己算锚点」：那正是 #1605 §4 判过的天真形态（推「被丢的
  那一侧是谁」，而它在 squash 之后常已不可达，实测 `ad81a912` 上 128 份改动 → 0 命中）。
  分叉点是另一个问题，由 `merge-base` 直接给出。**算不出时退 2 并说清原因**
  （无上游引用 / 浅克隆），绝不静默退 0。

  **它回答「不是合并」这种正常形态**：「合并有没有丢一侧」那一格在 HEAD 不是合并时
  （日常、以及平台侧 squash 出来的提交）**跳过并退 0**，但**要说话**（打印「跳过：…」
  与原因）—— 这个 0 由「确实没有合并可判」担保，不由「判据没跑」担保。
  它与「取不到提交 / 浅克隆」是**两档**：后者退 2，绝不与前者混成一档（混了以后
  「这个动作天天报不构成证据」，真正的故障反而被噪声淹没）。

  > **这一格踩过一次坑，值得记下**：第三段最初写成裸 `script` + `args: []`，于是它
  > **恒退 2**（缺 `--baseline`）、整个入口**恒报「不构成证据」** —— 一次事实都没
  > 复算过，而输出看起来像「环境问题」。这正是本仓库反复踩的那一族：**判据在场、
  > 却什么都不做**。修法不是把判据降级，是把锚点补齐（见上）。

  **它不替代 `pnpm check:all`**：后者是更宽的那一档（另外跑全量单测 + 覆盖率 +
  依赖漏洞扫描）。`--base` / `premerge` 判的是「这一跳会不会把红带进 `master`」，
  `check:all` 判的是「整条质量面」。

  跨平台侧照 §9.5 的口径两处同步：`quality-gate.mjs` 的 `GATES.premerge`（`run: false`）
  与 `quality-gate.ps1` 的 `$Blocks` + `-Mode` 单选值（`check-ps1-consistency.mjs` 在
  pre-commit 核对）。**登记**：`scripts/gates/.on-demand-duties.json` 的 `premerge-fixed-action`
  行（机器事实取 `GATES.premerge` 的 `run: false`）+ §11.23.3 索引里的 `premerge-fixed-action`。

#### 13.6.3 「环境里跑不到门禁」不是结论 —— 先 `pnpm install`（ISSUE #1568）

13.6.2 说的是「**别人的红**怎么处置」。这一节说的是它**怎么进来的**里最隐蔽的一条：
**把「还没装依赖」读成「本机跑不了门禁」，据此跳过校验，再把这件事写进提交信息。**

**为什么这个读法是错的**：本仓库依赖**全部来自公开 registry** —— `pnpm-workspace.yaml`
里没有任何私有源配置，`minimumReleaseAge: 0` 也已关掉发布年龄门槛。所以**任何**检出、
**任何**容器 / NPC 工作区 / CI 镜像都把依赖装得上。`node_modules` 缺失只表示
「**还没装**」，与「本机不支持校验」是两件完全不同的事。

**实测读数**（无依赖容器冷启，实测口径供参考，不要在文档里当承诺写死）：

| 动作                                | 结果                                              |
| ----------------------------------- | ------------------------------------------------- |
| `pnpm install --frozen-lockfile`    | exit 0，冷装约 8 分钟（无私有源、无额外构建工具） |
| `pnpm exec tsc --noEmit`            | exit 0，零行输出                                  |
| `pnpm run lint`                     | exit 0（`--deny-warnings`，零警告）               |
| `pnpm exec vitest run <受影响文件>` | 全绿                                              |

**代价不对称**：装一次依赖是八分钟；而「跳过 tsc / eslint / vitest + 在提交信息里
写一句『走不到门禁』」的代价，实测是 **25 条 `tsc` 错落进 `master`**，然后拦住从它
分出的**每一个**提交（13.6.2 的硬闸形态）。前面那八分钟是为了不付后面那份账。

**判据入口**：`pnpm check:toolchain`（`scripts/gates/check-pnpm-available.mjs`）。它现在正面
回答那个被误判的问题 —— 依赖未装时分三行给「能不能装 / 装多久 / 装完能跑什么」，
并且显式点名「不得以本容器无 node_modules 为由跳过门禁」。它的 `node_modules` 判据
**直接 import 启动器的 `checkNodeModules()`**（`scripts/launcher-core/worktree.mjs`），
不再维护一份「只查 `.modules.yaml`」的弱化副本 —— 两份口径并存时，自检说 OK、启动器
说残缺（或反过来）是必然的，而那正是「同一个判断两个实现各自漂移」的老形状。

**答「跑不到」的唯一合法情形**：`node` / `pnpm` **本身**不可用（且 `corepack` 也修不
回来）。那时 `pnpm check:toolchain` 报的是**工具链**（非零退出 + 修复动作，见 §2.1.1–2.1.4），
**不是**依赖。分清这两件事就够了：依赖能装，工具链才可能真的没有。

**允许的最小动作**：`pnpm install --frozen-lockfile`（首次上手先 `pnpm env:init` 生成 `.env`，
否则 `.env` 预检会在起服务前拦下，见 launch-and-build §9.1）。装依赖期间**不要**跑
`pnpm dev`（原生模块被进程锁定会 EPERM，AGENTS 硬规则 9）。

**这条纪律的一个机器读者：`pnpm ship` 阶段 0**（ISSUE #2390）。那一格调
`scripts/gates/check-deps-freshness.mjs`，而那份判据的三件不同的事**共用一个非零码** ——
「远端在依赖面上前进过」（真漂移）、「依赖压根没装」（`installDrift.state = no-install`）、
「拿不到 git 状态」（`envBroken`）。只看退出码就必然把后两种念成「新鲜度红了」，
而「红了」在三态码里的意思是**有事实是红的** ⇒ 判据的措辞反过来教人做本节禁止的那件事，
后果是新克隆 / 评审容器 / NPC 工作区里整条 ship 链一步都走不了。

现在的分档由 `scripts/ship/ship-core.mjs` 的 `readFreshnessState()` 给（读判据自己的
`--json` 原值，不另立判定），四档各自对应本节那张表的不同行：

| 判据原值                          | 段位 | 念的那句话与下一动作                                                                    |
| --------------------------------- | ---- | --------------------------------------------------------------------------------------- |
| 一致                              | `0`  | 直接往下走                                                                              |
| 真漂移（②/③ 命中）                | `1`  | 「依赖新鲜度红了」⇒ `git pull` + `pnpm install`（该拦仍拦）                             |
| `installDrift.state = no-install` | `2`  | 「依赖还没装」⇒ `pnpm install`；**本地两段与平台两段照跑**（它们不需要 `node_modules`） |
| `envBroken`（拿不到 git 状态）    | `2`  | 出口是修 git 读数，`pnpm install` 治不了这一格                                          |
| 起不来 / `--json` 形状对不上      | `2`  | 「没有给出可读的结论」—— 既不念成「红了」，也不念成「没问题」                           |

两条与本节正文对齐的地方：**「没装」与「跑了且红了」在读数上必须分开**（「没测」不等于
「测出来是红的」，同 §13.6.2 的口径）；**`no-install` 与远端漂移同时成立时按漂移念** ——
只说「没装」会让人在旧基线上装一套旧依赖，出口漏掉 `git pull` 那前半步。

#### 13.6.4 时间型判据在 CPU 高负载下容易误红 —— 先隔离复跑，别抬预算（ISSUE #1641）

**判据一句话**：一条门禁/用例的红**如果带着超时形态**（`Test timed out in …`、
`Hook timed out in …`、`Failed to start forks worker`、`Timeout waiting for worker to
respond`、本项目 `with-timeout` 出口的 `超时（Ns）`），那它**首先是一个负载读数**，
不是一条结论 —— 先用 `--no-file-parallelism` 隔离复跑定性，再决定它是什么。
执行者 = `scripts/gates/base-check.mjs`（第五态 `load-flake`）与 `scripts/affected-tests/run-affected-tests.mjs`（超时形态自动等负载回落 + 隔离复跑）。

**为什么这件事在本仓库特别容易发生**：门禁用例普遍要**真起子进程**（Node / git /
oxfmt / vitest worker），而它们与「等资源」争的是同一样东西 —— 核。于是同一条
用例的墙钟与机器有多满**成正比**。实测（8 核容器，全量 66 个结构判据 = 钩子 C 组那一批）：

| 机器负载                            | C 组墙钟 | 结果                                                                                  |
| ----------------------------------- | -------- | ------------------------------------------------------------------------------------- |
| 8 核空闲（load ≈ 0）                | 31.9s    | 662/662 全绿                                                                          |
| 压到 load ≈ 16                      | 124.5s   | 662/662 全绿（慢 3.9×）                                                               |
| 压到 load ≈ 26                      | 182.8s   | 662/662 **仍全绿**（慢 5.7×）                                                         |
| 压到 load ≈ 42（再叠 60+ 自旋进程） | 230.8s   | `tests/check-a11y-rules.test.ts` 报 `Test timed out in 30000ms`，**隔离重跑立刻全绿** |

最后一行是这一节的现场：**同一份代码、同一个提交**，红的只是「那一刻机器有多满」。
`--no-file-parallelism` 单跑那份文件 4.0s 全绿。

**为什么四态不够用**（ISSUE #1641 的机制缺口）：负载假红**两侧都会红**，于是
`base-check` 的 `judge()` 会把它读成 `baseline-red`（「别线的红」）—— 而它既不是别线
的红、也不是你的红，是**这一台机器这一时刻的**红。照 `baseline-red` 的动作走
（就地修 / 按 §11.12 登记 `KNOWN_FAILED_FILES`）等于**把一次调度抖动记进历史**，
而下一次它又不红 —— 那条登记从此就是一条会静默失效的账。

所以 `base-check` 补了**第五态 `load-flake`**：两侧都红、且**两侧输出都带超时指纹**时
报它（只在单侧超时形态**不**降这一档 —— 那更像「你的改动让它变慢了」，归 `yours`；
`inconclusive` 仍然压过它）。整批的优先级是 `inconclusive` > `yours` > `load-flake` >
`baseline-red`。

##### 13.6.4.1 钩子自己会做这件事 —— 超时形态自动「等负载回落 + 隔离复跑」（ISSUE #1657）

上面那节写的下一动作「隔离复跑定性」在一段时间里**只有人能跑**：被拦下的人得先想到
`base-check`、再手敲 `--no-file-parallelism`，才知道那是不是假红。于是「无论机器多忙，
提交都能正常走下去」这件事**在钩子这一侧没有执行者** —— 超时就是终局。

现在有了，落在 C 组的启动器 `scripts/affected-tests/run-affected-tests.mjs` 里（口径一个字没改，
只把「重测一次」这一步机器化）：

| 情形                                         | 动作                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------- |
| 第一遍绿                                     | 照旧通过（不等、不复跑 —— 绿的那一档不付这份钱）                                      |
| 红、**不带**超时指纹（`AssertionError` 等）  | 一次都不复跑，直接阻断（**不把真回归洗成负载假红**，这是这一档最该守住的方向）        |
| 红、**带**超时指纹                           | 等机器喘口气，再 `--no-file-parallelism` 复跑**第 1 遍里失败的那几份**一次            |
| 复跑**绿**                                   | 放过 —— 负载假红                                                                      |
| 复跑仍红、**指纹已消失**（真断言 / 真挂死）  | 阻断（真红），指向 `base-check` 复算归属                                              |
| 复跑仍红、**每份都只带指纹**（按文件确认后） | **未校验**：放行 + 逐条点名「哪几份这次没被校验过」+ 复验命令 —— **不是绿、也不是红** |
| 复跑仍红、**有文件认不出自己**               | **未判定**：退 2 —— 「分不出哪份是超时」不等于「整块都只是超时」，见下段              |

⚠️ **判决粒度必须与取数粒度一致**（ISSUE #2225）：复跑面早已按文件收窄，判决却一度停在
`isTimeoutShaped(整块输出)` —— 于是「A 超时 + B 真断言红」被整块读成「只是超时形态」并退 0，
`scripts/ci/ci-affected-tests.mjs` 把这个 0 原样透传成平台 stage 的 **success**，B 那次真红
没有任何一格会看见。现在第 2 遍的红先按 `precommit-timing.mjs` 的 `failingSuiteTextsFromJunit`
**逐 suite** 取各自的失败文本来分档（一份超时只降级那一份）；第 2 遍的 junit 认不出的那些文件，
先做**有界逐文件补跑**（一份一次，那份退出码就是它的结论，上限见
`scripts/gates/.gate-thresholds.json` 的 `PER_FILE_RERUN_MAX`）；仍拿不到读数就落**未判定**（退 2）。
退 2 这一档的**落点在哪一侧**要说清：`run_group C` 里那一句 `return 0` 在档位开关**之前**
（2026-10-20 起本地不跑受影响用例，`COMFY_HEAVY_GATES=1` 也换不回来 —— §13.5.25），
所以钩子这一侧**没有**这一档的分支，也不在那里写一段永远跑不到的处理。真正的落点是平台那一格：
`scripts/ci/ci-affected-tests.mjs` 原值透传 ⇒ stage 非零 ⇒ **不再被算进绿**；而它也不是红 ——
话术点名的是「哪几份拿不到自己的读数」。本地手工那一跳（`node scripts/affected-tests/run-affected-tests.mjs`
或 `pnpm check:all`）读到 2 时同样按「未判定」念：既不许写成「已通过」，也不许照 `1` 去查产物。
`base-check` 的 `inconclusive`、出勤判据的退 2、`ci-build-readout` 的「没有结论」—— 与这一档
是同一个三态口径第四次出现，**0/1 两档的系统读不出它**。

三条**刻意**的形状：

1. **触发面窄**：只有带超时指纹时才复跑。真断言红不带指纹，一次都不复跑 ——
   放宽成「是红就复跑」等于放行一切（`tests/hook-affected-launch.test.ts` 用注入的假
   `spawn` 把五个方向各变异一次，全部被拦）。
2. **复跑只能更隔离，不能更松**：串行单进程 + 同一份**判决链**（跑的是第 1 遍里失败的那几份，
   不是换一批用例），**不抬任何预算**
   （这条是上一节那句「不要把预算再抬一档」的机器形态）。指纹清单与 `base-check.mjs`
   的 `TIMEOUT_SIGNATURES` **逐条同源**，由用例比对，防两份判别式漂移。
3. **判据只看「两遍测量各自的形态」，不看机器负载**（ISSUE #1747）：
   指纹在**第一遍**只说明「值得再测」，在**第二遍**才说明「给不出可信读数」。
   实测（8 核容器，同一份代码）——

   | 机器负载                 | 结果                                                   |
   | ------------------------ | ------------------------------------------------------ |
   | 空闲                     | 21s，691/691 全绿                                      |
   | load ≈ 67                | 205s，全绿                                             |
   | load ≈ 182               | 4 条 `Test timed out`（30s ×2、120s ×2），自动复跑启动 |
   | **load ≈ 300，串行复跑** | **仍有 1 条 30s 超时**（同一文件、另一条用例）         |
   | 负载归零后单跑那份文件   | 19s，32/32 全绿                                        |

   最后两行说明「串行是一剂药，但不是万能药」：负载到 300 时连单进程都排不上，
   而复跑那一刻机器还是满的。

   **这一档曾经因此判错**（ISSUE #1747，实测现场）：它拿 `os.loadavg()` 当判据 ——
   高于阈值就有界地等（5 分钟），等不到就「按真红上报」。三处都是病：

   ① `loadavg` 是**全局**读数，分不清「机器被别人占着」与「钩子自己就是负载来源」。
   钩子自己就吃掉约 1.0–1.2/核，阈值 1.5 只留一点点余量 ⇒ 共享机上永远落不下来；
   ② 等不到就把「**拿不到测量**」读成「测量结果不好」⇒ 阻断，而提交者没有任何代码可修
   —— 这正是「因为负载导致的红」本身；
   ③ 预算**逐块**计，块一多就是 5 分钟 × N。实测 8 块压到 load≈300 时：
   **`rc=1`、墙钟 1867197ms（约 31 分钟）**，红的全是同一份文件
   `tests/ratchet-update-guards.test.ts`（`Test timed out in 30000ms` / `120000ms`），
   中间刷了 66 行「每核负载 37.5（阈值 1.5）—— 等它回落再复跑」，最后以
   「这次的红**归不到代码上**，但它也不是绿」结尾 —— **然后照样阻断**。

   现在的判据换成**用第二遍测量的形态说话**，不再看 `loadavg`：第一遍带指纹只说明
   「值得再测」；第二遍**也**带指纹才说明「这台机器此刻给不出可信读数」⇒ 记
   **未校验**（放行 + 点名，且明说「它等价于这次没测」）。理由：失败的形态是调度
   （`Test timed out` / `Failed to start forks worker`），**没有任何一条断言报错** ——
   那既不是「通过」的证据，也不是「失败」的证据。等待那一层降级成**纯优化**
   （让机器喘口气、提高第二遍出可信读数的概率），预算收成**整次提交一份**。

   ⚠️ 这一档**不是放行**：真断言红一次都不复跑、照旧阻断；第二遍指纹消失（真断言 /
   真挂死）也照旧阻断。只有「隔离复跑之后仍然拿不到可信读数」才放行，且必须点名。

   ⚠️ **Windows 上 `os.loadavg()` 恒为 `[0,0,0]`**（Node 的既定行为）：等待那一层
   退化成「不等」，而判据本身与 `loadavg` **已经无关**，所以两平台同结论。这条同时
   给出了一个读日志的判据：生产代码里读 `os.loadavg()` 的**只有**
   `affected-launch-load-retry.mjs` 的 `waitForLoadToSettle` 那一层（只决定「等不等」，
   不参与任何一档判决），所以在 Windows 节点的日志里出现非零的「每核负载 X」只可能
   来自用例夹具或非 Windows 宿主，不是这一格的实时读数（ISSUE #2074 的疑点按此归位）。

**这条纪律与「顺手修别线一行」的边界**（原节结论不变）：`load-flake` **不适用**
§13.6.2 那条「就地修别线的红」的豁免 —— 它没有文件可修，修它等于改机器。也**不许**
把它登记成 `KNOWN_FAILED_FILES`。自动化只是把「重测」这件事做了，**归属判定与登记口径
一个字没变**。

**有界的是等待，不是测量**（钩子重构 3），两件各自落到位：

1. **等待有界**：预算**整次提交一份**（不是每块一份）—— 逐块计时块一多就是 5 分钟 × N
   （实测 8 块 ≈31 分钟，ISSUE #1747 的现场），这一格早已收成共享 `deadline`。
2. **可问责**：以前 `waitForLoadToSettle` 一直在算 `waitedMs`，**却从没打印过**；
   收尾也只有「哪几份没被校验」那一格。于是「这次总共等了多久、放行的是第几遍测出来的、
   放行时是绿还是未校验」三问只能靠翻散落行猜 —— 而这三问正是「负载假红」与「真回归」
   在人嘴里的分界。现在每块起第 2 遍前先把**等了多久**说出口（一点没等时明说
   「第二遍与第一遍几乎是同一条件，它只能证伪『真断言红』，不能证明负载已散」），
   收尾再打一份 `rerunReport` 的账，且**两条路径都打** —— 真红那次提前 `return` 也要有账，
   因为被拦下的人最需要问的就是这三问（同 §13.5.8.2 那条「真红时恰恰更该看到这个数」）。
3. **复跑面 = 第 1 遍里失败的那几份，不是整块**（ISSUE #2022 的账）：一版实现把
   `...chunk` 原样再串行跑一遍，于是**一份**带超时指纹的文件会拖着整块（实测 90~115 份）
   全部重跑 —— 一次改了 `.cnb.yml` 的提交因此组 C **1411s / 全钩子 1412s**（账本里那次的
   A/B/D 分别是 11.7s / 109.0s / 125.1s，也就是说整条钩子的时长几乎全是这一格）。
   现在复跑名单取自本档自己写下的 junit 读数（`scripts/affected-tests/affected-launch-retry-scope.mjs`，
   与话术层 `affected-launch-rerun-report.mjs` 同一刀拆法 —— 机制层塞第五件事就会长到读不动，
   而读不动的那一层失效形态是「判据恒绿」；形状知识仍只在 `precommit-timing.mjs` 一处：
   「谁失败」与「谁多久」读同一个内层 `<testsuite>` 标签，各写一遍正则就会有一半漂移），
   并与本次清单**取交集**、按**清单顺序**排（并行时 suite 的先后是完成次序，拿它当顺序会让
   同一份输入产出两条不同的命令行，而命令行长度与「不丢不重」都有判据在数）。
   **三条读不出来的形态一律退回整块**（没有账本目录 / 文件取不到 / 读数里一份失败都没有），
   方向是单边化的：宁可多跑，也绝不漏跑一份真失败的文件。第一格「没有账本目录」在平台侧
   不该再是常态：`scripts/ci/ci-affected-tests.mjs` 自己造账本（见 §13.5.8.3 第九笔账，
   ISSUE #2074），真造不出来时收尾复述会念「没有落点」—— 那是可读的代价，不是默认形态。
   而「未校验」那份点名也跟着收窄 ——
   第一遍已经绿过的文件不能被写成「这次没测」。
4. ⚠️ **复跑的次数不许设上限**，这是刻意与「有界」相对的一格：第 2 遍是**唯一**能把
   「真断言红藏在超时指纹后面」捞出来的一遍。若为了封顶而在「前一块的第二遍仍是超时形态」
   时跳过后面的复跑，就等于把那些块**默认成负载假红**放行 —— 那正是这一档最该守住的方向
   （§13.6.4 第一条）。能封的只有等待，不能封测量。
5. **界也可以划在「还开不开下一遍」，只要划下去说的是「没测」**（ISSUE #2364）：
   上面第 1 条封了等待，可**跑**一直没有上界，于是负载膨胀时重试本身就成了消耗。实测
   build `cnb-q1c-1k5ora37n` 的 `受影响用例`：首遍 9.2 分钟（6 条 `Test timed out in 30000ms`）、
   串行复跑 13.6 分钟、第三遍 31.1 分钟没跑完，最后平台在 3240105ms 那一刀掐掉 ——
   那一格正文只剩「命令行 + `Finished, code: ECONNABORTED`」两行，**连一句结论都没留下**，
   而「把『这次没测』说出来并逐份点名」正是这一节花最大力气建起来的东西。
   现在界划在**开下一遍之前**（`scripts/affected-tests/affected-launch-wallclock.mjs`，三个数都进
   `scripts/gates/.gate-thresholds.json` 按 `report` 入账）：成本估计 = 首遍的**真实墙钟** ×
   `SERIAL_RERUN_FACTOR`，**不按失败份数的比例算** —— 串行那一遍只跑 2/98 份却比首遍
   **更慢**（1.48 倍，因为串行去掉了并发优势），按比例会把界划在错的一侧；买不起就
   **不开**，按**未判定**退 `2` 并点名，**不是**未校验那个退 0 的「已确认每份都只是超时」。
   逐文件补跑那一轮同一条界，单价取「上一份实测花了多久」（常数界在机器空时过严、
   机器满时过松），买不起下一份就停在半路，剩下那些照样是「没测」。
   与第 4 条的分别是**退码**那一格：第 4 条禁的是「跳过 ⇒ 冒充成负载假红放行（退 0）」，
   而这里跳过时说的是「没测，退 2」—— 封住的仍然是消耗，不是结论的形状。
   ⚠️ 界必须低于平台那一刀的**实测**落点（`PLATFORM_STAGE_KILL_MS`）并由用例钉住这条关系：
   `.cnb.yml` 那一格声明的 `timeout: 45m` **没有承重**（同一跑实测掐在 54.0 分钟），
   所以界不从声明推 —— 「配置看着在、实际不执行」是 §11.23 那一族的另一型。
   这一条**不动任何预算档**：`testTimeout` / `hookTimeout` / `maxWorkers` 一个字没改
   （上面「不要把预算再抬一档」那句照样成立）。
   界本身可以按现场调 —— `COMFY_AFFECTED_WALL_CLOCK_MS`，与 `COMFY_PRECOMMIT_MAX_WORKERS`
   同一条口径：**只调资源、不碰任何判据**；非法值落默认并说出口，不退成 0（0 会让界在
   第一次判决前就用完，那一档看起来像「这次机器很慢」，实际是配置写错了）。
   这个口子还兼一个用处：**取证**。没有它，「界落下并说出未判定」只能靠注入假时钟的用例
   证明，生产入口自己永远拿不到那次读数。现场（可丢弃 worktree，把 vitest 入口换成一份
   「打印超时指纹后 exit 1」的桩）：`COMFY_AFFECTED_WALL_CLOCK_MS=1` ⇒ 日志出现
   「⚠ 这一格的墙钟预算用完了 ⇒ 第 2 遍不开」、收尾那份账多一行
   「第 2 遍因预算不够**根本没开** 1 块」、子进程原值退出码 `2` 由 `ci-affected-tests.mjs`
   复述转出。

6. **指纹的取值面 = 失败段**，不是整块输出（ISSUE #2601，2026-10-28 的读数订正）：
   上面的判决链一直写着「红里**带**超时指纹 ⇒ 隔离复跑」，而那一句的取值面此前是
   `isTimeoutShaped(整块输出)` —— 整块里住着**全部用例的全部输出**，包括按设计流出来的
   超时文本。现场（build `cnb-u2e-1k619gnro`，PR #2598）：一份失败文件的 3 条用例是
   `Test timed out in 30000ms`，于是整块被读成「超时形态」⇒ 进隔离复跑那一支；复跑买不起
   墙钟（见第 5 条）⇒ 整块按「未判定」退 2。而那三份文件的结论**第一遍就已经写在那儿了**
   —— 不是红、不是没测到，是「把一次现成的读数丢了」，还额外赔掉了后面 20 多格的 `skipped`。
   现在指纹只读 `failureSectionOf(输出)`：从 `------- Failed Tests N -------` 那一行的
   **行首**起、到末尾。三条边界都是有意的：

   - 失败段**带**指纹 ⇒ 照旧隔离复跑（负载归因那一支一个字没改）；
   - 失败段**不带**、而整块里恰好有别人的超时文本 ⇒ 走**真红**那一支（`return 非零`）。
     这是**更严**的一侧：超时文本是别人的，不许拿它替这一次的红签字；
   - 认不出失败段（vitest 换了排版的极端形态）⇒ **退回整块**那份原行为。宁可多复跑一次，
     也不许因为解析不到而把一次真的超时读成真断言红。

   「未校验」那一档的判定一个字没变：一份带超时的文件被**单跑**时，它的超时明细照样落在
   失败段里，所以第二遍仍读得出超时形态（`tests/hook-affected-launch.test.ts` 逐条钉住）。
   而装载失败那一档（`isLaunchFailureShaped`）继续读**整块** —— `AggregateError` 恰出现在
   失败明细**之前**那一段装载噪声里，收窄成失败段等于把那一档整条关掉。

7. **买不起整块时先量一份，不是直接说「没测」**（ISSUE #2601，同上那一跑的另一半）：
   第 5 条的界估的是「**整块**在串行条件下重测」（首遍 ×2），而实际要跑的往往只是失败的
   那几份 —— 两者差一个量级。同一跑读数：首遍 16.1 分钟 ⇒ 整块估 32.4 分钟，剩余 8.8 分钟
   ⇒ 旧判点直接「第 2 遍不开」；而**同机隔离跑那一份失败文件只需要 0.4 秒**。
   所以 `budgetAllows()` 现在两句都算，**任一成立**就开：整块预算够（`via: "block"`），
   或逐文件补跑的单价够（`via: "probe"`，单价未知时只放**一份**过去 —— 它跑出来的耗时
   就是后面那些的单价）。这一格**不新增结论档、不碰任何预算档、不判哪一份红**：
   它改的只是「界落下之后是一句话都没有，还是先去量一份」。
   两档剩余量刻意分开：剩余 **≤ 0** ⇒ 一份都不开（那一刻开的任何一份都是在赌，与
   `affordablePerFileCount` 那一档同口径）；剩余 **> 0 但买不起整块** ⇒ 先量一份。
   买不起那一份时，`wallClockSkipReport()` 会先明说「连逐文件补跑也买不起」再点名。
   而「量哪一份」也不是随手切名单：`budgetAllows` 只答**几份**，切谁由
   `probeFiles()` 按**已经拿到手的读数**挑 —— junit 失败文本里**不带**超时指纹的排最前
   （那份的红坐实就是 `hard-fail`，是这一格唯一能多知道一件的方向），带指纹与查不到
   自己的排后面（后一档仍留在候选里：不在候选就等于把它从逐文件补跑里弄丢了），
   同档内保持清单顺序（并行时 suite 的先后是完成次序，拿它当顺序会让同一份输入产出
   两条命令行）。此前那一句是 `scope.files.slice(0, probeCount)`，挑的是清单排头 ——
   把唯一一次测量落在几份**必然超时**的文件上，量出来的读数信息量为零。

**⚠️ 指纹不是结论**：命中只说明「值得再验一次」。真回归也可能恰好卡在超时上 ——
所以 `load-flake` **不许**当作放行依据，放行的判据是隔离复跑的结论：

1. **隔离复跑**：`pnpm exec vitest run --no-file-parallelism <那份文件>`（单个脚本类判据
   直接 `node scripts/<那条>.cjs` 再跑一次就够）；
2. **仍红、指纹已消失**（真断言 / 真挂死）⇒ 按真回归处置 —— 这时它是 `yours` 或
   `baseline-red`，重跑一次 `base-check` 即可复算（负载没了，两侧的差异就露出来了）；
3. **绿** ⇒ 就是负载假红：**为它降负载或直接放过**，并在提交说明里点名
   「这次是负载假红」（写清是哪条、隔离跑多快 —— 下一个人才知道他看到的红是不是同一种）；
4. **仍红、指纹仍在** ⇒ **未校验**（钩子那一档的行为，见上）：这一遍给不出可信读数，
   既不能说它过、也不能说它错。**不许**把它读成 `baseline-red` 登记、**不许**写进提交
   说明充当「已通过」—— 它的正确读数是「这次没测」，下一动作是等机器空下来自己复验。

**不许做的事（这一节的主要敌人）**：**不要把预算再抬一档**。看到
`Test timed out in 30000ms` 就把 `testTimeout` 改成 60s，是把「真挂死」的检出时间
一起放大，而且下一次没人知道这个数是怎么来的（§11.13 那句「看到 60s 都超时不要改成
120s」是同一件事）。

**临时放宽只有一个合法形状**（ISSUE #2959，业主口径「先临时改长、避免负载红」）：
`COMFY_TEST_TIMEOUT_SCALE` 乘数（§11.13 那一格），缺省 `1` = 与今天逐字等价，
**只能放宽判据那一层**（`testTimeout` / `hookTimeout`）。这条边界有两条读数撑着：

- `.cnb.yml` 的 stage 预算（`每日单元测试` 45m；`受影响用例` / `固定结构用例` 两格
  2026-11-02 随 ISSUE #3052 撤出 PR 档前也是 45m）**不是**测试超时，它是「卡死多久有人
  知道」的护栏 —— `受影响用例` 那格当年声明 `45m`、实测掐在 54.0 分钟
  （`PLATFORM_STAGE_KILL_MS`），也就是说它**声明了但不承重**；
  改长它一处好处都买不到，只是把唯一的早期信号拆掉。
- Playwright 的 `timeout: 60_000` 由 `tests/e2e-runtime-budget.test.ts` 钉成红线
  （「降的是负载，不是预算」），且 E2E 里那条剩下的红是 perf 预算、单跑也红 —— 抬它治不了。

⇒ 所以「把 CI 里测试超时都改长」这句话，落地是**一处乘数 + 一行读数 + 删掉即恢复**，
不是六处数字一起改。**降负载的杠杆是并发，不是预算**：跑之前把 dev server / ComfyUI /
出图让开，或按 §13.5.8 核对 `--maxWorkers`（钩子 C 组是 4、全量是 8）。

**这条纪律与「顺手修别线一行」的边界**：`load-flake` **不适用** §13.6.2 那条「就地修
别线的红」的豁免 —— 它没有文件可修，修它等于改机器。也**不许**把它登记成
`KNOWN_FAILED_FILES`：那张表的每一条都要有「别处更强的执行者」，而负载假红没有归属，
登记进去只会让那张表多一条永远解释不清的账。

**同类的前例（同一族结论，处置各自不同）**：

- §11.13「并行变红不等于回归」—— 测试层的第一版口径（串行绿才是假红）；
- §11.19.1 档 E —— `check-a11y-rules` 的 10/10 超时：修法是**降成本**（共进程 + 一次性
  真加载），不是抬预算；
- §11.13 那条「量具在满载下不再发生竞态」的第三类红 —— 它报的是 `AssertionError`
  而不是 `timed out`，**别把「串行绿 = 预算」套上去**（失效的是前提不是预算）。

**这一套现在也覆盖 D 组那一格「子进程时间预算型判据」**（审查台账 R11-01 的第二刀）：
`scripts/gates/check-app-port-vectors.cjs` 取 Python 侧的回答时带 `PY_TIMEOUT_MS` 预算，
`python3 --version` 探测带 `PROBE_TIMEOUT_MS`。它的两遍形态与 C 组同构，差别只在
复跑的是**同一趟取证**而不是同一份用例清单：

| 情形                                                       | 动作                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 第一遍给出回答                                             | 按那一遍判（绿或真不一致照旧），**不复跑**                                                                                                                                                                                                               |
| 第一遍只是超时形态                                         | 打一行日志，**当场**再取证一次（不等 `loadavg`，理由见上面那一段）                                                                                                                                                                                       |
| 第二遍给出回答                                             | 按第二遍判：绿就是绿，不一致就是不一致（**不许**洗成「未校验」）                                                                                                                                                                                         |
| 两遍都只是超时形态                                         | **未校验**：放行 + 点名「这一侧这次没参与比对」                                                                                                                                                                                                          |
| 探测不到解释器（`ENOENT` / `EACCES`，不是超时）            | **未校验**：同样点名 —— 这一格以前是**静默跳过**，四侧实际只答了三侧却一个字不说                                                                                                                                                                         |
| 探测到命令但 `--version` 非零退出（`present-but-nonzero`） | **未校验**：单独一档、单独一句 —— 命令**在**，只是这条探针不承认它的形态（Windows 的 Microsoft Store 占位别名、`py` 启动器不带 `-3` 都落这里）。它与上一行的下一动作不同（换探测方式 vs 去装 Python），糊成一档就是把已经装了 Python 的机器指去装 Python |

两个方向都不许松：**真不一致一次都不复跑、照旧阻断**；而「没拿到测量」也不再冒充结论 ——
它此前被报成「四语言端口推导一致性失败」，把一笔纯文档提交拦在 A/B/C 三组（约 4 分钟）之后。
放行不等于绿：标题是「通过，但**未完全取证**」，逐条列出哪一侧没答，并说明 Node 侧真跑与
Rust / PowerShell 侧的锁引用仍在同一趟里判。判决本身是纯函数 `decidePythonVerdict`，
逐格钉在 `tests/app-port-vectors-timeout-classification.test.ts`（含「missing 不许静默」
与「第二遍答上了就不许留未校验」两格反向锚点）。

##### 13.6.4.2 「未判定：墙钟掐断」的第一嫌疑永远是**用例往 stdout 说话**（2026-11-01）

**现场**：PR #2982（一次纯 oxlint 的块体改造，46 份 / 132 处，断言一条没动）的
`受影响用例` 那格跑了 **24m54s**、281 份用例**一份结论都没给出**：

```
[affected-launch] 第 1 遍**没跑完**：墙钟预算用尽，本块 281 个用例被中途掐断（剩余预算 25 分钟）
  ⇒ 按**未判定**收（退 2）：这不是红，也不是绿 —— 这一遍没有任何一条断言给出结论。
```

`dot` reporter 那一屏是**连续的点**，而预算判点落在**第一遍之前**（§13.6.4 第 5 条：
「份数判点第一块起、单价第二块起才说话」）—— 于是这次读数是「第一遍自己跑不完」，
不是「判断链算错了」。掐断之前那 25 分钟里，真正吃掉时间的是**一条测试文件往真 stdout
写了几十行**：

- `src/lib/log/capture-streams.server.test.ts` 往真的 `process.stdout` / `stderr` 写
  `首屏编译错误：Module not found` / `FATAL: An unexpected Turbopack error occurred` /
  一段 `AggregateError`（它就是**转录**模块的契约测试，写流是被测行为）；
- 空库那一组 `ensureSchemaCurrent` 用例让 `forward` 的缺省实现（`process.stdout.write`）
  打十几句「数据库里还没有表，正在按 schema 建表…」/「这批变更不涉及丢数据，自动应用…」。

而 `COMFY_AFFECTED_NOISE_FILTER` 的屏蔽是**按行**的：它滤掉行、滤不掉 vitest 给每一行加的
`stderr | <用例名>` 抬头，滤不掉 `----- 应用服务输出（本次运行）-----` 那条横幅，也不管
**写到真流本身**的墙钟代价（一个被管道接走的流，每次 write 都是一次系统调用 + 消费者线程）。

**判据**（写测试时按这条自查，别等 CI 掐断再说）：

1. **被测行为是「往外说话」时，把两条流在 `beforeEach` 里换成只记录、不外发的桩**，
   断言读那份记录（`src/lib/log/capture-streams.server.test.ts` 的 `muteStreams` /
   `writtenText` 就是这一形：桩先记录、再 `original.call(...)`，于是「转录是额外落一份、
   不接管」那条判据一个字没少）。**样本里的假故障文本尤其要这么办** —— 否则平台日志里
   留下的是一个没有异常的烂尾栈，读的人会去找一个根本不存在的 bug。
2. **注入式接口有缺省实现时，用例传自己的收集器**：`ensureSchemaCurrent(root, { forward })`
   的 `forward` 缺省就是 `process.stdout.write`，不传 = 让用例往屏幕上打进度话术
   （`tests/db-schema-current.test.ts` 的 `collectForward`）。
3. **这不是「调 budget」**：`testTimeout` / `wallclock` / `maxWorkers` 一个都不该动
   （§13.6.4 那两句照样成立）。降的是**噪音成本**，不是判据。

⚠️ 这条的收益是**两件**：掐断的那一跑本来就白付了 25 分钟；就算它跑完，那些行也该被挡在
跑批日志之外（平台对超长日志只保留尾部，被挤掉的正是「哪条红、红在哪一行」）。

#### 13.6.5 「这条分支落地了没有」只认 PR 的 `is_merged` —— 三点 diff 与 `branch -d` 都不是判据（ISSUE #2427）

**为什么要单独一节**：删分支是这条线上唯一「删下去没有护栏」的动作 —— squash 拓扑下
`git branch -d` 的**祖先**判据恒假（§13.6 那一族与 `ship` Skill 第 6 条都已记过），
所以真要用只能 `-D`，而 `-D` 不看任何事实。于是「先判断它合了没」这一步
**没有入口**的话，每个人会自己挑一个命令当判据 —— 实测挑错的代价不对称：
挑严了是「谁都不能删」（不清理，无害），挑松了是「谁都可以删」（丢工作）。

**唯一的依据**：PR 记录上的 `is_merged === true`，取自 `cnb pulls … -v` 的 `data.*`
（硬规则 28②：终态只认原值）。与 §13.10 那格「已随 PR #N 落地」的反查同一条取法：
`list-pulls` 的 `--state` **没有 `merged` 这一档**（实测只有 `open|closed|all`），
而 `closed` 里混着「合了」与「关了没合」—— 所以**只认逐条 `is_merged`，不认状态词**。

**三个看着像判据、其实不是的东西**：

| 那个命令                                         | 它实际答的是什么                              | 为什么在 squash 拓扑下恒偏                                                                                                            |
| ------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `git diff --stat origin/master...<分支>`（三点） | 「这条分支自己改了什么」（起点是 merge-base） | 主干那笔是把整条分支压成的**新提交**，父提交不是分支头 ⇒ 三点 diff **永远非空**。实测九条**全部已合并**的分支逐条都显示「有独有差异」 |
| `git branch -d <分支>` 能不能删                  | 「分支头是不是主干的祖先」                    | 同一原因 ⇒ 恒假；它红不代表「没合并」                                                                                                 |
| 提交信息里的 `(#N)`                              | 人写的字                                      | 不是平台终态，也不核                                                                                                                  |

**入口**：`pnpm ship --branches`（`scripts/ship/ship-branches.mjs`，规范上属于 `ship` 那一条链，
所以用法只写在 `scripts/ship/ship.mjs` 文件头与 Skill 那份表里，本节不抄旗标）。它是**只读**的：

- 逐条本地分支给 `PR 号 / is_merged / merged_by / 远端引用在不在 / tip sha` 五件原值；
- 结论只有三种：`landed`（已落地可删）/ `not-merged`（**别删**）/ `no-pull-in-window`
  （**没取到** —— 与「没合并」必须长得不一样，见 §13.6.4「拿不到测量 ≠ 测量结果是红的」）；
- 末尾自证取数覆盖面：翻了几页 / 多少条 / 最老到第几号 / **窗口取没取满**
  （`list-pulls` 不能按 head 分支过滤，只能翻页 —— 只取一页就去判 = 拿「我没取到」冒充「它不存在」）。
  翻页**终止只看平台形状**（ISSUE #3058）：有 `has_more` / `next` 键听键，缺键回落「不足页」，
  **空页必停**（平台喊「还有」却给空页 = 取不满，不无限翻），64 页是防失控上限而不是窗口
  （前身 8 页硬顶 = 800 条，PR 总量过 800 后窗口恒取不满、覆盖面只剩约三成）；
- 与任何显式动作（`--merge` / `--clean-branch` / `--add` / `--claim` …）同行 ⇒ 退 `2` 且一次平台请求都不发 ——
  红线 ①「显式动作不许被推断」的反面同样成立：**读数也不许被读成动作**。
  真删仍是人逐条点名，或 `--clean-branch` 只跟在验真的合并之后。

**形状坑（都进用例钉住了）**：`head.ref` 是 **`refs/heads/<分支名>`** —— 按裸名匹配会全条落空，
而那份空读数与「这些分支没提过 PR」逐字同形；`resolveTrunk()` 给的基线是
**带远端前缀**的 `origin/master`，与 `for-each-ref` 的裸分支名不同形，
排除主干时要先剥前缀（这一格是拿这条读数**自己跑一遍**才抓到的，见 §12.20 那条「新驱动器要拿它自己跑一遍」）。

**判据**：`tests/ship-branches.test.ts` —— 三种结论各一、裸名不匹配、窗口截断只影响取不到的那些、
`--branches --merge` 同行不退到主流程，并反向钉住「一次也不写 ref」（`branch -D` / `git push` /
`merge-pull` 一条都不许出现在调用清单里）。

**落地的反面：PR 已关闭、没合并**（ISSUE #5458）。`is_merged=false` 这一格过去把两种状态压成
同一个读数 —— 「还开着、在等 CI」与「已经关掉、不再有下一跑」。两者的下一动作**相反**：
前者等绿了合并，后者别再当工作。折法只有一份实现（`scripts/ship/ship-pull-lifecycle.mjs`
的 `pullLifecycleOf`，`--status` / `--branches` / `ship:branch-clean` 三处都 import 它）：
`is_merged === true` ⇒ `merged`；`state === "closed"` 且没合 ⇒ `closed-unmerged`；其余 ⇒ `open`
（`is_merged` 缺键 ⇒ `unknown`，按 #3059 不猜）。**这不是第二条落地判据**：`landed` 仍只由
`is_merged === true` 给出，本条只回答「这条 PR 还在不在工作」。

`closed-unmerged` 的现场（#5451 的 `pr-5451`）：平台删分支那道钩子对**有 PR 记录**的分支一律拒，
吐回的是 `Not allow delete branch … cause it has active pull request.` / 「存在打开的 Pull Request」——
与 `state=closed` 直接矛盾。这条报错在平台侧，改不了；本仓能做的是**不再把这样一条读成交付**：
`--status` 对它不读 CI、不念绿（退 `2` 而不是 `0`，历史 build 的 `success` 是参考读数，
不是「这一条要合」的证据），并当场念出真实出口。**「关掉一张误建的 PR 再清分支」这条路走不通**，
要真收掉那条 ref，得先重开这张 PR 再合并，或在平台上以合并以外的方式收掉它的记录 ——
这一点写在这里，是因为下一个人一定会再撞一次。

**已落地分支的重跑守卫在阶段 0 生效**：`ship` 在 commit / push 之前先按
`findLandedPull` 查一次平台（sha 命中和同名分支命中都算已落地）。命中即退 `6`，不给已清理的
远端分支重新推一条孤儿 ref；守卫判据与建 PR 那一格共用 `landedBranchGuard`，不另立第二套口径。

**删的执行面**（ISSUE #5166）：`pnpm ship:branch-clean <分支名> [--yes]` 把上面这条读数接上删除 ——
落地判据仍是 `branchLandingRows` 的 PR `is_merged`（窗口没取到退 2、未合并退 1），
删与两边回读直接复用 `ship-platform.mjs` 的 `cleanBranch`，当前检出占着分支时删前
`checkout --detach <sha>` 并打出恢复线；不带 `--yes` 只念判定，一次不删，显式拒绝批量。
判据在 `tests/branch-clean.test.ts`。

#### 13.6.5.1 「这枚 PR 还有没有内容」判的是平台算出来的差异，不是三点 diff、也不是单号（ISSUE #5475）

**立案现场**：同一张诉求被两条分支各做一遍（#5433 / #5437 的「品牌浅底用法」登记同时落在
`pr-5451` 与 `#5447` 两条线上），其中一边先合之后，另一边退化成**零内容的 PR** —— 平台上
`state=open`、`mergeable_state=conflict`、`处理人:` 标签还挂着，与「真在等人合并」的那一类
**逐字相同**。上一个人靠手敲 `git diff base...head` 再逐文件对照才看出「解完等于没解」。

**判据换成什么**：`pulls list-pull-files` 的 `data[].patch` —— 那是**平台自己算出来**的、这枚 PR
相对 base 的逐处增删行。把每一处增 / 删行拿去 base 的**当前内容**里逐行找，全部找得到 ⇒
合进去不会改变任何文件。这个观测对象与分支拓扑无关、与提交信息无关、与 squash 与否无关。

**三个看着像判据、其实不是的**：

| 那个判据                                       | 它实际答的是什么         | 为什么不能用                                                                                |
| ---------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------- |
| `git diff base...head` 归零                    | 「这条分支自己改了什么」 | squash 拓扑下**永远非空**（同 §13.6.5 那张表）；拿它当证据会得**相反**的结论                |
| 提交信息里的 `(#N)` 已被 master 的其它提交处置 | 人对单子的阅读           | 机器判不出来；且在同一号被两条线各做一半时**恰好错**（#5475 现场就是这个形状）              |
| `mergeable_state=conflict`                     | 「两边都改了同一处」     | 零内容 PR 的冲突面**正是**「两边都做了」—— 它读起来像「工作还在路上」，实际是「已经没活了」 |

**三态（缺一不可）**：`diffless`（每一处改动 base 上都有）/ `has-content`（至少一处没有，**正面事实**）/
`unknown`（没拿到清单 / 平台没给 patch 的二进制与超大 diff / base 侧读不到那个文件 —— **不是结论**）。
压栈口径同 §13.6.4：`unknown` 压过 `has-content`、`has-content` 压过 `diffless`。

**形状坑（实测，都进用例钉住了）**：`filename` 是**去掉目录的裸文件名**
（`pre-commit` 而不是 `.githooks/pre-commit`），仓库内路径只出现在 `blob_url` 的
`/-/blob/<sha>/<path>` 段里 —— 拿裸名去 `git show` 每次都 `path does not exist`，
于是每一枚 PR 都落 `unknown`，而那条读数与「没有结论」长得一模一样
（这正是 §12.20 那条「新驱动器要拿它自己跑一遍」的又一次现场）。

**入口与边界**：`pnpm ship --status` 那一屏（`scripts/ship/ship-diffless.mjs`）。
它**一次也不关单** —— 关闭是取舍动作（硬规则 28 红线 ①），这一格只把结论与出口印出来。

**判据**：`tests/ship-diffless.test.ts`（三态各一、文件头两行不算改动、base 读不到不许回空数组、
一次写动作都不发）。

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

`CHANGELOG.md`（仓库根目录）记录**两次发布之间用户可感知的差异**。它与注释、commit message
构成三层分工，**三者不要互相抄**：

| 层             | 记录什么                                                 | 读者               | 载体                                                                     |
| -------------- | -------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------ |
| 代码注释       | **当前代码为什么是这样**（决策、被否决的方案、隐式契约） | 改这行代码的维护者 | 注释，见 [12.4](12-代码组织与文件结构.md#124-注释规范只写当前代码的-why) |
| Commit message | **这一次改了什么、为什么改**（含评审背景与取舍过程）     | Reviewer / 排障者  | `git log`，见 [13.2](#132-commit-message-规范)                           |
| CHANGELOG      | **两次发布之间用户能感知到的差异**                       | 使用者 / 升级方    | `CHANGELOG.md`                                                           |

#### 13.10.1 该记

- **破坏性变更**（数据结构 / API / 配置 / 依赖升级）——必须附迁移方式
- 新增用户可见功能
- **行为变更**：即使不是缺陷修复（默认值、UI 形态、交互路径变化）
- 影响升级或数据迁移的修复

#### 13.10.2 不该记

- 纯内部重构（不改变外部行为）
- 类型收紧 / lint 清理 / 失效 `eslint-disable` 回收
- 注释与文档修订（例外：规范变更直接影响开发流程时记入 `Changed`）
- 测试补充
- 单个内部函数 / 私有模块的改动

> **判据**：「升级方需要为这条改动做任何事，或会看到任何不同吗？」——都不会，就不进 CHANGELOG。

#### 13.10.3 与 commit type 的对应

| type                                | 是否进 CHANGELOG                                        |
| ----------------------------------- | ------------------------------------------------------- |
| `feat`                              | 通常进 `Added`                                          |
| `fix`                               | 通常进 `Fixed`                                          |
| `perf`                              | 进 `Changed`，**仅当**带来用户可感知的体感差异          |
| `refactor`                          | **不进**（定义即不改变外部行为）                        |
| `docs` / `chore` / `test` / `style` | **不进**（例外同上：影响开发者流程时在 `Changed` 注明） |

#### 13.10.4 格式与时机

- 格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，段落固定为
  `Added` / `Changed` / `Deprecated` / `Removed` / `Fixed` / `Security`；
  版本号遵循 [SemVer](https://semver.org/lang/zh-CN/)。
- 未发布条目放 `## [Unreleased]`；发版时改为版本号 + 日期（`## [0.2.0] - 2026-09-15`）。
- **维护时机**：PR 合入前随代码一起改（对齐 [13.9](#139-优化点归档强制) 的同提交原则）。
  **禁止发版前集中补写**——集中补写必然漏项且失真。

#### 13.10.5 碎片化落地：改 `changelog.d/`，不改 `CHANGELOG.md`

`CHANGELOG.md` 的 `[Unreleased]` 是**全仓库唯一「人人都改、且都改同一个地方」的文件**：
两条并行分支（或两个 agent 同时开工）往里追加条目时，必然落在同一行区间 ——
无论谁先合，另一方都要手工解一次冲突。这段冲突没有任何信息量：两边的条目都
该保留，没有真正的取舍，纯粹是把同一份文本排两遍（ISSUE #408）。

因此条目**先进碎片目录，由脚本并入**：

| 环节        | 载体                                                                          | 谁写                                              |
| ----------- | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| 开发中      | `changelog.d/<日期>-<slug>.md`（如 `2026-12-14-<slug>.md`），一件变更一个文件 | 改代码的人（随 PR 提交）                          |
| 发版 / 整理 | `CHANGELOG.md` 的待发段落（`[Unreleased]`）                                   | `node scripts/docs/merge-changelog-fragments.mjs` |

**并入哪一段由「来源锚」决定**（见 [13.10.6](#13106-段落锚待发段落标来源并入时对账)）：
脚本挑**锚最早**的那个待发段落，并顺手把锚刷新成「本轮条目里最早的那个提交」
（`--anchor <commit>` 可显式覆盖）。

**新碎片的文件名用日期前缀，不用 tracker 编号**（政策见 §13.13：仓库内容不留 tracker 引用）。
命名判据 `scripts/gates/check-changelog-fragments.cjs` 的 `FILE_RE` **同时收两种前缀**——
存量那两千多份号前缀碎片照旧通过（改它们等于伪造历史，不做），新增一律用日期：
`changelog.d/2026-12-14-<slug>.md`。理由不是美观：号前缀会**诱导作者在文件名里写 tracker 引用**，
而本仓 issue 与 PR 共用一条编号序列，那个号在文件面上根本说不清指哪一类。
下面那段示例保留的是旧形状（号前缀 + 正文写号），它是历史写法的样子，不是新碎片的模板。

**碎片写法**（与原先写在 `CHANGELOG.md` 里完全一致，只是搬了地方）：

```
changelog.d/408-changelog-conflict-free.md
────────────────────────────────────────────
## Changed

- **更新日志改成一件变更一个文件，并行开发不再撞车（ISSUE #408）**：……
```

- **文件名**：`<issue号>-<slug>.md`（`408-changelog-conflict-free.md`）；
  无 ISSUE 号用 `0-`；slug 用小写英文与 `-`。
- **首行**：段落标题（`## Added` / `## Changed` / `## Fixed` / …），它决定条目
  并入 `[Unreleased]` 的哪一节，**不能省**。
- **正文**：一条变更一行、以 `- ` 开头、写法同原 `CHANGELOG.md`。
- 一个 PR 里有多条**不同类型**的变更 → 建多个碎片文件（`Added` 一个、`Fixed` 一个），
  这本身就是「不同文件不冲突」的用法。

**门禁与工具**

```bash
node scripts/gates/check-changelog-fragments.cjs            # 校验碎片形态(pre-commit 自动跑)
node scripts/gates/check-changelog-versions.cjs             # 待发段落的来源锚 ⇄ 条目归属(pre-commit 自动跑)
node scripts/docs/merge-changelog-fragments.mjs            # 并入带锚的待发段落并删除碎片
node scripts/docs/merge-changelog-fragments.mjs --check    # 只预览,不落盘
node scripts/docs/merge-changelog-fragments.mjs --anchor 9321411   # 显式指定本轮最早的那个提交
node scripts/docs/merge-changelog-fragments.mjs --release 0.2.0    # 并入并把待发段落定版
```

**为什么不是「只在发版时统一写」**：那会退回「集中补写」，必然漏项失真
（[13.10.4](#13104-格式与时机) 已明令禁止）。碎片方案保住「随 PR 一起写」的时效性，
只把**文本冲突**改成**文件合并**。

> **与「一个提交只做一件事」的关系**：碎片文件使「同一 PR 内多人协作同一份
> 变更记录」成为 git 层面不可能冲突的操作，这是 [13.7](#137-换行符与提交噪声lf唯一出处)
> 「禁止无关全文件变更」在 changelog 上的自然延伸 —— 每次改动只碰属于它的那个文件。

#### 13.10.6 段落锚：待发段落标来源、并入时对账

`[Unreleased]` 的边界此前**只是一句话**（「发版时把它改成版本号」）：条目一路往尾部
追加，而**没有任何东西记得住这一段从哪儿开始**。实测的现场是两个毛病叠在一起 ——

- `[Unreleased]` 里躺着 9 月 12 日（`9321411`）到 9 月 25 日以后的条目，而
  `## [0.1.0]` 顶着 **8 月 31 日**的日期、正文只有一句「首个版本基线」：**两个状态
  没有共同的时间轴**，读的人回答不了「这一条到底进没进 `0.1.0`」；
- `[Unreleased]` 里**至今写着**一条已被推翻的旧条目（「对外参数在画布上是可连线的
  节点（ISSUE #355）」，该能力早已由 `changelog.d/0-editor-canvas-no-param-cards.md`
  推翻，那份碎片自己还专门写了「本条**取代** `[Unreleased]` 里那一节」）——
  它是**「并入没走完」的残迹**：`0-` 开头的碎片不需要 ISSUE 号，也没有任何东西
  提醒它「该并入了」（`merge-changelog-fragments.mjs` 只在人敲它的时候跑）。

**做法**：**待发段落**（`## [Unreleased]`，含仓库自己写过的 `## [未发布]`）带一行
**来源锚**，写「这一段里最早的条目是哪个提交带进来的」。

```
## [Unreleased]
<!-- since: 9321411 — 对外参数那一批的最早一条 -->
```

三条边界（都不许省）：

1. **锚不是每段的必修项，但「歪了」与「没写」必须分开处置**。新开的待发段落会在
   **第一次并入时**由 `merge-changelog-fragments.mjs` 顺手上锚（它手上正好有那个事实），
   在此之前它本来就没有来源可言。反过来，**写歪的锚比不写更贵** —— 它看上去像一条
   来源记录，读的人不会再去想「这里为什么没有锚」，而实际一个字段都核不了。
   实测过这一格：把提交换成日期之后，识别锚的那条严格正则回 `null`、整份判据**照样
   全绿**。所以判据另有一条宽松形状（任何 `<!-- since:`），命中宽松、不命中严格 ⇒ 当场红。
2. **锚必须能在本仓库历史里解析成提交**（`git cat-file -e <rev>^{commit}`）。写一个
   日期、写一个分支名、写一个不存在的短哈希，都等于**没有锚** —— 锚是给别人复算用的。
   写入侧（`merge-changelog-fragments.mjs`）在落盘**之前**就用同一条判据拦一次：
   并进去之后再发现，账上已经多了一条查不到出处的记录。
3. **只拿它与源码归属对账**：判据核的是「同一个 ISSUE 号有没有**跨锚分裂**」——
   既出现在待发段落里、又出现在它**之前**（文件里排在它下面）的已发布段落里。那是最贵的
   失效形态：一条变更的归属被切成两半，而**两端都没写错**（现场就是同一条变更的两种
   说法同时留在账上）。**刻意不判**「锚是不是真的等于那一段最早条目的提交」—— 条目文本
   与提交信息之间没有稳定映射（条目是人写的散文，一条提交可能改多条、也可能一条都不进
   CHANGELOG），拿启发式去对会在第一次「一条提交里混着多个 ISSUE」时误报一片，
   而误报的判据活不过一次评审（§11.18.4）。

> ⚠️ **「哪些段落算待发」这条口径本身也有一个静默失效面**（同批实测撞到的）：
> 把带日期的版本段落（`## [x.y.z] - <日期>`）也算成待发，第 3 条那句「锚**之前**的
> 已发布段落」就**永远是空集** —— 判据会一直绿，而它什么都没核。所以待发段落**只**
> 是 `[Unreleased]` / `[未发布]`：`--release` 定版那一刻，这一版的条目就归属了那个日期。

**写法侧**（`merge-changelog-fragments.mjs`）：并入的位置**由锚决定**，不由「谁排在
文件最上面」决定 —— 它把碎片的条目放进**锚最早**的那个待发段落，并顺手把锚刷成
「本轮新增条目里最早的那一个」（缺省 = 当前 HEAD，`--anchor <commit>` 显式覆盖）。
于是锚总是「这些条目里最早的那个提交」，而不是写这条的人当时的 HEAD。段落的标题
在 `--release <版本>` 之外**不动**：`[Unreleased]` 不会因为并一次就长出版本号。

**判据**：`scripts/gates/check-changelog-versions.cjs`（pre-commit 的 D 组「待发段落的来源
锚 ⇄ 条目归属」）三件事 —— 锚的形状（歪 ⇒ 红）、锚解析不解析得开、ISSUE 号有没有跨锚分裂；
外加「判据自己不许静默降级」（`CHANGELOG.md` 读不到 / 一个待发段落都解析不出 ⇒ 判失败，
不是「没有段落要查、于是放过」，§11.23.3 同款）。

**它刻意不做的事**：不判「该不该发版」（那是发布判断 —— 与 `check-app-version.cjs`
只判三处**逐字相等**、不判「该不该升」同款）、不建派生文件、不替谁决定条目属于哪个
版本（只保证「归属落下来之后**能被核验**」）。

#### 13.10.7 碎片是**中转站**，不是仓库 —— 并入这一步跳过的代价（ISSUE #1926）

碎片方案（[13.10.5](#13105-碎片化落地改-changelogd不改-changelogmd)）解决的是**文本冲突**，
但它换来了一个新的、真实的失效形态：**只写不并**。

2026-10 整理时实测的现场：`changelog.d/` 里躺着 **1292 份**碎片，最早的是几轮发布之前
写的 —— `merge-changelog-fragments.mjs` 从没跑过完整一轮（它只在**人敲它**的时候跑，
没有任何东西提醒该跑了）。代价是两条，都不是「多占了几百 K」：

- **没有任何一次阅读能回答「这批改动合起来是什么」**：答案被切成上千个文件，
  只能靠 `grep -r` 自己拼；
- **`ls changelog.d/` 无法回答「还剩哪些没并入」**：里面躺着的东西与「今天刚写的那一份」
  长得一模一样，于是「该并了」这个判断失去了全部依据。

**处置（本次落地）**：把此前累积的全部碎片**原文**收进仓库根的
`CHANGELOG-archive.md`（逐份收录、一字未改、带索引与段落列），`changelog.d/` 退回它
本来的语义 —— **只放尚未并入的条目**。

**为什么不把 1292 份全并进 `CHANGELOG.md`**：这些碎片里约九成是**治理类**条目
（门禁接线 / 规范修订 / 台账与基线治理 / 测试基建），按 [13.10.2](#13102-不该记) 的判据
它们**不该进**发布日志；而且实测全并进去会让 `CHANGELOG.md` 涨到 **2.7 MB / 23k 行**，
发布日志随之彻底不可读。归档**是分类，不是丢弃** —— 这一轮刻意**没有**替这 1292 份碎片
逐条判定「哪条用户可见」（那是主观的、不可核的），它们全部留在归档里。

**口径**（写进 `changelog.d/README.md`，与本节同源）：

1. 碎片随 PR 写（时效性，[13.10.4](#13104-格式与时机)），**并入后即删除**；
2. `changelog.d/` 里**每一份都应当能用 `git log` 对上一次「最近的改动」** ——
   `ls` 出来是一长串几轮发布之前的东西时，说明并入被跳过了很多轮；
3. 查历史变更，先搜 `CHANGELOG-archive.md`（逐份原文），再搜 `CHANGELOG.md`
   （已发布 / 待发的用户可见条目）。

> **本节刻意不新增判据**。「碎片攒了多久」是一个**时间**量（`git log` 能算，但要引入
> 一条「多久算久」的阈值），而任何阈值都会在「一次大整理之后」与「长期没人整理」两种
> 状态下给出同样的读数 —— 那是判据活不过一次评审的形状（§11.18.4）。这条约束落在
> **写入侧**：并入是改代码的人随 PR 做的一步，README 与本节是它的出口。

#### 13.10.8 ISSUE 号是「改动 ⇄ 诉求」之间的唯一接线：写错比不写更贵（ISSUE #1693）

碎片名里的那个号、commit message 末尾那个号、规范与脚本注释里的那个号，**是后来所有人
从「一张单」找到「一批改动」的唯一线索**。它一旦挂错，那张单的正文就再也接不上实现 ——
而**没有任何判据会红**（号本来就是个字符串，谁都能填）。

真实事故（ISSUE #1693 的由来）：一张**页头标题重复**的 UI 单，被挂上了「`[Unreleased]`
补来源锚」那一批改动的号 —— commit、碎片名、`.githooks/pre-commit`、三个脚本、规范
§13.10.6 里全是 `ISSUE #1693`。结果是两头都坏：

- 那张 UI 单的实现**一行没动**，看单的人以为「做完了」（PR 都合并了）；
- 那批 changelog 改动**反过来占了别人的号** —— 谁查 #1693 都只会读到一堆 changelog
  术语，原意被彻底盖掉。

**口径**：

1. **动手前先读那张单的正文**（标题够不够不看），确认诉求与要做的事是同一件；
2. **没有对应单，就走 `0-` 前缀**（`changelog.d/0-<slug>.md`，同目录里无号碎片一直
   是这个形态）—— 规范与 commit 说明里也**不写**任何号。**「不写」是可核的，
   「写错」不可核**；
   ⚠️ 这条出口管的是「这类变更本来没有诉求单」，**不覆盖「在修一个缺陷却没立案」**，
   那一段落形态见
   [13.10.9](#13109-改缺陷前先立案修问题的那张单是问题报告本体不是事后凑的编号issue-2127)；
3. 已经挂错了：改 commit 说明够不着的（已合并的历史）由**当次 PR** 把尚在仓库里的
   引用一并摘干净（碎片改名、脚本 / 钩子 / 规范 / 生成物同批），并在碎片里写一条
   `## Fixed` 说明这次摘了什么 —— 与 §13.5.5 的「生成物与源同批」同一条动作。
4. **引用与认领是两种形态，`ship` 只把后者当凭证**（ISSUE #2646）：提交信息**末尾的
   `(#issue)`** 是认领形态，正文里裸写的 `#730` 是人话引用（「这一格是 #730 那次的防线」）。
   两者喂给同一条正则的实测后果是 PR #2642 那一次：标题
   `test(gates): #730 那格改判 oxfmt 的忽略面 (#2603)` 让 `#730` **也被关掉** ——
   靠它早已 closed 才只是 no-op，换成一张在世的单就是静默没收别人的可见性
   （`update-issue` 多关一张不会报错，包装退出码照旧 0）。现在：

   | 通道                                                       | 现在只认                                                                                                                                    | 裸写的 `#730`                                                                              |
   | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
   | `--merge` 之后推定「本轮做完哪张单」（`decideCloseIssue`） | 括号包的 `#号`（全角 `（#N）` / 半角 `(#N)` 都认，#3337）；**同一括号内空格分隔的多个 `#号`**（`（#A #B）`）也算，逐张关、逐张回读（#3688） | **不关**，并念一行「标题引用了 #730，它不在认领形态里 ⇒ 没关；要关请 `--close-issue 730`」 |
   | 按已合并 PR 标题**反查落地证明**（`findMergedPullProofs`） | 括号包的 `#号`（全角 / 半角都认，#3337；多号形态同上，#3688）                                                                               | 不构成证明（「顺手修了它的邻居」是描述，不是「把它做完了」的声明）                         |
   | 人显式点名 `--close-issue N`                               | N 本身                                                                                                                                      | **照关** —— 收窄针对的是**推定**，不是显式动作（硬规则 28 第一条）                         |

   「念一行」不是装饰：静默不关与静默关掉，在读者那边是同一种「不知道处理过没有」，
   而那处引用本身有信息量（它告诉下一个人这两格同源），不该随着不关一起被丢掉。

   ⚠️ **上表那两条「从标题推定」的通道，自 §13.13 起对新提交不再触发**：政策要求仓库内容不留
   tracker 引用，而 squash 提交信息就是 PR 标题（`ship-platform.mjs` 的合并调用现在**原样**传标题，
   不再追加编号尾数）⇒ 新 PR 的标题里没有认领形态可推。**关单从此必须显式点名 `--close-issue N`**；
   没点名时 `ship` 念的是「这一格没有对象，要关请点名」，不是静默。
   推定通道与剥尾数的那两处判据**都保留**：主干上已有成千上万条带 `(#…)` 的旧提交，
   共用编号空间带来的误读风险对它们依然成立（读者拿到的是一条历史标题，不是一条新写的）。
   口径上的一句话是 **能被推定的认领，就不是显式认领** —— 所以这一刀只往「收窄推定」的方向削，
   不往「再加一层号码黑名单」的方向走（后者等于继续允许拿描述文本当凭证）。

#### 13.10.9 改缺陷前先立案：修问题的那张单是问题报告本体，不是事后凑的编号（ISSUE #2127）

§13.10.8 治的是**号挂错**，本节治的是**根本没有号**。两条必须挨着读，因为那条 `0-`
出口很容易被读宽成「修缺陷也可以不立案」——而它从来没有这个意思。

**判据落在段落上，不落在号上**：`changelog.d/` 里首行段落是 `## Fixed` 的那一份，说的就是
「这次在改一个缺陷」；而缺陷在被人写下来之前并不存在。所以那张单子应当在**动手之前**建立，
它的正文就是那份问题报告（症状 / 当场读数 / 根因），改动再挂在它上面。`## Added` /
`## Changed` / `## Deprecated` 这类本来没有「问题」可立的变更，§13.10.8 第 2 条那条出口
照旧可用，本节不报违规。

**立案走模板，形状不必各写一套**：`.cnb/ISSUE_TEMPLATE/` 下三份（缺陷 / 任务 / CI 跑红，
位置与字段格式按 CNB 官方规范 —— 同 GitHub issue forms）。上面那句「正文就是问题报告」
在模板里落成具体字段：**复现读数**要原样贴命令与输出（不写「我本地跑过是好的」——那是结论不是读数），
**已排除的可能**写下把哪些解释否掉了，**判据**逐条可跑，**不做**划边界，
CI 那一份额外要求**定性 + 支持定性的读数**（本仓反复出现把环境抖动当代码坏、或把真红念成平台问题）。
还有一格是政策的执行面：**结论落点** —— 修完写进哪份文档的哪一节（§13.13：单只作临时存放）。
这一格填不出来，通常说明这件事还没有可复用的结论，那就更不该只留一句话在单里。
模板正文自身不写 tracker 引用（井号加数字），要指规范写节号；约定见该目录的 `README.md`。

**本节此后管两格**（ISSUE #2243，业主口径）：

1. **发现即立案，不必当场修**：会话 / 评审 / 排障里读到的缺陷、坑、不规范、可优化点、漏洞，
   一律当场 `pnpm ship --new-issue` 建单。**「立案」与「处理」是两件事** —— 单子可以先挂着不动，
   排不排期由人决定；但不建单只有一条去处：随这次会话一起消失。本仓每一例「第二次才发现」
   都来自这一格（判据在场、执行者不在场），而一次 `--new-issue` 的代价远小于第二次重新查它。
2. **动手前的单不再只覆盖 `## Fixed`**：任何一次「要解决某个问题」的改动（含新增能力与治理口径
   的变更）动手前先有自己的单。`changelog.d/0-` 那条无号出口（§13.10.8 第 2 条）此后只覆盖
   **确实没有诉求单**的那一类（纯排版、纯机械跟随），不许再被读成「这次懒得立案」。

这两格都**不新增机器判据**，也不该新增：`ship` 阶段 0 那一行仍是读数、不参与退码，下面那个
⚠️ 的理由一字不改 —— 做成硬闸就会把人推向「随手挂一张别人开着的单子」。它们承重的地方在
**看得见**（AGENTS 硬规则 29 + 本节），不在**被拦下**。

现场读数（2026-10-22，当场量到）：`changelog.d/` 195 份未并入碎片里 **72 份以 `0-` 开头**，
其中 **43 份的段落是 `## Fixed`**；`origin/master` 最近 80 笔非常规提交里 `fix` 类 32 笔，
**10 笔不带 `(#N)`**。缺的不是记性，是执行者：形态门禁 `scripts/gates/check-changelog-fragments.cjs`
认 `0` 为一个**合法号**（`FILE_RE = /^#?(\d+)-…/`，它判形态、判不了有没有诉求单），
而 `pnpm ship` 过去只数碎片**份数**——于是「修问题却没立案」在整条链上没有任何一处会被读出来，
唯一的读数时机落在 `--close-issue` 那一格，而它发生在**改动已经进主干之后**。

**执行者**（两处，都不新建第二套判定）：

| 时刻           | 谁在做                                                                                   | 做什么                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 交出去之前     | `scripts/ship/ship-ticket.mjs` 的 `ticketReading()`，由 `ship-preflight.mjs` 阶段 0 打印 | 念出「本次碎片挂在 `#N`」；`## Fixed` 而号是 `0` 的点一句「先立案」并给出建单出口                            |
| 合并并且验真后 | `pnpm ship --merge --close-issue [号…]`（`scripts/ship/ship-close.mjs`）                 | 关掉**落地那一行标题本体**里点名的号 + 人点名的号（并集），再独立回读 `state` / `state_reason` / `closed_at` |

**早已落地、却还挂着的单子**（变更随别人的 PR 进了主干）走 `pnpm ship --close-issue <号>` 那一路：
不跑 preflight / commit / push，前提从「本轮合并已验真」换成平台侧的落地证明 ——
反查 `pulls list-pulls --state closed` 之后**逐条认 `is_merged`**（列表没有 `merged` 这一档，
`closed` 里混着「合了」与「关了没合」），标题先剥掉平台追加的 `(#<PR号>)` 再提号
（PR 号与 issue 号共用编号空间）。查不到证明退 `2`（「没有结论」），既不念成「没落地」，
也不提供 `--force-close` 这类绕过口。

**那一路有一条结构性够不着的对象，于是有了第二条凭据入口**（ISSUE #2491）：每日档
**自动立案**的单子（提单人 `ci-daily`，标题是「构建 sn · 事件 · 时刻 · 红在哪一格」）
从不出现在任何 PR 标题里 ⇒ 「按标题反查」对它**永远**查不到证明，而它的修法常常来自另一张
人立的单。现场：`#2488` 那次红由 `#2486` / PR #2487 修掉，`--close-issue 2488` 退 `2`、
一次也没写，最后只能用 `cnb issues update-issue` 人工关掉 —— 而**绕行没有执行者口径**。
现在人点名一条凭据即可：`pnpm ship --close-issue <单号> --as-merged <PR号>`。人给的是一条
**凭据编号**，不是一句结论：脚本仍去 `pulls get-pull -v` 回读 `data.is_merged` ——
`true` ⇒ 关；`false` ⇒ 退 **1**（前提被平台推翻，那是**事实**，不是没跑起来，别去重跑）；
取不到 ⇒ 退 **2**（既不关，也不判它没合并）。没带 `--close-issue` 时它**没有执行者** ⇒ 退 2。
**它不是 `--force-close`**，上面那句「不提供绕过口」仍然成立 —— 判断权在那一问回读手里，
人只决定「该去问哪条 PR」。反过来**为了关掉它而往 PR 标题里塞别人的号**同样是错的
（号会指向一张别人正在用的单子，正是 §13.10.8 记过的那一型）。

⚠️ **这一格是读数，不是闸** —— 它一次也不参与退码（回归用例把这条钉着）。做成硬闸会当场把
§13.10.8 那次事故请回来：为了让屏幕上念出个号，随手挂一张最近开着的别人的单子，而「号挂错」
本来**没有任何判据会红**。所以「先立案」靠**看得见**承重，不靠被拦下承重。

也不许由 `ship` 代劳建单：单子的标题与正文是判断（与提交信息同一档），编排层一次也不写内容
（同 `--close-issue` 那条边界）。它只把入口摆出来（那两条命令与它们各自管哪一格见下方 §13.10.10），
按不按由人决定。

**交付收尾那一格：发现即建单，不许只「询问是否提单」（ISSUE #3560）。** 全托管（`--mode auto`）
跑完，代理给任务派发者的交付 / 流程总结，是「发现」最密集、也最容易漏的最后一处：过程中读到的
缺陷 / 坑 / 不规范 / 可优化点，常被写成「要不要提单」「是否提单」这类**等人点头**的询问句，
总结一刷过去就随会话消失，下一次又从零查起。本仓口径没有给「立案」留这道表决：**立案不是决策，
排期才是** —— §13.10.9 第 1 格「在不在账上不由人决定」在收尾同样成立。所以：

- 读到一条发现，代理**当场**用 `pnpm ship --new-issue "<标题>" --issue-body-file <正文>
  --priority <P0..P3>` 立案，不先问、不攒到下次会话、不写进「待办清单」等人认领；
- **「后续是否处理」在对应单子里讨论**，不在本次交付里替人决定 —— 这正是「立案与处理是两件事」；
- 总结里只放**已立案的号 + 一句话**（或「本轮没有发现」的显式说明），不放没有号的「建议」；
- 一条诉求一张单（§13.10.9 末段 / ISSUE #2251），别把清单式大单留到关单时才发现欠着条目。

**不为此写自动扫描建单的工具**：判「什么算一条发现、标题正文怎么写」是判断（§12.18 /
§12.20），启发式扫描器会误报一片且本身就成了「会静默失效的清单」。执行者是代理自己，
编排层一次也不代写标题与正文（§13.10.12、§13.6 四条红线）。汇报骨架把第五节从「人填待办」
改成「已立案清单 + 不许只询问」的形状（`scripts/platform/session-report.mjs`），用例逐字钉住
（`tests/session-report.test.ts`）；回顾窗口补的口径见 §13.10.14。

**已经写完改动才想起没立案**：先立案，把那张单的正文写成「症状 / 读数 / 根因」而不是事后追述，
再按 §13.10.8 第 1 条确认号与改动是同一件；碎片改名 `<号>-<slug>.md` 与 commit 说明在
**同一次 PR 内**一起改（已合并的历史够不着，处理方式见 §13.10.8 第 3 条），别只改一处。

**一张单列几条，关的是整张**（ISSUE #2251）：`--close-issue` 只干「把人点名的号置
`closed / completed`」这一件机械事，它**不核那张单里还剩几条没处置** —— 号一关，剩下的条目就从
`list-issues --state open` 里消失，连「欠着」的可见性都没了。所以口径是**一条诉求一张单**：
清单式的大单要么拆开立，要么在关之前把未处置的条目转成新单。
`ship` 在关单回读之后念一行**形态读数**（`###` 小节 / `- [ ]` 未勾 / 已勾 / 序号 各几条），
它是读数、不参与退码。为什么念形态而不是一个「剩余条数」：真实单子的清单写法不统一 ——
实测一张标题里列了 7 条待办的单，正文 `- [ ]` **一条都没有**，条目写成 `###` 小节与序号，
只按复选框数会把「列着 7 条」读成「0 条」，那比不读更坏。机器也**不判「某条做完没有」**
（那是人写在评论与 PR 里的判断）。回读里没有正文时念「正文没读到」，不许念成「零条」。

#### 13.10.10 单子的另两格：谁提的（`COMFYAPP_DEV_HANDLE`）与按什么优先级（`--priority`）（ISSUE #2175）

`pnpm ship` 阶段 0 在「单子」那一行之后紧跟着念一行：

```
[ship] 单子身份：提单人=yuedu-win（标签 提单人:yuedu-win） · 优先级走平台原生 --priority（P0|P1|P2|P3，本脚本不代填） —— 这一格是读数，不改退码
```

**为什么平台给不了「谁提的」**（当场实测，跨 #2135 / #2149 / #2156 / #2157 / #2163 五张单、
跨并行会话）：issue 是被 token 的**账号本体**创建的 —— `cnb issues get-issue` 回读的
`author.username` 全是同一个 `cnb.xxxxx`，那串 `…+<账号>@noreply.cnb.cool` 的子地址也是**账号级**
固定值，不随检出、不随会话变。这与 `docs/guides/git-identity.md` §4 讲的提交那一侧**正相反**：
那边平台 squash 合并保留 `author`、只换 `committer`，所以给每份检出配一个 author 子地址就能
「页面归同一个人、日志分得开」；**单子这一侧没有 git author 这一格可配**。
于是留痕只能写在单子自己身上 —— 一台机器多份并行检出共用一个 CNB 账号时，靠**角色标签**分辨。

| 格     | 落在哪儿                                                      | 来源                                                                                                                                                                         |
| ------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 提单人 | issue 的标签 `提单人:<短名>`                                  | 取值链（`scripts/platform/dev-handle.mjs`）：`COMFYAPP_DEV_HANDLE`（进程环境 → 本检出 `.env`）→ `CNB_NPC_NAME` / `CNB_TOKEN_USER_NAME` → `git config user.name` → 兜底 `cnb` |
| 处理人 | issue / PR 的标签 `处理人:<短名>`（领取时打、结束时撤）       | 同一个短名；当前谁在做，领取 / 结束见 §13.10.11                                                                                                                              |
| 参与人 | issue 的标签 `参与人:<短名>`（领取时补打，结束 / 关单都不撤） | 同一个短名；只增不删的经手记录，见 §13.10.11                                                                                                                                 |
| 优先级 | issue 的原生字段 `--priority`                                 | 人判断；`ship` 只念那一格是空的，**不代填**、不做成闸                                                                                                                        |

**三枚前缀说的是「这个人在这件事里是什么」，不是仓库名**：同一份检出在别的仓库里仍是同一个
短名，换仓库由 `--repo` 区分；把仓库名叠进前缀会让「谁提的 / 谁在做 / 谁做过」这几维不再可枚举。

**优先级那张表**（这一格必须**有词表**，否则它退化成「大家都填同一个值来消红」）：

| 值   | 什么时候是它                                                        |
| ---- | ------------------------------------------------------------------- |
| `P0` | 挡在所有人的主干前面：门禁静默失效、构建/产物坏了、`master` 冻结    |
| `P1` | 本迭代内要有人动 —— 它会算进「下一个动这块的人」的账                |
| `P2` | 平台默认值 ⇒ **没被判断过的单子才会落在这里**（填它得说一句为什么） |
| `P3` | 记录性、可以不做                                                    |

**这一格怎么传到别人机器上**（ISSUE #2186）：`.env` 已 gitignore ⇒ 入库的只有 `.env.example`，
而 `pnpm env:init` 过去对**已存在**的 `.env` 是「必填齐 ⇒ 整份跳过」，所以此后新增的任何可选键
都传不到已有检出（本机实测：四份并行检出里两份有 `.env`，都没有 `COMFYAPP_DEV_HANDLE`）。
现在那一档改成「**必填齐也照样补缺**」：只把 `.env.example` 里未注释、而 `.env` 里完全没有的键
按原样值追加，**已有键一律不覆盖、不重排、不动注释**；必填三项的值仍由 `fill()` 那一份实现生成
（不在第二处造密钥），且话术只点名补了哪个键、不回显值。两条边界：
① 这一格登记成**显式空值** `COMFYAPP_DEV_HANDLE=""` 而不是注释形态 —— 空值不进取值链
（`readDevHandle` 判非空），所以「有这行没填」与「没这行」走的是同一条兜底，而只有未注释的键才进补齐面；
② **注释形态的可选键永不被提升成真值** —— 把 `# COMFYAPP_PORT="3100"` 补成 `3100` 会改行为：
端口口径是按检出路径推导到 3200~3999（launch-and-build §1.1），钉回固定值正好打散并行检出。

**这条读数在 `ship` 里也念**（ISSUE #2215）：`pnpm ship` 阶段 0 调的是同一个
`envInitHint()`（`scripts/devtools/env-preflight.mjs`），缺键时打印「环境配置提醒：… ⇒ `pnpm env:init`」。
`pnpm dev` / `pnpm start` / `pnpm ship` 三条入口共用这一份判据；它只念不改（不写文件、
不参与退码），与单子那几格同口径。

**没配也能跑：名字自己取一个**（ISSUE #2355）。上面那套「配好才有留痕」在实践中会把这一格留空 ——
一台机器多份检出、容器里没人填 `.env`、NPC 每个会话都是新环境，现场读数就是 open 单里只有 6 张带
`提单人:`。所以取值收成**一条链、只有一处实现**（`scripts/platform/dev-handle.mjs`，第一个非空者胜出）：

| 顺位 | 来源                                              | 是「填的」还是「取的」 |
| ---- | ------------------------------------------------- | ---------------------- |
| ①    | `COMFYAPP_DEV_HANDLE`（进程环境 → 本检出 `.env`） | 填的                   |
| ②    | `CNB_NPC_NAME` → `CNB_TOKEN_USER_NAME`            | 取的（平台给的）       |
| ③    | `git config user.name`                            | 取的（本机）           |
| ④    | 兜底 `cnb`                                        | 取的                   |

三条口径跟着这条链走：

- **`pnpm env:init` 写的是取到的那个名字，不是空值** —— 过去它照 `.env.example` 把
  `COMFYAPP_DEV_HANDLE=""` 原样补回去，于是「照提示做过一遍」的人仍然没有名字（补了跟没补是
  同一句话）。现在它把 ②③④ 里取到的值落进去，`ship` 念的值与它同源；人想换就改那一行。
- **「取的」要说出来**：阶段 0 在单子身份那一行之后紧跟一句「留痕短名 X 是**取的**（来源）
  ⇒ 换台机器 / 换会话会变」，`pnpm ship --whoami` 也照这个口径念（人填的念「你填的」）。
  不念这一句的后果是「我这台机器上写的是 A、平台上是 B」变成一条查不下去的读数。
- **机器自起的账用自己的名字**：每日 / PR 失败自动立案传的是 `machineHandle()` 给的
  `<前缀>:<NPC 名或兜底>`（`ci-daily` / `ci-daily:CodeBuddy`），**不取平台账号昵称** ——
  它过去取 `gitUser()` 的第一顺位 `CNB_BUILD_USER_NICKNAME`，于是机器建的单挂着人的名字
  （#2314 / #2310 / #2294 的 `提单人:月读`），而署名失真的代价是读者顺着那个名字去问人。

**出口是两条命令，不是一条**（实测出来的形态）：

```
cnb issues create-issue --repo <组织>/<仓库> --title "…" --body-file <正文文件> --priority <P0|P1|P2|P3>
cnb issues post-issue-labels --repo <组织>/<仓库> --number <号> --labels 提单人:<短名>
```

`create-issue` 也收 `--labels`，但**实测不落地**：#2174 带 `--labels dev:yuedu-win` 建完回读是
`labels: []`，而 `--priority P1` 落地了；再跑一次 `post-issue-labels` 之后回读才是
`["dev:yuedu-win"]`（标签由这一调用顺带创建：`description` 与 `name` 同串、`color` 自动分配）。
那次读数早于 #2213 的前缀改名；现行命名是 `提单人:<短名>`，落地形态一字不差、只是标签名变了。
⇒ 只给一条 `create-issue --labels` 的出口就是「话说了、事没做」，那正是 §13.5.12 立案的那一族。

**走这两条手工出口时，正文文件自己最前面要带那一行署名**（`**[评论人：<短名>]**` + 空一行）——
`ship` 不在这一路上，没人替你补。实测代价就是 #2269 的现场：open 单子 21 张里 19 张没有那一行，
绝大多数来自这条通道与署名约定上线（#2204，PR #2232）之前的存量。能用 `pnpm ship --new-issue` 就别手敲这两条。

**三条不许**：① 不许把优先级做成硬闸（「没填 `--priority` 就退 1」）—— 随手填的 `P0` 比空值更坏，
它与 §13.10.8「随手挂一张别人的单子」是同一型事故；② 不许拿标签冒充优先级
（`--labels P1`）—— 平台有原生字段，而标签既没有仓库级词表（`list-issue-labels` 要 `--number`，
它读的是**某张单上的**标签，不是仓库目录）、也没有任何判据会红；③ 不许为了「区分人」去改
**提交**身份 —— 那会让平台上的提交归属散掉，`git-identity.md` §4 已实测并写明这一点。

`COMFYAPP_DEV_HANDLE` **故意不进** `src/env.js`：它是提单留痕，不是应用配置，运行期一次也不读它，
而 `.env` 本来就被 `standalone-private-inputs.mjs` 从产物里剥掉（AGENTS 硬规则 17），所以它不随包。
执行者是 `scripts/ship/ship-ticket.mjs` 的 `issueAuthoring()`（纯判断，平台形态由调用方注入 ——
不在判据里摸 `process.platform`，同 AGENTS 那条「平台判据只收两处」）与 `readDevHandle()`
（回落 `.env` 用的是 `app-port.mjs` 的同一份最小解析器，不重抄第二份）。回归见
`tests/ship.test.ts` 的 `issueAuthoring` / `readDevHandle` 两组（含「非 Windows 未配 ⇒ 不点名」
与「注释掉的 `.env.example` 形态不算配了」两条负控制）。

**PR 与 issue 评论是同一格留痕，开口也补上了（ISSUE #2204）**。角色标签的生成处只有
`ship-ticket.mjs` 的 `roleLabel()` / `authorLabel()` / `handlerLabel()`，署名只有
`commentHeader()` 一处（被 issue 正文、PR 正文、领取 / 结束评论与 `--whoami` 共用；
不许在调用点各拼一套）。三条口径：

- **凡向平台写文字，正文最前面带一行粗体署名 `**[评论人：<短名>]**`**：提单 / PR 正文与
  领取 / 结束评论**同一格式**（角色分工由标签承担，正文不再重复写 `提单人:` / `处理人:`）；
  未配时如实写 `**[评论人：未配]**`，**不编一个名字**（也**不许**拿 git `user.name`
  顶替 —— 那是提交身份，不是提单 / 处理身份）。
  这一行由 `scripts/ship/ship-ticket.mjs` 的 `withCommentHeader` 一处收口，保证**有且只有一行**：
  正文文件里自己已经写了署名的，**保留第一行原样、去掉后面重复的、不改写人名**
  （`#2258` 的现场是旧写法无条件前插 ⇒ 平台正文连着两遍同名）。只看开头 ——
  正文中间出现的同形文字（比如在讲这个格式本身）不算署名、不动。
  **这一格现在有只读审计**（ISSUE #2269）：`pnpm check:comment-headers` 扫 open 单子与
  open PR 的正文首行，按「正常 / 缺 / 重复 / 不在首行 / 读不到」念清单，三态与
  `check:daily-attendance` 同口径（**一次列表都没读到 ⇒ 退 2，那不是「审过且干净」**；
  单张读不到记「读不到」，不判成缺、不因此变红）。它一次也不写 —— 回填是改别人建的
  单子正文，得由人点名。
  **存量不批量回填**（ISSUE #2276 定的口径）：审计报的「缺」不是待办队列。一次性把别人
  建的正文改一遍，换来的是清单好看，不是信息变多；让它长期念在账上，**改哪张单就顺手补
  哪张的署名行**（改单的人本来就在读那份正文，补一行不打断他）。到目前为止唯一的批量动作
  只有去重 `#2258` —— 那是形状修正：改前逐字节核对「只删那一行重复署名与它后面的空行」，
  改后独立回读，并在那张单上留了一条说明评论。
- **建 PR 后补 `处理人:<短名>` 标签，并独立回读**。`cnb pulls post-pull` 与 `create-issue` 同形：
  **没有 `--labels`**，只能建完之后 `post-pull-labels`；而回执不算结论，必须再跑一次
  `list-pull-labels`，回读里看得见那个名字才算打上了（PR #2202 上实测：手打标签 → 回读
  `["dev:yuedu-win"]`；`ship` 之前建出来的 PR 回读是空 —— 那就是缺口的现场。
  那次读数用的是 #2213 之前的标签名；现行命名是 `处理人:<短名>`，调用形态不变）。
  `pnpm ship` 建的 PR（含复用已有 PR）会自动做完这两步。
- **PR 标签同样是留痕读数，不是判据**：未配 handle、或平台没把标签落地，都不改退码 ——
  做成硬闸的后果与 §13.10.8 那次事故同型（逼人随手填一个值，而假留痕比没留痕难查）。

**手工通道的漏口不靠脚本兜**：手工 `cnb pulls post-pull`、`cnb issues post-issue-comment` 与
手工领单都不经过 `ship`，而平台侧的 `author` 是 token 的账号本体（跨检出逐字相同 —— 不许写成
「由 cnb 账号自动带上」，那是假读数）。所以给一条能粘贴的自查出口：
`pnpm ship --whoami` 打出一份检出的留痕短名、两枚角色标签、三条留痕规则（开头署名、PR 标签回读、
领取 / 结束入口）与可粘贴命令；它一次也不碰平台、不改任何状态、不参与退码。

与 issue 侧同一条边界：**未配 handle 不阻断**（它是留痕读数，不是判据）。区别只在话术 ——
Windows 检出要把**这一份** `.env` 的绝对路径与 `pnpm env:init` 念出来（四份并行检出时
「去 `.env` 加一行」指不出是哪一份，#2186 的现场）。回归见 `tests/ship.test.ts` 的
`authorLabel / handlerLabel / commentHeader / whoamiLines` 组与 `main()`
里那几格（打标签 → 回读的顺序、回读没有时的负控制、未配时一次标签动作都不伸手）。

#### 13.10.11 领取 / 结束释放 / 我的领取列表：`--claim` / `--release` / `--claims`（ISSUE #2213 / #2215）

「谁在做这张单」「谁做过这张单」与「谁提的」共用同一个短名（`COMFYAPP_DEV_HANDLE`），但
**角色前缀与生命周期不同**：领取写 `处理人:<短名>`（当前状态，结束即撤）与
`参与人:<短名>`（只增不删的经手记录），提单写 `提单人:<短名>`。三条入口彼此互斥，也不与主流程
（`--merge` / `--close-issue` / `--branch` / `--message` / `--add` / `--only` …）同跑 ——
「领一张单」和「把代码合进主干」是两件事，混在一跑里出问题时读不出是哪一半。
它们排在阶段 0 **之前**：因此 `master` 上、工作树脏、没有 changelog 碎片时都照样能领单。

| 动作                                  | 写什么                                                                                                                             | 独立回读什么                                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `pnpm ship --claim <号>`              | 先 `post-issue-labels` 补 `处理人:<短名>` 与 `参与人:<短名>`（缺哪枚补哪枚），再评论「开发者 <短名> 已接单，正在开发中。」         | 一次 `get-issue` 回读**两枚**标签都看得见；`list-issue-comments` 回读评论 |
| `pnpm ship --release <号>`            | 先评论「开发者 <短名> 开发结束。」，再 `delete-issue-label` 撤自己的 `处理人:`                                                     | 评论回读；撤标签后 `get-issue` 回读（`参与人:` 仍在）                     |
| `pnpm ship --release <号> --misclaim` | 先评论「误领释放：开发者 <短名> 误领了这一单，已立即退出处理；本单未被该开发者做任何改动。」，再撤 `处理人:` 与 `参与人:` **两枚** | 评论回读；撤标签后 `get-issue` 回读（两枚都不在）                         |
| `pnpm ship --claims`                  | 不写                                                                                                                               | `list-issues --labels 处理人:<短名> --state open` 分页读                  |

**领取前先念「领取对象」**（ISSUE #3809）：`--claim` 在动手前回读单子并打印
`领取对象：#<号> · <标题> · state=<状态> · 处理人=<现有处理人或 无>` —— 号给错
（典型：把**将要建出的单**当成已有的一张去领）时，错误在当场可见，而不是领完再翻单子。

**误领释放**（ISSUE #3809）：发现领错（号串号 / 领了别人的单）时，`--release <号> --misclaim`
是专门的恢复出口 —— 评论用「误领释放」文案（**不是**「开发结束」，这不是收尾），并撤掉
`处理人:` 与 `参与人:` **两枚**标签（误领者没有经手过这张单，不留 经手记录 噪声）；幂等
（误领释放评论已在场就不再发）。前提仍是「这张单在我名下」—— 已被别人正常释放过的单子
走不到这一格。

**评论开头统一署名、状态判定不看署名**：两条状态评论都以 `**[评论人：<短名>]**` 开头
（与提单 / PR 正文同一格式，§13.10.10），空一行再接「开发者 <短名> 已接单，正在开发中。」/
「开发者 <短名> 开发结束。」。判「最新一条属于我的状态评论」认的是**正文那句**而不是开头
署名 —— 两边的开头逐字相同，拿它当判据会把每一条 release 读成 claim；旧的「结尾
`处理人:<短名>`」形态仍然认，历史评论不需要重写。

**两枚标签是两种生命周期，不能合并**：

- `处理人:` 是**当前状态**，也是领取判据唯一认的那一枚（`decideClaim`）。结束不撤的后果不是
  「历史更好看」，而是这张单对其他人**永久不可领** —— 与「没完成别人可以继续接」正面冲突。
- `参与人:` 是**历史集合**，领取时补打，`--release`、关单收尾、`finishIssueWork` 都不撤。
  列表页能直接扫出这张单经手过哪些人；它不参与任何领取判断。
- **旧单补齐**：已在自己名下、但缺 `参与人:` 的单子，重跑 `--claim` 只补那一枚，不重复打
  `处理人:`（幂等）。回读里两枚缺任何一枚都不念「已打上」。

**顺序不是排版**：

- claim 先标签后评论 —— 标签先落地，别人刷新时立刻看得见；评论晚一步失败时标签还在，
  重跑只补评论（幂等），不出现「评论说在开发、但谁都能抢」的窗口。
- release 先评论后撤标签 —— 撤标签是「别人可以接了」的开关，而公开的结束声明必须先成立；
  评论没落地就**保留标签**并退 2，不出现「标签没了、单子上也没人说结束了」。
- 关单（`--close-issue`）验真关闭之后走同一段收尾：处理人是我 ⇒ 补「开发结束」评论、撤
  `处理人:`（保留 `参与人:`）；处理人是别人（或标签不在场）⇒ **不代发、不动标签**，退 0。

**标签不是锁**（这一条必须读）：平台没有 compare-and-set，`post-issue-labels` 是加法 ——
两个会话可以同时读到「没有处理人」再各自打上。所以这一格做的是**写后独立回读 + 冲突当场报红**：
回读里同时出现两个 `处理人:` ⇒ 退 1 并说明「要人裁定」，此时不再往下发评论。
它**不承诺互斥**；把它说成锁比没有这一格更危险（有人会依赖它）。

平台侧的取数口径：

- 原生 assignee 用不了：`can-user-be-assigned-to-issue` 对短名回 400
  `user … has not permission to be assigned`，而账号名跨并行检出逐字相同（§13.10.10），
  所以「谁在做」只能写在标签 + 评论上。
- `list-issue-comments --sort -created` 读的是**新到旧**；判「最新一条属于我的状态评论」而不是
  「出现过」——同一张单可以「领取 → 结束 → 再领取」，只看出现过会把上一轮那句「开发结束」
  当成本轮结论（于是重领之后的第一次 `--release` 不再发评论）。
- 取不到评论列表 / 回读没跑起来 ⇒ 退 2；不把「读不到」念成「没有」或「已释放」。
  单子不在 `open` ⇒ 不领取（退 1）；不在我名下而单子开着 ⇒ 不释放（退 1）。

负控制（回归在 `tests/ship.test.ts` 的 `ship-claim` 组）：别人已领取 ⇒ 一次写动作都不发
（评论仍走平台原生通道，但 `--claim` 不替你评论）；单子已关 ⇒ 不领取；未配短名 ⇒ 2 且一次
cnb 都不碰；`--claim --merge` ⇒ 2；`--claims` 读不到列表 ⇒ 2 且不念「没有领取中的单子」；
写后回读冒出第二个处理人 ⇒ 1 且不再发评论；`--release` / 关单收尾撤掉 `处理人:` 之后
`参与人:` 仍在，且撤标签的动作里不出现 `参与人:`；旧形态（结尾 `处理人:<短名>`、无开头
署名）的结束评论仍被读成 release（开头署名两边相同，状态判定只认正文那句）；
`--release --misclaim` ⇒ 评论是误领文案且 `处理人:` / `参与人:` 两枚都撤；`--misclaim`
单独出现（不跟 `--release`）⇒ 2；`--claim` 的「领取对象」读数先于判决出现（ISSUE #3809）。

#### 13.10.12 一步建单：`--new-issue` / `--issue-body-file` / `--priority`（ISSUE #2217）

建一张留有提单痕的单，在文档里是**两条**命令：`create-issue` 之后补一次
`post-issue-labels` —— 实测 `create-issue --labels` **不落地**（建完回读 `labels: []`）。
靠人抄两步时漏掉的恰好是第二步，而漏了不报错：单子建出来了，只是「谁提的」这一格空着，
平台账号又分不出人（§13.10.10）。这一格把机械的那一半串成一条，判断那一半仍然归人：

```bash
pnpm ship --new-issue "fix(ship): …" --issue-body-file .git/issue.md --priority P1
```

| 谁做 | 做什么                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------ |
| 脚本 | 建单 → 补 `提单人:<短名>` → **独立 `get-issue` 回读**（标题 / 优先级 / 标签）→ 念下一动作 `pnpm ship --claim <号>` |
| 人   | 标题与正文（症状 / 当场读数 / 根因；正文开头由脚本补一行 `**[评论人：<短名>]**` 署名）、`--priority` 的值          |

四条口径：

- **回执不是结论**：`create-issue` 回执里那个号只用来做后续动作，结论以独立的 `get-issue`
  回读为准。回读的标题与请求不一致 ⇒ 退 1；回读没跑起来、或回读里没有 `提单人:` ⇒ 退 2
  （没拿到测量，不念「已建好」）；优先级读回来不一致 ⇒ 退 1。
- **标题与正文不代写**：`--new-issue` 后面必须是标题；缺 `--issue-body-file`、正文为空或
  读不到文件 ⇒ 退 2，一条 `cnb` 都不发。没有正文的单子会退化成「为了让读数念出个号」而挂的
  那一种（§13.10.9）。
- **`--priority` 不代填**：只认平台原生词表 `P0|P1|P2|P3`；不给就走平台默认（`P2`，
  「没被判断过」）并把这句念出来；给了词表外的值 ⇒ 退 2，不猜一个近似的值（§13.10.10）。
- **未配留痕不阻断**：单子照建，只是不带 `提单人:` 标签、也不做那一格回读 —— 它仍是读数。

`--issue-body-file` / `--priority` 单独出现（既没有 `--new-issue`、也没有 `--edit-issue`）⇒ 退 2：
静默忽略会让这一跑退回主流程，而人以为单子已经建好 / 改好了。它们是单子动作的输入，与
`--claim` / `--release` / `--claims` 互斥，也不与主流程（`--merge` / `--close-issue` /
`--branch` / `--message` …）同跑 —— 一次只做一件。它们排在阶段 0 之前，`master` 上、工作树脏、
没有碎片都照样能建。

**改已有单子的正文**走 `pnpm ship --edit-issue <号> --issue-body-file <文件> [--priority P1]`
（ISSUE #5165）：正文同样只从文件进（没有内联 `-m`），写后独立 `get-issue` 回读，
复用 `--comment` 的末尾换行 / 图片链接归一口径逐字比对 —— 回读取不到退 2、正文或
优先级不一致退 1。它与 `--new-issue` / `--comment` 同样一次只做一张。
回归在 `tests/ship.test.ts` 的 `--new-issue` 组（回读缺标签 ⇒ 2、标题不一致 ⇒ 1、
未配留痕 ⇒ 0 且一次标签动作都不伸手、`--dry-run` 一条都不写）。

#### 13.10.13 CI 红了先诊断：`--diagnose [sn]`（ISSUE #2217）

CI 红了之后的标准动作是：`get-build-status -v` 找红格 → `get-build-stage -v` 抄 `content`
→ 在几百上千行里搜 `FAIL` / `×` / `AssertionError`。同一个动作每次重抄一遍，而抄的过程里有两个
**不报错、只给出一份看起来干净的空读数**的形状坑：

- `data.pipelinesStatus` 是**按流水线 id 索引的对象**，不是数组；按数组读会得到 `undefined`，
  于是「没有红格」；
- 格的 `content` 是**行数组**且带 ANSI 转义；按字符串读会得到 `"a,b,c"`，行号与失败行匹配
  全部失效，摘要空着会被读成「日志里没有失败行」。

```bash
pnpm ship --diagnose                     # 按 HEAD 的 sha 在 pull_request 构建里归属（sha 逐字相同、取最新一条）
pnpm ship --diagnose cnb-fs3-1k5ja82vf   # 点名那一跑
pnpm ship --diagnose --dry-run           # 只打印它会读的那三条命令
```

它**只读**：只发 `get-build-logs` / `get-build-status` / `get-build-stage` 三条读命令 ——
不重跑、不评论、不改状态。打印的是：

- 整跑的判决（绿 / 真失败 / 被取消 / 还在跑 / 取不到）与平台给的原因原话（被取消那一路）；
- **还在跑那一支带格子进度**（ISSUE #2304）：`进度（与轮询那行同一份计算）：<sn>/<status>/<done>-<total>+<stageDone>/<stageTotal>`
  ＋「在飞 N 格：<格名>」。签名**一次算好**（`progressReadout`）—— 过去这一支只念
  「等它跑完再读一次」，而轮询那行念的是进度，同一个事实两个读者面；看诊断的人只能去翻原始 JSON，
  而那层嵌套（`data.pipelinesStatus.<sn>-001.stages[]`）读错一次，就会把「在推进」念成「一格都没起」；
- 「没推进」要**连续两眼**才念得出：基数落在 `.git/comfy-diagnose-last/<sn>.json`（按构建号分文件、
  不入库）。**三件同时成立**才算「疑似派发未出勤」：签名不变 + 间隔 ≥ `DIAGNOSE_STALL_MINUTES`（10 分钟）
  - 此刻没有一格在飞 —— 缺一件就仍念「在推进 / 还在跑」（#2184 与 #2172 记的都是「与正在长跑同形」）；
    念出来时把出口点名成 `pnpm ship --rerun-ci`，并如实说平台**不给执行体归属**
    （`runner` / `npc` / `node` / `agent` 字段不存在或为空 ⇒ 「排队」与「派发丢了」账面分不开）。
    这一格是**读数**，不改退码（还在跑仍 `2`）。
- 每一格红格的名字、所属流水线、`status`、时长，以及**失败行（带完整日志的行号）**与
  **末尾若干行**；最多展开 3 格，其余格给完整日志链接；
- **`endStages` 那一族的红另起一行念**（ISSUE #3047）：`红在 endStage：<格名>（<id>，status=…）·
  不计入流水线判决`。平台给这一档的 id 是 `stage-endStages-<n>`，掉在 `CONFIGURED_STAGE_ID`
  （`/^(stage-\d+|prepare)$/`）那条口径外面 ⇒ 修之前「`GitHub 镜像同步` 红了 30.5s」这件事在
  诊断读数里**一个字都没有**（现场：build `cnb-61a-1k6d4na5o`，正文是 `Failed to connect to
  github.com port 443 after 21114 ms`，而 `--diagnose` 只念了 `类型检查` 一格）。
  修法把两面分开、不许混：`diagnosable`（判决面的工作格 ∪ `endStages`）服务「按名反查」与
  「补平台原话」，`endFailed` 服务上面那一行；**`state` 与 `configured` 一字未改** —— 平台自己
  也不把 endStages 计入流水线状态（`.cnb.yml` 里引的官方 grammar 原文），而这一档放的是
  「红也要跑才有用」的那几格（`PR 失败立案` / `令牌权限读数` / 桌包档的 `桌包失败立案`），
  语义是「它坏了既不许把门禁的红洗成绿，也不许把自己的红叠进门禁的账」。上面那句「修之前
  一个字都没有」的现场 `GitHub 镜像同步` 已于 ISSUE #3051 前移进主列、按**读数档**跑（挪的是
  起跑时机；那句不承重的语义一字没改，靠的是 `--readout` 而不是靠位置）。连带一条口径：
  `check-daily-attendance` 念的 `configured.length` 仍是判决面那个数，
  不因为这一族进了可见性面而多算几格。
- 完整日志链接 `https://cnb.cool/<组织>/<仓库>/-/build/logs/<sn>`。

退出码与 `ci-build-readout.mjs` 同一口径：绿 `0`、有格子真红 `1`、被取消 / 还在跑 /
取不到读数 `2`（**`2` 不是通过**）。**它不归因**（「红是我的还是主干的」）—— 那一格仍归
`base-check.mjs`，末尾会点名那个入口。不给 `sn` 而按 sha 找不到构建 ⇒ 退 2，不拿「最新那条」
顶上（那会把别人的红 / 绿读成自己的）。

它排在 preflight 之前、与主流程互斥（`--merge` / `--close-issue` / `--branch` / `--message` /
`--claim` / `--new-issue` … 任一 ⇒ 退 2）：红灯现场常常就在 `master` 上、工作树脏、也没有新碎片，
那些阻塞对「读一跑构建」不成立。失败格与失败行的取数、归一只有一份实现
（`ci-build-readout.mjs`），独立 CLI 与 `--diagnose` 是它的两个入口，不会对同一跑给出两种答案。
`ship` 自己的红色判决也会把这一句念出来：「失败格与失败行：`pnpm ship --diagnose <sn>`」。
回归在 `tests/ci-build-readout.test.ts` 与 `tests/ship.test.ts` 的 `--diagnose` 组（含
「绿的那一跑一次也不取格日志」「`--diagnose --merge` ⇒ 2 且一条 build 命令都不发」，
以及 #2304 那两组：签名与 `buildSignature` 逐字相等、没给 json 就少念那两行、
`stallReadout` 的五条分支——含「有格在飞时**不许**念停滞」与「未到阈值时先不下判断」）。

**「有格在飞」有两种：长跑，和停摆（ISSUE #2901）**

断流那一判（签名不变 + **没有一格在飞**）刻意不掐「有一格在跑」，因为组 C 单跑实测过 1411s
（§13.6.4）。但「有格在飞」还有第二种形态，它在读数上长得几乎一样、结局完全不同：

| 字段                     | 一格真的在长跑              | 一格停摆（runner 没回来） |
| ------------------------ | --------------------------- | ------------------------- |
| `status`                 | `start`                     | `start`                   |
| `duration`               | 占位 `0`                    | **不为 0**（实测 5092ms） |
| `endTime` vs `startTime` | `endTime` 还没写 / 大于开始 | **两者相等**              |

现场（`cnb-gc2-1k69nm1n6` / `cnb-lpp-1k69nmnu9`，2026-11-01 03:42:03）：两条 build 在同一秒
失去心跳，runner 日志显示卡住的那两格**都跑完且上报了**（`exec-shell` 200、`job result sent`
逐条落盘），断连发生在结果发出 **11 秒之后** —— 丢的是平台侧的在飞结果，而它既没有重连后的
对账，也没有「`start` 超阈值无心跳即判死」的快路径，唯一兜底是**客户端 8640s 超时**
（那一跑最后正是 `Finished, code: ECONNABORTED`、`timeout of 8640000ms exceeded`）。
于是任何轮询型消费者都在那里无声地等 2h24m。

`stalledStages()`（`ci-build-classify.mjs`，纯函数）判的就是这一形：格 id 属判决面或
`endStages` 那一族、`status` 在飞、且 **`startTime` 与 `endTime` 都有值而 `endTime` 不大于它**。
`stallReadout()` 把越线（默认 **10 分钟**，与 `DIAGNOSE_STALL_MINUTES` 同一个数）的那些念成
四行：疑似 runner 失联（点名哪几格 / 平台记的 duration / 已过多久）、这不是长跑的理由、
已知结局（8640s 兜底 + `ECONNABORTED`）、下一动作（`--diagnose` 复核 / `--rerun-ci`）。

两个读者面都接上了：**轮询**（`ship-poll.mjs`，第一次越线念一次，之后不重复 —— 它每 20 秒
复述一遍就成噪音）与 **`--diagnose`**（「还在跑」那一支）。⚠️ 它是**读数**，不参与退码、
不改断流那一判（那一格就是在飞，断流本来就掐不到它），也不给「这一跑算失败」的第二套判定
（硬规则 28③）。「平台自己会不会补一条更快的判死路径」不在本仓手里（#2901 那三条诉求归平台侧）。

回归在 `tests/ship.test.ts` 的「停摆读数」组：走真轮询验接线（只测纯函数的话，接线断了照样绿）、
只念一次、走完的格（结束 > 开始）一个字都不说、未到阈值先不下判断、`pending` 不算停摆、
以及 `--diagnose` 那一支也念。

**同一读者的第二个入口：`--stage-log [<sn>] <格名|格 id>`（ISSUE #2455）**

`--diagnose` 只取**红格**，且排在「CI 红了」那条路上。而有一类验收恰恰只能看**绿跑**里某一格
念了什么：「那一格不再有 DEP0190」（#2445/#2453）、缓存槽那格念的是三态中的哪一态、受影响用例
那格的份数、覆盖率那格的数。过去这些只能手工拼 `get-build-stage` 的四个参数，其中
`pipelineId` 要按 `<sn>-001` 拼、`stageId` 要先在三十几格里按格名反查 ——
**拼错不报错**，别的格也有日志，读起来同样像证据。这一格把那条串收成入口（§12.20）。

```bash
pnpm ship --stage-log cnb-68q-1k5sc5kgq "API 文档生成与自检"   # 按格名（推荐：不必记 stageId）
pnpm ship --stage-log cnb-68q-1k5sc5kgq stage-27              # 也认格 id
pnpm ship --stage-log 受影响用例                                # 不给 sn ⇒ 按 HEAD 的 sha 归属
```

- 它**只读**，与 `--diagnose` 同一条纪律：排在 preflight 之前、与任何显式动作同行 ⇒ 退 `2`
  （互斥清单两边共用一份，见 `ship-standalone.mjs` 的 `namedActions`）；
- **取数与归一不写第二套**：`fetchBuildStatus` / `fetchStageDetail` / `normalizeStageContent`
  是 `ci-build-readout.mjs` 那一份，念成那几行（`formatOutcome` / `stageLogExcerpt`）是
  `ci-build-print.mjs` 那一份（#2526 的分家），两边都由 readout 转发 ⇒ 调用点不必知道拆过；
  「要读哪一跑」的归属也收成同一份（`resolveBuildSn`，`--diagnose` 现在也走它）——
  同一跑在两个入口不许给出两种答案；
- **反查只认逐字**（格名或格 id，大小写与前后空白不算差异）：认不出 ⇒ 念「比过 N 格里没有
  逐字叫这个的格」并给相近候选，**不模糊匹配替你挑一格**；命中多格 ⇒ 把几格连 id 一起列出来、
  退 `2` 让人改用 id 点名。格名互为子串在本仓是常态（`生产构建` / `每日生产构建` 那一族）。
  那个 `N` 比的是**可见性面** `diagnosable`（判决面的工作格 ∪ `endStages`，ISSUE #3047）——
  修之前 `GitHub 镜像同步` 与 `stage-endStages-2` 两条点名都退 2，念出来的「比过 30 格」还
  听起来像「这一跑没这一格」，而它明明红了；
- 念的是：这一格的 `status` 原值、所属流水线、耗时（平台给的是**毫秒**，按 #2442 那条口径印成
  人读的时长）、`duration`、原话（若有）、正文（剥 ANSI、带**完整日志的行号**）、完整日志链接；
- 退出码口径与 `--diagnose` **不同**，而且是故意的：`0` = **这一格的正文取到了**，不等于
  「这一格绿了」（第一行就是它的 `status` 原值）；取不到 ⇒ `2`。这一格不写平台，所以没有 `1`。
- 正文取不到念的是「没取到」，不是「这一格没念任何话」；格还没有终态时明说「下面是截到此刻的」。

回归在 `tests/ship.test.ts` 的 `--stage-log` 组（按格名取到正文并带行号 / ANSI 被剥 / 耗时按毫秒
口径印 / 一条写动作都不发 / 认不出与命中多格都退 2 且不发按格取日志 / 缺格名与 `--merge` 同行都不发
一条 build 命令 / `--dry-run` 只打印那三条读命令）与 `tests/ci-build-readout.test.ts` 的
`findStageMatches` / `resolveBuildSn` 两组（后者含「下一动作那行念的是调用方那枚旗标」）。

**GA 失败日志回读：`--gh-logs <run-id|pr号>`（本地直接读红）**

`--diagnose` 读的是 CNB build 的失败格；GA（GitHub Actions）那一跑的失败 job / step / 注解在
GitHub 上。过去要人工登录点开 run —— 本地 CLI 没有入口，CI 判红后只能看到「CNB 红」。这一格把
GA 日志回读收进 ship（与 `--diagnose` / `--stage-log` 同一档「与主流程互斥、一次只做一件」；§12.20）：

```bash
pnpm ship --gh-logs 3195                         # PR 号：只读「当前 HEAD 那一笔」的 relay（#5890）
pnpm ship --gh-logs pr:3195 --brief              # 轻量直取失败点（文件/行号/错误行），不落全量日志（§13.10.18）
pnpm ship --gh-logs sha:61f010df                 # 提交：按 head_sha 直取这一笔的 run（#5890）
pnpm ship --gh-logs run:4242                     # run id：直取
pnpm ship --gh-logs https://github.com/.../actions/runs/4242
pnpm ship --gh-logs pr:3195 --dry-run            # 只念计划（含按需触发那一跳），一条平台写动作都不发
```

- **自动触发**：ship 轮询读到 build 红（含被它折算的 `blocked` 下游失败项）时，自动按 PR 号回读一次；
  `--gh-logs` 是「不必等判红」的显式入口。裸数字按位数判（≥6 位当 run id，否则当 PR 号），
  `run:` / `pr:` / `sha:` 可消歧。
- **轻量直取失败点 `--brief`**：只吐失败点（文件 / 行号 / 错误行），不打印失败窗口、不落全量盘；
  失败点抽取与 GA 判红 relay 评论同源（`ship-ga-logs-digest.mjs`）。判红后先看它；输出看不清
  失败文件与错误原因时怎么继续，唯一口径见 §13.10.18。
- **只读「这一笔提交」的日志（ISSUE #5890）**：同一张 PR 上会累积多条 relay 评论，每条属于
  **它自己那一笔提交**；只取「最新一条 marker」时，HEAD 换了而 GA 还没搬完，读到的就是上一笔
  sha 的日志 —— 「当前 HEAD 红了、日志却对不上」于是变成一句无法归因的读数（#5890 现场：
  四个 build 连续 GA 回调 error，`--gh-logs pr:5868` 每次都返回 `bdae1455` 那条旧 run）。
  现在 `pr:` 形态自动把本地 HEAD 当目标 sha（执行者在 `ship-standalone.mjs`，显式 `sha:` 优先），
  命中时先念一行身份读数（`run <id> · sha <短 sha> · 与目标 sha 一致/不一致`；没给 sha 判据时
  也明说「读到的是最新一条 relay，未必属于当前 HEAD」），**不一致时明说「当前 HEAD 无可用 GA
  日志附件」并列出列表里现有的 sha**，且不退回 GitHub 链路替它猜同一笔旧提交。
  新增的 `sha:<sha>` 形态按提交直取：CNB 站内先按 sha 挑 marker（`pickRelayForSha`，短 sha
  比前缀），缺席再在 GA 的 `workflow_runs` 列表里按 `head_sha` 逐字比出这一笔的 run
  （刻意**不**复用 `selectRunForPr` —— 那个问的是「这张 PR 最近红的哪一跑」），两步都没有就报
  「当前提交无可用 GA 日志」（是「读到了，确实没有」，不是「取不到」）。
  本地读者多出来的那一口是 `ship-ga-logs-cnb.mjs` 的 `resolveRelayLogs`：它把「没读到」分型成
  `no-marker` / `sha-mismatch` / `attachment` / `payload` 四态 —— 合成一个 `null` 时这四件事
  长得一样，而「该发起搬运」「该说没有」「读失败」要走三条不同的路。
- **判绿按需档（#3667 后续，§12.20）**：`--gh-logs pr:<号>` 的 `pr:` 形态在 CNB 侧**连 relay
  marker 都没有**时（判绿的 run 没有失败 job ⇒ #3437 的 relay 一条评论都不写），会自己代发一次
  `cnb build start-build --event api_trigger_ga_logs --env GA_LOG_PR_NUMBER=<号> --sync false`，
  再轮询 CNB PR 评论等一条 `scope=all` 的新 marker，命中后用既有 `readRelayLogs` 站内读回、交给
  `renderRelayLogs` 呈现 —— **一条命令拿到结果，不用每次先手敲那一跳 `start-build`**。
  这一格是**平台侧写动作**（§12.20「同一串手工命令第二次就收成入口」，标本见 §12.20 那张表），
  所以它受 `--dry-run` 约束（只念计划、不发 `start-build`），且 `start-build` 成没成只认回读到的
  `sn`（`buildSnFromOutput`，退出码 0 不算），效应 stdout / stderr 完整转述。
  等回读只认**新写出来的** `scope=all` marker（旧 `failed` 评论不冒充结果），墙钟预算 15 分钟，
  超预算是「没结论」不是「日志为空」—— 仍退回原 GitHub 快速回退链路，不改三态、不改退码。
  `run:` 形态、判红自动回读（`runGhLogsOnRed` 不给 `onDemand`）、以及 CNB 侧已有 marker 但附件
  读不回的情形，一律不伸手触发（后者白派一条 GA run 没有意义）。实现收在
  `scripts/ship/ship-ga-logs-on-demand.mjs`，判据 `tests/ship-ga-logs-on-demand.test.ts` +
  `tests/ship-gh-logs.test.ts` ⑥ 组。
- **按需档的命中判据要带「这一跑的身份」（ISSUE #6091）**：上面那条「认新写出来的 marker」
  过去只比 `assetPath` 与基线不同 —— 换**任何**一条别的 relay 都会命中。现场（PR #6086：
  触发后不到 20s 就念「站内回读命中：按需全量日志已落地」，命中的那条 marker `sha=` 是
  **空串**、`static-gates` 正文里是别人的 `ref`，同一屏下一句还念「当前 HEAD 无可用 GA 日志
  附件」，两句自相矛盾）。现在 `isOnDemandHit` 要三条同时成立：① 档位 `all`；② marker 的
  `sha` 归一得出（`normalizeSha` 的既有判据，空串 / 非十六进制一律**不认** —— 「身份认不出」
  在这一格恒不命中，不是恒命中）；③ 有目标 sha 时与它逐字/前缀一致。目标 sha 由
  `runGhLogs` 的 `wantSha`（`io.sha` > `io.headSha`）一路传给 `ensureOnDemandLogs` 与
  `awaitOnDemandRelay`。命不中时的措辞分得开：「派发后没有新 relay 落地（等的是 sha … 那一条）」
  ≠「日志为空」≠「已落地」。根因的另一半在派发侧：`start-build` 过去不带目标提交 ⇒ GA 侧
  relay marker 恒是 `sha=`（空串），于是 `ci-ga-logs-on-demand.mjs` 新增 `GA_LOG_MERGE_SHA`
  → `pr-gate.yml` 已有的 `merge_sha` 输入（`GA_LOG_HEAD_SHA` 仍是「checkout 哪笔」，两件事
  不合并成一个变量）；`ship-ga-logs-on-demand.mjs` 的 `onDemandTriggerArgs` 为它多带一枚
  `--env`，认不出的 sha 不带（带一个认不出的串进 marker = 给自己造一条恒不命中的日志）。
  判据 `tests/ship-ga-logs-on-demand.test.ts` ⑥ 组（空 sha 不认 / 判红档不冒充 / 短 sha 比前缀 /
  同附件不算新落地 / 整链念「没落地」不念「已落地」/ 触发带 `GA_LOG_MERGE_SHA`）+
  `tests/ci-ga-logs-on-demand.test.ts` ② 组。
- **自动档的第二身份取的是源分支头，不是合成 merge**：marker 的 `sha=` 绑预合并 sha
  （verdict 同源），而本地 `--gh-logs` 的认领口径是 CNB `pull_request` build 那一行的
  `sha` = **源分支头**，两者恒不同 ⇒ 自动档判红 relay 认领不上、每次都退而发起一次按需
  重跑。补写第二身份（marker 的 `head_sha=`）时取的是 `client_payload.cnb_commit`：payload
  的 `head_sha` 是**平台合成的 merge 提交**（镜像工作区 HEAD），本地永远不会拿它当目标 sha，
  写进去等于没写。守卫在 `tests/ci-ga-trigger-map.test.ts`（写回 `head_sha` 当场红）。
  配套：`pickRelayForSha` 的 `shas` 读数两个身份都收 —— `sha-mismatch` 那一行只列 `sha=`
  时，「第二身份写在了另一个 sha 上」这种形态在三行读数里看不出来。
  同批把 `pr:` 形态的站内优先分支按职责搬进 `ship-gh-logs-cnb-first.mjs`（`scripts/**`
  的文件长度是硬闸 900 行、无基线可登记，这一改把 `ship-gh-logs.mjs` 顶到 909 行）；
  判定一条没松，`shaMatches` / `shaVerdict` / `renderRelayLogs` 与 `renderHelpers()` 仍由
  主模块递进去 —— 不复制第二份实现（§12.18）。
- **身份链的两半都要有执行者：读者侧收紧 ⇒ 写者侧不能沉默（ISSUE #6124）**：#6091 把读者
  侧的判据收紧成「marker 的 `sha=` 认不出就不算这一跑落地」，但**写者侧当时一声不响** ——
  按需档连续六次搬运全部落地、marker 全是 `sha=`（空串），读者看到的是「派发后没有新 relay
  落地」。两处对不上：
  **① GA 侧取值面**。`pr-gate.yml` 那一格的两枚 `GA_LOG_SCOPE` / `GA_LOG_RUN_ID` 过去写
  `github.event.inputs.*`。`event.inputs` 这个键**只在 `workflow_dispatch` 上存在**，在
  `repository_dispatch` / `push` 上求值即被 GitHub 判 `Unrecognized named-value`、整个
  workflow 校验不过 —— 而本文件不合法 = 镜像仓里 pr-gate 根本不存在，CNB 侧只看自己的
  流水线，**一点红都不会出现**（这正是 #6091 那批「送了也没兑现」的现场读数能成立的原因）。
  现在这两枚一律走 `inputs.*`：两种事件下都能求值，也是 `workflow_dispatch` 的规范取值面
  （`event.inputs` 已被 GitHub 标为不推荐）。同一格里的 `CNB_PULL_REQUEST_IID` /
  `CNB_PULL_REQUEST_MERGE_SHA` **仍按事件分形态** —— 它们在自动档上读的是 `client_payload`，
  不是同一件事（#3998 的口径一字未改）。
  **② 写者侧要念出来**。`ci-ga-logs-relay.mjs` 把身份判据收成 `relayIdentitySha` 一处
  （只认 7~40 位十六进制；认不出的**照旧**写空串，读者侧判据一字不动），新增
  `relayIdentityReadout` 在**搬运之前**打一行：有身份念 `run <id> · sha <短 sha>`，没有身份
  明说「本跑没有身份」并点名三处取值口（自动档 `client_payload.cnb_merge_sha` / 按需档
  `GA_LOG_MERGE_SHA` / 本机 `--env`）。它**只念、不改三态** —— 身份缺席不构成「没判过」，
  日志正文照样搬进 CNB，缺的只是归因能力。
  判据 `tests/ci-ga-logs-relay.test.ts` ⑪ 组（归一化 / 读数两态 / marker 仍留空串 / 端到端
  不改三态）+ `tests/no-platform-ci-config.test.ts` 的 #3667 那一格（钉 `inputs.*`，且
  relay step 的 env 里不许再出现 `github.event.inputs`）。
- 台面直接念出：run id + URL、失败 job 名、失败 step 名、该 step 的**全部** `##[error]` 注解、
  失败 step 的原始日志窗口（head 20 + tail 120，带 `[head]` / `[tail]` 标记并写明省略行数）、
  以及**一行结论**（环境侧 / 内容判据 / 混合 / 未判定 —— 按失败 step / job 名归类，不发明第二套判定）。
- 全量日志落 `<系统临时目录>/comfy-ship-gh-logs/run-<id>.log`：**绝对路径**直接打印，不进仓库；
  每次回读先清空上一次，屏幕上给清理提示。单 job 超过 64 MB 才按 `ci-github-verdict-logs.mjs`
  的既有上限截断。
- 令牌只从进程环境取：`GITHUB_MIRROR_TOKEN`（优先）/ `GITHUB_TOKEN`，权限 `actions: read`，
  不写任何文件。**没有令牌只念一行**「未设置令牌 ⇒ 跳过 GH 日志回读」，一次网络都不发，
  不判红、不改三态、不改退码。
- **仓库坐标是镜像仓，不是 origin**：GitHub 那一侧取 `GITHUB_MIRROR_REPO`（缺省
  `wuxianyuedu/comfy-app`），不从 `git remote get-url origin` 推 —— 本仓 origin 是
  `cnb.cool/moon-read/comfy-app-t3`，拿它的 slug 打 GitHub API 一律 404（2026-11-05
  `pnpm ship --gh-logs 42121584357` 现场）。
- 取不到日志 ≠ 判红：401/403、404、网络不通、run 不在、job 列表为空、按需触发派发失败、
  等回读超预算，都只多一行缺因（带 HTTP / 网络原文），退码仍是 `0`。唯一退 `2` 的是
  **输入认不出**（用法错误）。
- 脱敏在打印与落盘之前：精确令牌值、`ghp_…` / `github_pat_…`，以及日志里的 `KEY=value`
  与 `{"key":"value"}` 的 env/secret 形状，一律 `<redacted>`（硬规则 17）。

回归在 `tests/ship-gh-logs.test.ts`（判红 / 无令牌 / 超长 / 取数失败 / `run:` `pr:` `sha:` 三种写法 /
四条归因 / ⑥ 按需档一条命令闭环 / ⑦ 按 sha 只读这一笔、旧 sha 不冒充）、`tests/ship-ga-logs-on-demand.test.ts`（触发 argv 与 `.cnb.yml`
事件同源、只认 `sn`、旧评论不冒充、超时给「没结论」、dry-run 零写）与
`tests/ship-ga-logs-cnb.test.ts`（站内读回三跳 / ⑤ 按 sha 挑 marker 与四态「没读到」）。

#### 13.10.14 等 CI 那一格不要空等：那一轮改动的**回顾**（ISSUE #2454）

提交推上去之后，整跑要跑几分钟到十几分钟（本仓实测 517s）。那段时间**不是等待，是最后
一个上下文还完整的窗口** —— 分支一合、工作树一清，「我当时为什么这么绕」就没了。而下面
这几类东西，**恰恰只有刚做完改动的人看得见**：

- **同族的第二处**：#2445 修完 typedoc 的「开 shell 起 `.cmd` 垫片」，`scripts/devtools/storybook.mjs`
  里还有一模一样的一处 —— 是靠 grep 肉眼找到的，不是判据报出来的（ISSUE #2453）；
- **第二次敲的同一串命令**：为验「平台那一格没有 DEP0190」手工拼了一次
  `cnb build get-build-stage` 的四个参数（ISSUE #2455）—— §12.20 那条「同一串手工命令被敲到
  第二次就收成入口」正是这一族；
- **被抄成第二份的东西**：「包真身 + `bin` 入口」的解析在 typedoc 与 vitest 两处各写了一遍
  （#2453 收成了一个共享模块）。

§13.11 写的是「浏览代码时发现不合规 / 可优化 / 设计不合理怎么记」，§13.10.9 写的是「改缺陷
前先立案」—— 两处都是**发现即记录**，但都默认「发现」是随机发生的。本节补的是那个最密集的
发现窗口：**刚改完、还没合的这几分钟**。

**回顾清单**（逐项问、逐项处置；发现即立案，硬规则 29 / §13.10.9；5 分钟内能顺手修的直接改，§13.11）：

| #   | 问的是                           | 发现了怎么办                                                                                 |
| --- | -------------------------------- | -------------------------------------------------------------------------------------------- |
| 1   | 有没有能总结成经验的工具         | 第二次敲的同一串命令 / 第二次手抄的同一段判据 ⇒ §12.20 收成入口                              |
| 2   | 有没有设计不合理的地方           | 绕的弯若属于接口 / 配置本身 ⇒ 立案（写明「在哪绕、绕了几步」）                               |
| 3   | 有没有代码重复                   | 同算法 / 同判据的第二份副本 ⇒ §12.12 / §12.18 收成一份                                       |
| 4   | 有没有不规范                     | 被判红的那一步，为什么没有判据提前拦住 ⇒ 把那条判据补上                                      |
| 5   | 有没有能优化流程的内容           | 这条命令 / 这个读数，下一个人还会不会重新找一遍 ⇒ 收成入口或写进文档                         |
| 6   | **新写的判据有没有执行者**       | 判据在场却零执行是本仓最贵的一族（§13.5）—— 新加的扫描 / 用例进固定清单或钩子登记表了吗      |
| 7   | **平台那一格有没有真的验过**     | 本地绿 ≠ 平台绿：两处日志都要看（#2445 的验收是本地 `docs:check` + 平台 stage-27 各一次）    |
| 8   | **触发面 / 收窄面有没有跟着扩**  | 入口面、清单面、闭包面改了要同批扩（#2223 / #2444：判窄了是静默漏判）                        |
| 9   | **有没有「只有自己知道」的口诀** | 能变成判据的变成判据，不能的写进文档 —— 留在脑子里等于留在这次分支上，分支一删就没了         |
| 10  | **写入类动作有没有独立回读**     | 平台写入（建单 / 评论 / 标签）与进程回收那一族：回执不算结论                                 |
| 11  | **会判我的那几条，本地跑了吗**   | 先答一遍「这次改动会被哪些判据判到」再推（见下）—— 答它的成本本地几十秒、平台一整跑 5–9 分钟 |
| 12  | **动了共享件，消费方跑全了吗**   | `git grep -l <共享件>` 列出来的那批**全部**跑一遍；默认档行为不变也不能只挑几份              |

第 11 / 12 条是本节落地当天就被现场点名补上的（ISSUE #2466）：给
`tests/helpers/strip-comments.ts` 加 `trailing` 模式时只跑了 3 份消费方（它有 29 份，
补跑 330 条全绿），而另一处自己新写的剥注释实现没跑
`tests/strip-comments-single-source.test.ts` 那条台账 —— 它在平台「受影响用例」那一格
直接点名了文件。两条同源：**台账类判据读的是全仓源码**，任何一份新文件都在它的扫描面里，
而它永远不在 `affected-tests` 的 import 图里 —— 不主动跑就必然由平台替你跑。

前五条是「这一轮改了什么」的回顾，后七条是**补进去的**：它们各自对应一次真实踩坑
（6：新判据没人跑；7：本地绿而平台不绿；8：面判窄了是静默的；9：口诀随分支一起被删；
10：写成功 ≠ 写进去；11 / 12：台账类判据读全仓源码，不在 import 图里 ⇒ 不主动跑就由平台替你跑）。

**这一格不是闸**：它是读数与出口，不参与退码、不阻断合并。做成闸的后果是「为了让它闭嘴而
随手勾完」—— 与 §13.5.25 那条「本地没跑的那几组」同一族：**念出来 ≠ 已处置**。

**但「发现即立案」这一格不是「读数与出口」，是动作（ISSUE #3560）。** 清单里点出的每一条
发现，处置只有两种：5 分钟内顺手修（§13.11），或**当场** `pnpm ship --new-issue` 立案
（§13.10.9 的交付收尾段）。**不许**把回顾结果写成「建议提单 / 要不要提单」的询问句留给交付
总结——那等于把「在不在账上」重新交回一次表决，而本仓每一例「第二次才发现」都出在这一格。
收尾总结里只出现**已立案的号**，不出现没有号的建议；「后续是否处理」在对应单子里讨论。
`pnpm report:session`（§12.20 第三件标本）生成的汇报骨架，第五节就是这一格的落点：它从
「人填待办」改成「已立案清单 + 不许只询问」的形状，机器填事实、判断（发现了什么、怎么立案）
归代理，工具一次也不写平台、不代建单。

#### 13.10.16 把「这一跑的令牌够得着哪些能力」变成读数（ISSUE #2551）

本仓引用「PR 那一族只有 `repo-code:r`」这句话的地方有十几处（#2339 / #2362 / #2365 /
#2472 / #2550），而出处始终是**别人先撞上 403 之后抄下来的那句话**：

```text
The token's authorization scope does not match this request.
Missing required scopes: repo-cnb-history:r
```

也就是说，直到某一格真去写、真被拒，这一跑的权限面才在日志里出现一次 —— 而且只出现
**缺的那一项**。「PR 上到底有没有 `repo-issue:r`」这个问题，过去只能翻官方文档的权限表
再猜平台实现。**这一节把「猜」换成「量」**。

**落成**：`scripts/ci/ci-token-scopes.mjs` 拿一串**只读**接口挨个问一遍（分支 / 仓库元信息 /
Issue / PR / 构建历史 / 发行版 / 制品 / 知识库 / 管理面三格）。403 里平台会自己点名缺什么
scope ⇒ **平台自报的授权面**落进构建日志，不必等某一格真去写。这条读数现役挂在
PR / 每日 / 桌包 / push 这几条流水线上：每日档是 `.daily-gates` 里的第二格
`每日令牌权限读数`，PR / 桌包 / push 三档是 `endStages` 里的 `令牌权限读数`（与两个立案格
同锚点；push 那一处是 ISSUE #2842 给 `*push_fail_stage` 补失败立案时一并带上的）。
**入口数不在这节写死**：以 `.cnb.yml` 现役 `script:` 行为准，由
`tests/ci-token-scopes.test.ts` 的入口计数用例守着（ISSUE #3306 起只认剥注释后的
`script:` 行，注释里提一次脚本名不算入口）。

**五条边界，每一条都是刻意的**：

1. **不打令牌值，一个字节都不打**（硬规则 17）。打的是「哪些能力够得着」，不是「凭什么
   够得着」。唯一的例外是 `authentication exchange-oidc-id-token` 那一问的**入参**
   含 `cnb_token` —— 所以它默认**不发**，只有 `--probe-oidc` 显式点名才进清单。
2. **权限本身从不构成红**。`--strict` 只把「一条探针都没拿到答复」（`cnb` 不在 / 全超时）
   提到退 2 —— 那是**这一格自己坏了**。而「缺 `repo-manage:r`」是预期形态：平台按
   「事件 + ref」分配，读数只负责「让人看得出是哪一套面」，判它红等于把平台形态伪装成
   这次 PR 的缺陷（与 `ci-workspace-probe.mjs` 同一口径）。
3. **业务层 404 读成「平台认了这次请求」**，不读成缺权限。PR #1 不存在、仓库没建知识库，
   都走这一档 —— 「读得到 vs 读得到但对象不在」在这条读数里必须分开，否则探针答的是
   另一个问题。
4. **取不到 ≠ 够得着**（§13.6.4.1）：`cnb` 不在、网络断、信封里没有 `status`，一律
   `unknown`，不许落进「获授权」那一档。
5. **排位不在立案格之前**：每日那一条的第一格必须是 `每日失败立案`（它立案的是**上一跑**，
   排在任何可能红的格之后就会被那次红一起 `skipped`）。读数格排它之后。

**为什么不做成判据**：它量的是**平台怎么给权限**，而那不是仓库能改的东西（与
`ci-workspace-probe.mjs` / `镜像身份` 同一族）。判红的直接后果是「每次事件可信度调整都
红一片，而没有人能改它」—— 而一条没人能修的判据的终局是被人绕过去。

**回归**：`tests/ci-token-scopes.test.ts`（用例数不在这节写死，以该文件现役用例为准；
探针类用例注入 `run`，接线类用例只读 `.cnb.yml` 与合成配置，一条平台命令都不发）判下面
几件事 —— ① 判据顺序（`denied` / `granted` / `unknown` 三档各自的形状）；② 探针表里没有
一条写命令、仓库占位真的被替换、OIDC 默认不发；③ 退码与「令牌值一个字节都不进日志」；
④ 入口计数面只认会被执行的 `script:` 行（ISSUE #3306）：注释里引用脚本名仍绿、摘掉一条
`script:` 行判红、`--strict` 逐行判据仍钉住那几条命令。

**2026-10-29 追加：读数落在日志里还不够，还得读得出来在哪**（ISSUE #2551 的追问原话
「它是什么形状现在每天在日志里，在哪里，我没看到」）。这一格现役挂在 PR / 每日 / 桌包 /
push 这几条流水线上，要去哪条流水线、哪一格看取决于触发口 —— 每日档是第二格
`每日令牌权限读数`，PR / 桌包 / push 几档都是 `endStages` 里的 `令牌权限读数`（后几档同构，
差别只在是哪一条流水线）；push 档在 `whereItLives()` 里没有专属分支，落进「按事件名指路」
的兜底出口，不会指错格名 —— 而流水线首页不摊每格的日志，得点进那一格才看得见。所以
`formatReadout()` 的第一行现在由 `whereItLives()` 生成「在哪看」：

```text
在哪看：这一跑：每日生产构建 流水线 → 第二格「每日令牌权限读数」 · 平台不把每一格的日志摊在流水线首页，要点进那一格才看得见
```

两条**刻意的**取舍：

- **按触发口映射，不按事件名前缀猜**：`crontab:` 那两档必须按小时分开（`0 1` = 每日、
  `0 3` = 桌包）。第一版只判 `crontab:` 前缀，用例当场抓到它把桌包那一跑指去了每日档的
  格名 —— **指错位置比不指更坏**，所以这两条判在通用前缀之前。时刻再挪要同批改
  （`.cnb.yml` 那个键已挪过三次）。
- **事件认不出来就按事件名指路**，不猜一个具体格名：写死一条路径等于教人去看一个可能
  不存在的地方（§13.6.4.1 同族）。

这与 `ci-workspace-probe.mjs` 那条「job 标签只取 basename、两跑并排一模一样」是同一类病：
**读数在日志里读不出来，与没有读数等价**。

#### 13.10.17 往已有单子 / PR 补一条读数：`--comment` / `--body-file`（ISSUE #2719 / #6360）

排障现场最常缺的入口是**「我已经有结论了，怎么把它写在单子上」**：`--claim` / `--release` 写的是
两句固定的状态评论，`--close-issue` 只跟验真的关单走，`--new-issue` 是建新的。于是「补一条读数」
只剩手工 `cnb issues post-issue-comment` 一条路 —— 而它恰好是 §13.6 记过的那一格（敲错子命令
打印 usage 却退 0，平台一条也没写，看着像成功）。这一格把「写 + 独立回读」收成一条：

```bash
pnpm ship --comment 2719 --body-file .git/comment.md
```

**号是单子还是 PR 不由人点名，由平台回执判**（ISSUE #6360）：先走
`issues post-issue-comment`；回执是 404（单子号与 PR 号共用编号空间）才改试
`pulls post-pull-comment`。回读跟着**实际路由**切：单子侧是
`list-issue-comments --sort -created`，PR 侧是 `list-pull-comments`（没有 `--sort`，
ISSUE #3279）。两处都失败时，失败读数里必须带平台的 `errcode` / `errmsg` 与路由名，
不许吞成一句「没跑起来」——「路径走错了」与「cnb 不在」是两件事。

**五条口径，每一条都是刻意的**：

1. **正文只从文件来**（`--body-file`，没有 argv 形态）。评论正文是多行判断（症状 / 读数 / 因果），
   而命令行里的多行会被 `pnpm run` 改成字面量 `\n`、反引号会被 shell 当命令替换吃掉 ——
   §13.6 那条「多行提交信息一律 `--message-file`」是同一件事的两个对象。`--body-file` 与建单那格的
   `--issue-body-file` **不是同一枚旗标**：前者是「往已有单子 / PR 写的一段话」，后者是「新单子的正文」。
   只给 `--body-file` 而没有 `--comment` ⇒ 退 2（不做「猜它是给哪张单的」）。
2. **写后独立回读、逐字比对，但先归一一个末尾换行**。回执不算结论（§13.6.1 的同一纪律）：
   写成功之后按**实际落点**拉一次评论列表（单子 `list-issue-comments --sort -created`、
   PR `list-pull-comments`），找到这一条再比正文。平台会**吞掉文件
   末尾那一个换行**（实测发出去 1818 字、读回来 1817），所以比对前两边各去掉**一个**末尾换行
   （`\r?\n$`）；除此之外任何差异（多吞的字符、被改写的行）都退 1，并把两边的原始长度与归一后的
   长度一起打出来 —— 少了几个字与「末尾换行差一个」在终端里长得一模一样，读数里要能分开。
3. **署名行由脚本保证有且只有一行**（`withCommentHeader`，与建单 / PR 正文同一份实现）：
   正文文件里自己已经写了的，不再前插第二遍。那是留痕，不是判断。
4. **一份实现**（`scripts/ship/ship-comment.mjs`）：领取 / 结束 / 关单收尾（`ensureComment`）、CI 那一路
   的 `runAppendIssueComment`、以及本格，三处共用同一对原语（`appendComment` 写 /
   `readCommentBodies` 读）。此前这两段各写一份，漂移形态就是「一边补了回读、另一边没有」
   （§12.12 同族）。`--comment` 也**不需要留痕短名**：它是「在单子上贴一段读数」，不是「谁在做」。
5. **一次只做一件**：与 `--claim` / `--release` / `--claims` / `--merge` / `--close-issue` /
   `--clean-branch` / `--branch` / `--message` 等任一旗标同跑 ⇒ 退 2，且一个 `cnb` 调用都不发。

**退码与失败语义**：

- 正文文件读不到 / 正文为空 ⇒ 退 2（空评论不是「一条短读数」，多半是文件路径打错）；
- `post-issue-comment` 与回退的 `post-pull-comment` 都没跑起来 ⇒ 退 2，**读数里带路由名与平台的
  `errcode` / `errmsg`**（ISSUE #6360：不再只说「没跑起来」）；
- **写成功但回读没跑起来 ⇒ 退 2，且话术明说「别急着重跑」** —— 这一格没有任何 idempotency marker，
  重跑的后果可能是同一条读数挂两遍；先去看单子 / PR。
- 回读里正文与发出去的不一致 ⇒ 退 1（公开状态不是你写的那段话）。
- `--dry-run` 只打印计划（往哪张单 / PR、多少字、首行、先试哪条路由），一条也不写。

负控制（回归在 `tests/ship.test.ts` 的 `--comment` 组）：成功路径与「先写后读」的顺序；
号属于 PR 时单子路由 404 ⇒ 自动改走 `pulls post-pull-comment`，且回读走
`list-pull-comments`（不带 `--sort`）；两条路由都 404 ⇒ 退 2 且日志带 `errcode 404` /
`not found`；末尾换行容差（`"a\n\nb\n"` 读回成 `"a\n\nb"` 算相同，`"a\n\nb\n\n"` 不算）；
不一致 ⇒ 1 且只发一次写命令；写失败与回读失败是两档不同的话术；缺正文 / 空正文 ⇒ 2 且零
`cnb` 调用；与 `--claim` 同跑、以及孤立的 `--body-file` ⇒ 2；`--dry-run` 零写入。

#### 13.10.18 提 PR 后构建结束：先看 `--brief`，看不清失败文件与错误就直接改掉

（硬规则见 AGENTS 第 36 条；`--gh-logs` 的取数与呈现口径见 §13.10.13。）

**触发**：提 PR 后等构建（CI）出终态（`pnpm ship` 轮询 / `pnpm ship:wait` / `pnpm ship --status`，
不在命令之间插 sleep，见硬规则 32）。**判红时先跑：**

```bash
pnpm ship --gh-logs pr:<号> --brief
```

`--brief` 只列失败点（文件 / 行号 / 错误行），不拉全量日志落盘；`sha:` / `run:` 形态同样收
`--brief`，`pr:` 认「当前 HEAD 那一笔」。它是**读数**：取不到 / 没令牌 / 网络不通只多一行缺因，
不改三态与退码（§13.10.13 的「取不到 ≠ 判红」）。

**什么叫「看得清」**：至少答得出「哪些文件、哪一行、什么错误 / 规则」，或者「哪条判据红了 /
没判、证据与原因是什么」。对照如下：

| 看得清（可直接动手）                                                                                           | 看不清（按下一段处置）                                                               |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `文件(行,列): error TSxxxx: <原因>`、`##[warning]<文件>:<行>:<列>: <原因>`、`FAIL … <测试文件> > …` + 断言原因 | `失败点（0 条）` / `0 条可识别的失败行`                                              |
| `R5 …（src/… → N 行…）` / `H1 … → <文件>` / `<文件>:<行>:<列>  <规则码>  <消息>` 等判据证据行                  | 只有 `##[error]Process completed with exit code N` 或「重档静态判据 红」这类收尾汇总 |
| `[红] <判据>（退出码 …）` 下带违规文件 / 规则 / 原因，或 `[skip] <判据>（这一条没判：…）` 点名判据与原因       | 只有判据名 + 退出码 + 「N 行输出」，没有文件、行号、规则或原因                       |

**看不清时：直接改掉，不停在模糊读数上。**「看不清」不是「没有红」，也不是「等通知」；按下面
三步直接做，不回头问人「要不要看全量日志」：

1. **先定位**（只读取数，选最短能拿到真实失败点的那条）：
   - `pnpm ship --gh-logs pr:<号>`（不带 `--brief`，取失败窗口 / `##[error]` 注解）；
   - `pnpm ship --diagnose [sn]`（CNB build 的红格 + 失败行 + 行号）；
   - `pnpm ship --stage-log <格名>`（某一格的正文，绿跑也能用）；
   - 需要在本地复现时，按 §11.13 用 `pnpm exec vitest run --no-file-parallelism <文件>` 隔离重跑；
     归因仍归 `node scripts/gates/base-check.mjs <门禁>`（§13.6.2），别把基线红当成本次改动。
2. **直接改**：
   - 当前 PR 分支仍可续写（未合并、可 push；冲突解得开就先解）⇒ **在当前分支直接补提交**并推上去；
     不要另开一条平行分支，或只把失败贴出来等确认；
   - 当前分支已合并 / 已关闭 / 冲突解不开，或这次修复应独立成单 ⇒ 从最新 `origin/master`
     开新分支走 PR（硬规则 6 / 7 不变：不在 `master` 直提）。
3. **若「看不清」的根因是摘要抽取面漏识别证据形状** ⇒ 这不是只影响这一次的显示问题，而是工具缺陷：
   同批把该形状补进 `scripts/ship/ship-ga-logs-digest.mjs` 的 `extractFailureDigest`（与 relay 评论
   同源，一份实现），并在 `tests/ship-ga-logs-digest.test.ts` / `tests/ship-gh-logs.test.ts`
   配「能点名文件与错误」的用例。只手工绕过去读全量日志、不修抽取面 = 下一次同一形仍然看不清。

**边界（刻意的）**：

- **不改判定**：`extractFailureDigest` / `--brief` / relay 评论都只加读数，不改三态、不改退码、
  不拦合；真正没有失败证据（取消 / 日志缺失 / 权限不足）时如实念「取不到 / 未判定」，按
  §13.6.4 处置，不编一个原因去改代码。
- **是纪律不是闸**：判「清不清楚」是判断，做成钩子只会收出「为了闭嘴而补一句已读」的假读数；
  与 §13.12 的截图纪律同一族（硬规则 31）。执行者是提交人与编码代理。
- **不另造第二套入口**：等待终态用 `pnpm ship` / `pnpm ship:wait` / `--status`，取失败点用
  `--brief` / `--gh-logs` / `--diagnose` / `--stage-log`；不手抄 `cnb build get-build-stage`，
  也不在命令间插 sleep（硬规则 32）。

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
  [13.4 Code Review 重点维度](13-提交与-code-review.md#134-code-review-重点维度) 的可维护性检查）。

---

### 13.12 UI 改动：改完要截图、在诉求单里回复（ISSUE #3630）

> 对齐 AGENTS 硬规则 31。一句话：**改了用户看得见的界面，交付时附一张「改后真实运行」
> 的截图，回帖到本次诉求那张 Issue**，让派发者当场核对改得对不对，不攒到交付总结、
> 不只写「已改好」。本仓现有判据（tsc / lint / 构建 / 门禁）一次也看不出
> 「构建期全绿、画布上看着有点不对」那一类缺陷 —— 16 §16.2.3.12 与 07 §7 那几处
> 真实事故都是**逐张看截图**才抓到的（按钮被挤成省略号、弹层照常渲染却整块被压在底下、
> 暗色下选中态看不见）。截图不是锦上添花，是 UI 改动唯一能被人眼复核的证据。

#### 13.12.1 什么算「UI 改动」（判据是「用户看不看得见」，不是「改了哪个目录」）

- 算：组件 / 样式 / 布局 / 交互 / 文案措辞与位置 / 图标 / 间距 / 状态色 / 明暗两态 /
  焦点与悬浮态 / 空态与错误态 / 动画 / 响应式断点，以及任何会改变页面像素的功能改动。
- 不算：纯逻辑 / 数据层 / 脚本 / 文档 / 配置 / 门禁 / 依赖升级（没动到渲染结果）；
  纯排版整理若真的不改一个像素，也不算。
- 拿不准就按「算」处理 —— 贴一张的成本远低于漏贴后返工一轮。

#### 13.12.2 怎么截（三件事）

1. **截「改后、真实跑起来」的界面**，不是设计稿、不是改前的图、不是 mock story 的假形态
   （Storybook 侧「假形态截图会被当成这个组件长这样」那一句见 guide-storybook「数据从哪来」一节）。改了暗色 /
   主题 / 状态色，**明暗两态各一张**；改了交互，截到能看见交互结果那一帧（展开的面板、
   选中态、hover、报错提示），别只截静止首屏。
2. **截到能核对诉求的那一处**：整屏看不出局部时用局部 + 上下文各一张，别让人猜改了哪。
3. 本地起应用跑真界面（`pnpm dev` 或桌包），别拿构建产物路径当截图；图存本机即可，
   不进 git（截图是交付读数，不是仓库产物，也不进 `changelog.d/`）。

**这一格现在有入口了（ISSUE #3780）**：`pnpm screenshot [路由]`（Windows 双击
`tools\start\take-screenshot.ps1`）—— 起应用 → 无头 chromium 打开那一屏 → 明暗两态各截一张 →
落 `log/screenshots/` 并打印本机路径。**本仓的截图能力本来就有**（`@playwright/test` 是
devDependency、e2e 天天在用），此前缺的只是「把某一屏拍下来」这一格入口，于是每次 UI 改动
都以「当前无可用的图形化运行与截图环境」收场。完整用法（前置、选项、明暗两态、上传命令、
发不出图时的处置顺序）见 [guides/ui-screenshot.md](../guides/ui-screenshot.md)。

**第一个位置参数只认应用内路由，侧栏 view 名不是路由**（ISSUE #6394）：本仓多数「屏」是
`/workspace` 上切 view（`WorkspaceViewStack` 按 `NavItems` 的 view id 切组件），没有自己的
URL —— `pnpm screenshot works` 拍到的是 `/works` 上的 404 空态，而**404 页看起来「渲染正常」、
读数一句都不红**。脚本现在对已知 view 名**在起应用之前就拒绝**（退 2）并念出可复跑的
形状（路由 + `--click "button:has-text('<侧栏项名>')"`），表只有一处出处：
`scripts/screenshot-view-routes.mjs`。拍完请打开图看一眼 —— 这一格没有任何判据能替你判。

#### 13.12.3 怎么发（操作面 = 现有附件/评论命令，不造第二套）

Issue 侧的两条现成命令就够了（形状见 cnb-upload-attachment skill）：

```bash
cnb issues upload-image --repo moon-read/comfy-app-t3 --file <本机截图路径> --number <诉求单号>   # 拿回 ![](...) 形式的 asset_link（--repo 缺省也可用环境变量 CNB_REPO_SLUG；两者都缺会报误导性的 Resource not found，#4162）
cnb issues comment --number <诉求单号> --body '改后截图：<asset_link> · <改了哪、明暗两态、请核对什么>'
```

- **发到「本次诉求那张 Issue」**（任务派发者发起的那张单），不是另开一帖、不是只贴进 PR
  描述、不是攒进最后那份交付总结 —— 派发者要在单子里**当场**看到、当场能回「对 / 不对」。
  贴 PR 可以顺带，但**不替代**回帖到 Issue。
- 正文带一句人话：改了哪一处、哪几张对应哪态、希望对方核什么。只甩一张图不说改了什么，
  等于把核对成本推回给派发者。
- `upload-image` 返回 `asset_link` 即上传成功；**链接是随评论发出去才对外可见**，别在发之前
  用 GET 回读探活（那一跳恒 404，是「还没发布」不是「上传失败」）。失败就把命令报错原文
  带上、说明「截图没发出来」，不许静默当成已交付。
- 多张图逐张上传、在同一条回复里按顺序列出；一张图里塞不下两态就分两态发。

#### 13.12.4 边界与为什么不做成钩子硬闸

- **不写成 `scripts/check-*.cjs`、不进 pre-commit**：判「这次算不算 UI 改动、图对不对」
  是判断，而且「回帖到 Issue」是平台侧动作，本地提交这一跳根本看不见 —— 硬闸只会逼出一串
  为闭嘴而补的假图（同 §13.10.9「先立案」那格做成读数的理由）。承重在「看得见」：
  交付总结里点出截图贴在哪张单、哪一两层核过；**没贴 = 没交付完**。
- **发不出图时**（无图形界面 / 附件接口不可用 / 权限不足）：照 §12.18 先找现成出口，
  找不到就**如实写明「本次截不了图 + 原因 + 建议怎么人工复核」**，不拿文字描述冒充截图、
  不跳过这一格。
- **不替代视觉回归**：本仓刻意不做 `toHaveScreenshot` 基线（结论只在录过基线那台机器上
  成立，见 11 §11.8）；本条是「人眼及时核对」的交付纪律，与 Storybook 逐 story 截图、
  与自动化测试各管一段，互不顶替。
- 同理，「已修复 / 已完成」这类交付声明也不能只靠截图撑着 —— 须附 PR / 合并 sha / 分支名
  做落地证明（§13.12.5），这一格同样是读数、不进判据。
- 自查清单 §13.1 与 PR 模板 §13.3 各留一行提醒（本节是唯一展开处，那两处不抄细则）。

#### 13.12.5 交付声明必须附落地证明：「已修复」要对账到 PR / 合并 sha（ISSUE #5084）

上面几节管的是「图怎么截、发到哪」，这一节管的是**图与「已修复」这句话本身的可信度**。

#5084 复盘过一次真实事故：#4883 的一条交付评论写了「已修复」并附了明暗两态截图，
但那份代码**从未进过主干**（`git log` 查无字号修复提交、无对应开放 PR）——派发者以
「已修复」为前提反馈「还是偏大」，白重做一轮。截图是真的、上传也成功了，问题在于
**截图只证明「某个工作树上跑出了这个样子」，并不证明「这次改动已落地」**；而现有
§13.12 的截图纪律与 ship 阶段 0 的碎片读数都没有把「评论声称已交付」与「代码真在
master / PR 里」对账，截图这一格成了纯口头凭证。

**口径（交付纪律，不是判据）**：凡在 Issue / PR 里写「已修复 / 已完成 / 已改好」这类
**交付声明**，同一条回复里**必须附一条可核对的落地证明**，三选一，按可信度排序：

1. **合并 sha + PR 号**（最强）：`PR #N 已 CI 绿并 squash 合入 master（合并提交 <sha>）`；
2. **开放 PR 号**：改动已走分支 + PR、等待 CI，写明 PR 号与当前分支名；
3. **分支名**：连 PR 都还没建时，至少给出可 `git log` / `git diff` 查证的分支名，
   并说明「尚未提 PR」。

只有截图 + 文字描述、没有上面任意一条 ⇒ **不算交付完成**，派发者应把它当成「还在做」
而不是「已修复」。判据是「这句话能不能对账到仓库里的一条 ref / commit」，不是措辞。

**为什么不做成判据**：这是对**平台评论正文**的判断（像 §13.12.4 的「图对不对」、§13.10.9
的「先立案」一样），本地提交这一跳根本看不见；做成硬闸只会逼出随手贴一个号的假凭证，
而「号挂错」本身没有任何判据会红（§13.10.8 记过那次事故）。是否加机器判据由人决定，
本节只把口径写清楚。承重处在「看得见」：交付总结与回帖里点出落地证明，
**声称已修复却拿不出落地证明 = 没交付完**。

#### 13.5.40 「schema⇄迁移等价」这一格进 PR 档：§13.5.30 三条门槛的逐条裁决（ISSUE #3599，2026-11-13）

- **单子的形状**：#3565（`drizzle/` 迁移生成物落后 `schema.ts`，每日全量单测三条红）修掉时
  留了一道**不代拍**的判断题 —— 「schema 改动是确定性红（与机器负载无关），值不值得给
  `drizzle/` ⇄ `schema.ts` 的等价性一条 PR 档判据」。#3565 关单后该题另立为 #3599；
  业主拍板口径：**进 PR 档**（#3599 评论「进pr档」）。本节是那道题的**落档**：
  三条门槛逐条评、逐条给读数，裁决只认读数。
- **判据本体**：`tests/db-migrate-equivalence.test.ts`（ISSUE #1624 验收第 2 条的契约用例：
  表集合 / 逐表逐列（名 / 类型 / NOT NULL / 主键四维，**不比列序**，#2655）/ 索引集合，
  外加「同一行数据按名取回逐字段一致」与「迁移幂等」两条自证）。它是这件事的**唯一**判据 ——
  平台侧沿用它，**不为 PR 档另写一份**（§12.12 / §12.18；本单提过的「轻量形态」
  ——「journal 顶端 snapshot 与 schema 的表集合 diff」——经评估**不采用**：它只比表集合，
  盖不住 #3565 那次真正漂掉的那十列与那个索引，而那张 snapshot 与 `schema.ts` 的逐维比对
  要重造 drizzle 的模型 —— 那才是第二轮子）。
- **三条门槛（§13.5.30）逐条读数**：
  1. **确定性 ✓** —— 结论由这份树决定：两条路各起一次 drizzle 建两个临时库再比结构，
     不随节点负载 / 并发条数 / 网络抖动变。它**起子进程**（drizzle-kit ×2 + 幂等复核 ×1），
     但读数**不是墙钟**而是结构差异 ⇒ 与 §13.5.21 那族（「读数在并发下不可信」）不同族。
     原先的并发敏感点（真 `drizzle/` 的跨进程独占锁 `tests/helpers/repo-drizzle-lock.ts`）
     已随 #4616 退役：挪真目录的旧夹具改为沙箱指路（`COMFY_DB_MIGRATIONS_DIR`，仓库根相对解析），
     本文件对真 `drizzle/` 只读，不再有「等不到锁退成没判过」的那一档。
  2. **快 ✓（带读数）** —— 本机实跑（Node 26.12.1 / vitest 5.0.5）：**7 条全绿**；
     墙钟 **87s（首跑，drizzle-kit 冷）/ 53s（暖态）**，用例本身 51.4s / 48.7s。
     对照 §13.5.30 那条「全仓 ESLint（121s）那一量级属 L2」：
     87s 在它**之下**，且这一格**不落在 PR 的关键路径上** —— 它进的是 GA `pr-gate.yml` 的
     `typecheck-db-format` job（那一格**已经装好依赖**），**不新增一次 `pnpm install`、
     不新增一个 job** ⇒ PR 的墙钟只在那一个 job 上多 ~1~1.5 min，而那一格本来就不是最长的一格。
     ⚠️ 这条读数是**本机**的（Linux GA runner 上 drizzle-kit 起手更慢，估 2~3 min），
     而那一格的 job 预算是 30 min —— 余量够，但**真实读数以平台那一跑为准**。
  3. **本地可复现 ✓** —— 一条命令：`pnpm exec vitest run tests/db-migrate-equivalence.test.ts`。
- **落档的形状**（三处同批，缺一处就红）：
  - **执行者**：GA `.github/workflows/pr-gate.yml` 的 `typecheck-db-format` job 里那一步
    （`node scripts/ci/ci-run-tool.mjs vitest run tests/db-migrate-equivalence.test.ts`，
    与同 job 的 `lib Node-only 声明` 同一形状）。**判据一字未改**。
  - **登记**：`.cnb.yml` 的 `COMFYAPP_CI_GATES` 加名 + `COMFYAPP_CI_GATES_ELSEWHERE`
    登记入口路径（`tests/db-migrate-equivalence.test.ts`）+ `GATE_TIER_LEDGER` 的 **PR** 段
    加同名条目（档位 = L1，§13.5.30 的三条门槛由人判、本账只拦「改档却没定级 /
    撤档却没登记」）。
  - **判据面补一处**：④`scripts/gates/check-gate-name-executors.mjs` 的**执行面从三处补到四处**
    —— 增的是「GA PR 门禁 workflow 的 `run:` 行」。补它的理由是**执行者搬家了而判据没跟**：
    PR 主列的代码判据全在 GA 侧（`.cnb.yml` 的 PR 档自 #3378 起只剩「站内回读结论 +
    红了立案」两件纯 API 动作），而另三处执行面（复合档条目 / 固定清单用例 / 钩子步骤）
    **一处都不在 GA** ⇒ 指向 GA step 的入口路径会被误判成「没有执行者」。
    ⇒ **这一格「执行者没了」现在当场红**（GA 那一步被删 ⇒ 登记指向没人跑的东西）。
- **复评触发**：① GA 那一跑的实测墙钟超过那一格 job 预算的 1/3（本题的余量口径）；
  ② 这一格被指出**误报**（真问题在别处而它红了）⇒ 按 §13.5.30「降级不许等于删除」
  降一级观察（PR → 每日档 L2），名字与理由留在 `GATE_TIER_LEDGER` 的 retired 段。

#### 13.5.41 `受影响用例` / `固定结构用例` 两格：撤档只针对 CNB 侧，GA 的 PR 侧原样留着（ISSUE #3662 出口 B，2026-11-13）

- **单子的形状**：#3662 记的是「**账上写着不再跑、实际每个 PR 都跑**」—— 门格总账把这两格记成
  `retired`（note 原文：「2026-11-02 从 PR 撤到每日全量单测……PR 上 45m 预算、冷节点易 25m+
  且偶发 AggregateError 假红，性价比低」），而 `.github/workflows/pr-gate.yml` 里
  `fixed-structural-tests` / `affected-tests` 两个 job **每个 PR 都在跑**，且它们在
  `ga-verdict-callback` 的 `needs:` 里 ⇒ **红了照样拦合**。`AGENTS.md` 硬规则 7 与 §13.5.25
  的档位表也照着那句「PR 档连增量面也不跑了」写。**单子给了两个出口，本节落的是出口 B**
  （照 GA 侧的真身）：两格留着，把表述改对，并把那句撤档理由**在 GA 侧重测一遍**。

- **为什么这个分叉此前对判据是隐形的**：门格总账的档位登记只认**三份清单**（CNB 的
  `COMFYAPP_CI_GATES` / `COMFYAPP_CI_PUSH_GATES` / GA `daily.yml` 的 step 名），
  **GA 的 PR job 一处都不在** ⇒ 「记成 retired 却仍在 PR 上跑」这一形态对那条双向对账
  是隐形的（`retired` 那一格只断言「不出现在任何清单里」）。这是本仓那一族的典型形态：
  **判据在场、执行者不在场** —— 只不过这次反过来：**执行者在场、账面说它不在**。

- **出口 B 的落法（记账面）**：门格总账加第四个面 **ga-pr**（执行者 = GA `pr-gate.yml` 的
  step，名字逐字，与 daily 段同一口径）；名单由 `gaPrGateSteps()` **从工作流文件现读**
  （`GA_STEP_RE` + 前提设施豁免名单 `GA_PR_INFRA_STEPS`）⇒ 「GA 的 PR 侧跑了什么」从文件本身
  读出来，不抄第二份（§12.18）。ga-pr 段登记 25 格，retired 段里那些 **CNB 时代的老名字**
  （`分支守卫` / `提交声明核对` / `同步数据库表结构` / `类型检查` / `标题行让位` /
  `文件结构硬规则` / `跨平台动作对照` / `import 别名统一` / `ComfyUI 端口口径` /
  `内联样式注入` / `跨文件重复块` / `函数长度 TS` / `函数长度 Rust` / `模块循环依赖` /
  `端口推导跨语言一致性` / `CHANGELOG 碎片` / `主题色扫描` / `UI/逻辑分离` /
  `lib Node-only 声明` / `oxfmt 格式` / `重档静态判据` / `受影响用例` / `固定结构用例` /
  `Install dependencies`）**一并撤掉** —— 它们对应的格在跑，只是登记面换了名字空间。
  「降级 ≠ 删除」那条规矩管的是**降级登记**（档位降了、名字要在册），管不到
  「名字与执行者不同名空间」这一族 —— 那一族的登记面是**逐字名的那一段**。
  新增判据（`tests/no-platform-ci-config.test.ts` 的「ga-pr 档」那条）：**GA 的 PR 侧跑的
  每一格都要在总账里有一席**，豁免名单是显式的（豁免名单里写了一个已不存在的 step 名 ⇒
  静默失效，当场红）。

- **撤档理由在 GA 侧重测（出口 B 的另一半）** —— 那句 note 拆成三条，逐条给读数
  （GA 侧 4 核托管 runner，`ubuntu-24.04`；读数取自镜像仓 `wuxianyuedu/comfy-app` 的
  `pr-gate.yml` run，2026-11-12/13）：

  | 撤档理由（原 note 原文）     | GA 侧读数                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 结论                                                                                                                                                                                                                                                      |
  | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | 「PR 上 45m 预算」           | 两格的 job 预算**至今是 45m**（`.github/workflows/pr-gate.yml`），但**实测墙钟**：`fixed-structural-tests` **87~133s**（10 跑：`43273811591` 122s / `43272357135` 108s / `43245485106` 115s / `43240918258` 109s / `43231370745` 133s / `43333964587` 102s / `43289386704` 105s / `43287138785` 120s / `43284022643` 87s / `43277657804` 119s）；`affected-tests` **37~135s**（同 10 跑：64/46/123/44/45/37/63/46/126/135s）                                                           | **不成立**：预算从未被接近（最慢一跑 133s ≈ 预算的 5%）；「45m 预算」是 CNB 时代的成本口径，GA 上这两格**不是** PR 的关键路径（关键路径在 `heavy-gates` 那一格）                                                                                          |
  | 「冷节点易 25m+」            | 那条 25m+ 的读数来自 **CNB 自托管共享节点**（§13.6.4.2，PR #2982：281 份用例被墙钟掐断、**一份结论都没给出**、退 2 = 未判定）。GA 侧 10 跑全部 **87~135s**，离那道 25 分钟墙钟差一个数量级                                                                                                                                                                                                                                                                                             | **不成立**：GA 是**独享 4 核 VM**（无邻居要护），掐断那一族是共享机超订的产物                                                                                                                                                                             |
  | 「偶发 AggregateError 假红」 | GA 侧 4 次红的**失败行逐字**（run `43274924094` fixed 83s / `43269473424` fixed 89s / `43273375453` affected 61s / `43242974063` affected 122s）：① `AssertionError: expected [ 'llm.workshopAdaptersSummary' ] to deeply equal []`；② 字号 `49→50` 与「13px 未登记角色」两条 `AssertionError`；③ `ENOENT … rename 'log/current/run.json.tmp' → 'log/current/run.json'`（真竞态，已由 #3666 修）；④ `DOMException [NotSupportedError]: Failed to load iframe page` + 一串 `AbortError` | **不成立**：**四次全是真红**（真断言红 ×3 / 真缺陷红 ×1），**没有一例**是 AggregateError、也没有一例是「墙钟掐断 ⇒ 未判定」。注：CNB 那次读数里的 `AggregateError` 其实是**一条用例自己往真 stdout 写的噪声**（§13.6.4.2 的第二段），不是 worker 调度失败 |

  ⇒ **三条理由在 GA 侧逐条不成立** ⇒ 这两格留在 GA 的 PR 侧是**有据的**，不是遗留。
  **注意本条的边界**：这三条读数只覆盖 **2026-11-12/13 的 14 跑**（10 绿 + 4 红）；
  它证明的是「撤档理由在 GA 侧不成立」，**不**证明「这两格永远不会假红」——
  「PR 上偶发假红」那一族在 GA 上还可能以别的形状出现（比如真超时被读成假红）。
  复评触发：出现一次「这两格红了而隔离复跑绿」的读数 ⇒ 按 §13.5.30「降级不许等于删除」
  降一级观察（PR → 每日档 L2），名字与理由留在 retired 段。

- **连带的表述订正**（同批）：`AGENTS.md` 硬规则 7（「PR 档连增量面也不跑了」）、本文件 §13.5.25
  的档位表与 pre-push 段表说明、`.cnb.yml` 的 `.gates` 注释 ⇒ 一律改成「**CNB 侧**已撤，
  **GA 的 PR 侧仍跑这两格**」。`docs/standards/11-测试与可观测性.md` 那一段**本来就是对的**
  （「PR 侧的执行者现在在 GA `pr-gate.yml` 的并行 job 上」）—— 这次改的是与它不一致的那些。

#### 13.5.42 临时诊断探针的落点：默认 `.workbuddy/`，进 `tests/` 的跑完当场删（ISSUE #3803）

- **症状**：检出里留下一份未跟踪的 `tests/__tmp-*.test.ts` 探针，`pnpm run lint`
  （`oxlint --deny-warnings`）就退 1 —— lint 的扫描面（`src tests scripts e2e tools
  .storybook` 等）**不区分文件是否被 git 跟踪**。探针几乎总要 `console.log`，顺手贴的
  disable 指令没压住东西时，再被 `reportUnusedDisableDirectives = "warn"`（#3438 起）
  按「死豁免」报一条 ⇒ `Found N warnings` + exit 1；`check:premerge` 继承 `lint`，
  **推送那一跳跟着被拦**。现场：`tests/__tmp-parse-perf.test.ts`（文件头自述
  「跑完即删」的上一个会话残留），按文件头自述删掉即绿。
- **口径（按探针形态二选一）**：
  1. **默认落点是 `.workbuddy/`**（既有的本地临时目录：已入 `.gitignore`，不在 lint
     扫描面、也不在 vitest 收集面 `src/**` + `tests/**` 里）。探针写成**普通 Node 脚本**：
     `.workbuddy/__tmp-<主题>.mjs`，`node .workbuddy/__tmp-<主题>.mjs` 直接跑 ——
     探针是排障工具，不是测试资产，`console.log` 随便打，不进任何门禁面。
     其他名字的临时目录（如 `.scratch-*/`）只要不在扫描面，同样无门禁影响。
  2. **确需 vitest 能力**（mock / 断言 / project 环境）的探针：放
     `tests/__tmp-<主题>.test.ts`，**文件头写明「临时探针，跑完即删」，跑完当场删**。
     vitest 的收集面只认 `src/**` 与 `tests/**`，探针想被跑就得进这两个目录，而 lint 的
     扫描面同样认它们 —— 所以「进 `tests/`」与「当场删」必须绑在一起；放 `src/` 同理
     （同样在 lint 扫描面与 vitest 收集面里）。
- **为什么不做成判据**：残留探针是「人忘了删」，不是「代码错了」；自动扫描
  （如「`tests/` 下不许有未跟踪的 `__tmp-*`」）会误伤正在跑探针的那个人，本身就成了
  「会静默失效的清单」（§12.18 / AGENTS 硬规则 24 末句）。**先立口径，第二次再撞车**
  （又有人被残留探针拦住推送）再评估升级成判据。
- **被它拦下时的处置**：lint 红且唯一命中是 `tests/__tmp-*.test.ts` ⇒ 先
  `git status --short` 看它是否未跟踪；是 ⇒ 这就是上个会话的探针残留，**删掉重跑**，
  不要为此改 lint 配置、不要给探针补豁免、更不要 `--no-verify`（§13.6.1 红线照旧）。

#### 13.5.43 CI 配方：`base/head/merge_tree` 三元组作为 CNB⇄GA 的对账幂等键（ISSUE #4300，2026-11-18）

- **单子问的那句话**：「每次派发都会在镜像仓现场新建一个合并提交，两次派发之间分支和
  master 都动了，这个不能保证和 cnb 侧一致吗。」先把三个 SHA 分清：

  | SHA               | 是什么                                                                      | 谁定                 |
  | ----------------- | --------------------------------------------------------------------------- | -------------------- |
  | `base_sha`（A）   | PR 事件那一刻的目标分支快照（`CNB_PULL_REQUEST_TARGET_SHA`）                | CNB 平台             |
  | `head_sha`（M）   | CNB 平台**合成**的 merge 提交 `merge(PR head, A)`——CNB 工作区判的就是这棵树 | CNB 平台（事件时刻） |
  | `merge_tree`（T） | M 的内容指纹（`git rev-parse HEAD^{tree}`）                                 | 本仓镜像格现算       |

- **本仓的结构性答案（先说清，再谈加固）**：GA 侧不是「拿 A、B 现场重合并」——镜像格把
  **CNB 已判的那笔 M 原样推到镜像仓**（`refs/heads/cnb-pr-<IID>`），`pr-gate.yml` 的各
  门禁 job 按 `client_payload.head_sha`（= M）检出**同一笔提交对象**。两次派发之间 A、B
  再怎么动，每一跑判的树都由派发那一刻的 M 钉死：**逐派发一致是结构保证，不是巧合**。
  会「每次都出现一个新合并提交」正是因为每轮测的是新快照（M′），这是要的行为；要证明的
  不是「两次派发同一个合并提交」，而是「**这一跑判的就是 CNB 侧判的那棵树**」。
- **缺口在「可验证」**：这层保证此前没有当场凭证 —— GA run 日志念不出「判的是哪份
  (A, M, T)」，而 checkout 的 `ref` 表达式带 `|| github.sha` 兜底：payload 的 `head_sha`
  一旦缺席，各 job 会**静默改判镜像仓 master HEAD**，绿红都与 CNB 那棵树无关。
- **落地的三件事**：

  | 面     | 动作                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
  | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | CNB 侧 | `ci-github-mirror-push.mjs` 的 `resolveContext` 现算 `merge_tree`（取不到留空，不阻断）；payload 经 `ci-mirror-payload.mjs` 多带一键 `merge_tree`；派发前的「计划」日志行带上 `tree <短sha>`，与 base / head 并排成配方                                                                                                                                                                                                                                                             |
  | GA 侧  | 新增 `scripts/ci/ci-mirror-recipe.mjs`：`pr-gate.yml` **四个门禁 job**（static-gates / typecheck-db-format / test-gates / heavy-gates）检出后各跑一步「CI 配方核对（base/head/merge_tree）」——打印与 CNB 同词表的配方（base / head / merge_tree / 检出tree），并当 payload 带指纹时**逐字核对** `git rev-parse HEAD^{tree} == merge_tree`，不一致退 1（fail-closed：这跑判的不是 CNB 那棵树，后面的判据结果不作数）；指纹缺席（老 payload / 手动档预知不了 tree）只打印配方、不核对 |
  | 记账面 | 门格总账 ga-pr 段登记「CI 配方核对（base/head/merge_tree）」一名（四个 job 同名 step，`gaPrGateSteps()` 现读 + 集合去重）；`tests/no-platform-ci-config.test.ts` 的「跑了没人记」判据由此继续成立                                                                                                                                                                                                                                                                                   |

- **边界（刻意不做与不做重的）**：① 判决匹配的幂等键**仍是 `head_sha`**（每轮 M 唯一，
  `display_title` 认领与 commit-statuses 绑定都建立在它上，换键要重做整条判决链，收益只有
  「跨轮同名」这一种假想场景）——`merge_tree` 是**内容凭证**，不抢匹配键的位；② GA 不做
  「按 A、B 重复合并」那一步（单子给的建议形态）：本仓推的就是已判的 M，重合并反而引入
  第二次合成（committer / 时刻不同 → 又一个新 sha），**检出同一笔对象比重建更强**；③
  `merge_tree` 缺席不判红 —— 核对是增量契约，不把没有指纹的旧形状判红（与 payload 其它
  可选键同口径）；④ 配方格只读本地 git、不出网、不吃 `pnpm install`，放在各 job 检出后、
  装依赖前也能跑。
- **逐笔对账**：`scripts/ci/ci-mirror-payload.mjs`（payload + `merge_tree` 键）/
  `scripts/ci/ci-github-mirror-push.mjs`（`resolveContext` 树指纹 + 「计划」行配方）/
  `scripts/ci/ci-mirror-recipe.mjs`（新，配方打印 + 树核对，两态退码 0/1）/
  `.github/workflows/pr-gate.yml`（四个门禁 job 的配方 step）/
  `tests/ci-github-mirror-push.test.ts`（payload 逐键 + 树指纹 + 配方日志）/
  `tests/ci-mirror-recipe.test.ts`（新：词表对账 + 核对三态 + env 接线）/
  `tests/no-platform-ci-config.test.ts`（ga-pr 总账登记）/ 本节 + 生成态镜像 /
  `changelog.d/4300-ci-recipe-merge-tree.md`。

---

---

#### 13.5.44 「读取的树」补齐三方 sha 对账：判的是哪棵树，与 PR 头部提交是什么关系（ISSUE #5427，2026-12-01）

- **单子问的那句话**：一条分支**前一笔提交红、后一笔已修**，而判决面把它读成「PR 的红」。
  现场：GA `pr-gate` 的 `typecheck-db-format` 报出两处 `TS2307`（`HomePage.tsx` 的
  `./LocalComputeCard` / `./HomeModelOverview`），而分支上 `604e7f738` 就删了那两张卡、
  `d13a67e73` 清掉了死 mock、`0226e6a23` 补上了 import —— 本地在 `0226e6a23` 上
  `tsc --noEmit` 无输出，三份用例 17 条全绿。
- **病灶不在「检出错了树」，在「读数让人读错」**：`[ci-run-tool]` 那一行过去只有一条
  解释路径 —— 见得到 `CNB_COMMIT` 就念它，见不到就写死「**非平台检出**」。而 GA 的
  PR 档**从来不注入 `CNB_COMMIT`**（它是 CNB 平台的变量），于是每一个 GA 跑都被归进
  「本地 / 非平台」那一桶。读者拿这句话去核 PR 顶端时没有任何抓手，只能自己推 ——
  而推出来的第一个结论（「改完了却没重跑 CI」）恰好是错的。

  | 场          | 谁给的                                                             | 是什么                                                                              |
  | ----------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
  | 检出 `HEAD` | 本地 git                                                           | 镜像格推过来、CNB 侧判的那一笔                                                      |
  | `tree`      | 本地 git                                                           | `HEAD^{tree}` —— 合成 merge 与源分支顶端 sha 必然不同，**内容**是否同一只有它说得清 |
  | `run`       | `MIRROR_RUN_SHA`（`github.sha`）                                   | 这跑**名义上**判的那笔；`repository_dispatch` 上它落镜像仓 master HEAD              |
  | `PR 顶端`   | `MIRROR_PR_HEAD_SHA`（payload 的 `cnb_commit`，回退 `CNB_COMMIT`） | 源分支顶端                                                                          |
  | 合成 merge  | `MIRROR_MERGE_SHA` / `MIRROR_BATCH_SHA`                            | 派发时钉的那一笔；命中 `HEAD` 即「这棵树就是该判的」                                |

- **落地的三件事**：

  | 面   | 动作                                                                                                                                                                                                                                                 |
  | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | 读数 | 新增 `scripts/ci/ci-tree-readout.mjs`（纯函数：三方归一 / 关系判定 / 单行渲染），`ci-run-tool.mjs` 只负责取数。单行形如 `读取的树：HEAD … · tree … · run …（≠ HEAD：名义只认这一笔） · PR 顶端 …（= 源分支顶端… ｜ ≠ 源分支顶端… ｜ 关系不可判定…）` |
  | 接线 | `.github/workflows/pr-gate.yml` 四个门禁 job 的配方 step **显式**注入三枚 sha。GITHUB_ENV 与 process.env 不是同一层 —— 顶层 `env` 写的东西只有作为**步骤级 env** 出现时才真进得去（对照「重档静态判据」那格对 `CNB_COMMIT` 的写法）                  |
  | 收口 | `scripts/lib/sha-shape.mjs`：sha 形状与短形式的**唯一**定义点（`ci-run-tool` / `ci-mirror-recipe` 此前各写一份）                                                                                                                                     |

- **三条边界（都是刻意的）**：
  1. **名义 sha 不参与「PR 顶端」那一栏的判定**：`github.sha` 的真实语义是「触发这一跑的
     分支 HEAD」，`repository_dispatch` 上它**恒**落镜像仓 master —— 拿它当 PR 顶端会印出
     `PR 顶端 <master>(≠ 源分支顶端 <master>)` 这种自相矛盾的一句（首版就这么错了，被
     夹具当场照出来）。
  2. **认不出关系就不下结论**：三方都对不上时直说「判的不是 PR 顶端，别把红读成 PR 的红」，
     不猜一个归属。没有结论比一个假的归属好 —— 后者会变成一句可被引用的错事实。
  3. **不改 checkout 的 `ref`**（单子给的另一个选项）：GA 侧检出的**就是** CNB 判的那笔
     合成 merge，按 `CNB_PULL_REQUEST_HEAD_SHA` 改检出源分支顶端，等于让 GA 与 CNB 判两棵
     不同的树 —— 那正是 #4300 用 `merge_tree` 指纹在防的事。所以这一批只动**读数**。
- **逐笔对账**：`scripts/lib/sha-shape.mjs`（新）/ `scripts/ci/ci-tree-readout.mjs`（新）/
  `scripts/ci/ci-run-tool.mjs`（`treeReadoutOf` 改调新模块 + `sha-shape`）/
  `scripts/ci/ci-mirror-recipe.mjs`（`SHA_RE` / `shortSha` 改调 `sha-shape`）/
  `.github/workflows/pr-gate.yml`（四处配方 step 的三枚 sha）/
  `tests/ci-run-tool-readout.test.ts`（8 条：三方逐字 / 全缺席 / 命中 / 合成 merge / 老形态
  `CNB_COMMIT` / glob 三条）/ `changelog.d/5427-ci-tree-readout-three-sha.md` / 本节。
- **已知局限**：合成 merge 的凭证在 GA 侧只到「`payload.head_sha` 命中 `HEAD`」这一层，
  **不等于**逐字核对检出树 == `payload.merge_tree` —— 那一格本就是 `ci-mirror-recipe.mjs`
  的职责（#4300），本条不重判，只在读数里点名它的身份。

#### 13.5.45 全量 lint 的「两侧复算」：一条只读入口，三道静默假结论（ISSUE #5550）

**单子问的那句话**：`origin/master` 上全量 lint 红不红、红在哪一批。这个读数人手敲
要过三道坑，每一道都**给出一份看起来像结论的东西**：

| #   | 坑                                                             | 读数长什么样                          | 为什么不构成结论                                                                                                                           |
| --- | -------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| ①   | 沿脚本名把 `pnpm run lint` 交给 `base-check.mjs`               | 两侧都 `127`                          | `base-check` 的执行层只认 `node` / `pnpm` / 裸名三种形态，**不做 PATH 解析**（命令本身就是判据）；`spawnSync pnpm` 在 POSIX 上也未必起得来 |
| ②   | 沿钩子标签点名（`oxlint（零警告，范围见 package.json lint）`） | `钩子里没有标签 …`                    | 那一条是 `run_group`、不是 `run`，不在 `readHookSteps` 的解析面里                                                                          |
| ③   | 指望 `base-check` 给出基线侧读数                               | `current-green（origin/master 未跑）` | 它**只在本检出红时才量基线**（既有语义，正确且不该改）⇒「本检出绿 + 基线红」那一形永远拿不到基线读数，而 #5550 问的正是它                  |

**落地**：`scripts/gates/recompute-lint.mjs`（`pnpm check:lint:recompute`）。它把三件事按
既有口径接起来，**一条判据都不另立**：

- 命令从 `package.json` 的 `lint` **现读**并只剥一层 `pnpm run <下一跳>` 转发 ——
  扫描面的唯一出处在那里，本入口不抄、也**不改写**（改一个参数就是改判据）。
- 可执行件经 `resolveCommandInvocation(…, { mjsBinRoot })` 解析（Windows 上那跳 `.cmd`
  垫片，ISSUE #5535），预算经 `gateStepBudgetMs()`（与 `base-check` 的判据执行器同一
  解析器），`maxBuffer` 显式抬到 64MB（仓内惯例）。
- 基线那一侧**整条交给** `base-check.mjs --json`，归属判据仍是它那五态；它报的
  `current-green` 在本入口**降成 `unchecked`** ——「没量过」与「量了且绿」在屏幕上必须
  长得不一样（与 §13.6.2 的 `inconclusive` 同一口径）。
- 本检出那一侧只报退出码与末尾 4 行；`spawn` 自己失败（`ENOBUFS` / `ENOENT`）落
  `did-not-run` 而不是红 —— 红与「没跑起来」在退出码上常常同形，这一格不许混。

**它不进钩子**（`quality-gate.mjs` 的 `lintRecompute` 是 `run: false`，并登记在
`.on-demand-duties.json` 的 `lint-recompute`）：本检出一遍约 17s，基线侧还要建一次快照
再跑一遍 —— 那是排障开销，不是编辑循环该付的。它是**读数不是闸**：不 fix、不 fetch、
不改判据。

**本轮顺带记下的两条存量问题**（各自单独立案，不在本条处置）：#5569 `base-check` 的判据
执行器没有 `maxBuffer`（判据输出超 1MB 时 `ENOBUFS` 被归一成 `127 找不到模块` ⇒
**红被读成没跑起来**）；#5573 `package.json` 的扫描面把根目录 `*.config.*` 静默丢了。

---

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

| 你想留的东西                       | 留法                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------ |
| 一个结论 / 一次取舍的理由          | **就地写清**：写在这段代码或这一节文档里，说得出"为什么不是另一种写法"   |
| 一条更长的口径                     | 写进规范正文，引用时用**节号锚点**（如本节、§13.5.5.2），不用 tracker 号 |
| 确需溯源（哪一次现场、哪一轮复核） | 写**日期 + 标题或文件名**（"2026-12-14 那次令牌面实测"），不写号         |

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
