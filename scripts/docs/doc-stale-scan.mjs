/**
 * doc-stale-scan.mjs —— 文档陈旧候选的只读探针。
 *
 * 文档里的路径 / 反引号标识符 / `pnpm <名字>` / `path#slug` 锚点过期，过去每批
 * 都临时写一份探针（`changelog.d/0-docs-stale-*` 共 14 批）。本入口只出「候选 +
 * 行号 + 上下文 + 命中数」，**不自动改、不判缺陷** —— 零命中可能是框架名或历史自注，
 * 机器判不了，定性仍由人读语境（§12.18 末句：不新写启发式判缺陷）。
 *
 * 与 `pnpm doc:check` 的分工：那一条是硬判（路径 / 锚点 / 裸值对不上权威源就退非零，
 * 判据面是登记过的文档与事实），本条是**巡检摘要** —— 只把候选分档摆出来、按文件聚合、
 * 给 Top N，默认不打印万行原始候选；逐条明细与行号走 `--json`。
 *
 * `--kind path` 的候选只收**真路径形态**（代码符号 / 数值 / 说明片段不是候选），
 * 并且分三档：
 *   · `ok`（在树）：路径在仓库里查得到；
 *   · `pending`（待人工判断）：树里没有，但落点属于运行期 / 生成物目录（`.gitignore` 里的
 *     目录形态条目）、单段简写名、第三方包名，或仓库里另有一份同尾段的路径；
 *   · `stale`（确定过期候选）：入库目录里的完整路径，树里查无此物。
 * 三档都只是读数：`stale` 也可能是有意写的历史快照或占位名，定性仍归人读语境。
 *
 * 用法：`pnpm doc:stale-scan [docs/**] [--kind path|symbol|command|anchor|count] [--max N] [--json]`
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const SKIP = new Set(["node_modules", ".git", ".next", "dist", "coverage", "log", "temp"]);
/* pnpm 内建动词不是 package.json 脚本，不能记成「陈旧」。 */
export const PNPM_BUILTINS = Object.freeze([
  "exec",
  "run",
  "install",
  "add",
  "remove",
  "update",
  "docs",
  "link",
  "unlink",
  "dlx",
  "create",
  "init",
]);

/** 每个分档默认列出的候选条数上限（`--max N` 可调）。 */
export const DEFAULT_MAX = 30;

/** 三档 verdict 的显示名（唯一出处；`ok` 只进计数、不进正文列表）。 */
export const VERDICT_LABEL = Object.freeze({
  ok: "在树",
  pending: "待人工判断",
  stale: "确定过期候选",
});

/* 出现这些字符的 token 不是路径：空白、引号、模板占位、通配、比较符、中文标点。
 * `()` 与 `[]` 放行 —— 路由组 `(main)` 与捕获段 `[...path]` 是真的路径。
 * `#` 也挡：`path#slug` 是锚点形态，归 `--kind anchor` 与 `doc:check`。 */
