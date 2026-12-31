# 测试与可观测性规范（分篇：Vitest 用例模式）

> 本分篇承接 [11-测试与可观测性.md](11-测试与可观测性.md) 的对应小节；主章保留 §11.1–§11.7 与分篇导航。

### 11.13 用例超时预算：并行变红不等于回归

**判据一句话**：一条用例在全量并行下报 `Test timed out in Nms` 时，先用
`--no-file-parallelism` 隔离重跑再定性——**串行也红才是真红**，串行绿的是预算不够
或资源争用。把「红」直接当回归去改业务逻辑，是本仓库最常见的一类假修。
执行者 = `scripts/gates/base-check.mjs`（第五态 `load-flake`）与 `scripts/affected-tests/run-affected-tests.mjs`（超时形态自动等负载回落 + 隔离复跑）。

**为什么默认值不够**：vitest 的默认预算（用例 5s / 钩子 10s）是按「一个文件几十
毫秒」的假设计量的，而本仓库的门禁用例普遍要 `execFileSync` 真起 Node / git /
oxfmt 子进程，或对全 `src/**` 做一遍可达性扫描。隔离实测的下限就压在 5s 上下：

| 用例（隔离跑的单条最慢值）           | 实测                                       | 默认预算下           |
| ------------------------------------ | ------------------------------------------ | -------------------- |
| 客户端打包可达性（全 src DFS）       | 5469ms                                     | **超时**             |
| 库表就绪判据                         | 4770ms                                     | 贴边（几十 ms 翻车） |
| 死导出清单 `--verify` 自证           | 3729ms                                     | 通过                 |
| 主题令牌（`beforeAll` 现编一份 CSS） | 收口前 7.2s/文件 ⇒ 现在 0.13s/文件（见下） | 原本钩子 10s 贴边    |

`vitest.config.ts` 里的 `testTimeout: 30_000` / `hookTimeout: 45_000` 就是按
「最慢实测值 ×3.6」给的。**这是天花板不是目标**：用例慢到接近它时该优化用例本身
（收窄扫描面、复用子进程），继续抬这个数等于把「真挂死」的检出时间一起放大。
`it()` / `describe()` 上的显式预算优先级更高，不受全局值影响。

**唯一的例外口：临时乘数 `COMFY_TEST_TIMEOUT_SCALE`。** 上面那两句
「不许抬」是纪律，不是不可调整的常数 —— 共享节点上并行 PR 把「等子进程」读成 30s 超时时，
处置不是逐次改大那个字面量（那正是 §13.6.4 的主要敌人：没人知道原来是 30_000、也没人知道
什么时候该收回），而是**乘数 + 缺省 1**：

- `vitest.config.ts` 的 `resolveTimeoutBudget()` 读 `COMFY_TEST_TIMEOUT_SCALE`，
  `testTimeout` / `hookTimeout` 同比例放大；**不设变量时算出来的就是 `30_000` / `45_000`**，
  配置解析结果一个字不变（`tests/test-config-inheritance.test.ts` 钉住这一条）。
- 上限 3 倍，超了 / 非法值**落回 1 并打一行 note**；真的放宽了会打
  `[vitest] 判据预算临时放宽 ×N：…` —— 放宽不改变任何判据，它在读数上只剩这一行。
- 只放宽**判据那一层**。`.cnb.yml` 的 `timeout: 45m` 那几格、`full-suite-run.mjs` 的墙钟、
  Playwright 的 `timeout: 60_000` **一律不动**：它们是「卡死多久有人知道」的护栏，而
  `受影响用例` 那格的 `45m` 实测本来就不承重（同一跑掐在 54.0 分钟，见 §13.6.4）。
- **恢复 = 把 `.cnb.yml` 里那一行删掉**（`vitest.config.ts` 一个字都不用改）。

所以本节那两句「不要抬」仍然成立，只是要读成：**不许在配置里把数字改大**；
要临时买余量就走乘数，并在日志里把它读出来。

**上面那行「主题令牌」是本节口径的一次兑现**：两份 theme 判据的
`beforeAll` 各自把 `globals.css` 全量编译一遍（本机裸跑实测 21109ms、vitest 里 7.2s），
满载时排到 `hookTimeout` 之外 ⇒ **整份 suite 红、里面 35 + 18 条用例一条没跑却被记成
skipped**，而串行隔离重跑全绿 —— 典型的争用假红。修法**不是**再抬一次超时（那行注释
自己就反对），而是把编译的输入源固定住：`tests/helpers/theme-tokens.ts` 改成
`source(none)` + 显式 `@source inline(...)` 钉住判据要读的那几条 utility，并把项目自己的
`@theme` 换成 `@theme static`（v4 默认按「全仓哪里用到过」tree-shake 主题变量，判据不该
依赖这件事 —— 只关扫描的第一版把 `--color-primary-strong` 的浅色档摇没了，`sidebar-state-contrast`
当场红一条）。改后单份 suite 实测 0.13–0.2s，产物里**同名变量取值一条没变**（逐条比对过），
`hookTimeout` 保持 45s 没动。反向判据见 `tests/theme-tokens-compile-source.test.ts`。

**预算解决不了的那一类，杠杆是并发而不是继续加预算**：格式化门禁、启动器门禁
那些**已经自带** 30s / 60s 的用例，在默认并发（16 逻辑核上约 15 个 worker）下照样
能饿红 —— 因为每条用例还要再起一份 Node / git / oxfmt 子进程，超订的部分从
「等 CPU」变成「等子进程」。同一台机器、同一份代码、全量 437 个文件的三档实测
（**这三档是「并发还写死在配置里」那个时代的账** —— 自起
`vitest.config.ts` 的 `maxWorkers` 由 `scripts/ci/ci-load.mjs` 按现场核数推导，
本表按原样保留当账本，不许再当现状引用）：

| 跑法                            | 红文件 | 红用例 | 墙钟 | 说明                         |
| ------------------------------- | ------ | ------ | ---- | ---------------------------- |
| 默认并发 + 默认预算（5s / 10s） | 20     | 42     | 599s | 起点                         |
| 默认并发 + 20s / 30s            | 8      | 18     | 461s | 超时类大幅减少但未归零       |
| `maxWorkers: 8` + 20s / 30s     | 4      | 14     | 659s | **超时类红归零**，剩下全是真 |

`vitest.config.ts` 取第三档。**但「买回红即可归因」这句后来被自己否掉了**——
套件涨到 559 份之后在同一台机器上复跑（master `9392a88f`， 的记录）：

| 跑法                                  | 结果                                                                                                                                                                                                                       | 墙钟            |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `pnpm test`（`maxWorkers: 8`）        | 1 份红，且那 1 条是 `Error: Test timed out in 30000ms`（`tests/ui-primitives-coverage.test.ts`），隔离重跑 65/65 绿；另有 1 条未处理错误 `[vitest-pool]: Failed to start forks worker …LogPanel.test.tsx` 把退出码打成非零 | 707s            |
| `pnpm exec vitest run --maxWorkers=4` | **560 files / 6887 passed + 23 skipped，全绿**                                                                                                                                                                             | 1949s（32m35s） |

也就是：**真断言红已经是 0**（`KNOWN_FAILED_FILES` 也就是空数组，那张登记表的规则见 §11.12），但 8 档并没有把「争用形态的红」
买干净 —— 池子起不动 worker 与单条超时都会以「全绿却退非零」的形态回来。
⇒ 第三档买到的只是「红得少」；**判红仍然要先 `--no-file-parallelism` 隔离重跑定性**，
这一句是硬动作，不是可省的一步。
当年那 14 条**与并发无关**的判断仍然算数（它们是启动器 / 壳 / 产物三条线的真实断言失败），
但「还剩产物那 1 条、只在带 `.next/standalone` 的检出上才现形」这句今天不再成立：
本轮就是在**带 standalone** 的检出上跑的，产物线全绿（`tests/standalone-runtime-completeness.test.ts` 9 条）。

**2026-10-21 在新盘上复算过一次，三档预算一条都不动。** 开发与 CI 于 2026-10-20 搬到 `G:`/ReFS
（与旧 `F:`/NTFS 同一块 NVMe），当日在**节点身份**上空机跑完整档：`Test Files 1 failed / 788 passed (789)`、
`Tests 1 failed / 10237 passed / 38 skipped`、vitest 自报 `Duration 619.34s`（本档墙钟 627.9s）。
那唯一一条红**不是超时形态**（是 `tests/git-dir.test.ts` 把 TEMP 目录的大小写拼法当成事实：
`expected 'C:/Windows/Temp/…' to be 'C:/WINDOWS/TEMP/…'`），所以它按本节判据归真红、归立案，
**不构成抬 `testTimeout` / `hookTimeout` 或改 `maxWorkers` 的理由**。逐格读数与两臂对照见
[`docs/audits/2026-10-21-timing-baseline-refs-volume.md`](../audits/2026-10-21-timing-baseline-refs-volume.md)（只留可引用的读数与复算入口）。

**看到「60s 都超时」时不要改成 120s**：那是争用信号，正确动作是按上表核对并发、
或用 `--no-file-parallelism` 先定性。把预算一抬再抬，等于把「真挂死」的检出时间
一起放大，而且下一次没人知道这个数是怎么来的 —— 所以这两个值的注释里写了实测出处。

**这条口径在「被门禁拦下」那一跳有执行者**：一条带超时形态的红（`Test timed out in …`
/ `Failed to start forks worker` / `超时（Ns）`）在 `base-check` 里会被判成
**第五态 `load-flake`**，而不是「别线的红」—— 因为负载假红两侧都会红，报成
`baseline-red` 会把一次调度抖动登记进历史。完整处置（隔离复跑、**不许抬预算**、
不许登记 `KNOWN_FAILED_FILES`）见 §13.6.4。

