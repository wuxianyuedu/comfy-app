"use client";

// 生视频质检面板（ISSUE #5504）：纯展示 + ui/ 基元，判据来自 ~/lib/workshop/video-qc。
// 受控返修恢复（ISSUE #5506 G-QA-REDO）：返修入口只做可读 + 回调，不在本组件发起 IO；
// 不覆盖原产物 / 新任务 vs 变体 的判据来自 ~/lib/workshop/controlled-rework。

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  reworkFormLabel,
  reworkKindLabel,
  REWORK_KINDS,
  type ReworkKind,
} from "~/lib/workshop/controlled-rework";
import { reworkQueue, type QcItem } from "~/lib/workshop/video-qc";
import type { Shot } from "~/lib/workshop/types";

const CODE_LABEL: Record<QcItem["code"], string> = {
  DISTORTION: "肢体畸变",
  DURATION_MISMATCH: "时长偏差",
  FIRST_FRAME_MISMATCH: "首帧不一致",
  FLICKER: "闪烁异常",
  IDENTITY_DRIFT: "身份漂移",
  LIP_SYNC_MISMATCH: "口型与对白",
  MOTION_MISMATCH: "运动不符",
  REVIEW_FAILED: "视频评审未通过",
};

type Props = {
  /**
   * 单镜受控返修（ISSUE #5506）：按动作回调 `kind` + `shotId`。
   * 单镜重跑 / 局部重绘 / 放大修复 / 换 seed / 换模型保留构图；本组件不发起 IO。
   */
  onRework?: (kind: ReworkKind, shotId: string) => void;
  /**
   * 受控返修入口（ISSUE #5506）：点击「仅重跑失败镜」时回调。
   * 本组件不发起 IO；不传则不渲染按钮。返修不覆盖原产物，由调用方走既有任务/版本链。
   */
  onReworkFailed?: () => void;
  shots: Array<Shot>;
};

/** 对每个返修项默认提供的受控返修动作（新任务 / 原任务变体口径见 controlled-rework）。 */
const REWORK_KINDS_FOR_QC: Array<ReworkKind> = [...REWORK_KINDS];

/** 一处口径：镜头 → 质检读数 → 返修队列，面板与放行判据共用。 */
function queueOf(shots: Array<Shot>) {
  return reworkQueue(
    shots.map((shot) => ({
      id: shot.id,
      reading: {
        ...shot.videoQC,
        expectedSec: shot.duration,
        hasAudio:
          shot.videoQC?.hasAudio === true ||
          (shot.audioUrl ?? "") !== "" ||
          (shot.dialogue ?? "") !== "",
        hasClip:
          shot.videoQC?.hasClip === true || (shot.clipStatus === "done" && Boolean(shot.clipUrl)),
      },
    })),
  );
}

export const VideoQualityPanel = ({ shots, onRework, onReworkFailed }: Props) => {
  const queue = queueOf(shots);
  const failed = new Map(queue.failed.map((item) => [item.shotId, item.codes]));
  const lipSyncNotices = shots.filter(
    (shot) => typeof shot.lipSyncNotice === "string" && shot.lipSyncNotice !== "",
  );

  return (
    <section
      aria-label="生视频质检"
      className="border-border-subtle bg-subtle rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="u-title text-sm">生视频质检</h4>
        <span className="text-ink-muted text-xs">
          通过 {queue.passed.length} · 返修 {queue.failed.length} · 没量到 {queue.unmeasured.length}
        </span>
      </div>
      {queue.failed.length === 0 && queue.unmeasured.length === 0 && shots.length > 0 && (
        <p className="text-success-strong mt-2 text-xs">全部片段质检达标，可进成片合成。</p>
      )}
      {queue.failed.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {queue.failed.map((item) => (
            <li className="flex flex-wrap items-center gap-2 text-xs" key={item.shotId}>
              <Badge tone="danger">返修</Badge>
              <span className="font-mono">{item.shotId}</span>
              <span className="text-ink-muted">
                {item.codes.map((code) => CODE_LABEL[code]).join(" / ")}
              </span>
              {onRework !== undefined && (
                <span className="flex flex-wrap items-center gap-1">
                  {REWORK_KINDS_FOR_QC.map((kind) => (
                    <Button
                      key={kind}
                      onClick={() => {
                        onRework(kind, item.shotId);
                      }}
                      size="xs"
                      type="button"
                      variant="outline"
                    >
                      {reworkKindLabel(kind)}
                    </Button>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {queue.failed.length > 0 && (
        <p className="text-danger-strong mt-2 text-xs">
          存在质检返修项，「去合成」已停用，先处理上面的镜头再进成片合成。
        </p>
      )}
      {queue.failed.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          {/* 受控返修（ISSUE #5506）：不覆盖原产物；新任务 vs 原任务变体口径见 controlled-rework。 */}
          <span className="text-ink-muted">
            返修动作 {REWORK_KINDS_FOR_QC.map((kind) => reworkKindLabel(kind)).join(" / ")}
          </span>
          <span className="text-ink-muted">
            {reworkFormLabel("variant")}不覆盖原产物；{reworkFormLabel("new-task")}生成新任务可追溯
          </span>
          {onReworkFailed !== undefined && (
            <Button onClick={onReworkFailed} size="sm" type="button" variant="outline">
              仅重跑失败镜
            </Button>
          )}
        </div>
      )}
      {queue.unmeasured.length > 0 && (
        <p className="text-ink-soft mt-2 text-xs">
          以下镜头没量到质检读数（未实现或尚未评测，不按通过记账）：{queue.unmeasured.join("、")}。
        </p>
      )}
      {lipSyncNotices.length > 0 && (
        <ul
          aria-label="口型通道回落提示"
          className="text-ink-muted mt-2 flex flex-col gap-1 text-xs"
        >
          {lipSyncNotices.map((shot) => (
            <li key={shot.id}>
              <span className="font-mono">{shot.id}</span>：{shot.lipSyncNotice}
            </li>
          ))}
        </ul>
      )}
      {shots.length > 0 && failed.size === 0 && queue.unmeasured.length > 0 && (
        <p className="text-ink-soft mt-1 text-xs">
          没量到的项只提示不阻断手动合成；自动档会停在人工确认，不放行未量到的片段。
        </p>
      )}
    </section>
  );
};

/** 供视图决定「去合成」按钮是否放行：只有失败项阻断手动合成；自动 run 另由规划器拦没量到。 */
export function hasBlockingQcFailure(shots: Array<Shot>): boolean {
  return queueOf(shots).failed.length > 0;
}
