"use client";

/* 与资源库整页 `library/ResourceLibrary` 的剩余重合是外层骨架的 class 串：结果区同源
 * （`MaterialLibraryContent`）、状态同源（`use-material-library`）。不合并的理由见那一侧
 * 文件头：一个是整页、一个是画布抽屉，合起来要靠 props 猜「这屏在哪」。 */

import { ChevronLeft, CircleHelp, Plus, Search, X } from "lucide-react";
import { Hint } from "~/components/ui/hint";
import { textHandler } from "~/lib/form-props";
import { ARTIFACT_ROOT_DIR } from "~/lib/media/output-layout";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { useState } from "react";

import { MaterialLibraryContent } from "./MaterialLibraryContent";
import { BreadcrumbPath } from "~/components/ui/breadcrumb-path";
import { DisplayDensityToggle } from "~/components/ui/display-density-toggle";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";

import { useMaterialLibrary, type MaterialScope } from "./hooks/use-material-library";
import type { MaterialItem } from "~/lib/media/materials-client";

/* 对外类型再导出：历史消费方从本文件 import MaterialItem，保持 API 不变。 */
export type { MaterialItem };

/* ── Types ───────────────────────────────────────────────── */

type DisplayMode = "grid" | "list";

/** 作用域白名单：`Tabs` 的 `onValueChange` 给的是 `string`，收窄回联合类型。 */
const MATERIAL_SCOPE_VALUES: ReadonlyArray<string> = ["project", "cross"];

function isMaterialScope(value: unknown): value is MaterialScope {
  return typeof value === "string" && MATERIAL_SCOPE_VALUES.includes(value);
}

/* ── Component ───────────────────────────────────────────── */

type MaterialLibraryPanelProps = {
  onClose: () => void;
  /** 把素材投放到画布（由 ProjectCanvas 实现建节点）。 */
  onUse?: (item: MaterialItem) => void;
  /** 当前画布项目 id；为空时只能看到共享素材，上传会被禁用。 */
  projectId?: string | null;
};

/**
 * 素材库面板 —— 纯展示层（规范 17 §17.2 第③层）。
 * 状态与网络在 hooks/use-material-library.ts + lib/materials-client.ts，
 * 本文件只渲染 + 上抛事件；对外 props 与导出名保持不变，消费方零改动。
 */
