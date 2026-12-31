/**
 * `pnpm verify:changed` 的契约判据（本地可信增量校验入口）。
 *
 * 判三件：① 参数面（认识的旗标 / 非法值退 2，不静默降级）；② lint 旗标取自
 * `package.json` 的 `lint:oxlint`（不抄第二份判决配置）；③ 空改动面与未知旗标都退 2
 * —— 「没判」不许长得像「绿」。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";
import { lintArgvOf } from "../scripts/gates/recompute-lint.mjs";
import {
  lintFlagsOf,
  mergeCodes,
  parseArgs,
  sourceTargetsOf,
} from "../scripts/devtools/verify-changed.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENTRY = path.join(ROOT, "scripts", "devtools", "verify-changed.mjs");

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
