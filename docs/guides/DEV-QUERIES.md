# 开发诊断命令速查(DEV QUERIES)

> 环境注意:以下命令全部从仓库根的 `pnpm` 脚本或 `pnpm dev:query`（Node 实现）出发,
> Windows PowerShell / cmd 与 macOS / Linux 通用;需要设置环境变量时同时给出 PowerShell 与 sh 两栏。
> 配套规范:[提交与 Code Review](../standards/13-提交与-code-review.md)、[样式与 Tailwind](../standards/03-样式与-tailwind.md)。
> 本文不写「最后实测」日期 —— 会过期的读数一律现读(命令本身就给出读数)。

## 1. TypeScript 检查

```bash
# 全量类型检查(tsconfig 已开 noUnusedLocals,未使用的 import 会报 TS6133/TS6196 error)
pnpm typecheck

# 全量输出里只看某个文件的报错(把 AgentPanel 换成任意文件名片段)
pnpm dev:query type-errors AgentPanel

# 报错是 .next/dev/types/validator.ts 的 TS2307(Cannot find module .../route.js)、
# 且指向的路由文件其实已删:那是 Next 的生成类型清单比源码旧(ISSUE #5025)。
# pnpm typecheck 的前置步会自动清掉;手动出口:
pnpm dev:query clean-next-types
```

## 2. Lint(oxlint 唯一判决)

lint 的唯一执行器是 **oxlint**(`pnpm lint` = `oxlint --type-aware --deny-warnings --config oxlint.parity.config.mjs`),
判决配置 `oxlint.parity.config.mjs`(IDE 面 `oxlint.config.ts` 与它同源);eslint 已不是 lint 执行器,
包保留只作 jsPlugin 的运行时宿主。平台格名 `ESLint 零警告` 是稳定标识,不改名。

```bash
# 全量 lint(唯一判决口,零警告语义由 --deny-warnings 承担)
pnpm lint

# 单文件 lint(与全量同一份配置,只把目标换成那一个文件)
pnpm exec oxlint --type-aware --deny-warnings --config oxlint.parity.config.mjs src/components/studio/AgentPanel.tsx

# 自动修复
pnpm lint:fix

# 改动面上的可信增量校验：format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例（本地首选入口）
pnpm verify:changed
```

`pnpm check` 只是 lint + typecheck,不是提交门槛也不含格式与用例 —— 改完代码的本地入口是
`pnpm verify:changed`(口径见 `scripts/devtools/verify-changed.mjs` 文件头)。

## 3. 判断一段代码是不是死代码(有没有使用方)

```bash
# 查组件/符号在定义处之外有没有被引用(把 AgentPanel 换成任意符号名)
pnpm dev:query find "AgentPanel" src --ext .ts,.tsx
# 输出里排除定义文件(如 src/components/studio/AgentPanel.tsx)后为空 =
# 只有定义没有使用方,大概率是死代码(或仅从 index.ts 转导出、尚未接入页面)
pnpm dev:query find "AgentPanel" src --ext .ts,.tsx --files-only
```

## 4. 内联 SVG → lucide-react 迁移

主体迁移早已完成;盘上剩下的内联 `<svg>` 是规范豁免项(03 §3.4:非 24×24 viewBox、渐变/图表/特效、实心填充无对应变体、品牌图形),不要盲目替换。剩多少份现数(`pnpm dev:query find "<svg" src --ext .tsx --files-only` 的输出行数),别在文档里抄一个会烂的数。

静态图标直接 import lucide;数据驱动/可序列化的 key 走中央组件 `<Icon name>`(`src/components/ui/icon.tsx`,新图标先加 ICON_MAP)。

```bash
# 回归监控:新增的内联 <svg> 清单(排除豁免文件后应保持为空增量)
pnpm dev:query find "<svg" src --ext .tsx --files-only

# 迁移前先确认图标是否已在中央映射里(走 Icon 组件时)
pnpm dev:query find "smile" src/components/ui/icon.tsx --ignore-case
```

## 5. Tailwind 检查

