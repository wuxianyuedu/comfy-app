"use client";

import { useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { textHandler } from "~/lib/form-props";
import { cn } from "~/lib/utils";
import { EpisodeMetaEditor } from "./EpisodeMetaEditor";
import { InlineRenameInput } from "./InlineRenameInput";
import { SeriesDeleteButton } from "./SeriesDeleteButton";
import { SeriesQueryError } from "./SeriesQueryError";
import type { useSeriesOrganizer } from "./hooks/use-series-organizer";

/* 改名输入是行内裸 input（无边框），必须靠焦点环表达焦点（评审 / 03 §3.16.2 第 9 条）；
 * 新建输入有边框，环之外再把边框提到品牌色，键盘焦点在两种形态下都看得见。 */
const RENAME_INPUT_CLASS =
  "min-h-6 flex-1 rounded-sm bg-transparent text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50";
const CREATE_INPUT_CLASS =
  "border-border bg-surface-1 focus-visible:border-primary-500/60 min-h-6 flex-1 rounded-lg border px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50";

export const SeriesOrganizerSeriesSection = ({
  c,
}: {
  c: ReturnType<typeof useSeriesOrganizer>;
}) => {
  const [newSeries, setNewSeries] = useState("");
  return (
    <>
      {/* ── 系列 ───────────────────────────────────── */}
      <div className="flex flex-col gap-2">
        <div className="text-ink-muted text-sm font-medium">系列</div>
        <div className="flex flex-col gap-1.5">
          {c.seriesList?.map((s) => (
            <div
              className={cn(
                "group flex items-center gap-2 rounded-lg border px-2 py-1.5",
                c.seriesId === s.id ? "border-border-strong bg-surface-2" : "border-border",
              )}
              key={s.id}
            >
              <InlineRenameInput
                ariaLabel="系列名称"
                className={RENAME_INPUT_CLASS}
                onRename={(title) => c.renameSeries(s.id, title)}
                value={s.title}
              />
              <Button
                className="h-7 px-2 text-xs"
                onClick={() => {
                  c.selectSeries(c.seriesId === s.id ? null : s.id);
                }}
                variant="ghost"
              >
                {c.seriesId === s.id ? "收起" : "展开"}
              </Button>
              <SeriesDeleteButton
                description={`删除系列「${s.title}」将连同其下所有季、集及角色关联一并永久删除，且不可恢复。`}
                onDelete={() => c.deleteSeries(s.id)}
                title="删除此系列？"
              />
            </div>
          ))}
        </div>
        <SeriesQueryError state={c.queryStates.seriesList} />
        <div className="flex items-center gap-2">
          <input
            className={CREATE_INPUT_CLASS}
            onChange={textHandler(setNewSeries)}
            placeholder="新系列名称"
            value={newSeries}
          />
          <Button
            className="h-8"
            disabled={!newSeries.trim() || c.seriesList === undefined || c.createSeriesPending}
            onClick={() => {
              const title = newSeries.trim();
              if (title === "") {
                return;
              }
              void c
                .createSeries(title)
                .then(() => {
                  setNewSeries("");
                })
                .catch(() => {
                  /* catch-ignore: 创建失败已由 mutation 的 onError toast 反馈，输入保留供重试 */
                });
            }}
            variant="primary-solid"
          >
            {c.createSeriesPending ? "创建中…" : "新建系列"}
          </Button>
        </div>
      </div>
    </>
  );
};

export const SeriesOrganizerSeasonSection = ({
  c,
}: {
  c: ReturnType<typeof useSeriesOrganizer>;
}) => {
  const [newSeason, setNewSeason] = useState("");
  return (
    <>
      {/* ── 季（选中系列后）─────────────────────────── */}
      {c.seriesId !== null && c.seriesId !== "" && (
        <div className="border-border flex flex-col gap-2 border-l-2 pl-3">
          <div className="text-ink-muted text-sm font-medium">季</div>
          <div className="flex flex-col gap-1.5">
            {c.seasons?.map((se) => (
              <div
                className={cn(
                  "group flex items-center gap-2 rounded-lg border px-2 py-1.5",
                  c.seasonId === se.id ? "border-border-strong bg-surface-2" : "border-border",
                )}
                key={se.id}
              >
                <span className="text-ink-faint w-6 text-xs">S{se.seasonNumber}</span>
                <InlineRenameInput
                  ariaLabel="季名称"
                  className={RENAME_INPUT_CLASS}
                  onRename={(title) => c.renameSeason(se.id, title)}
                  value={se.title}
                />
                <Button
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    c.selectSeason(c.seasonId === se.id ? null : se.id);
                  }}
                  variant="ghost"
                >
                  {c.seasonId === se.id ? "收起" : "展开"}
                </Button>
                <SeriesDeleteButton
                  description={`删除第 ${se.seasonNumber} 季「${se.title}」将连同其下所有集一并永久删除，且不可恢复。`}
                  onDelete={() => c.deleteSeason(se.id)}
                  title="删除此季？"
                />
              </div>
            ))}
          </div>
          <SeriesQueryError state={c.queryStates.seasons} />
          <div className="flex items-center gap-2">
            <input
              className={CREATE_INPUT_CLASS}
              onChange={textHandler(setNewSeason)}
              placeholder="新季名称（可空）"
              value={newSeason}
            />
            <Button
              className="h-8"
              disabled={c.seasons === undefined || c.createSeasonPending}
              onClick={() => {
                if (c.seriesId === null || c.seriesId === "") {
                  return;
                }
                void c
                  .createSeason(c.seriesId, newSeason.trim())
                  .then(() => {
                    setNewSeason("");
                  })
                  .catch(() => {
                    /* catch-ignore: 创建失败已由 mutation 的 onError toast 反馈，输入保留供重试 */
                  });
              }}
              variant="outline"
            >
              {c.createSeasonPending ? "创建中…" : "新建季"}
            </Button>
          </div>
        </div>
      )}
    </>
  );
};

