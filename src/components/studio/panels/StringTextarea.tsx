"use client";
import React from "react";
import { Textarea } from "~/components/ui/textarea";
import { Hint } from "~/components/ui/hint";

export const StringTextarea = ({
  value,
  mono,
  hasSize,
}: {
  hasSize: boolean;
  mono?: boolean;
  value: string;
}) => {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  React.useLayoutEffect(() => {
    const ta = ref.current;
    if (!ta) {
      return;
    }
    if (!hasSize) {
      // 内容自适应高度：textarea 自己决定高度，以内容封顶。
      // 不设 96px 上限：多行提示词必须完整
      // 可见，而不是被裁在行的另一半之后。
      // 先置 `auto`，好让浏览器能在取值变化后算出新的
      // scrollHeight。
      ta.style.height = "auto";
      ta.style.height = `${ta.scrollHeight}px`;
    }
    // hasSize：高度归 flex 链所有（父级的 `flex-1` +
    // `min-h-0`）；不动 textarea 的内联样式，让 CSS 胜出。
  }, [value, hasSize]);
  return (
    <Hint label={value}>
      <Textarea
        /* nodrag：按住拖动是选择文字而不是拖走节点；select-text 恢复
         *  画布容器 user-select:none 掉的可选性 —— 只读多行提示词
         *  是「复制参数值」的最高频落点。 */
        className={`nodrag nopan border-border-strong bg-canvas-deep text-ink-bright field-sizing-normal text-2xs block w-full resize-none rounded border px-2 py-1.5 leading-snug select-text focus-visible:ring-0 dark:bg-canvas-deep${
          mono === true ? " font-mono" : ""
        }`}
        onFocus={(event) => {
          event.currentTarget.blur();
        }}
        readOnly
        ref={ref}
        rows={1}
        style={{
          /* `width: 100%` 占住行内 flexbox 给我们的每个像素；`flex: 1 1 0` 在 hasSize 路径上接入行的
           *  flex 链，让 textarea 填满 STRING 行剩余的竖向空间。此前有 `maxHeight: 96`，已移除 —— 它会把 12 行
           *  提示词裁在行的另一半，正是用户报的「内容不可自适应高度，不铺满可用空间」。`minWidth: 0` 覆盖默认的
           *  `min-width: auto`，让极宽的提示词在交叉轴上省略而不是把标签顶出屏幕（标签已单独占一行，保留作防御）。
           *  `overflowY: "auto"` 让多余内容可滚动。
           *  `minHeight: 28` 是 flex 链上的**下限**（与「（空）」占位框同高）：节点高度来自 ComfyUI
           *  保存的 `size`，同一节点堆了多个 STRING 行时 `flex: 1 1 0` 按 basis 0 均分，某一行会被压到
           *  只剩一条缝、内容完全看不见（ISSUE #4548 StringReplace 的「查找」）；有下限后最差也是
           *  「一行高 + 内部滚动」。 */
          width: "100%",
          flex: "1 1 0",
          minHeight: 28,
          minWidth: 0,
          overflowY: "auto",
        }}
        value={value}
      />
    </Hint>
  );
};
