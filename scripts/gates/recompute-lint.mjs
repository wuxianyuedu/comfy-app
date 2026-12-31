#!/usr/bin/env node
/**
 * recompute-lint.mjs —— 「全量 lint 到底是红是绿」的可复算只读入口（ISSUE #5550）。
 *
 * ## 补的是哪一格
 *
 * ISSUE #5550 问的是「全量 lint 在 `origin/master` 上红不红」。这个读数人手敲要过三道
 * 坑，每一道都会**静默给出一份看起来像结论的东西**：
 *
 *   ① 把 `pnpm run lint` 原样交给 `base-check.mjs` ⇒ 两侧都 127（`spawnSync pnpm ENOENT`）。
 *      `base-check` 的执行层只认三种形态（`node` / `pnpm` / 裸名），**不做 PATH 解析**
 *      —— 命令本身就是判据，替调用方猜会改变判据。
 *   ② 沿钩子标签点名也解析不出 argv：那一条是 `run_group`、不是 `run`，
 *      不在 `readHookSteps` 的解析面里（`hook-steps.mjs` 文件头写明了这一档的出口
 *      就是「它自己的命令」）。
 *   ③ `base-check` 的判据执行器**没有给 `maxBuffer`**，而全量 lint 的彩色诊断能把
 *      pipe 撑爆 ⇒ 退出码归一成 127 + `ENOBUFS` ⇒ 整条结论落 `inconclusive`。
 *      「跑到一半被缓冲撑死」与「命令不存在」在退出码上同形，但下一动作完全不同。
 *
 * 本入口把这三条按仓内既有口径接起来，**不另立第二套判定**：
 *
 *   · 命令从 `package.json` 的 `lint` **原样取**（扫描面的唯一出处在那里，这里不抄、
 *     也**不改写**——改一个参数就是改判据）；
 *   · 可执行件经 `resolveCommandInvocation(…, { mjsBinRoot })` 解析（Windows 上那跳
 *     `.cmd` 垫片，ISSUE #5535）；
 *   · 基线那一侧**整条交给** `base-check.mjs --json <argv>`，归属判据是它那五态；
 *   · 预算经 `gateStepBudgetMs()`（与判据执行器同一解析器）、`maxBuffer` 显式抬到
 *     64MB（仓内惯例，见 `check-oxlint-zero-rules.cjs`）。
 *
 * ## `*.config.*` 那一项为什么原样不动
 *
 * 它今天**扫不到任何文件**（ISSUE #5573：brace 展开后的裸名 oxlint 不认，也不报错）。
 * 本入口刻意**不**替它兜：把 glob 展开成四个字面名会让判决面多出 7 份配置，而那已经是
 * 「换一套判据」—— 三处执行者（钩子 B 组 / GA PR 档 / GA 每日档）判的是 `package.json`
 * 那一条命令，复算入口必须判同一条。读数记在 #5573，改扫描面是那一张单的事。
 *
 * ## 用法与退码（三态，与仓内其余档同口径）
 *
 *   node scripts/gates/recompute-lint.mjs               # 本检出 + 基线两侧
 *   node scripts/gates/recompute-lint.mjs --no-baseline  # 只量本检出（离线 / 急用）
 *   node scripts/gates/recompute-lint.mjs --json         # 结构化结论
 *
 *   0 = 两侧都有结论且都是绿；
 *   1 = 有结论是红的（`yours` / `baseline-red` 都算「有红」，归属见输出）；
 *   2 = **没跑起来**（读不到 `package.json` / 命令解析不出来 / 基线那侧没给出结论）。
 *       「没跑起来」排在红前面：环境不可信时红与绿都不构成结论。
 *
 * 它**只读**：不 `--fix`、不改任何文件、不 `git fetch`（那是人的动作，与
 * `check-deps-freshness.mjs` 同口径）。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { resolveCommandInvocation } from "../../src/lib/process/pnpm-resolve.ts";
import { gateStepBudgetMs } from "../launcher-core/shell.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const LINT_SCRIPT = "lint";
/** 子进程输出上限：全量 lint 的彩色诊断可达数 MB（与 `check-oxlint-zero-rules.cjs` 同值）。 */
const MAX_BUFFER = 64 * 1024 * 1024;
/** 基线那一侧超时后再给的余量：建快照 + 链依赖 + 两条链各跑一遍。 */
const BASELINE_SLACK_MS = 5 * 60_000;

/**
 * 把 `package.json` 里那条 lint 脚本取成 argv。
 *
 * 只剥一层 `pnpm run <下一跳>` 转发：`lint` 本身是转发（`"lint": "pnpm run lint:oxlint"`），
 * 带扫描面的是下一跳那条。**不做任何改写** —— 扫描面按 `package.json` 原样交给 shell / 执行器
 * （不要改写成别的 glob 形态，否则会把扫描面悄悄改掉；理由见文件头「`*.config.*` 那一项为什么原样不动」）。
 *
 * @param {string} [scriptName]
 * @param {string} [root]
 * @returns {{ok: true, argv: string[], via: string} | {ok: false, reason: string}}
 */
