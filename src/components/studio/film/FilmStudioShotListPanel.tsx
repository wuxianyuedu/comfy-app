"use client";
/* 影片工坊左栏：分镜列表（260px）。项目来源显示真实镜头
 * （缩略图 / 时长 / 状态 + 评审 / 退回重做入口）；项目还没有镜头时给空态
 * （不再拿样例顶替），剧本来源的样例时间轴则逐行标成「示例」（#6100）。 */
import { Clapperboard, ClipboardCheck, Plus, RotateCcw } from "lucide-react";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import type { FilmStudioController } from "../hooks/use-film-studio";
import { MODE_LABELS, STATUS_BADGE, type ShotListItem } from "./film-studio-config";

type FilmStudioShotListPanelProps = {
  c: FilmStudioController;
  isProjectSource: boolean;
  listShots: Array<ShotListItem>;
  onAddShot: () => void;
  /** 空态的主操作：去工坊的「镜头生图」阶段产一批镜头。 */
  onGoToShots: () => void;
  onReviewShot: (shot: ShotListItem) => void;
  onSelectShot: (id: string) => void;
  selectedShotId: string;
};

export const FilmStudioShotListPanel = ({
  c,
  listShots,
  selectedShotId,
  isProjectSource,
  onSelectShot,
  onAddShot,
  onGoToShots,
  onReviewShot,
}: FilmStudioShotListPanelProps) => {
  /* 项目来源但一条镜头都没有：给空态，**不**回落样例（#6100）。 */
  const projectEmpty = isProjectSource && listShots.length === 0;
  return (
    <aside
      aria-label="分镜列表"
      className="border-border-subtle bg-panel-deep flex w-65 shrink-0 flex-col border-r"
    >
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

      {/* 项目来源为空 ⇒ 空态（是什么 / 为什么 / 下一步）；剧本来源的样例列表在下方标「示例」。 */}
      {!isProjectSource && (
        <p className="text-ink-fainter border-border text-2xs mx-2 mt-2 rounded-lg border border-dashed px-2.5 py-2 leading-relaxed">
          演示镜头，仅供预览：成片按右栏「剧本 / 创意」自动分镜，这里的增删改不会进入成片。
        </p>
      )}

      {/* Shot items */}
      <div className="flex-1 flex-col gap-1.5 overflow-y-auto p-2">
        {projectEmpty ? (
          <EmptyState
            action={
              <Button onClick={onGoToShots} size="sm" variant="outline">
                <Clapperboard data-icon="inline-start" size={16} />
                去镜头生图
              </Button>
            }
            className="h-full"
            description="这个项目还没有产出镜头。去工坊的「镜头生图」阶段跑一批，成片工作室会自动读回。"
            icon={Clapperboard}
            title="还没有镜头"
            variant="panel"
          />
        ) : (
          listShots.map((shot) => {
            /* 样例行（剧本来源）不拿真实状态徽标冒充产出：只标「示例」（#6100）。 */
            const badge = isProjectSource ? STATUS_BADGE[shot.status] : null;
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
                      alt={`镜头缩略图：${shot.name}`}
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

                  {/* Status badge：真实镜头才带状态；样例行只有「示例」一档 */}
                  {badge === null ? (
                    <span className="text-4xs bg-subtle text-ink-fainter shrink-0 rounded-md px-1.5 py-0.5 font-medium">
                      示例
                    </span>
                  ) : (
                    <span
                      className={`text-4xs shrink-0 rounded-md px-1.5 py-0.5 font-medium ${badge.bg} ${badge.text}`}
                    >
                      {badge.label}
                    </span>
                  )}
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
          })
        )}
      </div>
    </aside>
  );
};
