"use client";
/* Widget 输入区 —— 只有旋钮（每个条目都带一个 widgets_values
 * 槽位）。纯连接端口住在 FlowNodePinRows；本区渲染标量 / 对象输入
 * 及其取值，含 STRING 多行 textarea。 */
import { Handle, Position } from "@xyflow/react";
import { portColor, inferInputType } from "~/lib/comfyui/types";
import { friendlyInputName } from "~/lib/comfyui/node-titles";
import {
  renderWidgetValue,
  valueCellColor,
  sanitizeComboLabel,
} from "../workflow/workflow-utils.ts";
import { IoCheckbox, type IOEditContextValue } from "./IOEditContext";
import { StringTextarea } from "../panels/StringTextarea.tsx";
import { PORT_ROW_TONES, portDotGlow, resolvePortRowTone } from "./flow-focus-endpoints";
import { NODE_PORT_FOCUS_ACTIVE_KEY, readPortFocusRole } from "./hooks/use-related-edges-highlight";
import type { WorkflowNodeData, RawInputMeta } from "../workflow/workflow-types.ts";
import { Hint } from "~/components/ui/hint";

type FlowNodeWidgetRowsProps = {
  data: WorkflowNodeData;
  hasSize: boolean;
  io: IOEditContextValue | null;
  rawMeta: Record<string, RawInputMeta>;
  visibleWidgetEntries: Array<[string, unknown]>;
};

