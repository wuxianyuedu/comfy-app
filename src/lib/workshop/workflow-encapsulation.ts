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

import {
  DEFAULT_SIZE_PRESET_TABLE,
  normalizeSizeSpec,
  sceneFromMode,
  sizeSpecToWxH,
  type SizePresetTable,
} from "~/lib/media/size-presets";
import {
  applyParamMapping,
  buildParamEntries,
  parseParamMapping,
  resolveMapping,
  type BlockedComboInput,
} from "~/lib/workflow/workflow-param-mapping";
import { exposedCustomKindOf, isVideoMode } from "~/lib/workflow/workflow-exposed-params";
import type { WorkflowIOEntry, WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { sizeSourceForMode } from "~/lib/workflow/workflow-size-source";
import { referenceLoaderMax } from "./reference-loader-binding";

/** 工坊这一次生成要落下去的对外参数（全部可选）。
 *
 *  视频模式与生图模式共用同一个入口，只是用到的字段不同：
 *  文生视频只给 prompt / size，图生视频额外给 firstFrame，首尾帧再给 lastFrame。
 *
 *  **尺寸只按 `size-presets` 的两种表达给**（比例 + 分辨率 / 比例 + 百万像素 +
 *  倍数），不填 "WxH" 字符串：宽 / 高由本层按场景尺寸表**算**出来（目标工作流
 *  要 width+height 时）—— 字符串反解回比例会落在两个预设之间，用户表现就是
 *  「选了 1k 却算出个怪尺寸」。
 *
 *  这些值是**工坊的业务语义**（镜头图 / 首帧 / 尾帧各是什么），与「落到工作流的
 *  哪一行」是两件事：后者由作者在工作流库里的连线声明。 */
export type WorkshopExposedValues = {
  /** **自定义口**的值（契约口 id → 值，如 `{ "custom-text-1": "水彩" }`）。
   *
   *  预制的几个口各有业务语义（提示词 / 尺寸 / 首帧…），所以各占一个字段；
   *  自定义口是作者自己声明的，工坊没有第二个地方知道它的语义，只能按 id 收
   *  在一张表里。值原样下发（文本口是字符串，数字口是数字），落点仍由作者连线
   *  声明（`applyParamMapping` 只认作者画的线）。 */
  custom?: Record<string, string | number>;
  /** 视频：时长（秒）。落在作者连到「时长」口、且按秒表达的那个端口上
   *  （`duration` / `seconds` / `时长`）。 */
  duration?: number;
  /** 视频：首帧文件名。缺省时回退到 referenceImages[0]。 */
  firstFrame?: string;
  /** 视频：帧数。落在按帧表达的时长端口上（`length` / `num_frames` / `帧数`）。
   *
   *  与 `duration` 是同一个「时长」口的两种落点单位：调用方按 fps 折算好再给
   *  （见 VideoStudio 的 framesFor），这里不猜 fps。 */
  frames?: number;
  /** 视频：尾帧文件名（首尾帧工作流用）。 */
  lastFrame?: string;
  /** 角色 LoRA 文件名（模型库 loras 目录）。落在作者连到「lora-name」口、
   *  指向 LoraLoader 的 lora_name 端口的落点上；没连的工作流用其图内 LoRA
   *  配置（FR-QA-02③ · #2622）。 */
  loraName?: string;
  /** 角色 LoRA 强度（缺省 1.0 由工作流图内值兜底；只连 lora-name 不连强度时
   *  本值不生效）。 */
  loraStrength?: number;
  negativePrompt?: string;
  prompt?: string;
  /** 参考图文件名（已上传到 ComfyUI 输入目录）。
   *  按契约口顺序（`reference-image` / `reference-image-2`…）给值，各自落到作者
   *  连的那一行；未连线的槽不落。 */
  referenceImages?: Array<string>;
  /** 采样种子（INT）。落在作者连到「种子」口、指向工作流 seed / noise_seed 端口的
   *  那一行上。**没连种子口的工作流：这个值落不下去（进 unmatched），仍用其图内
   *  seed 配置** —— 实际是否可换由工作流决定。「抽卡重生成」= 给一个新的随机 seed。 */
  seed?: number;
  /** 尺寸：比例 + 分辨率 或 比例 + 百万像素 + 倍数（见 `lib/size-presets`）。
   *  本层落到哪个尺寸端口由作者连线决定，值按该端口的形态派（宽高 / 比例标签 /
   *  百万像素 / 分辨率档 / 对齐倍数）。 */
  size?: SizeSpecValue;
};

/** 尺寸表达（结构上与 `lib/size-presets` 的 `SizeSpec` 一致）。
 *
 *  在类型上**不**从 size-presets 取 `SizeSpec`：本模块的入参来自调用方拼装的
 *  plain object（工坊表单 / 服务端编排），用结构子集能少一层耦合；规范化由
 *  `normalizeSizeSpec` 在运行期做。 */
export type SizeSpecValue = {
  clarity?: unknown;
  multiple?: unknown;
  ratio?: unknown;
};

/** 一次封装的结果。 */
export type EncapsulatedInputs = {
  /** 尺寸比例口「候选列表拿不到（COMBO options 缺失）」的落点清单 —— 调用方
   *  据此**拦下入队**（发短标签必被服务端校验拒收）。空数组 = 无此问题。 */
  blocked: Array<BlockedComboInput>;
  /** 契约槽位 id → 主落点 ioKey（resolveMapping 的结果；null = 未连线）。
   *  参考图装载计划（#4376）据此把文件名扇出到追加端口。 */
  resolved: Record<string, string | null>;
  /** 用户给了值、但落不到任何端口的口（未连线 / 作者显式断开 / 端口已消失）。
   *  以前这里会按名字猜一个端口兜住，现在如实上报 —— 没连线就是「未配置」。 */
  unmatched: Array<string>;
  /** 下发给 generate.generate 的 workflowInputs（**只含作者连过线的口**）。 */
  workflowInputs: Array<{ name: string; nodeId: string; value: unknown }>;
};

/** 该时长端口按「帧」还是按「秒」表达。
 *
 *  这一条**必须**看端口名：两种单位在类型上都是数字，没有别的判据（工坊的契约
 *  只有一个「时长」口，落点由作者连线声明；单位是端口自己的事）。 */
function durationPinUsesFrames(e: WorkflowIOEntry): boolean {
  const text = `${e.name ?? ""} ${e.label ?? ""}`.toLowerCase();
  if (/duration|seconds?|secs?|秒/.test(text)) {
    return false;
  }
  return /frames?|num_?frames|frame_?count|length|帧数/.test(text);
}

/** 时长值 → 该时长端口**自己声明的**候选（只有 COMBO 端口需要这一步）。
 *
 *  写一个不在候选里的值，ComfyUI 只会静默回落到第一个选项（用户看到的是
 *  「改了时长没生效」）。所以：
 *  1. 端口没声明候选（普通数字口）→ 原样返回；
 *  2. 候选里有逐字命中的 → 用它（回写候选本身的类型，别把 "16" 写进去当字符串）；
 *  3. 候选全是数字但没逐字命中 → 取最接近的一档（时长是连续量，落到相邻档位是
 *     可预期的；直接丢掉反而让用户看到「给了 5 秒却还是默认长度」）；
 *  4. 候选里有非数字项 → 不猜，返回 undefined，调用方退回端口默认值。 */
function matchDurationOption(entry: WorkflowIOEntry, value: number): number | string | undefined {
  const options = Array.isArray(entry.options)
    ? entry.options.filter((option): option is string => typeof option === "string")
    : [];
  if (options.length === 0) {
    return value;
  }
  const wanted = String(value);
  const exact = options.find((option) => option.trim() === wanted);
  if (exact !== undefined) {
    const trimmed = exact.trim();
    const num = Number(trimmed);
    return trimmed !== "" && Number.isFinite(num) ? num : exact;
  }
  let best: number | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const option of options) {
    const num = Number(option.trim());
    if (option.trim() === "" || !Number.isFinite(num)) {
      return undefined;
    }
    const dist = Math.abs(num - value);
    if (dist < bestDist) {
      best = num;
      bestDist = dist;
    }
  }
  return best ?? undefined;
}

