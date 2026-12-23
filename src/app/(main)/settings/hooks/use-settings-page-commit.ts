"use client";

/**
 * 设置页草稿的局部编辑与即时落库出口（`use-settings-page` 的拆分件）。
 * `patchLlm` / `patchSettings` 只改草稿；`commitLlm` / `commitPrefs` 先改本地草稿再立即落库。
 */
import { useCallback, type Dispatch, type SetStateAction } from "react";

import type { LlmConfig, Settings } from "./use-settings-page-types";

type DraftsCommitInput = {
  llmDraft: LlmConfig | null;
  persistLlmDraft: (
    draft: LlmConfig,
    opts?: { silentOk?: boolean },
  ) => Promise<{ error?: string; ok: boolean }>;
  savePrefs: (override?: Settings | null) => Promise<{ error?: string; ok: boolean }>;
  setLlmDraft: Dispatch<SetStateAction<LlmConfig | null>>;
  setSettingsDraft: Dispatch<SetStateAction<Settings | null>>;
  settingsDraft: Settings | null;
};

export function useSettingsDraftsCommit(input: DraftsCommitInput) {
  const { llmDraft, persistLlmDraft, savePrefs, setLlmDraft, setSettingsDraft, settingsDraft } =
    input;

  /* ── 按任务温度 ─────────────────────────────────────────── */
  const patchLlm = useCallback(
    (patch: Partial<LlmConfig>) => {
      setLlmDraft((draft) => (draft ? { ...draft, ...patch } : draft));
    },
    [setLlmDraft],
  );

  const patchSettings = useCallback(
    (patch: Partial<Settings>) => {
      setSettingsDraft((draft) => (draft ? { ...draft, ...patch } : draft));
    },
    [setSettingsDraft],
  );

  /* 即时提交：算好下一份草稿 → 写本地 state → 立即落库（成功静默、仅报错）。
   * 与 `patchLlm`/`patchSettings`（只改草稿、等失焦/提交才存）互补：离散控件
   * （下拉 / 开关 / 单选）无「失焦」概念，直接走这里。next 显式传入落库出口，
   * 避免读到 stale 的草稿闭包。 */
  const commitLlm = useCallback(
    async (patch: Partial<LlmConfig>): Promise<{ error?: string; ok: boolean }> => {
      if (!llmDraft) {
        return { ok: false, error: "配置未就绪，请稍后重试" };
      }
      const next = { ...llmDraft, ...patch };
      setLlmDraft(next);
      return persistLlmDraft(next, { silentOk: true });
    },
    [llmDraft, setLlmDraft, persistLlmDraft],
  );

  const commitPrefs = useCallback(
    async (patch: Partial<Settings>): Promise<{ error?: string; ok: boolean }> => {
      if (!settingsDraft) {
        return { ok: false, error: "配置未就绪，请稍后重试" };
      }
      const next = { ...settingsDraft, ...patch };
      setSettingsDraft(next);
      return savePrefs(next);
    },
    [settingsDraft, setSettingsDraft, savePrefs],
  );

  return { commitLlm, commitPrefs, patchLlm, patchSettings };
}
