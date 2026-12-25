"use client";

/** 代码成片工作台的「批量镜头字段」工具条：把线稿档位 / 构图 / 运镜一次打到全部镜头。 */
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { CAMERA_MOVE_IDS } from "~/lib/codefilm/builtin-camera-moves";
import { COMPOSITION_IDS } from "~/lib/codefilm/builtin-compositions";
import type { DraftPatch } from "~/lib/codefilm/draft-edit";
import { COMPOSITION_LABEL, MOVE_LABEL } from "./CodeFilmShotCard";

export const CodeFilmBatchFieldBar = ({
  busy,
  onPatch,
}: {
  busy: boolean;
  onPatch: (patch: DraftPatch) => void;
}) => {
  const [batchLine, setBatchLine] = useState<"default" | "enhanced">("default");
  const [batchComposition, setBatchComposition] = useState("");
  const [batchMove, setBatchMove] = useState("");
  const applyBatch = () => {
    const composition = COMPOSITION_IDS.find((id) => id === batchComposition);
    const move = CAMERA_MOVE_IDS.find((id) => id === batchMove);
    onPatch({
      shotFields: {
        lineQuality: batchLine,
        ...(composition ? { composition } : {}),
        ...(move ? { move } : {}),
      },
    });
  };

  return (
    <div className="border-border-subtle flex flex-wrap items-center gap-2 rounded-xl border p-3">
      <span className="text-ink text-xs font-medium">批量镜头字段</span>
      <NativeSelect
        aria-label="批量线稿档位"
        onChange={(event) => {
          const value = event.target.value;
          if (value === "default" || value === "enhanced") {
            setBatchLine(value);
          }
        }}
        size="sm"
        value={batchLine}
      >
        <NativeSelectOption value="default">干净线稿</NativeSelectOption>
        <NativeSelectOption value="enhanced">增强线稿</NativeSelectOption>
      </NativeSelect>
      <NativeSelect
        aria-label="批量构图"
        onChange={(event) => {
          setBatchComposition(event.target.value);
        }}
        size="sm"
        value={batchComposition}
      >
        <NativeSelectOption value="">不改构图</NativeSelectOption>
        {COMPOSITION_IDS.map((id) => (
          <NativeSelectOption key={id} value={id}>
            {COMPOSITION_LABEL[id]}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <NativeSelect
        aria-label="批量运镜"
        onChange={(event) => {
          setBatchMove(event.target.value);
        }}
        size="sm"
        value={batchMove}
      >
        <NativeSelectOption value="">不改运镜</NativeSelectOption>
        {CAMERA_MOVE_IDS.map((id) => (
          <NativeSelectOption key={id} value={id}>
            {MOVE_LABEL[id]}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <Button disabled={busy} onClick={applyBatch} size="xs" variant="outline">
        应用到全部镜头
      </Button>
    </div>
  );
};
