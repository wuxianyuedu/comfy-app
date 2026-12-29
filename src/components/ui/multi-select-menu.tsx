"use client";

/** MultiSelectMenu —— 通用的「多选筛选下拉」：触发器是一枚 pill（全勾显示「全部X」、
 *  部分显示「已选 N 项」、空显示「全部X（未选）」），浮层每项一行 checkbox（label + 可选计数徽标），
 *  顶部一行「全选 / 全不选」，即时 onChange（无草稿 / 保存）。
 *
 *  与 `ui/multi-mode-select`（工作流模式编辑器，带默认模式指针 + 分类页签 + 草稿事务）刻意分开：
 *  那一件是「编辑一条工作流挂哪些模式」的复合控件，本件是「筛选：只显示勾选项」的通用下拉，
 *  语义不同（§12.18）。共性（浮层定位 / 外点关闭 / Esc）吃 base-ui Popover；行用 `<Button role="checkbox">`
 *  天然带键盘等价（Space/Enter 触发 click），不另手写键处理。 */

import { Check, ChevronDown } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { TruncatedText } from "~/components/ui/truncated-text";
import { cn } from "~/lib/utils";

export type MultiSelectOption = {
  label: string;
  value: string;
};

type MultiSelectMenuProps = {
  /** 全部勾选时触发器显示的文案（如「全部来源」）。 */
  allLabel: string;
  "aria-label": string;
  className?: string;
  /** 选项值 → 计数徽标（不传或该值缺项则不显示徽标）。 */
  counts?: Readonly<Record<string, number>>;
  disabled?: boolean | undefined;
  /** 勾选集合变化：按 `options` 顺序回传选中值（空数组 = 一项都没勾）。 */
  onChange: (next: Array<string>) => void;
  /** 选项清单（调用方传**稳定引用**，别在渲染期现建数组——见 §5225 G 档）。 */
  options: ReadonlyArray<MultiSelectOption>;
  /** 浮层最小宽度（px）。 */
  popoverMinWidth?: number;
  /** 当前勾选的值集合。 */
  selected: ReadonlyArray<string>;
};

const CountBadge = ({ count }: { count: number }) => (
  <span className="bg-surface-2 text-ink-faint text-2xs ml-2 shrink-0 rounded-full px-1.5 tabular-nums">
    {count}
  </span>
);

export const MultiSelectMenu = ({
  allLabel,
  "aria-label": ariaLabel,
  className,
  counts,
  disabled = false,
  onChange,
  options,
  popoverMinWidth = 160,
  selected,
}: MultiSelectMenuProps) => {
  const selectedSet = new Set(selected);
  const orderedSelected = options.filter((option) => selectedSet.has(option.value));
  const selectedCount = orderedSelected.length;
  const allChecked = options.length > 0 && selectedCount === options.length;
  const triggerLabel = allChecked
    ? allLabel
    : selectedCount === 0
      ? `${allLabel}（未选）`
      : `已选 ${String(selectedCount)} 项`;

  const toggle = (value: string) => {
    const next = new Set(selectedSet);
    if (next.has(value)) {
      next.delete(value);
    } else {
      next.add(value);
    }
    onChange(options.filter((option) => next.has(option.value)).map((option) => option.value));
  };

  return (
    <Popover>
      <PopoverTrigger
        aria-label={ariaLabel}
        disabled={disabled}
        render={
          <Button
            className={cn(
              "border-border bg-subtle text-ink-strong hover:bg-surface-2 h-auto w-auto min-w-28 shrink-0 gap-x-1 rounded-full px-3 py-1 text-xs",
              className,
            )}
            variant="outline"
          />
        }
      >
        <span className="min-w-0 flex-1 truncate">{triggerLabel}</span>
        <ChevronDown className="text-ink-muted shrink-0" size={10} />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="border-border-strong bg-card flex flex-col gap-0.5 rounded-xl p-1.5 shadow-lg shadow-black/5 dark:shadow-black/40"
        style={{ minWidth: popoverMinWidth }}
      >
        <div className="flex items-center justify-between gap-2 px-1.5 py-1">
          <span className="text-ink-muted text-2xs">{allLabel}</span>
          <Button
            className="text-2xs h-auto px-1.5 py-0.5"
            disabled={disabled}
            onClick={() => {
              onChange(allChecked ? [] : options.map((option) => option.value));
            }}
            size="xs"
            variant="ghost"
          >
            {allChecked ? "全不选" : "全选"}
          </Button>
        </div>
        {options.map((option) => {
          const checked = selectedSet.has(option.value);
          const count = counts?.[option.value];
          return (
            <Button
              aria-checked={checked}
              className={cn(
                "h-auto w-full justify-start gap-2 rounded-md px-2 py-1.5 text-left font-normal",
                checked ? "text-ink" : "text-ink-muted hover:bg-subtle",
              )}
              disabled={disabled}
              key={option.value}
              onClick={() => {
                toggle(option.value);
              }}
              role="checkbox"
              variant="ghost"
            >
              <span
                aria-hidden
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded border",
                  checked
                    ? "border-primary-500/60 bg-primary-500/30 text-primary-strong"
                    : "border-border-strong bg-card",
                )}
              >
                {checked && <Check className="size-3" strokeWidth={2.5} />}
              </span>
              <TruncatedText className="min-w-0 flex-1 truncate text-sm">
                {option.label}
              </TruncatedText>
              {count !== undefined && <CountBadge count={count} />}
            </Button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
};
