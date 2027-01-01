/**
 * create-app-shortcut.mjs — 在项目根生成 Comfy APP.lnk。
 */
import fs from "node:fs";
import path from "node:path";

import { powershellHost } from "../launcher-core/shell.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { runCommand } from "../lib/proc.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * @param {Array<string>} args
 * @param {string} name
 * @returns {string}
 */
function readArgValue(args, name) {
  const idx = args.indexOf(name);
  return idx === -1 ? "" : (args[idx + 1] ?? "");
}

function main() {
  const args = scriptArgs();
  const rootArg = readArgValue(args, "--project-root");
  const projectRoot = path.resolve(rootArg === "" ? ROOT : rootArg);
  const exeArg = readArgValue(args, "--exe-path");
  const exePath = path.resolve(
    exeArg === "" ? path.join(projectRoot, "src-tauri", "target", "release", "app.exe") : exeArg,
  );
  if (!fs.existsSync(exePath)) {
    console.log(`[Create-AppShortcut] 未找到 app.exe：${exePath}`);
    console.log("[Create-AppShortcut] 请先构建 release 壳，或手动指定 -ExePath。");
    process.exitCode = 1;
    return;
  }
  const shortcutPath = path.join(projectRoot, "Comfy APP.lnk");
  const script = [
    "$shell = New-Object -ComObject WScript.Shell",
    "$shortcut = $shell.CreateShortcut($env:COMFYAPP_LNK_PATH)",
    "$shortcut.TargetPath = $env:COMFYAPP_LNK_TARGET",
    "$shortcut.WorkingDirectory = $env:COMFYAPP_LNK_WORKDIR",
    "$shortcut.Description = $env:COMFYAPP_LNK_DESC",
    "$shortcut.Save()",
  ].join("; ");
  const host = powershellHost({ platform: process.platform }) ?? "powershell.exe";
  const result = runCommand(host, ["-NoProfile", "-Command", script], {
    cwd: projectRoot,
    encoding: "utf8",
    timeoutMs: 0,
    echo: false,
    env: {
      ...process.env,
      COMFYAPP_LNK_PATH: shortcutPath,
      COMFYAPP_LNK_TARGET: exePath,
      COMFYAPP_LNK_WORKDIR: projectRoot,
      COMFYAPP_LNK_DESC: "Comfy APP 启动入口（双击即启动，编排由壳承担）",
    },
  });
  if (result.status !== 0) {
    const stderr = result.stderr;
    const reason = stderr === "" ? (result.error?.message ?? "未知错误") : stderr;
    console.log(`[Create-AppShortcut] 生成快捷方式失败：${reason}`);
    process.exitCode = 1;
    return;
  }
  console.log(`[Create-AppShortcut] 已生成快捷方式：${shortcutPath}`);
  console.log(`[Create-AppShortcut]   指向：${exePath}`);
}

main();
