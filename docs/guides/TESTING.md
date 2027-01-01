# Comfy-APP-T3 测试与文档

> 测试分层:纯函数/store 用 node 环境,组件渲染走 DOM 档的默认 happy-dom(jsdom 只是逐文件例外);断言基于实现语义,
> 禁止为"让测试通过"而弱化断言。
>
> **本文件刻意不放「哪个文件有多少用例」那类清单** —— 它每次提交都会烂一行，而读者据此
> 得出的结论比没有结论更糟。要数就现数（下面「怎么数覆盖」给的就是命令）。

## 快速开始

```bash
pnpm test               # 默认快速层：unit + integration（不含 gate/CI 测试；＃7913）
pnpm test:unit          # 只跑 unit 层
pnpm test:integration   # 只跑 integration 层（tRPC / SQLite / 文件系统 / API）
pnpm test:gates         # 只跑 gate 层（scripts/ci、scripts/gates、ship、文档/配置校验）
pnpm test:full          # 全量单测（含 gate 层；排除已知基线失败文件）
pnpm test:coverage      # 全量 + v8 覆盖率与棘轮门槛
pnpm check:all          # 一键完整门禁：typecheck / oxlint 零警告 / oxfmt 格式 / 全量+覆盖率
pnpm verify:changed     # 本地可信增量入口：改动面上的 format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例
pnpm typecheck          # tsc --noEmit
pnpm test:file <文件>   # 只跑指定文件（跨平台入口，见 tools/start/run-tests.ps1）
pnpm test:budget        # 测试规模 / 慢用例盘点（只读，规范 §11.31）
pnpm test:e2e           # Playwright 全量 E2E，跑绿即记「每天首次」账
pnpm run build          # 产物级护栏（build + 剥私有输入 + 数产物 + 冒烟，跑绿即记）
```

- **别默认用 `--no-file-parallelism` 跑全量**：串行要 2~3 小时。它的正确用途是给一条红
  **定性**（串行也红才是真红，见规范 §11.13）。
- **要跑一次全量，优先派 GA**（每日档 `.github/workflows/daily.yml`）：
  `node scripts/ci/ci-ga-dispatch.mjs --preset unit [--sha <sha>]` 落到 GA 的
  `oneshot-unit.yml`（`--sha` 可指某张 PR 的 head），或不赶时间就等定时的
  `每日单元测试` 那一跑——两跳与本地跑的是**同一份判据**，本机不必付整面墙钟。
  本地 `pnpm test` / `pnpm run test:coverage` 仍是合法入口（跑绿照记新鲜度账），
  常规用途收窄为改完代码的快速自检、与红的隔离复跑定性。
- 提交时不必手动跑这些：`.githooks/pre-commit` 默认只跑 **D0 形态前置档**（组 0 分支守卫 +
  这次提交自身的形态判据），A(tsc) / B(oxlint) / D(静态判据) 要 `COMFY_HEAVY_GATES=1` 才在本地跑；
  D0 整组受总时长预算约束（`node scripts/gates/precommit-timing.mjs --d0-budget`，超出退 1 / 没读数退 2）；
  **受影响用例**（固定守护清单 + 沿静态 import 图解析出的那一层）由平台执行，并已并入每日全量单测
  （增量面是全量子集，规范 13 §13.5.25）。本地要一个可信结论就 `pnpm verify:changed`
  （format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例各档），要全量才 `pnpm test` / `pnpm check:all`。

### 分层运行（＃7913）

测试按**成本与目的**拆成三层，默认 `pnpm test` 只跑 `unit + integration`，gate/CI 脚本测试
不再挤占日常反馈环：

| 命令                                    | 层                 | 范围                                                     |
| --------------------------------------- | ------------------ | -------------------------------------------------------- |
| `pnpm test`                             | unit + integration | 默认快速反馈（配置 `vitest.fast.config.ts`）             |
| `pnpm test:unit`                        | unit               | 纯函数、hooks、组件行为                                  |
| `pnpm test:integration`                 | integration        | tRPC router、临时 SQLite、文件系统、API 路由             |
| `pnpm test:gates`                       | gate               | `scripts/ci`、`scripts/gates`、`ship`、文档/配置校验脚本 |
| `pnpm test:e2e`                         | e2e                | Playwright 关键用户流程                                  |
| `pnpm test:coverage` / `pnpm test:full` | 全量               | 含 gate 层的完整套件                                     |