export const MaterialLibraryPanel = ({ onClose, projectId, onUse }: MaterialLibraryPanelProps) => {
  const c = useMaterialLibrary({ projectId });
  /* 显示密度（网格/列表）是纯视觉偏好，与业务数据无关，留在视图层。 */
  const [display, setDisplay] = useState<DisplayMode>("grid");
  const {
    scope,
    folder,
    search,
    folders,
    uploading,
    error,
    searching,
    showItems,
    breadcrumbSegments,
    setScope,
    setSearch,
    enterFolder,
    upload,
    refresh,
  } = c;
  /* 素材上传选择器：多选、无类型限制（素材库也收音频/视频）。 */
  const uploadPicker = useFilePicker({
    multiple: true,
    onPick: (_first, files) => {
      void upload(files);
    },
  });

  return (
    <aside className="bg-panel border-border-strong flex h-full w-90 shrink-0 flex-col overflow-hidden border-l">
      {/* ── Header ── */}
      <div className="border-border-strong flex items-center gap-2 border-b px-4 py-3">
        <h2 className="text-ink-bright flex-1 text-sm font-semibold">素材库</h2>
        <Hint
          accessibleName
          label={`素材保存在 ${ARTIFACT_ROOT_DIR}/materials 下，可直接把文件丢进对应分类目录`}
        >
          <Button
            className="text-ink-muted hover:bg-subtle hover:text-ink-soft rounded-md"
            size="icon-xs"
            variant="ghost"
          >
            <CircleHelp data-icon="inline-start" size={14} />
          </Button>
        </Hint>
        {/* 显示密度切换 —— 三处逐字相同的孪生对已收口到基元（ISSUE #1925）。 */}
        <DisplayDensityToggle onChange={setDisplay} value={display} />
        <Hint accessibleName label="关闭">
          <Button
            className="text-ink-muted hover:bg-subtle hover:text-ink-soft rounded-md"
            onClick={onClose}
            size="icon-xs"
            variant="ghost"
          >
            <X data-icon="inline-start" size={14} />
          </Button>
        </Hint>
      </div>

      {/* ── Tabs（下划线页签）──
          此前选中给下边框、未选中没写，未选中那枚矮 2px、切换时基线上下跳；
          与 HistoryPanel 的作用域切换逐字同形（规范 16 §16.2.4.75）。
          改用 `ui/tabs` 的 `line` 档：选中态由 `data-active` 驱动，两枚同高同基线。 */}
      <Tabs
        className="gap-0"
        onValueChange={(value) => {
          if (isMaterialScope(value)) {
            setScope(value);
          }
        }}
        value={scope}
      >
        <TabsList
          className="border-border-strong line-tab-list w-full justify-start gap-4 rounded-none border-b px-4 pt-2"
          variant="line"
        >
          {[
            {
              /* SAFETY: 类型断言已复核 */
              id: "project" as MaterialScope,
              label: "本项目",
            },
            {
              /* SAFETY: 类型断言已复核 */
              id: "cross" as MaterialScope,
              label: "跨项目",
            },
          ].map((scopeItem) => (
            <TabsTrigger
              className="line-tab-trigger-on-rule flex-none rounded-none px-0 pb-2.5 text-sm font-medium"
              key={scopeItem.id}
              value={scopeItem.id}
            >
              {scopeItem.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {/* ── Search + upload ── */}
      <div className="flex items-center gap-2 px-4 py-3">
        <div className="border-border-strong bg-subtle flex flex-1 items-center gap-2 rounded-lg border px-3 py-2">
          <Search className="text-ink-muted shrink-0" size={14} />
          <Input
            className="text-ink-bright placeholder:text-ink-fainter h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 text-xs focus-visible:ring-0"
            onChange={textHandler(setSearch)}
            placeholder={folder === null ? "搜索全部素材" : "在当前分类搜索"}
            type="text"
            value={search}
          />
          {search && (
            <Hint accessibleName label="清空">
              <Button
                className="text-ink-fainter hover:text-ink-soft shrink-0 hover:bg-transparent"
                onClick={() => {
                  setSearch("");
                }}
                size="icon-xs"
                variant="ghost"
              >
                <X data-icon="inline-start" size={12} strokeWidth={2.5} />
              </Button>
            </Hint>
          )}
        </div>
        <FilePicker {...uploadPicker.inputProps} />
        <Hint
          label={
            folder === null
              ? "上传到「参考素材」"
              : `上传到「${folders.find((fld) => fld.id === folder)?.name ?? folder}」`
          }
          wrap
        >
          <Button
            className="text-ink-soft hover:bg-subtle hover:text-ink-bright rounded-lg"
            disabled={uploading}
            onClick={uploadPicker.open}
            size="icon"
            variant="ghost"
          >
            {uploading ? (
              <Spinner className="size-4" />
            ) : (
              <Plus data-icon="inline-start" size={16} />
            )}
          </Button>
        </Hint>
      </div>

      {/* ── Breadcrumb（多级路径，每段独立可点击）──
          走 `~/components/ui/breadcrumb-path`（规范 16 §16.2.4.72）：
          这段渲染与资源库页此前各写一份、class 串逐字相同。 */}
      <div className="flex items-center px-4 pb-2">
        <BreadcrumbPath
          navigable={!searching}
          onNavigate={enterFolder}
          segments={breadcrumbSegments}
        />
        {/* 返回按钮：仅在进入某分类且非搜索时显示 */}
        {showItems && !searching && folder !== null && (
          <Button
            className="text-ink-muted hover:bg-subtle hover:text-ink-soft text-2xs ml-auto h-auto shrink-0 gap-1 rounded-md px-2 py-1 font-normal"
            onClick={() => {
              enterFolder(null);
            }}
            variant="ghost"
          >
            <ChevronLeft data-icon="inline-start" size={11} strokeWidth={2.5} />
            返回
          </Button>
        )}
      </div>

      {/* ── Error banner ── */}
      {error !== null && (
        <div className="border-destructive/30 bg-destructive/10 mx-4 mb-2 flex items-start gap-2 rounded-lg border px-3 py-2">
          <span className="text-destructive text-2xs min-w-0 flex-1 wrap-break-word">{error}</span>
          <Button
            className="text-destructive text-2xs shrink-0 underline hover:bg-transparent"
            onClick={refresh}
            size="xs"
            variant="ghost"
          >
            重试
          </Button>
        </div>
      )}

      <MaterialLibraryContent
        c={c}
        display={display}
        onOpenUploadPicker={() => uploadPicker.open}
        {...(onUse === undefined ? {} : { onUse })}
      />
    </aside>
  );
};
