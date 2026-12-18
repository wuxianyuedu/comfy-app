"use client";

/* ── 任务详情的「产物」段：产物网格 + 原图对比 ──
 * 从 HistoryDetailModal 抽出的子件（规范 §12.6 R5 的出口：弹窗本体顶在收缩棘轮
 * 上限，而这一段自带完整职责 —— 列表、点开大图、下载角标、原图对比）。
 * 渲染口径与抽出前逐字相同：视频走 ViewableVideo、特效序列走 SpriteSequenceView、
 * 其余走 ViewableImage；对比段只在「有非视频产物 + 有参考图」时出现。 */

import { ViewableImage } from "~/components/ui/image-viewer";
import { MediaCompare } from "~/components/ui/media-compare";
import { ViewableVideo } from "~/components/ui/video-viewer";
import { SpriteSequenceView } from "~/components/studio/effects/SpriteSheetPreview";
import { isVideo } from "~/lib/media/media";
import { mediaPreviewUrl } from "~/lib/media/media-url";
import type { SpriteSheetParams } from "~/lib/media/sprite-sheet-params";
import type { TaskDetail } from "./history-types";

type ProductImage = TaskDetail["images"][number];

export const HistoryProductsSection = ({
  images,
  referenceImages,
  sprite,
}: {
  images: Array<ProductImage>;
  /** 本次任务实际用到的参考图文件名（去重保序，与上面「参考图」块同一份派生）。 */
  referenceImages: Array<string>;
  /** 特效序列参数：有值时产物按序列播，而不是当普通图。 */
  sprite: SpriteSheetParams | null;
}) => {
  if (images.length === 0) {
    return <p className="text-ink-muted text-sm">该任务没有生成图像。</p>;
  }
  /* 对比档的「结果」：第一张**非视频**产物 —— 视频没有可对齐的静态原图口径。 */
  const after = images.find((img) => img.localPath !== "" && !isVideo(img.localPath))?.localPath;
  /* 原图候选经 `mediaPreviewUrl` 走 /api/images 代理回读；取不到地址的条目直接丢，
   * 不给下拉留一枚空白选项。 */
  const before = referenceImages
    .map((name, index) => ({ label: `原图 ${index + 1}`, src: mediaPreviewUrl(name) }))
    .filter((item): item is { label: string; src: string } => item.src !== null);
  return (
    <>
      <div className="flex items-center gap-2">
        <p className="text-ink-muted text-xs font-semibold">产物</p>
        <span className="text-ink-fainter text-2xs ml-auto">{`${String(images.length)} 张`}</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {images.map((img, index) => (
          <div
            className="group border-border-subtle relative overflow-hidden rounded-xl border"
            key={img.localPath}
          >
            {/* 每一张产物都可以点开查看（图片走缩放 / 拖拽平移；视频走原生控件）——
                缩略图是方形的 `object-cover`，看不到完整画面。 */}
            {isVideo(img.localPath) ? (
              <ViewableVideo
                alt="任务产物"
                className="h-44 w-full object-cover"
                label={`任务产物 ${index + 1}`}
                src={img.localPath}
              />
            ) : sprite === null ? (
              <ViewableImage
                alt="任务产物"
                className="h-44 w-full object-cover"
                label={`任务产物 ${index + 1}`}
                src={img.localPath}
              />
            ) : (
              <SpriteSequenceView sprite={sprite} src={img.localPath} />
            )}
            <a
              className="bg-surface-2 text-ink hover:bg-surface-2 text-2xs focus-visible:ring-primary/60 absolute top-2 right-2 inline-flex min-h-6 min-w-6 items-center justify-center rounded px-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:outline-none [@media(hover:none)]:opacity-100"
              download
              href={img.localPath}
            >
              {isVideo(img.localPath) ? "下载视频" : "下载"}
            </a>
          </div>
        ))}
      </div>
      {after !== undefined && before.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <p className="text-ink-muted text-xs font-semibold">原图对比</p>
            <span className="text-ink-fainter text-2xs ml-auto">分隔线 / 并排 / 叠合三档可切</span>
          </div>
          <MediaCompare after={after} before={before} />
        </div>
      )}
    </>
  );
};
