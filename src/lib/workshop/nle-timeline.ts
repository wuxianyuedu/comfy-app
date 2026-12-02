/**
 * 轻量 NLE 时间线数据层（ISSUE #5511 / G-NLE / #5486）：多轨 + 渲染区间导出纯函数。
 *
 *   ① 时间轴段构建：`nleTimelineSegments`（视频 / 对白 / 字幕按镜头时长排布）；
 *   ② 渲染区间过滤：`nleSegmentsInRange`（inSec..outSec 区间内片段）；
 *   ③ 区间合并：`mergeNleSegments`（轨道内片段按起止合并相邻 / 重叠段）。
 *
 * 纯函数口径：只吃数据、吐行数组，不碰 IO、DB、时钟；编辑视图与 ffmpeg 渲染由后续切片。
 */
/** NLE 时间轴片段所属轨道。 */
export type NleTrackKey = "video" | "dialogue" | "subtitle";

/** 一条时间轴片段：轨道 + 起 / 终（秒）+ 引用（镜头 id）+ 字幕文本（字幕轨道才有）。 */
export type NleSegment = {
  end: number;
  kind: NleTrackKey;
  ref: string;
  start: number;
  text?: string;
};

/** 口型 / 字幕时间轴消费的镜头形状（从 `Shot` 归一，缺字段当缺省）。 */
export type NleShotInput = {
  /** 对白原文（中英可混排）；空串 / 缺省 = 无台词。 */
  dialogue?: string;
  /** 本镜时长（秒）；口型 / 字幕时间轴共用。 */
  duration?: number;
  /** 镜头 id。 */
  id: string;
};

/**
 * 时间轴段构建：按镜头顺序排布视频 / 对白 / 字幕段；台词缺省或时长不合法的镜头只落视频段。
 * 段坐标相对整片（start 递增、end = start + 时长）。
 */
export function nleTimelineSegments(shots: ReadonlyArray<NleShotInput>): Array<NleSegment> {
  const segments: Array<NleSegment> = [];
  let cursor = 0;
  for (const shot of shots) {
    const duration =
      typeof shot.duration === "number" && Number.isFinite(shot.duration) && shot.duration > 0
        ? shot.duration
        : 0;
    const dialogue = (shot.dialogue ?? "").trim();
    const hasDialogue = dialogue !== "";
    if (duration > 0) {
      segments.push({ end: cursor + duration, kind: "video", ref: shot.id, start: cursor });
      if (hasDialogue) {
        segments.push({
          end: cursor + duration,
          kind: "dialogue",
          ref: shot.id,
          start: cursor,
          text: dialogue,
        });
        segments.push({
          end: cursor + duration,
          kind: "subtitle",
          ref: shot.id,
          start: cursor,
          text: dialogue,
        });
      }
    }
    cursor += duration;
  }
  return segments;
}

/**
 * 渲染区间过滤：inSec..outSec 区间内（开区间闭区间语义：端点按边界处理）的片段；
 * inSec / outSec 非法（非有限 / outSec < inSec）返回空。
 */
export function nleSegmentsInRange(
  segments: ReadonlyArray<NleSegment>,
  inSec: number,
  outSec: number,
): Array<NleSegment> {
  if (!Number.isFinite(inSec) || !Number.isFinite(outSec) || outSec <= inSec) {
    return [];
  }
  const picked: Array<NleSegment> = [];
  for (const segment of segments) {
    const start = Math.max(segment.start, inSec);
    const end = Math.min(segment.end, outSec);
    if (start < end) {
      picked.push({ ...segment, end, start });
    }
  }
  return picked;
}

/**
 * 区间合并：同一轨道（kind + ref）上重叠 / 相邻（next.start <= cur.end）的片段合并为一段。
 */
export function mergeNleSegments(segments: ReadonlyArray<NleSegment>): Array<NleSegment> {
  const groups = new Map<string, Array<NleSegment>>();
  for (const segment of segments) {
    const key = `${segment.kind}:${segment.ref}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(segment);
    groups.set(key, bucket);
  }
  const merged: Array<NleSegment> = [];
  for (const bucket of groups.values()) {
    const sorted = [...bucket].sort((a, b) => a.start - b.start || a.end - b.end);
    let current: NleSegment | undefined = undefined;
    for (const segment of sorted) {
      if (current === undefined) {
        current = { ...segment };
        continue;
      }
      if (segment.start <= current.end) {
        current.end = Math.max(current.end, segment.end);
      } else {
        merged.push(current);
        current = { ...segment };
      }
    }
    if (current !== undefined) {
      merged.push(current);
    }
  }
  return merged;
}