```bash
# 规范写法(standards/03 §3.1):透明度一律斜杠百分比 /6(小数 /1.5 合法);
# 渐变 bg-linear-to-*;CSS 变量任意值 -(--x);断词 wrap-break-word;
# important 修饰符写后缀(bg-subtle! 而非 !bg-subtle)。排查 v3 旧写法(均应为 0):
pnpm dev:query find "/\[0\.[0-9]+\]" src --ext .ts,.tsx
pnpm dev:query find "bg-gradient-to-" src --ext .ts,.tsx
pnpm dev:query find "\[var\(--[a-zA-Z0-9-]+\)\]" src --ext .ts,.tsx
pnpm dev:query find "break-words" src --ext .ts,.tsx
# important 前缀只能按 className 字符串判(全局搜 !x 会撞上 JS 前缀否定):
pnpm dev:query find 'className="[^"]*![a-z]' src --ext .ts,.tsx

# 批量迁移脚本(幂等,只处理上面前四类模式):先列出候选文件,再把文件逐个/成批点名给 codemod
pnpm dev:query find "/\[0\.[0-9]+\]|bg-gradient-to-|\[var\(--|break-words" src --ext .ts,.tsx --files-only
pnpm tw4:codemod <文件…>
# 或直接用全量 canonical 报告收口(默认只读,加 --write 落盘):
pnpm tw4:report --write

# 任意值 → spacing 倍数(min-h-[22px] → min-h-5.5):判据交给 Tailwind 引擎
# (换算后的裸数值必须真能编出规则、且声明里带 var(--spacing) 才改写),
# 顺带按 P80 把同值 w-K/h-K 合并成 size-K。dry-run 默认,加 --write 落盘:
pnpm tw4:spacing
pnpm tw4:spacing --write

# 全量 canonical 汇总(更名/别名/遗留类,与编辑器 suggestCanonicalClasses 同源:
# 直接问 design system 的 canonicalizeCandidates「有没有另一种写法生成相同 CSS」)。
# 与上面那个互补:那条管"任意值↔spacing",这条管 "!x / break-words / data-[x]: /
# has-[:x]: / flex-shrink / translate-y-[-1px] / aspect-[4/3] / bg-gradient-to-*" 等。
# 约 15s 扫完 src,默认只读。两类文件它不动:--write 跳过 .snap(排序会变,只能
# vitest -u 重生成)与 *.test.*(里面的类名多是断言样本,负样本改了会把判据改坏,
# 报告里单列出来由人判断;确认要同步再加 --with-tests)。没有同名测试文件的
# 孤儿快照永远跳过——任何用例都不会校验它。
pnpm tw4:report
pnpm tw4:report --write       # 落盘(快照仍需 vitest -u)
pnpm tw4:report --with-tests  # 连测试文件一起改(自己先看清)

# 检查自定义工具类(如 u-title)是否真的存在于 globals.css,防止拼错类名静默失效
pnpm dev:query find "u-title" src/app/globals.css
```

## 5.1 TypeScript：同一属性指定两次

编辑器报 `ts(2783) 多次指定了 "x"`（**项目钉的 `typescript6` 对此不报** —— 同一处
代码命令行全绿、编辑器标红），现由 oxlint `no-dupe-keys` 在 `pnpm lint` 中判定；
测试文件按夹具豁免。

## 6. 查看可用脚本

```bash
# 列出全部脚本名；带过滤词时按子串匹配
pnpm dev:query scripts
pnpm dev:query scripts check
```

## 7. Node 网络超时(装依赖失败必看)

**症状**:`pnpm add`(历史上用 `npm install`,现应改为 `pnpm`)报 `ERR_PNPM_META_FETCH_FAIL` / `UND_ERR_CONNECT_TIMEOUT`,npmmirror 镜像也超时;但 `curl` 访问同一地址正常。

**原因**:本机 `dns.lookup`(getaddrinfo)对 registry 域名只返回失效的 IPv6,Node 的 fetch/https 全部卡死在连接 IPv6 上;curl 和显式 IPv4 的 TLS 均正常。

**诊断与解法**(已验证):

