"use client";

/* 工作流库画布节点的宿主运行卡片（三列中列）：与项目画布节点同构的头、模式行、
 * 参数表单与输出行。单独成文件便于区分卡片本体与端点（ISSUE #529）；
 * 刻意不接 `@xyflow/react`，端点由表单层的 `<Handle>` 注入。
 *
 * #5345 起本卡片只服务「编辑对外参数」页签（运行入口收在「实际使用」页签的
 * `WorkflowPreviewUsePanel`）：生成状态胶囊、「本机」来源徽标、「全部模型」chip
 * 与卡片标题重复的模型名 chip 都已删 —— 那些是运行/画布语境的东西，在参数
 * 落点配置界面里没有任何可读的信息量。模式 chip 保留：落点必须归属一个模式。 */

import type { RefObject } from "react";
import { displayValue } from "~/lib/display-value";

import type { WorkflowIOEntry } from "~/components/studio/workflow-io";
import { SelectMenu } from "~/components/ui/select-menu";
import { modeLabel } from "./workflow-library-config";
import {
  WorkflowNodeOutputsRow,
  WorkflowNodeCardShell,
  WorkflowNodeDivider,
  WorkflowNodeHeader,
  WorkflowStaticChip,
} from "~/components/studio/workflow-form/WorkflowNodeParts";
import { PortHandle } from "~/components/studio/workflow-form/WorkflowPortHandle";

export type LibraryHostCardProps = {
  effectiveMode: string | null;
  effectiveModeLabel: string;
  /** 参数表单（`DynamicWorkflowForm` compact —— 端点由它自己渲染）。 */
  form: React.ReactNode;
  /** 宿主卡片的 DOM 引用（落点可达性收集用它，见 `reachableKeys`）。 */
  hostRef?: RefObject<HTMLDivElement | null>;
  inputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;
  modes?: Array<string>;
  onModeChange?: (code: string) => void;
  /** 工作流的输出行（`splitWorkflowIO` 的结果）。 */
  outputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;
  taskType: string;
  workflowName: string;
};

export function LibraryHostCard({
  workflowName,
  modes,
  effectiveMode,
  taskType,
  effectiveModeLabel,
  onModeChange,
  hostRef,
  form,
  outputs,
  inputs,
}: LibraryHostCardProps) {
  return (
    <div className="relative" ref={hostRef}>
      <WorkflowNodeCardShell>
        <WorkflowNodeHeader title={workflowName} />

        <WorkflowNodeDivider />

        {/* 模式行：落点写入 `paramMap.source.mode:<模式>`，归属哪个模式必须
         *  在卡面上可读可切 —— 多模式渲染切换下拉（与工作流库「类型」同码表），
         *  单模式给只读 chip。 */}
        <div className="flex flex-col gap-1 pr-3.5 pb-1.5 pl-3.5">
          <div className="flex h-7 min-w-0 items-center gap-1">
            {modes && modes.length > 1 && onModeChange ? (
              /* 多模式：类型 chip 变成模式切换下拉（与工作流库「类型」同码表） */
              <SelectMenu
                autoFitFromOptions={false}
                className="border-border-strong! text-2xs shrink-0 bg-transparent!"
                labels={Object.fromEntries(modes.map((code) => [code, modeLabel(code)]))}
                onChange={(code) => {
                  onModeChange(code);
                }}
                options={modes}
                popoverMinWidth={150}
                value={effectiveMode ?? taskType}
              />
            ) : (
              <WorkflowStaticChip>
                <span className="text-ink-bright text-2xs font-medium">
                  {displayValue(effectiveModeLabel)}
                </span>
              </WorkflowStaticChip>
            )}
          </div>
        </div>

        {form}

        {/* outputs 行：与画布 outputs labelRow 同构，**带输出端点圆点**。
            用户口径是「红框中的输出端口也要有端口圆点」（ISSUE #355）：输出行
            右侧的圆点与项目画布上同一颗（`PortHandle`，在 React Flow 节点里
            就是真正的 `<Handle>`），右侧那列「对外输出参数」卡片再从这颗圆点
            连出去（ISSUE #529）。 */}
        {outputs.length > 0 && (
          <div className="border-border-subtle border-t">
            {outputs.map((output) => (
              <WorkflowNodeOutputsRow
                inputs={inputs}
                key={`${output.nodeId}:${output.name}`}
                output={output}
                outputs={outputs}
                renderHandle={({ id, dir, type }) => (
                  <PortHandle
                    dir={dir}
                    id={id}
                    style={{
                      right: -6,
                      top: 14,
                      transform: "translateY(-50%)",
                      boxShadow: "none",
                    }}
                    type={type}
                  />
                )}
              />
            ))}
          </div>
        )}
      </WorkflowNodeCardShell>
    </div>
  );
}
