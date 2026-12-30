"use client";

// ── 自定义参数的新增表单 ─────────────────────────────────────────────
// 独立成组件：取消 / 关闭即卸载，临时字段与所选类型一并重置；
// 可选配置按类型显示（数字：最小 / 最大；文本：枚举选项；图片：仅默认值 / 帮助）。

import { useCallback, useState } from "react";
import { textHandler } from "~/lib/form-props";

import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import { enterCommit } from "~/components/ui/use-enter-commit";
import {
  isContractInputLabelTaken,
  type ModeContractCustomConfig,
  type ModeContractCustomInput,
  type ModeContractCustomKind,
} from "~/lib/workshop/model-mode-contract";

import { CUSTOM_INPUT_KINDS } from "../mode-contract-config";

function numberOr(raw: string): number | undefined {
  const value = Number(raw);
  return raw.trim() !== "" && Number.isFinite(value) ? value : undefined;
}
type CustomFieldState = {
  defaultValue: string;
  help: string;
  kind: ModeContractCustomKind;
  max: string;
  min: string;
  options: string;
};

type CustomNameCheck = {
  customInputs: ReadonlyArray<ModeContractCustomInput>;
  inputs: ReadonlyArray<string>;
  name: string;
};

function validateCustomFields(
  nameCheck: CustomNameCheck,
  fields: Omit<CustomFieldState, "defaultValue" | "help" | "options">,
): { errorText: string | null; nameConflict: boolean } {
  const nameConflict = isContractInputLabelTaken(
    nameCheck.name,
    nameCheck.inputs,
    nameCheck.customInputs,
  );
  if (nameConflict) {
    return { errorText: "名称已存在", nameConflict: true };
  }
  if (fields.kind !== "number") {
    return { errorText: null, nameConflict: false };
  }
  const min = numberOr(fields.min);
  const max = numberOr(fields.max);
  if (fields.min.trim() !== "" && min === undefined) {
    return { errorText: "最小值须为数字", nameConflict: false };
  }
  if (fields.max.trim() !== "" && max === undefined) {
    return { errorText: "最大值须为数字", nameConflict: false };
  }
  if (min !== undefined && max !== undefined && min > max) {
    return { errorText: "最小值不能大于最大值", nameConflict: false };
  }
  return { errorText: null, nameConflict: false };
}

