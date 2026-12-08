"use client";

import { useCallback, useEffect, useState } from "react";

import { DEFAULT_BRAND_LOGO, readBrandLogo } from "~/lib/appearance";
import { subscribeAppEvent } from "~/lib/app-events";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";

/**
 * 侧栏顶部的品牌图 —— **点击回主页**，不是换图入口。
 * 换图已经挪到「设置 → 外观」（品牌图那一档），这里只负责展示与跳转；
 * 悬停给「主页」提示，且不跟着其它侧栏项长出悬停背景框。
 *
 * 外框是**矩形**（`h-12 w-full`），图在里面居中：这一格比图标轨宽得多，
 * 展开态下才看得出「这里是品牌位」；尺寸不随图片比例变 —— 换过的图哪怕
 * 是宽扁字标，框子也不会突然变高把下面的导航项推走。
 *
 * 内置图就是应用图标本身（`DEFAULT_BRAND_LOGO` = `/app-icon.png`，取自
 * `src-tauri/icons/icon.png`）：任务栏 / 托盘 / 安装包上那一枚，与这里逐像素
 * 同源，用户不用再猜「哪个才是这个应用」。它是方的，所以嵌在矩形里的方块态
 * 在浅色底与暗色底上都读得出来。
 */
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
    <div className="flex h-16 shrink-0 items-center justify-center px-2 py-2">
      <Hint accessibleName label="主页" side="right">
        {/* 矩形：`h-12 w-full` 是本组件自己的形状，不跟着图片比例走；折叠轨上
            整格只剩 32px，图跟着缩到 `size-8`（`size-8` 只有一个尺寸类，没有
            与 `h-*` / `w-*` 抢同一族的冲突）。 */}
        <Button
          className="group/brand flex h-12 w-full items-center justify-center rounded-lg bg-transparent! p-0 hover:bg-transparent!"
          onClick={onClick}
          type="button"
          variant="ghost"
        >
          <MediaThumbnail
            alt="应用图标"
            as="image"
            className="h-full w-auto max-w-full object-contain group-data-[collapsible=icon]:size-8"
            fallback="none"
            src={logo}
          />
        </Button>
      </Hint>
    </div>
  );
}
