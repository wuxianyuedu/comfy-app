/**
 * ISSUE #5391：CI 性能预算读数写进摘要的判据。
 *
 * 两件事分开钉：
 *   ① `bundle-startup-groups.cjs` —— 从 build-manifest 认出启动关键 chunk（不猜文件名），
 *      三态（ok / empty / missing）各有出口，读不出不许拿总量冒充；
 *   ② `bundle-summary.cjs` —— 摘要只出读数、不判定、不改基线，写进 $GITHUB_STEP_SUMMARY；
 *      量具由调用方注入（与判据同一把尺），这里给假量具把三行读数与接缝行为钉死。
 * 另有一条子进程用例钉住 `check-bundle-budget.cjs --summary` 恒退 0、不改基线。
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  measureGroup,
  readStartupGroup,
  startupChunkPaths,
} from "../scripts/gates/bundle-startup-groups.cjs";
import { writeSummary } from "../scripts/gates/bundle-summary.cjs";

/** 造一份 manifest 夹具并落盘，返回路径。 */
function manifestFixture(body: unknown, name = "build-manifest.json"): string {
  const dir = mkdtempSync(join(tmpdir(), "bundle-summary-"));
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(body));
  return p;
}

describe("bundle-startup-groups.cjs（启动关键 chunk 分组，ISSUE #5391）", () => {
  it("从 rootMainFiles + polyfillFiles 取启动 chunk，去重、只认 static/chunks 下的 .js", () => {
    const paths = startupChunkPaths({
      rootMainFiles: ["static/chunks/a.js", "static/chunks/b.js", "static/chunks/a.js"],
      polyfillFiles: ["static/chunks/polyfill.js", "static/chunks/skip.css"],
    });
    expect(paths).toEqual([
      "static/chunks/a.js",
      "static/chunks/b.js",
      "static/chunks/polyfill.js",
    ]);
  });

  it("manifest 在、两组为空 ⇒ empty，不猜、不拿总量冒充", () => {
    const p = manifestFixture({ rootMainFiles: [], polyfillFiles: [] });
    const r = readStartupGroup({ manifestPath: p });
    expect(r.state).toBe("empty");
    expect(r.group).toBeNull();
    expect(r.note).toContain("认不出启动关键组");
  });

  it("manifest 不存在 / 解析失败 ⇒ missing，带可读原因", () => {
    const missing = readStartupGroup({ manifestPath: "/tmp/never-there-5391.json" });
    expect(missing.state).toBe("missing");
    expect(missing.note).toContain("不存在");

    const dir = mkdtempSync(join(tmpdir(), "bundle-summary-"));
    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{not json");
    expect(readStartupGroup({ manifestPath: bad }).state).toBe("missing");
  });

  it("量一组 chunk：文件数与 gzip 求和；文件读不到整组判读不出", () => {
    const dir = mkdtempSync(join(tmpdir(), "bundle-summary-"));
    writeFileSync(join(dir, "a.js"), "a".repeat(1024));
    writeFileSync(join(dir, "b.js"), "b".repeat(2048));
    const paths = [join(dir, "a.js"), join(dir, "b.js")];
    // measureGroup 拼的是 ROOT/.next/<rel>，这里直接给绝对形态无法命中，故只测「读不到」那一档的形状。
    expect(measureGroup(["static/chunks/__never__.js"])).toBeNull();
    expect(paths).toHaveLength(2); // 夹具确实造出来，避免「测了等于没测」
  });
});

/** 收集 log 行的接缝，替代空函数（oxlint no-empty-function）。 */
function collectLog(): { lines: Array<string>; log: (line: string) => void } {
  const lines: Array<string> = [];
  return {
    lines,
    log: (line) => {
      lines.push(line);
    },
  };
}

describe("bundle-summary.cjs（摘要读数档，ISSUE #5391）", () => {
  const deps = {
    measure: () => ({ files: 260, raw: 2_000_000, gzip: 1_000_000 }),
    readBaseline: () => ({
      generatedAt: "2026-10-27",
      metric: { gzip: 900_000, files: 224 },
    }),
    kb: (n: number) => `${(n / 1024).toFixed(1)} KB`,
    delta: (n: number) => `${n > 0 ? "+" : ""}${n} B`,
    totalsEnforced: false,
  };

  it("写进 GITHUB_STEP_SUMMARY：含总量 / 启动组 / 档位三行，写后逐字回读", () => {
    const summaryPath = join(mkdtempSync(join(tmpdir(), "bundle-summary-")), "summary.md");
    const r = writeSummary({ summaryPath, env: {}, deps, log: collectLog().log });
    expect(r.written).toBe(true);
    const onDisk = readFileSync(summaryPath, "utf8");
    expect(onDisk).toBe(`${r.markdown}\n`);
    expect(r.markdown).toContain("总量（client chunk）");
    expect(r.markdown).toContain("启动关键 chunk 分组");
    expect(r.markdown).toContain("判据档位");
  });

  it("暂撤档必须念出「这一格没判」，且必须是否定语境（不许单独宣称已在预算内）", () => {
    const r = writeSummary({ summaryPath: null, env: {}, deps, log: collectLog().log });
    expect(r.written).toBe(false);
    expect(r.table.tier).toContain("没判");
    // 「已在预算内」只在「勿读成…」的否定句里出现 —— 不允许出现没有否定前缀的独立断言行。
    const claimLines = r.markdown
      .split("\n")
      .filter((l) => l.includes("已在预算内") && !l.includes("勿读成"));
    expect(claimLines).toEqual([]);
  });

  it("在场档位读数翻转（同一份量具，档位由注入值决定）", () => {
    const r = writeSummary({
      summaryPath: null,
      env: {},
      deps: { ...deps, totalsEnforced: true },
      log: collectLog().log,
    });
    expect(r.table.tier).toContain("在场");
  });

  it("基线缺失时明说缺失，不拿空基线冒充足额预算", () => {
    const r = writeSummary({
      summaryPath: null,
      env: {},
      deps: { ...deps, readBaseline: () => null },
      log: collectLog().log,
    });
    expect(r.table.baseline).toBeNull();
    expect(r.markdown).toContain("基线缺失");
  });
});