/** 「时长」口这一次要落的值。
 *
 *  单位由**落点端口**声明（见 `durationPinUsesFrames`）；没落点时不折算（值反正
 *  落不下去，`applyParamMapping` 会如实报 unmatched），只挑调用方给的那一个。 */
function durationValueFor(args: {
  io: WorkflowIOMap;
  resolved: Record<string, string | null>;
  values: WorkshopExposedValues;
}): number | undefined {
  const { io, resolved, values } = args;
  const target = resolved.duration;
  const port = target !== undefined && target !== null && target !== "" ? io[target] : undefined;
  if (!port) {
    return values.duration ?? values.frames;
  }
  const wantsFrames = durationPinUsesFrames(port);
  const raw = wantsFrames ? (values.frames ?? values.duration) : (values.duration ?? values.frames);
  if (raw === undefined) {
    return undefined;
  }
  const matched = matchDurationOption(port, raw);
  return typeof matched === "number" ? matched : undefined;
}

/** 把负向提示词改写成**正向表述**（逐项「无X」，ISSUE #5042）。
 *
 *  用于不接负向词的模型 / 工作流：负向词没有落点时，把它按中英文顿号 / 逗号
 *  切项、逐项改成「无X」折进正向词，约束仍然生效（「文字，水印」→
 *  「无文字，无水印」）。确定性纯函数：同样的负向词永远得到同样的改写，可单测。
 *  切不出任何项（空白 / 纯分隔符）返回空串，调用方不折。 */