export const SeriesOrganizerEpisodeSection = ({
  c,
  projectId,
}: {
  c: ReturnType<typeof useSeriesOrganizer>;
  projectId?: string | undefined;
}) => {
  const [newEpisode, setNewEpisode] = useState("");
  const [genWorkflow, setGenWorkflow] = useState("");
  const progressById = useMemo(
    () => new Map((c.seasonProgress ?? []).map((p) => [p.episodeId, p])),
    [c.seasonProgress],
  );
  return (
    <>
      {/* ── 集（选中季后）───────────────────────────── */}
      {c.seasonId !== null && c.seasonId !== "" && (
        <div className="border-border flex flex-col gap-2 border-l-2 pl-3">
          <div className="text-ink-muted text-sm font-medium">集</div>
          <div className="flex flex-col gap-1.5">
            {c.episodes?.map((e) => (
              <div
                className={cn(
                  "group flex flex-wrap items-center gap-2 rounded-lg border px-2 py-1.5",
                  c.episodeId === e.id ? "border-border-strong bg-surface-2" : "border-border",
                )}
                key={e.id}
              >
                <span className="text-ink-faint w-6 text-xs">E{e.episodeNumber}</span>
                <InlineRenameInput
                  ariaLabel="集名称"
                  className={RENAME_INPUT_CLASS}
                  onRename={(title) => c.renameEpisode(e.id, title)}
                  value={e.title}
                />
                {(() => {
                  const p = progressById.get(e.id);
                  if (!p) {
                    return null;
                  }
                  return (
                    <span className="text-ink-faint text-xs whitespace-nowrap">
                      {p.total === 0
                        ? "无镜"
                        : `生成 ${p.done}/${p.total}${p.failed ? ` · 失败 ${p.failed}` : ""}`}
                    </span>
                  );
                })()}
                {projectId !== undefined && projectId !== "" && (
                  <Button
                    className="h-7 px-2 text-xs"
                    onClick={() => {
                      c.selectEpisode(c.episodeId === e.id ? null : e.id);
                    }}
                    variant="ghost"
                  >
                    {c.episodeId === e.id ? "已选" : "选定"}
                  </Button>
                )}
                <SeriesDeleteButton
                  description={`删除第 ${e.episodeNumber} 集「${e.title}」${
                    projectId !== undefined && c.currentEp?.id === e.id
                      ? "（当前项目归属此集，项目归属也会移除）"
                      : ""
                  }，且不可恢复。`}
                  onDelete={() => c.deleteEpisode(e.id)}
                  title="删除此集？"
                />
                <div className="basis-full">
                  <EpisodeMetaEditor
                    coverUrl={e.coverUrl ?? null}
                    onSave={(patch) => {
                      return c.updateEpisodeMeta(e.id, patch);
                    }}
                    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                    synopsis={e.synopsis ?? ""}
                    targetDurationSec={e.targetDurationSec ?? null}
                  />
                </div>
              </div>
            ))}
          </div>
          <SeriesQueryError state={c.queryStates.episodes} />
          {/* FR-SR-05 ①：导出本季剧集交付清单（逐集成片 / 时长 / 分辨率 / 大小 / 字幕） */}
          <Button
            className="h-8"
            onClick={() => {
              if (c.seasonId !== null && c.seasonId !== "") {
                void c.exportDeliveryManifest(c.seasonId);
              }
            }}
            variant="outline"
          >
            导出交付清单
          </Button>
          <div className="flex items-center gap-2">
            <input
              className={CREATE_INPUT_CLASS}
              onChange={textHandler(setNewEpisode)}
              placeholder="新集标题（可空）"
              value={newEpisode}
            />
            <Button
              className="h-8"
              disabled={c.episodes === undefined || c.createEpisodePending}
              onClick={() => {
                if (c.seasonId === null || c.seasonId === "") {
                  return;
                }
                void c
                  .createEpisode(c.seasonId, newEpisode.trim())
                  .then(() => {
                    setNewEpisode("");
                  })
                  .catch(() => {
                    /* catch-ignore: 创建失败已由 mutation 的 onError toast 反馈，输入保留供重试 */
                  });
              }}
              variant="outline"
            >
              {c.createEpisodePending ? "创建中…" : "新建集"}
            </Button>
          </div>
          {projectId !== undefined &&
            projectId !== "" &&
            c.episodeId !== null &&
            c.episodeId !== "" && (
              <Button
                className="mt-1 h-8"
                onClick={() => {
                  if (c.episodeId !== null && c.episodeId !== "") {
                    c.assignCurrentProject(c.episodeId);
                  }
                }}
                variant="outline"
              >
                把当前项目归入此集
              </Button>
            )}

          {/* ── 整季生成（FR-SR-04）────────────────────── */}
          {projectId !== undefined && projectId !== "" && (
            <div className="border-border flex flex-col gap-2 border-l-2 pl-3">
              <div className="text-ink-muted text-sm font-medium">整季生成（FR-SR-04）</div>
              <div className="flex items-center gap-2">
                <NativeSelect
                  className="flex-1"
                  disabled={c.queryStates.workflows.error !== null}
                  onChange={(e) => {
                    setGenWorkflow(e.target.value);
                  }}
                  value={genWorkflow}
                >
                  <NativeSelectOption value="">选择工作流…</NativeSelectOption>
                  {(c.workflows ?? []).map((w) => (
                    <NativeSelectOption key={w.id} value={w.id}>
                      {w.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button
                  className="h-8"
                  disabled={!genWorkflow || c.batchGenerating}
                  onClick={() => {
                    if (genWorkflow) {
                      c.batchGenerateSeason(genWorkflow);
                    }
                  }}
                  variant="primary"
                >
                  {c.batchGenerating ? "提交中…" : "整季生成"}
                </Button>
              </div>
              <SeriesQueryError state={c.queryStates.workflows} />
              <span className="text-ink-faint text-xs">
                一次提交本季所有未完成的镜；已完成的镜不会重排（断点续跑）。
              </span>
            </div>
          )}
        </div>
      )}
    </>
  );
};
