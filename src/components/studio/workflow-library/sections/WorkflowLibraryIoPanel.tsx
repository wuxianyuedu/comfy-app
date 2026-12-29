"use client";

/* 工作流库「IO 预览」页签：不进编辑器就能调整对外参数的显隐 / 默认值 /
 * 必填 / 显示名 / seed 行为。与编辑器侧共享同一份编辑规则
 * （src/lib/workflow/workflow-io-edit.ts 的纯变换）与同一套表单
 * （DynamicWorkflowForm 编辑态），两处不各写一份 modeOverrides 读写口径。
 *
 * 数据分两层：**显示**用服务端富化后的 workflowIO（带 label / type /
 * defaultValue / options），**落库**以模板的原始 DB 列为底稿 —— 富化字段是
 * 派生结果，原样写回会把图内读出的当前值固化进库。每次编辑即时经
 * onPatchWorkflowIO 落库，不设「保存」按钮（用户只是改个显隐 / 默认值）。 */
import type { WorkflowIOMap } from "~/components/studio/workflow/workflow-io";
import type { WorkflowIOSource } from "~/lib/workflow/workflow-io-effective";
import { useWorkflowLibraryIoPanel } from "../hooks/use-workflow-library-io-panel";
import {
  WorkflowLibraryIoPanelBody,
  WorkflowLibraryIoPanelFooter,
  WorkflowLibraryIoPanelHeader,
  WorkflowLibraryIoPanelModes,
} from "./WorkflowLibraryIoPanelParts";

export type WorkflowLibraryIoPanelProps = {
  /** 当前查看 / 编辑的模式；由详情层统一下发，切页签不丢。 */
  activeMode: string | null;
  /** 工作流的默认模式码（选择模式的初值；可为空串）。 */
  defaultMode: string;
  /** 生效 IO 来源：App Mode（`extra.linearData`）或应用内勾选。 */
  ioSource: WorkflowIOSource;
  /** 工作流**真实声明**的模式（不做 `[taskType]` 兜底）—— 与编辑器 IO 面板同一
   *  口径：没配就是没配，如实显示「还没有配置模式」并给就地选模式的入口。 */
  modes: Array<string>;
  /** 切换当前模式（只改查看语境，不落库）。 */
  onActiveModeChange: (mode: string) => void;
  /** 模式集合 / 默认模式变更（就地管理模式，落库走详情层的 patchModes）。 */
  onModesChange: (modes: Array<string>, defaultMode: string) => void;
  /** 整体落库 workflowIO（PATCH 整列 + 失效两个 detail 缓存）。 */
  onPatchWorkflowIO: (next: Record<string, unknown>) => Promise<void>;
  /** 模板的原始 DB 列（落库底稿）。 */
  storedIO: Record<string, unknown>;
  /** 当前工作流标识：用于在同一实例复用时隔离草稿/回显记忆。 */
  workflowId: string;
  /** 服务端富化后的 IO 表（显示源）。 */
  workflowIO: WorkflowIOMap | null;
};

export const WorkflowLibraryIoPanel = ({
  modes,
  defaultMode,
  activeMode,
  ioSource,
  onActiveModeChange,
  onModesChange,
  onPatchWorkflowIO,
  storedIO,
  workflowId,
  workflowIO,
}: WorkflowLibraryIoPanelProps) => {
  const {
    effectiveMode,
    previewIO,
    hasModeOverrides,
    seedModes,
    handleFormChange,
    handleVisibilityChange,
    handleRequiredChange,
    handleSeedModeChange,
    handleLabelChange,
    handleReset,
    handleReorder,
  } = useWorkflowLibraryIoPanel({
    activeMode,
    modes,
    onPatchWorkflowIO,
    storedIO,
    workflowId,
    workflowIO,
  });
  const ioCount = Object.keys(previewIO).length;

  return (
    <div className="border-border bg-panel-deep flex h-full min-h-0 flex-col rounded-2xl border">
      <WorkflowLibraryIoPanelHeader
        effectiveMode={effectiveMode}
        hasModeOverrides={hasModeOverrides}
        ioCount={ioCount}
        ioSource={ioSource}
        onReset={handleReset}
      />
      <WorkflowLibraryIoPanelModes
        defaultMode={defaultMode}
        effectiveMode={effectiveMode}
        modes={modes}
        onActiveModeChange={onActiveModeChange}
        onModesChange={onModesChange}
      />
      <WorkflowLibraryIoPanelBody
        effectiveMode={effectiveMode}
        ioCount={ioCount}
        ioSource={ioSource}
        modes={modes}
        onFormChange={handleFormChange}
        onLabelChange={handleLabelChange}
        onReorder={handleReorder}
        onRequiredChange={handleRequiredChange}
        onSeedModeChange={handleSeedModeChange}
        onVisibilityChange={handleVisibilityChange}
        previewIO={previewIO}
        seedModes={seedModes}
      />
      <WorkflowLibraryIoPanelFooter
        effectiveMode={effectiveMode}
        ioSource={ioSource}
        previewIO={previewIO}
      />
    </div>
  );
};
