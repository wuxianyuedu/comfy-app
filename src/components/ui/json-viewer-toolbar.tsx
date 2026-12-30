"use client";

/** JsonViewer 的顶栏 + 搜索条：复制按钮、搜索输入、命中计数与上/下/清空动作。 */

import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { textHandler } from "~/lib/form-props";
import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { copyFailureText } from "~/components/ui/use-copy-feedback";
import { Icon } from "~/components/ui/icon";

type JsonViewerToolbarProps = {
  copied: boolean;
  copyFailed: boolean;
  hitCount: number;
  hitIndex: number;
  onClear: () => void;
  onCopy: () => void;
  onNextHit: (dir: 1 | -1) => void;
  onQueryChange: (value: string) => void;
  onSearchKey: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  query: string;
  searchRef: RefObject<HTMLInputElement | null>;
  title: string;
};

export const JsonViewerToolbar = (props: JsonViewerToolbarProps) => {
  const {
    copied,
    copyFailed,
    hitCount,
    hitIndex,
    onClear,
    onCopy,
    onNextHit,
    onQueryChange,
    onSearchKey,
    query,
    searchRef,
    title,
  } = props;
  return (
    <>
      {/* Toolbar */}
      <div className="border-border bg-panel flex items-center gap-2 border-b px-3 py-2 text-xs">
        <span className="text-ink-bright font-medium">{title}</span>
        <span className="flex-1" />
        <Hint label={copyFailed ? copyFailureText() : "把当前 JSON 复制到剪贴板"}>
          <Button
            className="text-ink-muted hover:bg-subtle hover:text-ink-bright bg-transparent"
            onClick={onCopy}
            size="xs"
            variant="outline"
          >
            {copyFailed ? "复制失败" : copied ? "已复制" : "复制"}
          </Button>
        </Hint>
      </div>

      {/* 搜索条 */}
      <div className="border-border-subtle flex items-center gap-2 border-b px-3 py-2 text-xs">
        <Icon className="text-ink-fainter shrink-0" name="search" size={14} />
        <input
          aria-label="在 JSON 里搜索"
          className="border-border bg-canvas-deep text-ink-bright placeholder:text-ink-fainter focus:border-primary-400/60 flex-1 rounded border px-2 py-0.5 font-mono outline-none"
          onChange={textHandler(onQueryChange)}
          onKeyDown={onSearchKey}
          placeholder="搜索 key / string / number / bool / null…（⌘F / Ctrl+F）"
          ref={searchRef}
          type="text"
          value={query}
        />
        {query && (
          <span className="text-ink-muted font-mono">
            {hitCount === 0 ? "0 / 0" : `${hitIndex + 1} / ${hitCount}`}
          </span>
        )}
        {query && (
          <>
            <Hint accessibleName label="上一个 (Shift+Enter)">
              <Button
                aria-label="上一个"
                className="text-ink-muted hover:bg-subtle border-border bg-transparent"
                disabled={hitCount === 0}
                onClick={() => {
                  onNextHit(-1);
                }}
                size="icon-xs"
                variant="outline"
              >
                <Icon
                  className="text-ink-muted"
                  data-icon="inline-start"
                  name="chevronup"
                  size={14}
                />
              </Button>
            </Hint>
            <Hint accessibleName label="下一个 (Enter)">
              <Button
                aria-label="下一个"
                className="text-ink-muted hover:bg-subtle border-border bg-transparent"
                disabled={hitCount === 0}
                onClick={() => {
                  onNextHit(1);
                }}
                size="icon-xs"
                variant="outline"
              >
                <Icon
                  className="text-ink-muted"
                  data-icon="inline-start"
                  name="chevrondown"
                  size={14}
                />
              </Button>
            </Hint>
            <Hint accessibleName label="清空 (Esc)">
              <Button
                aria-label="清空搜索"
                className="text-ink-muted hover:bg-subtle border-border bg-transparent"
                onClick={onClear}
                size="icon-xs"
                variant="outline"
              >
                <Icon className="text-ink-muted" data-icon="inline-start" name="close" size={14} />
              </Button>
            </Hint>
          </>
        )}
      </div>
    </>
  );
};