分层归属由 `scripts/affected-tests/test-layers.mjs` 统一判定（`tests/` 下引用 `scripts/**`
或门禁/CI/ship 目录的用例归 gate；`tests/integration/**`、`*.integration.test.*`、
`src/server/**`、`src/app/api/**` 等归 integration；其余归 unit），配置文件只负责把各层
拆成 node / happy-dom 两档；判据见 `tests/test-layers.test.ts`。

### 统一测试脚手架 `tests/harness`

新用例优先从 `tests/harness` 取公共夹具（完整职责边界见规范 §11.29）：

- `createTestDb()`：临时内存 SQLite + `seed` 工厂 + `reset()` / `dispose()`；
- `getTestDb()` / 各 `seed*`：数据面实现已迁入 `tests/harness/test-db*.ts`，从 harness 转出；
- `createCaller(options)`：统一 tRPC ctx / 身份，走真实主路由；
- `createTempRepo(options)`：临时文件树 / 可选 git 仓库，结束 `dispose()`（`defineGateRepo` 复用同一内核）；
- `renderFeature(ui, options)`：真实 QueryClient + tRPC 管线，默认包 `ToastProvider`；
- `createFeatureServer(router)` / `setupTrpcServer(router)` / `forwardForTest(...)`：MSW 生命周期与请求转发；
- `createTestQueryClient()` / `createTestTRPC()` / `testTrpcEndpoint()`：前端集成用例的 QueryClient 与测试 router 基建；
- `createFakeComfy()` / `createFakeClock()` / `createFakeIds()`：外部边界 fake；
- `test` / `expect`：Vitest `test.extend` fixture（`fakeClock`、`fakeIds`、`tempRepo`、`renderFeature`，自动收尾）。

原有 `tests/helpers/**` 专项夹具继续保留；两者职责不重叠。

#### 旧入口 → harness 对照表

| 旧入口（`tests/helpers/**`，已 `@deprecated`）               | harness 入口（`tests/harness`）                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `helpers/test-db` 的 `createTestDb()`                        | `createTestDb()`（返回 `{ db, reset, dispose, seed }`，收尾显式）                                              |
| `helpers/test-db` 的 `getTestDb()` / `seed*` / `Row`         | 同名导出由 harness 转出；新用例优先 `createCaller()` 拿 caller + `ctx.seed.*` 造数据                           |
| `helpers/render-with-providers` 的 `renderWithProviders`     | `renderFeature(ui, options)`（默认包 `ToastProvider`，`toast: false` 关）                                      |
| `helpers/render-with-providers` 的 `createTestQueryClient`   | 同名导出由 harness 转出（实现 `tests/harness/render-with-providers.tsx`）                                      |
| `helpers/trpc-msw` 的 `setupTrpcServer` / `forwardForTest`   | 同名导出由 harness 转出（实现 `tests/harness/trpc-msw.ts`）；要起停 / 重置句柄用 `createFeatureServer(router)` |
| `helpers/test-trpc` 的 `createTestTRPC` / `testTrpcEndpoint` | 同名导出由 harness 转出（实现 `tests/harness/test-trpc.ts`）                                                   |

#### 分批迁移清单（引用只减不增）

| 批  | 面                                                                               | 状态                                                                                           |
| --- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | 前端渲染 / MSW / 测试 router（`render-with-providers`、`trpc-msw`、`test-trpc`） | 已完成：实现迁入 `tests/harness`，旧文件只剩 `@deprecated` 转发；业务用例 0 引用               |
| 2   | 新建 `tests/**` 用例的内存库引用                                                 | 已迁完：新文件不得再引 `helpers/test-db`（准入已拦）                                           |
| 3   | `src/**` 伙伴测试与 `tests/**` 存量内存库引用                                    | 已迁完：业务用例 0 引用，统一从 `tests/harness` 取                                             |
| 4   | `tests/helpers/test-db` 的数据面并入 harness                                     | 已完成：实现拆在 `tests/harness/test-db-{schema,state,seed}.ts`，旧文件只留 `@deprecated` 转发 |

准入约束：`scripts/gates/check-legacy-test-helpers.cjs --staged` 挂在 pre-commit D0，
逐份文件比暂存索引与 HEAD 里引用这四份旧入口的站点数 —— 任一文件计数变大、或新文件带引用进来即阻断；
挪行 / 格式化 / 删存量不误报；豁免只覆盖 harness 与 `tests/helpers/**` 下的实现文件，测试文件不豁免。
`node scripts/gates/check-legacy-test-helpers.cjs --report` 快速盘点存量与 `tests/harness` 采用量。
`tests/harness/dependency-direction.test.ts` 是同一件事的结构面：harness 不得 import 已迁走的那四份旧入口，
且对 `tests/helpers/**` 的依赖只能落在登记在册的共享专项夹具（`trpc`、`git-sandbox-env`）上。

