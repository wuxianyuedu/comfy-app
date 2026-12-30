"use client";

// ── 测试模型 · 生成入口的每格同步闸门（从 use-model-test-generate 拆出）
// 忙碌位是 useState，同一事件循环里读不到刚写入的值，双击会跑两遍；每格一把
// 同步闸门，不同格互不拦，可同时测试多个模型。

import { useCallback } from "react";

import type { ReentrancyLock } from "~/components/ui/use-reentrancy-lock";

import type { ChatParameters, ModelTestValues } from "../model-test-config";
import { parseModelTestSessionKey } from "../model-test-config";
import type { ModelTestGenerateArgs } from "./use-model-test-generate-parts";

export function useModelTestGenerateGate(args: {
  lockFor: (key: string) => ReentrancyLock;
  patchSession: ModelTestGenerateArgs["patchSession"];
  runGenerate: (
    sessionKey: string,
    valuesOverride?: ModelTestValues,
    referenceImagesOverride?: Array<string>,
    chatParametersOverride?: ChatParameters,
  ) => Promise<void>;
}): {
  generate: (
    sessionKey: string,
    valuesOverride?: ModelTestValues,
    referenceImagesOverride?: Array<string>,
    chatParametersOverride?: ChatParameters,
  ) => Promise<void>;
} {
  const { lockFor, patchSession, runGenerate } = args;
  const generate = useCallback(
    async (
      sessionKey: string,
      valuesOverride?: ModelTestValues,
      referenceImagesOverride?: Array<string>,
      chatParametersOverride?: ChatParameters,
    ) => {
      if (parseModelTestSessionKey(sessionKey) === null) {
        return;
      }
      const lock = lockFor(sessionKey);
      if (!lock.tryEnter()) {
        return;
      }
      try {
        patchSession(sessionKey, { generating: true, generatingSince: Date.now() });
        await runGenerate(
          sessionKey,
          valuesOverride,
          referenceImagesOverride,
          chatParametersOverride,
        );
      } finally {
        patchSession(sessionKey, { generating: false, generatingSince: null });
        lock.exit();
      }
    },
    [lockFor, patchSession, runGenerate],
  );
  return { generate };
}
