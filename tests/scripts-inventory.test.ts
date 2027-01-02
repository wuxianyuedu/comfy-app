/**
 * scripts 全量入口盘点与规模趋势读数的契约。
 *
 * 这条用例不发明第二套调用图口径，直接读 `scripts/devtools/scripts-inventory.mjs`
 * 的导出函数，钉住三件事：① 真实入口 / 代码 / 用例 / 文档的边分类与传递闭包；
 * ② 硬判据：无引用/仅自身用例候选为零、独立工具登记逐条真实存在且写明理由；
 * ③ 规模数（文件 / 行 / gates / package scripts）只是趋势读数：增长不判红，也不靠上调基线消红。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildGraph,
  buildInventory,
  collectDiffContribution,
  formatDiffContribution,
  main,
  parseArgs,
  readBaseline,
  reachableFrom,
  resolveDiffBase,
  trackedFiles,
} from "../scripts/devtools/scripts-inventory.mjs";

const ROOT = process.cwd();
const SCRIPT = path.join(ROOT, "scripts/devtools/scripts-inventory.mjs");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

describe("scripts 入口盘点 —— 参数与事实读取", () => {
  it("只认约定的旗标，拼错直接进 bad 由入口退 2", () => {
    expect(parseArgs(["--json", "--check"])).toEqual({
      json: true,
      check: true,
      report: null,
      gates: false,
      bad: [],
    });
    expect(parseArgs(["--report", ".tmp/inv.json"])).toEqual({
      json: false,
      check: false,
      report: ".tmp/inv.json",
      gates: false,
      bad: [],
    });
    expect(parseArgs(["--gates", "--json"])).toEqual({
      json: true,
      check: false,
      report: null,
      gates: true,
      bad: [],
    });
    expect(parseArgs(["--report"]).bad.length).toBeGreaterThan(0);
    expect(parseArgs(["--unknown"]).bad.length).toBeGreaterThan(0);
  });

  it("trackedFiles 取自 git ls-files，实测非空", () => {
    const files = trackedFiles(ROOT);

    expect(files.length).toBeGreaterThan(1000);
    expect(files).toContain("package.json");
    expect(files).toContain("scripts/gates/gate-roi.mjs");
  });
});

describe("scripts 入口盘点 —— 调用图口径", () => {
  it("合成小仓上区分真实入口、代码传递可达、仅自身用例与无引用", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scripts-inv-"));
    try {
      fs.mkdirSync(path.join(dir, "scripts/gates"), { recursive: true });
      fs.mkdirSync(path.join(dir, "tests"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ scripts: { entry: "node scripts/gates/a.mjs" } }),
      );
      fs.writeFileSync(
        path.join(dir, "scripts/gates/a.mjs"),
        'import { helper } from "./b.mjs";\n',
      );
      fs.writeFileSync(
        path.join(dir, "scripts/gates/b.mjs"),
        'export const helper = 1;\n// import "./dead.mjs";\n',
      );
      fs.writeFileSync(path.join(dir, "scripts/gates/dead.mjs"), "export const dead = 1;\n");
      fs.writeFileSync(path.join(dir, "scripts/gates/self-test.mjs"), "export const x = 1;\n");
      fs.writeFileSync(
        path.join(dir, "tests/self-test.test.ts"),
        'import "../scripts/gates/self-test.mjs";\n',
      );
      const files = [
        "package.json",
        "scripts/gates/a.mjs",
        "scripts/gates/b.mjs",
        "scripts/gates/dead.mjs",
        "scripts/gates/self-test.mjs",
        "tests/self-test.test.ts",
      ];
      const graph = buildGraph(dir, files);
      const seen = reachableFrom(graph);

      expect(seen.has("scripts/gates/a.mjs")).toBe(true);
      expect(seen.has("scripts/gates/b.mjs")).toBe(true);
      expect(seen.has("scripts/gates/dead.mjs")).toBe(false);
      expect(seen.has("scripts/gates/self-test.mjs")).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("tools/tools.registry.json 只取 dispatch 目标，不把说明文字算调用", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scripts-inv-reg-"));
    try {
      fs.mkdirSync(path.join(dir, "tools/toolbox"), { recursive: true });
      fs.mkdirSync(path.join(dir, "scripts/devtools"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, "tools/tools.registry.json"),
        JSON.stringify({
          tools: [
            {
              description: "说明里提到 scripts/devtools/mentioned.mjs",
              dispatch: { kind: "node", script: "scripts/devtools/live.mjs" },
            },
          ],
        }),
      );
      fs.writeFileSync(path.join(dir, "scripts/devtools/live.mjs"), "export const live = 1;\n");
      fs.writeFileSync(
        path.join(dir, "scripts/devtools/mentioned.mjs"),
        "export const dead = 1;\n",
      );
      const graph = buildGraph(dir, [
        "tools/tools.registry.json",
        "scripts/devtools/live.mjs",
        "scripts/devtools/mentioned.mjs",
      ]);

      expect(graph.entrySeeds.has("scripts/devtools/live.mjs")).toBe(true);
      expect(graph.entrySeeds.has("scripts/devtools/mentioned.mjs")).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it("按需台账只把登记键算入口，不把台账里的说明文字算调用", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scripts-inv-on-demand-"));
    try {
      fs.mkdirSync(path.join(dir, "scripts/gates"), { recursive: true });
      for (const name of ["from-ledger.mjs", "from-duties.mjs", "mentioned-only.mjs"]) {
        fs.writeFileSync(path.join(dir, "scripts/gates", name), "export const x = 1;\n");
      }
      fs.writeFileSync(
        path.join(dir, "scripts/gates/.gate-executor-ledger.json"),
        JSON.stringify({
          onDemand: {
            "from-ledger.mjs": { why: "说明里提到 mentioned-only.mjs" },
          },
        }),
      );
      fs.writeFileSync(
        path.join(dir, "scripts/gates/.on-demand-duties.json"),
        JSON.stringify({
          duties: [
            { id: "a", fact: { kind: "on-demand-ledger", script: "from-duties.mjs" } },
            { id: "b", fact: { kind: "other", script: "mentioned-only.mjs" } },
          ],
        }),
      );
      const graph = buildGraph(dir, [
        "scripts/gates/.gate-executor-ledger.json",
        "scripts/gates/.on-demand-duties.json",
        "scripts/gates/from-ledger.mjs",
        "scripts/gates/from-duties.mjs",
        "scripts/gates/mentioned-only.mjs",
      ]);

      expect(graph.entrySeeds.has("scripts/gates/from-ledger.mjs")).toBe(true);
      expect(graph.entrySeeds.has("scripts/gates/from-duties.mjs")).toBe(true);
      expect(graph.entrySeeds.has("scripts/gates/mentioned-only.mjs")).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("scripts 入口盘点 —— 本次 diff 贡献", () => {
  it("相对基线统计新增/修改/删除与 gates 计数，并给出可核对的贡献行", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scripts-inv-diff-"));
    const git = (...args: Array<string>): string =>
      execFileSync("git", ["-c", "core.quotePath=false", ...args], {
        cwd: dir,
        encoding: "utf8",
      }).trim();
    try {
      git("init", "-q");
      git("config", "user.email", "test@example.com");
      git("config", "user.name", "test");
      fs.mkdirSync(path.join(dir, "scripts/devtools"), { recursive: true });
      fs.writeFileSync(path.join(dir, "scripts/devtools/a.mjs"), "export const a = 1;\n");
      fs.writeFileSync(path.join(dir, "scripts/devtools/old.mjs"), "export const old = 1;\n");
      git("add", ".");
      git("commit", "-q", "-m", "base");
      const base = git("rev-parse", "HEAD");
      git("update-ref", "refs/remotes/origin/master", base);
      fs.writeFileSync(
        path.join(dir, "scripts/devtools/a.mjs"),
        "export const a = 1;\nexport const b = 2;\n",
      );
      fs.writeFileSync(path.join(dir, "scripts/devtools/new.mjs"), "export const n = 1;\n");
      fs.mkdirSync(path.join(dir, "scripts/gates"), { recursive: true });
      fs.writeFileSync(path.join(dir, "scripts/gates/g.mjs"), "export const g = 1;\n");
      git("rm", "-q", "scripts/devtools/old.mjs");
      git("add", "scripts/devtools/new.mjs");

      const resolved = resolveDiffBase(dir);
      const diff = collectDiffContribution(dir, base);
      expect(resolved).toEqual({ ref: "origin/master", sha: base });
      if (!resolved || !diff) {
        throw new Error("diff 贡献读取失败");
      }
      expect(diff).toEqual({
        filesAdded: 2,
        filesModified: 1,
        filesDeleted: 1,
        linesAdded: 5,
        linesDeleted: 2,
        netLines: 3,
        gatesAdded: 1,
        addedPaths: ["scripts/devtools/new.mjs", "scripts/gates/g.mjs"],
      });
      const text = formatDiffContribution(diff, resolved).join("\n");
      expect(text).toContain(`相对 origin/master @ ${base.slice(0, 7)}`);
      expect(text).toContain("新增 2 份 / 修改 1 份 / 删除 1 份");
      expect(text).toContain("行数 +5 / -2（净 +3）");
      expect(text).toContain("gates 新增 1 份");
      expect(text).toContain("scripts/devtools/new.mjs");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("scripts 入口盘点 —— 全仓硬判据与退出码", () => {
  it("每个 scripts 文件都有调用者或独立工具登记；规模数只作趋势读数", () => {
    const baseline = readBaseline(ROOT);
    const inv = buildInventory(ROOT, baseline);

    expect(inv.problems).toEqual([]);
    expect(inv.registryProblems).toEqual([]);
    expect("max" in baseline).toBe(false);
    for (const key of ["scriptFiles", "scriptLines", "gateFiles", "packageScripts"]) {
      expect(typeof inv.measured[key], `${key} 缺实测读数`).toBe("number");
      expect(typeof inv.trend[key], `${key} 缺趋势快照`).toBe("number");
    }
    for (const item of baseline.independent) {
      expect(
        fs.existsSync(path.join(ROOT, item.path)),
        `独立工具登记指向不存在的文件：${item.path}`,
      ).toBe(true);
      expect(item.why.length).toBeGreaterThan(6);
    }
  });

  it("--check 与实际 CLI 退出码一致", { timeout: 60_000 }, () => {
    expect(main(["--check"])).toBe(0);
    expect(main(["--bad-flag"])).toBe(2);

    const out = execFileSync(process.execPath, [SCRIPT, "--check", "--json"], {
      cwd: ROOT,
      encoding: "utf8",
    });

    expect(out).toContain('"scriptFiles"');
    expect(out).not.toContain("未过");
  });

  it("--report 落全量逐文件清单，列含调用来源与最近修改日期", () => {
    const rel = ".tmp/scripts-inventory-report.json";
    const target = path.join(ROOT, rel);
    try {
      expect(main(["--report", rel])).toBe(0);

      const raw: unknown = JSON.parse(fs.readFileSync(target, "utf8"));
      if (!isRecord(raw)) {
        throw new TypeError("清单格式不对");
      }
      const rowsValue = raw["rows"];
      if (!Array.isArray(rowsValue)) {
        throw new TypeError("清单 rows 不是数组");
      }
      const rows = rowsValue.filter(isRecord);

      expect(rows.length).toBeGreaterThan(700);

      const sample = rows.find((r) => r["path"] === "scripts/devtools/tools-registry.mjs");
      if (sample === undefined) {
        throw new Error("清单缺少样本行");
      }

      expect(sample).toBeDefined();
      expect(sample["stage"]).toBe("开发工具");
      expect(String(sample["mtime"])).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Array.isArray(sample["entrySources"])).toBe(true);
      expect(Array.isArray(sample["callers"])).toBe(true);
    } finally {
      fs.rmSync(target, { force: true });
    }
  });
});
