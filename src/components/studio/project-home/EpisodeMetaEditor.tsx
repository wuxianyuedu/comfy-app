"use client";

import { Input } from "~/components/ui/input";

export type EpisodeMetaPatch = {
  coverUrl?: string | null;
  synopsis?: string;
  targetDurationSec?: number | null;
};

/** 集级元数据编辑（FR-SR-05：简介 + 封面 + 目标时长；title 在上方行内已改）。纯视图，变更走 `updateEpisodeMeta`。 */
export const EpisodeMetaEditor = ({
  coverUrl,
  onSave,
  synopsis,
  targetDurationSec,
}: {
  coverUrl: string | null;
  onSave: (patch: EpisodeMetaPatch) => void;
  synopsis: string;
  targetDurationSec: number | null;
}) => {
  return (
    <div className="border-border mt-1.5 flex flex-col gap-1.5 rounded-lg border border-dashed p-2">
      <Input
        aria-label="集简介"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        defaultValue={synopsis}
        onBlur={(ev) => {
          if (ev.target.value !== synopsis) {
            onSave({ synopsis: ev.target.value });
          }
        }}
        placeholder="集简介（synopsis）"
      />
      <Input
        aria-label="集封面"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        defaultValue={coverUrl ?? ""}
        onBlur={(ev) => {
          const next = ev.target.value.trim() === "" ? null : ev.target.value.trim();
          if (next !== (coverUrl ?? null)) {
            onSave({ coverUrl: next });
          }
        }}
        placeholder="集封面（coverUrl，留空用缺省）"
      />
      <Input
        aria-label="集目标时长（秒）"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        defaultValue={targetDurationSec === null ? "" : String(targetDurationSec)}
        min={1}
        onBlur={(ev) => {
          const raw = ev.target.value.trim();
          const next = raw === "" ? null : Number(raw);
          if (next !== null && (!Number.isInteger(next) || next <= 0)) {
            return;
          }
          if (next !== targetDurationSec) {
            onSave({ targetDurationSec: next });
          }
        }}
        placeholder="集目标时长（秒，留空不限）"
        step={1}
        type="number"
      />
    </div>
  );
};
