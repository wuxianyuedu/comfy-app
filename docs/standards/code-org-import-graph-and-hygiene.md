# 代码组织与文件结构（分篇：导入图与文件组织卫生）

> 本分篇承接 [12-代码组织与文件结构.md](12-代码组织与文件结构.md) 的 §12.7–§12.11；主章保留前面几节与分篇导航。

### 12.7 循环依赖预防（机器强制）

- 组件目录内的 `index.tsx` 不反向 import 父级业务模块；跨功能复用走 `components/ui/` 或 `lib/`（域内复用留本域目录，如 `studio/workflow-form/`）。
- Zustand store 不 import 组件；组件订阅 store。
- `lib/` 不 import `components/`；`components/` 可 import `lib/`。
- **`lib/` 与 `server/` 的引用逐个登记**（判据：`tests/lib-server-imports.test.ts`）。
  `lib` 是被 `server` / `components` / `app` 共同依赖的地基，新增对 `src/server/**`
  的依赖必须先裁决并登记在测试的 `REGISTERED` 里（清单只许变短，已消除的条目必须删掉）。
  两类不算越界：`lib/core/**`、`lib/db/**` 本身就是 element `server`（取
  `~/server/db/schema` 是**同层**引用）；测试里与源码串一致的 `vi.mock(...)` 跟着
  源码一起改。裁决与清单见规范 §18.9。
- **`src/**` 内不得存在模块循环依赖**（含自环、含 type-only 回引）。判据由 oxlint 的
  `import/no-cycle` 在 `pnpm lint` 中判 `error`（全规则档，随 pre-commit 的 oxlint 档与平台 lint 执行），
  新增一组即阻断。

**为什么必须机器化**：这两条原则此前只写在规范里、没有判据，于是 `src/lib` 内
真长出了 2 组环，而它们**只靠一句注释维持**：

```
src/lib/comfyui/{executor-cli,executor-finalize,executor-scheduler,executor-ws}.ts
  —— 收口（finalize）结束要「让队列继续跑」→ import scheduler；
     调度（scheduler）要执行任务 → import cli / ws；
     cli / ws 要结算 → import finalize。四方递归。
src/lib/comfyui/{client,instance-port,status}.ts
  —— status 要探端口 → import client；client 要按进程快照取地址 →
     import instance-port；instance-port 要读注册表 → import status。
```

环的危害不是「跑不起来」，而是**跑起来的样子取决于 import 顺序**：某个模块
在自身求值途中被对方的模块体读到一半，拿到的是 `undefined`，表现为
`undefined is not a function` —— 而报错行号落在**调用点**、与真正的成因相隔
几个文件。更糟的是它随打包器 / 动态导入时机漂移，本地复现不了。

**判据为什么用强连通分量（SCC）而不是「找一条环路」**：SCC 与遍历起点无关
（结果稳定、可复算），且天然把「同一个环的不同走法」归成一个分量 ——
否则 A→B→A 与 A→C→A 会被报成两条、数字随顺序漂移。

**修法：让依赖方向单向，而不是「两边一起改」**。本仓库用过的两类手法，可直接照抄：

| 手法                     | 适用                                                    | 实例                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **下沉叶子模块**         | 环里有一段「谁都不依赖」的公共部分                      | `probe.ts`（`probeComfyAtPort`/`probeBaseOnce`）、`executor-history.ts`（`fetchHistoryEntry`/`ComfyHistoryEntry`）、`redact-secret.ts`、`workflow-node-types.ts` |
| **依赖倒置（回调注入）** | 依赖是「向后收口 → 向前续跑」这类**动作**，物理上分不开 | `executor-continuation.ts`：收口侧只调 `kickQueue()`，调度层在模块体里注册实现                                                                                   |
| **共享类型下沉**         | 环是 type-only 回引（子件要用父件的类型）               | `workflow-node-types.ts`：类型不需要「属于谁」，只需要「被谁共用」                                                                                               |

**三条容易踩的细节**：

1. **type-only 回引也算环**。`import type` 在编译后被擦除，但它**仍然**是
   「子件依赖父件的定义」—— 类型下沉到类型模块（§18）即解，代价是零。
2. **注意目录 barrel**。`import { X } from "./CanvasNode"` 解析到的是
   `CanvasNode/index.tsx`，而它 `export { CanvasNode } from "./CanvasNode"` ——
   子件引 barrel 就等于引父件。子件应直接引具体文件
   （`./CanvasNode/CanvasNodePrimitives`）。
3. **依赖倒置的注册点必须在模块体**，不能放进某个函数里：注册必须先于任何任务
   被处理（入口链 `enqueue → ./executor → ./executor-scheduler` 保证了这一点）；
   放函数里会让「先收口、后首次出队」的路径拿到空回调。回调缺失时也**不许静默
   空转** —— 本仓库既有 3s 安全网心跳兜底，缺注册时另打一条 warn。

### 12.7.1 断链 import（机器强制）

**判据**：`scripts/gates/check-unreachable-imports.cjs`，接在 pre-commit 的 D 组
「断链 import(硬闸)」这一步（紧挨 §12.7 那条循环依赖）。**硬闸**：命中即退 1，
没有基线；`--report` 是盘点档（只出清单）。存量实测 0 处。

判什么：`src/**` 里每个**明确指向仓库内**的说明符（`.` 开头、`@/`、`~/`）在磁盘上有没有落点。
落点候选按 tsconfig 的解析口径排：`x` → `x.ts` → `x.tsx` → `x.js` → `x.jsx` →
`x/index.ts` → `x/index.tsx` → `x/index.js`。

**为什么会有这一节**：这件事此前由 `scripts/devtools/repair-imports.cjs` 兜着 ——
它跑 `tsc --noEmit`、解析 `TS2307(file, line, module)`、试四个候选深度、选中磁盘上真实存在的那个
再**改写**，是一套完整的「判定 + 自动修」。但它第一行自称「一次性修复脚本」、名字不叫 `check-`、
又不在门禁链上，于是**在两张账上都不存在**：`check-gate-executors.cjs` 的例外名单用散文举例
（「一次性工具」）把它放过了，而 `@ts-nocheck` 让它也逃过 `tsconfig.scripts.json` 那一档。
「这份还能不能用」没有任何东西回答得了 —— 而它同时对文件做 scoped 自动改写。

**处置是「判定与改写分开」，两份各自归位**：

| 那一半             | 现状                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 判定（有没有断链） | **归本节这条判据**：只报不改、走共享模块图读取器（`scripts/gates/scan/module-graph.mjs`，与 §12.7 / §18.4 同一套解析口径）                       |
| 改写（自动修多深） | **没有自动化执行者**。一次性的那轮已经做完了；要长期做这件事属于**新能力**，先单独立单评估（AGENTS 硬规则 29），不许靠一份假装是一次性的脚本兜着 |

**已知边界（刻意）**：只判本地说明符。外部包与 `node:` 内建解不到仓库文件是**正常答案** ——
判它们等于把 `node_modules` 状态拉进判据，红了会被读成「判据坏了」。那条线的执行者是
`pnpm install` 与 tsc（A 组）。它与 tsc 的 `TS2307` **不是同一格**：tsc 判「编译器怎么理解这个
说明符」，本判据判「这个说明符有没有落点」；`paths` 别名写歪时先断在模块图上，而 tsc 的报错形态
是「整个项目都解析不到」，很难归因到某一行。

