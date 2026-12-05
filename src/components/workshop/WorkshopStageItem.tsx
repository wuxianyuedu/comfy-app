"use client";

// 一个阶段在导航里长什么样 —— 横向阶段条与竖向阶段轨道**共用**这一件：
// 布局方向相反，但判据同一份（徽章三态、小字来源、选中态），复制一份就会各漂各的。
// 宽度不在这里定：规范 03 §3.8.1.1 基元不预设 `w-full`/`flex-1`，由调用处布局给。

import { Button } from "~/components/ui/button";
import { Icon } from "~/components/ui/icon";
import { displayValue } from "~/lib/display-value";
import { cn } from "~/lib/utils";

export type WorkshopStageItemProps = {
  /** 占位方式由调用处决定（见文件头）。 */
  className?: string;
  /** 是否当前所在段（决定 `aria-current` 与选中配色）。 */
  isCurrent: boolean;
  /** 阶段名（「剧本」「角色卡」…）。 */
  label: string;
  onSelect: () => void;
  /** 序号（1 起）；未完成时直接显示在徽章里。 */
  ordinal: number;
  /** 数据不可用时用占位符代替序号（不显示编号进度）。 */
  ordinalHidden?: boolean;
  /** 该段完成度（0~1）。≥1 即换成勾。 */
  ratio: number;
  /** 完成度小字，由 `stageSubtitle` 算好传入 —— 本件不重复判进度。 */
  subtitle: string;
};

export function WorkshopStageItem({
  label,
  subtitle,
  ordinal,
  ordinalHidden = false,
  ratio,
  isCurrent,
  onSelect,
  className,
}: WorkshopStageItemProps) {
  const done = ratio >= 1;
  return (
    <Button
      aria-current={isCurrent ? "step" : undefined}
      className={cn(
        // 两个调用处都把本件当通栏列表项用：内容贴左，
        // 不吃 `ui/button` 基类的 `justify-center`（与相邻入口条目对齐）。
        "flex h-auto items-center justify-start gap-3 rounded-xl px-4 py-3 font-normal",
        /* 选中态 = 一圈品牌色框（`u-selection`）+ 中性行底（ISSUE #5405 第三轮 /
           #5454）：此前是整块 `bg-primary/12`，深色档那层近黑紫把行内文字压得看不清。
           行底保持与相邻行同一族的 `bg-surface`，只换框，悬停回落 `bg-subtle`。 */
        isCurrent ? "u-selection bg-surface hover:bg-subtle" : "bg-surface hover:bg-subtle",
        className,
      )}
      onClick={onSelect}
      variant="ghost"
    >
      {/* 等宽高只写一个出处（size-9），不再 h-9 + w-9 凑 */}
      <span
        className={cn(
          "grid size-9 place-items-center rounded-[11px] text-[15px] font-bold",
          /* 当前段的序号徽章改「品牌色框 + 品牌色字」：它今天是一整枚实心紫底，
             在深色档上正好压在用户圈出来的位置。框与行框同色，读起来是「这一段的
             框里还圈着序号」，品牌语义一处也不丢（ISSUE #5405 第三轮 / #5454）。 */
          done
            ? "bg-success/80 text-white"
            : isCurrent
              ? "border-selection-edge text-primary-strong border"
              : "bg-elevated text-muted-foreground",
        )}
      >
        {done ? <Icon name="check" size={14} /> : ordinalHidden ? displayValue(null) : ordinal}
      </span>
      <div className="leading-tight">
        {/* 选中项的行内文字不再取品牌色：底色回到中性之后品牌语义由框与徽章承载，
            文字留 `text-ink` 才有足够的可读性（`text-primary` 压深色中性底只有 3.83:1）。 */}
        <div className="text-ink text-[13.5px] font-semibold">{label}</div>
        <div className={cn("text-2xs", done ? "text-success-strong" : "text-muted-foreground")}>
          {subtitle}
        </div>
      </div>
    </Button>
  );
}
