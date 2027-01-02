import { describe, expect, it } from "vitest";
import { findSelfTestViolations } from "../scripts/gates/check-gate-self-tests.cjs";

describe("check-gate-self-tests 判据", () => {
  it("正控：新加的无自测门禁既不在 tests 引用也不在台账 → 红", () => {
    const violations = findSelfTestViolations({
      files: ["check-new-gate.cjs"],
      ledger: { entries: {} },
      testsText: "",
    });
    expect(violations.some((v) => v.includes("check-new-gate.cjs"))).toBe(true);
  });

  it("有自测（tests 文本引用文件名）的门禁直接放行", () => {
    const violations = findSelfTestViolations({
      files: ["check-new-gate.cjs"],
      ledger: { entries: {} },
      testsText: "import { x } from '../scripts/gates/check-new-gate.cjs';\n",
    });
    expect(violations).toEqual([]);
  });

  it("负控：已登记状态 + 理由充足的存量无自测脚本放行", () => {
    const violations = findSelfTestViolations({
      files: ["scan-parts.cjs"],
      ledger: {
        entries: {
          "scan-parts.cjs": {
            status: "indirect",
            reason: "被已带自测的主判据直接 import 的拆件，随主判据用例间接覆盖",
          },
        },
      },
      testsText: "",
    });
    expect(violations).toEqual([]);
  });

  it("台账陈旧（条目对应的脚本已能在 tests 查到引用）→ 红", () => {
    const violations = findSelfTestViolations({
      files: ["scan-parts.cjs"],
      ledger: {
        entries: {
          "scan-parts.cjs": { status: "indirect", reason: "被主判据间接覆盖的拆件模块" },
        },
      },
      testsText: "scan-parts.cjs",
    });
    expect(violations.some((v) => v.includes("陈旧台账条目"))).toBe(true);
  });

  it("台账条目状态非法或理由过短 → 红", () => {
    const violations = findSelfTestViolations({
      files: ["a.cjs", "b.cjs"],
      ledger: {
        entries: {
          "a.cjs": { status: "unknown", reason: "足够的理由文字用于通过检查" },
          "b.cjs": { status: "indirect", reason: "太短" },
        },
      },
      testsText: "",
    });
    expect(violations.some((v) => v.includes("状态非法"))).toBe(true);
    expect(violations.some((v) => v.includes("理由不足"))).toBe(true);
  });
});
