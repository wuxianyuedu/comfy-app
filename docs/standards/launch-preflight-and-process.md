# 启动预检与进程树管理（launch-and-build 分篇）

> 本分篇承接 [launch-and-build.md](launch-and-build.md) 的对应章节；工具链钉死项与章节索引见主文档。

## 2. 启动预检（dev-launcher.mjs，新增于 2026-09-02）

预检分两段：**工具链门禁**在壳起编排器**之前**执行，只做只读致命快检——命中即
throw，由 dev-launcher 把结论写进 `run/launch-status.json`（启动页显示「为什么起不来 +
先做什么」）；**完整依赖预检**在窗口出现之后执行（见 §1：窗口秒出后再由 splash 展示进度）。
两侧的口径都收在 `scripts/dev-launcher.mjs` / `launcher-core/*`，**没有第二份实现**。

### 2.1 工具链门禁（弹壳前，只读快检，任一失败立即终止并弹窗）

1. **pnpm 命令可用性**：install / dev 全依赖 pnpm，命令不可用即致命损坏 ——
   直接给修复指引，不弹黑窗口。判据与文案收在
   `scripts/launcher-core/corepack.mjs`（`orchestratePnpm()`），编排器只接线
   （`runToolchainGate()`）。三条口径见下。
2. **node_modules 是否完全未装**：`.modules.yaml` 缺失 = 依赖从未正确安装，引导先跑
   `tools\start\run-local.ps1`（Windows 双击）/ `pnpm install`（三平台通用）。

#### 2.1.1 「pnpm 可用」的判据：**选中的可执行形态真的起得来**

`whichCommand()` 只保证「PATH × PATHEXT 上存在同名文件」，**不等于能跑**：

- Node 的 `spawnSync` 在 Windows 上**不解析 shebang**（libuv 直接 `CreateProcess`
  传文件路径），所以 corepack 那只无扩展名 shim（`#!/usr/bin/env node`）被 spawn 时
  一律 `EACCES` / `ENOEXEC`；
- 而 PATHEXT 的常见顺序把 `.CMD` 排在最前，`.CMD` **只有 cmd.exe 会解释** ——
  同一目录里「能跑的 `pnpm.ps1` / 能跑的 `pnpm`」会被**跳过**，选中的偏偏是跑不起来的那个；
- **`.CMD` 被选中时 Node 一定会失败**（实测 `EINVAL`，不是 `EACCES`）：它既不是
  能做 `CreateProcess` 的 PE 镜像，也没有 Node 认的 shebang。所以「批处理」必须是
  一个**独立形态**，不能被塞进通用的「文本脚本」里当成可执行 —— 那会让它一路通过
  候选确认，直到真跑起来才炸。

表现是 `pnpm -v` 探测失败、**stdout / stderr 全空**，用户只看到
`pnpm 工具链不可用（exit=?）：未知错误`（选中的若正是 `.CMD`，则是
`EINVAL（未发现可回退形态）`）—— 看起来完全像 corepack 缓存损坏，
而真正的修法是「别选中那个文件，改用它旁边的 `.ps1`」。因此判据分两层：

| 层           | 位置               | 做什么                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 候选**顺序** | `executableExts()` | 无扩展名 / `.EXE`（CreateProcess 能直接起）→ `.PS1`（经 PowerShell 宿主）→ `.CMD` / `.BAT`（Node 起不了，只能垫底）→ PATHEXT 其余项。**`.PS1` 与无扩展名 shim 一样无条件在列**（见下「`.PS1` 不看 `PATHEXT`」）                                                                                                                                                                              |
| 候选**形态** | `executableKind()` | `shebang`（`#!` 起头）/ **`batch`**（`@echo` / `@setlocal` 起头，即 `.cmd` / `.bat`）/ `script` / `binary` / `unknown`。**批处理单列一类**，不与 `.ps1` 混                                                                                                                                                                                                                                   |
| 候选**确认** | `usableCommand()`  | `fs.accessSync(X_OK)`；**Windows 上的 `batch` 直接走回退、不真起**（真起必 `EINVAL`）；**Windows 上的 `.ps1` 同样不真起，直接交 `powershellHost()` 给 `-File`**（见下）；其余形态**真起一次**（`stdio: "ignore"`）。起不来 / 属 `batch` 时在**同目录**取 `<去掉自身扩展名>.ps1`（`powershell -NoProfile -ExecutionPolicy Bypass -File`）。**选第一个真的能跑的**，全都不能跑才返回「没找到」 |

> 为什么是「真起一次」而不是「看扩展名」：扩展名只说明「谁解释它」，不说明
> 「这台机器上现在能不能跑」。探针的退出码无关紧要（`--version` 报错也算起得来），
> 只有 `probe.error.code`（EACCES / ENOENT / ENOEXEC）才算不可用。
> shebang **不按形态一刀切**：libuv 在 Windows 上确实不解析它，但机器上真配好了
> 文件关联时它仍可用，所以留给「真起一次」去发现；起不来自然落到回退。
> POSIX 上只有一种形态（无扩展名），且内核自己解析 shebang，整条判据退化为原来的行为
> ——「批处理专属」的短路**只在 Windows 生效**。

> **`.PS1` 不看 `PATHEXT`，而且必须交宿主起**（PR）。这两条是同一次立案的两半，
> 少任一半都会让同一格红：
>
> ① **候选表里无条件有 `.PS1`**。它此前与 `.CMD` / `.BAT` / `.COM` 一样要 `PATHEXT`
> 声明才进得来，而 Windows 系统的默认 `PATHEXT`（`.COM;.EXE;.BAT;.CMD;.VBS;…`）
> **从不含 `.PS1`** —— `PowerShell.exe` 不是靠文件关联启的，`.ps1` 也不在「cmd.exe 敲
> 名字就会跑」的那一类里。于是 corepack 摆在盘上的三个形态（无扩展名 shim / `.cmd` /
> `.ps1`）里**唯一能被 Node 起起来的那一个，一个候选都命中不了**，`whichCommand()`
> 返回 `null` ⇒ 上层报「PATH 上没有任何可用的 pnpm 形态」，而能跑的那个就摆在旁边。
> 判据改成按「**Node 能起得来哪些形态**」问，而不是按「cmd.exe 会试哪些后缀」问 ——
> 两个问题不同，答案也就不能共用一份 `PATHEXT`。
>
> ② **`.ps1` 不交给「真起一次」判**。它与 `.cmd` 是同一类「Node 自己起不来、要别人
> 解释」的形态（只是解释器是 PowerShell 而不是 cmd.exe）。落在「真起一次」那一档时，
> `usableCommand()` 会返回 `{ok: true, command: <那个 .ps1>, prefixArgs: []}` ——
> 上层拿去 spawn 就是「拿 `.ps1` 当可执行文件起」，在 Windows 上必失败，而这一步的
> 结论却是「可用」。**这一档在开发机上判不出来**（POSIX 宿主的探针会把「起一个
> `.ps1`」报成功，那边它不过是个普通文本文件），所以判据按形态分派：Windows 上的
> `.ps1` 直接交 `powershellHost()` 给 `-File`；**没有宿主时判 `no-powershell-host`**
> （不能把起不来的东西报成可用）。
>
> 现场（自托管 Windows 节点 `cnb-t62-1k50merp0`，流水线第 1 步）：
> `== git ==` / `== node ==` / `== python ==` 都答得出读数，只有 `== pnpm ==` 空着
> ⇒ 整条流水线第 1 秒停下、后面 30 个 stage 全 skipped，而那台机器上 `pnpm install`
> 本来跑得好好的。**同一个 `run()` 探四件工具，只有 pnpm 红** —— 因为 git / node /
> python 都是 `.exe`，裸名字能直接命中；pnpm 唯一可用的形态是那个最「绕」的 `.ps1`。
> 于是工装自证里那一步也一并改成按 `PATH × 扩展名` 解析（`findPnpm()`，
> 见 `scripts/ci/ci-toolchain-selfcheck.mjs`），不再裸起一个名字。
> <<<<<<< Updated upstream
> 回归：`tests/dev-launcher-toolchain-gate.test.ts` 与 `tests/ci-toolchain/`（工具链自证按 describe 组拆分后的目录）
> \=======
> 回归：`tests/dev-launcher-toolchain-gate.test.ts` 与 `tests/ci-toolchain/`（原 `tests/ci-toolchain/`（原 `ci-toolchain-selfcheck` 单文件已拆分） 已按 describe 组拆分）
>
> > > > > > > Stashed changes
> > > > > > > 各一组（修复前 9 条全红）。

> **回退同胞名按「去掉自身扩展名再拼 `.ps1`」求**：无扩展名 shim 是 `pnpm` → `pnpm.ps1`，
> 批处理是 `pnpm.CMD` → `pnpm.ps1`（**不是** `pnpm.CMD.ps1`）。只做字符串拼接会让
> `.CMD` 一侧的回退永远找不到，等于没修 —— 这正是第二轮现场里提示说
> 「未发现可回退形态」而 `pnpm.ps1` 明明就在旁边的原因。

> **「起得来」的几种形态之间还有一层先后**：JS 入口 → 直接可执行 →
> `.ps1` 经宿主，见 §2.1.9。上表回答的是「哪些形态 Node 起得来」，那张表回答
> 「起得来的里面先挑哪个」—— 代价差一个数量级，Windows 上尤其明显。

**同一个形态必须一路走到起服务**：`spawnDevServer()` 经 `commandInvocation()`
拿 `{ command, prefixArgs }`，不再自己拼可执行名 —— 否则会出现「门禁探测通过了，
起 dev server 时换一种方式又失败一次」。

#### 2.1.2 探测结果要区分成因，并且**不把猜测写成结论**

`probePnpm()` 返回结构化结论（`ok` / `reason` / `reasonText` / `detail` / `exitCode`）：

