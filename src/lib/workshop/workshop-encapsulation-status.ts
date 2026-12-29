// ── 工作流库 → 工坊「对外参数封装」状态派生（规范 §17.2 第①层）──────────
// 回答两个问题（与实际生成链路同口径）：
//   ① 这条工作流在工坊里能不能直接用 —— **该模式的必备口**是否都已有落点；
//   ② 工坊会用哪些控件驱动它（提示词 / 尺寸【比例 + 分辨率 / 比例 + 百万像素 +
//      倍数】/ 参考图…），每个口落到了哪个 IO 端口、哪些还没落（未配置必须显式可见）。
//
// 「哪些口必备」随**模式契约**走（`ModeContract.required`，在「模式契约」编辑器里
// 勾选），不是代码里写死某一个 id —— 用户口径是「哪个是必备的应该能配」。
//
// 契约条目来自 workflow-exposed-params（按模式），落点解析来自
// workflow-param-mapping（**只认作者画的线**）——与
// buildEncapsulatedInputs / buildLibraryWorkflowInput 的执行判定同一套，
// 这里只做「状态 / 展示」派生，无 React 无 IO。

import {
  buildParamEntries,
  isSizeDetermined,
  manualTargetFor,
  parseParamMapping,
  resolveMapping,
  SIZE_SUB_IDS,
} from "~/lib/workflow/workflow-param-mapping";
import {
  exposedCustomKindOf,
  exposedParamDisplayLabel,
  exposedParamsForMode,
} from "~/lib/workflow/workflow-exposed-params";
import {
  builtInRequiredInputs,
  contractControlFor,
  isModeContractInputId,
  type ModeContractInputId,
} from "./model-mode-contract";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { resolveSizeSource, type SizeSource } from "~/lib/workflow/workflow-size-source";

/** 工坊控件形态：尺寸在工坊里是「比例 + 分辨率 / 比例 + 百万像素 + 倍数」组合控件，
 *  时长是秒数选择。`number` 是数值输入框（自定义口的「数字」类型，以及 seed /
 *  lora-strength 这类数值预制口）。控件形态的判定与模式契约编辑器同源
 *  （`contractControlFor`，#4494 收口）。 */
export type EncapsulationControl = "text" | "size" | "image" | "duration" | "number";

export type EncapsulationEntryStatus = {
  control: EncapsulationControl;
  /** 契约内稳定键（prompt / negative / size / first-frame / reference-image…）。 */
  id: string;
  /** 展示名（size 与模式契约编辑器同一份措辞，见 `modeContractInputLabel`）。 */
  label: string;
  /** 该口在**这一模式**下是否必备（随模式契约配置，见 `ModeContract.required`）。
   *
   *  必备与否只影响「能不能跑」的判据与界面上的一句提示：非必备口没有落点时工坊
   *  照跑（缺的值由工作流图内的默认值兜底），不是「配置没做完」。 */
  required: boolean;
  /** 生效落点（IO 端口键）；null = 还没落到任何端口（未配置）。 */
  targetIoKey: string | null;
};

export type EncapsulationStatus = {
  entries: Array<EncapsulationEntryStatus>;
  /** 还没落到端口的**全部**口子名（含非必备），供「未配置」清单一览。 */
  missingLabels: Array<string>;
  /** 还没落到端口的必备口名（徽标 tooltip / 未配置提示用）。
   *  未配置的非必备口不算「不能跑」，不在这里 —— 那是提示，不是闸门。 */
  missingRequired: Array<string>;
  /** **该模式的必备口全部已有落点** → 工坊可直接驱动这条工作流。
   *
   *  必备口随模式契约配置（见 `ModeContract.required`）；没配任何必备口的模式
   *  恒为 ready（没有「缺了它就不能用」的口）。 */
  ready: boolean;
  resolvedCount: number;
  /** 该模式**生效的尺寸来源**（工作流级覆盖 > 模式契约默认；null = 尺寸由外部传入）：
   *  非空时尺寸口不要求落点，表单侧的尺寸控件改为只读展示那张图的像素大小。 */
  sizeSource: SizeSource | null;
};

