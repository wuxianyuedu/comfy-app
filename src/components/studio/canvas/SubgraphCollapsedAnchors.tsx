"use client";
/* 子图封装节点的折叠态句柄锚点 —— FlowNodeCollapsedAnchors 的同型件：
 * 同一套「圆柱 + 不可见逐端口 Handle」视觉契约（原语收口在那里），
 * 差别只在「哪些端口算已接线」的数据模型 —— 这里按子图的
 * `connectedInputs` / `connectedOutputs` 名字集合过滤。 */
import { useMemo } from "react";
import { useTheme } from "next-themes";
import { portColor } from "~/lib/comfyui/types";
import { resolveAnchorCylinder } from "./workflow-node-palette";
import { CollapsedAnchorCylinder, CollapsedPortHandles } from "./FlowNodeCollapsedAnchors";
import type { RawInputMeta, RawOutputMeta } from "../workflow/workflow-types";

type SubgraphCollapsedAnchorsProps = {
  connectedInputs?: Set<string> | undefined;
  connectedOutputs?: Set<string> | undefined;
  /** 纯连接型输入端口（已滤掉空标签行）。 */
  connInputs: Array<{ inp: RawInputMeta; label: string }>;
  /** 暴露的输出端口（已滤掉空标签行）。 */
  outputs: Array<{ display: string; out: RawOutputMeta }>;
};

export const SubgraphCollapsedAnchors = ({
  connInputs,
  outputs,
  connectedInputs,
  connectedOutputs,
}: SubgraphCollapsedAnchorsProps) => {
  const wiredInputs = useMemo(
    () => connInputs.filter(({ inp }) => connectedInputs?.has(inp.name) === true),
    [connInputs, connectedInputs],
  );
  const wiredOutputs = useMemo(
    () => outputs.filter(({ out }) => connectedOutputs?.has(out.name) === true),
    [outputs, connectedOutputs],
  );
  /* 锚柱跟主题联动（浅色下白描白会让锚柱整个消失）。 */
  const { resolvedTheme } = useTheme();
  const anchor = resolveAnchorCylinder(resolvedTheme);

  return (
    <>
      {wiredInputs.length > 0 && (
        <CollapsedAnchorCylinder anchor={anchor} count={wiredInputs.length} side="left" />
      )}
      {outputs.length > 0 && (
        <CollapsedAnchorCylinder anchor={anchor} count={outputs.length} side="right" />
      )}
      <CollapsedPortHandles
        items={wiredInputs.map(({ inp, label }, idx) => ({
          key: `collapsed-sub-in-${inp.name}-${idx}`,
          /* SAFETY: 类型断言已复核 */
          side: "left" as const,
          id: inp.name,
          title: `${label} (${inp.type})`,
          color: portColor(inp.type),
        }))}
      />
      <CollapsedPortHandles
        items={wiredOutputs.map(({ out, display }, idx) => ({
          key: `collapsed-sub-out-${out.name}-${idx}`,
          /* SAFETY: 类型断言已复核 */
          side: "right" as const,
          id: `out:${out.name}`,
          title: `${display} (${out.type})`,
          color: portColor(out.type),
        }))}
      />
    </>
  );
};
