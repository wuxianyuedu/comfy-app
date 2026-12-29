"use client";

// 单个 widget 控件（text / textarea / number / switch / image / select）。
// 纯展示：值由外部传入，变更通过 onValueChange 上抛。compact 走画布节点的
// 压缩尺寸，宽版走 CreatePanel / IO-edit 预览的尺寸。

import {
  isInputFilled,
  numericBounds,
  type EnrichedWidget,
} from "~/components/studio/workflow/workflow-io";
import {
  AutoResizeTextarea,
  isSeedLike,
  SeedModeButton,
} from "~/components/studio/workflow-form/WorkflowFormControls";
import { Button } from "~/components/ui/button";
import { textHandler } from "~/lib/form-props";
import { SelectMenu } from "~/components/ui/select-menu";
import { NumberField } from "~/components/ui/number-field";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { mediaPreviewUrl, mediaReferenceFilename } from "~/lib/media/media-url";
import { inputCls } from "../constants";

type WidgetControlProps = {
  compact: boolean;
  disabled: boolean;
  entry: EnrichedWidget;
  /** 行标签 —— 参与 placeholder（输入 / 选择 / 上传 + 必填后缀）。 */
  label: string;
  onPickFile: () => void;
  onSeedModeChange?: ((mode: string) => void) | undefined;
  onValueChange: (value: unknown) => void;
  /** 用户刚选过这张图时的本地预览地址（data URL）；有则优先于按值算的 ComfyUI 代理地址。 */
  previewSrc?: string | undefined;
  seedMode?: string | undefined;
  /** 该行正在上传（image 行显示「上传中…」）。 */
  uploading: boolean;
  value: unknown;
};

const TextareaWidget = ({
  label,
  value,
  compact,
  disabled,
  missingRequired,
  requiredHint,
  onValueChange,
}: {
  compact: boolean;
  disabled: boolean;
  label: string;
  missingRequired: boolean;
  onValueChange: (value: unknown) => void;
  requiredHint: string;
  value: unknown;
}) => {
  const placeholder = `输入 ${label}${requiredHint}`;
  if (compact) {
    return (
      <AutoResizeTextarea
        disabled={disabled}
        maxHeight={80}
        minHeight={28}
        onChange={onValueChange}
        placeholder={placeholder}
        value={typeof value === "string" ? value : ""}
      />
    );
  }
  return (
    <textarea
      aria-label={`${label}${requiredHint}`}
      className={`${inputCls} mt-1.5 min-h-13 ${missingRequired ? "ring-destructive/50 ring-1" : ""}`}
      disabled={disabled}
      onChange={textHandler(onValueChange)}
      placeholder={placeholder}
      rows={4}
      value={typeof value === "string" ? value : ""}
    />
  );
};

const TextWidget = ({
  label,
  value,
  compact,
  disabled,
  missingRequired,
  requiredHint,
  onValueChange,
}: {
  compact: boolean;
  disabled: boolean;
  label: string;
  missingRequired: boolean;
  onValueChange: (value: unknown) => void;
  requiredHint: string;
  value: unknown;
}) => (
  <input
    aria-label={`${label}${requiredHint}`}
    className={`${inputCls} ${compact ? "" : "mt-1"} ${missingRequired ? "border-destructive/50" : ""}`}
    disabled={disabled}
    onChange={textHandler(onValueChange)}
    placeholder={`输入 ${label}${requiredHint}`}
    value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
  />
);

