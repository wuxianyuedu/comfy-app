"use client";

import { Handle as BaseHandle, Position, type HandleProps } from "@xyflow/react";

import type { LooseOptionalProps } from "~/components/ui/loose-props";
import { withoutUndefined } from "~/components/ui/loose-props";

export { Position };

type Props = HandleProps;

export const Handle = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseHandle {...cleaned} />;
};
