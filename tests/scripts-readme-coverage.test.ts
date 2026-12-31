/**
 * `scripts/README.md` 目录导航的覆盖判据（`scripts/gates/check-doc-layout-and-links.cjs` 的
 * `checkScriptsReadmeCoverage`，由 `pnpm doc:check` 调用）。
 *
 * 钉三件：① 磁盘现算的三类对象（顶层入口 / 域子目录 / 隐藏台账）都进比对面；
 * ② 缺登记必须红且点名到具体那一份（纯函数喂夹具，不依赖真仓库此刻的状态）；
 * ③ **正控**：真仓库里把导航的一行改坏，`pnpm doc:check` 必须当场变红 —— 判据存在 ≠ 会红。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isRecord } from "~/lib/is-record";

import {
  judgeScriptsReadmeCoverage,
  scriptsTreeEntries,
  tableDirsOf,
} from "../scripts/gates/check-doc-layout-and-links.cjs";
import {
  DOC_GATE_PROBE_SPARSE,
  PROBE_TREE_TIMEOUT_MS,
  createProbeTree,
  disposeActiveProbeTrees,
} from "./helpers/probe-worktree.ts";

const ROOT = process.cwd();
/** 导航文档的落点（与判据同一份）。 */
const SCRIPTS_README = "scripts/README.md";
afterEach(() => {
  disposeActiveProbeTrees();
});

/** 夹具：一份「全齐」的导航与一份与它逐条对得上的磁盘现状。 */
const ENTRIES = {
  topFiles: ["dev-launcher.mjs", "start.mjs"],
  domainDirs: ["gates", "work-status"],
  hiddenFiles: ["gates/.gate-thresholds.json"],
};
const README_OK = [
  "| 目录 | 收谁 |",
  "| --- | --- |",
  "| `gates/` | 门禁 |",
  "| `work-status/` | 状态总览 |",
  "",
  "`dev-launcher.mjs` · `start.mjs`",
  "",
  "- `.gate-thresholds.json`",
].join("\n");

describe("scripts/README 导航覆盖 —— 纯判定", () => {
  it("全覆盖 ⇒ 零问题（不该把「都有」判成缺）", () => {
    expect(
      judgeScriptsReadmeCoverage({
        readme: README_OK,
        entries: ENTRIES,
        tableDirs: ["gates", "work-status"],
      }),
    ).toEqual([]);
  });

  it("漏一个域子目录 ⇒ 红并点名那个目录", () => {
    const readme = README_OK.replace("| `work-status/` | 状态总览 |\n", "");
    const problems = judgeScriptsReadmeCoverage({
      readme,
      entries: ENTRIES,
      tableDirs: ["gates", "work-status"],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("scripts/work-status/");
  });

  it("漏一个顶层入口 ⇒ 红并点名那份脚本", () => {
    const readme = README_OK.replace(" · `start.mjs`", "");
    const problems = judgeScriptsReadmeCoverage({
      readme,
      entries: ENTRIES,
      tableDirs: ["gates", "work-status"],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("scripts/start.mjs");
  });

  it("漏一份隐藏台账 ⇒ 红并点名那份 json", () => {
    const readme = README_OK.replace("- `.gate-thresholds.json`", "");
    const problems = judgeScriptsReadmeCoverage({
      readme,
      entries: ENTRIES,
      tableDirs: ["gates", "work-status"],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(".gate-thresholds.json");
  });

  it("反向：导航表里列着已删除的目录 ⇒ 红（死行与死链接是一回事）", () => {
    const problems = judgeScriptsReadmeCoverage({
      readme: README_OK,
      entries: ENTRIES,
      tableDirs: ["gates", "work-status", "ghost"],
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("ghost/");
  });

  it("表格首列解析只认行首那一格（散文里的 `a/b/` 不算登记）", () => {
    const readme = ["| `gates/` | x |", "散文提到 `renderer/blender/` 与 `scan/`"].join("\n");
    expect(tableDirsOf(readme)).toEqual(["gates"]);
  });
});

describe("scripts/README 导航覆盖 —— 真仓库", () => {
  it("磁盘现算能读出三层对象（判据不空转）", () => {
    const entries = scriptsTreeEntries(join(ROOT, "scripts"));
    expect(entries.topFiles.length).toBeGreaterThan(10);
    expect(entries.domainDirs.length).toBeGreaterThan(10);
    expect(entries.hiddenFiles.length).toBeGreaterThan(10);
  });

  it(
    "把导航里的一行改坏 ⇒ doc:check 当场变红并点名 scripts/README.md",
    { timeout: PROBE_TREE_TIMEOUT_MS },
    () => {
      const probe = createProbeTree(ROOT, { sparse: DOC_GATE_PROBE_SPARSE });
      try {
        const check = join(probe.dir, "scripts", "gates", "check-doc-references.cjs");
        const readmeAbs = join(probe.dir, SCRIPTS_README);
        const original = readFileSync(readmeAbs, "utf8");

        expect(runCheck(check, probe.dir).code, "原样跑 doc:check 应当通过").toBe(0);

        const broken = original.replace("| `work-status/`", "| `work-status-broken/`");
        expect(broken, "没改成 —— 导航里的那一行变了？正控就没意义了").not.toBe(original);
        writeFileSync(readmeAbs, broken, "utf8");

        const result = runCheck(check, probe.dir);
        expect(result.code, "导航改坏了 doc:check 仍然放行 ⇒ 这条判据是空转的").not.toBe(0);
        expect(result.output).toContain("scripts/README.md");
        expect(result.output).toContain("scripts/work-status/");
      } finally {
        probe.dispose();
      }
    },
  );
});

function runCheck(checkScript: string, cwd: string): { code: number; output: string } {
  try {
    const output = execFileSync(process.execPath, [checkScript], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, output };
  } catch (error) {
    const fields = isRecord(error) ? error : null;
    const status = fields?.["status"];
    const stdout = fields?.["stdout"];
    const stderr = fields?.["stderr"];
    return {
      code: typeof status === "number" ? status : 1,
      output: `${typeof stdout === "string" ? stdout : ""}${typeof stderr === "string" ? stderr : ""}`,
    };
  }
}
