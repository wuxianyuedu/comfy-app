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
import { exposedCustomKindOf } from "~/lib/workflow/workflow-exposed-params";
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
  return Math.max(0, Number(matched.groups?.index) - 1);
}

/** 读某个**契约口**在对外值里的当前内容（图片口是文件名，文本口是文本）。
 *
 *  契约口 id 与对外值字段不是同一套名字：口叫 `negative`，字段叫
 *  `negativePrompt`；口叫 `reference-image-2`，值是 `referenceImages[1]`。
 *  读写各写一遍会让「表单上显示的那一口」与「真正下发下去的值」对不上，
 *  所以两个方向共用这一份映射（尺寸 / 时长各有自己的控件，不走这里）。 */
export function exposedValueOf(values: WorkshopExposedValues, id: string): string {
  if (id === "prompt") {
    return values.prompt ?? "";
  }
  if (id === "negative") {
    return values.negativePrompt ?? "";
  }
  if (id === "first-frame") {
    return values.firstFrame ?? "";
  }
  if (id === "last-frame") {
    return values.lastFrame ?? "";
  }
  if (id === "seed") {
    return values.seed === undefined ? "" : String(values.seed);
  }
  if (id === "lora-name") {
    return values.loraName ?? "";
  }
  if (id === "lora-strength") {
    return values.loraStrength === undefined ? "" : String(values.loraStrength);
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
    if (typeof next === "number") {
      return {
        ...values,
        seed: Number.isFinite(next) ? Math.trunc(next) : undefined,
      };
    }
    const t = next.trim();
    if (t === "") {
      return { ...values, seed: undefined };
    }
    const n = Number(t);
    return { ...values, seed: Number.isFinite(n) ? Math.trunc(n) : undefined };
  }
  /* 角色 LoRA：名字是文本；强度是数值口（0~1 浮点，不取整），空串 / 非数字
   * → 清掉该值，回落工作流图内的 LoRA 配置。 */
  if (id === "lora-name") {
    return { ...values, loraName: text === "" ? undefined : text };
  }
  if (id === "lora-strength") {
    if (typeof next === "number") {
      return { ...values, loraStrength: Number.isFinite(next) ? next : undefined };
    }
    const t = next.trim();
    if (t === "") {
      return { ...values, loraStrength: undefined };
    }
    const n = Number(t);
    return { ...values, loraStrength: Number.isFinite(n) ? n : undefined };
  }
  const slot = referenceSlotOf(id);
  if (slot < 0) {
    return values;
  }
  const refs = [...(values.referenceImages ?? [])];
  refs[slot] = text;
  return { ...values, referenceImages: refs };
}

/** 提交前清洗：**空字符串一律当「没给」**。
 *
 *  工坊的封装口径是「没给的口用工作流图内的默认值」（见 `buildEncapsulatedInputs`），
 *  而空串是**给了一个空值** —— 负向提示词那一格清空后再跑，会把工作流里作者写好的
 *  负向提示词抹成空。流程测试的表单是「全部口都摆出来」的，用户没碰过的口天然是
 *  空串，所以这一层清洗必须在提交口做一次。 */
export function pruneEmptyExposedValues(values: WorkshopExposedValues): WorkshopExposedValues {
  const out: WorkshopExposedValues = {};
  const text = (v: string | undefined) => (v !== undefined && v.trim() !== "" ? v : undefined);
  const prompt = text(values.prompt);
  if (prompt !== undefined) {
    out.prompt = prompt;
  }
  const negative = text(values.negativePrompt);
  if (negative !== undefined) {
    out.negativePrompt = negative;
  }
  const firstFrame = text(values.firstFrame);
  if (firstFrame !== undefined) {
    out.firstFrame = firstFrame;
  }
  const lastFrame = text(values.lastFrame);
  if (lastFrame !== undefined) {
    out.lastFrame = lastFrame;
  }
  const refs = (values.referenceImages ?? []).filter(
    (ref): ref is string => typeof ref === "string" && ref.trim() !== "",
  );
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
  /* 种子：数字，`0` 是有效值，不能按假值剪掉；只在给了的时候保留。 */
  if (values.seed !== undefined) {
    out.seed = values.seed;
  }
  /* 角色 LoRA：名字按文本剪空串；强度是数字，`0` 是有效值，只在给了的时候保留。 */
  const loraName = text(values.loraName);
  if (loraName !== undefined) {
    out.loraName = loraName;
  }
  if (values.loraStrength !== undefined) {
    out.loraStrength = values.loraStrength;
  }
  /* 自定义口：空串当「没给」（与上面几条同一口径）；数字原样保留 —— `0` 是
   *  一个有效值，不能按「假值」剪掉。 */
  const custom: Record<string, string | number> = {};
  for (const [id, value] of Object.entries(values.custom ?? {})) {
    if (typeof value === "number") {
      custom[id] = value;
      continue;
    }
    const trimmed = value.trim();
    if (trimmed !== "") {
      custom[id] = trimmed;
    }
  }
  if (Object.keys(custom).length > 0) {
    out.custom = custom;
  }
  return out;
}
