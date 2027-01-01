#!/usr/bin/env node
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
const { scriptArgs } = require("../lib/cli.mjs");

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const ARGS = new Set(scriptArgs());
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

/** 视图内裸请求（S1 的同形，落到组件体内则算违规）。 */
const BARE_FETCH = /^(?:fetch|vanillaApi)$/;

/** 判据自己的夹具**不进扫描面**（§11.14.2：量具不是存量）。 */
const FIXTURE_SKIP = new Set(["tests/passive-view-io-gate.test.ts"]);

/**
 * **结构性认下的站点** —— 逐条写明「为什么这一处该持有点 IO」。
 *
 * 不是基线、不是豁免存量：每一条都要说清它为什么**必须**在这一格取数，而
 * 「众视图共用的提示级组件」那一条（#5472 的靶子）永远不该出现在这里 —— 那种站点
 * 的修法是**把结论经 prop 传下去**，不是登记。
 *
 * 认的是「这一处调的是这个钩子」，不是「这份文件免检」：文件里再长出一个新的取数点，
 * 理由不会跟着变 —— 那些新站点照旧红。`--report` 会把它们连同理由一起打出来
 * （与 `check-click-keyboard` 的 `EXEMPT_SITES` 同一口径：认下 ≠ 不存在）。
 *
 * @type {Record<string, {reason: string, expect: string[]}>}
 */
const EXEMPT_SITES = {
  /* 本期**一条都没有**：取数搬到宿主容器（`src/app/**` 那一层，判据不扫它）之后，
   * `src/components/**` 里没有任何组件该持有它。这个出口留着是给「全目录只有这一处
   * **必须**在这里取数」的形态 —— 登记时逐条写明理由，`--report` 会连理由一起打出来。 */
};

/** 内部取数钩子：出现即算「这个组件自己取数」。
 *  `use<Name>Format()` 一族是本仓「回读一份服务端事实」的命名形态（#5450 的
 *  `useRuntimeFormat`），它们与 `useTRPC()` 同性质 —— 按名认，不做类型推断。 */
const INTERNAL_FETCH_HOOK = /^(?:useTRPC|useQuery|useRuntimeFormat|use\w+Format)$/;

/**
 * **前端渲染件的文件后缀**（`src/components/**` 只有这一种扫得到的形态）。
 *
 * 为什么这条是必须的（实测，别再删）：判据的**夹具**本身必须写在能证明「红灯真的会亮」
 * 的地方 —— 而 CI 上那里只有**已提交**的树。`DataLocationBadge.test.tsx` 会把
 * `~/lib/data-location/use-runtime-format` 桩成一个**同名的本地替身**：
 *
 *     vi.mock("~/lib/data-location/use-runtime-format", () => ({
 *       useRuntimeFormat: () => runtimeFormat.value,
 *     }));
 *
 * 桩体里那句 `useRuntimeFormat: () => …` 在 AST 上就是一个**恒真的调用形状** ——
 * 判据若不认「这条语句是不是在 mock 工厂里」，红灯就会在 CI 上永远亮着，而本地
 * （没有那个文件的那份检出 / 不同顺序）看不见。#5469 之后本地与 CI 判据逐字同源，
 * 这一格必须两边都认。
 */
const IGNORED_CALL_PREFIX = /^(?:vi|vitest|jest|mock|cy|when|then|doMock|unmock)\./;

/**
 * 这一条语句**是不是「取数」**：`useXxx(...)` 直接调 / `trpc.x.y.useXxx(...)` /
 * `useQuery(...)`。**不认** `key: () => value` 这种对象属性里的形状 —— 那是
 * 「某个回调长什么样」，不是「这个组件此刻发了一个请求」（`vi.mock` 的工厂、
 * 事件处理器、`map` 的回调都长这样）。判据要的是「组件体**执行到**这一句」，
 * 属性值里定义的箭头函数不在此列。
 */
/** @param {import("typescript").CallExpression} node @param {import("typescript").Node | undefined} parent */
function isFetchCall(node, parent) {
  const callee = node.expression;
  if (ts.isIdentifier(callee)) {
    return INTERNAL_FETCH_HOOK.test(callee.text) || BARE_FETCH.test(callee.text);
  }
  if (ts.isPropertyAccessExpression(callee)) {
    const full = callee.getText(node.getSourceFile());
    if (IGNORED_CALL_PREFIX.test(full)) {
      return false;
    }
    /* `React.useRef(...)` / `React.useState(...)` 是 React 自己的 hook —— 名字匹配
     * `use\w+` 的窄口径会把它们全算成取数（实测 97 处误报，全是 `React.useXxx`）。
     * 本仓的取数钩子一律**具名导入**（`useTRPC()` / `useQuery()` / `useRuntimeFormat()`），
     * 所以点号形态只认 `trpc.x.y.queryOptions()` 那一族。 */
    if (!/^(?:queryOptions|query|useSuspenseQuery|refetch)$/.test(callee.name.text)) {
      return false;
    }
    if (ts.isIdentifier(callee.expression) && BARE_FETCH.test(callee.expression.text)) {
      return true;
    }
    return false;
  }
  /* `useQuery(trpc.x.y.queryOptions())` 的外层已经在上面认了；这里只剩一种要放的：
   * **对象字面量属性值**（`useRuntimeFormat: () => …` / `onClick: () => fetch(…)`）。 */
  void parent;
  return false;
}

