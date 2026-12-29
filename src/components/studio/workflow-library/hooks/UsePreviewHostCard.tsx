"use client";

/** `WorkflowCanvasNodePreview` 的宿主卡片 JSX：按依赖稳住引用（从容器组件拆出，
 *  既守住视图热点 ≤200 行，也让这段 memo 逻辑可独立维护）。
 *
 *  宿主卡片作为 `host` 穿过三条 Context 进到画布的 `LibraryHostNode`：若每次渲染
 *  都新建 JSX，则连线落库后 detail / list 重拉都会把整张宿主表单（含每个参数行）
 *  推倒重建 —— 实测「连完线卡顿、严重掉帧」。依赖里全是已稳定的原始值 / 引用，
 *  只有连线真的改了归属时才换。 */

import { useMemo, type RefObject } from "react";

import { DynamicWorkflowForm } from "~/components/studio/workflow-form/DynamicWorkflowForm";
import type { WorkflowIOEntry, WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import { LibraryHostCard } from "../LibraryHostCard";
import { ParamOwnerTag } from "../ParamOwnerTag";

export type PreviewHostCardArgs = {
  effectiveMode: string | null;
  hostRef: RefObject<HTMLDivElement | null>;
  inputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;
  onSeedModeChange?: ((ioKey: string, mode: string) => void) | undefined;
  outputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;
  ownersByPin: Record<string, string>;
  seedModes: Record<string, string>;
  setUploadNotice: (notice: string | null) => void;
  setValuesAndClearFailure: (
    next: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>),
  ) => void;
  values: Record<string, unknown>;
  workflowId: string;
  workflowIO: WorkflowIOMap | null;
  workflowName: string;
};

export function usePreviewHostCard({
  effectiveMode,
  hostRef,
  inputs,
  onSeedModeChange,
  outputs,
  ownersByPin,
  seedModes,
  setUploadNotice,
  setValuesAndClearFailure,
  values,
  workflowIO,
  workflowId,
  workflowName,
}: PreviewHostCardArgs) {
  return useMemo(
    () => (
      <LibraryHostCard
        form={
          <DynamicWorkflowForm
            compact
            disabled
            io={workflowIO ?? undefined}
            mode={effectiveMode}
            onChange={setValuesAndClearFailure}
            onSeedModeChange={onSeedModeChange}
            onUploadError={setUploadNotice}
            onUploadProgress={setUploadNotice}
            rowTrailing={(entry) => <ParamOwnerTag label={ownersByPin[entry.ioKey]} />}
            seedModes={seedModes}
            /* 行右侧常驻显示来源节点名（与 IO 预览同一口径）：同名参数要能分清。 */
            showNodeTitle
            showOutputs={false}
            values={values}
            workflowId={workflowId}
          />
        }
        hostRef={hostRef}
        inputs={inputs}
        outputs={outputs}
        workflowName={workflowName}
      />
    ),
    [
      effectiveMode,
      hostRef,
      inputs,
      onSeedModeChange,
      outputs,
      ownersByPin,
      seedModes,
      setUploadNotice,
      setValuesAndClearFailure,
      values,
      workflowIO,
      workflowId,
      workflowName,
    ],
  );
}
