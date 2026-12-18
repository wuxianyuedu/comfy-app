/** 模式能力类型（从 `workflow-types.ts` 拆出，守该文件行数棘轮）。
 *
 *  给模式条目声明能力后，对外口 / 远端适配器默认输入 / 旧工作流名字推断
 *  都从类型表派生 —— 新增模式只需在类型表加一条，不再各写一份正则 / switch。 */

/** 模式对外契约口 id（与 `mode-contract` 的基础口同一套值域）。 */
export type ModeExposedInput =
  | "prompt"
  | "negative"
  | "size"
  | "reference-image"
  | "first-frame"
  | "last-frame"
  | "duration"
  | "seed";

/** 模式能力（可选）：存量模式不填时下游走原逻辑，新增模式填了就走派生。 */
export type ModeCapabilities = {
  /** 远端适配器默认额外输入（field 与 type 用字符串，避免反向依赖适配器模块）。 */
  adapterInput?: { field: string; type: string };
  /** 该模式对外暴露的契约口（顺序即展示顺序）。 */
  exposedInputs?: ReadonlyArray<ModeExposedInput>;
  /** 名字推断关键词（中文 / 英文 marker，大小写不敏感）。 */
  nameKeywords?: ReadonlyArray<string>;
  /** 参考图默认槽位数（暴露 reference-image 口时生效；缺省 1）。 */
  referenceImageCount?: number;
};