export function negativeAsPositiveText(negative: string): string {
  const items = negative
    .split(/[，,、;；\n]/)
    .map((item) => item.trim())
    .filter((item) => item !== "");
  if (items.length === 0) {
    return "";
  }
  return `无${items.join("，无")}`;
}

/** 工坊的对外值 → **契约口 id → 值**（映射层的入参形状）。
 *
 *  契约口 id 见 `workflow-exposed-params` 的 `exposedParamsForMode`：
 *  正向提示词（prompt）、反向提示词（negative）、尺寸（size）、
 *  首帧（first-frame）、尾帧（last-frame）、参考图（reference-image，可带序号）、
 *  时长（duration）—— 这些键与作者连线的键空间一致，映射层据此查落点。 */
function toContractValues(args: {
  entries: ReadonlyArray<{ cls: string; id: string }>;
  io: WorkflowIOMap;
  mode: string | null;
  resolved: Record<string, string | null>;
  /** 生效的尺寸表（ISSUE #3972）：宽高按它查，不再用编译进包的默认快照。 */
  table: SizePresetTable;
  values: WorkshopExposedValues;
}): Record<string, unknown> {
  const { io, mode, values, resolved, entries, table } = args;
  const out: Record<string, unknown> = {};

  if (values.prompt !== undefined) {
    out.prompt = values.prompt;
  }
  if (values.negativePrompt !== undefined) {
    out.negative = values.negativePrompt;
  }
  /* 负向词没有落点（模型 / 工作流不接负向词，ISSUE #5042）：把它改写成正向
   * 表述折进正向词一起下发，不再静默丢。落点判据就是作者连线（`resolved`）：
   * 没线 / 显式断开都算「没有落点」。正向词自己也没落点时不折（折了也发不
   * 出去）—— 此时负向词保持原样，由映射层如实报进 unmatched。折过的口不再
   * 进载荷，映射层也就不会把它报成「负向词未生效」（它已经生效了）。 */
  const negative = values.negativePrompt?.trim() ?? "";
  const negativeLands = typeof resolved.negative === "string" && resolved.negative !== "";
  const promptLands = typeof resolved.prompt === "string" && resolved.prompt !== "";
  if (negative !== "" && !negativeLands && promptLands) {
    const folded = negativeAsPositiveText(negative);
    if (folded !== "") {
      delete out.negative;
      const base = typeof out.prompt === "string" ? out.prompt : "";
      out.prompt = base === "" ? folded : `${base}，${folded}`;
    }
  }

  /* 尺寸：工坊给的是「比例 + 档位（+ 倍数）」，映射层按**落点子口身份**派成各自
   *  认的形状（宽 / 高 / 比例标签 / 像素量 / 分辨率档 / 倍数）—— 换算只此一处，
   *  写成 "WxH" 是为了让两边的口径完全一致（映射层只吃这一种尺寸串）。
   *  查表用**生效的那份**（ISSUE #3972）：客户端传水合后的 store 表，服务端传
   *  `loadSizePresetTable()` 现读的那份 —— 设置里改过的表在出图链路真的生效。 */
  if (values.size !== undefined) {
    out.size = sizeSpecToWxH(normalizeSizeSpec(values.size), sceneFromMode(mode), table);
  }

  /* 图片：契约口 `reference-image(-n)` 落哪一行由作者连线声明。
   *
   *  首帧 / 尾帧 / 时长是**视频模式专用**（模式契约里它们也只出现在 *2V 家族）：
   *  「镜头图当首帧」是视频通道的调用契约（视频通道只有一路镜头图），把它套到
   *  以 reference-image 口吃图的图像编辑工作流上，那张图已经完整下发，再派生一个
   *  首帧值纯属冗余，还会让补报误报成「首帧未生效」。所以这三者只在视频模式派生，
   *  图像模式一律不派生、也不下发（用户口径：不允许非视频模式使用）。 */
  const refs = values.referenceImages ?? [];
  if (isVideoMode(mode)) {
    const firstFrame = values.firstFrame ?? refs[0];
    if (firstFrame !== undefined) {
      out["first-frame"] = firstFrame;
    }
    if (values.lastFrame !== undefined) {
      out["last-frame"] = values.lastFrame;
    }
  }
  /* 参考图按契约顺序一一对应（第一张不带序号），所有模式都走这一口。 */
  const referenceIds = entries
    .filter((entry) => entry.cls === "reference-image")
    .map((entry) => entry.id);
  referenceIds.forEach((id, index) => {
    const ref = refs[index];
    if (ref !== undefined) {
      out[id] = ref;
    }
  });

  if (isVideoMode(mode)) {
    const duration = durationValueFor({ io, resolved, values });
    if (duration !== undefined) {
      out.duration = duration;
    }
  }

  /* 种子：调用方（如「抽卡重生成」）给一个 seed 值，落到作者连的「种子」口上；
   *  作者没连这一口 → applyParamMapping 如实报进 unmatched，工作流用其图内 seed。 */
  if (values.seed !== undefined) {
    out.seed = values.seed;
  }

  /* 角色 LoRA（FR-QA-02③ · #2622）：出场角色的绑定值，落到作者连的
   *  「lora-name」/「lora-strength」口上；没连 → unmatched 如实提示，
   *  工作流用其图内 LoRA 配置。 */
  if (values.loraName !== undefined) {
    out["lora-name"] = values.loraName;
  }
  if (values.loraStrength !== undefined) {
    out["lora-strength"] = values.loraStrength;
  }

  /* 自定义口：值已经是「契约口 id → 值」的形状，原样并入 —— 这些 id 只在生效
   *  契约里存在，没有业务语义可翻译（作者起的名字就是全部语义）。落不下去的
   *  口由 `applyParamMapping` 如实报进 unmatched。 */
  for (const [id, value] of Object.entries(values.custom ?? {})) {
    out[id] = value;
  }

  return out;
}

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

