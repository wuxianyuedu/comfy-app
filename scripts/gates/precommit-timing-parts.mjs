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

// ── 耗时样本的来源汇编（门禁 ROI 盘点用，只读） ───────────────────────────

/**
 * premerge 逐格账里「本检出」那一侧的标签前缀（另一侧是 `快照:`，不混算）。
 *
 * 两侧各有一条同名读数：`快照:` 是「无本次改动时的另一份树」，与「这条判据在**这台机器**上
 * 多贵」不是同一个问句（规范 §13.5.8.1 那条机器差几倍的边界），所以只取本检出这一侧。
 */
export const CHECKOUT_PREFIX = "本检出:";

/**
 * 一组 `{name, ms}` 读数（取最近的 `last` 跑）→ 标签 → 毫秒列表。
 *
 * `prefix` 在场时只收带那个前缀的标签并剥掉它（理由见 `CHECKOUT_PREFIX`）。
 *
 * @param {Record<string, unknown>[]} runs
 * @param {number} last
 * @param {(run: Record<string, unknown>) => {name: string, ms: number}[]} pick
 * @param {string} [prefix]
 * @returns {Map<string, number[]>}
 */
export function collectSamples(runs, last, pick, prefix) {
  const recent = runs.slice(-last);
  /** @type {Map<string, number[]>} */
  const out = new Map();
  for (const run of recent) {
    for (const s of pick(run)) {
      const name = prefix ? stripPrefix(s.name, prefix) : s.name;
      if (name === null) {
        continue;
      }
      out.set(name, [...(out.get(name) ?? []), s.ms]);
    }
  }
  return out;
}

/**
 * @param {string} name
 * @param {string} prefix
 * @returns {string | null} 不带该前缀 ⇒ null（不猜、不近似匹配）
 */
export function stripPrefix(name, prefix) {
  return name.startsWith(prefix) ? name.slice(prefix.length) : null;
}

/**
 * premerge 逐格账的 `entries[]`（`{label, ms}`）→ 与 `steps[]`（`{name, ms}`）同形的读数。
 * 两种账本的键名不同名，在这里归一成一对键 —— 下游只有一份口径（§12.12）。
 *
 * @param {Record<string, unknown>} run
 * @returns {{name: string, ms: number}[]}
 */
export function entriesOf(run) {
  const entries = run["entries"];
  if (!Array.isArray(entries)) {
    return [];
  }
  /** @type {{name: string, ms: number}[]} */
  const out = [];
  for (const e of entries) {
    if (!e || typeof e !== "object") {
      continue;
    }
    const r = /** @type {Record<string, unknown>} */ (e);
    const ms = Number(r["ms"]);
    if (typeof r["label"] !== "string" || !Number.isFinite(ms) || ms < 0) {
      continue;
    }
    out.push({ name: r["label"], ms });
  }
  return out;
}

/**
 * pre-commit 账本 → 标签 → 毫秒列表（D0 每笔提交都有；重档只有重档那一跑才有）。
 *
 * @param {Record<string, unknown>[]} runs
 * @param {number} last
 * @returns {Map<string, number[]>}
 */
export function precommitSamples(runs, last) {
  return collectSamples(runs, last, stepsOf);
}

/**
 * premerge 逐格账 → 标签 → 毫秒列表（只取 `本检出:` 那一侧）。
 *
 * @param {Record<string, unknown>[]} runs
 * @param {number} last
 * @returns {Map<string, number[]>}
 */
export function premergeSamples(runs, last) {
  return collectSamples(runs, last, entriesOf, CHECKOUT_PREFIX);
}

/**
 * 平台重档那一格的 `--json` 输出（`{ms: [{label, ms}]}`）→ 标签 → 毫秒列表。
 *
 * 只认这一种形状；别的形状**报原因回空表**，不静默吞 —— 吞掉时那一栏看起来像
 * 「有一条样本」，而读的其实是别的东西。
 *
 * @param {string} text
 * @returns {{samples: Map<string, number[]>, error: string | null}}
 */
