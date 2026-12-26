/**
 * 固定结构守护清单：与本次改动无关、每次提交都要跑的那批用例的**唯一出处**。
 *
 * 为什么单独成一份、而不是留在 scripts/affected-tests/affected-tests.mjs 里：那份是判据代码，而这一张表
 * 每登记一条就顺带写下「为什么必须进固定清单」的几行说明 —— 于是「登记一条守卫」的表现
 * 变成「判据文件又长了几百行」，最后被自己的长度棘轮挡住（check-infra-file-size.cjs 是全层
 * 扫描，affected-tests.mjs 一度 957 行 / 基线登记 952）。清单与它的理由是**数据**，判据的
 * 编排是**代码**，分档之后：登记表可以一直写清楚理由，不必为行数牺牲说明；判据代码也回到
 * 读得动的尺寸。搬过来的文字与语义逐字保留，只换了一个位置。
 *
 * 谁在读这张表（改动时同批核对）：
 *   · scripts/affected-tests/affected-tests.mjs —— 编排时并入清单（唯一使用方）；
 *   · scripts/gates/check-declaration-readers.cjs —— **解析**这份清单来核对「声明 ⇄ 读者」台账；
 *   · tests/affected-tests.test.ts / tests/declaration-readers-gate.test.ts —— 钉住清单与台账。
 */
