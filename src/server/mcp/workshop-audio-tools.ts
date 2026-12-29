import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { isSafeBgmName } from "~/lib/film/bgm-name";
import * as orchestrator from "~/server/workshop/orchestrator";
import {
  DEFAULT_BGM_DUCKING,
  DEFAULT_BGM_VOLUME,
  readAudioSettings,
  writeAudioSettings,
} from "~/server/workshop/audio-settings";
import {
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
} from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";

function json(value: unknown): { content: Array<{ text: string; type: "text" }> } {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  };
}

function registerListVoicesTool(server: McpServer, media: WorkshopMediaExecutor | undefined): void {
  server.registerTool(
    "workshop_list_voices",
    {
      title: "列出可用音色与音频配置",
      description:
        '返回会话内角色音色绑定（voiceId / voice）、音色目录（voiceCatalog：从 TTS 工作流的音色枚举项提取，每项 { id, name, workflowIds }）、匹配 TTS 的工作流候选（ttsWorkflows，与 workshop_list_workflows(kind="tts") 同口径）、BGM 库曲目（bgmTracks），以及当前会话的音频设置（bgm / subtitles / ttsWorkflowId）。用于配音前确认可用音色、TTS 工作流与现有角色音色；set_shot_audio.voiceId 取 voiceCatalog[].id，ttsWorkflowId 取 ttsWorkflows[].id。目录读取失败会如实报错（不再回落空数组）。',
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        sessionId: z
          .string()
          .describe("会话 id（取自 workshop_create_session / workshop_list_sessions）"),
      },
    },
    async (args) => {
      if (media?.listVoices === undefined) {
        throw new Error("列出音色目录需要应用内媒体执行器（请通过应用内 MCP 或已启动应用调用）");
      }
      const state = await orchestrator.getSession(args.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${args.sessionId}`);
      }
      const [catalog, settings] = await Promise.all([
        media.listVoices({ sessionId: args.sessionId }),
        readAudioSettings(args.sessionId),
      ]);
      const characters = state.characters.map((character) => ({
        id: character.id,
        name: character.name,
        voice: character.voice ?? null,
        voiceId: character.voiceId ?? character.voice?.timbre ?? null,
      }));
      const voices = [
        ...new Set(
          [
            ...state.characters.map((c) => c.voiceId ?? c.voice?.timbre),
            ...state.shots.map((shot) => shot.voice?.timbre),
          ].filter((value): value is string => typeof value === "string" && value !== ""),
        ),
      ];
      return json({
        bgmTracks: catalog.bgmTracks,
        characters,
        sessionId: args.sessionId,
        settings,
        ttsWorkflows: catalog.ttsWorkflows,
        voiceCatalog: catalog.voiceCatalog,
        voices,
      });
    },
  );
}

/** 工坊音频面：列音色 / 逐镜 TTS / 上传音频 / BGM / 字幕。 */
export function registerAudioTools(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
): void {
  registerListVoicesTool(server, media);

  server.registerTool(
    "workshop_set_shot_audio",
    {
      title: "逐镜配音（TTS）",
      description:
        "为镜头生成对白配音：文本取 text 或镜头既有 dialogue，音色取 voiceId（缺省沿用镜头覆写 / 出场角色 voiceId / voice.timbre），可指定 speed 与 ttsWorkflowId（缺省用会话设置或工作流库中匹配 TTS/配音的工作流）。提交 TTS 工作流任务，有界等待 waitSeconds≤55；成功后把音频地址写回 shot.audioUrl，超时回 pending（任务继续后台跑并自动回写，可用 workshop_poll_task 查询）。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z
          .string()
          .describe("会话 id（取自 workshop_create_session / workshop_list_sessions）"),
        shotId: z.string().describe("目标镜头 id（取自 workshop_get_session 的 shots[].id）"),
        text: z.string().optional().describe("台词文本；缺省用镜头 dialogue"),
        voiceId: z
          .string()
          .optional()
          .describe(
            "音色 id（写入镜头声音绑定 timbre；候选取自 workshop_list_voices 的 voiceCatalog[].id）",
          ),
        speed: z.number().positive().optional().describe("语速倍率（>0）"),
        ttsWorkflowId: z
          .string()
          .optional()
          .describe(
            'TTS 工作流 id（取自 workshop_list_workflows(kind="tts") 或 workshop_list_voices 的 ttsWorkflows[].id）；缺省用会话设置或自动匹配',
          ),
        waitSeconds: z
          .number()
          .int()
          .min(1)
          .max(55)
          .optional()
          .describe("本次调用最多等待秒数（默认 45，上限 55）"),
      },
    },
    async (args) => {
      if (media?.synthesizeShotAudio === undefined) {
        throw new Error("逐镜配音需要应用内媒体执行器（请通过应用内 MCP 或已启动应用调用）");
      }
      if (args.ttsWorkflowId !== undefined && args.ttsWorkflowId !== "") {
        await writeAudioSettings(args.sessionId, { ttsWorkflowId: args.ttsWorkflowId });
      }
      const result = await media.synthesizeShotAudio(args);
      return json({
        ...result,
        ...(result.status === "pending" && result.taskId
          ? {
              note: "TTS 任务仍在跑（超时不是失败）：用 workshop_poll_task(taskId) 查询；完成后音频地址会自动写回 shot.audioUrl",
            }
          : {}),
      });
    },
  );

  server.registerTool(
    "workshop_upload_audio",
    {
      title: "上传逐镜音频",
      description:
        "把外部音频设为镜头对白音轨：传 dataUrl（audio/*;base64）或本机 path（MP3/WAV/M4A/AAC/FLAC/OGG/OPUS/WEBM，≤100MB）。音频收进产物根 generated/audio/workshop/<sessionId>/ 并写回 shot.audioUrl，后续 compose_final 会混入对白轨。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z
          .string()
          .describe("会话 id（取自 workshop_create_session / workshop_list_sessions）"),
        shotId: z.string().describe("目标镜头 id（取自 workshop_get_session 的 shots[].id）"),
        dataUrl: z.string().optional().describe("音频 data URL（data:audio/mpeg;base64,...）"),
        path: z.string().optional().describe("本机音频文件绝对/相对路径"),
      },
    },
    async (args) => {
      if (media?.uploadShotAudio === undefined) {
        throw new Error("上传音频需要应用内媒体执行器（请通过应用内 MCP 或已启动应用调用）");
      }
      return json(
        await media.uploadShotAudio({
          dataUrl: args.dataUrl,
          path: args.path,
          sessionId: args.sessionId,
          shotId: args.shotId,
        }),
      );
    },
  );

  server.registerTool(
    "workshop_set_bgm",
    {
      title: "设置会话 BGM",
      description:
        '设置会话级背景音乐：trackId 取 BGM 库文件名（workshop_list_voices 的 bgmTracks，可先通过 /api/film/bgm 上传），preset:"none" 或 trackId:"" 清空；volume 0–2（默认 0.35），ducking 默认 true（对白下自动闪避）。配置落 data/workshop-audio/<sessionId>.json，compose_final 时自动使用；compose_final.audio.bgm 可再覆写。',
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        trackId: z.string().optional().describe("BGM 库文件名；空字符串表示清空"),
        preset: z.enum(["none"]).optional().describe("预置操作：none = 清空 BGM"),
        volume: z.number().min(0).max(2).optional().describe("BGM 音量倍率 0–2，默认 0.35"),
        ducking: z.boolean().optional().describe("对白下是否自动闪避 BGM，默认 true"),
      },
    },
    async (args) => {
      const state = await orchestrator.getSession(args.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${args.sessionId}`);
      }
      if (args.preset === "none" || args.trackId === "") {
        const settings = await writeAudioSettings(args.sessionId, { bgm: null });
        return json(settings);
      }
      const name = args.trackId;
      if (name === undefined || name === "") {
        throw new Error('需要 trackId（BGM 库文件名）或 preset:"none" 清空 BGM');
      }
      if (!isSafeBgmName(name)) {
        throw new Error("BGM 文件名不合法（不能含路径分隔符或 . / ..）");
      }
      if (media?.listVoices !== undefined) {
        const catalog = await media.listVoices({ sessionId: args.sessionId });
        if (!catalog.bgmTracks.includes(name)) {
          throw new Error(
            `BGM 库中没有该曲目：${name}。可用曲目：${catalog.bgmTracks.join("、") || "（空，请先上传到 /api/film/bgm）"}`,
          );
        }
      }
      const current = await readAudioSettings(args.sessionId);
      const settings = await writeAudioSettings(args.sessionId, {
        bgm: {
          ducking: args.ducking ?? current.bgm?.ducking ?? DEFAULT_BGM_DUCKING,
          name,
          volume: args.volume ?? current.bgm?.volume ?? DEFAULT_BGM_VOLUME,
        },
      });
      return json(settings);
    },
  );

  server.registerTool(
    "workshop_set_subtitles",
    {
      title: "设置会话字幕",
      description:
        "设置会话级字幕配置：on 开关（默认 true）、wordLevel 词级字幕（默认 true）、language 目标语言（默认 zh-CN，透传给 TTS）。配置落 data/workshop-audio/<sessionId>.json，compose_final 建片时自动用于字幕烧录与整片 SRT。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        on: z.boolean().optional().describe("是否开启字幕，默认 true"),
        wordLevel: z.boolean().optional().describe("是否输出词级字幕，默认 true"),
        language: z.string().optional().describe("字幕 / 配音目标语言，默认 zh-CN"),
      },
    },
    async (args) => {
      const state = await orchestrator.getSession(args.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${args.sessionId}`);
      }
      const settings = await writeAudioSettings(args.sessionId, {
        subtitles: {
          ...(args.on === undefined ? {} : { on: args.on }),
          ...(args.wordLevel === undefined ? {} : { wordLevel: args.wordLevel }),
          ...(args.language === undefined || args.language.trim() === ""
            ? {}
            : { language: args.language.trim() }),
        },
      });
      return json(settings);
    },
  );
}
