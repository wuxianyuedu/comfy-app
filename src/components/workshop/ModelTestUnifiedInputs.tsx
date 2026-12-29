"use client";

import { Info } from "lucide-react";
import { FormField } from "~/components/ui/form-field";
import { TruncatedText } from "~/components/ui/truncated-text";
import { ContractRequiredBadge } from "./mode-contract/ContractRequiredBadge";
import { InputRow } from "./ModelTestInputRow";
import { ModelTestSizeField } from "./ModelTestSizeField";
import { ReferenceImageField } from "./ReferenceImageField";
import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import type { ModelTestControl, ModelTestValues } from "./model-test-config";
import type { useModelTest } from "./hooks/use-model-test";

type ModelTestController = ReturnType<typeof useModelTest>;

/** 统一输入态：未映射提示 + 逐项输入行（尺寸 / 参考图 / 普通控件）。 */
/** 尺寸来源对应的那张图（data URL）：参考图取第一张，首帧 / 尾帧取对应输入值。
 *  来源图还没上传时返回 undefined（只读区显示「上传后自动显示生成尺寸」）。 */
function sizeSourceImageOf(
  source: SizeSource | null,
  args: { referenceImages: Array<string>; values: ModelTestValues },
): string | undefined {
  if (source === null) {
    return undefined;
  }
  if (source === "reference-image") {
    return args.referenceImages[0];
  }
  const value = args.values[source]?.trim() ?? "";
  return value === "" ? undefined : value;
}

export const ModelTestUnifiedInputs = ({
  c,
  sizeSource,
  unmappedRows,
}: {
  c: ModelTestController;
  sizeSource: SizeSource | null;
  unmappedRows: ModelTestController["inputRows"];
}) => {
  const sizeSourceImage = sizeSourceImageOf(sizeSource, {
    referenceImages: c.referenceImages,
    values: c.values,
  });
  return (
    <div className="flex flex-col gap-4">
      {unmappedRows.length > 0 && (
        <p className="bg-subtle text-ink-muted flex items-start gap-1.5 rounded-lg px-3 py-2 text-xs leading-relaxed">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            以下输入未在适配器里映射：
            <span className="text-ink font-medium">
              {unmappedRows.map((row) => row.label).join("、")}
            </span>
            。本次生成不会带上这些输入；要带上请到「模型适配」配置字段映射。
          </span>
        </p>
      )}
      {c.inputRows.map((row, i) => {
        if (row.control === "size") {
          return (
            <FormField
              hint={row.disabled ? "API 通道暂未承接尺寸输入（工坊完整链路才有）" : undefined}
              id={`model-test-size-${String(i)}`}
              key={`${row.id}-${String(i)}`}
              label={
                <span className="flex min-w-0 items-center gap-1.5">
                  <TruncatedText className="truncate">
                    {row.disabled ? `${row.label}（未承接）` : row.label}
                  </TruncatedText>
                  <ContractRequiredBadge required={row.required} />
                </span>
              }
              labelClassName="mb-1.5"
            >
              {() => (
                <ModelTestSizeField
                  disabled={row.disabled}
                  mode={c.mode}
                  onPatchValues={c.patchValues}
                  sizeSource={sizeSource}
                  sourceImageSrc={sizeSourceImage}
                  values={c.values}
                />
              )}
            </FormField>
          );
        }
        const control: ModelTestControl = row.control;
        const id = `model-test-input-${row.id}`;
        const hint = row.disabled
          ? "API 通道暂未承接这类输入（工坊完整链路才有）—— 填了也会被忽略"
          : undefined;
        if (row.id === "reference-image" && control === "image") {
          return (
            <ReferenceImageField
              disabled={row.disabled}
              hint={hint}
              id={`${id}-${String(i)}`}
              images={c.referenceImages}
              key={`${row.id}-${String(i)}`}
              label={row.label}
              onAdd={(files) => {
                void c.addReferenceImages(files);
              }}
              onError={c.showNotice}
              onRemove={c.removeReferenceImage}
              required={row.required}
            />
          );
        }
        return (
          <InputRow
            control={control}
            disabled={row.disabled}
            hint={hint}
            id={`${id}-${String(i)}`}
            key={`${row.id}-${String(i)}`}
            label={row.disabled ? `${row.label}（未承接）` : row.label}
            onChange={(value) => {
              if (row.valueKey !== null) {
                c.patchValue(row.valueKey, value);
              }
            }}
            onError={c.showNotice}
            onPickFile={(file) => {
              if (row.valueKey === "first-frame" || row.valueKey === "image") {
                void c.setInputFromFile(row.valueKey, file);
              }
            }}
            onRandom={
              row.valueKey === "prompt"
                ? () => {
                    c.randomizePrompt();
                  }
                : undefined
            }
            onSeedModePick={
              /* 只有本地工作流候选才有 ComfyUI 的 control_after_generate；远端 / 对话
               * 通道没有 seed 节点，如实不挂 chip。 */
              row.valueKey === "seed" && c.selectedWorkflow !== null
                ? (mode) => {
                    c.patchValue("seed-mode", mode);
                  }
                : undefined
            }
            required={row.required}
            seedMode={row.valueKey === "seed" ? c.values["seed-mode"] : undefined}
            value={row.valueKey === null ? "" : (c.values[row.valueKey] ?? "")}
          />
        );
      })}
    </div>
  );
};
