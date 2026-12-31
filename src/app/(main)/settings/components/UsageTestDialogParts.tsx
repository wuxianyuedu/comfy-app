"use client";

import {
  VIDEO_MODE_HINT,
  VIDEO_MODE_PRESETS,
  isMediaArrayField,
  isMediaField,
  isModeValueBroken,
  isPreviewableUrl,
  videoModeMissingHint,
} from "~/lib/llm/usage-test-config";
import { AlertTriangle, Plus, X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { FilePicker, useFilePicker } from "~/components/ui/file-picker";
import { Hint } from "~/components/ui/hint";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { Input } from "~/components/ui/input";
import { FieldImagePreview } from "./SettingsPrimitives";
import type { UsageTestDialogs, UsageTestDialogState } from "../hooks/use-usage-test-dialogs";

/** video 专用的 mode 快捷选择与「mode 被图片覆盖」救援提示。纯展示，动作全经 d。 */
export const UsageVideoModeQuickPick = ({
  d,
  usageTest,
}: {
  d: UsageTestDialogs;
  usageTest: NonNullable<UsageTestDialogState>;
}) => {
  /* mode 快捷选择的当前值：fields 里的 mode 值合法（在预设清单内、非坏值）
   * 才回填 ToggleGroup，否则给空数组（全不选）。 */
  const modeValue = usageTest.fields.find((f) => f.key === "mode")?.value;
  const trimmedModeValue = modeValue?.trim();
  const modeValueIsBroken =
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    modeValue !== null && modeValue !== undefined && isModeValueBroken(modeValue);
  const modeToggleValue =
    trimmedModeValue !== undefined &&
    trimmedModeValue !== "" &&
    !modeValueIsBroken &&
    (VIDEO_MODE_PRESETS as ReadonlyArray<string>).includes(trimmedModeValue)
      ? [trimmedModeValue]
      : [];
  return (
    <>
      <div className="mb-2">
        <p className="text-ink/70 mb-1 text-xs font-medium">mode 快捷选择（仍可手改任意值）</p>
        <ToggleGroup
          aria-label="视频 mode 快捷选择"
          className="flex-wrap gap-1.5"
          multiple={false}
          onValueChange={(vals) => {
            const next = vals[0];
            if (typeof next === "string") {
              d.setVideoMode(next);
            }
          }}
          value={modeToggleValue}
        >
          {VIDEO_MODE_PRESETS.map((m) => (
            <ToggleGroupItem className="text-2xs h-auto rounded-full px-2.5 py-1" key={m} value={m}>
              {m}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {usageTest.fields.map((f) => {
          if (f.key !== "mode") {
            return null;
          }
          const hint = VIDEO_MODE_HINT[f.value.trim()];
          return hint !== undefined && hint !== "" ? (
            <p className="text-ink-soft text-2xs mt-1" key="mode-hint">
              {hint}
            </p>
          ) : null;
        })}
        {usageTest.fields.map((f) => {
          if (f.key !== "mode" || !isModeValueBroken(f.value)) {
            return null;
          }
          const i = usageTest.fields.indexOf(f);
          return (
            <div
              className="border-warning/60 bg-warning/5 text-warning-strong text-2xs mt-1 rounded-lg border border-dashed px-2 py-1.5"
              key="mode-broken"
            >
              <p className="flex items-start gap-1.5">
                <AlertTriangle className="size-4 shrink-0" />
                <span>
                  mode 的值被图片/链接覆盖了——这正是「reference 选中消失」和 400 invalid mode
                  的原因。点下方按钮把图搬到 images 行，或直接把输入框改回 text / keyframe /
                  reference。
                </span>
              </p>
              {isPreviewableUrl(f.value) && (
                <Button
                  className="border-warning/60 hover:bg-warning/10 text-2xs mt-1 rounded px-2 py-0.5"
                  onClick={() => {
                    d.rescueMediaFromMode(i, f.value.trim());
                  }}
                  size="xs"
                  variant="outline"
                >
                  把这张图搬到 images 行，mode 复位为 text
                </Button>
              )}
            </div>
          );
        })}
        {(() => {
          const missingHint = videoModeMissingHint(usageTest.fields);
          return missingHint !== null && missingHint !== "" ? (
            <p className="border-warning/60 bg-warning/5 text-warning-strong text-2xs mt-1 flex items-start gap-1.5 rounded-lg border border-dashed px-2 py-1.5">
              <AlertTriangle className="size-4 shrink-0" />
              <span>{missingHint}</span>
            </p>
          ) : null;
        })()}
      </div>
    </>
  );
};

/** 单行的「上传图片」入口：外观是 `label` 样式的按钮，内部是
 *  隐藏 input —— 此前这里用 `<label>` 包住 `<input type=file>` 让浏览器
 *  隐式关联，写法与全库另外 8 个落点都不同。现在统一走 `ui/file-picker`。 */
export const FieldImageButton = ({
  hint,
  onPick,
}: {
  hint: string;
  onPick: (file: File) => void;
}) => {
  const picker = useFilePicker({
    accept: "image/png,image/jpeg,image/webp,image/gif",
    onPick: (file) => {
      onPick(file);
    },
  });
  return (
    <>
      <Hint label={hint}>
        <Button
          className="text-ink-muted hover:text-ink border-border hover:bg-subtle text-2xs shrink-0 gap-1 rounded-lg px-2 transition-colors"
          onClick={picker.open}
          size="xs"
          variant="outline"
        >
          上传
        </Button>
      </Hint>
      <FilePicker
        {...(picker.inputProps.accept === undefined ? {} : { accept: picker.inputProps.accept })}
        {...(picker.inputProps.inputProps === undefined
          ? {}
          : { inputProps: picker.inputProps.inputProps })}
        {...(picker.inputProps.multiple === undefined
          ? {}
          : { multiple: picker.inputProps.multiple })}
        handleRef={picker.inputProps.handleRef}
        onPick={picker.inputProps.onPick}
      />
    </>
  );
};

/** 请求体额外字段编辑器：空态提示 + 字段行（上传 / 链接 / 删除）+ 添加按钮。纯展示。 */
export const UsageFieldEditor = ({
  d,
  usageTest,
}: {
  d: UsageTestDialogs;
  usageTest: NonNullable<UsageTestDialogState>;
}) => {
  return (
    <>
      {usageTest.fields.length === 0 && (
        <p className="text-ink-soft border-border text-2xs mb-2 rounded-lg border border-dashed px-3 py-3 text-center">
          还没有额外字段。点下方「添加字段」可按需补 seed / duration / first_frame 等。
        </p>
      )}

      <div className="mb-2 flex flex-col gap-2">
        {d.usageFieldsToSend(usageTest).map((f) => {
          /* `i` 是给动作用的**当下下标**，不能当 React 的 `key`：删中间一行会让
           * 后面行的下标整体左移，React 复用错误 DOM 节点，输入内容会闪到隔壁
           * 字段。`key` 用 `f.id`（字段自带的稳定标识，见 `usage-test-config`）。 */
          const i = usageTest.fields.indexOf(f);
          return (
            <div className="flex flex-col gap-1.5" key={f.id}>
              <div className="flex gap-1.5">
                <Input
                  aria-label="字段名"
                  className="border-border text-ink bg-surface-2 w-2/5 min-w-0 font-mono text-xs"
                  onChange={(event) => {
                    d.patchField(i, { key: event.target.value });
                  }}
                  placeholder="字段名（如 seed / first_frame）"
                  type="text"
                  value={f.key}
                />
                <Input
                  aria-label="字段值"
                  className="border-border text-ink bg-surface-2 w-full min-w-0 font-mono text-xs"
                  onChange={(event) => {
                    d.patchField(i, { value: event.target.value });
                  }}
                  placeholder={
                    f.key === "mode"
                      ? "模式名：text / keyframe / reference（图片请添加 images 行）"
                      : isPreviewableUrl(f.value)
                        ? "已设为图片，可粘贴新的图片地址覆盖"
                        : isMediaArrayField(f.key)
                          ? "值：一张或多张图片 URL（多张用逗号分隔，如 a,b）"
                          : "值：文本 / 数字 / 图片地址"
                  }
                  type="text"
                  value={f.value}
                />
                {f.key === "mode" ? (
                  <Hint label="mode 是模式名（text / keyframe / reference），不能填图片；先添加 images / first_frame 行再传图">
                    <span className="text-ink-muted/40 border-border/40 text-2xs shrink-0 cursor-not-allowed rounded-lg border px-2 py-1.5">
                      上传
                    </span>
                  </Hint>
                ) : (
                  <FieldImageButton
                    hint="本地上传一张图片作为该字段的值（自动转 data URL）"
                    onPick={(file) => {
                      void d.pickFieldImage(i, file);
                    }}
                  />
                )}
                {!(usageTest.kind === "video" && isMediaField(f.key)) && f.key !== "mode" && (
                  <Hint label="填入公网图片地址占位，直接改成你的图片 URL 即可">
                    <Button
                      className="text-ink-muted hover:text-ink text-2xs shrink-0 rounded-lg px-2"
                      onClick={() => {
                        d.patchField(i, { value: "https://" });
                      }}
                      size="xs"
                      variant="outline"
                    >
                      链接
                    </Button>
                  </Hint>
                )}
                <Button
                  aria-label="删除该字段"
                  className="text-ink-muted hover:text-danger-strong"
                  onClick={() => {
                    d.removeField(i);
                  }}
                  size="icon-xs"
                  variant="ghost"
                >
                  <X className="size-4" data-icon="inline-start" />
                </Button>
              </div>
              {isPreviewableUrl(f.value) && <FieldImagePreview src={f.value} />}
            </div>
          );
        })}
      </div>

      <Button
        className="text-ink-muted hover:text-ink border-border mb-3 rounded-lg border-dashed px-3 text-xs"
        onClick={() => {
          d.addField();
        }}
        size="xs"
        variant="outline"
      >
        <Plus className="size-4" data-icon="inline-start" /> 添加字段
      </Button>
    </>
  );
};
