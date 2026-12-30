import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  DESTRUCTIVE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
} from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";

function requireMedia(media: WorkshopMediaExecutor | undefined): WorkshopMediaExecutor {
  if (!media) {
    throw new Error("评审/重出工具需要应用媒体执行器（请通过带执行器的 MCP 入口调用）");
  }
  return media;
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
      annotations: WRITE_ANNOTATIONS,
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => json(await requireMedia(media).reviewScript({ sessionId: args.sessionId })),
  );

  server.registerTool(
    "workshop_revise_script",
    {
      title: "按评审改写剧本",
      description:
        "按上一轮剧本评审的低分维度与问题定向改写剧本，旧版留档到独立的剧本版本表（可用 workshop_list_script_revisions 查看并回退；与界面同一份）。需先评审。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => json(await requireMedia(media).reviseScript({ sessionId: args.sessionId })),
  );

  server.registerTool(
    "workshop_list_script_revisions",
    {
      title: "列出剧本历史版本",
      description:
        "列出会话绑定项目的剧本历史版本（AI 改写 / 回退前留档，新的在前，含正文与当时的评审判定快照）。旧 JSON 留档首次访问自动迁入剧本版本表（会写库，不是纯读）。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => {
      const executor = requireMedia(media);
      if (!executor.listScriptRevisions) {
        throw new Error("当前媒体执行器不支持列出剧本历史版本");
      }
      return json(await executor.listScriptRevisions({ sessionId: args.sessionId }));
    },
  );

  server.registerTool(
    "workshop_restore_script_revision",
    {
      title: "回退到剧本历史版本",
      description:
        "把指定历史版本写回项目剧本：整幅覆盖当前剧本正文，当前内容先留档一版（可再次回退撤销，历史版本不删）；旧评审判定与人工裁决作废（invalidatedAt），run 的评审指纹清空待复评；不删除绑定项目。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        revisionId: z.string().describe("历史版本 id（先调用 workshop_list_script_revisions）"),
      },
    },
    async (args) => {
      const executor = requireMedia(media);
      if (!executor.restoreScriptRevision) {
        throw new Error("当前媒体执行器不支持剧本版本回退");
      }
      return json(
        await executor.restoreScriptRevision({
          sessionId: args.sessionId,
          revisionId: args.revisionId,
        }),
      );
    },
  );

  server.registerTool(
    "workshop_review_shot",
    {
      title: "评审分镜（文本）",
      description: "对单个分镜镜头做文本评审，判定写回 shot.review（与界面同一份）。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z.string().describe("镜头 id"),
      },
    },
    async (args) =>
      json(
        await requireMedia(media).reviewShot({ sessionId: args.sessionId, shotId: args.shotId }),
      ),
  );

  server.registerTool(
    "workshop_review_shot_image",
    {
      title: "评审分镜生图（视觉）",
      description:
        "对单个分镜镜头的已生成图片做视觉评审（看图 + 定妆照），判定写回 shot.imageReview（与界面同一份）。需该镜头已有图片。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z.string().describe("镜头 id"),
      },
    },
    async (args) =>
      json(
        await requireMedia(media).reviewShotImageReview({
          sessionId: args.sessionId,
          shotId: args.shotId,
        }),
      ),
  );

  server.registerTool(
    "workshop_review_character",
    {
      title: "评审角色卡（文本）",
      description: "对单张角色卡做文本评审，判定写回 character.review（与界面同一份）。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        characterId: z.string().describe("角色 id"),
      },
    },
    async (args) =>
      json(
        await requireMedia(media).reviewCharacter({
          sessionId: args.sessionId,
          characterId: args.characterId,
        }),
      ),
  );

  server.registerTool(
    "workshop_autoselect_shot",
    {
      title: "抽卡优选镜头生图",
      description:
        "对同一镜头的 2~4 个候选生图任务逐张视觉评审，均分最高者胜；赢家判定写回 shot.imageReview（与界面同一份）。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z.string().describe("镜头 id"),
        taskIds: z.array(z.string().min(1)).min(2).max(4).describe("候选任务 id（2~4 个）"),
      },
    },
    async (args) =>
      json(
        await requireMedia(media).autoselectShot({
          sessionId: args.sessionId,
          shotId: args.shotId,
          taskIds: args.taskIds,
        }),
      ),
  );

  server.registerTool(
    "workshop_regenerate_shot",
    {
      title: "重出单镜",
      description:
        "评审不合格后重出一个镜头：mode=gacha 同提示词换种子重出；mode=reprompt 据评审意见改写提示词（或用 newPrompt）并同样换新种子后重出。会退回该镜头、覆盖当前图像引用并让 rev 自增（旧图不再被视为当前产物，已有评审失效；不删除绑定项目与磁盘文件），是否立即重跑由后续 run/生图决定。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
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
    async (args) =>
      json(
        await requireMedia(media).regenerateShot({
          sessionId: args.sessionId,
          shotId: args.shotId,
          mode: args.mode,
          newPrompt: args.newPrompt,
        }),
      ),
  );
}
