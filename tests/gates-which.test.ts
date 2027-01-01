/**
 * `pnpm gates:which` —— 按改动面回答「该跑哪几条门禁 / 哪份用例 / 该读哪一节规范」（ISSUE #2765）。它治的是「不知道该跑哪条 ⇒ 推上去让平台告诉我红了哪格」，故判据全钉在**读数从哪来**：分档只认钩子文本
 * （`readHookSteps` / `localTierLabels`）与 `ci-incremental-gates` 的收窄登记；用例那半直起 `affected-tests.mjs` 的判决链，取不到读数时**原样带回落差**，不折成空清单（空清单在下游是「什么都不用跑」）。
 * 空改动面 / 取不到基线 / 不认识的旗标 ⇒ 退 2（= 没有结论），不是「没有问题」；`AGENTS.md` 那张人读表与 `scripts/docs/doc-reading-map.mjs` 双向对账，改一边忘另一边当场红。
 * ISSUE #6066 追加：改动面按「基线 + 工作区」合并算（本仓常态是先改再开分支，HEAD==基线时工作区那半不能被抹掉）；「收窄面登记表为空」与「登记表有项、本次没碰到」在渲染层分开说，不再共用同一句话。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { DOC_READING_MAP, matchDocReading } from "../scripts/docs/doc-reading-map.mjs";
import { isRecord, isUnknownArray } from "~/lib/is-record";
import {
  affectedTests,
  classifyHeavySteps,
  gatesFor,
  parseArgs,
  resolveFace,
  scriptOf,
} from "../scripts/gates/gates-which.mjs";
import { summarizeTestsByDir } from "../scripts/gates/gates-which-render.mjs";
import { INCREMENTAL_GATES } from "../scripts/ci/ci-incremental-gates.mjs";

const SCRIPT = join(process.cwd(), "scripts", "gates", "gates-which.mjs");
const AGENTS = join(process.cwd(), "AGENTS.md");

/** 拆开 stdout / stderr 的 CLI 读数（`--json` 契约只认 stdout 是单个 JSON 文档）。 */
function runSplit(args: Array<string> = []) {
  const child = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 120_000,
  });
  return {
    code: child.status ?? 1,
    stdout: String(child.stdout),
    stderr: String(child.stderr),
  };
}

/** 一次 CLI 的读数形状。 */
function run(args: Array<string> = []) {
  try {
    const output = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
    });
    return { code: 0, output };
  } catch (error) {
    /* 失败形状用运行时守卫取字段，不走 `as` 断言（B5 清账）。 */
    const e: { status?: unknown; stderr?: unknown; stdout?: unknown } =
      typeof error === "object" && error !== null ? error : {};
    return {
      code: typeof e.status === "number" ? e.status : 1,
      output: `${typeof e.stdout === "string" ? e.stdout : ""}${
        typeof e.stderr === "string" ? e.stderr : ""
      }`,
    };
  }
}

describe("gates:which —— 参数解析", () => {
  test("`--changed a b` 收成显式名单", () => {
    expect(parseArgs(["--changed", "a.ts", "b/c.ts"])).toEqual({
      changed: ["a.ts", "b/c.ts"],
      help: false,
      unknown: [],
      fullList: false,
      json: false,
    });
  });

  test("名单在下一个旗标处截断（旗标不被吞进路径）", () => {
    expect(parseArgs(["--changed", "a.ts", "--help"])).toEqual({
      changed: ["a.ts"],
      help: true,
      unknown: [],
      fullList: false,
      json: false,
    });
  });

  test("`--json` 单独识别（与文本模式互不串台）", () => {
    expect(parseArgs(["--changed", "a.ts", "--json"])).toEqual({
      changed: ["a.ts"],
      help: false,
      unknown: [],
      fullList: false,
      json: true,
    });
  });

  test("输出形态旗标：`--full-list` / `--json` 各收成一枚开关，且不进未知参数", () => {
    const got = parseArgs(["--changed", "a.ts", "--full-list", "--json"]);
    expect(got.fullList).toBe(true);
    expect(got.json).toBe(true);
    expect(got.unknown).toEqual([]);
    expect(got.changed).toEqual(["a.ts"]);
  });

  test("`--help` 与 `-h` 同义；不认识的参数单列", () => {
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(parseArgs(["--bogus", "x"]).unknown).toEqual(["--bogus", "x"]);
  });

  test("裸 `--changed` ⇒ 空名单（调用方据此退 2，不许读成「改动面为空」）", () => {
    expect(parseArgs(["--changed"]).changed).toEqual([]);
  });
});

