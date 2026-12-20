/**
 * 素材库横评格的复合键（维度 C · Stage 3）：普通生成格的键就是预设 id，
 * 横评格是 `<预设id>::<模型候选值>`。叶子模块：主 hook 与横评 hook 都要用，
 * 放在这里保持依赖单向（§12.7）。无 React、无副作用。
 */

export const EVAL_SEP = "::";

/** 拆复合键；普通格 modelValue 为 null。 */
export function splitEvalKey(id: string): { modelValue: string | null; presetId: string } {
  const sep = id.indexOf(EVAL_SEP);
  if (sep === -1) {
    return { modelValue: null, presetId: id };
  }
  return { modelValue: id.slice(sep + EVAL_SEP.length), presetId: id.slice(0, sep) };
}
