"use client";

/** 「代码成片」工作台（P4-C）：成片列表 + 合同编辑 + 逐镜渲染 + 资产目录 + 成片播放。
 *
 * 规范 17 §17.2 第③层：本文件只排版与转发事件，取数与动作全在
 * `./hooks/use-codefilm-workspace`（它再走 `codefilm-client`）。
 */
import { Clapperboard } from "lucide-react";

import { useMemo, useState } from "react";

import { codeFilmContractSchema } from "~/lib/codefilm/contract-schema";
import { resolveLineStyle } from "~/lib/codefilm/builtin-line-styles";
import { CAMERA_MOVE_IDS } from "~/lib/codefilm/builtin-camera-moves";
import { COMPOSITION_IDS } from "~/lib/codefilm/builtin-compositions";
import { scopeDraftIssues, type DraftPatch } from "~/lib/codefilm/draft-edit";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import {
  CodeFilmWorkspaceHeader,
  CodeFilmWorkspaceOutput,
  CodeFilmWorkspaceSidebar,
} from "./CodeFilmWorkspaceSections";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { Textarea } from "~/components/ui/textarea";
import { CodeFilmShotCard, COMPOSITION_LABEL, MOVE_LABEL } from "./CodeFilmShotCard";
import { CodeFilmCutEditor } from "./CodeFilmCutEditor";
import { useCodeFilmWorkspace } from "./hooks/use-codefilm-workspace";

export const CodeFilmWorkspace = () => {
  const c = useCodeFilmWorkspace();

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
  const musicRef = parsed?.success === true ? (parsed.data.render?.musicRef ?? null) : null;
  const render = parsed?.success === true ? parsed.data.render : undefined;
  const lineStyle = resolveLineStyle(render?.lineStyle, render?.outlineWidth ?? 2);
  const budget = {
    fps: parsed?.success === true ? parsed.data.meta.fps : 24,
    outlineOpacity: lineStyle.opacity,
    outlineWidth: lineStyle.width,
  };
  const paperMode = lineStyle.paperGrain > 0 ? lineStyle.paperMode : null;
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
  const applyBatch = () => {
    const composition = COMPOSITION_IDS.find((id) => id === batchComposition);
    const move = CAMERA_MOVE_IDS.find((id) => id === batchMove);
    c.applyPatch({
      shotFields: {
        lineQuality: batchLine,
        ...(composition ? { composition } : {}),
        ...(move ? { move } : {}),
      },
    });
  };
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
      <CodeFilmWorkspaceSidebar c={c} />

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
            <CodeFilmWorkspaceHeader c={c} version={c.detail.film.version} />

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
              <Button disabled={c.busy} onClick={applyBatch} size="xs" variant="outline">
                应用到全部镜头
              </Button>
            </div>

            <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="flex min-w-0 flex-col gap-3">
                <section className="flex flex-col gap-2">
                  <h3 className="text-ink text-sm font-medium">镜头</h3>
                  {shots.map((shot) => (
                    <CodeFilmShotCard
                      budget={budget}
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

              <CodeFilmWorkspaceOutput
                c={c}
                detail={c.detail}
                musicRef={musicRef}
                paperMode={paperMode}
              />
            </div>
          </>
        )}
      </main>
    </div>
  );
};
