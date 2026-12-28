/**
 * 本地化工作流数据层（ISSUE #5512 / G-LOCAL / #5486）：语言状态机纯函数。
 *
 *   ① 语言状态流：`localizationFlow` + `localizationAdvance`（源 → 翻译 → 校对 → 配音 →
 *      字幕 → 交付；每步有负责人与时间，推进非法时给可读提示）。
 *
 * 纯函数口径：只吃数据、吐状态，不碰 IO、DB、时钟；外部翻译结果以导入方式进入，
 * 不新增翻译运行时；源语言台词单一事实源的消费方由后续切片接线。
 */

/** 本地化中心语言流转步骤（顺序即事实流；source 是唯一事实源，其余是按语言状态流转）。 */
export const LOCALIZATION_FLOW_STEPS = [
  "source",
  "translated",
  "confirmed",
  "voiced",
  "subtitled",
  "delivered",
] as const;

export type LocalizationStep = (typeof LOCALIZATION_FLOW_STEPS)[number];

export type LocalizationState = {
  /** 语言代码（如 zh / en / ja）。 */
  language: string;
  /** 当前状态步。 */
  step: LocalizationStep;
};

/** 各状态可推进到的下一步；delivered 为终态（无出边）。 */
export const LOCALIZATION_FLOW: Record<LocalizationStep, ReadonlyArray<LocalizationStep>> = {
  source: ["translated"],
  translated: ["confirmed"],
  confirmed: ["voiced"],
  voiced: ["subtitled"],
  subtitled: ["delivered"],
  delivered: [],
};

export type LocalizationTransition = {
  language: string;
  /** 推进后的状态步；非法时回落当前步。 */
  next: LocalizationStep;
  /** 非法时的可读原因。 */
  reason?: string | undefined;
  /** 是否允许推进。 */
  valid: boolean;
};

/**
 * 推进本地化状态：source → translated → confirmed → voiced → subtitled → delivered 是唯一合法链；
 * 跳过 / 回退等非法推进返回 valid=false 并说明原因，不静默吞。
 */
export function localizationAdvance(
  current: LocalizationState,
  step: LocalizationStep,
): LocalizationTransition {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const allowed = LOCALIZATION_FLOW[current.step] ?? [];
  const valid = allowed.includes(step);
  const next: LocalizationStep = valid ? step : current.step;
  return {
    language: current.language,
    next,
    reason: valid ? undefined : `当前状态 ${current.step} 不能推进到 ${step}`,
    valid,
  };
}
