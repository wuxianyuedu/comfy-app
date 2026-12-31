// rubric 注册表单测（FR-QA-07 地基 · #2477）：三张量表的结构判据 —— 每张有版本号、
// 维度 key 唯一、每个维度 1~5 每档都有非空锚点。锚点缺失会让「模型该给几档」失去口径，
// 这里用穷举把形状钉死（数据文件回归）。
import { describe, expect, it } from "vitest";

import {
  applyRubricThreshold,
  passesRubricThreshold,
  passThresholdFor,
  REVIEW_RUBRIC_VARIANTS,
  REVIEW_RUBRICS,
  renderRubricForPrompt,
  rubricFor,
} from "./review-rubrics";

/* SAFETY: 类型断言已复核 */
const KINDS = ["script", "character", "shot", "shotImage"] as const;

describe("REVIEW_RUBRICS", () => {
  it("剧本 / 角色卡 / 分镜三张量表齐全，各带版本号", () => {
    for (const kind of KINDS) {
      const rubric = REVIEW_RUBRICS[kind];
      expect(rubric.kind).toBe(kind);
      expect(rubric.version).toMatch(new RegExp(`^${kind}-v\\d+$`));
      expect(rubric.dimensions.length).toBeGreaterThan(0);
    }
  });

  it("每个维度 key 唯一且非空（进 ReviewVerdict.scores 的键，定稿后不可改）", () => {
    for (const kind of KINDS) {
      const keys = REVIEW_RUBRICS[kind].dimensions.map((d) => d.key);
      expect(keys).toEqual([...new Set(keys)]);
      for (const key of keys) {
        expect(key.trim()).not.toBe("");
      }
    }
  });

  it("每个维度 1~5 每档都有非空锚点描述（收敛判据的口径面）", () => {
    for (const kind of KINDS) {
      for (const d of REVIEW_RUBRICS[kind].dimensions) {
        /* SAFETY: 类型断言已复核 */
        for (const score of [1, 2, 3, 4, 5] as const) {
          expect(typeof d.anchors[score]).toBe("string");
          expect(d.anchors[score].trim()).not.toBe("");
        }
      }
    }
  });
});

describe("rubricFor", () => {
  it("按 kind 取表；未知 kind → null（不抛）", () => {
    expect(rubricFor("script")?.version).toBe(REVIEW_RUBRICS.script.version);
    expect(rubricFor("unknown")).toBeNull();
  });
});

describe("renderRubricForPrompt", () => {
  it("渲染出 key、标签与各档锚点；供提示词块拼接", () => {
    const text = renderRubricForPrompt(REVIEW_RUBRICS.shot);
    for (const d of REVIEW_RUBRICS.shot.dimensions) {
      expect(text).toContain(`（${d.key}）`);
      expect(text).toContain(d.label);
      expect(text).toContain(`1=${d.anchors[1]}`);
      expect(text).toContain(`5=${d.anchors[5]}`);
    }
  });

  it("无维度 → 空串（调用方据此省略该块）", () => {
    expect(renderRubricForPrompt({ kind: "shot", version: "x", dimensions: [] })).toBe("");
  });
});

