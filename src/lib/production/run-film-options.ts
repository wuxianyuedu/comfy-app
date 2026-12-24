// run.start 的成片选项（视觉圣经 / 负面尾巴 / 风格锚 / 画幅 / 帧率）：
// 形状、默认值与归一都收这里，run-types 只把字段并进 ProductionRun（守住文件长度目标值）。
import { FILM_COMPOSE_SIZE } from "~/lib/film/film-size";
import { asRecord } from "~/lib/is-record";
import { toSizeSpec, type SizeSpec } from "~/lib/media/size-presets";

/** run.start 的画幅入参（比例 / 清晰度 / 对齐倍数均可缺省，缺省按成片默认档补齐）。 */
export type RunSizeInput = {
  clarity?: string;
  multiple?: number;
  ratio?: string;
};

/** run.start 传入、随 run 持久化并贯通到逐镜生图 / 成片的成片选项。 */
export type RunFilmOptionsInput = {
  fps?: number;
  negativeExtra?: string;
  size?: RunSizeInput | null;
  styleSlug?: string;
  /** 逐镜对白 TTS 工作流；缺省回落项目默认工作流。 */
  ttsWorkflowId?: string;
  visualBible?: string;
};

/** run 上持久化的成片选项：旧 run 行缺这些字段时归一成这里的默认值。 */
export type RunFilmOptions = {
  /** 成片 / 逐镜帧率；0 = 未指定（沿用建片默认）。 */
  fps: number;
  negativeExtra: string;
  /** 画幅（尺寸表达）；null = 未指定（沿用镜头自身 / 成片默认）。 */
  size: SizeSpec | null;
  styleSlug: string;
  ttsWorkflowId: string;
  visualBible: string;
};

export const DEFAULT_RUN_FILM_OPTIONS: RunFilmOptions = {
  fps: 0,
  negativeExtra: "",
  size: null,
  styleSlug: "",
  ttsWorkflowId: "",
  visualBible: "",
};

function normalizeRunFps(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

/** 画幅入参 → 尺寸表达；缺省项按成片默认画幅补齐（非对象 / 无有效字段 → null）。 */
export function normalizeRunSize(raw: unknown): SizeSpec | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const ratioOk = typeof rec.ratio === "string" && rec.ratio.trim() !== "";
  const clarityOk = typeof rec.clarity === "string" && rec.clarity.trim() !== "";
  const multipleOk = typeof rec.multiple === "number" && Number.isFinite(rec.multiple);
  if (!ratioOk && !clarityOk && !multipleOk) {
    return null;
  }
  return toSizeSpec({
    ratio: ratioOk ? rec.ratio : FILM_COMPOSE_SIZE.ratio,
    clarity: clarityOk ? rec.clarity : FILM_COMPOSE_SIZE.clarity,
    multiple: multipleOk ? rec.multiple : FILM_COMPOSE_SIZE.multiple,
  });
}

/** 持久化 JSON（未知形状）→ 成片选项；缺字段回落默认，旧 run 行读得出来。 */
export function normalizeRunFilmOptions(raw: unknown): RunFilmOptions {
  const rec = asRecord(raw);
  if (!rec) {
    return { ...DEFAULT_RUN_FILM_OPTIONS };
  }
  return {
    visualBible: typeof rec.visualBible === "string" ? rec.visualBible : "",
    negativeExtra: typeof rec.negativeExtra === "string" ? rec.negativeExtra : "",
    styleSlug: typeof rec.styleSlug === "string" ? rec.styleSlug : "",
    ttsWorkflowId: typeof rec.ttsWorkflowId === "string" ? rec.ttsWorkflowId : "",
    size: normalizeRunSize(rec.size),
    fps: normalizeRunFps(rec.fps),
  };
}

/** 启动时把本次入参叠到已有选项上：未给的字段沿用当前值。 */
export function applyRunFilmOptions(
  current: RunFilmOptions,
  input: RunFilmOptionsInput,
): RunFilmOptions {
  const nextSize =
    input.size === undefined ? current.size : (normalizeRunSize(input.size) ?? current.size);
  const nextFps = input.fps === undefined ? current.fps : normalizeRunFps(input.fps) || current.fps;
  return {
    visualBible: input.visualBible ?? current.visualBible,
    negativeExtra: input.negativeExtra ?? current.negativeExtra,
    styleSlug: input.styleSlug ?? current.styleSlug,
    ttsWorkflowId:
      input.ttsWorkflowId === undefined ? current.ttsWorkflowId : input.ttsWorkflowId.trim(),
    size: nextSize,
    fps: nextFps,
  };
}
