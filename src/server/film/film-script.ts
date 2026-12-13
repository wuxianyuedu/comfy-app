/**
 * `film-script.ts` — 「剧本 → 分镜（镜头提示词列表）」（从 `orchestrator.ts` 拆出）。
 *
 * LLM 结构化解析 + 离线兜底（复用工坊的 `parseIdeaToScenes`），产出 `FilmShotInput[]`。
 * 提示词拼装口径（基础动作 + 机位关键词 + 风格锚，负向 = 基底 + 风格负向）只此一处。
 */

import { clamp } from "~/lib/clamp";
import { completeLLMStructured, getLLMConfig } from "~/lib/llm/server";
import { parseIdeaToScenes } from "~/lib/workshop/script-parser";
import { isProjectType } from "~/lib/workshop/types";
import { z } from "zod";

import type { FilmShotInput } from "./film-types";

const FILM_NEGATIVE =
  "low quality, blurry, deformed, watermark, text, distorted, extra limbs, bad anatomy";

const CAMERA_KEYWORDS = [
  "cinematic wide shot",
  "medium shot, waist-up",
  "close-up, detailed face",
  "extreme wide shot, epic scale",
  "low angle shot",
  "high angle shot",
  "tracking shot, dynamic motion",
  "slow drift, dreamy atmosphere",
];

/** unknown → string：与原 `String(x)` / 模板插值行为逐值一致。 */
const toStr = (v: unknown): string => String(v);

// ── script → storyboard ────────────────────────────────────
const ShotSchema = z.object({
  heading: z.unknown(),
  action: z.unknown(),
  dialogue: z.unknown(),
  shotCount: z.unknown(),
});

async function expandScriptLLM(raw: string): Promise<
  Array<{
    action: string;
    dialogue: string;
    heading: string;
    shotCount: number;
  }>
> {
  // 结构化 JSON 解析：低温度（code 任务）+ Zod 校验，避免手写正则/JSON.parse 不稳。
  const cfg = await getLLMConfig({ taskType: "code" });

  const sys =
    "你是一个影视分镜助手。用户会给出一段创意 / 剧本 / 一句话。请把它拆分成分镜场景，" +
    "每个场景给出标题、画面动作描述、台词旁白、建议镜头数(shotCount 1-4)。只输出 JSON 数组，" +
    '不要解释，格式：[{"heading":"场景1","action":"画面描述","dialogue":"台词","shotCount":2}]';

  const shots = await completeLLMStructured(
    cfg,
    [
      { role: "system", content: sys },
      { role: "user", content: raw },
    ],
    z.array(ShotSchema),
  );

  return shots.map((rec) => ({
    heading: toStr(rec.heading ?? "场景"),
    action: toStr(rec.action ?? raw),
    dialogue: toStr(rec.dialogue ?? ""),
    shotCount: clamp(Number(rec.shotCount ?? 2) || 2, 1, 4),
  }));
}

/** 把原始剧本变成有序的镜头提示词列表。 */
export async function parseScriptToShots(
  raw: string,
  type: string,
  stylePrompt?: string,
  styleNegative?: string,
): Promise<Array<FilmShotInput>> {
  let scenes: Array<{ action: string; heading: string; shotCount: number }>;
  try {
    const expanded = await expandScriptLLM(raw);
    scenes = expanded.map((scene) => ({
      heading: scene.heading,
      action: scene.action,
      shotCount: scene.shotCount,
    }));
  } catch {
    // 离线兜底 —— 复用工坊解析器
    const sc = parseIdeaToScenes(raw, {
      title: "",
      // type 是外来字符串：不在词表回落 "short_video"（parseIdeaToScenes 的既定默认）。
      type: isProjectType(type) ? type : "short_video",
      tone: "",
      logline: "",
    });
    scenes = sc.map((scene) => ({
      heading: scene.heading,
      action: `${scene.action}${scene.dialogue ? ` ${scene.dialogue}` : ""}`,
      shotCount: scene.shotCount,
    }));
  }

  const shots: Array<FilmShotInput> = [];
  let order = 0;
  for (const sc of scenes) {
    for (let i = 0; i < sc.shotCount; i++) {
      const cam = CAMERA_KEYWORDS[order % CAMERA_KEYWORDS.length];
      const base = sc.action.trim() || raw.trim();
      const parts = [base, cam];
      if (stylePrompt !== undefined && stylePrompt !== "") {
        parts.push(stylePrompt);
      }
      const prompt = parts.filter(Boolean).join(", ");
      const negative = [FILM_NEGATIVE, styleNegative].filter(Boolean).join(", ");
      shots.push({
        order: order++,
        heading: sc.heading,
        prompt,
        negative,
      });
    }
  }
  return shots.length ? shots : [{ order: 0, heading: "镜头 1", prompt: raw.trim() }];
}
