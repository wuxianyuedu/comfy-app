# Comfy-APP-T3 商业级项目开发规范

> 版本：v1.0 ｜ 适用仓库：Comfy-APP-T3（仓库根，检出路径不写死盘符） ｜ 维护者：yuedu
> 本规范是项目开发、评审、提交的强制性基准；与既有《Comfy-APP-T3-命名规范》《Comfy-APP-T3-命名审计报告》《docs/guides/TESTING.md》配套使用。
> 前端工程深度细则见《前端工程规范文档集》（docs/standards/，README + 01~19 章）；与文档集的章节映射、冲突处理见统一索引 [docs/README.md](../README.md)。

---

> **占位符约定**：本文中 `{{...}}` 形式的占位符代表文档引用的真实值（如可执行文件名、地址、端口），
> 真实值由 `pnpm doc:check` 运行时从源码/配置动态提取并核对。占位符语义见
> [`docs/reference-facts.md`](../reference-facts.md)。改动上游源码后可运行
> `pnpm doc:check` 检查本文是否有值未同步。

## 1. 项目总览与技术栈

| 维度         | 选型                                  | 说明                                                                                                                           |
| ------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 框架         | Next.js 16.5（App Router, Turbopack） | `next dev --turbopack` 开发                                                                                                    |
| 语言         | TypeScript 6（strict）                | `tsc --noEmit` 零错误为提交门槛                                                                                                |
| 全栈类型安全 | tRPC 11 + @tanstack/react-query       | superjson 序列化                                                                                                               |
| ORM          | Drizzle ORM + SQLite                  | schema 在 `src/server/db/schema.ts`，服务端驱动以 `src/server/db.ts` 的 import 为准，数据访问收敛到 `src/lib/core/repository*` |
| 认证         | better-auth                           | 会话接入 tRPC context；版本以 `package.json` 为准                                                                              |
| 样式         | Tailwind CSS 4                        | `@tailwindcss/postcss`                                                                                                         |
| 画布         | @xyflow/react 12                      | 工作流画布 + 项目画布                                                                                                          |
| 状态         | zustand 5                             | 轻量全局状态（debug-store 等）                                                                                                 |
| 校验         | zod 4                                 | 所有输入边界                                                                                                                   |
| 桌面壳       | Tauri 2                               | 套壳 WebView2                                                                                                                  |
| 日志         | pino + pino-pretty                    | 服务端结构化日志                                                                                                               |

**开发端口**：dev server `localhost:3100` —— 这一行保留的是**静态链**的直观值，
由 `tests/check-doc-references.test.ts` 钉着（别按「文档里不要写死端口」那条去删它）。
`pnpm dev` 实际监听的口不在那个数上：它由 `scripts/app-port.mjs` 按 `.env` 的
`COMFYAPP_PORT` → 检出路径推导，Node / PowerShell / Python / Rust 四侧同一套判据，
照抄 `:3100` 去连开发服会 `ERR_CONNECTION_REFUSED`。两条链的口径见 launch-and-build §1.1
与 `docs/reference-facts.md` 的 `dev.port` / `dev.port.derived` 两行。本地 ComfyUI `:{{comfyui.port}}`。

---

## 2. 架构规范

### 2.1 目录结构约定

```
src/
├── app/            # Next.js App Router 路由层（页面/路由处理器，不写业务逻辑）
├── components/     # React 组件层
│   └── studio/     # 画布/工作流/项目编辑相关（本项目核心域）
│       ├── project-canvas/   # 项目画布节点组件
│       └── ui/               # 通用 UI 组件
├── config/         # 常量与静态配置
├── lib/            # 纯工具函数（无 React、无服务端依赖）
├── server/         # 服务端逻辑（db 客户端、repository、服务）
├── styles/         # 全局样式
└── trpc/           # tRPC router 定义（router 聚合、context）
```

**分层职责（单向依赖，禁止反向）**：

```
app（路由） → components（UI） → trpc（API 调用）
server（数据/业务） ← trpc（router 实现）
lib（纯函数） ← 任意层
```

### 2.2 tRPC router 组织

