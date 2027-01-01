# 测试与可观测性规范（分篇：统一测试脚手架与测试预算）

> 本分篇承接 [11-测试与可观测性.md](11-测试与可观测性.md) 与 [testing-vitest-patterns.md](testing-vitest-patterns.md) 的 §11.29–§11.32：测试脚手架、边界 fake、测试维护预算与受影响面扇出预算。

### 11.29 统一测试脚手架：`tests/harness`

测试基建的公开入口收在 `tests/harness/index.ts`，新用例优先从这里按需导入，避免各文件重复拼
临时目录、内存库、caller 与渲染样板：

| 能力           | 入口                                                                                                                      | 职责边界                                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 临时 SQLite    | `createTestDb()`                                                                                                          | 返回 `{ db, reset, dispose, seed }`；建表 / schema 与 `tests/harness/test-db*.ts` 同一份实现，`dispose()` 幂等释放连接，`seed.*` 绑定当前实例                             |
| tRPC caller    | `createCaller(options)`                                                                                                   | 默认 `makeCtx` / `makeUser` 身份走服务端主路由；`options.user` / `headers` / `ctx` 可覆盖；路由模块首次调用时才加载                                                       |
| 临时仓库       | `createTempRepo(options)`                                                                                                 | 预置文件树 / 目录、可选 `initGit`，git 子进程统一经 `gitSandboxEnv()` 隔离；`dispose()` 显式清理。`tests/helpers/gate-repo.ts` 的 `createGateRepo` 复用同一内核           |
| 功能渲染       | `renderFeature(ui, options)`                                                                                              | 复用 `renderWithProviders` 的真实 QueryClient + tRPC 管线，默认再包 `ToastProvider`（`toast: false` 可关）；`createFeatureServer(router)` 管理测试 router 的 MSW 生命周期 |
| 前端基建       | `createTestQueryClient()` / `setupTrpcServer(router)` / `forwardForTest(...)` / `createTestTRPC()` / `testTrpcEndpoint()` | hook 级用例自建 wrapper 时要的隔离 QueryClient、MSW server 与测试 router；实现在 `tests/harness/{render-with-providers,trpc-msw,test-trpc}.ts`，公开入口只留 harness      |
| 边界 fake      | `createFakeComfy()` / `createFakeClock()` / `createFakeIds()`                                                             | 只替外部边界：ComfyUI HTTP（handler 或 `listen()` 临时端口）、时间（含 `install()` 冻全局 Date）、确定性 ID                                                               |
| Vitest fixture | `test` / `expect`（`tests/harness/fixtures.ts`）                                                                          | 提供 `fakeClock`、`fakeIds`、`tempRepo`、`renderFeature`；用例结束自动销毁临时仓库并卸载渲染结果，可继续 `.extend()`                                                      |

四条边界：

- **职责不重叠**：已有 `tests/helpers/**` 的专项夹具（`gate-repo`、`probe-worktree`、`wire-mock-boundary` 等）
  继续留在原处；新脚手架只收「建库 / caller / 临时仓库 / 渲染 / 边界 fake」这层公共入口，不复制它们的实现。
- **收尾显式或交给 fixture**：手写 `createTestDb` / `createTempRepo` 必须 `dispose()`；用例里优先用
  `test.extend` fixture，让 vitest 在用例抛错时也执行收尾。
- **复杂夹具自带自测**：`tests/harness/*.test.ts(x)` 覆盖 fake 的状态流转、临时仓库清理与 caller 走真实主路由；
  改这些公共入口必须同批更新自测。
- **旧入口只剩转发层**：`tests/helpers` 的四份公共基建（`test-db` / `render-with-providers` / `trpc-msw` /
  `test-trpc`）实现都住在 `tests/harness` 里，旧文件只是 `@deprecated` 转发；引用按文件计数
  **只许减不许增**，执行者是 `scripts/gates/check-legacy-test-helpers.cjs --staged`（pre-commit D0），
  `--report` 出存量趋势。对照表与分批迁移清单见 `docs/guides/TESTING.md` §统一测试脚手架。
- **harness 不反向依赖 `tests/helpers`**：结构用例 `tests/harness/dependency-direction.test.ts` 钉住
  两件事 —— 四份已迁走的旧入口不得再被 harness import，且 harness 对 `tests/helpers/**` 的依赖只有
  登记在册的共享专项夹具（`trpc` 的 ctx 构造、`git-sandbox-env` 的 git 隔离）。

四批迁移（每批都是「改引用 → 这一格自然下降」，不新增判据）：

1. 前端渲染 / MSW / 测试 router 面 —— 实现迁入 `tests/harness/{render-with-providers,trpc-msw,test-trpc}.ts`，
   业务用例 0 引用，旧文件只剩转发层；
2. 新建 `tests/**` 用例的内存库引用 —— 新文件带引用即被准入拦下；
3. `src/**` 伙伴测试的内存库引用 —— 已清零，统一从 `tests/harness` 取；
4. `tests/helpers/test-db` 的数据面并入 harness —— 已完成：实现拆在 `tests/harness/test-db-{schema,state,seed}.ts`。

