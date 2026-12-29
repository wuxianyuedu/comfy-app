"use client";

import type { ReactNode } from "react";
import {
  ReactFlow as BaseReactFlow,
  type Edge,
  type Node,
  type ReactFlowProps,
} from "@xyflow/react";

import type { LooseOptionalProps } from "~/components/ui/loose-props";
import { withoutUndefined } from "~/components/ui/loose-props";

export { Controls, MiniMap, useStoreApi } from "@xyflow/react";
export type { Connection, Edge, Node } from "@xyflow/react";

type Props = ReactFlowProps<Node, Edge>;

export const ReactFlow = (props: LooseOptionalProps<Props> & { children?: ReactNode }) => {
  const { children, ...rest } = props;
  const cleaned = withoutUndefined(rest) as Props;
  return <BaseReactFlow<Node, Edge> {...cleaned}>{children}</BaseReactFlow>;
};
