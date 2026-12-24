/**
 * 壳侧 Tauri command 的结构化错误（与 `src-tauri/src/shell_error.rs` 同一词表）。
 *
 * Tauri `invoke` 的 reject 值可能是序列化后的对象，也可能在某些通道上是 JSON
 * 字符串；`parseShellCommandError` 把两种形态都归一成 `{ code, message }`，让
 * 前端按稳定 `code` 分支，而不是匹配文案。未知 / 旧壳的纯字符串错误返回 null，
 * 调用方沿用原有降级路径。
 */

import { tryParseJsonUnknown } from "~/lib/core/json-parse";

export const SHELL_ERROR_CODES = {
  windowNotFound: "shell.window_not_found",
  invalidUrl: "shell.invalid_url",
  unsupportedUrlScheme: "shell.unsupported_url_scheme",
  navigateFailed: "shell.navigate_failed",
  windowOperationFailed: "shell.window_operation_failed",
  windowBuildFailed: "shell.window_build_failed",
  launchStatusReadFailed: "shell.launch_status_read_failed",
  taskFailed: "shell.task_failed",
  devtoolsDisabled: "shell.devtools_disabled",
} as const;

export type ShellErrorCode = (typeof SHELL_ERROR_CODES)[keyof typeof SHELL_ERROR_CODES];

export type ShellCommandError = {
  code: ShellErrorCode;
  message: string;
};

function knownCode(value: string): ShellErrorCode | null {
  switch (value) {
    case SHELL_ERROR_CODES.windowNotFound: {
      return value;
    }
    case SHELL_ERROR_CODES.invalidUrl: {
      return value;
    }
    case SHELL_ERROR_CODES.unsupportedUrlScheme: {
      return value;
    }
    case SHELL_ERROR_CODES.navigateFailed: {
      return value;
    }
    case SHELL_ERROR_CODES.windowOperationFailed: {
      return value;
    }
    case SHELL_ERROR_CODES.windowBuildFailed: {
      return value;
    }
    case SHELL_ERROR_CODES.launchStatusReadFailed: {
      return value;
    }
    case SHELL_ERROR_CODES.taskFailed: {
      return value;
    }
    case SHELL_ERROR_CODES.devtoolsDisabled: {
      return value;
    }
    default: {
      return null;
    }
  }
}

function parseUnknown(raw: unknown): ShellCommandError | null {
  if (typeof raw === "string") {
    return parseUnknown(tryParseJsonUnknown(raw));
  }
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  if (!("code" in raw) || typeof raw.code !== "string") {
    return null;
  }
  const code = knownCode(raw.code);
  if (code === null) {
    return null;
  }
  return {
    code,
    message: "message" in raw && typeof raw.message === "string" ? raw.message : "",
  };
}

/** 把 invoke reject 值归一成结构化壳错误；旧壳的纯文本错误返回 null。 */
export function parseShellCommandError(raw: unknown): ShellCommandError | null {
  return parseUnknown(raw);
}

/** 只取错误码；无法识别时返回 null。 */
export function shellErrorCode(raw: unknown): ShellErrorCode | null {
  return parseShellCommandError(raw)?.code ?? null;
}
