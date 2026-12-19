"use client";

import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { RefreshCw, X } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Hint } from "~/components/ui/hint";
import { TruncatedText } from "~/components/ui/truncated-text";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Skeleton } from "~/components/ui/skeleton";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { EmptyState } from "~/components/ui/empty-state";
import { useInterval } from "~/components/ui/use-interval";
import { runAsyncAction } from "~/lib/async-action";
import { fetchVideoTasks, type VideoTask } from "~/lib/media/video-queue-client";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { OVERLAY_MAX_HEIGHT } from "~/components/ui/overlay-max-height";

/* ── 视频队列弹窗 —— 接了真实的 VIDEO 任务 ──
 从 /api/tasks 拉取用户的 VIDEO 类型任务（已筛选），显示实时状态（QUEUED / RUNNING / SUCCEEDED / FAILED），
 每 4s 自动刷新，并可打开某个片段的结果 / 详情。本弹窗只读地看队列：「批量提交」草稿页签整格撤掉（ISSUE #2169）——
 每条草稿只有提示词、没有必填的 workflow，那条通路**从来没成功过**；新视频唯一真实入口是创作台「视频」模式。 */

type StatusMeta = { cls: string; icon: string; label: string };

const STATUS_META: Record<"QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED", StatusMeta> =
  {
    QUEUED: { icon: "hourglass", label: "排队中", cls: "text-ink-muted" },
    RUNNING: {
      icon: "zap",
      label: "生成中",
      cls: "text-warning-strong",
    },
    SUCCEEDED: {
      icon: "check",
      label: "已完成",
      cls: "text-success-strong",
    },
    FAILED: { icon: "x", label: "失败", cls: "text-destructive" },
    CANCELLED: { icon: "ban", label: "已取消", cls: "text-ink-fainter" },
  };

/** 后端给的 `task.status` 是宽字符串：只有落在 `STATUS_META` 的键上才认。 */
function isTaskStatus(status: string): status is keyof typeof STATUS_META {
  return Object.hasOwn(STATUS_META, status);
}

/** 按任务状态取展示元数据。`task.status` 是宽字符串（来自后端），这里收口
 *  「未知状态 → 排队中」这一条兜底判据，返回**非空**，调用点不再各自 `!`。 */
function statusMetaFor(status: string): StatusMeta {
  return isTaskStatus(status) ? STATUS_META[status] : STATUS_META.QUEUED;
}

export type VideoQueueModalProps = {
  onClose: () => void;
  /** 空态出口：去创作台的视频模式生成一条。 */
  onOpenCreateVideo?: () => void;
  /** 点某个片段时调用 —— 让父级打开它的详情视图。 */
  onOpenTask?: (taskId: string) => void;
  open: boolean;
};

