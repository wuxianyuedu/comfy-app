"use client";

/**
 * 「项目回收站」分区（规范 17 §17.2 第③层）：纯展示视图，IO 全在
 * `../hooks/use-trash-section`。
 *
 * 这一屏回答四件事：**占了多少**、**都能恢复什么**、**什么时候自动清**、
 * **手动怎么清**（含二次确认）。所以三块卡片：
 *   ① 占用与配额（天数 / 容量 / 文件数 —— 改完即时落库）；
 *   ② 批次清单（按批展开，每条一个「恢复」与整批「彻底删除」）；
 *   ③ 清空（红按钮，走 `ConfirmDialog` 确认后执行）。
 */

import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Hint } from "~/components/ui/hint";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { FieldLabel } from "~/components/ui/field";
import { StepperInput } from "~/components/ui/stepper-input";
import { SettingsCard, SETTINGS_ROW_CLASS } from "~/components/ui/settings-card";
import { fmtBytes } from "~/lib/format-bytes";
import { formatLocalStamp } from "~/lib/time-format";
import {
  TRASH_MAX_BYTES_MAX,
  TRASH_MAX_BYTES_MIN,
  TRASH_RETENTION_DAYS_MAX,
  TRASH_RETENTION_DAYS_MIN,
  isTrashReason,
  trashReasonLabel,
  type TrashBatchSummary,
} from "~/lib/trash/trash-spec";
import { useTrashSection, type TrashSectionController } from "../hooks/use-trash-section";
import type { ReadySettingsPageController } from "../hooks/use-settings-page";

/** GB 口径的显示串（容量上限那一格按 GB 填，比填字节好读）。 */
function gbOf(bytes: number): string {
  return String(Math.round((bytes / 1024 / 1024 / 1024) * 10) / 10);
}

/** 时刻 → 本地可读串（走 `~/lib/time-format` 的唯一出口，别在渲染里调 toLocaleString：
 * 服务端渲染与浏览器时区不同会水合不一致）。 */
function formatAt(iso: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) {
    return iso;
  }
  return formatLocalStamp(new Date(at)).slice(0, 16);
}

/** 一批的原因（去重后拼成一句；`isTrashReason` 收窄外来字符串）。 */
function reasonTextOf(reasons: TrashBatchSummary["reasons"]): string {
  const labels: Array<string> = [];
  for (const reason of reasons) {
    if (isTrashReason(reason)) {
      labels.push(trashReasonLabel(reason));
    }
  }
  return labels.length === 0 ? "未知原因" : labels.join(" / ");
}

/** 概览卡（占用 + 最近一次清理 + 三个动作）：纯展示，动作由调用方传进来。 */
const TrashOverviewCard = ({
  c,
  onPurgeAll,
}: {
  c: TrashSectionController;
  onPurgeAll: () => void;
}) => (
  <SettingsCard
    description="应用删除的素材按批收进这里的 .comfyui-trash/（不进系统回收站）：可恢复、可看占用、可手动清。派生缓存与任务产物不进来，它们走各自的上限清理。"
    title="项目回收站"
  >
    {c.loading && <p className="text-ink-muted text-xs">读取中…</p>}
    {c.error !== null && (
      <p className="text-danger-strong text-xs" role="alert">
        {c.error}
      </p>
    )}
    {c.message !== null && (
      <p
        className={
          c.message.kind === "err" ? "text-danger-strong text-xs" : "text-success-strong text-xs"
        }
        role="status"
      >
        {c.message.text}
      </p>
    )}
    <div className="grid gap-2 sm:grid-cols-2">
      <div className={SETTINGS_ROW_CLASS}>
        <div className="text-ink text-sm font-medium">当前占用</div>
        <div className="text-ink-muted mt-1 text-xs">
          {fmtBytes(c.batches.reduce((sum, batch) => sum + batch.sizeBytes, 0)) ?? "0 B"} ·{" "}
          {c.batches.reduce((sum, batch) => sum + batch.fileCount, 0)} 个文件 · {c.batches.length}{" "}
          批
        </div>
      </div>
      <div className={SETTINGS_ROW_CLASS}>
        <div className="text-ink text-sm font-medium">最近一次自动清理</div>
        <div className="text-ink-muted mt-1 text-xs">
          {c.lastClean === null
            ? "本次运行还没有跑过（启动时与本进程启动后每小时各跑一次）"
            : `${formatAt(c.lastClean.at)} · 清理 ${c.lastClean.evicted.length} 批 · 释放 ${fmtBytes(c.lastClean.removedBytes) ?? "0 B"}`}
        </div>
      </div>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button
        disabled={c.busy}
        onClick={() => {
          void c.cleanNow();
        }}
        size="sm"
        variant="outline"
      >
        按配额清理
      </Button>
      <Button
        disabled={c.busy || c.batches.length === 0}
        onClick={onPurgeAll}
        size="sm"
        variant="outline"
      >
        清空回收站
      </Button>
      <Button
        onClick={() => {
          c.refetch();
        }}
        size="sm"
        variant="ghost"
      >
        刷新
      </Button>
    </div>
  </SettingsCard>
);

