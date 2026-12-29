import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * 跑一条命令的**注入面**（形状与 selfcheck 的 `run()` 逐字相同，但不共享 —— 两端都要
 * 能独立加载）。
 *
 * @typedef {{ok: boolean, out: string}} RunResult
 */

/**
 * @typedef {{run: (cmd: string, args: string[]) => RunResult}} RunCtx
 */

/**
 * 递归找一个文件名。
 *
 * @param {string} dir
 * @param {string} wanted
 * @returns {string | null}
 */
export function walk(dir, wanted) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === wanted) {
      return p;
    }
    if (e.isDirectory()) {
      const hit = walk(p, wanted);
      if (hit) {
        return hit;
      }
    }
  }
  return null;
}

/**
 * 当前执行账号（Windows 上取 WindowsIdentity，其余取 uid + user）。
 *
 * @returns {string}
 */
export function currentAccount() {
  if (process.platform !== "win32") {
    return `${process.env["USER"] ?? process.env["USERNAME"] ?? "?"} (uid ${process.getuid?.() ?? "?"})`;
  }
  const r = spawnSync(
    "powershell",
    ["-NoProfile", "-Command", "[System.Security.Principal.WindowsIdentity]::GetCurrent().Name"],
    // 预算（相关记录）：单条 PowerShell 查询，30s 挂死兜底（同上：不迁 runGateStep）。
    { encoding: "utf8", windowsHide: true, timeout: 30_000 },
  );
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return (r.stdout ?? "").trim() || "(取不到)";
}

/**
 * 列出一个目录下的**子目录**全名（安装根那一层要的是版本目录，不是一个具体文件）。
 *
 * @param {string} root
 * @returns {string[]}
 */
export function listDirectories(/** @type {string} */ root) {
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(root, e.name));
  } catch {
    return [];
  }
}

/**
 * 第一条非空输出行（winget 的报错常常多行，取出最能说明问题的那一行）。
 *
 * @param {string} text
 * @returns {string}
 */
export function firstLine(text) {
  return (
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    String(text ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)[0] ?? "(无输出)"
  );
}
