#!/usr/bin/env node
/**
 * `dual-ts-parity.mjs` —— 「本仓同时装着两套类型编译器」的**诊断差集复算入口**
 * （规范 `docs/standards/13-提交与-code-review.md` §13.5.14.3）。
 *
 * ## 为什么要有这一格
 *
 * `package.json` 的 devDependencies 里两个别名指向两份不同的编译器：
 *   · `@typescript/native`: `npm:typescript@^7.0.2` —— `tsc --noEmit` 走的那条（主面）；
 *   · `typescript`: `npm:@typescript/typescript6@^6.0.2` —— oxlint 的 typescript 侧解析用。
 * 并存是有意的（TS7 native 提速 + typescript6 兼容 oxlint），但「`tsc` 绿」这句话
 * 此前没写清是哪一套、也没人证明另一套同样绿 —— 一旦两者分叉，症状是
 * 「命令行绿、某个执行者看到的却是红」这一类无法归因的差异。
 *
 * 本入口把「一次全量双编译器诊断对比」从纪律变成一条命令：两套各跑一遍同一份
 * tsconfig，比 `(文件, 行, TS 码)` 的集合差集。
 *
 * ## 退码（三态，与仓内其余档同口径）
 *
 *   `0` = 两套编译器都跑起来，且诊断差集为空（⇒ 两套结论等价）;
 *   `1` = 差集非空（两套对同一份代码给出不同诊断；明细逐条点名）;
 *   `2` = 没跑起来（取不到别名包的 bin / 子进程起不来 / 退出码不是 0 或 1）。
 *         「没跑起来」排在红前面：环境不可信时红与绿都不构成结论。
 *
 * 它不是钩子档：两套全量跑一遍约 90s（主面 13s + 另一套 75s），属排障 / 复核开销，
 * 登记在按需召唤台账（quality-gate 的 `dualTscParity` `run: false` + `.on-demand-duties.json`）。
 *
 * 用法：
 *   node scripts/gates/dual-ts-parity.mjs                       # 判差集（默认 tsconfig.json）
 *   node scripts/gates/dual-ts-parity.mjs --config tsconfig.scripts.json
 *   node scripts/gates/dual-ts-parity.mjs --json                # 结构化结论
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { scriptArgs } from "../lib/cli.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const TAG = "[dual-tsc]";

/**
 * 两个别名的登记：`dep` 是 `package.json` 的 devDependencies 键，`role` 是它在仓内的角色。
 * 「谁是主面」这件事写在这里，不靠 `node_modules` 里那份包名去猜（两份包都自称 typescript）。
 *
 * 刻意写成**两个具名常量**而不是一张数组：数组元素在 `noUncheckedIndexedAccess` 下是
 * `| undefined`，按索引取的每一处都要再加一次空判 —— 而这两个别名本来就各有名字。
 *
 * @typedef {{dep: string, role: string}} Alias
 */
/** @type {Alias} */
const PRIMARY = { dep: "@typescript/native", role: "主面（`tsc --noEmit` 走的那条）" };
/** @type {Alias} */
const SECONDARY = { dep: "typescript", role: "另一套（oxlint 的 typescript 侧解析）" };

/** 诊断行的形状（与 `check-scripts-typecheck.cjs` 的 `DIAG_RE` 同口径）。 */
const DIAG_RE = /^(?<rel>.+?)\((?<line>\d+),(?<col>\d+)\): error (?<code>TS\d+):/;

/**
 * 子进程那一格的最小形状（用例注入 `run` 只给这几栏，不绑 `spawnSync` 的整组重载）。
 *
 * @typedef {(command: string, args: string[], options: Record<string, unknown>) =>
 *   {status?: number | null, stdout?: string | null, stderr?: string | null,
 *    error?: {code?: string} | null}} RunFn
 */

/**
 * 别名包的解析结果（`resolveAliasBin` 的两种出口）。
 *
 * @typedef {{ok: true, entry: string, bin: string, version: string} | {ok: false, reason: string}} AliasBin
 */

/**
 * 一侧跑完之后的那条读数（诊断集留着给差集比）。
 *
 * @typedef {{dep: string, role: string, bin: string, version: string, diagnostics: string[]}} Side
 */

/**
 * 一侧的成败。
 *
 * @typedef {{ok: true, side: Side} | {ok: false, line: string}} SideRun
 */

