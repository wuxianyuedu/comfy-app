#!/usr/bin/env node
/**
 * `check-oxlint-zero-rules.mjs` 的输入面纯函数（暂存路径过滤 + 分批）。
 * 拆出来是因为主判据基线超过 500 行，不得再增长（规范 §12.6 R5 / 第 19 章 §19.2）。
 */
import path from "node:path";

/**
 * `--staged` 快检只扫这些可被 oxlint 解析的源码扩展名；git 返回的删除项已被
 * `--diff-filter=ACMR` 排除，这里再把锁文件 / 文档 / 资源等无关路径滤掉。
 * @type {Set<string>}
 */
const STAGED_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/**
 * 暂存清单原文（`-z` 分隔）→ 可交给 oxlint 的源码路径（纯函数，可单测）。
 *
 * @param {string} raw `-z` 分隔的清单原文
 * @returns {string[]}
 */
export function filterStagedSourcePaths(raw) {
  return raw
    .split("\0")
    .filter((file) => file !== "" && STAGED_EXTENSIONS.has(path.extname(file).toLowerCase()));
}

/**
 * 把目标路径切成若干批，保证每批拼出来的命令行长度不超过预算（合并态收窄）：
 * 合并态收窄是正解，这一层是「收窄之后仍然很多文件」时的保险 —— Windows 的
 * CreateProcess 命令行上限约 32K，超了 oxlint 会以 `ENAMETOOLONG` 起不来。
 *
 * 空路径（全仓档）也给一批空数组（= 不加目标，扫全仓）。
 *
 * @param {string[]} targets 目标路径
 * @param {number} [maxChars] 每批路径字符预算（不含可执行文件与固定参数）
 * @returns {string[][]}
 */
export function chunkPaths(targets, maxChars = 8000) {
  /** @type {string[][]} */
  const batches = [];
  /** @type {string[]} */
  let current = [];
  let size = 0;
  for (const target of targets) {
    if (current.length > 0 && size + target.length + 1 > maxChars) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(target);
    size += target.length + 1;
  }
  if (current.length > 0 || batches.length === 0) {
    batches.push(current);
  }
  return batches;
}