**还有第三种红：既不是回归、也不是预算不够，而是「断言某个竞态真的发生」的用例不再发生那个竞态。**
实测一次（全量 505 文件并行）：`tests/sqlite-pragma-sites.test.ts > 裸循环在 8 进程同时打新库时会抛
（量具没坏）` 红 1 条，`--no-file-parallelism` 隔离重跑 9/9 绿（该条 3624ms）。它长得像回归（`AssertionError`，不是 `timed out`），但机制与上面那条判据同源 ——
**它把「抢得到锁」当成前提，
而前提的成立依赖调度**——满载时 8 个子进程被排开、彼此错开打开库，锁根本没机会撞。
抬预算对它一点用没有（问题不是慢，是没撞上）。要收就得改构造：给子进程一个**同步屏障**
（都就位后再一起打开库），或把断言从「一定会抛」换成「只要抛过就证明量具有效 + 明确允许
不抛时按跳过记账」。别把它降级成「重试三次取绿」——那等于把量具本身变成会静默失效的清单。
**这条已经按 §13.6.2 复算过基线，结论比「满载抖动」更难看**（下一刀做的，不是写下这条时的猜测）：
同一份量具代码（`git diff` 对 `tests/sqlite-pragma-sites.test.ts` 及其输入的改动为空），
**在主检出上隔离跑 2/2 绿，在 `git worktree add` 出来的干净 master 基线上隔离跑 2/2 红** ——
它不只在满载下失效，换个目录 / 调度就失效。于是判红口径按顺序走三步：
① **先复算基线，而且不必先跑全量** —— worktree 里单跑那一份文件就够；
② 基线也红 = **别线的红**，不为它放宽任何判据，也不由本刀顺手改它的构造（归 那条线）；
③ 基线绿、本刀红，才回头看自己加了什么负载。
⚠️ 别把「串行绿 = 预算 / 并发」这句现成话直接套到这类量具上 —— 那句管的是**超时**，
而它报的是 `AssertionError`，同一份代码串行也能两边不同结果，说明失效的是前提而不是预算。

**同族的另一种形态：用例手写 DOM 状态、立刻读计算样式，抢不过框架自己的落地**。
`e2e/theme-token-consumers.spec.ts` 用 `classList.toggle("dark", …)` 拨主题后马上读
`getComputedStyle`，而 `src/app/ThemeProvider.tsx` 是 `attribute="class"` +
**`defaultTheme="dark"`** + `enableSystem={false}` —— 它的 `applyTheme` 跑在**挂载效果**里。
`beforeEach` 当时只等到 `domcontentloaded`，于是拨动可以发生在落地之前、页面随后被改回 dark。
症状是 **α 对、色相错**（light 档读到 dark 那颗 slate-400 `[148,163,184]`），
而且**只在整档里稳定复现、单跑该文件反而绿**（前一格把那条路由焐热 ⇒ 落地落点前移），
`--workers=1` 严格串行仍红 ⇒ 不是并行争用。形状与上面 sqlite 那条同一句判词：
**换个跑法就换结果，坏的是前提，不是预算。**
两条一起修：① `goto` 用默认的 `load`（同文件「二次代入」那条早就立过这条口径 ——
`load` 才是这条用户路径成立的前提）；② 拨完 **poll 一次「页面确实在目标档」**。
第 ② 条是重点：**「我拨过了」不等于「页面在这档」**；缺这一句，竞争不会消失，
只会把红挪到一条看不懂的消息上去。
⚠️ 反面教训一条：**别拿 `reload` 当「让框架自己落地」的解法** —— 同文件「二次代入」那条
要先「建项目 → 开画布」才有可测的 DOM，reload 把用例自己搭的前提拆了，
红从「色相取错」变成 `解析不出颜色：none`（**画布没了**，不是 token 落空）——
修一条红修出一条新的，就是没先看这条用例的前提是什么。

**但预算还有第三个维度：带不带 coverage。** 上表两档都是裸 `vitest run`；一旦加
`--coverage`，v8 的逐分支插桩会把重头用例**成倍**拉长，而这一份变慢是**确定性的**，
不是排队等出来的 —— 所以它属于「按实测给余量」那一类，不属于上面那句「争用信号」。
实测同一台机器同一份 `LogPanel.test.tsx`（33 例）：

| 跑法                            | 整文件用例耗时 | 那两条重头用例        |
| ------------------------------- | -------------- | --------------------- |
| 单跑，不带 coverage             | 74.6s          | 均在 45s 预算内       |
| 单跑，带 coverage               | 105.9s         | 25.0s / **34.4s**     |
| 全量并行 + coverage（8 worker） | 176.0s         | 34.4s 那条越过 45s 红 |

该文件的 `vi.setConfig({ testTimeout })` 因此从 45s 抬到 **120s**（= 单跑带 coverage
的最差实测 ×3.5，与全局那个「最慢实测 ×3.6」同一条公式）。**这不改变真正的解法**：
那两条用例要真塞过 `LOG_PAGE_SIZE`（2000+50 条）才能证明「不止 2000 条封顶」，
成本在渲染侧 —— 把 2000 行的渲染成本降下去（虚拟化 / 收窄种子）才是终点，抬预算只是
别让它把「覆盖率档」变成一条永远的红。抬之前先按本节第一句定性：**串行不带 coverage
也红才是真红**。

**第四个维度：成本写在文件头、预算却挂在默认档上。** 上面三条都在问「为什么慢」，这一条
问的是反方向——**文件里已经有一句「这一条要付多少钱」，而那一格的 `timeout` 从没被改过**。
实测（`tests/check-a11y-rules.test.ts`，本机隔离 `--no-file-parallelism`）：文件头与
`tests/helpers/a11y-effective-config.ts` 都写着「首次求值当时的判决配置（`eslint.config.js`）冷检出上 40s+」，
而付这笔钱的用例一直吃全局 30s：进程内首值那条实测 **36.4s**、`--report` 真子进程那条
**57.1s**（同步 `execFileSync` 不能被中断，vitest 要等它回来才报超时，所以账面比真值还大）。
钩子每次提交都是**新进程、必然冷**，于是这一族的表现是一条与内容无关的 `Test timed out`，
重跑碰运气就好——**记账动作本该发生在写下那句成本的时候**：同批给用例登记预算
（本仓公式仍是「实测上限的若干倍」，见上一段）。姊妹文件 `tests/a11y-rules-gate.test.ts`
早就按这条登记过 `CLI_BUDGET`，本文件是**同一族里漏掉的那一份**，所以修一个文件时要把
同族的其它文件一起扫过去。

**同一处还改掉了一条会翻向的断言**：判「配置只求值一次」原先写的是 `firstMs > 0`，
`Date.now()` 的粒度下它在冷进程里恒真、在暖进程里恒假（缓存命中的耗时就是 0）——
一条随机器状态改变方向的断言不能当判据。改成**实例比对**（三次拿到的必须同一个对象），
反向验证过它有牙：把 `configPromise` 的记忆化摘掉、每次重建数组 → 只有这一条红
（`AssertionError: expected [...] to be [...] // Object.is equality`）；而只把 `.then`
里的值改成副本、留着记忆化时两条都绿——**缓存的是那个 promise**，这也说明时间那一半
（`secondMs < 100`）不是承重的，别把它当成「记忆化还在」的证据。

**第五个维度：一条「慢」的判据要先 profile 再选出口**。
`tests/gate-flag-claims.test.ts` 那条**对照组**（它不测行为，只证「扫描面非空、判据没退化成
空转」）会在全机满载时红成 `Test timed out in 30000ms`，而读数形状与「有人改坏了判据」逐字
同形。当时账上列着两个出口：**登记预算余量下限**、或**收窄扫描面**——**两个都被 profile 否了**：
`node --cpu-prof` 空载跑那条判据，自时间 **78% 落在 `COMMAND_RE`(50.1%) + `escapeRe`(27.8%)**，
也就是「(翻闸脚本 × 旗标)」那一圈正则在「每份文件 × 每一行」的最内层被反复构造。
⇒ **慢的原因不是面宽，是重复编译**：收面会连带收掉本节第一句的保护力（那正是它要防的形态），
抬预算则是把「真挂死」的检出时间一起放大（上面明写着「天花板不是目标」）。

修法与验证（`scripts/gates/check-gate-flag-claims.cjs`）：正量提到圈外**只编译一次**；
两道**原判定里本就有的条件**（行内要有引号、要有旗标字面量）挪到跑正则之前当前置门 ——
顺序换了而结论逐字不变，证据是 `--report` 与收尾行与 HEAD 版 **diff 逐字一致**；
`scriptFiles()` 一次进程内记忆化（`ROOT` 取自 `__dirname/..`，一个进程一个根，不存在
「同进程两次答案不同」那条路）。**空载 4.85s → 0.48s**（复测三次 473/486/501ms），
14 条夹具全过 —— 其中「命令清单里叫人跑旧旗标 → 红」「红话话术里 → 红（的现场）」
「如实记述沿革的行不算」三条正好从被动过的前置门上走，不是只测了绿的那一侧。

**同一次顺手量到的负载因子**：同一条判据、同一台机，空载 **4.85s**、CPU 满载 **18.2s**
（**3.7×**）—— 这是 §13.6.4.1「并发在场时墙钟不可读」第一次量在**门禁自身耗时**上。
所以「18.2s 配 30s ⇒ 余量只有 1.6×」那句推算本身是错的量法：**余量要按空载值算**
（本例修后 30s / 0.48s ≈ **62×**），拿负载态的数去谈预算等于给每台机器留一条会翻的账。

于是这一族的选法有了顺序：**先 profile，再谈收面还是抬预算 —— 两个都不许先动**。

### 11.13.1 判据自己也不许依赖「现生成、不入库」的输入

「精确化判据」还有一面：**收窄编译面 / 缩小扫描范围时，别顺手把一条「只有跑过某条
命令才存在」的文件当判据的地基**。判据依赖生成物时的表现很坏 —— 在作者机器上绿
（他跑过那条命令），在干净检出上恒红，而红的是**从那份基线分出去的每一次提交**。

一个实例（台账 E15）：

| 实例             | 判据依赖了什么                           | 干净检出上的形态                  | 修法                                                                                   |
| ---------------- | ---------------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------- |
| Storybook 生成件 | 被引方 `import "./generated/app-origin"` | `tsc` 报 **TS2307**（模块不存在） | 生成件从 `.ts` 改成纯数据 JSON，类型与缺省值由**入库**的 `app-origin-defaults.ts` 承担 |

修法的取向是：**不是去补那份生成物（补不完，也不该让判据依赖它），而是让消费方
不再需要它**。第二条经验也在这里：判据收窄扫描面之后必须补一条**在场证明**
（`tsc --listFilesOnly` 打文件清单、点名被引方与那份现造的输入），否则
「include 写错 / 被 `exclude` 挡掉」都会让它**静默空转** —— 换形比原形更需要这条。

