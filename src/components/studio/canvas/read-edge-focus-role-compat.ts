import type { Edge } from "@xyflow/react";

import type { EdgeFocusRole } from "./flow-focus-endpoints";
import { readEdgeFocusRole as baseReadEdgeFocusRole } from "./hooks/use-related-edges-highlight";

/** 接受显式 undefined 的边数据入口，转交原始读取函数。 */
export function readEdgeFocusRole(edge: { data?: Edge["data"] | undefined }): EdgeFocusRole {
  return baseReadEdgeFocusRole(edge.data === undefined ? {} : { data: edge.data });
}
