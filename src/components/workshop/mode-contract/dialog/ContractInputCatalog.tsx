"use client";

import { X } from "lucide-react";
// ── 「模式契约」编辑器的参数库（规范 17 §17.2 第③层：只渲染 + 上抛）────────
// 两块：① 全部预制口的**完整**一张表（已加入的标出、没加入的点一下就加 —— 只列
//「还剩哪几个」会让作者以为系统就支持这几样；参考图槽不设上限，常驻可点并显示
// 已有数量）；② 自定义口（起名 + 选简单类型，可增可删可改名）。本组件不持有
// 契约状态：值从 props 来、动作往上抛。

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Input } from "~/components/ui/input";
import { SelectChip } from "~/components/ui/select-chip";
import {
  isContractInputLabelTaken,
  type ModeContractCustomConfig,
  type ModeContractCustomInput,
  type ModeContractCustomKind,
  type ModeContractInputType,
} from "~/lib/workshop/model-mode-contract";

import { contractInputCatalog, customInputKindLabel } from "../mode-contract-config";
import { CustomInputForm } from "./CustomInputForm";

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

export const ContractInputCatalog = ({
  inputs,
  customInputs,
  onAddPredefined,
  onAddCustom,
  onRenameCustom,
  onRemoveCustom,
}: ContractInputCatalogProps) => {
  const [adding, setAdding] = useState(false);
  const catalog = contractInputCatalog(inputs);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-ink-soft mb-2 text-xs">全部可用参数（预制）—— 点未加入的即可添加</p>
        {/* 预制口是**可选的**一组：这里按 `role="group"` 给组名，
            每一枚的选中态说的是「它在本契约里」。参考图槽永远可点（追加下一槽）。 */}
        <div aria-label="预制参数" className="flex flex-wrap gap-1.5" role="group">
          {catalog.map((item) => {
            const reference = item.type === "reference-image";
            return (
              <Hint
                key={item.type}
                label={
                  reference
                    ? item.count > 0
                      ? `已有 ${item.count} 个参考图槽，点击追加下一个`
                      : "添加「参考图」到契约（可继续追加）"
                    : item.added
                      ? "已在当前契约里"
                      : `添加「${item.label}」到契约`
                }
                wrap
              >
                <SelectChip
                  /* 已加入的保持选中态、**不置灰** —— 10px 灰字 + 40% 透明
                     是改版前它读起来像「坏了」而不是「已经在里面了」的原因。 */
                  className="disabled:opacity-100"
                  disabled={!reference && item.added}
                  onClick={() => {
                    onAddPredefined(item.type);
                  }}
                  selected={item.added}
                  shape="compact"
                >
                  {item.added ? "✓" : "＋"} {item.label}
                  {reference && item.count > 0 ? `（已有 ${item.count} 个，点击追加）` : ""}
                </SelectChip>
              </Hint>
            );
          })}
        </div>
      </div>

      <div>
        <p className="text-ink-soft mb-2 text-xs">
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
              <span className="text-ink-muted bg-subtle border-border-strong text-2xs shrink-0 rounded border px-1.5 py-0.5">
                {customInputKindLabel(def.kind)}
              </span>
              <span className="text-ink-muted/50 text-2xs shrink-0 font-mono">{def.id}</span>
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
                  className="text-ink-muted/60 hover:text-danger-strong shrink-0 disabled:opacity-25"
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
            <CustomInputForm
              customInputs={customInputs}
              inputs={inputs}
              onAddCustom={onAddCustom}
              /* 取消或添加成功后卸载表单：临时字段与所选类型随之归零，
                 下次打开从「文本」开始。 */
              onCancel={() => {
                setAdding(false);
              }}
            />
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
};
