use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

const STATE_FILE: &str = "updater-rollback.json";
const BACKUP_DIR: &str = "updater-backup";
const MANIFEST_FILE: &str = "manifest.json";
const RECEIPT_FILE: &str = "updater-rollback-receipt.json";
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const RESTORE_SCRIPT_FILE: &str = "updater-restore.ps1";
const CORRUPT_STATE_PREFIX: &str = "updater-rollback.corrupt-";
const DEFAULT_MAX_ATTEMPTS: u32 = 3;

/// Windows 回滚 helper：终止错误模式 + try/catch，恢复后逐文件校验大小与 SHA-256，
/// 校验通过才写成功回执并启动恢复后的 exe；任何一步失败只写失败回执、绝不启动。
/// 脚本保持纯 ASCII：PowerShell 5.1 读取无 BOM 的 UTF-8 会按 ANSI 解码，中文会乱码。
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const RESTORE_SCRIPT: &str = r##"param(
  [Parameter(Mandatory=$true)][string]$BackupDir,
  [Parameter(Mandatory=$true)][string]$InstallRoot,
  [Parameter(Mandatory=$true)][string]$ManifestPath,
  [Parameter(Mandatory=$true)][string]$ReceiptPath,
  [Parameter(Mandatory=$true)][string]$LaunchExe,
  [int]$WaitPid = 0,
  [string]$TargetVersion = "",
  [string]$PreviousVersion = "",
  [switch]$SkipLaunch
)
$ErrorActionPreference = 'Stop'
$script:verifiedCount = 0

function Write-Receipt {
  param([bool]$ok, [string]$errorMessage)
  $errorText = $null
  if (-not [string]::IsNullOrEmpty($errorMessage)) { $errorText = $errorMessage }
  $receipt = @{
    ok = $ok
    completedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    targetVersion = $TargetVersion
    previousVersion = $PreviousVersion
    filesVerified = $script:verifiedCount
    error = $errorText
  } | ConvertTo-Json -Depth 4
  $tmp = $ReceiptPath + ".tmp"
  [System.IO.File]::WriteAllText($tmp, $receipt, (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $tmp -Destination $ReceiptPath -Force
}

try {
  if ($WaitPid -gt 0) {
    $deadline = (Get-Date).AddSeconds(120)
    while (Get-Process -Id $WaitPid -ErrorAction SilentlyContinue) {
      if ((Get-Date) -gt $deadline) { throw "wait for process exit timeout: $WaitPid" }
      Start-Sleep -Milliseconds 300
    }
    Start-Sleep -Milliseconds 500
  }
  $manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $entries = @($manifest.files)
  if ($entries.Count -eq 0) { throw "backup manifest is empty" }
  $exeName = Split-Path -Leaf $LaunchExe
  $ordered = @($entries | Where-Object { [string]$_.path -ne $exeName }) + @($entries | Where-Object { [string]$_.path -eq $exeName })
  $expectedStatic = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $ordered) {
    $rel = [string]$entry.path
    $src = Join-Path $BackupDir $rel
    $dst = Join-Path $InstallRoot $rel
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { throw "backup file missing: $rel" }
    $parent = Split-Path -Parent $dst
    if ($parent -and -not (Test-Path -LiteralPath $parent)) {
      New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    Copy-Item -LiteralPath $src -Destination $dst -Force
    $info = Get-Item -LiteralPath $dst
    if ([int64]$info.Length -ne [int64]$entry.size) { throw "size mismatch after restore: $rel" }
    $actual = (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash.ToLowerInvariant()
    $expected = ([string]$entry.sha256).ToLowerInvariant()
    if ($actual -ne $expected) { throw "hash mismatch after restore: $rel" }
    $script:verifiedCount = $script:verifiedCount + 1
    if ($rel.StartsWith('static/')) { [void]$expectedStatic.Add($rel.Substring(7)) }
  }
  $staticDir = Join-Path $InstallRoot 'static'
  if (Test-Path -LiteralPath $staticDir -PathType Container) {
    Get-ChildItem -LiteralPath $staticDir -Recurse -File | ForEach-Object {
      $rel = $_.FullName.Substring($staticDir.Length).Replace('\','/').TrimStart('/')
      if (-not $expectedStatic.Contains($rel)) {
        Remove-Item -LiteralPath $_.FullName -Force
      }
    }
  }
  Write-Receipt $true ""
  if (-not $SkipLaunch) {
    Start-Process -FilePath $LaunchExe
  }
  exit 0
} catch {
  try { Write-Receipt $false ([string]$_.Exception.Message) } catch { }
  exit 1
}
"##;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RollbackState {
    /// 正在等待验证的新版本（安装后首次启动会写入）。
    pub pending_target_version: Option<String>,
    /// 更新前版本号（用于提示/记录）。
    pub previous_version: Option<String>,
    /// 备份的可执行文件路径（用于自动回滚）。
    pub backup_exe_path: Option<String>,
    /// 备份清单路径（文件列表 + 大小 + SHA-256；旧状态可能没有）。
    #[serde(default)]
    pub backup_manifest_path: Option<String>,
    /// 新版本已连续启动但尚未标记健康的次数。
    pub boot_attempts: u32,
    /// 达到该次数后触发自动回滚。
    pub max_attempts: u32,
    /// 最近一次准备回滚的时间（本地时间字符串，仅记录）。
    pub prepared_at: Option<String>,
    /// 最近一次回滚 helper 的时间（来自回执）。
    #[serde(default)]
    pub last_rollback_at: Option<String>,
    /// 最近一次回滚失败原因（来自回执，供诊断/界面展示）。
    #[serde(default)]
    pub last_rollback_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PayloadFile {
    /// 相对安装根的文件路径（统一使用 `/` 分隔）。
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PayloadManifest {
    target_version: String,
    previous_version: String,
    created_at: String,
    files: Vec<PayloadFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct RollbackReceipt {
    ok: bool,
    #[serde(default)]
    completed_at: Option<String>,
    #[serde(default)]
    target_version: Option<String>,
    #[serde(default)]
    previous_version: Option<String>,
    #[serde(default)]
    files_verified: u32,
    #[serde(default)]
    error: Option<String>,
}

/// `load_state_at` 的读数：状态本体 + 加载诊断（损坏隔离 / 读取失败）。
pub struct LoadedState {
    pub state: RollbackState,
    pub diagnostic: Option<String>,
}

/// `record_boot_attempt_at` 的读数：计数后的状态 + 加载诊断 + 保存失败原因。
pub struct BootAttemptOutcome {
    pub state: RollbackState,
    pub diagnostic: Option<String>,
    pub save_error: Option<String>,
}

/// `run()` 早期启动守卫的结论。
pub enum BootGuard {
    Continue,
    RollbackTriggered,
    RollbackFailed(String),
}

fn app_config_document() -> Option<serde_json::Value> {
    serde_json::from_str(include_str!("../tauri.conf.json")).ok()
}

fn app_identifier() -> &'static str {
    static IDENTIFIER: OnceLock<String> = OnceLock::new();
    IDENTIFIER
        .get_or_init(|| {
            app_config_document()
                .and_then(|doc| {
                    doc.get("identifier")
                        .and_then(|v| v.as_str())
                        .map(str::to_string)
                })
                .unwrap_or_else(|| "com.comfyapp.desktop".to_string())
        })
        .as_str()
}

fn app_version() -> String {
    static VERSION: OnceLock<String> = OnceLock::new();
    VERSION
        .get_or_init(|| {
            app_config_document()
                .and_then(|doc| {
                    doc.get("version")
                        .and_then(|v| v.as_str())
                        .map(str::to_string)
                })
                .unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string())
        })
        .clone()
}

/// 应用配置目录（与 Tauri 的 `app_config_dir()` 同口径：`config_dir()/identifier`）。
///
/// 早期启动守卫发生在 `Builder::build` 之前，此刻还没有 `AppHandle` 可解析路径，
/// 因此直接按同一份 `dirs::config_dir()` 规则推导；单测走显式目录参数，不碰真实目录。
fn state_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join(app_identifier()))
}

fn state_path(dir: &Path) -> PathBuf {
    dir.join(STATE_FILE)
}

fn backup_dir(dir: &Path) -> PathBuf {
    dir.join(BACKUP_DIR)
}

/// 清理更新备份目录与崩溃残留的临时备份目录（仅在状态已确认健康后调用）。
fn cleanup_backup_artifacts(dir: &Path) {
    let backup = backup_dir(dir);
    if backup.exists() {
        if let Err(e) = fs::remove_dir_all(&backup) {
            log::warn!(
                "[ComfyAPP] 清理更新备份目录失败（{}）：{e}",
                backup.display()
            );
        }
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let prefix = format!("{BACKUP_DIR}.staging-");
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with(&prefix) {
            continue;
        }
        let path = entry.path();
        if let Err(e) = fs::remove_dir_all(&path) {
            log::warn!(
                "[ComfyAPP] 清理更新备份临时目录失败（{}）：{e}",
                path.display()
            );
        }
    }
}

fn receipt_path(dir: &Path) -> PathBuf {
    dir.join(RECEIPT_FILE)
}

fn unique_suffix() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{}-{nanos}", std::process::id())
}

fn now_local() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn current_exe_path() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("获取当前可执行文件路径失败：{e}"))
}