/** 组装工坊对外参数 → workflowInputs（**只落作者连过线的端口**）。
 *
 *  规则：
 *   • 作者画过线的口：用户给了值就落到那条线指向的端口；线说了算；
 *   • 没画线的口：**不认用户值**（没有落点可落，不替作者猜）—— 工作流图内自带的
 *     默认值照旧生效，与「未连线的口就用工作流自己的默认值」一致；
 *   • 用户给了值却落不下去（未连线 / 断开 / 端口已消失）：记进 `unmatched`，
 *     不凭空造端口。
 *
 *  @param args — 全部入参收在一个对象里（`args` 的字段）：
 *    · `io` 工作流详情里的 IO 映射（服务端已 enrich）；
 *    · `paramMap` 作者的连线表（`paramMap` 原始形状，内部走 `parseParamMapping`）；
 *    · `mode` 当前模式码；连线按模式分开存放，未开启模式传 null；
 *    · `values` 工坊这次要落下去的对外参数；
 *    · `table` 生效的尺寸表（ISSUE #3972）：宽高换算按它查。缺省 = 编译进包的
 *      项目默认快照 —— 调用方应传自己那一侧的生效表（客户端 `getSizePresetTable()`、
 *      服务端 `loadSizePresetTable()`），否则设置里改过的表不生效；
 *    · `contractIds` 该模式**生效的契约口清单**（含作者自定义的口）。不传 =
 *      内置默认契约：自定义口不在其中，作者给它的值就落不下去（会如实进
 *      `unmatched`，不会静默丢）。有契约注册表的调用方必须传。
 */
