"use client";

import { clamp } from "~/lib/clamp";
import { useCallback, useState } from "react";
import { Minus, Plus } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { fixed } from "~/lib/number-format";

/** ComfyUI 风数值步进器： [—] [值] [+]。替换浏览器原生 `<input type="number">`：后者深色主题下颜色不对、悬停就改值（spinner 按钮太容易误触）、没有 min/max 边界的视觉提示。
 * 输入用「草稿态」：聚焦期间的击键保存在本地 draft 里原样回显（受控 value 的 clamp 回写会在输入中途把 "0." / 清空 / 小于 step 的值瞬间顶回去，等于没法打字）；blur 或点 +/- 时才把草稿 clamp 成合法值提交。 */
type NumberFieldProps = {
  /** 数值文本的对齐（默认**居中**；要「一列数字对齐读」时传 "left"）。 */
  align?: "center" | "left";
  /** 无外部 label 挂点时的可访问名（数值输入框本身）。 */
  ariaLabel?: string;
  /** 外层容器的额外 CSS 类 */
  className?: string;
  /** 显示的小数位（默认 0 = 整数） */
  decimalPlaces?: number | undefined;
  /** 字段是否禁用 */
  disabled?: boolean | undefined;
  /** 允许的最大值（默认 9999） */
  max?: number | undefined;
  /** 允许的最小值（默认 0） */
  min?: number | undefined;
  /** 用新的（已 clamp 的）值调用 */
  onChange: (v: number) => void;
  /** 步进增 / 减量（默认 1） */
  step?: number | undefined;
  /** 当前数值 */
  value: number;
};

