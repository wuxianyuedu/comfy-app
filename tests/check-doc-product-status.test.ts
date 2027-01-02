// @affected-source docs/product/
/**
 * 产品需求状态的单一事实源判据自检：锁住 `scripts/gates/doc-product-status-consistency.cjs`
 * （`pnpm doc:check` 的一族）。
 *
 * 现场：同一批 FR-TM 需求在四份产品文档里各写一份状态，互相矛盾且冒出词表外的写法
 * （「部分上线」不在 catalog §1 那张五词表里；同一文件 §3 把 FR-TM-03~05 归在「计划中」，
 * §2 状态列却写着另一个词）。判据存在 ≠ 会红，所以每个分支都用真脚本 + 一次性克隆正控。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  GAP_GROUPS,
  judgeProductStatusConsistency,
  readVocab,
  statusWord,
} from "../scripts/gates/doc-product-status-consistency.cjs";
import { createDocGateProbe } from "./helpers/probe-worktree.ts";

const REAL_ROOT = process.cwd();
/** 一次性克隆：判据脚本与文档都从它里面读 / 写，真实工作树一次不被写。 */
const PROBE = createDocGateProbe(REAL_ROOT);
const REPO_ROOT = PROBE.dir;
const CHECK = join(REPO_ROOT, "scripts", "gates/check-doc-references.cjs");
const CATALOG_DOC = "docs/product/feature-catalog.md";
const SPECS_DOC = "docs/product/feature-specs/specs-25-tm.md";
const ROADMAP_DOC = "docs/product/team-architecture-roadmap.md";

