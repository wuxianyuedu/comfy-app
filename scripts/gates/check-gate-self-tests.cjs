#!/usr/bin/env node
/**
 * check-gate-self-tests.cjs —— 门禁自身回归保护（判据的判据）。
 *
 * 背景：check-gate-executors 只保证「判据有执行者」，但不少判据在 tests/ 里查不到任何
 * 引用，判据坏了没人知道。本判据扫 scripts/gates/** （js/cjs/mjs），凡在 tests/** 文本里
 * 按文件名或相对路径查不到引用的脚本，必须在 .gate-self-test-ledger.json 里逐条登记状态
 * 与理由；新加的无自测门禁脚本既不在 tests/ 引用也不在台账 ⇒ 红。台账里已不再未引用的
 * 陈旧条目同样红（双向对账）。
 *
 * 用法：node scripts/gates/check-gate-self-tests.cjs [--report]
 * 退出码：0 通过；1 违规；2 输入面不可读。
 */
const fs = require("node:fs");
const path = require("node:path");
const { scriptArgs } = require("../lib/cli.mjs");

const TAG = "[gate-self-tests]";
const GATES_DIR = path.join(__dirname);
const TESTS_DIR = path.resolve(__dirname, "../..", "tests");
const LEDGER = path.join(__dirname, ".gate-self-test-ledger.json");
const STATUSES = new Set(["tested", "indirect", "untested"]);

/**
 * @param {string} dir
 * @param {(file: string) => boolean} filter
 * @param {Array<string>} [out]
 * @returns {Array<string>}
 */
function listFiles(dir, filter, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listFiles(full, filter, out);
    } else if (filter(full)) {
      out.push(full);
    }
  }
  return out;
}

/** @returns {Array<string>} */
function gateFiles() {
  return listFiles(GATES_DIR, (file) => /\.(?:js|cjs|mjs)$/.test(file)).map((file) =>
    path.relative(GATES_DIR, file).split(path.sep).join("/"),
  );
}

/** @returns {string} */
function testsText() {
  return listFiles(TESTS_DIR, () => true)
    .map((file) => {
      try {
        return fs.readFileSync(file, "utf8");
      } catch {
        return "";
      }
    })
    .join("\n");
}

/**
 * @param {string} file
 * @param {string} text
 * @returns {boolean}
 */
function isReferenced(file, text) {
  return text.includes(path.basename(file)) || text.includes(file);
}

/**
 * 纯判据：files 为 scripts/gates 相对路径；testsText 为 tests/** 文本拼接；ledger 为台账对象。
 * @param {{files: Array<string>, testsText: string, ledger: {entries?: Record<string, {status?: unknown, reason?: unknown} | null>} | null}} input
 * @returns {Array<string>}
 */
function findSelfTestViolations({ files, testsText: text, ledger }) {
  const violations = [];
  const entries = ledger !== null && typeof ledger.entries === "object" ? ledger.entries : null;
  if (entries === null) {
    return ["台账缺少 entries 对象"];
  }
  const unreferenced = new Set(files.filter((file) => !isReferenced(file, text)));
  for (const file of unreferenced) {
    if (!Object.hasOwn(entries, file)) {
      violations.push(`缺少自测且未登记：${file}（在 tests/ 中查不到引用，也未写入台账）`);
    }
  }
  for (const [file, entry] of Object.entries(entries)) {
    if (!unreferenced.has(file)) {
      violations.push(`陈旧台账条目（现已能在 tests/ 查到引用）：${file}`);
      continue;
    }
    const status = entry && typeof entry.status === "string" ? entry.status : "";
    const reason = entry && typeof entry.reason === "string" ? entry.reason.trim() : "";
    if (!STATUSES.has(status)) {
      violations.push(`台账条目状态非法（${file}）：需为 tested / indirect / untested`);
    }
    if (reason.length < 8) {
      violations.push(`台账条目理由不足 8 字（${file}）：写清为什么暂无直接自测`);
    }
  }
  return violations;
}

/**
 * @param {Array<string>} [argv]
 * @returns {number}
 */
function main(argv = scriptArgs()) {
  const reportOnly = argv.includes("--report");
  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  } catch (error) {
    console.error(
      `${TAG} 读不到台账 ${LEDGER}：${error instanceof Error ? error.message : String(error)}`,
    );
    return 2;
  }
  const files = gateFiles();
  const text = testsText();
  const violations = findSelfTestViolations({ files, ledger, testsText: text });
  const unreferenced = files.filter((file) => !isReferenced(file, text));
  if (reportOnly) {
    console.log(`${TAG} 盘点：门禁文件 ${files.length} 份，tests 无引用 ${unreferenced.length} 份`);
    for (const file of unreferenced) {
      const entry = ledger.entries?.[file];
      const status = entry?.status ?? "missing";
      console.log(`  · ${file} — ${status}`);
    }
    return 0;
  }
  if (violations.length > 0) {
    console.error(`${TAG} 发现 ${violations.length} 处门禁自测覆盖违规：`);
    for (const violation of violations) {
      console.error(`  · ${violation}`);
    }
    console.error(
      `${TAG} 修法：给新门禁补正反样本自测并放进 tests/；存量无测试 / 仅间接覆盖的拆件在 .gate-self-test-ledger.json 逐条登记状态与理由。`,
    );
    return 1;
  }
  console.log(
    `${TAG} OK —— 门禁文件 ${files.length} 份：tests 无引用 ${unreferenced.length} 份均已在台账逐条登记`,
  );
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = { findSelfTestViolations, gateFiles, isReferenced, main, testsText };
