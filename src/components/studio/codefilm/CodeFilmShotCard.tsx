"use client";

/** 一镜的渲染面板（P4-C）：状态 + 进度 + 渲染 / 取消 / 采用 + 最近历史 + 片段预览。 */
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Disclosure } from "~/components/ui/disclosure";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { Progress } from "~/components/ui/progress";
import { trimFixed } from "~/lib/number-format";
import { CAMERA_MOVE_IDS } from "~/lib/codefilm/builtin-camera-moves";
import { COMPOSITION_IDS } from "~/lib/codefilm/builtin-compositions";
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

export const COMPOSITION_LABEL: Record<(typeof COMPOSITION_IDS)[number], string> = {
  center: "居中",
  low_angle: "低机位",
  over_shoulder: "过肩",
  rule_of_thirds: "三分法",
  symmetry: "对称",
  diagonal: "对角线",
};
export const MOVE_LABEL: Record<(typeof CAMERA_MOVE_IDS)[number], string> = {
  dolly: "移镜",
  handheld: "手持晃动",
  pan: "横摇",
  pull: "拉镜",
  push: "推镜",
  tilt: "俯仰",
  orbit: "环绕",
  crane: "升降",
  truck: "横移",
};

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
  composition?: (typeof COMPOSITION_IDS)[number] | undefined;
  description: string;
  durationSec: number;
  frames: Record<string, CodeFilmRenderFrame>;
  /** 有无机位；没有时构图 / 运镜选择禁用。 */
  hasCameraSpec: boolean;
  /** 本镜是否命中 VRM 角色（用于渲染耗时估算）。 */
  hasVrm?: boolean;
  /** 本镜的 QA 提示（按字段路径归属）。 */
  issues: Array<string>;
  lineQuality: "default" | "enhanced";
  move?: (typeof CAMERA_MOVE_IDS)[number] | undefined;
  onAdopt: (renderId: string) => void;
  onCancel: (renderId: string) => void;
  onFieldChange: (field: "composition" | "lineQuality" | "move", value: string) => void;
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
    vrm: props.hasVrm ?? false,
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

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <NativeSelect
          aria-invalid={props.issues.length > 0}
          aria-label={`${props.shotId} 线稿档位`}
          onChange={(event) => {
            props.onFieldChange("lineQuality", event.target.value);
          }}
          size="sm"
          value={props.lineQuality}
        >
          <NativeSelectOption value="default">干净线稿</NativeSelectOption>
          <NativeSelectOption value="enhanced">增强线稿</NativeSelectOption>
        </NativeSelect>
        <NativeSelect
          aria-label={`${props.shotId} 构图`}
          disabled={!props.hasCameraSpec}
          onChange={(event) => {
            props.onFieldChange("composition", event.target.value);
          }}
          size="sm"
          value={props.composition ?? ""}
        >
          <NativeSelectOption value="">机位自带构图</NativeSelectOption>
          {COMPOSITION_IDS.map((id) => (
            <NativeSelectOption key={id} value={id}>
              {COMPOSITION_LABEL[id]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label={`${props.shotId} 运镜`}
          disabled={!props.hasCameraSpec}
          onChange={(event) => {
            props.onFieldChange("move", event.target.value);
          }}
          size="sm"
          value={props.move ?? ""}
        >
          <NativeSelectOption value="">固定机位</NativeSelectOption>
          {CAMERA_MOVE_IDS.map((id) => (
            <NativeSelectOption key={id} value={id}>
              {MOVE_LABEL[id]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {!props.hasCameraSpec && (
          <span className="text-ink-fainter text-2xs">补机位后可选构图 / 运镜</span>
        )}
      </div>
      {props.issues.length > 0 && (
        <ul className="text-destructive text-2xs mt-1">
          {props.issues.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}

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
