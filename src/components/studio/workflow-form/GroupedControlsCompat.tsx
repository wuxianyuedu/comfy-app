"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/ui/loose-props";
import { withoutUndefined } from "~/components/ui/loose-props";
import { GroupedControls as BaseGroupedControls } from "./GroupedControls";

type Props = ComponentProps<typeof BaseGroupedControls>;

export const GroupedControls = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseGroupedControls {...cleaned} />;
};
