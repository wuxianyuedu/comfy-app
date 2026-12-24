"use client";

import { Hint } from "~/components/ui/hint";
import { Spinner } from "~/components/ui/spinner";
import { SelectMenu } from "~/components/ui/select-menu";
import { Button } from "~/components/ui/button";
import { Field, btnCls } from "./CanvasNode/CanvasNodePrimitives";
import type { CanvasNodeData } from "~/lib/project-canvas/canvas-types";

type TypeOption = { code: string; label: string };
type ModelTagOption = { name: string };
type WorkflowOption = { id: string; name: string };

const LoadingLabel = () => (
  <div className="text-ink-muted text-2xs flex items-center gap-1.5">
    <Spinner className="size-3" />
    加载中…
  </div>
);

export const ImagePanelTypeField = ({
  onSelectType,
  typeKnown,
  typeOptions,
  value,
}: {
  onSelectType: (code: string) => void;
  typeKnown: boolean;
  typeOptions: Array<TypeOption>;
  value: string;
}) => (
  <Field label="类型">
    {typeOptions.length > 0 ? (
      <SelectMenu
        labels={Object.fromEntries(typeOptions.map((option) => [option.code, option.label]))}
        onChange={onSelectType}
        options={typeOptions.map((option) => option.code)}
        placeholder="选择类型"
        value={typeKnown ? value : ""}
      />
    ) : (
      <div className="text-ink-muted text-2xs">暂无可用工作流类型</div>
    )}
  </Field>
);

const ModelFieldEmpty = ({ genTag, wfListLoading }: { genTag: string; wfListLoading: boolean }) => {
  if (wfListLoading) {
    return <LoadingLabel />;
  }
  return (
    <div className="text-ink-muted text-2xs flex items-center gap-1.5">
      {genTag ? "当前模型下无工作流" : "该类型暂无工作流"}
    </div>
  );
};

export const ImagePanelModelField = ({
  genTag,
  modelTagOptions,
  onSelectModelTag,
  wfListLoading,
}: {
  genTag: string;
  modelTagOptions: Array<ModelTagOption>;
  onSelectModelTag: (name: string) => void;
  wfListLoading: boolean;
}) => (
  <Field label="模型">
    {modelTagOptions.length > 0 ? (
      <SelectMenu
        labels={{
          "": <span className="text-ink-muted">全部模型</span>,
          ...Object.fromEntries(modelTagOptions.map((option) => [option.name, option.name])),
        }}
        onChange={onSelectModelTag}
        options={["", ...modelTagOptions.map((option) => option.name)]}
        placeholder="选择模型"
        value={genTag}
      />
    ) : (
      <ModelFieldEmpty genTag={genTag} wfListLoading={wfListLoading} />
    )}
  </Field>
);

const WorkflowFieldEmpty = ({
  genTag,
  wfListLoading,
}: {
  genTag: string;
  wfListLoading: boolean;
}) => {
  if (wfListLoading) {
    return <LoadingLabel />;
  }
  return (
    <div className="text-ink-muted text-2xs flex items-center gap-1.5">
      {genTag ? `模型「${genTag}」下` : ""}
      暂无该类型工作流
    </div>
  );
};

export const ImagePanelWorkflowField = ({
  genTag,
  onSelectWorkflow,
  value,
  wfListLoading,
  workflowOptions,
}: {
  genTag: string;
  onSelectWorkflow: (id: string) => void;
  value: string;
  wfListLoading: boolean;
  workflowOptions: Array<WorkflowOption>;
}) => (
  <Field label="工作流">
    {workflowOptions.length > 0 ? (
      <SelectMenu
        labels={Object.fromEntries(workflowOptions.map((option) => [option.id, option.name]))}
        onChange={onSelectWorkflow}
        options={workflowOptions.map((option) => option.id)}
        placeholder="选择工作流"
        value={value}
      />
    ) : (
      <WorkflowFieldEmpty genTag={genTag} wfListLoading={wfListLoading} />
    )}
  </Field>
);

function generateButtonLabel(status: CanvasNodeData["status"]): string {
  if (status === "running") {
    return "生成中…";
  }
  return status === "error" ? "↻ 重新执行" : "▶ 用此工作流生成";
}

function cancelButtonLabel(cancelling: boolean): string {
  return cancelling ? "× 取消中…" : "× 强制取消";
}

function hasRunningTask(
  status: CanvasNodeData["status"],
  taskId: CanvasNodeData["taskId"],
): boolean {
  return status === "running" && taskId !== undefined && taskId !== "";
}

export const ImagePanelGenerateActions = ({
  cancelling,
  onCancel,
  onGenerate,
  status,
  taskId,
}: {
  cancelling: boolean;
  onCancel: () => void;
  onGenerate: () => void;
  status: CanvasNodeData["status"];
  taskId: CanvasNodeData["taskId"];
}) => (
  <div className="flex items-center justify-center gap-2">
    <Button
      className={`${btnCls} h-auto px-6`}
      disabled={status === "running" || cancelling}
      onClick={onGenerate}
      variant="primary-solid"
    >
      {generateButtonLabel(status)}
    </Button>
    {/* 卡住任务的逃生通道：raw 路径占着在飞槽位时节点会永远停在「生成中…」。
        调用 POST /api/tasks/{id}/cancel 标 CANCELLED 并释放活跃槽位，
        SSE error 事件随后经普通失败路径把 d.status patch 成 "error"。 */}
    {hasRunningTask(status, taskId) ? (
      <Hint label="强制终止当前任务并释放活动槽位" wrap>
        <Button
          className="border-destructive/30 bg-destructive/8 text-destructive/90 hover:bg-destructive/15 text-2xs h-auto rounded border px-2.5 py-1"
          disabled={cancelling}
          onClick={onCancel}
          variant="outline"
        >
          {cancelButtonLabel(cancelling)}
        </Button>
      </Hint>
    ) : null}
  </div>
);
