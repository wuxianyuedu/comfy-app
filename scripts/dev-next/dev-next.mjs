#!/usr/bin/env node
/**
 * dev-next.mjs —— 「接下来开发什么」的**只读聚合读数**（ISSUE #6429，`pnpm dev:next`）。
 *
 * ## 它回答的那一问
 *
 * 新人或代理进仓时，「下一步该做 / 修什么」这一问散在四个各有唯一出处的地方，只能逐个翻 +
 * 手敲 `cnb issues list`：需求侧未做（`docs/product/feature-catalog.md` §2 状态列）、
 * 生产级缺口（`docs/guides/PRODUCTION-GAPS.md` 勾选台账）、路线阶段与优先级
 * （`docs/product/team-architecture-roadmap.md` §3）、可开工工单（CNB open issues）。
 * 本入口把四类来源**在运行时转调各自的既有出处**、归并成一张屏，让人一眼看清候选。
 *
 * ## 唯一可执行待办源是 CNB Issue
 *
 * 「可执行」这一档只有一处：**平台的 open Issue**（有号、有优先级、能领取、能关单、能被
 * `pnpm work:status` / `pnpm ship --claims` 读到）。仓内那三处（需求目录的状态列、缺口台账、
 * 路线阶段）是**背景口径**：它们说的是「这件事的验收标准与来龙去脉」，**不是勾选台账** ——
 * 拿它们当待办清单，就会出现「台账上还挂着未勾、平台上的承接单早已关了」这类双份真值
 * （本入口的屏上因此把工单排在最前，另外三组明写「背景口径」）。
 *
 * ## 它是读数，不是判据，也不复制清单
 *
 * 本仓地基纪律是「唯一出处、不复制清单」（`feature-catalog.md` §3 明写「生产级缺口以
 * PRODUCTION-GAPS 为准，本目录不复制它的清单」）。所以本工具**只读、只指回原处**，
 * 既不把条目抄进任何文档、也不判定「先做哪条」——排序与取舍归人。它**恒退 0**（正常路径），
 * **不进 pre-commit / check:all**，登记在 `.gate-executor-ledger.json` 的 `notGates`
 * （同类先例：`doctor.mjs`、`gates-which.mjs`）。「读不到某源」与「某源是 0 条」是两件事：
 * 一个出处读不到（文件缺 / cnb 不可达 / JSON 解析失败）时**点名「没读到」，绝不折成「0 条」**——
 * 那正是本仓要治的那种静默（口径同 `doctor.mjs` 的三态）。
 *
 * ## 用法
 *
 *   pnpm dev:next                人读的一屏（四源分组 + 计数）
 *   pnpm --silent dev:next --json  机器读（`{ code, sources, counts }`；stdout 只有 JSON，
 *                                  pnpm 的 `$ node` banner 靠 `--silent` 避开，或直接
 *                                  `node scripts/dev-next/dev-next.mjs --json`）
 *   pnpm dev:next --no-issues    不联网、只读仓内三处（离线 / 无 cnb 时用）
 *   pnpm dev:next --limit N      每个来源最多列 N 条（默认 40，0 = 不限），计数仍给全量
 *   pnpm dev:next --help         打印本用法说明后退出（退码 0）
 *
 * 退出码：正常读数恒 0；未知旗标 / 用法错退 2（**退 2 表示这一格什么都没读，不是「没有下一步」**）。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { pnpmInvocation, runGateStep } from "../launcher-core/shell.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const TAG = "[dev-next]";

/** 四个来源在仓内的相对路径（唯一出处所在处）。 */
const GAPS_REL = "docs/guides/PRODUCTION-GAPS.md";
const CATALOG_REL = "docs/product/feature-catalog.md";
const ROADMAP_REL = "docs/product/team-architecture-roadmap.md";

/** catalog 状态列里「还没做完、值得排下一步」的三态；已上线 / 已退役不算。 */
const PENDING_STATUS = /灰度|部分实现|计划中/;
/** 一个需求行的形状：`| FR-XX-NN | 需求 | 状态 |`。 */
const CATALOG_ROW =
  /^\|\s*(?<id>FR-[A-Z]+-\d+)\s*\|\s*(?<requirement>.+?)\s*\|\s*(?<status>.+?)\s*\|\s*$/;
