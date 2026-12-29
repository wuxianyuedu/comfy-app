// ── 影片合成的纯步函数（ffmpeg 参数 / 滤镜 / 字幕构造）───────────────────
// 从 `orchestrator.ts` 的 `composeFilm` 抽出的纯函数：只吃参数、吐字符串 / 数组，不碰 IO / DB / 时钟。
// 逐镜归一化参数收成 `buildNormalizeArgs`，以 `srtPath` 是否为 null 决定接不接字幕滤镜；
// 成片字幕统一烧录参数收成 `buildSubtitleBurnArgs`（字幕轨独立于镜头归一化阶段）。
import { normalizeSlashes } from "~/lib/path-display";
import { clamp } from "~/lib/clamp";
import { filmVideoEncodeArgs, type FilmEncodeProfileId } from "~/lib/film/film-output";
import { fixed } from "~/lib/number-format";
import { artifactDiskPath, generatedRoot } from "~/lib/media/output-paths";

/** 交付前放大的缩放重采样算法（ffmpeg scale flags）。 */
export const LANCZOS_SCALE_FLAG = "lanczos";

/** ffmpeg 缩放滤镜表达式里的字符转义（单引号与冒号）。 */
function escapeFilter(s: string): string {
  return s.replaceAll("'", String.raw`\'`).replaceAll(":", String.raw`\:`);
}

/** 单个镜头归一化到统一画幅 / 帧率的 `vf` 滤镜串。
 *
 *  不再给每镜写死淡入淡出：只有整片首镜传 `fadeIn`、末镜传 `fadeOut`（0.5 秒），
 *  其余镜头保持硬切；`duration` 用来把淡出起点钳在本镜时长内。 */
export function buildSegmentVf(opts: {
  duration: number;
  fadeIn?: number | undefined;
  fadeOut?: number | undefined;
  fps: number;
  height: number;
  /** 交付前放大：缩放到目标分辨率时用 lanczos 高质量重采样。 */
  highQualityScale?: boolean | undefined;
  /** 显式要求运动插帧时才走 minterpolate；默认 fps 滤镜做帧保持（动漫一拍二 / 一拍三节奏）。 */
  interpolate?: boolean | undefined;
  width: number;
}): string {
  const { width: W, height: H, fps, duration } = opts;
  const scaleFlags = opts.highQualityScale === true ? `:flags=${LANCZOS_SCALE_FLAG}` : "";
  const filters = [
    `scale=${W}:${H}:force_original_aspect_ratio=decrease${scaleFlags}`,
    `pad=${W}:${H}:(${W}-iw)/2:(${H}-ih)/2`,
    "setsar=1",
    opts.interpolate === true
      ? `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:vsbmc=1`
      : `fps=${fps}`,
  ];
  const fadeIn = Math.min(Math.max(0, opts.fadeIn ?? 0), Math.max(0, duration));
  if (fadeIn > 0) {
    filters.push(`fade=t=in:st=0:d=${fixed(fadeIn, 2) ?? "0"}`);
  }
  const fadeOut = Math.min(Math.max(0, opts.fadeOut ?? 0), Math.max(0, duration));
  if (fadeOut > 0) {
    const fadeOutStart = Math.max(0, duration - fadeOut);
    filters.push(`fade=t=out:st=${fixed(fadeOutStart, 2) ?? "0"}:d=${fixed(fadeOut, 2) ?? "0"}`);
  }
  return filters.join(",");
}

/** 秒数 → SRT 时间戳 `hh:mm:ss,mmm`（按时 / 分 / 秒进位；毫秒沿用既有整秒口径，恒 000）。
 *
 *  #4739：此前按「秒永远两位数」拼（`padStart(2, "0")`），镜头时长 ≥60s 时
 *  产出 `00:00:75,000` 这类**非法 SRT**（秒位必须 00-59），字幕烧录失败、
 *  长镜头字幕被静默丢弃（只留一条 warn）。这里按全量进位格式化，时长多大都合法。 */
export function formatSrtTimestamp(seconds: number): string {
  const totalSec = Math.max(0, Math.floor(seconds));
  const s = totalSec % 60;
  const m = Math.floor(totalSec / 60) % 60;
  const h = Math.floor(totalSec / 3600);
  const p2 = (n: number): string => String(n).padStart(2, "0");
  return `${p2(h)}:${p2(m)}:${p2(s)},000`;
}

