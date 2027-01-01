/**
 * test-affected.mjs —— 把 CI 的「受影响用例」执行者向本地开口（ISSUE #5170）。
 *
 * `run-affected-tests.mjs` 已经解过命令行长度、分块、超时指纹隔离复跑这些坑，
 * 但它没有 pnpm 入口，本地想复现那一格只能自己拼命令、把改动面铺进 argv 再撞 8191 上限。
 * 这里只做三件薄事：算改动面（走 stdin，不进 argv）、**直接执行**既有执行者、
 * 把「改动面 → 命中清单 → 退码」的读数摆在同一张屏。判决链一个字不改。
 *
 * 用法：`pnpm test:affected [--base <ref>] [--report|--dry-run] [--json]`
 * 退码沿用既有执行者：0 绿 / 1 真红 / 2 没跑起来（含改动面为空，**不兜成全量**）。
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

import { changedFilesForBaseRef, changedFilesInWorkingTree } from "../lib/changed-scope.mjs";
import { changedPathsFromNameStatus, changedPathsFromPorcelainZ } from "../lib/git-name-status.mjs";
import { runGateStep } from "../launcher-core/shell.mjs";

const ROOT = process.cwd();
const ENTRY = path.join(ROOT, "scripts/affected-tests/run-affected-tests.mjs");

const USAGE =
  "用法：pnpm test:affected [--base <ref>] [--report|--dry-run] [--json]\n" +
  "  改动面走 stdin 喂给既有执行者，不铺进 argv；空改动面退 2，不跑成全量。\n" +
  "  --report / --dry-run 只输出改动面与受影响读数，不跑用例；--json 的 stdout 只输出一行 JSON。\n";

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
 * @returns {{ok: true, base: string, json: boolean, dryRun: boolean} | {ok: false, error: string}}
 */
export function parseAffectedArgs(argv) {
  let base = "origin/master";
  let json = false;
  let dryRun = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--report" || arg === "--dry-run") {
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
  return { ok: true, base, json, dryRun };
}

/**
 * @typedef {{
 *   writeOut?: (text: string) => void,
 *   writeErr?: (text: string) => void,
 *   runGit?: (args: string[], cwd: string) => {ok: boolean, stdout: string},
 *   runGateStep?: (
 *     cmd: string,
 *     args?: string[],
 *     opts?: {cwd?: string, timeoutMs?: number, echo?: boolean, input?: string},
 *   ) => {status: number | null, stdout?: string, stderr?: string},
 *   root?: string,
 *   entry?: string,
 * }} MainDeps
 */

/**
 * @param {string[]} argv
 * @param {MainDeps} [deps]
 * @returns {number}
 */
export function main(argv, deps = {}) {
  const writeOut = deps.writeOut ?? ((text) => process.stdout.write(text));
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
      writeOut(`${JSON.stringify({ base: parsed.base, files, entry, code: 2 })}\n`);
    }
    return 2;
  }
  const note = `[test:affected] 改动面 ${files.length} 个文件 → run-affected-tests --changed-stdin（既有判据，不另算清单）`;
  if (parsed.json) {
    writeErr(`${note}\n`);
  } else {
    writeOut(`${note}\n`);
    for (const file of files.slice(0, 20)) {
      writeOut(`  ${file}\n`);
    }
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
    writeOut(`${JSON.stringify({ base: parsed.base, files, entry, code })}\n`);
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
  process.exitCode = main(process.argv.slice(2));
}
