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
// #6444 拆件：对外值的形状契约住这一份（叶子，只依赖 `BlockedComboInput` 类型），
// 其余四份都从这里取类型，方向单一。
import type { BlockedComboInput } from "~/lib/workflow/workflow-param-mapping";
import type { CharacterLora } from "./character-loras";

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
  duration?: number | undefined;
  /** 视频：首帧文件名。缺省时回退到 referenceImages[0]。 */
  firstFrame?: string;
  /** 视频：帧数。落在按帧表达的时长端口上（`length` / `num_frames` / `帧数`）。
   *
   *  与 `duration` 是同一个「时长」口的两种落点单位：调用方按 fps 折算好再给
   *  （见 VideoStudio 的 framesFor），这里不猜 fps。 */
  frames?: number;
  /** 本次 referenceImages 里身份参考（定妆照/三视图）的数量；用于槽位不足时阻断。 */
  identityReferenceCount?: number;
  /** 视频：尾帧文件名（首尾帧工作流用）。 */
  lastFrame?: string;
  /** 角色 LoRA 文件名（模型库 loras 目录）。落在作者连到「lora-name」口、
   *  指向 LoraLoader 的 lora_name 端口的落点上；没连的工作流用其图内 LoRA
   *  配置（FR-QA-02③ · #2622）。 */
  loraName?: string | undefined;
  /** 多角色 LoRA（按出场顺序去重）：首项落 `lora-name` / `lora-strength` 槽，
   *  后续依次落带序号的槽；工作流槽位不足时按序截断并在 warnings 中说明。 */
  loras?: Array<CharacterLora>;
  /** 角色 LoRA 强度（缺省 1.0 由工作流图内值兜底；只连 lora-name 不连强度时
   *  本值不生效）。 */
  loraStrength?: number | undefined;
  negativePrompt?: string | undefined;
  prompt?: string | undefined;
  /** 参考图文件名（已上传到 ComfyUI 输入目录）。
   *  按契约口顺序（`reference-image` / `reference-image-2`…）给值，各自落到作者
   *  连的那一行；未连线的槽不落。 */
  referenceImages?: Array<string>;
  /** 参考视频（整段表演参考等）：只进视频生成阶段，绝不混入 referenceImages 图片槽。 */
  referenceVideos?: Array<string>;
  /** 采样种子（INT）。落在作者连到「种子」口、指向工作流 seed / noise_seed 端口的
   *  那一行上。**没连种子口的工作流：这个值落不下去（进 unmatched），仍用其图内
   *  seed 配置** —— 实际是否可换由工作流决定。「抽卡重生成」= 给一个新的随机 seed。 */
  seed?: number | undefined;
  /** 尺寸：比例 + 分辨率 或 比例 + 百万像素 + 倍数（见 `lib/size-presets`）。
   *  本层落到哪个尺寸端口由作者连线决定，值按该端口的形态派（宽高 / 比例标签 /
   *  百万像素 / 分辨率档 / 对齐倍数）。 */
  size?: SizeSpecValue | undefined;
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

/** 未生效输入的结构化说明（给 MCP / run 摘要消费；warnings 仍保留人话文本）。 */
export type EncapsulationWarning = {
  code: "reference_port_missing" | "reference_slots_insufficient" | "unmatched_input";
  input: string;
  reason: string;
  suggestion: string;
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
  /** warnings 的结构化版本（未生效项 + 原因 + 建议），便于 MCP/run 摘要展示。 */
  warningDetails?: Array<EncapsulationWarning>;
  /** 非阻断性提醒（如角色 LoRA 超出工作流槽位被截断）；不静默丢。 */
  warnings?: Array<string>;
  /** 下发给 generate.generate 的 workflowInputs（**只含作者连过线的口**）。 */
  workflowInputs: Array<{ name: string; nodeId: string; value: unknown }>;
};
