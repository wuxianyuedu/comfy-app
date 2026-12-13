/**
 * `pnpm dev:next`（ISSUE #6429）：四个出处的只读聚合。
 *
 * 这里钉的是这台读数器的**形状**，尤其最容易静默的那条纪律——「某源读不到」
 * 必须落 `unreadable`、**不得**折成「0 条 / ok」；以及它不判红（正常路径恒退 0）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildReading,
  main,
  parseCatalogPending,
  parseGaps,
  parseOpenIssues,
  parseRoadmapPhases,
  parseSlug,
} from "../scripts/dev-next/dev-next.mjs";

const GAPS = "docs/guides/PRODUCTION-GAPS.md";
const CATALOG = "docs/product/feature-catalog.md";
const ROADMAP = "docs/product/team-architecture-roadmap.md";

const GAPS_TEXT = [
  "## P0 — 安全/正确性",
  "- ~~旧项~~ **已修复**",
  "- [x] 已经勾掉的项",
  "- [ ] **P0-2 自动更新：等外部输入 —— 签名密钥对**",
  "      缩进的续行不是新的一条",
  "## P1 — 安全正确性与运维可见性",
  "- [ ] A1 鉴权默认关闭",
].join("\n");

const CATALOG_TEXT = [
  "| 编号 | 需求 | 状态 |",
  "| ---- | ---- | ---- |",
  "| FR-WS-01 | 工作区容器 | 已上线 |",
  "| FR-QE-02 | 执行器两档 | 灰度（开关默认 inline） |",
  "| FR-MC-04 | 应用更新 | 计划中（P0-2） |",
  "| FR-OLD-01 | 旧功能 | 已退役 |",
].join("\n");

const ROADMAP_TEXT = [
  "## 1. 结论摘要",
  "- 先质量、再团队、最后规模",
  "## 3. 阶段化迁移路径",
  "| 阶段 | 范围 | 前置条件 | 拆分方式 |",
  "| ---- | ---- | -------- | -------- |",
  "| ① 本机内 | 评审包导出 | 无 | 每能力一单 |",
  "| ② 团队基础 | RBAC | ①完成 | 拆三单 |",
].join("\n");

/** 跑一次 main 并收集它写到 stdout 的全文（用注入的 read，避免真读盘 / 联网）。 */
function captureMain(
  argv: Array<string>,
  io: Record<string, unknown>,
): { code: number; stdout: string } {
  const lines: Array<string> = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  const code = main(argv, io);
  spy.mockRestore();
  return { code, stdout: lines.join("") };
}

describe("parseSlug", () => {
  it("https / ssh / 尾斜杠 / .git 都解析出 组织/仓库，空值给 null", () => {
    expect(parseSlug("https://cnb.cool/org/repo")).toBe("org/repo");
    expect(parseSlug("https://cnb.cool/org/repo.git")).toBe("org/repo");
    expect(parseSlug("git@cnb.cool:org/repo.git")).toBe("org/repo");
    expect(parseSlug("https://cnb.cool/org/repo/")).toBe("org/repo");
    expect(parseSlug("")).toBeNull();
  });
});

describe("parseGaps", () => {
  it("只取未勾 `- [ ]`、按所在 P 段归组、加粗小标题优先，续行不算新条目", () => {
    expect(parseGaps(GAPS_TEXT)).toEqual([
      { priority: "P0", title: "P0-2 自动更新：等外部输入 —— 签名密钥对" },
      { priority: "P1", title: "A1 鉴权默认关闭" },
    ]);
  });
});

describe("parseCatalogPending", () => {
  it("留灰度 / 计划中，去已上线 / 已退役，跳过表头与分隔行", () => {
    const rows = parseCatalogPending(CATALOG_TEXT);
    expect(rows).toEqual([
      { id: "FR-QE-02", requirement: "执行器两档", status: "灰度（开关默认 inline）" },
      { id: "FR-MC-04", requirement: "应用更新", status: "计划中（P0-2）" },
    ]);
  });
});

describe("parseRoadmapPhases", () => {
  it("只读 §3 阶段表的第一 / 二列，跳过表头与分隔行", () => {
    const phases = parseRoadmapPhases(ROADMAP_TEXT);
    expect(phases).toEqual([
      { phase: "① 本机内", scope: "评审包导出" },
      { phase: "② 团队基础", scope: "RBAC" },
    ]);
  });
});