describe("gates:which —— 用例清单的目录聚合（默认摘要那一半）", () => {
  test("按目录计数、降序排；`tests/` 归一个桶、其余取前三级目录", () => {
    const got = summarizeTestsByDir(
      [
        "src/components/studio/a.test.tsx",
        "src/components/studio/b.test.tsx",
        "src/components/workshop/c.test.tsx",
        "src/server/api/routers/x.test.ts",
        "src/server/api/routers/y.test.ts",
        "src/server/api/routers/z.test.ts",
        "tests/foo.test.ts",
        "tests/bar.test.ts",
      ],
      2,
    );
    expect(got.total).toBe(8);
    expect(got.buckets).toEqual([
      { dir: "src/server/api", count: 3 },
      { dir: "src/components/studio", count: 2 },
    ]);
    /* Top N 之外的桶只报「还剩几个目录 / 共几份」，不逐条铺开。 */
    expect(got.restDirs).toBe(2);
    expect(got.rest).toBe(3);
  });

  test("空清单与单桶都不炸（total 0 / 无「其余」那一行）", () => {
    expect(summarizeTestsByDir([])).toEqual({ buckets: [], rest: 0, restDirs: 0, total: 0 });
    const single = summarizeTestsByDir(["tests/a.test.ts", "tests/b.test.ts"]);
    expect(single.buckets).toEqual([{ dir: "tests", count: 2 }]);
    expect(single.restDirs).toBe(0);
  });
});

describe("gates:which —— 认得出钩子步骤跑的是哪份脚本", () => {
  test("认 `scripts/*.mjs` / `scripts/*.cjs`（含 Windows 反斜杠）", () => {
    expect(scriptOf(["node", "scripts/affected-tests/affected-tests.mjs", "--json"])).toBe(
      "scripts/affected-tests/affected-tests.mjs",
    );
    expect(scriptOf(["node", String.raw`G:\repo\scripts\gates\check-format.cjs`, "--staged"])).toBe(
      "scripts/gates/check-format.cjs",
    );
  });

  test("认不出（`tsc` / 组合入口）⇒ null，按「没有可收窄的面」处理", () => {
    expect(scriptOf(["pnpm", "exec", "tsc", "--noEmit"])).toBeNull();
    expect(scriptOf([])).toBeNull();
  });
});

describe("gates:which —— 门禁分堆（分档与收窄面都转述既有登记）", () => {
  const steps = [
    { label: "分支守卫", argv: ["node", "scripts/gates/check-branch-guard.cjs"] },
    {
      /* 收窄面由下面 `deps.faceFor` 的**夹具表**给：#3586 后真仓 INCREMENTAL_GATES
       * 暂空，但 hit / skippable / noFace 三堆的分堆机制仍要各自有正/负控 ——
       * 把机制用例绑在真表内容上，表一空这段判据就没人测了。 */
      label: "样本收窄判据",
      argv: ["node", "scripts/docs/render-doc-placeholders.cjs"],
    },
    { label: "类型检查", argv: ["pnpm", "exec", "tsc", "--noEmit"] },
  ];
  const deps = {
    readSteps: () => steps,
    tierLabels: () => new Set(["分支守卫"]),
    faceFor: (script: string) =>
      script === "scripts/docs/render-doc-placeholders.cjs" ? { globs: ["docs/**"] } : null,
  };

  test("碰到收窄面 ⇒ hit；没碰到 ⇒ skippable；没有登记 ⇒ noFace", () => {
    const cls = classifyHeavySteps(["docs/README.md"], deps);
    expect(cls.localTier).toBe(1);
    expect(cls.totalSteps).toBe(3);
    expect(cls.heavy).toBe(2);
    expect(cls.hit.map((x) => x.label)).toEqual(["样本收窄判据"]);
    expect(cls.skippable).toEqual([]);
    expect(cls.noFace.map((x) => x.label)).toEqual(["类型检查"]);

    const skipped = classifyHeavySteps(["src/lib/x.ts"], deps);
    expect(skipped.hit).toEqual([]);
    expect(skipped.skippable.map((x) => x.label)).toEqual(["样本收窄判据"]);
  });

  test("空改动面 ⇒ 当成「不知道」照跑（不读成「没改」）", () => {
    /* 这条与 `faceTouched()` 的语义同源：把空清单读成「没改」会让整批收窄判据静默消失，
     * 而本入口的输出里「可跳过」是要被读成「不用跑」的。 */
    const cls = classifyHeavySteps([], deps);
    expect(cls.hit.map((x) => x.label)).toEqual(["样本收窄判据"]);
    expect(cls.skippable).toEqual([]);
  });

  test("读不到钩子步骤 ⇒ totalSteps 0（调用方据此落「没有结论」）", () => {
    const cls = classifyHeavySteps(["src/lib/x.ts"], {
      readSteps: () => [],
      tierLabels: () => new Set(),
    });
    expect(cls.totalSteps).toBe(0);
    expect(cls.heavy).toBe(0);
  });

  test("registrySize 转述 INCREMENTAL_GATES 长度，且可被注入（ISSUE #6066）", () => {
    /* 缺省从真仓读（机制不另立第二套读数）。 */
    expect(classifyHeavySteps(["src/lib/x.ts"], deps).registrySize).toBe(INCREMENTAL_GATES.length);
    /* 注入覆盖：渲染层据它区分「登记表空」与「登记表有项、本次没碰到」。 */
    expect(classifyHeavySteps(["src/lib/x.ts"], { ...deps, registrySize: 0 }).registrySize).toBe(0);
    expect(classifyHeavySteps(["src/lib/x.ts"], { ...deps, registrySize: 3 }).registrySize).toBe(3);
  });
});

