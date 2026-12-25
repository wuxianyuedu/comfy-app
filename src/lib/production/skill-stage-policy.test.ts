// Skill 阶段策略纯函数：阶段覆盖 > 根配置 > 项目默认，以及内置动漫阶段 Skill 种子契约。
import { describe, expect, it } from "vitest";

import { BUILTIN_SKILLS } from "~/lib/skills/skills-seed";
import { stagePolicyAsStyleRef, stagePolicySize } from "./skill-stage-policy-ref";
import {
  resolveSkillPolicyStage,
  skillPolicyForSkill,
  stageSkillPolicy,
  stylePromptFragment,
  type SkillPolicySource,
} from "./skill-stage-policy";

const celSkill: SkillPolicySource = {
  defaultParams: {
    candidateCount: 3,
    height: 1216,
    maxRetry: 2,
    modelSelection: { character: "model-char", storyboard: "model-board" },
    portraitCount: 2,
    qualityThresholds: { scriptScore: 3.8 },
    reviewThreshold: 3.8,
    stages: {
      review: { maxRetry: 1, reviewThreshold: 4.1 },
      shots: {
        negativePrompt: "stage negative",
        params: { cfg: 7, steps: 30 },
        promptFragment: "stage prompt",
      },
      storyboard: { promptFragment: "storyboard style override" },
    },
    steps: 30,
    width: 832,
  },
  name: "赛璐璐 TV 动画",
  negativePrompt: "root negative",
  promptTemplate: "classic cel, {subject}, clean lineart",
  recommendedModel: "model-root",
  slug: "anime-cel-tv",
};

describe("stageSkillPolicy", () => {
  it("未指定 skill 时明确回落项目默认口径，不带任何策略片段", () => {
    const policy = stageSkillPolicy(null, "script");
    expect(policy.source).toBe("default");
    expect(policy.promptFragment).toBe("");
    expect(policy.negativePrompt).toBe("");
    expect(policy.fallbackReason).toContain("未指定 skill");
    expect(stagePolicyAsStyleRef(policy)).toBeNull();
  });

  it("阶段覆盖优先：提示词 / 负向词 / 阈值 / 参数 / 模型各取对应层", () => {
    const shots = stageSkillPolicy(celSkill, "images");
    expect(shots.source).toBe("stage");
    expect(shots.promptFragment).toBe("stage prompt");
    expect(shots.negativePrompt).toBe("stage negative");
    expect(shots.params).toMatchObject({ cfg: 7, steps: 30, width: 832, height: 1216 });
    expect(shots.candidateCount).toBe(3);
    expect(shots.portraitCount).toBe(2);

    const review = stageSkillPolicy(celSkill, "review");
    expect(review.reviewThreshold).toBe(4.1);
    expect(review.maxRetry).toBe(1);

    const storyboard = stageSkillPolicy(celSkill, "storyboard");
    expect(storyboard.promptFragment).toBe("storyboard style override");
    expect(storyboard.negativePrompt).toBe("root negative");
    expect(storyboard.model).toBe("model-board");
  });

  it("未覆盖阶段沿用根提示词 / 负向词 / 默认参数，并把回落原因写清楚", () => {
    const script = stageSkillPolicy(celSkill, "script");
    expect(script.source).toBe("root");
    expect(script.promptFragment).toBe("classic cel, clean lineart");
    expect(script.negativePrompt).toBe("root negative");
    expect(script.reviewThreshold).toBe(3.8);
    expect(script.model).toBe("model-root");
    expect(script.fallbackReason).toContain("script");
    expect(script.fallbackReason).toContain("沿用");

    const character = stageSkillPolicy(celSkill, "characters");
    expect(character.stage).toBe("character");
    expect(character.model).toBe("model-char");
    expect(character.promptFragment).toBe("classic cel, clean lineart");
  });

  it("阶段别名与模型选择：film / videos / images 归一，modelSelection 优先于 recommendedModel", () => {
    expect(resolveSkillPolicyStage("film")).toBe("render");
    expect(resolveSkillPolicyStage("videos")).toBe("video");
    expect(resolveSkillPolicyStage("unknown")).toBeNull();
    const film = stageSkillPolicy(
      { ...celSkill, defaultParams: { modelSelection: { render: "model-render" } } },
      "film",
    );
    expect(film.model).toBe("model-render");
    const bare = stageSkillPolicy({ defaultParams: {}, name: "空策略", slug: "empty" }, "render");
    expect(bare.source).toBe("default");
    expect(bare.fallbackReason).toContain("未提供");
  });

  it("无策略字段的 skill 包仍标记默认回落，不冒充已生效", () => {
    const policy = stageSkillPolicy(
      { defaultParams: {}, name: "空壳", slug: "empty-shell" },
      "shots",
    );
    expect(policy.source).toBe("default");
    expect(policy.fallbackReason).toContain("空壳");
  });
});

describe("skillPolicyForSkill 与辅助纯函数", () => {
  it("把 skill 包成 SkillPolicy 并走绑定链解析（scope 不匹配项目时仍命中全局）", () => {
    const policy = skillPolicyForSkill(celSkill, { projectId: "p1", seriesId: "s1" });
    expect(policy?.styleSkill).toBe("anime-cel-tv");
    expect(policy?.modelSelection).toEqual({ character: "model-char", storyboard: "model-board" });
    expect(policy?.qualityThresholds).toEqual({ scriptScore: 3.8 });
    expect(skillPolicyForSkill({ slug: "" }, {})).toBeNull();
  });

  it("stylePromptFragment 去掉 {subject} 占位并整理逗号；stagePolicyAsStyleRef 保留负向词", () => {
    expect(stylePromptFragment(" foo, {subject}，, bar ")).toBe("foo, bar");
    const style = stagePolicyAsStyleRef(stageSkillPolicy(celSkill, "shots"));
    expect(style?.slug).toBe("anime-cel-tv");
    expect(style?.promptTemplate).toBe("stage prompt");
    expect(style?.negativePrompt).toBe("stage negative");
  });

  it("stagePolicySize 把阶段宽高参数转成统一 SizeSpec，缺项返回 null", () => {
    const size = stagePolicySize(stageSkillPolicy(celSkill, "shots"));
    expect(size?.ratio).toBe("2:3");
    expect(stagePolicySize(stageSkillPolicy(null, "shots"))).toBeNull();
  });

  it("内置动漫阶段 Skill 三条齐备：名称 / 风格提示词 / 负向词 / 阈值 / 张数", () => {
    const bySlug = new Map(BUILTIN_SKILLS.map((seed) => [seed.slug, seed]));
    const expected = [
      ["anime-cel-tv", "赛璐璐 TV 动画", 3.8, 2],
      ["anime-3d-cel-stage", "三渲二", 3.6, 3],
      ["anime-vertical-drama", "竖屏漫剧", 3.5, 2],
    ] as const;
    for (const [slug, name, threshold, portraitCount] of expected) {
      const seed = bySlug.get(slug);
      expect(seed?.name).toBe(name);
      expect(seed?.category).toBe("style");
      expect(seed?.negativePrompt?.trim()).not.toBe("");
      expect(seed?.promptTemplate.trim()).not.toBe("");
      const policy = stageSkillPolicy(seed, "review");
      expect(policy.reviewThreshold).toBe(threshold);
      expect(policy.maxRetry).toBe(2);
      const shots = stageSkillPolicy(seed, "shots");
      expect(shots.candidateCount).toBeGreaterThanOrEqual(2);
      expect(stageSkillPolicy(seed, "character").portraitCount).toBe(portraitCount);
    }
  });
});
