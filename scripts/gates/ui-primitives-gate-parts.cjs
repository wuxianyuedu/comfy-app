const { scriptArgs } = require("../lib/cli.mjs");

const fs = require("node:fs");
const path = require("node:path");
const {
  SCAN_DIRS,
  LIB_SCANNED_RULES,
  UI_ALSO_SCANNED,
  HOOKS_ALSO_SCANNED,
  UI_ONLY_RULES,
  EXEMPT_FILES,
  RULES,
  RULE_TIER_IDS,
  HARD_GATE_RULES,
} = require("../ui-primitives/ui-primitives-rules.cjs");

const ROOT = path.resolve(__dirname, "../..");

const ARGS = new Set(scriptArgs());

const REPORT_ONLY = ARGS.has("--report");

const UPDATE = ARGS.has("--update");

const STRICT = ARGS.has("--strict");

const BASELINE = path.join(__dirname, ".ui-primitives-baseline.json");

/* ── 扫描范围 ────────────────────────────────────────────── */

/** 某文件是否被指定判据豁免。 */
/** @param {string} id @param {string} rel */
function isExemptFile(id, rel) {
  const map = /** @type {Record<string, Array<{re: RegExp}>>} */ (EXEMPT_FILES);
  return (map[id] ?? []).some((e) => e.re.test(rel));
}

/** rule id → 档位名；未登记的 id 返回 `null`（调用方据此报错）。 */
/** @param {string} id */
function tierOf(id) {
  for (const [tier, ids] of Object.entries(RULE_TIER_IDS)) {
    if (ids.includes(id)) {
      return tier;
    }
  }
  return null;
}

/** 档位清单（顺序即输出顺序）：CORE 在前 —— 它是地基本身。 */
const TIER_ORDER = Object.keys(RULE_TIER_IDS);

/** 档位的人话名字（只用于 `--report` 的分组标题，不是判据）。 */
const RULE_TIER_LABEL = {
  CORE: "基元层 · 出口是已固化的基元/小工具，形态长期不动",
  SURFACE: "业务面 · 出口多为近几批接上的零引用基元，形态随业务走",
};

/**
 * 分档自检：每条判据**恰好**落在一档里 —— 漏登记与重复登记都是真故障。
 *
 * 为什么要在脚本自己里判（而不是靠人记得登记）：这一层是**给人看的组织方式**，
 * 漏登记的形态恰恰是静默的 —— 新判据照常跑、照常阻断，只是它不出现在任何一档的
 * 分组里，于是 `--report` 少列一条、失败输出把它漏掉。这与 §13.5.12
 * 「判据在场 ≠ 判据在跑」是同一族：**这里判的是「判据在场 ≠ 判据被分类」**。
 *
 * @returns {string[]} 问题清单（空数组 = 通过）
 */
function tierProblems() {
  const problems = [];
  const seen = new Map();
  for (const [tier, ids] of Object.entries(RULE_TIER_IDS)) {
    for (const id of ids) {
      if (!RULES[id]) {
        problems.push(`${tier} 登记了不存在的判据 ${id}`);
      }
      if (seen.has(id)) {
        problems.push(`${id} 同时登记在 ${seen.get(id)} 与 ${tier}`);
      }
      seen.set(id, tier);
    }
  }
  for (const id of Object.keys(RULES)) {
    if (!seen.has(id)) {
      problems.push(`${id} 未登记档位（RULES 里有、RULE_TIER_IDS 里没有）`);
    }
  }
  return problems;
}

/**
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
function walk(dir, out = []) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) {
    return out;
  }
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === "__snapshots__") {
        continue;
      }
      walk(rel, out);
    } else {
      out.push(rel);
    }
  }
  return out;
}

/** @param {string} r */
const isTest = (r) => /\.test\.[cm]?[jt]sx?$/.test(r) || r.includes("/__tests__/");

/** 扫一份视图文件、按规则计数写进 files（ui/ 与 hooks/ 的豁免只对「数视图实现」的判据成立）。 */
/** @param {string} rel @param {string} text @param {Record<string, Record<string, number>>} files */
function collectFileRules(rel, text, files) {
  const inUi = rel.startsWith("src/components/ui/");
  const inHooks = /\/hooks\//.test(rel);
  const inLib = /^src\/(?:lib|server)\//.test(rel);
  for (const [id, rule] of Object.entries(RULES)) {
    if (isExemptFile(id, rel)) {
      continue;
    }
    /* P67 引入的对偶判据：这条账问的就是 ui/ 层自己有没有绕开 shadcn
     * 基元（Badge / Progress / Slider / Empty / Field），视图层里同样的
     * 命名形态是消费基元的业务包装、不该被算进来。见 UI_ONLY_RULES 上方
     * 的注释。**分支必须短路在下面三条之前**：否则 ui/ 会先被
     * `inUi && !UI_ALSO_SCANNED.has(id)` 早一步 continue 掉、UI_ONLY
     * 反而永远扫不到自己该扫的那一层。 */
    if (UI_ONLY_RULES.has(id)) {
      if (!inUi) {
        continue;
      }
    } else {
      if (inUi && !UI_ALSO_SCANNED.has(id)) {
        continue;
      }
      if (inHooks && !HOOKS_ALSO_SCANNED.has(id)) {
        continue;
      }
      if (inLib && !LIB_SCANNED_RULES.has(id)) {
        continue;
      }
    }
    const n = rule.count(text);
    if (n > 0) {
      files[rel] ??= {};
      files[rel][id] = n;
    }
  }
}

