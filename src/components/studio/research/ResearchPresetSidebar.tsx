"use client";

/**
 * 素材库共用的左栏侧边栏（分类 chip + 标签交叉筛选 + 搜索 + 预设列表），从
 * `ResearchLibraryView` 抽出来单独成文件 —— 视图主函数太长（函数长度硬闸），
 * 按职责拆薄（规范 §12.6 / §12.13）。只吃 config 与 controller，不碰取数。
 */
import { useMemo, useState } from "react";
import { Search, Star } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { SelectChip } from "~/components/ui/select-chip";
import { Toggle } from "~/components/ui/toggle";
import { TruncatedText } from "~/components/ui/truncated-text";
import { compareText } from "~/lib/ordered-set";
import { cn } from "~/lib/utils";

import { readPresetThumbs } from "./research-preset-thumbs";
import { readPrefs, toggleFavorite } from "./research-prefs-store";
import type { ResearchLibraryController } from "./hooks/use-research-library";
import type { ResearchPreset } from "./research-preset-types";

/** 侧栏需要的 config 形状（结构化声明，不引视图类型 —— 避免与视图成环，§12.7）。 */
type SidebarConfig<P extends ResearchPreset> = {
  groupOf?: (preset: P) => string;
  groups?: ReadonlyArray<{ key: string; label: string }>;
  itemLabel: string;
  libraryKey?: string;
  presetDetails?: (preset: P) => string;
  presets: ReadonlyArray<P>;
  searchPlaceholder: string;
};

function collectTagOptions(presets: ReadonlyArray<ResearchPreset>): Array<string> {
  const counts = new Map<string, number>();
  for (const preset of presets) {
    for (const tag of preset.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, count]) => count > 1)
    .sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]))
    .slice(0, 12)
    .map(([tag]) => tag);
}

function filterVisiblePresets<P extends ResearchPreset>(
  config: SidebarConfig<P>,
  filtered: ReadonlyArray<P>,
  filters: {
    activeTags: ReadonlyArray<string>;
    favorites: ReadonlyArray<string>;
    group: string;
    onlyFavorites: boolean;
  },
): ReadonlyArray<P> {
  const { activeTags, favorites, group, onlyFavorites } = filters;
  const matches = (preset: P) =>
    activeTags.every((tag) => preset.tags.includes(tag)) &&
    (!onlyFavorites || favorites.includes(preset.id));
  if (
    config.groups === undefined ||
    config.groups.length === 0 ||
    group === "all" ||
    config.groupOf === undefined
  ) {
    return filtered.filter((preset) => matches(preset));
  }
  return filtered.filter((preset) => config.groupOf?.(preset) === group && matches(preset));
}

function isCategorySelectionActive(
  groups: ReadonlyArray<{ key: string }>,
  group: string,
  selectVisible: ((ids: ReadonlyArray<string>) => void) | undefined,
): boolean {
  return groups.length > 0 && group !== "all" && selectVisible !== undefined;
}

function hasFavoriteRecords(favorites: ReadonlyArray<string>, onlyFavorites: boolean): boolean {
  return favorites.length > 0 || onlyFavorites;
}

/** 一排可勾选的预设（缩略图 + 名称 + 说明 + 标签 + 收藏星）。 */
const PresetRow = <P extends ResearchPreset>({
  details,
  favorite,
  label,
  onToggle,
  onToggleFavorite,
  preset,
  selected,
  thumb,
}: {
  details?: string | undefined;
  favorite: boolean;
  label: string;
  onToggle: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  preset: P;
  selected: boolean;
  /** 该预设最近一次生成成功的成品图（没生成过就没有）。 */
  thumb?: string | undefined;
}) => {
  return (
    <div className="relative">
      <Toggle
        aria-description={`选择${label}`}
        className="bg-card h-auto w-full flex-col items-start gap-0.5 px-3 py-2 text-left whitespace-normal"
        onPressedChange={() => {
          onToggle(preset.id);
        }}
        pressed={selected}
        variant="chip"
      >
        {/* 「最近生成结果」缩略图（维度 B · Stage 2）：装饰性图（可访问名已在文案里）。 */}
        {thumb !== undefined && thumb !== "" ? (
          <MediaThumbnail
            alt=""
            className="aspect-[3/4] w-full rounded-md object-cover"
            src={thumb}
          />
        ) : null}
        {/* 名称与结构化详情（阶段 / 运动 / 粒子 / 时长）是这张卡区分特效的关键信息，
          此前 truncate 后无看全出口 —— 改走 TruncatedText，真被截断时悬浮看全。 */}
        <TruncatedText className="block w-full truncate text-sm font-medium">
          {preset.name}
        </TruncatedText>
        <span className="text-ink-soft block w-full text-xs leading-snug">
          {preset.description}
        </span>
        <TruncatedText className="text-ink-muted text-2xs block w-full truncate">
          {preset.tags.join(" · ")}
        </TruncatedText>
        {/* 详情行**只在有内容时**才出现：条件写在 `TruncatedText` 外面那层之前，
          没配 `presetDetails` 的页也会过一次组件，而 `TruncatedText` 首帧恒按
          「没截断」渲染、量完才翻档 —— 每次切过去都白挂一遍基元，量完再拆掉。 */}
        {details === undefined || details === "" ? null : (
          /* 差异行是 144 条特效真正能互相区分的那一行（阶段 · 运动 · 粒子 · 时长 ·
           循环 · 配色，`metadataText` 已按分隔符拼好）⇒ 至少与上方通用描述同级。 */
          <TruncatedText className="text-ink-muted block w-full truncate text-xs">
            {details}
          </TruncatedText>
        )}
      </Toggle>
      {/* 收藏星（维度 D）：浮在行右上角的独立按钮（不嵌在 Toggle 里，避免嵌套按钮）。 */}
      <Toggle
        aria-label={favorite ? `取消收藏：${preset.name}` : `收藏：${preset.name}`}
        className={cn(
          "absolute top-1.5 right-1.5 z-canvas-ui size-6 rounded-md p-0.5",
          favorite ? "text-warning-strong" : "text-ink-fainter",
        )}
        onPressedChange={() => {
          onToggleFavorite(preset.id);
        }}
        pressed={favorite}
        size="sm"
      >
        <Star aria-hidden="true" className={favorite ? "fill-current" : ""} size={14} />
      </Toggle>
    </div>
  );
};

