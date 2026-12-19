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
import { isVideoMode } from "~/lib/workflow/workflow-exposed-params";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { sizeSourceForMode } from "~/lib/workflow/workflow-size-source";
import { referenceLoaderMax } from "./reference-loader-binding";

/* #6444 拆件：本文件留「对外值 → 契约口 id → 值」（`toContractValues`）、
 * 装配入口（`buildEncapsulatedInputs`）与 unmatched 的用户口径；形状契约、
 * 时长口、对外值读写三族分别住在 `-types` / `-duration` / `-values`。
 * 下面按原路径原样再导出，`~/lib/workshop/workflow-encapsulation` 的导入面零改动。 */
export {
  referenceSlotOf,
  exposedValueOf,
  withExposedValue,
  pruneEmptyExposedValues,
} from "./workflow-encapsulation-values";
import { durationValueFor, negativeAsPositiveText } from "./workflow-encapsulation-duration";
import type { EncapsulatedInputs, WorkshopExposedValues } from "./workflow-encapsulation-types";

export { negativeAsPositiveText } from "./workflow-encapsulation-duration";
export type {
  WorkshopExposedValues,
  SizeSpecValue,
  EncapsulatedInputs,
} from "./workflow-encapsulation-types";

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