describe("gates:which —— 收窄面登记表为空 vs 有项（ISSUE #6066 渲染层两分支）", () => {
  /* 夹具：两步都挂在同一份假登记表上。`registrySize: 0` 时「没有收窄面」这一堆
   * 被渲染层换话——不能再说成「任何改动都可能让它们红」（那是登记表**有项**时
   * 才成立的结论）；表一空，这一维今日就不参与判定（#3586 后收窄在 GA 的
   * `pr-gate.yml` 那一侧）。 */
  const steps = [
    { label: "步骤甲", argv: ["node", "scripts/gates/check-format.cjs"] },
    { label: "步骤乙", argv: ["pnpm", "exec", "tsc", "--noEmit"] },
  ];
  const base = {
    readSteps: () => steps,
    tierLabels: (): Set<string> => new Set(),
    faceFor: () => null,
  };

  test("登记表为空 ⇒ 明说「登记表为空 + 收窄在 GA 侧」，不出「任何改动都可能红」那行", () => {
    const got0 = gatesFor(["src/lib/x.ts"], { ...base, registrySize: 0 });
    const lines = got0.lines;
    const joined = lines.join("\n");
    expect(joined).toContain("收窄面登记表今日为空");
    expect(joined).toContain("pr-gate.yml");
    /* 旧那句以「没有收窄面、」开头的误导行不再出现（新行里出现「任何改动…」是把
     * 它**判**成错读的那半句，不算回潮）。 */
    expect(joined).not.toContain("没有收窄面、任何改动都可能让它们红");
    expect(joined).not.toContain("本次碰到收窄面、会跑：");
  });

  test("登记表有项但本次全没碰到 ⇒ 保留「本次 0 条 / 任何改动都可能红」两行（既有口径不回退）", () => {
    const got1 = gatesFor(["src/lib/x.ts"], { ...base, registrySize: 1 });
    const lines = got1.lines;
    const joined = lines.join("\n");
    expect(joined).toContain("本次碰到收窄面、会跑：0 条");
    expect(joined).toContain("没有收窄面、任何改动都可能让它们红");
    expect(joined).not.toContain("登记表今日为空");
  });

  test("登记表有项且本次命中 ⇒ 「会跑 N 条」逐条列出，不出「任何改动都可能红」那行", () => {
    const cls = {
      localTier: 0,
      totalSteps: 2,
      heavy: 2,
      hit: [{ label: "步骤甲", script: "scripts/gates/check-format.cjs" }],
      skippable: [],
      noFace: [{ label: "步骤乙", script: null }],
      registrySize: 2,
    };
    const got2 = gatesFor(["scripts/gates/check-format.cjs"], {
      readSteps: () => steps,
      tierLabels: () => new Set(),
      faceFor: () => null,
      classify: () => cls,
    });
    const joined = got2.lines.join("\n");
    expect(joined).toContain("本次碰到收窄面、会跑：1 条");
    expect(joined).toContain("步骤甲（scripts/gates/check-format.cjs）");
    /* 命中面存在时「任何改动都可能红」那行仍出（步骤乙确实无登记面），语义不再被空表稀释。 */
    expect(joined).toContain("没有收窄面、任何改动都可能让它们红");
  });
});

