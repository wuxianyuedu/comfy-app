"use client";
/* 子图封装节点的非 STRING widget 行：标签 | 值框两格行，行跨满两列并借用父 grid 的列轨道（subgrid）；
 * 标签列宽 = 最长参数名，值框起点逐行一致。
 * 值格按类型分支：IMAGE/MASK/IMAGEUPLOAD → 缩略图；COMBO → 只读 SelectMenu；其余 → 凹陷井文本。 */
import { Handle, Position } from "@xyflow/react";
import { portColor } from "~/lib/comfyui/types";
import { SelectMenu } from "~/components/ui/select-menu";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { mediaPreviewUrl } from "~/lib/media/media-url";
import { renderSubgraphWidgetValue, valueCellColor } from "../workflow/workflow-utils";
import { IoCheckbox, type IOEditContextValue } from "./IOEditContext";
import type { RawInputMeta } from "../workflow/workflow-types";
import { Hint } from "~/components/ui/hint";

type SubgraphWidgetRowProps = {
  hostNodeId?: string | undefined;
  inp: RawInputMeta;
  io: IOEditContextValue | null;
  label: string;
  nodeId: string;
};

export const SubgraphWidgetRow = ({
  inp,
  label,
  io,
  nodeId,
  hostNodeId,
}: SubgraphWidgetRowProps) => {
  const v: unknown = inp.widgetValue;
  /* COMBO 输入额外携带自己的候选清单（由导入管线盖章；
   *  不属于共享的 RawInputMeta 契约）—— 运行时按键存在性读取。 */
  const comboOptions: unknown = "comboOptions" in inp ? inp.comboOptions : undefined;
  const hasComboOptions = Array.isArray(comboOptions) && comboOptions.length > 0;
  const comboOptionStrings: Array<string> = Array.isArray(comboOptions)
    ? comboOptions.filter((option): option is string => typeof option === "string")
    : [];
  const isConn = inp.isConnection === true || inp.isBoundary === true;
  /* 图片类 widget（IMAGE / MASK / IMAGEUPLOAD）：画布上也要把选中的图
   *  显示出来 —— 此前这类 widget 只渲染成纯文本值（甚至因为值是 ComfyUI
   *  的 `{filename,subfolder,type}` 对象 / 数组而显示成 `[object Object]`），
   *  于是「封装节点选完图在界面上完全看不到」（实测反馈）。这里按类型
   *  切到缩略图；`mediaPreviewUrl` 同时吃字符串与这两种对象 / 数组形态。 */
  const isImageType = ["IMAGE", "MASK", "IMAGEUPLOAD"].includes(inp.type);
  const previewUrl = isImageType ? mediaPreviewUrl(v) : null;
  const typeCol = portColor(inp.type);
  return (
    <div
      className="group text-2xs relative grid min-h-5.5 py-0.5 pr-2 pl-5"
      data-sub-widget-name={inp.name}
      data-sub-widget-value={String(v)}
      style={{
        gridColumn: "1 / -1",
        gridTemplateColumns: "subgrid",
        alignItems: "center",
      }}
    >
      {isConn && (
        <Handle
          className="border-port-surface! size-2.5! rounded-full! border!"
          id={inp.name}
          isConnectable={false}
          position={Position.Left}
          style={{
            left: 5,
            background: typeCol,
            boxShadow: `0 0 6px ${typeCol}AA, inset 0 0 0 1px var(--color-port-surface)`,
          }}
          title={`${label} (${inp.type})`}
          type="target"
        />
      )}
      {/* 标签格（第 1 列）：IO 复选框 + 标签。列宽由父 grid 的
       *  `max-content` 轨道按**所有行里最长的参数名**统一裁决，
       *  值框因此共享同一起点 x。 */}
      <div className="flex min-w-0 items-center gap-1.5">
        {io?.ioEditMode === true && !isConn && (
          <IoCheckbox
            io={io}
            ioRef={{
              nodeId: String(nodeId),
              hostNodeId,
              name: inp.name,
              kind: "widget",
              direction: "input",
            }}
          />
        )}
        <Hint label={label}>
          <span
            /* 去掉 `truncate`：让长的封装 widget 标签换成多行
             *  而不是被裁掉；完整文本仍可从原生 `title` 看到。 */
            className="nodrag nopan text-2xs min-w-0 text-left wrap-break-word whitespace-normal select-text"
            style={{
              color: isConn ? "var(--color-ink-strong)" : "var(--color-ink-subtle)",
            }}
          >
            {label}
          </span>
        </Hint>
      </div>
      {/* 已连线的槽位不渲染值格：连线传入的值在运行期会覆盖封装内部默认值，
       *  再把默认值摆出来就是展示一个**不会生效**的数值（ISSUE #5051，
       *  与新版 ComfyUI「widget 转输入后隐藏控件」的观感一致）。
       *  未连线槽位照旧显示数值。三种值形态（缩略图 / COMBO 下拉 / 文本井）
       *  一并隐藏。 */}
      {!isConn &&
        (isImageType ? (
          /* 图片类 widget 在画布上直接渲染缩略图（否则只显示成文本值，
           *  且 ComfyUI 把 IMAGE 输入存成 `{filename,subfolder,type}`
           *  对象 / 数组时还会显示成 `[object Object]`）—— 封装节点选完图
           *  「在界面上完全看不到」（实测反馈）。`src` 为 null 时
           *  MediaThumbnail 按 fallback 不渲染任何东西，与「未选图」一致。 */
          <MediaThumbnail
            alt={label}
            className="border-border-strong bg-canvas-deep mt-0.5 max-h-24 w-full rounded-[5px] border object-contain"
            fallback="none"
            src={previewUrl}
          />
        ) : inp.type === "COMBO" && hasComboOptions ? (
          /* 工作流画布上的 COMBO widget 渲染成只读的
           *  SelectMenu —— 它把当前选中的模型显示成下拉外壳，但
           *  在这里保持禁用（编辑发生在会落盘取值的项目
           *  画布表单里）。这个节点是忠实的只读预览，不是编辑器。
           *  触发器铺满第 2 列（`fullWidth`），与值框同一坐标。 */
          <SelectMenu
            className="text-2xs! h-5.5! min-w-0 py-0!"
            disabled
            fullWidth
            onChange={() => undefined}
            options={comboOptionStrings}
            popoverMinWidth={220}
            value={typeof v === "string" ? v : ""}
          />
        ) : (
          <Hint label={String(v)}>
            <span
              className="nodrag nopan text-2xs min-w-0 truncate rounded-[5px] px-1.5 text-left tabular-nums select-text"
              style={{
                /* 值框：ComfyUI widget 槽同款「凹陷井」—— 深底 +
                 *  细描边。宽度 = 第 2 列整格（最小 64px，随节点
                 *  余宽伸展），文本左对齐，超长省略（只缩略文字，
                 *  节点宽度仍由用户控制）。颜色按「有没有连线」
                 *  取两档（见 `valueCellColor`）。 */
                display: "flex",
                alignItems: "center",
                minHeight: 18,
                background: "var(--color-canvas-deep)",
                border: "1px solid var(--color-border-subtle)",
                color: valueCellColor(v, isConn),
              }}
            >
              {renderSubgraphWidgetValue(v)}
            </span>
          </Hint>
        ))}
    </div>
  );
};
