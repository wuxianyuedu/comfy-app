/**
 * 工坊会话级音频配置：BGM / 字幕 / 默认 TTS 工作流。
 *
 * 不新增数据库列（production 的 JSON 列会被界面自动保存覆盖，加列又牵动迁移），
 * 沿用 `data/` 下的 JSON 配置先例，按 sessionId 一文件落 `workshopDataPath("workshop-audio")`。
 * 纯 Node 模块（无 `server-only` / `~/env`），stdio 与 Next 服务端共用同一份读写口径。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { clamp } from "~/lib/clamp";
import { asRecord } from "~/lib/is-record";
import { safeFileNameSegment } from "~/lib/safe-name";

import { workshopDataPath } from "./data-root";

export type WorkshopBgmSetting = {
  ducking: boolean;
  name: string;
  volume: number;
};

export type WorkshopSubtitleSetting = {
  language: string;
  on: boolean;
  wordLevel: boolean;
};

export type WorkshopAudioSettings = {
  bgm: WorkshopBgmSetting | null;
  subtitles: WorkshopSubtitleSetting;
  ttsWorkflowId?: string;
};

export const DEFAULT_BGM_DUCKING = true;
export const DEFAULT_BGM_VOLUME = 0.35;
export const DEFAULT_SUBTITLE_LANGUAGE = "zh-CN";

export function defaultAudioSettings(): WorkshopAudioSettings {
  return {
    bgm: null,
    subtitles: {
      language: DEFAULT_SUBTITLE_LANGUAGE,
      on: true,
      wordLevel: true,
    },
  };
}

function settingsFile(sessionId: string): string {
  const safe = safeFileNameSegment(sessionId) || "session";
  return workshopDataPath("workshop-audio", `${safe}.json`);
}

function clampVolume(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? clamp(value, 0, 2) : fallback;
}

/** 外部 JSON → 受控配置；形状不对的字段回落默认值，不猜。 */
export function normalizeAudioSettings(raw: unknown): WorkshopAudioSettings {
  const base = defaultAudioSettings();
  const rec = asRecord(raw);
  if (rec === null) {
    return base;
  }
  const bgmRec = asRecord(rec["bgm"]);
  const bgmName = typeof bgmRec?.["name"] === "string" ? bgmRec["name"] : "";
  const bgm =
    bgmRec !== null && bgmName !== ""
      ? {
          ducking: typeof bgmRec["ducking"] === "boolean" ? bgmRec["ducking"] : DEFAULT_BGM_DUCKING,
          name: bgmName,
          volume: clampVolume(bgmRec["volume"], DEFAULT_BGM_VOLUME),
        }
      : null;
  const subRec = asRecord(rec["subtitles"]) ?? {};
  const language =
    typeof subRec["language"] === "string" && subRec["language"].trim() !== ""
      ? subRec["language"].trim()
      : base.subtitles.language;
  const ttsWorkflowId =
    typeof rec["ttsWorkflowId"] === "string" && rec["ttsWorkflowId"] !== ""
      ? rec["ttsWorkflowId"]
      : undefined;
  return {
    bgm,
    subtitles: {
      language,
      on: typeof subRec["on"] === "boolean" ? subRec["on"] : base.subtitles.on,
      wordLevel:
        typeof subRec["wordLevel"] === "boolean" ? subRec["wordLevel"] : base.subtitles.wordLevel,
    },
    ...(ttsWorkflowId === undefined ? {} : { ttsWorkflowId }),
  };
}

export async function readAudioSettings(sessionId: string): Promise<WorkshopAudioSettings> {
  try {
    const text = await fs.readFile(settingsFile(sessionId), "utf8");
    return normalizeAudioSettings(JSON.parse(text) as unknown);
  } catch {
    /* catch-ignore: 文件不存在 / 坏 JSON 都按默认配置读，写入时再覆盖 */
    return defaultAudioSettings();
  }
}

export async function writeAudioSettings(
  sessionId: string,
  patch: {
    bgm?: WorkshopBgmSetting | null;
    subtitles?: Partial<WorkshopSubtitleSetting>;
    ttsWorkflowId?: string | null;
  },
): Promise<WorkshopAudioSettings> {
  const current = await readAudioSettings(sessionId);
  const next: WorkshopAudioSettings = {
    bgm: patch.bgm === undefined ? current.bgm : patch.bgm,
    subtitles: { ...current.subtitles, ...patch.subtitles },
    ...(patch.ttsWorkflowId === undefined
      ? current.ttsWorkflowId === undefined
        ? {}
        : { ttsWorkflowId: current.ttsWorkflowId }
      : patch.ttsWorkflowId === null || patch.ttsWorkflowId === ""
        ? {}
        : { ttsWorkflowId: patch.ttsWorkflowId }),
  };
  const normalized = normalizeAudioSettings(next);
  const file = settingsFile(sessionId);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${String(process.pid)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(normalized, null, 2), "utf8");
  await fs.rename(tmp, file);
  return normalized;
}
