"use client";

import { useMemo, useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { textHandler } from "~/lib/form-props";
import { cn } from "~/lib/utils";
import type { useSeriesOrganizer } from "./hooks/use-series-organizer";

/* 改名输入是行内裸 input（无边框），必须靠焦点环表达焦点（评审 / 03 §3.16.2 第 9 条）；
 * 新建输入有边框，环之外再把边框提到品牌色，键盘焦点在两种形态下都看得见。 */
const RENAME_INPUT_CLASS =
  "min-h-6 flex-1 rounded-sm bg-transparent text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50";
const CREATE_INPUT_CLASS =
  "border-border bg-surface-1 focus-visible:border-primary-500/60 min-h-6 flex-1 rounded-lg border px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50";

/** 集级元数据编辑（FR-SR-05：简介 + 封面；title 在上方行内已改）。纯视图，变更走 `updateEpisodeMeta`。 */
const EpisodeMetaEditor = ({
  coverUrl,
  onSave,
  synopsis,
}: {
  coverUrl: string | null;
  onSave: (patch: { coverUrl?: string | null; synopsis?: string }) => void;
  synopsis: string;
}) => {
  const [syn, setSyn] = useState(synopsis);
  const [cover, setCover] = useState(coverUrl ?? "");
  return (
    <div className="border-border mt-1.5 flex flex-col gap-1.5 rounded-lg border border-dashed p-2">
      <Input
        aria-label="集简介"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        onBlur={(ev) => {
          if (ev.target.value !== synopsis) {
            onSave({ synopsis: ev.target.value });
          }
        }}
        onChange={(ev) => {
          setSyn(ev.target.value);
        }}
        placeholder="集简介（synopsis）"
        value={syn}
      />
      <Input
        aria-label="集封面"
        className="focus-visible:ring-primary-500/50 min-h-6 text-xs focus-visible:ring-2"
        onBlur={(ev) => {
          const next = ev.target.value.trim() === "" ? null : ev.target.value.trim();
          if (next !== (coverUrl ?? null)) {
            onSave({ coverUrl: next });
          }
        }}
        onChange={(ev) => {
          setCover(ev.target.value);
        }}
        placeholder="集封面（coverUrl，留空用缺省）"
        value={cover}
      />
    </div>
  );
};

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
              <input
                className={RENAME_INPUT_CLASS}
                defaultValue={s.title}
                onBlur={(e) => {
                  if (e.target.value && e.target.value !== s.title) {
                    c.renameSeries(s.id, e.target.value);
                  }
                }}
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
              <Button
                className="text-destructive h-7 px-2 text-xs"
                onClick={() => {
                  c.deleteSeries(s.id);
                }}
                variant="ghost"
              >
                删除
              </Button>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            className={CREATE_INPUT_CLASS}
            onChange={textHandler(setNewSeries)}
            placeholder="新系列名称"
            value={newSeries}
          />
          <Button
            className="h-8"
            disabled={!newSeries.trim() || c.seriesList === undefined}
            onClick={() => {
              c.createSeries(newSeries.trim());
              setNewSeries("");
            }}
            variant="primary-solid"
          >
            新建系列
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
                <input
                  className={RENAME_INPUT_CLASS}
                  defaultValue={se.title}
                  onBlur={(e) => {
                    if (e.target.value !== se.title) {
                      c.renameSeason(se.id, e.target.value);
                    }
                  }}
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
                <Button
                  className="text-destructive h-7 px-2 text-xs"
                  onClick={() => {
                    c.deleteSeason(se.id);
                  }}
                  variant="ghost"
                >
                  删除
                </Button>
              </div>
            ))}
          </div>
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
                c.createSeason(c.seriesId, newSeason.trim());
                setNewSeason("");
              }}
              variant="outline"
            >
              新建季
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
  projectId?: string;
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
                <input
                  className={RENAME_INPUT_CLASS}
                  defaultValue={e.title}
                  onBlur={(ev) => {
                    if (ev.target.value !== e.title) {
                      c.renameEpisode(e.id, ev.target.value);
                    }
                  }}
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
                <Button
                  className="text-destructive h-7 px-2 text-xs"
                  onClick={() => {
                    c.deleteEpisode(e.id);
                  }}
                  variant="ghost"
                >
                  删除
                </Button>
                <div className="basis-full">
                  <EpisodeMetaEditor
                    coverUrl={e.coverUrl ?? null}
                    onSave={(patch) => {
                      c.updateEpisodeMeta(e.id, patch);
                    }}
                    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                    synopsis={e.synopsis ?? ""}
                  />
                </div>
              </div>
            ))}
          </div>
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
                c.createEpisode(c.seasonId, newEpisode.trim());
                setNewEpisode("");
              }}
              variant="outline"
            >
              新建集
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