同一形态另有第二个实例（同一处的环境声明 `next-env.d.ts`），但它的生成物
属 **Next 生命周期**而不是 Storybook 的产物，所以**它的症状、根因、`exclude` 那个坑与
三条反证的读数一起收在 `docs/standards/launch-and-build.md` §5 的对应行**，本表不列。
（本节留的这条原理仍然适用于它 —— 「别拿自己保证不了的生成物当地基」不挑生成物是谁
写的，挑的是判据依赖了谁。）

### 11.13.2 `-t` 的绿不是证据：先分清「跑了 0 条」和「跑过且绿了」

**判据一句话**：`pnpm exec vitest run … -t "<用例名>"` 那一路的绿，**只有在「这一跑
真收集到了用例」成立之后才算证据**。拿它当「行为面已校验」是在给「没测」发一张
「测过了」的证书 —— 与 §13.6.4.1「拿不到测量 ≠ 测量结果是红的」是同一族的反面。
**仅评审**：今天没有任何判据在数「这一跑收集了几条用例」，承重处只在规范与 §13.1 自查清单（见下「为什么不新造一条门禁」）。

这条口径不是设计时想出来的，是**装机时踩到的**（的现场，作 的自证
用例时发现）：vitest 5 的 `-t <字串>` **不会跳过未命中 `it()` 的函数体**——未命中的用例是
`result = null` / `mode = skip`，而**函数体照旧执行**。于是屏幕上那几行 `passed` 里，
混着根本没断言过筛选目标的绿。

那一条 0 在本仓的链上还会和另外两层「绿但不是证据」叠在同一个退出码里：

| #   | 那一层                                                                                                        | 绿说明什么                                                             |
| --- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1   | `-t` 一个字都没命中 ⇒ **跑了 0 条**，退 0（vitest 的过滤器语义，本仓没有拦）                                  | 什么都不说明                                                           |
| 2   | `scripts/affected-tests/run-tests.mjs` **指定了文件就不再追加已知基线失败排除项**（写在它文件头里的口径）     | 「这份文件绿」与「默认档绿」不是同一个面，而两者在终端里**逐字同形**   |
| 3   | `run-affected-tests.mjs` / `full-suite-run.mjs` 另有一档**未校验**（隔离复跑仍只是超时形态）**明确退 0 放行** | 话术里写死「这一档不许当成已通过」—— 但那个 0 与「真跑绿了」也逐字同形 |

一次敲错的用例名，换来的是一次看上去无可指摘的绿 —— **成本与它承载的信任完全不对等**。

**放行动作（缺一步就等于还是在拿那个 0 说话）**：

1. **数条数，别数颜色**：跑之前就知道这一跑该有几条 —— `describe` 收几条、`-t` 命中几条。
   带 `--reporter=junit` 的那一路可以把 `tests=` / `failures=` / `skipped=` 记下来
   （`scripts/gates/precommit-timing.mjs` 的 `failingSuiteTextsFromJunit` 就是从这个形状取数的）：

   ```bash
   pnpm exec vitest run <文件> -t "<用例名>" --reporter=junit --outputFile=<tmp>/junit.xml
   ```

   **`tests - skipped` 与预期对不上 ⇒ 结论是「没测到」，不是「绿」**。不必为这一句
   新写解析器：只想认清「我到底跑了几条」时，看默认报数器最后那两行就够 ——
   `Tests  N passed` 里的 N 与你 **打算**跑的那几条对不上，就是这一档。

2. **要证据就换文件级那一档**（它**不做 `-t` 过滤**，「一条都没跑到」与「逐条都没断言」
   一起消失，代价只是把那份文件全跑一遍 —— 本仓的机械判据多数在秒级）。

3. **专治「跑了、绿了、但没断言过筛选目标」**：想在用例里自证「这一条真的跑了」，
   读当前用例自己的结果态，别靠筛选器 —

   ```ts
   expect(TestRunner.getCurrentTest()?.result?.state).toBe("passed");
   ```

   `TestRunner` 从 `vitest` import（`test` / `it` 也在那儿）。它判的是**执行到这一句时
   本用例自己的状态**；`-t` 没命中时这条用例不执行，那一句根本读不到 —— 这正是
   「没跑 ≠ 跑了且过」的机器形态（那次的自证就是这么写的）。

**为什么不新造一条门禁**：机器判据的落点是让那个 0 **不再长得像绿**（读数 + 一个独立的码），
那一半在里。**本仓没有任何一栏账在数「这一跑收集了几条用例」**——
`precommit-timing.mjs`（`.tmp/timing/comfy-precommit-timing.jsonl`）记的是 `exitCode` 与各步墙钟，
钩子收尾也只把「**读不到**退出码」判成拦、写出 `0` 的那一跑一律 `[ok]`。所以「拿 `-t` 的绿
当证据」这件事此刻**不会被任何判据发现**，承重处只能落在规范与自查清单上。

> **不要拿这句话去数人**：`-t` 是敲在**本地终端**上的，平台侧一行都不留，因此
> 「全仓有多少人这么干」不存在可复算的分母。本节的判据面只有一条 —— 「这个 0 不许被
> 读成证据」，谁的终端都一样。

---

### 11.14 等异步落定：`expect.poll` 取代手搓轮询与裸 `sleep`

> 口径：**「等一个条件变成真」一律写 `expect.poll`**。这段口径有两半、两个执行者：
>
> - **裸 `sleep`**（`await new Promise(r => setTimeout(r, N))`）—— 真正的反模式，由
>   `scripts/gates/check-test-sleep.cjs` 在 pre-commit 拦下（**硬闸**，见 §11.14.1），
>   存量已收口到 0 处；正当形态（宏任务排空 / mock 内部延迟 / 等一个「不会发生的事」/
>   必须真挂钟）逐站点声明 `sleep-ok` 走另一条车道。
> - **`await waitFor(...)`**（`@testing-library/react` 那个）—— 没被废弃、不是违规，
>   但**只有两种形态该留它**（等 DOM / 假定时器窗口内），其余都是「等一个值」、
>   该写 `expect.poll`：由 `scripts/gates/check-test-waitfor.cjs` 在 pre-commit 按边界判（§11.14.3）。

三种写法的差别有三层，**不要把第二层说成第三层**（下表是按 vitest 5.0.3 实测的，
实测手法见本节末）：

| 写法                                  | 等不到时的输出                                      | 预算从哪来                                                     | 条件成立时 |
| ------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------- | ---------- |
| `await sleep(300)`                    | 无 —— 它是**赌**，赌赢绿赌输红                      | 写死的 300ms                                                   | 照样等满   |
| `vi.waitFor(() => expect(x).toBe(y))` | 最后一次断言的实际值 + diff（**不是**「只报超时」） | `vi.waitFor` 自己的 1000ms 默认，**不吃** `expect.poll` 的配置 | 立即返回   |
| `expect.poll(() => x).toBe(y)`        | 同上 + `message` 标签                               | `vitest.config.ts` 的 `expect.poll` 一处                       | 立即返回   |

**第一层（真正的反模式）**是 `sleep`：它不判条件、只在赌时间 —— 条件早已成立时它照样
等满 300ms，条件永远不成立时也不说差多少。本仓库这批轮询等的是**真的进程动作**
（`spawn` 落地、`sleep` 挂成组长、孙进程被 `taskkill` 收走），赌时间在这里既慢又不稳。

**第二层（本仓库选 `expect.poll` 的理由）是预算的落点，不是报错。** `vi.waitFor` 与
`expect.poll` 都会把**最后一次尝试的实际值**打出来（`toEqual` 时给逐项 diff）——
早期版本的本节曾写成「`vi.waitFor` 拿不到最后一次的实际值」，那条是**错的**（实测
两者都给，见本节末）。真正的差别在于：`expect.poll` 吃 `vitest.config.ts` 里那一处
默认预算，而 `vi.waitFor` **只认自己的 1000ms**（它没有配置层的默认值）。本仓库一大批
轮询等的是真进程动作、实测单次已越过 1s，所以「默认值写在配置里一处」这件事本身就是
选它的理由。

**第三层**是 `message` 标签（`{ message: "残留的孤儿 PID" }`）与回调拿得到的
`AbortSignal`：报错里多一句人说人话的标题。

> **什么时候仍然该用 `vi.waitFor`**：需要在重试里**做事**、而不是只读一个值的时候 ——
> 多步准备、要在回调里 `return` 出结果、或依赖它「每轮自动 `advanceTimersByTime`」这条
> 假定时器集成的（`vi.waitFor` 在 `vi.useFakeTimers` 下自动推进，`expect.poll` 不会）。
> 判据是「我等的是一件事，还是一连串有副作用的动作」。

写法与边界：

```ts
// ✅ 等条件成立（默认预算在 vitest.config.ts 的 expect.poll，见下）
await expect.poll(() => runner.busy()?.runId).toBe("slow");

// ✅ 等一个集合收敛：失败时打出「多的 / 少的是哪几条」，比两条 toContain 有用
await expect.poll(() => all.filter((p) => isAlive(p)), { message: "残留的孤儿 PID" }).toEqual([]);

// ✅ 一次性逃逸口仍可用：这个条件不靠时间收敛（例如等一个「不会发生的事」）
await expect.poll(() => isAlive(pid), { timeout: 4000 }).toBe(false);

// ❌ 赌时间：等不到也照样走到下一句，红的时候拿不到任何现场
await new Promise((r) => setTimeout(r, 300));
expect(runner.busy()?.runId).toBe("slow");
```

- **默认预算只在 `vitest.config.ts` 写一次**（`expect: { poll: { timeout: 4000, interval: 50 } }`）。
  vitest 出厂的 1000ms / 50ms 是给「内存里的状态翻转」定的，而本仓库一大批轮询等的是
  真进程动作，实测单次就已越过 1s —— 所以默认值按实测抬到 4s，调用点只在确实需要
  更宽 / 更窄时再写 `{ timeout }`。
- **它是余量不是兜底**：一条 `expect.poll` 走到超时说明被等的事根本没发生，
  去查它为什么没发生；**不许把它当成「让慢用例过关」的旋钮**（同 §11.13 那条口径）。
- **纯延时仍然合法**的地方只有一类：被测对象**确实依赖挂钟**、而假定时器又会把被测
  逻辑一起冻住（例如 `vi.useFakeTimers` 下的 `advanceTimersByTimeAsync` 已经是更优解，
  但对真子进程无解）。这类位置的注释里要写清「为什么这里必须是真时间」。