export const FlowNodeWidgetRows = ({
  data,
  io,
  rawMeta,
  visibleWidgetEntries,
  hasSize,
}: FlowNodeWidgetRowsProps) => {
  /* 选中节点时端口行跟着连线一起变（判据与连线同源，见 FlowNodePinRows）：
   *  有连线落到的那一行提亮、端点放大，没有落到的行压暗。级别由
   *  `useRelatedEdgesHighlight` 写在本节点 data 上，行渲染层只读。 */
  const portFocusActive = data[NODE_PORT_FOCUS_ACTIVE_KEY] === true;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col py-0.5">
      {visibleWidgetEntries.map(([k, v], idx) => {
        // 只有当 rawInputs 标它为已连线时，行才带线
        // （少见 —— 主要是兼作默认值的子图包裹输入）。
        const isConn = rawMeta[k]?.isConnection === true;
        // 边界连线：包裹暴露该槽位的哨兵（origin_id -10）。
        const isBoundary = rawMeta[k]?.isBoundary === true || data.boundaryInputs?.has(k) === true;
        // 已连线（含边界连线）的槽位不再显示取值控件 —— 数值由连线传递，本地
        // widgets_values 只是过期的默认值（ISSUE #4548：json_string 有 link 还
        // 显示输入框、width/height 显示 0）。行退化成「标签 + 端点」的连接行。
        const linked = isConn || isBoundary;
        // 类型一律从 JS 类型的标量值推导（连线元组
        // 的 edgeType 路径在顶部针脚区）。
        const inputType = inferInputType(data.classType, k, v);
        const typeCol = portColor(inputType);
        // Display label: 作者写的 label 优先于 ComfyUI zh-CN localized_name ——
        // 与 IO 列表/运行期表单的取法一致（label → localized → name）。
        // localized_name 是通用词（"图像"），排前面会让同节点多个 pin 重名。
        // COMBO 候选串由 sanitizeComboLabel 剥掉；BOOLEAN 描述串（rgthree Settings）保留。
        const meta = rawMeta[k];
        const friendlyLabel =
          sanitizeComboLabel(meta?.label) ||
          sanitizeComboLabel(meta?.localized) ||
          friendlyInputName(k);
        // STRING widget 只有在确实很长 / 多行时才
        // 渲染成堆叠块（标签行 + textarea）；短标量
        //（"auto"、"fp16"）保持紧凑的 22px 行内排布。
        const stringText = typeof v === "string" ? v : "";
        /* 多行只认两件事：服务端按**类型声明**盖的 `multiline`（rawMeta 的
         *  `{"multiline": true}`），以及「值本身很长 / 带换行」这条数据判据 ——
         *  不按字段名猜（叫 prompt 的单行输入不该被升级成 textarea）。 */
        const isStringWidget =
          inputType === "STRING" &&
          (meta?.multiline === true || stringText.length >= 32 || stringText.includes("\n"));

        /* 这一行的观感：widget 行的 Handle id 就是输入名（无前缀）。档位映射收口
         * 在 `PORT_ROW_TONES`（与连接行共用同一张表，避免两处各写一套三元链）。 */
        const tone =
          PORT_ROW_TONES[
            resolvePortRowTone({
              role: readPortFocusRole(data, k),
              hasSelection: portFocusActive,
            })
          ];

        /* STRING 堆叠块只属于「未连线」的行：已连线的行退化成紧凑连接行
         * （标签 + 端点），textarea / 值井都不渲染 —— 数值由连线传递。 */
        const stackedString = isStringWidget && !linked;

        return (
          <div
            className={
              stackedString
                ? "group text-2xs relative flex min-h-0 flex-1 flex-col gap-1.5 py-1.5 pr-2 pl-5"
                : // min-h-5.5 h-auto lets long labels wrap.
                  "group text-2xs relative flex h-auto min-h-5.5 items-center gap-1.5 py-0.5 pr-2 pl-5"
            }
            data-input-key={k}
            data-input-type={inputType}
            // 附加 idx，好让 ComfyUI 的数字槽输入（"1"、"2" …）
            // 不跨行撞车。
            key={`${k}-${idx}`}
            /* 相关行提亮背景、无关行整行压暗（与 FlowNodePinRows 同一张表）。 */
            style={{ background: tone.background, opacity: tone.opacity }}
          >
            {/* 每行都挂一个 target Handle，映射线（对外参数 → 本行）才有锚点：
                React Flow 找不到 handle 会丢弃整条边并打 error#008。未连线的行
                端点保持**完全透明** —— 直接可见的紫点曾经被当成渲染 bug，所以
                这里沿用「没连线就不显示圆点」的观感，只保留连线能力。 */}
            <Handle
              className="size-2.5! rounded-full! border!"
              id={k}
              isConnectable
              position={Position.Left}
              style={{
                left: 5,
                background: typeCol,
                opacity: isConn || isBoundary ? 1 : 0,
                /* 相关行的端点放大 + 光晕增强（无连线的行端点仍完全透明）。 */
                width: tone.dotSize,
                height: tone.dotSize,
                boxShadow:
                  isConn || isBoundary ? portDotGlow(typeCol, tone.dotGlowStrong) : undefined,
                borderColor: isConn || isBoundary ? "var(--color-canvas)" : "transparent",
              }}
              title={`${k} (${inputType})`}
              type="target"
            />

            {stackedString ? (
              /* STRING 堆叠块 —— 顶部是 LABEL + IoCheckbox，textarea
               * 在下方占满剩余竖向空间。 */
              <div className="flex shrink-0 items-center gap-1.5">
                {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据 */}
                {io?.ioEditMode === true && !isConn && !isBoundary && (
                  <IoCheckbox
                    io={io}
                    ioRef={{
                      nodeId: data.nodeId,
                      hostNodeId: data.hostNodeId,
                      name: k,
                      kind: "widget",
                      direction: "input",
                    }}
                  />
                )}
                <Hint label={k}>
                  <span
                    /* nodrag：从文本上按住拖动是「选中文字」，不是拖走节点
                     *（React Flow v12 会把无 nodrag 的 mousedown 当拖拽手势）；
                     * select-text 恢复被画布容器 user-select:none 掉的可选性。 */
                    className="nodrag nopan text-2xs shrink-0 text-left wrap-break-word whitespace-normal select-text"
                    style={{
                      /* 提亮档统一走表里的色；其余行沿用「连线行比普通行重一档」的
                       * 既有口径（`ink-strong` / `ink-subtle`）。 */
                      color:
                        tone.background !== undefined && tone.background !== ""
                          ? tone.labelColor
                          : // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
                            isConn
                            ? "var(--color-ink-strong)"
                            : "var(--color-ink-subtle)",
                      fontWeight: tone.labelWeight,
                    }}
                  >
                    {friendlyLabel}
                  </span>
                </Hint>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {/* 工作流输入必须是**未连线**的 —— 对已连线 /
                 *  边界槽位跳过复选框。 */}
                {io?.ioEditMode === true && !isConn && !isBoundary && (
                  <IoCheckbox
                    io={io}
                    ioRef={{
                      nodeId: data.nodeId,
                      hostNodeId: data.hostNodeId,
                      name: k,
                      kind: "widget",
                      direction: "input",
                    }}
                  />
                )}
                <Hint label={k}>
                  <span
                    /* 同上：参数名可选可复制，拖选不拖节点（nodrag）。 */
                    className="nodrag nopan text-2xs min-w-0 text-left wrap-break-word whitespace-normal select-text"
                    style={{
                      /* 标签固定占 40%：值框（第 2 列）因此共享同一起点 x，
                       * 不随各行标签长短漂移（#4533，与子图 widget 行同款）。 */
                      flex: "0 0 40%",
                      color:
                        tone.background !== undefined && tone.background !== ""
                          ? tone.labelColor
                          : isConn
                            ? "var(--color-ink-strong)"
                            : "var(--color-ink-subtle)",
                      fontWeight: tone.labelWeight,
                    }}
                  >
                    {friendlyLabel}
                  </span>
                </Hint>

                {/* widget 取值渲染成「凹陷井」：深底 + 细描边 + 圆角，铺满
                 *  标签列之后的整格，文本左对齐、超长省略（完整值走 <Hint>）。
                 *  已连线的行不再渲染取值（ISSUE #4548：数值由连线传递，
                 *  本地 widgets_values 只是过期的默认值，显示出来会误导
                 *  「这个 0 是真实值」）；形态与 SubgraphWidgetRow 的值框
                 *  同一套（#4533）。 */}
                {!linked && (
                  <Hint label={String(v)}>
                    <span
                      /* 参数值可选可复制（nodrag 阻断拖拽手势、select-text
                       * 恢复可选性），完整值仍走 <Hint> 悬浮。 */
                      className="nodrag nopan text-2xs bg-canvas-deep border-border-subtle min-w-0 truncate rounded-sm border px-1.5 text-left tabular-nums select-text"
                      style={{
                        flex: "1 1 0",
                        display: "flex",
                        alignItems: "center",
                        minHeight: 18,
                        color: valueCellColor(v, isConn),
                      }}
                    >
                      {renderWidgetValue(v)}
                    </span>
                  </Hint>
                )}
              </div>
            )}
            {/* STRING widget 文本框 —— **堆叠**在 LABEL 行下方。
             * <textarea readOnly> 胜过 <div> + Tailwind 任意类
             *（它们在这个子树里会静默失效）。值为空时回落到
             * 淡淡的（空）占位。 */}
            {stackedString && (
              <div className="flex min-w-0 flex-1 flex-col">
                {stringText.length > 0 ? (
                  <StringTextarea hasSize={hasSize} value={stringText} />
                ) : (
                  <Hint label={stringText}>
                    <div
                      className="border-border-strong bg-canvas-deep text-ink-fainter text-2xs rounded border px-2 py-1.5 leading-snug"
                      style={{ minHeight: 28 }}
                    >
                      （空）
                    </div>
                  </Hint>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