```bash
# 确认 getaddrinfo 只给了 IPv6(family:6)→ 即为本问题
node -e "require('dns').lookup('registry.npmmirror.com', {all:true}, (e,a)=>console.log(e||a))"
```

```powershell
# PowerShell：解法是 preload 补丁强制 IPv4，只对本次命令生效，不改系统配置
$env:NODE_OPTIONS='--require ./scripts/devtools/force-ipv4-dns.cjs'
pnpm install
pnpm add -D <包名>
Remove-Item Env:NODE_OPTIONS
```

```bash
# sh / bash / zsh：同一补丁，只在本次命令生效
NODE_OPTIONS="--require ./scripts/devtools/force-ipv4-dns.cjs" pnpm install
NODE_OPTIONS="--require ./scripts/devtools/force-ipv4-dns.cjs" pnpm add -D <包名>
```

补丁实现见 `scripts/devtools/force-ipv4-dns.cjs`(tsconfig checkJs 会检查它,改动需保持 JSDoc 注解)。

## 8. 验证改动后的标准收尾流程

```bash
# 改完代码后的最小验证组合
pnpm dev:query type-errors "你改的文件名"
pnpm exec oxlint --type-aware --deny-warnings --config oxlint.parity.config.mjs src/path/to/File.tsx
pnpm verify:changed                # 改动面各档:format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例
# 要跑全量完整验证(含全量单测 + 覆盖率棘轮)才用:
pnpm check:all
```

## 9. 统一只读入口（ISSUE #5168 / #5169 / #5170 / #5171）

散落的现场事实与本地复现入口已经收成有名字的命令，优先用它们，不再手拼一长串：

```bash
pnpm status:checkout              # HEAD / 脏文件 / stash / worktree / 上次 ship 结论 / 本检出实例（缺省零网络，--fetch 只刷新引用）
pnpm worktree:prune-probes        # 盘点没人认领的 linked worktree 残留（探针树 / 目录已不在 / 超龄 detached）；默认只列计划，--yes 才收
pnpm work:status                  # 开发状态一屏只读总览：领取中 / 高优待办 / CI 红单 / 开放 PR 与 CI 原值 / 可收分支 / 本检出实例（--json / --offline / --limit）
pnpm inspect:runtime [--json]     # 解析端口（含 +1/+2）→ 监听 PID → own/session/foreign 归属 → 探活四态；只读，不回收
pnpm dev:status [--json]          # 跨检出开发实例总览：端口 / PID / 启动时长 / 常驻内存 / 连接数 / 是否孤儿；只读
pnpm dev:clean [--apply]          # 收掉孤儿开发实例（默认只列计划；--all / --root 显式点名才动活会话）
pnpm ai:brief --json              # AI 开工上下文包：门禁 / 用例 / 规范 / E2E 四问 + 下一步（只读，不跑门禁）
pnpm ai:verify --json             # verify:changed 的归一信封（gates[] + nextAction），判据与退码不变
pnpm ai:task start "<目标>" --path <计划路径…> --json  # 任务合同 / 风险分级 / 默认隔离 worktree 与开工事件
pnpm ai:task status <taskId> --json  # 查看合同、摘要与事件条数
pnpm ai:report --since 7d --json  # 聚合过程账本：门禁失败 Top / 重试 / CI 往返 / 人工介入 / 首红原因
pnpm report:session --run <taskId>  # 按任务过程账本生成汇报骨架（保留 --range 兼容）
pnpm gates:which --json           # 同一套事实的分项原语（机器可读单 JSON 文档）
pnpm verify:changed --json        # 本地可信增量校验：改动面上的 format / docs / doc-lines / doc-table / lint / typecheck / 受影响用例各档一串（docs 档在文档面或权威源面命中时跑、doc-lines 档在规范正文命中时跑；每档都调既有执行者）
pnpm test:affected                # 本地跑「受影响用例」那一格；改动面走 stdin，空面退 2 不跑成全量；--base <ref> 指定基线
pnpm test:affected --report       # 本地跑 + 扇出全景（按文件归因 / 热点 Top / mode=all 触发账）；--dry-run 只报告不跑用例，--json 输出一行 JSON
pnpm db:inspect                   # db.sqlite 绝对路径 / integrity_check / 表数与行数 / schema 指纹；只接受只读 SELECT
pnpm ship --find-issues "关键词"  # 开工前查重单；取不满报「没取到」退 2，不读成「没有」
```