### 测试替身边界

测试只替外部边界（网络 / 时间 / 随机 / 文件 / 子进程 / 数据库 / 日志 / 鉴权等基础设施），
不要新增业务模块整模块 `vi.mock`：用参数注入 / 工厂 / adapter 传 fake，真实数据层用 `createTestDb()`，
前端数据态走 MSW + 真实 tRPC 管线。新增业务模块 mock 会被 pre-commit 的
`scripts/gates/check-test-boundary-mocks.cjs --staged` 阻断（口径见规范 §11.30）；
`node scripts/gates/check-test-boundary-mocks.cjs --report` 可看存量趋势。

### 测试维护预算与 flaky 治理

- 测试文件目标 ≤ 300 行；>500 行的存量文件受改动收缩棘轮约束（改动时不得增长），测试文件不做 900 行硬闸阻断。>900 行只作为超大存量观察线（`pnpm test:budget` 的 `overLarge`），不设白名单豁免：按只减不增治理，触及即优先按行为主题拆出，新增用例落到 ≤500 行的新文件或拆分后的文件，不要再塞新断言。
- 单条用例目标 < 1 秒；慢用例必须写明慢的原因并优先注入边界 fake，不靠抬高 `testTimeout` / 临时乘数。
- 默认 `pnpm test` 不跑长时间真实子进程 / 全仓扫描；脚本 / 门禁类用例归 `pnpm test:gates`。
- flaky：隔离复跑定性 → 限时修复 → 到期删除，不允许永久 `.skip` 或无限放大超时；完整口径见规范 §11.31。
- 现量：`pnpm test:budget --top 20`；慢用例 `pnpm test:budget --slow <vitest-json>`（只读、恒退 0）。盘点面含 `e2e/` 的 Playwright spec（单列 `e2e` 层），与「用例体无断言」扫描同一份文件全集。

### 受影响面扇出预算（§11.32）

- `pnpm test:affected` 每次先打一行扇出摘要（受影响 N 份 / 全量 M 份、`mode`、最大一刀是谁）；
  `pnpm test:affected --report` 打全景：按文件归因、全库扇出热点 Top、`mode=all/wide` 触发记录、
  本地止损出口。「为什么这次要跑七百份」从此有一处默认可见的答案（判据口径见规范 §11.32）。
- 两条线随全量用例数现算：**热点线** = 全量 ≥ 33%、**近全量线** = 全量 ≥ 50%。上线的文件必须逐条
  登记理由（`scripts/affected-tests/.affected-fanout-hotspots.json`，双向对账由
  `tests/affected-fanout-budget.test.ts` 判）。
- 改到热点文件（例如 `src/lib/is-record.ts` — 单独改它要跑全量的一半以上）时**本机别跑整格**：
  只点名跑你要定向的那几份 `pnpm exec vitest run --no-file-parallelism <文件…>`；受影响格由平台 PR 跑。

## 单元测试（Vitest）

> CI 配置文件（`.cnb.yml` / `.github/workflows`）有独立的真解析器校验：
> 改了它们后跑 `pnpm check:ci-yaml`（判据在 `tests/ci-yaml-parse.test.ts`；同一次检查也会拒绝
> `.cnb.yml` 活动配置里的本机用户目录路径与 `GIT_SSL_NO_VERIFY=true`）。

### 配置

- 配置文件：`vitest.config.ts`；扫描面 `src/**/*.test.{ts,tsx}` 与 `tests/**/*.test.{ts,tsx}`
- 默认环境：node（纯函数/store，不依赖 DOM）
- **环境档：`projects` 按目录声明两档（node / DOM），DOM 档默认 `happy-dom`**。
  三种落点：
  - **纯逻辑** → node 档（什么都不用写）；
  - **大多数组件 / hooks / RTL** → DOM 档的缺省 `happy-dom`（什么都不用写）；
  - **少数依赖 jsdom 特有行为的文件** → 在那份文件的**头一行**写
    `// @vitest-environment jsdom`（文件头**优先级更高**，只决定自己那一份）。

  ⚠️ 「jsdom 例外」**不是随手加一行**：那意味着这份用例要付 jsdom 的钱，
  所以每份的头里都写明了具体是哪一条 API / 哪一个行为在 happy-dom 下不同
  （`Node.prototype.nodeName` 空串桩 / CSSOM 不认 `color-mix()` /
  `clientWidth` 不可 spy / `getAnimations()` 不推进时钟）。份数不抄在这里（抄一次就过时一次），
  清单跑 `node scripts/gates/check-test-environment.cjs --report` 会打出来。
  ⚠️ 这里曾经写着「为什么不用 `projects` 分档 …… 维持」—— 那是**上一轮的结论，
  已被采纳的那次改动推翻**：分档做了，但**没有**按目录一刀切（那会把 260 份
  node 用例误升进 DOM 档，而 DOM 档下跑纯逻辑不报错、只是变慢，是静默的那一侧）。
  保留文件头正是「不按目录一刀切」那一半。完整账（147 份冗余头已删、
  静默失效的 glob 两条、`check-test-environment.cjs` 的判据、
  两个实现的三族差异与实测收益）见规范 §11.17 / §11.17.2.1。

