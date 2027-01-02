"use client";
/**
 * 设置页业务逻辑层（规范 17 §17.2 第②层）：LLM/偏好草稿播种+编辑、Ollama 探测启动、
 * ComfyUI 启动与状态刷新、保存与提示条。视图只消费返回的 controller，不碰 tRPC/fetch。
 */
import { useCallback } from "react";
/* 默认端口从 `~/lib/endpoints` 取（零依赖常量层）：它同时被设置页视图消费，
 * 而 `app-settings.ts` 顶层 import fs —— 走那条路会让设置页整页 500。 */
import { COMFYUI_DEFAULT_PORT } from "~/lib/endpoints";
import { useSettingsSave } from "./use-settings-page-save";
import { useSettingsLoadStatus } from "./use-settings-page-load-status";
import { useSettingsRemoteModels } from "./use-settings-page-remote-models";
import { useSettingsAppUpdate } from "./use-settings-page-app-update";
import { useSettingsPageResources } from "./use-settings-page-resources";
import { useSettingsDraftsCommit } from "./use-settings-page-commit";
import { useSettingsDrafts } from "./use-settings-page-drafts";
import { useSettingsPageUiState } from "./use-settings-page-ui";

/* 类型与共享叶子（`use-settings-page-types`）拆到独立文件,消费者 `from
 * "./use-settings-page"` 的路径**完全不变**（§12.18 复用优先）。 */
import type { SettingsPageController } from "./use-settings-page-types";

export * from "./use-settings-page-types";
export { sectionFromLocationHash } from "./use-settings-page-ui";

