"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/ui/loose-props";
import { withoutUndefined } from "~/components/ui/loose-props";
import { WirePortRows as BaseWirePortRows } from "./WorkflowWirePortRows";

type Props = ComponentProps<typeof BaseWirePortRows>;

export const WirePortRows = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseWirePortRows {...cleaned} />;
};
