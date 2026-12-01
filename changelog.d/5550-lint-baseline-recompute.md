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

- 无（本条只加读数入口，不改任何判据、不改扫描面）。顺带记下两条本轮实测的存量问题，
  已分别立案：`#5569`（`base-check` 的判据执行器没有 `maxBuffer`，判据输出超 1MB 时
  `ENOBUFS` 被归一成 127「找不到模块」，**红被读成没跑起来**）、`#5573`
  （`package.json` 的扫描面把根目录 `*.config.*` 静默丢了，`next.config.js:48` 那条
  死豁免一旦被真正扫到，三处执行者会同时退 1）。
