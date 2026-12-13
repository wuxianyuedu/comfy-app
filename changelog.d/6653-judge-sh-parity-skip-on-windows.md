## Fixed

- **`tests/ci-ga-verdict-judge.test.ts` 在 Windows 本机不再假红（#6653，15 条内联 sh 对拍）**：
  本机 PATH 上没有 `sh` ⇒ `runInline()` 用 `execFileSync` 起不了进程、收 0 行输出，那 15 条全报
  `expected [] to deeply equal [...(6)]` —— **红的形状与「判据写错」逐字同形**，而真相是这条判据
  在 Windows 上跑不起来（判据本身没错）。新 clone 的人第一反应会是「判决逻辑坏了」。
  现在本机读数是 **14 绿 + 15 跳过 + 0 红**，Linux 上那 15 条照旧执行。
  - 按**平台**判（`const NO_LOCAL_SH = process.platform === "win32"`），**不按「本机有没有 sh」探测**：
    装了 Git Bash 的 Windows 上 `sh` 可能存在，一探就静默把对拍对象换成 Git Bash 的 `sh` —— 那不再是
    平台 runner 上真正在跑的那一份，等于把判据换弱（#6653 的「换执行者」路线要求先在同一台机器证明
    两份逐字相同，我们没有那个证据）。别名写法沿用 `app-port-vectors-timeout-classification.test.ts`
    的 `needsPosixExec`（#1959）约定。
  - **逐条挂、不整组挂**：#6480 那组里只有「内联那份打出来的自报行…」启进程，同组「旧形状仍认不出」
    是纯文本判据、本机判得了。第一版用 `describe.skipIf` 整组跳，实测多跳 1 条（16 跳 / 12 绿）。
    中途试过的「`NO_LOCAL_SH ? describe.skip : describe` 三元别名」也**否掉了**：
    `tests/conditional-skip-registry.test.ts` 只认「语句起点的 `X.skip`/`X.skipIf(g)(`」与
    「同文件 `const X = it.skipIf(g)` 别名 + 其 `X(` 调用点」两种形状，三元别名落在扫描面之外
    ⇒ 那 14 条会变成**没人登记的暗跳**，正是那档要防的事（代价只是那组体多缩一级、diff 涨到
    233 行，诚实比省眼重要，已改回逐条）。
  - 同批在 `conditional-skip-registry` 登记这一处：`file=tests/ci-ga-verdict-judge.test.ts`、
    `guard=NO_LOCAL_SH`、`count=3`（**站点**数：13 条对拍共用循环体那一处 +「线上那份自报行」+
    #6480 那条）、`tier=platform`。
  - 加一档**全平台都跑**的守卫 `describe("跳过面本身…")`：读**本文件源码文本**钉住两件事
    —— ① `NO_LOCAL_SH` 的定义恰好是 `process.platform === "win32"`（掺进探测就红）；
    ② 跳过站点恰为 3 处 `needsSh(` 且**没有**组级 `describe.skip*(` 站点。
    这里刻意不写 `expect(NO_LOCAL_SH).toBe(process.platform === "win32")` —— 同一表达式自比恒真，
    拦不住任何改动。
