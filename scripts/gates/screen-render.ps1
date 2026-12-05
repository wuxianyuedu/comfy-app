#Requires -Version 5.1
<#
screen-render.ps1 — Windows 侧的**调用入口**（编排逻辑不在这里）

===============================================================================
逐界面设计审计 · 渲染态层的**唯一实现**是 scripts/devtools/screen-render.mjs（跨平台，
规范 03 §3.16.4 / ISSUE #6134）。本文件只做三件事，且**只做**这三件事：

  1. 定位项目根（双击时 cwd 是脚本所在目录，不可依赖）；
  2. 把参数原样转交给 `node scripts/devtools/screen-render.mjs`；
  3. 透传退出码。

为什么要有这一层：本仓的跨平台动作一律「一份 .mjs + 一层 .ps1 调用入口」
（§9.5 的对照表、硬规则 12）—— Windows 侧与 POSIX 侧跑的是**同一份**实现，
不存在「两套各自演化」的空间。

参数（与 .mjs 侧同一套，直接透传）：
  --screen <视图 id 或中文名>   只量某一屏
  --theme light|dark|both       主题（缺省 both）
  --no-shots                    不截图（只出读数）
  --no-server                   不自己起应用（应用必须已经在跑）
  --seed-empty-project          本地库没有项目时，经应用流程建一个空项目再探（会写库；缺省不写）
  --json                        输出结构化结果（供别处消费）

用法：
  pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\gates\screen-render.ps1
  pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\gates\screen-render.ps1 --screen assets
#>
[CmdletBinding()]
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Rest
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# scripts\gates\ → 项目根：上溯两级。
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $root

$script = Join-Path $root "scripts\devtools\screen-render.mjs"
if (-not (Test-Path -LiteralPath $script)) {
  Write-Host "[ERROR] 未找到渲染态审计器：scripts\devtools\screen-render.mjs" -ForegroundColor Red
  Write-Host "        它是这条动作的唯一实现（见 docs/standards/03 §3.16.4）。" -ForegroundColor Red
  exit 1
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "[ERROR] 未找到 node：渲染态审计器需要 Node.js 22+。" -ForegroundColor Red
  exit 1
}

if ($null -eq $Rest) { $Rest = @() }
$argList = @($script) + @($Rest)

Write-Host ">>> node $($argList -join ' ')" -ForegroundColor Yellow
# -NoNewWindow -Wait：输出留在当前窗口，退出码原样带回（与调用方的收尾语义一致）。
$proc = Start-Process -FilePath $node.Source -ArgumentList $argList `
  -WorkingDirectory $root -NoNewWindow -Wait -PassThru
exit [int]$proc.ExitCode
