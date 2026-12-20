"use client";

/**
 * WorkflowRunRawCliModal —— 「查看完整 comfy-cli 输出」弹窗：从/api/tasks/[id]/raw-cli 取未截断的 stdout/stderr（服务端上限 5000 行），JSON 负载
 * 走 JsonViewer，其余按原文展示；只读，网络调用收在 raw-cli-client。每 1.5s 轮询：
 * 逐行解析带缓存、行组件 memo、两轮内容相同则不发 setState —— 缺任一条都会每轮把整份输出重新解析并重建 JsonViewer。
 */

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Copy, FileJson, RefreshCw, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { EmptyState } from "~/components/ui/empty-state";
import { Spinner } from "~/components/ui/spinner";
import { FieldLabel } from "~/components/ui/field";
import { Hint } from "~/components/ui/hint";
import { JsonViewer } from "~/components/ui/json-viewer";
import { useInterval } from "~/components/ui/use-interval";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { useScrollFollow } from "~/components/ui/use-scroll-follow";
import { fetchRawCli } from "~/lib/comfyui/raw-cli-client";
import { parseRawCliLine, sameRawCliLines, type ParsedCliLine } from "./raw-cli-lines";

const TAG_STYLES: Record<string, string> = {
  原始: "text-info-strong",
  stdout: "text-ink-soft",
  stderr: "text-destructive",
};

/**
 * 一行原文的卡片。`memo` 是关键：轮询时只有真的新增的行会换 `entry`（其余由
 * `parseRawCliLine` 缓存给同一引用），旧行连同内部 JsonViewer 树不重建。没有它
 * 每 1.5s 全量重渲染 —— 大 payload 下就是「界面非常卡」的来源之一。
 */
const RawCliLineCard = memo(({ entry }: { entry: ParsedCliLine }) => {
  const tagClass = TAG_STYLES[entry.tag] ?? "text-ink-muted";

  if (entry.kind === "json") {
    return (
      <div className="border-border-subtle bg-card/60 rounded-lg border p-2">
        <div className={`text-2xs mb-1 font-mono uppercase ${tagClass}`}>
          [comfy-cli {entry.tag}]
        </div>
        <JsonViewer data={entry.value} initialCollapsedDepth={2} title="comfy-cli 输出" />
      </div>
    );
  }

  return (
    <div className="border-border-subtle bg-card/40 rounded-lg border p-2">
      {entry.tag && (
        <div className={`text-2xs mb-1 font-mono uppercase ${tagClass}`}>
          [comfy-cli {entry.tag}]
        </div>
      )}
      <pre className="text-ink-strong font-mono text-xs leading-snug wrap-break-word whitespace-pre-wrap">
        {entry.text}
      </pre>
    </div>
  );
});
RawCliLineCard.displayName = "RawCliLineCard";

export type WorkflowRunRawCliModalProps = {
  onClose: () => void;
  open: boolean;
  /** 是否仍在运行（运行期每 1.5s 轮询刷新）。 */
  running?: boolean;
  /** 当前查看的运行；无则禁用入口。 */
  taskId: string | null;
};

