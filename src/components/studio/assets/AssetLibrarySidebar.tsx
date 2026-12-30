"use client";

import { EMBEDDED_SCROLL_MAX_HEIGHT } from "~/components/ui/overlay-max-height";
import { SelectChip } from "~/components/ui/select-chip";
import { cn } from "~/lib/utils";
import type { FolderNode } from "~/lib/media/asset-folders";

import { AssetFolderTree } from "./AssetFolderTree";
import type { AssetFoldersController } from "./hooks/use-asset-folders";
import type { AssetLibraryController } from "./hooks/use-asset-library";

/** 归属两档（「全部」档随目录树改版移除：目录按归属分棵，跨档合并会让目录归属产生歧义）。 */
const SCOPES = [
  { key: "public", label: "公共资产" },
  { key: "project", label: "项目资产" },
] as const;

export type AssetLibrarySidebarProps = {
  controller: AssetLibraryController;
  folders: AssetFoldersController;
  onClearSelection: () => void;
  onCreateFolder: (parentPath: string | null) => void;
  onDeleteFolder: (node: FolderNode) => void;
  /** 拖拽移动完成后只移除成功移动的 id（失败项留在选择集里，）。 */
  onRemoveFromSelection?: ((ids: ReadonlyArray<string>) => void) | undefined;
  onRenameFolder: (path: string, name: string) => void;
};

/** 资产库左栏：归属两档 + 目录树。 */
export const AssetLibrarySidebar = ({
  controller: c,
  folders,
  onClearSelection,
  onCreateFolder,
  onDeleteFolder,
  onRemoveFromSelection,
  onRenameFolder,
}: AssetLibrarySidebarProps) => {
  return (
    <aside className="w-56 shrink-0">
      <div aria-label="按归属筛选" className="mb-3 flex flex-wrap gap-2" role="radiogroup">
        {SCOPES.map((scopeOption) => (
          <SelectChip
            key={scopeOption.key}
            onClick={() => {
              onClearSelection();
              c.setScope(scopeOption.key);
            }}
            selected={c.scope === scopeOption.key}
            shape="pill"
          >
            <span>{scopeOption.label}</span>
          </SelectChip>
        ))}
      </div>
      {/* 目录树的滚动上限走共享档（design-md 契约：浮层/内嵌滚动高度不写 vh 字面量）。 */}
      <div className={cn("custom-scrollbar overflow-y-auto pr-1 pb-2", EMBEDDED_SCROLL_MAX_HEIGHT)}>
        <AssetFolderTree
          category={c.category}
          categoryTotals={folders.categoryTotals}
          error={folders.error}
          loading={folders.loading}
          onCreateFolder={onCreateFolder}
          onDeleteFolder={onDeleteFolder}
          onDropAssets={(ids, path) => {
            void folders.moveAssets(ids, path).then((result) => {
              if (onRemoveFromSelection === undefined) {
                if (result.moved.length > 0) {
                  onClearSelection();
                }
                return;
              }
              onRemoveFromSelection(result.moved);
            });
          }}
          onRenameFolder={onRenameFolder}
          onRetry={folders.retry}
          onSelectCategory={(category) => {
            onClearSelection();
            c.switchCategory(category);
          }}
          onSelectFolder={c.selectFolder}
          subdirPath={c.subdirPath}
          treesByCategory={folders.treesByCategory}
        />
      </div>
    </aside>
  );
};