export const NumberField = ({
  value,
  onChange,
  min = 0,
  max = 9999,
  step = 1,
  decimalPlaces = 0,
  align = "center",
  ariaLabel,
  className,
  disabled = false,
}: NumberFieldProps) => {
  const [draft, setDraft] = useState<string | null>(null);

  /* 「按某档小数位写数」走唯一出口（`~/lib/number-format`，规范 16 §16.2.4.54）——
   * 本基元只是把小数位当 props 传下去，不自己拼一份。 */
  const fmt = useCallback(
    (v: number) => (decimalPlaces > 0 ? (fixed(v, decimalPlaces) ?? "") : String(v)),
    [decimalPlaces],
  );

  const clampToStep = useCallback(
    (v: number) => {
      const rounded = Math.round(v / step) * step;
      return clamp(rounded, min, max);
    },
    [min, max, step],
  );

  const commitText = useCallback(
    (text: string) => {
      const n = Number.parseFloat(text);
      if (!Number.isNaN(n)) {
        onChange(clampToStep(n));
      }
    },
    [clampToStep, onChange],
  );

  const decr = useCallback(() => {
    setDraft(null);
    onChange(clampToStep(value - step));
  }, [value, step, clampToStep, onChange]);
  const incr = useCallback(() => {
    setDraft(null);
    onChange(clampToStep(value + step));
  }, [value, step, clampToStep, onChange]);

  return (
    /* `h-7 box-border` 是**刻度**，不是美术：步进器就是 28px 高的一行 —— 与
       `SelectMenu` 触发器（`py-1.5` + `text-xs` = 28px）、`SeedModeButton`
       的 chip 同高，一行里并排时顶边与底边都对齐。此前不写高度，盒子由
       「input `h-6`」与「按钮 `size-6`」自己撑成 26px（再加 1px 边框：
       画布节点上被 `h-[28px]` 撑高、两侧按钮居中落在 26px 盒里 → 与邻居
       chip 错开 1px；表单里则整体矮 2px）。
       `box-border` 不能省：`* { box-sizing: content-box }` 的宿主里 h-7 会变成
       28px 内容 + 2px 边框 = 30px，那颗「＋ 按钮」就压不住容器右缘了。 */
    <div
      className={`nodrag nopan border-border-strong bg-subtle box-border flex h-7 items-center gap-0 rounded-lg border transition-opacity ${
        disabled ? "pointer-events-none opacity-40" : ""
      } ${className ?? ""}`}
    >
      <Hint accessibleName label={`减少 ${step}`}>
        <Button
          /* 按钮**定宽**（`w-6`），不用 `size-6`：`size-6` 同时钉死高度，而步进器
             现在是有刻度的 `h-7`，定高会让按钮缩在中间、与容器上下缘各空 1px，
             「＋」看起来就像偏了位置（ISSUE #5665）。宽度仍必须是定值 ——
             `Button` 基类带 `shrink-0`，宽了它会顶出容器、窄了会挤掉输入区。 */
          className="text-ink-muted hover:text-ink-bright active:text-ink h-full w-6 shrink-0 rounded-none px-0 hover:bg-transparent dark:hover:bg-transparent"
          disabled={disabled || value <= min}
          onMouseDown={(event) => {
            event.preventDefault();
            decr();
          }}
          variant="ghost"
        >
          <Minus size={12} strokeWidth={2.5} />
        </Button>
      </Hint>
      {/* 数值**默认居中**（ISSUE #3948）：步进器两侧各有一颗按钮，数值夹在中间时
          居中读起来更稳；「要一列数字对齐读」的参数行传 `align="left"`。 */}
      <input
        aria-label={ariaLabel}
        inputMode="decimal"
        onBlur={() => {
          if (draft !== null) {
            commitText(draft);
            setDraft(null);
          }
        }}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          /* 合法前缀实时上抛（clamp 只影响提交值，不打断击键回显） */
          const n = Number.parseFloat(text);
          if (!Number.isNaN(n)) {
            onChange(clampToStep(n));
          }
        }}
        type="text"
        value={draft ?? fmt(value)}
        /* Enter = 提交：走 `onBlur` 的落盘路径（**用事件目标而不是 ref** ——
         * 渲染期读 `ref.current` 会触发 `react-hooks/refs`，而这里要的本来就是
         * 「让这个输入框失焦」，事件目标就是它）。Esc 无「取消」语义：数值框没有
         * 草稿态，改一下就上抛了。 */
        {...enterCommit({
          onCommit: ({ currentTarget }) => {
            currentTarget.blur();
          },
        })}
        /* `min-w-0` 是**溢出判据**，`min-w-9` 正是反例：flex 子项的自动最小宽度
           是 `auto`，`min-width: 36px` 时 15 位 seed（`731030653625918`，等宽字体
           实测 108px）会把输入区撑破容器 —— 值看不见末尾、`＋` 被挤出圆角。
           撑不破之后再让 `1ch` 兜住「输入框不能被压没」（`min-w-9` 的下限意图
           由它在 flex 分配之后保住）。 */
        className={`text-ink-bright focus-visible:ring-ring/50 min-w-[1ch] flex-1 [appearance:textfield] bg-transparent py-0 font-mono text-xs outline-none focus-visible:ring-1 disabled:opacity-40 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${
          align === "left" ? "text-left" : "text-center"
        }`}
        disabled={disabled}
      />
      <Hint accessibleName label={`增加 ${step}`}>
        <Button
          /* 按钮**定宽**（`w-6`），不用 `size-6`：`size-6` 同时钉死高度，而步进器
             现在是有刻度的 `h-7`，定高会让按钮缩在中间、与容器上下缘各空 1px，
             「＋」看起来就像偏了位置（ISSUE #5665）。宽度仍必须是定值 ——
             `Button` 基类带 `shrink-0`，宽了它会顶出容器、窄了会挤掉输入区。 */
          className="text-ink-muted hover:text-ink-bright active:text-ink h-full w-6 shrink-0 rounded-none px-0 hover:bg-transparent dark:hover:bg-transparent"
          disabled={disabled || value >= max}
          onMouseDown={(event) => {
            event.preventDefault();
            incr();
          }}
          variant="ghost"
        >
          <Plus size={12} strokeWidth={2.5} />
        </Button>
      </Hint>
    </div>
  );
};

export default NumberField;
