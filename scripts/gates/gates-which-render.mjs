/**
 * gates-which-render.mjs —— `gates:which` 的**渲染层**（用例那一节 / 规范那一节 / E2E 那一节 /
 * 机器可读报告）。
 *
 * 拆出来的理由只有一条：`gates-which.mjs` 的体量已经在 500 行推荐线上（无增长余量），
 * 而这一节要新增「目录聚合摘要 + `--full-list` + `--json`」三件事。拆的是**呈现**，
 * 判据一个字没搬走 —— 取数仍由 `gates-which.mjs` 起 `affected-tests.mjs` 那条判决链，
 * 本模块只吃它的读数、决定怎么排给人看。
 *
 * 口径：默认档只给**摘要**（份数 + 按目录聚合的 Top N），整份名单要 `--full-list`
 * 或 `--json`。几百份路径铺成一行会把真正要读的三节（门禁 / 份数 / 规范）淹掉，
 * 而完整名单一个字也没少 —— 只是不再默认倒进终端。
 */
const DEFAULT_TOP_DIRS = 12;

/**
 * 日志前缀：唯一出处。`gates-which.mjs` 从本模块 import 同一枚 —— 那一行读数
 * 必须逐字同形，两个文件各写一遍字面量就是两份会漂的口径。
 */
export const TAG = "[gates:which]";

/**
 * 用例清单的**目录聚合**（默认摘要输出的那一半）。
 *
 * 分组口径 = 目录路径（`tests/**` 归一个桶，其余取前三级），只做计数与排序，
 * 不改名单本身 —— 完整名单照旧由 `--full-list` / `--json` 给。
 *
 * @param {string[]} tests
 * @param {number} [topN]
 * @returns {{buckets: Array<{dir: string, count: number}>, rest: number, restDirs: number, total: number}}
 */
export function summarizeTestsByDir(tests, topN = DEFAULT_TOP_DIRS) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const rel of tests) {
    const parts = String(rel).split("/");
    const dir = parts[0] === "tests" ? "tests" : parts.slice(0, -1).slice(0, 3).join("/") || ".";
    counts.set(dir, (counts.get(dir) ?? 0) + 1);
  }
  const sorted = [...counts]
    .map(([dir, count]) => ({ dir, count }))
    .sort((a, b) => (b.count === a.count ? (a.dir < b.dir ? -1 : 1) : b.count - a.count));
  const buckets = sorted.slice(0, topN);
  const restRows = sorted.slice(topN);
  return {
    buckets,
    rest: restRows.reduce((acc, r) => acc + r.count, 0),
    restDirs: restRows.length,
    total: tests.length,
  };
}

/**
 * 名单那一行：`--full-list` 铺开整份，默认只给按目录聚合的摘要。
 *
 * @param {string[]} tests
 * @param {boolean} fullList
 * @returns {string[]}
 */
function listLines(tests, fullList) {
  if (fullList) {
    return [`  · 名单（--full-list）：${tests.join(" ")}`];
  }
  const summary = summarizeTestsByDir(tests);
  const width = Math.max(...summary.buckets.map((b) => b.dir.length), 0);
  const lines = [
    `  · 名单摘要（按目录聚合，Top ${summary.buckets.length}；完整名单用 --full-list / --json）：`,
  ];
  for (const b of summary.buckets) {
    lines.push(`      - ${b.dir.padEnd(width)}  ${b.count}`);
  }
  if (summary.restDirs > 0) {
    lines.push(
      `      - 其余 ${summary.restDirs} 个目录  共 ${summary.rest} 份（并用 --json 看全量）`,
    );
  }
  return lines;
}

/**
 * 用例那一节：吃 `affected-tests.mjs` 判决链的读数，决定怎么排给人看。
 *
 * `got.ok === false` 时**把它的 stdout / stderr 原样带回来**（不折成空清单）——
 * 「没取到读数」与「零条用例」在下游是完全不同的两件事。
 *
 * @param {{ok: boolean, reason?: string, stdout?: string, stderr?: string,
 *   result?: {mode: string, tests: string[], reasons: Record<string, string | undefined>}}} got
 * @param {{fullList?: boolean, fixedStructural?: readonly string[]}} [opts]
 * @returns {{lines: string[], ok: boolean, tests: string[], mode: string}}
 */
