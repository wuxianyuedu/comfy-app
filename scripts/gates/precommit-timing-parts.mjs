import fs from "node:fs";
import path from "node:path";

import procStats from "../lib/proc/stats.cjs";

/**
 * 一份 vitest junit XML → **失败过的**用例文件，连它们各自的失败文本一起。
 *
 * 与上面那条同源、只多带一份 `body`：`failingSuitesFromJunit` 回答「复跑该跑哪几份」，
 * 这一条回答「第 2 遍里，**哪一份**是超时、**哪一份**是断言红」（相关记录）。
 * 判决粒度必须能与取数粒度对齐，否则一份超时会把同块里别人的真红一起吞掉 ——
 * 那份吞掉表现为退出码 0，而没有任何一条红指向它。
 *
 * `body` 取的是「这个开标签之后、到下一个 `<testsuite` 或 `</testsuite>` 之前」那一段：
 * vitest 的失败文本落在 `<testcase>` 的子里，而 `<testcase>` 不截断这一段 ⇒ 一并拿到。
 * 形状按 vitest 5.0.3 的实际输出定（每个文件一个内层 `<testsuite>`，没有再嵌套一层）；
 * 形状变了最坏是 `body` 短了，把那份读成「认不出」，不会把真红读成超时。
 *
 * @param {string} xml
 * @returns {{name: string, body: string}[]} 属性读不出失败的 suite 不在这里
 */
export function failingSuiteTextsFromJunit(xml) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const text = String(xml ?? "");
  /** @type {{name: string, body: string}[]} */
  const out = [];
  const openRe = /<testsuite\b[^>]*>/g;
  for (let m = openRe.exec(text); m !== null; m = openRe.exec(text)) {
    const tag = m[0];
    const name = /\bname="(?<name>[^"]*)"/.exec(tag)?.groups?.["name"];
    if (!name) {
      continue;
    }
    const bad = ["failures", "errors"].some((key) => {
      const raw = new RegExp(`\\b${key}="([^"]*)"`).exec(tag)?.[1];
      const n = Number(raw);
      return raw !== undefined && Number.isFinite(n) && n > 0;
    });
    if (!bad) {
      continue;
    }
    const nextOpen = text.indexOf("<testsuite", openRe.lastIndex);
    const nextClose = text.indexOf("</testsuite>", openRe.lastIndex);
    const stops = [nextOpen, nextClose].filter((i) => i !== -1);
    const end = stops.length === 0 ? text.length : Math.min(...stops);
    out.push({ name, body: text.slice(openRe.lastIndex, end) });
  }
  return out;
}

// ── CLI ─────────────────────────────────────────────────────────────────

/**
 * `--flag value` / `--flag=value` 两种写法都收（钩子里拼的是前者，人敲的多半是后者）。
 *
 * @param {string[]} argv
 * @param {string} name
 * @returns {string[]}
 */
export function collect(argv, name) {
  /** @type {string[]} */
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    /* 下标取值在 `noUncheckedIndexedAccess` 下是 `string | undefined`。这里按「取不到
     * 就当没有这一格」处理而不是断言 —— 与文件头那条同口径：记账线路**不阻断**提交，
     * 参数形状读不出只是少一格账，抛出来才是把记账变成了必经之路。 */
    const arg = argv[i];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (arg === undefined) {
      continue;
    }
    if (arg === name) {
      const next = argv[i + 1];
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      if (next !== undefined) {
        out.push(next);
      }
      i += 1;
    } else if (arg.startsWith(`${name}=`)) {
      out.push(arg.slice(name.length + 1));
    }
  }
  return out;
}

// ── 记账 ────────────────────────────────────────────────────────────────

/**
 * `--group A=3500` / `--step '标签=820'` 的解析。
 *
 * 两种形态同源，因为它们在钩子里确实是同一种东西（一条带名字的耗时）。解析只做
 * 「最后一段 `=` 切开」：标签里可以带 `=`（`A=1=2` 不是场景，但**标签里带括号与
 * 中文是**，所以不能按分隔符乱切）。
 *
 * @param {string[]} pairs
 * @returns {{name: string, ms: number}[]} 解析不出的条目**丢掉并计数**（见 `recordRun`）
 */
export function parseTimings(pairs) {
  /** @type {{name: string, ms: number}[]} */
  const out = [];
  for (const raw of pairs) {
    const at = String(raw).lastIndexOf("=");
    if (at <= 0) {
      continue;
    }
    const name = raw.slice(0, at);
    const ms = Number(raw.slice(at + 1));
    if (!Number.isFinite(ms) || ms < 0) {
      continue;
    }
    out.push({ name, ms: Math.round(ms) });
  }
  return out;
}

// ── 读账 ────────────────────────────────────────────────────────────────

/**
 * @param {Record<string, unknown>} run
 * @returns {{name: string, ms: number}[]}
 */
export function stepsOf(run) {
  const steps = run["steps"];
  return Array.isArray(steps)
    ? steps
        .filter((s) => s && typeof s.name === "string")
        .map((s) => ({
          name: String(s.name),
          ms: Number(s.ms) || 0,
        }))
    : [];
}

/**
 * @param {Record<string, unknown>} run
 * @returns {{name: string, ms: number}[]}
 */
export function groupsOf(run) {
  const groups = run["groups"];
  return Array.isArray(groups)
    ? groups
        .filter((g) => g && typeof g.name === "string")
        .map((g) => ({
          name: String(g.name),
          ms: Number(g.ms) || 0,
        }))
    : [];
}

