#!/usr/bin/env node
/**
 * 判据自身的回归保护 —— 规范见 docs/standards/19-代码质量最严规范.md §19.3 第 9 条。
 *
 * 背景：门禁脚本在 tests/ 下按文件名 / 路径查不到任何引用时，判据坏了也没有人会知道
 * （死豁免、门槛从未被判、失败路径调用未声明函数都属于这一层）。本判据只做一件事：
 * 每份 `scripts/gates/**` 下的 js/cjs/mjs 脚本，要么在 `tests/` 里找得到引用（= 有自测），
 * 要么在 `.gate-selftest-inventory.json` 里登记「仅间接覆盖」或「无测试」及理由；
 * 两者都没有的新脚本判红。清单只收存量，新门禁必须带正反样本自测。
 *
 * 清单状态口径：
 *   · 已有测试：tests/ 下能按文件名或路径找到引用（含经父判据重导出后直接断言）；
 *   · 仅间接覆盖：只被有测试的父判据 / 入口带着跑，没有针对本件的独立断言；
 *   · 无测试：目前没有任何测试覆盖，理由里说明为什么可以暂缓。
 *
 * 用法：
 *   node scripts/gates/check-gate-selftests.cjs            # 检查（新门禁无自测且未登记即红）
 *   node scripts/gates/check-gate-selftests.cjs --report   # 只出清单与计数，不判失败
 */
const path = require("node:path");
const { dirExists, readForScan, vanishedNote, walkForScan } = require("./gate-scan-read.cjs");

const ROOT = path.resolve(__dirname, "../..");
const GATES_DIR = path.join(ROOT, "scripts", "gates");
const TESTS_DIR = path.join(ROOT, "tests");
const INVENTORY = path.join(GATES_DIR, ".gate-selftest-inventory.json");
const INVENTORY_REL = "scripts/gates/.gate-selftest-inventory.json";
const REPORT_ONLY = process.argv.includes("--report");
const GATE_RE = /\.(?:js|cjs|mjs)$/;
const TEST_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const VALID_STATUSES = new Set(["已有测试", "仅间接覆盖", "无测试"]);

/**
 * 仓内相对路径（正斜杠），用于清单键与输出。
 * @param {string} abs
 */
function rel(abs) {
  return path.relative(ROOT, abs).split(path.sep).join("/");
}

/**
 * 一份门禁脚本是否在 tests/ 下按文件名或路径找得到引用（带扩展名的 basename，
 * 或 `scripts/gates/<name>` / `gates/<name>`）。用带扩展名的 basename 而不是词干：
 * 后者会被普通英文词误命中；纯注释行已在 `codeOnly()` 里剔掉。
 * @param {string} relPath
 * @param {string[]} testTexts
 */
function hasTestReference(relPath, testTexts) {
  const base = path.posix.basename(relPath);
  const gatePath = relPath.replace(/^scripts\//, "");
  return testTexts.some(
    (text) => text.includes(relPath) || text.includes(gatePath) || text.includes(base),
  );
}

/**
 * 只看代码行：纯注释行（`//` / `/*` / JSDoc 的 ` * `）里提到文件名不算「有测试引用」——
 * 否则一句说明文字就能把没有自测的脚本读成已有测试。行尾注释里的偶然命中不在这里处理：
 * 那需要完整词法分析，且不会改变「这个脚本被谁跑过」的结论。
 * @param {string} text
 */
function codeOnly(text) {
  return text
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line))
    .join("\n");
}

/**
 * 读清单。缺失 = 空清单（由未登记的门禁判红）；形状不对 = 没结论，退 2。
 * @returns {Record<string, {status?: unknown, why?: unknown}>}
 */
