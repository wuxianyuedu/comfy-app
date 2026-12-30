/**
 * scripts/lib/fs.mjs — 脚本侧文件系统小工具（＃7918）。
 */
import fs from "node:fs";
import path from "node:path";

/**
 * @param {string} p
 * @returns {string}
 */
export function toPosixPath(p) {
  return p.split(path.sep).join("/");
}

/**
 * @param {string} dir
 * @returns {void}
 */
export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/**
 * @param {string} file
 * @param {string} fallback
 * @returns {string}
 */
export function readTextFile(file, fallback) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return fallback;
  }
}

/**
 * @param {string} file
 * @param {string} text
 * @returns {void}
 */
export function writeTextFile(file, text) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, text, "utf8");
}

/**
 * @param {string} file
 * @returns {boolean}
 */
export function pathExists(file) {
  return fs.existsSync(file);
}
