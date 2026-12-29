"use client";

import { useCallback, useState } from "react";

import { isRecord } from "~/lib/is-record";
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { nextId } from "~/lib/unique-id";
import type { ChatParameters } from "../model-test-config";

const CHAT_PRESETS_STORAGE_KEY = "comfyapp:model-test-chat-presets:v1";

export type ChatParameterPreset = {
  id: string;
  name: string;
  parameters: ChatParameters;
};

function isChatParameters(value: unknown): value is ChatParameters {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["maxTokens"] === "number" &&
    Number.isFinite(value["maxTokens"]) &&
    typeof value["systemPrompt"] === "string" &&
    typeof value["temperature"] === "number" &&
    Number.isFinite(value["temperature"]) &&
    typeof value["topP"] === "number" &&
    Number.isFinite(value["topP"])
  );
}

function parsePresets(raw: unknown): Array<ChatParameterPreset> {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((item) => {
    if (!isRecord(item) || typeof item["id"] !== "string" || typeof item["name"] !== "string") {
      return [];
    }
    if (!isChatParameters(item["parameters"])) {
      return [];
    }
    return [{ id: item["id"], name: item["name"], parameters: item["parameters"] }];
  });
}

/** 对话参数预设：复用 `browser-storage`，保存 / 应用 / 删除 / 恢复默认。 */
export function useModelTestChatPresets() {
  const [presets, setPresets] = useState<Array<ChatParameterPreset>>(() =>
    parsePresets(readStorageJson<unknown>(CHAT_PRESETS_STORAGE_KEY, [])),
  );
  const persist = useCallback((next: Array<ChatParameterPreset>) => {
    setPresets(next);
    writeStorageJson(CHAT_PRESETS_STORAGE_KEY, next);
  }, []);
  const savePreset = useCallback(
    (name: string, parameters: ChatParameters) => {
      const trimmed = name.trim();
      if (trimmed === "") {
        return;
      }
      persist([
        ...presets,
        { id: nextId("model-test-chat-preset-"), name: trimmed, parameters: { ...parameters } },
      ]);
    },
    [persist, presets],
  );
  const applyPreset = useCallback(
    (id: string): ChatParameters | null =>
      presets.find((preset) => preset.id === id)?.parameters ?? null,
    [presets],
  );
  const deletePreset = useCallback(
    (id: string) => {
      persist(presets.filter((preset) => preset.id !== id));
    },
    [persist, presets],
  );
  return { applyPreset, deletePreset, presets, savePreset };
}
