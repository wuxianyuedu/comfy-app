import { describe, expect, it } from "vitest";

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  judgeExemptionGrowth,
  hasExpiryDeclaration,
} = require("../scripts/gates/check-exemption-growth.cjs");

describe("check-exemption-growth", () => {
  it("净增为 0 时放行", () => {
    const r = judgeExemptionGrowth({
      diffText:
        "+// oxlint-disable no-console -- reason\n-// oxlint-disable no-console -- reason\n",
      message: "chore: move",
    });
    expect(r.ok).toBe(true);
  });

  it("净增 > 0 但无单号时拦截", () => {
    const r = judgeExemptionGrowth({
      diffText: "+// oxlint-disable-next-line no-console -- temp reason text\n",
      message: "fix: something",
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("没有单号");
  });

  it("净增 > 0 有单号但缺到期/清零批次时拦截", () => {
    const r = judgeExemptionGrowth({
      diffText: "+// oxlint-disable-next-line no-console -- temp reason text\n",
      message: "fix: something 对应单：123",
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("缺少到期");
  });

  it("净增 > 0 且带单号与到期时放行", () => {
    const r = judgeExemptionGrowth({
      diffText: "+// oxlint-disable-next-line no-console -- temp reason text\n",
      message: "fix: something 对应单：123 到期：2027-03-31",
    });
    expect(r.ok).toBe(true);
  });

  it("净增 > 0 且带单号与清零批次时放行", () => {
    const r = judgeExemptionGrowth({
      diffText: "+// oxlint-disable-next-line no-console -- temp reason text\n",
      message: "fix: something 对应单：123 清零批次：2027-Q2",
    });
    expect(r.ok).toBe(true);
  });

  it("新增行自身带 expiresOn 日期也算有到期", () => {
    const r = judgeExemptionGrowth({
      diffText:
        '+  // oxlint-disable-next-line no-console -- temp reason text expiresOn: "2027-03-31"\n',
      message: "fix: something 对应单：123",
    });
    expect(r.ok).toBe(true);
  });

  it("识别到期声明格式", () => {
    expect(hasExpiryDeclaration("到期：2027-03-31")).toBe(true);
    expect(hasExpiryDeclaration("清零批次：2027-Q2")).toBe(true);
    expect(hasExpiryDeclaration("expires: 2027-03-31")).toBe(true);
    expect(hasExpiryDeclaration("对应单：123")).toBe(false);
  });
});
