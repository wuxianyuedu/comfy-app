"use client";

// ── 测试模型 · 统一输入表单的值写入动作（从 useModelTest 拆出）────────────
// patchValue / patchValues / randomizePrompt / setInputFromFile 共用同一条
// 「清预填 → 写当前格会话 values」路径；抽出来让主 hook 保持在函数长度硬闸内。

import { useCallback } from "react";

import { runAsyncAction } from "~/lib/async/async-action";
import { readFileAsDataUrl } from "~/lib/file-io";

import { randomPromptFor, type ModelTestValues } from "../model-test-config";
import type { ModelTestSession } from "./model-test-session";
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
  const mergeValues = useCallback(
    (base: ModelTestSession, patch: Partial<ModelTestValues>): Partial<ModelTestSession> => ({
      values: {
        ...(Object.keys(base.values).length > 0 ? base.values : values),
        ...patch,
      },
    }),
    [values],
  );
  const patchValue = useCallback(
    (type: keyof ModelTestValues, value: string) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, (base) => mergeValues(base, { [type]: value }));
    },
    [activeKeyRef, dropReprintPrefill, mergeValues, patchSession],
  );

  /* 批量更新（尺寸下拉一次写回比例 / 百万像素 / 分辨率 / 倍数四个键）。 */
  const patchValues = useCallback(
    (patch: Partial<ModelTestValues>) => {
      dropReprintPrefill();
      patchSession(activeKeyRef.current, (base) => mergeValues(base, patch));
    },
    [activeKeyRef, dropReprintPrefill, mergeValues, patchSession],
  );

  /* 提示词随机按钮：从常用样本里随机填一条。 */
  const randomizePrompt = useCallback(() => {
    dropReprintPrefill();
    patchSession(activeKeyRef.current, (base) => mergeValues(base, { prompt: randomPromptFor() }));
  }, [activeKeyRef, dropReprintPrefill, mergeValues, patchSession]);

  const setInputFromFile = useCallback(
    async (type: "first-frame" | "image", file: File) => {
      const sessionKey = activeKeyRef.current;
      const fallbackValues = values;
      /* 失败反馈走 runAsyncAction（P27：try/catch + setError 的样板不手写）。 */
      await runAsyncAction(
        async () => {
          const dataUrl = await readFileAsDataUrl(file);
          dropReprintPrefill();
          patchSession(sessionKey, (base) => ({
            values: {
              ...(Object.keys(base.values).length > 0 ? base.values : fallbackValues),
              [type]: dataUrl,
            },
          }));
          return { ok: true as const };
        },
        {
          report: (k, text) => {
            if (k === "err") {
              patchSession(sessionKey, { error: text });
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
