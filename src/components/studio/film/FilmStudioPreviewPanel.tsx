"use client";
/* 影片工坊中栏的预览画布（16:9）：分辨率提示、生成中的品牌渐变进度条、
 * 完成后的成片播放器。没有成片时不伪造播放入口。 */
import { Film } from "lucide-react";

import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import { ProgressBar } from "~/components/ui/progress-bar";
import type { FilmStudioController } from "../hooks/use-film-studio";
import { filmPreviewSummary, STAGE_LABEL } from "./film-studio-config";
import { filmOutputSizeSummary } from "~/lib/film/film-output";

export type FilmStudioPreviewPanelProps = {
  /** 面板只消费这四块控制器读数——按 Pick 收窄，测试桩与复用方都不必背整个控制器。 */
  c: Pick<FilmStudioController, "film" | "size" | "fps" | "running">;
  /** 空态主操作：与顶栏「导出成片」同一动作（#6104）。 */
  exportDisabled?: boolean;
  onExport?: () => void;
};

export const FilmStudioPreviewPanel = ({
  c,
  exportDisabled = false,
  onExport,
}: FilmStudioPreviewPanelProps) => {
  /* 知情交付（ISSUE #4609）：部分镜头失败的影片照样合成出片（DONE），预览区
   * 顶部露出缺失说明——缺了几镜、用了几镜，别让用户拿到缺段的片子还当它完整。 */
  const { totalShotCount, failedShotCount, partialFailed, subtitleBurnError } = filmPreviewSummary(
    c.film,
  );

  return (
    <div className="border-border-subtle bg-canvas-deep relative mb-3 flex min-h-80 flex-1 items-center justify-center overflow-hidden rounded-2xl border">
      {/* Resolution hint：写尺寸表达（比例 + 档位），与全项目的尺寸口径一致。 */}
      <span className="text-ink-fainter bg-canvas-deep text-3xs absolute top-2.5 left-3 rounded px-2 py-0.5 font-mono">
        {filmOutputSizeSummary(c.size)} · {c.fps}fps
      </span>

      {/* 无成片且不在跑：不再留一整块空白画布（#6104）。 */}
      {c.film === null && !c.running && (
        <EmptyState
          action={
            onExport === undefined ? undefined : (
              <Button
                disabled={exportDisabled}
                onClick={onExport}
                size="sm"
                variant="primary-solid"
              >
                导出成片
              </Button>
            )
          }
          className="absolute inset-0"
          description={
            exportDisabled
              ? "先在右栏选择视频工作流（项目镜头来源还需项目里有镜头），按钮才可用。"
              : "先在右栏确认视频工作流，再导出成片。"
          }
          icon={Film}
          title="还没有成片"
          variant="panel"
        />
      )}

      {/* 影片进度覆盖层（生成中） */}
      {c.film && c.running && (
        <div className="absolute right-0 bottom-0 left-0 bg-black/75 px-4 py-2.5">
          <ProgressBar
            className="mb-1.5 text-xs"
            fillClassName="u-gradient-brand"
            label={
              <span className="text-ink-bright font-medium">{STAGE_LABEL[c.film.status]}</span>
            }
            trackClassName="bg-surface-2 h-1.5"
            value={c.film.progress}
          />
        </div>
      )}

      {/* 成片播放器（完成后） */}
      {c.film?.status === "DONE" && c.film.finalVideo !== null && c.film.finalVideo !== "" && (
        <MediaThumbnail
          alt="最终成片视频"
          as="video"
          autoPlay
          className="absolute inset-0 h-full w-full bg-black object-contain"
          controls
          src={c.film.finalVideo}
        />
      )}

      {/* 字幕烧录失败不许静默：成片状态直接标出「字幕未烧录」。 */}
      {subtitleBurnError !== null && (
        <div
          className="border-destructive/40 bg-destructive/20 text-destructive absolute right-3 bottom-3 left-3 rounded-lg border px-3 py-1.5 text-center text-xs font-medium"
          role="alert"
        >
          字幕未烧录：{subtitleBurnError}
        </div>
      )}

      {/* 部分镜头失败仍合成了成片：压在播放器上方的缺失说明（ISSUE #4609）。 */}
      {partialFailed && (
        <div className="border-warning/30 bg-warning/15 text-warning-strong absolute top-2.5 right-3 left-3 rounded-lg border px-3 py-1.5 text-center text-xs font-medium">
          {failedShotCount} 镜失败，已用其余 {totalShotCount - failedShotCount}{" "}
          镜合成；失败原因见影片日志
        </div>
      )}
    </div>
  );
};
