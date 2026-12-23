"use client";

/* ScriptMarkdownEditor 的撤销历史与选区读取：外部内容归一化、历史栈推进/回退与当前选区。
 * 文本内容仍由父组件受控，emitChange 负责把编辑器最近一次发出的内容回写给父级。 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { normalizeMarkdown } from "../script-markdown-utils";

type HistoryFrame = {
  selectionEnd: number;
  selectionStart: number;
  value: string;
};

export type ScriptMarkdownSelection = { end: number; start: number; text: string };

const MAX_HISTORY = 50;

export function useScriptMarkdownEditorHistory({
  value,
  onChange,
  textareaRef,
}: {
  onChange: (value: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
}) {
  const [history, setHistory] = useState<Array<HistoryFrame>>([
    { value, selectionStart: value.length, selectionEnd: value.length },
  ]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const historyLockRef = useRef(false);
  // 记录编辑器最近一次自己发出的内容，用于区分「外部赋值（导入/回填）」与「内部编辑」。
  const lastEmittedRef = useRef<string | null>(null);
  // 归一化后的新历史基线：effect 中不直接 setState，延迟到下一次 pushHistory 时替换历史基帧。
  const pendingHistoryBaseRef = useRef<string | null>(null);

  const emitChange = useCallback(
    (nextValue: string) => {
      lastEmittedRef.current = nextValue;
      onChange(nextValue);
    },
    [onChange],
  );

  // 外部内容入口：导入/回填的 markdown 先归一化再进入编辑器（折叠异常空行、
  // 去行尾空白等，见 normalizeMarkdown）。编辑器内部编辑不经此路径，避免干扰
  // 用户输入（如行尾补空格）。lastEmittedRef 相等说明是编辑器自己发出的内容。
  useEffect(() => {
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

  const pushHistory = useCallback(
    (nextValue: string, start: number, end: number) => {
      if (historyLockRef.current) {
        return;
      }
      const pendingBase = pendingHistoryBaseRef.current;
      if (pendingBase !== null) {
        // 外部内容刚被归一化：用归一化文本替换撤销历史基帧，避免 Ctrl+Z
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
    },
    [historyIndex],
  );

  const restoreHistory = useCallback(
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
    [history, historyIndex, emitChange, textareaRef],
  );

  function getSelection(): ScriptMarkdownSelection {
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

  return { emitChange, getSelection, pushHistory, restoreHistory };
}