const NumberWidget = ({
  entry,
  label,
  value,
  compact,
  disabled,
  seedMode,
  onSeedModeChange,
  onValueChange,
}: {
  compact: boolean;
  disabled: boolean;
  entry: EnrichedWidget;
  label: string;
  onSeedModeChange?: ((mode: string) => void) | undefined;
  onValueChange: (value: unknown) => void;
  seedMode?: string | undefined;
  value: unknown;
}) => {
  const bounds = numericBounds(entry);
  const isSeed = compact && isSeedLike(entry);
  /* 「随机值」模式：数值由 ComfyUI 每次生成时随机化，锁定编辑并展示
   * -1（ComfyUI 约定 seed=-1 即随机）。切回其它模式恢复原值。 */
  const randomSeed = isSeed && seedMode === "random";
  const stepper = (
    <NumberField
      ariaLabel={label}
      decimalPlaces={entry.control === "float" ? bounds.decimalPlaces : 0}
      disabled={disabled || randomSeed}
      max={bounds.max}
      min={bounds.min}
      onChange={onValueChange}
      step={bounds.step}
      value={randomSeed ? -1 : typeof value === "number" ? value : Number(value) || bounds.min}
    />
  );
  const seedButton = isSeed ? (
    <SeedModeButton mode={seedMode} onPick={(mode) => onSeedModeChange?.(mode)} />
  ) : null;

  if (compact) {
    /* 步进器封顶 180px、但不封底（既有刻度约定）：「min-w-30」把下限写死在
     * 120px，而 `NumberField` 自己就有 2×24px 按钮 + 1ch 输入下限 —— 两者
     * 叠加会让「步进器 + chip」在窄行里溢出容器（seed 的 15 位数正是这么被
     * 挤掉末尾、`＋` 顶着圆角的）。这里只留上限与 `min-w-0`（允许 flex 把
     * 它压到自己的下限），`shrink-0` 的 chip 才是不能被压的那一个。 */
    return (
      <div className="flex items-center gap-2">
        <div className="max-w-45 min-w-0 flex-1">{stepper}</div>
        {seedButton}
      </div>
    );
  }
  /* 宽版同样包一层可压缩的槽位：`flex-1 + min-w-0` 不定下限，让「chip 定宽、
   * 步进器吃剩余」成为分配规则 —— 这一层对**所有**数值行都成立，不然
   * 「seed 行能压缩、普通数值行还是 180px 死宽」又是一种新的不一致。
   * 间距 8px 与同一行的 chip / 下拉触发器对齐。 */
  return (
    <div className="mt-1 flex items-center gap-2">
      <div className="min-w-0 flex-1">{stepper}</div>
      {seedButton}
    </div>
  );
};

const SwitchWidget = ({
  value,
  compact,
  disabled,
  missingRequired,
  onValueChange,
}: {
  compact: boolean;
  disabled: boolean;
  missingRequired: boolean;
  onValueChange: (value: unknown) => void;
  value: unknown;
}) => {
  /* value 是 unknown：开关态只收一次真值，下面五处统一用它。 */
  const on = Boolean(value);
  return (
    /* 高度**显式**写在 `h-` 上、且 `h-auto` 不能出现（既有刻度约定）：此前
       compact 档写 `h-[28px]`、宽版写 `h-7.5`（30px），两档都比同一列里的
       文本输入（`inputCls` 的 `p-2.5` + 11px 正文 ≈ 40px）、下拉（28px）矮，
       于是「开启 / 关闭」那一行在列里永远凹进去一块。现在统一 32px：
       比下拉高 4px（它里面还套着一颗 14px 的开关轨道，30px 会贴着上下边框）、
       与同类布尔行同高，`h-auto` 会把这个刻度让给内容撑高 —— 本行不许撑高。 */
    <Button
      aria-checked={value === true}
      className={`nodrag nopan border-border-strong bg-subtle hover:bg-surface-2 ${compact ? "h-8 px-2.5" : "mt-1 h-8 px-3"} w-full justify-between rounded-md text-xs ${
        on ? "text-success-strong" : "text-ink-muted"
      } ${missingRequired ? "ring-destructive/50 ring-1" : ""}`}
      disabled={disabled}
      onClick={() => {
        onValueChange(!on);
      }}
      role="switch"
      variant="ghost"
    >
      <span>{on ? "开启" : "关闭"}</span>
      <span
        className={`relative h-3.5 w-7 rounded-full transition-colors ${
          on ? "bg-success/70" : "bg-surface-2"
        }`}
      >
        <span
          /* 位移走 `transform`，不走 `left`：布局属性的过渡会触发布局重算，
             规范 02 §2.7 要求动画只用 transform/opacity；`left` 固定成 3px，
             打开档再叠 11px 位移（3 + 11 = 14，与改前的像素等价）。 */
          className="absolute top-0.5 left-0.75 size-2.5 rounded-full bg-white transition-transform"
          style={{ transform: on ? "translateX(11px)" : "translateX(0px)" }}
        />
      </span>
    </Button>
  );
};

