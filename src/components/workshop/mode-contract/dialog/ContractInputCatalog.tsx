"use client";

import { X } from "lucide-react";
// ── 「模式契约」编辑器的参数库（规范 17 §17.2 第③层：只渲染 + 上抛）────────
// 两块：① 全部预制口的**完整**一张表（已加入的标出、没加入的点一下就加 —— 只列
//「还剩哪几个」会让作者以为系统就支持这几样）；② 自定义口（起名 + 选简单类型，
// 可增可删可改名）。本组件不持有契约状态：值从 props 来、动作往上抛。
//（ISSUE #1423：chip 走 `ui/select-chip` compact 档，已加入的用选中态表达。）

import { useState } from "react";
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
  type ModeContractInputType,
} from "~/lib/workshop/model-mode-contract";

import {
  CUSTOM_INPUT_KINDS,
  contractInputCatalog,
  customInputKindLabel,
} from "../mode-contract-config";

type ContractInputCatalogProps = {
  /** 本契约的自定义口定义。 */
  customInputs: ReadonlyArray<ModeContractCustomInput>;
  /** 本契约已经有的口（判断「已添加」）。 */
  inputs: ReadonlyArray<string>;
  /** 新增一个自定义口（名 + 类型 + 可选配置）。 */
  onAddCustom: (
    label: string,
    kind: ModeContractCustomKind,
    config?: ModeContractCustomConfig,
  ) => void;
  /** 点一个预制口（`reference-image` 由调用方换成下一个参考图槽）。 */
  onAddPredefined: (type: ModeContractInputType) => void;
  /** 从契约里移除一个自定义口（定义一并移除）。 */
  onRemoveCustom: (id: ModeContractCustomInput["id"]) => void;
  /** 改一个自定义口的名字。 */
  onRenameCustom: (id: ModeContractCustomInput["id"], label: string) => void;
};

