"use client";

/** 「代码成片」工作台（P4-C）：成片列表 + 合同编辑 + 逐镜渲染 + 资产目录 + 成片播放。
 *
 * 规范 17 §17.2 第③层：本文件只排版与转发事件，取数与动作全在
 * `./hooks/use-codefilm-workspace`（它再走 `codefilm-client`）。
 */
import { Clapperboard, Plus } from "lucide-react";

import { trimFixed } from "~/lib/number-format";
import { useMemo } from "react";

import { BUILTIN_PALETTES, BUILTIN_SETS, BUILTIN_SKIES } from "~/lib/codefilm/builtins";
import { BUILTIN_CHARACTERS } from "~/lib/codefilm/builtin-characters";
import { BUILTIN_CAMERA_MOVES } from "~/lib/codefilm/builtin-camera-moves";
import { COMPOSITION_IDS } from "~/lib/codefilm/builtin-compositions";
import { LINE_STYLE_IDS } from "~/lib/codefilm/builtin-line-styles";
import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { CodeFilmShotCard } from "./CodeFilmShotCard";
import { useCodeFilmWorkspace } from "./hooks/use-codefilm-workspace";
import type { DraftPatch } from "~/lib/codefilm/draft-edit";

/** 资产目录：内置注册表（合同只准引用这些 id），点一下把引用写进合同草稿。 */
const LINE_STYLE_IDS_LABEL = {
  clean_anime: "干净动画",
  manga_ink: "漫画墨线",
  sketch: "速写",
} as const;

const AssetPalette = ({ onPatch }: { onPatch: (patch: DraftPatch) => void }) => {
  return (
    <section className="border-border-subtle rounded-xl border p-3">
      <h3 className="text-ink text-sm font-medium">程序化资产</h3>
      <p className="text-ink-soft mt-1 text-xs">点选即把引用写进左侧合同（保存后生效）。</p>
      <div className="mt-3 flex flex-col gap-3">
        <div>
          <p className="text-ink-muted text-2xs mb-1">角色</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_CHARACTERS.map((character) => (
              <Button
                key={character.id}
                onClick={() => {
                  onPatch({ addCharacterId: character.id });
                }}
                size="xs"
                variant="outline"
              >
                {character.name || character.id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">线稿样式</p>
          <div className="flex flex-wrap gap-1">
            {LINE_STYLE_IDS.map((id) => (
              <Button
                key={id}
                onClick={() => {
                  onPatch({ lineStylePreset: id });
                }}
                size="xs"
                variant="outline"
              >
                {LINE_STYLE_IDS_LABEL[id]}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">运镜（全部镜头）</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_CAMERA_MOVES.map((move) => (
              <Button
                key={move.id}
                onClick={() => {
                  onPatch({ cameraMoveRef: move.id });
                }}
                size="xs"
                variant="outline"
              >
                {move.label}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">构图（全部镜头）</p>
          <div className="flex flex-wrap gap-1">
            {COMPOSITION_IDS.map((id) => (
              <Button
                key={id}
                onClick={() => {
                  onPatch({ composition: id });
                }}
                size="xs"
                variant="outline"
              >
                {id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">配色</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_PALETTES.map((palette) => (
              <Button
                key={palette.id}
                onClick={() => {
                  onPatch({ paletteRef: palette.id });
                }}
                size="xs"
                variant="outline"
              >
                {palette.id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">天穹</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_SKIES.map((sky) => (
              <Button
                key={sky.id}
                onClick={() => {
                  onPatch({ skyRef: sky.id });
                }}
                size="xs"
                variant="outline"
              >
                {sky.id}
              </Button>
            ))}
          </div>
        </div>
        <div>
          <p className="text-ink-muted text-2xs mb-1">场景预设</p>
          <div className="flex flex-wrap gap-1">
            {BUILTIN_SETS.map((set) => (
              <Button
                key={set.id}
                onClick={() => {
                  onPatch({ addSetRef: set.id });
                }}
                size="xs"
                variant="outline"
              >
                {set.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};

export const CodeFilmWorkspace = () => {
  const c = useCodeFilmWorkspace();

  /* 合同列在这里解析一次（UI 只需要镜头表与 fps 做展示；保存 / 渲染的校验仍在服务端）。 */
  const parsed = useMemo(() => {
    const raw = c.detail?.film.contract;
    return raw === undefined ? null : codeFilmContractSchema.safeParse(raw);
  }, [c.detail?.film.contract]);
  const shots = parsed?.success === true ? parsed.data.shots : [];
  const rendersByShot = useMemo(() => {
    const map = new Map<string, NonNullable<typeof c.detail>["renders"]>();
    for (const row of c.detail?.renders ?? []) {
      const list = map.get(row.shotId) ?? [];
      list.push(row);
      map.set(row.shotId, list);
    }
    return map;
  }, [c.detail?.renders]);

  return (
    <div className="flex h-full min-h-0 gap-4 p-4">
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

      <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto">
        {c.detail === undefined ? (
          <EmptyState
            action={
              <Button
                disabled={c.busy}
                onClick={() => {
                  void c.createFilm();
                }}
                size="sm"
              >
                新建代码成片
              </Button>
            }
            description={c.filmsLoading ? "正在读取…" : "左侧选一部，或点「新建」。"}
            icon={Clapperboard}
            title="选一部代码成片"
          />
        ) : (
          <>
            <header className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="成片标题"
                className="max-w-64"
                onChange={(event) => {
                  c.setTitle(event.target.value);
                }}
                value={c.title}
              />
              <Badge variant="outline">v{c.detail.film.version}</Badge>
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

            {c.issues.length > 0 && (
              <ul className="border-destructive/30 bg-destructive/5 rounded-lg border px-3 py-2">
                {c.issues.map((issue) => (
                  <li className="text-destructive text-xs" key={issue.path}>
                    {issue.path}：{issue.message}
                  </li>
                ))}
              </ul>
            )}

            <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="flex min-w-0 flex-col gap-3">
                <section className="flex flex-col gap-2">
                  <h3 className="text-ink text-sm font-medium">镜头</h3>
                  {shots.map((shot) => (
                    <CodeFilmShotCard
                      description={shot.description}
                      durationSec={shot.duration}
                      frames={c.streamFrames}
                      key={shot.id}
                      onAdopt={(renderId) => {
                        void c.adopt(renderId);
                      }}
                      onCancel={(renderId) => {
                        void c.cancel(renderId);
                      }}
                      onRender={() => {
                        void c.renderShot(shot.id);
                      }}
                      renders={rendersByShot.get(shot.id) ?? []}
                      shotId={shot.id}
                    />
                  ))}
                </section>

                <section>
                  <h3 className="text-ink mb-1 text-sm font-medium">合同（JSON）</h3>
                  <Textarea
                    aria-label="制片合同 JSON"
                    className="min-h-72 font-mono text-xs"
                    onChange={(event) => {
                      c.setDraft(event.target.value);
                    }}
                    spellCheck={false}
                    value={c.draft}
                  />
                </section>
              </div>

              <div className="flex min-w-0 flex-col gap-3">
                <AssetPalette onPatch={c.applyPatch} />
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
                    c.detail.film.finalVideo === null ? (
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
                        src={c.detail.film.finalVideo}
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
                        src={c.composed.outputUrl}
                      />
                    </>
                  )}
                </section>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
