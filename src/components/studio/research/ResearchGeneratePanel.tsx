"use client";

/**
 * 素材库右栏的「生成面板」（补充词 / 扩展控件 / 尺寸 / 完整提示词 / 模型 / 横评 /
 * 生成按钮），从 `ResearchLibraryView` 抽出来单独成文件 —— 视图主函数超长
 * （文件长度与函数长度硬闸），按职责拆薄（规范 §12.6）。只吃 config 与 controller。
 */
import { Copy } from "lucide-react";

import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { ModelCascadeSelect } from "~/components/workshop/ModelCascadeSelect";
import { SelectChip } from "~/components/ui/select-chip";
import { Textarea } from "~/components/ui/textarea";

import { ResearchSizeControls } from "./ResearchSizeControls";
import type { ResearchLibraryController } from "./hooks/use-research-library";
import type { ResearchPreset } from "./research-preset-types";
import type { ReactNode } from "react";

/** 面板需要的 config 形状（结构化声明，不引视图类型 —— 避免与视图成环，§12.7）。 */
type PanelConfig<P extends ResearchPreset> = {
  allowPromptNote?: boolean;
  emptyHint: string;
  itemLabel: string;
  renderGenerationControls?: (controller: ResearchLibraryController<P>) => ReactNode;
};

export const ResearchGeneratePanel = <P extends ResearchPreset>({
  config,
  controller: c,
}: {
  config: PanelConfig<P>;
  controller: ResearchLibraryController<P>;
}) => {
  return (
    <div className="border-border bg-subtle/40 flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-base font-semibold">
            {c.selectedPresets.length === 0
              ? "未选择"
              : `已选 ${c.selectedPresets.length} 种${config.itemLabel}`}
          </p>
          <p className="text-ink-muted text-xs">
            {c.selectedPresets.map((preset) => preset.name).join(" · ")}
          </p>
          {c.selectedPresets.length === 0 && (
            <p className="text-warning-strong mt-1 text-xs">{config.emptyHint}</p>
          )}
        </div>
        <Button
          disabled={c.prompt === ""}
          onClick={() => {
            c.copy(c.prompt);
          }}
          size="sm"
          variant="outline"
        >
          <Copy className="size-4" data-icon="inline-start" />
          复制提示词
        </Button>
      </div>
      {config.allowPromptNote === true && c.setPromptNote !== undefined ? (
        <FormField label="补充提示词（镜头 / 材质 / 节奏 / 配色）">
          {(a11y) => (
            <Textarea
              {...a11y}
              onChange={(event) => {
                c.setPromptNote?.(event.target.value);
              }}
              placeholder="例如：侧视镜头、橙红余烬、慢速上升、深色背景、透明边缘"
              rows={2}
              value={c.promptNote ?? ""}
            />
          )}
        </FormField>
      ) : null}
      {config.renderGenerationControls?.(c)}
      {/* 尺寸（宽高比 + 分辨率档）：走工坊已有的尺寸参数面，五库共用这一份控件
                （控制器提供 setGenerationParam 时才出现，未接的页保持原样）。 */}
      {c.setGenerationParam !== undefined && (
        <ResearchSizeControls onChange={c.setGenerationParam} params={c.generationParams ?? {}} />
      )}
      <FormField label="完整正向提示词（可直接复制到生图工具；多条逐行排列）">
        {(a11y) => <Textarea {...a11y} readOnly rows={5} value={c.prompt} />}
      </FormField>
      <FormField label="生图模型（只列支持文生图的）" />
      <ModelCascadeSelect
        kind="image"
        modes={["T2I"]}
        onSelectionChange={c.setModelSelection}
        selection={c.modelSelection}
      />
      {/* 多模型横评（维度 C）：勾 2+ 个模型，同一批勾选预设各出一张对比；
                控制器没接横评（如脸库）或候选不足 2 个时不出现。 */}{" "}
      {c.toggleEvalModel !== undefined && (c.evalModelOptions?.length ?? 0) > 1 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-ink-muted text-xs">多模型横评（勾选要对比的模型）</span>
          <div aria-label="横评模型" className="flex flex-wrap gap-1.5" role="group">
            {c.evalModelOptions?.map((item) => (
              <SelectChip
                key={item.value}
                onClick={() => {
                  c.toggleEvalModel?.(item.value);
                }}
                selected={(c.evalModels ?? []).includes(item.value)}
                shape="compact"
              >
                {item.label}
              </SelectChip>
            ))}
          </div>
          {(c.evalModels?.length ?? 0) > 0 && c.selectedPresets.length > 0 ? (
            <Button
              disabled={c.generating}
              onClick={() => {
                void c.generateEval?.();
              }}
              size="sm"
              variant="outline"
            >
              {c.generating
                ? "生成中…"
                : `生成横评（${String(c.evalModels?.length ?? 0)} 模型 × ${String(c.selectedPresets.length)} 预设）`}
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="flex items-center gap-3">
        <Button
          disabled={c.generating || c.selectedPresets.length === 0}
          onClick={() => {
            void c.generate();
          }}
        >
          {c.generating ? "生成中…" : `批量生图（${c.selectedPresets.length}）`}
        </Button>
        {c.notice !== "" && <span className="text-destructive text-xs">{c.notice}</span>}
      </div>
      {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值） */}
      {(c.batchError ?? "") !== "" && (
        <div
          className="border-destructive/25 bg-destructive/8 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
          role="alert"
        >
          <p className="text-destructive min-w-0 flex-1">
            {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值） */}
            批量生成失败：{c.batchError ?? ""}
          </p>
          <Button
            onClick={() => {
              void c.generate();
            }}
            size="xs"
            variant="danger"
          >
            重试
          </Button>
        </div>
      )}
    </div>
  );
};
