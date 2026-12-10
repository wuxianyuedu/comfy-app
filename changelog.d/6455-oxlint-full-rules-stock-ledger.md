## Changed

- **「全规则档」余下 35 条有存量的规则一次全开，存量按逐字文件路径挂账**（判决面
  `oxlint.parity.config.mjs`，**784 → 819 条规则**；本单只 +35，另 +374 是并行落地的
  react-doctor 那批 #6463）。这 35 条是 `oxlint-config-awesomeness`
  里本仓挂得上、判决面此前没开、全仓有命中的那一批；一次全开会让判决口从 0 诊断变成
  **9014 处 / 2042 份**（2026-12-10 根目录 `--type-aware` 探针，
  合并 `af6c16aeb` 后重测），`pnpm lint` 当场红 ——
  所以走 T1 语义规则批（#3167）那套：**规则本体开在 `rules:`**（新代码必须遵守），
  **存量在 `overrides[]` 里按逐字路径挂账**（不是 glob，新增文件不自动继承豁免）。
  规则值与选项照抄预设（`no-unnecessary-condition` 的 `allowConstantLoopConditions`、
  `max-lines` 400 行、`function-component-definition` 的 `arrow-function` 等），只抬 severity。
- 规则本体与逐文件名单同一份出处：`scripts/lib/oxlint-full-ruleset-stock.mjs` +
  `scripts/lib/oxlint-full-ruleset-stock/`（一条规则一份 `{ 路径: 处数 }`；超 380 行按份切，
  只为守住 `max-lines` 400 行 —— 台账不给自己开豁免）。清一份删一行，整条清完删模块与
  `LEDGER` 那一行；批次切法（A 小件 19 条 / B 中等 6 条 / C 规模类 5 条 / D 大件 5 条）与
  逐条读数写进 `docs/audits/2026-11-04-oxlint-t1-burndown.md` §4.2 / §4.5，逐文件明细不抄第二份。
- 挂账名单的逐字路径要转 glob 才能交给 `overrides[].files`：`[...path]` / `[id]` 的方括号是
  字符类语法，原样写进去那份文件直接漏出判决面（实测 `src/app/api/generated/[...path]/route.ts`
  照旧报 `no-unnecessary-condition`）。模块里统一 `[` → `[[]`、`]` → `[]]`。
- `AGENTS.md` 的 lint 面读数同步到 445 条，构成改为指向台账 §四（原先那行「384 条」的
  算术账已经和实际清单对不上）。
- 新增 `tests/oxlint-full-ruleset-stock.test.ts`（6 条）：把两个**不会让 lint 变红**的失效方向
  判死 —— 规则名写错前缀（`eslint/no-console` 这种拼法 oxlint 只静默不判，本单实现时真踩到过）
  与名单指向已删的文件（死豁免）；逐文件处数只存一份，台账指过去而不另抄。

## Fixed

- **master 上的死豁免（全仓 lint 退 1）**：`oxlint.config.ts` 那条
  `oxlint-disable-next-line oxc/no-map-spread` 压在一条**判决面没开**的 perf 规则上，
  `reportUnusedDisableDirectives` 把它报成 `Unused oxlint-disable directive` ⇒ `pnpm lint`
  （`--deny-warnings`）退 1。该指令在评估尺里是要压的真命中、在判决面里一个都压不住，
  两头不可能同时成立；改成 `for` 循环写浅拷贝，两个面都干净，指令与理由一起删掉。

## 验收（2026-12-10 实测）

- `pnpm lint`（全仓 `--type-aware --deny-warnings`，与 CI 逐字同一张面）**exit 0**，45s；
- 把挂账块整批摘掉再扫 ⇒ **35 条 / 9014 处、逐文件处数与读数表逐条相等**（挂账既没多也没漏，
  且 35 条都真的在判 —— 不是「写了个不存在的规则名」的假绿）；
- 正控：新建一份带 `console.log` + `v!.a` 的文件 ⇒ 当场报 `eslint(no-console)` +
  `typescript(no-non-null-assertion)`。
