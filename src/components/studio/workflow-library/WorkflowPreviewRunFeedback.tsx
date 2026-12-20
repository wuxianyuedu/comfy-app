"use client";

/* ── 运行的内联反馈条（挂在预览底部，两种视图模式通用）──
 * 进度条 / 结果产物 / 失败原因 / 素材上传提示 / 缺参提醒。
 * 结果产物、失败原因与缺参提醒只在「实际使用」页签显示 —— 编辑对外参数是
 * 配置界面，不应展示上一次运行的结果与错误。 */

import { Download, ExternalLink, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { ViewableImage } from "~/components/ui/image-viewer";
import { ViewableVideo } from "~/components/ui/video-viewer";
import { ProgressBar } from "~/components/ui/progress-bar";
import type { SavedOutput } from "~/lib/workshop/api-channel-shared";

import type { Phase } from "./hooks/use-generation-runner";

type Props = {
  missingLabels: Array<string>;
  /** 正在执行的节点名（SSE 帧里带的 label；没有时显示工作流整体进度）。 */
  nodeLabel: string | null;
  onDismissUploadNotice: () => void;
  pct: number;
  phase: Phase;
  results: Array<SavedOutput>;
  running: boolean;
  /** 素材上传的可见出口：ComfyUI 未运行 / 正在启动 / 启动超时都落在这里。
   *  上传位自身没有错误区，只记 console 用户看不到任何原因（ISSUE #345）。 */
  uploadNotice: string | null;
  viewMode: "edit" | "use";
  workflowName: string;
};

function resultLabel(kind: SavedOutput["kind"]): string {
  if (kind === "video") {
    return "视频";
  }
  if (kind === "audio") {
    return "音频";
  }
  if (kind === "other") {
    return "其他";
  }
  return "图片";
}

const ResultCard = ({ output, workflowName }: { output: SavedOutput; workflowName: string }) => {
  const label = `${workflowName} · ${resultLabel(output.kind)}产物`;
  return (
    <div className="border-border-strong bg-surface-1 flex w-full max-w-md flex-col gap-2 rounded-lg border p-2">
      {output.kind === "image" && (
        <ViewableImage
          alt={label}
          className="max-h-56 w-auto max-w-full rounded-md object-contain"
          label={label}
          src={output.url}
        />
      )}
      {output.kind === "video" && (
        <ViewableVideo
          alt={label}
          className="max-h-56 w-full rounded-md object-contain"
          label={label}
          src={output.url}
        />
      )}
      {output.kind === "audio" && (
        <div className="flex flex-col gap-1">
          <p className="text-ink-muted text-xs">{label}</p>
          {/* oxlint-disable-next-line jsx_a11y/media-has-caption -- 生成音频无字幕轨，提供原生控件即可播放 */}
          <audio className="w-full" controls preload="metadata" src={output.url} />
        </div>
      )}
      {output.kind === "other" && <p className="text-ink-muted text-xs break-all">{output.url}</p>}
      <div className="flex items-center gap-3 text-xs">
        <a
          className="text-primary hover:text-primary/80 inline-flex items-center gap-1"
          download
          href={output.url}
          rel="noreferrer"
          target="_blank"
        >
          <Download aria-hidden="true" size={12} />
          下载
        </a>
        <a
          className="text-ink-muted hover:text-ink inline-flex items-center gap-1"
          href={output.url}
          rel="noreferrer"
          target="_blank"
        >
          <ExternalLink aria-hidden="true" size={12} />
          打开原始产物
        </a>
      </div>
    </div>
  );
};

export const WorkflowPreviewRunFeedback = ({
  phase,
  pct,
  nodeLabel,
  results,
  workflowName,
  viewMode,
  running,
  missingLabels,
  uploadNotice,
  onDismissUploadNotice,
}: Props) => {
  const visibleResults = viewMode === "use" ? results : [];
  const grouped = {
    image: visibleResults.filter((item) => item.kind === "image"),
    video: visibleResults.filter((item) => item.kind === "video"),
    audio: visibleResults.filter((item) => item.kind === "audio"),
    other: visibleResults.filter((item) => item.kind === "other"),
  };

  return (
    <>
      {/* ── 进度条（两种模式通用，running 时显示） ── */}
      {phase.kind === "running" && (
        <div aria-live="polite" className="w-95">
          <ProgressBar
            className="text-2xs"
            fillClassName="u-gradient-brand duration-300"
            label={
              <>
                {nodeLabel !== null && nodeLabel !== ""
                  ? `正在执行 ${nodeLabel}`
                  : "正在执行工作流"}
                {phase.node ? `（${phase.node.value}/${phase.node.max}）` : ""}
              </>
            }
            trackClassName="bg-surface-2 h-1.5"
            value={pct}
          />
        </div>
      )}

      {/* ── 运行结果（只在「实际使用」页签显示；编辑对外参数是配置界面） ── */}
      {visibleResults.length > 0 && (
        <div className="flex w-full max-w-95 flex-col gap-3">
          {(["image", "video", "audio", "other"] as const).map((kind) => {
            const items = grouped[kind];
            if (items.length === 0) {
              return null;
            }
            return (
              <div className="flex flex-col gap-2" key={kind}>
                <p className="text-ink-faint text-2xs">
                  {resultLabel(kind)}产物（{items.length}）
                </p>
                <div className="flex flex-col gap-2">
                  {items.map((output) => (
                    <ResultCard
                      key={`${output.kind}:${output.url}`}
                      output={output}
                      workflowName={workflowName}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── 错误提示（只在「实际使用」页签显示） ── */}
      {phase.kind === "failed" && viewMode === "use" && (
        <div
          className="border-destructive/20 bg-destructive/8 text-destructive text-2xs w-95 rounded-lg border px-3 py-2 leading-relaxed"
          role="alert"
        >
          {phase.message}
        </div>
      )}

      {/* ── 素材上传提示 ── */}
      {uploadNotice !== null && uploadNotice !== "" && (
        <div
          aria-live="polite"
          className="border-warning/25 bg-warning/10 text-warning-strong text-2xs w-95 rounded-lg border px-3 py-2 leading-relaxed"
          role="status"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 flex-1">{uploadNotice}</span>
            <Button
              aria-label="关闭上传提示"
              className="text-warning-strong shrink-0 rounded"
              onClick={onDismissUploadNotice}
              size="icon-xs"
              variant="ghost"
            >
              <X aria-hidden className="size-4" data-icon="inline-start" />
            </Button>
          </div>
        </div>
      )}
      {!running && missingLabels.length > 0 && viewMode === "use" && (
        <p className="text-warning-strong/80 text-2xs w-95">
          必填参数未填：{missingLabels.join("、")}
        </p>
      )}
    </>
  );
};
