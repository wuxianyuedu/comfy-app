/**
 * `scripts/gates/lint-exemptions.mjs` 的豁免读数：行内禁用按规则计数、文件级关闭（规则, 文件）对数、
 * 以及「已清 / 未清 / 回潮」三态汇总。
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  buildExemptionSummary,
  countDirectiveExemptions,
  countFileLevelExemptions,
} from "../scripts/gates/lint-exemptions.mjs";

describe("豁免读数（行内 + 文件级）", () => {
  it("行内禁用按规则计数（eslint/ 前缀归一、多规则各计一条）", () => {
    const root = mkdtempSync(path.join(tmpdir(), "lint-exemptions-"));
    try {
      mkdirSync(path.join(root, "src"), { recursive: true });
      writeFileSync(
        path.join(root, "src/a.ts"),
        [
          "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 测试夹具理由写够十二字",
          "// oxlint-disable-next-line eslint/eqeqeq, unicorn/no-negated-condition -- 两条规则同时禁止的理由",
          "const a = 1;",
        ].join("\n"),
      );
      const counts = countDirectiveExemptions(["src/a.ts"], root);
      expect(counts.get("typescript/no-unsafe-type-assertion")).toBe(1);
      expect(counts.get("eqeqeq")).toBe(1);
      expect(counts.get("unicorn/no-negated-condition")).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("文件级关闭按 (规则, 文件) 对数计：测试类 / 脚本类命中对应 override", () => {
    const counts = countFileLevelExemptions([
      "src/foo.ts",
      "tests/a.test.ts",
      "scripts/b.cjs",
      "e2e/c.spec.ts",
    ]);
    expect(counts.get("no-console")).toBe(3);
    expect(counts.get("max-lines")).toBe(2);
    expect(counts.get("typescript/no-var-requires")).toBe(1);
  });

  it("汇总三态：报错 0 + 豁免 > 0 = 未清；都 0 = 已清；有报错 = 回潮", () => {
    const summary = buildExemptionSummary(
      [{ rule: "no-console" }, { rule: "no-shadow" }, { rule: "curly" }],
      new Map([["no-console", 2]]),
      new Map([["no-console", 1]]),
      new Map([["curly", 1]]),
    );
    expect(summary).toEqual([
      {
        rule: "no-console",
        errors: 0,
        directives: 2,
        fileLevel: 1,
        exemptions: 3,
        status: "未清",
      },
      { rule: "no-shadow", errors: 0, directives: 0, fileLevel: 0, exemptions: 0, status: "已清" },
      { rule: "curly", errors: 1, directives: 0, fileLevel: 0, exemptions: 0, status: "回潮" },
    ]);
  });
});
