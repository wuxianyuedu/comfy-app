"use client";

import { useState } from "react";
import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { contractModeLabel, isModeContractCustomized } from "../mode-contract-config";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { SectionLabel } from "~/components/ui/section-label";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { cn } from "~/lib/utils";
import { ContractCodebasePanel } from "./ContractCodebasePanel";
import { ContractFormPreview } from "./ContractFormPreview";
import { ContractHistoryControls } from "./ContractHistoryControls";
import { ContractImpactPanel } from "./ContractImpactPanel";
import { ContractInputCatalog } from "./ContractInputCatalog";
import { ContractJsonPanel } from "./ContractJsonPanel";
import { ContractInputRow, ContractSection } from "./ModeContractEditorViewParts";

/**
 * 当前模式契约的编辑区 —— 输入口清单 + 参数库 + 保存。
 * 抽成局部组件只为让 `ModeContractEditorView` 那层只剩「布局」（规范 §12.13）。
 */
export const ModeContractDraftPanel = ({
  configured,
  controller,
  draft,
  usage,
  usageError = null,
}: {
  configured: ReadonlyArray<ModeContract>;
  controller: ModeContractEditorController;
  draft: ModeContract;
  usage: ModeUsage | undefined;
  /** 使用量读数失败：非 null 时下面那行数字显示「读取失败」而非折算的 0。 */
  usageError?: string | null;
}) => {
  const { nextReferenceImageId } = controller;
  /* 「还原默认」只对真改过的模式出现：判据与左栏「已改」徽标同源（内容比较）。 */
  const customized = isModeContractCustomized(draft.mode, controller.stored, controller.configured);
  const saveStatusText = controller.saving
    ? "正在保存…"
    : controller.saveError === null
      ? controller.dirty
        ? "有修改待自动保存"
        : controller.saved
          ? "已自动保存"
          : "修改即自动保存"
      : "自动保存失败";
  const saveStatusTone =
    controller.saveError === null
      ? controller.saving || controller.dirty
        ? "text-warning-strong"
        : controller.saved
          ? "text-success-strong"
          : "text-ink-muted"
      : "text-danger-strong";
  const [selectedInputs, setSelectedInputs] = useState<Array<ModeContract["inputs"][number]>>([]);
  const toggleSelected = (id: ModeContract["inputs"][number]) => {
    setSelectedInputs((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="border-border bg-surface rounded-xl border p-5 shadow-sm">
        <div className="border-border flex flex-wrap items-start justify-between gap-3 border-b pb-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-ink-bright text-base font-semibold">
                {contractModeLabel(draft.mode)} 的统一对外参数
                <span className="text-ink-muted/70 text-2xs ml-1.5 font-mono">{draft.mode}</span>
              </h2>
              <Badge size="pill-md" tone={customized ? "warning" : "success"}>
                {customized ? "已改" : "默认"}
              </Badge>
            </div>
            <p className="text-ink-faint text-xs">{draft.inputs.length} 个输入口</p>
          </div>
          <div className="text-ink-muted text-2xs flex flex-wrap items-center gap-3">
            <span className="tabular-nums">
              {usageError === null
                ? `${usage?.workflows ?? 0} 条工作流 · ${usage?.models ?? 0} 个适配器`
                : /* 折算出的 0 在 error 档不再出现（相关记录）。 */ "使用量读取失败"}
            </span>
          </div>
        </div>

        {/* 自动保存状态常驻在编辑卡顶部：改完上面的输入口就能看到
            「正在保存 / 已保存 / 失败」，不必滚到长编辑器底部才确认落盘。 */}
        <div className="border-border-subtle bg-surface text-2xs z-base sticky top-0 -mx-5 mt-4 -mb-5 flex flex-wrap items-center gap-2 rounded-b-xl border-t px-5 py-2">
          <span
            aria-atomic="true"
            aria-live="polite"
            className={cn("font-medium", saveStatusTone)}
            role="status"
          >
            {saveStatusText}
          </span>
          {controller.saveError !== null && (
            <span aria-live="assertive" className="text-danger-strong" role="alert">
              自动保存失败：{controller.saveError}
            </span>
          )}
          {controller.saveError !== null && (
            <Button
              aria-label="重试保存"
              onClick={() => {
                void controller.save();
              }}
              size="xs"
              variant="outline"
            >
              重试保存
            </Button>
          )}
        </div>
      </section>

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
          {selectedInputs.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-ink-muted text-2xs">已选 {selectedInputs.length} 个输入口</span>
              <Button
                aria-label={`批量设为必填 ${selectedInputs.length} 个输入口`}
                onClick={() => {
                  controller.setInputsRequired(selectedInputs, true);
                }}
                size="sm"
                variant="outline"
              >
                批量必填
              </Button>
              <Button
                aria-label={`批量设为可选 ${selectedInputs.length} 个输入口`}
                onClick={() => {
                  controller.setInputsRequired(selectedInputs, false);
                }}
                size="sm"
                variant="outline"
              >
                批量可选
              </Button>
              <Button
                aria-label={`批量移除 ${selectedInputs.length} 个输入口`}
                disabled={draft.inputs.length <= selectedInputs.length}
                onClick={() => {
                  controller.removeInputs(selectedInputs);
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
        <ContractImpactPanel configured={configured} draft={draft} usage={usage} />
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
