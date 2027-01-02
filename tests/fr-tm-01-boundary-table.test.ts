/** FR-TM-01 边界表与阶段出口判据的文档漂移守卫：核对不变量、必须改项、阶段映射与身份入口现态。 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const ROADMAP = readFileSync(path.join(ROOT, "docs/product/team-architecture-roadmap.md"), "utf8");
const SPECS = readFileSync(path.join(ROOT, "docs/product/feature-specs/specs-25-tm.md"), "utf8");

function subsection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  expect(start, `缺少小节 ${heading}`).toBeGreaterThanOrEqual(0);
  const after = text.slice(start + heading.length);
  const end = after.search(/\n#{2,3} /);
  return end === -1 ? text.slice(start) : text.slice(start, start + heading.length + end);
}

function rowsOf(section: string): Array<Array<string>> {
  const lines = section.split(/\r?\n/).filter((line) => line.trim().startsWith("|"));
  expect(lines.length).toBeGreaterThanOrEqual(4);
  return lines.slice(2).map((line) =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim()),
  );
}

function cellAt(row: Array<string> | undefined, index: number): string {
  return row?.[index] ?? "";
}

function frTm01Section(text: string): string {
  const start = text.indexOf("#### FR-TM-01");
  expect(start).toBeGreaterThanOrEqual(0);
  const next = text.indexOf("\n#### ", start + 1);
  return text.slice(start, next === -1 ? undefined : next);
}

describe("FR-TM-01 团队形态边界表", () => {
  const boundary = subsection(ROADMAP, "### 2.1 边界表");
  const rows = rowsOf(boundary);
  const identity = subsection(ROADMAP, "### 2.2 身份入口");
  const stages = subsection(ROADMAP, "## 3. 阶段化迁移路径");
  const exits = subsection(ROADMAP, "### 3.1 阶段出口判据");

  it("边界表逐项区分本机不变量与团队必须改项", () => {
    expect(new Set(rows.map((row) => cellAt(row, 0)))).toEqual(new Set(["不变量", "必须改"]));
    const invariantItems = rows
      .filter((row) => cellAt(row, 0) === "不变量")
      .map((row) => cellAt(row, 1));
    for (const keyword of ["SQLite", "产物目录布局", "数据模型"]) {
      expect(invariantItems.some((item) => item.includes(keyword))).toBe(true);
    }
    const mutableItems = rows
      .filter((row) => cellAt(row, 0) === "必须改")
      .map((row) => cellAt(row, 1));
    for (const keyword of ["身份入口", "存储位置", "队列归属", "审批", "分享"]) {
      expect(mutableItems.some((item) => item.includes(keyword))).toBe(true);
    }
    for (const row of rows) {
      expect(row).toHaveLength(7);
      expect(cellAt(row, 4).length).toBeGreaterThan(0);
      expect(cellAt(row, 6).length).toBeGreaterThan(0);
    }
  });

  it("FR-TM-02 ~ 07 都能在边界表指到自己的阶段与前置", () => {
    const expected: Array<[string, string]> = [
      ["FR-TM-02", "①"],
      ["FR-TM-03", "②"],
      ["FR-TM-04", "②"],
      ["FR-TM-05", "②"],
      ["FR-TM-06", "③"],
      ["FR-TM-07", "③"],
    ];
    for (const [fr, stage] of expected) {
      const matched = rows.filter(
        (row) =>
          cellAt(row, 5) === fr && cellAt(row, 4).includes(stage) && cellAt(row, 6).length > 0,
      );
      expect(matched.length, `${fr} 缺阶段 ${stage} 的边界行`).toBeGreaterThan(0);
    }
  });

  it("身份入口写进路线并标为阶段 ② 第一项，不是回滚现有单用户路径", () => {
    const identityRow = rows.find((row) => cellAt(row, 1).includes("身份入口"));
    expect(identityRow).toBeDefined();
    expect(cellAt(identityRow, 0)).toBe("必须改");
    expect(cellAt(identityRow, 4)).toContain("②");
    expect(cellAt(identityRow, 3)).toContain("登录");
    expect(cellAt(identityRow, 3)).toContain("不是回滚");
    expect(identity).toContain("无登录");
    expect(identity).toContain("登录页");
    expect(identity).toContain("身份入口");
    expect(identity).toContain("不是回滚");
    expect(stages).toContain("身份入口");
    expect(stages).toContain("host 档");
  });

  it("三阶段都有出口判据，阶段 ③ 要求真实多机环境读数", () => {
    const exitRows = rowsOf(exits);
    expect(exitRows).toHaveLength(3);
    for (const stage of ["①", "②", "③"]) {
      expect(exitRows.some((row) => cellAt(row, 0).includes(stage))).toBe(true);
    }
    const stage1 = exitRows.find((row) => cellAt(row, 0).includes("①"));
    const stage2 = exitRows.find((row) => cellAt(row, 0).includes("②"));
    const stage3 = exitRows.find((row) => cellAt(row, 0).includes("③"));
    expect(cellAt(stage1, 1)).toContain("FR-TM-02");
    expect(cellAt(stage2, 1)).toContain("身份入口");
    expect(cellAt(stage3, 1)).toContain("真实多机环境");
    expect(cellAt(stage3, 1)).toContain("读数");
  });

  it("FR-TM-01 规格条同步登记边界表、身份入口与阶段出口判据", () => {
    const spec = frTm01Section(SPECS).replaceAll(/\s+/g, "");
    expect(spec).toContain("状态：计划中");
    expect(spec).toContain("§2.1");
    expect(spec).toContain("§2.2");
    expect(spec).toContain("§3.1");
    expect(spec).toContain("边界表");
    expect(spec).toContain("身份入口");
    expect(spec).toContain("无登录流程");
    expect(spec).toContain("出口判据");
    expect(spec).toContain("真实多机环境");
  });
});