describe("parseOpenIssues", () => {
  it("按优先级再按号倒序排；非法 JSON 抛错（由调用方落 unreadable）", () => {
    const rows = parseOpenIssues(
      JSON.stringify({
        data: [
          { number: 5, title: "B", priority: "P2" },
          { number: 9, title: "A", priority: "P1" },
          { number: 7, title: "C", priority: "P1" },
          { number: 3, title: "D", priority: "" },
        ],
      }),
    );
    expect(rows.map((r) => r.number)).toEqual([9, 7, 5, 3]);
    expect(() => parseOpenIssues("not json")).toThrow();
  });
});

describe("buildReading", () => {
  it("四个出处都读到 ⇒ 各自 state ok、条数进 counts；--no-issues 下 issues 为 skipped", () => {
    const reading = buildReading({
      read: (rel: string) =>
        rel === GAPS
          ? GAPS_TEXT
          : rel === CATALOG
            ? CATALOG_TEXT
            : rel === ROADMAP
              ? ROADMAP_TEXT
              : null,
      includeIssues: false,
    });
    expect(reading.sources.gaps.state).toBe("ok");
    expect(reading.sources.catalog.state).toBe("ok");
    expect(reading.sources.roadmap.state).toBe("ok");
    expect(reading.sources.issues.state).toBe("skipped");
    expect(reading.counts).toEqual({ gaps: 2, catalog: 2, roadmap: 2, issues: 0 });
    expect(reading.anyUnreadable).toBe(false);
  });

  it("某源文件读不到 ⇒ unreadable 且 anyUnreadable，**不**折成 ok / 空", () => {
    const reading = buildReading({
      read: (rel: string) => (rel === GAPS ? null : rel === CATALOG ? CATALOG_TEXT : ROADMAP_TEXT),
      includeIssues: false,
    });
    expect(reading.sources.gaps.state).toBe("unreadable");
    expect(reading.sources.gaps.items).toEqual([]);
    expect(reading.anyUnreadable).toBe(true);
  });

  it("工单：cnb 取到则 ok；cnb 退非 0 ⇒ unreadable（不冒充 0 条）", () => {
    const okReading = buildReading({
      read: () => GAPS_TEXT,
      includeIssues: true,
      runGit: () => ({ ok: true, stdout: "https://cnb.cool/org/repo.git" }),
      runCnb: () => ({
        ok: true,
        stdout: JSON.stringify({ data: [{ number: 1, title: "t", priority: "P0" }] }),
      }),
    });
    expect(okReading.sources.issues.state).toBe("ok");
    expect(okReading.sources.issues.items).toHaveLength(1);

    const badReading = buildReading({
      read: () => GAPS_TEXT,
      includeIssues: true,
      runGit: () => ({ ok: true, stdout: "https://cnb.cool/org/repo.git" }),
      runCnb: () => ({ ok: false, stdout: "" }),
    });
    expect(badReading.sources.issues.state).toBe("unreadable");
    expect(badReading.sources.issues.items).toEqual([]);
  });
});

describe("main 的退码与话术", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("未知旗标退 2（这一格什么都没读，不是没有下一步）", () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(main(["--bogus"])).toBe(2);
    err.mockRestore();
  });

  it("--help / -h 退 0", () => {
    const got = captureMain(["--help"], {});
    expect(got.code).toBe(0);
    expect(got.stdout).toContain("用法");
    expect(captureMain(["-h"], {}).code).toBe(0);
  });

  it("--limit 非整数退 2", () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(main(["--limit", "abc"])).toBe(2);
    err.mockRestore();
  });

  it("--json：stdout 只有可解析 JSON、code 0；--no-issues 下 issues 为 skipped", () => {
    const got = captureMain(["--no-issues", "--json"], {
      read: (rel: string) =>
        rel === GAPS
          ? GAPS_TEXT
          : rel === CATALOG
            ? CATALOG_TEXT
            : rel === ROADMAP
              ? ROADMAP_TEXT
              : null,
    });
    expect(got.code).toBe(0);
    // 对 raw stdout 断言：JSON 形状 + 关键值 + 命令回显不外泄（`>>>` 会破掉「stdout 只有 JSON」）。
    expect(() => {
      JSON.parse(got.stdout);
    }).not.toThrow();
    expect(got.stdout).toContain('"code": 0');
    expect(got.stdout).toContain('"skipped"');
    expect(got.stdout).toContain('"gaps": 2');
    expect(got.stdout).not.toContain(">>>");
  });

  it("人读渲染：三源都读不到时点名「没读到」并声明 anyUnreadable，不写成「没有下一步」", () => {
    const got = captureMain(["--no-issues", "--limit", "0"], { read: () => null });
    expect(got.code).toBe(0);
    expect(got.stdout).toContain("没读到");
    expect(got.stdout).toContain("有出处没读到");
  });
});