fn sidecar_name() -> &'static str {
    if cfg!(windows) {
        "node.exe"
    } else {
        "node"
    }
}

/// 同目录临时文件 + fsync + rename 的原子写入；失败时清掉临时文件。
fn atomic_write_text(path: &Path, text: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("路径没有父目录：{}", path.display()))?;
    fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("state");
    let tmp = parent.join(format!(".{file_name}.tmp-{}", unique_suffix()));
    let write_result = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();
    if let Err(e) = write_result {
        let _ = fs::remove_file(&tmp);
        return Err(format!("写入临时文件失败：{e}"));
    }
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("原子替换文件失败：{e}"));
    }
    #[cfg(unix)]
    {
        if let Ok(dir) = fs::File::open(parent) {
            let _ = dir.sync_all();
        }
    }
    Ok(())
}

fn sha256_file(path: &Path) -> Result<(u64, String), String> {
    let mut file =
        fs::File::open(path).map_err(|e| format!("打开文件失败（{}）：{e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    let mut size = 0u64;
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("读取文件失败（{}）：{e}", path.display()))?;
        if read == 0 {
            break;
        }
        size += read as u64;
        hasher.update(&buffer[..read]);
    }
    let digest = hasher.finalize();
    let sha256 = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    Ok((size, sha256))
}

fn relative_manifest_path(root: &Path, path: &Path) -> Result<String, String> {
    let rel = path
        .strip_prefix(root)
        .map_err(|e| format!("路径不在安装根下（{}）：{e}", path.display()))?;
    let mut parts = Vec::new();
    for component in rel.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_string_lossy().to_string()),
            _ => return Err(format!("清单路径含非法分量：{}", rel.display())),
        }
    }
    if parts.is_empty() {
        return Err(format!("清单路径为空：{}", path.display()));
    }
    Ok(parts.join("/"))
}

fn manifest_path_to_fs(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut out = root.to_path_buf();
    for part in rel.split('/') {
        if part.is_empty() || part == "." || part == ".." || part.contains('\\') {
            return Err(format!("清单路径非法：{rel}"));
        }
        out.push(part);
    }
    Ok(out)
}

fn collect_dir_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| format!("读取目录失败（{}）：{e}", dir.display()))?
    {
        entries.push(entry.map_err(|e| format!("读取目录项失败：{e}"))?);
    }
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let path = entry.path();
        let meta = fs::symlink_metadata(&path)
            .map_err(|e| format!("读取文件属性失败（{}）：{e}", path.display()))?;
        if meta.file_type().is_symlink() {
            return Err(format!("安装载荷含符号链接，拒绝备份：{}", path.display()));
        }
        if meta.is_dir() {
            collect_dir_files(&path, out)?;
        } else if meta.is_file() {
            out.push(path);
        }
    }
    Ok(())
}

fn collect_payload_files(install_root: &Path, exe: &Path) -> Result<Vec<PathBuf>, String> {
    if !exe.is_file() {
        return Err(format!("当前可执行文件不存在：{}", exe.display()));
    }
    let mut files = vec![exe.to_path_buf()];
    let sidecar = install_root.join(sidecar_name());
    if sidecar.is_file() {
        files.push(sidecar);
    } else if cfg!(windows) {
        return Err(format!(
            "安装载荷不完整：缺少 {}（{}）",
            sidecar_name(),
            sidecar.display()
        ));
    }
    let static_dir = install_root.join("static");
    if static_dir.is_dir() {
        collect_dir_files(&static_dir, &mut files)?;
    } else if cfg!(windows) {
        return Err(format!(
            "安装载荷不完整：缺少 static 目录（{}）",
            static_dir.display()
        ));
    }
    Ok(files)
}

fn quarantine_corrupt_state(dir: &Path, path: &Path, reason: &str) -> (RollbackState, String) {
    let quarantine = dir.join(format!("{CORRUPT_STATE_PREFIX}{}.json", unique_suffix()));
    let message = match fs::rename(path, &quarantine) {
        Ok(()) => format!(
            "回滚状态文件损坏（{reason}），已隔离到 {}",
            quarantine.display()
        ),
        Err(e) => format!("回滚状态文件损坏（{reason}），隔离失败：{e}"),
    };
    (RollbackState::default(), message)
}

