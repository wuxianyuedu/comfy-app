"use client";

/* ScriptMarkdownEditor 的编辑动作：选区替换、包裹、行首前缀、列表、表格 / 链接 / 图片插入，
 * 以及目录跳转。只做文本变换与光标落位，内容回写经 emitChange、历史经 pushHistory。 */
import type { RefObject } from "react";
import { getLineEnd, getLineStart } from "../script-markdown-utils";
import { centerLineScrollTop, readLineHeight } from "~/lib/dom-rect";
import type { ScriptMarkdownSelection } from "./use-script-markdown-editor-history";

export function useScriptMarkdownEditorCommands({
  value,
  emitChange,
  pushHistory,
  getSelection,
  textareaRef,
  setShowPreview,
}: {
  emitChange: (nextValue: string) => void;
  getSelection: () => ScriptMarkdownSelection;
  pushHistory: (nextValue: string, start: number, end: number) => void;
  setShowPreview: (show: boolean) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
}) {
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
    // 预览态下点击目录：先切回编辑态，再定位到对应行。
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

  return {
    insertAtLineStart,
    insertImage,
    insertLink,
    insertList,
    insertTable,
    jumpToLine,
    wrapSelection,
  };
}
