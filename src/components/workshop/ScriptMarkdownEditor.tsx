"use client";

import React from "react";
import { X, FileText } from "lucide-react";
import { normalizeMarkdown, buildOutline, getLineStart, getLineEnd } from "./script-markdown-utils";
import { useMarkdownHtml } from "~/components/workshop/hooks/use-markdown-html";
import { EditorToolbar, OutlineSidebar, EditorBody } from "./ScriptMarkdownEditor.parts";
import { FullScreenLayer } from "~/components/studio/fullscreen/FullScreenLayer";
import { Button } from "~/components/ui/button";
import { zClass } from "~/lib/shell/overlay-z";
import { centerLineScrollTop, readLineHeight } from "~/lib/dom-rect";
import { useHotkey } from "~/components/ui/use-hotkey";

type ScriptMarkdownEditorProps = {
  onCancel?: () => void;
  onChange: (value: string) => void;
  onSave?: () => void;
  title?: string;
  value: string;
};

type HistoryFrame = {
  selectionEnd: number;
  selectionStart: number;
  value: string;
};

const MAX_HISTORY = 50;

export function ScriptMarkdownEditor({
  title = "编辑剧本",
  value,
  onChange,
  onSave,
  onCancel,
}: ScriptMarkdownEditorProps) {
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const [showPreview, setShowPreview] = React.useState(false);
  const [history, setHistory] = React.useState<Array<HistoryFrame>>([
    { value, selectionStart: value.length, selectionEnd: value.length },
  ]);
  const [historyIndex, setHistoryIndex] = React.useState(0);
  const historyLockRef = React.useRef(false);
  const selectionRef = React.useRef({ start: value.length, end: value.length });
  // 记录编辑器最近一次自己发出的内容,用于区分「外部赋值(导入/回填)」与「内部编辑」。
  const lastEmittedRef = React.useRef<string | null>(null);
  // 归一化后的新历史基线:effect 中不直接 setState(react-hooks/set-state-in-effect),
  // 延迟到下一次 pushHistory(事件处理器)时替换历史基帧。
  const pendingHistoryBaseRef = React.useRef<string | null>(null);

  const emitChange = React.useCallback(
    (nextValue: string) => {
      lastEmittedRef.current = nextValue;
      onChange(nextValue);
    },
    [onChange],
  );

  // 外部内容入口:导入/回填的 markdown 先归一化再进入编辑器(折叠异常空行、
  // 去行尾空白等,见 normalizeMarkdown)。编辑器内部编辑不经此路径,避免干扰
  // 用户输入(如行尾补空格)。lastEmittedRef 相等说明是编辑器自己发出的内容。
  React.useEffect(() => {
    if (value === lastEmittedRef.current) {
      return;
    }
    const normalized = normalizeMarkdown(value);
    lastEmittedRef.current = normalized;
    if (normalized === value) {
      return;
    }
    pendingHistoryBaseRef.current = normalized;
    emitChange(normalized);
  }, [value, emitChange]);

  const outline = React.useMemo(() => buildOutline(value), [value]);
  /* 预览走按需渲染地基（ISSUE #4384）：marked + dompurify 不再进编辑器静态图，
   * 预览首开才动态加载。`showPreview` 同时是计算闸——关闭时给空串（hook 对空串
   * 早退，不加载渲染器），与 #4341 的「关预览不做全量解析」语义等价。 */
  const previewHtml = useMarkdownHtml(showPreview ? value : "");
  /* 页脚统计（#4341）：渲染期表达式收敛进 memo——value 没变的那批重渲染
   * （开关预览 / 撤销栈变化 / 父组件同值重渲染）不再全量扫描两遍字符串。 */
  const footerStats = React.useMemo(() => {
    return {
      chars: value.trim().length,
      lines: value.split("\n").filter((line) => line.trim()).length,
    };
  }, [value]);

  function pushHistory(nextValue: string, start: number, end: number) {
    if (historyLockRef.current) {
      return;
    }
    const pendingBase = pendingHistoryBaseRef.current;
    if (pendingBase !== null) {
      // 外部内容刚被归一化:用归一化文本替换撤销历史基帧,避免 Ctrl+Z
      // 退回归一化前带异常空行的原始内容。
      pendingHistoryBaseRef.current = null;
      setHistory([
        {
          value: pendingBase,
          selectionStart: pendingBase.length,
          selectionEnd: pendingBase.length,
        },
        { value: nextValue, selectionStart: start, selectionEnd: end },
      ]);
      setHistoryIndex(1);
      return;
    }
    setHistory((prev) => {
      const sliced = prev.slice(0, historyIndex + 1);
      const next = [...sliced, { value: nextValue, selectionStart: start, selectionEnd: end }];
      if (next.length > MAX_HISTORY) {
        next.shift();
      }
      return next;
    });
    setHistoryIndex((idx) => Math.min(idx + 1, MAX_HISTORY - 1));
  }

  const restoreHistory = React.useCallback(
    (delta: number) => {
      const nextIndex = historyIndex + delta;
      if (nextIndex < 0 || nextIndex >= history.length) {
        return;
      }
      const frame = history[nextIndex];
      if (!frame) {
        return;
      }
      historyLockRef.current = true;
      emitChange(frame.value);
      setHistoryIndex(nextIndex);
      setTimeout(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(frame.selectionStart, frame.selectionEnd);
        }
        historyLockRef.current = false;
      }, 0);
    },
    [history, historyIndex, emitChange],
  );

  function getSelection(): { end: number; start: number; text: string } {
    const el = textareaRef.current;
    if (!el) {
      return { start: value.length, end: value.length, text: "" };
    }
    return {
      start: el.selectionStart,
      end: el.selectionEnd,
      text: value.slice(el.selectionStart, el.selectionEnd),
    };
  }

  function replaceSelection(replacement: string, cursorOffset?: number, selectionLength?: number) {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    const { start, end } = getSelection();
    const nextValue = value.slice(0, start) + replacement + value.slice(end);
    const nextStart = start + (cursorOffset ?? replacement.length);
    const nextEnd = selectionLength === undefined ? nextStart : nextStart + selectionLength;
    emitChange(nextValue);
    pushHistory(nextValue, nextStart, nextEnd);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(nextStart, nextEnd);
    }, 0);
  }

  function wrapSelection(before: string, after: string, placeholder = "文本") {
    const { text } = getSelection();
    const wrapped = text || placeholder;
    replaceSelection(`${before}${wrapped}${after}`, before.length, wrapped.length);
  }

  function insertAtLineStart(prefix: string) {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    const { start, end } = getSelection();
    const lineStart = getLineStart(value, start);
    const lineEnd = getLineEnd(value, end);
    const selectedLines = value.slice(lineStart, lineEnd);
    const lines = selectedLines.split("\n");
    const transformed = lines
      .map((line) => {
        const trimmed = line.trimStart();
        const existing = /^#{1,3}\s/.test(trimmed);
        if (prefix.startsWith("#")) {
          if (existing) {
            return `${prefix} ${trimmed.replace(/^#{1,3}\s*/, "")}`;
          }
          return `${prefix} ${trimmed}`;
        }
        return `${prefix} ${trimmed}`;
      })
      .join("\n");
    const nextValue = value.slice(0, lineStart) + transformed + value.slice(lineEnd);
    const nextStart = lineStart;
    const nextEnd = lineStart + transformed.length;
    emitChange(nextValue);
    pushHistory(nextValue, nextStart, nextEnd);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(nextStart, nextEnd);
    }, 0);
  }

  function insertList(ordered: boolean) {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    const { start, end } = getSelection();
    const lineStart = getLineStart(value, start);
    const lineEnd = getLineEnd(value, end);
    const selectedLines = value.slice(lineStart, lineEnd);
    const lines = selectedLines.split("\n");
    const transformed = lines
      .map((line, index) => {
        const marker = ordered ? `${index + 1}.` : "-";
        return `${marker} ${line.replace(/^(?:\d+\.|-)\s+/, "")}`;
      })
      .join("\n");
    const nextValue = value.slice(0, lineStart) + transformed + value.slice(lineEnd);
    emitChange(nextValue);
    pushHistory(nextValue, lineStart, lineStart + transformed.length);
    setTimeout(() => {
      el.focus();
      el.setSelectionRange(lineStart, lineStart + transformed.length);
    }, 0);
  }

  function insertTable() {
    const sample = "| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |";
    replaceSelection(`\n${sample}\n`, 1, sample.length);
  }

  function insertLink() {
    wrapSelection("[", "](https://example.com)", "链接文本");
  }

  function insertImage() {
    wrapSelection("![", "](https://example.com/image.png)", "图片描述");
  }

  function jumpToLine(line: number) {
    // 预览态下点击目录:先切回编辑态,再定位到对应行。
    setShowPreview(false);
    const lines = value.split("\n");
    let position = 0;
    for (const text of lines.slice(0, line)) {
      position += text.length + 1;
    }
    emitChange(value); // ensure focus sync
    setTimeout(() => {
      const el = textareaRef.current;
      if (!el) {
        return;
      }
      el.focus();
      el.setSelectionRange(position, position);
      /* 行高估算与居中滚动收在 `~/lib/dom-rect`（规范 16 §16.2.4.41）：
       * 此前是就地写的 `el.scrollHeight / lines.length` —— 行数为 0 时给出
       * `Infinity`，会把 `scrollTo({ top: Infinity })` 交给浏览器。 */
      const lineHeight = readLineHeight(el, lines.length);
      if (lineHeight === null) {
        return;
      }
      el.scrollTo({
        top: centerLineScrollTop(line, lineHeight, el.clientHeight),
        behavior: "smooth",
      });
    }, 0);
  }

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
    /* 全屏编辑弹层:底部 padding-bottom 6(24px) 为全局常驻的 BrowserStatusBar
       (fixed bottom-0 z-[100] h-6) 让位,避免底部「取消/保存」按钮被它盖住(ISSUE #35)。 */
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

        {/* Editor area:单列布局 —— 编辑态直接显示 markdown 源(全宽),
            右上「预览」按钮按需切换到整区渲染视图,再点返回编辑。 */}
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
      {/* 右侧 pr-20(80px) 为右下角「创作指挥 Agent」悬浮球(right-24 + size-10 = 占右缘 64px)让位并留 16px 呼吸，
          避免「保存」主按钮被它盖住(ISSUE #6285，与上方 #35 为状态栏让位同源；80px 角色登记见 .visual-rhythm.json)。 */}
      <footer className="border-border bg-panel flex h-16 items-center justify-end gap-3 border-t pr-20 pl-6">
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
}
