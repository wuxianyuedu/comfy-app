"use client";

/** 「代码成片」工作台（P4-C）：成片列表 + 合同编辑 + 逐镜渲染 + 资产目录 + 成片播放。
 *
 * 规范 17 §17.2 第③层：本文件只排版与转发事件，取数与动作全在
 * `./hooks/use-codefilm-workspace`（它再走 `codefilm-client`）。
 */
import { Clapperboard, Plus } from "lucide-react";

import { trimFixed } from "~/lib/number-format";
import { useMemo, useState } from "react";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { CAMERA_MOVE_IDS } from "~/lib/codefilm/builtin-camera-moves";
import { COMPOSITION_IDS } from "~/lib/codefilm/builtin-compositions";
import { scopeDraftIssues, type DraftPatch } from "~/lib/codefilm/draft-edit";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { Input } from "~/components/ui/input";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { Textarea } from "~/components/ui/textarea";
import { CodeFilmShotCard, COMPOSITION_LABEL, MOVE_LABEL } from "./CodeFilmShotCard";
import { CodeFilmCutEditor } from "./CodeFilmCutEditor";
import { AssetPalette } from "./AssetPalette";
import { useCodeFilmWorkspace } from "./hooks/use-codefilm-workspace";

/** 资产目录：内置注册表（合同只准引用这些 id），点一下把引用写进合同草稿。 */
export const CodeFilmWorkspace = () => {
  const c = useCodeFilmWorkspace();

  /* 结构化编辑的即时回显读草稿（不是已保存合同），保存 / 渲染的校验仍在服务端。 */
  const parsed = useMemo(() => {
    if (c.draft === "") {
      return null;
    }
    try {
      return codeFilmContractSchema.safeParse(JSON.parse(c.draft));
    } catch {
      return null;
    }
  }, [c.draft]);
  const shots = useMemo(() => (parsed?.success === true ? parsed.data.shots : []), [parsed]);
  const hasVrm =
    parsed?.success === true ? parsed.data.characters.some((ch) => Boolean(ch.modelRef)) : false;
  const cuts = parsed?.success === true ? parsed.data.timeline.cuts : [];
  const boundaries =
    parsed?.success === true
      ? parsed.data.timeline.shots.slice(0, -1).map((slice) => slice.endFrame)
      : [];
  const scoped = useMemo(
    () =>
      scopeDraftIssues(
        c.issues,
        shots.map((shot) => shot.id),
      ),
    [c.issues, shots],
  );
  const [batchLine, setBatchLine] = useState<"default" | "enhanced">("default");
  const [batchComposition, setBatchComposition] = useState("");
  const [batchMove, setBatchMove] = useState("");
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

            <CodeFilmCutEditor
              boundaries={boundaries}
              busy={c.busy}
              cuts={cuts}
              issuesByIndex={scoped.cutMessages}
              onRemove={(atFrame) => {
                c.applyPatch({ removeCutAtFrame: atFrame });
              }}
              onUpsert={(cut) => {
                c.applyPatch({ upsertCut: cut });
              }}
            />

            <div className="border-border-subtle flex flex-wrap items-center gap-2 rounded-xl border p-3">
              <span className="text-ink text-xs font-medium">批量镜头字段</span>
              <NativeSelect
                aria-label="批量线稿档位"
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "default" || value === "enhanced") {
                    setBatchLine(value);
                  }
                }}
                size="sm"
                value={batchLine}
              >
                <NativeSelectOption value="default">干净线稿</NativeSelectOption>
                <NativeSelectOption value="enhanced">增强线稿</NativeSelectOption>
              </NativeSelect>
              <NativeSelect
                aria-label="批量构图"
                onChange={(event) => {
                  setBatchComposition(event.target.value);
                }}
                size="sm"
                value={batchComposition}
              >
                <NativeSelectOption value="">不改构图</NativeSelectOption>
                {COMPOSITION_IDS.map((id) => (
                  <NativeSelectOption key={id} value={id}>
                    {COMPOSITION_LABEL[id]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label="批量运镜"
                onChange={(event) => {
                  setBatchMove(event.target.value);
                }}
                size="sm"
                value={batchMove}
              >
                <NativeSelectOption value="">不改运镜</NativeSelectOption>
                {CAMERA_MOVE_IDS.map((id) => (
                  <NativeSelectOption key={id} value={id}>
                    {MOVE_LABEL[id]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button
                disabled={c.busy}
                onClick={() => {
                  const composition = COMPOSITION_IDS.find((id) => id === batchComposition);
                  const move = CAMERA_MOVE_IDS.find((id) => id === batchMove);
                  c.applyPatch({
                    shotFields: {
                      lineQuality: batchLine,
                      ...(composition === undefined ? {} : { composition }),
                      ...(move === undefined ? {} : { move }),
                    },
                  });
                }}
                size="xs"
                variant="outline"
              >
                应用到全部镜头
              </Button>
            </div>

            <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="flex min-w-0 flex-col gap-3">
                <section className="flex flex-col gap-2">
                  <h3 className="text-ink text-sm font-medium">镜头</h3>
                  {shots.map((shot) => (
                    <CodeFilmShotCard
                      budget={{
                        fps: parsed?.success === true ? parsed.data.meta.fps : 24,
                        outlineOpacity:
                          parsed?.success === true
                            ? (parsed.data.render?.lineStyle?.opacity ?? 1)
                            : 1,
                        outlineWidth:
                          parsed?.success === true
                            ? (parsed.data.render?.lineStyle?.width ??
                              parsed.data.render?.outlineWidth ??
                              2)
                            : 2,
                      }}
                      composition={shot.cameraSpec?.composition}
                      description={shot.description}
                      durationSec={shot.duration}
                      frames={c.streamFrames}
                      hasCameraSpec={shot.cameraSpec !== undefined}
                      hasVrm={hasVrm}
                      issues={scoped.shotMessages.get(shot.id) ?? []}
                      key={shot.id}
                      lineQuality={shot.lineQuality}
                      move={shot.cameraSpec?.move?.moveRef}
                      onAdopt={(renderId) => {
                        void c.adopt(renderId);
                      }}
                      onCancel={(renderId) => {
                        void c.cancel(renderId);
                      }}
                      onFieldChange={(field, value) => {
                        const fields: DraftPatch["shotFields"] = { shotIds: [shot.id] };
                        if (field === "lineQuality") {
                          if (value === "default" || value === "enhanced") {
                            fields.lineQuality = value;
                          }
                        } else if (field === "composition") {
                          const found = COMPOSITION_IDS.find((id) => id === value);
                          if (found === undefined) {
                            fields.clearComposition = true;
                          } else {
                            fields.composition = found;
                          }
                        } else {
                          const found = CAMERA_MOVE_IDS.find((id) => id === value);
                          if (found === undefined) {
                            fields.clearMove = true;
                          } else {
                            fields.move = found;
                          }
                        }
                        c.applyPatch({ shotFields: fields });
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
                <AssetPalette
                  musicRef={
                    parsed?.success === true ? (parsed.data.render?.musicRef ?? null) : null
                  }
                  onPatch={c.applyPatch}
                />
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