- **收尾资源挂 `onTestFinished`**：起真进程的用例里，「断言失败提前抛出」不该在机器上
  留下一个跑一小时的 `sleep 300`。收尾要挂在 `onTestFinished` 上而不是写在用例末尾 ——
  末尾那句在红的时候根本不执行。
- **一个用例一把时钟，而且要在挂载之前换**（**硬闸**：`scripts/gates/check-test-single-clock.cjs`，
  `check-test-waitfor.cjs` 的姊妹条）：`use-settings-page.test.ts` 里那两条轮询用例
  从前是「真实时钟 `expect.poll` 等首探落定 → 再 `vi.useFakeTimers()`」，同一只用例挂着
  两种时钟。实测对照（16 核机器 + 24 个忙等进程，同一条命令各取 3 个样本，记这两条的墙钟耗时）：
  旧形状 **1301 / 2419 / 3895ms**（同一形状自己就差 3 倍 ⇒ 它等的是墙钟），一把时钟之后
  **568 / 768 / 769ms**。值得改的理由是 **`testTimeout: 30_000` 有上界，而负载塞给它的时间没有**：
  一旦越过，被抛下的那条 continuation 会落进**下一条**用例的假时钟窗口，于是症状成对出现 ——
  先 `Test timed out in 30000ms`，再 `Timer APIs are not mocked`（`advanceTimersByTimeAsync`
  跑到了真实时钟上）。
  ⚠️ **别把这段读成「形状就是当年的引爆点」**：现树上拿 8 份并发整文件 + 24 个忙等进程都
  **复现不出红**。当年的载体是设置页挂着的 `/api/comfy/state` **长轮询** —— 一轮 204 应答会再排
  一轮请求 ⇒ 假时钟一推进就要抽干一条无界的定时器链；把运行态整块搬去侧栏「ComfyUI」页
  之后，那条链不在这个 hook 的挂载路径上了。所以这一改买的是**墙钟依赖归零**，不是「修好一条红」；
  想再引爆只需往挂载链里放一条开着的长请求 —— 那时该先解决的是**那个请求**，不是时钟。
  **判据判什么**：① 同一用例体内，`expect.poll(` / `await waitFor(` 早于
  `vi.useFakeTimers()`；② `expect.poll(` 落在假时钟窗口之内（体内开的，或 `beforeEach`
  开的、罩住整个 `describe` 的那种）。**不判挂载位置**，也不判跨 `describe` 的窗口归属，
  两条边界各有反向样本 —— 判据只认「挂起的是等待」，不认「看起来像混时钟」。
- **「至少发生过一次」不是落定**（与上一条同一族：都是拿墙钟的偶然瞬间当结论）：等一个
  **计数型**的量时，`expect.poll(() => n).toBeGreaterThan(0)` 只保证「第一发已经出发」，而挂载期
  常常不止一发（`useQuery` 首发 + 一个 `setTimeout(0)` 排的 `refetch`）。就在这个瞬间取基数，
  第二发会被记成「重渲染之后又增长」—— 实测本机 24 个忙等进程下 **3/3 复现**成
  `expected 2 to be 1`（`use-model-folder-config.test.ts`）。改法是等**被测对象自己的落定信号**
  再记基数（这里用该 hook 的 `loading === false` —— 它只在被等那次 `refetch` 的 `finally` 里被写），
  同一负载 **4/4 绿**。口径：**基数与断言的起点要挂在落定信号上**（`loading` / `status` /
  `hasError` 这类由被等动作写的位），别拿「计数 > 0」当落定 —— 前者是「这件事做完了」，
  后者只是「这件事开始过」。
  ⚠️ **这一条没有机器执行者，而且不要为它写一个**：判「基数取早了」要先知道「哪个位才是
  这次动作的落定信号」，那是语义不是形状 —— 拿启发式去扫必然误报一片（§12.18 明写别再为
  「该不该」造扫描器）。能机判的是它隔壁那条：同一格里混了两把时钟 —— 那条已经有硬闸
  （`scripts/gates/check-test-single-clock.cjs`）。这一条靠 review 与被改红的那一次负载复现。
- **这一形状怎么数、数完为什么不能直接用**：条数会随合并漂（同一台机器上一晚就从 21 份文件变到
  22 份），所以这里**不记条数，只记入口和陷阱**。重数入口：`grep -rl "vi.useFakeTimers" src tests`
  拿到文件面，再逐个**用例体**问「第一次 `renderHook` / `render` 是不是发生在
  `vi.useFakeTimers()` 之前」。⚠️ **粗数一定会跨 `describe` 边界误报** —— 第一版量具把
  `use-throttled-progress.test.tsx` 数出两处，实际那两处的假时钟开在**下一个 `describe` 的
  `beforeEach`** 里，与前面那次挂载根本不在同一段代码路径上 ⇒ **量具的输出必须逐处人工读**，
  不能当结论。按这条口径仍然保留原形状的地方只有
  `use-workshop-pipeline-recovery.test.ts` 那条 SSE 安全阀用例，而且**它是正当的**：挂载之后用
  `await act(async () => { await Promise.resolve(); })` 走 microtask 落定，没有任何墙钟等待，
  注释里写明了为什么在那里开假时钟。要治的是「别拿墙钟等」，不是「窗口不许开在用例中间」。

**档位纪律**：`expect.poll` 的引入不是给用例「续命」。同一批收口里，`kill-process-tree`
那组把 400~700ms 的裸 sleep 换成了条件轮询，文件耗时从 ~3.5s 降到 0.5s ——
**条件轮询通常比赌时间更快**，这是它的第二个好处，也是「换成 `expect.poll` 之后还要
不要留原来的超时数」的判断依据：条件成立即返回，不成立才走到上限。

**上面那张表的实测手法**（口径改动必须先复现，别照抄结论）：拿一个必然不成立的
条件各跑一次，把两次报错逐字比 ——

```ts
// A：vi.waitFor
await vi.waitFor(() => expect({ pids: [11, 22] }).toEqual({ pids: [] }), {
  timeout: 200,
});
// B：expect.poll
await expect
  .poll(() => ({ pids: [11, 22] }), { timeout: 200, message: "残留的孤儿 PID" })
  .toEqual({ pids: [] });
```

vitest 5.0.3 实测输出：

```text
A: AssertionError: expected { pids: [ 11, 22 ] } to deeply equal { pids: [] }
B: AssertionError: 残留的孤儿 PID: expected { pids: [ 11, 22 ] } to deeply equal { pids: [] }
   Caused by: Error: Matcher did not succeed in time.
```

即**两者的实际值 / diff 完全同档，差别只在 `message` 与预算来源**。改写本节这类
「谁报错更好」的口径时，先把这段跑一遍再动笔 —— 凭印象写出来的对照表会像上面那条
错误结论一样，被后来的人当依据去改一批用例。

#### 11.14.1 存量收口有执行者：`check-test-sleep.cjs`（硬闸）

上一段的口径（「新增时由 review 拦下，存量按本节逐步收口」）**两头都落空过**：
review 是人、人会漏；而「存量」没有执行者在数。实测：同一件事在两次盘点里从
**20 处**变成 **38 处** —— 不是「修完又长回来」，而是上一轮清掉的 6 个文件是**抽样**、
口径没有钉住（`grep -c test-sleep .githooks/pre-commit` 一直是 0，CI 又随
删除，于是 review 是这句话唯一的执行者）。

现在由 `scripts/gates/check-test-sleep.cjs` 在 pre-commit 的 D 组执行 —— 它**曾经**是
计数棘轮（基线 `scripts/.test-sleep-baseline.json`，只许降），存量收口到 0 之后
按的收尾口径**翻成硬闸**：删基线、删 `--update`，命中即退 1。

它**判的是「有没有非豁免站点」**，而不是「有没有 sleep」—— 下面几类都是正当形态，
逐站点写一条紧邻的注释即可豁免（走另一条车道，不进判定）：

```ts
// sleep-ok: 等一个「不会发生的事」——放行后不得再出现更新调度读取。
await new Promise((r) => setTimeout(r, 150));
```

| 形态                                                                               | 为什么不是「赌时间」                                                                                               | 怎么登记                     |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `setTimeout(…, 0)`                                                                 | 等的是**宏任务排空**（fire-and-forget 的 promise 落定 / 冲刷微任务队列 / 让 effect 的一轮跑完）—— **没有预算可赌** | **判据自己认出来**，不必声明 |
| mock 内部延迟（`await new Promise(r => setTimeout(r, delay))` 在被测代码的替身里） | 拿「慢」**暴露并发 / 抢跑语义**（读数必须是「峰值 = 1」「dt < 2000」），换轮询等于把要量的东西拆了                 | `sleep-ok:`                  |
| 等一个「不会发生的事」                                                             | 断言的是**某件事一直没有发生**——轮询只能表达「发生了」，表达不了「一直没发生」（本节末的合法逃逸口）               | `sleep-ok:`                  |
| 必须真挂钟（时间戳差 / 防抖窗口 / pino 真异步落盘）                                | 假定时器会把被测逻辑一起冻住（推不动真文件写入）                                                                   | `sleep-ok:`                  |

三条口径细节（都由 `tests/test-sleep-gate.test.ts` 的 13 条自测钉着）：

- **豁免声明的作用半径**：声明必须**紧邻站点**（允许跨过 `vi.mocked(x).mockImplementation(`
  这类以 `(` 收尾的续行）—— 中间隔了真正的语句就断开。不这样判的话，下一个人会以为
  写一条声明就整文件赦免了。
- **带参箭头不算站点**：`list.map((n) => new Promise(r => setTimeout(r, n)))` 是「造一个
  慢东西丢进集合」，不是「等这条语句过去」；零参箭头（`const flush = () => new Promise(…)`）
  才算 —— 它是独立的「等 N 毫秒」helper。
- **`sleep-ok:` 后面必须有理由**：只写标签与没写等价（同 §11.19 的隔离声明口径）。

#### 11.14.2 门禁夹具不进收口面

**判据自己的夹具（喂给判据的被测字符串 / 被测文件）不算存量，也不该被收口。**
改它就是改量具：`tests/test-concurrency-gate.test.ts` 里那 7 处 `setTimeout(…, 20)`
是 `check-test-concurrency.cjs` 的最小复现，改掉之后那条判据就测不到它要测的形状了。

这条口径此前每轮都要重新判一次（上一轮已经为 `tw4-canonical-report` 的测试文件
单独解释过一遍），所以在这里立成通用规则：

