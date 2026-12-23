"use client";

import { useCallback, useState } from "react";
import { useLogPanel } from "./LogProvider";
import { useFlashState } from "~/components/ui/use-flash-state";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";

/**
 * 「复制全部」的成败反馈：成功亮一下按钮、失败原地换文案。
 * 文本要到点击那一刻才从 store 取，所以走出口的现算形态。
 */
export function useLogPanelCopyActions() {
  const copyAllRaw = useLogPanel((state) => state.copyAll);
  const copyOutcome = useFlashState(1500);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyAll = useCopyFeedback({
    onSuccess: () => {
      setCopyFailed(false);
      copyOutcome.flash();
    },
    onFailure: () => {
      setCopyFailed(true);
    },
  });
  const copyAllAction = useCallback(() => {
    copyAll(() => copyAllRaw());
  }, [copyAll, copyAllRaw]);
  return { copyAllAction, copyDone: copyOutcome.on, copyFailed };
}