/** 设置页全部状态与动作 —— 见文件头注释的分层说明。 */
export function useSettingsPage(options?: {
  /** 跳转要求直接停驻的分区 id（一次性载荷，来自 `workspace:navigate`）。 */
  initialSection?: string | null | undefined;
  /** 目标分区落定后的回调：容器据此清空一次性载荷，避免下次进设置还落在它上面。 */
  onConsumeInitialSection?: (() => void) | undefined;
}): SettingsPageController {
  const {
    ackJumpSection,
    dismissFlash,
    flash,
    pendingJump,
    saving,
    section,
    setSaving,
    setSection,
    setTheme,
    showFlash,
    theme,
  } = useSettingsPageUiState(options);
  const {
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
  } = useSettingsDrafts();

  /* 应用自更新：检测 / 下载安装 / 重启的三个动作与其全部暂态沉在
   * `./use-settings-page-app-update` sub-hook 里；主 hook 只调一次、把
   * 返回值直接接进 controller 的 `appUpdate / checkAppUpdate /
   * installAppUpdate / relaunchApp` 四个字段。 */
  const {
    appUpdate,
    checkAppUpdate,
    confirmInstallWithoutRollback,
    dismissRollbackConfirmation,
    dismissRollbackWarning,
    installAppUpdate,
    relaunchApp,
  } = useSettingsAppUpdate();

  /* ComfyUI / Drizzle Studio 状态探测延后到首屏两份配置就绪后再发：
   * comfyStatus 在 ComfyUI 未运行时要对连续端口段做超时探测（秒级），
   * 同挂载触发会被 httpBatchLink 并进首屏同一批请求，而批量响应不分块
   * 流式返回 —— 首屏只需要的 get/configGet 会被迫等整批结束，页面
   * 多停在加载态数秒。 */
  const statusQueriesEnabled = !!settingsQ.data && !!llmQ.data;
  /* Ollama / ComfyUI 配置 / Drizzle Studio / 备份 / 外链打开：接线沉在
   * `./use-settings-page-resources`，主 hook 只消费返回字段。 */
  const { refetchComfyInstance, refetchComfyStorage, ...resourceFields } = useSettingsPageResources(
    { llmDraft, showFlash, statusQueriesEnabled },
  );

  /* ── 保存（沉在 sub-hook）──────────────────────────────────
   * LLM 落库（含远程模型的即时保存出口）、偏好落库，以及落库后连带重取的
   * 实例元数据（安装形态 + 桌面实例的六个存储目录）。注入的是两份草稿、保存
   * 指示器与反馈通道 —— 与 ComfyUI / DbStudio 的运行态无共享 state。 */
  const { dismissSaveError, persistLlmDraft, retrySave, saveError, saveLlm, savePrefs } =
    useSettingsSave({
      settingsDraft,
      llmDraft,
      llmApiKey,
      setSaving,
      setLlmApiKey,
      showFlash,
      saveSettingM: saveSetting,
      settingsQ,
      saveLlmCfgM: saveLlmCfg,
      llmQ,
      refetchComfyInstance,
      refetchComfyStorage,
    });

  /* 草稿的局部编辑（patch）与即时落库出口（commit）：两块都只依赖两份草稿与
   * 落库结果，拆到 `./use-settings-page-commit` 让主 hook 只做接线。 */
  const { commitLlm, commitPrefs, patchLlm, patchSettings } = useSettingsDraftsCommit({
    llmDraft,
    persistLlmDraft,
    savePrefs,
    setLlmDraft,
    setSettingsDraft,
    settingsDraft,
  });

  /* ── 远端模型管理 / 本地候选勾选 / 按任务温度（沉在 sub-hook）──────
   * 这一块只依赖「当前 llm 草稿 + 草稿编辑 + 即时落库出口」，与 ComfyUI /
   * DbStudio / Ollama 无任何共享 state。返回形状与原 controller 逐字段一致。 */
  const { toggleExtraModel, testModelUsage, queryUsageTask, setTaskTemperature } =
    useSettingsRemoteModels({
      llmDraft,
      persistLlmDraft,
      setLlmDraft,
      patchLlm,
    });

  /* 加载失败判定与补记日志（沉在 sub-hook；说明见其文件头）。 */
  const { queryFailed, isInitialLoad, errorText } = useSettingsLoadStatus();

  const retry = useCallback(() => {
    void settingsQ.refetch();
    void llmQ.refetch();
  }, [settingsQ, llmQ]);

  const isInitialLoadFinal = isInitialLoad && !queryFailed && !settingsQ.data && !llmQ.data;
  /* 既没在加载、也没失败，草稿却仍为空——正常状态机不可达。视图据此给
   * 可操作出口（重试 + 日志面板），不再渲染冻住用户的死胡同文案。 */
  const notReady = !drafts && !queryFailed && !isInitialLoad;
  const hasError = queryFailed && !drafts;
  /* 有草稿可用时，失败不再等价于「打不开」：界面照常渲染，只把原因放在一条
   * 非阻塞提示里。用户真正被冻住的场景（草稿也没有）仍走 hasError 全页降级。 */
  const serveState = queryFailed && drafts ? { errorText } : null;

  return {
    /* ComfyUI 默认端口（未配置端口时的兜底）。视图的 placeholder 与说明文案
     * 直接用它，避免把 8188 在文案里再写一遍（规范 §12.14：默认端口单点定义）。 */
    comfyDefaultPort: COMFYUI_DEFAULT_PORT,
    section,
    setSection,
    pendingJump,
    ackJumpSection,
    theme,
    setTheme,
    isInitialLoad: isInitialLoadFinal,
    hasError,
    notReady,
    errorText,
    retry,
    serveState,
    settingsCorruptNotice: settingsQ.data?.settingsCorruptNotice ?? null,
    drafts,
    patchLlm,
    patchSettings,
    commitLlm,
    commitPrefs,
    toggleExtraModel,
    testModelUsage,
    queryUsageTask,
    llmApiKey,
    setLlmApiKey,
    ...resourceFields,
    saving,
    saveError,
    retrySave,
    dismissSaveError,
    saveLlm,
    savePrefs,
    flash,
    dismissFlash,
    setTaskTemperature,
    appUpdate,
    checkAppUpdate,
    confirmInstallWithoutRollback,
    dismissRollbackConfirmation,
    dismissRollbackWarning,
    installAppUpdate,
    relaunchApp,
  };
}
