"use client";

// ── 测试模型 · 统一输入表单的值写入动作（从 useModelTest 拆出）────────────
// patchValue / patchValues / randomizePrompt / setInputFromFile 共用同一条
// 「清预填 → 写当前格会话 values」路径；抽出来让主 hook 保持在函数长度硬闸内。

import { useCallback } from "react";

import { runAsyncAction } from "~/lib/async-action";
import { readFileAsDataUrl } from "~/lib/file-io";

import { randomPromptFor, type ModelTestValues } from "../model-test-config";
import type { ModelTestSessionPatch } from "./use-model-test-session";

export function useModelTestFormActions(args: {
  activeKeyRef: { current: string };
  dropReprintPrefill: () => void;
  patchSession: (key: string, patch: ModelTestSessionPatch) => void;
  values: ModelTestValues;
}): {
  patchValue: (type: keyof ModelTestValues, value: string) => void;
  patchValues: (patch: Partial<ModelTestValues>) => void;
  randomizePrompt: () => void;
  setInputFromFile: (type: "first-frame" | "image", file: File) => Promise<void>;
} {
  const { activeKeyRef, dropReprintPrefill, patchSession, values } = args;
  const patchValue = useCallback(
    (type: keyof ModelTestValues, value: string) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, { values: { ...values, [type]: value } });
    },
    [activeKeyRef, dropReprintPrefill, patchSession, values],
  );

  /* 批量更新（尺寸下拉一次写回比例 / 百万像素 / 分辨率 / 倍数四个键）。 */
  const patchValues = useCallback(
    (patch: Partial<ModelTestValues>) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, { values: { ...values, ...patch } });
    },
    [activeKeyRef, dropReprintPrefill, patchSession, values],
  );

  /* 提示词随机按钮（ISSUE #3742）：从常用样本里随机填一条。 */
  const randomizePrompt = useCallback(() => {
    dropReprintPrefill();
    patchSession(activeKeyRef.current, { values: { ...values, prompt: randomPromptFor() } });
  }, [activeKeyRef, dropReprintPrefill, patchSession, values]);

  const setInputFromFile = useCallback(
    async (type: "first-frame" | "image", file: File) => {
      /* 失败反馈走 runAsyncAction（P27：try/catch + setError 的样板不手写）。 */
      await runAsyncAction(
        async () => {
          const dataUrl = await readFileAsDataUrl(file);
          dropReprintPrefill();
          patchSession(activeKeyRef.current, { values: { ...values, [type]: dataUrl } });
          return { ok: true as const };
        },
        {
          report: (k, text) => {
            if (k === "err") {
              patchSession(activeKeyRef.current, { error: text });
            }
          },
          failureText: "读取图片失败",
        },
      );
    },
    [activeKeyRef, dropReprintPrefill, patchSession, values],
  );
  return { patchValue, patchValues, randomizePrompt, setInputFromFile };
}
