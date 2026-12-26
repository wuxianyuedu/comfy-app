// Agent Skills 技能包编解码：SKILL.md frontmatter 解析 / 渲染往返、外部最简技能包与错误口径。
import { describe, expect, it } from "vitest";

import {
  deriveSkillPackageSlug,
  parseSkillPackageMarkdown,
  renderSkillPackageMarkdown,
} from "./skill-package";

describe("skill-package roundtrip", () => {
  it("渲染后再解析保留全部字段与 defaultParams 阶段策略", () => {
    const skill = {
      name: "赛璐璐 TV 动画",
      slug: "anime-cel-tv",
      description: "平涂二分阴影",
      icon: "clapperboard",
      category: "style",
      promptTemplate: "classic cel animation, crisp lineart",
      negativePrompt: "3d render, painterly",
      defaultParams: {
        candidateCount: 3,
        portraitCount: 2,
        reviewThreshold: 3.8,
        stages: { review: { maxRetry: 2 } },
      },
      recommendedModel: "model-x",
      tags: ["日系动漫", "赛璐璐"],
      coverUrl: "/cover.png",
      sortOrder: 137,
    };
    const markdown = renderSkillPackageMarkdown(skill);
    expect(markdown.startsWith("---\n")).toBe(true);
    expect(markdown).toContain("name: 赛璐璐 TV 动画");
    expect(markdown.trimEnd().endsWith("classic cel animation, crisp lineart")).toBe(true);
    const parsed = parseSkillPackageMarkdown(markdown);
    expect(parsed).toEqual(skill);
  });
});

describe("parseSkillPackageMarkdown", () => {
  it("外部最简技能包只给 name / description / 正文也能导入", () => {
    const parsed = parseSkillPackageMarkdown(
      "---\nname: Watercolor Storybook\ndescription: 水彩童书风\n---\n\nsoft watercolor, storybook illustration\n",
    );
    expect(parsed.slug).toBe("watercolor-storybook");
    expect(parsed.category).toBe("style");
    expect(parsed.icon).toBe("sparkles");
    expect(parsed.tags).toEqual([]);
    expect(parsed.promptTemplate).toBe("soft watercolor, storybook illustration");
  });

  it("支持 metadata.comfyapp 扩展与顶层 metadata 字段，并允许显式 slug 覆盖", () => {
    const markdown = [
      "---",
      "name: 国风赛博",
      "description: 霓虹国风",
      "metadata:",
      "  comfyapp:",
      "    slug: guofeng-cyber",
      "    category: style",
      "    tags: [国风, 赛博]",
      "    negativePrompt: western castle",
      "    defaultParams:",
      "      portraitCount: 4",
      "      stages:",
      "        storyboard:",
      "          promptFragment: ink wash neon",
      "---",
      "neon guofeng illustration",
    ].join("\n");
    const parsed = parseSkillPackageMarkdown(markdown);
    expect(parsed.slug).toBe("guofeng-cyber");
    expect(parsed.tags).toEqual(["国风", "赛博"]);
    expect(parsed.negativePrompt).toBe("western castle");
    expect(parsed.defaultParams).toMatchObject({
      portraitCount: 4,
      stages: { storyboard: { promptFragment: "ink wash neon" } },
    });
    expect(parseSkillPackageMarkdown(markdown, "override-slug").slug).toBe("override-slug");
  });

  it("纯中文名字派生稳定哈希 slug；ASCII 名字转连字符形式", () => {
    const first = deriveSkillPackageSlug("国风赛博");
    expect(first).toMatch(/^skill-[0-9a-f]{8}$/);
    expect(deriveSkillPackageSlug("国风赛博")).toBe(first);
    expect(deriveSkillPackageSlug("My New Style!")).toBe("my-new-style");
  });

  it("缺 frontmatter / name / description / 正文或坏 YAML 给出可读错误", () => {
    expect(() => parseSkillPackageMarkdown("no frontmatter")).toThrow("frontmatter");
    expect(() => parseSkillPackageMarkdown("---\ndescription: x\n---\nbody")).toThrow("name");
    expect(() => parseSkillPackageMarkdown("---\nname: x\n---\nbody")).toThrow("description");
    expect(() => parseSkillPackageMarkdown("---\nname: x\ndescription: y\n---\n")).toThrow(
      "正文为空",
    );
    expect(() => parseSkillPackageMarkdown("---\nname: [broken\n---\nbody")).toThrow("YAML");
    expect(() =>
      parseSkillPackageMarkdown(
        "---\nname: x\ndescription: y\nmetadata:\n  slug: Bad Slug\n---\nbody",
      ),
    ).toThrow("slug");
  });
});
