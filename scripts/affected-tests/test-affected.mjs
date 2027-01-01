/**
 * test-affected.mjs —— 把 CI 的「受影响用例」执行者向本地开口（ISSUE #5170）。
 *
 * `run-affected-tests.mjs` 已经解过命令行长度、分块、超时指纹隔离复跑这些坑，
 * 但它没有 pnpm 入口，本地想复现那一格只能自己拼命令、把改动面铺进 argv 再撞 8191 上限。
 * 这里只做三件薄事：算改动面（走 stdin，不进 argv）、**直接执行**既有执行者、
 * 把「改动面 → 命中清单 → 退码」的读数摆在同一张屏。判决链一个字不改。
 *
 * 它**同时是扇出读数的默认出口**（规范 §11.31）：每次跑先打印一行「受影响 N 份 / 全量 M 份、
 * mode、最大一刀是谁」；`--report` 再打全景（按文件归因 / 全库热点 Top / `mode=all` 触发账 /
 * 本地止损出口）—— 不必再去翻收尾建议或提交日志。「为什么这次要跑上千份」这句话
 * 从此有一处默认可见的答案（实现在 `affected-fanout.mjs`，判决链一个字没动）。
 *
 * 用法：`pnpm test:affected [--base <ref>] [--report] [--dry-run] [--json]`
 * 退码沿用既有执行者：0 绿 / 1 真红 / 2 没跑起来（含改动面为空，**不兜成全量**）。
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

import { runGateStep } from "../launcher-core/shell.mjs";
import { changedFilesForBaseRef, changedFilesInWorkingTree } from "../lib/changed-scope.mjs";
import { changedPathsFromNameStatus, changedPathsFromPorcelainZ } from "../lib/git-name-status.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import {
  collectRepoFanout,
  fanoutBriefLine,
  formatFanoutReport,
  readModeRecords,
  recordModeTrigger,
} from "./affected-fanout.mjs";

const ROOT = process.cwd();
const ENTRY = path.join(ROOT, "scripts/affected-tests/run-affected-tests.mjs");

const USAGE =
  "用法：pnpm test:affected [--base <ref>] [--report] [--dry-run] [--json]\n" +
  "  改动面走 stdin 喂给既有执行者，不铺进 argv；空改动面退 2，不跑成全量。\n" +
  "  --report 打扇出全景（按文件归因 / 热点 Top / mode=all 触发账）；--dry-run 只报告不跑用例。\n" +
  "  --json 的 stdout 只输出一行可解析的 JSON（过程信息与子进程输出走 stderr）。\n";

/**
 * 改动面 = 相对基线的三点 diff + 当前工作树的 porcelain 路径。纯函数（喂形状）。
 *
 * @param {{diff?: string, status?: string}} input
 * @returns {string[]}
 */
export function changedPaths({ diff, status }) {
  const diffText = String(diff ?? "").trim();
  const fromDiff =
    diffText === ""
      ? []
      : diffText.includes("\t")
        ? changedPathsFromNameStatus(diffText).paths
        : diffText
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean);
  const fromStatus = changedPathsFromPorcelainZ(status);
  return [...new Set([...fromDiff, ...fromStatus])].sort();
}

/**
 * @param {string[]} argv
 * @returns {{ok: true, base: string, dryRun: boolean, json: boolean, report: boolean} | {ok: false, error: string}}
 */
export function parseAffectedArgs(argv) {
  let base = "origin/master";
  let dryRun = false;
  let json = false;
  let report = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--report") {
      report = true;
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--base") {
      const value = argv.at(i + 1);
      if (value === undefined || value === "" || value.startsWith("-")) {
        return { ok: false, error: "--base 缺值（需要一个 ref）" };
      }
      base = value;
      i += 1;
      continue;
    }
    if (arg.startsWith("--base=")) {
      const value = arg.slice("--base=".length);
      if (value === "") {
        return { ok: false, error: "--base 缺值（需要一个 ref）" };
      }
      base = value;
      continue;
    }
    return { ok: false, error: `不认识的参数：${arg}` };
  }
  return { ok: true, base, dryRun, json, report };
}

/**
 * @typedef {NonNullable<ReturnType<typeof collectRepoFanout>>} FanoutReading
 */

/**
 * @typedef {{
 *   collectFanout?: (input: {root: string, changed: string[]}) => FanoutReading | null,
 *   writeOut?: (text: string) => void,
 *   writeErr?: (text: string) => void,
 *   runGit?: (args: string[], cwd: string) => {ok: boolean, stdout: string},
 *   runGateStep?: (
 *     cmd: string,
 *     args?: string[],
 *     opts?: {cwd?: string, timeoutMs?: number, echo?: boolean, input?: string},
 *   ) => {status: number | null, stdout?: string, stderr?: string},
 *   readModeRecords?: (root: string) => Array<Record<string, unknown>>,
 *   recordModeTrigger?: (
 *     root: string,
 *     input: {
 *       attributed: FanoutReading["attributed"],
 *       changed: string[],
 *       resolution: FanoutReading["resolution"],
 *       totalTests: number,
 *     },
 *   ) => boolean,
 *   root?: string,
 *   entry?: string,
 * }} MainDeps
 */

