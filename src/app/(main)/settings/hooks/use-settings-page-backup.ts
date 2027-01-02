"use client";

/**
 * 设置页「数据库备份/恢复」分区的 sub-hook：收口 backupList 查询 + create/restore 两 mutation（§12.18 对齐 db-studio 件）。
 * 「恢复」是两步：服务端只写待恢复标记，真正换文件在下次启动（`applyPendingRestoreAtBoot`）——运行期多个进程
 * 持有这个库，别人握着句柄时覆盖 `db.sqlite` 是不可逆数据事故；故产出有 `pending`，视图报「已登记，重启后生效」。
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { runAsyncAction } from "~/lib/async/async-action";
import { errorText } from "~/lib/error-message";
import { isUnknownArray } from "~/lib/is-record";
import { useTRPC } from "~/trpc/react";
import type { ActionReport } from "~/lib/async/async-action";

/** 一份可选备份（与服务端 `listBackupEntries` 的形状同源）。 */
export type BackupEntry = {
  /** 文件名里的时刻（毫秒）；形态认不出时 null。 */
  at: number | null;
  /** 服务端按快照键精确算出的「是否有配套应用数据」。 */
  hasAppData: boolean;
  name: string;
  /** 配套的应用数据备份目录名（无则 null），恢复时原样传给服务端。 */
  pairedAppDataDir: string | null;
  size: number;
};

/** 待恢复标记（写入后到下次启动之间一直有效）。 */
export type PendingRestore = {
  /** 同套的本机应用数据备份目录（#3732）；旧标记没有这一格。 */
  appDataDir: string | null;
  at: string | null;
  file: string;
};

/** 上一次恢复的读数（启动链落盘在 `data/backups/last-restore.json`）。
 *  同一份读数里两件事：`databaseRestored` = 库换好了、本机应用数据没换（界面要念出来），
 *  以及恢复后库里引用的产物缺了几个（「恢复完了」不等于「东西都在」）。 */
export type LastRestore = {
  /** 同套的本机应用数据备份目录名（这份恢复没带应用数据时 null）。 */
  appDataDir: string | null;
  /** 真的拷回了几份应用数据文件（没恢复这一半时 null）。 */
  appDataFiles: number | null;
  appDataNote: string;
  /** 应用数据那一半失败的原因（`status: "restored"` 时 null）。 */
  appDataReason: string | null;
  /** 应用数据退路目录名（恢复前的 `data/` 存在这儿）。 */
  appDataSafety: string | null;
  /** 旧备份没有清单时的降级提示（无法校验 / 恢复 CAS 素材）；正常快照为空串。 */
  manifestWarning?: string;
  artifactsNote: string;
  /** 库里引用的产物总数。 */
  artifactsRestored: number;
  at: string | null;
  /** 库已换好（`status: "failed"` 时靠它区分「只成了一半」与「什么都没成」）。 */
  databaseRestored: boolean;
  from: string | null;
  /** 恢复后库里引用的产物有多少在盘上缺失（备份没覆盖 / 被清理）。 */
  missingArtifacts: Array<string>;
  reason: string | null;
  safetyBackup: string | null;
  status: string;
};

/** 最近一次产物完整性体检读数（`last-artifacts-check.json`）。 */
export type LastArtifactsCheck = {
  at: string | null;
  missing: Array<string>;
  missingCount: number;
  reason: string | null;
  status: string;
  total: number;
};

/** 一套本机应用数据备份（目录名 + 文件数 + 字节；#3732）。 */
export type AppDataBackupSet = {
  at: number | null;
  bytes: number;
  files: number;
  name: string;
};

/** 最近一次启动恢复的结果（启动链持久化到 restore-result.json）。 */
export type LastRestoreResult = {
  appDataNote?: string;
  at: string | null;
  from: string | null;
  reason?: string;
  safetyBackup?: string | null;
  status: "restored" | "failed";
};

export type UseSettingsBackup = {
  /** 本机应用数据的备份套（与数据库备份按同刻配对；#3732）。 */
  appDataBackups: Array<AppDataBackupSet>;
  /** 主动校验产物完整性中。 */
  artifactsCheckBusy: boolean;
  backupBusy: boolean;
  /** 读取备份清单失败的原因（null = 没有失败）。 */
  backupListError: string | null;
  backups: Array<BackupEntry>;
  /** 取消待恢复登记（含清除损坏标记）。 */
  cancelRestore: () => Promise<void>;
  checkArtifactsNow: () => Promise<void>;
  createBackupNow: () => Promise<void>;
  /** 从用户指定的目录导入备份件（#3732）。 */
  importBusy: boolean;
  importFromDir: (dir: string) => Promise<void>;
  /** 最近一次产物完整性体检读数（没有记录时为 null）。 */
  lastArtifactsCheck: LastArtifactsCheck | null;
  /** 上一次恢复的读数（没有任何恢复记录时为 null）。 */
  lastRestore: LastRestore | null;
  /** 最近一次启动恢复的结果（失败原因回到界面）。 */
  lastRestoreResult: LastRestoreResult | null;
  /** 备份清单首次加载完成前为 true（视图据此避免把「还没读到」当「一份都没有」）。 */
  loading: boolean;
  pending: PendingRestore | null;
  /** 待恢复标记损坏时的可读原因（null = 标记正常或不存在）。 */
  pendingMarkerError: string | null;
  restoreBusy: boolean;
  restoreFrom: (name: string, appDataDir?: string | null) => Promise<void>;
  /** 重新读取备份清单。 */
  retryBackupList: () => void;
};

