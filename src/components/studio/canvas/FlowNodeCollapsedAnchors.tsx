"use client";
/* 折叠态句柄锚点：卡片体隐藏但连线仍需锚点 —— 每侧一根装饰「圆柱」，
 * 底下保留逐端口不可见 <Handle> 栈，让每条边的 id 绑到各自锚点，切换时不脱线。
 * <CollapsedAnchorCylinder> / <CollapsedPortHandles> 与子图折叠锚点共用同一视觉契约，
 * 差别只在「哪些端口算已接线」的数据模型。 */
import { useMemo } from "react";
import { clamp } from "~/lib/clamp";
import { Handle, Position } from "@xyflow/react";
import { useTheme } from "next-themes";
import { portColor } from "~/lib/comfyui/types";
import { Z } from "~/lib/shell/overlay-z";
import { resolveAnchorCylinder, type AnchorCylinderTheme } from "./workflow-node-palette";
import type { WorkflowNodeData } from "../workflow/workflow-types.ts";

/* 圆柱视觉高度随端口数缩放，夹在 16px..64px 之间，
 * 好让它永不盖过图标 / 标题栏。 */
const cylH = (count: number) => clamp(12 + count * 4, 16, 64);

/** 折叠态的一根端口圆柱（左 / 右各一）。 */
export const CollapsedAnchorCylinder = ({
  side,
  count,
  anchor,
}: {
  anchor: AnchorCylinderTheme;
  count: number;
  side: "left" | "right";
}) => {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute"
      style={{
        ...(side === "left" ? { left: -3 } : { right: -3 }),
        top: "50%",
        transform: "translateY(-50%)",
        width: 6,
        height: cylH(count),
        borderRadius: 999,
        background: anchor.gradient,
        border: anchor.border,
        boxShadow: anchor.boxShadow,
        zIndex: Z.base,
      }}
    />
  );
};

/** 折叠态的逐端口不可见 Handle 栈 —— 连线锚在这里，好让活边
 *  几何在切换折叠时永不破坏。经 opacity:0 隐藏，但
 *  `isConnectable:false` 以免误连线。 */
export const CollapsedPortHandles = ({
  items,
}: {
  items: Array<{
    color: string;
    id: string;
    key: string;
    side: "left" | "right";
    title: string;
  }>;
}) => {
  const total = items.length;
  return (
    <>
      {items.map((item, idx) => {
        const offset = total > 1 ? (idx - (total - 1) / 2) * 6 : 0;
        return (
          <Handle
            className="size-2! rounded-full!"
            id={item.id}
            isConnectable={false}
            key={item.key}
            position={item.side === "left" ? Position.Left : Position.Right}
            style={{
              ...(item.side === "left" ? { left: 0 } : { right: 0 }),
              top: `calc(50% + ${offset}px)`,
              background: item.color,
              opacity: 0,
            }}
            title={item.title}
            type={item.side === "left" ? "target" : "source"}
          />
        );
      })}
    </>
  );
};

type FlowNodeCollapsedAnchorsProps = {
  data: WorkflowNodeData;
  orderedEntries: Array<[string, unknown]>;
  outputs: Array<[string, string]>;
};

export const FlowNodeCollapsedAnchors = ({
  data,
  orderedEntries,
  outputs,
}: FlowNodeCollapsedAnchorsProps) => {
  // raw_inputs 按名字索引：widget 型输入即使被连线占用，条目值也是 **widget 值**
  // （字符串/数字，见 allEntries 的装配），不会是连线元组 —— 只按 `Array.isArray`
  // 挑「已连线」会把这些输入整批漏掉，折叠态下它们没有 Handle，落在这类输入上的
  // 边被 React Flow 静默丢弃（error#008），画布上表现为「连线消失」（ISSUE #4548）。
  const rawByName = useMemo(
    () => new Map((data.rawInputs ?? []).map((raw) => [raw.name, raw])),
    [data.rawInputs],
  );
  const connectedInputs = useMemo(
    () =>
      orderedEntries.filter(([k, v]) => {
        if (Array.isArray(v)) {
          return true;
        }
        const meta = rawByName.get(k);
        return (
          meta?.isConnection === true ||
          meta?.isBoundary === true ||
          data.boundaryInputs?.has(k) === true
        );
      }),
    [orderedEntries, rawByName, data.boundaryInputs],
  );
  const connectedOutputs = useMemo(
    () => outputs.filter(([n]) => data.connectedOutputs?.has(n) === true),
    [outputs, data.connectedOutputs],
  );
  /* 锚柱（收起时的端口载体）跟主题联动：浅色下白描白会让锚柱整个消失。 */
  const { resolvedTheme } = useTheme();
  const anchor = resolveAnchorCylinder(resolvedTheme);

  return (
    <>
      {/* 左圆柱 —— 仅当有已连线输入时。不透明的
       *  灰色渐变压在连线之上（zIndex:10），好让用户
       *  在繁忙画布上看出「我的端口在这里」。 */}
      {connectedInputs.length > 0 && (
        <CollapsedAnchorCylinder anchor={anchor} count={connectedInputs.length} side="left" />
      )}
      {/* 右圆柱 —— 只要节点声明了输出就画（ComfyUI 的
       *  「输出始终可见」规则）。 */}
      {outputs.length > 0 && (
        <CollapsedAnchorCylinder anchor={anchor} count={outputs.length} side="right" />
      )}
      <CollapsedPortHandles
        items={connectedInputs.map(([k], idx) => {
          const inputType = data.rawInputs?.find((raw) => raw.name === k)?.type ?? "*";
          return {
            key: `collapsed-in-${k}-${idx}`,
            /* SAFETY: 类型断言已复核 */
            side: "left" as const,
            id: String(k),
            title: `${String(k)} (${inputType})`,
            color: portColor(inputType),
          };
        })}
      />
      <CollapsedPortHandles
        items={connectedOutputs.map(([name, type], idx) => ({
          key: `collapsed-out-${name}-${idx}`,
          /* SAFETY: 类型断言已复核 */
          side: "right" as const,
          id: `out:${name}`,
          title: `Output: ${name} (${type})`,
          color: portColor(type),
        }))}
      />
    </>
  );
};
