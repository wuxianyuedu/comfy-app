## Added

- **「全量 lint 的两侧复算」有了只读入口**（#5550）：`pnpm check:lint:recompute`
  （`scripts/gates/recompute-lint.mjs`）。命令从 `package.json` 的 `lint` **现读**、
  经 `resolveCommandInvocation` 解析成这台机器上真起得来的形态、再整条交给
  `base-check --json` 判归属；`--no-baseline` 只量本检出。它把三道会**静默给出
  假结论**的坑一次接掉：沿脚本名交 `pnpm run lint` 必 127、沿钩子标签解析不出
  `run_group` 的 argv、`base-check` 只在本检出红时才量基线（于是「本检出绿 + 基线红」
  那一形拿不到基线读数）。`base-check` 报的 `current-green` 在这里被如实降成
  `unchecked`（**没量过 ≠ 绿**）。
- 同批登记四处：`package.json` 的 `check:lint:recompute`、`quality-gate.mjs` 的
  `lintRecompute`（`run: false`）、`.on-demand-duties.json` 的 `lint-recompute` ——
  三份互核由 `check-on-demand-duties.cjs` 双向核对。
  `quality-gate.ps1` 的 `lintRecompute`（`Run = $false`）是第四处 —— 两侧门禁名集合由
  `tests/ps1-consistency.test.ts` 对账，只改 `.mjs` 会让 Windows 双击入口在按名字点名时
  报「参数不在可选集合内」，而两侧谁都不会红（PR #5582 的第二轮 GA 就是红在这一条上）。
- `.gate-executor-ledger.json` 的 `notGates` 里那条 `recompute-lint.mjs` 已摘掉：它同时又被
  登记成「有执行者」（`quality-gate.mjs` 的 `lintRecompute`），而 `check-gate-executors.cjs`
  双向拦这两张表 —— 「不是判据」这句话已经自相矛盾（GA 的重档静态判据就是红在这一条上）。
- 用例 `tests/gates-recompute-lint.test.ts`（17 条）：钉住「命令从 package.json 现读
  且剥一层转发」「扫描面原样交出去（不做花括号展开）」「`ENOBUFS` / `ENOENT` 这类
  spawn 失败落 `did-not-run` 而不是红」「`base-check` 的 `current-green` 降成
  `unchecked` 且说明写在 note 里」「预算与 64MB `maxBuffer` 真给到子进程」。

## Fixed

- 本轮 GA 与平台两侧的红都在下面三条里（同一件事的三个面）。顺带记下两条本轮实测的存量问题，
  已分别立案：`#5569`（`base-check` 的判据执行器没有 `maxBuffer`，判据输出超 1MB 时
  `ENOBUFS` 被归一成 127「找不到模块」，**红被读成没跑起来**）、`#5573`
  （`package.json` 的扫描面把根目录 `*.config.*` 静默丢了，`next.config.js:48` 那条
  死豁免一旦被真正扫到，三处执行者会同时退 1）。
- CI 侧那一条红（`判据执行者台账`）：`quality-gate.mjs` 的 `lintRecompute` 原先写
  `args: ["check:lint:recompute"]`（pnpm 脚本名），而 `gate-chain-scripts.cjs` 只从
  `args:` 里收 `scripts/<x>` 的 basename ⇒ 这份判据在门禁链的账上**根本不存在**。
  两处后果同时成立：台账先按「有执行者」判红（它连注释里的脚本名都收），
  而真正的问题是链上看不见它。`args` 改成 `["./recompute-lint.mjs"]`（与
  `quality-gate.ps1` 那一行逐字对齐，两条入口跑的是同一条命令）。
- 同一轮补上两处漏登记：`.gate-executor-ledger.json` 里它登记在 `notGates`（「不是判据」）
  —— 它是判定型（三态退码），按 §13.5.12 该登记在 `onDemand`；
  `.on-demand-duties.json` 补 `lint-recompute-ledger` 这一行，让按需档索引双向对上。
- `check-gate-executors.cjs` 取准一条事实：`hasExecutor()` 是基名子串匹配、而它的文本面
  含 `quality-gate.mjs` 全文，于是 gate 表上写了 `run: false` 的那一档也被算成「有执行者」，
  「登记按需召唤」与它并存时必然误报。现在 gate 表 `run: false` 且 `args` 真点中这份脚本的
  项走「按需召唤」那一支（`gateArgsScripts()`），两边空口的仍照旧报红。
- 并发的另一路把口径改成了「两侧都按包脚本名点名」，于是这份判据在**门禁链**上彻底看不见
  （`gate-chain-scripts.cjs` 只收 `scripts/<x>` 字面路径），账上唯一的落点是 `onDemand` ——
  而 `check-gate-executors.cjs` 那两条判据当时都还不认它：⑤ 只看「判据表 ∪ notGates」，
  反向那条只认门禁链那张表。两条同时在说同一件事的两半，中间那一格没人认。现在
  `auditNotGates()` 把 `onDemand` 算进「它在账上」的第三张表，孤儿判定按文件真身
  （`scripts/**`）而不是判据表比，屏幕上那一格念的也是台账在册条数
  （`tests/gate-executors.test.ts` 同一口径改齐）。

- **类型层台账的基线补到实测**（`scripts/gates/.tsc-diagnostic-executors.json` 的
  `gate-executor-claim.baseline["scripts/gates/check-gate-executors.cjs"]`：80 → 91）。
  上一轮 `check-gate-executors.cjs` 新增 11 处 JSDoc / 类型注解（`gateArgsScripts()` 与
  `auditNotGates()` 的第三个入参族），而「声明行零增量」那条判据要**手工**改基线 ——
  `--update` 只许降不许升（让旗标替人回答，这条判据就当场作废）。这一条的执行者是
  `.githooks/pre-commit` 的 D 组「类型层声明 ⇄ 执行者」步，本地默认档不跑它；
  兜住它的是 GA `pr-gate` 的「固定结构用例」格（`tests/tsc-diagnostic-executors.test.ts`
  在 C 组固定清单里，真仓上把判据跑一遍），本轮红的就是这一格。
  新增的 11 处声明都已逐条核过：它们由 `check-gate-executors.cjs` 自己的
  `checkGateExecutors()` 读者收进 tsc 判决面，执行者是 `判据执行者台账` 那一格（§13.5.12）。
