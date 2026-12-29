/**
 * 逐镜配音的声音绑定与音轨混音（ISSUE #5213）：纯构造，不碰 IO / DB。
 * 借鉴 LocalMiniDrama 的剧集→角色→分镜三级方言覆写、NovelVids 的资产声音绑定、
 * MiniMax H3 Director 的跨镜音频轨。
 */
import { asRecord } from "~/lib/is-record";
import { fixed } from "~/lib/number-format";

/** 声音绑定：音色 / 方言 / 语速；顺序按字典排（perfectionist）。 */
export type VoiceBinding = {
  dialect?: string | undefined;
  language?: string | undefined;
  speed?: number | undefined;
  timbre?: string | undefined;
};

/** 一条逐镜对白音轨：文件地址与在成片中的起始秒数。 */
export type DialogueTrack = {
  /** 选段裁剪后保留的时长（秒）；缺省不裁尾。 */
  duration?: number;
  file: string;
  start: number;
  /** 选段在原始镜头里的起点（秒）；缺省从 0 开始。 */
  trimStart?: number;
};

/** 只认非空字符串；脏值当没给。 */
function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** 外部 JSON → 受控声音绑定；形状不对的字段当没给，不猜。 */
function normalizeVoice(raw: Record<string, unknown>): VoiceBinding {
  const dialect = text(raw["dialect"]);
  const language = text(raw["language"]);
  const timbre = text(raw["timbre"]);
  const speed =
    typeof raw["speed"] === "number" && Number.isFinite(raw["speed"]) && raw["speed"] > 0
      ? raw["speed"]
      : undefined;
  return {
    ...(dialect === undefined ? {} : { dialect }),
    ...(language === undefined ? {} : { language }),
    ...(speed === undefined ? {} : { speed }),
    ...(timbre === undefined ? {} : { timbre }),
  };
}

/**
 * 声音归属的唯一口径：镜头覆写 > 出场角色绑定 > 空绑定（用工作流图内默认音色）。
 * 多个出场角色按顺序取第一个有绑定的。
 */
export function resolveVoice(
  characters: ReadonlyArray<{ id: string; voice?: unknown; voiceId?: unknown }>,
  characterIds: ReadonlyArray<string>,
  shotVoice: unknown,
): VoiceBinding {
  const override = asRecord(shotVoice);
  if (override !== null) {
    return normalizeVoice(override);
  }
  for (const id of characterIds) {
    const match = characters.find((candidate) => candidate.id === id);
    const binding = asRecord(match?.voice);
    const voiceId = text(match?.voiceId);
    if (binding !== null) {
      const normalized = normalizeVoice(binding);
      if (normalized.timbre === undefined && voiceId !== undefined) {
        return { ...normalized, timbre: voiceId };
      }
      return normalized;
    }
    if (voiceId !== undefined) {
      return { timbre: voiceId };
    }
  }
  return {};
}

/** TTS 工作流输入参数：对白文本 + 声音绑定，只下发有值的字段。 */
export function ttsParamsOf(opts: {
  dialogue: string;
  voice: VoiceBinding;
  workflowId?: string;
}): Record<string, unknown> {
  const { dialogue, voice, workflowId } = opts;
  const params: Record<string, unknown> = { text: dialogue.trim() };
  const { dialect, language, speed, timbre } = voice;
  if (dialect !== undefined) {
    params["dialect"] = dialect;
  }
  if (language !== undefined && language !== "") {
    params["language"] = language;
  }
  if (speed !== undefined) {
    params["speed"] = speed;
  }
  if (timbre !== undefined) {
    params["timbre"] = timbre;
  }
  if (workflowId !== undefined && workflowId !== "") {
    params["workflowId"] = workflowId;
  }
  return params;
}

/** 可重试的瞬时故障词表；业务失败（缺工作流 / 形状非法）不在这里重试。 */
const TRANSIENT_PATTERNS = [
  "429",
  "503",
  "connection reset",
  "econnreset",
  "service unavailable",
  "timeout",
  "timed out",
];