### 11.30 测试只替外部边界，业务模块禁止新增 `vi.mock`

测试替身只放在**外部边界**：网络 / 时间 / 随机数 / 文件系统 / 子进程 / ComfyUI HTTP / 临时数据库 /
日志 / 鉴权等基础设施适配器。业务模块之间不再新增整模块 `vi.mock` / `vi.doMock`：需要替换的行为
用参数注入、工厂或 adapter 传 fake，真实数据层用内存 SQLite，前端数据态走 MSW + 真实 tRPC 管线
（边界 fake 见 §11.29 的 `tests/harness`）。

**执行者**：`scripts/gates/check-test-boundary-mocks.cjs`，挂在 pre-commit 的 D0 档
（`--staged`）。判据是「暂存面按文件计数不增长」：

- 对本次暂存的每份测试（含改名后的新路径），分别统计 HEAD（或改名前的旧路径）与暂存索引里
  **业务模块 mock 目标计数**；任一目标计数变大，或出现 HEAD 里没有的新目标 ⇒ 退 1 并点名
  `文件:行` 与目标；
- 挪行、格式化、删除存量、替换成允许的基础设施目标都不误报；重复 mock 同一业务目标按计数增长判；
- `--base <ref>` / 无参：平台重档形态（干净快照、没有暂存区；无参时用 `resolveBaseRef` 取基线），
  按 `<ref>...HEAD` 的 diff 比较基线树与 HEAD 里改动测试的业务模块 mock 计数，口径同 `--staged`；基线取不到退 2；
- `--report` 只读统计全仓存量（趋势读数，恒退 0）；git 读取失败 / 不在 git 检出退 2（不冒充「没有新增」）。

**允许边界**：`ALLOWED_BOUNDARY_PREFIXES` 明列基础设施适配器（数据库、鉴权、日志、网络/传输、
文件/OS 边界、ComfyUI HTTP/进程、LLM HTTP、`ToastProvider` 等 UI 提示边界），外部包与 Node 内置模块
不计入业务目标。加白名单只收基础设施模块，业务模块永远不进表。

**已知边界**：只识别静态字符串字面量形态的 `vi.mock("…")` / `vi.doMock("…")`，变量、拼接等动态目标
不在这里猜；注释与字符串内容先被掩码，不会被误判。本判据只管 mock 目标面，不阻止用真实依赖或
参数注入替换 mock。

本轮存量迁移示例：组件测试改用真实时间格式化 / 真实 UI 基础件；`missingModelsForGraph` 与
`useMarkdownHtml` 把业务依赖改成可注入的加载适配器（默认实现延迟加载原模块），测试注入 fake 而不是
`vi.mock` 业务模块。新用例若需要外部边界 fake，优先用 `tests/harness` 提供的 ComfyUI / 时钟 / ID fake。

### 11.31 测试维护预算与 flaky 治理

测试本身也要记成本账：单个用例文件过长、单条用例跑上几秒、默认套件里塞真实长跑子进程或全仓扫描，
都会让反馈变慢、误红变多，最后逼出 `COMFY_TEST_TIMEOUT_SCALE` 或整档撤下的兜底。预算按**评审软约束**
执行：测试文件只受 >500 行存量文件的改动收缩棘轮约束（改动时不得增长），不做 900 行硬闸阻断；900 行硬上限只适用于 `src/**` 与 `scripts/**` / `tools/**` 的非测试文件。

**规模与耗时目标**：

- 单元测试文件目标 **≤ 300 行**，超限按行为边界拆分；> 500 行的存量文件受 `file-size-ratchet` 约束
  （改动时不许变大）。> 900 行不阻断，仅作为超大存量观察线（`overLarge`）用于治理排序；不设豁免名单，
  存量 >900 行文件按只减不增治理：触及即优先按行为主题拆分，新增用例落到 ≤500 行的新文件或拆分后的文件。
- 单条用例目标 **< 1000ms**；超过 1 秒的慢用例必须在用例名或紧邻注释里写明「为什么必须慢」
  （真子进程 / 真文件系统 / 真浏览器等），并优先改成分层执行或注入边界 fake，**不靠继续抬高
  `testTimeout` 或 `COMFY_TEST_TIMEOUT_SCALE`**（口径见 §11.13）。
- **盘点面含 e2e**：`pnpm test:budget` 的文件全集 = vitest 三层（`src/`、`tests/` 的 `.test.ts(x)`）
  - `e2e/` 下的 Playwright spec（`.spec.ts(x)`，单列 `e2e` 层，`byLayer.e2e`）；规模盘点与
    「用例体无断言」扫描取**同一份全集**（枚举器 `scripts/affected-tests/test-layers.mjs` 的
    `collectTestFiles` / `collectE2eSpecs`）。超大 spec 因此会进 `--top` 与 `overLarge`。
- 默认套件 `pnpm test`（unit + integration）不启动长时间真实子进程、不扫全仓；门禁 / CI / 文档配置
  类用例归 `pnpm test:gates`（测试分层见 `scripts/affected-tests/test-layers.mjs`），真实外部进程能注入
  的注入、能缩成小夹具的就地缩，不把「机器快慢」带进默认反馈环。