- **两个 project 共用的那几项写在根 `test` 上，由 inline project 默认继承**
  （`setupFiles` 漏了就是整仓 `toBeInTheDocument` 全变 `Invalid Chai property`）——
  vitest 5 的 inline project 默认继承本文件 `test` 这一层，`extends: false` 才是关掉它的
  开关。**不要**再把共享项复制成两份 spread；口径、负对照与验收手法见规范 §11.17.3，
  判据是 `tests/test-config-inheritance.test.ts`。
- 路径别名：`@/*`、`~/*` → `src/*`；`server-only` 在测试里换成空实现
  （`tests/stubs/server-only.ts`，构建期的硬约束不受影响）
- 测试文件与源码同目录，命名 `*.test.ts(x)`
- `globals: false`：显式 `import { describe, it, expect } from "vitest"`；
  RTL 不自动 cleanup，组件测试需 `afterEach(cleanup)`
- **超时与并发按实测给，不是默认值**：`testTimeout: 30_000` / `hookTimeout: 45_000` /
  `maxWorkers: 8`。来由与三档对照表在规范 §11.13；重头用例（如日志面板那两条）另有
  文件级预算，注释里写了实测出处 —— 慢到贴预算时该优化用例，别再抬数

### 测试栈与配方

| 层            | 工具                                                                           | 要点                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 纯函数        | vitest                                                                         | 正常路径 + 边界 + 非法输入；文件名中文描述行为                                                                                                                                                                                                                         |
| Zustand store | vitest                                                                         | 每用例前重置状态（`setState` 初始值或 reset）；派生字段必须通过 action 触发（直接 setState 不会重算）                                                                                                                                                                  |
| 组件渲染      | @testing-library/react + happy-dom（jsdom 逐文件例外）                         | `getByRole`/`getByText` 优先；交互用 `userEvent`；jest-dom 匹配器已在 `tests/setup.ts` 全局注册                                                                                                                                                                        |
| hooks         | renderHook（@testing-library/react）                                           | ReactFlow 等有 Provider 依赖的包对应 Provider（`tests/helpers/react-flow.tsx`），否则跳过该分支并注明                                                                                                                                                                  |
| 前端集成      | `tests/harness` 的 `renderFeature` / `createFeatureServer` / `setupTrpcServer` | useQuery/useMutation 走**真实 tRPC 管线**（MSW 在网络层拦并转发到 `tests/harness/test-trpc.ts` 现造的 router），必测 loading / error / 缓存失效 / 乐观更新（规范 §11.3）                                                                                               |
| 数据访问层    | `tests/harness` 的 `createTestDb()`（实现位于 `tests/harness/test-db*.ts`）    | 内存 SQLite + **真 Drizzle**，不 mock —— 这层的正确性全在「SQL 怎么写」上                                                                                                                                                                                              |
| API 路由      | vitest（node 环境）                                                            | `vi.mock` 掉依赖（鉴权 / lifecycle / fs / db）后 `await import("./route")` 取 `GET`/`POST`，断**状态码 + 信封形状**；闸门类（路径包含、NUL、扩展名白名单、三态契约）逐条反向验 —— 只测正常路径等于没测。给这些文件设覆盖率门槛时 `[...path]` 这类动态段要转义（§11.7） |
| Tauri 壳冒烟  | tauri-driver / Playwright WebView（Windows），或脚本层冒烟                     | 只测壳级能力：启动、custom-protocol、崩溃兜底/进程树清理、日志出口；业务/画布/数据流去 Web 层测（见规范 §11.10）。改动 src-tauri 需 `cargo build --release --features custom-protocol` 重编后跑                                                                        |

### 怎么数覆盖（不留会烂的清单）

```bash
find src tests -name "*.test.ts" -o -name "*.test.tsx" | wc -l   # 测试文件数
pnpm test 2>&1 | tail -3                                          # Test Files / Tests 两行
```

