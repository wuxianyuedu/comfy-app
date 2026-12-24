/**
 * `check-file-structure.cjs` 的 R5 尺寸读数分片：扫描 `src/` 记录超限与临近提醒文件，
 * 只返回读数、不判成败，由主文件汇总。
 */
const path = require("node:path");

const { readForScan, readdirForScan } = require("./gate-scan-read.cjs");

const SPLIT_HINT_LINES = 900;
const PROXIMITY_WARN_LINES = 800;

/** 扫描 src/ 下超限与临近提醒文件。 */
function collectSizeReports() {
  /** @type {Record<string, number>} */
  const oversizedFiles = {};
  /** @type {Record<string, number>} */
  const nearLimitFiles = {};
  let vanished = 0;
  (function walkHints(dir) {
    const entries = readdirForScan(dir);
    if (entries === null) {
      vanished++;
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name).split(path.sep).join("/");
      if (e.isDirectory()) {
        walkHints(p);
        continue;
      }
      if (!/\.(?:ts|tsx|mjs|cjs|js)$/.test(e.name)) {
        continue;
      }
      if (/\.test\.[cm]?[jt]sx?$/.test(e.name) || e.name.endsWith(".d.ts")) {
        continue;
      }
      const text = readForScan(p);
      if (text === null) {
        vanished++;
        continue;
      }
      const lines = text.split("\n").length;
      if (lines > SPLIT_HINT_LINES) {
        oversizedFiles[p] = lines;
      } else if (lines >= PROXIMITY_WARN_LINES) {
        nearLimitFiles[p] = lines;
      }
    }
  })("src");
  return { oversizedFiles, nearLimitFiles, vanished };
}

module.exports = { collectSizeReports };
