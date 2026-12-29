"use client";
/* 视频组字段渲染器 —— 从 GroupedControls.tsx 抽出。
 * 为每个探测到的子 widget（时长 / 比例 /
 * 画质）渲染一个友好字段，在预设下拉与原生控件之间切换。 */
import { NumberField } from "~/components/ui/number-field";
import { textHandler } from "~/lib/form-props";
import { SelectMenu } from "~/components/ui/select-menu";
import {
  numericBounds,
  DEFAULT_DIM_RATIO_PRESET,
  DIM_RATIO_PRESETS,
  type EnrichedWidget,
} from "../workflow/workflow-io";
import { Field } from "./StyleSwitcher";
import {
  DEFAULT_VIDEO_DURATION_PRESET,
  DEFAULT_VIDEO_QUALITY_PRESET,
  VIDEO_DURATION_PRESETS,
  VIDEO_QUALITY_PRESETS,
  roleLabel,
  type VideoRole,
} from "./grouped-controls-presets";

type VideoFieldProps = {
  disabled?: boolean | undefined;
  entry: EnrichedWidget;
  preset: boolean;
  role: VideoRole;
  rowBadge?: ((entry: EnrichedWidget) => React.ReactNode) | undefined;
  set: (ioKey: string, v: unknown) => void;
  values: Record<string, unknown>;
};

type PresetFieldProps = {
  current: unknown;
  disabled?: boolean | undefined;
  entry: EnrichedWidget;
  labelNode: React.ReactNode;
  set: (ioKey: string, v: unknown) => void;
};

const OptionSelectField = ({
  current,
  disabled,
  entry,
  labelNode,
  options,
  set,
}: PresetFieldProps & { options: Array<string> }) => {
  const val =
    typeof current === "string" && options.includes(current) ? current : (options.at(0) ?? "");
  return (
    <Field label={labelNode}>
      <SelectMenu
        {...(disabled === undefined ? {} : { disabled })}
        onChange={(value) => {
          set(entry.ioKey, value);
        }}
        options={options}
        value={val}
      />
    </Field>
  );
};

const DurationField = ({ current, disabled, entry, labelNode, set }: PresetFieldProps) => {
  const cur = Number(current ?? entry.defaultValue ?? DEFAULT_VIDEO_DURATION_PRESET.value);
  const val =
    VIDEO_DURATION_PRESETS.find((option) => option.value === cur)?.label ??
    DEFAULT_VIDEO_DURATION_PRESET.label;
  return (
    <Field label={labelNode}>
      <SelectMenu
        {...(disabled === undefined ? {} : { disabled })}
        onChange={(value) => {
          const picked = VIDEO_DURATION_PRESETS.find((item) => item.label === value);
          if (picked) {
            set(entry.ioKey, picked.value);
          }
        }}
        options={VIDEO_DURATION_PRESETS.map((option) => option.label)}
        value={val}
      />
    </Field>
  );
};

const QualityField = ({ current, disabled, entry, labelNode, set }: PresetFieldProps) => {
  const cur = Number(current ?? entry.defaultValue ?? DEFAULT_VIDEO_QUALITY_PRESET.value);
  const val =
    VIDEO_QUALITY_PRESETS.find((option) => option.value === cur)?.label ??
    DEFAULT_VIDEO_QUALITY_PRESET.label;
  return (
    <Field label={labelNode}>
      <SelectMenu
        {...(disabled === undefined ? {} : { disabled })}
        onChange={(value) => {
          const picked = VIDEO_QUALITY_PRESETS.find((item) => item.label === value);
          if (picked) {
            set(entry.ioKey, picked.value);
          }
        }}
        options={VIDEO_QUALITY_PRESETS.map((option) => option.label)}
        value={val}
      />
    </Field>
  );
};

const AspectField = ({ current, disabled, entry, labelNode, set }: PresetFieldProps) => {
  const cur = Number(current ?? entry.defaultValue ?? DEFAULT_DIM_RATIO_PRESET.ratio);
  const val =
    DIM_RATIO_PRESETS.find((option) => Math.abs(option.ratio - cur) < 0.05)?.label ??
    DEFAULT_DIM_RATIO_PRESET.label;
  return (
    <Field label={labelNode}>
      <SelectMenu
        {...(disabled === undefined ? {} : { disabled })}
        onChange={(value) => {
          const picked = DIM_RATIO_PRESETS.find((item) => item.label === value);
          if (picked) {
            set(entry.ioKey, picked.ratio);
          }
        }}
        options={DIM_RATIO_PRESETS.map((option) => option.label)}
        value={val}
      />
    </Field>
  );
};

const NumberVideoField = ({
  current,
  disabled,
  entry,
  labelNode,
  label,
  set,
}: PresetFieldProps & { label: string }) => {
  const bounds = numericBounds(entry);
  const value = Number(current ?? entry.defaultValue ?? bounds.min);
  return (
    <Field label={labelNode}>
      <NumberField
        ariaLabel={label}
        decimalPlaces={bounds.decimalPlaces}
        disabled={disabled}
        max={bounds.max}
        min={bounds.min}
        onChange={(nextValue) => {
          set(entry.ioKey, nextValue);
        }}
        step={bounds.step}
        value={value}
      />
    </Field>
  );
};

const TextVideoField = ({
  current,
  disabled,
  entry,
  labelNode,
  label,
  set,
}: PresetFieldProps & { label: string }) => {
  const rawValue = current ?? entry.defaultValue ?? "";
  const str = typeof rawValue === "string" ? rawValue : "";
  return (
    <Field label={labelNode}>
      <input
        aria-label={label}
        className="nodrag nopan border-border-strong bg-subtle text-ink-soft focus:ring-primary/40 text-2xs w-full rounded-md border px-2.5 py-2 outline-none focus:ring-1 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={disabled}
        onChange={textHandler((value) => {
          set(entry.ioKey, value);
        })}
        value={str}
      />
    </Field>
  );
};

const VideoField = ({ role, entry, preset, values, set, disabled, rowBadge }: VideoFieldProps) => {
  const current = values[entry.ioKey];
  const label = roleLabel(role);
  const labelNode = (
    <span className="flex items-center gap-1.5">
      {label}
      {rowBadge?.(entry)}
    </span>
  );
  const common = { current, disabled, entry, labelNode, set };

  // COMBO 已解析出候选项 → 一律用下拉（两种范式都是）。
  if (entry.control === "select" && Array.isArray(entry.options) && entry.options.length > 0) {
    return <OptionSelectField {...common} options={entry.options} />;
  }

  // 预设范式 → 写代表性值的友好下拉。
  if (preset) {
    if (role === "length") {
      return <DurationField {...common} />;
    }
    if (role === "quality") {
      return <QualityField {...common} />;
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型已收窄为单一分支，保留字面量比较
    if (role === "aspect") {
      // 数值比例 → 写浮点比值的形式预设
      return <AspectField {...common} />;
    }
  }

  // 分开填写范式 → 原生控件。
  if (entry.control === "int" || entry.control === "float") {
    return <NumberVideoField {...common} label={label} />;
  }
  return <TextVideoField {...common} label={label} />;
};

export { VideoField };
