"use client";

import dynamic from "next/dynamic";

import { ModelTagManager } from "../models/ModelTagManager.tsx";
import type { WorkflowLibraryController } from "./hooks/use-workflow-library";

const WorkflowCanvasEditor = dynamic(
  () => import("../canvas/WorkflowCanvasEditor").then((mod) => mod.WorkflowCanvasEditor),
  {
    ssr: false,
    loading: () => (
      <div
        aria-label="加载工作流编辑器"
        className="bg-bg absolute inset-0 flex flex-col gap-3 p-4"
        role="status"
      >
        <div className="flex items-center gap-2">
          <div className="bg-subtle h-6 w-40 rounded-md" />
          <div className="bg-subtle ml-auto h-7 w-20 rounded-md" />
        </div>
        <div className="bg-surface-2 min-h-0 flex-1 rounded-xl" />
      </div>
    ),
  },
);

export const WorkflowLibraryOverlays = ({ c }: { c: WorkflowLibraryController }) => (
  <>
    {c.editingId === null ? null : (
      <WorkflowCanvasEditor
        onClose={c.handleEditorClose}
        onSave={c.load}
        open
        workflowId={c.editingId}
      />
    )}
    {c.showModelManager ? (
      <ModelTagManager
        builtinEditable={c.modelTagBuiltinEditable}
        initialTags={c.modelTags}
        onChanged={c.loadModelTags}
        onClose={() => {
          c.setShowModelManager(false);
        }}
      />
    ) : null}
  </>
);
