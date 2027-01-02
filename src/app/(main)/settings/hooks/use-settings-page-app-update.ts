"use client";

/**
 * 设置页「应用自更新」分区 sub-hook：收口 Tauri updater 的暂态与三个动作（check / install / relaunch）。
 * 重入判据必须走 `useReentrancyLock`（§16.2.4.69）：同一事件循环里读 `busy` state 判不出并发（setState 异步落状态）。
 * 返回形状与主 hook 的 `appUpdate` 逐字段一致（§12.18 复用优先，拆包不动契约）。
 */
import { useCallback, useState, useSyncExternalStore } from "react";
import { useReentrancyLock } from "~/components/ui/use-reentrancy-lock";
import { isDesktopShell } from "~/lib/shell/desktop-shell-client";
import {
  checkAppUpdate as checkAppUpdateClient,
  clearAppUpdateRollbackWarning,
  downloadAndInstallUpdate,
  readAppUpdateRollbackWarning,
  relaunchApp as relaunchAppClient,
} from "~/lib/shell/app-update-client";

/** 自更新分区的完整视图态（原 `SettingsPageController["appUpdate"]` 内联形状）。 */
export type AppUpdateView = {
  /** 最近一次检测是否发现可用更新。 */
  available: boolean;
  /** 一次操作的进行态；idle 表示空闲。 */
  busy: "idle" | "checking" | "installing";
  /** 当前本地版本号（可用时从检测结果读取）。 */
  currentVersion: string | null;
  /** 是否在桌面壳内（决定「检测更新」是否可用）。 */
  inShell: boolean;
  /** 是否已安装更新、等待重启生效。 */
  installedPendingRestart: boolean;
  /** 最近一次检测/安装的可读结果或提示。 */
  message: string | null;
  /** 下载进度（bytes，total 可能为空），installing 时非空。 */
  progress: { downloaded: number; total?: number | undefined } | null;
  /** 无回滚点确认弹窗是否打开（回滚点准备失败，等待用户明确确认）。 */
  rollbackConfirmationOpen: boolean;
  /** 最近一次或上次启动遗留的无回滚点警告（null = 无警告）。 */
  rollbackWarning: string | null;
  /** 可用的远端版本号（available 时非空）。 */
  version: string | null;
};

export type UseSettingsAppUpdate = {
  appUpdate: AppUpdateView;
  checkAppUpdate: () => Promise<void>;
  /** 用户确认在无回滚点的情况下继续安装。 */
  confirmInstallWithoutRollback: () => Promise<void>;
  /** 关闭无回滚点确认弹窗（取消继续）。 */
  dismissRollbackConfirmation: () => void;
  /** 关闭并清除持久化的无回滚点警告。 */
  dismissRollbackWarning: () => void;
  installAppUpdate: () => Promise<void>;
  relaunchApp: () => Promise<void>;
};

/* 持久警告是 localStorage 里的一件小事：用 useSyncExternalStore 读客户端快照，
 * SSR 一律 null，避免 effect + setState（会被 react/set-state-in-effect 拦下）。 */
const subscribeNoop = () => () => undefined;
const serverRollbackWarning = (): string | null => null;

export function useSettingsAppUpdate(): UseSettingsAppUpdate {
  const [busy, setBusy] = useState<"idle" | "checking" | "installing">("idle");
  /* 检测 / 下载安装 / 重启共用一把锁：三者都要读同一份 busy 判据，分开锁会留
   * 「检测中点安装」「连点重启」并发发出去的窗口（读 busy 是同一次事件循环里判不出的）。 */
  const lock = useReentrancyLock();
  const [available, setAvailable] = useState(false);
  const [installedPendingRestart, setInstalledPendingRestart] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const [currentVersion, setCurrentVersion] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    downloaded: number;
    total?: number | undefined;
  } | null>(null);
  const [rollbackConfirmation, setRollbackConfirmation] = useState<string | null>(null);
  const [sessionWarning, setSessionWarning] = useState<string | null>(null);
  const [dismissedPersistedWarning, setDismissedPersistedWarning] = useState(false);
  const persistedWarning = useSyncExternalStore(
    subscribeNoop,
    readAppUpdateRollbackWarning,
    serverRollbackWarning,
  );
  const rollbackWarning = sessionWarning ?? (dismissedPersistedWarning ? null : persistedWarning);

  const checkAppUpdate = useCallback(async () => {
    /* 重入判据走唯一出口（规范 16 §16.2.4.69）：读 `busy` 是同一次事件循环里
     * 判不出的（`setBusy` 是异步落状态的）。 */
    if (!lock.tryEnter()) {
      return;
    }
    setBusy("checking");
    setMessage(null);
    setInstalledPendingRestart(false);
    const result = await checkAppUpdateClient();
    setBusy("idle");
    setAvailable(result.available);
    setVersion(result.update?.version ?? null);
    setCurrentVersion(result.currentVersion ?? null);
    setMessage(result.detail);
    lock.exit();
  }, [lock]);

  const runInstall = useCallback(
    async (allowWithoutRollback: boolean) => {
      if (!lock.tryEnter()) {
        return;
      }
      setBusy("installing");
      setMessage(null);
      setProgress({ downloaded: 0 });
      try {
        const result = await downloadAndInstallUpdate(
          (downloaded, total) => {
            setProgress({ downloaded, total });
          },
          allowWithoutRollback ? { allowWithoutRollback: true } : undefined,
        );
        const warning = result.rollbackWarning ?? null;
        if (warning !== null) {
          setSessionWarning(warning);
        }
        if (result.requiresRollbackConfirmation === true) {
          setRollbackConfirmation(warning ?? result.detail);
          setMessage(result.detail);
          return;
        }
        setRollbackConfirmation(null);
        if (result.ok && warning === null) {
          setSessionWarning(null);
          setDismissedPersistedWarning(true);
        }
        setInstalledPendingRestart(result.triggered);
        // 始终展示客户端返回的完整结果（包含无回滚点警告），不用固定文案覆盖。
        setMessage(result.detail);
      } finally {
        setBusy("idle");
        setProgress(null);
        lock.exit();
      }
    },
    [lock],
  );

  const installAppUpdate = useCallback(async () => {
    await runInstall(false);
  }, [runInstall]);

  const confirmInstallWithoutRollback = useCallback(async () => {
    setRollbackConfirmation(null);
    await runInstall(true);
  }, [runInstall]);

  const dismissRollbackConfirmation = useCallback(() => {
    setRollbackConfirmation(null);
  }, []);

  const dismissRollbackWarning = useCallback(() => {
    clearAppUpdateRollbackWarning();
    setSessionWarning(null);
    setDismissedPersistedWarning(true);
  }, []);

  const relaunchApp = useCallback(async () => {
    if (!lock.tryEnter()) {
      return;
    }
    try {
      const result = await relaunchAppClient();
      if (!result.ok) {
        setMessage(result.detail);
      }
    } finally {
      lock.exit();
    }
  }, [lock]);

  return {
    appUpdate: {
      inShell: isDesktopShell(),
      busy,
      available,
      installedPendingRestart,
      version,
      currentVersion,
      message,
      progress,
      rollbackConfirmationOpen: rollbackConfirmation !== null,
      rollbackWarning,
    },
    checkAppUpdate,
    confirmInstallWithoutRollback,
    dismissRollbackConfirmation,
    dismissRollbackWarning,
    installAppUpdate,
    relaunchApp,
  };
}
