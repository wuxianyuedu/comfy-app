"use client";

import { useState } from "react";
import { Input } from "~/components/ui/input";
import { errorText } from "~/lib/error-message";

export type EpisodeMetaPatch = {
  coverUrl?: string | null;
  synopsis?: string;
  targetDurationSec?: number | null;
};

/** 集级元数据编辑（FR-SR-05：简介 + 封面 + 目标时长；title 在上方行内已改）。
 * 受控草稿：非法目标时长给出字段错误并阻止保存，保存失败回滚到服务端值。 */
export const EpisodeMetaEditor = ({
  coverUrl,
  onSave,
  synopsis,
  targetDurationSec,
}: {
  coverUrl: string | null;
  onSave: (patch: EpisodeMetaPatch) => Promise<void> | void;
  synopsis: string;
  targetDurationSec: number | null;
}) => {
  const [synopsisDraft, setSynopsisDraft] = useState(synopsis);
  const [coverDraft, setCoverDraft] = useState(coverUrl ?? "");
  const [durationDraft, setDurationDraft] = useState(
    targetDurationSec === null ? "" : String(targetDurationSec),
  );
  const [durationError, setDurationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const save = async (patch: EpisodeMetaPatch, rollback: () => void): Promise<void> => {
    setSaveError(null);
    try {
      await onSave(patch);
    } catch (error) {
      /* catch-ignore: 失败原因回填到字段错误并回滚草稿 */
      rollback();
      setSaveError(errorText(error, "保存集元数据失败"));
    }
  };

  return (
    <div className="border-border mt-1.5 flex flex-col gap-1.5 rounded-lg border border-dashed p-2">
      <Input
        aria-label="集简介"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        onBlur={(ev) => {
          if (ev.target.value !== synopsis) {
            void save({ synopsis: ev.target.value }, () => {
              setSynopsisDraft(synopsis);
            });
          }
        }}
        onChange={(ev) => {
          setSynopsisDraft(ev.target.value);
        }}
        placeholder="集简介（synopsis）"
        value={synopsisDraft}
      />
      <Input
        aria-label="集封面"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        onBlur={(ev) => {
          const next = ev.target.value.trim() === "" ? null : ev.target.value.trim();
          if (next !== (coverUrl ?? null)) {
            void save({ coverUrl: next }, () => {
              setCoverDraft(coverUrl ?? "");
            });
          }
        }}
        onChange={(ev) => {
          setCoverDraft(ev.target.value);
        }}
        placeholder="集封面（coverUrl，留空用缺省）"
        value={coverDraft}
      />
      <Input
        aria-invalid={durationError === null ? undefined : true}
        aria-label="集目标时长（秒）"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        onBlur={(ev) => {
          const raw = ev.target.value.trim();
          const next = raw === "" ? null : Number(raw);
          if (next !== null && (!Number.isInteger(next) || next <= 0)) {
            setDurationError("目标时长需为正整数");
            return;
          }
          setDurationError(null);
          if (next !== targetDurationSec) {
            void save({ targetDurationSec: next }, () => {
              setDurationDraft(targetDurationSec === null ? "" : String(targetDurationSec));
            });
          }
        }}
        onChange={(ev) => {
          setDurationDraft(ev.target.value);
          setDurationError(null);
        }}
        placeholder="集目标时长（秒，留空不限）"
        step={1}
        type="number"
        value={durationDraft}
      />
      {durationError === null ? null : (
        <span className="text-destructive text-xs" role="alert">
          {durationError}
        </span>
      )}
      {saveError === null ? null : (
        <span className="text-destructive text-xs" role="alert">
          {saveError}
        </span>
      )}
    </div>
  );
};
