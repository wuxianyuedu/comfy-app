"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/loose-props";
import { withoutUndefined } from "~/components/loose-props";
import { SubgraphPinRows as BaseSubgraphPinRows } from "./SubgraphPinRows";

type Props = ComponentProps<typeof BaseSubgraphPinRows>;

export const SubgraphPinRows = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseSubgraphPinRows {...cleaned} />;
};
