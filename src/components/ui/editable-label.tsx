"use client";

import React, { useRef, useState } from "react";
import { textHandler } from "~/lib/form-props";

import { Button } from "~/components/ui/button";
import { enterCommit } from "~/components/ui/use-enter-commit";
import { Hint } from "~/components/ui/hint";

export const EditableLabel = ({
  label,
  title,
  onChange,
}: {
  label: string;
  onChange?: ((next: string) => void) | undefined;
  title?: string;
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const inputRef = useRef<HTMLInputElement>(null);
  const editable = typeof onChange === "function";

  /* 渲染期间把外部 label 变化同步进草稿编辑器
   *（React 19 推荐的「prop 变化时调整状态」模式）。 */
  const [prevLabel, setPrevLabel] = useState(label);
  if (label !== prevLabel) {
    setPrevLabel(label);
    setDraft(label);
  }

  React.useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  if (!editable || !editing) {
    return (
      /* 字体与 outputs label 一致 — text-xs font-semibold
       *  text-ink-bright + 'Inter' font-family，与 outputs 的 `text-xs font-semibold
       *  text-ink-bright font-Inter'` 视觉严格对齐，让 inputs 与 outputs 在同一节点内
       *  拥有相同字体权重的 label。 */
      <Hint label={title}>
        <span
          className="group text-ink-bright flex min-w-0 flex-1 items-center gap-1 truncate text-xs font-semibold"
          style={{ fontFamily: "var(--font-sans)" }}
        >
          {editable ? (
            /* 需求：直接点击变量名称即可进入改名，不再依赖 ✎ 小按钮。
             * editable 时整个名称是可交互的文本按钮（点击进入编辑态）。 */
            <Button
              aria-label="点击重命名"
              className="nodrag nopan text-ink-bright hover:text-ink-strong h-auto min-w-0 flex-1 cursor-text justify-start truncate rounded-none px-0 text-left text-xs font-semibold"
              onClick={(event) => {
                event.stopPropagation();
                setDraft(label);
                setEditing(true);
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
              }}
              onMouseDown={(event) => {
                event.stopPropagation();
              }}
              style={{ fontFamily: "var(--font-sans)" }}
              variant="ghost"
            >
              {label}
            </Button>
          ) : (
            <span className="min-w-0 flex-1 truncate">{label}</span>
          )}
        </span>
      </Hint>
    );
  }

  const commit = () => {
    const next = draft.trim();
    /* trim 后的值没变时是空操作 —— 免得
     * 每次 blur 都把 workflowIO 表弄脏。 */
    if (next && next !== label) {
      onChange(next);
    } else {
      setDraft(label);
    }
    setEditing(false);
  };

  return (
    /* 编辑态外层容器保持 flex-1，与展示态一致——行内「必填 / 👁 / 类型徽章」
     * 已由 WidgetInputRow 放到独立右侧收缩区，不再依赖本输入框的宽度去让位。
     * 输入框自身仍为固定 w-32，编辑时只占标签行左侧。 */
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <Hint label={title}>
        <input
          onBlur={commit}
          onChange={textHandler(setDraft)}
          ref={inputRef}
          type="text"
          value={draft}
          {...enterCommit({
            onCommit: commit,
            /* Esc 显式回退原值：编辑态与草稿一起复位，下次点开看到的是当前值
             * 而不是上次输入一半的内容。 */
            onCancel: () => {
              setDraft(label);
              setEditing(false);
            },
          })}
          /* 与展示态字体一致 — text-xs font-semibold
           *  text-ink-bright + 'Inter'，避免编辑切回展示态时出现字重跳变。
           *  其余形态（`border-input` / `rounded-lg` / focus 换边不出 ring/阴影）照
           *  `ui/input.tsx` 的缺省档：此前这里自己写了 `border-violet-400/40`
           *  —— 既写死调色板、又不是全站其余输入框那一档（ISSUE #2031）；
           *  focus 只换 border、不出 ring（docs/DESIGN.md「输入」行签字口径，#3496）。 */
          className="nodrag nopan border-input text-ink-bright focus-visible:border-ring w-32 max-w-full min-w-0 shrink rounded-lg border bg-transparent px-2 py-px text-xs font-semibold outline-none"
          onClick={(event) => {
            event.stopPropagation();
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
          }}
          onMouseDown={(event) => {
            event.stopPropagation();
          }}
          style={{ fontFamily: "var(--font-sans)" }}
        />
      </Hint>
    </span>
  );
};