报数时必须说清是哪一种绿 —— 产物级探针只在存在 `.next/standalone` 的检出上执行，
没构建过的检出上它整块自行跳过。每一处这种「条件性暗掉」的站点都登记在
`tests/conditional-skip-registry.test.ts`（档位 `env` / `platform` / `artifact` / `manual`

- 理由 + 站点数，进提交前的固定守护清单）。

**结构性缺口不藏在心里，记在台账**：`docs/guides/PRODUCTION-GAPS.md` 的 E 系列与 P1 段
（例如 `src/app` 下 page/route/layout 的目录级零测试、挂载在 `appRouter` 上的
procedure 有没有执行者**与**消费方（这两条已由 `tests/trpc-surface-executors.test.ts` 接管，见下）、
覆盖率回退要补的五个文件）。往这里抄一份数字只会漂移两次。

### 新增测试指引

- 纯函数模块（lib 层、utils）优先补 `*.test.ts`；跨模块通用能力先补进地基再 import（§12.18）
- 组件测试范例：`AgentPanel.test.tsx`（轻量交互）、`SubgraphHeader.test.tsx`（真实 Provider 包装）
- 断言基于实现语义编写，禁止为"让测试通过"而弱化断言
- 新目录要同时登记两处：`scripts/gates/check-file-structure.cjs` 的 `DOMAINS`（R14）与
  `vitest.config.ts` 的覆盖率门槛（§18.6 / §12.5.3）

### 组件测试（@testing-library/react）

- 依赖已装：`@testing-library/react` / `user-event` / `jest-dom`（匹配器在 `tests/setup.ts` 全局注册）
- vitest 是 `globals: false`，RTL 不会自动 cleanup——测试文件里手动 `afterEach(cleanup)`
- 交互用 `userEvent.click`（比 `fireEvent` 更接近真实事件序列）
- jsdom 未实现的 Web API（clipboard、HTMLMediaElement.play）用 `vi.fn` 桩替换
- 写日志类用例给**自己的临时目录**，别让 `pnpm test` 往仓库 `log/` 写字

## 覆盖率策略（棘轮制）

`pnpm test:coverage` 跑 v8 覆盖率，并对 `vitest.config.ts` 里**逐路径登记**的门槛判失败
（收集面 `scripts/gates/coverage/include.mjs`、门槛表 `scripts/gates/coverage/thresholds-layered.mjs`，
按目录或按出口文件两种粒度）。**条数不抄在这里** —— 抄一次就烂一次：要数就现数，两个模块各导出
一份，`node --input-type=module` 直接读它们的长度即可。

**口径三条**（规范 §18.6 / §11.7）：

1. 门槛取**实测值**，不设理想值 —— 设高了让无关提交变红，设低了等于没设
   （旧口径那句「向下取整到 5 的倍数」已撤：现值如 `src/lib/core/**` 的 98/97/96/90 就不是
   5 的倍数。**任何数字都以 `vitest.config.ts` 为准**，复算入口见规范 §18.6，别在文档里抄数）；
2. 之后**只升不降**；确实因改动下降的，要在配置注释里写清旧值与原因（有一批就是这么记的）；
3. 新增 `ui/` 出口门槛时**两处同批改**：`coverage.include` + `thresholds`。只写门槛不进
   `include`，那条门槛会**静默失效**（报告里查无此文件，实测踩过）。

**判定的档位**：覆盖率只在**全量**这一档判。单文件跑 `--coverage` 会把其余路径按 0% 汇总、
`thresholds` 每条都刷红 —— 所以它不在 `pre-commit` 的增量测试层里，只在 `pnpm check:all`
（其 test 门带 `--coverage`）与手动 `pnpm test:coverage`。另有一条防静默的开关：
`coverage.reportOnFailure` —— v8 默认在任何用例失败时清掉数据、不产出报告，那样门槛是一条都不判的。

全库整体数字（总行覆盖 ~75%）只作参考，不设全局门槛。

## 视觉回归（页面级像素基线）：**这一档已撤掉**

> **仓库里没有像素基线了。** `e2e/visual/**`、`scripts/pixel-run.mjs`、基线 PNG、
> `check:visual` / `test:visual` 与它的提交门禁全部删除。理由是收益比不成立：
> 结论只在录过基线的那台机器上成立（基线名带平台，两档就得两套 PNG）、平台名担保不了
> 字体栈（同一个 `-linux` 名下缺 CJK 字体的容器差 1767 像素）、每屏的录制输入面要显式登记、
> 每次过期都要人逐张看图定性 —— 而覆盖的是一小撮代表屏。完整口径见规范
> [11 §11.8](../standards/11-测试与可观测性.md)。
>
> **「界面有没有变形」现在没有任何自动判据**，靠 review 看图。这是**有意的空白**，
> 不是漏了；也不要拿 DOM 快照去补（见下面「DOM 快照边界」）。
> 组件级那一侧仍归 Storybook（见 `guide-storybook.md`），它判的不是同一件事。

