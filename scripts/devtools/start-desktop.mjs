/**
 * start-desktop.mjs — 桌面版一键自检 + 启动入口的跨平台调度目标。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const RELEASE_SHELL = path.join(ROOT, "src-tauri", "target", "release", "app.exe");
const DEBUG_SHELL = path.join(ROOT, "src-tauri", "target", "debug", "app.exe");

/**
 * @param {string} prefix
 * @param {string} message
 */
function say(prefix, message) {
  console.log(`${prefix} ${message}`);
}

function main() {
  console.log("============================================");
  console.log("  桌面版自检与启动（Comfy APP）");
  console.log("============================================");
  console.log(`项目目录：${ROOT}\n`);
  let failed = false;
  say("[INFO]", "检查目录结构...");
  if (fs.existsSync(path.join(ROOT, "scripts", "dev-launcher.mjs"))) {
    say("[OK]  ", "目录结构正确。");
  } else {
    say("[ERROR]", "未找到 scripts/dev-launcher.mjs —— 本入口须放在项目根目录，");
    say("[ERROR]", "且桌面包紧邻其下的 src-tauri/target/release/ 才能工作。");
    failed = true;
  }
  say("[INFO]", "查找桌面壳...");
  /** @type {string | null} */
  let launcher = null;
  if (fs.existsSync(RELEASE_SHELL)) {
    launcher = RELEASE_SHELL;
    say("[OK]  ", "找到桌面壳 src-tauri/target/release/app.exe。");
  } else if (fs.existsSync(DEBUG_SHELL)) {
    launcher = DEBUG_SHELL;
    say("[WARN]", "只找到 debug 壳，启动会慢一些（且改动 Rust 后需重新编译）。");
    say("[WARN]", "建议运行 tools/build/build-tauri-release.ps1 产出 release 壳。");
  } else {
    say("[ERROR]", "未找到桌面壳（src-tauri/target/release/app.exe）。");
    say(
      "[ERROR]",
      "请先构建：tools/build/build-standalone.ps1 或 tools/build/build-tauri-release.ps1。",
    );
    failed = true;
  }
  if (failed || launcher === null) {
    say("[ERROR]", "自检未通过，请按上方中文提示处理。");
    process.exitCode = 1;
    return;
  }
  console.log("\n[INFO] 自检通过，正在启动桌面应用，请稍候...");
  const child = spawn(launcher, [], { cwd: ROOT, detached: true, stdio: "ignore" });
  child.unref();
}

main();