export const VideoQueueModal = ({
  open,
  onClose,
  onOpenCreateVideo,
  onOpenTask,
}: VideoQueueModalProps) => {
  const [tasks, setTasks] = useState<Array<VideoTask>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  /* 卸载判活（ISSUE #4288）：4s 轮询的在途请求回来时弹窗可能已卸载，
   * 不再把结果写进已消失的界面状态。 */
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const loadTasks = useCallback(async () => {
    if (!open) {
      return;
    }
    setLoading(true);
    /* 异步动作的结果接到反馈通道的唯一出口（`runAsyncAction`，§16.2.4.30 / P27）：
     * 失败文案（含网络翻译）由它统一经 `errorMessage` 产出；不向外抛。
     * 卸载后不再写状态（`aliveRef`，ISSUE #4288）。 */
    let videos: Array<VideoTask> = [];
    try {
      const result = await runAsyncAction(
        async () => {
          videos = await fetchVideoTasks();
          return videos;
        },
        {
          // 标题由错误块固定「读取队列失败」，这里只给详情兜底
          failureText: "未知错误",
          report: (kind, detail) => {
            if (!aliveRef.current || kind !== "err") {
              return;
            }
            setError(detail);
          },
        },
      );
      if (result.ok && aliveRef.current) {
        setTasks(videos);
        // 成功后清掉上一轮的错误提示：轮询恢复时不让旧报错挂在列表下方
        setError("");
      }
    } finally {
      // 忙碌位复位在 `finally` 上（§16.2.4.71 / P65），卸载后不写状态
      if (aliveRef.current) {
        setLoading(false);
      }
    }
  }, [open]);

  // 打开时初始加载 + 每 4s 轮询（VIDEO 任务耗时较长）。挂载即先拉一次由
  //`useInterval` 的`immediate` 给（规范 16 §16.2.4.15）—— 此前自己要
  //`setTimeout(…, 0)` 把首次拉取延出 effect 体，现在那一层由 hook 承担。
  useInterval(loadTasks, { ms: open ? 4000 : null });

  const runningCount = useMemo(
    () => tasks.filter((task) => task.status === "RUNNING" || task.status === "QUEUED").length,
    [tasks],
  );

  if (!open) {
    return null;
  }

  /* 关闭语义交给`ui/dialog`：此前这里**既没有点遮罩关闭、也没有 Esc** ——
 只能用右上角的 ✕ 关掉，键盘用户尤其难退出。 */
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
        aria-label="视频生成队列"
        className="bg-transparent p-0 ring-0"
        popupClassName="max-w-3xl"
        showCloseButton={false}
      >
        <div
          className={`bg-node border-border-strong flex ${OVERLAY_MAX_HEIGHT} w-full max-w-3xl flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/20 dark:shadow-black/50`}
        >
          {/* Header */}
          <div className="border-border-strong flex items-center justify-between border-b px-5 py-3.5">
            <div className="flex items-center gap-3">
              <h3 className="u-title">视频生成队列</h3>
              {runningCount > 0 && (
                <Badge size="pill-md" tone="warning">
                  {runningCount} 个进行中
                </Badge>
              )}
              {/* 纯图标按钮：`size="icon-xs"` 24px 命中区（WCAG 2.5.8 AA，规范 03 §3.16.2 第 10 条）；
                  纯图标补名走 `Hint` 的 `accessibleName`（§6.1 接缝 ②） */}
              <Hint accessibleName label="刷新">
                <Button
                  className="text-ink-muted hover:text-primary"
                  onClick={loadTasks}
                  size="icon-xs"
                  variant="link"
                >
                  <RefreshCw data-icon="inline-start" />
                </Button>
              </Hint>
            </div>
            <div className="flex items-center gap-2">
              <Button
                aria-label="关闭"
                className="text-ink-muted hover:text-ink-soft"
                onClick={onClose}
                size="icon-sm"
                variant="ghost"
              >
                <X data-icon="inline-start" size={16} />
              </Button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5">
            <div className="flex-col gap-3">
              {loading && tasks.length === 0 ? (
                /* 骨架屏（ISSUE #4749）：与任务卡同形的占位（缩略块 + 两行文字条）。 */
                <div aria-label="加载中" className="flex flex-col gap-3" role="status">
                  {[0, 1, 2].map((i) => (
                    <div
                      className="border-border-strong bg-subtle flex items-center gap-3 rounded-xl border p-3"
                      key={i}
                    >
                      <Skeleton className="size-16 shrink-0 rounded-lg" />
                      <div className="flex flex-1 flex-col gap-2">
                        <Skeleton className="h-3.5 w-3/5" />
                        <Skeleton className="h-3.5 w-2/5" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : tasks.length === 0 ? (
                <EmptyState
                  action={
                    onOpenCreateVideo === undefined ? undefined : (
                      <Button onClick={onOpenCreateVideo} size="sm" variant="primary-solid">
                        去创作台生成视频
                      </Button>
                    )
                  }
                  description="本队列只显示已提交的 VIDEO 任务。"
                  title="暂无视频生成任务"
                  variant="panel"
                />
              ) : (
                tasks.map((task, index) => {
                  const meta = statusMetaFor(task.status);
                  return (
                    <div
                      className="border-border-strong bg-subtle flex items-center gap-3 rounded-xl border p-3"
                      key={task.id}
                    >
                      <div className="bg-canvas-deep flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg">
                        {task.video !== null && task.video !== "" ? (
                          <MediaThumbnail
                            alt={`V${String(index + 1).padStart(2, "0")}`}
                            className="h-full w-full object-cover"
                            src={task.video}
                          />
                        ) : (
                          <Icon className="text-ink-muted" name="film" size={16} />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="mb-0.5 flex items-center gap-2">
                          <span className="text-primary-strong font-mono text-xs">
                            V{String(index + 1).padStart(2, "0")}
                          </span>
                          <span className={`inline-flex items-center gap-1 text-xs ${meta.cls}`}>
                            <Icon name={meta.icon} size={16} />
                            {meta.label}
                          </span>
                        </div>
                        <Hint label={task.prompt}>
                          <p className="text-ink-soft truncate text-xs">
                            {task.prompt || "（无提示词）"}
                          </p>
                        </Hint>
                        <TruncatedText className="text-ink-fainter text-3xs mt-0.5 truncate font-mono">
                          {task.workflowName}
                        </TruncatedText>
                        {task.status === "FAILED" && task.error !== null && task.error !== "" && (
                          <Hint label={task.error}>
                            <p className="text-destructive text-3xs mt-0.5 truncate">
                              {task.error}
                            </p>
                          </Hint>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Button
                          className="border-border-strong text-ink-soft hover:bg-subtle rounded-md px-2.5"
                          onClick={() => onOpenTask?.(task.id)}
                          size="xs"
                          variant="outline"
                        >
                          详情
                        </Button>
                        {task.video !== null && task.video !== "" && (
                          <a
                            className="bg-primary/20 text-primary-strong hover:bg-primary/30 text-2xs rounded-md px-2.5 py-1 transition-colors"
                            download
                            href={task.video}
                          >
                            下载
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              {/* 加载失败：发生了什么 + 为什么 + 怎么重试（规范 03 §3.16.2 第 8 条）；重试直连 `loadTasks` */}
              {error !== "" && (
                <Alert variant="destructive">
                  <AlertTitle>读取队列失败</AlertTitle>
                  <AlertDescription>
                    <span className="block">可能原因：应用服务未启动 / 网络中断。</span>
                    <span className="block text-xs">{error}</span>
                  </AlertDescription>
                  <AlertAction>
                    <Button onClick={loadTasks} size="xs" variant="outline">
                      重试
                    </Button>
                  </AlertAction>
                </Alert>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
