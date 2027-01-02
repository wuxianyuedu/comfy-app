"use client";

/**
 * 上一次恢复的两条告警：只成了一半（库换了、应用数据没换）与产物缺失 / 旧备份缺清单降级。
 * 从 `BackupSection.tsx` 拆出只为守住单文件行数上限。
 */
import type { LastRestore } from "../hooks/use-settings-page-backup";

/**
 * 上一次恢复**只成了一半**（数据库换好了、本机应用数据没换）的那条告警。
 * 结论是 `failed` + `databaseRestored`：不许只留一行启动日志 —— 恢复完再登记新的
 * 一份时这一条仍留着（它说的是已经发生的事，不是待办）；没走到这一档就什么都不渲染。
 */
export const PartialRestoreNotice = ({ lastRestore }: { lastRestore: LastRestore | null }) => {
  if (lastRestore?.databaseRestored !== true) {
    return null;
  }
  return (
    <div
      className="border-destructive/30 bg-destructive/10 mb-3 rounded-lg border px-3 py-2 text-xs leading-relaxed"
      role="alert"
    >
      <p className="text-danger-strong">
        上一次恢复（<code>{lastRestore.from}</code>）<strong>只完成了数据库那一半</strong>
        ：本机应用数据没有恢复 —— {lastRestore.appDataReason ?? "原因未记录"}。
      </p>
      <p className="text-ink-soft mt-1">
        恢复前的 <code>data/</code> 已另存为 <code>{lastRestore.appDataSafety ?? "退路目录"}</code>
        ，需要时可手工取回
        {lastRestore.safetyBackup ? `；数据库那一份的退路是 ${lastRestore.safetyBackup}` : ""}。
      </p>
    </div>
  );
};

/** 上一次恢复之后库里引用的产物有缺时的那一段提示。
 *
 *  恢复的结论落在启动链（`data/backups/last-restore.json`）—— 那时还没有界面，所以
 *  「记录都在、图没了」这件事只能在这里讲出来，而不是让用户翻历史页自己去发现。 */
export const LastRestoreAlert = ({ lastRestore }: { lastRestore: LastRestore | null }) => {
  const manifestWarning = lastRestore?.manifestWarning ?? "";
  if (
    lastRestore === null ||
    (lastRestore.missingArtifacts.length === 0 && manifestWarning === "")
  ) {
    return null;
  }
  const missing = lastRestore.missingArtifacts;
  return (
    <div
      className="border-warning/30 bg-warning/10 text-warning-strong mb-3 rounded-lg border px-3 py-2 text-xs"
      role="alert"
    >
      {manifestWarning === "" ? null : (
        <p className="text-danger-strong mb-1">
          上一次恢复（{lastRestore.from ?? "未知快照"}）：{manifestWarning}。
        </p>
      )}
      {missing.length === 0 ? null : (
        <>
          上一次恢复（{lastRestore.from ?? "未知快照"}）之后，库里引用的产物有{" "}
          <strong>{missing.length}</strong> 个在盘上缺失（备份没覆盖到 / 已被清理）：
          <code className="break-all">{missing.slice(0, 3).join("、")}</code>
          {missing.length > 3 ? " …" : ""}。请检查 <code className="text-ink/80">generated/</code>{" "}
          目录是否完整，再重新做一份备份。
        </>
      )}
    </div>
  );
};
