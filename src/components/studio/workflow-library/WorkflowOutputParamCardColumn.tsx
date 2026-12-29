"use client";

/* 工作流库「画布节点」预览右侧的对外输出参数卡片列：左侧说「要什么」，
 * 右侧说「给什么」，两端对称。视觉与几何复用 `WorkflowParamCard`（`side="left"`）：
 * 圆点骑跨卡片左缘，线从宿主取值行进来。**可拖**（ISSUE #355）：改「从哪一行
 * 取值」写 `paramMap.output.mode:<模式>`（与输入侧同构、不同键空间）。端点由
 * 消费方注入 React Flow `<Handle>`（ISSUE #529），卡片列本身不碰 React Flow。 */

import type { WorkflowIOEntry } from "~/components/studio/workflow/workflow-io";
import type { ReactNode } from "react";

import { WorkflowParamCard } from "../workflow-editor/WorkflowParamCardCompat";
import { outputPortLabel } from "./workflow-library-param-cards";

/** 卡片宽度：与左侧输入卡片同宽，两列夹着宿主卡片时仍放得下。 */
const CARD_WIDTH = 200;

export type WorkflowOutputParamCardColumnProps = {
  /** 是否允许拖改（有模式、且上层给了落库回调时才为真）。 */
  canWire?: boolean;
  /** 端点槽位：消费方注入 `<Handle>`（库里那层）或只读圆点。 */
  endpoint?: (port: { handleId: string; name: string; type: string }) => ReactNode;
  /** 该输出口在当前模式下是否被作者改过（决定「恢复默认」可用性）。 */
  isManual?: (ioKey: string) => boolean;
  onReset?: (ioKey: string) => void;
  onSelect?: (ioKey: string | null) => void;
  /** 工作流对外暴露的输出（`workflowIO` 里 `direction: "output"` 的那些）。 */
  outputs: ReadonlyArray<WorkflowIOEntry & { ioKey: string }>;
  /** 输出口 ioKey → 当前取值的那一行 ioKey（`null` = 悬空 / 作者断开）。
   *  由 `deriveLibraryOutputCards` 派生；缺省时每个口取值于它自己那一行。 */
  resolved?: Record<string, string | null>;
  /** 作者手里正选中的输出口。 */
  selectedOutputId?: string | null;
};

export const WorkflowOutputParamCardColumn = ({
  outputs,
  resolved,
  canWire = false,
  selectedOutputId = null,
  onSelect,
  isManual,
  onReset,
  endpoint,
}: WorkflowOutputParamCardColumnProps) => {
  if (outputs.length === 0) {
    return null;
  }

  return (
    <aside
      aria-label="对外输出参数"
      className="flex shrink-0 flex-col gap-2 self-start"
      data-testid="workflow-output-param-column"
      style={{ width: CARD_WIDTH }}
    >
      <p className="text-ink-faint text-2xs px-0.5 font-medium">
        {canWire ? "对外输出参数 · 拖圆点改取值行" : "对外输出参数"}
      </p>
      {outputs.map((output) => {
        /* 卡片头 = 这个输出口的名字（作者改过名就用作者的名字）；卡片体 = 端口
         *  自身的名字 + 类型 —— 与左侧输入卡片同构（头说「这是谁」，体说「它由
         *  哪些端口组成」）。 */
        const title = outputCardLabel(output);
        /* 显示名与锚点是**两件事**：名字是端口自己的名字（空 / 空白 → 「输出」）；
         *  锚点（handle id）用**输出的 ioKey** —— 它全图唯一，也就是落库键
         *  （`onConnect` 拿到的只有 handle id，直接取用）。 */
        const portLabel = outputPortLabel(output);
        const handleId = output.ioKey;
        const type = output.type ?? "*";
        const manual = isManual?.(output.ioKey) === true;
        return (
          <WorkflowParamCard
            canReset={canWire && manual}
            /* 每个输出口都是一次落点编辑的起点：拖动左缘那颗圆点即改「从哪一行
             *  取值」。它不与输入侧共用键空间，所以这里是 `canWire`（可拖）而不是
             *  输入卡片那种「不可编辑」的只读态。 */
            canWire={canWire}
            classLabel="输出"
            cls="output"
            endpoint={() =>
              endpoint?.({
                name: portLabel,
                type,
                handleId,
              })
            }
            entryId={output.ioKey}
            hostNodeId={output.nodeId}
            key={output.ioKey}
            label={title}
            onReset={canWire ? () => onReset?.(output.ioKey) : undefined}
            onSelect={
              onSelect
                ? () => {
                    onSelect(output.ioKey);
                  }
                : undefined
            }
            outputPorts={[
              {
                name: portLabel,
                type,
                /* 未连过（作者没改过这个口的取值行）在画布上**没有线** —— 这里也
                 *  不再报「已连接」：端口名跟着淡一档，与「这颗点有没有线」同一份
                 *  事实（`manual`，见 `deriveLibraryOutputCards`）。 */
                connected: manual,
                ioKey: output.ioKey,
                /* 锚点 = 输出的 ioKey（与边两端同一份取值）。 */
                handleId,
                active: manual || resolved?.[output.ioKey] === undefined,
              },
            ]}
            readOnly={!canWire}
            selected={selectedOutputId === output.ioKey}
            /* 端点槽位在**左侧**：圆点骑跨卡片左缘，线从宿主输出行进来。
             *  `resolved[ioKey]` 只用来决定这颗点的观感（改过 = 实心提亮）。 */
            side="left"
            width={CARD_WIDTH}
          />
        );
      })}
    </aside>
  );
};

/** 卡片标题：作者改了名就用作者的名字，否则退回类别名「输出」。
 *
 *  作者没改名时 `label === name`，标题照抄端口名会让卡片把同一句话写两遍
 *  （标题「images」+ 端口行「images IMAGE」）—— 端口名由卡片体的端口行负责，
 *  标题只说「这是一个对外输出的口」，与左列的「提示词 / 尺寸」是同一层语义。 */
function outputCardLabel(output: WorkflowIOEntry & { ioKey: string }): string {
  const label = (output.label ?? "").trim();
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const name = (output.name ?? "").trim();
  return label && label !== name ? label : "输出";
}
