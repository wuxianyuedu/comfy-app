"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/loose-props";
import { withoutUndefined } from "~/components/loose-props";
import { WidgetInputRow as BaseWidgetInputRow } from "./WidgetInputRow";

type Props = ComponentProps<typeof BaseWidgetInputRow>;

export const WidgetInputRow = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined<Props>(props);
  return <BaseWidgetInputRow {...cleaned} />;
};