/** 保留期与配额卡：三格都走 StepperInput（不用原生 type=number），改完即时落库。 */
const TrashPolicyCard = ({ page }: { page: ReadySettingsPageController }) => {
  const settings = page.drafts.settings;
  const retentionDays = settings.trashRetentionDays ?? 0;
  const maxFiles = settings.trashMaxFiles ?? 0;
  const maxBytes = settings.trashMaxBytes ?? 0;
  const commit = (patch: Parameters<typeof page.patchSettings>[0]): void => {
    page.patchSettings(patch);
  };
  return (
    <SettingsCard
      description="三个上限同时生效：超过任一条就从最旧的批次开始淘汰，并写出可读日志。"
      title="保留期与配额"
    >
      <div className="mb-3">
        <FieldLabel className="text-ink/80 text-sm" htmlFor="trash-retention-days">
          保留天数（{TRASH_RETENTION_DAYS_MIN}–{TRASH_RETENTION_DAYS_MAX}）
        </FieldLabel>
        <StepperInput
          className="mt-1.5 w-32"
          id="trash-retention-days"
          max={TRASH_RETENTION_DAYS_MAX}
          min={TRASH_RETENTION_DAYS_MIN}
          onCommit={() => {
            void page.savePrefs();
          }}
          onValueChange={(next) => {
            const parsed = Number.parseInt(next, 10);
            commit({
              trashRetentionDays: Number.isFinite(parsed) ? parsed : TRASH_RETENTION_DAYS_MIN,
            });
          }}
          value={String(retentionDays)}
        />
        <p className="text-ink-soft mt-1.5 text-xs">
          超过这个天数的批次会被自动清理（默认 7 天）。
        </p>
      </div>
      <div className="mb-3">
        <FieldLabel className="text-ink/80 text-sm" htmlFor="trash-max-bytes-gb">
          容量上限（GB，64 MB–200 GB）
        </FieldLabel>
        <StepperInput
          className="mt-1.5 w-32"
          id="trash-max-bytes-gb"
          max={TRASH_MAX_BYTES_MAX / 1024 / 1024 / 1024}
          min={TRASH_MAX_BYTES_MIN / 1024 / 1024 / 1024}
          onCommit={() => {
            void page.savePrefs();
          }}
          onValueChange={(next) => {
            const gb = Number.parseFloat(next);
            if (!Number.isFinite(gb)) {
              return;
            }
            commit({ trashMaxBytes: Math.round(gb * 1024 * 1024 * 1024) });
          }}
          step={0.5}
          value={gbOf(maxBytes)}
        />
      </div>
      <div className="mb-3">
        <FieldLabel className="text-ink/80 text-sm" htmlFor="trash-max-files">
          文件数上限（0 = 不限制）
        </FieldLabel>
        <StepperInput
          className="mt-1.5 w-32"
          id="trash-max-files"
          min={0}
          onCommit={() => {
            void page.savePrefs();
          }}
          onValueChange={(next) => {
            const parsed = Number.parseInt(next, 10);
            commit({ trashMaxFiles: Number.isFinite(parsed) ? Math.max(0, parsed) : 0 });
          }}
          value={String(maxFiles)}
        />
      </div>
      <p className="text-ink-soft text-xs">
        改了即存本机应用数据（data/app-settings.json）；清理按新配额在下一次自动清理或点「按配额清理」时生效。
      </p>
    </SettingsCard>
  );
};

