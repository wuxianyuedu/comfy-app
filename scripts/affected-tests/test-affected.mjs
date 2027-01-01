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
 * 用法：`pnpm test:affected [--report|--json] [--base origin/master]`
 * 退码沿用既有执行者：0 绿 / 1 真红 / 2 没跑起来（含改动面为空，**不兜成全量**）。
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

import { runGateStep } from "../launcher-core/shell.mjs";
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

/**
 * 改动面 = 相对基线的三点 diff + 当前工作树的 porcelain 路径。纯函数（喂形状）。
 *
 * @param {{diff:string, status:string}} input
 * @returns {string[]}
 */
export function changedPaths({ diff, status }) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const fromDiff = String(diff ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const fromStatus = String(status ?? "")
    .split("\0")
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
  return [...new Set([...fromDiff, ...fromStatus])].sort();
}

/**
 * 扇出读数的输出行：默认一行摘要，`--report` 再叠全景。
 * @param {{argv: string[], files: string[], fanout: NonNullable<ReturnType<typeof collectRepoFanout>>}} input
 * @returns {string[]}
 */
function buildFanoutLines({ argv, files, fanout }) {
  const brief = fanoutBriefLine({
    changed: files,
    resolution: fanout.resolution,
    attributed: fanout.attributed,
    totalTests: fanout.totalTests,
  });
  if (!argv.includes("--report")) {
    return [brief];
  }
  return [
    brief,
    ...formatFanoutReport({
      changed: files,
      resolution: fanout.resolution,
      attributed: fanout.attributed,
      hotspots: fanout.hotspots,
      modeRecords: readModeRecords(ROOT),
    }),
  ];
}

/** @param {string[]} argv */
function main(argv) {
  const json = argv.includes("--json");
  const dryRun = argv.includes("--dry-run");
  const bad = argv.filter(
    (a) => a !== "--json" && a !== "--report" && a !== "--base" && a !== "--dry-run",
  );
  const baseAt = argv.indexOf("--base");
  const base = baseAt === -1 ? "origin/master" : String(argv[baseAt + 1] ?? "origin/master");
  if (bad.length > 0 || (baseAt !== -1 && !base)) {
    process.stderr.write(
      "用法：pnpm test:affected [--report|--json] [--base origin/master]\n" +
        "  改动面走 stdin 喂给既有执行者，不铺进 argv；空改动面退 2，不跑成全量。\n" +
        "  默认先打一行扇出摘要，--report 打全景（按文件归因 / 热点 Top / mode=all 触发账）。\n",
    );
    return 2;
  }
  /** @param {string} cmd @param {string[]} args */
  const run = (cmd, args) => runGateStep(cmd, args, { cwd: ROOT, timeoutMs: 30_000, echo: false });
  const files = changedPaths({
    diff: run("git", ["-c", "core.quotePath=false", "diff", "--name-only", `${base}...HEAD`])
      .stdout,
    status: run("git", ["status", "--porcelain=v1", "-z"]).stdout,
  });
  if (files.length === 0) {
    process.stderr.write(
      "[test:affected] 改动面为空 ⇒ 退 2；空清单喂进去会跑成全量，那是更坏的失效。\n",
    );
    return 2;
  }
  const note = `[test:affected] 改动面 ${files.length} 个文件 → run-affected-tests --changed-stdin（既有判据，不另算清单）`;
  /* 扇出读数：与既有判决链同一份解析（`resolveAffectedTests`），不是第二套筛法。
   * 拿不到（无 node_modules / 无 git）就**明说没读到**，不冒充「没有扇出」。 */
  const fanout = collectRepoFanout({ root: ROOT, changed: files });
  const fanoutLines =
    fanout === null
      ? ["[fanout] 扇出读数没读到（跟踪清单取不到）—— 不影响下面那一格的真跑。"]
      : json
        ? []
        : buildFanoutLines({ argv, files, fanout });
  if (json) {
    writeStdout(
      `${JSON.stringify({
        base,
        files,
        entry: ENTRY,
        fanout:
          fanout === null
            ? null
            : {
                totalTests: fanout.totalTests,
                affected: fanout.resolution.tests.length,
                mode: fanout.resolution.mode,
                attributed: fanout.attributed,
                hotspots: fanout.hotspots.top,
              },
      })}\n`,
    );
  } else {
    writeStdout(`${note}\n`);
    for (const f of files.slice(0, 20)) {
      writeStdout(`  ${f}\n`);
    }
    for (const line of fanoutLines) {
      writeStdout(`${line}\n`);
    }
  }
  if (fanout !== null) {
    recordModeTrigger(ROOT, {
      changed: files,
      resolution: fanout.resolution,
      attributed: fanout.attributed,
      totalTests: fanout.totalTests,
    });
  }
  const child = runGateStep(
    process.execPath,
    [ENTRY, "--changed-stdin", ...(dryRun ? ["--dry-run"] : [])],
    {
      cwd: ROOT,
      timeoutMs: 30 * 60_000,
      echo: false,
      input: `${files.join("\n")}\n`,
    },
  );
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  writeStdout(String(child.stdout ?? ""));
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  process.stderr.write(String(child.stderr ?? ""));
  const code = child.status ?? 2;
  writeStdout(
    `[test:affected] 退码 ${code}${code === 0 ? "（绿）" : code === 1 ? "（真红）" : "（没跑起来，不是绿）"}\n`,
  );
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(scriptArgs());
}
