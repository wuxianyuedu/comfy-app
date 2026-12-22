import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { SHELL_ERROR_CODES, parseShellCommandError, shellErrorCode } from "./shell-command-error";

describe("shell-command-error", () => {
  it("解析序列化对象与 JSON 字符串两种 reject 形态", () => {
    const payload = {
      code: SHELL_ERROR_CODES.windowNotFound,
      message: "找不到应用窗口 main",
    };
    expect(parseShellCommandError(payload)).toEqual(payload);
    expect(parseShellCommandError(JSON.stringify(payload))).toEqual(payload);
    expect(shellErrorCode(payload)).toBe("shell.window_not_found");
  });

  it("旧壳纯文本错误与未知错误码返回 null，交给原有降级路径", () => {
    expect(parseShellCommandError("Command get_server_activity not found")).toBeNull();
    expect(parseShellCommandError({ code: "shell.unknown_future_code", message: "x" })).toBeNull();
    expect(parseShellCommandError({ message: "缺 code" })).toBeNull();
    expect(parseShellCommandError(null)).toBeNull();
  });

  it("TS 词表与 Rust shell_error.rs 逐项一致（两侧不许漂）", () => {
    const rustSource = readFileSync(
      new URL("../../../src-tauri/src/shell_error.rs", import.meta.url),
      "utf8",
    );
    const rustCodes = new Set(rustSource.match(/shell\.[a-z0-9_]+/g) ?? []);
    expect([...rustCodes].sort()).toEqual(Object.values(SHELL_ERROR_CODES).sort());
  });
});
