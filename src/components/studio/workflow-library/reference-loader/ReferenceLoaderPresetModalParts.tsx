"use client";

import { ChevronRight, Trash2 } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { SelectMenu } from "~/components/ui/select-menu";
import { TruncatedText } from "~/components/ui/truncated-text";
import type { ReferenceChainClassDef } from "~/lib/comfyui/reference-loader-catalog";
import { selectedComboOption } from "~/lib/comfyui/reference-loader-catalog";
import type {
  ReferenceLoaderPreset,
  ReferenceLoaderStep,
} from "~/lib/workshop/reference-loader-preset";
import { upperToken } from "~/lib/upper-token";

/** 部件值 → 文本（控件显示用）：只有原始类型直转，其余给空串兜底。 */
export function unknownToText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "";
}

/** 部件值控件：COMBO 出下拉，数值出数字框，其余出文本框。顶层部件与动态 COMBO
 *  的子输入（相关记录）共用这一份 —— 传各自的类型与候选即可。 */
export const WidgetField = (props: {
  choices: Array<string>;
  name: string;
  onChange: (value: unknown) => void;
  type: string;
  value: unknown;
}) => {
  const { choices, name, onChange, type, value } = props;
  const normalizedType = upperToken(type);
  if (choices.length > 0) {
    return (
      <SelectMenu
        aria-label={name}
        className="text-3xs h-7 w-full"
        labels={Object.fromEntries(choices.map((choice) => [choice, choice]))}
        onChange={(next) => {
          onChange(next);
        }}
        options={choices.map((choice) => String(choice))}
        popoverMinWidth={140}
        value={value === null || value === undefined ? (choices[0] ?? "") : unknownToText(value)}
      />
    );
  }
  if (normalizedType === "INT" || normalizedType === "FLOAT") {
    return (
      <Input
        aria-label={name}
        className="text-3xs h-7 w-full font-mono"
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") {
            onChange(null);
            return;
          }
          const num = Number(raw);
          onChange(Number.isNaN(num) ? raw : num);
        }}
        type="number"
        value={value === null || value === undefined ? "" : unknownToText(value)}
      />
    );
  }
  return (
    <Input
      aria-label={name}
      className="text-3xs h-7 w-full"
      onChange={(event) => {
        onChange(event.target.value);
      }}
      type="text"
      value={value === null || value === undefined ? "" : unknownToText(value)}
    />
  );
};

/** 换动态 COMBO 的选中项：写新选择器值，并清掉上一项遗留的点号子输入值 ——
 *  不同选项的子输入集不同，旧值留着既不生效还会在保存里越积越多。 */
export function widgetsAfterSelectorChange(
  widgets: Record<string, unknown> | undefined,
  name: string,
  next: unknown,
): Record<string, unknown> {
  const prefix = `${name}.`;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(widgets ?? {})) {
    if (!key.startsWith(prefix)) {
      out[key] = val;
    }
  }
  out[name] = next;
  return out;
}

