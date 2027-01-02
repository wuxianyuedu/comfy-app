#Requires -Version 5.1
<#
quality-gate.ps1 - Comfy-APP-T3 local quality gate (one-click, for non-devs)
===============================================================================
Runs the PR/CI hard quality gates as a repeatable one-click script, so non-devs
don't have to memorize a long chain of pnpm commands. Invoked by the root
tools/start/verify-quality.ps1. Any failing gate exits non-zero and is printed in red.

Usage:
  powershell -File scripts\gates\quality-gate.ps1                all three gates
  powershell -File scripts\gates\quality-gate.ps1 -Mode typecheck
  powershell -File scripts\gates\quality-gate.ps1 -Mode lint
  powershell -File scripts\gates\quality-gate.ps1 -Mode test
  powershell -File scripts\gates\quality-gate.ps1 -Mode all

Mode: typecheck | lint | format | test | dependencyAudit | depsFreshness | envContract | tsNocheckLedger | exemptionExpiry | storybook | bundleBudget | secretsHistory | rustCoverage | dailyAttendance | mirrorAttendance | executorHostStability | oxlintZeroRules | premerge | depsUnused | lintRecompute | all   (default all)

Note on `premerge`: it is registered with Run=$false, i.e. NOT part of `all`.
The platform squashes on merge (the local hook never sees that merge) and there
has been no CI fallback since ISSUE #623, so the three judges behind "my branch
is green, is master going to be green" can only run as one human action before
merging. Its entry is scripts\gates\premerge-check.mjs, which composes the existing
base-check batch (imported, not reimplemented) plus the two on-demand judges.
Exit codes are shared with those judges: 0 green / 1 something is red /
2 something did not run (never read as red). Run it explicitly: -Mode premerge

Extend / maintain - how to add a new gate:
  Each gate is one entry in the $Blocks list below:
      @{ Name="id"; Label="human text"; Cmd="pnpm"; Args=@("exec","...","..."); Run=$true }
  - Run=$true  -> included in the default 'all' run. Set $false for manual-only.
  - Cmd 只写命令本名（pnpm / npm / node）。Windows 侧按候选顺序 `<name>.cmd` → `<name>`
    解析第一个真存在的：pnpm/npm 是 .cmd 外壳，而 **node 是真 exe**（本机没有 node.cmd），
    无差别拼 .cmd 会让那条门禁连进程都不起却被读成通过 —— 见 ISSUE #1345 与 Invoke-Check。
    解析不到会打 `[skip] <档名>（没跑起来：命令没找到）` 并退 127，
    **绝不进 `[ok] ...（通过）`** —— 「没跑起来」与「跑了且通过」必须分两档（ISSUE #2506）。
  - New test files under the vitest include pattern are picked up automatically.
  - Known baseline failures live in KNOWN_FAILED_FILES; once fixed, delete the
    entry and it is enforced again.
#>
param(
  [ValidateSet("typecheck", "lint", "format", "test", "dependencyAudit", "depsFreshness", "envContract", "tsNocheckLedger", "exemptionExpiry", "storybook", "bundleBudget", "secretsHistory", "rustCoverage", "dailyAttendance", "mirrorAttendance", "executorHostStability", "oxlintZeroRules", "premerge", "depsUnused", "lintRecompute", "all")]
  [string]$Mode = "all"
)

$ErrorActionPreference = "Continue"