**同批落地的另一半：`notGates` 登记面**（`scripts/gates/.gate-executor-ledger.json`）。
`check-gate-executors.cjs` 多了一条：`scripts/` 下每份 `.cjs` / `.mjs` 只要**不在判据表里**，
就必须在 `notGates` 里登记「它是什么 + 为什么不是判据」，孤儿条目（文件已删 / 已进判据表）同样红。
它把「哪些文件不是判据」从散文举例变成可指出的位置 —— 散文推不出判据，一句登记推得出。
口径与每条判据的四步见 `scripts/gates/check-gate-executors.cjs` 文件头。

### 12.8 文件组织卫生（2026-08-29 审查新增）

- **禁止时间戳备份文件进 `src/`**（如曾出现的 `workflow-detail_20260829_121552_764.ts`）。版本
  回退靠 git 历史，重构前需要安全网就开分支；此类文件已清理，勿再产生。
- **运行时产物与本地工具目录已 gitignore**：`/log/`、`/run/`、`/temp/`、`/python-venv/`、
  `__pycache__/` —— 运行产物不入仓库，也不要在 `src/` 里写运行时文件。
- **lint 的扫描范围是白名单：新增目录默认不扫，不需要改配置**：「哪些文件被扫」
  由两处决定 —— `oxlint.parity.config.mjs` 的 TS 档 `files`（规则只对匹配它的文件生效）
  与 `package.json` 的 `lint:oxlint` 脚本参数（显式列目录，**不用 `oxlint .`**）。因此新增
  业务目录 / 草稿目录天然不在范围内，**不必**往任何忽略清单补行。
  ⚠️ 别写「一条忽略所有文件的 glob + `files` 白名单」的「先关掉整个世界再打开」：
  那样写等于什么都不扫，门禁全绿而实际没有任何检查，比漏报更危险。理由与替代写法见
  `oxlint.parity.config.mjs` 顶部。
- **eslint 已退役**：`eslint.config.js`、`@eslint/compat` 补丁层与
  `withCompatPlugins()` 一并删除。插件包仍留着给 oxlint 的 `jsPlugins` 复用
  （最小集见 AGENTS.md「lint 判据」那节）；`eslint` 包本身只作为其中两个插件的
  运行时宿主保留，不再是 lint 执行器。
- ** comfy-cli 临时工作流文件** 统一写入 `temp/comfy-cli/`，Python 虚拟环境统一建在
  `python-venv/comfy-cli/`，禁止再使用 `.workbuddy/` 这类分散目录。
- **`scripts/` 是混合语言开发脚本区**（`.mjs`/`.cjs`/`.ps1`/`.py`），允许异构；其构建/运行产物
  （`__pycache__` 等）不入库。项目级迁移/诊断脚本沉淀在此（`tw4-canonical-codemod.cjs`、
  `force-ipv4-dns.cjs`），用法写入 [DEV-QUERIES](../guides/DEV-QUERIES.md)。
- **同名不同物就近隔离**：`studio/` 的 workflow-node 家族与 `project-canvas/WorkflowNode.tsx`
  分属两个画布体系，靠目录区分；新增文件前先确认所在目录没有语义撞车。
- **术语先对齐再命名**：本项目有三个都叫「画布」的东西（项目画布 / 工作流编辑器画布 /
  旧流程画布），唯一所指与代码落点见 [术语表](../glossary.md)；新增文件前先查术语表，
  确认新名字不会与既有域术语撞车。