### 仍然在跑的：三档「每天首次自证」

这一层与像素无关，继续用（口径与边界见规范 §11.8）：全量 e2e / 全量单测 + 覆盖率 /
产物级护栏此前各自只有一句「按需手动跑」，而那句话没有任何东西在守。

- **全量 e2e**（`scripts/freshness/.e2e-freshness.json`）按本地日历日判「**当天的第一次提交**
  带没带一次自证」：跑 `pnpm test:e2e` 跑绿即记，或
  `node scripts/e2e/e2e-run.mjs --skip "<理由>"` 记一条豁免（占位理由被拦）。
- **全量单测 + 覆盖率**（`scripts/freshness/.full-suite-freshness.json`，`pnpm run test:coverage`
  走 `scripts/affected-tests/full-suite-run.mjs`）与**产物级护栏**（`scripts/freshness/.artifact-freshness.json`，
  `pnpm run build` 走 `scripts/build/artifact-run.mjs`）判的是「**改了就当天跑**」：
  当天提交动过它们的输入面（`src/`+`tests/` / 产物链那几个文件）就必须今天自证，
  没动过以 7 天为宽限 —— 十分钟量级的两档没必要每天都跑。
  出路三条：跑一次（跑绿即记）/ `--skip "<理由>"` / `--dirty "<理由>"`（这次改动不吃这一档）。
- 两种「不跑」互不等于（`skippedReason` vs `dirtyReason`）；「先跑后改」也放行。
  当天已有凭证 ⇒ 零输出放行；账文件还没入库时只提醒、不阻断。

### 确定性约束（防 flaky）

- 只截**钉死内容**：不碰时间戳/动画/骨架屏/DB 驱动列表；需要时用固定数据/mock。
- `playwright.config.ts` 已对截图统一关动画、隐藏光标、设 `threshold: 0.1`
  吸收抗锯齿差异。
- E2E 要真的读到库：跑之前先 `pnpm db:push`（`pnpm build` 只证明「没库也能构建」）。

### DOM 快照边界

Vitest `toMatchSnapshot` **禁止新增**用于断言整棵 DOM 结构（易碎且非像素退化）。
存量那几份结构快照（`WorkflowSubgraphNode` / `WorkflowEditorInner` / `FilmStudio`）
已按规范 §11.9 全部迁成行为断言并删除 `.snap`；页面级像素基线已整档撤掉（见上面
「视觉回归」那一节）—— 视觉有没有变形没有自动判据，靠 review 看图。

**快照本身没被禁** —— 禁的是「拿快照当 DOM 结构基线」。大块且需要人工 review 的
**真实产物**（生成物、结构清单）用 `toMatchFileSnapshot`（规范 §11.9「快照形态的选择」
与 §11.9.1），基线是一份能独立打开、能单独 diff 的真文件。

### 并发档位（`it.concurrent`）：量完决定不铺开

**默认不用并发档**（完整口径与实测矩阵见规范 §11.19）：

- **它不是免费的旋钮**：同一件事（起一个睡 300ms 的子进程）× 24 条 —— 同步
  `spawnSync` 串行 7.75s → 并发 **7.75s（零收益）**；异步 `execFile` 7.73s → **1.71s**。
  `it.concurrent` 让出的是 JS 栈，不是被阻塞的线程。本仓库门槛自测那批（58 份）用的
  正是 `execFileSync`，对它们改并发只换来新的耦合面。
- **它会踩真资源**：`tests/executor-host.test.ts` 全改并发后红 2 条，报
  `Unable to open connection to local database` —— 模块级 `tmpDirs` 被**别人的**
  `afterEach` 整个 `rmSync`，某条用例的 SQLite 临时库没了。不只是内存里的变量。
- **它与 `expect.poll` 机制互斥**：并发档里若同文件其它用例先让出事件循环，
  `expect.poll` 报 `must be called inside a test`（实测 20/20 红；两条用例次序反转
  则 0/20 红）。修法：该条改回串行 `it`，或把等待换成 `vi.waitFor`。

真要用的话，文件里必须写明隔离声明（`scripts/gates/check-test-concurrency.cjs` 在
pre-commit 强制）：

```ts
// 并发档：每条用例自建 runner，没有模块级可变状态、不共用临时目录
```

### 平台 / 宿主依赖：用 fixture 表达，不用包装函数

