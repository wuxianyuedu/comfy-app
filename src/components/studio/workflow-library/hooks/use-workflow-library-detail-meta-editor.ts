"use client";

import { useMemo } from "react";
import { isPlainRecord } from "~/lib/is-record";
import type { DetailTemplate, WorkflowLibraryDetailProps } from "../workflow-library-detail-config";
import type { MetaEditorController } from "./use-workflow-library-detail-parts";

type MetaProps = Pick<
  WorkflowLibraryDetailProps,
  | "workflow"
  | "allModelTags"
  | "isBundleBusy"
  | "isResyncBusy"
  | "onPatchModes"
  | "onPatchModelTags"
  | "onPatchWorkflowIO"
  | "onPatchParamMap"
> & { template: DetailTemplate | null | undefined };

export function useWorkflowLibraryDetailMetaEditor(props: MetaProps): MetaEditorController {
  const {
    workflow,
    allModelTags = [],
    isBundleBusy,
    isResyncBusy,
    onPatchModes,
    onPatchModelTags,
    onPatchWorkflowIO,
    onPatchParamMap,
    template,
  } = props;

  const metaEditor = useMemo<MetaEditorController>(
    () => ({
      modes:
        workflow?.modes && workflow.modes.length > 0
          ? workflow.modes
          : workflow
            ? [workflow.taskType]
            : [],
      defaultMode: workflow?.defaultMode ?? workflow?.taskType ?? "",
      modelTags: workflow?.modelTags ?? [],
      allModelTags,
      busy: !!workflow && (isBundleBusy(workflow.id) || isResyncBusy(workflow.id)),
      patchModes: async (modes, defaultMode) => {
        if (!workflow || !onPatchModes) {
          return;
        }
        await onPatchModes(workflow.id, modes, defaultMode);
      },
      patchModelTags: async (names) => {
        if (!workflow || !onPatchModelTags) {
          return null;
        }
        return onPatchModelTags(workflow.id, names);
      },
      patchParamMap: async (next) => {
        if (!workflow || !onPatchParamMap) {
          return;
        }
        await onPatchParamMap(workflow.id, next);
      },
      patchSeedMode: async (ioKey, mode) => {
        if (!workflow || !onPatchWorkflowIO) {
          return;
        }
        /* 在模板原始 workflowIO 上只改目标条目的 seedMode，整体落库；
         * 其余字段原样透传，避免用富化视图覆盖原始数据。 */
        const stored = template?.workflowIO;
        const raw: Record<string, unknown> = isPlainRecord(stored) ? stored : {};
        const current = raw[ioKey];
        const next: Record<string, unknown> = {
          ...raw,
          [ioKey]: { ...(isPlainRecord(current) ? current : {}), seedMode: mode },
        };
        await onPatchWorkflowIO(workflow.id, next);
      },
    }),
    [
      workflow,
      allModelTags,
      isBundleBusy,
      isResyncBusy,
      onPatchModes,
      onPatchModelTags,
      onPatchWorkflowIO,
      onPatchParamMap,
      template,
    ],
  );

  return metaEditor;
}