/** 备份结果里的 CAS 素材读数 → 提示条上的那句话（0 个按「空的原因」分档，绝不冒充完整备份）。 */
function casTextOf(result: {
  blobs?: {
    casEmpty?: { level: "info" | "warn"; text: string } | null;
    casIncluded?: boolean;
    copied: number;
    count: number;
    skipped: number;
  };
}): { level: "ok" | "err"; text: string } {
  if (result.blobs === undefined || result.blobs.casIncluded === false) {
    return { level: "ok", text: "本次不涉及共享存储根的 CAS 素材" };
  }
  const { count, copied, skipped, casEmpty } = result.blobs;
  if (count === 0) {
    const empty = casEmpty ?? null;
    return {
      level: empty?.level === "warn" ? "err" : "ok",
      text: `⚠ 这一份备份不含 CAS 素材（0 个）：${empty?.text ?? "存储根里没有 CAS 素材"}`,
    };
  }
  return {
    level: "ok",
    text: `已备份共享素材：${String(count)} 个 CAS 素材（复用 ${String(skipped)} / 复制 ${String(copied)}）`,
  };
}

/** 轮转后对象清理的读数 → 提示条上的那句话（被拒时按错误档报出原因）。 */
function cleanupTextOf(result: {
  cleanup?:
    | { freedBytes: number; kept: number; ok: true; removed: Array<string> }
    | { ok: false; reason: string };
}): { level: "ok" | "err"; text: string } | null {
  const cleanup = result.cleanup;
  if (cleanup === undefined) {
    return null;
  }
  if (!cleanup.ok) {
    return { level: "err", text: `备份对象清理被拒：${cleanup.reason}` };
  }
  if (cleanup.removed.length === 0) {
    return null;
  }
  return {
    level: "ok",
    text: `已清理未引用备份对象 ${String(cleanup.removed.length)} 个（释放 ${String(cleanup.freedBytes)} 字节）`,
  };
}