- 每个业务域一个独立 router 文件，在 `src/trpc` 聚合导出 root router。
- **受保护 procedure**：凡涉及用户数据的查询/变更，必须使用接入 better-auth session 的受保护 procedure，禁止裸 public procedure 暴露私有数据。
- 所有 procedure 入参必须用 zod 定义 schema 并在 `input()` 中声明，禁止手写 `any` 解析。
- 返回类型由 `output()` / 推断得出，禁止 `as any` 逃逸类型检查。

### 2.3 数据层规范（Drizzle）

**唯一出处**：[1.10 数据层规范](01-架构与状态管理.md)（表定义、索引、禁用 N+1、列形态、
敏感字段、唯一键与并发写，全部在那节）。这里只留一句总纲：**表定义只在 `src/server/db/schema.ts`，
库结构同步走 `pnpm db:push`**（语义见 [launch-and-build.md](launch-and-build.md) §9.1）。

### 2.4 better-auth 会话

**唯一出处**：[1.9 认证与会话](01-架构与状态管理.md)（受保护 procedure、origin 策略、
`trustedOrigins`、禁止组件直读服务端 session）。这里只留一句总纲：**凡涉及用户数据的
查询/变更必须走接入 better-auth session 的受保护 procedure，禁止裸 public procedure**；
登录 / 注册 / 退出走 better-auth 标准流程，禁止自建凭据存储。

---

## 3. 命名规范

核心硬约束（变量级细则与文件命名约定见 [12 §12.6](12-代码组织与文件结构.md)，不在这里重抄）：

| 对象      | 规范                                                            | 反例                |
| --------- | --------------------------------------------------------------- | ------------------- |
| 文件      | kebab-case；域前缀按语义演进（`workflow-*` 取代 `wf-*`）        | `wfNode.tsx`        |
| 组件      | PascalCase；文件与导出组件同名                                  | `workflowNode`      |
| 变量/函数 | camelCase，禁止单字母变量（循环索引除外）                       | `let x = ...`       |
| 常量      | UPPER_SNAKE_CASE，模块级                                        | `const maxZoom`     |
| CSS 类    | kebab-case，Tailwind 原子类优先                                 | `camelCaseClass`    |
| 领域术语  | 统一术语表（workflow/project-canvas/studio 等），禁止混用近义词 | updream/canvas 混用 |

**统一术语表**：领域词汇的唯一所指与代码落点见 [术语表](../glossary.md)——尤其「三种画布」（项目画布 / 工作流编辑器画布 / 旧流程画布）与 `节点`/`运行`/`项目` 这类一词多指的词，写文档/注释/Issue 时必须带限定词。新增域概念时同步登记术语表。

**验收**：`tsc --noEmit` 零错误 + 命名审计无高危项。

---

## 4. 代码风格规范

### 4.1 TypeScript

- 开启 strict 全部检查；`tsc --noEmit` 必须零错误。
- 禁止 `any`（确需时用 `unknown` + 窄化）；禁止 `@ts-ignore` / `@ts-expect-error` 无注释。
- 类型定义就近放置；跨文件共享类型放 `types` 或组件文件导出。
- 解构 props 时显式声明类型，禁止隐式 any。

### 4.2 React 组件模式

**唯一出处**：[04 组件设计](04-组件设计.md)（单一职责、数组驱动、事件隔离、props、memo）；
状态归属见 [1.1](01-架构与状态管理.md)，画布渲染规则见 [02 §2.11](02-性能规范.md)。
这里只留两条**硬约束**：

- 视图层（`src/components/**`、`src/app/**`，Route Handler `src/app/api/**` 除外）**禁止新写 IO**：
  `fetch(`、`vanillaApi.*`、tRPC hook 一律不许，逻辑进 `<feature>/hooks/`、网络层进
  `src/lib/<domain>-client.ts`。护栏（硬闸）与四层范式见 [17 章](17-UI与逻辑分离.md)
  与 [16.2.1](16-shadcn-ui与表单校验.md)。存量已归零，新写一处当场判红。
