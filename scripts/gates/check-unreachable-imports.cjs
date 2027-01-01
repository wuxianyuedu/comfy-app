#!/usr/bin/env node
/**
 * 断链 import 判定 —— 规范见 docs/standards/12-代码组织与文件结构.md §12.7.1。
 *
 * 背景（ISSUE #5441）：「按 tsc 的 `TS2307` 输出自动探测正确深度并改写 import」这件事，
 * 此前由 `scripts/devtools/repair-imports.cjs` 兜着，而那份脚本自称「一次性」——
 * 于是一份**有判决能力**的东西既不在类型判决面（它自己带 `@ts-nocheck`），
 * 也不在门禁链的盘点里（`check-gate-executors.cjs` 把它当一次性工具放过）。
 * 「这份还能不能用」没有任何东西回答得了。
 *
 * 这里的切法是**把判定与改写分开**，两份各自归位：
 *   · **判定**归本判据：一个 `src/**` 里的 import 说明符，若它明确指向仓库内
 *     （`.` 开头，或 `@/` / `~/` 别名），而磁盘上没有能解析到的文件 —— 这就是断链。
 *     硬闸：命中即退 1，没有基线（存量实测 0，见每次运行的读数行）。
 *   · **改写**没有任何自动化执行者：一次性的那轮已经做完了，而要长期做这件事
 *     需要的是一条「按 tsc 输出批量改多文件」的能力，那属于**新能力**，要单独立单
 *     评估（硬规则 29），不该靠一份假装是一次性的脚本兜着。所以退役。
 *
 * 为什么不直接找 tsc 要 `TS2307`：那要起一次全量 `tsc`（本仓实测十几秒起、且要
 * 依赖装好），而这条判据只回答「这个说明符指向的文件在不在」，走的是同一套
 * tsconfig 解析口径（`scan/module-graph.mjs` 的 5 个候选后缀，与循环依赖判据、
 * Node-only 可达性判据**共用一份实现**）。tsc 那一层仍是 A 组的事，**不是同一格**：
 * tsc 判的是「编译器怎么理解这个说明符」，本判据判的是「这个说明符有没有落点」，
 * 而后者在 `paths` 别名写歪时会先在模块图上断掉 —— 那一档 tsc 的报错形态是
 * 「整个项目都解析不到」，非常难归因到某一行。
 *
 * 已知边界（刻意）：只判本地说明符。外部包（`react` / `node:fs`）解不到仓库文件是
 * **正常答案**，判它们等于把 `node_modules` 状态拉进判据；那个问题的执行者是
 * `pnpm install` 与 tsc。
 *
 * 用法:
 *   node scripts/gates/check-unreachable-imports.cjs            # 检查(硬闸:命中即退 1)
 *   node scripts/gates/check-unreachable-imports.cjs --report   # 只出清单不判失败(盘点用)
 *   --staged(钩子用)仅当暂存改动落在 `src/**` 内才扫，口径见 §13.5.8.2
 */
const fs = require("node:fs");
const path = require("node:path");

const { skipUnlessStagedTouches } = require("./gate-scan-read.cjs");
const { scriptArgs } = require("../lib/cli.mjs");

/** 共享的模块图读取器（ESM）：`.cjs` 用动态 `import()` 拿，与本仓既有做法一致。 */
let moduleGraph = null;
async function loadModuleGraph() {
  moduleGraph ??= await import("./scan/module-graph.mjs");
  return moduleGraph;
}

/* 扫描根取 cwd(与 check-circular-deps.cjs 同口径:门禁在仓库根被调用)。 */
const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
const ARGS = new Set(scriptArgs());
const STAGED = ARGS.has("--staged");
const REPORT_ONLY = ARGS.has("--report");

/** 扫描目录（与 `check-circular-deps.cjs` 一致：只看应用源码）。 */
const SCAN_DIRS = ["src"];

/** 仓库根相对、正斜杠形态的路径（读数与归因都用这一形）。 */
/** @param {string} file */
const rel = (file) => path.relative(ROOT, file).split(path.sep).join("/");

/**
 * 「明确指向仓库内」的说明符：相对路径与两条别名前缀。
 *
 * 三者都不是「可能指向仓库内」而是「一定指向仓库内」—— 这正是本判据能当硬闸的
 * 前提：外部包与 node 内建一律不在此列，因此不会有「node_modules 没装所以就红了」。
 *
 * @param {string} spec
 * @returns {boolean}
 */
const isLocalSpec = (spec) =>
  spec.startsWith(".") || spec.startsWith("@/") || spec.startsWith("~/");

/** 逐模块扫断链 import。
 *
 * @param {{ listModules: Function, parseImports: Function, resolveLocal: Function, stripComments: Function }} graph
 */
function scanBrokenImports(graph) {
  /** @type {Array<{ file: string, line: number, spec: string }>} */
  const broken = [];
  /** @type {Array<{ file: string, spec: string }>} */
  const unresolved = [];
  for (const abs of graph.listModules(SRC)) {
    const raw = fs.readFileSync(abs, "utf8");
    const stripped = graph.stripComments(raw);
    for (const im of graph.parseImports(stripped)) {
      if (im.unresolved) {
        unresolved.push({ file: rel(abs), spec: im.spec });
        continue;
      }
      if (!isLocalSpec(im.spec)) {
        continue;
      }
      if (graph.resolveLocal(abs, im.spec, SRC)) {
        continue;
      }
      const at = stripped
        .split("\n")
        .findIndex(
          (/** @type {string} */ line) =>
            line.includes(`"${im.spec}"`) ||
            line.includes(`'${im.spec}'`) ||
            line.includes(`\`${im.spec}\``),
        );
      broken.push({ file: rel(abs), line: at === -1 ? 0 : at + 1, spec: im.spec });
    }
  }
  return { broken, unresolved };
}

async function main() {
  if (STAGED) {
    skipUnlessStagedTouches({ roots: SCAN_DIRS, tag: "[unreachable-imports]" });
  }
  if (!fs.existsSync(SRC)) {
    console.error(
      `[unreachable-imports] 找不到 ${rel(SRC)}/ —— 判据没跑成（不是「没有断链」），exit 2。`,
    );
    process.exit(2);
  }
  const graph = await loadModuleGraph();
  const { broken, unresolved } = scanBrokenImports(graph);
  if (unresolved.length > 0) {
    console.log(
      `[unreachable-imports] 需人工确认的动态说明符 ${unresolved.length} 处（模板串算不出落点）：\n${unresolved
        .map((u) => `  · ${u.file} → ${u.spec}`)
        .join("\n")}\n这条判据不猜落点，也不把这一类读成绿（退出码 2）。`,
    );
  }
  if (broken.length === 0 && unresolved.length === 0) {
    console.log("[unreachable-imports] ✓ 没有断链 import（扫描 src/** 的本地说明符）。");
    process.exit(0);
  }
  if (broken.length > 0) {
    const lines = [
      `[unreachable-imports] 断链 import ${broken.length} 处（说明符指向仓库内，磁盘上没有落点）：`,
      ...broken.map((b) => `  · ${b.file}:${b.line} → "${b.spec}"`),
      "",
      "修法：把说明符改成磁盘上真实存在的那个（相对路径按所在文件算，别名以 src/ 为根）。",
      "      这条判据只报不改 —— 批量改写没有自动化执行者，要的话先立单评估。",
    ];
    console.log(lines.join("\n"));
  }
  if (unresolved.length > 0) {
    process.exit(REPORT_ONLY ? 0 : 2);
  }
  process.exit(REPORT_ONLY ? 0 : 1);
}

void main();
