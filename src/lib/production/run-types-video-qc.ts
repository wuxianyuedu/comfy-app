/** 视频质检在 run 规划里的纯判据：视图状态、待质检镜头与 auto 硬闸。 */
import { evaluateVideoQc } from "~/lib/workshop/video-qc";
import type { ProductionRun } from "./run-normalize";
import type { ShotRunView } from "./run-types-parts";

export function videoQcViewFields(
  raw: unknown,
): Pick<ShotRunView, "videoQcDetail" | "videoQcStatus"> {
  if (raw === undefined || raw === null) {
    return {};
  }
  const report = evaluateVideoQc(raw);
  if (report.items.length > 0) {
    return {
      videoQcDetail: report.items.map((item) => item.detail).join("；"),
      videoQcStatus: "failed",
    };
  }
  if (report.unmeasured.length > 0) {
    return {
      videoQcDetail: `没量到：${report.unmeasured.join("、")}`,
      videoQcStatus: "unmeasured",
    };
  }
  return { videoQcStatus: "passed" };
}

export function videoReviewPending(shot: ShotRunView, run: ProductionRun): boolean {
  const videoRev = run.videoShotRev[shot.id];
  if (videoRev === undefined || videoRev < shot.rev) {
    return false;
  }
  return (run.videoReviewedRev[shot.id] ?? -1) < shot.rev;
}

export function videoQcBlockedShot(shot: ShotRunView, run: ProductionRun): boolean {
  if ((run.videoReviewedRev[shot.id] ?? -1) < shot.rev) {
    return false;
  }
  if ((run.videoQcAcceptedRev[shot.id] ?? -1) >= shot.rev) {
    return false;
  }
  return shot.videoQcStatus !== "passed";
}

export function videoQcBlockReason(blocked: ReadonlyArray<ShotRunView>): string {
  const details = blocked
    .map((shot) => {
      const detail = shot.videoQcDetail ?? "没量到视频质检读数";
      return `${shot.id}（${detail}）`;
    })
    .join("；");
  return `视频质检未通过或没量到：${details}。处理后重新运行，或人工确认放行`;
}

export function summarizeReadings(readings: ReadonlyArray<unknown>): {
  failed: number;
  passed: number;
  unmeasured: number;
} {
  const summary = { failed: 0, passed: 0, unmeasured: 0 };
  for (const reading of readings) {
    const report = evaluateVideoQc(reading);
    if (report.items.length > 0) {
      summary.failed += 1;
    } else if (report.unmeasured.length > 0) {
      summary.unmeasured += 1;
    } else {
      summary.passed += 1;
    }
  }
  return summary;
}
