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
 * 品牌格与右侧顶栏同高（`h-12` = 48px）：图**贴着左上角**（靠左、不再居中撑满整行），
 * 尺寸收到 `size-9`，整格底边正好落在顶栏那条分隔横线上 ⇒ 下面的导航第一项（首页）
 * 与右侧内容区首行 y 轴对齐（ISSUE #6591）。尺寸不随图片比例变（`object-contain`），
 * 换过的宽扁字标也不会把这一格撑高、把导航推走。折叠轨上整格收窄，图跟着到 `size-8`。
 *
 * 内置图就是应用图标本身（`DEFAULT_BRAND_LOGO` = `/app-icon.png`，取自
 * `src-tauri/icons/icon.png`）：任务栏 / 托盘 / 安装包上那一枚，与这里逐像素
 * 同源，用户不用再猜「哪个才是这个应用」。
 */
export const SidebarBrand = ({ onHome }: { onHome: (view: "home") => void }) => {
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
    <div className="-mb-2 flex h-12 shrink-0 items-center px-2">
      <Hint accessibleName label="主页" side="right">
        {/* 贴左上角的小方格：`size-9`（36px）在 `h-12`（48px）顶栏同高的带里靠左居中；
            折叠轨收到 `size-8`。图 `object-contain` 不撑破方格。`-mb-2` 抵掉下方
            `SidebarGroup` 的 8px 组顶内距，让导航首项从分隔线那条 y（48px）起。 */}
        <Button
          className="group/brand flex size-9 shrink-0 items-center justify-center rounded-lg bg-transparent! p-0 hover:bg-transparent!"
          onClick={onClick}
          type="button"
          variant="ghost"
        >
          <MediaThumbnail
            alt="应用图标"
            as="image"
            className="h-full w-full object-contain group-data-[collapsible=icon]:size-8"
            fallback="none"
            src={logo}
          />
        </Button>
      </Hint>
    </div>
  );
};
