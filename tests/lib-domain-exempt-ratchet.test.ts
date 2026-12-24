import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);
const RULES_PATH = "../scripts/gates/file-structure-rules.cjs";
const rules: { DOMAIN_EXEMPT: Set<string>; DOMAINS: Array<string> } = requireCjs(RULES_PATH);

describe("src/lib 根目录豁免表只减不增（7127）", () => {
  it("豁免表条数不得超过收口后的基线 56", () => {
    expect(rules.DOMAIN_EXEMPT.size).toBeLessThanOrEqual(56);
  });

  it("三簇归域后的子域名已登记", () => {
    for (const domain of ["async", "skills", "sqlite"]) {
      expect(rules.DOMAINS).toContain(domain);
    }
  });
});
