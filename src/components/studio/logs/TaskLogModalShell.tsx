"use client";

/**
 * 「执行日志」弹窗的外壳（规范 §12.12 / 硬规则 20）：队列页的 `QueueTaskLogModal` 与
 * 工作流库的 `WorkflowRunLogModal` 此前各自写了同一套 Dialog 外壳 —— 逐行重合 66.5%：
 * 同一个 `Dialog` + `DialogContent`（`bg-transparent p-0 ring-0` + `popupClassName` 给宽度）、
 * 同一条「宽度只由弹窗外壳给一次」的注释、同一个 `h-[85vh] rounded-2xl shadow-2xl`
 * 面板、同一排头部（图标 + 「执行日志」+ 名称悬停提示 + 动作组）。
 * 改一处漏一处就是两扇弹窗在同一件事上给出不同读数。
 *
 * 两边的**差异只有四样**（测试定位 id / 身份那一段 / 动作组 / 时间线内容），全部经
 * props 注入；本件不做 IO、不碰 store、不知道日志从哪来。
 */
import { FileText, X } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { Hint } from "~/components/ui/hint";

export type TaskLogModalShellProps = {
  /** 头部右侧的动作组（取消 / 切换任务 / 完整输出 / 加宽）。 */
  actions: ReactNode;
  /** 时间线主体（`TaskLogTimeline`）。 */
  children: ReactNode;
  /** 挂在 Dialog 内、时间线之外的附加弹窗（如「查看完整输出」）。 */
  extra?: ReactNode;
  /** 头部中间那一段：名称悬停提示 + 来源徽标 + 状态徽标（各弹窗自己的读数）。 */
  identity: ReactNode;
  /** 关闭弹窗（点 ✕ 或 Esc / 点遮罩都走它）。 */
  onClose: () => void;
  /** 弹窗外壳的 `data-testid`（两扇弹窗各一个，用例按它定位）。 */
  testId: string;
  /** 弹窗宽度档（`modalWidth(…)` 现算，各弹窗自己的记忆键也各自一份）。 */
  widthClass: string;
};

export const TaskLogModalShell = ({
  actions,
  children,
  extra,
  identity,
  onClose,
  testId,
  widthClass,
}: TaskLogModalShellProps) => {
  /* 关闭语义（Esc / 点遮罩 / 焦点锁与归还）交给 `ui/dialog`：此前自绘遮罩 +
   * 手写「点到自己才算关闭」的判定，Esc 没接、焦点不锁也不归还。 */
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-label="执行日志"
        className="bg-transparent p-0 ring-0"
        data-testid={testId}
        popupClassName={widthClass}
        showCloseButton={false}
      >
        {/* 宽度只由弹窗外壳给一次（`popupClassName`）：内层面板若再带宽度类，会比被基类
            `max-w-[calc(100%-2rem)]` 封顶的外壳宽出 16px、向右溢出，加宽后左右留白
            不对称（与 LogPanel 同形同修，口径见 `~/components/ui/dialog-width`）。 */}
        <div className="border-border bg-panel flex h-[85vh] flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/12 dark:shadow-black/60">
          {/* Header */}
          <div className="border-border bg-card flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
            <div className="flex min-w-0 items-center gap-2">
              <FileText className="text-primary-strong shrink-0" size={16} />
              <span className="text-ink truncate text-sm font-semibold">执行日志</span>
              {identity}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {actions}
              <Hint accessibleName label="关闭">
                <Button
                  className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                  onClick={onClose}
                  size="icon-sm"
                  variant="ghost"
                >
                  <X data-icon="inline-start" size={16} />
                </Button>
              </Hint>
            </div>
          </div>

          {/* 时间线主体（级别筛选 + 自动滚动 + 虚拟列表 + 底栏计数）—— 共享组件 */}
          {children}
        </div>
      </DialogContent>
      {extra}
    </Dialog>
  );
};

/** 名称那一格的悬停提示：两扇弹窗同口径（长工作流名截断 + 悬停看全名）。 */
export const TaskLogNameHint = ({ name }: { name: string }) => {
  return (
    <Hint label={name}>
      <span className="text-ink-muted text-2xs max-w-55 truncate">{name}</span>
    </Hint>
  );
};

/** 「查看 comfy-cli 完整输出」那枚按钮：两扇弹窗同口径（同一句悬停提示 + ghost 档）。 */
export const TaskLogRawCliButton = ({
  disabled,
  onClick,
  testId,
}: {
  disabled: boolean;
  onClick: () => void;
  testId: string;
}) => {
  return (
    <Hint label="查看 comfy-cli 完整输出（未经截断、可格式化 JSON）" wrap>
      <Button
        className="text-ink-muted hover:text-ink-strong"
        data-testid={testId}
        disabled={disabled}
        onClick={onClick}
        size="xs"
        variant="ghost"
      >
        查看完整输出
      </Button>
    </Hint>
  );
};

/** 时间线顶部的错误横幅（两扇弹窗同款：destructive 软底 + 圆角 + 可换行正文）。 */
export const TaskLogErrorBanner = ({
  children,
  testId,
}: {
  children: ReactNode;
  testId?: string;
}) => {
  return (
    <div
      className="border-destructive/30 bg-destructive/6 text-destructive mb-2 flex-col gap-1 rounded border p-2 text-sm"
      data-testid={testId}
    >
      <div className="wrap-break-word whitespace-pre-wrap">{children}</div>
    </div>
  );
};