/** 一条字幕的 SRT 文件内容（单条：0 → 镜头时长）。
 *
 *  `text` 由调用方传入（旧接口）；成片字幕轨已改走 `~/lib/film/subtitles`。 */
export function buildSrtBody(opts: { dur: number; text: string }): string {
  const { text, dur } = opts;
  return `1\n00:00:00,000 --> ${formatSrtTimestamp(dur)}\n${text}\n`;
}

export { subtitleTextOf } from "~/lib/film/subtitles";

/** 多镜合并 SRT：逐镜时长累加成时间轴，与单镜烧录用同一份文本口径。
 *  给了 `start`（含转场的整片时间线）就从该起点排字幕，缺省按累加游标。
 *  空文本的镜头跳过（不产出空字幕条目），全空时返回空串。 */
export function buildFilmSrt(items: Array<{ dur: number; start?: number; text: string }>): string {
  let cursor = 0;
  const blocks: Array<string> = [];
  let index = 1;
  for (const item of items) {
    const dur = Math.max(0, item.dur);
    const start = item.start ?? cursor;
    const text = item.text.trim();
    if (text !== "") {
      blocks.push(
        `${index}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(start + dur)}\n${text}\n`,
      );
      index += 1;
    }
    cursor = start + dur;
  }
  return blocks.join("\n");
}

/** 逐镜归一化的 ffmpeg 参数（含 `-t` 时长）。
 *
 *  带字幕时（`srtPath` 非 null）在 `vf` 末尾接 `subtitles` 滤镜；成片合成
 *  现在统一在成片级烧录（`buildSubtitleBurnArgs`），这里是兼容旧调用面的入口。 */
function subtitleFilter(srtPath: string, forceStyle?: string): string {
  const base = `subtitles='${escapeFilter(normalizeSlashes(srtPath))}'`;
  return forceStyle === undefined || forceStyle === ""
    ? base
    : `${base}:force_style='${escapeFilter(forceStyle)}'`;
}

export function buildNormalizeArgs(opts: {
  clip: string;
  dur: number;
  /** 编码档：缺省母版档（-crf 17 -preset slow），review 为审片档。 */
  encodeProfile?: FilmEncodeProfileId | undefined;
  /** 字幕样式（libass force_style）；空串 / 缺省 = 只烧字幕不覆盖样式。 */
  forceStyle?: string | undefined;
  out: string;
  srtPath: string | null;
  /** 选段起点秒（ISSUE #5299）：0 = 整段从头；非 0 时在 `-i` 前 `-ss` 定位。 */
  start?: number | undefined;
  vf: string;
}): Array<string> {
  const { clip, vf, dur, out, srtPath, start, forceStyle, encodeProfile } = opts;
  const vfWithSub = srtPath === null ? vf : `${vf},${subtitleFilter(srtPath, forceStyle)}`;
  return [
    "-y",
    ...(start !== undefined && start > 0 ? ["-ss", fixed(start, 2) ?? "0"] : []),
    "-i",
    clip,
    "-vf",
    vfWithSub,
    ...filmVideoEncodeArgs(encodeProfile),
    "-movflags",
    "+faststart",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    // ffmpeg 的 `-t` 与 fade 时刻按两位小数写（`~/lib/number-format`）。
    "-t",
    fixed(dur, 2) ?? "0",
    out,
  ];
}

/** 成片级字幕烧录：只重编码视频并烧入整片 SRT，音频原样复制。
 *  与逐镜归一化解耦后，校对字幕只需重跑这一段，不重新编码镜头。 */
export function buildSubtitleBurnArgs(opts: {
  encodeProfile?: FilmEncodeProfileId | undefined;
  forceStyle: string;
  input: string;
  output: string;
  srtPath: string;
}): Array<string> {
  return [
    "-y",
    "-i",
    opts.input,
    "-vf",
    subtitleFilter(opts.srtPath, opts.forceStyle),
    ...filmVideoEncodeArgs(opts.encodeProfile),
    "-c:a",
    "copy",
    "-movflags",
    "+faststart",
    opts.output,
  ];
}