/** 一次子进程读数的形状（只列 `affectedTests` 真正读的那几个字段）。 */
type FakeResult = { status: number | null; stderr?: string; stdout?: string };

/** 假 spawnSync 的收窄口径与 `ci-cp936-exit.test.ts` 同款：运行期确认可调用后再收窄
 *  （B5 清账：不走 `as` 断言）。 */
function isSpawnSyncLike(value: unknown): value is typeof spawnSync {
  return typeof value === "function";
}

function spawnSyncPort(fake: unknown): typeof spawnSync {
  if (!isSpawnSyncLike(fake)) {
    throw new TypeError("假的 spawnSync 必须是可调用函数");
  }
  return fake;
}

/**
 * 造一个假的 `spawnSync`。`affectedTests` 的 JSDoc 是 `typeof spawnSync`，其重载与 `stdio` 联合类型
 * 套不进手写假件 —— 这里经上面的收窄口过一道，并保证假件的参数形状与真实调用同形。
 */
function fakeSpawn(impl: (args: Array<string>, opts: { input?: string }) => FakeResult) {
  const fn = (_cmd: string, args: Array<string>, opts: { input?: string }): FakeResult =>
    impl(args, opts);
  return spawnSyncPort(fn);
}

describe("gates:which —— 用例那一半不重算 import 图", () => {
  test("起 `affected-tests.mjs --changed-stdin --json`，清单走 stdin 不拼 argv", () => {
    let seenArgs: Array<string> = [];
    let seenInput = "";
    const got = affectedTests(["a.ts", "b/c.ts"], {
      spawn: fakeSpawn((args, opts) => {
        seenArgs = args;
        seenInput = String(opts.input ?? "");
        return {
          status: 0,
          stdout: JSON.stringify({ mode: "narrow", tests: ["tests/x.test.ts"], reasons: {} }),
          stderr: "",
        };
      }),
    });
    expect(seenArgs).toEqual([
      "scripts/affected-tests/affected-tests.mjs",
      "--changed-stdin",
      "--json",
    ]);
    expect(seenInput).toBe("a.ts\nb/c.ts");
    expect(got).toMatchObject({ ok: true, result: { mode: "narrow" } });
  });

  test("判决链退非零 ⇒ 没取到读数，stderr 原样带回（不折成空清单）", () => {
    const got = affectedTests(["a.ts"], {
      spawn: fakeSpawn(() => ({ status: 2, stdout: "", stderr: "基线取不到\n" })),
    });
    expect(got.ok).toBe(false);
    if (got.ok) {
      throw new Error("unreachable：ok=false 已由上一行断言");
    }
    expect(got.stderr).toContain("基线取不到");
    expect(got.reason).toContain("2");
  });

  test("stdout 不是 JSON ⇒ 没取到读数（不是「零条用例」）", () => {
    const got = affectedTests(["a.ts"], {
      spawn: fakeSpawn(() => ({ status: 0, stdout: "Unhandled error\n", stderr: "" })),
    });
    expect(got.ok).toBe(false);
  });
});

