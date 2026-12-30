"use client";

// 「项目」行操作菜单：锚点开在右键 / 更多按钮的位置，供编辑名称与删除项目。

import { Pencil, Trash2 } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";

export const SidebarProjectsContextMenu = ({
  onClose,
  onDelete,
  onRename,
  target,
}: {
  onClose: () => void;
  onDelete: (project: { id: string; name: string }) => void;
  onRename: (project: { id: string; name: string }) => void;
  target: { project: { id: string; name: string }; x: number; y: number };
}) => {
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <DropdownMenuTrigger
        aria-hidden
        className="pointer-events-none fixed size-0"
        style={{ left: target.x, top: target.y }}
        tabIndex={-1}
      />
      <DropdownMenuContent align="start" side="bottom">
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => {
              onRename(target.project);
            }}
          >
            <Pencil data-icon="inline-start" size={14} />
            <span>编辑名称</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              onDelete(target.project);
            }}
            variant="destructive"
          >
            <Trash2 data-icon="inline-start" size={14} />
            <span>删除项目</span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
