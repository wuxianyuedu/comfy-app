"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

/**
 * 调研页（服饰库 / 装饰库）的共用视图（规范 17 §17.2 第④层：只做组合，不碰取数）。
 *
 * 脸库与风格库各自保留了历史布局；新两页的差异只有文案与分类，所以共用这一份
 * 实现，避免再写出一对逐行重合的孪生视图（硬规则 20）。生成 / 复制 / 取消 /
 * 加入资产库的动作全部交给 `useResearchLibrary` 与共享结果卡。
 */
import { Fragment, useState, type ReactNode } from "react";
import { Copy, Search, Sparkles } from "lucide-react";

import { AddToAssetLibraryDialog } from "~/components/studio/assets/AddToAssetLibraryDialog";
import { ResearchSizeControls } from "~/components/studio/research/ResearchSizeControls";
import {
  buildResearchLibraryTarget,
  ResearchResultCard,
  type ResearchLibraryTarget,
  type ResearchResultMeta,
} from "~/components/studio/assets/ResearchResultCard";
import { DocumentFrame } from "~/components/studio/ViewContainer";
import { pageHeaderTitle, type WorkspaceView } from "~/components/studio/NavItems";
import { ModelCascadeSelect } from "~/components/workshop/ModelCascadeSelect";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { PageHeader } from "~/components/ui/page-header";
import { SelectChip } from "~/components/ui/select-chip";
import { Textarea } from "~/components/ui/textarea";
import { Toggle } from "~/components/ui/toggle";
import { TruncatedText } from "~/components/ui/truncated-text";
import { cn } from "~/lib/utils";
import type { AssetCategoryKey } from "~/components/studio/assets/asset-categories";

import type {
  ResearchLibraryConfig,
  ResearchLibraryController,
  ResearchResult,
} from "./hooks/use-research-library";
import type { ResearchPreset } from "./research-preset-types";

export type ResearchLibraryViewConfig<P extends ResearchPreset> = ResearchLibraryConfig<P> & {
  /** 可选的用户补充词输入；只在本页需要「镜头 / 材质 / 节奏」时打开。 */
  allowPromptNote?: boolean;
  /** 资产库分类（服饰 / 装饰归 character，特效归 effect）。 */
  category: AssetCategoryKey;
  /** 底部说明。 */
  footnote: string;
  /** 预设 → 分类键；与 `groups` 同时出现时才按分类过滤。 */
  groupOf?: (preset: P) => string;
  /** 分类筛选标签；缺省 = 不分栏。 */
  groups?: ReadonlyArray<{ key: string; label: string }>;
  /** 一行预设的称呼，如「服饰」「装饰」「特效」。 */
  itemLabel: string;
  /** 预设结构化详情行（特效库展示阶段 / 运动 / 粒子 / 时长等）。 */
  presetDetails?: (preset: P) => string;
  /** 2D 特效等页面的制作流程说明；缺省不渲染。 */
  processSteps?: ReadonlyArray<{ description: string; title: string }>;
  /** 可选的结构化生成参数控件（序列帧等扩展用）。 */
  renderGenerationControls?: (controller: ResearchLibraryController<P>) => ReactNode;
  /** 可选的结果卡渲染（精灵图网格等扩展用）。 */
  renderResult?: (input: {
    onAddToLibrary: (result: ResearchResultMeta) => void;
    onCancel: (id: string) => void;
    /** 单条重试（与默认卡同形）；生成中不传。 */
    onRetry?: () => void;
    preset: P;
    result?: ResearchResult;
  }) => ReactNode;
  /** 搜索框占位文案。 */
  searchPlaceholder: string;
  /** 侧栏标题用的视图 id。 */
  view: WorkspaceView;
};