describe("gates:which —— 规范匹配（机器可读副本）", () => {
  test("`src/lib/**` 命中两行 lib 登记；「按动作判断」的行永远单列", () => {
    const { matched, actionOnly } = matchDocReading(["src/lib/endpoints.ts"]);
    expect(matched.map((e) => e.scope)).toEqual(["lib 层边界与门禁", "lib 子域归属"]);
    expect(actionOnly.map((e) => e.scope)).toEqual([
      "UI/逻辑分离",
      "复用/去重与常量收口",
      "代码质量",
    ]);
  });

  test("「代码质量」按动作登记：新代码与豁免都指向第 19 章，且那份文档在盘", () => {
    /* 这一行判的是「你在做什么」（新写文件 / 函数、加豁免），路径匹配不出来，
     * 所以它必须永远出现在单列的那一段里，并且指到真实存在的一章。 */
    const entry = DOC_READING_MAP.find((e) => e.scope === "代码质量");
    expect(entry?.paths).toEqual([]);
    expect(entry?.when).toContain("豁免");
    expect(entry?.spec).toBe("§19");
    expect(entry?.doc).toBe("docs/standards/19-代码质量最严规范.md");
    expect(existsSync(join(process.cwd(), entry?.doc ?? ""))).toBe(true);
    expect(matchDocReading([]).actionOnly.map((e) => e.scope)).toContain("代码质量");
  });

  test("反斜杠路径先归一（Windows 上 git 给的可能是 `\\`）", () => {
    const { matched } = matchDocReading([String.raw`src\lib\comfyui\lifecycle.ts`]);
    expect(matched.map((e) => e.scope)).toContain("ComfyUI 生命周期");
  });

  test("`src-tauri/**` 同时命中壳与「跨平台行为」两行", () => {
    const { matched } = matchDocReading(["src-tauri/conf.json"]);
    expect(matched.map((e) => e.scope)).toEqual(["Tauri 壳", "跨平台行为 / 端口与文档"]);
  });

  test("空清单 ⇒ 路径行一行不命中、动作行照旧列出（不许静默消失）", () => {
    const { matched, actionOnly } = matchDocReading([]);
    expect(matched).toEqual([]);
    expect(actionOnly).toHaveLength(3);
  });
});

/**
 * 解析 `AGENTS.md` 那张「强制先读规范文档的改动范围」表：从表头那一行开始收，遇到第一行非表格行即停
 * —— 文件里别的表格不进这一份读数。@returns `Array<{scope: string, spec: string}>`
 */
function agentsTableRows() {
  const lines = readFileSync(AGENTS, "utf8").split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim().startsWith("| 范围"));
  expect(start).toBeGreaterThanOrEqual(0);
  const rows: Array<{ scope: string; spec: string }> = [];
  for (let i = start; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (!line.startsWith("|")) {
      break;
    }
    const cells = line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
    if ((cells[0] ?? "") === "范围") {
      continue;
    } // 表头
    if (/^-+$/.test((cells[1] ?? "").replaceAll(/\s/g, ""))) {
      continue;
    } // 分隔行
    /* 表里有一行的范围名带括注（`跨平台动作（新增/删除 …）`），数据里没有 —— 归一后再比。 */
    const scope = (cells[0] ?? "").replace(/（[^）]*）\s*$/, "").trim();
    rows.push({ scope, spec: cells[2] ?? "" });
  }
  return rows;
}

describe("gates:which —— AGENTS.md 的表与机器可读副本双向对账", () => {
  const rows = agentsTableRows();

  test("两边的范围名集合相等（改一边忘另一边当场红）", () => {
    const inTable = rows.map((r) => r.scope).sort();
    const inData = DOC_READING_MAP.map((e) => e.scope).sort();
    expect(inData).toEqual(inTable);
  });

  test("每一行登记的章节记号都出现在表里那一格（数据不许凭空多出章节）", () => {
    const byScope = new Map(rows.map((r) => [r.scope, r.spec]));
    for (const entry of DOC_READING_MAP) {
      const cell = byScope.get(entry.scope) ?? "";
      const want = entry.spec.match(/§\d+(?:\.\d+)*/g) ?? [];
      const have = new Set(cell.match(/§\d+(?:\.\d+)*/g) ?? []);
      expect(want.length).toBeGreaterThan(0);
      for (const token of want) {
        expect(have.has(token)).toBe(true);
      }
    }
  });

  test("路径行必须有路径、动作行必须有「什么时候按动作判」的说明", () => {
    /* 两类行拆双循环：filters 空了下面两支就静默不跑（正是 no-conditional-expect
     * 要防的形），所以先断言两类行都真的在场。 */
    const actionRows = DOC_READING_MAP.filter((entry) => entry.paths.length === 0);
    const pathRows = DOC_READING_MAP.filter((entry) => entry.paths.length > 0);
    expect(actionRows.length).toBeGreaterThan(0);
    expect(pathRows.length).toBeGreaterThan(0);
    for (const entry of actionRows) {
      expect(typeof entry.when).toBe("string");
      expect((entry.when ?? "").length).toBeGreaterThan(0);
    }
    for (const entry of pathRows) {
      expect(entry.paths.length).toBeGreaterThan(0);
    }
  });
});

