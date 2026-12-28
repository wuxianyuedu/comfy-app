import type { selectedComboOption } from "./reference-loader-catalog";

/** 把动态 COMBO 的子输入按「父名.子名」点号键摆进 stepInputs（跳过连线子口）。 */
export function applySubComboInputs(
  stepInputs: Record<string, unknown>,
  portName: string,
  option: NonNullable<ReturnType<typeof selectedComboOption>>,
  step: { widgets?: Record<string, unknown> | undefined },
): void {
  for (const sub of option.subs) {
    if (sub.wire) {
      continue;
    }
    stepInputs[`${portName}.${sub.name}`] =
      step.widgets?.[`${portName}.${sub.name}`] ?? sub.default ?? null;
  }
}

/** 出口能否当 MASK 用：纯 MASK，或 V3 MATCHTYPE（相关记录：MATCHTYPE 跟随链入图
 *  类型 —— 装载链给 MASK 目标喂的是 LoadImage 的 MASK 口，链入即 MASK，
 *  出口也就出 MASK；不用再按输出表逐类猜）。 */
export function carriesMask(type: unknown): boolean {
  if (typeof type !== "string") {
    return false;
  }
  const upper = type.toUpperCase();
  return upper.includes("MASK") || upper.includes("MATCHTYPE");
}
