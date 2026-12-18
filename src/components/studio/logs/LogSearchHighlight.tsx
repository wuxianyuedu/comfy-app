"use client";

/** 执行日志的关键词命中高亮（与全局日志面板同款 `<mark>` 荧光笔语义）。 */
import type { ReactNode } from "react";

import { normalizeNeedle } from "~/lib/list-filter";

/* 搜索命中 `<mark>` 高亮——琥珀是"荧光笔"的通用视觉语言、不是状态色
 * (warning-strong 会把「搜索到」误读为「警告」)。没有对应的"命中/高亮"
 * 语义 token → §3.6.1 例外块。 */
// p71-allow:start 搜索命中 `<mark>` 高亮——荧光笔装饰色、非状态语义、无匹配 token
export const SEARCH_HIT_CLASS =
  "rounded-sm bg-amber-400/30 px-0.5 text-amber-900 dark:text-amber-100";
// p71-allow:end

/** 把文本按搜索词切成普通片段与 `<mark>` 命中片段；空白搜索原样返回。 */
export const HighlightedLogText = ({ query, text }: { query: string; text: string }) => {
  const needle = normalizeNeedle(query);
  if (!needle) {
    return <>{text}</>;
  }
  const lower = text.toLowerCase();
  const parts: Array<ReactNode> = [];
  let cursor = 0;
  let at = lower.indexOf(needle);
  let key = 0;
  while (at !== -1) {
    if (at > cursor) {
      parts.push(text.slice(cursor, at));
    }
    parts.push(
      <mark className={SEARCH_HIT_CLASS} key={`m${key}`}>
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    cursor = at + needle.length;
    at = lower.indexOf(needle, cursor);
    key += 1;
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return <>{parts}</>;
};
