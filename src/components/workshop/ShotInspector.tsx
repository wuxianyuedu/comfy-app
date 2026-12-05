"use client";

// 镜头属性检查器（ISSUE #5324）：「镜头列表 + 属性检查器」范式的右半边。
// 一个镜头的所有可编辑属性按分区折叠呈现，取代此前把字段平铺在纵向卡片里的形态。
// 纯展示 + 回调上抛：不碰 IO / DB / 时钟；上传等副作用仍走既有 hook。

import React from "react";

import { Alert } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { ProgressBar } from "~/components/ui/progress-bar";
import { SelectChip } from "~/components/ui/select-chip";
import { StatusBadge as StatusBadgePrimitive } from "~/components/ui/status-badge";
import { Textarea } from "~/components/ui/textarea";
import { TruncatedText } from "~/components/ui/truncated-text";
import { comfyImageUrl } from "~/lib/media/media-url";
import type { ReferenceRole } from "~/lib/workshop/reference-roles";
import {
  normalizeAnchors,
  normalizeSegments,
  type ShotAnchors,
  type ShotSegment,
} from "~/lib/workshop/segments";
import { ShotAiReviewSection } from "./ShotAiReviewSection";
import { ShotAnchorsSection } from "./ShotAnchorsSection";
import { ShotCoverageSection } from "./ShotCoverageSection";
import { ShotSegmentsSection } from "./ShotSegmentsSection";
import { ShotReferenceRolesSection } from "./ShotReferenceRolesSection";
import { ShotJudgementSection } from "./ShotJudgementSection";
import { formatShotIndex } from "./ShotFilmStrip";
import { SHOT_STATUS_LABEL } from "./shot-status-config";
import { REFERENCE_IMAGE_MAX } from "./hooks/use-reference-image-group";
import { useShotReferenceUpload } from "./hooks/use-shot-reference-upload";
import { ReferenceImageField } from "./ReferenceImageField";
import type { Shot } from "~/lib/workshop/types";

export type ShotInspectorProps = {
  /** 全片镜头（机位覆盖的基础镜候选与顺序校验）。 */
  allShots: ReadonlyArray<Shot>;
  /** 全表在跑的条目数（>0 且本条在跑时显示百分比 / 排队中）。 */
  busyCount: number;
  /** 角标文案：本地 / API / 未选模型。 */
  channelLabel: string;
  /** 项目角色卡（判据提示的角色可达核对）。 */
  characters: unknown;
  /** 本条目的失败原因；undefined = 无错误。 */
  error: string | undefined;
  /** 本条抽卡进行中。 */
  gachaBusy: boolean;
  /** 选中模型是否为本地工作流候选（参考图 / 抽卡优选只在本地通道有意义）。 */
  isLocal: boolean;
  /** 是否已选中可用模型（生成按钮的放行判据）。 */
  modelReady: boolean;
  /** 镜头五锚写回。 */
  onAnchorsChange: (id: string, anchors: ShotAnchors) => void;
  onCancel: (shot: Shot) => void;
  /** 写回镜头的覆盖字段（父层整表 patch）。 */
  onCoverageChange: (id: string, patch: Partial<Shot>) => void;
  onGacha: (shot: Shot, count: number) => void;
  onGenerate: (shot: Shot) => void;
  /** 打开既有 AI 评审 / 人工裁决弹窗。 */
  onOpenReview: (shot: Shot) => void;
  /** 提示词被手改：父层记入 editedRef 并写回镜头。 */
  onPromptChange: (id: string, prompt: string) => void;
  /** 镜头级参考图变更（增 / 删都整表写回）。 */
  onReferenceImagesChange: (id: string, images: Array<string>) => void;
  /** 参考图职责列表写回（逐槽）。 */
  onRolesChange: (id: string, roles: Array<ReferenceRole>) => void;
  /** 生成选段列表写回。 */
  onSegmentsChange: (id: string, segments: Array<ShotSegment>) => void;
  /** 本条目的实时进度（0~100）。 */
  progress: number;
  /** 项目场景（判据提示的连续性核对）。 */
  scenes: unknown;
  shot: Shot;
};

