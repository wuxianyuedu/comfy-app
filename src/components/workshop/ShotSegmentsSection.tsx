"use client";

// 生成选段分区内容体（ISSUE #5328）：一段生成里挑多个可用选段，成片合成按第一段裁剪。
// 纯展示 + 回调上抛；形状收窄复用 segments.ts 的判据，不写第二份。

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { MAX_SEGMENTS, type ShotSegment } from "~/lib/workshop/segments";

export type ShotSegmentsSectionProps = {
  /** 写回 shot.segments（父层整表 patch）。 */
  onChange: (segments: Array<ShotSegment>) => void;
  /** 外来选段列表（形状不对由 normalize 判据在消费侧跳过）。 */
  segments: ReadonlyArray<ShotSegment>;
};

/** 把某一段的某个字段替换掉，其余不变。 */
function patchAt(
  segments: ReadonlyArray<ShotSegment>,
  index: number,
  patch: Partial<ShotSegment>,
): Array<ShotSegment> {
  return segments.map((segment, i) => (i === index ? { ...segment, ...patch } : segment));
}

export const ShotSegmentsSection = ({ onChange, segments }: ShotSegmentsSectionProps) => {
  const add = () => {
    const last = segments.at(-1);
    const start = last?.end ?? 0;
    onChange([...segments, { end: start + 2, purpose: "", start }].slice(0, MAX_SEGMENTS));
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-ink-soft text-2xs leading-relaxed">
        一段生成可能含多个可用片段；成片只取第一段（按起点裁剪），无选段则用整段。
      </p>
      {segments.length === 0 ? (
        <p className="text-faint text-2xs">未挑选段，成片使用整段。</p>
      ) : (
        segments.map((segment, index) => {
          const invalid = segment.end <= segment.start;
          return (
            <div
              className="border-border bg-surface flex flex-col gap-1.5 rounded-lg border p-2"
              key={index}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={
                    index === 0
                      ? "text-primary-strong text-3xs font-semibold"
                      : "text-ink-muted text-3xs"
                  }
                >
                  {index === 0 ? "成片采用此段" : `选段 ${index + 1}`}
                </span>
                <Button
                  className="text-ink-muted hover:text-ink h-auto px-2 py-0.5"
                  onClick={() => {
                    onChange(segments.filter((_, i) => i !== index));
                  }}
                  size="xs"
                  variant="ghost"
                >
                  移除
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Input
                  aria-label={`选段 ${index + 1} 起点`}
                  className="border-border bg-bg text-ink w-20 text-xs"
                  onChange={(event) => {
                    onChange(patchAt(segments, index, { start: Number(event.target.value) }));
                  }}
                  type="number"
                  value={segment.start}
                />
                <span className="text-ink-muted text-2xs">→</span>
                <Input
                  aria-label={`选段 ${index + 1} 终点`}
                  className="border-border bg-bg text-ink w-20 text-xs"
                  onChange={(event) => {
                    onChange(patchAt(segments, index, { end: Number(event.target.value) }));
                  }}
                  type="number"
                  value={segment.end}
                />
                <Input
                  aria-label={`选段 ${index + 1} 用途`}
                  className="border-border bg-bg text-ink min-w-0 flex-1 text-xs"
                  onChange={(event) => {
                    onChange(patchAt(segments, index, { purpose: event.target.value }));
                  }}
                  placeholder="如：开场表情 / 挂断"
                  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
                  value={segment.purpose ?? ""}
                />
              </div>
              {invalid && <p className="text-destructive text-3xs">终点必须大于起点</p>}
            </div>
          );
        })
      )}
      <Button
        className="h-auto self-start rounded-lg px-3 py-1.5"
        disabled={segments.length >= MAX_SEGMENTS}
        onClick={add}
        size="xs"
        variant="secondary"
      >
        添加选段（最多 {MAX_SEGMENTS}）
      </Button>
    </div>
  );
};
