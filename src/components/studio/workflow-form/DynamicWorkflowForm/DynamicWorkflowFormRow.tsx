"use client";

import type { ReactNode } from "react";
import type { EnrichedWidget, WorkflowIOEntry } from "~/components/studio/workflow/workflow-io";
import type { DynamicWorkflowFormController } from "./hooks/use-dynamic-workflow-form";
import {
  resolveEntryRequired,
  resolveEntrySeedMode,
} from "~/components/studio/workflow/workflow-io";
import { WidgetInputRow } from "./sections/WidgetInputRowCompat";

type RowViewProps = {
  compact: boolean;
  disabled: boolean;
  mode?: string | null | undefined;
  onFocusNode?: ((nodeId: string) => void) | undefined;
  onLabelChange?: ((ioKey: string, label: string) => void) | undefined;
  onRequiredChange?: ((ioKey: string, required: boolean) => void) | undefined;
  onSeedModeChange?: ((ioKey: string, mode: string) => void) | undefined;
  onVisibilityChange?: ((ioKey: string, visible: boolean) => void) | undefined;
  rowBadge?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  rowTrailing?: ((entry: EnrichedWidget) => ReactNode) | undefined;
  seedModes?: Record<string, string> | undefined;
  /** 参数行右侧常驻显示来源节点名（工作流库 IO 预览 / 编辑对外参数为 true）。 */
  showNodeTitle?: boolean | undefined;
  visibilityMode?: string | null | undefined;
};

type VisibilityMode = string | null | undefined;

function hasVisibilityMode(visibilityMode: VisibilityMode): visibilityMode is string {
  return visibilityMode !== undefined && visibilityMode !== null && visibilityMode !== "";
}

function resolveRowEntry(entry: EnrichedWidget, mode: VisibilityMode): EnrichedWidget {
  if (!hasVisibilityMode(mode)) {
    return entry;
  }
  if (
    entry.modeOverrides?.[mode]?.required === undefined &&
    entry.modeOverrides?.[mode]?.seedMode === undefined
  ) {
    return entry;
  }
  return {
    ...entry,
    required: resolveEntryRequired(entry, mode),
    seedMode: resolveEntrySeedMode(entry, mode),
  };
}

function resolveRowDimmed(entry: EnrichedWidget, visibilityMode: VisibilityMode): boolean {
  return (
    hasVisibilityMode(visibilityMode) && entry.modeOverrides?.[visibilityMode]?.visible === false
  );
}

function resolveRowVisible(
  entry: EnrichedWidget,
  visibilityMode: VisibilityMode,
): boolean | undefined {
  if (!hasVisibilityMode(visibilityMode)) {
    return undefined;
  }
  return entry.modeOverrides?.[visibilityMode]?.visible ?? true;
}

function resolveVisibilityChangeHandler(
  onVisibilityChange: ((ioKey: string, visible: boolean) => void) | undefined,
  visibilityMode: VisibilityMode,
  ioKey: string,
): ((visible: boolean) => void) | undefined {
  if (onVisibilityChange === undefined || !hasVisibilityMode(visibilityMode)) {
    return undefined;
  }
  return (visible: boolean) => {
    onVisibilityChange(ioKey, visible);
  };
}

/** 参数行：按当前 mode / 可见性模式解析条目后交给 WidgetInputRow。 */
export const DynamicWorkflowFormRow = (props: {
  allPins: ReadonlyArray<WorkflowIOEntry>;
  controller: DynamicWorkflowFormController;
  entry: EnrichedWidget;
  view: RowViewProps;
  withHandle: boolean;
}) => {
  const { allPins, controller, entry, view, withHandle } = props;
  const {
    compact,
    disabled,
    mode,
    onFocusNode,
    onLabelChange,
    onRequiredChange,
    onSeedModeChange,
    onVisibilityChange,
    rowBadge,
    rowTrailing,
    seedModes,
    showNodeTitle,
    visibilityMode,
  } = view;
  const { localPreviewUrl, pickFile, set, uploading, uploadTarget, values } = controller;
  /* 多模式：行内「必填 / 可选」与 seed「控件后行为」按当前 mode 解析，
   * 显示模式覆盖值而非条目全局值。mode 为空时 rowEntry === entry（旧行为）。 */
  const rowEntry = resolveRowEntry(entry, mode);
  const visibilityHandler = resolveVisibilityChangeHandler(
    onVisibilityChange,
    visibilityMode,
    entry.ioKey,
  );
  return (
    <WidgetInputRow
      allPins={allPins}
      badge={rowBadge?.(rowEntry)}
      compact={compact}
      dimmed={resolveRowDimmed(rowEntry, visibilityMode)}
      disabled={disabled}
      entry={rowEntry}
      /* 画布上 handle id 必须唯一：同一个 pin 名可能同时出现在两个节点上（自定义
       * 节点重名很常见），用 ioKey 当 handle id 才会接到「那一行」而不是「同名的
       * 另一行」。 */
      handleId={entry.ioKey}
      key={rowEntry.ioKey}
      onFocusNode={
        onFocusNode
          ? () => {
              onFocusNode(entry.nodeId);
            }
          : undefined
      }
      onLabelChange={
        onLabelChange
          ? (label: string) => {
              onLabelChange(entry.ioKey, label);
            }
          : undefined
      }
      onPickFile={() => {
        pickFile(entry.ioKey);
      }}
      onRequiredChange={
        onRequiredChange
          ? (required: boolean) => {
              onRequiredChange(entry.ioKey, required);
            }
          : undefined
      }
      onSeedModeChange={
        onSeedModeChange
          ? (nextMode: string) => {
              onSeedModeChange(entry.ioKey, nextMode);
            }
          : undefined
      }
      onValueChange={(next: unknown) => {
        set(entry.ioKey, next);
      }}
      onVisibilityChange={visibilityHandler}
      previewSrc={localPreviewUrl(entry.ioKey)}
      seedMode={seedModes?.[entry.ioKey] ?? resolveEntrySeedMode(entry, mode)}
      showNodeTitle={showNodeTitle === true}
      trailing={rowTrailing?.(entry)}
      uploading={uploading && uploadTarget === entry.ioKey}
      value={values[entry.ioKey]}
      visible={resolveRowVisible(rowEntry, visibilityMode)}
      withHandle={withHandle}
    />
  );
};
