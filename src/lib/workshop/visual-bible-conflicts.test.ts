import { describe, expect, it } from "vitest";

import {
  characterVisualBibleConflicts,
  scriptVisualBibleConflicts,
  shotVisualBibleConflicts,
  visualBibleConflictsOf,
} from "./visual-bible-conflicts";

const BIBLE =
  "赛璐璐二分阴影。人物识别色固定：炼=白底蓝纹道服+旧护具+第四圈胶布；九条=深蓝道服+三道旧磨痕。禁止：照片写实、赛博霓虹。";

describe("视觉圣经角色识别色冲突读数", () => {
  it("剧本里角色别名与识别色冲突时点名角色、描述与圣经设定；白色属于白底蓝纹不误报", () => {
    const script = `## 场景1 · 道场
Δ 炼（白衣剑士）单膝跪地。
Δ 九条（黑衣剑士）立于对面。`;
    const conflicts = scriptVisualBibleConflicts(script, { visualBible: BIBLE });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toContain("九条");
    expect(conflicts[0]).toContain("黑衣剑士");
    expect(conflicts[0]).toContain("深蓝道服");
    expect(conflicts.join("\n")).not.toContain("炼（白衣剑士）");
  });

  it("剧本沿用圣经识别色时不报冲突，深蓝与蓝同基色不误报", () => {
    const script = "Δ 炼穿着白底蓝纹道服，九条穿着深蓝道服站在对面。";
    expect(scriptVisualBibleConflicts(script, { visualBible: BIBLE })).toEqual([]);
  });

  it("角色卡服装与圣经识别色冲突时提示；外貌发色不参与服装判定", () => {
    const conflicts = characterVisualBibleConflicts(
      [
        { name: "炼", appearance: "黑色短发", costume: "白底蓝纹道服+旧护具" },
        { name: "九条", appearance: "黑色长发", costume: "黑色剑士服" },
      ],
      { visualBible: BIBLE },
    );
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toContain("九条");
    expect(conflicts[0]).toContain("黑色剑士服");
    expect(conflicts[0]).toContain("深蓝道服");
  });

  it("镜头提示词缺少识别色或描述冲突时给出提示；带齐圣经识别色则不报", () => {
    const characters = [
      { id: "c1", name: "炼" },
      { id: "c2", name: "九条" },
    ];
    const missing = shotVisualBibleConflicts(
      [{ id: "s1", characterIds: ["c2"], prompt: "close-up, dark uniform", description: "" }],
      characters,
      { visualBible: BIBLE },
    );
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain("九条=深蓝道服+三道旧磨痕");

    const conflict = shotVisualBibleConflicts(
      [
        {
          id: "s2",
          characterIds: ["c2"],
          prompt: "九条=深蓝道服+三道旧磨痕，道场暖光",
          description: "九条（黑衣剑士）回头",
        },
      ],
      characters,
      { visualBible: BIBLE },
    );
    expect(conflict).toHaveLength(1);
    expect(conflict[0]).toContain("黑衣剑士");
    expect(conflict[0]).toContain("深蓝道服");

    const clean = shotVisualBibleConflicts(
      [
        {
          id: "s3",
          characterIds: ["c2"],
          prompt: "九条=深蓝道服+三道旧磨痕，道场暖光",
          description: "九条（深蓝道服）回头",
        },
      ],
      characters,
      { visualBible: BIBLE },
    );
    expect(clean).toEqual([]);
  });

  it("汇总三处冲突并去重", () => {
    const conflicts = visualBibleConflictsOf({
      visualBible: BIBLE,
      script: "Δ 九条（黑衣剑士）回头。",
      characters: [{ id: "c2", name: "九条", costume: "黑色剑士服" }],
      shots: [
        {
          id: "s1",
          characterIds: ["c2"],
          prompt: "close-up",
          description: "九条（黑衣剑士）回头",
        },
      ],
    });
    expect(conflicts.length).toBeGreaterThanOrEqual(3);
    expect(new Set(conflicts).size).toBe(conflicts.length);
  });
});
