/* ── 工作流库 → 工坊的「对外参数封装」 ──
 *
 * 工坊（镜头生图 / 视频生成）不该把工作流库里的全部参数摊给用户：一个
 * ComfyUI 工作流可能暴露几十个 widget（steps / cfg / sampler / 各种自定义
 * 节点参数），让编剧型用户逐个填是不合理的。ISSUE #145 的口径是：工坊对外
 * 只暴露「提示词 / 尺寸 / 参考图」三样，其余参数一律用工作流图内自带的值
 * （工坊不下发）。
 *
 * 本模块只做一件事：把工坊的对外值翻译成**契约口 id → 值**，交给映射层落到
 * **作者连过线的端口**上（`applyParamMapping`，只认作者画的线）。
 *
 * **落点只认作者连的线**（用户口径：「工坊封装都靠手动连线，不靠名字约定」）：
 * 某个口（提示词 / 首帧 / 尾帧 / 参考图…）落到工作流的哪一行，由工作流库里作者
 * 拖出来的线声明 —— 与「画布节点」页签的就地运行、与封装状态派生
 * （`workshop-encapsulation-status`）走的是同一份映射
 * （`workflow-param-mapping` 的 `buildParamEntries` + `resolveMapping`）。
 *
 * 这里此前另有一套**按名字 / 节点类名猜槽位**的分类（`classifyWorkshopPin` /
 * `classifyVideoPin`）：图片口是首帧还是尾帧看 `LoadImageFirstFrame` 这类类名、
 * 看 pin 名里有没有「首帧」；尺寸落在宽还是高看名字里有没有 `width`。猜错的时候
 * 用户无从察觉 —— 库里的线说连的是这个口，工坊却按名字把值落到别处。整套名字
 * 启发式已删除：**没有线就是未配置**，如实进 `unmatched`。
 *
 * 无 React、无 IO（规范 §17.2 第②层），因此可直接单测。
 */
// #6444 拆件：**对外值的读写**这一族 —— 契约口 id 与对外值字段的双向映射、
// 写一个值、去掉空串、参考图槽位。
import {
  exposedCustomKindOf,
  loraClassOf,
  loraSlotIndex,
} from "~/lib/workflow/workflow-exposed-params";
import type { WorkshopExposedValues } from "./workflow-encapsulation-types";

/** 契约口 id → 对外值里对应的参考图槽位（`reference-image` = 0，`-2` = 1…）。
 *  非参考图口返回 -1。装载绑定 / 装载计划（#4376）用它识别参考图槽位。 */
export function referenceSlotOf(id: string): number {
  if (id === "reference-image") {
    return 0;
  }
  const matched = /^reference-image-(?<index>\d+)$/.exec(id);
  if (!matched) {
    return -1;
  }
  return Math.max(0, Number(matched.groups?.["index"]) - 1);
}

/** 读某个**契约口**在对外值里的当前内容（图片口是文件名，文本口是文本）。
 *
 *  契约口 id 与对外值字段不是同一套名字：口叫 `negative`，字段叫
 *  `negativePrompt`；口叫 `reference-image-2`，值是 `referenceImages[1]`。
 *  读写各写一遍会让「表单上显示的那一口」与「真正下发下去的值」对不上，
 *  所以两个方向共用这一份映射（尺寸 / 时长各有自己的控件，不走这里）。 */
function loraValueOf(values: WorkshopExposedValues, id: string): string {
  const slot = loraSlotIndex(id);
  const loraClass = loraClassOf(id);
  const item = values.loras?.[slot - 1];
  if (loraClass === "lora-name") {
    return item?.name ?? (slot === 1 ? (values.loraName ?? "") : "");
  }
  if (item !== undefined) {
    return String(item.strength);
  }
  return slot === 1 && values.loraStrength !== undefined ? String(values.loraStrength) : "";
}

const EXPOSED_TEXT_FIELD_IDS: Readonly<Record<string, keyof WorkshopExposedValues>> = {
  prompt: "prompt",
  negative: "negativePrompt",
  "first-frame": "firstFrame",
  "last-frame": "lastFrame",
};

export function exposedValueOf(values: WorkshopExposedValues, id: string): string {
  const textField = EXPOSED_TEXT_FIELD_IDS[id];
  if (textField !== undefined) {
    const value = values[textField];
    return typeof value === "string" ? value : "";
  }
  if (id === "seed") {
    return values.seed === undefined ? "" : String(values.seed);
  }
  if (loraSlotIndex(id) > 0) {
    return loraValueOf(values, id);
  }
  /* 自定义口：值按 id 收在 `custom` 里（界面按文本显示它的当前内容）。 */
  if (exposedCustomKindOf(id)) {
    return String(values.custom?.[id] ?? "");
  }
  const slot = referenceSlotOf(id);
  if (slot < 0) {
    return "";
  }
  return values.referenceImages?.[slot] ?? "";
}