- **字符串 / 注释 / 模板串里的站点**由判据的 `maskNonCode` 自然挡住
  （`check-test-sleep.cjs` 与 `check-test-concurrency.cjs` 共用同一份实现，
  `scripts/gates/check-test-concurrency.cjs` 导出）。**不要去改那份字符串**。
- **夹具写成真代码**时，把该文件登记进判据的 `FIXTURE_SKIP`（
  `check-test-sleep.cjs` 里的 `tests/test-sleep-gate.test.ts` 就是这么登记的），
  并在文件头写明「本文件不进扫描面」——否则自测文件自己会被判红，而红的是它
  喂给判据的那口数据、不是它自己的行为（§11.18.3.1 记过的坑）。
- 这条**不是**「测试文件可以随便改」：收口面是**存量里的真站点**，夹具是**判据的量具**。
  判不准时按「谁被谁判」分：这个文件是给判据吃的 → 夹具；是给人跑的 → 收口面。

#### 11.14.3 `waitFor` ⇄ `expect.poll` 的边界（`check-test-waitfor.cjs`）

§11.14.1 那条判据管住了「裸 `sleep`」那一半，而**更大量的那一半没有执行者**：
全仓 `await waitFor(...)`（`@testing-library/react` 那个）实测 **211 处 / 30 份文件**，
`scripts/check-*.cjs` 里一份都不认识它 —— 两次盘点它从 **206 变成 211**，
和裸 sleep 那次（20 → 38）是同一种病：**没有判据在数，review 是人、人会漏**。

但 `waitFor` 与裸 `sleep` **不同档**，判据因此**不判「有没有 waitFor」**（它没被废弃、
是官方推荐写法），判的是**边界**：每一处 `await waitFor` 必须落在下面两种
**可机器判定的正当形态**之一。

| 等的是什么                                      | 写法          | 为什么不能换                                                                                                          |
| ----------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------- |
| **DOM 出现 / 消失**（回调里用 jest-dom 匹配器） | `waitFor`     | `expect.poll` 与 jest-dom 的匹配器**类型上不兼容**（它们声明返回 void，`@typescript-eslint/await-thenable` 当场报红） |
| 站点落在**假定时器窗口内**                      | `waitFor`     | 只有 `waitFor` 会在每轮重试里自动 `advanceTimersByTime`（§11.14 那张表已说明）                                        |
| 其余一切：等的是**某个值**                      | `expect.poll` | 预算落在 `vitest.config.ts` 一处、报错带 `message` 标签                                                               |

两条边界**由判据自己认出来**（匹配器是固定名单、假定时器是成对标记之间），
不吃 `sleep-ok` 那种逐站点声明 —— 这里没有「语义上不可判」的成分，让机器认是免费的。

```ts
// ❌ 越界：等的是值
await waitFor(() => expect(result.current.drafts).not.toBeNull());
// ✅
await expect.poll(() => result.current.drafts).not.toBeNull();

// ✅ 等 DOM：留 waitFor（jest-dom 匹配器没得换）
await waitFor(() => expect(screen.getByDisplayValue("my-flow")).toBeInTheDocument());

// ✅ 假定时器窗口内：留 waitFor（只有它会推进假定时器）
vi.useFakeTimers();
try {
  await act(async () => vi.advanceTimersByTime(3100));
  await waitFor(() => expect(result.current.running).toBe(false));
} finally {
  vi.useRealTimers();
}
```

**一个回调里两条断言怎么办**（本批共 2 处，都在 `use-draggable-position.test.tsx`）：
`expect.poll` 一次只挂一条断言。**不要**把两条折成一个 `&&` —— 那会把失败现场
从「哪一个数越界了」缩成一句 `false`，正是 §11.14 嫌 `sleep` 的地方。让**轮询的那个
值本身带着越界信息**：两条下限取 `Math.min`、两条上限取 `Math.max`，越界时打出来的
就是那个数。

```ts
// ✅ 两条下限 → 轮询较小的那条
await expect
  .poll(() => Math.min(offset.right, offset.bottom), {
    message: "夹取后右下都要留出通行留白",
  })
  .toBeGreaterThanOrEqual(DRAG_EDGE_GAP_PX);
```

**判据只认从 `@testing-library/react` 导入的 `waitFor`**：本地同名 helper
（`async function waitFor(pred, msg)`）不是它要判的东西 —— 判据先看 import 语句，
没导入就整文件跳过（认的是 import 事实，不是名字）。这条是写判据当场踩出来的：
第一版对 `maskNonCode` 之后的串做 import 匹配，而来源路径是**字符串字面量**、
mask 之后变成一串空格，于是每一份用例都「没导入」、全仓一起消失成 0 处 ——
**判据在场 ≠ 判据在跑**，`--report` 当场把它的读数打回 0 才被发现。

判据自己的夹具同样不进扫描面（`FIXTURE_SKIP` 登记 `tests/test-waitfor-gate.test.ts`），
口径同 §11.14.2。

### 11.15 参数化用例：`test.for` 取代 `it.each`

> 口径：新增参数化用例一律写 **`test.for`**（`describe` 组写 `describe.for`）；
> `it.each` 属 vitest 3 时代的写法。63 处存量已收口，**新增由
> `scripts/gates/check-test-it-each.cjs` 在 pre-commit 拦下**（**硬闸**，见 §11.15.1）。

两者最大的差别是**「一行数据」的表示方式**：

| 写法                                           | 每个用例拿到什么         | 一行数据长什么样                                       |
| ---------------------------------------------- | ------------------------ | ------------------------------------------------------ |
| `it.each([[a, b]])("…%s…%s", (a, b) => {})`    | 元素**摊开**成多个参数   | 元组 —— 要么是数组（易与「多个参数」混），要么是模板串 |
| `test.for([[a, b]])("…%s…%s", ([a, b]) => {})` | 元素**原样**作为一个参数 | 任意值；是元组时由回调自己解构                         |

`test.for` 那条「原样进、原样出」是本节的核心理由：**没有隐式摊开**。`it.each` 的
`(a, b) => {}` 与 `([[a, b]]) => {}` 在「一行两列」上看着等价，但一旦数据形状变化
（一列、对象、异步工厂），摊开规则就会让人与类型检查器一起算错 —— 本仓库转换时
`tsc` 恰好逐条指出了每一处形状不匹配，这正说明摊开规则是隐式的。

写法与边界：

```ts
// ✅ 一列标量：回调参数就是那个标量
it.for(["debug", "info", "warn", "error"] as const)("%s 合法", (level) => {});

// ✅ 多列：一行一个元组，回调解构 —— 数据形状在类型上看得见
it.for([
  ["development", true, false, false],
  ["test", false, false, true],
] as const)("%s → isDev/isProd/isTest 互斥", ([env, isDev, isProd, isTest]) => {});

// ✅ 对象行（`it.each` 做不到）：一行是一个有字段名的东西
it.for([
  { name: "a", ok: true },
  { name: "b", ok: false },
])("$name 的判定", (row) => {});

// ✅ 第二参永远是 vitest 的 TestContext（signal / task / skip / annotate / onTestFailed）
it.for(CASES)("%s", (row, ctx) => {});

// ❌ 旧写法：元素被隐式摊开，形状一改就与类型对不上
it.each([["a", true]])("%s", (name, ok) => {});
```

两条容易踩的：

- **`as const` 不是可选的**。`it.for([["a", 1]])` 的元素类型是 `(string | number)[]`，
  解构出来的每一项都带 `undefined`，于是 `expect(x).toBe(y)` 这类调用会报类型错。
  加了 `as const` 才是只读元组、每列类型确定。这条是转换时 `tsc` 逼出来的，
  不是风格偏好。
- **`test.for` 的模板串形式语义不同**：`` it.for`${() => a} 与 ${() => b}` `` 把每个
  插值**当作独立参数**传给回调（`(a, b) => {}`），而 `it.for([...])` 形式把每个元素
  **原样**传一个参数。两种形式混用时按这一条判，别按 `it.each` 的记忆推。

**为什么不是「必须换」**：`it.each` 没有被废弃，两者都受支持。这条口径管的是
**新增**与**顺手收口** —— 与 §11.14 的 `expect.poll` 同属「升级后把新写法当默认」
这一档，不动那些换了反而更难读的存量。

#### 11.15.1 存量收口有执行者：`check-test-it-each.cjs`（硬闸）

上一段那句「本仓库已全部转换完，63 处」**没有执行者在守**：`scripts/check-*.cjs`
里一条都不认识 `it.each`（`grep -c each scripts/check-*.cjs` = 0），CI 又随
删除 —— 于是规范里的那句话是它唯一的执行者，而规范文本不会自己响。

实测：`c9f349ca` 收口 63 处之后，`.each(` 又长出 **2 处**，且都是那句话之后的产物 ——
`tests/tw4-canonical-ratchet.test.ts` 的 `describe.each`（收口那轮**只扫了 `it.each`**、
把它漏在门外）与 `src/components/studio/ViewTabStrip.test.tsx` 的 `it.each`
（PR 新写，就在收口之后四天）。这与裸 `sleep`（20 → 38）、`waitFor`（206 → 211）
是**同一种病**：口径写在规范里、数字漂在盘点里，中间没有执行者。

现在由 `scripts/gates/check-test-it-each.cjs` 在 pre-commit 的 D 组执行，判**站点须为 0**
（**硬闸**：命中即阻断，无基线、无 `--update`）。翻转前它是棘轮（基线
`scripts/.test-it-each-baseline.json`，`total: 0`）—— 存量清零后棘轮只剩一条
「手改那份 JSON 就能把新站点登记成已知存量」的通道，而硬闸类**本来没有**这个中间态；
本判据的文件头当时已写着「基线归零之后，任何一个新增的 `.each(` 都会被拦下」，
那正是硬闸语义。**没有「放宽基线」这个出口** —— 要么改成 `test.for`，要么就别写。

三条口径细节（都由 `tests/test-it-each-gate.test.ts` 的 10 条自测钉着）：

- **`it.each` / `test.each` / `describe.each` 一视同仁。** 按名字收窄就会漏 ——
  收口那轮只认 `it.each`，`describe.each` 就是这么活下来的。
- **只认从 `vitest` 导入的宿主名字**，本地同名 helper（自己写的 `it` / `test` /
  `describe`）整文件跳过（认 import 事实，不是名字，同 §11.14.3 的 `waitFor` 口径）。
