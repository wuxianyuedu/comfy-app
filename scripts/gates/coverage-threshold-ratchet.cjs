/**
 * coverage-threshold-ratchet.cjs —— 覆盖率门槛数值的「只升不降 + 下降要签字」判据。
 *
 * 为什么单独一层：`scripts/gates/coverage/thresholds-*.mjs` 是纯数据表（`COVERAGE_THRESHOLDS`
 * 是对象字面量），不是顶层数值常量；`check-gate-thresholds.cjs` 的 `CONST_DECL` 扫不到它，
 * 于是「把某个门槛从 90 改成 30」没有任何一格会红。本件用 TypeScript AST 读当前表与
 * 主干（`origin/master`）上的同名表逐键逐维度比较：任何维度下降都要求
 * `scripts/gates/.coverage-thresholds-signed.json` 里有一条匹配的签字记录
 * （`key` + `metric` + `movedFrom` + `value` + `movedIssue`）。自己被
 * `check-gate-thresholds.cjs` 调起，不单独判成败。
 */
const fs = require("node:fs");
const path = require("node:path");
const { runCommand } = require("../lib/proc.mjs");

const COVERAGE_REL_DIR = "scripts/gates/coverage";
const SIGNED_REL = "scripts/gates/.coverage-thresholds-signed.json";
const THRESHOLD_FILE_RE = /^thresholds-.*\.mjs$/;
const SIGN_RE = /^#[1-9]\d{2,}$/;

/**
 * 读一个桶对象的四个数值维度；不是对象字面量时返回 null。
 * @param {any} ts
 * @param {any} prop
 * @returns {{ key: string, metrics: Record<string, number> } | null}
 */
function parseBucket(ts, prop) {
  if (!ts.isPropertyAssignment(prop) || !ts.isObjectLiteralExpression(prop.initializer)) {
    return null;
  }
  const name = prop.name;
  if (!ts.isStringLiteral(name) && !ts.isNoSubstitutionTemplateLiteral(name)) {
    return null;
  }
  /** @type {Record<string, number>} */
  const metrics = {};
  for (const metricProp of prop.initializer.properties) {
    if (
      ts.isPropertyAssignment(metricProp) &&
      ts.isIdentifier(metricProp.name) &&
      ts.isNumericLiteral(metricProp.initializer)
    ) {
      metrics[metricProp.name.text] = Number(metricProp.initializer.text);
    }
  }
  return { key: name.text, metrics };
}

/**
 * 把一份门槛源码里的 `COVERAGE_THRESHOLDS` 对象读成 `{ key: { metric: number } }`。
 * 只认 `COVERAGE_THRESHOLDS` 的具名对象属性；聚合出口的 spread 自然跳过。
 * @param {string} text
 * @param {string} fileName
 * @returns {Record<string, Record<string, number>>}
 */
function extractCoverageThresholds(text, fileName) {
  const ts = require("typescript");
  const sourceFile = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  /** @type {Record<string, Record<string, number>>} */
  const table = {};
  for (const stmt of sourceFile.statements) {
    if (!ts.isVariableStatement(stmt)) {
      continue;
    }
    for (const decl of stmt.declarationList.declarations) {
      if (
        !ts.isIdentifier(decl.name) ||
        decl.name.text !== "COVERAGE_THRESHOLDS" ||
        !decl.initializer ||
        !ts.isObjectLiteralExpression(decl.initializer)
      ) {
        continue;
      }
      for (const prop of decl.initializer.properties) {
        const bucket = parseBucket(ts, prop);
        if (bucket !== null) {
          table[bucket.key] = bucket.metrics;
        }
      }
    }
  }
  return table;
}
/**
 * 读当前树上的门槛表（全部 `thresholds-*.mjs` 分片；聚合文件里只有 spread，解析出 0 个桶是正常的）。
 * @param {string} root
 * @returns {{ files: string[], thresholds: Record<string, Record<string, number>> }}
 */
function loadCurrentCoverageThresholds(root) {
  const dir = path.join(root, COVERAGE_REL_DIR);
  const files = fs
    .readdirSync(dir)
    .filter((name) => THRESHOLD_FILE_RE.test(name))
    .sort();
  /** @type {Record<string, Record<string, number>>} */
  const thresholds = {};
  for (const file of files) {
    const abs = path.join(dir, file);
    const parsed = extractCoverageThresholds(fs.readFileSync(abs, "utf8"), abs);
    for (const [key, metrics] of Object.entries(parsed)) {
      thresholds[key] = metrics;
    }
  }
  if (Object.keys(thresholds).length === 0) {
    throw new Error(`门槛表 ${COVERAGE_REL_DIR}/thresholds-*.mjs 解析出 0 个桶`);
  }
  return { files, thresholds };
}

/**
 * 读主干（`origin/master`）上的门槛表；取不到主干或主干还没有门槛表时返回 null
 * （由调用方念成「无从比较」，不是「没有下降」）。
 * @param {string} root
 * @returns {{ files: string[], thresholds: Record<string, Record<string, number>> } | null}
 */
function loadBaselineCoverageThresholds(root) {
  const listingRes = runCommand(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "ls-tree",
      "-r",
      "--name-only",
      "origin/master",
      "--",
      COVERAGE_REL_DIR,
    ],
    { cwd: root, stdio: ["ignore", "pipe", "ignore"], echo: false },
  );
  if (listingRes.status !== 0) {
    return null;
  }
  const listing = listingRes.stdout;
  const files = listing
    .split(/\r?\n/)
    .filter((rel) => rel !== "" && THRESHOLD_FILE_RE.test(path.posix.basename(rel)))
    .sort();
  if (files.length === 0) {
    return null;
  }
  /** @type {Record<string, Record<string, number>>} */
  const thresholds = {};
  for (const file of files) {
    const res = runCommand("git", ["show", `origin/master:${file}`], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      echo: false,
    });
    if (res.status !== 0) {
      throw new Error(res.stderr || `git show ${file} 失败`);
    }
    const parsed = extractCoverageThresholds(res.stdout, file);
    for (const [key, metrics] of Object.entries(parsed)) {
      thresholds[key] = metrics;
    }
  }
  return { files, thresholds };
}