/** 纯展示视图：只收两个 controller，不挂 TRPCProvider 也能渲染（规范 17 §17.3.1）。 */
export const TrashSectionView = ({
  c,
  page,
}: {
  c: TrashSectionController;
  page: ReadySettingsPageController;
}) => {
  const [confirmPurgeAll, setConfirmPurgeAll] = useState(false);
  const [confirmBatch, setConfirmBatch] = useState<string | null>(null);
  const entriesOf = (batchId: string): Array<TrashSectionController["entries"][number]> =>
    c.entries.filter((entry) => entry.batchId === batchId);

  return (
    <div className="flex flex-col gap-4">
      <TrashOverviewCard
        c={c}
        onPurgeAll={() => {
          setConfirmPurgeAll(true);
        }}
      />
      <TrashPolicyCard page={page} />
      <SettingsCard description="按批次聚合：一批就是一次删除动作。" title="回收站里的批次">
        {c.batches.length === 0 ? (
          <p className="text-ink-soft py-3 text-xs">回收站是空的。</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {c.batches.map((batch: TrashBatchSummary) => (
              <li className={SETTINGS_ROW_CLASS} key={batch.batchId}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-ink truncate text-sm font-medium">
                      {formatAt(batch.createdAt)} · {batch.entryCount} 条 ·{" "}
                      {fmtBytes(batch.sizeBytes) ?? "0 B"}
                    </div>
                    <div className="text-ink-muted mt-1 text-xs">
                      {reasonTextOf(batch.reasons)} · {batch.fileCount} 个文件 · 保留到{" "}
                      {formatAt(batch.expiresAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge size="xs" variant="outline">
                      {batch.batchId}
                    </Badge>
                    <Button
                      disabled={c.busy}
                      onClick={() => {
                        setConfirmBatch(batch.batchId);
                      }}
                      size="sm"
                      variant="ghost"
                    >
                      彻底删除
                    </Button>
                  </div>
                </div>
                <ul className="mt-2 flex flex-col gap-1">
                  {entriesOf(batch.batchId).map((entry) => (
                    <li className="flex items-center justify-between gap-2" key={entry.entryId}>
                      <Hint label={entry.originalPath}>
                        <span className="text-ink-muted min-w-0 truncate text-xs">
                          {entry.originalPath} · {fmtBytes(entry.sizeBytes) ?? "0 B"}
                        </span>
                      </Hint>
                      <Button
                        disabled={c.busy}
                        onClick={() => {
                          void c.restore(entry.batchId, entry.entryId);
                        }}
                        size="sm"
                        variant="outline"
                      >
                        恢复
                      </Button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </SettingsCard>

      <ConfirmDialog
        danger
        description="回收站里的全部批次都会被删掉，这一步不可恢复。"
        initialFocus="cancel"
        onClose={() => {
          setConfirmPurgeAll(false);
        }}
        onConfirm={() => {
          setConfirmPurgeAll(false);
          void c.purgeAll();
        }}
        open={confirmPurgeAll}
        title="清空整个回收站？"
      />
      <ConfirmDialog
        danger
        description="这一批里的全部条目都会被删掉，这一步不可恢复。"
        initialFocus="cancel"
        onClose={() => {
          setConfirmBatch(null);
        }}
        onConfirm={() => {
          const batchId = confirmBatch;
          setConfirmBatch(null);
          if (batchId !== null) {
            void c.purgeBatch(batchId);
          }
        }}
        open={confirmBatch !== null}
        title="彻底删除这一批？"
      />
    </div>
  );
};

/** 宿主容器（唯一持有 IO 的一层）：调 hook 后把两个 controller 交给纯展示视图。 */
export const TrashSection = ({ page }: { page: ReadySettingsPageController }) => {
  return <TrashSectionView c={useTrashSection()} page={page} />;
};
