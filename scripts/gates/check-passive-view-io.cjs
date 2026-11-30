#!/usr/bin/env node
// @ts-nocheck -- 视图层「无 IO 组件」的传参面判据（供 .githooks/pre-commit 的 D 组调用）
/**
 * **提示级 / 展示级组件的传参面**：一个自己不取数、由调用方把结论传下来的组件，
 * 不许在它内部另开一条取数通道（内部 tRPC hook / 形态钩子 / 裸请求）。
 * 规范 17 §17.3.1；立案现场 ISSUE #5472。
 *
 * ── 它判什么（**硬闸**：命中即退 1，无基线、无 `--update`）──
 *
 *   文件导出了一个挂 `"use client"` 的组件，而这个**组件体自己**出现内部取数钩子
 *   （`useTRPC()` / `useRuntimeFormat()` / 任意 `use<X>Format()` / `useQuery(`）或
 *   视图内裸 `fetch(`。`check-ui-logic-separation` 的 S1/S3 判的是「视图文件里出现
 *   取数」，这里判的是**更窄也更容易失明的一格**：一个众视图共用的提示级组件
 *   （徽标 / 图标 / 小标签）被塞进取数之后，所有**不挂 Provider** 的用例会整片红，
 *   而红的方式是**抛错**、不是断言不符 —— 这正是 #5452 的现场：`DataLocationBadge`
 *   里调了一次 `useTRPC()`，`ModeContractEditorView` / `ModelTagManager` /
 *   `SizePresetSection` / `WorkflowLibraryList` / `ModelAdaptersView` 五份用例 50 条
 *   全挂在 `useTRPC() can only be used inside of a <TRPCProvider>` 上。
 *
 *
 * ── 它判**不出来**什么（明写在案，别当成漏报）──
 *
 *   · **绕过它的写法一定存在**（`const ask = useTRPC; ask()` / 经一层薄封装）。判据
 *     抓的是「最常见的那个形状」，它治的是**失明的方向**而不是全部写法 —— 这一档
 *     和 `check-click-keyboard` 那条「只认 `simpleKeyHandler` 这个出口」同一个口径：
 *     认哪些形状是白名单，不是「有没有展开」。
 *   · **不判 prop 该不该存在**。`format?: DataLocationRunFormat` 该不该有、该由谁传，
 *     是设计判断（ISSUE #5472 的结论是「由调用方传」），不是本判据的事。
 *   · **不判宿主页的取数**（`src/app/**` 的 `page.tsx` 里调 tRPC 是正常的），所以
 *     扫描面只有 `src/components/**`。
 *
 * ── 成本 ──────────────────────────────────────────────────────────────
 *
 * 走 TypeScript AST（判的是「这个 hook 在不在函数体里」，正则判不准嵌套与作用域），
 * 扫 `src/components/**` 的 `.tsx`，与 `check-click-keyboard.cjs` 同档 —— 照 §13.5.4
 * 该进钩子；`--staged` 的短路点在 `require("typescript")` 之前。
 *
 * 用法：
 *   node scripts/gates/check-passive-view-io.cjs             # 检查（进 pre-commit D 组）
 *   node scripts/gates/check-passive-view-io.cjs --report    # 只出清单不判失败（盘点用）
 *
 * 退出码 0 = 通过，1 = 阻断。
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(process.argv.slice(2));
const REPORT_ONLY = ARGS.has("--report");
const STAGED = ARGS.has("--staged");

/** 扫描根。**必须在 `--staged` 短路之前**声明。 */
const SCAN_DIRS = ["src/components"];

/* `--staged`（钩子用）＝ 输入面跳过，口径见 §13.5.8.2。
 * 短路点在 `require("typescript")` 之前 —— 那一步 ≈180ms，放后面就白跳过。 */
if (STAGED && !REPORT_ONLY) {
  require("./gate-scan-read.cjs").skipUnlessStagedTouches({
    roots: SCAN_DIRS,
    tag: "[passive-view-io]",
  });
}

const ts = require("typescript");

const FILE_RE = /\.tsx$/;

/** 判据自己的夹具**不进扫描面**（§11.14.2：量具不是存量）。 */
const FIXTURE_SKIP = new Set(["tests/passive-view-io-gate.test.ts"]);

/** 内部取数钩子：出现即算「这个组件自己取数」。
 *  `use<Name>Format()` 一族是本仓「回读一份服务端事实」的命名形态（#5450 的
 *  `useRuntimeFormat`），它们与 `useTRPC()` 同性质 —— 按名认，不做类型推断。 */
const INTERNAL_FETCH_HOOK = /^(?:useTRPC|useQuery|useRuntimeFormat|use\w+Format)$/;

/** 视图内裸请求（S1 的同形，落到组件体内则算违规）。 */
const BARE_FETCH = /^(?:fetch|vanillaApi)$/;

/** 组件导出的判定：首字母大写的函数 / 常量，且文件带 `"use client"`。 */
const isComponentName = (name) => /^[A-Z]/.test(name);

function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".next") {
        continue;
      }
      out.push(...walk(p));
    } else if (FILE_RE.test(e.name)) {
      out.push(p);
    }
  }
  return out;
}