const ImageWidget = ({
  label,
  value,
  compact,
  disabled,
  uploading,
  previewSrc,
  missingRequired,
  requiredHint,
  onPickFile,
}: {
  compact: boolean;
  disabled: boolean;
  label: string;
  missingRequired: boolean;
  onPickFile: () => void;
  previewSrc?: string | undefined;
  requiredHint: string;
  uploading: boolean;
  value: unknown;
}) => {
  /* 文件名与预览地址都走 `~/lib/media/media-url` 的出口（§16.2.4.32）：
   *  `value` 可能是字符串文件名、ComfyUI 的 `{filename,subfolder,type}`
   *  对象或 `[filename,subfolder,type]` 数组（IMAGE 类型输入落值形态）——
   *  两个助手都吃任意形态，避免对象 / 数组被渲染成 `[object Object]` 或
   *  空掉（封装节点的 IMAGE 输入选完图「看不到图」，实测反馈）。 */
  const filename = mediaReferenceFilename(value);
  const previewUrl = previewSrc ?? mediaPreviewUrl(value);
  return (
    <div className={compact ? "" : "mt-1"}>
      <Button
        /* 上传按钮同样是**刻度**（同一条刻度约定：`h-auto` + `py-0.5` 的
         形态会让按钮只有 14~17px 高、文字几乎贴边）：两档都钉 32px，宽版
         用 `py-1.5` 撑出内边距，不再靠 `h-auto` 让字号自己决定高度。 */
        className={`nodrag nopan border-border-strong bg-subtle hover:bg-surface-2 text-ink-soft hover:text-ink-bright text-2xs gap-1.5 rounded-md px-2.5 ${
          compact ? "h-8 w-full" : "h-8 py-1.5"
        } ${missingRequired ? "ring-destructive/50 ring-1" : ""}`}
        disabled={disabled || uploading}
        onClick={onPickFile}
        variant="ghost"
      >
        {uploading ? "上传中…" : filename ? `已选：${filename}` : `上传 ${label}${requiredHint}`}
      </Button>
      {previewUrl !== null && previewUrl !== "" && (
        /* 缩略图不可点（点它等于点「换一张」是另一种语义）：换图仍走上面
           那个按钮，这里只负责把「选了哪张」显示出来。 */
        <MediaThumbnail
          alt={label}
          className="border-border bg-canvas-deep mt-1.5 max-h-32 w-full rounded-md border object-contain"
          fallback="none"
          src={previewUrl}
        />
      )}
    </div>
  );
};

const SelectWidget = ({
  entry,
  label,
  value,
  compact,
  disabled,
  missingRequired,
  requiredHint,
  onValueChange,
}: {
  compact: boolean;
  disabled: boolean;
  entry: EnrichedWidget;
  label: string;
  missingRequired: boolean;
  onValueChange: (value: unknown) => void;
  requiredHint: string;
  value: unknown;
}) => (
  <SelectMenu
    className={`${compact ? "" : "mt-1"} ${
      missingRequired ? "ring-destructive/50 rounded-md ring-1" : ""
    }`}
    disabled={disabled}
    fullWidth
    onChange={onValueChange}
    options={Array.isArray(entry.options) ? entry.options : []}
    placeholder={`选择 ${label}${requiredHint}`}
    popoverMinWidth={compact ? 220 : 260}
    value={typeof value === "string" ? value : ""}
  />
);

export const WidgetControl = ({
  entry,
  label,
  value,
  compact,
  disabled,
  uploading,
  seedMode,
  onSeedModeChange,
  onValueChange,
  onPickFile,
  previewSrc,
}: WidgetControlProps) => {
  /* 标记必填但仍为空 → 红框，提醒作者补齐后再发布。 */
  const missingRequired = entry.required === true && !isInputFilled(value);
  const requiredHint = entry.required === true ? "（必填）" : "";
  const common = { compact, disabled, missingRequired, requiredHint, label, value, onValueChange };

  switch (entry.control) {
    case "textarea": {
      return <TextareaWidget {...common} />;
    }
    case "text": {
      return <TextWidget {...common} />;
    }
    case "int":
    case "float": {
      return (
        <NumberWidget
          compact={compact}
          disabled={disabled}
          entry={entry}
          label={label}
          onSeedModeChange={onSeedModeChange}
          onValueChange={onValueChange}
          seedMode={seedMode}
          value={value}
        />
      );
    }
    case "switch": {
      return (
        <SwitchWidget
          compact={compact}
          disabled={disabled}
          missingRequired={missingRequired}
          onValueChange={onValueChange}
          value={value}
        />
      );
    }
    case "image": {
      return (
        <ImageWidget
          compact={compact}
          disabled={disabled}
          label={label}
          missingRequired={missingRequired}
          onPickFile={onPickFile}
          previewSrc={previewSrc}
          requiredHint={requiredHint}
          uploading={uploading}
          value={value}
        />
      );
    }
    case "select": {
      return <SelectWidget {...common} entry={entry} />;
    }
    default: {
      return null;
    }
  }
};
