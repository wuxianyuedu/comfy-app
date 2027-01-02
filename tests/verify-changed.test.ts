/**
 * `pnpm verify:changed` 的契约判据（本地可信增量校验入口）。
 *
 * 另有⑦ 墙钟预算旋钮：文件头承诺 `COMFY_VERIFY_BUDGET_MS` 可调，实现此前从未读它、
 * 每处 `timeoutMs` 硬编码 180s ⇒ 大改动面按注释设 600s 也无效。现在预算在入口解析一次
 * 并逐档传入；非法值退 2 不静默按缺省办。
 *
 * 判五件：① 参数面（认识的旗标 / 非法值退 2，不静默降级）；② lint 旗标取自
 * `package.json` 的 `lint:oxlint`（不抄第二份判决配置）；③ 空改动面与未知旗标都退 2
 * —— 「没判」不许长得像「绿」；④ 文档面那一档：改动面命中 `docs/**` / `AGENTS.md` /
 * `README.md` 这几份时就真的跑 `doc:check`，它红了这一档就非 0（不许「源码档全绿、
 * 文档档没跑」而合计退 0）；⑤ 权威源面：`doc:check` 从源码 / 配置现读的那几份
 * （`scripts/docs/doc-check-face.mjs` 的 `DOC_SOURCE_FACE`）改了也要跑那一档 ——
 * 只改 `src/server/db/schema-*.ts` 就能把 `doc:check` 判红，面里没有它等于留一个
 * 「本地绿、提交被拦」的口；⑥ ⑥ format 档的显式名单面：`--changed <名单>` 时
 * format 档**不跳过**，按点名面真判（`check-format.cjs --files <名单…>`）——
 * 早先那一档被静默记成 `code: 0`，脏文件本地绿、到平台才红。
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { createRequire } from "node:module";

import { isRecord } from "~/lib/is-record";
import { lintArgvOf } from "../scripts/gates/recompute-lint.mjs";
import { DOC_SOURCE_FACE } from "../scripts/docs/doc-check-face.mjs";
import { faceMatches } from "../scripts/gates/fixed-gate-input-faces.mjs";
import {
  DOC_LINES_FACE,
  docLinesFaceHits,
  docFaceHits,
  faceHits,
  lintFlagsOf,
  mergeCodes,
  parseArgs,
  runDocLines,
  runDocReadingTable,
  runDocReferences,
  runFormat,
  runTypecheck,
  resolveStepBudgetMs,
  sourceTargetsOf,
  STEP_BUDGET_DEFAULT_MS,
} from "../scripts/devtools/verify-changed.mjs";
import { createDocGateProbe } from "./helpers/probe-worktree.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENTRY = path.join(ROOT, "scripts", "devtools", "verify-changed.mjs");

/**
 * 改文档的探针落在这棵一次性克隆里（`tests/helpers/probe-worktree.ts`）：判据要跑在
 * 「文档被改红」的那棵树上，而真实工作树一次都不许被写（探针隔离的口径见 tests/helpers/probe-worktree.ts）。文件级一棵，跑完
 * `afterAll` 注销。
 */
const PROBE = createDocGateProbe(ROOT);

afterAll(() => {
  PROBE.dispose();
});

