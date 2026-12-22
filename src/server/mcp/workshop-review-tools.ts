import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as workshopRepo from "~/server/workshop/repository";
import { productionRepository } from "~/lib/core/repository-production";
import {
  autoselectShotImage,
  regenerateShot,
  reviewContent,
  reviewScript,
  reviewShotImage,
  reviseScript,
} from "~/server/agent/review";
import type { WorkshopMediaExecutor } from "./media-executor";

async function resolveOwner(sessionId: string): Promise<{ projectId: string; userId: string }> {
  const state = await workshopRepo.getSession(sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${sessionId}`);
  }
  const projectId = state.projectId ?? null;
  if (!projectId) {
    throw new Error("工坊会话未绑定项目（projectId 为空），无法执行评审");
  }
  const prod = await productionRepository.getByProjectId(projectId);
  if (!prod) {
    throw new Error(`工坊会话绑定的项目不存在：${projectId}`);
  }
  return { projectId, userId: prod.userId };
}

export function registerReviewTools(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });

  server.registerTool(
    "workshop_review_script",
    {
      title: "评审剧本",
      description:
        "对当前会话绑定项目的整份剧本做文本评审，判定写回 scriptReview（与界面同一份）。返回 verdict 与 history。",
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => {
      if (media) return json(await media.reviewScript({ sessionId: args.sessionId }));
      const { userId, projectId } = await resolveOwner(args.sessionId);
      return json(await reviewScript(userId, projectId));
    },
  );

  server.registerTool(
    "workshop_revise_script",
    {
      title: "按评审改写剧本",
      description:
        "按上一轮剧本评审的低分维度与问题定向改写剧本，旧版留档到 scriptReview.revisions（与界面同一份）。需先评审。",
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => {
      if (media) return json(await media.reviseScript({ sessionId: args.sessionId }));
      const { userId, projectId } = await resolveOwner(args.sessionId);
      const markdown = await reviseScript(userId, projectId);
      return json({ markdown });
    },
  );

  server.registerTool(
    "workshop_review_shot",
    {
      title: "评审分镜（文本）",
      description: "对单个分镜镜头做文本评审，判定写回 shot.review（与界面同一份）。",
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z.string().describe("镜头 id"),
      },
    },
    async (args) => {
      if (media)
        return json(await media.reviewShot({ sessionId: args.sessionId, shotId: args.shotId }));
      const { userId, projectId } = await resolveOwner(args.sessionId);
      const verdict = await reviewContent(userId, projectId, "shot", args.shotId);
      return json({ verdict });
    },
  );

  server.registerTool(
    "workshop_review_shot_image",
    {
      title: "评审分镜生图（视觉）",
      description:
        "对单个分镜镜头的已生成图片做视觉评审（看图 + 定妆照），判定写回 shot.imageReview（与界面同一份）。需该镜头已有图片。",
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z.string().describe("镜头 id"),
      },
    },
    async (args) => {
      if (media) {
        return json(
          await media.reviewShotImageReview({ sessionId: args.sessionId, shotId: args.shotId }),
        );
      }
      const { userId, projectId } = await resolveOwner(args.sessionId);
      const verdict = await reviewShotImage(userId, projectId, args.shotId);
      return json({ verdict });
    },
  );

  server.registerTool(
    "workshop_review_character",
    {
      title: "评审角色卡（文本）",
      description: "对单张角色卡做文本评审，判定写回 character.review（与界面同一份）。",
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        characterId: z.string().describe("角色 id"),
      },
    },
    async (args) => {
      if (media) {
        return json(
          await media.reviewCharacter({ sessionId: args.sessionId, characterId: args.characterId }),
        );
      }
      const { userId, projectId } = await resolveOwner(args.sessionId);
      const verdict = await reviewContent(userId, projectId, "character", args.characterId);
      return json({ verdict });
    },
  );

  server.registerTool(
    "workshop_autoselect_shot",
    {
      title: "抽卡优选镜头生图",
      description:
        "对同一镜头的 2~4 个候选生图任务逐张视觉评审，均分最高者胜；赢家判定写回 shot.imageReview（与界面同一份）。",
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z.string().describe("镜头 id"),
        taskIds: z.array(z.string().min(1)).min(2).max(4).describe("候选任务 id（2~4 个）"),
      },
    },
    async (args) => {
      if (media) {
        return json(
          await media.autoselectShot({
            sessionId: args.sessionId,
            shotId: args.shotId,
            taskIds: args.taskIds,
          }),
        );
      }
      const { userId, projectId } = await resolveOwner(args.sessionId);
      return json(await autoselectShotImage(userId, projectId, args.shotId, args.taskIds));
    },
  );

  server.registerTool(
    "workshop_regenerate_shot",
    {
      title: "重出单镜",
      description:
        "评审不合格后重出一个镜头：mode=gacha 同提示词换种子重出；mode=reprompt 据评审意见改写提示词（或用 newPrompt）后重出。两者都会把镜头退回并让 rev 自增（与界面同一份），是否立即重跑由后续 run/生图决定。",
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z.string().describe("镜头 id"),
        mode: z.enum(["gacha", "reprompt"]).describe("重出模式：gacha / reprompt"),
        newPrompt: z
          .string()
          .max(2000)
          .optional()
          .describe("reprompt 时可选的新提示词（不给则据评审意见自动改写）"),
      },
    },
    async (args) => {
      if (media) {
        return json(
          await media.regenerateShot({
            sessionId: args.sessionId,
            shotId: args.shotId,
            mode: args.mode,
            newPrompt: args.newPrompt,
          }),
        );
      }
      const { userId, projectId } = await resolveOwner(args.sessionId);
      await regenerateShot(userId, projectId, args.shotId, args.mode, args.newPrompt);
      return json({ ok: true });
    },
  );
}
