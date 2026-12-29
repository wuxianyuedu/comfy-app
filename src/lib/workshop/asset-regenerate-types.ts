/**
 * FR-AL-04 资产重生成计划的纯类型（无 React / 无 IO）。
 */
import type { SizePresetTable } from "~/lib/media/size-presets";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";

import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import type { ModeContract } from "./model-mode-contract";

export type AssetRegenerateAssetInput = {
  id: string;
  mediaType: string;
  name: string;
  negativePrompt: string | null;
  params: unknown;
  prompt: string | null;
  sourceTaskId: string | null;
  workflowName: string | null;
};

export type AssetRegenerateWorkflowContext = {
  contractIds?: ReadonlyArray<string> | undefined;
  contracts?: ReadonlyArray<ModeContract> | null;
  /** 该模式契约声明的尺寸来源（模式级默认；工作流级 `paramMap.sizeSource` 优先）。 */
  contractSizeSource?: SizeSource | null | undefined;
  io: WorkflowIOMap | null;
  mode: string;
  paramMap: unknown;
  sizeTable?: SizePresetTable;
  workflowFound: boolean;
  workflowId: string | null;
  workflowMessage: string | null;
  workflowName: string | null;
};

export type AssetRegenerateFieldStatus = "changed" | "missing" | "same" | "unmatched";

export type AssetRegenerateField = {
  id: string;
  label: string;
  message?: string;
  nextValue: string;
  snapshotValue: string;
  status: AssetRegenerateFieldStatus;
};

export type AssetRegeneratePrefill = {
  inputs: Record<string, string>;
  mode: string;
  sourceAssetId: string;
  sourceAssetName: string;
  sourceTaskId?: string;
  warnings: Array<string>;
  workflowId?: string;
  workflowName?: string;
};

export type AssetRegeneratePlan = {
  assetId: string;
  canRegenerate: boolean;
  fields: Array<AssetRegenerateField>;
  kind: "image" | "video";
  mode: string;
  newSeed: number | null;
  newSeedPrefill: AssetRegeneratePrefill | null;
  prefill: AssetRegeneratePrefill;
  unmatched: Array<string>;
  unmatchedMessage: string | null;
  warnings: Array<string>;
  workflowFound: boolean;
  workflowId: string | null;
  workflowMessage: string | null;
  workflowName: string | null;
};

export type RawInput = { name: string; nodeId?: string; value: unknown };

export type SnapshotPart = { id: string; label: string; value: string };
