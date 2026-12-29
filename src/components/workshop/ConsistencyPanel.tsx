"use client";

// 硬一致性门禁面板：纯展示 + ui/ 基元，判据来自 ~/lib/workshop/consistency-gate。
// 「没量到」（临时缺图/缺读数）与「未实现」（尚无评测器）分开表达，都不冒充通过。

import { Badge } from "~/components/ui/badge";
import {
  CONSISTENCY_CODE_LABELS,
  consistencyQueue,
  consistencyReportOf,
  type ConsistencyRow,
} from "~/lib/workshop/consistency-gate";

type Props = {
  rows: Array<ConsistencyRow>;
};

export const ConsistencyPanel = ({ rows }: Props) => {
  const queue = consistencyQueue(rows);
  const details = new Map(rows.map((row) => [row.id, consistencyReportOf(row)]));

  return (
    <section
      aria-label="硬一致性门禁"
      className="border-border-subtle bg-subtle rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="u-title text-sm">硬一致性门禁</h4>
        <span className="text-ink-muted text-xs">
          通过 {queue.passed.length} · 返修 {queue.failed.length} · 没量到 {queue.unmeasured.length}{" "}
          · 未实现 {queue.unimplemented.length}
        </span>
      </div>
      {queue.failed.length === 0 &&
        queue.unmeasured.length === 0 &&
        queue.unimplemented.length === 0 &&
        rows.length > 0 && (
          <p className="text-success-strong mt-2 text-xs">全部镜头一致性达标，可进合成 / 发布。</p>
        )}
      {queue.failed.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {queue.failed.map((item) => (
            <li className="flex flex-col gap-0.5 text-xs" key={item.shotId}>
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone="danger">返修</Badge>
                <span className="font-mono">{item.shotId}</span>
                <span className="text-ink-muted">
                  {item.codes.map((code) => CONSISTENCY_CODE_LABELS[code]).join(" / ")}
                </span>
              </span>
              <span className="text-ink-muted break-all">
                {details
                  .get(item.shotId)
                  ?.items.map((entry) => entry.detail)
                  .join("；")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {queue.failed.length > 0 && (
        <p className="text-danger-strong mt-2 text-xs">
          存在硬一致性返修项，这些镜头不得进入合成 / 发布，先按上面的提示补齐圣经锚点或重出。
        </p>
      )}
      {queue.unmeasured.length > 0 && (
        <p className="text-ink-soft mt-2 text-xs">
          以下镜头缺评测读数或参考图（不按通过记账，也不阻断）：
          {queue.unmeasured.join("、")}。
        </p>
      )}
      {queue.unimplementedLabels.length > 0 && (
        <div className="text-ink-muted mt-2 flex flex-col gap-0.5 text-xs">
          <span>以下维度尚无评测器，既不判通过也不判返修（不是临时没量到）：</span>
          <ul className="flex list-disc flex-col gap-0.5 pl-4">
            {queue.unimplementedLabels.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

/** 供视图决定放行：只有失败项才阻断，没量到与未实现都不阻断。 */
export function hasBlockingConsistencyFailure(rows: Array<ConsistencyRow>): boolean {
  return consistencyQueue(rows).failed.length > 0;
}
