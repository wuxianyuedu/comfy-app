"use client";

/**
 * 设置页的配置查询与草稿播种（`use-settings-page` 的拆分件）：两份查询、草稿态、
 * 渲染期派生播种、读取失败兜底缓存。只搬不改，行为与拆分前逐行等价。
 */
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { splitExtraModels } from "~/lib/llm/types";
import { isRecord } from "~/lib/is-record";
import { useTRPC } from "~/trpc/react";

import type { LlmConfig, QueryLlmConfig, Settings } from "./use-settings-page-types";

/* 配置读取的兜底缓存：两份读（`setting.get` / `llm.configGet`）是服务端
 * 最脆弱的两跳，重启/编译/迁移的几秒里查询会失败。兜底值 = 最后一次成功读到的配置
 * （会话内 `lastGood` + sessionStorage 快照 `readSettingsCache`）。只放配置不放密钥类
 * 输入态；写失败（隐私模式/配额）静默忽略。 */
const SETTINGS_CACHE_KEY = "settingsPage.lastGoodConfig.v1";

function isSettingsCache(v: unknown): v is { llm?: QueryLlmConfig; settings?: Settings } {
  if (!isRecord(v)) {
    return false;
  }
  const llm: unknown = v["llm"];
  const settings: unknown = v["settings"];
  return (llm === undefined || isRecord(llm)) && (settings === undefined || isRecord(settings));
}

function readSettingsCache(): { llm?: QueryLlmConfig; settings?: Settings } {
  try {
    const raw = sessionStorage.getItem(SETTINGS_CACHE_KEY);
    if (raw === null || raw === "") {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    return isSettingsCache(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeSettingsCache(value: { llm?: QueryLlmConfig; settings?: Settings }): void {
  try {
    sessionStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(value));
  } catch {
    /* catch-ignore: 隐私模式 / 配额超限：放弃持久化，兜底退化为「仅本次会话有效」 */
  }
}

/** 把服务端下发的 LLM 配置拆成本地候选 / 远端独立模型两栏草稿。 */
function buildLlmDraft(config: QueryLlmConfig, apiKey: string | null): LlmConfig {
  const split = splitExtraModels(config.extraModels);
  return {
    ...config,
    apiKey,
    localCandidates: split.localNames.filter((n) => n !== config.model),
    extraModels: split.remoteEntries.filter((e) => e.name !== config.model),
    temperatureByTask: config.temperatureByTask ?? undefined,
  };
}

/** 渲染期「查询结果变化 / 草稿为空」时重新播种 LLM 草稿。 */
function useLlmDraftSeeding(
  llmConfig: QueryLlmConfig | null,
  llmDraft: LlmConfig | null,
  setLlmDraft: Dispatch<SetStateAction<LlmConfig | null>>,
): void {
  const [prevLlmConfig, setPrevLlmConfig] = useState(llmConfig);
  const llmChanged = llmConfig !== prevLlmConfig;
  if (llmChanged) {
    setPrevLlmConfig(llmConfig);
  }
  if (llmConfig && (llmChanged || !llmDraft)) {
    setLlmDraft(buildLlmDraft(llmConfig, null));
  }
}

/** 同上：设置草稿在数据变化或为空时重新播种。 */
function useSettingsDraftSeeding(
  settingsData: Settings | null,
  settingsDraft: Settings | null,
  setSettingsDraft: Dispatch<SetStateAction<Settings | null>>,
): void {
  const [prevSettingsData, setPrevSettingsData] = useState(settingsData);
  const settingsChanged = settingsData !== prevSettingsData;
  if (settingsChanged) {
    setPrevSettingsData(settingsData);
  }
  if (settingsData && (settingsChanged || !settingsDraft)) {
    setSettingsDraft(settingsData);
  }
}

/** 查询失败且草稿为空时用最后一次成功结果兜底播种。 */
function useLastGoodFallback({
  lastGood,
  llmDraft,
  llmIsError,
  setLlmDraft,
  setSettingsDraft,
  settingsDraft,
  settingsIsError,
}: {
  lastGood: { llm?: QueryLlmConfig; settings?: Settings };
  llmDraft: LlmConfig | null;
  llmIsError: boolean;
  setLlmDraft: Dispatch<SetStateAction<LlmConfig | null>>;
  setSettingsDraft: Dispatch<SetStateAction<Settings | null>>;
  settingsDraft: Settings | null;
  settingsIsError: boolean;
}): void {
  if (llmDraft === null && llmIsError && lastGood.llm) {
    const cached = lastGood.llm;
    setLlmDraft(buildLlmDraft(cached, cached.apiKey ?? null));
  }
  if (settingsDraft === null && settingsIsError && lastGood.settings) {
    setSettingsDraft(lastGood.settings);
  }
}

export function useSettingsDrafts() {
  const trpc = useTRPC();
  const [llmApiKey, setLlmApiKey] = useState("");
  const [llmDraft, setLlmDraft] = useState<LlmConfig | null>(null);
  const [settingsDraft, setSettingsDraft] = useState<Settings | null>(null);
  const settingsQ = useQuery(trpc.setting.get.queryOptions());
  const llmQ = useQuery(trpc.llm.configGet.queryOptions());
  /* 两份查询的「最后一次成功结果」，读取失败时兜底播种草稿，避免把
   * 「一次刷新失败」当成「整页不可用」。只在真的有过成功结果时生效——首次启动就失败
   * 仍走全页降级。状态而非 ref：播种与失败兜底都在渲染期读它。 */
  const [lastGood, setLastGood] = useState<{
    llm?: QueryLlmConfig;
    settings?: Settings;
  }>(() => (typeof globalThis === "undefined" ? {} : readSettingsCache()));
  const saveSetting = useMutation(trpc.setting.save.mutationOptions());
  const saveLlmCfg = useMutation(trpc.llm.configSave.mutationOptions());

  const llmConfig = llmQ.data?.config ?? null;
  if (llmConfig && lastGood.llm !== llmConfig) {
    setLastGood((prev) => ({ ...prev, llm: llmConfig }));
  }
  useLlmDraftSeeding(llmConfig, llmDraft, setLlmDraft);

  const settingsData = settingsQ.data?.settings ?? null;
  if (settingsData && lastGood.settings !== settingsData) {
    setLastGood((prev) => ({ ...prev, settings: settingsData }));
  }
  useSettingsDraftSeeding(settingsData, settingsDraft, setSettingsDraft);
  useLastGoodFallback({
    lastGood,
    llmDraft,
    llmIsError: llmQ.isError,
    setLlmDraft,
    settingsDraft,
    settingsIsError: settingsQ.isError,
    setSettingsDraft,
  });

  /* 快照写回 sessionStorage：跨整页刷新后仍能兜底；只在确有内容时写。 */
  useEffect(() => {
    if (lastGood.llm ?? lastGood.settings) {
      writeSettingsCache(lastGood);
    }
  }, [lastGood]);

  const drafts = llmDraft && settingsDraft ? { llm: llmDraft, settings: settingsDraft } : null;

  return {
    drafts,
    llmApiKey,
    llmDraft,
    llmQ,
    saveLlmCfg,
    saveSetting,
    setLlmApiKey,
    setLlmDraft,
    setSettingsDraft,
    settingsDraft,
    settingsQ,
  };
}
