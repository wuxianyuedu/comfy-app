// ── 工坊 MCP 写内容工具（元信息 / 灵感 / 剧本 / 角色 / 分镜）──
// 从 workshop-mcp.ts 拆出，守住单文件行数上限；统一挂 schema 写前守卫与乐观并发入参。
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { logger } from "~/lib/core/logger";
import { parseProjectType } from "~/lib/workshop/project-type";
import { characterListInputSchema, shotListInputSchema } from "~/lib/workshop/write-input";
import * as orchestrator from "~/server/workshop/orchestrator";
import {
  DESTRUCTIVE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
} from "./mcp-tool-annotations";
import { fieldWarningsOfShots, storyboardWriteQualityForSession } from "./workshop-storyboard-gate";
import {
  expectedUpdatedAtSchema,
  withWriteMeta,
  writeMetaOf,
  writeOptionsFor,
} from "./workshop-write-options";

export type TextToolResult = { content: Array<{ text: string; type: "text" }> };

/** 写内容工具统一前置守卫：未就绪时抛出可行动错误，MCP SDK 会转成 isError 结果。 */
function withSchemaWriteGuard<Args>(
  schemaGuard: () => void | Promise<void>,
  handler: (args: Args) => Promise<TextToolResult>,
): (args: Args) => Promise<TextToolResult> {
  return async (args) => {
    await schemaGuard();
    return handler(args);
  };
}

/** 注册会话元信息工具（放在函数外：buildWorkshopMcpServer 受函数增长棘轮约束）。 */
export function registerMetaTools(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_set_meta",
    {
      title: "设置会话元信息",
      description:
        "更新标题 / 类型 / 基调 / 梗概 / 视觉圣经（visualBible）/ 额外负面清单（negativeExtra）。写视觉圣经会重算角色与镜头提示词；项目已挂集时同步落一份系列级风格资产。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        title: z.string().optional().describe("项目标题"),
        type: z
          .string()
          .optional()
          .describe("项目类型：short_video/micro_film/animation/ad/comic/other（不在词表报错）"),
        tone: z.string().optional().describe("基调/风格气质（如温馨、悬疑）"),
        logline: z.string().optional().describe("一句话梗概（logline）"),
        visualBible: z.string().max(8000).optional().describe("跨镜头统一的视觉圣经"),
        negativeExtra: z.string().max(4000).optional().describe("跨镜头统一的额外负面提示词"),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(
        withWriteMeta(
          await orchestrator.setMeta(
            args.sessionId,
            {
              title: args.title,
              type: args.type === undefined ? undefined : parseProjectType(args.type),
              tone: args.tone,
              logline: args.logline,
              visualBible: args.visualBible,
              negativeExtra: args.negativeExtra,
            },
            ...writeOptionsFor(args.expectedUpdatedAt),
          ),
        ),
      ),
    ),
  );
}

