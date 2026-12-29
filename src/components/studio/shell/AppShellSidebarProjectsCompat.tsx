"use client";

import type { ComponentProps } from "react";

import type { LooseOptionalProps } from "~/components/ui/loose-props";
import { withoutUndefined } from "~/components/ui/loose-props";
import {
  SidebarProjectsGroup as BaseSidebarProjectsGroup,
  type SidebarProject,
} from "./AppShellSidebarProjects";

export type { SidebarProject };

type Props = ComponentProps<typeof BaseSidebarProjectsGroup>;

export const SidebarProjectsGroup = (props: LooseOptionalProps<Props>) => {
  const cleaned = withoutUndefined(props) as Props;
  return <BaseSidebarProjectsGroup {...cleaned} />;
};