function parseNumberText(next: string | number): number | undefined {
  if (typeof next === "number") {
    return Number.isFinite(next) ? next : undefined;
  }
  const trimmed = next.trim();
  if (trimmed === "") {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

function withSeedValue(
  values: WorkshopExposedValues,
  next: string | number,
): WorkshopExposedValues {
  if (typeof next === "number") {
    return { ...values, seed: Number.isFinite(next) ? Math.trunc(next) : undefined };
  }
  const trimmed = next.trim();
  if (trimmed === "") {
    return { ...values, seed: undefined };
  }
  const parsed = Number(trimmed);
  return { ...values, seed: Number.isFinite(parsed) ? Math.trunc(parsed) : undefined };
}

function withLoraValue(
  values: WorkshopExposedValues,
  loraClass: "lora-name" | "lora-strength",
  slot: number,
  next: string | number,
  text: string,
): WorkshopExposedValues {
  if (slot === 1 && values.loras === undefined) {
    if (loraClass === "lora-name") {
      return { ...values, loraName: text === "" ? undefined : text };
    }
    return { ...values, loraStrength: parseNumberText(next) };
  }
  const loras = [...(values.loras ?? [])];
  const current = loras[slot - 1] ?? { name: "", strength: 1 };
  loras[slot - 1] =
    loraClass === "lora-name"
      ? { ...current, name: text }
      : { ...current, strength: parseNumberText(next) ?? current.strength };
  return { ...values, loras };
}

/** 把某个契约口的内容写回对外值（不可变返回；认不出的口原样返回）。
 *
 *  `next` 收 `number` 是为了自定义口里的「数字」类型：它下发的必须是数字
 *  （写成字符串会被 ComfyUI 的数值端口判成非法值，静默回落到图内默认值）。
 *  预制口一律按文本写（`String(next)`）—— 它们的值是字符串语义。 */
export function withExposedValue(
  values: WorkshopExposedValues,
  id: string,
  next: string | number,
): WorkshopExposedValues {
  if (exposedCustomKindOf(id)) {
    return { ...values, custom: { ...values.custom, [id]: next } };
  }
  const text = typeof next === "string" ? next : String(next);
  if (id === "prompt") {
    return { ...values, prompt: text };
  }
  if (id === "negative") {
    return { ...values, negativePrompt: text };
  }
  if (id === "first-frame") {
    return { ...values, firstFrame: text };
  }
  if (id === "last-frame") {
    return { ...values, lastFrame: text };
  }
  /* 种子是数值口：写数字（空串 / 非数字 → 清掉该值，回落工作流图内 seed）。 */
  if (id === "seed") {
    return withSeedValue(values, next);
  }
  /* 角色 LoRA：名字是文本；强度是数值口（0~2 浮点，不取整），空串 / 非数字
   * → 清掉该值，回落工作流图内的 LoRA 配置。带序号的槽写进 `loras` 数组。 */
  const loraClass = loraClassOf(id);
  if (loraClass !== null) {
    return withLoraValue(values, loraClass, loraSlotIndex(id), next, text);
  }
  const slot = referenceSlotOf(id);
  if (slot < 0) {
    return values;
  }
  const refs = [...(values.referenceImages ?? [])];
  refs[slot] = text;
  return { ...values, referenceImages: refs };
}

function pruneReferences(raw: Array<string> | undefined): Array<string> {
  return (raw ?? []).filter((ref): ref is string => typeof ref === "string" && ref.trim() !== "");
}

function pruneLoraFields(values: WorkshopExposedValues): Partial<WorkshopExposedValues> {
  const out: Partial<WorkshopExposedValues> = {};
  if (values.loraName !== undefined && values.loraName.trim() !== "") {
    out.loraName = values.loraName;
  }
  if (values.loraStrength !== undefined) {
    out.loraStrength = values.loraStrength;
  }
  const loras: Array<{ name: string; strength: number }> = [];
  for (const item of values.loras ?? []) {
    const name = item.name.trim();
    if (name === "") {
      continue;
    }
    loras.push({ name, strength: Number.isFinite(item.strength) ? item.strength : 1 });
  }
  if (loras.length > 0) {
    out.loras = loras;
  }
  return out;
}

function pruneCustomFields(
  raw: Record<string, string | number> | undefined,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [id, value] of Object.entries(raw ?? {})) {
    if (typeof value === "number") {
      out[id] = value;
      continue;
    }
    const trimmed = value.trim();
    if (trimmed !== "") {
      out[id] = trimmed;
    }
  }
  return out;
}

function copyTextFields(values: WorkshopExposedValues, out: WorkshopExposedValues): void {
  const fields = [
    ["prompt", "prompt"],
    ["negativePrompt", "negativePrompt"],
    ["firstFrame", "firstFrame"],
    ["lastFrame", "lastFrame"],
  ] as const;
  for (const [source, target] of fields) {
    const value = values[source];
    if (typeof value === "string" && value.trim() !== "") {
      out[target] = value;
    }
  }
}

/** 提交前清洗：**空字符串一律当「没给」**。
 *
 *  工坊的封装口径是「没给的口用工作流图内的默认值」（见 `buildEncapsulatedInputs`），
 *  而空串是**给了一个空值** —— 负向提示词那一格清空后再跑，会把工作流里作者写好的
 *  负向提示词抹成空。流程测试的表单是「全部口都摆出来」的，用户没碰过的口天然是
 *  空串，所以这一层清洗必须在提交口做一次。 */
export function pruneEmptyExposedValues(values: WorkshopExposedValues): WorkshopExposedValues {
  const out: WorkshopExposedValues = {};
  copyTextFields(values, out);
  const refs = pruneReferences(values.referenceImages);
  if (refs.length > 0) {
    out.referenceImages = refs;
  }
  if (values.size !== undefined) {
    out.size = values.size;
  }
  if (values.duration !== undefined) {
    out.duration = values.duration;
  }
  if (values.frames !== undefined) {
    out.frames = values.frames;
  }
  if (values.seed !== undefined) {
    out.seed = values.seed;
  }
  Object.assign(out, pruneLoraFields(values));
  const custom = pruneCustomFields(values.custom);
  if (Object.keys(custom).length > 0) {
    out.custom = custom;
  }
  return out;
}