function readInventory() {
  const text = readForScan(INVENTORY);
  if (text === null) {
    return {};
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    console.error(
      `[gate-selftests] 清单不是合法 JSON：${INVENTORY_REL}\n` +
        `  ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(2);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    console.error(`[gate-selftests] 清单顶层必须是对象：${INVENTORY_REL}`);
    process.exit(2);
  }
  const entries = parsed.entries;
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) {
    console.error(`[gate-selftests] 清单缺 entries 对象：${INVENTORY_REL}`);
    process.exit(2);
  }
  return entries;
}

if (!dirExists(GATES_DIR) || !dirExists(TESTS_DIR)) {
  console.error(
    `[gate-selftests] 扫描根缺失：scripts/gates 或 tests 不在（${ROOT}）⇒ 没结论，退 2。`,
  );
  process.exit(2);
}

let vanished = 0;
const gateFiles = walkForScan(GATES_DIR, GATE_RE).sort();
const gateRels = gateFiles.map(rel);
const gateSet = new Set(gateRels);
const testTexts = [];
for (const abs of walkForScan(TESTS_DIR, TEST_RE)) {
  const text = readForScan(abs);
  if (text === null) {
    vanished += 1;
    continue;
  }
  testTexts.push(codeOnly(text));
}
const inventory = readInventory();
const inventoryKeys = Object.keys(inventory);
const problems = [];
const counts = {
  covered: 0,
  listedTested: 0,
  indirect: 0,
  none: 0,
};

for (const relPath of gateRels) {
  const entry = Object.hasOwn(inventory, relPath) ? inventory[relPath] : null;
  const status = entry && typeof entry === "object" ? entry.status : undefined;
  const why = entry && typeof entry === "object" ? entry.why : undefined;
  const covered = hasTestReference(relPath, testTexts);
  if (covered) {
    counts.covered += 1;
    if (entry !== null) {
      if (status !== "已有测试") {
        problems.push(
          `「${relPath}」在 tests/ 下已有引用，但清单状态是「${String(status)}」—— ` +
            `清单已过期：改成「已有测试」或从清单摘掉`,
        );
      } else {
        counts.listedTested += 1;
      }
    }
    continue;
  }
  if (entry === null) {
    problems.push(
      `「${relPath}」在 tests/ 下查不到任何引用，也没有在 ${INVENTORY_REL} 登记理由 —— ` +
        `新门禁必须带正反样本自测（19 章 §19.3 第 9 条）`,
    );
    continue;
  }
  if (!VALID_STATUSES.has(String(status))) {
    problems.push(
      `「${relPath}」的清单状态「${String(status)}」不合法：只能是 已有测试 / 仅间接覆盖 / 无测试`,
    );
  }
  if (typeof why !== "string" || why.trim().length < 4) {
    problems.push(`「${relPath}」在清单里没有写理由（why 至少 4 个字）`);
  }
  if (status === "已有测试") {
    problems.push(
      `「${relPath}」在清单里标「已有测试」，但 tests/ 下按文件名 / 路径查不到引用 —— ` +
        `要么补测试，要么改成「仅间接覆盖」/「无测试」并写理由`,
    );
  } else if (status === "仅间接覆盖") {
    counts.indirect += 1;
  } else if (status === "无测试") {
    counts.none += 1;
  }
}

for (const key of inventoryKeys) {
  if (!gateSet.has(key)) {
    problems.push(
      `清单登记了「${key}」，但 scripts/gates 下没有这个脚本 —— 删除后要把条目一并摘掉`,
    );
  }
}

const summary =
  `门禁自测覆盖：${gateRels.length} 份门禁脚本 —— 有测试引用 ${counts.covered}、` +
  `清单在册 ${inventoryKeys.length}（已有测试 ${counts.listedTested} / 仅间接覆盖 ${counts.indirect} / 无测试 ${counts.none}）${vanishedNote(vanished)}`;

if (REPORT_ONLY) {
  console.log(summary);
  for (const relPath of gateRels) {
    const entry = Object.hasOwn(inventory, relPath) ? inventory[relPath] : null;
    const status = entry && typeof entry === "object" ? String(entry.status) : "有测试引用";
    console.log(`  ${status.padEnd(6)} ${relPath}`);
  }
  process.exit(0);
}

if (problems.length > 0) {
  console.log(`门禁自测覆盖：${problems.length} 处不一致（门禁脚本共 ${gateRels.length} 份）\n`);
  for (const problem of problems) {
    console.log(`  ✗ ${problem}`);
  }
  console.log(
    `\n规范 19 章 §19.3 第 9 条的口径：新门禁必须带正反样本自测；` +
      `存量未引用脚本逐条登记在 ${INVENTORY_REL}，清单只减不增。`,
  );
  process.exit(1);
}

console.log(`${summary}、清单外无自测 0 ✓`);