| reason         | 现场                                        | 提示口径                                                               |
| -------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| `not-found`    | PATH 上没有任何可用形态                     | 给 `corepack enable`，并点明「检查 PATH 上是否同时存在多个 pnpm 形态」 |
| `spawn-error`  | 命令**起不来**（EACCES / ENOENT / ENOEXEC） | 附 `error.code` 与回退结果；**自动 corepack 重建 + 复核**（见 §2.1.3） |
| `exit-nonzero` | 命令能起，自己报错退出                      | 原样带出 stderr 头几行（不再塌成「未知错误」）                         |
| `no-version`   | 能起、退出 0，但没打印版本号                | 同上，带出实际输出                                                     |

文案里「你看到的是现象」与「可能的成因」分两句写：此前把
`疑似 corepack 切换版本时本地缓存损坏` 直接当结论（`疑似` 又写成陈述句），
用户会照着错的方向删缓存 / 重装 Node，而真正该做的是**先看命令起没起来**。

修复提示里的版本号**取自 `package.json` 的 `packageManager`**
（`packageManagerVersion()`），不再出现 `corepack prepare pnpm@<项目版本>`
这种没人会去填的占位符。提示是多行文本，经 launch-status 的 `stale_shell`
横幅落到启动页（启动页的横幅用 `white-space: pre-wrap` 渲染，
修复动作不会被压成一行挤没）。

#### 2.1.3 能自愈的先自愈，**修完必须复核**

`spawn-error` / `not-found` 一类看起来就是「缓存或可执行形态坏了」，正是 corepack
的修法能治的；`no-version` / `exit-nonzero` 则往往是 pnpm 自己在报业务错误
（工作区配置、磁盘权限），重建既治不好又白等几分钟下载 —— 所以自动重建只对前者触发
（`shouldRepair()`）。重建后**必须用同一条探测再验一次**（`repairPnpm()`）：
`corepack prepare` 的退出码只说明「下载/激活动作完成」，而「shim 仍不可执行」
这类现场里正好是 prepare 成功、`pnpm -v` 依旧起不来 —— 只报 prepare 成功
等于把「修好了」当结论，用户下一次启动会原封不动再撞一次。

#### 2.1.4 独立自查入口：**与编排器同一条口径**

`pnpm check:toolchain` → `scripts/gates/check-pnpm-available.mjs`，登记在 §9.5 对照表。
启动被门禁拦下之后，用户需要的是「只跑一次自查、看清结论与动作」，而不是反复双击
入口撞同一堵墙。它是**薄壳**，判据全部复用上面这些函数；且与 `dev-launcher.mjs`
一样**不需要任何 `.ps1` 副本**（Windows 双击侧由 `prepare-local-run.ps1` 的第 2/3 步
覆盖同一件事）。

「薄壳」也包括**动作**，不只是判据 —— 自检看到的每条结论，都必须是启动链路里
真正会发生的事，否则用户会照着自检去手工修一个「真启动时它自己就会好」的问题：

| 情况                           | 启动链路会怎么做                                                                                | 自检必须怎么做                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| pnpm 不可用                    | 门禁终止 + 给修复提示                                                                           | 同样非零退出 + 同一份 `buildTip()` 文案                                                                             |
| 版本与 `packageManager` 不一致 | `reconcilePnpmVersion()`：`preparePnpm()` 对齐后用**同一条探测复核**，仍不一致才 WARN（不阻断） | **先试同一条对齐**：复核通过 → `[OK] 已对齐（10.34.5 → 12.4.1）`；复核仍不一致才 `[WARN] 自动对齐未生效` + 手动命令 |
| `node_modules` 未装            | 完整依赖预检（§2.2 第 5 步）终止                                                                | 点出这一道门禁与 `pnpm install`，不让「`[OK] pnpm 可用`」被读成「可以启动了」                                       |
| 探到的是「哪个 pnpm」          | 日志里记选中的可执行文件（`commandInvocation()`）                                               | 另打印「选中的 pnpm：<文件>」与「经宿主执行：<宿主> → <文件>」两行（§2.1.5）                                        |

> 反例（已修）：自检此前只对版本不一致打一句 `[WARN]`、什么也不做，还以 0 退出；
> 而编排器在同一情形下会自己 corepack 对齐。用户看到的是「排查完了、没办法」，
> 只能手动跑 corepack —— **自检与真启动两套说法**，正是 §9.5「一份逻辑两端复用」
> 要消灭的形态。判据（`probePnpm` / `preparePnpm`）与动作（对齐 + 复核）现在都在
> `corepack.mjs`，自检与 `reconcilePnpmVersion()` 各调用一次，不各写一份。

#### 2.1.5 「版本对不上终端」先看探测身份：选中的是哪个文件（第四轮）

用户现场（Windows，`F:\AI\Other\Comfy-APP-T3`）：同一个窗口里
`pnpm --version` → `12.4.1`，而 `pnpm check:toolchain` →
`[OK] pnpm 可用：10.34.5（C:\Program Files\PowerShell\7\pwsh.EXE）`。

两句都不假，因为它们说的**不是同一个文件**：终端敲的 `pnpm` 由 shell 的 PATHEXT 解析
（会走 `.cmd` 交 cmd.exe）；Node 侧由 `whichCommand()` 解析，只看节点**真的能起**的形态
（`.cmd` / `.bat` 被跳过，见 §2.1.1），选中 `.ps1` 时命令名就变成宿主 `pwsh.EXE`。
再叠上「PATH 上并存多个 pnpm」（独立安装 / 另一份 corepack 副本 / 另一个检出）时，
被选中的那个完全可能是另一个版本 —— 旧文案只给「版本号 + 命令名」，现场于是无解。

因此自检必须打印**探测身份**（`scripts/gates/check-pnpm-available.mjs`）：

- `[INFO] 选中的 pnpm：<文件>` —— PATH 上真正命中并被 spawn 的那个；
- `[INFO] 经宿主执行：<宿主> <参数> → <文件>` —— 仅当形态需要宿主时打印；
- 版本漂移的提示把方向指向「选中的 pnpm」，而不是项目里的 `package.json`。

判据仍在 `shell.mjs` 的 `commandInvocation()`（形态 + 宿主前缀只有一处定义），
自检只是把它返回的 `{ command, prefixArgs }` 印出来，不自己拼可执行名。

> **排障口径**：看到 `（…\pwsh.EXE）` 不是异常，含义是「本次探测经 PowerShell 宿主
> 跑的是同目录的 `pnpm.ps1`」；要改「用哪个 pnpm」，改的是 **PATH 顺序**
> （把想用的形态目录排到前面），而不是改仓库里的任何文件。

#### 2.1.6 内层 spawn pnpm 也必须走同一个形态判据（第五轮）

第五轮现场（用户第二次双击桌面壳）：启动页报
`应用启动失败：启动进程 dev-launcher.mjs 提前退出（exit=1）`，而 `dev-launcher.log`
里 `dev server 已启动（PID …）` 之后**两秒**就出现 `dev server 自身退出（exit=0）`，
`最近 stdout` 只有一行 `[dev.mjs] COMFYAPP_PORT=3734 host=127.0.0.1`，stderr 全空。
用户的反馈是「还是看不出那有问题，日志需要详细」。

根因在**编排器之下**：`scripts/dev.mjs`（`pnpm dev` 的入口，由编排器 spawn）当时写死
`spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", …)`。Windows 上批处理
只有 cmd.exe 会解释，**Node 起它会失败**（实测 `EINVAL`，正是 §2.1.1 已记录的那条判据），
于是 `result.status === null`，而旧代码 `process.exit(result.status ?? 0)` 把它读成
**成功退出 0** —— dev server 静默消失，Next 一行输出都没有。

| 缺陷                     | 形态                                                                                | 修法                                                                                                                                              |
| ------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 内层起服务自己拼可执行名 | `dev.mjs` / `start.mjs` / `analyze-bundle.mjs` 各自写 `win32 ? "pnpm.cmd" : "pnpm"` | 一律经 `shell.mjs` 的 **`pnpmInvocation()`**（它内部就是 `whichCommand()` + `commandInvocation()`，见 §2.1.1），拿 `{ command, args }` 直接 spawn |
| 「命令没起来」被读成成功 | `process.exit(result.status ?? 0)`                                                  | 先判 `result.error`（带 `error.code` + 实际命令），再判 `status === null`，两者都以非零退出并打印**真实命令**                                     |
| PATH 上没有任何可用 pnpm | 静默 —（`status` 也是 null）                                                        | `pnpmInvocation()` 返回 `null`，调用方打印可行动作（`pnpm check:toolchain`）并非零退出                                                            |

> `pnpmInvocation()` 是**唯一出口**：任何「Node 去 spawn pnpm」的地方都从这里拿命令，
> 不许自己拼可执行名、更不许按平台写后缀 —— 那正是本条缺陷的形态本身。
> 回归护栏：`tests/dev-launcher-toolchain-gate.test.ts` 的
> 「内层 spawn pnpm 复用同一形态判据」一组（含「不得再出现 `?? 0`」的源码级断言）。

**失败出口的日志必须落在「本次运行」的文件上**：同一次现场里，
`concludeDownstreamExit()` 还按文件名重找「最近一份」nextjs 日志
（`lastNextLog()` → `readdirSync().sort().reverse()` 的**字典序**）。目录里同时存在
历史命名（`…<date>_<time>.log`）与现命名（`…<date>T<time>.log`）时，
`_`（0x5F）排在 `T`（0x54）之后，「最新」恒定指向**上一次运行**那份 ——
用户照着弹窗给的路径去翻，看到的是别的失败现场。现在把本次起的
`nextOut` / `nextErr` **直接传进**收尾函数，不再按名字猜（`lastNextLog` 已删除）。

**失败出口现在只有一处**（原先那一对是「python 启动器弹窗 + 启动页面板」）：
编排起不来时壳写 `run/launch-status.json`（`mark_launch_failed`），启动页把原因
与可行动作显示出来；编排器自己的 stdout/stderr 被壳原样转发成 `[orchestrator] …`
进壳日志，「查看日志」面板就是第一现场。**不要再让失败依赖一个系统对话框**：
它只在「双击后还没有窗口」时才有意义，而壳的启动页窗口本来就是先出现的那个。

