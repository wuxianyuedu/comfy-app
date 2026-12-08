#Requires -Version 5.1
<#
toolbox.ps1 — 独立工具台的 Windows 双击入口（ISSUE #6293）

作用：双击即启动工具台（`pnpm toolbox`），并在监听成功后自动用系统默认浏览器
打开它打印出来的地址 —— 不要求先开终端，也不用手动复制 URL。工具台本身是
**不进主应用**的独立进程（见 docs\guide-toolbox.md）。

实际逻辑仍是 tools\toolbox\server.ts（跨平台入口 `pnpm toolbox`，登记在
docs\standards\launch-and-build.md §9.5）；本入口只负责「定位项目根 → 转交 → 透传退出码」，
外加把 `--open` 交给服务端拉起浏览器。

用法：
  双击 <项目根>\tools\start\toolbox.ps1
  或在终端执行：pwsh -NoProfile -ExecutionPolicy Bypass -File .\tools\start\toolbox.ps1 [--port <n>]

  跨平台等价：pnpm toolbox（要在浏览器里自动打开就加 `-- --open`）

前置（一次性）：Windows 默认双击 .ps1 是「用记事本打开」，需先右键
  scripts\devtools\enable-ps1-double-click.ps1 选择「使用 PowerShell 运行」完成关联。

依赖：Node + pnpm，且已在项目根执行过 pnpm install。停止：在本窗口按 Ctrl+C
（服务端会先回收在跑的命令，再退出）。
#>
[CmdletBinding()]
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$ScriptArgs
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# tools\start\ → 项目根：上溯两级后点入公共库，再由它定位项目根
. (Join-Path $PSScriptRoot "..\..\scripts\entry-common.ps1")
$root = Get-ProjectRoot -StartDir $PSScriptRoot
Set-Location $root

$pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
if (-not $pnpm) {
    Write-Host "[ERROR] 未找到 pnpm：工具台需要 Node + pnpm。" -ForegroundColor Red
    Write-Host "        先按 docs\guide-non-developer.md 初始化，或直接运行 pnpm toolbox。" -ForegroundColor Red
    exit 1
}

Write-Host "[INFO] 启动独立工具台，并自动在浏览器打开..." -ForegroundColor Cyan
Write-Host "[INFO] 跨平台等价：pnpm toolbox —— 本入口只是它的 Windows 双击形态" -ForegroundColor Cyan
Write-Host "[INFO] 停止：在本窗口按 Ctrl+C（会先回收在跑的命令）。" -ForegroundColor Cyan
Write-Host ""

# `--` 后面的参数原样交给 tools\toolbox\server.ts：这里统一追加 --open（双击即自动开浏览器），
# 调用方仍可透传其它参数（例如 --port 4319 固定端口）。
$argList = @("run", "toolbox", "--", "--open") + $ScriptArgs
Write-Host ">>> pnpm $($argList -join ' ')" -ForegroundColor Yellow
& $pnpm.Source @argList
$code = $LASTEXITCODE

if ($code -ne 0) {
    Write-Host ""
    Write-Host "[ERROR] 工具台异常退出，代码 $code" -ForegroundColor Red
    Write-Host "        常见原因：依赖没装（先跑 pnpm install）；端口被占用（加 --port 换一个）。" -ForegroundColor Red
}

exit (Complete-Entry -ExitCode ([int]$code))
