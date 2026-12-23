"use client";

import React from "react";
import { X, FileText } from "lucide-react";
import { buildOutline } from "./script-markdown-utils";
import { useMarkdownHtml } from "~/components/workshop/hooks/use-markdown-html";
import { EditorToolbar, OutlineSidebar, EditorBody } from "./ScriptMarkdownEditor.parts";
import { FullScreenLayer } from "~/components/studio/fullscreen/FullScreenLayer";
import { Button } from "~/components/ui/button";
import { zClass } from "~/lib/shell/overlay-z";
import { useHotkey } from "~/components/ui/use-hotkey";
import { useScriptMarkdownEditorHistory } from "./hooks/use-script-markdown-editor-history";
import { useScriptMarkdownEditorCommands } from "./hooks/use-script-markdown-editor-commands";

type ScriptMarkdownEditorProps = {
  onCancel?: () => void;
  onChange: (value: string) => void;
  onSave?: () => void;
  title?: string;
  value: string;
};

export const ScriptMarkdownEditor = ({
  title = "编辑剧本",
  value,
  onChange,
  onSave,
  onCancel,
}: ScriptMarkdownEditorProps) => {
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const [showPreview, setShowPreview] = React.useState(false);
  const selectionRef = React.useRef({ start: value.length, end: value.length });

  const { emitChange, getSelection, pushHistory, restoreHistory } = useScriptMarkdownEditorHistory({
    value,
    onChange,
    textareaRef,
  });
  const {
    insertAtLineStart,
    insertImage,
    insertLink,
    insertList,
    insertTable,
    jumpToLine,
    wrapSelection,
  } = useScriptMarkdownEditorCommands({
    value,
    emitChange,
    pushHistory,
    getSelection,
    textareaRef,
    setShowPreview,
  });

  const outline = React.useMemo(() => buildOutline(value), [value]);
  /* 预览走按需渲染地基：marked + dompurify 不再进编辑器静态图，预览首开才动态加载。
   * `showPreview` 同时是计算闸——关闭时给空串（hook 对空串早退，不加载渲染器），
   * 与「关预览不做全量解析」语义等价。 */
  const previewHtml = useMarkdownHtml(showPreview ? value : "");
  /* 页脚统计：渲染期表达式收敛进 memo——value 没变的那批重渲染
   * （开关预览 / 撤销栈变化 / 父组件同值重渲染）不再全量扫描两遍字符串。 */
  const footerStats = React.useMemo(() => {
    return {
      chars: value.trim().length,
      lines: value.split("\n").filter((line) => line.trim()).length,
    };
  }, [value]);

  /* ⌘/Ctrl+S 保存、⌘/Ctrl+Z 撤销（Shift 变重做）。
   * `filterInput: false` 是**刻意**的：本组件主体就是 `<textarea>`，默认的
   *「焦点在输入框里就跳过」会把这两个快捷键全部挡死（用户正是在输入框里按 ⌘S）。 */
  const saveHotkey = React.useCallback(() => onSave?.(), [onSave]);
  useHotkey({ key: "s", mod: true }, saveHotkey, {
    filterInput: false,
    target: document,
  });
  const undoHotkey = React.useCallback(() => {
    restoreHistory(1);
  }, [restoreHistory]);
  const redoHotkey = React.useCallback(() => {
    restoreHistory(-1);
  }, [restoreHistory]);
  useHotkey({ key: "z", mod: true }, undoHotkey, {
    filterInput: false,
    target: document,
  });
  useHotkey({ key: "z", mod: true, shift: true }, redoHotkey, {
    filterInput: false,
    target: document,
  });

  return (
    /* 全屏编辑弹层：底部 padding-bottom 6(24px) 为全局常驻的 BrowserStatusBar
       (fixed bottom-0 z-[100] h-6) 让位，避免底部「取消/保存」按钮被它盖住。 */
    <FullScreenLayer className="bg-canvas flex flex-col pb-6" zClass={zClass("modal")}>
      {/* Header */}
      <header className="border-border flex h-14 items-center justify-between border-b px-5">
        <div className="flex items-center gap-3">
          <span className="bg-primary/15 text-primary-strong grid size-8 place-items-center rounded-lg">
            <FileText size={16} />
          </span>
          <h2 className="text-ink-bright u-title">{title}</h2>
        </div>
        <Button
          aria-label="关闭"
          className="text-ink-muted hover:bg-subtle hover:text-ink-bright rounded-lg"
          onClick={onCancel}
          size="icon"
          variant="ghost"
        >
          <X data-icon="inline-start" size={18} />
        </Button>
      </header>

      {/* Toolbar */}
      <EditorToolbar
        insertAtLineStart={insertAtLineStart}
        insertImage={insertImage}
        insertLink={insertLink}
        insertList={insertList}
        insertTable={insertTable}
        onTogglePreview={() => {
          setShowPreview((prev) => !prev);
        }}
        restoreHistory={restoreHistory}
        showPreview={showPreview}
        wrapSelection={wrapSelection}
      />

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {/* Outline sidebar */}
        <OutlineSidebar onJump={jumpToLine} outline={outline} />

        {/* Editor area：单列布局 —— 编辑态直接显示 markdown 源（全宽），
            右上「预览」按钮按需切换到整区渲染视图，再点返回编辑。 */}
        <EditorBody
          emitChange={emitChange}
          getSelection={getSelection}
          onChange={(next, start, end) => {
            emitChange(next);
            selectionRef.current = { start, end };
            pushHistory(next, start, end);
          }}
          previewHtml={previewHtml}
          pushHistory={pushHistory}
          showPreview={showPreview}
          textareaRef={textareaRef}
          value={value}
        />
      </div>

      {/* Footer */}
      <footer className="border-border bg-panel flex h-16 items-center justify-end gap-3 border-t pr-6 pl-6">
        <span className="text-ink-fainter mr-auto text-xs">
          {footerStats.lines} 行 · {footerStats.chars} 字符
        </span>
        <Button
          className="border-border text-ink-strong hover:bg-subtle h-auto rounded-lg px-5 py-2"
          onClick={onCancel}
          size="xs"
          variant="outline"
        >
          取消
        </Button>
        <Button
          className="h-auto rounded-lg px-5 py-2"
          onClick={onSave}
          size="xs"
          variant="primary-solid"
        >
          保存
        </Button>
      </footer>
    </FullScreenLayer>
  );
};
