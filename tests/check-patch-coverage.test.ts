/**
 * patch coverage 判据自测（ISSUE #2687 / §11.7 读数档）。
 *
 * 这一格判的是「这次 diff 的新增/改动行 ∩ 未被覆盖的行」—— #2669 撤掉整体门槛后
 * 覆盖率维度唯一的可行动红。四条契约在这里钉死：
 *   ① 分母口径写死在判据里并与 `coverage.include` 同源（不在收集面的源码单列、不判红）；
 *   ② 「lcov 整份缺失」的在量程文件 = 全部改动行未覆盖（「没进报告」≠「测过了」）；
 *   ③ 读数档默认退 0（哪怕 0%），`--strict` 显式在场才判红；
 *   ④ 不在 `coverage.include` 量程内的改动文件单列读数，不折成 0% 未覆盖。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";
import {
  computePatchCoverage,
  coverageExemptReason,
  inCoverageScope,
  inDenominator,
  main,
  mergeLcovMaps,
  parseLcov,
} from "../scripts/gates/check-patch-coverage.mjs";

const tmpDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 一段最小的 lcov 文本。 */
function lcov(entries: Array<[string, Array<[number, number]>]>): string {
  return entries
    .map(([file, das]) =>
      [`SF:${file}`, ...das.map(([ln, h]) => `DA:${ln},${h}`), "end_of_record"].join("\n"),
    )
    .join("\n");
}

/** 一段最小的 unified=0 diff 文本（每份文件一个 hunk，从 newStart 起 n 行）。 */
function diffOf(files: Array<{ file: string; lines: Array<string>; newStart: number }>): string {
  return files
    .map((f) =>
      [
        `diff --git a/${f.file} b/${f.file}`,
        `--- a/${f.file}`,
        `+++ b/${f.file}`,
        `@@ -1,0 +${f.newStart},${f.lines.length} @@`,
        ...f.lines.map((l) => `+${l}`),
        "",
      ].join("\n"),
    )
    .join("\n");
}

describe("patch coverage —— 分母口径（写死在判据里，#2687）", () => {
  it("分母 = src 的 ts/tsx ∩ coverage.include；测试自身 / 声明 / 生成物 / 量程外组件不在", () => {
    expect(inCoverageScope("src/components/ui/error-boundary.tsx")).toBe(true);
    expect(inCoverageScope("src/components/ui/bar.tsx")).toBe(false);
    expect(inCoverageScope("src/app/workspace/page.tsx")).toBe(true);
    expect(inCoverageScope("src/app/somewhere/page.tsx")).toBe(false);
    expect(inDenominator("src/lib/foo.ts")).toBe(true);
    expect(inDenominator("src/components/ui/error-boundary.tsx")).toBe(true);
    expect(inDenominator("src/components/ui/bar.tsx")).toBe(false);
    expect(inDenominator("src/lib/foo.test.ts")).toBe(false);
    expect(inDenominator("tests/lib/foo.test.ts")).toBe(false);
    expect(inDenominator("src/lib/types.d.ts")).toBe(false);
    expect(inDenominator("src/generated/whatever.ts")).toBe(false);
    expect(inDenominator("docs/generated/marker.ts")).toBe(false);
    expect(inDenominator("scripts/tool.mjs")).toBe(false);
  });

  it("不在 coverage.include 量程内的改动文件单列读数，不计入分母", () => {
    const diffText = diffOf([
      {
        file: "src/components/studio/hooks/Unregistered.ts",
        newStart: 1,
        lines: ["export const x = 1;"],
      },
      { file: "src/lib/x.ts", newStart: 10, lines: ["const a = 1;"] },
    ]);
    const r = computePatchCoverage({
      diffText,
      lcovMaps: [parseLcov(lcov([["src/lib/x.ts", [[10, 1]]]]))],
    });
    expect(r.perFile.map((f) => f.file)).toEqual(["src/lib/x.ts"]);
    expect(r.outOfScope).toEqual(["src/components/studio/hooks/Unregistered.ts"]);
    expect(r.total).toBe(1);
    expect(r.covered).toBe(1);
  });

  it("分母 = 代码行（空行与纯注释剔除）；有 DA 交点的档由 DA 再剔一层", () => {
    const diffText = diffOf([
      {
        file: "src/lib/x.ts",
        newStart: 11,
        lines: ["const a = 1;", "", "// 注释行", "const b = 2; // 行尾注释算代码"],
      },
    ]);
    const lcovMaps = [
      parseLcov(
        lcov([
          [
            "src/lib/x.ts",
            [
              [11, 1],
              [13, 0],
              [14, 2],
            ],
          ],
        ]),
      ),
    ];
    const r = computePatchCoverage({ diffText, lcovMaps });
    expect(r.perFile).toHaveLength(1);
    /* 整行注释出局（即使夹具给它塞了 DA 条目——真 lcov 不会有，形状口径不靠它）；
     * 行尾注释算代码行。分母 = 11 与 14 两行，都有命中 ⇒ 全覆盖。 */
    expect(r.perFile[0]?.changed).toBe(2);
    expect(r.perFile[0]?.uncoveredLines).toEqual([]);
    expect(r.total).toBe(2);
    expect(r.covered).toBe(2);
  });
});

