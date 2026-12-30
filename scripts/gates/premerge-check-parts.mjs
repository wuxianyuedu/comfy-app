import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import procStats from "../lib/proc/stats.cjs";
import repoContext from "../lib/repo-context.cjs";
import { formatProcSummary } from "./premerge-timing.mjs";

/**
 * @typedef {{records: number, spawns: number, gitSpawns: number, reused: number,
 *   scripts: Array<{script: string, ms: number, spawns: number, gitSpawns: number, reused: number, records: number}>}} ProcSummary
 */

/**
 * 为一次合并检查准备共享仓库上下文与子进程读数账，并在进程退出时清理临时目录。
 * @param {string} root
 * @returns {Promise<{getProc: () => ProcSummary | null, reportProc: (proc: ProcSummary | null) => void}>}
 */
export async function openPremergeContext(root) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comfy-premerge-ctx-"));
  process.on("exit", () => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const snapshotOut = path.join(dir, "repo-context.json");
  const prepared = await repoContext.prepareRepoContext({ cwd: root, out: snapshotOut });
  if (prepared.ok) {
    process.env["COMFY_REPO_CONTEXT"] = snapshotOut;
  }
  const ledger = path.join(dir, "proc.jsonl");
  process.env["COMFY_PROC_LEDGER"] = ledger;
  return {
    getProc() {
      const read = procStats.aggregateLedgerFile(ledger);
      if (!(read.records > 0)) {
        return null;
      }
      return {
        records: read.records,
        spawns: read.spawns,
        gitSpawns: read.gitSpawns,
        reused: read.reused,
        scripts: read.scripts.slice(0, 20),
      };
    },
    reportProc(proc) {
      process.stderr.write(formatProcSummary(proc));
    },
  };
}

/**
 * @param {string[]} argv
 * @returns {{json: boolean, only: string | null, skip: Set<string>, light: boolean, full: boolean, unknown: string[]}}
 */
export function parseArgs(argv) {
  /** @type {{json: boolean, only: string | null, skip: Set<string>, light: boolean, full: boolean, unknown: string[]}} */
  const out = {
    json: false,
    only: null,
    skip: new Set(),
    light: false,
    full: false,
    unknown: [],
  };
  for (const a of argv) {
    if (a === "--json") {
      out.json = true;
    } else if (a === "--light") {
      out.light = true;
    }
    /* `--full` 是**显式**写出默认档的那一枚：行为与不给它逐字相同，但「我加了全套」这句话
     * 从此有判据可依（AGENTS.md 与 ship Skill 多处写着它 —— 入口不认它却不报错，
     * 是相关记录的立案根因）。冲突与档位判定在 `main()` 里做。 */
    else if (a === "--full") {
      out.full = true;
    } else if (a.startsWith("--only=")) {
      out.only = a.slice("--only=".length);
    } else if (a.startsWith("--skip-")) {
      out.skip.add(a.slice("--skip-".length));
    }
    /* 没有 else 的那些年：一条拼错的旗标既不报错也不生效，于是「我跑的是全套」这句话
     * 没有任何依据 —— 而这一档恰恰是被当作「本地全套凭证」用的。退 2 是这里唯一的
     * 诚实读数：没跑起来 ≠ 跑了且绿。 */
    else {
      out.unknown.push(a);
    }
  }
  return out;
}

/**
 * 从 `base-check` 的报告里读回那个结论词。
 *
 * 它只在最后一行写 `[base-check] 结论：<verdict>`（`reportMany` 的既有输出契约），
 * 所以按**那一行的前缀**取，不做全文匹配 —— 全文匹配会把正文里提到的词（例如
 * 「不许把 127 读成 baseline-red」这类说明）一起命中，读出一个假的结论。
 *
 * @param {string} output
 * @returns {"current-green" | "inconclusive" | "baseline-red" | "yours" | null}
 */
export function lastSummary(output) {
  const line = output
    .split("\n")
    .reverse()
    .find((l) => l.trimStart().startsWith("[base-check] 结论："));
  if (!line) {
    return null;
  }
  const word = line.slice(line.indexOf("结论：") + "结论：".length).trim();
  if (word.startsWith("current-green")) {
    return "current-green";
  }
  if (word.startsWith("inconclusive")) {
    return "inconclusive";
  }
  if (word.startsWith("baseline-red")) {
    return "baseline-red";
  }
  if (word.startsWith("yours")) {
    return "yours";
  }
  return null;
}