/** 单镜的属性检查器：选中哪镜就把哪镜的属性放进这里，字段按语义分区。 */
export function ShotInspector({
  allShots,
  busyCount,
  channelLabel,
  characters,
  error,
  onAnchorsChange,
  gachaBusy,
  isLocal,
  modelReady,
  onCancel,
  onCoverageChange,
  onGacha,
  onGenerate,
  onOpenReview,
  onPromptChange,
  onReferenceImagesChange,
  onRolesChange,
  onSegmentsChange,
  progress,
  scenes,
  shot,
}: ShotInspectorProps) {
  const [gachaCount, setGachaCount] = React.useState(2);
  const [refError, setRefError] = React.useState<string | undefined>(undefined);
  const refUpload = useShotReferenceUpload(setRefError);
  const referenceImages = shot.referenceImages ?? [];
  const shotsIndex = allShots.findIndex((item) => item.id === shot.id);

  return (
    <aside
      aria-label={`镜头 ${formatShotIndex(shot.index)} 属性`}
      className="border-border bg-surface flex min-w-0 flex-col gap-2 rounded-xl border p-3 xl:sticky xl:top-3 xl:max-h-[calc(100vh-1.5rem)] xl:overflow-y-auto"
      data-component="workshop-shot-inspector"
    >
      <div className="mb-0.5 flex items-center gap-2">
        <span className="text-ink-bright shrink-0 text-xs font-semibold tabular-nums">
          #{formatShotIndex(shot.index)}
        </span>
        <TruncatedText className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
          {shot.sceneHeading}
        </TruncatedText>
        <StatusBadgePrimitive
          className="text-3xs shrink-0 px-2 py-0.5"
          dot={false}
          label={SHOT_STATUS_LABEL[shot.status]}
          status={shot.status}
        />
        {/* shrink-0 + nowrap：此前没有这两条，窄列里「未选模型」会被压成逐字竖排。 */}
        <span className="text-faint bg-subtle text-3xs shrink-0 rounded px-1.5 py-0.5 whitespace-nowrap">
          {channelLabel}
        </span>
      </div>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        defaultOpen
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="画面与提示词"
      >
        {shot.status === "running" && (
          <ProgressBar
            className="mb-2"
            minVisible={4}
            showValue={false}
            trackClassName="bg-elevated h-1"
            value={progress}
          />
        )}
        <p className="text-muted-foreground text-2xs mb-1.5">
          {busyCount > 0 && shot.status === "running"
            ? progress > 0
              ? `生成中 ${Math.round(progress)}%`
              : "排队中…"
            : typeof shot.duration === "number"
              ? `时长 ${shot.duration}s`
              : "时长未定"}
        </p>
        {/* 画面在前、提示词在后：这一段里「现在长什么样」比「改了哪几个字」更该先看到。 */}
        {shot.imageUrl !== undefined && shot.imageUrl !== "" ? (
          <MediaThumbnail
            alt={shot.sceneHeading}
            className="border-border bg-bg mb-2 max-h-56 w-full rounded-lg border object-contain"
            src={shot.imageUrl}
          />
        ) : (
          <div className="border-border bg-bg text-ink-fainter text-2xs mb-2 grid aspect-video w-full place-items-center rounded-lg border border-dashed">
            {shot.status === "running" ? "生成中…" : "尚未生成画面"}
          </div>
        )}
        <Textarea
          className="field-sizing-normal border-border bg-bg text-ink placeholder:text-muted-foreground focus-visible:border-primary max-h-56 min-h-0 overflow-y-auto rounded-md px-2 py-1.5 text-xs"
          onChange={(event) => {
            onPromptChange(shot.id, event.target.value);
          }}
          placeholder="生图提示词（自动预填自分镜与角色卡，可手动修改）"
          rows={4}
          value={shot.prompt}
        />
        {error !== undefined && error !== "" && (
          <Alert
            className="text-2xs mt-1 block rounded-md border-transparent px-2 py-1"
            variant="danger"
          >
            {error}
          </Alert>
        )}
      </Disclosure>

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
              images={referenceImages.map(
                (filename) => comfyImageUrl({ filename, type: "input" }) ?? "",
              )}
              label="参考图"
              onAdd={(files) => {
                void refUpload.upload(files).then((names) => {
                  if (names.length > 0) {
                    onReferenceImagesChange(
                      shot.id,
                      [...referenceImages, ...names].slice(0, REFERENCE_IMAGE_MAX),
                    );
                  }
                });
              }}
              onRemove={(index) => {
                onReferenceImagesChange(
                  shot.id,
                  referenceImages.filter((_, i) => i !== index),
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
          <p className="text-muted-foreground text-2xs">
            远端通道不接本地参考图口；先在模型选择里切到本地工作流再传图。
          </p>
        )}
      </Disclosure>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="逐图职责与禁带"
      >
        <ShotReferenceRolesSection
          images={referenceImages}
          onChange={(roles) => {
            onRolesChange(shot.id, roles);
          }}
          rawRoles={shot.referenceRoles}
        />
      </Disclosure>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="跨镜五锚"
      >
        <ShotAnchorsSection
          allShots={allShots}
          anchors={normalizeAnchors(shot.anchors)}
          index={shotsIndex}
          onChange={(anchors) => {
            onAnchorsChange(shot.id, anchors);
          }}
        />
      </Disclosure>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="机位覆盖"
      >
        <ShotCoverageSection allShots={allShots} onChange={onCoverageChange} shot={shot} />
      </Disclosure>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="生成选段"
      >
        <ShotSegmentsSection
          onChange={(segments) => {
            onSegmentsChange(shot.id, segments);
          }}
          segments={normalizeSegments(shot.segments)}
        />
      </Disclosure>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="判据提示"
      >
        <ShotJudgementSection
          allShots={allShots}
          characters={characters}
          scenes={scenes}
          shot={shot}
        />
      </Disclosure>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="AI 评审与裁决"
      >
        <ShotAiReviewSection
          onOpenReview={() => {
            onOpenReview(shot);
          }}
          shot={shot}
        />
      </Disclosure>

      <Disclosure
        className="text-ink-bright justify-between px-3 py-2 text-xs font-medium"
        defaultOpen
        marker="chevron"
        panelClassName="border-border/60 border-t px-3 py-2.5"
        trigger="生成"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="h-auto rounded-lg px-4 py-1.5"
            disabled={shot.status === "running" || !shot.prompt || !modelReady}
            onClick={() => {
              onGenerate(shot);
            }}
            size="xs"
            variant="outline"
          >
            {shot.status === "running"
              ? "生成中…"
              : shot.imageUrl !== undefined && shot.imageUrl !== ""
                ? "重新生成"
                : "生成此镜头"}
          </Button>
          <span className="text-muted-foreground text-2xs">
            先用这一镜试参数，确认后回上方批量出图。
          </span>
          {isLocal && (
            <>
              <div aria-label="抽卡张数" className="flex items-center gap-1" role="radiogroup">
                {[2, 3, 4].map((n) => (
                  <SelectChip
                    className="text-2xs"
                    disabled={gachaBusy || shot.status === "running"}
                    key={n}
                    onClick={() => {
                      setGachaCount(n);
                    }}
                    selected={gachaCount === n}
                    shape="segment"
                  >
                    ×{n}
                  </SelectChip>
                ))}
              </div>
              <Button
                className="h-auto rounded-lg px-3 py-1.5"
                disabled={gachaBusy || shot.status === "running" || !shot.prompt || !modelReady}
                onClick={() => {
                  onGacha(shot, gachaCount);
                }}
                size="xs"
                variant="secondary"
              >
                {gachaBusy ? "优选中…" : "抽卡优选"}
              </Button>
            </>
          )}
          {shot.status === "running" && shot.taskId !== undefined && shot.taskId !== "" && (
            <Button
              className="text-muted-foreground hover:text-ink bg-subtle hover:bg-surface-2 h-auto rounded-lg px-3 py-1.5"
              onClick={() => {
                onCancel(shot);
              }}
              size="xs"
              variant="secondary"
            >
              取消
            </Button>
          )}
        </div>
        {shot.taskId !== undefined && shot.taskId !== "" && (
          <div className="mt-1.5 flex min-w-0 items-baseline gap-1">
            <span className="text-faint text-3xs shrink-0">任务</span>
            <TruncatedText className="text-faint text-3xs min-w-0 truncate">
              {shot.taskId}
            </TruncatedText>
          </div>
        )}
      </Disclosure>
    </aside>
  );
}