fn read_receipt_at(dir: &Path) -> Result<Option<RollbackReceipt>, String> {
    let path = receipt_path(dir);
    match fs::read_to_string(&path) {
        Ok(text) => {
            let trimmed = text.trim_start_matches('\u{feff}');
            serde_json::from_str::<RollbackReceipt>(trimmed)
                .map(Some)
                .map_err(|e| format!("解析回滚回执失败：{e}"))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取回滚回执失败：{e}")),
    }
}

fn overlay_receipt(dir: &Path, state: &mut RollbackState) {
    if let Ok(Some(receipt)) = read_receipt_at(dir) {
        if let Some(at) = receipt.completed_at {
            state.last_rollback_at = Some(at);
        }
        if receipt.ok {
            state.last_rollback_error = None;
        } else {
            state.last_rollback_error = receipt
                .error
                .or_else(|| Some("回滚 helper 报告失败".to_string()));
        }
    }
}

pub fn load_state_at(dir: &Path) -> LoadedState {
    let path = state_path(dir);
    let mut loaded = match fs::read_to_string(&path) {
        Ok(text) => match serde_json::from_str::<RollbackState>(&text) {
            Ok(state) => LoadedState {
                state,
                diagnostic: None,
            },
            Err(e) => {
                let (state, diagnostic) =
                    quarantine_corrupt_state(dir, &path, &format!("解析失败：{e}"));
                LoadedState {
                    state,
                    diagnostic: Some(diagnostic),
                }
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => LoadedState {
            state: RollbackState::default(),
            diagnostic: None,
        },
        Err(e) => LoadedState {
            state: RollbackState::default(),
            diagnostic: Some(format!("读取回滚状态失败：{e}")),
        },
    };
    overlay_receipt(dir, &mut loaded.state);
    loaded
}

pub fn save_state_at(dir: &Path, state: &RollbackState) -> Result<(), String> {
    let text =
        serde_json::to_string_pretty(state).map_err(|e| format!("序列化回滚状态失败：{e}"))?;
    atomic_write_text(&state_path(dir), &text)
}

fn load_manifest_at(path: &Path) -> Result<PayloadManifest, String> {
    let text = fs::read_to_string(path)
        .map_err(|e| format!("读取回滚备份清单失败（{}）：{e}", path.display()))?;
    serde_json::from_str::<PayloadManifest>(text.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("解析回滚备份清单失败：{e}"))
}

fn verify_manifest_files(backup_dir: &Path, manifest: &PayloadManifest) -> Result<(), String> {
    if manifest.files.is_empty() {
        return Err("回滚备份清单为空".to_string());
    }
    for entry in &manifest.files {
        let backup_file = manifest_path_to_fs(backup_dir, &entry.path)?;
        let meta = fs::metadata(&backup_file)
            .map_err(|e| format!("回滚备份文件缺失（{}）：{e}", entry.path))?;
        if !meta.is_file() {
            return Err(format!("回滚备份不是文件：{}", entry.path));
        }
        if meta.len() != entry.size {
            return Err(format!("回滚备份大小不符：{}", entry.path));
        }
        let (_, sha256) = sha256_file(&backup_file)?;
        if sha256 != entry.sha256 {
            return Err(format!("回滚备份哈希不符：{}", entry.path));
        }
    }
    Ok(())
}

/// 安装更新前调用：备份完整安装载荷（主 exe + node sidecar + static/）并记录 pending。
pub fn prepare_update_at(
    state_dir: &Path,
    install_root: &Path,
    exe: &Path,
    target_version: String,
    previous_version: String,
) -> Result<RollbackState, String> {
    let files = collect_payload_files(install_root, exe)?;
    let staging = state_dir.join(format!("{BACKUP_DIR}.staging-{}", unique_suffix()));
    fs::create_dir_all(&staging).map_err(|e| format!("创建备份目录失败：{e}"))?;
    let mut entries = Vec::with_capacity(files.len());
    for src in &files {
        let rel = relative_manifest_path(install_root, src)?;
        let dst = manifest_path_to_fs(&staging, &rel)?;
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建备份子目录失败：{e}"))?;
        }
        fs::copy(src, &dst).map_err(|e| format!("备份文件失败（{}）：{e}", src.display()))?;
        let (size, sha256) = sha256_file(&dst)?;
        entries.push(PayloadFile {
            path: rel,
            size,
            sha256,
        });
    }
    let manifest = PayloadManifest {
        target_version: target_version.clone(),
        previous_version: previous_version.clone(),
        created_at: now_local(),
        files: entries,
    };
    let manifest_text =
        serde_json::to_string_pretty(&manifest).map_err(|e| format!("序列化备份清单失败：{e}"))?;
    atomic_write_text(&staging.join(MANIFEST_FILE), &manifest_text)?;

    let backup = backup_dir(state_dir);
    if backup.exists() {
        fs::remove_dir_all(&backup).map_err(|e| format!("清理旧备份目录失败：{e}"))?;
    }
    if let Err(e) = fs::rename(&staging, &backup) {
        let _ = fs::remove_dir_all(&staging);
        return Err(format!("落位备份目录失败：{e}"));
    }

    let exe_name = exe
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "app.exe".to_string());
    let state = RollbackState {
        pending_target_version: Some(target_version),
        previous_version: Some(previous_version),
        backup_exe_path: Some(backup.join(exe_name).to_string_lossy().to_string()),
        backup_manifest_path: Some(backup.join(MANIFEST_FILE).to_string_lossy().to_string()),
        boot_attempts: 0,
        max_attempts: DEFAULT_MAX_ATTEMPTS,
        prepared_at: Some(now_local()),
        last_rollback_at: None,
        last_rollback_error: None,
    };
    save_state_at(state_dir, &state)?;
    Ok(state)
}

pub fn prepare_update(
    _app: &tauri::AppHandle,
    target_version: String,
    previous_version: String,
) -> Result<RollbackState, String> {
    let dir = state_dir().ok_or_else(|| "无法解析应用配置目录".to_string())?;
    let exe = current_exe_path()?;
    let install_root = exe.parent().ok_or_else(|| "无法解析安装目录".to_string())?;
    prepare_update_at(&dir, install_root, &exe, target_version, previous_version)
}

pub fn load_state(_app: &tauri::AppHandle) -> RollbackState {
    let Some(dir) = state_dir() else {
        return RollbackState::default();
    };
    let loaded = load_state_at(&dir);
    if let Some(diagnostic) = loaded.diagnostic {
        log::error!("[ComfyAPP] {diagnostic}");
    }
    loaded.state
}

/// 启动时调用：若存在 pending 更新且当前版本就是目标版本，则计一次启动尝试。
pub fn record_boot_attempt_at(dir: &Path, current_version: &str) -> BootAttemptOutcome {
    let loaded = load_state_at(dir);
    let mut state = loaded.state;
    let mut save_error = None;
    if let Some(target) = state.pending_target_version.clone() {
        // 只对“刚安装的目标版本”计失败启动；版本不匹配说明不是该次更新后的启动。
        if target == current_version {
            state.boot_attempts = state.boot_attempts.saturating_add(1);
            if let Err(e) = save_state_at(dir, &state) {
                save_error = Some(e);
            }
        }
    }
    BootAttemptOutcome {
        state,
        diagnostic: loaded.diagnostic,
        save_error,
    }
}

pub fn should_rollback(state: &RollbackState, current_version: &str) -> bool {
    state
        .pending_target_version
        .as_deref()
        .is_some_and(|v| v == current_version)
        && state.boot_attempts >= state.max_attempts.max(1)
        && state
            .backup_exe_path
            .as_deref()
            .map(|p| Path::new(p).is_file())
            .unwrap_or(false)
}

fn manifest_for_state(
    state: &RollbackState,
    backup_exe: &Path,
) -> Result<(PathBuf, PayloadManifest), String> {
    if let Some(path) = state.backup_manifest_path.as_deref() {
        let manifest_path = PathBuf::from(path);
        let manifest = load_manifest_at(&manifest_path)?;
        return Ok((manifest_path, manifest));
    }
    // 兼容旧状态：只备份过主 exe 的记录没有清单，按当前备份 exe 补一份单文件清单，
    // 仍走同一套大小/哈希校验，不退回无校验复制。
    let backup = backup_exe
        .parent()
        .ok_or_else(|| "回滚备份路径没有父目录".to_string())?;
    let exe_name = backup_exe
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .ok_or_else(|| "回滚备份文件名缺失".to_string())?;
    let (size, sha256) = sha256_file(backup_exe)?;
    let manifest = PayloadManifest {
        target_version: state.pending_target_version.clone().unwrap_or_default(),
        previous_version: state.previous_version.clone().unwrap_or_default(),
        created_at: state.prepared_at.clone().unwrap_or_else(now_local),
        files: vec![PayloadFile {
            path: exe_name,
            size,
            sha256,
        }],
    };
    let manifest_path = backup.join(MANIFEST_FILE);
    let text =
        serde_json::to_string_pretty(&manifest).map_err(|e| format!("序列化备份清单失败：{e}"))?;
    atomic_write_text(&manifest_path, &text)?;
    Ok((manifest_path, manifest))
}

fn verify_rollback_confirmation(
    dir: &Path,
    state: &RollbackState,
    current_exe: &Path,
) -> Result<(), String> {
    let receipt =
        read_receipt_at(dir)?.ok_or_else(|| "回滚尚未确认：缺少 helper 回执".to_string())?;
    if !receipt.ok {
        return Err(format!(
            "回滚未成功：{}",
            receipt
                .error
                .unwrap_or_else(|| "helper 报告失败".to_string())
        ));
    }
    if let Some(path) = state.backup_manifest_path.as_deref() {
        let manifest = load_manifest_at(Path::new(path))?;
        let exe_name = current_exe
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .ok_or_else(|| "当前可执行文件名缺失".to_string())?;
        let entry = manifest
            .files
            .iter()
            .find(|file| file.path == exe_name)
            .ok_or_else(|| format!("回滚清单缺少可执行文件：{exe_name}"))?;
        let (size, sha256) = sha256_file(current_exe)?;
        if size != entry.size || sha256 != entry.sha256 {
            return Err("回滚后主程序与备份清单不一致".to_string());
        }
        let expected = u32::try_from(manifest.files.len()).unwrap_or(u32::MAX);
        if receipt.files_verified < expected {
            return Err(format!(
                "回滚回执只确认了 {} / {} 个文件",
                receipt.files_verified, expected
            ));
        }
        return Ok(());
    }
    if let Some(backup_exe) = state.backup_exe_path.as_deref() {
        let backup = Path::new(backup_exe);
        if backup.is_file() {
            let (backup_size, backup_sha) = sha256_file(backup)?;
            let (exe_size, exe_sha) = sha256_file(current_exe)?;
            if backup_size != exe_size || backup_sha != exe_sha {
                return Err("回滚后主程序与备份不一致".to_string());
            }
        }
    }
    Ok(())
}

/// 前端确认核心服务已健康启动后调用：清除 pending 状态并清理备份产物的磁盘占用。
///
/// 版本不匹配（回滚后运行的是旧版本）时，必须拿到 helper 成功回执且主程序哈希与
/// 备份清单一致才清除；否则保留 pending 与备份供下次重试或人工恢复。
pub fn mark_healthy_at(
    dir: &Path,
    current_version: &str,
    current_exe: &Path,
) -> Result<(), String> {
    let loaded = load_state_at(dir);
    let mut state = loaded.state;
    if state.pending_target_version.is_none()
        && state.boot_attempts == 0
        && state.backup_exe_path.is_none()
    {
        if loaded.diagnostic.is_none() {
            cleanup_backup_artifacts(dir);
        }
        return Ok(());
    }
    if let Some(target) = state.pending_target_version.as_deref() {
        if target != current_version {
            if let Some(previous) = state.previous_version.as_deref() {
                if previous != current_version {
                    return Err(format!(
                        "当前版本 {current_version} 既不等于待确认目标版本 {target}，也不等于回滚前版本 {previous}，保留 pending"
                    ));
                }
            }
            verify_rollback_confirmation(dir, &state, current_exe)?;
        }
    }
    state.pending_target_version = None;
    state.previous_version = None;
    state.backup_exe_path = None;
    state.backup_manifest_path = None;
    state.boot_attempts = 0;
    state.prepared_at = None;
    state.last_rollback_at = None;
    state.last_rollback_error = None;
    save_state_at(dir, &state)?;
    let _ = fs::remove_file(receipt_path(dir));
    cleanup_backup_artifacts(dir);
    Ok(())
}

pub fn mark_healthy(_app: &tauri::AppHandle) -> Result<(), String> {
    let dir = state_dir().ok_or_else(|| "无法解析应用配置目录".to_string())?;
    let exe = current_exe_path()?;
    mark_healthy_at(&dir, &app_version(), &exe)
}

#[cfg(target_os = "windows")]
fn simplify_windows_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{rest}"))
    } else if let Some(rest) = text.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

