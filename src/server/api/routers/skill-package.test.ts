// skill 路由的 Agent Skills 技能包导入 / 导出：不覆盖已有 slug，坏包给 BAD_REQUEST，导出可再次解析。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { skillRepository } from "~/lib/core/repository";
import { parseSkillPackageMarkdown } from "~/lib/skills/skill-package";
import { BUILTIN_SKILLS } from "~/lib/skills/skills-seed";
import { skillRouter } from "~/server/api/routers/skill";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { makeCtx, trpcErrorCode } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(skillRouter);
const tdb = getTestDb();
const caller = () => createCaller(makeCtx());

const packageMarkdown = [
  "---",
  "name: 水墨动画",
  "description: 留白水墨风格",
  "metadata:",
  "  comfyapp:",
  "    slug: ink-animation",
  "    category: style",
  "    tags: [水墨, 动画]",
  "    negativePrompt: oil painting",
  "    defaultParams:",
  "      portraitCount: 2",
  "      reviewThreshold: 3.7",
  "      stages:",
  "        storyboard:",
  "          promptFragment: ink wash, negative space",
  "---",
  "traditional chinese ink animation",
].join("\n");

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("skill.installPackage / exportPackage", () => {
  it("安装外部技能包后落成用户 skill，可被策略解析读取且能再次导出", async () => {
    const installed = await caller().installPackage({ markdown: packageMarkdown });
    expect(installed.skillSlug).toBe("ink-animation");
    expect(installed.skill.name).toBe("水墨动画");
    const row = await skillRepository.findBySlug("ink-animation");
    expect(row?.isBuiltIn).toBe(false);
    expect(row?.negativePrompt).toBe("oil painting");
    expect(row?.defaultParams).toMatchObject({ portraitCount: 2, reviewThreshold: 3.7 });
    expect(JSON.parse(String(row?.tags))).toEqual(["水墨", "动画"]);

    const exported = await caller().exportPackage({ slug: "ink-animation" });
    expect(exported.filename).toBe("ink-animation-SKILL.md");
    const reparsed = parseSkillPackageMarkdown(exported.markdown);
    expect(reparsed.name).toBe("水墨动画");
    expect(reparsed.slug).toBe("ink-animation");
    expect(reparsed.promptTemplate).toBe("traditional chinese ink animation");
    expect(reparsed.defaultParams).toMatchObject({ portraitCount: 2, reviewThreshold: 3.7 });
  });

  it("只给 name / description / 正文的外部包也能安装，并按名字派生 slug", async () => {
    const res = await caller().installPackage({
      markdown: "---\nname: Soft Pastel\ndescription: 柔和粉彩\n---\nsoft pastel illustration",
    });
    expect(res.skillSlug).toBe("soft-pastel");
    expect((await skillRepository.findBySlug("soft-pastel"))?.name).toBe("Soft Pastel");
  });

  it("slug 撞已有技能或内置技能 → CONFLICT，不覆盖原记录", async () => {
    await caller().list();
    const builtInSlug = BUILTIN_SKILLS[0]?.slug ?? "";
    expect(builtInSlug).not.toBe("");
    const builtInMarkdown = packageMarkdown.replace("ink-animation", builtInSlug);
    expect(await trpcErrorCode(caller().installPackage({ markdown: builtInMarkdown }))).toBe(
      "CONFLICT",
    );
    await caller().installPackage({ markdown: packageMarkdown });
    expect(await trpcErrorCode(caller().installPackage({ markdown: packageMarkdown }))).toBe(
      "CONFLICT",
    );
  });

  it("坏包 / 超长名字 / 缺 description 给 BAD_REQUEST；导出不存在的 slug 给 NOT_FOUND", async () => {
    expect(await trpcErrorCode(caller().installPackage({ markdown: "not a skill package" }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await trpcErrorCode(
        caller().installPackage({
          markdown: `---\nname: ${"长".repeat(61)}\ndescription: x\n---\nbody`,
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await trpcErrorCode(caller().installPackage({ markdown: "---\nname: x\n---\nbody" })),
    ).toBe("BAD_REQUEST");
    expect(await trpcErrorCode(caller().exportPackage({ slug: "missing-skill" }))).toBe(
      "NOT_FOUND",
    );
  });
});
