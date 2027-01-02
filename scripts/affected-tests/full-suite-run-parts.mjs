import { failingSuitesFromJunit } from "../gates/precommit-timing.mjs";
import { isTimeoutShaped } from "./affected-launch-load-retry.mjs";
import { writeSlowReadoutArchive } from "./test-budget.mjs";

/**
 * 每份文件的**两份**时长：junit 里 `<testsuite time>`（该文件在 worker 里的总时长，
 * 即 vitest 的 `task.result.duration`）与其中所有 `<testcase time>` 之和（纯断言时长）。
 *
 * 为什么要第二份：vitest 在收尾自报的相位分解，三次独立读数都是 `tests 46–51%` 而
 * `setup 23–24% + environment 13–14% + import 12–13%` 合计约一半（`cnb-b0l-1k59op66t`
 * 2442.43s / `cnb-r0d-1k5a0348r` 2729.89s / 本地 1609.51s）。那四个百分数**没有名字**：
 * 它不说哪几份在交税，而没有名字就没法决定该治谁、还是只能切片绕开。
 *
 * ⚠️ **这份榜只量得到「文件内可见」的那一份税**。本地第一次对账（776 份）实测：
 * `Σ文件总时长 2793.6s = 断言 2724.0s + 69.6s` —— 也就是 `<testsuite time>` 基本等于
 * Σ`<testcase time>`（差 2%），vitest 报的那约一半 environment / import / setup **不在
 * junit 的每文件账上**。所以这一份读的是「哪几份在自己的钩子里干活」（实测三份占掉 90%：
 * `db-migrate-equivalence` 30.6s / `docs-candidate-hygiene` 21.4s /
 * `tailwind-source-roots` 10.3s），**它不回答「那 50% 归谁」** —— 把这句写进话术，
 * 是因为拿它当整笔税的分解读，正好会得出一个方向相反的结论（本仓第一次量就是这么错的）。
 *
 * 形状按 vitest 5.0.3 的实际输出定，两条已知边界写在下面 {@link suitePhaseTax} 的话术里
 * （自闭合的 `<testsuite/>` 不配对、以及「Σ文件总时长 ≠ 墙钟」那笔差额归谁）。
 *
 * @param {string | null | undefined} xml junit XML 全文（读不到时是空串 / undefined）
 * @returns {{name: string, totalMs: number, testsMs: number, cases: number}[]}
 */
export function parseJunitPhaseCosts(xml) {
  /** @type {{name: string, totalMs: number, testsMs: number, cases: number}[]} */
  const out = [];
  for (const m of String(xml ?? "").matchAll(
    /<testsuite\b(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/testsuite>/g,
  )) {
    const attrs = m.groups?.["attrs"] ?? "";
    const body = m.groups?.["body"] ?? "";
    const name = /\bname="(?<name>[^"]*)"/.exec(attrs)?.groups?.["name"];
    const total = /\btime="(?<total>[^"]*)"/.exec(attrs)?.groups?.["total"];
    if (!name || total === undefined) {
      continue;
    }
    const totalSecs = Number(total);
    if (!Number.isFinite(totalSecs) || totalSecs < 0) {
      continue;
    }
    let testsMs = 0;
    let cases = 0;
    for (const c of body.matchAll(/<testcase\b[^>]*?\btime="(?<time>[0-9.eE+-]+)"/g)) {
      const secs = Number(c.groups?.["time"]);
      if (!Number.isFinite(secs) || secs < 0) {
        continue;
      }
      testsMs += secs * 1000;
      cases += 1;
    }
    out.push({
      name,
      totalMs: Math.round(totalSecs * 1000),
      testsMs: Math.round(testsMs),
      cases,
    });
  }
  return out;
}

/* 「被预算砍 vs 判据红」的分流在 `launcher-core/shell.mjs` 的 `classifyOutcome()` /
 * `abortedAdvice()` —— **那件事只有一份实现**（§12.12）：本档、`artifact-run` 与
 * 未来的档都读它，各写一份就会在「谁把 `status ?? 1` 又写回去」上分叉。 */

/**
 * @param {string[]} argv
 * @returns {number}
 */
/**
 * 第 2 遍该不该跑、跑哪几份 —— 档位表与组 C 逐字同一张（规范 §13.6.4 / §13.6.4.1）：
 *
 * | 第一跑的形态                       | 动作                            |
 * | ---------------------------------- | ------------------------------- |
 * | 绿                                 | 不复跑（没有要定性的红）        |
 * | 红、**不带**超时指纹               | **一次都不复跑**，真红照拦      |
 * | 红、带指纹、读得出失败名单         | 只复跑那几份（串行、不抬预算）  |
 * | 红、带指纹、读不出名单             | **退回整档**（方向单边化）      |
 *
 * 退回整档那一行是刻意的：漏跑一份真失败的文件，比多跑一批已经绿过的文件贵得多。
 * 这一层**只回答「跑哪几份」**——旗标、预算、结论档位都不在这里定。
 *
 * @param {{exitCode: number, junitText: string}} input
 * @returns {{retry: boolean, files: string[], why: string}} `why` 要说出口
 */
export function planIsolatedRerun(input) {
  const { exitCode, junitText } = input;
  if (exitCode === 0) {
    return { retry: false, files: [], why: "这一跑是绿的，没有要定性的红" };
  }
  if (!isTimeoutShaped(junitText)) {
    return {
      retry: false,
      files: [],
      why: "红的形态里没有超时 / worker 起不来指纹 ⇒ 按真红处置，不复跑",
    };
  }
  const failed = failingSuitesFromJunit(junitText);
  if (failed.length === 0) {
    return {
      retry: true,
      files: [],
      why: "带超时指纹，但 junit 里一份失败名单都读不出 ⇒ 退回整档串行复跑",
    };
  }
  return {
    retry: true,
    files: failed,
    why: `只复跑第 1 遍里失败的那 ${failed.length} 份`,
  };
}

/**
 * 慢用例读数：只做归档/展示，不判红（墙钟抖动不做门禁）。
 * @param {{junitText: string, root: string, archiveRelativePath: string, out: (s: string) => void, err: (s: string) => void}} input
 */
export function printSlowReadout(input) {
  if (!input.junitText) {
    return;
  }
  try {
    const out = writeSlowReadoutArchive({
      junitText: input.junitText,
      root: input.root,
      archiveRelativePath: input.archiveRelativePath,
    });
    for (const line of out.lines) {
      input.out(`${line}\n`);
    }
    input.out(`[test-budget] 慢用例读数已归档：${input.archiveRelativePath}\n`);
  } catch (error) {
    input.err(
      `[test-budget] 慢用例读数生成失败（不阻断全量档）：${error instanceof Error ? error.message : String(error)}\n`,
    );
  }
}