/**
 * 「哪一步最贵」要跨多次比，所以取的是**中位数**而不是平均：单次读数受负载与
 * 冷缓存影响极大（§13.5.8.1 那张表同一份代码 19.7s → 229s），平均会被一个离群值
 * 拉走，中位数回答的是「通常多少」。
 *
 * @param {number[]} values
 * @returns {number}
 */
export function median(values) {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  /* 下标取值在这里会是 `number | undefined`（`noUncheckedIndexedAccess`）—— 上面那条
   * `length === 0` 早退保证了 `mid < length`，但类型看不出来。收成 0 而不是断言：
   * 真取空时中位数退化成一个可读的 0，比在记账线路里抛出来好（记账不阻断）。 */
  const upper = sorted[mid] ?? 0;
  const lower = sorted[mid - 1] ?? upper;
  return sorted.length % 2 === 1 ? upper : Math.round((lower + upper) / 2);
}

/**
 * 读目录时用到的那两个 fs 动作（薄壳，不是 `typeof fs`）。
 *
 * 为什么本模块**没有**因为多了一个 import 就突然要补这几处类型：`noUncheckedIndexedAccess`
 * 开着，而下标取值的 `| undefined` 在「只被 node 直接执行」的文件里从不进 tsc 的图 ——
 * 现在 `run-affected-tests.mjs` import 了本模块（布局常量只许有一份），它就跟其余
 * 提交门槛脚本一样进了判决面，那几处**一直存在**的空位当场显形。修法按语义补，
 * 不是 `@ts-nocheck` 蒙过去。
 *
 * @typedef {{
 *   readdirSync: (dir: string) => string[],
 *   readFileSync: (file: string, encoding?: string) => string,
 * }} FsView
 */

/** @type {FsView} */
export const realFs = {
  readdirSync: (dir) => fs.readdirSync(dir).map(String),
  /* 编码**固定 utf8**，不跟着入参走：`fs.readFileSync` 的重载要的是 `BufferEncoding`
   * 而不是任意 string（接缝上收的是「读文本」这件事，不是编码开关）。 */
  readFileSync: (file) => fs.readFileSync(file, "utf8"),
};

// ── 账本位置 ────────────────────────────────────────────────────────────

/* 「本检出的工作树根在哪」不在这里实现了 —— 那份正确的（走
 * `rev-parse --show-toplevel`，与 `resolveGitDir` 同一条 null 契约）已收进
 * `scripts/lib/git-dir.mjs`，本文件按它真实的落点 import。
 * 原处不留转口：留一个「看起来还在这儿」的再导出，下一次就有人 import 那一层空的。 */

/**
 * 账本目录：`<检出根>/.tmp/timing/`（本机作业目录，规范 §12.8.8：按生产者分目录）。
 *
 * @param {string | null} repoRoot
 * @returns {string | null}
 */
export function timingDir(repoRoot) {
  return repoRoot ? path.join(repoRoot, ".tmp", "timing") : null;
}

export const LEDGER_NAME = "comfy-precommit-timing.jsonl";

/**
 * @param {string | null} repoRoot
 * @returns {string | null}
 */
export function ledgerPath(repoRoot) {
  const dir = timingDir(repoRoot);
  return dir ? path.join(dir, LEDGER_NAME) : null;
}

/**
 * 读一轮 junit 目录里的子进程读数账；没有记录时返回 null。
 * @param {string} junitDir
 * @returns {{records: number, spawns: number, gitSpawns: number, reused: number,
 *   scripts: Array<{script: string, ms: number, spawns: number, gitSpawns: number, reused: number, records: number}>} | null}
 */
export function readProcSummary(junitDir) {
  const read = procStats.aggregateLedgerFile(path.join(junitDir, "proc.jsonl"));
  if (!(read.records > 0)) {
    return null;
  }
  return {
    records: read.records,
    spawns: read.spawns,
    gitSpawns: read.gitSpawns,
    reused: read.reused,
    scripts: read.scripts,
  };
}

/**
 * @param {{spawns: number, gitSpawns: number, reused: number} | null} proc
 * @returns {string}
 */
export function formatProcSuffix(proc) {
  return proc
    ? ` / 子进程 ${proc.spawns} 个（git ${proc.gitSpawns}）· 快照复用 ${proc.reused} 次`
    : "";
}

/**
 * 内层 `<testsuite …>` 标签（一个用例文件一条）。
 *
 * 单独抽出来是为了让「**谁**失败了」与「每个文件多久」共用同一份形状知识：这两件事读的是
 * 同一个标签，各自写一遍正则的话，改了外层 `testsuites` 的排除条件只会修到一半 ——
 * 而漏的那一半表现为「把汇总当成一个文件」，是个看起来像读数的假象而不是错误。
 *
 * @param {string} xml
 * @returns {string[]} 原始标签文本
 */
export function suiteTags(xml) {
  return [...String(xml).matchAll(/<testsuite\b[^>]*>/g)].map((m) => m[0]);
}

/**
 * @param {number} ms
 * @returns {string}
 */
export function secs(ms) {
  return `${(Number(ms) / 1000).toFixed(1)}s`;
}

/**
 * 裸开关（`--clear` / `--json`）。与 `collect` 分开：那两个带值，用 `collect` 判
 * 会把「键在、值空」当成「键不在」。
 *
 * @param {string[]} argv
 * @param {string} name
 * @returns {boolean}
 */
export function flag(argv, name) {
  return argv.includes(name) || argv.some((a) => a.startsWith(`${name}=`));
}

/** 默认看最近多少次。与钩子的节奏（一天几十次提交）比，10 次是「一眼能读完」的一屏。 */
export const DEFAULT_LAST = 10;