/** 最多 3 次尝试（attempt 0/1 可重试）；只有瞬时故障才重试。 */
export function shouldRetryTts(attempt: number, error: string): boolean {
  if (attempt >= 2) {
    return false;
  }
  const lowered = error.toLowerCase();
  return TRANSIENT_PATTERNS.some((pattern) => lowered.includes(pattern));
}

/** 对白 ducking 口径（ISSUE #5307，借鉴 liblibTv 工艺手册 6.3）：
 *  BGM 在对白下自动衰减 —— 0.3s 衰减、0.5s 回升、约 12dB 压缩比；
 *  threshold 取低值，让轻对白也能触发。 */
const DUCK_ATTACK_MS = 300;
const DUCK_RELEASE_MS = 500;
const DUCK_RATIO = 12;
const DUCK_THRESHOLD = 0.01;

function bgmInputOf(bgm: string | undefined): string | undefined {
  return bgm !== undefined && bgm !== "" ? bgm : undefined;
}

function bgmNumberOf(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function dialogueTrimPrefix(track: DialogueTrack): string {
  const trimStart =
    typeof track.trimStart === "number" && Number.isFinite(track.trimStart)
      ? Math.max(0, track.trimStart)
      : 0;
  const duration =
    typeof track.duration === "number" && Number.isFinite(track.duration) && track.duration > 0
      ? track.duration
      : 0;
  if (trimStart === 0 && duration === 0) {
    return "";
  }
  const parts = [`start=${fixed(trimStart, 2) ?? "0"}`];
  if (duration > 0) {
    parts.push(`end=${fixed(trimStart + duration, 2) ?? "0"}`);
  }
  return `atrim=${parts.join(":")},asetpts=PTS-STARTPTS,`;
}

function appendDialogueFilters(
  tracks: ReadonlyArray<DialogueTrack>,
  filters: Array<string>,
): Array<string> {
  tracks.forEach((track, index) => {
    const delay = Math.max(0, Math.round(track.start * 1000));
    filters.push(`[${index + 1}:a]${dialogueTrimPrefix(track)}adelay=${delay}|${delay}[d${index}]`);
  });
  return tracks.map((_, index) => `[d${index}]`);
}

function appendBgmFilter(
  filters: Array<string>,
  bgmIndex: number,
  opts: {
    duration?: number | undefined;
    fadeIn?: number | undefined;
    fadeOut?: number | undefined;
    volume?: number | undefined;
  },
): string {
  const chain: Array<string> = [];
  const volume = bgmNumberOf(opts.volume);
  if (volume !== undefined) {
    chain.push(`volume=${volume}`);
  }
  const fadeIn = bgmNumberOf(opts.fadeIn);
  if (fadeIn !== undefined && fadeIn > 0) {
    chain.push(`afade=t=in:st=0:d=${fixed(fadeIn, 2) ?? "0"}`);
  }
  const fadeOut = bgmNumberOf(opts.fadeOut);
  const duration = bgmNumberOf(opts.duration);
  if (fadeOut !== undefined && fadeOut > 0 && duration !== undefined && duration > 0) {
    const start = Math.max(0, duration - fadeOut);
    chain.push(`afade=t=out:st=${fixed(start, 2) ?? "0"}:d=${fixed(fadeOut, 2) ?? "0"}`);
  }
  if (chain.length === 0) {
    return `[${bgmIndex}:a]`;
  }
  filters.push(`[${bgmIndex}:a]${chain.join(",")}[bgm]`);
  return "[bgm]";
}

function appendMixFilters(
  filters: Array<string>,
  parts: {
    bgm: string | undefined;
    bgmLabel: string;
    dialogueLabels: Array<string>;
    ducking: boolean;
  },
): void {
  const { bgm, bgmLabel, dialogueLabels, ducking } = parts;
  const hasBgm = bgm !== undefined;
  const dialogueLabelText = dialogueLabels.join("");
  const dialogueCount = dialogueLabels.length;
  if (hasBgm && dialogueCount > 0 && ducking) {
    filters.push(
      `${dialogueLabelText}amix=inputs=${dialogueCount}:dropout_transition=0:normalize=0[dg]`,
    );
    filters.push("[dg]asplit=2[dgout][dgsc]");
    filters.push(
      `${bgmLabel}[dgsc]sidechaincompress=threshold=${DUCK_THRESHOLD}:ratio=${DUCK_RATIO}:attack=${DUCK_ATTACK_MS}:release=${DUCK_RELEASE_MS}[ducked]`,
    );
    filters.push("[dgout][ducked]amix=inputs=2:dropout_transition=0[a]");
  } else if (hasBgm && dialogueCount > 0) {
    filters.push(`${dialogueLabelText}amix=inputs=${dialogueCount}:dropout_transition=0[dg]`);
    filters.push(`[dg]${bgmLabel}amix=inputs=2:dropout_transition=0[a]`);
  } else if (dialogueCount > 0) {
    filters.push(`${dialogueLabelText}amix=inputs=${dialogueCount}:dropout_transition=0[a]`);
  } else {
    filters.push(`${bgmLabel}amix=inputs=1:dropout_transition=0[a]`);
  }
}

/**
 * 逐镜对白轨 + BGM 混音的 ffmpeg 参数（纯函数）。
 * 每镜音轨按 start 用 adelay 对齐，没有产物的静音镜直接缺席；BGM 可缺省。
 * 对白与 BGM 同时在场时按 ducking 开关决定是否 sidechaincompress。
 */
export function buildDialogueMixArgs(opts: {
  bgm?: string | undefined;
  bgmFadeIn?: number | undefined;
  bgmFadeOut?: number | undefined;
  /** BGM 是否循环铺满成片（默认 false；成片设置默认开启）。 */
  bgmLoop?: boolean | undefined;
  bgmVolume?: number | undefined;
  dialogueTracks: ReadonlyArray<DialogueTrack>;
  ducking?: boolean | undefined;
  /** 成片总时长（秒），用于 BGM 淡出起点。 */
  duration?: number | undefined;
  /** 混音后过 EBU 响度 loudnorm；默认 true。 */
  loudnorm?: boolean | undefined;
  output: string;
  video: string;
}): Array<string> {
  const { bgm, dialogueTracks, output, video } = opts;
  const args: Array<string> = ["-y", "-i", video];
  for (const track of dialogueTracks) {
    args.push("-i", track.file);
  }
  const bgmSource = bgmInputOf(bgm);
  if (bgmSource !== undefined) {
    if (opts.bgmLoop === true) {
      args.push("-stream_loop", "-1");
    }
    args.push("-i", bgmSource);
  }
  if (dialogueTracks.length === 0 && bgmSource === undefined) {
    return [...args, "-map", "0:v", "-c", "copy", output];
  }
  const filters: Array<string> = [];
  const dialogueLabels = appendDialogueFilters(dialogueTracks, filters);
  const bgmLabel =
    bgmSource === undefined
      ? `[${dialogueTracks.length + 1}:a]`
      : appendBgmFilter(filters, dialogueTracks.length + 1, {
          volume: opts.bgmVolume,
          fadeIn: opts.bgmFadeIn,
          fadeOut: opts.bgmFadeOut,
          duration: opts.duration,
        });
  appendMixFilters(filters, {
    bgm: bgmSource,
    bgmLabel,
    dialogueLabels,
    ducking: opts.ducking !== false,
  });
  const loudnorm = opts.loudnorm !== false;
  if (loudnorm) {
    filters.push("[a]loudnorm=I=-16:TP=-1.5:LRA=11[al]");
  }
  return [
    ...args,
    "-filter_complex",
    filters.join(";"),
    "-map",
    "0:v",
    "-map",
    loudnorm ? "[al]" : "[a]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-shortest",
    output,
  ];
}

/** `filmShot.params`（JSON 列）里的配音产物地址；只认非空字符串。 */
export function audioPathOfParams(params: unknown): string | null {
  return text(asRecord(params)?.["audioPath"]) ?? null;
}