/** 一个调用表达式是不是「自己取数」。 */
function fetchCallOf(node) {
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (
      ts.isIdentifier(callee) &&
      (INTERNAL_FETCH_HOOK.test(callee.text) || BARE_FETCH.test(callee.text))
    ) {
      return callee.text;
    }
    if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      BARE_FETCH.test(callee.expression.text)
    ) {
      return `${callee.expression.text}.${callee.name.text}`;
    }
  }
  return null;
}

/** 组件体的语句序列：`function A(){}` / `const A = () => {}` / `const A = function(){}`。 */
function componentBodies(sf) {
  const bodies = [];
  const take = (nameNode, body) => {
    const name = nameNode.getText(sf);
    if (isComponentName(name)) {
      bodies.push({ name, node: body });
    }
  };
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      take(node.name, node.body);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = node.initializer;
      if ((ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && init.body) {
        take(node.name, init.body);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return bodies;
}

/**
 * 规则本体：只吃已解析的 `SourceFile`（共享颗粒度见 §13.5.8.2 第四笔账）。
 *
 * @param {import("typescript").SourceFile} sf
 * @returns {{line:number, component:string, rule:string, detail:string}[]}
 */
function scanTree(sf) {
  const text = sf.getFullText(sf);
  /* 没有 `"use client"` 的文件不判：那是服务端组件 / 纯逻辑件，取数在那里是定义。 */
  if (!/^\s*(?:\/[\s\S]*?\*\/\s*)?["']use client["']/.test(text)) {
    return [];
  }
  const sites = [];
  const bodies = componentBodies(sf);
  for (const body of bodies) {
    const hits = [];
    const visit = (node) => {
      const hit = fetchCallOf(node);
      if (hit) {
        hits.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, hit });
      }
      ts.forEachChild(node, visit);
    };
    visit(body.node);
    for (const h of hits) {
      sites.push({ line: h.line, component: body.name, rule: "H1", detail: h.hit });
    }
  }
  return sites;
}

function scanFile(abs) {
  const src = fs.readFileSync(abs, "utf8");
  return scanTree(ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
}

/**
 * @param {Map<string, import("typescript").SourceFile>} [parsed]
 *   聚合档 `run-ast-gates.cjs` 注入的**共享解析结果**（键 = 绝对路径）。
 */
function collect(parsed) {
  const sites = new Map();
  for (const abs of SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d)))) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    if (FIXTURE_SKIP.has(rel)) {
      continue;
    }
    const shared = parsed?.get(abs);
    const hit = shared ? scanTree(shared) : scanFile(abs);
    if (hit.length) {
      sites.set(rel, hit);
    }
  }
  return sites;
}

function main(parsed) {
  const sites = collect(parsed);
  const total = [...sites.values()].reduce((n, v) => n + v.length, 0);

  if (REPORT_ONLY) {
    console.log(`[passive-view-io] 盘点：${total} 处 / ${sites.size} 份文件。`);
    for (const [rel, list] of [...sites.entries()].sort()) {
      console.log(
        `  · ${rel}: ${list.length} 处\n${list
          .map((s) => `      ${s.line}: ${s.rule} <${s.component}> ${s.detail}`)
          .join("\n")}`,
      );
    }
    return 0;
  }

  if (total > 0) {
    console.error(
      `[ERROR] 视图层「自己取数」的组件还有 ${total} 处（规范 17 §17.3.1）。\n` +
        "\n  一个自己不取数、由调用方把结论传下来的组件，在它里面另开一条取数通道 ——\n" +
        "\n  // ❌ 组件内部取数：调用方传了 format，它自己又去问一次服务端" +
        "\n  export function Badge({ format }: { format?: Format }) {" +
        "\n    const asked = useRuntimeFormat(); // ← H1" +
        "\n    …" +
        "\n  }" +
        "\n" +
        "\n  // ✅ 结论由调用方传：组件保持纯（没有 Provider 的用例也能画）" +
        "\n  export function Badge({ format }: { format?: Format }) {" +
        "\n    …  // 只读 props" +
        "\n  }" +
        "\n" +
        "\n  判据是硬闸（无基线、无 `--update`）。下方是本轮站点：",
    );
    for (const [rel, list] of [...sites.entries()].sort()) {
      console.error(
        `  · ${rel}: ${list.length} 处\n${list
          .slice(0, 8)
          .map((s) => `      ${s.line}: ${s.rule} <${s.component}> ${s.detail}`)
          .join("\n")}`,
      );
    }
    console.error("\n口径见 docs/standards/17-UI与逻辑分离.md §17.3.1。");
    return 1;
  }

  console.log("[passive-view-io] OK —— 视图组件体内没有取数通道");
  return 0;
}

/* 自测（`tests/passive-view-io-gate.test.ts`）钉的是**站点识别口径**。 */
module.exports = {
  scanTree,
  scanSource: (name, src) =>
    scanTree(ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)),
  main,
  collect,
  FIXTURE_SKIP,
  INTERNAL_FETCH_HOOK,
};

if (require.main === module) {
  process.exit(main());
}