#### 2.1.7 门禁与工具脚本同样走同一个形态判据

第五轮修的是「起**服务**」那一层（`dev.mjs` / `start.mjs` / `analyze-bundle.mjs`），
而**门禁与工具脚本**仍在自己拼可执行名 —— 于是同一个坑换了地方复发。现场是 Windows 上
跑格式门禁：

```
[format] 无法执行 prettier:spawnSync pnpm.cmd EINVAL
```

`scripts/gates/check-format.cjs` 里写着 `process.platform === "win32" ? "pnpm.cmd" : "pnpm"`，
而那**正是** §2.1.1 早已判定「Node 起不来」的批处理形态（只有 cmd.exe 解释它，实测
`EINVAL`）。它是提交门槛的格式棘轮入口、也是 `pnpm check:all` 的一环，于是 Windows 上
`pnpm format:check` 直接以 exit 2 崩掉；更糟的是同族脚本的失败形态是**静默**的
（`check-reformat-only.cjs` 每个文件都退回「无法判定」，门禁一声不吭地失效）。

| 位置                                                                                             | 旧写法                                                                         | 现在的写法                                                                                   |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `check-format.cjs`                                                                               | `win32 ? "pnpm.cmd" : "pnpm"` 后 `spawnSync`                                   | `runPnpmSync()`（唯一出口），失败时打印 `error.code` + **实际命令** + `pnpm check:toolchain` |
| `check-reformat-only.cjs`                                                                        | 同上（prettier 兜底档），判据模块与格式棘轮**各写一份**平台分叉                | 同上；`entry` 档起的是当前 Node 运行时（无平台分叉），只有兜底档走 `runPnpmSync()`           |
| `check-app-port-vectors.cjs` / `heal-db.cjs`                                                     | `execSync("pnpm exec tsc …")` / `spawnSync("cmd", ["/c", "pnpm", …])`          | 同上（`cmd /c` 那版在 POSIX 上等于**什么都不做**：`cmd` 根本不存在）                         |
| `db-push.mjs` / `quality-gate.mjs` / `run-tests.mjs` / `generate-docs.mjs` / `build-desktop.mjs` | 各自 `whichCommand("pnpm")` 后裸 `spawn`（拿到的是**文件**，不是**命令形态**） | 同上：`runPnpmSync()` / `pnpmInvocation()`（后者连宿主前缀一起给，`.ps1` 形态才起得来）      |

**唯一出口是 `shell.mjs` 的 `pnpmInvocation()` + `runPnpmSync()`**：前者解决「服务怎么起」
（返回 `{ command, args }` 供 `spawn`），后者解决「同步跑一条 `pnpm …`」（返回带
`error` 的结构化结果，`status === null` 只表示「没起来」而不是「成功 0」）。
调用方只给 pnpm 后面的参数，**不拼可执行名、不按平台分叉**。

> 为什么不是「逐个文件修」：这条坑在本仓库已经复发到第四次（`.cmd` 形态被选中、
> `dev.mjs` 写死 `pnpm.cmd`、`dev-launcher.mjs` 的探测、门禁脚本）。每次都是
> 「同一个判据在另一个文件里被重写一遍」。所以回归护栏改为**按形态全仓扫描**
> （`tests/dev-launcher-toolchain-gate.test.ts`）：
> `scripts/**` 里出现 `pnpm.cmd` 字面量、按平台三元拼可执行名、或**裸起一个 pnpm**
> 而没有复用 `pnpmInvocation` / `runPnpmSync`，即失败。它不靠一张会漂移的文件清单
> ——新增脚本自动落在判据内（这正是 `heal-db.cjs` 被它当场抓出来的原因；
> `repair-imports.cjs` 那份一次性脚本已随退役，判定归
> §12.7.1 的 `check-unreachable-imports.cjs`，改写没有自动化执行者）。

> **`.cjs` 门禁怎么复用 ESM 判据**：判据模块是 ESM，`.cjs` 里 `require()` 拿不到它，
> 用 `await import()` —— 那件事让整个脚本变异步，因此 `check-format.cjs` /
> `check-reformat-only.cjs` / `heal-db.cjs` / `check-unreachable-imports.cjs`
> 的主逻辑都收进 `async function main()`。薄壳式的 `loadShell()` /
> `loadModuleGraph()` 只加载一次，加载失败时以非零码
> 退出并指出缺的是哪个模块（门禁的「加载失败」不许表现为「判定通过」）。

#### 2.1.8 Node 下限：声明必须被**每个依赖自己声明的**范围接受

`next` 的下限是 `>=20.9.0`，而测试链明显更高（实测装机版）：

| 依赖             | 它自己声明的 `engines.node`                              |
| ---------------- | -------------------------------------------------------- |
| `vitest`         | `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0`                    |
| `jsdom`          | `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0`                   |
| `msw`            | `>=22.12.0`                                              |
| `eslint`         | `^20.19.0 \|\| ^22.13.0 \|\| >=24`                       |
| `@sentry/nextjs` | `>=20.19.0 <22.0.0 \|\| >=22.12.0 <23.0.0 \|\| >=23.2.0` |

三者叠起来的表现是这一族里最难归因的那一种：**低版本 Node 上 `pnpm dev` / `next build`
全绿，只有用例档炸**，而报错形状是 `Cannot find module` / `Failed to start forks worker`
—— 读起来像「依赖坏了」，实际是「这台机器的 Node 不在支持范围内」。此前仓库里
只有 `.nvmrc`（对 nvm 用户有效）与一句 README「Node.js ≥ 22」（比 jsdom 的 `^22.22.2` 还松，
恰好把 22.0–22.22.1 这一段放进「看起来合格」）。

**判据方向是「本仓声明 ⊆ 每个依赖声明」，不是反过来**：`next` 那条是无上界的
`>=20.9.0`，倒过来判会永远不成立。方向记反还有第二种形态 —— 写 `>=24.15.0`（看着很新）
同样不合法，因为它放进 25.x，而 `vitest` / `jsdom` / `eslint` 声明的是 `^24` 档。

| 落点                                                               | 做什么                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json` 的 `engines.node`                                   | 声明值 `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` —— 这是上表现算出来的交集，不是抄来的数                                                                                                                                                                                                                    |
| `scripts/launcher-core/node-engines.mjs`                           | 范围解析 + 满足判定 + **「本仓声明是否被每条依赖接受」** 的唯一实现                                                                                                                                                                                                                                      |
| `scripts/gates/check-pnpm-available.mjs`（`pnpm check:toolchain`） | 打印结论；越界时点名坏的是哪一档、给「最近的可达档」建议，**退出码仍为 0**（与 pnpm 版本不一致只 WARN 同一立场：本入口回答「能不能跑」，拦截归启动器与钩子）                                                                                                                                             |
| `tests/dev-launcher-toolchain-gate.test.ts`                        | 不变量的执行者：扫描面非空（必须点名 `vitest` / `jsdom` / `msw`，否则「零命中」会长得像「谁都不挑 Node」）、当前声明成立、README 那行与 `engines.node` 同源；另三格是反向证明 —— 放宽成 `>=20.9.0` 必须点名被越过的依赖、写成无上界的 `>=24.15.0` 必须红、读不懂的形状（`20.x`）判「没跑起来」而不是判绿 |

**下限的数字不在任何地方手抄**：判据是遍历 `package.json` 声明过的依赖、逐个读它们
装机后的 `engines.node` 现算的（`collectDependencyFloors()`）。于是哪天升某个依赖把
Node 下限抬上去、而本仓的 `engines` 没跟着走，这一格会直接红 —— 与 §12.14「端点收口」、
`scripts/gates/check-deps-freshness.mjs`「依赖新鲜度」是同一手法：**会烂的数字改成从事实算**。

形状解析只覆盖真实出现的三种写法：`^X.Y.Z`、`>=X.Y[.Z]`（含 `>= 10` 这种操作符后带空格）、
一档内并排两个比较符（`>=22.12.0 <23.0.0`）以及它们的 `||` 并集。读不懂的返回 `null`
⇒ 判「没跑起来」，**不许**读成「没有违规」（同 `merged-side-loss-git.mjs` 的口径，§11.23.6.2）。

#### 2.1.9 形态的优先顺序：JS 入口 → 直接可执行 → PowerShell 宿主

§2.1.1 那张候选表回答的是「**哪些形态 Node 起得来**」。它没有回答的是「**起得来**的
那几种里该先挑哪一个」—— 而它们的代价差一个数量级：

| 形态                                                   | Node 起得来吗                                                         | 每条 `pnpm …` 的代价                             |
| ------------------------------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------ |
| `<落点>/…/pnpm/<bin 指向的入口>` 经 `process.execPath` | 能，**全平台同一条路**                                                | 一次 node 启动                                   |
| `pnpm.exe` / `pnpm-native.exe` / POSIX 无扩展名        | 能                                                                    | 一次进程启动（**没有** Node 进程）               |
| `.ps1` 经 PowerShell 宿主                              | 能                                                                    | 一次 node **+ 一次 PowerShell 冷启动**（0.6~3s） |
| 无扩展名 shim / `.cmd` / `.bat`                        | **不能**（shebang 与批处理 Node 都不解释，`EINVAL` 与 Node 版本无关） | ——                                               |

Windows 上 corepack 那三个垫片里**只有 `.ps1` 起得来**，于是「起得来」这一档挑出来的
永远是它：一次启动里十来条 `pnpm …`（`dev-launch` 的依赖同步、`check:all` 的每一格、
`ship` 的每一跳、`base-check` 复算的那条）就付十来次 PowerShell。而**包真身就摆在旁边**
—— corepack 的版本目录与 pnpm 自己的落地目录都带完整的 `node_modules/pnpm/`。

所以 `pnpmInvocation()` 的形态顺序改成三段，且第一段与平台**无关**
（POSIX 上只是少起一层进程，行为零改动）：

1. **包真身 JS 入口** —— `spawn(process.execPath, [<入口>, …])`，`shell: false` 恒定、
   不需要宿主、不需要为 win32 开第二条代码路径。判据是 `pnpmJsEntry()`：
   入口**从包的 `bin` 字段读**（不猜文件名）；`bin` 指向原生二进制时（pnpm 11+ 把
   `pnpm` 写成 `{ "pnpm": "pnpm" }`，那个文件是 MZ / ELF）改用 Corepack 对 pnpm ≥ 11
   写死的 `bin/pnpm.mjs`。落点的两种形状都接（`<落点>/node_modules/pnpm/` 与
   落点自己就是包）—— 后者正是 `corepack enable` 之后 PATH 上那一格的形状。
2. **直接可执行**（§2.1.1 的候选表，`.ps1` 除外）。
3. **`.ps1` 经宿主** —— 前两段都拿不到形态时的出口。

**同一条判断对仓里装的其它 CLI 也有一个入口**：
`scripts/ci/ci-run-tool.mjs <垫片名> [参数…]` —— 它问的是「`.bin/<名字>` 这一跳实际跑的是
哪份文件」，答完直接 `spawn(process.execPath, [入口, …])`，第三段那层宿主根本不出现。
⚠️ **它按名字问、不按依赖名问**，这一条不是洁癖而是本仓的事实：`typescript` 是别名
`npm:@typescript/typescript6@6.0.2`（`bin` 键 `tsc6`），而 `tsc` 这个名字归
`@typescript/native`（7.0.2，自报名恰恰是 `typescript`）—— 按依赖名正推两条路都拿不到
入口，而「拿不到就取 `bin` 的第一个键」那个自然兜底会把 `tsc` 安静地跑成另一份。
读数、两层解析（pnpm 写在垫片末尾的 `# cmd-shim-target=` 声明优先，回落读 `.cmd` / sh
里那条相对路径）与回归判据都在 `scripts/lib/package-bin-entry.mjs` 的 `resolveBinEntryByName`
上方与 `tests/spawn-shell-scan.test.ts`。`.cnb.yml` 的 `类型检查` / `lib Node-only 声明`
两格用的就是它（那两格过去直接写 `node_modules/.bin/…`，被外壳回退成经 PowerShell 起）。