## 10. dev 日志里的 `MaxListenersExceededWarning`（ISSUE #6430）

**症状**：dev 的**首帧现场编译**窗口里（新 worktree、或这次 dev 里第一次打开某个路由），用浏览器打开一屏后
stderr 连续滚出四条同形告警；同一个 dev 进程里会出现两波，`12` 这个数字随「同时在编译的路由数」变：

```text
MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 12 unpipe listeners added to [Socket]. MaxListeners is 10.
MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 12 error listeners added to [Socket]. MaxListeners is 10.
MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 12 close listeners added to [Socket]. MaxListeners is 10.
MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 12 finish listeners added to [Socket]. MaxListeners is 10.
```

**原因**：`--trace-warnings` 的栈只指向一处 next 内部实现 —— dev server 每解析一次 `getStaticPaths` 就新开一个
static-paths worker（`DevServer.getStaticPathsWorker()` → `new Worker`），而 worker 构造时把子进程输出接进父进程
（next@16.5.0 的 `next/dist/lib/worker/index.js:213`，形态就是下面这一行）：

```js
pool.getStdout().pipe(stdoutForwarder).pipe(process.stdout);
```

每接一路就往 `process.stdout` 上加 1 个监听器 / 事件（`unpipe` / `error` / `close` / `finish`）。
`staticPaths` 结果按 pathname 缓存，而 worker 活多久 = 这条路由这次渲染多久：**首帧现场编译**一条路由要几秒，
一屏里的 Link 预取会把十几条路由的首次渲染同时排进来 ⇒ 十几路 worker 同时活着 ⇒ 越过默认 10
（本机两次独立启动都停在 `12`）。编译热了之后每页 ~300ms，同样的请求并发不再越界。
worker 用完即收（`next-dev-server.js` 的 `finally { await staticPathsWorker.shutdown() }`），
源流 end 后 pipe 自动解绑、计数回落。

**诊断与读数**（「一时高峰」与「真泄漏」的分界在下面四条）：

```powershell
# PowerShell：带告警栈起 dev
$env:NODE_OPTIONS='--trace-warnings'; pnpm dev
# 强制首帧现场编译再复现（关掉 Turbopack 持久缓存）
$env:NODE_OPTIONS='--trace-warnings'; $env:COMFY_TURBOPACK_DEV_CACHE='0'; pnpm dev
Remove-Item Env:NODE_OPTIONS, Env:COMFY_TURBOPACK_DEV_CACHE
```

```bash
# sh / bash / zsh：同一组环境变量
NODE_OPTIONS="--trace-warnings" pnpm dev
NODE_OPTIONS="--trace-warnings" COMFY_TURBOPACK_DEV_CACHE=0 pnpm dev
```

- 栈顶是 `at new Worker (…/next/dist/lib/worker/index.js:213)`，往上依次
  `DevServer.getStaticPathsWorker` → `__getStaticPaths` → `DevServer.getStaticPaths` →
  `renderToResponseWithComponentsImpl`：**没有任何本项目帧**。
- **复现档（2/2 次）**：用上面第二条起 dev，再用真浏览器依次打开 `/`、`/settings`（6 个上下文）⇒ 每轮 8 条（两波 × 四条），
  全部停在 `12`。
- **对照档（0 条）**：纯 HTTP 并发拉 6 / 12 个页面、以及 24 路「发起即取消」—— 编译冷、热两档都试过，**一条都不出**。
  所以「请求并发数」不是充分条件：**浏览器侧 Link 预取**把十几条路由的首次渲染同时排进来，才是让它越界的那个放大器。
- **回落**：两波都停在 `12` ⇒ 中间回落过（Node 的 `warned` 标记在计数落回上限内会重置）；
  按同一形态最小复刻 3 路并发到 `unpipe=3`，子进程收掉后回到 `unpipe=0`。

