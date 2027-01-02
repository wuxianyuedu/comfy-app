#Requires -Version 5.1
<#
quality-gate.ps1 — 一键质量门禁的 Windows 入口（只做入口转发）
===============================================================================
唯一实现在 scripts/gates/quality-gate.mjs：门禁表 GATES、依赖一致性预检、逐档判决与退出码
全在那里。本文件不再保留第二份实现，只把 Windows 的 -Mode 参数翻成 --mode 调它、并原样
透传退出码（0 绿 / 1 红 / 2 没跑成）。新增一档门禁只改 quality-gate.mjs 的 GATES，
ValidateSet 与 GATES 的一致性由 tests/ps1-consistency.test.ts 对账。

Usage:
  powershell -File scripts\gates\quality-gate.ps1                 all （默认档）
  powershell -File scripts\gates\quality-gate.ps1 -Mode typecheck
  powershell -File scripts\gates\quality-gate.ps1 -Mode lint
  powershell -File scripts\gates\quality-gate.ps1 -Mode test
  powershell -File scripts\gates\quality-gate.ps1 -Mode all

Mode: typecheck | lint | format | test | dependencyAudit | depsFreshness | envContract |
      tsNocheckLedger | exemptionExpiry | storybook | bundleBudget | secretsHistory | rustCoverage |
      dailyAttendance | mirrorAttendance | executorHostStability | oxlintZeroRules |
      premerge | depsUnused | lintRecompute | all
#>
param(
  [ValidateSet("typecheck", "lint", "format", "test", "dependencyAudit", "depsFreshness", "envContract", "tsNocheckLedger", "exemptionExpiry", "storybook", "bundleBudget", "secretsHistory", "rustCoverage", "dailyAttendance", "mirrorAttendance", "executorHostStability", "oxlintZeroRules", "premerge", "depsUnused", "lintRecompute", "all")]
  [string]$Mode = "all"
)

$ErrorActionPreference = "Continue"
$gate = Join-Path $PSScriptRoot "quality-gate.mjs"
if (-not (Test-Path -LiteralPath $gate)) {
  Write-Host "[skip] 一键门禁（没跑起来：找不到 $gate）" -ForegroundColor Red
  exit 127
}

# 调用前清空 $LASTEXITCODE（同旧运行器那条口径：没跑起来不许被读成通过）：`&` 起不来时 PowerShell 只发非终止错误、
# 不会写 $LASTEXITCODE，于是会读到上一步留下的 0、把「没跑起来」读成「通过」——清空之后
# $null 就是「一个进程都没起来」。
$global:LASTEXITCODE = $null
& node $gate --mode $Mode
if ($null -eq $LASTEXITCODE) {
  Write-Host "[skip] 一键门禁（没跑起来：命令没找到 node）" -ForegroundColor Red
  exit 127
}
exit $LASTEXITCODE
