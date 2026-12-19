"use client";

/** 画布的浮动工具栏（添加节点 / 适应视图 / 导出 JSON / 清空画布），纯展示。 */
import { Plus } from "lucide-react";

import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";

type CanvasToolbarProps = {
  /** 打开建节点菜单（与右键 / 空态按钮 / Insert 快捷键同一份菜单）。 */
  onAddNode: () => void;
  onClear: () => void;
  onExport: () => void;
  onFitView: () => void;
};

/** 悬浮工具条上的文字动作共用同一套「幽灵」外观；min-h-6 保 24px 命中区。 */
const ghostTool =
  "text-ink-soft hover:bg-subtle min-h-6 h-auto rounded-full px-3 py-1 text-xs font-normal transition-colors";

export const CanvasToolbar = ({ onAddNode, onFitView, onExport, onClear }: CanvasToolbarProps) => {
  return (
    <div className="border-border-strong bg-panel shadow-shadow-strong z-canvas-ui absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border px-2 py-1.5 shadow-lg">
      <span className="text-primary-strong text-2xs flex items-center px-2 font-medium">
        <Icon className="mr-1.5" name="sparkles" size={16} />
        无限画布
      </span>
      <span className="bg-border-strong h-4 w-px" />
      <Button
        aria-keyshortcuts="Insert Shift+F10"
        className="ml-1"
        onClick={onAddNode}
        size="xs"
        variant="primary"
      >
        <Plus aria-hidden className="size-4" data-icon="inline-start" />
        添加节点
      </Button>
      <Button className={ghostTool} onClick={onFitView} variant="ghost">
        适应视图
      </Button>
      <Button className={ghostTool} onClick={onExport} variant="ghost">
        导出 JSON
      </Button>
      <Button
        className={`${ghostTool} ml-2 hover:text-red-700 dark:hover:text-red-300`}
        onClick={onClear}
        variant="ghost"
      >
        清空画布
      </Button>
    </div>
  );
};
