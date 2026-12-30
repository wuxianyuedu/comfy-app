"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/loose-props";
import { withoutUndefined } from "~/components/loose-props";
import { ShotCard as BaseShotCard } from "./VideoStudio.parts";

type Props = ComponentProps<typeof BaseShotCard>;

export const ShotCard = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined<Props>(props);
  return <BaseShotCard {...cleaned} />;
};