export function buildEncapsulatedInputs(args: {
  contractIds?: ReadonlyArray<string>;
  io: WorkflowIOMap | null | undefined;
  mode: string | null | undefined;
  /** 挂载补位能接住的参考图容量（各挂载节点模式口数的最大值，#4856）。
   *  缺省 0 = 没有挂载节点，参考图超出契约口数就如实报「参考图」。 */
  mountReferenceCapacity?: number;
  paramMap: unknown;
  /** 生效的尺寸表（ISSUE #3972）：宽高换算按它查。缺省 = 编译进包的默认快照。 */
  table?: SizePresetTable;
  values: WorkshopExposedValues;
}): EncapsulatedInputs {
  const {
    io,
    paramMap,
    mode,
    values,
    contractIds,
    table = DEFAULT_SIZE_PRESET_TABLE,
    mountReferenceCapacity,
  } = args;
  if (!io || typeof io !== "object") {
    return { workflowInputs: [], unmatched: [], resolved: {}, blocked: [] };
  }
  /* 参考图上限（ISSUE #4537）：这条工作流实际最多使用 N 张参考图。组载荷前先把
   * 工坊喂来的图片截断到上限（未配置 = 不设限，跟随模式契约槽位）——落点映射与
   * 装载计划都吃这一份截断后的值，超出部分不再参与装载。 */
  const referenceCap = referenceLoaderMax(paramMap);
  /* 作者显式声明「尺寸取自第一张参考图」时，外部尺寸值不参与下发：它既不进
   * 映射层的 `values.size`，也不该在后面报成 `unmatched: size` —— 那把设计
   * 意图误报成了配置缺失。图里的尺寸由参考图自身决定，无需下发尺寸端口。 */
  const sizeFromReference = sizeSourceForMode(paramMap, mode) === "reference-image";
  const effectiveValues = {
    ...(referenceCap !== null && (values.referenceImages?.length ?? 0) > referenceCap
      ? { ...values, referenceImages: (values.referenceImages ?? []).slice(0, referenceCap) }
      : values),
    ...(sizeFromReference ? { size: undefined } : {}),
  };
  const effectiveMode = mode ?? null;
  const entries = buildParamEntries(io, {
    mode: effectiveMode,
    contractIds,
  });
  const mapping = parseParamMapping(paramMap);
  const resolved = resolveMapping(entries, io, mapping, effectiveMode);
  const { inputs, unmatched, blocked } = applyParamMapping({
    io,
    entries,
    mapping,
    mode: effectiveMode,
    /* 档位反解与正向换算同源：同一份生效表（ISSUE #4099）。 */
    table,
    values: toContractValues({
      io,
      mode: effectiveMode,
      values: effectiveValues,
      resolved,
      entries,
      table,
    }),
  });
  /* 「这个模式压根不暴露这个口」映射层看不见（它只遍历契约条目）：工坊给了图片 /
   *  时长这类值、而契约里没有对应口时在这里补报 —— 否则用户会以为值已经下发下去
   *  了（T2I 收到一张参考图就是这种情形）。 */
  const reported = new Set(unmatched);
  const hasEntry = (id: string) => entries.some((entry) => entry.id === id);
  const refs = effectiveValues.referenceImages ?? [];
  /* 参考图的**落点容量**：契约参考图口数与挂载补位容量（各挂载节点模式口数的
     最大值，#4856）取较大者 —— 超出契约口数的参考图由挂载补位接住（#4534），
     两边都装不下才是真的丢图。 */
  const refSlotCount = entries.filter((entry) => entry.cls === "reference-image").length;
  const referenceCapacity = Math.max(refSlotCount, mountReferenceCapacity ?? 0);
  const refUnlanded =
    refs.length > 0 &&
    (refSlotCount === 0
      ? /* 没有参考图口：除非首帧口接住镜头图（视频合法契约），否则就是丢图。 */
        !hasEntry("first-frame")
      : refs.length > referenceCapacity);
  /* 首帧 / 尾帧 / 时长只在视频模式补报：图像模式本就不该有这些值，
     拿「镜头图当首帧」的派生去报「未生效」是误导噪音（#4856）。参考图全部
     落下时也不补报首帧 —— 镜头图已经各就各位。 */
  if (isVideoMode(effectiveMode)) {
    if (
      (values.firstFrame !== undefined || (refs.length > 0 && !refUnlanded)) &&
      !hasEntry("first-frame")
    ) {
      reported.add("first-frame");
    }
    if (values.lastFrame !== undefined && !hasEntry("last-frame")) {
      reported.add("last-frame");
    }
    if ((values.duration !== undefined || values.frames !== undefined) && !hasEntry("duration")) {
      reported.add("duration");
    }
  }
  /* 参考图给了却没接住（没有任何 reference-image 口、或超出容量）：如实上报
     「参考图」，不静默丢图（原先把这件事错记成了「首帧未生效」）。视频工作流里
     首帧口接住镜头图是合法的调用契约，那一种不算丢图。 */
  if (refUnlanded) {
    reported.add("reference-image");
  }
  /* 尺寸折叠成一条：工坊只送**一个**尺寸表达（比例 + 档位 + 倍数），工作流用
   *  「宽高」还是「比例 + 像素量」由它自己决定 —— 接住其中一路就算接住（另一路
   *  没落点不算问题，图内默认值补上）。所以只在**一路都没落上**时报一次 `size`，
   *  报子口级会让「只暴露 width/height 的工作流」多出四条噪音。 */
  const sizeIds = entries.filter((entry) => entry.id.startsWith("size-")).map((entry) => entry.id);
  if (!sizeFromReference && sizeIds.length > 0 && values.size !== undefined) {
    const landed = sizeIds.some((id) => resolved[id] !== undefined && !reported.has(id));
    sizeIds.forEach((id) => reported.delete(id));
    if (!landed) {
      reported.add("size");
    }
  }
  /* 自定义口同理：给了值而**生效契约里没有这个口**（作者刚把它从契约里删掉，
   * 而调用方还在按旧清单给值）映射层看不见 —— 在这里补报，否则用户会以为值
   * 已经下发下去了。 */
  for (const id of Object.keys(values.custom ?? {})) {
    if (!hasEntry(id)) {
      reported.add(id);
    }
  }
  return { workflowInputs: inputs, unmatched: [...reported], resolved, blocked };
}

