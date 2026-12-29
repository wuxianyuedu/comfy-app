"use client";

/**
 * 「这份数据存在哪儿」的徽标 —— 一枚带图标的小徽章，落在**这类数据被配置的地方**
 * （ISSUE #3625）。
 *
 * 为什么是「按存放位置类别配图标」而不是「按数据种类配」：用户问的是「存在哪儿」。
 * 同一个落点上的数据（模型适配 / 远程模型 / 任务记录……）用的是同一枚图标，
 * 于是界面上那一片徽标扫一眼就知道「这几类都在库里」「那两类在磁盘上」。
 *
 * 徽标本身只说「哪一类位置」；**具体落在哪个文件 / 哪张表、迁移时怎么搬**在悬浮
 * 说明里 —— 那两句是迁移操作时唯一要照着做的东西，所以它们跟着徽标走，而不是
 * 散在别的文档里。
 *
 * ⚠️ 悬浮说明走 `ui/hint` 的 `<Hint>`（`Tooltip`），**不用原生 `title=`**：原生
 * tooltip 由浏览器画，样式与主题都不归设计 token 管（暗色下就是一块白底气泡、
 * 长文案单行铺开读着费劲，ISSUE #3672）—— 换成 Tooltip 后两态都跟随主题、
 * 长文案按 `max-w-xs` 折行，与顶栏那颗问号（`ui/header-help`）同一件东西。
 *
 * 口径全部来自 `~/lib/data-location/data-locations`（登记本体的**唯一出处**），
 * 本件不持有任何落点字面量 —— 改落点时不需要碰界面。
 *
 * **这一个形态下不存在的落点直接不画**（ISSUE #5450）：`repo-file` 那几项落在项目
 * 代码库里，standalone 分发（安装版 / 免安装版）的载荷里没有 `src/` —— 挂着徽标等于
 * 让用户去自己的代码库里找一个不存在的东西。
 *
 * 形态由调用方经 `format` 传进来（ISSUE #5450 的修法）：本件**不持有任何 IO** ——
 * 它嵌在模型标签、工作流库、尺寸预设等一大批**与形态无关**的视图里，在这里要一个
 * tRPC hook（`useTRPC()`）等于让那些用例全挂
 * （`useTRPC() can only be used inside of a <TRPCProvider>`）。`format` 省略 =
 * 「这一处不按形态收」，与 `isDataLocationVisible(id)` 同口径：全部画出来。
 */

import { Badge } from "~/components/ui/badge";
import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import {
  DATA_LOCATION_CATEGORIES,
  DATA_LOCATIONS,
  isDataLocationVisible,
  type DataLocationCategory,
  type DataLocationId,
  type DataLocationRunFormat,
} from "~/lib/data-location/data-locations";
import type { ReactNode } from "react";

/** 悬浮说明（ISSUE #3724）：单落点一行说完；多表落点按「表名：哪里用」逐行拆，
 * 不再挤成一句「A / B 表」。数据种类名与类别名徽标上已经有了，迁移话术对迁移
 * 没有操作价值，都不进气泡。 */
function badgeLabel(id: DataLocationId): ReactNode {
  const entry = DATA_LOCATIONS[id];
  const lines = entry.targetLines;
  if (lines === undefined) {
    return entry.target;
  }
  return (
    <span className="flex flex-col gap-0.5">
      {lines.map((line) => (
        <span key={line.name}>
          {line.name}：{line.note}
        </span>
      ))}
    </span>
  );
}

/** 悬停时**同色系加深**（ISSUE #3724）：底色从一成加深到两成，不再是「只剩描边」。
 * 每类各配各的（与 `DATA_LOCATION_CATEGORIES` 的 tone 同键）。 */
const HOVER_DEEPEN: Record<DataLocationCategory, string> = {
  "app-data-file": "hover:bg-muted",
  "browser-storage": "hover:bg-destructive/20",
  database: "hover:bg-primary-500/20",
  "local-disk": "hover:bg-warning/20",
  "repo-file": "hover:bg-success/20",
};

/**
 * 一枚「数据存放位置」徽标。
 *
 * `id` 指的是登记项（一种数据 × 它的某一个存放位置），不是数据种类 —— 一类数据
 * 落在两个地方时（例如模式契约的本机覆盖与项目默认）要挂两枚，各说各的落点。
 *
 * 徽标**只画图标与类别名**，不带「存放位置」引导字，旁边也不再有说明段（ISSUE
 * #3625 reopen 的口径：徽标放在标题处，说明一律走悬浮气泡，界面上不留关于
 * 存放在哪的额外描述）—— 落点与迁移办法都在上面的悬浮说明里。
 *
 * `format` 省略时**不按形态收**（所有落点都画）：这是分布在一大批视图里的调用点的
 * 常态，它们不关心形态，也不该为了一枚徽标去问服务端。
 */
export const DataLocationBadge = ({
  format,
  hint,
  id,
  label,
}: {
  format?: DataLocationRunFormat | undefined;
  /** 覆盖悬浮说明（默认走 `badgeLabel(id)` = target / targetLines）。 */
  hint?: string;
  id: DataLocationId;
  /** 覆盖徽标可见文本（默认用类别名）；某处用类别名会误导时传更准的措辞。 */
  label?: string;
}) => {
  if (!isDataLocationVisible(id, format)) {
    return null;
  }
  const entry = DATA_LOCATIONS[id];
  const category = DATA_LOCATION_CATEGORIES[entry.category];
  return (
    <span className="inline-flex items-center">
      {/* `side="top"`：徽标坐在设置卡片正文里，气泡向上让出下方那两行说明；
          与顶栏问号（`side="bottom"`）分档的理由是锚点在屏幕里的位置，不是风格。 */}
      <Hint label={hint ?? badgeLabel(id)} side="top">
        <Badge
          className={`${HOVER_DEEPEN[entry.category]} focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none`}
          size="sm"
          tabIndex={0}
          tone={category.tone}
        >
          <Icon name={category.icon} />
          {label ?? category.label}
        </Badge>
      </Hint>
    </span>
  );
};
