#Requires -Version 5.1
<#
doctor.ps1 — 开发期环境健康的汇总读数（Windows 双击入口，ISSUE #5448）

作用：一次回答「我这个检出全不全、能不能直接开工」。十项检查全部转调既有入口
（check:toolchain / env-preflight / agent:index / check:deps-freshness / db 那一族），
每项给三态读数（ok / 缺 / 没量到），缺的那一项附可执行下一步。

实际逻辑在 scripts\doctor\doctor.mjs（跨平台唯一实现，登记在
docs\standards\launch-and-build.md §9.5），本入口只负责「定位项目根 → 转交 node → 透传退出码」。

用法：
  双击 <项目根>\tools\start\doctor.ps1
  或在终端执行：pwsh -NoProfile -ExecutionPolicy Bypass -File .\tools\start\doctor.ps1 [-Fix] [--json]

  选项（与 pnpm doctor:env 相同）：
    -Fix     先把三件幂等的事做掉（接回 git hooks / env:init / comfy-cli venv），再体检
    --json   出机器可读 JSON
  跨平台等价：pnpm doctor:env [--fix] [--json]

说明：
  1. 它**不是门禁**，也不进 pre-commit：跑过不等于环境好了（同 pnpm agent:index 的口径）。
  2. --fix 一次也不跑 pnpm install —— 应用服务在跑时安装会让原生模块被活进程锁死
     （AGENTS 硬规则 9）。要不要装、什么时候装由人决定。
  3. 退出码：0 = 十项全 ok；1 = 有「缺」；2 = 有「没量到」或用法错。
#>
[CmdletBinding()]
param(
    [switch]$Fix,
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ScriptArgs
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path $PSScriptRoot "..\..\scripts\entry-common.ps1")
$root = Get-ProjectRoot -StartDir $PSScriptRoot
Set-Location $root

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host "[ERROR] 未找到 node：doctor 需要 Node.js 22+。" -ForegroundColor Red
    Write-Host "        装好之后重试，或直接运行 pnpm doctor:env。" -ForegroundColor Red
    exit 2
}

$script = Join-Path $root "scripts\doctor\doctor.mjs"
if (-not (Test-Path -LiteralPath $script)) {
    Write-Host "[ERROR] 未找到 scripts\doctor\doctor.mjs（doctor 的跨平台实现）。" -ForegroundColor Red
    exit 2
}

$effectiveArgs = @()
if ($Fix) { $effectiveArgs += "--fix" }
if ($null -ne $ScriptArgs -and $ScriptArgs.Count -gt 0) { $effectiveArgs += $ScriptArgs }

Write-Host "[INFO] 正在体检本检出的开发环境（十项，全部转调既有入口）..." -ForegroundColor Cyan
Write-Host "[INFO] 底层脚本：scripts\doctor\doctor.mjs" -ForegroundColor Cyan
Write-Host ""

$nodeArgs = @($script) + $effectiveArgs
$code = 0
try {
    & node @nodeArgs
    $code = $LASTEXITCODE
    if ($null -eq $code) { $code = 0 }
} catch {
    Write-Host "[ERROR] 启动 node 失败：$_" -ForegroundColor Red
    $code = 2
}

if ($code -eq 1) {
    Write-Host ""
    Write-Host "[HINT] 有项目缺失：照上面每项的「→」走；能自动做的三件用 -Fix（或 pnpm doctor:env --fix）。" -ForegroundColor Yellow
    Write-Host "[HINT] 涉及依赖那一项时先跑 pnpm deps:guard 再装（应用服务在跑会让安装 EPERM 锁死，硬规则 9）。" -ForegroundColor Yellow
} elseif ($code -eq 2) {
    Write-Host ""
    Write-Host "[HINT] 有项目没量到读数（不是「坏了」，也不是「没问题」）：照它自己那句原因去查。" -ForegroundColor Yellow
}

exit (Complete-Entry -ExitCode $code)