/** 装载链里的一张处理节点卡片：控件值就地编辑 + 动态 COMBO 子输入。 */
export const ReferenceStepCard = ({
  def,
  index,
  onPatchStep,
  onRemove,
  step,
}: {
  def: ReferenceChainClassDef | undefined;
  index: number;
  onPatchStep: (index: number, patch: Partial<ReferenceLoaderStep>) => void;
  onRemove: (index: number) => void;
  step: ReferenceLoaderStep;
}) => {
  return (
    <div className="flex items-stretch gap-2" key={`${index}-${step.class}`}>
      <ChevronRight className="text-ink-muted/50 my-auto size-4 shrink-0" />
      <div className="border-border bg-panel w-52 rounded-lg border p-2">
        <div className="mb-1 flex items-center justify-between gap-1">
          {/* ComfyUI 类名常很长且 truncate 无出口（P2）——Hint 悬浮看全类名。 */}
          <Hint label={step.class}>
            <p className="text-ink text-3xs truncate font-semibold">
              {def ? step.class : `${step.class}（类定义缺失）`}
            </p>
          </Hint>
          <Button
            aria-label={`移除第 ${index + 1} 级 ${step.class}`}
            className="text-ink-muted hover:text-destructive size-6 shrink-0"
            onClick={() => {
              onRemove(index);
            }}
            size="icon"
            variant="ghost"
          >
            <Trash2 className="size-4" data-icon="inline-start" />
          </Button>
        </div>
        {def ? (
          def.inputs
            .filter((port) => !port.wire)
            .map((port) => {
              const rawValue = step.widgets?.[port.name] ?? def.defaults[port.name] ?? null;
              const choices =
                def.choices[port.name] ??
                (upperToken(port.type) === "COMBO" && typeof rawValue === "string"
                  ? [rawValue]
                  : []);
              /* 动态 COMBO：按选中项展开子输入（值存点号全名）。 */
              const option = selectedComboOption(def, port.name, rawValue);
              const wireSubs = option?.subs.filter((sub) => sub.wire) ?? [];
              return (
                <div className="mb-1" key={port.name}>
                  <TruncatedText className="text-ink-muted/70 text-3xs block truncate">
                    {port.name}
                  </TruncatedText>
                  <WidgetField
                    choices={choices}
                    name={port.name}
                    onChange={(value) => {
                      const patch = option
                        ? widgetsAfterSelectorChange(step.widgets, port.name, value)
                        : { ...step.widgets, [port.name]: value };
                      onPatchStep(index, { widgets: patch });
                    }}
                    type={port.type}
                    value={rawValue}
                  />
                  {option && option.subs.some((sub) => !sub.wire) && (
                    <div className="border-border/50 mt-1 ml-2 border-l pl-2">
                      {option.subs
                        .filter((sub) => !sub.wire)
                        .map((sub) => (
                          <div className="mb-1" key={sub.name}>
                            <TruncatedText className="text-ink-muted/70 text-3xs block truncate">
                              {sub.name}
                            </TruncatedText>
                            <WidgetField
                              choices={sub.choices}
                              name={`${port.name}.${sub.name}`}
                              onChange={(value) => {
                                onPatchStep(index, {
                                  widgets: {
                                    ...step.widgets,
                                    [`${port.name}.${sub.name}`]: value,
                                  },
                                });
                              }}
                              type={sub.type}
                              value={
                                step.widgets?.[`${port.name}.${sub.name}`] ?? sub.default ?? null
                              }
                            />
                          </div>
                        ))}
                    </div>
                  )}
                  {wireSubs.length > 0 && (
                    <p className="text-ink-muted/60 text-3xs mt-1">
                      {wireSubs.map((sub) => sub.name).join("、")} 要连线输入，装载链接不了 ——
                      生成时该端点回落裸装载。
                    </p>
                  )}
                </div>
              );
            })
        ) : (
          <p className="text-destructive text-3xs">
            节点类定义不可用（ComfyUI 未在线或类名不存在）
          </p>
        )}
      </div>
    </div>
  );
};

/** 左列一行预设：选中态 + 超长名看全（相关记录 P2）+ 删除。抽成组件把弹窗壳
 *  保持在函数长度硬闸内（规范 §12.13），不是靠注释分段绕闸。 */
export const PresetRow = ({
  active,
  onDelete,
  onSelect,
  preset,
}: {
  active: boolean;
  onDelete: () => void;
  onSelect: () => void;
  preset: ReferenceLoaderPreset;
}) => {
  return (
    <div
      className={`border-border flex items-center gap-1 rounded-lg border px-2 py-1.5 ${
        active ? "border-primary bg-primary/5" : "bg-surface"
      }`}
    >
      <Button
        className="text-ink min-w-0 flex-1 justify-start px-1 text-left text-xs"
        onClick={onSelect}
        variant="ghost"
      >
        {/* 预设名可超长且无 maxLength（truncate 后无处看全，相关记录 P2）——补 Hint 悬浮看全名。 */}
        <Hint label={preset.name}>
          <span className="block truncate">
            {preset.name}
            <span className="text-ink-muted/60 text-3xs block">
              {preset.steps.length === 0 ? "直连（无处理）" : `${preset.steps.length} 级处理`}
            </span>
          </span>
        </Hint>
      </Button>
      <Button
        aria-label={`删除预设 ${preset.name}`}
        className="text-ink-muted hover:text-destructive size-6 shrink-0"
        onClick={onDelete}
        size="icon"
        variant="ghost"
      >
        <Trash2 className="size-4" data-icon="inline-start" />
      </Button>
    </div>
  );
};
