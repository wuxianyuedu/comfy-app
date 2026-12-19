"use client";

/**
 * FullScreenDialog —— 全屏视图形态的弹窗原语（铺满标题行下方的内容区）。与 `ui/dialog` 的 `DialogContent`（居中卡片）同族但**形态不同**：全屏视图要「让出窗口标题行、铺满其余内容区」。
 * 不能靠调用处覆盖拼出来：`top-title-bar` / `bottom-6` 是本项目自定义工具类，`cn` 不认识它们，默认的 `top-1/2` 与 `-translate-y-1/2` 会**残留**（实测），把面板顶到标题行上方、底部还留一条缝；定位只由 `full-screen-layer.ts` 常量给出，调用处只提供布局类（§17.2 第③层只渲染）。
 * 行为沿用 base-ui Dialog：Esc 关闭、焦点锁在面板内、关闭后焦点归还，走 Portal（不受祖先 `backdrop-filter` / `transform` 影响，它们会给 `position: fixed` 另建包含块）；点弹窗外不关闭（`disablePointerDismissal`，全屏下弹窗外只剩窗口标题栏，误关案例见 Root 处注释）。
 */

import type { ReactNode } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

import { cn } from "~/lib/utils";
import { FULL_SCREEN_LAYER_ABOVE_STATUS_BAR_CLASS } from "~/lib/full-screen-layer";
import { dialogBackdropClass } from "~/components/ui/dialog-overlay";

export type FullScreenDialogProps = {
  children: ReactNode;
  /** 该视图自身的布局 class（`bg-bg` 之外的补充）。 */
  className?: string;
  /** 无障碍名称：渲染成只读屏器可见的标题，并自动接到弹窗的 `aria-labelledby`。 */
  label: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** 面板内定位层的 z-index 工具类，须高于它要盖住的那层浮层（默认 `z-100`）。 */
  zClass?: string;
};

export const FullScreenDialog = ({
  open,
  onOpenChange,
  label,
  zClass = "z-100",
  className,
  children,
}: FullScreenDialogProps) => {
  return (
    /* 全屏视图铺满标题行下方后，弹窗外唯一可点的就是窗口标题栏；base-ui
        默认「点弹窗外即关闭」，于是用户点标题栏（想拖动窗口的肌肉记忆）
        会把整个全屏视图关掉（用户实测反馈）。全屏视图只该由显式出口
        （退出按钮 / Esc）关闭，故禁掉指针关闭，Esc 不受影响。 */
    <DialogPrimitive.Root disablePointerDismissal onOpenChange={onOpenChange} open={open}>
      <DialogPrimitive.Portal>
        {/* 遮罩与 `ui/dialog` / `ui/sheet` **同一份**（`dialog-overlay.ts` 的
            默认档）：它同时满足「让出标题行」的硬判据（ISSUE #310），另写一份必然
            漂移 —— 这里此前传 `bg-black/40` 覆盖，于是全屏视图的遮罩比弹窗的更重、
            且不随主题（同一件事两套底色，ISSUE #1742 收口成 `--color-scrim`）。 */}
        <DialogPrimitive.Backdrop className={dialogBackdropClass()} />
        <DialogPrimitive.Popup
          className={cn(
            /* 定位不铺到 bottom-0：底部状态栏是 z-toast 的固定悬浮层，会把
               面板最后 24px 压住（日志全屏视图实测「最后几行看不到」）。 */
            `${FULL_SCREEN_LAYER_ABOVE_STATUS_BAR_CLASS} ${zClass} text-ink flex flex-col outline-none`,
            "data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 duration-100",
            className,
          )}
          data-slot="fullscreen-dialog"
        >
          <DialogPrimitive.Title className="sr-only">{label}</DialogPrimitive.Title>
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