export function useSettingsBackup({
  statusQueriesEnabled,
  showFlash,
}: {
  /** 整页提示条通道，来自主 hook 的 useFlashLatch。 */
  showFlash: ActionReport;
  /** 首屏两份配置就绪前不发探测（同 dbStudio / comfyStatus 的口径）。 */
  statusQueriesEnabled: boolean;
}): UseSettingsBackup {
  const trpc = useTRPC();
  const listQ = useQuery(
    trpc.setting.backupList.queryOptions(undefined, {
      enabled: statusQueriesEnabled,
    }),
  );
  const createM = useMutation(trpc.setting.backupCreate.mutationOptions());
  const restoreM = useMutation(trpc.setting.backupRestore.mutationOptions());
  const cancelM = useMutation(trpc.setting.backupCancelRestore.mutationOptions());
  const importM = useMutation(trpc.setting.backupImportFromDir.mutationOptions());
  const checkM = useMutation(trpc.setting.backupArtifactsCheck.mutationOptions());
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [artifactsCheckBusy, setArtifactsCheckBusy] = useState(false);

  /* 备份失败是**可预期的一档**（磁盘满 / 库被独占），服务端因此返回
   * `{ ok: false, reason }` 而不是抛；这里把它翻成一句带原因的提示，而不是笼统的
   * 「备份失败」—— 人能据此动手（清磁盘 / 关掉占用的进程）。 */
  const createBackupNow = useCallback(async () => {
    setBackupBusy(true);
    try {
      const result = await createM.mutateAsync();
      await listQ.refetch();
      const appData = result.appData;
      if (result.ok) {
        /* 一条提示讲清三件事（数据库 / 本机应用数据 / CAS 素材份数）——
         * 提示条是单槽的，分两三次 showFlash 只有最后一句留在眼前。 */
        const cas = casTextOf(result);
        const cleanup = cleanupTextOf(result);
        const appNote = appData.ok ? `；本机应用数据 ${appData.name}` : "";
        const level = cas.level === "err" || cleanup?.level === "err" ? "err" : "ok";
        showFlash(
          level,
          `已备份数据库：${result.name}${appNote}；${cas.text}${cleanup === null ? "" : `；${cleanup.text}`}`,
        );
      } else {
        showFlash("err", `备份没能完成：${result.reason}`);
      }
      /* 本机应用数据的坏 JSON 告警：成功已并入上面那条，这里只补告警与失败。 */
      if (appData.ok) {
        const rawWarnings = "warnings" in appData ? appData.warnings : null;
        const warnings = isUnknownArray(rawWarnings) ? rawWarnings : [];
        if (warnings.length > 0) {
          showFlash("err", `归档的本机应用数据里有损坏的 JSON：${warnings.join("；")}`);
        }
      } else if (!("nothing" in appData)) {
        showFlash("err", `本机应用数据备份没能完成：${appData.reason}`);
      }
    } finally {
      setBackupBusy(false);
    }
  }, [createM, listQ, showFlash]);

  /* 从用户指定的目录导入备份件（#3732）：导入后进清单，恢复照常走两步制。 */
  const importFromDir = useCallback(
    async (dir: string) => {
      setImportBusy(true);
      try {
        await runAsyncAction(
          async () => {
            const result = await importM.mutateAsync({ dir });
            if (!result.ok) {
              throw new Error(result.reason);
            }
            return {
              ok: true as const,
              text: `已从目录导入 ${result.imported.length} 份备份件 —— 在下面的清单里选一份恢复`,
            };
          },
          { report: showFlash, failureText: "导入失败" },
        );
        await listQ.refetch();
      } finally {
        setImportBusy(false);
      }
    },
    [importM, listQ, showFlash],
  );

  const checkArtifactsNow = useCallback(async () => {
    setArtifactsCheckBusy(true);
    try {
      const result = await checkM.mutateAsync();
      await listQ.refetch();
      if (!result.ok) {
        showFlash("err", `产物体检没能完成：${result.reason}`);
        return;
      }
      if (result.missing.length === 0) {
        showFlash("ok", `产物体检完成：引用 ${result.total} 个，盘上都在`);
      } else {
        showFlash("err", `产物体检完成：引用 ${result.total} 个，缺失 ${result.missing.length} 个`);
      }
    } finally {
      setArtifactsCheckBusy(false);
    }
  }, [checkM, listQ, showFlash]);

  /* 恢复只写标记：**不断言「已恢复」**，说的是「已登记，重启后生效」——
   * 换文件还没发生（见文件头）。`appDataDir` 是同套的本机应用数据备份
   * （#3732）—— 恢复时随数据库一起覆盖回 `data/`。 */
  const restoreFrom = useCallback(
    async (name: string, appDataDir?: string | null) => {
      setRestoreBusy(true);
      try {
        await runAsyncAction(
          async () => {
            const result = await restoreM.mutateAsync({
              name,
              appDataDir: appDataDir ?? undefined,
            });
            if (!result.ok) {
              throw new Error(result.reason);
            }
            return {
              /* SAFETY: 类型断言已复核 */
              ok: true as const,
              text: `已登记恢复 ${name} —— **重启应用**后生效（当前进程还连着数据库，不能就地换文件）${
                result.warning === undefined ? "" : `。注意：${result.warning}`
              }`,
            };
          },
          { report: showFlash, failureText: "登记恢复失败" },
        );
        await listQ.refetch();
      } finally {
        setRestoreBusy(false);
      }
    },
    [restoreM, listQ, showFlash],
  );

  /* 取消恢复登记：删掉待恢复标记（也用于清除损坏的标记），下次启动不再恢复。 */
  const cancelRestore = useCallback(async () => {
    await runAsyncAction(
      async () => {
        const result = await cancelM.mutateAsync();
        if (!result.ok) {
          throw new Error(result.reason);
        }
        return {
          ok: true as const,
          text: "已取消恢复登记 —— 下次启动不会恢复任何备份",
        };
      },
      { report: showFlash, failureText: "取消恢复登记失败" },
    );
    await listQ.refetch();
  }, [cancelM, listQ, showFlash]);

  const backupListError = listQ.error === null ? null : errorText(listQ.error, "读取备份清单失败");
  const { refetch: refetchList } = listQ;
  const retryBackupList = useCallback(() => {
    void refetchList();
  }, [refetchList]);

  return {
    backups: listQ.data?.backups ?? [],
    appDataBackups: listQ.data?.appDataBackups ?? [],
    cancelRestore,
    lastRestoreResult: listQ.data?.lastRestoreResult ?? null,
    pending: listQ.data?.pending ?? null,
    lastArtifactsCheck: listQ.data?.lastArtifactsCheck ?? null,
    lastRestore: listQ.data?.lastRestore ?? null,
    pendingMarkerError: listQ.data?.pendingMarkerError ?? null,
    backupListError,
    retryBackupList,
    loading: listQ.isLoading,
    artifactsCheckBusy,
    backupBusy,
    restoreBusy,
    importBusy,
    checkArtifactsNow,
    createBackupNow,
    restoreFrom,
    importFromDir,
  };
}
