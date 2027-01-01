"use client";

import { Dialog, DialogContent } from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { OVERLAY_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { comfyImageUrl } from "~/lib/media/media-url";
import type { TaskGalleryImage } from "~/lib/media/task-images-client";
import type { ContentAssetGallery } from "./hooks/use-content-asset-gallery";

export const ContentAssetGalleryDialog = ({
  gallery,
  images,
}: {
  gallery: ContentAssetGallery;
  images: Array<TaskGalleryImage>;
}) => {
  if (images.length === 0) {
    return null;
  }
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          gallery.setOpen(false);
        }
      }}
      open={gallery.open}
    >
      <DialogContent
        aria-label="图片画廊"
        className="bg-transparent p-0 ring-0"
        popupClassName="flex max-w-none items-center justify-center bg-transparent"
        showCloseButton={false}
      >
        <Hint accessibleName label="关闭">
          <Button
            aria-label="关闭"
            className="bg-subtle text-ink-soft hover:bg-surface-2 absolute top-4 right-4 rounded-full hover:text-white"
            onClick={(event) => {
              event.stopPropagation();
              gallery.setOpen(false);
            }}
            size="icon"
            variant="ghost"
          >
            <X data-icon="inline-start" size={16} />
          </Button>
        </Hint>

        <MediaThumbnail
          alt={`图片 ${gallery.index + 1}/${images.length}`}
          className={`border-border-strong ${OVERLAY_MAX_HEIGHT} max-w-[85vw] rounded-lg border object-contain shadow-2xl`}
          onClick={(event) => {
            event.stopPropagation();
          }}
          src={comfyImageUrl({
            filename: images[gallery.index]?.localPath ?? "",
          })}
        />

        {images.length > 1 && (
          <>
            <Hint accessibleName label="上一张" wrap>
              <Button
                aria-label="上一张"
                className="bg-subtle text-ink-soft hover:bg-surface-2 absolute top-1/2 left-4 -translate-y-1/2 rounded-full hover:text-white"
                disabled={images.length <= 1}
                onClick={(event) => {
                  event.stopPropagation();
                  gallery.setIndex((index) => (index - 1 + images.length) % images.length);
                }}
                size="icon-lg"
                variant="ghost"
              >
                <ChevronLeft data-icon="inline-start" size={18} />
              </Button>
            </Hint>
            <Hint accessibleName label="下一张" wrap>
              <Button
                aria-label="下一张"
                className="bg-subtle text-ink-soft hover:bg-surface-2 absolute top-1/2 right-4 -translate-y-1/2 rounded-full hover:text-white"
                disabled={images.length <= 1}
                onClick={(event) => {
                  event.stopPropagation();
                  gallery.setIndex((index) => (index + 1) % images.length);
                }}
                size="icon-lg"
                variant="ghost"
              >
                <ChevronRight data-icon="inline-start" size={18} />
              </Button>
            </Hint>
            <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-3">
              <span className="tabular-ns text-2xs rounded-full bg-black/70 px-3 py-1 font-medium text-white/90">
                {gallery.index + 1} / {images.length}
              </span>
              <div className="bg-subtle flex gap-1.5 overflow-hidden rounded-full p-1">
                {images.map((img, i) => (
                  <Hint accessibleName key={img.id} label={`第 ${i + 1} 张`}>
                    <Button
                      className={`h-auto w-6 shrink-0 overflow-hidden rounded-full border-2 p-0 hover:bg-transparent ${
                        i === gallery.index
                          ? "border-primary opacity-100"
                          : "border-transparent opacity-50 hover:opacity-80"
                      }`}
                      onClick={(event) => {
                        event.stopPropagation();
                        gallery.setIndex(i);
                      }}
                      size="icon-xs"
                      variant="ghost"
                    >
                      <MediaThumbnail
                        alt=""
                        className="h-full w-full object-cover"
                        src={comfyImageUrl({ filename: img.localPath })}
                      />
                    </Button>
                  </Hint>
                ))}
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
