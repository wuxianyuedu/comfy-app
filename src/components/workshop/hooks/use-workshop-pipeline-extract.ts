"use client";

// #6444 拆件：工坊管线的**抽取会话 hook**（`useExtractSession`）与日志上限。
// 只依赖类型叶子与日志客户端，不碰管线控制器，方向单一。

import React from "react";
import { persistGenerationLogs } from "~/lib/workshop/generation-log-client";
import type { GenerationLogStage } from "~/lib/workshop/generation-log";
import type { ExtractLogEntry } from "~/lib/workshop/extraction-log";
import type { ExtractSession, ExtractSessionActions } from "./use-workshop-pipeline-types";

/** 结构化执行日志保留上限（P2：只追加不裁剪会随长流程无限增长）。 */
const EXTRACT_LOG_MAX_ENTRIES = 2000;

/** 创建一个收在 controller 的提取会话（state + 稳定动作）。
 *  在工坊控制器内调用两次（角色卡 / 分镜），动作经 useCallback 保持稳定，
 *  即使阶段组件卸载期间后台 async 仍能安全调用更新。 */
export function useExtractSession(
  defaultChannel: string,
  /** 传了环节名（character / storyboard）就把每条执行日志异步落盘到
   *  log/workshop/（fire-and-forget），刷新 / 重启后可在「历史」里回看。 */
  stage?: GenerationLogStage,
): [ExtractSession, ExtractSessionActions] {
  const [session, setSession] = React.useState<ExtractSession>(() => ({
    channelValue: defaultChannel,
    busy: false,
    status: "",
    progress: "",
    error: "",
    log: [],
  }));
  const patch = React.useCallback(
    (
      p:
        | Partial<Pick<ExtractSession, "channelValue" | "busy" | "status" | "progress" | "error">>
        | ((
            prev: ExtractSession,
          ) => Partial<
            Pick<ExtractSession, "channelValue" | "busy" | "status" | "progress" | "error">
          >),
    ) => {
      setSession((prev) => ({
        ...prev,
        ...(typeof p === "function" ? p(prev) : p),
      }));
    },
    [],
  );
  const appendProgress = React.useCallback((text: string) => {
    setSession((prev) => ({ ...prev, progress: prev.progress + text }));
  }, []);
  const appendLog = React.useCallback(
    (entry: ExtractLogEntry) => {
      /* 结构化日志只追加不裁剪会随长流程无限增长（P2）；保留最近一段即可。 */
      setSession((prev) => ({
        ...prev,
        log: [...prev.log, entry].slice(-EXTRACT_LOG_MAX_ENTRIES),
      }));
      if (stage) {
        persistGenerationLogs(stage, [entry]);
      }
    },
    [stage],
  );
  const setLog = React.useCallback((entries: Array<ExtractLogEntry>) => {
    setSession((prev) => ({ ...prev, log: entries }));
  }, []);
  return [session, { patch, appendProgress, appendLog, setLog }];
}

/** 工坊管线的接管方式（ISSUE #4765）：
 *  - **自治**（不传任何项）：独立 /workshop 路由用 —— 阶段游标由工坊自己管理，
 *    挂载时按 production.progress 恢复「上次做到哪」。
 *  - **受控**（传 `controlledTab`）：项目页内嵌用 —— 六阶段已是项目页左侧列表的
 *    六个分区，游标由外层驱动；这里只负责把阶段变化上报回去，不再自行改游标
 *   （用户点明「剧本」却被恢复逻辑拽去「视频」是越权）。 */
