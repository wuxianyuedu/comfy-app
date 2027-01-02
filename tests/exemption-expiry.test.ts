import { describe, expect, it } from "vitest";

import { collectExpiryFindings } from "../scripts/gates/check-exemption-expiry.mjs";

describe("check-exemption-expiry", () => {
  it("当前仓库挂账条目都有到期且未过期", () => {
    const r = collectExpiryFindings(new Date("2027-01-02T00:00:00Z"));
    expect(r.total).toBeGreaterThan(0);
    expect(r.missing).toBe(0);
    expect(r.expired).toBe(0);
    expect(r.bad).toEqual([]);
  });

  it("超过到期日的挂账会被判红并点名", () => {
    const r = collectExpiryFindings(new Date("2028-01-01T00:00:00Z"));
    expect(r.expired).toBeGreaterThan(0);
    expect(r.bad[0]?.reason).toContain("已过期");
    expect(r.bad[0]?.file).toContain("oxlint-react-doctor-ledger-p");
    expect(r.bad[0]?.expiresOn).toBeTruthy();
  });
});
