/**
 * FR-AL-04 资产快照 → 「测试模型」重生成计划（纯函数，无 React / 无 IO）。
 *
 * 输入是资产行上的参数快照（`asset.params` / prompt / negativePrompt / workflowName）
 * 与当前工作流上下文（是否存在、生效 IO / 连线 / 契约）；输出：
 *   · `prefill` / `newSeedPrefill`：交给「测试模型」既有预填通道的载荷；
 *   · `fields`：逐字段「快照里的值 → 将要使用的值」；
 *   · `unmatched` / `unmatchedMessage`：复用服务端入队同一条未匹配读数
 *     （`buildEncapsulatedInputs` + `describeUnmatchedInputs`），不另写一套口径。
 *
 * 快照提取 / 字段对照在 `asset-regenerate-snapshot.ts`；本文件留计划组装与入口。
 */
import { randomSeed } from "~/lib/comfyui/random-seed";
import { upperToken } from "~/lib/upper-token";
import { normalizeTaskType } from "~/lib/workflow/workflow-types";

import {
  buildFields,
  collectSnapshotParts,
  numericSeed,
  unmatchedOf,
} from "./asset-regenerate-snapshot";
import type {
  AssetRegenerateAssetInput,
  AssetRegeneratePlan,
  AssetRegeneratePrefill,
  AssetRegenerateWorkflowContext,
} from "./asset-regenerate-types";
import { describeUnmatchedInputs } from "./workflow-encapsulation";

export type {
  AssetRegenerateAssetInput,
  AssetRegenerateField,
  AssetRegenerateFieldStatus,
  AssetRegeneratePlan,
  AssetRegeneratePrefill,
  AssetRegenerateWorkflowContext,
} from "./asset-regenerate-types";

function nextSeedFor(oldSeed: number | undefined, requested: number | undefined): number {
  const candidate = requested ?? randomSeed();
  if (oldSeed === undefined || candidate !== oldSeed) {
    return candidate;
  }
  return oldSeed >= Number.MAX_SAFE_INTEGER ? 0 : oldSeed + 1;
}

function prefillOf(args: {
  asset: AssetRegenerateAssetInput;
  context: AssetRegenerateWorkflowContext;
  inputs: Record<string, string>;
  warnings: Array<string>;
}): AssetRegeneratePrefill {
  const { asset, context, inputs, warnings } = args;
  return {
    mode: context.mode,
    inputs,
    sourceAssetId: asset.id,
    sourceAssetName: asset.name,
    ...(asset.sourceTaskId === null ? {} : { sourceTaskId: asset.sourceTaskId }),
    ...(context.workflowFound && context.workflowId !== null
      ? { workflowId: context.workflowId }
      : {}),
    ...(context.workflowFound && context.workflowName !== null
      ? { workflowName: context.workflowName }
      : {}),
    warnings,
  };
}

function collectWarnings(
  context: AssetRegenerateWorkflowContext,
  unmatchedMessage: string | null,
  buildWarnings: ReadonlyArray<string>,
): Array<string> {
  const warnings: Array<string> = [];
  if (context.workflowMessage !== null && !context.workflowFound) {
    warnings.push(context.workflowMessage);
  }
  if (unmatchedMessage !== null) {
    warnings.push(unmatchedMessage);
  }
  warnings.push(...buildWarnings);
  return warnings;
}

/** 资产快照 + 当前工作流上下文 → 重生成计划（纯函数）。 */
export function buildAssetRegeneratePlan(args: {
  asset: AssetRegenerateAssetInput;
  context: AssetRegenerateWorkflowContext;
  newSeed?: number;
}): AssetRegeneratePlan {
  const { asset, context } = args;
  const mode = upperToken(normalizeTaskType(context.mode || "T2I"));
  const snapshot = collectSnapshotParts(asset, mode, context.contracts);
  const partIds = snapshot.fields.map((part) => part.id);
  const { unmatched, warnings: buildWarnings } = unmatchedOf(
    { ...context, mode },
    snapshot.inputs,
    partIds,
  );
  const unmatchedMessage = describeUnmatchedInputs(unmatched);
  const warnings = collectWarnings(context, unmatchedMessage, buildWarnings);
  const fields = buildFields({
    asset,
    context,
    parts: snapshot.fields,
    referenceCount: snapshot.referenceCount,
    unmatched,
    unmatchedMessage,
  });
  const prefill = prefillOf({ asset, context, inputs: snapshot.inputs, warnings });
  const oldSeed = numericSeed(snapshot.inputs["seed"]);
  const hasInputs = Object.keys(snapshot.inputs).length > 0;
  const newSeed = hasInputs ? nextSeedFor(oldSeed, args.newSeed) : null;
  const newSeedPrefill =
    newSeed === null
      ? null
      : prefillOf({
          asset,
          context,
          inputs: { ...snapshot.inputs, seed: String(newSeed) },
          warnings,
        });
  return {
    assetId: asset.id,
    canRegenerate: hasInputs,
    fields,
    kind: assetRegenerateKindOf(asset.mediaType, mode),
    mode,
    newSeed,
    newSeedPrefill,
    prefill,
    unmatched,
    unmatchedMessage,
    warnings,
    workflowFound: context.workflowFound,
    workflowId: context.workflowId,
    workflowMessage: context.workflowMessage,
    workflowName: context.workflowName,
  };
}

/** 资产媒体类型 + 工作流模式 → 测试模型用途（视频 / 图片）。 */
export function assetRegenerateKindOf(mediaType: string, mode: string): "image" | "video" {
  if (mediaType === "video") {
    return "video";
  }
  return /^(?:t2v|i2v|ti2v|flf2v|fmf2v|v2v|r2v|rv2v|vi2v|mv2v|vrc2v|ads2v|s2v|ia2v|a2v|t2va|flf2va|r2va)$/i.test(
    mode,
  )
    ? "video"
    : "image";
}
