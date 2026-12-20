"use client";

/**
 * 素材库「集合 / 配方」沉淀面板（维度 D · Stage 4）：把当前勾选存成可一键复选的
 * 命名集合；把配方（提示词 + 模型 + 尺寸）沉淀成条目并可一键回填。收藏的星标在侧栏
 * （`ResearchPresetSidebar`），这里只放成套沉淀。数据走 `research-prefs-store`
 * 的本机持久化；面板只管读写与回调，不碰生成链路（规范 17 §17.2 第④层）。
 */
import { useState } from "react";
import { FolderHeart, Trash2, WandSparkles } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";

import {
  readPrefs,
  removeCollection,
  removeRecipe,
  saveCollection,
  type ResearchRecipe,
} from "./research-prefs-store";

export const ResearchPrefsPanel = ({
  itemLabel,
  libraryKey,
  onApplyRecipe,
  onApplySelection,
  onSaveCurrentRecipe,
  selectedIds,
}: {
  /** 一行预设的称呼（按钮文案用，如「服饰」「特效」）。 */
  itemLabel: string;
  /** 分库键：收藏 / 集合 / 配方都按它存。 */
  libraryKey: string;
  /** 应用一条配方：回填提示词 / 模型 / 尺寸（由调用方接 controller）。 */
  onApplyRecipe: (recipe: ResearchRecipe) => void;
  /** 复选一个集合：把它的预设 id 组交给调用方选中。 */
  onApplySelection: (presetIds: ReadonlyArray<string>) => void;
  /** 把当前面板里的提示词 / 模型 / 尺寸存成一条配方。 */
  onSaveCurrentRecipe: (name: string) => void;
  /** 当前勾选（空则「存集合」不可用）。 */
  selectedIds: ReadonlyArray<string>;
}) => {
  const [prefs, setPrefs] = useState(() => readPrefs(libraryKey));
  const [name, setName] = useState("");
  /* 沉淀写入的防重门（幂等判据 D 档）：双击 / 连点在门关闭期间直接忽略。 */
  const [pending, setPending] = useState(false);
  const trimmed = name.trim();

  const handleSaveCollection = () => {
    if (pending || trimmed === "" || selectedIds.length === 0) {
      return;
    }
    setPending(true);
    try {
      setPrefs((prev) => ({
        ...prev,
        collections: saveCollection(libraryKey, trimmed, selectedIds),
      }));
      setName("");
    } finally {
      setPending(false);
    }
  };
  const handleSaveRecipe = () => {
    if (pending || trimmed === "") {
      return;
    }
    setPending(true);
    try {
      onSaveCurrentRecipe(trimmed);
      setPrefs(readPrefs(libraryKey));
      setName("");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="border-border bg-subtle/40 flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-base font-semibold">集合与配方</p>
        <p className="text-ink-muted text-2xs">本机沉淀 · 换机不同步</p>
      </div>
      <div className="flex items-center gap-2">
        <Input
          aria-label="集合或配方名称"
          onChange={(event) => {
            setName(event.target.value);
          }}
          placeholder="起个名字：存集合用当前勾选，存配方用当前提示词 / 模型 / 尺寸"
          value={name}
        />
        <Button
          disabled={pending || trimmed === "" || selectedIds.length === 0}
          onClick={handleSaveCollection}
          size="sm"
          variant="outline"
        >
          <FolderHeart aria-hidden data-icon="inline-start" size={16} />
          存集合（{String(selectedIds.length)}）
        </Button>
        <Button
          disabled={pending || trimmed === ""}
          onClick={handleSaveRecipe}
          size="sm"
          variant="outline"
        >
          <WandSparkles aria-hidden data-icon="inline-start" size={16} />
          存配方
        </Button>
      </div>
      {prefs.collections.length > 0 ? (
        <div aria-label="已存集合" className="flex flex-wrap items-center gap-1.5">
          {prefs.collections.map((collection) => (
            <span className="flex items-center" key={collection.id}>
              <SelectChip
                onClick={() => {
                  onApplySelection(collection.presetIds);
                }}
                shape="compact"
              >
                {`${collection.name}（${String(collection.presetIds.length)}）`}
              </SelectChip>
              <Button
                aria-label={`删除集合：${collection.name}`}
                onClick={() => {
                  setPrefs((prev) => ({
                    ...prev,
                    collections: removeCollection(libraryKey, collection.id),
                  }));
                }}
                size="xs"
                variant="ghost"
              >
                <Trash2 aria-hidden data-icon="inline-start" size={14} />
              </Button>
            </span>
          ))}
        </div>
      ) : null}
      {prefs.recipes.length > 0 ? (
        <div aria-label="已存配方" className="flex flex-col gap-1">
          {prefs.recipes.map((recipe) => (
            <div className="flex min-w-0 items-center gap-1.5" key={recipe.id}>
              <Button
                className="min-w-0 flex-1 justify-start"
                onClick={() => {
                  onApplyRecipe(recipe);
                }}
                size="xs"
                variant="outline"
              >
                <span className="truncate">
                  {`${recipe.name} · ${recipe.modelName ?? "默认模型"}${
                    recipe.aspectRatio === undefined ? "" : ` · ${recipe.aspectRatio}`
                  }`}
                </span>
              </Button>
              <Button
                aria-label={`删除配方：${recipe.name}`}
                onClick={() => {
                  setPrefs((prev) => ({ ...prev, recipes: removeRecipe(libraryKey, recipe.id) }));
                }}
                size="xs"
                variant="ghost"
              >
                <Trash2 aria-hidden data-icon="inline-start" size={14} />
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-ink-muted text-2xs">
          还没有沉淀 —— 起个名字，把当前勾选{itemLabel}存成集合，或把这次生成用的提示词 / 模型 /
          尺寸存成配方。
        </p>
      )}
    </div>
  );
};