/* ── unmatched 的用户口径 ──────────────────────────────────────────────
 *
 * `unmatched` 里是**契约口 id**（prompt / size-width / reference-image-2…），
 * 直接给用户看等于没说。三个调用点（工坊控制器 / 镜头生图 / 视频生成）共用
 * 这一份翻译，避免各写各的措辞。 */

/** 预制契约口 id → 用户口径名。 */
const UNMATCHED_LABELS: Record<string, string> = {
  prompt: "正向提示词",
  negative: "负向提示词",
  size: "尺寸",
  "first-frame": "首帧",
  "last-frame": "尾帧",
  duration: "时长",
  seed: "种子",
};

/** 参考图口（reference-image / reference-image-2 …）统一叫「参考图」；
 *  其余 id 命预制表，自定义口没有内置名，原样展示 id。 */
function unmatchedLabel(id: string): string {
  if (id === "reference-image" || /^reference-image-\d+$/.test(id)) {
    return "参考图";
  }
  return UNMATCHED_LABELS[id] ?? `自定义口 ${id}`;
}

/** unmatched 契约口 → 一句可行动的提示；全部落了端口（空数组）返回 null。
 *
 *  「给了值却落不到端口」意味着该值**没有生效**（工作流用图内默认值顶上），
 *  静默就是「改了没反应」（规范 10 §10.3.1 降级不得静默）—— 调用方拿到
 *  非空结果必须展示给用户。 */
export function describeUnmatchedInputs(unmatched: ReadonlyArray<string>): string | null {
  if (unmatched.length === 0) {
    return null;
  }
  const seen = new Set<string>();
  const labels: Array<string> = [];
  for (const id of unmatched) {
    const label = unmatchedLabel(id);
    if (seen.has(label)) {
      continue;
    }
    seen.add(label);
    labels.push(label);
  }
  return `以下设置本次未生效（工作流没有连到对应端口的线，已沿用工作流内默认值）：${labels.join("、")}。可到工作流库给该工作流连线，或换用其它工作流`;
}

/** blocked 尺寸比例口 → 一句对齐校验失败格式的可行动提示（多条逐行）。
 *
 *  「候选列表拿不到」不是配置错误而是**环境不可用**（ComfyUI 不可达且两层
 *  object_info 缓存都没有基线兜底）——发猜测值必被服务端拒收，调用方在入队
 *  前拦下并把这段话直接给用户。 */
export function describeBlockedComboInputs(blocked: ReadonlyArray<BlockedComboInput>): string {
  return blocked
    .map(
      (b) =>
        `  · 节点 ${b.nodeId} 的「${b.name}」输入：候选列表不可得（ComfyUI 不可达且无本地缓存），已拦下入队；请先启动 ComfyUI 后重试`,
    )
    .join("\n");
}
