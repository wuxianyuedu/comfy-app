//! 壳侧 Tauri command 的结构化错误。
//!
//! 前端通过 `invoke` 收到的 reject 值需要能按 `code` 分支；把所有命令的
//! `Result<_, String>` 统一换成带稳定 `code` 的 [`ShellCommandError`]，但不引入
//! `thiserror` / `anyhow`：这层只需要一个可序列化的信封。`code` 词表的唯一
//! 事实源是本文件；前端同名映射在 `src/lib/shell/shell-command-error.ts`，
//! 两侧由 TS 用例对读本文件钉一致。

use std::fmt;

pub const CODE_WINDOW_NOT_FOUND: &str = "shell.window_not_found";
pub const CODE_INVALID_URL: &str = "shell.invalid_url";
pub const CODE_UNSUPPORTED_URL_SCHEME: &str = "shell.unsupported_url_scheme";
pub const CODE_NAVIGATE_FAILED: &str = "shell.navigate_failed";
pub const CODE_WINDOW_OPERATION_FAILED: &str = "shell.window_operation_failed";
pub const CODE_WINDOW_BUILD_FAILED: &str = "shell.window_build_failed";
pub const CODE_LAUNCH_STATUS_READ_FAILED: &str = "shell.launch_status_read_failed";
pub const CODE_TASK_FAILED: &str = "shell.task_failed";
pub const CODE_DEVTOOLS_DISABLED: &str = "shell.devtools_disabled";

/// 所有对前端可见的错误码（顺序即词表；测试据此判唯一性）。
#[cfg(test)]
pub const ALL_CODES: &[&str] = &[
    CODE_WINDOW_NOT_FOUND,
    CODE_INVALID_URL,
    CODE_UNSUPPORTED_URL_SCHEME,
    CODE_NAVIGATE_FAILED,
    CODE_WINDOW_OPERATION_FAILED,
    CODE_WINDOW_BUILD_FAILED,
    CODE_LAUNCH_STATUS_READ_FAILED,
    CODE_TASK_FAILED,
    CODE_DEVTOOLS_DISABLED,
];

/// Tauri command 的错误信封：`code` 稳定可分支，`message` 面向日志与提示文案。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ShellCommandError {
    pub code: &'static str,
    pub message: String,
}

impl ShellCommandError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn window_not_found(label: &str) -> Self {
        Self::new(CODE_WINDOW_NOT_FOUND, format!("找不到应用窗口 {label}"))
    }

    pub fn invalid_url(message: impl Into<String>) -> Self {
        Self::new(CODE_INVALID_URL, message)
    }

    pub fn unsupported_url_scheme(message: impl Into<String>) -> Self {
        Self::new(CODE_UNSUPPORTED_URL_SCHEME, message)
    }

    pub fn navigate_failed(message: impl Into<String>) -> Self {
        Self::new(CODE_NAVIGATE_FAILED, message)
    }

    pub fn window_operation_failed(message: impl Into<String>) -> Self {
        Self::new(CODE_WINDOW_OPERATION_FAILED, message)
    }

    pub fn window_build_failed(message: impl Into<String>) -> Self {
        Self::new(CODE_WINDOW_BUILD_FAILED, message)
    }

    pub fn launch_status_read_failed(message: impl Into<String>) -> Self {
        Self::new(CODE_LAUNCH_STATUS_READ_FAILED, message)
    }

    pub fn task_failed(message: impl Into<String>) -> Self {
        Self::new(CODE_TASK_FAILED, message)
    }

    pub fn devtools_disabled() -> Self {
        Self::new(
            CODE_DEVTOOLS_DISABLED,
            "当前壳未启用 devtools（重编时加 --features devtools）",
        )
    }
}

impl fmt::Display for ShellCommandError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "[{}] {}", self.code, self.message)
    }
}

impl std::error::Error for ShellCommandError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_code_and_message_for_frontend_branching() {
        let value = serde_json::to_value(ShellCommandError::devtools_disabled()).unwrap();
        assert_eq!(value["code"], serde_json::json!(CODE_DEVTOOLS_DISABLED));
        assert!(value["message"]
            .as_str()
            .unwrap()
            .contains("未启用 devtools"));
    }

    #[test]
    fn code_vocabulary_is_namespaced_and_unique() {
        for code in ALL_CODES {
            assert!(code.starts_with("shell."), "错误码缺少 shell. 前缀：{code}");
        }
        let mut sorted = ALL_CODES.to_vec();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), ALL_CODES.len(), "错误码重复：{ALL_CODES:?}");
    }
}
