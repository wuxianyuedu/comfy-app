/**
 * run 规划器的剧本拆场守卫：拆不出可用场景时停在剧本阶段并给出原因。
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_PRODUCTION_RUN, planNextRunAction, toRunView } from "./run-types";

describe("planNextRunAction · 剧本不可拆", () => {
  it("toRunView 标出拆场问题；规划器在剧本阶段 await_approval 并带原因", () => {
    const view = toRunView({
      scriptMarkdown: "## 场景1 · 咖啡馆\nV1 小满：你终于来了。",
    });
    expect(view.scriptSceneIssues?.length ?? 0).toBeGreaterThan(0);
    expect((view.scriptSceneIssues ?? []).join("；")).toContain("缺少可视觉化的动作描述");
    for (const autoReview of [false, true]) {
      const action = planNextRunAction(view, {
        ...DEFAULT_PRODUCTION_RUN,
        autoReview,
        status: "running",
      });
      expect(action).toMatchObject({ kind: "await_approval", stage: "script" });
      const reason = action.kind === "await_approval" ? (action.reason ?? "") : "";
      expect(reason).toContain("剧本不可拆");
      expect(reason).toContain("缺少可视觉化的动作描述");
    }
  });

  it("可拆剧本不触发守卫", () => {
    const view = toRunView({
      scriptMarkdown: "## 场景1 · 咖啡馆\nΔ 小满推门而入，雨水顺着伞尖滴落。",
    });
    expect(view.scriptSceneIssues).toBeUndefined();
    expect(
      planNextRunAction(view, {
        ...DEFAULT_PRODUCTION_RUN,
        status: "running",
      }).kind,
    ).toBe("extract_characters");
  });
});
