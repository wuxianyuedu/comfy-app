/**
 * 参考图职责化（ISSUE #5298）：职责归一、槽位对照与表演/镜头参考合并的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import {
  MAX_REFERENCE_IMAGES,
  buildShotReferenceInput,
  normalizeReferenceRoles,
  orderedReferences,
  referenceLabelOf,
  referenceRoleAnnotation,
  referenceRecipeRoleOf,
  referenceRoleOf,
  referenceRoleOfRecipe,
  roleAvoidOf,
  videoPerformanceAnnotation,
} from "./reference-roles";

describe("referenceRoleOf / normalizeReferenceRoles", () => {
  it("只认五个职责，其它一律 identity（老草稿不破）", () => {
    expect(referenceRoleOf("texture")).toBe("texture");
    expect(referenceRoleOf("evil")).toBe("identity");
    expect(referenceRoleOf(undefined)).toBe("identity");
    expect(normalizeReferenceRoles(["texture", "bad"], 3)).toEqual([
      "texture",
      "identity",
      "identity",
    ]);
  });

  it("超出 16 张按上限截断", () => {
    expect(normalizeReferenceRoles(Array(20).fill("prop"), 20)).toHaveLength(MAX_REFERENCE_IMAGES);
  });
});

describe("referenceRoleAnnotation", () => {
  it("给出槽位 ↔ 职责 ↔ 图片编号的可读对照（默认不带禁带项）", () => {
    expect(referenceRoleAnnotation(["identity", "texture"])).toBe(
      "@image_1=identity, @image_2=texture",
    );
    expect(referenceRoleAnnotation([])).toBe("");
  });

  it("withAvoid 时逐素材追加该职责的默认禁带项（ISSUE #5306）", () => {
    const text = referenceRoleAnnotation(["identity", "wardrobe"], true);
    expect(text).toContain("@image_1=identity，不采用图片背景、图中其他人物与姿态");
    expect(text).toContain("@image_2=wardrobe，不采用人物面部、发型与背景");
  });

  it("每个职责都有非空禁带文案；表演参考禁带背景与机位", () => {
    for (const role of [
      "background",
      "identity",
      "performance",
      "prop",
      "texture",
      "wardrobe",
    ] as const) {
      expect(roleAvoidOf(role).length).toBeGreaterThan(0);
    }
    expect(roleAvoidOf("performance")).toContain("背景");
    expect(roleAvoidOf("performance")).toContain("机位");
  });

  it("表演参考注解写明这是表演参考、只取神态与动作", () => {
    const text = referenceRoleAnnotation(["performance"], true);
    expect(text).toContain("@image_1=performance");
    expect(text).toContain("这是表演参考，只取神态与动作");
    expect(text).toContain("不采用背景、机位与服装变化");
  });
});

describe("orderedReferences", () => {
  it("身份参考（定妆照/三视图）最前，镜头自带图其次，表演参考最后", () => {
    const result = orderedReferences({
      performance: ["acting-frame.jpg"],
      shotImages: ["face.png", "", "bg.png"],
      shotRoles: ["identity", "identity", "background"],
    });
    expect(result).toEqual([
      { role: "identity", url: "face.png" },
      { role: "background", url: "bg.png" },
      { role: "performance", url: "acting-frame.jpg" },
    ]);
  });

  it("视频地址绝不进图生图参考槽（表演参考与其它槽都拦下）", () => {
    const result = orderedReferences({
      performance: ["acting.mp4", "frame.jpg"],
      portraits: ["portrait.mp4", "p.png"],
      shotImages: ["clip.webm", "face.png"],
      shotRoles: ["identity", "identity"],
      threeViews: ["turn.mov", "tv.png"],
    });
    expect(result).toEqual([
      { role: "identity", url: "tv.png" },
      { role: "identity", url: "p.png" },
      { role: "identity", url: "face.png" },
      { role: "performance", url: "frame.jpg" },
    ]);
  });

  it("没有镜头职责时全按 identity", () => {
    expect(orderedReferences({ shotImages: ["a.png"] })).toEqual([
      { role: "identity", url: "a.png" },
    ]);
  });

  it("三视图排在镜头自带图之前、表演参考最后（身份优先）", () => {
    const result = orderedReferences({
      performance: ["acting-frame.jpg"],
      shotImages: ["face.png"],
      threeViews: ["tv.png"],
    });
    expect(result).toEqual([
      { role: "identity", url: "tv.png" },
      { role: "identity", url: "face.png" },
      { role: "performance", url: "acting-frame.jpg" },
    ]);
  });

  it("三视图空地址跳过，不占槽", () => {
    expect(orderedReferences({ threeViews: ["", "tv.png"] })).toEqual([
      { role: "identity", url: "tv.png" },
    ]);
  });

  it("镜头无自带参考图时按出场顺序回落定妆照，按 identity 入槽", () => {
    expect(orderedReferences({ portraits: ["p1.png", "p2.png"] })).toEqual([
      { role: "identity", url: "p1.png" },
      { role: "identity", url: "p2.png" },
    ]);
  });

  it("镜头自带图时定妆照仍入槽且排在自带图之前；空地址跳过且仍守 16 张上限", () => {
    expect(orderedReferences({ portraits: ["p1.png"], shotImages: ["own.png"] })).toEqual([
      { role: "identity", url: "p1.png" },
      { role: "identity", url: "own.png" },
    ]);
    expect(orderedReferences({ portraits: ["", "p2.png"] })).toEqual([
      { role: "identity", url: "p2.png" },
    ]);
    expect(orderedReferences({ portraits: Array(20).fill("p.png") })).toHaveLength(
      MAX_REFERENCE_IMAGES,
    );
  });

  it("槽位不够时优先保留身份参考，截掉表演参考", () => {
    const portraits = Array.from({ length: 15 }, (_, i) => `p-${i}.png`);
    const result = orderedReferences({
      performance: ["acting.png"],
      portraits,
      shotImages: ["shot-own.png"],
      shotRoles: ["background"],
    });
    expect(result).toHaveLength(MAX_REFERENCE_IMAGES);
    expect(result.slice(0, 15).every((r) => r.url.startsWith("p-"))).toBe(true);
    expect(result[15]).toEqual({ role: "background", url: "shot-own.png" });
    expect(result.some((r) => r.role === "performance")).toBe(false);
  });
});

describe("buildShotReferenceInput（界面与自主 run 共用的参考图注入口径）", () => {
  it("按出场顺序合并三视图/定妆照/镜头参考图/表演参考与职责注解，并带出角色 LoRA", () => {
    const characters = [
      {
        id: "c1",
        performanceUrl: "/act-c1.mp4",
        performanceFrameUrl: "/act-c1.png",
        threeViewUrl: "/tv-c1.png",
        portraitUrl: "/p-c1.png",
        loraName: "lora-c1",
        loraStrength: 0.7,
      },
      { id: "c2", portraitUrl: "/p-c2.png" },
    ];
    const input = buildShotReferenceInput(
      {
        characterIds: ["c2", "c1"],
        referenceImages: ["/shot-a.png", "/shot-b.png"],
        referenceRoles: ["identity", "background"],
      },
      characters,
    );

    expect(input.references).toEqual([
      { role: "identity", url: "/tv-c1.png" },
      { role: "identity", url: "/p-c2.png" },
      { role: "identity", url: "/p-c1.png" },
      { role: "identity", url: "/shot-a.png" },
      { role: "background", url: "/shot-b.png" },
      { role: "performance", url: "/act-c1.png" },
    ]);
    expect(input.annotation).toContain("@image_1=identity");
    expect(input.annotation).toContain("@image_5=background");
    expect(input.annotation).toContain("@image_6=performance");
    expect(input.loras).toEqual([{ name: "lora-c1", strength: 0.7 }]);
    expect(input.warnings).toEqual([]);
  });

  it("镜头无自带参考图时按出场顺序回落定妆照，缺职责按 identity", () => {
    const input = buildShotReferenceInput({ characterIds: ["c2", "c1"] }, [
      { id: "c1", portraitUrl: "/p-c1.png" },
      { id: "c2", portraitUrl: "/p-c2.png" },
    ]);
    expect(input.references).toEqual([
      { role: "identity", url: "/p-c2.png" },
      { role: "identity", url: "/p-c1.png" },
    ]);
    expect(input.annotation).toBe(
      "@image_1=identity，不采用图片背景、图中其他人物与姿态, @image_2=identity，不采用图片背景、图中其他人物与姿态",
    );
  });

  it("超过 16 槽上限时在 warnings 里说明被忽略数量", () => {
    const input = buildShotReferenceInput(
      { referenceImages: Array.from({ length: 18 }, (_, i) => `/r-${i + 1}.png`) },
      [],
    );
    expect(input.references).toHaveLength(MAX_REFERENCE_IMAGES);
    expect(input.warnings).toEqual(["参考图共 18 张，超过 16 张槽上限，已忽略 2 张"]);
  });

  it("被截断参考图的可读名取 URL 末段，data URL 用占位名", () => {
    expect(referenceLabelOf("https://cdn.example.com/a/b.png?x=1")).toBe("b.png");
    expect(referenceLabelOf("/api/generated/t/i9.png")).toBe("i9.png");
    expect(referenceLabelOf("workshop-ref-abc.png")).toBe("workshop-ref-abc.png");
    expect(referenceLabelOf("data:image/png;base64,AAAA")).toBe("data 图");
  });
});

describe("videoPerformanceAnnotation", () => {
  it("视频阶段逐段标注表演参考职责与只取神态动作", () => {
    const text = videoPerformanceAnnotation(2);
    expect(text).toContain("@video_1=performance");
    expect(text).toContain("@video_2=performance");
    expect(text).toContain("这是表演参考，只取神态与动作");
    expect(text).toContain("不采用背景、机位与服装变化");
    expect(videoPerformanceAnnotation(0)).toBe("");
  });
});

describe("配方槽位 → 统一职责映射（ISSUE #5336）", () => {
  it("四个槽位键逐一映射到受控职责，陌生键归 extra", () => {
    expect(referenceRecipeRoleOf("portrait")).toBe("portrait");
    expect(referenceRecipeRoleOf("costume")).toBe("costume");
    expect(referenceRecipeRoleOf("pose")).toBe("pose");
    expect(referenceRecipeRoleOf("evil")).toBe("extra");
  });

  it("映射后的职责有对应的默认禁带项（两层共用同一份文案）", () => {
    expect(referenceRoleOfRecipe("portrait")).toBe("identity");
    expect(referenceRoleOfRecipe("costume")).toBe("wardrobe");
    expect(referenceRoleOfRecipe("pose")).toBe("identity");
    expect(referenceRoleOfRecipe("extra")).toBe("prop");
    expect(roleAvoidOf(referenceRoleOfRecipe("costume"))).toBe("人物面部、发型与背景");
  });
});