export function lintArgvOf(scriptName = LINT_SCRIPT, root = ROOT) {
  /** @type {{scripts?: Record<string, unknown>}} */
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  } catch (error) {
    return { ok: false, reason: `读不到 package.json：${String(error)}` };
  }
  const scripts = pkg.scripts ?? {};
  const script = scripts[scriptName];
  if (typeof script !== "string" || script.trim() === "") {
    return { ok: false, reason: `package.json 里没有 \`${scriptName}\` 脚本` };
  }
  const forwarded = /^pnpm (?:run )?(?<next>[A-Za-z0-9:_-]+)$/.exec(script.trim());
  const next = forwarded?.groups?.["next"];
  if (next !== undefined) {
    const nextScript = scripts[next];
    if (typeof nextScript !== "string") {
      return { ok: false, reason: `\`${scriptName}\` 转发到 \`${next}\`，而它不在 scripts 里` };
    }
    return { ok: true, argv: splitShellWords(nextScript), via: `${scriptName} → ${next}` };
  }
  return { ok: true, argv: splitShellWords(script), via: scriptName };
}

/**
 * 按空白切分一条 shell 命令行，成对引号内的空白不外切。
 *
 * `package.json` 里那条命令的形态限定为「空格分隔的裸参数（一个花括号 glob 可能有引号）」，
 * 所以这里只需要处理成对引号 —— **不展开花括号、不做 glob**：原样交给 oxlint，
 * 它怎么解释就是判据怎么判（见文件头）。
 *
 * @param {string} line
 * @returns {string[]}
 */