/** 展示名：一律以契约 id 取**统一的那一份**展示名（`exposedParamDisplayLabel`），
 *  不认契约自带 label。
 *
 *  自带 label 有两个坑：① 它可能来自**用户自定义契约**（措辞由用户当次输入，
 *  与内置口径能差到认不出是同一个口）；② 契约表里「尺寸」只写「尺寸」，而工坊
 *  控件是「比例 + 分辨率 / (百万像素 + 倍数)」的组合控件，只写两个字用户答不出
 *  该填什么（ISSUE #596：同一页面两处对不上）。
 *
 *  **自定义口是唯一的例外**：预制口的措辞有统一出处，自定义口没有 —— 它的名字
 *  只存在契约里，按「类」取会张冠李戴（把 `custom-text-1` 显示成「提示词」）。 */
function displayLabel(id: string, contractLabel?: string): string {
  if (exposedCustomKindOf(id) && contractLabel !== undefined && contractLabel !== "") {
    return contractLabel;
  }
  return exposedParamDisplayLabel(id);
}

/** 派生一条工作流在工坊视角下的封装状态。
 *
 *  contractEntries：模式契约注册表里该模式的口子清单（可配置）。传了就用它
 *  作为契约口径，未传回落内置契约（`exposedParamsForMode`）。
 *
 *  requiredInputs：该模式的**必备口**（同样可配置，见 `ModeContract.required`）。
 *  未传时回落内置默认（提示词）。「能不能用」= 这些口是否都有落点。 */
