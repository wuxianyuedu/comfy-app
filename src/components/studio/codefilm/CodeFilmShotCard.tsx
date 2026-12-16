"use client";

/** 一镜的渲染面板（P4-C）：状态 + 进度 + 渲染 / 取消 / 采用 + 最近历史 + 片段预览。 */
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { Progress } from "~/components/ui/progress";
import { trimFixed } from "~/lib/number-format";
import type { CodeFilmRenderFrame } from "~/lib/codefilm/render-status";
import { estimateShotRenderCost } from "~/lib/codefilm/render-budget";
import type { CodeFilmRenderRow } from "./hooks/use-codefilm-workspace";

const STATUS_LABEL: Record<string, string> = {
  CANCELLED: "已取消",
  DONE: "完成",
  FAILED: "失败",
  PENDING: "排队中",
  RUNNING: "渲染中",
};

const ACTIVE = new Set(["PENDING", "RUNNING"]);

function statusVariant(status: string): "default" | "destructive" | "outline" | "secondary" {
  if (status === "DONE") {
    return "default";
  }
  if (status === "FAILED") {
    return "destructive";
  }
  if (ACTIVE.has(status)) {
    return "secondary";
  }
  return "outline";
}

export type CodeFilmShotCardProps = {
  /** 渲染成本估算的输入（fps 与样式因子来自合同）。 */
  budget: { fps: number; outlineOpacity: number; outlineWidth: number };
  description: string;
  durationSec: number;
  frames: Record<string, CodeFilmRenderFrame>;
  lineQuality: "default" | "enhanced";
  onAdopt: (renderId: string) => void;
  onCancel: (renderId: string) => void;
  onRender: () => void;
  renders: Array<CodeFilmRenderRow>;
  shotId: string;
};

export const CodeFilmShotCard = (props: CodeFilmShotCardProps) => {
  const latest = props.renders[0];
  const live = latest === undefined ? undefined : props.frames[latest.id];
  const status = live?.status ?? latest?.status ?? "IDLE";
  const progress = live?.progress ?? latest?.progress ?? 0;
  const outputUrl = live?.outputUrl ?? latest?.outputUrl ?? null;
  const active = latest !== undefined && ACTIVE.has(status);
  const adoptedId = props.renders.find((row) => row.adoptedAt !== null)?.id ?? null;
  const errorText = (live?.error ?? latest?.error ?? "").trim();
  const estimate = estimateShotRenderCost({
    durationSec: props.durationSec,
    fps: props.budget.fps,
    lineQuality: props.lineQuality,
    outlineOpacity: props.budget.outlineOpacity,
    outlineWidth: props.budget.outlineWidth,
  });

  return (
    <section className="border-border-subtle rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <code className="text-ink text-xs font-semibold">{props.shotId}</code>
        <span className="text-ink-soft min-w-0 flex-1 truncate text-xs">
          {props.description} · {trimFixed(props.durationSec, 1) ?? "?"}s
        </span>
        <span className="text-ink-fainter text-2xs">
          约 {estimate.seconds}s @1080p · {estimate.tier}（估算）
        </span>
        <Badge variant={statusVariant(status)}>{STATUS_LABEL[status] ?? status}</Badge>
        {adoptedId !== null && <Badge variant="outline">已采用</Badge>}
      </div>

      <Progress className="mt-2" value={progress} />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button disabled={active} onClick={props.onRender} size="xs" variant="outline">
          渲染这镜
        </Button>
        {active && (
          <Button
            onClick={() => {
              props.onCancel(latest.id);
            }}
            size="xs"
            variant="ghost"
          >
            取消
          </Button>
        )}
        {latest !== undefined && status === "DONE" && latest.adoptedAt === null && (
          <Button
            onClick={() => {
              props.onAdopt(latest.id);
            }}
            size="xs"
            variant="secondary"
          >
            采用此版
          </Button>
        )}
        {errorText !== "" && (
          <span className="text-destructive text-2xs min-w-0 truncate">{errorText}</span>
        )}
      </div>

      {outputUrl !== null && (
        <MediaThumbnail
          alt={`${props.shotId} 片段`}
          as="video"
          className="mt-2 max-h-40 w-full rounded-lg object-contain"
          controls
          fallback="none"
          muted
          src={outputUrl}
        />
      )}

      {props.renders.length > 1 && (
        <div className="mt-2">
          <Disclosure
            trigger={<span className="text-xs">渲染历史（{props.renders.length} 次）</span>}
          >
            <ul className="mt-1 flex flex-col gap-1">
              {props.renders.slice(0, 8).map((row) => (
                <li className="text-2xs flex items-center gap-2" key={row.id}>
                  <span className="text-ink-muted w-28 shrink-0">
                    {new Date(row.createdAt).toLocaleString()}
                  </span>
                  <span className="text-ink-soft w-16 shrink-0">
                    {STATUS_LABEL[row.status] ?? row.status}
                  </span>
                  {row.adoptedAt !== null && <span className="text-primary-strong">当前采用</span>}
                  {row.status === "DONE" && row.adoptedAt === null && (
                    <Button
                      onClick={() => {
                        props.onAdopt(row.id);
                      }}
                      size="xs"
                      variant="ghost"
                    >
                      采用
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Disclosure>
        </div>
      )}
    </section>
  );
};
