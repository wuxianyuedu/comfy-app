# oxlint 语义规则清账台账（burn-down）

> 口径：规范性 / 语义类规则**现在开**，存量按文件挂账、分批次清，不要求一次清零。
> 判决面 `oxlint.parity.config.mjs`（评估尺 `oxlint.config.ts` 同步开同一组规则）。
> 本文只留**读数、口径与状态**：逐文件明细不入库（挂账名单就是代码本身），
> 逐轮清账流水归 git history 与各批 changelog 碎片，本文不抄第二份。

## 一、规则与批次总览

| 批次 | 规则                                             | 存量处数 | 涉及文件 | 状态                               |
| ---- | ------------------------------------------------ | -------- | -------- | ---------------------------------- |
| B1   | `eslint/no-use-before-define（functions:false）` | 75       | 48       | 已清                               |
| B2   | `no-await-in-loop`                               | 304      | 123      | 已清（保留型：逐行理由留在调用点） |
| B3   | `typescript/require-await`                       | 754      | 188      | 已清                               |
| B4   | `eslint/prefer-named-capture-group`              | 1094     | 332      | 已清（判决面文件级豁免整块删除）   |
| B5   | `typescript/no-unsafe-type-assertion`            | 1496     | 608      | 已清                               |

合计：**3727 处 / 1213 份文件级豁免**（同一文件命中多条规则时逐规则各记一行）。

## 二、开 / 不开口径

| 规则                                  | 结论                          | 证据                                                                                              |
| ------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `typescript/no-unsafe-type-assertion` | 开                            | 1496 处 / 608 份；样本全为真「未校验断言」，无 fixer，需业务侧加类型守卫                          |
| `typescript/require-await`            | 开                            | 754 处 / 188 份；样本全为真「async 函数体内无 await」，误报 0                                     |
| `eslint/prefer-named-capture-group`   | 开                            | 1094 处 / 332 份；样本全为真「匿名捕获组」，无 fixer                                              |
| `no-await-in-loop`                    | 开（预设原 off）              | 真串行 await（轮询 / 分页），属需业务判断的形态 ⇒ 新代码须带禁用理由                              |
| `eslint/no-use-before-define`         | 开，但 `{ functions: false }` | 默认口径的绝大多数是**函数声明前向引用**（hoisting 合法）；关掉 functions 后的存量全是 TDZ 真隐患 |
| `typescript/strict-void-return`       | **不开**                      | 过半数命中是「返回值函数传给 void 回调」（TS 合法形态），规则只有一个选项，无法只留另一半         |

## 三、维度边界（哪些东西不进这套台账）

| 面                              | 处置                                                                                                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2 结构规模类                   | `eslint/complexity` **不开**（命中的是状态机 / 解析器，降复杂度必须重写函数结构）；`max-depth` 见 §4.2                                                                              |
| `unicorn/max-nested-calls`      | 默认 `max: 3` 命中过千，几乎全是链式调用 ⇒ **不开默认口径**                                                                                                                         |
| `typescript/strict-void-return` | 见 §二                                                                                                                                                                              |
| vitest 插件                     | 判决面已启用「建议开」那批（`valid-expect` 配 `maxArgs: 2` 等）；`no-standalone-expect` / `expect-expect` / 两条 globals 规则**不开**（合法用法或方向相反）；噪声档（命中过千）不开 |
| jest 插件                       | 与本仓无关                                                                                                                                                                          |

## 四、全规则档（2026-12-10 读数）

> 起因：单子「oxlint 全规则档 654 条需要启用」。仓库里查不到 654 这个口径，所以按可核实的
> 三层拆开：预设 `oxlint-config-awesomeness` 实测 621 条（开着 559），判决面 400 条；
> 本仓挂得上、判决面没开的是 45 条 —— 就是本节的**工作面**。

### 4.1 免费档（10 条，0 命中，已随本单启用）

`eqeqeq`、`no-throw-literal`、`no-void`、`prefer-promise-reject-errors`、`prefer-template`、
`unicode-bom`、`typescript/consistent-type-definitions`、`typescript/no-import-type-side-effects`、
`unicorn/prefer-node-protocol`、`unicorn/prefer-number-properties`。

判据不是探针自报，是**判决口本身**：抬上去之后 `pnpm lint`（全仓 `--type-aware`）exit 0。
规则清单落在 `scripts/lib/oxlint-full-ruleset-batch.mjs`。

### 4.2 有存量（35 条 / 9014 处 / 2042 份 ⇒ 已开规则 + 挂账，存量已清零）

根目录 `--type-aware` 探针，面 = `src tests scripts e2e tools .storybook` + 根级 `*.config.*`。
**探针配置必须放在仓库根**：override 的 `files` 按配置文件所在目录解析，放在 `.tmp/` 里只会扫到
`.tmp/` 自己（「0 命中」其实是「没扫到」）。

**状态：已开、存量已清。** 35 条规则本体在判决面 `rules:`（值照抄预设、severity 抬到 error），
逐文件挂账已归零（`scripts/lib/oxlint-full-ruleset-stock.mjs` 的 `fullRulesetStock` 为空数组，
那 35 条按新代码继续判）。**逐文件明细只放模块里，本文不抄第二份**；清账批次的历史在 git 与
各批 changelog 碎片里。