export function deriveEncapsulationStatus(args: {
  contractEntries?: Array<{
    control: EncapsulationControl;
    id: string;
    label: string;
  }>;
  /** 模式契约声明的尺寸来源（模式级默认；工作流级 `paramMap.sizeSource` 优先）。 */
  contractSizeSource?: SizeSource | null | undefined;
  io: WorkflowIOMap | null | undefined;
  mode: string | null | undefined;
  paramMap: Record<string, unknown> | null | undefined;
  requiredInputs?: ReadonlyArray<string>;
}): EncapsulationStatus {
  const { io, paramMap, mode, contractEntries, requiredInputs, contractSizeSource } = args;
  /* 调用方（封装面板 / 库列表 / 生成前预检）传的是**存库原始形状**
   *  （`{ source: { "mode:X": {…} } }`），而下游 `resolveMapping` /
   *  `manualTargetFor` 只认解析后的 `ParamMapping` —— 没有这一次解析，落点
   *  一个都读不到（每个契约口都被读成「未配置」、`ready` 恒 false）。
   *  `parseParamMapping` 对畸形 / 空值也返回空表，不会抛。 */
  const mapping = parseParamMapping(paramMap);
  /* 口子清单与下面的 `canonical` 同源：调用方给了生效契约就按它列（未给回落内置
   *  默认）—— 两处各取一份会让「这一口有没有落点」与「这一口存不存在」对不上。 */
  const entries = buildParamEntries(io, {
    mode: mode ?? null,
    contractIds: contractEntries?.map((item) => item.id),
  });
  const resolved = resolveMapping(entries, io, mapping, mode ?? null);
  /* 契约口必须显式可见：工作流缺对应端口时 buildParamEntries 会整口省略，
   * 但「未配置」恰恰要在这里现形（否则用户看不到缺了什么、也不知道为什么
   * 工坊驱动不了）。按契约清单补齐缺失口（落点 null）。 */
  const canonical: Array<{
    control: EncapsulationControl;
    id: string;
    label: string;
  }> =
    contractEntries ??
    exposedParamsForMode(mode ?? null).map((d) => ({
      id: d.id,
      label: d.label,
      /* 控件形态与模式契约编辑器同一份判定（#4494 收口，不再各写一套）。 */
      control: contractControlFor(d.id),
    }));
  /* 「尺寸」在映射层是四个子口（宽 / 高 / 宽高比 / 像素量 / 分辨率档，见
   *  workflow-param-mapping 的 `SIZE_SUB_IDS`）：**能定出宽高**才算配置完成
   *  （宽+高，或 比例+（像素量 / 分辨率档））—— 只连一个子口解不出另一维，
   *  工坊那边跑不起来，这里就如实显示成未配置。 */
  /* 逐子口取落点：本函数两个调用方（封装面板 / 生成前的预检）传的都是**存库原始
   *  形状**的 paramMap，而 `resolved` 只认已解析的映射表 —— 所以这里走
   *  `manualTargetFor`（它自己解析），`resolved` 只作补充（调用方已解析时更快）。 */
  const sizeWired: Record<string, string | null | undefined> = {};
  for (const id of SIZE_SUB_IDS) {
    sizeWired[id] = resolved[id] ?? manualTargetFor(mapping, id, mode ?? null);
  }
  const sizeSource = resolveSizeSource({
    contractSizeSource,
    mode: mode ?? null,
    paramMap,
  });
  const sizeDetermined = sizeSource !== null || isSizeDetermined(sizeWired);
  const sizeSubTarget = (): string | null => {
    for (const id of SIZE_SUB_IDS) {
      const hit = sizeWired[id];
      if (hit !== undefined && hit !== null && hit !== "") {
        return hit;
      }
    }
    return null;
  };
  /* 必备口：调用方给了就用它的（来自模式契约），没给回落内置默认。只保留
   *  契约里真的存在、且**有落点判定意义**的口 —— 契约里没有的口不该出现在
   *  「缺了它不能跑」的清单里（那份提示会指着一个用户看不见的口）。 */
  const canonicalIds = new Set(canonical.map((slot) => slot.id));
  const required = (
    requiredInputs ??
    builtInRequiredInputs(
      canonical
        .map((slot) => slot.id)
        .filter((id): id is ModeContractInputId => isModeContractInputId(id)),
    )
  ).filter((id) => canonicalIds.has(id));
  const requiredSet = new Set<string>(required);
  const mapped: Array<EncapsulationEntryStatus> = canonical.map((slot) => {
    const manual = manualTargetFor(mapping, slot.id, mode ?? null);
    const isSizeSlot = slot.id === "size";
    const target = isSizeSlot
      ? sizeDetermined
        ? (sizeSubTarget() ?? manual ?? null)
        : null
      : (resolved[slot.id] ?? (manual === undefined ? null : manual));
    return {
      id: slot.id,
      label: displayLabel(slot.id, slot.label),
      control: slot.control,
      targetIoKey: target,
      required: requiredSet.has(slot.id),
    };
  });
  const ordered = [...new Map(mapped.map((e) => [e.id, e])).values()];
  const resolvedCount = ordered.filter((e) => e.targetIoKey !== null).length;
  /* 尺寸来源已声明时，尺寸卡没有落点属于设计意图，不进「未配置」清单。 */
  const isSizeSlotUnwired = (id: string) => sizeSource !== null && id === "size";
  const missingRequired = ordered
    .filter((e) => requiredSet.has(e.id) && e.targetIoKey === null && !isSizeSlotUnwired(e.id))
    .map((e) => e.label);
  /* 「尺寸」另有一条判据：**它是必备口时**，定不出宽高就不许跑（见
   *  `isSizeDetermined`）—— 缺的这一项要出现在「缺了它不能跑」的清单里，否则
   *  用户看到的是一个「看起来配好了」的尺寸口，跑起来却拿不到宽高。
   *
   *  **尺寸不是必备口时不进这份清单**：非必备口没有落点照样能跑（缺的值由工作流
   *  图内的默认值兜底），把它算成「不能跑」会让「非必填参数不必连到工作流」这条
   *  口径失效（用户口径，ISSUE #720 第 2 条）。 */
  const sizeSlot = ordered.find((e) => e.id === "size");
  if (sizeSlot?.required === true && !sizeDetermined && !missingRequired.includes(sizeSlot.label)) {
    missingRequired.push(sizeSlot.label);
  }
  return {
    entries: ordered,
    ready: missingRequired.length === 0,
    missingRequired,
    resolvedCount,
    missingLabels: ordered
      .filter((e) => e.targetIoKey === null && !isSizeSlotUnwired(e.id))
      .map((e) => e.label),
    sizeSource,
  };
}
