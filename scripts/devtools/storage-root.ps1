param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)

# Thin Windows entry for scripts/devtools/storage-root.mjs (logic stays in Node).
$entry = Join-Path $PSScriptRoot "storage-root.mjs"
& node $entry @Rest
exit $LASTEXITCODE