- **夹具字符串与注释里的 `.each(`** 由 `maskNonCode` 自然挡住；判据自己的夹具文件
  登记在 `FIXTURE_SKIP`（§11.14.2）。

成本实测：纯文本扫描 624 份用例约 **0.3s**、零网络、零子进程 —— 照 §13.5.4 该进钩子。

### 11.16 `test.extend` fixture：把「依赖什么」变成用例的显式入参

> 口径：**一个「这条用例依赖什么环境」的判据，写成 fixture 而不是包装函数 + 裸全局读**。
> 本仓库当前唯一样例是 `tests/helpers/platform-fixtures.ts`（平台与宿主形态）。

三件此前一直靠手工活表达的东西，fixture 把它们收成一处：

| 之前的写法                                                               | 它的问题                                                                                                  |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 整组 `describe.runIf(!isWindowsPlatform())`                              | 一刀切：组里那些判**决策**的用例（不需要真起进程）也跟着不跑，在 Windows 上整组零执行者（台账 E7 的形状） |
| 各处手写 `Object.defineProperty(process, "platform", …)` + `try/finally` | 每个文件各抄一份；且它是**过程式**的 —— 新写一条用例忘了包就静默不切平台，收尾只靠 `finally` 写对         |
| 用例体里裸读 `process.platform === "win32"` 决定跳不跳                   | 「这条为什么没跑」要去用例体里找；同一件事在 `conditional-skip-registry` 里会以几种写法各占一行           |

fixture 之后：**平台与宿主形态是用例签名里的入参**，收尾由 vitest 保证。

写法（`tests/helpers/platform-fixtures.ts` 是参考实现）：

```ts
// 派生 test 对象，不另起一套 API
export const test = base.extend<Fixtures>({
  asPlatform: async ({}, use) => {
    const original = Object.getOwnPropertyDescriptor(process, "platform");
    await use((value) =>
      Object.defineProperty(process, "platform", {
        value,
        configurable: true,
        writable: true,
      }),
    );
    // 收尾在 use 之后 —— 用例 throw 也照样跑到
    if (original) Object.defineProperty(process, "platform", original);
  },
});

// 消费点：「依赖什么」写在用例签名里
platformTest("同步入口在 Windows 上是 /PID …", ({ asPlatform }) => {
  asPlatform("win32");
  // …
});
```

四条纪律：

- **能注入的一律注入，切平台是最后手段**。`process.platform` 是全局状态，只在被测
  代码自己读它、又没给注入参数时才切（`killProcessTreeViaImage` / `killProcessTreeSync`
  正是这种；`killProcessTreeWith` 有 `{ windows: true }` 参数，那条路径就不用切）。
- **不可满足的依赖要显式 skip，不许「为它本来就不可能红而绿」**（同 §11.7 那条
  「绿有两种含义」）。派生 test 上的 `skipIf` 守卫取 fixture 模块导出的**共享常量**
  （本仓库是 `ON_WINDOWS`），不要各处散写裸表达式 —— 下面第五条会说明为什么。
- **fixture 自己的收尾逻辑要有执行者**。本仓库的写法是 `test.fails`：故意抛一条，
  然后下一条断言状态已恢复。这样「恢复逻辑被删掉」会当场红，而不是靠某条永久红被人看见。
- **fixture 层不许静默漏掉站点**。`conditional-skip-registry` 原来只认
  `it|test|describe` 三个标识符，**派生 test 对象（`platformTest`）上的 skip 站点
  整片漏出扫描面** —— 表现不是「这里红」而是「一条静默不跑的用例没人登记」。
  判据放宽成 `\w+` 之后，那条「三种站点形状都要被扫出来」的用例里补了第四条
  执行者（点名 `ON_WINDOWS` × 2）。**改扫描口径就要同批补它的执行者**，否则
  放宽与收窄都无人判。

**边界**：fixture 只服务「同一种环境依赖在多条用例间重复」的场景。一条用例独有的
桩不需要 fixture（就地写更好读）；纯函数 + 显式 `probe` 入参的写法（如
`executable-resolve` 的 `resolveCommandInvocation`）**优于** fixture —— 那是把依赖
做成了真参数，比 fixture 更早、更强。

#### 11.16.1 门禁自测的临时仓库：共享件是 `defineGateRepo`，且有判据守着

> 口径：**门禁自测搭临时仓库跑判据脚本这件事，只有一份实现**
> （`tests/helpers/gate-repo.ts` 的 `defineGateRepo`）。手搓那套四件套由
> `scripts/gates/check-gate-repo-boilerplate.cjs` **硬闸**拦下（钩子 D 组，命中即退 1 ——
> 收尾时存量清零、基线删除、`--update` / `--allow-new` 一并删掉）。

本仓库 60 余份 `tests/check-*.test.ts` / `tests/*-gate.test.ts` 判的是**同一件事**：
把 `scripts/` 下的判据脚本当黑盒，在一个只放了被测文件的临时仓库里跑一次，看它
拦不拦。这套「四件套」此前每份各抄一遍：

| 四件套                                              | 它抄错时的表现（**都是静默的**）                                                           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `mkdtempSync` + `let workdir`                       | 工作区成了模块级可变状态；用例之间串文件就是「拦住了」变成「上一条的文件还在」             |
| 自己写的 `run(args)`（`execFileSync` + catch 归一） | 少写 `cwd`、`status` 当 `1` 兜底、忘了 `stdio: pipe`（子进程 stderr 直接漏进 vitest 输出） |
| `copyFileSync(SCRIPT, …)`                           | 脚本落点（`scripts/` 还是仓库根）**有语义** —— 有的脚本用 `__dirname/..` 定扫描根          |
| `afterEach(() => rmSync(workdir))`                  | 过程式收尾：新写一份忘了配，临时目录留在 `tmpdir` 里                                       |

收成一处之后（写法见 `tests/helpers/gate-repo.ts` 的文件头）：

```ts
const { test, expect } = defineGateRepo({
  script: "check-function-length.cjs", // scripts/ 下那份
  dirs: ["src"], // 被扫目录，建空的即可
});

test("超长函数被拦住", ({ repo }) => {
  repo.write("src/a.ts", src);
  const r = repo.run();
  expectGateRan(r); // 先判「跑起来了」，再判退码
  expect(r.code, r.output).toBe(1);
});
```

`repo` 暴露 `write` / `read` / `mkdir` / `remove` / `run` / `git` / `commit`；
`defineGateRepo` 的选项是 `script` / `dir`（脚本落点，默认 `scripts`）/
`dirs`（预建目录）/ `env`（脚本依赖的环境）/ `files` + `copy`（脚本同级动态导入的
模块与它要读的文档）/ `setup`（需要 `git init` 的工作区）。

**判据脚本之间的 `require("./x.cjs")` 依赖由夹具自动补齐**（`copyGateDeps`）：
临时仓库里只放「被测那一份脚本」时，任何同目录相对依赖都会以
`MODULE_NOT_FOUND` + 一叠 requireStack 结束 —— 那条红长得像「判据坏了」，实际是夹具少带一个文件。
从前是每份用例自己写一行 `DEP`（`tests/test-sleep-gate.test.ts` 带 `check-test-concurrency.cjs`），
于是「新加一层共用依赖」= 十几份用例各自记得补一遍，漏的那份不报「忘带依赖」。
现在 `defineGateRepo` 复制脚本之后按 `require("./name.cjs")` **递归**补齐（已存在的目标不覆盖，
但仍走进去看它自己的依赖 —— 否则「脚本 A + 手工带上的 B」这种布局会漏掉 B 的传递依赖，实测撞过一次）；
**自己搭工作区而不走夹具**的那几份（今天没有 —— 存量已清零）复制完脚本后调
`copyGateDeps(落点绝对路径)` 同一件事。

**同一条路径只写一次**：用例声明的整目录 `copy`（`{ from: "scripts/lockfile", … }`）
与依赖链（`import "./lockfile/lock-diff.mjs"`）**会指到同一个落点**，各写一遍。Windows 节点上
`cpSync` 覆盖 `copyFileSync` 刚写过的那个文件时，读回来的是一整行 NUL +
`SyntaxError: Invalid or unexpected token`，而报错指向临时目录里那一份 —— 读起来像判据坏了，
实际是夹具自己写重了。所以收口点不是**顺序**（先 `copy` 后依赖链只是把雷埋起来：判据将来在那
目录里加一个 import 就再炸一次），而是**归属**：`files` / `copy` 先落、**拥有**它写过的路径
（目录级认祖先链），依赖链只补**还没有人写过**的那些，两条来路共用夹具里**唯一一处** `cpSync`。
契约由 `tests/gate-repo-single-write.test.ts` 守着（那条「只有一个 `cpSync` 调用点」的断言能
在退回「两条各写各的」时当场红 —— 只比内容比对不到它，覆盖写出来的字节与源一模一样）。

**扫描面「读不到时怎么办」只有一个出处 = `scripts/gates/gate-scan-read.cjs`**
（`readForScan` / `readBytesForScan` / `readdirForScan` / `walkForScan` / `dirExists` / `vanishedNote`）：
门禁读的是**工作树**，而工作树在扫描期间**不是静止的** —— 两个人都在删东西，
且第二个来源与本次提交毫无关系：
① `tests/` 下有自造自删的探针文件（`.setup-cleanup-probe-*` 一族）；
② **工作区根上有活跃的临时目录**（编辑器 / 测试运行器 / 另一个代理工作区留下的
`_tmp_*` 一族），清理它们的进程与本脚本不在同一条链上。
两条路撞上的是同一个竞态，于是有两种窗口 —— 列到名字读时已没、枚举当场 `ENOENT`。
后果形态是判据带着一个 Node 栈崩掉（`ENOENT: … scandir '…'`），**报错里没有一个字指向本次改动**，
而判据的真实语义（有违规 / 没有）与执行故障（环境竞争）被压成同一个退出码 ——
这两件事的下一动作相反（一个改代码、一个重跑），§13.6.2 里 `inconclusive` 与
`yours` 分家的理由就是它。

三条硬口径：

1. **只有 `ENOENT` 降级**，权限 / 形状 / 编码错误照冒（一起吞掉就把「读不到输入」
   变成静默放行，那是 §13.5.12「判据自称在跑、实际没跑」的反面）；
2. **消失数必须进结论行**（`vanishedNote()`）—— 静默跳过等于让判据在它其实没读过的东西上
   报绿；**报红那一支也要给**（只在绿色那行给，等于最需要读数的时刻反倒看不见）；