⚠️ **这一簇必须住在一个文件里**，别把它拆成 `pnpm-js-entry.ts` 那种"更清爽"的形态：
`executable-resolve.ts` 在 `tests/esm-cross-host-imports.test.ts` 的跨宿主清单里
（`shell.mjs` 静态 import 它），而那条链要求**每个节点都是叶子**（只 import 同批清单内
的模块）。判"这份文件能不能被 node 起"的唯一实现是那边的 `executableKind()`，所以拆出去
的那一半必然要回 import 它 —— 要么成静态依赖环（环上按声明顺序取值，`executableKind()`
可能在第一次被调用时仍是未初始化绑定），要么那份模块不是叶子、**整条链在加载阶段就
`ERR_MODULE_NOT_FOUND`**。后者实测过：`shell.mjs` 拷进临时仓库的那些用例（`check-reformat-only`
/ `dependency-audit` / `linux-env-bootstrap`）加两份真加载用例，4 个文件 20 条一起红，而
报错读起来跟本判据毫无关系。文件长度这一侧由 R5 那 900 行顶着 —— 要挤出空间就压注释，
不要把判据搬出去。

`viaHost` 的语义跟着收口：判据是「**真正要 spawn 的那个文件是不是宿主**」，
不是「它等不等于 `candidate`」。走 JS 入口时 `command` 是 `process.execPath`、
`candidate` 是落点目录，两者本来就不相等 —— 用旧式子会把它读成「经宿主」，
而 `runPnpmSync` 里那道 PS 参数切分防线（`hostUnsafeArgs`）正是按这个布尔值决定
要不要拦 `--x=…:…`。**同一个布尔值既当排障读数又当防线开关，判据错一次就两处一起错。**

自检（§2.1.4）与流水线第一步的工具链自证（`scripts/ci/ci-toolchain-pnpm.mjs` 的
`findPnpm()`）都跟同一条顺序。后者刻意不 import 仓库内模块（它要能在「Node 模块链
还没被证明可用」的机器上给出可读输出），所以这是**同一件事的两份实现** ——
<<<<<<< Updated upstream
一致性由 `tests/ci-toolchain/browser-install-command-and-entry.test.ts`（`findPnpm` 一致性对账落点）的一组对账用例钉着，两处都钉：
=======

一致性由 `tests/ci-toolchain/browser-install-command-and-entry.test.ts`（原 `tests/ci-toolchain/`（原 `ci-toolchain-selfcheck` 单文件已拆分） 拆分后落点）的一组对账用例钉着，两处都钉：

> > > > > > > Stashed changes
> > > > > > > 垫片与包真身并存时选中前者，以及 `bin` 指向原生二进制时改用 `bin/pnpm.mjs`。

> 现场代价的量级（同一台 Windows 开发机、同一份检出）：`pnpmInvocation()` 走 `.ps1`
> 时单次 0.6~3s（corepack shim 起 node 再起 pnpm，外加一次 PowerShell 冷启动）；
> 走 JS 入口时是一条 `node <入口>`，与 POSIX 上同一个量级。启动链路里这条路径被
> 调用 4~6 次（§2.1 结尾的「一次启动只探一次」那段也是为同一件事减了一次）。

### 2.2 完整依赖预检（壳窗口出现后）

按顺序执行，任一失败立即终止并展示日志尾部：

1. **残留编排器清理**：按进程环境块的 `COMFYAPP_SHELL_OWNED=1` 认出上一次运行遗留的编排器并回收（壳被硬杀时 job 与进程组都可能落空，它会原地占着端口，表现是「双击没反应」）。**壳本身**不在这里清理：同一检出的二次双击由壳自己的单实例判定拦下（只把已有窗口唤到前台）。
2. **端口清理**：杀掉**本检出端口族**的监听进程——族 = `Get-AppPort` 的解析端口
   `[COMFYAPP_PORT, +1, +2]`（端口缺省时为路径推导值，静态兜底 3100 只是该族的一个
   特例，**不要写成写死的 3100/3101/3102**：那会在推导端口上留下残留实例，新实例
   被挤到 +1 后浏览器连着旧代码）。
   **同一个进程里已经查过的端口族不重复查**：壳自编排链路里，
   壳起编排器之前刚判过同一族（见 §1.7），编排器接手后再走一遍这条判据链
   （每个端口一次 netstat 快照 + 一次批量 CIM 查命令行）买不到新事实。
   放行的前提是「编排器由壳起 + prebuilt 形态」两个条件同时成立，
   两者任一不成立就照常查。
3. **缓存指纹**：next.config/tsconfig/package.json/lockfile 指纹变化才清 .next。
4. **pnpm 版本一致性检查**：比对 `package.json` 的 `packageManager` 声明版本与
   `probePnpm()` 报告的实际版本。一致则跳过；不一致时按同一版本号
   `corepack prepare pnpm@<期望版本> --activate` 对齐（需联网一次），**并用同一条
   探测复核**（不看 prepare 的退出码，见 §2.1.3），成功 OK；不一致仍持续时只 WARN
   并透出到启动页（复用 stale_shell 字段，不阻断启动），提示里的版本号取自
   `package.json`（不再有 `<期望版本>` 占位符）。
   > 本步与 §2.1 门禁共用 `corepack.mjs` 的探测与重建（规范 §9.5「一份逻辑两端复用」）：
   > 探测失败**不在这里二次解释** —— 门禁已给过「不可用 + 怎么修」，这里不再叠一句。
   > 若已先经过 §2.1 门禁，此处通常到不了该分支。

> **本步不再真的再问一次 pnpm**：`probePnpm()` 带进程内记忆化
> （`probeMemo`，键 = 平台 + root + PATH），上面 §2.1 门禁刚问过的结论直接复用。
> 此前两步各 `spawnSync` 一次 `pnpm -v`，Windows 上 corepack shim 冷启要经 node
> 中转到 pnpm，**白付 1~3s**（实测日志：「端口检查」到「pnpm 版本匹配」空 2.77s）。
> 唯一能让结论作废的动作是 `preparePnpm()`（它换的就是 pnpm 的激活版本），
> 由它在 spawn **之前**调 `clearPnpmProbeCache()` —— 否则对齐后的复核会拿到
> 「准备之前」的结论。新增任何「问 pnpm 版本」的步骤都走 `probePnpm()`，不要
> 自己 `spawnSync`。

5. **node_modules 健康检查 + 补装（编排器侧）**：`.modules.yaml` 与 `.bin/next` 缺失，
   或关键依赖目录（`typescript`、`@typescript/native`、`next`）**存在但为空**
   （pnpm 策略拒装/中断安装的典型残留——空目录会让 tsc 垫片找不到入口），即视为残缺。
   直接 `pnpm dev` / 双击入口的判据与动作收在 `scripts/dev-launcher.mjs` 的
   `runToolchainGate()` + `syncDependencies()`（配合 `launcher-core/worktree.mjs`）：
   - 门禁只回答「装没装」；**补装与否由 lockfile 漂移决定**
     （`lockfileDrift()` 比对 `node_modules/.pnpm/lock.yaml` 与仓库 `pnpm-lock.yaml`）。
     「装了」与「装的是不是当前 lockfile」是两件事：只看前者会让「拉了更新没重装」
     被当成「已就绪」跳过，而报错落在业务模块解析失败上（看不出是依赖问题）。
   - **漂移判据是「实质差异」，不是字节相等**：两份 lockfile 必然不同形（少 YAML
     文档头 `---`、`settings:` 段位置不同；实测干净安装后 12300 / 12142 行、首行就不同），
     哈希比对会让每次启动都判成漂移并重装一遍。判据用
     `scripts/lockfile/lock-diff.mjs` 的 `diffLockfiles()/isEmptyDiff()`（与质量门禁、
     `diff-cli.mjs` 同源），注释 / 空行 / 条目顺序不算差异。
   - 补装走 `pnpmInvocation(["install"])`（形态判据的唯一出口，§2.1.6），
     **复核走 `verifyInstall()`**（`.modules.yaml` + 关键依赖目录 + 安装时 lockfile 与
     仓库 lockfile 实质一致）—— 不看退出码（§9.2 第 4 条：`drizzle-kit push` 的
     「报错 + exit 0 + 留空库」是同一族的坑）。复核不通过即非零退出 + 可行动提示。
   - lockfile 一致时**不再无条件跑 install**（正常路径上那是一次纯等待）。

