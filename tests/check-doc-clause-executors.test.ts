/**
 * `scripts/gates/doc-clause-executors.cjs` 的判据：规范里以 `**判据一句话**：` / `**拆分阈值**：`
 * 起头的条款，要么点名在盘执行者脚本，要么标「仅评审」并进清单（规范 19 章 §19.2 第 5 条）。
 * 走纯函数喂假数据 —— 真仓库那一天绿只证明「今天一致」，证明不了「没有第三种状态」会不会红。
 */
import { describe, expect, it } from "vitest";

import {
  extractClauses,
  judgeClauses,
  judgeLedgerGrowth,
} from "../scripts/gates/doc-clause-executors.cjs";

/** `judgeClauses` 的清单条目形状（`why` 是判断，判据不读它，但清单里必须有）。 */
const entry = (doc: string, section: string) => ({ doc, section, why: "测试夹具" });

describe("extractClauses —— 两种固定起头形态", () => {
  it("认 `**判据一句话**：` 与 `**拆分阈值**：`，段落到下一个空行 / 标题为止", () => {
    const text = [
      "### 12.18 复用优先",
      "",
      "**判据一句话**：先 grep 再写。",
      "第二行仍属这一段。",
      "",
      "别的散文。",
      "**拆分阈值**：超过 200 行 → 拆。",
      "",
    ].join("\n");
    const clauses = extractClauses("docs/x.md", text);
    expect(clauses).toHaveLength(2);
    expect(clauses[0]).toMatchObject({ section: "12.18", line: 3, kind: "判据一句话" });
    expect(clauses[0]?.text).toContain("第二行仍属这一段");
    expect(clauses[1]?.kind).toBe("拆分阈值");
  });

  it("段内代码块 / 表格里出现同样字样不算新条款", () => {
    const text = "**判据一句话**：示例里写着 `**判据一句话**：` 不算第二条。\n";
    expect(extractClauses("docs/x.md", text)).toHaveLength(1);
  });
});

describe("judgeClauses —— 没有第三种状态", () => {
  const source = (text: string) => [{ doc: "docs/x.md", text: `### 4.1 标题\n\n${text}\n` }];

  it("点名在盘执行者脚本 ⇒ 通过", () => {
    const problems = judgeClauses({
      sources: source("**判据一句话**：某规则。\n执行者 = `scripts/gates/check-x.cjs`。"),
      ledger: { clauses: [] },
      existsFn: (p: string) => p === "scripts/gates/check-x.cjs",
    });
    expect(problems).toEqual([]);
  });

  it("既没点名在盘执行者、也没标「仅评审」⇒ 红，并给出两条出路", () => {
    const problems = judgeClauses({
      sources: source("**判据一句话**：某规则，超过 10 就要拆。"),
      ledger: { clauses: [] },
      existsFn: () => false,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("docs/x.md:3");
    expect(problems[0]).toContain("没有第三种状态");
    expect(problems[0]).toContain("仅评审");
  });

  it("点名的脚本不在盘 ⇒ 不算执行者（路径漂了 = 没有执行者）", () => {
    const problems = judgeClauses({
      sources: source("**判据一句话**：某规则。\n由 `scripts/gates/check-gone.cjs` 判。"),
      ledger: { clauses: [] },
      existsFn: () => false,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("没有第三种状态");
  });

  it("标「仅评审」但没进清单 ⇒ 红（清单是唯一出处）", () => {
    const problems = judgeClauses({
      sources: source("**判据一句话**：某规则。\n**仅评审**：今天没有判据。"),
      ledger: { clauses: [] },
      existsFn: () => false,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("没进");
  });

  it("标「仅评审」且登记在清单 ⇒ 通过", () => {
    const problems = judgeClauses({
      sources: source("**判据一句话**：某规则。\n**仅评审**：今天没有判据。"),
      ledger: { clauses: [entry("docs/x.md", "4.1")] },
      existsFn: () => false,
    });
    expect(problems).toEqual([]);
  });

  it("清单条目对应的条款已接了执行者却还留在清单里 ⇒ 红（双向）", () => {
    const problems = judgeClauses({
      sources: source("**判据一句话**：某规则。\n执行者 = `scripts/gates/check-x.cjs`。"),
      ledger: { clauses: [entry("docs/x.md", "4.1")] },
      existsFn: (p: string) => p === "scripts/gates/check-x.cjs",
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("还留在「仅评审」清单里");
  });

  it("清单里的过期条目（条款已删）⇒ 红", () => {
    const problems = judgeClauses({
      sources: [{ doc: "docs/x.md", text: "### 4.1 标题\n\n没有条款了。\n" }],
      ledger: { clauses: [entry("docs/x.md", "4.1")] },
      existsFn: () => true,
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("对不上");
  });
});

describe("judgeLedgerGrowth —— 「仅评审」清单只减不增", () => {
  it("涨了 ⇒ 红", () => {
    const problems = judgeLedgerGrowth({ baseCount: 7, currentCount: 8 });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("只减不增");
  });

  it("持平 / 减少 ⇒ 通过", () => {
    expect(judgeLedgerGrowth({ baseCount: 7, currentCount: 7 })).toEqual([]);
    expect(judgeLedgerGrowth({ baseCount: 7, currentCount: 6 })).toEqual([]);
  });

  it("没有可比基线 ⇒ 不误伤（与文件棘轮同一条口径）", () => {
    expect(judgeLedgerGrowth({ baseCount: null, currentCount: 8 })).toEqual([]);
  });
});
