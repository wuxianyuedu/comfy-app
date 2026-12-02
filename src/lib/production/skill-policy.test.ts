/**
 * Skill 策略绑定（ISSUE #5516 / G-AG / #5486）：版本化策略按项目 / 系列绑定、命中链追溯的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { skillPolicyChain, skillPolicyFor } from "./skill-policy";
import type { SkillPolicy } from "./skill-policy";

const policies: Array<SkillPolicy> = [
  { projectId: "", seriesId: "", styleSkill: "global", version: 1 },
  { projectId: "p1", seriesId: "", styleSkill: "project", version: 1 },
  { projectId: "", seriesId: "s1", styleSkill: "series", version: 1 },
  { projectId: "p1", seriesId: "s1", styleSkill: "exact", version: 2 },
  { projectId: "p1", seriesId: "s1", styleSkill: "exact-v3", version: 3 },
];

describe("skillPolicyFor", () => {
  it("项目 + 系列同时绑定优先级最高；同级取最高版本", () => {
    expect(skillPolicyFor(policies, { projectId: "p1", seriesId: "s1" })?.styleSkill).toBe(
      "exact-v3",
    );
  });

  it("只绑定单维时按具体维度生效", () => {
    expect(skillPolicyFor(policies, { projectId: "p1", seriesId: "s2" })?.styleSkill).toBe(
      "project",
    );
    expect(skillPolicyFor(policies, { projectId: "p2", seriesId: "s1" })?.styleSkill).toBe(
      "series",
    );
  });

  it("无精确绑定回落全局默认；无命中返回 null", () => {
    expect(skillPolicyFor(policies, { projectId: "p2", seriesId: "s2" })?.styleSkill).toBe(
      "global",
    );
    expect(skillPolicyFor([], { projectId: "p1", seriesId: "s1" })).toBeNull();
  });
});

describe("skillPolicyChain", () => {
  it("返回命中链：具体维度优先、同级版本降序（变更可追溯）", () => {
    const chain = skillPolicyChain(policies, { projectId: "p1", seriesId: "s1" });
    expect(chain.map((policy) => policy.styleSkill)).toEqual([
      "exact-v3",
      "exact",
      "project",
      "series",
      "global",
    ]);
  });
});