/** 被跟踪路径的全集（`git ls-files`，本地事实、不走网络）—— 面模式的在盘断言用它。 */
function trackedPaths(): Array<string> {
  const r = spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
  return r.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** 某个面模式有没有命中仓库里的现存路径。 */
function pathExistsByPattern(pattern: string, tracked: Array<string>): boolean {
  return tracked.some((file) => faceMatches(file, pattern));
}

/** `package.json` 里的某条 script 原文（读不到就当空串，判据照旧会红）。 */
function scriptOf(pkg: unknown, key: string): string {
  const scripts = isRecord(pkg) && isRecord(pkg["scripts"]) ? pkg["scripts"] : {};
  const value = scripts[key];
  return typeof value === "string" ? value : "";
}

describe("参数面", () => {
  it("认识的旗标各归各位；--changed 收一串路径", () => {
    const a = parseArgs(["--changed", "a.ts", "b.ts", "--workers", "2", "--no-tests", "--json"]);
    expect(a.changed).toEqual(["a.ts", "b.ts"]);
    expect(a.workers).toBe(2);
    expect(a.noTests).toBe(true);
    expect(a.json).toBe(true);
    expect(a.unknown).toEqual([]);
  });

  it("--workers 的非法值落 unknown（不静默按 1 办）", () => {
    for (const bad of ["0", "-1", "abc", "2.5"]) {
      const a = parseArgs(["--workers", bad]);
      expect(a.workers, `--workers ${bad}`).toBeNull();
      expect(a.unknown).toContain("--workers");
    }
  });

  it("拼错的旗标进 unknown", () => {
    expect(parseArgs(["--worker", "2"]).unknown).toEqual(["--worker", "2"]);
  });
});

describe("lint 旗标只取 package.json 那一份", () => {
  it("从 lint:oxlint 的 argv 剥出旗标，扫描目标一律不带", () => {
    const argv = lintArgvOf("lint:oxlint");
    expect(argv.ok).toBe(true);
    const { flags } = lintFlagsOf(argv.ok ? argv.argv : []);
    expect(flags).toContain("--type-aware");
    expect(flags).toContain("--deny-warnings");
    expect(flags).toContain("--config");
    expect(flags).toContain("oxlint.parity.config.mjs");
    // 目标不是旗标：原 argv 里那些目录名不该混进来
    expect(flags).not.toContain("src");
    expect(flags).not.toContain("tests");
  });

  it("package.json 的 lint:oxlint 仍带 --deny-warnings（零警告门槛依赖它）", () => {
    const pkg: unknown = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const script = scriptOf(pkg, "lint:oxlint");
    expect(script).toContain("--deny-warnings");
    expect(script).toContain("--type-aware");
  });
});

describe("改动面 → lint 目标", () => {
  it("只留源码扩展名，且要求文件在盘上", () => {
    const files = ["src/a.ts", "docs/x.md", "scripts/b.mjs", "src/gone.tsx", "package.json"];
    const targets = sourceTargetsOf(files, (rel) => rel !== "src/gone.tsx");
    expect(targets).toEqual(["src/a.ts", "scripts/b.mjs"]);
  });
});

describe("三态合码：没跑起来压红、红压绿", () => {
  it("2 > 1 > 0", () => {
    expect(mergeCodes([0, 0])).toBe(0);
    expect(mergeCodes([0, 1])).toBe(1);
    expect(mergeCodes([1, 2])).toBe(2);
    expect(mergeCodes([0, 2, 1])).toBe(2);
  });
});

describe("空改动面与未知旗标都退 2（不冒充绿）", () => {
  it("--changed 后面空清单 ⇒ 退 2 并说清改动面为空", () => {
    const r = spawnSync(process.execPath, [ENTRY, "--changed"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("改动面为空");
  });

  it("不认识的旗标 ⇒ 退 2 并点名，一条档都不跑", () => {
    const r = spawnSync(process.execPath, [ENTRY, "--nope"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("--nope");
  });

  it("--help ⇒ 退 0 并打出用法", () => {
    const r = spawnSync(process.execPath, [ENTRY, "--help"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("verify:changed");
  });
});

describe("文档档：改动面命中文档面就跑 doc:check", () => {
  it("面判定：文档面命中、与判据无关的源码不命中", () => {
    expect(faceHits(["docs/standards/13-提交与-code-review.md"])).toBe(true);
    expect(faceHits(["README.md"])).toBe(true);
    expect(faceHits(["AGENTS.md"])).toBe(true);
    expect(faceHits(["docs/reference-facts.md"])).toBe(true);
    expect(faceHits(["src/lib/foo.ts"])).toBe(false);
    expect(faceHits(["scripts/devtools/verify-changed.mjs"])).toBe(false);
  });

  it("没碰文档面 ⇒ 按面跳过（不冒充判过）", () => {
    const r = runDocReferences(["src/lib/foo.ts"], PROBE.dir);
    expect(r.code).toBe(0);
    expect(r.detail).toContain("按面未触及");
  });

  it("文档面干净 ⇒ doc:check 退 0", () => {
    const r = runDocReferences(["docs/guides/DEV-QUERIES.md"], PROBE.dir);
    expect(r.code, r.tail).toBe(0);
    expect(r.detail).toContain("doc:check");
  });

  it("新增一份未登记的规范文档（doc:check 必红）⇒ 这一档非 0、尾巴里点名该文件", () => {
    /* 范围守卫（SCOPED_DOCS / 豁免名单）是 doc:check 自己的判据，写一份新规范文档
     * 就会被它点名 —— 用它当「文档改动把判据弄红」的现场，比造一个裸值稳（裸值要
     * 猜正则）。 */
    const rel = "docs/standards/99-verify-changed-probe.md";
    writeFileSync(path.join(PROBE.dir, rel), "# 探针文档\n", "utf8");
    try {
      const r = runDocReferences([rel], PROBE.dir);
      expect(r.code).not.toBe(0);
      expect(r.tail).toContain("99-verify-changed-probe.md");
    } finally {
      rmSync(path.join(PROBE.dir, rel), { force: true });
    }
  });

  it("手改 AGENTS.md 那张改动范围表 ⇒ doc-table 档退 1", () => {
    const agents = path.join(PROBE.dir, "AGENTS.md");
    const original = readFileSync(agents, "utf8");
    writeFileSync(agents, original.replace("| UI/逻辑分离", "| UI/逻辑分离 手改"), "utf8");
    try {
      const r = runDocReadingTable(["AGENTS.md"], PROBE.dir);
      expect(r.code).toBe(1);
      expect(r.tail).toContain("不一致");
    } finally {
      writeFileSync(agents, original, "utf8");
    }
  });

  it("没碰那张表及其数据源 ⇒ doc-table 档按面跳过", () => {
    const r = runDocReadingTable(["docs/guides/DEV-QUERIES.md"], PROBE.dir);
    expect(r.code).toBe(0);
    expect(r.detail).toContain("按面未触及");
  });

  it("doc-lines 档：面收预算适用面（docs/standards/** + docs/product/**）", () => {
    expect(DOC_LINES_FACE).toContain("docs/standards/**");
    expect(DOC_LINES_FACE).toContain("docs/product/**");
    expect(docLinesFaceHits(["docs/standards/README.md"])).toBe(true);
    expect(docLinesFaceHits(["docs/product/README.md"])).toBe(true);
    expect(docLinesFaceHits(["docs/guides/DEV-QUERIES.md"])).toBe(false);
    expect(docLinesFaceHits(["src/lib/foo.ts"])).toBe(false);
  });

  it("没碰规范正文 ⇒ doc-lines 档按面跳过（不冒充判过）", () => {
    const r = runDocLines(["src/lib/foo.ts"], PROBE.dir);
    expect(r.code).toBe(0);
    expect(r.detail).toContain("按面未触及");
  });

  it("规范正文干净 ⇒ doc-lines --check 退 0", () => {
    const r = runDocLines(["docs/standards/README.md"], PROBE.dir);
    expect(r.code, r.tail).toBe(0);
    expect(r.detail).toContain("doc:lines");
  });

  it("新增 1001 行规范文档（--check 必红）⇒ 这一档退 1、尾巴里点名该文件", () => {
    const rel = "docs/standards/99-doc-lines-probe.md";
    writeFileSync(path.join(PROBE.dir, rel), "y\n".repeat(1001), "utf8");
    try {
      const r = runDocLines([rel], PROBE.dir);
      expect(r.code).toBe(1);
      expect(r.tail).toContain("99-doc-lines-probe.md");
    } finally {
      rmSync(path.join(PROBE.dir, rel), { force: true });
    }
  });

  it("main 里两档都接上了（各自一条独立语句，不是注释里的字面量）", () => {
    const src = readFileSync(ENTRY, "utf8");
    expect(src).toMatch(/^\s*push\("docs", runDocReferences\(files, ROOT, budgetMs\)\);$/m);
    expect(src).toMatch(/^\s*push\("doc-lines", runDocLines\(files, ROOT, budgetMs\)\);$/m);
    expect(src).toMatch(/^\s*push\("doc-table", runDocReadingTable\(files, ROOT, budgetMs\)\);$/m);
  });
});

describe("权威源面：改了 doc:check 现读的源码 / 配置也要跑那一档", () => {
  it("权威源面登记了 doc:check 真正现读的那几份（清单是声明式的，名字对得上 FACTS）", () => {
    for (const one of [
      "src-tauri/tauri.conf.json",
      "scripts/app-port.mjs",
      "src/lib/endpoints.ts",
      "tools/scripts/start-shadcn-registry.ps1",
      ".env.example",
      "docs/product/feature-catalog.md",
      "src/lib/media/output-layout.ts",
      "src/lib/media/output-paths.ts",
      "src/server/db/schema*.ts",
      ".gitignore",
      "scripts/**",
    ]) {
      expect(DOC_SOURCE_FACE, `权威源面里缺 ${one}`).toContain(one);
    }
  });

  it("权威源面每条都至少命中一个被跟踪路径（写错 / 改名后没跟着改的面当场暴露）", () => {
    const tracked = trackedPaths();
    const dead = DOC_SOURCE_FACE.filter((pattern) => !pathExistsByPattern(pattern, tracked));
    expect(
      dead,
      "这些面在仓库里一个路径都不匹配 —— 它们永远不会命中，等于权威源那一侧从来没进过面",
    ).toEqual([]);
  });

  it("面判定：权威源改动命中、与 doc:check 无关的源码不命中", () => {
    expect(docFaceHits(["src/server/db/schema-workshop.ts"])).toBe(true);
    expect(docFaceHits(["src-tauri/tauri.conf.json"])).toBe(true);
    expect(docFaceHits([".gitignore"])).toBe(true);
    expect(docFaceHits(["scripts/README.md"])).toBe(true);
    expect(docFaceHits(["docs/standards/13-提交与-code-review.md"])).toBe(true);
    expect(docFaceHits(["src/lib/foo.ts"])).toBe(false);
    expect(docFaceHits(["src/components/studio/AgentPanel.tsx"])).toBe(false);
  });

  it("没碰权威源面 ⇒ 按面跳过（不冒充判过）", () => {
    const r = runDocReferences(["src/lib/foo.ts"], PROBE.dir);
    expect(r.code).toBe(0);
    expect(r.detail).toContain("按面未触及");
  });

  it("给 schema 加一张表（doc:check 必红）⇒ docs 档真的跑起来、非 0", () => {
    /* 表计数（db.tables.count / db.tables.business.count）从 schema 现数，加一张表就让
     * 文档里那两个数字对不上 —— 用它当「只改权威源就把判据弄红」的现场。 */
    const rel = "src/server/db/schema-workshop.ts";
    const abs = path.join(PROBE.dir, rel);
    const original = readFileSync(abs, "utf8");
    writeFileSync(
      abs,
      `${original}\nexport const verifyChangedProbe = sqliteTable("verifyChangedProbe", {});\n`,
      "utf8",
    );
    try {
      const r = runDocReferences([rel], PROBE.dir);
      expect(r.code).not.toBe(0);
      expect(r.tail).toContain("db.tables.count");
    } finally {
      writeFileSync(abs, original, "utf8");
    }
  });
});

/**
 * format 档的显式名单面（`--changed <名单>`）：面就是那份名单，**不再静默跳过**。
 *
 * 现场（ISSUE 8078）：早先 `--changed <名单>` 时 format 档推入
 * `{ code: 0, detail: "…不跑 format… —— 跳过" }`，仍以 0 计入合计、整体退 0，
 * 读起来像「format 过了」；脏文件本地绿、到平台 `oxfmt` 才红 —— 与三态纪律
 * 「没跑 ≠ 绿」相悖。现在这一档换发 `check-format.cjs --files <名单…>`。
 */
describe("format 档的显式名单面（不再静默跳过）", () => {
  /** 探针克隆里 oxfmt 的入口（克隆里没有 node_modules，借真实仓那一份）。 */
  const OXFMT_ENTRY = path.join(
    path.dirname(createRequire(path.join(ROOT, "noop.js")).resolve("oxfmt/package.json")),
    "bin",
    "oxfmt",
  );
  const FORMAT_ENV = { ...process.env, COMFYAPP_OXFMT_ENTRY: OXFMT_ENTRY };

  it("点名面里有未过格式的文件 ⇒ format 档非 0 且点名该文件（不读成绿）", () => {
    const rel = "src/lib/verify-changed-format-probe.ts";
    const abs = path.join(PROBE.dir, rel);
    writeFileSync(abs, "export const PROBE={a:1,\n\n\n  b:2};\n", "utf8");
    try {
      const r = runFormat([rel], PROBE.dir, FORMAT_ENV);
      expect(r.code, r.tail).toBe(1);
      expect(r.tail).toContain("verify-changed-format-probe.ts");
    } finally {
      rmSync(abs, { force: true });
    }
  });

  it("点名面干净 ⇒ format 档退 0（负控：不是「点名就红」）", () => {
    const rel = "src/lib/verify-changed-format-ok.ts";
    const abs = path.join(PROBE.dir, rel);
    writeFileSync(abs, "export const PROBE = { a: 1, b: 2 };\n", "utf8");
    try {
      const r = runFormat([rel], PROBE.dir, FORMAT_ENV);
      expect(r.code, r.tail).toBe(0);
    } finally {
      rmSync(abs, { force: true });
    }
  });

  it("显式名单档不再「跳过」：main 里 format 那一档只有一处抛面，静默跳过的字面量已删", () => {
    const src = readFileSync(ENTRY, "utf8");
    expect(src).not.toContain("显式名单档不跑 format");
    expect(src).toMatch(
      /^\s*push\("format", runFormat\(args\.changed \?\? undefined, ROOT, undefined, budgetMs\)\);$/m,
    );
  });

  it("--help 说清显式名单的覆盖范围（format 档按点名面判，不再跳过）", () => {
    const r = spawnSync(process.execPath, [ENTRY, "--help"], { cwd: ROOT, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("--files");
    expect(r.stdout).toContain("不再跳过");
  });
});

/**
 * typecheck 档的环境前置：干净检出 / 沙箱没有 `.env` 时，`src/env.js` 会在
 * `MissingEnvFileError` 上直接抛；typecheck 本身不看 `.env` 的取值，应注入
 * `SKIP_ENV_VALIDATION=1` 让这一档得到真正的类型结论，而不是把环境前置报成红。
 */
describe("typecheck 档：无 .env 的检出不因环境前置判红", () => {
  it("夹具无 .env 且未设 SKIP_ENV_VALIDATION 会失败；runTypecheck 注入后通过", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "verify-typecheck-env-"));
    const NL = String.fromCharCode(10);
    try {
      const pkg = { private: true, scripts: { typecheck: "node check-env.mjs" } };
      const pkgText = JSON.stringify(pkg, null, 2) + NL;
      writeFileSync(path.join(dir, "package.json"), pkgText, "utf8");
      const lines = [
        'if (process.env.SKIP_ENV_VALIDATION !== "1") {',
        '  const err = new Error("缺少 .env 环境配置文件，应用无法启动。");',
        '  err.name = "MissingEnvFileError";',
        "  throw err;",
        "}",
        'console.log("typecheck ok");',
      ];
      const checkEnvText = lines.join(NL) + NL;
      writeFileSync(path.join(dir, "check-env.mjs"), checkEnvText, "utf8");
      expect(existsSync(path.join(dir, ".env"))).toBe(false);
      /* 负控：同一份夹具在未设 SKIP_ENV_VALIDATION 时确实会抛（复现该缺陷的现场）。 */
      const direct = spawnSync(process.execPath, ["check-env.mjs"], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, SKIP_ENV_VALIDATION: "" },
      });
      expect(direct.status).not.toBe(0);
      expect(direct.stderr).toContain("MissingEnvFileError");

      const r = runTypecheck(60_000, dir);
      expect(r.code, r.tail).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * 墙钟预算旋钮 `COMFY_VERIFY_BUDGET_MS`：文件头承诺「每档都带自己的墙钟
 * 预算（默认 180s，`COMFY_VERIFY_BUDGET_MS` 可调）」，而实现此前从未读过这个变量、
 * 把 180s 硬编码进每一处 `timeoutMs` ⇒ 大改动面按注释设 600s 也无效，仍会在 180s
 * 到点按「没跑起来」退 2。
 *
 * 这一组钉四件：解析口径、入口非法值退 2（不静默回落）、预算真的传到 `timeoutMs`、
 * 每一处 `timeoutMs` 都接预算（不再有硬编码常量）。
 */
describe("墙钟预算旋钮 COMFY_VERIFY_BUDGET_MS 真的被读到", () => {
  const STEPS = path.join(ROOT, "scripts", "devtools", "verify-changed-steps.mjs");

  it("未设 / 空串 ⇒ 缺省 180s；正整数 ⇒ 原值；非法值 ⇒ null（不悄悄退回缺省）", () => {
    expect(STEP_BUDGET_DEFAULT_MS).toBe(180_000);
    expect(resolveStepBudgetMs(undefined)).toBe(180_000);
    expect(resolveStepBudgetMs("")).toBe(180_000);
    expect(resolveStepBudgetMs("   ")).toBe(180_000);
    expect(resolveStepBudgetMs("600000")).toBe(600_000);
    expect(resolveStepBudgetMs(" 1 ")).toBe(1);
    for (const bad of ["0", "-1", "abc", "2.5", "300ms", "Infinity", "NaN"]) {
      expect(resolveStepBudgetMs(bad), `COMFY_VERIFY_BUDGET_MS=${bad}`).toBeNull();
    }
  });

  it("入口：非法预算 ⇒ 退 2 并点名该变量，一档都不跑（不按缺省 180s 悄悄办）", () => {
    const r = spawnSync(process.execPath, [ENTRY, "--changed", "a.ts"], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, COMFY_VERIFY_BUDGET_MS: "300ms" },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("COMFY_VERIFY_BUDGET_MS");
    expect(r.stderr).toContain("300ms");
    expect(r.stdout).not.toContain("verify:changed · format");
  });

  it("预算真的传到 timeoutMs：1ms 的预算把一档判成「没跑起来」（退码 2，不是绿）", () => {
    const r = runDocReferences(["docs/guides/DEV-QUERIES.md"], PROBE.dir, 1);
    expect(r.code).toBe(2);
  });

  it("逐档执行器的每一处 timeoutMs 都接预算（不再硬编码 180s 常量）", () => {
    const src = readFileSync(STEPS, "utf8");
    const budgeted = src.match(/timeoutMs: budgetMs,/g) ?? [];
    expect(budgeted.length, "接预算的 timeoutMs 处数").toBe(7);
    expect(src).not.toMatch(/timeoutMs: STEP_BUDGET_DEFAULT_MS/);
    expect(src).not.toMatch(/const STEP_BUDGET_MS/);
  });

  it("main 里七档都拿到同一个 budgetMs（入口解析一次，不在档内各读一次 env）", () => {
    const src = readFileSync(ENTRY, "utf8");
    for (const call of [
      /\(args\.changed \?\? undefined, ROOT, undefined, budgetMs\)/,
      /\(files, ROOT, budgetMs\)/,
      /\(sourceTargetsOf\(files\), budgetMs\)/,
      /\(budgetMs\)/,
      /\(files, workers, budgetMs\)/,
    ]) {
      expect(src, `main 里少了 ${String(call)}`).toMatch(call);
    }
    expect(src.match(/process\.env\[BUDGET_ENV\]/g) ?? [], "env 只读一次").toHaveLength(1);
  });
});