describe("量表数据化与动漫专属量表", () => {
  it("全部量表都来自 JSON 且有版本号 / 维度 key 唯一 / 锚点齐全", () => {
    expect(REVIEW_RUBRIC_VARIANTS.length).toBeGreaterThanOrEqual(5);
    for (const rubric of REVIEW_RUBRIC_VARIANTS) {
      expect(rubric.version).toMatch(/^[A-Za-z-]+-v\d+$/);
      const keys = rubric.dimensions.map((dimension) => dimension.key);
      expect(keys).toEqual([...new Set(keys)]);
      for (const dimension of rubric.dimensions) {
        for (const score of [1, 2, 3, 4, 5] as const) {
          expect(dimension.anchors[score].trim()).not.toBe("");
        }
      }
    }
  });

  it("animation 选 shotImage-anime-v1：至少六维且覆盖脸部/线条/角色/手部/透视/赛璐璐", () => {
    const anime = rubricFor("shotImage", "animation");
    expect(anime?.version).toBe("shotImage-anime-v1");
    expect(anime?.appliesTo).toContain("animation");
    expect(anime?.dimensions.length).toBeGreaterThanOrEqual(6);
    const labels = anime?.dimensions.map((dimension) => dimension.label).join("、") ?? "";
    for (const term of ["脸部", "线条", "角色一致性", "手部", "透视", "赛璐璐"]) {
      expect(labels).toContain(term);
    }
    expect(anime?.hardDimensions).toEqual(["faceIntegrity", "hands", "characterConsistency"]);
    expect(passThresholdFor(anime ?? null)).toBe(3);
  });

  it("animation 的六个评审对象各有一张动漫专属量表（appliesTo 自动选中）", () => {
    const expected: Record<string, string> = {
      character: "character-anime-v1",
      characterPortrait: "characterPortrait-anime-v1",
      characterThreeView: "characterThreeView-anime-v1",
      script: "script-anime-v1",
      shot: "shot-anime-v1",
      shotImage: "shotImage-anime-v1",
    };
    for (const [kind, version] of Object.entries(expected)) {
      const rubric = rubricFor(kind, "animation");
      expect(rubric?.version, kind).toBe(version);
      expect(rubric?.appliesTo, kind).toContain("animation");
    }
    const script = rubricFor("script", "animation");
    expect(script?.dimensions.map((dimension) => dimension.key)).toEqual(
      expect.arrayContaining(["lengthPacing", "dialogueLoad", "filmability", "keyPose"]),
    );
    const shot = rubricFor("shot", "animation");
    expect(shot?.dimensions.map((dimension) => dimension.key)).toEqual(
      expect.arrayContaining(["keyPose", "framing", "axis", "durationPacing"]),
    );
    const character = rubricFor("character", "animation");
    expect(character?.dimensions.map((dimension) => dimension.key)).toEqual(
      expect.arrayContaining(["designDetail", "colorPalette", "animeAppeal"]),
    );
    const threeView = rubricFor("characterThreeView", "animation");
    expect(threeView?.dimensions.map((dimension) => dimension.key)).toEqual(
      expect.arrayContaining(["proportions", "hairstyle", "lineAndShading"]),
    );
  });

  it("其它项目类型沿用默认量表；量表由 JSON 加载", () => {
    expect(rubricFor("shotImage", "short_video")?.version).toBe("shotImage-v1");
    expect(rubricFor("shotImage", "animation")?.version).not.toBe("shotImage-v1");
    const script = rubricFor("script", "short_video");
    expect(script?.version).toBe("script-v2");
    expect(script?.dimensions.map((dimension) => dimension.key)).toEqual(
      expect.arrayContaining(["lengthPacing", "repetition", "filmability"]),
    );
    expect(script?.hardDimensions).toEqual(["lengthPacing", "repetition", "filmability"]);
  });

  it("硬维度低于阈值或缺失 → 阈值不通过；全部达标 → 通过", () => {
    const anime = rubricFor("shotImage", "animation");
    const base = {
      faceIntegrity: { score: 4 },
      hands: { score: 4 },
      characterConsistency: { score: 4 },
    };
    expect(passesRubricThreshold(base, anime)).toBe(true);
    expect(passesRubricThreshold({ ...base, faceIntegrity: { score: 2 } }, anime)).toBe(false);
    expect(passesRubricThreshold({ ...base, hands: { score: 1 } }, anime)).toBe(false);
    expect(passesRubricThreshold({ ...base, characterConsistency: { score: 2 } }, anime)).toBe(
      false,
    );
    const withoutHands = {
      faceIntegrity: base.faceIntegrity,
      characterConsistency: base.characterConsistency,
    };
    expect(passesRubricThreshold(withoutHands, anime)).toBe(false);
    expect(passesRubricThreshold(undefined, anime)).toBe(false);
    expect(passesRubricThreshold(undefined, REVIEW_RUBRICS.shotImage)).toBe(true);

    const failed = applyRubricThreshold(
      { pass: true, scores: { ...base, faceIntegrity: { score: 2 } } },
      anime,
    );
    expect(failed.pass).toBe(false);
    expect(applyRubricThreshold({ pass: true, scores: base }, anime).pass).toBe(true);
  });

  it("动漫量表渲染进提示词：六维 + 硬性判据行", () => {
    const text = renderRubricForPrompt(rubricFor("shotImage", "animation")!);
    expect(text).toContain("脸部完整度");
    expect(text).toContain("赛璐璐着色");
    expect(text).toContain("硬性判据");
    expect(text).toContain("低于 3 分即判不合格");
  });
});
