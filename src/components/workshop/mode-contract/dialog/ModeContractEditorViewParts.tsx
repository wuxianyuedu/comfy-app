"use client";

import { ArrowDown, ArrowUp, Check, Plus, X } from "lucide-react";
import {
  customInputKindOf,
  isModeContractInputId,
  modeContractInputIdLabel,
} from "~/lib/workshop/model-mode-contract";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { isSeedMode } from "~/lib/workflow/seed-mode";
import {
  isSizeSource,
  SIZE_SOURCES,
  sizeSourceAvailableIn,
  sizeSourceDerivedNote,
  sizeSourceOptionLabel,
} from "~/lib/workflow/workflow-size-source";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { SeedModeButton } from "~/components/ui/seed-mode-button";
import { contractInputTypeInfo, customInputKindLabel } from "../mode-contract-config";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { Toggle } from "~/components/ui/toggle";
import { ContractRequiredToggle } from "../ContractRequiredBadge";

/** 中文展示名 + 机器 id：界面上只写中文时，对不上代码 / 日志 / 配置里的 id。 */
export const LabelWithId = ({ label, id }: { id: string; label: string }) => {
  return (
    <>
      {label}
      <span className="text-ink-muted/60 text-2xs ml-1 font-mono">{id}</span>
    </>
  );
};

/** 编辑区里的一段：每段独立背景框，边界清楚。 */
export const ContractSection = ({ children }: { children: React.ReactNode }) => {
  return (
    <section
      className="border-border bg-surface flex flex-col gap-5 rounded-xl border p-5 shadow-sm"
      data-slot="contract-section"
    >
      {children}
    </section>
  );
};

/** 输入口清单里的一行：序号 + 名称（悬停给类型，`size` 展开到组成，相关记录）
 *  + 调序 / 必填·可选（徽标即开关，相关记录）/ 移除。 */
