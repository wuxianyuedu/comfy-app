"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/ui/loose-props";
import { withoutUndefined } from "~/components/ui/loose-props";
import { WorkflowParamCard as BaseWorkflowParamCard } from "./WorkflowParamCard";

type Props = ComponentProps<typeof BaseWorkflowParamCard>;

export const WorkflowParamCard = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseWorkflowParamCard {...cleaned} />;
};