- **提交防线（不让违规文件进门）**：`.githooks/pre-commit`（由 `pnpm install` 的
  postinstall 自动执行 `scripts/install-git-hooks.mjs` 接上，幂等）。它已经是**四个并行组**
  （A `tsc --noEmit` / B `eslint（零警告…）` / C `结构守护测试（固定清单 + 受影响用例）` /
  D `静态判据（结构/复用/棘轮/文档）`，外加开头的组 0），所以**别按「第 N 步」引用它** ——
  引用一律用日志里打印的标签（`── check: <标签>`），下面是这一族各判据的标签：
  开头的组 0「master 分支提交守卫」跑 `scripts/gates/check-branch-guard.cjs`——`master` 上只允许合并提交，直连主干的提交一律阻断
  （规范 [13.6.1](13-提交与-code-review.md#1361-master-只接受分支开发--pr--合并机器强制)；
  平台层用**分支保护设置**而非 `create-branch-lock`，后者会把 PR 合并一起锁死）。
  D 组「文件结构硬规则(R1-R12，R5 硬闸)」跑 `scripts/gates/check-file-structure.cjs`（不带 flag：R5 已是硬闸，`--strict` / `--update` 连同基线一并删除）——R1 组件 .tsx 必须 PascalCase（Next 保留文件名、
  `src/trpc/react.tsx`、目录索引 `index.tsx`、**`src/components/ui/` shadcn 官方 kebab-case 约定**
  豁免）；R2 `.ts` 禁止 PascalCase（`src/components/ui/` 同按 shadcn 约定硬强制 kebab，存量已清零；
  `src/proxy.ts` 这个 Next 保留名由 `R2_EXEMPT` 显式豁免，见 §12.10）；R3 禁止时间戳备份；R4 `lib/` 禁止
  .tsx；R7 仓库内禁止 `.bat` / `.cmd` / `.vbs`（Windows 入口一律 `.ps1`，见
  [launch-and-build.md](../standards/launch-and-build.md) §8）；R8 `scripts/`
  `tools/` 下含中文的 `.ps1` 必须 UTF-8 BOM；R9 根目录只放工程配置——两种形态同罚：
  ① 散落的 `.ps1` 双击入口（ISSUE #29，入口归 `tools/<分类>/`，启动类归 `tools/start/`）；
  ② git 自身的临时状态文件（`MERGE_MSG` / `COMMIT_EDITMSG` / `SQUASH_MSG` 一族，
  它们归 `.git/`，详见 §12.8.6）；R10 注释禁止历史流水；
  R11 Next 代理约定文件必须是 `src/proxy.ts` 且不得被删/改名/挪位（见 §12.10）；
  R12 源码禁止内嵌控制字符（NUL 等，豁免只有制表符 / 换行 / 回车，见 §12.11）；
  **R13 import 别名只有一种前缀 `~`**（`@/` 非本仓库约定，`src/**` 与 `e2e/**`
  的静态 / 动态模块说明符同罚，见 §12.8.0）；
  **R13′ `src/lib` 的域归属纪律**（根目录只放顶层单例，其余模块必须有子域目录）
  与 **R14 子域目录名必须登记**（见 §12.5.3）——两条共用 R13 这个门禁编号，
  由 `scripts/gates/check-file-structure.cjs` 的 `DOMAINS` / `DOMAIN_EXEMPT` 承担。
  超 900 行的**文件**即阻断（R5，**硬闸**；扫描范围是整个 `src/`，无基线、无 `--strict`
  —— 立它、 收掉棘轮那一层，连同 `baselineRev`「按格式时代
  同口径重数」的机制，见 §12.13.3）。
  **900 是硬上限、不是目标 —— R5 棘轮（「不得增长」）**：
  实践中有人把超限文件压到 890 多就交差，硬闸虽过、文件仍是巨型，债留给下一个人。为此引入
  **推荐规模 `R5_RECOMMENDED_LINES = 500`**：本次改动**修改过**的、且在合并基线处已 > 500 行的
  `src/` 文件（源码与测试同口径，不再排除 `.test.`），其当前行数必须 **≤ 基线** —— 也就是
  **不许把它改大**；判据在 `scripts/gates/file-size-ratchet.cjs` 的 `ratchetCeiling`，接进
  `check-file-structure.cjs` 的 R5，并同数接进 `check-infra-file-size.cjs`（`scripts/**`、`tools/**`）。
  同一档另有一条**收缩建议 `R5_SHRINK_STEP = 30`**：`ratchetTarget` 给出「本次建议收到 ≤
  `max(500, 基线 − 30)` 行」的读数（`[structure] ⚠️ R5 棘轮读数`），**只读数、不进退出码**。
  为什么把「必须降一个台阶」降级成建议：原口径把上限直接压在基线之下（基线 603 ⇒ 上限 573），
  于是**一行都没改长**的触碰（换 token、改文案、修一行逻辑）也被硬拦；master 上 >500 行的
  `src/**` 有 150 个，拆分工作量被摊到每一笔不相关的改动上。
  两条刻意的设计约束不变：**① 基线取自 git（`merge-base HEAD origin/master`，取不到回落 `origin/master`/`HEAD`），
  仓里没有可手改的账本 JSON** —— 账本式「改 JSON 登记存量」的后门不存在，
  git 派生基线没有这条通道；**② 它不是第二道尺寸闸** —— 不会因为文件 > 500 就拦（没人碰的 850 行文件可以
  一直 850），只拦「你把它改大了」。取不到基线
  （非 git / 浅克隆 / 沙箱无 origin / 该文件在基线不存在 = 新增）时**跳过、不误伤**。
  同时新增**新文件目标值 `NEW_FILE_MAX_LINES = 500`**：基线里不存在的新文件（`src/**` 含测试、
  `tests/**` 与 `scripts/**`、`tools/**` 同口径）须 ≤ 500 行，一出生就在线内。
  **临近拆分提醒线**：两把尺寸闸各自带一档 **≥800 行的读数提醒**
  （`PROXIMITY_WARN_LINES`，两处顶层具名入账、组内必须同数）—— 到点只点名
  「该规划拆了」，不碰退出码：899 行那一刻什么读数都没有 = 等撞闸才知道要拆，
  规划的时机已经迟了（立单当场的盘点就是样本：两份文件双双停在 899）。R5 侧随
  本闸跑（D 组 / GA heavy-gates 全量点名）；infra 档在 D0 的 `--staged` 模式只念
  **本次暂存触碰**的文件（全量清单留给 `--report` 与平台侧），避免「每次提交刷一面
  墙」把提醒读成背景噪声。提醒不是闸 —— 「800 也拦」等于把第二个 900 换个数字
  重来；渲染共用件在 `scripts/gates/file-size-proximity.cjs`（阈值不进共享件，防止
  「藏进模块里的调松」绕开数值账）。
  **R5 的姊妹档：基础设施层的文件长度硬闸**（`scripts/gates/check-infra-file-size.cjs`，
  D 组「基础设施层文件长度硬闸(scripts+tools，§12.6 R5 姊妹档)」这一步）。
  R5 与 §12.12 / §12.13 / 非空断言这**四类债务判据的扫描根都只有 `src`**，于是判据自己
  那一层 —— `scripts/**` 的 `.cjs/.mjs` 与 `tools/**` 的 `.ps1`，约 190 份文件、与它管的
  `src` 非测试代码同量级 —— 落在自己立的硬闸之外：`src` 侧超 900 行的基线今天为
  `total: 0`，同一把尺子在判据层上**曾**是 6 份、最大一份 4,820 行（就是本条自己点名的
  那份 UI 基元判据）。这条值得在提交时响的理由只有一句：**判据是被执行的那部分代码**，
  它长到没人读得动的表现不是报错，而是「这条判据从此恒绿」。
  存量已逐批治理：`4529 / 1540 / 1382 / 1214 / 992` 五份拆到 900 行以内（拆法与连带
  五查见 §12.5.3），最后一份 `scripts/dev-launcher.mjs`（954 行）**按主流程阶段拆进
  `launcher-core/**`**（预检桥段 / 桌面壳阶段 / 起服务桥段 / 就绪等待四份，953 → 753 行）。
  存量到此归零，这一档随即**翻成硬闸** —— 与 §12.12 / §12.13 / 非空断言同一口径：
  棘轮在 `total: 0` 上只剩「手改那份 JSON 就能把新违规登记成已知存量」这条通道，
  而硬闸类本来没有这个中间态（规范 §13.6.2）。基线文件与 `--update` 一并删除，
  命中即退 1，出口只有一个：**拆**（按职责拆模块，或把声明层与机制层分开）。
  与 Rust 函数长度档同形（**另立脚本**，阈值不另设、与 R5 同为 900 ——
  一条维度只许有一个数）；而这一层**从来不需要** R5 那套 `baselineRev`
  「按格式时代同口径重数」的机制：它**双重不在 oxfmt 格式档里**（`check-format.cjs` 的
  `GLOBS` 只收 `{ts,tsx,js,jsx,mdx}`，`IGNORE_GLOBS` 又把 `scripts/**` 与 `tools/**`
  整目录列成白名单），不存在两种行数口径可漂。 把 R5 的棘轮一并收掉之后，
  这一差别连讨论的必要都没有了 —— 两档现在同形：超 900 行即阻断、无基线。
  排除清单刻意**不设** —— 一份「这些文件不受本条约束」的白名单正是最容易静默失效的形状。
  D 组「UI 基元复用棘轮」跑 `scripts/gates/check-ui-primitives.cjs`——视图层自实现 UI 基元的计数棘轮
  （手写 `<button>` / 自建 `createPortal` / 自写 `animate-spin`），见
  [16 §16.2.3](ui-primitive-reuse-rules.md#1623-混合形态台账与自实现棘轮机器强制)。
  D 组「跨平台动作对照(.ps1⇄.mjs)」跑 `scripts/gates/check-ps1-consistency.mjs`（规范 [launch-and-build.md §9.5](../standards/launch-and-build.md)：
  跨平台动作对照表两侧齐全 + 「会静默失效的清单」（`KNOWN_FAILED_FILES`）只定义一次
  - **入口清单三向对齐**（`README.md` 的两张入口表 ⇄ `tools/README.md` 的全目录视图
    ⇄ 磁盘 / `package.json`）——R9 把「根入口 discoverability」托付给那份清单，
    而它此前没有执行者）；
    D 组「AST 判据聚合（6 条共享一次解析）」跑 `scripts/gates/run-ast-gates.cjs`，由它带上
    `check-react-updater-purity.cjs`（React 函数式 updater 纯净性）等 6 条 AST 判据
    —— 6 条判的是同一批文件，聚合档共享一次解析、各条判定照旧（见 13 §13.5.25「第四笔账」）；
    D 组「标题行让位硬规则」跑 `scripts/gates/check-title-bar-clearance.cjs`——顶层浮层（`fixed inset-0`）
    必须让出窗口标题行，见 §12.8.1。
    规则详情与本文件 §12.6/§12.8/§12.10/§12.11/§12.12/§12.13 对应，提交门槛流程见 §13.5。
    这一步**不带任何 flag**：R5（超 900 行文件）翻成硬闸，
    `--strict` 与 `--update` 两个旗标连同基线一并删除 —— 传 `--update` 也照判、也不落盘
    任何 JSON（断头用例在 `tests/check-file-structure.test.ts`）。历史沿革：旧口径刻意
    不带 `--strict`（理由是「要求拆分文件不适合每次提交都挡一次」，那一档当时挂着 11 个
    存量）， 在基线收到 `total: 0` 之后把它加上， 又把它收成
    「没有旗标可加」（留着一条 `--strict` 就还留着一条「不传它就不判」的通道）。
    平台侧流水线已按额度约束删除（见 13 §13.5），所以这一步是它唯一的自动执行者。
    目前没有服务端兜底：`--no-verify` 或未启用钩子的检出可以绕过这套规则。

### 12.8.0 import 别名只有一种：`~`（机器强制）

**判据一句话**：`src/**` 与 `e2e/**` 的静态模块说明符以 `@/` 开头即违规——一律写 `~/`。
执行者 = `scripts/gates/check-import-alias.cjs`（硬闸）。

**它不是「风格偏好」，因为写错的代价是零**：`tsconfig.json` 的 `paths` 里同时有

```json
"paths": { "~/*": ["./src/*"], "@/*": ["./src/*"] }
```

`@/*` 是 create-t3-app 脚手架留下的历史项。于是 `import { cn } from "@/lib/utils"`
**能编译、能跑、类型也对**——唯一的代价是「同一件事从此有两种写法」，而且它不会
自己停下来：新人（与生成器）照最近的邻居抄，漂移面积只会变大。时点是
**`@/` 573 处 / `~/` 2 518 处**。

**高发区是 `src/components/ui/**`**：`shadcn add <comp>` 生成的组件默认写 `@/`
（§16.3 已点名），而 `ui/` 是「工具生成、尽量不手改」的目录——靠人在 review 里
逐行改不现实。所以口径是**生成后顺手改**，判据由门禁兜住。

| 约束                                         | 理由                                                               | 门禁 |
| -------------------------------------------- | ------------------------------------------------------------------ | ---- |
| `src/**`、`e2e/**` 的 import 一律 `~/`       | `@/*` 是脚手架历史项，留着它等于允许两种写法长期并存               | R13  |
| 动态 `import("@/…")` / `vi.mock("@/…")` 同罚 | 它们是同一个「模块说明符」，只认 `from` 会留下大半个缺口           | R13  |
| 注释里的 `@/…` **不判违规**                  | 注释里写「旧写法是 `@/…`」正是在解释这条规则的来由§12.4.1 的 Why） | —    |

**为什么把注释排除在外**：这条规则的 Why 本身就要提到 `@/`。把注释也判成违规，
等于逼着下一个人删掉唯一的解释——本仓库反复踩过「判据把自己需要的解释一起拦掉」。

判据由 `scripts/gates/check-import-alias.cjs` 承担（R13），回归测试
`tests/check-import-alias.test.ts`；挂在 `.githooks/pre-commit`（平台侧 CI 已删除，见 §13.5）。**不要**改用
eslint 的 `no-restricted-imports`：它按 package 名匹配，而 `@/` 是 paths 别名，
在 pnpm 布局下 `module.source` 为 `null`——本仓库已有过这类「写了但静默不生效」的
门禁（见 `oxlint.parity.config.mjs` 里 drizzle 那条的注释）。

### 12.8.1 窗口标题行让位（机器强制）

页签搬到窗口标题行后，标题行是**应用级 chrome**：任何铺满**整个视口**的浮层都会把它
整条盖住——页签看不见、右上角的最小化/最大化/关闭也点不到。

判据（一句话）：**凡 `fixed` 且 `inset-0` 的顶层浮层，顶部都必须让位给标题行**，
写法统一为 `top-title-bar right-0 bottom-0 left-0`（`bottom-0` 必须显式，否则靠内容
高度撑开、拉伸不到底）。

- 取定位只用两处，不要手写：`overlayClass("modal", extra)`（模态弹窗 / 抽屉 / 遮罩，
  不铺满）与 `fullScreenLayerClass(z, extra)` / `FullScreenLayer`（全屏视图，铺满内容区）。
  判据本身是纯函数，在 `src/lib/full-screen-layer.ts`（规范 17 第①层），视图层只消费。
- 标题行高度定在 `globals.css` 的 `--spacing-title-bar`：tailwind v4 **只有
  `--spacing-<name>` 命名空间会生成间距类**，自定义名（如 `--title-bar-height`）产出
  0 个类、让位静默失效。
- **让位只管「不被盖住」，可点性由层级保证**（第三次回归）：让位是把
  标题行**让出来**，但标题行自己是流内元素（`z-index: auto`），任何**后出现在 DOM
  里**的定位元素都会在命中测试里压过它。**第三方浮层不受本仓库让位规则约束** ——
  base-ui 的 Dialog 在 modal 打开时往 `body` 注入 `InternalBackdrop`
  （`div[data-base-ui-inert]`，`position: fixed; inset: 0; z-index: auto;
  pointer-events: auto`），它铺满整个视口（含标题行）。实测现场：「启动日志
  （comfyui-runtime.log）」点全屏后，页签与右上角的最小化/最大化/关闭**整排点不动**。
  修法：标题行取 `TITLE_BAR_CHROME_CLASS`（`~/lib/full-screen-layer`，= `relative
  z-chrome`），层级取刻度表最高档（规范 16 §16.2.5 判据 4：`chrome` 严格高于其余
  每一档）。`relative` 不能省 —— `z-index` 对 `position: static` 不生效。
- **整屏页面（路由页）同样受这条约束**：错误页 / 404 / 挂载点
  加载态写的是 `min-h-screen`（壳里 = `100svh`，**从视口顶起算**），于是和浮层一样把标题行
  整条盖住 —— 用户看到「页面出错了」的同时，右上角的**关闭**按钮也点不到了。形态与浮层
  不同（页面**在流内**，不该用 `fixed`），落点因此是另一支：
  `FULL_PAGE_CLEARANCE_CLASS`（`~/lib/full-screen-layer`，= `min-h-0 h-full
  overflow-y-auto top-title-bar`）——「整屏」= 铺满标题行下方的内容区，且页面自己承担
  纵向滚动（否则多出来的内容被裁在视口外）。`min-h-0` 不是废话：挂在 `ShellTabs` 那个
  `flex-1` 容器里时，默认 `min-height: auto` 会让这个块撑到内容高度、把滚动条顶没。
- **门禁**：`scripts/gates/check-title-bar-clearance.cjs`（pre-commit 的 D 组「标题行让位硬规则」）
  扫描 `src/components/**`、`src/app/**`，三条规则：
  ① 命中 `fixed inset-0` 即阻断（未让位）；② 用到标题行高度量
  （`h-title-bar` / `TITLE_BAR_HEIGHT_CLASS`）的文件必须同时带 `TITLE_BAR_CHROME_CLASS`
  （未给层级）；③ `src/app/**` 里出现 `min-h-screen` / `h-screen` / `h-svh` 之类
  **视口高度字面量**即阻断（整屏页面未让位，要求与内容区高度同源；注释行豁免）。
  豁免仅 3 条，逐条写在脚本 `EXEMPT` 里并注明理由判据模块自身的注释、
  装饰背景层、注释引用旧写法）；**新增豁免必须在脚本里写明「为什么它不是内容浮层」**，
  否则等于把门禁关掉。
- 判据自测在 `tests/check-title-bar-clearance.test.ts`（临时仓库跑真脚本，
  断言该拦的拦、不该误伤的放过），刻度关系由 `src/lib/shell/overlay-z.test.ts`
  钉住（`chrome` 高于其余每一档），E2E 回归见 `e2e/critical-flows.spec.ts`
  「打开设置 / 打开应用日志面板后应用页签仍可见可点」（`elementFromPoint` 判据 ——
  **这条最强判据不在 pre-commit 里**，所以静态门禁必须覆盖同一件事）。

> 为什么单独设门禁而不是靠 Code Review：`fixed inset-0` 是全项目最通用的弹窗写法
> （历史存量 25 处），首轮只改了「全屏视图」，弹窗类立刻二次回归。**靠人肉逐个文件翻的
> 判据必然漏**，能机器判的就别写进人脑。

### 12.8.2 内嵌第三方页面（iframe）先判「能不能嵌」，能开就自己开

让出标题行解决的是「本应用自己的浮层盖住页签」；**被内嵌的页面自己能不能显示**是另一
类问题。这里踩过两次坑，成因与结论都必须写死。

**① 成因曾被记错。** 早先文档把空白页签记成「ComfyUI 发 `X-Frame-Options: DENY`，
跨源必然被拒」。**这个成因是错的**：ComfyUI（`server.py`）与 aiohttp 都不发这个头
（已用真实中间件实测复核）。真正的拦路虎是：ComfyUI 在**未开 CORS** 时挂的是
`create_origin_only_middleware()`，它对跨源请求（`Sec-Fetch-Site: cross-site`，
或回环地址下 `Host` 域名 ≠ `Origin` 域名）**直接返回 HTTP 403**（反 CSRF：防随机
网页 POST 127.0.0.1 排队）。iframe 内嵌正是跨源请求，403 响应体为空 → 一片白。
出错时把成因记错，会让修复方向整个偏掉（上一轮就因此退到了「另开窗口」）。

**② 开关握在自己手里，别绕道。** ComfyUI 是本应用 spawn 的，启动参数带上
`--enable-cors-header` 就会改挂 `create_cors_middleware()`——跨源不再 403，并回
`Access-Control-Allow-Origin`（`src/lib/comfyui/lifecycle-derive.ts` 的
`withEmbedClearanceFlag` / `COMFY_EMBED_FLAG`，在 `buildSpawnArgs` 里统一注入、
幂等不重复）。**正常路径下 ComfyUI 一定能被内嵌**，不应该出现「打不开就弹第二个
窗口」这种绕道（用户明确要求「不要打开另一个窗口，我只要多页签的形式」）。

因此约定：

- **探测必须模拟 iframe 视角**：`probeComfyEmbeddable` 的请求要带 `Origin` 头。
  裸探测（无 `Origin`）会拿到 200，把「会被 403」误判成「可嵌」——这正是上一轮
  观测盲区。判读优先级：`403` → 明确不可嵌并点明该开 `--enable-cors-header`；
  `Access-Control-Allow-Origin` 有值 → 可嵌；再退到 CSP `frame-ancestors` /
  `X-Frame-Options`；拿不到任何放行证据时**按不可嵌处理**（不赌）。
- **判据在服务端**：`src/lib/comfy/comfy-embed.ts` 纯函数（`judgeEmbeddable` /
  `frameAncestorsAllows` / `parseXFrameOptions`），经 tRPC `setting.comfyEmbeddable`
  暴露（宿主页把 `window.location.origin` 传上去做同源判定）。为什么不能放页面上：
  跨源读不到被嵌页响应头，iframe 的 `error` / `load` 事件都不带原因，「被拒」与
  「内容为空」在 JS 里长得一样。客户端网络层收口 `src/lib/comfy/comfy-tab-client.ts`。
- **「打开查看」这条决策路径只有两档，且都留在同一个窗口**：
  `decideComfyTabOpen` 返回 `embed`（内嵌页签）或 `blocked`（**仍在页签内**渲染
  可读说明：成因 + 下一步）。这条路径**不允许**另开独立窗口、也**不允许自动跳
  系统浏览器**——那违背「像文件管理器那样多页签」的目标。`blocked` 只用于
  「外部实例不受本应用参数控制」这类边缘情形。
  页签模型:`shell-tabs-store` 的 `ShellTab.blockedReason`，渲染见 `ShellTabs.tsx`
  的 `TabBlockedNotice`。
- **系统浏览器是用户主动点的并列出口，不是自动回落**（§12.8.3）：设置页另有
  「在浏览器打开」按钮，点它才跳浏览器；`openComfy()` 那条路径永远不碰浏览器。
- **新增任何内嵌第三方页面（iframe）时照此办理**：先探测、再决定渲染什么，
  不要无条件渲染 iframe —— 空白页签是最难排查的失败形态（没有报错、没有出口）。
- 回归测试：`src/lib/comfy/comfy-embed.test.ts`（判决表逐条钉住，含 403 与「探测必须带
  Origin」）、`src/lib/comfyui/lifecycle-derive.test.ts`（开关注入幂等）、
  `src/app/(main)/settings/hooks/use-settings-page.test.ts`（页签形态三例）、
  `e2e/critical-flows.spec.ts`（可嵌渲染 iframe / 不可嵌给说明，两条都断言不弹窗；
  另有「在浏览器打开」不碰页签一条，见 §12.8.3）。

### 12.8.3 「在浏览器打开」是与页签并列的出口，不是回落

12.8.2 定下「点『打开查看』只出页签」，那条结论容易被顺手读成「本应用永远不许调
系统浏览器」——**这是过度解读，会把用户真正需要的出口一起删掉**。此处把边界写清：

- **禁止的是「自动回落」**：内容嵌不进去就悄悄把用户甩到浏览器（或弹第二个窗口），
  用户既没得到内容、也不知道发生了什么。这是 12.8.2 要杜绝的形态。
- **允许的是「用户主动点的并列出口」**：同一个地址再交给系统默认浏览器打开，
  服务用户放大查看 / 装浏览器插件 / 多屏铺开的场景。它与页签内嵌**并存**，
  不替换、不切换页签、不影响页签那套行为。
- **落地位置**：ComfyUI 状态行（侧栏「ComfyUI」页）的「在浏览器打开」按钮
  （`SettingsPageView.tsx`）→ controller hook `use-settings-page.ts` 的
  `openComfyInBrowser` → tRPC `setting.comfyOpen` →
  `src/lib/comfyui/lifecycle.ts` 的 `openComfyUi` → `src/lib/shell/open-in-browser.ts`
  （`spawn` 命令 + 参数数组，不经 shell 二次引号解析）。
- **地址由服务端自己探**（`openComfyUi` 内部先 `probeComfyUi()`），不采信前端
  state 里的旧 `base` —— 用户点按钮时可能已经隔了很久，端口可能已经变了。
  这也是这个按钮不复用 `setting.openExternal` 的原因：那条端点的地址完全由
  调用方给定，前端拿着过期地址就会打开一个空白浏览器页。
- **视图层不新增 IO**：按钮只调 controller hook 暴露的 action，符合 §17 四层范式。
- 回归：`src/app/(main)/settings/hooks/use-settings-page.test.ts`（「在浏览器打开」
  三例：成功不碰页签 / 未运行的提示 / 打开失败的提示）、
  `e2e/critical-flows.spec.ts`（点它不新增也不切换页签、不弹窗）。

---

### 12.8.4 内嵌方的跨源限制要在「外壳」解决（WebView2 参数）

12.8.2 解决的是「**被嵌方愿不愿意**被嵌」（探测 → 判决 → 可读说明）。但还有一层
在**外壳自己**身上，探测**永远看不到它**：

**现场**：ComfyUI 已经在运行、地址也对、探测判「可嵌」，页签里却只有一句

```
已阻止此内容。请与网站所有者联系以解决此问题。
```

**成因**：应用级页签把 ComfyUI 内嵌进**同一个 WebView**，而两者不同源（端口不同
即跨源）。WebView2 默认按 Chromium 的「不同源不可嵌」执行，直接拒绝渲染该 iframe。
它和 12.8.2 那两个成因的区别是**谁来执行**：403 / XFO / CSP 都是被嵌方发出来的，
服务端探测得到；这一条是宿主自己执行的，探测侧永远是「一切正常」——所以只能修外壳。

**修法**（内嵌被谁拦就修谁，两段都要在）：

- **服务端放行**：ComfyUI 由本应用 spawn 时注入 `--enable-cors-header`（幂等），
  不发 XFO / frame-ancestors，跨源请求不被 403；
- **嵌入方放行**：应用页自己的 CSP 必须有 **`frame-src`** 放行 ComfyUI 的本地源
  （`next.config.js`：`frame-src 'self' http://127.0.0.1:* http://localhost:*`，
  与 tauri.conf.json 的 frame-src 同口径）。frame-src 不写会**回退到
  `default-src 'self'`**，跨端口即跨源被拒——这层拦截发生在嵌入方页面，
  WebView2 的 `--disable-web-security` 也豁免不了（它只关同源策略，不动 CSP）。
  `frame-ancestors 'none'` 是本应用不被别站内嵌的反点击劫持，保持不变。

**两条死路（都已实证并移除/放弃，别再走）**：

- exe 同级 `app.exe.manifest` 的 `per_app_arguments`：不是 WebView2
  官方文档认可的机制（learn.microsoft.com 无此通道），实测参数到不了浏览器
  进程（`msedgewebview2` 命令行无该开关）；`build-launcher` 清空重建
  `start-tauri/` 时该文件还会被抹掉。manifest 机制已整体移除；
- `--disable-web-security`：即便经官方通道（`additionalBrowserArgs`）真的
  下发到浏览器进程（已实证可达），也救不了这个症状——它只关同源策略，
  CSP `frame-src` 该拦还是拦，反而把壳内全部页面的隔离拆了。

**排障实证手段**：起壳后查 `msedgewebview2` 命令行（确认浏览器进程参数）、
`curl -sD - -H "Origin: http://127.0.0.1:3100" -H "Sec-Fetch-Dest: iframe"`
ComfyUI 地址（确认服务端没拦）、`curl -sD -` 应用页地址（确认 CSP frame-src
在放行列表里）。拦嵌入式 iframe 的三方：被嵌方响应头 → 嵌入方页面 CSP →
壳参数，逐层排除。

**门禁**：`tests/comfyui-embed-csp.test.ts` 锁住 frame-src 放行列表、
`frame-ancestors 'none'` 不被放宽、以及 manifest 旧机制不再回流。

**顺带修掉的一个「判不出来偏要说可嵌」**：壳的 main 窗初始 URL 是 `about:blank`，
页面把 `window.location.origin` 传上来时是字符串 `"null"`。`URL` 对非特殊 scheme
会把端口解析成 0，于是 `isSameOrigin("about:blank", "http://localhost:8080")`
返回 **true** —— 判据把「完全不知道」当成「同源、必然可嵌」，页面于是无条件塞
iframe。现在 `judgeEmbeddable` / `probeComfyEmbeddable` 在任一侧不是 http(s) 时
一律判**不可嵌**（且不发无意义的探测请求），回归见 `src/lib/comfy/comfy-embed.test.ts`
的「非 http(s) 源一律判不出」一组。

**失败也要可读、可自查**：不可嵌时页签内的说明里**必须带地址**
（`ShellTab.blockedUrl`）+ 一句「也可以到 设置 → 创作后端 点『在浏览器打开』」。
理由：只剩一句「看不了」时，用户和排查者都无法判断是**外壳**拦的还是 **ComfyUI**
拦的；把地址复制到浏览器能打开 → 拦的是外壳（本条），也打不开 → 拦的是 12.8.2。

### 12.8.5 壳里的 HTML5 拖放：原生处理器会「吃掉」DOM 拖放事件

12.8.2 / 12.8.4 解决的是「页签里的页面**能不能显示**」。这一条解决显示之后的下一个
问题：页内的 HTML5 拖放（ComfyUI 拖入图片 / 工作流）能不能收到事件。

**现场**：应用内打开的 ComfyUI 拖不进图片，而**同一个 ComfyUI 地址在浏览器里整窗
打开拖放正常**；页签本身显示完好、日志无报错，看起来像是「ComfyUI 的拖入功能时好
时坏」。

**成因**：宿主窗口默认挂着 **WebView2 的原生拖放处理器**（wry 的
`drag_drop_handler_enabled` 默认 **true**）。Tauri 自己的 API 文档把这条因果关系
写得很直白——`WebviewWindowBuilder::disable_drag_drop_handler` 的说明是
「Disables the drag and drop handler. **This is required to use HTML5 drag and drop
APIs on the frontend on Windows.**」。处理器一接手，Chromium 就不再走自己的拖放
路径——`dragover` / `drop` **不派发到 DOM**，文件被换成 wry 的回调 `on_drag_drop`，
而本应用没有注册它。页签里的 ComfyUI 完全靠 `drop` 事件的 `dataTransfer.files`，
于是拖进去毫无反应。**「浏览器正常、应用内不正常」这条对照本身就是判据**：两者唯一
的差别就是这一层壳。

**修法**：主窗 builder 显式 `.disable_drag_drop_handler()`（`src-tauri/src/lib.rs`
的 `create_main_window`，函数上方有完整说明）。三点必须一起记住：

- **在宿主窗口上关，不是给 iframe 关**：命中测试落在宿主那个 WebView（`main`）上，
  iframe 只是它内部的一块区域；被拖进来的文件由宿主这一层决定交给 DOM 还是交给
  原生处理器。ComfyUI 自己的独立窗口（`open_comfyui_window` 建的 `comfyui` 窗）
  不承载 iframe，保留默认即可。
- **可以放心关**：本应用没有任何一处消费原生文件拖放——项目画布与工作流库的拖放
  都是**页内拖元素**（自定义 dataTransfer），与文件拖入无关；壳侧也没有注册
  `on_drag_drop`，没人监听 `tauri://drag-drop`。关掉它 = DOM 恢复正常语义 + 少一层
  原生处理器，纯收益。
- **必须重编 Rust 壳**：`cd src-tauri && cargo build --release --features custom-protocol`。
  这类壳侧行为修复只改前端跑旧二进制等于没改（同 12.8.4）。

**门禁**：`tests/comfyui-embed-csp.test.ts`（同族还有页签内嵌的 CSP `frame-src`
放行断言）——那一行 `disable_drag_drop_handler` 被删掉就红，因为没有类型系统能拦住它。

**新增任何「壳里套第三方页面」的容器时照此自检**：先在**浏览器**里把同一地址试一遍
拖放；浏览器正常而应用内无反应，就把嫌疑按「壳参数 / 宿主窗口行为 → 应用页 CSP →
被嵌方响应头」的顺序排，别先去翻被嵌页面的代码。

### 12.8.6 根目录的 git 临时状态文件

12.8.5 收尾，这一条回到最初的问题：**根目录该长什么样**。R9 原来的判据只有
「禁止散落的 `.ps1` 双击入口」（ISSUE #29）。这次补上同一规则的第二个形态。

**现场**：仓库根躺着一份 `.merge_msg`（27 行合并说明），随一次 squash 合并进了
`master`。它不是 git 产生的——git 自己的 `MERGE_MSG` / `COMMIT_EDITMSG` 住在
`.git/` 里，从不进工作区；它是**人手写的一份合并说明**，用 `git commit -F .merge_msg`
喂给提交，提交完忘了删。于是它成了一份「没有人读、不会报错、也不会过期」的入库文件。

**为什么它比一般的垃圾文件更难发现**：它的内容看起来完全正当（一份说清「解了哪几处
冲突」的说明文字），因此**任何按内容判断的判据都抓不住它**——一份合法的设计说明也可以
长这样。它唯一的稳定特征是**名字**：`MERGE_MSG` / `COMMIT_EDITMSG` / `SQUASH_MSG` /
`TAG_EDITMSG` / `MERGE_HEAD` 这一族，出现的位置只可能是 `.git/`。

**判据**（R9 第二个形态，`scripts/gates/check-file-structure.cjs`）：根目录（只看顶层、
不递归）出现这一族名字即阻断，**不区分大小写、带不带前导点都认**。刻意**不**认内容、
**不**扩成「根目录白名单」——完整白名单会变成第二份需要人维护的清单，而这里要拦的
只是一个封闭、有明确出处的名字集合。

**两道防线**：R9 在 pre-commit 拦（对跑钩子的检出）；`.gitignore` 也登记了这几个名字
（对没跑钩子的检出，以及 `git add .` 那一下）。**两道都要**——只有钩子挡不住
`--no-verify`，只有 `.gitignore` 挡不住 `git add -f`。

**回归测试**：`tests/check-file-structure.test.ts`。四条名字各核一次阻断，外加一条
**反面对照**（`merge-msg-notes.md` / `.oxfmtrc.json` 这类根文件放行）——防止把
「名字在一族里」悄悄做成「根目录有额外文件就报」。⚠️ 那半份夹具原先用的是
`.prettierignore` —— 它随 prettier 一起被删之后，对照还在、被对照的东西
已经不存在了（数到的四处之一）：夹具的名字要跟着**现役**的根配置走。

### 12.8.7 加载界面的覆盖范围 = 实际加载的面

12.8.1 管的是「遮住标题行」，这一条管的是同一个问题的另一半：**加载界面铺满了
比它加载的那块内容大得多的区域**。两者的共同前提都是「覆盖范围必须与实际加载面一致」，
区别只在坐标原点（标题行 vs 内容列 / 详情面板）。

**两个现场（都是用户实测，都在工作流库）**：

1. **打开工作流库 → 整条内容列被「加载工作流编辑器…」盖住**。
   画布编辑器是**模态**（`WorkflowCanvasEditor` 在 `open` 为假时渲染 `null`），却
   常驻在 JSX 里 —— 而 `next/dynamic` 的分块是「**一渲染就下载**」，于是「打开工作流库」
   这一步就把 7k 行编辑器拉了下来，它的过渡屏（`absolute inset-0`，吃满内容列）顺势
   盖住左侧列表与右侧详情。用户口径：_这只是部分区域内容加载中，不要用全屏加载窗口_。
   修法：挂载点收进 `{c.editingId && (…)}` —— 不开编辑器就不下载、也就没有过渡屏；
   真的点「编辑」时才付这一次代价。
2. **默认页签落在最重的那个 → 打开每条工作流都拉起画布引擎**（第 2 条）。
   详情四项页签原默认「编辑对外参数」（整个画布预览，下面挂着 `@xyflow/react`）。
   修法两件同批：① 默认页签取 `DETAIL_TABS` 首项（`DEFAULT_DETAIL_TAB`），把最轻的
   「工坊封装」放前面；② 「编辑对外参数 / 实际使用」共用的那份常驻实例改成**首次访问
   才挂载**（`controller.canvasMounted`）——`hidden` 只藏不卸载，重物照样执行，
   要的是**不渲染**。

**为什么不能靠「加 `hidden`」解决**：`hidden`（`display:none`）省的是绘制，不是执行 ——
那棵子树里的 effect、`dynamic()` 的分块下载、画布引擎的实例化全都照跑。「某个页签没被
选中」这件事要落到**挂载与否**上，不是可见性上。

**与的关系**： 第 3 条把编辑器的**过渡屏**从 `fixed inset-0`
（盖住侧栏与页签）收到 `absolute inset-0`（只盖内容列）—— 那时它默认「过渡屏在编辑器要开
的时候出现」。本条补上的是后半句：**编辑器没开的时候，那段过渡屏压根不该存在**。

**判据与边界**：回归钉在源码上（`WorkflowLibraryLayout.test.tsx` 的「局部加载不许用整列
加载界面」一档 + `WorkflowLibraryDetailTabs.test.tsx` 的默认页签断言）—— 这类「渲染面大于
加载面」的缺陷**目前没有通用机器判据**，因为「这个 `dynamic` 的目标是不是条件性浮层」
只有读代码才知道；逐处补源码断言是当前的出口。**别为此新写启发式扫描器**（会误报一片，
本身又成了一份会静默失效的清单 —— 同 §12.18 的收束口径）。

### 12.8.8 本机作业目录 `.tmp/`：按生产者分目录，根上不散落

**定位**：`.tmp/` 是仓库根下的**本机作业目录**——机器本地、gitignored（`.gitignore` 的
`.tmp/`）、**可以整体随时删除**。它里面的任何东西都**不是事实的出处**：真正的证据要么在
版本库里，要么在平台侧，要么在 `.git/` 的机器本地状态文件里（如 `comfy-premerge-proof.json`，
§13.6.2.1）。删掉整个 `.tmp/` 不应让任何判据变红——会红的说明有东西放错了地方。

**布局：每个生产者一个子目录**，根上**不散落文件**：

| 子目录                  | 生产者                                         | 内容                                                            |
| ----------------------- | ---------------------------------------------- | --------------------------------------------------------------- |
| `.tmp/issues/<号>/`     | `pnpm ship --fetch-issue <号>`                 | `issue.md` / `comments.md` / `imgs/`（单子正文、评论与图片）    |
| `.tmp/timing/`          | 钩子/门禁耗时账                                | `comfy-precommit-timing.jsonl` / `comfy-premerge-timing.jsonl`  |
| `.tmp/issue-drafts/`    | 建单前的正文草稿（`ship --new-issue` 的输入）  | `*.md`（随单子入库之后草稿可删）                                |
| `.tmp/ship/`            | ship 的提交信息 / PR 正文 / 评论草稿           | `commit-msg-*` / `ship-msg-*` / `ship-pr-*` / `comment-*`       |
| `.tmp/ship-notes/`      | 交付总结与关单说明                             | `*-fix-report.md` / `*-close.md` / `pr-*-message.md`            |
| `.tmp/screenshots/`     | UI 交付截图与页面快照                          | `*.png` / `*.html` / `*.url`                                    |
| `.tmp/diagnostics/`     | 门禁 / 测试 / 构建的诊断输出                   | `*.log` / `*-out.txt`（tsc / lint / vitest / premerge 等）      |
| `.tmp/probes/`          | 一次性探针脚本与 patch                         | `*.mjs` / `*.patch` / `*.json` / `gate-*.txt`                   |
| `.tmp/new-issues/`      | 建单正文草稿与关单说明（早于 `issue-drafts/`） | `*.md`（slug 命名：`n*-*` / `r*-*` 建单，`<号>-close.md` 关单） |
| `.tmp/screenshot-seed/` | 截图取景用的临时种子数据脚本                   | `*.mjs`（往本地库插演示数据，截完即删）                         |

**为什么根上不许散落**：`.tmp/` 不入库、任何门禁都看不见它，散落文件的归属只能靠人记 ——
而「会话结束就忘」正是它越堆越乱的原因（立案现场：一份并行的检出里，`commit-msg-*.txt` /
`comment-*.md` / `ghlogs.txt` 等三十多个散文件直接躺在 `.tmp/` 根上，同一类材料还同时存在
「散文件」与「规范子目录」两种落点）。**新生产者动手前先立自己的子目录**：临时草稿要么进
自己生产者的子目录，要么用完即删；会话/代理留下的临时探针仍按 AGENTS「快速排障」的口径进
`.workbuddy/`（在 lint 与 vitest 的收集面之外）。

**清理**：整个 `.tmp/` 随时可删（它不是缓存、没有增量状态，删了顶多下次重新抓）。各生产者
自己的重跑语义是「同路径重写」，不依赖历史残留。

### 12.9 命名约定执行记录

12.6 的"组件文件 PascalCase"于 2026-08-29 补齐执行：19 个 kebab-case 组件文件已改名
（`toast-provider` → `ToastProvider`、`workflow-editor-inner` → `WorkflowEditorInner`、
`workflow-edge` → `WorkflowEdge` 等），消费方 import 同步更新。kebab-case 保留给**非组件模块**
（`log-store.ts`、`workflow-utils.ts`、`use-project-manager.ts`）——判断标准是文件是否承载
React 组件，而不是后缀。

---

---

### 12.10 Next 16 代理约定：`src/proxy.ts`

Next 16 起 `middleware` 文件约定已废弃，**每次构建固定打一条 deprecation 警告**，
继任约定名是 `proxy`（语义等价，官方提供 `@next/codemod middleware-to-proxy`）。

**本仓库现状**：`src/proxy.ts` 只做透传（`return NextResponse.next()`）——本应用是
本机单用户桌面壳，不做登录墙，鉴权由 tRPC `authedProcedure` 与服务端
`getServerUser()` 在各自路由内处理。`/api/*` 也刻意不在这里拦。

**为什么不直接删掉这个文件**：删了同样能消警告，但会连带丢掉 `config.matcher`
这份「哪些路径将来要走代理」的声明——它是给后来人留的落点（要加鉴权 / 重写头 /
路由分流时改这里，而不是再发明一层）。因此约定是「**改名保留 + driver 改称
`proxy`**」。

**三条硬约束**

| 约束                                              | 理由                                                                      | 门禁 |
| ------------------------------------------------- | ------------------------------------------------------------------------- | ---- |
| 文件名必须是 `proxy.ts`，不能写回 `middleware.ts` | 写回 = 重新吃 deprecation 警告（「消警告」被当成「消需求」的典型误修）    | R11  |
| 必须放在 `src/` 根、与 `app/` 同级                | 放进 `app/` 或更深目录 Next**不会加载**：文件在、代理不在，构建期毫无提示 | R11  |
| 文件不得删除                                      | 删掉 = 代理落点与 `matcher` 一起消失，同样静默                            | R11  |

> `src/proxy.ts` 是 Next 的**框架保留名**（不能改成 kebab-case 的其它名字），
> 因此 R2（`.ts` 模块须 kebab-case）对它显式豁免——由 `scripts/gates/check-file-structure.cjs`
> 的 `R2_EXEMPT` 承担，豁免与 R11 是一对：**豁免了命名，就必须补位置与存在性判据**，
> 否则「豁免」会变成「改名/挪走后静默失效」的缺口。规则见 §12.8「提交防线」与
> `tests/check-file-structure.test.ts` 的 R11 用例组。

**连带更新**：`src/proxy.ts` 在 Next 16 默认且只支持 **Node.js runtime**；本仓没有任何
Edge 路由 ⇒ `src/sentry.edge.config.ts` 已删除，`src/instrumentation.ts` 不再有
`NEXT_RUNTIME === "edge"` 分支。proxy 的异常由 `sentry.server.config.ts`（Node）承接；
契约见 `tests/next-proxy-runtime.test.ts`（无 Edge 路由 / 无 edge 分支 / 旧配置不存在）。

### 12.11 源码里禁止内嵌控制字符（NUL 让整个文件变二进制，机器强制）

**判据一句话**：`src/**` 的 `.ts` / `.tsx` 源码里，**不得出现制表符 / 换行 / 回车以外的
控制字符**（NUL 及其它 C0 码位、DEL、C1 区）。要表达一个 NUL，写**转义形式** `"\u0000"`
（那是 6 个可见字符），不要往文件里塞一个真的字节。
执行者 = `scripts/gates/check-file-structure.cjs` 的 R12。

**为什么这不是洁癖**：源码里带一个真的 NUL 字节，git 与工具链会把这个文件**整体**
当成二进制——而「被判成二进制」是一堆**静默**后果的开关：

| 环节                   | 带 NUL 时的表现                                                         |
| ---------------------- | ----------------------------------------------------------------------- |
| `git diff`             | 只回一句 `Binary files a/… and b/… differ`，**改动内容一个字都看不到**  |
| `git show --stat`      | 该文件行数栏显示 `Bin 0 -> 0 bytes`（或其他 bin 统计），评审拿不到 diff |
| `grep -rn` / `ripgrep` | **默认直接跳过**整个文件，`grep -rn "某符号" src` 永远搜不到它          |
| 编辑器 / 代码浏览器    | 不语法高亮、不显示行号，部分模式下整文件被当成乱码                      |

最坏的一档是**评审失效**：一份带 NUL 的改动在 PR 里「看不出改了什么」，而 CI 全是绿的
（`tsc` / `eslint` / `vitest` 都照常读得懂这个字节），于是问题要到很久以后才被发现。

**来源与真实事故**：这类 NUL 几乎都不是有意写进去的，而是**用 NUL 当占位符哨兵**留下的。
本仓库当年自研的那套 markdown 渲染器（`src/lib/comfyui/markdown.ts`，
已整块迁到 `src/lib/markdown/`）的行内代码暂存就是这种写法——它用 `\0CODE<n>\0`
把已渲染的 `<code>` 片段藏起来，好让后续几步正则「看不见」代码正文。

> 那个模块此后又走了两步：先把哨兵换成可打印的 `<数字 id>`（形状与 NUL 同构、
> 隔离效果逐条相同），再把整块渲染交给 `marked` + `DOMPurify`（**不再需要哨兵**
> —— 隔离由分词器保证，不是由一串正则的顺序保证）。规则本身不变：**要表达 NUL
> 就写转义 `"\u0000"`，永远不要往源码里嵌一个真字节。**

**替代写法（同构，可读性与评审都回来）**：哨兵只需要满足「**接下来跑的正则命中不了它**」，
这一点用一个可打印的形式同样成立 —— 纯 ASCII，既没有反引号、也没有 `*` `_` `[` `&lt;`
（后续那几组正则的全部触发字符），隔离效果与 NUL **逐条相同**，而 `git diff`
与 `grep` 都恢复可用。

```ts
// ❌ 用真的 NUL（文件从此是二进制，git diff 只回「Binary files differ」）
return `\0CODE${idx}\0`;            // 源码里是一个 0x00 字节
text.replace(/\0CODE(\d+)\0/g, …)

// ✅ 可打印哨兵：隔离效果同构，文件保持纯文本
return `<${idx}>`;                  // 正文是先 escapeHtml 过的，只有正文能产生字面量 <n>
text.replace(/<(\d+)>/g, …)
```

> **选哨兵形状时的通用判据**：列出**接下来还要跑的每一组正则**，哨兵必须一个都不命中；
> 同时要确认「用户内容不可能伪造出同样的形状」——本处正文是先 `escapeHtml` 过的，
> 用户写 `<0>` 到了这一步是 `&lt;0&gt;`，永远撞不上恢复用的 `<(\d+)>`。
> 两条都过了，这个形状就和 NUL 一样安全，而且不把文件变成二进制。

**门禁（R12）**：`scripts/gates/check-file-structure.cjs` 扫描 `src/**` 的 `.ts` / `.tsx`，
按**码位**（而不是按字节串匹配）判定，命中即阻断并点名 `文件:行 → U+00xx`。豁免
只有制表符 / 换行 / 回车（源码里的正常排版）。规则由 pre-commit 的 D 组
「文件结构硬规则(R1-R12，R5 硬闸)」这一步强制（R12 是它的一条子规则）；回归测试见 `tests/check-file-structure.test.ts`
的 R12 用例组（真的往临时工作区写 NUL 字节，断言被拦；转义写法与制表符放行）。

> **为什么从「按字符串找 `\0CODE`」改判「按码位找控制字符」**：前者只认得某一种
> 哨兵形状，换一个形状就静默失效；后者是这条规则真正的判据——**文件里有没有不可见的
> 控制字节**，与它被用来干什么无关。判据写成形状，等于把门禁挂在实现细节上。
