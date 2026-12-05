## Added

- **新增「逐界面设计审计」工具（ISSUE #6085）**：把「按文件判」的设计判据重新归并成
  **按屏**的读数，并给 §3.16.2 第 7–11 条（长文本看全 / 空错载三句话 / 焦点环 / 触控目标 /
  图标体系）各给一条**逐处**探针。
  - `scripts/gates/screen-inventory.cjs`：从代码**派生**界面清单 —— 导航注册表的
    `WorkspaceView` 联合类型 → `LazyViews.tsx` 的懒加载声明 → `WorkspaceViewStack.tsx`
    的视图分支 → `SettingsPageView.tsx` 的分区表，再落到每一屏的文件集（静态 import 闭包，
    限视图层，不穿过 barrel）。实测覆盖 **27 个导航视图 + 12 个设置分区 + 8 个附属界面 = 47 屏**；
    少一屏即报错（清单不会静默缩水的理由是它从代码现算）。
  - `scripts/gates/screen-audit.cjs`：`pnpm design:audit`（`--screen <视图 id>` 单屏、
    `--json` 结构化）。机器读数那一栏取**既有判据的原值**（`check-visual-rhythm` 的
    `scanCode` / `check-design-slop` 的 `scanSlop`）与**同一份登记表**，本工具不重判任何一条
    规则（§12.20「入口只编排，不发明第二套判定」）；被两屏以上共用的文件单列一份，
    不逐屏重复提单。
  - **三层拆分**（§12.6 R5 的 900 行硬闸）：入口 `screen-audit.cjs` 只做编排 + 报告 + CLI，
    探针声明层在 `screen-audit-probes.cjs`，机器事实层在 `screen-audit-facts.cjs`（依赖单向）。
  - **闭包是传递的**：入口 → 直接 import → 再下一层都要进审计面（实测：修之前历史屏的文件集
    里没有 `HistoryTaskCard.tsx` —— 它是 `HistoryVirtualCardGrid.tsx` 的直接 import，
    而 `seen` 在出队时就把它标成「已处理」，于是它的 import 永远没被展开；
    附属界面那一支同样按闭包展开，浮层里的行组件 / 子面板不再缺席）。
    覆盖面从 227 份视图层文件升到 **468 份**。
  - **共享件归属恒按全清单算**：`--screen <某一屏>` 不会把全仓共用的文件算成这一屏的独占件
    —— 否则同一处问题在逐屏运行时会被重复看见（共享桶要避免的正是这件事）。
  - **候选不是判决**：探针命中的是「这一处值得人看一眼」，判级（P0–P3）与取舍仍归人 / agent，
    提单前逐条读代码确认 —— 探针给 `文件:行 + 证据 + 建议修法`，不替人下结论。
  - **图标探针排除「绘制面」**：用 svg 当画布的那类（精灵图的网格叠加层：
    `viewBox={`0 0 ${columns} ${rows}`}` + `preserveAspectRatio="none"`）不是图标，
    实测曾被误报成「手写图标」。
  - Windows 侧薄入口 `scripts/gates/screen-audit.ps1`（定位 → 转交 → 透传退出码，编排在 Node 侧）。
  - 登记面：`.gate-executor-ledger.json` 的 `onDemand` / `notGates`、`.on-demand-duties.json`
    的按需档、规范 `03` §3.16.4 增补执行者、§9.5 跨平台动作对照表新增一行。
  - 用例 `tests/screen-audit.test.ts`（31 条）：清单覆盖、五条探针的命中与不命中、
    「候选必须被标成候选」、剥注释保留行号、拆层后入口不丢导出、三层各自在 900 行硬闸之内、
    共享件归属在全量运行与单屏运行之间一致、闭包是传递的、绘制面不算图标。