> 差异明细复用 `scripts/lockfile/diff-cli.mjs` 同一条判据，逐项打印。
> 日志：`log/current/launcher/pnpm-install-stdout/stderr.log`（.ps1 侧）。
> 判空注意：顶层关键依赖在 pnpm 下是指向 `.pnpm` store 的 **junction/symlink**。
> 不能直接用 `Get-ChildItem -LiteralPath` 枚举判空——pwsh 对 reparse point 的
> 枚举跨版本不一致，健康安装也可能被误判为空（假阳性 、 启动中断，见）。
> 正确做法：先用 `Resolve-Path` 解析出链接目标的真实绝对路径，再对真实目录用
> .NET `[System.IO.Directory]::EnumerateFileSystemEntries` 判非空（Win32 层透明跟随，
> 稳定）。已由 `Get-BrokenKeyDeps` 落地。
> 返回语义注意：`Get-BrokenKeyDeps` 必须 `return $broken`，不能写成 `return ,$broken`
> （unary comma 防展开）。后者在依赖健康、`$broken` 为空数组时会把「一个空数组」
> 当作单对象输出，调用方 `@(Get-BrokenKeyDeps)` 收集成 `.Count=1` 的空子数组，健康
> 环境也会被判残缺、反复 `pnpm install` 却 “Already up to date” 无法自愈（见 §5 对应行）。

6. **依赖漂移差异定位**：判定「依赖与 lockfile 不一致」只回答了一半问题——
   用户接着要问的是「哪儿不一致」。启动链路与质量门禁统一调用
   `scripts/lockfile/diff-cli.mjs`（内核 `scripts/lockfile/lock-diff.mjs`），把两份 lockfile
   分段比对后**逐项打印**：顶层配置（`settings` / `overrides`）、各 importer 的直接依赖
   （新增 / 删除 / `specifier` 或解析版本变更）、以及 `packages` / `snapshots` 的条目增删。
   只依赖 Node 内置能力，不引第三方 YAML 解析器（standalone 产物里也不带）。
   > 判据仍是 `node_modules\.pnpm\lock.yaml` 与仓库根 `pnpm-lock.yaml` 的内容差异，
   > 差异定位只是把「为什么不一致」讲清楚，不改变谁触发重装。
   > 两份 lockfile 的正文段必须用 `splitTopSections` 统一处理：仓库 lockfile 头部含一段
   > pnpm 自举（bundled CLI）内容与正文同形，整体拿去比对会被误判成「重复段落」。
7. **壳时效提醒**：app.exe 的**壳输入内容指纹**（`src-tauri/tauri.conf.json` /
   `build.rs` / `src/` / `splash-assets/` / `icons/`，唯一实现在
   `scripts/launcher-core/shell-inputs.mjs`）与编出这只壳时的指纹不一致时，
   WARN 提醒重编（`cd src-tauri; cargo build --release --features custom-protocol`）。
   指纹戳记（`.comfy-shell-inputs.json`，与 exe 同目录、`target/` 下不入库）由
   `scripts/build/shell-input-stamp.mjs` 在编壳成功后写入（`build-tauri-release.ps1`
   / `build-standalone.ps1` / `build-all.ps1` 三处收尾步）；从 nightly 取回的壳由
   `fetch-daily-shell.mjs` 按构建信息附件里的 `inputs_hash` 写入。**没有戳记**（手动
   `cargo build`、功能上线前的旧 nightly 包）或**戳记描述的已不是这只 exe**（exe 的
   mtime/size 对不上）时退回 mtime 比较 —— 降级而不是失效。
   为什么不用 mtime 做判据：`touch` 一个没改过的文件、`git checkout` 换回旧版本、
   同一秒内的等长改写，时间戳都会给出与事实相反的结论；判据只认内容摘要。
   窗口配置与启动页是编译期内嵌的，只改源码不重编壳 = 跑旧逻辑（黑屏问题的
   直接来源）。
   **可选 feature `devtools`**：要让桌面包能开 webview 开发者工具（顶栏「开发者工具」
   / `⌘/Ctrl+Shift+I` / `F12`）时，命令补成
   `--features custom-protocol,devtools`。日常发布流程**不带**它 —— 带了等于发布壳
   自带调试能力，且前端菜单项会多出一个入口（判据是壳编译期有没有这个 feature，
   见 `devtools_available` 命令）。之所以能靠 feature 而不是 `debug_assertions` 分
   debug / release：这条路径**一律是 release 构建**（`custom-protocol` 那条），后者恒为 false。
8. **数据库 schema 同步（Drizzle）**：启动时**后台**跑（`spawnSchemaSync` →
   `scripts/db/db-sync.mjs` → `db-schema-state.mjs` 的 `ensureSchemaCurrent`），
   **不阻塞启动**；指纹一致时毫秒级通过，不一致时自动同步，且**只自动应用
   「建表 / 建索引 / 加列」**，含丢数据语句的一律交人工（见 §9.1）。改用
   Drizzle 后不再有「运行时必须重新 prisma generate 一个庞大 client + DLL 被锁」
   的步骤；改了 schema 后直接启动即可生效，**不需要记得跑 `pnpm db:push`**，
   进度与结果在底部状态栏可读（同步中 / 已同步请刷新 / 需人工同步）。失败仅
   WARN（不阻断启动）。

   > 本节此前写的是「依赖预检后执行 `pnpm exec drizzle-kit push` … 失败仅 WARN，
   > 日志：`log/current/launcher/drizzle-push-stdout/stderr.log`」——那是 `.ps1` 启动链的
   > 行为，`dev-launcher.mjs` 从未实现过（它只探哨兵表 `task`），已按实际改口径。

### 2.3 存储根预检（产物根可配置，FR-TM-06）

产物根从默认 `<appRoot>/generated` 扩展为可配置本机目录或已挂载 NAS 路径，URL 前缀
`/api/generated/...` 与既有子层布局不变。**解析与预检只有一份实现**：
`scripts/launcher-core/storage-root.mjs` —— Next / 执行器宿主经
`src/lib/media/output-paths.ts` 的 `generatedRoot()` / `generatedPreviousRoots()` 取根，
启动编排经 `scripts/launcher-core/preflight.mjs` 的 `checkStorageRoot()` 调
`runStoragePreflight()`，两边共用同一优先级：`COMFYAPP_GENERATED_ROOT` >
`<appRoot>/data/storage.json`（`root` / `previousRoots`）> 默认 `<appRoot>/generated`；
相对路径一律按 `appRoot` 解析。`comfyapp://` 协议处理脚本
（`scripts/devtools/comfyapp-open-folder.ps1`）同样读取该配置并接受主根与 `previousRoots`。

**根校验与只读回退**：

- 初始化标记为根目录下的 `.comfyapp-storage.json`（`kind: "comfyapp-storage"`、`version: 1`）。
  默认根缺失或历史已有产物但尚无标记时，预检自动补标记；显式配置/迁移的目标根必须是
  空目录或带合法标记的目录，**拒绝直接写入任意非空未标记目录**。
- 新写只落主根；`artifactDiskPath()` 在主根找不到文件时按 `previousRoots` 只读回退，
  `/api/generated/[...path]` 也走同一映射，因此换根后历史地址仍可读旧产物；越界地址仍返回
  `null`。产物落盘走同目录临时文件 + 原子 rename（`atomicWriteFile` / `atomicCopyFile`）。
- 切换根用 `pnpm storage:migrate --root <新根> [--from <旧根>]`：copy → 逐文件 sha256/size
  校验 → 原子写 `data/storage.json`（把旧根记入 `previousRoots`）→ 保留旧根只读。
  中断时配置不切换，重跑按迁移记录继续/修复并最终校验通过；配置已经切过时为幂等空转。
  新根初始化可用 `pnpm storage:init <目录>`（两侧同形；薄壳入口已收敛到 pnpm 命令）。
- SQLite 与 `data/` 仍留在本机，不随产物根迁到共享存储；不内置 NAS 协议客户端或云同步。
  启动预检与迁移目标校验都要求存储根与 `<appRoot>/data/`、`DATABASE_URL`（SQLite 文件）路径不相交，
  且 `DATABASE_URL` 不得是 UNC / 网络共享路径；迁移目标也不能与当前主根相互包含。

**启动预检项**（`runStartupGates` 在起服务前调用；失败即写启动页并退 1）：

| 检查                                                                        | 失败处理                                              | 告警 / 通过                                                        |
| --------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------ |
| 解析存储根（配置损坏且无 env 恢复出口）                                     | 阻断，文案含配置路径与 `COMFYAPP_GENERATED_ROOT` 出口 | 有 env 覆盖时按 env 运行并念配置告警                               |
| 显式配置根存在且为目录（挂载失联 / 未挂载）                                 | 阻断；**不静默回退本机默认根**                        | —                                                                  |
| 初始化标记存在且合法（默认根按上自动初始化，历史默认根允许补标记）          | 阻断（未初始化 / 标记无效）                           | —                                                                  |
| 存储根与 `data/`、`DATABASE_URL` 路径不相交；`DATABASE_URL` 非 UNC 网络路径 | 阻断（SQLite / `data/` 必须留在本机本地盘）           | —                                                                  |
| 同目录临时文件写 + `fsync` + rename + 回读 + 清理                           | 阻断（不可写 / fsync 失败 / 原子 rename 不可用）      | 目录 `fsync` 仅 POSIX 尽力，Windows EPERM 不算失败；探针清理不残留 |
| 剩余空间（`statfs` 可用时）                                                 | 低于 512 MiB 阻断                                     | 低于 2 GiB 记 WARN；读数失败显式记 WARN（不吞掉）                  |