# Known baseline failures (pre-existing on master, unrelated to this change).
# Full vitest excludes them by default so one-click gives a trustworthy green.
# Remove an entry once it is fixed so it is enforced again.
#
# **清单的唯一来源是 scripts/gates/quality-gate-shared.mjs**（Node 侧同一门禁
# scripts/gates/quality-gate.mjs 也要读它）。此前它写在本文件里、由
# scripts/affected-tests/run-tests.ps1 用正则解析——那等于把另一门语言的源码当数据源，
# 改一次写法就会让解析静默返回空数组（排除项悄悄失效，红/绿不再可归因）。
# 解析失败时**降级为不排除**并显式 WARN，不再假装清单为空是正常情况。
function Get-KnownFailedFilesFromShared {
  $shared = Join-Path $PSScriptRoot "quality-gate-shared.mjs"
  if (-not (Test-Path -LiteralPath $shared)) {
    Write-Host "  [WARN] 未找到 $shared，已知基线失败清单按「空」处理（不排除任何文件）。" -ForegroundColor Yellow
    return @()
  }
  $text = Get-Content -LiteralPath $shared -Raw -Encoding UTF8
  $m = [regex]::Match($text, '(?s)KNOWN_FAILED_FILES\s*=\s*\[(.*?)\]')
  if (-not $m.Success) {
    Write-Host "  [WARN] 无法从 $shared 解析 KNOWN_FAILED_FILES，按「空」处理。" -ForegroundColor Yellow
    return @()
  }
  # 单双引号都要认：Node 侧同一个模块里两种写法都合法。
  # 这条**必须用单引号字符串**写：PowerShell 里 `\` 不是转义符，双引号串内的 `\"`
  # 会当场把字符串结束掉，整份脚本从这一行起解析失败（实测 PS 5.1 与 pwsh 7 各报
  # 3 个 ParserError，`-Mode` 无论给什么都进不了脚本体 —— 也就是说这份一键门禁
  # 在此形态下是**整份死掉**的，而没有任何自动化执行者会去解析 .ps1，所以红不出来）。
  # 单引号串里 `"` 是字面量，`''` 才是一个 `'`。
  return @([regex]::Matches($m.Groups[1].Value, '[''"]([^''"]+)[''"]') | ForEach-Object { $_.Groups[1].Value })
}

$KNOWN_FAILED_FILES = @(Get-KnownFailedFilesFromShared)

# ---- vitest 参数拼装（与 tools\start\run-tests.ps1 共用）----
# 已知基线失败要作为 `vitest run --exclude <file>` 传给 vitest 原生命令；拼装收敛在此，
# 供本脚本的 test 门禁与 run-tests.ps1 的 -Full 分支共用，避免两处各写一份漂移。
function Get-VitestKnownFailureArgs {
  $excludeArgs = @()
  foreach ($f in $KNOWN_FAILED_FILES) { $excludeArgs += @("--exclude", $f) }
  return $excludeArgs
}

