/**
 * Prompt / Style Lint（ISSUE #5517 / G-AI-GOV / #5486）：规则命中与定位的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { promptLintIssues, PROMPT_LINT_RULE_KINDS } from "./prompt-lint";

describe("promptLintIssues", () => {
  it("禁词 / 必含项 / 角色名 / 术语 / 负面词规则各给可读问题", () => {
    const issues = promptLintIssues(
      [{ id: "shot-1", negativePrompt: "畸变", prompt: "赛博雨夜，少女撑伞" }],
      [
        { code: "no-glitch", kind: "banned", terms: ["故障"] },
        { code: "need-scene", kind: "required", terms: ["清晨"] },
        { code: "character", kind: "character", terms: [] },
        { code: "shot-term", kind: "terminology", terms: ["特写", "中景"] },
        { code: "negative", kind: "negative", terms: ["畸变", "闪烁"] },
      ],
    );
    expect(issues.map((issue) => issue.message)).toEqual([
      "必含项「清晨」缺失",
      "镜头术语缺失：请包含 特写 / 中景 之一",
      "负面词「闪烁」未写入负面提示词",
    ]);
    expect(issues.every((issue) => issue.shotId === "shot-1")).toBe(true);
  });

  it("角色名绑定：提示词缺角色名给建议", () => {
    const issues = promptLintIssues(
      [{ characterNames: ["小满"], id: "shot-2", prompt: "空巷" }],
      [{ code: "role-binding", kind: "character", terms: [] }],
    );
    expect(issues).toEqual([
      { code: "role-binding", message: "角色名「小满」未绑定进提示词", shotId: "shot-2" },
    ]);
  });

  it("禁词命中给规则 + 镜头 + 词定位", () => {
    const issues = promptLintIssues(
      [{ id: "shot-3", prompt: "含故障的画面" }],
      [{ code: "no-glitch", kind: "banned", terms: ["故障"] }],
    );
    expect(issues).toEqual([
      { code: "no-glitch", message: "禁词「故障」出现在提示词里，请替换", shotId: "shot-3" },
    ]);
  });
});

describe("PROMPT_LINT_RULE_KINDS", () => {
  it("5 类规则都在场", () => {
    expect(PROMPT_LINT_RULE_KINDS).toHaveLength(5);
  });
});
