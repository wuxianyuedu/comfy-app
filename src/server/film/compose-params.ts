import { asRecord } from "~/lib/is-record";
import { artifactDiskPath, generatedRoot } from "~/lib/media/output-paths";
import { SHOT_PARAM_KEYS } from "~/lib/film/shot-params";
import { shotTimingOf, type FilmTimingSpec } from "~/lib/film/shot-timing";
import type { WordTiming } from "./compose-steps";
import { audioPathOfParams, type DialogueTrack } from "./voice-track";

/** 逐镜对白轨：只收有配音产物的镜头，按有效时长累加起点；选段镜头按同一区间
 *  裁剪对白音轨（起点偏移 = 选段起点的原片秒数）。关闭对白时返回空数组，
 *  静音镜缺席，不让空音轨把整条 amix 拖成静音。 */
export function collectDialogueTracks(
  shots: ReadonlyArray<{ duration: number | null; params: unknown }>,
  film: FilmTimingSpec,
  enabled: boolean,
  starts?: ReadonlyArray<number>,
): Array<DialogueTrack> {
  const tracks: Array<DialogueTrack> = [];
  let cursor = 0;
  for (const [index, shot] of (enabled ? shots : []).entries()) {
    const timing = shotTimingOf(shot, film);
    const audioUrl = audioPathOfParams(shot.params);
    if (audioUrl !== null) {
      const disk = artifactDiskPath(audioUrl, generatedRoot());
      if (disk !== null) {
        tracks.push({
          file: disk,
          start: starts?.[index] ?? cursor,
          ...(timing.segment === null
            ? {}
            : { duration: timing.duration, trimStart: timing.offset }),
        });
      }
    }
    cursor += timing.duration;
  }
  return tracks;
}

/** `filmShot.params`（JSON 列）里的台词。只认字符串，形状不对就当没有——
 *  字幕宁可回退标题，也不把「[object Object]」烧进画面。 */
export function dialogueOfParams(params: unknown): string | null {
  if (params === null || typeof params !== "object" || Array.isArray(params)) {
    return null;
  }
  for (const [key, value] of Object.entries(params)) {
    if (key === SHOT_PARAM_KEYS.dialogue && typeof value === "string") {
      return value;
    }
  }
  return null;
}

/** TTS 回写的词级时间轴：只认受控形状，脏值当没有 → 走均匀切分降级。 */
export function wordTimingsOfParams(params: unknown): Array<WordTiming> | null {
  const rec = asRecord(params);
  if (rec === null || !Array.isArray(rec["audioWords"])) {
    return null;
  }
  const words: Array<WordTiming> = [];
  for (const item of rec["audioWords"]) {
    const word = asRecord(item);
    const text = word?.["text"];
    const start = word?.["start"];
    const end = word?.["end"];
    if (
      typeof text === "string" &&
      text !== "" &&
      typeof start === "number" &&
      Number.isFinite(start) &&
      typeof end === "number" &&
      Number.isFinite(end) &&
      end > start
    ) {
      words.push({ end, start, text });
    }
  }
  return words.length > 0 ? words : null;
}
