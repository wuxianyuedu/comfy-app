import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { skillRepository } from "~/lib/core/repository";
import { isSqliteUniqueViolation } from "~/lib/sqlite/sqlite-error";
import {
  parseSkillPackageMarkdown,
  renderSkillPackageMarkdown,
  type SkillPackageFields,
} from "~/lib/skills/skill-package";
import { BUILTIN_SKILLS, CATEGORY_LABELS } from "~/lib/skills/skills-seed";

function badRequest(message: string): TRPCError {
  return new TRPCError({ code: "BAD_REQUEST", message });
}

function parseTagsColumn(tags: string | null | undefined): Array<string> {
  try {
    const parsed: unknown = JSON.parse(tags ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

async function insertUserSkill(input: SkillPackageFields) {
  const existing = await skillRepository.findBySlug(input.slug);
  if (existing) {
    throw new TRPCError({ code: "CONFLICT", message: "该 slug 已存在，换一个名字" });
  }
  try {
    return await skillRepository.createUserSkill({
      name: input.name,
      slug: input.slug,
      description: input.description,
      icon: input.icon,
      category: input.category,
      promptTemplate: input.promptTemplate,
      negativePrompt: input.negativePrompt,
      ...(input.defaultParams === undefined ? {} : { defaultParams: input.defaultParams }),
      recommendedModel: input.recommendedModel,
      coverUrl: input.coverUrl,
      sortOrder: input.sortOrder ?? 0,
      tags: input.tags,
    });
  } catch (error) {
    if (isSqliteUniqueViolation(error)) {
      throw new TRPCError({ code: "CONFLICT", message: "该 slug 已存在，换一个名字" });
    }
    throw error;
  }
}

export const skillRouter = createTRPCRouter({
  /* GET /api/skills —— 读：public, with category summary */
  list: authedProcedure
    .input(
      z
        .object({
          category: z.string().optional(),
          q: z.string().optional(),
          all: z.boolean().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      await skillRepository.ensureBuiltIns(BUILTIN_SKILLS);
      const skills = await skillRepository.list({
        category: input?.category ?? null,
        q: input?.q?.trim() ?? undefined,
        includeInactive: input?.all === true,
      });
      const parsed = skills.map((skill) => {
        /* tags 列存的是 JSON 字符串（仓储侧 `like` 直接对列做模糊匹配），出口解回值；
         * 行本身已是 typed 对象，直接 spread，不再经 Record 断言绕行。 */
        let tags: unknown;
        try {
          tags = JSON.parse(skill.tags ?? "[]");
        } catch {
          tags = [];
        }
        return { ...skill, tags };
      });
      const categories = await skillRepository.groupByActiveCategory();
      return {
        skills: parsed,
        categories: categories.map((category) => ({
          id: category.category,
          label: CATEGORY_LABELS[category.category] ?? category.category,
          count: category.count,
        })),
      };
    }),

  /* POST /api/skills —— 新建：create a user skill */
  create: authedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(60),
        slug: z
          .string()
          .min(1)
          .max(80)
          .regex(/^[a-z0-9-]+$/),
        description: z.string().min(1).max(200),
        icon: z.string().default("sparkles"),
        category: z.string().default("style"),
        promptTemplate: z.string().min(1),
        negativePrompt: z.string().optional(),
        defaultParams: z.record(z.string(), z.unknown()).optional(),
        recommendedModel: z.string().optional(),
        tags: z.array(z.string()).default([]),
        coverUrl: z.string().optional(),
        sortOrder: z.number().int().default(0),
      }),
    )
    .mutation(async ({ input }) => {
      const existing = await skillRepository.findBySlug(input.slug);
      if (existing) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "该 slug 已存在，换一个名字",
        });
      }
      /* 并发同 slug：上方查重与插入之间没有原子边界，两个请求同时通过检查时
       * 后到者撞 `skill.slug` 唯一索引。捕获约束冲突转成既定的 CONFLICT 语义。 */
      try {
        const skill = await skillRepository.createUserSkill({
          name: input.name,
          slug: input.slug,
          description: input.description,
          icon: input.icon,
          category: input.category,
          promptTemplate: input.promptTemplate,
          negativePrompt: input.negativePrompt,
          ...(input.defaultParams === undefined ? {} : { defaultParams: input.defaultParams }),
          recommendedModel: input.recommendedModel,
          coverUrl: input.coverUrl,
          sortOrder: input.sortOrder,
          tags: input.tags,
        });
        return { skill };
      } catch (error) {
        if (isSqliteUniqueViolation(error)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "该 slug 已存在，换一个名字",
          });
        }
        throw error;
      }
    }),

  /** 按 Agent Skills 开放规范导出某条 skill 为 SKILL.md 文本。 */
  exportPackage: authedProcedure
    .input(z.object({ slug: z.string().min(1).max(80) }))
    .query(async ({ input }) => {
      const row = await skillRepository.findBySlug(input.slug);
      if (!row) {
        throw new TRPCError({ code: "NOT_FOUND", message: `技能 ${input.slug} 不存在` });
      }
      const markdown = renderSkillPackageMarkdown({
        name: row.name,
        slug: row.slug,
        description: row.description,
        icon: row.icon,
        category: row.category,
        promptTemplate: row.promptTemplate,
        negativePrompt: row.negativePrompt,
        defaultParams: row.defaultParams,
        recommendedModel: row.recommendedModel,
        tags: parseTagsColumn(row.tags),
        coverUrl: row.coverUrl,
        sortOrder: row.sortOrder,
      });
      return { filename: `${row.slug}-SKILL.md`, markdown };
    }),

  /** 安装外部 Agent Skills 技能包（SKILL.md 文本）；只创建用户 skill，不覆盖已有 slug。 */
  installPackage: authedProcedure
    .input(
      z.object({
        markdown: z.string().min(1).max(200_000),
        slug: z
          .string()
          .regex(/^[a-z0-9-]+$/)
          .max(80)
          .optional(),
      }),
    )
    .mutation(async ({ input }) => {
      let fields: SkillPackageFields;
      try {
        fields = parseSkillPackageMarkdown(input.markdown, input.slug);
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "SKILL.md 无法解析");
      }
      if (fields.name.length > 60) {
        throw badRequest("技能名最长 60 个字符");
      }
      if (fields.description.length > 200) {
        throw badRequest("技能说明最长 200 个字符");
      }
      const skill = await insertUserSkill(fields);
      return { skill, skillSlug: fields.slug };
    }),
});
