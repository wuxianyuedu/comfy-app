import { Copy, FileText, FolderOpen, FolderPlus, Maximize2, MoreHorizontal } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import type { TaskItem } from "./history-types";
import type { STATUS_STYLE } from "./history-utils";

export const HistoryTaskActionBar = ({
  busy,
  failed,
  onAddToLibrary,
  onCancel,
  onCopyForReprint,
  onOpenDetail,
  onOpenFolder,
  onOpenLog,
  onRemove,
  onRetry,
  retrying,
  st,
  task,
  terminal,
}: {
  busy: boolean;
  failed: boolean;
  onAddToLibrary: (task: TaskItem) => void;
  onCancel: (id: string) => void;
  onCopyForReprint: (task: TaskItem) => void;
  onOpenDetail: (id: string) => void;
  onOpenFolder: (task: TaskItem) => void;
  onOpenLog: (task: TaskItem) => void;
  onRemove: (id: string) => void;
  onRetry: (task: TaskItem) => void;
  retrying: boolean;
  st: (typeof STATUS_STYLE)[string];
  task: TaskItem;
  terminal: boolean;
}) => {
  return (
    <div className="border-border-subtle flex flex-wrap items-center gap-2 border-t px-4 py-1.5">
      <Button
        aria-label="详情：查看这一条的任务"
        className="text-ink-faint hover:text-primary-strong gap-1"
        onClick={() => {
          onOpenDetail(task.id);
        }}
        size="xs"
        variant="ghost"
      >
        <Maximize2 aria-hidden className="size-3" data-icon="inline-start" />
        详情
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label="更多操作"
              className="text-ink-faint hover:text-primary-strong gap-1"
              size="xs"
              variant="ghost"
            />
          }
        >
          <MoreHorizontal aria-hidden className="size-3" data-icon="inline-start" />
          更多
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem
            onClick={() => {
              onOpenLog(task);
            }}
          >
            <FileText aria-hidden className="size-4" />
            查看日志
          </DropdownMenuItem>
          {terminal ? (
            <>
              <DropdownMenuItem
                disabled={busy}
                onClick={() => {
                  onOpenFolder(task);
                }}
              >
                <FolderOpen aria-hidden className="size-4" />
                打开输出目录
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busy}
                onClick={() => {
                  onCopyForReprint(task);
                }}
              >
                <Copy aria-hidden className="size-4" />
                复制去重投
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busy}
                onClick={() => {
                  onAddToLibrary(task);
                }}
              >
                <FolderPlus aria-hidden className="size-4" />
                加入资产库
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="ml-auto flex items-center gap-1.5">
        {st.isActive && (
          <Button
            className="rounded-lg px-2.5"
            onClick={() => {
              onCancel(task.id);
            }}
            size="xs"
            variant="warning"
          >
            取消
          </Button>
        )}
        {(failed || task.status === "SUCCEEDED") && (
          <Button
            className="border-primary/40 text-primary-strong hover:bg-primary/10 rounded-lg border px-2.5"
            disabled={retrying}
            onClick={() => {
              onRetry(task);
            }}
            size="xs"
            variant="ghost"
          >
            {retrying ? "提交中…" : "↻ 重试"}
          </Button>
        )}
        <Button
          className="text-ink-faint hover:text-danger-strong rounded-lg px-2.5"
          onClick={() => {
            onRemove(task.id);
          }}
          size="xs"
          variant="ghost"
        >
          删除
        </Button>
      </div>
    </div>
  );
};

export type HistoryTaskCardProps = {
  /** 这一条的动作（输出目录 / 复制去重投）正在进行吗——按钮禁用态，判据在 controller。 */
  busy: boolean;
  /**
   * 悬停才显示错误条与底部动作排（相关记录的实验开关）。
   * 开启后两组信息默认不可见；卡片高度不变，避免悬停时整行跳动。
   */
  hoverReveal: boolean;
  /** 「把这条的产物加入资产库」（相关记录）：打开归属 / 分类选择弹窗。 */
  onAddToLibrary: (task: TaskItem) => void;
  onCancel: (id: string) => void;
  /** 「复制去重投」：把本次提交内容复制到剪贴板，回画布改完再投。 */
  onCopyForReprint: (task: TaskItem) => void;
  onOpenDetail: (id: string) => void;
  /** 打开这一条的产物目录（comfyapp:// 深链）。 */
  onOpenFolder: (task: TaskItem) => void;
  /** 打开这一条的执行日志弹窗（与队列页同一份）。 */
  onOpenLog: (task: TaskItem) => void;
  onRemove: (id: string) => void;
  onRetry: (task: TaskItem) => void;
  /** 切换这一条的批量选择（相关记录）。 */
  onToggleSelected: (id: string) => void;
  /** 进行中任务的模拟进度（0-100）。 */
  progress: number;
  /** 重试请求是否进行中（按钮禁用态）。 */
  retrying: boolean;
  /** 这一条是否被批量选中（相关记录）。 */
  selected: boolean;
  task: TaskItem;
};
