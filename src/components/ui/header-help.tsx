import type { ReactNode } from "react";
import { Info } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";

/**
 * 悬浮「说明」按钮 —— 全库唯一实现（规范 §12.18）。最初只服务 `PageHeader`（ISSUE #1693），现在视图说明统一挂到顶栏视图标题右侧（`TopBar`），屏内页头不再重复显示标题；两个宿主共用这一颗按钮，形状才不会漂。
 * 图标按钮自带短名 `aria-label="说明"`（不把整句提示当可访问名），并**刻意不开** `Hint` 的 `accessibleName`：那个开关会把 `label` 写成子元素的 `aria-label`，顶掉这里更精确的短名。
 * 图标是 `Info`（ⓘ）而**不是问号**：这里给的是「这屏是什么」的说明，不是待答的问题；问号字形内部留白大，在小字档里只剩一个细圈、读不出意思（ISSUE #5694）。
 * 尺寸：图标比标题字号**大一档**（`size-4` = 16px，顶栏标题是 `text-sm` = 14px），色阶用 `text-ink-faint`（比最弱档强一档，仍不抢标题）；按钮收 `icon-xs`（24px）只为留住舒适的点击区。没有说明可放的宿主**不要渲染它**，由调用方判 `text === undefined`，不在这里造默认文案。
 */
export const HeaderHelp = ({ text }: { text: ReactNode }) => {
  return (
    <Hint label={text} side="bottom">
      <Button
        aria-label="说明"
        className="text-ink-faint hover:text-ink-bright shrink-0 rounded-full"
        size="icon-xs"
        type="button"
        variant="ghost"
      >
        <Info aria-hidden className="size-4" />
      </Button>
    </Hint>
  );
};
