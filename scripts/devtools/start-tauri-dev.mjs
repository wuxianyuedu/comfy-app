/**
 * start-tauri-dev.mjs — 隐藏控制台启动 Tauri 桌面壳（dev 模式）。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { powershellHost } from "../launcher-core/shell.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

function main() {
  const script = path.join(ROOT, "scripts", "dev-launcher.ps1");
  if (!fs.existsSync(script)) {
    console.log("[ERROR] 未找到 scripts/dev-launcher.ps1。");
    process.exitCode = 1;
    return;
  }
  const host = powershellHost({ platform: process.platform }) ?? "powershell.exe";
  console.log("[INFO] 正在后台启动 Tauri 桌面壳（dev 模式，Rust 热重载），请稍候弹出窗口...");
  try {
    const child = spawn(
      host,
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Tauri"],
      { cwd: ROOT, detached: true, stdio: "ignore", windowsHide: true },
    );
    child.unref();
    console.log(`[OK]   已后台启动（PID ${String(child.pid)}），桌面窗口出现后即可使用。`);
  } catch (error) {
    console.log(`[ERROR] 启动失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

main();
