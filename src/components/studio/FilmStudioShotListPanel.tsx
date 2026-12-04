"use client";
/* 影片工坊左栏：分镜列表（260px）。项目来源显示真实镜头
 * （缩略图 / 时长 / 状态 + 评审 / 退回重做入口），否则维持样例时间轴。 */
import { ClipboardCheck, Plus, RotateCcw } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import type { FilmStudioController } from "./hooks/use-film-studio";
import { MODE_LABELS, STATUS_BADGE, type ShotListItem } from "./film-studio-config";

type FilmStudioShotListPanelProps = {
  c: FilmStudioController;
  isProjectSource: boolean;
  listShots: Array<ShotListItem>;
  onAddShot: () => void;
  onReviewShot: (shot: ShotListItem) => void;
  onSelectShot: (id: string) => void;
  selectedShotId: string;
};

export function FilmStudioShotListPanel({
  c,
  listShots,
  selectedShotId,
  isProjectSource,
  onSelectShot,
  onAddShot,
  onReviewShot,
}: FilmStudioShotListPanelProps) {
  return (
    <aside className="border-border-subtle bg-panel-deep flex w-65 shrink-0 flex-col border-r">
      {/* Header */}
      <div className="border-border-subtle flex h-11 items-center justify-between border-b px-4">
        <div className="flex items-center gap-2">
          <span className="text-ink-field text-sm font-semibold">分镜列表</span>
          <span className="text-ink-fainter text-2xs">{listShots.length} 镜头</span>
        </div>
        {!isProjectSource && (
          <Hint accessibleName label="新增镜头">
            <Button className="rounded-md" onClick={onAddShot} size="icon-xs" variant="primary">
              <Plus data-icon="inline-start" size={16} />
            </Button>
          </Hint>
        )}
      </div>

      {/* Shot items */}
      <div className="flex-1 flex-col gap-1.5 overflow-y-auto p-2">
        {listShots.map((shot) => {
          const badge = STATUS_BADGE[shot.status];
          const isSelected = shot.id === selectedShotId;
          return (
            <div
              className={`flex items-center gap-1 rounded-xl border transition-[border-color,background-color,box-shadow] ${
                isSelected
                  ? "border-primary-500/40 bg-primary-500/12 shadow-sm shadow-black/5 dark:shadow-black/10"
                  : "bg-card hover:border-border border-transparent"
              }`}
              key={shot.id}
            >
              <Button
                className="group flex h-auto min-w-0 flex-1 items-center gap-3 rounded-xl p-2.5 text-left font-normal"
                onClick={() => {
                  onSelectShot(shot.id);
                }}
                variant="ghost"
              >
                {/* Thumbnail：项目镜头有产出图则显缩略图，否则占位 */}
                {shot.thumbnailUrl !== undefined && shot.thumbnailUrl !== "" ? (
                  <MediaThumbnail
                    className="h-12 w-14 shrink-0 rounded-md object-cover"
                    src={shot.thumbnailUrl}
                  />
                ) : (
                  <div
                    className={`text-3xs flex h-12 w-14 shrink-0 items-center justify-center rounded-md ${
                      isSelected ? "u-selection text-ink" : "bg-subtle text-ink-fainter"
                    }`}
                  >
                    镜头缩略图
                  </div>
                )}

                {/* Info */}
                <div className="min-w-0 flex-1">
                  <TruncatedText
                    className={`block truncate text-xs font-medium ${isSelected ? "text-ink-field" : "text-ink-strong"}`}
                  >
                    {shot.name}
                  </TruncatedText>
                  <div className="mt-1 flex items-center gap-2">
                    <span className="text-ink-fainter text-3xs">{shot.duration}</span>
                    <span className="text-ink-fainter text-3xs">·</span>
                    <span className="text-ink-fainter text-3xs">{MODE_LABELS[shot.mode]}</span>
                  </div>
                </div>

                {/* Status badge */}
                <span
                  className={`text-4xs shrink-0 rounded-md px-1.5 py-0.5 font-medium ${badge.bg} ${badge.text}`}
                >
                  {badge.label}
                </span>
              </Button>

              {/* 项目镜头才给「退回让 AI 重做」入口（与画布镜头节点同源 requestShotRedo）。 */}
              {isProjectSource && (
                <>
                  <Hint accessibleName label="AI 评审这一镜（不合格可抽卡 / 改提示词重生成）">
                    <Button
                      className="text-ink-soft hover:bg-primary/15 shrink-0"
                      onClick={() => {
                        onReviewShot(shot);
                      }}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <ClipboardCheck data-icon="inline-start" size={16} />
                    </Button>
                  </Hint>
                  <Hint accessibleName label="退回让 AI 重做这一镜">
                    <Button
                      className="text-ink-soft hover:bg-primary/15 mr-1 shrink-0"
                      onClick={() => {
                        void c.redoShot(shot.id);
                      }}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <RotateCcw data-icon="inline-start" size={16} />
                    </Button>
                  </Hint>
                </>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
