"use client";

/**
 * 画风库侧栏的单行预设卡（缩略图 + 名称 + 说明 + 标签），从 `StyleLibrary` 抽出来
 * 单独成文件：一是把「最近生成结果」缩略图接进来（与共用视图的 `PresetRow` 同款），
 * 二是让原本超长的视图按职责拆薄（规范 §12.6 的文件长度约束）。只吃 props，不碰取数。
 */
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { TruncatedText } from "~/components/ui/truncated-text";
import { Toggle } from "~/components/ui/toggle";

import type { StyleItem } from "./hooks/use-style-library";

export const StyleRow = ({
  onToggle,
  selected,
  style,
  thumb,
}: {
  onToggle: (slug: string) => void;
  selected: boolean;
  style: StyleItem;
  /** 该画风最近一次生成成功的成品图（没生成过就没有）。 */
  thumb?: string | undefined;
}) => {
  return (
    <Toggle
      aria-description="选择画风"
      className="h-auto w-full flex-col items-start gap-0.5 px-3 py-2 text-left whitespace-normal"
      onPressedChange={() => {
        onToggle(style.slug);
      }}
      pressed={selected}
      variant="chip"
    >
      {/* 「最近生成结果」缩略图（维度 B · Stage 2）：装饰性图（可访问名已在文案里）。 */}
      {thumb !== undefined && thumb !== "" ? (
        <MediaThumbnail
          alt=""
          className="aspect-[3/4] w-full rounded-md object-cover"
          src={thumb}
        />
      ) : null}
      <TruncatedText className="block w-full truncate text-sm font-medium">
        {style.name}
      </TruncatedText>
      <span className="text-ink-muted block w-full text-xs leading-snug">{style.description}</span>
      {style.tags.length > 0 && (
        <TruncatedText className="text-ink-muted text-2xs block w-full truncate">
          {style.tags.join(" · ")}
        </TruncatedText>
      )}
    </Toggle>
  );
};