/**
 * 读下降签字表。
 * @param {string} root
 * @returns {Array<Record<string, unknown>>}
 */
function readSignedDrops(root) {
  const abs = path.join(root, SIGNED_REL);
  if (!fs.existsSync(abs)) {
    return [];
  }
  const parsed = JSON.parse(fs.readFileSync(abs, "utf8"));
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.drops)) {
    throw new Error(`${SIGNED_REL} 里没有 drops 数组`);
  }
  return parsed.drops;
}

/**
 * 一条签字记录是否覆盖指定的下降（key + metric + from/to 全对齐 + 单号形态合法）。
 * @param {unknown} drop
 * @param {string} key
 * @param {string} metric
 * @param {number} from
 * @param {number} to
 */
/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * @param {unknown} drop
 * @param {string} key
 * @param {string} metric
 * @param {number} from
 * @param {number} to
 */
function isSignedDrop(drop, key, metric, from, to) {
  if (!isRecord(drop)) {
    return false;
  }
  return (
    drop["key"] === key &&
    drop["metric"] === metric &&
    Number(drop["movedFrom"]) === from &&
    Number(drop["value"]) === to &&
    typeof drop["movedIssue"] === "string" &&
    SIGN_RE.test(drop["movedIssue"])
  );
}

/**
 * 一条收敛签字记录是否把旧桶收编到当前仍存在的锚点桶
 * （`consolidatedFrom` 数组 + `consolidatedTo` + 合法单号）。
 * @param {unknown} drop
 * @param {string} key
 * @param {Record<string, Record<string, number>>} current
 */
function isSignedConsolidation(drop, key, current) {
  if (!isRecord(drop) || !Array.isArray(drop["consolidatedFrom"])) {
    return false;
  }
  return (
    drop["consolidatedFrom"].includes(key) &&
    typeof drop["consolidatedTo"] === "string" &&
    current[drop["consolidatedTo"]] !== undefined &&
    typeof drop["movedIssue"] === "string" &&
    SIGN_RE.test(drop["movedIssue"])
  );
}

/**
 * 纯判决：当前门槛表相对主干表只许持平或上升；任何下降必须有匹配的签字记录。
 * @param {{
 *   current: Record<string, Record<string, number>>,
 *   baseline: Record<string, Record<string, number>> | null,
 *   signedDrops?: Array<Record<string, unknown>>
 * }} input
 * @returns {{ problems: string[], notes: string[] }}
 */
function analyzeCoverageThresholds({ current, baseline, signedDrops = [] }) {
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [];
  if (baseline === null) {
    notes.push(
      "主干上还没有覆盖率门槛表 ⇒ 「相对主干下降要签字」那一判本轮无从比较（不是「已通过」）。",
    );
    return { problems, notes };
  }
  let tightened = 0;
  for (const [key, baseMetrics] of Object.entries(baseline)) {
    const currentMetrics = current[key];
    if (!currentMetrics) {
      const renamed = signedDrops.some(
        (d) =>
          typeof d === "object" &&
          "renamedFrom" in d &&
          d["renamedFrom"] === key &&
          typeof d["renamedTo"] === "string" &&
          current[d["renamedTo"]] !== undefined,
      );
      if (renamed) {
        continue;
      }
      if (signedDrops.some((drop) => isSignedConsolidation(drop, key, current))) {
        continue;
      }
      problems.push(
        `覆盖率门槛桶 ${key} 从门槛表消失 —— 删除门槛等于放弃该对象的覆盖率判据，须补签字并说明为什么`,
      );
      continue;
    }
    for (const [metric, baseValue] of Object.entries(baseMetrics)) {
      const currentValue = currentMetrics[metric];
      if (typeof currentValue !== "number") {
        problems.push(
          `覆盖率门槛 ${key} 的 ${metric} 维度消失 —— 少一个维度少一条判据，须补签字并说明为什么`,
        );
        continue;
      }
      if (currentValue < baseValue) {
        const signed = signedDrops.some((drop) =>
          isSignedDrop(drop, key, metric, baseValue, currentValue),
        );
        if (!signed) {
          problems.push(
            `${key} :: ${metric} 相对主干是**下降**（${baseValue} → ${currentValue}）—— ` +
              `降覆盖率门槛必须签字：在 ${SIGNED_REL} 的 drops 里写 ` +
              `{ key, metric, movedFrom: ${baseValue}, value: ${currentValue}, movedIssue: "#<单号>" }`,
          );
        }
      } else if (currentValue > baseValue) {
        tightened += 1;
      }
    }
  }
  const added = Object.keys(current).filter((key) => !(key in baseline));
  if (tightened > 0) {
    notes.push(`覆盖率门槛相对主干收紧 ${tightened} 项（只升不降方向，放行）`);
  }
  if (added.length > 0) {
    notes.push(`覆盖率门槛新增 ${added.length} 个桶（只升不降方向，放行）`);
  }
  return { problems, notes };
}

module.exports = {
  analyzeCoverageThresholds,
  extractCoverageThresholds,
  loadBaselineCoverageThresholds,
  loadCurrentCoverageThresholds,
  readSignedDrops,
  SIGNED_REL,
};
