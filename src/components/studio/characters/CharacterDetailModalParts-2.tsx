"use client";

import { useState } from "react";
import { Gauge, RefreshCw, SquarePen, X } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { ViewableImage } from "~/components/ui/image-viewer";
import { cn } from "~/lib/utils";
import { characterStatusClass, CHARACTER_STATUS_LABELS } from "./character-status";
import type { CharacterDetailModalProps } from "./CharacterDetailModalParts";
import { CharacterDetailHistorySection } from "./CharacterDetailHistorySection";
import { CharacterLoadingSkeleton } from "./CharacterDetailLoadingSkeleton";
import { CharacterDangerActions } from "./CharacterDetailDangerActions";

type CharacterDetail = NonNullable<CharacterDetailModalProps["character"]>;
type CharacterHistoryRow = NonNullable<CharacterDetailModalProps["history"]>[number];
type CharacterPortrait = NonNullable<CharacterDetail["portraits"]>[number];

function characterDetailSubtitle(character: CharacterDetail | null): string {
  if (character === null) {
    return "加载中…";
  }
  return (
    [
      character.archetype === "" ? "未设原型" : character.archetype,
      character.gender,
      CHARACTER_STATUS_LABELS[character.status] ?? character.status,
    ]
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      .filter((part) => part !== "" && part !== undefined)
      .join(" · ")
  );
}

function resolveActivePortrait(
  character: CharacterDetail | null,
  portraits: Array<CharacterPortrait>,
  portraitIndex: number,
): string | null {
  return portraits[portraitIndex]?.url ?? character?.portraitUrl ?? null;
}

function resolveActiveHistory(
  history: CharacterDetailModalProps["history"],
  historyUrl: string | null,
  activePortrait: string | null,
  portraits: Array<CharacterPortrait>,
  portraitIndex: number,
): CharacterHistoryRow | null {
  return (
    history?.find((row) => row.url === historyUrl) ??
    history?.find(
      (row) => row.url === activePortrait || row.taskId === portraits[portraitIndex]?.taskId,
    ) ??
    null
  );
}

function findPortraitIndex(portraits: Array<CharacterPortrait>, row: CharacterHistoryRow): number {
  return portraits.findIndex(
    (portrait) => portrait.url === row.url || portrait.taskId === row.taskId,
  );
}