- zustand store 订阅必须按需选字段：`useStore((s) => s.xxx)`，禁止无选择器订阅整个 store。

### 4.3 样式

- 优先 Tailwind 原子类；复杂组件用 `cn()` 合并。
- 颜色/圆角/阴影从设计 tokens 取值，禁止散落魔法值（画布节点色表收敛为模块级 Map）。
- 全局样式只在样式目录（`src/` 下的 `styles`）与 `globals.css` 中维护。

### 4.4 UI/UX 生产级规范

**唯一出处**：Design Token 与类名写法 → [03 §3.2](03-样式与-tailwind.md) 与
[03 §3.6](03-样式与-tailwind.md)；a11y → [06 章](06-无障碍访问-a11y.md)；
动画 → [03 §3.17](03-样式与-tailwind.md)（面板显隐那一处特例见下面第二条）；
`"use client"` 边界 → [09 §9.1](09-路由与导航.md)。这里只留三条总纲：

- **颜色 / 尺寸 / 圆角 / 阴影一律走设计 token**，禁止在组件里写死十六进制或像素值。
- **面板显隐走 CSS transition 宽度过渡**（`transition-all + w-(--panel-right-width)`，
  已落地的面板级例外；元素级动画仍只动 `transform` / `opacity`）——这是本仓唯一成文特例，
  新增类似过渡须注释引用它。
- 字体：Latin 走 `next/font/google` 导出 CSS 变量，CJK 用系统回退栈，禁止组件内联
  `style={{ fontFamily }}`；`cn()` 单一入口是 `src/lib/utils.ts`（只 re-export，不加第二个
  工具函数），调用方 `className` 放最后。

### 4.5 文案与注释

**唯一出处**：[12 §12.4](12-代码组织与文件结构.md)（注释只写当前代码的 Why、
禁历史流水、中文注释与纯 ASCII 例外）。这里只留总纲：**面向用户的文案一律中文**；
注释解释「为什么」不解释「是什么」；性能 / 兼容性决策必须写注释说明动机。

### 4.6 React 19 严格模式 lint 实践

**唯一出处**：[02 §2.4](02-性能规范.md)（渲染期 setState 的两种规范写法）与
[08 §8.6](08-异步与副作用.md)（`set-state-in-effect`）。这里只留一句总纲：
**lint 零错误零警告**（`--deny-warnings`），禁止用文件级 disable 掩盖
`set-state-in-effect` 违规 —— 逐处改成规范写法；lint 修复与功能改动分开提交。

### 4.7 解决问题先看外部生态（ISSUE #5151）

