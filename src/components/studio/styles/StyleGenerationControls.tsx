"use client";

/**
 * 画风库右栏的「生成面板」区（尺寸 → 模型 → 提示词预览 → 生成按钮），从 `StyleLibrary`
 * 抽出来单独成文件：一是让五库共用的 `ResearchSizeControls` 接进来，二是把原本超长的
 * 视图按职责拆薄（规范 §12.6 的文件长度约束）。只吃 controller，渲染结构与抽出前一致。
 */
import { Copy } from "lucide-react";

import { ResearchSizeControls } from "~/components/studio/research/ResearchSizeControls";
import { Button } from "~/components/ui/button";
import { FormField } from "~/components/ui/form-field";
import { ModelCascadeSelect } from "~/components/workshop/ModelCascadeSelect";

import type { useStyleLibrary } from "./hooks/use-style-library";

export const StyleGenerationControls = ({
  c,
  count,
}: {
  /** 画风库 controller（`useStyleLibrary` 的返回值）。 */
  c: ReturnType<typeof useStyleLibrary>;
  /** 已勾选画风数（为 0 时禁用生成）。 */
  count: number;
}) => {
  return (
    <>
      {/* 尺寸（宽高比 + 分辨率档）：与服饰 / 装饰 / 特效 / 脸库共用同一份控件
          （`ResearchSizeControls`），走工坊已有的尺寸参数面。 */}
      <ResearchSizeControls onChange={c.setGenerationParam} params={c.generationParams} />
      {/* 级联选择器自带「选择模型」的 aria-label，这里只借 FormField 的标签行。 */}
      <FormField label="生图模型（只列支持文生图的）" />
      <ModelCascadeSelect
        kind="image"
        modes={["T2I"]}
        onSelectionChange={c.setModelSelection}
        selection={c.modelSelection}
      />
      {c.preview !== "" && (
        <div className="bg-muted/50 flex items-start justify-between gap-2 rounded-lg px-3 py-2">
          {/* 这一屏的主角是拼好的提示词（随后套进每个画风），按正文级给档，
              不再比上面可编辑的输入框还轻。 */}
          <p className="text-ink-strong text-sm leading-relaxed">拼好的基础提示词：{c.preview}</p>
          <Button
            disabled={c.preview === ""}
            onClick={() => {
              c.copyPreview(c.preview);
            }}
            size="sm"
            variant="outline"
          >
            <Copy className="size-4" data-icon="inline-start" />
            复制提示词
          </Button>
        </div>
      )}
      {c.copyFeedback !== "" && <p className="text-ink-soft text-xs">{c.copyFeedback}</p>}
      <div className="flex items-center gap-3">
        <Button
          disabled={c.generating || count === 0}
          onClick={() => {
            void c.generate();
          }}
        >
          {c.generating ? "生成中…" : "生成画风对比"}
        </Button>
        {c.notice !== "" && <span className="text-destructive text-xs">{c.notice}</span>}
      </div>
    </>
  );
};