function buildCustomConfig(fields: CustomFieldState): ModeContractCustomConfig | undefined {
  const config: ModeContractCustomConfig = {};
  if (fields.defaultValue.trim()) {
    config.defaultValue = fields.defaultValue.trim();
  }
  if (fields.help.trim()) {
    config.help = fields.help.trim();
  }
  if (fields.kind === "number") {
    const max = numberOr(fields.max);
    if (max !== undefined) {
      config.max = max;
    }
    const min = numberOr(fields.min);
    if (min !== undefined) {
      config.min = min;
    }
  }
  if (fields.kind === "text") {
    const options = fields.options
      .split(/[,，]/u)
      .map((option) => option.trim())
      .filter(Boolean);
    if (options.length > 0) {
      config.options = [...new Set(options)];
    }
  }
  return Object.keys(config).length > 0 ? config : undefined;
}
export const CustomInputForm = ({
  inputs,
  customInputs,
  onAddCustom,
  onCancel,
}: {
  customInputs: ReadonlyArray<ModeContractCustomInput>;
  inputs: ReadonlyArray<string>;
  onAddCustom: (
    label: string,
    kind: ModeContractCustomKind,
    config?: ModeContractCustomConfig,
  ) => void;
  onCancel: () => void;
}) => {
  const [draftName, setDraftName] = useState("");
  const [draftKind, setDraftKind] = useState<ModeContractCustomKind>("text");
  const [draftDefault, setDraftDefault] = useState("");
  const [draftHelp, setDraftHelp] = useState("");
  const [draftMax, setDraftMax] = useState("");
  const [draftMin, setDraftMin] = useState("");
  const [draftOptions, setDraftOptions] = useState("");
  const { errorText, nameConflict } = validateCustomFields(
    { customInputs, inputs, name: draftName },
    { kind: draftKind, max: draftMax, min: draftMin },
  );
  const numeric = draftKind === "number";

  const pickKind = (next: ModeContractCustomKind) => {
    setDraftKind(next);
    setDraftMin("");
    setDraftMax("");
    setDraftOptions("");
  };

  const submitCustom = useCallback(() => {
    const name = draftName.trim();
    if (!name || nameConflict || errorText !== null) {
      return;
    }
    const config = buildCustomConfig({
      defaultValue: draftDefault,
      help: draftHelp,
      kind: draftKind,
      max: draftMax,
      min: draftMin,
      options: draftOptions,
    });
    onAddCustom(name, draftKind, config);
    onCancel();
  }, [
    draftDefault,
    draftHelp,
    draftKind,
    draftMax,
    draftMin,
    draftName,
    draftOptions,
    errorText,
    nameConflict,
    onAddCustom,
    onCancel,
  ]);

  return (
    <div className="border-selection-edge bg-selection-tone flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2">
      <Input
        autoFocus
        onChange={textHandler(setDraftName)}
        value={draftName}
        /* Enter 提交 / Esc 取消走唯一实现（§16.2.4.29）：自己判键会漏掉
         * `preventDefault` 与输入法组字态（中文拼音未上屏时的 Enter
         * 是「确认候选」，不是提交）。 */
        {...enterCommit({
          onCommit: () => {
            submitCustom();
          },
          onCancel,
        })}
        aria-describedby={errorText === null ? undefined : "custom-input-name-error"}
        aria-invalid={nameConflict}
        aria-label="自定义参数名称"
        className="h-7 w-44 text-xs"
        placeholder="参数名称，如：水彩风格"
      />
      <div aria-label="参数类型" className="flex items-center gap-1.5" role="group">
        {CUSTOM_INPUT_KINDS.map((item) => (
          <Hint key={item.kind} label={item.hint}>
            <SelectChip
              onClick={() => {
                pickKind(item.kind);
              }}
              selected={draftKind === item.kind}
              shape="compact"
            >
              {item.label}
            </SelectChip>
          </Hint>
        ))}
      </div>
      <Disclosure
        className="text-ink-muted hover:text-ink text-xs"
        marker="chevron"
        panelClassName="mt-2 flex flex-wrap gap-2"
        trigger={<>可选配置</>}
      >
        <Input
          aria-label="默认值"
          className="h-7 w-32 text-xs"
          onChange={textHandler(setDraftDefault)}
          placeholder="默认值"
          value={draftDefault}
        />
        {draftKind === "text" && (
          <Input
            aria-label="枚举选项"
            className="h-7 w-44 text-xs"
            onChange={textHandler(setDraftOptions)}
            placeholder="枚举选项，逗号分隔"
            value={draftOptions}
          />
        )}
        {numeric && (
          <>
            <Input
              aria-label="最小值"
              className="h-7 w-24 text-xs"
              onChange={textHandler(setDraftMin)}
              placeholder="最小值"
              type="number"
              value={draftMin}
            />
            <Input
              aria-label="最大值"
              className="h-7 w-24 text-xs"
              onChange={textHandler(setDraftMax)}
              placeholder="最大值"
              type="number"
              value={draftMax}
            />
          </>
        )}
        <Input
          aria-label="帮助文案"
          className="h-7 w-44 text-xs"
          onChange={textHandler(setDraftHelp)}
          placeholder="帮助文案"
          value={draftHelp}
        />
      </Disclosure>
      <Button
        className="h-7 rounded-lg px-3 text-xs"
        disabled={draftName.trim() === "" || errorText !== null}
        onClick={submitCustom}
        size="xs"
        variant="primary-solid"
      >
        添加
      </Button>
      {errorText !== null && (
        <span className="text-danger-strong text-2xs" id="custom-input-name-error" role="alert">
          {errorText}
        </span>
      )}
      <Button
        className="text-ink-muted h-7 rounded-lg px-2 text-xs"
        onClick={onCancel}
        size="xs"
        variant="ghost"
      >
        取消
      </Button>
    </div>
  );
};
