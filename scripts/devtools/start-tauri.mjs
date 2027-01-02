/**
 * start-tauri.mjs — 桌面壳的唯一启动入口（release app.exe）。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { runCommand } from "../lib/proc.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SHELL_EXE = path.join(ROOT, "src-tauri", "target", "release", "app.exe");

function main() {
  if (!fs.existsSync(SHELL_EXE)) {
    console.log(`[ERROR] 未找到桌面壳：${SHELL_EXE}`);
    console.log("        请先双击 tools/build/build-tauri-release.ps1，");
    console.log("        或执行：cd src-tauri; cargo build --release --features custom-protocol");
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(path.join(ROOT, "node_modules", ".modules.yaml"))) {
    console.log("[WARN] 依赖似乎还没装（缺 node_modules/.modules.yaml）。请先执行：pnpm install");
  }
  const autoUpdate = path.join(ROOT, "scripts", "launcher-core", "dev-shell-update.mjs");
  if (fs.existsSync(autoUpdate)) {
    const update = runCommand(process.execPath, [autoUpdate], {
      cwd: ROOT,
      stdio: "inherit",
      timeoutMs: 0,
      echo: false,
    });
    if (update.status !== 0) {
      console.log(
        `[WARN] 自动检查/更新壳未成功（退出码 ${String(update.status)}），照常用现有壳启动。`,
      );
    }
  }
  console.log("[INFO] 正在启动桌面壳 app.exe（唯一入口，编排由壳自己承担）...");
  try {
    const child = spawn(SHELL_EXE, [], { cwd: ROOT, detached: true, stdio: "ignore" });
    child.unref();
    console.log(`[OK]   已启动 app.exe（PID ${String(child.pid)}），启动画面出现后即可使用。`);
  } catch (error) {
    console.log(`[ERROR] 启动失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

main();
