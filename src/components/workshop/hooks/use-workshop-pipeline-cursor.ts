"use client";

/**
 * 工坊主管线：阶段游标（自治 / 受控双模）。游标状态与「最新 setTab /
 * 接管方式」的 ref 镜像都收在这里 —— 主管线只消费；只跑一次的挂载回填 effect
 * 经 ref 读当次值，不把受控位拖进依赖数组。
 */
import React from "react";
import type { Tab } from "~/components/workshop/stage-config";

export type UseWorkshopPipelineOptions = {
  controlledTab?: Tab | undefined;
  onControlledTabChange?: ((tab: Tab) => void) | undefined;
  /** 项目页签所属项目 id；不传时由草稿状态 hook 回落到作用域 / 全局活跃项目。 */
  projectId?: string | undefined;
};

export function useWorkshopStageCursor(options: UseWorkshopPipelineOptions): {
  controlledTabRef: React.RefObject<Tab | undefined>;
  setTab: (next: Tab) => void;
  setTabRef: React.RefObject<(next: Tab) => void>;
  tab: Tab;
} {
  const { controlledTab, onControlledTabChange } = options;
  const [internalTab, setInternalTab] = React.useState<Tab>("script");
  /* 受控优先：外层给了游标就全听外层的；自治模式用内部状态。 */
  const tab = controlledTab ?? internalTab;
  const setTab = React.useCallback(
    (next: Tab) => {
      setInternalTab(next);
      onControlledTabChange?.(next);
    },
    [onControlledTabChange],
  );
  const setTabRef = React.useRef(setTab);
  const controlledTabRef = React.useRef(controlledTab);
  React.useEffect(() => {
    setTabRef.current = setTab;
    controlledTabRef.current = controlledTab;
  });
  return { controlledTabRef, setTab, setTabRef, tab };
}