export const FIXED_STRUCTURAL_TESTS = [
  "tests/a11y-axe-stories.test.ts",
  "tests/single-logger-channel.test.ts",
  "tests/container-single-access.test.ts",
  "tests/core-spine-single-source.test.ts",
  "tests/lib-node-only-declarations.test.ts",
  "tests/core-barrel-entry-discipline.test.ts",
  "tests/test-mock-targets.test.ts",
  "tests/repository-base-purity.test.ts",
  // 「平台侧没有自动兜底」这件事现在是文档口径 + 仓库现实两头都要对上：加回一份
  // `.cnb.yml` 不会让任何现有判据变红（规范 §13.5.3 的结论只写在正文里），而它一旦
  // 存在就会被读成「有 CI 兜底」——绿灯可信度的地基不能靠人记得住。
  "tests/no-platform-ci-config.test.ts",
  // 「PR 上跑什么」那份清单里的每个名字，**执行者是谁** —— 这条判据
  // （`scripts/gates/check-gate-name-executors.mjs`）的**自证**：它证明那个判据能红。
  // 不进固定清单的话，它只在 `scripts/ci/ci-gate-names.mjs` 改动时才跑 ——
  // 而「有人把它的某条用例删掉或改软」恰好**不在**改动面上，表现不是红而是
  // 「判据恒绿而没人验过它能红」：与 `doc-check-hook-wiring` 同因进固定清单。
  "tests/ci-gate-names.test.ts",
  // 平台侧「重档静态判据」那一格与「这次改了什么」那一跳的守卫（ISSUE #2224 / #2255）。
  // 这两条的价值都是「每次提交都要跑」：那一格是平台侧唯一跑整张注册表的地方，
  // 而「改动面」的算法一旦漂开，收窄、壳门禁、受影响用例三处会**各按各的**算一遍
  // （改名的旧路径算不算？三点还是两点？）。不登记进固定清单的话，它们只在被测的
  // 脚本改动时才跑 —— 而「有人把算法改软」恰好不在改动面上。
  "tests/ci-heavy-gates.test.ts",
  "tests/changed-scope.test.ts",
  // 那条判据的姊妹件：「环境前提」那一步（`scripts/ci/ci-env-probe.mjs`）在**任何依赖
  // 安装之前**回答「在的那几件版本够不够」与「`.cnb.yml` 配错了没有」。它的回潮形态
  // 恰好**不在改动面上**：`ps7OnlySyntaxIn` 那两份副本住在 `scripts/` 与 `tests/` 两边，
  // 改任意一侧都不会把另一侧拉进受影响清单（一份是 `.mjs`、一份是 `.ts`，import 图
  // 追不到），而漂了的表现是「副本照着旧的判、配置里新写法一路放过」——正是 ISSUE #1959
  // 那一整族「两份答案各自漂移」的形态。列进固定清单：它对账的是**两处文本**。
  "tests/ci-env-probe.test.ts",
  // 「`.mjs` 入口经 Node ESM 直接加载 `src/**`」这条路的说明符形态（ISSUE #1959 第七跑）：
  // `e2e/support/preflight-python.mjs` 静态 import 两个 `.ts`，而它们内部的相对 import
  // 缺了 `.ts` 后缀 —— `tsc` / eslint / **vitest** 三处走打包器解析、全都放过，于是
  // 「用例全绿、`node scripts/e2e/e2e-run.mjs` 一跑就退 1」，红在 `E2E 关键流程` 那个
  // 只有平台侧才会到的 stage 上（实测 897ms 崩在加载期）。这条判据按 **Node 的口径**
  // 走一遍解析链，与既有三条不是同一条解析链 —— 列进固定清单是因为它守的是
  // 「别的判据看不见的那条路」，只在受影响时才跑等于让它随下一次新增 `.mjs` 消费方过去。
  "tests/mjs-node-esm-resolution.test.ts",
  // 脚本档类型检查的棘轮（ISSUE #2524 / 规范 §13.5.14.1）：它守的是「判决面有没有把
  // 未被 import 的 `.mjs` 收进来」+「存量账只降不升」。这两件事的回潮形态都**不在
  // 改动面上** —— 改窄 `tsconfig.scripts.json`、或把 `--update` 实现成「照被截断的一跑
  // 重写基线」，都不会把这份用例拉进受影响清单（它 import 不到判据，靠子进程跑真脚本），
  // 而漂了的表现正是本案那一格：面小了、账清了、账面全绿。与上面那几条同因进固定清单。
  "tests/scripts-typecheck-ratchet.test.ts",
  // 条件性 skip 的登记表：全绿里的 `N skipped` 不说明「绿的是哪一种」，尤其产物级探针
  // （没构建过的检出上整块不判）。这条守住「每个暗掉的站点都有人登记它为什么暗」。
  "tests/conditional-skip-registry.test.ts",
  // 本层自己的判据必须在**每一次**提交里跑：解析器一旦把「自己」算漏了，
  // 只有这一条能发现（它守的是「增量层还在增量」这件事本身）。
  "tests/affected-tests.test.ts",
  // 「拿正则断言源码形状」前要先剥注释 —— 这件事仓里已各自内联了 18 份（ISSUE #1192），
  // 而 §12.12 的孪生判据抓不到（每份都远小于 60 行）。台账双向都拦：新增一份 = 红，
  // 收敛掉一份却没收紧台账 = 红。它守的是「这张表还有没有记账能力」，与本次改动无关，
  // 所以必须进固定清单（只在受影响时才跑，等于让下一次复制悄悄过去）。
  "tests/strip-comments-single-source.test.ts",
  // 软断言的**使用面**（规范 §11.18）：`expect.soft` 只该用在「一张清单逐项判」的
  // 循环体里，落在循环外会把真正的原因吞掉（软断言失败后下一行照跑、抛 TypeError，
  // 报告里只剩那条 TypeError）。它同时是判据自己的门禁自测 —— 口径（同行循环、
  // 折行循环头、循环之后的语句）每一条都得有人钉住，而这些口径是「下一次新增
  // 一处软断言」时才走得进的路径，所以必须进固定清单（与本次改动无关也照跑）。
  "tests/soft-assertion-gate.test.ts",
  // 并发档位的**使用面**（规范 §11.19）：`it.concurrent` 不是免费的旋钮 ——
  // 同步阻塞的用例改它零收益（实测 7.75s → 7.75s），真起进程的用例改它要和
  // 真资源（临时目录 / 库 / 端口）的隔离一起改（实测红 2 条），而它与上一轮
  // 刚收口的 `expect.poll` **机制上互斥**（实测 20/20 红、次序反转 0/20 红）。
  // 它同时是判据自己的门禁自测 —— 三条口径（并发 × poll / 缺隔离声明 /
  // 折行站点）每一条都得有人钉住，而它们是「下一次有人想给用例加并发」时才
  // 走得进的路径，所以必须进固定清单（与本次改动无关也照跑）。
  "tests/test-concurrency-gate.test.ts",
  // 类型层断言（`expectTypeOf` / `assertType`）的**执行者在场**（规范 §11.20）：
  // 这两者在 vitest 里**没有牙**（实测 `expectTypeOf<string>().toEqualTypeOf<number>()`
  // 跑 `vitest run` 是 Tests 1 passed），唯一执行者是 `tsc --noEmit`，而 tsc 只按
  // `tsconfig.json` 的 include 面收文件。所以判据钉的是「站点落在 include 面里吗」——
  // 站点一旦出界，全仓断言**同时变装饰品且没有任何一处报错**（实测收窄 include 之后
  // tsc 与 vitest 双双报绿）。它同时是判据自己的门禁自测 —— 该放的（`.test-d.ts` /
  // 零站点 / 夹具字符串里）与该拦的（出界 / 折行站点 / 解析失败）每一条都得有人钉住，
  // 而它们是「下一次有人加类型层断言」时才走得进的路径，所以必须进固定清单。
  "tests/type-assertion-gate.test.ts",
  // `ctx.annotate` 的**消费方在场**（规范 §11.21）：它写下的注释只有失败时在 text
  // reporter 里可见，`--reporter=json` 的产物里一个字都没有，唯一读数通道是
  // programmatic API —— 所以「挂一把没人读的注释」比不写更坏（让人以为有人管）。
  // 判据因此只判一件事：有站点就必须登记消费方。它同时是判据自己的门禁自测 ——
  // 该放的（零站点 / 台账在场 / 夹具字符串里）与该拦的（台账缺 / 折行站点 /
  // 台账解析不了）每一条都得有人钉住，而它们是「下一次有人挂注释」时才走得进的路径，
  // 所以必须进固定清单（与本次改动无关也照跑）。
  "tests/annotate-consumer-gate.test.ts",
  // `ctx.task.meta` 写下的数据**有读的人在**（规范 §11.22）：它是相邻那两条里唯一
  // 能从 CLI 那侧读到的通道（实测自定义键原样落进 `--reporter=json` 的报告、绿的用例
  // 也带），但门禁链跑 vitest 没带 `--reporter=json` / `--outputFile` —— 写了没人读，
  // 数据落进空气而表面上像「已经登记了」。判据只判一件事：有站点就必须登记消费方。
  // 它同时是判据自己的门禁自测 —— 该放的（零站点 / 台账在场 / 无关的 meta 用法 /
  // 夹具字符串里）与该拦的（台账缺 / 折行站点 / 台账解析不了）每一条都得有人钉住，
  // 而它们是「下一次有人往报告里塞事实」时才走得进的路径，所以必须进固定清单。
  "tests/task-meta-consumer-gate.test.ts",
  // `test.todo` 的**消费方在场**（规范 §11.24）：它零成本、且没有任何东西在读它
  // （退出码 0，而门禁链只看退出码）—— 一条 todo 就是一份「这件事还没有人做」的
  // 声明挂在没人看的地方。它同时是判据自己的门禁自测 —— 该放的（零站点 / 台账在场 /
  // 夹具字符串里）与该拦的（台账空 / 台账缺 / 折行站点 / 台账解析不了 / `describe.todo`）
  // 每一条都得有人钉住，而它们是「下一次有人留一条还没做的用例」时才走得进的路径，
  // 所以必须进固定清单（与本次改动无关也照跑）。
  "tests/test-todo-gate.test.ts",
  // 测试层裸 sleep 的**使用面**（规范 §11.14）：它是「升级后把新写法当默认」这一档
  // 里唯一**没有执行者**的一条 —— §11.14 写的执行者是「review 拦下」，而上一轮清掉的
  // 6 个文件是抽样：同一个数在两次盘点里从 20 变成 38，不是「修完又长回来」，而是没有
  // 判据在数（同族先例：check-comment-language.cjs 自称在钩子里跑、实际一个执行者都没有）。
  // 它同时是判据自己的门禁自测 —— 该拦的（赌时间 / 空声明 / 棘轮上涨 / --update 放水）
  // 与该放的（声明豁免 / 折行站点 / 夹具字符串 / 没被 await 的 Promise / 声明作用半径）
  // 每一条都得有人钉住，而它们是「下一次有人在用例里等异步」时才走得进的路径，
  // 所以必须进固定清单（与本次改动无关也照跑）。
  "tests/test-sleep-gate.test.ts",
  // `waitFor` / `expect.poll` 的**边界**（规范 §11.14.3）：`check-test-sleep.cjs` 管住了
  // 裸 sleep 那一半，而更大量的一半（全仓 211 处 `await waitFor`）此前一条判据都不认识。
  // 判的不是「有没有 waitFor」（它没被废弃），是「两种正当形态之外都不许有」：
  // 等 DOM（jest-dom 匹配器与 expect.poll 类型不兼容）与假定时器窗口内，两者由判据
  // 自己认出来；其余一切等值的 `await waitFor` 都是越界。
  // 它同时是判据自己的门禁自测 —— 该拦的（等值）与该放的（等 DOM / 假定时器 / 本地同名
  // helper / 夹具文件）每一条都得有人钉住，都是「下一次有人写等待」时才走得进的路径，
  // 所以必须进固定清单（与本次改动无关也照跑）。
  "tests/test-waitfor-gate.test.ts",
  // 「一个用例一把时钟」（规范 §11.14）：上一条管「等落定用哪个 API」，这一条管
  // 「同一格里别混两把时钟」。先拿真实时钟 `expect.poll` / `await waitFor` 等一段、再
  // `vi.useFakeTimers()`，那条用例的耗时就成了「机器当下给多少算多少」，而 `testTimeout`
  // 有上界 —— 越过之后被抛下的 continuation 落进下一条用例的假时钟窗口，负载下症状成对
  // （先超时、再 `Timer APIs are not mocked`）。另一半是 `expect.poll` 落在已开好的假时钟
  // 窗口内（它不推进假定时器）。该拦的两条与该放的四条（挂载位置 / 隔壁 describe 的窗口 /
  // 注释 / `it.each` 两段式）逐格钉着 —— 判据把自己的规则静默判死过一次（共享 `g` 正则的
  // `lastIndex` 残留），就是靠这些反向样本抓回来的。
  "tests/test-single-clock-gate.test.ts",
  // 参数化用例 `it.for` ⇄ `it.each` 的存量棘轮（规范 §11.15）：§11.15 那句
  // 「本仓库已全部转换完」此前没有执行者，实测又长出 2 处 —— 同 check-test-sleep 的病。
  // 它同时是判据自己的门禁自测 —— 该拦的（`it.each` / `describe.each` / `test.each` /
  // `--update` 上涨）与该放的（棘轮内 / 本地同名 helper / 夹具字符串 / 夹具文件）
  // 每一条都得有人钉住，都是「下一次有人写参数化用例」时才走得进的路径，
  // 所以必须进固定清单（与本次改动无关也照跑）。
  "tests/test-it-each-gate.test.ts",
  // 门禁扫描面的**共用读取器**（`scripts/gates/gate-scan-read.cjs`）：15 份判据都在枚举
  // `tests/`，而并发用例会在里面写自删探针 —— 收之前有 5 份各写了一份私有容错、
  // 10 份要么裸读要么把任何错误一起静默吞掉，撞上空档就是整个 D 组带着 Node 栈崩掉，
  // 报错指向一个谁都没碰过的路径。它同时是**回潮判据**（私有副本 / 不走共用件都报红），
  // 而回潮的形态正是「下一次有人新写一份判据时顺手复制那四行」——
  // 所以必须进固定清单（与本次改动无关也照跑）。
  "tests/gate-scan-read.test.ts",
  "tests/form-field-wiring-gate.test.ts",
  // 配置的**共享项有没有真的落到两档上**（规范 §11.17.3）：这一档的口径在本仓库
  // 写反过一次（「`projects` 不继承声明方 `test` 的选项」），共享项因此被复制成
  // 两份 spread；本轮复现那次实测、订正口径并让共享项回到根 `test`。
  // 判据用 vitest 自己的 `createVitest()` 读**解析后**的配置逐档核 ——
  // 「口径改对了」不等于「以后不会写回去」，而这条判据的对象正是那一步。
  // 它同时钉住两件解析值判不出来的事（`globals: false` 删掉解析值不变、
  // `environment` 不许抬到根级），所以与本次暂存改动无关也照跑，进固定清单。
  "tests/test-config-inheritance.test.ts",
  // 入口的**重依赖静态可达性**（规范 §12.19 / 02 §2.9）：barrel 转出重依赖模块 +
  // 入口静态 import 那个 barrel = 首屏多下载一整个画布引擎。这条守的是「下一次新增
  // 一条静态边」—— 那种改动的形态极平常（在 barrel 里多转出一个模块、入口顺手多取
  // 一个名字），而它读的是**跨目录的 import 图**：改 `components/studio/` 不会把这条
  // 判据带进受影响集（判据住在 `scripts/`，`tests/` 里那份对应的自测也只在同批才跑）。
  // 与本次暂存改动无关也照跑，进固定清单。
  "tests/check-barrel-heavy-deps.test.ts",
  // router 层的错误信封：裸 `throw new Error` 会被 tRPC 归成 INTERNAL_SERVER_ERROR，
  // 「越权与不存在同形」就只剩一句没有判据的话（台账 E8）。这条同时验 eslint 配置里
  // 那条 selector **真的会响** —— 「配置写在」与「配置在跑」是两件事（§11.7 同源），
  // 而它守的是「下一次新增一处就红」，与本次改动无关，所以进固定清单。
  "tests/router-error-envelope.test.ts",
  // 视图层 store selector 的形态（ISSUE #1780）：selector 里现拼对象 / 现造新数组
  // ⇒ 每次 store 写入都返回新引用，字段没变也重渲染、`React.memo` 一起失效。它与
  // 上面那条同构：**既**真扫 `src/**` 断言存量为零（现在就是零），**也**验 eslint
  // 配置里那两条 selector 真的会响。它守的是「下一次新增一处就红」—— 那种改动住在
  // 各处视图文件里，而判据自己住在 `tests/`，不会被改动的 import 图带进来，所以进固定清单。
  "tests/store-selector-shape.test.ts",
  // 网络入口的**可达面**：`tools/workshop-mcp-http.ts` 暴露的是会写库、会花本机额度的
  // 工具，而它没有鉴权 —— 「谁连得上」就是唯一信任边界。`listen()` 省掉 host 会绑 `::`
  // （所有网卡），发出通配 CORS 会让用户浏览器里的任意站点也能驱动；两种表现都不会让
  // 现有任何一条判据变红，也不会在本机报错（页面照常、端点照常）。它守的是**下一次把
  // host 参数省掉 / 把通配加回来**当场就响，与本次暂存改动无关，所以进固定清单。
  "tests/mcp-http-entry-loopback.test.ts",
  // 覆盖率配置的**键必须还能落到真实文件**（规范 §11.7 / §18.6）：`coverage.include`
  // 与 `coverage.thresholds` 的条目指向已删模块时不报错、不告警、不进报告 —— 表现是
  // 一扇写着有、其实没人判的门。实测两次删模块都没带走配置：`routers/train.ts`
  // （连一条 100/100/100/100 的档一起留下）与 `comfyui/executor-scheduler.ts`，
  // 而 68 份判据扫的是 `src/**`，配置文件本身不在任何一份作用域里。它守的是
  // **下一次删/搬模块时忘了清配置**，与本次暂存改动无关，所以进固定清单。
  "tests/coverage-targets-exist.test.ts",
  // 「挂载即欠执行者」：root.ts 每挂一条 procedure，就必须有测试真的调用它。
  // 这条判据的对象正是「router 挂了、接口能通、却从来没人跑过」这一族（台账 E3），
  // 而它守的是**下一次新增** —— 与本次暂存改动无关，只在受影响时才跑等于形同虚设。
  "tests/trpc-surface-executors.test.ts",
  // 产物布局的单一出处判据：`src/` 里出现第二处「产物根 / 产物地址 / 地址→磁盘」就红。
  // 这条守的是「同一句布局被抄七遍、其中两遍对同一个输入结论相反」那一族（台账 A8
  // 第二段：成片合成因此每条镜头必败），而它必须在**新增**时响 —— 与本次暂存改动
  // 有没有碰到 media/ 目录无关，所以进固定清单。
  "tests/artifact-layout-single-source.test.ts",
  // 客户端写的 REST 地址必须有落点：`src/**` 里以引号 / 反引号 / `}` 紧接 `/api/`
  // 的字面量，得能在 `src/app/**` 的目录形状里找到一个 route handler。这条守的是
  // 「路径写得很像真的、handler 根本不存在」那一族（台账 E3‴：三条实测 404，
  // 调用点一句 `catch {}` 就咽成空态，全仓库没有一条判据红过）—— 新增一条假地址
  // 与本次暂存改动无关也必须响，所以进固定清单。
  // ⚠️ `}` 那一档原本是整类语法豁免（理由是「前面是 `}` 的一定是 ComfyUI 的接口」），
  // 台账 E14 把它改成了默认判 + 按整条地址登记：`` `${base}/api/custom-nodes/manifest` ``
  // 也是 `}` 开头而它是同源地址，那条死地址就是从这格躲过去的。
  "tests/rest-endpoint-targets.test.ts",
  // 组件工作台的注入层（`.storybook/data-sources.tsx`）—— story 的**公共依赖**，
  // 而它守的那条口径（「不给数据依赖型组件 mock 假形态」）恰好最容易悄悄失效：
  // 往注册表里塞一份手写示例对象，所有依赖它的 story 一起变成「看着正常、真机上
  // 不对」，画布上完全看不出来。这条同时管点目录有没有进 tsc / eslint 的扫描面
  //（那是一个「写了没人看」的位置）—— 与本次暂存改动无关也必须响，故进固定清单。
  "tests/storybook-data-sources.test.ts",
  // 「调用点的形状错误不许被咽掉」（台账 F13）：`as never` 逐处登记 + 投影参数不许是
  // unknown + `.select(… as never)` 这个形状零存在。这一族的实际事故是
  // `train.cancel`（已随功能废弃删除）
  // 数据层迁移之后每次 500 而零红 —— 新增一处就是重新装上那个消音器，
  // 与本次暂存改动无关也必须响，所以进固定清单。
  "tests/f13-projection-shapes.test.ts",
  // 「判据自己有没有执行者」：`doc:check` 接进 pre-commit D 组之后的在位判据。
  // 它必须进固定清单而不是只跟着改动走 —— 改 `.githooks/**` 会让本脚本**放弃收窄、
  // 只跑固定清单**（实测 `--changed .githooks/pre-commit` 的清单里不含任何按路径
  // 引用的用例），于是「有人把这一步摘回手动档」那次改动恰好不会跑到这条守卫，
  // 表现不是红而是「文档又开始说谎而全绿」。这一族是零执行者判据（规范 §13.5.8）。
  "tests/doc-check-hook-wiring.test.ts",
  // pre-commit 耗时账的接线（规范 §13.5.8.3）：记账**刻意不阻断**，所以「账本少记一条、
  // 记错刻度、或者根本没被钩子调用」三种失效形态都**不会让任何提交红** —— 只有这里的
  // 形态判据看得见。与 `doc-check-hook-wiring` 同因进固定清单：改 `.githooks/**` 会让
  // 增量层放弃收窄（`mode: all` 时固定清单全跑、另加本次变更命中，ISSUE #2792），而「有人把两处 source 摘掉一处 /
  // 把 `run()` 换回不记时的版本 / 抹掉 `export LOGD`」恰好落在 `.githooks/**` 上。
  "tests/precommit-timing.test.ts",
  // AST 判据聚合档的接线（规范 §13.5.8.2「第四笔账」）：6 条判据从 6 个进程收成
  // 1 个进程、一次解析，省 ≈1.9s —— 而**省错了不会有任何判据看见**（少跑一条、
  // 把某条换成永远绿、让 `--staged` 的短路面宽窄失衡，三种形态都只是「快了一点」，
  // 退出码照样 0）。与 `doc-check-hook-wiring` 同因进固定清单：改 `.githooks/**`
  // 会让增量层放弃收窄，而「有人把聚合档那一行摘掉 / 又把某条单条脚本加回去」
  // 恰好落在 `.githooks/**` 上 —— 不登记就会在**该拦的那次改动上**一条都不跑。
  "tests/ast-gates-aggregate.test.ts",
  // 「合并前的固定动作接在 push 上」这条接线本身（规范 §13.6.2.1）：钩子被注掉一行、
  // 或 stdin 那份一次性输入被两处之一吃掉，表现都不是红而是「这一跳回到靠人的记性」。
  "tests/premerge-push-trigger.test.ts",
  // `docs/api/**` 生成物与源同步的判据（ISSUE #1329 收尾）。同上一族：这一步的
  // 触发面与三向比对都是**下一次新增/删模块**时才响的守卫，而它挂的那一步在钩子里
  // 带 `--staged`（改了 src/lib 才跑）—— 只跟着改动走的话，「有人把 --staged 抹掉、
  // 让它对每个提交重生成一整轮（数十秒级，现值取法见规范 §13.5.17）」那次改动恰好落到 `.githooks/**` 上、本脚本放弃收窄，
  // 于是这条守卫不在清单里。表现是所有人被拖慢，然后开始 `--no-verify`。
  "tests/check-docs-api.test.ts",
  // 「页面内广播通道只剩一端」（台账 E9）：`AppEvents` 表里每一条都必须既有派发方
  // 又有订阅方。装机实测到三个死端（两条死监听 + 一条没人听的广播），它们的共同
  // 表现是「界面该刷新的时候没刷新」，而没有任何构建 / 测试会报它 ——
  // 与本次暂存改动无关也必须响，所以进固定清单。
  "tests/app-event-pairing.test.ts",
  // 门槛自己的启动面（C 组的 vitest 怎么被起来的）：清单是位置参数，长度随改动面增长，顶到
  // 平台命令行上限就退化成「组 C 红、但一条用例都没跑、原因读不出」——判据在场却零执行，与本次
  // 暂存改动无关也必须响。这一族已拆成整目录（原单文件撞尺寸闸），vitest 收目录、existsSync 也过。
  "tests/affected-launch/",
  // 「Storybook 基建的配置契约」：stories glob 写错、漏引 globals.css、漏主题装饰器、
  // 启动器漏 SKIP_ENV_VALIDATION —— 这四种错法**构建全都成功**（侧栏空着 / 裸 DOM /
  // 只有 dark 一态 / 崩在 env.js 却看不出是配置问题），没有任何构建期或运行期判据会红。
  // 与本次暂存改动无关也必须响（它是「下一次有人改配置」的守卫），所以进固定清单。
  "tests/storybook-config.test.ts",
  // 「故事文件的枚举来源」：`cva()` 返回的是函数、运行时没有 `.variants`，
  // 写成 `Object.keys(xVariants.variants.轴)` 时 tsc 会红，而 Storybook 的表现是
  // **加载期**抛 `Cannot read properties of undefined` —— 侧栏列着故事、画布一片
  // 空白，与「这个 story 挂了」的直觉对不上。配置契约那条（上面那份）对「故事
  // 文件自己怎么写」无感，这一条补的就是它。与本次暂存改动无关也必须响
  // （它是「下一次有人写故事」的守卫），所以进固定清单。
  "tests/storybook-cva-variant-source.test.ts",
  // 「组件覆盖率」：上面两条守的是**已经写下的 story 怎么写**，对「`ui/` 下大多
  // 数文件根本没有 story」天然无感 —— 于是「只有 3 个示例」这句话写进文档、
  // 过期了也没人知道（F6 的组件覆盖率那一格就是这么挂着的）。这条把事实变成
  // 可枚举的：现算「被 story import 的 `ui/` 组件」与基线比，只许升不许降，
  // 并核理由表（NO_STORY_REASON）与磁盘对得上。与本次暂存改动无关也必须响
  // （它是「下一次有人新增组件 / 删 story」的守卫），所以进固定清单。
  "tests/storybook-component-coverage.test.ts",
  // 「故事面」：title 缺了 Storybook 按路径自动生成条目（落在侧栏哪个分组取决于
  // 推导规则）、真组件没接上（画布上摆的是别的）、必填 props 没给 args（组件在
  // 画布上抛）、同目录两套分组前缀 —— 四种错法**构建全绿、画布也画得出来**，
  // 上面那三条 storybook 判据对它们都无感。与本次暂存改动无关也必须响
  // （它是「下一次有人写故事」的守卫），所以进固定清单。
  "tests/storybook-story-surface.test.ts",
  // 「三层注入层的接线」（store / React Flow / 整屏容器，ISSUE #1381 的第三批）：
  // 前三条 storybook 判据守的是「值源不许是假数据」「故事怎么写」「一个组件被
  // 看过了没有」，对「吃 store / 吃画布上下文 / 整屏容器」这三族天然无感 ——
  // 而它们的失效形态全都是「画布上照样有内容」（手捏条目、假 provider、
  // 占位子件），没有任何构建期或运行期判据会红。与本次暂存改动无关也必须响
  // （它是「下一次有人写这三族 story」的守卫），所以进固定清单。
  "tests/storybook-injection-layers.test.ts",
  // 「画布帧的视口口径」（装不下要显式认账）：框架是**一个常量**（560px），而节点
  // 渲染器的尺寸是消费方的事 —— 渲染器比框高、又没传 `fit` 时，钉住的视口会把内容
  // 切掉一截（实测 `fanOut` 切 151px、`twoNodes` 切 79px、`mixedKinds` 切 51px），
  // 而 tsc / eslint / 构建 / 上面那条注入层判据全绿、只有画布上少一块。它与「三层
  // 注入的接线」是两件事（那条判的是「给的是不是真的那一份」，这条判的是
  // 「装不装得下」），所以单独一份。与本次暂存改动无关也必须响（它是「下一次有人
  // 用自定义渲染器摆画布」的守卫），所以进固定清单。
  "tests/storybook-fit-viewport.test.ts",
  // 「消息中心注入层」（ISSUE #1381 的第四批）：`message-center/` 那两个组件的入参
  // 只有 `children`，数据**不经过 props**（住在 zustand store 里）—— 前几条 storybook
  // 判据对它们天然无感，而它们的失效形态全是「画布上照样有内容」：手捏 `MessageRecord[]`
  // 跳过 `push()` 的 id 生成与条数裁剪（那条 id 生成曾经就是「删一条把另一条一起删了」
  // 的根因）、只推消息不置 `open` 让面板 `return null`（同 §16.2.3.4 那个「侧栏有故事、
  // 画布一片空白」）、`allRead` 逐条写 `read: true` 摆末态而验不到动作本身。
  // 本批实测还抓到一处真缺陷（标记已读那颗按钮缺 `h-auto`，定高 32px 吞掉多段正文、
  // 溢出卡片下沿 39px）—— 那是这一类 story 的**直接产物**。与本次暂存改动无关也必须响
  // （它是「下一次有人写这一族 story」的守卫），所以进固定清单。
  "tests/storybook-message-center-sources.test.ts",
  // 「工作流运行 → story」注入层（`TaskLogTimeline` 那一族）：它读的是两份**文本**
  // （`.storybook/workflow-run-sources.tsx` 与 `preview.tsx`，都不进 import 图）——
  // 只在受影响时跑等于专挑它不在的时机跑。本批它抓到的两处都是「画布上有内容、
  // 而看的不是真形态」：失败行与整条链路差九个多小时、以及日志绕过 store 去重/截尾。
  "tests/storybook-workflow-run-sources.test.ts",
  // 「类型程序里 import 了一份不入库的生成件」（台账 E15 / ISSUE #1409）：注入层要的
  // 应用 origin 按检出路径现算、整目录 gitignore，而 `.storybook` 那两条通配在 tsconfig
  // 的 include 里 —— 两份决定各自都对，叠起来是「没跑过 storybook 的检出 tsc 必红」
  //（而 tsc 正是钩子 A 组，于是一份落库时全绿的提交拦住了从它分出去的每一次提交）；
  // 且 `exclude` 治不了它（拦不住 import 目标）。这条判据钉的是「被引方不许静态 import
  // 生成件」+「缺件时 tsc 真退 0」+「生成件字段与入库缺省值对齐」，它同样挂在
  // `postinstall` 那一步，改 `.githooks/**` 时本层只跑固定清单，所以必须无条件响。
  "tests/storybook-tsc-input.test.ts",
  // 「设计契约与主题取值会不会各自漂移」（docs/DESIGN.md 的执行者）：`doc:check` 的
  // 遍历面是 `SCOPED_DOC_DIRS`，只含 `docs/standards` 与 `docs/guides` —— `docs/` 根级
  // 那份契约**不在任何判据的面上**，于是「改了 token 的名或值、忘了改文档」一条都不会红，
  // 表现是文档开始说谎而全绿（规范 §13.5.8 的零执行者那一族）。它守的是「下一次有人改
  // globals.css 或改这份文档」，与本次暂存改动无关也必须响，所以进固定清单。
  "tests/design-md-contract-sync.test.ts",
  // 「减弱动态效果的三档分治」（规范 06 §6.7 的执行者）：那条条文原先写的是「所有
  // transition/animation 都要降级」，而实测 `prefers-reduced-motion` 命中 0 次 ——
  // 强制条文挂着零执行者，表现是「规范说做了而全绿」。它读的是 `globals.css` 的
  // **文本**，import 图追不到（改 CSS 不会把它拉进受影响清单），所以与上面那条同因、
  // 必须无条件响；第 ④ 档还兼管「组件改了 data-slot 名字而降级块仍指旧名」那一类静默失效。
  // 本轮（ISSUE #1437）它多守两条**没命中也不会报错**的机制（规范 02 §2.7.2 /
  // 10 §10.3.2）：`.value-tick` 定义了没人用只是死 CSS；`[data-exit-reminder]` 的
  // 兄弟组合子若被改成祖先选择器（读起来更合理），提醒就**永远不亮**而样式表里
  // 那条规则照旧「有定义」—— 两处都只在 CSS 与消费点的文本上，import 图同样追不到。
  "tests/reduced-motion-tiers.test.ts",
  // 「内嵌字体这条链有没有静默降级」：LFS 过滤器、`.githooks/pre-push`、postinstall
  // 里那步 `git lfs install --local --manual`、`@font-face` 的 family 与
  // `--font-title` 首选是否同名 —— 四环每一环失效都**不报错**，最坏的一种是
  // 字体按原字节进历史（8.6 MB 摘不干净，只能重写共享远端）。它读的是配置文件
  // 与 index 形状，import 图一概追不到，所以与上面两条同因、必须无条件响。
  "tests/embedded-title-font.test.ts",
  // 「判据有没有执行者」这条纪律自己的执行者（ISSUE #1451 要求 2 / 规范 §13.5.12）。
  // 它必须进固定清单：与 `tests/doc-check-hook-wiring.test.ts` 同因 —— 改 `.githooks/**`
  // 会让本层放弃收窄、只跑固定清单，而「有人把 D 组那两步摘掉」与「有人新增一个
  // 无执行者的判定型脚本」这两次改动恰好都落在那一档上，跟着改动走等于专挑它不在
  // 的时机跑。它读的是 `.githooks/pre-commit` 与 `scripts/` 两份文本，import 图追不到。
  "tests/gate-executors.test.ts",
  // canonical / spacing 两份判据的形状守卫（ISSUE #1451 要求 2 / #1811 翻硬闸）：
  // 它们**不进任何钩子**（起 Tailwind 引擎、单次约 6s），所以「--check 还在判、
  // 放宽通道没被加回来」这件事没有任何钩子步骤会替它验 —— 与本次暂存改动无关
  // 也必须响，所以进固定清单。
  "tests/tw4-canonical-ratchet.test.ts",
  // 同上的**行为**那一半：形状守卫读的是文本（判不出「--check 真的会退 1」——
  // 一个把判定档写成永远 exit(0) 的版本同样满足「有 --check + 有 process.exit(1)
  // 字样」）。这一份把两份工具当黑盒跑在临时工作区上，正面钉住「真候选即阻断」、
  // 「注释里的示例不算候选」、「--update 这个出口已经不存在」。它同样不在任何钩子
  // 步骤的 import 面上，按同一条理由进固定清单。
  "tests/tw4-hardgate-behaviour.test.ts",
  // 「用例的环境档」那两条判据（§11.17）的契约测试。它们守的是**下一次有人写用例**：
  // 「环境早退」是「绿有两种含义」里坏的那一种（用例报绿、一条断言都没跑），
  // 而它与某一次具体改动无关 —— 只在被改到时才跑等于专挑它不在的时机跑。
  // 同因：改 `.githooks/**` 会让本层放弃收窄、只跑固定清单。
  "tests/test-environment-gate.test.ts",
  // 「全量 e2e 也有主」（PR #1545 / PR #1547；#6661 核过这两个号只在 PR 侧取到）：
  // `pnpm test:e2e` 此前是「人记得就跑」——
  // 实测的形态是没人在跑。现在它走 `scripts/e2e/e2e-run.mjs`，跑绿即记一条账；这条判据钉的是
  // 记账语义、几条账不接错、以及钩子那一步真判了它。
  // 它读的是 `scripts/e2e/e2e-run.mjs` / `scripts/freshness/freshness-ledger.mjs` 与两处接线文本，
  // import 图追不到，故进固定清单（与本次暂存改动无关也必须响）。
  "tests/e2e-run.test.ts",
  // 「每天首次自证」从一档扩到三档（ISSUE #1282 的续）：平台流水线删掉（ISSUE #623）之后，
  // **全量单测 + 覆盖率**与**产物级护栏（build + 数产物）**是两条一直没有执行者的判定档
  // （§13.5.3 的欠账表里只写着「按需手动跑」，而那句话没有任何东西在守）。它们被接进同一份
  // 判决里（`FRESHNESS_TRACKS` 的 `daily` / `dirty` 两栏），判据是「**改了就当天跑**」而不是
  // 「每天一次仪式」—— 十分钟量级的两档没必要每天都跑。
  // 这条判据读的是 `scripts/affected-tests/full-suite-run.mjs` / `scripts/build/artifact-run.mjs` /
  // `scripts/affected-tests/daily-run.mjs` 与钩子接线文本，import 图追不到，故进固定清单。
  "tests/daily-tracks.test.ts",
  // 「声明 ⇄ 读者」索引的契约测试（规范 §11.23）：本仓库的声明机制是一个一个事故里
  // 长出来的，每一种自带台账与判据，而没有任何一处说得出「一共有哪些声明、各自的读者
  // 是谁」。这一步把 scripts/gates/.declaration-readers.json 当索引核（读者存在 + 执行者在
  // 门禁链里），它的判定口径（读者丢了 / 钩子步骤被摘掉 / 用例离开固定清单 / 索引静默
  // 降级 / 字段不全 / id 重复）都是「下一次有人加一种新声明机制」时才走得进的路径 ——
  // 只在被改到时才跑，等于专挑它不在的时机跑，故进固定清单。
  "tests/declaration-readers-gate.test.ts",
  // 门禁自测**别再手搓临时仓库样板**（规范 §11.16.1）：60 余份门禁自测判的是同一件事
  // （把 scripts/ 下的判据脚本当黑盒，在只放被测文件的临时仓库里跑一次），此前每份都
  // 手抄一遍 mkdtemp + workdir + 自己写的 run(args) + afterEach rmSync。这套四件套已收进
  // `tests/helpers/gate-repo.ts`，但**收口本身没有判据** —— 下一个人再写一份时，模板就在
  // 隔壁文件里、抄一遍照样全绿，而抄错的形态是静默的（少写 cwd / status 当 1 兜底 /
  // 忘了 stdio: pipe）。
  // 它同时是判据自己的门禁自测 —— 该拦的（手搓样板 / 棘轮上涨 / --update 放水）与该放的
  // （用了共享夹具 / 只造临时目录 / 拉别的可执行文件 / 夹具文件）每一条都得有人钉住，
  // 而它们是「下一次有人写门禁自测」时才走得进的路径，所以必须进固定清单。
  "tests/gate-repo-boilerplate-gate.test.ts",
  // 探针还原的**口径**（ISSUE #2593 / 规范 §11.16.1）：用例改真实入库文件之后，还原的凭据
  // 只许是「进用例那一刻的字节」，不许是 git 索引 —— `git checkout -- <文件>` 分不出
  // 「探针留的脏」与「这条分支上正在做的未提交工作」，而处置逐字相同，实测吃掉过两次
  // 同分支上的文档改动（92 行，第二次靠 `docs/generated/` 的镜像才恢复回来）。
  // 它同时是回潮判据（全仓扫 `tests/**` 的**文本**，命中那两种形态即红），而回潮的形态
  // 正是「下一次有人写收尾网时顺手敲 `git checkout`」—— 那种改动不会把这条带进受影响集
  // （它读的是别的文件的文本，import 图追不到），所以必须进固定清单。
  "tests/probe-restore.test.ts",
  // 探针**隔离**那一半的口径（ISSUE #2665 / `tests/helpers/probe-worktree.ts`）：
  // #2593 修的是「还原别拿 git 索引当凭据」，本件修的是「别写真实树」—— 写探针与
  // 并发读者（`comment-language` 直读 `docs/reference-facts.md`）之间那段窗口是另一半。
  // 三条各钉一格静默失效：脏的四种形状有没有都进克隆（少一种就是「克隆里没有这份」的
  // 假结论）、`worktree add` 之后中途抛错有没有注销登记（第一版就把登记留在了仓库上）、
  // 建不出来时有没有**退回真实树**（退回=隔离被静默关掉而账面全绿）。
  // 为什么要进固定清单（与上面那条不同，别说错）：helper 被谁 import，改它就选得到；
  // 但这三格防的是**运行期环境**的形状（CI 上 `worktree remove` 失败、临时目录被别的
  // 进程占着），那种漂移不来自任何一次文件改动 ⇒ 只有每次都跑才看得见。
  "tests/probe-worktree.test.ts",
  // 「worktree 落点」的契约（ISSUE #2935 / #6261 / AGENTS 硬规则 30 / 规范 §13.6.2）：
  // 功能 worktree 一律落仓内 `.worktrees/`（已入 `.gitignore`）；系统临时目录只留给
  // `base-check.mjs` / `probe-worktree.ts` 这类自动化探针，**两类都不许 `.git/` 下** ——
  // Vite/vitest 的 `server.fs.deny` 默认含 `**/.git/**`，落进去的检出里 DOM 档用例在模块
  // 加载期就被 deny。它扫的是别的文件的**文本**（import 图追不到），而「有人把 worktree
  // 建进 `.git/`」恰好是「下一次新增一个调用点」时才走得进的形态，故进固定清单。
  "tests/worktree-location.test.ts",
  // 「`@theme` 声明的 token 清单」那份**文件快照**（规范 §11.9.1 / #1490 落地）：
  // `toMatchFileSnapshot` 把清单写成一份能独立打开、能单独 diff 的真文件，
  // 而它与源码之间的同步**没有任何机器判据** —— 它自己那条用例读的是
  // `src/app/globals.css` 的**文本**（正则扫 `@theme` 块），CSS 不在 import 图上，
  // 所以「改了 globals.css 而不带它」正好是它不在的时机。
  // 实测（本轮）：#1558 往 `@theme` 加了一颗 `--gradient-brand`（品牌渐变收成 token），
  // 基线没同批更新，这条红**直接落进 master 并留了一周**，期间从它分出去的每一次提交
  // 都带着它 —— 表现不是「某处坏了」，而是「一份人工 review 的产物与源码已经不一致，
  // 没有任何人被告知」。同因（读文本、import 图追不到、与本次改动无关也必须响），
  // 故进固定清单。
  "tests/theme-tokens-compile-source.test.ts",
  // 「jsx-a11y 的规则开关 ⇄ 判据」（规范 06 §6.12）：这个插件装着 39 条规则、
  // 而历史配置只启用 6 条 —— 「半开」这件事此前没有任何东西在数。本判据四向核：
  // 官方 recommended 集合全开、本仓与官方默认的每一处不同都在台账里登记、
  // 官方两份配置谁都没提到又未废弃的规则必须有一笔裁决、台账双向拦。
  // 它同时是判据自己的门禁自测 —— 该拦的（悄悄关掉一条、登记了却没关、
  // 登记不存在的规则、缺理由 / 缺 keeper、豁免指向不存在的文件、没人决定过的
  // 规则）与该放的（`--report` 恒 0）每一条都得有人钉住。改 `.githooks/**` 会让本层放弃收窄、
  // 只跑固定清单，而「有人偷偷关掉一条 a11y 规则」正是这类动作，故进固定清单。
  "tests/a11y-rules-gate.test.ts",
  // 同一判据的**加载与入口**那一半（#1623）：`a11y-rules-gate` 现在共进程判十来份
  // 台账（配置只求值一次），于是「判据怎么被加载起来」这件事必须有另一份判据守着 ——
  // 真加载只求值一次、每个导出都可调用、失败路径不吞、bin 形态的 `--report` 仍退 0。
  // 它同时是 `tests/helpers/a11y-effective-config.coverage.test.ts` 那份
  // 覆盖度账本的执行者（零消费导出 / 两个清单逐字同源）。
  "tests/check-a11y-rules.test.ts",
  "tests/helpers/a11y-effective-config.coverage.test.ts",
  // 「lint 文件级豁免台账 ⇄ 真违例」的执行者（规范 §13.5.31 / ISSUE #2607 第 3 条）：
  // 那份台账自己的注释写着「何时可移除」，而这句话此前没有任何东西在读 ——
  // 文件改干净了，豁免那一行照样躺在配置上。本层要钉的不是「差集会不会算」，
  // 而是**取数没跑成时不许冒充结论**：`Linter#verify` 的内联配置写成 eslintrc 形时
  // 对每一份文件都抛错，而朴素实现照样打「命中 0 处」——那正好等于「台账全部陈旧」
  // 这个最刺眼的假结论。bin 那一条同时是「平台侧也真跑过一次这份判据」的站点
  // （本仓的 D 档不进默认提交，平台靠固定清单这一格收住它），故进固定清单。
  "tests/eslint-exemption-staleness.test.ts",
  // 「被门禁拦下先复算 master 基线」的执行者（规范 §13.6.2 第 1 步）：那段
  // `git worktree add ../.wt-base-check … && node scripts/check-*.cjs … && git worktree
  // remove` 此前只写在文档与注释里，于是「这一条本身还没有机器判据」是 §13.6.2 自己的
  // 原话。现在它是 `scripts/gates/base-check.mjs` 的一条命令，判的是**可归因的事实**
  // （别线的红 / 你的红 / 无从复算 / 没跑起来 / 负载假红），而每一态的下一动作
  // 完全不同 —— 所以每一条都得有人钉住。其中「没跑起来」本身有**两条入口**
  // （退出码 127，与「一条用例都没收集到」—— 后者的退出码是 1，与「跑了且红」同形，
  // 只有输出里的指纹分得开，ISSUE #1652），两向都得钉：真红不许被吞成 inconclusive。
  // 它守的是「下一次有人被拦下时，那条纪律还在不在」，
  // 与本次暂存改动无关，进固定清单。
  "tests/base-check.test.ts",
  // 「不进钩子」的按需档 ⇄ 执行者的双向判据（规范 §13.5.4）：判据「不进钩子」是代价
  // 判据，它不回答「那谁在什么时候跑它」—— 上一轮把五条都补上了执行者，但补的是**散文**
  // （写进文档的表格不会自己响）。这条把那张表机器化：新增一个新鲜度档却忘了登记
  // ⇒ 那一档**谁都不判**（§13.5.12 的立案现场）。它同时是判据自己的门禁自测 ——
  // 双向（过期承诺 / 未登记）+ 判据自己不许静默降级（索引不存在 / 非法 JSON / 空 /
  // 低于地板 / 缺字段）每一档都得有人钉住，都是「下一次新增一条按需档」时才走得进的
  // 路径，所以必须进固定清单（与本次改动无关也照跑）。
  "tests/on-demand-duties-gate.test.ts",
  // 「前端响应镜像 ↔ 线上真实列」的契约（台账 E4 第一格）：镜像声明的每一列线上必须
  // 真的在发。交叉类型 `RouterOutputs[...] & { images?: … }` 补出来的字段，tsc 只查它
  // 存在、永远查不出服务端没发它 —— 于是那句读取恒为 `undefined`，而类型上是 optional
  // 连可选链都不会红，表现是界面上那一格永远空着而全绿（视频队列的封面与下载入口就是这么挂的）。
  // 它守的是「下一次任一侧改动」，而改 `task.list` 的 mapper 只会被 router 自己的用例拉进
  // C 组 —— 契约这一侧必须无条件响，所以进固定清单。
  "tests/task-list-wire-contract.test.ts",
  // 「全局 setup 里的 RTL 逐用例卸载真的注册上了吗」（ISSUE #1282 本轮 / §12.18）：
  // 这行注册在本仓库**长期是死的** —— `@testing-library/react` 只在
  // `typeof afterEach === "function"` 时注册自动清理，而本仓库 `globals: false`
  // ⇒ 那行 `if` 从不成立。后果是被打的不是任何一条断言，而是全量跑的
  // **unhandled error**（React scheduler 的活在 jsdom 环境拆掉后落地 ⇒
  // `window is not defined`）把退出码打非零 —— 现场读起来像「某份用例红了」，
  // 其实用例全绿，正是「红指向的东西不是判据」那一族。
  // 它同时是判据自己的门禁自测：本判据**真起一份探针用例**去跑（「setup 文件里
  // 出现过 cleanup」与「清理真的注册上了」是两件事，前者在把注册挪进永远不执行的
  // 分支里时照样为真），而它的输入是 `tests/setup.ts` / `vitest.config.ts` 两份
  // 文本 + 一次子进程，import 图一概追不到 —— 与本次暂存改动无关也必须响，
  // 故进固定清单。
  "tests/global-setup-cleanup.test.ts",
  // 「合并提交必须双亲」这条门槛的在位判据（ISSUE #1594 / 规范 §13.6.1）。
  // 它同时是判据自己的门禁自测（真仓库跑拓扑：普通提交放行 / 真合并放行 /
  // 声明是合并但单亲阻断 / `--amend` 一个合并提交放行 / 正文提到 Merge 不算声明 /
  // 非 git 目录放行）。必须进固定清单，理由与上面两条同：**改 `.githooks/**` 会让
  // 本层放弃收窄、只跑固定清单**，而「有人把 `.githooks/prepare-commit-msg` 摘掉 /
  // 少传 `$1` `$2`」那次改动恰好落在那一档上 —— 跟着改动走等于专挑它不在的时机跑，
  // 表现不是红而是「那条纪律又回到只写在文档里」。它读的是钩子文本 + git 拓扑，
  // import 图一概追不到。
  "tests/check-merge-parents.test.ts",
  // 「类型层声明 ⇄ 执行者」（ISSUE #1591 / 规范 §13.5.14）：19 条 tsc 错落进 `master`
  // 的共同根因是「声明（JSDoc / 类型注解）落后于实现」，而 `tsc` 那条判据缺的是
  // 「什么时候被敲」。这条把 `scripts/gates/.tsc-diagnostic-executors.json` 当台账核：
  // 执行者在场 + 与姊妹索引逐行同源 + **声明行计数零增量**。
  // 它同时是判据自己的门禁自测（该拦的「涨了 / 落点没了 / 两处 reader 不一致 /
  // 空表 / 对侧读不到」与该放的「降了只提示 / --update 只许降」每一条都得有人钉住），
  // 而这些都是「下一次有人写一处新声明」时才走得进的路径 —— 跟着改动走等于专挑它
  // 不在的时机跑。它读的是两份台账 + 目录扫描，import 图一概追不到，故进固定清单。
  "tests/tsc-diagnostic-executors.test.ts",
  // 「提交信息里的声明 ⇄ 事实」（ISSUE #1605 / 规范 §11.23）：`ad81a912` 那次 squash
  // 的提交信息自称「§13.5.13 / §13.6.3 两节照旧保留」，而两节一次都不出现 —— 62 份
  // 文件被退回。这一族的执行者是 `--base` 那条链（`pnpm check:base:batch`，本地钩子
  // **天然看不到**：丢失发生在平台侧 squash 那一刻），而这条用例守的是**口径**：
  // 三种句式各拦什么 / 窗口只许连接物（第一版自由窗口在真历史上 8 处误报）/
  // 「只扫改动文件」与 `ls-tree` 的路径转义各是一处**静默少查**（实测各贡献 2 处假红）。
  // 这些都是「下一次有人想加一种句式」时才走得进的路径，跟着改动走等于专挑它不在的
  // 时机跑；它读的是真 git 历史，import 图追不到，故进固定清单。
  "tests/check-commit-claims.test.ts",
  // 引用单号类型核对（ISSUE #6661）：本仓 27 处把「`repo-cnb-history:r` 在 PR 事件上没有开关可改」
  // 的出处挂成了同号 PR —— 那个号存在，所以「号在不在」抓不到，判的是**语境 ⇄ 类型**。
  // 它的执行者是 GA 每日档那一格（要上网问平台，不进 pre-commit 的零网络层），
  // 而这条用例守的是判据本体：站点识别（`PR #N` 不被裸规则二次收走 / shebang / URL 锚点 /
  // 小号码都不算站点）、「答了没有」与「问到了没有」分开（ENOENT ⇒ unknown 而不是 missing）、
  // 以及**取不到时不冒充核过**与**改动面读不到退 2** 那两条 fail-closed 口径。
  // 全程注假执行者、零网络，故它不依赖每日档那条真取数 —— 跟着改动走才守得住这些写法。
  "tests/check-issue-refs.test.ts",
  // 棘轮的 `--update` 拒涨（规范 §11.25 / 台账 E5）：24 个「带 --update 且把基线写回去」
  // 的判据脚本里，实测有**七家的拒涨那一支从来没生效**，且失效写法有三种 ——
  // UPDATE 分支无条件写基线（dead-exports / circular-deps / comment-language /
  // 以及 tw4-canonical / tw4-spacing 两家 —— 这两家在 ISSUE #1811 的 tw4 项里已
  // **整条翻硬闸**：基线删掉、`--update` 删掉、`--check` 命中即退 1，于是本表与
  // 本文件的判决面里都不再有它们的行）、
  // 判断用的 `prev` 在 `--update` 之路上恒为 null（theme-colors，那一支是死代码）、
  // `if (before && …)` 在**已经清到 0 的基线**上整个短路（theme-colors / overlay-z，
  // 而今天四家的基线正是 0 处）—— 它们的 `note` 里都逐字写着「只许降不许升」。
  // 这条必须在**每一次**提交里跑，两个理由都不容让步：① 它读的是 `scripts/` 下脚本的
  // **行为**，import 图一概追不到（改判据脚本不会把它带进受影响集）；② 它同时是
  // 判据自己的门禁自测 —— 「新增一个带 --update 的判据却没有归类」「某一家的拒涨被摘掉」
  // 都只在新增那一次才拦得住，而新增脚本的人不会想到去跑一个名字不相干的测试文件。
  // 实测成本：13 家 × 两格 + 6 格完整性 = 32 格约 60s（每格建沙箱、跑两到三次判据、
  // 比对基线字节；其中 tw4-canonical 每次要起 Tailwind 引擎，单家就占 35s，
  // 所以那一行按实测登记了 120s 预算）。
  "tests/ratchet-update-guards.test.ts",
  // 「翻闸删掉的旗标不许还在被人教着跑」（规范 §13.5.16）：它读的是 `scripts/` 下
  // **每份脚本的头部注释** + 棘轮归类表 + 两张命令清单，import 图一概追不到 ——
  // 改一份判据脚本的用法块不会把它带进受影响集，而**那正是它要抓的那种改动**。
  // 同族理由与上一条逐字相同（读行为 / 读别的文件的文本，都不在 import 图里）；
  // 而「新增一个带 `--update` 的判据却没有归类」也只有新增那一次才拦得住。
  "tests/gate-flag-claims.test.ts",
  // 「一屏一个名字」（ISSUE #1423 / 规范 16 §16.2.4.73）：页头标题、侧栏项、页签
  // 三处说的必须是同一个名字 —— 而它在代码里的失效形态**没有任何构建期或运行期
  // 判据会红**：屏名被抄成视图里的裸字面量时，tsc / eslint / 渲染用例 / P83
  // （只管字阶档）全绿，屏上只是多出第二个名字、标题区再吃掉一行。同一条账的
  // 另一半（文案是否同义反复）只能靠 review，机器守住的是**形态**：页头走同一个
  // 基元、`viewLabel` 不许只是 `label` 的同义扩写、标题里不许连写两个屏名。
  // 它读的是源码 + 注册表，import 图追不到（改一个视图的标题不会把这条带进
  // 受影响集）—— 跟改动走等于专挑它不在的时机跑，故进固定清单。
  "tests/page-name-single-source.test.ts",
  // 待发段落的**来源锚**（规范 §13.10.6）：这一段从哪个提交起算，
  // 以及「同一个 ISSUE 号有没有跨锚分裂」。它守的是**下一次写入**（新增一条条目就
  // 可能把一个号的归属切成两半），而那种改动只会碰 `CHANGELOG.md` / `changelog.d/` ——
  // import 图一概追不到（这两个路径都不在任何测试的引用链上），跟改动走等于
  // 专挑它不在的时机跑。它同时是**这条判据自己的门禁自测**：形状判据的三条口径
  // （歪锚 / 解析不出 / 跨锚分裂）与「带日期的版本段落不算待发段落」这一格
  // 都只在「下一次有人改这几行」时才走得进，故进固定清单。
  "tests/changelog-versions-gate.test.ts",
  // 并入的**落点**（同上一条的另一半）：`merge-changelog-fragments.mjs` 挑哪个待发
  // 段落、锚刷成什么、锚解析不出时拦不拦 —— 它的执行时机是「人敲那条命令」（并入 /
  // 发版），而它读的是 `CHANGELOG.md` + `git`，import 图追不到。同族先例：判据与
  // 它的写入侧必须一起被钉住，否则「判据要求锚、脚本写的却是别的形状」这种分叉
  // 只有在下一次真并的时候才暴露（那时已经落盘了）。
  "tests/merge-changelog-anchor.test.ts",
  // 「client chunk 体积预算」这条棘轮（ISSUE #1781 / 规范 §13.5.4）：它的判据住在
  // `scripts/gates/check-bundle-budget.cjs`、对象是 `pnpm build` 的产物，而**回潮的形态**
  // 正是「往入口加一个大依赖」—— 那种改动住在各处的组件 / 布局文件里，判据自己住在
  // `scripts/`，不会被改动的 import 图带进受影响集。同时它是自己的门禁自测 ——
  // 该拦的（产物缺失跳过 / 测量面退化 / 基线缺失 / 掏空基线 / 文件数上升 / --update 拒涨）
  // 与该放的（--report 恒 0）每一条都得有人钉住，而它们是「下一次有人想加依赖」时才走
  // 得进的路径，所以必须进固定清单（与本次暂存改动无关也照跑）。
  "tests/check-bundle-budget.test.ts",
  // 「页面级运行时读数」的取数口径 ⇄ 判据（ISSUE #1781 的右半边 / 规范 §11.8）。
  // 它的对象是 `e2e/support/runtime-budget.ts` 的两个纯函数，而**回潮形态**正是
  // 「下一次有人动这个口径」—— 那种改动住在 e2e/ 下，判据自己住在 tests/，
  // 不会被改动的 import 图带进来；且口径的两个失效形态（忘了弃前 N 轮 / 跳过缺失项
  // 取 min）**都是绿**（实测：不弃会给出比稳态还小的读数 ⇒ 判据永远绿）。
  // 同时它是自己的门禁自测 —— 该拦的（不弃斜坡 / 跳过 null / 取平均 / 样本不足 /
  // NaN）与该放的（斜坡段里的 null / 形状常量）每一条都得有人钉住，
  // 而它们是「下一次有人调这个口径」时才走得进的路径，所以必须进固定清单。
  "tests/e2e-runtime-budget.test.ts",
  // 「台账这类**过程文档**的引用还指得着东西」（ISSUE #1811 收尾的最后一条遗留项）。
  // `docs/audits/**` 不在 `doc:check` 的遍历面上（`doc-facts.cjs` 的 `SCOPED_DOC_DIRS`
  // 只含 `docs/standards` 与 `docs/guides`），于是台账点名一份已删的棘轮基线**不会让
  // 任何东西变红** —— 这正是那份台账自己写下、却没能变成红的那句话。它读的是
  // `docs/audits/*.md` 的文本 + 仓内台账 `scripts/affected-tests/retired-baselines.json`（ISSUE #3245
  // 起不再从 git 全历史现算：判据与检出深度解耦，全历史扫描在浅克隆里会退化成空集），
  // 两者都不在 import 图上（改台账不会把它拉进受影响清单），跟改动走等于专挑它不在的
  // 时机跑，所以与本次暂存改动无关也照跑。
  "tests/audits-doc-references.test.ts",
  // 「跨宿主 import 的扩展名形态」（PR #1961；#6661 核过该号只在 PR 侧取到）。它判的是「`.mjs` 静态 import 一份
  // `.ts` 时说明符必须是带 `.ts` 的形态」，而**回潮形态**是「有人给那条链上的模块
  // 加一个新依赖」—— 那种改动住在 `src/lib/process/` 下、判据自己住在 `tests/`，
  // 改动的 import 图追不到它；而且它红的那一格本地**跑不出来**（`tsc` 与 Vite 都会
  // 替调用方补扩展名，只有平台侧「生产构建 + 真跑 e2e」那条路上 Node 的 ESM 解析器
  // 会把这条链加载一遍 —— 实测 30 个 stage 全绿、唯独 `E2E 关键流程` 1 秒退）。
  // 判据本身也带门禁自测（清单里的模块真在盘上、真被某个 `.mjs` 引用、`.mjs` 宿主
  // 真加载得起来），所以它与本次暂存改动无关也照跑。
  "tests/esm-cross-host-imports.test.ts",
  // 上一条的互补件：它按**源码形状**判（叶子性 + 说明符形态）并在 vitest 里
  // `import()` 一次；这一条只判「跨宿主地基层模块**自己**在真 Node 进程里加载得起来」。
  // 分工是实测定下来的，不是分工的美学：给 `python-candidates.ts` 加一行
  // `import "server-only"`（§18.4 第二类，入口就是一句 throw）时，真 Node 抛
  // `This module cannot be imported from a Client Component module`，而
  // `esm-cross-host-imports` 与 `lib-node-only-declarations` **双双照绿** ——
  // 本仓好几位作者在头注释里专门解释过「这里加 server-only 会让启动编排直接崩」，
  // 一句靠人记得的注释正是要变成机器判据的那类东西。它走 `spawnSync(process.execPath…)`
  // 起真 Node，因为本判据的立案前提就是「vitest 内的 `import()` 与真 Node 不是同一条路」。
  // 回潮形态住在 `src/lib/process/**` 与宿主文件上，改动的 import 图追不到，故进固定清单。
  "tests/host-ts-loads-in-node.test.ts",
  // 「是不是被直接执行」的守卫形态（PR #1961 的最后一格：CI 红在 E2E，真因在第一步）。
  // `scripts/ci/ci-toolchain-selfcheck.mjs` 与 `scripts/lib/python-probe.mjs` 曾用
  // `import.meta.url === \`file://${path.resolve(process.argv[1])}\`` 判「自己有没有被
  // 直接执行」—— 拼出来的是 `file://F:\…\x.mjs`（两斜杠 + 反斜杠），而 `import.meta.url`
  // 是 `file:///F:/…/x.mjs`（三斜杠 + 正斜杠），**在 Windows 上恒不相等**：`main()`
  // 一次都不跑、进程**正常退 0 且零输出**。
  //
  // 实测代价（自托管节点 `cnb-g36-1k50hvu52`）：`工具链自证` / `Python 可用性` 两步
  // 双双空转（`exit code: 0, duration: 544ms` / `597ms`，各自的第一行 `== OS ==` /
  // `== python ==` 一个字都没打），于是「缺 Python 在**最便宜的位置**报出来」这条设计
  // 静默失效，缺件一路滑到 18 分钟后的 `E2E 关键流程` 才以「执行器收口失败」暴露 ——
  // **是「这一步没跑」被读成了「这一步过了」**。
  //
  // 本仓另三处（`check-merge-parents.mjs` / `check-merged-side-loss.mjs` /
  // `check-pending-merge-loss.mjs`）早为这同一形态写过注释，但**注释传的约定下一次
  // 新增脚本时必然再犯一次**（这一次就是）。进固定清单而不只挂在受影响面：新脚本是
  // 「新增文件」，静态 import 图追不到它，而那正是这条判据要守的场景。
  "tests/script-main-guard.test.ts",
  // 平台侧「哪些 stage 被允许跳过」这件事本身（ISSUE #1981）。一次误收窄不会让任何
  // 别的判据变红 —— 它只会让下一次真回归**静默漏过**，而触发面恰好是 `.cnb.yml`
  // （只改配置在静态 import 图里追不到任何用例，「只在受影响时才跑」等于让它随下一次
  // 配置改动过去）。判的是「登记表 ⇄ 配置」双向同源，不是「哪几条该收窄」。
  "tests/ci-incremental-gates.test.ts",
  // 平台侧「哪几档红了会**自己改工作区**」（ISSUE #1981，规范 §13.5.19）。它与上面那条
  // 是同一类失效：一次误登记（或绕过登记表直接给某一档挂上 `--autofix`）不会让任何别的
  // 判据变红 —— 只会让下一次构建在没人审过的情况下改写工作区。触发面同样是 `.cnb.yml`，
  // 改配置在静态 import 图里追不到任何用例，故进固定清单。
  "tests/ci-autofix-duties.test.ts",
  // 平台侧「装依赖那一跳什么时候可以跳过」（ISSUE #1981 收尾，规范 §13.5.20）。
  // 这一步的逻辑住在 `.cnb.yml` 之外的 `scripts/ci/ci-install-deps.mjs` 里，可它的
  // **判定输入**（本次变更清单、`node_modules` 在不在）只有平台上才真实 —— 判反一边
  // 的代价都不对等：判宽了少省几秒，判窄了是拿一个陈旧的 `node_modules` 去跑后面
  // 三十步门禁（红法全在别处）。触发面是那个脚本与 `.cnb.yml`，静态 import 图里
  // 只有它自己 —— 故进固定清单。
  "tests/ci-install-deps.test.ts",
  // 「检出目录在哪」只许 scripts/lib/git-dir.mjs 一处知道（ISSUE #2072）：四处硬拼那一族
  // 回归时没有任何 import 图能替它兜底（改那些脚本不会把这条带进受影响集），必须固定跑。
  // 「用例存量」—— 磁盘上的 *.test.ts(x) 与 `vitest.config.ts` 给出的收集面对账
  // （§11.25，2026-10-21 立档）。它的输入面是那份配置本身：改 `DOM_TEST_GLOBS` /
  // `projects` 在静态 import 图里追不到任何用例（没有任何测试 import 它），而漏收那一档
  // 的失效方向是静默的 —— 那份文件从此一个 project 都不接，却没有任何东西会红。
  // 所以它必须与本次暂存无关也照跑。它同时是判据自己的门禁自测：该拦的（漏收 / 重叠 /
  // 配置解析不到 / 空扫描面）与该放的（两边一致 / `--report` 只压退出码）各自有探针。
  "tests/check-test-inventory.test.ts",
  // 「检出目录在哪」只许 scripts/lib/git-dir.mjs 一处知道（ISSUE #2072）：四处硬拼那一族
  // 回归时没有任何 import 图能替它兜底（改那些脚本不会把这条带进受影响集），必须固定跑。
  "tests/git-dir-literal-scan.test.ts",
  // 「起子进程不许开 shell」（ISSUE #2453，与 #2445 同族）：`shell: true` 那一族是
  // Node 26 的 DEP0190，且开了 shell 参数要自己括引号 —— 两件事都只在换机器 / 换 Node
  // 大版本时才响。改某个 `scripts/*.mjs` 加一句 `shell:` **不会**把这条带进受影响集
  // （它不在本文件的 import 图里），所以必须固定跑：#2445 修完 typedoc，第二处
  //（storybook）是靠 grep 肉眼找到的，那一族正是「发现第三处靠运气」。
  "tests/spawn-shell-scan.test.ts",
  // 「`docs/api/**` 的产物到底由哪些文件决定」（ISSUE #2223）：收窄面原先只有三根
  // （`src/lib` / `src/server` / `src/trpc`），而 typedoc 沿 import 走 —— 三根之外的
  // 文件也会进产物（`BackupResult` 定义在 `scripts/db/db-backup-core.mjs`，它出现在
  // `docs/api/**` 里）⇒ 改那份文件**不会被判到**，而漏判是静默的（`ifModify` 跳过的
  // 形态与「判过且通过」在读数上无差别）。这条守的是「**面 ⇄ 事实**」：闭包由
  // `scripts/docs/docs-api-input-closure.mjs` 从 `typedoc.json` 算出，收窄面罩不住它就红。
  // 触发面是「某个 `src/lib` 下的模块新 import 了一个根外的文件」—— 那条改动**不在**
  // 本用例的静态 import 图里（它改的是别的模块），只在受影响时才跑等于让它随下一次
  // 新增 import 过去，故进固定清单。
  "tests/docs-api-input-closure.test.ts",
  // 「钩子注册表总数」判据（ISSUE #2135 的冻结源）：它读的是 `.githooks/pre-commit`
  // 的 run 行文本（`readHookSteps()` 解析 `run "<label>" <cmd>`），import 图一概追不到
  // —— 改 `scripts/` 下的判据脚本或 `.githooks/**` 都不会把它带进增量面。后果正是 #2135
  // 那一族「判据在场却零执行」：往钩子加一步，条数从 50 漂到 51，红落在之后每一条 PR 上、
  // 而不是落在改钩子那一条，于是主干冻结。进固定清单后，倚靠 `affected-tests.mjs` 已有的
  // `.githooks/**` wide 兜底（改钩子 → `withFixed("all")` 跑全固定清单），加一步的那条 PR
  // 自己就会跑这份测试、当场抓到条数不符 —— 红在正确的地方，不再全员冻结。
  "tests/commit-gate-tier.test.ts",
  // lint 档位的**阳性对照**（ISSUE #2541 收尾）：三批之后全仓又回到 0 警，而
  // 「0 警」是**状态**不是**能力** —— #2541 的本质正是「空集意义上的 0 警」
  //（core 面规则一条都没跑过，却报了 0 条）。这条造已知违例真跑一次 oxlint，
  // 断言守着的那几条会拦；再靠 `--sabotage` 钉住「它会红」（恒绿的对照不是对照）。
  // 触发面是「有人动 `oxlint.parity.config.mjs`」，而配置住在仓库根、本判据住在 tests/，
  // import 图追不到；更关键的是那种改动**往往正是为了关掉某条规则**（加白名单 /
  // 收 `files` 面），此时「只在受影响时才跑」恰好把自己排除在外 —— 与
  // `tests/spawn-shell-scan.test.ts`（改完静态闸要补阳性对照，ISSUE #2562 缺口 1）
  // 同因，必须固定跑。
  "tests/eslint-gate-canary.test.ts",
  // 「`src/**` 那一侧的 `import.meta` 只有 `url` 是活的」（ISSUE #2599）：这条读的是
  // **磁盘文本**（`readdirSync` + 正则扫 `src/**`），不在任何 import 图里 —— 把
  // `import.meta.dirname` 带进 `src/env.js` 的那笔改动，增量面一条都不会把它带上去。
  // 而它的表现是「`pnpm build` 整档红在 collect page data」，本地默认档不跑构建
  // （§13.5.25），于是唯一执行者只剩**每日那一跑**：从落地到被看见隔了一次派发。
  // 进固定清单 = 这笔改动**当场**红，不再等每日（#2114 那一族的处置方向）。
  "tests/env-import-meta-shape.test.ts",
  // 「`build-desktop` 念得出每一步多久」这件事的执行者（ISSUE #2574）。它读的是
  // **磁盘文本**（`readFileSync` + 按 `console.log` 调用站点取），而 `build-desktop.mjs`
  // 不被任何测试 import —— 改它不会把这条带进增量面；反过来，「有人把读数删掉」或
  // 「把时长塞进 `fail()` 的话术里（读数升级成判定）」也都不在任何改动面上。
  // 不登记的话它的表现不是红，是**下次再撞「CI 上看起来像卡死」时，屏幕里仍然只有体积、
  // 没有时刻** —— 与 `tests/env-import-meta-shape.test.ts`（同因，#2599）一条方向。
  "tests/build-desktop-step-readings.test.ts",
  // 「`.qoderignore` 是工具写的那一份」这件事的执行者（ISSUE #2712）。它读的是**两份文本**
  // （入库那份 ⇄ `scripts/docs/qoder-ignore.mjs` 渲染那份）+ `package.json` 里那条出口，而
  // `.qoderignore` 不被任何代码 import、出口住在仓库根 —— 静态 import 图两条都追不到：
  // 改那份表**不会**把这条带进增量面。不登记的表现不是红，是「装了等于没装」：别人
  // 跑一次 `pnpm qoder:ignore` 拿到一份比仓里那份更窄的表，而他没有任何理由怀疑它。
  // 同因（读磁盘文本、与本次改动无关也必须响）与上面两条一条方向。
  "tests/qoder-ignore.test.ts",
  // `--json` 入口的 stdout 纯度（ISSUE #6277）：工具输出被脚本 / CI / 编辑器消费时，
  // 一次 `JSON.parse(stdout)` 失败会让自动化整段停摆。它的回潮形态（新增一个 `--json`
  // 入口顺手把命令回显写进 stdout）**不在任何 import 图上** —— 入口是一份独立脚本，
  // 用例只 spawn 它。doctor / license / inspect:runtime 已各踩过一次，必须每次提交都跑。
  "tests/tool-json-contract.test.ts",
];
