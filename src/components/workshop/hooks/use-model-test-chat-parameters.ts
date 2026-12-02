"use client";

import { useCallback, type RefObject } from "react";

import { DEFAULT_CHAT_PARAMETERS, type ChatParameters } from "../model-test-config";
import type { ModelTestSession } from "./use-model-test-generate";
import { useModelTestChatPresets, type ChatParameterPreset } from "./use-model-test-chat-presets";

/** 当前对话参数与预设；与图片 / 视频工作流输入分开。 */
export function useModelTestChatParameters(args: {
  activeChatParameters: ChatParameters;
  activeKey: string;
  activeKeyRef: RefObject<string>;
  patchSession: (
    key: string,
    patch: Partial<ModelTestSession> | ((base: ModelTestSession) => Partial<ModelTestSession>),
  ) => void;
}): {
  applyChatPreset: (id: string) => void;
  chatParameters: ChatParameters;
  chatPresets: Array<ChatParameterPreset>;
  deleteChatPreset: (id: string) => void;
  patchChatParameter: <K extends keyof ChatParameters>(key: K, value: ChatParameters[K]) => void;
  resetChatParameters: () => void;
  saveChatPreset: (name: string) => void;
} {
  const { activeChatParameters, activeKey, activeKeyRef, patchSession } = args;
  const { applyPreset, deletePreset, presets, savePreset } = useModelTestChatPresets();
  const patchChatParameter = useCallback(
    <K extends keyof ChatParameters>(key: K, value: ChatParameters[K]) => {
      const sessionKey = activeKeyRef.current;
      patchSession(sessionKey, (base) => ({
        chatParameters: { ...base.chatParameters, [key]: value },
      }));
    },
    [activeKeyRef, patchSession],
  );
  const applyChatPreset = useCallback(
    (id: string) => {
      const preset = applyPreset(id);
      if (preset !== null) {
        patchSession(activeKey, { chatParameters: { ...preset } });
      }
    },
    [activeKey, applyPreset, patchSession],
  );
  const resetChatParameters = useCallback(() => {
    patchSession(activeKey, { chatParameters: { ...DEFAULT_CHAT_PARAMETERS } });
  }, [activeKey, patchSession]);
  const saveChatPreset = useCallback(
    (name: string) => {
      savePreset(name, activeChatParameters);
    },
    [activeChatParameters, savePreset],
  );
  return {
    applyChatPreset,
    chatParameters: activeChatParameters,
    chatPresets: presets,
    deleteChatPreset: deletePreset,
    patchChatParameter,
    resetChatParameters,
    saveChatPreset,
  };
}
