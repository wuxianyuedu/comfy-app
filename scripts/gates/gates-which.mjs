#!/usr/bin/env node
/**
 * gates-which.mjs —— 对着一批改动回答三件事：**该跑哪几条门禁、该跑哪份用例、该读哪一节规范**（ISSUE #2765）。
 *
 * 为什么需要它：本地默认档只跑形态档 D0（重档与「受影响用例」的执行者在平台，
 * 规范 §13.5.25），于是「不知道该跑哪条」直接等于「推上去让平台告诉我红了哪格」——
 * 一次平台往返是分钟到十几分钟。而这三个问题的答案此前分别散在：钩子文本、
 * `quality-gate.mjs` 的 `GATES`、`fixed-gate-input-faces.mjs`、以及 `AGENTS.md`
 * 那张只能人眼读的表里。
 *
 * ── 三条口径（全部沿用既有执行者，硬规则 27 第一条）─────────────────────
 *
 *   · **门禁**：本地两档 / 重档的划分取自 `readHookSteps()` + `localTierLabels()`
 *     （钩子文本是唯一出处）；「这次碰没碰某条判据的收窄面」取自
 *     `ci-incremental-gates.mjs` 的登记 + `faceTouched()`（平台 `ifModify` 与复合档
 *     逐条收窄用的是同一份 glob）；一键门禁的档名取自 `quality-gate.mjs` 导出的 `GATES`。
 *     **登记表为空**（#3586 后 `INCREMENTAL_GATES` 今日长度 = 0，实际收窄在 GA 的
 *     `pr-gate.yml` 那一侧）时，本入口不会把这一维伪装成「任何改动都可能让它们红」，
 *     而是明说「登记表为空 ⇒ 这一维今日不参与判定」（ISSUE #6066）。
 *   · **用例**：直接起 `scripts/affected-tests/affected-tests.mjs --changed-stdin --json` 那条判决链，
 *     本文件不重算 import 图、不另写筛法。
 *   · **规范**：读 `scripts/docs/doc-reading-map.mjs`（`AGENTS.md` 那张表的机器可读副本，
 *     两边由 `tests/gates-which.test.ts` 双向核对）。
 *
 * ── 边界（输出里逐条印出来，不许静默）──────────────────────────────────
 *
 *   · **在册 ≠ 出勤**：这里给的是「建议跑」，不是「已跑」——不许被读成「全套过了」。
 *   · 用例那一半判的是**静态 import 图**，运行时拼出来的路径抓不到（§13.5.8）⇒
 *     给的是**增量面**，不是全量凭证（全量是 `pnpm test` / `pnpm check:all`）。
 *   · **改动面为空 / 取不到基线 ⇒ 没有结论（退 2）**，不是「什么都不用跑」。
 *   · **改动面按「基线 + 工作区」合并算**（ISSUE #6066）：站在 master 上还没开分支、
 *     先改后 commit 是本仓的常态；`resolveChangedFiles({ includeWorkingTree: true })`
 *     让「我到底在动什么」不再被 HEAD 与基线同 sha 抹平成空集。仍然「基线同 sha +
 *     工作区也空」才退 2。
 *
 * 本入口**只读**：不跑任何门禁、不写文件、不挂进 pre-commit（这是导航面，不是判据面）。
 *
 * 用法：
 *   pnpm gates:which                      按当前分支相对基线的改动面答三问
 *   pnpm gates:which --changed <路径>…    用显式名单（改名旧侧要自己一并给出）
 *   pnpm gates:which --json               机器可读（单个 JSON 文档，含门禁/用例/规范/E2E）
 *   pnpm gates:which --help               打出这段用法
 *
 * 退出码：0 = 三问都有读数；2 = 没有结论（改动面为空 / 取不到基线 / 用例链读不到 /
 * 不认识的参数）—— 2 不是绿，也不是「没有问题」。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

import { resolveChangedFiles } from "../lib/changed-scope.mjs";
import { gateResult } from "../lib/gate.mjs";
import { matchDocReading } from "../docs/doc-reading-map.mjs";
import { FIXED_STRUCTURAL_TESTS } from "../affected-tests/fixed-structural-tests.mjs";
import { e2eSection, mapE2eSelection } from "./e2e-which.mjs";
import { collectGates, renderHookGateLines } from "./gates-which-classify.mjs";

export { collectGates };
export { classifyHeavySteps, gatesFor, scriptOf } from "./gates-which-classify.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const TAG = "[gates:which]";

/**
 * 解析参数。只认 `--changed <路径…>`、`--json`、`--help`。
 *
 * @param {string[]} argv
 * @returns {{changed: string[] | null, help: boolean, json: boolean, unknown: string[]}}
 */