const CharacterPortraitColumn = ({
  activePortrait,
  character,
  historyUrl,
  onTogglePortraitSelection,
  portraits,
  selectedPortraitUrls,
  setHistoryUrl,
  setPortraitIndex,
}: {
  activePortrait: string | null;
  character: CharacterDetail;
  historyUrl: string | null;
  onTogglePortraitSelection: (url: string) => void;
  portraits: Array<CharacterPortrait>;
  selectedPortraitUrls: Array<string>;
  setHistoryUrl: (url: string | null) => void;
  setPortraitIndex: (index: number) => void;
}) => {
  const previewUrl = historyUrl ?? activePortrait;
  return (
    /* ── 左：立绘预览 + 全部候选（每张带删除勾选） ── */
    <div className="w-56 shrink-0">
      <div className="bg-panel-deep aspect-3/4 w-full overflow-hidden rounded-lg">
        {previewUrl === null ? (
          <span className="text-ink-fainter flex size-full items-center justify-center text-xs">
            {character.status === "failed" ? "最近一次生成失败" : "暂无立绘"}
          </span>
        ) : (
          <ViewableImage
            alt={character.name}
            className="h-full w-full object-cover"
            label={character.name}
            src={previewUrl}
          />
        )}
      </div>
      {portraits.length > 1 ? (
        <div className="custom-scrollbar mt-2 flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
          {portraits.map((portrait, index) => (
            <div className="relative" key={portrait.url}>
              <Button
                aria-label={`查看第 ${index + 1} 张候选立绘`}
                className={cn(
                  "bg-panel-deep size-10 overflow-hidden rounded-md border p-0",
                  (historyUrl ?? activePortrait) === portrait.url
                    ? "border-primary-strong"
                    : "border-transparent opacity-70",
                )}
                onClick={() => {
                  setPortraitIndex(index);
                  setHistoryUrl(null);
                }}
                type="button"
                variant="ghost"
              >
                {/* 候选缩略图：MediaThumbnail 带加载失败兜底（P18：不裸写 img）。 */}
                <MediaThumbnail alt="" className="size-full object-cover" src={portrait.url} />
              </Button>
              <Checkbox
                aria-label={`勾选第 ${index + 1} 张候选立绘用于删除`}
                checked={selectedPortraitUrls.includes(portrait.url)}
                className="bg-panel/80 absolute top-0.5 right-0.5"
                onCheckedChange={() => {
                  onTogglePortraitSelection(portrait.url);
                }}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

const CharacterQualityBlock = ({ character }: { character: CharacterDetail }) => {
  /* oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据 */
  if (character.qualityScore === null || character.qualityScore === undefined) {
    return null;
  }
  const scoreClass =
    character.qualityScore >= 80
      ? "text-success-strong"
      : character.qualityScore >= 60
        ? "text-warning-strong"
        : "text-danger-strong";
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const qualityIssues = character.qualityIssues ?? [];
  return (
    <div className="flex flex-col gap-1">
      <p className={cn("text-xs font-medium", scoreClass)}>质量分 {character.qualityScore} / 100</p>
      {qualityIssues.length > 0 ? (
        <ul className="text-ink-fainter text-2xs list-disc pl-4">
          {qualityIssues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

const CharacterPrimaryActions = ({
  cancellingGeneration,
  character,
  onCancelGeneration,
  onEdit,
  onRegenerate,
  onScore,
  regenerating,
  scoring,
}: {
  cancellingGeneration: boolean;
  character: CharacterDetail;
  onCancelGeneration?: ((id: string) => void) | undefined;
  onEdit: (id: string) => void;
  onRegenerate: (id: string) => void;
  onScore: (id: string) => void;
  regenerating: boolean;
  scoring: boolean;
}) => (
  <div className="mt-auto flex flex-wrap items-center gap-2">
    {character.status === "generating" && character.taskId ? (
      <Button
        aria-label="取消生成"
        disabled={cancellingGeneration}
        onClick={() => {
          onCancelGeneration?.(character.id);
        }}
        size="sm"
        type="button"
        variant="destructive"
      >
        <X aria-hidden className="size-4" data-icon="inline-start" />
        取消生成
      </Button>
    ) : null}
    <Button
      onClick={() => {
        onRegenerate(character.id);
      }}
      size="sm"
      type="button"
    >
      <RefreshCw aria-hidden className="size-4" data-icon="inline-start" />
      {regenerating ? "入队中…" : "重新生图"}
    </Button>
    <Button
      disabled={scoring}
      onClick={() => {
        onScore(character.id);
      }}
      size="sm"
      type="button"
      variant="outline"
    >
      <Gauge aria-hidden className="size-4" data-icon="inline-start" />
      {scoring ? "打分中…" : "打分"}
    </Button>
    <Button
      onClick={() => {
        onEdit(character.id);
      }}
      size="sm"
      type="button"
      variant="outline"
    >
      <SquarePen aria-hidden className="size-4" data-icon="inline-start" />
      编辑
    </Button>
    <span
      className={cn(
        "text-2xs ml-auto rounded-full px-2 py-0.5 font-medium",
        characterStatusClass(character.status),
      )}
    >
      {CHARACTER_STATUS_LABELS[character.status] ?? character.status}
    </span>
  </div>
);

export const CharacterDetailModal = (props: CharacterDetailModalProps) => {
  const {
    cancellingGeneration = false,
    character,
    deletingPortraits,
    history,
    historyError = null,
    historyLoading,
    onCancelGeneration,
    onClose,
    onDeleteSelectedPortraits,
    onEdit,
    onRegenerate,
    onRemove,
    onRetryHistory,
    onScore,
    onTogglePortraitSelection,
    open,
    regenerating,
    scoring,
    selectedPortraitUrls,
  } = props;
  const [portraitIndex, setPortraitIndex] = useState(0);
  /** 点历史条目时固定预览那张图；点候选缩略图时清空、回到候选预览。 */
  const [historyUrl, setHistoryUrl] = useState<string | null>(null);
  const portraits = character?.portraits ?? [];
  /* 候选列表最新在前（路由回写时新图插到最前），portraitUrl 恒等于第 0 张。 */
  const activePortrait = resolveActivePortrait(character, portraits, portraitIndex);
  const activeHistory = resolveActiveHistory(
    history,
    historyUrl,
    activePortrait,
    portraits,
    portraitIndex,
  );
  const selectHistory = (row: CharacterHistoryRow) => {
    setHistoryUrl(row.url);
    const index = findPortraitIndex(portraits, row);
    if (index !== -1) {
      setPortraitIndex(index);
    }
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
    >
      <DialogContent className="max-w-5xl">
        <DialogHeader>
          <DialogTitle>{character?.name ?? "角色详情"}</DialogTitle>
          <DialogDescription>{characterDetailSubtitle(character)}</DialogDescription>
        </DialogHeader>
        {character === null ? (
          <CharacterLoadingSkeleton />
        ) : (
          <div className="flex gap-4">
            <CharacterPortraitColumn
              activePortrait={activePortrait}
              character={character}
              historyUrl={historyUrl}
              onTogglePortraitSelection={onTogglePortraitSelection}
              portraits={portraits}
              selectedPortraitUrls={selectedPortraitUrls}
              setHistoryUrl={setHistoryUrl}
              setPortraitIndex={setPortraitIndex}
            />

            {/* ── 右：档案描述 + 标签 + 生成历史 + 操作 ── */}
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <div className="custom-scrollbar max-h-64 overflow-y-auto">
                <p className="text-ink-strong text-sm leading-relaxed whitespace-pre-wrap">
                  {character.description}
                </p>
              </div>
              {character.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {character.tags.map((tag) => (
                    <Badge key={tag} variant="secondary">
                      {tag}
                    </Badge>
                  ))}
                </div>
              ) : null}
              <CharacterQualityBlock character={character} />

              {/* ── 生成历史：选中候选看对应任务，下列全量条目可点选切换 ── */}
              <CharacterDetailHistorySection
                activeHistory={activeHistory}
                activePortrait={activePortrait}
                history={history}
                historyError={historyError}
                historyLoading={historyLoading}
                historyUrl={historyUrl}
                onRetryHistory={onRetryHistory}
                onSelectHistory={selectHistory}
              />

              <CharacterPrimaryActions
                cancellingGeneration={cancellingGeneration}
                character={character}
                onCancelGeneration={onCancelGeneration}
                onEdit={onEdit}
                onRegenerate={onRegenerate}
                onScore={onScore}
                regenerating={regenerating}
                scoring={scoring}
              />

              <CharacterDangerActions
                character={character}
                deletingPortraits={deletingPortraits}
                onDeleteSelectedPortraits={onDeleteSelectedPortraits}
                onRemove={onRemove}
                selectedPortraitUrls={selectedPortraitUrls}
              />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