# ---- Gate list: append a new gate here ----
$Blocks = @(
  @{ Name = "typecheck"; Label = "Typecheck (tsc --noEmit)"; Cmd = "pnpm";
     Args = @("typecheck"); Run = $true }
  # lint 的扫描范围（白名单目录）与参数收在 package.json 的 `lint` 脚本里：
  # 本门禁、.githooks/pre-commit 第 7 步、quality-gate.mjs、CI 共用同一份命令，
  # 各自的目录清单与参数不再各抄一遍（抄一遍就会漂移；范围与规则面口径见
  # `oxlint.parity.config.mjs` 顶部那节。#3157 起 eslint 已退役，只剩 oxlint 一档）。
  @{ Name = "lint";      Label = "ESLint zero error / zero warning";
     Cmd = "pnpm"; Args = @("run","lint"); Run = $true }
  @{ Name = "format";    Label = "oxfmt format ratchet (scripts/gates/check-format.cjs)";
     Cmd = "node"; Args = @("scripts/gates/check-format.cjs"); Run = $true }
  # 覆盖率门槛此前是**死配置**：`vitest.config.ts` 的 `coverage.thresholds` 写了
  # 几十条按实测定的门槛，而这一步是裸 `vitest run`，不带 `--coverage` —— 没有任何
  # 自动化路径判定过它们（规范 §11.7 / 台账 E2）。与 quality-gate.mjs 同批同步。
  # 两个约束：① 只在全量档判 —— 单文件跑 --coverage 会把其余路径按 0% 算、
  # thresholds 每条都刷红；② 红与覆盖率已各自记账（vitest.config.ts 的
  # reportOnFailure），不再「一条红 → 报告不产出 → 门槛静默缺席」。
  @{ Name = "test";      Label = "Vitest full run + coverage ratchet (excluding known baseline failures)";
     Cmd = "pnpm"; Args = @("exec","vitest","run","--coverage"); Run = $true; IsTest = $true }
  # 依赖漏洞扫描棘轮（ISSUE #1331，规范 §13.5）：与 quality-gate.mjs 的 GATES 同批同步。
  # 刻意不在 pre-commit —— 它是网络请求，离线/registry 抖动不该变成提交失败（§13.5.4
  # 「按需召唤」那一层）；拿不到 registry 时脚本打「未扫描」退 0，话术里不许出现「干净」。
  # 台账按 (包名, advisory id) 记账、双向拦、--update 只许降，理由见脚本头。
  @{ Name = "dependencyAudit"; Label = "Dependency audit ratchet (high/critical; ledger keyed by package+advisory)";
     Cmd = "node"; Args = @("scripts/gates/check-dependency-audit.mjs"); Run = $true }
  # 故事枚举来源（ISSUE #1381 续，规范 16 §16.2.3.2）：`cva()` 返回的是函数，
  # 写成 `Object.keys(xVariants.variants.轴)` 时 Storybook 在加载期抛
  # `Cannot read properties of undefined` —— 表现是「侧栏列着故事、画布一片空白」。
  @{ Name = "storybook"; Label = "Storybook story enum source (cva return value / missing variants)";
     Cmd = "node"; Args = @("scripts/devtools/storybook-check.mjs"); Run = $true }
  # 依赖新鲜度（ISSUE #1569，规范 §13.5.13）：远端改过库的版本而本地还停在旧的那套上。
  # 与 quality-gate.mjs 的 GATES.depsFreshness 同批同步。与 dependencyAudit / format
  # 同属「会随时间变坏」的一类：昨天的结论推不出今天。这条**不做网络请求** ——
  # 远端引用陈旧只打 [未校验]、不阻断；刷新是人的动作 `git fetch`。
  @{ Name = "depsFreshness"; Label = "Dependency freshness (baseline vs origin/master + install sync)";
     Cmd = "node"; Args = @("scripts/gates/check-deps-freshness.mjs"); Run = $true }
  # 环境变量三面一致（ISSUE #5424）：与 quality-gate.mjs 的 GATES.envContract 同批同步。
  # 判 src/env.js 的 server/client ⇄ runtimeEnv 成对、每个键在 .env.example 有声明行、
  # src/** 的 NEXT_PUBLIC_* 读取点在 client schema 里。纯读文件，零网络。
  @{ Name = "envContract"; Label = "Environment contract (env.js schema / .env.example / NEXT_PUBLIC readers)";
     Cmd = "node"; Args = @("scripts/gates/check-env-contract.cjs"); Run = $true }
  # `@ts-nocheck` 台账（ISSUE #5445，规范 §13.5.14）：与 quality-gate.mjs 的
  # GATES.tsNocheckLedger 同批同步（两侧门禁名集合由 ps1-consistency.test.ts 对账）。
  # 双向对账 + 逐条理由；纯读文件 + 正则，与钩子 D0 那一步同一份判定。
  @{ Name = "tsNocheckLedger"; Label = "`@ts-nocheck` ledger (bidirectional: new escape / stale entry / missing reason)";
     Cmd = "node"; Args = @("scripts/gates/check-ts-nocheck-ledger.cjs"); Run = $true }
  # 豁免挂账到期（规范 §19.2 第 3 条 / §19.3）：与 quality-gate.mjs 的 GATES.exemptionExpiry 同批同步。
  # 过期/缺到期即红；纯读数据、零网络。
  @{ Name = "exemptionExpiry"; Label = "Exemption ledger expiry (expired / missing due date fails)";
     Cmd = "node"; Args = @("scripts/gates/check-exemption-expiry.mjs"); Run = $true }
  # client chunk 体积预算（ISSUE #1781，规范 §13.5.4）。与 quality-gate.mjs 的
  # GATES.bundleBudget 同批同步。Run=$false：测量对象是 `next build` 的产物，判据在
  # 一次构建之后才有结论，而构建是半分钟级 —— 把它塞进每一次「完整验证」是拿半分钟
  # 换一个不会天天变的结论（成本判据同 §13.5.4）。同一脚本也挂在 `pnpm build` 收尾
  # （形态 C 兜底），所以这条更准确地说是一份**按需入口**。
  @{ Name = "bundleBudget"; Label = "Bundle size budget (client chunk gzip total + file count ratchet)";
     Cmd = "node"; Args = @("scripts/gates/check-bundle-budget.cjs"); Run = $false }
  # Git 全历史凭据扫描（ISSUE #5481）：与 quality-gate.mjs 的 GATES.secretsHistory 同批同步。
  # Run=$false：全历史扫描与本次提交无关、且要外部 gitleaks 二进制。
  @{ Name = "secretsHistory"; Label = "Git history secret scan (gitleaks, full history; redacted positions only)";
     Cmd = "node"; Args = @("scripts/gates/check-secrets-history.mjs"); Run = $false }
  # Rust 覆盖率读数 + 棘轮（ISSUE #5482）：与 quality-gate.mjs 的 GATES.rustCoverage 同批同步。
  # Run=$false：instrumentation 全量编译是分钟量级。
  @{ Name = "rustCoverage"; Label = "Rust shell coverage readout + ratchet (cargo-llvm-cov; lines/functions)";
     Cmd = "node"; Args = @("scripts/gates/rust-coverage.mjs"); Run = $false }
  # **每日那一跑的出勤**（ISSUE #2114，规范 §13.5.23）。与 quality-gate.mjs 的
  # GATES.dailyAttendance 同批同步。Run=$false：判据要上网问平台（一次 get-build-logs +
  # 逐格详情），把网络请求放进「每次完整验证」是另一回事 —— §13.5.13 同口径：判据自身
  # 不做网络请求，「现在去不去问平台」是人的动作。出口：verify-quality.ps1
  # -Mode dailyAttendance。三态退码里 2 = 没结论 / 取不到读数，不算绿。
  @{ Name = "dailyAttendance"; Label = "Daily tier attendance (did the last scheduled run actually execute)";
     Cmd = "node"; Args = @("scripts/gates/check-daily-attendance.mjs"); Run = $false }
  # 已清零 oxlint 规则集防回潮（ISSUE #3016，台账 #2777）：与 quality-gate.mjs 的
  # GATES.oxlintZeroRules 同批同步。与 format / depsFreshness 同属「会随时间变坏」
  # 的一类 —— 清零批落地之后没人守，下一次批量改动就会把同类漂移带回来
  # （no-negated-condition 在 #2977 清零后，#3015 / #3016 各自又扫出一批）。
  # 清单驱动的单规则探针：41 条已清零规则全仓 0 命中，命中逐条列位置退 1。
  @{ Name = "oxlintZeroRules"; Label = "Oxlint zero-cleared rules set (41 rules, repo-wide 0 hits)";
     Cmd = "node"; Args = @("scripts/gates/check-oxlint-zero-rules.mjs"); Run = $true }
  # GitHub 镜像那一格的出勤（ISSUE #3046）。与 quality-gate.mjs 的 GATES.mirrorAttendance
  # 同批同步（#3095 收敛：mjs 侧先落地、ps1 侧漏了这一行，`ps1-consistency` 当场报集合不等）。
  # Run=$false 的理由同 dailyAttendance：它要上网问平台，不进「每次完整验证」。
  # 出口：`pnpm check:mirror-attendance` / `-Mode mirrorAttendance`。
  @{ Name = "mirrorAttendance"; Label = "GitHub mirror push attendance (did the mirror cell actually push + dispatch)";
     Cmd = "node"; Args = @("scripts/gates/check-mirror-attendance.mjs"); Run = $false }
  # 执行器宿主的稳定性出勤（最近 N 个自然日的运行时宿主启动 + host 片任务收口）。
  # 与 quality-gate.mjs 的 GATES.executorHostStability 同批同步。Run=$false：读本地
  # 日志与 db.sqlite、回答运行期稳定性而非本次改动形态；三态退码 0/1/2。
  @{ Name = "executorHostStability"; Label = "Executor host stability attendance (runtime host boot + task closure per day)";
     Cmd = "node"; Args = @("scripts/gates/check-executor-host-stability.mjs"); Run = $false }
  # 未使用依赖 / src 未引用文件 / 幽灵依赖 / 未用导出与类型（knip）只读盘点。与 quality-gate.mjs 的
  # GATES.depsUnused 同批同步。Run=$false：全仓扫描、首阶段只出读数不判红，
  # 不进每次提交；与 check-dead-exports 互补，待存量清零后收编硬闸，不自动删除。
  @{ Name = "depsUnused"; Label = "Unused dependencies / files / unlisted imports / exports / types (knip read-only)";
     Cmd = "pnpm"; Args = @("deps:unused"); Run = $false }
  # 全量 lint 的两侧复算（ISSUE #5550）。与 quality-gate.mjs 的 GATES.lintRecompute
  # 同批同步。Run=$false：本检出一遍全量 lint 约 17s、基线侧还要建快照再跑一遍 ——
  # 那是排障开销，不是编辑循环该付的。它是读数不是闸：不 fix、不 fetch、不改判据。
  # ⚠️ 这里走**包脚本名**而不是 `scripts/gates/recompute-lint.mjs` 的字面路径：`Args`
  # 栏里出现 `scripts/<x>` 会让 `gate-chain-scripts.cjs` 把这份入口认成「门禁链上的
  # 判据」，而它是读数入口、不是判据（台账在 `.gate-executor-ledger.json` 的
  # notGates）。两侧口径必须一致 —— `.mjs` 侧写的也是 `args: ["check:lint:recompute"]`。
  @{ Name = "lintRecompute"; Label = "Full lint recompute (this checkout + clean baseline attribution)";
     Cmd = "pnpm"; Args = @("check:lint:recompute"); Run = $false }
  # **合并前的固定动作**（规范 §13.6.2；ISSUE #1611 拍板）。与 quality-gate.mjs 的
  # GATES.premerge 同批同步。Run=$false：平台侧 squash 合并不跑本地钩子、#623 之后
  # 也无 CI 兜底，所以「我的分支绿 → master 绿」那一跳的三条判据（复算这一批 /
  # 提交信息里的声明 / 合并有没有丢一侧）**都天然跑不进 pre-commit**，唯一的执行者
  # 就是合并前敲一次。它的 base 段要建干净 worktree 跑整批判据（分钟量级），
  # 且它只在「准备合并」那一刻有意义 —— 不属于 `all`。
  @{ Name = "premerge"; Label = "Pre-merge fixed action (base recompute + commit claims + merge side loss)";
     Cmd = "node"; Args = @("scripts/gates/premerge-check.mjs"); Run = $false }
)

