/**
 * doc-stale-scan.mjs —— 文档陈旧候选的只读探针。
 *
 * 文档里的路径 / 反引号标识符 / `pnpm <名字>` / `path#slug` 锚点过期，过去每批
 * 都临时写一份探针（`changelog.d/0-docs-stale-*` 共 14 批）。本入口只出「候选 +
 * 行号 + 上下文 + 命中数」，**不自动改、不判缺陷** —— 零命中可能是框架名或历史自注，
 * 机器判不了，定性仍由人读语境（§12.18 末句：不新写启发式判缺陷）。
 *
 * 与 `pnpm doc:check` 的分工：**确定过期（`verdict=stale`）那一档已接进 `doc:check` 的硬门槛**
 * （`scripts/gates/check-doc-stale-paths.cjs` 的 `checkDocStalePaths`，`--kind path`，
 * 遍历面 = `SCOPED_DOCS`，存量已清零 ⇒ 命中即红），分档口径由本模块的 `scanDocRows` 现算
 * —— 判据与巡检读同一份分档，两处不各写扫描循环。本条是**巡检摘要** —— 把候选分档摆出来、
 * 按文件聚合、给 Top N，默认不打印万行原始候选；逐条明细与行号走 `--json`。
 * `symbol` / `anchor` / `count` 三档仍只出候选（定性归人读语境）。
 *
 * `--kind path` 的候选只收**真路径形态**（代码符号 / 数值 / 说明片段不是候选），
 * 并且分档：
 *   · `ok`（在树）：路径在仓库里查得到（含可解析的尾段 / 省略扩展名简写）；
 *   · `skip`（免判）：非仓库路径（单段名、第三方包名、RPC 方法名、glob / `.git` 内部）、
 *     运行期 / 生成物目录，或上下文已明示历史 / 生成物证据；
 *   · `stale`（确定过期候选）：入库目录里的完整路径，树里查无此物且无历史 / 生成物语境。
 * 读数不再产出「待人工判断」：能确定的一律归 `ok` / `skip` / `stale`，定性仍可读 `--json`
 * 明细与上下文复核。
 *
 * 用法：`pnpm doc:stale-scan [docs/**] [--kind path|symbol|command|anchor|count] [--max N] [--json]`
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
/* pnpm 内建动词不是 package.json 脚本，不能记成「陈旧」。 */
export const PNPM_BUILTINS = Object.freeze([
  "tauri",
  "store",
  "why",
  "config",
  "audit",
  "outdated",
  "ls",
  "playwright",
  "profile",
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
  skip: "免判",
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
  /* 纯数字段（`bg-primary/15` 这类 tailwind 类名）与 `.` / `..` / `...` 占位段都不是路径段。 */
  if (segs.some((s) => s === "" || s === "." || s === ".." || s === "..." || /^\d+$/.test(s))) {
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
    const s = String(text ?? "");
    /** @type {string[]} */
    const out = [];
    for (const m of s.matchAll(/\bpnpm\s+(?<name>[a-z][\w:-]*)/g)) {
      const name = m.groups?.["name"] ?? "";
      const end = m.index + m[0].length;
      const after = s.slice(end);
      if (
        /^\s+pnpm@/.test(after) ||
        /^\s*(?:\.\.\.|…)/.test(after) ||
        /^[,，。；：、]/.test(after)
      ) {
        continue;
      }
      out.push(name);
    }
    return out;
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

const RESOLVE_EXTS = Object.freeze([".ts", ".tsx", ".js", ".mjs", ".cjs", ".mts", ".cts", ".json"]);
const INDEX_EXTS = Object.freeze([".ts", ".tsx", ".js", ".mjs", ".cjs", ".mts", ".cts"]);
const RPC_VERBS = new Set([
  "list",
  "call",
  "get",
  "read",
  "subscribe",
  "unsubscribe",
  "setLevel",
  "complete",
  "initialized",
]);
const HISTORICAL_CONTEXT =
  /已删除|已整体删除|已整体退役|已随.{0,40}删除|随.{0,40}删除|删除了|已移除|已废弃|废弃删除|已撤掉|撤掉|全部删除|删掉|已不在树上|不在树上|已拆分|拆出|原路径|已去掉|现已删除|不再存在|曾在此列|已删|历史|旧入口|曾经|原已|已迁移|已下线|从来没有|从未有过|从未存在/u;
const GENERATED_CONTEXT =
  /构建产物|运行时生成|生成件|预编译|esbuild\s*输出|打包产物|生成物|dist\/|产物根/u;
const GENERATED_PATH = /(?:^|\/)executor-host\.(?:runtime\.mjs|build\.json)$|\.runtime\.mjs$/u;
/** @param {string} token */
const hasFileExt = (token) => /\.[A-Za-z][A-Za-z0-9]{0,5}$/.test(token.split("/").at(-1) ?? "");

/** 无扩展名路径候选：尝试补常见源码扩展名或 index 文件。
 * @param {string} token
 * @param {ReturnType<typeof buildIndex>} index
 */
export function resolvesWithExtension(token, index) {
  if (hasFileExt(token)) {
    return false;
  }
  for (const ext of RESOLVE_EXTS) {
    if (index.paths.has(`${token}${ext}`)) {
      return true;
    }
  }
  for (const ext of INDEX_EXTS) {
    if (index.paths.has(`${token}/index${ext}`)) {
      return true;
    }
  }
  return false;
}
/**
 * 省略前缀 / 扩展名的简写路径：尾段能对上仓库里的真实文件或目录。
 *
 * @param {string} token
 * @param {ReturnType<typeof buildIndex>} index
 */
export function resolvesSuffix(token, index) {
  if (index.suffixes.has(token)) {
    return true;
  }
  if (hasFileExt(token)) {
    return false;
  }
  for (const ext of RESOLVE_EXTS) {
    if (index.suffixes.has(`${token}${ext}`) || index.suffixes.has(`${token}/index${ext}`)) {
      return true;
    }
  }
  return false;
}
/**
 * `.gitignore` 里的目录条目：既认仓库相对前缀，也认无斜杠条目的任意层目录段
 * （如 `__pycache__/` 会落在 `scripts/__pycache__`）。
 *
 * @param {string} token
 * @param {string[]} ignored
 */
function isIgnoredPath(token, ignored) {
  return ignored.some((root) => {
    if (token === root || token.startsWith(`${root}/`)) {
      return true;
    }
    return !root.includes("/") && token.split("/").includes(root);
  });
}
/** @param {string} token */
function looksLikeRpcMethod(token) {
  const segs = token.split("/");
  return segs.length >= 2 && segs.length <= 4 && RPC_VERBS.has(segs.at(-1) ?? "");
}

/** @param {string} token @param {ReturnType<typeof buildIndex>} index @param {string} [context] @returns {"ok" | "skip" | "stale"} */
export function classifyPath(token, index, context = "") {
  if (index.paths.has(token)) {
    return "ok";
  }
  if (resolvesWithExtension(token, index)) {
    return "ok";
  }
  if (resolvesSuffix(token, index)) {
    return "ok";
  }
  const segs = token.split("/");
  if (token.includes("*")) {
    return "skip";
  }
  if ((segs[0] ?? "") === ".git") {
    return "skip";
  }
  if (isIgnoredPath(token, index.ignored)) {
    return "skip";
  }
  if (segs.length === 1) {
    return "skip";
  }
  const [first = "", second = ""] = segs;
  if (first.startsWith("@") ? index.deps.has(`${first}/${second}`) : index.deps.has(first)) {
    return "skip";
  }
  if (looksLikeRpcMethod(token)) {
    return "skip";
  }
  if (GENERATED_PATH.test(token)) {
    return "skip";
  }
  if (HISTORICAL_CONTEXT.test(context) || GENERATED_CONTEXT.test(context)) {
    return "skip";
  }
  if (!index.topLevel.has(first)) {
    return "skip";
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
 * @returns {{counts: {ok:number, skip:number, pending:number, stale:number}, stale: Array<{file:string, tokens:Array<{token:string, count:number, lines:number[]}>}>, pending: Array<{file:string, tokens:number, count:number}>, left: {stale:number, pending:number}}}
 */
export function summarize(rows, { max = DEFAULT_MAX } = {}) {
  const counts = { ok: 0, skip: 0, pending: 0, stale: 0 };
  for (const r of rows) {
    if (r.verdict === "ok") {
      counts.ok += 1;
    } else if (r.verdict === "stale") {
      counts.stale += 1;
    } else if (r.verdict === "skip") {
      counts.skip += 1;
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
