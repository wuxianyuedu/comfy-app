"use client";
/* ui-customized: 覆盖前先看 docs/standards/16 §16.8（本文件在 shadcn 官方版之上有改动） */

import * as React from "react";
import { Dialog as SheetPrimitive } from "@base-ui/react/dialog";

import { cn } from "~/lib/utils";
import { dialogBackdropClass } from "~/components/ui/dialog-overlay";
import { Button } from "~/components/ui/button";
import { XIcon } from "lucide-react";

const Sheet = ({ ...props }: SheetPrimitive.Root.Props) => {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
};

const SheetTrigger = ({ ...props }: SheetPrimitive.Trigger.Props) => {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
};

const SheetClose = ({ ...props }: SheetPrimitive.Close.Props) => {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
};

/** 抽屉遮罩：内容面板不再自绘，改由本组件挂在 Backdrop 上（点遮罩即关闭）。 */
const SheetOverlay = ({ className, ...props }: SheetPrimitive.Backdrop.Props) => {
  return (
    <SheetPrimitive.Backdrop
      // 遮罩与 dialog 共用同一份（含「让出标题行」的硬判据，ISSUE #310）。
      className={cn(
        "transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0",
        dialogBackdropClass(),
        className,
      )}
      data-slot="sheet-overlay"
      {...props}
    />
  );
};

/** 抽屉面板 + 遮罩的成对渲染：调用处只关心面板内容。 */
const SheetContent = ({
  className,
  panelClassName,
  side = "right",
  showCloseButton = true,
  children,
  ...props
}: SheetPrimitive.Popup.Props & {
  panelClassName?: string;
  showCloseButton?: boolean;
  side?: "top" | "right" | "bottom" | "left";
}) => {
  return (
    /* Base UI 的 `Dialog.Popup` 必须有 `Dialog.Portal` 祖先（Radix 可省），缺了会抛 `Base UI: <Dialog.Portal> is missing.` 把组件树打崩（面板与关闭按钮一起消失）。
       `ui/dialog` 与 `ui/fullscreen-dialog` 都包了 Portal，此处此前漏了；走 Portal 才不受调用方祖先 `transform` / `backdrop-filter` 包含块影响。 */
    <SheetPrimitive.Portal>
      <SheetOverlay />
      <SheetPrimitive.Popup
        className={cn(
          "bg-popover text-popover-foreground z-modal fixed flex flex-col gap-4 bg-clip-padding text-sm shadow-lg transition duration-200 ease-in-out data-ending-style:opacity-0 data-starting-style:opacity-0 data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=bottom]:data-ending-style:translate-y-10 data-[side=bottom]:data-starting-style:translate-y-10 data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=left]:data-ending-style:-translate-x-10 data-[side=left]:data-starting-style:-translate-x-10 data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=right]:data-ending-style:translate-x-10 data-[side=right]:data-starting-style:translate-x-10 data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=top]:data-ending-style:-translate-y-10 data-[side=top]:data-starting-style:-translate-y-10 data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm",
          panelClassName,
          className,
        )}
        data-side={side}
        data-slot="sheet-content"
        {...props}
      >
        {children}
        {showCloseButton && (
          <SheetPrimitive.Close
            data-slot="sheet-close"
            render={<Button className="absolute top-3 right-3" size="icon-sm" variant="ghost" />}
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
        )}
      </SheetPrimitive.Popup>
    </SheetPrimitive.Portal>
  );
};

const SheetHeader = ({ className, ...props }: React.ComponentProps<"div">) => {
  return (
    <div
      className={cn("flex flex-col gap-0.5 p-4", className)}
      data-slot="sheet-header"
      {...props}
    />
  );
};

const SheetFooter = ({ className, ...props }: React.ComponentProps<"div">) => {
  return (
    <div
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      data-slot="sheet-footer"
      {...props}
    />
  );
};

const SheetTitle = ({ className, ...props }: SheetPrimitive.Title.Props) => {
  return (
    <SheetPrimitive.Title
      className={cn("font-heading text-foreground text-base font-medium", className)}
      data-slot="sheet-title"
      {...props}
    />
  );
};

const SheetDescription = ({ className, ...props }: SheetPrimitive.Description.Props) => {
  return (
    <SheetPrimitive.Description
      className={cn("text-ink-soft text-sm", className)}
      data-slot="sheet-description"
      {...props}
    />
  );
};

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetOverlay,
  SheetTitle,
  SheetDescription,
};
