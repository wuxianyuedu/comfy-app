param([string]$Url)

# comfyapp:// custom-protocol handler (Windows).
# Registered via scripts/devtools/install-comfyapp-helper.ps1 as the shell\open\command
# for the comfyapp:// scheme. Windows launches it as:
#   powershell.exe -NoProfile -WindowStyle Hidden -File "<this>.ps1" "%1"
# where %1 is the full comfyapp:// URL the user clicked in the browser.
#
# Safety (defense-in-depth): this handler ONLY opens directories that live under
# the app's own <scripts>\..\generated folder. Any other path — system
# dirs, parent traversal, drive roots — is rejected. The URL itself is produced
# by our Next.js route, which also whitelist-checks server-side, so this is the
# second, OS-side gate. A website cannot weaponize comfyapp:// to open arbitrary
# paths because the handler refuses anything outside the generated folder.

$ErrorActionPreference = "Stop"

if (-not $Url) { exit 1 }
if ($Url -notmatch '^comfyapp://open\?path=(.+)$') { exit 1 }

$encoded = $Matches[1]
$target = [System.Net.WebUtility]::UrlDecode($encoded)

# Normalize to an absolute, canonical path on this machine.
try {
  $target = [System.IO.Path]::GetFullPath($target)
} catch {
  exit 1
}

# Allowed root: the app's <root>\generated folder -- one level up from
# <scripts>, plus the artifact root dir name (resolve symlinks/relative parts).
#
# Deliberately built from SEPARATE segments, not a single "..\generated" literal:
# a joined literal carries a platform-specific separator, and this root is also
# read by cross-platform tooling -- tests/artifact-layout-single-source.test.ts
# pairs it against generatedRoot() and must stay green on Linux/CI, where the TS
# side could otherwise only recover the intent by string-replacing every "\"
# with "/" (a guess at which platform wrote the string). Separate separator-free
# segments let Join-Path use the host's own separator and let the paired
# assertion resolve them with path.resolve(..., ...segments) as-is.
# Nested Join-Path (not -AdditionalChildPath) to stay PS 5.1 compatible.
$allowedRoot = [System.IO.Path]::GetFullPath(
  (Join-Path (Join-Path (Join-Path $PSScriptRoot "..") "..") "generated"))
$appRoot = [System.IO.Path]::GetFullPath((Join-Path (Join-Path $PSScriptRoot "..") ".."))
$configPath = Join-Path (Join-Path $appRoot "data") "storage.json"
$envRoot = $env:COMFYAPP_GENERATED_ROOT
$storageConfig = $null
if (Test-Path -LiteralPath $configPath -PathType Leaf) {
  try {
    $storageConfig = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    if ([string]::IsNullOrWhiteSpace($envRoot)) {
      # 与 TS 侧一致：配置坏了且没有 COMFYAPP_GENERATED_ROOT 恢复出口时拒绝放行。
      exit 1
    }
  }
}
# 解析优先级与 TS 侧 resolveGeneratedStorage() 一致：env > data/storage.json root > 默认根。
if (-not [string]::IsNullOrWhiteSpace($envRoot)) {
  if ([System.IO.Path]::IsPathRooted($envRoot)) {
    $allowedRoot = [System.IO.Path]::GetFullPath($envRoot)
  } else {
    $allowedRoot = [System.IO.Path]::GetFullPath((Join-Path $appRoot $envRoot))
  }
} elseif ($null -ne $storageConfig -and -not [string]::IsNullOrWhiteSpace([string]$storageConfig.root)) {
  $configuredRoot = [string]$storageConfig.root
  if ([System.IO.Path]::IsPathRooted($configuredRoot)) {
    $allowedRoot = [System.IO.Path]::GetFullPath($configuredRoot)
  } else {
    $allowedRoot = [System.IO.Path]::GetFullPath((Join-Path $appRoot $configuredRoot))
  }
}
$allowedRoots = @($allowedRoot)
if ($null -ne $storageConfig -and $null -ne $storageConfig.previousRoots) {
  foreach ($previous in @($storageConfig.previousRoots)) {
    $previousText = [string]$previous
    if ([string]::IsNullOrWhiteSpace($previousText)) { continue }
    if ([System.IO.Path]::IsPathRooted($previousText)) {
      $previousAbs = [System.IO.Path]::GetFullPath($previousText)
    } else {
      $previousAbs = [System.IO.Path]::GetFullPath((Join-Path $appRoot $previousText))
    }
    if ($allowedRoots -notcontains $previousAbs) {
      $allowedRoots += $previousAbs
    }
  }
}
$sep = [System.IO.Path]::DirectorySeparatorChar
$insideAllowedRoot = $false
foreach ($candidateRoot in $allowedRoots) {
  if ($target -eq $candidateRoot -or $target.StartsWith($candidateRoot + $sep)) {
    $insideAllowedRoot = $true
    break
  }
}
if (-not $insideAllowedRoot) {
  # Outside the sandbox -> refuse.
  exit 1
}

# Must actually exist and be a directory.
if (-not (Test-Path -LiteralPath $target -PathType Container)) {
  exit 1
}

# Open it. `cmd /c start "" "<path>"` spawns a real explorer window in the
# current user session — works even when launched from a non-foreground
# protocol handler (the standard, documented Windows way to reveal a folder).
cmd /c start "" "$target"

exit 0
