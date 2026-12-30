/**
 * scripts/lib/json.mjs — JSON 读写的公共层（＃7918）。
 */
import fs from "node:fs";
import path from "node:path";

/**
 * @param {string} text
 * @returns {{ok: true, value: unknown} | {ok: false, error: string}}
 */
export function safeJsonParse(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * @param {string} file
 * @param {unknown} [fallback] 读不到 / 解析失败时返回它；不传则抛错
 * @returns {unknown}
 */
export function readJsonFile(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (fallback !== undefined) {
      return fallback;
    }
    throw error;
  }
}

/**
 * @param {string} file
 * @param {unknown} value
 * @param {{pretty?: boolean}} [options]
 * @returns {void}
 */
export function writeJsonFile(file, value, options = {}) {
  const pretty = options.pretty !== false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, pretty ? 2 : 0)}\n`, "utf8");
}
