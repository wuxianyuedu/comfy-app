"use client";

import { useMemo } from "react";
import {
  useReactFlow as useBaseReactFlow,
  type Edge,
  type Node,
  type ReactFlowInstance,
} from "@xyflow/react";

export { ReactFlowProvider, useUpdateNodeInternals } from "@xyflow/react";
export type { Node, OnNodeDrag, ReactFlowInstance } from "@xyflow/react";

type LooseNode = Omit<Node, "height" | "width"> & {
  height?: number | undefined;
  width?: number | undefined;
};

type SetNodesUpdater = Array<Node> | ((current: Array<Node>) => Array<Node | LooseNode>);

type LooseReactFlowInstance = Omit<ReactFlowInstance<Node, Edge>, "setNodes"> & {
  setNodes: (updater: SetNodesUpdater) => void;
};

function normalizeNode(node: Node | LooseNode): Node {
  const { height, width, ...rest } = node;
  return {
    ...rest,
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
  };
}

export function useReactFlow(): LooseReactFlowInstance {
  const instance = useBaseReactFlow();
  return useMemo(() => {
    const setNodes: LooseReactFlowInstance["setNodes"] = (updater) => {
      if (typeof updater === "function") {
        instance.setNodes((current) => updater(current).map(normalizeNode));
        return;
      }
      instance.setNodes(updater.map(normalizeNode));
    };
    return { ...instance, setNodes };
  }, [instance]);
}
