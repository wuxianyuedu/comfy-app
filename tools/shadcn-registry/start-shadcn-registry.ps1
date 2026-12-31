# 由 scripts/devtools/tools-registry.mjs 根据 tools/tools.registry.json 生成，请勿手改。
# 修改入口元数据后运行 pnpm tools:sync 重新生成。
#Requires -Version 5.1
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location -LiteralPath $root
& node "scripts/devtools/tool-dispatch.mjs" "ps1:tools/shadcn-registry/start-shadcn-registry.ps1" @args
exit $LASTEXITCODE