/**
 * `compare` 的注入点（不传就是真仓库 + 真子进程那一档）。
 *
 * @typedef {{config?: string, root?: string, run?: RunFn,
 *   resolve?: (dep: string, root: string) => AliasBin}} CompareIo
 */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isRecord(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 依赖别名 → 该包 `bin` 字段里**唯一的那个键**所指的 JS 入口（绝对路径）。
 *
 * 为什么按「包自己的 bin 键」而不是按包名：本仓两份包都申报 `name: "typescript"`，
 * 而 `bin` 键才是 pnpm 摆垫片时用的名字（主面是 `tsc`、另一套是 `tsc6`）。
 * 从包目录 + `bin` 相对路径拼入口，不经过 `.bin` 垫片（Windows 上垫片起不来是老坑）。
 *
 * @param {string} dep `package.json` 的依赖别名
 * @param {string} root 检出根
 * @returns {AliasBin}
 */
export function resolveAliasBin(dep, root = ROOT) {
  try {
    const require = createRequire(path.join(root, "noop.js"));
    const pkgPath = require.resolve(`${dep}/package.json`);
    const pkgDir = path.dirname(pkgPath);
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    const binRaw = isRecord(pkg) && isRecord(pkg["bin"]) ? pkg["bin"] : null;
    if (binRaw === null) {
      return { ok: false, reason: `包 ${dep} 没有对象形态的 bin 字段（取不到可执行入口）` };
    }
    /* 取 `bin` 里的**第一条**（两份包各自只有一个键：`tsc` / `tsc6`）。用循环而不是
     * `Object.keys(...)[0]`：后者在类型上恒是 `string`（`noUncheckedIndexedAccess` 那侧
     * 的 `| undefined` 被 `keys[0]` 的写法吃掉了），于是「取不到键」那一判会被 lint 判成
     * 恒假的冗余条件 —— 而它在运行期是真会发生的（一份 `bin` 是空对象的包）。 */
    /** @type {string | undefined} */
    let name;
    /** @type {unknown} */
    let rel;
    for (const [key, value] of Object.entries(binRaw)) {
      name = key;
      rel = value;
      break;
    }
    if (name === undefined) {
      return { ok: false, reason: `包 ${dep} 的 bin 是空对象（取不到可执行入口）` };
    }
    if (typeof rel !== "string") {
      return { ok: false, reason: `包 ${dep} 的 bin.${name} 不是路径串` };
    }
    const entry = path.resolve(pkgDir, rel.replace(/^\.\//, ""));
    if (!existsSync(entry)) {
      return { ok: false, reason: `包 ${dep} 的入口不在盘上：${entry}` };
    }
    return { ok: true, entry, bin: name, version: String(pkg?.["version"] ?? "") };
  } catch (error) {
    return {
      ok: false,
      reason: `解析别名 ${dep} 失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * 把一份 tsc 输出切成 `(文件, 行, TS 码)` 的诊断集合。
 *
 * 只取这三样：消息文本两套编译器可以同一处给不同措辞（例如索引签名那句），
 * 按消息比会把「措辞差异」读成「诊断差集」；而差集要回答的是
 * 「同一处代码，两套是不是都报 / 都报同一个码」。
 *
 * @param {string} output tsc 的 stdout+stderr
 * @returns {string[]} 形如 `scripts/x.cjs:28:TS1003`
 */
export function parseDiagnostics(output) {
  /** @type {string[]} */
  const out = [];
  for (const raw of output.split(/\r?\n/)) {
    const m = DIAG_RE.exec(raw.trim());
    if (!m) {
      continue;
    }
    const rel = (m.groups?.["rel"] ?? "").replaceAll("\\", "/");
    out.push(`${rel}:${m.groups?.["line"] ?? "0"}:${m.groups?.["code"] ?? ""}`);
  }
  return out;
}

/**
 * 两套诊断的对称差。
 *
 * @param {string[]} mine 主面那一套
 * @param {string[]} theirs 另一套
 * @returns {{onlyMine: string[], onlyTheirs: string[]}}
 */
export function diffDiagnostics(mine, theirs) {
  const a = new Set(mine);
  const b = new Set(theirs);
  return {
    onlyMine: [...a].filter((x) => !b.has(x)).sort(),
    onlyTheirs: [...b].filter((x) => !a.has(x)).sort(),
  };
}

/**
 * 起一套编译器跑一次，解析成败与诊断。
 *
 * 「跑起来」的口径：子进程没起错、退出码是 0（无诊断）或 1（有诊断），
 * 且退非零时输出里得真有诊断行（否则那是配置层错，不是「代码有类型错误」）。
 *
 * @param {string} entry 编译器入口（JS 文件，走 `process.execPath` 起）
 * @param {{config?: string, root?: string, run?: RunFn}} [io]
 * @returns {{ok: true, status: number, output: string, diagnostics: string[]} | {ok: false, reason: string}}
 */
export function runCompiler(entry, io = {}) {
  const run = io.run ?? spawnSync;
  const root = io.root ?? ROOT;
  const config = io.config ?? "tsconfig.json";
  const done = run(
    process.execPath,
    [entry, "-p", config, "--noEmit", "--pretty", "false", "--incremental", "false"],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const failed = done.error ?? null;
  if (failed !== null) {
    /* `in` 收窄（与 `recompute-lint.mjs` 同一条）：`spawnSync` 给的是带 `code` 的
     * `ErrnoException`，而注入的 `run` 只承诺可能带 `code` —— 两种都能读，读不到落 `UNKNOWN`。 */
    const raw = "code" in failed ? failed.code : undefined;
    const code = typeof raw === "string" && raw !== "" ? raw : "UNKNOWN";
    return { ok: false, reason: `子进程没起起来（${code}）` };
  }
  const status = typeof done.status === "number" ? done.status : -1;
  const output = `${done.stdout ?? ""}${done.stderr ?? ""}`;
  const diagnostics = parseDiagnostics(output);
  if (status !== 0 && status !== 1) {
    return { ok: false, reason: `退出码 ${String(status)}（既不是「无错」也不是「有诊断」）` };
  }
  if (status === 1 && diagnostics.length === 0) {
    return { ok: false, reason: "退出码 1 但输出里解析不出任何诊断行（形状变了）" };
  }
  return { ok: true, status, output, diagnostics };
}

/**
 * 比对两套编译器的诊断（主面 vs 另一套）。
 *
 * @param {CompareIo} [io]
 * @returns {{code: number, lines: string[], result: Record<string, unknown> | null}}
 */
export function compare(io = {}) {
  const root = io.root ?? ROOT;
  const config = io.config ?? "tsconfig.json";
  const resolve = io.resolve ?? resolveAliasBin;
  /** @type {string[]} */
  const lines = [];
  /** 起一侧：解析别名 → 跑一遍 → 出一行读数。任一环节失败即整档退 2。 */
  const runSide = /** @param {Alias} alias @returns {SideRun} */ (alias) => {
    const got = resolve(alias.dep, root);
    if (!got.ok) {
      return { ok: false, line: `${TAG} ✗ 取不到 ${alias.dep} 的可执行入口：${got.reason}` };
    }
    const io2 = io.run === undefined ? { config, root } : { config, root, run: io.run };
    const ran = runCompiler(got.entry, io2);
    if (!ran.ok) {
      return { ok: false, line: `${TAG} ✗ ${alias.dep}（${got.bin}）没跑起来：${ran.reason}` };
    }
    lines.push(
      `${TAG} ${alias.role}：${alias.dep}@${got.version}（bin ${got.bin}）` +
        ` —— ${ran.diagnostics.length} 处诊断（配置文件 ${config}）`,
    );
    return {
      ok: true,
      side: {
        dep: alias.dep,
        role: alias.role,
        bin: got.bin,
        version: got.version,
        diagnostics: ran.diagnostics,
      },
    };
  };

  const primary = runSide(PRIMARY);
  if (!primary.ok) {
    lines.push(primary.line);
    return { code: 2, lines, result: null };
  }
  const secondary = runSide(SECONDARY);
  if (!secondary.ok) {
    lines.push(secondary.line);
    return { code: 2, lines, result: null };
  }
  /** @type {Side[]} */
  const sides = [primary.side, secondary.side];
  const { onlyMine, onlyTheirs } = diffDiagnostics(
    primary.side.diagnostics,
    secondary.side.diagnostics,
  );
  const total = onlyMine.length + onlyTheirs.length;
  if (total === 0) {
    lines.push(`${TAG} ✓ 诊断差集为空：两套编译器对 ${config} 给出同一份结论（0 条差异）`);
  } else {
    lines.push(
      `${TAG} ✗ 诊断差集 ${total} 条（仅主面 ${onlyMine.length} / 仅另一套 ${onlyTheirs.length}）——`,
    );
    lines.push(`${TAG}   每一处都要定性：以主面为准还是修掉（口径见 §13.5.14.3）`);
    for (const d of onlyMine.slice(0, 20)) {
      lines.push(`    · 仅主面：${d}`);
    }
    for (const d of onlyTheirs.slice(0, 20)) {
      lines.push(`    · 仅另一套：${d}`);
    }
    if (total > 40) {
      lines.push(`    … 另 ${total - 40} 条（--json 取全量）`);
    }
  }
  const result = {
    config,
    sides: sides.map((s) => ({
      dep: s.dep,
      role: s.role,
      bin: s.bin,
      version: s.version,
      diagnostics: s.diagnostics.length,
    })),
    onlyMine,
    onlyTheirs,
    parity: total === 0,
  };
  return { code: total === 0 ? 0 : 1, lines, result };
}

/**
 * CLI 入口。
 *
 * @param {string[]} argv
 * @returns {number}
 */
function main(argv) {
  const json = argv.includes("--json");
  const at = argv.indexOf("--config");
  const raw = at === -1 ? undefined : argv[at + 1];
  const got = compare(raw === undefined || raw === "" ? {} : { config: raw });
  if (json) {
    console.log(JSON.stringify(got.result ?? { error: got.lines }, null, 2));
    return got.code;
  }
  for (const line of got.lines) {
    console.log(line);
  }
  return got.code;
}

/* 直接执行判据：`process.argv[1]` 在 `noUncheckedIndexedAccess` 下是 `string | undefined`
 * ⇒ 先归一成串再比（不在这一行留一条 `oxlint-disable`：豁免只减不增，而这里本来
 * 可以用 `?? ""` 把那一格收掉）。 */
const entryArg = process.argv[1] ?? "";
if (entryArg === import.meta.filename) {
  process.exit(main(scriptArgs()));
}