# Which gates to run
$toRun = @()
if ($Mode -eq "all") {
  $toRun = @($Blocks | Where-Object { $_.Run })
} else {
  $target = @($Blocks | Where-Object { $_.Name -eq $Mode })
  if ($target.Count -eq 0) { Write-Host "Unknown gate: $Mode" -ForegroundColor Red; exit 2 }
  $toRun = $target
}

# ---- helpers ----
function Invoke-Check {
  param([hashtable]$Block)

  Write-Host ""
  # 段头只作视觉分隔（**不带判决**）：判决在末尾那**一行**，三态措辞与 Node 侧
  # （`scripts/ci/ci-log.mjs` 的三态出口，ISSUE #2506）逐字同形 —— 同一个仓库里
  # 一键门禁的两个宿主说同一件事，读者才不必逐份认。
  Write-Host "· $($Block.Label)" -ForegroundColor DarkGray

  # 命令解析按**候选顺序**来，取第一个真存在的：Windows 上 pnpm/npm 是 `.cmd` 外壳（裸名会
  # 解析到同名 `.ps1`，受执行策略摆布，所以 `.cmd` 排在前面），而 **node 是真 exe** ——
  # 旧代码对 `^(pnpm|npm|node)$` 一律拼 `.cmd`，本机 `node.cmd` 压根不存在
  # （`Get-Command node.cmd` → NOT FOUND，node 走 `D:\Program Files\nodejs\node.exe`），
  # 于是 `format` 与 `dependencyAudit` 这两条 `Cmd = "node"` 的门禁**连进程都没起**，
  # 却照打一行「通过」（ISSUE #1345，两个宿主实测一致）。
  $candidates = @($Block.Cmd)
  if ($env:OS -and $env:OS -like "Windows*") {
    $candidates = @("$($Block.Cmd).cmd", $Block.Cmd)
  }
  $exe = $null
  foreach ($c in $candidates) {
    if (Get-Command $c -ErrorAction SilentlyContinue) { $exe = $c; break }
  }
  if (-not $exe) {
    # 这条与「跑了且退非 0」分开：前者是**这一步没有执行**，说成「失败」会让人去查
    # 子脚本的报错，而真正要查的是这台机器的 PATH。用 `[skip]` 前缀（不是 `[红]`）：
    # 仓库的三态是 `0 绿 / 1 红 / 2 没跑起来`，说「没跑起来」的那一档必须有自己
    # 的名字（ISSUE #2506）。前缀是纯 ASCII，认它的用例不会随宿主代码页变红。
    Write-Host "[skip] $($Block.Label)（没跑起来：命令没找到 $($Block.Cmd)）" -ForegroundColor Red
    Write-Host "        先确认它在 PATH 上（Node 侧同源门禁 scripts\gates\quality-gate.mjs 不受这条影响，可拿它对照）。" -ForegroundColor Yellow
    return 127
  }

  $argsAll = @($Block.Args)
  if ($Block.IsTest) {
    foreach ($f in $KNOWN_FAILED_FILES) {
      Write-Host "  skip known failure: $f" -ForegroundColor DarkGray
    }
    # 排除项由 Get-VitestKnownFailureArgs 统一拼装：同一份实现也被
    # tools\start\run-tests.ps1（只跑测试、不跑整套门禁）的 -Full 分支复用，
    # 避免出现「门禁排除了、单跑没排除」的两套口径。
    $argsAll += @(Get-VitestKnownFailureArgs)
  }

  $printable = ($argsAll | ForEach-Object { "`"$_`"" }) -join " "
  Write-Host ">>> $exe $printable" -ForegroundColor Yellow

  # 调用前把 $LASTEXITCODE 清空 —— 这是本条事故的另一半：`&` 起不来时 PowerShell 只发一条
  # 非终止错误、**不会写** $LASTEXITCODE，于是下一步读到的是**上一步留下的值**。本机上一步
  # 恰好是依赖预检那次成功的 `& node diff-cli.mjs`（值 0），于是「没跑起来」被读成
  # 「通过」那一行（ISSUE #1345）。实测（pwsh 7 与 powershell 5.1 一致）：置 $null 之后，
  # 失败启动仍是 $null，成功启动一定写入真实退出码 —— 所以 $null 就是「一个进程都没起来」。
  $global:LASTEXITCODE = $null
  # `| Out-Host` 不是排版偏好，是**判决正确性**：调用者写的是 `$code = Invoke-Check ...`，
  # 子进程的 stdout 默认会进函数的输出流、于是和 `return $code` 拼成一个数组
  # （实测 `Object[] ["child-marker-line", 0]`）—— `if ($code -eq 0)` 对数组是逐元素比较、
  # 非空数组为真，整体总结会既打「通过」又说「有红的」，而门禁的输出被人吞进变量里
  # 看不见（ISSUE #1345 的同一条链上）。Out-Host 直接写宿主、不进输出流，返回值就只剩退出码。
  & $exe @argsAll | Out-Host
  if ($null -eq $LASTEXITCODE) {
    Write-Host "[skip] $($Block.Label)（没跑起来：进程没起来 $exe）" -ForegroundColor Red
    return 127
  }
  $code = $LASTEXITCODE
  if ($code -eq 0) {
    Write-Host "[ok] $($Block.Label)（通过）" -ForegroundColor Green
  } else {
    Write-Host "[红] $($Block.Label)（退出码 $code）" -ForegroundColor Red
    Write-Host "      → 先修这一档，再重跑 pnpm check:all（-Mode <档名> 可以只重跑它）" -ForegroundColor Red
  }
  return $code
}

# ---- dependency-drift preflight ----
# 拉取更新若新增/删改了依赖而未重跑 `pnpm install`，node_modules 会与 lockfile 脱节：
# 老代码里 import 的包（如 msw）在新 node_modules 里不存在，typecheck / eslint / vitest
# 会各自抛出一串晦涩的 "Failed to resolve import xxx"，让人误以为是自己改坏了。
#
# **判决必须走 Node 侧那份语义比较器，不能自己比哈希**（ISSUE #1338）。理由与
# `scripts/devtools/prepare-local-run.ps1` 第 5 步写的是同一条，那边早就修对了、这边漏了：
# pnpm 复制到 `node_modules\.pnpm\lock.yaml` 的那一份与仓库根 `pnpm-lock.yaml` **本就不同形**
# （实测本机 12910 行 vs 13068 行；顶层键顺序不同、根文件里还含 `---` 分隔的第二段，
# 而且两者由同一次 install 写下、mtime 只差 1 秒）⇒ 逐字节哈希比对**恒为「不一致」**，
# 于是这份一键门禁此前不论依赖新不新鲜都停在预检、一条门禁都跑不到。
# 更糟的是它下面打印的差异明细走的就是那份语义比较器，结论恰好是「实质一致」——
# **同一段里两个结论互相矛盾**，而没有任何执行者会发现（没人跑 `.ps1` 到这一步）。
#
# 全仓唯一实现在 `scripts/lockfile/diff-cli.mjs`（与启动器 `launcher-core/worktree.mjs`
# 同源），退出码：0 一致 / 1 有实质差异 / 2 参数或读取错误。这里只读它的退出码并把它
# 的输出转手打印，**不再第二次调用、也不再自己实现一遍解析**。
function Get-DepDrift {
  # 返回 @{ state = "clean" | "drift" | "judge-broken"; report = <string[]> }
  $root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)      # scripts\gates\quality-gate.ps1 → 项目根
  $nm   = Join-Path $root "node_modules"
  if (-not (Test-Path -LiteralPath $nm)) {
    return @{ state = "drift"; hasInstLock = $false; report = @("node_modules 完全没装过") }
  }
  $rootLock = Join-Path $root "pnpm-lock.yaml"
  $instLock = Join-Path $nm ".pnpm\lock.yaml"
  if (-not (Test-Path -LiteralPath $instLock)) {
    # install 中断或残缺：没有可比对的历史 lockfile，明细这一步没有意义。
    return @{ state = "drift"; hasInstLock = $false; report = @() }
  }
  if (-not (Test-Path -LiteralPath $rootLock)) {
    return @{ state = "clean"; hasInstLock = $true; report = @() }  # 无根 lockfile，跳过
  }
  # 先确认那份唯一实现**及其两个被 import 的实现文件**都在：缺任何一个，node 都会在
  # 加载阶段就退出 1，而 1 在这份契约里是「判出了实质差异」—— 那就会把「判据没了」
  # 报成「依赖陈旧、去重装」（ISSUE #1338 实测到的正是这条误导；diff-cli 内部意外
  # 已收成 2，但「模块加载失败」发生在那个 try 之前，只能在这里拦）。
  $diffCliFiles = @(
    (Join-Path $root "scripts\lockfile\diff-cli.mjs"),
    (Join-Path $root "scripts\lockfile\lock-diff.mjs"),
    (Join-Path $root "scripts\lockfile\render-lock-diff.mjs"),
    (Join-Path $root "scripts\lib\cli.mjs")
  )
  $missing = @($diffCliFiles | Where-Object { -not (Test-Path -LiteralPath $_) })
  if ($missing.Count -gt 0) {
    return @{ state = "judge-broken"; hasInstLock = $true; report = $missing }
  }
  Push-Location $root
  try {
    $report = & node (Join-Path $root "scripts\lockfile\diff-cli.mjs") --installed $instLock --root $root 2>&1
    $code = $LASTEXITCODE
  } catch {
    # `node` 不在 PATH 上（或起不来）：这是**判据跑不了**，不是「依赖陈旧」。
    Pop-Location
    return @{ state = "judge-broken"; hasInstLock = $true; report = @("$($_.Exception.Message)") }
  }
  Pop-Location
  if ($code -eq 0) { return @{ state = "clean"; hasInstLock = $true; report = @($report) } }
  # 退出码 2 是「判不了」（缺文件 / 参数错）：与 1 一样不许静默放行，但要分开说 ——
  # 让人去重装解决不了「判据自己坏了」。
  $state = if ($code -eq 1) { "drift" } else { "judge-broken" }
  return @{ state = $state; hasInstLock = $true; report = @($report); code = $code }
}

$Drift = Get-DepDrift
if ($Drift.state -ne "clean") {
  Write-Host ""
  Write-Host "==> 依赖一致性预检" -ForegroundColor Cyan
  if ($Drift.state -eq "judge-broken") {
    # 行首带 ASCII 标签 `[DEP-JUDGE]`：Windows 控制台代码页会把中文输出转成乱码
    # （`powershell.exe` 5.1 尤甚），而这条判决的正反两向都要能被用例稳定断言。
    Write-Host "  [FAIL][DEP-JUDGE] 无法判定依赖是否与 lockfile 一致 —— 判据自己跑不起来，不是「依赖陈旧」。" -ForegroundColor Red
    Write-Host "  明细（Node 侧 scripts\lockfile\diff-cli.mjs）：" -ForegroundColor Cyan
    $Drift.report | ForEach-Object { Write-Host "    $_" }
    Write-Host "        先确认 `node` 在 PATH 上、且仓库根有 scripts\lockfile\diff-cli.mjs；" -ForegroundColor Yellow
    Write-Host "        这条判据与 prepare-local-run.ps1 / quality-gate.mjs 共用同一份实现，" -ForegroundColor Yellow
    Write-Host "        跑不了通常意味着这份检出本身残缺（换一台干净检出对比一次就能定性）。" -ForegroundColor Yellow
    Write-Host ""
    exit 1
  }
  Write-Host "  [FAIL][DEP-DRIFT] 依赖与 pnpm-lock.yaml 不一致（拉取更新后未重装，或上次 install 被中断）。" -ForegroundColor Red
  # 差异明细只报「不一致」等于把定位成本全推给人（ISSUE #550）：逐项列出变了什么。
  # 判定阶段那次调用的输出直接转手，不再调第二次（两次调用之间 lockfile 可能已变，
  # 那会长出「判决说漂了、明细说没漂」这种自相矛盾 —— 就是本条要修的原形状）。
  if ($Drift.hasInstLock) {
    Write-Host "  差异明细（仓库 pnpm-lock.yaml 对比最近一次安装时的 lockfile）：" -ForegroundColor Cyan
    $Drift.report | ForEach-Object { Write-Host "  $_" }
  } else {
    Write-Host "  [INFO] 没有可比对的历史 lockfile（首次安装或 install 被中断），跳过差异明细。" -ForegroundColor Cyan
  }
  Write-Host "        请先关闭所有正在运行的本项目窗口（dev server 会锁住原生模块），" -ForegroundColor Yellow
  Write-Host "        然后在项目根目录执行：pnpm install" -ForegroundColor Yellow
  Write-Host "        或重新双击 tools\start\run-local.ps1 让它自动补装依赖（Linux / macOS 执行 pnpm install）。" -ForegroundColor Yellow
  Write-Host "        详见 docs\guides\sync-after-pull.md" -ForegroundColor Yellow
  Write-Host ""
  exit 1
}

# ---- run ----
$exitCode = 0
foreach ($b in $toRun) {
  $code = Invoke-Check -Block $b
  if ($code -ne 0) { $exitCode = $code }
}

Write-Host ""
# 整轮末尾按「跑了几档、红了几档」说一次：各档自己那几行只回答「我这一档怎么了」。
if ($exitCode -eq 0) {
  Write-Host "[ok] 一键门禁（$($toRun.Count) 档全绿）" -ForegroundColor Green
} else {
  Write-Host "[红] 一键门禁（$($toRun.Count) 档里有红的，退出码 $exitCode）" -ForegroundColor Red
  Write-Host "      → 同一次运行里 Node 侧那个宿主给的是同一套判决（scripts/gates/quality-gate.mjs）" -ForegroundColor Red
}
exit $exitCode
