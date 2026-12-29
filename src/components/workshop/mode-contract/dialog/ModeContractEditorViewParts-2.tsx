"use client";

import { useState } from "react";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { SectionLabel } from "~/components/ui/section-label";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { ContractCodebasePanel } from "./ContractCodebasePanel";
import { ContractFormPreview } from "./ContractFormPreview";
import { ContractHistoryControls } from "./ContractHistoryControls";
import { ContractIdentityCard } from "./ContractIdentityCard";
import { ContractImpactPanel } from "./ContractImpactPanel";
import { ContractInputCatalog } from "./ContractInputCatalog";
import { ContractJsonPanel } from "./ContractJsonPanel";
import {
  ContractInputRow,
  ContractSection,
  ContractSizeSourceSelect,
} from "./ModeContractEditorViewParts";

/**
 * 当前模式契约的编辑区 —— 输入口清单 + 参数库 + 保存。
 * 抽成局部组件只为让 `ModeContractEditorView` 那层只剩「布局」（规范 §12.13）。
 */
export const ModeContractDraftPanel = ({
  controller,
  draft,
  onRetryUsage,
  usage,
  usageError = null,
}: {
  controller: ModeContractEditorController;
  draft: ModeContract;
  onRetryUsage?: (() => void) | undefined;
  usage: ModeUsage | undefined;
  /** 使用量读数失败：非 null 时下面那行数字显示「读取失败」而非折算的 0。 */
  usageError?: string | null;
}) => {
  const { nextReferenceImageId } = controller;
  const [selectedInputs, setSelectedInputs] = useState<Array<ModeContract["inputs"][number]>>([]);
  /* 选中集合每次渲染按当前草稿的输入口过滤：批量移除 / 撤销 / 切换模式后
   * 不存在的口不再算在「已选 N 个」里，也不会误伤新一版草稿。 */
  const activeSelectedInputs = selectedInputs.filter((id) => draft.inputs.includes(id));
  const toggleSelected = (id: ModeContract["inputs"][number]) => {
    setSelectedInputs((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="flex flex-col gap-4">
      <ContractIdentityCard
        controller={controller}
        draft={draft}
        onRetryUsage={onRetryUsage}
        usage={usage}
        usageError={usageError}
      />

      <ContractSection>
        <Disclosure
          className="text-ink-muted hover:text-ink text-xs"
          marker="chevron"
          panelClassName="text-ink-muted mt-2 flex flex-col gap-1.5 text-xs"
          trigger={<>口径说明</>}
        >
          <p>必填：缺该落点会判为未配置；可选：不阻塞工坊使用。</p>
          <p>尺寸支持两种等价写法：比例+分辨率，或比例+百万像素+倍数。</p>
          <p>输入口顺序即工坊参数顺序；本地工作流配落点，远端模型配请求字段。</p>
        </Disclosure>

        <div>
          <SectionLabel hint="顺序即工坊对外的参数顺序">输入口</SectionLabel>
          <div className="flex flex-col gap-1.5">
            {draft.inputs.map((input, i) => (
              <ContractInputRow
                controller={controller}
                draft={draft}
                index={i}
                input={input}
                key={input}
                onToggleSelect={toggleSelected}
                selected={selectedInputs.includes(input)}
              />
            ))}
          </div>
          {activeSelectedInputs.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-ink-muted text-2xs">
                已选 {activeSelectedInputs.length} 个输入口
              </span>
              <Button
                aria-label={`批量设为必填 ${activeSelectedInputs.length} 个输入口`}
                onClick={() => {
                  controller.setInputsRequired(activeSelectedInputs, true);
                }}
                size="sm"
                variant="outline"
              >
                批量必填
              </Button>
              <Button
                aria-label={`批量设为可选 ${activeSelectedInputs.length} 个输入口`}
                onClick={() => {
                  controller.setInputsRequired(activeSelectedInputs, false);
                }}
                size="sm"
                variant="outline"
              >
                批量可选
              </Button>
              <Button
                aria-label={`批量移除 ${activeSelectedInputs.length} 个输入口`}
                disabled={draft.inputs.length <= activeSelectedInputs.length}
                onClick={() => {
                  controller.removeInputs(activeSelectedInputs);
                  setSelectedInputs([]);
                }}
                size="sm"
                variant="outline"
              >
                批量移除
              </Button>
            </div>
          )}
        </div>

        {/* 尺寸来源：该模式的生成尺寸由哪张图决定（模式级默认）。 */}
        <ContractSizeSourceSelect controller={controller} draft={draft} />

        {/* 参数库：全部预制口 + 自定义口（浏览 + 增删改都在这一块）。 */}
        <ContractInputCatalog
          customInputs={draft.customInputs ?? []}
          inputs={draft.inputs}
          onAddCustom={controller.addCustomInput}
          onAddPredefined={(type) => {
            controller.appendInput(
              type === "reference-image" ? (nextReferenceImageId ?? "reference-image") : type,
            );
          }}
          onRemoveCustom={controller.removeInput}
          onRenameCustom={controller.renameCustomInput}
        />
      </ContractSection>

      {/* 保存前就能看到「改这一口会坏谁 / 这一口长什么样」（相关记录 / 相关记录）。 */}
      <ContractSection>
        <ContractImpactPanel
          draft={draft}
          onRetryUsage={onRetryUsage}
          stored={controller.stored}
          usage={usage}
          usageError={usageError}
        />
        <ContractFormPreview draft={draft} />
      </ContractSection>

      <ContractSection>
        <ContractHistoryControls controller={controller} />
        <ContractCodebasePanel controller={controller} />
      </ContractSection>

      <ContractSection>
        <ContractJsonPanel controller={controller} />
      </ContractSection>

      {/* 输出类别不再是契约的一格（相关记录）：模式本身已按类别区分
          （左栏就按类别分组），再让用户为每个模式挑一次是重复选择。 */}
      <ContractSection>
        {!draft.inputs.includes("prompt") && (
          <p className="bg-warning/10 text-warning-strong rounded-lg px-3 py-2 text-xs">
            契约里没有「提示词」口 —— 工坊生成的提示词将无处可落，保存后该模式无法被工坊驱动。
          </p>
        )}
        {!controller.hasAnyRequired && (
          <p className="bg-warning/10 text-warning-strong rounded-lg px-3 py-2 text-xs">
            一个必备口都没勾 —— 这条模式下任何工作流都会被判为「工坊可用」，
            缺任何口都不再提示。若你不是有意如此，给承载生成输入的那个口勾上。
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {/* 契约有两层，各存在一处（相关记录）：本机覆盖跟着这台机器走、项目默认
              入库跟代码走（运行期只读不写，相关记录）。徽标说清「数据落在哪儿」，
              迁移时才不会只搬走一半。 */}
          <DataLocationBadge id="mode-contract-local" />
          <DataLocationBadge id="mode-contract-project" />
        </div>
      </ContractSection>
    </div>
  );
};
