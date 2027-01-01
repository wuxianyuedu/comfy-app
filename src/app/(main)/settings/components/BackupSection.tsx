"use client";

/**
 * 数据库备份 / 恢复分区（规范 17 §17.2 第③层）。
 * 「选哪一份」用 `pendingRestore` 现推，不另开本地 state —— 服务端已是持有者，
 * 视图再记一遍会出现「登记了 A、界面高亮 B」。
 */

import { useEffect, useRef, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { displayValue } from "~/lib/display-value";
import { fmtBytes } from "~/lib/format-bytes";
import { formatLocalStamp } from "~/lib/time-format";

import { StatusButton } from "~/components/ui/service-status-row";
import type { BackupEntry, LastRestore } from "../hooks/use-settings-page-backup";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";

/** 一份备份的展示行：名字（= 认人用的那个标识）+ 时刻 + 大小。 */
const BackupRow = ({
  entry,
  pending,
  disabled,
  onRestore,
  hasAppData,
}: {
  disabled: boolean;
  entry: BackupEntry;
  /** 同刻有一套本机应用数据备份（#3732）：恢复时会随数据库一起覆盖回 data/。 */
  hasAppData: boolean;
  onRestore: (name: string) => void;
  pending: boolean;
}) => {
  const size = fmtBytes(entry.size);
  return (
    <div className={`${SETTINGS_ROW_CLASS} flex items-center gap-3`}>
      <TruncatedText className="text-ink/80 min-w-0 flex-1 truncate font-mono text-xs">
        {entry.name}
      </TruncatedText>
      <span className="text-ink-muted shrink-0 text-xs">
        {/* 缺值占位符走 `~/lib/display-value`（规范 16 §16.2.3 的 P8）：
            名字形态认不出时刻时 `at` 是 null —— 那与「读到了 0 时刻」是两件事，
            这个出口已经把这条判据收在一处。 */}
        {entry.at === null ? displayValue(null) : formatLocalStamp(entry.at)}
        {size === null ? "" : ` · ${size}`}
        {hasAppData ? " · 含应用数据" : ""}
      </span>
      {pending ? (
        <Badge tone="warning">已登记</Badge>
      ) : (
        <Button
          className="shrink-0 rounded text-xs"
          disabled={disabled}
          onClick={() => {
            onRestore(entry.name);
          }}
          size="xs"
          variant="outline"
        >
          用这一份恢复
        </Button>
      )}
    </div>
  );
};

/** 待恢复登记 / 上次启动恢复结果 / 损坏标记那一组状态提示。 */
const RestoreNotices = ({ c }: { c: ReadySettingsPageController }) => {
  const busy = c.restoreBusy || c.backupBusy || c.importBusy;
  return (
    <>
      {c.pendingMarkerError && (
        <div
          className="bg-destructive/10 text-danger-strong mb-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
          role="alert"
        >
          <span className="min-w-0 flex-1">
            待恢复标记损坏：{c.pendingMarkerError}。清除后本次启动不会恢复任何备份。
          </span>
          <Button
            disabled={busy}
            onClick={() => {
              void c.cancelRestore();
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            清除损坏标记
          </Button>
        </div>
      )}

      {c.lastRestoreResult?.status === "failed" && (
        <div
          className="bg-destructive/10 text-danger-strong mb-3 rounded-lg px-3 py-2 text-xs"
          role="alert"
        >
          <p className="mb-1">
            上次启动恢复失败（{c.lastRestoreResult.from ?? "未知备份"}）：
            {c.lastRestoreResult.reason ?? "原因未知"}
          </p>
          <p>标记仍保留，下次启动会再试一次；不打算恢复可点下方「取消恢复登记」清除它。</p>
        </div>
      )}

      {c.lastRestoreResult?.status === "restored" && c.pendingRestore === null && (
        <div
          aria-live="polite"
          className="border-success/30 bg-success/10 text-success-strong mb-3 rounded-lg border px-3 py-2 text-xs"
        >
          上次启动已从 <code>{c.lastRestoreResult.from ?? "备份"}</code> 恢复。
          {c.lastRestoreResult.appDataNote ? ` ${c.lastRestoreResult.appDataNote}` : ""}
        </div>
      )}

      {c.pendingRestore && (
        <div className="border-warning/30 bg-warning/10 text-warning-strong mb-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <span className="min-w-0 flex-1">
            已登记从 <code>{c.pendingRestore.file}</code> 恢复
            {c.pendingRestore.appDataDir ? "（含本机应用数据）" : ""} ——{" "}
            <strong>关闭并重新启动应用后生效</strong>。
          </span>
          <Button
            disabled={busy}
            onClick={() => {
              void c.cancelRestore();
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            取消恢复登记
          </Button>
        </div>
      )}
    </>
  );
};

/** 最近一次产物体检读数 + 主动校验入口。 */
const ArtifactsCheckBlock = ({ c }: { c: ReadySettingsPageController }) => {
  const report = c.lastArtifactsCheck;
  const tone =
    report && (report.missingCount > 0 || report.status === "failed")
      ? "border-warning/30 bg-warning/10 text-warning-strong"
      : "border-border-subtle bg-canvas text-ink-soft";
  return (
    <div className="mb-3 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={c.artifactsCheckBusy}
          onClick={() => {
            c.checkArtifactsNow().catch(() => undefined);
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          {c.artifactsCheckBusy ? "校验中…" : "校验产物"}
        </Button>
        <span className="text-ink-soft text-xs">
          扫描库里引用的产物在盘上是否缺失（只读，不改文件）。
        </span>
      </div>
      {report ? (
        <div className={`rounded-lg border px-3 py-2 text-xs ${tone}`} role="status">
          {report.status === "failed"
            ? `最近一次产物体检失败：${report.reason ?? "未知原因"}`
            : report.missingCount === 0
              ? `最近一次产物体检（${report.at ?? "未知时间"}）：引用 ${report.total} 个，盘上都在。`
              : `最近一次产物体检（${report.at ?? "未知时间"}）：引用 ${report.total} 个，缺失 ${report.missingCount} 个：${report.missing.slice(0, 3).join("、")}${report.missing.length > 3 ? "…" : ""}`}
        </div>
      ) : null}
    </div>
  );
};

/** 上一次恢复之后库里引用的产物有缺时的那一段提示。
 *
 *  恢复的结论落在启动链（`data/backups/last-restore.json`）—— 那时还没有界面，所以
 *  「记录都在、图没了」这件事只能在这里讲出来，而不是让用户翻历史页自己去发现。 */
const LastRestoreAlert = ({ lastRestore }: { lastRestore: LastRestore | null }) => {
  if (lastRestore === null || lastRestore.missingArtifacts.length === 0) {
    return null;
  }
  const missing = lastRestore.missingArtifacts;
  return (
    <div
      className="border-warning/30 bg-warning/10 text-warning-strong mb-3 rounded-lg border px-3 py-2 text-xs"
      role="alert"
    >
      上一次恢复（{lastRestore.from ?? "未知快照"}）之后，库里引用的产物有{" "}
      <strong>{missing.length}</strong> 个在盘上缺失（备份没覆盖到 / 已被清理）：
      <code className="break-all">{missing.slice(0, 3).join("、")}</code>
      {missing.length > 3 ? " …" : ""}。请检查 <code className="text-ink/80">generated/</code>{" "}
      目录是否完整，再重新做一份备份。
    </div>
  );
};

/** 「创建备份」那一卡：备份覆盖范围与自动备份的时机都写在这儿。
 *
 *  文案与实现同批改（覆盖边界变了就得改这一句）—— 用户按这一屏理解
 *  「这份备份里到底有什么」，说小一半比不说更糟。 */
const CreateBackupCard = ({ c }: { c: ReadySettingsPageController }) => (
  <SettingsCard title="创建备份">
    {/* 段内正文一律 `text-xs`：`text-sm` 是**表单标签与控件值**那一档，
        正文段落用它会让一屏里的两档字（14px 正文 / 14px 标签）分不开，
        说明文字反而比它解释的控件更抢眼。卡片标题 → 标签 → 正文 →
        元信息，四档依次是 section / 标签 / 12px / 2xs（§3.10 的字阶表）。 */}
    <p className="text-ink-soft mb-3 text-xs leading-relaxed">
      备份走 SQLite 的 <code className="text-ink/80">VACUUM INTO</code>
      —— 一条语句拿到一份一致性的
      <strong className="text-ink/80">单文件</strong>
      快照，不停应用、不带 <code className="text-ink/80">-wal</code> /{" "}
      <code className="text-ink/80">-shm</code>。备份落在{" "}
      <code className="text-ink/80">&lt;应用根&gt;/data/backups/</code>
      ，只保留
      <strong className="text-ink/80">最近 3 份</strong>
      。本机应用数据（设置 / 模式契约 / 密钥等）随同一刻备份。
    </p>
    <p className="text-ink-soft mb-3 text-xs leading-relaxed">
      这一份<strong className="text-ink/80">覆盖</strong>：数据库、本机应用数据、 资产库 CAS
      对象，以及
      <code className="text-ink/80">generated/</code> 下的任务产物 / 成片 /
      素材（按内容哈希进同一个共享对象库，清单里记「相对路径 + 哈希 +
      大小」）。恢复时按清单把这些文件写回存储根，已存在且哈希一致的跳过。
    </p>
    <p className="text-ink-soft mb-3 text-xs leading-relaxed">
      自动备份会在<strong className="text-ink/80">会改库的同步/迁移之前</strong>
      发生：设置页“立即同步”（<code className="text-ink/80">--force</code>）、{" "}
      <code className="text-ink/80">pnpm db:push</code> 应用待执行的 schema 变更、{" "}
      <code className="text-ink/80">pnpm db:migrate</code> 应用迁移时，都会先留一份快照。
      日常启动的安全同步不自动备份。
    </p>
    <div className="flex items-center gap-3">
      <StatusButton
        disabled={c.backupBusy || c.restoreBusy || c.importBusy}
        onClick={() => {
          void c.createBackupNow();
        }}
        variant="primary-solid"
      >
        {c.backupBusy ? "备份中…" : "立即备份"}
      </StatusButton>
      <span className="text-ink-soft text-xs">
        备份失败会说明原因（磁盘满 / 库被别的进程独占），不会静默跳过。
      </span>
    </div>
  </SettingsCard>
);

/** 「从指定目录导入」那一卡：另一台机器 / 移动盘上的备份拷回 `data/backups/`。
 *
 *  路径输入是这一卡自己的本地态 —— 它不参与恢复登记，也不该让主分区多背一格 state
 *  （主分区已超 200 行目标值，按职责拆出去才收得回来）。 */
const ImportBackupCard = ({ c }: { c: ReadySettingsPageController }) => {
  const [importDir, setImportDir] = useState("");
  return (
    <SettingsCard title="从指定目录导入">
      <p className="text-ink-soft mb-3 text-xs leading-relaxed">
        把另一台机器 / 移动盘上的备份拷回来：填一个目录路径，里面认得出
        <code className="text-ink/80">db-backup-*.sqlite</code> 与{" "}
        <code className="text-ink/80">app-data-backup-*/</code>
        就会导入到备份清单；同名不覆盖。
      </p>
      <div className="flex items-center gap-2">
        {/* 走 `ui/input` 基元：焦点与错误态由基元统一，不再手写不生效的焦点环。 */}
        <Input
          aria-label="备份目录路径"
          className="min-w-0 flex-1"
          onChange={(event) => {
            setImportDir(event.target.value);
          }}
          placeholder="例如 D:\comfy-backups 或 \\\\NAS\\backup\\comfy"
          value={importDir}
        />
        <Button
          disabled={c.importBusy || importDir.trim() === ""}
          onClick={() => {
            void c.importFromDir(importDir.trim());
          }}
          variant="primary-solid"
        >
          {c.importBusy ? "导入中…" : "导入"}
        </Button>
      </div>
    </SettingsCard>
  );
};

export const BackupSection = ({ c }: { c: ReadySettingsPageController }) => {
  /* 「接下来要不要重启」的本地确认态：换文件还没发生，按钮点下去之后要有一句
   * 明确的话让人知道**下一步做什么**，而不是弹个 toast 就完事。 */
  const [confirming, setConfirming] = useState<{
    appDataDir: string | null;
    name: string;
  } | null>(null);
  const confirmButtonRef = useRef<HTMLButtonElement | null>(null);
  /* 确认区插在被点的行下方；点完立即把焦点送过去，键盘用户不必重走整张清单。 */
  useEffect(() => {
    if (confirming !== null) {
      confirmButtonRef.current?.focus();
    }
  }, [confirming]);
  return (
    <>
      <CreateBackupCard c={c} />

      <SettingsCard title="恢复备份">
        <p className="text-ink-soft mb-3 text-xs leading-relaxed">
          恢复<strong className="text-ink/80">分两步</strong>
          ：点按钮只是登记一份待恢复的备份，
          <strong className="text-ink/80">真正换文件发生在下次启动</strong>
          （那时应用没在跑）。运行期有多个进程同时持有这个库，就地覆盖{" "}
          <code className="text-ink/80">db.sqlite</code> 等于在别人握着句柄时换掉文件。
        </p>
        <p className="text-ink-soft mb-3 text-xs leading-relaxed">
          换文件之前会
          <strong className="text-ink/80">自动给当前库再做一份备份</strong> ——
          恢复本身也是一次不可逆操作，恢复错了得有退路。标了
          <strong className="text-ink/80">含应用数据</strong>
          的那几份，恢复时会把本机应用数据（设置 / 模式契约 / 密钥等）一起覆盖回{" "}
          <code className="text-ink/80">data/</code>。
        </p>

        <RestoreNotices c={c} />
        <ArtifactsCheckBlock c={c} />
        <LastRestoreAlert lastRestore={c.lastRestore} />

        {c.backupListLoading ? (
          <div aria-live="polite" className="flex flex-col gap-2" role="status">
            <span className="text-ink-muted text-xs">正在读取备份清单…</span>
            {Array.from({ length: 3 }, (_unused, index) => (
              <div className={`${SETTINGS_ROW_CLASS} flex items-center gap-3`} key={index}>
                <Skeleton className="h-4 min-w-0 flex-1" />
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-6 w-24 rounded" />
              </div>
            ))}
          </div>
        ) : c.backupListError ? (
          <div
            className="bg-destructive/10 text-danger-strong flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs"
            role="alert"
          >
            <span className="min-w-0 flex-1">
              读取备份清单失败：{c.backupListError}。重试仍失败请检查 data/backups 权限。
            </span>
            <Button onClick={c.retryBackupList} size="xs" type="button" variant="outline">
              重新读取
            </Button>
          </div>
        ) : c.backups.length === 0 ? (
          <p className="text-ink-soft text-xs">还没有备份。点上面的「立即备份」做第一份。</p>
        ) : (
          <div className="flex flex-col gap-2">
            {c.backups.map((entry) => (
              <div className="flex flex-col gap-2" key={entry.name}>
                <BackupRow
                  disabled={c.restoreBusy || c.backupBusy || c.importBusy}
                  entry={entry}
                  hasAppData={entry.hasAppData}
                  onRestore={(name) => {
                    setConfirming({ name, appDataDir: entry.pairedAppDataDir });
                  }}
                  pending={c.pendingRestore?.file === entry.name}
                />
                {/* 确认区跟在这一行下方：列表再长也不会把反馈推出视口，焦点也直接落到确认键。 */}
                {confirming !== null && confirming.name === entry.name && (
                  <div
                    aria-label={`确认恢复 ${entry.name}`}
                    aria-live="polite"
                    className="border-destructive/30 bg-destructive/10 rounded-lg border px-3 py-2 text-sm"
                    role="alertdialog"
                  >
                    <p className="text-danger-strong mb-2">
                      确认登记从 <code>{confirming.name}</code> 恢复
                      {confirming.appDataDir ? "（含本机应用数据）" : ""}
                      ？下次启动时它会覆盖当前数据库。
                    </p>
                    <div className="flex gap-2">
                      <Button
                        className="rounded"
                        onClick={() => {
                          const target = confirming;
                          setConfirming(null);
                          void c.restoreFrom(target.name, target.appDataDir);
                        }}
                        ref={confirmButtonRef}
                        size="xs"
                        variant="destructive"
                      >
                        确认登记
                      </Button>
                      <Button
                        className="rounded"
                        onClick={() => {
                          setConfirming(null);
                        }}
                        size="xs"
                        variant="outline"
                      >
                        取消
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </SettingsCard>

      <ImportBackupCard c={c} />
    </>
  );
};