export function parseArgs(argv) {
  /** @type {{changed: string[] | null, help: boolean, json: boolean, unknown: string[]}} */
  const out = { changed: null, help: false, json: false, unknown: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--help" || a === "-h") {
      out.help = true;
      continue;
    }
    if (a === "--json") {
      out.json = true;
      continue;
    }
    if (a === "--changed") {
      const list = [];
      while (i + 1 < argv.length && !String(argv[i + 1]).startsWith("--")) {
        list.push(String(argv[++i]));
      }
      out.changed = list;
      continue;
    }
    out.unknown.push(a);
  }
  return out;
}

/**
 * 起 `affected-tests.mjs` 那条判决链，读回它自己的 JSON。
 *
 * 长清单走 `--changed-stdin`（argv 有长度上限，`affected-tests.mjs` 的文件头写着这一档）；
 * 拿不到读数时**把它的 stderr 原样带回来**，不折成空清单。
 *
 * @param {string[]} changed
 * @param {{spawn?: typeof spawnSync}} [deps]
 * @returns {{ok: true, result: {mode: string, tests: string[], reasons: Record<string, string>}}
 *   | {ok: false, reason: string, stdout: string, stderr: string}}
 */
export function affectedTests(changed, deps = {}) {
  const spawn = deps.spawn ?? spawnSync;
  const res = spawn(
    process.execPath,
    ["scripts/affected-tests/affected-tests.mjs", "--changed-stdin", "--json"],
    {
      cwd: ROOT,
      encoding: "utf8",
      input: changed.join("\n"),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const stdout = String(res.stdout);
  const stderr = String(res.stderr);
  if (res.status !== 0 || stdout.trim() === "") {
    return {
      ok: false,
      reason: `affected-tests 退出码 ${res.status ?? "null"}`,
      stdout,
      stderr,
    };
  }
  try {
    return { ok: true, result: JSON.parse(stdout) };
  } catch {
    return { ok: false, reason: "affected-tests 的 stdout 不是 JSON", stdout, stderr };
  }
}

/**
 * 门禁那一节（完整版：分堆 + 一键档 + 平台 `ifModify`，前面带一行节标题）。
 *
 * @param {string[]} changed
 * @returns {{lines: string[], ok: boolean, facts: ReturnType<typeof collectGates>}}
 */
function gatesSection(changed) {
  const facts = collectGates(changed);
  const lines = [
    `${TAG} 门禁（全部转述既有执行者的登记；「在册」≠「已跑」）`,
    ...renderHookGateLines(facts),
  ];
  lines.push(
    `  · 一键门禁档（scripts/gates/quality-gate.mjs 的 GATES，共 ${facts.qualityGate.total} 档）：` +
      `${facts.qualityGate.default.join(" / ")}（按需档：${facts.qualityGate.onDemand.join(" / ")}）`,
  );
  const willRun = facts.incremental.filter((p) => p.run).map((p) => p.name);
  const willSkip = facts.incremental.filter((p) => !p.run).map((p) => p.name);
  lines.push(
    `  · 平台 ifModify 收窄（ci-incremental-gates 的 ${facts.incremental.length} 条登记）：` +
      `会跑 ${willRun.length} 条；可跳过 ${willSkip.length} 条${
        willSkip.length > 0
          ? `\n      会跑：${willRun.join(" / ") || "无"}\n      可跳过：${willSkip.join(" / ")}`
          : ""
      }`,
  );
  return { lines, ok: facts.ok, facts };
}

/**
 * 用例事实（结构化）：直接转述 affected-tests 的 JSON；取不到读数时保留原因与原文。
 *
 * @param {string[]} changed
 * @returns {{ok: true, mode: string, tests: string[], reasons: Record<string, string>,
 *   fixedStructural: number, affected: number}
 *   | {ok: false, reason: string, mode: null, tests: string[], reasons: Record<string, string>,
 *   fixedStructural: number, affected: number, stdout: string, stderr: string}}
 */
export function collectTests(changed) {
  const got = affectedTests(changed);
  if (!got.ok) {
    return {
      ok: false,
      reason: got.reason,
      mode: null,
      tests: [],
      reasons: {},
      fixedStructural: 0,
      affected: 0,
      stdout: got.stdout,
      stderr: got.stderr,
    };
  }
  const { mode, tests, reasons } = got.result;
  const fixedStructural = tests.filter((t) => FIXED_STRUCTURAL_TESTS.includes(t)).length;
  return {
    ok: true,
    mode,
    tests,
    reasons,
    fixedStructural,
    affected: tests.length - fixedStructural,
  };
}

/**
 * 用例那一节。
 *
 * @param {string[]} changed
 * @param {ReturnType<typeof collectTests>} [precomputed]
 * @returns {{lines: string[], ok: boolean, facts: ReturnType<typeof collectTests>}}
 */
function testsSection(changed, precomputed) {
  const facts = precomputed ?? collectTests(changed);
  if (!facts.ok) {
    const lines = [
      `${TAG} 用例（来自 scripts/affected-tests/affected-tests.mjs 的判决链）：⚠ 没取到读数（${facts.reason}）—— 这不是「不用跑」`,
    ];
    for (const line of `${facts.stdout}${facts.stderr}`.trim().split("\n").filter(Boolean)) {
      lines.push(`  │ ${line}`);
    }
    return { lines, ok: false, facts };
  }
  const { mode, tests, reasons, fixedStructural, affected } = facts;
  const lines = [
    `${TAG} 用例（来自 scripts/affected-tests/affected-tests.mjs 的判决链）`,
    `  · 模式 ${mode}${mode === "all" ? "（放弃收窄：固定清单全跑 + 本次变更命中，不是全量）" : "（增量面）"}` +
      ` · 共 ${tests.length} 份（固定清单 ${fixedStructural} + 受影响 ${affected}）`,
  ];
  if (typeof reasons["note"] === "string") {
    lines.push(`  · 说明：${reasons["note"]}`);
  }
  if (typeof reasons["faceSkipped"] === "string") {
    lines.push(`  · 固定清单按输入面跳过：${reasons["faceSkipped"].split(" ").join(" / ")}`);
  }
  if (typeof reasons["skipped"] === "string") {
    lines.push(`  · 已知基线红剔除：${reasons["skipped"].split(" ").join(" / ")}`);
  }
  lines.push(`  · 名单：${tests.join(" ")}`);
  return { lines, ok: true, facts };
}

/**
 * 规范事实（结构化）：直接取 doc-reading-map 的匹配结果。
 *
 * @param {string[]} changed
 * @returns {{matched: ReturnType<typeof matchDocReading>["matched"], actionOnly: ReturnType<typeof matchDocReading>["actionOnly"]}}
 */
export function collectDocs(changed) {
  const { matched, actionOnly } = matchDocReading(changed);
  return { matched, actionOnly };
}

/**
 * 规范那一节。
 *
 * @param {string[]} changed
 * @param {ReturnType<typeof collectDocs>} [precomputed]
 * @returns {string[]}
 */
function docsSection(changed, precomputed) {
  const { matched, actionOnly } = precomputed ?? collectDocs(changed);
  const lines = [
    `${TAG} 规范（AGENTS.md「强制先读规范文档的改动范围」的机器可读副本：scripts/docs/doc-reading-map.mjs）`,
  ];
  if (matched.length === 0) {
    lines.push(
      "  · 按路径一行都没命中 —— 表里没有为这批文件登记必读章节（不等于没有约定，下面那两条仍要对照）",
    );
  }
  for (const entry of matched) {
    lines.push(
      `  · ${entry.scope} → ${entry.doc} ${entry.spec}${entry.when ? `（${entry.when}）` : ""}`,
    );
  }
  if (actionOnly.length > 0) {
    lines.push(
      `  · 按**动作**判断、路径匹配不出来的（自己对照）：${actionOnly
        .map((e) => `${e.scope}（${e.when}）→ ${e.doc} ${e.spec}`)
        .join("；")}`,
    );
  }
  return lines;
}

/**
 * 取改动面：`--changed` 显式名单优先，缺省走 `resolveChangedFiles({ includeWorkingTree: true })`。
 *
 * ISSUE #6066：本仓的常态是「先改、再开分支、再提交」——站在 master 上（`HEAD` =
 * `origin/master`）时，只看「基线相对 HEAD 动了什么」的改动面就是空的。这里必须
 * 显式打开工作区，把「已跟踪的暂存/未暂存（`git diff HEAD`）+ 未跟踪（`ls-files -o`）」
 * 并入，否则用户手里的「我到底在动什么」会被抹成空集。仍然「基线同 sha + 工作区也空」
 * 才退 2（`main()` 里 `files.length === 0` 那一格）。
 *
 * ISSUE #6067 补正：#6066 正文那句「不报 2、照『改动面 = 0』往下算」在本检出**不成立**
 * ——空树时它确实退 2；真实缺口只落在「已跟踪但未提交」那一半，而那一半由
 * `workingTreeFiles()` 的 `git diff HEAD` 覆盖（`tests/changed-scope.test.ts` 钉了这族）。
 * 这一格抽成可注入函数：`resolveChangedFiles` 由调用处给假件，**钉住调用点的契约**
 * （必须带 `includeWorkingTree: true`），#6066 那半边修复从此有机器判据守着。
 *
 * @param {string[] | null} changed
 * @param {{resolveChangedFiles?: typeof resolveChangedFiles}} [deps]
 * @returns {{ok: true, files: string[], renamedFrom: string[], via: string} | {ok: false, reason: string}}
 */
export function resolveFace(changed, deps = {}) {
  const resolve = deps.resolveChangedFiles ?? resolveChangedFiles;
  if (changed !== null) {
    return {
      ok: true,
      files: changed,
      renamedFrom: [],
      via: "--changed（显式名单；改名旧侧由调用方一并给出）",
    };
  }
  return resolve({ includeWorkingTree: true });
}

/**
 * 失败时统一出口：错误信息走 stderr；`--json` 时 stdout 仍只输出单个 JSON 文档。
 *
 * @param {{json: boolean, message: string, problems: string[], details?: unknown}} input
 * @returns {2}
 */
function failWith(input) {
  process.stderr.write(`${TAG} ${input.message}\n`);
  if (input.json) {
    const gate = gateResult({
      code: 2,
      problems: input.problems,
      details: input.details ?? null,
    });
    process.stdout.write(
      `${JSON.stringify(
        {
          ...gate,
          stage: "gates:which",
          nextAction: "fix-invocation-or-baseline",
        },
        null,
        2,
      )}\n`,
    );
  }
  return 2;
}

/**
 * @param {string[]} [argv]
 * @returns {number} 退出码
 */
export function main(argv = process.argv.slice(2)) {
  const { changed, help, json, unknown } = parseArgs(argv);
  if (help) {
    process.stdout.write(
      "用法：\n" +
        "  pnpm gates:which                      按当前分支相对基线的改动面答三问\n" +
        "  pnpm gates:which --changed <路径>…    用显式名单（改名旧侧要自己一并给出）\n" +
        "  pnpm gates:which --json               机器可读（单个 JSON 文档）\n" +
        "  pnpm gates:which --help               打出这段用法\n" +
        "  （输出含 E2E 那节；详细命令见 pnpm e2e:which）\n" +
        "退出码：0 = 三问都有读数；2 = 没有结论（改动面为空 / 取不到基线 / 用例链读不到 / 不认识的参数）\n",
    );
    return 0;
  }
  if (unknown.length > 0) {
    return failWith({
      json,
      message:
        `${TAG} 不认识的参数：${unknown.join(" / ")} —— 本入口只认 --changed <路径…> / --json；` +
        "拼错的旗标不会生效，退 2 表示这次什么都没查（不是「没有问题」）",
      problems: [`不认识的参数：${unknown.join(" / ")}`],
    });
  }

  if (changed?.length === 0) {
    return failWith({
      json,
      message: `${TAG} \`--changed\` 后面没有路径 —— 这不是「改动面为空」，是没有给名单（退 2）`,
      problems: ["--changed 没有给路径名单"],
    });
  }

  /** @type {{ok: true, files: string[], renamedFrom: string[], via: string} | {ok: false, reason: string}} */
  const face = resolveFace(changed, {});
  if (!face.ok) {
    return failWith({
      json,
      message: `${TAG} 没有结论：取不到改动面（${face.reason}）——「取不到」不等于「什么都不用跑」（退 2）`,
      problems: [`取不到改动面：${face.reason}`],
    });
  }
  const files = [...new Set([...face.files, ...face.renamedFrom])]
    .map((f) => String(f).replaceAll("\\", "/"))
    .filter(Boolean);
  if (files.length === 0) {
    return failWith({
      json,
      message:
        `${TAG} 没有结论：改动面为空（${face.via}）—— 空清单不能被读成「什么都不用跑」，` +
        "先确认基线取对了（或用 `--changed` 给显式名单）（退 2）",
      problems: [`改动面为空（${face.via}）`],
      details: { via: face.via, files: [] },
    });
  }

  const gates = gatesSection(files);
  const tests = testsSection(files);
  const docsFacts = collectDocs(files);
  const e2eFacts = mapE2eSelection(files);
  const code = gates.ok && tests.ok ? 0 : 2;

  if (json) {
    const problems = [];
    if (!gates.ok) {
      problems.push("读不到 .githooks/pre-commit 的步骤行，门禁那一半没有结论");
    }
    if (!tests.facts.ok) {
      problems.push(`受影响用例链没取到读数：${tests.facts.reason}`);
    }
    const gate = gateResult({
      code,
      problems,
      details: {
        via: face.via,
        files,
        gates: gates.facts,
        tests: tests.facts,
        docs: docsFacts,
        e2e: e2eFacts,
      },
    });
    process.stdout.write(
      `${JSON.stringify(
        {
          ...gate,
          stage: "gates:which",
          via: face.via,
          files,
          gates: gates.facts,
          tests: tests.facts,
          docs: docsFacts,
          e2e: e2eFacts,
          nextAction: code === 0 ? "run-verify-changed" : "resolve-missing-context",
        },
        null,
        2,
      )}\n`,
    );
    return code;
  }

  process.stdout.write(`${TAG} 改动面：${files.length} 个路径（${face.via}）\n`);
  const docs = docsSection(files, docsFacts);
  const e2e = e2eSection(files, e2eFacts);
  for (const line of [...gates.lines, ...tests.lines, ...docs, ...e2e]) {
    process.stdout.write(`${line}\n`);
  }
  process.stdout.write(
    `${TAG} 边界：这里给的是**建议跑**，不是「已跑」——本地默认档只有 D0，` +
      "重档与「受影响用例」的执行者在平台（§13.5.25），别把这份清单读成「全套过了」。\n" +
      `${TAG} 边界：用例那一半判的是**静态 import 图**，运行时拼出来的路径抓不到（§13.5.8）` +
      "⇒ 给的是增量面，不是全量凭证（全量 = `pnpm test` / `pnpm check:all`）。\n",
  );
  return code;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main());
}
