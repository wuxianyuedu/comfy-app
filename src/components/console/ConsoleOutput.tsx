"use client";

// 控制台输出区（视图第③层，纯展示）：贴底、滚动、着色都在这一块里定。
// 着色口径（与真实终端一致，唯一判据）：stdout 用 `text-ink-strong`，stderr
// 不单独染色（stderr ≠ 错误——pnpm 进度条、Python warning 全走 stderr，整段
// 染红会淹没真报错）；真正的失败信号是末行 `[进程已退出，退出码 N]` 与结论条。
//
// 工具条（#5819）：复制全部 / 下载 .log / 关键词搜索（上一处 / 下一处）/
// 只看错误 / 自动换行。搜索与过滤只改**展示**，原始输出与复制 / 下载的内容
// 不变；逐行渲染只在启用搜索或「只看错误」时开启，普通长输出仍走单个 <pre>。

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Search,
  Terminal,
  WrapText,
} from "lucide-react";

import { downloadText } from "~/lib/browser-io";
import { EmptyState } from "~/components/ui/empty-state";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Toggle } from "~/components/ui/toggle";
import { Skeleton } from "~/components/ui/skeleton";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { useScrollFollow } from "~/components/ui/use-scroll-follow";
import { useToast } from "~/components/studio/ToastProvider";
import { cn } from "~/lib/utils";
import { TruncatedText } from "~/components/ui/truncated-text";

export type ConsoleOutputProps = {
  /** 空态提示。 */
  emptyHint: string;
  output: string;
  /** 是否有一条在跑（决定底部的转圈与提示）。 */
  running: boolean;
  /** 被停止（而不是失败）：图标与文案换一档。 */
  stopped: boolean;
  /** 结论条（null = 还没结论）。 */
  verdict: string | null;
  /** 结论是否为成功（决定图标与颜色）。 */
  verdictOk: boolean;
};

/** 行内命中片段：拆成「命中 / 未命中」交替段，命中段套 `<mark>`。 */
function highlightLine(line: string, query: string): Array<{ hit: boolean; text: string }> {
  if (query === "") {
    return [{ hit: false, text: line }];
  }
  const lower = line.toLowerCase();
  const needle = query.toLowerCase();
  const parts: Array<{ hit: boolean; text: string }> = [];
  let cursor = 0;
  while (cursor < line.length) {
    const at = lower.indexOf(needle, cursor);
    if (at === -1) {
      parts.push({ hit: false, text: line.slice(cursor) });
      break;
    }
    if (at > cursor) {
      parts.push({ hit: false, text: line.slice(cursor, at) });
    }
    parts.push({ hit: true, text: line.slice(at, at + needle.length) });
    cursor = at + needle.length;
  }
  return parts;
}

const ERROR_LINE = /error|exception|failed|failure|fatal|traceback|失败|错误|异常|\[err\]/i;

