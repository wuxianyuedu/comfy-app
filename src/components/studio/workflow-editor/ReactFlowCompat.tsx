"use client";

import type { ReactNode } from "react";
import { ReactFlow as BaseReactFlow, type Node, type ReactFlowProps } from "@xyflow/react";

import type { LooseOptionalProps } from "~/components/loose-props";
import { withoutUndefined } from "~/components/loose-props";

export { Controls, MiniMap, useStoreApi } from "@xyflow/react";
export type { Connection, Edge, Node } from "@xyflow/react";

type Props = ReactFlowProps<Node>;

export const ReactFlow = (props: LooseOptionalProps<Props> & { children?: ReactNode }) => {
  const { children, ...rest } = props;
  const cleaned = withoutUndefined(rest) as Props;
  return <BaseReactFlow<Node> {...cleaned}>{children}</BaseReactFlow>;
};