/** 台账的未勾项：`- [ ] ...`（勾上的 `[x]` 不匹配）。 */
const GAP_UNCHECKED = /^\s*-\s*\[[ \s]\]\s+(?<body>.*\S)\s*$/;
/** 台账里的优先级分节标题：`## P0 …` 或 `### P1 …`。 */
const GAP_PRIORITY = /^#{2,3}\s+(?:\d+\.\d+\s+)?(?<priority>P[0-3])\b/;
/** 一个来源的三态：读到（哪怕 0 条）/ 读不到 / 显式跳过。 */
/** @typedef {"ok" | "unreadable" | "skipped"} SourceState */

/**
 * 一条候选条目：四个出处的字段各不相同，这里取「所有可能键的并集、全部可选」。
 * @typedef {{
 *   number?: number, title?: string, priority?: string,
 *   id?: string, requirement?: string, status?: string,
 *   phase?: string, scope?: string
 * }} Item
 */

/**
 * 一个来源的归并结果。
 * @typedef {{ state: SourceState, items: Item[], reason?: string }} SourceResult
 */

/**
 * 一次聚合的完整读数。
 * @typedef {{
 *   sources: { gaps: SourceResult, catalog: SourceResult, roadmap: SourceResult, issues: SourceResult },
 *   counts: { gaps: number, catalog: number, roadmap: number, issues: number },
 *   anyUnreadable: boolean
 * }} Reading
 */

/**
 * 读一份仓内文本；读不到返回 `null`（调用方据此落「没读到」，不折成空）。
 *
 * @param {string} root 仓库根
 * @param {string} rel 相对路径
 * @returns {string | null}
 */
export function readText(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
}

/**
 * PRODUCTION-GAPS.md 的未勾项 → 按所在 P0/P1/… 分节归组。
 *
 * @param {string} text
 * @returns {Array<{ priority: string, title: string }>}
 */
export function parseGaps(text) {
  const items = [];
  let priority = "";
  for (const line of text.split(/\r?\n/)) {
    const head = GAP_PRIORITY.exec(line);
    if (head?.[1]) {
      priority = head[1];
      continue;
    }
    const unchecked = GAP_UNCHECKED.exec(line);
    if (unchecked) {
      const raw = unchecked.groups?.["body"] ?? "";
      const bold = /\*\*(?<inner>.+?)\*\*/.exec(raw);
      const title = (bold ? (bold.groups?.["inner"] ?? raw) : raw).replaceAll(/\s+/g, " ").trim();
      items.push({ priority, title: title.slice(0, 120) });
    }
  }
  return items;
}

/**
 * feature-catalog.md 总表里状态为「灰度 / 部分实现 / 计划中」的需求行。
 *
 * @param {string} text
 * @returns {Array<{ id: string, requirement: string, status: string }>}
 */
export function parseCatalogPending(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const m = CATALOG_ROW.exec(line.trim());
    if (!m) {
      continue;
    }
    const [, id, requirement, status] = m;
    if (status && PENDING_STATUS.test(status)) {
      rows.push({
        id: String(id),
        requirement: String(requirement).replaceAll(/\s+/g, " ").trim(),
        status: String(status).trim(),
      });
    }
  }
  return rows;
}

/**
 * team-architecture-roadmap.md §3「阶段化迁移路径」表的第一/二列（阶段 → 范围）。
 *
 * 只取表体两列、跳过表头与分隔行；①②③ 是从文档里**读到的值**，不在源码里写死
 * （CP936 字形闸扫的是代码文本，不是运行期字符串）。
 *
 * @param {string} text
 * @returns {Array<{ phase: string, scope: string }>}
 */
export function parseRoadmapPhases(text) {
  const phases = [];
  let inSection = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^##\s/.test(line)) {
      inSection = /^\s*##\s+\d+\.\s*阶段/.test(line) || /阶段化迁移路径/.test(line);
      continue;
    }
    if (!inSection || !line.trim().startsWith("|")) {
      continue;
    }
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((c) => c.replaceAll(/\s+/g, " ").trim());
    const [phase = "", scope = ""] = cells;
    if (!phase || /^-+$/.test(phase) || phase === "阶段") {
      continue;
    }
    phases.push({ phase, scope });
  }
  return phases;
}