export function ConsoleOutput({
  output,
  running,
  emptyHint,
  verdict,
  verdictOk,
  stopped,
}: ConsoleOutputProps) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const toast = useToast();
  /* 贴底走全库唯一实现（`ui/use-scroll-follow`，规范 16 §16.2.4.24）：
   * 「用户往上滚会不会被拽回去」此前四个面板各判各的，这里不再写第五份。 */
  const follow = useScrollFollow({
    containerRef: scrollerRef,
    watch: output,
    following: true,
  });

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim());
  const [matchIndex, setMatchIndex] = useState(0);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [wrap, setWrap] = useState(true);

  const lines = useMemo(() => (output === "" ? [] : output.split("\n")), [output]);
  /* 命中行号（原始行序）：搜索不过滤，只高亮 + 定位。 */
  const matchLines = useMemo(() => {
    if (deferredQuery === "") {
      return [];
    }
    const needle = deferredQuery.toLowerCase();
    return lines.flatMap((line, index) => (line.toLowerCase().includes(needle) ? [index] : []));
  }, [deferredQuery, lines]);
  const currentLine = matchLines[matchIndex] ?? null;

  useEffect(() => {
    // 命中集合变化后把游标收回到第一条（不在渲染期改 state）。
    // oxlint-disable-next-line react/set-state-in-effect -- 派生游标归零（跟随输入）
    setMatchIndex(0);
  }, [deferredQuery, errorsOnly]);

  useEffect(() => {
    if (currentLine === null) {
      return;
    }
    const scroller = scrollerRef.current;
    const target = scroller?.querySelector<HTMLElement>(`[data-console-line="${currentLine}"]`);
    target?.scrollIntoView({ block: "center" });
  }, [currentLine]);

  const copy = useCopyFeedback({
    onFailure: () => {
      toast.error(copyFailureText("控制台输出"));
    },
    onSuccess: () => {
      toast.info("已复制控制台输出");
    },
  });

  const jump = (step: 1 | -1) => {
    if (matchLines.length === 0) {
      return;
    }
    setMatchIndex((current) => (current + step + matchLines.length) % matchLines.length);
  };

  const download = () => {
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    downloadText(output, `console-${stamp}.log`, "text/plain;charset=utf-8");
    toast.info("已下载控制台输出");
  };

  const filtered = errorsOnly
    ? lines.map((line, index) => ({ index, line })).filter((row) => ERROR_LINE.test(row.line))
    : null;
  const perLine = deferredQuery !== "" || filtered !== null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* 输出工具条（#5819）：复制 / 下载 / 搜索 / 只看错误 / 换行。 */}
      <div className="border-border-subtle flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-1.5">
        <div className="relative w-44 max-w-full">
          <Search
            aria-hidden
            className="text-ink-fainter pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2"
          />
          <Input
            aria-label="搜索控制台输出"
            className="h-7 pl-7 font-mono text-xs"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder="搜索输出…"
            value={query}
          />
        </div>
        <span className="text-ink-fainter text-2xs min-w-12" role="status">
          {deferredQuery === ""
            ? ""
            : matchLines.length === 0
              ? "无匹配"
              : `${String(matchIndex + 1)} / ${String(matchLines.length)}`}
        </span>
        <Button
          aria-label="上一处匹配"
          disabled={matchLines.length === 0}
          onClick={() => {
            jump(-1);
          }}
          size="xs"
          type="button"
          variant="ghost"
        >
          <ChevronUp className="size-4" data-icon="inline-start" />
        </Button>
        <Button
          aria-label="下一处匹配"
          disabled={matchLines.length === 0}
          onClick={() => {
            jump(1);
          }}
          size="xs"
          type="button"
          variant="ghost"
        >
          <ChevronDown className="size-4" data-icon="inline-start" />
        </Button>
        <Toggle
          className="text-2xs"
          onPressedChange={setErrorsOnly}
          pressed={errorsOnly}
          size="sm"
          variant="outline"
        >
          只看错误
        </Toggle>
        <Toggle
          className="text-2xs"
          onPressedChange={setWrap}
          pressed={wrap}
          size="sm"
          variant="outline"
        >
          <WrapText className="size-4" data-icon="inline-start" />
          自动换行
        </Toggle>
        <Button
          disabled={output === ""}
          onClick={() => {
            copy(output);
          }}
          size="xs"
          type="button"
          variant="outline"
        >
          <Copy className="size-4" data-icon="inline-start" />
          复制全部
        </Button>
        <Button
          disabled={output === ""}
          onClick={download}
          size="xs"
          type="button"
          variant="outline"
        >
          <Download className="size-4" data-icon="inline-start" />
          下载 .log
        </Button>
      </div>

      <div
        aria-label="控制台输出"
        aria-live="polite"
        className="bg-canvas-deep custom-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3"
        onScroll={follow.onScroll}
        ref={scrollerRef}
        role="log"
      >
        {output ? (
          perLine ? (
            <pre
              className={cn(
                "text-ink-strong font-mono text-[12.5px] leading-relaxed",
                wrap ? "[overflow-wrap:anywhere] whitespace-pre-wrap" : "whitespace-pre",
              )}
            >
              {filtered === null
                ? lines.map((line, index) => (
                    <span
                      className={matchLines.includes(index) ? "bg-warning/20 block" : "block"}
                      data-console-line={index}
                      key={index}
                    >
                      {highlightLine(line, deferredQuery).map((part, partIndex) =>
                        part.hit ? (
                          <mark
                            className="bg-warning/40 text-ink-strong rounded-sm"
                            key={partIndex}
                          >
                            {part.text}
                          </mark>
                        ) : (
                          <span key={partIndex}>{part.text}</span>
                        ),
                      )}
                    </span>
                  ))
                : filtered.map((row) => (
                    <span className="block" data-console-line={row.index} key={row.index}>
                      {highlightLine(row.line, deferredQuery).map((part, partIndex) =>
                        part.hit ? (
                          <mark
                            className="bg-warning/40 text-ink-strong rounded-sm"
                            key={partIndex}
                          >
                            {part.text}
                          </mark>
                        ) : (
                          <span key={partIndex}>{part.text}</span>
                        ),
                      )}
                    </span>
                  ))}
            </pre>
          ) : (
            <pre
              className={cn(
                "text-ink-strong font-mono text-[12.5px] leading-relaxed",
                wrap ? "[overflow-wrap:anywhere] whitespace-pre-wrap" : "whitespace-pre",
              )}
            >
              {output}
            </pre>
          )
        ) : running ? (
          /* 等待输出：不用居中转圈占满整块；4~6 行等宽横条与日志行同形。 */
          <div
            aria-label="等待输出"
            className={cn(
              "text-ink-strong font-mono text-[12.5px] leading-relaxed",
              wrap ? "[overflow-wrap:anywhere] whitespace-pre-wrap" : "whitespace-pre",
            )}
            role="status"
          >
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="mt-2 h-4 w-5/6" />
            <Skeleton className="mt-2 h-4 w-1/2" />
            <Skeleton className="mt-2 h-4 w-2/3" />
            <Skeleton className="mt-2 h-4 w-4/5" />
            <Skeleton className="mt-2 h-4 w-1/3" />
          </div>
        ) : (
          <EmptyState
            description={emptyHint}
            icon={<Terminal className="size-5 opacity-60" />}
            title="还没有输出"
            variant="panel"
          />
        )}
      </div>

      {/* 结论条：跑完 / 被停才有。它是「这次到底成没成」的唯一出口
          （硬规则 4：失败路径必须有用户可见出口）—— 只看输出末尾几行
          是判不出成败的。 */}
      {verdict !== null && verdict !== "" && (
        <div
          className={cn(
            "flex shrink-0 items-center gap-2 border-t px-4 py-2 text-[12.5px]",
            stopped
              ? "border-border bg-warning/10 text-warning-strong"
              : verdictOk
                ? "border-border bg-success/10 text-success-strong"
                : "border-border bg-destructive/10 text-danger-strong",
          )}
          data-testid="console-verdict"
        >
          {stopped ? (
            <AlertTriangle size={16} />
          ) : verdictOk ? (
            <CheckCircle2 size={16} />
          ) : (
            <AlertTriangle size={16} />
          )}
          <TruncatedText className="min-w-0 truncate">{verdict}</TruncatedText>
        </div>
      )}
    </div>
  );
}
