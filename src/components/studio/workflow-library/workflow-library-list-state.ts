"use client";

/**
 * 工作流库左栏的**本地记忆层**（#6471 从 WorkflowLibraryList 拆出，过 `max-lines` 硬口径）：
 * 布局 / 视图 / 收藏 / 置顶 / 最近 这几口的读写键、读回纯函数，以及把它们收成一个
 * controller 的 `useWorkflowListUiState`。视图文件只消费 controller，不再自己碰 storage。
 */

import { useState } from "react";

import { readStorageItem, writeStorageItem } from "~/lib/browser-storage";
import { omitKey } from "~/lib/omit-key";
import {
  readStoredView,
  VIEW_TAB_STORAGE_KEY,
  type WorkflowTreeViewId,
} from "./workflow-library-views";
import { WORKFLOW_TREE_LAYOUTS, type WorkflowTreeLayoutId } from "./workflow-tree";
/** 布局偏好的本地持久化键（写不进就退化为会话内记忆，不致命）。 */
const LAYOUT_STORAGE_KEY = "comfyapp:workflow-library:tree-layout";

function readStoredLayout(): WorkflowTreeLayoutId {
  const raw = readStorageItem(LAYOUT_STORAGE_KEY);
  return WORKFLOW_TREE_LAYOUTS.find((layout) => layout.id === raw)?.id ?? "source";
}
const FAVORITES_KEY = "workflow-library-favorites:v1";
const PINNED_KEY = "workflow-library-pinned:v1";
const RECENTS_KEY = "workflow-library-recents:v1";
const VIEW_MODE_KEY = "workflow-library-view-mode:v1";

function readIdMap(key: string): Record<string, true> {
  try {
    const raw = readStorageItem(key);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, true> = {};
    for (const id of parsed) {
      if (typeof id === "string" && id) {
        out[id] = true;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function readRecents(): Array<string> {
  try {
    const raw = readStorageItem(RECENTS_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
export function useWorkflowListUiState() {
  const [layout, setLayoutState] = useState<WorkflowTreeLayoutId>(readStoredLayout);
  const [viewMode, setViewMode] = useState<"list" | "grid">(() => {
    const raw = readStorageItem(VIEW_MODE_KEY);
    return raw === "grid" ? "grid" : "list";
  });
  const [favorites, setFavorites] = useState<Record<string, true>>(() => readIdMap(FAVORITES_KEY));
  const [pinned, setPinned] = useState<Record<string, true>>(() => readIdMap(PINNED_KEY));
  const [recents, setRecents] = useState<Array<string>>(readRecents);
  const [view, setViewState] = useState<WorkflowTreeViewId>(readStoredView);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const toggleFavorite = (id: string) => {
    const next: Record<string, true> = favorites[id]
      ? omitKey(favorites, id)
      : { ...favorites, [id]: true };
    writeStorageItem(FAVORITES_KEY, JSON.stringify(Object.keys(next)));
    setFavorites(next);
  };
  const togglePin = (id: string) => {
    const next: Record<string, true> = pinned[id] ? omitKey(pinned, id) : { ...pinned, [id]: true };
    writeStorageItem(PINNED_KEY, JSON.stringify(Object.keys(next)));
    setPinned(next);
  };
  const markRecent = (id: string) => {
    const next = [id, ...recents.filter((x) => x !== id)].slice(0, 20);
    writeStorageItem(RECENTS_KEY, JSON.stringify(next));
    setRecents(next);
  };
  const setLayout = (next: WorkflowTreeLayoutId) => {
    setLayoutState(next);
    setExpanded({});
    writeStorageItem(LAYOUT_STORAGE_KEY, next);
  };
  const setView = (next: WorkflowTreeViewId) => {
    setViewState(next);
    writeStorageItem(VIEW_TAB_STORAGE_KEY, next);
  };
  const clearRecent = () => {
    writeStorageItem(RECENTS_KEY, "[]");
    setRecents([]);
  };
  const toggleViewMode = () => {
    const next = viewMode === "list" ? "grid" : "list";
    setViewMode(next);
    writeStorageItem(VIEW_MODE_KEY, next);
  };

  const setViewModeAndStore = (next: "list" | "grid") => {
    setViewMode(next);
    writeStorageItem(VIEW_MODE_KEY, next);
  };

  return {
    clearRecent,
    expanded,
    favorites,
    layout,
    markRecent,
    pinned,
    recents,
    setExpanded,
    setLayout,
    setView,
    setViewMode: setViewModeAndStore,
    toggleFavorite,
    togglePin,
    toggleViewMode,
    view,
    viewMode,
  };
}