#[cfg(target_os = "windows")]
struct RestoreHelperSpec<'a> {
    script_path: &'a Path,
    backup_dir: &'a Path,
    install_root: &'a Path,
    manifest_path: &'a Path,
    receipt_path: &'a Path,
    wait_pid: u32,
    launch_exe: &'a Path,
    target_version: &'a str,
    previous_version: &'a str,
    skip_launch: bool,
}

#[cfg(target_os = "windows")]
fn restore_helper_command(spec: &RestoreHelperSpec<'_>) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut command = std::process::Command::new("powershell");
    command
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(simplify_windows_path(spec.script_path))
        .arg("-BackupDir")
        .arg(simplify_windows_path(spec.backup_dir))
        .arg("-InstallRoot")
        .arg(simplify_windows_path(spec.install_root))
        .arg("-ManifestPath")
        .arg(simplify_windows_path(spec.manifest_path))
        .arg("-ReceiptPath")
        .arg(simplify_windows_path(spec.receipt_path))
        .arg("-LaunchExe")
        .arg(simplify_windows_path(spec.launch_exe))
        .arg("-WaitPid")
        .arg(spec.wait_pid.to_string())
        .arg("-TargetVersion")
        .arg(spec.target_version)
        .arg("-PreviousVersion")
        .arg(spec.previous_version);
    if spec.skip_launch {
        command.arg("-SkipLaunch");
    }
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(target_os = "windows")]
fn spawn_windows_restore_helper(
    state_dir: &Path,
    backup_dir: &Path,
    install_root: &Path,
    manifest_path: &Path,
    receipt_path: &Path,
    current_exe: &Path,
    state: &RollbackState,
) -> Result<(), String> {
    let script_path = state_dir.join(RESTORE_SCRIPT_FILE);
    atomic_write_text(&script_path, RESTORE_SCRIPT)?;
    let _ = fs::remove_file(receipt_path);
    let mut command = restore_helper_command(&RestoreHelperSpec {
        script_path: &script_path,
        backup_dir,
        install_root,
        manifest_path,
        receipt_path,
        wait_pid: std::process::id(),
        launch_exe: current_exe,
        target_version: state.pending_target_version.as_deref().unwrap_or(""),
        previous_version: state.previous_version.as_deref().unwrap_or(""),
        skip_launch: false,
    });
    command
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("启动回滚 helper 失败：{e}"))
}