/** 工单优先级的排序键：P0<P1<P2<P3<空值，同级按号倒序。 */
/**
 * @param {string} priority
 * @returns {number}
 */
function issueRank(priority) {
  const p = String(priority || "").toUpperCase();
  /** 优先级分档表：**不在表里的取值取不到**（`P0…P3` 之外都是），值域显式含 `undefined`。 */
  /** @type {Record<string, number | undefined>} */
  const order = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const rank = order[p];
  return rank === undefined ? 9 : rank;
}

/**
 * `cnb issues list-issues --state open` 的 JSON → 开放工单清单。
 *
 * 纯函数，交进来的是文本：解析失败 / 结构不对 ⇒ 抛错，由调用方落「没读到」（不折成 0 条）。
 *
 * @param {string} jsonText
 * @returns {Item[]}
 */
export function parseOpenIssues(jsonText) {
  const parsed = JSON.parse(jsonText);
  /** @type {Array<{ number?: unknown, title?: unknown, priority?: unknown }>} */
  const list = Array.isArray(parsed?.data) ? parsed.data : [];
  const rows = list
    .map((it) => ({
      number: Number(it.number),
      title: String(it.title ?? "")
        .replaceAll(/\s+/g, " ")
        .trim(),
      priority: String(it.priority ?? "")
        .trim()
        .toUpperCase(),
    }))
    .filter((it) => Number.isInteger(it.number) && it.number > 0);
  rows.sort((a, b) => issueRank(a.priority) - issueRank(b.priority) || b.number - a.number);
  return rows;
}

/**
 * 从 `git remote get-url <remote>` 的原文取 `组织/仓库`。
 *
 * 与 `scripts/ship/ship-core.mjs` 的 `parseSlug` 同一形状，但这里**刻意不 import 那份**：
 * 那份所在模块会牵起整张 ship 内部图（pull-body / codes / cnb-fields），一个只读开发工具
 * 不该为此扛那份依赖；此处只有「解析 URL」一件轻活、7 行、无第二处孪生风险（§12.20 门槛）。
 *
 * @param {string} remoteUrl
 * @returns {string | null}
 */
export function parseSlug(remoteUrl) {
  const s = String(remoteUrl || "")
    .trim()
    .replace(/\/+$/, "");
  if (!s) {
    return null;
  }
  const m = s.match(/[:/](?<slug>[^/]+\/[^/]+?)(?:\.git)?$/);
  return m ? (m.groups?.["slug"] ?? null) : null;
}

/**
 * 聚合四源为一份读数。每个来源带 `state`：`ok` / `unreadable`（读到了就是 `ok`，哪怕是 0 条）。
 *
 * @param {{ root?: string, remote?: string, includeIssues?: boolean,
 *   read?: (rel:string)=>string|null,
 *   runGit?: (args:string[])=>{ok:boolean, stdout:string},
 *   runCnb?: (args:string[])=>{ok:boolean, stdout:string} }} [io]
 * @returns {Reading}
 */
export function buildReading(io = {}) {
  const root = io.root ?? ROOT;
  const read = io.read ?? ((rel) => readText(root, rel));
  const includeIssues = io.includeIssues !== false;

  const gapsText = read(GAPS_REL);
  const catalogText = read(CATALOG_REL);
  const roadmapText = read(ROADMAP_REL);

  /** @type {Reading["sources"]} */
  const sources = {
    gaps:
      gapsText === null
        ? { state: "unreadable", items: [] }
        : { state: "ok", items: parseGaps(gapsText) },
    catalog:
      catalogText === null
        ? { state: "unreadable", items: [] }
        : { state: "ok", items: parseCatalogPending(catalogText) },
    roadmap:
      roadmapText === null
        ? { state: "unreadable", items: [] }
        : { state: "ok", items: parseRoadmapPhases(roadmapText) },
    issues: { state: "skipped", items: [] },
  };

  if (includeIssues) {
    sources.issues = collectIssues(root, io.remote ?? "origin", io);
  }

  const counts = {
    gaps: sources.gaps.state === "ok" ? sources.gaps.items.length : 0,
    catalog: sources.catalog.state === "ok" ? sources.catalog.items.length : 0,
    roadmap: sources.roadmap.state === "ok" ? sources.roadmap.items.length : 0,
    issues: sources.issues.state === "ok" ? sources.issues.items.length : 0,
  };
  const anyUnreadable = Object.values(sources).some((s) => s.state === "unreadable");
  return { sources, counts, anyUnreadable };
}

