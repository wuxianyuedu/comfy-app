// run.start 的成片选项（视觉圣经 / 负面尾巴 / 风格锚 / 画幅 / 帧率）：
// 形状、默认值与归一都收这里，run-types 只把字段并进 ProductionRun（守住文件长度目标值）。
import { resolveFilmSizeSpec } from "~/lib/film/film-output";
import { asRecord } from "~/lib/is-record";
import type { SizeSpec } from "~/lib/media/size-presets";
import { RELAY_MODES, type RelayMode } from "~/lib/workshop/storyboard-continuity";

/** run.start 的画幅入参（比例 / 清晰度 / 对齐倍数均可缺省，缺省按成片默认档补齐）。 */
export type RunSizeInput = {
  clarity?: string;
  multiple?: number;
  ratio?: string;
};

/** run.start 传入、随 run 持久化并贯通到逐镜生图 / 成片的成片选项。 */
export type RunFilmOptionsInput = {
  fps?: number | undefined;
  negativeExtra?: string | undefined;
  /** 尾帧接力：auto 自动串同场景同角色硬切相邻镜，off 关闭。 */
  relay?: RelayMode | undefined;
  size?: RunSizeInput | null | undefined;
  /** Skill 策略 slug：阶段提示词 / 负向词 / 阈值 / 张数由此 skill 决定；缺省回落项目默认。 */
  skillSlug?: string;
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
  relay: RelayMode;
  /** 画幅（尺寸表达）；null = 未指定（沿用镜头自身 / 成片默认）。 */
  size: SizeSpec | null;
  /** 本次 run 选定的 Skill 策略 slug（空串 = 未指定，沿用项目默认）。 */
  skillSlug: string;
  styleSlug: string;
  ttsWorkflowId: string;
  visualBible: string;
};

export const DEFAULT_RUN_FILM_OPTIONS: RunFilmOptions = {
  fps: 0,
  negativeExtra: "",
  relay: "auto",
  size: null,
  skillSlug: "",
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
  const ratioOk = typeof rec["ratio"] === "string" && rec["ratio"].trim() !== "";
  const clarityOk = typeof rec["clarity"] === "string" && rec["clarity"].trim() !== "";
  const multipleOk = typeof rec["multiple"] === "number" && Number.isFinite(rec["multiple"]);
  if (!ratioOk && !clarityOk && !multipleOk) {
    return null;
  }
  return resolveFilmSizeSpec({
    ratio: ratioOk ? rec["ratio"] : undefined,
    clarity: clarityOk ? rec["clarity"] : undefined,
    multiple: multipleOk ? rec["multiple"] : undefined,
  });
}

/** 持久化 JSON（未知形状）→ 成片选项；缺字段回落默认，旧 run 行读得出来。 */
export function normalizeRunFilmOptions(raw: unknown): RunFilmOptions {
  const rec = asRecord(raw);
  if (!rec) {
    return { ...DEFAULT_RUN_FILM_OPTIONS };
  }
  return {
    visualBible: typeof rec["visualBible"] === "string" ? rec["visualBible"] : "",
    negativeExtra: typeof rec["negativeExtra"] === "string" ? rec["negativeExtra"] : "",
    relay: rec["relay"] === "off" ? "off" : "auto",
    skillSlug: typeof rec["skillSlug"] === "string" ? rec["skillSlug"].trim() : "",
    styleSlug: typeof rec["styleSlug"] === "string" ? rec["styleSlug"] : "",
    ttsWorkflowId: typeof rec["ttsWorkflowId"] === "string" ? rec["ttsWorkflowId"] : "",
    size: normalizeRunSize(rec["size"]),
    fps: normalizeRunFps(rec["fps"]),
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
  const nextRelay =
    input.relay === undefined
      ? current.relay
      : RELAY_MODES.includes(input.relay)
        ? input.relay
        : "auto";
  return {
    visualBible: input.visualBible ?? current.visualBible,
    negativeExtra: input.negativeExtra ?? current.negativeExtra,
    relay: nextRelay,
    skillSlug: input.skillSlug === undefined ? current.skillSlug : input.skillSlug.trim(),
    styleSlug: input.styleSlug ?? current.styleSlug,
    ttsWorkflowId:
      input.ttsWorkflowId === undefined ? current.ttsWorkflowId : input.ttsWorkflowId.trim(),
    size: nextSize,
    fps: nextFps,
  };
}