export function platformSamples(text) {
  /** @type {Map<string, number[]>} */
  const empty = new Map();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { samples: empty, error: "不是可解析的 JSON" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { samples: empty, error: "顶层不是对象" };
  }
  const raw = /** @type {Record<string, unknown>} */ (parsed)["ms"];
  if (!Array.isArray(raw)) {
    return { samples: empty, error: "缺 ms[] 数组（要的是 ci-heavy-gates.mjs --json 的输出）" };
  }
  /** @type {Map<string, number[]>} */
  const out = new Map();
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const r = /** @type {Record<string, unknown>} */ (item);
    const ms = Number(r["ms"]);
    if (typeof r["label"] !== "string" || !r["label"] || !Number.isFinite(ms) || ms < 0) {
      continue;
    }
    out.set(r["label"], [...(out.get(r["label"]) ?? []), ms]);
  }
  return { samples: out, error: null };
}

/**
 * 几份「标签 → 毫秒列表」按标签并起来（样本跨来源一起取中位数 —— 同一台机器、
 * 同一个判据，来源不同不改口径）。空列表不进表：空读数不是 0ms。
 *
 * @param {...(Map<string, number[]> | null | undefined)} maps
 * @returns {Map<string, number[]>}
 */
export function mergeSamples(...maps) {
  /** @type {Map<string, number[]>} */
  const out = new Map();
  for (const m of maps) {
    if (!m) {
      continue;
    }
    for (const [label, list] of m) {
      if (list.length === 0) {
        continue;
      }
      out.set(label, [...(out.get(label) ?? []), ...list]);
    }
  }
  return out;
}

/**
 * 「标签 → 毫秒列表」→ 「标签 → 中位数 + 样本数」。
 *
 * @param {Map<string, number[]>} samples
 * @returns {Map<string, {medianMs: number, samples: number}>}
 */
export function samplesToTimings(samples) {
  /** @type {Map<string, {medianMs: number, samples: number}>} */
  const out = new Map();
  for (const [label, list] of samples) {
    if (list.length === 0) {
      continue;
    }
    out.set(label, { medianMs: median(list), samples: list.length });
  }
  return out;
}

/**
 * 读出「没有读数」的形态：三份来源各有几跑在账、缺哪一份、缺它意味着哪一档量不到。
 * 这一行必须打出来 —— 缺它时「耗时全是 0」会被读成「这条判据很便宜」。
 *
 * `sources` 三格各自是「在账几跑」的整数（缺省按旧签名只认 pre-commit 那一份）：
 *   · `precommit` —— D0 每笔提交都有；重档只有 `COMFY_HEAVY_GATES=1` 那一跑才有；
 *   · `premerge` —— `pnpm check:premerge` 的逐格账（`本检出:` 那一侧）；
 *   · `platform` —— 平台重档 `--json` 读数：默认读 `.tmp/timing/` 自动缓存，也可 `--heavy-json` 指定。
 *
 * @param {number | Record<string, unknown>[]} runsOrSources
 * @param {number} last
 * @param {{premerge?: number, platform?: number}} [extra]
 * @returns {string}
 */
export function timingNote(runsOrSources, last, extra = {}) {
  const precommit = Array.isArray(runsOrSources) ? runsOrSources.length : Number(runsOrSources);
  const premerge = Number(extra.premerge ?? 0);
  const platform = Number(extra.platform ?? 0);
  const total = precommit + premerge + platform;
  if (total === 0) {
    return (
      "三份耗时账都没有读数（pre-commit 账本 / premerge 逐格账都在 .tmp/timing/、不入库；" +
      "平台那份默认读 .tmp/timing/comfy-platform-heavy-timing.json，用 `pnpm gates:roi:refresh` 刷新或 `--heavy-json <文件>` 指定）⇒ **耗时那一栏是空的**。" +
      "提交一次之后 pre-commit 账就有（钩子每次记一行），重档跑一次 `pnpm check:premerge` 才有逐格账。"
    );
  }
  const parts = [];
  if (precommit > 0) {
    parts.push(`pre-commit ${Math.min(precommit, last)} 次`);
  }
  if (premerge > 0) {
    parts.push(`premerge ${Math.min(premerge, last)} 次`);
  }
  if (platform > 0) {
    parts.push(`平台 ${platform} 条`);
  }
  const missing = [];
  if (precommit === 0) {
    missing.push("pre-commit（D0 那档没样本）");
  }
  if (premerge === 0 && platform === 0) {
    missing.push("premerge / 平台（**重档那批没有样本来源** —— 它们在预提交里不跑）");
  }
  const lack = missing.length > 0 ? `；**没有读数**：${missing.join("、")}` : "";
  return (
    `耗时取 ${parts.join(" + ")}读数的中位数（共 ${total} 份在账）${lack}` +
    "。没有样本的条目按「无样本」念，缺来源的按「未测量」念 —— 不折成 0。"
  );
}
