/* ── 共享的工作流 IO 模型 ──
 * 「这个自定义工作流到底接受 / 产出什么」的**唯一事实源**，两个消费方共用：CreatePanel 的「自定义工作流」面板与画布上的 `workflow` 节点（`project-canvas/CanvasNode.tsx`）。
 * 数据来源口径：**只能**取画布编辑器 IO 编辑模式里作者亲手勾选的 `workflowIO` —— 从不扫图猜参数（作者没勾的 pin 就不是对外参数）。服务端在数据到达前为每个条目补上 ComfyUI 类型与当前值（`src/app/api/workflows/[id]/route.ts` 的「workflowIO 富化」段）。
 */

import {
  collectModeCodes,
  isVisibleInMode,
  resolveEntryDefault,
  resolveEntryRequired,
  resolveEntrySeedMode,
  type WorkflowIOEntry,
  type WorkflowIOMap,
  type WorkflowIOModeOverride,
} from "~/lib/workflow/workflow-io-types";

export type { WorkflowIOEntry, WorkflowIOMap, WorkflowIOModeOverride };
/* 尺寸口径（倍数候选 / 比例表）与场景表同源，统一从 `lib/size-presets` 出口，
 * 既有的 `from "./workflow-io"` 调用方无需改 import。 */
export {
  DEFAULT_ALIGN_MULTIPLE,
  clarityKindOfLabel,
  megapixelTierOfLabel,
  normalizeAlignMultiple,
  resolutionTierOfLabel,
  type AlignMultiple,
  type ResolutionTier,
  type SizePresetTable,
  type SizeScene,
} from "~/lib/media/size-presets";
export {
  collectModeCodes,
  isVisibleInMode,
  resolveEntryDefault,
  resolveEntryRequired,
  resolveEntrySeedMode,
};

/** 只可能经连线到来的 ComfyUI 类型 —— 无法由用户直接输入。 */
/* #6444 拆件：控件推断住 `-controls-infer`、标签拆分住 `-split`、模式默认住 `-modes`。
 * 这里按原路径转出，`~/components/studio/workflow-io` 的导入面零改动。 */
export {
  LINK_ONLY,
  IMAGE_TYPES,
  VIDEO_TYPES,
  hasDeclaredType,
  isNumericPinName,
  inferControlFromName,
  isUploadPinName,
  typeDisplay,
  controlForEntry,
  numericBounds,
} from "./workflow-io-controls-infer";
export {
  readIoKey,
  isSamePin,
  isMachineAliasName,
  ioLabel,
  splitWorkflowIO,
} from "./workflow-io-split";
export {
  cliOutputNodeId,
  filterVisibleInMode,
  outputTargetKind,
  defaultInputValues,
  reconcileInputValues,
  mergeRefreshedDefaults,
  toWorkflowInputsPayload,
  isInputFilled,
  getMissingRequiredInputs,
} from "./workflow-io-modes";

export type { ControlKind } from "./workflow-io-controls";
export {
  ASPECT_RATIO_LABEL_PRESETS,
  CLARITY_SUBGROUP_OF_KIND,
  DEFAULT_ASPECT_RATIO_LABEL_PRESET,
  DEFAULT_DIM_CLARITY_PRESET,
  DEFAULT_DIM_RATIO_PRESET,
  DIM_CLARITY_PRESETS,
  DIM_RATIO_PRESETS,
  MEGAPIXEL_VALUE_PRESETS,
  clarityPresetFor,
  dimsForRatio,
  inferDimensionGroup,
  inferGroups,
  inferVideoGroup,
  parseRatioFromLabel,
  pickClarityPreset,
  workflowDefaultSizeSpec,
} from "./workflow-io-groups";
export type {
  DimClarityPreset,
  DimensionGroup,
  EnrichedWidget,
  InferredGroup,
  VideoGroup,
} from "./workflow-io-groups";
