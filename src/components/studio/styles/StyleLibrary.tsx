"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

/**
 * `StyleLibrary` — 风格库页（ISSUE #5069）。
 *
 * 左栏：可搜索的画风列表（复用 Skill 系统的 12 条内置画风种子 + 用户自建），
 * 勾选多个画风做对比；右栏：同一份基础提示词（用户输入 + 动漫角色 + 场景）
 * 套用每个画风分别生图，结果并排展示。画风的新建走 `skill.create`，新增只加
 * 一条数据、不改代码。取数与生成编排都在 `hooks/use-style-library`，本文件
 * 只做组合与弹层（规范 17 §17.2 第④层）。
 */
import { useState } from "react";
import { Plus, Search } from "lucide-react";

import { AddToAssetLibraryDialog } from "~/components/studio/assets/AddToAssetLibraryDialog";
import type { AssetCandidate } from "~/components/studio/assets/hooks/use-asset-library";
import {
  ResearchResultToolbar,
  type ResearchToolbarResult,
} from "~/components/studio/research/ResearchResultToolbar";
import { readPresetThumbs } from "~/components/studio/research/research-preset-thumbs";
import {
  buildResearchLibraryTarget,
  ResearchResultCard,
  type ResearchLibraryTarget,
} from "~/components/studio/assets/ResearchResultCard";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { PageHeader } from "~/components/ui/page-header";
import { SelectMenu } from "~/components/ui/select-menu";
import { SelectChip } from "~/components/ui/select-chip";
import { Skeleton } from "~/components/ui/skeleton";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";

import {
  useStyleLibrary,
  type NewStyleDraft,
  type StyleItem,
  type StyleResult,
} from "./hooks/use-style-library";
import { StyleGenerationControls } from "./StyleGenerationControls";
import { StyleRow } from "./StyleRow";
import {
  STYLE_DIRECTION_OPTIONS,
  STYLE_PROMPT_PLACEHOLDER,
  STYLE_PURPOSE_OPTIONS,
  styleTagDefaults,
} from "./style-draft";
import { ANIME_CHARACTER_PRESETS, SCENE_PRESETS } from "./style-presets";

