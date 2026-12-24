import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);
const RULES_PATH = "../scripts/gates/file-structure-rules.cjs";

function loadRules(value: unknown): { DOMAIN_EXEMPT: Set<string>; DOMAINS: Array<string> } {
  if (typeof value !== "object" || value === null) {
    throw new Error("file-structure-rules 出口不是对象");
  }
  const expose = "DOMAIN_EXEMPT" in value ? value.DOMAIN_EXEMPT : null;
  const domains = "DOMAINS" in value ? value.DOMAINS : null;
  if (!(expose instanceof Set) || !Array.isArray(domains)) {
    throw new Error("file-structure-rules 缺 DOMAIN_EXEMPT / DOMAINS");
  }
  const entries = [...expose].filter((item): item is string => typeof item === "string");
  const listed = domains.filter((item): item is string => typeof item === "string");
  return { DOMAIN_EXEMPT: new Set(entries), DOMAINS: listed };
}

const rules = loadRules(requireCjs(RULES_PATH));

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