/**
 * 取开放工单。任何一步不成（无 slug / cnb 不在 / 退非 0 / 解析失败）都落 `unreadable`，
 * 并带上原因——**不**冒充「0 条」。
 *
 * @param {string} root
 * @param {string} remote
 * @param {{ runGit?:(args:string[])=>{ok:boolean,stdout:string}, runCnb?:(args:string[])=>{ok:boolean,stdout:string} }} io
 * @returns {SourceResult}
 */
function collectIssues(root, remote, io) {
  const runGit =
    io.runGit ??
    ((args) => runGateStep("git", args, { cwd: root, timeoutMs: 15_000, echo: false }));
  /* cnb 在 Windows 上是 pnpm 全局 shim（无扩展名 ENOENT / .cmd EINVAL / 无 .exe），
   * 必须经 `pnpmInvocation(args, {name})` 起宿主——与 `ship-exec.mjs` 的 `cnbSpawn` 同一单点，
   * 不自己摸 PATH、不偷开 shell:true。 */
  const runCnb =
    io.runCnb ??
    ((args) => {
      const inv = pnpmInvocation(args, { name: "cnb" });
      if (!inv) {
        return { ok: false, stdout: "" };
      }
      return runGateStep(inv.command, inv.args, { cwd: root, timeoutMs: 30_000, echo: false });
    });

  const url = runGit(["remote", "get-url", remote]);
  if (!url.ok) {
    return { state: "unreadable", items: [], reason: `取不到远端「${remote}」的仓库地址` };
  }
  const slug = parseSlug(url.stdout);
  if (!slug) {
    return { state: "unreadable", items: [], reason: "从远端地址解析不出仓库 slug" };
  }
  const res = runCnb([
    "issues",
    "list-issues",
    "--repo",
    slug,
    "--state",
    "open",
    "--page-size",
    "100",
    "-v",
  ]);
  if (!res.ok) {
    return { state: "unreadable", items: [], reason: "cnb 未取到开放工单（不在 / 离线 / 无权限）" };
  }
  try {
    /* `runGateStep` 的回执是**非空对象 + `stdout: string`**（失败落在 `ok` / `error` 上），
     * 所以这里不再叠 `!res` 与 `?? ""` —— 那两支在类型上恒不成立，是死代码而非防御；
     * 真解析失败由下面 `catch` 折成「unreadable」，不会静默当成「0 条」。 */
    return { state: "ok", items: parseOpenIssues(res.stdout) };
  } catch {
    return { state: "unreadable", items: [], reason: "cnb 返回的不是可解析的 JSON" };
  }
}

/** 一个来源块 → 若干 `[dev-next] …` 行。 */
/**
 * @param {string} title
 * @param {SourceResult} source
 * @param {{ limit: number }} opts
 * @returns {string[]}
 */
function renderSection(title, source, opts) {
  const limit = opts.limit;
  const lines = [`[dev-next] ▍${title}`];
  if (source.state === "unreadable") {
    lines.push(
      `[dev-next]   （没读到${source.reason ? `：${source.reason}` : ""}）—— 不是「没有条目」`,
    );
    return lines;
  }
  if (source.state === "skipped") {
    lines.push("[dev-next]   （本次 --no-issues：未联网取工单）");
    return lines;
  }
  if (source.items.length === 0) {
    lines.push("[dev-next]   （该出处无待办）");
    return lines;
  }
  const shown = limit > 0 ? source.items.slice(0, limit) : source.items;
  for (const it of shown) {
    lines.push(`[dev-next]   ${formatItem(it)}`);
  }
  if (limit > 0 && source.items.length > shown.length) {
    lines.push(`[dev-next]   … 另有 ${source.items.length - shown.length} 条（--limit 0 看全量）`);
  }
  return lines;
}

/** 把一条来源条目归一成一个可读行。 */
/** @param {Item} it @returns {string} */
function formatItem(it) {
  if (typeof it.number === "number") {
    const pri = it.priority ? `[${it.priority}] ` : "[—] ";
    return `${pri}#${String(it.number)}  ${it.title}`;
  }
  if (it.id) {
    return `${it.id}  ${it.requirement}  [${it.status}]`;
  }
  if (it.priority) {
    return `[${it.priority}] ${it.title}`;
  }
  return `${it.phase}  ${it.scope}`.trim();
}

