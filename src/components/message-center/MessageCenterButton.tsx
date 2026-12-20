"use client";

/* ── 底部状态栏「消息」铃铛按钮 + 未读数量 ────────────────────
 * 纯展示：从共享 store 读未读数 & 当前面板开关，点击切换全屏消息中心。
 * 逻辑（消息生产/去重）不在此处，见 message-center-store 与各生产方。
 */

import { Bell } from "lucide-react";
import { useMessageCenterStore } from "./message-center-store";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";

/* 顶栏与状态栏各有一个铃铛；Dialog 由 store 受控打开、没有包在 Root 内的
 * DialogTrigger，因此点击时记住真实来源，关闭时只还给那个按钮。
 * 外部事件打开时没有来源，finalFocus 返回 null，沿用 Base UI 默认恢复。 */
let opener: HTMLElement | null = null;

export function rememberMessageCenterOpener(element: HTMLElement): void {
  opener = element;
}

export function recallMessageCenterOpener(): HTMLElement | null {
  return opener?.isConnected ? opener : null;
}

export const MessageCenterButton = () => {
  const unread = useMessageCenterStore((s) => s.messages.reduce((n, m) => n + (m.read ? 0 : 1), 0));
  const open = useMessageCenterStore((s) => s.open);
  const toggleOpen = useMessageCenterStore((s) => s.toggleOpen);

  return (
    <Hint label={`系统消息${unread > 0 ? `（${unread} 条未读）` : ""}，点击全屏查看`}>
      <Button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`系统消息${unread > 0 ? `，${unread} 条未读` : ""}`}
        className={`text-2xs relative h-auto min-h-6 gap-1 rounded px-1.5 py-0.5 ${
          open || unread > 0 ? "text-primary" : "text-ink-muted hover:bg-subtle hover:text-ink"
        }`}
        onClick={(event) => {
          if (!open) {
            rememberMessageCenterOpener(event.currentTarget);
          }
          toggleOpen();
        }}
        variant="ghost"
      >
        <Bell data-icon="inline-start" size={12} />
        {unread > 0 && (
          <span className="bg-primary/20 text-primary-strong text-3xs flex min-w-3.5 items-center justify-center rounded-full px-1 font-semibold tabular-nums">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Button>
    </Hint>
  );
};
