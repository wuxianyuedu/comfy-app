"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/loose-props";
import { withoutUndefined } from "~/components/loose-props";
import { Disclosure as BaseDisclosure } from "~/components/ui/disclosure";

type Props = ComponentProps<typeof BaseDisclosure>;

export const Disclosure = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseDisclosure {...cleaned} />;
};