export function ContractInputCatalog({
  inputs,
  customInputs,
  onAddPredefined,
  onAddCustom,
  onRenameCustom,
  onRemoveCustom,
}: ContractInputCatalogProps) {
  const [adding, setAdding] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftKind, setDraftKind] = useState<ModeContractCustomKind>("text");
  const [draftDefault, setDraftDefault] = useState("");
  const [draftHelp, setDraftHelp] = useState("");
  const [draftMax, setDraftMax] = useState("");
  const [draftMin, setDraftMin] = useState("");
  const [draftOptions, setDraftOptions] = useState("");
  const catalog = contractInputCatalog(inputs);

  const nameConflict = isContractInputLabelTaken(draftName, inputs, customInputs);
  const numberOr = (raw: string): number | undefined => {
    const value = Number(raw);
    return raw.trim() !== "" && Number.isFinite(value) ? value : undefined;
  };
  const submitCustom = () => {
    const name = draftName.trim();
    if (!name || nameConflict) {
      return;
    }
    const config: ModeContractCustomConfig = {};
    if (draftDefault.trim()) {
      config.defaultValue = draftDefault.trim();
    }
    if (draftHelp.trim()) {
      config.help = draftHelp.trim();
    }
    const max = numberOr(draftMax);
    if (max !== undefined) {
      config.max = max;
    }
    const min = numberOr(draftMin);
    if (min !== undefined) {
      config.min = min;
    }
    const options = draftOptions
      .split(/[,，]/u)
      .map((option) => option.trim())
      .filter(Boolean);
    if (options.length > 0) {
      config.options = [...new Set(options)];
    }
    onAddCustom(name, draftKind, Object.keys(config).length > 0 ? config : undefined);
    setAdding(false);
    setDraftDefault("");
    setDraftHelp("");
    setDraftMax("");
    setDraftMin("");
    setDraftName("");
    setDraftOptions("");
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-muted-foreground mb-2 text-xs">
          全部可用参数（预制）—— 点未加入的即可添加
        </p>
        {/* 预制口是**可选的**一组：这里按 `role="group"` 给组名，
            每一枚的选中态说的是「它在本契约里」（与上面输入口清单同一件事的
            另一种入口）—— 同一份状态两个视图，`selected` 都从 `item.added` 来。 */}
        <div aria-label="预制参数" className="flex flex-wrap gap-1.5" role="group">
          {catalog.map((item) => (
            <Hint
              key={item.type}
              label={item.added ? "已在当前契约里" : `添加「${item.label}」到契约`}
              wrap
            >
              <SelectChip
                /* 已加入的保持选中态、**不置灰** —— 10px 灰字 + 40% 透明
                   是改版前它读起来像「坏了」而不是「已经在里面了」的原因。 */
                className="disabled:opacity-100"
                disabled={item.added}
                onClick={() => {
                  onAddPredefined(item.type);
                }}
                selected={item.added}
                shape="compact"
              >
                {item.added ? "✓" : "＋"} {item.label}
              </SelectChip>
            </Hint>
          ))}
        </div>
      </div>

      <div>
        <p className="text-muted-foreground mb-2 text-xs">
          自定义参数（自己起名 + 选类型）—— 预制的口不够用时加在这里
        </p>
        <div className="flex flex-col gap-1.5">
          {customInputs.map((def) => (
            <div
              className="border-border bg-surface flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
              key={def.id}
            >
              <Input
                aria-label={`${def.label} 的名称`}
                className="h-7 min-w-0 flex-1 border-none bg-transparent px-0 text-xs shadow-none"
                /* 非受控 + 失焦提交：逐键写回契约会让每次输入都触发一次保存态
                 * 重置，而空名中途是常态（用户先清空再改名）。 */
                defaultValue={def.label}
                onBlur={(event) => {
                  const next = event.currentTarget.value.trim();
                  if (next === "") {
                    event.currentTarget.value = def.label;
                    return;
                  }
                  if (next !== def.label) {
                    if (isContractInputLabelTaken(next, inputs, customInputs, def.id)) {
                      event.currentTarget.value = def.label;
                      return;
                    }
                    onRenameCustom(def.id, next);
                  }
                }}
              />
              <span className="text-muted-foreground bg-subtle border-border-strong text-2xs shrink-0 rounded border px-1.5 py-0.5">
                {customInputKindLabel(def.kind)}
              </span>
              <span className="text-muted-foreground/50 text-2xs shrink-0 font-mono">{def.id}</span>
              {/* 最后一口禁删的说明走 Hint（P82：不用原生 title=）；禁用态弹不出
                  原因，按组件口径挂 wrap 锚点。 */}
              <Hint
                label={
                  inputs.length <= 1
                    ? "至少保留一个输入口：空清单的契约保存不了，工坊也驱动不起来"
                    : undefined
                }
                wrap
              >
                <Button
                  aria-label={`删除自定义参数 ${def.label}`}
                  className="text-muted-foreground/60 hover:text-danger-strong shrink-0 disabled:opacity-25"
                  disabled={inputs.length <= 1}
                  onClick={() => {
                    onRemoveCustom(def.id);
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <X aria-hidden className="size-4" data-icon="inline-start" />
                </Button>
              </Hint>
            </div>
          ))}

          {adding ? (
            <div className="border-primary/30 bg-primary/8 flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-2">
              <Input
                autoFocus
                onChange={textHandler(setDraftName)}
                value={draftName}
                /* Enter 提交 / Esc 取消走唯一实现（§16.2.4.29）：自己判键会漏掉
                 *`preventDefault` 与输入法组字态（中文拼音未上屏时的 Enter
                 * 是「确认候选」，不是提交）。 */
                {...enterCommit({
                  onCommit: () => {
                    submitCustom();
                  },
                  onCancel: () => {
                    setAdding(false);
                  },
                })}
                aria-describedby={nameConflict ? "custom-input-name-error" : undefined}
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
                        setDraftKind(item.kind);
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
                className="text-muted-foreground hover:text-ink text-xs"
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
                <Input
                  aria-label="枚举选项"
                  className="h-7 w-44 text-xs"
                  onChange={textHandler(setDraftOptions)}
                  placeholder="枚举选项，逗号分隔"
                  value={draftOptions}
                />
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
                disabled={draftName.trim() === "" || nameConflict}
                onClick={submitCustom}
                size="xs"
                variant="primary-solid"
              >
                添加
              </Button>
              {nameConflict && (
                <span
                  className="text-danger-strong text-2xs"
                  id="custom-input-name-error"
                  role="alert"
                >
                  名称已存在
                </span>
              )}
              <Button
                className="text-muted-foreground h-7 rounded-lg px-2 text-xs"
                onClick={() => {
                  setAdding(false);
                }}
                size="xs"
                variant="ghost"
              >
                取消
              </Button>
            </div>
          ) : (
            <SelectChip
              className="self-start px-2.5 py-1 text-xs"
              onClick={() => {
                setAdding(true);
              }}
              selected={false}
              shape="dashed"
            >
              ＋ 新增自定义参数
            </SelectChip>
          )}
        </div>
      </div>
    </div>
  );
}