export const ResearchPresetSidebar = <P extends ResearchPreset>({
  config,
  controller: c,
}: {
  config: SidebarConfig<P>;
  controller: ResearchLibraryController<P>;
}) => {
  const groups = config.groups ?? [];
  const [group, setGroup] = useState("all");
  /* 标签交叉筛选（维度 B · Stage 2）：分类之外再叠一层多选 facet，与搜索、分类
     三者同时生效。候选取全库出现频次最高的若干个，避免长尾把一屏铺满。 */
  const [activeTags, setActiveTags] = useState<ReadonlyArray<string>>([]);
  const tagOptions = useMemo(() => collectTagOptions(config.presets), [config.presets]);
  const toggleTag = (tag: string) => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };
  /* 收藏（维度 D）：本机记住的收藏清单 + 「只看收藏」开关。 */
  const [favorites, setFavorites] = useState<ReadonlyArray<string>>(
    () => readPrefs(config.libraryKey ?? "").favorites,
  );
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const handleToggleFavorite = (presetId: string) => {
    setFavorites(toggleFavorite(config.libraryKey ?? "", presetId));
  };
  const visible = filterVisiblePresets(config, c.filtered, {
    activeTags,
    favorites,
    group,
    onlyFavorites,
  });
  const selectedVisible = visible.filter((preset) => c.selectedIds.includes(preset.id));
  /* 按钮名要跟着实际选择范围走 —— 分组页选中具体分类时下面那颗只选本类，
     叫「全选」会让人以为整个库都选上了。「全部」档和无分组的脸 / 风格库仍走全量。 */
  const selectsCurrentCategory = isCategorySelectionActive(groups, group, c.selectVisible);
  /* 「最近生成结果」缩略图（维度 B · Stage 2）：整表读一次；生成完成后 results
     变化会触发重渲染，新成品下一帧就能出现在卡片上（读 storage 很便宜，不缓存）。 */
  const thumbs = readPresetThumbs(config.libraryKey ?? "");

  return (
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
      {tagOptions.length > 0 ? (
        <div
          aria-label={`按标签筛选${config.itemLabel}`}
          className="mb-2 flex flex-wrap gap-1.5"
          role="group"
        >
          {tagOptions.map((tag) => (
            <SelectChip
              key={tag}
              onClick={() => {
                toggleTag(tag);
              }}
              selected={activeTags.includes(tag)}
              shape="compact"
            >
              {tag}
            </SelectChip>
          ))}
        </div>
      ) : null}
      {hasFavoriteRecords(favorites, onlyFavorites) ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          <SelectChip
            onClick={() => {
              setOnlyFavorites(!onlyFavorites);
            }}
            selected={onlyFavorites}
            shape="compact"
          >
            {`只看收藏（${String(favorites.length)}）`}
          </SelectChip>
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
              底线。改回 size=xs（h-6）+ 正常内距。 */}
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
      <div className={cn("flex flex-col gap-1 overflow-y-auto pr-1", EMBEDDED_SCROLL_MAX_HEIGHT)}>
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
            favorite={favorites.includes(preset.id)}
            key={preset.id}
            label={config.itemLabel}
            onToggle={c.togglePreset}

            onToggleFavorite={handleToggleFavorite}
            preset={preset}
            selected={c.selectedIds.includes(preset.id)}
            thumb={thumbs[preset.id]}
          />
        ))}
      </div>
    </aside>
  );
};