/** 一排可勾选的预设（名称 + 说明 + 标签）。 */
const PresetRow = <P extends ResearchPreset>({
  details,
  label,
  onToggle,
  preset,
  selected,
}: {
  details?: string;
  label: string;
  onToggle: (id: string) => void;
  preset: P;
  selected: boolean;
}) => {
  return (
    <Toggle
      aria-description={`选择${label}`}
      className="bg-card h-auto w-full flex-col items-start gap-0.5 px-3 py-2 text-left whitespace-normal"
      onPressedChange={() => {
        onToggle(preset.id);
      }}
      pressed={selected}
      variant="chip"
    >
      {/* 名称与结构化详情（阶段 / 运动 / 粒子 / 时长）是这张卡区分特效的关键信息，
          此前 truncate 后无看全出口（#5936 P2）——改走 TruncatedText，真被截断时悬浮看全。 */}
      <TruncatedText className="block w-full truncate text-sm font-medium">
        {preset.name}
      </TruncatedText>
      <span className="text-ink-soft block w-full text-xs leading-snug">{preset.description}</span>
      <TruncatedText className="text-ink-muted text-2xs block w-full truncate">
        {preset.tags.join(" · ")}
      </TruncatedText>
      {/* 详情行**只在有内容时**才出现（#6089）：条件写成 `TruncatedText` 外面那层
          之前，没配 `presetDetails` 的页（脸 / 风格 / 服饰 / 装饰）也会过一次组件，
          而 `TruncatedText` 首帧恒按「没截断」渲染、量完才翻档 —— 每次切过去都白挂
          一遍基元，量完再拆掉。特效库那一行是真有内容（144 行全命中）。 */}
      {details === undefined || details === "" ? null : (
        /* 差异行是 144 条特效真正能互相区分的那一行（阶段 · 运动 · 粒子 · 时长 ·
           循环 · 配色，`metadataText` 已按分隔符拼好）⇒ 至少与上方通用描述同级：
           `ink-muted` + `text-xs`，不再是最浅最小的那一档（#6109）。 */
        <TruncatedText className="text-ink-muted block w-full truncate text-xs">
          {details}
        </TruncatedText>
      )}
    </Toggle>
  );
};

