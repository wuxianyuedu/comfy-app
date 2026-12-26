use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;

const STATE_FILE: &str = "updater-rollback.json";
const BACKUP_DIR: &str = "updater-backup";
const DEFAULT_MAX_ATTEMPTS: u32 = 3;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RollbackState {
    /// 正在等待验证的新版本（安装后首次启动会写入）。
    pub pending_target_version: Option<String>,
    /// 更新前版本号（用于提示/记录）。
    pub previous_version: Option<String>,
    /// 备份的可执行文件路径（用于自动回滚）。
    pub backup_exe_path: Option<String>,
    /// 新版本已连续启动但尚未标记健康的次数。
    pub boot_attempts: u32,
    /// 达到该次数后触发自动回滚。
    pub max_attempts: u32,
    /// 最近一次准备回滚的时间（本地时间字符串，仅记录）。
    pub prepared_at: Option<String>,
}

fn state_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok()
}

fn state_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(state_dir(app)?.join(STATE_FILE))
}

fn backup_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    Some(state_dir(app)?.join(BACKUP_DIR))
}

pub fn load_state(app: &tauri::AppHandle) -> RollbackState {
    let Some(path) = state_path(app) else {
        return RollbackState::default();
    };
    let Ok(text) = fs::read_to_string(path) else {
        return RollbackState::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn save_state(app: &tauri::AppHandle, state: &RollbackState) -> Result<(), String> {
    let dir = state_dir(app).ok_or_else(|| "无法解析应用配置目录".to_string())?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建回滚状态目录失败：{e}"))?;
    let path = dir.join(STATE_FILE);
    let text =
        serde_json::to_string_pretty(state).map_err(|e| format!("序列化回滚状态失败：{e}"))?;
    fs::write(&path, text).map_err(|e| format!("写入回滚状态失败：{e}"))
}

fn now_local() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn current_exe_path() -> Result<PathBuf, String> {
    std::env::current_exe().map_err(|e| format!("获取当前可执行文件路径失败：{e}"))
}

fn copy_backup(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建备份目录失败：{e}"))?;
    }
    fs::copy(src, dst).map_err(|e| format!("备份当前版本失败：{e}"))?;
    Ok(())
}

/// 安装更新前调用：备份当前可执行文件并记录 pending 状态。
pub fn prepare_update(
    app: &tauri::AppHandle,
    target_version: String,
    previous_version: String,
) -> Result<RollbackState, String> {
    let exe = current_exe_path()?;
    let dir = backup_dir(app).ok_or_else(|| "无法解析备份目录".to_string())?;
    let file_name = exe
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "app-backup".to_string());
    let backup = dir.join(file_name);
    copy_backup(&exe, &backup)?;

    let state = RollbackState {
        pending_target_version: Some(target_version),
        previous_version: Some(previous_version),
        backup_exe_path: Some(backup.to_string_lossy().to_string()),
        boot_attempts: 0,
        max_attempts: DEFAULT_MAX_ATTEMPTS,
        prepared_at: Some(now_local()),
    };
    save_state(app, &state)?;
    Ok(state)
}

/// 启动时调用：若存在 pending 更新且当前版本就是目标版本，则计一次启动尝试。
pub fn mark_boot_started(app: &tauri::AppHandle, current_version: &str) -> RollbackState {
    let mut state = load_state(app);
    let Some(target) = state.pending_target_version.clone() else {
        return state;
    };
    // 只对“刚安装的目标版本”计失败启动；版本不匹配说明不是该次更新后的启动。
    if target != current_version {
        return state;
    }
    state.boot_attempts = state.boot_attempts.saturating_add(1);
    let _ = save_state(app, &state);
    state
}

/// 前端确认应用已健康启动后调用：清除 pending 状态。
pub fn mark_healthy(app: &tauri::AppHandle) -> Result<(), String> {
    let mut state = load_state(app);
    if state.pending_target_version.is_none() && state.boot_attempts == 0 {
        return Ok(());
    }
    state.pending_target_version = None;
    state.previous_version = None;
    state.backup_exe_path = None;
    state.boot_attempts = 0;
    state.prepared_at = None;
    save_state(app, &state)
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

#[cfg(target_os = "windows")]
fn spawn_windows_restore_and_exit(backup: &Path, current: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let pid = std::process::id();
    // 等当前进程退出后再覆盖 exe，然后重启。用 PowerShell 做一次性 helper。
    let script = format!(
        "$pidToWait={pid}; \
         while(Get-Process -Id $pidToWait -ErrorAction SilentlyContinue){{ Start-Sleep -Milliseconds 300 }}; \
         Start-Sleep -Milliseconds 500; \
         Copy-Item -LiteralPath '{}' -Destination '{}' -Force; \
         Start-Process -FilePath '{}'",
        backup.to_string_lossy().replace('\'', "''"),
        current.to_string_lossy().replace('\'', "''"),
        current.to_string_lossy().replace('\'', "''"),
    );
    std::process::Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &script,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("启动回滚 helper 失败：{e}"))?;
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn spawn_windows_restore_and_exit(_backup: &Path, _current: &Path) -> Result<(), String> {
    Err("自动回滚当前仅支持 Windows 安装包场景".to_string())
}

/// 达到失败阈值时尝试回滚。成功则请求当前进程退出（由调用方执行 exit）。
pub fn try_rollback(app: &tauri::AppHandle, current_version: &str) -> Result<bool, String> {
    let mut state = load_state(app);
    if !should_rollback(&state, current_version) {
        return Ok(false);
    }
    let backup = PathBuf::from(state.backup_exe_path.clone().unwrap_or_default());
    let current = current_exe_path()?;
    if !backup.is_file() {
        return Err("回滚备份不存在，无法自动回退".to_string());
    }
    spawn_windows_restore_and_exit(&backup, &current)?;
    // 标记为已触发回滚，避免循环。
    state.pending_target_version = None;
    state.boot_attempts = 0;
    state.prepared_at = Some(format!("rollback-triggered-at {}", now_local()));
    let _ = save_state(app, &state);
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pending_state(boot_attempts: u32, max_attempts: u32, backup_exists: bool) -> RollbackState {
        let backup = if backup_exists {
            let p = std::env::temp_dir().join("comfyapp-rollback-test-backup.exe");
            let _ = std::fs::write(&p, b"backup");
            Some(p.to_string_lossy().to_string())
        } else {
            Some("G:/__missing__/nope.exe".to_string())
        };
        RollbackState {
            pending_target_version: Some("1.2.0".to_string()),
            previous_version: Some("1.1.0".to_string()),
            backup_exe_path: backup,
            boot_attempts,
            max_attempts,
            prepared_at: None,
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
}
