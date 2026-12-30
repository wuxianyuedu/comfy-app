import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { characterPatchSchema, shotPatchSchema } from "~/lib/workshop/write-input";
import * as orchestrator from "~/server/workshop/orchestrator";
import { WRITE_IDEMPOTENT_ANNOTATIONS } from "./mcp-tool-annotations";
import { storyboardWriteQualityForSession } from "./workshop-storyboard-gate";
import { expectedUpdatedAtSchema, writeMetaOf, writeOptionsFor } from "./workshop-write-options";

export type TextToolResult = { content: Array<{ text: string; type: "text" }> };

/** 单条 patch 工具：按 id 局部更新，只改显式给出的创作字段，不碰服务端状态。 */
export function registerWorkshopPatchTools(
  server: McpServer,
  json: (value: unknown) => TextToolResult,
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_patch_character",
    {
      title: "局部更新角色卡",
      description:
        "按 characterId 对单个角色做局部更新（patch 语义）：只改 patch 中显式给出的创作字段（含 portraits 候选参考图数组），未给出的字段与定妆照 / 表演参考 / 三视图 / 评审 / 裁决 / rev 保持不变；服务端自有字段（portraitUrl / performanceUrl / threeViewUrl / review 等）不可写。角色不存在时报错，不删除其他角色，不影响绑定项目。" +
        '最小示例：{"sessionId":"<id>","characterId":"char_xxx","patch":{"appearance":"黑发少年"}}。',
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        characterId: z
          .string()
          .min(1)
          .describe("要更新的角色 id（来自 workshop_get_session include:['characters']）"),
        patch: characterPatchSchema,
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    async (args) => {
      await schemaGuard();
      const character = await orchestrator.patchCharacter(
        args.sessionId,
        args.characterId,
        args.patch,
        ...writeOptionsFor(args.expectedUpdatedAt),
      );
      const meta = writeMetaOf(character);
      return json({ character, ...meta });
    },
  );

  server.registerTool(
    "workshop_patch_shot",
    {
      title: "局部更新分镜镜头",
      description:
        "按 shotId 对单个镜头做局部更新（patch 语义）：只改 patch 中显式给出的创作字段，未给出的字段与图片 / 视频片段 / 评审 / 审批 / 重试账 / 任务号保持不变；服务端自有字段（status / imageUrl / clipUrl / review / videoQC / reworkHistory 等）不可写。写入前校验重复 id / index 与悬空 characterIds / sceneId，不通过回 VALIDATION 错误且不修改绑定项目。" +
        "改 description / shotType / characterIds 会清除 prompt 覆盖并重算提示词；给出非空 prompt 则按覆盖保留。回包 shot 为更新后的镜头，quality 为分镜质量摘要。" +
        '最小示例：{"sessionId":"<id>","shotId":"shot_xxx","patch":{"description":"镜头描述"}}。',
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        shotId: z
          .string()
          .min(1)
          .describe("要更新的镜头 id（来自 workshop_get_session 的 shots[].id）"),
        patch: shotPatchSchema,
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    async (args) => {
      await schemaGuard();
      const saved = await orchestrator.patchShot(
        args.sessionId,
        args.shotId,
        args.patch,
        ...writeOptionsFor(args.expectedUpdatedAt),
      );
      // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- 必须先等 patch 落库，再回读会话状态算分镜质量，顺序不可交换
      const session = await orchestrator.getSession(args.sessionId);
      const shots = Array.isArray(session?.shots) ? session.shots : [];
      const quality = await storyboardWriteQualityForSession(session, shots);
      const shot = shots.find((item) => item.id === args.shotId) ?? saved;
      const meta = writeMetaOf(saved);
      return json({ quality, shot, ...meta });
    },
  );
}