export const ResearchLibraryView = <P extends ResearchPreset>({
  config,
  controller: c,
}: {
  config: ResearchLibraryViewConfig<P>;
  controller: ResearchLibraryController<P>;
}) => {
  const [libraryTarget, setLibraryTarget] = useState<ResearchLibraryTarget>(null);
  const groups = config.groups ?? [];
  const [group, setGroup] = useState("all");
  const visible =
    groups.length === 0 || group === "all" || config.groupOf === undefined
      ? c.filtered
      : c.filtered.filter((preset) => config.groupOf?.(preset) === group);
  const selectedVisible = visible.filter((preset) => c.selectedIds.includes(preset.id));
  /* #6099：按钮名要跟着实际选择范围走 —— 分组页选中具体分类时下面那颗只选本类，
     叫「全选」会让人以为整个库都选上了（§3.16.2 第 1 条 / §3.16.3 P1）。
     「全部」档和无分组的脸 / 风格库仍走全量，文案保持「全选」。 */
  const selectsCurrentCategory =
    groups.length > 0 && group !== "all" && c.selectVisible !== undefined;

  const addToLibrary = (result: Parameters<typeof buildResearchLibraryTarget>[0]) => {
    setLibraryTarget(buildResearchLibraryTarget(result, config.category));
  };

  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="full"
    >
      <PageHeader srTitle={pageHeaderTitle(config.view)} />

      {/* 五步流程条（#5936 P2，§3.16.2 第 3 条）：不再常驻首屏最上方把主操作挤到
          第一屏以下。默认收成一行「A → B → …」提示；只在空态 / 首次进入（还没选任何
          预设、也还没结果）时展开成五格卡。 */}
      {config.processSteps !== undefined && config.processSteps.length > 0 ? (
        c.selectedPresets.length === 0 && Object.keys(c.results).length === 0 ? (
          <ol
            aria-label={`${config.itemLabel}制作流程`}
            className="border-border bg-subtle/30 mb-4 grid gap-2 rounded-xl border p-3 sm:grid-cols-2 xl:grid-cols-5"
          >
            {config.processSteps.map((step, index) => (
              <li className="flex min-w-0 items-start gap-2" key={step.title}>
                <span className="bg-subtle text-primary-strong text-2xs flex size-5 shrink-0 items-center justify-center rounded-full font-semibold tabular-nums">
                  {index + 1}
                </span>
                <span className="min-w-0">
                  <span className="text-ink block text-xs font-medium">{step.title}</span>
                  <span className="text-ink-soft text-2xs mt-0.5 block leading-snug">
                    {step.description}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p
            className="text-ink-muted text-2xs mb-4 flex flex-wrap items-center gap-1"
            data-testid="process-steps-compact"
          >
            {config.processSteps.map((step, index) => (
              <Fragment key={step.title}>
                {index > 0 ? <span aria-hidden>→</span> : null}
                <span>{step.title}</span>
              </Fragment>
            ))}
          </p>
        )
      ) : null}

      <div className="flex flex-col gap-5 lg:flex-row">
        <aside className="w-full shrink-0 lg:w-72">
          {groups.length > 0 ? (
            <div
              aria-label={`按${config.itemLabel}分类筛选`}
              className="mb-2 flex flex-wrap gap-1.5"
              role="radiogroup"
            >
              {groups.map((item) => (
                <SelectChip
                  key={item.key}
                  onClick={() => {
                    setGroup(item.key);
                  }}
                  selected={group === item.key}
                  shape="pill"
                >
                  {item.label}
                </SelectChip>
              ))}
            </div>
          ) : null}
          <div className="relative">
            <Search
              aria-hidden="true"
              className="text-ink-muted absolute top-1/2 left-2.5 size-4 -translate-y-1/2"
            />
            <Input
              aria-label={`搜索${config.itemLabel}提示词`}
              className="pl-8"
              onChange={(event) => {
                c.setQuery(event.target.value);
              }}
              placeholder={config.searchPlaceholder}
              value={c.query}
            />
          </div>
          <div className="text-ink-muted my-2 flex items-center justify-between text-xs">
            <span>
              已选 {c.selectedIds.length} / {config.presets.length} 种{config.itemLabel}
              {groups.length > 0
                ? `（本类 ${String(selectedVisible.length)} / ${String(visible.length)}）`
                : ""}
            </span>
            <span className="flex gap-2">
              {/* 裸文字按钮此前用 `h-auto p-0` 覆盖基元高度 → 约 16px，跌破桌面 24×24
                  底线（#5936 P2，§3.16.2 第 10 条）。改回 size=xs（h-6）+ 正常内距。 */}
              <Button
                className="px-2 py-1"
                onClick={() => {
                  if (groups.length > 0 && c.selectVisible !== undefined) {
                    c.selectVisible(visible.map((preset) => preset.id));
                    return;
                  }
                  c.selectAll();
                }}
                size="xs"
                variant="ghost"
              >
                {selectsCurrentCategory ? "全选本类" : "全选"}
              </Button>
              <Button
                className="px-2 py-1"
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
          <div
            className={cn("flex flex-col gap-1 overflow-y-auto pr-1", EMBEDDED_SCROLL_MAX_HEIGHT)}
          >
            {visible.length === 0 && (
              <div className="flex flex-col items-start gap-2">
                <p className="text-ink-soft text-xs">
                  没有匹配的{config.itemLabel}，
                  {groups.length > 0 ? "试试别的关键词或分类。" : "试试别的关键词。"}
                </p>
                {c.query !== "" && (
                  <Button
                    onClick={() => {
                      c.setQuery("");
                    }}
                    size="xs"
                    variant="outline"
                  >
                    清空搜索
                  </Button>
                )}
              </div>
            )}
            {visible.map((preset) => (
              <PresetRow
                details={config.presetDetails?.(preset)}
                key={preset.id}
                label={config.itemLabel}
                onToggle={c.togglePreset}
                preset={preset}
                selected={c.selectedIds.includes(preset.id)}
              />
            ))}
          </div>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="border-border bg-subtle/40 flex flex-col gap-3 rounded-xl border p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-base font-semibold">
                  {c.selectedPresets.length === 0
                    ? "未选择"
                    : `已选 ${c.selectedPresets.length} 种${config.itemLabel}`}
                </p>
                <p className="text-ink-muted text-xs">
                  {c.selectedPresets.map((preset) => preset.name).join(" · ")}
                </p>
                {c.selectedPresets.length === 0 && (
                  <p className="text-warning-strong mt-1 text-xs">{config.emptyHint}</p>
                )}
              </div>
              <Button
                disabled={c.prompt === ""}
                onClick={() => {
                  c.copy(c.prompt);
                }}
                size="sm"
                variant="outline"
              >
                <Copy className="size-4" data-icon="inline-start" />
                复制提示词
              </Button>
            </div>

            {config.allowPromptNote === true && c.setPromptNote !== undefined ? (
              <FormField label="补充提示词（镜头 / 材质 / 节奏 / 配色）">
                {(a11y) => (
                  <Textarea
                    {...a11y}
                    onChange={(event) => {
                      c.setPromptNote?.(event.target.value);
                    }}
                    placeholder="例如：侧视镜头、橙红余烬、慢速上升、深色背景、透明边缘"
                    rows={2}
                    value={c.promptNote ?? ""}
                  />
                )}
              </FormField>
            ) : null}

            {config.renderGenerationControls?.(c)}

            {/* 尺寸（宽高比 + 分辨率档）：走工坊已有的尺寸参数面，五库共用这一份控件
                （控制器提供 setGenerationParam 时才出现，未接的页保持原样）。 */}
            {c.setGenerationParam !== undefined && (
              <ResearchSizeControls
                onChange={c.setGenerationParam}
                params={c.generationParams ?? {}}
              />
            )}

            <FormField label="完整正向提示词（可直接复制到生图工具；多条逐行排列）">
              {(a11y) => <Textarea {...a11y} readOnly rows={5} value={c.prompt} />}
            </FormField>

            <FormField label="生图模型（只列支持文生图的）" />
            <ModelCascadeSelect
              kind="image"
              modes={["T2I"]}
              onSelectionChange={c.setModelSelection}
              selection={c.modelSelection}
            />

            <div className="flex items-center gap-3">
              <Button
                disabled={c.generating || c.selectedPresets.length === 0}
                onClick={() => {
                  void c.generate();
                }}
              >
                {c.generating ? "生成中…" : `批量生图（${c.selectedPresets.length}）`}
              </Button>
              {c.notice !== "" && <span className="text-destructive text-xs">{c.notice}</span>}
            </div>
            {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值） */}
            {(c.batchError ?? "") !== "" && (
              <div
                className="border-destructive/25 bg-destructive/8 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
                role="alert"
              >
                <p className="text-destructive min-w-0 flex-1">
                  {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值） */}
                  批量生成失败：{c.batchError ?? ""}
                </p>
                <Button
                  onClick={() => {
                    void c.generate();
                  }}
                  size="xs"
                  variant="danger"
                >
                  重试
                </Button>
              </div>
            )}
          </div>

          {c.selectedPresets.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {c.selectedPresets.map((preset) => (
                <Fragment key={preset.id}>
                  {config.renderResult === undefined ? (
                    <ResearchResultCard
                      id={preset.id}
                      imageLabel={`${preset.name} ${config.itemLabel}`}
                      name={preset.name}
                      onAddToLibrary={addToLibrary}
                      onCancel={(id) => {
                        void c.cancelOne(id);
                      }}
                      onRetry={
                        c.generating
                          ? undefined
                          : () => {
                              if (c.retryOne === undefined) {
                                void c.generate();
                                return;
                              }
                              void c.retryOne(preset.id);
                            }
                      }
                      result={c.results[preset.id]}
                    />
                  ) : (
                    config.renderResult({
                      onAddToLibrary: addToLibrary,
                      onCancel: (id) => {
                        void c.cancelOne(id);
                      },
                      onRetry: c.generating
                        ? undefined
                        : () => {
                            if (c.retryOne === undefined) {
                              void c.generate();
                              return;
                            }
                            void c.retryOne(preset.id);
                          },
                      preset,
                      result: c.results[preset.id],
                    })
                  )}
                </Fragment>
              ))}
            </div>
          ) : null}

          <p className="text-ink-soft flex items-center gap-1.5 text-xs">
            <Sparkles aria-hidden="true" className="size-4" />
            {config.footnote}
          </p>
        </section>
      </div>

      <AddToAssetLibraryDialog
        candidate={
          libraryTarget !== null && "candidate" in libraryTarget ? libraryTarget.candidate : null
        }
        onClose={() => {
          setLibraryTarget(null);
        }}
        taskId={libraryTarget !== null && "taskId" in libraryTarget ? libraryTarget.taskId : null}
      />
    </DocumentFrame>
  );
};