describe("patch coverage —— lcov 形状", () => {
  it("lcov 整份缺失的文件 = 全部改动代码行未覆盖（「没进报告」≠「测过了」）", () => {
    const diffText = diffOf([
      { file: "src/lib/y.ts", newStart: 6, lines: ["const b = 2;", "const c = 3;"] },
    ]);
    const r = computePatchCoverage({ diffText, lcovMaps: [parseLcov(lcov([]))] });
    expect(r.perFile[0]?.missing).toBe(true);
    expect(r.perFile[0]?.uncoveredCount).toBe(2);
    expect(r.covered).toBe(0);
  });

  it("多份 lcov（逐块跑）合并：同一行取最大命中（任一块命中过即算覆盖）", () => {
    const m1 = parseLcov(lcov([["src/lib/a.ts", [[10, 0]]]]));
    const m2 = parseLcov(lcov([["src/lib/a.ts", [[10, 2]]]]));
    const merged = mergeLcovMaps([m1, m2]);
    expect(merged.get("src/lib/a.ts")?.get(10)).toBe(2);
    const r = computePatchCoverage({
      diffText: diffOf([{ file: "src/lib/a.ts", newStart: 10, lines: ["const a = 1;"] }]),
      lcovMaps: [m1, m2],
    });
    expect(r.covered).toBe(1);
    expect(r.perFile[0]?.uncoveredCount).toBe(0);
  });

  it("不在分母的文件直接出局（tests/ 自己改了不算账）", () => {
    const diffText = diffOf([
      { file: "tests/helpers/probe.test.ts", newStart: 1, lines: ['it("x", () => {})'] },
    ]);
    const r = computePatchCoverage({ diffText, lcovMaps: [] });
    expect(r.total).toBe(0);
    expect(r.perFile).toHaveLength(0);
  });
});

describe("patch coverage —— CLI 三态", () => {
  it("lcov 读不到 ⇒ 退 2（没跑起来，不许读成「没有未覆盖行」）", () => {
    const repo = mkdtempSync(join(tmpdir(), "patch-cov-"));
    tmpDirs.push(repo);
    const code = main(["--lcov", "no-such/lcov.info"], repo);
    expect(code).toBe(2);
  });

  it("真仓端到端：读数档默认退 0（哪怕 0%）；--strict 在场且低于阈值才退 1", () => {
    const repo = mkdtempSync(join(tmpdir(), "patch-cov-repo-"));
    tmpDirs.push(repo);
    const git = (...args: Array<string>) =>
      execFileSync("git", args, { cwd: repo, env: gitSandboxEnv(), encoding: "utf8" }).trim();
    execFileSync("git", ["init", "-q", "-b", "main", "."], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["config", "user.email", "t@t"], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["config", "user.name", "t"], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["commit", "--allow-empty", "-q", "-m", "base"], {
      cwd: repo,
      env: gitSandboxEnv(),
    });
    const base = git("rev-parse", "HEAD");
    mkdirSync(join(repo, "src", "lib"), { recursive: true });
    writeFileSync(join(repo, "src", "lib", "probe.ts"), "export const p = 1;\n", "utf8");
    execFileSync("git", ["add", "-A"], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["commit", "-q", "-m", "feat: probe"], { cwd: repo, env: gitSandboxEnv() });
    // lcov：该文件没有条目（从未被加载）⇒ 改动行全部未覆盖 = 0%
    const lcovDir = join(repo, "coverage");
    mkdirSync(lcovDir, { recursive: true });
    writeFileSync(join(lcovDir, "lcov.info"), lcov([]), "utf8");
    const readout = main(["--lcov", "coverage/lcov.info", "--base", base], repo);
    expect(readout, "读数档默认不判红").toBe(0);
    const strict = main(["--lcov", "coverage/lcov.info", "--base", base, "--strict", "80"], repo);
    expect(strict, "0% < 80% ⇒ 显式开的阈值判红").toBe(1);
  });
});

