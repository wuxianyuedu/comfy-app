"use client";

// 生视频质检面板（ISSUE #5504）：纯展示 + ui/ 基元，判据来自 ~/lib/workshop/video-qc。

import { Badge } from "~/components/ui/badge";
import { reworkQueue, type QcItem } from "~/lib/workshop/video-qc";
import type { Shot } from "~/lib/workshop/types";

const CODE_LABEL: Record<QcItem["code"], string> = {
  DISTORTION: "肢体畸变",
  DURATION_MISMATCH: "时长偏差",
  FIRST_FRAME_MISMATCH: "首帧不一致",
  FLICKER: "闪烁异常",
  IDENTITY_DRIFT: "身份漂移",
  MOTION_MISMATCH: "运动不符",
};

type Props = {
  shots: Array<Shot>;
};

/** 一处口径：镜头 → 质检读数 → 返修队列，面板与放行判据共用。 */
function queueOf(shots: Array<Shot>) {
  return reworkQueue(
    shots.map((shot) => ({
      id: shot.id,
      reading: {
        ...shot.videoQC,
        durationSec: shot.videoQC?.durationSec ?? shot.duration,
        expectedSec: shot.duration,
        hasClip: shot.clipStatus === "done" && Boolean(shot.clipUrl),
      },
    })),
  );
}

export function VideoQualityPanel({ shots }: Props) {
  const queue = queueOf(shots);
  const failed = new Map(queue.failed.map((item) => [item.shotId, item.codes]));

  return (
    <section
      aria-label="生视频质检"
      className="border-border-subtle bg-subtle rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="u-title text-sm">生视频质检</h4>
        <span className="text-muted-foreground text-xs">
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
              <span className="text-muted-foreground">
                {item.codes.map((code) => CODE_LABEL[code]).join(" / ")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {queue.failed.length > 0 && (
        <p className="text-danger-strong mt-2 text-xs">
          存在质检返修项，「去合成」已停用，先处理上面的镜头再进成片合成。
        </p>
      )}
      {queue.unmeasured.length > 0 && (
        <p className="text-muted-foreground mt-2 text-xs">
          以下镜头缺质检读数（不按通过记账，也不阻断）：{queue.unmeasured.join("、")}。
        </p>
      )}
      {shots.length > 0 && failed.size === 0 && queue.unmeasured.length > 0 && (
        <p className="text-muted-foreground mt-1 text-xs">
          补齐人脸 / 闪烁 / 畸变等评测读数后，达标项才会计入通过。
        </p>
      )}
    </section>
  );
}

/** 供视图决定「去合成」按钮是否放行：只有失败项才阻断，没量到不阻断。 */
export function hasBlockingQcFailure(shots: Array<Shot>): boolean {
  return queueOf(shots).failed.length > 0;
}
