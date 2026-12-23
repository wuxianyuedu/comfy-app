"use client";

/**
 * 工坊主管线的界面动作（`use-workshop-pipeline` 的拆分件）：剧本编辑器开关、
 * 视图页签广播、提示条、取消本机任务。全部只是既有 setState / 广播的薄封装。
 */
import React from "react";
import { emitAppEvent } from "~/lib/app-events";
import { cancelLocalTask } from "~/lib/workshop/generation-client";
import { errorMessage } from "~/lib/error-message";
import type { ApiChannelsView } from "~/lib/workshop/api-channel-shared";
import type { ProjectMeta, Shot } from "~/lib/workshop/types";

type WorkshopPipelineActionsInput = {
  scriptMarkdown: string;
  setApiChannels: (channels: ApiChannelsView | null) => void;
  setMeta: React.Dispatch<React.SetStateAction<ProjectMeta>>;
  setNotice: (message: string | null) => void;
  setRendered: (value: boolean) => void;
};

export function useWorkshopPipelineActions(input: WorkshopPipelineActionsInput) {
  const { scriptMarkdown, setApiChannels, setMeta, setNotice, setRendered } = input;
  const [isScriptEditorOpen, setIsScriptEditorOpen] = React.useState(false);

  const openScriptEditor = React.useCallback(() => {
    setIsScriptEditorOpen(true);
  }, []);
  const closeScriptEditor = React.useCallback(() => {
    setIsScriptEditorOpen(false);
  }, []);
  const saveScriptEditor = React.useCallback(() => {
    setMeta((prev) => ({ ...prev, scriptMarkdown }));
    setIsScriptEditorOpen(false);
  }, [scriptMarkdown, setMeta]);

  /* 切到全局的「模型适配」视图页签。走 `workspace:navigate` 这条已收口的广播
     （与 `WorkshopAside` 的「在资源库中打开」同一条、同一份载荷类型），不在这里
     穿两层 props 去够 workspace 的 `navigateTo`。 */
  const openModelAdapters = React.useCallback(() => {
    emitAppEvent("workspace:navigate", { view: "model-adapters" });
  }, []);

  /* 阶段⑥「去成片合成 MP4」出口：复用上一条广播，view 换成 "film"。 */
  const goToFilm = React.useCallback(() => {
    emitAppEvent("workspace:navigate", { view: "film" });
  }, []);

  const handleApiChannelsSaved = React.useCallback(
    (channels: ApiChannelsView) => {
      setApiChannels(channels);
    },
    [setApiChannels],
  );

  const dismissNotice = React.useCallback(() => {
    setNotice(null);
  }, [setNotice]);
  const showNotice = React.useCallback(
    (message: string) => {
      setNotice(message);
    },
    [setNotice],
  );
  const markRendered = React.useCallback(() => {
    setRendered(true);
  }, [setRendered]);

  /** 取消一个进行中的本机任务（生图 / 视频通用）。真正把界面收尾的是观察
   *  循环：task.cancel 把任务置 CANCELLED，SSE 的终态帧随后落定 —— 状态回
   *  failed、提示「已取消，可重新生成」。这里只负责发起取消并把失败原因
   *  说清（任务可能恰好已结束）。 */
  const cancelShotTask = React.useCallback(
    async (shot: Shot, target: "image" | "video") => {
      const taskId = target === "video" ? shot.clipTaskId : shot.taskId;
      if (taskId === undefined || taskId === "") {
        setNotice("该任务无法取消（非本机任务，或已经结束）");
        return;
      }
      try {
        await cancelLocalTask(taskId);
        setNotice("已发送取消请求，正在等待任务停止…");
      } catch (error: unknown) {
        /* catch-ignore: 失败原因已通过 setNotice 展示给用户，不重抛 */
        setNotice(errorMessage(error, "取消失败（任务可能已经结束）"));
      }
    },
    [setNotice],
  );

  return {
    cancelShotTask,
    closeScriptEditor,
    dismissNotice,
    goToFilm,
    handleApiChannelsSaved,
    isScriptEditorOpen,
    markRendered,
    openModelAdapters,
    openScriptEditor,
    saveScriptEditor,
    showNotice,
  };
}