/** 收集当前各文件的违规计数：rel -> { P1?, P2?, P3?, P4? }。
 *  硬闸判据（HARD_GATE_RULES）一并收进来，由 main 分开判定：棘轮只看前者，
 *  后者必须恒为 0。 */
function collect() {
  const files = /** @type {Record<string, Record<string, number>>} */ ({});
  for (const dir of SCAN_DIRS) {
    for (const rel of walk(dir)) {
      if (!/\.[jt]sx?$/.test(rel) || rel.endsWith(".d.ts")) {
        continue;
      }
      if (isTest(rel)) {
        continue;
      }
      /* `ui/` 豁免与 `hooks/` 豁免都**只对「数视图实现」的判据**成立：
       *   · P1/P2/P3 数的是视图里手写 `<button>` / portal / spinner ——
       *     `ui/` 与 `hooks/` 里出现不是「自己实现一份」；
       *   · 反过来，P40「复制之后给什么反馈」在 `ui/json-viewer` 也有消费点，
       *     整体跳过会让出口的消费点无从校验 —— 所以本批三条不走 `ui/` 豁免。 */
      const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
      collectFileRules(rel, text, files);
    }
  }
  return files;
}

/** 棘轮口径的计数：剔掉硬闸判据（它们的判据是「必须为 0」，不进基线）。 */
/** @param {Record<string, Record<string, number>>} map */
function ratchetOnly(map) {
  /** @type {Record<string, Record<string, number>>} */
  const out = {};
  for (const [rel, counts] of Object.entries(map)) {
    /** @type {Record<string, number>} */
    const keep = {};
    for (const [id, n] of Object.entries(counts)) {
      if (!HARD_GATE_RULES.has(id)) {
        keep[id] = n;
      }
    }
    if (Object.keys(keep).length) {
      out[rel] = keep;
    }
  }
  return out;
}

/** 硬闸判据的命中清单（须为空，否则阻断）。 */
/** @param {Record<string, Record<string, number>>} map */
function hardGateHits(map) {
  /** @type {string[]} */
  const hits = [];
  for (const [rel, counts] of Object.entries(map)) {
    for (const id of Object.keys(counts)) {
      if (HARD_GATE_RULES.has(id)) {
        hits.push(`${id} → ${rel}（${counts[id]} 处）`);
      }
    }
  }
  return hits;
}

/** @param {Record<string, Record<string, number>>} map */
function total(map) {
  let n = 0;
  for (const v of Object.values(map)) {
    for (const c of Object.values(v)) {
      n += c;
    }
  }
  return n;
}

/** @param {Record<string, Record<string, number>>} files */
function writeBaseline(files) {
  fs.writeFileSync(
    BASELINE,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString().slice(0, 10),
        note:
          "视图层自实现 UI 基元的存量（规范 16 §16.2.3）。当前全部判据都是硬闸" +
          "（须为 0），下面的 rules 只登记**仍是棘轮**的那几条 —— 空对象是正常状态，" +
          "不是基线丢了。新增违规请先改用 ui/ 基元，不要用 --update 放水。" +
          "豁免口径见脚本内 EXEMPT_DIRS（与规范 §16.2.3 同源）。",
        rules: Object.fromEntries(
          Object.entries(RULES)
            .filter(([id]) => !HARD_GATE_RULES.has(id))
            .map(([id, r]) => [id, r.label]),
        ),
        total: total(files),
        files,
      },
      null,
      2,
    )}\n`,
  );
}

module.exports = {
  ROOT,
  ARGS,
  REPORT_ONLY,
  UPDATE,
  STRICT,
  BASELINE,
  isExemptFile,
  tierOf,
  TIER_ORDER,
  RULE_TIER_LABEL,
  tierProblems,
  walk,
  isTest,
  collectFileRules,
  collect,
  ratchetOnly,
  hardGateHits,
  total,
  writeBaseline,
};