**结论**：dev-only 的并发高峰，不是内存泄漏，也**不要**用 `setMaxListeners()` / 调大上限去压（ISSUE #6430 的红线，
压掉了下一次真泄漏也会一起压掉）。升级 next 之前按已知 dev 噪音读 —— 本机复现时 stdout 是管道（`tee` /
Playwright 的 webServer 都会这样），所以对象名是 `[Socket]`；纯终端下的对象名不同，机制不变。

## 11. AI 任务合同与过程账本（第二阶段）

```bash
pnpm ai:task start "<目标>" --issue 123 --path src/lib/foo.ts --json
# 风险按声明路径推断（R0 文档/测试、R1 普通源码、R2 公共 API/数据层/构建发布/外部集成、R3 密钥/权限/发布），
# 显式 --risk 只能抬高不能压低；默认建 .worktrees/<taskId> 与 feat/<taskId>（--no-worktree 可跳过）。
# 合同落 .workbuddy/tasks/<taskId>/contract.json；事件落 .workbuddy/runs/<taskId>/events.jsonl。
# 设置 COMFY_AI_TASK_ID=<taskId> 后，pnpm ai:brief / pnpm ai:verify 自动追加 context_loaded / verification / failure / retry 事件。
pnpm ai:report --since 7d --json       # 按阶段/门禁/重试/人工介入聚合，作为流程优化输入
pnpm report:session --run <taskId>     # 直接按任务账本生成汇报，不再只能按 git range 事后补骨架
```

隐私与体积边界：只落本地、`.workbuddy/` 已被 gitignore；不存原始对话或密钥，键名命中凭据形态的值替换为 `[REDACTED]`；
单事件超过 8KB 丢弃 `data` 只留摘要，单文件超过 5MB 轮转为 `events.1.jsonl`（保留一份）。

## 12. AI 任务提交、收尾与规则路由（第三、四阶段）

```bash
pnpm ai:rules --json                  # 机器可读硬规则注册表（id / 触发 glob / 执行者 / 文档锚点 / 用例）
pnpm ai:rules --changed <路径…> --json # 按改动面筛选命中的规则子集（ai:brief 同源注入）
pnpm ai:rules --check --json          # 校验规则 ↔ 执行者 ↔ 文档锚点 ↔ 用例一致
pnpm ai:submit --id <taskId> --dry-run --json  # 核对改动面/风险/验证证据，生成 PR 正文与提交命令预演
pnpm ai:submit --id <taskId>          # 调 ship 完成提交/PR/等 CI；R0/R1 自动合并，R2/R3 需人工旗标
pnpm ai:finish --id <taskId>          # 归档账本到 .workbuddy/archive/<taskId>/、清理 worktree、记录结束事件
pnpm ai:finish --id <taskId> --close-issue  # 显式走 ship --close-issue 关单
pnpm ai:friction --since 7d           # 周流程摩擦报告；加 --file-issues 时逐条立案
```

- **提交门禁**：路径超出合同 `allowedPaths`、实际风险高于声明风险、账本里最新验证不是 `pass`，三者任一即退 2。
- **风险审批矩阵**：R0/R1 允许自动提交并绿后自动合并；R2 必须 `--human-approved` + `--rollback <说明>` 且不自动合并；R3 另需 `--confirm-r3` 且禁止自动合并。
- **跨 worktree 账本**：在 `.worktrees/<taskId>` 里跑 `ai:brief` / `ai:verify` / `ai:submit` 时，任务合同与事件自动落主检出的 `.workbuddy/`，不会在 worktree 另写一份。
- **规则一致性**：`tests/ai-rules.test.ts` 与 `pnpm ai:rules --check` 双向校验注册表；`AGENTS.md` 只保留路由层（≤80 行），硬规则正文在注册表与规范文档。
- **周流程摩擦**：`pnpm ai:friction --since 7d --json` 输出失败门禁 Top、重复失败原因、重试 / CI 往返 / 人工介入候选与报告文件路径；`--file-issues` 显式立案。