export const WorkflowRunRawCliModal = ({
  taskId,
  running = false,
  open,
  onClose,
}: WorkflowRunRawCliModalProps) => {
  const [lines, setLines] = useState<Array<string>>([]);
  const [loaded, setLoaded] = useState(false);
  const [autoscroll, setAutoscroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const parsed = useMemo(() => lines.map(parseRawCliLine), [lines]);

  /* `background = true` 是轮询那条路：不翻 `loaded`（它只决定「加载中…」还是
   * 空态文案，每 1.5s 翻一次会让头部提示闪一下、还白搭两次渲染）。 */
  const loadRef = useRef<(background?: boolean) => void>(() => undefined);

  useEffect(() => {
    if (!open || taskId === null) {
      return;
    }
    let alive = true;
    /* 轮次令牌（ISSUE #3906）：1.5s 轮询遇慢响应时两发在途，先发后至者
     * 不得把旧内容盖在新内容上（行数回退一拍）。 */
    let seq = 0;
    const doLoad = (background = false) => {
      if (!alive) {
        return;
      }
      const mySeq = ++seq;
      if (!background) {
        setLoaded(false);
      }
      void fetchRawCli(taskId)
        .then((l) => {
          /* 逐字比对后才写 state：内容没变时保持旧数组，整棵列表一次都不重渲染。 */
          if (alive && mySeq === seq) {
            setLines((prev) => (sameRawCliLines(prev, l) ? prev : l));
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (alive && mySeq === seq) {
            setLoaded(true);
          }
        });
    };
    loadRef.current = doLoad;
    doLoad();
    return () => {
      alive = false;
    };
  }, [open, taskId]);

  /* 运行期按需轮询刷新完整输出（统一走 useInterval，不自写 setInterval）。 */
  useInterval(
    () => {
      loadRef.current(true);
    },
    {
      ms: running ? 1500 : null,
      immediate: false,
    },
  );

  const scroller = useScrollFollow({
    containerRef: scrollerRef,
    watch: `${lines.length}:${open}`,
    following: autoscroll,
    onFollowingChange: setAutoscroll,
  });

  const copy = useCopyFeedback({
    onSuccess: () => {
      setCopied(true);
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = setTimeout(() => {
        setCopied(false);
      }, 1500);
    },
    onFailure: "silent",
  });

  if (!open) {
    return null;
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-label="comfy-cli 完整输出"
        className="bg-transparent p-0 ring-0"
        data-testid="wflib-raw-cli-modal"
        popupClassName="w-5xl"
        showCloseButton={false}
      >
        <div className="border-border bg-panel flex h-[85vh] w-5xl flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/12 dark:shadow-black/60">
          {/* Header */}
          <div className="border-border bg-card flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
            <div className="flex min-w-0 items-center gap-2">
              <FileJson className="text-primary-strong shrink-0" size={16} />
              <span className="text-ink truncate text-sm font-semibold">comfy-cli 完整输出</span>
              <span className="text-ink-faint text-2xs">
                {loaded ? (
                  `${lines.length} 行`
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <Spinner className="size-3" />
                    加载中…
                  </span>
                )}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Hint accessibleName label="复制全部">
                <Button
                  className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                  onClick={() => {
                    copy(lines.join("\n"));
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Copy data-icon="inline-start" size={15} />
                </Button>
              </Hint>
              <Hint accessibleName label="刷新">
                <Button
                  className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                  onClick={() => {
                    loadRef.current();
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <RefreshCw data-icon="inline-start" size={15} />
                </Button>
              </Hint>
              <Hint accessibleName label="关闭">
                <Button
                  className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                  onClick={onClose}
                  size="icon-sm"
                  variant="ghost"
                >
                  <X data-icon="inline-start" size={16} />
                </Button>
              </Hint>
            </div>
          </div>

          {/* Body */}
          <div
            className="custom-scrollbar bg-panel-deep/60 flex-1 gap-3 overflow-y-auto p-3"
            onScroll={scroller.onScroll}
            ref={scrollerRef}
          >
            {lines.length === 0 ? (
              <EmptyState
                description={
                  loaded
                    ? "旧任务或服务端重启后，内存里的原始输出缓冲已被清空；可以重新运行一次生成。"
                    : "正在从服务端读取原始输出。"
                }
                icon={loaded ? FileJson : undefined}
                title={loaded ? "暂无完整输出（旧任务或服务端重启后内存缓冲已清空）" : "加载中…"}
                variant="panel"
              />
            ) : (
              /* 服务端缓冲只从**尾部**追加、到上限后从头部裁，所以除裁切那一轮外
                 下标与行的对应关系稳定；配上行内 `memo`（按 `entry` 身份跳过），
                 追加新行不会牵连已有卡片。 */
              parsed.map((entry, index) => <RawCliLineCard entry={entry} key={index} />)
            )}
          </div>

          {/* Footer */}
          <div className="border-border bg-card text-ink-muted flex h-9 shrink-0 items-center justify-between border-t px-4 text-xs">
            <span>{copied ? "已复制全部" : "完整、未经截断的 comfy-cli 输出"}</span>
            <FieldLabel className="flex cursor-pointer items-center gap-1.5 select-none">
              <Checkbox
                checked={autoscroll}
                className="cursor-pointer"
                onCheckedChange={(c) => {
                  setAutoscroll(c === true);
                }}
              />
              自动滚动
            </FieldLabel>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