3. **「条目消失」与「扫描根不存在」是两回事**：条目级消失可安全跳过（它已不在，
   不可能承载任何违规，「跳过」与「工作区静止时遍历到它」等价）；而**扫描根自己不存在**
   是真故障（仓库被切了一半 / 跑错工作目录），静默跳过会得到「一份输入都没读」的假绿 ——
   这一档由 `dirExists()` 显式判，出口留给调用方（判失败，或落进 `base-check` 的
   `inconclusive`，语义与既有的 `if (!fs.existsSync(LIB)) return;` 同类）。

回潮由 `tests/gate-scan-read.test.ts` 拦，**三条探测器 + 各自的合成负控制**
（均在 C 组固定清单）：A 枚举 `tests/` 的判据必须引用共用读取器；B 吞 `ENOENT` 的那一句
全仓只许出现在共用件里；**C 从仓库根递归的判据**（`readdirSync(".")` / `walkScripts(".")`
一族 —— 它同时是 A、B 两条的**盲区**，的立案现场就在那里）必须引用共用读取器。
C 只认「仓库根」这一档：扫 `src/`、`src-tauri/src`、`e2e` 的判据走的是仓库内**稳定目录**，
别人不会在遍历途中把它删掉，把它们一起收进来是一次没有收益的大搬迁
（判据注释里写明了这个边界与它认的两种源码形态）。

**棘轮类判据在有文件没读到时一律拒绝 `--update`** —— 把不完整的读数记进基线，
等于让那些条目从此报不出来。这一档的调用方是
`check-dead-exports` / `check-comment-language` / `check-test-sleep` /
`check-tsc-diagnostic-executors` 四份，同口径（`check-test-it-each.cjs` 与 R5 那一半
都已翻成硬闸、不再有 `--update`，故不在此列；`check-gate-repo-boilerplate.cjs` 在
收尾时也翻成了硬闸 —— 基线删掉、`--update` 删掉，于是它也不在此列）。

**四条实质收益（不是「短一点」）**：

1. **收尾由 vitest 保证**，不再靠手写 `afterEach` —— 用例中途 throw 也照样恢复
   （这正是 §11.16 那条「收尾挂在 `use` 之后」的收益）。
2. **权限位收进夹具**。原先只有 2 份自己 `chmodSync(…, 0o755)`（理由写在各自的
   `beforeEach` 里：受限 umask 下新建目录不可写、`--update` 落盘基线会 EACCES），
   另外 14 份**理论上暴露在同一档上**。收进夹具之后这一档对所有调用点成立。
   （同族取舍见 `tests/helpers/symlink-dir.ts`：环境噪声不该被读成被测行为。）
3. **脚本落点是显式入参**，不再是各处复制时的偶然选择 —— 第十六个人不必读脚本
   源码猜它用 `__dirname/..` 还是 `process.cwd()`。
4. **三件事实分开交**：`run()` 交出
   `{ code, output, ran, status, spawnError, signal }`，把「判据**判出越界**」
   「脚本**根本没跑起来**」「被子进程信号杀」三类在账面上长成**不同的样子**。
   旧抄法 `execFileSync` 包 `try/catch` 折成一个布尔，而 `node` 报 `Cannot find module`
   退的**也是 1** —— 于是「夹具少带一个依赖」红成「门禁拦了本该放行的形状」，
   而 `expect(ok).toBe(false)` 在「根本没跑起来」那一格上**照样绿**。
   现场是 PR 的 `受影响用例` 那一格：页面上只剩 `expected false to be true`，
   本地同尺复算 10 条全绿 —— **那一跑属于哪一类，当时没有读数能分辨**，
   这一格要买的就是「下一次能分辨」。
   用法是**每条断言前先 `expectGateRan(r)`**（口径同 §13.6.4「拿不到测量 ≠ 测量结果是红的」：
   `false` 那一格既不许读成「判据红」，也不许读成「这个形状放行了」）。
   ⚠️ `code` / `output` 两个字段**值一字未改**：成功只给 stdout，**非 0 退出合并两条流**
   —— 违规原文常只在 stderr，而 `spawnSync` 下非 0 退出**不算 spawn 错误**，
   照 `res.error` 判就会静默丢掉 stderr（硬规则 27 那句「效应不许只转述自己的 stdout」）。
   这条量具契约由 `tests/gate-repo-run-facts.test.ts` 四条口径守着（含**正反两半**：
   同码的两格必须一格 `ran=true`、一格 `ran=false`，防止有人为了「让红少响」把两边一起判掉）；
   它**不在**任何一份被测门禁自测里 —— 量具的契约散在消费者中间，正是第十五份抄错时没人响的形状。

**判据 `scripts/gates/check-gate-repo-boilerplate.cjs`**（钩子 D 组，**硬闸**）判的是那个
**具体形状**：文件里出现 `tmpdir()` + `execFileSync(` 的窗口里出现 `join(workdir`

- **没有** import 共享件 —— 三条同时成立才判红。**不判**「这段代码该不该抽共用」：
  那是收益判断，静态判会误报一片（§12.18 明写别再为它新写启发式扫描器）；只有
  「造个临时目录」一条是极常见的正当写法（`test-db` / `symlink-dir` / 产物探针），
  不吃这一刀。

**已知边界**（明写在案，别当成完备）：站点认的是「工作区变量名恰好叫 `workdir`」
这一写法 —— 改名就漏。它钉的是**模板的抄写形态**，而模板里那个变量就叫 `workdir`
（十六份实测全一致）。

**存量已清零、判据已翻硬闸**（收尾）：原先留了三份没迁
（`check-file-structure` 大量直接 `writeFileSync` 造 Buffers；
`check-reformat-only` 要 git init + 软链 `node_modules` + 工作区之外的探针配置；
`gate-executors` 是把**全部**判据脚本过滤拷贝过去，与「单脚本」模型不同形），
它们曾进 `scripts/.gate-repo-boilerplate-baseline.json`。三份都迁完之后棘轮只剩坏处：
`--update` / `--allow-new` 两个动作都无事可做，留下的却是一条「手改那份 JSON 就能把新的
手搓样板登记成已知存量」的通道 —— 硬闸类本来没有的中间态（§13.6.2 的两类对照）。
所以基线文件已删、两条放宽旗标已删，**命中即退 1**。

那两处「夹具选项盖不住」的形状也没把四件套搬回来，而是用夹具已有的口子：

- `check-reformat-only`：`git init` + 软链 `node_modules` 写进 `setup`，
  `launcher-core/` 与 `executable-resolve.ts` 写进 `copy`（缺了就 exit 2，
  长得像「门禁坏了」）；
- `gate-executors`：临时区里要放**全部判据脚本**、却**不能**放 `quality-gate.mjs` /
  `.githooks/` / `package.json`（它们是判据的**执行者来源**，在场就造不出「无执行者」那一档），
  所以过滤拷贝写进 `setup` —— 那是判据语义的一部分，不是图省事。

**新写的门禁自测就该用 `defineGateRepo`**（这条现在没有「登记进基线」这条退路了）。

**为什么不给夹具做 `file` / `worker` 档**：实测 `mkdtemp + copyFileSync + rmSync`
一轮 **0.16ms**（200 轮 32ms），升档买不到墙钟；而 `scope: "test"` 是**语义必需**的 ——
判据扫的是「工作区里有什么」，用例之间串文件会让「拦住了」变成「上一条的文件还在」。

#### 11.16.2 探针改真实入库文件后的还原：凭据是快照字节，不是 git 索引

> 口径：**用例不许用 `git checkout -- <文件>` / `git restore -- <文件>` 清理工作区。**
> 要还原就还原成自己进用例那一刻拍下的那份**字节**（共享件
> `tests/helpers/probe-restore.ts`：`snapshotPaths` + `restoreToSnapshot`）。
> 回潮由 `tests/probe-restore.test.ts` 拦（剥注释后扫 `tests/**` 的文本，数组形 /
> `checkout HEAD -- <路径>` 字符串形 / `restore --` 三种形状各自命中，实测 9 格 816ms；
> 在 C 组固定清单里）。

`tests/check-doc-references.test.ts` 的多数组是「真仓库文件上改 → 判 → 还原」（判据读的是
整仓扫描面，夹具仓库喂不饱它们）。它的收尾网此前长这样：`git status --porcelain` 说名单里
哪一份脏了，就对那一份执行 `git checkout --`，注释里写着前提「脏 = 探针留脏了」。**这个前提
不成立**：`git status` 分不出「探针留下的脏」与「这条分支上本来就在做的未提交工作」，
而两者的处置逐字相同。实测两次把同一分支上正在写的文档整档退回 HEAD（一次 92 行新增，
第二次靠 `docs/generated/` 的同名镜像才恢复回来）。

同一族的第二处现场在本单里一起改掉：`tests/freshness-ledger-backend.test.ts` 往真实入库的
`scripts/freshness/.e2e-freshness.json` 写一份假账造「机器分支」提交，再 `git checkout HEAD -- <文件>`
收回去 —— 那一格工作树里如果正躺着本机跑出来的新账，就被它抹掉。**判据认字符串形**就是
为了这一处：`execFileSync` 的数组形与 `checkout HEAD -- <文件>` 的字符串形是同一件事的两种写法。

后果不对称，所以只能往一边收：探针没还原 = 工作区脏（可修、看得见）；把工作区当探针还原
= **未提交的工作没了**（只能重放，且 `git reflog` 里没有任何痕迹）。

三条口径（都在 `tests/probe-restore.test.ts` 里有对应格子）：

1. **快照取在模块加载时**，比任何 `it` 都早 —— 于是「进来之前的脏」会被原样带出去，
   而不是被当成探针的产物清掉。
2. **当前字节已等于快照就一次写都不做**（`restored` / `unchanged` 分开返回）。多余的写
   会把 `mtime` 与文件锁递给别人的工作，而这一族守的恰恰是「别碰别人的未提交」。
3. **`null` 与空文件是两种状态**：`null` = 拍下那一刻这份文件不存在（探针自己造的文件），
   还原 = 删掉；空文件 = 它本来就在、内容就是空，还原 = 不写。混成一格的表现是
   「探针造的文件留在仓库里，而还原自称干净」。

还原做不成才红，且红里点名「是哪一份、为什么」。**刻意不**再拿 `git status` 判
「名单里还有脏文件」：这一档没有能力分辨那两种脏，而它一响就必然要么误报、要么把人
指去退回别人的工作 —— 实测这一格上线时就把全部 59 条用例判红，因为工作区里正躺着
一份未提交的文档改动，而那正是本单要拆掉的那个混淆本身。