所有阻断文案都包含**当前存储根**与**手动恢复出口**（设置 `COMFYAPP_GENERATED_ROOT=<可写本机目录>`
后重启，或修复 `data/storage.json` 的 `root` / `previousRoots`）。预检通过后编排日志记一行
`存储根预检通过：<根>`；回归判据见 `tests/storage-root.test.ts`、`src/lib/media/output-paths.test.ts`
与 `tests/artifact-layout-single-source.test.ts` 的跨语言配对。

## 3. 进程树管理规范

### 3.1 跨平台入口：`src/lib/process/kill-process-tree.ts`（Node 侧唯一收口）

Node 侧**只允许经 `killProcessTree()` / `killProcessTreeSync()` 回收进程树**，
不要在各服务生命周期里自己写 `taskkill` / `process.kill`——历史实现正是各写一遍，
且 POSIX 分支只剩 `child.kill("SIGTERM")` 单杀 leader，实测给一个含 3 个子进程的
shell 发 SIGTERM 后 3 个子进程全部残留（PPID=1，占端口、锁日志文件），
正是硬规则 3 明令禁止的形态。平台判据收在该模块一处：

| 平台    | 机制                                                | 说明                                                                                                                                                                                                                                                                                                                                                                                          |
| ------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows | `taskkill /PID <pid> /T /F`                         | 硬规则 3 的原始要求；`/F` 走 TerminateProcess，被杀进程没有清理机会（这也是 bound / keepAlive 只能在「拉起时」决定的原因）                                                                                                                                                                                                                                                                    |
| POSIX   | 读目标 PGID 后 `process.kill(-pgid, SIG)`（进程组） | **组长归属由 OS 回答**（`ps -o pgid= -p <pid>`），不由调用方按 `detached` 布尔值猜——经 `sh -c` / `pnpm exec` 中转后 leader 往往不是组长，`kill(-pid)` 会 ESRCH 静默落回单杀（实测 `pnpm dev` 留下 5 个孤儿）。另设**防自杀判据**：目标 PGID 等于调用者自身 PGID 时（bound 模式子进程与调用者同组）禁止走组路径，只单杀 leader，否则信号会打向应用自己的进程组。拿不到 PGID 时也退化为单杀兜底 |

只用 Node 内建能力：`lsof`、`pstree` 在很多发行版默认不装，依赖它们等于把
「回收失败」变成静默失败（探测链路另有 `proc-detect.ts` 的同类约束）。
回收结果由调用方**探测确认**收口（各服务生命周期自己那份），本模块不抛错。

**「派发」与「等到结束」是两件事（`wait` 选项）**：Windows 上 taskkill 是独立进程，
默认只派发（服务生命周期随后自行探测确认）；但**派发完就退出的调用方必须传
`wait: true`** —— 父进程紧接着 `process.exit()` 会把还没跑起来的 taskkill 一起带走，
现象是**打印了命令、退出码 0、目标进程却还在**（实测：不等时目标存活，等 3 秒后消失）。
命令行入口 `scripts/reap-process.mjs` 正是这种形态，因此它显式等待，并把回收命令的
退出码写进 `via`（宿主日志据此能看出这一刀落没落）。`spawn` 会同步抛错的情形
（命令不是可执行映像 / 取不到命令名）一并收成 `ok: false`，不让「回收失败不抛错」
这条承诺在实现里破口。

回归测试：`src/lib/process/kill-process-tree.test.ts` —— **真起多进程树、杀完数残留**，
而不是断言 `via` 字符串（只查命令构造正是让「按 detached 猜组长」漏过去的原因）。
覆盖：detached 进程组整树 0 残留、与调用者同组时禁走组路径（防自杀）、
`detached` 标记与实际组不一致、单杀兜底、目标已退出的返回语义；
Windows 分支只在 win32 上断言命令构造。
命令行入口另有**端到端**用例（`tests/cross-platform-launcher.test.ts`，Windows 上真起
一个长命进程 → 真跑 `node scripts/reap-process.mjs <pid> --force` → 核实目标**真的没了**）：
「打印了命令」不等于「杀掉了」，而这条兜底恰恰曾经停在前者。
POSIX 端口探测回归：`src/lib/comfyui/proc-detect.test.ts`（`/proc/net/tcp` 解析、
真起监听 socket 的 fd 交集、失败路径返回 null）。

### 3.2 编排器入口（`dev-launcher.ps1` / 壳 / Build-Guard.ps1）

> 编排的**唯一实现**是 `scripts/dev-launcher.mjs`（§3.3）。Windows 侧只保留
> 「怎么被拉起」这一层入口，`taskkill` 之类的平台命令一律不在入口里。

- `scripts/dev-launcher.ps1` 是**薄入口**：定位项目根 → `node scripts/dev-launcher.mjs`
  → 透传退出码。它不再自己拼任何平台命令（长度判据有回归测试守着，见
  `tests/cross-platform-launcher.test.ts`）。
- `scripts/entry-common.ps1` 的 `Get-ProjectRoot` 判据是 `scripts/dev-launcher.mjs`
  （编排器的唯一实现），**不是** `.ps1` —— 判据绑在入口形态上，换入口时就会
  静默失效一次（本仓库已经栽过一回，见 §9.3 的 `looks_like_project_root`）。
- **桌面壳进程树由编排器回收**（壳退出 → 编排器收到 `exit` → `shutdown()` 整树回收）。
  原先入口侧还有两条兜底（回收残留壳 + `tauri-shell.pid` 监控线程），它们随 Python
  启动器一起删除 —— 编排器现在**就是壳的子进程**，「宿主退出 → 整棵树回收」这条链
  没有中断点，不再需要「谁替谁补刀」的中间人。
- **Job Object 归壳**（`shell_launch::attach_kill_on_close_job` 内联实现，唯一出处）：
  句柄**故意不关**，壳一死 job 就关、OS 当场终止
  整棵树；这是「壳被硬杀」时的兜底，正常路径仍走进程组 / `taskkill /T /F`
  的统一回收（`kill-process-tree`）。两者不冲突，也不再有第二套「看起来生效
  其实没生效」的机制。
- pnpm 已关闭 `verifyDepsBeforeRun`（见 §6）：任何 pnpm 命令都不会隐式
  补跑 install。dev server 运行期间不要手动跑 `pnpm install`
  （被活进程锁住的是运行时驱动那份原生件 `@libsql/win32-x64-msvc/index.node`，install 会
  EPERM 连锁；`better-sqlite3` 与运行时无关（§6.1； 已评估换 `node:sqlite`，结论与四件迁移条件同在那一节）。
  **这条现在有现场执行者，且两侧同一份判据**：`launcher-core/port-reap.mjs` 的
  `runningAppInstances(root)` 按**归属**回答「本检出的应用服务在不在跑」——会话锚点
  （`run/launcher-session.json` 心跳新鲜 + launcher PID 存活）或端口上的进程命令行命中
  本检出的 `dev.mjs` / `start.mjs`。两个消费点：① 编排器补装路径
  （`launcher-core/downstream.mjs` 的 `syncDependencies`）**在决定要装之前**问一句，
  判到在跑就不装、报出 PID 与出口 —— 顺序是这条判据存在的理由：主流程里
  `reconcilePort` 排在补装**之后**，而更早的 `reapStaleSession` 在「上一位 launcher
  还活着」时刻意什么都不做；② 人不经过编排器直接装的那条路走
  `scripts/devtools/deps-install-guard.mjs`（`pnpm deps:guard`，Windows 双击
  `tools/start/sync-lint.ps1` 在 `pnpm install` 之前调它，判到即停）。
  刻意**不**按「端口有没有人监听」判：隔壁检出占着同一端口并不会锁本检出的
  `node_modules`，那样会在多检出并行下天天误拦（这也是 `sync-lint.ps1` 原先那份
  自带端口探测的问题——它既判不出归属，又只是警告完照样装）。回归测试见
  `tests/dev-launcher-dependency-sync.test.ts`（含「拦截必须排在 install 之前」那条
  源头形状断言）。

### 3.3 跨平台启动编排器（`scripts/dev-launcher.mjs`）

`dev-launcher.mjs` 是**全平台唯一实现**（Windows 也走它）。历史形态是「Windows
一份 `.ps1`、POSIX 一份 `.mjs`」，两套各自演进 → 平台间行为不一致，且只能靠
「记得同步另一侧」维持，而漏同步是静默的（`dev` 一侧长期没走端口契约就是这么
来的；上一版 `.ps1` 有 1324 行 / 19 处 Windows 专属调用：`taskkill` /
`Get-CimInstance` / Job Object / `cmd.exe`——那份文件已不入库，形态对比转 `git log`）。

编排的 90% 本就与平台无关，现在按职责分成三层，**每层只有一个出处**：

| 层         | 文件                                                                              | 内容                                                                      |
| ---------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 编排       | `scripts/dev-launcher.mjs`                                                        | 主流程的顺序与状态串联、常驻循环、收尾定性（**不摸 `process.platform`**） |
| 编排分段   | `scripts/launcher-core/{startup-gates,shell-stage,dev-boot,ready-wait}.mjs`       | 主流程按阶段拆出的四段：预检桥段 / 桌面壳阶段 / 起服务桥段 / 就绪等待     |
| 编排件     | `scripts/launcher-core/**` 其余                                                   | 端口、缓存指纹、进度快照、会话锚点、壳产物名、日志布局、执行器模式判据    |
| 平台机制   | `scripts/launcher-core/{procs,shell}.mjs`                                         | 进程与端口探测、进程组拉起、可执行文件解析                                |
| 进程树回收 | `src/lib/process/kill-process-tree.ts`（`scripts/reap-process.mjs` 为命令行入口） | Windows `taskkill /T /F`；POSIX 读 PGID 后发组信号                        |