const NOT_PATH_CHAR = /[\s"'`<>{}|,;:?=*!$%^&+~#（），、；：…·]/;
/* 单段 token 只有在「像文件名」时才算路径（`package.json` 算，`.ps1` / `tools` 不算）。 */
const SINGLE_SEGMENT = /^[A-Za-z0-9_][\w.-]*\.[A-Za-z][A-Za-z0-9]{0,5}$/;

/**
 * 把反引号 token 收成「路径形态」；不是路径 ⇒ null。纯函数，便于用例钉住形状。
 *
 * @param {string} raw
 * @returns {string | null}
 */
export function pathTokenOf(raw) {
  const t = raw.trim();
  if (t.length < 3 || t.length > 200) {
    return null;
  }
  if (NOT_PATH_CHAR.test(t)) {
    return null;
  }
  if (t.includes("://") || t.startsWith("/") || t.startsWith("~") || t.startsWith("-")) {
    return null;
  }
  const norm = t.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (norm === "" || norm.includes("//")) {
    return null;
  }
  const segs = norm.split("/");
  /* 纯数字段（`bg-primary/15` 这类 tailwind 类名）与 `.` / `..` 都不是路径段。 */
  if (segs.some((s) => s === "" || s === "." || s === ".." || /^\d+$/.test(s))) {
    return null;
  }
  const first = segs[0] ?? "";
  if (segs.length === 1 && !SINGLE_SEGMENT.test(first)) {
    return null;
  }
  return norm;
}

/**
 * 从一行正文里抽候选。纯函数，便于用例钉住形状。
 *
 * @param {{text:string, kind:string}} input
 * @returns {string[]}
 */
export function candidatesOf({ text, kind }) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const ticks = [...String(text ?? "").matchAll(/`(?<token>[^`]+)`/g)].map(
    (m) => m.groups?.["token"] ?? "",
  );
  if (kind === "command") {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    return [...String(text ?? "").matchAll(/\bpnpm\s+(?<name>[a-z][\w:-]*)/g)].map(
      (m) => m.groups?.["name"] ?? "",
    );
  }
  if (kind === "path") {
    /** @type {string[]} */
    const out = [];
    for (const tick of ticks) {
      const token = pathTokenOf(tick);
      if (token !== null) {
        out.push(token);
      }
    }
    return out;
  }
  if (kind === "symbol") {
    return ticks.filter((t) => /^[A-Za-z_][\w.-]*$/.test(t));
  }
  if (kind === "anchor") {
    return ticks.filter((t) => /^.+#[\w-]+$/.test(t));
  }
  /* count：数字读数，只给候选不做比较。 */
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return [...String(text ?? "").matchAll(/\b(?<count>\d[\d,]*\s*(?:份|个|条|行))\b/g)].map(
    (m) => m.groups?.["count"] ?? "",
  );
}

/* 建索引时额外整棵跳过的目录：重依赖与并行工作树。运行期 / 生成物落点那批
 * 由 `.gitignore` 现读（见 `ignoredRoots`），不在这里抄第二份。 */
const HEAVY_DIRS = ["node_modules", ".git", ".worktrees", ".pnpm-store"];

/**
 * 运行期 / 生成物落点：取 `.gitignore`（根 + `src-tauri/`）里的**目录形态**条目。
 * 从 `.gitignore` 现读而不是另抄一份清单 —— 抄一份，下一次新增产物目录就漂了。
 *
 * @param {string} [root]
 * @returns {string[]} 仓库相对路径前缀
 */
export function ignoredRoots(root = ROOT) {
  /** @type {string[]} */
  const out = [];
  /** @type {Array<[string, string]>} */
  const files = [
    ["", ".gitignore"],
    ["src-tauri", "src-tauri/.gitignore"],
  ];
  for (const [prefix, name] of files) {
    const full = path.join(root, name);
    if (!fs.existsSync(full)) {
      continue;
    }
    for (const line of fs.readFileSync(full, "utf8").split(/\r?\n/)) {
      const entry = line.trim();
      if (entry === "" || entry.startsWith("#") || entry.startsWith("!")) {
        continue;
      }
      /* 带通配的条目（`_tmp_` 前缀目录、`*.lnk`）不做前缀判据：它匹配的不是一个固定目录。 */
      if (/[*?[\]]/.test(entry)) {
        continue;
      }
      const rel = entry.replace(/^\//, "").replace(/\/$/, "");
      if (rel === "" || !/^[\w./-]+$/.test(rel)) {
        continue;
      }
      out.push(prefix === "" ? rel : `${prefix}/${rel}`);
    }
  }
  return out;
}

/**
 * 仓库路径索引：`paths`（文件与目录）、`suffixes`（各层尾段，认简写）、`topLevel`（入库顶层目录）。
 *
 * @param {string} [root]
 * @returns {{paths:Set<string>, suffixes:Set<string>, topLevel:Set<string>, ignored:string[], deps:Set<string>}}
 */
export function buildIndex(root = ROOT) {
  /** @type {Set<string>} */
  const paths = new Set();
  const ignored = ignoredRoots(root);
  /* 只按**相对路径**跳过 —— 按名字跳会把 `tools/build` 一起吃掉。 */
  const skip = new Set([...HEAVY_DIRS, ...ignored]);
  /** @param {string} dir @param {string} rel */
  const walkTree = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory()) {
        if (skip.has(childRel)) {
          continue;
        }
        paths.add(childRel);
        walkTree(path.join(dir, entry.name), childRel);
      } else {
        paths.add(childRel);
      }
    }
  };
  walkTree(root, "");
  /** @type {Set<string>} */
  const suffixes = new Set();
  /** @type {Set<string>} */
  const topLevel = new Set();
  for (const rel of paths) {
    const segs = rel.split("/");
    topLevel.add(segs[0] ?? "");
    for (let i = 0; i < segs.length; i += 1) {
      suffixes.add(segs.slice(i).join("/"));
    }
  }
  /** @type {Set<string>} */
  const deps = new Set();
  const pkgPath = path.join(root, "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    for (const key of [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ]) {
      deps.add(key);
    }
  }
  return { paths, suffixes, topLevel, ignored, deps };
}

/**
 * 路径候选三档。`pending` 的四条出口都写着「凭什么不定成过期」：
 * 运行期 / 生成物目录、单段简写名、第三方包名、仓库里另有一份同尾段路径。
 *
 * @param {string} token
 * @param {ReturnType<typeof buildIndex>} index
 * @returns {"ok" | "pending" | "stale"}
 */
export function classifyPath(token, index) {
  if (index.paths.has(token)) {
    return "ok";
  }
  const segs = token.split("/");
  if (index.ignored.some((r) => token === r || token.startsWith(`${r}/`))) {
    return "pending";
  }
  if (segs.length === 1) {
    return "pending";
  }
  const [first = "", second = ""] = segs;
  if (first.startsWith("@") ? index.deps.has(`${first}/${second}`) : index.deps.has(first)) {
    return "pending";
  }
  if (!index.topLevel.has(first)) {
    return "pending";
  }
  if (index.suffixes.has(token)) {
    return "pending";
  }
  return "stale";
}

/**
 * 按「文件 × token」聚合：同一处重复出现合并成一条，带命中次数与行号（同类合并）。
 *
 * @param {Array<{file:string, line:number, token:string, verdict:string}>} rows
 * @returns {Array<{file:string, token:string, verdict:string, count:number, lines:number[]}>}
 */
function aggregateByToken(rows) {
  /** @type {Map<string, {file:string, token:string, verdict:string, count:number, lines:number[]}>} */
  const merged = new Map();
  for (const r of rows) {
    const key = `${r.file}\u0000${r.verdict}\u0000${r.token}`;
    const hit = merged.get(key);
    if (hit === undefined) {
      merged.set(key, {
        file: r.file,
        token: r.token,
        verdict: r.verdict,
        count: 1,
        lines: [r.line],
      });
    } else {
      hit.count += 1;
      hit.lines.push(r.line);
    }
  }
  return [...merged.values()];
}

/**
 * 摘要：分档计数 + 按文件聚合的分组。
 *
 * `stale`（确定过期候选）按文件分组、逐条列出 token（同一 token 重复出现合并成一条，
 * 按命中次数降序）；`pending`（待人工判断）量级大且本来就要人读语境，只到**文件级**
 * 计数。`max` 是列出的**条目数**上限（`stale` 逐条 token、`pending` 逐个文件），
 * `left` 报出各自还有多少条没列出。
 *
 * @param {Array<{file:string, line:number, token:string, verdict:string}>} rows
 * @param {{max?: number}} [opts]
 * @returns {{counts: {ok:number, pending:number, stale:number}, stale: Array<{file:string, tokens:Array<{token:string, count:number, lines:number[]}>}>, pending: Array<{file:string, tokens:number, count:number}>, left: {stale:number, pending:number}}}
 */
export function summarize(rows, { max = DEFAULT_MAX } = {}) {
  const counts = { ok: 0, pending: 0, stale: 0 };
  for (const r of rows) {
    if (r.verdict === "ok") {
      counts.ok += 1;
    } else if (r.verdict === "stale") {
      counts.stale += 1;
    } else {
      counts.pending += 1;
    }
  }
  /** @type {Map<string, Array<{token:string, count:number, lines:number[]}>>} */
  const groups = new Map();
  let listed = 0;
  let staleLeft = 0;
  const staleRows = aggregateByToken(rows.filter((r) => r.verdict === "stale")).sort(
    (a, b) =>
      b.count - a.count || a.file.localeCompare(b.file) || (a.lines[0] ?? 0) - (b.lines[0] ?? 0),
  );
  for (const e of staleRows) {
    if (listed >= max) {
      staleLeft += 1;
      continue;
    }
    listed += 1;
    const bucket = groups.get(e.file) ?? [];
    bucket.push({ token: e.token, count: e.count, lines: e.lines });
    groups.set(e.file, bucket);
  }
  const stale = [...groups.entries()].map(([file, tokens]) => ({ file, tokens }));

  /** @type {Map<string, {tokens:Set<string>, count:number}>} */
  const pendingByFile = new Map();
  for (const r of rows) {
    if (r.verdict !== "pending") {
      continue;
    }
    const hit = pendingByFile.get(r.file) ?? { tokens: new Set(), count: 0 };
    hit.count += 1;
    hit.tokens.add(r.token);
    pendingByFile.set(r.file, hit);
  }
  const pendingSorted = [...pendingByFile.entries()]
    .map(([file, v]) => ({ file, tokens: v.tokens.size, count: v.count }))
    .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
  const pending = pendingSorted.slice(0, max);
  const pendingLeft = pendingSorted.length - pending.length;
  return { counts, stale, pending, left: { stale: staleLeft, pending: pendingLeft } };
}

/**
 * 递归收 md 文件。
 * @param {string} dir
 * @param {string[]} [out]
 */
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.has(name)) {
      continue;
    }
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) {
      walk(full, out);
    } else if (name.endsWith(".md")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * 取某个取值型旗标的实参（`--kind` / `--max` 各一次）。
 *
 * @param {string[]} argv
 * @param {string} flag
 * @returns {string | null}
 */
function flagValue(argv, flag) {
  const at = argv.indexOf(flag);
  if (at === -1) {
    return null;
  }
  const value = argv.slice(at + 1).at(0);
  if (value === undefined || value.startsWith("--")) {
    return null;
  }
  return value;
}

/** @param {string[]} argv */
function main(argv) {
  const json = argv.includes("--json");
  const kinds = ["path", "symbol", "command", "anchor", "count"];
  const kind = flagValue(argv, "--kind") ?? "path";
  if (!kinds.includes(kind)) {
    process.stderr.write("[doc-stale-scan] --kind 只认 path|symbol|command|anchor|count。\n");
    return 2;
  }
  const maxRaw = flagValue(argv, "--max");
  const max = maxRaw === null ? DEFAULT_MAX : Number(maxRaw);
  if (!Number.isInteger(max) || max < 1) {
    process.stderr.write("[doc-stale-scan] --max 只认正整数（列出的候选条数上限）。\n");
    return 2;
  }
  /** @type {string[]} */
  const targets = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--kind" || a === "--max") {
      i += 1;
      continue;
    }
    if (!a.startsWith("--")) {
      targets.push(a);
    }
  }
  const roots = targets.length > 0 ? targets : ["docs"];
  const scripts = new Set(
    Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts ?? {}),
  );
  const index = kind === "path" ? buildIndex(ROOT) : null;
  /** @type {any[]} */
  const rows = [];
  for (const target of roots) {
    const full = path.resolve(ROOT, target);
    if (!fs.existsSync(full)) {
      process.stderr.write(`[doc:stale-scan] ${target} 不存在 ⇒ 输入面取不到（退 2）。\n`);
      return 2;
    }
    const files = fs.statSync(full).isDirectory() ? walk(full) : [full];
    for (const file of files) {
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, i) => {
        for (const token of candidatesOf({ text: line, kind })) {
          /** @type {"ok" | "pending" | "stale" | null} */
          let verdict = null;
          if (kind === "path" && index !== null) {
            verdict = classifyPath(token, index);
          } else if (kind === "command") {
            const known = scripts.has(token) || PNPM_BUILTINS.includes(token);
            verdict = known ? "ok" : "pending";
          }
          rows.push({
            file: path.relative(ROOT, file),
            line: i + 1,
            kind,
            token,
            verified: verdict === null ? null : verdict === "ok",
            verdict,
            context: line.trim().slice(0, 160),
          });
        }
      });
    }
  }
  const { counts, stale, pending, left } = summarize(
    rows.map((r) => ({
      file: r.file,
      line: r.line,
      token: r.token,
      verdict: r.verdict ?? "pending",
    })),
    { max },
  );
  if (json) {
    process.stdout.write(`${JSON.stringify({ kind, counts, rows }, null, 2)}\n`);
  } else {
    process.stdout.write(
      `[doc:stale-scan] ${kind}：${rows.length} 条候选（在树 ${counts.ok} · 待人工判断 ${counts.pending} · 确定过期候选 ${counts.stale}）` +
        "\n[doc:stale-scan] 只读探针：不自动改、不判缺陷，定性归人读语境；逐条明细与行号用 --json。\n",
    );
    if (stale.length > 0) {
      process.stdout.write(`▼ ${VERDICT_LABEL.stale}（按文件聚合，同类合并）\n`);
      for (const g of stale) {
        process.stdout.write(`  ${g.file}\n`);
        for (const t of g.tokens) {
          const shown = t.lines.slice(0, 3).join(",");
          const more = t.lines.length > 3 ? `+${t.lines.length - 3}` : "";
          process.stdout.write(`    ${t.token} ×${t.count} · L${shown}${more}\n`);
        }
      }
      if (left.stale > 0) {
        process.stdout.write(
          `  ……另有 ${left.stale} 条未列出（--max 调大上限，或 --json 取全）。\n`,
        );
      }
    }
    if (pending.length > 0) {
      process.stdout.write(`▼ ${VERDICT_LABEL.pending}（只到文件级计数，逐条用 --json）\n`);
      for (const p of pending) {
        process.stdout.write(`  ${p.file} · ${p.count} 条 / ${p.tokens} 个不同 token\n`);
      }
      if (left.pending > 0) {
        process.stdout.write(`  ……另有 ${left.pending} 份文件未列出（--max 调大上限）。\n`);
      }
    }
    if (counts.stale === 0 && counts.pending === 0) {
      process.stdout.write("  ✓ 没有被判为过期或待判断的候选。\n");
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
