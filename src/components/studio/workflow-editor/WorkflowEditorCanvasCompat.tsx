"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/loose-props";
import { withoutUndefined } from "~/components/loose-props";
import { WorkflowEditorCanvas as BaseWorkflowEditorCanvas } from "./WorkflowEditorCanvas";

type Props = ComponentProps<typeof BaseWorkflowEditorCanvas>;

export const WorkflowEditorCanvas = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseWorkflowEditorCanvas {...cleaned} />;
};
