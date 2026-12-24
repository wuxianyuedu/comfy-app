"use client";

/**
 * `CharacterLibrary` — 角色库页：跨项目的二次元角色档案池。
 *
 * 工具行：关键词搜索 + 状态档 + 预置 / 批量生图两个动作 + 生成进度对账；
 * 标签行：按标签分面（当前过滤下的命中数）多选筛选（AND 语义，选得越多越窄）；
 * 网格：竖版立绘卡。取数与业务规则在 `useCharacterLibrary`，本文件只做组合与
 * 弹层编排（规范 17 §17.2 第④层）。
 */
import { useMemo, useState } from "react";

import { DocumentFrame } from "~/components/studio/shell/ViewContainer.tsx";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems.tsx";
import { AuroraBackdrop } from "~/components/ui/aurora-background";
import { PageHeader } from "~/components/ui/page-header";
import { CharacterBulkBar } from "./CharacterBulkBar";
import { CharacterTagFilter } from "./CharacterTagFilter";
import { QualityWarning } from "./CharacterLibraryParts";
import { CharacterLibraryToolbar } from "./CharacterLibraryToolbar";
import { CharacterLibraryGrid } from "./CharacterLibraryGrid";
import { CharacterLibraryDialogs } from "./CharacterLibraryDialogs";
import { useCharacterLibrary } from "./hooks/use-character-library";
import { useCharacterPaging } from "./hooks/use-character-paging";
import { useCharacterRangeSelect } from "./hooks/use-character-range-select";
import { useCharacterLibraryDialogs } from "./hooks/use-character-library-dialogs";

export const CharacterLibrary = () => {
  const c = useCharacterLibrary();
  /** 选择模式：勾选后卡片出现 checkbox，批量生图只对选中角色入队。 */
  const [selectingCharacters, setSelectingCharacters] = useState(false);
  /* 分页与范围选择各收在子 hook，视图只接线。 */
  const paging = useCharacterPaging(c.items, `${c.q}|${c.status}|${c.selectedTags.join(",")}`);
  const handleToggleCharacter = useCharacterRangeSelect({
    addSelection: c.addCharacterSelection,
    itemIds: c.items.map((item) => item.id),
    toggleSelection: c.toggleCharacterSelection,
  });
  const dialogs = useCharacterLibraryDialogs({ controller: c, selectingCharacters });

  const toggleSelecting = () => {
    if (selectingCharacters) {
      c.clearCharacterSelection();
    }
    setSelectingCharacters((prev) => !prev);
  };

  /** 状态角标总和 = 角色库总量（当前用户）。 */
  const total = useMemo(
    () => Object.values(c.statusCounts).reduce((sum, n) => sum + n, 0),
    [c.statusCounts],
  );
  return (
    <DocumentFrame
      backdrop={<AuroraBackdrop />}
      className="px-4 pt-4 pb-6 sm:px-8 sm:pt-5 sm:pb-8"
      width="wide"
    >
      <PageHeader srTitle={pageHeaderTitle("characters")} />

      {/* ── 工具行：搜索 + 状态档 + 动作 ── */}
      <CharacterLibraryToolbar
        generating={c.generating}
        onCreate={dialogs.openCreate}
        onGenerate={dialogs.openGenerate}
        onOpenSeed={dialogs.openSeed}
        onScoreAll={() => {
          void c.scoreAllQuality();
        }}
        onSearchChange={c.setQ}
        onSelectingToggle={toggleSelecting}
        onStatusChange={c.setStatus}
        onSyncNow={c.syncNow}
        q={c.q}
        scoring={c.scoring}
        selectedCount={c.selectedCharacterIds.length}
        selectingCharacters={selectingCharacters}
        status={c.status}
        statusCounts={c.statusCounts}
      />

      {selectingCharacters ? (
        <CharacterBulkBar
          onClear={c.clearCharacterSelection}
          onInvert={() => {
            c.invertCharacterSelection(c.items.map((item) => item.id));
          }}
          onSelectAll={() => {
            c.addCharacterSelection(c.items.map((item) => item.id));
          }}
          selectedCount={c.selectedCharacterIds.length}
          visibleCount={c.items.length}
        />
      ) : null}

      {/* ── 质量问题提示条：批量打分后发现低分立绘 ── */}
      {c.flaggedCount !== null && c.flaggedCount > 0 ? (
        <QualityWarning
          count={c.flaggedCount}
          onRegenerate={() => {
            void c.regenerateFlagged();
          }}
          regenerating={c.regenerating}
        />
      ) : null}

      {/* ── 标签筛选行（多选 AND；默认折叠 + 可检索）── */}
      <CharacterTagFilter
        onClear={c.clearTags}
        onToggle={c.toggleTag}
        selectedTags={c.selectedTags}
        tagFacets={c.tagFacets}
      />

      <p className="text-ink-fainter text-2xs mb-3">
        共 {total} 个角色
        {c.selectedTags.length > 0 ? ` · 已按 ${c.selectedTags.length} 枚标签取交集` : ""}
      </p>

      {/* ── 角色网格 ── */}
      <CharacterLibraryGrid
        controller={c}
        onOpenSeed={dialogs.openSeed}
        onToggleCharacter={handleToggleCharacter}
        paging={paging}
        selectingCharacters={selectingCharacters}
        total={total}
      />

      <CharacterLibraryDialogs controller={c} dialogs={dialogs} />
    </DocumentFrame>
  );
};
