import { isRecord } from "./ci-github-verdict-read-parts.mjs";

/** @typedef {import("./ci-github-verdict-request.mjs").JsonRead} JsonRead */

/**
 * @typedef {{state: "auth", status: number} | {state: "http", status: number, body: string} | {state: "egress", error: string}} FailRead
 * @typedef {{state: "data", runs: Array<unknown>} | {state: "empty", items?: Array<unknown>} | FailRead} PathRead
 * @typedef {{state: "data", runs: Array<unknown>} | FailRead} ChecksRead
 */

/**
 * 汇总一轮读数：是不是都跑完了、哪些红、哪些还在跑。
 *
 * 判红的词表由调用方给（runs / checks 两条路径各一份，见文件头「它要回答的那一格」）；
 * 不在红词表里的 completed 结论都不算红。
 *
 * @param {Array<unknown>} runs API 回话里的条目（workflow_runs / check_runs 同构的最小面）
 * @param {ReadonlySet<string>} redConclusions 判红词表
 * @returns {{completed: boolean, failing: string[], ok: string[], pending: string[], total: number}}
 */
export function summarizeItems(runs, redConclusions) {
  /** @type {string[]} */
  const failing = [];
  /** @type {string[]} */
  const ok = [];
  /** @type {string[]} */
  const pending = [];
  for (const item of runs) {
    const run = isRecord(item) ? item : undefined;
    const name = String(run?.["name"] ?? "(未命名)");
    if (run?.["status"] !== "completed") {
      pending.push(`${name}（${String(run?.["status"] ?? "?")}）`);
      continue;
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const conclusion = String(run?.["conclusion"] ?? "?");
    if (redConclusions.has(conclusion)) {
      failing.push(`${name}（${conclusion}）`);
    } else {
      ok.push(`${name}（${conclusion}）`);
    }
  }
  return {
    completed: runs.length > 0 && pending.length === 0,
    failing,
    ok,
    pending,
    total: runs.length,
  };
}