export const ContractInputRow = ({
  controller,
  draft,
  input,
  index,
  onToggleSelect,
  selected,
}: {
  controller: ModeContractEditorController;
  draft: ModeContract;
  index: number;
  input: ModeContract["inputs"][number];
  onToggleSelect: (id: ModeContract["inputs"][number]) => void;
  selected: boolean;
}) => {
  const label = modeContractInputIdLabel(input, draft.customInputs);
  const kind = customInputKindOf(input);
  const typeInfo = contractInputTypeInfo(input, draft.customInputs ?? []);
  const required = controller.isRequired(input);

  return (
    <div
      className="border-border-subtle bg-surface-1 hover:border-border-strong hover:bg-surface-2 flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors"
      draggable
      onDragOver={(event) => {
        event.preventDefault();
      }}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", input);
      }}
      onDrop={(event) => {
        event.preventDefault();
        const id: unknown = event.dataTransfer.getData("text/plain");
        if (isModeContractInputId(id)) {
          controller.moveInputTo(id, index);
        }
      }}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Toggle
          aria-label={`选择输入口 ${label}`}
          className="h-7 px-1.5"
          onPressedChange={() => {
            onToggleSelect(input);
          }}
          pressed={selected}
          size="sm"
          variant="chip"
        >
          {selected ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Plus aria-hidden className="size-4" />
          )}
        </Toggle>
        {/* 类型与描述分两行（相关记录）：类型值用英文（与口 id 同一语言），
            描述另起一行；无类型信息（未知口）时只给描述一行。 */}
        <Hint
          label={
            <span>
              {typeInfo.type !== "" && <span className="block">类型：{typeInfo.type}</span>}
              <span className="block">{typeInfo.description}</span>
            </span>
          }
          wrap
        >
          <span className="text-ink-bright min-w-0 cursor-help text-sm">
            <span className="bg-subtle text-ink-muted text-2xs mr-1.5 rounded-md px-1.5 py-0.5 font-medium tabular-nums">
              {index + 1}
            </span>
            <LabelWithId id={input} label={label} />
            {kind && (
              <span className="text-ink-muted bg-subtle border-border-strong text-2xs ml-2 rounded border px-1.5 py-0.5">
                {customInputKindLabel(kind)}
              </span>
            )}
          </span>
        </Hint>
        {/* 必填 / 可选：徽标即开关（点一下改这个口的「必备」状态）。此前那一格
            是「勾选框 + 一句固定的『必备』」—— 勾上写「必备」、没勾也写
            「必备」，读的人看不出「没勾 = 可选」。 */}
        <Hint
          label="必备口：本地工作流缺它的落点时，工坊里驱动不起来（点一下改这一口必不必备）"
          wrap
        >
          <ContractRequiredToggle
            onToggle={() => {
              controller.toggleRequired(input);
            }}
            required={required}
            srLabel={label}
          />
        </Hint>
        {/* seed 口的「控件后行为」四态（相关记录）：复用画布那颗 `SeedModeButton`
            （不另造控件），选中的值即本模式契约配的 seed 四态，写回草稿后随自动保存落盘。 */}
        {input === "seed" && (
          <SeedModeButton
            mode={draft.seedMode}
            onPick={(value) => {
              if (isSeedMode(value)) {
                controller.setDraft({ ...draft, seedMode: value });
              }
            }}
          />
        )}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {/* 顺序**就是**工坊对外的参数顺序（序号即数组下标），
            所以调序改的是契约本身，不是界面偏好。 */}
        <span className="flex items-center gap-0.5">
          <Button
            aria-label={`上移 ${label}`}
            className="text-ink-muted/70 hover:text-ink disabled:opacity-25"
            disabled={index === 0}
            onClick={() => {
              controller.moveInput(input, -1);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowUp aria-hidden className="size-4" data-icon="inline-start" />
          </Button>
          <Button
            aria-label={`下移 ${label}`}
            className="text-ink-muted/70 hover:text-ink disabled:opacity-25"
            disabled={index === draft.inputs.length - 1}
            onClick={() => {
              controller.moveInput(input, 1);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <ArrowDown aria-hidden className="size-4" data-icon="inline-start" />
          </Button>
        </span>
        {/* 最后一口禁删的说明走 Hint（P82：不用原生 title=）；禁用态弹不出
            原因，按组件口径挂 wrap 锚点。 */}
        <Hint
          label={
            draft.inputs.length <= 1
              ? "至少保留一个输入口：空清单的契约保存不了，工坊也驱动不起来"
              : undefined
          }
          wrap
        >
          <Button
            aria-label={`移除 ${label}`}
            className="text-ink-muted/60 hover:text-danger-strong disabled:opacity-25"
            disabled={draft.inputs.length <= 1}
            onClick={() => {
              controller.removeInput(input);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <X aria-hidden className="size-4" data-icon="inline-start" />
          </Button>
        </Hint>
      </span>
    </div>
  );
};

/** 契约的「尺寸来源」设置：这个模式的生成尺寸由哪张输入图的实际像素决定
 *  （不接收外部尺寸值）。候选只列本契约里实际存在的图片口 —— 没声明（默认）时
 *  尺寸口按原口径由外部尺寸值驱动。与工作流级 `paramMap.sizeSource` 的分工：
 *  这里是**模式级默认**，那条是单条工作流上的个别覆盖。 */
export const ContractSizeSourceSelect = ({
  controller,
  draft,
}: {
  controller: ModeContractEditorController;
  draft: ModeContract;
}) => {
  const available = SIZE_SOURCES.filter((source) => sizeSourceAvailableIn(draft.inputs, source));
  const current = draft.sizeSource;
  const derived = current !== undefined && sizeSourceAvailableIn(draft.inputs, current);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Hint
        label={
          available.length === 0
            ? "本契约里没有图片口（首帧图 / 尾帧图 / 参考图）—— 先加上对应输入口才能声明尺寸来源"
            : "该模式的生成尺寸取这张图的实际像素，不接收外部尺寸值"
        }
        wrap
      >
        <span className="text-ink-muted text-xs">尺寸来源</span>
      </Hint>
      <NativeSelect
        aria-label="尺寸来源"
        disabled={available.length === 0}
        onChange={(event) => {
          const value = event.target.value;
          controller.setSizeSource(value === "" || !isSizeSource(value) ? null : value);
        }}
        size="sm"
        value={derived ? current : ""}
      >
        <NativeSelectOption value="">外部传入（默认）</NativeSelectOption>
        {available.map((source) => (
          <NativeSelectOption key={source} value={source}>
            {sizeSourceOptionLabel(source)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {derived && <span className="text-ink-faint text-2xs">{sizeSourceDerivedNote(current)}</span>}
    </div>
  );
};
