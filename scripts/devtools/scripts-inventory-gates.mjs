/**
 * scripts-inventory-gates.mjs —— `scripts-inventory --gates` 的 gates 体量只读读数
 * （`scripts/gates/` 文件数 / 字节数 / JS 行数 / 最大文件）。
 *
 * 从 `scripts-inventory.mjs` 拆出：原文件在 `max-lines` 400 的 lint 边缘，加这一档会越线；
 * 与 `scripts-inventory-checks.mjs` / `scripts-inventory-diff.mjs` 同一拆法。
 * 不判红、不读 git 基线 —— 复算口径就是「此刻盘上这几个数」（19 章 §19.3「存量怎么量」表登记它）。
 */
import fs from "node:fs";
import path from "node:path";

/**
 * @param {string} root
 * @returns {{files: number, bytes: number, jsFiles: number, jsLines: number, max: {rel: string, bytes: number}}}
 */
export function gatesVolume(root) {
  /** @type {Array<string>} */
  const files = [];
  const walk = (/** @type {string} */ dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(abs);
      } else if (e.isFile()) {
        files.push(abs);
      }
    }
  };
  walk(path.join(root, "scripts", "gates"));
  let bytes = 0;
  let jsFiles = 0;
  let jsLines = 0;
  /** @type {{rel: string, bytes: number}} */
  let max = { rel: "", bytes: 0 };
  for (const abs of files) {
    const b = fs.statSync(abs).size;
    bytes += b;
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (b > max.bytes) {
      max = { rel, bytes: b };
    }
    if (/\.(?:mjs|cjs|js)$/.test(abs)) {
      jsFiles += 1;
      const text = fs.readFileSync(abs, "utf8");
      if (text.length > 0) {
        jsLines += text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
      }
    }
  }
  return { files: files.length, bytes, jsFiles, jsLines, max };
}

/**
 * `--gates` 的输出出口（文本 / `--json`），恒退 0 —— 只读读数，不判红。
 * @param {string} root @param {boolean} json @returns {number}
 */
export function reportGatesVolume(root, json) {
  const v = gatesVolume(root);
  if (json) {
    console.log(JSON.stringify(v, null, 2));
  } else {
    console.log(
      `[scripts:inventory] gates 体量：${v.files} 文件 / ${v.bytes} 字节 / JS ${v.jsFiles} 文件 ${v.jsLines} 行`,
    );
    console.log(`[scripts:inventory] 最大一份：${v.max.rel}（${v.max.bytes} 字节）`);
  }
  return 0;
}