const NewStyleForm = ({
  createError,
  creating,
  draft,
  onCancel,
  onChange,
  onSubmit,
}: {
  createError: string;
  creating: boolean;
  draft: NewStyleDraft;
  onCancel: () => void;
  onChange: (patch: Partial<NewStyleDraft>) => void;
  onSubmit: () => void;
}) => {
  /* 两步（#6107）：第一步只问用途与风格方向；标识由系统派生，用户不再手填。 */
  const [step, setStep] = useState<"meta" | "detail">("meta");
  const metaStep = step === "meta";
  return (
    <div className="border-border bg-subtle/40 mt-3 flex flex-col gap-2 rounded-xl border p-3">
      <p className="text-sm font-medium">新建画风（写进画风库，所有页面共享）</p>
      {metaStep ? (
        <>
          <div>
            <p className="text-ink-strong mb-1 text-xs font-medium">这个画风用在哪儿</p>
            <div aria-label="画风用途" className="flex flex-wrap gap-1.5" role="radiogroup">
              {STYLE_PURPOSE_OPTIONS.map((option) => (
                <SelectChip
                  key={option.value}
                  onClick={() => {
                    onChange({ purpose: option.value });
                  }}
                  selected={draft.purpose === option.value}
                  shape="pill"
                >
                  <span>{option.label}</span>
                </SelectChip>
              ))}
            </div>
          </div>
          <div>
            <p className="text-ink-strong mb-1 text-xs font-medium">风格方向</p>
            <div aria-label="风格方向" className="flex flex-wrap gap-1.5" role="radiogroup">
              {STYLE_DIRECTION_OPTIONS.map((option) => (
                <SelectChip
                  key={option.value}
                  onClick={() => {
                    onChange({ direction: option.value });
                  }}
                  selected={draft.direction === option.value}
                  shape="pill"
                >
                  <span>{option.label}</span>
                </SelectChip>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                /* 进入第二步时把元信息落到标签默认值（用户可改）。 */
                if (draft.tags.trim() === "") {
                  onChange({ tags: styleTagDefaults(draft.purpose, draft.direction) });
                }
                setStep("detail");
              }}
              size="sm"
            >
              下一步：填写细节
            </Button>
            <Button onClick={onCancel} size="sm" variant="outline">
              取消
            </Button>
          </div>
        </>
      ) : (
        <>
          <Button
            className="text-ink-fainter self-start"
            onClick={() => {
              setStep("meta");
            }}
            size="xs"
            variant="ghost"
          >
            ← 上一步
          </Button>
          <div className="grid gap-2 sm:grid-cols-2">
            <FormField label="画风名字">
              {(a11y) => (
                <Input
                  {...a11y}
                  onChange={(event) => {
                    onChange({ name: event.target.value });
                  }}
                  placeholder="如：水彩童书风"
                  value={draft.name}
                />
              )}
            </FormField>
            <FormField label="画风说明">
              {(a11y) => (
                <Input
                  {...a11y}
                  onChange={(event) => {
                    onChange({ description: event.target.value });
                  }}
                  placeholder="一句话说明这种画风"
                  value={draft.description}
                />
              )}
            </FormField>
          </div>
          <FormField label="画风提示词描述">
            {(a11y) => (
              <Textarea
                {...a11y}
                onChange={(event) => {
                  onChange({ promptTemplate: event.target.value });
                }}
                placeholder={STYLE_PROMPT_PLACEHOLDER[draft.direction]}
                rows={3}
                value={draft.promptTemplate}
              />
            )}
          </FormField>
          <FormField label="画风负向词">
            {(a11y) => (
              <Input
                {...a11y}
                onChange={(event) => {
                  onChange({ negativePrompt: event.target.value });
                }}
                placeholder="选填：这种画风要排除的词"
                value={draft.negativePrompt}
              />
            )}
          </FormField>
          <FormField label="画风标签">
            {(a11y) => (
              <Input
                {...a11y}
                onChange={(event) => {
                  onChange({ tags: event.target.value });
                }}
                placeholder="选填：逗号分隔，便于搜索"
                value={draft.tags}
              />
            )}
          </FormField>
          <p className="text-ink-fainter text-2xs">
            画风标识由「用途 + 名字」自动生成，可在画风列表里按名字搜索。
          </p>
          {createError !== "" && <p className="text-destructive text-xs">{createError}</p>}
          <div className="flex gap-2">
            <Button
              disabled={creating}
              onClick={() => {
                onSubmit();
              }}
              size="sm"
            >
              保存画风
            </Button>
            <Button
              onClick={() => {
                onCancel();
              }}
              size="sm"
              variant="outline"
            >
              取消
            </Button>
          </div>
        </>
      )}
    </div>
  );
};

export const StyleLibrary = () => {
  const c = useStyleLibrary();
  /* 「最近生成结果」缩略图（维度 B · Stage 2）：整表读一次；生成完成后 results
     变化会触发重渲染，新成品下一帧就能出现在卡片上（读 storage 很便宜，不缓存）。 */
  const thumbs = readPresetThumbs("styles");
  const selectedSlugs = new Set(c.selectedSlugs);
  const chosen = c.styles.filter((style) => selectedSlugs.has(style.slug));
  const [libraryTarget, setLibraryTarget] = useState<ResearchLibraryTarget>(null);
  /* 批量动作条（维度 C）：对比开关与批量入库目标。 */
  const [compare, setCompare] = useState(false);
  const [batchTarget, setBatchTarget] = useState<{
    candidates: Array<AssetCandidate>;
    taskIds: Array<string>;
  } | null>(null);
  const handleBatchAdd = (items: ReadonlyArray<ResearchToolbarResult>) => {
    const withUrl = items.filter(
      (item): item is ResearchToolbarResult & { url: string } =>
        item.url !== undefined && (item.taskId === undefined || item.taskId === ""),
    );
    const withTask = items.filter(
      (item): item is ResearchToolbarResult & { taskId: string } =>
        item.taskId !== undefined && item.taskId !== "",
    );
    setBatchTarget({
      candidates: withUrl.map((item) => ({
        category: "style",
        ...(item.generationParams === undefined ? {} : { params: { ...item.generationParams } }),
        ...(item.modelName === undefined ? {} : { modelName: item.modelName }),
        ...(item.negativePrompt === undefined ? {} : { negativePrompt: item.negativePrompt }),
        prompt: item.prompt ?? "",
        sourceUrl: item.url,
      })),
      taskIds: withTask.map((item) => item.taskId),
    });
  };

  const addToLibrary = (result: StyleResult) => {
    setLibraryTarget(buildResearchLibraryTarget(result, "style"));
  };
  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="full"
    >
      <PageHeader srTitle={pageHeaderTitle("style")} />

      <div className="flex flex-col gap-5 lg:flex-row">
        {/* ── 左栏：画风搜索 + 多选 ── */}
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
          </div>

          <div className="text-ink-muted my-2 flex items-center justify-between text-xs">
            <span>
              已选 {chosen.length} / {c.styles.length} 种画风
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

          <div
            className={cn("flex flex-col gap-1 overflow-y-auto pr-1", EMBEDDED_SCROLL_MAX_HEIGHT)}
          >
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

        {/* ── 右栏：同一份提示词 + 多画风对比 ── */}
        <section className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="border-border bg-subtle/40 flex flex-col gap-3 rounded-xl border p-4">
            <FormField label="基础提示词">
              {(a11y) => (
                <Textarea
                  {...a11y}
                  onChange={(event) => {
                    c.setUserPrompt(event.target.value);
                  }}
                  placeholder="描述你想要的画面主体与动作"
                  rows={3}
                  value={c.userPrompt}
                />
              )}
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="动漫角色形象">
                {(a11y) => (
                  <SelectMenu
                    {...a11y}
                    fullWidth
                    labels={Object.fromEntries(
                      ANIME_CHARACTER_PRESETS.map((preset) => [preset.id, preset.name]),
                    )}
                    onChange={c.setCharacterId}
                    options={ANIME_CHARACTER_PRESETS.map((preset) => preset.id)}
                    popoverMinWidth={240}
                    value={c.characterId}
                  />
                )}
              </FormField>
              <FormField label="场景">
                {(a11y) => (
                  <SelectMenu
                    {...a11y}
                    fullWidth
                    labels={Object.fromEntries(
                      SCENE_PRESETS.map((preset) => [preset.id, preset.name]),
                    )}
                    onChange={c.setSceneId}
                    options={SCENE_PRESETS.map((preset) => preset.id)}
                    popoverMinWidth={240}
                    value={c.sceneId}
                  />
                )}
              </FormField>
            </div>
            <StyleGenerationControls c={c} count={chosen.length} />
          </div>

          {chosen.length > 0 && (
            <>
              <ResearchResultToolbar
                compare={compare}
                done={chosen
                  .map((style) => ({ result: c.results[style.slug], style }))
                  .filter(
                    (item): item is { result: StyleResult; style: StyleItem } =>
                      item.result?.status === "done" && item.result.url !== undefined,
                  )
                  .map(({ result, style }) => ({
                    generationParams: result.generationParams,
                    key: style.slug,
                    modelName: result.modelName,
                    name: style.name,
                    negativePrompt: result.negativePrompt,
                    prompt: result.prompt,
                    taskId: result.taskId,
                    url: result.url,
                  }))}
                failedCount={
                  chosen.filter((style) => c.results[style.slug]?.status === "failed").length
                }
                generating={c.generating}
                onBatchAdd={handleBatchAdd}
                onCompareChange={setCompare}
                onRetryFailed={() => {
                  /* 画风库暂无失败批量重试链路，按钮由能力位隐藏。 */
                }}
              />
              <div
                className={
                  compare ? "grid gap-3 md:grid-cols-2" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
                }
              >
                {chosen.map((style) => (
                  <ResearchResultCard
                    id={style.slug}
                    imageLabel={`${style.name} 画风`}
                    key={style.slug}
                    name={style.name}
                    onAddToLibrary={addToLibrary}
                    onCancel={(slug) => {
                      void c.cancelOne(slug);
                    }}
                    onRetry={
                      c.generating
                        ? undefined
                        : () => {
                            void c.retryOne(style.slug);
                          }
                    }
                    result={c.results[style.slug]}
                  />
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      <AddToAssetLibraryDialog
        candidate={
          libraryTarget !== null && "candidate" in libraryTarget ? libraryTarget.candidate : null
        }
        candidates={batchTarget?.candidates ?? null}
        onClose={() => {
          setLibraryTarget(null);
          setBatchTarget(null);
        }}
        taskId={libraryTarget !== null && "taskId" in libraryTarget ? libraryTarget.taskId : null}
        taskIds={batchTarget?.taskIds ?? null}
      />
    </DocumentFrame>
  );
};
