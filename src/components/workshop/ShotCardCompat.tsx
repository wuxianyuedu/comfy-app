"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/ui/loose-props";
import { withoutUndefined } from "~/components/ui/loose-props";
import { ShotCard as BaseShotCard } from "./VideoStudio.parts";

type Props = ComponentProps<typeof BaseShotCard>;

export const ShotCard = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseShotCard {...cleaned} />;
};