export function registerWriteContentTools(
  server: McpServer,
  json: (value: unknown) => TextToolResult,
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_set_idea",
    {
      title: "设置灵感",
      description: "写入 / 覆盖灵感文本（后续用于 generate_script）。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        idea: z.string().describe("灵感 / 梗概"),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(
        withWriteMeta(
          await orchestrator.setIdea(
            args.sessionId,
            args.idea,
            ...writeOptionsFor(args.expectedUpdatedAt),
          ),
        ),
      ),
    ),
  );

  server.registerTool(
    "workshop_generate_script",
    {
      title: "生成剧本",
      description:
        "调用 LLM 把 idea 扩写为 Markdown 剧本，并解析出场景列表。生成入参带会话标题、视觉圣经、额外负面清单与已有角色卡（冲突时以圣经为准），输出标题统一为会话标题；回包带 visualBibleConflicts 列出剧本里与圣经不一致的描述。已有剧本时默认直接返回既有剧本；force=true 会用新生成结果覆盖现有剧本正文与场景（原剧本不保留、会消耗 LLM 调用；不删除绑定项目）。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有剧本时是否强制重新生成，默认 false"),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(
        withWriteMeta(
          await orchestrator.generateScript(
            args.sessionId,
            args.force ?? false,
            ...writeOptionsFor(args.expectedUpdatedAt),
          ),
        ),
      ),
    ),
  );

  server.registerTool(
    "workshop_set_script",
    {
      title: "写入剧本",
      description:
        "直接写入剧本 Markdown（可选同步解析场景）。会整幅覆盖当前剧本正文（原正文不保留），parse=true 时同步重建场景列表；不删除绑定项目与已有分镜。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        markdown: z.string().describe("剧本 Markdown"),
        parse: z.boolean().optional().describe("是否同步解析场景，默认 true"),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(
        withWriteMeta(
          await orchestrator.setScript(
            args.sessionId,
            args.markdown,
            args.parse ?? true,
            ...writeOptionsFor(args.expectedUpdatedAt),
          ),
        ),
      ),
    ),
  );

  server.registerTool(
    "workshop_extract_characters",
    {
      title: "提取角色卡",
      description:
        "调用 LLM 从剧本提取角色卡，重名跳过并自动重算提示词。提取入参带视觉圣经与已有角色卡（冲突时以圣经为准），回包带 visualBibleConflicts 列出角色卡服装与圣经识别色不一致之处。已有角色卡时默认直接返回；force=true 会重新调用 LLM 提取并合并进现有角色卡、重算提示词（可能改变已有角色卡内容；不删除绑定项目）。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有角色卡时是否强制重新提取，默认 false"),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(
        withWriteMeta(
          await orchestrator.extractCharacters(
            args.sessionId,
            args.force ?? false,
            ...writeOptionsFor(args.expectedUpdatedAt),
          ),
        ),
      ),
    ),
  );

  server.registerTool(
    "workshop_set_characters",
    {
      title: "写入角色卡",
      description:
        "整幅覆盖该会话的角色卡列表：被省略的角色卡会从角色卡列表中移除（原创作内容不保留），并自动重算 positive/negative 提示词；不删除绑定项目与磁盘产物。" +
        "写面剥离服务端产出字段：portraitUrl / performanceUrl / threeViewUrl / review / rev 等不可写，给已有 id = 覆盖该角色时会按旧数组回填其定妆照 / 表演参考 / 三视图 / 评审 / 裁决（不会抹掉）；portraits 可显式写入候选参考图数组，省略时同样保留旧值；省略 id = 服务端分配唯一 char_ 前缀 id。重复角色 id 写入前校验拒绝（VALIDATION）。" +
        '每项 id 可省略（不要自编 id，复用旧 id 会让参考图与评审张冠李戴）；只想改单个角色请用 workshop_patch_character。最小可用示例：{"sessionId":"<id>","characters":[{"name":"炼","appearance":"黑发少年","costume":"黑色风衣"}]}。',
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        characters: characterListInputSchema.describe(
          "Character 数组（整幅覆盖该会话的角色卡；每项 id 可省略，省略 = 服务端新建并分配唯一 id，给已有 id = 覆盖该角色；positive/negative 提示词由服务端按字段重算，传了也不信）",
        ),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) => {
      const saved = await orchestrator.setCharacters(
        args.sessionId,
        args.characters,
        ...writeOptionsFor(args.expectedUpdatedAt),
      );
      const meta = writeMetaOf(saved);
      return json({ characters: saved, ...meta });
    }),
  );

  server.registerTool(
    "workshop_build_storyboard",
    {
      title: "拆分分镜",
      description:
        "调用 LLM 把剧本拆为镜头序列，自动匹配场景与角色并重算提示词。拆镜入参带视觉圣经、额外负面清单与已有角色卡（冲突时以圣经为准），回包带 visualBibleConflicts 列出镜头描述 / 提示词与圣经识别色不一致之处。已有分镜时默认直接返回，force=true 才重新拆分并整幅覆盖现有分镜（原镜头 id、图片/视频产物与评审不再被引用，不保留；不删除绑定项目）。回包带 quality: { blocking, warnings }（与自主 run 同一口径的分镜质量判据与字段不自洽提示）。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有分镜时是否强制重新拆分，默认 false"),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) => {
      const built = await orchestrator.buildStoryboard(
        args.sessionId,
        args.force ?? false,
        ...writeOptionsFor(args.expectedUpdatedAt),
      );
      // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- 必须先等分镜落库，再回读会话状态算质量
      const session = await orchestrator.getSession(args.sessionId);
      const shots = Array.isArray(built.shots) ? built.shots : [];
      const quality = await storyboardWriteQualityForSession(session, shots);
      return json({ ...withWriteMeta(built), quality });
    }),
  );
}