/** 组件导出的判定：首字母大写的函数 / 常量，且文件带 `"use client"`。 */
/** @param {string} name */
const isComponentName = (name) => /^[A-Z]/.test(name);

/**
 * @param {string} dir
 * @returns {string[]}
 */
function walk(dir) {
  /** @type {string[]} */
  const out = [];
  /** @type {fs.Dirent[]} */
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

/** 组件体的语句序列：`function A(){}` / `const A = () => {}` / `const A = function(){}`。 */
/**
 * @param {import("typescript").SourceFile} sf
 * @returns {{ name: string; node: import("typescript").Node }[]}
 */
function componentBodies(sf) {
  /** @type {{ name: string; node: import("typescript").Node }[]} */
  const bodies = [];
  /**
   * @param {import("typescript").Identifier | import("typescript").BindingName} nameNode
   * @param {import("typescript").Node} body
   */
  const take = (nameNode, body) => {
    const name = nameNode.getText(sf);
    if (isComponentName(name)) {
      bodies.push({ name, node: body });
    }
  };
  /** @param {import("typescript").Node} node */
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      take(node.name, node.body);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const init = node.initializer;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
        take(node.name, init.body);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return bodies;
}

/** 文件顶部的指令序言里有没有 `"use client"`。
 *
 *  走 AST 的 **prologue**（`sf.statements` 里连续的字符串字面量语句）而不是拿正则剥注释：
 *  「跳过前导注释」那根正则带着块注释剥除的形状（`[\s\S]*?` 接星号斜线），会被
 *  `tests/strip-comments-single-source` 当作内联副本点名（ISSUE #2969）—— 而这里
 *  根本不是剥注释，语义不同、换不了共享件。用 prologue 判既准确又不留那根串。 */
/** @param {import("typescript").SourceFile} sf */
function hasUseClientDirective(sf) {
  for (const stmt of sf.statements) {
    if (!ts.isExpressionStatement(stmt) || !ts.isStringLiteral(stmt.expression)) {
      break; /* 指令序言到此为止 */
    }
    if (stmt.expression.text === "use client") {
      return true;
    }
  }
  return false;
}

/**
 * 规则本体：只吃已解析的 `SourceFile`（共享颗粒度见 §13.5.8.2 第四笔账）。
 *
 * @param {import("typescript").SourceFile} sf
 * @returns {{line:number, component:string, rule:string, detail:string}[]}
 */
/**
 * @param {import("typescript").SourceFile} sf
 * @returns {{ line: number; component: string; rule: string; detail: string }[]}
 */
function scanTree(sf) {
  /* 没有 `"use client"` 的文件不判：那是服务端组件 / 纯逻辑件，取数在那里是定义。 */
  if (!hasUseClientDirective(sf)) {
    return [];
  }
  /** @type {{ line: number; component: string; rule: string; detail: string }[]} */
  const sites = [];
  const bodies = componentBodies(sf);
  for (const body of bodies) {
    /** @type {{ line: number; hit: string }[]} */
    const hits = [];
    /**
     * @param {import("typescript").Node} node
     * @param {import("typescript").Node | undefined} parent
     */
    const visit = (node, parent) => {
      if (ts.isCallExpression(node) && isFetchCall(node, parent)) {
        const at = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const callee = node.expression.getText(sf);
        hits.push({ line: at, hit: callee });
      }
      ts.forEachChild(node, (child) => {
        visit(child, node);
      });
    };
    visit(body.node, undefined);
    for (const h of hits) {
      sites.push({ line: h.line, component: body.name, rule: "H1", detail: h.hit });
    }
  }
  return sites;
}

/** @param {string} abs */
function scanFile(abs) {
  const src = fs.readFileSync(abs, "utf8");
  return scanTree(ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
}

/**
 * @param {Map<string, import("typescript").SourceFile>} [parsed]
 *   聚合档 `run-ast-gates.cjs` 注入的**共享解析结果**（键 = 绝对路径）。
 */
/**
 * @param {Map<string, import("typescript").SourceFile>} [parsed]
 * @returns {Map<string, { line: number; component: string; rule: string; detail: string }[]>}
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
    const exempt = EXEMPT_SITES[rel];
    /* 认的是**这一处**（组件名 + 钩子名），不是「这份文件免检」：同一份文件里再长出一个
     * 取数点，组件名不同、站点不同 ⇒ 照旧阻断（免检清单正是会静默过期的那一类）。 */
    const remaining = exempt
      ? hit.filter((h) => !exempt.expect.includes(`${h.component}|${h.detail}`))
      : hit;
    if (remaining.length) {
      sites.set(rel, remaining);
    }
  }
  return sites;
}

/** @param {Map<string, import("typescript").SourceFile>} [parsed] */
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
    const exemptLines = Object.entries(EXEMPT_SITES).map(
      ([rel, { reason, expect }]) =>
        `  · ${rel}（认下的：${expect.join(" / ")}）\n      理由：${reason}`,
    );
    if (exemptLines.length) {
      console.log(
        `\n[passive-view-io] 结构性认下的站点 ${exemptLines.length} 份（不进计数，逐条写明理由）：`,
      );
      for (const line of exemptLines) {
        console.log(line);
      }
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
  /** @param {string} name @param {string} src */
  scanSource: (name, src) =>
    scanTree(ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)),
  main,
  collect,
  FIXTURE_SKIP,
  EXEMPT_SITES,
  INTERNAL_FETCH_HOOK,
};

if (require.main === module) {
  process.exit(main());
}
