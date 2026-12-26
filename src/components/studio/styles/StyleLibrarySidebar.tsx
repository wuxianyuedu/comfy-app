"use client";

// 风格库左栏（从 StyleLibrary 抽出的纯展示组件）：搜索 + 新建入口 + 多选计数 +
// 新建表单 + 加载 / 错误 / 空态 / 画风列表。状态与回调整理在 controller 里。

import { Plus, Search, Upload } from "lucide-react";

import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { FilePickerButton } from "~/components/ui/file-picker";
import { Input } from "~/components/ui/input";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { Skeleton } from "~/components/ui/skeleton";
import { cn } from "~/lib/utils";

import type { useStyleLibrary } from "./hooks/use-style-library";
import { NewStyleForm } from "./StyleLibraryParts";
import { StyleRow } from "./StyleRow";

export const StyleLibrarySidebar = ({
  chosenCount,
  c,
  thumbs,
}: {
  /** 画风库 controller（`useStyleLibrary` 的返回值）。 */
  c: ReturnType<typeof useStyleLibrary>;
  chosenCount: number;
  /** 该画风最近一次生成成功的成品图（按 slug）。 */
  thumbs: Record<string, string>;
}) => {
  return (
    /* ── 左栏：画风搜索 + 多选 ── */
    <aside className="w-full shrink-0 lg:w-72">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="text-ink-muted absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
          />
          <Input
            aria-label="搜索画风提示词"
            className="pl-8"
            onChange={(event) => {
              c.setSearch(event.target.value);
            }}
            placeholder="搜索画风 / 提示词 / 标签"
            value={c.search}
          />
        </div>
        <Button
          aria-label="新建画风"
          onClick={() => {
            c.setDraftOpen(!c.draftOpen);
          }}
          size="icon"
          variant="outline"
        >
          <Plus className="size-4" data-icon="inline-start" />
        </Button>
        <FilePickerButton
          accept=".md,text/markdown"
          aria-label="导入 SKILL.md"
          disabled={c.packageBusy}
          inputProps={{ "aria-label": "选择技能包文件" }}
          onPick={(file) => {
            void c.installPackageFile(file);
          }}
          size="icon"
          variant="outline"
        >
          <Upload className="size-4" data-icon="inline-start" />
        </FilePickerButton>
      </div>
      {c.packageNotice !== "" && (
        <p className="text-ink-muted text-2xs mt-1.5">{c.packageNotice}</p>
      )}

      <div className="text-ink-muted my-2 flex items-center justify-between text-xs">
        <span>
          已选 {chosenCount} / {c.styles.length} 种画风
        </span>
        <span className="flex gap-2">
          <Button
            onClick={() => {
              c.selectAll();
            }}
            size="xs"
            variant="ghost"
          >
            全选
          </Button>
          <Button
            onClick={() => {
              c.clearAll();
            }}
            size="xs"
            variant="ghost"
          >
            清空
          </Button>
          {c.selectedSlugs.length === 1 && (
            <Button
              disabled={c.packageBusy}
              onClick={() => {
                void c.exportPackage(c.selectedSlugs[0] ?? "");
              }}
              size="xs"
              variant="ghost"
            >
              导出 SKILL.md
            </Button>
          )}
        </span>
      </div>

      {c.draftOpen && (
        <NewStyleForm
          createError={c.createError}
          creating={c.creating}
          draft={c.draft}
          onCancel={() => {
            c.setDraftOpen(false);
          }}
          onChange={(patch) => {
            c.setDraft({ ...c.draft, ...patch });
          }}
          onSubmit={() => {
            void c.createStyle();
          }}
        />
      )}

      <div className={cn("flex flex-col gap-1 overflow-y-auto pr-1", EMBEDDED_SCROLL_MAX_HEIGHT)}>
        {c.loading && (
          <div aria-label="正在读取画风" className="flex flex-col gap-1" role="status">
            {[0, 1, 2, 3, 4].map((i) => (
              <div
                className="border-border bg-subtle/40 flex flex-col gap-1.5 rounded-xl border px-3 py-2"
                key={i}
              >
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))}
          </div>
        )}
        {!c.loading && c.loadError !== "" && (
          <EmptyState
            action={
              <Button onClick={c.reload} size="sm" type="button" variant="outline">
                重试
              </Button>
            }
            className="py-6"
            description={c.loadError}
            minHeightClass="min-h-40"
            title="画风列表读取失败"
            variant="error"
          />
        )}
        {!c.loading && c.loadError === "" && c.styles.length === 0 && (
          <div className="flex flex-col items-start gap-2 py-2">
            <p className="text-ink-soft text-xs">
              没有匹配「{c.search}」的画风，试试别的关键词或新建一个。
            </p>
            <Button
              onClick={() => {
                c.setSearch("");
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              清空搜索
            </Button>
          </div>
        )}
        {c.styles.map((style) => (
          <StyleRow
            key={style.slug}
            onToggle={c.toggleStyle}
            selected={c.selectedSlugs.includes(style.slug)}
            style={style}
            thumb={thumbs[style.slug]}
          />
        ))}
      </div>
    </aside>
  );
};
