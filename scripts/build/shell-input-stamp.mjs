#!/usr/bin/env node
/**
 * shell-input-stamp.mjs — 壳编好之后把「这次的壳输入内容指纹」写到壳旁。
 *
 * `shellStaleWarning()` 比的是「壳输入当前的内容指纹」与「戳记里那份」，没有戳记就
 * 退回 mtime。所以**编壳成功之后那一刻**必须调一次本脚本，否则判据一直走降级档。
 *
 * 覆盖的编壳路径（都是「编完之后」的收尾步，与产物落点无关）：
 *   · `tools/scripts/build-tauri-release.ps1`（只编 prebuilt release 壳，最常用）；
 *   · `scripts/build-desktop.mjs` 走 `pnpm tauri build`（桌包 / standalone）；
 *   · 平台侧 nightly 纯壳回传（`scripts/ci/ci-ga-desktop-relay.mjs`）。
 *
 * 用法：`node scripts/build/shell-input-stamp.mjs [--exe <路径>] [--root <仓库根>]`
 *   `--exe` 缺省按 `defaultShellExe`（`src-tauri/target/release/app[.exe]`）找。
 * 退码：0 记下 / 1 壳不存在或写不进去（构建收尾可按可选项处理，不该反过来把构建判红）/ 2 用法错。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { defaultShellExe } from "../launcher-core/shell-ops.mjs";
import { recordShellInputsStamp } from "../launcher-core/shell-inputs.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

/**
 * @param {string[]} argv
 * @returns {{exe: string, root: string}}
 */
export function parseArgs(argv = scriptArgs()) {
  /** @param {string} flag */
  const get = (flag) => {
    const i = argv.indexOf(flag);
    return i === -1 ? "" : (argv[i + 1] ?? "").trim();
  };
  const rootRaw = get("--root");
  const root = path.resolve(rootRaw || process.cwd());
  const exeRaw = get("--exe");
  const exe = exeRaw ? path.resolve(root, exeRaw) : (defaultShellExe(root) ?? "");
  return { exe, root };
}

/** @param {string[]} [argv] @returns {number} */
export function main(argv = scriptArgs()) {
  const { exe, root } = parseArgs(argv);
  if (!exe) {
    process.stderr.write(
      "[shell-input-stamp] 找不到编出来的壳（src-tauri/target/{release,debug}/app[.exe]），没记戳记。\n",
    );
    return 1;
  }
  if (!fs.existsSync(exe)) {
    process.stderr.write(`[shell-input-stamp] 壳不存在：${exe}，没记戳记。\n`);
    return 1;
  }
  const recorded = recordShellInputsStamp(exe, root);
  if (!recorded) {
    process.stderr.write(`[shell-input-stamp] 戳记写不进去：${exe} 旁（不影响壳本体）。\n`);
    return 1;
  }
  writeStdout(
    `[shell-input-stamp] 已记下壳输入指纹 ${recorded.inputsHash.slice(0, 12)} → ${recorded.stampPath}\n`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exitCode = main();
}
