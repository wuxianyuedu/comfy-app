## Changed

- **格式硬闸的判面加上 `.md` / `.json`，全量档改成整仓一次扫（ISSUE #6737）**：
  `check-format.cjs` 的 `GLOBS` 从 `.ts/.tsx/.js/.jsx/.mjs/.cjs/.mdx` 扩到**再含
  `**/*.md` 与 `**/*.json`**；全量档的枚举从「逐 `SCAN_ROOTS` 五个目录」改成
  `oxfmt --check .`（整仓一次扫，oxfmt 自己认 `.gitignore`），判决面照旧由同一份
  `GLOBS` ∖ `IGNORE_GLOBS` 收口。`package.json` 的 `format:write` 同步换成同一份扩展名面。
- **现场是「重排撑不过一次别人的提交」**：全库重排（#6706 / `3f01d123c`）落地后主干又进
  几笔，git 自动合并把没格式化的 5 个 changelog 碎片 + 13 章正文 + 执行者台账 JSON 带了
  进来，`oxfmt --check .` 立刻回到 7 份；而两档判面都不含 `.md`，`--staged` 还念「未触及
  扫描面，跳过」。这一笔把那 7 份格式化，同时把面补上。
- **代价**：此后任何 PR 只要碰 `.md` / `.json`（包括手写的 changelog 碎片）就必须过 oxfmt。
- **夹具侧的连带修正**：`defineGateRepo` 写进每个沙箱的那份 `package.json`
  （`SANDBOX_PACKAGE_MARKER`）在 `.json` 进面之后**必须自身合规** —— 否则「全库格式干净 ⇒
  通过」那两条用例是被夹具自己绊倒的（PR 上 CI 实测两轮红，报错只有 `expected 1 to be 0`
  加一行 `package.json`，读不出「是夹具脏了」）。标记改成 oxfmt 对 `.json` 的规范形态
  （多行、两空格缩进），并补两条**在 win32 上也跑**的用例：沙箱那批整块被
  `SANDBOX_POSIX_ONLY` 跳过，守卫放进那一块等于本地永远看不到它红；负控（同一份标记
  压成紧凑形态必须判红）证明那次 oxfmt 调用真的在看这份文件，不是「0 个文件」上的假绿。
- **没进面的四类**各有消费者、单独跟进：`src-tauri/splash-assets/*.html`（耦合硬规则 5 的
  重编壳）、`pnpm-workspace.yaml`、`.gitleaks.toml`、以及 `drizzle/**`（`drizzle-kit` 写
  的快照，进了 `IGNORE_GLOBS`）。
- 台账 `--update` 会写丢 `notGates`（实测 447 条 → 0、`onDemand` 6 → 2），已另立 #6740，
  与本笔无关。
