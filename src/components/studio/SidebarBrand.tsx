"use client";

import { useCallback, useEffect, useState } from "react";

import { DEFAULT_BRAND_LOGO, readBrandLogo } from "~/lib/appearance";
import { subscribeAppEvent } from "~/lib/app-events";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";

/**
 * 侧栏顶部的品牌图 —— **点击回首页**，不是换图入口。
 * 换图已经挪到「设置 → 外观」（品牌图那一档），这里只负责展示与跳转；
 * 悬停给「主页」提示，且不跟着其它侧栏项长出悬停背景框。
 *
 * 形状：展开档是**矩形**（定高 48px、占满侧栏可用宽，图在框内 `object-contain`），
 * 折叠档是图标轨上的一枚 32px 方块。两个档位都用同一套盒模型，只换尺寸常量 ——
 * 否则换过宽扁的自定义图时，展开档的下边缘会被图的固有比例牵着走、把下面的
 * 导航项推走。图形本身是应用图标（与任务栏 / 托盘 / 安装包同源），默认图见
 * `DEFAULT_BRAND_LOGO`。
 */

/* 按钮盒：展开档占满侧栏内容宽（`SidebarContent` 无横向内边距，靠这里的 px-2 让位），
 * 折叠档退到图标轨的方块尺寸（32px，与 `SidebarMenuButton` 图标档同口径）。 */
const BRAND_BUTTON_CLASS =
  "group/brand h-12 w-full bg-transparent! p-0 hover:bg-transparent! group-data-[collapsible=icon]:size-8! group-data-[collapsible=icon]:p-0!";

/* 图在框内的占法：`max-h-full` + `object-contain` 保证宽扁图也不撑高框子；
 * 折叠档同样按方块缩到 32px。 */
const BRAND_IMAGE_CLASS =
  "max-h-full max-w-full object-contain group-data-[collapsible=icon]:size-8";

export function SidebarBrand({ onHome }: { onHome: (view: "home") => void }) {
  const [logo, setLogo] = useState<string>(DEFAULT_BRAND_LOGO);

  /* 首帧故意用内置图（与 SSR 一致），挂载后读本机，再订阅设置页的换图广播。 */
  useEffect(() => {
    /* 延到提交之后读本机，避免 effect 内同步 setState 的级联渲染（与设置页同款）。 */
    const t = setTimeout(() => {
      setLogo(readBrandLogo());
    }, 0);
    const off = subscribeAppEvent("comfyapp:brand-logo-changed", () => {
      setLogo(readBrandLogo());
    });
    return () => {
      clearTimeout(t);
      off();
    };
  }, []);

  const onClick = useCallback(() => {
    onHome("home");
  }, [onHome]);

  return (
    /* 外层只有左侧内边距：`SidebarContent` 自己不带横向内边距，右侧由滚动条侧留白
       （滚动区宽 = 轨宽 - px-2，减掉滚动条那一部分，所以不会顶到轨的右缘）。 */
    <div className="flex shrink-0 items-center px-2 py-2">
      <Hint accessibleName label="主页" side="right">
        <Button className={BRAND_BUTTON_CLASS} onClick={onClick} type="button" variant="ghost">
          <MediaThumbnail
            alt="品牌图片"
            as="image"
            className={BRAND_IMAGE_CLASS}
            fallback="none"
            src={logo}
          />
        </Button>
      </Hint>
    </div>
  );
}
