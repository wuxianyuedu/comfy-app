// 画布节点的 data patch 与自删：CanvasNode 的逻辑簇之一（§12.13，函数长度闸拆分）。
// 行为与原内联实现一致：patch 合并写回 data（带 SAFETY 断言），deleteSelf 按 id 过滤。
import { useCallback } from "react";
import { useReactFlow } from "@xyflow/react";

import { asCanvasNodeData, type CanvasNodeData } from "~/lib/project-canvas/canvas-types";

/** 节点 patch 允许显式写 undefined（与省略同义，用于清空可选字段）。 */
export type CanvasNodePatch = {
  [K in keyof CanvasNodeData]?: CanvasNodeData[K] | undefined;
};

export function useNodePatch(id: string) {
  const { setNodes } = useReactFlow();

  const patch = useCallback(
    (p: CanvasNodePatch) => {
      setNodes((nds) =>
        nds.map((node) => {
          if (node.id !== id) {
            return node;
          }
          const data = { ...node.data };
          Object.assign(data, p);
          return { ...node, data: asCanvasNodeData(data) };
        }),
      );
    },
    [id, setNodes],
  );

  const deleteSelf = () => {
    setNodes((nds) => nds.filter((nd) => nd.id !== id));
  };

  return { deleteSelf, patch };
}
