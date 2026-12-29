"use client";

/* ── DynamicWorkflowForm ── 严格按作者在 IO 编辑模式暴露的针脚渲染自定义工作流参数表单，
 * 不写死提示词/CFG/种子（只暴露 text 就只得到一块 textarea；什么都不暴露则给可行动提示）。
 * 容器层：取 controller → 交给纯展示视图，自身不持有业务规则（规范 17 §17.2）。
 * CreatePanel（宽版）与画布 workflow 节点（compact）共用。 */

import { SeedModeFormDisabledContext } from "~/components/ui/seed-mode-button";
import type { DynamicWorkflowFormProps } from "./dynamic-workflow-form-config";
import { DynamicWorkflowFormView } from "./DynamicWorkflowFormView";
import { useDynamicWorkflowForm } from "./hooks/use-dynamic-workflow-form";

export type { DynamicWorkflowFormProps };

export const DynamicWorkflowForm = (props: DynamicWorkflowFormProps) => {
  const controller = useDynamicWorkflowForm(props);
  const disabled = props.disabled ?? false;

  return (
    /* 整表单禁用（如「编辑对外参数」页签的宿主卡片）时，行内那颗 seed
     * 「控件后行为」chip 跟着退成只读 —— 入口留在「IO 预览」与实际使用。 */
    <SeedModeFormDisabledContext.Provider value={disabled}>
      <DynamicWorkflowFormView
        compact={props.compact ?? false}
        controller={controller}
        disabled={disabled}
        emptyHint={props.emptyHint}
        loading={props.loading ?? false}
        mode={props.mode}
        onFocusNode={props.onFocusNode}
        onLabelChange={props.onLabelChange}
        onReorder={props.onReorder}
        onRequiredChange={props.onRequiredChange}
        onSeedModeChange={props.onSeedModeChange}
        onVisibilityChange={props.onVisibilityChange}
        rowBadge={props.rowBadge}
        rowTrailing={props.rowTrailing}
        seedModes={props.seedModes}
        showNodeTitle={props.showNodeTitle === true}
        showOutputs={props.showOutputs ?? true}
        visibilityMode={props.visibilityMode}
        workflowId={props.workflowId}
      />
    </SeedModeFormDisabledContext.Provider>
  );
};

export default DynamicWorkflowForm;