/**
 * 扇出读数的输出行：默认一行摘要，`--report` 再叠全景。
 * @param {{files: string[], fanout: FanoutReading, modeRecords: Array<Record<string, unknown>>, report: boolean}} input
 * @returns {string[]}
 */
function buildFanoutLines({ files, fanout, modeRecords, report }) {
  const brief = fanoutBriefLine({
    changed: files,
    resolution: fanout.resolution,
    attributed: fanout.attributed,
    totalTests: fanout.totalTests,
  });
  if (!report) {
    return [brief];
  }
  return [
    brief,
    ...formatFanoutReport({
      changed: files,
      resolution: fanout.resolution,
      attributed: fanout.attributed,
      hotspots: fanout.hotspots,
      modeRecords,
    }),
  ];
}

/**
 * @param {string[]} argv
 * @param {MainDeps} [deps]
 * @returns {number}
 */
export function main(argv, deps = {}) {
  const writeOut = deps.writeOut ?? ((text) => writeStdout(text));
  const writeErr = deps.writeErr ?? ((text) => process.stderr.write(text));
  const parsed = parseAffectedArgs(argv);
  if (!parsed.ok) {
    writeErr(`[test:affected] ${parsed.error}\n${USAGE}`);
    return 2;
  }
  const root = deps.root ?? ROOT;
  const entry = deps.entry ?? ENTRY;
  const gitDeps = {
    cwd: root,
    ...(deps.runGit === undefined ? {} : { runGit: deps.runGit }),
  };
  const fromBase = changedFilesForBaseRef(parsed.base, gitDeps, "...");
  if (!fromBase.ok) {
    writeErr(`[test:affected] ${fromBase.reason}\n`);
    return 2;
  }
  const fromWorktree = changedFilesInWorkingTree(gitDeps);
  if (!fromWorktree.ok) {
    writeErr(`[test:affected] ${fromWorktree.reason}\n`);
    return 2;
  }
  const files = [...new Set([...fromBase.files, ...fromWorktree.files])].sort();
  if (files.length === 0) {
    writeErr("[test:affected] 改动面为空 ⇒ 退 2；空清单喂进去会跑成全量，那是更坏的失效。\n");
    if (parsed.json) {
      writeOut(`${JSON.stringify({ base: parsed.base, files, entry, fanout: null, code: 2 })}\n`);
    }
    return 2;
  }
  const note = `[test:affected] 改动面 ${files.length} 个文件 → run-affected-tests --changed-stdin（既有判据，不另算清单）`;
  /* 扇出读数：与既有判决链同一份解析（`resolveAffectedTests`），不是第二套筛法。
   * 拿不到（无 node_modules / 无 git）就**明说没读到**，不冒充「没有扇出」。 */
  const collectFanout = deps.collectFanout ?? collectRepoFanout;
  const fanout = collectFanout({ root, changed: files });
  const readRecords = deps.readModeRecords ?? readModeRecords;
  const fanoutLines =
    fanout === null
      ? ["[fanout] 扇出读数没读到（跟踪清单取不到）—— 不影响下面那一格的真跑。"]
      : parsed.json
        ? []
        : buildFanoutLines({
            files,
            fanout,
            modeRecords: readRecords(root),
            report: parsed.report,
          });
  if (parsed.json) {
    writeErr(`${note}\n`);
    if (fanout === null) {
      writeErr(`${fanoutLines[0]}\n`);
    }
  } else {
    writeOut(`${note}\n`);
    for (const file of files.slice(0, 20)) {
      writeOut(`  ${file}\n`);
    }
    for (const line of fanoutLines) {
      writeOut(`${line}\n`);
    }
  }
  if (fanout !== null) {
    const recordTrigger = deps.recordModeTrigger ?? recordModeTrigger;
    recordTrigger(root, {
      changed: files,
      resolution: fanout.resolution,
      attributed: fanout.attributed,
      totalTests: fanout.totalTests,
    });
  }
  const run = deps.runGateStep ?? runGateStep;
  const child = run(
    process.execPath,
    [entry, "--changed-stdin", ...(parsed.dryRun ? ["--dry-run"] : [])],
    {
      cwd: root,
      timeoutMs: 30 * 60_000,
      echo: false,
      input: `${files.join("\n")}\n`,
    },
  );
  const code = child.status ?? 2;
  if (parsed.json) {
    writeErr(String(child.stdout ?? ""));
    writeErr(String(child.stderr ?? ""));
    const fanoutJson =
      fanout === null
        ? null
        : {
            totalTests: fanout.totalTests,
            affected: fanout.resolution.tests.length,
            mode: fanout.resolution.mode,
            attributed: fanout.attributed,
            hotspots: fanout.hotspots.top,
          };
    writeOut(`${JSON.stringify({ base: parsed.base, files, entry, fanout: fanoutJson, code })}\n`);
  } else {
    writeOut(String(child.stdout ?? ""));
    writeErr(String(child.stderr ?? ""));
    writeOut(
      `[test:affected] 退码 ${code}${code === 0 ? "（绿）" : code === 1 ? "（真红）" : "（没跑起来，不是绿）"}\n`,
    );
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(scriptArgs());
}
