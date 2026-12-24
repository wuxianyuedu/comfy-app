"use client";

/* 工作流库画布节点的宿主运行卡片（三列中列）：与项目画布节点同构的头、
 * 参数表单与输出行。单独成文件便于区分卡片本体与端点（ISSUE #529）；
 * 刻意不接 `@xyflow/react`，端点由表单层的 `<Handle>` 注入。
 *
 * #5345 起本卡片只服务「编辑对外参数」页签（运行入口收在「画布」页签的
 * `WorkflowPreviewUsePanel`）：生成状态胶囊、「本机」来源徽标、「全部模型」chip
 * 与卡片标题重复的模型名 chip 都已删 —— 那些是运行/画布语境的东西，在参数
 * 落点配置界面里没有任何可读的信息量。模式显示 / 切换 #5351 起收拢到画布面板
 * 左上角的模式行，卡面上不再重复。 */

import type { RefObject } from "react";

import type { WorkflowIOEntry } from "~/components/studio/workflow/workflow-io.ts";
import {
  WorkflowNodeOutputsRow,
  WorkflowNodeCardShell,
  WorkflowNodeDivider,
  WorkflowNodeHeader,
} from "~/components/studio/workflow-form/WorkflowNodeParts";
import { PortHandle } from "~/components/studio/workflow-form/WorkflowPortHandle";

export type LibraryHostCardProps = {
  /** 参数表单（`DynamicWorkflowForm` compact —— 端点由它自己渲染）。 */
  form: React.ReactNode;
  /** 宿主卡片的 DOM 引用（落点可达性收集用它，见 `reachableKeys`）。 */
  hostRef?: RefObject<HTMLDivElement | null>;
  inputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;
  /** 工作流的输出行（`splitWorkflowIO` 的结果）。 */
  outputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;
  workflowName: string;
};

export const LibraryHostCard = ({
  workflowName,
  hostRef,
  form,
  outputs,
  inputs,
}: LibraryHostCardProps) => {
  return (
    <div className="relative" ref={hostRef}>
      <WorkflowNodeCardShell>
        <WorkflowNodeHeader title={workflowName} />

        <WorkflowNodeDivider />

        {/* 模式显示 / 切换已收拢到画布面板左上角的模式行（#5351）：落点归属
         *  哪个模式在那一份可读可切，卡面上不再重复。 */}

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
};