export function splitShellWords(line) {
  /** @type {string[]} */
  const out = [];
  let current = "";
  let quote = "";
  for (const ch of line.trim()) {
    if (quote !== "") {
      if (ch === quote) {
        quote = "";
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current !== "") {
        out.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current !== "") {
    out.push(current);
  }
  return out;
}

/**
 * 把 argv 的第一项解析成这台机器上真起得来的形态（其余是参数，原样传）。
 *
 * `mjsBinRoot` 给出检出根 ⇒ 先问 `node_modules/.bin` 里那份垫片指向哪儿（ISSUE #5535），
 * 拿到包真身的 JS 入口就用 `process.execPath` 起 —— 这一步 `base-check` 的执行层
 * 刻意不做（它只认 `node` / `pnpm` / 裸名）。
 *
 * @param {string[]} argv
 * @param {{resolve?: typeof resolveCommandInvocation, root?: string}} [deps]
 * @returns {{ok: true, command: string, args: string[]} | {ok: false, reason: string}}
 */
export function resolveLintInvocation(argv, deps = {}) {
  const [head, ...rest] = argv;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (head === undefined) {
    return { ok: false, reason: "package.json 里那条 lint 命令是空的" };
  }
  const resolve = deps.resolve ?? resolveCommandInvocation;
  const invocation = resolve(head, rest, { probeArgs: [], mjsBinRoot: deps.root ?? ROOT });
  return { ok: true, command: invocation.command, args: invocation.args };
}

/**
 * 本检出那一次：**原样**跑解析后的命令，只报退出码与末尾若干行。
 *
 * 预算与 `base-check` 的判据执行器同一份（`gateStepBudgetMs`）：两边对「跑多久算没跑起来」
 * 必须同一个答案，否则同一条命令在两条入口上给出两套结论。
 *
 * `run` 的注入类型**只描述它要返回什么**（`status` / `stdout` / `stderr` / `error.code`），
 * 不绑 `spawnSync` 那组重载签名 —— 后者会把用例的桩逼成「必须造出 pid / output / signal」，
 * 而那些字段这一格一个都不读。
 *
 * @param {{command: string, args: string[]}} invocation
 * @param {{run?: (command: string, args: string[], options: Record<string, unknown>) => {status?: number | null, stdout?: string | null, stderr?: string | null, error?: {code?: string} | null}, root?: string, env?: NodeJS.ProcessEnv}} [deps]
 * @returns {{code: number, state: string, tail: string, aborted: string | null}}
 */
export function runCurrent(invocation, deps = {}) {
  const run = deps.run ?? spawnSync;
  /* `stdio` 显式写成三元组而不是 `"pipe"`：平台侧 `spawnSync` 的缺省 stdin 是
   * `ignore`，而 `"pipe"` 会把它变成一条真管道 —— 判据脚本里没有任何一条读 stdin，
   * 开一条管道只是多一个等待源（`check-oxlint-zero-rules.cjs` 同口径）。 */
  const done = run(invocation.command, invocation.args, {
    cwd: deps.root ?? ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: gateStepBudgetMs(deps.env ?? process.env),
    maxBuffer: MAX_BUFFER,
  });
  if (done.error !== undefined && done.error !== null) {
    /* 错误码逐字段读，不做整体断言（`no-unsafe-type-assertion` 要的正是这个形状）：
     * 注入的 `run` 给的不一定带 `code`，`spawnSync` 自己给的是带 `code` 的
     * `ErrnoException` —— 两种都要能读，读不到的落 `UNKNOWN` 而不是空串。 */
    /* `in` 收窄而不是断言：`Error` 与「带 code 的 ErrnoException」两支都能读。 */
    const raw = "code" in done.error ? done.error.code : undefined;
    const code = typeof raw === "string" && raw !== "" ? raw : "UNKNOWN";
    return { code: 127, state: "did-not-run", tail: "", aborted: code };
  }
  const code = typeof done.status === "number" ? done.status : 127;
  const output = `${done.stdout ?? ""}${done.stderr ?? ""}`.trimEnd();
  return {
    code,
    state: code === 0 ? "green" : "red",
    tail: output.split(/\r?\n/).slice(-4).join("\n"),
    aborted: null,
  };
}

/**
 * 基线那一侧：整条交给 `base-check.mjs --json`（五态归属的唯一出处）。
 *
 * **它报的 `current-green` 不是「基线也绿」**：`base-check` 只在本检出红时才量基线
 * （它的既有语义，正确且不该改）。所以这里把它读成 `unchecked` ——「没量过」与
 * 「量了且绿」在屏幕上必须长得不一样（§13.6.2 的 `inconclusive` 同一口径）。
 *
 * @param {string[]} argv 解析后的命令（`[command, ...args]`）
 * @param {{run?: (command: string, args: string[], options: Record<string, unknown>) => {status?: number | null, stdout?: string | null, stderr?: string | null}, root?: string, env?: NodeJS.ProcessEnv}} [deps]
 * @returns {{verdict: string, note: string}}
 */
export function runBaseline(argv, deps = {}) {
  const run = deps.run ?? spawnSync;
  const done = run(process.execPath, ["scripts/gates/base-check.mjs", "--json", ...argv], {
    cwd: deps.root ?? ROOT,
    encoding: "utf8",
    timeout: gateStepBudgetMs(deps.env ?? process.env) + BASELINE_SLACK_MS,
    maxBuffer: MAX_BUFFER,
  });
  const stdout = String(done.stdout ?? "");
  const brace = stdout.indexOf("{");
  if (brace === -1) {
    return {
      verdict: "did-not-run",
      note: `base-check 没给出 JSON（退出码 ${String(done.status)}）`,
    };
  }
  /** @type {{verdict?: unknown}} */
  let parsed;
  try {
    parsed = JSON.parse(stdout.slice(brace));
  } catch (error) {
    return { verdict: "did-not-run", note: `JSON 解不开：${String(error)}` };
  }
  const verdict = typeof parsed.verdict === "string" ? parsed.verdict : "";
  if (verdict === "") {
    return { verdict: "did-not-run", note: "结论里没有 verdict 键 —— 不是「通过」" };
  }
  if (verdict === "current-green") {
    return {
      verdict: "unchecked",
      note: "base-check 只在本检出红时才量基线 ⇒ 基线侧**没量过**，不是「基线也绿」",
    };
  }
  return { verdict, note: "" };
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
function main(argv) {
  const json = argv.includes("--json");
  const noBaseline = argv.includes("--no-baseline");

  const lint = lintArgvOf();
  if (!lint.ok) {
    console.error(`[recompute-lint] ${lint.reason}`);
    return 2;
  }
  const resolved = resolveLintInvocation(lint.argv);
  if (!resolved.ok) {
    console.error(`[recompute-lint] 命令解析不出来：${resolved.reason}`);
    return 2;
  }
  const command = [resolved.command, ...resolved.args];
  const current = runCurrent(resolved);
  const baseline = noBaseline ? null : runBaseline(command);

  if (json) {
    console.log(JSON.stringify({ via: lint.via, command, current, baseline }, null, 2));
  } else {
    console.log(`[recompute-lint] 命令取自 package.json（${lint.via}）`);
    console.log(`[recompute-lint] 本检出：${current.state}（退出码 ${String(current.code)}）`);
    if (current.aborted !== null) {
      console.log(`[recompute-lint] 本检出没跑起来：${current.aborted}`);
    }
    for (const line of current.tail.split("\n")) {
      if (line !== "") {
        console.log(`    ${line}`);
      }
    }
    if (baseline === null) {
      console.log("[recompute-lint] 基线：跳过（--no-baseline）—— 这一侧没有结论");
    } else if (baseline.verdict === "did-not-run") {
      console.log(`[recompute-lint] 基线：没跑起来 —— ${baseline.note}`);
    } else if (baseline.verdict === "unchecked") {
      console.log(`[recompute-lint] 基线：[未校验] ${baseline.note}`);
    } else {
      console.log(`[recompute-lint] 基线：${baseline.verdict}`);
    }
  }

  if (current.code !== 0) {
    return 1;
  }
  if (baseline?.verdict === "did-not-run") {
    return 2;
  }
  return 0;
}

// oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
if (process.argv[1] !== undefined && process.argv[1] === import.meta.filename) {
  process.exit(main(process.argv.slice(2)));
}