/// 达到失败阈值时尝试回滚。成功则请求当前进程退出（由调用方执行 exit）。
///
/// 这里**不清空** pending 与启动计数：只有 helper 写回执且恢复文件校验通过后，
/// 才由恢复后的进程在健康确认时清除；helper 失败时 pending 保留，下次启动继续重试。
pub fn try_rollback_at(
    state_dir: &Path,
    current_version: &str,
    current_exe: &Path,
) -> Result<bool, String> {
    let loaded = load_state_at(state_dir);
    let state = loaded.state;
    if !should_rollback(&state, current_version) {
        return Ok(false);
    }
    let backup_exe = PathBuf::from(state.backup_exe_path.clone().unwrap_or_default());
    let backup = backup_exe
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| "回滚备份路径没有父目录".to_string())?;
    let (manifest_path, manifest) = manifest_for_state(&state, &backup_exe)?;
    verify_manifest_files(&backup, &manifest)?;

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (state_dir, current_exe, manifest_path);
        Err("自动回滚当前仅支持 Windows 安装包场景".to_string())
    }
    #[cfg(target_os = "windows")]
    {
        let install_root = current_exe
            .parent()
            .ok_or_else(|| "无法解析安装目录".to_string())?;
        spawn_windows_restore_helper(
            state_dir,
            &backup,
            install_root,
            &manifest_path,
            &receipt_path(state_dir),
            current_exe,
            &state,
        )?;
        Ok(true)
    }
}

/// `run()` 早期的启动守卫：在任何版本相关初始化 / `Builder::build` 之前计入本次
/// 启动尝试并检查是否达到回滚阈值；达到则启动 helper 并让调用方退出当前进程。
pub fn early_boot_guard(project_root: &str) -> BootGuard {
    let version = app_version();
    let Some(dir) = state_dir() else {
        report_boot_problem(project_root, "无法解析应用配置目录，更新回滚状态不可用");
        return BootGuard::Continue;
    };
    let outcome = record_boot_attempt_at(&dir, &version);
    if let Some(diagnostic) = outcome.diagnostic.as_deref() {
        report_boot_problem(project_root, diagnostic);
    }
    if let Some(error) = outcome.save_error.as_deref() {
        report_boot_problem(project_root, &format!("更新回滚状态保存失败：{error}"));
    }
    if !should_rollback(&outcome.state, &version) {
        return BootGuard::Continue;
    }
    let exe = match current_exe_path() {
        Ok(path) => path,
        Err(e) => return BootGuard::RollbackFailed(format!("自动回滚失败：{e}")),
    };
    match try_rollback_at(&dir, &version, &exe) {
        Ok(true) => BootGuard::RollbackTriggered,
        Ok(false) => BootGuard::Continue,
        Err(e) => {
            let message = format!("自动回滚失败：{e}");
            report_boot_problem(project_root, &message);
            BootGuard::RollbackFailed(message)
        }
    }
}

