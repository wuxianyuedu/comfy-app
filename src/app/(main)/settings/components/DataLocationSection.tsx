"use client";

/**
 * 「数据存放位置」分区（ISSUE #3625）。
 *
 * 这一节回答的是设置页此前答不了的那个问题：「我的数据到底存在哪儿」。
 * 每一类数据一枚徽标（图标 = 存放位置类别），旁边是具体落点与迁移办法 ——
 * 迁移操作时照着这一行做即可，不必去翻源码。
 *
 * 分区正文由 `~/components/data-location/DataLocationOverview` 铺；那件与各处
 * 单点徽标共用同一份登记本体（`~/lib/data-location/data-locations`），
 * 所以总表与界面上的徽标不可能各说各话。
 *
 * **形态这一格在这一层取**（ISSUE #5472 / 规范 17 §17.3.1）：`useRuntimeFormat()` 要
 * tRPC Provider，而总表与徽标都是被直接渲染的展示件（用例里不挂 Provider，`useTRPC()`
 * 会当场抛）。组件体自己取数的形状由 `check-passive-view-io.cjs` 硬闸拦 —— 取数留在
 * 这一层（`src/app/**` 的容器，判据不扫），形态经 `format` 传给下面。
 */

import { SettingsCard } from "~/components/ui/settings-card";
import { DataLocationOverview } from "~/components/data-location/DataLocationOverview";
import { useRuntimeFormat } from "~/lib/data-location/use-runtime-format";

export const DataLocationSection = () => {
  const format = useRuntimeFormat();
  return (
    <SettingsCard>
      {/* 说明段不进卡片头（ISSUE #3779）：description 槽渲染在带分隔线的标题行里，
          没有标题的卡片上它就是一行假标题 —— 降为正文首段。 */}
      <p className="text-ink-soft mb-3 text-xs leading-relaxed">
        每一类数据存在哪儿、迁移时怎么搬；徽标上的图标就是它的存放位置类别。
      </p>
      <DataLocationOverview {...(format === undefined ? {} : { format })} />
    </SettingsCard>
  );
};