/**
 * 人读渲染。
 *
 * @param {Reading} reading
 * @param {{ limit: number }} opts
 * @returns {string[]}
 */
export function renderHuman(reading, opts) {
  const s = reading.sources;
  const lines = [
    `${TAG} 「接下来开发什么」的只读聚合（转调各出处原值，不复制清单、不判先做哪条——取舍归人）`,
    `${TAG} 唯一可执行待办源 = CNB Issue（能领取 / 能关单 / 有优先级）；下面其余三组是背景口径，不是勾选台账。`,
  ];
  lines.push(...renderSection("可执行待办（CNB Issue · 唯一可执行待办源）", s.issues, opts));
  lines.push(...renderSection(`背景口径 · 需求侧状态（${CATALOG_REL} §2）`, s.catalog, opts));
  lines.push(...renderSection(`背景口径 · 生产级缺口（${GAPS_REL} 未勾）`, s.gaps, opts));
  lines.push(...renderSection(`背景口径 · 路线阶段（${ROADMAP_REL} §3）`, s.roadmap, opts));
  const c = reading.counts;
  lines.push(
    `${TAG} 计数：需求 ${c.catalog} · 缺口 ${c.gaps} · 阶段 ${c.roadmap} · 工单 ${c.issues}`,
  );
  if (reading.anyUnreadable) {
    lines.push(
      `${TAG} 注意：有出处没读到（上面标了「没读到」）—— 那是没量到，不是「没有下一步」。`,
    );
  }
  return lines;
}

/**
 * 主流程（可注入 IO，供用例直接喂形状）。
 *
 * @param {string[]} [argv]
 * @param {object} [io] 透传给 `buildReading`
 * @returns {number} 退出码
 */
export function main(argv = scriptArgs(), io = {}) {
  const known = new Set(["--json", "--no-issues", "--limit", "--help", "-h"]);
  const bad = argv.filter((a) => a.startsWith("--") && !known.has(a) && !a.startsWith("--limit"));
  if (bad.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${bad.join(" / ")} —— 本入口只认 --json / --no-issues / --limit N / --help；` +
        "拼错的旗标不会生效，退 2 表示这一格什么都没读（不是「没有下一步」）\n",
    );
    return 2;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    writeStdout(
      "用法：\n" +
        "  pnpm dev:next               人读的一屏（工单在前；需求 / 缺口 / 路线是背景口径）\n" +
        "  pnpm --silent dev:next --json  机器读（code / sources / counts）\n" +
        "  pnpm dev:next --no-issues   不联网、只读仓内三处（离线时用）\n" +
        "  pnpm dev:next --limit N     每源最多列 N 条（默认 40，0 = 不限）\n" +
        "  pnpm dev:next --help\n" +
        "退码：正常读数恒 0；未知旗标 / 用法错退 2。\n",
    );
    return 0;
  }
  const json = argv.includes("--json");
  let limit = 40;
  const li = argv.indexOf("--limit");
  if (li !== -1) {
    const n = Number(argv[li + 1]);
    if (!Number.isInteger(n) || n < 0) {
      process.stderr.write(
        `${TAG} --limit 要一个 ≥0 的整数（0 = 不限），收到「${argv[li + 1]}」\n`,
      );
      return 2;
    }
    limit = n;
  }
  if (json) {
    process.env["COMFYAPP_ECHO_COMMANDS"] = "0";
  }

  const reading = buildReading({ ...io, includeIssues: !argv.includes("--no-issues") });
  if (json) {
    writeStdout(`${JSON.stringify({ code: 0, ...reading }, null, 2)}\n`);
    return 0;
  }
  for (const line of renderHuman(reading, { limit })) {
    writeStdout(`${line}\n`);
  }
  return 0;
}

/* 判「是不是直接执行」的写法与本族其余入口逐字相同（如 `ci-token-scopes.mjs` 末尾）：
 * 用真值判断而非 `!== undefined` —— `process.argv` 的类型是 `string[]`，后者会被
 * `no-unnecessary-condition` 判成恒假（ISSUE #6429 复核那一跑）。 */
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main());
}