「这条用例依赖什么环境」写成 fixture（`tests/helpers/platform-fixtures.ts`），
平台与宿主形态是用例签名里的入参：

```ts
platformTest("同步入口在 Windows 上是 /PID …", ({ asPlatform }) => {
  asPlatform("win32");
  // …
});
```

三条要点（完整口径见规范 §11.16）：

- **能注入就不切平台** —— `process.platform` 是全局状态，只在被测代码自己读它时切。
- **不可满足的依赖显式 skip**，守卫用 fixture 模块导出的共享常量（`ON_WINDOWS`），
  不要各处散写裸表达式（`conditional-skip-registry` 按守卫文本归组计数）。
- **fixture 的收尾要有执行者**（本仓库用 `test.fails` 故意抛一条，见
  `tests/helpers/platform-fixtures.failure.test.ts`）。

## API 文档（TypeDoc 已退役）

TypeDoc 与 `docs/api` 那一族已整体删除：产物不进 git、零消费却占每日档分钟级生成自检。
需要 API 说明时直接查源码与 JSDoc，不再有对应命令与门禁。

## 已知边界（当前真实状态）

**已经有自动化**：提交前钩子默认只串行跑 **D0 形态前置档**（组 0 分支守卫 + D0 那批
「这次提交自身的形态」判据），A(tsc) / B(oxlint 零警告) / D(静态判据) 要
`COMFY_HEAVY_GATES=1` 才在本地跑，重档在平台 PR 流水线与每日档（口径见
[13 §13.5.25](../standards/13-提交与-code-review.md#13525-本地钩子档位与降档口径)）；
本地可信增量入口是 `pnpm verify:changed`（format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例各档）；
`pnpm check:all` 跑全量 + 覆盖率棘轮；平台每日那一跑的 `每日全量E2E`
（跑 e2e 全档、不带 `--grep`，条数以 `pnpm exec playwright test --list` 为准）。

**没有自动化 / 仍开放**（细节与优先级见 `docs/guides/PRODUCTION-GAPS.md`）：

- [x] **平台侧兜底已在 ISSUE #1959 补上**：`.cnb.yml` 跑在根组织自托管节点上
      （不参与核时计费，所以 #623 那条「额度用不起」的前提不再成立）。
      判据是**形态**而不是「文件在不在」（#1229 那份顶层写 `stages:` 的配置从不触发），
      见 `tests/no-platform-ci-config.test.ts` 与规范 13 §13.5。
      **仍然要保留**的：本地钩子那一层（平台侧取自源分支、且跑另一份清单），
      以及 13 §13.5.25 的按需召唤（机器判据答不了的定性）。
- [ ] **E2E 没有**「每次提交都跑」的**执行者**：在本地手动档（`pnpm test:e2e`）；
      全量 e2e 那条「每天首次自证」（上面 §「仍然在跑的：三档『每天首次自证』」那一节）
      只保证「一天至少有人跑过一次」，不等于每次提交都跑。
- [ ] **页面级视觉回归完全没有执行者**：这一档已整档撤掉（上面 §「视觉回归」那一节），
      所以「界面有没有变形」现在只由 review 看图负责 —— 不要再把它读成「有那一层兜着」。
- [ ] **Rust 壳的 `#[test]` 只在「改了 `.rs`」时被跑**：`scripts/gates/shell-gate.mjs`（pre-commit D 组）
      在暂存改动命中壳输入时跑 `cargo test`、并把硬规则 5「改了壳必须重编」变成判据 ——
      但它**不是全量执行者**：不动壳的提交永远不跑壳里那些 `#[test]`，全量仍要靠
      `cd src-tauri && cargo test` 的手上（`check:all` 里也没有这一路）。
- [ ] **API 路由与页面层仍有大片裸奔**：40 个 `route.ts` 里 15 个有同名测试（闸门第一批补了
      5 个 —— `generated/[...path]`、`debug/source`、`comfy/{stats,queue,ensure}`；第二批补了
      `custom-nodes` 的 argv 注入闸门；⑨第一刀补了 `materials` 的归属闸门；另有 `schema/*`
      两条是别线补的），剩下 25 个与 6 个 `page.tsx` 的目录级测试仍是少数（台账 P1/E3）。
      ⑦第四刀没加 `route.ts` 用例，但补了产物的**第二个入口**的判据（`src/proxy.test.ts`）：
      产物当时住在 `public/generated/` 下，而 `public/**` 由 Next 按静态文件直发、不经过
      任何 handler —— 只在 route 上加闸门时，把 URL 里的 `api/` 去掉就整条绕过
      （实测同一份图：静态形状 200、带闸形状 401）。那条旁路后来被**结构性关掉**：
      产物根搬到仓库根的 `generated/`（台账 A13），这层 proxy 只剩「让老形状的 URL 仍然
      走闸」的兼容职责。
- [x] **服务端 router 集成覆盖已收口，判据升到 procedure 粒度**：12 个 router
      （`generate` / `run` / `task` / `workflow` / `project` / `setting` /
      `film` / `train` / `model` / `llm` / `skill` / `workflowModel`）的用例都按
      **归属 / 协议 / 数值 / 枚举闸门 / 错误信封**组织，不按 procedure 顺序铺。
      最后 3 个零执行者的口（`custom-nodes` tRPC 侧 / `user` / `post`）没有被补成测试，
      而是**定性后删除** —— 给死口写用例等于把它焊死：`customNode.list` 的 `nodes` 是写死的
      `[]`（真实现在 REST `/api/custom-nodes`）还顺手回整个 settings；`post.getLatest`
      的注释自称「要求已登录」（登录流程此后已移除），而 `loginRequired` 默认 `false` 让那句话
      等于没写，且它没有 `createdById` 过滤；`user.me` 客户端从来不调（会话走 better-auth 的 `authClient`）。
      防线现在挂在**挂载动作**上：`tests/trpc-surface-executors.test.ts` 枚举 `appRouter`
      的每条 procedure，要求它出现在「import 了该 router 文件闭包」的测试里的调用形态，
      并自带四条反证（没测试 / 只 import 不调用 / 调用但没 import / 齐备）。
      同一份挂载面还判**第二个维度：消费方**（台账 E3′）—— 「测试全绿」与「有人在用」是
      两件事，只有测试在调、界面从不引用的口必须进 `ZERO_CONSUMER` 登记并写明「谁将来接它」，
      登记表还要求**双向不陈旧**（口删了登记还在 = 红，消费方接上了登记还在 = 红）并带长度棘轮。
      这一维照出来的第一批处置：`material.*` 与 `llm.complete` 是 REST 面的第二扇门，收口到
      有人走的那一侧；复算时另照出 **4 条没有落点的 `/api/*` 地址**（实测 404、界面按空态吞掉），
      判据（`tests/rest-endpoint-targets.test.ts`）与四条处置见台账 E3‴，同批已关闭。
      为什么粒度必须是 procedure 而不是 router：⑨ 三批清完后复算，剩下的两条零执行者口
      （`workflow.detailFull` / `workflow.subgraph`）**藏在一份有测试文件的 router 里** ——
      「每个 router 都有一份测试」这句话当时照样全绿。台账 A 系列几批复算证明「一个
      procedure 没有执行者」的实际含义是「它的闸门坏了没人红」，⑨第二刀更狠：
      **`train.cancel` 自 Prisma→Drizzle 迁移起每次都 500**（仓储那个 `select?: unknown` +
      `db.select(select as never)` 把调用点的形状错误整个咽掉，见台账 F13）——
      没有执行者的地方烂掉的不只是判据，还有功能本身。
      ⑨第三刀清的是同一族的另一维：**错误码本身**（19 处裸 `throw new Error` = 业务分支在客户端
      表现成 500，台账 E8）。防线落在 oxlint 的 `no-restricted-syntax`（`pnpm lint` 判定、直接指到
      行号；本地默认档不跑 B 组，判决在平台那一档），并由 `tests/router-error-envelope.test.ts` 三层验全：存量为零、**扫描面非空**
      （路径写错时「零命中」长得就像「都修好了」）、selector 真的会响（拿 `Linter` 跑两段片段）。
- [ ] **`DynamicWorkflowForm` / `CanvasNode` 主组件的深度行为测试**（fetch/poll 生命周期）仍开放。
- [x] 存量 `.snap` 结构快照已按行为断言迁移完并删除（见 §11.9）。
- [ ] `log-store.parseFileLogs`：`[WARNING]` 行当前回退 info 级（源码怪癖，测试已按现状断言并标注）。
- [x] Tauri 壳冒烟自动化落地（ISSUE #3570）：真实 Windows 会话里跑 release 版
      `app.exe`，观察 Win32 前台归属 / Z 序 / 任务栏闪烁收口与「交接后不重放」
      （运行期计数信号 #3569 + 壳日志交叉印证）。入口 `pnpm shell:smoke`
      （`scripts/devtools/shell-smoke.mjs` → `scripts/devtools/win32-shell-smoke.py`，只吃标准库）；
      五个场景、读数口径与退出码见规范 §11.10.4 末段。改动 src-tauri 仍需
      `cargo build --release --features custom-protocol` 重编后跑。