export function testsSection(got, opts = {}) {
  if (!got.ok) {
    const lines = [
      `${TAG} 用例（来自 scripts/affected-tests/affected-tests.mjs 的判决链）：⚠ 没取到读数（${got.reason}）—— 这不是「不用跑」`,
    ];
    for (const line of `${got.stdout ?? ""}${got.stderr ?? ""}`
      .trim()
      .split("\n")
      .filter(Boolean)) {
      lines.push(`  │ ${line}`);
    }
    return { lines, ok: false, tests: [], mode: "" };
  }
  const fixed = opts.fixedStructural ?? [];
  const { mode, tests, reasons } = got.result ?? { mode: "", tests: [], reasons: {} };
  const extra = tests.filter((t) => !fixed.includes(t)).length;
  const lines = [
    `${TAG} 用例（来自 scripts/affected-tests/affected-tests.mjs 的判决链）`,
    `  · 模式 ${mode}${mode === "all" ? "（放弃收窄：固定清单全跑 + 本次变更命中，不是全量）" : "（增量面）"}` +
      ` · 共 ${tests.length} 份（固定清单 ${tests.length - extra} + 受影响 ${extra}）`,
  ];
  if (typeof reasons["note"] === "string") {
    lines.push(`  · 说明：${reasons["note"]}`);
  }
  if (typeof reasons["faceSkipped"] === "string") {
    lines.push(`  · 固定清单按输入面跳过：${reasons["faceSkipped"].split(" ").join(" / ")}`);
  }
  if (typeof reasons["skipped"] === "string") {
    lines.push(`  · 已知基线红剔除：${reasons["skipped"].split(" ").join(" / ")}`);
  }
  lines.push(...listLines(tests, opts.fullList === true));
  return { lines, ok: true, tests, mode };
}

/**
 * 机器可读那一份：整份结构化读数（含**完整**用例名单），一行 JSON 打在 stdout。
 *
 * `exitCode` 与进程退出码同源 —— 调用方读一个字段就知道这一跑有没有结论，
 * 不必从输出行里猜。人读的那几行（「改动面：…」）不进这份 JSON。
 *
 * @param {{changed: string[], via: string, gates: {lines: string[], ok: boolean},
 *   tests: {lines: string[], ok: boolean, tests: string[], mode: string},
 *   docs: string[], e2e: string[], exitCode: number}} input
 * @returns {Record<string, unknown>}
 */
export function reportJson({ changed, via, gates, tests, docs, e2e, exitCode }) {
  return {
    changed,
    via,
    gates: gates.lines,
    tests: {
      mode: tests.mode,
      count: tests.tests.length,
      ok: tests.ok,
      list: tests.tests,
      lines: tests.lines,
    },
    docs,
    e2e,
    exitCode,
  };
}

/**
 * 规范那一节：读 `scripts/docs/doc-reading-map.mjs`（`AGENTS.md` 那张表的机器可读副本），
 * 命中路径的行逐条列出，「按动作判断」的行永远单列。
 *
 * @param {{matched: Array<{scope: string, doc: string, spec: string, when?: string}>,
 *   actionOnly: Array<{scope: string, doc: string, spec: string, when?: string}>}} reading
 * @returns {string[]}
 */
export function docsSection(reading) {
  const { matched, actionOnly } = reading;
  const lines = [
    `${TAG} 规范（AGENTS.md「强制先读规范文档的改动范围」的机器可读副本：scripts/docs/doc-reading-map.mjs）`,
  ];
  if (matched.length === 0) {
    lines.push(
      "  · 按路径一行都没命中 —— 表里没有为这批文件登记必读章节（不等于没有约定，下面那两条仍要对照）",
    );
  }
  for (const entry of matched) {
    lines.push(
      `  · ${entry.scope} → ${entry.doc} ${entry.spec}${entry.when ? `（${entry.when}）` : ""}`,
    );
  }
  if (actionOnly.length > 0) {
    lines.push(
      `  · 按**动作**判断、路径匹配不出来的（自己对照）：${actionOnly
        .map((e) => `${e.scope}（${e.when}）→ ${e.doc} ${e.spec}`)
        .join("；")}`,
    );
  }
  return lines;
}
