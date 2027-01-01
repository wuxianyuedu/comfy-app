"use client";

/**
 * 设置页的资源类 sub-hook 接线（`use-settings-page` 的拆分件）：Ollama 探测、
 * ComfyUI 配置侧只读派生、Drizzle Studio、数据库备份与外链打开动作。
 * 主 hook 只做组合与 controller 组装。
 */
import { useCallback } from "react";
import { useMutation } from "@tanstack/react-query";
import { useExternalAction } from "~/components/ui/use-external-action";
import { useTRPC } from "~/trpc/react";

import { useSettingsComfy } from "./use-settings-page-comfy";
import { useSettingsBackup } from "./use-settings-page-backup";
import { useSettingsDbStudio } from "./use-settings-page-db-studio";
import { useSettingsOllama } from "./use-settings-page-ollama";
import type { LlmConfig } from "./use-settings-page-types";

type SettingsPageResourcesInput = {
  llmDraft: LlmConfig | null;
  showFlash: (kind: "ok" | "err", text: string) => void;
  statusQueriesEnabled: boolean;
};

export function useSettingsPageResources(input: SettingsPageResourcesInput) {
  const { llmDraft, showFlash, statusQueriesEnabled } = input;
  const trpc = useTRPC();
  const openExternalM = useMutation(trpc.setting.openExternal.mutationOptions());

  /* ── Ollama 探测 / 拉起 / 关闭 / 运行时日志（沉在 sub-hook）────────
   * baseUrl 与 provider 从 llmDraft 里取出传入；sub-hook 不碰草稿的编辑与
   * 持久化——那是主 hook 的边界。status / models / starting / stopping / log
   * 与两个动作（startOllama / stopOllama）逐字段展开到 controller。 */
  const ollama = useSettingsOllama({
    llmBaseUrl: llmDraft?.baseUrl ?? "",
    providerIsLocal: llmDraft?.provider === "local",
    showFlash,
  });

  /* ── ComfyUI 配置侧的两份只读派生（沉在 sub-hook）────────────────
   * 这一分区**只剩配置**：安装形态（路径配没配、桌面版还是
   * 便携版）与桌面实例的六个存储目录。运行态、启动 / 关闭 / 打开与启动日志
   * 整块搬去了侧栏「ComfyUI」页（`~/components/studio/comfyui`）——两件事各有
   * 自己的屏之后，改路径的人不必等秒级探测、看日志的人不必滚过一屏输入框。 */
  const comfy = useSettingsComfy({ statusQueriesEnabled });

  /* ── Drizzle Studio：状态查询 + 启动 / 关闭 / 打开 + 运行时日志 ──
   * 状态与动作沉在 sub-hook；enabled 门控与 comfyStatus 同口径（首屏两份配置
   * 就绪前不发探测）。返回形状逐字段展开到 controller。 */
  const dbStudio = useSettingsDbStudio({ statusQueriesEnabled, showFlash });

  /* ── 数据库备份 / 恢复：清单 + 手动备份 + 登记恢复 ──
   * 与 Drizzle Studio 同一门控；「恢复」是两步（写标记 → 下次启动换文件），
   * 所以产出里有一个 `pending` 供视图说清「重启后生效」。 */
  const backup = useSettingsBackup({ statusQueriesEnabled, showFlash });

  /** 用系统默认浏览器打开生成的远程资源（视频 / 公网图片等）。
   *  桌面壳内 target=_blank 外链打不开，统一走服务端 openExternal。 */
  const openExternalAction = useExternalAction({
    target: "browser",
    report: showFlash,
  });
  const openExternalUrl = useCallback(
    async (url: string) => {
      await openExternalAction.runWithTarget(url, (target) =>
        openExternalM.mutateAsync({ url: target }),
      );
    },
    [openExternalAction, openExternalM],
  );

  return {
    ...ollama,
    comfyInstance: comfy.comfyInstance,
    comfyStorage: comfy.comfyStorage,
    refetchComfyInstance: comfy.refetchComfyInstance,
    refetchComfyStorage: comfy.refetchComfyStorage,
    ...dbStudio,
    backups: backup.backups,
    appDataBackups: backup.appDataBackups,
    cancelRestore: backup.cancelRestore,
    lastRestoreResult: backup.lastRestoreResult,
    pendingRestore: backup.pending,
    lastArtifactsCheck: backup.lastArtifactsCheck,
    pendingMarkerError: backup.pendingMarkerError,
    lastRestore: backup.lastRestore,
    backupListLoading: backup.loading,
    backupListError: backup.backupListError,
    retryBackupList: backup.retryBackupList,
    artifactsCheckBusy: backup.artifactsCheckBusy,
    backupBusy: backup.backupBusy,
    restoreBusy: backup.restoreBusy,
    importBusy: backup.importBusy,
    checkArtifactsNow: backup.checkArtifactsNow,
    createBackupNow: backup.createBackupNow,
    restoreFrom: backup.restoreFrom,
    importFromDir: backup.importFromDir,
    openExternalUrl,
  };
}