读数（2026-12-10，开规则时的存量）：

| 批  | 规则                                                                     | 处数     | 份数                                   | 清账形状                   |
| --- | ------------------------------------------------------------------------ | -------- | -------------------------------------- | -------------------------- |
| A   | 19 条 ≤26 处的小件                                                       | 160      | 109 / 105                              | 改写 / 换写法 / 逐行补理由 |
| B   | 6 条中等件（`no-shadow`、`max-depth` 等）                                | 686      | 369 / 320                              | 改名 / 拆函数              |
| C   | 5 条结构规模类（`curly`、`array-type`、`max-lines`）                     | 1976     | 747 / 629                              | `--fix` 吃大半，其余人看   |
| D   | 5 条大件（`no-console` / `filename-case` / 两条 TS 类型感知 / 组件声明） | 6192     | 2321 / 1644                            | 按文件分批                 |
| —   | **合计 35 条**                                                           | **9014** | **3546**（按规则计）/ **2042**（去重） | —                          |

**读数口径的两个坑**（都踩过，记下来）：

1. 探针要**声明与判决面同口径的选项与全局**（`allowConstantLoopConditions`、`arrow-function`、
   `globals: { window: "readonly" }`）—— 漏抄，读数就不是同一件事，「0 命中」变成「没扫到」。
2. 挂账名单是逐字路径，但 `overrides[].files` 是 **glob**：`[...path]` / `[id]` 的方括号会被当
   字符类，那份文件直接漏出判决面。模块里统一转 `[[]` / `[]]` 再交给配置（`toGlobPattern`）。

**判据不是探针自报，是判决口本身**：`pnpm lint`（全仓 `--type-aware --deny-warnings`）exit 0；
把挂账块摘掉再扫，条数与逐文件处数和读数相等（挂账既没多也没漏，且规则真的在判）；
正控：新建一份带 `console.log` + 非空断言的文件当场红。

### 4.3 插件面：`react-doctor`

预设 4.7.1 的 701 条里属外部 jsPlugin 的共 460 条（`react-doctor` 432、`anti-slop` 17、
`perfectionist` 6、`awesomeness` 2、`@nkzw` 1、`no-only-tests` 1、`unused-imports` 1）。

- `perfectionist` / `@nkzw` / `no-only-tests` **不装**（已被既有判据守着，或为一条规则加依赖不划算）；
- `react-doctor` 那 432 条按根级探针实测：**374 条 0 命中** ⇒ 抬成判决项
  （`scripts/lib/oxlint-full-ruleset-batch.mjs` 的 `reactDoctorFreeTier`，文件面 `src/**`）；
  **55 条有存量** ⇒ 规则本体开给 `src/**` 新代码、存量按**逐字文件路径**挂账
  （`scripts/lib/oxlint-react-doctor-ledger.mjs` + `-p1` / `-p2` / `-p3` 分份）；
  `no-async-event-handler-without-reentry-guard` 那 1 处落在 `src` 外 ⇒ 对判决面就是零命中；
- `anti-slop` 那 16 条开着：5192 处 / 约 2300 份，撞的是既有策略（`tests/**` 大量 `vi.mock`、
  tRPC 边界层大量 `unknown`）⇒ **判「不开」**，留给「安全边界策略」那一类单子重新拍口径。

**⚠️ 判据是谁在守**：`tests/oxlint-react-doctor-ledger.test.ts` 钉死「挂账每条在判决面至少有一处
非 off」（防空豁免）与「挂账每条路径都在盘上」（防死路径）；`tests/oxlint-full-ruleset-stock.test.ts`
守那 35 条非插件面。两份都指向本节的 §4.2 / §4.4。

### 4.4 挂账名单就是唯一的逐条读数处

逐文件明细只住在模块里（`scripts/lib/oxlint-full-ruleset-stock.mjs` 与
`scripts/lib/oxlint-react-doctor-ledger.mjs` 及其 `-p1` / `-p2` / `-p3` 分份），本文不抄第二份 —— 3500+ 行的表与模块重复，
两次维护必然漂移。清一份删一行；新增文件不继承豁免（名单是逐字路径，不是 glob）。

挂账条目的方括号路径必须写成 `String.raw` 模板字面量并转义（`[` → `[[]`、`]` → `[]]`），
否则 oxlint 会把它们当 glob 字符类、匹配不到文件。

### 4.5 清账已完成（状态）

2026-12-21 起：`fullRulesetStock` 归零、`oxlint-disable max-lines` 全仓归零、
react-doctor 那 55 条规则的存量按逐字路径继续挂账并逐批下降。
清账的**切法与优先级**（小件先清 / 结构规模类跟上 / 大件按文件啃）照旧，但本台账不再逐年逐刀记流水。

**不翻案**：`typescript/strict-void-return`（判过「不开」）与实现为空的
`unicorn/no-useless-length-check`，不因「全规则档」重启。