afterAll(() => {
  PROBE.dispose();
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** `execFileSync` 抛出的失败对象：逐字段 `typeof` 收窄，脏值按既有默认回落。 */
function execFailure(error: unknown): { code: number; output: string } {
  const fields = isRecord(error) ? error : null;
  const status = fields?.["status"];
  const stdout = fields?.["stdout"];
  const stderr = fields?.["stderr"];
  return {
    code: typeof status === "number" ? status : 1,
    output: `${typeof stdout === "string" ? stdout : ""}${typeof stderr === "string" ? stderr : ""}`,
  };
}

function runCheck(): { code: number; output: string } {
  try {
    const output = execFileSync(process.execPath, [CHECK], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, output };
  } catch (error) {
    return execFailure(error);
  }
}

/** 写完读回核对（Windows 上刚被读过的文件会短暂占用）。 */
function writeText(abs: string, text: string): void {
  let lastError = "";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      writeFileSync(abs, text, "utf8");
      if (readFileSync(abs, "utf8") === text) {
        return;
      }
      lastError = "写回后读回的内容与预期不一致";
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  throw new Error(`写入失败（重试 8 次仍未成功）：${abs} —— ${lastError}`);
}

function docText(rel: string): string {
  return readFileSync(join(REPO_ROOT, rel), "utf8");
}

/** 把文档里第一处 `from` 换成 `to`，跑一次真脚本再还原。 */
function withDocProbe(
  doc: string,
  from: string,
  to: string,
): { changed: boolean; code: number; output: string } {
  const target = join(REPO_ROOT, doc);
  const original = readFileSync(target, "utf8");
  expect(original, `探针锚点不在文档里了：${doc} —— ${from}`).toContain(from);
  writeText(target, original.replace(from, to));
  try {
    const run = runCheck();
    return { ...run, changed: true };
  } finally {
    writeText(target, original);
  }
}

/** `main()` 里那一行是不是**独立语句**（注掉后仍含同一段字面量，`toContain` 会误判成在场）。 */
function isCalledInMain(script: string, call: string): boolean {
  const mainBody = script.slice(script.indexOf("function main()"));
  const escaped = call.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  return new RegExp(`^[ \\t]*${escaped};$`, "m").test(mainBody);
}

describe("需求状态词表（catalog §1 是唯一出处）", () => {
  it("词表从 feature-catalog.md §1 现读，五词封闭", () => {
    const vocab = readVocab(docText(CATALOG_DOC));
    expect(vocab).toEqual(["已上线", "灰度", "部分实现", "计划中", "已退役"]);
  });

  it("首词判定：词表外写法返回 null（「部分上线」不是状态词）", () => {
    const vocab = readVocab(docText(CATALOG_DOC)) ?? [];
    expect(statusWord("部分实现（服务端已落地）", vocab)).toBe("部分实现");
    expect(statusWord("**已上线**——含边界", vocab)).toBe("已上线");
    expect(statusWord("部分上线", vocab)).toBeNull();
  });
});

describe("判据已接入 doc:check 的 main（定义了却没人调用 = 没有执行者）", () => {
  it("checkProductStatusConsistency(problems) 是一条独立语句", () => {
    const script = readFileSync(CHECK, "utf8");
    expect(script).toContain('require("./doc-product-status-consistency.cjs")');
    expect(isCalledInMain(script, "checkProductStatusConsistency(problems)")).toBe(true);
  });
});

describe("纯判定（夹具喂文档，不碰仓库）", () => {
  const CATALOG_OK = [
    "**状态词表**：",
    "",
    "| 状态     | 词义 |",
    "| -------- | ---- |",
    "| 已上线   | 可用 |",
    "| 灰度     | 部分 |",
    "| 部分实现 | 半成品 |",
    "| 计划中   | 未做 |",
    "| 已退役   | 撤了 |",
    "",
    "## 2. 分域需求总表",
    "",
    "| 编号 | 需求 | 状态 |",
    "| --- | --- | --- |",
    "| FR-XX-01 | 甲 | 已上线 |",
    "| FR-XX-02 | 乙 | 部分实现 |",
    "",
    "## 3. 已知缺口与问题索引",
    "",
    "**非「已上线」的需求**：",
    "",
    "- **灰度**：暂无。",
    "- **部分实现**：FR-XX-02（还差界面）。",
    "- **计划中**：暂无。",
  ].join("\n");
  const SPECS_OK = [
    "#### FR-XX-01 甲",
    "",
    "- 状态：已上线",
    "",
    "#### FR-XX-02 乙",
    "",
    "- 状态：部分实现（服务端已落地）",
  ].join("\n");
  const ROADMAP_OK = [
    "## 4. 登记",
    "",
    "| 编号 | 需求 | 状态 |",
    "| --- | --- | --- |",
    "| FR-XX-01 | 甲 | 已上线 |",
    "| FR-XX-02 | 乙 | 部分实现 |",
  ].join("\n");

  it("三处一致 ⇒ 零问题", () => {
    expect(
      judgeProductStatusConsistency({
        catalog: CATALOG_OK,
        specs: SPECS_OK,
        roadmap: ROADMAP_OK,
      }),
    ).toEqual([]);
  });

  it("目录表用词表外写法（部分上线）⇒ 红并点名该编号", () => {
    const problems = judgeProductStatusConsistency({
      catalog: CATALOG_OK.replace("| FR-XX-02 | 乙 | 部分实现 |", "| FR-XX-02 | 乙 | 部分上线 |"),
      specs: SPECS_OK,
      roadmap: ROADMAP_OK,
    });
    expect(problems.some((p) => p.includes("FR-XX-02") && p.includes("部分上线"))).toBe(true);
  });

  it("specs 与目录表同编号不同状态 ⇒ 红", () => {
    const problems = judgeProductStatusConsistency({
      catalog: CATALOG_OK,
      specs: SPECS_OK.replace("- 状态：部分实现（服务端已落地）", "- 状态：计划中"),
      roadmap: ROADMAP_OK,
    });
    expect(problems.some((p) => p.includes("FR-XX-02") && p.includes("计划中"))).toBe(true);
  });

  it("路线图登记表与目录表不同状态 ⇒ 红", () => {
    const problems = judgeProductStatusConsistency({
      catalog: CATALOG_OK,
      specs: SPECS_OK,
      roadmap: ROADMAP_OK.replace("| FR-XX-02 | 乙 | 部分实现 |", "| FR-XX-02 | 乙 | 已上线 |"),
    });
    expect(problems.some((p) => p.includes("FR-XX-02") && p.includes("§4"))).toBe(true);
  });

  it("§3 归组与 §2 状态列矛盾 ⇒ 红（两个方向各一条）", () => {
    const misgrouped = judgeProductStatusConsistency({
      catalog: [
        CATALOG_OK.replace("- **部分实现**：FR-XX-02（还差界面）。", "- **部分实现**：暂无。"),
        "",
      ].join("\n"),
      specs: SPECS_OK,
      roadmap: ROADMAP_OK,
    });
    expect(misgrouped.some((p) => p.includes("FR-XX-02") && p.includes("§3"))).toBe(true);

    const wrongGroup = judgeProductStatusConsistency({
      catalog: CATALOG_OK.replace("- **计划中**：暂无。", "- **计划中**：FR-XX-02（还没接界面）。"),
      specs: SPECS_OK,
      roadmap: ROADMAP_OK,
    });
    expect(wrongGroup.some((p) => p.includes("FR-XX-02") && p.includes("计划中"))).toBe(true);
  });

  it("词表表读不到 / 总表一条都没读到 ⇒ 红（fail-closed，不冒充一致）", () => {
    expect(
      judgeProductStatusConsistency({
        catalog: "# 空文档",
        specs: SPECS_OK,
        roadmap: ROADMAP_OK,
      })[0],
    ).toContain("状态词表");
    expect(
      judgeProductStatusConsistency({
        catalog: CATALOG_OK.replaceAll(/^\| FR-.*$/gm, ""),
        specs: SPECS_OK,
        roadmap: ROADMAP_OK,
      })[0],
    ).toContain("§2 总表");
  });

  it("§3 的三组是 `灰度 / 部分实现 / 计划中`（已上线与已退役不进缺口索引）", () => {
    expect([...GAP_GROUPS]).toEqual(["灰度", "部分实现", "计划中"]);
  });
});

describe("真仓库 + 一次性克隆的正控", () => {
  it("当前仓库基线为绿（且有 FR 行，绿不是空转）", () => {
    const { code, output } = runCheck();
    expect(code, output).toBe(0);
    expect(
      readFileSync(join(REPO_ROOT, CATALOG_DOC), "utf8").match(/^\| FR-[A-Z]+-\d+ /gm)?.length ?? 0,
    ).toBeGreaterThan(100);
  }, 120_000);

  it("把目录表一条状态改成词表外的词 ⇒ doc:check 红并点名该编号", { timeout: 120_000 }, () => {
    const catalog = docText(CATALOG_DOC);
    const row = /^\| (?<id>FR-TM-03) \|[^|]*\|\s*(?<status>部分实现)\s*\|$/m.exec(catalog);
    expect(row, "探针锚点不在文档里了（FR-TM-03 行变了？）").not.toBeNull();
    const { code, output } = withDocProbe(
      CATALOG_DOC,
      row?.[0] ?? "",
      (row?.[0] ?? "").replace("部分实现", "部分上线"),
    );
    expect(code, "词表外写法必须让 doc:check 红").not.toBe(0);
    expect(output).toContain("FR-TM-03");
    expect(output).toContain("部分上线");
  });

  it(
    "把 specs 里同编号的状态改成另一个词表内的词 ⇒ doc:check 红（同编号不允许两种状态）",
    { timeout: 120_000 },
    () => {
      const { code, output } = withDocProbe(
        SPECS_DOC,
        "- 状态：部分实现（服务端 RBAC 矩阵与对象级强制已落地；身份入口 / 角色管理界面待接）",
        "- 状态：计划中（探针改坏）",
      );
      expect(code, "同编号两种状态必须让 doc:check 红").not.toBe(0);
      expect(output).toContain("FR-TM-03");
      /* 点名的是分域篇本身 —— 状态判据读的是 26 篇分域详述，不是空壳主篇。 */
      expect(output).toContain("specs-25-tm.md");
    },
  );

  it("把路线图 §4 登记表的一条状态改掉 ⇒ doc:check 红并点名本篇", { timeout: 120_000 }, () => {
    const roadmap = docText(ROADMAP_DOC);
    const row = /^\| FR-TM-05 \|[^|]*\|\s*部分实现\s*\|$/m.exec(roadmap);
    expect(row, "探针锚点不在文档里了（FR-TM-05 行变了？）").not.toBeNull();
    const { code, output } = withDocProbe(
      ROADMAP_DOC,
      row?.[0] ?? "",
      (row?.[0] ?? "").replace("部分实现", "已上线"),
    );
    expect(code, "路线图与目录表状态不一致必须让 doc:check 红").not.toBe(0);
    expect(output).toContain("FR-TM-05");
    expect(output).toContain("team-architecture-roadmap.md");
  });
});