fn report_boot_problem(project_root: &str, message: &str) {
    eprintln!("[ComfyAPP] {message}");
    log::error!("[ComfyAPP] {message}");
    crate::shell_launch::log_launch_line(project_root, "error", message);
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "comfyapp-updater-{tag}-{}-{}",
                std::process::id(),
                unique_suffix()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    struct Fixture {
        state: TestDir,
        install: TestDir,
        exe: PathBuf,
    }

    fn fixture(tag: &str) -> Fixture {
        let state = TestDir::new(&format!("{tag}-state"));
        let install = TestDir::new(&format!("{tag}-install"));
        let root = install.path();
        let exe = root.join("app.exe");
        fs::write(&exe, b"old-exe").unwrap();
        fs::write(root.join(sidecar_name()), b"old-node").unwrap();
        fs::create_dir_all(root.join("static").join("chunks")).unwrap();
        fs::write(root.join("static").join("index.html"), b"<html>old</html>").unwrap();
        fs::write(root.join("static").join("chunks").join("a.js"), b"old-js").unwrap();
        Fixture {
            state,
            install,
            exe,
        }
    }

    #[cfg(target_os = "windows")]
    fn write_new_version(root: &Path) {
        fs::write(root.join("app.exe"), b"new-exe").unwrap();
        fs::write(root.join(sidecar_name()), b"new-node").unwrap();
        fs::write(root.join("static").join("index.html"), b"<html>new</html>").unwrap();
        fs::write(root.join("static").join("chunks").join("a.js"), b"new-js").unwrap();
        fs::write(root.join("static").join("new.js"), b"extra").unwrap();
    }

    fn write_receipt(dir: &Path, ok: bool, verified: u32, error: Option<&str>) {
        let receipt = RollbackReceipt {
            ok,
            completed_at: Some("2027-01-01 00:00:00".to_string()),
            target_version: Some("2.0.0".to_string()),
            previous_version: Some("1.0.0".to_string()),
            files_verified: verified,
            error: error.map(str::to_string),
        };
        fs::write(receipt_path(dir), serde_json::to_string(&receipt).unwrap()).unwrap();
    }

    fn fn_body(marker: &str) -> String {
        let src = include_str!("updater_rollback.rs");
        let start = src
            .find(marker)
            .unwrap_or_else(|| panic!("找不到 {marker}"));
        let rest = &src[start..];
        rest[..rest.find("\n}\n").unwrap()].to_string()
    }

    fn pending_state(boot_attempts: u32, max_attempts: u32, backup_exists: bool) -> RollbackState {
        let backup = if backup_exists {
            let p = std::env::temp_dir().join(format!(
                "comfyapp-rollback-test-backup-{}.exe",
                unique_suffix()
            ));
            let _ = std::fs::write(&p, b"backup");
            Some(p.to_string_lossy().to_string())
        } else {
            Some("G:/__missing__/nope.exe".to_string())
        };
        RollbackState {
            pending_target_version: Some("1.2.0".to_string()),
            previous_version: Some("1.1.0".to_string()),
            backup_exe_path: backup,
            backup_manifest_path: None,
            boot_attempts,
            max_attempts,
            prepared_at: None,
            last_rollback_at: None,
            last_rollback_error: None,
        }
    }

    #[test]
    fn should_rollback_when_attempts_reach_threshold_and_backup_exists() {
        let state = pending_state(3, 3, true);
        assert!(should_rollback(&state, "1.2.0"));
    }

    #[test]
    fn should_not_rollback_before_threshold() {
        let state = pending_state(2, 3, true);
        assert!(!should_rollback(&state, "1.2.0"));
    }

    #[test]
    fn should_not_rollback_without_pending_version() {
        let mut state = pending_state(5, 3, true);
        state.pending_target_version = None;
        assert!(!should_rollback(&state, "1.2.0"));
    }

    #[test]
    fn should_not_rollback_when_backup_missing() {
        let state = pending_state(3, 3, false);
        assert!(!should_rollback(&state, "1.2.0"));
    }

    #[test]
    fn should_not_rollback_when_current_version_mismatch() {
        let state = pending_state(3, 3, true);
        assert!(!should_rollback(&state, "1.1.0"));
    }

    #[test]
    fn prepare_update_backs_up_full_payload_with_manifest() {
        let fx = fixture("prepare");
        let state = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        assert_eq!(state.pending_target_version.as_deref(), Some("2.0.0"));
        assert_eq!(state.previous_version.as_deref(), Some("1.0.0"));
        assert!(state
            .backup_exe_path
            .as_deref()
            .is_some_and(|p| Path::new(p).is_file()));
        let manifest_path = PathBuf::from(state.backup_manifest_path.clone().unwrap());
        let manifest = load_manifest_at(&manifest_path).unwrap();
        assert_eq!(manifest.target_version, "2.0.0");
        assert_eq!(manifest.previous_version, "1.0.0");
        let paths: Vec<&str> = manifest.files.iter().map(|f| f.path.as_str()).collect();
        assert!(paths.contains(&"app.exe"), "{paths:?}");
        assert!(paths.contains(&sidecar_name()), "{paths:?}");
        assert!(paths.contains(&"static/index.html"), "{paths:?}");
        assert!(paths.contains(&"static/chunks/a.js"), "{paths:?}");
        for entry in &manifest.files {
            let backup_file =
                manifest_path_to_fs(&backup_dir(fx.state.path()), &entry.path).unwrap();
            assert!(backup_file.is_file(), "{}", entry.path);
            let (size, sha256) = sha256_file(&backup_file).unwrap();
            assert_eq!(size, entry.size);
            assert_eq!(sha256, entry.sha256);
        }
        verify_manifest_files(&backup_dir(fx.state.path()), &manifest).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn prepare_update_rejects_incomplete_payload() {
        let fx = fixture("incomplete-sidecar");
        fs::remove_file(fx.install.path().join(sidecar_name())).unwrap();
        let err = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap_err();
        assert!(
            err.contains("安装载荷不完整") && err.contains("node"),
            "{err}"
        );

        let fx = fixture("incomplete-static");
        fs::remove_dir_all(fx.install.path().join("static")).unwrap();
        let err = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap_err();
        assert!(
            err.contains("安装载荷不完整") && err.contains("static"),
            "{err}"
        );
    }

    #[test]
    fn state_roundtrip_is_atomic_and_leaves_no_temp_file() {
        let dir = TestDir::new("atomic");
        let mut state = RollbackState {
            pending_target_version: Some("2.0.0".to_string()),
            previous_version: Some("1.0.0".to_string()),
            backup_exe_path: Some("backup/app.exe".to_string()),
            backup_manifest_path: Some("backup/manifest.json".to_string()),
            boot_attempts: 1,
            max_attempts: 3,
            prepared_at: Some("2027-01-01 00:00:00".to_string()),
            last_rollback_at: None,
            last_rollback_error: None,
        };
        save_state_at(dir.path(), &state).unwrap();
        assert_eq!(load_state_at(dir.path()).state, state);
        state.boot_attempts = 2;
        save_state_at(dir.path(), &state).unwrap();
        assert_eq!(load_state_at(dir.path()).state, state);
        let leftovers: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .filter(|name| name.contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }

    #[test]
    fn load_state_quarantines_corrupt_or_truncated_json() {
        for (tag, body) in [
            ("truncated", "{\"pendingTargetVersion\":\"2.0.0\","),
            ("garbage", "not json"),
        ] {
            let dir = TestDir::new(tag);
            let path = state_path(dir.path());
            fs::write(&path, body).unwrap();
            let loaded = load_state_at(dir.path());
            assert_eq!(loaded.state, RollbackState::default());
            let diagnostic = loaded.diagnostic.expect("损坏状态必须留下诊断");
            assert!(
                diagnostic.contains("损坏") && diagnostic.contains("隔离"),
                "{diagnostic}"
            );
            assert!(!path.exists(), "损坏文件必须移走隔离");
            let quarantined: Vec<PathBuf> = fs::read_dir(dir.path())
                .unwrap()
                .map(|e| e.unwrap().path())
                .filter(|p| {
                    p.file_name()
                        .is_some_and(|n| n.to_string_lossy().starts_with(CORRUPT_STATE_PREFIX))
                })
                .collect();
            assert_eq!(quarantined.len(), 1);
            assert_eq!(fs::read_to_string(&quarantined[0]).unwrap(), body);
        }
    }

    #[test]
    fn save_state_reports_write_failure_and_cleans_temp() {
        let dir = TestDir::new("save-fail");
        fs::create_dir_all(state_path(dir.path())).unwrap();
        let state = RollbackState::default();
        let err = save_state_at(dir.path(), &state).unwrap_err();
        assert!(err.contains("原子替换") || err.contains("写入"), "{err}");
        let leftovers: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .filter(|name| name.contains(".tmp-"))
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
        let loaded = load_state_at(dir.path());
        assert!(loaded.diagnostic.is_some());
    }

    #[test]
    fn load_state_overlays_failed_receipt_error() {
        let dir = TestDir::new("receipt-overlay");
        let state = RollbackState {
            pending_target_version: Some("2.0.0".to_string()),
            ..RollbackState::default()
        };
        save_state_at(dir.path(), &state).unwrap();
        write_receipt(dir.path(), false, 0, Some("copy failed"));
        let loaded = load_state_at(dir.path());
        assert_eq!(
            loaded.state.last_rollback_error.as_deref(),
            Some("copy failed")
        );
        assert_eq!(
            loaded.state.last_rollback_at.as_deref(),
            Some("2027-01-01 00:00:00")
        );
    }

    #[test]
    fn boot_attempts_reach_threshold_without_app_setup() {
        let fx = fixture("boot");
        prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        for attempt in 1..=3 {
            let outcome = record_boot_attempt_at(fx.state.path(), "2.0.0");
            assert!(outcome.diagnostic.is_none());
            assert!(outcome.save_error.is_none());
            assert_eq!(outcome.state.boot_attempts, attempt);
            assert_eq!(
                should_rollback(&outcome.state, "2.0.0"),
                attempt == 3,
                "第 {attempt} 次启动后 should_rollback 判定不符"
            );
        }
        let other = record_boot_attempt_at(fx.state.path(), "1.0.0");
        assert_eq!(other.state.boot_attempts, 3, "版本不匹配不计失败启动");
    }

    #[test]
    fn mark_healthy_requires_confirmed_rollback_for_old_version() {
        let fx = fixture("healthy-confirm");
        let state = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        let manifest_path = PathBuf::from(state.backup_manifest_path.clone().unwrap());
        let manifest = load_manifest_at(&manifest_path).unwrap();
        let total = u32::try_from(manifest.files.len()).unwrap();
        let backup_exe = PathBuf::from(state.backup_exe_path.clone().unwrap());

        let err = mark_healthy_at(fx.state.path(), "1.0.0", &fx.exe).unwrap_err();
        assert!(err.contains("缺少 helper 回执"), "{err}");
        assert_eq!(
            load_state_at(fx.state.path())
                .state
                .pending_target_version
                .as_deref(),
            Some("2.0.0")
        );

        write_receipt(fx.state.path(), false, 0, Some("copy failed"));
        let err = mark_healthy_at(fx.state.path(), "1.0.0", &fx.exe).unwrap_err();
        assert!(err.contains("copy failed"), "{err}");

        fs::write(&fx.exe, b"new-exe").unwrap();
        write_receipt(fx.state.path(), true, total, None);
        let err = mark_healthy_at(fx.state.path(), "1.0.0", &fx.exe).unwrap_err();
        assert!(err.contains("不一致"), "{err}");

        fs::copy(&backup_exe, &fx.exe).unwrap();
        write_receipt(fx.state.path(), true, total.saturating_sub(1), None);
        let err = mark_healthy_at(fx.state.path(), "1.0.0", &fx.exe).unwrap_err();
        assert!(err.contains("只确认"), "{err}");

        write_receipt(fx.state.path(), true, total, None);
        mark_healthy_at(fx.state.path(), "1.0.0", &fx.exe).unwrap();
        let loaded = load_state_at(fx.state.path());
        assert_eq!(loaded.state.pending_target_version, None);
        assert_eq!(loaded.state.boot_attempts, 0);
        assert!(!receipt_path(fx.state.path()).exists());
        assert!(
            !backup_dir(fx.state.path()).exists(),
            "回滚确认清除 pending 后必须删除备份目录"
        );
    }

    #[test]
    fn mark_healthy_for_target_version_cleans_backup_and_staging() {
        let fx = fixture("healthy-cleanup");
        prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        let staging = fx
            .state
            .path()
            .join(format!("{BACKUP_DIR}.staging-leftover"));
        fs::create_dir_all(&staging).unwrap();
        fs::write(staging.join("app.exe"), b"stale").unwrap();
        assert!(backup_dir(fx.state.path()).is_dir());
        assert!(staging.is_dir());

        mark_healthy_at(fx.state.path(), "2.0.0", &fx.exe).unwrap();

        let loaded = load_state_at(fx.state.path());
        assert_eq!(loaded.state.pending_target_version, None);
        assert_eq!(loaded.state.backup_exe_path, None);
        assert_eq!(loaded.state.backup_manifest_path, None);
        assert!(!backup_dir(fx.state.path()).exists());
        assert!(!staging.exists());
    }

    #[test]
    fn mark_healthy_rejects_unrelated_version_and_keeps_backup() {
        let fx = fixture("healthy-version-mismatch");
        let state = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        let manifest_path = PathBuf::from(state.backup_manifest_path.clone().unwrap());
        let total = u32::try_from(load_manifest_at(&manifest_path).unwrap().files.len()).unwrap();
        write_receipt(fx.state.path(), true, total, None);

        let err = mark_healthy_at(fx.state.path(), "3.0.0", &fx.exe).unwrap_err();
        assert!(err.contains("当前版本 3.0.0"), "{err}");
        let loaded = load_state_at(fx.state.path());
        assert_eq!(
            loaded.state.pending_target_version.as_deref(),
            Some("2.0.0")
        );
        assert!(backup_dir(fx.state.path()).exists());
        assert!(receipt_path(fx.state.path()).exists());
    }

    #[test]
    fn mark_healthy_without_pending_cleans_stale_backup_artifacts() {
        let dir = TestDir::new("healthy-stale");
        let backup = backup_dir(dir.path());
        fs::create_dir_all(backup.join("static")).unwrap();
        fs::write(backup.join("app.exe"), b"stale").unwrap();
        let staging = dir.path().join(format!("{BACKUP_DIR}.staging-stale"));
        fs::create_dir_all(&staging).unwrap();

        mark_healthy_at(dir.path(), "1.0.0", Path::new("unused.exe")).unwrap();

        assert!(!backup.exists());
        assert!(!staging.exists());
    }

    #[test]
    fn manifest_verification_rejects_tampered_or_missing_backup() {
        let fx = fixture("tamper");
        let state = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        let manifest_path = PathBuf::from(state.backup_manifest_path.clone().unwrap());
        let manifest = load_manifest_at(&manifest_path).unwrap();
        let backup = backup_dir(fx.state.path());

        let index_backup = backup.join("static").join("index.html");
        fs::write(&index_backup, b"<html>bad</html>").unwrap();
        let err = verify_manifest_files(&backup, &manifest).unwrap_err();
        assert!(err.contains("哈希不符"), "{err}");

        fs::write(&index_backup, b"<html>old</html>").unwrap();
        fs::remove_file(backup.join(sidecar_name())).unwrap();
        let err = verify_manifest_files(&backup, &manifest).unwrap_err();
        assert!(err.contains("缺失"), "{err}");
    }

    #[test]
    fn try_rollback_rejects_tampered_backup_and_keeps_pending() {
        let fx = fixture("try-reject");
        let mut state = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        state.boot_attempts = 3;
        save_state_at(fx.state.path(), &state).unwrap();
        fs::write(
            backup_dir(fx.state.path())
                .join("static")
                .join("index.html"),
            b"<html>bad</html>",
        )
        .unwrap();
        let err = try_rollback_at(fx.state.path(), "2.0.0", &fx.exe).unwrap_err();
        assert!(err.contains("哈希不符"), "{err}");
        let loaded = load_state_at(fx.state.path());
        assert_eq!(
            loaded.state.pending_target_version.as_deref(),
            Some("2.0.0")
        );
        assert_eq!(loaded.state.boot_attempts, 3);
    }

    #[test]
    fn try_rollback_does_not_clear_pending_before_confirmation() {
        let body = fn_body("pub fn try_rollback_at");
        assert!(!body.contains("pending_target_version = None"), "{body}");
        assert!(!body.contains("boot_attempts = 0"), "{body}");
        assert!(body.contains("verify_manifest_files"), "{body}");
    }

    #[test]
    fn restore_script_is_terminating_and_gates_launch_on_receipt() {
        assert!(RESTORE_SCRIPT.contains("$ErrorActionPreference = 'Stop'"));
        assert!(RESTORE_SCRIPT.contains("try {"));
        assert!(RESTORE_SCRIPT.contains("} catch {"));
        assert!(RESTORE_SCRIPT.contains("Write-Receipt $false"));
        assert!(RESTORE_SCRIPT.contains("Write-Receipt $true"));
        assert!(RESTORE_SCRIPT.contains("Get-FileHash -LiteralPath $dst -Algorithm SHA256"));
        let copy_at = RESTORE_SCRIPT.find("Copy-Item -LiteralPath $src").unwrap();
        let hash_at = RESTORE_SCRIPT
            .find("Get-FileHash -LiteralPath $dst")
            .unwrap();
        let success_at = RESTORE_SCRIPT.find("Write-Receipt $true").unwrap();
        let launch_at = RESTORE_SCRIPT
            .find("Start-Process -FilePath $LaunchExe")
            .unwrap();
        assert!(copy_at < hash_at && hash_at < success_at && success_at < launch_at);
        let catch_at = RESTORE_SCRIPT.find("} catch {").unwrap();
        let catch_body = &RESTORE_SCRIPT[catch_at..];
        assert!(!catch_body.contains("Start-Process"), "{catch_body}");
        assert!(
            !RESTORE_SCRIPT.contains("; Start-Process"),
            "不得回到非终止复制后直接启动"
        );
    }

    #[cfg(windows)]
    #[test]
    fn restore_helper_restores_full_payload_and_removes_extra_files() {
        let fx = fixture("helper-ok");
        let state = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        let manifest_path = PathBuf::from(state.backup_manifest_path.clone().unwrap());
        let manifest = load_manifest_at(&manifest_path).unwrap();
        let total = u32::try_from(manifest.files.len()).unwrap();
        write_new_version(fx.install.path());

        let script_path = fx.state.path().join(RESTORE_SCRIPT_FILE);
        atomic_write_text(&script_path, RESTORE_SCRIPT).unwrap();
        let receipt = receipt_path(fx.state.path());
        let mut command = restore_helper_command(&RestoreHelperSpec {
            script_path: &script_path,
            backup_dir: &backup_dir(fx.state.path()),
            install_root: fx.install.path(),
            manifest_path: &manifest_path,
            receipt_path: &receipt,
            wait_pid: 0,
            launch_exe: &fx.exe,
            target_version: "2.0.0",
            previous_version: "1.0.0",
            skip_launch: true,
        });
        let status = command.status().unwrap();
        assert!(status.success(), "{status:?}");
        let parsed = read_receipt_at(fx.state.path()).unwrap().unwrap();
        assert!(parsed.ok);
        assert_eq!(parsed.files_verified, total);
        assert_eq!(parsed.error, None);
        assert_eq!(fs::read(&fx.exe).unwrap(), b"old-exe");
        assert_eq!(
            fs::read(fx.install.path().join(sidecar_name())).unwrap(),
            b"old-node"
        );
        assert_eq!(
            fs::read(fx.install.path().join("static").join("index.html")).unwrap(),
            b"<html>old</html>"
        );
        assert_eq!(
            fs::read(fx.install.path().join("static").join("chunks").join("a.js")).unwrap(),
            b"old-js"
        );
        assert!(!fx.install.path().join("static").join("new.js").exists());
    }

    #[cfg(windows)]
    #[test]
    fn restore_helper_failure_keeps_bad_exe_and_pending_then_retries() {
        use std::os::windows::fs::OpenOptionsExt;

        let fx = fixture("helper-fail");
        let state = prepare_update_at(
            fx.state.path(),
            fx.install.path(),
            &fx.exe,
            "2.0.0".to_string(),
            "1.0.0".to_string(),
        )
        .unwrap();
        let manifest_path = PathBuf::from(state.backup_manifest_path.clone().unwrap());
        let manifest = load_manifest_at(&manifest_path).unwrap();
        let total = u32::try_from(manifest.files.len()).unwrap();
        write_new_version(fx.install.path());

        let script_path = fx.state.path().join(RESTORE_SCRIPT_FILE);
        atomic_write_text(&script_path, RESTORE_SCRIPT).unwrap();
        let receipt = receipt_path(fx.state.path());
        let locked_path = fx.install.path().join(sidecar_name());
        let lock = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .share_mode(0)
            .open(&locked_path)
            .unwrap();

        let mut command = restore_helper_command(&RestoreHelperSpec {
            script_path: &script_path,
            backup_dir: &backup_dir(fx.state.path()),
            install_root: fx.install.path(),
            manifest_path: &manifest_path,
            receipt_path: &receipt,
            wait_pid: 0,
            launch_exe: &fx.exe,
            target_version: "2.0.0",
            previous_version: "1.0.0",
            skip_launch: false,
        });
        let status = command.status().unwrap();
        assert!(!status.success());
        let parsed = read_receipt_at(fx.state.path()).unwrap().unwrap();
        assert!(!parsed.ok);
        assert!(parsed.error.is_some());
        assert!(parsed.files_verified < total);
        assert_eq!(
            fs::read(&fx.exe).unwrap(),
            b"new-exe",
            "失败时坏 exe 必须原样保留"
        );
        let loaded = load_state_at(fx.state.path());
        assert_eq!(
            loaded.state.pending_target_version.as_deref(),
            Some("2.0.0")
        );
        assert_eq!(loaded.state.boot_attempts, 0);

        drop(lock);
        let mut retry = restore_helper_command(&RestoreHelperSpec {
            script_path: &script_path,
            backup_dir: &backup_dir(fx.state.path()),
            install_root: fx.install.path(),
            manifest_path: &manifest_path,
            receipt_path: &receipt,
            wait_pid: 0,
            launch_exe: &fx.exe,
            target_version: "2.0.0",
            previous_version: "1.0.0",
            skip_launch: true,
        });
        let retry_status = retry.status().unwrap();
        assert!(retry_status.success(), "{retry_status:?}");
        let parsed = read_receipt_at(fx.state.path()).unwrap().unwrap();
        assert!(parsed.ok);
        assert_eq!(parsed.files_verified, total);
        assert_eq!(fs::read(&fx.exe).unwrap(), b"old-exe");
    }
}
