"use client";

/**
 * 工作区「把资产参数预填送进测试模型」的跨视图通道：`WorkspaceViewStack` 在栈顶
 * 提供工作区已有的 `onReprintToModelTest`，资产库经 `useModelTestRetryPrefill`
 * 取用。避免每个视图分支再手工透传一笔回调。
 */
import { createContext, useContext, type ReactNode } from "react";

import type { ModelTestRetryPayload } from "./history/model-test-retry-payload";

type ModelTestRetryHandler = (payload: ModelTestRetryPayload) => void;

const ModelTestRetryContext = createContext<ModelTestRetryHandler | null>(null);

export const ModelTestRetryProvider = ({
  children,
  onRetry,
}: {
  children: ReactNode;
  onRetry: ModelTestRetryHandler;
}) => {
  return (
    <ModelTestRetryContext.Provider value={onRetry}>{children}</ModelTestRetryContext.Provider>
  );
};

export function useModelTestRetryPrefill(): ModelTestRetryHandler | null {
  return useContext(ModelTestRetryContext);
}