describe("patch coverage —— coverage-exempt 行标记", () => {
  it("带足量理由的行标记计入已解释，不参与未覆盖与分母", () => {
    const diffText = diffOf([
      {
        file: "src/lib/x.ts",
        newStart: 10,
        lines: [
          "const a = 1; // coverage-exempt: 这个防御分支只能在进程被强杀时到达",
          "const b = 2;",
        ],
      },
    ]);
    const r = computePatchCoverage({ diffText, lcovMaps: [parseLcov(lcov([]))] });
    expect(r.exempted).toBe(1);
    expect(r.total).toBe(1);
    expect(r.perFile[0]?.exemptedLines).toEqual([10]);
    expect(r.perFile[0]?.uncoveredLines).toEqual([11]);
  });

  it("理由过短 / 无标记不算已解释", () => {
    expect(coverageExemptReason("const a = 1; // coverage-exempt: 太短")).toBeNull();
    expect(
      coverageExemptReason("const a = 1; // coverage-exempt: 这个防御分支无法构造出来"),
    ).toContain("防御");
    const diffText = diffOf([
      {
        file: "src/lib/x.ts",
        newStart: 10,
        lines: ["const a = 1; // coverage-exempt: 太短"],
      },
    ]);
    const r = computePatchCoverage({ diffText, lcovMaps: [parseLcov(lcov([]))] });
    expect(r.exempted).toBe(0);
    expect(r.total).toBe(1);
  });
});

describe("PR 档接线与覆盖率量程", () => {
  it("GA pr-gate 的受影响用例开 COMFY_PATCH_COVERAGE，跑完接 --strict 门槛", () => {
    const wf = readFileSync(
      join(import.meta.dirname, "..", ".github/workflows/pr-gate.yml"),
      "utf8",
    );
    expect(wf).toContain('COMFY_PATCH_COVERAGE: "1"');
    expect(wf).toContain("check-patch-coverage.mjs --lcov-dir coverage-patch");
    expect(wf).toContain('--strict "$COMFY_PATCH_COVERAGE_STRICT"');
  });

  it("覆盖率量程纳入 src/server 全域与 src/app/api", () => {
    const inc = readFileSync(
      join(import.meta.dirname, "..", "scripts/gates/coverage/include.mjs"),
      "utf8",
    );
    expect(inc).toContain('"src/server/**"');
    expect(inc).toContain('"src/app/api/**"');
  });
});

describe("patch coverage —— --lcov-dir 无数据时的两态", () => {
  /** 造一个最小的临时 git 仓并返回 base sha；`changed` 决定这次提交改什么。 */
  function repoWithChange(changed: "docs" | "src" | "outOfScope"): { base: string; repo: string } {
    const repo = mkdtempSync(join(tmpdir(), "patch-cov-empty-"));
    tmpDirs.push(repo);
    const git = (...args: Array<string>) =>
      execFileSync("git", args, { cwd: repo, env: gitSandboxEnv(), encoding: "utf8" }).trim();
    execFileSync("git", ["init", "-q", "-b", "main", "."], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["config", "user.email", "t@t"], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["config", "user.name", "t"], { cwd: repo, env: gitSandboxEnv() });
    writeFileSync(join(repo, "README.md"), "base\n", "utf8");
    execFileSync("git", ["add", "-A"], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: repo, env: gitSandboxEnv() });
    const base = git("rev-parse", "HEAD");
    if (changed === "docs") {
      writeFileSync(join(repo, "README.md"), "changed\n", "utf8");
    } else if (changed === "outOfScope") {
      mkdirSync(join(repo, "src", "components"), { recursive: true });
      writeFileSync(
        join(repo, "src", "components", "Unregistered.tsx"),
        "export const x = 1;\n",
        "utf8",
      );
    } else {
      mkdirSync(join(repo, "src", "lib"), { recursive: true });
      writeFileSync(join(repo, "src", "lib", "probe.ts"), "export const p = 1;\n", "utf8");
    }
    execFileSync("git", ["add", "-A"], { cwd: repo, env: gitSandboxEnv() });
    execFileSync("git", ["commit", "-q", "-m", "change"], { cwd: repo, env: gitSandboxEnv() });
    return { repo, base };
  }

  it("diff 没有分母内改动行（docs-only）⇒ 缺 coverage-patch 数据也退 0", () => {
    const { repo, base } = repoWithChange("docs");
    expect(main(["--lcov-dir", "coverage-patch", "--base", base], repo)).toBe(0);
  });

  it("有分母内改动行却没有 coverage-patch/.info ⇒ 退 2（没跑起来不读成绿）", () => {
    const { repo, base } = repoWithChange("src");
    expect(main(["--lcov-dir", "coverage-patch", "--base", base], repo)).toBe(2);
  });

  it("只有 coverage.include 量程外文件改动 ⇒ 缺报告也不误红，读数单列量程外", () => {
    const { repo, base } = repoWithChange("outOfScope");
    const lcovDir = join(repo, "coverage");
    mkdirSync(lcovDir, { recursive: true });
    writeFileSync(join(lcovDir, "lcov.info"), lcov([]), "utf8");
    const writes: Array<string> = [];
    const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      writes.push(String(chunk));
      return true;
    });
    try {
      expect(main(["--lcov", "coverage/lcov.info", "--base", base, "--strict", "60"], repo)).toBe(
        0,
      );
    } finally {
      spy.mockRestore();
    }
    const out = writes.join("");
    expect(out).toContain("不在 coverage.include 量程内");
    expect(out).toContain("src/components/Unregistered.tsx");
    expect(out).not.toContain("读数缺失");
  });
});
