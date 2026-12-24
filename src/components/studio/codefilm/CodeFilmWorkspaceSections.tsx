"use client";

import { Plus } from "lucide-react";
import { trimFixed } from "~/lib/number-format";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Input } from "~/components/ui/input";
import { AssetPalette } from "./AssetPalette";
import type { useCodeFilmWorkspace } from "./hooks/use-codefilm-workspace";

type WorkspaceController = ReturnType<typeof useCodeFilmWorkspace>;

/** 左侧成片列表栏。 */
export const CodeFilmWorkspaceSidebar = ({ c }: { c: WorkspaceController }) => {
  return (
    <aside className="flex w-56 shrink-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-ink text-sm font-semibold">代码成片</h2>
        <Button
          aria-label="新建代码成片"
          disabled={c.busy}
          onClick={() => {
            void c.createFilm();
          }}
          size="xs"
          variant="outline"
        >
          <Plus aria-hidden data-icon="inline-start" size={14} />
          新建
        </Button>
      </div>
      <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto">
        {(c.films ?? []).map((film) => (
          <li key={film.id}>
            <Button
              className={`h-auto w-full flex-col items-start gap-0.5 px-2 py-1.5 text-left text-xs font-normal ${
                film.id === c.selectedId ? "u-selection-tone text-ink" : ""
              }`}
              onClick={() => {
                c.select(film.id);
              }}
              variant="ghost"
            >
              <span className="block w-full truncate">{film.title}</span>
              <span className="text-ink-fainter text-2xs block font-normal">
                v{film.version} · {new Date(film.updatedAt).toLocaleString()}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {c.films !== undefined && c.films.length === 0 && !c.filmsLoading && (
        <EmptyState
          description="新建一部，从内置两镜模板开始。"
          minHeightClass="min-h-24"
          title="还没有代码成片"
          variant="hint"
        />
      )}
    </aside>
  );
};

/** 成片标题与操作工具条。 */
export const CodeFilmWorkspaceHeader = ({
  c,
  version,
}: {
  c: WorkspaceController;
  version: number;
}) => {
  return (
    <header className="flex flex-wrap items-center gap-2">
      <Input
        aria-label="成片标题"
        className="max-w-64"
        onChange={(event) => {
          c.setTitle(event.target.value);
        }}
        value={c.title}
      />
      <Badge variant="outline">v{version}</Badge>
      <Button
        disabled={c.busy}
        onClick={() => {
          void c.validateDraft();
        }}
        size="sm"
        variant="outline"
      >
        校验
      </Button>
      <Button
        disabled={c.busy}
        onClick={() => {
          void c.saveDraft();
        }}
        size="sm"
        variant="secondary"
      >
        保存
      </Button>
      <Button
        disabled={c.busy}
        onClick={() => {
          void c.quickPreview();
        }}
        size="sm"
        variant="outline"
      >
        快速预览
      </Button>
      <Button
        disabled={c.busy}
        onClick={() => {
          void c.compose();
        }}
        size="sm"
      >
        合成成片
      </Button>
      {c.notice !== null && <span className="text-ink-soft text-xs">{c.notice}</span>}
    </header>
  );
};

/** 右侧资产目录与成片预览区。 */
export const CodeFilmWorkspaceOutput = ({
  c,
  detail,
  musicRef,
  paperMode,
}: {
  c: WorkspaceController;
  detail: NonNullable<WorkspaceController["detail"]>;
  musicRef: Parameters<typeof AssetPalette>[0]["musicRef"];
  paperMode: Parameters<typeof AssetPalette>[0]["paperMode"];
}) => {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <AssetPalette musicRef={musicRef} onPatch={c.applyPatch} paperMode={paperMode} />
      <section className="border-border-subtle rounded-xl border p-3">
        <h3 className="text-ink text-sm font-medium">成片</h3>
        {c.preview !== null && (
          <MediaThumbnail
            alt="快速预览（three）"
            as="video"
            className="mt-2 max-h-56 w-full rounded-lg"
            controls
            fallback="placeholder"
            src={c.preview}
          />
        )}
        {c.composed === null ? (
          detail.film.finalVideo === null ? (
            <EmptyState
              description="所有镜头都渲染并采用后，点上方「合成成片」。"
              minHeightClass="min-h-24"
              title="还没有成片"
              variant="hint"
            />
          ) : (
            <MediaThumbnail
              alt="当前成片"
              as="video"
              className="mt-2 max-h-56 w-full rounded-lg"
              controls
              fallback="placeholder"
              muted={false}
              src={detail.film.finalVideo}
            />
          )
        ) : (
          <>
            <p className="text-ink-soft mt-1 text-xs">
              本次合成 · {trimFixed(c.composed.durationSec, 2) ?? "?"}s
            </p>
            <MediaThumbnail
              alt="合成成片"
              as="video"
              className="mt-2 max-h-56 w-full rounded-lg"
              controls
              fallback="placeholder"
              muted={false}
              src={c.composed.outputUrl}
            />
          </>
        )}
      </section>
    </div>
  );
};