> **编排分段为什么拆**：`dev-launcher.mjs` 一度 953 行、其中 `run()` 一个函数约 490 行
> （「预检 → 端口 → 缓存 → 起服务 → 起壳 → 等就绪 → 常驻」全在一个函数体里），
> 撞在基础设施层文件长度硬闸（`scripts/gates/check-infra-file-size.cjs`，§12.6 R5 姊妹档）上。
> 拆法是**按阶段提函数**：四段各自成模块、依赖靠 `ctx` 注入（回引主文件会成环，
> 复制模块级状态等于「两处各记一半子进程」—— 少收的那半正是残留进程）。
> 拆完两侧都回到各自硬闸之内（文件长度那条上面已点名，函数长度是
> `scripts/gates/check-function-length.cjs`）；拆完具体多少行不在这里记账——那两个数随每次
> 改动漂开，而会失败的从来是闸门，不是这句描述。
> 每一段都以「产出什么」为边界，顺序仍由主文件那一层定（0~2 → 3 → 4 → 5~8 → 9 → 10 → 11）；
> **内部顺序是契约**：换库（`applyPendingRestoreAtBoot`）必须排在起任何开库的东西之前
> （§9.1），端口族回收必须每次都跑（§1.7）—— 两条都有回归判据钉着（`db-backup-wiring` /
> `dev-launcher-port-reclaim`）。

> **Windows Job Object 的实现只有一处**：编排器（node）是壳的子进程，若**壳被硬杀**
> （任务管理器 / 崩溃），它拉起的 `node → pnpm → next` 会残留成孤儿（占端口、锁日志）。
> OS 级兜底是一个 `KILL_ON_JOB_CLOSE` 的 Job Object：最后一个句柄关闭 → 当场终止整棵树。
> **句柄归壳持有**（`shell_launch::attach_kill_on_close_job` 内联实现，用 `windows` crate，
> 故意不 `CloseHandle`）——壳一死 OS 关掉句柄即触发。 前经外部脚本 `scripts/win_job.py`
> 把句柄交给编排器持有的模型，在 「壳是顶」下兜不住「壳被硬杀、node 还活着」，已废弃删除。
> 挂不上只记 WARN，退回进程组 / `taskkill /T /F` 的统一回收（`kill-process-tree`）。
> POSIX 侧无 Job Object，靠 `run/launcher-session.json` + 心跳 + 杀进程组兜底（见上表）。

各环节的取值来源仍是**同一事实源**，只是不再有「第二份实现」：

| 环节       | 出处                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 端口       | `scripts/app-port.mjs` 的 `resolveAppPort`（绝不在这里重算）                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 缓存指纹   | `launcher-core/worktree.mjs` 的 `configFingerprint()`（sha256 逐文件）                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| dev server | `spawnInGroup(pnpm, ["dev","-p",N,"-H",…])` —— POSIX 自建进程组                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 回收       | `killProcessTree`（Windows `taskkill /PID /T /F`；POSIX 杀进程组）                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 孤儿线索   | `run/launcher-session.json` + `run/launcher-heartbeat.txt`                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 进度快照   | `run/launch-status.json`（字段口径见 §9.3）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 耗时时间线 | `launcher-core/timeline.mjs`：逐阶段 span（预检 、 依赖对齐 、 备份恢复 、 端口 、 桌面壳 、 缓存 、 服务拉起 、 执行器宿主 、 后台建表 、 等待端口应答 、 等待健康检查—— 把原「等待就绪」整格拆成两段：首跳拿到任意 HTTP 应答前记端口应答，之后到 `、api、health` 200 记健康检查，装着首次按需编译 、 建表 503 等待 、 陈旧路由 404 重试与轮询间隔），**一份读数三处出口** —— `launch-status.json` 与 `run.json` 的 `timings` 字段、`dev-launcher.log` 的「启动耗时分解」行（成功 / 超时 / 失败路径都打）；合计取墙钟，并行段不求和 |
| 结束原因   | `run/app-service-exit.json`（见 §5 那一行）——**写在回收之前**，且**启动时不清**（清了恢复后就读不到）。写入方两处：启动编排（dev / prebuilt，`scripts/app-service-exit.mjs`）与**桌面壳**（standalone sidecar 档，`shell_launch::write_sidecar_exit_record`，写在 `CommandEvent::Terminated` 那一支里）。**读回的通道有两条，按「此刻谁还活着」选**：断开那一刻服务已经不在了 → 走壳的 IPC（`get_app_service_exit` → `shell_launch::read_app_service_exit`）；服务恢复应答之后 → 走 `GET /api/dev/last-exit`                         |

**增量决策：不在 Rust / Python 里重写平台判据。** 壳的 sidecar 回收（`kill_sidecar`）
与**壳自编排的编排器回收（`shell_launch::reap` / `reap_pid`，§1.5）**都转交
`scripts/reap-process.mjs`：Rust 里再写一套 `taskkill` 分支，就是
「各写各的、POSIX 上退化成单杀」那条老路的翻版。

> **「正在退出的宿主」用 `--detach`**：壳的 `Exit` 事件只剩几十毫秒，
> 而默认的 `wait: true` 要等 `taskkill` 跑完。`node scripts/reap-process.mjs <pid>
> --force --detach` 改为派发即返回——命令已经落地，宿主随后退出不会把它带走。
> 其余场景保持等待（退出码能写进日志，落没落可核对）。

> **Job Object 的持有者只有一个：壳**（`shell_launch::attach_kill_on_close_job`，
> 句柄故意不关，壳一死 job 就关）。老链路里那个「句柄复制进编排器、由编排器决定
> 生死」的形态已随 Python 启动器删除 —— 编排器现在是壳的孩子，壳就是那个
> 「死了一起走」的锚点，不需要再复制句柄。

**进程组是本方案的地基，不是优化项**。POSIX 上没有 Job Object，而
`spawn` 默认让子进程与编排器**同组**：此时 §3.1 的防自杀判据会禁用组路径，
回收退化成单杀 leader，其下的 `pnpm` / `next` / `turbopack worker` 全部残留。
实测（本机）对照：

```
编排器起来后的真实进程树（与 §3.1 记录的历史形态一致）：
  PID 23201  PGID 23199  node scripts/dev-launcher.mjs
  PID 23246  PGID 23210  pnpm exec next dev --turbopack -p 3311
  PID 23273  PGID 23210  node .../next/dist/bin/next dev
  PID 23290  PGID 23210  next-server

旧做法（单杀 leader）：残留 2 个进程（PPID=1），继续占着端口
spawnInGroup（自建进程组）+ 整组回收：残留 0，端口立即释放
```

**会话锚点为什么是「心跳 + PID」两条**（`run/launcher-session.json`、
`run/launcher-heartbeat.txt`）：编排器被 SIGKILL 时没有任何清理机会，
下次启动必须能认出「上一次留下的孤儿」。只看 PID 会被**系统复用**骗过
（旧号可能已归某个无关进程，照着杀就是误伤）；只看心跳会把「卡死但活着」
的实例当成死的。两条都满足才算「上一位还活着」：

| 心跳          | PID  | 判定              | 动作                                                                        |
| ------------- | ---- | ----------------- | --------------------------------------------------------------------------- |
| 新鲜          | 存活 | 上一位在跑        | 不回收，提示端口占用（**不擅自杀**，可能属另一份检出，§1.4）                |
| 陈旧（> 30s） | 任意 | 上一位卡死 / 被杀 | `child_pids` 里还有活着的 → 按组回收并回报；一个都不活着 → 只清锚点、不回报 |
| 新鲜          | 已死 | 写完心跳即被收走  | 同上                                                                        |
| 不存在        | —    | 没有会话          | 无事发生                                                                    |

**「锚点残留」不等于「有孤儿」**：壳正常退出时用 `Child.kill()`（Windows 上是
`TerminateProcess`）收编排器，编排器收不到信号、没机会执行自己的清理 —— 它拉起的
整棵树早已被插件 `kill()` / Job Object 收干净，锚点却**必然**留下。因此回收前要再探
一次 `child_pids`：一个都不活着就只清锚点（**不打印**「回收上一次运行遗留的进程树」
—— 否则每次正常关窗后的启动都刷一条，而那些 PID 早已不存在，旧号被系统复用时还会
误伤无关进程）。壳那一侧也在 `shell_launch::reap()` 的 `kill()` 成功后顺手清掉锚点
（`clear_session_anchor`，见 §1.5），把这条必经的残留从源头去掉；壳被硬杀（只剩
Job Object 兜底）时锚点仍会留下，由上面这条探活接住。

**同一检出的编排器同时只允许一个（并发互斥）**：纯 dev 链路
（`pnpm dev` / `node scripts/dev-launcher.mjs`）没有壳那道命名互斥量，两个编排器
**同时**启动会各自通过孤儿回收与端口检查、各自 spawn dev server —— 后到者的 Next
静默顺延 +1，就绪探测却打原端口，命中先到者的服务，「就绪」结论被冒领。修法是
**会话锚点的原子占坑**：预检桥段的最后一步（依赖补装之后、起服务之前）用
`claimSession()` 以 `wx` 独占创建 `run/launcher-session.json`，先到者得；占不到且
`isSessionOwnerAlive` 判上一位还活着 ⇒ 报「已有实例在运行（PID …）」并退出；锚点在
但上一位已死 ⇒ 清坑重占一次。占坑即写锚点，所以**必须排在依赖补装之后** ——
补装前的「实例在跑」判据（`runningAppInstances` 的 session 支路）会把自己当成
已在跑的实例、误停补装。

**端口占用只回收自己的**：判据分两层，收在 `launcher-core/procs.mjs`
（`pidBelongsToRoot`）与 `launcher-core/orchestrator.mjs`（`usesExplicitPort` /
`portOwnershipVerdict`）里，本机平台机制由前者按平台实现（POSIX 读
`/proc/<pid>/cwd`；Windows 经 `Win32_Process` 的命令行）：