describe("gates:which —— 入口本身", () => {
  test("缺省档调用点契约：resolveChangedFiles 必须带 includeWorkingTree: true（ISSUE #6066/#6067）", () => {
    /* #6066 的修复就在这一格调用点上；#6067 复核时发现「工作区有已跟踪但未提交的
     * 改动 ⇒ 报 0」那一半由 `workingTreeFiles()` 的 `git diff HEAD` 覆盖（库层用例在
     * `tests/changed-scope.test.ts`），但**调用点是否真把开关打开**此前没有机器判据
     * ——谁哪天顺手删掉这枚参数，既有用例一概不知。用假件钉住：调用形状必须含
     * `includeWorkingTree: true`，且改动面 = 基线 ∪ 工作区（含已跟踪未提交）。 */
    let seenDeps: unknown = null;
    const got = resolveFace(null, {
      resolveChangedFiles: (deps) => {
        seenDeps = deps;
        return {
          ok: true,
          files: ["src/lib/tracked-but-uncommitted.ts"],
          renamedFrom: [],
          via: "origin/master 的分叉点 + 工作区（暂存/未暂存/未跟踪 1 个）",
        };
      },
    });
    expect(seenDeps).toMatchObject({ includeWorkingTree: true });
    expect(got.ok).toBe(true);
    if (!got.ok) {
      throw new Error("unreachable：ok=true 已由上一行断言");
    }
    expect(got.files).toEqual(["src/lib/tracked-but-uncommitted.ts"]);
    expect(got.via).toContain("+ 工作区");
  });

  test("显式名单不经 resolveChangedFiles（改名单的人自己负责改名旧侧）", () => {
    let called = false;
    const got = resolveFace(["a.ts"], {
      resolveChangedFiles: () => {
        called = true;
        return { ok: false, reason: "不该被调到" };
      },
    });
    expect(called).toBe(false);
    expect(got).toMatchObject({ ok: true, files: ["a.ts"], renamedFrom: [] });
    if (!got.ok) {
      throw new Error("unreachable");
    }
    expect(got.via).toContain("--changed");
  });

  test("`--help` ⇒ 退 0，用法里有两个开关与三态退出码", () => {
    const { code, output } = run(["--help"]);
    expect(code).toBe(0);
    expect(output).toContain("--changed");
    expect(output).toContain("0 = 三问都有读数");
  });

  test("`--help` 教人 `--full-list` / `--json` 两枚输出形态旗标", () => {
    const { code, output } = run(["--help"]);
    expect(code).toBe(0);
    expect(output).toContain("--full-list");
    expect(output).toContain("--json");
  });

  test("默认输出是摘要：不铺开整份名单，也不出现 `名单：` 那一整行", () => {
    const { code, output } = run(["--changed", "src/lib/endpoints.ts"]);
    expect(code).toBe(0);
    expect(output).toContain("名单摘要（按目录聚合");
    expect(output).toContain("--full-list");
    /* 整份名单那一行（数百条路径）不该出现在默认档里 —— 判据是「输出里没有那颗头」。 */
    expect(output).not.toContain("  · 名单：");
    /* 摘要之外，原有的读数（份数 / 模式）照旧在。 */
    expect(output).toContain("共 ");
    expect(output).toContain("模式 subset");
  }, 120_000);

  test("`--full-list` ⇒ 把整份名单铺回来（同一份读数，只是呈现不同）", () => {
    const full = run(["--changed", "src/lib/endpoints.ts", "--full-list"]);
    expect(full.code).toBe(0);
    expect(full.output).toContain("  · 名单（--full-list）：");
    const line = full.output.split("\n").find((l) => l.startsWith("  · 名单（--full-list）："));
    expect((line ?? "").split(" ").filter(Boolean).length).toBeGreaterThan(100);
  }, 120_000);

  test("`--json` ⇒ stdout 整份是 JSON，含完整名单与退出码语义（同一次判决）", () => {
    const got = run(["--changed", "src/lib/endpoints.ts", "--json"]);
    expect(got.code).toBe(0);
    /* stdout 是纯 JSON：人读那一行「改动面：…」不许混进去（混进去调用方就 parse 不了）。 */
    expect(got.output.trimStart().startsWith("{")).toBe(true);
    const parsed: unknown = JSON.parse(got.output);
    if (!isRecord(parsed)) {
      throw new Error("`--json` 的 stdout 不是对象");
    }
    expect(parsed["exitCode"]).toBe(0);
    expect(parsed["changed"]).toEqual(["src/lib/endpoints.ts"]);
    const tests = parsed["tests"];
    if (!isRecord(tests)) {
      throw new Error("`--json` 的 tests 那一格不是对象");
    }
    expect(tests["mode"]).toBe("subset");
    const list = tests["list"];
    const count = tests["count"];
    expect(isUnknownArray(list) && typeof count === "number").toBe(true);
    if (!isUnknownArray(list) || typeof count !== "number") {
      throw new Error("unreachable：list / count 已由上一行断言形状");
    }
    expect(list.length).toBe(count);
    expect(count).toBeGreaterThan(100);
  }, 120_000);

  test("不认识的旗标 ⇒ 退 2 并点名（拼错不静默生效）", () => {
    const { code, output } = run(["--changd", "src/lib/x.ts"]);
    expect(code).toBe(2);
    expect(output).toContain("--changd");
    expect(output).toContain("不是「没有问题」");
  });

  test("裸 `--changed` ⇒ 退 2，并说清这不是「改动面为空」", () => {
    const { code, output } = run(["--changed"]);
    expect(code).toBe(2);
    expect(output).toContain("没有给名单");
  });

  test("给一条路径 ⇒ 退 0，三节都在，且把「在册 ≠ 出勤」与 import 图边界说出来", () => {
    const { code, output } = run(["--changed", "src/lib/endpoints.ts"]);
    expect(code).toBe(0);
    expect(output).toContain("门禁");
    expect(output).toContain("用例");
    expect(output).toContain("规范");
    expect(output).toContain("lib 层边界与门禁");
    expect(output).toContain("建议跑");
    expect(output).toContain("静态 import 图");
    expect(output).toContain("§13.5.25");
  }, 120_000);

  test("`--json` ⇒ stdout 是单个 JSON 文档，四问事实与下一步都在，stderr 不夹带散文", () => {
    const { code, stdout, stderr } = runSplit(["--changed", "src/lib/endpoints.ts", "--json"]);
    expect(code).toBe(0);
    expect(stderr).toBe("");
    const doc = JSON.parse(stdout);
    expect(doc).toMatchObject({
      ok: true,
      code: 0,
      stage: "gates:which",
      nextAction: "run-verify-changed",
    });
    expect(doc.files).toContain("src/lib/endpoints.ts");
    expect(typeof doc.via).toBe("string");
    expect(doc.gates).toHaveProperty("qualityGate");
    expect(doc.gates).toHaveProperty("incremental");
    expect(doc.tests).toHaveProperty("mode");
    expect(doc.tests.tests.length).toBeGreaterThan(0);
    expect(doc.docs.matched.map((x: { scope: string }) => x.scope)).toContain("lib 层边界与门禁");
    expect(doc.e2e).toHaveProperty("specs");
  }, 120_000);

  test("失败路径 `--json`：错误写 stderr，stdout 仍只有一个 JSON 文档且 ok=false", () => {
    const { code, stdout, stderr } = runSplit(["--changd", "src/lib/x.ts", "--json"]);
    expect(code).toBe(2);
    expect(stderr).toContain("--changd");
    const doc = JSON.parse(stdout);
    expect(doc).toMatchObject({
      ok: false,
      code: 2,
      stage: "gates:which",
      nextAction: "fix-invocation-or-baseline",
    });
    expect(doc.problems.join("\n")).toContain("--changd");
  });

  test("默认档（按 git 改动面）：退出码 ∈ {0,2}，说话与退出码一致", () => {
    /* 不钉具体结果：这台机器/这份检出上「基线取不取得到」不是这条用例的前提。钉的是
     * 三态口径 —— 取不到就明说「没有结论」，不许静默退 0 冒充「查过了」。 */
    const { code, output } = run([]);
    expect([0, 2]).toContain(code);
    /* 两态话术收进期望值：断言本体无条件执行（no-conditional-expect）。 */
    expect(code === 2 ? output.includes("没有结论") : output.includes("改动面")).toBe(true);
  }, 120_000);
});
