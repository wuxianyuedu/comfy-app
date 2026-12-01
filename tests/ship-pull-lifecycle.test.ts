/** PR 生命周期三态（ISSUE #5458）。防的错法：把「关闭未合并」与「还开着在等」
 * 压成同一个 `is_merged=false` —— 两者的下一动作相反（后者等 CI，前者别再当工作），
 * 而平台删分支的钩子对两者一律拒，报错还写着「有打开的 Pull Request」。
 * 钉三点：① 三态只由 `is_merged` / `state` 两件原值折出，落地判据仍是 `is_merged`；
 * ② 缺键不猜（`unknown`），`state` 缺键按 open 读（不给读数加戏）；
 * ③ 「出口」那句话只在 `closed-unmerged` / `unknown` 上给。
 */
import { describe, expect, it } from "vitest";
import {
  pullLifecycleOf,
  pullLifecycleNote,
  pullLifecycleText,
} from "../scripts/ship/ship-pull-lifecycle.mjs";

describe("pullLifecycleOf：三态只由两件原值折出", () => {
  it("is_merged=true ⇒ merged（state 写 closed 也不改）", () => {
    expect(pullLifecycleOf({ isMergedTri: "merged", state: "closed" })).toBe("merged");
    expect(pullLifecycleOf({ isMergedTri: "merged", state: "open" })).toBe("merged");
  });

  it("state=closed 且没合并 ⇒ closed-unmerged（#5451 的现场）", () => {
    expect(pullLifecycleOf({ isMergedTri: "not_merged", state: "closed" })).toBe("closed-unmerged");
  });

  it("还开着 ⇒ open；state 缺键按 open 读（不给读数加戏）", () => {
    expect(pullLifecycleOf({ isMergedTri: "not_merged", state: "open" })).toBe("open");
    expect(pullLifecycleOf({ isMergedTri: "not_merged", state: "unknown" })).toBe("open");
    expect(pullLifecycleOf({ isMergedTri: "not_merged" })).toBe("open");
  });

  it("is_merged 缺键 ⇒ unknown（#3059：缺键不按 false 读）", () => {
    expect(pullLifecycleOf({ isMergedTri: "unknown", state: "closed" })).toBe("unknown");
    expect(pullLifecycleOf(null)).toBe("unknown");
    expect(pullLifecycleOf(undefined)).toBe("unknown");
  });

  it("老调用形状（只给 isMerged 布尔）照样判得出来", () => {
    expect(pullLifecycleOf({ isMerged: true, state: "closed" })).toBe("merged");
    expect(pullLifecycleOf({ isMerged: false, state: "closed" })).toBe("closed-unmerged");
    expect(pullLifecycleOf({ isMerged: false, state: "open" })).toBe("open");
  });
});

describe("pullLifecycleText / pullLifecycleNote：字面与出口只有一份", () => {
  it("每一态都有中文字面", () => {
    expect(pullLifecycleText("merged")).toBe("已合并");
    expect(pullLifecycleText("closed-unmerged")).toBe("已关闭、未合并");
    expect(pullLifecycleText("open")).toBe("开着");
    expect(pullLifecycleText("unknown")).toContain("缺键");
  });

  it("只给不工作的那两态出口：closed-unmerged 说清「平台不许删还有 PR 记录的分支」", () => {
    expect(pullLifecycleNote("open")).toBe("");
    expect(pullLifecycleNote("merged")).toBe("");
    const closed = pullLifecycleNote("closed-unmerged");
    expect(closed).toContain("已关闭且没有合并");
    expect(closed).toContain("平台不允许删还有 PR 记录的分支");
    expect(pullLifecycleNote("unknown")).toContain("#3059");
  });
});
