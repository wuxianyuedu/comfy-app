"use client";

// 镜头属性检查器的「参考图与职责」折叠分区：本地参考图上传 / 移除与错误提示。
// 纯展示 + 既有上传 hook；状态与副作用都收在本分区，不额外扩检查器本身的 props 面。

import React from "react";

import { Alert } from "~/components/ui/alert";
import { Disclosure } from "~/components/ui/disclosure";
import { comfyImageUrl } from "~/lib/media/media-url";
import type { Shot } from "~/lib/workshop/types";

import { REFERENCE_IMAGE_MAX } from "./hooks/use-reference-image-group";
import { useShotReferenceUpload } from "./hooks/use-shot-reference-upload";
import { ReferenceImageField } from "./ReferenceImageField";

export type ShotInspectorReferenceSectionProps = {
  images: ReadonlyArray<string>;
  isLocal: boolean;
  onChange: (id: string, images: Array<string>) => void;
  shot: Pick<Shot, "id" | "status">;
};

export const ShotInspectorReferenceSection = ({
  images,
  isLocal,
  onChange,
  shot,
}: ShotInspectorReferenceSectionProps) => {
  const [refError, setRefError] = React.useState<string | undefined>(undefined);
  const refUpload = useShotReferenceUpload(setRefError);

  return (
    <Disclosure
      className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
      defaultOpen
      marker="chevron"
      panelClassName="border-border/60 border-t px-3 py-2.5"
      trigger="参考图与职责"
    >
      {isLocal ? (
        <>
          <ReferenceImageField
            disabled={refUpload.busy || shot.status === "running"}
            hint="首张为主图；每张可指定职责与禁带项（最多 16 张）"
            id={`shot-ref-${shot.id}`}
            images={images.map((filename) => comfyImageUrl({ filename, type: "input" }) ?? "")}
            label="参考图"
            onAdd={(files) => {
              void refUpload.upload(files).then((names) => {
                if (names.length > 0) {
                  onChange(shot.id, [...images, ...names].slice(0, REFERENCE_IMAGE_MAX));
                }
              });
            }}
            onRemove={(index) => {
              onChange(
                shot.id,
                images.filter((_, i) => i !== index),
              );
            }}
            required={false}
          />
          {refError !== undefined && refError !== "" && (
            <Alert
              className="text-2xs mt-1 block rounded-md border-transparent px-2 py-1"
              variant="danger"
            >
              {refError}
            </Alert>
          )}
        </>
      ) : (
        <p className="text-ink-soft text-2xs">
          远端通道不接本地参考图口；先在模型选择里切到本地工作流再传图。
        </p>
      )}
    </Disclosure>
  );
};