export function registerStoryboardWriteTool(
  server: McpServer,
  json: (value: unknown) => TextToolResult,
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_set_storyboard",
    {
      title: "写入分镜",
      description:
        "整幅覆盖现有分镜列表：被省略的镜头会从分镜列表中移除（原创作内容不保留），不删除绑定项目与磁盘产物；同 id 既有镜头按旧数组回填图片 / 视频片段 / 评审 / 审批 / 重试账 / 任务号（不会抹掉）。" +
        "写面只接受创作字段，服务端产出字段（status / taskId / imageUrl / audioUrl / approved / review / videoQC / previewUrl / clipStatus / clipUrl / videoVia / lipSyncNotice / reworkHistory / clipTaskId 等）不可写。" +
        "prompt 默认由服务端按场景与角色重算，显式带 promptOverridden:true 且给出非空 prompt 时保留该覆盖值，negativePrompt 仍重算。" +
        "写入前校验重复 id / 重复 index / 悬空 characterIds 或 sceneId，不通过回 VALIDATION 错误且不写入；其余质量判据与字段不自洽提示随回包 quality: { blocking, warnings } 返回（不阻断写入）。" +
        "高级字段：cameraAngle 机位角度（eye_level/low_angle/high_angle/bird_eye/dutch，与 shotType 景别正交）；referenceRoles 逐槽职责（identity/texture/background/wardrobe/prop/performance）；segments 选段（start/end/purpose，成片取第一段）；anchors 五锚（light/wardrobe/timeOfDay/geography/ambience，须逐字复制）；coverageFromShotId + coveragePreset 机位覆盖；screenDirection / axisSide 轴线约束。" +
        '每镜 id / index 均可省略：id 省略 = 服务端分配唯一 shot_ 前缀 id（不要自编 id，复用旧 id 会让参考图与评审张冠李戴）；index 省略 = 按数组顺序补 1..N；给已有 id = 覆盖该镜头。只想改单个镜头请用 workshop_patch_shot。最小可用示例：{"sessionId":"<id>","shots":[{"sceneHeading":"场景1 · 清晨的咖啡馆","shotType":"wide","description":"镜头描述"}]}。',
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        shots: shotListInputSchema.describe(
          "Shot 数组（整幅覆盖分镜；每镜 id 可省略：省略 = 服务端新建并分配唯一 id，给已有 id = 覆盖该镜头；index 可省略，按数组顺序自动补 1..N；prompt 默认由服务端按场景与角色重算，带 promptOverridden:true 时保留传入的 prompt）",
        ),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    async (args) => {
      /* 联动校验只提示不阻断：形状合法但字段之间不自洽时记可读 warn，并随回包返回。 */
      const fieldWarnings = fieldWarningsOfShots(args.shots);
      if (fieldWarnings.length > 0) {
        logger.warn(`workshop_set_storyboard 字段联动提示：${fieldWarnings.join("；")}`);
      }
      await schemaGuard();
      const saved = await orchestrator.setStoryboard(
        args.sessionId,
        args.shots,
        ...writeOptionsFor(args.expectedUpdatedAt),
      );
      // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- 必须先等分镜落库，再回读会话状态算质量
      const session = await orchestrator.getSession(args.sessionId);
      const quality = await storyboardWriteQualityForSession(session, args.shots, fieldWarnings);
      const meta = writeMetaOf(saved);
      return json({ shots: saved, ...meta, quality });
    },
  );
}