/** 把镜头的 `videoPath` 解析成产物根下的绝对文件路径（唯一解析点 `~/lib/media/output-paths`，
 *  两种历史形状都吃、越界返回 null）。原先写 `path.join(cwd, "public", 去掉前导斜杠)`，而执行器写进
 *  `TaskImage.localPath` 的是 `/api/generated/…` ⇒ 算出不存在的 `<cwd>/public/api/generated/…`，ffmpeg
 *  每个镜头都报找不到输入、「合成成片」对每条镜头必败（台账 A8 那条 ENOENT 的第二处幸存：删除侧已修此地未修）。
 *  `videoPath` 可空由调用方类型层挡（见 `compose-film` 的显式守卫）；返回 null 表示不在产物根内，处置留调用点。 */
export function clipPathOf(cwd: string, videoPath: string): string | null {
  return artifactDiskPath(videoPath, generatedRoot(cwd));
}

// ── 词级字幕（ISSUE #5277）───────────────────────────────────────────────
/** 一个词的 SRT 时间片（相对本镜起点，秒）。 */
export type WordTiming = {
  end: number;
  start: number;
  text: string;
};

/** 带毫秒的 SRT 时间戳 `hh:mm:ss,mmm`（整句口径的 `formatSrtTimestamp` 毫秒恒 000）。 */
export function formatSrtTimestampMs(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const pad = (value: number, width: number): string => String(value).padStart(width, "0");
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  return (
    `${pad(Math.floor(totalSec / 3600), 2)}:${pad(Math.floor(totalSec / 60) % 60, 2)}:` +
    `${pad(totalSec % 60, 2)},${pad(ms, 3)}`
  );
}

/** 无外部词级时间轴时的可解释降级：西文按空白分词，中文按标点断句、每 1~2 字一块。 */
function tokenize(text: string): Array<string> {
  const trimmed = text.trim();
  if (trimmed === "") {
    return [];
  }
  if (/\s/.test(trimmed)) {
    return trimmed.split(/\s+/).filter((token) => token !== "");
  }
  const phrases = trimmed.split(/(?<=[，。！？；、,.!?;:])/).filter((part) => part !== "");
  const tokens: Array<string> = [];
  for (const phrase of phrases) {
    const chars = [...phrase];
    for (let i = 0; i < chars.length; i += 2) {
      tokens.push(chars.slice(i, i + 2).join(""));
    }
  }
  return tokens;
}

/** 按字数权重把镜头时长分给每个词，起点/终点都钳在本镜时长内。 */
export function splitWordTimings(text: string, dur: number): Array<WordTiming> {
  const tokens = tokenize(text);
  if (tokens.length === 0 || dur <= 0) {
    return [];
  }
  const weights = tokens.map((token) => Math.max(1, [...token].length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = 0;
  const result: Array<WordTiming> = [];
  for (let i = 0; i < tokens.length; i++) {
    const start = cursor;
    cursor += (dur * (weights[i] ?? 1)) / total;
    result.push({ end: cursor, start, text: tokens[i] ?? "" });
  }
  return result;
}

/**
 * 词级整片 SRT：与整句 `buildFilmSrt` 同一份文本/时长口径，只是每条字幕压到一个词。
 * 有外部词轴（TTS 回写）优先用；没有就按字数均匀切分，不让老分镜突然没字幕。
 */
export function buildWordFilmSrt(
  items: Array<{ dur: number; start?: number; text: string; words?: Array<WordTiming> }>,
): string {
  let cursor = 0;
  const blocks: Array<string> = [];
  let index = 1;
  for (const item of items) {
    const dur = Math.max(0, item.dur);
    const start = item.start ?? cursor;
    const words =
      item.words !== undefined && item.words.length > 0
        ? item.words
        : splitWordTimings(item.text, dur);
    for (const word of words) {
      const wordStart = start + clamp(word.start, 0, dur);
      const wordEnd = start + clamp(word.end, 0, dur);
      blocks.push(
        `${index}\n${formatSrtTimestampMs(wordStart)} --> ${formatSrtTimestampMs(wordEnd)}\n${word.text}\n`,
      );
      index += 1;
    }
    cursor = start + dur;
  }
  return blocks.join("\n");
}
