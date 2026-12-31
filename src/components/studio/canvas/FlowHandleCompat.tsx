"use client";

import { Handle as BaseHandle, Position, type HandleProps } from "@xyflow/react";

import type { LooseOptionalProps } from "~/components/loose-props";
import { withoutUndefined } from "~/components/loose-props";

export { Position };

type Props = HandleProps;

export const Handle = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined<Props>(props);
  return <BaseHandle {...cleaned} />;
};