- **用例体无断言**走读数档：`pnpm test:budget` 额外列出「回调里未直接出现 expect/assert」的
  `file:line :: 用例名` 候选（只出候选、不判红，含 `e2e`）；候选由人逐条确认，不把启发式候选当判决。

**低收益测试的收口**：

- 能用「单一出处 / 删除重复源」消除的同步问题，不再写测试维持两份文本逐字一致。
- 只断言注释、文档措辞、配置注释逐字写法的测试，改成行为断言或一条小型结构不变量；长期零失败又只
  复述内部调用的测试合并或删除。
- 巨型测试先按行为主题拆文件再删冗余，不把更多断言塞进同一个文件。

**flaky 用例生命周期**：发现不稳定 → 用隔离复跑定性（`pnpm exec vitest run --no-file-parallelism <文件>`，
口径见 §13.6.4）→ 限时定位修复（在用例名 / 注释里写清到期日与归属）→ 到期仍未修好就删除该用例并
另立修复单。**不允许永久 `.skip`、不允许用不断放大的超时预算把抖动压成绿**；确有平台 / 产物条件依赖
的跳过仍按 `tests/conditional-skip-registry.test.ts` 登记档位与理由。

**现量入口**：`pnpm test:budget --top 20`（实现 `scripts/affected-tests/test-budget.mjs`，只读、恒退 0；
`--json` 供机器读）；看单条耗时把 vitest JSON 报告喂给它：`pnpm exec vitest run --reporter=json
--outputFile=<报告文件> <用例文件>` 后跑 `pnpm test:budget --slow <报告文件>`。自测在
`tests/test-budget.test.ts`；数字与状态登记在 19 章 §19.3 的「测试文件维护预算」一行。

### 11.32 受影响面扇出预算（哪些公共件一改就接近全量）

**判据一句话**：单文件单独改动会拉动全量用例的 1/3 以上即「扇出热点」，必须逐条登记在
`scripts/affected-tests/.affected-fanout-hotspots.json` 里（写清「为什么躲不开 / 下一步怎么收」）；
登记了却已降到阈值以下的也要摘掉。执行者 `tests/affected-fanout-budget.test.ts`
（固定清单成员 —— 热点漂移不在任何改动面上，只在碰到它时才跑等于它永远不被拦）。

「受影响用例」的唯一判据是传递反向 import 闭包（§13.5.8），对高扇出公共件没有成本模型 ⇒
改一行就等于跑半个库，而开发者只知道「这次要跑七百份」不知道为什么。本节把这件事变成
**可读账 + 有门槛**：

- **两条线**（`scripts/affected-tests/affected-fanout.mjs`，随全量用例数**现算**，不抄会过期的份数）：
  热点线 = 全量 ≥ 33%（`FANOUT_HOT_RATIO`）、近全量线 = 全量 ≥ 50%（`FANOUT_NEAR_ALL_RATIO`）。
  压线即进档；`affected` 是「单独改这一个文件会跑多少份（不含固定清单）」。
- **默认就能看到**：`pnpm test:affected` 每次先打一行扇出摘要（受影响 N 份 / 全量 M 份、
  `mode=subset|all`、最大一刀是谁）；`--report` 再打全景：按文件归因、全库热点 Top、
  `mode=all/wide` 触发记录、本地止损出口。数走**同一条判决链**（`resolveAffectedTests`），
  不另写第二份筛法。
- **触发账**：`mode=all`（放弃收窄）那几跑记到本机 `.tmp/affected-tests/fanout-ledger.jsonl`
  （一次一行，带时刻 / 改动面条数 / 受影响份数 / 放弃收窄的原因）—— 不入库（它记的是这台
  检出的事，与 §13.5.8.3 的钩子耗时账同一条理由）。
- **近全量不等于更难的改动**：扇出是**代价**，不是判据。判据能说的只有「这次的面有多大、
  是哪几个文件撑起来的」；不许拿它阻断提交，也不许为了好看而静默收窄面。
- **本地止损出口**（§11.28 同一口径）：改到热点文件时本机别跑整格，只点名跑要定向的那几份
  `pnpm exec vitest run --no-file-parallelism <文件…>`；受影响格由平台 PR 跑；按名字跑全量
  是显式档 `pnpm test:full`。

**闸门与治理方向**：新增热点不登记 ⇒ 守卫用例红（判据的面是现算的，不是一张手写表）；
登记表里留一条已降到线下的 ⇒ 也红（表记的是**现在**的热点）。治理的三条路按代价从低到高：
① 拆 **barrel 放大**（`export *` 转发让根与叶子扇出相同 —— 现有实例：`src/lib/media/size-presets.ts`
与它转发的三份）；② 把纯工具的**语义分区**（按用途拆导出面，让只用一个格式的消费方不必拉整份）；
③ 认账（登记理由写清「为什么躲不开」，改动按近全量对待）。

**现量入口**：`pnpm test:affected --report`（要改动面）与 `tests/affected-fanout-budget.test.ts`
的现算（无改动面也能量）。读数与档位登记在 19 章 §19.3 的「受影响面扇出」一行。