| 层                            | 判据                   | 说明                                                                                                                                          |
| ----------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 工作目录 / 命令行命中检出根 | `pidBelongsToRoot`     | 「该 PID 的命令行里有没有出现过本检出根路径」                                                                                                 |
| ② **应用服务自证**            | `portOwnershipVerdict` | 命令行跑的是本仓库的启动脚本（`scripts/dev.mjs` / `scripts/start.mjs`）或 `next dev` / `next start` CLI。**只在端口由编排器显式指定时才成立** |

**为什么需要第 ② 层**：第 ① 层回答不了「这个进程是不是本仓库的
应用服务」——`node_modules`、缓存路径、用户传进来的相对路径参数**都会**把检出根
带进命令行，于是「别的程序恰好从本检出目录启动」与「本检出上次留下的 dev server」
在旧判据下无法区分，而这两种情形的正确动作完全相反。第 ② 层加的是**形状判据**，
不依赖任何状态文件（`run/`、`log/` 里的锚点会就地重建或提前清掉，见上文会话锚点）。

**为什么第 ② 层只在「显式端口」上成立**：编排器一律用 `node scripts/dev.mjs -p <port>`
拉起 dev server（Next 不认 `COMFYAPP_PORT`，必须显式传； 起为直启形态，
此前是 `pnpm dev -p <port>`），所以**端口上服务只可能是编排器
起的、或用户/别的检出手工起的**；而缺省解析链上这两者**无法区分**——
另一份检出的 `.env` 恰好解析到同一个号码时，双方都会判定「端口是我该用的」。
因此 `usesExplicitPort()` 是第 ② 层的开关：缺省端口（`null` / 非正整数）一律退回
第 ① 层结论，**宁可放过一次残留，也不猜着杀别人的进程**。

两种情形必须分清：

- 属本检出的残留（上一次启动留下的实例，或显式端口上自证为本仓库应用服务的进程）
  → 回收整棵进程树后继续启动，用户无感；
- 判据不清或属别的检出 / 别的程序 → **清楚地告诉用户怎么办**（改 `.env` 的
  `COMFYAPP_PORT` 或关闭残留实例），绝不猜着杀。这是 §1.4 的直接推论，也是
  「本机 Windows 上突然起不来」最容易踩的一格 —— 误杀别人的服务比失败更难查。

回归测试与反向验证锚点：

| 用例                                                | 锁什么                                                                                                                                                                                                                                                                                                            | 反向验证（改回旧实现必失败）                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `tests/cross-platform-launcher.test.ts`             | 真起进程组、杀完数残留；会话锚点四种心跳/PID 组合；**回收前探活子进程**（全不在时只清锚点、不回报；还有活着的才真回收并回报）；缓存指纹清留判据；**`.ps1` 只剩入口**（不得含 `taskkill` / `Get-CimInstance` / Job Object，且 < 120 行）；编排器不摸 `process.platform`                                            | `spawnInGroup` 的 `detached` 改回 `false` → 进程组用例残留 > 0 |
| `tests/shell-self-launch.test.ts`（回收链组）       | 壳 `kill()` 成功后清掉会话锚点（`clear_session_anchor`），且只在成功那一支清；两份锚点路径与 `dev-launcher-session.mjs` 同源（漂开 = 壳清了个不存在的文件）                                                                                                                                                       | 去掉 `clear_session_anchor(project_root)` → 必失败             |
| `src/lib/process/kill-process-tree.windows.test.ts` | **Windows 分支真跑**：注入同名假 taskkill，断言 `taskkill /PID <pid> /T /F`、`/IM <name> /T /F` 真的被调起；空 target 不猜测性击杀；`wait: true` 等到命令结束并把退出码写进 `via`；命令起不来返回 `ok:false` 而不抛错（「参数真的发出去了」两条在 Windows 上跳过：假件只能是 `.cmd`，Node 不能直接 spawn 批处理） | `windowsKillArgs` 去掉 `/T` → 用例必失败                       |
| `tests/dev-launcher-downstream-exit.test.ts`        | 「下游先退出」四种成因的判决表与文案（`downstreamExitKind` / `describeDownstreamExit`），只认壳侧**正标记**                                                                                                                                                                                                       | 判决表退化成「壳退了就算放弃」 → 必失败                        |
| `tests/dev-launcher-port-reclaim.test.ts`           | 端口残留回收的两层判据：显式端口 + 应用服务自证才回收；缺省端口 / 只有检出根路径 / 命令行取不到一律不碰                                                                                                                                                                                                           | 去掉 `usesExplicitPort` 开关或去掉自证 → 必失败                |
| `tests/dist-artifact-hygiene.test.ts`               | `scripts/` 白名单**真删一次**：嵌套条目保留、未登记的新文件被剔；两侧清单集合相同；`RUNTIME_SCRIPTS` 覆盖 `dev-launcher.mjs` 的相对 import 闭包（新增内部分件漏登记即失败）                                                                                                                                       | 白名单改目录级放行、或从闭包里挑一个模块删掉登记 → 必失败      |
| `tests/command-echo.test.ts`                        | 命令行回显：格式化规则（引号 / 空参数 / 单行）、`COMFYAPP_ECHO_COMMANDS` 开关、以及 `shell.mjs` 三个执行出口真的接了回显（§4.4）                                                                                                                                                                                  | 删掉任一出入口的 `echoCommandLine(` → 必失败                   |

### 3.4 保活服务必须能逃出 Job Object（Windows，硬规则 3 的边界）

壳给编排器挂了 `KILL_ON_JOB_CLOSE` 的 Job Object（`shell_launch.rs` 的
`attach_kill_on_close_job`）：壳被硬杀时由 OS 兜底终止整棵树，不留孤儿。

代价是 **job 成员身份在进程创建时继承** —— 被保活的服务（`keepAlive` 的 ComfyUI）
即使经 powershell `Start-Process` 变成孤儿（树级 `taskkill /T` 已遍历不到它），
**仍在 job 里**：壳一退出、job 关闭，它当场终止，「应用退出后不关闭」名存实亡。

逃出去需要两半配合，缺一不可：

| 一半        | 在哪                                               | 做什么                                         |
| ----------- | -------------------------------------------------- | ---------------------------------------------- |
| 父 job 允许 | `shell_launch.rs` 的 `LimitFlags`                  | 加 `JOB_OBJECT_LIMIT_BREAKAWAY_OK`             |
| 创建时请求  | `src-tauri/src/detached_spawn.rs`（壳的 CLI 形态） | `CreateProcess` 带 `CREATE_BREAKAWAY_FROM_JOB` |

第二半只能由壳做：`child_process.spawn` 与 `Start-Process` 都传不了这个创建标志，
而服务是被 **Next server（Node）** 拉起的（Tauri 的命令面只有 webview 够得着，
服务端叫不到）。因此壳多一个入口：`app.exe --spawn-detached --cmd <exe> --arg … --out … --err …`
—— 带该标志启动时不做 GUI，只当一次中介就退出（`run()` 最前面分叉，见
`detached_spawn` 模块头）。壳把自身路径经 `COMFYAPP_SHELL_EXE` 发布给下游
（编排器 → dev server），`process-launch.ts` 的 Windows keepAlive 分支据此优先走它，
拿不到时（例 `pnpm tauri dev`：那时没有 job 要逃）退回 `Start-Process` 中介。

**与硬规则 3 的边界**：那条规则约束的是**回收**（一律经 `kill-process-tree` 的平台
判据，禁止各自 `taskkill` / 单杀）；这里恰恰要的是「不被调用方的树回收带走」，那正是
`keepAlive` 的语义。回收路径一字未改，脱离只发生在「拉起」这一步。判据见
`src-tauri/src/detached_spawn.rs` 的 4 条单测（参数表解析 / 字面量取值 / 缺值与未知
参数 / GUI 启动不受影响）。

### 3.5 硬规则 3 的两类成文例外（回收补刀 / 保活拉起）

硬规则 3 的字面是「Rust 壳侧起子进程只能用 `tauri-plugin-shell` 的 `CommandChild`」。
按那条字面执行，有两类**按定义就不能**经插件；本节给它们成文例外，并各自钉住唯一实现
与边界。除此之外，`src-tauri/src/**` 的生产路径上不应再出现
`std::process::Command::new` —— 要加第三处，先改本节并写清「为什么插件做不到」。

| 例外                                                         | 在哪                                                                                                                             | 为什么不能经插件                                                                                                                                                                    | 边界（不许扩）                                                                                                                                                                                           |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **回收补刀**：起 `node` 跑 `scripts/reap-process.mjs`        | `shell_launch::reap_command`（唯一实现）；调用点 `shell_launch::spawn_reaper`（编排器）与 `lib.rs::reap_process_tree`（sidecar） | 插件管的是**它自己拉起的** `CommandChild`；补刀要收的树（`node → pnpm → next → turbopack worker`，或 sidecar 之下那几层）不在插件句柄里，插件也没有「跑一个脚本并等它结束」这个能力 | 命令构造只许经 `reap_command`；平台判据仍只在 `kill-process-tree.ts` / `reap-process.mjs`，Rust 侧不写 `taskkill` / `kill`。两处调用点的差异只允许是 `extra_args`（编排器那一路多 `--detach`）与日志角色 |
| **保活拉起**：`app.exe --spawn-detached` 起 `keepAlive` 服务 | `src-tauri/src/detached_spawn.rs`（壳的 CLI 形态）                                                                               | 目标是**逃出**壳的 Job Object（`CREATE_BREAKAWAY_FROM_JOB`），而插件起的子进程会再挂进 job。机制与两半配合见 §3.4                                                                   | 只在 Windows keepAlive 分支、且 `COMFYAPP_SHELL_EXE` 在场时使用；回收仍按 pid 走 `kill-process-tree`，这里只管「起」                                                                                     |

判据：`shell_launch.rs` 的 `reap_command_shapes_node_invocation`（命令形状 + 「脚本不在场
⇒ 返回 `None`，由调用方按各自出口处理」），以及 §3.4 点名的 `detached_spawn.rs` 4 条单测。
