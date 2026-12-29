"use client";

// 风格库右栏（从 StyleLibrary 抽出的纯展示组件）：同一份基础提示词 + 多画风
// 对比、配方沉淀面板与结果卡列。状态与回调整理在 StyleLibrary / controller 里。

import {
  ResearchResultToolbar,
  type ResearchToolbarResult,
} from "~/components/studio/research/ResearchResultToolbar";
import { ResearchPrefsPanel } from "~/components/studio/research/ResearchPrefsPanel";
import type { ResearchRecipe } from "~/components/studio/research/research-prefs-store";
import { ResearchResultCard } from "~/components/studio/assets/ResearchResultCard";
import { FormField } from "~/components/ui/form-field";
import { SelectMenu } from "~/components/ui/select-menu";
import { Textarea } from "~/components/ui/textarea";

import type { useStyleLibrary, StyleItem, StyleResult } from "./hooks/use-style-library";
import { StyleGenerationControls } from "./StyleGenerationControls";
import { ANIME_CHARACTER_PRESETS, SCENE_PRESETS } from "./style-presets";

export const StyleLibraryResultPanel = ({
  chosen,
  compare,
  c,
  onAddToLibrary,
  onApplyRecipe,
  onApplySelection,
  onBatchAdd,
  onCompareChange,
  onSaveCurrentRecipe,
  onSaveResultRecipe,
}: {
  /** 画风库 controller（`useStyleLibrary` 的返回值）。 */
  c: ReturnType<typeof useStyleLibrary>;
  chosen: Array<StyleItem>;
  compare: boolean;
  onAddToLibrary: (result: StyleResult) => void;
  onApplyRecipe: (recipe: ResearchRecipe) => void;
  onApplySelection: (presetIds: ReadonlyArray<string>) => void;
  onBatchAdd: (items: ReadonlyArray<ResearchToolbarResult>) => void;
  onCompareChange: (on: boolean) => void;
  onSaveCurrentRecipe: (name: string) => void;
  onSaveResultRecipe: (name: string, result: Partial<StyleResult>) => void;
}) => {
  return (
    /* ── 右栏：同一份提示词 + 多画风对比 ── */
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
                labels={Object.fromEntries(SCENE_PRESETS.map((preset) => [preset.id, preset.name]))}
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

      <ResearchPrefsPanel
        itemLabel="画风"
        libraryKey="styles"
        onApplyRecipe={onApplyRecipe}
        onApplySelection={onApplySelection}
        onSaveCurrentRecipe={onSaveCurrentRecipe}
        selectedIds={c.selectedSlugs}
      />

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
            onBatchAdd={onBatchAdd}
            onCompareChange={onCompareChange}
            onRetryFailed={() => {
              /* 画风库暂无失败批量重试链路，按钮由能力位隐藏。 */
            }}
          />
          <div
            className={
              compare ? "grid gap-3 md:grid-cols-2" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
            }
          >
            {chosen.map((style) => {
              const result = c.results[style.slug];
              return (
                <ResearchResultCard
                  id={style.slug}
                  imageLabel={`${style.name} 画风`}
                  key={style.slug}
                  name={style.name}
                  onAddToLibrary={onAddToLibrary}
                  onCancel={(slug) => {
                    void c.cancelOne(slug);
                  }}
                  {...(c.generating
                    ? {}
                    : {
                        onRetry: () => {
                          void c.retryOne(style.slug);
                        },
                      })}
                  onSaveRecipe={() => {
                    onSaveResultRecipe(style.name, result ?? {});
                  }}
                  {...(result === undefined ? {} : { result })}
                />
              );
            })}
          </div>
        </>
      )}
    </section>
  );
};