**落盘口是注入的**（`ProbeIo`，默认真 `node:fs`）：性质「进之前就脏 ⇒ 跑完还是那份脏」的
回归必须跑在**临时目录**上 —— 为了防丢工作而拿真实工作区测它，自己就成了那次丢工作
（口径同 把 `doc:render` 那组改成夹具仓库）。

**已知边界**（明写在案）：还原面 = 调用点给的名单（今天是那四份入库文档 + 两份探针
新建件）。名单外有人动了文件，这一档既不管也不报 —— 那不是探针留的脏，那是人的工作。

> ⚠️ 这一档只管**还原**那一半（写完了要能写回去）。**别写真实树**那一半在
> **§11.16.3** —— 两边现在都在之后，`tests/check-doc-references.test.ts` 已经不再往真实
> 入库文档上写一笔，那份名单于是从「还原目标」变成了「**核对它没被动过**」的断言面
> （名单本身逐份写在那份用例里，不在这里抄份数）。

#### 11.16.3 探针不写真实入库文档：一次性 `git worktree` 克隆

> 口径三句话：
> ① **写探针落在克隆里**，真实工作树一次都不被写 —— 共用件
> `tests/helpers/probe-worktree.ts`（`createProbeTree(realRoot)`）；
> ② 克隆是「**此刻工作树的忠实副本**」：`worktree add --detach <临时目录> HEAD` 之后，
> 把真实树里脏的那几份（改 / 新建 / 未跟踪**目录** / 已删除）逐项搬进去 ——
> 只带 HEAD 会让探针看到的与作者看到的不是一棵树；
> ③ **建不出来就抛，不许静默退回真实树** —— 退回等于把这一档关掉而账面照样绿。

**为什么必须做**： 修好还原之后，读的那一侧仍然敞着 ——
「改一笔 → 起子进程判 → 还原」这中间，任何并发读者读到的都是探针那一笔而不是仓库事实。
当场量到的三件：一次 `check-doc-references.cjs` = **252ms / 242ms**（同进程连跑两次）
就是那段窗口的长度；那份用例有十几组探针各开一次这样的窗口；
而**已确认在场的读者**是 `tests/comment-language.test.ts` —— 它直读
`docs/reference-facts.md` 逐行找 `comment.language.asciiOnly` 那一行，而那份文件正在写探针名单里。
把「能搬的组」搬进 `createGateRepo` 夹具仓库之后，剩下的这几组只能改真实文件
（判据读的是整仓扫描面，夹具喂不饱它）—— 那不是疏漏，是当时留了一半。

**为什么一棵而不是每组一棵**：`git worktree add` 实测 **4.81s**（本机，3158 份文件），
十几组各一棵会把这一段从秒级抬到分钟级，而换来的隔离量是**零** ——
同一棵工作树里的两组探针本来就不并发（vitest 文件内串行）。要挡的是**别的用例文件**
在同一时刻读同一份文档，所以文件级一棵 + `afterAll` 注销刚好对上那个粒度。

**稀疏检出与预算**：文档引用判据的探针（`tests/product-doc-counts.test.ts`、
`tests/check-doc-references.test.ts`）传 `DOC_GATE_PROBE_SPARSE`，只物化 `docs` / `scripts` /
`tests` / `tools` / `src-tauri` / `.githooks`、根级配置文件与 `doc-facts` / 布局判据点名的
`src` 源文件（约 1.7 千份，而非全仓 8 千多份）；`src` 其余与 `changelog.d` 不整目录检出，
只靠存在性判据用到的目录用 `ensureDirs` 留一份占位文件 / 补空目录。探针用例用显式
`PROBE_TREE_TIMEOUT_MS`（不是全局 30s）把「建树慢到超时」与断言红分开；
`createProbeTree` 把在册探针登记进 `activeProbes`，`afterEach` 调
`disposeActiveProbeTrees()`、进程退出再兜底清一遍，超时打断 `finally` 时也不会把
`doc-probe-tree-*` 与 `.git/worktrees/` 登记留下。

**两条边界**：① 本件不建 `node_modules` 的 junction（判据与被测件只要 `node:` 内建 +
本地 `.cjs`，实测在裸工作树里跑得起来）；将来若真要在克隆里跑需要依赖的件，
先读 `scripts/gates/base-check.mjs` 文件头那段「**必须先摘 junction 再删 worktree**」——
少那一步，`worktree remove` 会顺着链接删进调用者的 `node_modules`。
② 收尾顺序是「先 `worktree remove`（注销 `.git/worktrees/` 那条登记）再删临时目录」，
反过来的话登记会留在**仓库**上指向一个不存在的路径，之后每个人 `git worktree list`
都看得见 —— 本件第一版就因为一个 `sep` 写错在中途抛错时留下了这么一条（现场记在
`tests/probe-worktree.test.ts` 的第二格里）。

**手工收临时 worktree 走 `pnpm worktree:remove <路径>`**：它按链接形态摘
（junction 与 symlink 两形走同一条 Node 原语路径），只认 `lstat` 确认链接本体没了才让
git 注销登记。别手敲 `cmd /c rmdir` 再丢掉退出码 —— 那一形对 MSYS symlink 会退 145
且链接仍在，随后被 `worktree remove --force` 穿进主检出，把依赖树删空。

**执行者**：`tests/probe-worktree.test.ts`（三条：脏的四种形状逐项进克隆、
中途抛错不留登记、建不出来时不退回真实树）与消费方自己的那份用例
（`tests/check-doc-references.test.ts` 的 `afterEach` 现在断言的是「真实树逐字未变」）。

### 11.29 统一测试脚手架：`tests/harness`

测试基建的公开入口收在 `tests/harness/index.ts`，新用例优先从这里按需导入，避免各文件重复拼
临时目录、内存库、caller 与渲染样板：

| 能力           | 入口                                                                                                                      | 职责边界                                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 临时 SQLite    | `createTestDb()`                                                                                                          | 返回 `{ db, reset, dispose, seed }`；建表 / schema 与 `tests/helpers/test-db.ts` 同一份实现，`dispose()` 幂等释放连接，`seed.*` 绑定当前实例                              |
| tRPC caller    | `createCaller(options)`                                                                                                   | 默认 `makeCtx` / `makeUser` 身份走服务端主路由；`options.user` / `headers` / `ctx` 可覆盖；路由模块首次调用时才加载                                                       |
| 临时仓库       | `createTempRepo(options)`                                                                                                 | 预置文件树 / 目录、可选 `initGit`，git 子进程统一经 `gitSandboxEnv()` 隔离；`dispose()` 显式清理。`tests/helpers/gate-repo.ts` 的 `createGateRepo` 复用同一内核           |
| 功能渲染       | `renderFeature(ui, options)`                                                                                              | 复用 `renderWithProviders` 的真实 QueryClient + tRPC 管线，默认再包 `ToastProvider`（`toast: false` 可关）；`createFeatureServer(router)` 管理测试 router 的 MSW 生命周期 |
| 前端基建       | `createTestQueryClient()` / `setupTrpcServer(router)` / `forwardForTest(...)` / `createTestTRPC()` / `testTrpcEndpoint()` | hook 级用例自建 wrapper 时要的隔离 QueryClient、MSW server 与测试 router；实现仍在 `tests/helpers/**`，公开入口只留 harness                                               |
| 边界 fake      | `createFakeComfy()` / `createFakeClock()` / `createFakeIds()`                                                             | 只替外部边界：ComfyUI HTTP（handler 或 `listen()` 临时端口）、时间（含 `install()` 冻全局 Date）、确定性 ID                                                               |
| Vitest fixture | `test` / `expect`（`tests/harness/fixtures.ts`）                                                                          | 提供 `fakeClock`、`fakeIds`、`tempRepo`、`renderFeature`；用例结束自动销毁临时仓库并卸载渲染结果，可继续 `.extend()`                                                      |

四条边界：

- **职责不重叠**：已有 `tests/helpers/**` 的专项夹具（`gate-repo`、`probe-worktree`、`wire-mock-boundary` 等）
  继续留在原处；新脚手架只收「建库 / caller / 临时仓库 / 渲染 / 边界 fake」这层公共入口，不复制它们的实现。
- **收尾显式或交给 fixture**：手写 `createTestDb` / `createTempRepo` 必须 `dispose()`；用例里优先用
  `test.extend` fixture，让 vitest 在用例抛错时也执行收尾。
- **复杂夹具自带自测**：`tests/harness/*.test.ts(x)` 覆盖 fake 的状态流转、临时仓库清理与 caller 走真实主路由；
  改这些公共入口必须同批更新自测。
- **旧入口只减不增**：`tests/helpers` 的四份公共基建（`test-db` / `render-with-providers` / `trpc-msw` /
  `test-trpc`）已标 `@deprecated` 并指向 harness 的同名入口；引用按文件计数**只许减不许增**，
  执行者是 `scripts/gates/check-legacy-test-helpers.cjs --staged`（pre-commit D0），
  `--report` 出存量趋势。对照表与分批迁移清单见 `docs/guides/TESTING.md` §统一测试脚手架。

四批迁移（每批都是「改引用 → 这一格自然下降」，不新增判据）：

1. 前端渲染 / MSW / 测试 router 面 —— 业务用例已 0 引用；
2. 新建 `tests/**` 用例的内存库引用 —— 新文件带引用即被准入拦下；
3. `src/**` 伙伴测试的内存库引用 —— 存量最大的一批；
4. `tests/helpers/test-db` 的数据面并入 harness —— 目前 harness 的 `createTestDb()` 仍包一层旧实现。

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
执行，硬闸仍只有文件结构 900 行硬上限与 500 行存量棘轮。

**规模与耗时目标**：

- 单元测试文件目标 **≤ 300 行**，超限按行为边界拆分；> 500 行的存量文件受 `file-size-ratchet` 约束
  （改动时不许变大），> 900 行即硬闸阻断。
- 单条用例目标 **< 1000ms**；超过 1 秒的慢用例必须在用例名或紧邻注释里写明「为什么必须慢」
  （真子进程 / 真文件系统 / 真浏览器等），并优先改成分层执行或注入边界 fake，**不靠继续抬高
  `testTimeout` 或 `COMFY_TEST_TIMEOUT_SCALE`**（口径见 §11.13）。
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
