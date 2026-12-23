"use client";

import { useCallback } from "react";
import type { MouseEvent } from "react";
import type { Edge } from "@xyflow/react";

/** 惰性连线交互：首次点击某条边时才打开 deletable / reconnectable。 */
export function useEdgeClickActivation(
  setEdges: (updater: (edges: Array<Edge>) => Array<Edge>) => void,
) {
  return useCallback(
    (_event: MouseEvent, edge: Edge) => {
      if (edge.deletable === true && edge.reconnectable === true) {
        return;
      }
      setEdges((eds) =>
        eds.map((e) => (e.id === edge.id ? { ...e, deletable: true, reconnectable: true } : e)),
      );
    },
    [setEdges],
  );
}