动手解决一个问题（尤其做新功能、换实现路线）之前，先到 GitHub / 同类开源项目 / 上游文档
搜一圈：有没有现成的、或比我们更优的方案、思路、库或数据。有值得采用或借鉴的（哪怕只是
思路，如更优的生成视频流程、角色一致性控制、动作库组织方式），**先立单评估**（收益 / 代价 /
怎么接，§13.10.9），再决定采用、借鉴或不采用及理由；不在代码里默默从零重造。
这是 §12.18「复用优先」向外延伸的前一跳，细则见 [12.18.1](code-org-reuse-and-entrypoints.md#12181-先向外看一眼外部生态调研与提单评估)。

---

## 5. Git 工作流

### 5.1 提交信息规范（Conventional Commits）

```
<type>(<scope>): <subject>

<body 说明动机与关键决策>
```

| type     | 场景                |
| -------- | ------------------- |
| feat     | 新功能              |
| perf     | 性能优化            |
| refactor | 重构（行为不变）    |
| fix      | 缺陷修复            |
| chore    | 构建/脚本/依赖/杂项 |
| docs     | 文档                |
| test     | 测试                |

**硬性要求**：

- 一个提交只做一件事；多语义改动**分提交**落库。
- 提交前甄别无关文件（`temp/`、`python-venv/`、调试 html、临时脚本）移出暂存。
- 相关配套文件（文档、辅助脚本）与代码改动同提交或紧随提交。

### 5.2 Windows + git-lfs 环境提交

本机全局 gitconfig 配置了 `filter.lfs.process`，直接 `git add` 会挂起超时。**必须使用绕过参数**：

```powershell
git -c core.autocrlf=false -c filter.lfs.process= -c filter.lfs.clean= -c filter.lfs.smudge= -c filter.lfs.required=false add <path>
git -c core.autocrlf=false -c filter.lfs.process= -c filter.lfs.clean= -c filter.lfs.smudge= -c filter.lfs.required=false commit -m "..."
```

遇 `index.lock` 残留：先 `Remove-Item .git\index.lock -Force` 再重试。

### 5.3 分支与合并

- 主分支 `master` 保持可构建、可运行。
- 大改动先建特性分支（`feat/<描述>` / `perf/<描述>`），验证通过后合回。
- 提交前自检清单：`tsc --noEmit` ✓ → `pnpm lint` ✓ → 相关测试 ✓ → `next build`（涉及构建链时）✓。

### 5.4 CHANGELOG 记录规范

仓库根目录 `CHANGELOG.md` 记录**两次发布之间用户可感知的差异**（Keep a Changelog + SemVer）。

- **该记**：破坏性变更（必须附迁移方式）、新增用户可见功能、行为变更（默认值 / UI 形态 /
  交互路径变化，即使不是缺陷）、影响升级或数据迁移的修复。
- **不该记**：内部重构、类型 / lint 清理、注释与文档修订、测试补充 —— 这些归 `git log`。
- **时机**：PR 合入前随代码一起改；**禁止发版前集中补写**（必然漏项失真）。
- **载体（避免冲突）**：条目写进 `changelog.d/<issue号>-<slug>.md` 碎片（一件变更一个文件），
  发版/整理时由 `node scripts/docs/merge-changelog-fragments.mjs` 并入 `CHANGELOG.md`。
  **不要直接改 `CHANGELOG.md`** —— 它是全仓库唯一人人都改同一处的地方，
  并行分支必然冲突（ISSUE #408）。

三层分工，三者不互相抄：注释写**当前代码的 Why**，commit message 写**这一次改了什么**，
CHANGELOG 写**对外差异**。完整细则见
[文档集 13.10](changelog-and-issue-workflow.md#1310-changelog-记录规范)。

---

## 6. 性能规范

### 6.1 画布性能模式

**唯一出处**：[02 §2.11](02-性能规范.md)（视口裁剪、节点 memo、订阅收敛、边惰性化、
颜色表、模块级常量，以及那条「不要按节点数设渲染门槛」的实测）。画布是本项目最重渲染区域，
改动画布组件前先读那一节。

### 6.2 列表与数据

**唯一出处**：[02 章](02-性能规范.md)（长列表虚拟化、列表项 memo、派生计算进 `useMemo`、
不在 render 里内联大对象）。总纲一句：**长列表必须虚拟化或分页，列表项 `React.memo`**。

### 6.3 构建与缓存

- 指纹策略：清缓存仅依据构建配置（`next.config.js`/`tsconfig.json`/`package.json`/`pnpm-lock.yaml`），**禁止纳入源码目录 hash**——Turbopack 增量编译 + HMR 已处理源码改动，清缓存会导致每次改代码全量重编译慢 30~60s。
- 启动脚本统一走 `scripts/dev-launcher.ps1`（Job 对象管理进程树、按端口精准清理残留、日志落项目根目录 `log/`：本次运行写入 `log/dev-launcher.log`，完整追加到 `log/dev-launcher-YYYY-MM-DD.log`）。

### 6.4 优化点归档（强制）

**任何代码审查/优化过程中发现的可复用改进模式，必须整理进规范后再提交代码**（归档格式：
模式名 + 适用场景 + 落地方案）。**归档的落点是 [13 §13.9](13-提交与-code-review.md)**
（已沉淀模式表在那里，本节不再抄第二份），并同时遵守：

**升级依赖前**：先 grep 全库 API 使用点评估破坏性变更（如 zod 4 把 `z.string().url()` 等 format 方法**降级为 `@deprecated` 别名**（未移除，故编译器不报——须按上游类型声明的 `@deprecated` 注释主动扫；替代写法是顶层 `z.url()` / `z.email()` / `z.uuid()`）、`z.record` 改双参、`.default({})` 类型收窄；zustand 5 迁移 `zustand/react/shallow`），改完必须 `tsc --noEmit` 零错误。

---

## 7. 测试与质量规范

**唯一出处**：[11 测试与可观测性](11-测试与可观测性.md)（分层、行为测试优先、覆盖率）与
[13 §13.5](13-提交与-code-review.md)（门禁清单与档位）。这里只留总纲：

- 提交门槛最低要求：`pnpm typecheck` 零错误 + 相关单测通过；`pnpm lint` 零错误零警告
  （命令表与权威值以 `package.json` 的 scripts 为准，[15.4](15-附录.md) 是速查）。
- **改行为必须同批补测试**（新能力带新用例、修缺陷带复现用例、改行为同批改断言）。
- **格式化与行为改动分两次提交**（`scripts/gates/check-reformat-only.cjs`）。

---

## 8. 安全规范

- **凭据零写入**：`.env`/API Key/Token 一律不入库；`server-only` 模块禁止被客户端导入。
- **输入校验**：所有 tRPC 入参 zod 校验；文件上传/URL 等外部输入做白名单校验。
- **会话**：受保护路由/API 必须校验 better-auth 会话；敏感操作（删除、支付、配置变更）二次确认。
- **依赖审计**：定期 `pnpm audit`；高危漏洞升级不拖延。
- 详细基线参考《OWASP-2025-审计报告》。

---

## 9. 文档规范

- **文档地图与每份文档的强制级别**：[docs/README.md](../README.md)（唯一导航入口）。
- **同一件事只有一处正文**：本规范与 standards 文档集重复的主题，以对应的 standards 章为准，
  另一处改指过去；不再约定「两处同步」。
- 代码行为变更必须同步相关文档；文档与代码同提交。长文档用目录 + 表格 + 示例。
- 文档里的值类 / 路径类引用由 `pnpm doc:check` 按 `docs/reference-facts.md` 登记表核对；
  新增规范文档要登记进 `SCOPED_DOCS` 或写进豁免名单。

---

## 10. 构建与发布规范

### 10.1 Web 构建

```bash
pnpm install        # postinstall 接上 git hooks（scripts/install-git-hooks.mjs）
pnpm dev            # 开发（Turbopack；端口由 scripts/app-port.mjs 按检出推导，不固定）
pnpm build && pnpm start   # 生产预览
```

### 10.2 Tauri 桌面打包

- 版本迭代：`pnpm tauri build --config src-tauri/tauri.updater-off.conf.json`（本机没有更新签名私钥时带这把旗标，否则打完包停在「Error A public key has been found, but no private key」退 1；首次需验证 WebView2 环境）。
- 打包前必须：`tsc --noEmit` ✓ + `next build` ✓ + 版本号同步。
- `src-tauri/static/scripts/` 是**构建产物**（`.gitignore` 忽略，只随装配生成）。启动编排器与它的运行期依赖由 `scripts/build-desktop.mjs`（第 2.1 步）**自动同步**进去，`tools/build/*.ps1` 与 `tools/scripts/rebuild-static.ps1` 都只是它的入口（清单与 `scripts/standalone-private-inputs.mjs` 的 `RUNTIME_SCRIPTS` 同源，缺一份在装配时直接失败）——**不需要手工拷贝**。旧口径「修改 `scripts/dev-launcher.ps1` 后必须手动同步」已随自动同步作废（那条纪律的失效形态是静默的：漏拷的表现只是桌包里「双击没反应」）。

### 10.3 发布检查清单

1. 类型/Lint/单测/生产构建全绿；
2. 敏感信息（.env、密钥）未入库；
3. 无关文件未混入提交；
4. 变更文档已同步；
5. `CHANGELOG.md` 的 `[Unreleased]` 条目已归入本次版本段落（见 §5.4）。

---

_本文档随项目演进持续维护；任何与既有规范的冲突以本文档最新版本为准。_
